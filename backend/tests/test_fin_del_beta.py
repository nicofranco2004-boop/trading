"""1/11/2026: darle la prueba de 20 días a los ~1.300 que ya estaban.

Hasta hoy la prueba arranca sola al verificar el mail y nada más. Esto es la
herramienta de UNA VEZ para el día que Rendi sale del beta, y lo que hay que
blindar no es "¿anda?" sino "¿a quién toca y en qué orden?".

Los dos riesgos, y el primero es de los caros:

  1. ⭐ EL ORDEN. Si se pone la marca de "tiene que elegir plan" ANTES de que la
     prueba arranque, esa persona entra a Rendi y se encuentra el muro EL DÍA 1,
     sin un solo día de prueba. Ya pasó en producción en septiembre con un caso
     suelto; acá serían 1.300 a la vez. Por eso la marca se escribe SÓLO si la
     prueba arrancó, y hay un test que lo fuerza a fallar para comprobarlo.
  2. ⭐ A QUIÉN NO TOCAR. Al que paga, al asesor, al del plan regalado, al que
     ya está probando y al cliente de un asesor. A cualquiera de ellos, arrancar
     una prueba le pisaría el crédito que está usando.

Y la decisión de Nico del 15/10 — «prueba para todos»: la marca de "esta casilla
ya usó su prueba" se borra, porque existe para que nadie la repita BORRÁNDOSE LA
CUENTA, no para castigar a los que probaron Rendi durante el beta.

Corre con: cd backend && python3 -m pytest tests/test_fin_del_beta.py
"""
import os
import sys
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

TMP_DB = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
TMP_DB.close()
os.environ["DB_PATH"] = TMP_DB.name

import main                                              # noqa: E402
from ai import quota                                      # noqa: E402
from billing import trial as tr                           # noqa: E402


class Base(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        from fastapi.testclient import TestClient
        cls.client = TestClient(main.app)

    def setUp(self):
        self.conn = main.get_db()
        try:
            self.conn.rollback()
        except Exception:
            pass
        for t in ("credit_ledger", "subscriptions", "trial_consumed",
                  "trial_email_log", "users"):
            try:
                self.conn.execute(f"DELETE FROM {t}")
            except Exception:
                pass
        self.conn.commit()
        for var in ("TRIALS_ENABLED", "TRIALS_MONTHLY_CAP", "PAYWALL_NUEVOS"):
            os.environ.pop(var, None)
        from billing import emails as _em
        self._orig = {}
        for fn in ("send_trial_started", "send_welcome_free"):
            if hasattr(_em, fn):
                self._orig[fn] = getattr(_em, fn)
                setattr(_em, fn, lambda **kw: True)

    def tearDown(self):
        from billing import emails as _em
        for fn, orig in getattr(self, "_orig", {}).items():
            setattr(_em, fn, orig)
        try:
            self.conn.rollback()
        except Exception:
            pass
        self.conn.close()

    # ── el mundo del beta ───────────────────────────────────────────────────

    def _del_beta(self, *, verificado=1, admin=0, managed_by=None, tier=None):
        cur = self.conn.execute(
            "INSERT INTO users (email, password_hash, approved, email_verified, "
            "                   is_admin, managed_by, tier, requires_plan) "
            "VALUES (?,?,1,?,?,?,?,0)",
            (f"{uuid.uuid4().hex[:8]}@rendi.test", "x", verificado, admin,
             managed_by, tier))
        self.conn.commit()
        return cur.lastrowid

    def _paga(self, uid):
        ts = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
        self.conn.execute(
            "INSERT INTO subscriptions (user_id, status, external_reference, "
            "  period, amount_ars, created_at) "
            "VALUES (?, 'authorized', ?, 'monthly', 8900, ?)",
            (uid, f"rendi-{uid}-plus-monthly", ts))
        self.conn.execute("UPDATE users SET tier='plus' WHERE id=?", (uid,))
        self.conn.commit()

    def _con_credito(self, uid, plan="pro", dias=90):
        """Plan regalado desde admin: tier + crédito, sin suscripción."""
        self.conn.execute(
            "UPDATE users SET tier=?, credit_active_until=? WHERE id=?",
            (plan, (datetime.utcnow() + timedelta(days=dias)).isoformat(), uid))
        self.conn.commit()

    def _espiar_bienvenida(self):
        """Espía `send_trial_started` y lo DEVUELVE al terminar el test.

        Sin devolverlo, el espía queda puesto: el `setUp` del test siguiente
        guarda como "original" lo que encuentra —que ya es este espía— y a partir
        de ahí ningún test vuelve a ver el mail de verdad. Pasó: un test empezó a
        fallar por el espía de OTRO."""
        from billing import emails as _em
        previo = _em.send_trial_started
        recibido = {}

        def _fake(**kw):
            recibido.update(kw)
            recibido.setdefault("_veces", 0)
            recibido["_veces"] += 1
            return True

        _em.send_trial_started = _fake
        # ⚠️ NO con `addCleanup`: eso corre DESPUÉS del tearDown, así que volvía
        # a dejar el espía puesto justo cuando el archivo terminaba — y los 6
        # tests de `test_ritmo_de_envio` que miran la bienvenida pasaban a fallar
        # en la suite completa (solos pasaban). El tearDown de Base ya restaura
        # el original desde `self._orig`; con eso alcanza.
        del previo
        return recibido

    def _marca(self, uid):
        return self.conn.execute(
            "SELECT COALESCE(requires_plan,0) c FROM users WHERE id=?",
            (uid,)).fetchone()["c"]

    def _tiene_prueba(self, uid):
        return self.conn.execute(
            "SELECT trial_started_at FROM users WHERE id=?",
            (uid,)).fetchone()["trial_started_at"] is not None


class LaVistaPrevia(Base):

    def test_por_defecto_NO_escribe_nada(self):
        uid = self._del_beta()
        d = tr.fin_del_beta(self.conn)
        self.assertFalse(d["aplicado"])
        self.assertEqual(d["les_arranca_la_prueba"], 1)
        self.assertFalse(self._tiene_prueba(uid), "arrancó la prueba sin que se lo pidieran")
        self.assertEqual(self._marca(uid), 0, "puso la marca sin que se lo pidieran")

    def test_dice_los_dias_que_va_a_dar(self):
        self.assertEqual(tr.fin_del_beta(self.conn)["dias_de_prueba"],
                         tr.TRIAL_TOTAL_DAYS)


class AQuienLeArranca(Base):

    def test_al_del_beta_le_arranca_la_prueba_Y_le_pone_la_marca(self):
        uid = self._del_beta()
        tr.fin_del_beta(self.conn, apply=True)
        self.assertTrue(self._tiene_prueba(uid))
        self.assertEqual(self._marca(uid), 1)
        self.assertEqual(quota.get_tier(self.conn, uid), "pro",
                         "arranca en Pro, como cualquier prueba")

    def test_y_NO_queda_en_pausa_el_dia_1(self):
        """⭐ Lo que de verdad se está comprando con el orden: que al entrar vea
        Rendi y no el muro."""
        uid = self._del_beta()
        tr.fin_del_beta(self.conn, apply=True)
        self.assertFalse(
            main.cuenta_en_pausa(self.conn, uid),
            "le pusimos la marca sin prueba: se come el muro el día 1")

    def test_al_que_YA_PROBÓ_en_el_beta_tambien(self):
        """⭐ «Prueba para todos» (Nico, 15/10). `trial_consumed` sobrevive a
        todo —para eso existe— así que hay que borrarle la marca o su prueba no
        arranca y la marca de plan lo manda al muro."""
        uid = self._del_beta()
        self.assertTrue(tr.start(self.conn, uid).get("ok"))      # su prueba vieja
        # Se le vence y vuelve a free, como los ~20 del beta.
        atras = timedelta(days=tr.TRIAL_TOTAL_DAYS + 30)
        row = self.conn.execute(
            "SELECT trial_started_at, credit_active_until, trial_ends_at "
            "FROM users WHERE id=?", (uid,)).fetchone()
        self.conn.execute(
            "UPDATE users SET trial_started_at=?, credit_active_until=?, "
            "                 trial_ends_at=?, tier='free', requires_plan=0 WHERE id=?",
            ((datetime.fromisoformat(row["trial_started_at"]) - atras).isoformat(),
             (datetime.fromisoformat(row["credit_active_until"]) - atras).isoformat(),
             (datetime.fromisoformat(row["trial_ends_at"]) - atras).isoformat(), uid))
        self.conn.commit()
        self.assertEqual(quota.get_tier(self.conn, uid), "free")

        d = tr.fin_del_beta(self.conn, apply=True)
        self.assertEqual(d["fallaron"], [], f"no le arrancó la prueba: {d['fallaron']}")
        self.assertEqual(quota.get_tier(self.conn, uid), "pro")
        self.assertFalse(main.cuenta_en_pausa(self.conn, uid))

    def test_al_que_YA_RECIBIO_los_avisos_le_vuelven_a_salir(self):
        """⭐⭐ La tercera marca, y la peor de las tres: no impide la prueba, la
        deja MUDA. `trial_email_log` tiene clave (user_id, kind), así que a quien
        ya recibió los avisos de su prueba vieja los CUATRO le quedan
        bloqueados en la nueva. Esa persona pasaría los 20 días sin un solo mail
        y se encontraría el muro sin ningún aviso — lo contrario de lo que
        promete el anuncio del fin del beta."""
        uid = self._del_beta()
        for k in (tr.MAIL_STARTED, tr.MAIL_PRO_ENDING,
                  tr.MAIL_ENDING_SOON, tr.MAIL_ENDED):
            self.conn.execute(
                "INSERT INTO trial_email_log (user_id, kind, sent_at) VALUES (?,?,?)",
                (uid, k, datetime.utcnow().isoformat()))
        self.conn.commit()
        for k in (tr.MAIL_STARTED, tr.MAIL_ENDING_SOON):
            self.assertTrue(tr._already_sent(self.conn, uid, k),
                            "el montaje no reproduce el caso")

        # Se espía la bienvenida: es el único de los cuatro que sale AHORA.
        recibido = self._espiar_bienvenida()

        tr.fin_del_beta(self.conn, apply=True)

        # La bienvenida volvió a salir de verdad…
        self.assertEqual(recibido.get("_veces"), 1,
                         "su prueba nueva arrancó sin mail de bienvenida")
        # …y los tres que vienen DESPUÉS quedaron desbloqueados, que es lo que
        # decide si los próximos 20 días tienen avisos o son mudos.
        for k in (tr.MAIL_PRO_ENDING, tr.MAIL_ENDING_SOON, tr.MAIL_ENDED):
            self.assertFalse(
                tr._already_sent(self.conn, uid, k),
                f"«{k}» sigue bloqueado: su prueba nueva va a ser muda")

    def test_el_mail_de_bienvenida_dice_que_viene_del_FIN_DEL_BETA(self):
        """⭐ Pedido de Nico: que a todos los de la tanda les llegue un mail
        diciendo que arrancó su prueba y en qué consiste. Ese mail YA existía y
        ya salía (es `send_trial_started`, uno por persona). Lo que le faltaba
        era decir POR QUÉ llega: alguien que usa Rendi gratis hace meses no pidió
        ninguna prueba, y "arrancó tu prueba" a secas se lee como un error."""
        uid = self._del_beta()
        recibido = self._espiar_bienvenida()

        tr.fin_del_beta(self.conn, apply=True)

        self.assertTrue(recibido, "no salió el mail de bienvenida")
        self.assertTrue(recibido.get("del_beta"),
                        "el mail no aclara que viene del fin del beta")
        # Y lo que el mail cuenta de la prueba sale de las constantes, no a mano.
        self.assertEqual(recibido.get("pro_days"), tr.TRIAL_PRO_DAYS)
        self.assertEqual(recibido.get("total_days"), tr.TRIAL_TOTAL_DAYS)
        self.assertTrue(recibido.get("requiere_plan"),
                        "le va a decir que vuelve a Free, y queda en PAUSA")

    def test_al_que_se_registra_NORMAL_no_le_habla_del_beta(self):
        """El contraveneno: quien se registra hoy no tiene idea de qué beta le
        hablan."""
        uid = self._del_beta()
        recibido = self._espiar_bienvenida()
        tr.start(self.conn, uid)
        self.assertFalse(recibido.get("del_beta"))

    def test_al_que_no_verifico_el_mail_le_pone_la_marca_SIN_quemar_la_prueba(self):
        """Arrancársela ahora le quemaría los 20 días sin que entre nunca.
        `verify_email` se la arranca el día que aparezca — el camino que ya
        existe para cualquiera que se registra."""
        uid = self._del_beta(verificado=0)
        d = tr.fin_del_beta(self.conn, apply=True)
        self.assertEqual(d["marca_sin_prueba_por_no_verificar"], 1)
        self.assertFalse(self._tiene_prueba(uid))
        self.assertEqual(self._marca(uid), 1)


class AQuienNoToca(Base):

    def test_al_que_PAGA_no_le_arranca_la_prueba_pero_SI_lo_marca(self):
        """Hasta el 2/12 este test pedía `marca == 0`, y eso era el agujero: al
        que pagaba el 1/11 se lo salteaba sin marca, y el día que dejó de pagar
        volvió al plan gratis de antes para siempre. La prueba no (le pisaría
        el plan); la marca sí, y mientras paga no le cambia nada."""
        uid = self._del_beta()
        self._paga(uid)
        d = tr.fin_del_beta(self.conn, apply=True)
        self.assertEqual(d["salteados"]["paga"], 1)
        self.assertEqual(d["marca_sin_prueba_por_tener_plan"], 1)
        self.assertFalse(self._tiene_prueba(uid))
        self.assertEqual(self._marca(uid), 1)
        self.assertFalse(main.cuenta_en_pausa(self.conn, uid),
                         "le puso el muro a alguien que está pagando")

    def test_al_del_plan_REGALADO_no_le_arranca_la_prueba_pero_SI_lo_marca(self):
        """Tier pro por crédito de admin, sin suscripción: arrancarle una prueba
        le pisaría el crédito que está usando."""
        uid = self._del_beta()
        self._con_credito(uid)
        d = tr.fin_del_beta(self.conn, apply=True)
        self.assertEqual(d["salteados"]["no_es_free"], 1)
        self.assertFalse(self._tiene_prueba(uid))
        self.assertEqual(self._marca(uid), 1)
        self.assertFalse(main.cuenta_en_pausa(self.conn, uid))

    def test_la_vista_previa_los_cuenta_sin_marcar(self):
        uid = self._del_beta()
        self._con_credito(uid)
        d = tr.fin_del_beta(self.conn)
        self.assertEqual(d["marca_sin_prueba_por_tener_plan"], 1)
        self.assertEqual(self._marca(uid), 0, "la vista previa escribió")

    def test_al_ADMIN_no_lo_toca(self):
        uid = self._del_beta(admin=1)
        d = tr.fin_del_beta(self.conn, apply=True)
        self.assertEqual(d["salteados"]["admin"], 1)
        self.assertEqual(self._marca(uid), 0)

    def test_al_CLIENTE_DE_UN_ASESOR_no_lo_toca(self):
        """El plan lo paga el asesor; el cliente no tiene que elegir nada. Es la
        misma excepción que ya hace el muro (`main.cuenta_en_pausa`)."""
        asesor = self._del_beta()
        uid = self._del_beta(managed_by=asesor)
        d = tr.fin_del_beta(self.conn, apply=True)
        self.assertEqual(d["salteados"]["cliente_de_asesor"], 1)
        self.assertEqual(self._marca(uid), 0)

    def test_al_que_YA_ESTA_PROBANDO_no_le_reinicia_la_prueba(self):
        uid = self._del_beta()
        self.assertTrue(tr.start(self.conn, uid).get("ok"))
        antes = self.conn.execute(
            "SELECT trial_ends_at FROM users WHERE id=?", (uid,)).fetchone()[0]
        tr.fin_del_beta(self.conn, apply=True)
        despues = self.conn.execute(
            "SELECT trial_ends_at FROM users WHERE id=?", (uid,)).fetchone()[0]
        self.assertEqual(antes, despues, "le reinició la prueba que estaba corriendo")


class SePuedeCorrerDosVeces(Base):

    def test_la_segunda_corrida_no_reinicia_nada(self):
        uid = self._del_beta()
        tr.fin_del_beta(self.conn, apply=True)
        fin1 = self.conn.execute(
            "SELECT trial_ends_at FROM users WHERE id=?", (uid,)).fetchone()[0]

        d2 = tr.fin_del_beta(self.conn, apply=True)
        fin2 = self.conn.execute(
            "SELECT trial_ends_at FROM users WHERE id=?", (uid,)).fetchone()[0]
        self.assertEqual(fin1, fin2, "la segunda corrida le dio 20 días más")
        self.assertEqual(d2["salteados"]["ya_tenia_la_marca"], 1)
        self.assertEqual(d2["les_arranca_la_prueba"], 0)


class SiLaPruebaNoArranca(Base):
    """⭐ El test que protege el ORDEN, y la única forma de probarlo es romper
    el arranque a propósito."""

    def test_si_start_falla_NO_se_pone_la_marca(self):
        uid = self._del_beta()
        original = tr.start
        try:
            tr.start = lambda conn, user_id, **kw: {"ok": False, "reason": "roto"}
            d = tr.fin_del_beta(self.conn, apply=True)
        finally:
            tr.start = original

        self.assertEqual(len(d["fallaron"]), 1)
        self.assertEqual(
            self._marca(uid), 0,
            "puso la marca sin prueba: esa persona se come el muro el día 1")
        self.assertFalse(main.cuenta_en_pausa(self.conn, uid))


class PorLaPuertaReal(Base):

    def _admin(self):
        cur = self.conn.execute(
            "INSERT INTO users (email, password_hash, approved, email_verified, "
            "                   is_admin, requires_plan) VALUES (?,?,1,1,1,0)",
            (f"jefe{uuid.uuid4().hex[:6]}@rendi.test", "x"))
        self.conn.commit()
        return cur.lastrowid

    def test_la_tanda_corta_la_lista(self):
        """⭐ `?limite=N` para repartirlo en tandas. No es un capricho técnico:
        un dominio que manda un puñado de mails por día y de golpe manda 1.300
        en 13 minutos es señal de spam para Gmail y Outlook, por buena que sea la
        autenticación. Y de paso reparte el muro del día 21, que si no le cae a
        1.300 personas la misma mañana."""
        jefe = self._admin()
        for _ in range(5):
            self._del_beta()
        h = {"Authorization": f"Bearer {main.create_token(jefe)}"}
        d = self.client.post("/api/admin/billing/fin-del-beta?limite=2",
                             headers=h).json()
        self.assertEqual(d["les_arranca_la_prueba"], 2,
                         "la tanda no cortó la lista")

    def test_las_tandas_AVANZAN_de_verdad(self):
        """⭐⭐ El bug que esto vigila: el tope contaba FILAS MIRADAS. Con tope
        300 sobre 1.300 usuarios, la primera tanda miraba las filas 1-300 (de las
        que el admin y los que pagan se saltean) y arrancaba ~290; la segunda
        volvía a mirar las MISMAS filas, ya marcadas, y arrancaba un puñado.
        Apretando cinco veces, la prueba le llegaba a ~310 de 1.300 — y los
        números del panel daban bien, porque cada tanda informaba su propio cero.

        Ahora el tope cuenta pruebas ARRANCADAS, así que las tandas avanzan."""
        jefe = self._admin()          # se saltea, y antes consumía un lugar
        for _ in range(6):
            self._del_beta()
        h = {"Authorization": f"Bearer {main.create_token(jefe)}"}

        # Tres tandas de 2 tienen que cubrir a los 6, no a 2 y nada más.
        arrancados = 0
        for vuelta in range(3):
            d = tr.fin_del_beta(self.conn, apply=True, limit=2)
            arrancados += d["les_arranca_la_prueba"]
            self.assertEqual(d["les_arranca_la_prueba"], 2,
                             f"la tanda {vuelta + 1} arrancó "
                             f"{d['les_arranca_la_prueba']} en vez de 2")
        self.assertEqual(arrancados, 6, "las tandas no avanzaron")

        # Y la cuarta no encuentra a nadie: está todo hecho.
        d = tr.fin_del_beta(self.conn, apply=True, limit=2)
        self.assertEqual(d["les_arranca_la_prueba"], 0)
        self.assertFalse(d["quedan_para_la_proxima_tanda"])

    def test_avisa_cuando_el_tope_cortó_la_lista(self):
        for _ in range(4):
            self._del_beta()
        d = tr.fin_del_beta(self.conn, limit=2)
        self.assertTrue(d["quedan_para_la_proxima_tanda"],
                        "cortó la lista y no lo dijo")

    def test_es_solo_para_admin(self):
        uid = self._del_beta()
        r = self.client.post("/api/admin/billing/fin-del-beta",
                             headers={"Authorization": f"Bearer {main.create_token(uid)}"})
        self.assertEqual(r.status_code, 403)

    def test_el_endpoint_no_aplica_sin_que_se_lo_pidan(self):
        jefe = self._admin()
        uid = self._del_beta()
        h = {"Authorization": f"Bearer {main.create_token(jefe)}"}
        r = self.client.post("/api/admin/billing/fin-del-beta", headers=h)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertFalse(r.json()["aplicado"])
        self.assertEqual(self._marca(uid), 0)

        # ⚠️ Con `apply=1` el endpoint arranca un HILO DE FONDO y contesta al
        # instante: son 1.300 mails de bienvenida, entre 7 y 22 minutos, y el
        # proxy corta el pedido mucho antes. Así que acá se comprueba que
        # ARRANCA, no el efecto — el efecto lo cubren los 15 tests que llaman a
        # `fin_del_beta` directo, sin hilo de por medio.
        r2 = self.client.post("/api/admin/billing/fin-del-beta?apply=1", headers=h)
        self.assertEqual(r2.status_code, 200, r2.text)
        self.assertIn("nota", r2.json())
        self.assertNotIn("aplicado", r2.json(),
                         "contesta como si hubiera terminado y recién arrancó")


class ElAgujeroDelUnoDeNoviembre(PorLaPuertaReal):
    """2/12/2026 — el caso real, de punta a punta y por las puertas reales.

    El 1/11 una cuenta del beta tenía un regalo de 30 días de Pro dado desde
    /admin. La herramienta la salteó sin marca (no era free ese día), el regalo
    venció el 19/11, y volvió al plan gratis de antes: en /admin decía "free" y
    seguía usando Rendi, sin fecha de fin. Otra cuenta: le arrancó la prueba
    pero la marca no se grabó (el error se tragaba) y la herramienta la contó
    como hecha.

    Lo que se mira es lo que ve la persona: el endpoint de datos (200 mientras
    tiene el regalo, 402 cuando se le termina) y la frase del muro."""

    def _regalar(self, uid, dias=30):
        """El botón «Regalar» del panel: /api/admin/billing/grant-comp."""
        from unittest.mock import patch
        from billing import emails
        email = self.conn.execute(
            "SELECT email FROM users WHERE id=?", (uid,)).fetchone()["email"]
        with patch.object(emails, "_send", return_value=True):
            r = self.client.post(
                "/api/admin/billing/grant-comp",
                params={"email": email, "plan": "pro", "days": dias},
                headers={"Authorization": f"Bearer {main.create_token(self._admin())}"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue(r.json().get("ok"), r.text)

    def _se_vence_el_regalo(self, uid):
        self.conn.execute(
            "UPDATE users SET credit_active_until=? WHERE id=?",
            ((datetime.utcnow() - timedelta(days=1)).isoformat(), uid))
        self.conn.commit()

    def _h(self, uid):
        return {"Authorization": f"Bearer {main.create_token(uid)}"}

    def test_al_vencerse_el_regalo_queda_en_pausa_y_el_muro_dice_que_termino_su_plan(self):
        uid = self._del_beta()
        self._regalar(uid)

        tr.fin_del_beta(self.conn, apply=True)
        self.assertFalse(self._tiene_prueba(uid), "le pisó el regalo con una prueba")

        # Mientras le dura el regalo, nada cambia.
        r = self.client.get("/api/positions", headers=self._h(uid))
        self.assertEqual(r.status_code, 200, r.text)

        self._se_vence_el_regalo(uid)
        self.assertEqual(quota.get_tier(self.conn, uid), "free")

        r = self.client.get("/api/positions", headers=self._h(uid))
        self.assertEqual(r.status_code, main.CUENTA_EN_PAUSA,
                         "se le terminó el regalo y sigue usando Rendi gratis")
        me = self.client.get("/api/auth/me", headers=self._h(uid)).json()
        self.assertTrue(me["cuenta_en_pausa"])
        # Nunca hizo la prueba en esta cuenta: "Ya usaste tu prueba" sería mentira.
        self.assertEqual(me["pausa_motivo"], "plan_terminado")

    def test_si_la_marca_no_se_graba_lo_dice_y_re_correrla_la_pone(self):
        uid = self._del_beta()
        original = tr._poner_marca_de_plan_requerido
        try:
            tr._poner_marca_de_plan_requerido = lambda conn, user_id: False
            d = tr.fin_del_beta(self.conn, apply=True)
        finally:
            tr._poner_marca_de_plan_requerido = original

        self.assertEqual(d["les_arranca_la_prueba"], 0, "la contó como hecha")
        self.assertEqual(d["fallaron"], [{"id": uid, "motivo": "prueba_sin_marca"}])
        self.assertEqual(self._marca(uid), 0)

        # La prueba quedó corriendo: la segunda vuelta la ve con plan y la marca.
        d2 = tr.fin_del_beta(self.conn, apply=True)
        self.assertEqual(d2["fallaron"], [])
        self.assertEqual(d2["marca_sin_prueba_por_tener_plan"], 1)
        self.assertEqual(self._marca(uid), 1)


if __name__ == "__main__":
    unittest.main()
