"""Los 5 lotes de TZXS7 cargados a mano con el precio viejo ×100 se corrigen al
arrancar, una sola vez, sin tocar la caja (02/12/2026).

«Agregar posición» completa solo el precio actual y, si se escribe cuánto se pagó,
saca la cantidad dividiendo. Hasta `0bb1331b` el precio de un bono en pesos era el
de cada 100 nominales leído como de 1 (TZXS7 a 110,8 en vez de 1,108): la cantidad
salió 100 veces más chica. Con el precio ya corregido, esos lotes valían 100 veces
menos que su costo, el guard anti-distorsión los rechazaba y quedaban al costo.

Los números son los de producción (sólo cantidades, precios y costos; ningún dato
de la persona). Entra por `main.reparaciones_de_arranque`, lo que corre cada boot.
"""
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)
os.environ.setdefault("SECRET_KEY", "test-secret")

import main  # noqa: E402
import snapshots_job as sj  # noqa: E402

UID = 1228
# (id, cantidad mala, costo guardado, precio de compra guardado) — tal como en prod.
MALOS = [
    (596508, 86.273063, None, 108.4),      # costo vacío: de antes del arreglo del 10/10
    (598869, 316.3628, 35053.0, 110.8),
    (598979, 912.8, 101183.88, 110.85),
    (613595, 14.650022, 1651.79, 112.75),
    (620980, 16.138657, 1839.0, 113.95),
]
BUENO = (560223, 100485.0, 105697.92, 1.05)   # un lote de la misma cuenta que vino bien
PRECIO_HOY = 1.1515                          # TZXS7: 115,15 cada 100 nominales


class LosBonosAManoSeCorrigenAlArrancar(unittest.TestCase):

    def setUp(self):
        self.conn = main.get_db()
        self.conn.execute("DELETE FROM positions WHERE user_id IN (?, ?)", (UID, UID + 1))
        for pid, q, inv, bp in MALOS + [BUENO]:
            self.conn.execute(
                "INSERT INTO positions (id, user_id, broker, asset, is_cash, buy_price, quantity, "
                "invested, commissions, currency, asset_type) "
                "VALUES (?,?,?,?,0,?,?,?,0,'ARS','BOND')",
                (pid, UID, "PPI", "TZXS7", bp, q, inv))
        # Otra cuenta con un lote idéntico a uno malo pero OTRO id: no se toca.
        self.conn.execute(
            "INSERT INTO positions (id, user_id, broker, asset, is_cash, buy_price, quantity, "
            "invested, commissions, currency, asset_type) "
            "VALUES (?,?,?,?,0,?,?,?,0,'ARS','BOND')",
            (999001, UID + 1, "PPI", "TZXS7", 110.8, 316.3628, 35053.0))
        self.conn.execute("DELETE FROM positions WHERE user_id=? AND is_cash=1", (UID,))
        self.conn.execute(
            "INSERT INTO positions (user_id, broker, asset, is_cash, invested, currency) "
            "VALUES (?,?,?,1,?, 'ARS')", (UID, "PPI", "ARS", 50000.0))
        self.conn.commit()

    def tearDown(self):
        self.conn.execute("DELETE FROM positions WHERE user_id IN (?, ?)", (UID, UID + 1))
        self.conn.commit()
        self.conn.close()

    def _lote(self, pid):
        return self.conn.execute(
            "SELECT quantity, invested, buy_price FROM positions WHERE id=?", (pid,)).fetchone()

    def _caja(self):
        return self.conn.execute(
            "SELECT invested FROM positions WHERE user_id=? AND is_cash=1", (UID,)).fetchone()[0]

    def test_cantidad_por_100_precio_entre_100_y_el_costo_intacto(self):
        main.reparaciones_de_arranque(self.conn)
        for pid, q, inv, bp in MALOS:
            r = self._lote(pid)
            self.assertAlmostEqual(r["quantity"], q * 100, places=4, msg=pid)
            self.assertAlmostEqual(r["buy_price"], bp / 100, places=6, msg=pid)
            # El costo es la plata que salió: igual. El vacío, completado con lo debitado.
            self.assertAlmostEqual(r["invested"], inv if inv is not None else 9352.0, places=2, msg=pid)

    def test_ahora_vale_a_mercado_y_no_al_costo(self):
        main.reparaciones_de_arranque(self.conn)
        for pid, *_ in MALOS:
            r = self._lote(pid)
            mkt = r["quantity"] * PRECIO_HOY
            self.assertTrue(sj._trust_mkt_value(mkt, r["invested"], "BOND"), pid)
            self.assertTrue(0.9 < mkt / r["invested"] < 1.2, pid)

    def test_no_toca_la_caja_ni_otros_lotes_y_corre_una_sola_vez(self):
        main.reparaciones_de_arranque(self.conn)
        self.assertEqual(self._caja(), 50000.0)
        r = self._lote(BUENO[0])
        self.assertEqual((r["quantity"], r["invested"], r["buy_price"]), BUENO[1:])
        r = self._lote(999001)
        self.assertEqual((r["quantity"], r["buy_price"]), (316.3628, 110.8))
        antes = [tuple(self._lote(pid)) for pid, *_ in MALOS]
        self.assertEqual(main._reparar_bonos_a_mano_cada_100(self.conn), 0)
        main.reparaciones_de_arranque(self.conn)
        self.assertEqual([tuple(self._lote(pid)) for pid, *_ in MALOS], antes)


if __name__ == "__main__":
    unittest.main()
