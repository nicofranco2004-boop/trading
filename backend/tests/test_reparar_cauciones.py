"""La reparación de los imports viejos con cauciones deja lo MISMO que importar hoy.

Hasta `importing/cauciones.py`, Balanz Movimientos y el lector genérico guardaban
las dos patas de una caución como RETIRO + DEPÓSITO (el interés quedaba como
capital aportado) e inviu como COMISIÓN + INTERÉS (la ganancia realizada inflada
por el capital entero). El arreglo corrige los imports NUEVOS;
`scripts/reparar_cauciones.py` corrige los que ya estaban.

Cómo se prueba, por el MISMO camino que producción:
  · Cuenta VIEJA: vista previa con el paso de las cauciones apagado (lo que hacía
    el código anterior) → `main.import_confirm` (el confirm de verdad, con su
    rebuild, recálculo y fotos) → fotos diarias del cron con el interés adentro
    → la reparación.
  · Cuenta NUEVA: el mismo archivo con el código de hoy → `main.import_confirm`.
Las dos tienen que dar igual: capital aportado y ganancia realizada de cada mes,
caja de cada cuenta, operaciones, filas vivas y sus huellas del anti-duplicados.

Y lo que podría romper una reparación así: que la caja se mueva, que volver a
subir el archivo duplique, que «Editar y rehacer» cuente el interés dos veces,
que se toque una caución que la persona ya borró, que una segunda corrida haga
algo, o que las fotos diarias sigan con el interés como aporte.

Corre con: cd backend && python3 -m pytest tests/test_reparar_cauciones.py
"""
import io
import os
import sys
import tempfile
import unittest
from contextlib import nullcontext, redirect_stdout
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

TMP_DB = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
TMP_DB.close()
os.environ["DB_PATH"] = TMP_DB.name
os.environ.setdefault("SECRET_KEY", "test-secret")

import main  # noqa: E402
import snapshots_job  # noqa: E402
from importing import pipeline as pl  # noqa: E402
from importing import persister as ps  # noqa: E402
from importing.schema import TX_VIVAS  # noqa: E402
from scripts import reparar_cauciones as rc  # noqa: E402
from tests import _trabajo_de_fondo  # noqa: E402


# ── El archivo de Balanz: la forma REAL de las filas (la de test_balanz_caucion_e2e) ──
HDR_BALANZ = ("Descripcion,Ticker,Tipo de Instrumento,Concertacion,Cantidad,Precio,"
              "Liquidacion,Moneda,Importe,_hoja\n")
CSV_BALANZ = (HDR_BALANZ +
    "Recibo de Cobro / 1,,,2026-08-03,0,-1,2026-08-03,Pesos,30000000,mov\n"
    "Recibo de Cobro / 2,,,2026-08-03,0,-1,2026-08-03,Dólares,10000,mov\n"
    # Colocadora en pesos.
    "Boleto / 8895532 / APCOLCON / 0 / $,,,2026-08-11,0,-1,2026-08-11,Pesos,-25000000,mov\n"
    "Boleto / 8895533 / APCOLFUT / 1 / $,,,2026-08-11,0,-1,2026-08-12,Pesos,25013851.98,mov\n"
    # Una colocación que vuelve en DOS pagos.
    "Boleto / 9512001 / APCOLCON / 0 / $,,,2026-09-14,0,-1,2026-09-14,Pesos,-5940120.35,mov\n"
    "Boleto / 9512002 / APCOLFUT / 30 / $,,,2026-09-14,0,-1,2026-10-14,Pesos,3022532.88,mov\n"
    "Boleto / 9512003 / APCOLFUT / 30 / $,,,2026-09-14,0,-1,2026-10-14,Pesos,2979464.27,mov\n"
    # Colocadora en DÓLARES, con los gastos en una tercera fila en PESOS.
    "Boleto / 12807980 / APCOLCON / 0 / usd,,,2026-10-20,0,-1,2026-10-20,Dólares,-6000,mov\n"
    "Boleto / 12807982 / APCOLFUT / 3 / usd,,,2026-10-20,0,-1,2026-10-23,Pesos,-171.17,mov\n"
    "Boleto / 12807982 / APCOLFUT / 3 / usd,,,2026-10-20,0,-1,2026-10-23,Dólares,6003.2,mov\n"
).encode("utf-8")
INTERES_ARS = 13_851.98 + (3_022_532.88 + 2_979_464.27 - 5_940_120.35)
INTERES_USD = 3.20
GASTOS_ARS = 171.17

# ── La forma de inviu: la caución leída como COMISIÓN + INTERÉS (formato genérico) ──
HDR_GEN = "fecha,tipo,broker,activo,cantidad,precio,monto,monto_usd,tc,comisiones,moneda,notas\n"
CSV_INVIU = (HDR_GEN +
    "2026-08-03,DEPOSITO,Inviu,,,,1000000,,,,ARS,Aporte\n"
    "2026-08-11,FEE,Inviu,,,,900000,,,,ARS,Boleto / 501 / APCOLCON / 0 / $\n"
    "2026-08-11,INTEREST,Inviu,,,,900450.5,,,,ARS,Boleto / 502 / APCOLFUT / 1 / $\n"
).encode("utf-8")

TC = 1000.0


class _Base(unittest.TestCase):

    def setUp(self):
        for nombre, valor in (("_fetch_data912_bonds", {}), ("_fetch_dolar", None)):
            p = mock.patch.object(main, nombre, return_value=valor)
            p.start()
            self.addCleanup(p.stop)
        p = mock.patch.dict(main._dolar_cache, clear=True)
        p.start()
        self.addCleanup(p.stop)
        conn = main.get_db()
        try:
            for t in ("import_op_links", "import_normalized_tx", "import_raw_rows",
                      "import_batches", "operations", "positions", "monthly_entries",
                      "snapshots", "config", "brokers", "deleted_ops_journal",
                      "flujos_a_mano", "users"):
                try:
                    conn.execute(f"DELETE FROM {t}")
                except Exception:
                    pass
            conn.commit()
        finally:
            conn.close()
        self.vieja = self._usuario("vieja@rendi.test")
        self.nueva = self._usuario("nueva@rendi.test")

    def _usuario(self, email):
        conn = main.get_db()
        try:
            uid = conn.execute(
                "INSERT INTO users (email, password_hash, approved) VALUES (?,?,1)",
                (email, "x")).lastrowid
            for b in ("Balanz", "Inviu"):
                conn.execute("INSERT INTO brokers (user_id, name, currency) VALUES (?,?,?)",
                             (uid, b, "ARS"))
            conn.execute(
                "INSERT INTO config (user_id, key, value) VALUES (?,?,?) "
                "ON CONFLICT (key, user_id) DO UPDATE SET value=EXCLUDED.value",
                (uid, "tc_blue", str(TC)))
            conn.commit()
            return uid
        finally:
            conn.close()

    def _importar(self, uid, contenido, *, broker, formato, viejo=False):
        """Vista previa + el confirm de producción. `viejo`: sin el paso de las
        cauciones, como importaba el código anterior al arreglo."""
        conn = main.get_db()
        try:
            ctx = (mock.patch.object(pl._cauciones, "netear", lambda filas, **_: filas)
                   if viejo else nullcontext())
            with ctx, conn:
                sid = pl.run_preview(conn, uid=uid, file_bytes=contenido,
                                     file_name="movimientos.csv", broker_hint=broker,
                                     parser_format=formato)["session_id"]
        finally:
            conn.close()
        main.import_confirm(main.ImportConfirmIn(session_id=sid), uid)
        # El confirm lanza de fondo la reconstrucción a mercado, que reescribe las
        # fotos: esperarla, o la prueba compara contra una foto a medio escribir.
        _trabajo_de_fondo.esperar()
        return sid

    def _reparar(self, uid=None):
        conn = main.get_db()
        try:
            out = []
            for u, bid in rc.lotes_con_cauciones(conn, uid):
                out.append(rc.aplicar_lote(conn, main, u, bid, "2026-12-02"))
            _trabajo_de_fondo.esperar()      # ídem: lo que la cascada mande de fondo
            return out
        finally:
            conn.close()

    # ── Lo que ve la persona ────────────────────────────────────────────────
    def _mensual(self, uid):
        conn = main.get_db()
        try:
            return {(r["year"], r["month"]): (round(float(r["deposits"] or 0), 4),
                                              round(float(r["withdrawals"] or 0), 4),
                                              round(float(r["pnl_realized"] or 0), 2))
                    for r in conn.execute(
                        "SELECT year, month, deposits, withdrawals, pnl_realized "
                        "FROM monthly_entries WHERE user_id=? AND broker='global'",
                        (uid,)).fetchall()}
        finally:
            conn.close()

    def _aportado(self, uid, hasta=None):
        conn = main.get_db()
        try:
            return snapshots_job.compute_net_deposited_db(conn, uid, as_of_date=hasta)
        finally:
            conn.close()

    def _caja(self, uid):
        conn = main.get_db()
        try:
            return {r["broker"]: (round(float(r["invested"] or 0), 4), r["tc_compra"])
                    for r in conn.execute(
                        "SELECT broker, invested, tc_compra FROM positions "
                        "WHERE user_id=? AND is_cash=1", (uid,)).fetchall()}
        finally:
            conn.close()

    def _operaciones(self, uid):
        conn = main.get_db()
        try:
            return sorted((r["date"], r["broker"], r["op_type"], round(float(r["quantity"] or 0), 4),
                           round(float(r["pnl_usd"] or 0), 2))
                          for r in conn.execute(
                              "SELECT date, broker, op_type, quantity, pnl_usd FROM operations "
                              "WHERE user_id=?", (uid,)).fetchall())
        finally:
            conn.close()

    def _vivas(self, uid):
        """Las filas importadas que cuentan, con su huella del anti-duplicados."""
        conn = main.get_db()
        try:
            return sorted((str(r["date"])[:10], r["broker"], r["operation_type"],
                           round(float(r["gross_amount"] or 0), 4), r["currency"],
                           round(float(r["gross_amount_usd"] or 0), 4), r["fingerprint"])
                          for r in conn.execute(
                              f"SELECT n.* FROM {TX_VIVAS} WHERE b.user_id=?", (uid,)).fetchall())
        finally:
            conn.close()

    def _todo(self, uid):
        """Todo lo que la reparación podría escribir, para ver que algo NO cambió."""
        conn = main.get_db()
        try:
            out = {}
            for t, w in (("import_raw_rows", "batch_id IN (SELECT id FROM import_batches WHERE user_id=?)"),
                         ("import_normalized_tx", "batch_id IN (SELECT id FROM import_batches WHERE user_id=?)"),
                         ("import_op_links", "batch_id IN (SELECT id FROM import_batches WHERE user_id=?)"),
                         ("operations", "user_id=?"), ("positions", "user_id=?"),
                         ("monthly_entries", "user_id=?"), ("snapshots", "user_id=?")):
                out[t] = sorted(tuple(r) for r in conn.execute(
                    f"SELECT * FROM {t} WHERE {w}", (uid,)).fetchall())
            return out
        finally:
            conn.close()


class Balanz(_Base):
    """La forma de Balanz Movimientos (y del lector genérico): RETIRO + DEPÓSITO."""

    def setUp(self):
        super().setUp()
        self.lote = self._importar(self.vieja, CSV_BALANZ, broker="Balanz",
                                   formato="balanz_movimientos", viejo=True)
        self._importar(self.nueva, CSV_BALANZ, broker="Balanz", formato="balanz_movimientos")

    def test_antes_de_reparar_el_interes_se_cuenta_como_aporte(self):
        # El bug, reproducido por el camino viejo: sin esto el resto no prueba nada.
        interes_usd = (INTERES_ARS - GASTOS_ARS) / TC + INTERES_USD
        self.assertAlmostEqual(self._aportado(self.vieja) - self._aportado(self.nueva),
                               interes_usd, places=2)
        self.assertNotEqual(self._vivas(self.vieja), self._vivas(self.nueva))

    def test_la_fila_neta_lleva_el_dolar_de_sus_patas_aunque_el_de_hoy_sea_otro(self):
        # El dólar de la config cambió entre el import y la reparación. Lo que deja
        # de ser aporte es lo que sumaban las patas, en SU dólar; la fila neta tiene
        # que llevar ése, no el de hoy (con el de hoy, el aportado bajaría una cosa
        # y el interés en dólares diría otra).
        aportado_antes = self._aportado(self.vieja)
        conn = main.get_db()
        try:
            conn.execute("UPDATE config SET value='1200' WHERE user_id=? AND key='tc_blue'",
                         (self.vieja,))
            conn.commit()
        finally:
            conn.close()
        self._reparar(self.vieja)
        conn = main.get_db()
        try:
            filas = conn.execute(
                """SELECT n.date, n.currency, n.operation_type, n.gross_amount_usd, n.excluded_at
                     FROM import_normalized_tx n JOIN import_batches b ON b.id = n.batch_id
                    WHERE b.user_id=? AND (n.notes LIKE 'Boleto%' OR n.notes LIKE '%de caución%')""",
                (self.vieja,)).fetchall()
        finally:
            conn.close()
        patas, netas = {}, {}
        for f in filas:
            k = (str(f["date"])[:10], f["currency"])
            if f["excluded_at"] is not None:
                signo = 1.0 if f["operation_type"] == "DEPOSIT" else -1.0
                patas[k] = patas.get(k, 0.0) + signo * float(f["gross_amount_usd"])
            else:
                netas[k] = float(f["gross_amount_usd"])
        self.assertEqual(len(netas), 4, filas)      # 2 en pesos, 1 en dólares, 1 de gastos
        for k, usd in netas.items():
            self.assertAlmostEqual(usd, abs(patas[k]), places=6, msg=str(k))
        # places=3: la contabilidad mensual guarda 4 decimales.
        self.assertAlmostEqual(self._aportado(self.vieja), aportado_antes - sum(patas.values()),
                               places=3)

    def test_una_cuenta_marcada_en_dolares_con_pesos_no_se_toca(self):
        # Medido el 02/12: 5 cuentas con cauciones en PESOS dentro de un broker
        # marcado en dólares (daño viejo). La ganancia de un interés se pasa a
        # dólares según la moneda de la cuenta: reparadas, 2,2 millones de pesos
        # serían 2,2 millones de dólares de ganancia. No se tocan; el informe lo dice.
        def ganancia(uid):
            return sum(v[2] for v in self._mensual(uid).values())
        conn = main.get_db()
        try:
            conn.execute("UPDATE brokers SET currency='USD' WHERE user_id=? AND name='Balanz'",
                         (self.vieja,))
            conn.commit()
            with redirect_stdout(io.StringIO()):
                t = rc.mirar(conn, self.vieja, por_cliente=False)
        finally:
            conn.close()
        self.assertEqual(t["estados"].get("a_reparar", 0), 0, t["estados"])
        self.assertEqual(t["estados"]["cuenta_en_dolares"], 3)
        self.assertEqual(t["ganancia_entra_usd"], 0.0)
        antes, caja = ganancia(self.vieja), self._caja(self.vieja)
        self.assertEqual([x["reparadas"] for x in self._reparar(self.vieja)], [0])
        self.assertEqual(ganancia(self.vieja), antes)
        self.assertEqual(self._caja(self.vieja), caja)

    def test_lo_que_anticipa_el_informe_es_lo_que_sube_la_ganancia(self):
        # Caso real (uid 1390, 02/12): el informe anticipó US$ 419,76 de ganancia y
        # subió US$ 460,22: el informe y el persister usaban dólares distintos. Ahora
        # los dos usan `persister.dolares_de_un_cobro` (el dólar de las patas). Con un
        # dólar de config distinto al de las patas, si alguno de los dos vuelve a la
        # config esto da rojo (medido: 78,93 anticipado contra 66,30 anotado).
        def ganancia(uid):
            return sum(v[2] for v in self._mensual(uid).values())
        conn = main.get_db()
        try:
            conn.execute("UPDATE config SET value='1200' WHERE user_id=? AND key='tc_blue'",
                         (self.vieja,))
            conn.commit()
            with redirect_stdout(io.StringIO()):
                t = rc.mirar(conn, self.vieja, por_cliente=False)
        finally:
            conn.close()
        antes = ganancia(self.vieja)
        self._reparar(self.vieja)
        self.assertAlmostEqual(ganancia(self.vieja) - antes,
                               t["ganancia_entra_usd"] - t["ganancia_sale_usd"], places=1)

    def test_solo_mirar_cuenta_lo_que_hay_y_no_escribe_nada(self):
        antes = self._todo(self.vieja)
        conn = main.get_db()
        try:
            with redirect_stdout(io.StringIO()):
                t = rc.mirar(conn, self.vieja, por_cliente=True)
        finally:
            conn.close()
        # Sin las fotos: la reconstrucción a mercado que dispara el confirm corre en
        # otro hilo y puede reescribir un cierre entre las dos lecturas.
        despues = self._todo(self.vieja)
        antes.pop("snapshots"); despues.pop("snapshots")
        self.assertEqual(despues, antes)
        self.assertEqual(t["estados"]["a_reparar"], 3)          # tres días de caución
        self.assertEqual(t["cuentas"], {self.vieja})
        self.assertAlmostEqual(t["interes"]["ARS"], INTERES_ARS, places=2)
        self.assertAlmostEqual(t["interes"]["USD"], INTERES_USD, places=2)
        self.assertAlmostEqual(t["costo"]["ARS"], GASTOS_ARS, places=2)
        # Lo que deja de ser aporte = lo que el bug le sumaba al aportado.
        self.assertAlmostEqual(t["aportado_usd"],
                               self._aportado(self.vieja) - self._aportado(self.nueva), places=4)
        # La cuenta nueva no tiene nada que reparar.
        conn = main.get_db()
        try:
            with redirect_stdout(io.StringIO()):
                t2 = rc.mirar(conn, self.nueva, por_cliente=False)
        finally:
            conn.close()
        self.assertEqual(t2["estados"].get("a_reparar", 0), 0)

    def test_reparar_deja_lo_mismo_que_importar_con_el_codigo_nuevo(self):
        self._reparar(self.vieja)
        self.assertEqual(self._mensual(self.vieja), self._mensual(self.nueva))
        self.assertAlmostEqual(self._aportado(self.vieja), self._aportado(self.nueva), places=4)
        self.assertEqual(self._caja(self.vieja), self._caja(self.nueva))
        self.assertEqual(self._operaciones(self.vieja), self._operaciones(self.nueva))
        # Las mismas filas vivas, con la MISMA huella: un Excel que se superpone
        # se reconoce igual que en una cuenta importada con el código nuevo.
        self.assertEqual(self._vivas(self.vieja), self._vivas(self.nueva))

    def test_lo_reparado_con_el_dolar_de_la_config_se_pone_al_dia(self):
        # Caso real (uid 1390, reparado el 02/12 15:12 con el código de entonces): las
        # filas de interés nuevas llevan el dólar de sus patas, pero sus operaciones
        # se anotaron con el de la CONFIG (419,76 que salieron del aportado contra
        # 460,22 de ganancia). La puesta al día de los cobros en pesos
        # (`reanotar_ganancia_de_cobros`) tiene que agarrar ESAS filas también, y
        # dejar la cuenta igual que si se hubiera importado con el código de hoy.
        conn = main.get_db()
        try:
            conn.execute("UPDATE config SET value='1200' WHERE user_id=? AND key='tc_blue'",
                         (self.vieja,))
            conn.commit()
        finally:
            conn.close()
        self._reparar(self.vieja)
        conn = main.get_db()
        try:
            with conn:
                # Lo que escribió el persister de entonces: monto ÷ dólar de la config.
                n = conn.execute(
                    "UPDATE operations SET pnl_usd = ROUND(quantity / 1200.0, 2) "
                    "WHERE user_id=? AND op_type='Interés' AND broker='Balanz'",
                    (self.vieja,)).rowcount
                self.assertEqual(n, 2)          # agosto y septiembre, en pesos
                main._recalc_pnl_realized_from_ops(conn, self.vieja)
            self.assertNotEqual(self._mensual(self.vieja), self._mensual(self.nueva))
            with conn:
                r = ps.reanotar_ganancia_de_cobros(conn, self.vieja)
                main._recalc_pnl_realized_from_ops(conn, self.vieja)
        finally:
            conn.close()
        self.assertEqual(r["cambiadas"], 2, r)
        self.assertEqual(self._mensual(self.vieja), self._mensual(self.nueva))
        self.assertEqual(self._operaciones(self.vieja), self._operaciones(self.nueva))
        # Y una segunda pasada no hace nada.
        conn = main.get_db()
        try:
            self.assertEqual(ps.reanotar_ganancia_de_cobros(conn, self.vieja, aplicar=False)
                             ["cambiadas"], 0)
        finally:
            conn.close()

    def test_la_caja_no_se_mueve(self):
        antes = self._caja(self.vieja)
        self._reparar(self.vieja)
        self.assertEqual(self._caja(self.vieja), antes)

    def test_una_segunda_corrida_no_hace_nada(self):
        self._reparar(self.vieja)
        despues = self._todo(self.vieja)
        r = self._reparar(self.vieja)
        self.assertEqual([x["reparadas"] for x in r], [0])
        self.assertEqual(self._todo(self.vieja), despues)

    def test_volver_a_subir_el_excel_despues_de_reparar_no_duplica(self):
        self._reparar(self.vieja)
        antes = (self._mensual(self.vieja), self._caja(self.vieja), self._operaciones(self.vieja))
        self._importar(self.vieja, CSV_BALANZ, broker="Balanz", formato="balanz_movimientos")
        self.assertEqual(
            (self._mensual(self.vieja), self._caja(self.vieja), self._operaciones(self.vieja)),
            antes)

    def test_si_volvio_a_subir_el_excel_antes_de_reparar_el_interes_queda_una_vez(self):
        # Entre que se publica el importador nuevo y que se corre la reparación: el
        # Excel superpuesto NO netea los días que ya están con patas sueltas
        # (`cauciones.en_la_base`) y el anti-duplicados las omite. Nada se duplica,
        # y la reparación de después deja lo mismo que un import nuevo.
        antes = self._caja(self.vieja)
        self._importar(self.vieja, CSV_BALANZ, broker="Balanz", formato="balanz_movimientos")
        self.assertEqual(self._caja(self.vieja), antes)
        self._reparar(self.vieja)
        self.assertEqual(self._mensual(self.vieja), self._mensual(self.nueva))
        self.assertAlmostEqual(self._aportado(self.vieja), self._aportado(self.nueva), places=4)
        self.assertEqual(self._caja(self.vieja), self._caja(self.nueva))
        self.assertEqual(self._operaciones(self.vieja), self._operaciones(self.nueva))
        self.assertEqual(self._vivas(self.vieja), self._vivas(self.nueva))

    def test_editar_y_rehacer_despues_de_reparar_no_cuenta_el_interes_dos_veces(self):
        self._reparar(self.vieja)
        conn = main.get_db()
        try:
            csv = pl.reconstruct_csv_from_batch(conn, uid=self.vieja, batch_id=self.lote)
            with conn:
                ps.revert_batch(conn, uid=self.vieja, batch_id=self.lote,
                                helpers=main._import_helpers, nuclear=True)
        finally:
            conn.close()
        # Revertir después de reparar deja la caja en cero: la fila neta se
        # revierte y las patas apagadas no.
        for b, (saldo, _tc) in self._caja(self.vieja).items():
            self.assertAlmostEqual(saldo, 0.0, places=2, msg=b)
        self._importar(self.vieja, csv, broker="Balanz", formato="rendi_generic")
        self.assertEqual(self._mensual(self.vieja), self._mensual(self.nueva))
        self.assertEqual(self._caja(self.vieja), self._caja(self.nueva))

    def test_una_caucion_con_una_pata_borrada_no_se_toca(self):
        conn = main.get_db()
        try:
            pata = conn.execute(
                f"SELECT n.id FROM {TX_VIVAS} WHERE b.user_id=? AND n.date LIKE '2026-08-11%' "
                "AND n.operation_type='WITHDRAW'", (self.vieja,)).fetchone()["id"]
        finally:
            conn.close()
        main.delete_movement(f"tx-{pata}", self.vieja)
        r = self._reparar(self.vieja)
        self.assertEqual(r[0]["reparadas"], 2)       # las otras dos sí
        conn = main.get_db()
        try:
            plan = rc.planear_lote(conn, self.vieja, self.lote)
        finally:
            conn.close()
        estados = sorted(g.estado for g in plan.grupos)
        self.assertEqual(estados, ["pata_borrada", "reparada", "reparada"])
        # La que quedó: su depósito sigue vivo, no apareció un interés por ella.
        vivas = [v for v in self._vivas(self.vieja) if v[0] == "2026-08-11"]
        self.assertEqual([v[2] for v in vivas], ["DEPOSIT"])

    def test_las_fotos_diarias_dejan_de_tener_el_interes_como_aporte(self):
        # El import se confirmó el 1/11 y el cron sacó fotos después, con el interés
        # adentro del aportado. Una foto de ANTES del import no lo tenía.
        conn = main.get_db()
        try:
            conn.execute("UPDATE import_batches SET confirmed_at='2026-11-01 12:00:00' WHERE id=?",
                         (self.lote,))
            fotos = {"2026-10-25": 0.0}
            for d in ("2026-11-02", "2026-11-20"):
                fotos[d] = snapshots_job.compute_net_deposited_db(conn, self.vieja)
            for d, aportado in fotos.items():
                conn.execute(
                    """INSERT INTO snapshots (user_id, date, total_value, total_invested,
                           net_deposited, fx_to_usd_blue, holdings_json, source, base, apto)
                       VALUES (?,?,?,?,?,1200,'[{"asset": "X", "value_usd": 1}]','cron','mercado',1)
                       ON CONFLICT(user_id, date) DO UPDATE SET net_deposited=excluded.net_deposited,
                           total_value=excluded.total_value, source='cron'""",
                    (self.vieja, d, 41_000.0, aportado, aportado))
            conn.commit()
        finally:
            conn.close()
        self._reparar(self.vieja)
        conn = main.get_db()
        try:
            hoy = {r["date"]: (float(r["total_value"]), float(r["net_deposited"]))
                   for r in conn.execute(
                       "SELECT date, total_value, net_deposited FROM snapshots "
                       "WHERE user_id=? AND source='cron'", (self.vieja,)).fetchall()}
        finally:
            conn.close()
        bien = self._aportado(self.nueva)
        for d in ("2026-11-02", "2026-11-20"):
            self.assertAlmostEqual(hoy[d][1], bien, places=2, msg=f"foto {d}")
            self.assertEqual(hoy[d][0], 41_000.0, msg=f"foto {d}: lo que valía no se toca")
        self.assertEqual(hoy["2026-10-25"], (41_000.0, 0.0))


class Inviu(_Base):
    """La forma de inviu: COMISIÓN + INTERÉS. El aporte da bien; la ganancia
    realizada estaba inflada en el capital entero de la caución."""

    def setUp(self):
        super().setUp()
        self._importar(self.vieja, CSV_INVIU, broker="Inviu", formato="rendi_generic", viejo=True)
        self._importar(self.nueva, CSV_INVIU, broker="Inviu", formato="rendi_generic")

    def test_reparar_deja_lo_mismo_que_importar_con_el_codigo_nuevo(self):
        self.assertNotEqual(self._operaciones(self.vieja), self._operaciones(self.nueva))
        self._reparar(self.vieja)
        self.assertEqual(self._mensual(self.vieja), self._mensual(self.nueva))
        self.assertEqual(self._caja(self.vieja), self._caja(self.nueva))
        self.assertEqual(self._operaciones(self.vieja), self._operaciones(self.nueva))
        self.assertEqual(self._vivas(self.vieja), self._vivas(self.nueva))
        intereses = [o for o in self._operaciones(self.vieja) if o[2] == "Interés"]
        self.assertEqual([o[3] for o in intereses], [450.5])

    def test_solo_mirar_dice_cuanta_ganancia_se_corrige(self):
        # Lo que el informe dice que sale y entra de la ganancia realizada es la
        # diferencia REAL entre la cuenta vieja y una importada con el código nuevo.
        def ganancia(uid):
            return sum(v[2] for v in self._mensual(uid).values())
        conn = main.get_db()
        try:
            with redirect_stdout(io.StringIO()):
                t = rc.mirar(conn, self.vieja, por_cliente=True)
        finally:
            conn.close()
        self.assertGreater(t["ganancia_sale_usd"], 100 * t["ganancia_entra_usd"])  # el capital entero
        self.assertAlmostEqual(t["ganancia_sale_usd"] - t["ganancia_entra_usd"],
                               ganancia(self.vieja) - ganancia(self.nueva), places=1)


if __name__ == "__main__":
    unittest.main()
