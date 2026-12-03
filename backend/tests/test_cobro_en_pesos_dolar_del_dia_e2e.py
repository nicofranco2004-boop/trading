"""E2E: un dividendo o interés importado en PESOS entra a la ganancia realizada con
el dólar de SU DÍA — el mismo con que entran los aportes — y no con el de la config.

Caso real (2026-12-02, reparando las cauciones de un cliente de un asesor): 651.203
pesos de interés salieron del capital aportado como US$ 419,76 (el dólar de cada
día, ~1.551) y entraron a la ganancia realizada como US$ 460,22 (el `tc_blue` de la
config, 1.415). La ganancia total cerraba; el reparto realizada / no realizada no.
Con cobros de 2023 (dólar de 350 a 1.000) el corrimiento es de 2 a 4 veces.

El persister (`_persist_dividend_or_interest`) dividía por el `tc_blue` de la config;
los aportes (`_apply_cash_flow`) usan el dólar estampado en la vista previa. Ahora
los dos salen de la misma regla (`persister.dolares_de_un_cobro`).

Corre el MISMO camino que producción: vista previa → `main.import_confirm` (con su
recálculo mensual) → `main.import_revert`. Mide lo que ve el usuario: ganancia
realizada y capital aportado de cada mes, y el número de la pestaña Cobros.

Corre con: cd backend && python3 -m pytest tests/test_cobro_en_pesos_dolar_del_dia_e2e.py
"""
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

TMP_DB = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
TMP_DB.close()
os.environ["DB_PATH"] = TMP_DB.name

from importing import pipeline as pl

import main


HDR = ("Descripcion,Ticker,Tipo de Instrumento,Concertacion,Cantidad,Precio,"
       "Liquidacion,Moneda,Importe,_hoja\n")

CSV = (HDR +
    # 2023: el dólar valía ~380–470. Aporte y un dividendo en pesos.
    "Recibo de Cobro / 1,,,2023-03-01,0,-1,2023-03-01,Pesos,3800000,mov\n"
    "Dividendo en efectivo / GGAL,GGAL,Acciones,2023-05-10,0,-1,2023-05-10,Pesos,47000,mov\n"
    # 2026: aporte y una caución colocadora (el caso real): el neto es interés.
    "Recibo de Cobro / 2,,,2026-08-03,0,-1,2026-08-03,Pesos,26000000,mov\n"
    "Boleto / 8895532 / APCOLCON / 0 / $,,,2026-08-11,0,-1,2026-08-11,Pesos,-25000000,mov\n"
    "Boleto / 8895533 / APCOLFUT / 1 / $,,,2026-08-11,0,-1,2026-08-12,Pesos,25013200,mov\n"
).encode("utf-8")

# El dólar de cada día (MEP), y uno de config DISTINTO a todos: si la ganancia
# se pasara con el de la config, el test lo ve.
MEP = {"2023-03-01": 380.0, "2023-05-10": 470.0, "2026-08-03": 1300.0, "2026-08-11": 1320.0}
TC_CONFIG = 1415.0

DIVIDENDO_ARS, INTERES_ARS = 47_000.0, 13_200.0
DIVIDENDO_USD = DIVIDENDO_ARS / MEP["2023-05-10"]     # 100,00
INTERES_USD = INTERES_ARS / MEP["2026-08-11"]         #  10,00
APORTADO_USD = 3_800_000 / MEP["2023-03-01"] + 26_000_000 / MEP["2026-08-03"]   # 30.000


class CobroEnPesosDolarDelDia(unittest.TestCase):
    BROKER = "Balanz"
    VERSION_FX = None          # None = cuenta nueva (nace con dólar histórico, v2)

    def setUp(self):
        self.conn = main.get_db()
        # `fx_rates_daily` es GLOBAL: primero y en su propio try.
        try:
            self.conn.execute("DELETE FROM fx_rates_daily")
        except Exception:
            pass
        for t in ("import_op_links", "import_normalized_tx", "import_raw_rows",
                  "import_batches", "operations", "positions", "monthly_entries",
                  "snapshots", "config", "brokers", "users"):
            try:
                self.conn.execute(f"DELETE FROM {t}")
            except Exception:
                pass
        for d, v in MEP.items():
            self.conn.execute(
                "INSERT INTO fx_rates_daily (date, blue_venta, mep_venta) VALUES (?,?,?)",
                (d, v * 1.02, v))
        self.uid = self.conn.execute(
            "INSERT INTO users (email, password_hash, approved) VALUES (?,?,1)",
            ("cobro_pesos@rendi.test", "x")).lastrowid
        self.conn.execute("INSERT INTO brokers (user_id, name, currency) VALUES (?,?,?)",
                          (self.uid, self.BROKER, "ARS"))
        self._config("tc_blue", str(TC_CONFIG))
        if self.VERSION_FX:
            self._config("fx_version", self.VERSION_FX)
        self.conn.commit()
        with self.conn:
            payload = pl.run_preview(
                self.conn, uid=self.uid, file_bytes=CSV, file_name="movimientos.csv",
                broker_hint=self.BROKER, parser_format="balanz_movimientos")
        self.batch_id = payload["session_id"]
        # El confirm REAL: persistencia + rebuild + el recálculo mensual que
        # rearma la ganancia realizada desde `operations`.
        main.import_confirm(main.ImportConfirmIn(session_id=self.batch_id), self.uid)

    def tearDown(self):
        self.conn.close()

    def _config(self, k, v):
        self.conn.execute(
            "INSERT INTO config (user_id, key, value) VALUES (?,?,?) "
            "ON CONFLICT (key, user_id) DO UPDATE SET value=EXCLUDED.value", (self.uid, k, v))

    def _mensual(self):
        return {(int(r["year"]), int(r["month"])): r for r in self.conn.execute(
            "SELECT year, month, deposits, withdrawals, pnl_realized FROM monthly_entries "
            "WHERE user_id=? AND broker='global'", (self.uid,)).fetchall()}

    def _cobros(self):
        """(operación, fila importada) de cada dividendo/interés."""
        return [(r["op_type"], float(r["pnl_usd"]), float(r["gross_amount_usd"]))
                for r in self.conn.execute(
                    """SELECT o.op_type, o.pnl_usd, n.gross_amount_usd
                         FROM import_normalized_tx n JOIN operations o ON o.id = n.created_operation_id
                        WHERE n.batch_id=? AND n.operation_type IN ('DIVIDEND','INTEREST')
                        ORDER BY n.date""", (self.batch_id,)).fetchall()]


class CuentaConDolarHistorico(CobroEnPesosDolarDelDia):
    """Cuenta nueva (v2): aportes y cobros, cada uno al dólar de su día."""

    def test_la_ganancia_realizada_es_el_cobro_al_dolar_de_su_dia(self):
        m = self._mensual()
        # places=2: la ganancia se guarda en centavos de dólar. Con el dólar de la
        # config daría 33,22 y 9,33.
        self.assertAlmostEqual(float(m[(2023, 5)]["pnl_realized"]), DIVIDENDO_USD, places=2)
        self.assertAlmostEqual(float(m[(2026, 8)]["pnl_realized"]), INTERES_USD, places=2)

    def test_el_aporte_usa_el_mismo_dolar_de_su_dia(self):
        m = self._mensual()
        aportado = sum(float(r["deposits"] or 0) - float(r["withdrawals"] or 0) for r in m.values())
        self.assertAlmostEqual(aportado, APORTADO_USD, places=2)

    def test_ganancia_y_pestana_cobros_dicen_lo_mismo(self):
        # La pestaña Cobros muestra el dólar estampado de la fila importada; la
        # ganancia realizada suma el de la operación. Antes eran dos números.
        cobros = self._cobros()
        self.assertEqual([c[0] for c in cobros], ["Dividendo", "Interés"])
        for op_type, pnl, estampado in cobros:
            self.assertAlmostEqual(pnl, round(estampado, 2), places=6, msg=op_type)

    def test_revertir_deja_la_ganancia_en_cero(self):
        main.import_revert(self.batch_id, 0, self.uid)
        for k, r in self._mensual().items():
            self.assertAlmostEqual(float(r["pnl_realized"] or 0), 0.0, places=4, msg=str(k))
        n = self.conn.execute(
            "SELECT COUNT(*) c FROM operations WHERE user_id=? AND op_type IN ('Dividendo','Interés')",
            (self.uid,)).fetchone()["c"]
        self.assertEqual(n, 0)


class CuentaViejaQueSeMigraAlImportar(CobroEnPesosDolarDelDia):
    """Cuenta vieja (v1). La vista previa estampa sus filas con el dólar del día del
    import; después del confirm, la migración automática (`_auto_migrar_fx_post_import`
    → `fx_migrate.migrate_user_fx`) la pasa al dólar histórico y re-estampa cada fila
    en pesos con el de su fecha. Los aportes siguen ese re-estampado (el recálculo lee
    la fila); la ganancia de los cobros, guardada en `operations`, se quedaba con el
    dólar viejo. Rojo antes de `reanotar_ganancia_de_cobros`: 33,22 en vez de 100."""
    VERSION_FX = "v1"

    def test_la_cuenta_quedo_migrada(self):
        from fx import fx_version_lectura, FX_V2
        self.assertEqual(fx_version_lectura(self.conn, self.uid), FX_V2)

    def test_aportes_y_cobros_quedan_al_dolar_de_su_dia(self):
        m = self._mensual()
        aportado = sum(float(r["deposits"] or 0) - float(r["withdrawals"] or 0) for r in m.values())
        self.assertAlmostEqual(aportado, APORTADO_USD, places=2)
        self.assertAlmostEqual(float(m[(2023, 5)]["pnl_realized"]), DIVIDENDO_USD, places=2)
        self.assertAlmostEqual(float(m[(2026, 8)]["pnl_realized"]), INTERES_USD, places=2)
        for op_type, pnl, estampado in self._cobros():
            self.assertAlmostEqual(pnl, round(estampado, 2), places=6, msg=op_type)




class PuestaAlDiaDeLoGuardado(CobroEnPesosDolarDelDia):
    """Lo importado ANTES del arreglo quedó con la ganancia al dólar de la config. La
    puesta al día del arranque (`main._poner_al_dia_cobros_en_pesos`, OK de Nico del
    03/12) lo deja igual que importado hoy, sin tocar el aportado ni lo dudoso."""

    def setUp(self):
        super().setUp()
        # Lo que escribía el persister de antes: monto ÷ el dólar de la config.
        with self.conn:
            self.conn.execute(
                "UPDATE operations SET pnl_usd = ROUND(quantity / ?, 2) "
                "WHERE user_id=? AND op_type IN ('Dividendo','Interés')",
                (TC_CONFIG, self.uid))
            main._recalc_pnl_realized_from_ops(self.conn, self.uid)
        self.assertAlmostEqual(float(self._mensual()[(2023, 5)]["pnl_realized"]), 33.22, places=2)

    def _aportado(self):
        return sum(float(r["deposits"] or 0) - float(r["withdrawals"] or 0)
                   for r in self._mensual().values())

    def test_pone_al_dia_la_ganancia_realizada(self):
        aportado = self._aportado()
        r = main._poner_al_dia_cobros_en_pesos()
        self.assertEqual((r["cuentas"], r["cambiadas"], r["fallidas"]), (1, 2, 0), r)
        m = self._mensual()
        self.assertAlmostEqual(float(m[(2023, 5)]["pnl_realized"]), DIVIDENDO_USD, places=2)
        self.assertAlmostEqual(float(m[(2026, 8)]["pnl_realized"]), INTERES_USD, places=2)
        for op_type, pnl, estampado in self._cobros():
            self.assertAlmostEqual(pnl, round(estampado, 2), places=6, msg=op_type)
        self.assertAlmostEqual(self._aportado(), aportado, places=4)

    def test_una_segunda_corrida_no_hace_nada(self):
        main._poner_al_dia_cobros_en_pesos()
        from importing import persister as ps
        self.assertEqual(ps.cuentas_con_cobros_desfasados(self.conn), [])
        self.assertEqual(main._poner_al_dia_cobros_en_pesos()["cuentas"], 0)

    def test_una_fila_que_no_dice_pesos_no_se_toca(self):
        # Sin moneda en una cuenta en pesos no se sabe si son pesos o dólares
        # (medido el 02/12: ~540 filas así en 6 cuentas). Se deja como está.
        with self.conn:
            self.conn.execute(
                "UPDATE import_normalized_tx SET currency=NULL "
                "WHERE batch_id=? AND operation_type='DIVIDEND'", (self.batch_id,))
        r = main._poner_al_dia_cobros_en_pesos()
        self.assertEqual(r["cambiadas"], 1, r)
        m = self._mensual()
        self.assertAlmostEqual(float(m[(2023, 5)]["pnl_realized"]), 33.22, places=2)
        self.assertAlmostEqual(float(m[(2026, 8)]["pnl_realized"]), INTERES_USD, places=2)


if __name__ == "__main__":
    unittest.main()
