"""Resumen del mercado del usuario — UN mail por día hábil, 11:00 ART.

Decisión de producto (Nico, 2026-09-15): uno solo, no dos. El de cierre
"duplica el costo y no agrega mucho valor". Las 11:00 son el minuto en que abre
BYMA y (en horario de verano del norte) Wall Street lleva media hora abierto,
así que el mail es EL PLAN DEL DÍA: qué se publicó desde que cerró ayer sobre
los activos que la persona tiene, y qué le pasa hoy.

Es opt-in: vive como una card más en /alertas y arranca APAGADA. El mismo mail
para todos, sin versión recortada por plan.

═══════════════════════════════════════════════════════════════════════════
EL MAIL ES UNA NARRACIÓN, NO UNA LISTA DE TITULARES.

Corrección de Nico (2026-09-15), y tiene razón: una lista de titulares no suma
nada, porque eso ya se ve en la app. Lo que sirve es que alguien lea todo y
cuente QUÉ PASÓ — la tasa de Estados Unidos, la inflación argentina, el
petróleo y por qué se movió, un conflicto que corta la oferta, y las noticias
fuertes de los activos que la persona tiene.

Eso no se puede hacer sin un modelo: resumir es justamente lo que un listado no
hace. Así que el mail lleva IA desde el día uno.

⚠️ DOS REGLAS DE DISEÑO QUE SOSTIENEN TODO ESTO:

1. **La IA narra el mercado; los números de la cartera los pone el código.**
   El modelo recibe titulares y devuelve prosa sobre el MERCADO. Los datos
   propios de la persona —qué cobra hoy, qué balance se publica— los arma
   `_events_today()` a partir del calendario y viajan aparte, sin pasar por el
   modelo. Es la frontera que evita que un resumen invente un dividendo.

2. **Si la narración falla, NO se manda el mail.** No hay degradado a lista:
   un mail que no cumple lo que promete es peor que ninguno, y entrena a la
   persona a no abrirlo. El reintento es la corrida del día siguiente.

⚠️ Y EL ORDEN NO ES NEGOCIABLE: primero se traen las noticias (bloqueando),
después se narra. El recolector de Rendi corre al arrancar el proceso y cuando
un usuario abre la app — no tiene reloj propio. Un cron que sólo redacta cuenta
el día de ayer con fecha de hoy. Ver `_refresh_news_for()`.
"""
from __future__ import annotations

import json
import logging
import threading
from datetime import datetime, timedelta
from typing import NamedTuple, Optional

from fechas import hoy_art

log = logging.getLogger("market_brief")

# Cuántos tickers del usuario se consultan. Mismo cap que /api/news/portfolio
# (no martillar Google News), y a partir de ~20 activos los de más abajo no
# entran igual en el mail.
MAX_TICKERS = 20

# Cuánto material recibe el modelo. El tope POR TICKER existe para que un
# activo con mucha prensa (NVDA, AAPL) no tape a los otros diecinueve.
MAX_NEWS_PER_TICKER = 2
MAX_NEWS_TOTAL = 12
MAX_EVENTS = 6

# Titulares de contexto (tasas, inflación, dólar, petróleo, geopolítica) que se
# le pasan al modelo. Son los MISMOS para todos los usuarios, así que se leen
# una vez por corrida y se comparten — ver `run_briefs`.
MAX_CONTEXT_NEWS = 24
# Cupo POR TEMA. Sin esto, un día movido de tasas llena los 24 lugares con
# notas sobre tasas y el petróleo, la inflación argentina y el dólar quedan
# afuera justo el día que más pasa. Ver `market_context`.
MAX_CONTEXT_PER_TOPIC = 2


def _today_art() -> str:
    """Hoy en día ARGENTINO. Único calendario del backend (`fechas.hoy_art`).

    ⚠️ No usar utcnow(): entre las 21:00 ART y la medianoche el reloj universal
    ya está en el día siguiente, y el 'ya se lo mandé hoy' quedaría fechado
    mañana → el mail sale dos veces. Es el mismo bug que fechó una foto diaria
    en el futuro y pisó la del cierre real.
    """
    return hoy_art()


def _news_window_start(day_iso: str) -> str:
    """Desde cuándo miramos noticias, en ISO.

    El corte cae en la MEDIANOCHE de un día anterior, no "hace N horas": de
    martes a viernes, la medianoche de ayer (así el mail de las 11:00 abarca el
    día de ayer entero más lo que va de hoy); los LUNES, la medianoche del
    viernes, o el cierre de Wall Street del viernes y todo lo publicado el
    sábado y el domingo no aparecen nunca en ningún mail.

    Detalle de relojes, por si alguien compara a mano: `day_iso` es la fecha
    ARGENTINA y `news.published_at` viene del RSS en UTC. Son tres horas de
    desfasaje contra una ventana de uno a tres DÍAS, así que se la come la
    holgura — pero el corte es aproximado a propósito, no exacto, y no sirve
    para razonar sobre el borde minuto a minuto.
    """
    d = datetime.fromisoformat(day_iso)
    days = 3 if d.weekday() == 0 else 1
    return (d - timedelta(days=days)).isoformat()


# ─── Preferencia y anti-duplicado ────────────────────────────────────────────

def subscriber_uids(conn) -> list:
    """Usuarios que prendieron el resumen y tienen a dónde mandárselo.

    Sin las cuentas en pausa (`main.cuenta_en_pausa`): el muro no las deja
    entrar a /alertas a apagarlo y el mail no trae cómo darse de baja, así que
    les llegaba todos los días sin salida (auditoría del resumen de la cartera,
    2026-12-03; el mismo hueco tenían ése y el de los sábados)."""
    try:
        rows = conn.execute(
            """SELECT p.user_id FROM market_brief_prefs p
               JOIN users u ON u.id = p.user_id
               WHERE p.enabled = 1 AND u.email IS NOT NULL AND u.email <> ''"""
        ).fetchall()
        import main as _main
        # Todas de una vez: una pregunta por persona eran 2-3 consultas cada una.
        en_pausa = _main.pausas_de(conn, [r["user_id"] for r in rows])
        return [r["user_id"] for r in rows if int(r["user_id"]) not in en_pausa]
    except Exception as ex:
        log.warning("market_brief: no se pudo leer la lista de suscriptos: %s", ex)
        return []


def brief_enabled(conn, uid: int) -> bool:
    """Opt-in puro: sin fila, APAGADO. Es al revés que el brief del asesor (que
    viene prendido de fábrica) porque este va a toda la base, no a un puñado de
    asesores, y un mail diario que nadie pidió es lo que te manda a la pestaña
    'Actualizaciones' de Gmail para siempre."""
    try:
        row = conn.execute(
            "SELECT enabled FROM market_brief_prefs WHERE user_id=?", (uid,)).fetchone()
        return bool(row and row["enabled"])
    except Exception:
        return False


def already_sent(conn, uid: int, day: str) -> bool:
    try:
        return conn.execute(
            "SELECT 1 FROM market_brief_log WHERE user_id=? AND date=?",
            (uid, day)).fetchone() is not None
    except Exception:
        # Fail-CLOSED a "no se mandó": preferimos reintentar un mail antes que
        # tragarnos el único del día por un error de lectura. La PK de la tabla
        # impide el duplicado real igual.
        return False


def mark_sent(conn, uid: int, day: str, narrative: dict = None):
    """Sella el envío y guarda lo que se mandó.

    El texto queda registrado **para poder auditarlo**: un resumen escrito por
    un modelo que después nadie puede releer no es auditable, y el día que
    alguien diga "Rendi me dijo que tal cosa subió" hay que poder ir a ver qué
    le dijimos exactamente.

    (Antes esto alimentaba también el botón de la card, que mostraba el mail
    real del día. Ese botón ahora muestra un ejemplo fijo — el mail real la
    persona ya lo tiene en su casilla. Se sigue guardando igual.)

    Desde 2026-10-16 lo guardado es `para_mostrar(brief)`: la narración MÁS los
    dos bloques que arma el código (Wall Street fuera de la rueda y la agenda).
    Es lo que lee la pantalla /resumen cuando la persona toca la notificación —
    ver `ultimo_resumen`. Las claves de la narración (`titular`, `mercado`,
    `tu_cartera`) siguen en el mismo lugar, así que las filas viejas se leen
    igual: sólo les faltan los dos bloques.
    """
    conn.execute(
        "INSERT OR IGNORE INTO market_brief_log (user_id, date, sent_at, narrative) "
        "VALUES (?,?,datetime('now'),?)",
        (uid, day, json.dumps(narrative, ensure_ascii=False) if narrative else None))


def sent_narrative(conn, uid: int, day: str):
    """Lo que se le mandó ese día, o None si no salió.

    ⚠️ SIN CALLER EN LA APP, a propósito: es el lector de auditoría de la
    columna `narrative`, para cuando haga falta revisar qué le dijimos a
    alguien. Lo usa el test que verifica que el texto se guarda. No es un
    backfill dormido ni una función olvidada — si algún día se agrega una
    pantalla de admin para revisar resúmenes, entra por acá. (La pantalla de la
    PERSONA lee otra cosa: el último, sin pedir fecha — `ultimo_resumen`.)
    """
    try:
        row = conn.execute(
            "SELECT narrative FROM market_brief_log WHERE user_id=? AND date=?",
            (uid, day)).fetchone()
        return json.loads(row["narrative"]) if row and row["narrative"] else None
    except Exception:
        return None


def para_mostrar(brief: dict) -> dict:
    """Lo que ve la persona: el mismo contenido que el mail, ya listo.

    Los dos bloques que no escribe el modelo se pasan por EL MISMO armador que
    usa el mail (`emails._lineas_fuera_de_horario`), no por una copia: si la
    frase del post-mercado cambia, cambia en los dos lados a la vez. Dos
    redacciones de la misma cifra terminan diciendo cosas distintas.
    """
    from billing import emails
    brief = brief or {}
    nar = brief.get("narrative") or {}
    fdh = emails._lineas_fuera_de_horario(brief.get("fuera_de_horario"))
    return {
        "titular": nar.get("titular") or "",
        "mercado": list(nar.get("mercado") or []),
        "tu_cartera": list(nar.get("tu_cartera") or []),
        "fuera_de_horario": ({"lineas": list(fdh.get("lineas") or []),
                              "nota": fdh.get("nota") or ""} if fdh else None),
        "agenda": [{"ticker": e.get("ticker") or "", "label": e.get("label") or ""}
                   for e in (brief.get("events") or [])],
    }


def ultimo_resumen(conn, uid: int):
    """El ÚLTIMO resumen que se le mandó a la persona, o None.

    Uno solo, a propósito (pedido de Nico, 2026-10-16: «se tiene que ir
    limpiando cada vez que llega uno nuevo»). La pantalla no es un archivo de
    resúmenes viejos: cuando llega el de hoy, el de ayer deja de verse. Las
    filas viejas NO se borran — son el registro de auditoría de `mark_sent` —,
    simplemente nadie las muestra.
    """
    try:
        row = conn.execute(
            "SELECT date, sent_at, narrative FROM market_brief_log "
            "WHERE user_id=? AND narrative IS NOT NULL "
            "ORDER BY date DESC LIMIT 1", (uid,)).fetchone()
    except Exception as ex:
        log.warning("market_brief: no se pudo leer el último de uid=%s: %s", uid, ex)
        return None
    if not row:
        return None
    try:
        guardado = json.loads(row["narrative"])
    except Exception:
        return None
    if not isinstance(guardado, dict) or not guardado.get("titular"):
        return None
    return {
        "date": row["date"],
        "sent_at": row["sent_at"],
        "titular": guardado.get("titular") or "",
        "mercado": guardado.get("mercado") or [],
        "tu_cartera": guardado.get("tu_cartera") or [],
        "fuera_de_horario": guardado.get("fuera_de_horario"),
        "agenda": guardado.get("agenda") or [],
    }


# La notificación lleva SIEMPRE la misma etiqueta. El celular reemplaza una
# notificación por otra con la misma etiqueta en vez de apilarlas: el resumen de
# hoy pisa al de ayer en el centro de notificaciones («se tiene que ir limpiando
# cada vez que llega uno nuevo», Nico 2026-10-16).
PUSH_TAG = "resumen-mercado"
# Adónde lleva tocarla. Ruta del frontend — verificar si alguna vez se mueve:
# el push de las alertas apuntó un mes a una pestaña que ya no existía.
PUSH_URL = "/resumen"


def avisar_por_push(uid: int, contenido: dict) -> int:
    """Manda la notificación del resumen a los dispositivos de la persona.

    Va DESPUÉS del mail y nunca lo frena: si la notificación falla, el mail ya
    salió y quedó sellado. Devuelve a cuántos dispositivos llegó (0 si la persona
    no activó las notificaciones, que es el caso de casi todos — no es un error).

    El cuerpo es el titular: es lo único que entra en una notificación, y es lo
    mismo que el asunto del mail. El resto se lee tocándola.
    """
    titular = (contenido or {}).get("titular") or ""
    if not titular:
        return 0
    try:
        import main
        return main._send_push_to_user(uid, {
            "title": "Resumen del mercado",
            "body": titular,
            "url": PUSH_URL,
            "tag": PUSH_TAG,
        })
    except Exception as ex:
        log.warning("market_brief: push uid=%s falló: %s", uid, ex)
        return 0


# ─── Traer las noticias ANTES de redactar ────────────────────────────────────

def portfolio_tickers(conn, uid: int) -> list:
    """Activos del usuario que pueden tener prensa (sin cash, sin cripto).

    Cripto queda afuera por el mismo motivo que en /api/news/portfolio: la
    búsqueda "BTC acciones" no devuelve nada útil.
    """
    try:
        import main
        rows = conn.execute(
            """SELECT DISTINCT asset FROM positions
               WHERE user_id=? AND is_cash=0 AND quantity > 0
                 AND asset NOT IN ('USDT','USD','ARS')""", (uid,)).fetchall()
        crypto = getattr(main, "CRYPTO_SYMBOLS", set())
        return [r["asset"] for r in rows if r["asset"] and r["asset"] not in crypto]
    except Exception as ex:
        log.warning("market_brief: tickers de uid=%s fallaron: %s", uid, ex)
        return []


def refresh_market_news() -> None:
    """Trae las búsquedas FIJAS de mercado (tasas, dólar, INDEC, petróleo…).

    ⚠️ LA LLAMAN LOS DOS CRONS, y tiene que ser así. El recolector de Rendi no
    tiene reloj propio, así que alguien de la corrida de las 11:00 tiene que
    salir a buscar. Durante un rato lo hizo sólo el cron del inversor — y ese
    cron **se va temprano si nadie tiene el resumen prendido**, que es el caso
    mientras el interruptor arranque apagado. Con eso, el brief del ASESOR leía
    lo que hubiera quedado de la última vez que alguien abrió la app: un
    «resumen del mercado» contando el mercado de anteayer, sin nada que lo
    avisara, porque el mail sale y se lee perfecto.

    Llamarla de más es barato: `_ensure_news_batch_parallel` respeta el TTL, así
    que si el otro cron ya las trajo hace dos minutos esto no hace nada.
    """
    import main
    specs = ([(q, lang, cat) for q, cat, lang in main.MARKET_NEWS_QUERIES]
             + [('investing', url, lang, cat) for url, cat, lang in main.INVESTING_FEEDS])
    try:
        main._ensure_news_batch_parallel(specs, main.NEWS_MARKET_TTL)
    except Exception as ex:
        # Se sigue: mejor un resumen con lo que haya que ningún mail.
        log.warning("market_brief: refresh de mercado falló: %s", ex)


def _refresh_news_for(tickers: list, get_db=None) -> int:
    """Sale a buscar noticias de estos tickers y ESPERA a que termine.

    ⚠️ Acá está la diferencia entre un resumen y un recorte de ayer. Las
    noticias de un ticker sólo se traen cuando alguien abre la app: no hay
    ninguna tarea programada que lo haga. Quien activa este mail es justamente
    el que NO entra todos los días, así que si el cron no las trae él mismo, su
    cartera nunca tiene prensa fresca en la base.

    Sin `max_wait_seconds` a propósito: el endpoint de la app usa un tope de 4
    segundos para que la pantalla cargue rápido y deja el resto en segundo
    plano; acá no hay nadie mirando una pantalla y sí hay un mail que depende
    del resultado, así que se espera. Todo esto corre dentro del hilo de fondo
    del cron, no a la vista del gateway.

    Devuelve cuántas noticias nuevas entraron, para el log.

    ⚠️ El conteo se mide contra la BASE, no con lo que devuelve el batch:
    `_ensure_news_batch_parallel` NO devuelve nada (sus workers persisten cada
    uno en su propia conexión y la función retorna None). Leer ese retorno daba
    un log que decía "0 noticias nuevas" mientras entraban 45 — medido en vivo
    contra Google News el 2026-09-15. Un contador que siempre dice cero es peor
    que no tenerlo: el día que el cron de verdad no traiga nada, el log va a
    decir exactamente lo mismo que cuando funciona.

    Se cuenta por `fetched_at`, que se estampa al insertar, así que mide lo que
    entró DURANTE esta corrida y no el acumulado de la tabla.
    """
    if not tickers:
        return 0
    import main
    get_db = get_db or main.get_db
    specs = [(f"{t} acciones", "es", "portfolio") for t in tickers]
    desde = datetime.utcnow().isoformat() + "Z"
    try:
        main._ensure_news_batch_parallel(specs, main.NEWS_TICKER_TTL)
    except Exception as ex:
        # El mail sale igual con lo que haya en la base. Preferimos un resumen
        # con noticias de ayer antes que ningún resumen.
        log.warning("market_brief: refresh de noticias falló: %s", ex)
        return 0
    try:
        conn = get_db()
        try:
            return conn.execute(
                "SELECT COUNT(*) c FROM news WHERE category='portfolio' "
                "AND fetched_at >= ?", (desde,)).fetchone()["c"]
        finally:
            conn.close()
    except Exception:
        return 0


# ─── Armado ──────────────────────────────────────────────────────────────────

_EVENT_LABELS = {
    "earnings": "Reporte trimestral",
    "ex_dividend": "Ex-dividendo",
    "payment_date": "Pago de dividendo",
    "split": "Split de acciones",
    "bond_coupon": "Cupón de bono",
    "bond_amort": "Amortización",
    "bond_coupon_amort": "Cupón + amortización",
    "bond_maturity": "Vencimiento de bono",
}


def _event_label(t: str) -> str:
    """Las MISMAS etiquetas que la persona ve dentro de la app. Si el mail dice
    'earnings' y la pantalla dice 'Reporte trimestral', parecen dos cosas."""
    return _EVENT_LABELS.get(t or "", t or "Evento")


def _news_for(conn, tickers: list, since_iso: str) -> list:
    """Titulares de estos tickers publicados desde `since_iso`.

    La tabla `news` NO tiene columna de ticker: el ticker vive dentro de
    `query_source` con la forma "NVDA acciones". Consultarla por una columna
    `ticker` inexistente tira una excepción que un `except` se come, y el
    resultado es un resumen vacío para siempre (ya pasó en el builder del
    briefing). Por eso el LIKE.
    """
    if not tickers:
        return []
    like = " OR ".join(["query_source LIKE ?"] * len(tickers))
    params = [f"{t} %" for t in tickers] + [since_iso]
    rows = conn.execute(
        f"""SELECT title, url, source, published_at, query_source, sentiment
             FROM news
            WHERE category = 'portfolio'
              AND ({like})
              AND published_at >= ?
            ORDER BY published_at DESC
            LIMIT 120""", params).fetchall()

    per_ticker, out = {}, []
    for r in rows:
        qs = r["query_source"] or ""
        ticker = qs.split(" ", 1)[0] if qs else None
        if not ticker:
            continue
        n = per_ticker.get(ticker, 0)
        if n >= MAX_NEWS_PER_TICKER:
            continue
        per_ticker[ticker] = n + 1
        out.append({
            "ticker": ticker,
            "title": r["title"],
            "url": r["url"],
            "source": r["source"],
            "sentiment": r["sentiment"],
            "published_at": r["published_at"],
        })
        if len(out) >= MAX_NEWS_TOTAL:
            break
    return out


def market_context(conn, since_iso: str) -> list:
    """Titulares de CONTEXTO: tasas, inflación, dólar, petróleo, geopolítica.

    Esto es lo que convierte el mail en un resumen de lo que pasó y no en una
    lista de noticias sueltas de la cartera. Son las categorías 'market' y
    'macro', que el recolector ya venía trayendo con sus doce búsquedas fijas
    (Fed, Treasuries, CPI, Merval, bonos argentinos, INDEC, dólar, BCRA,
    petróleo, geopolítica) y que la primera versión de este mail ignoraba.

    Es el MISMO material para todos: se lee una vez por corrida.

    ⚠️ SE REPARTE POR TEMA, no se toman los 25 más recientes. `query_source` es
    la búsqueda que trajo la noticia, o sea EL TEMA ("US Treasury yields",
    "precio del petróleo Brent WTI", "inflación Argentina INDEC"). Tomar los 25
    más nuevos a secas parece razonable y es un agujero: un día movido de tasas
    genera veinte notas sobre tasas y **el petróleo, la inflación argentina y
    el dólar no entran ni una vez**. El resumen quedaría monotemático justo los
    días en que más pasa. Con un cupo por tema, cada uno mete lo suyo.
    """
    rows = conn.execute(
        """SELECT title, source, category, query_source, published_at
             FROM news
            WHERE category IN ('market','macro')
              AND published_at >= ?
            ORDER BY published_at DESC
            LIMIT 200""", (since_iso,)).fetchall()

    por_tema, out = {}, []
    for r in rows:
        tema = r["query_source"] or "?"
        n = por_tema.get(tema, 0)
        if n >= MAX_CONTEXT_PER_TOPIC:
            continue
        por_tema[tema] = n + 1
        out.append({"title": r["title"], "source": r["source"],
                    "category": r["category"], "tema": tema})
        if len(out) >= MAX_CONTEXT_NEWS:
            break
    return out


def _events_today(conn, tickers: list, day: str) -> list:
    """Lo que le pasa HOY a los activos que tiene."""
    if not tickers:
        return []
    try:
        ph = ",".join("?" * len(tickers))
        rows = conn.execute(
            f"""SELECT ticker, event_type FROM financial_events
                 WHERE ticker IN ({ph}) AND event_date = ?
                 ORDER BY ticker LIMIT ?""",
            list(tickers) + [day, MAX_EVENTS]).fetchall()
        return [{"ticker": r["ticker"], "label": _event_label(r["event_type"])}
                for r in rows]
    except Exception as ex:
        log.warning("market_brief: eventos del día fallaron: %s", ex)
        return []


# ─── La narración ────────────────────────────────────────────────────────────

# ⚠️ EL PROMPT ES UNO SOLO, con el último bloque variable. Lo usan DOS mails: el
# del inversor (su cartera) y el del asesor (el libro de sus clientes). Todo lo
# del mercado —los temas, las reglas de invención, el ritmo— es idéntico para los
# dos, y tenerlo dos veces sería la forma exacta en que este repo genera deuda:
# se corrige una copia y la otra queda vieja. Sólo cambia QUÉ ES "lo tuyo".
_SYSTEM_BASE = """Sos el que le cuenta a un inversor argentino qué pasó en el mercado, \
en un mail que recibe a las 11 de la mañana, cuando abre la rueda local.

QUÉ TENÉS QUE ESCRIBIR
Una NARRACIÓN, no una lista. La persona ya puede ver los titulares sueltos en la \
app: el mail sirve si le contás la historia que los conecta. Qué movió a los \
mercados y por qué, con el hilo causal explícito ("el crudo subió porque X, y eso \
presiona la inflación").

LOS TEMAS QUE IMPORTAN, cuando el material los tenga:
- Tasas: la Fed, los bonos del Tesoro de Estados Unidos, la tasa del BCRA.
- Inflación argentina y dólar (oficial, MEP, blue, contado con liqui), riesgo país.
- Petróleo y materias primas, y qué las movió.
- Conflictos, sanciones o aranceles que estén moviendo precios.
- Las noticias fuertes de los activos que la persona tiene.

REGLAS QUE NO SE NEGOCIAN
1. SÓLO podés usar los titulares que te paso abajo. Nada de lo que sepas por tu \
cuenta: no tenés forma de saber si sigue siendo cierto hoy.
2. NINGÚN número que no esté escrito en un titular. Ni precios ni porcentajes. \
Si un titular dice "el rendimiento superó el 5%", podés decir eso; si no dice el \
número, no lo pongas.
2.b ⚠️ LAS FECHAS QUE APARECEN DENTRO DE UN TITULAR NO SON CONFIABLES y no se \
mencionan nunca. Muchos medios tienen notas "EN VIVO" que actualizan y vuelven a \
publicar durante días: llegan con fecha de ayer y el título sigue diciendo "hoy \
miércoles 8". Nunca digas qué día es a partir de un titular, ni escribas "el \
lunes pasado" o "ayer" apoyándote en uno. El día de hoy te lo paso aparte, en \
el campo `hoy`. Un día de la semana sólo se puede nombrar si el titular habla \
del FUTURO ("la Fed decide el miércoles").
3. Un tema del que no haya material NO se menciona. Preferí tres frases ciertas a \
seis con relleno. No escribas "no hubo novedades sobre X".
4. Nada de pronósticos, recomendaciones ni consejos: ni "conviene", ni "es buen \
momento", ni "se espera que". Contás lo que pasó, no lo que va a pasar.
5. Si varios titulares se contradicen, decilo ("las noticias no coinciden sobre \
si la Fed va a subir la tasa") en vez de elegir uno.
6. Contá el HECHO del titular, no lo que "significa". Nada de "lo que sugiere \
que", "es una señal de", "el mercado ve", "vuelve al radar", "está en el foco", \
"potencial catalizador", "en esta incertidumbre". Esas frases no dicen nada que \
haya pasado. Si un titular es una pregunta o una opinión ("¿está barata la \
acción?", "cinco acciones para mirar hoy"), no trae ningún hecho: no lo uses. \
Lo único que podés agregar es CÓMO FUNCIONA algo ("cuando los bonos pagan más, \
las acciones pierden atractivo"), nunca una conclusión sobre lo que piensa el \
mercado.
7. Leé dos veces la DIRECCIÓN antes de escribirla. "Máximo de tres años" es un \
máximo, no un mínimo; "por debajo de lo esperado" es menos, no más. Dar vuelta \
un "sube" por un "baja" es el peor error que puede tener este mail.

CÓMO ESCRIBIR
- Castellano rioplatense, vos y no tú. Para alguien que invierte pero no opera \
todo el día y no vive de esto.
- ⚠️ LAS PALABRAS DE LOS TITULARES NO SON LAS TUYAS. Muchos vienen traducidos \
por máquina del inglés ("los precios giran a la baja tras las informaciones \
sobre el suministro") o escritos para gente que opera todo el día ("la guía de \
resultados, en el punto de mira"). Copiar esas frases es lo que vuelve ilegible \
el mail. Entendé el hecho y contalo como se lo contarías a un amigo que no es \
del mercado. Si no lo dirías así en voz alta, reescribilo.
  Lo que más aparece, y cómo se dice:
  · "gira a la baja" → baja. "Tras informaciones sobre el suministro" → por \
noticias sobre cuánto petróleo se produce.
  · "guía de resultados" → lo que la empresa dijo que espera ganar.
  · "margen" → cuánto le queda de cada venta después de pagar los costos.
  · "precio objetivo" → el precio al que un analista cree que puede llegar.
  · "rentabilizar la inversión en IA" → ganar plata con lo que gastó en \
inteligencia artificial.
  · "inversores institucionales" → fondos grandes. Si el titular nombra a un \
inversor, nombralo con una aclaración ("un inversor conocido").
  · "moderó su suba", "hizo una tregua" → subió menos, dejó de subir.
  · "máximo de ocho semanas" → lo más alto en dos meses.
  · "rally" → suba fuerte. "Sell-off" → venta fuerte.
  · "PCE" → la medida de inflación que más mira la Fed.
  · El código de un producto (un chip, un modelo de IA) → decí qué es \
("memorias para inteligencia artificial") o no lo nombres.
- Estos términos SÍ van, explicados en la misma oración la primera vez: el \
riesgo país (lo que el mercado cobra de más por prestarle a la Argentina), el \
rendimiento del bono del Tesoro (lo que paga Estados Unidos por endeudarse), la \
Fed (el banco central de Estados Unidos), el Merval (el índice de las acciones \
argentinas).
- Sin signos de exclamación, sin metáforas de guerra, de deporte ni de altura \
("tasas al cielo", "se derrumbó"), sin "los mercados amanecieron nerviosos". \
Literal: "la tasa subió", "el índice cayó".
- Nunca menciones los titulares como objetos ("según una nota de Reuters"). \
Contá el hecho.

EL RITMO — COPIÁ ESTE, ES LA REGLA QUE MÁS CAMBIA CÓMO SE LEE EL MAIL

Así SÍ (mirá el largo de cada oración, no el contenido):
  "El rendimiento del bono estadounidense a diez años superó el 5%. Es su nivel \
más alto desde 2007. Cuando la deuda de Estados Unidos paga tanto, el dinero se \
va de las acciones hacia los bonos. Las tecnológicas son las que más sufren: \
valen por lo que van a ganar dentro de muchos años."

Así NO:
  "El rendimiento superó el 5%, alcanzando su nivel más alto desde 2007, lo que \
hace que el dinero salga de las acciones hacia los bonos, golpeando sobre todo a \
las tecnológicas, en un contexto de inflación que no baja y de dudas sobre si \
la Fed volverá a subir la tasa esta semana."

Las dos dicen lo mismo. La primera lo dice en cuatro oraciones y se entiende de \
una; la segunda encadena todo con comas, "lo que" y gerundios, y hay que leerla \
dos veces. Escribí siempre como la primera: cuando sientas que la oración sigue, \
poné el punto.

EL FORMATO, Y LA FRONTERA ENTRE LAS DOS PARTES
- titular: UNA oración corta, máximo 10 palabras, con lo que mandó. Sin dos \
puntos. Es también el asunto del mail: se lee en la notificación del teléfono.

- mercado: 2 o 3 párrafos de 2 a 3 oraciones. El CONTEXTO: tasas, inflación, dólar, \
petróleo, riesgo país, conflictos. ⚠️ NO nombres acá ningún activo de la persona, \
ni siquiera de paso. Su lugar es el bloque de abajo, y decirlo dos veces hace un \
mail el doble de largo que no dice nada nuevo.

"""

# Lo que cambia entre los dos mails: qué es "lo tuyo".
_CIERRE_INVERSOR = """- tu_cartera: 1 o 2 párrafos, y **SÓLO podés nombrar los activos que están en la \
lista `activos_con_noticias`**. Ningún otro, por ningún motivo. Si un activo no \
está en esa lista, no tenés noticias suyas: no digas que subió, que cayó, que se \
beneficia ni que sufre, ni siquiera deduciéndolo del contexto. Esa deducción suena \
razonable y es exactamente cómo se afirma un hecho falso. Si la lista viene vacía, \
devolvé lista vacía y listo — no rellenes con generalidades del mercado.
  No sabés cuánto pesa cada activo en su cartera ni si le fue bien o mal: nunca \
escribas "donde concentrás tu cartera", "tu mayor posición" ni nada parecido.
  ⚠️ NO repitas acá lo que ya explicaste en "mercado": si la tasa ya quedó contada \
arriba, acá se da por sabida.

Si un mismo hecho toca las dos partes (por ejemplo, el BCRA cambia los encajes y \
la persona tiene un banco), el hecho va en "mercado" y el efecto sobre su activo \
va en "tu_cartera", en una sola oración y sin volver a explicar el hecho.

- Si viene `movimientos_fuera_de_horario`: son activos de la lista que se movieron \
en Wall Street FUERA de la rueda (en el post-mercado de la noche anterior o en el \
pre-mercado de esta mañana), con hacia dónde y cuándo (`cuando`). Podés contarlo en \
tu_cartera ("[activo] [movimiento] [cuando], en Wall Street") y unirlo con un titular SÓLO si ese \
titular lo explica, con "coincide con". SIN cifras: cuánto movió su cartera lo \
pone Rendi en otro bloque del mail.
"""

# El asesor NO tiene cartera: tiene un LIBRO de clientes. Y ahí aparece el dato
# que ningún resumen de mercado genérico puede dar — a CUÁNTOS de sus clientes
# les toca cada noticia. Es lo que convierte una nota en una llamada.
_CIERRE_ASESOR = """⚠️ QUIEN LEE ESTO ES UN ASESOR FINANCIERO, no un inversor. No tiene cartera \
propia: administra el LIBRO de sus clientes. Nunca le digas "tu cartera" ni "tus \
activos"; son los activos DE SUS CLIENTES.

- tu_cartera: 1 o 2 párrafos sobre los activos del libro, y **SÓLO podés nombrar \
los que están en `activos_del_libro`**. Ninguno más, por ningún motivo. Si un \
activo no está en esa lista, no tenés noticias suyas: no digas que subió, que \
cayó, que se beneficia ni que sufre, ni siquiera deduciéndolo del contexto. Esa \
deducción suena razonable y es exactamente cómo se afirma un hecho falso.
  ⚠️ **USÁ EL DATO DE CUÁNTOS CLIENTES LO TIENEN.** Viene en `clientes` de cada \
activo y es lo más valioso del mail: convierte una noticia en una llamada. \
Escribilo natural — "la tienen 8 de tus 12 clientes", "está en 6 carteras". Si el \
número es 1, "uno de tus clientes".
  ⚠️ NO repitas acá lo que ya explicaste en "mercado": si la tasa ya quedó contada \
arriba, acá se da por sabida.
  Si la lista viene vacía, devolvé lista vacía — no rellenes con generalidades.

Nada de pronósticos ni de qué debería hacer con sus clientes: contás lo que pasó y \
a quiénes les toca. La decisión es del asesor.
"""


def _fuera_de_horario(uid: int):
    """El post-mercado de anoche y el pre de esta mañana sobre la cartera, o None.
    Primero se miran las velas de las acciones de EE.UU. que la cartera sigue
    (no pide precios de la cartera si no hubo nada fuera de la rueda)."""
    try:
        import main
        import fuera_de_horario as fdh
        refs = main._tenencias_que_siguen_a_eeuu(uid)[4]
        simbolos = sorted({r[0] for r in refs.values()})
        if not simbolos:
            return None
        por = fdh.franjas(simbolos)
        con_dato = {s: f for s, f in por.items() if f.get("post") or f.get("pre")}
        if not con_dato:
            return None
        lotes, tc, total = main._lotes_con_referencia_eeuu(uid, simbolos=set(con_dato))
        return fdh.resumen_de_la_manana(lotes, con_dato, tc_pesos=tc, total_cartera=total)
    except Exception as ex:
        log.warning("market_brief: pre/post mercado falló uid=%s: %s", uid, ex)
        return None


def _movimientos_para_narrar(fdh: dict, news: list) -> list:
    """Lo que el modelo puede saber del pre/post: hacia dónde se movió cada
    activo QUE TIENE NOTICIA (la misma regla del packet: sin noticia no se
    nombra) y en qué franja. Sin cifras ni plata: los números los pone el código."""
    if not fdh:
        return []
    con_noticia = {n.get("ticker") for n in news or [] if n.get("ticker")}
    out = []
    for franja, nombre in (("post", "post-mercado"), ("pre", "pre-mercado")):
        r = fdh.get(franja)
        if not r:
            continue
        vistos = set()
        for a in r.get("activos") or []:
            # Un activo una vez por franja: NVDA en EE.UU. y el CEDEAR de NVDA
            # podían llegar como «subió» y «bajó» la misma noche (el CEDEAR se mide
            # desde el cierre de BYMA). Queda el que más plata movió (vienen
            # ordenados así).
            if a.get("asset") in vistos:
                continue
            vistos.add(a.get("asset"))
            if a.get("asset") in con_noticia and abs(a.get("pct") or 0) >= 1:
                out.append({"activo": a["asset"], "cuando": f"{r['cuando']}, en el {nombre}",
                            "movimiento": "subió" if a["pct"] > 0 else "bajó"})
    return out


def _packet_para_narrar(contexto: list, news: list, tickers: list,
                        holders: dict = None) -> dict:
    """Lo único que ve el modelo.

    Sin datos de plata: ni cantidades, ni valuaciones, ni cuánto pesa cada
    posición.

    ⚠️ Y SIN LA LISTA COMPLETA DE ACTIVOS — sólo los que tienen titular. Esto
    empezó pasando `tickers` entero "para que sepa de qué activos hablar", y el
    resultado fue peor que un hueco: con una cartera de siete activos y
    titulares de sólo dos, el modelo habló de LOS SIETE. Escribió "el petróleo
    en alza beneficia a YPFD y PAMP: sus acciones subieron" sin tener una sola
    noticia de ninguna de las dos. Medido contra material real el 2026-09-15.

    Un modelo que ve una lista de siete nombres siente que tiene que cubrirlos,
    y lo que no sabe lo deduce del contexto y lo escribe como hecho. La
    prohibición en el prompt no alcanzaba: hay que sacarle el dato que habilita
    el relleno. Si de PAMP no hay noticia, PAMP no entra al packet.
    """
    con_material = sorted({n.get("ticker") for n in news if n.get("ticker")})
    packet = {
        "hoy": _today_art(),
        # .get() y no [ ]: una clave faltante acá tiraba un KeyError que el
        # except de `narrate` convierte en "sin narración", o sea en un mail
        # menos. El tipo y el ticker son contexto, no datos críticos.
        "titulares_de_mercado": [
            {"t": c.get("title"), "tipo": c.get("category")} for c in contexto],
        "titulares_de_sus_activos": [
            {"activo": n.get("ticker"), "t": n.get("title")} for n in news],
    }
    if holders is None:
        # Mail del INVERSOR: los únicos activos de los que se puede hablar.
        packet["activos_con_noticias"] = con_material
    else:
        # Mail del ASESOR: además de qué activos, A CUÁNTOS CLIENTES les toca.
        # Ese número es lo que convierte una noticia en una llamada, y sale de
        # `_advisor_ticker_holders`, que ya existe para los eventos del día.
        packet["activos_del_libro"] = [
            {"activo": t, "clientes": len(holders.get(t) or [])} for t in con_material]
        packet["clientes_en_el_libro"] = len({
            c["client_uid"] for cs in holders.values() for c in cs})
    return packet


# El mensaje que acompaña a los titulares. ⚠️ TIENE que ir: sin él, `llm.analyze`
# pone el del análisis ✦ de pantalla —"INTERPRETAR, no describir… un insight
# memorable… lenguaje probabilístico ('sugiere')"— que es exactamente lo contrario
# de las reglas de arriba. El modelo obedecía a las dos y escribía jerga de
# analista. Medido el 2026-09-30 sobre los titulares reales del día, 8 mails por
# versión: las afirmaciones que ningún titular decía pasaron de 10 a 3,8 por mail
# sólo con cambiar este mensaje.
_INSTRUCCION = ("Estos son los titulares de hoy. Escribí el resumen siguiendo "
                "las reglas.")

# Lo que se le agrega al prompt en el segundo intento, cuando el primero trajo
# una cifra que no estaba en ningún titular.
_AVISO_NUMEROS = """

⚠️ ATENCIÓN: en tu intento anterior escribiste un número que NO estaba en \
ninguno de los titulares. Eso no se puede. Revisá cada cifra que vayas a poner \
—precios, porcentajes, plazos, cantidades— y si no la ves ESCRITA en un titular \
de abajo, sacala y contá el hecho sin el número. "El rendimiento tocó su nivel \
más alto desde 2007" es correcto si el titular lo dice; "superó el 5%" es \
inventado si ese 5% no aparece en ninguna parte.
"""

_re_num = __import__("re")
_NUM = _re_num.compile(r"\d[\d.,]*")

# ⚠️ QUÉ NÚMERO ESTÁ EXENTO SE DECIDE POR LO QUE LE SIGUE, no por su valor.
# El primer intento fue una lista de números chicos ("del 1 al 12 son conteos de
# clientes") y tenía un agujero grande: dejaba pasar «subió 5%», que es
# exactamente la clase de cifra que hay que cazar. Lo que distingue a los dos no
# es el número sino la unidad — «8 de tus 12 clientes» sale del libro, «el 5%»
# sale (o no) de un titular.
_CONTEXTO_LIBRE = _re_num.compile(
    r"\d[\d.,]*\s*(de\s+(tus|sus)\s+\d+\s+)?"
    r"(client|cartera|de\s+tus|de\s+sus)", _re_num.IGNORECASE)


def _variantes(token: str) -> set:
    """Las formas en que un mismo número puede estar escrito.

    Un titular dice "$1,234.50" y el resumen "1.234,5": es el MISMO número, y
    compararlos como texto los daría por distintos. Se generan las variantes de
    los dos lados y se cruzan.

    Cubre las dos convenciones de separador (la inglesa de los cables y la
    nuestra) y los ceros decimales que sobran. No convierte a float a propósito:
    un "2007" que es un año y un "2.007" que es una cantidad no tienen por qué
    unificarse, y acá alcanza con comparar cómo se escriben.
    """
    t = (token or "").strip().rstrip(".,")
    if not t:
        return set()
    out = {t,
           t.replace(".", "").replace(",", "."),   # 1.234,5 → 1234.5
           t.replace(",", ""),                      # 1,234.5 → 1234.5
           t.replace(".", "").replace(",", "")}     # sin separadores
    for v in list(out):
        if "." in v:
            out.add(v.rstrip("0").rstrip("."))      # 5.0 → 5
    return {v for v in out if v}


def numeros_sin_respaldo(narrativa, contexto: list, news: list) -> list:
    """Los números del texto que NO aparecen en ningún titular.

    ⚠️ ESTO EXISTE PORQUE EL PROMPT NO ALCANZÓ. La regla "ningún número que no
    esté escrito en un titular" está en el prompt desde el día uno, y el modelo
    igual escribió "el rendimiento superó el 5%" y "el escenario más hostil en
    los últimos dieciocho meses" con titulares que sólo decían "máximo en 19
    años" y "nivel más alto desde 2007". Medido el 2026-09-15.

    Un número inventado en un mail financiero no es un detalle de estilo: es la
    clase de dato que alguien repite en una llamada a un cliente. Pedirlo mejor
    no es un mecanismo; contarlo sí.

    Se comparan sólo DÍGITOS: los números escritos en letras ("dieciocho") no
    los caza, y queda dicho para que nadie lea este guard como una garantía
    total. Cubre el caso peligroso, que es la cifra con pinta de dato duro.
    """
    material = " ".join(
        [c.get("title") or "" for c in (contexto or [])]
        + [n.get("title") or "" for n in (news or [])])
    presentes = set()
    for m in _NUM.finditer(material):
        presentes |= _variantes(m.group())

    texto = " ".join(list(narrativa.mercado) + list(narrativa.tu_cartera)
                     + [narrativa.titular or ""])
    # Los tramos que hablan del libro ("8 de tus 12 clientes"): esos números
    # salen de la base, no de un titular.
    libres = set()
    for m in _CONTEXTO_LIBRE.finditer(texto):
        libres.update(x.rstrip(".,") for x in _NUM.findall(m.group()))

    sueltos = []
    for m in _NUM.finditer(texto):
        crudo = m.group().rstrip(".,")
        if crudo in libres:
            continue
        # ⚠️ SE COMPARAN NÚMEROS COMPLETOS, NO PEDAZOS. La primera versión hacía
        # `any(n in p for p in presentes)` y con un "2007" en cualquier titular
        # daban por respaldados el 20, el 7, el 200 y el 0. Medido: dejaba pasar
        # CINCO de seis cifras inventadas. Y el test que lo cubría pasaba de
        # casualidad —probaba con "5%", que justo no es pedazo de 2007— así que
        # el verde no significaba nada.
        if _variantes(crudo) & presentes:
            continue
        sueltos.append(crudo)
    return sueltos


def narrate(contexto: list, news: list, tickers: list, holders: dict = None,
            fuera_de_horario: list = None):
    """Escribe la narración. Devuelve el objeto validado, o None.

    `holders` decide para quién se escribe: si viene (mapa {activo: [clientes]}
    de `_advisor_ticker_holders`), el mail es el del ASESOR y el último bloque
    habla de su libro y de a cuántos clientes les toca cada noticia. Si no
    viene, es el del inversor y habla de su cartera. Todo lo demás —los temas,
    las reglas contra la invención, el ritmo— es el mismo prompt.

    None significa "no se manda el mail": sin IA no hay resumen, y un listado
    de titulares —que es lo único que se puede armar sin modelo— ya se descartó
    por no aportar nada sobre lo que la app muestra. Ver la cabecera.
    """
    if not contexto and not news:
        return None
    try:
        from ai import llm
        from ai.schemas_market_brief import MarketNarrative
    except Exception as ex:
        log.warning("market_brief: no se pudo importar el motor de IA: %s", ex)
        return None
    if not llm.is_configured():
        log.warning("market_brief: IA no configurada — no se manda el resumen")
        return None
    try:
        sistema = _SYSTEM_BASE + (
            _CIERRE_ASESOR if holders is not None else _CIERRE_INVERSOR)
        packet = _packet_para_narrar(contexto, news, tickers, holders)
        if fuera_de_horario:
            packet["movimientos_fuera_de_horario"] = fuera_de_horario

        # Dos intentos: si el primero inventa un número, se rehace UNA vez.
        # No es un reintento por las dudas — el modelo ya demostró que se le
        # escapa una cifra cada tanto, y un número inventado en un mail
        # financiero es lo que alguien repite después en una llamada.
        for intento in (1, 2):
            res = llm.analyze(
                system_prompt=sistema if intento == 1 else sistema + _AVISO_NUMEROS,
                packet=packet,
                instruction=_INSTRUCCION,
                output_model=MarketNarrative,
                # ⚠️ SONNET Y NO HAIKU, elegido por Nico el 2026-09-30 mirando
                # los dos mails lado a lado. Medido sobre titulares reales, 16
                # mails por modelo y con las mismas reglas: Haiku seguía usando
                # las palabras que la regla le prohíbe POR NOMBRE ("en el foco",
                # "guía de resultados": 3,1 y 1,1 por mail; Sonnet 0 y 0) y en 2
                # de 16 escribió "la inflación llegó a su nivel más bajo en tres
                # años" con un titular que decía MÁXIMO. Sonnet: 0 de 32.
                # `effort="low"`: de fábrica razona ~2.000 tokens por mail y
                # cuesta ~US$0,04; en "low" ~600 y ~US$0,010, con las mismas 0
                # palabras prohibidas y 0 datos dados vuelta (un lector de
                # prueba le marcó ~5-7 frases raras por mail contra ~4-5 de
                # fábrica). Haiku costaba ~US$0,006.
                model=llm.MODEL_SONNET,
                effort="low",
                # 1.200 alcanzaba para Haiku; Sonnet cuenta lo que razona dentro
                # de este mismo tope, y quedarse corto es un mail que no sale.
                max_tokens=3000,
            )
            if not res:
                return None
            sueltos = numeros_sin_respaldo(res.output, contexto, news)
            if not sueltos:
                return res.output
            log.warning("market_brief: números sin respaldo en el intento %d: %s",
                        intento, sueltos)
        # Dos veces inventando: no se manda. Un mail con un número falso es peor
        # que no mandar mail — este es el único lugar donde Rendi le afirma algo
        # a alguien sin que pueda contrastarlo contra su propia pantalla.
        log.error("market_brief: se descarta la narración por números inventados")
        return None
    except Exception as ex:
        log.error("market_brief: la narración falló: %s", ex)
        return None


# ─── Por qué un resumen NO salió ─────────────────────────────────────────────
# `build_brief` devolvía `{}` en tres situaciones que no tienen nada que ver
# entre sí, y el cron las sumaba todas en un mismo "salteados". Esa línea no
# distinguía "nadie lo prendió todavía" —el estado de fábrica, sano— de "once
# personas lo prendieron y a las once les fallamos": los dos se leen `sent: 0`.
#
# El motivo nace ADENTRO de `build_brief` y ahí es el único lugar donde se
# sabe. Por eso viaja con el resultado en vez de deducirse después.
APAGADO = "apagado"                              # lo apagó entre la consulta y acá
YA_LO_RECIBIERON = "ya_lo_recibieron"            # el cron ya corrió hoy
SIN_ACTIVOS = "sin_activos"                      # no tiene cartera cargada
SIN_NOTICIAS = "sin_noticias"                    # no hubo material que narrar
NARRACION_DESCARTADA = "narracion_descartada"    # el modelo inventó números
SIN_EMAIL = "sin_email"                          # la cuenta no tiene casilla
TOPE_DE_INTENTOS = "tope_de_intentos"            # ya se intentó hoy demasiadas veces

MOTIVOS = (APAGADO, YA_LO_RECIBIERON, SIN_ACTIVOS, SIN_NOTICIAS,
           NARRACION_DESCARTADA, SIN_EMAIL, TOPE_DE_INTENTOS)

# Cuántas veces por día se le puede pedir el resumen al modelo para UNA
# persona. A quien le falló (narración descartada, mail rechazado) no se lo
# sella, así que la corrida siguiente lo reintenta: está bien, es el
# reintento. Lo que no está bien es que sea sin fin: con el cron mal
# configurado (cada minuto en vez de una vez por día) o alguien con el token
# pegándole en loop, cada corrida volvía a pagar hasta ~12 pedidos a la IA por
# cada persona que falla. Es el caso del video que mandó Nico: una función
# que se dispara sola y una factura a la mañana. Cada pedido a la IA cuenta,
# salga bien o mal.
#
# La cuenta vive en memoria: un reinicio (un deploy) la pone en cero. Alcanza
# para cortar el loop, que es lo caro; no hace falta que sobreviva al deploy.
MAX_INTENTOS_POR_DIA = 3
_intentos_del_dia: dict = {}
_intentos_lock = threading.Lock()


def _tomar_intento(uid: int, day: str) -> bool:
    """Anota un intento de (persona, día). False si ya no le quedan."""
    with _intentos_lock:
        for clave in [k for k in _intentos_del_dia if k[1] != day]:
            del _intentos_del_dia[clave]     # los de días pasados no sirven más
        n = _intentos_del_dia.get((uid, day), 0)
        if n >= MAX_INTENTOS_POR_DIA:
            return False
        _intentos_del_dia[(uid, day)] = n + 1
        return True


class Armado(NamedTuple):
    """El resumen de una persona y, si no salió, por qué no.

    `brief` vacío ⇒ no se manda, y `motivo` dice cuál de las tres razones fue.
    Se devuelve una tupla nombrada y no un dict con una clave extra a propósito:
    un dict con `{"motivo": ...}` es VERDADERO, y el día que alguien escriba
    `if data:` sin mirar, se le va un mail vacío a un usuario. Así no compila.
    """
    brief: dict
    motivo: Optional[str] = None   # None = salió bien


def build_brief(conn, uid: int, day: str = None, contexto: list = None,
                narrar: bool = True) -> "Armado":
    """Contenido del mail, junto con el motivo si no hay NADA que contar.

    ⚠️ DEVUELVE UN `Armado`, NO UN DICT — el contenido está en `.brief`. Antes
    devolvía el dict pelado y `{}` era las tres formas de no tener nada, todas
    indistinguibles desde afuera.

    Un mail vacío es peor que ningún mail: entrena a la persona a no abrirlo, y
    el día que sí tenga algo importante ya no lo mira. Sin narración tampoco se
    manda (ver la cabecera del módulo).

    `contexto` se pasa desde `run_briefs` porque los titulares de mercado son
    los MISMOS para todos: leerlos una vez por corrida en vez de una por
    persona. Si no viene, se leen acá (es el camino de la vista previa).

    `narrar=False` arma todo menos la llamada al modelo. Lo usa la vista previa
    de la card para mostrar qué material entraría hoy sin gastar una llamada
    cada vez que alguien aprieta el botón.
    """
    day = day or _today_art()
    tickers = portfolio_tickers(conn, uid)[:MAX_TICKERS]
    if not tickers:
        return Armado({}, SIN_ACTIVOS)

    desde = _news_window_start(day)
    if contexto is None:
        contexto = market_context(conn, desde)
    news = _news_for(conn, tickers, desde)
    events = _events_today(conn, tickers, day)
    # Wall Street fuera de la rueda: cuánto movió la cartera el post-mercado de
    # anoche y el pre de esta mañana. Lo calcula el CÓDIGO (regla 1); al modelo
    # sólo le llega hacia dónde se movió cada activo que tiene noticia.
    fdh = _fuera_de_horario(uid)

    # Sin material no hay nada que narrar. Los eventos SOLOS no alcanzan: "hoy
    # AAPL presenta balance" es una línea de calendario, no un resumen del
    # mercado, y no justifica un mail.
    if not contexto and not news:
        return Armado({}, SIN_NOTICIAS)

    out = {
        "date": day,
        "tickers_n": len(tickers),
        "events": events,
        # Se guardan para la vista previa y para poder auditar después con qué
        # material se escribió lo que se mandó. NO van en el cuerpo del mail.
        "news": news,
        "context_n": len(contexto),
    }
    if fdh:
        out["fuera_de_horario"] = fdh
    if not narrar:
        return Armado(out)

    # Sólo si hay algo: la firma de tres argumentos sigue siendo la de siempre.
    movs = _movimientos_para_narrar(fdh, news)
    narrativa = (narrate(contexto, news, tickers, fuera_de_horario=movs) if movs
                 else narrate(contexto, news, tickers))
    if narrativa is None:
        return Armado({}, NARRACION_DESCARTADA)
    out["narrative"] = {
        "titular": narrativa.titular,
        "mercado": list(narrativa.mercado),
        "tu_cartera": list(narrativa.tu_cartera),
    }
    return Armado(out)


# ─── Corrida (la dispara el cron externo) ────────────────────────────────────

def _resultado(day, sent, failed, fetched, motivos, prendidos) -> dict:
    """El parte de la corrida, en una sola forma para todos los que lo leen.

    `prendidos` es el número que hacía falta y no estaba: sin él, `sent: 0` es
    ambiguo para siempre. Con él, `prendidos: 11, sent: 0` se lee solo.

    `alarma` se calcula UNA vez y acá. Si el mail al admin y la línea del
    registro decidieran cada uno por su cuenta cuándo algo anduvo mal, el día
    que alguien cambie un criterio quedarían diciendo cosas distintas del mismo
    día. Es el mismo error que ya nos costó una constante haciendo dos trabajos.

    `skipped` se conserva —es la suma de los motivos— para no romper a quien lo
    estuviera leyendo; lo que se agrega es el desglose, no un reemplazo.
    """
    alarma = bool(failed
                  or motivos.get(NARRACION_DESCARTADA)
                  or (prendidos and not sent and not motivos.get(YA_LO_RECIBIERON)))
    return {"date": day, "prendidos": prendidos, "sent": sent, "failed": failed,
            "news_fetched": fetched, "skipped": sum(motivos.values()),
            "motivos": dict(motivos), "alarma": alarma}


def run_briefs(get_db, only_uid: int = None) -> dict:
    """Trae las noticias de todos los suscriptos y les manda el resumen.

    Idempotente por (usuario, día): re-correr el cron no duplica mails.

    El fetch de noticias se hace UNA vez para la UNIÓN de los activos de todos
    —dos personas con GGAL lo buscan una sola vez— y de paso deja la base
    fresca para la pantalla de Novedades del resto de la app.

    Devuelve el parte de la corrida (ver `_resultado`): cuántos lo tienen
    prendido, cuántos mails salieron, y por qué no salieron los demás — cada
    motivo con su nombre. Es lo que se escribe en el registro y lo que arma el
    mail diario al admin.
    """
    day = _today_art()
    sent = failed = 0
    # Un contador POR MOTIVO, no un "salteados" que junta cinco cosas. La
    # pregunta que esta línea tiene que poder contestar sola es "¿anduvo?", y
    # `sent: 0` no la contesta: puede ser que nadie lo haya prendido.
    motivos = {m: 0 for m in MOTIVOS}
    conn = get_db()
    try:
        uids = [only_uid] if only_uid else subscriber_uids(conn)

        # 1) A quién le toca hoy. Se resuelve ANTES de salir a la red para no
        #    buscar noticias de carteras a las que no les vamos a escribir.
        pending, tickers_by_uid = [], {}
        for uid in uids:
            if only_uid is None:
                # Separados y no en un `or`: `subscriber_uids` ya filtró por
                # prendido, así que APAGADO tendría que dar siempre 0. Si algún
                # día no da 0, las dos consultas se contradicen y quiero verlo.
                if not brief_enabled(conn, uid):
                    motivos[APAGADO] += 1
                    continue
                if already_sent(conn, uid, day):
                    motivos[YA_LO_RECIBIERON] += 1
                    continue
            t = portfolio_tickers(conn, uid)[:MAX_TICKERS]
            if not t:
                motivos[SIN_ACTIVOS] += 1
                continue
            pending.append(uid)
            tickers_by_uid[uid] = t

        # ⚠️ EL MERCADO SE REFRESCA AUNQUE NO HAYA A QUIÉN ESCRIBIRLE. Esto
        #    estaba DESPUÉS del early return, y con el interruptor apagado para
        #    todos —que es el estado de fábrica— la corrida se iba sin traer una
        #    sola noticia. De eso dependen el brief del asesor y la pantalla de
        #    Novedades de toda la app, no sólo este mail.
        refresh_market_news()

        if not pending:
            return _resultado(day, 0, 0, 0, motivos, len(uids))

        # 2) LA RED, con la base sin transacción abierta. Sostener el candado
        #    de escritura durante llamadas a internet le tira "database is
        #    locked" a toda la app — ya pasó dos veces en este repo.
        union = sorted({t for ts in tickers_by_uid.values() for t in ts})
        fetched = _refresh_news_for(union, get_db)

        # 3) El contexto de mercado es el MISMO para todos: se lee una vez.
        #    (La narración sí es por persona — cada uno tiene otros activos.)
        contexto = market_context(conn, _news_window_start(day))
        log.info("market_brief: %d tickers, %d noticias nuevas, %d titulares "
                 "de contexto", len(union), fetched, len(contexto))

        # 4) Recién ahora se narra y se manda.
        from billing import emails
        for uid in pending:
            if not _tomar_intento(uid, day):
                motivos[TOPE_DE_INTENTOS] += 1
                continue
            try:
                armado = build_brief(conn, uid, day, contexto=contexto)
                if not armado.brief:
                    # `.get`/`+1` y no `motivos[m] += 1`: un motivo nuevo que
                    # alguien agregue y olvide declarar se anota igual, en vez
                    # de reventar la corrida entera de los demás.
                    motivos[armado.motivo] = motivos.get(armado.motivo, 0) + 1
                    continue
                data = armado.brief
                row = conn.execute("SELECT email, name FROM users WHERE id=?",
                                   (uid,)).fetchone()
                if not row or not row["email"]:
                    motivos[SIN_EMAIL] += 1
                    continue

                # La pausa entre un mail y el siguiente la pone `emails._send`.
                ok = emails.send_market_brief(to=row["email"],
                                              user_name=(row["name"] or ""),
                                              brief=data)
                if ok:
                    # Se sella DESPUÉS del envío y se confirma en el acto: si
                    # el servicio de mail rechazó, esta persona NO puede quedar
                    # marcada como enviada o se queda sin su resumen y nadie se
                    # entera. El reintento lo da la próxima corrida del cron.
                    contenido = para_mostrar(data)
                    mark_sent(conn, uid, day, contenido)
                    conn.commit()
                    sent += 1
                    # La notificación, recién con el mail sellado y confirmado:
                    # la pantalla a la que lleva lee esa fila. Al revés, la
                    # persona tocaría el aviso y encontraría el resumen de ayer.
                    avisar_por_push(uid, contenido)
                else:
                    failed += 1
            except Exception as ex:
                failed += 1
                log.error("market_brief uid=%s falló: %s", uid, ex)

        return _resultado(day, sent, failed, fetched, motivos, len(uids))
    finally:
        conn.close()
