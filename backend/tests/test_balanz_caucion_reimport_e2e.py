"""E2E Balanz: re-subir un export que se SOLAPA no cuenta el interés de una caución dos veces.

El anti-duplicados del importador reconoce una fila «ya importada» por su huella
(fecha + broker + tipo + activo + cantidad + precio + monto). Con el arreglo de
cauciones, el mismo día de caución cambia de forma:

    antes (lotes ya confirmados en producción):  RETIRO 25.000.000 + DEPÓSITO 25.013.851,98
    ahora:                                        INTERÉS 13.851,98

Ninguna huella coincide. Medido el 2026-12-02: 5 usuarios ya tienen días de
caución en DOS lotes confirmados (165 días) — re-subir el mes nuevo encima del
historial es el uso normal. Sin cuidado, el día que ya estaba con la forma vieja
entraba OTRA VEZ como interés: caja inflada y el interés contado dos veces.

La regla: un día de caución que el usuario YA tiene con la forma vieja no se
netea en el import nuevo — sus patas quedan como patas, la huella de siempre las
reconoce y se omiten. Los días nuevos sí se netean.

Corre el camino de producción entero: vista previa → `main.import_confirm` (el
endpoint real: anti-duplicados, persistencia, rebuild y recálculo).

Corre con: cd backend && python3 -m pytest tests/test_balanz_caucion_reimport_e2e.py
"""
import os
import sys
import tempfile
import unittest
from unittest import mock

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
RECIBO = "Recibo de Cobro / 1,,,2026-08-03,0,-1,2026-08-03,Pesos,30000000,mov\n"
AGOSTO = (
    "Boleto / 8895532 / APCOLCON / 0 / $,,,2026-08-11,0,-1,2026-08-11,Pesos,-25000000,mov\n"
    "Boleto / 8895533 / APCOLFUT / 1 / $,,,2026-08-11,0,-1,2026-08-12,Pesos,25013851.98,mov\n")
SEPTIEMBRE = (
    "Boleto / 9512001 / APCOLCON / 0 / $,,,2026-09-14,0,-1,2026-09-14,Pesos,-5940120.35,mov\n"
    "Boleto / 9512002 / APCOLFUT / 30 / $,,,2026-09-14,0,-1,2026-10-14,Pesos,3022532.88,mov\n"
    "Boleto / 9512003 / APCOLFUT / 30 / $,,,2026-09-14,0,-1,2026-10-14,Pesos,2979464.27,mov\n")
# Hasta agosto, y el export actualizado que se solapa (agosto otra vez + septiembre).
HASTA_AGOSTO = (HDR + RECIBO + AGOSTO).encode("utf-8")
ACTUALIZADO = (HDR + RECIBO + AGOSTO + SEPTIEMBRE).encode("utf-8")
# Exports CORTADOS a mitad de una caución (una sola pata de agosto).
_CON_AGO, _FUT_AGO = AGOSTO.splitlines(keepends=True)
SOLO_CONTADO_AGOSTO = (HDR + RECIBO + _CON_AGO).encode("utf-8")
SOLO_FUTURO_AGOSTO = (HDR + _FUT_AGO + SEPTIEMBRE).encode("utf-8")

INTERES_AGO = 13_851.98
INTERES_SEP = 3_022_532.88 + 2_979_464.27 - 5_940_120.35      # 61.876,80


class BalanzCaucionReimportE2E(unittest.TestCase):
    BROKER = "Balanz"
    FORMATO = "balanz_movimientos"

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
            ("balanz_caucion_reimport@rendi.test", "x"))
        self.uid = cur.lastrowid
        self.conn.execute(
            "INSERT INTO brokers (user_id, name, currency) VALUES (?,?,?)",
            (self.uid, self.BROKER, "ARS"))
        self.conn.execute(
            "INSERT INTO config (user_id, key, value) VALUES (?,?,?) "
            "ON CONFLICT (key, user_id) DO UPDATE SET value=EXCLUDED.value",
            (self.uid, "tc_blue", "1000"))
        self.conn.commit()

    def tearDown(self):
        self.conn.close()

    def _confirmar(self, csv_bytes, *, codigo_viejo=False):
        """Vista previa + el confirm REAL. `codigo_viejo` = como importaba Rendi
        antes del arreglo (el lector es el mismo; sólo faltaba netear)."""
        def _vista_previa():
            with self.conn:
                return pl.run_preview(
                    self.conn, uid=self.uid, file_bytes=csv_bytes, file_name="movimientos.csv",
                    broker_hint=self.BROKER, parser_format=self.FORMATO)
        if codigo_viejo:
            with mock.patch.object(pl._cauciones, "netear", side_effect=lambda rows, **kw: rows):
                payload = _vista_previa()
        else:
            payload = _vista_previa()
        sid = payload["session_id"]
        main.import_confirm(main.ImportConfirmIn(session_id=sid), self.uid)
        return sid

    def _caja_ars(self):
        return float(self.conn.execute(
            "SELECT COALESCE(SUM(invested),0) s FROM positions WHERE user_id=? AND is_cash=1 "
            "AND broker=?", (self.uid, self.BROKER)).fetchone()["s"])

    def _intereses(self):
        return sorted((r["date"][:10], round(float(r["quantity"]), 2)) for r in self.conn.execute(
            "SELECT date, quantity FROM operations WHERE user_id=? AND op_type='Interés'",
            (self.uid,)).fetchall())

    def _aportado_usd(self):
        r = self.conn.execute(
            "SELECT COALESCE(SUM(deposits),0)-COALESCE(SUM(withdrawals),0) s FROM monthly_entries "
            "WHERE user_id=? AND broker='global'", (self.uid,)).fetchone()
        return float(r["s"])

    def test_historial_viejo_mas_export_nuevo_no_duplica_el_interes(self):
        # 1) El usuario importó ANTES del arreglo: agosto quedó como retiro + depósito.
        self._confirmar(HASTA_AGOSTO, codigo_viejo=True)
        self.assertAlmostEqual(self._caja_ars(), 30_000_000 + INTERES_AGO, places=2)
        # 2) Después del arreglo sube el export actualizado (agosto otra vez + septiembre).
        self._confirmar(ACTUALIZADO)
        # La caja suma cada interés UNA vez.
        self.assertAlmostEqual(
            self._caja_ars(), 30_000_000 + INTERES_AGO + INTERES_SEP, places=2,
            msg="el interés de agosto entró dos veces (como patas viejas y como interés nuevo)")
        # Septiembre (nuevo) entra como interés; agosto sigue con la forma vieja
        # hasta que se repare ese lote — no se agrega un interés encima.
        self.assertEqual(self._intereses(), [("2026-09-14", round(INTERES_SEP, 2))])
        # El capital aportado no cambia con septiembre: sigue siendo lo del
        # primer import (que todavía incluye el interés de agosto, pendiente de reparar).
        self.assertAlmostEqual(self._aportado_usd(), (30_000_000 + INTERES_AGO) / 1000, places=2)

    def test_dos_imports_con_el_codigo_nuevo_se_deduplican(self):
        self._confirmar(HASTA_AGOSTO)
        self._confirmar(ACTUALIZADO)
        self.assertAlmostEqual(self._caja_ars(), 30_000_000 + INTERES_AGO + INTERES_SEP, places=2)
        self.assertEqual(self._intereses(), [("2026-08-11", round(INTERES_AGO, 2)),
                                             ("2026-09-14", round(INTERES_SEP, 2))])
        self.assertAlmostEqual(self._aportado_usd(), 30_000, places=2)

    def test_el_mismo_archivo_dos_veces_no_cambia_nada(self):
        self._confirmar(ACTUALIZADO)
        caja = self._caja_ars()
        self._confirmar(ACTUALIZADO + b"\n")      # otro hash, mismas filas
        self.assertAlmostEqual(self._caja_ars(), caja, places=2)
        self.assertEqual(len(self._intereses()), 2)

    # ── Una pata suelta en un archivo y el día completo en otro (revisión) ──
    def test_pata_suelta_vieja_y_dia_completo_despues(self):
        # A: el export se cortó y trajo sólo la salida → queda como retiro.
        self._confirmar(SOLO_CONTADO_AGOSTO)
        self.assertAlmostEqual(self._caja_ars(), 5_000_000, places=2)
        # B: el día completo. No se netea (ya hay patas de ese día): la salida se
        # reconoce como repetida y entra sólo la vuelta que faltaba.
        self._confirmar(ACTUALIZADO)
        self.assertAlmostEqual(
            self._caja_ars(), 30_000_000 + INTERES_AGO + INTERES_SEP, places=2,
            msg="el día completo no completó la pata que faltaba")

    def test_dia_neteado_y_despues_una_pata_suelta(self):
        # A: agosto completo → un interés.
        self._confirmar(HASTA_AGOSTO)
        # B: un export cortado que trae sólo la vuelta de agosto (+ septiembre).
        # Esa pata ya está contada dentro del interés: es una repetida.
        self._confirmar(SOLO_FUTURO_AGOSTO)
        self.assertAlmostEqual(
            self._caja_ars(), 30_000_000 + INTERES_AGO + INTERES_SEP, places=2,
            msg="la vuelta de agosto entró otra vez encima del interés")
        self.assertEqual(self._intereses(), [("2026-08-11", round(INTERES_AGO, 2)),
                                             ("2026-09-14", round(INTERES_SEP, 2))])


# ── inviu: la pata que sale era COMISIÓN y la que vuelve INTERÉS ───────────
INVIU_HDR = ("Fecha de Concertación,Fecha de Liquidación,Descripción,Tipo de Operación,"
             "Ticker,Cantidad VN,Precio,Import Bruto,Importe Neto,Saldo\n"
             "PESOS - $,,,,,,,,,\n")
INVIU_MARZO = (
    "13/3/2024,13/3/2024,Recibo de Cobro / 103382,Recibo de Cobro,-,-,0,300000,300000,300000\n"
    "14/3/2024,14/3/2024,Boleto / 55 / APCOLCON / 0 / $,APCOLCON,-,-,0,-250000,-250000,50000\n"
    "14/3/2024,15/3/2024,Boleto / 56 / APCOLFUT / 1 / $,APCOLFUT,-,-,0,250210.5,250210.5,300210.5\n")
INVIU_ABRIL = (
    "15/4/2024,15/4/2024,Boleto / 77 / APCOLCON / 0 / $,APCOLCON,-,-,0,-300000,-300000,210.5\n"
    "15/4/2024,16/4/2024,Boleto / 78 / APCOLFUT / 1 / $,APCOLFUT,-,-,0,300250,300250,300460.5\n")


class InviuCaucionE2E(BalanzCaucionReimportE2E):
    """Mismo camino de producción con el export de inviu."""
    BROKER = "inviu"
    FORMATO = "inviu"

    # Los casos de Balanz no aplican a este export.
    test_historial_viejo_mas_export_nuevo_no_duplica_el_interes = None
    test_dos_imports_con_el_codigo_nuevo_se_deduplican = None
    test_el_mismo_archivo_dos_veces_no_cambia_nada = None
    test_pata_suelta_vieja_y_dia_completo_despues = None
    test_dia_neteado_y_despues_una_pata_suelta = None

    def _ganancia_realizada_usd(self):
        r = self.conn.execute(
            "SELECT COALESCE(SUM(pnl_realized),0) s FROM monthly_entries "
            "WHERE user_id=? AND broker='global'", (self.uid,)).fetchone()
        return float(r["s"])

    def test_la_ganancia_realizada_es_solo_el_interes(self):
        # Antes: COMISIÓN 250.000 + INTERÉS 250.210,50 → la ganancia realizada
        # contaba el capital entero (250,21 USD en vez de 0,21).
        self._confirmar((INVIU_HDR + INVIU_MARZO).encode("utf-8"))
        self.assertAlmostEqual(self._caja_ars(), 300_210.5, places=2)
        self.assertAlmostEqual(self._ganancia_realizada_usd(), 210.5 / 1000, places=2)
        self.assertEqual(self._intereses(), [("2024-03-14", 210.5)])

    def test_historial_viejo_mas_export_nuevo_no_duplica(self):
        self._confirmar((INVIU_HDR + INVIU_MARZO).encode("utf-8"), codigo_viejo=True)
        caja_vieja = self._caja_ars()
        self._confirmar((INVIU_HDR + INVIU_MARZO + INVIU_ABRIL).encode("utf-8"))
        self.assertAlmostEqual(self._caja_ars(), caja_vieja + 250, places=2)
        # Abril (nuevo) entra como su interés y nada más.
        self.assertIn(("2024-04-15", 250.0), self._intereses())


# ── Una cuenta de Balanz marcada EN DÓLARES que guarda pesos ────────────────
class CuentaMarcadaEnDolaresE2E(BalanzCaucionReimportE2E):
    """Medido el 2026-12-02: 5 cuentas con cauciones en pesos viviendo en un broker
    marcado en dólares (daño viejo de esas cuentas). La ganancia de un interés se
    pasa a dólares según la moneda de la CUENTA: en una «en dólares», 2,2 millones
    de PESOS de interés serían 2,2 millones de DÓLARES de ganancia."""

    # Los casos de la clase base no aplican a esta cuenta.
    test_historial_viejo_mas_export_nuevo_no_duplica_el_interes = None
    test_dos_imports_con_el_codigo_nuevo_se_deduplican = None
    test_el_mismo_archivo_dos_veces_no_cambia_nada = None
    test_pata_suelta_vieja_y_dia_completo_despues = None
    test_dia_neteado_y_despues_una_pata_suelta = None

    def setUp(self):
        super().setUp()
        self.uid_nuevo = self.uid
        self.conn.execute("UPDATE brokers SET currency='USD' WHERE user_id=?", (self.uid,))
        # Con datos: si estuviera vacía, la vista previa la pasa sola a pesos.
        self.conn.execute(
            "INSERT INTO positions (user_id, broker, asset, is_cash, buy_price, quantity) "
            "VALUES (?,?,?,?,?,?)", (self.uid, self.BROKER, "AAPL", 0, 100, 1))
        self.conn.commit()

    def _resultado(self, uid):
        ops = sorted((r["date"][:10], r["op_type"], round(float(r["pnl_usd"] or 0), 2))
                     for r in self.conn.execute(
                         "SELECT date, op_type, pnl_usd FROM operations WHERE user_id=?",
                         (uid,)).fetchall())
        mes = sorted((r["year"], r["month"], round(float(r["deposits"] or 0), 4),
                      round(float(r["withdrawals"] or 0), 4), round(float(r["pnl_realized"] or 0), 2))
                     for r in self.conn.execute(
                         "SELECT year, month, deposits, withdrawals, pnl_realized FROM monthly_entries "
                         "WHERE user_id=? AND broker='global'", (uid,)).fetchall())
        caja = sorted((r["broker"], round(float(r["invested"] or 0), 2)) for r in self.conn.execute(
            "SELECT broker, invested FROM positions WHERE user_id=? AND is_cash=1", (uid,)).fetchall())
        return ops, mes, caja

    def test_los_pesos_se_rechazan_y_no_se_inventa_ganancia(self):
        # Hoy la vista previa RECHAZA cada fila en pesos que va a una cuenta en
        # dólares con datos (`pipeline.que_hacer_con_pesos`): por eso el arreglo de
        # cauciones no puede anotar pesos como dólares por esta puerta. Si esa regla
        # cambia, esta prueba se pone roja: entonces el neteo de cauciones necesita
        # su propio freno para estas cuentas (como el de scripts/reparar_cauciones).
        with self.conn:
            p = pl.run_preview(self.conn, uid=self.uid_nuevo, file_bytes=ACTUALIZADO,
                               file_name="movimientos.csv", broker_hint=self.BROKER,
                               parser_format=self.FORMATO)
        msgs = [e.get("message") or "" for e in (p.get("errors") or [])]
        self.assertTrue(msgs and all("está en dólares y esta fila está en pesos" in m for m in msgs),
                        msgs)
        self.uid = self.uid_nuevo
        main.import_confirm(main.ImportConfirmIn(session_id=p["session_id"]), self.uid_nuevo)
        ops, mes, caja = self._resultado(self.uid_nuevo)
        self.assertLess(sum(m[4] for m in mes), 1_000, f"ganancia inventada: {mes}")
        self.assertFalse([o for o in ops if o[1] == "Interés"], ops)

if __name__ == "__main__":
    unittest.main()
