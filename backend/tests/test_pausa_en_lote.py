"""«¿Está en pausa?» decidido para muchas cuentas a la vez, y que diga lo mismo
que para una sola.

🔴 POR QUÉ EXISTE (11/12/2026). /admin tardaba en abrir. La lista de usuarios
preguntaba `cuenta_en_pausa` + `motivo_de_pausa` cuenta por cuenta: 2-3
consultas cada una, releyendo la fila de `users` que la lista ya tenía. Hasta
el fin del beta (1/11) eso afectaba a unas decenas de cuentas; después, a casi
todas. Medido con 1.150 usuarios: **2.720 consultas** para dibujar la lista
(5.434 con 2.300). Desde que la base está en Supabase cada consulta es una ida
y vuelta por la red (~2,7 ms): ~7 s sólo de viaje, y creciendo con cada
registro.

El arreglo decide la pausa (y el plan) para una LISTA de cuentas con un par de
consultas, y la pregunta de una sola cuenta —la del muro— es esa misma con una
lista de uno. Dos cosas que este archivo vigila:

1. **Que la regla no cambió.** Trece tipos de cuenta con lo que cada una tiene
   que ver, por los tres caminos de producción: el muro (402 en un pedido de
   datos), `/api/auth/me` y la columna Estado del panel (lista y búsqueda). La
   tabla se escribió y se corrió en verde ANTES del cambio.
2. **Que las consultas no crecen con la cantidad de cuentas.** La lista del
   panel, la del mail a las cuentas en pausa y la del mail libre: el mismo
   número de consultas con pocas cuentas que con muchas. Contado con el
   rastreo de SQLite (en Postgres el número es el mismo: son las mismas
   sentencias), así que esa parte corre sólo sobre SQLite.

Todo por HTTP, como en producción.
Corre con: cd backend && python3 -m pytest tests/test_pausa_en_lote.py -q
"""
import os
import unittest
import uuid
from datetime import datetime, timedelta
from unittest.mock import patch

from fastapi.testclient import TestClient

import main

AHORA = datetime.utcnow()
FUTURO = (AHORA + timedelta(days=20)).isoformat()
PASADO = (AHORA - timedelta(days=5)).isoformat()


def setUpModule():
    global _rl
    _rl = patch("main._check_rate_limit")
    _rl.start()


def tearDownModule():
    _rl.stop()


# nombre → (columnas de users, sub de MercadoPago, lo que tiene que dar)
# lo que tiene que dar = (en_pausa, motivo, estado_en_el_panel)
CASOS = {
    "sin_marca":            (dict(requires_plan=0), None,
                             (False, None, None)),
    "prueba_terminada":     (dict(trial_started_at=PASADO, credit_active_until=PASADO), None,
                             (True, "prueba_terminada", "en_pausa")),
    "prueba_usada":         (dict(), None,
                             (True, "prueba_usada", "en_pausa")),
    "plan_terminado":       (dict(tier="free", credit_anchor_plan="plus",
                                  trial_started_at=PASADO), None,
                             (True, "plan_terminado", "en_pausa")),
    "pro_vigente":          (dict(tier="pro", credit_active_until=FUTURO,
                                  credit_anchor_plan="pro"), None,
                             (False, None, None)),
    "plus_vencido_sin_sub": (dict(tier="plus", credit_active_until=PASADO,
                                  credit_anchor_plan="plus"), None,
                             (True, "plan_terminado", "en_pausa")),
    "plus_vencido_con_sub": (dict(tier="plus", credit_active_until=PASADO,
                                  credit_anchor_plan="plus"), "authorized",
                             (False, None, None)),
    "pro_vencido_cancelada": (dict(tier="pro", credit_active_until=PASADO,
                                   credit_anchor_plan="pro"), "cancelled",
                              (True, "plan_terminado", "en_pausa")),
    "probando_pro":         (dict(pro_trial_until=FUTURO), None,
                             (False, None, None)),
    "asesor_vigente":       (dict(tier="advisor", credit_active_until=FUTURO,
                                  credit_anchor_plan="advisor"), None,
                             (False, None, None)),
    "admin":                (dict(is_admin=1), None,
                             (False, None, None)),
    "sin_confirmar":        (dict(email_verified=0), None,
                             (None, None, "sin_confirmar")),
    "cliente_de_asesor":    (dict(approved=0, managed_by="ASESOR"), None,
                             (None, None, "cliente_de_asesor")),
}


class _Base(unittest.TestCase):

    def setUp(self):
        self.client = TestClient(main.app)
        self.tag = uuid.uuid4().hex[:8]
        conn = main.get_db()
        try:
            cur = conn.execute(
                "INSERT INTO users (email, password_hash, approved, is_admin, email_verified) "
                "VALUES (?, 'x', 1, 1, 1)", (f"adm-{self.tag}@rendi.test",))
            self.admin = cur.lastrowid
            cur = conn.execute(
                "INSERT INTO users (email, name, password_hash, approved, email_verified, tier, "
                "credit_active_until) VALUES (?, 'Asesora', 'x', 1, 1, 'advisor', ?)",
                (f"asesora-{self.tag}@rendi.test", FUTURO))
            self.asesora = cur.lastrowid
            conn.commit()
        finally:
            conn.close()
        self.h = {"Authorization": f"Bearer {main.create_token(self.admin)}"}
        self._mails = patch("billing.emails._send", return_value=True)
        self._mails.start()
        self.addCleanup(self._mails.stop)

    def _cuenta(self, nombre, columnas, sub=None):
        cols = {"requires_plan": 1, "approved": 1, "email_verified": 1, "is_admin": 0,
                **columnas}
        if cols.get("managed_by") == "ASESOR":
            cols["managed_by"] = self.asesora
        cols["email"] = f"{nombre}-{self.tag}-{uuid.uuid4().hex[:6]}@rendi.test"
        cols["name"] = nombre.replace("_", " ")
        cols["password_hash"] = "x"
        conn = main.get_db()
        try:
            uid = conn.execute(
                f"INSERT INTO users ({', '.join(cols)}) VALUES ({', '.join('?' for _ in cols)})",
                tuple(cols.values())).lastrowid
            if sub:
                conn.execute(
                    "INSERT INTO subscriptions (user_id, external_reference, period, status, "
                    "amount_ars) VALUES (?, ?, 'monthly', ?, 1000)",
                    (uid, f"ref-{uid}-{self.tag}", sub))
            conn.commit()
            return uid
        finally:
            conn.close()

    def _armar_casos(self):
        return {n: (self._cuenta(n, cols, sub), esperado)
                for n, (cols, sub, esperado) in CASOS.items()}


class LaReglaNoCambia(_Base):

    def test_el_muro_y_auth_me_dicen_lo_de_la_tabla(self):
        for nombre, (uid, (en_pausa, motivo, _)) in self._armar_casos().items():
            if en_pausa is None:
                continue   # no entran solas: sin confirmar / cliente sin reclamar
            with self.subTest(nombre):
                h = {"Authorization": f"Bearer {main.create_token(uid)}"}
                me = self.client.get("/api/auth/me", headers=h)
                self.assertEqual(me.status_code, 200, me.text)
                self.assertEqual(me.json()["cuenta_en_pausa"], en_pausa)
                self.assertEqual(me.json()["pausa_motivo"], motivo)
                datos = self.client.get("/api/brokers", headers=h)
                self.assertEqual(datos.status_code, 402 if en_pausa else 200, datos.text)

    def test_el_panel_dice_lo_de_la_tabla_en_la_lista_y_en_la_busqueda(self):
        casos = self._armar_casos()
        r = self.client.get("/api/admin/users", headers=self.h)
        self.assertEqual(r.status_code, 200, r.text)
        filas = {u["id"]: u for u in r.json()}
        busqueda = self.client.get(f"/api/admin/users/search?q={self.tag}&limit=100",
                                   headers=self.h)
        self.assertEqual(busqueda.status_code, 200, busqueda.text)
        encontradas = {u["id"]: u for u in busqueda.json()}
        for nombre, (uid, (_, motivo, estado)) in casos.items():
            for de_donde, filas_ in (("lista", filas), ("búsqueda", encontradas)):
                with self.subTest(nombre, en=de_donde):
                    self.assertIn(uid, filas_)
                    self.assertEqual(filas_[uid]["estado"], estado)
                    self.assertEqual(filas_[uid]["pausa_motivo"],
                                     motivo if estado == "en_pausa" else None)

    def test_el_mail_a_las_cuentas_en_pausa_lista_a_las_de_la_tabla(self):
        casos = self._armar_casos()
        r = self.client.post("/api/admin/email/reactivar-pausa",
                             json={"confirm": False}, headers=self.h)
        self.assertEqual(r.status_code, 200, r.text)
        cuerpo = r.json()
        listadas = {f["id"]: f for f in cuerpo["nuevos"] + cuerpo["ya_recibieron"]}
        for nombre, (uid, (en_pausa, motivo, estado)) in casos.items():
            with self.subTest(nombre):
                if estado == "en_pausa":
                    self.assertIn(uid, listadas)
                    self.assertEqual(listadas[uid]["motivo"], motivo)
                else:
                    self.assertNotIn(uid, listadas)

    def test_el_mail_libre_ve_el_plan_efectivo(self):
        casos = self._armar_casos()
        esperado = {"pro_vigente": "pro", "plus_vencido_con_sub": "plus",
                    "asesor_vigente": "advisor", "plus_vencido_sin_sub": "free",
                    "pro_vencido_cancelada": "free", "prueba_usada": "free",
                    "probando_pro": "pro"}
        for plan in ("free", "plus", "pro"):
            r = self.client.post("/api/admin/email/broadcast",
                                 json={"subject": "hola", "body": "hola", "plan": plan},
                                 headers=self.h)
            self.assertEqual(r.status_code, 200, r.text)
            cuerpo = r.json()
            ids = {f["id"] for f in (cuerpo.get("recipients") or cuerpo.get("preview") or [])}
            for nombre, tier in esperado.items():
                with self.subTest(nombre, plan=plan):
                    uid = casos[nombre][0]
                    self.assertEqual(uid in ids, tier == plan)


@unittest.skipIf(os.environ.get("DATABASE_URL"), "el conteo se hace con el rastreo de SQLite")
class LasConsultasNoCrecenConLasCuentas(_Base):
    """La misma pantalla con 6 cuentas en pausa y con 46: mismo número de
    consultas. Antes eran ~3 más por cada cuenta."""

    def _contar(self, metodo, ruta, **kw):
        n = {"c": 0}
        original = main.get_db

        def contada():
            c = original()
            c.set_trace_callback(lambda s: n.__setitem__(
                "c", n["c"] + (0 if s.lstrip().upper().startswith("PRAGMA") else 1)))
            return c

        with patch("main.get_db", contada):
            r = getattr(self.client, metodo)(ruta, headers=self.h, **kw)
        self.assertEqual(r.status_code, 200, r.text)
        return n["c"]

    def _sumar_en_pausa(self, cuantas):
        for i in range(cuantas):
            self._cuenta(f"pausa{i}", dict(trial_started_at=PASADO, credit_active_until=PASADO,
                                           tier="free"))

    def _no_crece(self, metodo, ruta, **kw):
        self._sumar_en_pausa(6)
        antes = self._contar(metodo, ruta, **kw)
        self._sumar_en_pausa(40)
        despues = self._contar(metodo, ruta, **kw)
        self.assertEqual(despues, antes,
                         f"{ruta}: {antes} consultas con 6 cuentas en pausa y {despues} con 46")

    def test_lista_de_usuarios_del_panel(self):
        self._no_crece("get", "/api/admin/users")

    def test_mail_a_las_cuentas_en_pausa(self):
        self._no_crece("post", "/api/admin/email/reactivar-pausa", json={"confirm": False})

    def test_mail_libre(self):
        self._no_crece("post", "/api/admin/email/broadcast",
                       json={"subject": "hola", "body": "hola", "plan": "free"})


if __name__ == "__main__":
    unittest.main()
