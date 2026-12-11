"""plan — feature gates + cuotas por tier (Free / Pro / Admin).
═══════════════════════════════════════════════════════════════════════════
Modelo de permisos centralizado. Cada feature paywallable del producto se
declara acá con su gate por tier:

  • Boolean en `can_access` para acceso categórico (Comportamiento full,
    Reportes históricos, Export CSV, AI Hub, etc.).
  • Numérico en `limits` para cuotas cuantitativas (brokers_max,
    behavioral_tags_visible, alerts_max).
  • Cuotas semanales de IA viven en `ai.quota.LIMITS` (no se duplican acá).

Lo que es de TODOS los planes no se declara acá: el diagnóstico completo y
la distribución por activo (decisión de producto del 2026-09-26). Estuvieron
declarados como topes (`insights_diagnostic_visible`,
`insights.distribucion_activo`) sin que ninguna pantalla los aplicara, y un
tope declarado que nadie aplica es una promesa esperando a que alguien la
escriba en un cartel — pasó en los mails y en los carteles de upgrade.

Modo GRANDFATHER:
  Para usuarios Free preexistentes con N brokers > limit_free, los N
  brokers se preservan (no se borran). Sólo NO pueden agregar más hasta
  upgrade. Esto evita romper la experiencia de cuentas anteriores al
  paywall. La función check_broker_quota() implementa esa lógica.

Convención de feature IDs:
  namespace.action (lowercase + dot). Ej: "comportamiento.full",
  "reportes.historicos", "ai.followup".
"""

from __future__ import annotations
from typing import Optional
from ai import quota

Tier = quota.Tier  # 'free' | 'pro' | 'admin'

# Feature IDs canónicos. Si agregás una nueva feature paywallable, suma acá
# y agregá la entrada en PLAN_LIMITS de los 3 tiers. Tests validan que esté.
FEATURE_IDS = {
    "ai.followup",                  # Follow-ups en análisis IA
    "ai.hub",                       # AI Hub (próximamente para todos)
    "comportamiento.full",          # Todas las tags de comportamiento (vs 1 sample en Free)
    "reportes.historicos",          # Meses históricos en Reportes (Free ve teaser último)
    "export.csv",                   # Export CSV de operaciones / posiciones / monthly
    "tax.helper",                   # Ayuda para impuestos (ARCA): próximamente, todavía no construido
    "alerts.pct_move",              # Alertas de % sobre la cartera ("cae/sube X%") — Plus+
    "ai.whatsapp",                 # El bot de WhatsApp (whatsapp.py) — Pro (decisión 26/11/2026)
}

# Límites + accesos por tier.
#   `None` en un límite numérico = sin tope.
#   `False` en can_access = bloqueado.
PLAN_LIMITS = {
    "free": {
        "brokers_max": 1,
        "behavioral_tags_visible": 3,
        "alerts_max": 3,                           # solo precio objetivo (pct_move = Plus+)
        "can_access": {
            "ai.followup": False,
            "ai.hub": False,                       # próximamente
            "comportamiento.full": False,          # parcial (behavioral_tags_visible=3 de 12)
            "reportes.historicos": False,
            "export.csv": False,
            "tax.helper": False,                   # próximamente (no construido)
            "alerts.pct_move": False,              # el desbloqueo de funcionalidad = Plus
            "ai.whatsapp": False,                 # Pro-only
        },
    },
    # Plus — **Rendi entero, sin el analista** (decisión de producto 2026-10-15).
    #
    # Antes era un tier intermedio definido por RECORTES: 6 de 12 detectores, 6
    # puntos de diagnóstico, 25 alertas. Un plan que se define por "la mitad de
    # las cosas" no se puede nombrar ni recordar, y el usuario no sabía qué
    # estaba comprando. Ahora las métricas están COMPLETAS y lo que separa al
    # Plus del Pro son dos cosas que sí se pueden decir en una frase:
    #   1. la IA (2 análisis/sem vs 60, chat guiado vs libre, sin follow-ups);
    #   2. los brokers (3 vs sin tope).
    #
    # Lo que se movió de Pro a Plus: los 12 detectores de comportamiento y las
    # alertas sin tope (el diagnóstico completo es de TODOS los planes, no se
    # mueve: ver arriba). Lo que NO se movió: nada de IA, y
    # el "ilimitado" de brokers, que queda como la palanca del Pro que no
    # depende de que al usuario le guste la IA.
    "plus": {
        "brokers_max": 3,                          # ★ lo único no-IA que separa del Pro
        "behavioral_tags_visible": None,           # los 12 (antes 6)
        "alerts_max": None,                        # sin tope (antes 25)
        "can_access": {
            "ai.followup": False,                  # Pro-only — es IA
            "ai.hub": False,                       # Pro-only — es IA
            "comportamiento.full": True,           # ★ movido de Pro
            "reportes.historicos": True,
            "export.csv": True,
            "tax.helper": False,                   # Pro-only (cuando exista)
            "alerts.pct_move": True,               # ★ el desbloqueo Free→Plus
            "ai.whatsapp": False,                 # Pro-only — es IA
        },
    },
    "pro": {
        "brokers_max": None,
        "behavioral_tags_visible": None,
        "alerts_max": None,                        # sin tope (Pro no tiene límites de cantidad)
        "can_access": {
            "ai.followup": True,
            "ai.hub": False,                       # próximamente (todavía no liberado)
            "comportamiento.full": True,
            "reportes.historicos": True,
            "export.csv": True,
            "tax.helper": False,                   # próximamente (todavía no construido)
            "alerts.pct_move": True,
            "ai.whatsapp": True,                  # ★ el bot de WhatsApp (whatsapp.py)
        },
    },
    # Advisor — Plan Asesor Financiero. Para su PROPIA cuenta el asesor tiene
    # features nivel Pro (paga 4-8× un Pro). El "lente Pro" sobre las cuentas
    # de sus clientes NO sale de acá: lo resuelve /api/plan/features cuando
    # hay contexto de cliente activo (tier_override='pro' sobre esa cuenta).
    "advisor": {
        "brokers_max": None,
        "behavioral_tags_visible": None,
        "alerts_max": None,
        "can_access": {
            "ai.followup": True,
            "ai.hub": False,                       # mismo estado que Pro (no liberado)
            "comportamiento.full": True,
            "reportes.historicos": True,
            "export.csv": True,
            "tax.helper": False,
            "alerts.pct_move": True,
            "ai.whatsapp": False,                 # la cuenta propia del asesor no tiene cartera
        },
    },
    "admin": {
        "brokers_max": None,
        "behavioral_tags_visible": None,
        "alerts_max": None,
        "can_access": {
            "ai.followup": True,
            "ai.hub": True,                        # admin ve todo, incluso flags en desarrollo
            "comportamiento.full": True,
            "reportes.historicos": True,
            "export.csv": True,
            "tax.helper": True,                    # admin ve todo, incluso si Pro no lo tiene aún
            "alerts.pct_move": True,
            "ai.whatsapp": True,
        },
    },
}

# Los planes que se le venden a una persona, del más barato al más caro. El
# orden importa: "¿qué plan te destraba esto?" es el PRIMERO de esta lista que
# lo da (la carta de comportamiento que ve el Plus no se vende como Pro).
PLANES_EN_VENTA = ("plus", "pro")

# Los topes de PLAN_LIMITS que la pantalla usa para decir qué plan destraba
# qué. Lista cerrada a propósito: lo que no está acá no llega al navegador.
_TOPES_PARA_LA_UI = ("brokers_max", "behavioral_tags_visible", "alerts_max")


def can_access(conn, user_id: int, feature_id: str) -> bool:
    """¿El user tiene acceso a esta feature por flag boolean?

    Para gates cuantitativos (brokers_max, etc.) usar check_broker_quota()
    u otras funciones específicas. Devuelve False si el feature_id no está
    declarado (defensivo — feature nueva sin declarar = no accesible)."""
    if feature_id not in FEATURE_IDS:
        # Feature no declarada. Por defecto NEGAMOS acceso (fail-safe).
        return False
    tier = quota.get_tier(conn, user_id)
    limits = PLAN_LIMITS.get(tier, PLAN_LIMITS["free"])
    return bool(limits["can_access"].get(feature_id, False))


def detectores_visibles(conn, user_id: int, tier_override: str | None = None):
    """Cuántos detectores de comportamiento ve la cuenta: None = todos (sin tope),
    N = sólo los primeros N. Es el MISMO número que alimenta la pantalla
    (`behavioral_tags_visible`), para que el recorte del servidor y el del front
    coincidan. Falla cerrado: ante cualquier error devuelve 1 — nunca se regalan
    los detectores pagos por un bug de plan.

    `tier_override` = la LENTE con la que servir cuando un asesor mira la cuenta de
    un cliente (ver `_tier_con_lente` en main.py): sin esto, al asesor —que paga—
    se le recortaban los detectores con el plan del cliente. Lo setea el servidor,
    NUNCA el navegador.

    Lo usan los TRES lugares que exponen el dato (la pantalla y los dos builders
    de IA), para que el criterio viva en un solo lado."""
    try:
        return get_plan_features(conn, user_id, tier_override)["limits"].get("behavioral_tags_visible")
    except Exception:
        return 1


# El conjunto de filas de `brokers` que CUENTA como una cuenta del usuario, en
# SQL y en UN solo lugar: lo usa el conteo de abajo y lo usa el INSERT que hace
# cumplir el tope. Si se separaran, el tope contaría una cosa y el aviso otra.
# Lleva UN parámetro: el user_id.
# Qué fila de `brokers` es una CUENTA (ver `count_broker_accounts`), sin decir
# de qué usuario: así la usan también los conteos de muchos usuarios a la vez
# (`contar_cuentas_de`), con la misma definición.
SQL_BROKER_QUE_CUENTA = """(b.parent_broker_id IS NULL
                   OR NOT EXISTS (SELECT 1 FROM brokers p
                                   WHERE p.id = b.parent_broker_id
                                     AND p.user_id = b.user_id))"""
SQL_BROKERS_QUE_CUENTAN = "b.user_id = ?\n              AND " + SQL_BROKER_QUE_CUENTA


def count_broker_accounts(conn, user_id: int) -> int:
    """Cuántas CUENTAS tiene el user — no cuántas filas hay en `brokers`.

    Un broker argentino que opera en las dos monedas tiene DOS filas: el padre
    y el sub-broker "<Padre> · USD" que crea `_ensure_usd_sibling`. El sibling
    es plumbing: nace sin pasar por la cuota (INSERT directo), el usuario nunca
    lo pidió, y la UI lo presenta como parte de la misma cuenta. Contarlo como
    un broker más le come un cupo que pagó: un Plus (brokers_max=3) con 2
    brokers reales contaba 4 y no podía crear el tercero.

    Cuenta las RAÍCES (parent_broker_id IS NULL) más los HUÉRFANOS (apuntan a
    un padre que ya no existe), que es exactamente el conjunto que la Cartera
    dibuja como tarjetas — `sortBrokersForDisplay` re-emite al huérfano como
    cuenta propia. Si contáramos sólo las raíces, un huérfano se vería en
    pantalla sin ocupar cupo.

    Único lugar donde vive esta definición: los tres call-sites (las dos cuotas
    de acá y el mail de resumen de la prueba) tienen que dar el MISMO número.
    """
    row = conn.execute(
        f"SELECT COUNT(*) AS c FROM brokers b WHERE {SQL_BROKERS_QUE_CUENTAN}",
        (user_id,),
    ).fetchone()
    return int(row["c"] or 0) if row else 0


def contar_cuentas_de(conn, ids) -> dict:
    """{id: cuántas cuentas} para muchos usuarios: `count_broker_accounts` en
    una consulta por cada `quota.TANDA_DE_IDS` usuarios. El que no tiene
    ninguna no aparece."""
    from ai.quota import _en_tandas
    out = {}
    for tanda in _en_tandas(ids):
        marcas = ",".join("?" for _ in tanda)
        for r in conn.execute(
                f"SELECT b.user_id AS u, COUNT(*) AS c FROM brokers b "
                f"WHERE b.user_id IN ({marcas}) AND {SQL_BROKER_QUE_CUENTA} "
                f"GROUP BY b.user_id", tuple(tanda)).fetchall():
            out[int(r["u"])] = int(r["c"] or 0)
    return out


# ─── Los topes del plan: contar acá, insertar en el endpoint ─────────────────
# 🔴 EL TURNO VA ADENTRO DEL CHEQUEO, no en los endpoints. Por qué, y con qué
# número, porque esto dejaba escapar el paywall.
#
# Estos dos topes NO se hacen cumplir dentro de una sentencia: cuentan acá y el
# endpoint inserta unas líneas después. En SQLite eso alcanzaba porque el motor
# deja escribir a UNO POR VEZ en toda la base, así que el que contaba segundo ya
# veía la fila del primero. En Postgres cada transacción cuenta con la foto del
# momento en que arrancó: cinco pedidos simultáneos cuentan lo mismo y entran
# todos.
#
# MEDIDO el 23/10/2026 corriendo el endpoint de verdad, plan Free (tope 1
# broker) y cinco pedidos a la vez:
#
#     Postgres → quedaron 2 brokers en una corrida y 4 en otra
#     SQLite   → quedó 1 y 1
#
# O sea: el que paga por un broker más lo tenía gratis abriendo dos pestañas.
#
# POR QUÉ ACÁ Y NO EN EL ENDPOINT: el candado se suelta solo al cerrar la
# transacción, y el endpoint inserta y hace commit DENTRO de esa misma
# transacción, así que pedirlo acá cubre hasta el INSERT. Y cubre a cualquiera
# que llame al chequeo mañana, que es el modo en que este repo genera deuda:
# el arreglo correcto puesto en 1 de N lugares.
#
# NOTA DE ORDEN, para que esto no agregue un bloqueo mutuo como pasó con la
# caja: este turno se pide SIEMPRE al principio del endpoint (es lo primero que
# hace), y ningún camino pide otro turno antes. Si alguien agrega un endpoint
# que mueve plata y después crea un broker, tiene que pedir este turno primero.


def condicion_de_tope(cap: str, user_id: int, limit) -> tuple[str, tuple]:
    """El `WHERE` que hace cumplir un tope del plan, para colgar de un
    `INSERT … SELECT … WHERE <esto>`. Devuelve (sql, params).

    🔴 POR QUÉ LA REGLA VIVE EN EL INSERT Y NO EN EL CHEQUEO DE ARRIBA, y es un
    bug de producción que estaba abierto HOY, con SQLite, antes de cualquier
    migración.

    El chequeo cuenta con un SELECT y el endpoint inserta unas líneas después.
    Se creía que SQLite tapaba esa ventana porque deja escribir a uno por vez.
    NO LA TAPA: el SELECT del conteo es una LECTURA, y una lectura en SQLite no
    toma el candado de escritura. Cinco pedidos simultáneos leen los cinco el
    mismo cero y después insertan los cinco.

    MEDIDO el 23/10/2026, plan Free (tope 1 broker) y cinco pedidos a la vez,
    corriendo el endpoint de verdad:

        SQLite (lo que corre en producción hoy) → quedaron 3, 3 y 2 brokers
        Postgres                                → quedaron 2 y 4

    O sea: la pared del plan se esquiva abriendo dos pestañas, y se esquivaba
    desde antes de que Postgres entrara en escena. (La auditoría del 23/10 midió
    SQLite en 1 y 1 y concluyó que allá aguantaba; repetido tres veces da 3, 3 y
    2. Ese número era el que estaba mal.)

    CON LA REGLA EN EL INSERT se arregla en los dos motores por motivos
    distintos, y los dos hacen falta:
      · En SQLite el conteo pasa a estar DENTRO de la sentencia que escribe, que
        es la que sí toma el candado. Es el mismo patrón que ya usaban los otros
        topes del repo.
      · En Postgres eso no alcanza —la subconsulta se evalúa con la foto del
        arranque de la sentencia, ver `pgsesion.turno_exclusivo`— y por eso
        además se pide el turno en el chequeo de más arriba, que se suelta al
        cerrar la transacción y por lo tanto cubre hasta este INSERT.

    `limit` None significa SIN TOPE (Plus, Pro, asesor y admin en alertas; Pro,
    asesor y admin en brokers), y entonces la condición no filtra nada.

    🔴 EL «SIN TOPE» SE DECIDE EN PYTHON Y NO EN SQL, y esto costó un bug que
    habría volteado a TODOS los que pagan. La primera versión preguntaba en SQL
    `(? IS NULL OR …)` pasándole `limit`. En SQLite andaba perfecto. En Postgres
    revienta:

        IndeterminateDatatype: could not determine data type of parameter $1

    porque psycopg manda `None` sin decir de qué tipo es, y en `$1 IS NULL`
    Postgres no tiene de dónde inferirlo: no hay comparación ni columna que se lo
    diga. Con un entero manda un tipo concreto, y por eso el plan Free —el único
    con tope numérico en los dos casos— era el único que seguía funcionando.
    Medido: `limit=1` da TRUE, `limit=0` da FALSE, `limit=None` revienta y el
    endpoint tira la excepción.

    Un `::bigint` lo arreglaría en Postgres y rompería SQLite. La forma correcta
    es no preguntarle a la base algo que Python ya sabe.

    ⚠️ Y es la clase de bug que la suite de SQLite NO puede encontrar: allá
    `NULL IS NULL` no necesita que nadie infiera nada y pasa en verde. El test
    que lo vigila (`tests/test_tope_sin_tope.py`) está escrito para dar verde en
    SQLite y rojo en Postgres, que es la única forma que sirve acá.
    """
    if limit is None:
        return ("1=1", ())          # sin tope: no filtra nada, y sin parámetros
    if cap == "brokers":
        return (f"(SELECT COUNT(*) FROM brokers b "
                f"WHERE {SQL_BROKERS_QUE_CUENTAN}) < ?",
                (user_id, limit))
    if cap == "alerts":
        return ("(SELECT COUNT(*) FROM alerts WHERE user_id = ?) < ?",
                (user_id, limit))
    raise ValueError(f"tope del plan desconocido: {cap!r}")


def _turno_del_tope(conn, user_id: int) -> None:
    """Pide el turno del usuario para un tope del plan que se cuenta acá y se
    inserta afuera. En SQLite no hace nada. Ver el comentario de arriba."""
    import pgsesion as _ps
    _ps.turno_exclusivo(conn, _ps.TURNO_TOPE_DEL_PLAN_POR_USUARIO, int(user_id))


def check_broker_quota(conn, user_id: int) -> tuple[bool, dict]:
    """¿Puede el user crear un broker nuevo? Grandfather-aware.

    Si tier=free y current_count >= brokers_max=1, devuelve False.
    Si tier=free y current_count > brokers_max (grandfather), también
    devuelve False — los brokers existentes se mantienen pero no puede
    crear más.

    Para tiers sin límite (Pro/Admin), siempre True.

    Devuelve (allowed, info) donde info incluye tier, current_count, limit,
    can_create — útil para el 403 payload."""
    _turno_del_tope(conn, user_id)
    tier = quota.get_tier(conn, user_id)
    limits = PLAN_LIMITS.get(tier, PLAN_LIMITS["free"])
    limit = limits["brokers_max"]

    current = count_broker_accounts(conn, user_id)

    if limit is None:
        return True, {
            "tier": tier,
            "current_count": current,
            "limit": None,
            "can_create": True,
            "grandfather": False,
        }

    can_create = current < limit
    return can_create, {
        "tier": tier,
        "current_count": current,
        "limit": limit,
        "can_create": can_create,
        # Grandfather: ya tiene MÁS que el límite — preexistente al paywall
        "grandfather": current > limit,
    }


def _count_alerts(conn, user_id: int) -> int:
    """COUNT de alertas del user. Si la tabla `alerts` no existe todavía
    (DB parcial de un test, o schema viejo pre-migración) → 0 (fail-open).

    Los recordatorios de una tesis (`kind='recordatorio'`, tesis.py) no cuentan:
    son una nota tuya con fecha, no un aviso del mercado. Contarlos dejaba a un
    Free sin alertas de precio por haber pedido que le recuerden revisar algo."""
    try:
        row = conn.execute(
            "SELECT COUNT(*) AS c FROM alerts WHERE user_id = ? AND kind != 'recordatorio'",
            (user_id,)
        ).fetchone()
        return int(row["c"] or 0) if row else 0
    except Exception:
        return 0


def check_alert_quota(conn, user_id: int) -> tuple[bool, dict]:
    """¿Puede el user crear una alerta nueva? Mismo patrón que check_broker_quota.

    Free = 3 alertas (solo precio objetivo). Plus/Pro/Admin = sin tope
    (el Plus dejó de tener tope el 2026-10-15, cuando pasó a tener las métricas
    completas; antes eran 25). El número sale de PLAN_LIMITS, no de acá. Grandfather-aware (si ya tiene más que el tope por
    un downgrade, no puede crear más pero conserva las existentes).

    ⚠️ El turno de arriba también va acá, y por el mismo motivo: es la MISMA
    forma (contar acá, insertar en el endpoint). No se midió con el endpoint de
    alertas porque ése sondea un precio por red antes de insertar y forzarlo
    podía tapar justo lo que falla; se trata como roto porque es la misma
    forma, no porque alguien lo haya visto fallar."""
    _turno_del_tope(conn, user_id)
    tier = quota.get_tier(conn, user_id)
    limits = PLAN_LIMITS.get(tier, PLAN_LIMITS["free"])
    limit = limits.get("alerts_max")

    current = _count_alerts(conn, user_id)

    if limit is None:
        return True, {"tier": tier, "current_count": current, "limit": None,
                      "can_create": True, "grandfather": False}
    can_create = current < limit
    return can_create, {
        "tier": tier, "current_count": current, "limit": limit,
        "can_create": can_create, "grandfather": current > limit,
    }


def get_plan_features(conn, user_id: int, tier_override: str | None = None) -> dict:
    """Resuelve TODOS los flags + límites del tier del user para el frontend.

    Shape estable consumido por hooks/usePlanFeatures() en el frontend:
        tier
        limits.brokers_max / brokers_current / brokers_can_create
        limits.behavioral_tags_visible
        access.<feature_id>: bool — sólo los de FEATURE_IDS
        planes: [{tier, limits: {brokers_max, behavioral_tags_visible,
                 alerts_max}}] — los planes en venta, del más barato al más caro

    tier_override: fuerza el tier SIN mirar la cuenta. Único caso de uso: el
    "lente Pro" del Plan Asesor — el asesor viendo la cuenta de un cliente
    recibe features 'pro' aunque el cliente sea Free (lo paga el plan del
    asesor). Los conteos (brokers/alerts) siguen siendo de la cuenta mirada.
    """
    tier = tier_override or quota.get_tier(conn, user_id)
    limits = PLAN_LIMITS.get(tier, PLAN_LIMITS["free"])

    current_brokers = count_broker_accounts(conn, user_id)

    brokers_max = limits["brokers_max"]
    brokers_can_create = brokers_max is None or current_brokers < brokers_max

    alerts_max = limits.get("alerts_max")
    current_alerts = _count_alerts(conn, user_id)
    alerts_can_create = alerts_max is None or current_alerts < alerts_max

    return {
        "tier": tier,
        "limits": {
            "brokers_max": brokers_max,
            "brokers_current": current_brokers,
            "brokers_can_create": brokers_can_create,
            "brokers_grandfather": brokers_max is not None and current_brokers > brokers_max,
            "behavioral_tags_visible": limits["behavioral_tags_visible"],
            "alerts_max": alerts_max,
            "alerts_current": current_alerts,
            "alerts_can_create": alerts_can_create,
        },
        # Sólo lo declarado en FEATURE_IDS: una entrada que quedó en la tabla
        # sin estar declarada (lo del Plus hasta el 15/10, ver PLAN_LIMITS) no
        # le llega a la pantalla.
        "access": {k: v for k, v in limits["can_access"].items() if k in FEATURE_IDS},
        # Los topes de los planes que se venden, en orden de precio. Con esto
        # la pantalla deriva qué plan destraba una carta bloqueada en vez de
        # tenerlo escrito ("PLUS_VISIBLE_COUNT = 6" en Behavioral.jsx, que el
        # 15/10 le iba a decir "Pro" a Free en cartas que el Plus ya muestra).
        "planes": [
            {"tier": p, "limits": {k: PLAN_LIMITS[p][k] for k in _TOPES_PARA_LA_UI}}
            for p in PLANES_EN_VENTA
        ],
    }
