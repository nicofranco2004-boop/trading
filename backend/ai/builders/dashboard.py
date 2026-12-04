"""builders.dashboard — context packet del Dashboard.
═══════════════════════════════════════════════════════════════════════════
Devuelve un dict (~400-600 tokens serializados) que captura el estado del
portfolio "ahora" + qué cambió en los últimos 30 días + sesgo dominante.

Sin lecturas externas en este file: todo va a través de helpers ya
existentes (behavioral, wrapped) y queries a la DB que el caller pasa.

Shape del packet (estable — cambios acá invalidan el cache existente):
{
  "screen": "dashboard",
  "period": "30d",
  "portfolio": {
    "value_usd": int,
    "twr_30d_pct": float|null,      # decimal, ej 0.032 = +3.2%. Del motor
                                    # (`twr.rendimiento_publicable`), no de una
                                    # resta de puntas. null = no se pudo medir
    "twr_lifetime_pct": float|null,
    "en_pantalla": {                # LO QUE EL USUARIO ESTÁ VIENDO: las cards
      "hoy": {...} | null,          # "Hoy" y "Este mes" y el chip de la curva,
      "este_mes": {...} | null,     # tal cual los manda Dashboard.jsx (forma de
      "rango": str | null,          # `rendimiento_pantalla`). Ver abajo por qué
      "rango_rendimiento": {...} | null,  # no hay un "delta_30d_usd" propio.
    } | null,
    "best_position": {"asset": str, "pnl_pct": float} | null,
    "worst_position": {"asset": str, "pnl_pct": float} | null,
    "cash_pct": float,
    "positions_count": int,
  },
  "benchmarks": {                    # diferencia en puntos porcentuales
    "vs_sp500_30d_pp": float|null,
    "vs_inflation_ar_30d_pp": float|null,
  },
  "behavioral": {                    # solo el sesgo dominante
    "dominant_code": str|null,       # ej 'overtrade'
    "severity": str|null,            # 'high'|'medium'|'low'|'positive'|'neutral'
    "one_liner": str|null,
  },
  "anomalies": [str],                # flags accionables, ej 'concentration_top1_28pct'
}
"""

from __future__ import annotations
from typing import Optional, Dict, Any, List

from . import rendimiento_pantalla
from orden_estable import operaciones_por_fecha

_RANGOS = ("1D", "1W", "1M", "6M", "1Y", "MAX")


def _en_pantalla(p: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Las tres cifras de rendimiento que el Dashboard tiene a la vista, tal cual
    las calculó el navegador. `None` si el pedido no trajo ninguna (un
    navegador con la versión anterior de la página)."""
    if not any(k in p for k in ("hoy", "este_mes", "rendimiento")):
        return None
    return {
        "hoy": rendimiento_pantalla.leer(p.get("hoy")),
        "este_mes": rendimiento_pantalla.leer(p.get("este_mes")),
        "rango": p.get("rango") if p.get("rango") in _RANGOS else None,
        "rango_rendimiento": rendimiento_pantalla.leer(p.get("rendimiento")),
    }


def _safe_round(v, decimals: int = 4):
    """Redondea floats, deja None y otros tipos como están."""
    try:
        return round(float(v), decimals)
    except (TypeError, ValueError):
        return None


def _compute_pnl_pct_for_position(p: dict, prices: dict,
                                  tc_blue: float, tc_cedear: Optional[float] = None) -> Optional[float]:
    """% de P/L de una posición individual. Returns decimal (0.32 = 32%).

    Delega 100% en el valuador canónico behavioral._position_value_usd para no
    re-implementar la lógica de moneda por NOMBRE de broker (CLASE C: un CEDEAR
    o acción AR en cuenta USD sin hint en el nombre —Santander/Galicia— se
    valuaba por el ticker US, inflado 3-29×). El canónico rutea el eje del precio
    por la moneda NATIVA estructural (_price_is_ars / p['_byma'] estampado) y ya
    clampea con trustMktValue (cae a costo si el múltiplo es absurdo).

    value e invested salen ambos en USD del mismo helper → el % es coherente con
    la valuación del patrimonio. invested_usd usa honor_override=False para el
    cost basis puro (prices={} → nunca toma precio live)."""
    from behavioral import _position_value_usd
    if p.get("is_cash"):
        return None
    qty = p.get("quantity") or 0
    invested = p.get("invested") or 0
    if invested <= 0 or qty <= 0:
        return None
    value_usd = _position_value_usd(p, prices, tc_blue, tc_cedear)
    invested_usd = _position_value_usd(p, {}, tc_blue, tc_cedear, honor_override=False)
    if invested_usd <= 0:
        return None
    return (value_usd - invested_usd) / invested_usd


def build(conn, user_id: int, period: str = "30d", **pantalla) -> Dict[str, Any]:
    """Construye el packet del Dashboard para `user_id`.

    Hace todas las queries acá adentro para mantener el builder autosuficiente.
    El caller solo necesita pasar `conn` (sqlite3.Connection) y `user_id`.

    `period` está fijo en '30d' por ahora — futura expansión a '90d' / '1y'.
    """
    from datetime import datetime, timedelta
    from collections import Counter

    # ─── Pull data ────────────────────────────────────────────────────────
    positions = [dict(r) for r in conn.execute(
        "SELECT * FROM positions WHERE user_id=?", (user_id,)
    ).fetchall()]
    brokers = [dict(r) for r in conn.execute(
        "SELECT * FROM brokers WHERE user_id=?", (user_id,)
    ).fetchall()]
    monthly = [dict(r) for r in conn.execute(
        "SELECT * FROM monthly_entries WHERE user_id=? AND broker='global' "
        "ORDER BY year, month",
        (user_id,)
    ).fetchall()]
    # ⚠️ `snapshots_medibles`. De acá salen `twr_30d_pct` y la anomalía
    # `drawdown_30d_high`, o sea dos NÚMEROS PUBLICADOS que se restan entre los
    # bordes de la ventana. La query cruda ni siquiera traía `source`/`base`/`apto`:
    # era estructuralmente ciega a en qué base estaba cada punta. Medido con la
    # cartera del caso 452 dentro de la ventana: `twr_30d_pct = -47,26%`,
    # `delta_30d_usd = -65.967` y la anomalía disparada, con la pantalla en "—".
    snapshots = [dict(r) for r in conn.execute(
        "SELECT date, total_value, net_deposited FROM snapshots_medibles WHERE user_id=? "
        "ORDER BY date DESC LIMIT 90",
        (user_id,)
    ).fetchall()]

    # ─── Prep money-critical: moneda por broker + precios .BA-aware + FX ──
    # Estampa positions con brokers.currency, arma prices .BA-aware y resuelve
    # tc_blue (cash en pesos) y tc_cedear (dólar-MEP, holdings AR/.BA). Reusamos
    # esto tanto para la valuación propia del patrimonio como para behavioral.
    from analysis_prep import currency_context
    from behavioral import _position_value_usd
    prices, tc_blue, tc_cedear = currency_context(conn, user_id, positions)
    if tc_blue <= 0:
        tc_blue = 1

    # ─── Compute portfolio value + per-position P/L ───────────────────────
    # Valuación con el MISMO criterio que el resto de Análisis: holdings AR/.BA
    # se valúan al dólar-MEP (tc_cedear), cash en pesos al blue. Delegamos en
    # behavioral._position_value_usd para no duplicar la lógica de moneda.
    total_value_usd = 0.0
    cash_usd = 0.0
    position_pnls: List[Dict[str, Any]] = []

    for p in positions:
        if p.get("is_cash"):
            value_usd = _position_value_usd(p, prices, tc_blue, tc_cedear)
            cash_usd += value_usd
            total_value_usd += value_usd
            continue
        value_usd = _position_value_usd(p, prices, tc_blue, tc_cedear)
        total_value_usd += value_usd

        pnl_pct = _compute_pnl_pct_for_position(p, prices, tc_blue, tc_cedear)
        if pnl_pct is not None:
            position_pnls.append({"asset": p["asset"], "pnl_pct": pnl_pct, "weight": value_usd})

    cash_pct = (cash_usd / total_value_usd) if total_value_usd > 0 else 0

    # best / worst position por P/L%
    position_pnls.sort(key=lambda x: x["pnl_pct"], reverse=True)
    best = position_pnls[0] if position_pnls else None
    worst = position_pnls[-1] if position_pnls else None

    # ─── 30 días ──────────────────────────────────────────────────────────
    twr_30d_pct = None
    if snapshots:
        # ⚠️ EL RELOJ ARGENTINO, no UTC (F3). Acá decía `datetime.utcnow()`, y en
        # Railway eso es UTC: entre las 21:00 y la medianoche de Argentina el
        # `cutoff` se corre un día y la ventana deja afuera una rueda.
        import twr as _twr_d
        from datetime import date as _date_d
        cutoff = (_date_d.fromisoformat(_twr_d._hoy_art()) - timedelta(days=30)).isoformat()
        # ⚠️ ACÁ HABÍA UN `delta_30d_usd` PROPIO: `Δ(valor − aportado)` entre la
        # primera foto ADENTRO de los 30 días y la última guardada. Descontaba los
        # aportes, pero no era el número de ninguna pantalla: abría después que
        # el chip de la curva (que abre en el cierre ANTERIOR al rango), terminaba
        # en la foto de anoche y no en la cartera de ahora, y no miraba si ese
        # arranque estaba pegado al período. El modelo lo citaba como "en los
        # últimos 30 días ganaste US$ X" con el chip diciendo otra cifra al lado.
        # Lo reemplaza `en_pantalla`: lo que el usuario está viendo, calculado una
        # sola vez, en el navegador (ver `rendimiento_pantalla.py`).
        #
        # ⚠️ EL % NO SE CALCULA ACÁ (F6). Era `(end − start) / start`: ni restaba
        # los flujos —un depósito de US$1.000 en una cartera de 10.000 salía como
        # "+10 % de rendimiento"— ni tenía uno solo de los guards del motor. Es el
        # más crudo de los cuatro lectores que esta tanda unifica.
        #
        # `permitir_contable=False` a propósito: `monthly_entries` es MENSUAL, así
        # que sobre 30 días no mide los últimos 30 días — mide el mes que los
        # contiene. Con la etiqueta "30d" eso es peor que no publicar nada.
        try:
            _r30 = _twr_d.rendimiento_publicable(
                conn, user_id, desde=cutoff, permitir_contable=False)
            twr_30d_pct = None if _r30["pct"] is None else _r30["pct"] / 100.0
            # El mismo período EN PESOS: contra éste va la inflación (pesos).
            _r30_ars = _twr_d.rendimiento_publicable(
                conn, user_id, desde=cutoff, moneda=_twr_d.MONEDA_ARS,
                permitir_contable=False)
        except Exception:
            twr_30d_pct = None

    # ─── TWR lifetime — MISMA fuente que /api/goals/cagr (snapshots durables MTM,
    # fallback a monthly). Antes se computaba inline desde monthly_entries, que en
    # meses cerrados está al COSTO → subestimaba el retorno y contradecía la card de
    # Objetivos. Ahora lee el TWRR de snapshots → consistente con el chart y la CAGR.
    try:
        from main import _historical_cagr_global
        twr_lifetime_pct = _historical_cagr_global(conn, user_id).get("total_return")
    except Exception:
        twr_lifetime_pct = None

    # ─── Benchmarks 30d (S&P 500 + inflación AR) ──────────────────────────
    vs_sp500_pp = None
    vs_inflation_pp = None
    # ⚠️ EL BENCHMARK ENTRE LAS MISMAS DOS FECHAS QUE EL NÚMERO. Antes: el S&P
    # era el cambio entre los dos últimos cierres MENSUALES (otro período que los
    # 30 días del usuario), y la inflación era la del último mes publicado restada
    # a un rendimiento en DÓLARES — otro período y otra moneda. Ahora cada uno se
    # mide con `performance.bench_pct_entre` sobre la ventana que el motor midió:
    # S&P contra el rendimiento en dólares, inflación contra el de pesos.
    try:
        from main import _bench_cache
        import performance as _perf_d
        data = (_bench_cache.get("data") or {})
        if twr_30d_pct is not None:
            _sp = _perf_d.bench_pct_entre(data, "sp500", _r30.get("desde"), _r30.get("hasta"))
            if _sp is not None:
                vs_sp500_pp = twr_30d_pct - _sp / 100.0
            if _r30_ars.get("pct") is not None:
                _inf = _perf_d.bench_pct_entre(
                    data, "inflation_ar", _r30_ars.get("desde"), _r30_ars.get("hasta"))
                if _inf is not None:
                    vs_inflation_pp = _r30_ars["pct"] / 100.0 - _inf / 100.0
    except Exception:
        pass

    # ─── Behavioral: solo el sesgo dominante ──────────────────────────────
    dominant_code = None
    severity = None
    bias_one_liner = None
    try:
        from behavioral import build_behavioral_insights, stamp_positions_currency
        ops = [dict(r) for r in conn.execute(
            f"SELECT * FROM operations WHERE user_id=? ORDER BY {operaciones_por_fecha()}", (user_id,)
        ).fetchall()]
        # positions ya vienen estampadas por currency_context; estampamos ops
        # con la misma moneda autoritativa por broker (op-detectors la necesitan).
        broker_ccy = {b["name"]: (b.get("currency") or "") for b in brokers}
        stamp_positions_currency(ops, broker_ccy)
        inflation_monthly = {}
        try:
            from main import _bench_cache
            inflation_monthly = (_bench_cache.get("data") or {}).get("inflation_ar") or {}
        except Exception:
            pass
        cards = build_behavioral_insights(
            ops, positions, prices, inflation_monthly, tc_blue, tc_cedear
        ).get("cards") or []
        # Ranking de severidad
        rank = {"high": 4, "medium": 3, "low": 2, "positive": 1, "neutral": 0}
        flagged = [c for c in cards if not c.get("insufficient_data")]
        flagged.sort(key=lambda c: rank.get(c.get("severity"), 0), reverse=True)
        if flagged:
            top = flagged[0]
            dominant_code = top.get("code")
            severity = top.get("severity")
            bias_one_liner = top.get("one_liner")
    except Exception:
        pass

    # ─── Anomalías auto-detectadas ────────────────────────────────────────
    anomalies: List[str] = []
    if best and best["weight"] and total_value_usd > 0:
        top1_pct = best["weight"] / total_value_usd
        if top1_pct > 0.25:
            anomalies.append(f"concentration_top1_{int(top1_pct * 100)}pct")
    if cash_pct > 0.30:
        anomalies.append(f"high_cash_{int(cash_pct * 100)}pct")
    if twr_30d_pct is not None and twr_30d_pct < -0.05:
        anomalies.append("drawdown_30d_high")

    # ─── Compose final packet ─────────────────────────────────────────────
    return {
        "screen": "dashboard",
        # Lo manda el navegador: sólo el valor que existe. Antes se copiaba tal cual,
        # y cualquier texto llegaba entero al contexto del modelo.
        "period": "30d",
        "portfolio": {
            "value_usd": int(round(total_value_usd)),
            "twr_30d_pct": _safe_round(twr_30d_pct, 4),
            "twr_lifetime_pct": _safe_round(twr_lifetime_pct, 4),
            "en_pantalla": _en_pantalla(pantalla),
            # Dos medidas distintas en el mismo paquete, dicho para que el modelo
            # no las cruce: `twr_30d_pct` es la que se compara con el S&P.
            "nota_rendimientos": (
                "en_pantalla son las cifras que el usuario está viendo (la card "
                "'Hoy', 'Este mes' y el chip de la curva en el rango elegido): si "
                "hablás de cuánto ganó o perdió, usá ésas. twr_30d_pct es otra "
                "medida (rendimiento por tiempo de 30 días, hasta el último cierre "
                "guardado) y es la que se compara con el S&P en benchmarks. "
                + rendimiento_pantalla.NOTA_PERIODO
                + " " + rendimiento_pantalla.NOTA_HOY
                + (" " + rendimiento_pantalla.nota_moneda(pantalla)
                   if rendimiento_pantalla.nota_moneda(pantalla) else "")
            ),
            "best_position": (
                {"asset": best["asset"], "pnl_pct": _safe_round(best["pnl_pct"], 4)}
                if best else None
            ),
            "worst_position": (
                {"asset": worst["asset"], "pnl_pct": _safe_round(worst["pnl_pct"], 4)}
                if worst and worst is not best else None
            ),
            "cash_pct": _safe_round(cash_pct, 3),
            "positions_count": len([p for p in positions if not p.get("is_cash")]),
        },
        "benchmarks": {
            "vs_sp500_30d_pp": _safe_round(vs_sp500_pp, 4),
            "vs_inflation_ar_30d_pp": _safe_round(vs_inflation_pp, 4),
        },
        "behavioral": {
            "dominant_code": dominant_code,
            "severity": severity,
            "one_liner": bias_one_liner,
        },
        "anomalies": anomalies,
    }
