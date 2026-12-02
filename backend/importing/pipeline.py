"""Pipeline orchestrator: ata las etapas (parse → normalize → validate → preview).

Las sesiones de preview se persisten en `import_batches` con status='preview'.
Esto sobrevive a reinicios y reusa el mismo storage que los batches confirmados.

Cleanup: batches en estado 'preview' más viejos que PREVIEW_TTL_HOURS se borran
en dos lugares: los DE LA CUENTA en cada preview nuevo (`cleanup_stale_previews`),
y los de todas las cuentas una vez por hora, fuera de los pedidos
(`barrer_borradores_vencidos`, que corre el reloj de main). Por qué no todo junto
en el preview: ver `cleanup_stale_previews`.
"""
from __future__ import annotations
import csv
import hashlib
from collections import Counter
import logging
import re
import json
import secrets
from typing import Any, Dict, List, Optional, Tuple

from .schema import (NormalizedTx, ParseResult, RawRow, RowError,
                     OP_FX_ARS_TO_USD, OP_FX_USD_TO_ARS, TX_VIVAS)
from .parsers.registry import get_parser, autodetect, list_parsers
from . import traspasos as _traspasos
from . import traspaso_a_mano as _pases      # «Mover a otro broker»: antiduplicado y freno (E8)
from .tenencia import requiere_aprobacion as _requiere_aprobacion_notas
from . import movimientos_internos as _movimientos_internos
from . import cauciones as _cauciones
from . import saldo_anterior as _saldo_anterior
from .normalizer import normalize_rows
from .fci_map import resolve_fci_by_name
from .validator import validate
from .preview import build_preview
try:
    from fx import fx_for_date, fx_version, FX_V2
except ImportError:  # pragma: no cover
    from ..fx import fx_for_date, fx_version, FX_V2
from .mapper import Mapping, apply_mapping, inspect_csv as mapper_inspect
from .cash_sim import simulate as simulate_cash
from .excel import to_csv_text, is_xlsx, xlsx_to_csv, is_html_table, html_table_to_csv
from . import seed as _seed
from tickers_renombrados import codigos_anteriores   # GOLD → B: la huella vieja
import renombre_broker as _renombre_broker   # los nombres anteriores de cada broker
import pgsesion as _ps                        # el turno de la cuenta (`tomar_turno`)
from efectivo import asset_de_caja

log = logging.getLogger(__name__)


PREVIEW_TTL_HOURS = 1
# Cuánto espera la vista previa un candado antes de contestar «hay otra operación
# de tu cuenta en curso» (`pgsesion.esperar_a_lo_sumo`). main la reintenta 3 veces
# (`_run_with_lock_retry`): a lo sumo ~30 s de botón girando, no para siempre.
ESPERA_MAX_VISTA_PREVIA_S = 10
MAX_FILE_BYTES = 5_000_000      # 5 MB por archivo individual (input al pipeline)
MAX_TOTAL_BYTES = 5_000_000     # 5 MB sumado al cargar multi-file (cap del endpoint)
MAX_ROWS = 10_000


def _read_user_tc_blue(conn, uid: int) -> float:
    """Blue con el que se estampa `gross_amount_usd` de los flujos ARS al importar.

    Preferimos el blue LIVE (el MISMO dolarapi que ve el usuario en pantalla) y
    solo caemos al `tc_blue` guardado en config si el caché live está frío.

    ⚠️ Antes usábamos SOLO el config, que en cuentas viejas quedaba stale (ej.
    ~143 de 2021, nunca actualizado tras el rail live). Resultado: depósitos en
    pesos estampados a un dólar ~10× chico → "capital aportado" inflado y pérdida
    fantasma, aunque el dólar de display fuera correcto (dos fuentes distintas).
    `_display_blue` ya trae el blue del caché de dolarapi con fallback al config,
    así que el import queda alineado con el resto de la app. Late-import de main
    para no romper el circular pipeline ↔ main al nivel de módulo."""
    try:
        import main as _main
        live = _main._display_blue(conn, uid)
        if live and float(live) > 0:
            return float(live)
    except Exception:
        pass
    # Fallback (import de main falló / caché frío): tc_blue del config, default 1415.
    row = conn.execute(
        "SELECT value FROM config WHERE user_id=? AND key='tc_blue'", (uid,),
    ).fetchone()
    try:
        v = float(row["value"]) if row else 1415.0
        return v if v > 0 else 1415.0
    except (TypeError, ValueError):
        return 1415.0


def _stamp_gross_amount_usd(currency, gross_amount, tc_blue, conn=None, date=None):
    """Convierte gross_amount a USD y lo estampa en
    `import_normalized_tx.gross_amount_usd`. Los readers downstream (recalc,
    /api/movements) usan el valor stampeado en vez de recalcular con el TC actual.

    ⚠️ EL TC ES EL DE LA FECHA DEL FLUJO, no el del momento del import. Esta
    función no recibía `date` y por eso dolarizaba TODO con el dólar vivo del
    import: medido en prod, **80.868 de 84.123 flujos en pesos (96%) quedaron
    estampados con el mismo 1415,00, desde 2013-02-08 hasta 2026-07-20**. Trece
    años de depósitos a un solo dólar.

    Es la pata GEMELA del bug de las ventas, y el signo en el Dashboard es
    OPUESTO: una venta subvaluada deflaciona la ganancia realizada, un depósito
    subvaluado deflaciona `net_deposited` e INFLA el "Total Return". Por eso las
    dos patas tienen que moverse en el mismo release — arreglar solo una mueve el
    Dashboard para el lado equivocado y le muestra "ganancias retiradas" a gente
    que nunca retiró nada.

    `conn`/`date` son opcionales para no romper callers viejos: sin ellos cae al
    comportamiento anterior.
    """
    if gross_amount is None:
        return None
    cur = (currency or "").upper()
    if cur != "ARS":
        return float(gross_amount)
    tc = fx_for_date(conn, date, fallback=tc_blue) if (conn is not None and date) else tc_blue
    if tc and tc > 0:
        return float(gross_amount) / float(tc)
    return float(gross_amount)


def stamp_tx_gross_usd(tx, tc_blue, conn=None, date=None):
    """gross_amount_usd de una tx normalizada. Usar SIEMPRE este, no el de
    arriba: las conversiones de moneda necesitan un camino propio.

    Una conversión tiene DOS monedas, así que la fila no trae `moneda` y el
    normalizador guarda, por contrato, los pesos en `gross_amount` y los
    dólares en `quantity` (ver el bloque OP_FX_* de normalizer.py). Con
    `currency` en None, _stamp_gross_amount_usd no divide —solo lo hace con el
    literal "ARS"— y estampaba el monto EN PESOS como si fueran dólares:
    comprar USD 1.000 figuraba como **USD 1.400.000** en Movimientos. Se ve
    desde que Balanz empezó a traer estas conversiones (`e47db69`).

    Acá no hace falta ninguna cotización: la fila ya trae los dos lados de la
    operación, que es el dato más exacto que puede haber — mejor que cualquier
    dólar de referencia, porque es el que el usuario pagó de verdad.
    """
    op = getattr(tx, "operation_type", None)
    if op in (OP_FX_ARS_TO_USD, OP_FX_USD_TO_ARS):
        usd = getattr(tx, "quantity", None)
        if usd:
            return abs(float(usd))
        # Sin la pata en dólares no inventamos: los pesos están en gross_amount,
        # así que al menos convertimos como corresponde en vez de mentir ×1400.
        return _stamp_gross_amount_usd("ARS", tx.gross_amount, tc_blue, conn=conn, date=date)
    return _stamp_gross_amount_usd(tx.currency, tx.gross_amount, tc_blue, conn=conn, date=date)


def sanitize_filename(name: Optional[str]) -> str:
    """Sanitiza un nombre de archivo que llega del cliente. Reduce a chars
    seguros (alfanuméricos + ._- + espacio) y trunca a 80 chars.

    Defensa contra:
    - Path traversal (../) — descartamos slashes
    - Newlines / control chars que rompen logs y la UI de batches
    - Filenames vacíos / None — devolvemos "archivo.csv" como default
    """
    import re
    raw = (name or "").strip()
    if not raw:
        return "archivo.csv"
    # Saca el path en caso de que el navegador haya mandado uno completo
    raw = raw.replace("\\", "/").split("/")[-1]
    # Whitelist conservadora: letras (incluyendo acentos básicos), dígitos,
    # ._- y espacio. Cualquier otra cosa → underscore.
    cleaned = re.sub(r"[^\w\.\- ]", "_", raw, flags=re.UNICODE)
    # Colapsa underscores múltiples y trim
    cleaned = re.sub(r"_+", "_", cleaned).strip(" ._-") or "archivo.csv"
    return cleaned[:80]


def _file_hash(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def _row_fingerprint(tx: NormalizedTx, broker: Optional[str] = None) -> str:
    """Hash que identifica unívocamente una transacción a efectos de dedup.
    Misma fecha + broker + tipo + activo + cantidad + precio → misma fila lógica.
    No incluye fees ni notes (que pueden diferir entre imports del mismo evento).
    `broker`: con qué nombre de broker calcularla (por defecto el de la fila); el
    anti-duplicados la prueba también con los nombres ANTERIORES del broker."""
    return _fp_from(tx, (tx.asset_symbol_raw or tx.asset_symbol or ""), broker)


def _row_fingerprint_legacy(tx: NormalizedTx, broker: Optional[str] = None) -> str:
    """Fingerprint con el símbolo CANÓNICO (comportamiento hasta 2026-07). Los
    imports viejos lo tienen guardado, así que el dedup compara contra AMBOS:
    sin esto, estabilizar el fingerprint habría duplicado una vez más a todo el
    que ya había importado FCI. Para todo lo que no es FCI, ambos coinciden."""
    return _fp_from(tx, (tx.asset_symbol or ""), broker)


def _fp_from(tx: NormalizedTx, symbol: str, broker: Optional[str] = None) -> str:
    parts = [
        tx.date or "",
        ((tx.broker if broker is None else broker) or "").strip().lower(),
        tx.operation_type or "",
        (symbol or "").strip().upper(),
        f"{tx.quantity:.8f}" if tx.quantity is not None else "",
        f"{tx.unit_price:.8f}" if tx.unit_price is not None else "",
        f"{tx.gross_amount:.4f}" if tx.gross_amount is not None else "",
    ]
    h = hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()
    return h[:16]  # 16 chars son suficientes para colision-free a nivel usuario


def _new_id() -> str:
    return secrets.token_hex(16)


def cleanup_stale_previews(conn, uid: int) -> None:
    """Borra los borradores ('preview') vencidos DE ESTA CUENTA.

    🔴 SÓLO LOS DE LA CUENTA, y no los de todas como hasta el 06/11/2026. Sobre
    SQLite daba lo mismo: la primera escritura de cualquiera ya tomaba la base
    entera. En Postgres cada fila tiene su candado, y borrar los borradores de
    TODAS las cuentas adentro de la vista previa hacía que la vista previa de una
    persona esperara a la de cualquier otra que estuviera a medio camino (y que
    tuviera un borrador vencido a la vista). Con `lock_timeout` en 0 en
    producción, esa espera no tenía fin: el botón «Generar vista previa» de
    Matias (Bull Market) quedó girando. Medido en
    tests/test_vista_previa_no_espera_a_otra_cuenta.py.

    Las filas de la cuenta las escribe sólo quien tiene su turno, y la vista
    previa ya lo tomó antes de llegar acá: esto no espera a nadie de afuera. Los
    vencidos de las cuentas que no vuelven los barre `barrer_borradores_vencidos`."""
    conn.execute(
        f"""DELETE FROM import_batches
            WHERE user_id=? AND status='preview'
              AND created_at < datetime('now', '-{PREVIEW_TTL_HOURS} hours')""",
        (uid,),
    )


def barrer_borradores_vencidos(conn) -> int:
    """Los borradores vencidos de TODAS las cuentas, en una transacción propia y
    corta. Lo corre el reloj de main cada hora, fuera de los pedidos. Cuántos borró.

    No espera a nadie: en Postgres salta los que otro tiene agarrados (`SKIP
    LOCKED`; la próxima hora los vuelve a mirar) y, si al borrar en cascada una
    fila hija estuviera tomada, corta a los 5 s. En SQLite la base es de un
    escritor a la vez y `busy_timeout` ya pone el tope."""
    with conn:
        if _ps.habla_postgres(conn):
            _ps.esperar_a_lo_sumo(conn, 5)
            cur = conn.execute(
                f"""DELETE FROM import_batches WHERE id IN (
                      SELECT id FROM import_batches
                       WHERE status='preview'
                         AND created_at < datetime('now', '-{PREVIEW_TTL_HOURS} hours')
                       FOR UPDATE SKIP LOCKED)""")
        else:
            cur = conn.execute(
                f"""DELETE FROM import_batches
                    WHERE status='preview'
                      AND created_at < datetime('now', '-{PREVIEW_TTL_HOURS} hours')""")
        return cur.rowcount or 0


def fetch_user_brokers(conn, uid: int) -> Dict[str, dict]:
    rows = conn.execute(
        "SELECT id, name, currency, parent_broker_id FROM brokers WHERE user_id=?", (uid,),
    ).fetchall()
    return {r["name"]: dict(r) for r in rows}


def fetch_existing_positions(conn, uid: int) -> Dict[Tuple[str, str], float]:
    rows = conn.execute(
        """SELECT broker, asset, SUM(COALESCE(quantity,0)) AS qty
             FROM positions
            WHERE user_id=? AND is_cash=0
            GROUP BY broker, asset""",
        (uid,),
    ).fetchall()
    return {(r["broker"], r["asset"]): float(r["qty"] or 0) for r in rows}


def find_duplicate_batch(conn, uid: int, file_hash: str) -> Optional[str]:
    row = conn.execute(
        """SELECT id FROM import_batches
            WHERE user_id=? AND file_hash=? AND status='confirmed'
            ORDER BY created_at DESC LIMIT 1""",
        (uid, file_hash),
    ).fetchone()
    return row["id"] if row else None


# Marca que ponen los parsers en la fila del saldo de apertura de un export.
SALDO_ANTERIOR_NOTE = "Saldo anterior"
# Una fecha guardada como "AAAA-MM-DD" (con o sin hora atrás), para un LIKE.
_FECHA_ISO_LIKE = "____-__-__%"


def drop_saldo_anterior_ya_contado(conn, uid: int, txs: list) -> list:
    """Saca la fila de "Saldo anterior" cuando esa plata YA está contada.

    Los exports históricos de Bull Market abren con el saldo que la cuenta traía
    de ANTES del período del archivo (`S.ANTERIOR`). Cargarlo es lo correcto
    cuando ese archivo es el principio de la historia: si no, el efectivo del
    broker arranca corrido. Pero el broker manda la historia PARTIDA en varios
    archivos, y ahí el saldo de apertura del segundo es el cierre del primero:
    si el primero ya está importado, sumarlo es contar la misma plata dos veces.

    El parser resuelve el caso de varios archivos en UN mismo batch (el wizard
    los combina). Esto cubre el otro camino, el de subirlos de a uno: acá sí hay
    conexión, así que preguntamos si el usuario ya tiene movimientos de ese día
    o de antes en ese broker —importados o cargados a mano— y en ese caso la
    fila se cae. Los dos caminos deciden con la MISMA regla
    (`saldo_anterior.ya_contado`): hasta el 06/11/2026 éste comparaba con «<» y
    el del parser con «≤», y los mismos archivos daban otro efectivo subidos
    juntos o de a uno (revisión independiente).
    """
    saldos = [t for t in txs if (t.notes or "").strip() == SALDO_ANTERIOR_NOTE]
    if not saldos:
        return txs
    fuera = set()
    for t in saldos:
        base = (t.broker or "").strip()
        if not base or not t.date:
            continue
        # El broker y su hermano en dólares ("Bull Market · USD"): el efectivo es
        # de la misma cuenta, partido por moneda.
        like = f"{base} · %"
        # Sólo fechas escritas "AAAA-MM-DD": una fila vieja con "15/06/2022" es,
        # como texto, la más chica, y tapaba a todas las demás (2ª pasada de la
        # revisión independiente, 06/11/2026).
        primeros = [conn.execute(
            f"""SELECT MIN(n.date) AS d FROM {TX_VIVAS}
                WHERE b.user_id=? AND b.reverted_at IS NULL
                  AND (n.broker = ? OR n.broker LIKE ?) AND n.date LIKE ?""",
            (uid, base, like, _FECHA_ISO_LIKE),
        ).fetchone()["d"], conn.execute(
            """SELECT MIN(date) AS d FROM operations
                WHERE user_id=? AND (broker = ? OR broker LIKE ?) AND date LIKE ?""",
            (uid, base, like, _FECHA_ISO_LIKE),
        ).fetchone()["d"]]
        if _saldo_anterior.ya_contado(t.date, primeros):
            fuera.add(id(t))
    if not fuera:
        return txs
    return [t for t in txs if id(t) not in fuera]


def interpretar_filas(conn, uid: int, raw_rows: List[RawRow]
                      ) -> Tuple[List[NormalizedTx], List[RowError]]:
    """Las filas crudas de un lote → las operaciones que se validan. Es TODO lo
    que se les hace antes de validar que no depende del momento (los brokers sí:
    la vista previa los crea y la confirmación los traduce al nombre de hoy).

    Lo llaman los dos caminos que leen filas crudas: la vista previa y la
    confirmación con «Estado inicial» (`load_session_with_seed_revalidate`),
    que vuelve a leerlas en vez de usar lo que guardó la vista previa. Hasta el
    06/11/2026 los pasos de abajo vivían sólo en la vista previa, y confirmar con
    «Estado inicial» guardaba otra cosa que lo que la persona había visto: el
    fondo escrito por nombre volvía al nombre crudo (y el fondo sembrado no
    registraba su venta), y el «Saldo anterior» ya contado volvía a sumarse
    (tests/test_estado_inicial_lee_igual.py). Un paso nuevo va ACÁ, no en uno de
    los dos."""
    normalized, errores = normalize_rows(raw_rows)

    # Saldo de apertura ya contado (historia partida en varios archivos) → fuera.
    normalized = drop_saldo_anterior_ya_contado(conn, uid, normalized)

    # FCI escrito por NOMBRE (plantilla manual): el normalizer resuelve tickers de
    # broker contra un mapa curado, pero no tiene DB para mirar el catálogo. Acá sí
    # hay conn, así que traducimos "Ualintec Renta Dolares - Clase A" al símbolo
    # (FCI:UALINTEC-RENTA-DOLARES-A) ANTES de la preview: el usuario ve el símbolo
    # bueno y la posición valúa con el VCP del día en vez de quedar al costo.
    # Sin match (o ambiguo) no se toca — mismo criterio que el mapa curado.
    for tx in normalized:
        _sym = resolve_fci_by_name(conn, getattr(tx, "asset_symbol", None))
        if _sym:
            tx.asset_symbol = _sym
            tx.asset_type = "FUND"
    return normalized, errores


def confirmed_fingerprint_counts(conn, uid: int, *, exclude_session: str = None,
                                 broker: str = None) -> "Counter":
    """CUÁNTAS veces existe cada huella en los batches confirmados del usuario.

    Es un conteo y no un conjunto a propósito. La huella (fecha+broker+tipo+
    activo+cantidad+precio+monto) NO incluye el comprobante del broker, así que
    una orden ejecutada en 4 partes iguales son 4 filas con la MISMA huella.
    Con un conjunto ("¿existe?"), bastaba que 1 de las 4 hubiera entrado en un
    intento anterior para que el siguiente omitiera LAS CUATRO — cada reintento
    del asesor se comía operaciones reales (reporte Cocos, 2026-09-20). Con el
    conteo se omiten sólo las que ya están y entran las que faltan."""
    q = """SELECT n.fingerprint fp, COUNT(*) c
             FROM import_normalized_tx n
             JOIN import_batches b ON n.batch_id = b.id
            WHERE b.user_id=? AND b.status='confirmed' AND n.fingerprint IS NOT NULL"""
    args = [uid]
    if exclude_session:
        q += " AND b.id != ?"; args.append(exclude_session)
    if broker:
        q += " AND b.broker = ?"; args.append(broker)
    q += " GROUP BY n.fingerprint"
    return Counter({r["fp"]: int(r["c"]) for r in conn.execute(q, args).fetchall()})


def duplicate_row_indices_by_count(counts: "Counter", txs, already_skipped=(), *,
                                   anteriores: Dict[str, list]) -> set:
    """row_index de las filas que YA están confirmadas, respetando multiplicidad:
    cada huella existente "consume" a lo sumo `counts[fp]` filas del archivo
    nuevo (en orden de fila); el resto entra. Mira la huella actual y la legacy
    (símbolo canónico, imports anteriores a 2026-07) contra el mismo presupuesto.

    `anteriores` = `renombre_broker.nombres_anteriores(conn, uid)`, y es OBLIGATORIO
    a propósito: la huella guardada lleva el nombre que el broker tenía cuando se
    importó. Si después se renombró, la misma fila da OTRA huella con el nombre de
    hoy y entraba de nuevo (renombrar + importar el resumen del mes siguiente
    duplicaba todo lo superpuesto). Se prueba con el nombre de hoy y con cada
    nombre anterior de ESE broker, contra el mismo presupuesto."""
    if not counts:
        return set()
    budget = Counter(counts)
    skip = set(already_skipped)
    out = set()
    for t in sorted(txs, key=lambda t: t.row_index):
        if t.row_index in skip:
            continue
        nombres = [None] + list(anteriores.get((t.broker or "").strip().lower(), ()))
        # Lo mismo con el TICKER: una fila guardada como GOLD hoy entra como B
        # (tickers_renombrados.py), y sin probar el código viejo la compra y su
        # débito de caja se cargaban otra vez al re-importar el mismo archivo.
        viejos = codigos_anteriores(t.asset_symbol)
        if _dup_de(t, nombres, viejos, budget):
            out.add(t.row_index)
    return out


def _dup_de(t, nombres, viejos, budget) -> bool:
    """¿Alguna variante de la huella de `t` tiene presupuesto? Consume una."""
    for nombre in nombres:
        fp = _row_fingerprint(t, nombre)
        variantes = [fp, _row_fingerprint_legacy(t, nombre)]
        variantes += [_fp_from(t, v, nombre) for v in viejos]
        for i, v in enumerate(variantes):
            if (i == 0 or v != fp) and budget.get(v, 0) > 0:
                budget[v] -= 1
                return True
    return False


def repeticiones(conn, uid: int, txs, *, counts, anteriores, already_skipped=(),
                 incluir_huella: bool = True, ya=None):
    """La deduplicación ÚNICA del importador (especificación D.2.3): qué filas de
    `txs` no entran porque ya están en Rendi. Dos motivos distintos:

      · por HUELLA (`duplicate_row_indices_by_count`): la misma fila ya entró con
        otro archivo. Es lo que la persona puede forzar (`include_duplicates`), y
        sólo cuenta si `incluir_huella`;
      · porque ya la anotó con «Mover a otro broker» (`traspaso_a_mano.
        filas_ya_traspasadas`): la llegada a B o la salida de A que el pase ya
        escribió. Esto se aplica SIEMPRE: forzar los repetidos por huella no puede
        forzar que los títulos del pase se cuenten dos veces.

    Devuelve (índices que se omiten, el resultado del pase —`YaTraspasadas`, con lo
    que la vista previa muestra, lo que se anota en el pase y lo que frena—). `ya`:
    el resultado del pase ya calculado sobre estas mismas filas (la vista previa lo
    reusa).

    El pase va PRIMERO: la salida del pase (una VENTA a precio 0 en A ese día) tiene
    la misma huella que el «Débito» de Balanz del mismo día. Si la huella la omitiera
    antes, no quedaría anotada en el pase y deshacerlo después dejaría esa salida sin
    registrar (C.8 #2)."""
    if ya is None:
        ya = _pases.filas_ya_traspasadas(conn, uid, txs, already_skipped=already_skipped)
    huella = (duplicate_row_indices_by_count(counts, txs, set(already_skipped or ()) | ya.indices,
                                             anteriores=anteriores)
              if incluir_huella else set())
    if incluir_huella and _cauciones.hay_patas(getattr(t, "notes", None) for t in txs):
        # Una pata de caución suelta cuyo día ya está NETEADO en Rendi (como un
        # interés): ese día ya está contado entero, la pata es una repetida. La
        # huella no la reconoce porque el día cambió de forma al netearse. Ver
        # `importing/cauciones.py` («re-imports que se solapan»).
        _, _netas = _cauciones.en_la_base(conn, uid)
        huella |= _cauciones.patas_ya_neteadas(
            txs, _netas, saltear=set(already_skipped or ()) | ya.indices | huella)
    return huella | ya.indices, ya


def filas_repetidas(conn, uid: int, txs, *, counts, anteriores, already_skipped=(),
                    incluir_huella: bool = True, ya=None) -> set:
    """Los índices de `repeticiones` (los repetidos por huella y lo que ya entró por un
    pase). La usan la vista previa (la lista para la pantalla y el cruce del traspaso
    automático) y el confirm (`already_imported_row_indices`)."""
    return repeticiones(conn, uid, txs, counts=counts, anteriores=anteriores,
                        already_skipped=already_skipped, incluir_huella=incluir_huella,
                        ya=ya)[0]


def already_imported_row_indices(conn, uid: int, session_id: str, txs,
                                 already_skipped=()) -> set:
    """row_index de las filas cuyo fingerprint YA existe en OTRO batch confirmado
    del usuario → se omiten en el confirm para no duplicar al re-importar. Más las
    que la persona ya anotó con «Mover a otro broker» (`filas_repetidas`).

    Es cross-batch (no intra-batch): dos ops idénticas en el MISMO archivo se
    respetan; solo se saltea lo que ya entró en una importación anterior. Así una
    actualización mensual agrega SOLO lo nuevo y conserva el historial previo.
    Por CONTEO (ver `confirmed_fingerprint_counts`): si ya entró 1 de 4 iguales,
    entran las otras 3."""
    counts = confirmed_fingerprint_counts(conn, uid, exclude_session=session_id)
    return filas_repetidas(conn, uid, txs, counts=counts, already_skipped=already_skipped,
                           anteriores=_renombre_broker.nombres_anteriores(conn, uid))


def inspect(file_bytes: bytes) -> Dict[str, Any]:
    """Lee headers + primeras filas del CSV. Sin auth contra DB. Devuelve
    metadata para que el frontend muestre el wizard de mapeo de columnas."""
    if len(file_bytes) > MAX_FILE_BYTES:
        return {"error": f"El archivo excede el límite de {MAX_FILE_BYTES // 1_000_000} MB."}
    try:
        content = to_csv_text(file_bytes)  # maneja .xlsx (convierte) y CSV (decodifica)
    except ValueError as ex:
        return {"error": str(ex)}
    return mapper_inspect(content)


def _decode_csv(file_bytes: bytes) -> Optional[str]:
    """Decodifica bytes a string CSV. None si falla.

    Si es un .xlsx (multi-file con Excel), lo convierte a CSV primero. Para CSV
    en texto probamos: utf-8 (con BOM), cp1252 (Excel Windows), latin-1 (catch-all).
    cp1252 cubre exports de Excel Windows que latin-1 muta mal (chars 0x80-0x9F).
    """
    if is_xlsx(file_bytes):
        try:
            return xlsx_to_csv(file_bytes)
        except ValueError:
            return None
    if is_html_table(file_bytes):
        try:
            return html_table_to_csv(file_bytes)
        except ValueError:
            return None
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return file_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return None


def _normalize_header_for_match(line: str) -> str:
    """Normaliza la primera línea de un CSV para comparar headers entre files:
    saca BOM residual, lowercase, strip. Tolera diferencias menores de encoding."""
    return line.lstrip("﻿").strip().lower()


# Una fecha dentro del nombre de una hoja: "06-11-26", "05/06/2026", "2026.11.06"
# o la cortada por el límite de 31 letras de Excel ("06-11-"). Un número suelto
# ("Comitente 1234", "Hoja1") no es fecha y se queda.
_FECHA_EN_HOJA = re.compile(r"\d+(?:[-/.]\d*)+")
# Una celda que dice algo: no vacía y no sólo relleno ("-", "0", "0,00").
_DICE_ALGO = re.compile(r"[^\s\-0.,]")


def _clave_entre_archivos(header_line: str):
    """Cómo se reconoce la MISMA fila en dos archivos de una misma subida.

    Hasta 2026-11-06 era la línea idéntica letra por letra, y en un Excel eso
    nunca pasa aunque sea la misma operación. Hay dos columnas que dependen de
    CUÁNDO se bajó el archivo, no de qué operación es:
      - `_hoja`: el conversor de Excel le pega a cada fila el nombre de la hoja,
        y Bull Market la nombra con la fecha de descarga ("Cuenta Corriente
        PESOS 06-11-26"; Excel corta el nombre en 31 letras, así que a veces
        queda "…DOLARES 06-11-"). De la hoja se saca SÓLO lo que tiene forma de
        fecha (números unidos por - / .): el resto sigue contando, porque PESOS
        vs DOLARES, o "Comitente 1234" vs "Comitente 5678", son cuentas
        distintas.
      - el saldo acumulado: puede arrancar donde arranca la descarga.
    Caso real: tres Cuenta Corriente de pesos bajadas en días distintos → 130 de
    297 filas de más, cada operación compartida entraba dos o tres veces.

    Todo lo demás (fechas, comprobante, número, especie, cantidad, precio,
    importe) tiene que seguir siendo igual. Sin esas columnas, la regla es la de
    siempre: la línea idéntica. Ignorar el saldo deja iguales a dos operaciones
    iguales del mismo día sin número de operación: por eso el que llama CUENTA
    las repeticiones en vez de preguntar "¿ya vino?".

    🔴 UN TÍTULO NO SE FILTRA NUNCA (clave vacía). Una línea con una sola celda
    que dice algo ("PESOS - $", "Dólar MEP - U$S", "Disponible - Instrumentos")
    no es una operación: dice a qué sección pertenecen las líneas que vienen
    abajo EN SU ARCHIVO. Es igual en todos los archivos, así que el filtro la
    borraba del segundo, y en inviu —que saca la moneda de esos títulos— las
    compras nuevas en pesos del segundo archivo quedaban bajo el último título
    del primero: GGAL $50.000 entraba como US$ 50.000 (revisión del 06/11/2026).
    Para contar las celdas no cuenta lo mismo que la clave ignora (la hoja y el
    saldo: un título puede traer al lado el saldo de su sección, distinto en
    cada descarga) ni un relleno ("-", "0"). Una operación dice siempre al
    menos dos cosas: la fecha y el importe."""
    delim = max((",", ";", "\t"), key=header_line.count)
    try:
        cols = [c.lstrip("﻿").strip().lower() for c in next(csv.reader([header_line], delimiter=delim))]
    except (csv.Error, StopIteration):
        cols = []
    hoja = [i for i, c in enumerate(cols) if c == "_hoja"]
    saldo = [i for i, c in enumerate(cols) if c.startswith("saldo")]

    def clave(ln: str) -> str:
        if not ln.strip():
            return ""
        try:
            campos = next(csv.reader([ln], delimiter=delim))
        except (csv.Error, StopIteration):
            return ln.strip()
        if sum(1 for i, c in enumerate(campos)
               if i not in hoja and i not in saldo and _DICE_ALGO.search(c)) <= 1:
            return ""   # un título: se queda siempre (ver arriba)
        if not hoja and not saldo:
            return ln.strip()
        for i in saldo:
            if i < len(campos):
                campos[i] = ""
        for i in hoja:
            if i < len(campos):
                campos[i] = " ".join(_FECHA_EN_HOJA.sub(" ", campos[i].lower()).split())
        return "\x1f".join(c.strip() for c in campos)

    return clave


def combine_csv_files(files: List[Tuple[bytes, str]]) -> Tuple[bytes, str, Optional[str]]:
    """Combina N CSVs en un único stream, manteniendo el header del primero y
    saltando el de los siguientes. Útil para multi-file upload del wizard.

    `files`: lista de (bytes, name).

    Devuelve `(combined_bytes, combined_name, error)`. Si `error` es no-None,
    el combinado no se debe usar — el caller debe surface al user.

    Validaciones:
    - Todos los archivos deben ser decodificables (UTF-8 o Latin-1).
    - Todos deben tener el MISMO header en la primera línea — sino no podemos
      garantizar que los row_index sean coherentes ni que el parser funcione.
    - Excluye archivos vacíos.

    Output:
    - combined_name: "2024.csv + 2025.csv + 2026.csv" (max ~200 chars)
    - file_hash se calcula sobre el combined_bytes en run_preview, así dos
      uploads idénticos quedan dedup-eados aunque el orden sea distinto si los
      archivos individuales son iguales (cuestión menor — el orden importa).
    """
    combined, name, err, _partes = juntar_archivos(files)
    return (combined, name, err)


def juntar_archivos(files: List[Tuple[bytes, str]]
                    ) -> Tuple[bytes, str, Optional[str], List[str]]:
    """`combine_csv_files`, y además CADA ARCHIVO POR SEPARADO: el cuarto valor
    es la lista de archivos como texto CSV, cada uno con su encabezado y ya sin
    las filas que trajo un archivo anterior. Vacía si hay un solo archivo (o un
    error): ahí no hay nada que separar.

    Para qué: el combinado se lee como si fuera UN archivo, y hay formatos donde
    eso no alcanza. El lector de inviu deja de leer en "Disponible -
    Instrumentos" (lo que sigue repite los boletos en nominales): con dos
    archivos pegados dejaba de leer en el del PRIMERO y el segundo entero
    quedaba afuera (revisión del 06/11/2026). Los lectores así lo declaran
    (`Parser.lee_cada_archivo_aparte`) y `run_preview` les pasa estos, uno por
    uno. Los demás siguen leyendo el combinado: Bull Market, Cocos o IOL
    emparejan las dos patas de un dólar MEP aunque caigan en archivos
    distintos, y de a uno las perderían."""
    if not files:
        return (b"", "", "No se subió ningún archivo.", [])
    if len(files) == 1:
        return (files[0][0], files[0][1] or "import.csv", None, [])

    decoded: List[Tuple[List[str], str]] = []  # [(lines, name), ...]
    for data, name in files:
        if not data:
            continue
        text = _decode_csv(data)
        if text is None:
            return (b"", "", f"No pudimos decodificar '{name}'. Probá guardarlo como UTF-8.", [])
        lines = text.splitlines()
        if not lines:
            continue
        decoded.append((lines, name or "archivo.csv"))

    if not decoded:
        return (b"", "", "Todos los archivos estaban vacíos.", [])
    if len(decoded) == 1:
        return ("\n".join(decoded[0][0]).encode("utf-8"), decoded[0][1], None, [])

    # El header del primero define el formato — los demás deben matchear.
    # Normalizamos para tolerar BOM residual / casing al comparar entre files.
    first_header_norm = _normalize_header_for_match(decoded[0][0][0])
    parts: List[str] = [decoded[0][0][0]]  # header original del primero
    for lines, name in decoded:
        if _normalize_header_for_match(lines[0]) != first_header_norm:
            # Hint dirigido: si el que no matchea (o el primero) es una FOTO de
            # tenencia (Estado de Cuenta de Cocos), no va en este wizard de
            # Movimientos — va por su propio botón.
            hint = ""
            try:
                from .tenencia import looks_like_cocos_tenencia
                if looks_like_cocos_tenencia(lines[0]) or looks_like_cocos_tenencia(decoded[0][0][0]):
                    hint = (' Si subiste el Estado de Cuenta (Portfolio) de Cocos, ese no va acá: '
                            'subílo aparte con el botón "Estado de Cuenta Cocos".')
            except Exception:
                pass
            return (
                b"", "",
                f"Los archivos no coinciden en formato. "
                f"'{name}' tiene un header distinto al primero. "
                f"Subí archivos del mismo broker/export.{hint}",
                [],
            )
        parts.extend(lines[1:])  # skip header de archivos 2..N

    # Dedup ENTRE archivos: dos exports con rangos SOLAPADOS traen las mismas
    # filas (caso real: "movimientos (2).csv" y "(3).csv" comparten meses) y
    # concatenarlos duplicaba todo — el dedup por fingerprint es CROSS-batch,
    # así que dentro de una misma carga no lo agarraba nadie.
    # Criterio conservador: solo se descarta una línea que YA apareció en un
    # archivo ANTERIOR, igual en todo lo que dice qué operación es (ver
    # `_clave_entre_archivos`). Dentro de un mismo archivo las repeticiones se
    # respetan — ahí sí pueden ser dos operaciones legítimas iguales (mismo día,
    # mismo monto).
    # 🔴 SE CUENTA, no alcanza con "ya vino". Sin número de operación (PPI), dos
    # compras iguales del mismo día sólo se distinguen por el saldo, que la clave
    # ignora. Bajado a media mañana, un archivo trae una; bajado a la tarde, el
    # otro trae las dos. Con un conjunto, la segunda de la tarde se descartaba
    # porque "ya había venido" una igual: se perdía una compra, y según el orden
    # de los archivos (medido por /preview + /confirm, revisión del 06/11). Cada
    # clave entra tantas veces como la trae el archivo que MÁS veces la trae. Es
    # la misma regla que `confirmed_fingerprint_counts` contra lo ya importado.
    clave = _clave_entre_archivos(parts[0])
    deduped: List[str] = [parts[0]]  # header
    por_archivo: List[str] = []      # cada archivo con su header, sin lo que ya vino
    ya_vinieron: Counter = Counter()   # clave → el máximo que trajo un archivo anterior
    dropped = 0
    for lines, _name in decoded:
        en_este: Counter = Counter()
        este_archivo: List[str] = [lines[0]]
        for ln in lines[1:]:
            key = clave(ln)
            if key:
                en_este[key] += 1
                if en_este[key] <= ya_vinieron[key]:
                    dropped += 1
                    continue
            deduped.append(ln)
            este_archivo.append(ln)
        for k, n in en_este.items():
            ya_vinieron[k] = max(ya_vinieron[k], n)
        por_archivo.append("\n".join(este_archivo))
    if dropped:
        log.info("combine_csv_files: %d filas repetidas entre archivos descartadas", dropped)
    parts = deduped

    combined_text = "\n".join(parts)
    names_joined = " + ".join(n for _, n in decoded)
    # Cap el nombre combinado para que entre en la columna file_name
    combined_name = names_joined if len(names_joined) <= 200 else names_joined[:197] + "..."
    return (combined_text.encode("utf-8"), combined_name, None, por_archivo)


def _snap_cash(x, eps: float = 1.0) -> float:
    """Redondea a 2 decimales y aplasta a 0 el ruido sub-unitario. Un export
    puede netear el cash de un sub-broker a -0,11 (residuo de comisiones/
    redondeo): no es plata real ni un overdraft, así que lo mostramos como 0.
    Saldos reales (≥ 1 unidad, positivos o negativos) se mantienen."""
    r = round(float(x), 2)
    return 0.0 if abs(r) < eps else r


# Moneda BASE de cada formato de import — usada para anclar la moneda del broker
# que el import auto-crea. A nivel de modulo para que los tests puedan verificar
# que NINGUN parser nuevo quede sin ancla (ver tests/test_format_base_currency.py).
FORMAT_BASE_CURRENCY = {
    'cocos': 'ARS', 'bullmarket': 'ARS', 'balanz': 'ARS', 'iol': 'ARS',
    # Variantes/otros parsers AR: el export de "Resultados" de Balanz y el de IEB
    # también son brokers ARS. Sin esto, fmt_base=None → no ancla la moneda del
    # padre → un broker auto-creado puede inferirse USD/USDT por mayoría de filas
    # dólar-MEP (un export AR trae muchas filas USD por las compras MEP).
    'balanz_resultados': 'ARS', 'ieb': 'ARS', 'ppi': 'ARS',
    # `balanz_movimientos` es el export que el wizard RECOMIENDA hoy, y quedó
    # fuera de esta tabla cuando se sumó el parser: su format_id no es 'balanz'.
    # Sin ancla, un export de Balanz —que trae muchas filas USD por las compras
    # MEP— hacía que el broker padre se auto-creara en USD, y las posiciones y el
    # cash EN PESOS quedaban adentro de una cuenta marcada en dólares. Es el bug
    # que reportaron los usuarios: medido en la base, 231 posiciones en pesos de
    # 23 usuarios con "Balanz" marcado USD. Mismo caso inviu (no tenía entrada).
    'balanz_movimientos': 'ARS', 'inviu': 'ARS',
    # Las dos variantes de Binance: mismo ancla que 'binance'. Sus format_id son
    # distintos ('binance_transaction_history', 'binance_futures_trade_history'),
    # así que tampoco matcheaban.
    'binance_transaction_history': 'USDT',
    'binance_futures_trade_history': 'USDT',
    # Balanz INTERNACIONAL: cuenta exterior en DÓLARES (acciones US reales, no
    # CEDEARs) → el broker 'Balanz Internacional' es USD. Explícito para que NO
    # se infiera ARS por el nombre (contiene 'balanz') ni quede ambiguo por filas.
    'balanz_internacional': 'USD',
    'binance': 'USDT', 'schwab': 'USD', 'ibkr': 'USD',
}


# Brokers cripto: el nombre manda (en Binance "USD" suele venir como USDT igual).
CRYPTO_BROKERS = frozenset({
    'binance', 'coinbase', 'kraken', 'bybit', 'kucoin', 'bitget',
    'okx', 'huobi', 'gemini', 'crypto.com', 'lemon', 'ripio', 'buenbit',
    'satoshitango', 'fiwind',
})


def _trae_pesos(filas) -> bool:
    """¿El archivo le manda plata EN PESOS a este broker? Una fila en ARS, o una
    compra de dólares con pesos (FX_ARS_TO_USD sale de la cuenta en pesos). La
    venta de dólares (FX_USD_TO_ARS) NO cuenta: sale de la cuenta en DÓLARES, y
    contarla creaba en pesos la sub-cuenta "<broker> · USD" que el archivo nombra."""
    return any((t.currency or "").upper() == "ARS" or t.operation_type == "FX_ARS_TO_USD"
               for t in filas)


def brokers_que_no_aceptan_pesos(user_brokers, fmt_base) -> frozenset:
    """Los brokers a los que una fila en PESOS no puede ir (`validate` la rechaza).

    Vale para la plantilla de Rendi (la persona elige el broker y escribe la moneda
    de cada fila) y para los formatos de broker (Cocos, Balanz…). Hasta el 28/10
    los formatos quedaban afuera porque "anclan la moneda" (`FORMAT_BASE_CURRENCY`),
    pero el ancla sólo cura un broker VACÍO (`broker_tiene_datos`): un export de
    Cocos subido a un broker en dólares con datos guardaba sus pesos en la caja en
    dólares sin un error ($1.000.000 → US$ 1.000.000). Se llama después de la
    curación, así que lo que sigue en dólares acá es lo que no se pudo curar.
    Fuera quedan los exchanges cripto (por nombre, y los formatos en USDT):
    Binance manda pares en pesos a un broker en USDT a propósito, y "Editar y
    rehacer" re-importa cualquier lote con el formato de la plantilla; cambiar eso
    sin medir cuántos son está pendiente (AUDIT_plantilla_rendi_2026-10-27.md, PL1).
    """
    if fmt_base == "USDT":
        return frozenset()
    return frozenset(n for n, b in user_brokers.items()
                     if (b.get("currency") or "") != "ARS"
                     and n.strip().lower() not in CRYPTO_BROKERS)


def broker_tiene_datos(conn, uid: int, nombre: str) -> bool:
    """¿El broker tiene algo cargado, o historia? Si no, se le puede cambiar la moneda.

    Una caja en cero NO cuenta: queda así después de revertir un import, y contarla
    impedía que "revertir y volver a subir" curara el broker. Las operaciones y las
    filas importadas vivas SÍ cuentan: un broker en dólares que vendió y retiró todo
    tiene la caja en cero y ninguna tenencia, pero su historia está en dólares y
    pasarlo a pesos la reinterpretaría. Revertir un import borra la suya, así que
    volver a subirlo sigue curando.

    ⚠️ NO MIRA LOS DEPÓSITOS Y RETIROS A MANO (`flujos_a_mano`), A PROPÓSITO. Se
    probó sumarlos (2026-10-28) y un broker en dólares con un depósito y un retiro
    de US$100 dejó de curarse: el import de un formato con moneda (Cocos) guardó
    $10.000.000 como dólares, sin un error (la curación de `run_preview` saltea al
    que tiene datos, y para esos formatos nada más rechaza los pesos). Acá "tiene
    datos" deja pasar algo peor que lo que evita. Quien sí los cuenta es la
    adopción de la sub-cuenta en dólares (`por_que_no_hay_pata_usd`), donde la
    alternativa es un rechazo que se ve."""
    if conn.execute(
        "SELECT 1 FROM positions WHERE user_id=? AND broker=? "
        "AND (COALESCE(is_cash,0)=0 OR ABS(COALESCE(invested,0)) > 0.005) LIMIT 1",
        (uid, nombre),
    ).fetchone():
        return True
    if conn.execute("SELECT 1 FROM operations WHERE user_id=? AND broker=? LIMIT 1",
                    (uid, nombre)).fetchone():
        return True
    return conn.execute(f"SELECT 1 FROM {TX_VIVAS} WHERE b.user_id=? AND n.broker=? LIMIT 1",
                        (uid, nombre)).fetchone() is not None


def que_hacer_con_pesos(conn, uid: int, user_brokers, nombre: str) -> str:
    """Le llega PLATA EN PESOS al broker `nombre`: "ok" si la puede guardar,
    "curar" si hay que pasarlo a pesos antes, "rechazar" si no se puede.

    Un broker en dólares vacío pasa a pesos (sus dólares van solos a "· USD"). Con
    datos no se toca —cambiar la moneda reinterpretaría lo que ya tiene—, y la
    sub-cuenta "<broker> · USD" de otro tampoco —ni la que se llama así sin serlo
    todavía: el primer dólar del padre la adopta—: los pesos van a su padre. La
    llaman las dos puertas por donde entran pesos a un broker existente: el import
    de movimientos (`run_preview`) y la foto de tenencia (main.py). Los exchanges
    cripto quedan afuera (ver `brokers_que_no_aceptan_pesos`).
    """
    if ((user_brokers[nombre].get("currency") or "") == "ARS"
            or nombre.strip().lower() in CRYPTO_BROKERS):
        return "ok"
    padre = nombre[:-len(" · USD")] if nombre.endswith(" · USD") else None
    if (user_brokers[nombre].get("parent_broker_id")
            or (padre and (user_brokers.get(padre) or {}).get("currency") == "ARS")
            or broker_tiene_datos(conn, uid, nombre)):
        return "rechazar"
    return "curar"


def por_que_no_hay_pata_usd(conn, uid: int, padre) -> Optional[str]:
    """Si el broker en pesos `padre` ({id, name}) NO puede tener su sub-cuenta en
    dólares "<Padre> · USD", el motivo para mostrarle a la persona; si puede, None.

    La sub-cuenta la crea o la reutiliza `_ensure_usd_sibling` (main.py), que no
    puede crearla si ya hay un broker con ese nombre que no lo es: lo ADOPTA (le
    pone el padre y lo pasa a USDT). Eso no le cambia el sentido a lo que tiene
    si ya era en dólares, o si está vacío. Uno en pesos con datos sí: sus pesos
    quedaban en una cuenta en dólares y los dólares que entraban se sumaban a
    ellos (medido: $100.000 + US$500 = "100.500" en una caja 'ARS' de un broker
    USDT). Tampoco se le saca la sub-cuenta a OTRO broker.

    La misma respuesta para todas las puertas: `_ensure_usd_sibling` la usa para
    rechazar (409), la vista previa del import para marcar las filas en dólares
    antes de confirmar (`padres_sin_pata_usd`), y la compra grupal del asesor
    para saltear sólo a ese cliente."""
    if conn.execute(
            "SELECT 1 FROM brokers WHERE user_id=? AND parent_broker_id=? AND currency='USDT'",
            (uid, padre["id"])).fetchone():
        return None
    nombre = f"{padre['name']} · USD"
    existente = conn.execute(
        "SELECT * FROM brokers WHERE user_id=? AND name=?", (uid, nombre)).fetchone()
    if not existente:
        return None
    # El padre de la que existe. Si apunta a un broker que ya no está, es una
    # sub-cuenta huérfana: se la trata como sin padre (antes se la adoptaba igual).
    suyo = existente["parent_broker_id"]
    otro = suyo and conn.execute("SELECT name FROM brokers WHERE user_id=? AND id=?",
                                 (uid, suyo)).fetchone()
    if not otro:
        suyo = None
    # `padre["id"]` es None si el padre lo crea este mismo import (vista previa).
    es_la_suya = suyo is not None and suyo == padre["id"]
    if suyo is not None and not es_la_suya:
        return (f"Hay un broker «{nombre}» que es la cuenta en dólares de "
                f"«{otro['name']}», y Rendi necesita ese nombre para los dólares de "
                f"«{padre['name']}». Escribinos y lo acomodamos.")
    # En pesos: el broker, o su caja (una caja 'ARS' con saldo en un broker en
    # dólares ya está cruzada; adoptarla la remarcaría en dólares y borraría la
    # única señal que tiene, `invariantes.check_cash_moneda`).
    en_pesos = (existente["currency"] or "").upper() not in ("USD", "USDT") or conn.execute(
        "SELECT 1 FROM positions WHERE user_id=? AND broker=? AND is_cash=1 "
        "AND (UPPER(COALESCE(asset,''))='ARS' OR UPPER(COALESCE(currency,''))='ARS') "
        "AND ABS(COALESCE(invested,0)) > 0.005 LIMIT 1", (uid, nombre)).fetchone()
    # Con datos: lo que mira `broker_tiene_datos` y, además, los depósitos y
    # retiros a mano (allá no se cuentan: ver por qué). Depositar y retirar
    # $100.000 deja la caja en cero, pero adoptarla mostraba esos pesos como
    # dólares en Movimientos. Cuentan también los anulados: un borrado se puede
    # deshacer y volvería a sumar su monto en la moneda vieja.
    con_datos = broker_tiene_datos(conn, uid, nombre) or conn.execute(
        "SELECT 1 FROM flujos_a_mano WHERE user_id=? AND broker=? LIMIT 1",
        (uid, nombre)).fetchone()
    if not en_pesos or not con_datos:
        return None
    if es_la_suya:
        # La propia sub-cuenta pasada a pesos a mano (antes de que el PUT lo
        # prohibiera): no se puede renombrar, así que la salida es otra.
        return (f"«{nombre}» es la cuenta en dólares de «{padre['name']}», pero está "
                f"marcada en pesos y tiene movimientos. Si lo que tiene son dólares, "
                f"volvé a ponerla en dólares en Configuración → Brokers; si son pesos, "
                f"pasalos a «{padre['name']}» y volvé a intentar.")
    return (f"Hay un broker «{nombre}» en pesos y con movimientos. Rendi usa ese nombre "
            f"para los dólares de «{padre['name']}». Renombralo en Configuración → "
            f"Brokers y volvé a intentar.")


def padres_sin_pata_usd(conn, uid: int, user_brokers) -> Dict[str, str]:
    """Los brokers en pesos del usuario que hoy NO pueden tener sub-cuenta en
    dólares (`por_que_no_hay_pata_usd`), con el motivo. La validación marca sus
    filas en dólares: así el problema se ve en la vista previa y no recién como
    un 409 al confirmar. También los que crea este mismo import (sin `id`
    todavía): "Cocos" es nuevo, pero "Cocos · USD" puede existir de antes."""
    out = {}
    for nombre, b in user_brokers.items():
        if b.get("currency") != "ARS":
            continue
        motivo = por_que_no_hay_pata_usd(conn, uid, {"id": b["id"], "name": nombre})
        if motivo:
            out[nombre] = motivo
    return out


def guardas_de_moneda(conn, uid: int, user_brokers, fmt_base, filas) -> Dict[str, Any]:
    """Lo que `validator.validate` necesita saber de las monedas de los brokers.
    Lo usan la vista previa y la re-validación del confirm: con una sola función
    no pueden decidir distinto.

    Además de `brokers_que_no_aceptan_pesos`, la sub-cuenta "Cocos · USD" de un
    "Cocos" en pesos al que ESTE archivo le manda dólares, aunque hoy esté en
    pesos (creada a mano, o por este mismo import): el confirm la adopta antes de
    guardar las filas (`persister.persist_batch`), todavía vacía, y los pesos que
    el archivo le mandaba entraban después a la caja ya en dólares sin que ningún
    chequeo lo viera. Sólo con dólares al padre en el archivo: sin ellos no se
    adopta, y si no se puede adoptar (`padres_sin_pata_usd`) tampoco; rechazar
    sus pesos no protegía nada."""
    sin_pata = padres_sin_pata_usd(conn, uid, user_brokers)
    sin_pesos = set(brokers_que_no_aceptan_pesos(user_brokers, fmt_base))
    if not fmt_base:
        for t in filas:
            pata = f"{t.broker} · USD"
            if (((t.currency or "").upper() in ("USD", "USDT")
                    or t.operation_type in ("FX_ARS_TO_USD", "FX_USD_TO_ARS"))
                    and (user_brokers.get(t.broker) or {}).get("currency") == "ARS"
                    and t.broker not in sin_pata and pata in user_brokers):
                sin_pesos.add(pata)
    return {"brokers_sin_pesos": frozenset(sin_pesos), "padres_sin_pata_usd": sin_pata}


def escrituras_para_cambiar_moneda(uid: int, nombre: str, moneda: str) -> List[tuple]:
    """Las escrituras que cambian la moneda de un broker: la del broker y las DOS
    marcas de moneda de su caja, que la acompañan siempre.

      · `asset` (el rótulo): lo miran la pantalla y `invariantes.check_cash_moneda`.
      · `currency`: el arranque (init_db) la completa desde el rótulo, y
        `behavioral._native_ccy` la lee ANTES que el rótulo y el broker. Es la que
        usan `_position_value_usd` —metas, tableros e insights de la IA, reportes—
        para decidir si la caja se pasa de pesos a dólares.

    Sin esto, la caja en cero que deja un import revertido quedaba "USD" (las dos
    marcas) en un broker ya en pesos, y los pesos que entraban después se sumaban
    ahí: medido, $1.500.000 de una foto valían US$1.500.000 para esos lectores.
    El mismo criterio que el arranque: rótulo 'ARS' → ARS; 'USD'/'USDT' → USD.

    Si se puede cambiar lo decide quien llama: el import y la foto, sólo con el
    broker vacío (`que_hacer_con_pesos`); la edición a mano, la persona."""
    caja = asset_de_caja(moneda)
    return [("UPDATE brokers SET currency=? WHERE user_id=? AND name=?", (moneda, uid, nombre)),
            ("UPDATE positions SET asset=?, currency=? WHERE user_id=? AND broker=? AND is_cash=1",
             (caja, "ARS" if caja == "ARS" else "USD", uid, nombre))]


def moneda_de_broker_nuevo(nombre: str, filas, fmt_base=None) -> str:
    """La moneda con la que el import crea un broker que el usuario no tenía.

      1. Nombre cripto conocido → USDT.
      2. Moneda base del formato (Cocos → ARS, Schwab → USD…) → ésa.
      3. Si el archivo le manda PESOS → ARS. Sus filas en dólares van solas al
         sub-broker "<nombre> · USD" (`route_by_currency`).
      4. Mayoría USDT → USDT; si no, USD.

    ⚠️ EL PASO 3 ERA "MAYORÍA DE FILAS", Y ESO GUARDABA PESOS COMO DÓLARES. Un
    broker en dólares no tiene dónde poner pesos: el importador los suma a su caja
    tal cual, sin convertir (un depósito de $1.000.000 + US$500 quedaba como
    "US$1.000.500"), y las conversiones MEP se rechazan. La combinación que sí
    funciona es la inversa —broker en pesos con su sub-cuenta en dólares—, así que
    si hay pesos, el broker es en pesos. Con la plantilla de Rendi (el único
    formato sin moneda base) alcanzaba con un empate: medido con la historia de la
    auditoría, sacar UNA venta en pesos (9 filas en pesos, 9 en dólares) dejaba el
    broker en USD y el rendimiento en +0,2 % contra +25,2 % real
    (AUDIT_plantilla_rendi_2026-10-27.md, PL1). Es el mismo bug que ya había
    pasado con Balanz (231 posiciones en pesos de 23 usuarios, ver
    `FORMAT_BASE_CURRENCY`), arreglado entonces formato por formato.
    """
    if (nombre or "").strip().lower() in CRYPTO_BROKERS:
        return "USDT"
    if fmt_base:
        return fmt_base
    filas = list(filas)
    if _trae_pesos(filas):
        return "ARS"
    usd = sum(1 for t in filas if (t.currency or "").upper() == "USD")
    usdt = sum(1 for t in filas if (t.currency or "").upper() == "USDT")
    return "USDT" if usdt > usd else "USD"


class _BrokersCambiaron(Exception):
    """Entre que la vista previa leyó los brokers y fue a escribir, alguien los
    renombró, creó o borró. Lo decidido con los nombres de antes no vale."""


def _brokers_por_id(conn, uid: int) -> Dict[int, str]:
    return {r["id"]: r["name"] for r in conn.execute(
        "SELECT id, name FROM brokers WHERE user_id=?", (uid,)).fetchall()}


def run_preview(conn, *, uid: int, **kw) -> Dict[str, Any]:
    """Ejecuta el pipeline hasta preview. Persiste el batch (status='preview')
    y devuelve el preview + session_id (== batch_id).

    🔴 UN RENOMBRE EN EL MEDIO. La vista previa lee los brokers al principio y
    escribe todo al final (ver `_escrituras_diferidas`). Si en ese rato se renombra
    un broker, el renombre reescribe el nombre en las filas que YA existen, y el
    lote se escribía después con el nombre viejo: filas de ningún broker, que al
    confirmar llegaban a posiciones y cierres mensuales (medido el 30/10/2026 en
    los dos motores, tests/test_renombrar_broker_durante_import.py). Antes de
    escribir se toma el turno de la cuenta y se compara con lo leído; si cambió,
    se rehace con el turno ya tomado, y ahí ya nadie puede meterse en el medio.
    Rehacer es raro (hace falta renombrar justo en ese segundo) y no deja nada a
    medias: hasta ese punto la vista previa sólo leyó."""
    try:
        return _run_preview_una_vez(conn, uid=uid, **kw)
    except _BrokersCambiaron:
        return _run_preview_una_vez(conn, uid=uid, **kw)


def _parsear(parser, content: str, file_name: Optional[str],
             partes: Optional[List[str]]) -> ParseResult:
    """El lector sobre lo que subió la persona: el combinado, o cada archivo por
    separado si el lector lo pide (`Parser.lee_cada_archivo_aparte`, ver
    `juntar_archivos`). Leídos de a uno, las filas se numeran seguidas, como si
    fuera el combinado: el número une cada fila con sus errores."""
    if not (partes and len(partes) > 1 and getattr(parser, "lee_cada_archivo_aparte", False)):
        return parser.parse(content, file_name=file_name)
    total = ParseResult()
    hasta = 0          # el número más alto de fila usado por los archivos anteriores
    omitidas = 0       # idem para las omitidas, que van en negativo (ver RowError)
    lineas = 0         # filas de datos de los archivos anteriores ("Fila N")
    vistos = set()     # un error del archivo entero (fila 0) se informa una vez
    for texto in partes:
        r = parser.parse(texto, file_name=file_name)
        # Las filas de este archivo arrancan después del número más alto ya usado,
        # también si el lector numera alguna con 0 (el Histórico compacto emite
        # así su saldo de apertura).
        corrimiento = hasta + 1 - min([1] + [x.row_index for x in r.raw_rows])
        for raw in r.raw_rows:
            raw.row_index += corrimiento
            total.raw_rows.append(raw)
        for e in r.parse_errors:
            if e.row_index == 0:
                if (e.code, e.message) in vistos:
                    continue
                vistos.add((e.code, e.message))
            elif e.row_index > 0:
                e.row_index += corrimiento
            else:
                e.row_index += omitidas
            if e.file_row:
                e.file_row += lineas
            total.parse_errors.append(e)
        hasta = max([hasta] + [x.row_index for x in total.raw_rows]
                    + [e.row_index for e in total.parse_errors])
        omitidas = min([omitidas] + [e.row_index for e in total.parse_errors])
        lineas += max(len(texto.splitlines()) - 1, 0)
    return total


def _run_preview_una_vez(
    conn,
    *,
    uid: int,
    file_bytes: bytes,
    file_name: Optional[str],
    broker_hint: Optional[str],            # broker default si la fila no lo trae
    parser_format: Optional[str],
    mapping: Optional[Dict[str, Any]] = None,   # mapping de columnas (formato libre)
    route_by_currency: bool = False,            # si True y broker es ARS, rutear USD al sub-broker
    partes: Optional[List[str]] = None,         # cada archivo de la subida (`juntar_archivos`)
) -> Dict[str, Any]:
    # Lo PRIMERO que se lee de los brokers: contra esto se compara antes de escribir.
    brokers_leidos = _brokers_por_id(conn, uid)
    # El broker fijo del mapeo lo eligió la persona en el asistente: es una
    # referencia a uno de SUS brokers. Si la pantalla quedó abierta mientras lo
    # renombraban en otra, manda el nombre de antes — y el importador creaba de
    # nuevo un broker con ese nombre y metía el archivo ahí (auditoría
    # 2026-10-11). Lo que dice el ARCHIVO (su columna de broker) no se toca.
    if mapping:
        mapping = _renombre_broker.plantilla_con_broker_de_hoy(conn, uid, mapping)
    if len(file_bytes) > MAX_FILE_BYTES:
        return {"error": f"El archivo excede el límite de {MAX_FILE_BYTES // 1_000_000} MB."}

    fh = _file_hash(file_bytes)
    duplicate_of = find_duplicate_batch(conn, uid, fh)

    # Decode / convertir a CSV. to_csv_text maneja .xlsx (convierte la primera
    # hoja a CSV) y CSV en texto (utf-8-sig / latin-1).
    try:
        content = to_csv_text(file_bytes)
    except ValueError as ex:
        return {"error": str(ex)}

    # Si viene un mapping explícito, lo aplicamos para traducir el CSV a los
    # headers internos de Rendi. Después corremos el RendiGenericParser sobre
    # ese intermedio. Esto desacopla el formato del usuario del pipeline.
    parser = get_parser("rendi_generic")
    if mapping:
        m = Mapping.from_dict(mapping)
        translated, err = apply_mapping(content, m)
        if err:
            return {"error": err}
        content = translated
    elif parser_format and parser_format != "rendi_generic":
        # Otros parsers (binance/cocos/balanz) — placeholder por ahora
        candidate = get_parser(parser_format)
        if candidate is None:
            return {"error": f"Formato '{parser_format}' desconocido."}
        if not candidate.is_supported:
            return {"error": f"El parser '{candidate.display_name}' aún no está disponible."}
        parser = candidate

    # Parsear
    parse_result = _parsear(parser, content, file_name, partes)

    # Fallback robusto: si se eligió un parser ESPECÍFICO que no matchea el
    # archivo (headers mismatch → 0 filas), reintentamos con autodetect sobre
    # los headers reales. Cubre el caso del usuario que en el wizard elige
    # "Balanz" (que defaultea al export de Órdenes) pero subió el de Resultados
    # —o viceversa— y, en general, cualquier broker con >1 formato de export.
    if (parse_result.parse_errors and not parse_result.raw_rows
            and parser.format_id != "rendi_generic"):
        try:
            import csv as _csv, io as _io
            headers = next(_csv.reader(_io.StringIO(content)), [])
        except Exception:
            headers = []
        auto = autodetect(headers)
        if auto is not None and auto.format_id != parser.format_id:
            alt = _parsear(auto, content, file_name, partes)
            if alt.raw_rows:
                parser, parse_result = auto, alt

    if parse_result.parse_errors and not parse_result.raw_rows:
        # Error fatal a nivel archivo
        return {
            "error": parse_result.parse_errors[0].message,
            "errors": [e.to_dict() for e in parse_result.parse_errors],
        }
    if len(parse_result.raw_rows) > MAX_ROWS:
        return {"error": f"El archivo tiene más de {MAX_ROWS} filas. Dividilo en partes."}

    # Plata que sólo cambió de sub-cuenta dentro del mismo broker ("Movimiento
    # Manual / Renta CV 7.000 a Cable", "Compensación de monedas"…): no es ganancia
    # ni retiro. Va ACÁ, sobre la salida de cualquier parser y antes de guardar las
    # filas, para que el confirm —que vuelve a leer esas filas— vea lo mismo que el
    # preview. Ver `importing/movimientos_internos.py`.
    parse_result.raw_rows = _movimientos_internos.neutralizar(parse_result.raw_rows)
    # Cauciones (APCOLCON/APCOLFUT…): las dos patas de un mismo día se reducen a
    # su interés neto. Leídas por signo, el interés quedaba como capital aportado
    # (Balanz, lector genérico) o inflaba la ganancia realizada por el capital
    # entero (inviu). Mismo lugar y mismo motivo que el paso de arriba. Los días
    # que el usuario YA tiene importados con las patas sueltas no se netean: así
    # el anti-duplicados los reconoce y el interés no entra dos veces. Ver
    # `importing/cauciones.py`.
    if _cauciones.hay_patas((r.data or {}).get("notas") for r in parse_result.raw_rows):
        _cauc_patas, _ = _cauciones.en_la_base(conn, uid)
        parse_result.raw_rows = _cauciones.netear(parse_result.raw_rows,
                                                  ya_en_patas=_cauc_patas)

    # Normalizar (lo mismo que hace la confirmación con «Estado inicial»)
    normalized, norm_errors = interpretar_filas(conn, uid, parse_result.raw_rows)

    # Normalizar nombres de broker: case-insensitive + trim. Evita que
    # "Cocos capital" y "Cocos Capital" (o "  cocos capital  ") se traten
    # como brokers distintos.
    user_brokers = fetch_user_brokers(conn, uid)
    canonical_by_norm = {name.strip().lower(): name for name in user_brokers}
    # Re-asignar tx.broker al nombre canónico existente si hay match
    for tx in normalized:
        if not tx.broker:
            continue
        key = tx.broker.strip().lower()
        if key in canonical_by_norm:
            tx.broker = canonical_by_norm[key]

    # Moneda base CONOCIDA por parser: la plataforma define la moneda del broker.
    # Cocos/IOL/Balanz/Bullmarket → ARS; Binance → USDT; Schwab/IBKR → USD. Gana
    # sobre cualquier inferencia por mayoría de filas (un export de Cocos trae más
    # filas USD por las compras dólar-MEP, pero el broker es ARS). Solo aplica a
    # parsers específicos; el genérico ('rendi_generic') no está y sigue por fila.
    fmt_base = FORMAT_BASE_CURRENCY.get(parser.format_id)

    # 🔴 LAS ESCRITURAS SOBRE `brokers` SE DIFIEREN. En SQLite la PRIMERA
    # escritura de la transacción toma el candado de toda la base, y de ahí en
    # adelante cualquier otro usuario que quiera escribir espera (15 s) y muere
    # con "database is locked". El comentario de más abajo (sobre el DELETE de
    # previews vencidos) explicaba que el candado se tomaba "recién cuando de
    # verdad vamos a escribir" — pero estas dos escrituras (curar la moneda del
    # broker y crear el broker nuevo) ya lo tomaban 150 líneas ANTES, y lo
    # retenían durante la validación, el análisis de traspasos y el resto del
    # parseo. Reporte real: un asesor vio "database is locked" en la
    # previsualización (2026-09-20). Acá sólo se DECIDE qué escribir; la
    # escritura sale junto con el resto, al final.
    _escrituras_diferidas: List[tuple] = []   # (sql, params, callback(lastrowid))

    # Auto-heal: si el broker destino YA existe con una moneda distinta a la base
    # de la plataforma (típico: lo creó un preview viejo con el bug de inferencia,
    # ej. "Cocos" quedó en USD) y está VACÍO (sin posiciones), le corregimos la
    # moneda. Así un re-import no queda pegado a un broker mal etiquetado. Si ya
    # tuviera posiciones cargadas, NO lo tocamos — el usuario debe revertir ese
    # import primero (cambiar la moneda reinterpretaría su data).
    # Sin moneda base (la plantilla de Rendi), la misma curación vale para el caso
    # que rompe la plata: el broker quedó en dólares (un import viejo con la regla
    # de mayoría) y el archivo le manda pesos. Así "revertir y volver a subir"
    # arregla la cuenta. Un broker ya ARS no se toca.
    _filas_por_broker: Dict[str, List[Any]] = {}
    for tx in normalized:
        if tx.broker:
            _filas_por_broker.setdefault(tx.broker, []).append(tx)
    healed_targets = set()
    for tx in normalized:
        name = tx.broker
        if not name or name in healed_targets:
            continue
        healed_targets.add(name)
        info = user_brokers.get(name)
        if not info:
            continue
        if fmt_base:
            target = fmt_base
            if info.get("currency") == target or broker_tiene_datos(conn, uid, name):
                continue
        elif (_trae_pesos(_filas_por_broker.get(name, []))
                and que_hacer_con_pesos(conn, uid, user_brokers, name) == "curar"):
            target = "ARS"
        else:
            continue
        _escrituras_diferidas.extend(
            (sql, params, None) for sql, params in escrituras_para_cambiar_moneda(uid, name, target))
        info["currency"] = target

    # Auto-crear brokers que aparecen en el CSV pero no existen para este
    # usuario, con la moneda de `moneda_de_broker_nuevo`. Si dos filas tienen el
    # mismo broker con casing distinto (ej.: "Bull Market" + "bull market"), las
    # agrupamos bajo el primer casing visto.
    new_brokers_created: List[Dict[str, Any]] = []
    pending: Dict[str, Dict[str, Any]] = {}  # norm_key → {first_name, rows}
    for tx in normalized:
        if not tx.broker:
            continue
        key = tx.broker.strip().lower()
        if key in canonical_by_norm:
            continue  # ya existe
        if key not in pending:
            pending[key] = {"first_name": tx.broker.strip(), "rows": []}
        pending[key]["rows"].append(tx)

    for key, info in pending.items():
        rows_for_broker = info["rows"]
        broker_name = info["first_name"]
        inferred = moneda_de_broker_nuevo(broker_name, rows_for_broker, fmt_base)
        new_brokers_created.append({
            "name": broker_name,
            "currency": inferred,
            "rows": len(rows_for_broker),
        })
        _entry = {
            "id": None,   # lo completa la escritura diferida (validate no lo usa)
            "name": broker_name,
            "currency": inferred,
            "parent_broker_id": None,
        }
        user_brokers[broker_name] = _entry
        _escrituras_diferidas.append((
            "INSERT INTO brokers (user_id, name, currency) VALUES (?,?,?)",
            (uid, broker_name, inferred),
            (lambda rid, _e=_entry: _e.__setitem__("id", rid))))
        canonical_by_norm[key] = broker_name
        # Re-asignar las txs de este grupo al nombre canónico (por si la fila
        # vino con otro casing del mismo nombre)
        for t in rows_for_broker:
            t.broker = broker_name

    # Auto-ruteo por moneda (reemplaza el viejo toggle "¿este archivo tiene
    # operaciones en USD?"): si algún broker ARS trae filas en USD/USDT o
    # conversiones FX, esas filas se separan a un sub-broker "<Padre> · USD". La
    # moneda de cada fila es inequívoca (la trae el parser), así que el ruteo se
    # decide solo — vale tanto para single-broker (Cocos) como multi-broker. Se
    # decide ANTES de validar para que validate omita los chequeos de
    # broker-currency de las FX (el persister las rerutea al broker correcto).
    if not route_by_currency:
        for tx in normalized:
            bc = (user_brokers.get(tx.broker) or {}).get("currency")
            if bc != "ARS":
                continue
            if (tx.currency or "").upper() in ("USD", "USDT") or \
                    tx.operation_type in ("FX_ARS_TO_USD", "FX_USD_TO_ARS"):
                route_by_currency = True
                break

    # Validar (necesita estado del usuario, ya con los brokers nuevos)
    existing_pos = fetch_existing_positions(conn, uid)
    valid_txs, val_errors = validate(
        normalized,
        user_brokers=user_brokers,
        existing_positions=existing_pos,
        route_by_currency=route_by_currency,
        **guardas_de_moneda(conn, uid, user_brokers, fmt_base, normalized),
    )

    # ── Traspaso de títulos desde OTRO broker del usuario ────────────────────
    # Si este import trae títulos que ENTRAN desde otro broker que también está
    # cargado en Rendi, hay que cerrar la posición de allá: el mismo papel no
    # puede estar abierto en los dos lados. Las filas van al MISMO lote, así que
    # el confirm las aplica y el revert las deshace sin código extra — y van
    # marcadas `[requiere-aprobacion]`, o sea que NO se aplican solas.
    # Ver `importing/traspasos.py` para los tres frenos.
    #
    # Las filas que el confirm va a omitir por repetidas no cuentan como
    # tenencia nueva: al volver a subir el archivo del broker que ENTREGA, sus
    # compras ya están en la base y contarlas otra vez propondría cerrar de más.
    # Tampoco la llegada que la persona ya anotó con «Mover a otro broker»: el
    # pase ya sacó esos títulos del broker de origen (D.6).
    _huellas_confirmadas = confirmed_fingerprint_counts(conn, uid)
    _anteriores = _renombre_broker.nombres_anteriores(conn, uid)
    _repetidas, _ya_traspasadas = repeticiones(
        conn, uid, valid_txs, counts=_huellas_confirmadas, anteriores=_anteriores)
    _cierres_traspaso = _traspasos.cerrar_origen_de_traspasos(
        conn, uid, valid_txs, existing_pos, repetidas=_repetidas,
        ya_traspasadas=_ya_traspasadas.indices)
    valid_txs += _cierres_traspaso

    # Combinar errores por row_index (parse + norm + validation)
    errors_by_row: Dict[int, List[RowError]] = {}
    for e in parse_result.parse_errors + norm_errors + val_errors:
        errors_by_row.setdefault(e.row_index, []).append(e)

    total_rows = len(parse_result.raw_rows)
    invalid_rows = len(errors_by_row)
    valid_rows = len(valid_txs)

    # Persistir batch en estado preview + raw_rows + normalized_tx
    batch_id = _new_id()
    # Determinar broker para el batch: el más frecuente entre las txs (o broker_hint)
    main_broker = broker_hint
    if not main_broker:
        from collections import Counter
        if normalized:
            main_broker = Counter(t.broker for t in normalized).most_common(1)[0][0]
        else:
            main_broker = "?"

    # Flag informativo para el frontend (modo "varios brokers"). El auto-ruteo
    # por moneda ya se decidió arriba, antes de validar — vale para single y
    # multi-broker por igual.
    is_multi_broker = (broker_hint is None) and (
        len({t.broker for t in valid_txs}) > 1
    )

    # Acá empieza a escribirse — y no antes. Primero los brokers que la decisión
    # de arriba dejó pendientes (curar moneda / crear), después la limpieza y el
    # batch. En SQLite la primera escritura es la que TOMA el candado: hasta esta
    # línea la función sólo leyó, así que el candado dura lo que dura escribir.
    #
    # El turno de la cuenta PRIMERO, en los dos motores, y con él tomado, ¿los
    # brokers siguen como se leyeron? (ver `run_preview`). En SQLite esto ya era la
    # primera escritura; en Postgres pone en fila al renombre, que pide lo mismo.
    # Con tope: si otro pedido de la cuenta tiene el turno y no lo suelta, se
    # contesta en vez de girar para siempre (`ESPERA_MAX_VISTA_PREVIA_S`).
    _ps.esperar_a_lo_sumo(conn, ESPERA_MAX_VISTA_PREVIA_S)
    _ps.tomar_turno(conn, uid)
    if _brokers_por_id(conn, uid) != brokers_leidos:
        raise _BrokersCambiaron()
    for _sql, _params, _cb in _escrituras_diferidas:
        _cur = conn.execute(_sql, _params)
        if _cb:
            _cb(_cur.lastrowid)
    # Limpieza de previews vencidos DE LA CUENTA, junto con el resto de las escrituras.
    cleanup_stale_previews(conn, uid)

    conn.execute(
        """INSERT INTO import_batches
           (id, user_id, broker, parser_format, file_name, file_hash,
            total_rows, valid_rows, invalid_rows, status, route_by_currency)
           VALUES (?,?,?,?,?,?,?,?,?, 'preview', ?)""",
        (batch_id, uid, main_broker, parser.format_id, file_name, fh,
         total_rows, valid_rows, invalid_rows, 1 if route_by_currency else 0),
    )

    # Insertar raw_rows + normalized_tx (asignamos los row_id en el camino)
    raw_id_by_index: Dict[int, int] = {}
    for raw in parse_result.raw_rows:
        errs = errors_by_row.get(raw.row_index, [])
        status = "invalid" if errs else "valid"
        cur = conn.execute(
            """INSERT INTO import_raw_rows (batch_id, row_index, raw_json, status, errors_json)
               VALUES (?,?,?,?,?)""",
            (batch_id, raw.row_index, json.dumps(raw.data, ensure_ascii=False),
             status, json.dumps([e.to_dict() for e in errs], ensure_ascii=False) if errs else None),
        )
        raw_id_by_index[raw.row_index] = cur.lastrowid

    # Las filas SINTÉTICAS (cierres de traspaso) no salieron del archivo, así que
    # no tienen RawRow: se les crea una acá para que el confirm y el revert las
    # puedan mapear igual que a las demás. Mismo patrón que `store_preview_txs`
    # con la foto de tenencia. Su row_index es NEGATIVO, la convención que ya usa
    # el resto del sistema para distinguir "esto no vino del archivo".
    for tx in valid_txs:
        if tx.row_index in raw_id_by_index:
            continue
        cur = conn.execute(
            """INSERT INTO import_raw_rows (batch_id, row_index, raw_json, status, errors_json)
               VALUES (?,?,?, 'valid', NULL)""",
            (batch_id, tx.row_index, json.dumps(
                {"asset": tx.asset_symbol, "op": tx.operation_type,
                 "qty": tx.quantity, "price": tx.unit_price, "notes": tx.notes},
                ensure_ascii=False)))
        raw_id_by_index[tx.row_index] = cur.lastrowid

    # Huellas ya confirmadas — para anticipar en la previsualización EXACTAMENTE
    # lo que el confirm va a omitir (mismo helper, mismo conteo), con lo que ya
    # entró por un pase («Mover a otro broker»).
    duplicate_row_indices: List[int] = sorted(filas_repetidas(
        conn, uid, valid_txs, counts=_huellas_confirmadas, anteriores=_anteriores,
        ya=_ya_traspasadas))

    # Fase 4: tc_blue stamp at write time
    tc_blue_at_import = _read_user_tc_blue(conn, uid)
    _hist = fx_version(conn, uid) == FX_V2

    for tx in valid_txs:
        fp = _row_fingerprint(tx)
        gross_usd = stamp_tx_gross_usd(tx, tc_blue_at_import,
                                            conn=conn if _hist else None,
                                            date=tx.date if _hist else None)
        # Audit follow-up: ALSO populate the NormalizedTx in-memory para que el
        # persister (que consume estos NormalizedTx) tenga acceso al stamped USD
        # y lo use en `_apply_cash_flow`. Sin esto, persist re-convertía con
        # runtime tc_blue → drift potencial.
        tx.gross_amount_usd = gross_usd
        conn.execute(
            """INSERT INTO import_normalized_tx
               (batch_id, raw_row_id, date, broker, operation_type, asset_symbol, asset_name, asset_type,
                quantity, unit_price, gross_amount, fees, taxes, currency, settlement_currency, notes,
                fingerprint, gross_amount_usd, transfer_out, transfer_in, tc_compra,
                asset_symbol_raw)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (batch_id, raw_id_by_index[tx.row_index], tx.date, tx.broker, tx.operation_type,
             tx.asset_symbol, tx.asset_name, tx.asset_type,
             tx.quantity, tx.unit_price, tx.gross_amount,
             tx.fees, tx.taxes, tx.currency, tx.settlement_currency, tx.notes,
             # `transfer_out` marca la VENTA que NO es venta: el título se fue a
             # otro broker / wallet y se cierra A COSTO (P&L 0). El confirm lo
             # relee de esta tabla, así que si no se escribe acá el flag muere en
             # el round-trip y el persister bookea el costo entero como PÉRDIDA
             # FANTASMA. Faltaba justo en este INSERT — el del importador de
             # ARCHIVOS — que es el que usan IEB (RETR), PPI ("Retiro de
             # Títulos"), Binance (retiro a wallet) y Balanz (Transferencia
             # Externa Débito). `store_preview_txs` (foto de tenencia) sí lo
             # guardaba: el arreglo estaba escrito y no se había propagado.
             fp, gross_usd, 1 if getattr(tx, "transfer_out", False) else 0,
             1 if getattr(tx, "transfer_in", False) else 0,
             tx.tc_compra,
             # El ticker del broker: la huella de arriba sale de él y el confirm
             # la recalcula desde esta tabla. Sin guardarlo, la recalculaba con el
             # ticker de Rendi y el anti-duplicados no reconocía fondos ni bonos D.
             getattr(tx, "asset_symbol_raw", None)),
        )

    preview_payload = build_preview(
        total_rows=total_rows,
        valid_txs=valid_txs,
        errors_by_row=errors_by_row,
        parser_format=parser.format_id,
        file_name=file_name,
        duplicate_of_batch_id=duplicate_of,
    )
    # Lo que el usuario tiene que aprobar: un traspaso de títulos desde otro
    # broker suyo. Va desglosado —una línea por título— porque esto TOCA UN
    # BROKER QUE NI SIQUIERA ESTÁ IMPORTANDO, y eso sorprende.
    preview_payload["traspasos"] = [
        {"broker_origen": t.broker, "activo": t.asset_symbol,
         "cantidad": t.quantity, "valor": t.gross_amount,
         "moneda": t.currency, "fecha": t.date,
         "broker_destino": _traspasos.destino_de(t.notes)}
        for t in _cierres_traspaso if t.operation_type == "SELL"
    ]
    # «Mover a otro broker» (E8). Lo que ya entró por un pase y no se cuenta de
    # nuevo; si el archivo cambiaría la historia anterior a un pase (o trae una
    # llegada o una salida que no cuadra con su fecha), por qué no puede entrar —el
    # confirm lo vuelve a mirar y responde 409 con el mismo texto—. La cuenta es la
    # del confirm sobre lo que entraría por defecto: sin los repetidos y sin lo que
    # espera aprobación (lo propuesto que nadie aprobó no entra).
    preview_payload["ya_traspasados"] = [
        {k: d[k] for k in ("fecha", "activo", "cantidad", "broker", "lado")}
        for d in _ya_traspasadas.detalle]
    # Los `row_index` que se omiten POR UN PASE (la llegada o la salida y el depósito
    # compensatorio de cada llegada). Van también en `duplicate_row_indices` (D.2.3: la
    # vista previa anticipa exactamente lo que el confirm omite), y el asistente los
    # resta del cartel «filas ya estaban importadas»: ése explica la huella («misma
    # fecha + broker + tipo…»), que no es por qué se omiten éstas (ya las dice
    # «Ya las cargaste con «Mover a otro broker»»).
    preview_payload["filas_de_pases"] = sorted(_ya_traspasadas.indices)
    preview_payload["avisos_de_pases"] = list(_ya_traspasadas.avisos)
    _sin_aprobar = {t.row_index for t in valid_txs
                    if _requiere_aprobacion_notas(getattr(t, "notes", None))}
    preview_payload["cambian_un_pase"] = _pases.freno_del_import(
        conn, uid, valid_txs, ya=_ya_traspasadas,
        sin=set(duplicate_row_indices) | _sin_aprobar)
    preview_payload["session_id"] = batch_id
    preview_payload["route_by_currency"] = route_by_currency
    preview_payload["is_multi_broker"] = is_multi_broker
    preview_payload["new_brokers_created"] = new_brokers_created
    preview_payload["duplicate_row_indices"] = duplicate_row_indices

    # Aviso de re-import: si los brokers de este import YA tienen posiciones,
    # volver a importar puede DUPLICAR (ej. subir Órdenes y luego Resultados del
    # mismo broker, o reimportar el mismo archivo). El dedup por fila no atrapa el
    # caso de exports distintos del mismo portfolio (mismos trades, valores
    # distintos). El front muestra un aviso para que el user revierta el anterior
    # si está cargando lo mismo de nuevo.
    _import_brokers = {(tx.broker or "").strip() for tx in normalized if tx.broker}
    _existing_brokers = {b for (b, _a) in existing_pos.keys()}
    preview_payload["brokers_already_imported"] = sorted(
        b for b in _import_brokers if b and b in _existing_brokers
    )

    # Cash simulation pre-confirm: detecta filas que pondrían el cash en
    # negativo y reporta como warnings (no errores — el persister permite
    # overdraft, esto es informativo).
    if valid_txs:
        starting_cash: Dict[Tuple[str, str], float] = {}
        for r in conn.execute(
            """SELECT p.broker, br.currency, p.invested
                 FROM positions p
                 JOIN brokers br ON br.name = p.broker AND br.user_id = p.user_id
                WHERE p.user_id=? AND p.is_cash=1""",
            (uid,),
        ).fetchall():
            starting_cash[(r["broker"], r["currency"])] = float(r["invested"] or 0)

        sim = simulate_cash(
            valid_txs,
            user_brokers=user_brokers,
            starting_cash=starting_cash,
            route_by_currency=route_by_currency,
        )
        preview_payload["cash_warnings"] = [
            {
                "row_index": w.row_index,
                "broker": w.broker,
                "currency": w.currency,
                "new_balance": round(w.new_balance, 2),
                "op_type": w.op_type,
                "message": w.message,
            }
            for w in sim.warnings
        ]
        preview_payload["projected_cash"] = [
            {
                "broker": broker,
                "currency": currency,
                "balance": _snap_cash(balance),
            }
            for (broker, currency), balance in sorted(sim.final_balances.items())
        ]
        # Higiene de re-import (#3): el `projected_cash` de arriba está APILADO
        # sobre el cash que ya tenías en la DB (starting_cash). Si esto es un
        # re-import del mismo portfolio (no un alta incremental), ese apilado
        # distorsiona el resultado — arrancás de un saldo viejo en vez de cero.
        # Exponemos también el cash STANDALONE (este archivo SOLO, desde cero)
        # para que el front pueda mostrar "este archivo, por sí solo, deja tu
        # cash en X" y el usuario detecte que está re-importando sobre data vieja
        # (combinado con `brokers_already_imported`). No cambia la persistencia.
        preview_payload["projected_cash_standalone"] = [
            {
                "broker": broker,
                "currency": currency,
                "balance": _snap_cash(balance - starting_cash.get((broker, currency), 0.0)),
            }
            for (broker, currency), balance in sorted(sim.final_balances.items())
        ]

    # Seed suggestions: si el CSV referencia activos sin posición previa
    # (sells que consumen stock no presente en el archivo) o tiene overdrafts
    # sobre cash que no fue depositado antes, ofrecemos al usuario cargar un
    # "estado inicial". El seed se aplica al confirmar y precisa cost basis
    # real para esas posiciones (sin seed, el persister auto-sintetiza al
    # precio de venta → P&L = 0 sobre la porción faltante).
    #
    # Detección de stock shortfall: ya no viene del validator (que ahora
    # acepta todos los sells — history-as-truth). Re-simulamos acá usando
    # `valid_txs` + `existing_pos` y registramos filas que dejarían stock
    # negativo. Solo se usa para alimentar las sugerencias; no bloquea.
    err_insufficient_indices: set = set()
    if valid_txs:
        from .schema import OP_BUY as _OP_BUY, OP_SELL as _OP_SELL
        sim_qty: Dict[Tuple[str, str], float] = dict(existing_pos)
        sorted_for_sim = sorted(valid_txs, key=lambda t: (
            t.date, 0 if t.operation_type == _OP_BUY else 1, t.row_index,
        ))
        for tx in sorted_for_sim:
            if tx.operation_type == _OP_BUY:
                k = (tx.broker, tx.asset_symbol or "")
                sim_qty[k] = sim_qty.get(k, 0.0) + (tx.quantity or 0)
            elif tx.operation_type == _OP_SELL:
                k = (tx.broker, tx.asset_symbol or "")
                avail = sim_qty.get(k, 0.0)
                if (tx.quantity or 0) > avail + 1e-9:
                    err_insufficient_indices.add(tx.row_index)
                sim_qty[k] = sim_qty.get(k, 0.0) - (tx.quantity or 0)

    # build_suggestions detecta el caso vía `val_errors` con code INSUFFICIENT_STOCK,
    # pero ya no los emitimos. Fabricamos un RowError shim para no tocar la API
    # del seed module (que es estable y la usan otros tests).
    from .schema import RowError as _RowError
    shim_errors = list(val_errors) + [
        _RowError(ridx, "cantidad", "INSUFFICIENT_STOCK", "")
        for ridx in err_insufficient_indices
    ]
    cash_warnings_obj = sim.warnings if valid_txs else []
    # final_balance para el back-cálculo del seed (front: deposit = saldo_hoy − F).
    # Tiene que ser el saldo que el CSV produce ARRANCANDO DE CERO, NO el que
    # incluye el cash que el user ya tenía en la DB (starting_cash) — el depósito
    # sintético del seed es justamente lo que crea ese cash pre-CSV. Standalone =
    # sim.final − starting_cash = Σ(deltas del CSV). Sin esto, en re-imports /
    # "Editar y rehacer" (broker con cash previo) el back-cálculo daba mal.
    standalone_final = (
        {k: _snap_cash(float(v) - float(starting_cash.get(k, 0.0))) for k, v in sim.final_balances.items()}
        if valid_txs else {}
    )
    # La moneda de cada broker AL CONFIRMAR: una "Cocos · USD" que hoy está en
    # pesos y este lote adopta queda en dólares (`cash_sim.pasan_a_dolares`). Con
    # la de hoy, el "Estado inicial" le pedía su saldo en pesos y el confirm frenaba.
    brokers_al_confirmar = dict(user_brokers)
    for _p in (sim.pasan_a_dolares if valid_txs else ()):
        if _p in brokers_al_confirmar:
            brokers_al_confirmar[_p] = {**brokers_al_confirmar[_p], "currency": "USDT"}
    seed_suggestions = _seed.build_suggestions(
        valid_txs=valid_txs,
        val_errors=shim_errors,
        cash_warnings=cash_warnings_obj,
        user_brokers=brokers_al_confirmar,
        existing_positions=existing_pos,
        all_normalized=normalized,
        final_balances=standalone_final,
    )
    if seed_suggestions:
        seed_suggestions = _seed.enrich_with_sell_assets(
            seed_suggestions,
            all_normalized=normalized,
            err_row_indices=err_insufficient_indices,
        )
        # Asegurar final_balance para TODO broker del seed — incluidos los
        # sell-only que enrich agrega SIN cash_overdraft. Sin esto el front
        # recibía F=undefined y back-calculaba deposit=saldo_hoy, ignorando los
        # deltas de cash del CSV de ese broker (p.ej. el proceeds de la venta).
        for b in seed_suggestions.get("brokers", []):
            fb = b.setdefault("final_balance", {})
            for (br, cur), val in standalone_final.items():
                if br == b.get("broker") and cur not in fb:
                    fb[cur] = round(float(val), 2)
        preview_payload["seed_suggestions"] = seed_suggestions

    # Posiciones que entraron por transferencia de securities SIN precio en el
    # CSV (caso típico: migración TD Ameritrade → Schwab, muy común en usuarios
    # AR). El parser las marcó cost_basis_pending y el validator las derivó acá.
    # Las ofrecemos como seed-assets con cantidad EXACTA para que el user cargue
    # el cost basis → de ahí sale la compra sintética. Sin esto, una posición
    # que llegó 100% por transferencia (sin un Buy posterior) se perdía.
    transfer_assets = [
        (tx.broker, tx.asset_symbol, float(tx.quantity or 0))
        for tx in normalized
        if getattr(tx, "cost_basis_pending", False)
        and tx.asset_symbol and (tx.quantity or 0) > 0
    ]
    if transfer_assets:
        if not seed_suggestions:
            _dates = [t.date for t in normalized if t.date]
            _earliest = min(_dates) if _dates else None
            seed_suggestions = {
                "needed": True,
                "earliest_csv_date": _earliest,
                "seed_date": _seed._minus_one_day(_earliest) if _earliest else None,
                "brokers": [],
                "totals": {"sell_errors": 0, "cash_warnings": 0},
            }
        _seed.enrich_with_transfer_assets(
            seed_suggestions, transfers=transfer_assets, user_brokers=brokers_al_confirmar,
        )
        for b in seed_suggestions.get("brokers", []):
            fb = b.setdefault("final_balance", {})
            for (br, cur), val in standalone_final.items():
                if br == b.get("broker") and cur not in fb:
                    fb[cur] = round(float(val), 2)
        preview_payload["seed_suggestions"] = seed_suggestions

    # Routing summary: por cada broker ARS con filas USD, cuántas van al padre
    # y cuántas al sibling. Sirve para que el frontend muestre chips claros.
    if route_by_currency and valid_txs:
        broker_currencies = dict(
            (r["name"], r["currency"])
            for r in conn.execute("SELECT name, currency FROM brokers WHERE user_id=?", (uid,))
        )
        per_broker: Dict[str, Dict[str, int]] = {}
        for tx in valid_txs:
            entry = per_broker.setdefault(tx.broker, {"ars": 0, "usd": 0})
            cur = (tx.currency or "").upper()
            if cur in ("USD", "USDT"):
                entry["usd"] += 1
            else:
                entry["ars"] += 1
        routing_breakdown = []
        for broker_name in sorted(per_broker.keys()):
            stats = per_broker[broker_name]
            broker_currency = broker_currencies.get(broker_name)
            entry = {
                "broker": broker_name,
                "broker_currency": broker_currency,
                "ars_rows": stats["ars"],
                "usd_rows": stats["usd"],
                "creates_sibling": (broker_currency == "ARS" and stats["usd"] > 0),
                "sibling_name": f"{broker_name} · USD" if broker_currency == "ARS" else None,
            }
            routing_breakdown.append(entry)
        preview_payload["routing_breakdown"] = routing_breakdown
        # Compat: campos planos para el modo single-broker que ya consume el frontend
        total_usd = sum(b["usd_rows"] for b in routing_breakdown)
        total_ars = sum(b["ars_rows"] for b in routing_breakdown)
        preview_payload["routing_summary"] = {
            "ars_rows_to_parent": total_ars,
            "usd_rows_to_sibling": total_usd,
        }
    return preview_payload


def store_preview_txs(conn, uid: int, *, broker: str, parser_format: str,
                      file_name: str, txs: List[NormalizedTx]) -> str:
    """Guarda una lista de NormalizedTx YA construidas como un batch en estado
    'preview' (import_batches + import_raw_rows + import_normalized_tx) — igual que
    run_preview pero SIN parsear/normalizar/validar. Lo usa el flujo de Tenencia
    (las seed-txs ya vienen armadas por `tenencia.build_tenencia_seed_txs`). El
    `load_session_for_confirm` + el confirm EXISTENTE las aplican sin cambios.
    Devuelve el batch_id (== session_id). Idempotente por hash de fingerprints."""
    cleanup_stale_previews(conn, uid)
    batch_id = _new_id()
    tc_blue = _read_user_tc_blue(conn, uid)
    _hist = fx_version(conn, uid) == FX_V2
    fh = _file_hash(("tenencia|" + "|".join(_row_fingerprint(t) for t in txs)).encode("utf-8"))
    n = len(txs)
    conn.execute(
        """INSERT INTO import_batches
           (id, user_id, broker, parser_format, file_name, file_hash,
            total_rows, valid_rows, invalid_rows, status, route_by_currency)
           VALUES (?,?,?,?,?,?,?,?,?, 'preview', 0)""",
        (batch_id, uid, broker, parser_format, file_name, fh, n, n, 0))
    for tx in txs:
        cur = conn.execute(
            """INSERT INTO import_raw_rows (batch_id, row_index, raw_json, status, errors_json)
               VALUES (?,?,?, 'valid', NULL)""",
            (batch_id, tx.row_index, json.dumps(
                {"asset": tx.asset_symbol, "op": tx.operation_type,
                 "qty": tx.quantity, "price": tx.unit_price, "notes": tx.notes},
                ensure_ascii=False)))
        raw_id = cur.lastrowid
        gross_usd = stamp_tx_gross_usd(tx, tc_blue,
                                            conn=conn if _hist else None,
                                            date=tx.date if _hist else None)
        tx.gross_amount_usd = gross_usd
        guardar_tx_normalizada(conn, batch_id, raw_id, tx)
    return batch_id


def guardar_tx_normalizada(conn, batch_id: str, raw_id: int, tx: NormalizedTx, *,
                           fingerprint: Optional[str] = None) -> int:
    """Escribe UNA fila en `import_normalized_tx` con todas sus columnas, y
    devuelve su id. `tx.gross_amount_usd` ya tiene que venir estampado.

    `fingerprint`: la huella del anti-duplicados. Por defecto la de `tx` tal como
    está; quien ya cambió el broker de la fila (la reparación de cauciones, que la
    escribe en la cuenta «· USD» donde vive su plata) pasa la que tenía antes, que
    es la que calcula la vista previa —el ruteo del confirm cambia el broker de la
    fila, no su huella—.

    La usan `store_preview_txs` y la reparación de los imports viejos con
    cauciones (scripts/reparar_cauciones.py). Las seis de «Mover a otro broker»
    (traspaso_id … costo_nativo) van tal cual: sólo las llena un pase entre
    brokers (importing/traspaso_a_mano.py), que escribe sus dos lotes por
    `store_preview_txs`; en el resto de las filas quedan NULL.
    `load_session_for_confirm` las devuelve: el persister las necesita en el
    confirm, que rehidrata de la base y no de la lista en memoria.
    ⚠️ La vista previa de un archivo (`_run_preview_una_vez`) y el confirm con
    «Estado inicial» (`load_session_with_seed_revalidate`) todavía escriben su
    propia copia de este INSERT, sin las seis columnas del pase."""
    cur = conn.execute(
        """INSERT INTO import_normalized_tx
           (batch_id, raw_row_id, date, broker, operation_type, asset_symbol, asset_name, asset_type,
            quantity, unit_price, gross_amount, fees, taxes, currency, settlement_currency, notes,
            fingerprint, gross_amount_usd, transfer_out, transfer_in, tc_compra,
            asset_symbol_raw,
            traspaso_id, fecha_compra, valor_usd, valor_ars, costo_usd, costo_nativo)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (batch_id, raw_id, tx.date, tx.broker, tx.operation_type,
         tx.asset_symbol, tx.asset_name, tx.asset_type,
         tx.quantity, tx.unit_price, tx.gross_amount,
         tx.fees, tx.taxes, tx.currency, tx.settlement_currency, tx.notes,
         fingerprint if fingerprint is not None else _row_fingerprint(tx),
         tx.gross_amount_usd,
         1 if getattr(tx, "transfer_out", False) else 0,
         1 if getattr(tx, "transfer_in", False) else 0,
         getattr(tx, "tc_compra", None),
         getattr(tx, "asset_symbol_raw", None),
         getattr(tx, "traspaso_id", None),
         getattr(tx, "fecha_compra", None),
         getattr(tx, "valor_usd", None),
         getattr(tx, "valor_ars", None),
         getattr(tx, "costo_usd", None),
         getattr(tx, "costo_nativo", None)))
    return cur.lastrowid


def load_session_for_confirm(conn, *, uid: int, session_id: str
                              ) -> Tuple[List[NormalizedTx], Dict[int, int]]:
    """Reconstruye la lista de NormalizedTx desde la DB para el confirm.
    También devuelve el mapping row_index → raw_row_id para que el persister
    pueda linkear los IDs creados."""
    batch = conn.execute(
        "SELECT * FROM import_batches WHERE id=? AND user_id=?", (session_id, uid),
    ).fetchone()
    if not batch:
        raise ValueError("Sesión de import no encontrada o expirada.")
    if batch["status"] != "preview":
        raise ValueError(f"Esta sesión ya está en estado '{batch['status']}'.")

    rows = conn.execute(
        """SELECT n.*, r.row_index AS r_idx
             FROM import_normalized_tx n
             JOIN import_raw_rows r ON r.id = n.raw_row_id
            WHERE n.batch_id=?
            ORDER BY n.id ASC""",
        (session_id,),
    ).fetchall()

    txs: List[NormalizedTx] = []
    raw_id_by_index: Dict[int, int] = {}
    for r in rows:
        tx = NormalizedTx(
            row_index=r["r_idx"],
            date=r["date"],
            broker=r["broker"] or batch["broker"],
            operation_type=r["operation_type"],
            asset_symbol=r["asset_symbol"],
            asset_name=r["asset_name"],
            asset_type=r["asset_type"],
            quantity=r["quantity"],
            unit_price=r["unit_price"],
            gross_amount=r["gross_amount"],
            # Fase 4: preservar el USD stamped en el round-trip a la DB. Sin esto
            # el persister lo veía None y reconvertía a tc_blue runtime (drift, y
            # con un tc_blue stale → "capital aportado" fantasma). El stamp manda.
            gross_amount_usd=(r["gross_amount_usd"] if "gross_amount_usd" in r.keys() else None),
            fees=r["fees"] or 0.0,
            taxes=r["taxes"] or 0.0,
            currency=r["currency"],
            settlement_currency=r["settlement_currency"],
            notes=r["notes"],
            # transfer_out debe sobrevivir el round-trip a la DB: el persister lo
            # honra (cierra el lote A COSTO, P&L 0, sin cash) en el confirm ANTES del
            # rebuild. Sin esto, una VENTA de ajuste de tenencia (precio 0) bookeaba
            # una pérdida fantasma en el persist, que sólo el rebuild posterior
            # corregía → si el rebuild fallaba, quedaba la pérdida. Es una columna
            # de import_normalized_tx (default 0 para filas viejas / no-tenencia).
            transfer_out=bool(r["transfer_out"]) if "transfer_out" in r.keys() else False,
            transfer_in=bool(r["transfer_in"]) if "transfer_in" in r.keys() else False,
            # tc_compra debe sobrevivir el round-trip a la DB igual que
            # transfer_out: el confirm rehidrata desde import_normalized_tx (no
            # de la lista en memoria) y NO hay re-derivación posible (a
            # diferencia de transfer_out) → si no se persiste+rehidrata, la
            # compra de CEDEAR pierde el dato antes de _persist_buy.
            tc_compra=r["tc_compra"] if "tc_compra" in r.keys() else None,
            # El ticker del broker (COCOA, AL30D), del que sale la huella
            # anti-duplicados. La previsualización la calculó y la guardó con él;
            # si acá no vuelve, el confirm la recalcula con el ticker de Rendi
            # (FCI:…, AL30), no coincide con ninguna guardada y la fila que la
            # pantalla avisó «ya estaba importada» entra de nuevo. NULL en filas
            # anteriores a la columna → cae al ticker de Rendi, como antes.
            asset_symbol_raw=(r["asset_symbol_raw"] if "asset_symbol_raw" in r.keys() else None),
            # «Mover a otro broker»: las seis vuelven igual que tc_compra (no hay de
            # dónde re-derivarlas). Sin traspaso_id el persister no reconoce las
            # patas TRASPASO_* del pase; sin fecha_compra el lote del destino
            # perdería su compra original; sin V y C no hay patas de capital.
            # NULL en las filas que no son de un pase (y en bases viejas sin la columna).
            traspaso_id=(r["traspaso_id"] if "traspaso_id" in r.keys() else None),
            fecha_compra=(r["fecha_compra"] if "fecha_compra" in r.keys() else None),
            valor_usd=(r["valor_usd"] if "valor_usd" in r.keys() else None),
            valor_ars=(r["valor_ars"] if "valor_ars" in r.keys() else None),
            costo_usd=(r["costo_usd"] if "costo_usd" in r.keys() else None),
            costo_nativo=(r["costo_nativo"] if "costo_nativo" in r.keys() else None),
        )
        txs.append(tx)
        raw_id_by_index[r["r_idx"]] = r["raw_row_id"]
    return txs, raw_id_by_index


def load_session_with_seed_revalidate(
    conn, *, uid: int, session_id: str, seed_state: Optional[Dict[str, Any]],
) -> Tuple[List[NormalizedTx], Dict[int, int]]:
    """Variante de load_session_for_confirm que re-normaliza y re-valida
    TODAS las filas crudas (incluso las que fallaron la primera validación).

    Sirve para cuando el usuario aporta un seed_state: re-corremos el validator
    con las posiciones del seed sumadas, así los SELLs que antes fallaron por
    INSUFFICIENT_STOCK ahora pasan. También re-insertamos las nuevas
    NormalizedTx en la DB para que queden auditables y revertibles.

    Si seed_state es None, comportamiento idéntico a load_session_for_confirm.
    """
    if not seed_state:
        return load_session_for_confirm(conn, uid=uid, session_id=session_id)

    batch = conn.execute(
        "SELECT * FROM import_batches WHERE id=? AND user_id=?", (session_id, uid),
    ).fetchone()
    if not batch:
        raise ValueError("Sesión de import no encontrada o expirada.")
    if batch["status"] != "preview":
        raise ValueError(f"Esta sesión ya está en estado '{batch['status']}'.")

    raw_rows_db = conn.execute(
        """SELECT id, row_index, raw_json FROM import_raw_rows
            WHERE batch_id=? ORDER BY row_index ASC""",
        (session_id,),
    ).fetchall()

    # Las filas SINTÉTICAS (row_index negativo: los cierres por traspaso de
    # `traspasos.py`, las de la foto de tenencia) no salieron del archivo: su
    # fila cruda es un resumen, no algo que el normalizador sepa leer. Releerlas
    # las tiraba por "fecha inválida" sin avisar, y con ellas el tilde de
    # "Títulos que venían de otro broker tuyo": la persona marcaba, completaba
    # sus datos, confirmaba, y el papel seguía en los dos brokers (2026-10-23).
    # Se toman tal cual las dejó la previsualización, como hace el confirm sin
    # datos completados (`load_session_for_confirm`).
    _previa = load_session_for_confirm(conn, uid=uid, session_id=session_id)[0]
    sinteticas = [t for t in _previa if t.row_index < 0]

    raw_rows: List[RawRow] = []
    raw_id_by_index: Dict[int, int] = {}
    for r in raw_rows_db:
        raw_id_by_index[r["row_index"]] = r["id"]
        if r["row_index"] < 0:
            continue
        try:
            data = json.loads(r["raw_json"]) if r["raw_json"] else {}
        except json.JSONDecodeError:
            data = {}
        raw_rows.append(RawRow(row_index=r["row_index"], data=data))

    # Re-normalizar, con los mismos pasos que la vista previa: lo que se guarda
    # tiene que ser lo que la persona vio.
    normalized, _ = interpretar_filas(conn, uid, raw_rows)

    # El broker de cada fila, como se llama HOY. El archivo crudo dice el nombre
    # que tenía al subirlo; si se renombró entre la vista previa y la
    # confirmación, el renombre ya reescribió el lote guardado (lo que usa la
    # confirmación sin «Estado inicial») pero no lo escrito en el archivo, y con
    # sólo mayúsculas/espacios las filas de ese broker caían como «broker
    # inexistente» y se descartaban callando: el import decía «ok» con 0
    # operaciones (medido el 30/10/2026 en los dos motores). Misma regla que el
    # broker fijo de una plantilla (`renombre_broker.traductor_de_hoy`).
    user_brokers = fetch_user_brokers(conn, uid)
    _de_hoy = _renombre_broker.traductor_de_hoy(conn, uid)
    for tx in normalized:
        if tx.broker:
            tx.broker = _de_hoy(tx.broker)

    # Existing positions + seed posiciones sintéticas → con esto los SELLs
    # antes inválidos pasan validación.
    existing_pos = fetch_existing_positions(conn, uid)
    seed_pos = _seed.seed_state_to_existing_positions(seed_state)
    existing_with_seed: Dict[Tuple[str, str], float] = dict(existing_pos)
    for k, v in seed_pos.items():
        existing_with_seed[k] = existing_with_seed.get(k, 0.0) + v

    route_currency = bool(batch["route_by_currency"] or 0)
    valid_txs, _errores = validate(
        normalized,
        user_brokers=user_brokers,
        existing_positions=existing_with_seed,
        route_by_currency=route_currency,
        # Las mismas guardas que la vista previa: sin esto, confirmar con "Estado
        # inicial" volvía a dejar pasar las filas en pesos que la vista previa
        # había rechazado.
        **guardas_de_moneda(conn, uid, user_brokers,
                            FORMAT_BASE_CURRENCY.get(batch["parser_format"] or ""), normalized),
    )
    # Acá las filas inválidas se descartan sin avisar (se re-validan TODAS, también
    # las que la vista previa ya había rechazado, y ésas se espera que se caigan).
    # Pero una que la vista previa dio por buena y que una guarda de moneda ahora
    # rechaza cambió de sentido entre medio: la sub-cuenta en dólares se volvió
    # imposible (le entraron pesos), o pasó a adoptarse. Descartarla perdía esa
    # plata en silencio con el import diciendo "ok"; sin "Estado inicial", el mismo
    # caso da 409. Se frena con el motivo.
    _validas_antes = {t.row_index for t in _previa}
    _cambio = next((e for e in _errores
                    if e.code in ("SIN_CUENTA_EN_DOLARES", "PESOS_EN_BROKER_EN_DOLARES")
                    and e.row_index in _validas_antes), None)
    if _cambio:
        raise ValueError(_cambio.message)
    valid_txs += sinteticas

    # Reemplazar el contenido de import_normalized_tx con la nueva validación.
    # Las filas previamente válidas + las promovidas por el seed quedan ahí;
    # las que siguen inválidas se descartan (no van a persister).
    conn.execute("DELETE FROM import_normalized_tx WHERE batch_id=?", (session_id,))
    # Fase 4: tc_blue stamp at write time
    tc_blue_at_confirm = _read_user_tc_blue(conn, uid)
    _hist2 = fx_version(conn, uid) == FX_V2
    for tx in valid_txs:
        fp = _row_fingerprint(tx)
        gross_usd = stamp_tx_gross_usd(tx, tc_blue_at_confirm,
                                            conn=conn if _hist2 else None,
                                            date=tx.date if _hist2 else None)
        # Audit follow-up: stamp también en el NormalizedTx in-memory para que
        # el persister lo use en `_apply_cash_flow` (consistencia DB ↔ memory).
        tx.gross_amount_usd = gross_usd
        conn.execute(
            """INSERT INTO import_normalized_tx
               (batch_id, raw_row_id, date, broker, operation_type, asset_symbol, asset_name, asset_type,
                quantity, unit_price, gross_amount, fees, taxes, currency, settlement_currency, notes,
                fingerprint, gross_amount_usd, transfer_out, transfer_in, tc_compra,
                asset_symbol_raw)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (session_id, raw_id_by_index[tx.row_index], tx.date, tx.broker, tx.operation_type,
             tx.asset_symbol, tx.asset_name, tx.asset_type,
             tx.quantity, tx.unit_price, tx.gross_amount,
             tx.fees, tx.taxes, tx.currency, tx.settlement_currency, tx.notes,
             # Mismo motivo que en `run_preview`: sin esto el flag muere en el
             # round-trip y la venta a costo se convierte en pérdida fantasma.
             fp, gross_usd, 1 if getattr(tx, "transfer_out", False) else 0,
             1 if getattr(tx, "transfer_in", False) else 0,
             getattr(tx, "tc_compra", None),
             getattr(tx, "asset_symbol_raw", None)),
        )

    return valid_txs, raw_id_by_index


def list_batches(conn, *, uid: int) -> List[Dict[str, Any]]:
    rows = conn.execute(
        """SELECT id, broker, parser_format, file_name, file_hash,
                  total_rows, valid_rows, invalid_rows, status,
                  created_at, confirmed_at, reverted_at
             FROM import_batches
            WHERE user_id=? AND status IN ('confirmed','reverted')
            ORDER BY created_at DESC""",
        (uid,),
    ).fetchall()
    out = [dict(r) for r in rows]
    # Los dos lotes de un pase («Mover a otro broker») no son un archivo: la lista
    # los muestra como el pase (D.2.6), con su lado ('salida' el de A, 'entrada' el
    # de B), la otra cuenta y cómo está. No se revierten ni se rehacen desde acá.
    if any(r["parser_format"] == _pases.FORMATO for r in out):
        pases = _pases.lotes_de_pases(conn, uid)
        for r in out:
            if r["parser_format"] == _pases.FORMATO:
                r["traspaso"] = pases.get(r["id"])
    return out


def reconstruct_csv_from_batch(conn, *, uid: int, batch_id: str) -> Optional[bytes]:
    """Reconstruye un CSV en formato Rendi-canónico desde las raw_rows de un
    batch. Sirve para "Editar y rehacer": revertir un import y re-procesar
    los mismos datos sin pedirle al usuario el archivo otra vez.

    Las raw_rows se almacenaron como `data` (dict) que es la salida del parser
    correspondiente — siempre en el formato canónico de Rendi (fecha/tipo/
    broker/activo/...). Por eso el reuso pasa por el parser genérico.
    """
    batch = conn.execute(
        "SELECT id FROM import_batches WHERE id=? AND user_id=?", (batch_id, uid),
    ).fetchone()
    if not batch:
        return None

    # El broker de cada fila sale de lo que decía el ARCHIVO, y lo crudo no se
    # reescribe al renombrar (hay cuentas con medio millón de filas: ver
    # renombre_broker.py). Sin traducirlo acá, rehacer creaba de nuevo un broker con
    # el nombre viejo y metía el import ahí (2026-10-09). Dos fuentes, en este orden:
    #   1. La fila INTERPRETADA de esa fila cruda (`import_normalized_tx`), que el
    #      renombre sí cambió: si hoy vive en un broker que no es el que dice el
    #      archivo (ni su "· USD"), manda donde vive. Cubre también el nombre viejo
    #      que después tomó OTRO broker.
    #   2. Las filas que nunca se aplicaron (destildadas en el asistente, o repetidas
    #      de otro archivo) no tienen fila interpretada: van por los nombres
    #      ANTERIORES de cada broker (`brokers.nombres_anteriores`). Si ese nombre hoy
    #      lo usa otro broker, sólo cuando el resto del lote confirma el destino.
    rows = conn.execute(
        """SELECT id, raw_json FROM import_raw_rows
            WHERE batch_id=? ORDER BY row_index ASC""",
        (batch_id,),
    ).fetchall()
    if not rows:
        return None
    vivos = {str(n or "").strip().lower() for (n,) in conn.execute(
        "SELECT name FROM brokers WHERE user_id=?", (uid,)).fetchall()}
    # UNA consulta para todo el import (hay índice por batch_id): preguntarlo fila
    # por fila recorría el import entero cada vez.
    broker_hoy = {rid: b for (rid, b) in conn.execute(
        "SELECT raw_row_id, MIN(broker) FROM import_normalized_tx "
        "WHERE batch_id=? GROUP BY raw_row_id", (batch_id,)).fetchall()}
    # nombre anterior → cómo se llama hoy ese broker (None si lo tuvieron dos)
    de_antes = _renombre_broker.broker_de_hoy_por_nombre_anterior(conn, uid)
    from .persister import broker_pair
    _pares = {}

    def _par(nombre: str) -> set:
        if nombre not in _pares:
            _pares[nombre] = {str(x or "").strip().lower() for x in broker_pair(conn, uid, nombre)}
        return _pares[nombre]

    parsed: List[Dict[str, Any]] = []
    sin_interpretar = []          # (fila, nombre del archivo) para la segunda pasada
    destinos = {}                 # nombre del archivo → los pares donde cayeron sus filas
    for r in rows:
        try:
            d = json.loads(r["raw_json"]) if r["raw_json"] else {}
        except json.JSONDecodeError:
            continue
        # Excluir filas sintéticas del seed — las nuevas se generan en el redo
        if d.get("_synthetic_seed"):
            continue
        # Ni la fila neta que agregó la reparación de cauciones: las patas
        # originales siguen en el lote y el redo las vuelve a juntar
        # (`cauciones.netear`). Con las dos, el interés entraba dos veces.
        if _cauciones.MARCA_REPARACION in d:
            continue
        _b = d.get("broker")
        if isinstance(_b, str) and _b.strip():
            clave, vive_en = _b.strip().lower(), broker_hoy.get(r["id"])
            if vive_en:
                destinos.setdefault(clave, set()).update(_par(vive_en))
                if clave not in _par(vive_en):
                    d["broker"] = vive_en
            else:
                sin_interpretar.append((d, clave))
        parsed.append(d)
    for d, clave in sin_interpretar:
        destino = de_antes.get(clave)
        if destino and (clave not in vivos
                        or destino.strip().lower() in destinos.get(clave, ())):
            d["broker"] = destino

    if not parsed:
        return None

    # Headers canónicos del template Rendi (mismo orden que el template).
    headers = ["fecha", "tipo", "broker", "activo", "cantidad", "precio",
                "monto", "monto_usd", "tc", "comisiones", "moneda", "notas"]
    # Si alguna fila trae una clave no estándar, la agregamos al final.
    extra_keys = set()
    for d in parsed:
        for k in d.keys():
            if k not in headers and not k.startswith("_"):
                extra_keys.add(k)
    headers = headers + sorted(extra_keys)

    import csv as _csv
    import io as _io
    buf = _io.StringIO()
    writer = _csv.DictWriter(buf, fieldnames=headers, extrasaction="ignore")
    writer.writeheader()
    for d in parsed:
        row = {h: d.get(h, "") if d.get(h) is not None else "" for h in headers}
        writer.writerow(row)
    return buf.getvalue().encode("utf-8")


def parser_options() -> List[Dict[str, Any]]:
    """Lista plana — back-compat para clientes viejos."""
    return [
        {"id": p.format_id, "label": p.display_name,
         "supported": p.is_supported and p.se_ofrece}
        for p in list_parsers()
    ]


# Dónde bajar la foto de tenencia NO viaja desde acá. Hasta el 16/11/2026 había
# un TENENCIA_LABELS con el camino de cada broker, que el wizard mostraba cuando
# alguien importaba movimientos sin la foto. Era una copia a mano de la guía de
# la app (BROKER_GUIDES) y se había separado: a Balanz lo mandaba a «Mi cuenta →
# Resumen de cuenta» con la guía diciendo «Actividad → Reportes → Posición
# consolidada» en la misma pantalla. Ahora el wizard lo lee de la guía; acá sólo
# se declara SI el broker tiene foto (`tenencia_format`).


def parser_options_grouped() -> List[Dict[str, Any]]:
    """Devuelve los parsers agrupados por plataforma para el dropdown a 2 niveles.
    Filtra plataformas que no tienen ningún parser soportado (ej.: Cocos
    Capital, que no ofrece export oficial — los usuarios usan el genérico).
    Estructura:
      [
        {
          "platform": "binance",
          "platform_label": "Binance",
          "exports": [
            {"id": "binance", "label": "Spot → Trade History", "supported": true},
            {"id": "binance_futures_trade_history", "label": "Futures → Trade History", "supported": true},
            ...
          ]
        },
        ...
      ]
    """
    grouped: Dict[str, Dict[str, Any]] = {}
    for p in list_parsers():
        # Solo incluimos parsers soportados — los que están en desarrollo no
        # aparecen ni como "próximamente". Si volvemos a habilitar uno, flipear
        # is_supported a True en la clase del parser y aparece solo. Tampoco los
        # que se reconocen sólo para rechazarlos (`se_ofrece`, ver base.py).
        if not p.is_supported or not p.se_ofrece:
            continue
        if p.platform not in grouped:
            grouped[p.platform] = {
                "platform": p.platform,
                "platform_label": p.platform_label,
                "exports": [],
                # ¿Esta plataforma tiene foto de tenencia para verificar el
                # import? Va a nivel PLATAFORMA y no de export porque es una
                # propiedad del broker, no del archivo: Balanz tiene tres
                # exports de movimientos y una sola foto. Es el mismo criterio
                # con el que el wizard ya decide si acepta un PDF
                # (`allowPdf` mira platform, no format_id).
                "tenencia_format": None,
            }
        grouped[p.platform]["exports"].append({
            "id": p.format_id,
            "label": p.export_label or p.display_name,
            "supported": p.is_supported,
        })
        if p.tenencia_format and not grouped[p.platform]["tenencia_format"]:
            grouped[p.platform]["tenencia_format"] = p.tenencia_format
    # Orden: generic primero, después binance, después el resto
    order = {"generic": 0, "binance": 1, "balanz": 2, "cocos": 3}
    return sorted(grouped.values(), key=lambda g: order.get(g["platform"], 99))
