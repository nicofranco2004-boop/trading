"""Builder de PeriodReports — funciones puras sobre la DB.

Punto de entrada: `build_period_report(conn, uid, period_type, period_key, broker_filter)`.

Reusa lógica existente del backend:
- monthly_entries (broker='global' o broker específico) → start/end value, flows, realized
- operations → drivers por activo, win rate, trades count
- snapshots → start/end value para semanas (cuando no hay monthly_entry)
- benchmarks (sp500, inflation) → vs S&P / vs inflación
"""
from __future__ import annotations
from money_fmt import fmt_num

import json
import logging
import math
import re
import threading
from contextlib import contextmanager
from datetime import date as date_cls, datetime, timedelta
from typing import Optional, List, Tuple, Dict, Any

from realized_pnl import realized_usd_sql, pct_creible, es_conversion
from resultado_dual import realizado_en_pesos

log = logging.getLogger(__name__)

from .schema import (
    PeriodReport, PeriodMetrics, Insight, Highlight, AssetContribution,
    HoldingMover,
)


# ─── Período: parseo y bounds ────────────────────────────────────────────────

def parse_period_bounds(period_type: str, period_key: str) -> Tuple[str, str]:
    """Devuelve (start_date, end_date) ISO ('YYYY-MM-DD') inclusivos.

    Soporta:
    - 'day': period_key = 'YYYY-MM-DD'
    - 'week': period_key = 'YYYY-Wnn' (ISO week, lunes a domingo)
    - 'month': period_key = 'YYYY-MM'
    """
    if period_type == "day":
        y, m, d = (int(x) for x in period_key.split("-"))
        dt = date_cls(y, m, d)
        return dt.isoformat(), dt.isoformat()
    if period_type == "week":
        y_str, w_str = period_key.split("-W")
        y, w = int(y_str), int(w_str)
        # ISO week: lunes de la semana w del año y
        # date.fromisocalendar disponible desde Python 3.8
        monday = date_cls.fromisocalendar(y, w, 1)
        sunday = monday + timedelta(days=6)
        return monday.isoformat(), sunday.isoformat()
    if period_type == "month":
        y, m = (int(x) for x in period_key.split("-"))
        first = date_cls(y, m, 1)
        # Último día del mes
        if m == 12:
            next_m = date_cls(y + 1, 1, 1)
        else:
            next_m = date_cls(y, m + 1, 1)
        last = next_m - timedelta(days=1)
        return first.isoformat(), last.isoformat()
    if period_type == "year":
        y = int(period_key)
        return f"{y:04d}-01-01", f"{y:04d}-12-31"
    raise ValueError(f"period_type desconocido: {period_type}")


def period_label(period_type: str, period_key: str, period_start: str) -> str:
    """Label legible para el chip. Ej: 'Mayo 2026', 'Semana 19', 'Lun 13 may'."""
    MES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun",
           "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"]
    DIA = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"]
    if period_type == "month":
        y, m = period_key.split("-")
        return f"{MES[int(m) - 1]} {y}"
    if period_type == "week":
        _, w = period_key.split("-W")
        return f"Semana {int(w)}"
    if period_type == "day":
        y, m, d = (int(x) for x in period_key.split("-"))
        dt = date_cls(y, m, d)
        return f"{DIA[dt.weekday()]} {dt.day} {MES[m - 1].lower()}"
    if period_type == "year":
        return f"Año {period_key}"
    return period_key


def is_period_current(period_type: str, period_start: str, period_end: str,
                     today: Optional[date_cls] = None) -> bool:
    # ⚠️ Este comentario decía "usar UTC para consistencia con `_iso_today()`",
    # y `_iso_today()` es ART: la premisa era falsa y la consecuencia real era la
    # contraria de la buscada. De 21:00 a 23:59 hora argentina, `utcnow()` ya es
    # mañana, así que el mes y el año se marcaban como CERRADOS tres horas antes
    # de terminar. Eso cambia de rama el guard `basis_incomparable` y apaga el
    # valor live del período en curso justo en la franja de mayor uso.
    #
    # Un comentario que documenta una alineación en vez de verificarla es el
    # patrón que la tanda F3 vino a cerrar. Ahora la alineación existe: el único
    # "hoy" del backend es `fechas.hoy_art()`.
    from fechas import hoy_art_date
    today = today or hoy_art_date()
    start = date_cls.fromisoformat(period_start)
    end = date_cls.fromisoformat(period_end)
    return start <= today <= end


# ─── Queries primitives ──────────────────────────────────────────────────────

def brokers_del_filtro(conn, uid: int, broker_filter: str) -> List[str]:
    """Los NOMBRES de broker que un reporte filtrado por `broker_filter` mira.

    Un broker argentino bimonetario tiene DOS filas en `brokers`: el padre y el
    sub-broker "<Padre> · USD" que crea `_ensure_usd_sibling`. Como
    `positions`/`operations`/`monthly_entries` referencian al broker por NOMBRE
    (no por FK), un `AND broker = ?` con el nombre del padre deja AFUERA todo lo
    que vive en el sibling — los CEDEARs pagados por MEP y los ONs en dólares.
    El reporte de "IOL" salía sistemáticamente por debajo y sin error visible.

    La identidad del par la resuelve `broker_pair` por parent_broker_id, que es
    la ÚNICA definición en el repo (21 call sites). No se parsea el sufijo
    ' · USD': el nombre es el contrato de PRECIO (`isArUsdBroker` decide con él
    si un CEDEAR cotiza por su `.BA` o por el ticker US, y ahí la diferencia es
    de 15-100×), así que un renombre degradaría el parseo en silencio; la FK no.

    'global' se corta ANTES de la query: `broker_pair('global')` devolvería
    ['global'] igual, pero así el caso global no depende de que ningún usuario
    tenga un broker llamado literalmente 'global'.
    """
    if broker_filter == "global":
        return ["global"]
    _c = getattr(_PAIR_CACHE, "d", None)
    if _c is not None and (uid, broker_filter) in _c:
        return _c[(uid, broker_filter)]
    from importing.persister import broker_pair
    pair = broker_pair(conn, uid, broker_filter)
    if _c is not None:
        _c[(uid, broker_filter)] = pair
    return pair


# ─── Memo del par, con alcance de UNA construcción ───────────────────────────
# `broker_pair` hace 2 queries a `brokers` por llamada, y `build_timeline` llama
# a `build_period_report` una vez por mes MÁS una por semana: medido, un
# timeline de 36 meses resuelve el MISMO par 459 veces (~918 queries, el 47% de
# las 1.960 que hace el request entero). En SQLite eso son 14 ms y no se nota;
# en Postgres son ~900 round trips de red que no hacían falta.
#
# El memo vive SÓLO dentro de `pair_cache()` y se tira al salir, así que no hay
# ventana de staleness entre requests: un broker creado o borrado no puede
# quedar cacheado de una construcción anterior. Fuera del contexto no se cachea
# NADA y cada caller conserva la semántica de hoy, exacta.
# `threading.local` porque el dict no puede filtrarse entre requests paralelos.
_PAIR_CACHE = threading.local()


@contextmanager
def pair_cache():
    """Memoiza `brokers_del_filtro` mientras dure el bloque. Re-entrante."""
    if getattr(_PAIR_CACHE, "d", None) is not None:
        yield                      # ya hay uno activo más arriba: no lo pisamos
        return
    _PAIR_CACHE.d = {}
    try:
        yield
    finally:
        _PAIR_CACHE.d = None


def _in_clause(brokers: List[str]) -> str:
    """' AND broker IN (?,?)' — `broker_pair` acepta N patas, no asume dos."""
    return " AND broker IN ({})".format(",".join("?" * len(brokers)))


def capital_vigente(conn, uid: int, brokers: List[str],
                    year: int, month: int) -> Optional[float]:
    """El capital de cierre del par a fin de (year, month). None si ninguna pata
    tuvo NUNCA una fila hasta esa fecha.

    ─────────────────────────────────────────────────────────────────────────
    POR QUÉ ESTO NO ES UN `SUM(capital_final)` DEL MES

    `monthly_entries` es RALA por broker. `_recalc_pnl_realized_from_ops` tiene
    un GC que borra toda fila con deposits = withdrawals = pnl = 0 SIN mirar
    `capital_final`, y `_repair_monthly_chain` encadena por broker SALTEANDO los
    huecos. O sea que cada pata tiene su propia cadena, con cobertura de meses
    distinta: el sibling '· USD' sólo aparece en los meses donde vendió o cobró.

    Un `SUM` agrega únicamente las filas que EXISTEN. Sumar dos cadenas ralas de
    cobertura distinta NO da una cadena válida: el invariante intra-mes
    (`cf = ci + dep − wit + pnl`) se conserva, pero el inter-mes
    (`ci(m+1) = cf(m)`) NO. En un mes donde sólo el padre tiene fila, el `SUM`
    publica el capital del padre solo y el del sibling se EVAPORA — mientras
    `pnl_realized`, que sí mira el par entero, lo sigue contando. La misma
    tarjeta se contradice: "Valor cierre US$2.200" al lado de "Realizado
    +US$1.700" con no-realizado en cero.

    El arreglo es arrastrar, por pata, su último cierre conocido: el capital de
    una pata en un mes sin fila no es cero, es el que traía. Sumar cadenas
    DENSIFICADAS sí es válido.

    Con UNA sola pata (broker sin sibling, o 'global') devuelve exactamente lo
    que devolvía el SELECT de antes cuando había fila — delta cero.
    ─────────────────────────────────────────────────────────────────────────
    """
    total = 0.0
    alguna = False
    for b in brokers:
        row = conn.execute(
            """SELECT capital_final FROM monthly_entries
                WHERE user_id = ? AND broker = ?
                  AND (year < ? OR (year = ? AND month <= ?))
                ORDER BY year DESC, month DESC LIMIT 1""",
            (uid, b, year, year, month),
        ).fetchone()
        if row is not None:
            total += float(row["capital_final"] or 0)
            alguna = True
    return total if alguna else None


def _mes_anterior(year: int, month: int) -> tuple:
    return (year - 1, 12) if month == 1 else (year, month - 1)


def fetch_operations_in_range(conn, uid: int, start: str, end: str,
                              broker_filter: str = "global") -> List[Dict[str, Any]]:
    """Operations cerradas (Venta, Dividendo, Interés, Futuros) en el rango.

    Embudo de TODO el módulo: el realized del período, el win/loss, los
    trades_count, los drivers y los highlights salen de acá. Con el par mira
    las dos patas — sin agregación de por medio, porque acá las filas se LISTAN,
    no se colapsan por una clave que el sibling duplique.
    """
    if broker_filter == "global":
        br_sql, br_args = "", ()
    else:
        _bs = brokers_del_filtro(conn, uid, broker_filter)
        br_sql, br_args = _in_clause(_bs), tuple(_bs)
    # `pnl_usd` se convierte a USD real acá, en el SELECT: en Cupón/Amortización
    # la columna guarda el monto en moneda del broker. Como TODO el módulo lee
    # las ops por esta función, con normalizarlo en el origen quedan bien el
    # realized del período, el win/loss y el mejor/peor del reporte, sin repetir
    # la condición en cada uno. Ver backend/realized_pnl.py.
    rows = conn.execute(
        f"""SELECT id, date, broker, asset, op_type, quantity, entry_price,
                   exit_price, {realized_usd_sql()} AS pnl_usd, pnl_pct,
                   pnl_usd AS pnl_crudo, currency, fx_to_usd, cobrado_ars, costo_ars, costo_moneda,
                   pnl_sin_dato
              FROM operations
             WHERE user_id = ? AND date >= ? AND date <= ?{br_sql}
             ORDER BY date ASC, id ASC""",
        (uid, start, end, *br_args),
    ).fetchall()
    # `pnl_pct` pasa por el techo de credibilidad en el MISMO lugar que
    # `pnl_usd` pasa por la conversión de moneda, y por la misma razón: todo el
    # módulo lee las ops por esta función, así que normalizarlo en el origen
    # deja bien el mejor/peor del período y cualquier lector futuro, sin repetir
    # la condición. Arriba de 1000 % queda en None: el monto se publica igual,
    # la tasa no. Ver realized_pnl.pct_creible.
    out = []
    for r in rows:
        d = dict(r)
        d["pnl_pct"] = pct_creible(d.get("pnl_pct"))
        out.append(d)
    return out


def fetch_snapshots_in_range(conn, uid: int, start: str, end: str) -> List[Dict[str, Any]]:
    """Snapshots del portfolio en el rango. Snapshot es global (no per-broker)."""
    rows = conn.execute(
        """SELECT date, total_value, total_invested, net_deposited
             FROM snapshots
            WHERE user_id = ? AND date >= ? AND date <= ?
            ORDER BY date ASC""",
        (uid, start, end),
    ).fetchall()
    return [dict(r) for r in rows]


def _tiene_columna(conn, tabla: str, col: str) -> bool:
    """¿La migración de esa columna ya corrió en esta base? Cacheado por conexión."""
    cache = getattr(conn, "_cols_cache", None)
    if cache is None:
        cache = {}
        try:
            conn._cols_cache = cache
        except AttributeError:
            pass
    if tabla not in cache:
        try:
            cache[tabla] = {r[1] for r in conn.execute(f"PRAGMA table_info({tabla})")}
        except Exception:
            return False
    return col in cache[tabla]


def _user_has_positions(conn, uid: int) -> bool:
    """¿Tiene (o tuvo) algo no-cash para valuar? `twr.clasificar_fila` lo necesita:
    en una cartera 100% cash el cron deja `holdings_json` NULL con razón, y esa
    fila SÍ es una medición válida."""
    return conn.execute(
        "SELECT 1 FROM positions WHERE user_id=? AND COALESCE(is_cash,0)=0 LIMIT 1",
        (uid,),
    ).fetchone() is not None


# Cuántas filas mirar hacia atrás buscando un borde medible. Un borde más viejo
# que `_BORDER_MAX_LAG_DAYS` ya no sirve, así que no hace falta escanear la serie
# entera: 90 ruedas cubren de sobra la ventana útil.
_BORDER_SCAN_LIMIT = 90
# Un cierre a más de 5 días del arranque del período mete movimiento de mercado
# ajeno al período adentro del delta. Mismo criterio que el guard de día/semana.
_BORDER_MAX_LAG_DAYS = 5

# Desde qué día las fotos guardan lo aportado. La columna `net_deposited` nació
# con Phase 6 (`NOT NULL DEFAULT 0`) y la foto nocturna del servidor la escribe
# desde el 2026-05-11 (d5d7b8b2). Antes de eso, un 0 es "no lo tengo"; desde ahí
# es el dato. Espejo exacto en `frontend/src/utils/evolution.js`
# (`APORTADO_EN_LA_FOTO_DESDE`), y `evolution.test.js` lo compara leyendo ESTE
# archivo.
APORTADO_EN_LA_FOTO_DESDE = "2026-05-11"


def aportado_de_la_foto(row) -> float:
    """Lo aportado neto que dice una foto, para restarlo en un Δ(valor − aportado).

    ⚠️ EL 0 ES HUECO SÓLO EN UNA FOTO ANTERIOR A QUE SE GUARDARA (2026-12-03). La
    regla vieja era "0 = no lo tengo → el costo" para TODA foto. Pero una cartera
    sin ningún depósito registrado —lo común en un cliente que el asesor carga a
    mano con sus posiciones— tiene aportado 0 en cada foto del cron y 0 hoy: ese 0
    es el dato. Cambiarlo por el costo inventaba un retiro del tamaño de la cartera.
    Medido por el camino de Reportes: 10.000 ayer, 10.100 hoy, costo 8.000, sin
    aportes → "Δ último cierre +US$ 8.100 · +81 %" en vez de +US$ 100 · +1 %. Y un
    depósito cargado hoy sobre esa cartera se volvía invisible (la base subía al
    costo y el depósito salía como ganancia).

    El reemplazo por el costo sigue para lo que sí es hueco: una foto de antes de
    `APORTADO_EN_LA_FOTO_DESDE`. Un aportado NEGATIVO (se retiró más de lo que se
    puso) es un dato y no se toca."""
    _get = row.get if hasattr(row, "get") else (lambda k: row[k] if k in row.keys() else None)
    nd = float(_get("net_deposited") or 0)
    if nd == 0 and str(_get("date") or "")[:10] < APORTADO_EN_LA_FOTO_DESDE:
        return float(_get("total_invested") or 0)
    return nd


def fetch_snapshot_at_or_before(conn, uid: int, when: str,
                                mtm_only: bool = False,
                                accept: Optional[tuple] = None,
                                require_positive: bool = True) -> Optional[Dict[str, Any]]:
    """Último snapshot con date <= when. Útil para encontrar el "valor de
    arranque" de un período cuando no hay snapshot exacto en el primer día.

    Con `mtm_only=True` devuelve SOLO un cierre real a mercado (`twr.MEDICION`).
    Motivo: el período en curso cierra con `end` a mercado (live). Si el `start`
    sale de una foto intradía del browser o de una fila que el import fabricó al
    costo (`_backfill_snapshots_from_monthly` escribe `total_value = capital_final`,
    que es la cadena contable), la resta no mide el período — mide la brecha entre
    dos formas de medir, y la publica como si fuera la pérdida del mes.

    Es la misma regla que `twr.bordes_medibles`, y el criterio de clasificación es
    `twr.clasificar_fila` a propósito: si dos módulos deciden distinto qué fila es
    un cierre, uno de los dos está mal.

    `accept` cambia ese filtro para los callers que no definen el número principal
    de la pantalla. Un borde de PERÍODO se compara contra el valor de mercado de
    hoy y decide el "P&L del mes", así que exige `MEDICION`. Los Δ de 1/7/30 días
    (`main._snapshot_delta`) aceptan lo mismo que la curva y la tarjeta «Hoy»
    (`main._acepta_de_cierre`: medición o reconstrucción a mercado, decisión de
    Nico del 2026-12-03). Hasta esa fecha aceptaban INDETERMINADO en vez de la
    reconstrucción, para no borrarle el chip a las filas legacy sin `source`.
    """
    if not mtm_only and accept is None:
        row = conn.execute(
            """SELECT date, total_value, total_invested, net_deposited
                 FROM snapshots
                WHERE user_id = ? AND date <= ?
                ORDER BY date DESC LIMIT 1""",
            (uid, when),
        ).fetchone()
        return dict(row) if row else None

    from twr import MEDICION
    allowed = accept if accept is not None else (MEDICION,)
    # ⚠️ `total_value > 0` TIENE SENTIDO EN LA APERTURA Y NO EN EL CIERRE.
    # Como borde de ARRANQUE, un 0 no sirve: es el denominador del período y
    # dividir por él no da un porcentaje. Pero como borde de CIERRE, una cartera
    # legítimamente vacía NO es "no hay medición": es una medición DE CERO.
    # El usuario que vendió todo tiene un cierre válido en 0 y se lo estábamos
    # salteando, y el guard seguía retrocediendo hasta encontrar una fila con
    # valor — hasta 57 días atrás.
    # Medido en la copia del 16/08: el uid 330 tiene sus últimas 6 filas
    # `source='cron'`, clase `medicion`, `total_value = 0,00` y
    # `net_deposited = 35.712,01` (vendió todo), y el lector saltaba a junio y
    # publicaba "+8,76%" entre el 25 y el 30 de junio como "variación del último
    # cierre". Son 160 usuarios cuya última fila medida quedaba descartada.
    _pos = " AND total_value > 0" if require_positive else ""
    rows = conn.execute(
        f"""SELECT {_columnas_de_borde(conn)}
              FROM snapshots
             WHERE user_id = ? AND date <= ?{_pos}
             ORDER BY date DESC LIMIT ?""",
        (uid, when, _BORDER_SCAN_LIMIT),
    ).fetchall()
    return _primer_cierre_aceptado(conn, uid, rows, allowed, orden_desc=True)


def _columnas_de_borde(conn) -> str:
    """Las columnas que necesita la clasificación de un borde."""
    # `mtm_coverage` es la columna más nueva. Pedirla a secas ata este lector a que
    # la migración de startup ya haya corrido — y un deploy donde el código llega
    # antes que su columna es exactamente cómo se cayó producción el 2026-08-02.
    # Sin la columna el clasificador degrada las fotos reconstruidas a contable,
    # que es el lado seguro del error.
    _cov = "mtm_coverage" if _tiene_columna(conn, "snapshots", "mtm_coverage") else "NULL AS mtm_coverage"
    # `base`/`apto` estampados (ronda 11). Misma defensa que `mtm_coverage`: si la
    # migración todavía no corrió, se piden como NULL y el clasificador deduce.
    _bse = "base" if _tiene_columna(conn, "snapshots", "base") else "NULL AS base"
    _apt = "apto" if _tiene_columna(conn, "snapshots", "apto") else "NULL AS apto"
    return (f"date, total_value, total_invested, net_deposited, fx_to_usd_blue, "
            f"holdings_json, source, {_cov}, {_bse}, {_apt}")


def _primer_cierre_aceptado(conn, uid: int, rows, allowed: tuple,
                            orden_desc: bool) -> Optional[Dict[str, Any]]:
    """La primera fila de `rows` (en su orden) que sirve de borde. La regla de
    "esta fila es una medición" vive SÓLO acá: la usan `fetch_snapshot_at_or_before`
    (hacia atrás) y `fetch_first_snapshot_between` (hacia adelante)."""
    from twr import (clasificar_serie, primera_fecha_con_posiciones,
                     bases_de_serie, BASE_MERCADO, VALUADO_A_MERCADO)
    # ⚠️ POR SERIE, igual que `twr.serie_medible`. Con `clasificar_fila` fila por
    # fila, los dos módulos decidían DISTINTO sobre la misma fila legacy: la
    # cadencia diaria —lo único que distingue una foto vieja del cron de una del
    # browser— no se ve mirando una fila sola. `serie_medible` la ascendía a
    # MEDICION y este lector la seguía viendo INTRADIA, con lo cual un usuario
    # anterior a julio-2026 no conseguía NINGÚN borde de período. Si dos módulos
    # deciden distinto qué fila es una medición, uno de los dos está mal.
    primera = primera_fecha_con_posiciones(conn, uid)
    clases = clasificar_serie(rows, primera, orden_desc=orden_desc)
    # ⚠️ LA CLASE NO ALCANZA — HACE FALTA LA BASE. Éste era EL bug original, vivo
    # en la pantalla del reclamo original después de nueve rondas: `c in allowed`
    # acepta cualquier fila de clase RECONSTRUIDO, incluida una cuya cobertura es
    # 0,05 — o sea una foto cuyo `total_value` ES EL COSTO. Con esa fila de borde de
    # apertura, Reportes publicaba (medido, jul-2026):
    #     HEADLINE "Mes difícil — -47.3%" · basis='mercado' · incomparable=False
    #     "En jul 2026 perdiste US$ 65.967 (-47.3%)..."
    # sobre una cartera cuya cadena contable se había movido +0,1%. El −47,3% era
    # la brecha entre las dos formas de medir, no el mes.
    #
    # ⚠️ EL GUARD ES ESTRECHO A PROPÓSITO, NO ES `es_apto`. Lo que se rechaza es la
    # fila cuya CLASE dice mercado y cuya BASE es costo — contabilidad con etiqueta
    # de mercado. Las clases que el caller aceptó EXPLÍCITAMENTE sabiendo que no son
    # mercado (INDETERMINADO en `main._latest_snapshot_value`, el borde de cierre del
    # mes en curso) siguen bajo su criterio: para eso existe `accept`. Con
    # `accept=BORDE_PERIODO` este control es exactamente `twr.es_apto`, el `apto` de
    # la curva y de la tarjeta «Hoy».
    bases = bases_de_serie(rows, clases)
    for r, c, b in zip(rows, clases, bases):
        if c in allowed and not (c in BASE_MERCADO and b != VALUADO_A_MERCADO):
            return dict(r)
    return None


def fetch_first_snapshot_between(conn, uid: int, desde: str, hasta: str,
                                 accept: tuple) -> Optional[Dict[str, Any]]:
    """El PRIMER cierre que sirve de borde con `desde <= date < hasta`.

    El espejo hacia adelante de `fetch_snapshot_at_or_before`, con la misma regla
    de qué fila es una medición (`_primer_cierre_aceptado`). Lo necesita el Δ de
    N días (`main._snapshot_delta`): cuando no hay un cierre pegado ANTES del
    arranque, la regla del chip del Dashboard (`rendimientoDelRango`) mide desde
    el cierre más cercano, antes o después.
    """
    rows = conn.execute(
        f"""SELECT {_columnas_de_borde(conn)}
              FROM snapshots
             WHERE user_id = ? AND date >= ? AND date < ? AND total_value > 0
             ORDER BY date ASC LIMIT ?""",
        (uid, desde, hasta, _BORDER_SCAN_LIMIT),
    ).fetchall()
    return _primer_cierre_aceptado(conn, uid, rows, accept, orden_desc=False)


def fetch_latest_measured_snapshot(conn, uid: int,
                                   accept: Optional[tuple] = None) -> Optional[Dict[str, Any]]:
    """El último snapshot que puede servir de BORDE DE CIERRE.

    ⚠️ EL ESPEJO QUE FALTABA, Y ES EL HALLAZGO ESTRUCTURAL DE TODO ESTE TRABAJO.
    `fetch_snapshot_at_or_before` protege el borde de APERTURA, y once rondas lo
    fueron enchufando lector por lector con mucho cuidado. NINGUNA miró el borde de
    CIERRE — y la punta también puede ser una fila al costo: el día que el usuario
    importa, la foto que el import fabrica es la más nueva y gana cualquier
    `ORDER BY date DESC LIMIT 1`.

    Cuando eso pasa la resta sale INVERTIDA: en vez del −65% fantasma que todos
    fueron a buscar, publica un +96% fantasma. Mismo defecto, signo opuesto, y por
    eso sobrevivió — nadie va a auditar un número que da bien.

    Medido sobre la copia de producción del 16/08: 180 de 822 usuarios (22%) tienen
    la última fila al costo. De ésos, 178 no tienen NINGUNA medición, así que para
    ellos la respuesta correcta es None — no hay número — y el llamador tiene que
    saber mostrarlo como un vacío explicado y no como un 0.

    Delega en `fetch_snapshot_at_or_before` con una fecha tope que ninguna fila
    alcanza, a propósito: si el criterio de "esta fila es una medición" viviera
    escrito dos veces, sería exactamente el defecto que este trabajo vino a sacar.

    ⚠️ `require_positive=False` — y ésa es la ÚNICA diferencia legítima entre los
    dos bordes. Una cartera vacía no es "no hay medición": es una medición de cero.
    Ver el comentario en `fetch_snapshot_at_or_before` (el caso del uid 330, que
    vendió todo y publicaba la variación de dos días de junio como si fuera la del
    último cierre).
    """
    return fetch_snapshot_at_or_before(conn, uid, "9999-12-31",
                                       mtm_only=(accept is None), accept=accept,
                                       require_positive=False)


# Cuánto de la base del período puede venir de capital contable SIN medir antes
# de que el resultado deje de ser publicable. El error máximo que puede meter la
# cadena es `start_value` entero; si el período está dominado por dinero NUEVO
# (los flujos son hechos registrados, no estimaciones) el riesgo está acotado a
# esta fracción. Con 0 el guard se comería el onboarding: el primer mes de un
# usuario arranca en la cadena y su número es correcto igual.
_UNMEASURED_BASE_TOL = 0.10


def _capital_roto(capital: Optional[float]) -> bool:
    """¿Este capital de la cadena contable es una cadena ROTA y no un arranque?

    UNA cartera no vale menos que cero. Un `capital_inicio` (o el último
    `capital_final`, que es lo mismo un mes después) NEGATIVO no es un punto de
    partida: es la marca de una carga rota — el caso conocido es el broker
    argentino marcado en dólares, cuyos pesos entraron a la cadena como si fueran
    dólares (~12 cuentas en producción). Medir desde ahí publica el agujero:
        arranque −5.000, aporte 1.000, cartera hoy 12.000 → "Mes: +US$ 16.000"
        arranque −10.000, sin flujos, cartera vacía        → "Mes: +US$ 10.000"
    y apoyarse en 0 lo publica como pérdida. Lo único honesto es no medir.

    ES LA ÚNICA DEFINICIÓN de la regla: la preguntan el cruce mercado-contra-
    cadena (`_basis_is_incomparable`), las puntas contables del mes y el año, y
    cada mes de la composición del año. Si cambia el criterio, cambia acá.

    Tolerancia de un dólar: un residuo de redondeo de la cadena (−0,004) es una
    cuenta vacía, no una rota.
    """
    try:
        return capital is not None and float(capital) <= -1.0
    except (TypeError, ValueError):
        return False


_MOTIVO_ARRANQUE_NEGATIVO = (
    "Tu contabilidad tiene un capital negativo como punto de partida, y una cartera "
    "no puede valer menos que cero: es un error de la carga, no un arranque. Medido "
    "desde ahí, ese agujero saldría como ganancia: no se publica."
)


def _basis_is_incomparable(start_is_mtm: bool, start_value: float,
                           deposits: float, withdrawals: float) -> bool:
    """¿La resta `end(mercado) − start` mide el período, o mide la brecha entre
    dos formas de medir?

    Incomparable cuando `start` NO salió de un cierre medido y además pesa lo
    suficiente como para torcer el resultado. En el caso que originó esto,
    start=201.119 contra 131 de aportes: el 99,9% de la base era contabilidad
    sin medir, y la resta publicó −63,37% con cero operaciones cerradas.

    ⚠️ Y SIEMPRE que `start` sea una cadena ROTA (`_capital_roto`). Antes un
    arranque ≤ 0 contaba como "no hay capital previo, no hay mezcla", y para el 0
    es cierto; para el negativo no: hay capital previo, roto, y la resta contra el
    mercado de hoy lo publicaba como ganancia ("Mes: +US$ 16.000").
    """
    if start_is_mtm:
        return False
    if _capital_roto(start_value):
        return True
    if start_value <= 0:
        return False
    base_total = start_value + max(0.0, deposits - withdrawals)
    if base_total <= 0:
        return True
    return (start_value / base_total) > _UNMEASURED_BASE_TOL


def _tramo_sin_foto_de_arranque(basis_incomparable: bool, start_value: float,
                                end_value: float, hasta: str):
    """El tramo de un período cuyo CIERRE es de mercado y cuyo arranque NO tiene
    foto: la cuenta nació adentro del período (arranque 0) o su capital previo es
    chico y `_basis_is_incomparable` lo deja pasar. None si no hay nada que afirmar.

    ⚠️ POR QUÉ EXISTE (cuarta auditoría del 30/10). `medicion` sólo se marcaba
    'mercado' cuando había una foto de apertura que fechar, y una cuenta nacida en
    el año (o el mes) no la tiene: quedaba 'costo' aunque el cierre fuera el valor
    vivo. La pantalla en Pesos le aplicaba la cuenta del costo y le sumaba el
    movimiento del dólar sobre TODO el capital: lo cargado a $6.000.000 que hoy vale
    $7.343.610 salía "−$371.578" donde la verdad es +$1.343.610 (21 de 21 cuentas
    nacidas ese año). Un arranque en cero es una punta perfectamente conocida —no
    hay fecha porque no hay nada que fechar—, y con el cierre a mercado el delta ES
    `fin − inicio − flujos` a mercado.

    `puntas_desde` va None: la pantalla pone el arranque al dólar del día anterior
    al período, que multiplica a un 0 (cuenta nacida adentro: exacto) o a un capital
    previo chico al costo que pasa el guard. En ESE caso el inicio en pesos queda
    corrido por capital × (lo que subió el dólar desde que entró esa plata): la
    tolerancia del guard está medida en dólares y no acota el error en pesos (medido:
    $150.000 que se leen $292.183). Es una aproximación declarada, mejor que 'costo'
    (que sumaba el dólar sobre todo el capital); lo exacto pediría los pesos realmente
    aportados antes del período. Con la cadena rota o la base incomparable no se
    afirma nada: ahí ya no se publica monto.
    """
    if basis_incomparable or _capital_roto(start_value):
        return None
    return (None, hasta, start_value, end_value)


def _capital_al_arrancar_el_mes(conn, uid: int, year: int, month: int) -> float:
    """El capital de la cadena 'global' al ARRANCAR (year, month): al costo y CON
    lo realizado que quedó adentro. Es el mismo `start` que usa el mes cuando no
    tiene un cierre medido — `capital_inicio`, o el último cierre si el mes no
    tiene fila — así día/semana le preguntan a `_basis_is_incomparable` lo mismo.

    ⚠️ CAPITAL, NO LO APORTADO. Contar sólo lo aportado deja afuera la ganancia
    que quedó adentro: una cuenta que aportó 10.000, cobró 20.000 de ganancia y
    retiró 15.000 tiene lo aportado en −5.000 y el capital en 15.000. Con lo
    aportado el guard no se prendía y la semana publicaba "+US$ 23.000" al lado
    de un mes que decía "sin base".
    """
    row = conn.execute(
        """SELECT capital_inicio FROM monthly_entries
            WHERE user_id = ? AND broker = 'global' AND year = ? AND month = ?""",
        (uid, year, month)).fetchone()
    if row is not None and row["capital_inicio"] is not None:
        return float(row["capital_inicio"])
    py, pm = _mes_anterior(year, month)
    cap = capital_vigente(conn, uid, ["global"], py, pm)
    if cap is not None:
        return cap
    if row is not None:
        # El mes tiene fila pero sin capital_inicio, y no hay meses antes: el
        # capital de un mes POSTERIOR ya trae adentro los aportes de éste y los
        # contaría dos veces.
        return 0.0
    # La cadena arranca DESPUÉS de este mes: su capital semilla es plata que la
    # cuenta ya tenía cuando empezó a registrarse, no un aporte de ningún período.
    row = conn.execute(
        """SELECT capital_inicio FROM monthly_entries
            WHERE user_id = ? AND broker = 'global'
              AND (year > ? OR (year = ? AND month > ?))
            ORDER BY year, month LIMIT 1""",
        (uid, year, year, month)).fetchone()
    return float(row["capital_inicio"] or 0) if row else 0.0


def _flujos_de_la_cadena(conn, uid: int, period_start: str, period_end: str,
                         es_actual: bool) -> Dict[str, float]:
    """Aportes y retiros de la cadena 'global' en los meses que toca el período.

    · `dep` / `ret`: todos los meses desde el del arranque hasta el del cierre.
      Sirven para DECIDIR, igual que el mes compara `capital_inicio` contra los
      flujos del mes entero.
    · `dep_seguro` / `ret_seguro`: sólo los meses que caen ENTEROS adentro del
      período. Son los que se pueden PUBLICAR: la cadena es mensual y no sabe qué
      día entró la plata, así que un depósito del 5/9 no puede salir como
      "aportaste en la semana del 28/9". En el período en curso el mes actual
      cuenta como entero si arrancó adentro: lo que tiene, entró hasta hoy.

    ⚠️ NO SALEN DE `snapshots.net_deposited`. El import estampaba ahí los flujos
    acumulados SIN el capital semilla (`persister._backfill_snapshots_from_monthly`)
    y el cron CON él: restarlos publicaba el capital semilla entero como aporte
    ("Aportaste US$ 201.250 en el período" donde fueron 131). El escritor ya
    estampa con la semilla, pero las filas que escribió antes siguen en las bases
    hasta que el backfill las refresque: este guard sigue haciendo falta.
    """
    import calendar
    y0, m0 = int(period_start[:4]), int(period_start[5:7])
    y1, m1 = int(period_end[:4]), int(period_end[5:7])
    rows = conn.execute(
        """SELECT year, month, deposits, withdrawals FROM monthly_entries
            WHERE user_id = ? AND broker = 'global'
              AND (year * 12 + month) BETWEEN ? AND ?""",
        (uid, y0 * 12 + m0, y1 * 12 + m1)).fetchall()
    out = {"dep": 0.0, "ret": 0.0, "dep_seguro": 0.0, "ret_seguro": 0.0}
    for r in rows:
        y, m = int(r["year"]), int(r["month"])
        dep, ret = float(r["deposits"] or 0), float(r["withdrawals"] or 0)
        out["dep"] += dep
        out["ret"] += ret
        primero = f"{y:04d}-{m:02d}-01"
        ultimo = f"{y:04d}-{m:02d}-{calendar.monthrange(y, m)[1]:02d}"
        if primero >= period_start and (es_actual or ultimo <= period_end):
            out["dep_seguro"] += dep
            out["ret_seguro"] += ret
    return out


def _fila_fabricada_por_el_import(conn, uid: int, fila) -> bool:
    """¿Esta fila la fabricó el import (`twr.SINTETICO_COSTO`)?

    Con la clasificación OFICIAL, por serie (`_primer_cierre_aceptado`), y no
    fila por fila: con `clasificar_fila` suelta los módulos decidían distinto
    sobre la misma fila legacy. Pide la última fila sintética en o antes de su
    fecha; si es ella misma, la fabricó el import.
    """
    if not fila or not fila.get("date"):
        return False
    from twr import SINTETICO_COSTO
    dia = str(fila["date"])[:10]
    sint = fetch_snapshot_at_or_before(conn, uid, dia, accept=(SINTETICO_COSTO,),
                                       require_positive=False)
    return bool(sint) and str(sint.get("date"))[:10] == dia


def _misma_cuenta(a, b) -> bool:
    """Dos anclas `(capital, flujos)` que dan la misma cuenta: mismo capital de
    arranque y mismos flujos. Pasa cuando el mes del arranque no tuvo flujos ni
    resultado, o sea cuando lo que hubo antes del lunes no cambia nada."""
    return (abs(a[0] - b[0]) < 1 and abs(a[1]["dep"] - b[1]["dep"]) < 1
            and abs(a[1]["ret"] - b[1]["ret"]) < 1)


def _meses_que_toca(period_start: str, period_end: str, es_actual: bool,
                    hoy_iso: str) -> List[Tuple[int, int]]:
    """Los meses de la cadena que toca un día/semana: el del arranque y, si es
    otro, el del cierre efectivo (en curso: hoy; si no: el fin del período).
    El del cierre va PRIMERO: en curso es el ancla que usa la tarjeta del mes."""
    fin = min(period_end, hoy_iso) if es_actual else period_end
    meses = [(int(period_start[:4]), int(period_start[5:7]))]
    if fin[:7] != period_start[:7]:
        meses.insert(0, (int(fin[:4]), int(fin[5:7])))
    return meses


def _ancla_permite_publicar(capital: float, flujos: Dict[str, float],
                            end_value: float) -> bool:
    """¿Se puede publicar `end_value − capital − flujos` para día/semana sin
    ninguna foto previa? Las MISMAS preguntas que el mes sin borde medido, con
    las mismas funciones (importadas, no copiadas):

    · `_basis_is_incomparable`: el capital sin medir no pesa más que la
      tolerancia frente a la plata nueva.
    · `twr.leg_dudoso`: la resta no es un dato roto.
    · con arranque 0, la cota del mes para `v0 = 0`: tiene que haber flujos, y el
      valor no puede superar `SALTO_MAX_VECES` lo aportado — si lo supera, la
      plata apareció de un lugar que la contabilidad no registra.
    · con arranque NEGATIVO, nunca: es una cadena rota, no un arranque. Lo decide
      `_capital_roto` —la única definición, con su tolerancia de un dólar— a
      través de `_basis_is_incomparable`, igual que para el mes.
    """
    import twr as _twr
    if _basis_is_incomparable(False, capital, flujos["dep"], flujos["ret"]):
        return False
    v0 = capital
    flujo = flujos["dep"] - flujos["ret"]
    if _twr.leg_dudoso(v0, end_value, flujo):
        return False
    if v0 <= 0 and (flujo <= 0 or end_value / flujo > _twr.SALTO_MAX_VECES):
        return False
    return True


def _cuenta_nueva_con_cierre_del_cron(conn, uid: int, period_start: str, snap_end,
                                      end_value: float, end_netdep: float) -> bool:
    """¿Se puede publicar un período PASADO sin ninguna foto previa? Sólo cuando
    las dos puntas son exactas:

    · el arranque: la cuenta no tiene historia antes del mes del arranque y lo
      empieza en 0 (capital y semilla en 0), así que lo aportado al arrancar es
      0 de verdad;
    · el cierre: lo midió el cron, y su estampa de lo aportado es la canónica,
      con resolución diaria (la del import es al costo —y las viejas, sin
      semilla—; la del navegador, a media rueda). La cascada de borrado
      (`main._cascade_after_movement_delete`) ya no re-estampa el mes: le saca a
      cada foto sólo lo que el borrado cambió, y sólo a las que lo tenían
      (`main._cambio_de_aportado`), así que conserva el día — con los límites
      que lista ahí (lo cargado a mano no guarda cuándo se cargó). El botón del
      admin, la reparación y la migración de dólar siguen re-anclando: corridos
      con un flujo que la última foto del mes no vio, ese mes queda plano.

    Y las mismas cotas que el mes para un arranque en 0 (`_ancla_permite_publicar`).
    Es la primera semana de cada usuario nuevo: tapándola, el que se registró el
    29/9 con plata nueva veía "+US$ 150" mientras la semana corría y "sin base"
    desde el lunes siguiente.
    """
    if not snap_end or not snap_end.get("date"):
        return False
    y, m = int(period_start[:4]), int(period_start[5:7])
    previa = conn.execute(
        """SELECT 1 FROM monthly_entries
            WHERE user_id = ? AND broker = 'global'
              AND (year < ? OR (year = ? AND month < ?)) LIMIT 1""",
        (uid, y, y, m)).fetchone()
    # Una primera fila con capital NEGATIVO es una cadena rota (`_capital_roto`), no
    # una cuenta que arranca en 0 (y su semilla negativa entra en la estampa del cron).
    _cap = _capital_al_arrancar_el_mes(conn, uid, y, m)
    if previa is not None or _capital_roto(_cap) or _cap >= 1:
        return False
    from twr import MEDICION
    dia = str(snap_end["date"])[:10]
    medida = fetch_snapshot_at_or_before(conn, uid, dia, accept=(MEDICION,),
                                         require_positive=False)
    if not medida or str(medida.get("date"))[:10] != dia:
        return False
    return _ancla_permite_publicar(
        0.0, {"dep": max(0.0, end_netdep), "ret": max(0.0, -end_netdep)}, end_value)


def _border_is_fresh(snap_date: Optional[str], period_start: str,
                     max_lag_days: int = _BORDER_MAX_LAG_DAYS) -> bool:
    """¿El cierre está lo bastante pegado al arranque del período para servirle
    de borde? Un cierre de hace 3 semanas mete 3 semanas de mercado ajeno."""
    if not snap_date:
        return False
    try:
        lag = (datetime.strptime(period_start[:10], "%Y-%m-%d")
               - datetime.strptime(snap_date[:10], "%Y-%m-%d")).days
    except (ValueError, TypeError):
        return False
    return 0 <= lag <= max_lag_days


def _ventana_cubre(medido_desde: Optional[str], medido_hasta: Optional[str],
                   period_start: str, period_end: str, es_actual: bool,
                   tol_dias: int = _BORDER_MAX_LAG_DAYS) -> bool:
    """¿La ventana efectivamente medida cubre el período que se va a publicar?

    Un % calculado sobre julio-a-hoy no puede presentarse como "el año": va al lado
    de un monto que sí es del año entero y el lector no tiene forma de saber que
    describen ventanas distintas.

    Para el período EN CURSO el cierre esperado es HOY, no el 31/12 — exigir el
    fin del año calendario apagaría el número para todo el mundo, todo el año.
    """
    if not medido_desde or not medido_hasta:
        return False
    # El motor cierra con "hoy" la ventana que termina en el valor vivo (en
    # ESTIMADO, `ventana_hasta`). Sin esto, "hoy" no parseaba y el año en curso
    # del estimado no se daba nunca por cubierto.
    if medido_hasta == "hoy":
        medido_hasta = _hoy_iso()
    try:
        _fmt = "%Y-%m-%d"
        d0 = datetime.strptime(str(medido_desde)[:10], _fmt)
        d1 = datetime.strptime(str(medido_hasta)[:10], _fmt)
        p0 = datetime.strptime(period_start[:10], _fmt)
        p1 = datetime.strptime(period_end[:10], _fmt)
    except (ValueError, TypeError):
        return False
    if es_actual:
        hoy = datetime.strptime(_hoy_iso(), _fmt)
        if hoy < p1:
            p1 = hoy
    # El arranque medido no puede empezar DESPUÉS del período (más allá de la
    # tolerancia), y el cierre medido no puede terminar ANTES.
    return ((d0 - p0).days <= tol_dias) and ((p1 - d1).days <= tol_dias)


def _fin_de_mes_iso(y: int, m: int) -> str:
    import calendar as _cal
    return f"{y:04d}-{m:02d}-{_cal.monthrange(y, m)[1]:02d}"


def _hoy_iso() -> str:
    """Hoy en Argentina — el mismo que sella los snapshots que este módulo lee."""
    from fechas import hoy_art
    return hoy_art()


def _dia_anterior(iso: str):
    """El día anterior a una fecha ISO. None si la fecha no parsea."""
    try:
        return (datetime.strptime(iso[:10], "%Y-%m-%d") - timedelta(days=1)).date().isoformat()
    except (ValueError, TypeError):
        return None


def snapshot_borde_apertura(conn, uid: int, period_start: str,
                            max_lag_days: int = _BORDER_MAX_LAG_DAYS
                            ) -> Optional[Dict[str, Any]]:
    """El cierre a mercado con el que ABRE un período. `None` si no hay uno servible.

    ⚠️ EL BORDE ES EL CIERRE DEL DÍA ANTERIOR, NUNCA LA FOTO DEL PROPIO DÍA 1.

    La foto del día 1 ya tiene adentro el depósito de ese día, mientras los flujos
    del período se restan enteros: el aporte se descuenta DOS VECES. Medido en un
    mes plano con un depósito de US$ 10.000 el 1 de mayo: publicaba −US$ 10.000 /
    −8,7 % donde lo real era 0. En el KPI anual de Métricas, sobre una cartera que
    ganó US$ 1.000, publicaba −US$ 4.000 / −22,86 % — con el signo invertido.

    Y tiene que estar PEGADO al arranque: un cierre de hace tres semanas mete tres
    semanas de mercado ajeno adentro del período.

    POR QUÉ ES UNA FUNCIÓN Y NO CUATRO COPIAS. Este cálculo estaba escrito cuatro
    veces —el mes en curso, el año en curso, la composición mensual y el KPI YTD de
    Métricas— y el arreglo del día-anterior había llegado a tres. El cuarto
    (`main._ytd_delta`) siguió restando dos veces el aporte del 1 de enero durante
    todo ese tiempo, tapado por otro bug: mientras el cron fechaba en UTC, la fila
    etiquetada `2026-01-01` era en realidad el cierre del 31/12 y el borde caía bien
    por accidente. Al arreglar el cron (F3) el error habría salido a la luz.

    Es exactamente el patrón que la auditoría midió como causa raíz dominante: un
    fix correcto aplicado a N−1 call sites. Ahora hay uno solo.
    """
    prev = _dia_anterior(period_start)
    if not prev:
        return None
    snap = fetch_snapshot_at_or_before(conn, uid, prev, mtm_only=True)
    if not snap or not (float(snap.get("total_value") or 0) > 0):
        return None
    if not _border_is_fresh(snap.get("date"), period_start, max_lag_days):
        return None
    return snap


def bordes_mercado_periodo(conn, uid: int, period_start: str, period_end: str,
                           broker_filter: str, *, con_fechas: bool = False):
    """Las dos puntas de un período CERRADO, medidas a mercado. None si no se puede.

    Por qué hace falta: para un mes cerrado, `start` y `end` salen de la MISMA fila
    de `monthly_entries` (builder.py:386-387), y `_repair_monthly_chain`
    (main.py:9316-9318) garantiza para todo mes cerrado
        capital_final = capital_inicio + deposits − withdrawals + pnl_realized
    con lo cual `end − start − flows` es, algebraicamente, `pnl_realized` y nada
    más. El número no sabe nada del mercado: una cuenta que vendió con ganancia y
    después se derrumbó a mercado igual publica un año positivo.

    Se exige que las DOS puntas sean base de mercado. Una sola no sirve: mezclar
    bases es exactamente lo que fabrica el fantasma. Y sólo aplica a 'global':
    los snapshots son por usuario, no por broker, así que con un filtro de broker
    activo esta pregunta no se puede responder y se sigue con la contabilidad.
    """
    if broker_filter != "global":
        return None
    # BORDE_PERIODO, no BASE_MERCADO: cerrar un período contra el valor de hoy es
    # la pregunta exigente. Una foto intradía sirve para sostener una serie, no
    # para ser la punta de una resta contra un live.
    from twr import BORDE_PERIODO as acepta

    # ⚠️ EL BORDE DE APERTURA VA ESTRICTAMENTE ANTES DEL PERÍODO.
    #
    # Con `<= period_start` y el cron sano, el borde elegido era la foto del
    # PROPIO día 1 — que ya tiene adentro el depósito de ese día. Y como
    # `deposits` seguía saliendo del MES CALENDARIO COMPLETO de monthly_entries,
    # el aporte se restaba dos veces. Medido en un mes plano con un depósito de
    # US$10.000 el 1 de mayo y cron diario completo:
    #     start 110.000 · end 110.000 · dep 10.000 → delta −US$10.000 / −8,7%
    # cuando lo real era 0. No hacía falta haber importado nada: le pegaba a todo
    # el padrón sano. El borde correcto es el CIERRE DEL PERÍODO ANTERIOR.
    _prev = _dia_anterior(period_start)
    if _prev is None:
        return None
    ini = fetch_snapshot_at_or_before(conn, uid, _prev, accept=acepta)
    if not ini or not (float(ini.get("total_value") or 0) > 0):
        return None
    # ⚠️ UN SOLO DÍA DE TOLERANCIA, no cinco.
    # Con 5, si al cron le faltaba UN día el borde retrocedía a antes de un
    # depósito que igual se cuenta entero como flujo del período. Medido: abril
    # plano en 100.000, depósito de 10.000 el 30/4, mayo plano en 110.000 con CERO
    # aportes → con el cron muriendo el 30/4 daba 0,00%, y muriendo el 29/4 daba
    # +10,00% inventado. El único parámetro que cambiaba era qué día se cortó el
    # cron, y los huecos del cron son el caso ESPERADO en Railway
    # (memoria del repo: `project_cron_infra`). Un mes cerrado no se autocura.
    # Sin borde se cae a la cadena contable, que en ese mismo caso da 0,00: caer a
    # contable es mejor que inventar.
    if not _border_is_fresh(ini.get("date"), period_start, 1):
        return None
    if str(ini.get("date"))[:10] >= period_start:
        return None                     # defensa: nunca dentro del período

    fin = fetch_snapshot_at_or_before(conn, uid, period_end, accept=acepta)
    if not fin or not (float(fin.get("total_value") or 0) > 0):
        return None
    # El cierre tiene que caer DENTRO del período y cerca del final: un cierre de
    # mitad de mes deja fuera media rueda de mercado.
    if not (period_start <= str(fin.get("date"))[:10] <= period_end):
        return None
    # Idem del lado del cierre, y por el mismo motivo: un cierre 5 días temprano
    # deja fuera el movimiento de mercado de esos días pero cuenta igual los
    # aportes del mes entero. Es la misma asimetría, con el signo dado vuelta.
    if not _border_is_fresh(fin.get("date"), period_end, 1):
        return None
    if str(fin.get("date"))[:10] <= str(ini.get("date"))[:10]:
        return None                     # sin dos bordes distintos no hay tramo
    # ⚠️ UNA PUNTA RECONSTRUIDA Y LA OTRA DEL CRON: LA COSTURA TIENE QUE CERRAR.
    # Las dos son base de mercado, pero valúan cosas distintas (ver "LA COSTURA" en
    # twr.py): la resta podía ser la brecha entre la contabilidad y las posiciones,
    # no el mes. Medido en la copia: uid 635, agosto +141,95 % con la cartera
    # quieta. La pregunta NO se repite acá: se le hace al motor, que ya decidió si
    # el leg de la costura cierra (`twr.costura_no_cierra`, en `serie_medible`), y
    # si lo cortó adentro de este tramo no hay borde de mercado.
    _ini_d, _fin_d = str(ini.get("date"))[:10], str(fin.get("date"))[:10]
    if (((ini.get("source") or "") == "mtm_backfill")
            != ((fin.get("source") or "") == "mtm_backfill")):
        import twr as _twr_c
        _s = _twr_c.serie_medible(conn, uid, None, _fin_d)
        if any(c.get("cadena") == "costura" and _ini_d <= str(c.get("desde")) <= _fin_d
               for c in (_s.get("cortes_dudosos") or [])):
            return None

    # Los flujos tienen que ser los de la VENTANA ENTRE LOS DOS BORDES, no los del
    # mes calendario: si el cierre quedó rezagado (cron caído los últimos días),
    # los aportes posteriores al borde no ocurrieron dentro de lo medido. El
    # `net_deposited` estampado en cada foto es la fuente con granularidad diaria;
    # es el mismo criterio que ya usa la rama del mes en curso (builder.py:492-498).
    # ⚠️ ACÁ NO SE CALCULA NINGÚN FLUJO, Y ESO ES EL ARREGLO.
    #
    # Antes se restaban las dos estampas de `net_deposited`. Esa columna no es un
    # hecho del día: es una MEDICIÓN que el escritor hizo sobre `monthly_entries`
    # EN EL MOMENTO de escribir la fila. Un import reescribe `monthly_entries`
    # hacia atrás y NO re-estampa las fotos viejas, así que la resta medía cuánto
    # cambió la contabilidad entre dos momentos, no el flujo del período. Medido:
    # julio plano, cero aportes, un import el 16/7 → "−US$50.000 / −37,04%", y un
    # mes cerrado no se autocura nunca.
    #
    # El flujo correcto ya lo tiene el caller: los `deposits`/`withdrawals` del
    # propio período. Y son EXACTAMENTE la ventana, porque el borde de apertura es
    # el cierre del período ANTERIOR — de eso se encarga `_dia_anterior` arriba.
    # Alinear las puntas hace innecesario calcular el flujo, que es mejor que
    # calcularlo bien.
    # `con_fechas` devuelve además QUÉ DÍA es cada punta. Lo necesita el modo
    # pesos: cada punta va al TC de SU fecha, y sin la fecha no hay TC. Por
    # defecto sigue devolviendo el par de siempre, así que los llamadores viejos
    # y sus tests no cambian.
    if con_fechas:
        return (float(ini["total_value"]), float(fin["total_value"]),
                str(ini["date"])[:10], str(fin["date"])[:10])
    return float(ini["total_value"]), float(fin["total_value"])


# Una fecha ISO de verdad — el mismo formato que usa toda la cadena. Se valida
# porque `twr.serie_fx` ARRASTRA el último cierre conocido para cualquier string
# que le pidas: con una fecha inventada devuelve un TC igual en las dos puntas, la
# conversión queda en identidad y el número de dólares sale con etiqueta de pesos.
def _es_fecha_iso(x) -> bool:
    """¿Es una fecha ISO usable? LA MISMA definición que usa el motor.

    Se le pregunta a `twr.clave_mes` en vez de tener acá una segunda copia del
    regex: dos definiciones de la misma regla son dos que un día se separan, que
    es la causa raíz que esta tanda viene cerrando. Y `clave_mes` además valida el
    MES (rechaza `2025-13-01`), que un regex de forma no mira.
    """
    import twr as _twr_iso
    return _twr_iso.clave_mes(str(x)[:10]) is not None


def _pct_comp_en_pesos(conn, pct, ventana):
    """La COMPOSICIÓN anual, que sale en dólares, re-expresada en pesos.

    Hermana de `_pct_en_pesos` y con la misma razón de ser, para la otra fuente
    del % del año. Aquélla convierte un tramo del que se tienen los valores
    crudos (y por eso rehace el Dietz en pesos, que es la vía exacta); ésta
    convierte un porcentaje ya compuesto, porque acá eso es todo lo que hay.

    ⚠️ Y COMPONER AL FINAL ES EXACTO, no una aproximación. Convertir cada mes con
    su propia devaluación y multiplicar da el mismo número: las puntas intermedias
    se cancelan de a pares, `Π (1+rₘ)·(fxₘ₁/fxₘ₀) = Π(1+rₘ) · fx_fin/fx_inicio`.
    Por eso alcanza con las dos puntas de la ventana.

    `ventana` es `(desde, hasta)` — el tramo que la composición REALMENTE cubre,
    no el año calendario. Es la misma que recibe el benchmark del año, y tiene que
    serlo: si el rendimiento se convirtiera con el TC de un tramo y el índice con
    el de otro, la devaluación no se cancelaría entre los dos y la resta volvería
    a mezclar unidades — el defecto, con un disfraz más difícil de ver.

    Devuelve None si falta cualquiera de las dos puntas del TC. El caller no pisa
    nada entonces, y se queda con el número que ya estaba medido en pesos.

    ⚠️ LA VENTANA SE VALIDA, Y NO ES CEREMONIA. `serie_fx` ARRASTRA el último
    cierre conocido para cualquier fecha que le pidas, así que con una ventana
    rota las dos puntas devuelven EL MISMO TC, el cociente da 1 y la conversión
    queda en identidad — o sea que esta función publicaría el número de DÓLARES
    con etiqueta de pesos, que es exactamente el defecto que viene a cerrar, por
    un camino nuevo. Medido antes de poner los guards, con `pct = 26,82`:

        ventana invertida  ("2025-12-31", "2025-06-30")  →  26,82   ❌
        fechas basura      ("x", "y")                     →  26,82   ❌
        un solo día        ("2025-12-31", "2025-12-31")   →  26,82   ❌
        no es un par       "abc" / 5                      →  EXCEPCIÓN ❌

    Es el mismo guard que `benchmark_entre_fechas` ya tenía escrito para su propia
    ventana ("una ventana al revés no es una ventana"): lo omití al escribir la
    hermana, que es la forma exacta de C1 — el fix correcto en un lugar de dos.
    """
    try:
        d0, d1 = ventana
    except (TypeError, ValueError):
        return None
    if pct is None or not d0 or not d1:
        return None
    # Fechas ISO de verdad, y en orden. La definición es la del motor
    # (`twr.clave_mes`); sin esto `("x","y")` pasaba el `not d0` y llegaba al
    # arrastre de `serie_fx`.
    for _d in (d0, d1):
        if not _es_fecha_iso(_d):
            return None
    if str(d0)[:10] >= str(d1)[:10]:
        return None
    try:
        import twr as _twr_cp
        _fx, _ = _twr_cp.serie_fx(conn, d0, d1)
        r = _twr_cp.retorno_en_pesos_pct(pct, _fx(d0), _fx(d1))
        return round(r, 2) if r is not None else None
    except Exception:
        log.exception("composicion anual en pesos %s..%s", d0, d1)
        return None


def _pct_en_pesos(conn, d0: str, d1: str, v0: float, v1: float,
                  deposits: float, withdrawals: float):
    """El % del tramo en pesos. La cuenta de las patas vive en `_patas_en_pesos`
    (y el MONTO en pesos del mismo tramo en `_delta_en_pesos`): % y monto salen de
    las mismas patas, así que no pueden contradecirse."""
    patas = _patas_en_pesos(conn, d0, d1, v0, v1, deposits, withdrawals)
    if patas is None:
        return None
    sv, ev, flujo = patas
    try:
        pct = _modified_dietz_pct(sv, ev, flujo)
        return round(pct, 2) if pct is not None else None
    except Exception:
        log.exception("_pct_en_pesos %s..%s", d0, d1)
        return None


def _delta_en_pesos(conn, d0: str, d1: str, v0: float, v1: float,
                    deposits: float, withdrawals: float):
    """El RESULTADO del tramo en pesos: `fin − inicio − flujo`, cada punta al dólar
    de SU fecha y el flujo al dólar medio del tramo. None si no se puede afirmar.

    ⚠️ ES EL MONTO DEL % DE `_pct_en_pesos`, de las mismas patas. Hasta acá la
    pantalla armaba este monto adivinando de qué tipo era el `delta_usd` que
    recibía (resta de puntas a mercado, realizado de la cadena al costo, delta del
    motor mensual de OTRA ventana) y adivinaba mal en cada tipo distinto: la
    auditoría del 30/10 lo midió en períodos al costo (+105 % de más en el año) y
    en los meses del motor (signo contrario al %). Ahora el servidor, que sabe
    qué puntas usó y de qué fechas son, lo calcula una sola vez.

    Sólo tiene sentido con puntas A MERCADO. En la cadena al costo la resta
    `fin − inicio` es costo en dólares a cada dólar de depósito, y multiplicarla
    por el dólar de las fechas fabrica una ganancia que no existió: ahí no se
    llama (queda None) y la pantalla muestra el realizado exacto.
    """
    patas = _patas_en_pesos(conn, d0, d1, v0, v1, deposits, withdrawals)
    if patas is None:
        return None
    sv, ev, flujo = patas
    try:
        return round(float(ev) - float(sv) - float(flujo), 2)
    except Exception:
        log.exception("_delta_en_pesos %s..%s", d0, d1)
        return None


def _patas_en_pesos(conn, d0: str, d1: str, v0: float, v1: float,
                    deposits: float, withdrawals: float):
    """(inicio, fin, flujo neto) del tramo, en pesos. None si no se puede.

    El MISMO tramo medido a mercado, pero contestando la pregunta en pesos.

    ⚠️ POR QUÉ HACE FALTA. `bordes_mercado_periodo` devuelve dólares. Sin esto,
    con el selector global en Pesos el calendario mezclaba las dos monedas en la
    misma grilla y las componía como si fueran la misma unidad: los meses que mide
    esa rama seguían en dólares y sólo el que pasa por el motor canónico salía en
    pesos. Visto en pantalla: ENE–JUN idénticos a los de USD, AGO +1,34 % → +2,84 %,
    y el total del año sumando ambos.

    Convierte SÓLO EL PORCENTAJE. Los montos publicados siguen en dólares a
    propósito: Reportes los pasa por `useMoneyFormat`, que ya hace USD→ARS en el
    frontend — convertirlos acá los convertiría dos veces. Es la misma división de
    tareas que ya usa la rama del motor entre `month_twr_pct` y `month_twr_usd`.

    La cuenta la hace `_leg_en_moneda`, la MISMA función del motor: cada punta al
    TC de su fecha, el flujo al TC medio geométrico del tramo. Reimplementar esas
    dos líneas acá es exactamente cómo se desincronizan dos motores.
    """
    # ⚠️ LA VENTANA SE VALIDA, IGUAL QUE EN LA HERMANA `_pct_comp_en_pesos` (F6).
    #
    # `serie_fx` ARRASTRA el último cierre conocido para cualquier fecha, así que
    # con una ventana rota las dos puntas dan EL MISMO TC, la conversión queda en
    # identidad y esta función devuelve el número de DÓLARES con etiqueta de pesos.
    # MEDIDO sobre un tramo de +10 % en dólares con el TC duplicándose:
    #     ventana buena  ("2025-06-30","2025-12-31")  -> 120,0   ✅
    #     invertida / un solo día / basura / no ISO    ->  10,0   ❌ el de dólares
    #     una punta en None                            ->  10,0   ❌
    #
    # HOY NO ES ALCANZABLE y por eso no es un bug vivo: los tres call sites arman
    # las fechas bien —`bordes_mercado_periodo` garantiza `fin > ini` con dos
    # guards propios, y el tercero protege con `if _d0c`—. Va igual, porque el
    # cuarto call site que alguien agregue no va a traer esos guards puestos: es
    # exactamente así como nació el defecto en la hermana, escrita el mismo día.
    if not _es_fecha_iso(d0) or not _es_fecha_iso(d1):
        return None
    if str(d0)[:10] >= str(d1)[:10]:
        return None
    try:
        import twr as _twr_fx
        _fxfn, _ = _twr_fx.serie_fx(conn, d0, d1)
        # `fx_usable` es LA definición de "¿esto es un tipo de cambio?", una sola
        # para los cuatro lugares que lo preguntaban (tres lo hacían mal). Sin
        # esto, `_leg_en_moneda` producía un flujo COMPLEJO y el período se perdía
        # por una excepción en vez de por una decisión.
        f0, f1 = _twr_fx.fx_usable(_fxfn(d0)), _twr_fx.fx_usable(_fxfn(d1))
        if f0 is None or f1 is None:
            return None
        p0 = {"fx": f0, "net_deposited": 0.0}
        sv, ev, dep = _twr_fx._leg_en_moneda(
            p0, {"fx": f1, "net_deposited": float(deposits or 0)}, v0, v1)
        _, _, wd = _twr_fx._leg_en_moneda(
            p0, {"fx": f1, "net_deposited": float(withdrawals or 0)}, v0, v1)
        return sv, ev, dep - wd
    except Exception:
        log.exception("_patas_en_pesos %s..%s", d0, d1)
        return None


def fetch_monthly_entry(conn, uid: int, year: int, month: int,
                       broker_filter: str = "global") -> Optional[Dict[str, Any]]:
    """La fila mensual del período — con el PAR colapsado en una sola.

    ⚠️ LOS FLUJOS SE SUMAN; LOS STOCKS NO. `deposits`, `withdrawals`,
    `pnl_realized` y `pnl_unrealized` son flujos DEL MES: sumar las filas que
    existen es exactamente lo que corresponde. Pero `capital_inicio` y
    `capital_final` son STOCKS, y una pata sin fila este mes no tiene capital
    cero: tiene el que traía. Por eso salen de `capital_vigente()`, que arrastra
    el último cierre conocido de cada pata — ver el docstring de esa función
    para el porqué largo (`monthly_entries` es rala por broker y sumar dos
    cadenas de cobertura distinta rompe `ci(m+1) = cf(m)`).

    ⚠️ EL `COUNT(*)` NO ES DECORACIÓN. Un SELECT con agregados y sin GROUP BY
    devuelve SIEMPRE una fila —todo NULL— aunque no matchee nada, en SQLite y
    en Postgres. Y ese `None` es carga útil: es el que dispara el fallback
    AUDIT C-3 de más abajo (`if not me:` hereda el capital_final del mes
    anterior) y el `_hay_algo` del mes en curso. Sin el COUNT, un mes sin fila
    devolvería un dict de ceros —TRUTHY—, el mes en curso arrancaría en
    start_value=0 y publicaría la cartera ENTERA como "P&L del mes" sobre un
    capital inicial de US$0. Es exactamente el bug que C-3 vino a cerrar, y
    `test_empty_user_returns_n_months_with_no_relevant` lo pinnea.
    """
    _bs = brokers_del_filtro(conn, uid, broker_filter)
    row = conn.execute(
        f"""SELECT COUNT(*)                           AS n,
                   COALESCE(SUM(capital_inicio), 0)   AS capital_inicio,
                   COALESCE(SUM(capital_final), 0)    AS capital_final,
                   COALESCE(SUM(deposits), 0)         AS deposits,
                   COALESCE(SUM(withdrawals), 0)      AS withdrawals,
                   COALESCE(SUM(pnl_realized), 0)     AS pnl_realized,
                   COALESCE(SUM(pnl_unrealized), 0)   AS pnl_unrealized
              FROM monthly_entries
             WHERE user_id = ?{_in_clause(_bs)} AND year = ? AND month = ?""",
        (uid, *_bs, year, month),
    ).fetchone()
    if not (row and row["n"]):
        return None
    out = dict(row)
    # Los stocks se recomponen arrastrando el último cierre de CADA pata. El
    # `n` de arriba sigue gobernando si el mes existe o no (C-3 intacto): esto
    # sólo corrige el VALOR cuando el mes existe pero le falta alguna pata.
    if len(_bs) > 1:
        cierre = capital_vigente(conn, uid, _bs, year, month)
        py, pm = _mes_anterior(year, month)
        inicio = capital_vigente(conn, uid, _bs, py, pm)
        if cierre is not None:
            out["capital_final"] = cierre
        # `inicio` None = ninguna pata tenía cierre previo → el mes es el primero
        # del par y capital_inicio 0 es correcto; se deja el SUM.
        if inicio is not None:
            out["capital_inicio"] = inicio
    return out


def fetch_cum_deposits_until(conn, uid: int, end_date: str,
                            broker_filter: str = "global") -> float:
    """Σ(deposits − withdrawals) en monthly_entries hasta `end_date` (incl).

    Sirve como denominador para la métrica alternativa "% sobre aportado".

    Fase 3 (2026-05-30): delega en la SSoT `compute_net_deposited_db`.
    Mantenemos `include_baseline=False` para preservar la semántica
    histórica del endpoint /reportes (que nunca incluyó capital_inicio).

    El PAR se suma DESDE ACÁ, una llamada por broker, en vez de pasarle una
    lista a la SSoT. Con `include_baseline=False` la función es una SUMA pura
    (`SUM(deposits) − SUM(withdrawals)`), así que suma-de-sumas ES exactamente
    la query con `IN`. Con el baseline PRENDIDO no habría respuesta correcta:
    su `ORDER BY year, month LIMIT 1` elegiría una fila arbitraria del par, y
    sumar per-broker daría DOS baselines. Como ningún caller no-global pide
    baseline, se esquiva en vez de ampliarle la firma a un helper que hoy es
    simple, correcto y tiene 8 callers más que sí lo usan.
    """
    from snapshots_job import compute_net_deposited_db
    return sum(
        compute_net_deposited_db(
            conn, uid,
            as_of_date=end_date,
            broker_filter=b,
            include_baseline=False,
        )
        for b in brokers_del_filtro(conn, uid, broker_filter)
    )


# ─── Benchmarks ──────────────────────────────────────────────────────────────

# Cuántos días de tolerancia tiene el arranque de una ventana para considerarse
# "pegado" a un borde de mes. Ver `_ancla_mensual`.
_BENCH_BORDE_MES_DIAS = 3


def _ancla_mensual(desde: str) -> Optional[str]:
    """La fecha con la que anclar un benchmark MENSUAL para una ventana que
    arranca en `desde` — o None si esta ventana no se puede medir con datos
    mensuales sin meter sesgo.

    Un benchmark mensual sólo sabe de meses enteros. Si la ventana del usuario
    arranca el 20 de marzo, cualquier anclaje inventa medio marzo: contarlo entero
    sobreestima al benchmark (y le come mérito al usuario), saltearlo lo subestima
    (y se lo regala). Las dos direcciones son sesgo y ninguna es declarable, así
    que ahí no se publica.

    Cuando el arranque SÍ cae en un borde de mes el anclaje es exacto:
      · día 1-3           → el cierre del mes ANTERIOR (la ventana cubre el mes entero).
      · último día del mes → ese mismo mes, ya cerrado (la ventana arranca después).
    """
    try:
        d = datetime.strptime(str(desde)[:10], "%Y-%m-%d").date()
    except (ValueError, TypeError):
        return None
    import calendar as _cal
    ultimo = _cal.monthrange(d.year, d.month)[1]
    if d.day <= _BENCH_BORDE_MES_DIAS:
        return _dia_anterior(d.isoformat())
    if d.day == ultimo:
        return d.isoformat()
    return None


def _moneda_efectiva(moneda, fx):
    """En qué moneda se mide la CARTERA contra la que se va a comparar el índice.

    Existe para conciliar dos contratos que se cruzaron (F6). El del año, escrito
    primero, infería el modo pesos de que hubiera TC (`if fx is not None`). El
    nuevo lo declara. Los dos son razonables y conviven acá, con una diferencia
    que importa:

      · `moneda` DECLARADA manda siempre. Y es lo que pasa el call site de
        producción, en los dos períodos. Ahí "pesos sin TC" ya no puede
        confundirse con "no hace falta TC": el primitivo corta y no se publica.
      · sin declarar, se conserva el contrato viejo (`fx` ⟹ pesos) para no
        romperle la llamada a nadie que ya la hacía así.
    """
    if moneda is not None:
        return str(moneda)
    import twr as _twr_me
    return _twr_me.MONEDA_ARS if fx is not None else _twr_me.MONEDA_USD


def benchmark_entre_fechas(bench: Dict[str, Any], desde: str, hasta: str,
                           key: str, fx=None, moneda=None) -> Optional[float]:
    """El % que hizo el benchmark ENTRE DOS FECHAS — las del usuario, no las del
    almanaque.

    ⚠️ POR QUÉ NO ALCANZA EL AÑO CALENDARIO. El TWR de un año cubre la ventana que
    el motor PUDO medir, que rara vez va del 1 de enero al 31 de diciembre: puede
    ser "del 3 de marzo al 11 de septiembre". Comparar ese tramo contra el S&P de
    enero a diciembre no es una comparación, y en un año donde el índice hizo casi
    todo su recorrido fuera de la ventana da vuelta el veredicto — que es el único
    output que el usuario lee de acá ("¿le gané o no?").

    El anclaje sale de `performance.benchmark_recortado`, EL MISMO que dibuja la
    línea del índice en Métricas: serie diaria cuando la hay (cierre de ese día o
    del último hábil anterior), mensual como respaldo. No es una copia — si el
    criterio de anclaje cambia, cambia en los dos lados a la vez.

    `fx` (opcional) pasa un índice de precio a pesos: una función fecha → TC. Un
    índice en dólares comparado contra una cartera medida en pesos le esconde la
    devaluación, que es justamente lo que separa las dos monedas.

    ⚠️ `moneda` NO ES REDUNDANTE CON `fx`, y por eso son dos parámetros (F6).
    Antes la conversión se decidía con `if fx is not None`, o sea que el modo
    pesos se INFERÍA de que el TC estuviera disponible. Con eso, un `serie_fx`
    que falla —su caller lo envuelve en try/except y deja `fx` en None— no
    producía un 'no sé': producía el índice en DÓLARES publicado contra una
    cartera en pesos, que es exactamente el bug. Declarando la moneda aparte, la
    falta de TC se distingue de la falta de necesidad de TC, y el primitivo
    corta. Sin `moneda` se asume dólares (el default histórico).
    """
    if not bench or not desde or not hasta:
        return None
    # Una ventana al revés no es una ventana. Sin este corte devolvía el retorno
    # del tramo NEGADO (−9,09 % donde el índice hizo +10 %): un veredicto dado
    # vuelta, que es peor que no publicar. Ninguna de las tres fuentes de ventana
    # debería producirlo, y justamente por eso nadie lo miraría.
    if str(desde)[:10] > str(hasta)[:10]:
        return None
    import performance as _perf

    def _medir(serie, d0):
        puntos = _perf.benchmark_recortado(serie, [d0, hasta], key)
        if len(puntos) < 2:
            return None
        i0, i1 = puntos[0].get("index"), puntos[-1].get("index")
        # ⚠️ EL PRIMER PUNTO TIENE QUE SER EL ANCLA, Y VALER 1,0.
        # `benchmark_recortado` fija la base en la primera fecha CON cierre: si la
        # historia del índice arranca después que la ventana, el primer punto viene
        # en None y la base se corre al segundo — o sea publicaría "0,0 %" donde la
        # respuesta verdadera es "no sé".
        if i0 is None or i1 is None or abs(float(i0) - 1.0) > 1e-9:
            return None
        _pct = (float(i1) - 1.0) * 100
        # ⚠️ LA CONVERSIÓN A PESOS ESTABA ESCRITA ACÁ Y AHORA SE PIDE (F6).
        #
        # Era `(i1 × f1 / f0 − 1) × 100` con su propia consulta a `BENCH_EN_ARS` y
        # su propia política de faltantes. Es ALGEBRAICAMENTE LA MISMA que
        # `performance.retorno_bench_en_moneda` —con `pct = (i1−1)×100`,
        # `(1+pct/100)·(f1/f0) − 1` se reduce a `i1·f1/f0 − 1`— así que los números
        # publicados no se mueven. Lo que cambia es que deja de haber dos copias:
        # la rama del MES necesitaba exactamente esta conversión y, por estar
        # escrita adentro de la del año, no la tenía. Dos copias de una regla es
        # cómo nació ese bug, y unificarlas es lo que lo cierra.
        return _perf.retorno_bench_en_moneda(
            _pct, key, moneda=_moneda_efectiva(moneda, fx),
            fx0=(fx(d0) if fx is not None else None),
            fx1=(fx(hasta) if fx is not None else None))

    # ⚠️ LA DIARIA PRIMERO, PERO NO LA DIARIA SOLA.
    #
    # La diaria mide la ventana exacta, así que va primero. Pero se baja con
    # `period="5y"` (`_fetch_sp500_daily`) mientras la mensual va con "max" y llega
    # a 1988: para todo año de más de cinco años de antigüedad la diaria NO TIENE el
    # ancla, y quedarse ahí devolvía None con el dato mensual disponible al lado.
    # Medido contra el fixture con yfinance real: 2021 y 2020 se quedaban sin
    # veredicto mientras 2022-2025 lo tenían. Un año viejo cae en bordes de mes
    # (31/12 → 31/12), que es justo donde el mensual mide sin sesgo.
    candidatos = []
    if key not in _perf.BENCH_PORCENTUAL:
        diaria = bench.get(f"{key}_d") or {}
        if diaria and _perf._es_diario(diaria):
            candidatos.append((diaria, desde))
    mensual = bench.get(key) or {}
    if mensual:
        # Con datos mensuales la ventana tiene que calzar con meses enteros.
        desde_m = _ancla_mensual(desde)
        if desde_m is not None:
            candidatos.append((mensual, desde_m))
    for serie, d0 in candidatos:
        r = _medir(serie, d0)
        if r is not None:
            return r
    return None


def benchmark_return_for_period(bench: Dict[str, Any], period_type: str,
                                period_start: str, period_end: str,
                                key: str, ventana=None, fx=None,
                                moneda=None) -> Optional[float]:
    """% del benchmark en el período. `key` ∈ {'sp500', 'inflation_ar'}.

    sp500 está keyed por YYYY-MM con cierre del mes. Para mes completo es directo.
    Para semana, devolvemos None (no podemos pro-ratear sin daily data).

    Para AÑO el cálculo es otro y vive en `benchmark_entre_fechas`: se mide entre
    las fechas que el motor realmente midió (`ventana`), no entre el 1 de enero y
    el 31 de diciembre. El mes queda exactamente como estaba — es el número que
    Reportes publica hace meses y no hay motivo para moverlo.
    """
    if not bench or (key not in bench and f"{key}_d" not in bench):
        return None
    if period_type == "year":
        d0, d1 = (ventana or (None, None))
        # ⚠️ SIN VENTANA DECLARADA NO HAY VEREDICTO. Caer al año calendario sería
        # comparar el % del usuario —que puede cubrir de enero a junio— contra el
        # índice de enero a diciembre. Medido con el fixture: el año en curso daba
        # "+3,16 % vs S&P +10,96 %" cuando el S&P de esa MISMA ventana es otro.
        # Un "no sé" es peor noticia y mejor dato que un veredicto invertido.
        if not d0 or not d1:
            return None
        return benchmark_entre_fechas(bench, d0, d1, key, fx=fx, moneda=moneda)
    series = bench.get(key) or {}
    if period_type != "month":
        return None  # Phase 1: no soportamos benchmark sub-mensual
    start_mk = period_start[:7]
    end_mk = period_end[:7]
    if key == "sp500":
        # close del mes anterior vs close de este mes
        y, m = (int(x) for x in end_mk.split("-"))
        prev_y, prev_m = (y, m - 1) if m > 1 else (y - 1, 12)
        prev_mk = f"{prev_y:04d}-{prev_m:02d}"
        cur = series.get(end_mk)
        prev = series.get(prev_mk)
        if cur and prev and prev > 0:
            _pct = ((cur / prev) - 1) * 100
            # EL MES, EN LA MONEDA DE LA CARTERA — misma regla, mismo primitivo y
            # mismo `fx` que el año (`benchmark_entre_fechas`). Las puntas del TC
            # son las del tramo que el índice acaba de medir: el último día del mes
            # anterior y el último del mes, no otras.
            import performance as _perf_m
            return _perf_m.retorno_bench_en_moneda(
                _pct, key, moneda=_moneda_efectiva(moneda, fx),
                fx0=(fx(_dia_anterior(period_start)) if fx is not None else None),
                fx1=(fx(period_end) if fx is not None else None))
        return None
    if key == "inflation_ar":
        # ya viene en % por mes
        v = series.get(end_mk)
        return float(v) if v is not None else None
    return None


def veredicto_inflacion(conn, bench: Dict[str, Any], retorno_pct: Optional[float], *,
                        period_type: str, period_start: str, period_end: str,
                        ventana=None, moneda=None):
    """"¿Le ganaste a la inflación?" para un rendimiento YA PUBLICADO, sobre la
    misma ventana en que se midió. Devuelve `(inflacion_pct, retorno_ars_pct,
    vs_inflacion_pp, motivo)`: los tres primeros en puntos o None, y `motivo` el
    texto de POR QUÉ no hay veredicto cuando hay número y no se pudo comparar.

    ⚠️ ES LA ÚNICA CUENTA DE LA TARJETA DEL PERÍODO: el año entero, el tramo
    parcial del año y el mes (todos en `compute_metrics_for_period`). El tramo
    parcial se armaba aparte, en el endpoint, y copió sólo el veredicto contra el
    S&P. Reportado desde producción: el inicio decía "Este año · desde el 31 de
    enero · vs el S&P 500 +1,5 pp" y callaba la inflación; el usuario la buscó en
    "¿Le ganás a las alternativas?", que mide TODA su historia, y leyó "le gano al
    S&P pero le pierdo a la inflación" como un error de la app.
    (El Wrapped y los paquetes de la IA tienen su propia cuenta —miden en pesos
    con el motor, o componen meses— y no pasan por acá.)

    EL RENDIMIENTO ES EL DEL MODO QUE SE MIRA. `retorno_pct` entra tal cual lo
    publica la tarjeta, ya medido en certero o en estimado
    (`twr.curva_indexada(modo=...)`). Esta función no vuelve a medir nada: el
    veredicto no puede salir de otro número que el que tiene al lado.

    ⚠️ EL DÓLAR SE TOMA EN LAS PUNTAS DEL NÚMERO, NO EN LAS DE LA INFLACIÓN. Con el
    selector en dólares el retorno se pasa a pesos (`twr.vs_inflacion_ar`) con la
    devaluación entre las mismas dos fechas que cubre el número: en el año, las
    puntas de `ventana`; en el mes, del cierre del mes anterior al cierre del mes.
    Son las fechas en que el motor mide EN PESOS cuando el selector está en Pesos,
    y por eso el veredicto no cambia con el selector. Se probó lo contrario —tomar
    el dólar en el cierre del mes base de la inflación— y con un tramo que arranca
    el 1/7 daba +2,1 pp en dólares y +1,56 pp en pesos: la misma cartera, dos
    veredictos. El año usaba el 31/12 del almanaque y tenía el mismo defecto cuando
    la medición arrancaba el 1, 2 o 3 de enero.
    Lo que sí queda aproximado es la INFLACIÓN: el IPC es mensual y
    `_ancla_mensual` acepta que la ventana arranque hasta el día 3 contando el mes
    entero. Esa aproximación es la misma en las dos monedas.

    `motivo`, cuando el número existe y el veredicto no: la pantalla lo dice en vez
    de callarlo. Un "vs el S&P" solo, sin "vs la inflación" al lado, es
    exactamente lo que se leyó como un error.
    """
    inflacion = benchmark_return_for_period(bench or {}, period_type, period_start,
                                            period_end, "inflation_ar",
                                            ventana=ventana, moneda=moneda)
    import twr as _twr
    d0, d1 = ((ventana or (None, None)) if period_type == "year"
              else (_dia_anterior(period_start), period_end))
    fx0 = fx1 = None
    if (retorno_pct is not None and inflacion is not None
            and str(moneda).lower() != _twr.MONEDA_ARS and d0 and d1):
        try:
            _fx, _ = _twr.serie_fx(conn, d0, d1)
            fx0, fx1 = _fx(d0), _fx(d1)
        except Exception:
            log.exception("veredicto_inflacion serie_fx %s..%s", d0, d1)
    retorno_ars, exceso = _twr.vs_inflacion_ar(retorno_pct, inflacion, moneda=moneda,
                                               fx0=fx0, fx1=fx1)
    motivo = None
    sin_ventana = period_type == "year" and not (ventana and ventana[0] and ventana[1])
    if retorno_pct is not None and exceso is None and not sin_ventana:
        if period_type == "year" and _ancla_mensual(ventana[0]) is None:
            from fechas import fecha_legible
            try:
                arranque = fecha_legible(datetime.strptime(str(ventana[0])[:10],
                                                           "%Y-%m-%d").date())
            except (TypeError, ValueError):
                arranque = str(ventana[0])[:10]
            motivo = (f"La inflación del INDEC se publica por mes completo y este "
                      f"número arranca el {arranque}: compararla obligaría a "
                      f"inventar una parte de ese mes.")
        elif inflacion is None:
            motivo = "Todavía no hay inflación del INDEC publicada para este período."
        else:
            motivo = ("Falta el dólar de alguna de las dos fechas para pasar tu "
                      "rendimiento a pesos.")
    return inflacion, retorno_ars, exceso, motivo


# Los campos del tramo parcial del año (`compute_metrics_for_period`), con los
# MISMOS nombres con que viajan en `/api/reports/years`.
CAMPOS_TRAMO_PARCIAL = ("parcial_pct", "parcial_desde", "parcial_hasta",
                        "parcial_sp500_return_pct", "parcial_vs_sp500_pct",
                        "parcial_inflation_pct", "parcial_retorno_ars_pct",
                        "parcial_vs_inflation_pct", "parcial_vs_inflation_motivo")


def tramo_parcial(metrics) -> Dict[str, Any]:
    """El tramo parcial de un año, tal cual lo midió `compute_metrics_for_period`.
    Siempre las mismas claves (en None si no hay tramo): una que falta llega
    `undefined` a la pantalla, y el estado vacío es el que más se lee mal."""
    return {c: getattr(metrics, c, None) for c in CAMPOS_TRAMO_PARCIAL}


# ─── Métricas core del período ───────────────────────────────────────────────

def _patas_de_pase_del_periodo(conn, uid: int, broker_filter: str, desde: str, hasta: str, *,
                               por_mes: bool = False):
    """V y C de las patas de los pases entre brokers del usuario («Mover a otro
    broker») en el período, para el filtro del reporte: `traspaso_a_mano.
    entradas_y_salidas_del_periodo`, la misma cuenta que el recálculo del mes y
    /api/monthly. 'global' = el neto de las patas vivas (0 si viven las dos).
    Base recién creada, sin tablas de import: sin patas."""
    import dberrors
    from importing.traspaso_a_mano import entradas_y_salidas_del_periodo
    vacio = {} if por_mes else None
    try:
        if not _hizo_algun_pase(conn, uid):
            return vacio
        brokers = (None if broker_filter == "global"
                   else brokers_del_filtro(conn, uid, broker_filter))
        out = entradas_y_salidas_del_periodo(conn, uid, brokers, desde, hasta, por_mes=por_mes)
    except dberrors.ERR_OPERACIONAL:
        return vacio
    if not por_mes and not any(abs(v) >= 0.005 for v in out.values()):
        return None
    return out


def _hizo_algun_pase(conn, uid: int) -> bool:
    """¿El usuario hizo alguna vez un pase entre brokers? Casi nadie: con esto los
    reportes de los demás no hacen la consulta de las patas. Se memoiza dentro de
    `pair_cache()` (el timeline arma decenas de períodos por pedido), igual que el
    par de cada broker."""
    _c = getattr(_PAIR_CACHE, "d", None)
    clave = ("hizo_algun_pase", uid)
    if _c is not None and clave in _c:
        return _c[clave]
    hizo = conn.execute("SELECT 1 FROM traspasos_a_mano WHERE user_id = ? LIMIT 1",
                        (uid,)).fetchone() is not None
    if _c is not None:
        _c[clave] = hizo
    return hizo


def _flujos_al_costo(deposits: float, withdrawals: float, pases) -> Tuple[float, float]:
    """(aportes, retiros) del período con las patas de un pase AL COSTO, para medir
    RENDIMIENTO sobre la cadena contable. La cuenta vive en UN lugar,
    `traspaso_a_mano.flujos_al_costo` (el porqué está ahí): la comparte con la rama
    contable del motor (`twr`, vía `traspaso_a_mano.filas_al_costo`), que con una pata
    huérfana publicaba el puente como rendimiento mientras Reportes no.
    `pases`: `_patas_de_pase_del_periodo`."""
    from importing.traspaso_a_mano import flujos_al_costo
    return flujos_al_costo(deposits, withdrawals, pases)


def _modified_dietz_pct(start_value: float, end_value: float, flows: float) -> Optional[float]:
    """Period return Modified Dietz.

    Devuelve None si el promedio invertido es <=0 (no se puede computar un %
    significativo — el frontend muestra "—"). NO clampa: si el portfolio cae
    -150%, devolvemos -150 (raro pero real para shorts/leverage).
    """
    avg = start_value + 0.5 * flows
    if avg <= 0:
        return None
    pnl = end_value - start_value - flows
    return (pnl / avg) * 100


# ⚠️ NO TODO "el motor no publicó" ES LO MISMO, Y CONFUNDIRLO ES UNA REGRESIÓN.
#
#   · 'sin_historia', 'importado_sin_mediciones', 'una_sola_medicion',
#     'sin_mediciones', 'serie_partida', 'sin_tramo_continuo' → NO HAY con qué
#     medir a mercado. Ahí la contabilidad es la mejor información disponible y
#     Reportes la publica etiquetada `basis='contable'`, como siempre hizo.
#   · 'medicion_dudosa', 'cadena_implausible' → el dato está ROTO: una foto que
#     salta ×3 sin flujo, o una contabilidad que no cierra con la primera
#     medición. Eso NO se arregla cambiando de fuente — la cadena contable del
#     uid 35 es justamente la que dice US$956 → US$1.076.715 en un mes.
#
# Un primer intento cortó con los dos grupos juntos y le sacó el número a todo
# usuario sin snapshots (lo cazaron 6 tests: `delta_usd` pasaba a 0 en cuentas
# donde la contabilidad daba un monto legítimo). Sólo el segundo grupo corta.
MOTIVOS_DATO_ROTO = ("medicion_dudosa", "cadena_implausible")

_MOTIVO_MES_DUDOSO = (
    "Uno de los meses de tu contabilidad cambia de valor más de lo que explican tus "
    "aportes y retiros. Como el retorno del año se compone mes a mes, ese mes se "
    "llevaría puesto el número entero: hasta que se revise, el año no se publica."
)

_MOTIVO_PUNTAS_DUDOSAS = (
    "Entre el principio y el final del período tu cartera cambia de valor mucho más "
    "de lo que explican tus aportes y retiros. El porcentaje que saldría de ahí no "
    "sería tu rendimiento, sino el agujero de la contabilidad: no se publica."
)


def _es_trade(op) -> bool:
    """¿La operación es un trade cerrado (Venta + Futuros)? Afuera dividendos,
    intereses, compras y conversiones de moneda. Vivía copiado byte a byte en
    `compute_metrics_for_period` (win rate) y `compute_highlights` (mejor/peor
    operación); un solo lugar para que no diverjan."""
    t = (op.get("op_type") or "").strip()
    if t in ("Compra", "Dividendo", "Interés"):
        return False
    return not es_conversion(t)


def compute_metrics_for_period(
    conn, uid: int, period_type: str, period_start: str, period_end: str,
    broker_filter: str, bench: Optional[Dict[str, Any]],
    live_value: Optional[float] = None,
    modo: Optional[str] = None, moneda: str = "usd",
    today: Optional[date_cls] = None,
) -> Tuple[PeriodMetrics, List[Dict[str, Any]]]:
    """Computa métricas + devuelve operaciones del período (para drivers/highlights).

    Estrategia:
    - month: usa monthly_entries (canónico).
    - week/day: usa snapshots para start/end + operations para realized/trades.

    Para el período en curso, si hay liveValue, lo usamos como end_value.

    `modo` None → el que eligió el usuario (`twr.modo_de`).
    """
    import twr as _twr_mm
    modo = _twr_mm.modo_de(conn, uid, modo)
    ops = fetch_operations_in_range(conn, uid, period_start, period_end, broker_filter)
    realized = sum(float(o.get("pnl_usd") or 0) for o in ops)
    # Lo mismo, en pesos: la cuenta única de resultado_dual (ver PeriodMetrics.realized_ars).
    realized_ars, realized_ars_cubre_usd, realized_ars_valuado = realizado_en_pesos(ops)

    # Trades cerrados (Venta + Futuros), excluyendo dividendos/intereses/compras/conversiones
    trade_ops = [o for o in ops if _es_trade(o) and o.get("pnl_usd") is not None]
    wins = [o for o in trade_ops if o["pnl_usd"] > 0]
    losses = [o for o in trade_ops if o["pnl_usd"] < 0]
    win_rate = (len(wins) / len(trade_ops) * 100) if trade_ops else None

    deposits = 0.0
    withdrawals = 0.0
    start_value = 0.0
    end_value = 0.0
    unrealized = 0.0
    year_twr_pct = None  # AUDIT B1: TWR anual por composición geométrica de meses
    dw_incomplete = False  # AUDIT B4/B10: día/semana sin base confiable → % None
    # AUDIT D-1: ¿las dos puntas de la resta miden lo mismo? El período en curso
    # cierra con `end` a MERCADO (live). Si `start` salió de la cadena contable
    # (costo) o de una fila que no es un cierre medido, `end − start` no es el
    # P&L del período: es la brecha entre dos reglas de medición, acumulada
    # durante toda la vida de la cuenta. Cuando eso pasa no publicamos NI el %
    # NI el monto — un número inventado con autoridad es peor que un "—".
    basis_incomparable = False
    _basis = "contable"     # en qué base quedaron las dos puntas
    # Por qué el motor canónico se negó a publicar (None = no se negó). Se propaga
    # a la respuesta para que la pantalla diga lo MISMO que Métricas.
    _motor_nego = None
    _motor_nego_texto = None
    _motor_publico = False
    _mes_dudoso = False     # algún mes de la composición contable no es creíble
    _mes_negativo = False   # …porque arranca con la cadena rota (`_capital_roto`)
    _pct_puntas_ars = None  # el % punta-a-punta ya convertido a pesos, si aplica
    month_twr_pct = None
    month_twr_usd = None
    _ventana_medida = (None, None)
    # ⚠️ EL BENCHMARK SE MIDE EN LA VENTANA DEL NÚMERO QUE SE PUBLICA, NO EN LA DEL
    # ALMANAQUE. El % del año puede salir de tres fuentes —el motor, la composición
    # contable, las puntas— y cada una cubre un tramo distinto. Comparar un % que
    # va de enero a junio contra el S&P de enero a diciembre da vuelta el veredicto,
    # que es lo ÚNICO que el usuario lee de acá. Cada candidato declara su ventana
    # al lado de su número, y abajo gana la del que se publique.
    _ventana_comp = (None, None)
    _ventana_puntas = (None, None)
    # La curva del motor para el AÑO, cubra o no el período: si no lo cubre, es el
    # tramo que se publica aparte (`parcial_*`, abajo). Una sola curva para el año
    # y para su tramo — antes el endpoint pedía una segunda, sin el valor vivo y
    # sin mirar el broker.
    _curva_anio = None
    _start_is_mtm = False   # start_value salió de un cierre real a mercado
    # Las DOS PUNTAS A MERCADO con la fecha de cada una —(desde, hasta, inicio, fin)—
    # y, aparte, el tramo del motor mensual —(desde, hasta, v0, v1, flujo neto)—.
    # Los llena cada rama que sabe de qué fechas son sus puntas; al final de la
    # función sirven para publicar el resultado en pesos (`delta_ars`) con el dólar
    # de ESAS fechas y no con uno que la pantalla adivine.
    _tramo_mercado = None
    _tramo_motor = None
    _hoy_p = today.isoformat() if today else _hoy_iso()
    _live_month_unmeasured = False  # (año) el mes vivo no tiene borde medido
    # Los pases de títulos entre brokers del usuario del período (mes y año: sus
    # flujos salen de `monthly_entries`, que trae las patas al valor del día). Ver
    # `_flujos_al_costo`. `_fin_vivo`: el cierre es el valor de HOY (mercado), y
    # entonces la pata al valor V es la que corresponde.
    _pases = (_patas_de_pase_del_periodo(conn, uid, broker_filter, period_start, period_end)
              if period_type in ("month", "year") else None)
    _fin_vivo = False

    if period_type == "month":
        y, m = (int(x) for x in period_start[:7].split("-"))
        me = fetch_monthly_entry(conn, uid, y, m, broker_filter)
        if me:
            start_value = float(me.get("capital_inicio") or 0)
            end_value = float(me.get("capital_final") or 0)
            deposits = float(me.get("deposits") or 0)
            withdrawals = float(me.get("withdrawals") or 0)
            unrealized = float(me.get("pnl_unrealized") or 0)
        # ⚠️ DOS PREGUNTAS DISTINTAS, Y ACÁ LAS DECIDÍA UN SOLO `and`.
        #
        #   ¿el período es el ACTUAL?   → un hecho del calendario. No depende de
        #                                 que tengamos con qué medirlo.
        #   ¿hay valor de CIERRE?       → un hecho de los datos.
        #
        # Mezcladas, un `live_value=None` hacía que el mes EN CURSO se tratara como
        # un mes CERRADO y se calculara con `capital_inicio`/`capital_final` de
        # `monthly_entries` — la cadena contable. Y eso no dejaba el número en
        # blanco: lo REEMPLAZABA por una afirmación falsa. Medido sobre la copia de
        # producción del 16/08, en los 196 usuarios con valor real y sin ningún
        # cierre medible:
        #     195 × "Mes sin grandes movimientos."   ← afirma que no pasó nada
        #       1 × "Mes mixto — +2,5%."             ← publica un %
        # cuando lo cierto es que no lo sabemos. El mes en curso sigue siendo el mes
        # en curso aunque no haya con qué medirlo, y ahí lo que corresponde es
        # decirlo (`basis_incomparable` → "Mes sin base para medir el rendimiento",
        # que el generador de headline evalúa PRIMERO, builder.py:1236).
        _period_is_current = is_period_current(period_type, period_start, period_end, today=today)
        month_is_current = _period_is_current and live_value is not None
        if month_is_current:
            end_value = float(live_value)
            _fin_vivo = True
            # AUDIT C-3: sin fila del mes (el rollover lazy solo corre al visitar
            # /mensual) start quedaba 0 → "P&L del mes" = la cartera ENTERA sobre
            # "capital inicial de US$ 0". Heredamos el cierre del mes anterior.
            if not me:
                # ⚠️ NO ALCANZA CON UN `GROUP BY … LIMIT 1`. Consolidar el último
                # mes CON filas y quedarse con ése elige el último mes del PAR,
                # que puede pertenecer a una sola pata: si el sibling vendió en
                # noviembre y el padre no opera desde agosto, el arranque pasa a
                # ser el capital del sibling SOLO (medido: 200 donde la verdad es
                # 8.200 — peor que el LIMIT 1 pelado de antes, que al menos traía
                # los 8.000 del padre). Cada pata tiene que aportar SU último
                # cierre, aunque sea de un mes distinto.
                _bs_prev = brokers_del_filtro(conn, uid, broker_filter)
                py, pm = _mes_anterior(y, m)
                prev_cap = capital_vigente(conn, uid, _bs_prev, py, pm)
                # El negativo TAMBIÉN se hereda, para que el guard de abajo lo vea.
                # Filtrarlo dejaba el arranque en 0 y el mes decía "Mes sin
                # grandes movimientos" —afirma que no pasó nada— mientras el mismo
                # capital, con fila del mes, ya decía "sin base".
                if prev_cap is not None and (prev_cap > 0 or _capital_roto(prev_cap)):
                    start_value = prev_cap
            # AUDIT C-2 (patch pre-C1): el mes EN CURSO cierra con end MtM (live),
            # pero capital_inicio viene de la cadena monthly A COSTO → costo-vs-
            # mercado fabricaba TODO el unrealized histórico como "P&L del mes"
            # (el patrón del "-64,9% fantasma"). Start desde el snapshot MtM del
            # cierre anterior (solo global: los snapshots no se desagregan).
            # AUDIT D-1: el borde tiene que ser un cierre MEDIDO y estar pegado al
            # arranque del mes. Antes esta llamada aceptaba cualquier fila: la que
            # el import fabricó al costo entraba como si fuera mercado y el parche
            # C-2 quedaba sin efecto justo en las cuentas que más lo necesitaban.
            if broker_filter == "global":
                # El borde es el cierre del mes ANTERIOR, medido y fresco — la
                # regla entera, con lo que costó cada mitad, está en el docstring
                # de `snapshot_borde_apertura`. Medido acá: julio cierra 110.000,
                # el 1/8 entra un aporte de 10.000, la cartera queda plana en
                # 120.000 → sin esto publicaba "Mes difícil −8,0%".
                _snap_prev = snapshot_borde_apertura(conn, uid, period_start)
                if _snap_prev:
                    start_value = float(_snap_prev["total_value"])
                    _start_is_mtm = True
                    _tramo_mercado = (str(_snap_prev["date"])[:10], _hoy_p,
                                      start_value, end_value)
                    # Sin fila monthly, los flows del mes salen del net_deposited
                    # canónico (Δ vs el stamp del snapshot) — si no, un depósito
                    # intra-mes contaría como ganancia.
                    if not me:
                        from snapshots_job import compute_net_deposited_db
                        _end_nd = compute_net_deposited_db(
                            conn, uid, broker_filter='global', include_baseline=True)
                        _start_nd = float(_snap_prev.get("net_deposited") or 0)
                        deposits = max(0.0, _end_nd - _start_nd)
                        withdrawals = max(0.0, _start_nd - _end_nd)
            # AUDIT D-1: sin un cierre medido de borde, `start` quedó en la cadena
            # contable (capital_inicio / capital_final del mes anterior) y `end` es
            # mercado vivo. Ese par produjo "−63,37% / −US$127.486" con CERO
            # operaciones cerradas y un no-realizado de −US$2.233: la resta no era
            # la pérdida del mes, era la brecha costo-vs-mercado de toda la cuenta.
            # Con start_value en 0 no hay mezcla posible (no hay capital previo al
            # costo) y el caso ya lo cubre el guard de abajo. Con start_value
            # NEGATIVO sí: es una cadena rota, y el guard la tapa (`_capital_roto`).
            if _basis_is_incomparable(_start_is_mtm, start_value, deposits, withdrawals):
                basis_incomparable = True
                if _capital_roto(start_value):
                    # La causa real, no la genérica: acá no falta un cierre a
                    # mercado, sobra un capital que no puede existir.
                    _motor_nego_texto = _MOTIVO_ARRANQUE_NEGATIVO
            if _tramo_mercado is None:
                _tramo_mercado = _tramo_sin_foto_de_arranque(
                    basis_incomparable, start_value, end_value, _hoy_p)
            # Sin NINGUNA base medible NI flows (usuario sin historia ni aportes
            # registrados): período incompleto (patrón B4/B10) — delta 0 honesto
            # en vez de "+toda la cartera (+0.0% sobre capital inicial US$ 0)".
            # ⚠️ SOLO sin flows: el primer mes de un usuario nuevo tiene
            # capital_inicio=0 CON deposits>0 — ahí start=0 es CORRECTO
            # (delta = end − deposits; Dietz maneja start=0 vía avg=0.5·flows).
            # Pisar start=end con flows vivos fabricaba delta = −deposits
            # (depositás 5.000, vale 5.200 → "−US$5.000, −100%") en pleno
            # onboarding. (Cazado por el review adversarial de F4.)
            # (Con la cadena rota no: ya quedó "sin base", y pisar el arranque con
            # el valor de hoy escondería el capital que lo explica.)
            if (start_value <= 0 and not _capital_roto(start_value)
                    and end_value > 0 and (deposits - withdrawals) <= 0):
                dw_incomplete = True
                start_value = end_value
        elif _period_is_current:
            # MES EN CURSO SIN CIERRE MEDIDO. No es un mes cerrado y no se puede
            # tratar como tal: no hay con qué cerrarlo. Cae acá el usuario cuyas
            # únicas filas las fabricó el import — 178 de los 822 de producción no
            # tienen NINGUNA medición.
            #
            # Esto NO es una regresión de cobertura: el número que se deja de
            # publicar nunca midió nada. Lo que cambia es que ahora se dice, en vez
            # de dejar que la cadena contable conteste por su cuenta.
            #
            # ⚠️ SÓLO SI HAY ALGO QUE MEDIR. "No se puede medir" y "no hay nada"
            # son dos cosas distintas, y confundirlas le pone al usuario RECIÉN
            # REGISTRADO un "Mes sin base para medir el rendimiento" sobre una
            # cuenta vacía — le contesta una pregunta que no hizo. Además
            # `basis_incomparable` vuelve el mes RELEVANTE en la timeline
            # (`is_relevant`), así que sin este chequeo la cuenta vacía empezaba a
            # ocupar lugar en una pantalla donde antes, correctamente, no aparecía.
            # (Lo cazó `test_empty_user_returns_n_months_with_no_relevant`.)
            _hay_algo = bool(
                me or start_value or end_value or deposits or withdrawals or ops
                or conn.execute(
                    "SELECT 1 FROM snapshots WHERE user_id = ? LIMIT 1", (uid,)
                ).fetchone()
            )
            if _hay_algo:
                basis_incomparable = True
        else:
            # Mes CERRADO: si hay dos cierres medidos, el período se mide a
            # mercado. Si no, queda la contabilidad — igual que antes, sin
            # regresión, pero ahora ETIQUETADA como tal.
            _b = bordes_mercado_periodo(conn, uid, period_start, period_end,
                                        broker_filter, con_fechas=True)
            if _b:
                # Las dos puntas a mercado; los flujos siguen siendo los del
                # propio período (`deposits`/`withdrawals` de monthly_entries), que
                # es la MISMA ventana porque el borde de apertura es el cierre del
                # período anterior. Los brutos NO se tocan: son lo que la app
                # PUBLICA (MonthCard.jsx:223-224), cifras que el usuario contrasta
                # contra el resumen de su broker.
                start_value, end_value, _bd0, _bd1 = _b
                _basis = "mercado"
                _start_is_mtm = True
                _tramo_mercado = (_bd0, _bd1, start_value, end_value)
                if str(moneda).lower() == "ars":
                    _pct_puntas_ars = _pct_en_pesos(
                        conn, _bd0, _bd1, start_value, end_value,
                        deposits, withdrawals)
            elif broker_filter == "global":
                # ⚠️ SIN LOS DOS BORDES, EL MOTOR CANÓNICO IGUAL SABE MEDIR EL MES.
                #
                # `bordes_mercado_periodo` exige una foto MEDIDA pegada al día
                # anterior al período (`_border_is_fresh(..., 1)`). Es un criterio
                # correcto pero durísimo: medido sobre la copia de producción del
                # 2026-08-16 para julio, lo consigue en **12 de 670 usuarios** — 652
                # fallan por "sin borde inicial medido". El resto cae a la
                # contabilidad, que para un mes cerrado cumple
                # `capital_final = capital_inicio + flujos + pnl_realized`: el
                # número es el realizado sobre el costo y no sabe nada del mercado.
                # Resultado medido: 242 de los 254 meses publicados salían de ahí, y
                # **31 meses se publicaban como PLANOS (<0,5 %) cuando a mercado se
                # habían movido más de 5 %** — el peor, uid 878, decía −0,00 % sobre
                # un mes que a mercado hizo +133,58 %.
                #
                # `curva_indexada` mide la ventana con los puntos que HAY adentro,
                # sin exigir un borde el día exacto anterior, y trae los guards
                # nuevos (`leg_dudoso`, 'cadena_implausible'). Sobre la misma ventana
                # mide para 441 usuarios. La ventana que el número cubre viaja en
                # `ventana_desde`/`ventana_hasta` para que la pantalla la declare:
                # es "del 3 al 31 de julio", no "julio entero", y eso se dice.
                try:
                    import twr as _twr_m
                    _cm = _twr_m.curva_indexada(
                        conn, uid, period_start, period_end,
                        modo=(_twr_m.MODO_ESTIMADO if modo == "estimado" else _twr_m.MODO_CERTERO),
                        moneda=(_twr_m.MONEDA_ARS if str(moneda).lower() == "ars"
                                else _twr_m.MONEDA_USD))
                    if _cm.get("twr") is not None:
                        month_twr_pct = round(_cm["twr"] * 100, 2)
                        _basis = ("mercado" if _cm.get("base_del_twr") != "contable"
                                  else "contable")
                        _motor_publico = True
                        _ventana_medida = (_cm.get("ventana_desde"), _cm.get("ventana_hasta"))
                        # ⚠️ EL MONTO TIENE QUE DESCRIBIR LA MISMA VENTANA QUE EL %.
                        # Sin esto el % salía del mercado de julio y el `delta_usd`
                        # seguía siendo el de la cadena contable: en el caso del
                        # reclamo original daba "0,0 %" al lado de "+US$139,57", que
                        # es la misma mezcla de mundos que este trabajo viene
                        # cerrando, sólo que en la misma tarjeta.
                        _aptos = [q for q in _cm.get("curva") or []
                                  if q.get("apto") and q.get("date") != "hoy"]
                        if len(_aptos) >= 2:
                            _v0, _v1 = _aptos[0], _aptos[-1]
                            # ⚠️ `["net_deposited"]`, NO `.get(...) or 0`. Hasta el
                            # 2026-10-15 los puntos de la curva no traían el
                            # aportado, el `.get` lo leía como 0 sin decir nada y un
                            # depósito adentro del mes salía publicado como ganancia
                            # (+US$5.000 al lado de 0,0 %). Si el campo vuelve a
                            # faltar, que reviente acá —el except de abajo lo deja
                            # en el log y el mes cae entero a la contabilidad— en
                            # vez de publicar un monto inventado.
                            _flujo_v = (float(_v1["net_deposited"] or 0)
                                        - float(_v0["net_deposited"] or 0))
                            month_twr_usd = round(
                                (float(_v1["value"]) - float(_v0["value"])) - _flujo_v, 2)
                            _tramo_motor = (str(_v0.get("date"))[:10],
                                            str(_v1.get("date"))[:10],
                                            float(_v0["value"]), float(_v1["value"]),
                                            _flujo_v)
                    else:
                        _motor_nego = _cm.get("motivo")
                        _motor_nego_texto = _cm.get("motivo_texto")
                except Exception:
                    log.exception("month_twr desde twr.curva_indexada uid=%s", uid)
    elif period_type == "year":
        # Sumamos los monthly_entries del año. start = capital_inicio del primer
        # mes con data; end = capital_final del último mes con data (o live
        # value si el año en curso). flows = suma de deposits/withdrawals.
        y = int(period_start[:4])
        # ⚠️ `GROUP BY month` — NO un `IN` pelado. Con dos filas por mes el `IN`
        # rompe en TRES lugares a la vez, y sólo uno se ve:
        #   (a) `rows[0]`/`rows[-1]` agarran una pata arbitraria (el orden
        #       intra-mes no está especificado, y la fila que queda última fue
        #       la del SIBLING en SQLite y puede ser la otra en Postgres) → el
        #       capital del año queda partido al medio;
        #   (b) `_meses_con_fila` pasa a [1,1,2,2,…], `_hay_agujero` da True
        #       SIEMPRE y la composición geométrica del año se APAGA EN
        #       SILENCIO — el año cae al Dietz punta a punta sin escribir nada
        #       en ninguna pantalla ni en ningún log;
        #   (c) el bucle de composición itera 2 filas por mes y multiplica el
        #       Dietz de cada mes DOS VECES.
        # Con una fila por mes las tres se van juntas: el cuerpo de abajo
        # recupera su invariante ("una fila por mes") sin tocar una línea.
        # `pnl_realized` se cae del SELECT: se seleccionaba y no se leía nunca
        # (el `realized` de esta rama sale de `ops`).
        _bs_year = brokers_del_filtro(conn, uid, broker_filter)
        rows = conn.execute(
            f"""SELECT month,
                       COALESCE(SUM(capital_inicio), 0)  AS capital_inicio,
                       COALESCE(SUM(capital_final), 0)   AS capital_final,
                       COALESCE(SUM(deposits), 0)        AS deposits,
                       COALESCE(SUM(withdrawals), 0)     AS withdrawals,
                       COALESCE(SUM(pnl_unrealized), 0)  AS pnl_unrealized
                 FROM monthly_entries
                WHERE user_id = ?{_in_clause(_bs_year)} AND year = ?
                GROUP BY month
                ORDER BY month ASC""",
            (uid, *_bs_year, y),
        ).fetchall()
        if rows:
            start_value = float(rows[0]["capital_inicio"] or 0)
            end_value = float(rows[-1]["capital_final"] or 0)
            deposits = sum(float(r["deposits"] or 0) for r in rows)
            withdrawals = sum(float(r["withdrawals"] or 0) for r in rows)
            unrealized = float(rows[-1]["pnl_unrealized"] or 0)
            # Los STOCKS de las puntas se recomponen por pata. El GROUP BY de
            # arriba consolida el mes, pero `rows[-1]` sigue siendo el último mes
            # CON FILAS del par: si ese mes lo aportó una sola pata, el capital de
            # la otra se evapora del cierre mientras `realized` (que mira el par
            # entero) lo sigue contando — la tarjeta publicaría "Valor cierre
            # US$2.200" junto a "Realizado +US$1.700" con no-realizado 0.
            # Los FLUJOS de arriba sí se suman: son del mes, no arrastran.
            if len(_bs_year) > 1:
                _py, _pm = _mes_anterior(y, int(rows[0]["month"]))
                _ini = capital_vigente(conn, uid, _bs_year, _py, _pm)
                if _ini is not None:
                    start_value = _ini
                _fin = capital_vigente(conn, uid, _bs_year, y, int(rows[-1]["month"]))
                if _fin is not None:
                    end_value = _fin
        year_is_current = live_value is not None and is_period_current(
            period_type, period_start, period_end, today=today)
        if year_is_current:
            end_value = float(live_value)
            _fin_vivo = True
            # AUDIT C-2 (patch pre-C1): end MtM (live) vs capital_inicio A COSTO
            # fabricaba el unrealized histórico como "P&L del año". Start desde el
            # snapshot MtM del cierre del año pasado (solo global).
            if broker_filter == "global":
                # El borde de apertura del año es el cierre del 31/12 anterior.
                # Ver `snapshot_borde_apertura` — el mismo primitivo que usan el
                # mes, la composición mensual y el KPI YTD de Métricas.
                _snap_y = snapshot_borde_apertura(conn, uid, period_start)
                if _snap_y:
                    start_value = float(_snap_y["total_value"])
                    _start_is_mtm = True
                    # El cierre del que arranca, y hoy: las dos fechas que este
                    # `delta_pct` de puntas realmente cubre.
                    _ventana_puntas = (str(_snap_y["date"])[:10], _hoy_iso())
                    _tramo_mercado = (str(_snap_y["date"])[:10], _hoy_p,
                                      start_value, end_value)
            # AUDIT D-1: mismo cruce que el mes — sin cierre medido de borde, el
            # año resta cadena contra mercado. (Y con la cadena rota, igual que el
            # mes: medido, enero en −5.000 publicaba "Año: +US$ 16.000".)
            if _basis_is_incomparable(_start_is_mtm, start_value, deposits, withdrawals):
                basis_incomparable = True
                if _capital_roto(start_value):
                    _motor_nego_texto = _MOTIVO_ARRANQUE_NEGATIVO
            if _tramo_mercado is None:
                _tramo_mercado = _tramo_sin_foto_de_arranque(
                    basis_incomparable, start_value, end_value, _hoy_p)
        else:
            # Año CERRADO: mismas dos puntas medidas que pide el mes.
            _b = bordes_mercado_periodo(conn, uid, period_start, period_end,
                                        broker_filter, con_fechas=True)
            if _b:
                # Las dos puntas a mercado; los flujos siguen siendo los del
                # propio período (`deposits`/`withdrawals` de monthly_entries), que
                # es la MISMA ventana porque el borde de apertura es el cierre del
                # período anterior. Los brutos NO se tocan: son lo que la app
                # PUBLICA (MonthCard.jsx:223-224), cifras que el usuario contrasta
                # contra el resumen de su broker.
                start_value, end_value, _bd0, _bd1 = _b
                _basis = "mercado"
                _start_is_mtm = True
                _ventana_puntas = (_bd0, _bd1)
                _tramo_mercado = (_bd0, _bd1, start_value, end_value)
                if str(moneda).lower() == "ars":
                    _pct_puntas_ars = _pct_en_pesos(
                        conn, _bd0, _bd1, start_value, end_value,
                        deposits, withdrawals)
        # El TWR del año, DESDE EL MISMO MOTOR que la sección Diagnóstico. Si los
        # dos números salieran de motores distintos volverían a contradecirse para
        # el mismo período — que es el defecto que este trabajo viene a cerrar.
        # `twr.curva_indexada` sólo encadena bordes en base de mercado; si no
        # alcanzan, devuelve None y abajo queda la composición contable de siempre.
        if broker_filter == "global":
            try:
                import twr as _twr
                # ⚠️ El borde de APERTURA del año cae ANTES de period_start (el
                # cierre del 31/12 anterior). Arrancar la ventana justo en
                # period_start lo dejaba afuera y el año se quedaba con un solo
                # punto → sin TWR, y volvía silenciosamente a la composición
                # contable. Se abre la ventana hacia atrás la misma tolerancia
                # que ya usa `_border_is_fresh` para aceptar un borde.
                # ⚠️ Abrir la ventana en `period_start − 5` no basta: `serie_medible`
                # toma TODOS los puntos que caen ahí y `curva_indexada` encadena
                # desde el más viejo, así que el % del año incorporaba los últimos
                # 4 días del año anterior. Con cron diario sano eso publicaba
                # −6,30% al lado de +US$20.315 de ganancia. El arranque tiene que
                # ser EXACTAMENTE el borde de cierre del período anterior — el
                # mismo que usa `bordes_mercado_periodo` para `delta_usd`, para
                # que el % y el monto describan la misma ventana.
                # ⚠️ Y EL BORDE TIENE QUE SER FRESCO. `fetch_snapshot_at_or_before`
                # camina hacia atrás hasta encontrar uno aceptable, así que cuando el
                # cierre del período anterior NO sirve —por ejemplo una foto
                # reconstruida mayormente al costo, que el guard de base rechaza— se
                # trae el anterior, que puede estar un mes antes. Medido: con el
                # cierre del 31/12 rechazado, el año 2026 arrancaba su TWR el 30/11
                # y publicaba "Año difícil — −26,4%" con delta_usd = US$0 y start ==
                # end: el porcentaje describía 13 meses y el monto 12. Es la misma
                # asimetría que `bordes_mercado_periodo` ya cierra con
                # `_border_is_fresh` 350 líneas más arriba; acá faltaba.
                _prev_dia = _dia_anterior(period_start)
                _snap_ini = (fetch_snapshot_at_or_before(
                    conn, uid, _prev_dia, accept=_twr.BORDE_PERIODO)
                    if _prev_dia else None)
                if _snap_ini is not None and not _border_is_fresh(
                        _snap_ini.get("date"), period_start, 1):
                    _snap_ini = None
                _desde = (str(_snap_ini["date"])[:10] if _snap_ini
                          else (datetime.strptime(period_start[:10], "%Y-%m-%d")
                                - timedelta(days=_BORDER_MAX_LAG_DAYS)).date().isoformat())
                _modo_twr = (_twr.MODO_ESTIMADO if modo == "estimado" else _twr.MODO_CERTERO)
                _moneda_twr = (_twr.MONEDA_ARS if str(moneda).lower() == "ars"
                               else _twr.MONEDA_USD)
                _c = _twr.curva_indexada(
                    conn, uid, _desde, period_end, modo=_modo_twr, moneda=_moneda_twr,
                    valor_live=(float(live_value) if year_is_current and live_value else None))
                # ⚠️ "hoy" NO ES UNA FECHA, Y EL ESTIMADO NUNCA CUBRÍA EL AÑO.
                # Con el valor vivo, el motor cierra la curva en un punto "hoy" y en
                # ESTIMADO lo usa como fin de la ventana (`ventana_hasta = "hoy"`;
                # el certero declara la fecha de su última foto). `_ventana_cubre`
                # no sabe leer "hoy": devolvía "no cubre" y el año en curso del
                # estimado no se publicaba NUNCA desde el motor. Caía al tramo
                # parcial —que además arrancaba el 1/1 y perdía el cierre del
                # 31/12—, y el inicio mostraba "Este año · desde el 31 de enero"
                # con enero afuera del número (reportado desde producción).
                # El "hoy" del motor es el día de hoy en Argentina.
                if _c.get("ventana_hasta") == "hoy":
                    _c = {**_c, "ventana_hasta": _hoy_iso()}
                _curva_anio = _c
                # ⚠️ EL TWR TIENE QUE CUBRIR EL PERÍODO QUE SE ESTÁ PUBLICANDO.
                #
                # Sin esta guarda, un usuario con mediciones sólo desde julio
                # recibía el +10,0% de julio-a-hoy junto al −US$7.000 del año
                # entero, los dos en el mismo hero (MonthCard.jsx:118 y :121), y
                # `basis_incomparable` no lo tapaba porque el año en curso ya
                # tenía su propio guard para otra cosa. El % y el monto tienen que
                # describir LA MISMA VENTANA o el % no se publica.
                # ⚠️ `ventana_desde/hasta`, NO `medido_desde/hasta`. Los segundos
                # son el primer y el último punto APTO de TODA la serie; el TWR
                # sólo cubre el tramo publicado. Con una foto medida suelta al
                # arranque del año —el último cierre del cron de diciembre antes
                # de que se cortara, forma común— el guard daba por cubierto el
                # año y publicaba el % de dos meses al lado del monto de doce.
                if (_c.get("twr") is not None
                        and _ventana_cubre(_c.get("ventana_desde"), _c.get("ventana_hasta"),
                                           period_start, period_end, year_is_current)):
                    year_twr_pct = round(_c["twr"] * 100, 2)
                    _basis = "mercado" if _c.get("base_del_twr") != "contable" else "contable"
                    _motor_publico = True
                    _ventana_medida = (_c.get("ventana_desde"), _c.get("ventana_hasta"))
                # ⚠️ EL MOTOR SE NEGÓ, Y ESO NO ES "NO HAY DATO": ES UNA DECISIÓN.
                #
                # `curva_indexada` devuelve twr=None exactamente cuando uno de sus
                # guards cortó — `leg_dudoso` (un salto ×3 sin flujo que lo explique),
                # 'cadena_implausible' (la contabilidad no cierra con la primera
                # medición), o un hueco de más de 45 días. Abajo, en el fallback de la
                # composición mensual, `year_twr_pct is None` se leía como "todavía no
                # tengo número" y se publicaba el contable igual: el guard no apagaba
                # el número, lo derivaba a la otra fuente.
                #
                # Medido sobre la copia de producción del 2026-08-16, año 2026: el
                # motor se niega para 37 usuarios y 12 de ellos recibían igual un
                # porcentaje del año en Reportes — uid 453 con +9.443,72 %, uid 441 con
                # +4.194,64 %, uid 329 con −200,12 % — mientras el Dashboard y Métricas
                # les muestran "—" con el motivo. La misma cuenta, dos pantallas, dos
                # respuestas incompatibles.
                elif _c.get("twr") is None:
                    _motor_nego = _c.get("motivo")
                    _motor_nego_texto = _c.get("motivo_texto")
            except Exception:
                log.exception("year_twr desde twr.curva_indexada fallo uid=%s", uid)
        # AUDIT B1: el retorno del año = composición GEOMÉTRICA de los retornos
        # mensuales (TWR encadenado), no un Modified Dietz único anual. Así el
        # anual coincide con lo que sugieren los meses y no depende del timing
        # de los aportes. El último mes del año en curso usa live como cierre.
        #
        # ⚠️ CON AGUJEROS EN EL MEDIO LA COMPOSICIÓN NO SE PUBLICA. Si a
        # `monthly_entries` le faltan meses entre el primero y el último, la
        # composición los saltea — o sea los cuenta como +0% — y el % termina
        # describiendo una ventana MÁS CORTA que `delta_usd`, que sí va de punta
        # a punta. Los dos van juntos en el mismo hero (MonthCard.jsx:118 y :121).
        # Medido: un año con filas sólo en enero y en el mes en curso publicaba
        # "+8,11%" al lado de "−US$7.000". Sin composición confiable queda el
        # Modified Dietz único del año, que cubre exactamente la misma ventana que
        # el monto. (Este agujero es anterior a este trabajo: origin/main da el
        # mismo 8,11 en el mismo escenario.)
        # El fallback contable corre JUSTO cuando la serie medida está rota, así
        # que también tiene que probar cobertura: no alcanza con que los meses sean
        # contiguos, tienen que ALINEAR con el período. Si la primera fila es de
        # julio, la composición describe medio año y `delta_usd` el año entero.
        _meses_con_fila = sorted(int(r["month"]) for r in rows) if rows else []
        _hay_agujero = bool(_meses_con_fila) and (
            len(_meses_con_fila) != (_meses_con_fila[-1] - _meses_con_fila[0] + 1))
        _cubre_el_periodo = bool(_meses_con_fila) and _ventana_cubre(
            f"{y:04d}-{_meses_con_fila[0]:02d}-01",
            _fin_de_mes_iso(y, _meses_con_fila[-1]),
            period_start, period_end, year_is_current)
        if _meses_con_fila:
            # Del cierre anterior al primer mes con fila hasta el cierre del último.
            # ⚠️ EN EL AÑO EN CURSO EL FINAL ES HOY, NO EL FIN DEL ÚLTIMO MES CON FILA.
            # La composición cierra su último mes con `cf = live_value` (el valor de
            # HOY), así que el % ya cubre hasta hoy. Si `monthly_entries` todavía no
            # tiene la fila del mes en curso —lo normal hasta que el mes cierra— el
            # último mes con fila es el ANTERIOR, y medir ahí el índice le descontaba
            # al benchmark hasta 30 días de mercado que el usuario sí vivió.
            _fin_comp = (_hoy_iso() if year_is_current
                         else _fin_de_mes_iso(y, _meses_con_fila[-1]))
            _ventana_comp = (
                _dia_anterior(f"{y:04d}-{_meses_con_fila[0]:02d}-01"), _fin_comp)
        if rows and not _hay_agujero and _cubre_el_periodo:
            comp = 1.0
            have_comp = False
            # Las patas de los pases de cada mes, para medir con ellas al costo
            # (`_flujos_al_costo`): un solo viaje a la base para todo el año.
            _pases_mes = (_patas_de_pase_del_periodo(conn, uid, broker_filter, period_start,
                                                     period_end, por_mes=True)
                          if _pases else {})
            for i, r in enumerate(rows):
                # Los STOCKS del mes se recomponen por pata, igual que en las
                # puntas del año (arriba). El GROUP BY suma sólo las filas que
                # EXISTEN, y `monthly_entries` es rala por broker: en todo mes en
                # que una pata no tiene fila, su capital desaparecía del factor
                # de ese mes y el Dietz mensual salía sobre una base incompleta.
                # Este es el CUARTO lugar con el mismo defecto — los otros tres
                # son fetch_monthly_entry, el fallback C-3 y las puntas del año.
                _m = int(r["month"])
                _py, _pm = _mes_anterior(y, _m)
                ci = (capital_vigente(conn, uid, _bs_year, _py, _pm)
                      if len(_bs_year) > 1 else None)
                if ci is None:
                    ci = float(r["capital_inicio"] or 0)
                cf = (capital_vigente(conn, uid, _bs_year, y, _m)
                      if len(_bs_year) > 1 else None)
                if cf is None:
                    cf = float(r["capital_final"] or 0)
                if i == len(rows) - 1 and year_is_current:
                    cf = float(live_value)
                    # AUDIT C-2: el mes vivo componía ci A COSTO contra cf MtM →
                    # el Dietz de ese mes concentraba TODO el fantasma (×1.8 en el
                    # TWR anual). ci desde el snapshot MtM del cierre anterior.
                    # AUDIT D-1: y sólo si ese cierre es una MEDICIÓN pegada al
                    # arranque del mes. Si no lo es, el factor de ese mes es el
                    # fantasma entero — se saltea (factor 1) en vez de propagarlo
                    # al TWR del año, y el año queda marcado como incomparable.
                    _ci_is_mtm = False
                    if broker_filter == "global":
                        _ms = f"{y:04d}-{int(r['month']):02d}-01"
                        # Idem: el cierre del mes ANTERIOR, no la foto del día 1.
                        _snap_m = snapshot_borde_apertura(conn, uid, _ms)
                        if _snap_m:
                            ci = float(_snap_m["total_value"])
                            _ci_is_mtm = True
                    # Variable LOCAL a propósito: el `continue` ya saca al mes
                    # vivo de la composición. Prender el flag del AÑO acá apagaba
                    # un año cuyo propio borde SÍ estaba medido — se perdía un
                    # delta_usd real punta a punta sólo porque el cron se cortó
                    # dentro del mes en curso.
                    # Con el arranque del mes ROTO, lo mismo: tampoco es un cierre
                    # medido, y componerlo contra el valor de hoy metía el agujero
                    # en el año (o lo salteaba callado como un 0 %).
                    if not _ci_is_mtm and (ci > 0 or _capital_roto(ci)):
                        _live_month_unmeasured = True
                        continue
                elif _capital_roto(ci):
                    # ⚠️ UN MES CERRADO QUE ARRANCA EN NEGATIVO ES UN MES ROTO. Su
                    # Dietz da None (denominador ≤ 0) y el bucle lo salteaba callado
                    # —contaba como 0 %— o, con aportes grandes, daba un % sobre
                    # una base que no existe. `leg_dudoso` no lo ve: sólo mide
                    # saltos desde un arranque positivo. Es la misma regla que las
                    # puntas del mes (`_capital_roto`), y el mes malo tumba el
                    # producto entero igual que cualquier otro mes dudoso.
                    _mes_dudoso = True
                    _mes_negativo = True
                _dep_m, _wit_m = float(r["deposits"] or 0), float(r["withdrawals"] or 0)
                # Las dos puntas del mes en la cadena al costo (todas, salvo el mes
                # vivo, que cierra con el valor de hoy): las patas de un pase, al costo.
                if not (i == len(rows) - 1 and year_is_current):
                    _dep_m, _wit_m = _flujos_al_costo(
                        _dep_m, _wit_m, _pases_mes.get(f"{y:04d}-{_m:02d}"))
                _flujo_mes = _dep_m - _wit_m
                # ⚠️ LA COMPOSICIÓN CONTABLE HEREDA LA COTA DE CORDURA DEL MOTOR.
                #
                # Este bucle multiplica los Dietz mensuales de `monthly_entries` sin
                # mirar si cada mes es creíble. Medido sobre la copia de producción
                # del 2026-08-16, año 2026: **33 usuarios recibían más de ±100 %** y
                # 7 más de ±1.000 %; el peor, uid 35, leía **+138.029 %** — su cadena
                # pasa de US$956 a US$1.076.715 en febrero con US$246 de depósitos.
                # El motor canónico corta ese leg (`leg_dudoso` → 'medicion_dudosa')
                # y no publica; acá se componía igual, porque el fallback nunca fue
                # revisado con el mismo criterio.
                #
                # Se usa la MISMA función, no una copia: si el umbral cambia, cambia
                # en los dos lados a la vez.
                try:
                    import twr as _twr_c
                    if _twr_c.leg_dudoso(ci, cf, _flujo_mes):
                        _mes_dudoso = True
                except Exception:
                    pass
                mp = _modified_dietz_pct(ci, cf, _flujo_mes)
                if mp is not None:
                    comp *= (1 + mp / 100.0)
                    have_comp = True
            # La composición mensual sale de monthly_entries: es CONTABLE. Si las
            # dos puntas del año ya quedaron en base de mercado, dejarla ganar
            # volvería a publicar lo realizado sobre costo (el "+3,6% anual" de
            # una cuenta derrumbada). Ahí manda el Dietz punta a punta de los
            # bordes medidos, que es `delta_pct_val`.
            # ⚠️ Y NO SE PUBLICA CUANDO EL MOTOR SE NEGÓ (ver arriba). La
            # composición mensual sale de `monthly_entries`, que para un mes cerrado
            # cumple `capital_final = capital_inicio + flujos + pnl_realized`: no sabe
            # nada del mercado, y menos que nada sabe de la foto rota que hizo cortar
            # al motor. Publicarla ahí es exactamente el número que las once rondas
            # anteriores vinieron a cerrar, entrando por la puerta de al lado.
            # Un solo mes que no se puede creer invalida el producto entero: la
            # composición es multiplicativa, así que el mes malo se propaga a todo
            # el año. Igual que en el motor, no se publica y se dice por qué.
            if _mes_dudoso and year_twr_pct is None:
                # Pisa por lo mismo que el guard de las puntas, más abajo: un
                # motivo de falta de datos no debe tapar a uno de datos rotos.
                _motor_nego = "medicion_dudosa"
                _motor_nego_texto = (_MOTIVO_ARRANQUE_NEGATIVO if _mes_negativo
                                     else _MOTIVO_MES_DUDOSO)
            if (have_comp and year_twr_pct is None and _basis != "mercado"
                    and _motor_nego not in MOTIVOS_DATO_ROTO and not _mes_dudoso):
                _comp_pct = round((comp - 1) * 100, 2)
                # ⚠️ ESTA COMPOSICIÓN ESTÁ EN DÓLARES, Y PISA UN NÚMERO QUE SÍ
                # ESTABA EN PESOS.
                #
                # `monthly_entries` lleva la contabilidad en dólares, así que el
                # producto de los Dietz mensuales es un retorno en dólares. Treinta
                # líneas más abajo pisa a `delta_pct` (la rama
                # `period_type == "year" and year_twr_pct is not None`) — que para
                # el selector en Pesos venía de `_pct_puntas_ars`, medido en
                # pesos. El selector decía Pesos y el número era el de dólares.
                #
                # MEDIDO sobre una cartera plana en dólares, un año con 100 % de
                # devaluación, S&P +2 % e inflación 50 %:
                #     publicaba   delta_pct 26,82 % en las DOS monedas
                #                 "el S&P te ganó por 77" · "la inflación por 23"
                #     la verdad   en pesos la cartera hizo +153,64 %, el S&P +104 %
                #                 → le ganó a los dos (+49,6 y +103,6)
                # Los dos veredictos invertidos, porque el benchmark SÍ se convertía
                # y el rendimiento no.
                #
                # SE CONVIERTE, NO SE RECALCULA — la regla de F5. Y componer al
                # final es EXACTO, no una aproximación: convertir cada mes con su
                # propia devaluación y multiplicar da lo mismo, porque las puntas
                # intermedias se cancelan (Π(1+rₘ)·(fxₘ₁/fxₘ₀) = Π(1+rₘ)·fx_fin/fx_ini).
                #
                # LAS PUNTAS SON LAS DE `_ventana_comp`, la ventana que esta
                # composición REALMENTE cubre — la misma que se le pasa al
                # benchmark del año. Usar el año calendario mediría el TC
                # de un tramo distinto del que mide el rendimiento, y entonces la
                # devaluación no se cancelaría contra la del índice.
                if str(moneda).lower() == "ars":
                    _comp_pct = _pct_comp_en_pesos(conn, _comp_pct, _ventana_comp)
                # Sin TC no se pisa: `delta_pct` se queda con `_pct_puntas_ars`,
                # que ya está en pesos. Degradar al número de la otra moneda sería
                # volver a publicar el defecto que esto cierra.
                if _comp_pct is not None:
                    year_twr_pct = _comp_pct
    elif broker_filter != "global":
        # AUDIT H-8 — day/week con filtro de broker: los snapshots son GLOBALES,
        # así que el delta por snapshots mostraba el movimiento de TODO el
        # portfolio como si fuera del broker (WeekCard "Binance +$1.500" cuando
        # Binance estuvo flat y subió Balanz), y unrealized = delta_global −
        # realized_broker mezclaba universos. Solo el realized es medible
        # per-broker sub-mensual → delta = realized, % = None (patrón B4/B10).
        dw_incomplete = True
    else:
        # week / day (global): snapshots para start/end
        # AUDIT D-1: el borde de arranque tiene que ser un cierre MEDIDO, igual
        # que en mes/año. Sin esto, día y semana agarraban la MISMA fila que el
        # guard del mes acababa de rechazar (la que el import fabricó al costo) y
        # republicaban el fantasma entero: con el caso real, el mes mostraba "—" y
        # un click más allá la semana decía "perdiste US$127.486 (−63,4%)".
        # Ojo: los dos escapes de más abajo NO lo cubren — start_value > 0, y el
        # gap entre bordes da 0 porque snap_start y snap_end son la misma fila.
        _dw_lag = 2 if period_type == "day" else 5
        snap_start = fetch_snapshot_at_or_before(conn, uid, period_start, mtm_only=True)
        if snap_start and not _border_is_fresh(snap_start.get("date"), period_start,
                                               max_lag_days=_dw_lag):
            snap_start = None
        _dw_start_mtm = snap_start is not None   # arranque = un cierre MEDIDO y fresco
        _sin_medicion_previa = False
        _arranque_fabricado = False   # la fila cruda la escribió el import
        if snap_start is None:
            # Sin borde medido: la fila cruda sirve para el net_deposited (es un
            # stamp de flujos, no una valuación), pero no para restarle el valor
            # de mercado de hoy.
            snap_start = fetch_snapshot_at_or_before(conn, uid, period_start)
            _arranque_fabricado = _fila_fabricada_por_el_import(conn, uid, snap_start)
            if snap_start and float(snap_start.get("total_value") or 0) > 0:
                basis_incomparable = True
            elif snap_start:
                # Fila cruda en 0 o menos: no prende el guard de arriba. Si la
                # fabricó el import, su estampa es la de él (SIN capital semilla) y
                # restarla tampoco mide nada. Medido: semilla de 10.000 retirada en
                # julio (fila del 31/7 en 0, estampa −10.000), 20.000 nuevos en
                # septiembre → "Semana: −US$ 9.500 · Aportaste US$ 30.000". Va por
                # las anclas de la cadena, igual que sin ninguna fila. (Una foto
                # del cron en 0 es una medición de una cuenta vacía, con su estampa
                # bien: ésa sigue como estaba.)
                _sin_medicion_previa = _arranque_fabricado
            else:
                _sin_medicion_previa = True
        snap_end = fetch_snapshot_at_or_before(conn, uid, period_end)
        start_value = float(snap_start["total_value"]) if snap_start else 0.0
        _dw_current = live_value is not None and is_period_current(
            period_type, period_start, period_end, today=today)
        if _dw_current:
            end_value = float(live_value)
        else:
            end_value = float(snap_end["total_value"]) if snap_end else start_value
        # Las dos puntas A MERCADO y sus fechas, para el resultado en pesos. El
        # arranque tiene que ser un cierre medido y el cierre, el valor vivo o una
        # foto también medida (la fila cruda de `snap_end` puede ser la que el
        # import fabricó al costo). Si después `start_value` cambia (la rama de las
        # anclas lo reemplaza por el capital de la cadena), el chequeo del final lo
        # descarta: no son más las puntas que se anotaron.
        if _dw_start_mtm and snap_start is not None:
            if _dw_current:
                _tramo_mercado = (str(snap_start["date"])[:10], _hoy_p,
                                  start_value, end_value)
            elif snap_end is not None:
                _se_m = fetch_snapshot_at_or_before(
                    conn, uid, period_end, mtm_only=True, require_positive=False)
                if _se_m and str(_se_m["date"])[:10] == str(snap_end["date"])[:10]:
                    _tramo_mercado = (str(snap_start["date"])[:10],
                                      str(snap_end["date"])[:10],
                                      start_value, end_value)
        # flows sub-mensuales vía net_deposited de los snapshots (descuenta
        # aportes/retiros para que no se cuenten como P&L del período).
        start_netdep = float(snap_start["net_deposited"] or 0) if snap_start else 0.0
        if _dw_current:
            # AUDIT B5/B7: net_deposited CANÓNICO con baseline, misma convención
            # que el snapshot de inicio (compute_net_deposited). Antes: SUM sin
            # baseline → flows desfasados por capital_inicio → delta_usd inflado.
            # Snapshots son globales → usamos 'global' para que start y end matcheen.
            from snapshots_job import compute_net_deposited_db
            end_netdep = compute_net_deposited_db(conn, uid, broker_filter='global', include_baseline=True)
        else:
            # AUDIT B12: net_deposited NULL → usar start_netdep (no 0, que daría
            # flows negativos falsos → ganancia fantasma).
            end_netdep = float(snap_end["net_deposited"]) if (snap_end and snap_end["net_deposited"] is not None) else start_netdep
        # ⚠️ SIN NINGUNA FOTO ANTES DEL ARRANQUE, EL "0" DE ARRIBA NO ES UN DATO.
        # El guard de D-1 de más arriba sólo se enciende si EXISTE una fila cruda
        # antes del arranque. Cuando no hay ninguna, `start_value` y `start_netdep`
        # quedan en 0 y todo el capital que la cuenta ya tenía entra como "aporte
        # del período": la resta vuelve a ser costo-vs-mercado de la vida entera.
        # Medido el 2026-10-01 con el caso real (cadena desde octubre, la única
        # fila la fabricó el import el 30/9, adentro de la semana 28/9–4/10): el
        # mes y el día decían "sin base" y la semana "Semana: −US$ 127.486", con
        # US$ 201.250 de "aportes". Y no sólo el día 1: una cuenta cuyo capital de
        # arranque del mes es de 10.000 al costo, que vale 12.000 y todavía no tiene
        # ninguna foto, leía "Día: +US$ 2.000" y "Semana: +US$ 2.000".
        # Mismo criterio y misma base que el mes (`_basis_is_incomparable` contra el
        # capital de la cadena al arrancar el mes): tapa sólo si el capital previo
        # sin medir pesa; una cuenta que entró con plata nueva dentro del período
        # sigue midiendo igual que antes.
        #
        # ⚠️ EN EL PERÍODO EN CURSO HAY DOS ANCLAS: EL MES DEL ARRANQUE Y EL DE HOY.
        # La cadena sabe el capital al arrancar cada mes, no el del lunes, y cada
        # ancla sola se equivoca en un caso real de la semana que cruza de mes:
        # · sólo el mes del lunes: 100.000 en septiembre, retiro de 95.000 el 10/9 y
        #   100.000 nuevos el 2/10 → el lunes había 5.000, el mes y el día
        #   publicaban y la semana decía "sin base" (miraba los 100.000 del 1/9);
        # · sólo el mes de hoy: el que se registró el 29/9 con plata nueva veía su
        #   primera semana "sin base" (el 1/10 esa plata ya figura como capital).
        # Se publica si UNA ancla lo permite. Si las dos lo permiten, sólo si dan la
        # misma cuenta (el mes del arranque no tuvo flujos ni resultado): si no,
        # la diferencia es justo lo que pasó entre el 1 del mes y el lunes, o entre
        # el lunes y fin de mes, y la cadena no sabe cuál de las dos. Medido: el que
        # entró el 29/9 con 10.000, ganó 500 en septiembre y metió 200.000 el 2/10
        # leía "+US$ 500 sobre un capital inicial de US$ 10.500" con la de hoy,
        # cuando el lunes la cuenta no existía.
        #
        # ⚠️ Y SE MIDE DESDE EL CAPITAL QUE EL ANCLA VALIDÓ, NO DESDE LO APORTADO.
        # El ancla decide con el capital (incluye la ganancia que quedó adentro);
        # publicar `valor − lo aportado` metía esa ganancia histórica en la semana:
        # septiembre con +50.000 realizados y un retiro de 145.000, 100.000 nuevos en
        # octubre → "Semana: +US$ 51.000" y el mismo +51.000 en el día, al lado de
        # un mes que decía +1.000. Es la misma cuenta que hace el mes sin borde
        # medido: `valor − capital_inicio − flujos del mes`.
        #
        # ⚠️ UN PERÍODO PASADO SIN NINGUNA FOTO PREVIA NO SE PUBLICA, SALVO LA CUENTA
        # NUEVA (`_cuenta_nueva_con_cierre_del_cron`). Es siempre UNA sola semana por
        # cuenta: la de su primera foto (un día pasado no puede caer acá: sin foto en
        # el arranque tampoco la hay en el cierre). Su cierre es
        # una foto, y la cadena —mensual— no sabe qué flujos entraron antes o
        # después de ella: medido, un aporte del 20/10 entraba en la semana del 28/9
        # vista después ("Semana: +US$ 100.000"), y medir desde lo aportado
        # devolvía la ganancia histórica ("+US$ 51.000 · Aportaste US$ 55.000" para
        # una semana que, vista en curso, daba +1.000). Mientras está en curso sí se
        # mide (los flujos de hoy no pueden ser posteriores al cierre).
        #
        # ⚠️ CON CAPITAL 0, LAS COTAS DEL MES; NEGATIVO, NUNCA (`_ancla_permite_publicar`).
        # `_basis_is_incomparable` no tiene nada que medir ahí, y el mes se apoya en
        # dos cotas más que día y semana no tenían: sin flujos no hay resultado, y
        # un valor que supera `SALTO_MAX_VECES` lo aportado es plata que la
        # contabilidad no registra. Sin ellas, el que cargó posiciones por 12.000
        # sin registrar aportes leía "Semana: +US$ 12.100" — la cartera entera.
        #
        # LO QUE ESTO NO RESUELVE (es igual que antes del arreglo): un aporte del
        # mismo mes pero ANTERIOR al período, sin ninguna foto que lo ubique, se
        # trata como plata nueva del período. La cadena no tiene la fecha; para el
        # que se registró esta semana eso es lo correcto, para el que importó tarde
        # no, y desde acá no hay cómo distinguirlos.
        deposits = max(0.0, end_netdep - start_netdep)
        withdrawals = max(0.0, start_netdep - end_netdep)
        _flujos_cadena = None
        # Los meses que toca el período y su capital al arrancar: UNA sola cuenta,
        # que usan las dos ramas de abajo (la de las anclas y la de la cartera en 0).
        # Con la cadena rota en CUALQUIERA de esos meses no se mide (`_capital_roto`):
        # tenerlo en una sola rama dejaba a la otra diciendo "sin grandes
        # movimientos" al lado de un día y un mes "capital negativo".
        _meses, _caps, _cadena_rota = [], {}, False
        if _sin_medicion_previa:
            from fechas import hoy_art_date
            _meses = _meses_que_toca(period_start, period_end, _dw_current,
                                     (today or hoy_art_date()).isoformat())
            _caps = {ym: _capital_al_arrancar_el_mes(conn, uid, *ym) for ym in _meses}
            _cadena_rota = any(_capital_roto(c) for c in _caps.values())
        # (Menos de un dólar al cierre es una cartera vacía con polvo —restos de
        # cripto de US$ 0,03—: va por la rama de la cartera en 0, con la misma
        # tolerancia que el capital y los flujos de ahí abajo.)
        if _sin_medicion_previa and end_value >= 1:
            _flujos_cadena = _flujos_de_la_cadena(conn, uid, period_start, period_end,
                                                  _dw_current)
            _medible = None
            if _dw_current:
                # En curso, cada mes que toca es un ancla (el de hoy primero).
                _permiten = []
                for _y, _m in _meses:
                    _desde = max(period_start, f"{_y:04d}-{_m:02d}-01")
                    _f = (_flujos_cadena if _desde == period_start else
                          _flujos_de_la_cadena(conn, uid, _desde, period_end, _dw_current))
                    _cap = _caps[(_y, _m)]
                    if _ancla_permite_publicar(_cap, _f, end_value):
                        _permiten.append((_cap, _f))
                if len(_permiten) == 1 or (len(_permiten) == 2 and _misma_cuenta(*_permiten)):
                    _medible = _permiten[0]
            elif _cuenta_nueva_con_cierre_del_cron(conn, uid, period_start, snap_end,
                                                   end_value, end_netdep):
                # Período pasado de una cuenta NUEVA: el arranque es 0 de verdad y
                # la estampa del cierre la escribió el cron (exacta, diaria). Sin
                # esto, la primera semana de cada usuario en prueba mostraba su
                # número mientras corría y "sin base" desde el lunes siguiente.
                # Se mide como antes: valor − lo aportado según la estampa.
                _medible = (0.0, {"dep": deposits, "ret": withdrawals})
            if _cadena_rota:
                # Si la cadena está rota en CUALQUIERA de los meses que toca el
                # período, no se mide, aunque la otra ancla lo permitiera: es la
                # regla de `_capital_roto` ("lo único honesto es no medir"). Medido:
                # octubre arrancando en −1,5 y septiembre midiendo → "Semana: +US$
                # 2.000" al lado de un día y un mes de octubre "capital negativo".
                _medible = None
            if _medible is None:
                basis_incomparable = True
                if _cadena_rota:
                    # La causa real, como en el mes: no falta un cierre a mercado,
                    # sobra un capital que no puede existir.
                    _motor_nego_texto = _MOTIVO_ARRANQUE_NEGATIVO
            else:
                # El arranque sigue sin medir: se publica el monto (con el error
                # acotado por la tolerancia del guard) y no un %.
                dw_incomplete = True
                start_value = _medible[0]
                deposits, withdrawals = _medible[1]["dep"], _medible[1]["ret"]
        elif _sin_medicion_previa and (snap_start is not None or snap_end is not None
                                       or _dw_current):
            # Cartera en 0 al cierre sin medición de arranque: el `end_value > 0` de
            # arriba la dejaba pasar a la resta de estampas, y la del import va SIN
            # semilla. Medido: cuenta vaciada en julio que no se movió → "Semana:
            # −US$ 10.000 · Aportaste US$ 10.000"; y con la PRIMERA fila de la
            # cuenta adentro de la semana (la del import del 30/9 en 0, estampa
            # −201.119) → "Semana: +US$ 201.119 · Retiraste US$ 201.119". Si la
            # cadena no tiene capital ni flujos en el período, no pasó nada; si
            # tiene, no se mide. Los flujos se miran del mes ENTERO —también los
            # posteriores al período—, a propósito: un aporte del 20/9 hace que el
            # 15/9 diga "sin base" en vez de "sin movimientos", el lado seguro.
            # (Sin ninguna fila hasta el cierre y fuera del período en curso no
            # entra: es un período anterior a la historia de la cuenta, y ahí no
            # hay nada que decir.)
            _f0 = _flujos_de_la_cadena(conn, uid, period_start, period_end, _dw_current)
            _cap0 = _caps[(int(period_start[:4]), int(period_start[5:7]))]
            # Tolerancia de un dólar, como `_misma_cuenta`: un residuo de redondeo
            # de la cadena (capital 0,004) no es capital.
            # Y una cadena ROTA en cualquiera de los meses tampoco es "no pasó nada":
            # no se sabe cuánto valía la cartera, así que no se puede afirmar que no
            # se movió (con −10.000 decía "sin grandes movimientos").
            if (not _cadena_rota and _cap0 < 1
                    and abs(_f0["dep"]) < 1 and abs(_f0["ret"]) < 1):
                start_value, deposits, withdrawals = 0.0, 0.0, 0.0
            else:
                basis_incomparable = True
                _flujos_cadena = _f0
                if _cadena_rota:
                    _motor_nego_texto = _MOTIVO_ARRANQUE_NEGATIVO
        if basis_incomparable and (snap_start is None or _arranque_fabricado):
            # ⚠️ SIN BASE Y SIN UNA ESTAMPA DE ARRANQUE CREÍBLE, LOS FLUJOS SALEN DE
            # LA CADENA. La resta de estampas sólo es un flujo cuando las dos las
            # escribió el mismo escritor; acá el arranque es una fila del import
            # (estampa SIN capital semilla) o no existe, y la diferencia publicaba
            # el capital entero como "Aportaste US$ 201.250 en el período". Se
            # publican los aportes y retiros que la cadena puede ubicar adentro del
            # período, y ningún otro. Con una foto del cron vieja de arranque la
            # resta sí vale (las dos estampas son del cron) y se deja como estaba.
            if _flujos_cadena is None:
                _flujos_cadena = _flujos_de_la_cadena(conn, uid, period_start,
                                                      period_end, _dw_current)
            deposits = _flujos_cadena["dep_seguro"]
            withdrawals = _flujos_cadena["ret_seguro"]
        # AUDIT B4/B10: sin snapshot de inicio (start_value=0 con cartera real) el
        # retorno es inmedible → marcamos incompleto (delta_pct=None) en vez de un
        # % disparatado. Igual si la ventana entre bordes es demasiado grande.
        if start_value <= 0 and end_value > 0:
            dw_incomplete = True
        if snap_start and snap_end:
            try:
                _gap = (datetime.strptime(snap_end["date"], "%Y-%m-%d")
                        - datetime.strptime(snap_start["date"], "%Y-%m-%d")).days
                if (period_type == "day" and _gap > 4) or (period_type == "week" and _gap > 10):
                    dw_incomplete = True
            except (ValueError, TypeError, KeyError):
                pass
        # Sin foto de arranque (la cuenta nació en el período, o el capital previo
        # entra en la tolerancia del guard) el tramo igual es de mercado: el cierre
        # es el valor vivo o una foto MEDIDA del cron. Ver `_tramo_sin_foto_de_arranque`.
        if _tramo_mercado is None and not basis_incomparable:
            if _dw_current:
                _tramo_mercado = _tramo_sin_foto_de_arranque(
                    basis_incomparable, start_value, end_value, _hoy_p)
            elif snap_end is not None:
                _se_m2 = fetch_snapshot_at_or_before(
                    conn, uid, period_end, mtm_only=True, require_positive=False)
                if _se_m2 and str(_se_m2["date"])[:10] == str(snap_end["date"])[:10]:
                    _tramo_mercado = _tramo_sin_foto_de_arranque(
                        basis_incomparable, start_value, end_value,
                        str(snap_end["date"])[:10])

    # Con las dos puntas en la cadena al costo, las patas de un pase entre brokers
    # cuentan a su costo para el rendimiento (`_flujos_al_costo`); `deposits` y
    # `withdrawals` (lo que se publica) no cambian.
    _dep_rend, _wit_rend = deposits, withdrawals
    if _pases and _basis != "mercado" and not _start_is_mtm and not _fin_vivo:
        _dep_rend, _wit_rend = _flujos_al_costo(deposits, withdrawals, _pases)
    flows = _dep_rend - _wit_rend
    delta_usd = end_value - start_value - flows
    delta_pct_val = _modified_dietz_pct(start_value, end_value, flows)
    delta_pct = round(delta_pct_val, 2) if delta_pct_val is not None else None
    # ⚠️ Y LA CADENA CONTABLE TAMBIÉN, QUE ES LA VÍA MAYORITARIA.
    #
    # Arriba se convirtieron las ramas que miden a mercado, pero
    # `bordes_mercado_periodo` sólo consigue las dos puntas en 12 de 670 usuarios:
    # casi todos los meses publicados salen del Dietz punta a punta de
    # `monthly_entries`, en dólares. Con sólo aquello arreglado, el calendario en
    # Pesos seguía mostrando ENE–JUN idénticos a los de dólares y AGO convertido —
    # el mismo defecto, una vía más adentro.
    #
    # Las fechas de un leg contable son las del propio período: `capital_inicio` es
    # el cierre del mes anterior y `capital_final` el del último día. Es el mismo
    # par de puntas que el motor usa para sus legs contables, que también son
    # mensuales.
    # `end_value > 0` alcanza como condición: con `start_value` en 0 la conversión
    # es igual de válida (0 × TC sigue siendo 0) y exigir un arranque positivo
    # dejaba a esos usuarios viendo EL MISMO número en pesos y en dólares — que es
    # exactamente el defecto que este bloque viene a cerrar.
    if (_pct_puntas_ars is None and str(moneda).lower() == "ars"
            and period_type in ("month", "year")
            and (start_value > 0 or end_value > 0)):
        _d0c = _dia_anterior(period_start)
        _d1c = period_end
        # Las MISMAS fechas que el monto en pesos de la pantalla (`puntas_desde/hasta`) cuando el tramo
        # es de mercado: el % y el monto salen de las mismas patas, no de dos ventanas distintas (el
        # mes en curso arranca en la foto de hasta unos días antes y cierra hoy, no el último día).
        if (_tramo_mercado is not None
                and abs(_tramo_mercado[2] - start_value) < 1e-9
                and abs(_tramo_mercado[3] - end_value) < 1e-9):
            _d0c = _tramo_mercado[0] or _d0c
            _d1c = _tramo_mercado[1] or _d1c
        if _d0c:
            _pct_puntas_ars = _pct_en_pesos(
                conn, _d0c, _d1c, start_value, end_value,
                _dep_rend, _wit_rend)
    # El punta-a-punta en pesos. Va ACÁ y no más abajo a propósito: si el motor o
    # la composición tienen un número mejor, ésos pisan igual — ya vienen en la
    # moneda pedida.
    if _pct_puntas_ars is not None:
        delta_pct = _pct_puntas_ars
    # AUDIT B1: el año usa la composición geométrica de meses (si está disponible),
    # no el Modified Dietz único anual (que diverge cuando hay aportes).
    # AUDIT D-1: `year_twr_pct` compone los meses del año, pero si el mes vivo se
    # salteó por falta de borde medido, esa composición es de un año INCOMPLETO
    # presentada como la del año. Con el borde del año sí medido, el Dietz punta
    # a punta es el número honesto — caemos a él en vez de publicar el parcial.
    # El mes medido por el motor canónico gana sobre el Dietz de la contabilidad:
    # es el MISMO número que muestra Métricas para esa ventana.
    if period_type == "month" and month_twr_pct is not None:
        delta_pct = month_twr_pct
        if month_twr_usd is not None:
            delta_usd = month_twr_usd
    # La ventana que el benchmark tiene que respetar. Se decide ACÁ, pegada a la
    # línea que elige el número: si se decidiera aparte, las dos podrían separarse
    # con cualquier cambio futuro y nadie se enteraría.
    _bench_ventana = None
    if period_type == "year":
        if year_twr_pct is not None and not _live_month_unmeasured:
            delta_pct = year_twr_pct
            _bench_ventana = (_ventana_medida if _ventana_medida[0]
                              else _ventana_comp)
        else:
            _bench_ventana = _ventana_puntas
    # AUDIT B4/B10 + C-3/H-8: período sin base confiable (día/semana con huecos,
    # broker-filter sub-mensual, mes en curso sin historia) → % None, no un
    # número engañoso.
    if dw_incomplete:
        delta_pct = None

    # Para day/week, el unrealized del período = todo el delta que no es
    # realized (las posiciones abiertas se movieron en su mark-to-market).
    # monthly_entries trae unrealized directo; day/week lo derivamos.
    if period_type in ("day", "week"):
        if broker_filter != "global":
            # AUDIT H-8: solo el realized es del broker; sin snapshots per-broker
            # el MtM sub-mensual no es medible → delta = realized, unrealized 0.
            delta_usd = realized
            unrealized = 0.0
        else:
            unrealized = delta_usd - realized

    cum_aportado = fetch_cum_deposits_until(conn, uid, period_end, broker_filter)
    delta_pct_over_contrib = (
        (delta_usd / cum_aportado) * 100 if cum_aportado > 0 else None
    )

    # AUDIT D-1: base incomparable (start contable vs end a mercado). Va acá, al
    # FINAL, cuando ya no queda nada que derivar: tapar sólo el % dejaba el monto
    # ("P&L del mes −US$127.486" con 0 operaciones cerradas), y taparlo antes
    # dejaba a `delta_pct_over_contrib` publicando un "+0,0% sobre aportado"
    # calculado desde el 0 fabricado — un número inventado más creíble que el
    # anterior, no menos.
    #
    # Y NO lo reemplazamos por `realized + unrealized`: `unrealized` de
    # monthly_entries es el latente ACUMULADO desde que se compró cada activo
    # (lo postea el navegador en /api/monthly/sync-unrealized), no la variación
    # del período. Sin base comparable lo honesto es no publicar el número, no
    # publicar otro. El frontend muestra "—" y explica por qué.
    # ⚠️ Y EL MISMO TRATO CUANDO EL MOTOR SE NEGÓ. `basis_incomparable` cubre una
    # sola forma de no poder medir (las dos puntas en bases distintas). Cuando lo
    # que corta es un guard del motor —una foto que salta ×3 sin flujo, una
    # contabilidad que no cierra con la primera medición—, el `delta_pct` del año
    # seguía saliendo por la otra puerta: el Dietz punta a punta de la cadena
    # contable, que en el uid 35 de producción daba **+138.029 %** (su cadena pasa
    # de US$1 a US$1.583.492 en el año, con un salto de US$956 a US$1.076.715 en
    # febrero contra US$246 de depósitos). Bloquear sólo `year_twr_pct` no
    # alcanzaba: el número entraba igual.
    #
    # Va en el MISMO lugar que `basis_incomparable` y por el mismo motivo: al
    # final, cuando ya no queda nada que derivar de él.
    # ⚠️ LA MISMA COTA, TAMBIÉN EN LAS PUNTAS.
    #
    # El bloque de arriba corta cuando la COMPOSICIÓN mes a mes encontró un mes
    # increíble. Pero esa composición vive dentro de `if rows and not
    # _hay_agujero and _cubre_el_periodo`: al usuario cuya contabilidad tiene un
    # hueco no se le compone nada, `year_twr_pct` queda en None — y entonces
    # publica el Dietz punta a punta, que nadie revisó. Medido sobre la copia de
    # producción del 2026-08-16: el uid 659 leía **+70.683 %** con
    # `start_value = 0`, US$113,87 de flujo neto y US$40.359 de valor final. El
    # 707× no es rendimiento: es el cociente contra el medio-flujo de Dietz.
    #
    # Con v0 = 0 `leg_dudoso` no puede medir un ratio (no hay contra qué), así que
    # acá el capital de arranque es el flujo mismo: si el valor final lo supera
    # por más de `SALTO_MAX_VECES`, el dinero apareció de un lugar que la
    # contabilidad no registra. Mismo umbral que el motor, importado de él y no
    # copiado, para que siga habiendo una sola cota.
    #
    # ⚠️ Y CON v0 NEGATIVO NO HAY NADA QUE MEDIR (`_capital_roto`). Por eso la
    # cota ya no exige un `delta_pct`: con arranque negativo el Dietz da None
    # (denominador ≤ 0), esta cota se salteaba, y el MONTO salía igual. Medido en
    # un mes cerrado: arranque −5.000, cierre −3.000 → "Mes: +US$ 2.000".
    if (not _motor_publico and period_type in ("month", "year") and _basis != "mercado"
            and (delta_pct is not None or _capital_roto(start_value))):
        try:
            import twr as _twr_p
            # `leg_dudoso` PRIMERO Y SIEMPRE, también con v0 = 0: su chequeo de
            # 'desborde' (el Dietz tocando su piso de −1) no necesita un v0
            # positivo, y es el único que caza el caso contrario al salto. Medido:
            # el uid 176 publicaba **−199,28 %** — imposible como retorno, el piso
            # es −100 % — con v0 = 0, US$2.333.425 de depósitos y US$8.330 de valor
            # final. Saltearlo cuando v0 = 0 dejaba pasar toda esa familia.
            _punta_dudosa = ("arranque_negativo" if _capital_roto(start_value)
                             else _twr_p.leg_dudoso(start_value, end_value, flows))
            if not _punta_dudosa and start_value <= 0 and end_value > 0:
                # Y con v0 = 0 hace falta ADEMÁS el chequeo del salto, que
                # `leg_dudoso` no puede hacer: sin capital de arranque no hay
                # ratio, así que el capital de arranque es el flujo mismo.
                _aportado = max(flows, 0.0)
                if _aportado <= 0 or (end_value / _aportado) > _twr_p.SALTO_MAX_VECES:
                    _punta_dudosa = "salto"
            if _punta_dudosa:
                # PISA, no cede el paso: `_motor_nego` puede venir con un motivo
                # de FALTA de datos ("importado_sin_mediciones"), que no está en
                # MOTIVOS_DATO_ROTO y por lo tanto no corta. Con un `or` acá, el
                # uid 632 seguía publicando **+30.696 %** (US$0 → US$1.140.083
                # con US$7.380 de aportes) sólo porque ya tenía escrito otro
                # motivo, más benigno. Datos ROTOS mandan sobre datos AUSENTES:
                # el primero decide que no se publica.
                _motor_nego = "medicion_dudosa"
                _motor_nego_texto = (_MOTIVO_ARRANQUE_NEGATIVO
                                     if _punta_dudosa == "arranque_negativo"
                                     else _MOTIVO_PUNTAS_DUDOSAS)
        except Exception:
            pass
    if (_motor_nego in MOTIVOS_DATO_ROTO) and not _motor_publico:
        delta_pct = None
        delta_usd = 0.0
        delta_pct_over_contrib = None
        # ⚠️ Y SE ENCIENDE `basis_incomparable`, que es el interruptor que el
        # FRONTEND ya sabe leer. Sin esto el guard se anulaba a sí mismo por el
        # camino que el propio AUDIT D-1 documenta doce líneas más abajo:
        # `delta_usd = 0` + sin trades = `isFlat` en MonthCard → el período que no
        # se puede medir se publicaba como "Sin movimientos", que afirma que no
        # pasó nada. Es el mismo estado ("no hay resultado publicable") y merece
        # la misma UI; lo que cambia es el POR QUÉ, y ese viaja en
        # `motor_motivo_texto`, que el headline usa en lugar del genérico.
        basis_incomparable = True
    if basis_incomparable:
        delta_pct = None
        delta_usd = 0.0
        delta_pct_over_contrib = None
        if period_type in ("day", "week"):
            # Acá `unrealized` es derivado del delta (línea de arriba), o sea el
            # fantasma con otro nombre. En `month` viene de monthly_entries y es
            # un dato propio, así que ese se respeta.
            unrealized = 0.0

    # ⚠️ DE QUÉ TIPO ES `delta_usd`, Y SU RESULTADO EN PESOS (PeriodMetrics.medicion).
    #
    # Va ACÁ, cuando `delta_usd` ya es el que se publica: arriba se arma de cuatro
    # maneras (resta de puntas a mercado, resta de la cadena al costo, delta del
    # motor mensual, realizado de un broker filtrado) y la pantalla en Pesos no
    # tiene cómo distinguirlas mirando los números — lo intentó con la identidad
    # `delta == fin − inicio − flujos` y se equivocó en las dos direcciones (el
    # costo cumple la identidad por construcción; el motor no la cumple y no es
    # costo). El servidor sí sabe por qué rama pasó.
    #
    # Sólo se afirma 'mercado' si las puntas que se anotaron son las MISMAS que
    # quedaron al final: una rama posterior que cambie `start_value` o `end_value`
    # (el capital de la cadena en las anclas de día/semana, el arranque pisado en
    # el mes en curso) deja de medir el tramo anotado, y ahí el resultado cae a
    # 'costo' en vez de convertir con las fechas equivocadas. (Hoy ninguna rama lo
    # dispara, por eso no tiene una prueba que lo ejecute: queda de seguro para la
    # rama que se agregue mañana.)
    _medicion = "costo"
    _delta_ars = None
    _tramo_ars = None
    _puntas = (None, None)
    if period_type in ("day", "week") and broker_filter != "global":
        _medicion = "realizado"
    elif basis_incomparable:
        pass
    elif (period_type == "month" and month_twr_pct is not None
          and month_twr_usd is not None and _tramo_motor is not None):
        _medicion = "motor"
        _m0, _m1, _mv0, _mv1, _mflujo = _tramo_motor
        _tramo_ars = (_m0, _m1, _mv0, _mv1, max(_mflujo, 0.0), max(-_mflujo, 0.0))
    elif (_tramo_mercado is not None
          and abs(_tramo_mercado[2] - start_value) < 1e-9
          and abs(_tramo_mercado[3] - end_value) < 1e-9):
        _medicion = "mercado"
        # Las fechas de las dos fotos, para que la pantalla ponga cada punta a SU
        # dólar. El monto en pesos de este tipo lo arma ella: sabe los pesos que de
        # verdad entraron (el servidor sólo conoce un dólar medio para los aportes).
        _puntas = (_tramo_mercado[0], _tramo_mercado[1])
    # El MONTO en pesos lo publica el servidor sólo donde la pantalla no tiene con
    # qué armarlo: el motor mensual mide OTRA ventana que start/end_value.
    if _tramo_ars is not None and str(moneda).lower() == "ars":
        _delta_ars = _delta_en_pesos(conn, *_tramo_ars)

    # AUDIT D-2: `benchmark_return_for_period` devuelve el retorno PROPIO del
    # benchmark. Antes se guardaba tal cual en un campo llamado `vs_sp500_pct` y
    # nunca se le restaba el retorno de la cartera: la narrativa leía ese número
    # como si fuera la diferencia y publicaba "Quedaste 2.5 puntos por encima del
    # S&P 500" en un mes de −63,4% (el exceso real era −65,9pp). Ahora el retorno
    # del benchmark va a su propio campo y `vs_*_pct` es el EXCESO, que es lo que
    # el nombre promete y lo que ya asumían el frontend (`Reports.jsx`,
    # `MonthCard.jsx`, `demo.js`) y `ai/builders/reports.py`.
    # ⚠️ EL BENCHMARK DEL AÑO SE MIDE EN LA VENTANA QUE EL MOTOR MIDIÓ.
    # `_ventana_medida` es "del 3 de marzo al 11 de septiembre" cuando eso es lo
    # que el TWR cubre; el año calendario sería otra pregunta. Para mes/día/semana
    # va `None` y el camino de abajo es el de siempre, intacto.
    # En PESOS el índice de precio se pasa a pesos con el TC de cada punta, igual
    # que hace la sección Performance (`performance._en_pesos`). Sin esto, un S&P
    # en dólares comparado contra una cartera medida en pesos le esconde la
    # devaluación — y la devaluación es justamente lo que separa las dos monedas.
    #
    # ⚠️ EL MES TAMBIÉN (F6). La conversión nació para el año y al mes le faltaba,
    # así que con el selector en Pesos la tarjeta mensual restaba un `delta_pct`
    # que YA lleva la devaluación adentro (lo pisa `_pct_puntas_ars`)
    # menos un S&P que no. MEDIDO por `compute_metrics_for_period`, sobre una
    # cartera 100 % en dólares y PLANA, 20 % de devaluación y un S&P de +2 %:
    # publicaba "vs S&P 500 · +18,0 pp · le ganaste" donde la verdad es −2,4.
    # Los 18 puntos eran la devaluación, que esa cartera nunca ganó.
    #
    # Es la MISMA conversión y el mismo `fx`, no una segunda: el que decide es
    # `performance.retorno_bench_en_moneda`, y las dos ramas —año y mes— pasan
    # por él. Tenerlo dos veces era garantizar que un día se separaran, que es
    # exactamente cómo nació este bug.
    _bench_fx = None
    if period_type in ("year", "month") and str(moneda).lower() == "ars":
        try:
            import twr as _twr_fx
            _bench_fx = _twr_fx.serie_fx(conn, None, period_end)[0]
        except Exception:
            log.exception("serie_fx para benchmark uid=%s", uid)
    sp500_ret = benchmark_return_for_period(bench or {}, period_type, period_start,
                                            period_end, "sp500",
                                            ventana=_bench_ventana, fx=_bench_fx,
                                            moneda=moneda)
    # Sin `delta_pct` no hay con qué comparar — y si lo tapamos por base
    # incomparable, publicar un "vs benchmark" sería reintroducir el mismo número
    # por la ventana. Sin TC tampoco: `sp500_ret` ya vino None de la conversión, y
    # entonces no se publica ni el exceso ni el retorno del índice. Publicar el
    # número en dólares con etiqueta de pesos es peor que no publicar nada.
    #
    # ⚠️ `sp500_ret` YA VIENE EN LA MONEDA DE LA CARTERA y acá no se convierte
    # nada: la conversión vive adentro de `benchmark_return_for_period`, una sola
    # vez para el año y para el mes. Ese mismo número es el que viaja a
    # `sp500_return_pct`, y tiene que serlo: la tarjeta muestra los dos juntos
    # ("El S&P hizo X · vs S&P Y"), así que si el X que se muestra no es el X del
    # que salió la resta, se contradice sola. Es la misma razón por la que
    # `vs_inflacion_ar` devuelve el retorno convertido ADEMÁS del exceso.
    vs_sp500 = (delta_pct - sp500_ret) if (delta_pct is not None and sp500_ret is not None) else None
    # LA COMPARACIÓN CONTRA INFLACIÓN SE HACE SIEMPRE EN PESOS. Antes era
    # `delta_pct - inflation_ret` a secas, y `delta_pct` sigue la moneda del
    # selector (se convierte más arriba, en `_pct_puntas_ars`) mientras la
    # inflación del INDEC está siempre en pesos. Con el selector en dólares eso
    # restaba unidades distintas: le faltaba justo la devaluación.
    #
    # Medido con inflación del INDEC y la serie de dólar reales, sobre una cartera
    # 100 % en dólares y PLANA: el veredicto se daba vuelta con sólo tocar el
    # selector en 65 de 186 meses (35 %). En 2024 la misma cartera leía "la
    # inflación te ganó por 117,7pp" en dólares y por 44,9pp en pesos.
    #
    # LA REGLA VIVE EN `twr.vs_inflacion_ar`, con su docstring: se compone
    # `(1+r)·(fx1/fx0)` sobre el porcentaje ya publicado. La usan también el
    # Wrapped y el paquete de la IA, que componen meses y no legs. El gráfico de
    # Performance NO está migrado — ver la nota en `performance.py`.
    # ⚠️ SE CONVIERTE `delta_pct`, NO SE RECALCULA EL RENDIMIENTO.
    #
    # Éste es el punto donde me equivoqué una vez y vale dejarlo escrito. La
    # primera versión llamaba a `_pct_en_pesos` —el Dietz punta a punta sobre
    # `start_value`/`end_value`/flujos, en pesos— porque parecía "la vía exacta".
    # No lo es PARA ESTO: para un mes, `delta_pct` ya no es ese número. Treinta
    # líneas más arriba lo pisa `month_twr_pct`, que sale del motor canónico y
    # mide contra MERCADO, no contra la cadena contable. Los dos pueden estar
    # lejísimos: el comentario de ese bloque mide "31 meses publicados como
    # PLANOS (<0,5 %) cuando a mercado se habían movido más de 5 %, el peor
    # −0,00 % sobre un mes que a mercado hizo +133,58 %".
    #
    # O sea que recalcular acá publicaba un exceso sobre inflación que NO salía
    # del rendimiento que la misma tarjeta muestra. La propiedad que la pantalla
    # necesita no es "el número más exacto posible": es que
    # `retorno_ars_pct − inflation_pct == vs_inflation_pct` y que
    # `retorno_ars_pct` sea `delta_pct` visto en pesos. Por eso se COMPONE con la
    # devaluación del período, que es la única operación que preserva esa
    # identidad sea cual sea el motor que terminó produciendo `delta_pct`.
    #
    # El precio de componer es el residuo intrínseco de Modified Dietz cuando hay
    # aportes (medido sobre producción: p90 0,003). Es tres órdenes de magnitud
    # menos que el riesgo de tomar el número de otra fuente.
    # ⚠️ LA CUENTA VIVE EN `veredicto_inflacion`, NO ACÁ. Estaba escrita en este
    # punto y el tramo parcial del año —armado en otro lado— nunca la tuvo: el
    # inicio publicaba "vs el S&P" sin "vs la inflación". Ahora el año, el mes y el
    # tramo piden el mismo veredicto a la misma función.
    #
    # Y la inflación se publica también con el selector en dólares (sin un gate
    # propio que la tape): `vs_inflacion_ar` lleva el retorno a pesos en vez de
    # esconder el veredicto. Un gate que vivió acá le pasaba `inflation_ret = None`
    # y rompía esa decisión, tomada con el dueño.
    #
    # Las puntas del TC NO son las del S&P: la inflación necesita TC cuando el
    # selector está en dólares (mueve la CARTERA a pesos), el S&P cuando está en
    # pesos (mueve el ÍNDICE a la moneda de la cartera). Nunca hacen falta a la vez.
    inflation_ret, _ret_ars_infl, vs_inflation, _motivo_infl = veredicto_inflacion(
        conn, bench, delta_pct, period_type=period_type, period_start=period_start,
        period_end=period_end, ventana=_bench_ventana, moneda=moneda)

    # ── El TRAMO del año, cuando el año entero no se publica ─────────────────
    # ⚠️ SIN EL GUARD DE `basis_incomparable`. Esa bandera dice que las dos puntas
    # DEL AÑO están en bases distintas (el arranque de la contabilidad, el cierre a
    # mercado), y es justo el caso en que el tramo del motor más sirve: él sólo
    # encadena puntos MEDIDOS. Reportado desde producción: con fotos desde el 30/06
    # la pantalla decía "sin dos fotos a precio de mercado" con sesenta fotos en la
    # base. Se publica APARTE de `delta_pct` y con la fecha desde la que corre:
    # "+2,15 % desde el 30 de junio" es verdadero; llamarlo "2026" sería mentir.
    #
    # ⚠️ ES LA CURVA DEL AÑO (`_curva_anio`), NO UNA SEGUNDA. El tramo se pedía en
    # el endpoint con otra `curva_indexada`: sin el valor vivo (el año en curso
    # terminaba en la última foto mientras el año entero llegaba a hoy), sin mirar
    # el broker (Reportes filtrado por IOL mostraba el tramo de TODA la cartera) y
    # con un solo try para todo (si fallaba el S&P se perdía también el número).
    # Y los veredictos son los del año: las mismas dos llamadas, con la ventana
    # del tramo.
    _tramo = dict.fromkeys(CAMPOS_TRAMO_PARCIAL)
    if (period_type == "year" and delta_pct is None and _curva_anio
            and _curva_anio.get("twr") is not None and _curva_anio.get("ventana_desde")):
        _pct_t = round(_curva_anio["twr"] * 100, 2)
        _v_t = (_curva_anio["ventana_desde"], _curva_anio["ventana_hasta"])
        _tramo.update(parcial_pct=_pct_t, parcial_desde=_v_t[0], parcial_hasta=_v_t[1])
        try:
            _sp_t = benchmark_return_for_period(bench or {}, "year", period_start,
                                                period_end, "sp500", ventana=_v_t,
                                                fx=_bench_fx, moneda=moneda)
            if _sp_t is not None:
                # El S&P del tramo viaja ADEMÁS del exceso: Reportes los muestra
                # juntos ("S&P 500 en el tramo"), y mostrar el del año entero al
                # lado del veredicto del tramo era contradecirse en la misma fila.
                _tramo["parcial_sp500_return_pct"] = round(_sp_t, 2)
                _tramo["parcial_vs_sp500_pct"] = round(_pct_t - _sp_t, 2)
        except Exception:
            log.exception("tramo parcial: S&P uid=%s", uid)
        try:
            _inf_t, _ars_t, _exc_t, _mot_t = veredicto_inflacion(
                conn, bench, _pct_t, period_type="year", period_start=period_start,
                period_end=period_end, ventana=_v_t, moneda=moneda)
            if _exc_t is not None:
                _tramo.update(parcial_inflation_pct=round(_inf_t, 2),
                              parcial_retorno_ars_pct=round(_ars_t, 2),
                              parcial_vs_inflation_pct=round(_exc_t, 2))
            _tramo["parcial_vs_inflation_motivo"] = _mot_t
        except Exception:
            log.exception("tramo parcial: inflación uid=%s", uid)

    metrics = PeriodMetrics(
        start_value=round(start_value, 2),
        end_value=round(end_value, 2),
        delta_usd=round(delta_usd, 2),
        delta_pct=delta_pct,
        delta_pct_over_contrib=round(delta_pct_over_contrib, 2) if delta_pct_over_contrib is not None else None,
        realized_pnl=round(realized, 2),
        realized_ars=realized_ars,
        realized_ars_cubre_usd=realized_ars_cubre_usd,
        realized_ars_valuado=realized_ars_valuado,
        unrealized_pnl=round(unrealized, 2),
        deposits=round(deposits, 2),
        withdrawals=round(withdrawals, 2),
        traspaso_entrada_usd=round((_pases or {}).get("entrada_valor_usd", 0.0), 2),
        traspaso_entrada_costo_usd=round((_pases or {}).get("entrada_costo_usd", 0.0), 2),
        traspaso_salida_usd=round((_pases or {}).get("salida_valor_usd", 0.0), 2),
        traspaso_salida_costo_usd=round((_pases or {}).get("salida_costo_usd", 0.0), 2),
        trades_count=len(trade_ops),
        win_count=len(wins),
        loss_count=len(losses),
        win_rate=round(win_rate, 1) if win_rate is not None else None,
        vs_sp500_pct=round(vs_sp500, 2) if vs_sp500 is not None else None,
        vs_inflation_pct=round(vs_inflation, 2) if vs_inflation is not None else None,
        retorno_ars_pct=round(_ret_ars_infl, 2) if _ret_ars_infl is not None else None,
        vs_inflation_motivo=_motivo_infl,
        sp500_return_pct=round(sp500_ret, 2) if sp500_ret is not None else None,
        inflation_pct=round(inflation_ret, 2) if inflation_ret is not None else None,
        basis_incomparable=basis_incomparable,
        basis=_basis,
        medicion=_medicion,
        delta_ars=_delta_ars,
        puntas_desde=_puntas[0],
        puntas_hasta=_puntas[1],
        motor_motivo=_motor_nego,
        motor_motivo_texto=_motor_nego_texto,
        medido_desde=_ventana_medida[0],
        medido_hasta=_ventana_medida[1],
        bench_desde=(_bench_ventana or (None, None))[0],
        bench_hasta=(_bench_ventana or (None, None))[1],
        modo=("estimado" if modo == "estimado" else "certero"),
        moneda=("ars" if str(moneda).lower() == "ars" else "usd"),
        **_tramo,
    )
    return metrics, ops


# ─── Drivers (atribución por activo) ─────────────────────────────────────────

def compute_drivers(ops: List[Dict[str, Any]], top_n: int = 5) -> List[AssetContribution]:
    """Top activos por |pnl_usd|. Cada uno con su contribución %.

    Sin conversiones de moneda: no son un activo. La ganancia cambiaria de una
    venta de USD salía como "USDT→ARS fue el motor del período" (y de ahí al
    detector de Novedades y al resumen mensual de la IA), y una compra como
    "ARS→USDT US$0" cuando el usuario tenía menos de 5 activos."""
    by_asset: Dict[str, float] = {}
    for o in ops:
        if es_conversion(o.get("op_type")):
            continue
        a = (o.get("asset") or "").upper().strip()
        if not a or a == "—":
            continue
        by_asset[a] = by_asset.get(a, 0.0) + float(o.get("pnl_usd") or 0)
    if not by_asset:
        return []
    total_abs = sum(abs(v) for v in by_asset.values()) or 1.0
    items = sorted(by_asset.items(), key=lambda kv: abs(kv[1]), reverse=True)[:top_n]
    return [
        AssetContribution(
            asset=a,
            pnl_usd=round(pnl, 2),
            contribution_pct=round(abs(pnl) / total_abs * 100, 1),
        )
        for a, pnl in items
    ]


# ─── Movers (mejor/peor holding por MtM, incluye no realizado) ────────────────

def fetch_holdings_snapshot_at_or_before(conn, uid: int, when: str) -> Optional[Dict[str, Any]]:
    """Último snapshot con foto por activo (holdings_json) y date <= when."""
    row = conn.execute(
        """SELECT date, holdings_json
             FROM snapshots
            WHERE user_id = ? AND date <= ? AND holdings_json IS NOT NULL
            ORDER BY date DESC LIMIT 1""",
        (uid, when),
    ).fetchone()
    return dict(row) if row else None


def compute_movers(conn, uid: int, start: str, end: str) -> Tuple[List[HoldingMover], bool]:
    """Mejor/peor holding por variación MtM en el período (incluye NO realizado).

    Diferencia la foto por activo (snapshots.holdings_json) entre los bordes.
    Devuelve (movers, available). available=False si falta la foto en algún
    borde (todavía no acumuló historia). Solo cuenta activos presentes en AMBOS
    bordes → una compra del período no cuenta como "ganancia" (ideal buy-and-hold).
    """
    try:
        open_prev = (datetime.strptime(start, "%Y-%m-%d").date() - timedelta(days=1)).isoformat()
    except (ValueError, TypeError):
        return [], False
    snap_open = fetch_holdings_snapshot_at_or_before(conn, uid, open_prev)
    snap_close = fetch_holdings_snapshot_at_or_before(conn, uid, end)
    if not snap_open or not snap_close:
        return [], False
    if snap_open["date"] == snap_close["date"]:
        return [], False  # sin ventana (foto única) → sin movers
    try:
        open_map = {h["asset"]: float(h["value_usd"]) for h in json.loads(snap_open["holdings_json"] or "[]")}
        close_map = {h["asset"]: float(h["value_usd"]) for h in json.loads(snap_close["holdings_json"] or "[]")}
    except (ValueError, KeyError, TypeError):
        return [], False

    deltas: List[Tuple[str, float, Optional[float]]] = []
    for asset, v_end in close_map.items():
        v_start = open_map.get(asset)
        if v_start is None:
            continue  # posición nueva en el período — no es movimiento MtM
        d = v_end - v_start
        if abs(d) < 0.5:
            continue
        pct = (d / v_start) if v_start > 0 else None
        deltas.append((asset, d, pct))
    if not deltas:
        return [], True  # había foto en ambos bordes, pero nada se movió material

    deltas.sort(key=lambda x: x[1], reverse=True)
    best = deltas[0]
    movers = [HoldingMover(
        asset=best[0], delta_usd=round(best[1], 2),
        delta_pct=(round(best[2] * 100, 2) if best[2] is not None else None), kind="best",
    )]
    worst = deltas[-1]
    if worst[0] != best[0]:
        movers.append(HoldingMover(
            asset=worst[0], delta_usd=round(worst[1], 2),
            delta_pct=(round(worst[2] * 100, 2) if worst[2] is not None else None), kind="worst",
        ))
    return movers, True


# ─── Highlights (mejor op, peor op, etc.) ────────────────────────────────────

def compute_highlights(ops: List[Dict[str, Any]]) -> List[Highlight]:
    """Para Phase 1: best_op + worst_op. Best/worst day/week vienen en builder
    de mes-con-semanas (se computan desde los children)."""
    out: List[Highlight] = []
    if not ops:
        return out

    trades = [o for o in ops if _es_trade(o) and o.get("pnl_usd") is not None]
    if trades:
        best = max(trades, key=lambda o: o["pnl_usd"])
        worst = min(trades, key=lambda o: o["pnl_usd"])
        if best["pnl_usd"] > 1:
            out.append(Highlight(
                kind="best_op",
                icon="🚀",
                label="Mejor operación",
                value_label=f"{best['asset']} +US${fmt_num(best['pnl_usd'], 0)}",
                context=best["date"],
            ))
        if worst["pnl_usd"] < -1:
            out.append(Highlight(
                kind="worst_op",
                icon="💀",
                label="Peor operación",
                value_label=f"{worst['asset']} −US${fmt_num(abs(worst['pnl_usd']), 0)}",
                context=worst["date"],
            ))
    return out


# ─── Headline auto-generada ─────────────────────────────────────────────────

# Tabla de sustantivo + género por tipo de período. Necesaria para que los
# adjetivos del headline concuerden correctamente en español (semana = fem,
# mes/día = masc). "difícil" es invariable y "período" es masc (fallback).
_PERIOD_WORD = {
    "year":  ("Año", "m"),
    "month": ("Mes", "m"),
    "week":  ("Semana", "f"),
    "day":   ("Día", "m"),
}

# Adjetivos: forma masculina → forma femenina. Si no aparece, se asume invariable.
_ADJ_FEMININE = {
    "sólido":  "sólida",
    "mixto":   "mixta",
    "tranquilo": "tranquila",
    # "difícil" es invariable → no entra acá
}


def _conjugate(adj_masc: str, gender: str) -> str:
    """Devuelve el adjetivo concordado al género del sustantivo."""
    if gender == "f":
        return _ADJ_FEMININE.get(adj_masc, adj_masc)
    return adj_masc


def generate_headline(metrics: PeriodMetrics, drivers: List[AssetContribution],
                     period_type: str) -> Tuple[str, Optional[str]]:
    """Genera headline + subheadline narrativos basados en la data.

    Reglas determinísticas (no LLM). Cada caso es un detector simple.
    Concuerda el género del adjetivo con el sustantivo del período.
    """
    # delta_pct puede ser None (avg<=0) — caemos a "sin grandes movimientos"
    delta = metrics.delta_pct if metrics.delta_pct is not None else 0.0
    abs_usd = abs(metrics.delta_usd or 0)
    realized = metrics.realized_pnl or 0
    period_word, gender = _PERIOD_WORD.get(period_type, ("Período", "m"))

    # AUDIT D-1: base incomparable. Va PRIMERO: con delta_pct=None y delta_usd=0
    # el flujo de abajo caía en "sin grandes movimientos", que afirma que no pasó
    # nada cuando lo cierto es que no lo sabemos.
    if getattr(metrics, "basis_incomparable", False):
        # El subtítulo dice la causa REAL. "Falta el cierre a mercado del
        # arranque" es cierto para la base incomparable clásica, pero falso para
        # el período que cortó un guard del motor: ahí no falta un cierre, sobra
        # un salto que la contabilidad no explica. Decir la causa equivocada
        # manda al usuario a buscar donde no está.
        _mot = getattr(metrics, "motor_motivo_texto", None)
        return (
            f"{period_word} sin base para medir el rendimiento.",
            _mot or "Falta el cierre a mercado del arranque del período.",
        )

    # Caso especial: cerraste operaciones ganadoras pero el portfolio total bajó
    # (mark-to-market negativo). El user "ganó plata" en lo que cerró, aunque
    # el delta total sea rojo. Lo hacemos explícito para evitar el headline
    # "perdiste X%" cuando en realidad cerraste con ganancia.
    if realized >= 50 and delta < -0.5 and metrics.trades_count > 0:
        return (
            f"Cerraste con ganancia (+US$ {fmt_num(realized, 0)}), pero el portfolio bajó {fmt_num(abs(delta), 1)}%.",
            "Operaciones ganadoras compensadas por mark-to-market negativo de las posiciones abiertas.",
        )
    # Caso simétrico inverso: cerraste con pérdida pero el portfolio subió por mark-to-market positivo
    if realized <= -50 and delta > 0.5 and metrics.trades_count > 0:
        return (
            f"Operaciones con pérdida (US$ {fmt_num(realized, 0)}), pero el portfolio subió {fmt_num(delta, 1)}%.",
            "Mark-to-market positivo compensó las pérdidas realizadas.",
        )

    # AUDIT B3 (F4): sin % medible (delta_pct None — día/semana per-broker, o
    # base incompleta) el headline sale del SIGNO de delta_usd, sin inventar
    # "+0.0%". Antes: None→0.0 → "mixto — +0.0%" aunque delta_usd fuera −300.
    if metrics.delta_pct is None:
        if abs_usd < 100:
            return (f"{period_word} sin grandes movimientos.", None)
        sign = "+" if (metrics.delta_usd or 0) >= 0 else "−"
        return (
            f"{period_word}: {sign}US$ {fmt_num(abs_usd, 0)}.",
            "Sin base suficiente para calcular el % del período.",
        )

    # Caso 1: período flat — frase invariable
    if abs(delta) < 0.5 and abs_usd < 100:
        return (f"{period_word} sin grandes movimientos.", None)

    # Caso 2: período negativo significativo — "difícil" es invariable
    if delta < -3:
        sub = None
        if drivers:
            top_neg = next((d for d in drivers if d.pnl_usd < 0), None)
            if top_neg:
                sub = f"{top_neg.asset} fue el principal responsable de la caída."
        return (f"{period_word} difícil — {fmt_num(delta, 1)}%.", sub)

    # Caso 3: período positivo significativo — "sólido/sólida"
    if delta > 3:
        sub = None
        if drivers:
            top_pos = next((d for d in drivers if d.pnl_usd > 0), None)
            if top_pos and top_pos.contribution_pct >= 30:
                sub = f"{top_pos.asset} explicó el {top_pos.contribution_pct:.0f}% del rendimiento."
        return (f"{period_word} {_conjugate('sólido', gender)} — +{fmt_num(delta, 1)}%.", sub)

    # Default: período mixto — "mixto/mixta"
    sign = "+" if delta >= 0 else ""
    return (f"{period_word} {_conjugate('mixto', gender)} — {sign}{fmt_num(delta, 1)}%.", None)


# ─── Narrativa larga (qué pasó en el período) ────────────────────────────────

def _flujo_sin_pases(metrics) -> float:
    """Aportes − retiros del período SIN las patas de un pase entre brokers del
    usuario: `deposits`/`withdrawals` las traen al valor del día (V), y una frase
    «Aportaste US$ 1.200» por títulos que sólo cambiaron de broker sería falsa."""
    return (((metrics.deposits or 0) - (getattr(metrics, "traspaso_entrada_usd", 0) or 0))
            - ((metrics.withdrawals or 0) - (getattr(metrics, "traspaso_salida_usd", 0) or 0)))


def _frases_de_pases(metrics) -> List[str]:
    """«Pasaste títulos por US$ {V} {a|desde} otro broker tuyo (costaron US$ {C}).», una
    por lado que tenga patas en el período (con un broker filtrado hay uno solo; en
    'global' sólo queda algo si se borró uno de los dos brokers)."""
    out: List[str] = []
    for valor, costo, prep in (
            (getattr(metrics, "traspaso_salida_usd", 0) or 0,
             getattr(metrics, "traspaso_salida_costo_usd", 0) or 0, "a"),
            (getattr(metrics, "traspaso_entrada_usd", 0) or 0,
             getattr(metrics, "traspaso_entrada_costo_usd", 0) or 0, "desde")):
        if abs(valor) >= 0.5:
            out.append(f"Pasaste títulos por US$ {fmt_num(valor, 0)} {prep} otro broker tuyo "
                       f"(costaron US$ {fmt_num(costo, 0)}).")
    return out


def generate_narrative(metrics: "PeriodMetrics", drivers: List["AssetContribution"],
                       highlights: List["Highlight"], period_type: str,
                       period_label_str: str) -> Optional[str]:
    """Genera un párrafo de 2-4 oraciones contando qué pasó en el período.

    Determinístico — combina métricas, drivers y benchmark. No usa LLM.
    Devuelve None si el período no tiene actividad relevante.
    """
    delta = metrics.delta_pct if metrics.delta_pct is not None else 0.0
    abs_usd = abs(metrics.delta_usd or 0)
    realized = metrics.realized_pnl or 0
    # AUDIT D-1: sin base comparable no se afirma un resultado del período. Era
    # esta función la que escribía "En ago 2026 perdiste US$127.486 (−63,4%)
    # sobre un capital inicial de US$201.119" — con 0 operaciones cerradas y sin
    # que nada hubiera medido esos US$201.119 a mercado. Contamos lo que SÍ es
    # medible (lo realizado y los flujos) y decimos por qué falta el resto.
    if getattr(metrics, "basis_incomparable", False):
        _mot_n = getattr(metrics, "motor_motivo_texto", None)
        parts: List[str] = [
            f"No podemos calcular cuánto rindió {period_label_str.lower()}. {_mot_n}"
            if _mot_n else
            f"No podemos calcular cuánto rindió {period_label_str.lower()}: falta el "
            f"cierre a mercado del arranque del período, así que compararlo contra el "
            f"valor de hoy daría una diferencia que no es tu resultado."
        ]
        if metrics.trades_count > 0:
            parts.append(
                f"Lo que sí está medido: cerraste {metrics.trades_count} "
                f"operación{'es' if metrics.trades_count != 1 else ''} por "
                f"US$ {fmt_num(realized, 0, signed=True)} de P&L realizado."
            )
        net_flow = _flujo_sin_pases(metrics)
        if abs(net_flow) >= 100:
            verbo = "Aportaste" if net_flow > 0 else "Retiraste"
            parts.append(f"{verbo} US$ {fmt_num(abs(net_flow), 0)} en el período.")
        parts.extend(_frases_de_pases(metrics))
        return " ".join(parts)
    if (abs(delta) < 0.5 and abs_usd < 100 and metrics.trades_count == 0
            and not _frases_de_pases(metrics)):
        return None

    parts: List[str] = []

    # Oración 1: balance general del período en USD y %.
    # Caso especial: realized positivo pero delta total negativo (o viceversa).
    # No usamos "ganaste/perdiste" sin contexto porque las dos cosas pueden ser
    # ciertas a la vez — separamos "valor del portfolio" de "P&L realizado".
    mismatch = (realized >= 50 and delta < -0.5) or (realized <= -50 and delta > 0.5)
    if mismatch:
        port_dir = "bajó" if delta < 0 else "subió"
        real_sign = "+" if realized >= 0 else "−"
        parts.append(
            f"En {period_label_str.lower()} tu portfolio {port_dir} US$ {fmt_num(abs(metrics.delta_usd), 0)} ({fmt_num(delta, 1, signed=True)}%), "
            f"pero las operaciones cerradas dejaron {real_sign}US$ {fmt_num(abs(realized), 0)} de P&L realizado. "
            f"La diferencia viene del mark-to-market de tus posiciones abiertas."
        )
    else:
        # AUDIT B3 (F4): con delta_pct None (día/semana per-broker, base
        # incompleta) la dirección sale del SIGNO de delta_usd — antes None→0.0
        # → "ganaste US$ 300 (+0.0%)" con una pérdida de −300. El "(+X%)" se
        # omite sin dato, y el "capital inicial US$ 0" también (parecía cuenta
        # vaciada).
        _dir_sign = delta if metrics.delta_pct is not None else (metrics.delta_usd or 0)
        direction = "ganaste" if _dir_sign >= 0 else "perdiste"
        pct_txt = f" ({fmt_num(delta, 1, signed=True)}%)" if metrics.delta_pct is not None else ""
        base_txt = (f" sobre un capital inicial de US$ {fmt_num(metrics.start_value, 0)}"
                    if (metrics.start_value or 0) > 0 else "")
        parts.append(
            f"En {period_label_str.lower()} {direction} "
            f"US$ {fmt_num(abs(metrics.delta_usd), 0)}{pct_txt}{base_txt}."
        )

    # Oración 2: drivers principales (top + bottom).
    top_pos = next((d for d in drivers if d.pnl_usd > 0), None)
    top_neg = next((d for d in reversed(drivers) if d.pnl_usd < 0), None)
    driver_bits: List[str] = []
    if top_pos and abs(top_pos.pnl_usd) >= 50:
        driver_bits.append(
            f"{top_pos.asset} aportó +US$ {fmt_num(top_pos.pnl_usd, 0)}"
        )
    if top_neg and abs(top_neg.pnl_usd) >= 50:
        driver_bits.append(
            f"{top_neg.asset} restó US$ {fmt_num(abs(top_neg.pnl_usd), 0)}"
        )
    if driver_bits:
        parts.append("Los movimientos más relevantes: " + " · ".join(driver_bits) + ".")

    # Oración 3: flujos de capital del período. Sin los pases de títulos entre
    # brokers del usuario, que no son plata nueva ni plata que se fue: tienen su
    # propia frase, junto a los flujos (el «realizado» de arriba sale de las
    # operaciones y no incluye el puente, así que no puede ir debajo de él).
    net_flow = _flujo_sin_pases(metrics)
    if abs(net_flow) >= 100:
        if net_flow > 0:
            parts.append(f"Aportaste US$ {fmt_num(net_flow, 0)} de capital nuevo.")
        else:
            parts.append(f"Retiraste US$ {fmt_num(abs(net_flow), 0)} del portfolio.")
    parts.extend(_frases_de_pases(metrics))

    # Oración 4: trades cerrados + win rate.
    if metrics.trades_count > 0:
        wr = metrics.win_rate
        wr_str = f" con {wr:.0f}% de win rate" if wr is not None else ""
        parts.append(
            f"Cerraste {metrics.trades_count} operación{'es' if metrics.trades_count != 1 else ''}"
            f"{wr_str}, sumando US$ {fmt_num(metrics.realized_pnl, 0, signed=True)} de P&L realizado."
        )

    # Oración 5: comparativa vs S&P 500 (solo si hay dato).
    #
    # ⚠️ FASE 2 · LA COMPARACIÓN SE PUBLICA, PERO CON EL SESGO DECLARADO.
    # Comparar dos RETORNOS no es el crimen de la Fase 1 —ahí se restaban dos
    # VALUACIONES medidas con reglas distintas—: acá cada retorno se calcula entero
    # bajo su propia regla y recién después se contrastan. Por eso la frase queda.
    #
    # Lo que NO puede quedar es callado: con `basis='contable'` el retorno del
    # usuario NO incluye lo no realizado (`pnl_unrealized = 0` en toda la cadena),
    # así que una cartera que se duplicó sin vender nada entra a la comparación
    # como ~0%. El sesgo es sistemático y va SIEMPRE para el mismo lado —en contra
    # del usuario—, y sin decirlo la frase es engañosa aunque cada mitad esté bien
    # calculada.
    if metrics.vs_sp500_pct is not None and abs(metrics.vs_sp500_pct) >= 0.5:
        sign = "encima" if metrics.vs_sp500_pct > 0 else "debajo"
        _frase = f"Quedaste {fmt_num(abs(metrics.vs_sp500_pct), 1)} puntos por {sign} del S&P 500."
        if getattr(metrics, "basis", None) == "contable":
            _frase += (" Ojo: tu número está reconstruido de tu contabilidad y no "
                       "cuenta las ganancias que todavía no vendiste, así que la "
                       "comparación te juega en contra.")
        parts.append(_frase)

    return " ".join(parts) if parts else None


# ─── Punto de entrada principal ──────────────────────────────────────────────

def build_period_report(
    conn, uid: int, period_type: str, period_key: str,
    broker_filter: str = "global",
    bench: Optional[Dict[str, Any]] = None,
    live_value: Optional[float] = None,
    today: Optional[date_cls] = None,
    modo: Optional[str] = None, moneda: str = "usd",
) -> PeriodReport:
    """Builder principal — recibe un período, devuelve el PeriodReport completo
    (sin children. Children se anidan en `timeline.py`).

    `modo` None → el que eligió el usuario (`twr.modo_de`): el informe mensual de
    la IA y cualquier llamador que no lo pase miden igual que la pantalla."""
    import twr as _twr_bp
    modo = _twr_bp.modo_de(conn, uid, modo)
    start, end = parse_period_bounds(period_type, period_key)
    label = period_label(period_type, period_key, start)
    is_current = is_period_current(period_type, start, end, today=today)

    # ⚠️ `today` VIAJA. `build_period_report` ya lo recibía y lo usaba para su
    # propio `is_current`, pero no se lo pasaba a las métricas: adentro,
    # `is_period_current` caía en su default. En producción da igual (la fecha es
    # la misma de los dos lados), pero deja los guards del período EN CURSO sin
    # forma determinista de testearse: `test_sin_cierre_medido_...` fija
    # `today=2026-08-16` y empezó a fallar solo el 1 de septiembre, cuando el
    # calendario real dejó a agosto atrás. Un guard que caduca con el reloj no es
    # un guard.
    metrics, ops = compute_metrics_for_period(
        conn, uid, period_type, start, end, broker_filter,
        bench=bench, live_value=live_value, today=today,
        modo=modo, moneda=moneda,
    )
    drivers = compute_drivers(ops)
    highlights = compute_highlights(ops)
    # Los movers salen de `snapshots.holdings_json`, que NO guarda el broker por
    # activo: no hay dato con qué desagregarlos. Con un filtro de broker eran la
    # única fuga cross-broker que quedaba en el reporte — el de "IOL" publicaba
    # "Mejor activo: NVDA" sobre un activo que el usuario tiene en Binance. Era
    # ruido tolerable cuando el reporte entero estaba incompleto; al lado de
    # `realized`, `positions_count` y `top_holdings` ya exactos al par, es una
    # afirmación falsa. `movers_available=False` es el mecanismo que el propio
    # builder ya usa para "no tengo con qué": la pantalla lo sabe manejar.
    # El guard correcto no es "global vs no-global" sino "¿el filtro deja algún
    # broker AFUERA?". Si el usuario tiene una sola cuenta —muy común, y es
    # justo el caso del par padre + '· USD' que esta rama viene a unificar—,
    # filtrar por ella cubre la cartera entera: el snapshot ES el de ese
    # portfolio y los movers eran exactos. Apagarlos ahí borraba un dato bueno
    # y encima mostraba en pantalla que "se empieza a medir desde hoy", que es
    # falso: la foto por activo existe y la misma pantalla la usa en global.
    if broker_filter == "global":
        movers, movers_available = compute_movers(conn, uid, start, end)
    else:
        _total_brokers = conn.execute(
            "SELECT COUNT(*) c FROM brokers WHERE user_id = ?", (uid,)).fetchone()
        _cubre_todo = _total_brokers and int(_total_brokers["c"] or 0) == len(
            brokers_del_filtro(conn, uid, broker_filter))
        if _cubre_todo:
            movers, movers_available = compute_movers(conn, uid, start, end)
        else:
            movers, movers_available = [], False
    headline, subheadline = generate_headline(metrics, drivers, period_type)
    narrative = generate_narrative(metrics, drivers, highlights, period_type, label)

    # is_relevant: hay actividad económica o cambios significativos
    # AUDIT D-1: con base incomparable `delta_usd` es 0 por el guard, no porque
    # no haya pasado nada — sin esto un período impublicable se colapsaba a "sin
    # actividad" y viajaba así al packet de la IA y al calendario.
    is_relevant = (
        metrics.trades_count > 0
        or abs(metrics.delta_usd) >= 100
        or metrics.deposits > 0
        or metrics.withdrawals > 0
        or metrics.basis_incomparable
    )

    return PeriodReport(
        period_type=period_type,
        period_key=period_key,
        period_label=label,
        period_start=start,
        period_end=end,
        is_current=is_current,
        is_relevant=is_relevant,
        headline=headline,
        subheadline=subheadline,
        metrics=metrics,
        insights=[],  # se llena en otro pase (detectors.py)
        highlights=highlights,
        drivers=drivers,
        movers=movers,
        movers_available=movers_available,
        children=[],
        narrative=narrative,
    )
