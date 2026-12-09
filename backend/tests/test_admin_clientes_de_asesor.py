"""El panel de admin y los clientes que administra un asesor (Plan Asesor).

El caso real (05-06/12/2026): el panel listaba a los clientes que da de alta un
asesor mezclados con los usuarios, con mail `cliente.xxxx@shadow.rendi.internal`,
rotulados «sin confirmar» y «Pendiente» —igual que un registro abandonado— y con
el tacho al lado. Parecían cuentas internas de prueba y se borraron 3 clientes
del asesor piloto con todas sus carteras (se recuperaron de la copia nocturna).

Lo que se prueba, todo por HTTP como lo hace el panel:
  · el cliente se crea por el endpoint real del asesor (no a mano);
  · la lista y la búsqueda del panel dicen de quién es, y no «sin confirmar»;
  · borrar, aprobar y dejar en cero desde el panel dan 409 y NO tocan nada;
  · el contador «Pendientes de aprobación» no los cuenta;
  · control: un registro abandonado común se sigue pudiendo borrar (la traba
    no es pareja para todos).

Corre con: cd backend && python3 -m pytest tests/test_admin_clientes_de_asesor.py
"""
import unittest
import uuid
from unittest.mock import patch

from fastapi.testclient import TestClient

import main


def setUpModule():
    global _rl
    _rl = patch("main._check_rate_limit")
    _rl.start()


def tearDownModule():
    _rl.stop()


class ClientesDeAsesorEnElPanel(unittest.TestCase):

    def setUp(self):
        self.http = TestClient(main.app)
        tag = uuid.uuid4().hex[:8]
        conn = main.get_db()
        try:
            self.admin = conn.execute(
                "INSERT INTO users (email, password_hash, approved, is_admin, email_verified) "
                "VALUES (?, 'x', 1, 1, 1)", (f"adm-{tag}@rendi.test",)).lastrowid
            self.asesor = conn.execute(
                "INSERT INTO users (email, name, password_hash, approved, tier, email_verified) "
                "VALUES (?, 'Asesora Prueba', 'x', 1, 'advisor', 1)",
                (f"asesor-{tag}@rendi.test",)).lastrowid
            conn.commit()
        finally:
            conn.close()
        self.h_admin = {"Authorization": f"Bearer {main.create_token(self.admin)}"}
        h_asesor = {"Authorization": f"Bearer {main.create_token(self.asesor)}"}
        # Pendientes ANTES de que exista el cliente (para comparar después).
        self.pendientes_antes = self.http.get(
            "/api/admin/stats", headers=self.h_admin).json()["users_pending"]
        # El camino real: el asesor da de alta al cliente.
        r = self.http.post("/api/advisor/clients", json={"label": "MAS"}, headers=h_asesor)
        self.assertEqual(r.status_code, 200, r.text)
        self.cliente = r.json()["client_uid"]
        conn = main.get_db()
        try:
            # Datos del cliente: lo que no se puede perder.
            conn.execute("INSERT INTO brokers (user_id, name, currency) VALUES (?, 'Balanz', 'ARS')",
                         (self.cliente,))
            conn.commit()
            self.mail_cliente = conn.execute(
                "SELECT email FROM users WHERE id=?", (self.cliente,)).fetchone()["email"]
        finally:
            conn.close()

    def _sigue_entero(self):
        conn = main.get_db()
        try:
            u = conn.execute("SELECT approved FROM users WHERE id=?", (self.cliente,)).fetchone()
            self.assertIsNotNone(u, "la cuenta del cliente desapareció")
            self.assertEqual(u["approved"], 0, "la cuenta quedó aprobada")
            self.assertEqual(conn.execute(
                "SELECT COUNT(*) c FROM brokers WHERE user_id=?", (self.cliente,)).fetchone()["c"], 1)
            self.assertEqual(conn.execute(
                "SELECT status FROM advisor_clients WHERE client_uid=? AND advisor_uid=?",
                (self.cliente, self.asesor)).fetchone()["status"], "active")
        finally:
            conn.close()

    def _fila(self, filas):
        f = [x for x in filas if x["id"] == self.cliente]
        self.assertEqual(len(f), 1)
        return f[0]

    # ── lo que muestra el panel ─────────────────────────────────────────────

    def test_la_busqueda_dice_de_quien_es(self):
        r = self.http.get(f"/api/admin/users/search?q={self.cliente}", headers=self.h_admin)
        self.assertEqual(r.status_code, 200, r.text)
        f = self._fila(r.json())
        self.assertEqual(f["cliente_de_asesor"],
                         {"asesor_uid": self.asesor, "asesor": "Asesora Prueba", "etiqueta": "MAS"})
        self.assertEqual(f["estado"], "cliente_de_asesor")   # NO «sin_confirmar»

    def test_la_lista_completa_dice_de_quien_es(self):
        r = self.http.get("/api/admin/users", headers=self.h_admin)
        self.assertEqual(r.status_code, 200, r.text)
        f = self._fila(r.json())
        self.assertEqual(f["cliente_de_asesor"]["asesor"], "Asesora Prueba")
        self.assertEqual(f["estado"], "cliente_de_asesor")

    def test_un_usuario_comun_no_figura_como_cliente(self):
        r = self.http.get(f"/api/admin/users/search?q={self.asesor}", headers=self.h_admin)
        self.assertIsNone([x for x in r.json() if x["id"] == self.asesor][0]["cliente_de_asesor"])

    def test_pendientes_de_aprobacion_no_lo_cuenta(self):
        despues = self.http.get("/api/admin/stats", headers=self.h_admin).json()["users_pending"]
        self.assertEqual(despues, self.pendientes_antes)

    # ── lo que el panel ya no puede hacerle ─────────────────────────────────

    def test_borrar_da_409_y_no_toca_nada(self):
        r = self.http.delete(f"/api/admin/users/{self.cliente}", headers=self.h_admin)
        self.assertEqual(r.status_code, 409, r.text)
        self.assertIn("MAS", r.json()["detail"])
        self.assertIn("Asesora Prueba", r.json()["detail"])
        self._sigue_entero()

    def test_aprobar_da_409_y_no_toca_nada(self):
        r = self.http.post(f"/api/admin/users/{self.cliente}/approve", headers=self.h_admin)
        self.assertEqual(r.status_code, 409, r.text)
        self._sigue_entero()

    def test_dejar_en_cero_da_409_desde_la_vista_previa(self):
        r = self.http.get("/api/admin/reset-user/preview",
                          params={"email": self.mail_cliente}, headers=self.h_admin)
        self.assertEqual(r.status_code, 409, r.text)
        r = self.http.post("/api/admin/reset-user", headers=self.h_admin,
                           json={"email": self.mail_cliente, "confirmar_email": self.mail_cliente})
        self.assertEqual(r.status_code, 409, r.text)
        self._sigue_entero()

    # ── control: la traba no es para todos ──────────────────────────────────

    def test_un_registro_abandonado_comun_se_sigue_borrando(self):
        conn = main.get_db()
        try:
            otro = conn.execute(
                "INSERT INTO users (email, password_hash, approved, email_verified) "
                "VALUES (?, 'x', 0, 0)", (f"abandonado-{uuid.uuid4().hex[:8]}@rendi.test",)).lastrowid
            conn.commit()
        finally:
            conn.close()
        r = self.http.delete(f"/api/admin/users/{otro}", headers=self.h_admin)
        self.assertEqual(r.status_code, 200, r.text)
        conn = main.get_db()
        try:
            self.assertIsNone(conn.execute("SELECT 1 FROM users WHERE id=?", (otro,)).fetchone())
        finally:
            conn.close()


if __name__ == "__main__":
    unittest.main()
