"""Sin aceptar los Términos y la Política de Privacidad no se crea ninguna cuenta.

Pedido de Nico (2026-12-02): en el registro, una casilla «Acepto los Términos y
Condiciones y la Política de Privacidad» y, sin tildarla, que no se pueda
registrar. La casilla vive en la pantalla (`components/AceptarLegales.jsx`),
pero una casilla de pantalla se saltea mandando el pedido a mano: por eso el
SERVIDOR también lo exige, y guarda cuándo se aceptó (la constancia).

Las puertas por las que una persona crea su acceso a Rendi son DOS:
  · `/api/auth/register` — el registro común;
  · `/api/auth/claim` — «Activá tu cuenta»: el cliente de un asesor toma la
    cuenta que el asesor le cargó. Es su primer ingreso, así que acepta ahí.
(La tercera escritura en `users`, `advisor_create_client`, crea una cuenta en
la que nadie puede entrar hasta el claim: la aceptación es del cliente, no del
asesor, y se pide en el claim.)
Desde el 17/12/2026 hay una tercera puerta, `/api/auth/google` («Continuar con
Google»): también exige `acepta_terminos` para abrir una cuenta nueva. Se
prueba en tests/test_login_con_google.py.

Corre con: cd backend && python3 -m pytest tests/test_legales_al_registrarse.py
"""
import os
import sys
import unittest
import uuid
from urllib.parse import parse_qs, urlparse
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

import main  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

CLAVE = "Password123$"


def setUpModule():
    global _parches
    _parches = [mock.patch("main._check_rate_limit"),
                mock.patch("billing.emails._send", return_value=True)]
    for p in _parches:
        p.start()


def tearDownModule():
    for p in _parches:
        p.stop()


def _fila(sql, params=()):
    conn = main.get_db()
    try:
        return conn.execute(sql, params).fetchone()
    finally:
        conn.close()


def _sql(sql, params=()):
    conn = main.get_db()
    try:
        cur = conn.execute(sql, params)
        conn.commit()
        return cur.lastrowid
    finally:
        conn.close()


class Registro(unittest.TestCase):

    def setUp(self):
        self.http = TestClient(main.app)

    def tearDown(self):
        self.http.cookies.clear()

    def _registrar(self, **extra):
        email = f"legales-{uuid.uuid4().hex[:10]}@rendi.test"
        r = self.http.post("/api/auth/register",
                           json={"email": email, "password": CLAVE, "name": "Ana", **extra})
        return email, r

    def test_sin_la_casilla_no_se_crea_la_cuenta(self):
        email, r = self._registrar()
        self.assertEqual(r.status_code, 400, r.text)
        self.assertIn("aceptar los Términos y Condiciones", r.json()["detail"])
        self.assertIsNone(_fila("SELECT id FROM users WHERE email=?", (email,)),
                          "se creó la cuenta sin aceptar los legales")

    def test_con_la_casilla_destildada_tampoco(self):
        email, r = self._registrar(acepta_terminos=False)
        self.assertEqual(r.status_code, 400, r.text)
        self.assertIsNone(_fila("SELECT id FROM users WHERE email=?", (email,)))

    def test_con_la_casilla_se_crea_y_queda_la_fecha(self):
        email, r = self._registrar(acepta_terminos=True)
        self.assertEqual(r.status_code, 200, r.text)
        fila = _fila("SELECT legales_aceptados_at FROM users WHERE email=?", (email,))
        self.assertIsNotNone(fila, "no se creó la cuenta")
        self.assertTrue(fila["legales_aceptados_at"],
                        "la cuenta se creó pero no quedó cuándo aceptó")


class ActivarLaCuentaDelAsesor(unittest.TestCase):
    """El cliente que cargó un asesor activa su cuenta con el link del mail."""

    def setUp(self):
        self.http = TestClient(main.app)
        # El asesor: una cuenta con el plan de asesor.
        email_asesor, r = Registro._registrar(self, acepta_terminos=True)
        self.assertEqual(r.status_code, 200, r.text)
        self.asesor = _fila("SELECT id FROM users WHERE email=?", (email_asesor,))["id"]
        _sql("UPDATE users SET email_verified=1 WHERE id=?", (self.asesor,))
        self.http.cookies.clear()
        admin = _sql("INSERT INTO users (email, password_hash, approved, is_admin) VALUES (?,?,1,1)",
                     (f"admin-{uuid.uuid4().hex[:8]}@rendi.test", "x"))
        r = self.http.post("/api/admin/billing/grant-comp",
                           params={"email": email_asesor, "plan": "advisor", "days": 30, "force": True},
                           headers={"Authorization": f"Bearer {main.create_token(admin)}"})
        self.assertEqual(r.status_code, 200, r.text)
        self.h_asesor = {"Authorization": f"Bearer {main.create_token(self.asesor)}"}
        r = self.http.post("/api/advisor/clients", json={"label": "Juan P"}, headers=self.h_asesor)
        self.assertEqual(r.status_code, 200, r.text)
        self.cliente = r.json()["client_uid"]
        # La invitación por mail: el link trae el token.
        tokens = []

        def _capturar(**kw):
            tokens.append(parse_qs(urlparse(kw["claim_url"]).query)["token"][0])
            return True
        with mock.patch("billing.emails.send_advisor_claim", side_effect=_capturar):
            r = self.http.post(f"/api/advisor/clients/{self.cliente}/invite",
                               json={"email": f"cliente-{uuid.uuid4().hex[:8]}@rendi.test"},
                               headers=self.h_asesor)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue(tokens, "el mail de la invitación no salió")
        self.token = tokens[-1]

    def tearDown(self):
        self.http.cookies.clear()

    def _activar(self, **extra):
        r = self.http.post("/api/auth/claim",
                           json={"token": self.token, "new_password": "unaClaveLarga1", **extra})
        self.http.cookies.clear()
        return r

    def test_sin_la_casilla_no_activa_y_el_link_sigue_sirviendo(self):
        r = self._activar()
        self.assertEqual(r.status_code, 400, r.text)
        self.assertIn("aceptar los Términos y Condiciones", r.json()["detail"])
        fila = _fila("SELECT approved, legales_aceptados_at FROM users WHERE id=?", (self.cliente,))
        self.assertFalse(fila["approved"], "la cuenta quedó activa sin aceptar los legales")
        self.assertFalse(fila["legales_aceptados_at"])
        # El rechazo es ANTES de gastar el link: tildando, el mismo link activa.
        r = self._activar(acepta_terminos=True)
        self.assertEqual(r.status_code, 200, r.text)

    def test_con_la_casilla_activa_y_queda_la_fecha(self):
        r = self._activar(acepta_terminos=True)
        self.assertEqual(r.status_code, 200, r.text)
        fila = _fila("SELECT approved, legales_aceptados_at FROM users WHERE id=?", (self.cliente,))
        self.assertTrue(fila["approved"])
        self.assertTrue(fila["legales_aceptados_at"], "activó pero no quedó cuándo aceptó")


if __name__ == "__main__":
    unittest.main()
