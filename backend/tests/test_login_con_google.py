"""«Continuar con Google» (`/api/auth/google`, 17/12/2026).

Pedido de Nico: registrarse y entrar con Google. Lo que se prueba:
  · sin `GOOGLE_CLIENT_ID` la puerta está apagada (503);
  · la credencial se verifica DE VERDAD: firma con las llaves de Google, `aud`
    = nuestro client ID, `iss` de Google, no vencida, mail verificado. Las
    llaves son un par RSA armado acá; sólo se reemplaza la lectura de la red
    (`google_login._pedir_jwks`), no la verificación;
  · mail nuevo → la cuenta nace por `_alta_de_cuenta` (la misma del registro):
    verificada, con los legales, el origen y el anuncio, y corre lo que corre
    /verify-email (`_al_verificar_el_mail`);
  · cuenta verificada → entra; su contraseña sigue sirviendo;
  · cuenta SIN verificar → queda verificada y la contraseña vieja deja de
    servir (quien registró el mail de otro se queda afuera); con «¿Olvidaste tu
    contraseña?» el dueño se pone una.

Corre con: cd backend && python3 -m pytest tests/test_login_con_google.py
"""
import os
import sys
import time
import unittest
import uuid
from unittest import mock
from urllib.parse import parse_qs, urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

import main  # noqa: E402
import google_login  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from jose import jwk, jwt  # noqa: E402
from cryptography.hazmat.primitives import serialization  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import rsa  # noqa: E402

CLIENT_ID = "123-prueba.apps.googleusercontent.com"
KID = "llave-de-prueba"
CLAVE = "Password123$"


def _par_rsa():
    priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    priv_pem = priv.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption()).decode()
    pub_pem = priv.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
    return priv_pem, pub_pem


# La de Google (la que publica en su JWKS) y otra cualquiera.
PRIV, PUB = _par_rsa()
PRIV_AJENA, _ = _par_rsa()
JWK_PUBLICA = dict(jwk.construct(PUB, "RS256").to_dict(), kid=KID, use="sig")


def _credencial(email, *, llave=PRIV, kid=KID, **cambios):
    ahora = int(time.time())
    claims = {
        "iss": "https://accounts.google.com",
        "aud": CLIENT_ID,
        "sub": "1098765432",
        "email": email,
        "email_verified": True,
        "name": "Ana Prueba",
        "iat": ahora,
        "exp": ahora + 3600,
    }
    claims.update(cambios)
    claims = {k: v for k, v in claims.items() if v is not None}
    return jwt.encode(claims, llave, algorithm="RS256", headers={"kid": kid})


def setUpModule():
    global _parches
    _parches = [
        mock.patch("main._check_rate_limit"),
        mock.patch("billing.emails._send", return_value=True),
        mock.patch("google_login._pedir_jwks", return_value=([JWK_PUBLICA], 3600)),
        mock.patch.dict(os.environ, {"GOOGLE_CLIENT_ID": CLIENT_ID}),
    ]
    for p in _parches:
        p.start()


def tearDownModule():
    for p in reversed(_parches):
        p.stop()


def _fila(sql, params=()):
    conn = main.get_db()
    try:
        return conn.execute(sql, params).fetchone()
    finally:
        conn.close()


def _email(prefijo="google"):
    return f"{prefijo}-{uuid.uuid4().hex[:10]}@rendi.test"


class Base(unittest.TestCase):

    def setUp(self):
        google_login.olvidar_llaves()
        self.http = TestClient(main.app)

    def tearDown(self):
        self.http.cookies.clear()

    def _google(self, credencial, **extra):
        return self.http.post("/api/auth/google",
                              json={"credential": credencial, "acepta_terminos": True, **extra})

    def _registrar_con_clave(self, email):
        r = self.http.post("/api/auth/register",
                           json={"acepta_terminos": True, "email": email, "password": CLAVE, "name": "Ana"})
        self.assertEqual(r.status_code, 200, r.text)
        self.http.cookies.clear()

    def _login(self, email, clave=CLAVE):
        r = self.http.post("/api/auth/login", json={"email": email, "password": clave})
        self.http.cookies.clear()
        return r


class LaPuertaApagada(Base):

    def test_sin_client_id_contesta_503_y_no_crea_nada(self):
        email = _email()
        with mock.patch.dict(os.environ, {"GOOGLE_CLIENT_ID": ""}):
            r = self._google(_credencial(email))
        self.assertEqual(r.status_code, 503)
        self.assertIsNone(_fila("SELECT id FROM users WHERE email=?", (email,)))


class LaCredencialSeVerifica(Base):
    """Cada una de estas credenciales trae un mail nuevo: si pasara, abriría
    una cuenta. Ninguna puede."""

    def _rechazada(self, credencial, email):
        r = self._google(credencial)
        self.assertEqual(r.status_code, 401, r.text)
        self.assertNotIn(main.COOKIE_NAME, r.cookies)
        self.assertIsNone(_fila("SELECT id FROM users WHERE email=?", (email,)))

    def test_firmada_con_otra_llave(self):
        e = _email()
        self._rechazada(_credencial(e, llave=PRIV_AJENA), e)

    def test_con_una_llave_que_google_no_publica(self):
        e = _email()
        self._rechazada(_credencial(e, llave=PRIV_AJENA, kid="otra"), e)

    def test_para_otra_aplicacion(self):
        e = _email()
        self._rechazada(_credencial(e, aud="otro-sitio.apps.googleusercontent.com"), e)

    def test_sin_aud(self):
        e = _email()
        self._rechazada(_credencial(e, aud=None), e)

    def test_de_otro_emisor(self):
        e = _email()
        self._rechazada(_credencial(e, iss="https://evil.example.com"), e)

    def test_vencida(self):
        e = _email()
        hace_dos_horas = int(time.time()) - 7200
        self._rechazada(_credencial(e, iat=hace_dos_horas - 3600, exp=hace_dos_horas), e)

    def test_mail_no_verificado_por_google(self):
        e = _email()
        self._rechazada(_credencial(e, email_verified=False), e)

    def test_algo_que_no_es_un_jwt(self):
        r = self._google("esto-no-es-un-jwt-de-google-para-nada")
        self.assertEqual(r.status_code, 401)

    def test_alg_none_no_pasa(self):
        """El agujero clásico: un token sin firma que dice `alg: none`."""
        import base64
        import json

        def b64(d):
            return base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()
        e = _email()
        ahora = int(time.time())
        falso = ".".join([
            b64({"alg": "none", "kid": KID}),
            b64({"iss": "accounts.google.com", "aud": CLIENT_ID, "email": e,
                 "email_verified": True, "iat": ahora, "exp": ahora + 3600}),
            "",
        ])
        self._rechazada(falso, e)

    def test_google_caido_es_503_no_401(self):
        google_login.olvidar_llaves()
        with mock.patch("google_login._pedir_jwks",
                        side_effect=google_login.GoogleNoDisponible("sin red")):
            r = self._google(_credencial(_email()))
        self.assertEqual(r.status_code, 503)

    def test_emisor_sin_https_tambien_es_google(self):
        r = self._google(_credencial(_email(), iss="accounts.google.com"))
        self.assertEqual(r.status_code, 200, r.text)


class MailNuevo(Base):

    def test_crea_la_cuenta_verificada_y_entra(self):
        email = _email()
        with mock.patch("main._al_verificar_el_mail", wraps=main._al_verificar_el_mail) as al_verificar:
            r = self._google(_credencial(email.upper()),
                             origen="meta-anuncios/paid/conversion_2026-12",
                             origen_anuncio="c2_tradingview")
        self.assertEqual(r.status_code, 200, r.text)
        d = r.json()
        self.assertTrue(d["nuevo"])
        self.assertTrue(d["completo_registro"])
        self.assertTrue(d["verified"])
        self.assertIn("token", d)
        self.assertEqual(d["name"], "Ana Prueba")
        self.assertIn(main.COOKIE_NAME, r.cookies)
        # Lo que corre /verify-email al verificar, una vez.
        al_verificar.assert_called_once()

        u = _fila("SELECT * FROM users WHERE email=?", (email,))  # en minúsculas
        self.assertIsNotNone(u)
        self.assertEqual(u["email_verified"], 1)
        self.assertEqual(u["name"], "Ana Prueba")
        self.assertIsNotNone(u["legales_aceptados_at"])
        self.assertEqual(u["origen"], "meta-anuncios/paid/conversion_2026-12")
        self.assertEqual(u["origen_anuncio"], "c2_tradingview")
        # Una contraseña que nadie conoce, no vacía (el login la verifica).
        self.assertTrue(u["password_hash"])
        self.assertFalse(main.pwd_ctx.verify("", u["password_hash"]))
        # Sin código de verificación pendiente: no hace falta.
        self.assertIsNone(_fila(
            "SELECT id FROM email_verification_codes WHERE user_id=?", (u["id"],)))

        # La cookie abre la sesión de esa cuenta.
        me = self.http.get("/api/auth/me")
        self.assertEqual(me.status_code, 200, me.text)
        self.assertEqual(me.json()["email"], email)

    def test_la_misma_alta_que_el_registro(self):
        """`requires_plan` (el paywall de los nuevos) lo decide la misma función
        que en el registro con contraseña."""
        email = _email()
        with mock.patch("main._alta_de_cuenta", wraps=main._alta_de_cuenta) as alta:
            r = self._google(_credencial(email))
        self.assertEqual(r.status_code, 200, r.text)
        alta.assert_called_once()
        self.assertTrue(alta.call_args.kwargs["mail_verificado"])

    def test_sin_aceptar_los_legales_no_se_crea(self):
        email = _email()
        r = self.http.post("/api/auth/google", json={"credential": _credencial(email)})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["detail"], main.LEGALES_SIN_ACEPTAR)
        self.assertIsNone(_fila("SELECT id FROM users WHERE email=?", (email,)))

    def test_con_el_registro_cerrado_no_se_crea(self):
        email = _email()
        with mock.patch("main.ALLOW_REGISTRATION", False):
            r = self._google(_credencial(email))
        self.assertEqual(r.status_code, 403)
        self.assertIsNone(_fila("SELECT id FROM users WHERE email=?", (email,)))

    def test_la_segunda_vez_entra_sin_crear_otra(self):
        email = _email()
        self.assertTrue(self._google(_credencial(email)).json()["nuevo"])
        self.http.cookies.clear()
        r = self._google(_credencial(email))
        self.assertEqual(r.status_code, 200, r.text)
        self.assertFalse(r.json()["nuevo"])
        self.assertFalse(r.json()["completo_registro"])
        self.assertEqual(_fila("SELECT COUNT(*) AS n FROM users WHERE email=?", (email,))["n"], 1)

    def test_puede_ponerse_contrasena_con_olvide_mi_contrasena(self):
        email = _email()
        self.assertEqual(self._google(_credencial(email)).status_code, 200)
        self.http.cookies.clear()
        with mock.patch("billing.emails.send_password_reset") as mandar:
            r = self.http.post("/api/auth/forgot-password", json={"email": email})
        self.assertEqual(r.status_code, 200, r.text)
        token = parse_qs(urlparse(mandar.call_args.kwargs["reset_url"]).query)["token"][0]
        r = self.http.post("/api/auth/reset-password",
                           json={"token": token, "new_password": "OtraClave123$"})
        self.assertEqual(r.status_code, 200, r.text)
        self.http.cookies.clear()
        self.assertEqual(self._login(email, "OtraClave123$").status_code, 200)


class CuentaQueYaExiste(Base):

    def test_verificada_entra_y_su_contrasena_sigue_sirviendo(self):
        email = _email()
        self._registrar_con_clave(email)
        main_conn = main.get_db()
        main_conn.execute("UPDATE users SET email_verified=1 WHERE email=?", (email,))
        main_conn.commit()
        main_conn.close()

        with mock.patch("main._al_verificar_el_mail") as al_verificar:
            r = self._google(_credencial(email))
        self.assertEqual(r.status_code, 200, r.text)
        self.assertFalse(r.json()["nuevo"])
        self.assertFalse(r.json()["completo_registro"])
        self.assertEqual(r.json()["name"], "Ana")
        al_verificar.assert_not_called()
        self.http.cookies.clear()
        self.assertEqual(self._login(email).status_code, 200)

    def test_verificada_no_exige_la_casilla(self):
        """Quien ya tiene cuenta aceptó al registrarse: entrar no le pide nada."""
        email = _email()
        self.assertEqual(self._google(_credencial(email)).status_code, 200)
        self.http.cookies.clear()
        r = self.http.post("/api/auth/google", json={"credential": _credencial(email)})
        self.assertEqual(r.status_code, 200, r.text)

    def test_sin_verificar_queda_verificada_y_la_clave_vieja_no_sirve(self):
        """Alguien registró el mail de Ana con SU contraseña y nunca lo pudo
        confirmar. Cuando Ana entra con Google, la cuenta es de ella: la
        contraseña de quien se adelantó deja de abrirla."""
        email = _email()
        self._registrar_con_clave(email)
        uid = _fila("SELECT id FROM users WHERE email=?", (email,))["id"]
        self.assertIsNotNone(_fila(
            "SELECT id FROM email_verification_codes WHERE user_id=? AND used_at IS NULL", (uid,)))

        with mock.patch("main._al_verificar_el_mail", wraps=main._al_verificar_el_mail) as al_verificar:
            r = self._google(_credencial(email))
        self.assertEqual(r.status_code, 200, r.text)
        self.assertFalse(r.json()["nuevo"])
        self.assertTrue(r.json()["completo_registro"])
        al_verificar.assert_called_once()

        u = _fila("SELECT email_verified, password_changed_at FROM users WHERE id=?", (uid,))
        self.assertEqual(u["email_verified"], 1)
        self.assertIsNotNone(u["password_changed_at"])
        # Los códigos que había quedaron cerrados.
        self.assertIsNone(_fila(
            "SELECT id FROM email_verification_codes WHERE user_id=? AND used_at IS NULL", (uid,)))
        # La sesión que dio Google sirve…
        me = self.http.get("/api/auth/me")
        self.assertEqual(me.status_code, 200, me.text)
        self.http.cookies.clear()
        # …y la contraseña del que se registró, no.
        self.assertEqual(self._login(email).status_code, 401)


class LaPuertaDeLaSesion(unittest.TestCase):
    """La pantalla pasa por AuthContext.entrar cuando una ruta pone la cookie
    (frontend/src/__guards__/puerta-de-la-sesion.test.js). Esta ruta la pone:
    tiene que estar en esa lista."""

    def test_la_ruta_esta_en_las_entradas_del_frontend(self):
        guardian = os.path.join(os.path.dirname(BACKEND), "frontend", "src", "__guards__",
                                "puerta-de-la-sesion.test.js")
        with open(guardian, encoding="utf-8") as f:
            self.assertIn("'/api/auth/google'", f.read())


if __name__ == "__main__":
    unittest.main()
