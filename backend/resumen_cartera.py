"""Resumen de tu cartera — cuánto ganó o perdió al cierre de cada día hábil, y
los viernes también la semana. Por mail, por notificación, o las dos.

Lo pidió un usuario PRO (2026-12-02: «notificaciones que digan cuánto rindió la
cartera de forma diaria y semanal») y lo decidió Nico: sale en la MISMA vuelta
que el mail de cierre del asesor (`/api/advisor/brief/run-cron?kind=close`), que
pasa a correr a las 18:30 de Argentina. A esa hora ya cerraron las dos ruedas:
BYMA a las 17:00 y Wall Street a las 16:00 de Nueva York, que son las 18:00 de
Argentina de noviembre a marzo. A las 17:15, cuando corría el del asesor, una
acción de EE.UU. comprada directo todavía cotizaba: el mail habría dicho «así
cerraste» con la rueda abierta.

═══════════════════════════════════════════════════════════════════════════
⚠️ ACÁ NO HAY NINGUNA CUENTA DEL RENDIMIENTO. Los dos números son los de
Reportes: `main._portfolio_snapshot_summary` con el valor vivo de
`main._valor_vivo_mercado` (Δ último cierre y Δ 7 días, los mismos que lee el
chat y el ✦ del inicio). Es la versión del servidor de las tarjetas «Hoy» y
«1S» del Dashboard (`main._snapshot_delta`, con su tabla de casos compartida con
el frontend: `tests/fixtures/rendimiento_pantalla.json`). Ahí viven los
cuidados que costaron auditorías: descontar la plata que entró o salió, la base
que tiene que ser un cierre medido, la cota de cordura para un número roto y el
% de la semana con Dietz.

⚠️ «LA MISMA CUENTA» NO ES «EL MISMO NÚMERO EN TODA PANTALLA», y el mail no lo
promete (auditoría del 2026-12-03). El valor vivo es el de las 18:30, no el de
cuando la persona abre la app; y el Dashboard suma los plazos fijos y valúa al
dólar que eligió la persona (CCL, por ejemplo). El cierre de comparación sí es el
mismo desde el 2026-12-03: el servidor acepta lo que acepta la tarjeta «Hoy»
(`main._acepta_de_cierre`, decisión de Nico).

⚠️ Y LA APP TIENE DOS «HOY». La tarjeta «Hoy» (la de arriba del mail) es en
dólares desde la foto de anoche; «Var. día» de la Cartera y el «Hoy tus activos, papel por papel»
del mapa miden cada papel contra su cierre anterior, sin el dólar. Con la
cartera en pesos dan distinto todos los días que se mueve el MEP: el primer
reclamo fue ése (2026-12-03, mail −0,35 %, Cartera −0,67 %). Cuando difieren, el
mail dice las dos con dónde verlas (`_linea_papel`).

Lo que decide este módulo es CUÁNDO mandar y CÓMO decirlo:
  · cuándo: días hábiles, con las dos ruedas cerradas y antes de la foto de la
    noche (`toca`). Si el cron pega antes, no sale nada y el parte al admin lo
    dice (`emails.send_cierre_run_admin`): es la señal de que el cron quedó en el
    horario viejo.
  · con qué precios: SÓLO los de esta corrida (`snapshots_job.completar_precios`
    con su reintento). Nunca el último precio de ayer: con Yahoo caído, el
    relleno de la pantalla daba «así cerró tu cartera hoy: +0,0 %» (auditoría
    del 2026-12-03). Si Yahoo no dio ni la mitad, no corre; si a una cartera le
    faltan más del 5 % (el piso de cobertura), a esa persona no se le manda, sin
    dejar fila: si el cron se vuelve a correr ese día, se intenta de nuevo.
  · con qué dólar: el de hoy, bajado al empezar la vuelta
    (`main._dolar_del_cierre`). Sin él no corre.
  · el día: `delta_1d`. Si la base no es el cierre de ayer (faltó una foto), el
    rótulo dice cuántos días mide (`advisor_brief.tramo`), nunca «hoy»: tampoco
    en el asunto ni en el título de la notificación.
  · la semana, los viernes: `delta_7d`, que un viernes mide desde el cierre del
    viernes anterior.
  · a quién y por dónde: `alerts_engine.entrega` y `enviar`, la misma puerta que
    todos los avisos (una cuenta que administra un asesor le llega al asesor,
    con el nombre del cliente). Una cuenta en pausa no lo recibe: no puede
    entrar a apagarlo.
  · de a uno y con freno: `emails.Tanda`, la regla de los envíos marcados. Con
    el proveedor de mails caído la corrida se frena y lo que falta queda para
    la próxima vez que se corra el cron.

Sin feriados: un día con las dos ruedas cerradas (Navidad, Año Nuevo) el mail
sale igual, con lo que se movió el cripto y el dólar.
"""
from __future__ import annotations

import json
import logging
from datetime import date, datetime

from money_fmt import fmt_money, fmt_num

log = logging.getLogger("resumen_cartera")

CANALES = ("mail", "push", "ambos", "no")

# Cuántos activos se nombran entre los que más subieron y los que más bajaron.
TOP_MOVIMIENTOS = 3
# Dónde se lee el último resumen (lo abre la notificación y «Leer el último» de
# Alertas): `frontend/src/pages/ResumenCartera.jsx`, con `ultimo`.
URL_ULTIMO = "/resumen-cartera"

# Minutos después del cierre de la última rueda: lo que tarda el proveedor en
# publicar el precio de cierre y no el de un minuto antes.
MARGEN_DEL_CIERRE_MIN = 15
# Hasta qué hora (Argentina) puede salir: a las 23:59 se escribe la foto de la
# noche y el día cambia. Un cron atrasado hasta acá no manda nada.
ULTIMA_HORA = (23, 30)
# Si Yahoo no dio ni esta parte de los símbolos de todas las carteras, la vuelta
# no corre: no es una cartera con un hueco, es la fuente caída.
MINIMO_DE_PRECIOS = 0.5
VIERNES = 4
URL_CARTERA = "/dashboard"
# Donde se cambia el canal o se apaga: la tarjeta de «Crear alerta» (en «Mis
# alertas» la fila sólo tiene el interruptor de apagar).
URL_AJUSTES = "/alertas?tab=crear"

# Por qué no le salió el resumen a alguien, para el parte del admin.
MOTIVOS = {
    "ya_salio": "ya se le había mandado hoy",
    "en_pausa": "su cuenta está en pausa (no eligió plan): no puede entrar a apagarlo",
    "sin_cartera": "no tiene posiciones para valuar",
    "sin_precios_de_hoy": ("le faltan precios de hoy para más del 5 % de su cartera: no se "
                           "manda un número con precios de ayer"),
    "paso_la_medianoche": "la vuelta pasó la medianoche: ya es otro día",
    "sin_cierre": ("no hay un cierre medido con qué comparar, o el número no pasó el control "
                   "de cordura (un salto que no explica ningún aporte)"),
    "no_llego": ("se armó pero no llegó por ningún lado (pidió notificación y no tiene un "
                 "celular con las notificaciones activadas, o el mail rebotó): se vuelve a "
                 "intentar si se corre el cron otra vez"),
    "incierto": ("el proveedor de mails no contestó: no se sabe si llegó, y no se reintenta "
                 "para no mandarlo dos veces"),
    "frenado": ("no se intentó: el proveedor de mails dejó de contestar y la corrida se "
                "frenó; sale si se vuelve a correr el cron"),
    "error": "falló el armado",
}


# ─── La preferencia ──────────────────────────────────────────────────────────

def canal(conn, uid: int) -> str:
    """'mail' | 'push' | 'ambos' | 'no'. Sin fila: 'no'. Es opt-in, como el
    resumen de los sábados y el del mercado: un mail diario que nadie pidió es
    cómo se llega a la pestaña «Actualizaciones» de Gmail."""
    row = conn.execute("SELECT canal FROM resumen_cartera_prefs WHERE user_id=?",
                       (uid,)).fetchone()
    return row["canal"] if row and row["canal"] in CANALES else "no"


def guardar_canal(conn, uid: int, via: str) -> None:
    if via not in CANALES:
        raise ValueError("canal inválido")
    conn.execute(
        """INSERT INTO resumen_cartera_prefs (user_id, canal) VALUES (?, ?)
           ON CONFLICT(user_id) DO UPDATE
             SET canal = excluded.canal, updated_at = datetime('now')""",
        (uid, via))


def _personas(conn) -> list:
    """Quienes lo tienen prendido (por mail, por notificación o por las dos)."""
    rows = conn.execute(
        """SELECT p.user_id FROM resumen_cartera_prefs p
           JOIN users u ON u.id = p.user_id
           WHERE p.canal IN ('mail', 'push', 'ambos')
           ORDER BY p.user_id""").fetchall()
    return [r["user_id"] for r in rows]


# ─── Cuándo ──────────────────────────────────────────────────────────────────

def _ahora() -> datetime:
    """El instante de la corrida, en UTC. Aparte para que las pruebas lo fijen
    (como `senales_semana._ahora`): el cron no manda la hora."""
    return datetime.utcnow()


def toca(now: datetime) -> tuple:
    """(sí/no, motivo). Sí cuando es día hábil, ya cerraron las DOS ruedas (con
    `MARGEN_DEL_CIERRE_MIN` de más) y todavía no es la hora de la foto de la
    noche. `now` en UTC, como lo pega el cron.

    La hora del cierre de cada rueda es la de `alerts_engine` (`ya_cerro`, con
    `_SESION_US` y `_SESION_BYMA`): no se escribe acá una segunda vez."""
    from alerts_engine import ya_cerro
    from fechas import en_art
    art = en_art(now)
    if art.weekday() >= 5:
        return False, "fin de semana"
    if (art.hour, art.minute) >= ULTIMA_HORA:
        return False, "ya es casi medianoche: la foto de la noche está por escribirse"
    if not ya_cerro("byma", now, MARGEN_DEL_CIERRE_MIN):
        return False, "todavía no cerró BYMA"
    if not ya_cerro("us", now, MARGEN_DEL_CIERRE_MIN):
        return False, "todavía no cerró Wall Street"
    return True, None


# ─── Qué dice ────────────────────────────────────────────────────────────────

def armar(conn, uid: int, hoy: date, precios: dict, frescos_desde: str) -> dict:
    """Los números de hoy de `uid`, o {'motivo': …} si no hay que mandarle nada.

    {'hoy': delta_1d | None, 'semana': delta_7d | None (sólo los viernes)}

    `precios`: los que bajó esta corrida; `frescos_desde`: el comienzo de la
    corrida. Con eso `_valor_vivo_mercado` no rellena con precios de otro día.
    Los deltas son los de `main._snapshot_delta` tal cual ({usd, pct, prev_date,
    dias, desde, flows}): ver el docstring del módulo."""
    import main
    if conn.execute("SELECT 1 FROM positions WHERE user_id=? LIMIT 1",
                    (uid,)).fetchone() is None:
        return {"motivo": "sin_cartera"}
    valor = main._valor_vivo_mercado(conn, uid, precios=precios, frescos_desde=frescos_desde)
    if not valor:
        return {"motivo": "sin_precios_de_hoy"}
    s = main._portfolio_snapshot_summary(conn, uid, broker_filter="global",
                                         live_value_override=valor) or {}
    # Con valor vivo la punta es HOY. Si no lo es, ya es otro día.
    if str(s.get("latest_date") or "")[:10] != hoy.isoformat():
        return {"motivo": "paso_la_medianoche"}
    d1 = s.get("delta_1d")
    d7 = s.get("delta_7d") if hoy.weekday() == VIERNES else None
    if not d1 and not d7:
        return {"motivo": "sin_cierre"}
    # Qué lo explica: los activos que más subieron y más bajaron hoy. Si falla,
    # el resumen sale igual sin esa parte: el resultado es lo principal.
    try:
        movimientos = lo_que_mas_movio(uid)
    except Exception as ex:
        log.warning("resumen de la cartera: lo que más se movió falló uid=%s: %s: %s",
                    uid, type(ex).__name__, ex)
        movimientos = None
    return {"hoy": d1, "semana": d7, "fecha": hoy.isoformat(), "movimientos": movimientos}


def lo_que_mas_movio(uid: int, top: int = TOP_MOVIMIENTOS):
    """{'suben': [...], 'bajan': [...]} — los activos que más subieron y los que
    más bajaron HOY, en plata, o None si hoy no se midió ninguno.

    Pedido de Nico al ver el primer resumen (2026-12-03): «no te dice qué cosas
    se movieron más de tu cartera… para explicar a qué se debió ese movimiento».

    ⚠️ NO ES UNA CUENTA NUEVA. Es LA de «qué se movió hoy» de la app:
    `main._lotes_del_dia` + `cartera_hoy.armar` (`activos_que_mas_movieron`), la
    misma del chat y del «Mapa de tu cartera», con los precios de la columna
    «Var. día» de Posiciones. Ahí viven sus reglas: cada lote medido contra el
    cierre anterior con la misma cantidad y el mismo dólar (es lo que se movió
    el PRECIO, no el dólar), lo comprado hoy desde el precio de compra, y un
    precio que no cuadra queda sin medir. Sólo entran los de la rueda de HOY
    (`es_hoy`): lo de otro día no se llama «hoy». Ordenados por plata, no por %:
    un +8 % en una posición de US$ 20 no explica el día de nadie.

    `papel`: la suma de todos, «papel por papel» ({usd, pct} o None): el renglón
    «Hoy tus activos, papel por papel» del mapa (`cartera_hoy.la_cartera_hoy`). NO es el número de
    arriba del resumen, y la diferencia es real: el de arriba es en dólares desde
    la foto de anoche (la tarjeta «Hoy»), así que incluye lo que se movió el dólar
    MEP y parte del último precio operado ayer; éste mide cada papel contra su
    cierre anterior con el dólar quieto, como «Var. día». Lo reclamó un usuario
    el 2026-12-03 («no concuerda con la app»): el mail decía −0,35 % y la Cartera
    −0,67 % (medido: +US$ 24 del MEP, +US$ 30 de la base). Ver `_linea_papel`."""
    import cartera_hoy as _ch
    import main
    hoy, lotes, mercados, _tc = main._lotes_del_dia(uid)
    resumen = _ch.armar(lotes, hoy, mercados, top=max(len(lotes), 1))
    filas = [f for f in (resumen.get("activos_que_mas_movieron") or [])
             if f.get("es_hoy") and f.get("usd") is not None]
    papel = _ch.la_cartera_hoy(resumen)

    def _item(f):
        return {"asset": f["asset"], "usd": f["usd"], "pct": f.get("pct"),
                "comprado_hoy": bool(f.get("comprado_hoy"))}

    suben = [_item(f) for f in sorted((f for f in filas if f["usd"] >= 0.01),
                                      key=lambda f: -f["usd"])][:top]
    bajan = [_item(f) for f in sorted((f for f in filas if f["usd"] <= -0.01),
                                      key=lambda f: f["usd"])][:top]
    if not (suben or bajan or papel):
        return None
    return {"suben": suben, "bajan": bajan,
            "papel": {"usd": papel["usd"], "pct": papel["pct"]} if papel else None}


def _monto(usd) -> str:
    """'+US$ 320,15' / '−US$ 1.205,40', con centavos, como Reportes."""
    v = float(usd or 0)
    return ("+" if v > 0 else "") + fmt_money(v, "USD")


def _pct(pct) -> str:
    return f"{fmt_num(pct, 1, signed=True)}%".replace("-", "−")


def _dia_corto(iso: str) -> str:
    d = date.fromisoformat(str(iso)[:10])
    return f"{d.day:02d}/{d.month:02d}"


_DIAS = ("lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo")


def _dia_con_nombre(iso: str) -> str:
    """'viernes 27/11'. El nombre sale de la FECHA, no se supone: la base de la
    semana puede ser un jueves si faltó la foto del viernes (revisión del
    2026-12-02: decía «el cierre del viernes 26/11» de un jueves)."""
    d = date.fromisoformat(str(iso)[:10])
    return f"{_DIAS[d.weekday()]} {_dia_corto(iso)}"


def _rotulo_de_la_semana(d: dict) -> str:
    """'Esta semana' sólo si mide 7 días (del cierre del viernes pasado al de
    hoy); si la base es otra, cuántos días mide de verdad."""
    return "Esta semana" if d.get("dias") == 7 else f"En los últimos {d.get('dias')} días"


def _en_la_semana(d: dict) -> str:
    """El mismo rótulo, para el medio de una frase (el asunto y el push)."""
    return "en la semana" if d.get("dias") == 7 else f"en los últimos {d.get('dias')} días"


def _rotulo_del_dia(d: dict, hoy_iso: str) -> str:
    """'Hoy' si la base es el cierre de ayer; si faltó una foto, cuántos días
    mide, con la MISMA forma de decirlo que el mail del asesor y su alerta."""
    import advisor_brief
    t = advisor_brief.tramo(str(d["prev_date"])[:10], hoy_iso)
    return "Hoy" if t["dias"] == 1 else t["rotulo"][0].upper() + t["rotulo"][1:]


def _cuando(d: dict, hoy_iso: str) -> str:
    """El rótulo del día para el medio de una frase: 'hoy' o 'en los últimos 3
    días'. LA forma de decirlo en el asunto, el push y su título (auditoría del
    2026-12-03: el asunto de los viernes decía «hoy» de un número de dos días)."""
    rot = _rotulo_del_dia(d, hoy_iso)
    return "hoy" if rot == "Hoy" else rot[0].lower() + rot[1:]


def _frase_de_flujos(flows, tu: dict) -> str:
    """La plata que entró o salió en el tramo: ya está descontada del resultado
    (no es ganancia ni pérdida), y decirlo evita la pregunta «¿por qué subió
    tanto mi cartera?». Menos de un dólar es redondeo: no se nombra."""
    f = float(flows or 0)
    if abs(f) < 1:
        return ""
    if f > 0:
        return f" Entraron {fmt_money(f, 'USD')}, que no cuentan como ganancia."
    return f" {tu['salio']} {fmt_money(-f, 'USD')}, que no cuenta como pérdida."


def _un_movimiento(m: dict) -> str:
    """'NVDA +US$ 120,50 (+3,2%)'. Lo comprado hoy se mide desde el precio de
    compra (`cartera_hoy`), y se dice."""
    nombre = m["asset"] + (" (comprado hoy)" if m.get("comprado_hoy") else "")
    pct = f" ({_pct(m['pct'])})" if m.get("pct") is not None else ""
    return f"{nombre} {_monto(m['usd'])}{pct}"


def _linea_papel(d1: dict, movs, hoy_iso: str):
    """El renglón «papel por papel» cuando NO dice lo mismo que el de arriba, o None.

    La app tiene dos respuestas a «¿cuánto se movió hoy?» y el mail no puede
    elegir una sola sin contradecir a la otra: la tarjeta «Hoy» (en dólares desde
    la foto de anoche, la del renglón de arriba) y «Var. día» de la Cartera con el
    «Hoy tus activos, papel por papel» del mapa (cada papel contra su cierre anterior, sin el
    dólar). Con todo en pesos y el MEP moviéndose, dan distinto (ver
    `lo_que_mas_movio`). Se dicen las dos, cada una con dónde verla.

    Sólo si el de arriba es de HOY (si faltó una foto mide más días y no se
    comparan) y si los dos, como se escriben, dan distinto: si coinciden, el
    renglón no agrega nada."""
    papel = (movs or {}).get("papel")
    if not d1 or not papel or papel.get("pct") is None:
        return None
    if _rotulo_del_dia(d1, hoy_iso) != "Hoy" or _pct(papel["pct"]) == _pct(d1["pct"]):
        return None
    return (f"Papel por papel, cada uno contra su cierre de ayer: "
            f"{_monto(papel['usd'])} ({_pct(papel['pct'])}). Es lo que ves en «Var. día» "
            f"de la Cartera. Arriba da distinto porque se mide en dólares desde la foto "
            f"de anoche, y eso incluye lo que se movió el dólar.")


def _lineas_de_movimientos(movs) -> list:
    """Los renglones de qué lo explica: lo que más subió y lo que más bajó hoy."""
    if not movs:
        return []
    out = []
    if movs.get("suben"):
        out.append("Lo que más subió hoy: " + ", ".join(_un_movimiento(m) for m in movs["suben"]) + ".")
    if movs.get("bajan"):
        out.append("Lo que más bajó hoy: " + ", ".join(_un_movimiento(m) for m in movs["bajan"]) + ".")
    return out


def contenido_del_mail(r: dict, cuenta: str = None, hora: str = None) -> dict:
    """Los argumentos de `emails.send_alert_email`. `cuenta`: el nombre del
    cliente cuando la cuenta la administra un asesor (lo pasa
    `alerts_engine.entrega`): entonces no es «tu cartera», es la suya.

    No dice cuánto vale la cartera ni que «es el mismo número que ves en Rendi»
    (lo decía hasta la auditoría del 2026-12-03): el Dashboard suma los plazos
    fijos y valúa al dólar que eligió cada uno, y el valor de las 18:30 no es el
    de cuando se abre la app. Ver el docstring del módulo."""
    tu = {"cartera": "tu cartera", "Cartera": "Tu cartera", "salio": "Sacaste"}
    if cuenta:
        # `entrega` ya le pone «[Juan]» adelante al asunto y «en la cuenta de
        # Juan,» a la oración: acá va «su», no el nombre otra vez.
        tu = {"cartera": "su cartera", "Cartera": "Su cartera", "salio": "Salieron"}
    d1, d7 = r.get("hoy"), r.get("semana")
    hoy_iso = r["fecha"]
    lineas = []
    if d1:
        lineas.append(f"{_rotulo_del_dia(d1, hoy_iso)}: {_monto(d1['usd'])} ({_pct(d1['pct'])}), "
                      f"contra el cierre del {_dia_corto(d1['prev_date'])}."
                      + _frase_de_flujos(d1.get("flows"), tu))
    # La otra respuesta de la app a «cuánto se movió hoy», si no coincide.
    papel = _linea_papel(d1, r.get("movimientos"), hoy_iso)
    if papel:
        lineas.append(papel)
    # Qué lo explica (pedido de Nico, 2026-12-03): lo que más subió y más bajó hoy.
    lineas += _lineas_de_movimientos(r.get("movimientos"))
    if d7:
        if d7.get("desde"):
            # La base no es el cierre del viernes pasado (faltó esa foto): el
            # rótulo dice desde cuándo mide, como el chip del Dashboard.
            lineas.append(f"Desde el {_dia_corto(d7['desde'])}: {_monto(d7['usd'])} "
                          f"({_pct(d7['pct'])}). No hay un cierre medido del viernes pasado."
                          + _frase_de_flujos(d7.get("flows"), tu))
        else:
            lineas.append(f"{_rotulo_de_la_semana(d7)}: {_monto(d7['usd'])} ({_pct(d7['pct'])}), "
                          f"desde el cierre del {_dia_con_nombre(d7['prev_date'])}."
                          + _frase_de_flujos(d7.get("flows"), tu))
    # El asunto nombra los números: es lo que decide si el mail se abre.
    if d7 and d1:
        heading = (f"{tu['Cartera']}: {_monto(d7['usd'])} ({_pct(d7['pct'])}) {_en_la_semana(d7)}, "
                   f"{_monto(d1['usd'])} ({_pct(d1['pct'])}) {_cuando(d1, hoy_iso)}")
    elif d7:
        heading = f"{tu['Cartera']}: {_monto(d7['usd'])} ({_pct(d7['pct'])}) {_en_la_semana(d7)}"
    else:
        heading = f"{tu['Cartera']} {_cuando(d1, hoy_iso)}: {_monto(d1['usd'])} ({_pct(d1['pct'])})"
    a_las = f" de las {hora}" if hora else " del cierre"
    detail = f"así cerró {tu['cartera']}, en dólares y con los precios{a_las}:"
    return {
        "heading": heading, "detail": detail, "lines": lineas,
        "cta_path": URL_CARTERA, "cta_label": "Ver la cartera",
        "pie": ("Te llega cada día hábil al cierre porque lo activaste.",
                "Cambiar o desactivar", URL_AJUSTES),
    }


def texto_del_push(r: dict) -> str:
    d1, d7 = r.get("hoy"), r.get("semana")
    partes = []
    if d1:
        partes.append(f"{_monto(d1['usd'])} ({_pct(d1['pct'])}) {_cuando(d1, r['fecha'])}")
    if d7:
        partes.append(f"{_monto(d7['usd'])} ({_pct(d7['pct'])}) {_en_la_semana(d7)}")
    return " · ".join(partes)


def titulo_del_push(r: dict, cuenta: str = None) -> str:
    """'Tu semana' (viernes), 'Tu cartera hoy', o 'Tu cartera' si el día mide
    más de uno (faltó una foto): el título no dice «hoy» de algo que no lo es.
    Para un cliente del asesor, «[Juan] Su …»: «[Juan] Tu cartera» se leía como
    la del asesor."""
    tu, su = ("Su", "su") if cuenta else ("Tu", "tu")
    if r.get("semana"):
        texto = f"{tu} semana"
    elif r.get("hoy") and _cuando(r["hoy"], r["fecha"]) == "hoy":
        texto = f"{tu} cartera hoy"
    else:
        texto = f"{tu} cartera"
    return f"[{cuenta}] {texto}" if cuenta else texto


# ─── La corrida ──────────────────────────────────────────────────────────────

def ultimo(conn, uid: int):
    """El ÚLTIMO resumen que se le mandó a `uid`, para leerlo en la app
    («Leer el último» de Alertas y lo que abre la notificación), o None.

    Con el MISMO texto que el mail: se vuelve a armar con `contenido_del_mail`
    desde lo que se guardó al mandarlo (`resumen_cartera_envios.contenido`). Uno
    solo, como el resumen del mercado (`market_brief.ultimo_resumen`): cuando
    llega el de hoy, el de ayer deja de verse."""
    try:
        row = conn.execute(
            "SELECT fecha, contenido FROM resumen_cartera_envios "
            "WHERE user_id=? AND contenido IS NOT NULL ORDER BY fecha DESC LIMIT 1",
            (uid,)).fetchone()
    except Exception as ex:
        log.warning("resumen de la cartera: no se pudo leer el último de uid=%s: %s", uid, ex)
        return None
    if not row:
        return None
    try:
        guardado = json.loads(row["contenido"])
        m = contenido_del_mail(guardado["r"], None, guardado.get("hora"))
    except Exception as ex:
        log.warning("resumen de la cartera: el último de uid=%s no se pudo leer: %s", uid, ex)
        return None
    return {"fecha": str(row["fecha"])[:10], "hora": guardado.get("hora"),
            "titulo": m["heading"], "detalle": m["detail"], "lineas": m["lines"]}


def _ya_salio(conn, uid: int, fecha: str) -> bool:
    return conn.execute("SELECT 1 FROM resumen_cartera_envios WHERE user_id=? AND fecha=?",
                        (uid, fecha)).fetchone() is not None


def correr(get_db, now: datetime = None, *, precios: dict = None, solo: int = None,
           dolar_de_hoy: bool = True) -> dict:
    """El resumen de hoy para todos los que lo prendieron. Lo llama la vuelta de
    cierre (`main._vuelta_de_cierre`) DESPUÉS del mail del asesor, con las
    cotizaciones que ese ya bajó (`precios`) y si pudo bajar el dólar de hoy
    (`dolar_de_hoy`).

    Una vez por persona y día, con `emails.Tanda`: la fila de
    `resumen_cartera_envios` se toma ANTES de mandar (con un INSERT que sólo
    puede ganar una corrida: dos a la vez no mandan dos veces) y se devuelve si
    seguro no llegó. Lo que no se pudo armar (sin precios de hoy, sin cierre con
    qué comparar) NO deja fila: si el cron se vuelve a correr ese día, se intenta
    de nuevo.

    Devuelve el parte de la corrida, para el registro y el mail al admin."""
    import main
    from alerts_engine import entrega, enviar
    from billing import emails
    from fechas import en_art
    from snapshots_job import build_price_symbols, completar_precios, leer_cartera

    now = now or _ahora()
    art = en_art(now)
    hoy = art.date()
    fecha = hoy.isoformat()
    hora = art.strftime("%H:%M")
    # Desde acá, lo guardado es de esta corrida: el relleno con «último precio
    # conocido» sólo puede usar lo que se guardó a partir de este momento. En el
    # mismo formato que lo escribe `snapshots_job.persist_last_prices`.
    inicio = datetime.utcnow().isoformat()
    res = {"fecha": fecha, "hora": hora, "prendidos": 0, "mandados": 0,
           "semana": hoy.weekday() == VIERNES, "motivos": {}}

    def contar(motivo: str, n: int = 1):
        res["motivos"][motivo] = res["motivos"].get(motivo, 0) + n

    conn = get_db()
    try:
        uids = [solo] if solo else _personas(conn)
        res["prendidos"] = len(uids)
        ok, motivo = toca(now)
        if not ok:
            res["no_corrio"] = motivo
            return res
        if not uids:
            return res
        if not dolar_de_hoy:
            res["no_corrio"] = "no se pudo bajar el dólar MEP de hoy"
            return res
        # Las cotizaciones de TODAS las carteras, de una vez, sobre las que ya
        # bajó el mail del asesor: 40 personas con GGAL, una consulta.
        cache = precios if precios is not None else {}
        simbolos = set()
        for uid in uids:
            brokers, positions = leer_cartera(conn, uid)
            if positions:
                simbolos.update(build_price_symbols(positions, brokers))
        completar_precios(conn, sorted(simbolos), cache, getattr(main, "CRYPTO_YF", {}))
        conn.commit()   # guardar los precios ANTES de los envíos, que tardan
        llegaron = sum(1 for s in simbolos if cache.get(s) is not None)
        res["precios"] = {"pedidos": len(simbolos), "llegaron": llegaron}
        if simbolos and llegaron < len(simbolos) * MINIMO_DE_PRECIOS:
            res["no_corrio"] = (f"Yahoo no dio los precios de hoy (llegaron {llegaron} de "
                                f"{len(simbolos)})")
            return res

        tanda = emails.Tanda()
        for i, uid in enumerate(uids):
            if tanda.frenado:
                contar("frenado", len(uids) - i)
                break
            # Cada persona entera en su try: lo de una no puede cortar a las que
            # siguen (en Postgres, un error deja la transacción abortada: el
            # rollback la limpia).
            try:
                _uno(conn, uid, hoy, fecha, hora, cache, inicio, tanda, res, contar,
                     entrega, enviar, emails, main)
            except Exception as ex:
                log.error("resumen de la cartera: falló el de uid=%s: %s: %s", uid,
                          type(ex).__name__, ex, exc_info=True)
                contar("error")
                try:
                    conn.rollback()
                except Exception:
                    pass
        return res
    finally:
        conn.close()


def _uno(conn, uid, hoy, fecha, hora, cache, inicio, tanda, res, contar,
         entrega, enviar, emails, main) -> None:
    """El resumen de UNA persona: armar, tomar la fila, mandar."""
    if _ya_salio(conn, uid, fecha):
        contar("ya_salio")
        return
    if main.cuenta_en_pausa(conn, uid):
        contar("en_pausa")
        return
    via = canal(conn, uid)
    r = armar(conn, uid, hoy, cache, inicio)
    if r.get("motivo"):
        contar(r["motivo"])
        return
    # La notificación abre el resumen entero (como la del resumen del mercado).
    envio = entrega(conn, uid, lambda cuenta: contenido_del_mail(r, cuenta, hora),
                    push_titulo=titulo_del_push(r), push_url=URL_ULTIMO)
    if envio["cliente"]:
        envio["push"]["titulo"] = titulo_del_push(r, envio["cliente"])
    d1, d7 = r.get("hoy") or {}, r.get("semana") or {}

    def marcar():
        # Sólo una corrida gana la fila del día: dos a la vez (un deploy en
        # Postgres, con la bandera de «ya corre» en la memoria de cada proceso)
        # no mandan dos veces. La fila guarda lo que se mandó (`contenido`):
        # «Leer el último» lo vuelve a armar con el mismo texto (`ultimo`).
        cur = conn.execute(
            "INSERT INTO resumen_cartera_envios (user_id, fecha, canal, hoy_usd, hoy_pct, "
            "semana_usd, semana_pct, contenido) VALUES (?,?,?,?,?,?,?,?) "
            "ON CONFLICT (user_id, fecha) DO NOTHING",
            (uid, fecha, via, d1.get("usd"), d1.get("pct"), d7.get("usd"), d7.get("pct"),
             json.dumps({"r": r, "hora": hora}, ensure_ascii=False, default=str)))
        conn.commit()
        return fecha if cur.rowcount and cur.rowcount > 0 else None

    def mandar():
        push_ok, mail_ok = enviar(
            conn, envio["destino"], "resumen de la cartera",
            # El tag lleva la CUENTA: el celular reemplaza una notificación
            # por otra con el mismo tag, y un asesor con dos clientes veía
            # sólo la del último (revisión del 2026-12-02).
            push=({"title": f"Rendi · {envio['push']['titulo']}", "body": texto_del_push(r),
                   "url": envio["push"]["url"], "tag": f"resumen-cartera-{uid}"}
                  if via in ("push", "ambos") else None),
            mail=envio["mail"] if via in ("mail", "ambos") else None)
        try:
            conn.execute(
                "UPDATE resumen_cartera_envios SET push_ok=?, mail_ok=? WHERE user_id=? AND fecha=?",
                (int(push_ok) if via in ("push", "ambos") else None,
                 int(mail_ok) if via in ("mail", "ambos") else None, uid, fecha))
            conn.commit()
        except Exception as ex:
            # Ya salió: anotar cómo es lo de menos. Que no se tome como «no salió»
            # (devolvería la fila y se mandaría de nuevo).
            log.warning("resumen de la cartera: no pude anotar cómo salió uid=%s: %s", uid, ex)
            try:
                conn.rollback()
            except Exception:
                pass
        return push_ok or mail_ok

    def desmarcar(_marca):
        conn.execute("DELETE FROM resumen_cartera_envios WHERE user_id=? AND fecha=?",
                     (uid, fecha))
        conn.commit()

    estado = tanda.enviar(marcar, mandar, desmarcar, que=f"resumen de la cartera uid={uid}")
    if estado == emails.ENVIADO:
        res["mandados"] += 1
    elif estado == emails.SALTEADO:
        contar("ya_salio")
    elif estado == emails.INCIERTO:
        contar("incierto")
    elif estado == emails.FRENADO:
        contar("frenado")
    else:   # NO_SALIO (la fila se devolvió) o TRABADA (no se pudo devolver)
        contar("no_llego")
