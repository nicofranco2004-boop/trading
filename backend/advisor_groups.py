"""Grupos de clientes del asesor — filtros guardados, DINÁMICOS.

Un grupo NO es una lista congelada: es una regla. Si mañana un cliente compra
Amazon entra solo a "Los de Amazon"; si vende, sale. Cero mantenimiento (la
idea de Nico: "un grupo con todos los que tengan Amazon / más de 20.000 / 30%
en liquidez / 30% en acciones argentinas").

Condiciones soportadas (todas opcionales, se combinan con Y):
  has_asset      → tiene ese ticker en cartera (cualquier broker)
  aum_min/max    → tamaño de la cartera en USD
  cash_pct_min   → % sin invertir (cash de cualquier moneda, a USD)
  class          → clase de activo + class_pct_min: 'ar_stock' | 'cedear' |
                   'bond' | 'fund' | 'crypto' | 'us_stock'
  losing         → los que están abajo del aportado

`excluded` permite sacar a mano a alguien puntual del resultado ("todos los de
Amazon menos Juan, que ya me dijo que no") sin romper el filtro.

La clasificación de activos NO inventa listas nuevas: reusa los universos que
ya usa el registro por chat (ai/trade_tickers.py) + el asset_type que persiste
el importador. Un activo que no cae en ninguno queda 'otro' y NO suma a ninguna
clase (mejor no clasificar que clasificar mal — el % tiene que ser defendible).
"""
from __future__ import annotations
from money_fmt import fmt_num

import json
import logging

log = logging.getLogger("advisor_groups")

CLASSES = ("ar_stock", "cedear", "bond", "fund", "crypto", "us_stock")
CLASS_LABEL = {
    "ar_stock": "acciones argentinas", "cedear": "CEDEARs", "bond": "bonos",
    "fund": "fondos (FCI)", "crypto": "cripto", "us_stock": "acciones de EE.UU.",
}
MAX_GROUPS = 30

# El mismo rótulo, con mayúscula: para encabezar una porción de torta (el
# informe del período). Sale de CLASS_LABEL y no de una segunda lista, para que
# "bonos" en una frase y "Bonos" en la torta no puedan divergir.
CLASS_TITLE = {k: v[0].upper() + v[1:] for k, v in CLASS_LABEL.items()}
CLASS_TITLE["otro"] = "Sin clasificar"


def classify(asset: str, asset_type: str = None, en_byma: bool = None) -> str:
    """Clase de un activo. El asset_type del importador manda cuando es
    inequívoco; si no, se resuelve por los universos de tickers conocidos.

    "¿Acción argentina?" es la MISMA regla que el diagnóstico de sesgo local
    (behavioral.es_accion_argentina): sus ADRs (YPF, PAM, TEO) cuentan en
    cualquier broker —antes un cliente 100 % en ADRs en Schwab quedaba afuera
    del grupo "acciones argentinas"— y un ticker del panel local, sólo si la
    tenencia está en la bolsa argentina (`en_byma`): CELU o BOLT en Schwab son
    empresas de EE.UU.

    "¿Cripto?" es la lista de la app (`cripto.es_cripto`, la que decide cómo se
    valúa). Hasta 2026-10-08 era la lista del chat (ai.trade_tickers.CRYPTO_TICKERS),
    a la que le faltan 21 que la app sí valúa como cripto (WBTC, stETH, EOS, ICX…):
    caían en "otro" y no sumaban a ningún grupo. ROSE, DASH y CVX no están en la
    lista (son acciones del catálogo): son cripto sólo si el importador las marcó
    CRYPTO."""
    a = (asset or "").upper().strip()
    if not a:
        return "otro"
    if a.startswith("FCI:"):
        return "fund"
    t = (asset_type or "").upper()
    if t == "CEDEAR":
        return "cedear"
    if t in ("BOND", "LETRA", "ON"):
        return "bond"
    if t in ("FUND", "FCI"):
        return "fund"
    if t == "CRYPTO":
        return "crypto"
    base = a[:-3] if a.endswith(".BA") else a
    if a.endswith(".BA"):
        en_byma = True
    try:
        from ai.trade_tickers import (CEDEAR_TICKERS, US_TICKERS)
        from behavioral import es_accion_argentina
        from cripto import es_cripto
    except Exception:
        return "otro"
    if es_cripto(base) and en_byma is not True:
        return "crypto"
    if es_accion_argentina(base, en_byma):
        return "ar_stock"
    if base in CEDEAR_TICKERS and a.endswith(".BA"):
        return "cedear"
    if base in US_TICKERS:
        return "us_stock"
    if base in CEDEAR_TICKERS:
        return "cedear"
    return "otro"


def clase_de_tenencia(asset: str, asset_type: str, broker: str, broker_currency: str) -> str:
    """La clase de UNA tenencia (un lote en un broker), como la cuentan los grupos.

    Es `classify` más la pregunta "¿está en la bolsa argentina?", que sale de
    dónde está el lote (moneda del broker, sub-cuenta "· USD", tipo CEDEAR) y no
    del nombre del ticker. Vive acá, en un solo lugar, porque la usan dos: el
    perfil de cada cliente para los grupos (`client_profiles`) y la torta por
    tipo del informe del período (`main._advisor_report_payload`). Si cada uno
    armara su `en_byma`, el informe podría decir "20 % en acciones argentinas"
    de un cliente que el grupo "acciones argentinas" no encuentra."""
    from behavioral import _en_bolsa_argentina
    en_byma = _en_bolsa_argentina({"asset": asset, "asset_type": asset_type,
                                   "broker": broker, "currency": broker_currency})
    return classify(asset, asset_type, en_byma)


# ─── Persistencia ─────────────────────────────────────────────────────────────

def list_groups(conn, uid: int) -> list:
    rows = conn.execute(
        "SELECT id, name, rules, excluded, created_at FROM advisor_groups "
        "WHERE advisor_uid=? ORDER BY created_at ASC", (uid,)).fetchall()
    out = []
    for r in rows:
        try:
            rules = json.loads(r["rules"] or "{}")
        except Exception:
            rules = {}
        try:
            excl = json.loads(r["excluded"] or "[]")
        except Exception:
            excl = []
        out.append({"id": r["id"], "name": r["name"], "rules": rules,
                    "excluded": excl, "created_at": r["created_at"]})
    return out


def get_group(conn, uid: int, gid: int):
    for g in list_groups(conn, uid):
        if g["id"] == gid:
            return g
    return None


def normalize_rules(raw: dict) -> dict:
    """Deja SOLO condiciones conocidas y con valores usables. Un grupo sin
    ninguna condición válida no se guarda (sería 'todos', que ya es el roster)."""
    r = raw or {}
    out = {}
    a = (r.get("has_asset") or "").strip().upper()
    if a:
        out["has_asset"] = a[:24]
    for k in ("aum_min", "aum_max", "cash_pct_min", "class_pct_min"):
        v = r.get(k)
        try:
            v = float(v)
        except (TypeError, ValueError):
            continue
        if v > 0:
            out[k] = v
    cls = (r.get("class") or "").strip().lower()
    if cls in CLASSES:
        out["class"] = cls
        out.setdefault("class_pct_min", 1.0)   # "tiene algo de" si no dio %
    elif "class_pct_min" in out:
        out.pop("class_pct_min")               # % sin clase no significa nada
    if r.get("losing"):
        out["losing"] = True
    return out


def describe(rules: dict) -> str:
    """La regla en criollo — el asesor tiene que entender qué mira el grupo."""
    r = rules or {}
    bits = []
    if r.get("has_asset"):
        bits.append(f"tienen {r['has_asset']}")
    if r.get("aum_min"):
        bits.append(f"tienen más de US$ {fmt_num(r['aum_min'], 0)}")
    if r.get("aum_max"):
        bits.append(f"tienen menos de US$ {fmt_num(r['aum_max'], 0)}")
    if r.get("cash_pct_min"):
        bits.append(f"tienen {r['cash_pct_min']:.0f}% o más sin invertir")
    if r.get("class"):
        bits.append(f"tienen {r.get('class_pct_min', 1):.0f}% o más en {CLASS_LABEL[r['class']]}")
    if r.get("losing"):
        bits.append("están perdiendo")
    return "Clientes que " + " y ".join(bits) if bits else "Todos tus clientes"


# ─── Evaluación ───────────────────────────────────────────────────────────────

def lotes_con_piso(conn, ids: list, valued: list, tc_blue: float, tc_mep: float) -> list:
    """Una fila por LOTE abierto (no efectivo) de esos clientes, valuada a
    mercado cuando el motor del libro la pudo valuar y AL COSTO cuando no (el
    piso: una tenencia vale al menos lo que costó). `valued` es lo que devolvió
    `main._advisor_positions_valued` para los mismos `ids`.

    Fila: {client_uid, asset (en mayúsculas), asset_type, broker,
    broker_currency, is_ar_market, value_usd, a_costo}.

    La usan los dos que reparten una cartera ENTERA: los grupos
    (`client_profiles`) y el informe del período (`main._advisor_report_payload`,
    sus tortas y sus «Principales tenencias»). Antes el piso al costo vivía sólo
    en los grupos y el informe sacaba de las tortas lo que no tenía cotización
    y repartía el 100 % entre el resto (revisión de la tanda 1, 02/12).

    ⚠️ Se casa LOTE A LOTE, no por activo: positions tiene una fila por lote
    abierto (así lo escribe el rebuild del importador, y el mismo activo en dos
    brokers son dos filas más). Agregar por (cliente, activo) y sumar ese
    agregado en cada fila multiplicaba la cartera por la cantidad de lotes —con
    3 compras de AAPL, US$ 15.000 se leían como US$ 45.000—.

    `is_ar_market` de un lote valuado es el del motor; el de uno al costo sale
    de la MISMA regla (tipo CEDEAR, o broker en pesos o sub-cuenta «· USD» de
    uno en pesos: `snapshots_job._broker_name_sets`).

    Cada valor de mercado se empareja con SU lote por el id de la posición
    (`position_id`): por orden de lista, dos lotes del mismo activo en el mismo
    broker podían cruzarse valor, tipo y mercado.

    El costo de un lote sin cotización lo pasa a dólares el MOTOR
    (`snapshots_job.position_cost_usd`), que decide por la moneda del LOTE: una
    ON comprada en dólares dentro de un broker en pesos no se divide por el MEP,
    y un lote comprado en pesos en una cuenta en dólares sí. Antes se decidía
    por la moneda del broker (revisión de la tanda 1, 02/12: US$ 10.000 se leían
    como US$ 7). Un lote cuyo broker ya no existe (borrado o renombrado sin
    cascada) queda AFUERA, como en el motor: sin la moneda de la cuenta no hay
    conversión que no sea un invento."""
    if not ids:
        return []
    from snapshots_job import _broker_name_sets, position_cost_usd
    ph = ",".join("?" * len(ids))
    mkt = {v.get("position_id"): v for v in (valued or []) if v.get("position_id") is not None}

    brokers = {}
    for b in conn.execute(
            f"SELECT * FROM brokers WHERE user_id IN ({ph})", ids).fetchall():
        brokers.setdefault(b["user_id"], []).append(dict(b))
    mercados = {cid: _broker_name_sets(bs) for cid, bs in brokers.items()}
    moneda_de = {(cid, b["name"]): b["currency"] for cid, bs in brokers.items() for b in bs}

    out = []
    for r in conn.execute(
            f"""SELECT * FROM positions
                WHERE user_id IN ({ph}) AND COALESCE(is_cash,0)=0
                ORDER BY id""", ids).fetchall():
        p = dict(r)
        cid = p["user_id"]
        asset = (p.get("asset") or "").upper()
        if not asset:
            continue
        bc = moneda_de.get((cid, p.get("broker")))
        if bc is None:
            continue   # broker huérfano: el motor tampoco lo valúa
        v = mkt.get(p.get("id"))
        if v is not None:
            val, is_ar, a_costo = float(v.get("value_usd") or 0), bool(v.get("is_ar_market")), False
        else:
            # Sin cotización: el costo es el piso, convertido por el motor.
            try:
                val = float(position_cost_usd(p, bc, tc_blue, tc_mep) or 0)
            except Exception as ex:
                log.warning("lotes_con_piso: costo del lote %s: %s", p.get("id"), ex)
                continue
            ars_names, ar_usd_names = mercados.get(cid, (set(), set()))
            is_ar = ((p.get("asset_type") or "").upper() == "CEDEAR"
                     or p.get("broker") in ars_names or p.get("broker") in ar_usd_names)
            a_costo = True
        out.append({"client_uid": cid, "asset": asset, "asset_type": p.get("asset_type"),
                    "broker": p.get("broker"), "broker_currency": bc,
                    "is_ar_market": is_ar, "value_usd": val, "a_costo": a_costo})
    return out


def client_profiles(conn, uid: int, price_cache: dict = None) -> dict:
    """{client_uid: perfil} con lo que necesitan las condiciones: valor total,
    cash, y cuánto pesa cada clase de activo. Usa la MISMA valuación que el
    libro para que los % no discutan con el resto de la app."""
    import advisor_brief
    links = conn.execute(
        """SELECT ac.client_uid, ac.label, ac.phone, u.name FROM advisor_clients ac
           JOIN users u ON u.id = ac.client_uid
           WHERE ac.advisor_uid=? AND ac.status='active'""", (uid,)).fetchall()
    if not links:
        return {}
    labels = {r["client_uid"]: (r["label"] or r["name"] or f"Cliente {r['client_uid']}")
              for r in links}
    ids = list(labels)
    ph = ",".join("?" * len(ids))

    tc_blue, tc_mep = advisor_brief._fx(conn)
    try:
        import main
        valued, _sk = main._advisor_positions_valued(conn, ids, tc_blue, tc_mep)
    except Exception as ex:
        log.warning("groups: valuación falló: %s", ex)
        valued = []

    prof = {cid: {"client_uid": cid, "label": labels[cid], "phone": None,
                  "holdings": 0.0, "cash_usd": 0.0, "assets": set(),
                  "by_class": {c: 0.0 for c in CLASSES}} for cid in ids}
    for r in links:
        prof[r["client_uid"]]["phone"] = r["phone"]

    # Valor a mercado cuando lo hay. OJO: el motor del libro EXCLUYE las
    # posiciones sin precio conocido (correcto para el P&L), pero para AGRUPAR
    # eso haría desaparecer a un cliente entero por un ticker raro → acá el
    # costo es el PISO: una cartera vale al menos lo que costó.
    # El motor devuelve UNA FILA POR LOTE (positions tiene una fila por lote
    # abierto: así lo escribe el rebuild del importador, y el mismo activo en
    # dos brokers son dos filas más). Por eso se casa LOTE A LOTE y no por
    # activo: agregar por (cliente, activo) y después sumar ese agregado en
    # cada fila multiplicaba la cartera por la cantidad de lotes — con 3
    # compras de AAPL, US$ 15.000 se leían como US$ 45.000 y el cliente
    # entraba a un grupo "más de US$ 20.000" que no le corresponde.
    for lote in lotes_con_piso(conn, ids, valued, tc_blue, tc_mep):
        p = prof.get(lote["client_uid"])
        if not p:
            continue
        asset, val = lote["asset"], lote["value_usd"]
        p["holdings"] += val
        p["assets"].add(asset[:-3] if asset.endswith(".BA") else asset)
        # En qué mercado está: la misma decisión que valúa la posición (moneda
        # del broker, sub-cuenta "· USD" de un broker argentino, tipo CEDEAR).
        cls = clase_de_tenencia(asset, lote["asset_type"], lote["broker"], lote["broker_currency"])
        if cls in p["by_class"]:
            p["by_class"][cls] += val

    # Cash (cualquier moneda → USD al MEP) y el aportado para "están perdiendo".
    for r in conn.execute(
            f"""SELECT p.user_id u, p.invested inv, COALESCE(b.currency,'ARS') c
                FROM positions p LEFT JOIN brokers b
                  ON b.user_id=p.user_id AND b.name=p.broker
                WHERE p.user_id IN ({ph}) AND p.is_cash=1""", ids).fetchall():
        amt = float(r["inv"] or 0)
        usd = amt / tc_mep if (r["c"] == "ARS" and tc_mep) else amt
        if usd > 0 and r["u"] in prof:
            prof[r["u"]]["cash_usd"] += usd
    # ⚠️ "ESTÁN PERDIENDO" SE JUZGA CON EL ÚLTIMO CIERRE A MERCADO, no con la
    # última foto. La última foto puede ser:
    #   · la que fabricó el import: su valor ES EL COSTO (la cadena contable, con lo
    #     no realizado en 0), así que "vale menos que lo aportado" no dice si pierde,
    #     dice si realizó pérdidas;
    #   · la de media rueda que escribe la app cuando alguien abre la cuenta: con
    #     "última foto y que sea apta", el cliente SALÍA del grupo —y de las alertas
    #     atadas a él— el día que el asesor lo miraba.
    # Es la misma punta que la tarjeta Mejor/Peor (`main._ultimo_cierre`).
    import main as _main
    for cid, filas in _main._serie_reciente_del_libro(conn, ids).items():
        c = _main._ultimo_cierre(filas)
        if cid in prof and c is not None:
            prof[cid]["snap_value"] = c["total_value"]
            prof[cid]["net_deposited"] = c["net_deposited"]

    for p in prof.values():
        p["total_usd"] = p["holdings"] + p["cash_usd"]
        p["cash_pct"] = (p["cash_usd"] / p["total_usd"] * 100) if p["total_usd"] > 0 else 0.0
        p["class_pct"] = {c: (v / p["total_usd"] * 100 if p["total_usd"] > 0 else 0.0)
                          for c, v in p["by_class"].items()}
    return prof


def matches(profile: dict, rules: dict) -> bool:
    """¿Este cliente cumple TODAS las condiciones? Sin datos suficientes → NO
    entra (mejor un grupo corto que uno con clientes que no corresponden)."""
    r = rules or {}
    total = profile.get("total_usd") or 0.0
    if r.get("has_asset") and r["has_asset"] not in profile.get("assets", set()):
        return False
    if r.get("aum_min") is not None and not (total >= r["aum_min"]):
        return False
    if r.get("aum_max") is not None and not (0 < total <= r["aum_max"]):
        return False
    if r.get("cash_pct_min") is not None:
        if total <= 0 or profile.get("cash_pct", 0) < r["cash_pct_min"]:
            return False
    if r.get("class"):
        if total <= 0:
            return False
        if profile.get("class_pct", {}).get(r["class"], 0) < r.get("class_pct_min", 1):
            return False
    if r.get("losing"):
        nd = profile.get("net_deposited")
        sv = profile.get("snap_value")
        if nd is None or sv is None or nd <= 0 or sv >= nd:
            return False
    return True


def evaluate(conn, uid: int, rules: dict, excluded=None) -> list:
    """Clientes que caen en el grupo, con el dato que lo justifica."""
    prof = client_profiles(conn, uid)
    excl = set(excluded or [])
    out = []
    for cid, p in prof.items():
        if cid in excl or not matches(p, rules):
            continue
        out.append({
            "client_uid": cid, "label": p["label"], "phone": p.get("phone"),
            "total_usd": round(p["total_usd"]),
            "cash_pct": round(p["cash_pct"]),
            "class_pct": {c: round(v) for c, v in p["class_pct"].items() if v >= 1},
        })
    out.sort(key=lambda r: -r["total_usd"])
    return out
