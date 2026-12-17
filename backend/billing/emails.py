"""emails — transactional emails de la app.
═══════════════════════════════════════════════════════════════════════════
Aunque el módulo viva bajo `billing/`, sirve para todos los emails
transaccionales — billing + auth/verificación + futuros.

6 emails:

  1. send_welcome_pro          — al activarse la suscripción Pro
  2. send_receipt              — cada renovación mensual/anual exitosa
  3. send_payment_failed       — cuando MP no puede cobrar la recurrencia
  4. send_cancellation         — cuando el user cancela
  5. send_expiration_reminder  — 3 días antes de fin de período pago
  6. send_verification_code    — código OTP de 6 dígitos para verificar email
                                 al registrarse

Provider:
  • Resend (default) — simple, gratis hasta 3k/mes, AR-friendly.
    Configurar RESEND_API_KEY en .env para activar.
  • Sin provider: log a console (modo dev / sin setup todavía).

Idempotencia:
  Cada email tiene un check antes de enviarse para evitar duplicados.
  Ver welcome_email_sent_at, last_receipt_sent_at en subscriptions.

Estilo:
  HTML simple, sin imágenes (mejor deliverability + carga rápida).
  Versión texto plano para clientes que no renderean HTML.
"""

from __future__ import annotations
from money_fmt import fmt_num
from billing import plan_textos
import os
import sys
import html
import re
import logging
import queue
import threading
import time
from contextlib import contextmanager
from typing import Optional

log = logging.getLogger("billing.emails")


# Pausa mínima entre un pedido a Resend y el siguiente. El servicio de mail
# acepta un número acotado de pedidos por segundo y a partir de ahí los rechaza;
# un rechazo es un mail que no llega.
#
# La hace cumplir `_send` (ver `_esperar_turno`), para TODO el proceso, y no cada
# loop por su cuenta. Antes la tenían dos loops (el resumen de mercado y el mail
# de feedback) y los otros siete mandaban de un tirón: los avisos de la prueba,
# los de vencimiento, las alertas, el brief del asesor... Y aunque cada loop
# pausara, dos que corren a la vez —el cron de las alertas y el de la prueba, o
# un cron y el código de verificación de alguien que se está registrando— se
# suman en el mismo segundo: el tope es de la CUENTA de Resend, no de cada loop.
PAUSA_ENTRE_ENVIOS = 0.6

# Lo más que el pedido de una persona espera a que el CARTERO mande su mail
# SUELTO —el código de verificación, el "olvidé mi contraseña", el aviso de un
# login nuevo—. El mail suelto no se manda desde el pedido: se lo deja al
# cartero (`_cartero`), un único hilo que los manda de a uno EN SU TURNO de la
# fila, y el pedido espera la respuesta hasta este tope. Con todo tranquilo la
# respuesta llega enseguida y es la de siempre; en una ráfaga (80 "reenviar
# código" a la vez) el pedido contesta igual a los 2 s y el mail sale en su
# turno. Antes había dos malas: esperar la fila adentro del pedido dejaba a la
# app sin hilos (24 s congelada, medido), y saltearla hacía que Resend rechazara
# por ritmo (76 de 80 códigos, medido).
ESPERA_RESULTADO_SUELTO = 2.0

_turno = threading.Lock()
_ultimo_pedido: Optional[float] = None    # time.monotonic() del último turno dado
_modo = threading.local()


@contextmanager
def envio_masivo():
    """Los mails de este hilo, mientras dure el bloque, se mandan desde el
    mismo hilo, haciendo su fila, y no por el cartero. Lo usan los trabajos de
    fondo (`main._correr_en_fondo`, `main._correr_si_esta_libre`: crons,
    alertas, briefs) y los envíos del panel (`main._envio_masivo`): esperar es
    su trabajo, y necesitan la respuesta de cada mail para decidir (marcas,
    freno). Todo lo demás —un mail dentro del pedido de una persona— va por el
    cartero (ver ESPERA_RESULTADO_SUELTO)."""
    previo = getattr(_modo, "masivo", False)
    _modo.masivo = True
    try:
        yield
    finally:
        _modo.masivo = previo


@contextmanager
def con_baja(url: Optional[str]):
    """Los mails de este hilo, mientras dure el bloque, son PROMOCIONALES: llevan
    el link para dejar de recibirlos (ver `_send`, `baja_url`). Lo pone
    `main._envio_masivo` alrededor de cada mail de una campaña del panel, así
    una campaña nueva lo trae sin que nadie se acuerde de agregarlo."""
    previo = getattr(_modo, "baja_url", None)
    _modo.baja_url = url
    try:
        yield
    finally:
        _modo.baja_url = previo


def _esperar_turno() -> None:
    """Deja PAUSA_ENTRE_ENVIOS entre un pedido a Resend y el siguiente, para
    todos los hilos del proceso. Cada mail RESERVA su turno (el siguiente libre)
    y espera afuera del candado: nadie duerme con la fila tomada, y los turnos
    salen en el orden en que se pidieron. Se cuenta desde el turno anterior, así
    que un loop que tarda en armar cada mail (el resumen de mercado narra con IA)
    no espera de más, y un mail con todo tranquilo no espera nada. Nadie se
    saltea la fila: el que no puede esperar le deja el mail al cartero."""
    global _ultimo_pedido
    with _turno:
        ahora = time.monotonic()
        turno = ahora
        if _ultimo_pedido is not None:
            turno = max(ahora, _ultimo_pedido + PAUSA_ENTRE_ENVIOS)
        _ultimo_pedido = turno
    falta = turno - time.monotonic()
    if falta > 0:
        time.sleep(falta)


# ─── El cartero de los mails sueltos ─────────────────────────────────────────

class _Encargo:
    def __init__(self, payload, to, subject):
        self.payload, self.to, self.subject = payload, to, subject
        self.listo = threading.Event()
        self.resultado = False
        self.estado = NO_INTENTADO


_cola_cartero: "queue.Queue[_Encargo]" = queue.Queue()
_cartero_lock = threading.Lock()
_cartero_hilo: Optional[threading.Thread] = None


def _cartero():
    """Manda, de a uno y en su turno, los mails que le dejan los pedidos."""
    while True:
        encargo = _cola_cartero.get()
        try:
            with envio_masivo():
                encargo.resultado = _pedir_a_resend(encargo.payload, encargo.to,
                                                    encargo.subject)
                encargo.estado = resultado_del_ultimo_envio()
        except Exception as ex:          # que un mail raro no mate al cartero
            log.error("cartero: falló el mail a %s: %s", encargo.to, ex)
            encargo.resultado, encargo.estado = False, NO_SALIO
        finally:
            encargo.listo.set()
            _cola_cartero.task_done()


def _dejar_al_cartero(encargo: "_Encargo") -> None:
    global _cartero_hilo
    with _cartero_lock:
        if _cartero_hilo is None or not _cartero_hilo.is_alive():
            _cartero_hilo = threading.Thread(target=_cartero, daemon=True,
                                             name="cartero-de-mails")
            _cartero_hilo.start()
    _cola_cartero.put(encargo)


def esperar_al_cartero(segundos: float) -> bool:
    """Al apagar: espera, con tope, a que el cartero mande lo que tiene en la
    cola. True si quedó vacía."""
    fin = time.monotonic() + segundos
    while _cola_cartero.unfinished_tasks:
        if time.monotonic() >= fin:
            log.warning("apagado: el cartero deja %d mails sin mandar",
                        _cola_cartero.unfinished_tasks)
            return False
        time.sleep(0.1)
    return True


# ─── Qué pasó con el último envío ────────────────────────────────────────────
# `_send` devuelve un bool, y un False mezcla casos que piden cosas opuestas: un
# mail que Resend RECHAZÓ hay que reintentarlo; uno que Resend quizás aceptó (se
# cortó la conexión esperando la respuesta) NO, porque reintentarlo es mandarlo
# dos veces. `_send` anota acá cuál fue, por hilo, para quien tenga que decidir
# (`Tanda`, que usan los avisos automáticos y los envíos del panel).
ENVIADO = "enviado"
NO_SALIO = "no_salio"            # seguro que no llegó: Resend dijo que no (4xx) o el pedido no salió
INCIERTO = "incierto"            # no sabemos: Resend no contestó a tiempo, o falló de su lado (5xx)
NO_INTENTADO = "no_intentado"    # ni se probó: tests, dirección de prueba o sin proveedor
SALTEADO = "salteado"            # (Tanda) la marca ya la tenía otra corrida
EN_COLA = "en_cola"              # el cartero lo tiene y todavía no le tocó: va a salir

_resultado = threading.local()


def _anotar(estado: str) -> None:
    _resultado.estado = estado


def resultado_del_ultimo_envio() -> str:
    """Qué pasó con el último `_send` de ESTE hilo: ENVIADO, NO_SALIO, INCIERTO
    o NO_INTENTADO."""
    return getattr(_resultado, "estado", NO_INTENTADO)


# Mails seguidos sin confirmación de Resend (no contestó, o dio 5xx) después de
# los cuales se frena una tanda: con Resend caído, cada aviso queda marcado sin
# saber si salió, y seguir quemaba a toda la gente del día.
INCIERTOS_PARA_FRENAR = 2

TRABADA = "trabada"              # (Tanda) no salió y no se pudo devolver la marca
FRENADO = "frenado"              # (Tanda) no se intentó: la tanda está frenada


class Tanda:
    """Una corrida que manda avisos marcados de a uno: los automáticos de la
    prueba y de vencimiento (`run_lifecycle_job`) y los envíos masivos del
    panel (`main._envio_masivo`). Es UNA sola regla para todos de cuándo se
    devuelve la marca y cuándo se frena; antes había dos motores con dos
    reglas, y el de los crons no tenía freno.

    Por cada aviso, ya marcado (`mandar`), o marcándolo acá (`enviar`):
      · Salió → ENVIADO.
      · Resend no contestó o dio 5xx: el mail PUDO haber salido → la marca
        QUEDA (devolverla lo mandaría dos veces) → INCIERTO. Con
        INCIERTOS_PARA_FRENAR seguidos (Resend caído), `frenado`: la tanda no
        intenta más y lo que falta queda SIN marca para la próxima.
      · Cualquier otra cosa (Resend dijo que no, el pedido no salió, el mail
        explotó al armarse, o ni se intentó: dirección de prueba o sin
        proveedor) → seguro que no llegó: la marca se devuelve (dos intentos)
        → NO_SALIO, o TRABADA si no se pudo.

    `inciertos_seguidos` arranca en lo que traiga el que llama: el panel manda
    en varios pedidos y la cuenta tiene que seguir entre uno y otro."""

    def __init__(self, inciertos_seguidos: int = 0):
        self.inciertos_seguidos = min(max(int(inciertos_seguidos or 0), 0),
                                      INCIERTOS_PARA_FRENAR)
        self.frenado = False

    def mandar(self, marca, mandar, desmarcar, *, que: str) -> str:
        """El aviso ya está marcado con `marca`. `mandar()` → True si salió;
        `desmarcar(marca)` lo deja como estaba (y confirma)."""
        # Que no quede el resultado del mail anterior: si `mandar` falla antes
        # de llegar a `_send`, un ENVIADO o INCIERTO viejo decidiría por éste.
        _anotar(NO_INTENTADO)
        try:
            ok = bool(mandar())
        except Exception as ex:
            log.error("%s: el envío falló: %s", que, ex)
            ok = False
        estado = ENVIADO if ok else resultado_del_ultimo_envio()
        if estado == ENVIADO:
            self.inciertos_seguidos = 0
            return ENVIADO
        if estado == INCIERTO:
            self.inciertos_seguidos += 1
            if self.inciertos_seguidos >= INCIERTOS_PARA_FRENAR:
                self.frenado = True
            log.error("%s: no se sabe si llegó; queda marcado para no mandarlo dos "
                      "veces%s", que, " — se frena la tanda" if self.frenado else "")
            return INCIERTO
        # Resend contestó (aunque sea que no), o ni se le preguntó: no está caído.
        self.inciertos_seguidos = 0
        for _ in range(2):
            try:
                desmarcar(marca)
                log.warning("%s: no salió; queda para la próxima", que)
                return NO_SALIO
            except Exception as ex:
                log.error("%s: no se pudo devolver la marca: %s", que, ex)
        return TRABADA

    def enviar(self, marcar, mandar, desmarcar, *, que: str) -> str:
        """Marca y manda. `marcar()` se queda con el aviso y devuelve la marca,
        o algo falso si ya la tiene otra corrida → SALTEADO. Tiene que ser
        condicional (INSERT OR IGNORE, UPDATE ... IS NULL) y confirmarse antes
        de volver: es lo que impide que dos corridas manden las dos."""
        if self.frenado:
            return FRENADO
        marca = marcar()
        if not marca:
            return SALTEADO
        return self.mandar(marca, mandar, desmarcar, que=que)


def _api_key() -> Optional[str]:
    return (os.environ.get("RESEND_API_KEY") or "").strip() or None


def _from_address() -> str:
    """Default sender (fallback). Para casos específicos usar _from_noreply
    o _from_support según corresponda."""
    return os.environ.get("EMAIL_FROM", "Rendi <no_reply@rendi.finance>")


def _from_noreply() -> str:
    """Para transaccionales que NO esperan respuesta del user (recibos,
    confirmaciones, OTPs, etc.). Replies caen igual al inbox vía alias."""
    return os.environ.get(
        "EMAIL_FROM_NOREPLY",
        "Rendi <no_reply@rendi.finance>",
    )


def _from_support() -> str:
    """Para emails donde el user puede tener dudas y responder (password
    reset, login alerts, pago fallido). Replies van a soporte@ → inbox."""
    return os.environ.get(
        "EMAIL_FROM_SUPPORT",
        "Rendi Soporte <soporte@rendi.finance>",
    )


def _is_configured() -> bool:
    return _api_key() is not None


# ─── Guarda anti-envío en tests / direcciones de prueba ──────────────────────
# RFC 2606/6761: .test/.example/.invalid/.localhost están reservados y nunca
# resuelven a un buzón real. Además, durante pytest NUNCA enviamos: los tests de
# auth/verify crean usuarios reset-*/verify-*@rendi.test y, como main.py hace
# load_dotenv del backend/.env (que tiene RESEND_API_KEY), sin esta guarda
# mandaban alertas de "nuevo usuario" REALES al inbox del fundador.
_TEST_EMAIL_SUFFIXES = (".test", ".example", ".invalid", ".localhost", ".local")


def _running_under_pytest() -> bool:
    return bool(os.environ.get("PYTEST_CURRENT_TEST")) or ("pytest" in sys.modules)


def _is_test_address(addr: str) -> bool:
    a = (addr or "").strip().lower()
    return a.endswith(_TEST_EMAIL_SUFFIXES)


def can_deliver(to: str) -> bool:
    """¿Un envío a `to` puede llegar de verdad? Preguntá ESTO antes de tratar
    un `False` de _send() como un error.

    `_send()` devuelve False por TRES motivos que el caller no puede
    distinguir mirando el bool:
      1. estamos bajo pytest, o la dirección es de un dominio reservado
         (.test/.example/...) → no se intenta mandar NUNCA;
      2. no hay proveedor configurado → se loguea a consola y listo;
      3. se intentó mandar y falló de verdad.
    Sólo el 3 es una falla que valga la pena mostrarle al usuario. (Después de
    mandar, cuál de los tres fue lo dice `resultado_del_ultimo_envio()`.)

    ⚠️ Preguntar por la API KEY sola contesta OTRA pregunta. `backend/.env`
    tiene RESEND_API_KEY, así que bajo pytest la key ESTÁ presente pero el
    envío igual no ocurre. Por eso el endpoint de invitación del asesor
    devolvía 502 y dejaba 6 tests en rojo en cualquier carpeta con `.env`,
    y verdes en los worktrees que no lo tienen."""
    if _running_under_pytest() or _is_test_address(to):
        return False
    return _is_configured()


# ─── Backend de envío ────────────────────────────────────────────────────────

def _send(to: str, subject: str, html: str, text: str,
          from_addr: Optional[str] = None,
          reply_to: Optional[str] = None,
          append_footer: bool = True,
          baja_url: Optional[str] = None) -> bool:
    """Backend-agnostic send. Retorna True si se envió OK.

    from_addr opcional: si no se pasa, usa _from_address() (default).
    Pasar _from_noreply() o _from_support() según el tipo de email.

    reply_to opcional: si se pasa, Resend setea ese mail como destino
    cuando el receptor le da "Responder". Útil para feedback del user
    (recomendaciones, soporte) — el equipo de Rendi recibe el mail con
    el From de no_reply@ pero al apretar Reply en su cliente, escribe
    directo al user. Sin reply_to, las respuestas caen en no_reply@ y
    son ignoradas.

    append_footer: por default agregamos el footer con WhatsApp. Para
    feedback interno (que viene al equipo, no al user) lo deshabilitamos.

    baja_url: sólo los mails PROMOCIONALES (las campañas del panel; si no se
    pasa, se toma el de `con_baja`). Agrega al pie el link "dejar de recibir
    estos mails" y los encabezados List-Unsubscribe, que Gmail y Yahoo muestran
    como un botón "Desuscribirse" al lado del remitente. La Ley 25.326 (art. 27)
    pide que toda comunicación comercial ofrezca la baja. Los transaccionales
    (código, recibo, alertas que armó la persona) no lo llevan.

    Si no hay provider configurado, loguea a console (modo dev) y retorna
    False — el caller asume que el evento no se notificó pero no falla."""
    _anotar(NO_INTENTADO)
    # Guarda dura: nunca enviar de verdad bajo pytest ni a direcciones de dominio
    # reservado (.test/.example/etc). Evita que la suite spamee el inbox real
    # cuando RESEND_API_KEY está cargada desde backend/.env.
    # Mismo predicado que can_deliver() — el motivo 1 de los tres de arriba.
    if _running_under_pytest() or _is_test_address(to):
        log.info("EMAIL skip (test): to=%s subject=%s", to, subject)
        return False
    sender = from_addr or _from_address()
    if append_footer:
        text = (
            f"{text}\n\n"
            f"---\n"
            f"¿Dudas? Escribinos por WhatsApp: +54 9 2914 37-3695\n"
            f"({SUPPORT_WHATSAPP_URL})"
        )
    baja_url = baja_url or getattr(_modo, "baja_url", None)
    if baja_url:
        text, html = _con_pie_de_baja(text, html, baja_url)
    if not _is_configured():
        log.info("=== EMAIL (no provider configured, logging only) ===")
        log.info("  FROM:     %s", sender)
        log.info("  TO:       %s", to)
        log.info("  REPLY_TO: %s", reply_to or "(none)")
        log.info("  SUBJECT:  %s", subject)
        log.info("  TEXT:     %s", text[:400] + ("..." if len(text) > 400 else ""))
        log.info("================================================")
        return False

    payload = {
        "from": sender,
        "to": [to],
        "subject": subject,
        "html": html,
        "text": text,
    }
    if reply_to:
        payload["reply_to"] = reply_to
    if baja_url:
        # RFC 8058: con el -Post, el botón del cliente de correo da la baja en
        # un click sin abrir nada (un POST a la misma dirección).
        payload["headers"] = {
            "List-Unsubscribe": f"<{baja_url}>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        }
    if getattr(_modo, "masivo", False):
        return _pedir_a_resend(payload, to, subject)
    # Mail suelto: lo manda el cartero, en su turno. Se espera la respuesta
    # hasta ESPERA_RESULTADO_SUELTO; si no llega, el mail ya está en la fila y
    # va a salir (EN_COLA): se contesta True —"no salió" sería mentir—, así
    # que quien marca antes de mandar (`Tanda`) deja la marca puesta.
    encargo = _Encargo(payload, to, subject)
    _dejar_al_cartero(encargo)
    if encargo.listo.wait(ESPERA_RESULTADO_SUELTO):
        _anotar(encargo.estado)
        return encargo.resultado
    _anotar(EN_COLA)
    log.info("Email en cola para %s: %s", to, subject)
    return True


def _con_pie_de_baja(text: str, html_body: str, baja_url: str) -> tuple:
    """(texto, html) con el link para dejar de recibir mails promocionales al
    final. En el html va antes de `</body>` si el mail viene envuelto
    (`_wrap_html`), o al final si es de los planos."""
    text = f"{text}\n\nSi no querés recibir más mails como este: {baja_url}"
    pie = (
        '<p style="font-size:11px;color:#9ca3af;line-height:1.6;margin:24px 0 0;">'
        'Si no querés recibir más mails como este, '
        f'<a href="{html.escape(baja_url, quote=True)}" style="color:#6b7280;">'
        'dejá de recibirlos acá</a>.</p>'
    )
    if "</body>" in html_body:
        html_body = html_body.replace("</body>", pie + "</body>", 1)
    else:
        html_body = html_body + pie
    return text, html_body


def _pedir_a_resend(payload: dict, to: str, subject: str) -> bool:
    """El pedido a Resend, en su turno de la fila. Anota qué pasó."""
    import httpx
    # La misma guarda dura que `_send`, otra vez: el cartero llama acá desde su
    # hilo, quizás DESPUÉS de que el que le dejó el mail ya no esté (un test que
    # apagó la guarda y terminó, por ejemplo). Nunca un pedido real bajo pytest.
    if _running_under_pytest() or _is_test_address(to):
        _anotar(NO_INTENTADO)
        return False
    _esperar_turno()
    try:
        r = httpx.post(
            "https://api.resend.com/emails",
            headers={
                "Authorization": f"Bearer {_api_key()}",
                "Content-Type": "application/json",
            },
            json=payload,
            timeout=10.0,
        )
        if r.status_code >= 400:
            # 4xx: Resend lo recibió y dijo que no (429 = pasamos su tope por
            # segundo) → seguro que no salió. 5xx: falló de su lado y no
            # sabemos si alcanzó a mandarlo.
            _anotar(NO_SALIO if r.status_code < 500 else INCIERTO)
            log.error("Resend send failed %s for %s: %s", r.status_code, to, r.text)
            return False
        _anotar(ENVIADO)
        log.info("Email sent to %s: %s", to, subject)
        return True
    except Exception as ex:
        # Sólo es "no sabemos" si el pedido LLEGÓ a Resend y se cortó esperando
        # la respuesta (o la respuesta vino rota). Todo lo demás —sin conexión,
        # un pedido que no se terminó de escribir, la clave con un carácter
        # raro, un proxy o certificado mal configurado— falla antes de salir
        # del servidor y se repite igual con cada persona: tratarlo como "pudo
        # haber salido" dejaba marcada una campaña entera sin mandar nada.
        _anotar(INCIERTO if isinstance(ex, (httpx.ReadTimeout, httpx.ReadError,
                                            httpx.RemoteProtocolError,
                                            httpx.DecodingError))
                else NO_SALIO)
        log.error("Resend send error for %s: %s", to, ex)
        return False


# ─── Helpers de formato ─────────────────────────────────────────────────────

def _fmt_ars(n: int | float) -> str:
    """ARS 12.100 con separador de miles."""
    return f"ARS {fmt_num(int(n), 0)}"


def _fmt_date(iso_str: Optional[str]) -> str:
    """ISO date → 'DD/MM/YYYY' (formato AR)."""
    if not iso_str:
        return "—"
    try:
        from datetime import datetime
        d = datetime.fromisoformat(iso_str.replace("Z", "").split(".")[0])
        return d.strftime("%d/%m/%Y")
    except Exception:
        return iso_str


SUPPORT_WHATSAPP_NUMBER = "542914373695"
SUPPORT_WHATSAPP_DISPLAY = "+54 9 2914 37-3695"
SUPPORT_WHATSAPP_URL = (
    f"https://wa.me/{SUPPORT_WHATSAPP_NUMBER}"
    "?text=Hola%2C%20quer%C3%ADa%20hacer%20una%20consulta%20acerca%20de%20Rendi."
)
SUPPORT_EMAIL = "soporte@rendi.finance"
APP_URL = "https://rendi.finance"


def _wrap_html(body: str) -> str:
    """Wrapper HTML mínimo con styles inline (no usamos CSS externo porque
    Gmail/Outlook a veces lo strippean).

    Header dark con el logo R sobre fondo casi-negro (#0A0B0E) — matchea el
    branding dark-mode de la app. El logo es el PNG en el CDN de Vercel."""
    return f"""<!doctype html>
<html><head><meta charset="utf-8"><title>Rendi</title></head>
<body style="margin:0;padding:0;background:#f5f7fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1a1f2e;">
  <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f5f7fa;padding:40px 0;">
    <tr><td align="center">
      <table cellpadding="0" cellspacing="0" border="0" width="560" style="background:#ffffff;border-radius:8px;overflow:hidden;">
        <tr>
          <td style="background:#0A0B0E;padding:28px 36px;text-align:left;">
            <img src="https://rendi.finance/brand/rendi-mark-email.png" alt="Rendi" width="48" height="48" style="display:inline-block;vertical-align:middle;border:0;">
            <span style="display:inline-block;vertical-align:middle;margin-left:12px;font-size:22px;font-weight:700;color:#FFFFFF;letter-spacing:-0.02em;">Rendi</span>
          </td>
        </tr>
        <tr><td style="padding:36px;">
          {body}
          <hr style="border:none;border-top:1px solid #e5e7eb;margin:32px 0 20px;">
          <p style="font-size:12px;color:#4b5563;line-height:1.6;margin:0 0 10px 0;">
            ¿Dudas o problemas? Escribinos por
            <a href="{SUPPORT_WHATSAPP_URL}" style="color:#25D366;font-weight:600;text-decoration:none;">WhatsApp ({SUPPORT_WHATSAPP_DISPLAY})</a>
            — te respondemos enseguida.
          </p>
          <p style="font-size:11px;color:#9ca3af;line-height:1.6;margin:0;">
            Este es un email automático de Rendi. Si preferís email, escribinos a
            soporte@rendi.finance.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>"""


# ─── Plan helpers (Plus / Pro / Asesor) ────────────────────────────────────

# El nombre de cada plan, UNA vez. Lo leen `_plan_label` (los mails al usuario,
# que nunca hablan de Free) y `_tier_label` (el aviso de cambio de plan al
# admin, donde Free sí existe). Cada una tenía su propio diccionario, y
# 'advisor' se agregó en uno solo: en el aviso al admin el Asesor se leía
# "Free", un alta "Free → Asesor" quedaba "Free → Free" y no se mandaba.
# Los planes pagos que describen estos mails. El NOMBRE de cada uno sale de
# `plan_textos.NOMBRE`, la misma tabla que usan los carteles de upgrade: una
# sola, para que "Asesor" no se arregle en un lado y quede "Pro" en el otro.
_NOMBRES_DE_PLAN = {p: plan_textos.NOMBRE[p] for p in ("plus", "pro", "advisor")}


def _plan_del_mail(plan: str) -> str:
    """El plan que el mail nombra y describe: 'plus' y 'advisor' son ellos
    mismos, cualquier otra cosa se trata como 'pro'.

    La misma regla para el NOMBRE (`_plan_label`) y para las LISTAS
    (`_plan_features_*`, `_plan_loss_*`). Cuando cada una tenía su propio `if`,
    'advisor' se arregló en el nombre y en la lista de bienvenida y siguió
    cayendo en el `else` de la lista de pérdida: el aviso de vencimiento del
    asesor decía "Tu plan Asesor vence" y le listaba lo que pierde un Pro.

    Un valor que no es un plan pago ('free', None, 'admin') se trata como Pro
    —el default histórico de estos mails— pero queda en el log: si llega, el
    que llama le está pasando un dato que no corresponde."""
    if plan in _NOMBRES_DE_PLAN:
        return plan
    log.warning("mail de plan con plan=%r: se describe como Pro", plan)
    return "pro"


def _plan_label(plan: str) -> str:
    """'plus' → 'Plus', 'advisor' → 'Asesor', cualquier otra cosa → 'Pro'.

    ⚠️ El Plan Asesor se sumó a grant-comp (F4 pendiente) pero NO acá: caía en
    el `else` y el mail que recibía el asesor decía "Te activamos Rendi Pro" con
    la lista de features de Pro. Se le regala un plan y se le nombra otro.
    """
    return _NOMBRES_DE_PLAN[_plan_del_mail(plan)]


# Las cuatro listas de abajo NO tienen números escritos: los arma
# `billing/plan_textos.py` con los límites que el producto aplica
# (`ai.quota.LIMITS`, `ai.plan.PLAN_LIMITS`). Estaban escritas a mano y mentían:
# "10× más que Free" (son 60×), "4 análisis de comportamiento" (son 6
# detectores), "vas a quedar en 6" al vencer un Pro (queda 1). El guard es
# `tests/test_mails_vs_limites.py`.
#
# `cupos`: los de la PERSONA (`plan_textos.cupos_del_usuario`), que le pasa
# quien manda el mail. Sin ellos, los del plan. Desde el 15/10 difieren para
# los que ya pagaban Plus (se les respeta el cupo viejo de análisis).

def _plan_features_html(plan: str, cupos: Optional[dict] = None) -> str:
    """Lo que incluye el plan, como <li> (mails de bienvenida y de regalo)."""
    return plan_textos.a_html(plan_textos.incluye(_plan_del_mail(plan), cupos))


def _plan_features_text(plan: str, cupos: Optional[dict] = None) -> str:
    """Lo mismo que `_plan_features_html`, en texto plano: un renglón por item."""
    return plan_textos.a_texto(plan_textos.incluye(_plan_del_mail(plan), cupos))


def _plan_loss_html(plan: str, cupos: Optional[dict] = None) -> str:
    """Lo que se pierde al volver a Free, como <li> (aviso de vencimiento). A
    quien nació sin plan gratis no se le manda: ver `send_expiration_reminder`."""
    return plan_textos.a_html(plan_textos.se_pierde(_plan_del_mail(plan), cupos))


def _plan_loss_text(plan: str, cupos: Optional[dict] = None) -> str:
    """Lo mismo que `_plan_loss_html`, en texto plano: un renglón por item."""
    return plan_textos.a_texto(plan_textos.se_pierde(_plan_del_mail(plan), cupos))


def _al_terminar(requiere_plan: bool) -> str:
    """Qué le pasa a la cuenta cuando se le termina lo que tenía (un plan
    cancelado, un regalo). Depende de UNA sola cosa: `users.requires_plan`.

      · nació sin plan gratis (desde el 22/09/2026) → no hay Free al que
        volver: la cuenta queda EN PAUSA hasta que elija un plan;
      · ya existía → vuelve a Free, como siempre.

    Los mails de la prueba ya hacían esta distinción; el de la baja y el del
    regalo no, y le decían "tu cuenta vuelve a Free" a quien no tiene Free — o
    sea le prometían algo que no existe justo cuando tiene que decidir. La misma
    regla, del lado de la app, es `alTerminar` en `frontend/src/data/prueba.js`."""
    if requiere_plan:
        return ("tu cuenta queda en pausa hasta que elijas un plan "
                "(tus datos no se borran)")
    return "tu cuenta vuelve a Free"


# ─── Email #1: bienvenida (Plus / Pro) ──────────────────────────────────────

def send_welcome_pro(*, to: str, user_name: str, period: str,
                    amount_ars: int, next_charge_date: Optional[str],
                    plan: str = "pro", cupos: Optional[dict] = None) -> bool:
    """Email de bienvenida al activarse Plus o Pro.

    El nombre histórico es `send_welcome_pro` por back-compat con callers
    existentes — soporta los 2 planes con el param `plan`.
    """
    period_label = "mensual" if period == "monthly" else "anual"
    plan_label = _plan_label(plan)

    # ⚠️ EL MONTO SE OMITE SI NO LO SABEMOS, no se imprime en cero.
    # `amount_ars` viene poblado por el camino de Mercado Pago (la respuesta del
    # preapproval traía el importe). Por el de Rebill la fila nace en 0 y nadie la
    # actualiza (main.py:26903 y :27335, las dos con literal 0), así que un
    # `_fmt_ars(0)` le diría "ARS 0 mensual" a alguien que acaba de pagar. Un dato
    # que no tenemos no se inventa: si no hay importe, el bloque muestra sólo la
    # fecha de renovación, y si tampoco hay fecha no se muestra el bloque.
    # (`_fmt_ars(None)` además reventaba en `int(None)`.)
    _detalle = []
    if amount_ars:
        _detalle.append(f"<b>{_fmt_ars(amount_ars)}</b> {period_label}")
    else:
        _detalle.append(f"Suscripción <b>{period_label}</b>")
    if next_charge_date:
        _detalle.append(f"Próxima renovación: <b>{_fmt_date(next_charge_date)}</b>")
    detalle_html = (
        '<div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;'
        'padding:16px;margin:20px 0;">'
        '<p style="font-size:13px;color:#6b7280;margin:0 0 4px;">Detalle de tu suscripción</p>'
        '<p style="font-size:14px;color:#1a1f2e;margin:0;">'
        + " · ".join(_detalle) +
        '</p></div>'
    )
    _detalle_txt = [f"Monto: {_fmt_ars(amount_ars)}"] if amount_ars else [f"Suscripción {period_label}"]
    if next_charge_date:
        _detalle_txt.append(f"Próxima renovación: {_fmt_date(next_charge_date)}")
    detalle_text = " · ".join(_detalle_txt)

    body_html = f"""
      <h1 style="font-size:24px;font-weight:700;margin:0 0 16px;">¡Bienvenido a Rendi {plan_label}, {user_name}!</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Tu suscripción <b>{period_label}</b> está activa. Ya tenés acceso a:
      </p>
      <ul style="font-size:14px;line-height:1.8;color:#374151;padding-left:20px;margin:0 0 20px;">
        {_plan_features_html(plan, cupos)}
      </ul>
      {detalle_html}
      <p style="font-size:14px;color:#374151;line-height:1.6;">
        Podés cancelar cuando quieras desde Configuración → Mi plan.
      </p>
    """
    text = (
        f"¡Bienvenido a Rendi {plan_label}, {user_name}!\n\n"
        f"Tu suscripción {period_label} está activa.\n\n"
        f"{detalle_text}\n\n"
        f"Ya tenés acceso a:\n{_plan_features_text(plan, cupos)}\n\n"
        f"Podés cancelar cuando quieras desde Configuración → Mi plan.\n\n"
        f"— Rendi"
    )
    return _send(to, f"¡Bienvenido a Rendi {plan_label}!", _wrap_html(body_html), text,
                 from_addr=_from_noreply())


# ─── Email #2: recibo mensual ───────────────────────────────────────────────

def send_receipt(*, to: str, user_name: str, amount_ars: int,
                payment_date: str, next_charge_date: Optional[str],
                payment_id: Optional[str] = None,
                plan: str = "pro") -> bool:
    plan_label = _plan_label(plan)
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Recibo de pago · Rendi {plan_label}</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 20px;">
        Hola {user_name}, registramos tu pago de la suscripción.
      </p>
      <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;padding:20px;margin:20px 0;">
        <table cellpadding="0" cellspacing="0" border="0" width="100%" style="font-size:14px;">
          <tr><td style="color:#6b7280;padding:4px 0;">Monto cobrado</td><td style="text-align:right;color:#1a1f2e;font-weight:600;">{_fmt_ars(amount_ars)}</td></tr>
          <tr><td style="color:#6b7280;padding:4px 0;">Fecha del cobro</td><td style="text-align:right;color:#1a1f2e;">{_fmt_date(payment_date)}</td></tr>
          <tr><td style="color:#6b7280;padding:4px 0;">Próximo cobro</td><td style="text-align:right;color:#1a1f2e;">{_fmt_date(next_charge_date)}</td></tr>
          {f'<tr><td style="color:#6b7280;padding:4px 0;">ID del pago</td><td style="text-align:right;color:#9ca3af;font-family:monospace;font-size:11px;">{payment_id}</td></tr>' if payment_id else ''}
        </table>
      </div>
      <p style="font-size:13px;color:#6b7280;line-height:1.6;">
        Para descargar tu factura formal, andá a Configuración → Mi plan.
      </p>
    """
    text = (
        f"Recibo de pago · Rendi {plan_label}\n\n"
        f"Hola {user_name}, registramos tu pago de la suscripción.\n\n"
        f"Monto: {_fmt_ars(amount_ars)}\n"
        f"Fecha: {_fmt_date(payment_date)}\n"
        f"Próximo cobro: {_fmt_date(next_charge_date)}\n"
        f"{f'ID: {payment_id}' if payment_id else ''}\n\n"
        f"— Rendi"
    )
    return _send(to, f"Recibo · Rendi {plan_label}", _wrap_html(body_html), text,
                 from_addr=_from_noreply())


# ─── Email #3: pago fallido ─────────────────────────────────────────────────

def send_payment_failed(*, to: str, user_name: str,
                       retry_date: Optional[str] = None,
                       plan: str = "pro") -> bool:
    plan_label = _plan_label(plan)
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;color:#dc2626;">No pudimos cobrar tu suscripción</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Hola {user_name}, intentamos cobrar la renovación de tu suscripción Rendi {plan_label} pero el pago fue rechazado por tu banco o tarjeta.
      </p>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Causas frecuentes:
      </p>
      <ul style="font-size:14px;line-height:1.8;color:#374151;padding-left:20px;margin:0 0 20px;">
        <li>Tarjeta vencida o bloqueada</li>
        <li>Saldo insuficiente</li>
        <li>Límite de compras online alcanzado</li>
      </ul>
      <div style="background:#fef3c7;border:1px solid #fbbf24;border-radius:6px;padding:14px;margin:20px 0;">
        <p style="font-size:14px;color:#92400e;margin:0;">
          ⚠️ <b>Tu cuenta sigue como {plan_label} hasta el {_fmt_date(retry_date)}.</b> Mercado Pago va a reintentar el cobro automáticamente. Si el problema persiste, actualizá tu medio de pago.
        </p>
      </div>
      <p style="font-size:14px;color:#374151;line-height:1.6;">
        Andá a <a href="https://www.mercadopago.com.ar/subscriptions" style="color:#8B7BFF;text-decoration:none;">tu panel de Mercado Pago</a> para revisar.
      </p>
    """
    text = (
        f"No pudimos cobrar tu suscripción Rendi {plan_label}\n\n"
        f"Hola {user_name}, el pago fue rechazado por tu banco o tarjeta.\n\n"
        f"Tu cuenta sigue como {plan_label} hasta el {_fmt_date(retry_date)}. "
        f"Mercado Pago va a reintentar el cobro automáticamente.\n\n"
        f"Andá a mercadopago.com.ar/subscriptions para revisar tu medio de pago.\n\n"
        f"— Rendi"
    )
    return _send(to, f"⚠️ No pudimos cobrar tu suscripción Rendi {plan_label}",
                 _wrap_html(body_html), text,
                 from_addr=_from_support())


# ─── Email #4: cancelación confirmada ──────────────────────────────────────

def send_cancellation(*, to: str, user_name: str, valid_until: str,
                     plan: str = "pro", requiere_plan: bool = False) -> bool:
    """`requiere_plan`: el usuario nació sin plan gratis → al vencer queda en
    pausa, no "vuelve a Free". Ver `_al_terminar`."""
    plan_label = _plan_label(plan)
    despues = _al_terminar(requiere_plan)
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Cancelación confirmada</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Hola {user_name}, tu suscripción Rendi {plan_label} fue cancelada.
      </p>
      <div style="background:#f5f3ff;border:1px solid #c4b5fd;border-radius:6px;padding:16px;margin:20px 0;">
        <p style="font-size:14px;color:#5b21b6;margin:0;">
          ✓ Mantenés acceso completo a {plan_label} hasta el <b>{_fmt_date(valid_until)}</b>. Después de esa fecha, {despues}.
        </p>
      </div>
      <p style="font-size:14px;color:#374151;line-height:1.6;">
        No te vamos a cobrar más. Tus datos quedan intactos y siempre podés volver a suscribirte cuando quieras.
      </p>
      <p style="font-size:13px;color:#6b7280;line-height:1.6;margin-top:24px;">
        Si cancelaste por error o tuviste algún problema, contestá este email y te ayudamos.
      </p>
    """
    text = (
        f"Cancelación confirmada\n\n"
        f"Hola {user_name}, tu suscripción Rendi {plan_label} fue cancelada.\n\n"
        f"Mantenés {plan_label} hasta el {_fmt_date(valid_until)}. "
        f"Después de esa fecha, {despues}.\n\n"
        f"No te vamos a cobrar más. Si cancelaste por error, contestá este email.\n\n"
        f"— Rendi"
    )
    return _send(to, f"Cancelación confirmada · Rendi {plan_label}",
                 _wrap_html(body_html), text,
                 from_addr=_from_noreply())


# ─── Email #5: recordatorio de expiración (3 días antes) ───────────────────

def send_expiration_reminder(*, to: str, user_name: str,
                             days_left: int, expires_at: str,
                             plan: str = "pro", requiere_plan: bool = False,
                             cupos: Optional[dict] = None,
                             es_regalo: bool = False) -> bool:
    """3 días antes de que se termine un plan cancelado (o su crédito).

    Con `es_regalo` (un plan que regaló el admin, ver `credits.es_regalo`) no
    se habla de suscripción: esa persona nunca se suscribió, y "tu suscripción
    expira… volvé a suscribirte" le decía algo que no hizo.

    La lista de "lo que vas a perder" describe la caída a Free ("N análisis
    IA por semana (vas a quedar con M)"). Para quien nació sin plan gratis
    (`requiere_plan`) eso es falso: no queda en Free, su cuenta queda EN PAUSA.
    A esa persona se le dice eso, en lugar de la lista. Ver `_al_terminar`."""
    plan_label = _plan_label(plan)
    if requiere_plan:
        _perdida_html = f"""
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 20px;">
        Después de esa fecha, {_al_terminar(True)}.
      </p>"""
        _perdida_txt = f"Después de esa fecha, {_al_terminar(True)}."
    else:
        _perdida_html = f"""
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 20px;">
        Después de esa fecha, vas a perder acceso a:
      </p>
      <ul style="font-size:14px;line-height:1.8;color:#374151;padding-left:20px;margin:0 0 20px;">
        {_plan_loss_html(plan, cupos)}
      </ul>"""
        _perdida_txt = f"Después de esa fecha, vas a perder acceso a:\n{_plan_loss_text(plan, cupos)}"
    dias_txt = f"{days_left} {'día' if days_left == 1 else 'días'}"
    if es_regalo:
        titulo = f"Tu regalo de Rendi {plan_label} vence en {dias_txt}"
        aviso_html = (f"Hola {user_name}, el {plan_label} que te regalamos termina el "
                      f"<b>{_fmt_date(expires_at)}</b>.")
        aviso_txt = f"Hola {user_name}, el {plan_label} que te regalamos termina el {_fmt_date(expires_at)}."
        cierre_html = f"Si querés seguir con {plan_label}, elegí un plan desde"
        cierre_txt = "Para seguir: elegí un plan en rendi.finance/planes"
        asunto = f"⏰ Tu regalo de Rendi {plan_label} vence en {dias_txt}"
    else:
        titulo = f"Tu plan {plan_label} vence en {dias_txt}"
        aviso_html = (f"Hola {user_name}, te avisamos que tu suscripción Rendi {plan_label} "
                      f"va a expirar el <b>{_fmt_date(expires_at)}</b>.")
        aviso_txt = f"Hola {user_name}, tu suscripción expira el {_fmt_date(expires_at)}."
        cierre_html = f"Si querés mantener {plan_label}, volvé a suscribirte desde"
        cierre_txt = "Para renovar: andá a rendi.finance/planes"
        asunto = f"⏰ Tu Rendi {plan_label} vence en {dias_txt}"
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">{titulo}</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        {aviso_html}
      </p>{_perdida_html}
      <p style="font-size:14px;color:#374151;line-height:1.6;">
        {cierre_html} <a href="https://rendi.finance/planes" style="color:#8B7BFF;text-decoration:none;">tu panel</a>.
      </p>
    """
    text = (
        f"{'Tu regalo de Rendi' if es_regalo else 'Tu plan Rendi'} {plan_label} vence en {dias_txt}\n\n"
        f"{aviso_txt}\n\n"
        f"{_perdida_txt}\n\n"
        f"{cierre_txt}\n\n"
        f"— Rendi"
    )
    return _send(to, asunto,
                 _wrap_html(body_html), text,
                 from_addr=_from_noreply())


# ─── Email #6: código de verificación post-register ─────────────────────────

def send_verification_code(*, to: str, user_name: str, code: str,
                           expires_minutes: int = 15) -> bool:
    """Manda el OTP de 6 dígitos al user para que confirme su email."""
    # Subject con el código adentro — se ve en notificaciones del celular
    # antes de que el user abra el email (UX más rápido).
    subject = f"Tu código de Rendi: {code}"
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Confirmá tu cuenta</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 20px;">
        Hola {user_name}, ingresá este código en Rendi para terminar de crear tu cuenta:
      </p>
      <div style="background:#f5f3ff;border:2px solid #8B7BFF;border-radius:8px;padding:20px;margin:20px 0;text-align:center;">
        <p style="font-size:11px;color:#5b21b6;font-weight:600;letter-spacing:1px;text-transform:uppercase;margin:0 0 8px;">Tu código</p>
        <p style="font-family:monospace;font-size:38px;font-weight:700;color:#5b21b6;letter-spacing:8px;margin:0;">{code}</p>
      </div>
      <p style="font-size:13px;color:#6b7280;line-height:1.6;margin:12px 0;">
        Vence en <b>{expires_minutes} minutos</b>. Si no fuiste vos quien intentó registrarse,
        ignorá este email — nadie va a poder acceder sin el código.
      </p>
    """
    text = (
        f"Confirmá tu cuenta en Rendi\n\n"
        f"Hola {user_name}, ingresá este código para terminar de crear tu cuenta:\n\n"
        f"   {code}\n\n"
        f"Vence en {expires_minutes} minutos.\n\n"
        f"Si no fuiste vos, ignorá este email — nadie podrá acceder sin el código.\n\n"
        f"— Rendi"
    )
    return _send(to, subject, _wrap_html(body_html), text,
                 from_addr=_from_noreply())


# ─── Email #6b: bienvenida post-verificación (registro completado, plan Free) ─

def send_welcome_free(*, to: str, user_name: str) -> bool:
    """Se manda una vez, cuando el user verifica su email (= completa el
    registro). Lo orienta al Home (mini guía de cómo funciona) e invita a
    consultas/recomendaciones. Replies → soporte@ (usamos _from_support)."""
    subject = "Completaste tu registro en Rendi"
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Tu cuenta está lista</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Hola {user_name}, completaste tu registro en Rendi. Ya podés cargar tu primer broker
        y ver tu portfolio consolidado en dólares.
      </p>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 24px;">
        En la sección <b>Home</b> tenés una mini guía de cómo funciona. Empezá por ahí.
      </p>
      <div style="text-align:center;margin:24px 0;">
        <a href="{APP_URL}" style="display:inline-block;background:#8B7BFF;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:8px;font-weight:600;font-size:15px;">
          Entrar a Rendi
        </a>
      </div>
      <p style="font-size:14px;line-height:1.6;color:#374151;margin:16px 0 0;">
        Cualquier consulta o recomendación, no dudes en escribirnos a
        <a href="mailto:{SUPPORT_EMAIL}" style="color:#8B7BFF;text-decoration:none;font-weight:600;">{SUPPORT_EMAIL}</a>
        o por <a href="{SUPPORT_WHATSAPP_URL}" style="color:#25D366;text-decoration:none;font-weight:600;">WhatsApp ({SUPPORT_WHATSAPP_DISPLAY})</a>.
        Leemos todo.
      </p>
    """
    text = (
        "Tu cuenta está lista\n\n"
        f"Hola {user_name}, completaste tu registro en Rendi. Ya podés cargar tu primer "
        "broker y ver tu portfolio consolidado en dólares.\n\n"
        "En la sección Home tenés una mini guía de cómo funciona. Empezá por ahí.\n\n"
        f"Entrá a Rendi: {APP_URL}\n\n"
        f"Cualquier consulta o recomendación, escribinos a {SUPPORT_EMAIL} o por "
        f"WhatsApp ({SUPPORT_WHATSAPP_DISPLAY}). Leemos todo.\n\n"
        "— Rendi"
    )
    return _send(to, subject, _wrap_html(body_html), text,
                 from_addr=_from_support())


def _from_alerts() -> str:
    """Remitente de las alertas de precio.

    Por default seguimos usando no_reply@ (dominio ya verificado en Resend).
    Si algun dia se crea el alias alertas@rendi.finance y se rutea a un buzon
    real, se cambia SOLO con la variable de entorno EMAIL_FROM_ALERTS, sin
    tocar codigo. Ojo: un From cuyo buzon no existe rebota las respuestas."""
    return os.environ.get("EMAIL_FROM_ALERTS", _from_noreply())


# Los colores del tablero «Cómo llega por mail» (lienzo de Alertas, 19/10/2026).
# Un aviso es otra cosa que un recibo o una bienvenida: no lleva la franja negra
# con el logo ni el pie de WhatsApp, lleva lo que pasó y UN botón. Por eso tiene
# su propio envoltorio en vez de `_wrap_html`.
_AVISO_VERDE = "#0A8149"
_AVISO_ROJO = "#C62B38"
_AVISO_VIOLETA = "#8B7DFF"
_AVISO_LINK = "#5B4DDB"
_AVISO_LINEA = "#E5E6EE"
_AVISO_FUENTE = "Geist,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"


def _wrap_aviso(body: str, preheader: str = "") -> str:
    """El envoltorio de los avisos: fondo gris lavanda, una tarjeta blanca con
    «rendi.» arriba y el contenido. Todo con tablas y estilos en línea, que es
    lo único que Gmail y Outlook respetan (un `display:flex` lo tiran).

    `preheader` es el renglón gris que Gmail muestra al lado del asunto en la
    bandeja: va escondido en el cuerpo. Sin él, la bandeja mostraba «rendi.»."""
    oculto = (f'<div style="display:none;max-height:0;overflow:hidden;opacity:0;'
              f'color:transparent;">{html.escape(preheader)}</div>') if preheader else ""
    return f"""<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rendi</title></head>
<body style="margin:0;padding:0;background:#ECECF3;font-family:{_AVISO_FUENTE};color:#15171E;">
  {oculto}
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#ECECF3;padding:32px 12px;">
    <tr><td align="center">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:560px;background:#FFFFFF;border:1px solid {_AVISO_LINEA};border-radius:12px;">
        <tr><td style="padding:36px 40px;">
          <div style="font-size:20px;font-weight:700;letter-spacing:-0.02em;color:#15171E;margin:0 0 24px;">rendi<span style="color:{_AVISO_VIOLETA};">.</span></div>
          {body}
        </td></tr>
      </table>
      <p style="max-width:560px;font-size:12px;line-height:1.6;color:#6B7280;margin:16px auto 0;">
        Si algo no cierra, respondé este mail y te contestamos.
      </p>
    </td></tr>
  </table>
</body></html>"""


def send_alert_email(*, to: str, user_name: str = "", heading: str,
                     detail: str, cta_path: str = "/dashboard",
                     lines: Optional[list] = None, titulo: Optional[str] = None,
                     filas: Optional[list] = None, cta_label: str = "Ver en Rendi",
                     pie: Optional[tuple] = None, aclaracion: Optional[str] = None) -> bool:
    """Email de una alerta disparada (precio, % de variacion, movimiento del
    libro del asesor). Diseño del tablero «Cómo llega por mail» (19/10/2026):
    un titular grande, UNA oración, la lista si son varios, UN botón y al pie
    lo que se puede hacer con la alerta.

    `heading` = el ASUNTO. Es lo que decide si el mail se abre, así que nombra
    los movimientos ("INTC cayó 5,8%, NVDA cayó 3,4% y 1 más hoy"), nunca
    "4 alertas".
    `titulo` = el titular grande del cuerpo; sin él, el mismo `heading`. En el
    agrupado el asunto nombra los movimientos y el titular los cuenta ("3 de
    tus activos se movieron fuerte hoy"), porque la lista va justo abajo.
    `detail` = la oración, en minúscula: el mail le antepone "Hola Juan, ". Tiene
    que traer LOS NUMEROS que el titular no tenga. Antes decía "entrá a Rendi
    para ver cómo impacta en tu cartera": el asunto informaba más que el cuerpo
    y el mail no se abría. Los arma quien dispara la alerta
    (alerts_engine._contenido_del_mail / advisor_alerts).
    `filas` = la lista del agrupado: [{'nombre': 'YPFD', 'pct': 8.4,
    'pct_txt': '+8,4%', 'nota': ''}], el % en verde si sube y en rojo si cae.
    `lines` = la lista en texto suelto, la que todavía usa el libro del asesor.
    `cta_label` / `cta_path` = el botón ("Ver GGAL" → /activo/GGAL).
    `pie` = (texto, link, ruta): ("Esta alerta ya cumplió.", "Volver a
    activarla", "/alertas?tab=mis"). Sin `pie`, el genérico que lleva a Alertas.
    `aclaracion` = una línea chica abajo del botón. La usan las alertas técnicas:
    «Muestra cómo se movió el precio: no es una recomendación para comprar ni
    vender.» (la misma frase que el pie de la ficha técnica).

    `cta_path` default = /dashboard. OJO: el default era
    /config?tab=notificaciones, una ruta MUERTA -- las alertas se mudaron a
    /alertas y en Config ya no existe la pestana 'notificaciones', asi que
    ese boton caia en Configuracion > Cuenta (o en el menu, en mobile).

    reply_to a soporte@: si el usuario contesta el aviso, el mail le llega al
    equipo en vez de perderse en no_reply@.

    Una alerta de "toda mi cartera" que dispara con varios activos a la vez
    manda UN mail con la lista, no uno por activo. Antes salían cuatro mails en
    el mismo minuto — molesto de leer, y además la señal más fuerte de "correo
    automático" que mira Gmail para decidir la pestaña."""
    # "Hola Juan," y no "Hola Juan Pérez,": el mismo saludo que los mails
    # personales (`nombre_de_pila`). Si el nombre no sirve, "Hola," a secas.
    pila = nombre_de_pila(user_name)
    hola = f"Hola {pila}, " if pila else "Hola, "
    titular = titulo or heading
    url = f"{APP_URL}{cta_path}"
    if pie is None:
        pie = ("Recibís este aviso porque configuraste una alerta.",
               "Cambiarla o apagarla", "/alertas")
    pie_txt, pie_link, pie_path = pie
    pie_url = f"{APP_URL}{pie_path}"

    lista_html = lista_txt = ""
    if filas:
        renglones = []
        for i, f in enumerate(filas):
            color = _AVISO_VERDE if (f.get("pct") or 0) >= 0 else _AVISO_ROJO
            borde = "" if i == 0 else f"border-top:1px solid {_AVISO_LINEA};"
            nota = (f'<div style="font-size:13px;font-weight:400;color:#6B7280;margin-top:2px;">'
                    f'{html.escape(f["nota"])}</div>') if f.get("nota") else ""
            renglones.append(
                f'<tr><td style="padding:12px 0;{borde}font-size:16px;font-weight:600;color:#15171E;">'
                f'{html.escape(f["nombre"])}{nota}</td>'
                f'<td align="right" style="padding:12px 0;{borde}font-size:16px;font-weight:600;'
                f'color:{color};white-space:nowrap;vertical-align:top;">{html.escape(f["pct_txt"])}</td></tr>')
        lista_html = (
            '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" '
            'style="margin:0 0 24px;">' + "".join(renglones) + "</table>")
        lista_txt = "\n".join(
            f"  {f['nombre']}  {f['pct_txt']}" + (f" ({f['nota']})" if f.get("nota") else "")
            for f in filas) + "\n\n"
    elif lines:
        renglones = "".join(
            f'<li style="margin:0 0 8px;">{html.escape(str(l))}</li>' for l in lines)
        lista_html = (
            '<ul style="font-size:16px;line-height:1.6;color:#3D4351;'
            'margin:0 0 24px;padding-left:20px;">' + renglones + "</ul>")
        lista_txt = "\n".join(f"  · {l}" for l in lines) + "\n\n"

    oracion = f"{hola}{detail}"
    aclaracion_html = (f'<p style="font-size:13px;line-height:1.6;color:#6B7280;margin:0 0 12px;">'
                       f'{html.escape(aclaracion)}</p>\n      ') if aclaracion else ""
    aclaracion_txt = f"{aclaracion}\n\n" if aclaracion else ""
    body_html = f"""
      <h1 style="font-size:28px;font-weight:700;letter-spacing:-0.02em;line-height:1.2;color:#15171E;margin:0 0 10px;">{html.escape(titular)}</h1>
      <p style="font-size:16px;line-height:1.6;color:#3D4351;margin:0 0 24px;">{html.escape(oracion)}</p>
      {lista_html}
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px;"><tr>
        <td style="background:{_AVISO_VIOLETA};border-radius:8px;">
          <a href="{html.escape(url)}" style="display:inline-block;color:#FFFFFF;text-decoration:none;padding:14px 28px;font-weight:600;font-size:15px;">{html.escape(cta_label)}</a>
        </td>
      </tr></table>
      {aclaracion_html}<p style="font-size:13px;line-height:1.6;color:#6B7280;margin:0;">
        {html.escape(pie_txt)} <a href="{html.escape(pie_url)}" style="color:{_AVISO_LINK};">{html.escape(pie_link)}</a>
      </p>
    """
    text = (f"{titular}\n\n{oracion}\n\n{lista_txt}"
            f"{cta_label}: {url}\n\n"
            f"{aclaracion_txt}"
            f"{pie_txt} {pie_link}: {pie_url}\n\n"
            "Si algo no cierra, respondé este mail y te contestamos.\n\n"
            "— Rendi")
    return _send(to, heading, _wrap_aviso(body_html, preheader=oracion), text,
                 from_addr=_from_alerts(),
                 reply_to="soporte@rendi.finance")


def send_market_brief(*, to: str, user_name: str = "", brief: dict) -> bool:
    """Resumen del mercado del usuario — un mail por día hábil, 11:00 ART.

    `brief` viene de market_brief.build_brief() y NUNCA llega vacío (el motor
    saltea a quien no tiene nada que contar: un mail sin contenido entrena a la
    gente a no abrirlo, y el día que importe ya no lo mira).

    EL CUERPO ES UNA NARRACIÓN, no una lista de titulares — eso último ya se ve
    en la app y no agregaba nada (corrección de Nico, 2026-09-15). La escribe un
    modelo a partir de los titulares del día; acá sólo se maqueta.

    ⚠️ Los titulares crudos (`brief["news"]`) NO se muestran. Viajan en el dict
    para la vista previa y para poder auditar con qué material se escribió cada
    mail, pero volver a listarlos abajo del resumen es exactamente lo que se
    sacó. La única lista que queda es la del CALENDARIO (qué cobra hoy), que
    son datos duros y no pasan por el modelo.

    Remitente y reply_to iguales a los de las alertas de precio: es una alerta
    más, y si la persona responde tiene que llegarle a alguien.

    El botón va a /novedades?tab=noticias, la pantalla que muestra lo mismo
    adentro de la app. ⚠️ Verificar la ruta si alguna vez se mueve: el botón de
    las alertas apuntó durante un mes a /config?tab=notificaciones, que había
    dejado de existir."""
    name = (user_name or "").strip().split(" ")[0]
    # Saludar con "test5" o "usuario01" queda peor que no saludar.
    safe_name = html.escape(name) if (len(name) >= 3 and name.isalpha()) else ""
    hi = f"Buen día{', ' + safe_name if safe_name else ''}."

    nar = (brief or {}).get("narrative") or {}
    titular = (nar.get("titular") or "").strip()
    mercado = [p for p in (nar.get("mercado") or []) if (p or "").strip()]
    cartera = [p for p in (nar.get("tu_cartera") or []) if (p or "").strip()]
    events = (brief or {}).get("events") or []

    def _parrafos(ps, margen_top):
        """Párrafos de lectura cómoda: 16px y interlineado 1.65 — el cuerpo es
        para LEER, no para escanear como una tabla."""
        return "".join(
            f'<p style="font-size:16px;line-height:1.65;color:#2b2f3a;'
            f'margin:{margen_top if i == 0 else 14}px 0 0;">{html.escape(p.strip())}</p>'
            for i, p in enumerate(ps))

    mercado_html = _parrafos(mercado, 18)

    cartera_html = ""
    if cartera:
        cartera_html = (
            '<h2 style="font-size:13px;font-weight:600;margin:28px 0 0;'
            'color:#8B7BFF;letter-spacing:.03em;">Lo tuyo</h2>'
            + _parrafos(cartera, 10))

    # La ÚNICA lista que sobrevive: el calendario. Son datos duros (fecha y tipo
    # de evento) que no pasan por el modelo, y "hoy cobrás el cupón de AL30" es
    # accionable de una forma en que un titular no lo es.
    events_html = ""
    if events:
        rows = "".join(
            f'<tr><td style="padding:5px 0;font-size:14px;color:#1a1f2e;width:28%;">'
            f'<b>{html.escape(str(e.get("ticker") or ""))}</b></td>'
            f'<td style="padding:5px 0;font-size:14px;color:#4b5563;">'
            f'{html.escape(str(e.get("label") or ""))}</td></tr>'
            for e in events)
        events_html = (
            '<div style="margin:28px 0 0;padding:14px 16px;background:#f7f7fb;border-radius:8px;">'
            '<h2 style="font-size:13px;font-weight:600;margin:0 0 6px;color:#1a1f2e;">'
            'En tu agenda de hoy</h2>'
            f'<table style="width:100%;border-collapse:collapse;">{rows}</table></div>')

    # Wall Street fuera de la rueda: el post-mercado de anoche y el pre de esta
    # mañana. Las cifras las pone el CÓDIGO (market_brief._fuera_de_horario), no
    # el modelo — la misma frontera que el calendario de abajo.
    fdh_lineas = _lineas_fuera_de_horario((brief or {}).get("fuera_de_horario"))
    fdh_html = ""
    if fdh_lineas:
        fdh_html = (
            '<div style="margin:28px 0 0;padding:14px 16px;background:#f7f7fb;border-radius:8px;">'
            '<h2 style="font-size:13px;font-weight:600;margin:0 0 6px;color:#1a1f2e;">'
            'Wall Street fuera de la rueda</h2>'
            + "".join(f'<p style="font-size:14px;line-height:1.55;color:#2b2f3a;margin:6px 0 0;">'
                      f'{html.escape(l)}</p>' for l in fdh_lineas["lineas"])
            + (f'<p style="font-size:12px;line-height:1.5;color:#6b7280;margin:8px 0 0;">'
               f'{html.escape(fdh_lineas["nota"])}</p>' if fdh_lineas.get("nota") else "")
            + '</div>')

    url = f"{APP_URL}/novedades"
    alerts_url = f"{APP_URL}/alertas"
    body_html = f"""
      <p style="font-size:13px;color:#9ca3af;margin:0 0 10px;">{html.escape(hi)}</p>
      <h1 style="font-size:22px;font-weight:700;line-height:1.3;margin:0;color:#1a1f2e;">
        {html.escape(titular)}
      </h1>
      {mercado_html}
      {cartera_html}
      {fdh_html}
      {events_html}
      <div style="text-align:center;margin:30px 0 6px;">
        <a href="{url}" style="display:inline-block;background:#8B7BFF;color:#ffffff;text-decoration:none;padding:13px 30px;border-radius:8px;font-weight:600;font-size:15px;">
          Ver tu cartera
        </a>
      </div>
      <p style="font-size:12px;color:#9ca3af;line-height:1.6;margin:14px 0 0;">
        Te lo mandamos cuando abre el mercado argentino, los días hábiles, porque
        activaste el resumen diario. Lo escribimos a partir de las noticias del día;
        no es una recomendación de inversión. Podés apagarlo en
        <a href="{alerts_url}" style="color:#5b4ddb;">Alertas</a>, y si algo no cierra
        respondeme este mail.
      </p>
    """

    txt_parts = [f"{titular}\n\n{hi}", "\n\n".join(mercado)]
    if cartera:
        txt_parts.append("LO TUYO\n" + "\n\n".join(cartera))
    if fdh_lineas:
        txt_parts.append("WALL STREET FUERA DE LA RUEDA\n" + "\n".join(fdh_lineas["lineas"])
                         + (f"\n{fdh_lineas['nota']}" if fdh_lineas.get("nota") else ""))
    if events:
        txt_parts.append("EN TU AGENDA DE HOY\n" + "\n".join(
            f"  - {e.get('ticker','')}: {e.get('label','')}" for e in events))
    txt_parts.append(f"Ver tu cartera: {url}\n\n"
                     f"Lo escribimos a partir de las noticias del día; no es una "
                     f"recomendación de inversión.\n"
                     f"Podés apagar este resumen en {alerts_url}.\n\n— Rendi")
    text = "\n\n".join(txt_parts)

    # El asunto ES el titular: es lo que decide si se abre. Antes decía cuántas
    # noticias había, que es justo lo que a nadie le importa.
    subject = titular[:120] if titular else "Tu mercado hoy"
    return _send(to, subject, _wrap_html(body_html), text,
                 from_addr=_from_alerts(),
                 reply_to="soporte@rendi.finance")


def _lineas_fuera_de_horario(fdh) -> dict:
    """Las frases del bloque «Wall Street fuera de la rueda» del resumen diario,
    a partir de `fuera_de_horario.resumen_de_la_manana` (cifras ya formateadas).

    «Anoche, en el post-mercado, tu cartera se movió −US$ 104,10 (−0,25%). Lo que
    más pesó: NVDA (−1,60%) y MSFT (−0,69%).» Vacío si no hay nada."""
    if not fdh:
        return {}
    lineas, hay_anticipo = [], False
    for franja, nombre in (("post", "post-mercado"), ("pre", "pre-mercado")):
        r = fdh.get(franja)
        if not r:
            continue
        cuando = r.get("cuando") or ""
        pct = f" ({r['pct_sobre_la_cartera_txt']})" if r.get("pct_sobre_la_cartera_txt") else ""
        if franja == "pre":
            # El pre se mide contra el MISMO cierre que el post de anoche: ya lo
            # incluye. Dos frases paralelas se leían como una suma (−22 y +22 = 0,
            # cuando el neto era +22). Auditoría 2026-10-15.
            verbo = "viene" if r.get("abierto") else "quedó"
            contra = ("contra ese mismo cierre (incluye lo de la noche)" if fdh.get("post")
                      else "contra el último cierre")
            frase = f"{cuando[:1].upper()}{cuando[1:]}, en el {nombre}, tu cartera {verbo} {r['usd_txt']}{pct} {contra}."
        else:
            # Un CEDEAR se mide desde el cierre de BYMA (en invierno, una hora antes
            # que el de NY): decir «el cierre de la rueda» a secas era falso para él.
            contra = ("contra el cierre de la rueda (el de BYMA para tus CEDEARs y acciones argentinas)"
                      if r.get("anticipo_usd_txt") else "contra el cierre de la rueda")
            frase = (f"{cuando[:1].upper()}{cuando[1:]}, en el {nombre}, tu cartera se movió "
                     f"{r['usd_txt']}{pct} {contra}.")
        top = [a for a in (r.get("activos") or []) if a.get("usd")][:3]
        if top:
            # NVDA en un broker de EE.UU. y el CEDEAR de NVDA son dos renglones con
            # dos % distintos: sin decir cuál es cuál se leía «NVDA (+3,50%) y NVDA
            # (+6,70%)» (auditoría 2026-10-15).
            repetidos = {a["asset"] for a in top if sum(b["asset"] == a["asset"] for b in top) > 1}
            papel = {"eeuu": "CEDEAR, ", "adr": "en BYMA, ", "propio": "en EE.UU., "}
            nombres = [f"{a['asset']} ({papel.get(a.get('via'), '') if a['asset'] in repetidos else ''}"
                       f"{a['pct_txt']})" for a in top]
            unidos = nombres[0] if len(nombres) == 1 else ", ".join(nombres[:-1]) + " y " + nombres[-1]
            frase += f" Lo que más pesó: {unidos}."
        lineas.append(frase)
        hay_anticipo = hay_anticipo or bool(r.get("anticipo_usd_txt"))
    if not lineas:
        return {}
    nota = ("Los CEDEARs y las acciones argentinas siguen a su acción en Nueva York desde que "
            "cerró BYMA; en pesos también pesa lo que haga el dólar CCL." if hay_anticipo else "")
    return {"lineas": lineas, "nota": nota}


def send_reengagement(*, to: str, user_name: str = "") -> bool:
    """Re-engagement para usuarios verificados que se registraron pero casi no
    cargaron nada (≤1 operación). Tono lite, sin presión. Replies → soporte@.

    Formato deliberadamente PLANO — sin header con logo, sin botón grande, un
    solo link de texto, alto ratio texto/markup — para caer en la pestaña
    Principal de Gmail y no en Promociones. Los mails con pinta de "mailing"
    (banner de imagen + CTA de color) tabulan a Promociones; un mail que parece
    escrito 1-a-1 entra a Principal. Por eso NO usamos _wrap_html acá (ese
    wrapper agrega el header dark con logo + footer = señales de promo).

    El link apunta a la home (APP_URL), no a una sub-ruta: es la entrada más
    confiable para un click "en frío" (no logueado) y un dominio pelado se lee
    menos spammy que un deep-link."""
    safe_name = html.escape((user_name or "").strip())
    greeting_html = f"Hola {safe_name}," if safe_name else "Hola,"
    greeting_text = f"Hola {(user_name or '').strip()}," if (user_name or "").strip() else "Hola,"
    subject = "Tu historial en Rendi, cuando quieras"
    body_html = (
        '<div style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\','
        'Helvetica,Arial,sans-serif;font-size:15px;line-height:1.65;color:#1a1f2e;">'
        f'<p style="margin:0 0 14px;">{greeting_html} vimos que todavía no importaste '
        'tu historial — sin apuro, sabemos que esas cosas quedan para después.</p>'
        '<p style="margin:0 0 14px;">Por si no lo sabías: podés cargar operación por '
        'operación o, más rápido, subir un CSV de movimientos de tu broker (Cocos, IOL, '
        'Binance, Schwab) y Rendi te reconstruye la cartera entera en segundos.</p>'
        '<p style="margin:0 0 14px;">Podés ver cómo hacerlo en Importar CSV → Nueva '
        'importación → Export de mi broker → seleccionás el broker que usás. Después de '
        'importar se ve el valor de Rendi: tu P&amp;L real en dólares, métricas sobre tu '
        'forma de operar y más.</p>'
        f'<p style="margin:0 0 14px;">Cuando tengas un rato, entrás en '
        f'<a href="{APP_URL}" style="color:#5b4ddb;">rendi.finance</a> y lo importás.</p>'
        '<p style="margin:0 0 14px;">Y si te trabás en algo, respondé este mail y te '
        'damos una mano.</p>'
        '<p style="margin:18px 0 0;">— Rendi</p>'
        '</div>'
    )
    text = (
        f"{greeting_text} vimos que todavía no importaste tu historial — sin apuro, "
        "sabemos que esas cosas quedan para después.\n\n"
        "Por si no lo sabías: podés cargar operación por operación o, más rápido, "
        "subir un CSV de movimientos de tu broker (Cocos, IOL, Binance, Schwab) y "
        "Rendi te reconstruye la cartera entera en segundos.\n\n"
        "Podés ver cómo hacerlo en Importar CSV → Nueva importación → Export de mi "
        "broker → seleccionás el broker que usás. Después de importar se ve el valor "
        "de Rendi: tu P&L real en dólares, métricas sobre tu forma de operar y más.\n\n"
        f"Cuando tengas un rato, entrás en {APP_URL} y lo importás.\n\n"
        "Y si te trabás en algo, respondé este mail y te damos una mano.\n\n"
        "— Rendi"
    )
    return _send(to, subject, body_html, text, from_addr=_from_support())


# Un párrafo que es SÓLO la dirección de una imagen de rendi.finance se muestra
# como imagen. Sólo de nuestro dominio: una imagen de otro sitio le avisa a ese
# sitio quién abrió el mail, y la pueden cambiar después de mandado.
_IMAGEN_PROPIA = re.compile(
    re.escape(APP_URL) + r"/[A-Za-z0-9._/-]+\.(?:png|jpe?g|gif|webp)", re.IGNORECASE)


def _custom_body_to_html(body: str) -> str:
    """Texto plano del admin → HTML: escapa, párrafos por doble salto de línea,
    <br> por salto simple, y auto-linkea URLs http(s). El admin escribe texto, no
    HTML (evita romper el mail con markup accidental). Un renglón que es sólo
    la dirección de una imagen de rendi.finance va como imagen (_IMAGEN_PROPIA)."""
    import re as _re

    def _renglon(linea: str) -> str:
        if _IMAGEN_PROPIA.fullmatch(linea.strip()):
            return (f'<img src="{html.escape(linea.strip())}" alt="" '
                    'style="display:block;width:100%;max-width:100%;height:auto;border:0;'
                    'border-radius:8px;margin:8px 0;">')
        esc = html.escape(linea)
        return _re.sub(r'(https?://[^\s<]+)',
                       r'<a href="\1" style="color:#5b4ddb;">\1</a>', esc)

    out = []
    for para in body.split("\n\n"):
        esc = "<br>".join(_renglon(l) for l in para.strip().split("\n"))
        if esc:
            out.append(f'<p style="margin:0 0 14px;">{esc}</p>')
    return "".join(out)


def send_custom(*, to: str, user_name: str = "", subject: str, body: str,
                branded: bool = True) -> bool:
    """Email CUSTOM que el admin escribe (broadcast). `body` = texto plano (párrafos
    separados por línea en blanco). `{nombre}` en el asunto/cuerpo se reemplaza por el
    nombre del user (vacío si no tiene). Si `branded`, se envuelve en el template de
    Rendi (header + footer); si no, va plano (mejor para caer en Principal de Gmail).
    Replies → soporte@ (el user puede responder y le llega al equipo)."""
    name = (user_name or "").strip()
    def _pers(s: str) -> str:
        return (s or "").replace("{nombre}", name).replace("{name}", name)
    subject = _pers(subject).strip() or "Rendi"
    body = _pers(body)
    inner = (
        '<div style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\','
        'Helvetica,Arial,sans-serif;font-size:15px;line-height:1.65;color:#1a1f2e;">'
        + _custom_body_to_html(body) +
        '</div>'
    )
    html_body = _wrap_html(inner) if branded else inner
    return _send(to, subject, html_body, body, from_addr=_from_support(),
                 reply_to="soporte@rendi.finance")


# El aviso de los cambios en la política de privacidad del 06/11/2026. La
# política (§14) promete avisar por mail los cambios importantes, y éste lo es:
# decía que Rendi no usaba el píxel de Meta ni Google Analytics, y los usa. Es un
# AVISO DE SERVICIO, no un promocional: le llega también a quien se dio de baja
# de los promocionales (ver main.admin_email_aviso_privacidad). Por eso el texto
# está fijo acá y no se escribe en el panel: el panel no puede mandar otra cosa
# por este camino. `{saludo}` y `{baja}` los completa send_aviso_privacidad.
AVISO_PRIVACIDAD_ASUNTO = "Actualizamos la política de privacidad de Rendi"
AVISO_PRIVACIDAD_CUERPO = """{saludo}

Te escribo para contarte que actualizamos la Política de Privacidad de Rendi.

Lo primero, que es lo más importante: los datos de tu cartera (lo que tenés, los montos, tus operaciones) no se usan para publicidad. No se usaban antes y no se usan ahora.

Lo que cambió es que la política ahora cuenta bien tres cosas que antes no explicaba como correspondía:

1. Para saber cuánta gente entra a rendi.finance y de dónde llega, usamos Google Analytics.

2. Para medir si nuestros anuncios en Facebook e Instagram traen gente, usamos el píxel de Meta. Con eso, Meta también puede mostrarles anuncios de Rendi a quienes ya visitaron el sitio.

3. Podemos pasarle a Meta una lista con el email y el nombre de quienes tienen cuenta en Rendi, para mostrarles anuncios de Rendi o para no mostrárselos. Meta la recibe cifrada y la usa sólo para eso.

Google Analytics y el píxel de Meta no reciben tu email, tu nombre ni los montos u operaciones de tu cartera.

Si no querés estar en esa lista de Meta (ni recibir nuestros mails promocionales), entrá acá: {baja}

La política completa está en https://rendi.finance/privacidad. Si tenés cualquier duda, respondé este mail.

Nicolás — Rendi

Este mail no es publicidad: es un aviso sobre tus datos, y por eso les llega a todos los que tienen cuenta, también a quienes se dieron de baja de los mails promocionales."""


def send_aviso_privacidad(*, to: str, user_name: str = "", baja_url: str) -> bool:
    """El aviso de los cambios en la política de privacidad (arriba). Plano, como
    los mails escritos uno a uno, para que caiga en Principal. `baja_url` es el
    link de baja de ESE destinatario: lo saca de los promocionales y de la lista
    para los anuncios de Meta. Replies → soporte@."""
    nombre = (user_name or "").strip()
    cuerpo = (AVISO_PRIVACIDAD_CUERPO
              .replace("{baja}", baja_url)
              .replace("{saludo}", f"Hola {nombre}," if nombre else "Hola,"))
    return send_custom(to=to, user_name="", subject=AVISO_PRIVACIDAD_ASUNTO,
                       body=cuerpo, branded=False)


def send_gift_plan_history(*, to: str, user_name: str = "", plan_label: str = "Pro") -> bool:
    """Campaña: avisar a usuarios con ≤1 operación que les regalamos un mes de
    Pro/Plus (ya otorgado por separado vía grant-comp) y empujarlos a cargar su
    historial para que lo aprovechen — el valor de Rendi recién aparece con los
    movimientos cargados.

    Mismo formato PLANO que send_reengagement (sin _wrap_html, un solo link de
    texto) para caer en la pestaña Principal de Gmail y no en Promociones: un
    mail con pinta de escrito 1-a-1 entra a Principal; uno con banner + CTA de
    color tabula a Promociones. Replies → soporte@."""
    safe_name = html.escape((user_name or "").strip())
    greeting_html = f"Hola {safe_name}," if safe_name else "Hola,"
    greeting_text = f"Hola {(user_name or '').strip()}," if (user_name or "").strip() else "Hola,"
    subject = f"Te regalamos un mes de Rendi {plan_label}"
    body_html = (
        '<div style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\','
        'Helvetica,Arial,sans-serif;font-size:15px;line-height:1.65;color:#1a1f2e;">'
        f'<p style="margin:0 0 14px;">{greeting_html} te activamos <b>un mes de Rendi '
        f'{plan_label} sin costo</b> para que pruebes la app a fondo. Ya lo tenés en tu cuenta, '
        'no tenés que hacer nada para activarlo.</p>'
        '<p style="margin:0 0 14px;">Para aprovecharlo, lo mejor es cargar tu historial cuanto '
        'antes: el valor de Rendi —tu P&amp;L real en dólares, tu rendimiento contra la inflación '
        'y el S&amp;P 500, y las métricas sobre cómo operás— recién aparece cuando están tus '
        'movimientos cargados.</p>'
        '<p style="margin:0 0 14px;">La forma más rápida es subir el CSV de movimientos de tu '
        'broker (Cocos, IOL, Binance, Schwab) y Rendi reconstruye la cartera entera en segundos. '
        'También podés cargar a mano si preferís.</p>'
        f'<p style="margin:0 0 14px;">Entrá a <a href="{APP_URL}" style="color:#5b4ddb;">'
        'rendi.finance</a> e importá tu historial así no se te pasa el mes de '
        f'{plan_label} sin sacarle el jugo.</p>'
        '<p style="margin:0 0 14px;">Y si te trabás en algo, respondé este mail y te damos una mano.</p>'
        '<p style="margin:18px 0 0;">— Rendi</p>'
        '</div>'
    )
    text = (
        f"{greeting_text} te activamos un mes de Rendi {plan_label} sin costo para que pruebes "
        "la app a fondo. Ya lo tenés en tu cuenta, no tenés que hacer nada para activarlo.\n\n"
        "Para aprovecharlo, lo mejor es cargar tu historial cuanto antes: el valor de Rendi "
        "—tu P&L real en dólares, tu rendimiento contra la inflación y el S&P 500, y las "
        "métricas sobre cómo operás— recién aparece cuando están tus movimientos cargados.\n\n"
        "La forma más rápida es subir el CSV de movimientos de tu broker (Cocos, IOL, Binance, "
        "Schwab) y Rendi reconstruye la cartera entera en segundos. También podés cargar a mano.\n\n"
        f"Entrá a {APP_URL} e importá tu historial así no se te pasa el mes de {plan_label} "
        "sin sacarle el jugo.\n\n"
        "Y si te trabás en algo, respondé este mail y te damos una mano.\n\n"
        "— Rendi"
    )
    return _send(to, subject, body_html, text, from_addr=_from_support())


# ─── Campaña: pedirle opinión a quien está en la prueba ─────────────────────

_TITULOS = frozenset({"dr", "dra", "lic", "ing", "cr", "cra", "cdor", "cdora",
                      "sr", "sra", "srta", "prof", "arq", "esc",
                      "doctor", "doctora", "licenciado", "licenciada", "ingeniero",
                      "ingeniera", "contador", "contadora", "abogado", "abogada",
                      "arquitecto", "arquitecta", "profesor", "profesora",
                      "señor", "señora", "señorita"})
# Signos que la gente pone alrededor del nombre ("(Nico)", "Fede!", "«Ana»").
_SIGNOS_BORDE = ".,;:!?¡¿()[]{}\"'«»“”‘’"
# Arranque de apellido compuesto ("de la Fuente"): saludar "Hola De," es peor
# que no saludar por nombre.
_PARTICULAS = frozenset({"de", "del", "la", "las", "los", "da", "di", "van", "von"})


def nombre_de_pila(nombre) -> str:
    """El nombre con el que se saluda a alguien en un mail personal, o "" si lo
    que escribió no sirve para saludar (y entonces el mail dice "Hola," a secas).

    `users.name` es texto libre del registro: "Lucía", "Lucía Gómez", "lucia",
    "LUCIA GOMEZ", "nico_2004", un email entero. Un mail firmado por una persona
    que arranca "Hola Lucía Gómez," o "Hola nico_2004," se lee como una planilla,
    que es justo lo que el mail no quiere parecer.

      · Se queda con la PRIMERA palabra. "Juan Pablo" queda "Juan": es el costo
        aceptado, porque desde afuera no se distingue de "Juan Pérez".
      · Si viene todo en minúscula o todo en mayúscula, la acomoda ("lucia" →
        "Lucia"). Si mezcla, la respeta: "McKenzie" no se toca.
      · Si parece un usuario o un email (lleva @, números o _), o es una sola
        letra, o no tiene letras, devuelve "": mejor sin nombre que con uno raro.
      · Si arranca con un título ("Dr. Pérez", "Lic. Gómez") o con una
        partícula de apellido ("de la Fuente") también devuelve "": lo que
        sigue es el apellido, y "Hola Dr," no es un saludo.
      · Con una coma entre dos partes ("Gómez, Lucía" o "Lucía, Gómez") no
        se sabe cuál es el nombre: devuelve "". Llamar a alguien por el
        apellido es peor que no nombrarlo.
      · Una abreviatura con punto seguida de otra palabra ("Ma. Laura"), "Mª"
        o un usuario con punto ("nico.pussetto") también devuelven "".
    """
    texto = " ".join(str(nombre or "").split())
    if "," in texto:
        antes, _, despues = texto.partition(",")
        if antes.strip() and despues.strip():
            return ""
        texto = (antes.strip() or despues.strip())
    if not texto:
        return ""
    palabras = texto.split(" ")
    cruda = palabras[0]
    primera = cruda.strip(_SIGNOS_BORDE)
    if primera.lower() in _TITULOS or primera.lower() in _PARTICULAS:
        return ""
    # Abreviatura con punto ANTES de otra palabra ("Ma. Laura", "Jo. Pérez"):
    # "Hola Ma," es peor que "Hola,". Sola ("Ana.") es un nombre con un punto
    # de más.
    if cruda.rstrip(_SIGNOS_BORDE.replace(".", "")).endswith(".") \
            and len(primera) <= 3 and len(palabras) > 1:
        return ""
    if (len(primera) < 2 or len(primera) > 24
            or any(c.isdigit() or c in "@_.ªº" for c in primera)
            or not any(c.isalpha() for c in primera)):
        return ""
    if primera.islower() or primera.isupper():
        primera = "-".join(p[:1].upper() + p[1:].lower() for p in primera.split("-"))
    return primera


def feedback_prueba_contenido(user_name: str = "", reenvio: bool = False,
                              nombre_literal: Optional[str] = None) -> tuple:
    """(asunto, html, texto) del mail "¿qué te está pareciendo Rendi?".

    Separado del envío para que el panel de admin muestre EXACTAMENTE lo que va
    a llegar: si la vista previa tuviera su propia copia del texto, alcanzaría
    con corregir una para que el panel muestre un mail y se mande otro.

    Formato PLANO, igual que send_reengagement: sin header con logo ni botón de
    color, para caer en la pestaña Principal de Gmail y no en Promociones. Un
    pedido de opinión que parece un mailing no lo contesta nadie.

    Firma personal (regla del brand kit): el mail pide una respuesta, y se
    contesta a una persona, no a una marca.

    `reenvio=True` es el de "Volver a mandar": misma pregunta, otra apertura. Un
    mail idéntico al de hace unos días delata que salió de un botón —justo lo
    contrario de "lo leo yo"— y el que no contestó la primera vez tampoco va a
    contestar la copia. Mismo asunto a propósito: Gmail lo junta en la misma
    conversación, debajo del primero, que es donde tiene sentido. La apertura
    NO afirma "te escribí": si un envío anterior quedó marcado sin salir (un
    reinicio a mitad de camino), esa frase sería mentira.

    `nombre_literal` es sólo para la vista previa del panel: pone "(nombre)"
    tal cual, sin pasarlo por nombre_de_pila."""
    nombre = nombre_literal if nombre_literal is not None else nombre_de_pila(user_name)
    saludo_html = f"Hola {html.escape(nombre)}," if nombre else "Hola,"
    saludo_txt = f"Hola {nombre}," if nombre else "Hola,"
    asunto = "¿Qué te está pareciendo Rendi?"
    if reenvio:
        apertura = ("ya llevás un tiempo usando Rendi y quería saber cómo lo "
                    "estás viendo ahora, con más días encima: ¿qué te está "
                    "pareciendo?")
    else:
        apertura = ("estás probando Rendi estos días y quería preguntarte, sin "
                    "vueltas: ¿qué te está pareciendo?")
    preguntas = (
        "¿Qué es lo que más te sirvió hasta ahora?",
        "¿Hubo algo que te confundió, que no funcionó o que buscaste y no encontraste?",
        "¿Qué le falta a Rendi para que te sirva de verdad?",
    )
    body_html = (
        '<div style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\','
        'Helvetica,Arial,sans-serif;font-size:15px;line-height:1.65;color:#1a1f2e;">'
        f'<p style="margin:0 0 14px;">{saludo_html} {html.escape(apertura)}</p>'
        '<p style="margin:0 0 14px;">Rendi lo hacemos un equipo chico, y lo que nos '
        'cuentan los que lo están probando es lo que decide qué arreglamos y qué '
        'hacemos después. No hace falta que sea largo: con una línea alcanza. Si te '
        'sirve de guía:</p>'
        '<ul style="margin:0 0 14px;padding-left:20px;">'
        + "".join(f'<li style="margin:0 0 6px;">{html.escape(p)}</li>' for p in preguntas)
        + '</ul>'
        '<p style="margin:0 0 14px;">Respondé este mail y lo leo yo.</p>'
        '<p style="margin:18px 0 0;">Nicolás — Rendi</p>'
        '</div>'
    )
    texto = (
        f"{saludo_txt} {apertura}\n\n"
        "Rendi lo hacemos un equipo chico, y lo que nos cuentan los que lo están "
        "probando es lo que decide qué arreglamos y qué hacemos después. No hace "
        "falta que sea largo: con una línea alcanza. Si te sirve de guía:\n\n"
        + "\n".join(f"- {p}" for p in preguntas)
        + "\n\nRespondé este mail y lo leo yo.\n\n"
        "Nicolás — Rendi"
    )
    return asunto, body_html, texto


def send_trial_feedback(*, to: str, user_name: str = "", reenvio: bool = False) -> bool:
    """Le pregunta a alguien que está en la prueba gratis qué le está pareciendo
    Rendi. Lo dispara a mano el admin (/api/admin/email/feedback-prueba); no lo
    manda ningún cron. Las respuestas van a soporte@. `reenvio` = la versión de
    "Volver a mandar" (ver feedback_prueba_contenido)."""
    asunto, body_html, texto = feedback_prueba_contenido(user_name, reenvio=reenvio)
    return _send(to, asunto, body_html, texto, from_addr=_from_support(),
                 reply_to="soporte@rendi.finance")


# ─── Campaña: cuentas en pausa (terminó la prueba y no eligieron plan) ──────

def reactivar_pausa_contenido(user_name: str = "", *, con_cartera: bool,
                              pausa_desde=None, reenvio: bool = False) -> tuple:
    """(asunto, html, texto) del mail a una cuenta EN PAUSA: se le terminó la
    prueba (o el plan) y no eligió uno, así que no puede entrar.

    Separado del envío, como feedback_prueba_contenido, para que el panel de
    admin muestre EXACTAMENTE el mail de cada persona.

    🔒 Lo que este mail NO dice: nada de lo que hay ADENTRO de la cartera —ni
    activos, ni montos, ni cuántos brokers o movimientos—. La Política de
    Privacidad promete que los datos de cartera se usan "exclusivamente para
    prestarte el servicio" y "no para publicidad", y este mail es para que
    alguien que no paga vuelva a pagar. Además un mail viaja y se queda en
    una bandeja que puede ver otro. Decidido por Nico el 2026-10-21.

    Lo personalizado:
      · `user_name` → el saludo (nombre_de_pila: "Hola," a secas si no sirve).
      · `pausa_desde` (date, día argentino) → "está en pausa desde el 3 de
        octubre". Sin fecha, la frase la omite antes que inventarla.
      · `con_cartera` (¿cargó algo?) → cuál de los dos mails:
          · con cartera: lo suyo sigue guardado, entra donde lo dejó.
          · sin cartera: no hay nada guardado que ofrecerle, así que pregunta
            qué pasó — es la única forma de saber por qué no convirtió — y de
            paso cuenta que importar es un archivo. No dice "vi que no
            cargaste nada": suena a que alguien miró su cuenta.

    Formato PLANO y firma personal, igual que el de feedback: un mail con
    pinta de escrito 1-a-1 cae en Principal y se contesta.

    `reenvio=True` es para quien ya lo recibió: misma idea, otra apertura (un
    mail idéntico delata el botón). Mismo asunto, para que Gmail los junte.
    No dice "te escribí": la marca de envío puede existir sin que haya salido."""
    nombre = nombre_de_pila(user_name)
    saludo = f"Hola {nombre}," if nombre else "Hola,"
    desde = ""
    if pausa_desde:
        from fechas import fecha_legible
        desde = f" desde el {fecha_legible(pausa_desde)}"
    planes_txt = "rendi.finance/planes"
    planes_html = f'<a href="{_TRIAL_URL}" style="color:#5b4ddb;">{planes_txt}</a>'

    if con_cartera:
        asunto = "Tu cartera sigue guardada en Rendi"
        if reenvio:
            apertura = (f"un recordatorio corto: tu cuenta de Rendi sigue en pausa{desde}, "
                        "y todo lo que cargaste sigue guardado, sin tocar.")
        else:
            apertura = (f"tu cuenta de Rendi está en pausa{desde}. Lo que cargaste no se "
                        "borró: está todo guardado, tal cual lo dejaste.")
        parrafos = [
            "Elegís un plan y entrás justo donde lo dejaste, con tu cartera valuada a "
            "precios de hoy. No hay que importar nada de nuevo.",
            ("Los planes están en ", ""),
            "Y si algo te frenó —el precio, algo que no funcionó o algo que te faltó—, "
            "respondé este mail y contame. Lo leo yo, y es lo que decide qué arreglamos "
            "primero.",
        ]
    else:
        asunto = "Una pregunta corta sobre Rendi"
        if reenvio:
            apertura = (f"un recordatorio corto: tu cuenta de Rendi sigue en pausa{desde}, "
                        "y me sigue sirviendo saber qué pasó.")
        else:
            apertura = (f"tu cuenta de Rendi está en pausa{desde}, y me gustaría saber "
                        "qué pasó.")
        parrafos = [
            "¿No tuviste tiempo, no encontraste cómo importar tus movimientos, o Rendi no "
            "era lo que buscabas? Con una línea de respuesta alcanza, y lo leo yo.",
            "Por si fue lo segundo: con el archivo de movimientos que te da tu broker "
            "(Cocos, IOL, Balanz, Bull Market, PPI y otros), Rendi arma tu cartera sola y "
            "te muestra tu rendimiento real en dólares.",
            ("Si querés volver, elegís un plan en ", " y arrancás de ahí."),
        ]

    # Un párrafo en tupla es el que lleva el link a los planes: (antes, después).
    def _p_html(p):
        if isinstance(p, tuple):
            return f"{html.escape(p[0])}{planes_html}{html.escape(p[1])}"
        return html.escape(p)

    def _p_txt(p):
        return f"{p[0]}{_TRIAL_URL}{p[1]}" if isinstance(p, tuple) else p

    estilo_p = 'style="margin:0 0 14px;"'
    body_html = (
        '<div style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\','
        'Helvetica,Arial,sans-serif;font-size:15px;line-height:1.65;color:#1a1f2e;">'
        f'<p {estilo_p}>{html.escape(saludo)} {html.escape(apertura)}</p>'
        + "".join(f'<p {estilo_p}>{_p_html(p)}</p>' for p in parrafos)
        + '<p style="margin:18px 0 0;">Nicolás — Rendi</p>'
        '</div>'
    )
    texto = (f"{saludo} {apertura}\n\n"
             + "\n\n".join(_p_txt(p) for p in parrafos)
             + "\n\nNicolás — Rendi")
    return asunto, body_html, texto


def send_reactivar_pausa(*, to: str, user_name: str = "", con_cartera: bool,
                         pausa_desde=None, reenvio: bool = False) -> bool:
    """Mail a una cuenta en pausa (ver reactivar_pausa_contenido). Lo dispara a
    mano el admin (/api/admin/email/reactivar-pausa); no lo manda ningún cron.
    Las respuestas van a soporte@."""
    asunto, body_html, texto = reactivar_pausa_contenido(
        user_name, con_cartera=con_cartera, pausa_desde=pausa_desde, reenvio=reenvio)
    return _send(to, asunto, body_html, texto, from_addr=_from_support(),
                 reply_to="soporte@rendi.finance")


# ─── Campaña: avisar que la prueba gratis está disponible ───────────────────

# Tres textos para la MISMA campaña. Se manda de a tandas de 50, así que se
# puede mandar una variante por tanda y mirar cuál activa más en el embudo del
# trial (/api/admin/billing/trial-funnel) — sin la tanda no habría con qué
# comparar. Todos en formato PLANO, igual que send_reengagement: un mail con
# pinta de escrito 1-a-1 cae en la pestaña Principal de Gmail; uno con banner y
# botón de color se va a Promociones, que para esto es no existir.
TRIAL_INVITE_VARIANTS = ("directo", "cartera")

# Lo que abre Pro, en la voz del que lo va a usar. Es un ANTICIPO, no el
# catálogo: cuatro cosas concretas convencen más que catorce, y la lista larga
# ya está en /planes. Salen de PRO_FEATURES (frontend/src/data/planCatalog.js)
# — si se agrega algo grande al plan, conviene revisar acá también.
#
# Es una función y no una tupla porque los cupos se leen de los límites
# (`ai.quota.LIMITS`, `ai.plan.PLAN_LIMITS`) al armar el mail: estaban escritos
# a mano ("60 análisis por semana en vez de 1"), y el día que cambie un plan
# la campaña seguiría prometiendo el número de antes.
def _pro_ganchos() -> tuple:
    from ai.quota import LIMITS
    from ai.plan import PLAN_LIMITS
    pro, free = LIMITS["pro"]["analyses_per_week"], LIMITS["free"]["analyses_per_week"]
    brokers = PLAN_LIMITS["pro"]["brokers_max"]
    return (
        "Chat libre con Mervall-E AI: preguntale lo que quieras sobre tu cartera, con "
        "tus números adelante (en Free son 12 preguntas guiadas).",
        f"{pro} análisis por semana en vez de {free}: podés pedirle que mire cada "
        "gráfico y cada sección sin estar cuidando la cuota.",
        ("Todos tus brokers en una sola cartera, sin límite de cuántos conectes."
         if brokers is None else
         f"Hasta {brokers} {'broker' if brokers == 1 else 'brokers'} en una sola cartera."),
        "Se acuerda de lo que le aclarás entre sesiones, así no le repetís tu "
        "situación cada vez.",
    )


def send_trial_invite(*, to: str, user_name: str = "", variant: str = "directo",
                      pro_days: int = 7, plus_days: int = 8, total_days: int = 15) -> bool:
    """Avisa a un usuario Free que YA ESTÁ HABILITADA la prueba gratis de Pro.

    Estructura fija, y sólo cambia la apertura según `variant`:
      1. la prueba ya está disponible  →  2. qué abre Pro (anticipo)
      3. el plazo, sin tarjeta y sin renovación  →  4. el link para activarla

    Que el cuerpo sea compartido no es prolijidad: hace que las tres variantes
    digan lo mismo POR CONSTRUCCIÓN. Cuando cada una tenía su texto entero, una
    podía olvidarse de aclarar que no se pide tarjeta y convertir peor por algo
    que no era el mensaje.

    `variant`: 'directo' (qué es y listo) · 'cartera' (arranca por lo que va a
    ver de SU cartera). Los días vienen de quien llama, que los saca del trial:
    hardcodearlos acá es cómo se termina prometiendo un plazo que ya no existe.
    """
    safe_name = html.escape((user_name or "").strip())
    hi_html = f"Hola {safe_name}," if safe_name else "Hola,"
    hi_text = f"Hola {(user_name or '').strip()}," if (user_name or '').strip() else "Hola,"
    v = variant if variant in TRIAL_INVITE_VARIANTS else "directo"
    activar = f"{APP_URL}/planes"

    # ── 1. la apertura, lo único que cambia ────────────────────────────────
    if v == "cartera":
        subject = "¿Qué te diría Rendi si viera toda tu cartera?"
        ap = ("ahora podés probar el plan Pro gratis dentro de Rendi, y es la forma "
              "de que Rendi deje de mostrarte números y te empiece a decir qué está "
              "pasando con tu plata.")
    else:  # 'directo' — el default
        subject = "Ahora podés probar Rendi Pro gratis"
        ap = "ahora podés probar el plan Pro gratis dentro de Rendi."
    ap_html, ap_text = f"{hi_html} {ap}", f"{hi_text} {ap}"

    # ── 2-4. el cuerpo, igual para las dos ─────────────────────────────────
    ganchos = _pro_ganchos()
    ganchos_html = "".join(
        f'<li style="margin:0 0 7px;">{g}</li>' for g in ganchos)
    ganchos_text = "\n".join(f"  · {g}" for g in ganchos)
    plazo = (f"Son {total_days} días: los primeros {pro_days} con todo Pro y los "
             f"{plus_days} siguientes con Plus. No pedimos tarjeta y no se renueva "
             "sola — cuando termina, tu cuenta vuelve a Free y no se te cobra nada.")

    body_html = (
        '<div style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\','
        "Helvetica,Arial,sans-serif;font-size:15px;line-height:1.65;color:#1a1f2e;\">"
        f'<p style="margin:0 0 14px;">{ap_html}</p>'
        '<p style="margin:0 0 8px;">Algunas de las cosas que se te abren con Pro:</p>'
        f'<ul style="margin:0 0 14px;padding-left:20px;">{ganchos_html}</ul>'
        f'<p style="margin:0 0 14px;">{plazo}</p>'
        f'<p style="margin:0 0 14px;"><a href="{activar}" style="color:#5b4ddb;">'
        "Activá tu prueba gratis acá</a> — es un botón, tarda un segundo.</p>"
        '<p style="margin:0 0 14px;">Cualquier duda, respondé este mail.</p>'
        '<p style="margin:18px 0 0;">— Rendi</p>'
        "</div>"
    )
    text = (
        f"{ap_text}\n\n"
        "Algunas de las cosas que se te abren con Pro:\n"
        f"{ganchos_text}\n\n"
        f"{plazo}\n\n"
        f"Activá tu prueba gratis acá: {activar}\n"
        "Es un botón, tarda un segundo.\n\n"
        "Cualquier duda, respondé este mail.\n\n"
        "— Rendi"
    )
    return _send(to, subject, body_html, text, from_addr=_from_support())



# ─── Email interno: alerta al equipo por cada signup real (primeros N) ───────

def send_new_signup_admin(*, to: str, new_user_email: str,
                          new_user_name: Optional[str], count: int) -> bool:
    """Aviso INTERNO al equipo cuando un usuario nuevo completa el registro
    (verifica su email). Pensado para los primeros usuarios — reachout temprano.
    Best-effort, no afecta el flujo del user.

    SECURITY: name/email son user-controlled → se escapan antes de ir al HTML
    para evitar inyección de markup en el inbox del admin."""
    # El `to` es el admin (real), pero si el usuario nuevo es de un dominio de
    # prueba (reset-*/verify-*@rendi.test), no avisamos: es data de test, no un
    # signup real. (El guard de _send no lo cubre porque `to` no es de test.)
    if _is_test_address(new_user_email):
        return False
    name = new_user_name or new_user_email.split("@")[0]
    safe_name = html.escape(name)
    safe_email = html.escape(new_user_email)
    subject = f"Rendi · nuevo usuario #{count}: {new_user_email}"
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Nuevo registro #{count}</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Un usuario nuevo se registró y verificó su email en Rendi.
      </p>
      <table cellpadding="0" cellspacing="0" border="0" style="width:100%;font-size:14px;color:#374151;margin:0 0 20px;">
        <tr><td style="padding:6px 0;color:#6b7280;width:90px;">Nombre</td><td style="padding:6px 0;font-weight:600;">{safe_name}</td></tr>
        <tr><td style="padding:6px 0;color:#6b7280;">Email</td><td style="padding:6px 0;font-weight:600;">{safe_email}</td></tr>
        <tr><td style="padding:6px 0;color:#6b7280;">Número</td><td style="padding:6px 0;font-weight:600;">#{count}</td></tr>
      </table>
      <p style="font-size:14px;line-height:1.6;color:#6b7280;margin:0;">
        Buen momento para un saludo o pedirle feedback.
      </p>
    """
    text = (
        f"Nuevo registro #{count} en Rendi\n\n"
        f"Nombre: {name}\n"
        f"Email:  {new_user_email}\n"
        f"Número: #{count}\n\n"
        "Buen momento para un saludo o pedirle feedback.\n"
    )
    return _send(to, subject, _wrap_html(body_html), text,
                 from_addr=_from_noreply())


# ─── Email interno: alerta al admin por cada CAMBIO DE PLAN ──────────────────

def _tier_label(tier: Optional[str]) -> str:
    """Normaliza el tier a una etiqueta legible: plus/pro/advisor por su nombre
    (`_NOMBRES_DE_PLAN`); NULL / '' / 'free' / cualquier valor desconocido →
    'Free' (es el estado por defecto del usuario).

    OJO: distinto de _plan_label (más arriba), que asume plus/pro y devuelve
    'Pro' por defecto. Acá necesitamos manejar 'free'/None → 'Free'."""
    t = (tier or "").strip().lower()
    return _NOMBRES_DE_PLAN.get(t, "Free")


# Etiqueta legible del origen del cambio (lo que disparó la transición).
_PLAN_CHANGE_SOURCES = {
    "payment":              "Pago (Rebill)",
    "plan_change":          "Cambio de plan",
    "credit_expired":       "Vencimiento de crédito",
    "cancellation_expired": "Cancelación · fin de período",
    "admin_grant":          "Otorgado por admin",
    "admin_restore":        "Restaurado por admin",
}


def send_plan_change_admin(*, user_email: str, old_plan: Optional[str],
                           new_plan: Optional[str], source: str,
                           user_name: Optional[str] = None,
                           amount_usd: Optional[float] = None) -> bool:
    """Aviso INTERNO al admin cuando un usuario CAMBIA de plan (free/plus/pro/asesor).

    Cubre todas las transiciones: pago de Plus/Pro (free→pago), upgrade/downgrade
    plus↔pro, baja a Free (vencimiento de crédito o fin de período por
    cancelación) y cambios hechos por el admin (grant/restore).

    Destinatario: ADMIN_NOTIFY_EMAIL (el mismo que el aviso de nuevo signup).

    Idempotencia barata: si old==new (normalizados a etiqueta) NO manda. Esto
    deduplica reintentos del webhook de Rebill — en el 2º intento el tier ya
    quedó cambiado, así que old==new y no se reenvía.

    SECURITY: email/name son user-controlled → html.escape antes del HTML, para
    evitar inyección de markup en el inbox del admin. Best-effort: no afecta
    ningún flujo de billing.
    """
    old_label = _tier_label(old_plan)
    new_label = _tier_label(new_plan)
    if old_label == new_label:
        return False  # no hubo cambio real de tier (o reintento de webhook)
    # No avisar por usuarios de dominio de prueba (reset-*/verify-*@rendi.test).
    # Igual que send_new_signup_admin: el guard de _send no lo cubre porque el
    # `to` (admin) no es de test.
    if _is_test_address(user_email):
        return False
    # Mismo default que el aviso de signup (main.py): si ADMIN_NOTIFY_EMAIL no
    # está seteada en el env, cae a soporte@rendi.finance. Sin esto, cuando la
    # env var no estaba, el signup llegaba (usa el default) pero este mail
    # quedaba con destinatario vacío y nunca salía.
    to = (os.environ.get("ADMIN_NOTIFY_EMAIL") or "soporte@rendi.finance").strip()
    if not to:
        return False

    safe_name = html.escape(user_name or user_email.split("@")[0])
    safe_email = html.escape(user_email)
    source_label = _PLAN_CHANGE_SOURCES.get(source, source)
    safe_source = html.escape(source_label)

    amount_row = ""
    amount_text = ""
    if amount_usd:
        try:
            safe_amount = html.escape(f"USD {fmt_num(float(amount_usd), 2)}")
            amount_row = (
                f'<tr><td style="padding:6px 0;color:#6b7280;">Monto</td>'
                f'<td style="padding:6px 0;font-weight:600;">{safe_amount}</td></tr>'
            )
            amount_text = f"Monto:  USD {fmt_num(float(amount_usd), 2)}\n"
        except (TypeError, ValueError):
            pass

    subject = f"Rendi · cambio de plan: {old_label} → {new_label} ({user_email})"
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Cambio de plan</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Un usuario cambió de plan en Rendi: <strong>{old_label} → {new_label}</strong>.
      </p>
      <table cellpadding="0" cellspacing="0" border="0" style="width:100%;font-size:14px;color:#374151;margin:0 0 20px;">
        <tr><td style="padding:6px 0;color:#6b7280;width:90px;">Usuario</td><td style="padding:6px 0;font-weight:600;">{safe_name}</td></tr>
        <tr><td style="padding:6px 0;color:#6b7280;">Email</td><td style="padding:6px 0;font-weight:600;">{safe_email}</td></tr>
        <tr><td style="padding:6px 0;color:#6b7280;">Cambio</td><td style="padding:6px 0;font-weight:600;">{old_label} → {new_label}</td></tr>
        <tr><td style="padding:6px 0;color:#6b7280;">Origen</td><td style="padding:6px 0;font-weight:600;">{safe_source}</td></tr>
        {amount_row}
      </table>
    """
    text = (
        f"Cambio de plan en Rendi\n\n"
        f"Usuario: {user_name or user_email.split('@')[0]}\n"
        f"Email:   {user_email}\n"
        f"Cambio:  {old_label} -> {new_label}\n"
        f"Origen:  {source_label}\n"
        f"{amount_text}"
    )
    return _send(to, subject, _wrap_html(body_html), text,
                 from_addr=_from_noreply())


def send_trials_ended_admin(*, emails_list: list) -> bool:
    """Aviso INTERNO: "N pruebas gratis terminaron hoy", UNO por corrida del cron.

    Antes cada prueba que se apagaba sola salía por send_plan_change_admin, es
    decir un mail por usuario y con la misma cara que una baja real. Con
    volumen, la señal que importa —alguien que PAGABA y se fue— quedaba
    enterrada entre pruebas venciendo. Agregado se sigue viendo el volumen del
    trial sin que compita con el churn de verdad.

    SECURITY: los emails son user-controlled → html.escape antes del HTML."""
    limpios = [e for e in (emails_list or []) if e and not _is_test_address(e)]
    if not limpios:
        return False
    to = (os.environ.get("ADMIN_NOTIFY_EMAIL") or "soporte@rendi.finance").strip()
    if not to:
        return False
    n = len(limpios)
    # Sin el número de días: decía "la prueba de 15 días" con la prueba ya en
    # 20, y desde el paso a 15+15 conviven en el mismo aviso pruebas de 20 y de
    # 30 días. Y "pasaron a Free" estaba mal: las cuentas nuevas quedan en
    # pausa (no tienen plan gratis).
    plural = "prueba gratis terminó" if n == 1 else "pruebas gratis terminaron"
    subject = f"Rendi · {n} {plural}"
    filas = "".join(
        f'<tr><td style="padding:4px 0;font-size:14px;color:#374151;">{html.escape(e)}</td></tr>'
        for e in limpios
    )
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">{n} {plural}</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Se les terminó la prueba gratis sin que eligieran un plan.
        Las cuentas que ya existían antes de la prueba pasaron a Free; las que
        nacieron sin plan gratis quedaron en pausa hasta que elijan uno. No son
        bajas: nunca pagaron. El mail de cierre les llega por su propia secuencia.
      </p>
      <table cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0 0 20px;">{filas}</table>
    """
    text = (f"{n} {plural} en Rendi (sin elegir plan: a Free las viejas, "
            f"en pausa las nuevas)\n\n"
            + "\n".join(limpios) + "\n")
    return _send(to, subject, _wrap_html(body_html), text,
                 from_addr=_from_noreply())


# ─── Aviso INTERNO: cuentas cuyos días no cierran con lo que pagaron ────────

_VIGIA_MOTIVOS = {
    "cobro_repetido": "un aviso de Rebill se contó como cobro más de una vez",
    "sin_explicacion": "tiene más días de los que explica su historial",
    "sin_registro": "tiene plan vigente sin ningún renglón en su historial",
}


def send_vigia_dias_admin(*, hallazgos: list) -> bool:
    """Aviso INTERNO del vigía de días (`billing.vigia_dias`): las cuentas con
    plan vigente que vencen más tarde de lo que su historial de cobros explica.

    Sale todas las noches mientras la lista no esté vacía: es un pendiente que
    tiene que decidirse (corregir o dejar como está, desde /admin), no un
    parte informativo. Ver el docstring del módulo para el porqué.

    SECURITY: email, nombre y notas los escribe gente o Rebill → html.escape."""
    if not hallazgos:
        return False
    to = (os.environ.get("ADMIN_NOTIFY_EMAIL") or "soporte@rendi.finance").strip()
    if not to:
        return False
    n = len(hallazgos)
    cuentas = "cuenta tiene" if n == 1 else "cuentas tienen"
    subject = f"Rendi · {n} {cuentas} días de plan que no cierran con lo pagado"

    def _dia(iso):
        s = str(iso or "")[:10]
        return f"{s[8:10]}/{s[5:7]}/{s[0:4]}" if len(s) == 10 else "—"

    filas_html, filas_txt = [], []
    for h in hallazgos:
        quien = html.escape(f"{h.get('name') or ''} · {h.get('email') or ''} (id {h.get('id')})")
        motivo = _VIGIA_MOTIVOS.get(h.get("motivo"), h.get("motivo") or "")
        deberia = _dia(h.get("deberia_vencer")) if h.get("deberia_vencer") else "sin dato"
        rep = "".join(
            f'<li>{html.escape(r["fecha"])}: +{r["dias"]} días, '
            f'{r["dias_despues_del_anterior"]} días después del cobro anterior</li>'
            for r in h.get("repetidos") or [])
        filas_html.append(f"""
          <tr><td style="padding:10px 0;border-top:1px solid #E5E7EB;font-size:14px;color:#374151;line-height:1.5;">
            <b>{quien}</b><br>
            Plan {html.escape(str(h.get('plan') or ''))} · vence {_dia(h.get('vence'))} ·
            según lo que pagó, {deberia} · <b>{h.get('dias_de_mas')} días de más</b><br>
            <span style="color:#6B7280;">{html.escape(motivo)}</span>
            {f'<ul style="margin:4px 0 0;padding-left:18px;color:#6B7280;">{rep}</ul>' if rep else ''}
          </td></tr>""")
        filas_txt.append(
            f"- {h.get('name') or ''} {h.get('email') or ''} (id {h.get('id')}): "
            f"vence {_dia(h.get('vence'))}, según lo pagado {deberia}, "
            f"{h.get('dias_de_mas')} días de más — {motivo}")

    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">{n} {cuentas} días de más</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Su plan vence más tarde de lo que explican sus cobros. Entrá a /admin →
        «Días que no cierran» y, en cada una, corregí la fecha o dejala como está.
        Este mail sale todas las noches hasta que no quede ninguna.
      </p>
      <table cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0 0 20px;">{''.join(filas_html)}</table>
    """
    text = (f"{n} {cuentas} días de plan que no cierran con lo pagado.\n"
            "Corregilas o dejalas como están en /admin → «Días que no cierran».\n\n"
            + "\n".join(filas_txt) + "\n")
    return _send(to, subject, _wrap_html(body_html), text,
                 from_addr=_from_noreply())


# ─── Aviso INTERNO: cómo salió el resumen del mercado de hoy ────────────────

# Cómo se dice cada motivo en castellano. La clave la escribe el motor
# (market_brief.MOTIVOS); el texto vive acá, que es donde se lee.
_MOTIVOS_TEXTO = {
    "apagado": "lo apagaron entre la consulta y el envío",
    "ya_lo_recibieron": "ya lo habían recibido hoy",
    "sin_activos": "sin activos cargados",
    "sin_noticias": "no hubo noticias que contar",
    "narracion_descartada": "narración descartada (el modelo inventó números)",
    "sin_email": "sin casilla de mail",
    "tope_de_intentos": "ya se intentó el máximo de veces hoy (el cron corrió de más o falla siempre)",
}


def send_market_brief_run_admin(*, res: Optional[dict] = None,
                                error: Optional[str] = None) -> bool:
    """Aviso INTERNO, uno por corrida del cron: cómo salió el resumen de hoy.

    POR QUÉ EXISTE. El parte quedaba sólo en los registros de Railway, y para
    leerlo hay que entrar a la consola, elegir el servicio y filtrar por texto.
    Nadie hace eso todas las mañanas, así que el día que el mail dejara de
    salir nos íbamos a enterar por un usuario — o por nadie.

    ⚠️ QUE LLEGUE TODOS LOS DÍAS ES PARTE DEL DISEÑO, no ruido. Si sólo se
    mandara cuando algo falla, un cron que directamente no corre —el modo de
    falla más probable, y el que ya nos pasó con el recolector de noticias— no
    manda ninguna señal: el silencio se lee igual que "todo bien". Llegando
    siempre, **la ausencia del mail ES la alarma**.

    `error` es para cuando la corrida ni siquiera terminó: ahí no hay parte que
    mostrar, pero es justamente el caso que más hay que avisar.
    """
    to = (os.environ.get("ADMIN_NOTIFY_EMAIL") or "soporte@rendi.finance").strip()
    if not to:
        return False

    if error:
        subject = "Rendi · el resumen del mercado NO corrió"
        body_html = (
            '<h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">'
            'La corrida se cortó</h1>'
            '<p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">'
            'El cron entró, pero el motor falló antes de terminar. Hoy no salió '
            'ningún resumen.</p>'
            f'<pre style="font-size:13px;color:#b91c1c;background:#fef2f2;padding:12px;'
            f'border-radius:6px;white-space:pre-wrap;margin:0;">{html.escape(str(error))}</pre>')
        return _send(to, subject, _wrap_html(body_html),
                     f"El resumen del mercado no corrió hoy.\n\n{error}\n",
                     from_addr=_from_noreply())

    res = res or {}
    prendidos = int(res.get("prendidos") or 0)
    sent = int(res.get("sent") or 0)
    motivos = res.get("motivos") or {}

    # El asunto tiene que contestar solo, sin abrir el mail.
    if not prendidos:
        subject = "Rendi · resumen del mercado: nadie lo tiene prendido"
        titular = "Todavía no lo prendió nadie"
    elif res.get("alarma"):
        subject = f"Rendi · resumen del mercado: salieron {sent} de {prendidos}"
        titular = f"Salieron {sent} de {prendidos}"
    else:
        plural = "resumen" if sent == 1 else "resúmenes"
        subject = f"Rendi · resumen del mercado: {sent} {plural}"
        titular = f"{sent} {plural} enviados"

    # Sólo los motivos que ocurrieron: una tabla de ceros tapa lo que importa.
    filas = "".join(
        f'<tr><td style="padding:4px 0;font-size:14px;color:#374151;">'
        f'{_MOTIVOS_TEXTO.get(k, k)}</td>'
        f'<td style="padding:4px 0;font-size:14px;color:#1a1f2e;text-align:right;">'
        f'<b>{int(v)}</b></td></tr>'
        for k, v in motivos.items() if v)
    tabla = (f'<table style="width:100%;border-collapse:collapse;margin:0 0 20px;">'
             f'{filas}</table>') if filas else ""

    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 6px;">{html.escape(titular)}</h1>
      <p style="font-size:13px;color:#9ca3af;margin:0 0 18px;">
        {html.escape(str(res.get("date") or ""))} · lo tienen prendido {prendidos}
        · noticias nuevas {int(res.get("news_fetched") or 0)}
      </p>
      {tabla}
      <p style="font-size:13px;line-height:1.6;color:#6b7280;margin:0;">
        Este mail llega TODOS los días hábiles, salga bien o mal. Si un día no
        llega, el cron no corrió.
      </p>
    """
    text = (f"{titular} — {res.get('date','')}\n"
            f"Prendido por: {prendidos}. Enviados: {sent}. "
            f"Fallados: {int(res.get('failed') or 0)}.\n"
            + "".join(f"  - {_MOTIVOS_TEXTO.get(k, k)}: {v}\n"
                      for k, v in motivos.items() if v)
            + "\nEste mail llega todos los días hábiles. Si no llega, el cron no corrió.\n")
    return _send(to, subject, _wrap_html(body_html), text,
                 from_addr=_from_noreply())


# ─── Email interno: cómo salió la vuelta de cierre (asesor + inversores) ────

def send_cierre_run_admin(*, asesor: Optional[dict] = None, cartera: Optional[dict] = None,
                          errores: Optional[list] = None) -> bool:
    """Aviso INTERNO, uno por vuelta de cierre (`main._vuelta_de_cierre`): cómo
    salieron el mail de cierre del asesor y el resumen de la cartera de los
    inversores.

    Llega TODOS los días hábiles, salga bien o mal, por lo mismo que el del
    resumen del mercado (`send_market_brief_run_admin`): si sólo llegara cuando
    algo falla, un cron que no corre no mandaría ninguna señal. Llegando
    siempre, la ausencia del mail ES la alarma.

    El caso que más importa decir en el asunto: el resumen del inversor que no
    salió porque el cron corrió antes de que cerrara Wall Street — es la señal
    de que el cron quedó en el horario viejo (17:15) y hay que pasarlo a las
    18:30 de Argentina."""
    to = (os.environ.get("ADMIN_NOTIFY_EMAIL") or "soporte@rendi.finance").strip()
    if not to:
        return False
    from resumen_cartera import MOTIVOS
    asesor, cartera, errores = asesor or {}, cartera or {}, list(errores or [])

    no_corrio = cartera.get("no_corrio")
    prendidos = int(cartera.get("prendidos") or 0)
    mandados = int(cartera.get("mandados") or 0)
    if errores:
        subject = "Rendi · cierre del día: algo falló"
    elif no_corrio:
        subject = f"Rendi · cierre del día: el resumen de la cartera NO salió ({no_corrio})"
    else:
        subject = (f"Rendi · cierre del día: {mandados} de {prendidos} resúmenes, "
                   f"{int(asesor.get('sent') or 0)} del asesor")

    renglones = [
        f"Hora de la vuelta: {cartera.get('hora') or '—'} (Argentina), {cartera.get('fecha') or ''}.",
        f"Mail de cierre del asesor: {int(asesor.get('sent') or 0)} enviados, "
        f"{int(asesor.get('skipped') or 0)} salteados, {int(asesor.get('failed') or 0)} fallados.",
        f"Resumen de la cartera: lo tienen prendido {prendidos}; salieron {mandados}"
        + (" (con la semana: hoy es viernes)." if cartera.get("semana") else "."),
    ]
    if no_corrio:
        renglones.append(
            f"No salió ningún resumen de la cartera: {no_corrio}. Si el cron de cierre "
            "todavía corre a las 17:15, pasalo a las 18:30 de Argentina (21:30 UTC): a las "
            "17:15 Wall Street sigue abierta de noviembre a marzo.")
    for k, v in (cartera.get("motivos") or {}).items():
        if v:
            renglones.append(f"No le salió a {int(v)}: {MOTIVOS.get(k, k)}.")
    renglones += [f"Error — {e}" for e in errores]

    body_html = (
        f'<h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">{html.escape(subject[len("Rendi · "):])}</h1>'
        + "".join(f'<p style="font-size:14px;line-height:1.6;color:#374151;margin:0 0 8px;">'
                  f'{html.escape(r)}</p>' for r in renglones)
        + '<p style="font-size:13px;line-height:1.6;color:#6b7280;margin:16px 0 0;">'
          'Este mail llega TODOS los días hábiles. Si un día no llega, el cron de cierre no corrió.</p>')
    text = "\n".join(renglones) + "\n\nEste mail llega todos los días hábiles. Si no llega, el cron no corrió.\n"
    return _send(to, subject, _wrap_html(body_html), text, from_addr=_from_noreply())


# ─── Email interno: quedó una suscripción cobrando a una cuenta BORRADA ──────

def send_orphan_subscription_admin(*, sub_id: str, user_email: str, error: str) -> bool:
    """Aviso INTERNO y urgente: se borró una cuenta pero la cancelación del cobro
    falló. Nadie más se va a enterar: la fila de `subscriptions` se borró con la
    cuenta, así que no queda de dónde reintentar ni a quién reclamarle. Si no se
    cancela a mano, a esa persona le siguen saliendo los cobros —y los avisos de
    cobro— de una cuenta que ya no existe.

    SECURITY: email y error son texto externo → html.escape antes del HTML."""
    to = (os.environ.get("ADMIN_NOTIFY_EMAIL") or "soporte@rendi.finance").strip()
    if not to:
        return False
    subject = f"⚠️ Rendi · cancelá a mano la suscripción {sub_id}"
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Quedó un cobro vivo</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Se borró la cuenta de <strong>{html.escape(user_email)}</strong> pero no se
        pudo cancelar su suscripción. <strong>Hay que cancelarla a mano en el panel
        de Rebill antes del próximo cobro.</strong>
      </p>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 8px;">
        Suscripción: <code>{html.escape(sub_id)}</code>
      </p>
      <p style="font-size:13px;line-height:1.6;color:#6b7280;margin:0 0 20px;">
        Motivo de la falla: {html.escape(error[:300])}
      </p>
    """
    text = (f"Se borró la cuenta de {user_email} pero la suscripción {sub_id} sigue "
            f"viva.\nCancelala a mano en Rebill antes del próximo cobro.\n\n"
            f"Motivo de la falla: {error[:300]}\n")
    return _send(to, subject, _wrap_html(body_html), text,
                 from_addr=_from_noreply())


# ─── Email al usuario: le regalaron Plus/Pro (grant-comp del admin) ──────────

def send_gifted_plan(*, to: str, user_name: Optional[str], plan: str,
                     days: int, active_until: Optional[str],
                     requiere_plan: bool = False,
                     cupos: Optional[dict] = None) -> bool:
    """Email al USUARIO cuando un admin le REGALA Plus/Pro (grant-comp).

    No es un pago: es un acceso de cortesía por N días que se termina solo al
    vencer (sin cobros): la cuenta vuelve a Free, o queda en pausa si nació sin
    plan gratis (`requiere_plan`, ver `_al_terminar`). Best-effort. El guard de
    _send evita mandar bajo pytest o a dominios de prueba (.test/.local/etc).
    """
    plan_label = _plan_label(plan)
    despues = _al_terminar(requiere_plan)
    name = user_name or ((to or "").split("@")[0])
    safe_name = html.escape(name)
    until_label = _fmt_date(active_until)
    body_html = f"""
      <h1 style="font-size:24px;font-weight:700;margin:0 0 16px;">Te activamos Rendi {plan_label}, {safe_name}</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Te dimos acceso a <b>Rendi {plan_label}</b> sin costo por <b>{days} días</b>. Ya lo tenés activo en tu cuenta.
      </p>
      <ul style="font-size:14px;line-height:1.8;color:#374151;padding-left:20px;margin:0 0 20px;">
        {_plan_features_html(plan, cupos)}
      </ul>
      <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;padding:16px;margin:20px 0;">
        <p style="font-size:13px;color:#6b7280;margin:0 0 4px;">Tu acceso de cortesía</p>
        <p style="font-size:14px;color:#1a1f2e;margin:0;">
          Plan <b>{plan_label}</b> · activo hasta <b>{until_label}</b>
        </p>
      </div>
      <p style="font-size:14px;color:#374151;line-height:1.6;">
        Cuando llegue esa fecha, {despues}, sin ningún cobro.
        Entrá a {APP_URL} y aprovechá el acceso.
      </p>
    """
    text = (
        f"Te activamos Rendi {plan_label}, {name}\n\n"
        f"Te dimos acceso a Rendi {plan_label} sin costo por {days} días. "
        f"Ya está activo en tu cuenta.\n\n"
        f"Plan {plan_label} activo hasta {until_label}.\n"
        f"Cuando llegue esa fecha, {despues}, sin ningún cobro.\n\n"
        f"Entrá a {APP_URL} y aprovechá el acceso.\n\n"
        f"Incluye:\n{_plan_features_text(plan, cupos)}\n\n"
        f"— Rendi"
    )
    return _send(to, f"Te activamos Rendi {plan_label} de regalo",
                 _wrap_html(body_html), text, from_addr=_from_support())


# ─── Email #7: reset de contraseña (magic link) ─────────────────────────────

def send_password_reset(*, to: str, user_name: str, reset_url: str,
                       expires_minutes: int = 30) -> bool:
    """Envía un email con un magic link para restablecer la contraseña.

    El reset_url contiene el token en la query string. El frontend abre
    una pantalla con form de nueva contraseña que postea al endpoint
    /api/auth/reset-password con el token."""
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Restablecé tu contraseña</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Hola {user_name}, recibimos una solicitud para restablecer tu contraseña en Rendi.
      </p>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 24px;">
        Hacé click en el botón de abajo para crear una nueva contraseña:
      </p>
      <div style="text-align:center;margin:28px 0;">
        <a href="{reset_url}" style="display:inline-block;background:#8B7BFF;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:8px;font-weight:600;font-size:15px;">
          Restablecer contraseña
        </a>
      </div>
      <p style="font-size:13px;color:#6b7280;line-height:1.6;margin:0 0 8px;">
        O copiá y pegá este link en tu navegador:
      </p>
      <p style="font-size:11px;color:#8B7BFF;word-break:break-all;font-family:monospace;background:#f9fafb;padding:10px;border-radius:4px;margin:0 0 20px;">
        {reset_url}
      </p>
      <p style="font-size:13px;color:#6b7280;line-height:1.6;">
        El link vence en <b>{expires_minutes} minutos</b>. Si no pediste cambiar tu
        contraseña, ignorá este email — nadie va a poder cambiarla sin acceso al link.
      </p>
    """
    text = (
        f"Restablecé tu contraseña en Rendi\n\n"
        f"Hola {user_name}, recibimos una solicitud para restablecer tu contraseña.\n\n"
        f"Para crear una nueva, abrí este link en tu navegador:\n"
        f"{reset_url}\n\n"
        f"El link vence en {expires_minutes} minutos.\n\n"
        f"Si no fuiste vos, ignorá este email — nadie podrá cambiar tu contraseña sin el link.\n\n"
        f"— Rendi"
    )
    return _send(to, "Restablecé tu contraseña · Rendi",
                 _wrap_html(body_html), text,
                 from_addr=_from_support())


def send_advisor_claim(*, to: str, advisor_name: str, client_label: str,
                      claim_url: str, expires_days: int = 7) -> bool:
    """Invitación del Plan Asesor: el asesor cargó la cartera del cliente en
    Rendi y lo invita a reclamar SU PROPIA cuenta (poner contraseña) para
    entrar a ver lo que ya tiene cargado. Mismo patrón que send_password_reset
    (magic link con token en la query string).

    SECURITY: advisor_name (users.name) y client_label (AdvisorClientIn.label)
    son user-controlled por la cuenta ASESOR que invita — html.escape antes de
    interpolar en el HTML, para que un asesor no pueda inyectar markup/links en
    un email que Rendi manda a un tercero (mismo patrón que send_plan_change_admin)."""
    advisor_name = (advisor_name or "").strip() or "Tu asesor"
    client_label = (client_label or "").strip() or "tu cuenta"
    # SECURITY: escapadas SOLO para el HTML — el texto plano y el subject usan
    # los valores crudos (escapar ahí mostraría "&amp;" literal en el inbox).
    safe_advisor = html.escape(advisor_name)
    safe_label = html.escape(client_label)
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Tu asesor te invitó a Rendi</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        <b>{safe_advisor}</b>, tu asesor financiero, ya cargó tu cartera
        (<b>{safe_label}</b>) en Rendi para que la veas vos también.
      </p>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Rendi es donde vas a ver tu cartera actualizada todos los días: cuánto vale,
        cómo evolucionó y qué tenés — sin planillas ni llamados para preguntar.
      </p>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 24px;">
        Creá tu contraseña para entrar:
      </p>
      <div style="text-align:center;margin:28px 0;">
        <a href="{claim_url}" style="display:inline-block;background:#8B7BFF;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:8px;font-weight:600;font-size:15px;">
          Crear mi contraseña
        </a>
      </div>
      <p style="font-size:13px;color:#6b7280;line-height:1.6;margin:0 0 8px;">
        O copiá y pegá este link en tu navegador:
      </p>
      <p style="font-size:11px;color:#8B7BFF;word-break:break-all;font-family:monospace;background:#f9fafb;padding:10px;border-radius:4px;margin:0 0 20px;">
        {claim_url}
      </p>
      <p style="font-size:13px;color:#6b7280;line-height:1.6;">
        El link vence en <b>{expires_days} días</b>. Si no reconocés a {safe_advisor},
        ignorá este email: nadie puede entrar a esta cuenta sin este link, y podés
        pedirle a tu asesor que la elimine cuando quieras.
      </p>
    """
    text = (
        f"Tu asesor te invitó a Rendi\n\n"
        f"{advisor_name}, tu asesor financiero, ya cargó tu cartera ({client_label}) en Rendi "
        f"para que la veas vos también. Rendi es donde vas a ver tu cartera actualizada "
        f"todos los días: cuánto vale, cómo evolucionó y qué tenés.\n\n"
        f"Para crear tu contraseña y entrar, abrí este link:\n"
        f"{claim_url}\n\n"
        f"El link vence en {expires_days} días.\n\n"
        f"Si no reconocés a {advisor_name}, ignorá este email: nadie puede entrar sin este link.\n\n"
        f"— Rendi"
    )
    return _send(to, f"{advisor_name} te invitó a ver tu cartera en Rendi",
                 _wrap_html(body_html), text,
                 from_addr=_from_support())


def send_advisor_access_request(*, to: str, advisor_name: str, url: str,
                                permission: str = "read_write",
                                advisor_matricula: Optional[str] = None,
                                expires_days: int = 14) -> bool:
    """Un asesor le pide acceso a la cartera de alguien que YA usa Rendi.

    Distinto del claim de arriba: ahí la cuenta no existía y el mail invitaba a
    crearla. Acá la cuenta es del que lee, con su cartera adentro — el mail no
    invita, PREGUNTA. Por eso no hay un botón que acepte de una: el link lleva a
    la pantalla del pedido, donde tiene que estar logueado para decir que sí.

    SECURITY: advisor_name/matricula son texto que carga la cuenta ASESOR —
    html.escape antes de interpolar (mismo patrón que send_advisor_claim)."""
    advisor_name = (advisor_name or "").strip() or "Un asesor"
    safe_advisor = html.escape(advisor_name)
    puede_editar = (permission == "read_write")
    que_puede = ("ver tu cartera y registrar operaciones por vos" if puede_editar
                 else "ver tu cartera")
    safe_que_puede = html.escape(que_puede)
    matricula_html = ""
    if advisor_matricula:
        matricula_html = (f'<p style="font-size:12px;color:#6b7280;margin:-8px 0 16px;">'
                          f'Matrícula CNV N° {html.escape(str(advisor_matricula))} '
                          f'(declarada por el asesor).</p>')
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">{safe_advisor} te pide acceso a tu cartera</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        <b>{safe_advisor}</b> quiere <b>{safe_que_puede}</b> en Rendi. Tu cuenta sigue
        siendo tuya: esto no le da tu contraseña ni lo deja entrar como vos.
      </p>
      {matricula_html}
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 24px;">
        Hasta que vos digas que sí, no ve nada. Y si aceptás, le podés cortar el
        acceso cuando quieras desde Configuración.
      </p>
      <div style="text-align:center;margin:28px 0;">
        <a href="{url}" style="display:inline-block;background:#8B7BFF;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:8px;font-weight:600;font-size:15px;">
          Ver el pedido
        </a>
      </div>
      <p style="font-size:13px;color:#6b7280;line-height:1.6;margin:0 0 8px;">
        O copiá y pegá este link en tu navegador:
      </p>
      <p style="font-size:11px;color:#8B7BFF;word-break:break-all;font-family:monospace;background:#f9fafb;padding:10px;border-radius:4px;margin:0 0 20px;">
        {url}
      </p>
      <p style="font-size:13px;color:#6b7280;line-height:1.6;">
        El pedido vence en <b>{expires_days} días</b>. Si no sabés quién es
        {safe_advisor}, ignorá este email o entrá y rechazalo: sin tu sí, nadie
        ve tu cartera.
      </p>
    """
    text = (
        f"{advisor_name} te pide acceso a tu cartera en Rendi\n\n"
        f"{advisor_name} quiere {que_puede}. Tu cuenta sigue siendo tuya: esto no le "
        f"da tu contraseña ni lo deja entrar como vos, y hasta que digas que sí no ve nada.\n\n"
        + (f"Matrícula CNV N° {advisor_matricula} (declarada por el asesor).\n\n"
           if advisor_matricula else "")
        + f"Para aceptar o rechazar, abrí este link:\n{url}\n\n"
        f"El pedido vence en {expires_days} días. Si no sabés quién es, ignoralo o rechazalo.\n\n"
        f"— Rendi"
    )
    return _send(to, f"{advisor_name} te pide acceso a tu cartera en Rendi",
                 _wrap_html(body_html), text,
                 from_addr=_from_support())


def send_new_login_alert(*, to: str, user_name: str, device: str,
                         ip: str, when: str) -> bool:
    """Avisa al usuario que se detectó un inicio de sesión desde un
    dispositivo nuevo (ua_hash no visto antes). NO se manda en el primer
    login (esperable, ruido). Si el user no reconoce el dispositivo, debe
    cambiar la contraseña inmediatamente — eso invalida sesiones viejas."""
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Nuevo inicio de sesión</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Hola {user_name}, detectamos un inicio de sesión en tu cuenta de Rendi
        desde un dispositivo que no habíamos visto antes.
      </p>
      <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;padding:18px;margin:18px 0;">
        <table cellpadding="0" cellspacing="0" border="0" width="100%" style="font-size:14px;">
          <tr><td style="color:#6b7280;padding:4px 0;">Dispositivo</td><td style="text-align:right;color:#1a1f2e;font-weight:600;">{device}</td></tr>
          <tr><td style="color:#6b7280;padding:4px 0;">IP</td><td style="text-align:right;color:#1a1f2e;font-family:monospace;">{ip}</td></tr>
          <tr><td style="color:#6b7280;padding:4px 0;">Fecha</td><td style="text-align:right;color:#1a1f2e;">{when}</td></tr>
        </table>
      </div>
      <p style="font-size:14px;line-height:1.6;color:#374151;margin:0 0 8px;">
        <b>¿Fuiste vos?</b> Listo, podés ignorar este email.
      </p>
      <p style="font-size:14px;line-height:1.6;color:#374151;margin:0;">
        <b>¿No fuiste vos?</b> Cambiá tu contraseña inmediatamente desde
        Configuración → Contraseña. Eso invalida todas las sesiones abiertas.
      </p>
    """
    text = (
        f"Nuevo inicio de sesión en tu cuenta de Rendi\n\n"
        f"Hola {user_name}, registramos un login desde un dispositivo nuevo:\n\n"
        f"  Dispositivo: {device}\n"
        f"  IP:          {ip}\n"
        f"  Fecha:       {when}\n\n"
        f"¿Fuiste vos? Listo, ignorá este email.\n"
        f"¿No fuiste vos? Cambiá tu contraseña inmediatamente desde\n"
        f"Configuración → Contraseña. Eso invalida sesiones abiertas.\n\n"
        f"— Rendi"
    )
    return _send(to, "Nuevo inicio de sesión · Rendi",
                 _wrap_html(body_html), text,
                 from_addr=_from_support())



# ─── User feedback (recomendaciones, ideas, bugs) ──────────────────────────
# Mail que llega al equipo de Rendi (recomendaciones@rendi.finance) cuando un
# user manda una recomendación desde el modal in-app. NO es transaccional al
# user — es feedback hacia adentro. Por eso:
#   • From: no_reply@ (el equipo no tiene que responder a "Rendi")
#   • Reply-To: email del user → cuando Nico apreta Reply en su Gmail,
#     escribe directo al user. Sin esto, los replies van al limbo.
#   • Sin footer de WhatsApp (es interno, no consumer-facing).
#   • Body incluye user info (mail, name, tier) para contexto al leerlo.

def send_user_recommendation(
    user_email: str,
    user_name: str,
    user_tier: str,
    subject: str,
    body: str,
) -> bool:
    """Envía un mail al inbox de recomendaciones@rendi.finance con el
    feedback del user. Sanitiza subject + body por seguridad.

    SECURITY: TODOS los campos user-controlled (name, email, subject, body,
    tier) pasan por html.escape antes de interpolar en el HTML, para
    prevenir HTML/script injection en el inbox del equipo. Un user con
    nombre `<img src=x onerror="...">` o body con `</p><script>...</script>`
    no puede inyectar JS en el inbox.
    """
    from html import escape

    # Sanitización básica del subject (evitar header injection)
    safe_subject = (subject or "").strip().replace("\n", " ").replace("\r", " ")
    if len(safe_subject) > 200:
        safe_subject = safe_subject[:197] + "..."
    if not safe_subject:
        safe_subject = "(sin asunto)"

    safe_body = (body or "").strip()
    if len(safe_body) > 5000:
        safe_body = safe_body[:5000] + "\n\n[... truncado ...]"

    # Escape para HTML del email (Gmail/Outlook etc). text version queda tal cual.
    esc_name = escape(user_name or "")
    esc_email = escape(user_email or "")
    esc_tier = escape((user_tier or "free").upper())
    esc_subject = escape(safe_subject)
    esc_body = escape(safe_body)

    # HTML del mail — formato chat-like para que se lea cómodo en el inbox.
    html_body = f"""
      <h2 style="font-size:18px;margin:0 0 16px;color:#1a1f2e;">
        Nueva recomendación desde Rendi
      </h2>
      <table cellpadding="0" cellspacing="0" border="0" width="100%"
             style="background:#f5f7fa;border-radius:6px;padding:14px;margin-bottom:18px;">
        <tr><td style="font-size:14px;line-height:1.7;color:#374151;">
          <b style="color:#1a1f2e;">De:</b> {esc_name} &lt;{esc_email}&gt;<br>
          <b style="color:#1a1f2e;">Plan:</b> {esc_tier}<br>
          <b style="color:#1a1f2e;">Asunto:</b> {esc_subject}
        </td></tr>
      </table>
      <p style="font-size:14px;line-height:1.7;color:#374151;white-space:pre-wrap;
                background:#ffffff;border-left:3px solid #8b7dff;padding:12px 16px;
                margin:0 0 18px;border-radius:0 4px 4px 0;">
{esc_body}
      </p>
      <p style="font-size:12px;color:#6b7280;margin:0;">
        Para responder, apretá Reply — la respuesta va directo a {esc_email}.
      </p>
    """
    text = (
        f"Nueva recomendación desde Rendi\n"
        f"================================\n\n"
        f"De:     {user_name} <{user_email}>\n"
        f"Plan:   {user_tier.upper()}\n"
        f"Asunto: {safe_subject}\n\n"
        f"--- Mensaje ---\n"
        f"{safe_body}\n"
        f"---\n\n"
        f"Reply va directo a {user_email}."
    )
    return _send(
        to="recomendaciones@rendi.finance",
        subject=f"[Recomendación] {safe_subject}",
        html=_wrap_html(html_body),
        text=text,
        from_addr=_from_noreply(),
        reply_to=user_email,
        append_footer=False,  # interno, no consumer
    )


def send_recommendation_acknowledgment(user_email: str, user_name: str) -> bool:
    """Acuse de recibo automático al user después de mandar una recomendación.

    Se llama desde el endpoint POST /api/feedback/recommendation después de
    enviar el mail al equipo. Reemplaza el filtro de Gmail (que era poco
    confiable porque respondía al From de no_reply@, no al user real).

    Tono: cálido pero no efusivo. Confirma recepción + plazo de respuesta
    (48hs si requiere) + agradecimiento por el feedback.
    """
    safe_name = (user_name or "").strip() or "Hola"
    body_html = f"""
      <p style="font-size:16px;line-height:1.7;margin:0 0 16px;">{safe_name},</p>
      <p style="font-size:14px;line-height:1.7;color:#374151;margin:0 0 16px;">
        Gracias por tomarte el tiempo de mandarnos esta recomendación.
        La leemos personalmente — si hace falta una respuesta, te contestamos
        en un plazo máximo de <b>48 horas hábiles</b>.
      </p>
      <p style="font-size:14px;line-height:1.7;color:#374151;margin:0 0 16px;">
        Las ideas y feedback de los users son lo que más nos sirve para mejorar
        Rendi. Gracias por ayudarnos a hacerlo mejor.
      </p>
      <p style="font-size:14px;line-height:1.7;color:#374151;margin:0 0 8px;">
        Un abrazo,<br>
        Equipo Rendi
      </p>
      <p style="font-size:12px;color:#9ca3af;margin:24px 0 0 0;">
        Este es un mensaje automático. No respondas a este mail — alguien
        del equipo te va a contestar pronto si tu recomendación lo requiere.
      </p>
    """
    text = (
        f"{safe_name},\n\n"
        f"Gracias por tomarte el tiempo de mandarnos esta recomendación.\n"
        f"La leemos personalmente — si hace falta una respuesta, te contestamos\n"
        f"en un plazo máximo de 48 horas hábiles.\n\n"
        f"Las ideas y feedback de los users son lo que más nos sirve para\n"
        f"mejorar Rendi. Gracias por ayudarnos a hacerlo mejor.\n\n"
        f"Un abrazo,\n"
        f"Equipo Rendi\n\n"
        f"---\n"
        f"Este es un mensaje automático. No respondas a este mail."
    )
    return _send(
        to=user_email,
        subject="Recibimos tu recomendación — Rendi",
        html=_wrap_html(body_html),
        text=text,
        from_addr=_from_noreply(),
        append_footer=False,  # ya tiene su propio cierre, sin WhatsApp
    )


def send_advisor_brief(*, to: str, user_name: str = "", brief: dict) -> bool:
    """El mail diario del asesor. Dos sabores anclados al mercado argentino:
    'open' → «Resumen del día» (abre BYMA: qué pasó afuera y el plan de hoy)
    'close' → «Cómo cerró el día» (cerró BYMA: el resultado del libro).

    ⚠️ LOS DOS TÍTULOS TIENEN QUE SER DISTINTOS. Ya pasó una vez que el de cierre
    salía con el título del de apertura y en la bandeja se confundían.

    El de APERTURA lleva arriba el resumen del mercado (`brief["narrative"]`),
    porque el asesor ya recibe este mail a las 11:00 en punto y mandarle un
    segundo mail de Rendi en el mismo minuto es cómo se logra que deje de abrir
    los dos. `brief` viene de advisor_brief.build_brief(). No-reply."""
    kind = (brief or {}).get("kind") or "open"
    is_open = kind == "open"
    # Saludo solo con un nombre que PAREZCA un nombre: las cuentas de trabajo
    # suelen llamarse "test5" / "asesor01" y saludar con eso queda peor que no
    # saludar (feedback de Nico viendo el primer brief real).
    _raw = (user_name or "").strip().split(" ")[0]
    name = _raw if (len(_raw) >= 3 and _raw.isalpha()) else ""
    hi = f"Buen día{', ' + name if name else ''}." if is_open else f"Cierre del día{', ' + name if name else ''}."
    title = "Resumen del día" if is_open else "Cómo cerró el día"

    headline_txt = ""            # ver el armado del texto plano, más abajo
    # El resumen del mercado, sólo en el de apertura.
    nar = (brief or {}).get("narrative") or {}
    nar_titular = (nar.get("titular") or "").strip()
    nar_mercado = [p for p in (nar.get("mercado") or []) if (p or "").strip()]
    nar_libro = [p for p in (nar.get("tu_cartera") or []) if (p or "").strip()]

    def _parrafos(ps, top):
        return "".join(
            f'<p style="font-size:15.5px;line-height:1.62;color:#2b2f3a;'
            f'margin:{top if i == 0 else 14}px 0 0;">{html.escape(p.strip())}</p>'
            for i, p in enumerate(ps))

    narrativa_html = ""
    if nar_mercado:
        narrativa_html = (
            f'<h1 style="font-size:21px;font-weight:700;line-height:1.28;'
            f'margin:0 0 4px;color:#1a1f2e;">{html.escape(nar_titular)}</h1>'
            + _parrafos(nar_mercado, 14))
        if nar_libro:
            narrativa_html += (
                '<h2 style="font-size:12px;font-weight:700;letter-spacing:.05em;'
                'text-transform:uppercase;color:#8B7BFF;margin:26px 0 2px;">'
                'Qué significa para tu libro</h2>' + _parrafos(nar_libro, 8))
        narrativa_html += '<div style="height:1px;background:#eceaf3;margin:26px 0 0;"></div>'

    aum = brief.get("aum_total_usd")
    day = brief.get("day") or {}
    head_bits = []
    if aum:
        head_bits.append(f"Administrás US$ {fmt_num(aum, 0)}")
    if brief.get("clients_n"):
        head_bits.append(f"{brief['clients_n']} cliente" + ("s" if brief["clients_n"] != 1 else ""))
    # ⚠️ EL TRAMO LO DICE `rotulo`, NO ESTE ARCHIVO. Acá decía "hoy" fijo, y la base
    # del Δ es el último cierre medido de cada cliente, que puede ser de hace días
    # (`advisor_brief.tramo`). Sin rótulo no se publica el número: afirmar "hoy"
    # por defecto es exactamente el error que se sacó.
    if day.get("delta_usd") is not None and day.get("rotulo"):
        _s = "+" if day["delta_usd"] >= 0 else "−"
        _p = f" ({fmt_num(day['pct'], 1, signed=True)}%)" if day.get("pct") is not None else ""
        head_bits.append(f"{day['rotulo']} {_s}US$ {fmt_num(abs(day['delta_usd']), 0)}" + _p)
    headline = " · ".join(head_bits)

    secs_html, secs_txt = [], []
    for sec in (brief.get("sections") or []):
        rows = "".join(
            f'<tr><td style="padding:6px 0;font-size:14px;color:#1a1f2e;width:38%;">'
            f'<b>{html.escape(str(it.get("label") or ""))}</b></td>'
            f'<td style="padding:6px 0;font-size:14px;color:#4b5563;">'
            f'{html.escape(str(it.get("detail") or ""))}</td></tr>'
            for it in (sec.get("items") or []))
        secs_html.append(
            f'<h2 style="font-size:14px;font-weight:600;margin:22px 0 6px;color:#1a1f2e;">'
            f'{html.escape(sec.get("title") or "")}</h2>'
            f'<table style="width:100%;border-collapse:collapse;">{rows}</table>')
        secs_txt.append(sec.get("title", "") + "\n" + "\n".join(
            f"  - {it.get('label','')}: {it.get('detail','')}" for it in (sec.get("items") or [])))

    url = f"{APP_URL}/dashboard"
    # Con resumen de mercado, el titular de la narración ES el encabezado: el
    # nombre del mail ("Resumen del día") pasa a ser un rótulo chico arriba, y
    # lo grande es lo que cambió hoy. Sin narración, el encabezado es el título
    # de siempre.
    # ⚠️ EL RESUMEN DEL LIBRO ("Administrás US$ X · 4 clientes") VA ARRIBA CUANDO
    # HAY NARRACIÓN. Puesto en su lugar de siempre —entre el texto y las
    # secciones— quedaba una línea suelta en el medio del mail, sin nada que la
    # explicara: se leía como un error. Arriba, al lado del saludo, es contexto.
    if narrativa_html:
        _ctx = (f'<p style="font-size:13px;color:#9ca3af;margin:0 0 14px;">'
                f'{html.escape(hi)}'
                f'{" · " + html.escape(headline) if headline else ""}</p>')
        encabezado = (
            f'<p style="font-size:11px;font-weight:700;letter-spacing:.06em;'
            f'text-transform:uppercase;color:#9ca3af;margin:0 0 8px;">{title}</p>'
            + _ctx + narrativa_html)
        headline_txt = headline      # la versión de texto plano lo sigue usando
        headline = ""                # en el HTML ya se mostró arriba
    else:
        encabezado = (
            f'<h1 style="font-size:21px;font-weight:700;margin:0 0 6px;">{title}</h1>'
            f'<p style="font-size:14px;color:#6b7280;margin:0 0 4px;">{html.escape(hi)}</p>')
    body_html = f"""
      {encabezado}
      {f'<p style="font-size:15px;color:#1a1f2e;margin:0 0 6px;"><b>{html.escape(headline)}</b></p>' if headline else ''}
      {''.join(secs_html)}
      <div style="text-align:center;margin:26px 0 6px;">
        <a href="{url}" style="display:inline-block;background:#8B7BFF;color:#ffffff;text-decoration:none;padding:13px 30px;border-radius:8px;font-weight:600;font-size:15px;">
          Abrir mi libro
        </a>
      </div>
      <p style="font-size:12px;color:#9ca3af;line-height:1.6;margin:14px 0 0;">
        {'Te lo mandamos cuando abre el mercado argentino.' if is_open else 'Te lo mandamos al cierre del mercado argentino.'}
        {'El resumen de mercado lo escribimos a partir de las noticias del día; no es una recomendación de inversión. ' if narrativa_html else ''}Podés apagarlo en Rendi, en la sección Alertas.
      </p>
    """
    txt_narrativa = ""
    if nar_mercado:
        txt_narrativa = nar_titular + "\n\n" + "\n\n".join(nar_mercado)
        if nar_libro:
            txt_narrativa += "\n\nQUÉ SIGNIFICA PARA TU LIBRO\n" + "\n\n".join(nar_libro)
        txt_narrativa += "\n\n"
    # ⚠️ El texto plano lleva el MISMO contenido que el HTML. `headline` se
    # vacía arriba para no repetirlo en el cuerpo del HTML —ya va junto al
    # saludo— y sin esta variable el resumen del libro ("Administrás US$ X · 4
    # clientes") desaparecía de la versión texto sin que nada lo avisara.
    _head_txt = headline or (headline_txt if txt_narrativa else "")
    text = (f"{title}\n\n{hi}{' · ' + _head_txt if _head_txt else ''}\n\n"
            f"{txt_narrativa}" + "\n\n".join(secs_txt)
            + f"\n\nAbrir tu libro: {url}\n\n— Rendi")

    # EL ASUNTO. Con resumen de mercado, el titular de la narración manda: es lo
    # que cambia todos los días y lo que decide si se abre. Sin él, el título.
    # ⚠️ Los dos mails del día tienen que distinguirse en la bandeja — el de
    # cierre salió una vez con el título del de apertura y se confundían.
    if nar_titular:
        _cola = f" · {brief['clients_n']} clientes" if brief.get("clients_n") else ""
        subject = (nar_titular + _cola)[:120]
    else:
        subject = (f"{title} · {headline}" if headline else title)[:120]
    return _send(to, subject, _wrap_html(body_html), text, from_addr=_from_noreply())


# ─── La prueba (billing/trial.py: TRIAL_PRO_DAYS de Pro + TRIAL_PLUS_DAYS de Plus)
# Cuatro mails, cada uno con un trabajo distinto. El del paso a Plus NO está:
# ya se avisó el día anterior y va solo dentro de la app — dos
# mails seguidos por lo mismo cansan y hacen que dejen de abrirlos justo antes
# del aviso que más importa.

_TRIAL_URL = "https://rendi.finance/planes"


def send_trial_started(*, to: str, user_name: str, pro_days: int,
                       total_days: int, requiere_plan: bool = False,
                       del_beta: bool = False) -> bool:
    """Día 1. Lo importante no es dar la bienvenida: es que haga TRES COSAS
    concretas hoy. Un trial que arranca sin uso el primer día no se recupera.

    `pro_days` y `total_days` son OBLIGATORIOS. Tenían default 7 y 15 —los días
    de cuando la prueba duraba 15— y un default así no produce ningún error: si
    un caller nuevo se los olvida, el mail sale con los días de la prueba vieja
    y nadie se entera. Los días los sabe `billing/trial.py`, no este archivo.

    `requiere_plan` = este usuario nació SIN plan gratis. Cambia el final del
    mail, y no es un matiz: decirle "cuando se termina tu cuenta vuelve a Free"
    a alguien que no tiene Free es prometerle algo que no existe, y encima le
    saca la urgencia de la única decisión que tiene que tomar.

    ⭐ `del_beta` = le llega porque Rendi salió del beta (1/11/2026), no porque
    se haya registrado recién. Sin esta línea, a alguien que usa Rendi gratis
    hace meses le llega "arrancó tu prueba" de la nada: no pidió ninguna prueba.
    La línea lo ata al anuncio que recibió unos días antes, y es lo que hace que
    el mail se entienda en vez de parecer un error del sistema.
    """
    _del_beta_html = ("" if not del_beta else
                      '<p style="font-size:14px;line-height:1.6;color:#6B7280;'
                      'margin:0 0 16px;">Como te conté por mail, Rendi salió del '
                      'beta. Esto es lo que sigue para vos.</p>')
    _del_beta_txt = ("" if not del_beta else
                     "Como te conté por mail, Rendi salió del beta. Esto es lo "
                     "que sigue para vos.\n\n")
    plus_days = total_days - pro_days
    # La comparación con el plan Free, sólo a quien lo tiene.
    _sin_free = "" if requiere_plan else " — sin las 12 preguntas fijas del plan Free"
    if requiere_plan:
        _cierre_html = (
            "No te pedimos tarjeta y no se cobra nada solo: a los "
            f"<b>{total_days} días</b> elegís un plan para seguir."
        )
        _cierre_txt = (
            f"Sin tarjeta: a los {total_days} días elegís un plan para seguir."
        )
    else:
        _cierre_html = (
            "No cargamos ninguna tarjeta: cuando se termina, tu cuenta vuelve "
            "a Free sola."
        )
        _cierre_txt = (
            "Sin tarjeta: cuando se termina, tu cuenta vuelve a Free sola."
        )
    body_html = f"""
      {_del_beta_html}
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Ya tenés Rendi Pro, {user_name}</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Durante los próximos <b>{pro_days} días</b> tenés todo Pro, y después seguís
        {plus_days} días con Plus. {_cierre_html}
      </p>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 12px;">
        Tres cosas que te conviene hacer hoy:
      </p>
      <ol style="font-size:14px;line-height:1.9;color:#374151;padding-left:20px;margin:0 0 20px;">
        <li><b>Preguntale lo que quieras al chat</b>{_sin_free}.</li>
        <li><b>Pedí un análisis de tu cartera</b> y mirá qué te dice sobre concentración y riesgo.</li>
        <li><b>Sumá tus otros brokers</b>: recién con todo junto los números cierran de verdad.</li>
      </ol>
      <p style="font-size:14px;color:#374151;line-height:1.6;">
        <a href="https://rendi.finance/dashboard" style="color:#8B7BFF;text-decoration:none;font-weight:600;">Entrar a Rendi →</a>
      </p>
    """
    text = (
        f"{_del_beta_txt}"
        f"Ya tenés Rendi Pro, {user_name}\n\n"
        f"{pro_days} días con todo Pro y después {plus_days} días de Plus. "
        f"{_cierre_txt}\n\n"
        "Tres cosas para hacer hoy:\n"
        "1. Preguntale lo que quieras al chat (sin preguntas fijas).\n"
        "2. Pedí un análisis de tu cartera.\n"
        "3. Sumá tus otros brokers.\n\n"
        "Entrá: https://rendi.finance/dashboard\n\n— Rendi"
    )
    # El asunto llevaba el "7" escrito a mano: decía 7 días mientras el cuerpo
    # del mismo mail decía 10.
    return _send(to, f"Ya tenés Rendi Pro por {pro_days} días", _wrap_html(body_html), text,
                 from_addr=_from_noreply())


def send_trial_pro_ending(*, to: str, user_name: str, plus_days: int,
                          pro_days: int) -> bool:
    """La víspera del paso a Plus. Este es el mail que más convierte: le da
    tiempo a usar lo que está por perder y a decidir. Después ya es notificar
    algo consumado.

    Los dos días son OBLIGATORIOS: `plus_days` tenía default 8 (la prueba vieja)
    y el texto hablaba de "tu semana de Pro" — que con 10 días de Pro es
    directamente otra cosa. Nada de esto produce un error: sale mal y calla.
    """
    # La frase entera, con su verbo: interpolar sólo "{pro_days} días" detrás de
    # "tu" producía "Mañana termina tu 10 días de Pro" — en el asunto del mail y
    # en su título. El texto decía "semana" porque la etapa Pro duraba 7 días.
    _titulo = ("Mañana termina tu semana de Pro" if pro_days == 7
               else f"Mañana terminan tus {pro_days} días de Pro")
    # Los cupos se DERIVAN: decía "60/semana contra 6 en Plus" con el 6 escrito
    # a mano, y el 2026-10-15 el cupo del Plus bajó a 2. Un mail que compara dos
    # planes con un número viejo no falla: miente, y encima justo en el mail que
    # más convierte.
    from ai.quota import LIMITS as _L
    _pro_sem = _L["pro"]["analyses_per_week"]
    _plus_sem = _L["plus"]["analyses_per_week"]
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">{_titulo}</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Hola {user_name}: mañana pasás a Plus por {plus_days} días más. Hoy todavía
        tenés todo Pro, así que aprovechá:
      </p>
      <ul style="font-size:14px;line-height:1.8;color:#374151;padding-left:20px;margin:0 0 20px;">
        <li>El <b>chat libre</b> — a partir de mañana volvés a las preguntas fijas.</li>
        <li>Los <b>análisis sin freno</b> ({_pro_sem} por semana contra {_plus_sem} en Plus).</li>
      </ul>
      <p style="font-size:14px;color:#374151;line-height:1.6;">
        Si te está sirviendo, podés quedarte en Pro desde
        <a href="{_TRIAL_URL}" style="color:#8B7BFF;text-decoration:none;font-weight:600;">acá</a>.
      </p>
    """
    text = (
        f"{_titulo}\n\n"
        f"Hola {user_name}: mañana pasás a Plus por {plus_days} días más.\n\n"
        f"Hoy todavía tenés el chat libre y los análisis sin freno ({_pro_sem}/semana "
        f"contra {_plus_sem} en Plus). Aprovechalo.\n\n"
        f"Seguir en Pro: {_TRIAL_URL}\n\n— Rendi"
    )
    return _send(to, _titulo, _wrap_html(body_html), text,
                 from_addr=_from_noreply())


def send_trial_plus_started(*, to: str, user_name: str, plus_days: int,
                            pro_days: int) -> bool:
    """El día que de verdad pasa de Pro a Plus.

    ⚠️ DECISIÓN QUE ESTE MAIL CAMBIA. Hasta el 15/10 este aviso iba SÓLO dentro
    de la app, a propósito: ya se avisó la víspera, y dos mails seguidos por lo
    mismo hacen que dejen de abrirlos justo antes del aviso que convierte (el de
    "quedan 3 días"). Nico pidió el mail igual, y el argumento a favor es que el
    cartel de la app dice el ESTADO ("estás en Plus, te quedan N días"), no que
    HOY cambió algo: quien no lo lee se encuentra el chat restringido sin
    explicación y puede creer que Rendi se rompió.

    Por eso este mail NO repite el de la víspera: aquél decía "aprovechá hoy lo
    que vas a perder"; éste dice qué cambió y qué GANA el Plus, que desde el
    15/10 es Rendi entero menos la IA.
    """
    from ai.quota import LIMITS as _L
    _pro_sem = _L["pro"]["analyses_per_week"]
    _plus_sem = _L["plus"]["analyses_per_week"]
    _titulo = f"Ya estás en Plus · te quedan {plus_days} días de prueba"
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">{_titulo}</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        Hola {user_name}: terminaron tus {pro_days} días de Pro y desde hoy estás
        probando el Plus. Te cuento qué cambió, para que no te sorprenda.
      </p>
      <p style="font-size:14px;line-height:1.6;color:#374151;margin:0 0 8px;"><b>Lo que sigue igual</b></p>
      <ul style="font-size:14px;line-height:1.8;color:#374151;padding-left:20px;margin:0 0 16px;">
        <li>Todos tus brokers y tu historial, intactos.</li>
        <li>El diagnóstico completo y los 12 detectores de comportamiento.</li>
        <li>Las alertas, sin tope.</li>
        <li>Las métricas de riesgo completas.</li>
      </ul>
      <p style="font-size:14px;line-height:1.6;color:#374151;margin:0 0 8px;"><b>Lo que cambió</b></p>
      <ul style="font-size:14px;line-height:1.8;color:#374151;padding-left:20px;margin:0 0 20px;">
        <li>El chat vuelve a las <b>preguntas guiadas</b> (en Pro es libre).</li>
        <li>Los análisis con IA pasan de {_pro_sem} a <b>{_plus_sem} por semana</b>.</li>
      </ul>
      <p style="font-size:14px;color:#374151;line-height:1.6;">
        Si la IA es lo que más te sirvió, podés volver a Pro desde
        <a href="{_TRIAL_URL}" style="color:#8B7BFF;text-decoration:none;font-weight:600;">acá</a>.
      </p>
    """
    text = (
        f"{_titulo}\n\n"
        f"Hola {user_name}: terminaron tus {pro_days} días de Pro y desde hoy "
        f"estás probando el Plus.\n\n"
        f"Sigue igual: todos tus brokers, el diagnóstico completo, los 12 "
        f"detectores, las alertas sin tope y las métricas de riesgo.\n\n"
        f"Cambió: el chat vuelve a preguntas guiadas y los análisis con IA pasan "
        f"de {_pro_sem} a {_plus_sem} por semana.\n\n"
        f"Volver a Pro: {_TRIAL_URL}\n\n— Rendi"
    )
    return _send(to, _titulo, _wrap_html(body_html), text,
                 from_addr=_from_noreply())


def send_trial_ending_soon(*, to: str, user_name: str, days_left: int,
                           requiere_plan: bool = False) -> bool:
    """La ventana real para decidir, con los dos planes a la vista.

    `days_left` es OBLIGATORIO (tenía default 2, de cuando el aviso salía a los
    13 días de 15). Lo calcula el cron con el MISMO helper que usa la barra de
    la app, así el mail y la pantalla nunca dicen distinto el mismo día.
    """
    dias = "1 día" if days_left == 1 else f"{days_left} días"
    _queda = 'queda' if days_left == 1 else 'quedan'
    if requiere_plan:
        # Para éste no hay "vuelve a Free": la cuenta queda EN PAUSA. Y lo que
        # de verdad lo mueve no es la lista de features, es que lo que ya cargó
        # deja de actualizarse.
        _que_pasa = (
            f"Hola {user_name}, en {dias} tu cuenta queda en pausa. Todo lo que "
            "cargaste queda guardado —no se borra nada— pero deja de actualizarse "
            "hasta que elijas un plan."
        )
        _que_pasa_txt = (
            f"Hola {user_name}, tu cuenta queda en pausa. Nada se borra, pero "
            "deja de actualizarse hasta que elijas un plan."
        )
    else:
        # El cupo de Free se LEE (estaba escrito "1 análisis"): mismo motivo que
        # en `send_trial_pro_ending` y en `billing/plan_textos.py`.
        from ai.quota import LIMITS as _L
        _free_sem = _L["free"]["analyses_per_week"]
        _que_pasa = (
            f"Hola {user_name}, en {dias} tu cuenta vuelve a Free: {_free_sem} "
            "análisis por semana y el chat con preguntas fijas."
        )
        _que_pasa_txt = (
            f"Hola {user_name}, después tu cuenta vuelve a Free: {_free_sem} "
            "análisis por semana y el chat con preguntas fijas."
        )
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Te {_queda} {dias} de prueba</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        {_que_pasa}
      </p>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 20px;">
        Si Rendi te está sirviendo, <b>Plus</b> mantiene el multi-broker y los
        análisis, y <b>Pro</b> te devuelve el chat libre.
      </p>
      <p style="font-size:14px;color:#374151;line-height:1.6;">
        <a href="{_TRIAL_URL}" style="color:#8B7BFF;text-decoration:none;font-weight:600;">Ver los planes →</a>
      </p>
    """
    text = (
        f"Te {_queda} {dias} de prueba\n\n"
        f"{_que_pasa_txt}\n\n"
        "Plus mantiene el multi-broker y los análisis; Pro te devuelve el chat libre.\n\n"
        f"Ver planes: {_TRIAL_URL}\n\n— Rendi"
    )
    return _send(to, f"Te {_queda} {dias} de prueba en Rendi",
                 _wrap_html(body_html), text, from_addr=_from_noreply())


def send_trial_ended(*, to: str, user_name: str, stats: Optional[dict] = None,
                     total_days: Optional[int] = None,
                     requiere_plan: bool = False) -> bool:
    """El día después. Lleva SU resumen: un dato propio convierte mucho más que
    una lista de features. Si no hay nada que contar, se omite el bloque.

    `total_days` completa la frase "en estos N días": estaba escrito 15 a mano y
    seguía diciendo 15 con una prueba de 20. Sin él, la frase se omite antes que
    mentir.

    `requiere_plan`: la cuenta queda EN PAUSA, no "vuelve a Free". Y cierra
    pidiéndole que cuente en qué se quedó corto — con la prueba sin tarjeta, la
    respuesta a ese mail es la única fuente de por qué no convirtió.
    """
    s = stats or {}
    filas = []
    if s.get("brokers"):
        filas.append(f"{s['brokers']} broker{'s' if s['brokers'] != 1 else ''} conectado{'s' if s['brokers'] != 1 else ''}")
    if s.get("operations"):
        filas.append(f"{s['operations']} operaciones importadas")
    if s.get("analyses"):
        filas.append(f"{s['analyses']} análisis pedidos")
    _ventana = f"En estos {total_days} días" if total_days else "En tu prueba"
    resumen_html = ""
    if filas:
        items = "".join(f"<li>{f}</li>" for f in filas)
        resumen_html = f"""
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 8px;">{_ventana}:</p>
      <ul style="font-size:14px;line-height:1.8;color:#374151;padding-left:20px;margin:0 0 20px;">{items}</ul>"""
    if requiere_plan:
        # Sin `total_days` la frase omite el número en vez de inventarlo: tenía
        # `total_days or 20` escrito a mano, el mismo patrón de número congelado
        # que este archivo vino a limpiar.
        # El VERBO va adentro de cada rama: "se terminó tus 20 días" no concuerda.
        _se_termino = (f"se terminaron tus {total_days} días" if total_days
                       else "se terminó tu prueba")
        _apertura = (
            f"Hola {user_name}, {_se_termino}. Tu cuenta "
            "quedó <b>en pausa</b>: todo lo que cargaste sigue ahí, guardado, "
            "esperándote."
        )
        _cierre = (
            "Elegís un plan y entrás justo donde lo dejaste. No hay que importar "
            "nada de nuevo."
        )
        # Firma personal: es el mail que más información devuelve, porque el que
        # no pagó contesta acá. Ver la regla de la firma en el brand kit.
        _firma = """
      <p style="font-size:14px;line-height:1.6;color:#6b7280;margin:24px 0 0;">
        Si Rendi no te sirvió, contame en qué se quedó corto — respondé este mail
        y lo leo yo. Es la información que más me sirve.
      </p>
      <p style="font-size:14px;line-height:1.6;color:#6b7280;margin:12px 0 0;">Nicolás — Rendi</p>"""
    else:
        _apertura = (
            f"Hola {user_name}, tu cuenta volvió a Free. Tus datos siguen todos "
            "ahí: lo que cambia son los límites."
        )
        _cierre = (
            "Si querés seguir con el chat libre y los análisis completos, elegí un "
            "plan. Cancelás cuando quieras."
        )
        _firma = ""
    body_html = f"""
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Terminó tu prueba</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        {_apertura}
      </p>{resumen_html}
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 20px;">
        {_cierre}
      </p>
      <p style="font-size:14px;color:#374151;line-height:1.6;">
        <a href="{_TRIAL_URL}" style="color:#8B7BFF;text-decoration:none;font-weight:600;">Elegir un plan →</a>
      </p>{_firma}
    """
    _apertura_txt = (
        f"Hola {user_name}, {_se_termino if requiere_plan else ''}. "
        "Tu cuenta quedó en pausa: todo lo que cargaste sigue ahí, guardado."
        if requiere_plan else
        f"Hola {user_name}, tu cuenta volvió a Free. Tus datos siguen todos ahí: "
        "lo que cambia son los límites."
    )
    text = (
        f"Terminó tu prueba\n\n"
        f"{_apertura_txt}\n\n"
        + ((f"{_ventana}: " + ", ".join(filas) + ".\n\n") if filas else "")
        + f"Elegir un plan: {_TRIAL_URL}\n\n"
        + ("Si Rendi no te sirvió, contame en qué se quedó corto: respondé este "
           "mail y lo leo yo.\n\nNicolás — Rendi" if requiere_plan else "— Rendi")
    )
    return _send(to, "Terminó tu prueba de Rendi", _wrap_html(body_html), text,
                 from_addr=_from_noreply())


def send_iol_lab_report_admin(*, to: str, tester_email: str, run_id: int,
                              status: str, summary: str) -> bool:
    """Aviso INTERNO: terminó una corrida del IOL Lab (probe read-only contra la API
    de IOL, PLAN_iol_sync.md). El summary viene ANONIMIZADO por iol_api.mask, pero
    igual se escapa (es texto derivado de respuestas de un tercero)."""
    safe_email = html.escape(tester_email or "")
    safe_summary = html.escape(summary or "")[:20000]
    subject = f"Rendi · IOL Lab run #{run_id} ({status}) — {tester_email}"
    body_html = f"""
      <h1 style="font-size:20px;font-weight:700;margin:0 0 12px;">IOL Lab · corrida #{run_id} · {html.escape(status)}</h1>
      <p style="font-size:14px;color:#374151;margin:0 0 12px;">Tester: <b>{safe_email}</b>. El JSON anonimizado completo está en
      <code>/api/admin/iol-lab/runs</code>.</p>
      <pre style="font-size:12px;line-height:1.45;white-space:pre-wrap;background:#f3f4f6;padding:12px;border-radius:8px;">{safe_summary}</pre>
    """
    text = f"IOL Lab run #{run_id} ({status}) — tester {tester_email}\n\n{summary or ''}"
    return _send(to, subject, _wrap_html(body_html), text,
                 from_addr=_from_noreply(), append_footer=False)
