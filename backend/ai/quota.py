"""quota — tiers + límites SEMANALES + helpers de upgrade.
═══════════════════════════════════════════════════════════════════════════
Estrategia de monetización dual (paywall agresivo para sostener Free a escala):

  Free (gratis, "tasting menu"):
    - 1 análisis contextual + 1 chat por SEMANA (ventana móvil de 7 días —
      degustación mínima; empuja fuerte a Plus/Pro).
    - 0 queries del AI Hub (Hub es feature exclusiva Pro).
    - 0 follow-ups (también exclusivo Pro).
    - Modelo del chat: ai.llm.MODEL_SONNET (no se decide por tier).
    - System prompt: SIMPLE / DESCRIPTIVO (resume métricas sin profundizar).

  Pro ($7 USD/mes — sustentable a 3k+ usuarios):
    - 60 análisis por semana (10× más que Free).
    - 60 queries del AI Hub por semana.
    - 1 follow-up por análisis (preguntas libres de profundización).
    - Modelo del chat: el mismo que Free (ai.llm.MODEL_SONNET).
    - System prompt: PREMIUM / RESEARCH NOTE (interpretación, causalidad,
      comparación, insights memorables).
    El diferencial es CANTIDAD (10×) + CALIDAD (causalidad vs descripción)
    + FEATURES (Hub, follow-ups), no costo del modelo.

  Admin (dogfood, no se vende):
    - 1000/semana (cap absurdamente alto para uso interno).
    - System prompt: PREMIUM.

Economía a 3000 Free users (worst case sin cache):
    3000 × 1 análisis/sem × 4.33 sem/mes × $0.007/call ≈ $90/mes
  vs ingresos Pro a 5% conversión:
    150 Pro × ($7 − $2 costo Pro real) = $750/mes
  Net: +$660/mes ✓ (el drop de Free a 1+1 mejora fuerte el margen y la conversión).

Cap rolling 7-day vs ISO week:
  Usamos ventana móvil de 7 días (hoy y los 6 días anteriores). Esto
  evita el surprise reset de los lunes: si hiciste 3 análisis el domingo,
  el lunes seguís viendo "3/6" en lugar de "0/6". Cada día, el más viejo
  se va "cayendo" del bucket.

Reset:
  No hay un día fijo de reset. resets_on devuelve el día en que el slot
  más antiguo del window "se libera" (= fecha del análisis más viejo + 7).
  Si no hay análisis en el window, resets_on es null.

Tracking:
  Cada call al LLM (cache MISS de Rendi) incrementa ai_usage_daily.analyses_count.
  Los cache HITS de Rendi NO descuentan cupo (gratuito para el user).
"""

from __future__ import annotations
import logging
from typing import Literal
from datetime import date, datetime, timedelta

log = logging.getLogger("ai.quota")

Tier = Literal["free", "plus", "pro", "advisor", "admin"]

# Cap semanal. Cambiar acá afecta UI, mensaje 429, demo mock, tests.
#
# Cálculo costo Free a 3000 users (worst case sin cache):
#   3000 × 1/sem × 4.33 sem × $0.007 ≈ $90/mes.
# Free no tiene acceso a Hub ni follow-ups — el contador hub_queries_per_week=0
# es un gate explícito que el endpoint del Hub leerá para responder 403.
#
# Cálculo costo Pro a $7 USD/mes con 60 análisis/sem + 1 follow-up + 60 hub:
#   60 análisis × 2 (con follow-up) + 60 hub = 180 calls/sem worst case.
#   180 × 4.33 sem × $0.007 ≈ $5.46/mes worst case → margen 22%.
#   En la práctica con cache hits de 24h y uso real (~40% de la cuota):
#   ≈ $1.80-$2.50/mes → margen 65-75%.
LIMITS = {
    "free": {
        "analyses_per_week": 1,
        "hub_queries_per_week": 0,     # Hub es Pro-only — gate en endpoint
        # chat_per_week: cuántas consultas a Mervall-E AI por ventana 7d.
        # Free/Plus tienen acceso SOLO a las 12 preguntas pre-fijadas
        # (whitelist en el endpoint /api/ai/chat). No pueden tipear libre.
        # Free=1 (degustación mínima — empuja fuerte a upgrade), Plus=9 (9× Free).
        "chat_per_week": 1,
        # diag_dismiss_per_week: cuántos "No me interesa" del diagnóstico puede
        # descartar por ventana 7d. Free ve la grilla completa pero puede
        # personalizarla solo 2×/sem → al pasarse, upsell a Plus. None = ∞.
        "diag_dismiss_per_week": 2,
        # listens_per_week: CUPO PROPIO de escuchas (la voz de Rendi), que NO
        # sale de chat_per_week. Free tiene 1 consulta escrita por semana; si
        # escuchar le costara "una ficha más" como al resto, no podría escuchar
        # NUNCA su única consulta. Con un escuche propio, la escucha.
        #
        # Los dos regímenes son distintos A PROPÓSITO: sobre una cuota de 40,
        # "cuesta el doble" es un precio proporcional; sobre una cuota de 1,
        # significa "jamás". Ver reserve_listen.
        "listens_per_week": 1,
        # dictado_seconds_per_week: SEGUNDOS de audio dictado por semana. NO es
        # un límite de producto —nadie dicta media hora de preguntas— sino el
        # techo de lo que puede gastarnos una cuenta con el micrófono.
        #
        # Va en SEGUNDOS y no en cantidad de dictados porque OpenAI cobra por
        # MINUTO: contar llamadas deja pasar una llamada de una hora. Ver
        # ai/oido.py, donde el tope de BYTES resultó no ser un tope de plata.
        "dictado_seconds_per_week": 1800,
    },
    # Plus NO es un plan de IA (decisión de producto del 2026-10-15). Antes era
    # "más brokers + algo más de IA descriptiva", un plan definido por recortes
    # que nadie podía nombrar: 6 de 12 detectores, 6 puntos de diagnóstico, 25
    # alertas. Ahora Plus = **Rendi entero** (todas las métricas completas, ver
    # ai/plan.py) y lo que lo separa del Pro es la IA, más los brokers.
    #
    # El cupo de análisis bajó de 6 a 2 a propósito: con Free en 1, el salto
    # Free→Plus en IA queda invisible, que es exactamente el mensaje. Quien usó
    # la IA en la prueba tiene un solo lugar donde ir, y es Pro.
    # ⚠️ A los que YA pagaban Plus se les respeta el 6 — ver
    # `ANALISIS_PLUS_ANTES_DEL_CAMBIO` y `limites_del_usuario()`.
    "plus": {
        "analyses_per_week": 2,
        "hub_queries_per_week": 0,
        "chat_per_week": 9,             # 9× Free
        "diag_dismiss_per_week": None,  # ilimitado (el diferencial vs Free)
        # None = este tier NO usa el cupo de escuchas: escuchar le descuenta
        # 1 ficha de chat, que es la regla general.
        "listens_per_week": None,
        "dictado_seconds_per_week": 1800,
    },
    "pro": {
        "analyses_per_week": 60,        # 60× Free · 10× Plus
        "hub_queries_per_week": 60,
        # Pro desbloquea CHAT LIBRE — pueden tipear cualquier pregunta.
        # Cap 40/sem tras audit #3 (down de 60) — Pro user real usa ~40%
        # de la cuota = 16 chats/sem promedio, 40 deja headroom 2.5×.
        # Worst case proyectado: ~$3.50/Pro/mes (chat + analyses + hub).
        "chat_per_week": 40,
        "diag_dismiss_per_week": None,  # ilimitado
        # None = este tier NO usa el cupo de escuchas: escuchar le descuenta
        # 1 ficha de chat, que es la regla general.
        "listens_per_week": None,
        "dictado_seconds_per_week": 3600,
    },
    # Advisor — Plan Asesor Financiero (B2B). Pool PROPIO del asesor: toda la
    # IA que use (en su cuenta o dentro de un cliente vía contexto) descuenta
    # de acá, nunca de la cuota del cliente. Arranca a niveles Pro; cuando
    # exista la IA de libro (cross-cliente) se recalibra.
    "advisor": {
        "analyses_per_week": 60,
        "hub_queries_per_week": 60,
        "chat_per_week": 40,
        "diag_dismiss_per_week": None,  # ilimitado
        # None = este tier NO usa el cupo de escuchas: escuchar le descuenta
        # 1 ficha de chat, que es la regla general.
        "listens_per_week": None,
        "dictado_seconds_per_week": 3600,
    },
    "admin": {
        "analyses_per_week": 1000,
        "hub_queries_per_week": 1000,
        "chat_per_week": 1000,
        "diag_dismiss_per_week": None,  # ilimitado
        # None = este tier NO usa el cupo de escuchas: escuchar le descuenta
        # 1 ficha de chat, que es la regla general.
        "listens_per_week": None,
        "dictado_seconds_per_week": 3600,
    },
}


def _paid_override_expired(conn, user_id: int, credit_active_until) -> bool:
    """True si un override pago (tier 'pro'/'plus') debe considerarse VENCIDO
    ahora mismo: credit_active_until está seteado y ya pasó, y el user NO tiene
    una suscripción 'authorized' que lo renueve.

    Red de seguridad en TIEMPO REAL (no depende del cron diario): mismo criterio
    que _downgrade_expired_credit, pero por request. Para regalos (comp) esto
    corta el acceso apenas vence — sin esperar a que corra el cron, y aunque el
    cron falle. Fail-open si no hay fecha (no podemos saber si expiró → no
    cortamos) o ante cualquier error (no bloqueamos acceso por un bug acá)."""
    return _override_vencido(credit_active_until,
                             lambda: _tiene_sub_autorizada(conn, user_id))


def _tiene_sub_autorizada(conn, user_id: int) -> bool:
    return conn.execute(
        "SELECT 1 FROM subscriptions WHERE user_id = ? AND status = 'authorized' LIMIT 1",
        (user_id,),
    ).fetchone() is not None


def _override_vencido(credit_active_until, tiene_sub_autorizada) -> bool:
    """La regla de `_paid_override_expired` sin la consulta adentro.

    `tiene_sub_autorizada` es una función sin argumentos: se llama SÓLO si el
    crédito ya venció, así que el caso de un usuario no consulta la tabla de
    suscripciones cuando no hace falta, y el de muchos (`tiers_de`) la consulta
    una sola vez para todos."""
    if not credit_active_until:
        return False  # sin vencimiento conocido → no cortamos (fail-open)
    try:
        if str(credit_active_until) >= datetime.utcnow().isoformat():
            return False  # crédito todavía vigente
        # Crédito vencido: solo cortamos si NO hay sub paga que renueve (las
        # pagas se refillan solas; no las cortamos por un lapso entre cobros).
        return not tiene_sub_autorizada()
    except Exception:
        return False  # ante la duda, no cortar acceso


# Lo que el plan Plus prometía ANTES del 2026-10-15. No es un número decorativo:
# es lo que se le prometió por escrito a quien ya estaba pagando, y bajarle el
# cupo a alguien que ya paga cuesta más de lo que ahorra en tokens.
ANALISIS_PLUS_ANTES_DEL_CAMBIO = 6


def limites_del_usuario(conn, user_id: int, tier: str) -> dict:
    """Los límites que le corresponden a ESTE usuario, no sólo a su plan.

    Existe por una sola razón: `users.quota_plus_legacy` marca a los que ya
    pagaban Plus cuando su cupo de análisis era 6, y a ellos se les respeta.

    Y existe como función y no como tres `if` porque el cupo se lee en CUATRO
    lugares distintos (`get_current_usage`, `reserve_chat`, `reserve_analysis`,
    `reserve_diag_dismiss`): aplicar el respeto en uno solo habría dejado a esa
    persona viendo "6 disponibles" en la pantalla y comiéndose un 429 al tercero.
    """
    base = LIMITS[tier]
    if tier != "plus":
        return base
    try:
        row = conn.execute(
            "SELECT quota_plus_legacy FROM users WHERE id=?", (user_id,)).fetchone()
        if not (row and row["quota_plus_legacy"]):
            return base
    except Exception:
        # Base sin la columna (Postgres sin migrar): límites del plan, como siempre.
        return base
    return {**base, "analyses_per_week": ANALISIS_PLUS_ANTES_DEL_CAMBIO}


def get_tier(conn, user_id: int) -> Tier:
    """Resuelve tier del user con override explícito.

    Precedencia:
      1. users.tier (override) — si está seteado a 'pro'/'plus'/'free', devuelve
         eso. PERO si es 'pro'/'plus' y el crédito que lo habilita ya venció (y
         no hay sub que renueve), se trata como expirado → free/admin. Esto es la
         red de seguridad en tiempo real: cubre la ventana entre el vencimiento
         y la corrida del cron diario, y el caso de que el cron falle.
      2. is_admin=1 → 'admin' (default histórico)
      3. fallback → 'free'

    Cuando exista checkout real, la tabla subscriptions setea users.tier='pro'
    y este helper sigue funcionando sin cambios.

    Para muchos usuarios a la vez, `tiers_de`: la misma regla (`_tier_de_fila`)
    con dos consultas en total en vez de una o dos por usuario."""
    try:
        row = conn.execute(
            "SELECT * FROM users WHERE id = ?", (user_id,)
        ).fetchone()
        if row:
            return _tier_de_fila(row, lambda: _tiene_sub_autorizada(conn, user_id))
    except Exception:
        pass
    return "free"


# Cuántos ids van en un mismo `IN (...)`. SQLite viejo acepta hasta 999
# parámetros por sentencia; con 500 sobra margen y 1.200 usuarios son 3 tandas.
TANDA_DE_IDS = 500


def _en_tandas(ids):
    ids = list(dict.fromkeys(int(i) for i in ids))   # sin repetidos, en orden
    for i in range(0, len(ids), TANDA_DE_IDS):
        yield ids[i:i + TANDA_DE_IDS]


def filas_de_usuarios(conn, ids) -> dict:
    """{id: fila completa de `users`} para muchos ids, de a TANDA_DE_IDS por
    consulta. `SELECT *` a propósito, como `get_tier`: una base Postgres creada
    antes de alguna columna no hace fallar la consulta, y las reglas preguntan
    `in row.keys()` antes de leer una columna opcional."""
    out = {}
    for tanda in _en_tandas(ids):
        marcas = ",".join("?" for _ in tanda)
        for r in conn.execute(f"SELECT * FROM users WHERE id IN ({marcas})",
                              tuple(tanda)).fetchall():
            out[int(r["id"])] = r
    return out


def _subs_autorizadas(conn, ids) -> set:
    out = set()
    for tanda in _en_tandas(ids):
        marcas = ",".join("?" for _ in tanda)
        out.update(int(r["user_id"]) for r in conn.execute(
            f"SELECT DISTINCT user_id FROM subscriptions "
            f"WHERE status = 'authorized' AND user_id IN ({marcas})",
            tuple(tanda)).fetchall())
    return out


def tiers_de_filas(conn, filas: dict) -> dict:
    """{id: tier} con la regla de `get_tier`, para filas de `users` ya leídas
    (las de `filas_de_usuarios`).

    La tabla de suscripciones se consulta UNA vez, y sólo si a alguno se le
    venció el crédito (lo mismo que hace `get_tier` con uno). Si esa consulta
    falla, se hace lo que hace `get_tier`: no cortar el plan."""
    subs = {}   # perezoso: se llena la primera vez que alguien lo necesita

    def tiene_sub(uid):
        if "ids" not in subs:
            subs["ids"] = None
            subs["ids"] = _subs_autorizadas(conn, filas.keys())
        if subs["ids"] is None:     # la consulta falló: ante la duda, no cortar
            raise RuntimeError("no se pudo leer subscriptions")
        return uid in subs["ids"]

    out = {}
    for uid, row in filas.items():
        try:
            out[uid] = _tier_de_fila(row, lambda uid=uid: tiene_sub(uid))
        except Exception:
            out[uid] = "free"
    return out


def tiers_de(conn, ids) -> dict:
    """{id: tier} para muchos usuarios: lo mismo que llamar `get_tier` con cada
    uno, en 2 consultas por cada TANDA_DE_IDS usuarios en vez de 1-2 por
    usuario. Un id que no existe da 'free', como en `get_tier`."""
    ids = list(ids)
    try:
        filas = filas_de_usuarios(conn, ids)
    except Exception:
        filas = {}
    tiers = tiers_de_filas(conn, filas)
    return {int(i): tiers.get(int(i), "free") for i in ids}


def _tier_de_fila(row, tiene_sub_autorizada) -> Tier:
    """La regla de `get_tier` sobre una fila de `users` ya leída.

    `tiene_sub_autorizada`: función sin argumentos, ver `_override_vencido`.
    Un error acá adentro lo ataja quien llama (y da 'free')."""
    if row:
        keys = row.keys()
        # Plan Asesor: una cuenta ADMINISTRADA (shadow, managed_by seteado)
        # se comporta como Pro para todos los gates — el asesor la opera y
        # su plan lo paga. PERO esto aplica SOLO mientras sea shadow SIN
        # RECLAMAR (approved=0, no puede loguear ella misma): en ese caso
        # el único que la ve es el asesor, vía contexto, con su propio plan.
        #
        # Una vez que el cliente RECLAMA la cuenta (F4a: /api/auth/claim),
        # el endpoint pone approved=1 Y managed_by=NULL (la cuenta pasa a
        # ser independiente de verdad — el vínculo con el asesor sigue
        # vivo en advisor_clients, no acá). Esta rama queda inalcanzable
        # para ella de las dos formas: managed_by ya es NULL, y aunque no
        # lo fuera, approved=1 la saca del check. Cae a la resolución
        # normal de abajo (override pago si existe, si no 'free'). Es la
        # regla de negocio explícita: "el cliente entra a SU cuenta y ve
        # visión Free — el plan del asesor no incluye a los clientes."
        # (El asesor, viendo la MISMA cuenta vía X-Rendi-Client-Id, sigue
        # viendo Pro: /api/plan/features fuerza tier_override='pro' en
        # contexto, sin pasar por acá.)
        approved = bool(row["approved"]) if "approved" in keys else True
        if "managed_by" in keys and row["managed_by"] is not None and not approved:
            return "pro"

        # Prueba de Pro ENCIMA de un plan pago (el Plus que quiere ver qué
        # se está perdiendo). Va por arriba del override pago y no lo toca:
        # su suscripción, su credit_active_until y su anchor quedan intactos,
        # así que cuando esta fecha pasa vuelve solo a su plan de siempre sin
        # que corra ningún cron ni haya nada que reparar.
        #
        # A propósito NO se implementó pisando users.tier: hacerlo le
        # sobreescribía la ventana paga y le borraba el anchor, que es el
        # estado roto que costó media semana cerrar.
        if "pro_trial_until" in keys and row["pro_trial_until"]:
            try:
                if str(row["pro_trial_until"]) > datetime.utcnow().isoformat():
                    return "pro"
            except Exception:
                pass

        override = ((row["tier"] if "tier" in keys else None) or "").strip().lower()
        is_admin = bool(row["is_admin"]) if "is_admin" in keys else False
        if override in ("pro", "plus", "advisor"):
            # credit_active_until puede no existir en esquemas mínimos (tests
            # viejos): en ese caso no aplicamos la red de seguridad y el tier
            # se resuelve como antes. 'advisor' entra por la misma rama: el
            # grant-comp le pone vencimiento y esta red lo corta igual.
            cau = row["credit_active_until"] if "credit_active_until" in keys else None
            if _override_vencido(cau, tiene_sub_autorizada):
                return "admin" if is_admin else "free"
            return override  # type: ignore[return-value]
        if override == "free":
            return "free"
        if is_admin:
            return "admin"
    return "free"


def _window_start(today: date, floor: date = None) -> date:
    """Inicio de la ventana móvil de 7 días: hoy − 6 días, nunca antes de `floor`.

    Resultado: el sum WHERE date >= window_start captura HOY + 6 días previos
    = 7 días totales. Si Pablo usó IA ayer (domingo) y hoy es lunes, ese análisis
    sigue contando — evita el surprise reset de los lunes.

    `floor` es el día en que arrancó el plan ACTUAL (ver _window_floor). Sin él,
    la ventana se lleva puesto el consumo del plan ANTERIOR y lo mide contra el
    techo del nuevo: el que bajó de plan aparece pasado de cuota sin haber usado
    nada del plan que tiene."""
    inicio = today - timedelta(days=6)
    return max(inicio, floor) if floor else inicio


def _window_floor(conn, user_id: int):
    """Desde qué día cuenta la cuota del plan que el usuario tiene HOY (o None).

    El bug que cierra —medido con el trial, pero NO es del trial— es que la
    ventana de cuota dura 7 días y la etapa Pro del trial dura exactamente 7
    días, así que al pasar a Plus el día 8 TODO lo consumido con el techo de Pro
    (60 análisis) se le descontaba del techo de Plus (6): el badge decía 60/6 y
    cualquier análisis daba 429 diciéndole que se pase a Pro… cuando en Plus no
    había hecho ninguno. Y cuanto mejor le había ido en la prueba, peor le iba
    después — justo al revés de lo que la etapa Plus tiene que provocar.

    Le pasa a CUALQUIER bajada de plan (un Pro pago que cancela y cae a Free
    hereda su propio consumo de Pro); el trial solo lo volvió universal.

    Dos fuentes, se toma la más nueva:

      · users.quota_window_from — lo estampa note_tier_change() donde el tier se
        ESCRIBE (el step-down del trial, un cambio de plan, un regalo).

      · credit_active_until ya vencido — el día 16 del trial, y cualquier crédito
        que se apaga solo, NO pasan por ninguna escritura: el tier lo resuelve
        get_tier en tiempo real. No hay dónde estampar nada, así que el piso se
        DERIVA de la fecha en que el acceso se terminó.

    Límite conocido: ai_usage_daily agrega POR DÍA (no guarda hora), así que el
    piso solo puede ser un día y lo consumido HOY antes del cambio sigue
    contando contra el techo nuevo. Es el resto chico del mismo problema —1 día
    en vez de 7— y cerrarlo pide pasar el esquema a timestamps. En la práctica
    no se cruza: el cron que baja de etapa corre de madrugada.
    """
    import pgsesion as _ps
    try:
        # Punto de guardado: sin él, en Postgres la consulta que falla (esquema sin
        # la columna) deja la transacción abortada, y entonces NO falla sólo el
        # plan B de abajo — se cae todo lo que venga después, y esto se llama
        # desde el medio de las reservas de cuota, que ya escribieron. Un
        # `rollback()` acá sería peor: se llevaría esa plata ya anotada.
        with _ps.si_falla_se_deshace_solo_esto(conn, "leer_piso_de_la_ventana"):
            row = conn.execute(
                "SELECT quota_window_from, credit_active_until, pro_trial_until "
                "  FROM users WHERE id=?", (user_id,)).fetchone()
    except Exception:
        try:                   # esquema sin pro_trial_until (tests viejos)
            row = conn.execute(
                "SELECT quota_window_from, credit_active_until FROM users WHERE id=?",
                (user_id,)).fetchone()
        except Exception:
            return None        # esquema viejo sin ninguna → sin piso (como antes)
    if not row:
        return None
    _keys = row.keys()

    def _d(v):
        try:
            return date.fromisoformat(str(v).replace("T", " ").split(" ")[0]) if v else None
        except (ValueError, TypeError):
            return None

    piso = _d(row["quota_window_from"])
    cau = row["credit_active_until"]
    if cau and _paid_override_expired(conn, user_id, cau):
        vencio = _d(cau)
        if vencio and (piso is None or vencio > piso):
            piso = vencio
    # La prueba de Pro sobre un plan pago vence SOLA, en tiempo real, sin que
    # nadie escriba nada — así que el piso del día que vuelve a Plus tiene que
    # DERIVARSE de acá. Sin esto, el que probó Pro una semana volvía a su Plus
    # arrastrando 60 análisis contra un techo de 6: castigado por haber probado.
    if "pro_trial_until" in _keys and row["pro_trial_until"]:
        try:
            if str(row["pro_trial_until"]) <= datetime.utcnow().isoformat():
                fin = _d(row["pro_trial_until"])
                if fin and (piso is None or fin > piso):
                    piso = fin
        except Exception:
            pass
    return piso


def dia_de_la_cuota() -> str:
    """El día con el que se estampa `users.quota_window_from`, `'YYYY-MM-DD'`.

    ⚠️ **NO es `fechas.hoy_art()`, y la diferencia es a propósito.** El «hoy» de
    Rendi es el día calendario argentino, pero el bloque de cuota de IA quedó en
    día UTC: está anotado como «UTC a propósito — la cuota se mueve entera o no se
    mueve» en `PENDIENTES` de tests/test_un_solo_calendario.py, y moverlo es una
    decisión de producto pendiente (los ~19 sitios van juntos o no va ninguno).

    Existe para que ese día se calcule en UN lugar. Hasta ahora había seis copias
    escritas como `date('now','localtime')` ADENTRO del SQL — invisibles para el
    guard de relojes, que sólo mira código Python, y además intraducibles a
    Postgres: el shim las rechaza y con ellas se caía el `tier = ?` de la misma
    sentencia, o sea que el usuario no cambiaba de plan.

    El día que se tome la decisión, se cambia acá y en los otros sitios del
    bloque: no hay que volver a buscar seis strings de SQL.
    """
    return date.today().isoformat()


def note_tier_change(conn, user_id: int) -> None:
    """Marca que desde HOY corre la cuota del plan nuevo.

    Se llama donde se ESCRIBE users.tier. Best-effort: que falle no puede
    voltear el cambio de plan (peor sería no cambiarle el plan que contarle mal
    la cuota)."""
    try:
        with conn:
            conn.execute("UPDATE users SET quota_window_from=? WHERE id=?",
                         (dia_de_la_cuota(), user_id))
    except Exception as ex:
        log.warning("no pudimos marcar el corte de cuota uid=%s: %s", user_id, ex)


# Back-compat: callers viejos que importan _week_start siguen funcionando
# (devuelve el mismo valor que _window_start ahora).
_week_start = _window_start


def get_current_usage(conn, user_id: int, tier_override: str = None) -> dict:
    """Counters de los últimos 7 días + límites del tier.

    tier_override: el LENTE del que mira, cuando difiere del tier de la
    cuenta — p.ej. el asesor dentro de un cliente reclamado (tier real
    'free') usa límites 'pro' sobre los contadores del cliente (misma
    regla que /api/plan/features; igual que un shadow pre-claim).

    Devuelve dict con shape estable para el frontend:
      tier, period='rolling_7d',
      analyses_count/limit/remaining,
      hub_queries_count/limit/remaining,
      resets_on (ISO date en que se libera el slot más antiguo, o null si
                 no hay análisis en el window).
      window_starts_on (ISO date — hoy menos 6 días).
    """
    today = date.today()
    window_start = _window_start(today, _window_floor(conn, user_id))

    # SQL hace el cálculo de resets_on directamente con date(MIN(date), '+7 days')
    # para evitar dependencias del módulo `date` de Python (más limpio + testeable).
    # COALESCE(SUM(col), 0) convierte el NULL del SUM sobre 0 filas en 0 (NO
    # protege de una columna inexistente — eso falla al preparar el SELECT). Las
    # columnas chat_count/diag_dismiss_count las garantiza init_db (CREATE + ALTER
    # al boot) antes de servir requests.
    row = conn.execute(
        """SELECT COALESCE(SUM(analyses_count), 0) AS a,
                  COALESCE(SUM(hub_queries_count), 0) AS h,
                  COALESCE(SUM(chat_count), 0) AS c,
                  COALESCE(SUM(diag_dismiss_count), 0) AS d,
                  COALESCE(SUM(listen_count), 0) AS l,
                  COALESCE(SUM(dictado_seconds), 0) AS ds,
                  date(MIN(date), '+7 days') AS resets_on
             FROM ai_usage_daily
            WHERE user_id = ? AND date >= ?
              AND (analyses_count > 0 OR hub_queries_count > 0 OR chat_count > 0
                   OR diag_dismiss_count > 0 OR listen_count > 0
                   OR dictado_seconds > 0)""",
        (user_id, window_start.isoformat()),
    ).fetchone()
    analyses = int(row["a"] or 0) if row else 0
    hub = int(row["h"] or 0) if row else 0
    chat = int(row["c"] or 0) if row else 0
    diag_dismiss = int(row["d"] or 0) if row else 0
    listens = int(row["l"] or 0) if row else 0
    dictado_s = int(row["ds"] or 0) if row else 0
    resets_on = row["resets_on"] if row else None

    tier = tier_override if tier_override in LIMITS else get_tier(conn, user_id)
    limits = limites_del_usuario(conn, user_id, tier)
    a_limit = limits["analyses_per_week"]
    h_limit = limits["hub_queries_per_week"]
    c_limit = limits.get("chat_per_week", 0)
    # diag_dismiss_per_week puede ser None (ilimitado en plus/pro/admin).
    dd_limit = limits.get("diag_dismiss_per_week")
    # listens_per_week None = este tier NO usa el cupo (paga con fichas de chat).
    # OJO: acá None NO quiere decir "ilimitado" como en diag_dismiss — quiere
    # decir "no aplica". El frontend lo lee así: si listens_limit viene, la voz
    # se cobra de este cupo; si viene null, se cobra de chat.
    l_limit = limits.get("listens_per_week")
    d_limit = limits.get("dictado_seconds_per_week")

    return {
        "tier": tier,
        "period": "rolling_7d",
        "analyses_count": analyses,
        "analyses_limit": a_limit,
        "analyses_remaining": max(0, a_limit - analyses),
        "hub_queries_count": hub,
        "hub_queries_limit": h_limit,
        "hub_queries_remaining": max(0, h_limit - hub),
        "chat_count": chat,
        "chat_limit": c_limit,
        "chat_remaining": max(0, c_limit - chat),
        "diag_dismiss_count": diag_dismiss,
        "diag_dismiss_limit": dd_limit,  # None = ilimitado
        "diag_dismiss_remaining": None if dd_limit is None else max(0, dd_limit - diag_dismiss),
        "listen_count": listens,
        "listens_limit": l_limit,       # None = no aplica (paga con fichas de chat)
        "listens_remaining": None if l_limit is None else max(0, l_limit - listens),
        # Segundos de audio dictado. No se le muestran al usuario: es un techo
        # de abuso, no una cuota de producto (ver LIMITS).
        "dictado_seconds": dictado_s,
        "dictado_seconds_limit": d_limit,
        "dictado_seconds_remaining": None if d_limit is None else max(0, d_limit - dictado_s),
        "resets_on": resets_on,
        "window_starts_on": window_start.isoformat(),
        # Alias back-compat para callers viejos.
        "week_starts_on": window_start.isoformat(),
    }


# Legacy alias para callers existentes que esperan `get_today_usage`.
# Devuelve lo mismo que get_current_usage — el shape sigue compatible.
get_today_usage = get_current_usage


def can_analyze(conn, user_id: int, tier_override: str = None) -> tuple[bool, dict]:
    """(allowed, usage_dict). Si False, el endpoint responde 429.

    🔴 `tier_override` NO es opcional en la práctica: es la LENTE del asesor
    (ver _tier_con_lente en main.py). Sin él, un asesor mirando la cuenta de un
    cliente Free se mide contra el tope del CLIENTE —1 análisis por semana— y al
    segundo recibe un cartel para que se pase a Pro, estando en el plan más caro
    que vendemos.

    Esta función no lo tenía y `can_chat`, su gemela, sí: por eso el chat
    respetaba la lente y los análisis no. Faltaba en los tres llamadores."""
    usage = get_current_usage(conn, user_id, tier_override=tier_override)
    return usage["analyses_remaining"] > 0, usage


def can_hub_query(conn, user_id: int) -> tuple[bool, dict]:
    usage = get_current_usage(conn, user_id)
    return usage["hub_queries_remaining"] > 0, usage


def can_chat(conn, user_id: int, tier_override: str = None) -> tuple[bool, dict]:
    """(allowed, usage_dict) para /api/ai/chat. Si False → 429."""
    usage = get_current_usage(conn, user_id, tier_override=tier_override)
    return usage["chat_remaining"] > 0, usage


def record_analysis(conn, user_id: int, cost_usd_cents: int = 0) -> None:
    """Suma 1 al contador del día actual (lo agrupamos por día en BD; el cap
    semanal se computa al leer)."""
    today = date.today().isoformat()
    with conn:
        conn.execute(
            """INSERT INTO ai_usage_daily (user_id, date, analyses_count, cost_usd_cents)
               VALUES (?, ?, 1, ?)
               ON CONFLICT(user_id, date) DO UPDATE SET
                 analyses_count = ai_usage_daily.analyses_count + 1,
                 cost_usd_cents = ai_usage_daily.cost_usd_cents + excluded.cost_usd_cents""",
            (user_id, today, cost_usd_cents),
        )


def record_hub_query(conn, user_id: int, cost_usd_cents: int = 0) -> None:
    today = date.today().isoformat()
    with conn:
        conn.execute(
            """INSERT INTO ai_usage_daily (user_id, date, hub_queries_count, cost_usd_cents)
               VALUES (?, ?, 1, ?)
               ON CONFLICT(user_id, date) DO UPDATE SET
                 hub_queries_count = ai_usage_daily.hub_queries_count + 1,
                 cost_usd_cents = ai_usage_daily.cost_usd_cents + excluded.cost_usd_cents""",
            (user_id, today, cost_usd_cents),
        )


def record_chat(conn, user_id: int, cost_usd_cents: int = 0) -> None:
    """LEGACY (pre B-9): suma 1 al contador chat del día. El flujo actual usa
    reserve_chat (ANTES del LLM) + record_chat_cost (después) + refund_chat en
    fallo. Se conserva para compat de tests/scripts."""
    today = date.today().isoformat()
    with conn:
        conn.execute(
            """INSERT INTO ai_usage_daily (user_id, date, chat_count, cost_usd_cents)
               VALUES (?, ?, 1, ?)
               ON CONFLICT(user_id, date) DO UPDATE SET
                 chat_count = ai_usage_daily.chat_count + 1,
                 cost_usd_cents = ai_usage_daily.cost_usd_cents + excluded.cost_usd_cents""",
            (user_id, today, cost_usd_cents),
        )


# ─── El único lugar donde se reserva un slot de cuota ────────────────────────
# 🔴 POR QUÉ ES UNO Y NO CUATRO, y es la historia de un bug de plata.
#
# Esta sentencia estaba COPIADA cuatro veces (chat, análisis, escuchas,
# descartes del diagnóstico), con cuatro docstrings que afirmaban lo mismo: que
# «el WHERE re-verifica el cap DENTRO de la transacción serializada de SQLite →
# sin race». Era cierto en SQLite y FALSO en Postgres, y al estar copiada cuatro
# veces había que descubrirlo cuatro veces. Ahora el mecanismo vive acá.
#
# LO MEDIDO (23/10/2026, Postgres real, auditoría con consigna de romper):
#
#     escenario                          tope   pedidos a la vez   entraron
#     chat, cuota vacía (Free)              1          10             8
#     chat, cuota en tope−1 (Pro)          40           8             2  (quedó en 41)
#     análisis, cuota vacía (Free)          1           8             5
#
# Los mismos escenarios contra SQLite entran 1 y 1, como corresponde.
#
# POR QUÉ FALLA, que es lo que no era obvio: la sentencia escribe en la fila de
# ESE usuario (`ON CONFLICT (user_id, date) DO UPDATE`), así que los pedidos SÍ
# se esperan en esa fila. Pero cuando le toca seguir, la SUBCONSULTA que suma la
# semana se evalúa con la foto que esa transacción sacó al arrancar: re-chequea
# el tope contra un número que ya no existe. Y si la fila del día todavía no
# existe es peor —inserción especulativa—: los diez cuentan 0, uno gana el
# índice único y los otros nueve caen al DO UPDATE con la foto vieja.
#
#   ⚠️ LA LECCIÓN, que vale para cualquier tope que se escriba después:
#   «chocan en una fila compartida» NO es protección. Lo que protege es que el
#   NÚMERO que se compara contra el tope se lea después de que el otro escribió,
#   y eso en Postgres sólo lo garantiza el turno.
#
# Tres de los cuatro (chat, análisis, escuchas) le pagan a un proveedor por cada
# pasada, así que un tope que no aguanta no es un número feo: es la factura.


_COLUMNAS_DE_CUOTA = (
    "chat_count", "analyses_count", "listen_count", "diag_dismiss_count",
)


def _reservar_un_slot(conn, user_id: int, columna: str, limit: int) -> bool:
    """Toma 1 slot de `columna` si el usuario no llegó al tope de su semana.

    Devuelve True si el slot QUEDÓ TOMADO (y entonces el caller que falle tiene
    que devolverlo con su `refund_*`), False si el tope ya estaba lleno.

    `columna` se interpola en el SQL, así que no puede venir de afuera: es una
    de `_COLUMNAS_DE_CUOTA` y cualquier otra cosa revienta acá y no en la base.
    """
    if columna not in _COLUMNAS_DE_CUOTA:
        raise ValueError(f"columna de cuota desconocida: {columna!r}")
    today = date.today()
    window_start = _window_start(today, _window_floor(conn, user_id)).isoformat()
    import pgsesion as _ps
    with conn:
        # El turno ANTES de contar: en Postgres la cuenta de abajo se hace con
        # la foto del arranque de la transacción. Ver el comentario de arriba.
        # Es por usuario, así que dos usuarios distintos no se esperan.
        _ps.turno_exclusivo(conn, _ps.TURNO_CUOTA_IA_POR_USUARIO, int(user_id))
        cur = conn.execute(
            f"""INSERT INTO ai_usage_daily (user_id, date, {columna}, cost_usd_cents)
               SELECT ?, ?, 1, 0
                WHERE (SELECT COALESCE(SUM({columna}), 0) FROM ai_usage_daily
                        WHERE user_id = ? AND date >= ?) < ?
               ON CONFLICT(user_id, date) DO UPDATE SET
                 {columna} = ai_usage_daily.{columna} + 1
               WHERE (SELECT COALESCE(SUM({columna}), 0) FROM ai_usage_daily
                        WHERE user_id = ? AND date >= ?) < ?""",
            (user_id, today.isoformat(), user_id, window_start, limit,
             user_id, window_start, limit),
        )
        return cur.rowcount > 0


def reserve_chat(conn, user_id: int, tier_override: str = None) -> tuple[bool, dict]:
    """Reserva ATÓMICA de 1 slot de chat ANTES del LLM (audit IA #2 B-9).

    El flujo viejo (can_chat → LLM → record_chat) era check-then-act sin lock:
    N requests concurrentes leían el mismo count y TODOS pasaban el gate — un
    Free en 0/3 disparaba N llamadas al LLM. El conteo y el incremento ocurren
    en UN statement, y quién garantiza que ese statement alcance está explicado
    en `_reservar_un_slot` (en SQLite el motor; en Postgres el turno).

    Devuelve (ok, usage). Con ok=True el slot ya está tomado: si el LLM falla,
    el caller debe devolverlo con refund_chat. usage refleja el estado
    POST-reserva (la consulta en curso ya cuenta).
    """
    tier = tier_override if tier_override in LIMITS else get_tier(conn, user_id)
    limit = limites_del_usuario(conn, user_id, tier)["chat_per_week"]
    ok = _reservar_un_slot(conn, user_id, "chat_count", limit)
    return ok, get_current_usage(conn, user_id, tier_override=tier_override)


def refund_chat(conn, user_id: int) -> None:
    """Devuelve el slot reservado por reserve_chat cuando el LLM falló — el
    usuario no recibió respuesta, no se le cobra la consulta. Resta de la fila
    MÁS RECIENTE con chat_count > 0 (no de "hoy": una reserva a las 23:59 con
    error a las 00:01 refundaría un día sin fila = slot perdido 7 días).
    Nunca por debajo de 0."""
    with conn:
        conn.execute(
            """UPDATE ai_usage_daily SET chat_count = MAX(0, chat_count - 1)
                WHERE user_id = ?
                  AND date = (SELECT MAX(date) FROM ai_usage_daily
                               WHERE user_id = ? AND chat_count > 0)""",
            (user_id, user_id),
        )


# ─── El cupo de análisis (el botón ✦) ────────────────────────────────────────
# El botón ✦ Analizar dejó de abrir un panel y ahora le escribe una pregunta al
# chat de Rendi. La RESPUESTA cambió de lugar; el PRECIO no: sigue descontando
# del contador de análisis (Free 6/semana, Pro 60), no del de consultas.
#
# Por qué importa que no cambie: si el botón pasara a cobrar una consulta, un
# Free bajaría de 6 análisis + 1 consulta por semana a 1 sola cosa por semana.
# Sería bajarle el plan gratis a la séptima parte por mudar una pantalla.
#
# Estas dos funciones son reserve_chat/refund_chat contra la otra columna. La
# vieja pareja can_analyze + record_analysis (mirar y después escribir, en dos
# pasos) tiene el agujero que el audit ya le cerró al chat: dos pedidos a la vez
# leen el mismo número y los dos pasan. Acá el conteo y la suma van en UN solo
# statement, así que no hay ventana entre mirar y cobrar.


def reserve_analysis(conn, user_id: int, tier_override: str = None) -> tuple[bool, dict]:
    """Reserva ATÓMICA de 1 slot de análisis. Mismo mecanismo que reserve_chat.

    Devuelve (ok, usage). Con ok=True el slot ya está tomado: si el LLM falla,
    el caller lo devuelve con refund_analysis.
    """
    tier = tier_override if tier_override in LIMITS else get_tier(conn, user_id)
    limit = limites_del_usuario(conn, user_id, tier)["analyses_per_week"]
    ok = _reservar_un_slot(conn, user_id, "analyses_count", limit)
    return ok, get_current_usage(conn, user_id, tier_override=tier_override)


def refund_analysis(conn, user_id: int) -> None:
    """Devuelve el slot de análisis cuando el LLM falló. Misma regla de fila
    que refund_chat: la MÁS RECIENTE con analyses_count > 0, nunca bajo 0."""
    with conn:
        conn.execute(
            """UPDATE ai_usage_daily SET analyses_count = MAX(0, analyses_count - 1)
                WHERE user_id = ?
                  AND date = (SELECT MAX(date) FROM ai_usage_daily
                               WHERE user_id = ? AND analyses_count > 0)""",
            (user_id, user_id),
        )


# ─── El cupo de escuchas (la voz de Rendi) ───────────────────────────────────
# Dos regímenes, a propósito:
#   · Free  → cupo PROPIO: 1 escuche por ventana móvil de 7 días, que NO toca
#             chat_per_week. Su única consulta escrita de la semana sigue
#             entera, y además la puede escuchar.
#   · Pago  → sin cupo propio: escuchar descuenta 1 ficha de chat (reserve_chat),
#             que es la regla general "escuchar cuesta una ficha más".
# Sobre una cuota de 40, "cuesta el doble" es un precio proporcional. Sobre una
# cuota de 1, significa "jamás" — por eso Free necesita su propio contador.


def listen_limit(tier: str):
    """Cuántas escuchas por semana tiene ese tier con cupo PROPIO, o None si no
    usa cupo (paga con fichas de chat). El caller decide con esto a cuál de las
    dos reservas llamar — que sean dos funciones distintas y no un `if` adentro
    evita cobrar dos veces por error."""
    return LIMITS.get(tier, {}).get("listens_per_week")


def reserve_listen(conn, user_id: int, tier_override: str = None) -> tuple[bool, dict]:
    """Reserva ATÓMICA de 1 escuche (mismo patrón que reserve_chat).

    🔴 SÓLO SE LLAMA CUANDO HAY QUE GENERAR AUDIO DE VERDAD — o sea en el cache
    MISS. Volver a escuchar algo ya generado es gratis y NO puede quemar el
    escuche de la semana: si subiera también en el HIT, un Free que toca play
    dos veces se queda sin nada y "re-escuchar es gratis" deja de ser cierto
    justo para el tier al que más le importa.

    Tier sin cupo propio (limit None) → devuelve True sin tocar nada: ése paga
    con reserve_chat y el caller ya lo hizo.

    Devuelve (ok, usage). ok=False → el endpoint responde 429 con upsell.
    """
    tier = tier_override if tier_override in LIMITS else get_tier(conn, user_id)
    limit = listen_limit(tier)
    if limit is None:
        return True, get_current_usage(conn, user_id, tier_override=tier)
    ok = _reservar_un_slot(conn, user_id, "listen_count", limit)
    return ok, get_current_usage(conn, user_id, tier_override=tier)


def refund_listen(conn, user_id: int) -> None:
    """Devuelve el escuche cuando la generación falló y el usuario no escuchó
    nada. Misma lógica que refund_chat: resta de la fila MÁS RECIENTE con
    listen_count > 0, no de "hoy" (una reserva a las 23:59 con error a las 00:01
    restaría de un día sin fila = escuche perdido 7 días)."""
    with conn:
        conn.execute(
            """UPDATE ai_usage_daily SET listen_count = MAX(0, listen_count - 1)
                WHERE user_id = ?
                  AND date = (SELECT MAX(date) FROM ai_usage_daily
                               WHERE user_id = ? AND listen_count > 0)""",
            (user_id, user_id),
        )


def record_chat_cost(conn, user_id: int, cost_usd_cents: int = 0) -> None:
    """Registra SOLO el costo del chat exitoso (el slot ya lo tomó
    reserve_chat — sumar acá de nuevo sería doble descuento)."""
    if not cost_usd_cents:
        return
    today = date.today().isoformat()
    with conn:
        conn.execute(
            """INSERT INTO ai_usage_daily (user_id, date, cost_usd_cents)
               VALUES (?, ?, ?)
               ON CONFLICT(user_id, date) DO UPDATE SET
                 cost_usd_cents = ai_usage_daily.cost_usd_cents + excluded.cost_usd_cents""",
            (user_id, today, cost_usd_cents),
        )


def can_diag_dismiss(conn, user_id: int) -> tuple[bool, dict]:
    """(allowed, usage) para el "No me interesa" del diagnóstico. Ilimitado
    (remaining None) → siempre True."""
    usage = get_current_usage(conn, user_id)
    rem = usage["diag_dismiss_remaining"]
    return (rem is None or rem > 0), usage


def reserve_diag_dismiss(conn, user_id: int) -> tuple[bool, dict]:
    """Reserva ATÓMICA de 1 "No me interesa" del diagnóstico (mismo patrón que
    reserve_chat, sin refund — no hay LLM detrás, la acción es instantánea).

    Tiers con límite None (plus/pro/admin) → siempre permitido, no descuenta.
    Free (cap 2/sem) → conteo + incremento en `_reservar_un_slot`, que es donde
    está explicado por qué una sola sentencia no alcanza en Postgres.

    Devuelve (ok, usage). ok=False → el endpoint responde 429 con upgrade payload.
    """
    tier = get_tier(conn, user_id)
    limit = limites_del_usuario(conn, user_id, tier).get("diag_dismiss_per_week")
    if limit is None:  # ilimitado
        return True, get_current_usage(conn, user_id)
    ok = _reservar_un_slot(conn, user_id, "diag_dismiss_count", limit)
    return ok, get_current_usage(conn, user_id)


# ─── El presupuesto del micrófono ────────────────────────────────────────────
# 🔴 POR QUÉ ESTO EXISTE, porque no es obvio y se decidió al revés primero.
#
# Dictar no gasta consulta: es una forma de ESCRIBIR, y la consulta se cobra
# después, cuando el texto se manda. Eso sigue siendo cierto y está bien.
#
# Pero "no gasta cuota" se había leído como "no necesita ningún techo", y el
# endpoint quedó siendo el único que le habla a un proveedor pago SIN nada que
# lo limite salvo un tope por minuto guardado en la memoria del proceso — que
# se esquiva cambiando de red. El tope de BYTES no ayudaba: OpenAI cobra por
# MINUTO y en 4 MB entran 17 minutos de audio comprimido (ver ai/oido.py).
# Medido sobre esos números: US$126 por hora desde una cuenta gratis.
#
# El techo va en SEGUNDOS DE AUDIO porque es la unidad en la que nos facturan.
# Contar llamadas no sirve: una sola llamada puede traer una hora.
#
# No es una cuota de producto y no se le muestra al usuario: 1800 segundos son
# sesenta preguntas dictadas de treinta segundos en una semana. Quien llega ahí
# no está usando el micrófono, lo está exprimiendo.


def dictado_budget(tier: str):
    """Cuántos segundos de audio por semana tiene ese tier, o None si no tiene
    techo (ningún tier hoy: None sería un agujero, no un premio)."""
    return LIMITS.get(tier, {}).get("dictado_seconds_per_week")


def puede_dictar(conn, user_id: int, tier_override: str = None) -> tuple[bool, dict]:
    """(permitido, usage). Se mira ANTES de llamar al proveedor.

    Es un chequeo y no una reserva a propósito: cuánto dura el audio recién se
    sabe DESPUÉS de transcribirlo, así que no hay nada que reservar. El peor
    caso es que alguien con el presupuesto casi lleno cuele una llamada más —
    acotada por el tope de bytes de su formato, que es justamente para qué
    está ese tope.
    """
    usage = get_current_usage(conn, user_id, tier_override=tier_override)
    quedan = usage.get("dictado_seconds_remaining")
    return (quedan is None or quedan > 0), usage


def record_dictado_seconds(conn, user_id: int, segundos: int) -> None:
    """Suma los segundos que se facturaron. Se llama DESPUÉS de transcribir,
    con la duración que devolvió el proveedor."""
    if segundos <= 0:
        return
    today = date.today().isoformat()
    with conn:
        conn.execute(
            """INSERT INTO ai_usage_daily (user_id, date, dictado_seconds, cost_usd_cents)
               VALUES (?, ?, ?, 0)
               ON CONFLICT(user_id, date) DO UPDATE SET
                 dictado_seconds = ai_usage_daily.dictado_seconds + ?""",
            (user_id, today, int(segundos), int(segundos)),
        )
