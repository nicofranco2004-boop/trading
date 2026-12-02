"""Balanz: «Cargos por descubierto» (en PLURAL) entra como comisión.

Reporte de un asesor (2026-12-02): al cargar el export de Movimientos de un
cliente, la vista previa mostraba dos errores en rojo —

    Movimiento de Balanz no reconocido: 'Cargos por descubierto 24-08-2026'.
    Se omitió esta fila — escribinos para soportarlo.

El cargo por descubierto es el interés que Balanz cobra por los días que el
saldo en pesos quedó negativo. El lector ya lo conocía, pero escrito como en un
export de 2025: «Cargo por Descubierto del 30/09/2025», en singular. Con el
texto exacto, la `s` de más dejaba la fila afuera y la plata cobrada nunca
salía de la caja de la app.

Este test corre el pipeline completo (vista previa → confirmar → rebuild), como
en producción, con las dos formas de escribirlo, y además el lector de Balanz
Internacional, que compartía la misma lista copiada.

Corre con: cd backend && python3 -m pytest tests/test_balanz_cargos_descubierto.py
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
from importing.parsers.balanz_internacional import BalanzInternacionalParser
import main


HDR = ("Descripcion,Ticker,Tipo de Instrumento,Concertacion,Cantidad,Precio,"
       "Liquidacion,Moneda,Importe,_hoja\n")

# Las dos filas de cargo tienen la forma EXACTA del export real del asesor
# (plural, fecha con guiones) y la del export de 2025 (singular, «del dd/mm»).
CSV = (HDR +
    "Recibo de Cobro / 1,,,2026-08-11,0,-1,2026-08-11,Pesos,1000000,mov\n"
    "Cargos por descubierto 18-08-2026,,,2026-08-18,0,-1,2026-08-18,Pesos,-1234.56,mov\n"
    "Cargos por descubierto 24-08-2026,,,2026-08-24,0,-1,2026-08-24,Pesos,-789.01,mov\n"
    "Cargo por Descubierto del 30/09/2026,,,2026-09-30,0,-1,2026-09-30,Pesos,-50,mov\n"
).encode("utf-8")

CARGOS = 1234.56 + 789.01 + 50


def _helpers():
    h = main._ImportHelpers()
    h._adjust_broker_cash = main._adjust_broker_cash
    h._update_monthly_pnl_realized = main._update_monthly_pnl_realized
    h._update_monthly_flow = main._update_monthly_flow
    h._repair_monthly_chain = main._repair_monthly_chain
    h._ensure_usd_sibling = main._ensure_usd_sibling
    h._recalc_pnl_realized_from_ops = main._recalc_pnl_realized_from_ops
    return h


class BalanzCargosPorDescubiertoE2E(unittest.TestCase):
    BROKER = "Balanz"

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
            ("balanz_descubierto@rendi.test", "x"))
        self.uid = cur.lastrowid
        self.conn.execute(
            "INSERT INTO brokers (user_id, name, currency) VALUES (?,?,?)",
            (self.uid, self.BROKER, "ARS"))
        self.conn.execute(
            "INSERT INTO config (user_id, key, value) VALUES (?,?,?) "
            "ON CONFLICT (key, user_id) DO UPDATE SET value=EXCLUDED.value",
            (self.uid, "tc_blue", "1000"))
        self.conn.commit()

        with self.conn:
            self.preview = pl.run_preview(
                self.conn, uid=self.uid, file_bytes=CSV, file_name="movimientos.xlsx",
                broker_hint=self.BROKER, parser_format="balanz_movimientos")
        sid = self.preview["session_id"]
        with self.conn:
            txs, raw = pl.load_session_for_confirm(self.conn, uid=self.uid, session_id=sid)
            ps.persist_batch(self.conn, uid=self.uid, batch_id=sid, txs=txs,
                             raw_row_ids_by_index=raw, helpers=_helpers())
            tc = ps._read_tc_blue(self.conn, uid=self.uid)
            rb.rebuild_fifo_after_import(self.conn, self.uid, sid, tc_blue=tc)
        self.sid = sid

    def tearDown(self):
        self.conn.close()

    def test_la_vista_previa_no_muestra_errores(self):
        # Lo que vio el asesor: dos filas en rojo. Ahora, ninguna.
        self.assertEqual(self.preview["errors"], [],
                         f"la vista previa sigue omitiendo filas: {self.preview['errors']}")

    def test_los_tres_cargos_quedan_como_comision(self):
        filas = self.conn.execute(
            "SELECT operation_type, gross_amount FROM import_normalized_tx "
            "WHERE batch_id=? AND operation_type='FEE' ORDER BY date",
            (self.sid,)).fetchall()
        self.assertEqual([round(float(r["gross_amount"]), 2) for r in filas],
                         [1234.56, 789.01, 50.0])

    def test_la_plata_cobrada_sale_de_la_caja(self):
        # El efecto que importa: lo que Balanz cobró ya no sigue "en la cuenta".
        caja = self.conn.execute(
            "SELECT SUM(invested) s FROM positions WHERE user_id=? AND is_cash=1 "
            "AND broker=?", (self.uid, self.BROKER)).fetchone()["s"]
        self.assertAlmostEqual(float(caja), 1000000 - CARGOS, places=2)


class BalanzInternacionalCargos(unittest.TestCase):
    """El lector internacional tenía su propia copia de la lista. Ahora usa la
    misma función: una variante nueva se agrega una sola vez."""

    def test_el_plural_tambien_entra_en_internacional(self):
        hdr = ("Descripcion,Ticker,Tipo de Instrumento,Concertacion,Cantidad,Precio,"
               "Liquidacion,Moneda,Importe\n")
        csv = (hdr +
               "Recibo de Cobro / 1,,,2026-08-11,0,-1,2026-08-11,Dólares,1000\n"
               "Cargos por descubierto 24-08-2026,,,2026-08-24,0,-1,2026-08-24,Dólares,-3.5\n")
        res = BalanzInternacionalParser().parse(csv)
        self.assertEqual(res.parse_errors, [])
        fees = [r.data for r in res.raw_rows if r.data["tipo"] == "FEE"]
        self.assertEqual(len(fees), 1)
        self.assertAlmostEqual(float(fees[0]["monto"]), 3.5)


if __name__ == "__main__":
    unittest.main()
