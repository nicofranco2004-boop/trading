"""E2E Balanz: el interés de una caución es GANANCIA, no plata que puso el cliente.

Caso real (2026-12-02): un asesor cargó el export de Movimientos de un cliente de
Balanz que caucionaba los pesos ociosos casi todos los días. Cada caución llega
como dos boletos con la MISMA fecha de concertación:

    Boleto / 8895532 / APCOLCON / 0 / $   → −25.000.000,00   (sale el capital)
    Boleto / 8895533 / APCOLFUT / 1 / $   → +25.013.851,98   (vuelve capital + interés)

El lector emitía RETIRO por la primera y DEPÓSITO por la segunda: la caja
cerraba, pero los 13.851,98 de interés se sumaban al CAPITAL APORTADO. En ese
cliente, ~650.000 pesos de rendimiento aparecían como aportes.

Este test usa la forma REAL de las filas (sacada de producción, montos y números
de boleto incluidos) y corre el MISMO camino que producción: vista previa →
confirmar → rebuild. Verifica lo que ve el usuario —capital aportado, ganancia
realizada y caja— no sólo el tipo de fila. Cubre las tres formas medidas:
  • colocadora en pesos (la del reporte),
  • una colocación que vuelve partida en DOS pagos (5 grupos reales así),
  • colocadora en dólares, con sus gastos en una tercera fila en PESOS.

Corre con: cd backend && python3 -m pytest tests/test_balanz_caucion_e2e.py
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
from importing import persister as ps
from importing import rebuild as rb
import main


HDR = ("Descripcion,Ticker,Tipo de Instrumento,Concertacion,Cantidad,Precio,"
       "Liquidacion,Moneda,Importe,_hoja\n")

CSV = (HDR +
    # Lo que el cliente PUSO: 30 millones de pesos y 10.000 dólares.
    "Recibo de Cobro / 1,,,2026-08-03,0,-1,2026-08-03,Pesos,30000000,mov\n"
    "Recibo de Cobro / 2,,,2026-08-03,0,-1,2026-08-03,Dólares,10000,mov\n"
    # Caución colocadora en pesos — la del reporte, tal cual.
    "Boleto / 8895532 / APCOLCON / 0 / $,,,2026-08-11,0,-1,2026-08-11,Pesos,-25000000,mov\n"
    "Boleto / 8895533 / APCOLFUT / 1 / $,,,2026-08-11,0,-1,2026-08-12,Pesos,25013851.98,mov\n"
    # Una colocación que vuelve en DOS pagos (forma real, uid 1070).
    "Boleto / 9512001 / APCOLCON / 0 / $,,,2026-09-14,0,-1,2026-09-14,Pesos,-5940120.35,mov\n"
    "Boleto / 9512002 / APCOLFUT / 30 / $,,,2026-09-14,0,-1,2026-10-14,Pesos,3022532.88,mov\n"
    "Boleto / 9512003 / APCOLFUT / 30 / $,,,2026-09-14,0,-1,2026-10-14,Pesos,2979464.27,mov\n"
    # Colocadora en DÓLARES: los gastos vienen en una tercera fila, en PESOS,
    # con el mismo boleto que la pata futura (forma real, export de dic-2025).
    "Boleto / 12807980 / APCOLCON / 0 / usd,,,2026-10-20,0,-1,2026-10-20,Dólares,-6000,mov\n"
    "Boleto / 12807982 / APCOLFUT / 3 / usd,,,2026-10-20,0,-1,2026-10-23,Pesos,-171.17,mov\n"
    "Boleto / 12807982 / APCOLFUT / 3 / usd,,,2026-10-20,0,-1,2026-10-23,Dólares,6003.2,mov\n"
).encode("utf-8")

APORTE_ARS = 30_000_000.0
APORTE_USD = 10_000.0
INTERES_ARS = {8: 13_851.98, 9: 3_022_532.88 + 2_979_464.27 - 5_940_120.35}   # 61.876,80
INTERES_USD = 3.20
GASTOS_ARS = 171.17


def _helpers():
    h = main._ImportHelpers()
    h._adjust_broker_cash = main._adjust_broker_cash
    h._update_monthly_pnl_realized = main._update_monthly_pnl_realized
    h._update_monthly_flow = main._update_monthly_flow
    h._repair_monthly_chain = main._repair_monthly_chain
    h._ensure_usd_sibling = main._ensure_usd_sibling
    h._recalc_pnl_realized_from_ops = main._recalc_pnl_realized_from_ops
    return h


class BalanzCaucionE2E(unittest.TestCase):
    BROKER = "Balanz"
    TC = 1000.0

    def setUp(self):
        self.conn = main.get_db()
        for t in ("import_op_links", "import_normalized_tx", "import_raw_rows",
                  "import_batches", "operations", "positions", "monthly_entries",
                  "snapshots", "config", "brokers", "users"):
            try:
                self.conn.execute(f"DELETE FROM {t}")
            except Exception:
                pass
        cur = self.conn.execute(
            "INSERT INTO users (email, password_hash, approved) VALUES (?,?,1)",
            ("balanz_caucion@rendi.test", "x"))
        self.uid = cur.lastrowid
        self.conn.execute(
            "INSERT INTO brokers (user_id, name, currency) VALUES (?,?,?)",
            (self.uid, self.BROKER, "ARS"))
        self.conn.execute(
            "INSERT INTO config (user_id, key, value) VALUES (?,?,?) "
            "ON CONFLICT (key, user_id) DO UPDATE SET value=EXCLUDED.value",
            (self.uid, "tc_blue", str(self.TC)))
        self.conn.commit()
        self._import()

    def tearDown(self):
        self.conn.close()

    def _import(self):
        with self.conn:
            payload = pl.run_preview(
                self.conn, uid=self.uid, file_bytes=CSV, file_name="movimientos.csv",
                broker_hint=self.BROKER, parser_format="balanz_movimientos")
        sid = payload["session_id"]
        with self.conn:
            txs, raw = pl.load_session_for_confirm(self.conn, uid=self.uid, session_id=sid)
            ps.persist_batch(self.conn, uid=self.uid, batch_id=sid, txs=txs,
                             raw_row_ids_by_index=raw, helpers=_helpers())
            tc = ps._read_tc_blue(self.conn, uid=self.uid)
            rb.rebuild_fifo_after_import(self.conn, self.uid, sid, tc_blue=tc)
        # Lo que el confirm de producción corre DESPUÉS del rebuild (main.py,
        # «Auto-recalc post-import»): la contabilidad mensual se rearma desde
        # las operaciones y los imports. Sin este paso el test mira el estado
        # incremental del persister, que no es el que ve el usuario.
        with self.conn:
            main._recalc_pnl_realized_from_ops(self.conn, self.uid)
            ps._backfill_snapshots_from_monthly(self.conn, self.uid)
        self.batch_id = sid

    def _usd(self, ars):
        return ars / self.TC

    def _mensual_global(self):
        return {int(r["month"]): r for r in self.conn.execute(
            "SELECT month, deposits, withdrawals, pnl_realized FROM monthly_entries "
            "WHERE user_id=? AND broker='global' AND year=2026", (self.uid,)).fetchall()}

    # ── lo que reportó el asesor ────────────────────────────────────────────
    def test_el_capital_aportado_es_solo_lo_que_puso_el_cliente(self):
        filas = self._mensual_global()
        aportado = sum(float(r["deposits"] or 0) - float(r["withdrawals"] or 0)
                       for r in filas.values())
        esperado = self._usd(APORTE_ARS) + APORTE_USD
        self.assertAlmostEqual(
            aportado, esperado, places=2,
            msg=f"capital aportado {aportado:.4f} ≠ {esperado:.4f}: el interés de las "
                f"cauciones se está contando como aporte")

    def test_ningun_mes_de_caucion_tiene_depositos_ni_retiros(self):
        # Agosto–octubre sólo tienen cauciones: no puede haber aportes ni retiros.
        filas = self._mensual_global()
        for mes in (9, 10):
            r = filas.get(mes)
            if r is None:
                continue
            self.assertAlmostEqual(float(r["deposits"] or 0), 0.0, places=4, msg=f"mes {mes}")
            self.assertAlmostEqual(float(r["withdrawals"] or 0), 0.0, places=4, msg=f"mes {mes}")

    def test_el_interes_es_ganancia_realizada_del_mes(self):
        filas = self._mensual_global()
        # places=2: la ganancia realizada se guarda en centavos de dólar.
        for mes, interes in INTERES_ARS.items():
            self.assertAlmostEqual(
                float(filas[mes]["pnl_realized"] or 0), self._usd(interes), places=2,
                msg=f"mes {mes}: la ganancia realizada no es el interés de la caución")
        self.assertAlmostEqual(float(filas[10]["pnl_realized"] or 0), INTERES_USD, places=2)

    def test_cada_caucion_es_un_interes_en_operaciones(self):
        ops = self.conn.execute(
            "SELECT op_type, quantity, date FROM operations WHERE user_id=? "
            "ORDER BY date", (self.uid,)).fetchall()
        intereses = [r for r in ops if r["op_type"] == "Interés"]
        self.assertEqual(len(intereses), 3, f"operaciones: {[dict(r) for r in ops]}")
        montos = sorted(round(float(r["quantity"]), 2) for r in intereses)
        self.assertEqual(montos, sorted([round(INTERES_USD, 2),
                                         round(INTERES_ARS[8], 2),
                                         round(INTERES_ARS[9], 2)]))

    def test_la_caja_sigue_cerrando_al_centavo(self):
        # Neteando, la caja tiene que dar lo mismo que sumar las patas una a una.
        cash = {r["broker"]: float(r["invested"] or 0) for r in self.conn.execute(
            "SELECT broker, invested FROM positions WHERE user_id=? AND is_cash=1",
            (self.uid,)).fetchall()}
        self.assertAlmostEqual(
            cash[self.BROKER],
            APORTE_ARS + sum(INTERES_ARS.values()) - GASTOS_ARS, places=2)
        usd = next(b for b in cash if "USD" in b)
        self.assertAlmostEqual(cash[usd], APORTE_USD + INTERES_USD, places=2)

    def test_revertir_deja_todo_en_cero(self):
        with self.conn:
            ps.revert_batch(self.conn, uid=self.uid, batch_id=self.batch_id,
                            helpers=_helpers())
        for r in self.conn.execute(
                "SELECT broker, invested FROM positions WHERE user_id=? AND is_cash=1",
                (self.uid,)).fetchall():
            self.assertAlmostEqual(float(r["invested"] or 0), 0.0, places=2, msg=r["broker"])
        n = self.conn.execute("SELECT COUNT(*) c FROM operations WHERE user_id=?",
                              (self.uid,)).fetchone()["c"]
        self.assertEqual(n, 0)


if __name__ == "__main__":
    unittest.main()
