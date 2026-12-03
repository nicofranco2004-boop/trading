"""Persister: traduce NormalizedTx a side-effects en el motor existente.

Diseño:
- Se ejecuta en una sola transacción (single `with conn:`) que el caller abre.
- Las transacciones se procesan en orden cronológico (date asc, row_index asc)
  para que las ventas vean el stock creado por compras anteriores del mismo CSV.
- Reusa los helpers de bajo nivel de main.py (que ya aceptan `conn` y no
  abren transacciones propias):
    _adjust_broker_cash (la única puerta del efectivo, ver efectivo.py),
    _update_monthly_pnl_realized, _update_monthly_flow, _repair_monthly_chain,
    _ensure_usd_sibling.
- _repair_monthly_chain se llama UNA SOLA VEZ por broker tocado al final,
  no por fila — evita O(n × meses) en imports grandes.

Cada NormalizedTx insertada se trackea para revert: el persister actualiza
import_normalized_tx con created_position_id / created_operation_id.

Ventas FIFO pueden generar múltiples rows en `operations`. Guardamos solo el
primer ID en created_operation_id; al revertir, buscamos todas las rows con
ese batch_id en `operations` (vamos a marcar las que creó este batch con un
filtro adicional). En vez de eso, usamos un campo `import_batch_id` en
positions/operations? No: para no migrar las tablas existentes, llevamos un
mapping en import_normalized_tx → operation_ids vía notes.

Decisión MVP: tabla intermedia `import_op_links` (batch_id, position_id,
operation_id) que enumera todos los IDs creados por el batch. Más simple
para revert.
"""
from __future__ import annotations
import datetime as _dt
import json
import logging
from datetime import datetime
from typing import List, Tuple, Dict, Any, Optional

from .schema import (
    NormalizedTx,
    OP_BUY, OP_SELL, OP_DEPOSIT, OP_WITHDRAW, OP_DIVIDEND, OP_INTEREST,
    OP_FX_ARS_TO_USD, OP_FX_USD_TO_ARS, OP_FEE, OP_TAX, OP_FUTURES_PNL,
    OPERATION_TYPES_INTERNOS,
)
from . import seed as _seed
import efectivo as _efectivo   # el precio de los dólares y su ganancia cambiaria

# Este módulo no tenía logger. Hace falta uno para poder avisar cuando un camino
# de rescate se apaga: sin eso, un fallback silencioso deja de arreglar y nadie
# se entera hasta que el número aparece mal en pantalla meses después.
log = logging.getLogger(__name__)
try:
    from fx import fx_for_date, fx_version, FX_V2
    from efectivo import asset_de_caja
    import resultado_dual as _resultado_dual
except ImportError:  # pragma: no cover — import relativo según cómo se cargue el paquete
    from ..fx import fx_for_date, fx_version, FX_V2
    from ..efectivo import asset_de_caja
    from .. import resultado_dual as _resultado_dual
# El costo y el resultado de cada tramo de una venta (antes copiados acá y en el
# rebuild): ver `importing/tramo.py`.
from . import tramo as _tramo


def blue_for_date(conn, date_str, fallback):
    """Blue (venta) del día `date_str` (YYYY-MM-DD) desde fx_rates_daily — el más
    reciente en o antes de esa fecha. Fallback al valor dado si no hay data.

    ⚠️ YA NO LA LLAMA NINGÚN CÓDIGO DE PRODUCCIÓN, y desde 2026-09-11 tampoco
    devuelve lo mismo: acá quedó la punta de VENTA cruda mientras `fx_for_date`
    pasó al punto MEDIO. Un caller nuevo que la usara valuaría ~0,2 % distinto que
    todo el resto — otra razón para no tenerla.

    El riel blue se pide por `fx.fx_for_date(..., riel=fx.RIEL_BLUE)`, que hace
    la misma consulta salvo por el medio
    (`blue_venta` es NOT NULL, así que el `IS NOT NULL` del WHERE no cambia
    ninguna fila) y además obliga a nombrar el riel en el call site en vez de
    esconderlo en el nombre de la función. Se conserva porque
    `tests/test_importer.py::test_blue_for_date_helper` fija su contrato.

    `tests/test_riel_unico_venta.py` verifica que no vuelva a haber un caller de
    producción: el problema nunca fue esta función, fue que había call sites
    pidiendo blue sin mirar el `fx_version` de la cuenta.

    Se usa para valuar el cost basis de un lote ARS vendido en USD (dólar-MEP):
    los pesos que pusiste valían `cost_ars / blue_de_la_compra` dólares, NO
    `/ blue_de_hoy`. Como el peso se devalúa, usar el blue actual achica el costo
    en USD y por ende INFLA la ganancia realizada. Esto lo evita.
    """
    if not date_str:
        return fallback
    try:
        row = conn.execute(
            "SELECT blue_venta FROM fx_rates_daily WHERE date <= ? ORDER BY date DESC LIMIT 1",
            (str(date_str)[:10],),
        ).fetchone()
        if row and row[0] and float(row[0]) > 0:
            return float(row[0])
    except Exception:
        pass
    return fallback


def cash_broker_for(conn, uid: int, broker: str, currency, asset_type) -> str:
    """De qué cuenta sale (o entra) la PLATA de una operación.

    Normalmente es el mismo broker donde vive el activo. La excepción es el
    CEDEAR comprado con dólares: su tenencia se consolida en el broker padre
    —es la misma especie que la comprada en pesos, y así la muestra el
    broker— pero la plata salió de la cuenta en dólares.

    Es DERIVABLE a propósito (no se guarda en ninguna columna): el alta, el
    revert y el borrado en cascada la calculan igual desde los mismos datos.
    Cuando esto vivía solo en memoria durante el alta, revertir un CEDEAR
    comprado en dólares acreditaba PESOS en la cuenta en pesos y los dólares
    no volvían nunca (audit 2026-08-10, reproducido)."""
    if (currency or "").upper() not in ("USD", "USDT"):
        return broker
    if (asset_type or "").upper() != "CEDEAR":
        return broker
    try:
        row = conn.execute(
            "SELECT currency FROM brokers WHERE user_id=? AND name=? LIMIT 1",
            (uid, broker)).fetchone()
    except Exception:
        return broker
    if not row or (row["currency"] or "").upper() != "ARS":
        return broker   # ya estamos en la cuenta en dólares
    for name in broker_pair(conn, uid, broker):
        if name != broker:
            return name
    return broker


def broker_pair(conn, uid: int, broker: str) -> List[str]:
    """Nombres del PAR de brokers padre↔'· USD' al que pertenece `broker`.

    El MISMO activo comprado en una moneda y vendido en la otra (dólar-MEP con
    acciones/CEDEARs) queda PARTIDO por el routing: la pata USD en el sibling
    '· USD' y la pata ARS en el padre. Para que el FIFO las NETEE (neto de
    tenencia = 0, P&L realizado correcto) sin romper el cash (que sí queda
    per-broker), el FIFO consume lotes del activo en AMBOS brokers del par.
    Si `broker` no tiene par, devuelve [broker].
    """
    row = conn.execute(
        "SELECT id, parent_broker_id FROM brokers WHERE user_id=? AND name=?",
        (uid, broker)).fetchone()
    if not row:
        return [broker]
    names = {broker}
    if row["parent_broker_id"]:                    # es sibling → sumar el padre
        pr = conn.execute("SELECT name FROM brokers WHERE id=? AND user_id=?",
                          (row["parent_broker_id"], uid)).fetchone()
        if pr:
            names.add(pr["name"])
    else:                                          # es padre → sumar su(s) sibling(s)
        for s in conn.execute(
                "SELECT name FROM brokers WHERE user_id=? AND parent_broker_id=?",
                (uid, row["id"])).fetchall():
            names.add(s["name"])
    return sorted(names)


class PersistError(Exception):
    """Error fatal durante la persistencia. Aborta toda la transacción."""
    def __init__(self, row_index: int, message: str):
        self.row_index = row_index
        self.message = message
        super().__init__(message)


class CobroYaAnotado(PersistError):
    """La fila del archivo es un cobro de bono que el usuario ya había anotado a
    mano: se saltea Y se excluye (ver el `except` del ciclo de `persist_batch`).
    `op_id`: la operación a mano que la cubre."""
    def __init__(self, row_index: int, message: str, op_id=None):
        super().__init__(row_index, message)
        self.op_id = op_id


def _fila_de_pase_sin_plata(tx) -> bool:
    """¿Es una fila de un pase entre brokers que no mete ni saca plata de la cuenta?

    Las patas `TRASPASO_SALIDA`/`TRASPASO_ENTRADA` (no mueven nada: las lee el
    recálculo) y la salida de títulos (una VENTA `transfer_out` a precio 0 y monto 0).
    Llevan la moneda de los LOTES, no la de la cuenta: un lote en pesos que vive en
    «Cocos · USD» sale con filas en pesos de esa pata, y el freno de «pesos a una
    cuenta en dólares» (que existe para que no entre efectivo en pesos a la caja en
    dólares) lo tomaba por un depósito. El gasto (FEE) sí es plata y la compra de
    llegada abre un lote en esa cuenta: esas dos siguen pasando por el freno."""
    if not getattr(tx, "traspaso_id", None):
        return False
    if tx.operation_type in OPERATION_TYPES_INTERNOS:
        return True
    return (tx.operation_type == OP_SELL and bool(getattr(tx, "transfer_out", False))
            and not float(tx.unit_price or 0) and not float(tx.gross_amount or 0))


def tc_blue_de_la_config(conn, uid: int) -> float:
    """El `tc_blue` de la config del usuario, con el mismo default que el endpoint
    manual. Es el dólar de RESPALDO del persister: lo usa cuando una fila no trae
    su dólar estampado (filas sintéticas, tests directos) y para las ventas de las
    cuentas que todavía no pasaron al dólar histórico (v1). Lo lee `persist_batch`
    una vez por lote.

    Ya NO es el dólar de la ganancia de un dividendo o interés en pesos: ésa la
    decide `dolares_de_un_cobro` (el dólar del día, como los aportes)."""
    tc_blue_row = conn.execute(
        "SELECT value FROM config WHERE user_id=? AND key='tc_blue'", (uid,),
    ).fetchone()
    try:
        tc_blue = float(tc_blue_row["value"]) if tc_blue_row else 1415.0
        if tc_blue <= 0:
            tc_blue = 1415.0
    except (TypeError, ValueError):
        tc_blue = 1415.0
    return tc_blue


def dolares_de_un_cobro(conn, uid: int, tx: NormalizedTx, moneda_cuenta: str) -> float:
    """En dólares, lo que un DIVIDENDO o INTERÉS importado suma a la ganancia
    realizada. LA regla, para el import y para la reparación de cauciones: el MISMO
    dólar con que entra un aporte de esa fecha.

    Antes se dividía por el `tc_blue` de la CONFIG (un número fijo, 1.415 si nadie
    lo cambió), mientras los aportes usaban el dólar de su día. Caso real (02/12,
    cliente de un asesor, 24 días de cauciones): 651.203 pesos de interés salieron
    del capital aportado como US$ 419,76 y entraron a la ganancia realizada como
    US$ 460,22. La ganancia total quedaba bien; el reparto entre realizada y no
    realizada, corrido — y en cobros de 2023 (dólar de 350 a 1.000) el corrimiento
    era de 2 a 4 veces. Los otros caminos que anotan un cobro en pesos ya usaban el
    dólar del día: el dividendo de la bandeja (`dividendos.registrar_cobro`), el
    cupón (`main._registrar_cobro_bono`) y el plazo fijo (`cobrar_plazo_fijo`).

    Cómo:
      · Cuenta en dólares → el monto tal cual (como siempre).
      · Fila en pesos con su dólar estampado en la vista previa
        (`gross_amount_usd`, `pipeline.stamp_tx_gross_usd`) → ése: es el que usan
        los aportes (`_apply_cash_flow`) y el que muestra la pestaña Cobros, así que
        los tres números coinciden al centavo. En las cuentas con dólar histórico
        (v2, todas las nuevas) es el del día del cobro; en las viejas (v1), el del
        día del import, igual que sus aportes.
      · Fila SIN moneda (o con otra) en una cuenta en pesos: el persister la trata
        como pesos —la caja también—, pero la vista previa la estampó sin dividir.
        Se convierte acá con la misma cuenta que la vista previa usa para los pesos.
        (Que esas filas sean pesos o dólares es otra pregunta, abierta: ver el
        commit que trajo esta función.)
    """
    monto = float(tx.gross_amount or 0)
    if (moneda_cuenta or "").upper() != "ARS":
        return monto
    estampado = getattr(tx, "gross_amount_usd", None)
    if estampado is not None and (getattr(tx, "currency", None) or "").upper() == "ARS":
        return float(estampado)
    from .pipeline import _read_user_tc_blue, _stamp_gross_amount_usd
    try:
        from fx import fx_version_lectura
    except ImportError:  # pragma: no cover
        from ..fx import fx_version_lectura
    # `fx_version_lectura`: la misma respuesta que `fx_version` sin escribir, así
    # el informe de la reparación de cauciones puede anticiparlo en sólo lectura.
    hist = fx_version_lectura(conn, uid) == FX_V2
    return float(_stamp_gross_amount_usd(
        "ARS", monto, _read_user_tc_blue(conn, uid),
        conn=conn if hist else None, date=tx.date if hist else None))


def _cobros_en_pesos_sql() -> str:
    """FROM + WHERE de los cobros que `reanotar_ganancia_de_cobros` revisa: los
    dividendos e intereses importados, vivos, EN PESOS en una cuenta en pesos, con su
    operación y su dólar estampado. Uno solo para la función y para quien busca las
    cuentas que la necesitan (`cuentas_con_cobros_desfasados`)."""
    from .schema import tx_vivas
    return f"""
              FROM {tx_vivas('n', 'ib')}
              JOIN operations o ON o.id = n.created_operation_id AND o.user_id = ib.user_id
              JOIN brokers b ON b.user_id = o.user_id AND b.name = o.broker
             WHERE n.operation_type IN ('DIVIDEND', 'INTEREST')
               AND o.op_type IN ('Dividendo', 'Interés')
               AND UPPER(COALESCE(b.currency, '')) = 'ARS'
               AND UPPER(COALESCE(n.currency, '')) = 'ARS'
               AND n.gross_amount IS NOT NULL AND n.gross_amount > 0
               AND n.gross_amount_usd IS NOT NULL"""


def cuentas_con_cobros_desfasados(conn) -> List[int]:
    """Las cuentas con algún cobro en pesos cuya ganancia anotada no es la de
    `dolares_de_un_cobro`. Para una fila en pesos con su dólar estampado esa regla
    ES el dólar estampado (redondeado al centavo), así que la búsqueda compara con él
    — en una sola consulta, sin recorrer cuenta por cuenta. Quien decide qué se
    escribe sigue siendo `reanotar_ganancia_de_cobros`: si la regla cambiara y esto
    trajera una cuenta de más, la función no tocaría nada en ella.

    `ABS(...) > 0.0051` y no `ROUND(x, 2) <>`: Postgres no tiene ROUND de un número
    con decimales a 2 lugares sin pasarlo a `numeric`, y esto corre en los dos motores."""
    return [int(r[0]) for r in conn.execute(
        f"""SELECT DISTINCT ib.user_id {_cobros_en_pesos_sql()}
               AND ABS(COALESCE(o.pnl_usd, 0) - n.gross_amount_usd) > 0.0051
             ORDER BY ib.user_id""").fetchall()]


def reanotar_ganancia_de_cobros(conn, uid: int, *, aplicar: bool = True) -> Dict[str, Any]:
    """Vuelve a pasar a dólares, con `dolares_de_un_cobro`, la ganancia de cada
    dividendo e interés importado EN PESOS que sigue vivo en la cuenta. Toca sólo
    `operations.pnl_usd`; el que llama corre después el recálculo mensual
    (`_recalc_pnl_realized_from_ops`), que es el que arma la ganancia de cada mes.

    La usan:
      · el migrador al dólar histórico (`fx_migrate.migrate_user_fx`): re-estampa
        el dólar de cada fila en pesos y, sin esto, los aportes pasaban al dólar de
        su día y los cobros se quedaban con el viejo — el mismo desfasaje que esta
        regla vino a cerrar, abierto de nuevo en cada migración;
      · la puesta al día de lo ya importado con la regla vieja (el dólar de la
        config): `main._poner_al_dia_cobros_en_pesos`, al arrancar el servidor
        (OK de Nico, 03/12/2026);
      · la prueba de la reparación de cauciones, para la cuenta reparada el 02/12
        con el código de antes (sus intereses quedaron al dólar de la config).

    Sólo filas cuya moneda dice PESOS en una cuenta en pesos: ahí no hay duda de
    qué son. Las que no traen moneda, o traen otra, en una cuenta en pesos (medido
    el 02/12: ~540 filas en 6 cuentas, montos de centavos que parecen dólares
    mezclados con otros que parecen pesos) quedan como están: decidir qué son es
    otro problema, y adivinarlo acá podía multiplicar una ganancia por 1.400.

    `aplicar=False` sólo cuenta (para el informe en sólo lectura)."""
    from types import SimpleNamespace
    filas = conn.execute(
        f"""SELECT o.id AS op_id, o.pnl_usd, n.date, n.gross_amount, n.gross_amount_usd,
                   n.currency {_cobros_en_pesos_sql()}
               AND ib.user_id = ?""",
        (uid,)).fetchall()
    out = {"revisadas": len(filas), "cambiadas": 0, "antes_usd": 0.0, "despues_usd": 0.0}
    for f in filas:
        tx = SimpleNamespace(gross_amount=f["gross_amount"], gross_amount_usd=f["gross_amount_usd"],
                             currency=f["currency"], date=f["date"])
        nuevo = round(dolares_de_un_cobro(conn, uid, tx, "ARS"), 2)
        viejo = float(f["pnl_usd"] or 0)
        out["antes_usd"] += viejo
        out["despues_usd"] += nuevo
        if abs(nuevo - viejo) < 0.005:
            continue
        out["cambiadas"] += 1
        if aplicar:
            conn.execute("UPDATE operations SET pnl_usd=? WHERE id=? AND user_id=?",
                         (nuevo, f["op_id"], uid))
    out["antes_usd"] = round(out["antes_usd"], 2)
    out["despues_usd"] = round(out["despues_usd"], 2)
    return out


def persist_batch(
    conn,
    *,
    uid: int,
    batch_id: str,
    txs: List[NormalizedTx],
    raw_row_ids_by_index: Dict[int, int],   # row_index → import_raw_rows.id
    helpers,                                 # módulo / namespace con los helpers de main
    seed_state: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Aplica todas las txs en orden cronológico. Devuelve resumen.
    El caller debe haber abierto `with conn:`. Si esta función levanta,
    SQLite hace rollback automático.

    Si `seed_state` es no-None, prependemos NormalizedTx sintéticas (DEPOSITs
    + BUYs) al inicio del orden cronológico — fecha = `seed_date` (1 día antes
    del primer movimiento del CSV). Eso resuelve los casos de CSVs parciales
    donde faltaban aportes y posiciones previas.
    """
    # RECLAMO DEL LOTE (2026-10-03), antes de aplicar una sola fila. El "¿está
    # pendiente?" lo contesta `load_session_*` con una lectura sin bloqueo, y el
    # lote recién se marcaba confirmado al FINAL. Dos confirmaciones a la vez
    # (doble click, dos pestañas) pasaban las dos. Medido forzando el choque: las
    # dos respondían OK, y la segunda no duplicaba el archivo sólo porque sus
    # filas chocaban con "database is locked" y se salteaban — una protección de
    # casualidad, que depende de quién llega primero a escribir.
    #
    # La escritura no cambia nada (`status=status`): lo que importa es que toma la
    # base para escribir y vuelve a preguntar por el estado en ese instante. La
    # segunda espera a que la primera termine, encuentra el lote confirmado y no
    # toca la fila. Vive ACÁ y no en cada endpoint para que la cubran los tres
    # caminos que confirman (archivo, Wallbit, simulador) sin depender de nadie.
    #
    # Y abre la transacción con una escritura de verdad, que importa aunque nadie
    # haga doble click. Sin ella, lo primero que corría era el SAVEPOINT de la
    # fila 0, sqlite3 no abre transacción antes de un SAVEPOINT, y cada fila era
    # su PROPIA transacción (medido: `in_transaction` daba False al arrancar la
    # fila 0). Dos consecuencias: el lote no era atómico (un error fatal a mitad
    # dejaba las filas anteriores ya guardadas), y si CUALQUIER otra parte de la
    # base escribía entre la lectura y la escritura de una fila —precios, la foto
    # diaria, otro usuario— SQLite la rechazaba con "database is locked" y la fila
    # quedaba afuera con la confirmación respondiendo OK (test:
    # test_una_escritura_AJENA_en_el_medio_no_hace_perder_filas). Ahora el lote
    # tiene la base desde acá hasta el commit; medido, ~1 s para 2.000 filas.
    if conn.execute(
        "UPDATE import_batches SET status=status WHERE id=? AND user_id=? AND status='preview'",
        (batch_id, uid),
    ).rowcount != 1:
        raise PersistError(None, "Esta importación ya se confirmó (¿se mandó dos veces?). "
                                 "Recargá la página para ver cómo quedó.")

    # Si hay seed_state, generar txs sintéticas y persistirlas en raw_rows /
    # normalized_tx para que queden auditables y revertibles junto al batch.
    if seed_state:
        seed_txs = _seed.build_seed_txs(seed_state)
        if seed_txs:
            for st in seed_txs:
                # Una fila sintética por seed tx — guardamos el contenido como
                # raw_json para que la página de detalle del batch tenga algo
                # que mostrar.
                payload = {
                    "fecha": st.date,
                    "tipo": st.operation_type,
                    "broker": st.broker,
                    "activo": st.asset_symbol or "",
                    "cantidad": st.quantity,
                    "precio": st.unit_price,
                    "monto": st.gross_amount,
                    "moneda": st.currency or "",
                    "notas": st.notes or "",
                    "_synthetic_seed": True,
                }
                cur = conn.execute(
                    """INSERT INTO import_raw_rows (batch_id, row_index, raw_json, status, errors_json)
                       VALUES (?,?,?,'valid',NULL)""",
                    (batch_id, st.row_index, json.dumps(payload, ensure_ascii=False)),
                )
                raw_id = cur.lastrowid
                raw_row_ids_by_index[st.row_index] = raw_id
                # Fase 4: stamp gross_amount_usd al momento del seed (con
                # tc_blue actual del user — el seed corre ahora, no en el
                # pasado, así que esto refleja el FX del momento del import).
                # Audit follow-up: stamp también en memory (st es NormalizedTx)
                # para que `_apply_cash_flow` use el mismo USD que la DB.
                from .pipeline import _stamp_gross_amount_usd, _read_user_tc_blue
                _tc_blue_seed = _read_user_tc_blue(conn, uid)
                # ⛔ EL SEED NO VA AL TC DE SU FECHA, NUNCA — ni siquiera en v2.
                #
                # Acá había un `fx_version(...) == FX_V2` que, para una cuenta v2,
                # dolarizaba esta fila con `fx_for_date(st.date)`. Y `st.date` es
                # `seed_date` = UN DÍA ANTES del primer movimiento del archivo
                # (seed.py `_minus_one_day`), o sea la fecha más vieja de la cuenta,
                # mientras que el MONTO lo tipeó el usuario recién, en el wizard,
                # en pesos de HOY ("¿cuánto efectivo tenés hoy en {broker}?").
                #
                # Monto de hoy ÷ dólar de 2019 = ×33. Es exactamente el bug que se
                # arregló en el migrador (fx_migrate.py, que ya no re-estampa estas
                # filas), pero por el camino del IMPORT: sin esto, cada cuenta que
                # pasa a v2 vuelve a generarlo en su próximo import. Medido en prod
                # sobre #324: una fila de 130.667.268 pesos fechada 2019-07-21 —un
                # domingo, la firma de "earliest − 1 día"— daba US$ 3.090.522, el
                # 92% del aportado de la cuenta.
                #
                # Las filas REALES del archivo sí van al TC de su fecha (pipeline.py):
                # ahí la fecha y el monto pertenecen al mismo momento. Acá no.
                gross_usd = _stamp_gross_amount_usd(st.currency, st.gross_amount, _tc_blue_seed)
                st.gross_amount_usd = gross_usd
                conn.execute(
                    """INSERT INTO import_normalized_tx
                       (batch_id, raw_row_id, date, broker, operation_type, asset_symbol, asset_name, asset_type,
                        quantity, unit_price, gross_amount, fees, taxes, currency, settlement_currency, notes,
                        gross_amount_usd, asset_symbol_raw)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (batch_id, raw_id, st.date, st.broker, st.operation_type,
                     st.asset_symbol, st.asset_name, st.asset_type,
                     st.quantity, st.unit_price, st.gross_amount,
                     st.fees, st.taxes, st.currency, st.settlement_currency, st.notes,
                     gross_usd, getattr(st, "asset_symbol_raw", None)),
                )
            txs = list(seed_txs) + list(txs)

    # Orden cronológico determinístico — el seed (1 día antes) cae naturalmente
    # primero en este sort. Dentro del mismo día, BUYs van antes que SELLs:
    # evita "stock insuficiente" cuando el CSV tiene una venta intra-día antes
    # que su compra correspondiente (típico en Cocos "Venta Trading" + "Compra
    # Trading" mismo día). El neto en posición/cash es idéntico — solo cambia
    # el orden de ejecución.
    _BUY_FIRST_KEY = {OP_BUY: 0}  # BUY = 0, todo lo demás (SELL/etc) = 1
    sorted_txs = sorted(txs, key=lambda t: (
        t.date,
        _BUY_FIRST_KEY.get(t.operation_type, 1),
        t.row_index,
    ))

    # Currency routing: por cada broker ARS mencionado en las txs que tenga al
    # menos una fila con moneda USD/USDT, auto-creamos su sub-broker USD y
    # routeamos las filas correspondientes. Funciona tanto en single-broker
    # mode (1 par parent/sibling) como en multi-broker mode (N pares).
    # Las FX siempre van al broker correcto según el op_type, sin importar
    # la columna currency de la fila.
    batch_row = conn.execute(
        "SELECT broker, route_by_currency FROM import_batches WHERE id=? AND user_id=?",
        (batch_id, uid),
    ).fetchone()
    route_currency = bool(batch_row and (batch_row["route_by_currency"] or 0))

    # Mapa parent_name → sibling_name. Se llena solo si route_currency=True.
    sibling_for: Dict[str, str] = {}
    if route_currency:
        # Identificar todos los brokers ARS que tienen filas USD para ellos.
        unique_brokers = {tx.broker for tx in sorted_txs}
        # EN ORDEN: "Cocos" antes que "Cocos · USD". Si este lote le manda dólares
        # a "Cocos" y "Cocos · USD" existe en pesos, primero se la adopta (pasa a
        # USDT) y cuando le toca el turno ya no es un padre en pesos. Recorrer el
        # set en el orden de cada proceso —distinto en cada uno— a veces le creaba
        # "Cocos · USD · USD" y le mandaba ahí el "Estado inicial" de la propia.
        for broker_name in sorted(unique_brokers):
            parent = conn.execute(
                "SELECT * FROM brokers WHERE name=? AND user_id=?",
                (broker_name, uid),
            ).fetchone()
            if not parent or parent["currency"] != "ARS":
                continue
            has_usd_rows = any(
                (t.currency or "").upper() in ("USD", "USDT")
                for t in sorted_txs
                if t.broker == broker_name
            )
            has_fx = any(
                t.operation_type in ("FX_ARS_TO_USD", "FX_USD_TO_ARS")
                for t in sorted_txs
                if t.broker == broker_name
            )
            if has_usd_rows or has_fx:
                sibling = helpers._ensure_usd_sibling(conn, uid, parent)
                sibling_for[broker_name] = sibling["name"]
                # Asegurar que existe cash position USD en el sibling (con 0 si
                # no hay), así el resumen de saldos del import la muestra aunque
                # ninguna fila la mueva. (Mover el saldo ya crea la caja si falta.)
                #
                # 🔴 VA POR `efectivo.asegurar_caja` Y NO POR UN «¿existe? → la
                # inserto» PROPIO. Lo que había acá leía primero y escribía
                # después, que es el lado que NINGÚN motor hace cumplir, y
                # `positions` no tiene índice único que rechace la segunda fila.
                # Tampoco lo tapaba el índice único de `brokers`: en este punto
                # el sibling '· USD' ya existe, así que no hay nada que frene al
                # que llega segundo. Confirmar un import mientras entra el
                # primer depósito al sibling dejaba DOS cajas, y como todo lee
                # «la más vieja», la plata de la segunda no la movía nadie más.
                _efectivo.asegurar_caja(conn, uid, sibling["name"], sibling["currency"])

        # Aplicar routing per-row. Cuando muteamos tx.broker, también
        # actualizamos la fila en import_normalized_tx para que el revert
        # (que lee desde la DB, no desde memoria) sepa el broker REAL al
        # que se aplicó el cash y pueda revertirlo correctamente.
        for tx in sorted_txs:
            sib = sibling_for.get(tx.broker)
            if not sib:
                continue
            cur = (tx.currency or "").upper()
            op = tx.operation_type
            new_broker = None
            if op == "FX_ARS_TO_USD":
                # Compra USD pagando ARS → fuente es el padre ARS (no tocar)
                pass
            elif op == "FX_USD_TO_ARS":
                # Venta USD → fuente es el sibling
                new_broker = sib
            elif cur in ("USD", "USDT"):
                _cb_alta = cash_broker_for(conn, uid, tx.broker, cur, tx.asset_type)
                if op in (OP_BUY, OP_SELL) and _cb_alta != tx.broker:
                    # Un CEDEAR es la MISMA especie se pague en pesos o en dólares
                    # (dólar MEP): el broker lo muestra como UNA tenencia. Antes
                    # lo mandábamos entero al sub-broker USD y el usuario veía el
                    # activo partido en dos filas con cantidades distintas, que no
                    # coincidían con su resumen (reporte real: SPY y GOOGL de
                    # Balanz). La TENENCIA queda en el broker padre; la PLATA sale
                    # del sibling, que es de donde salió de verdad.
                    # Las acciones del EXTERIOR (asset_type STOCK, tickers .E de
                    # la cuenta cable) siguen yendo al sibling: ahí la tenencia sí
                    # vive en la cuenta en dólares.
                    tx.cash_broker = _cb_alta
                else:
                    new_broker = sib
            if new_broker:
                tx.broker = new_broker
                # Sync DB para que el revert lea el broker correcto
                raw_id = raw_row_ids_by_index.get(tx.row_index)
                if raw_id is not None:
                    conn.execute(
                        "UPDATE import_normalized_tx SET broker=? WHERE batch_id=? AND raw_row_id=?",
                        (new_broker, batch_id, raw_id),
                    )

    # ⚠️ PESOS A UNA SUB-CUENTA EN DÓLARES: SE FRENA EL LOTE, NO SE GUARDA MAL.
    # La vista previa ya rechaza esas filas, pero lo que se decidió en la vista
    # previa puede no valer al confirmar: la sub-cuenta "Cocos · USD" estaba en
    # pesos (creada a mano) y la adoptó un dólar que entró entre medio, o la adopta
    # el ruteo de arriba en este mismo lote; y el "Estado inicial" (`seed_state`)
    # no pasa por la validación. Esos pesos se sumaban a la caja en dólares
    # (medido con una foto: $250.000 + US$500 = "250.500" dólares). Éste es el
    # último punto antes de escribir, con la sub-cuenta como quedó de verdad.
    _patas_usd = {r["name"]: r["padre"] for r in conn.execute(
        """SELECT h.name, p.name padre FROM brokers h
             JOIN brokers p ON p.id=h.parent_broker_id AND p.user_id=h.user_id
            WHERE h.user_id=? AND p.currency='ARS' AND h.currency IN ('USD','USDT')""",
        (uid,)).fetchall()}
    # Lo mismo para cualquier cuenta que no acepta pesos (un broker en dólares
    # suelto), con la MISMA regla que la vista previa
    # (`pipeline.brokers_que_no_aceptan_pesos`): el confirm sin "Estado inicial" no
    # re-valida, y si el broker pasó a dólares en otra pestaña entre la vista
    # previa y el confirm, $1.000.000 entraban como US$ 1.000.000 (auditoría 29/10).
    from importing import pipeline as _pipeline      # local: pipeline importa este módulo
    _fmt = conn.execute("SELECT parser_format FROM import_batches WHERE id=? AND user_id=?",
                        (batch_id, uid)).fetchone()
    _sin_pesos = _pipeline.brokers_que_no_aceptan_pesos(
        {r["name"]: {"currency": r["currency"]} for r in conn.execute(
            "SELECT name, currency FROM brokers WHERE user_id=?", (uid,)).fetchall()},
        _pipeline.FORMAT_BASE_CURRENCY.get((_fmt["parser_format"] if _fmt else None) or ""))
    for tx in sorted_txs:
        if ((tx.currency or "").upper() != "ARS"
                or tx.operation_type in ("FX_ARS_TO_USD", "FX_USD_TO_ARS")):
            continue
        if _fila_de_pase_sin_plata(tx):
            continue
        if tx.broker in _patas_usd:
            raise PersistError(None, (
                f"«{tx.broker}» es la cuenta en dólares de «{_patas_usd[tx.broker]}» y este "
                f"import le trae pesos. Si la vista previa se armó antes de que lo fuera, "
                f"volvé a subir el archivo; los pesos van a «{_patas_usd[tx.broker]}»."))
        if tx.broker in _sin_pesos:
            raise PersistError(None, (
                f"«{tx.broker}» está en dólares y este import le trae pesos: Rendi no "
                f"puede guardar pesos en una cuenta en dólares. Si cambiaste la moneda "
                f"del broker después de la vista previa, volvé a subir el archivo."))

    brokers_touched: set = set()
    counts = {"positions": 0, "operations": 0, "cash_movements": 0, "conversions": 0}
    # Filas que fallaron al persistir (errores no detectados en validación,
    # ej.: cash insuficiente en FX). Cada fila va en su propio SAVEPOINT, así
    # un fallo puntual no aborta todo el batch.
    skipped: List[Dict[str, Any]] = []

    tc_blue = tc_blue_de_la_config(conn, uid)

    for i, tx in enumerate(sorted_txs):
        raw_row_id = raw_row_ids_by_index.get(tx.row_index)
        broker = tx.broker
        op = tx.operation_type
        sp_name = f"row_{i}"

        try:
            conn.execute(f"SAVEPOINT {sp_name}")
            try:
                if op == OP_BUY:
                    _persist_buy(conn, uid, batch_id, raw_row_id, tx, helpers)
                    counts["positions"] += 1

                elif op == OP_SELL:
                    created_op_ids = _persist_sell_fifo(conn, uid, batch_id, raw_row_id, tx, helpers,
                                                          tc_blue=tc_blue)
                    counts["operations"] += len(created_op_ids)

                elif op == OP_DEPOSIT:
                    _persist_cash_in(conn, uid, batch_id, raw_row_id, tx, helpers, tc_blue=tc_blue)
                    counts["cash_movements"] += 1

                elif op in (OP_DIVIDEND, OP_INTEREST):
                    # Dividendos / intereses se tratan como GANANCIA (no como
                    # deposit). Crean fila en operations + suben pnl_realized.
                    _persist_dividend_or_interest(conn, uid, batch_id, raw_row_id, tx,
                                                    helpers, tc_blue=tc_blue)
                    counts["operations"] += 1

                elif op in (OP_WITHDRAW, OP_FEE, OP_TAX):
                    # IMPUESTO (retención) se comporta igual que FEE en el cash:
                    # debita, sin crear posición. Solo cambia la CATEGORÍA (métrica).
                    _persist_cash_out(conn, uid, batch_id, raw_row_id, tx, helpers, tc_blue=tc_blue)
                    counts["cash_movements"] += 1

                elif op == OP_FX_ARS_TO_USD:
                    touched = _persist_fx(conn, uid, batch_id, raw_row_id, tx, helpers,
                                          direction="ars_to_usd", tc_blue=tc_blue)
                    counts["conversions"] += 1
                    brokers_touched.update(touched)

                elif op == OP_FX_USD_TO_ARS:
                    touched = _persist_fx(conn, uid, batch_id, raw_row_id, tx, helpers,
                                          direction="usd_to_ars", tc_blue=tc_blue)
                    counts["conversions"] += 1
                    brokers_touched.update(touched)

                elif op == OP_FUTURES_PNL:
                    _persist_futures_pnl(conn, uid, batch_id, raw_row_id, tx, helpers)
                    counts["operations"] += 1

                elif op in OPERATION_TYPES_INTERNOS:
                    # Las patas de un pase entre brokers del usuario (TRASPASO_SALIDA /
                    # TRASPASO_ENTRADA). No mueven caja ni posiciones: las leen el
                    # recálculo del mes y los aportes. Sólo las escribe el pase; ningún
                    # archivo las puede fabricar (no están en OPERATION_TYPES), y una sin
                    # pase es un error de programación, no un dato a guardar.
                    if not getattr(tx, "traspaso_id", None):
                        raise PersistError(tx.row_index, "Fila interna de pase sin pase.")

                else:
                    # OP_TRANSFER no debería llegar acá (filtrado por validator)
                    raise PersistError(tx.row_index, f"Tipo de operación no soportado: {op}")

                conn.execute(f"RELEASE {sp_name}")
                brokers_touched.add(broker)
                # La PLATA puede haber salido de OTRA cuenta que la de la tenencia:
                # el CEDEAR pagado con dólares consolida el activo en el broker
                # padre pero debita el sibling '· USD' (ver cash_broker_for). Sin
                # esto el sibling nunca entraba al set, así que ni se le reparaba
                # la cadena mensual ni aparecía en cash_health — si esa compra lo
                # dejaba en descubierto, el aviso de "te quedó el saldo en
                # negativo" no salía justo en la cuenta que quedó en rojo.
                if getattr(tx, "cash_broker", None):
                    brokers_touched.add(tx.cash_broker)

            except Exception as inner_ex:
                # Rollback de esta fila — el resto del batch continúa
                conn.execute(f"ROLLBACK TO {sp_name}")
                conn.execute(f"RELEASE {sp_name}")
                # El cobro que ya estaba anotado a mano: la fila del archivo no hizo
                # nada, pero seguía "viva" en lo importado. Movimientos la mostraba
                # al lado de la anotada (el pago dos veces), y borrarla —o revertir
                # el import— le SACABA al efectivo una plata que nunca había entrado
                # por ella. Queda excluida, como una fila borrada: no aparece, no se
                # revierte y no se vuelve a importar.
                if isinstance(inner_ex, CobroYaAnotado) and raw_row_id is not None:
                    conn.execute(
                        "UPDATE import_normalized_tx SET excluded_at=datetime('now'), excluded_by=? "
                        "WHERE batch_id=? AND raw_row_id=? AND excluded_at IS NULL",
                        (uid, batch_id, raw_row_id))
                    # El cobro a mano queda marcado "respaldado por el archivo": su
                    # renglón ya vino. Si el mismo archivo trae la amortización en
                    # OTRO renglón, ése no lo puede tomar como "lo trae adentro" y
                    # borrarlo (`cobros_bonos.que_hacer_con_el_renglon`).
                    if getattr(inner_ex, "op_id", None):
                        import json as _json
                        _f = conn.execute("SELECT undo_meta_json FROM operations WHERE id=? AND user_id=?",
                                          (inner_ex.op_id, uid)).fetchone()
                        try:
                            _m = _json.loads((_f["undo_meta_json"] if _f else None) or "{}")
                        except (TypeError, ValueError):
                            _m = None
                        if _f and _m is not None:
                            _m["respaldado_por_import"] = batch_id
                            conn.execute("UPDATE operations SET undo_meta_json=? WHERE id=? AND user_id=?",
                                         (_json.dumps(_m), inner_ex.op_id, uid))
                msg = inner_ex.message if isinstance(inner_ex, PersistError) else str(inner_ex)
                # Limpiar prefijos repetidos tipo "400: ..." de HTTPExceptions internas
                if isinstance(msg, str) and msg.startswith("400: "):
                    msg = msg[5:]
                # `interno`: no es un texto pensado para la persona (ni un PersistError
                # ni el HTTPException de un helper, que traen su motivo escrito), sino
                # una excepción cualquiera —un error de la base, un KeyError— cuyo texto
                # nombra tablas y columnas. El pase (`traspaso_a_mano.aplicar_plan`)
                # no lo muestra: dice «un error inesperado».
                interno = not (isinstance(inner_ex, PersistError)
                               or getattr(inner_ex, "status_code", None) is not None)
                skipped.append({"row_index": tx.row_index, "message": msg, "interno": interno})

        except Exception as savepoint_ex:
            # Si fallar el SAVEPOINT mismo, no podemos continuar — eso sí es fatal.
            raise PersistError(tx.row_index, f"Error al crear savepoint: {savepoint_ex}")

    # Repair chain una sola vez por broker tocado + global
    for b in brokers_touched:
        helpers._repair_monthly_chain(conn, uid, b)
    helpers._repair_monthly_chain(conn, uid, "global")

    # Backfill de snapshots: una entrada al último día de cada mes cerrado
    # del global, así el chart "Evolución del portfolio" tiene historia para
    # mostrar después del import. Los snapshots existentes de fechas que no
    # toca el batch quedan intactos.
    _backfill_snapshots_from_monthly(conn, uid)

    # Snapshot final de cash por broker tocado — sirve para que el frontend
    # muestre warnings si algún saldo quedó negativo.
    cash_health: List[Dict[str, Any]] = []
    for b in sorted(brokers_touched):
        rows = conn.execute(
            """SELECT p.broker, p.asset, p.invested, br.currency
                 FROM positions p
                 JOIN brokers br ON br.name = p.broker AND br.user_id = p.user_id
                WHERE p.user_id=? AND p.broker=? AND p.is_cash=1""",
            (uid, b),
        ).fetchall()
        for r in rows:
            cash_health.append({
                "broker": r["broker"],
                "asset": r["asset"],
                "currency": r["currency"],
                "balance": float(r["invested"] or 0),
            })

    # Update batch counters
    conn.execute(
        """UPDATE import_batches
              SET status='confirmed',
                  confirmed_at=datetime('now')
            WHERE id=? AND user_id=?""",
        (batch_id, uid),
    )
    return {
        "positions_created": counts["positions"],
        "operations_created": counts["operations"],
        "cash_movements": counts["cash_movements"],
        "conversions": counts["conversions"],
        "skipped_rows": skipped,
        "cash_health": cash_health,
    }


# ─── Implementaciones por op_type ────────────────────────────────────────────

# ─── Convenciones de escala conocidas ───────────────────────────────────────
# Solo estas dos. Cada una es una convención DOCUMENTADA del mercado local, con su
# familia de instrumentos; fuera de ellas no reconciliamos nada (ver el docstring).
_ESCALA_PER_100 = 100.0     # renta fija: cotiza por 100 nominales
_ESCALA_VCP_1000 = 1000.0   # FCI: el VCP se publica por 1.000 cuotapartes
_TOL_ESCALA = 0.02          # ±2% — absorbe comisión embebida sin llegar a otra potencia


def reconciled_unit_price(unit_price, quantity, gross_amount, asset_type=None):
    """Precio efectivo por unidad cuando `monto` contradice a `precio × cantidad`
    por una CONVENCIÓN DE ESCALA CONOCIDA. Fuera de esas, no toca nada.

    El motor toma el COSTO de `gross_amount` (la caja real) y los INGRESOS de
    `unit_price × quantity`. Si el precio viene en otra escala, el costo queda sano
    y TODO el error cae en el P&L: `pnl = 99 × costo` para un bono per-100.

    ── POR QUÉ ESTO ESTÁ TAN ACOTADO (dos hallazgos que costaron caro) ──

    1. `k` NO IDENTIFICA CUÁL DE LOS TRES CAMPOS ESTÁ MAL. `parse_number("660.400")`
       devuelve 660,4: se come el separador de miles (normalizer.py:90 "si solo hay
       punto, asumimos que es decimal", y el `_num` de los 8 parsers de movimientos
       hace lo mismo). Una fila SANA con el monto así escrito da k = 1000 — la misma
       firma que un FCI legítimo — y ahí el corrupto es el MONTO, no el precio:
       derivarlo destruye un precio bueno y, en una venta, escribe un crédito de cash
       ×1000 más chico (persister:695 sale de este mismo número). Lo mismo con
       `cantidad` "1.000" → 1,0, que da k ≈ 0,001 y taparía un bug de cantidad.
       ⚠️ `tenencia._num` usa la convención OPUESTA para la misma celda: una de las
       dos está mal por construcción. Mientras eso siga así, ceñirse a las dos
       convenciones de mercado es lo único defendible.

    2. NO HAY EVIDENCIA FUERA DE LA BANDA MEDIDA. `/api/admin/diagnose-scale` calculó
       percentiles solo para 90 ≤ k ≤ 110 (p50 = 100,000 exacto ⇒ `gross_amount` es
       BRUTO, no neto de comisiones). Las cuentas con k = 1e4/1e5/1e6/1e13 caen en la
       banda "otro", la única sin ninguna medición. Un k de 1e13 no es ninguna
       convención de escala: es basura, y `precio = monto/cantidad` ahí da ~0 →
       proceeds ~0, cash ~0 y un lote semilla a costo ~0 que hace que toda venta
       posterior del activo muestre ganancia ~100%. Esas filas se REPORTAN
       (diagnose-scale) y se miran a mano; no se auto-corrigen.

    Fuera de estas dos ventanas el valor se devuelve INTACTO — a propósito. Un número
    que no entendemos se queda con su firma `pnl_pct` absurda, que es lo que permite
    detectarlo; "arreglarlo" a ciegas lo volvería invisible.
    """
    try:
        up = float(unit_price or 0)
        q = float(quantity or 0)
        ga = float(gross_amount or 0)
    except (TypeError, ValueError):
        return unit_price
    if not (up > 0 and q > 0 and ga > 0):
        return up
    ratio = (up * q) / ga
    at = (asset_type or "").upper()
    # Renta fija per-100. `OTHER` entra porque los parsers de bonos AR muchas veces
    # no clasifican el instrumento (AL30/GD30/PVR1Q llegan como OTHER).
    if at in ("BOND", "OTHER", ""):
        if abs(ratio / _ESCALA_PER_100 - 1) <= _TOL_ESCALA:
            return ga / q
    # FCI: VCP por 1.000 cuotapartes.
    if at in ("FUND", "OTHER", ""):
        if abs(ratio / _ESCALA_VCP_1000 - 1) <= _TOL_ESCALA:
            return ga / q
    return up


def _tc_for_date(conn, date_str):
    """Cotización histórica ARS/USD de `date_str`, o None. Aislado para que un
    fallo del módulo fx nunca rompa un import (el TC es un extra de display)."""
    try:
        try:
            from fx import fx_for_date
        except ImportError:  # pragma: no cover
            from ..fx import fx_for_date
        v = fx_for_date(conn, date_str)
        return float(v) if v and float(v) > 0 else None
    except Exception:
        return None


def _persist_buy(conn, uid, batch_id, raw_row_id, tx: NormalizedTx, helpers):
    """Compra → INSERT positions + debit cash. Equivalente a POST /positions."""
    qty = float(tx.quantity or 0)
    unit = float(reconciled_unit_price(tx.unit_price, qty, tx.gross_amount, tx.asset_type) or 0)
    invested = float(tx.gross_amount) if tx.gross_amount is not None else (unit * qty)
    fees = float(tx.fees or 0)
    # Persistimos la moneda nativa del lote (USD para Compra Dolar Mep, ARS
    # para compras normales). Sin esto, el SELL no podía distinguir lots
    # cross-currency y producía P&L absurdo.
    lot_currency = (tx.currency or "").upper() or None
    if lot_currency == "USDT":
        lot_currency = "USD"

    # TC de compra: el del parser manda; si no lo trae y el lote es en PESOS, lo
    # completamos con la cotización HISTÓRICA de la fecha de la operación — mismo
    # criterio que el alta manual (main.py) y que el rebuild. Solo 6 de 18 parsers
    # emiten TC, así que sin esto la mayoría de los lotes importados nacían con
    # NULL y la vista "Costo en dólares → dólar de la compra" quedaba muerta.
    #
    # LA LLEGADA DE UN PASE desde otro broker del usuario (fila con `fecha_compra`,
    # la escribe `importing/traspaso_a_mano.py`): el lote es el MISMO que estaba en
    # el otro broker, así que conserva su fecha de compra (`entry_date`, la que
    # ordena el FIFO y la que ve Cartera) y anota aparte desde qué día está en ÉSTE
    # (`en_broker_desde`). El dólar de compra que falte se busca en la fecha de
    # compra, no en la de llegada. Para cualquier otra compra `fecha_compra` es
    # None y todo queda como siempre.
    fecha_compra = getattr(tx, "fecha_compra", None)
    entry_date = fecha_compra or tx.date
    en_broker_desde = tx.date if fecha_compra else None
    _tc = tx.tc_compra if (tx.tc_compra and tx.tc_compra > 0) else None
    if _tc is None and lot_currency == "ARS" and entry_date:
        _tc = _tc_for_date(conn, entry_date)
    cur = conn.execute(
        """INSERT INTO positions (user_id, broker, asset, is_cash, buy_price, quantity,
           invested, tc_compra, price_override, notes, entry_date, commissions, currency, asset_type,
           en_broker_desde)
           VALUES (?,?,?,0,?,?,?,?,?,?,?,?,?,?,?)""",
        (uid, tx.broker, tx.asset_symbol, unit if unit > 0 else None, qty,
         invested, _tc,
         None, tx.notes, entry_date, fees, lot_currency,
         (tx.asset_type or None), en_broker_desde),
    )
    position_id = cur.lastrowid
    cost_total = invested + fees
    # La llegada de un pase no se pagó: los títulos ya eran del usuario y su plata
    # salió cuando los compró en el otro broker. Debitarla acá la sacaría dos veces.
    if cost_total > 0 and not getattr(tx, "traspaso_id", None):
        helpers._adjust_broker_cash(conn, uid, tx.cash_broker or tx.broker, -cost_total)

    _link(conn, batch_id, raw_row_id, position_id=position_id)


def _persist_sell_fifo(conn, uid, batch_id, raw_row_id, tx: NormalizedTx, helpers,
                        tc_blue: float = 1415.0) -> List[int]:
    """Venta FIFO. Replica la lógica de sell_position_fifo en main.py.

    Para brokers ARS: usa `tc_blue` de la config como TC de venta para convertir
    el P&L ARS a USD-equivalente (mismo patrón que el flow manual con data.tc_venta).
    Para brokers USDT/USD: el cálculo es directo sin conversión.
    """
    # ¿Es la salida de un pase de títulos a otro broker del usuario? (fila con
    # `traspaso_id`, la escribe sólo `importing/traspaso_a_mano.py`). Consume los
    # lotes como cualquier venta, pero no es una venta: ver más abajo.
    es_pase = bool(getattr(tx, "traspaso_id", None))

    # Resolver currency del broker (para cash side y monthly_entries)
    br = conn.execute(
        "SELECT currency FROM brokers WHERE name=? AND user_id=?", (tx.broker, uid)
    ).fetchone()
    broker_currency = br["currency"] if br else "USDT"

    # Moneda EN LA QUE SE VENDIÓ — viene del CSV. Para Cocos "Venta Dolar Mep"
    # esto es USD aunque el broker padre sea ARS. Antes usábamos broker_currency
    # acá, lo que comparaba ARS entry_invested vs USD exit_price (P&L -99.8%
    # falso para SELLs MEP).
    sell_currency = (tx.currency or "").upper() or broker_currency
    if sell_currency == "USDT":
        sell_currency = "USD"
    if sell_currency not in ("ARS", "USD"):
        sell_currency = broker_currency  # fallback defensivo
    currency = sell_currency  # alias usado abajo (mantengo el nombre antiguo)

    # La "venta" con la que el lector de Balanz anota una AMORTIZACIÓN ("Renta y
    # Amortización" con cantidad; la nota dice "amortiz") es un cobro del bono. Si
    # el usuario ya lo había anotado a mano, el renglón se SALTEA, igual que un
    # cupón (`_persist_dividend_or_interest`): entraba además, y el pago quedaba
    # dos veces en el efectivo y en la ganancia (auditoría 2026-10-10).
    # TC efectivo de venta para SELLs ARS (USD para SELLs USD no aplica).
    #
    # El TC de la FECHA DE LA VENTA, no el dólar vivo del import. Antes acá iba
    # `tc_blue` —el blue del momento en que se corría el import— y por eso una venta
    # en pesos de 2021 quedaba dividida por ~1450 en vez de por ~180: la octava parte
    # del P&L real. Medido en prod: un usuario con 370 ventas de diez años estampadas
    # todas con el mismo 1415,00 (`/api/admin/diagnose-sell-fx`).
    #
    # `fx_for_date` es estricta (MEP de la fecha → blue de la fecha → fallback), así
    # que el replay es determinístico: es lo que permite reparar el histórico
    # replayando en vez de escribiendo números que el próximo rebuild pisa.
    #
    # Gateado por `fx_version`: las cuentas con historia siguen en v1 (el dólar
    # vivo, su comportamiento de siempre) hasta que el migrador las pase — porque
    # migrarles UNA pata sola (ventas al TC histórico, flujos al 1415 viejo) lleva
    # el error del Total Return de 1,23× a 9,1× (medido). Cuentas nuevas nacen v2.
    #
    # Se calcula ACÁ arriba porque también lo usa la comparación con lo anotado a
    # mano: el pago se compara en dólares al mismo dólar con que se va a anotar
    # (antes, al de la config, mientras el cupón a mano lleva el de su día).
    _hist = fx_version(conn, uid) == FX_V2
    if sell_currency != "ARS":
        tc_venta = 1.0
    elif _hist:
        tc_venta = fx_for_date(conn, tx.date, fallback=tc_blue)
    else:
        tc_venta = tc_blue

    _confirmado = getattr(helpers, "_cobro_bono_confirmado_a_mano", None)
    if (_confirmado and tx.asset_symbol and tx.asset_symbol not in ("—",)
            and "amortiz" in (tx.notes or "").lower()):
        _cobrado = float(tx.gross_amount or 0) or float(tx.quantity or 0) * float(tx.unit_price or 0)
        ya = _confirmado(conn, uid, tx.broker, tx.asset_symbol, tx.date,
                         monto=_cobrado or None, moneda=sell_currency, tc=tc_venta,
                         batch_id=batch_id, contiene_amortizacion=True)
        if ya:
            raise CobroYaAnotado(
                tx.row_index,
                f"Este pago de {tx.asset_symbol} ya lo anotaste en Rendi "
                f"({ya['op_type']} del {str(ya['date'])[8:10]}/{str(ya['date'])[5:7]}): "
                "no se vuelve a sumar. Si el monto del broker es otro, borralo en "
                "Movimientos y confirmalo de nuevo con «Editar montos».",
                op_id=ya["id"])

    # FIFO POR MONEDA: una venta en X consume SOLO lotes en X (el mismo ticker se
    # puede tener en ARS y USD). En import el routing ya separa ARS (padre)/USD
    # (sibling) por broker → esto es un no-op para data ruteada; cubre el caso
    # same-broker dual-currency y lotes NULL legacy. Fallback a todos si no hay
    # lotes de esa moneda (red de seguridad: no rompe P&L existente).
    from behavioral import _native_ccy as _nccy

    def _by_ccy(rows):
        # Same-currency FIFO; fallback a todos solo si NO hay lotes de esa moneda
        # (legacy NULL). El NETEO dólar-MEP (spill cross-currency con guarda de
        # neteo-total) vive en rebuild._replay_asset, que es la fuente autoritativa
        # de las posiciones finales post-import (sobrescribe lo que escribe el
        # persister). Acá NO hacemos spill para no destruir tenencias dual-currency
        # genuinas en el estado transitorio (audit 2026-06-26).
        same = [p for p in rows if _nccy(dict(p)) == currency]
        # La salida de un pase NO cae a la otra moneda: mueve lotes de la moneda de su
        # fila, elegidos con este mismo criterio (`_native_ccy`). Si no queda ninguno,
        # algo cambió desde la vista previa y lo frena el «No alcanzan» de abajo (el
        # rebuild tampoco cruza: ver `rebuild._replay_asset`).
        return same if (same or es_pase) else rows

    # NETEO CROSS-BROKER del par padre↔'· USD': el MISMO activo comprado vía
    # dólar-MEP (pata USD ruteada al sibling) y vendido en pesos (pata ARS en el
    # padre) queda PARTIDO por el routing. Una compra-USD de BMA en el sibling +
    # su venta-ARS en el padre deben NETEAR (tenencia 0), no dejar un fantasma en
    # el sibling. Buscamos los lotes del activo en AMBOS brokers del par; _by_ccy
    # prioriza los de la moneda de la venta y, si no hay (este caso: venta ARS,
    # lote USD), cae al lote cross-currency y lo valúa con tc_blue. El CASH no se
    # toca acá → sigue per-broker correcto (USD sale del sibling, ARS entra al padre).
    _pair = broker_pair(conn, uid, tx.broker)
    _ph = ",".join("?" * len(_pair))

    # LA SALIDA DE UN PASE SÓLO SE LLEVA LOTES QUE YA ESTABAN EN ESTA CUENTA ESE DÍA.
    # Un lote que llegó por un pase anterior tiene la fecha de compra vieja (por eso
    # va primero en la cola), pero está acá desde el día en que llegó
    # (`en_broker_desde`). Si el pase nuevo es de antes de esa llegada, el plan no lo
    # eligió (`traspaso_a_mano`, C.2.2) y el registro tampoco lo tiene todavía (su
    # compra está fechada el día de la llegada): sin este filtro el persister se lo
    # llevaba igual, porque mira la tabla de HOY, y el broker de destino recibía un
    # lote distinto del que vio la persona en la vista previa.
    _desde_cuando, _args_desde = "", ()
    if es_pase:
        _desde_cuando = " AND substr(COALESCE(en_broker_desde, entry_date), 1, 10) <= ?"
        _args_desde = (str(tx.date or "")[:10],)
    positions = _by_ccy(conn.execute(
        f"""SELECT * FROM positions
           WHERE user_id=? AND broker IN ({_ph}) AND asset=? AND is_cash=0 AND quantity > 0{_desde_cuando}
           ORDER BY COALESCE(entry_date, '9999-12-31') ASC, id ASC""",
        (uid, *_pair, tx.asset_symbol, *_args_desde),
    ).fetchall())
    total_avail = sum((p["quantity"] or 0) for p in positions)
    qty_to_sell = float(tx.quantity or 0)
    # Guard de escala: si `monto` contradice a precio×cantidad por un orden de
    # magnitud, los proceeds reales son el monto (ver reconciled_unit_price).
    # Cubre también el REPLAY de tx viejas guardadas con el precio per-100.
    unit_eff = float(reconciled_unit_price(tx.unit_price, qty_to_sell, tx.gross_amount,
                                            tx.asset_type) or 0)

    # Política: si el CSV vende más de lo disponible, asumimos que existe stock
    # previo que el CSV no incluye (history-as-truth). Auto-creamos un seed lot
    # al precio de venta para la porción faltante — P&L = 0 sobre ese chunk
    # (no inventamos ganancia ni pérdida ficticia). Si el user quiere reflejar
    # la pérdida real, puede usar el wizard de "Estado inicial" antes de
    # confirmar para precisar el cost basis.
    if qty_to_sell > total_avail + 1e-9 and es_pase:
        # El pase mueve lotes que el usuario VE: la vista previa los eligió de esta
        # misma tabla. Si acá no alcanzan, algo cambió en el medio, y fabricar un
        # lote semilla (lo de abajo) inventaría títulos en el broker de destino.
        raise PersistError(tx.row_index, "No alcanzan los títulos para el pase.")
    if qty_to_sell > total_avail + 1e-9:
        missing_qty = qty_to_sell - total_avail
        seed_price = unit_eff
        seed_invested = missing_qty * seed_price
        # entry_date: la misma fecha de la venta (FIFO lo ordena por entry_date,
        # luego por id — queda al final entre lotes con la misma fecha).
        seed_cur = conn.execute(
            """INSERT INTO positions
                  (user_id, broker, asset, quantity, invested,
                   buy_price, commissions, entry_date, is_cash, currency, asset_type)
               VALUES (?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?)""",
            (uid, tx.broker, tx.asset_symbol,
             missing_qty, round(seed_invested, 6),
             seed_price, tx.date, (tx.currency or "USD").upper(),
             (tx.asset_type or None)),
        )
        # Linkear el seed lot al batch para que el revert lo borre. Sin esto
        # quedaba una posición fantasma que sobrevivía todos los reverts (B3).
        _link(conn, batch_id, raw_row_id, position_id=seed_cur.lastrowid)
        # Re-leer positions para que el FIFO encuentre el seed lot (mismo filtro
        # por moneda + mismo par de brokers — el seed se creó en la moneda/broker
        # de la venta).
        positions = _by_ccy(conn.execute(
            f"""SELECT * FROM positions
               WHERE user_id=? AND broker IN ({_ph}) AND asset=? AND is_cash=0 AND quantity > 0
               ORDER BY COALESCE(entry_date, '9999-12-31') ASC, id ASC""",
            (uid, *_pair, tx.asset_symbol),
        ).fetchall())
        total_avail = sum((p["quantity"] or 0) for p in positions)

    exit_price = unit_eff
    sell_commissions = float(tx.fees or 0)
    op_date = tx.date

    remaining = qty_to_sell
    total_pnl_usd = 0.0
    total_proceeds_native = 0.0
    ops_created: List[int] = []

    # `tc_venta` (el dólar de la fecha de la venta) se calcula arriba, antes de
    # comparar con los cobros anotados a mano.

    for p in positions:
        if remaining <= 1e-9:
            break
        pos_qty = p["quantity"] or 0
        take = min(remaining, pos_qty)
        if take <= 0:
            continue
        ratio = take / pos_qty if pos_qty > 0 else 0
        pos_buy_commissions = (p["commissions"] if "commissions" in p.keys() else 0) or 0

        chunk_commission = sell_commissions * (take / qty_to_sell) if qty_to_sell else 0

        # El costo y el resultado del tramo: la cuenta vive UNA vez, en
        # `importing/tramo.py`, y la usan este motor, el rebuild y el pase entre
        # brokers. Estaba copiada acá y en `rebuild._replay_asset` renglón por
        # renglón (costo del lote + comisiones → a la moneda de la venta con el MISMO
        # `tc_venta` que divide el resultado → retiro / pesos / dólares →
        # resultado_dual). `transfer_out` acá es la marca de la fila: el persister
        # nunca adivinó retiros por el exchange (eso lo hace el rebuild).
        _t = _tramo.costo_y_resultado_del_tramo(
            conn, lote=dict(p), take=take, currency=currency, sell_currency=sell_currency,
            exit_price=exit_price, chunk_commission=chunk_commission,
            tc_venta=tc_venta, tc_blue=tc_blue, hist=_hist, op_date=op_date,
            transfer_out=bool(getattr(tx, "transfer_out", False)))
        pnl_usd, invested_usd = _t["pnl_usd"], _t["invested_usd"]
        proceeds_native, resultado = _t["proceeds_native"], _t["resultado"]

        total_pnl_usd += pnl_usd
        total_proceeds_native += proceeds_native
        pnl_pct = (pnl_usd / invested_usd * 100) if invested_usd else None

        # EL PASE A OTRO BROKER DEL USUARIO NO ES UNA VENTA. Consume los lotes igual
        # (los títulos se van de esta cuenta), pero no deja fila en `operations`, ni
        # su vínculo, ni el resultado en dos monedas: no se cerró ningún trade. Si
        # dejara una 'Venta', el rebuild la borraría y la volvería a escribir en cada
        # corrida (`_clear_old_state` borra sólo 'Venta'), y las estadísticas de
        # trades contarían un cierre que no existió. La diferencia entre lo que
        # valían y lo que costaron la llevan las filas TRASPASO_* (el recálculo).
        if not es_pase:
            # currency + fx_to_usd: dejan AUDITABLE en qué moneda ocurrió el trade y
            # con qué TC se llevó a USD. Sin esto el frontend no sabe reconstruir el
            # nominal en pesos y cae a buscar el blue de la fecha (que NO es el TC que
            # usó este cálculo) → el P&L en pesos que muestra no reproduce el real.
            #
            # ⚠️ SOLO para ventas en PESOS. En una venta en USD `tc_venta` vale 1.0
            # (no hubo conversión) y estampar ese 1.0 haría que el front, que lee el
            # campo como "ARS por USD", muestre un P&L de USD 10.000 como "$10.000"
            # (~1500× menos). NULL → el front usa el blue de la fecha, que es correcto.
            fx_stamp = tc_venta if sell_currency == "ARS" else None
            cur = conn.execute(
                """INSERT INTO operations (user_id, date, broker, asset, op_type, entry_price,
                   exit_price, quantity, pnl_usd, pnl_pct, entry_date, commissions,
                   currency, fx_to_usd)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (uid, op_date, p["broker"], p["asset"], "Venta",
                 p["buy_price"], exit_price, take,
                 round(pnl_usd, 2),
                 round(pnl_pct, 4) if pnl_pct is not None else None,
                 p["entry_date"] if "entry_date" in p.keys() else None,
                 round(chunk_commission, 4),
                 sell_currency, fx_stamp),
            )
            op_id = cur.lastrowid
            ops_created.append(op_id)
            _link(conn, batch_id, raw_row_id, operation_id=op_id)
            if resultado:
                _resultado_dual.guardar(conn, uid, op_id, resultado)

        if take >= pos_qty - 1e-9:
            conn.execute("DELETE FROM positions WHERE id=? AND user_id=?", (p["id"], uid))
        else:
            new_qty = pos_qty - take
            remaining_ratio = 1 - ratio
            new_invested = round((p["invested"] or 0) * remaining_ratio, 6) if p["invested"] is not None else None
            new_commissions = round(pos_buy_commissions * remaining_ratio, 6)
            conn.execute(
                "UPDATE positions SET quantity=?, invested=?, commissions=? WHERE id=? AND user_id=?",
                (new_qty, new_invested, new_commissions, p["id"], uid),
            )
        remaining -= take

    if total_proceeds_native > 0:
        helpers._adjust_broker_cash(conn, uid, tx.cash_broker or tx.broker, total_proceeds_native)

    # El pase no realizó nada: sin filas en `operations` no hay resultado que sumar
    # al mes (el puente V−C lo suma el recálculo desde las filas TRASPASO_*).
    if es_pase:
        return ops_created

    op_year, op_month = int(op_date[:4]), int(op_date[5:7])
    # El renglón del broker lleva lo mismo que el global: la suma de los `pnl_usd`
    # de las filas (lo que deja `_recalc_pnl_realized_from_ops`). La rama de pesos
    # que re-dividía la ganancia en pesos por el TC daba lo mismo con la regla
    # vieja; con la de cada punta a su dólar (resultado_dual) ya no.
    helpers._update_monthly_pnl_realized(conn, uid, tx.broker, op_year, op_month, total_pnl_usd)
    helpers._update_monthly_pnl_realized(conn, uid, "global", op_year, op_month, total_pnl_usd)

    return ops_created


def _persist_futures_pnl(conn, uid, batch_id, raw_row_id, tx: NormalizedTx, helpers):
    """PnL realizado de un cierre de posición de futuros.

    Crea una fila en `operations` con op_type='Futuros' (visible en la página
    Operaciones), suma/resta el monto al cash del broker, y actualiza
    monthly_entries.pnl_realized para que el Dashboard refleje el resultado.

    No tenemos info del par específico (BTC/USDT, etc.) ni de la dirección
    (LONG/SHORT) desde el export estándar de Binance — el TradeID por sí solo
    no lo dice. El usuario puede editar la operación después si quiere
    agregar el detalle.
    """
    pnl = float(tx.gross_amount or 0)
    if abs(pnl) < 1e-9:
        return

    # Insertar operación
    cur = conn.execute(
        """INSERT INTO operations (user_id, date, broker, asset, op_type, entry_price,
           exit_price, quantity, pnl_usd, pnl_pct, commissions)
           VALUES (?,?,?,?,?,?,?,?,?,?,0)""",
        (uid, tx.date, tx.broker, tx.asset_symbol or "Futuros",
         "Futuros", None, None, None, round(pnl, 2), None),
    )
    op_id = cur.lastrowid
    _link(conn, batch_id, raw_row_id, operation_id=op_id)

    # Sumar al cash del broker (PnL positivo entra, negativo sale)
    helpers._adjust_broker_cash(conn, uid, tx.broker, pnl)

    # Actualizar monthly_entries.pnl_realized para broker + global
    year, month = int(tx.date[:4]), int(tx.date[5:7])
    helpers._update_monthly_pnl_realized(conn, uid, tx.broker, year, month, pnl)
    helpers._update_monthly_pnl_realized(conn, uid, "global", year, month, pnl)


def _persist_cash_in(conn, uid, batch_id, raw_row_id, tx: NormalizedTx, helpers, tc_blue: float):
    """Depósito → suma cash al broker, registra monthly flow como deposit."""
    _apply_cash_flow(conn, uid, batch_id, raw_row_id, tx, helpers, sign=+1, tc_blue=tc_blue)


def _is_amort_capital_return(op_type: str, asset_symbol, asset_type, notes) -> bool:
    """¿Este DIVIDEND/INTEREST es el CASH de una AMORTIZACIÓN de bono SIN cantidad?

    Balanz ("Renta y Amortización / TX26" con cantidad 0), IOL y el generic mandan
    la amortización como cash-only → caía en DIVIDENDO y el capital DEVUELTO se
    contaba entero como ganancia realizada (P&L inflado — reporte de user 2026-07-09
    con TX26). Una amortización devuelve TU capital: no es ingreso.

    Sin la cantidad no podemos armar la VENTA (eso es la Parte A, que sí ocurre
    cuando el export trae cantidad) ni consumir cost-basis FIFO (necesita el face)
    → modelamos DEVOLUCIÓN DE CAPITAL P&L-neutral: el cash entra igual, pero NO
    suma a pnl_realized y la operation queda como 'Amortización' con pnl 0 (mismo
    op_type que el flujo manual de bond_cashflow, que tampoco toca el P&L mensual).
    Conservador: si el pago incluía cupón/CER genuino, se sub-cuenta (nunca se
    sobre-cuenta). El nominal lo termina de clavar la foto de tenencia o el sweep.

    Contrato del marcador (mismo que las VENTA-amort del sweep): notes contiene
    'amortiz' Y el activo es un bono (asset_type BOND o ticker de bono AR conocido).
    """
    if op_type not in (OP_DIVIDEND, OP_INTEREST):
        return False
    if not asset_symbol:
        return False
    if "amortiz" not in (notes or "").lower():
        return False
    if (asset_type or "").upper() == "BOND":
        return True
    try:
        from ai.ar_bonds_metadata import is_known_ar_bond
        return is_known_ar_bond(asset_symbol)
    except Exception:
        return False


def _persist_dividend_or_interest(conn, uid, batch_id, raw_row_id, tx: NormalizedTx,
                                    helpers, tc_blue: float):
    """Dividendo / Interés → cash up + fila en operations + pnl_realized.

    A diferencia de DEPOSIT (que cuenta como capital aportado), el dividendo
    y el interés son retorno SOBRE el portfolio — entran como ganancia
    realizada (pnl_realized), aparecen en /operaciones para que el usuario
    vea historia, y suben el cash igual que un deposit.

    EXCEPCIÓN — amortización de bono sin cantidad (_is_amort_capital_return):
    devolución de capital → cash entra igual, pero op_type='Amortización' con
    pnl_usd=0 y SIN tocar pnl_realized (no es ganancia). Ver docstring del helper.

    En operations:
        op_type = "Dividendo" o "Interés" (o "Amortización" para el caso especial)
        asset   = el ticker que pagó (VOO, AL30, etc — puede ser NULL)
        quantity = el monto (en moneda nativa del broker)
        pnl_usd = el monto en USD (0 para amort); si el broker es ARS, con el
                  dólar de los aportes de esa fecha (`dolares_de_un_cobro`)
    """
    broker_row = conn.execute(
        "SELECT * FROM brokers WHERE user_id=? AND name=?", (uid, tx.broker),
    ).fetchone()
    if not broker_row:
        raise PersistError(tx.row_index, f"Broker '{tx.broker}' no encontrado.")
    currency = broker_row["currency"]
    amount = float(tx.gross_amount or 0)
    if amount <= 0:
        raise PersistError(tx.row_index, "Monto debe ser positivo.")

    # ¿Amortización de bono sin cantidad? → devolución de capital, P&L-neutral.
    is_amort = _is_amort_capital_return(
        tx.operation_type, tx.asset_symbol, tx.asset_type, tx.notes)

    # El cobro en dólares, con el dólar de los aportes (ver `dolares_de_un_cobro`).
    # Es UN número para todo lo de abajo: la ganancia, el mes y las dos
    # comparaciones con lo anotado a mano, que antes iban al dólar de la config
    # mientras lo anotado a mano lleva el de su día.
    amount_usd = dolares_de_un_cobro(conn, uid, tx, currency)
    tc_del_cobro = (amount / amount_usd) if (currency == "ARS" and amount_usd > 0) else tc_blue

    # 0. Si el usuario ya había anotado A MANO el cobro de este bono (desde la
    #    bandeja de Cartera o el formulario), la fila del archivo se SALTEA con un
    #    aviso: sin esto, importar el archivo después de confirmar contaba el
    #    cupón dos veces. Lo anotado a mano manda porque separa cupón de
    #    amortización y ya bajó los nominales. Ver main._cobro_bono_confirmado_a_mano.
    _confirmado = getattr(helpers, "_cobro_bono_confirmado_a_mano", None)
    if _confirmado and tx.asset_symbol and tx.asset_symbol not in ("—",):
        ya = _confirmado(conn, uid, tx.broker, tx.asset_symbol, tx.date,
                         monto=amount, moneda=currency, es_amortizacion=is_amort,
                         tc=tc_del_cobro, batch_id=batch_id)
        if ya:
            raise CobroYaAnotado(
                tx.row_index,
                f"Este cobro de {tx.asset_symbol} ya lo anotaste en Rendi "
                f"({ya['op_type']} del {str(ya['date'])[8:10]}/{str(ya['date'])[5:7]}): "
                "no se vuelve a sumar. Si el monto del broker es otro, borralo en "
                "Movimientos y confirmalo de nuevo con «Editar montos».",
                op_id=ya["id"])

    # 0 bis. Si el usuario ya había confirmado ESTE dividendo desde la bandeja de
    #    Cartera, el dato del broker manda: el confirmado se borra (y se devuelve
    #    su efectivo) antes de anotar el importado. Sin esto, importar el archivo
    #    después de confirmar contaba el dividendo dos veces. Ver
    #    dividendos.reemplazar_por_importado.
    if tx.operation_type == OP_DIVIDEND and not is_amort:
        from dividendos import reemplazar_por_importado
        reemplazar_por_importado(
            conn, uid, tx.broker, tx.asset_symbol, tx.date, amount_usd, batch_id=batch_id)

    # 1. Subir cash del broker (auto-crea posición si no existe)
    helpers._adjust_broker_cash(conn, uid, tx.broker, amount)

    # 2. Insertar fila en operations
    if is_amort:
        op_label = "Amortización"
    else:
        op_label = "Dividendo" if tx.operation_type == OP_DIVIDEND else "Interés"
    pnl_usd = 0.0 if is_amort else round(amount_usd, 2)
    cur = conn.execute(
        """INSERT INTO operations (user_id, date, broker, asset, op_type,
           entry_price, exit_price, quantity, pnl_usd, pnl_pct, commissions)
           VALUES (?,?,?,?,?,?,?,?,?,?,0)""",
        (uid, tx.date, tx.broker, tx.asset_symbol or "—", op_label,
         None, None, round(amount, 4),
         pnl_usd, None),
    )
    op_id = cur.lastrowid
    _link(conn, batch_id, raw_row_id, operation_id=op_id)

    # 3. monthly_pnl_realized (en USD — convención de monthly_entries).
    #    La amortización NO suma: es capital que vuelve, no ganancia.
    if not is_amort:
        y, m = int(tx.date[:4]), int(tx.date[5:7])
        helpers._update_monthly_pnl_realized(conn, uid, tx.broker, y, m, amount_usd)
        helpers._update_monthly_pnl_realized(conn, uid, "global", y, m, amount_usd)


def _persist_cash_out(conn, uid, batch_id, raw_row_id, tx: NormalizedTx, helpers, tc_blue: float):
    """Retiro / Comisión aislada → resta cash, registra monthly flow."""
    _apply_cash_flow(conn, uid, batch_id, raw_row_id, tx, helpers, sign=-1, tc_blue=tc_blue)


def _apply_cash_flow(conn, uid, batch_id, raw_row_id, tx: NormalizedTx, helpers, sign: int, tc_blue: float):
    """Aplica DEPOSIT/WITHDRAW/DIVIDEND/INTEREST/FEE.

    Política de overdraft del importer: a diferencia del flow manual
    (que es estricto con saldos negativos), acá permitimos que el cash quede
    negativo. Razón: los CSVs reales pueden traer porciones parciales del
    histórico (faltan aportes viejos), y los CSVs generados por IA suelen
    tener cronología imperfecta. En vez de saltar la fila, dejamos que el
    saldo refleje el estado y reportamos el balance final al usuario.
    """
    broker_row = conn.execute(
        "SELECT * FROM brokers WHERE user_id=? AND name=?", (uid, tx.broker),
    ).fetchone()
    if not broker_row:
        raise PersistError(tx.row_index, f"Broker '{tx.broker}' no encontrado.")
    currency = broker_row["currency"]
    amount = float(tx.gross_amount or 0)
    if amount <= 0:
        raise PersistError(tx.row_index, "Monto debe ser positivo.")

    # Por la puerta única, con saldo negativo permitido. Acá vivía una copia propia
    # que creaba la caja 'USDT' para todo lo que no fuera pesos: un Schwab (USD)
    # importado mostraba su efectivo como Tether, mientras el mismo broker cargado
    # a mano tenía 'USD'. Ahora el nombre sale de la moneda del broker, igual que
    # en todos lados (`efectivo.asset_de_caja`).
    cash_pos_id = helpers._adjust_broker_cash(conn, uid, tx.broker, sign * amount)

    # Monthly flow: monthly_entries.deposits/withdrawals se almacenan en USD
    # (convención global del motor). Si el broker es ARS, convertimos usando
    # el tc_blue de la config del usuario — mismo patrón que /api/cash/flow.
    # Sin esta conversión, un depósito de 10M ARS se guarda como 10M USD y
    # rompe el "Capital Aportado" del Dashboard.
    #
    # Fase 4 audit follow-up (2026-05-30): PRIORIZAR el USD stamped al preview
    # time (tx.gross_amount_usd) sobre la conversión runtime. Si el preview
    # stampeó $500 con tc=1000 y entre confirm y persist tc cambia a 1500, la
    # conversión runtime daría $666.67 — drift con respecto al stamped en
    # `import_normalized_tx.gross_amount_usd`. Al usar el stamped acá, ambos
    # campos (monthly_entries.deposits + import_normalized_tx.gross_amount_usd)
    # quedan consistentes y el `_recalc` posterior no introduce sorpresas.
    # Fallback a runtime conversion si el stamped no está (seed sintético
    # legacy, tests directos, etc).
    if getattr(tx, "gross_amount_usd", None) is not None:
        amount_usd = float(tx.gross_amount_usd)
    else:
        amount_usd = (amount / tc_blue) if currency == "ARS" else amount
    direction = "deposit" if sign > 0 else "withdraw"
    year, month = int(tx.date[:4]), int(tx.date[5:7])
    helpers._update_monthly_flow(conn, uid, tx.broker, year, month, direction, amount_usd)
    helpers._update_monthly_flow(conn, uid, "global", year, month, direction, amount_usd)

    _link(conn, batch_id, raw_row_id, position_id=cash_pos_id)


def _persist_fx(conn, uid, batch_id, raw_row_id, tx: NormalizedTx, helpers, *, direction: str,
                tc_blue: float = 1415.0):
    """FX_ARS_TO_USD o FX_USD_TO_ARS. Después del normalizer:
       gross_amount = ARS, quantity = USD, unit_price = TC.
    """
    ars_amount = float(tx.gross_amount or 0)
    usd_amount = float(tx.quantity or 0)
    tc = float(tx.unit_price or 0)

    if direction == "ars_to_usd":
        ars_broker = conn.execute(
            "SELECT * FROM brokers WHERE user_id=? AND name=?", (uid, tx.broker),
        ).fetchone()
        if not ars_broker:
            raise PersistError(tx.row_index, f"Broker '{tx.broker}' no encontrado.")
        if ars_broker["currency"] != "ARS":
            raise PersistError(tx.row_index, "Una conversión ARS→USD parte de un broker ARS.")
        usd_broker = helpers._ensure_usd_sibling(conn, uid, ars_broker)
        # Saldo negativo permitido (el archivo puede no traer los aportes viejos);
        # los dólares comprados promedian su TC con los que ya había.
        helpers._adjust_broker_cash(conn, uid, ars_broker["name"], -ars_amount)
        helpers._adjust_broker_cash(conn, uid, usd_broker["name"], usd_amount, tc_compra=tc)
        # El capital aportado de una conversión NO se escribe acá: lo recompone
        # `_fx_transfer_legs_for_period` (main.py) desde `import_normalized_tx`.
        #
        # Acá vivía el "FIX bug #1", que escribía cuatro `_update_monthly_flow`.
        # Nunca funcionó un solo día en producción: iban con `is_manual=False` y
        # `FX_ARS_TO_USD` no está en DEPOSIT/WITHDRAW, así que el recalc —que ya
        # era autoritativo cuando el fix se escribió, y que el confirm llama justo
        # después— los pisaba con cero. Su test llamaba `persist_batch` directo y
        # nunca llegaba al recalc: verde certificando lo contrario de la realidad.
        #
        # Y su premisa caducó aparte. El comentario decía que el depósito en pesos
        # "se registró al blue" de hoy, y por eso restaba la pata ARS a
        # `ars/tc_blue`; desde `f76c7bdb` los flujos en pesos se sellan al TC de SU
        # fecha, así que esa resta ya no cancelaba nada — restaba al dólar de hoy
        # lo que el depósito había acreditado al dólar de su día.
        #
        # Ahora la conversión es una transferencia interna NETA CERO, recomputada
        # desde la fuente en vez de acumulada acá: idempotente ante re-imports y
        # correcta ante revert (los filtros `status='confirmed'` y `excluded_at`
        # ya viven en esa query) sin que este archivo tenga que acordarse de nada.
        from_b, from_curr, to_curr = ars_broker["name"], "ARS", "USDT"
        op_pnl_usd = 0.0
        op_pnl_pct = None
        entry_p, exit_p = tc, None
        op_qty = ars_amount
    else:  # usd_to_ars
        usd_broker = conn.execute(
            "SELECT * FROM brokers WHERE user_id=? AND name=?", (uid, tx.broker),
        ).fetchone()
        if not usd_broker:
            raise PersistError(tx.row_index, f"Broker '{tx.broker}' no encontrado.")
        if usd_broker["currency"] != "USDT":
            raise PersistError(tx.row_index, "Una conversión USD→ARS parte de un broker USD.")
        if not usd_broker["parent_broker_id"]:
            raise PersistError(tx.row_index, "El broker USD no tiene padre ARS asociado.")
        ars_broker = conn.execute(
            "SELECT * FROM brokers WHERE id=? AND user_id=?",
            (usd_broker["parent_broker_id"], uid),
        ).fetchone()
        # A qué precio salen y cuánto se ganó: la misma cuenta que la conversión a
        # mano. Acá vivía una copia que leía el precio de la caja por su lado, también
        # el de una caja vacía, y se lo ponía a TODOS los dólares vendidos aunque la
        # caja tuviera menos (un archivo puede dejarla en rojo).
        venta = _efectivo.venta_de_dolares(
            conn, uid, usd_broker["name"], usd_amount, ars_amount, tc)
        tc_avg = venta["tc_costo"]
        op_pnl_usd = venta["ganancia_usd"]
        op_pnl_pct = (op_pnl_usd / usd_amount * 100) if usd_amount > 0 else None
        helpers._adjust_broker_cash(conn, uid, usd_broker["name"], -usd_amount)
        helpers._adjust_broker_cash(conn, uid, ars_broker["name"], ars_amount)
        from_b, from_curr, to_curr = usd_broker["name"], "USDT", "ARS"
        entry_p, exit_p = tc_avg, tc
        op_qty = usd_amount

    op_type_str = f"CONVERSION IMPORT {from_curr}→{to_curr}"
    cur = conn.execute(
        """INSERT INTO operations
           (user_id, date, broker, asset, op_type, entry_price, exit_price,
            quantity, pnl_usd, pnl_pct, commissions)
           VALUES (?,?,?,?,?,?,?,?,?,?,0)""",
        (uid, tx.date, from_b, f"{from_curr}→{to_curr}", op_type_str,
         entry_p, exit_p, op_qty,
         round(op_pnl_usd, 2),
         round(op_pnl_pct, 4) if op_pnl_pct is not None else None),
    )
    op_id = cur.lastrowid
    _link(conn, batch_id, raw_row_id, operation_id=op_id)

    if direction == "usd_to_ars" and abs(op_pnl_usd) > 1e-6:
        y, m = int(tx.date[:4]), int(tx.date[5:7])
        helpers._update_monthly_pnl_realized(conn, uid, ars_broker["name"], y, m, op_pnl_usd)
        helpers._update_monthly_pnl_realized(conn, uid, "global", y, m, op_pnl_usd)

    return [from_b]


# ─── Linking (para revert) ───────────────────────────────────────────────────

def _link(conn, batch_id: str, raw_row_id: Optional[int], *,
          position_id: Optional[int] = None, operation_id: Optional[int] = None):
    """Registra qué position/operation creó esta fila normalizada — usado para revert."""
    if raw_row_id is None:
        return
    conn.execute(
        """UPDATE import_normalized_tx
              SET created_position_id = COALESCE(created_position_id, ?),
                  created_operation_id = COALESCE(created_operation_id, ?)
            WHERE batch_id=? AND raw_row_id=?""",
        (position_id, operation_id, batch_id, raw_row_id),
    )
    # Para SELL FIFO o múltiples operaciones por fila, además insertamos en
    # un mapping auxiliar para no perder los IDs adicionales.
    if operation_id is not None:
        conn.execute(
            "INSERT INTO import_op_links (batch_id, raw_row_id, operation_id) VALUES (?,?,?)",
            (batch_id, raw_row_id, operation_id),
        )
    if position_id is not None:
        conn.execute(
            "INSERT INTO import_op_links (batch_id, raw_row_id, position_id) VALUES (?,?,?)",
            (batch_id, raw_row_id, position_id),
        )


# ─── Revert ──────────────────────────────────────────────────────────────────

def _backfill_snapshots_from_monthly(conn, uid: int) -> None:
    """Genera snapshots al último día de cada mes a partir de monthly_entries.global.
    Usado tras un import histórico para que el chart "Evolución del portfolio"
    tenga datos para graficar. UPSERT por fecha — no duplica si ya hay snapshot.

    Convención:
      total_value     = capital_final del mes
      total_invested  = cumulative net_deposited (proxy razonable para el chart)
      net_deposited   = baseline + Σ (deposits - withdrawals) acumulado hasta el mes,
                        con `twr.netdep_canonico` — la convención del cron
    """
    rows = conn.execute(
        """SELECT year, month, deposits, withdrawals, capital_final
             FROM monthly_entries
            WHERE user_id=? AND broker='global'
            ORDER BY year ASC, month ASC""",
        (uid,),
    ).fetchall()
    if not rows:
        return

    # ⚠️ EL APORTADO SALE DE LA MISMA CUENTA QUE EL CRON, CON EL BASELINE.
    # Acá se estampaba `Σ(deposits − withdrawals)` a secas, sin el `capital_inicio`
    # del primer mes (la plata que ya estaba cuando arranca la contabilidad). El cron
    # (`compute_net_deposited`), el aportado anclado y la reconstrucción MtM lo
    # incluyen —`scripts/backfill_historical_mtm.py` ya había corregido esta misma
    # cuenta ("MISMA CONVENCION QUE EL CRON") y el arreglo no llegó acá—. En una
    # cuenta con historia parcial, cada borrado dejaba esta foto sin el baseline y
    # el botón del admin se lo volvía a poner: dos escritores, dos cuentas, y la
    # fila nunca quedaba quieta (`tests/test_borrar_conserva_el_dia.py`).
    from twr import netdep_canonico as _netdep_canonico
    _canon = _netdep_canonico(conn, uid)
    import calendar
    from datetime import date as _date
    from fechas import hoy_art_date
    # ⏰ EL DÍA ARGENTINO (fechas.py). Con `utcnow()`, el penúltimo día del mes de
    # 21 a 24 h ya era el último y se fabricaba la foto de fin de mes un día antes.
    hoy = hoy_art_date()
    # Un snapshot de fin de mes para un mes que TODAVÍA NO TERMINÓ está fechado en
    # el futuro y su valor es el capital al costo (el recalc pone pnl_unrealized=0),
    # o sea SIN la ganancia no realizada. Y como `_latest_snapshots` elige por
    # MAX(date), ese punto futuro y deflactado pasa a ser el "último" de la cuenta
    # hasta fin de mes: define el AUM del asesor y la punta del gráfico de
    # evolución. Se limpian los que ya se escribieron y no se escriben más.
    conn.execute("DELETE FROM snapshots WHERE user_id=? AND date > ?",
                 (uid, hoy.isoformat()))

    # ¿QUÉ FILAS PUEDE REESCRIBIR ESTE BACKFILL? Sólo las que fabricó él mismo.
    #
    # Esto era un `DO NOTHING` a secas y por eso un cero se volvía permanente:
    # `revert_batch` (más abajo) purga los snapshots del rango, deja
    # `monthly_entries` en cero y llama acá → se escribe un fin de mes en 0. Al
    # RE-IMPORTAR el mismo archivo, `monthly_entries` vuelve a 5000 pero la fila
    # ya existía, el `DO NOTHING` la protegía, y el 0 quedaba para siempre en el
    # gráfico y en `net_deposited` (el denominador del %). El `DO NOTHING` se
    # había puesto para NO pisar la medición real del cron (`a813abc4`) — es
    # correcto para eso, pero también blindaba las filas sintéticas del import
    # contra su propia corrección. `scripts/backfill_historical_mtm.py` ya había
    # descrito este mismo agujero y ya había elegido la salida.
    #
    # Quién es medición y quién es fabricación NO se decide acá: se le pregunta a
    # `twr.clasificar_fila`, la MISMA regla que usa el backfill MtM. Si dos
    # módulos deciden distinto qué fila es una medición, uno de los dos está mal.
    _refrescables = set()
    try:
        from twr import clasificar_fila as _clasif, SINTETICO_COSTO as _SINT
        # Columnas explícitas y NO `SELECT *`: `holdings_json` guarda la composición
        # entera de la cartera de ese día y hay cuentas con cientos de fotos. El
        # clasificador sólo necesita saber si está o no, así que se pregunta eso
        # (0/1) y el JSON no viaja. Con `SELECT *`, un `repair-snapshots-all` sobre
        # ~950 cuentas leía megabytes que después tiraba.
        for _r in conn.execute(
            """SELECT date, source, fx_to_usd_blue, mtm_coverage,
                      CASE WHEN holdings_json IS NOT NULL AND holdings_json <> ''
                           THEN 1 ELSE 0 END AS holdings_json
                 FROM snapshots WHERE user_id=?""", (uid,)).fetchall():
            _src = _r["source"] if "source" in _r.keys() else None
            # Sin firma no se puede AFIRMAR quién la escribió: se deja quieta
            # (mismo comportamiento que antes). Con `source` explícito
            # `clasificar_fila` decide por la firma y vuelve antes de mirar
            # `tenia_posiciones`, por eso el flag va en False y no se usa.
            if _src and _clasif(_r, False) == _SINT:
                _refrescables.add(str(_r["date"])[:10])
    except Exception as _ex:
        # Sin clasificador se vuelve al INSERT-only de antes: no se corrige nada,
        # pero tampoco se pisa nada. Se LOGUEA porque si no, el arreglo se apagaría
        # en silencio y los ceros volverían sin que nadie se entere.
        _refrescables = set()
        log.warning("backfill snapshots: no se pudo clasificar (uid=%s): %s", uid, _ex)

    for r in rows:
        net_dep = float(_canon(f"{int(r['year']):04d}-{int(r['month']):02d}-01"))
        last_day = calendar.monthrange(r["year"], r["month"])[1]
        snap_date = _date(r["year"], r["month"], last_day).isoformat()
        if snap_date > hoy.isoformat():
            continue          # mes en curso: el snapshot diario del cron ya lo cubre
        cap_final = r["capital_final"] or 0
        # Si ya HAY un snapshot para esa fecha y NO lo fabricó el import, no se pisa.
        #
        # ⚠️ Antes esto era un UPSERT ciego que sobreescribía `total_value` con el
        # `capital_final` del mes. Y `capital_final` de un mes CERRADO viene de
        # `_repair_monthly_chain`, que fuerza `pnl_unrealized = 0` → o sea, el
        # capital AL COSTO. El snapshot que ya estaba ahí, en cambio, lo escribió
        # el cron nocturno con el valor a MERCADO. Resultado del pisado: la curva
        # de evolución quedaba con un diente hacia abajo en cada fin de mes y el
        # CAGR (que desde `cb2824c` se calcula sobre snapshots reducidos a fin de
        # mes) bajaba artificialmente. Y el snapshot real no se recupera.
        #
        # Este helper existe para que una cuenta recién importada TENGA curva
        # (rellenar huecos) y para mantener al día las filas que él mismo escribió,
        # no para corregir mediciones reales.
        conn.execute(
            # `base='costo'` estampado (ronda 11): esto es `capital_final` del mes,
            # o sea la cadena CONTABLE con pnl_unrealized forzado a 0. No es una
            # medición de nada y nunca puede ser pico ni denominador.
            """INSERT INTO snapshots (user_id, date, total_value, total_invested, net_deposited, source, base, apto)
               VALUES (?,?,?,?,?,'import','costo',0)
               ON CONFLICT(user_id, date) DO NOTHING""",
            (uid, snap_date, cap_final, net_dep, net_dep),
        )
        if snap_date in _refrescables:
            # La fila era del propio import y quedó desactualizada (un revert la
            # dejó en cero, o `monthly_entries` cambió después). Se corrige con la
            # cadena contable de HOY, que es de donde salió.
            conn.execute(
                """UPDATE snapshots
                      SET total_value=?, total_invested=?, net_deposited=?,
                          source='import', base='costo', apto=0
                    WHERE user_id=? AND date=?""",
                (cap_final, net_dep, net_dep, uid, snap_date),
            )


def _read_tc_blue(conn, uid: int) -> float:
    """Blue con el que el persister convierte ARS→USD (cash/monthly_entries) al
    aplicar un batch. Preferimos el blue LIVE (mismo dolarapi que el display) y
    solo caemos al config si el caché está frío. Mismo criterio que
    pipeline._read_user_tc_blue — así el import no depende de un tc_blue guardado
    que en cuentas viejas quedaba stale (~143 de 2021) e inflaba el 'aportado'
    ~10× con pérdida fantasma. Late-import de main para evitar circular."""
    try:
        import main as _main
        live = _main._display_blue(conn, uid)
        if live and float(live) > 0:
            return float(live)
    except Exception:
        pass
    row = conn.execute(
        "SELECT value FROM config WHERE user_id=? AND key='tc_blue'", (uid,),
    ).fetchone()
    try:
        v = float(row["value"]) if row else 1415.0
        return v if v > 0 else 1415.0
    except (TypeError, ValueError):
        return 1415.0


def revert_batch(conn, *, uid: int, batch_id: str, helpers,
                  nuclear: bool = False) -> Dict[str, Any]:
    """Reversa todos los side-effects de un batch ya confirmado.

    Modos:
    - safe (default): solo reversa BUY/DEPOSIT/WITHDRAW/etc. Si el batch tiene
      SELL/FX/FUTURES_PNL, levanta PersistError pidiendo que se borren a mano.
    - nuclear (`nuclear=True`): además reversa SELL/FX/FUTURES_PNL en best-effort
      reconstruyendo posiciones desde la tabla `operations` y reversando los
      cash/monthly_entries asociados. Acepta drift en tc_compra para FX y
      reconstrucción aproximada del invested original en SELLs.

    Reglas de seguridad:
    - Solo se puede revertir un batch en estado 'confirmed'.
    - Si alguna posición creada por este batch ya fue (parcial o totalmente)
      vendida posteriormente — detectamos esto si el position_id ya no existe
      o su quantity disminuyó comparada con la NormalizedTx — abortamos con
      mensaje claro. El usuario debe deshacer las ventas posteriores primero.
    """
    batch = conn.execute(
        "SELECT * FROM import_batches WHERE id=? AND user_id=?", (batch_id, uid),
    ).fetchone()
    if not batch:
        raise PersistError(0, "Batch no encontrado.")
    if batch["status"] != "confirmed":
        raise PersistError(0, f"Solo se pueden revertir batches confirmados (estado actual: {batch['status']}).")
    # RECLAMO (2026-10-03): la misma carrera que en `persist_batch`, al revés. El
    # estado de arriba se leyó sin bloqueo y el lote se marca 'reverted' recién
    # cerca del final, así que dos "Deshacer" a la vez corrían los dos. Medido
    # forzando el choque: los dos respondían OK y el saldo quedaba bien sólo
    # porque el segundo escribía el saldo con el MISMO número que el primero
    # (calculado sobre el saldo viejo). Esta escritura no cambia nada, pero toma
    # la base para escribir y vuelve a preguntar: el segundo espera, encuentra el
    # lote revertido y sale sin tocar nada. Cubre los tres que revierten:
    # deshacer, rehacer y la tanda del asesor.
    if conn.execute(
        "UPDATE import_batches SET status=status WHERE id=? AND user_id=? AND status='confirmed'",
        (batch_id, uid),
    ).rowcount != 1:
        raise PersistError(None, "Esta importación ya se deshizo (¿se mandó dos veces?). "
                                 "Recargá la página para ver cómo quedó.")

    # LOS PASES ENTRE BROKERS (D.3.4). Acá y no en cada puerta: esta primitiva la usan
    # el revert, «Editar y rehacer» y el deshacer de tandas del asesor.
    #   · Un lote de un pase no se revierte: devolvería la caja que la llegada nunca
    #     sacó y dejaría la otra mitad del pase viva. Se deshace el pase entero.
    #   · El archivo de donde salieron títulos de un pase vivo, tampoco: el pase se
    #     quedaría sin los lotes que movió.
    #   · Ni uno que cambie la historia anterior a un pase vivo (C.11).
    from importing import traspaso_a_mano as _pases
    if batch["parser_format"] == _pases.FORMATO:
        raise PersistError(0, _pases.MSG_REVERT_ES_PASE)
    _filas_del_lote = conn.execute(
        """SELECT raw_row_id, broker, asset_symbol, operation_type, date, fecha_compra,
                  traspaso_id, currency
             FROM import_normalized_tx
            WHERE batch_id=? AND excluded_at IS NULL""", (batch_id,)).fetchall()
    _origenes = _pases.filas_origen_vivas(conn, uid)
    for _f in _filas_del_lote:
        _o = _origenes.get((batch_id, _f["raw_row_id"]))
        if _o:
            raise PersistError(0, _pases.MSG_ORIGEN_DE_UN_PASE.format(
                B=_o[0], fecha=_pases._ddmmaaaa(_o[1])))
    _cambia = _pases.pase_que_cambia(
        conn, uid, [_pases.fila_del_registro(_f) for _f in _filas_del_lote])
    if _cambia:
        raise PersistError(0, _cambia["mensaje"])

    # Pre-check 1: si el batch incluye SELL/FX/FUTURES_PNL y NO estamos en
    # modo nuclear, bloqueamos con mensaje claro. En nuclear seguimos.
    blocked_ops = conn.execute(
        """SELECT operation_type, COUNT(*) c
             FROM import_normalized_tx
            WHERE batch_id=? AND excluded_at IS NULL
              AND operation_type IN ('SELL','FX_ARS_TO_USD','FX_USD_TO_ARS','FUTURES_PNL')
            GROUP BY operation_type""",
        (batch_id,),
    ).fetchall()
    if blocked_ops and not nuclear:
        parts = []
        for r in blocked_ops:
            label = {"SELL": "ventas", "FX_ARS_TO_USD": "conversiones ARS→USD",
                     "FX_USD_TO_ARS": "conversiones USD→ARS",
                     "FUTURES_PNL": "PnL de futuros"}.get(r["operation_type"], r["operation_type"])
            parts.append(f"{r['c']} {label}")
        raise PersistError(0,
            f"Este import incluye {' y '.join(parts)}, que no se pueden revertir "
            f"automáticamente. Las ventas consumieron lotes con FIFO y las conversiones "
            f"modifican el tipo de cambio promedio del cash. Borrá esas operaciones "
            f"manualmente desde Operaciones / Posiciones antes de revertir el resto.")

    links = conn.execute(
        """SELECT l.*, n.operation_type, n.quantity AS normalized_qty, n.date AS normalized_date
             FROM import_op_links l
             LEFT JOIN import_normalized_tx n
                    ON n.batch_id = l.batch_id AND n.raw_row_id = l.raw_row_id
            WHERE l.batch_id=?""",
        (batch_id,),
    ).fetchall()

    # Pre-check 2: para batches que solo tienen BUY/DEPOSIT, verificar que
    # ninguna posición fue vendida posteriormente (fuera del batch).
    # En modo nuclear este check se relaja: las ventas dentro del MISMO batch
    # son OK (el revert nuclear las deshace recreando los lots), y aceptamos
    # también drift en posiciones tocadas posteriormente. Solo bloqueamos en
    # safe mode.
    if not nuclear:
        for l in links:
            if l["position_id"]:
                pos = conn.execute(
                    "SELECT * FROM positions WHERE id=? AND user_id=?",
                    (l["position_id"], uid),
                ).fetchone()
                if not pos:
                    raise PersistError(0,
                        "No se puede revertir: una posición creada por este import ya no existe "
                        "(probablemente fue vendida en una operación posterior). Deshacé esa venta primero.")
                if not pos["is_cash"] and l["operation_type"] == "BUY":
                    # ¿Alguien VENDIÓ este activo en este broker después de la
                    # compra, fuera de este lote? Se pregunta eso, directo.
                    #
                    # Antes se INFERÍA comparando cantidades (link original vs
                    # positions.quantity), y eso mintió dos veces: (1) con bonos
                    # amortizantes `positions.quantity` guarda el nominal RESIDUAL
                    # (sweep_bond_amortizations lo re-escala) → "parcialmente
                    # vendida" para TODA cartera con AL30/GD30, sin venta alguna;
                    # (2) corregirlo escalando por el factor de HOY dejaba pasar
                    # una venta chica si entre el import y el revert cayó una
                    # cuota (la posición quedó con el factor del último sweep,
                    # el chequeo usaba el de hoy). Una venta es una fila 'Venta'
                    # en operations: se busca esa fila, no su sombra.
                    _buy_date = l["normalized_date"] if "normalized_date" in l.keys() else None
                    _venta = conn.execute(
                        """SELECT 1 FROM operations o
                            WHERE o.user_id=? AND o.broker=? AND o.asset=? AND o.op_type='Venta'
                              -- CAST en el primer parámetro: Postgres no puede
                              -- deducir su tipo cuando lo único que se le pregunta
                              -- es si está vacío (no hay con qué compararlo), y
                              -- aborta con «could not determine data type».
                              -- SQLite acepta el CAST igual, así que la consulta
                              -- sigue siendo una sola para los dos motores.
                              -- ⚠️ SIN signos de pregunta en este comentario: el
                              -- shim los cuenta como parámetros, aunque estén
                              -- adentro de un comentario SQL.
                              AND (CAST(? AS TEXT) IS NULL OR o.date >= ?)
                              AND NOT EXISTS (SELECT 1 FROM import_op_links k
                                               WHERE k.batch_id=? AND k.operation_id=o.id)
                            LIMIT 1""",
                        (uid, pos["broker"], pos["asset"], _buy_date, _buy_date, batch_id),
                    ).fetchone()
                    if _venta:
                        raise PersistError(0,
                            f"No se puede revertir: la posición {pos['asset']} en {pos['broker']} "
                            f"fue vendida (total o parcialmente) después del import. Deshacé esa venta primero.")

    brokers_touched = set()
    tc_blue = _read_tc_blue(conn, uid)

    # Revertir en orden inverso al aplicado. Saltamos las filas ya tombstoneadas
    # por un borrado de operación (excluded_at): sus side-effects ya se revirtieron
    # y sus import_op_links se borraron → re-procesarlas rompería (la venta) o
    # doble-revertiría. Así un batch cuyas ventas se borraron sí se puede revertir.
    txs = conn.execute(
        """SELECT * FROM import_normalized_tx
            WHERE batch_id=? AND excluded_at IS NULL
            ORDER BY date DESC, id DESC""",
        (batch_id,),
    ).fetchall()

    for tx in txs:
        brokers_touched.add(tx["broker"])
        op = tx["operation_type"]

        if op == "BUY":
            # Devolver el cash y borrar la position
            invested = (tx["gross_amount"] if tx["gross_amount"] is not None
                        else (tx["unit_price"] or 0) * (tx["quantity"] or 0))
            cost_total = (invested or 0) + (tx["fees"] or 0)
            if tx["created_position_id"]:
                # Las amortizaciones a mano que le habían bajado nominal quedan
                # pendientes de re-aplicar (ver cobros_bonos.soltar_lote).
                import cobros_bonos
                cobros_bonos.soltar_lote(conn, uid, tx["created_position_id"])
                conn.execute(
                    "DELETE FROM positions WHERE id=? AND user_id=? AND is_cash=0",
                    (tx["created_position_id"], uid),
                )
            if cost_total > 0:
                # De la MISMA cuenta de la que salió (ver cash_broker_for): para
                # un CEDEAR pagado en dólares es el sibling USD, no el padre.
                _cb = cash_broker_for(
                    conn, uid, tx["broker"],
                    tx["currency"] if "currency" in tx.keys() else None,
                    tx["asset_type"] if "asset_type" in tx.keys() else None)
                helpers._adjust_broker_cash(conn, uid, _cb, cost_total)

        elif op == "DEPOSIT":
            amount = float(tx["gross_amount"] or 0)
            row_currency = (tx["currency"] or "").upper() if "currency" in tx.keys() else ""
            # Fase 4 (2026-05-30): preferimos gross_amount_usd stamped (USD
            # exacto del momento del persist) → revert restaura monthly_entries
            # con valor IDÉNTICO al que se sumó. Fallback a tc_blue actual para
            # rows legacy sin stamp.
            stamped_usd = tx["gross_amount_usd"] if "gross_amount_usd" in tx.keys() else None
            if stamped_usd is not None:
                amount_usd = float(stamped_usd)
            else:
                broker_row = conn.execute(
                    "SELECT currency FROM brokers WHERE user_id=? AND name=?", (uid, tx["broker"]),
                ).fetchone()
                broker_currency = broker_row["currency"] if broker_row else ""
                amount_usd = (amount / tc_blue) if (row_currency == "ARS" or broker_currency == "ARS") else amount
            # Revertir el cash movement (en moneda nativa del broker).
            # Aceptamos saldo negativo resultante — consistente con la policy
            # del módulo ("se permiten balances negativos — señal visible de
            # overdraft / margen") y con los otros revert paths (BUY, WITHDRAW,
            # DIVIDEND) que no validan. Antes este check bloqueaba reverts
            # legítimos cuando ya se había gastado parte del depósito en BUYs
            # que se revertirán después en este mismo loop.
            helpers._adjust_broker_cash(conn, uid, tx["broker"], -amount)
            # Bug C fix (2026-05-30): el revert de un DEPOSIT debe RESTAR de
            # `deposits`, no sumar a `withdrawals`. Antes inflaba withdrawals
            # con un movimiento que nunca ocurrió, contaminando el bruto
            # histórico y el Capital Aportado vía monthly_entries.
            # Ahora pasamos amount negativo con la misma dirección ("deposit").
            y, m = int(tx["date"][:4]), int(tx["date"][5:7])
            helpers._update_monthly_flow(conn, uid, tx["broker"], y, m, "deposit", -amount_usd)
            helpers._update_monthly_flow(conn, uid, "global", y, m, "deposit", -amount_usd)

        elif op in ("DIVIDEND", "INTEREST"):
            # Revertir: bajar cash + bajar pnl_realized + borrar la fila de
            # operations (la borra el bloque general al final via import_op_links).
            amount = float(tx["gross_amount"] or 0)
            # Se resta lo que la fila SUMÓ: el `pnl_usd` de la operación que creó
            # (todavía existe; la borra el bloque general al final). Antes se
            # recalculaba con el dólar de la config de HOY, que no es el que se
            # usó al anotarla (ver `dolares_de_un_cobro`). El recálculo del final
            # deja el mes bien igual; esto es para que el paso intermedio no mienta.
            _op = (conn.execute("SELECT pnl_usd FROM operations WHERE id=? AND user_id=?",
                                (tx["created_operation_id"], uid)).fetchone()
                   if tx["created_operation_id"] else None)
            if _op is not None and _op["pnl_usd"] is not None:
                amount_usd = float(_op["pnl_usd"])
            else:
                broker_row = conn.execute(
                    "SELECT currency FROM brokers WHERE user_id=? AND name=?", (uid, tx["broker"]),
                ).fetchone()
                broker_currency = broker_row["currency"] if broker_row else ""
                amount_usd = (amount / tc_blue) if broker_currency == "ARS" else amount
            # Cash down
            helpers._adjust_broker_cash(conn, uid, tx["broker"], -amount)
            # Bajar pnl_realized (revertir lo que sumó al persistir). SIMÉTRICO
            # con el persist: la amortización-capital-return NUNCA sumó → acá
            # tampoco resta (sin el guard, revertir dejaría pnl_realized en
            # negativo por un profit que jamás se contó).
            if not _is_amort_capital_return(
                    tx["operation_type"], tx["asset_symbol"], tx["asset_type"], tx["notes"]):
                y, m = int(tx["date"][:4]), int(tx["date"][5:7])
                helpers._update_monthly_pnl_realized(conn, uid, tx["broker"], y, m, -amount_usd)
                helpers._update_monthly_pnl_realized(conn, uid, "global", y, m, -amount_usd)

        elif op in ("WITHDRAW", "FEE", "IMPUESTO"):
            amount = float(tx["gross_amount"] or 0)
            row_currency = (tx["currency"] or "").upper() if "currency" in tx.keys() else ""
            # Fase 4: prefer stamped USD (idem DEPOSIT revert).
            stamped_usd = tx["gross_amount_usd"] if "gross_amount_usd" in tx.keys() else None
            if stamped_usd is not None:
                amount_usd = float(stamped_usd)
            else:
                amount_usd = (amount / tc_blue) if row_currency == "ARS" else amount
            helpers._adjust_broker_cash(conn, uid, tx["broker"], amount)
            # Bug C fix (2026-05-30): el revert de un WITHDRAW/FEE debe RESTAR
            # de `withdrawals`, no sumar a `deposits`. Antes inflaba deposits
            # con un movimiento que nunca ocurrió. Ahora pasamos amount
            # negativo con la misma dirección ("withdraw").
            y, m = int(tx["date"][:4]), int(tx["date"][5:7])
            helpers._update_monthly_flow(conn, uid, tx["broker"], y, m, "withdraw", -amount_usd)
            helpers._update_monthly_flow(conn, uid, "global", y, m, "withdraw", -amount_usd)

        elif op == "SELL":
            if not nuclear:
                raise PersistError(0,
                    "Este import contiene ventas que no se pueden revertir automáticamente.")
            # Best-effort: solo deshacemos el cash credit y el monthly_pnl_realized.
            # No recreamos las posiciones consumidas — eso causaría duplicados
            # si la BUY de este mismo batch también se está revirtiendo. El uso
            # típico del nuclear revert es "Editar y rehacer", donde el usuario
            # va a re-importar y las posiciones se recrean desde el preview nuevo.
            # Si el usuario solo quiere revertir (no rehacer), las posiciones
            # consumidas por la SELL quedan ausentes — comportamiento aceptable
            # porque al re-importar se restauran.
            sell_ops = conn.execute(
                """SELECT o.* FROM operations o
                     JOIN import_op_links l ON l.operation_id = o.id
                    WHERE l.batch_id=? AND l.raw_row_id=? AND o.user_id=?""",
                (batch_id, tx["raw_row_id"], uid),
            ).fetchall()
            total_proceeds = 0.0
            total_pnl_usd = 0.0
            for so in sell_ops:
                qty = float(so["quantity"] or 0)
                exit_p = float(so["exit_price"] or 0)
                comm = float(so["commissions"] or 0)
                pnl = float(so["pnl_usd"] or 0)
                total_proceeds += exit_p * qty - comm
                total_pnl_usd += pnl
            if total_proceeds > 0:
                _cb = cash_broker_for(
                    conn, uid, tx["broker"],
                    tx["currency"] if "currency" in tx.keys() else None,
                    tx["asset_type"] if "asset_type" in tx.keys() else None)
                helpers._adjust_broker_cash(conn, uid, _cb, -total_proceeds)
            if abs(total_pnl_usd) > 1e-6:
                y, m = int(tx["date"][:4]), int(tx["date"][5:7])
                helpers._update_monthly_pnl_realized(conn, uid, tx["broker"], y, m, -total_pnl_usd)
                helpers._update_monthly_pnl_realized(conn, uid, "global", y, m, -total_pnl_usd)

        elif op in ("FX_ARS_TO_USD", "FX_USD_TO_ARS"):
            if not nuclear:
                raise PersistError(0,
                    "Este import contiene conversiones de moneda que no se pueden revertir automáticamente.")
            # Reverse el cash en ambas puntas. Aceptamos drift en tc_compra
            # (es un best-effort; el usuario va a re-importar si quiere precisión).
            ars_amount = float(tx["gross_amount"] or 0)
            usd_amount = float(tx["quantity"] or 0)
            ars_broker_name = None
            if op == "FX_ARS_TO_USD":
                # tx.broker era el padre ARS (en el persist no se reasigna).
                # Buscamos el sibling USD para deshacer el credit.
                parent = conn.execute(
                    "SELECT * FROM brokers WHERE name=? AND user_id=?", (tx["broker"], uid),
                ).fetchone()
                if parent:
                    sibling = conn.execute(
                        """SELECT * FROM brokers WHERE parent_broker_id=? AND user_id=? AND currency='USDT'""",
                        (parent["id"], uid),
                    ).fetchone()
                    if usd_amount > 0 and sibling:
                        helpers._adjust_broker_cash(conn, uid, sibling["name"], -usd_amount)
                        brokers_touched.add(sibling["name"])
                    if ars_amount > 0:
                        helpers._adjust_broker_cash(conn, uid, tx["broker"], ars_amount)
                ars_broker_name = tx["broker"]
            else:  # FX_USD_TO_ARS
                # tx.broker era el sibling USD. El padre ARS es el broker que recibió.
                sibling = conn.execute(
                    "SELECT * FROM brokers WHERE name=? AND user_id=?", (tx["broker"], uid),
                ).fetchone()
                if sibling and sibling["parent_broker_id"]:
                    parent = conn.execute(
                        "SELECT * FROM brokers WHERE id=? AND user_id=?",
                        (sibling["parent_broker_id"], uid),
                    ).fetchone()
                    if usd_amount > 0:
                        helpers._adjust_broker_cash(conn, uid, sibling["name"], usd_amount)
                    if ars_amount > 0 and parent:
                        helpers._adjust_broker_cash(conn, uid, parent["name"], -ars_amount)
                        brokers_touched.add(parent["name"])
                        ars_broker_name = parent["name"]
            # Revertir monthly_pnl_realized para FX_USD_TO_ARS (el persist agrega pnl_usd)
            if op == "FX_USD_TO_ARS":
                fx_op = conn.execute(
                    """SELECT o.pnl_usd FROM operations o
                         JOIN import_op_links l ON l.operation_id = o.id
                        WHERE l.batch_id=? AND l.raw_row_id=? AND o.user_id=? LIMIT 1""",
                    (batch_id, tx["raw_row_id"], uid),
                ).fetchone()
                if fx_op and fx_op["pnl_usd"] and ars_broker_name:
                    pnl = float(fx_op["pnl_usd"])
                    if abs(pnl) > 1e-6:
                        y, m = int(tx["date"][:4]), int(tx["date"][5:7])
                        helpers._update_monthly_pnl_realized(conn, uid, ars_broker_name, y, m, -pnl)
                        helpers._update_monthly_pnl_realized(conn, uid, "global", y, m, -pnl)

        elif op == "FUTURES_PNL":
            if not nuclear:
                raise PersistError(0,
                    "Este import contiene PnL de futuros que no se puede revertir automáticamente.")
            pnl = float(tx["gross_amount"] or 0)
            if abs(pnl) > 1e-9:
                # En el persist se sumó pnl al cash y al monthly_pnl. Lo restamos.
                helpers._adjust_broker_cash(conn, uid, tx["broker"], -pnl)
                y, m = int(tx["date"][:4]), int(tx["date"][5:7])
                helpers._update_monthly_pnl_realized(conn, uid, tx["broker"], y, m, -pnl)
                helpers._update_monthly_pnl_realized(conn, uid, "global", y, m, -pnl)

    # Borrar operations creadas (si quedaba alguna — actualmente solo BUYs llegan acá)
    for l in links:
        if l["operation_id"]:
            conn.execute(
                "DELETE FROM operations WHERE id=? AND user_id=?",
                (l["operation_id"], uid),
            )

    # Barrido final de posiciones: borrar cualquier position (no-cash) linkeada al
    # batch que siga existiendo. Cubre el seed lot de ventas FIFO y cualquier lote
    # que no pase por el handler BUY (B3). Las cash positions NO se tocan acá: su
    # balance ya lo revierte el accounting de arriba.
    for l in links:
        if l["position_id"]:
            import cobros_bonos
            cobros_bonos.soltar_lote(conn, uid, l["position_id"])
            conn.execute(
                "DELETE FROM positions WHERE id=? AND user_id=? AND is_cash=0",
                (l["position_id"], uid),
            )

    # Marcar el batch como 'reverted' ANTES del repair/recalc. CRÍTICO: el
    # self-heal `_recalc_pnl_realized_from_ops` reconstruye, de forma
    # autoritativa, deposits = imports_CONFIRMED + manual_*. Si el batch
    # siguiera 'confirmed' acá, el recalc volvería a sumar SUS deposits (que el
    # loop de arriba ya restó vía _update_monthly_flow) → deposits huérfanos
    # inflados, capital aportado inflado y "ganancias retiradas" fantasma. Este
    # ordenamiento (status primero) es el root-cause-fix del bug reportado.
    conn.execute(
        "UPDATE import_batches SET status='reverted', reverted_at=datetime('now') WHERE id=? AND user_id=?",
        (batch_id, uid),
    )

    # Los dividendos confirmados desde la bandeja que ESTE import había
    # reemplazado vuelven (con su efectivo): sin esto, revertir dejaba el
    # dividendo sin anotar en ningún lado. Antes del recálculo de abajo, que
    # los suma a la ganancia del mes. Ver dividendos.restaurar_reemplazados.
    from dividendos import restaurar_reemplazados
    restaurar_reemplazados(conn, uid, batch_id)
    # Lo mismo con los cupones de bonos anotados a mano que este import había
    # reemplazado (ver main._restaurar_cobros_reemplazados).
    _restaurar_cobros = getattr(helpers, "_restaurar_cobros_reemplazados", None)
    if _restaurar_cobros:
        _restaurar_cobros(conn, uid, batch_id)

    # Repair chain (ya con el batch fuera de los flows confirmados)
    for b in brokers_touched:
        helpers._repair_monthly_chain(conn, uid, b)
    helpers._repair_monthly_chain(conn, uid, "global")

    # Self-heal: recalcular desde fuentes autoritativas (operations + imports
    # confirmados + manual_*). El batch ya está 'reverted' → sus flows quedan
    # excluidos y los deposits que el loop restó NO se re-inflan.
    recalc_fn = getattr(helpers, "_recalc_pnl_realized_from_ops", None)
    if recalc_fn:
        recalc_fn(conn, uid)

    # B1: limpiar snapshots que dejó el import. Sin esto, el chart "Evolución del
    # portfolio" seguía mostrando los puntos del import aun después de revertirlo
    # (queja "quedan datos cargados"). Los cierres de mes se re-backfillean desde
    # monthly_entries ya corregido; PERO los snapshots DIARIOS intermedios (los que
    # el cron guardó día a día entre el import y el revert) no son fin de mes ni hoy
    # → el backfill no los tocaba y quedaban inflados. Fix: purgar TODOS los
    # snapshots desde la fecha más vieja del batch en adelante (diarios + month-ends
    # + hoy), y DESPUÉS re-backfillear los month-ends desde monthly_entries. ORDEN
    # crítico: borrar primero, backfillear después (si no, un revert en un día de
    # cierre borraría el month-end recién recreado y dejaría un hueco permanente).
    batch_dates = [t["date"][:10] for t in txs if t["date"]]
    if batch_dates:
        conn.execute(
            "DELETE FROM snapshots WHERE user_id=? AND date >= ?",
            (uid, min(batch_dates)),
        )
    else:
        # Batch sin fechas (raro) → al menos descartar el intradiario de hoy.
        # Día ARGENTINO: es la fecha con la que el cron y el browser escriben esa
        # fila, así que con UTC este DELETE apuntaba a una fecha que no existe.
        from fechas import hoy_art
        conn.execute(
            "DELETE FROM snapshots WHERE user_id=? AND date=?",
            (uid, hoy_art()),
        )
    _backfill_snapshots_from_monthly(conn, uid)

    return {"reverted": True, "batch_id": batch_id}
