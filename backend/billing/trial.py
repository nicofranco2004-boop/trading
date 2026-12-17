"""La prueba gratis — TRIAL_PRO_DAYS de Pro y TRIAL_PLUS_DAYS de Plus, encadenados.

(Hoy 15 + 15 = 30 días. Nació como 7 + 8 = 15, cuando era un extra encima del
plan gratis, y pasó por 10 + 10 = 20; los números viven SÓLO en las constantes
de abajo.)

Por qué encadenado y no "elegí un plan": pedirle a alguien que elija entre Pro
y Plus lo obliga a entender la tabla de precios ANTES de usar el producto, y el
que elige Plus nunca ve Pro (así que nunca lo desea). Encadenado, la pérdida es
gradual y hay DOS momentos de venta: cuando pierde Pro y cuando pierde Plus
—y ahí Plus se siente barato, porque ya sabe lo que es tenerlo.

    días 1 a TRIAL_PRO_DAYS         → pro    (el techo: chat libre, 60 análisis/semana)
    los TRIAL_PLUS_DAYS siguientes  → plus   (pierde lo premium, sigue cómodo)
    después                         → free, o EN PAUSA si nació sin plan gratis
                                      (`users.requires_plan`, desde el 22/09/2026:
                                      no tiene un Free al que volver y el muro le
                                      pide elegir un plan — ver main.cuenta_en_pausa)

Se apoya ENTERO en el modelo de crédito que ya existía para "Regalar Pro":

  · Al activar: users.tier='pro' + credit_active_until = arranque +
    TRIAL_TOTAL_DAYS (TODO el trial de una) + trial_started_at + trial_used_at.
  · Al cumplir TRIAL_PRO_DAYS: el cron diario cambia tier a 'plus'. NO toca
    credit_active_until.
  · Al cumplir TRIAL_TOTAL_DAYS: vence el crédito y get_tier() devuelve 'free'
    solo — el mismo mecanismo que ya corta los regalos, en tiempo real y sin
    depender del cron. Para quien nació sin plan gratis, ese 'free' ES la pausa.

El vencimiento se graba al total DESDE EL ARRANQUE a propósito: si el cron
fallara, el usuario se queda en Pro de más en vez de quedarse sin acceso. El
error cae siempre a favor del usuario, nunca en cortarle el servicio.

La cuota de Pro se mide en ventanas móviles de 7 días. Con 7 días de Pro el
trial consumía exactamente una; con 10 puede tocar dos (lo gastado el día 1 se
libera el día 8), así que el peor caso absoluto es ~2 cuotas semanales de Pro.
"""

from __future__ import annotations
import logging
import os
from datetime import datetime, timedelta
from typing import Optional

# Lo que pregunta «¿importó algo?» no cuenta los dos lotes de un pase entre brokers
# (la regla vive en un solo lugar: `traspaso_a_mano.no_es_un_pase`).
from importing.traspaso_a_mano import no_es_un_pase

log = logging.getLogger("billing.trial")

# ─── Parámetros (cambiarlos NO requiere tocar nada más) ─────────────────────
TRIAL_PRO_DAYS = 15         # días en Pro
TRIAL_PLUS_DAYS = 15        # días en Plus, después de Pro
TRIAL_TOTAL_DAYS = TRIAL_PRO_DAYS + TRIAL_PLUS_DAYS   # 30

# ⚠️ Estos tres números NO se escriben en ningún otro lugar. Antes eran 7+8=15,
# cuando la prueba era un extra opcional encima del plan gratis. Desde el
# 2026-10-15 la prueba ES la puerta de entrada (no hay plan gratis para quien se
# registra), así que pasó a 10+10=20, y en diciembre de 2026 a 15+15=30 (pedido
# de Nico: "un mes de prueba, 15 de Pro y 15 de Plus"). Cualquier cosa que diga
# "20 días", "10 días de Pro" o "una semana de Pro" en un texto, un mail o un
# test está midiendo con una regla vieja: derivar de acá, nunca escribir el número.

# ─── La prueba anterior, para quien ya la tenía corriendo ───────────────────
# El vencimiento de cada prueba queda GRABADO al arrancar (credit_active_until =
# trial_ends_at), así que cambiar las constantes no lo mueve. Pero el paso de
# Pro a Plus se CALCULA desde trial_started_at, y con la constante nueva a quien
# iba por el día 8 de una prueba de 10+10 lo dejaba en Pro hasta el día 15 y le
# quedaban 5 de Plus, con el mail "mañana termina tu Pro" corrido. Por eso cada
# prueba se mide con LAS SUYAS (`etapas_de`): las que arrancaron con 20 días
# terminan como empezaron, 10 + 10.
PRUEBA_ANTERIOR_PRO_DAYS = 10
PRUEBA_ANTERIOR_PLUS_DAYS = 10
PRUEBA_ANTERIOR_TOTAL_DAYS = PRUEBA_ANTERIOR_PRO_DAYS + PRUEBA_ANTERIOR_PLUS_DAYS
# El primer día en que ALGUNA prueba viva puede pasar a Plus: las consultas del
# cron traen a todos desde ahí y después cada uno se mide con lo suyo.
MIN_PRO_DAYS = min(TRIAL_PRO_DAYS, PRUEBA_ANTERIOR_PRO_DAYS)


def _fecha(x):
    if not x:
        return None
    if isinstance(x, datetime):
        return x
    try:
        return datetime.fromisoformat(str(x).replace("Z", ""))
    except (TypeError, ValueError):
        return None


def etapas_de(conn, user_id, started_at=None, ends_at=None) -> tuple:
    """(días de Pro, días de Plus) de LA PRUEBA DE ESTA PERSONA.

    El largo con el que arrancó sale de su renglón 'trial' del ledger
    (days_delta = el total que se le dio al activar). Ese número no lo cambia un
    regalo de días (`extender` escribe 'comp'), así que alargarle la prueba a
    alguien de la versión vieja no la convierte en la nueva. Sin renglón (el
    alta sin tope no voltea si el ledger falla), se mira el largo entre el
    arranque y el vencimiento, con el corte en el medio de las dos pruebas."""
    total = None
    try:
        r = conn.execute(
            """SELECT days_delta FROM credit_ledger
                WHERE user_id=? AND kind='trial'
                ORDER BY created_at DESC, id DESC LIMIT 1""", (user_id,)).fetchone()
        if r and r["days_delta"] is not None:
            total = float(r["days_delta"])
    except Exception as ex:
        log.warning("etapas_de: no se pudo leer el ledger uid=%s: %s", user_id, ex)
    if total is None:
        if started_at is None or ends_at is None:
            try:
                row = conn.execute(
                    "SELECT trial_started_at, trial_ends_at FROM users WHERE id=?",
                    (user_id,)).fetchone()
                if row:
                    started_at = started_at or row["trial_started_at"]
                    ends_at = ends_at or row["trial_ends_at"]
            except Exception:
                pass
        ini, fin = _fecha(started_at), _fecha(ends_at)
        if ini and fin:
            total = (fin - ini).total_seconds() / 86400
            if total < (PRUEBA_ANTERIOR_TOTAL_DAYS + TRIAL_TOTAL_DAYS) / 2:
                return PRUEBA_ANTERIOR_PRO_DAYS, PRUEBA_ANTERIOR_PLUS_DAYS
        return TRIAL_PRO_DAYS, TRIAL_PLUS_DAYS
    if total <= PRUEBA_ANTERIOR_TOTAL_DAYS + 0.01:
        return PRUEBA_ANTERIOR_PRO_DAYS, PRUEBA_ANTERIOR_PLUS_DAYS
    return TRIAL_PRO_DAYS, TRIAL_PLUS_DAYS


def paywall_nuevos() -> bool:
    """¿Los que se registran de ahora en adelante nacen SIN plan gratis?

    True (el default desde el 2026-10-15) = al verificar el mail se les arranca
    la prueba de 20 días sola, y cuando se termina la cuenta queda en pausa
    hasta que elijan un plan. El plan gratis deja de existir para ellos.

    La válvula de escape es `PAYWALL_NUEVOS=0` en Railway: apaga el cambio para
    los registros NUEVOS sin tocar a nadie que ya lo tenga marcado. Se apaga
    en caliente si algo sale mal el día del cambio; no hay que redeployar.

    A los que ya existen NO les toca nada: su marca (`users.requires_plan`) se
    escribe en el registro, y pasarlos a todos es un UPDATE aparte el día que
    Nico decida hacerlo retroactivo.
    """
    return (os.environ.get("PAYWALL_NUEVOS") or "1").strip() not in ("0", "false", "False", "no")


def trials_enabled() -> bool:
    """Interruptor para apagar el trial sin deployar (variable de entorno).
    Default: ENCENDIDO. Con 'false'/'0'/'off' deja de ofrecerse y de activarse
    — los trials YA activos siguen su curso normal (no se le corta a nadie
    lo que ya se le dio)."""
    v = (os.environ.get("TRIALS_ENABLED", "true") or "").strip().lower()
    return v not in ("false", "0", "off", "no")


def monthly_cap() -> int:
    """Tope de activaciones por mes calendario. Al llegar, el botón deja de
    ofrecerse y el usuario ve el paywall normal. Así el gasto máximo mensual
    lo fija el negocio y no la demanda. 0 = sin tope."""
    try:
        return max(0, int(os.environ.get("TRIALS_MONTHLY_CAP", "0") or 0))
    except (TypeError, ValueError):
        return 0


def _activations_this_month(conn) -> int:
    """Cuántos trials se activaron en el mes calendario en curso (UTC).

    ⚠️ El piso se compara por DÍA, no con un timestamp ISO. `created_at` lo
    escribe SQLite con datetime('now') → 'YYYY-MM-DD HH:MM:SS' (con ESPACIO),
    mientras que datetime.utcnow().isoformat() pone una 'T'. La comparación es
    de texto y el espacio (0x20) ordena ANTES que la 'T' (0x54), así que
    '2026-09-01 14:00:00' < '2026-09-01T00:00:00': toda fila del día 1 caía
    debajo del piso y no se contaba NUNCA. Medido: con tope 3 entraron 8 trials
    el día 1 y el mes cerró con 11. Es la misma trampa que ya había arreglado
    13acf975 en el embudo; con substr(...,1,10) no hay forma de que vuelva.
    """
    month_start = datetime.utcnow().strftime("%Y-%m-01")
    # Se cuenta sobre el LEDGER, no sobre users: borrar la cuenta no puede
    # devolver un cupo (audit). El ledger es append-only.
    try:
        row = conn.execute(
            "SELECT COUNT(*) c FROM credit_ledger WHERE kind='trial' "
            "AND substr(replace(created_at,'T',' '),1,10) >= ?",
            (month_start,),
        ).fetchone()
        return int(row["c"] if hasattr(row, "keys") else row[0]) if row else 0
    except Exception as ex:
        # Fail-CLOSED: si no podemos contar, no activamos. El tope existe para
        # acotar el gasto — que se caiga solo justo bajo carga sería lo peor.
        log.warning("no pudimos contar los trials del mes: %s", ex)
        return 10 ** 9


def credit_is_trial(credit_active_until, trial_ends_at) -> bool:
    """¿El crédito de esta fila ES el del trial (y no un regalo o un pago)?

    El trial deja los anchors en NULL A PROPÓSITO: ponerle precio a los 15 días
    gratis los convertía en plata real y "cambiar de plan" los transformaba en
    41 días de Plus (audit). El efecto secundario es que "tier pago + anchor
    NULL" dejó de ser un estado raro y pasó a ser el estado NORMAL de toda la
    población en prueba — y cada camino de billing que asumía "tier pago ⇒ hay
    un plan pago detrás" se empezó a romper.

    La marca que sí distingue al trial es la VENTANA: credit_active_until quedó
    grabada exactamente igual que trial_ends_at. Se compara acá, en un solo
    lugar, para que los tres lectores (campaña de regalos, restore-tier, aviso
    de baja al admin) no lo decidan cada uno con su propio criterio."""
    return bool(credit_active_until and trial_ends_at
                and str(credit_active_until) == str(trial_ends_at))


def extender(conn, user_id: int, dias: int, nota: str) -> Optional[str]:
    """Suma `dias` a la prueba que está corriendo.

    Mueve JUNTOS trial_ends_at y credit_active_until: que sigan iguales es lo
    que marca al crédito como el de la prueba (`credit_is_trial`), y los avisos
    de la prueba se cuentan desde trial_ends_at. Mover sólo uno convertía la
    prueba en un "regalo" a ojos de todo el billing. El paso de Pro a Plus sale
    de trial_started_at y no se toca: los días de más quedan al final, en Plus.

    El renglón de credit_ledger va como 'comp' y no como 'trial': las filas
    'trial' cuentan como pruebas ACTIVADAS para el tope del mes.

    Devuelve el vencimiento nuevo, o None si ya no está en prueba o si la fecha
    cambió desde que se leyó (otro pedido llegó primero: no se suma dos veces).
    """
    row = conn.execute(
        "SELECT tier, credit_active_until, trial_ends_at FROM users WHERE id=?",
        (user_id,)).fetchone()
    if not row or not credit_is_trial(row["credit_active_until"], row["trial_ends_at"]):
        return None
    antes = row["credit_active_until"]
    try:
        fin = datetime.fromisoformat(str(antes).replace("Z", ""))
    except (TypeError, ValueError):
        return None
    if fin <= datetime.utcnow():
        return None
    nuevo = (fin + timedelta(days=dias)).isoformat()
    with conn:
        cur = conn.execute(
            """UPDATE users SET credit_active_until=?, trial_ends_at=?
                WHERE id=? AND credit_active_until=? AND trial_ends_at=?""",
            (nuevo, nuevo, user_id, antes, antes))
        if cur.rowcount == 0:
            return None
        conn.execute(
            """INSERT INTO credit_ledger
                   (user_id, kind, amount_usd, days_delta, from_plan, to_plan,
                    active_until_before, active_until_after, note)
               VALUES (?, 'comp', 0, ?, ?, ?, ?, ?, ?)""",
            (user_id, float(dias), row["tier"], row["tier"], antes, nuevo, nota))
    return nuevo


def stage_by_calendar(started_at, now=None, pro_days=None):
    """Qué etapa le TOCA por calendario: 'pro' la primera semana, 'plus' después.
    None si no hay fecha de arranque legible.

    Es la regla de los TRIAL_PRO_DAYS días, y vive acá para que exista una sola
    vez: si mañana el trial pasa a 5+10, cambiar la constante tiene que alcanzar
    — un panel de admin con su propia copia del 7 seguiría reparando mal.

    `pro_days`: los de ESA prueba (`etapas_de`). Sin él, la constante actual."""
    if not started_at:
        return None
    try:
        ini = datetime.fromisoformat(str(started_at).replace("Z", ""))
    except (TypeError, ValueError):
        return None
    # Por FECHA, no por instante: tiene que dar el mismo resultado que el corte
    # que EJECUTA el cambio (step_down_due_trials, que compara date(...)). Con
    # el corte por instante, el día 7 el cron de la madrugada baja a Plus a toda
    # la cohorte de una, pero esta función seguía diciendo 'pro' hasta la hora
    # exacta en que cada uno había apretado el botón: el panel del dueño decía
    # "12 en la semana de Pro" mientras las 12 personas ya tenían Plus en su
    # app. Reproducido con la cohorte del día 7 hora por hora.
    hoy = (now or datetime.utcnow()).date()
    return "pro" if (hoy - ini.date()).days < (pro_days or TRIAL_PRO_DAYS) else "plus"


def dias_restantes(hasta, ahora=None) -> int:
    """Cuántos días le quedan, redondeando HACIA ARRIBA la fracción de día.

    Una sola definición para toda la prueba. Había dos —la app redondeaba para
    arriba y el mail del día 14 truncaba— así que el mismo día la barra decía
    "te quedan 2 días" y el mail que llegaba esa mañana decía "te queda 1".
    Hacia arriba porque es lo que el usuario entiende: mientras le quede algo de
    hoy, hoy cuenta."""
    if not hasta:
        return 0
    try:
        fin = hasta if isinstance(hasta, datetime) else datetime.fromisoformat(
            str(hasta).replace("Z", ""))
    except (TypeError, ValueError):
        return 0
    d = fin - (ahora or datetime.utcnow())
    if d.total_seconds() <= 0:
        return 0
    return max(1, d.days + (1 if d.seconds or d.microseconds else 0))


def repair_stage(conn, user_id: int):
    """El tier que le corresponde HOY a alguien cuyo crédito vigente es el del
    trial ('pro'|'plus'), o None si su crédito NO es el del trial.

    Existe para reparar users.tier desde el panel de admin. No se saca de
    status()['stage'] a propósito: esa etapa es el tier EFECTIVO (sale de
    quota.get_tier, que lee users.tier) — justo la columna que está rota cuando
    hace falta repararla. Preguntarle a ella devolvería 'free' y no repararía
    nada. El calendario, en cambio, no se desincroniza."""
    try:
        row = conn.execute(
            """SELECT trial_started_at, trial_ends_at, credit_active_until
                 FROM users WHERE id=?""", (user_id,)).fetchone()
    except Exception as ex:
        log.warning("repair_stage falló uid=%s: %s", user_id, ex)
        return None
    if not row:
        return None
    cau = row["credit_active_until"]
    if not credit_is_trial(cau, row["trial_ends_at"]):
        return None
    # Un trial ya vencido no se repara: el usuario es Free y corresponde que lo
    # sea. Restaurarle el tier le devolvería acceso que ya se terminó.
    if str(cau) <= datetime.utcnow().isoformat():
        return None
    pro, _ = etapas_de(conn, user_id, row["trial_started_at"], row["trial_ends_at"])
    return stage_by_calendar(row["trial_started_at"], pro_days=pro)


def _email_of(conn, user_id: int):
    try:
        r = conn.execute("SELECT email FROM users WHERE id=?", (user_id,)).fetchone()
        return r["email"] if r else None
    except Exception:
        return None


def normalizar_email(email) -> str:
    """El email reducido a LA BANDEJA que lo recibe.

    Sin esto, una sola casilla de Gmail saca trials infinitos: 'juan.perez@',
    'juanperez@', 'j.u.a.n.perez@', 'juan.perez+loquesea@' y el mismo usuario en
    'googlemail.com' son la MISMA bandeja y daban cinco claves distintas. El
    +alias se corta en todos los proveedores (es estándar y no cambia el
    destino); los puntos SOLO en Gmail, donde son decorativos — en otros
    dominios 'a.b@x.com' y 'ab@x.com' pueden ser dos personas distintas.

    No pretende frenar a un decidido con dos casillas de verdad: corta el abuso
    trivial, que es el que escala."""
    e = (email or "").strip().lower()
    if "@" not in e:
        return e
    usuario, dominio = e.rsplit("@", 1)
    usuario = usuario.split("+", 1)[0]           # +alias → misma bandeja, siempre
    if dominio in ("gmail.com", "googlemail.com"):
        usuario = usuario.replace(".", "")       # los puntos son decorativos
        dominio = "gmail.com"                    # googlemail es un alias de gmail
    return f"{usuario}@{dominio}"


def _email_key(email) -> str:
    """Clave estable del email para recordar quién ya usó su trial. Se guarda
    HASHEADA: sirve para comparar, no para reconstruir la casilla."""
    import hashlib
    return hashlib.sha256(normalizar_email(email).encode()).hexdigest()


def _email_consumed(conn, email) -> bool:
    """¿Este email ya consumió su trial alguna vez? La marca vive en su propia
    tabla porque borrar la cuenta borra la fila de users — y con ella
    trial_used_at, lo que habilitaba trials infinitos con el mismo mail
    (audit)."""
    if not email:
        return False
    try:
        return conn.execute(
            "SELECT 1 FROM trial_consumed WHERE email_key=? LIMIT 1",
            (_email_key(email),),
        ).fetchone() is not None
    except Exception:
        return False   # la tabla puede no existir en esquemas viejos


def _mark_email_consumed(conn, email) -> None:
    if not email:
        return
    try:
        conn.execute(
            "INSERT OR IGNORE INTO trial_consumed (email_key, consumed_at) VALUES (?, ?)",
            (_email_key(email), datetime.utcnow().isoformat()),
        )
    except Exception as ex:
        log.warning("no pudimos marcar el email como consumido: %s", ex)


def _has_paid_sub(conn, user_id: int) -> bool:
    """Si la consulta falla asumimos QUE SÍ paga (fail-closed): dar por error un
    trial a un suscriptor le pisaría el plan y le quemaría su único trial. Es
    preferible no activarlo y que lo reintente (audit)."""
    try:
        return conn.execute(
            "SELECT 1 FROM subscriptions WHERE user_id=? AND status='authorized' LIMIT 1",
            (user_id,),
        ).fetchone() is not None
    except Exception as ex:
        log.warning("no pudimos verificar la suscripción uid=%s: %s", user_id, ex)
        return True


def eligibility(conn, user_id: int) -> dict:
    """¿Puede activar el trial? Devuelve {can_start, reason, ...} — el mismo
    dict lo usa el endpoint para decidir y el frontend para saber si mostrar
    el botón. `reason` es un código estable; el texto lo pone la UI."""
    row = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    if not row:
        return {"can_start": False, "reason": "unknown_user"}
    keys = row.keys()

    def g(k, default=None):
        return row[k] if k in keys else default

    if g("trial_used_at") or _email_consumed(conn, g("email")):
        return {"can_start": False, "reason": "already_used"}
    # Un admin tiene límites MÁS altos que Pro: activarlo lo degradaría 15 días
    # (get_tier prioriza el override pago sobre is_admin) y le quemaría su
    # único trial (audit).
    if bool(g("is_admin")):
        return {"can_start": False, "reason": "not_applicable"}
    # El plan Asesor es B2B y se otorga aparte; una cuenta administrada por un
    # asesor ya ve Pro por su cuenta.
    tier = (g("tier") or "").strip().lower()
    if tier == "advisor" or g("managed_by") is not None:
        return {"can_start": False, "reason": "not_applicable"}
    if _has_paid_sub(conn, user_id):
        return {"can_start": False, "reason": "already_paying"}
    # Ya tiene un plan pago vigente (regalo, crédito) → el trial no aporta nada
    # y encima le acortaría el vencimiento.
    cau = g("credit_active_until")
    if cau and str(cau) > datetime.utcnow().isoformat():
        return {"can_start": False, "reason": "already_premium"}
    # Corta el abuso trivial de crear cuentas descartables. No frena a un
    # decidido con dos casillas de correo, y no queremos más fricción que esa.
    if "email_verified" in keys and not bool(g("email_verified")):
        return {"can_start": False, "reason": "email_not_verified"}

    # ⚠️ Los dos frenos de abajo son frenos de PROMOCIÓN: existen porque el trial
    # nació como un extra opcional encima del plan gratis, y el peor caso de
    # frenarlo era que alguien siguiera gratis. Para quien nace SIN plan gratis
    # (`requires_plan`) el peor caso es el opuesto: sin prueba no tiene NADA, y
    # la pantalla de "elegí un plan" le aparecería el día que se registra, antes
    # de haber visto un solo número suyo en Rendi. Para ellos la prueba no es una
    # promoción: es la única puerta de entrada, y no se puede cerrar por un tope
    # mensual ni por un interruptor de campaña.
    if bool(g("requires_plan")):
        return {"can_start": True, "reason": None}

    if not trials_enabled():
        return {"can_start": False, "reason": "disabled"}
    cap = monthly_cap()
    if cap and _activations_this_month(conn) >= cap:
        return {"can_start": False, "reason": "monthly_cap_reached"}
    return {"can_start": True, "reason": None}


def _requiere_plan(conn, user_id: int) -> bool:
    """¿Este usuario nació sin plan gratis? (users.requires_plan)

    Tolera que la columna no exista todavía: una base que no corrió la
    migración responde False, o sea "como siempre".
    """
    try:
        row = conn.execute(
            "SELECT requires_plan FROM users WHERE id=?", (user_id,)).fetchone()
        return bool(row and row["requires_plan"])
    except Exception:
        return False


class _TopeDelMes(Exception):
    """Interna: el tope del mes se llenó DENTRO de la transacción del alta, así
    que hay que deshacerla entera."""


def start(conn, user_id: int, del_beta: bool = False) -> dict:
    """Activa el trial. Idempotente por `trial_used_at`: un segundo intento
    devuelve can_start=False/already_used sin tocar nada.

    Escribe en credit_ledger igual que un regalo (kind='trial'), así el "por
    qué" de un tier siempre se puede reconstruir desde el ledger."""
    elig = eligibility(conn, user_id)
    if not elig["can_start"]:
        return {"ok": False, **elig}

    now = datetime.utcnow()
    until = (now + timedelta(days=TRIAL_TOTAL_DAYS)).isoformat()
    now_iso = now.isoformat()
    # El tope del mes se chequea DOS veces: en eligibility() y otra vez adentro
    # de _start_tx, que es el que cuenta de verdad (corre en la transacción, a
    # prueba de dos altas simultáneas). Eximir sólo eligibility dejaba el
    # arreglo a medias: el alta seguía muriendo adentro con _TopeDelMes. Se
    # neutraliza en el ÚNICO lugar donde se decide el cap del alta — acá — y
    # `_start_tx` ya trata cap=0 como "sin tope".
    cap = 0 if _requiere_plan(conn, user_id) else monthly_cap()
    try:
        return _start_tx(conn, user_id, until, now_iso, cap, del_beta=del_beta)
    except _TopeDelMes:
        # El `with conn` de _start_tx ya deshizo el alta al propagarse.
        return {"ok": False, "can_start": False, "reason": "monthly_cap_reached"}


def _start_tx(conn, user_id: int, until: str, now_iso: str, cap: int,
              del_beta: bool = False) -> dict:
    from ai import quota as _q   # el día de la cuota, en UN solo lugar
    with conn:
        # trial_ends_at fija CUÁL crédito es el del trial. Sin esto, "usó el
        # trial alguna vez" quedaba pegado para siempre y el cron le bajaba el
        # Pro a cualquiera que después recibiera un regalo o pagara y cancelara
        # (audit: reproducido con usuarios pagos).
        #
        # Los anchors se limpian EXPLÍCITAMENTE: son los que le ponen precio a
        # un crédito. Si quedaba pegado el anchor de una suscripción vieja,
        # get_credit_state valuaba los 15 días gratis como plata real y
        # "cambiar de plan" los convertía en 41 días de Plus (audit: plata
        # fabricada, reproducido).
        cur = conn.execute(
            """UPDATE users
                  SET tier='pro', credit_active_until=?,
                      -- La prueba arranca con la cuota LIMPIA: si esta semana ya
                      -- gastó su análisis de Free, el primer día de Pro no puede
                      -- salirle 1/60 (el día 1 es el que decide si la prueba se
                      -- usa o se quema).
                      quota_window_from=?,
                      trial_started_at=?, trial_used_at=?, trial_ends_at=?,
                      credit_anchor_plan=NULL, credit_anchor_period=NULL,
                      credit_anchor_amount_usd=NULL, credit_anchor_at=NULL
                WHERE id=? AND trial_used_at IS NULL
                  AND (credit_active_until IS NULL OR credit_active_until <= ?)""",
            (until, _q.dia_de_la_cuota(), now_iso, now_iso, until,
               user_id, now_iso),
        )
        if cur.rowcount == 0:
            return {"ok": False, "can_start": False, "reason": "already_used"}
        _mark_email_consumed(conn, _email_of(conn, user_id))
        _nota = f"Free trial: {TRIAL_PRO_DAYS}d Pro + {TRIAL_PLUS_DAYS}d Plus"
        if cap:
            # EL TURNO, antes de contar. Sin esto el tope NO aguanta en Postgres:
            # cada transacción lee su propia foto y veinte altas simultáneas
            # cuentan cero las veinte. Medido con tope 1 y dos conexiones:
            # entraron las dos. En SQLite no hace nada (ya serializa).
            # Ver `pgsesion.turno_exclusivo`.
            import pgsesion as _ps
            _ps.turno_exclusivo(conn, _ps.TURNO_TOPE_TRIALS_DEL_MES)
            # CON TOPE, el ledger deja de ser solo auditoría: es el que lo hace
            # cumplir. El chequeo de eligibility() es check-then-act —lee el
            # conteo, después escribe— y entre las dos cosas entran todas las
            # activaciones que quieran: medido, con tope 5 y 20 pedidos
            # simultáneos entraron los 20. Acá el conteo y la escritura son UN
            # solo statement, así que el tope se respeta bajo carga (mismo patrón
            # que reserve_chat). Si no entra, se levanta para que el `with conn`
            # DESHAGA el alta: sin eso el usuario quedaría con la prueba puesta y
            # sin fila en el ledger, o sea invisible para el tope del mes que viene.
            led = conn.execute(
                """INSERT INTO credit_ledger
                       (user_id, kind, amount_usd, days_delta,
                        from_plan, from_period, to_plan, to_period,
                        active_until_before, active_until_after, note)
                   SELECT ?, 'trial', 0, ?, NULL, NULL, 'pro', NULL, NULL, ?, ?
                    WHERE (SELECT COUNT(*) FROM credit_ledger
                            WHERE kind='trial'
                              AND substr(replace(created_at,'T',' '),1,10) >= ?) < ?""",
                (user_id, TRIAL_TOTAL_DAYS, until, _nota,
                 datetime.utcnow().strftime("%Y-%m-01"), cap),
            )
            if led.rowcount == 0:
                raise _TopeDelMes()
        else:
            try:
                conn.execute(
                    """INSERT INTO credit_ledger
                           (user_id, kind, amount_usd, days_delta,
                            from_plan, from_period, to_plan, to_period,
                            active_until_before, active_until_after, note)
                       VALUES (?, 'trial', 0, ?, NULL, NULL, 'pro', NULL, NULL, ?, ?)""",
                    (user_id, TRIAL_TOTAL_DAYS, until, _nota),
                )
            except Exception as ex:   # sin tope el ledger es auditoría: no voltea el alta
                log.warning("trial ledger insert falló uid=%s: %s", user_id, ex)
    log.info("trial started uid=%s until=%s", user_id, until)
    # Mail de bienvenida en el momento: el primer día es el que decide si el
    # trial se usa o se quema. No puede esperar al cron de mañana. Sale por el
    # mismo camino que los otros avisos (`_avisar_una_vez`): marca ANTES, en su
    # propia transacción, y el envío va FUERA de toda transacción (httpx tarda
    # hasta 10 s y no puede tener tomado el lock de escritura de SQLite, audit
    # 2026-08-10). Si Resend lo rechaza, la marca se devuelve y lo manda el
    # cron (ver MAIL_BIENVENIDA_REINTENTO_DIAS): antes quedaba marcado y no
    # llegaba nunca.
    try:
        row = conn.execute("SELECT email, name, requires_plan FROM users WHERE id=?",
                           (user_id,)).fetchone()
        if row and row["email"]:
            # `del_beta` sólo agrega una línea al mail ("como te conté, Rendi
            # salió del beta"): sin eso, a quien usa Rendi gratis hace meses le
            # llega "arrancó tu prueba" de la nada. ⚠️ El REINTENTO del cron
            # (abajo, en `send_due_trial_emails`) no sabe de dónde salió la
            # prueba y manda la versión sin esa línea: pasa sólo si Resend
            # rechazó el primer envío, y es una línea de contexto, no un dato.
            _avisar_una_vez(conn, user_id, MAIL_STARTED,
                            _bienvenida(row, del_beta=del_beta))
    except Exception as ex:
        log.warning("mail de bienvenida del trial falló uid=%s: %s", user_id, ex)
    return {"ok": True, **status(conn, user_id)}


def status(conn, user_id: int) -> dict:
    """Estado del trial para la UI. Se calcula EN CADA REQUEST desde las
    fechas — no depende del cron, así que el contador de días que ve el
    usuario siempre es correcto aunque el cron falle."""
    row = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    if not row:
        return {"active": False, "used": False, "can_start": False}
    keys = row.keys()
    started = (row["trial_started_at"] if "trial_started_at" in keys else None)
    used = bool(row["trial_used_at"] if "trial_used_at" in keys else None)
    cau = (row["credit_active_until"] if "credit_active_until" in keys else None)
    out = {"active": False, "used": used, "can_start": False,
           "stage": None, "days_left": None, "days_to_switch": None,
           "ends_at": cau if started else None,
           "pro_days": TRIAL_PRO_DAYS, "plus_days": TRIAL_PLUS_DAYS,
           "total_days": TRIAL_TOTAL_DAYS}
    if not started:
        e = eligibility(conn, user_id)
        out["can_start"] = e["can_start"]
        out["reason"] = e["reason"]
        return out
    now = datetime.utcnow()
    try:
        started_dt = datetime.fromisoformat(str(started).replace("Z", ""))
        until_dt = datetime.fromisoformat(str(cau).replace("Z", "")) if cau else None
    except (TypeError, ValueError):
        return out
    # Los días de ESTA prueba: quien arrancó con la de 10+10 la ve así hasta el final.
    pro_days, plus_days = etapas_de(conn, user_id, started,
                                    row["trial_ends_at"] if "trial_ends_at" in keys else None)
    out.update(pro_days=pro_days, plus_days=plus_days, total_days=pro_days + plus_days)
    # El crédito vigente tiene que ser EL DEL TRIAL, no cualquiera. Este era el
    # cuarto lector de credit_active_until y el único que nunca preguntó de quién
    # era ese crédito — y justo el que alimenta la UI. Como trial_started_at
    # queda para siempre, cualquier crédito POSTERIOR heredaba la etiqueta:
    #   · el que pagó Plus anual veía "Estás probando Rendi Plus, te quedan 365
    #     días" después de poner USD 54;
    #   · el que pagó Pro y canceló veía "En prueba · no cargamos ninguna
    #     tarjeta" al lado de "Reactivar suscripción" — le cobraron y la pantalla
    #     se lo negaba;
    #   · al que le regalaron Pro le repetía "Mañana pasás a Plus" todos los días.
    # _has_paid_sub solo tapaba el caso de una sub 'authorized': 'cancelled' y
    # 'superseded' pasaban derecho.
    es_del_trial = credit_is_trial(cau, row["trial_ends_at"] if "trial_ends_at" in keys else None)
    if until_dt and now < until_dt and es_del_trial and not _has_paid_sub(conn, user_id):
        out["active"] = True
        # La etapa es el tier EFECTIVO, no el que dice el calendario: si el cron
        # todavía no corrió, el usuario sigue teniendo Pro de verdad y la UI no
        # puede anunciarle que ya está en Plus (audit).
        try:
            from ai import quota as _q
            real = _q.get_tier(conn, user_id)
            out["stage"] = real if real in ("pro", "plus") else None
        except Exception:
            out["stage"] = stage_by_calendar(started_dt, now, pro_days)
        # Días completos que faltan para que se termine TODO el trial.
        out["days_left"] = dias_restantes(until_dt, now)
        # Días que faltan para el cambio de Pro a Plus (None si ya pasó). Por
        # DÍA, como el corte que lo ejecuta y el mail "mañana termina tu Pro":
        # contaba "10 días exactos desde la hora del botón", y el día que
        # llegaba ese mail la app decía "2 días más". El corte lo hace la
        # corrida de las 03:30 UTC del día UTC `cambio`, o sea las 00:30 de
        # Argentina de ESE MISMO día: se cuenta contra el día ARGENTINO de hoy
        # — contra el UTC, de 21 a 24 decía "mañana" un día antes.
        if out["stage"] == "pro":
            from fechas import dia_art
            cambio = started_dt.date() + timedelta(days=pro_days)
            out["days_to_switch"] = max(0, (cambio - dia_art(now)).days)
    return out


def step_down_due_trials(conn) -> int:
    """Paso del cron diario: los trials que ya pasaron su semana de Pro bajan
    a Plus. NO toca credit_active_until (el trial sigue venciendo cuando tenía
    que vencer) ni a quien ya se suscribió — al que pagó no se le saca nada.

    Idempotente: solo matchea tier='pro', así que correrlo dos veces no hace
    nada la segunda. Devuelve cuántos bajó."""
    from ai import quota as _q   # el día de la cuota, en UN solo lugar
    # El corte va por DÍA, no por instante — mismo umbral, otra unidad.
    #
    # Con el instante, el corte caía un día tarde: el trial arranca a la hora que
    # el usuario aprieta el botón (digamos 14:00) y el cron corre de madrugada,
    # así que en la corrida del día 8 a las 03:00 todavía no habían pasado los 7
    # días exactos y el step-down esperaba a la del día 9. Resultado: la etapa
    # Pro duraba 8 días calendario y se comía DOS ventanas de cuota —el día 8 la
    # ventana ya había soltado el día 1 y le devolvía los 60 análisis— o sea 120
    # análisis y 80 chats, el doble del modelo de costo con el que se eligió el
    # plazo de 7 días. Por fecha, el corte cae siempre el día 8 y la etapa Pro
    # ocupa exactamente una ventana, que es el diseño.
    #
    # El replace('T',' ') es porque trial_started_at lo escribe Python con 'T' y
    # date() de SQLite necesita el formato con espacio.
    #
    # El corte de la consulta es el MÁS TEMPRANO de las pruebas vivas
    # (MIN_PRO_DAYS); después cada fila se mide con los días de SU prueba.
    hoy_utc = datetime.utcnow().date()
    cutoff = (hoy_utc - timedelta(days=MIN_PRO_DAYS)).isoformat()
    try:
        rows = conn.execute(
            # `name` entra para el saludo del mail del paso a Plus: sin esa
            # columna, `_name(r)` revienta con KeyError y el step-down se cae
            # entero — o sea, nadie pasa a Plus por un mail.
            """SELECT id, email, name, trial_started_at, trial_ends_at FROM users
                WHERE tier='pro'
                  AND trial_started_at IS NOT NULL
                  AND date(replace(trial_started_at,'T',' ')) <= ?
                  AND credit_active_until > ?
                  -- CLAVE: solo si el crédito vigente ES el del trial. Sin esto
                  -- bajaba a Plus a cualquiera que hubiera hecho el trial y
                  -- después tuviera Pro por otra vía (regalo, pago cancelado en
                  -- su período de gracia, cambio de plan) — audit, reproducido.
                  AND trial_ends_at IS NOT NULL
                  AND credit_active_until = trial_ends_at
                  AND NOT EXISTS (SELECT 1 FROM subscriptions s
                                   WHERE s.user_id = users.id AND s.status='authorized')""",
            (cutoff, datetime.utcnow().isoformat()),
        ).fetchall()
    except Exception as ex:
        log.error("step_down_due_trials query falló: %s", ex)
        return 0
    etapas = {}
    for r in rows:
        etapas[r["id"]] = etapas_de(conn, r["id"], r["trial_started_at"], r["trial_ends_at"])
    rows = [r for r in rows
            if _fecha(r["trial_started_at"])
            and (hoy_utc - _fecha(r["trial_started_at"]).date()).days >= etapas[r["id"]][0]]
    if not rows:
        return 0
    n, bajados = 0, []
    with conn:
        for r in rows:
            # quota_window_from va en el MISMO UPDATE (no por note_tier_change):
            # estamos dentro de un `with conn` y abrir otra transacción adentro
            # commitearía la de afuera a la mitad.
            #
            # La cuota del tramo Plus arranca HOY. Sin esto, los 60 análisis que
            # el propio trial le regaló en la semana de Pro se le descontaban del
            # techo de 6 de Plus —la ventana de cuota mide 7 días y la etapa Pro
            # dura 7 días exactos— y entraba a Plus con el badge en 60/6 y un 429
            # invitándolo a pasarse a Pro. Justo al revés de lo que la etapa Plus
            # tiene que provocar: cuanto mejor le había ido en la prueba, peor le
            # iba después.
            conn.execute(
                "UPDATE users SET tier='plus', quota_window_from=? WHERE id=? AND tier='pro'",
                # Fecha LOCAL, el mismo reloj con el que ai_usage_daily guarda
                # el consumo. Con utcnow() el piso quedaba un día adelante en
                # cualquier servidor que no corra en UTC, la ventana daba vacía
                # y el usuario tenía cuota infinita hasta que el reloj lo
                # alcanzaba.
                #
                # Sale de `dia_de_la_cuota()` y no de un `datetime.now()` propio
                # —era el SÉPTIMO sitio que lo calculaba por su cuenta— para que
                # el día que se decida mover la cuota al día argentino alcance
                # cambiar esa función. Con la copia suelta, el síntoma iba a ser
                # que a la prueba gratis se le corre el corte un día respecto de
                # todo lo demás, que es de los que no se encuentran mirando.
                (_q.dia_de_la_cuota(), r["id"]))
            try:
                conn.execute(
                    """INSERT INTO credit_ledger
                           (user_id, kind, amount_usd, days_delta,
                            from_plan, from_period, to_plan, to_period,
                            active_until_before, active_until_after, note)
                       VALUES (?, 'trial_step', 0, 0, 'pro', NULL, 'plus', NULL, NULL, NULL, ?)""",
                    (r["id"], f"Trial: terminó la etapa de Pro, sigue {etapas[r['id']][1]} días en Plus"),
                )
            except Exception:
                pass
            n += 1
            bajados.append(r)
    log.info("trial step-down pro→plus: %d usuarios", n)

    # ⚠️ `emails` se importa acá y no arriba porque en este módulo NO está a
    # nivel de módulo: cada función hace su propio `from billing import emails`.
    # Sin esta línea la lambda de abajo levanta NameError cuando se la llama —
    # adentro de `_avisar_una_vez`, que no lo deja salir— y el mail no se manda
    # sin un solo error visible. Lo cazó el test, no la lectura.
    from billing import emails

    # ⭐ El aviso va DESPUÉS de cerrar la transacción, nunca adentro: mandar un
    # mail es una llamada HTTP de hasta 10 s y adentro de un `with conn` deja la
    # base tomada todo ese rato (con 1.300 usuarios el 1/11, eso es la app
    # trabada). Si el mail falla, el paso a Plus ya está hecho igual — y
    # `_avisar_una_vez` lo reintenta en la corrida siguiente.
    for r in bajados:
        if not r["email"]:
            continue
        _avisar_una_vez(conn, r["id"], MAIL_PLUS_STARTED, lambda r=r:
                        emails.send_trial_plus_started(
                            # ⚠️ Inline y no `_name(r)`: ese helper vive ADENTRO
                            # de `send_due_trial_emails`, no a nivel de módulo.
                            # Usarlo acá daba NameError, y el log lo dijo
                            # ("el envío falló: name '_name' is not defined")
                            # mientras el paso a Plus se hacía igual: el mail se
                            # perdía sin que nada se cayera.
                            to=r["email"],
                            user_name=(r["name"] or r["email"].split("@")[0]),
                            plus_days=etapas[r["id"]][1], pro_days=etapas[r["id"]][0]))
    return n


# ─── Avisos ─────────────────────────────────────────────────────────────────
# Cuatro mails en 15 días, cada uno con un trabajo distinto:
#   día 1  → arrancó (con TRES cosas concretas para hacer hoy)
#   día 7  → mañana termina Pro   ← el que más convierte: avisa ANTES
#   día 14 → quedan 2 días
#   día 16 → terminó (con su propio resumen)
# El del paso a Plus SÍ sale por mail desde el 15/10 (pedido de Nico). Antes iba
# sólo dentro de la app, con este argumento —que sigue siendo cierto y hay que
# tenerlo presente—: se avisó la víspera, y dos mails seguidos por lo mismo hacen
# que dejen de abrirlos justo antes del aviso que convierte. Lo que lo dio vuelta:
# el cartel de la app dice el ESTADO ("estás en Plus, te quedan N días"), no que
# HOY cambió algo, así que quien no lo lee se encuentra el chat restringido sin
# explicación. Por eso el mail nuevo no repite al de la víspera: aquél dice
# "aprovechá hoy", éste dice qué cambió y qué gana el Plus.
#
# La idempotencia es propia (tabla trial_email_log) y NO se apoya en la tabla
# subscriptions como el resto de los avisos: un usuario de trial no tiene fila
# ahí, y por eso el aviso genérico de vencimiento le salía todos los días
# (audit).

MAIL_STARTED = "started"
MAIL_PRO_ENDING = "pro_ending"
MAIL_PLUS_STARTED = "plus_started"   # el día que de verdad pasa a Plus
MAIL_ENDING_SOON = "ending_soon"
MAIL_ENDED = "ended"

# Cuántos días antes del final sale el aviso de "elegí un plan". Eran 2 (escrito
# a mano en el timedelta de la consulta Y en el default del mail, en dos
# archivos distintos). Con la prueba de 20 días pasa a 3: es el mail que más
# convierte y 48 horas es poco margen para decidir un gasto mensual.
MAIL_AVISO_DIAS_ANTES = 3
# Días (desde la activación) durante los cuales el cron reintenta la bienvenida
# que Resend rechazó al activar la prueba (ver `send_due_trial_emails`). Uno: la
# próxima vuelta (hay dos por día: 03:30 completa y 15:00 sólo avisos). El mail
# dice "durante los próximos N días tenés todo Pro"; más tarde, la cuenta ya no da.
MAIL_BIENVENIDA_REINTENTO_DIAS = 1


# Días después del final en que el cron todavía manda "terminó tu prueba".
MAIL_FIN_VENTANA_DIAS = 7


def ventanas_de_aviso(trial_started_at, trial_ends_at, pro_days=None) -> dict:
    """Entre qué momentos le corresponde a esta prueba cada aviso automático
    {kind: (desde, hasta)}. El cron (`send_due_trial_emails`) lo manda en su
    primera corrida a partir de `desde`, si todavía no salió, y lo reintenta
    (si Resend lo rechazó) mientras no llegue `hasta`.

    Son las MISMAS condiciones que las consultas del cron, escritas como fechas
    en vez de como SQL:
      · fin de Pro        → el día (UTC) TRIAL_PRO_DAYS − 1 desde el día en que
                            arrancó, hasta que `step_down_due_trials` lo pasa a
                            Plus (la primera corrida del día TRIAL_PRO_DAYS)
      · quedan pocos días → ahora < trial_ends_at <= ahora + MAIL_AVISO_DIAS_ANTES d
      · terminó           → ahora − MAIL_FIN_VENTANA_DIAS d < trial_ends_at <= ahora
    `pro_days`: los de ESA prueba (`etapas_de`); sin él, TRIAL_PRO_DAYS.
    Existe para que otro mail (el de feedback que manda el admin) pueda ver
    que mañana a esa persona le llega uno de estos y esperar. Si cambia una
    condición del cron hay que cambiarla acá: test_feedback_prueba corre el
    cron de verdad y compara contra esta función."""
    def _f(x):
        if not x:
            return None
        try:
            return datetime.fromisoformat(str(x).replace("Z", ""))
        except (TypeError, ValueError):
            return None
    ini, fin = _f(trial_started_at), _f(trial_ends_at)
    out = {}
    if ini:
        dia = datetime.combine(ini.date(), datetime.min.time())
        pd = pro_days or TRIAL_PRO_DAYS
        out[MAIL_PRO_ENDING] = (dia + timedelta(days=pd - 1),
                                dia + timedelta(days=pd))
    if fin:
        out[MAIL_ENDING_SOON] = (fin - timedelta(days=MAIL_AVISO_DIAS_ANTES), fin)
        out[MAIL_ENDED] = (fin, fin + timedelta(days=MAIL_FIN_VENTANA_DIAS))
    return out


def _already_sent(conn, user_id: int, kind: str) -> bool:
    try:
        return conn.execute(
            "SELECT 1 FROM trial_email_log WHERE user_id=? AND kind=? LIMIT 1",
            (user_id, kind),
        ).fetchone() is not None
    except Exception:
        # Sin poder verificar, NO mandamos: repetir un mail es peor que
        # saltearlo (audit: el aviso genérico salía 4 días seguidos).
        return True


def _mark_sent(conn, user_id: int, kind: str) -> Optional[str]:
    """Marca ANTES de mandar. Devuelve la marca (el `sent_at` que escribió) si
    ganó la carrera, o None. La PK (user_id, kind) hace que dos corridas
    simultáneas del cron no puedan mandar dos veces el mismo mail."""
    marca = datetime.utcnow().isoformat()
    try:
        cur = conn.execute(
            "INSERT OR IGNORE INTO trial_email_log (user_id, kind, sent_at) VALUES (?,?,?)",
            (user_id, kind, marca),
        )
        return marca if cur.rowcount > 0 else None
    except Exception as ex:
        log.warning("no pudimos registrar el mail de trial %s uid=%s: %s", kind, user_id, ex)
        return None


def _bienvenida(row, del_beta: bool = False):
    """El mail de bienvenida de la prueba para esta fila de `users` (con email,
    name y requires_plan). `requiere_plan` como en los otros avisos: sin él, a
    quien nació sin plan gratis le prometía "cuando se termina, tu cuenta vuelve
    a Free sola"."""
    from billing import emails
    return lambda: emails.send_trial_started(
        to=row["email"], user_name=(row["name"] or row["email"].split("@")[0]),
        pro_days=TRIAL_PRO_DAYS, total_days=TRIAL_TOTAL_DAYS,
        # ⭐ `or del_beta`: a la gente del beta la marca `requires_plan` se le
        # escribe DESPUÉS de arrancar la prueba, y a propósito (al revés se come
        # el muro el día 1 si el arranque falla). Pero el mail sale en el medio,
        # así que leyendo sólo la columna le decía «cuando se termina, tu cuenta
        # vuelve a Free sola» a 1.300 personas que van a quedar EN PAUSA: les
        # promete un plan que ya no existe y les saca la urgencia de la única
        # decisión que tienen que tomar. `del_beta` ES la intención de marcarlo.
        requiere_plan=bool(row["requires_plan"]) or del_beta, del_beta=del_beta)


def _avisar_una_vez(conn, user_id: int, kind: str, mandar, tanda=None) -> bool:
    """Manda UN aviso automático de la prueba, a lo sumo una vez por persona.
    Devuelve si salió.

    Se marca en trial_email_log ANTES de mandar (dos corridas del cron a la vez
    no pueden mandarlo las dos) y, si el mail no salió, la marca se devuelve
    para que lo reintente la corrida siguiente (el job corre dos veces por día:
    ver `_start_scheduler`). Antes la marca quedaba siempre:
    `send_*` devuelve False cuando Resend rechaza —no tira excepción—, el loop
    lo contaba como enviado y ese aviso no le llegaba nunca. Cuándo se devuelve,
    cuándo no y cuándo se frena la corrida (Resend caído): `emails.Tanda`."""
    from billing import emails
    tanda = tanda or emails.Tanda()
    if tanda.frenado or _already_sent(conn, user_id, kind):
        return False

    def marcar():
        with conn:
            return _mark_sent(conn, user_id, kind)

    def desmarcar(marca):
        # Sólo la marca que puso ESTA corrida.
        with conn:
            conn.execute(
                "DELETE FROM trial_email_log WHERE user_id=? AND kind=? AND sent_at=?",
                (user_id, kind, marca))

    res = tanda.enviar(marcar, mandar, desmarcar,
                       que=f"aviso de prueba {kind} uid={user_id}")
    return res == emails.ENVIADO


def _trial_stats(conn, user_id: int) -> dict:
    """Lo que hizo DURANTE el trial — para el mail final. Un dato suyo convierte
    mucho más que una lista de features, pero tiene que ser verdad: sin acotar
    por fecha, a un usuario de un año que no tocó nada en los 15 días el mail le
    decía "en estos 15 días: 3.480 operaciones importadas" (audit 2026-08-10).
    Justo al que NO usó el trial, que es el que había que detectar."""
    out = {}
    try:
        ini = conn.execute(
            "SELECT trial_started_at t FROM users WHERE id=?", (user_id,)).fetchone()
        desde = str(ini["t"]) if ini and ini["t"] else None
    except Exception:
        desde = None
    if not desde:
        return out
    dia = desde[:10]
    # Los brokers no tienen fecha de alta confiable → se informa el total, que
    # para "brokers conectados" es lo que el usuario entiende igual.
    #
    # Fuera del loop porque cuenta CUENTAS, no filas: el sub-broker "· USD" que
    # crea el importador solo no es un broker que el usuario haya conectado, y
    # éste es justo el mail que empuja a pagar. Decía "2 brokers" a quien
    # conectó 1. Misma definición que la cuota del plan, a propósito.
    try:
        from ai import plan as _plan
        n_brokers = _plan.count_broker_accounts(conn, user_id)
        if n_brokers:
            out["brokers"] = n_brokers
    except Exception:
        pass
    for key, sql, params in (
        # Cuántas operaciones CARGÓ en la prueba, no cuántas OCURRIERON en esos
        # días. operations.date es la fecha de la operación (cuándo compró), así
        # que a quien importó sus 343 movimientos de los últimos tres años el
        # mail le decía "3 operaciones importadas" — contaba solo las que además
        # habían pasado en los últimos 15 días. Justo el mail que empuja a pagar,
        # y justo el usuario que SÍ usó la prueba. La fecha de CARGA vive en
        # import_batches.created_at; se suma valid_rows de los batches confirmados
        # en la ventana. Lo cargado a mano no entra (no tiene fecha de carga),
        # pero el que carga a mano carga de a una y no es el caso que importa.
        # Sin los dos lotes de un pase entre brokers: mover títulos que ya estaban
        # no es cargar operaciones (decía "5 operaciones importadas" por un pase).
        ("operations",
         "SELECT COALESCE(SUM(valid_rows),0) c FROM import_batches "
         "WHERE user_id=? AND status='confirmed' "
         f"AND {no_es_un_pase()} "
         "AND substr(replace(created_at,'T',' '),1,10) >= ?", (user_id, dia)),
        ("analyses",
         "SELECT COALESCE(SUM(analyses_count),0) c FROM ai_usage_daily "
         "WHERE user_id=? AND date >= ?", (user_id, dia)),
    ):
        try:
            r = conn.execute(sql, params).fetchone()
            if r and r["c"]:
                out[key] = int(r["c"])
        except Exception:
            pass
    return out


def send_due_trial_emails(conn, tanda=None) -> int:
    """Paso del cron: manda los avisos que correspondan hoy. Devuelve cuántos
    mails salieron. Cada uno se marca ANTES de enviarse (`_avisar_una_vez`): si
    Resend lo rechaza, la marca se devuelve y lo reintenta la próxima vuelta
    (hay dos por día; dentro de la ventana de cada aviso); si no se sabe si
    llegó, queda marcado (preferimos perder un aviso antes que repetirlo); con
    Resend caído la `tanda` se frena y lo que falta queda para la próxima
    vuelta. La pausa entre un mail y el siguiente la pone `emails._send`."""
    from billing import emails
    tanda = tanda or emails.Tanda()
    now = datetime.utcnow()
    sent = 0

    def _name(r):
        return (r["name"] or (r["email"] or "").split("@")[0] or "Hola")

    # ── la bienvenida que no salió al activar (Resend la rechazó) ──────────
    # Sale al activar la prueba (`start`); si Resend la rechazó, la marca se
    # devolvió y la manda esta corrida. Sólo dentro de
    # MAIL_BIENVENIDA_REINTENTO_DIAS: "ya tenés Pro, hacé esto hoy" días más
    # tarde no es una bienvenida.
    try:
        rows = conn.execute(
            """SELECT u.id, u.email, u.name, u.requires_plan FROM users u
                WHERE u.trial_started_at IS NOT NULL AND u.trial_started_at > ?
                  AND u.trial_ends_at IS NOT NULL
                  AND u.credit_active_until = u.trial_ends_at
                  AND u.trial_ends_at > ?
                  AND NOT EXISTS (SELECT 1 FROM trial_email_log l
                                   WHERE l.user_id = u.id AND l.kind = ?)""",
            ((now - timedelta(days=MAIL_BIENVENIDA_REINTENTO_DIAS)).isoformat(),
             now.isoformat(), MAIL_STARTED),
        ).fetchall()
    except Exception as ex:
        log.error("trial mails (started) falló: %s", ex)
        rows = []
    for r in rows:
        if r["email"] and _avisar_una_vez(conn, r["id"], MAIL_STARTED, _bienvenida(r), tanda):
            sent += 1

    # ── la víspera del paso a Plus (solo a quien SIGUE en la etapa Pro) ────
    try:
        rows = conn.execute(
            # Por DÍA, como el paso a Plus (`step_down_due_trials`), y sólo a
            # quien SIGUE en Pro. Medía por instante ("arrancó hace 9 días
            # exactos") mientras el paso a Plus mide por fecha: a quien arrancó
            # después de la hora del cron (casi todos: el cron corre a las 00:30
            # de Argentina) el aviso le salía en la corrida que ya lo había
            # pasado a Plus — "mañana terminan tus días de Pro, hoy todavía
            # tenés todo Pro", ya sin Pro. Y desde que un rechazo de Resend se
            # reintenta, podía llegar días después. Ahora sale el día anterior
            # al paso a Plus, en cualquier corrida de ese día; el reintento vale
            # mientras siga en Pro. El job baja a Plus ANTES de mandar avisos,
            # así que el tier lo decide.
            """SELECT id, email, name, trial_started_at, trial_ends_at FROM users
                WHERE tier = 'pro'
                  AND trial_ends_at IS NOT NULL
                  AND credit_active_until = trial_ends_at
                  AND trial_ends_at > ?
                  AND trial_started_at IS NOT NULL
                  AND date(replace(trial_started_at,'T',' ')) <= ?""",
            (now.isoformat(),
             (now.date() - timedelta(days=MIN_PRO_DAYS - 1)).isoformat()),
        ).fetchall()
    except Exception as ex:
        log.error("trial mails (pro_ending) falló: %s", ex)
        rows = []
    for r in rows:
        # La consulta trae desde la víspera MÁS temprana (MIN_PRO_DAYS); acá
        # cada uno se mide con los días de SU prueba.
        pro, plus = etapas_de(conn, r["id"], r["trial_started_at"], r["trial_ends_at"])
        ini = _fecha(r["trial_started_at"])
        if not ini or (now.date() - ini.date()).days < pro - 1:
            continue
        if _avisar_una_vez(conn, r["id"], MAIL_PRO_ENDING, lambda r=r, pro=pro, plus=plus:
                           emails.send_trial_pro_ending(to=r["email"], user_name=_name(r),
                                                        plus_days=plus,
                                                        pro_days=pro),
                           tanda):
            sent += 1

    # ── el aviso de MAIL_AVISO_DIAS_ANTES días antes del final ─────────────
    try:
        rows = conn.execute(
            """SELECT id, email, name, trial_ends_at, requires_plan FROM users
                WHERE trial_ends_at IS NOT NULL
                  AND credit_active_until = trial_ends_at
                  AND trial_ends_at > ? AND trial_ends_at <= ?""",
            (now.isoformat(),
             (now + timedelta(days=MAIL_AVISO_DIAS_ANTES)).isoformat()),
        ).fetchall()
    except Exception as ex:
        log.error("trial mails (ending_soon) falló: %s", ex)
        rows = []
    for r in rows:
        # Mismo helper que la app: si acá truncábamos y allá redondeábamos
        # para arriba, el mismo día el mail decía "te queda 1" y la barra
        # "te quedan 2".
        if _avisar_una_vez(conn, r["id"], MAIL_ENDING_SOON, lambda r=r:
                           emails.send_trial_ending_soon(
                               to=r["email"], user_name=_name(r),
                               days_left=dias_restantes(r["trial_ends_at"], now),
                               requiere_plan=bool(r["requires_plan"])),
                           tanda):
            sent += 1

    # ── terminó (el crédito ya venció; el tier lo bajó el otro paso) ───────
    try:
        rows = conn.execute(
            # El guard de credit_active_until faltaba acá (las otras dos
            # ventanas sí lo tienen): sin él, a quien terminó el trial y después
            # recibió un regalo de Pro le llegaba "tu cuenta volvió a Free"
            # empujándolo a pagar algo que ya tenía (audit 2026-08-10).
            """SELECT id, email, name, requires_plan, trial_started_at, trial_ends_at
                 FROM users
                WHERE trial_ends_at IS NOT NULL AND trial_ends_at <= ?
                  AND trial_ends_at > ?
                  AND (credit_active_until IS NULL
                       OR credit_active_until <= ?
                       OR credit_active_until = trial_ends_at)
                  AND NOT EXISTS (SELECT 1 FROM subscriptions s
                                   WHERE s.user_id = users.id AND s.status='authorized')""",
            (now.isoformat(), (now - timedelta(days=MAIL_FIN_VENTANA_DIAS)).isoformat(),
             now.isoformat()),
        ).fetchall()
    except Exception as ex:
        log.error("trial mails (ended) falló: %s", ex)
        rows = []
    for r in rows:
        if _avisar_una_vez(conn, r["id"], MAIL_ENDED, lambda r=r:
                           emails.send_trial_ended(to=r["email"], user_name=_name(r),
                                                   stats=_trial_stats(conn, r["id"]),
                                                   total_days=sum(etapas_de(
                                                       conn, r["id"], r["trial_started_at"],
                                                       r["trial_ends_at"])),
                                                   requiere_plan=bool(r["requires_plan"])),
                           tanda):
            sent += 1

    if sent:
        log.info("avisos de trial enviados: %d", sent)
    if tanda.frenado:
        log.error("avisos de trial: Resend no confirma los envíos; se frenó la corrida "
                  "y lo que faltaba queda para la próxima (dentro de su ventana)")
    return sent


# ─── Medición ───────────────────────────────────────────────────────────────
# Sin esto no se puede saber si el trial convierte o solo está regalando Pro.
# No hace falta instrumentar eventos nuevos: todo sale de lo que ya se guarda
# (trial_started_at, subscriptions, brokers, operations, ai_usage_daily).
#
# Las dos preguntas que importan, en este orden:
#   1. ¿USARON la app durante el trial? Un trial sin uso no falló al convertir:
#      falló antes, y el problema es el onboarding, no el precio.
#   2. De los que la usaron, ¿cuántos pagaron y cuándo?

# ─── Probar Pro sin dejar el plan que ya se paga ────────────────────────────

PRO_UPSELL_DAYS = 7    # al que ya paga no hay que convencerlo de que la app sirve


def pro_upsell_eligibility(conn, user_id: int) -> dict:
    """¿Puede probar Pro por encima de su plan pago?

    Es para el suscriptor de PLUS: ya demostró que paga y ya usa la app, así
    que es el mejor candidato que hay para Pro — y hasta ahora era justo el
    único al que no se le ofrecía nada. El trial normal lo excluye con razón
    (le pisaría la ventana que compró); esto es otro mecanismo.

    No aplica a: quien ya está en Pro (no hay nada que mostrarle), quien no
    paga (ése tiene el trial normal), admin, asesor y cuentas administradas.
    """
    try:
        row = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    except Exception as ex:
        log.warning("pro_upsell_eligibility falló uid=%s: %s", user_id, ex)
        return {"can_start": False, "reason": "unknown_user"}
    if not row:
        return {"can_start": False, "reason": "unknown_user"}
    k = row.keys()

    def g(c, d=None):
        return row[c] if c in k else d

    if g("pro_trial_used_at"):
        return {"can_start": False, "reason": "already_used"}
    if bool(g("is_admin")):
        return {"can_start": False, "reason": "not_applicable"}
    tier = (g("tier") or "").strip().lower()
    if tier == "advisor" or g("managed_by") is not None:
        return {"can_start": False, "reason": "not_applicable"}
    if not trials_enabled():
        return {"can_start": False, "reason": "disabled"}
    # Ya lo está usando.
    hasta = g("pro_trial_until")
    if hasta and str(hasta) > datetime.utcnow().isoformat():
        return {"can_start": False, "reason": "already_active"}
    # Tiene que estar PAGANDO un plan por debajo de Pro. Se mira el crédito con
    # anchor —el plan pago de verdad— y no users.tier, que durante el trial
    # normal dice 'pro' sin que nadie haya pagado nada.
    if not credit_is_trial(g("credit_active_until"), g("trial_ends_at")):
        anchor = (g("credit_anchor_plan") or "").strip().lower()
        cau = g("credit_active_until")
        vigente = bool(cau and str(cau) > datetime.utcnow().isoformat())
        if vigente and anchor == "plus":
            return {"can_start": True, "reason": None}
        if vigente and anchor == "pro":
            return {"can_start": False, "reason": "already_pro"}
    return {"can_start": False, "reason": "not_paying"}


def start_pro_upsell(conn, user_id: int) -> dict:
    """Le da PRO_UPSELL_DAYS días de Pro SIN tocar su plan pago.

    No se escribe users.tier, ni credit_active_until, ni los anchors: su
    suscripción, su fecha de renovación y su crédito quedan exactamente igual.
    Cuando la fecha pasa, get_tier deja de devolver 'pro' y vuelve a su Plus
    solo — sin cron, sin nada que reparar.

    El UPDATE es condicional sobre pro_trial_used_at IS NULL: dos requests
    simultáneos activan UNA sola vez.
    """
    el = pro_upsell_eligibility(conn, user_id)
    if not el.get("can_start"):
        return {"ok": False, **el}
    ahora = datetime.utcnow()
    hasta = ahora + timedelta(days=PRO_UPSELL_DAYS)
    try:
        with conn:
            cur = conn.execute(
                """UPDATE users SET pro_trial_until=?, pro_trial_used_at=?
                    WHERE id=? AND pro_trial_used_at IS NULL""",
                (hasta.isoformat(), ahora.isoformat(), user_id))
            if not cur.rowcount:
                return {"ok": False, "can_start": False, "reason": "already_used"}
    except Exception as ex:
        log.error("start_pro_upsell falló uid=%s: %s", user_id, ex)
        return {"ok": False, "can_start": False, "reason": "error"}
    # El corte de la ventana de cuota, para que su consumo de Plus no le coma
    # la cuota de Pro que le acabamos de dar.
    try:
        from ai import quota as _q
        _q.note_tier_change(conn, user_id)
    except Exception as ex:
        log.warning("pro upsell: no se pudo marcar el corte de cuota uid=%s: %s", user_id, ex)
    log.info("pro upsell activado uid=%s hasta=%s", user_id, hasta.isoformat())
    return {"ok": True, **pro_upsell_status(conn, user_id)}


def pro_upsell_status(conn, user_id: int) -> dict:
    """Estado para la UI: {active, used, can_start, days_left, ends_at, days}."""
    out = {"active": False, "used": False, "can_start": False,
           "days_left": None, "ends_at": None, "days": PRO_UPSELL_DAYS}
    try:
        row = conn.execute(
            "SELECT pro_trial_until, pro_trial_used_at FROM users WHERE id=?",
            (user_id,)).fetchone()
    except Exception:
        return out
    if not row:
        return out
    out["used"] = bool(row["pro_trial_used_at"])
    hasta = row["pro_trial_until"]
    ahora = datetime.utcnow()
    if hasta:
        try:
            fin = datetime.fromisoformat(str(hasta).replace("Z", ""))
        except (TypeError, ValueError):
            fin = None
        if fin and fin > ahora:
            out["active"] = True
            out["ends_at"] = str(hasta)
            # Por la definición única: la barra de la app y cualquier otro
            # lector tienen que decir el mismo número.
            out["days_left"] = dias_restantes(fin, ahora)
    if not out["active"]:
        out["can_start"] = bool(pro_upsell_eligibility(conn, user_id).get("can_start"))
    return out


def prueba_viva(conn, row, ahora=None):
    """¿Esta persona está PROBANDO ahora mismo? Devuelve cuándo se le termina,
    o None si no.

    Es el corte que usa la app para decidir si le muestra la barra de "estás
    probando Rendi Pro", y son tres preguntas, no una:

      1. ¿el crédito que tiene vigente es el de la prueba? (`credit_is_trial`)
         — el que compró un plan tiene crédito, pero no es el de la prueba;
      2. ¿no se venció todavía?
      3. ¿no pagó? — el que activó la prueba y a los dos días pagó conserva su
         `trial_ends_at` futuro, así que por fecha sigue "en curso" cuando ya
         es un cliente. Contarlo como que está probando mezcla a los que
         todavía no decidieron con los que ya decidieron que sí.

    Vive acá y no adentro de activos() porque el panel de seguimiento tiene que
    hacerse la misma pregunta: con el corte escrito dos veces, alcanza con que
    alguien toque uno para que los dos paneles cuenten poblaciones distintas y
    nada avise.
    """
    ahora = ahora or datetime.utcnow()
    if not credit_is_trial(row["credit_active_until"], row["trial_ends_at"]):
        return None
    try:
        fin = datetime.fromisoformat(str(row["trial_ends_at"]).replace("Z", ""))
    except (TypeError, ValueError):
        return None
    if fin <= ahora:
        return None
    if _has_paid_sub(conn, row["id"]):
        return None
    return fin


def activos(conn, limit: int = 200) -> dict:
    """Quiénes tienen la prueba corriendo AHORA MISMO, con nombre y apellido.

    El embudo ya traía `en_curso`, pero ese número cuenta por `trial_ends_at >
    ahora` y NO pregunta si el crédito sigue siendo el del trial. Alguien que
    activó la prueba y a los dos días PAGÓ conserva su trial_ends_at futuro, así
    que seguía contando como "en curso" cuando ya es un cliente pago: el número
    mezclaba a los que están probando con los que ya decidieron.

    Acá el corte es `credit_is_trial` —el mismo discriminador que usan
    status(), el step-down y restore-tier— más que no haya vencido y que no
    tenga una suscripción paga. Es la misma pregunta que se hace la app para
    decidir si le muestra la barra de "estás probando Rendi Pro".

    La etapa sale del CALENDARIO (stage_by_calendar), no de users.tier: si el
    cron todavía no corrió, el tier dice 'pro' pero por calendario ya le toca
    Plus, y para mirar la población desde afuera importa dónde va cada uno.
    """
    ahora = datetime.utcnow()
    salida = {"total": 0, "en_pro": 0, "en_plus": 0, "usuarios": []}
    try:
        filas = conn.execute(
            """SELECT id, email, name, trial_started_at, trial_ends_at,
                      credit_active_until
                 FROM users
                WHERE trial_started_at IS NOT NULL
                  AND trial_ends_at IS NOT NULL
                ORDER BY trial_ends_at ASC""").fetchall()
    except Exception as ex:
        log.warning("activos: no se pudo leer la tabla: %s", ex)
        return salida

    for r in filas:
        fin = prueba_viva(conn, r, ahora)
        if not fin:
            continue
        etapa = stage_by_calendar(
            r["trial_started_at"], ahora,
            etapas_de(conn, r["id"], r["trial_started_at"], r["trial_ends_at"])[0])
        salida["total"] += 1
        salida["en_plus" if etapa == "plus" else "en_pro"] += 1
        if len(salida["usuarios"]) < max(1, limit):
            salida["usuarios"].append({
                "id": r["id"],
                "email": r["email"],
                "name": r["name"],
                "stage": etapa,
                # Por la definición única (`dias_restantes`), para que la
                # barra de la app, el mail y este panel no digan números
                # distintos sobre la misma persona el mismo día.
                "days_left": dias_restantes(fin, ahora),
                "ends_at": r["trial_ends_at"],
            })
    return salida


def pro_upsell_stats(conn, days: int = 90, limit: int = 200) -> dict:
    """La prueba de Pro sobre un plan pago, medida aparte del free trial.

    Va separada a propósito: son dos preguntas distintas. En el trial la
    conversión es "¿pasó a pagar algo?"; acá el que prueba YA PAGA, así que la
    pregunta es "¿subió de Plus a Pro?". Sumarlas en un solo número borraría
    las dos.

    El upgrade se detecta en el credit_ledger (`to_plan='pro'` después de haber
    activado la prueba), que es donde queda registrado tanto el cambio de plan
    como un pago nuevo de Pro. Igual que en el embudo: se le pregunta al ledger
    y no a `subscriptions`, donde hay fila desde que se genera el link de pago.
    """
    desde = (datetime.utcnow() - timedelta(days=max(1, days))).isoformat()
    ahora = datetime.utcnow()
    # `days` es la VENTANA que se mira hacia atrás; `dias_prueba` es cuánto dura
    # la prueba. Nombrarlas igual es cómo el panel termina diciendo "90 días de
    # Pro" en vez de 7.
    out = {"days": days, "dias_prueba": PRO_UPSELL_DAYS,
           "activaron": 0, "activos": 0, "terminados": 0,
           "subieron_a_pro": 0, "pct_upgrade": None, "usuarios": []}

    def _uno(sql, params=()):
        try:
            r = conn.execute(sql, params).fetchone()
            return int(r["c"]) if r else 0
        except Exception as ex:
            log.warning("pro_upsell_stats falló: %s", ex)
            return 0

    out["activaron"] = _uno(
        "SELECT COUNT(*) c FROM users WHERE pro_trial_used_at >= ?", (desde,))
    out["subieron_a_pro"] = _uno(
        """SELECT COUNT(DISTINCT u.id) c FROM users u
             JOIN credit_ledger l ON l.user_id = u.id AND l.to_plan = 'pro'
            WHERE u.pro_trial_used_at >= ?
              AND l.created_at >= substr(replace(u.pro_trial_used_at,'T',' '),1,19)""",
        (desde,))

    # Quiénes la tienen corriendo AHORA (no depende de la ventana de días: es
    # una foto del presente, igual que `activos` del trial).
    try:
        filas = conn.execute(
            """SELECT id, email, name, pro_trial_until, credit_anchor_plan
                 FROM users
                WHERE pro_trial_until IS NOT NULL
                ORDER BY pro_trial_until ASC""").fetchall()
    except Exception as ex:
        log.warning("pro_upsell_stats: no se pudo leer la tabla: %s", ex)
        filas = []
    for r in filas:
        try:
            fin = datetime.fromisoformat(str(r["pro_trial_until"]).replace("Z", ""))
        except (TypeError, ValueError):
            continue
        if fin <= ahora:
            continue
        out["activos"] += 1
        if len(out["usuarios"]) < max(1, limit):
            out["usuarios"].append({
                "id": r["id"], "email": r["email"], "name": r["name"],
                "plan": (r["credit_anchor_plan"] or "plus"),
                "days_left": dias_restantes(fin, ahora),
                "ends_at": r["pro_trial_until"],
            })
    out["terminados"] = max(0, out["activaron"] - out["activos"])
    # La tasa sobre los que ya TERMINARON: el que sigue probando todavía no
    # tuvo su chance de decidir. Mismo criterio que la del trial.
    if out["terminados"]:
        subieron_cerrados = _uno(
            """SELECT COUNT(DISTINCT u.id) c FROM users u
                 JOIN credit_ledger l ON l.user_id = u.id AND l.to_plan = 'pro'
                WHERE u.pro_trial_used_at >= ? AND u.pro_trial_until <= ?
                  AND l.created_at >= substr(replace(u.pro_trial_used_at,'T',' '),1,19)""",
            (desde, ahora.isoformat()))
        out["pct_upgrade"] = round(subieron_cerrados / out["terminados"] * 100, 1)
    return out


# ⭐ QUÉ ES "CONVERTIR". Una sola definición para todo el admin.
#
# Es ENTRÓ PLATA después de arrancar la prueba, y la fuente es
# `credit_ledger` con kind='payment', que sólo tiene fila cuando se acreditó un
# cobro de verdad. NO se le pregunta a `subscriptions`: ahí hay fila desde que
# se GENERA EL LINK de pago, y el cron la pasa a 'cancelled' a los 7 días — o
# sea que 'cancelled' es el estado final de un CHECKOUT ABANDONADO, no de
# alguien que pagó y se dio de baja. Reproducido: 3 personas que abrieron el
# link y nunca pagaron + 1 que pagó daban "convirtieron 4, conversión 100%"
# cuando la respuesta es 1 y 25%.
#
# Están acá arriba y no adentro de funnel() porque el panel de pruebas cuenta
# la misma conversión: con la definición escrita dos veces, los dos números se
# separan el día que alguien toque uno y nada avisa.
def _pct(n, base):
    """Porcentaje con un decimal, o None si no hay de qué sacarlo. Nunca 0%
    cuando el denominador es cero: "0%" y "todavía no hay nadie" son cosas
    distintas y la pantalla tiene que poder distinguirlas."""
    return round(n / base * 100, 1) if base else None


SQL_JOIN_PAGO = """JOIN credit_ledger l ON l.user_id = u.id AND l.kind='payment'"""
SQL_PAGO_DESPUES_DE_ARRANCAR = (
    """l.created_at >= substr(replace(u.trial_started_at,'T',' '),1,19)""")


def funnel(conn, days: int = 90) -> dict:
    """Embudo del trial de los últimos `days` días."""
    since = (datetime.utcnow() - timedelta(days=max(1, days))).isoformat()
    now = datetime.utcnow().isoformat()

    def _one(sql, params=()):
        try:
            r = conn.execute(sql, params).fetchone()
            return int(r[0] if not hasattr(r, "keys") else r["c"]) if r else 0
        except Exception as ex:
            log.warning("funnel query falló: %s", ex)
            return 0

    activados = _one(
        "SELECT COUNT(*) c FROM users WHERE trial_started_at >= ?", (since,))

    # Importó DESPUÉS de activar: es la señal de que la app tiene datos adentro.
    # Las fechas se normalizan a 'YYYY-MM-DD HH:MM:SS': import_batches guarda al
    # segundo y el trial con microsegundos, así que comparadas crudas TODO lo del
    # mismo día quedaba afuera — y el día 0 es donde más imports hay, porque el
    # trial se ofrece justo al terminar uno (audit 2026-08-10).
    # Sin esto el trial corre sobre una app vacía y no demuestra nada.
    # La ventana es el DÍA del arranque, no el instante. El botón estrella del
    # trial vive en la pantalla de "importación terminada" (es el mejor momento:
    # la cartera acaba de entrar), así que por ese camino el batch se crea
    # SIEMPRE unos minutos ANTES de que exista trial_started_at — y quedaba
    # excluido por definición justo el caso más común. La pregunta que el panel
    # quiere contestar es "¿la prueba corrió sobre una app con datos?", no
    # "¿importó después del click?".
    # Un pase entre brokers no es un import (mueve lo que ya estaba): no cuenta.
    importaron = _one(
        f"""SELECT COUNT(DISTINCT u.id) c FROM users u
            JOIN import_batches b ON b.user_id = u.id
           WHERE u.trial_started_at >= ? AND b.status='confirmed'
             AND {no_es_un_pase('b.')}
             AND substr(b.created_at,1,10)
                 >= substr(replace(u.trial_started_at,'T',' '),1,10)""", (since,))

    # Usó la IA durante el trial (la razón principal para pasarse a un plan pago).
    #
    # Se cuenta desde el día SIGUIENTE al arranque, y se pierde a propósito el
    # uso del día 0: ai_usage_daily agrega POR DÍA y no guarda hora, así que la
    # fila del día del arranque mezcla lo de antes y lo de después de apretar el
    # botón. Y el camino más común es justamente ese —gastar el análisis
    # semanal de Free, chocar con el paywall y activar la prueba ahí mismo—;
    # tanto, que start() resetea la ventana de cuota por ese motivo. Contando
    # el día 0 daba "100% usó la IA" con gente que no la tocó ni una vez ya en
    # la prueba. Preferimos quedarnos cortos: un número que sobra hace creer que
    # el trial funciona cuando no, y esa es la equivocación cara.
    usaron_ia = _one(
        """SELECT COUNT(DISTINCT u.id) c FROM users u
            JOIN ai_usage_daily a ON a.user_id = u.id
           WHERE u.trial_started_at >= ?
             AND a.date > date(u.trial_started_at)
             AND COALESCE(a.analyses_count,0) + COALESCE(a.chat_count,0) > 0""", (since,))

    # ⭐ Convirtió = ENTRÓ PLATA después de arrancar el trial.
    #
    # La fuente es credit_ledger kind='payment', que solo tiene fila cuando
    # grant_payment_credit acreditó un cobro. Antes se le preguntaba a
    # `subscriptions`, y ahí hay fila desde que se GENERA EL LINK de pago:
    # /api/billing/subscribe inserta 'pending' antes de que entre un peso, y el
    # cron diario _cancel_stale_pending pasa esa fila a 'cancelled' a los 7
    # días. O sea que 'cancelled' es el estado final de un CHECKOUT ABANDONADO,
    # no de alguien que pagó y se dio de baja. Reproducido: 3 personas que
    # abrieron el link y nunca pagaron + 1 que pagó de verdad daban
    # "convirtieron 4, conversión 100%" cuando la respuesta es 1 y 25%.
    # Abandonar un checkout es lo más común que hay, así que el error no era de
    # borde: inflaba justo el número con el que se decide escalar el gasto.
    _PAGO, _DESPUES = SQL_JOIN_PAGO, SQL_PAGO_DESPUES_DE_ARRANCAR
    convirtieron = _one(
        f"""SELECT COUNT(DISTINCT u.id) c FROM users u {_PAGO}
            WHERE u.trial_started_at >= ? AND {_DESPUES}""", (since,))

    en_curso = _one(
        """SELECT COUNT(*) c FROM users
            WHERE trial_started_at >= ? AND trial_ends_at > ?""", (since, now))
    terminados = max(0, activados - en_curso)

    # ⭐ EL DENOMINADOR SON LOS QUE YA DECIDIERON, y decidir es dos cosas: que
    # se te haya vencido la prueba sin pagar, o haber pagado.
    #
    # El numerador y el denominador tienen que hablar de la misma gente —eso
    # sigue valiendo, y es lo que evita pasar de 100% (audit 2026-08-10)—, pero
    # antes el corte era sólo "vencida por fecha", y eso dejaba fuera de LOS DOS
    # al que paga el día 8, hasta que le llegara su fecha de fin. El panel llegó
    # a mostrar "2 pagaron · conversión 0%": un número que nadie puede creer, y
    # con el que se deja de creer todo lo demás. Pagar ES la decisión; esperar
    # doce días para contarla no la hace más cierta.
    #
    # La unión no puede contar dos veces al que pagó Y además ya se le venció:
    # por eso el sumando son los que pagaron y TODAVÍA NO vencieron.
    pagaron_sin_vencer = _one(
        f"""SELECT COUNT(DISTINCT u.id) c FROM users u {_PAGO}
            WHERE u.trial_started_at >= ? AND u.trial_ends_at > ?
              AND {_DESPUES}""", (since, now))
    decidieron = terminados + pagaron_sin_vencer

    # ¿En qué momento pagan? Dice si conviene mover el corte de Pro o los avisos.
    #
    # La fecha sale del ledger y no de subscriptions.created_at, que es cuándo
    # se generó el LINK y no cuándo se pagó: el webhook actualiza esa fila a
    # 'authorized' sin tocar created_at, así que alguien que abrió el checkout
    # el día 13 y pagó el 20 —ya terminado el trial— figuraba como "pagó durante
    # los días de Plus". Reproducido.
    etapas = {"durante_pro": 0, "durante_plus": 0, "despues": 0}
    try:
        for r in conn.execute(
            f"""SELECT u.id uid, u.trial_started_at ini, u.trial_ends_at fin,
                       MIN(l.created_at) pago
                 FROM users u {_PAGO}
                WHERE u.trial_started_at >= ? AND {_DESPUES}
                GROUP BY u.id""", (since,)):
            try:
                d = (datetime.fromisoformat(str(r["pago"]).replace("Z", ""))
                     - datetime.fromisoformat(str(r["ini"]).replace("Z", ""))).days
            except (TypeError, ValueError):
                continue
            pro, plus = etapas_de(conn, r["uid"], r["ini"], r["fin"])
            if d < pro:
                etapas["durante_pro"] += 1
            elif d < pro + plus:
                etapas["durante_plus"] += 1
            else:
                etapas["despues"] += 1
    except Exception as ex:
        log.warning("funnel etapas falló: %s", ex)

    return {
        "days": days,
        "activados": activados,
        "en_curso": en_curso,
        "terminados": terminados,
        "importaron": importaron,
        "usaron_ia": usaron_ia,
        "convirtieron": convirtieron,
        # Sobre los ACTIVADOS: cuánto del embudo se pierde en cada paso.
        "pct_importaron": _pct(importaron, activados),
        "pct_usaron_ia": _pct(usaron_ia, activados),
        "pct_convirtieron": _pct(convirtieron, activados),
        # La tasa que de verdad mide el trial: sobre los que YA DECIDIERON —
        # se les venció sin pagar, o pagaron. El que sigue probando y no pagó
        # todavía no tuvo su chance, y meterlo abajo hace que el número
        # parezca peor de lo que es.
        "decidieron": decidieron,
        "pct_conversion": _pct(convirtieron, decidieron),
        "cuando_pagan": etapas,
        # QUIÉNES la tienen corriendo ahora. `en_curso` de arriba cuenta por
        # fecha y se lleva puestos a los que ya pagaron; esto usa el mismo
        # criterio que la app para decidir si sigue siendo una prueba.
        "activos": activos(conn),
        # La prueba de Pro sobre un plan pago: otro mecanismo, otra pregunta.
        # Sin esto, quien la activaba no figuraba en NINGÚN lado del panel — el
        # embudo se alimenta de trial_started_at y el upsell ni lo escribe.
        "pro_upsell": pro_upsell_stats(conn, days),
        "enabled": trials_enabled(),
        "monthly_cap": monthly_cap(),
        "activados_este_mes": _activations_this_month(conn),
    }


# ═══════════════════════════════════════════════════════════════════════════
# SEGUIMIENTO: ¿se nota el progreso de cada prueba?
# ═══════════════════════════════════════════════════════════════════════════
# El embudo de arriba cuenta cabezas: cuántos activaron, cuántos importaron,
# cuántos pagaron. Contesta "¿la prueba funciona?" pero no contesta "¿ESTA
# persona está enganchando?" — que es la única pregunta que se puede mirar
# MIENTRAS la prueba corre, o sea cuando todavía se puede hacer algo.
#
# ⚠️ DE DÓNDE SALE CADA NÚMERO, porque no todo lo que se carga queda fechado:
#
#  · Lo que entra por IMPORTACIÓN sí. `import_batches` guarda cuándo se
#    confirmó el archivo y `import_op_links` ata cada posición y cada operación
#    creada a ese archivo. Es exacto, y —esto es lo que importa— sobrevive a
#    los recálculos: el rebuild borra y rehace las ventas, pero las vuelve a
#    atar al MISMO lote, cuya fecha nadie toca. Si en cambio fechásemos las
#    filas con una columna propia, cualquier backfill administrativo
#    restamparía media base y el panel mostraría un pico de actividad que no
#    pasó nunca.
#  · Lo cargado A MANO no. `positions` y `operations` no tienen columna de
#    "cuándo se creó esta fila", y ponérsela es tocar los 330 lugares que
#    insertan ahí. Así que de lo cargado a mano se muestra el TOTAL, y nunca
#    repartido por día: fechar esas filas sería inventar.
#  · La IA se guarda POR DÍA (`ai_usage_daily` no tiene hora), así que la
#    ventana de 1 día es el día de HOY en UTC, no las últimas 24 horas.
#
# ⏰ LOS TRES RELOJES SON EL MISMO, y está verificado y no supuesto: los lotes y
# los logins se fechan con el DEFAULT de la base (`now() at time zone 'utc'`),
# `ai_usage_daily.date` con `date.today()` del proceso —que en Railway es UTC—
# y esta función con `datetime.utcnow()`. Si alguno pasara a hora argentina,
# su actividad caería hasta 3 horas corrida de bucket y las noches argentinas
# aparecerían en el día siguiente: mirar esto ANTES de explicar un número raro.
#
# Las ventanas son días de calendario en UTC terminando hoy, y se calculan
# sobre el MISMO array de días que dibuja la tira de la pantalla. Una sola
# fuente para las dos vistas: el número de la tabla y el dibujo no pueden
# discrepar.

# Cuántos días mira cada ventana. Cambiar esto cambia la tabla Y la pantalla:
# el frontend las lee de la respuesta, no las tiene escritas.
VENTANAS_PROGRESO = (1, 3, 7, 15)

# Tope de días que devuelve la tira por persona. La prueba dura
# TRIAL_TOTAL_DAYS; el resto es para ver qué hizo DESPUÉS del vencimiento.
_TOPE_TIRA = 45


def _dia_de(valor):
    """'2026-09-10', salga como salga el timestamp guardado.

    Conviven dos formatos: `datetime.utcnow().isoformat()` escribe con 'T' y
    microsegundos, y los DEFAULT de la base escriben con espacio y al segundo.
    Compararlos crudos deja afuera justo lo del mismo día."""
    if not valor:
        return None
    return str(valor).replace("T", " ")[:10]


def _sql_dia(col: str) -> str:
    """La misma normalización, del lado del SQL."""
    return f"substr(replace({col},'T',' '),1,10)"


def _rango_de_dias(desde: str, hasta: str) -> list:
    """Todos los días entre dos fechas, las dos incluidas, terminando en
    `hasta`. Si no entran en el tope, se recortan los MÁS VIEJOS.

    ⚠️ Recortar por el otro lado es un bug caro y silencioso: las ventanas se
    calculan como "los últimos N días de la tira", así que una tira que arranca
    en el día 1 de una prueba de hace dos meses y se corta a los 45 hace que
    «los últimos 3 días» miren el día 43 de esa prueba. El panel diría "cargó
    90 filas hoy" con una importación de hace dos meses, y al revés: una carga
    de ayer no aparecería en ninguna ventana. Reproducido con la ventana de 90
    días del selector.

    Los días SIN actividad tienen que existir igual: el hueco es el dato."""
    try:
        d = datetime.fromisoformat(str(desde)).date()
        fin = datetime.fromisoformat(str(hasta)).date()
    except (TypeError, ValueError):
        return []
    # El piso: como mucho _TOPE_TIRA días hacia atrás desde el final.
    piso = fin - timedelta(days=_TOPE_TIRA - 1)
    if d < piso:
        d = piso
    dias = []
    while d <= fin:
        dias.append(d.isoformat())
        d += timedelta(days=1)
    return dias


def _dia_vacio() -> dict:
    return {"filas": 0, "archivos": 0, "ia": 0, "entradas": 0}


def _sumar_dias(dias: list) -> dict:
    total = _dia_vacio()
    for d in dias:
        for k in total:
            total[k] += int(d.get(k) or 0)
    # Días DISTINTOS en los que entró, que NO es la cantidad de entradas:
    # alguien que abrió la app seis veces un martes y no volvió usó Rendi un
    # día, no seis. Es la "frecuencia" de la tabla ("6/7 días").
    total["dias_entro"] = sum(1 for d in dias if d.get("entradas"))
    # ⭐ Y cuántos días PUDO haber entrado, que no siempre es el largo de la
    # ventana: quien arrancó ayer tiene dos días de vida, no siete. Sin esto la
    # columna decía "2/7" —que se lee como flojo— cuando en realidad entró
    # todos los días que existió.
    total["dias_posibles"] = len(dias)
    return total


def _hubo_algo(dias: list) -> bool:
    return any(d["filas"] or d["archivos"] or d["ia"] or d["entradas"]
               for d in dias)


def _estado_de_uso(dias: list, tiene_datos: bool) -> str:
    """Una palabra que resume la tira, para no tener que leer 20 celdas.

      · `sin_datos` — nunca entró nada. La prueba está corriendo sobre una app
        vacía, así que no está probando nada: es el peor caso y el más barato
        de arreglar, porque el problema es el onboarding y no el precio.
      · `avanzando` — hubo algo en los últimos 3 días.
      · `tibio`     — hubo algo en los últimos 7, pero nada en los últimos 3.
      · `frenado`   — cargó alguna vez y hace más de una semana que no aparece.
    """
    if not tiene_datos:
        return "sin_datos"
    if _hubo_algo(dias[-3:]):
        return "avanzando"
    if _hubo_algo(dias[-7:]):
        return "tibio"
    return "frenado"


def _orden_fecha(dia) -> int:
    """'2026-09-10' → 20260910, para ordenar sin parsear."""
    try:
        return int(str(dia).replace("-", "")[:8])
    except (TypeError, ValueError):
        return 0


def _brokers_de(conn, uid: int) -> int:
    """Cuántas CUENTAS de broker tiene.

    Va por `count_broker_accounts` y no por un COUNT(*) a `brokers`: el
    sub-broker en dólares es una fila más pero NO es una cuenta más, y el panel
    tiene que decir el mismo número que la persona ve en su Cartera.

    Sí, es una consulta por persona en vez de una agrupada para toda la tanda.
    Es a propósito: agruparla obliga a reescribir la condición acá, y esa
    condición tiene UN solo dueño —`count_broker_accounts`— porque ya pasó que
    dos copias contaran distinto y a alguien le comieran un cupo que pagó. Son
    COUNTs indexados sobre un tope de 200 filas en una pantalla de admin."""
    try:
        from ai.plan import count_broker_accounts
        return int(count_broker_accounts(conn, uid) or 0)
    except Exception as ex:
        log.warning("progreso: brokers de uid=%s falló: %s", uid, ex)
        return 0


def sql_posiciones_a_mano(ph: str) -> str:
    """Las posiciones que NO vienen de ningún lote: lo cargado a mano.

    ⚠️ ESTA CONSULTA TUMBÓ /admin EL 2026-09-24 y no por su culpa: filtra por
    `import_op_links.position_id`, y esa columna era la ÚNICA de la tabla sin
    índice —nadie había filtrado por ella antes—, así que SQLite escaneaba la
    tabla de vínculos ENTERA por cada posición mirada. Medido con 40k
    posiciones y 300k vínculos: 1,99 s sin índice contra 0,00 s con él, y en
    producción la página se quedaba colgada en el esqueleto sin un solo error.

    Vive en una función y no adentro de `progreso` para que el test pueda
    pedirle el PLAN a SQLite y ponerse en rojo el día que el índice
    desaparezca: es la única forma de vigilar un scan, porque un scan no falla
    — sólo tarda."""
    return f"""SELECT p.user_id uid, COUNT(*) n FROM positions p
                WHERE p.user_id IN ({ph}) AND COALESCE(p.is_cash,0) = 0
                  AND NOT EXISTS (SELECT 1 FROM import_op_links l
                                   WHERE l.position_id = p.id)
                GROUP BY p.user_id"""


def progreso(conn, days: int = 30, limit: int = 200, detalle: bool = False) -> dict:
    """Persona por persona: cuándo arrancó, cuánto le queda y si avanza.

    `days` cuenta hacia atrás desde hoy: entran las pruebas vivas y las que
    terminaron hace menos de eso. Ver a quién se le venció sin pagar es la
    mitad del valor del panel — es la lista de a quién preguntarle por qué.

    `detalle` agrega el array día por día de cada persona. Va apagado por
    defecto y NO cambia ningún número: la tira se construye igual siempre,
    porque las ventanas, la frecuencia y el estado de uso salen de ella. Lo
    único que decide es si se serializa. Medido: con 200 filas de 45 días son
    1,2 MB de respuesta que la tabla no dibuja — la pantalla quedó con columnas
    y no con tiras. Se prende para mirar una prueba en detalle y en el test que
    compara la ventana contra la suma de la tira."""
    ahora = datetime.utcnow()
    hoy = ahora.date().isoformat()
    # `days or 30` convertía un 0 en 30 sin decir nada: pedir "cero días" y
    # recibir un mes es la clase de sorpresa silenciosa que después se lee como
    # un bug de los datos. None sigue siendo el default; el resto se recorta.
    ventana = max(1, min(int(30 if days is None else days), 365))
    corte = (ahora - timedelta(days=ventana)).date().isoformat()

    salida = {
        "days": ventana,
        "hoy": hoy,
        "ventanas": list(VENTANAS_PROGRESO),
        "total_dias": TRIAL_TOTAL_DAYS,
        "dias_pro": TRIAL_PRO_DAYS,
        "activas": 0,
        "total_en_ventana": 0,
        "truncado": False,
        "personas": [],
    }

    try:
        filas = conn.execute(
            f"""SELECT id, email, name, trial_started_at, trial_ends_at,
                       credit_active_until
                  FROM users
                 WHERE trial_started_at IS NOT NULL
                   AND trial_ends_at IS NOT NULL
                   AND {_sql_dia('trial_ends_at')} >= ?
                 ORDER BY trial_ends_at DESC""", (corte,)).fetchall()
    except Exception as ex:
        log.warning("progreso: no se pudo leer la cohorte: %s", ex)
        return salida

    # ⚠️ Si la tanda no entra entera, el resumen se calcula sobre lo que SÍ
    # entró — así que hay que decirlo. Un total que miente por lo bajo sin
    # avisar es peor que no mostrarlo: se toman decisiones con él.
    salida["total_en_ventana"] = len(filas)
    salida["truncado"] = len(filas) > max(1, limit)
    filas = filas[:max(1, limit)]
    if not filas:
        # ⭐ El resumen VACÍO se manda igual. Si faltara, la pantalla no puede
        # distinguir "no hay ninguna prueba todavía" de "el backend no responde
        # este panel" —que es el mensaje que muestra cuando no viene resumen— y
        # esas dos cosas piden acciones opuestas. Por eso la salida por ERROR de
        # arriba sí se va sin resumen: ahí sí está roto.
        salida["resumen"] = _resumen([], set())
        return salida

    ids = [int(r["id"]) for r in filas]
    ph = ",".join("?" for _ in ids)
    # El día más viejo que hay que traer: el arranque de la prueba más antigua
    # de la tanda, pero nunca más atrás de donde empieza la tira — traer meses
    # de actividad que después se descarta es trabajo de la base para nada.
    tope_tira = (ahora.date() - timedelta(days=_TOPE_TIRA - 1)).isoformat()
    primer_dia = max(tope_tira,
                     min((_dia_de(r["trial_started_at"]) or hoy) for r in filas))

    # ── Actividad por persona y por día ─────────────────────────────────────
    # Un diccionario (uid, día) → contadores. Tres consultas para TODA la
    # tanda, no tres por persona: con 40 personas serían 120 consultas.
    act = {}

    def _celda(uid, dia):
        return act.setdefault((int(uid), dia), _dia_vacio())

    _DIA_LOTE = _sql_dia("COALESCE(b.confirmed_at, b.created_at)")
    try:
        # LEFT JOIN a propósito: un archivo que no creó ninguna fila (una foto
        # de tenencia que sólo confirma lo que ya estaba) es actividad igual —
        # la persona entró e hizo algo. Con JOIN normal desaparecía.
        for r in conn.execute(
            f"""SELECT b.user_id uid, {_DIA_LOTE} d,
                       COUNT(DISTINCT b.id) archivos,
                       COUNT(CASE WHEN l.position_id IS NOT NULL
                                    OR l.operation_id IS NOT NULL
                                  THEN 1 END) filas
                  FROM import_batches b
                  LEFT JOIN import_op_links l ON l.batch_id = b.id
                 WHERE b.user_id IN ({ph})
                   AND b.status = 'confirmed'
                   AND {no_es_un_pase('b.')}
                   AND {_DIA_LOTE} >= ?
                 GROUP BY b.user_id, {_DIA_LOTE}""", (*ids, primer_dia)):
            c = _celda(r["uid"], r["d"])
            c["archivos"] += int(r["archivos"] or 0)
            c["filas"] += int(r["filas"] or 0)
    except Exception as ex:
        log.warning("progreso: importaciones por día falló: %s", ex)

    try:
        for r in conn.execute(
            f"""SELECT user_id AS uid, date AS d,
                       COALESCE(analyses_count,0) + COALESCE(chat_count,0) AS ia
                  FROM ai_usage_daily
                 WHERE user_id IN ({ph}) AND date >= ?""", (*ids, primer_dia)):
            _celda(r["uid"], r["d"])["ia"] += int(r["ia"] or 0)
    except Exception as ex:
        log.warning("progreso: uso de IA por día falló: %s", ex)

    try:
        for r in conn.execute(
            f"""SELECT user_id uid, {_sql_dia('created_at')} d, COUNT(*) n
                  FROM login_history
                 WHERE user_id IN ({ph}) AND {_sql_dia('created_at')} >= ?
                 GROUP BY user_id, {_sql_dia('created_at')}""",
                (*ids, primer_dia)):
            _celda(r["uid"], r["d"])["entradas"] += int(r["n"] or 0)
    except Exception as ex:
        log.warning("progreso: entradas por día falló: %s", ex)

    # ── Lo que hay cargado HOY: es una foto, no una serie ────────────────────
    def _conteo(nombre, sql, params=()) -> dict:
        out = {}
        try:
            for r in conn.execute(sql, params):
                out[int(r["uid"])] = int(r["n"] or 0)
        except Exception as ex:
            log.warning("progreso: conteo de %s falló: %s", nombre, ex)
        return out

    # `is_cash=0`: las filas de efectivo son saldo, no posiciones cargadas.
    posiciones = _conteo("posiciones",
        f"""SELECT user_id uid, COUNT(*) n FROM positions
             WHERE user_id IN ({ph}) AND COALESCE(is_cash,0) = 0
             GROUP BY user_id""", tuple(ids))
    operaciones = _conteo("operaciones",
        f"""SELECT user_id uid, COUNT(*) n FROM operations
             WHERE user_id IN ({ph}) GROUP BY user_id""", tuple(ids))
    # A mano = lo que no vino de ninguna importación. Es justo lo que el resto
    # del panel NO puede fechar; se muestra aparte para que se vea que existe y
    # que un "0 esta semana" con 12 acá no significa que la persona no hizo nada.
    #
    # Van las DOS tablas y no sólo las posiciones: una venta registrada por el
    # chat del Coach también es una carga a mano, y contando sólo `positions`
    # esa persona se leía como que no había hecho nada.
    a_mano = _conteo("posiciones a mano", sql_posiciones_a_mano(ph), tuple(ids))
    for uid_, n in _conteo("operaciones a mano",
        f"""SELECT o.user_id uid, COUNT(*) n FROM operations o
             WHERE o.user_id IN ({ph})
               AND NOT EXISTS (SELECT 1 FROM import_op_links l
                                WHERE l.operation_id = o.id)
             GROUP BY o.user_id""", tuple(ids)).items():
        a_mano[uid_] = a_mano.get(uid_, 0) + n

    def _ultimo(nombre, sql, params=()) -> dict:
        out = {}
        try:
            for r in conn.execute(sql, params):
                out[int(r["uid"])] = _dia_de(r["t"])
        except Exception as ex:
            log.warning("progreso: último %s falló: %s", nombre, ex)
        return out

    # Estos dos miran TODA la historia, no la ventana: "no entra hace 9 días"
    # es exactamente el dato que se busca, y 9 puede caer fuera de la tira.
    ultimo_login = _ultimo("login",
        f"""SELECT user_id uid, MAX(created_at) t FROM login_history
             WHERE user_id IN ({ph}) GROUP BY user_id""", tuple(ids))
    ultimo_import = _ultimo("importación",
        f"""SELECT user_id uid, MAX(COALESCE(confirmed_at, created_at)) t
              FROM import_batches
             WHERE user_id IN ({ph}) AND status='confirmed' AND {no_es_un_pase()}
             GROUP BY user_id""", tuple(ids))

    # Quiénes pusieron plata DESPUÉS de arrancar la prueba. Es la misma
    # definición que usa el embudo (`SQL_JOIN_PAGO`), y de acá salen las dos
    # cosas: la etiqueta "Pagó" de la fila y el numerador de la conversión. Si
    # la etiqueta saliera de `subscriptions` y la tasa del ledger, la tabla
    # podría mostrar 3 "Pagó" con una conversión que cuenta 1 y nadie
    # entendería cuál de los dos miente.
    pagaron = set()
    try:
        for r in conn.execute(
            f"""SELECT DISTINCT u.id uid FROM users u {SQL_JOIN_PAGO}
                 WHERE u.id IN ({ph}) AND {SQL_PAGO_DESPUES_DE_ARRANCAR}""",
                tuple(ids)):
            pagaron.add(int(r["uid"]))
    except Exception as ex:
        log.warning("progreso: quiénes pagaron falló: %s", ex)

    # ── Armar cada persona ──────────────────────────────────────────────────
    for r in filas:
        uid = int(r["id"])
        inicio = _dia_de(r["trial_started_at"]) or hoy
        fin_dia = _dia_de(r["trial_ends_at"])
        # Los días de ESTA prueba (las que arrancaron con 10+10 terminan así).
        pro_de_esta, plus_de_esta = etapas_de(conn, uid, r["trial_started_at"],
                                              r["trial_ends_at"])
        fin = prueba_viva(conn, r, ahora)
        # "Pagó" va primero: entró plata, y ése es el desenlace de la prueba
        # aunque por fecha todavía le queden días.
        estado = "pago" if uid in pagaron else ("activa" if fin else "terminada")
        # ¿Se le venció la fecha? Es el denominador de la conversión y tiene
        # que ser el mismo criterio que usa el embudo: el que sigue probando
        # todavía no tuvo su chance de decidir.
        try:
            vencida = datetime.fromisoformat(
                str(r["trial_ends_at"]).replace("Z", "")) <= ahora
        except (TypeError, ValueError):
            vencida = False

        # La tira va del arranque hasta hoy. Si ya terminó, los días de después
        # también entran: sirven para ver si volvió después del muro.
        dias = [dict(d=d, **_dia_vacio()) for d in _rango_de_dias(inicio, hoy)]
        for d in dias:
            c = act.get((uid, d["d"]))
            if c:
                d.update(c)

        try:
            transcurridos = (datetime.fromisoformat(hoy).date()
                             - datetime.fromisoformat(inicio).date()).days + 1
        except (TypeError, ValueError):
            transcurridos = 1

        # ⭐ "La app tiene datos adentro" pregunta por las tres cosas, no por
        # dos. Preguntando sólo posiciones y operaciones, quien importó un
        # archivo que sólo trajo MOVIMIENTOS DE EFECTIVO (las filas de caja no
        # son posiciones: `is_cash=1`) salía marcado «app vacía» en la misma
        # fila que decía «Cargó 7d +9». Dos celdas de la misma persona
        # diciéndose que no, y la que manda es la peor: «app vacía» es el
        # cartel de "el problema es el onboarding", y esa persona justamente
        # pasó el importador.
        tiene_datos = bool(posiciones.get(uid, 0) or operaciones.get(uid, 0)
                           or ultimo_import.get(uid))
        salida["personas"].append({
            "id": uid,
            "email": r["email"],
            "name": r["name"],
            "estado": estado,
            "vencida": vencida,
            "stage": (stage_by_calendar(r["trial_started_at"], ahora, pro_de_esta)
                      if fin else None),
            "inicio": inicio,
            "termina": fin_dia,
            # "día 7 de 20". Si ya terminó muestra el total, no un número que
            # sigue creciendo para siempre.
            "dia": min(max(1, transcurridos), pro_de_esta + plus_de_esta),
            "total_dias": pro_de_esta + plus_de_esta,
            "days_left": dias_restantes(fin, ahora) if fin else 0,
            "tiene": {
                "brokers": _brokers_de(conn, uid),
                "posiciones": posiciones.get(uid, 0),
                "operaciones": operaciones.get(uid, 0),
                "a_mano": a_mano.get(uid, 0),
            },
            # Los números de abajo se calculan SIEMPRE sobre `dias`; el array
            # se manda sólo si lo piden (ver el docstring).
            "ventanas": {str(n): _sumar_dias(dias[-n:]) for n in VENTANAS_PROGRESO},
            "ultimo_login": ultimo_login.get(uid),
            "ultima_importacion": ultimo_import.get(uid),
            "estado_uso": _estado_de_uso(dias, tiene_datos),
        })
        if detalle:
            salida["personas"][-1]["dias"] = dias

    # Primero los que están probando (y de ésos, al que menos le queda), después
    # los que pagaron, y al final los terminados del más reciente al más viejo.
    # Es el orden en que se actúa: a los vivos todavía se los puede ayudar.
    orden = {"activa": 0, "pago": 1, "terminada": 2}
    salida["personas"].sort(key=lambda p: (
        orden.get(p["estado"], 3),
        p["days_left"] if p["estado"] == "activa" else -_orden_fecha(p["termina"])))
    salida["activas"] = sum(1 for p in salida["personas"] if p["estado"] == "activa")
    salida["resumen"] = _resumen(salida["personas"], pagaron)
    return salida


def _resumen(personas: list, pagaron: set) -> dict:
    """Las tasas de la tanda, cada una derivada de lo que ya decidió la tabla.

    Nada se vuelve a calcular con otro criterio: «app vacía», «frenado» y
    «Pagó» ya están resueltos fila por fila, y el resumen sólo cuenta. Así es
    imposible que la tabla muestre 4 con la app vacía y el resumen diga 3 —
    que es la forma en que un panel pierde la confianza y no vuelve.
    """
    activas = [p for p in personas if p["estado"] == "activa"]
    # "Llegó a cargar datos" es exactamente lo contrario de `sin_datos`, que es
    # lo que la fila ya muestra como «app vacía».
    con_datos = [p for p in personas if p["estado_uso"] != "sin_datos"]
    # ⭐ Abandono = está PROBANDO, ya cargó datos, y hace más de una semana que
    # no da señales. La fila se sigue pintando «Frenado» para cualquiera —es
    # cierto de cualquiera—, pero la TASA mira sólo las pruebas vivas, y el
    # motivo está escrito en la tarjeta: "es la lista de a quién escribirle".
    # Contando también las terminadas, una prueba que se venció hace 25 días
    # sin pagar entraba como abandono; es verdad que no volvió, pero eso ya lo
    # dice la conversión, y acá ensuciaba el único número que sirve para actuar
    # con gente a la que ya no se le puede hacer nada. Medido: 50% de abandono
    # con una sola prueba viva y una vieja.
    base_abandono = [p for p in activas if p["estado_uso"] != "sin_datos"]
    frenados = [p for p in base_abandono if p["estado_uso"] == "frenado"]
    # ⭐ El denominador de la conversión son LOS QUE YA DECIDIERON, y decidir
    # es dos cosas: que se te haya vencido la prueba sin pagar, o haber pagado.
    #
    # Antes era sólo "vencida por fecha", y eso dejaba al que paga el día 8
    # fuera del numerador Y del denominador hasta que le llegara su fecha de
    # fin: la pantalla llegó a decir "2 pagaron · conversión 0%", que es un
    # número que nadie puede creer y hace desconfiar del panel entero. Pagar ES
    # la decisión; esperar doce días para contarla no la hace más cierta.
    #
    # La unión se arma sin contar dos veces: el que pagó y ADEMÁS se le venció
    # entra una sola vez.
    decidieron = [p for p in personas if p["vencida"] or p["id"] in pagaron]
    convirtieron = [p for p in personas if p["id"] in pagaron]
    cerradas = [p for p in personas if p["vencida"]]

    return {
        "total": len(personas),
        "con_datos": len(con_datos),
        "sin_datos": len(personas) - len(con_datos),
        "tasa_uso": _pct(len(con_datos), len(personas)),
        "frenados": len(frenados),
        "base_abandono": len(base_abandono),
        "tasa_abandono": _pct(len(frenados), len(base_abandono)),
        "terminadas": len(cerradas),
        "decidieron": len(decidieron),
        "convirtieron": len(convirtieron),
        "tasa_conversion": _pct(len(convirtieron), len(decidieron)),
        "en_curso": len(activas),
        "en_pro": sum(1 for p in activas if p["stage"] != "plus"),
        "en_plus": sum(1 for p in activas if p["stage"] == "plus"),
        # Los que están por vencer, con el MISMO corte que dispara el mail de
        # aviso: si algún día el mail sale con otra anticipación, el panel se
        # mueve solo y los dos siguen hablando de la misma gente.
        "por_terminar": sum(1 for p in activas
                            if p["days_left"] <= MAIL_AVISO_DIAS_ANTES),
        "dias_aviso": MAIL_AVISO_DIAS_ANTES,
        "pagaron": sum(1 for p in personas if p["estado"] == "pago"),
        # ⭐ El cuarto pedazo de la barra, calculado por RESTA y no por su
        # propia consulta. Así los cuatro tramos —en Pro, en Plus, pagaron y
        # esto— suman el total EXACTO por construcción, y la barra no puede
        # quedar corta. Con una cuenta propia se escapaba un caso raro (alguien
        # cuyo crédito vigente ya no es el de la prueba antes de vencerse) y la
        # barra se dibujaba al 95% sin que nada avisara.
        "terminadas_sin_pagar": (len(personas) - len(activas)
                                 - sum(1 for p in personas if p["estado"] == "pago")),
    }


# ═══════════════════════════════════════════════════════════════════════════
# FIN DEL BETA (1/11/2026): la prueba para los que YA ESTABAN
# ═══════════════════════════════════════════════════════════════════════════
# Hasta hoy la prueba arranca sola al verificar el mail, y nada más. Esto es la
# herramienta de UNA SOLA VEZ para dársela a los ~1.300 que ya estaban cuando
# Rendi sale del beta.
#
# ⭐ EL ORDEN ES EL BUG, Y ES EL ÚNICO QUE IMPORTA. Hay que arrancar la prueba
# ANTES de poner la marca de "tiene que elegir plan". Al revés —marca primero—
# esa persona entra a Rendi y se encuentra el muro EL DÍA 1, sin un solo día de
# prueba. Ya pasó en producción en septiembre con un caso suelto; acá serían
# 1.300 a la vez. Por eso la marca sólo se escribe si la prueba arrancó.
#
# ⭐ LA MARCA DE "YA USÓ SU PRUEBA" SE BORRA (decisión de Nico, 15/10:
# "prueba para todos"). `trial_consumed` existe para que nadie repita la prueba
# BORRÁNDOSE LA CUENTA, no para castigar a los que probaron Rendi durante el
# beta — y el mail del 1/11 les promete 20 días sin asteriscos.
#
# ⭐ A QUIÉN NO SE TOCA. Exactamente a los mismos que el muro exime
# (`main.cuenta_en_pausa`): admin y cuentas administradas por un asesor.
#
# ⭐ AL QUE HOY TIENE PLAN NO SE LE ARRANCA LA PRUEBA, PERO SÍ SE LE PONE LA
# MARCA. El que paga, el asesor, el del plan regalado y el que ya está probando:
# arrancarle una prueba le pisaría el crédito que está usando. Hasta el 2/12 se
# lo salteaba ENTERO, y eso dejó un agujero: el 1/11 la herramienta salteó a
# quien tenía un regalo o un plan vigente, y cuando se le venció volvió al plan
# gratis de antes, que no se termina nunca (en /admin decía "free" y usaba
# Rendi). La marca sola no le cambia nada mientras tenga plan —el muro
# pregunta primero por el plan (`quota.get_tier`)— y recién actúa el día que
# se le termina. A diferencia del que no tiene nada, a este la marca no le pone
# el muro el día 1: el día 1 tiene su plan.
#
# ⭐ SI LA MARCA NO SE PUEDE GRABAR, SE AVISA. `_poner_marca_de_plan_requerido`
# se tragaba el error con un warning en el registro, y la herramienta contaba
# esa cuenta como hecha: el 2/11 a una persona le arrancó la prueba y la marca
# no quedó, así que al terminarse volvió al plan gratis. Ahora va a `fallaron`.
#
# Idempotente: saltea a quien ya tiene `requires_plan`, así que correrla dos
# veces no le reinicia la prueba a nadie.

def fin_del_beta(conn, apply: bool = False, limit: int = 5000) -> dict:
    """Le arranca la prueba y le pone la marca a los usuarios del beta.

    Sin `apply` no escribe NADA y devuelve exactamente lo que haría.
    """
    from ai import quota
    salida = {
        "aplicado": bool(apply),
        "dias_de_prueba": TRIAL_TOTAL_DAYS,
        "les_arranca_la_prueba": 0,
        # Si el tope cortó la lista: hay que volver a correrla mañana.
        "quedan_para_la_proxima_tanda": False,
        "marca_sin_prueba_por_no_verificar": 0,
        # Tienen plan hoy (pagan, regalo, asesor o prueba en curso): marca sí,
        # prueba no. Ver "AL QUE HOY TIENE PLAN" arriba.
        "marca_sin_prueba_por_tener_plan": 0,
        "salteados": {"paga": 0, "no_es_free": 0, "admin": 0,
                      "cliente_de_asesor": 0, "ya_tenia_la_marca": 0},
        "fallaron": [],
    }

    filas = conn.execute(
        """SELECT id, email, email_verified, is_admin, managed_by,
                  COALESCE(requires_plan,0) AS requires_plan
             FROM users
            ORDER BY id""").fetchall()

    # ⭐ EL TOPE CUENTA PRUEBAS ARRANCADAS, NO FILAS MIRADAS, y la diferencia
    # rompía las tandas por completo. Antes era `filas[:limit]`: con tope 300, la
    # primera tanda miraba las filas 1-300 —de las cuales el admin, los 8 que
    # pagan y los asesores se saltean— y arrancaba ~290. La SEGUNDA tanda volvía
    # a mirar las MISMAS filas 1-300, ahora casi todas con la marca puesta, y
    # arrancaba un puñado. O sea: apretando cinco veces, la prueba le llegaba a
    # ~310 personas de 1.300 y nada avisaba — los números del panel darían bien
    # porque cada tanda informaría su propio verdadero cero.
    tope = max(1, limit)

    for r in filas:
        if salida["les_arranca_la_prueba"] >= tope:
            salida["quedan_para_la_proxima_tanda"] = True
            break
        uid = int(r["id"])
        if r["requires_plan"]:
            salida["salteados"]["ya_tenia_la_marca"] += 1
            continue
        if r["is_admin"]:
            salida["salteados"]["admin"] += 1
            continue
        if r["managed_by"] is not None:
            salida["salteados"]["cliente_de_asesor"] += 1
            continue
        # ⭐ "Sólo los free" cubre de una al asesor, al plan regalado y al que ya
        # está probando: a ninguno se le puede pisar el crédito que está usando.
        # Se saltea la PRUEBA, no la marca (ver "AL QUE HOY TIENE PLAN" arriba).
        tiene_plan = None
        if _has_paid_sub(conn, uid):
            tiene_plan = "paga"
        elif quota.get_tier(conn, uid) not in (None, "free"):
            tiene_plan = "no_es_free"
        if tiene_plan:
            salida["salteados"][tiene_plan] += 1
            salida["marca_sin_prueba_por_tener_plan"] += 1
            if apply and not _poner_marca_de_plan_requerido(conn, uid):
                salida["fallaron"].append({"id": uid, "motivo": "no_se_pudo_marcar"})
            continue

        # Sin mail verificado no se le arranca la prueba AHORA: se le quemarían
        # los 20 días sin que entre nunca. Se le pone la marca y `verify_email`
        # se la arranca el día que aparezca — que es el camino que ya existe.
        if not r["email_verified"]:
            salida["marca_sin_prueba_por_no_verificar"] += 1
            if apply:
                _borrar_marca_de_prueba_usada(conn, uid, r["email"])
                if not _poner_marca_de_plan_requerido(conn, uid):
                    salida["fallaron"].append({"id": uid, "motivo": "no_se_pudo_marcar"})
            continue

        if not apply:
            salida["les_arranca_la_prueba"] += 1
            continue

        _borrar_marca_de_prueba_usada(conn, uid, r["email"])
        res = start(conn, uid, del_beta=True)
        if not res.get("ok"):
            # NO se pone la marca: sin prueba, la marca es el muro el día 1.
            salida["fallaron"].append(
                {"id": uid, "motivo": res.get("reason") or "desconocido"})
            continue
        if not _poner_marca_de_plan_requerido(conn, uid):
            # La prueba corre igual (no se deshace), pero sin la marca, al
            # terminarse vuelve al plan gratis de antes. Re-correr la
            # herramienta la marca: ya no es free mientras dura la prueba.
            salida["fallaron"].append({"id": uid, "motivo": "prueba_sin_marca"})
            continue
        salida["les_arranca_la_prueba"] += 1

    salida["nota"] = (
        "Nada se escribió — llamá con ?apply=1 para aplicarlo."
        if not apply else
        "Listo. Cada uno tiene sus %d días desde hoy." % TRIAL_TOTAL_DAYS)
    return salida


def _borrar_marca_de_prueba_usada(conn, user_id: int, email: str) -> None:
    """⚠️ LA MARCA DE "YA USÓ SU PRUEBA" VIVE EN DOS LUGARES, y borrar uno solo
    no alcanza — el guard pregunta por los dos con un `or`:

      · `users.trial_used_at` — por USUARIO. Se borra con la cuenta.
      · `trial_consumed.email_key` — por CASILLA. Sobrevive al borrado de la
        cuenta, que es justamente para lo que existe (que nadie repita la prueba
        borrándose y registrándose de nuevo).

    Encontrado probando: con sólo la segunda borrada, `start()` seguía
    devolviendo `already_used` y esa persona quedaba sin prueba.

    ⚠️ Y la clave se calcula con `_email_key`, que es la MISMA función que
    escribió la fila: normaliza la casilla (el +alias y los puntos de Gmail son
    la misma bandeja) **y además la hashea**. Con `normalizar_email` a secas el
    DELETE no matchea nada y la fila queda viva — comprobado: la prueba seguía
    sin arrancar y el motivo seguía siendo `already_used`.

    ⭐⭐ Y HAY UNA TERCERA MARCA, que es la peor de las tres porque no impide la
    prueba: la deja MUDA. `trial_email_log` tiene clave (user_id, kind), así que
    a quien ya recibió los avisos de su prueba vieja **los cuatro le quedan
    bloqueados** en la nueva: bienvenida, víspera de Pro, "quedan 3 días" y
    cierre. Medido: los 4 en BLOQUEADO. Esa persona pasaría los 20 días entera
    sin un solo mail y se encontraría el muro sin ningún aviso — exactamente lo
    contrario de lo que promete el anuncio del fin del beta. Por eso el registro
    de avisos también se limpia."""
    try:
        with conn:
            conn.execute("DELETE FROM trial_consumed WHERE email_key = ?",
                         (_email_key(email),))
            conn.execute("UPDATE users SET trial_used_at = NULL WHERE id = ?",
                         (user_id,))
            conn.execute("DELETE FROM trial_email_log WHERE user_id = ?",
                         (user_id,))
    except Exception as ex:
        log.warning("fin_del_beta: no se pudo borrar la marca de %s: %s",
                    (email or "")[:40], ex)


def _poner_marca_de_plan_requerido(conn, user_id: int) -> bool:
    """True si la marca quedó grabada. Quien llama TIENE que mirar el
    resultado: tragarse el error dejaba a la cuenta con el plan gratis de antes
    para siempre, y la herramienta la contaba como hecha."""
    try:
        with conn:
            conn.execute("UPDATE users SET requires_plan = 1 WHERE id = ?",
                         (user_id,))
        return True
    except Exception as ex:
        log.warning("fin_del_beta: no se pudo marcar uid=%s: %s", user_id, ex)
        return False
