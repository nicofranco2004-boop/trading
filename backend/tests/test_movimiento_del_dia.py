"""«Cuánto se movió hoy la cartera»: UNA cuenta del servidor (`main.movimiento_del_dia`).

Hasta el 2026-12-03 vivía en cuatro lugares. Reportes (y con él el chat, el ✦ del
inicio y el resumen de la cartera del inversor) usaba `_snapshot_delta`; el mail de
cierre del asesor tenía su propia copia, y la alerta de movimiento del asesor otra,
copiada del mail. Las copias del asesor:
  · la alerta no tenía la cota de cordura (`twr.leg_dudoso`): un precio roto
    disparaba «la cartera de Juan subió 400 % hoy»;
  · valuaban con otra cuenta (`live_book_values` con su propio dólar, el último
    precio de CUALQUIER día y sin piso de cobertura);
  · elegían el cierre de comparación con otra regla (la de la pantalla).

Y al pasarlas a la cuenta de Reportes apareció un error de la cuenta compartida:
una cartera sin depósitos registrados tiene aportado 0 en cada foto, y la regla
"0 = no lo tengo → el costo" inventaba un retiro del tamaño de la cartera
(Reportes y la tarjeta «Hoy»: +81 % con la cartera en +1 %). Los casos salen de la
tabla que comparten el servidor y la pantalla
(`tests/fixtures/rendimiento_pantalla.json`, `sin_aportes_registrados`).

Todo entra por el camino de producción:
  · el mail: el cron de cierre (POST /api/advisor/brief/run-cron?kind=close) →
    `main._vuelta_de_cierre` → `advisor_brief.run_briefs` → `build_brief` →
    `live_book_values` (precios de la corrida con `completar_precios`, valuación
    con `main._valor_vivo_mercado`) → `main.movimiento_del_dia` → el mail.
  · la alerta: el cron de alertas (`main._evaluar_alertas_job`) →
    `advisor_alerts.evaluate` → lo mismo → el aviso.
Yahoo se reemplaza en su punto más bajo (`snapshots_job.fetch_prices_for_symbols`),
el dólar en `main._fetch_dolar`, el reloj en `fechas.ahora_art` y el proveedor de
mails en `emails._send`. Las fotos se estampan con el escritor de producción
(`twr.estampar_base`).

Corre con: cd backend && python3 -m pytest tests/test_movimiento_del_dia.py
"""
import json
import os
import pathlib
import sys
import unittest
import uuid
from datetime import date, datetime, timedelta
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

from fastapi.testclient import TestClient  # noqa: E402

import advisor_alerts  # noqa: E402
import advisor_brief  # noqa: E402
import main  # noqa: E402
import resumen_cartera  # noqa: E402
import snapshots_job  # noqa: E402
import twr  # noqa: E402
from billing import emails  # noqa: E402

TOKEN = "tok-movimiento-del-dia"
JUEVES = date(2026, 12, 3)
CASO = json.loads((pathlib.Path(HERE) / "fixtures" / "rendimiento_pantalla.json")
                  .read_text(encoding="utf-8"))["sin_aportes_registrados"]


class _ThreadSincrono:
    """El endpoint del cron contesta «arrancó» y trabaja en otro hilo: acá corre
    en el mismo, para poder mirar lo que mandó."""

    def __init__(self, target=None, args=(), kwargs=None, daemon=None, **kw):
        self._target, self._args, self._kwargs = target, args, kwargs or {}

    def start(self):
        if self._target:
            self._target(*self._args, **self._kwargs)


class _Libro(unittest.TestCase):
    """Una asesora con clientes cargados como los deja la app: un broker en
    dólares con 10 AAPL, fotos del cron de la noche y lo aportado por mes."""

    def setUp(self):
        os.environ["ADVISOR_BRIEF_TOKEN"] = TOKEN
        self.http = TestClient(main.app)
        with main.db_abierta() as conn:
            for t in ("positions", "brokers", "snapshots", "monthly_entries", "asset_last_price",
                      "advisor_clients", "advisor_alerts", "advisor_alert_state",
                      "advisor_alert_events", "advisor_brief_log", "resumen_cartera_prefs"):
                conn.execute(f"DELETE FROM {t}")
            self.asesora = conn.execute(
                "INSERT INTO users (email, name, password_hash, approved, email_verified, tier) "
                "VALUES (?, 'Asesora', 'x', 1, 1, 'advisor')",
                (f"asesora-{uuid.uuid4().hex[:8]}@rendi.test",)).lastrowid
            conn.commit()
        self.precios = {"AAPL": 1010.0}
        self.mep = 1000.0
        self._dolar_antes = dict(main._dolar_cache)
        main._dolar_cache.clear()
        main._dolar_cache.update({"data": None, "ts": 0.0})
        self.briefs, self.avisos, self.pushes = [], [], []
        snapshots_job._LIVE_VALUE_CACHE.clear()
        _brief_real = emails.send_advisor_brief

        def _espia_brief(**kw):
            self.briefs.append(kw["brief"])
            return _brief_real(**kw)

        self._p = [
            mock.patch("main._check_rate_limit"),
            mock.patch("main._fetch_dolar",
                       lambda casa: ({"compra": self.mep, "venta": self.mep, "medio": self.mep}
                                     if self.mep else None)),
            mock.patch("snapshots_job.fetch_prices_for_symbols",
                       lambda syms, crypto_yf, tope=None: {s: self.precios.get(s) for s in syms}),
            mock.patch("billing.emails._send", lambda to, subject, html, text, **kw: True),
            mock.patch.object(emails, "send_advisor_brief", _espia_brief),
            mock.patch.object(emails, "send_alert_email",
                              lambda **kw: (self.avisos.append(kw), True)[1]),
            mock.patch("main._send_push_to_user",
                       lambda uid, payload: (self.pushes.append((uid, payload)), 1)[1]),
            mock.patch.object(emails, "send_cierre_run_admin", lambda **kw: True),
            mock.patch.object(emails, "PAUSA_ENTRE_ENVIOS", 0),
        ]
        for p in self._p:
            p.start()

    def tearDown(self):
        for p in self._p:
            p.stop()
        main._dolar_cache.clear()
        main._dolar_cache.update(self._dolar_antes)

    # — los datos —

    def _cliente(self, nombre: str, acciones: float = 10, costo: float = 8000.0) -> int:
        with main.db_abierta() as conn:
            cid = conn.execute(
                "INSERT INTO users (email, name, password_hash, approved, tier, managed_by) "
                "VALUES (?, ?, 'x', 0, 'free', ?)",
                (f"cliente-{uuid.uuid4().hex[:8]}@rendi.test", nombre, self.asesora)).lastrowid
            conn.execute(
                "INSERT INTO advisor_clients (advisor_uid, client_uid, link_type, permission, "
                "status, label) VALUES (?, ?, 'managed', 'read_write', 'active', ?)",
                (self.asesora, cid, nombre))
            conn.execute("INSERT INTO brokers (user_id, name, currency) VALUES (?, 'IBKR', 'USD')",
                         (cid,))
            conn.execute(
                "INSERT INTO positions (user_id, broker, asset, asset_type, quantity, invested, "
                "is_cash, currency, entry_date) VALUES (?, 'IBKR', 'AAPL', 'stock', ?, ?, 0, 'USD', "
                "'2025-01-02')", (cid, acciones, costo))
            conn.commit()
        return cid

    def _foto(self, cid: int, dias_atras: int, valor: float, aportado: float,
              costo: float = 8000.0, source: str = "cron"):
        """Un cierre como lo escribe el cron de la noche (con su composición), o
        la foto que deja otro escritor (`source`)."""
        with main.db_abierta() as conn:
            conn.execute(
                "INSERT INTO snapshots (user_id, date, total_value, total_invested, net_deposited, "
                "source, fx_to_usd_blue, holdings_json, mtm_coverage) VALUES (?,?,?,?,?,?,?,?,?)",
                (cid, (JUEVES - timedelta(days=dias_atras)).isoformat(), valor, costo, aportado,
                 source, 1000.0, '[{"asset":"AAPL"}]' if source == "cron" else None,
                 1.0 if source == "mtm_backfill" else None))
            twr.estampar_base(conn, [cid])
            conn.commit()

    def _aportado(self, cid: int, monto: float, mes: date = JUEVES):
        with main.db_abierta() as conn:
            conn.execute(
                "INSERT INTO monthly_entries (user_id, year, month, broker, deposits, withdrawals, "
                "capital_inicio) VALUES (?, ?, ?, 'global', ?, 0, 0)",
                (cid, mes.year, mes.month, monto))
            conn.commit()

    def _precio_de_ayer_guardado(self, simbolo: str, precio: float):
        """Lo que quedó en `asset_last_price` de otro día."""
        with main.db_abierta() as conn:
            conn.execute("INSERT INTO asset_last_price (symbol, price, updated_at) VALUES (?,?,?)",
                         (simbolo, precio, (datetime.utcnow() - timedelta(days=1)).isoformat()))
            conn.commit()

    # — los dos crons —

    def _cierre(self, hora=18, minuto=30):
        """El cron de cierre, como lo pega cron-job.org, a esa hora ARGENTINA."""
        art = datetime(JUEVES.year, JUEVES.month, JUEVES.day, hora, minuto)
        with mock.patch("fechas.ahora_art", lambda: art), \
                mock.patch.object(resumen_cartera, "_ahora", lambda: art + timedelta(hours=3)), \
                mock.patch.object(main.threading, "Thread", _ThreadSincrono):
            snapshots_job._LIVE_VALUE_CACHE.clear()
            r = self.http.post(f"/api/advisor/brief/run-cron?kind=close&token={TOKEN}")
        self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue(self.briefs, "el mail de cierre no salió")
        return self.briefs[-1]

    def _alertas(self, sube=5, baja=5):
        """El cron de alertas (cada ~10 min), en plena rueda."""
        import alerts_engine
        with main.db_abierta() as conn:
            advisor_alerts.set_config(conn, self.asesora, up_pct=sube, down_pct=baja, active=True)
            conn.commit()
        art = datetime(JUEVES.year, JUEVES.month, JUEVES.day, 14, 0)
        with mock.patch("fechas.ahora_art", lambda: art), \
                mock.patch.object(alerts_engine, "_market_open_now", lambda now: True):
            snapshots_job._LIVE_VALUE_CACHE.clear()
            res = main._evaluar_alertas_job()
        return res.get("advisor") or {}

    def _reportes(self, cid: int, hora=18):
        """Lo que muestra Reportes («Δ último cierre») a esa hora, con los mismos precios."""
        art = datetime(JUEVES.year, JUEVES.month, JUEVES.day, hora, 30)
        with mock.patch("fechas.ahora_art", lambda: art), main.db_abierta() as conn:
            snapshots_job._LIVE_VALUE_CACHE.clear()
            return main._portfolio_snapshot_summary(
                conn, cid, "global",
                live_value_override=main._valor_vivo_mercado(conn, cid))["delta_1d"]

    @staticmethod
    def _seccion(brief, titulo):
        return next((s for s in brief["sections"] if s["title"] == titulo), None)


class ElMailDeCierreEsLaCuentaDeReportesTest(_Libro):

    def test_el_dia_del_libro_es_el_numero_de_reportes(self):
        """Depositó 500 hoy y el mercado le sumó 100: el mail dice +100 y es
        exactamente el «Δ último cierre» de Reportes."""
        ana = self._cliente("Ana")
        self._aportado(ana, 9000, JUEVES - timedelta(days=40))
        self._foto(ana, 1, 10000.0, 9000.0)
        self._aportado(ana, 500)                       # hoy: entra 500
        self.precios = {"AAPL": 1060.0}                # 10 × 1.060 = 10.600

        b = self._cierre()

        self.assertEqual(b["day"]["delta_usd"], 100.0)
        self.assertEqual(b["day"]["pct"], 1.0)
        self.assertEqual(b["day"]["rotulo"], "hoy")
        r = self._reportes(ana)
        self.assertEqual(r["usd"], b["day"]["delta_usd"])
        self.assertEqual(r["pct"], b["day"]["pct"])
        self.assertEqual(str(r["prev_date"])[:10], b["day"]["as_of_base"])

    def test_sin_aportes_registrados_no_inventa_un_retiro(self):
        """El caso de la tabla compartida. El mail daba bien (+1 %) con su copia;
        pasarlo a la cuenta de Reportes sin arreglarla le traía el +81 %."""
        juan = self._cliente("Juan", costo=CASO["cierres"][0]["total_invested"])
        c = CASO["cierres"][0]
        self._foto(juan, c["dias_atras"], c["total_value"], c["net_deposited"],
                   costo=c["total_invested"])
        self.precios = {"AAPL": CASO["vivo"]["valor"] / 10}

        b = self._cierre()

        self.assertEqual(b["day"]["delta_usd"], CASO["hoy"]["usd"])
        self.assertEqual(b["day"]["pct"], CASO["hoy"]["pct"] * 100)
        self.assertNotEqual(b["day"]["delta_usd"], CASO["con_el_reemplazo_por_el_costo"]["usd"])
        # Y Reportes dice lo mismo (antes publicaba +US$ 8.100 · +81 %).
        self.assertEqual(self._reportes(juan)["usd"], CASO["hoy"]["usd"])

    def test_un_deposito_de_hoy_en_una_cartera_sin_aportes_no_es_ganancia(self):
        juan = self._cliente("Juan")
        c = CASO["cierres"][0]
        self._foto(juan, c["dias_atras"], c["total_value"], c["net_deposited"],
                   costo=c["total_invested"])
        d = CASO["con_un_deposito_hoy"]
        self._aportado(juan, d["vivo"]["aportado"])
        self.precios = {"AAPL": d["vivo"]["valor"] / 10}

        b = self._cierre()

        self.assertEqual(b["day"]["delta_usd"], d["hoy"]["usd"])

    def test_un_precio_roto_no_sale_el_mejor_del_dia(self):
        """×5 sin un aporte que lo explique: no se publica, y no encabeza el ranking."""
        ana, roto = self._cliente("Ana"), self._cliente("Roto")
        for cid in (ana, roto):
            self._aportado(cid, 9000, JUEVES - timedelta(days=40))
            self._foto(cid, 1, 10000.0, 9000.0)
        with main.db_abierta() as conn:
            conn.execute("UPDATE positions SET asset='ROTO' WHERE user_id=?", (roto,))
            conn.commit()
        self.precios = {"AAPL": 1010.0, "ROTO": 5000.0}

        b = self._cierre()

        self.assertEqual(b["day"]["clients_n"], 1)
        self.assertEqual(b["day"]["delta_usd"], 100.0)
        cerraron = self._seccion(b, "Cómo cerraron tus clientes")
        self.assertEqual([it["label"] for it in cerraron["items"]], ["Ana"])

    def test_sin_el_precio_de_hoy_no_se_usa_el_de_ayer(self):
        """Yahoo no dio AAPL en esta corrida. Antes se rellenaba con el último
        precio guardado de cualquier día y el mail decía «+0,0 %»; ahora ese
        cliente no tiene número (como en el resumen del inversor)."""
        ana = self._cliente("Ana")
        self._aportado(ana, 9000, JUEVES - timedelta(days=40))
        self._foto(ana, 1, 10000.0, 9000.0)
        self._precio_de_ayer_guardado("AAPL", 1000.0)
        self.precios = {}

        b = self._cierre()

        self.assertNotIn("day", b)
        self.assertIsNone(self._seccion(b, "Cómo cerraron tus clientes"))

    def test_la_reconstruccion_a_mercado_es_cierre_como_en_la_tarjeta_hoy(self):
        """Decisión de Nico (2026-12-03, opción B): sirve de cierre lo mismo que
        para la curva y la tarjeta «Hoy» — una reconstrucción a mercado sí. El mail
        y Reportes eligen el mismo cierre porque es la misma función."""
        ana = self._cliente("Ana")
        self._aportado(ana, 9000, JUEVES - timedelta(days=40))
        self._foto(ana, 3, 9800.0, 9000.0)
        self._foto(ana, 1, 10000.0, 9000.0, source="mtm_backfill")
        self.precios = {"AAPL": 1010.0}

        b = self._cierre()
        r = self._reportes(ana)

        self.assertEqual(b["day"]["as_of_base"], (JUEVES - timedelta(days=1)).isoformat())
        self.assertEqual(b["day"]["delta_usd"], 100.0)
        self.assertEqual(b["day"]["as_of_base"], str(r["prev_date"])[:10])
        self.assertEqual(b["day"]["delta_usd"], r["usd"])

    def test_una_medicion_que_dejo_de_describir_la_cuenta_no_es_cierre(self):
        """La otra mitad de la opción B: una foto del cron que quedó vieja porque
        se borró una operación anterior (`medicion_vieja`, clase INDETERMINADO) no
        sirve de cierre. Se compara contra la anterior, y lo dice."""
        ana = self._cliente("Ana")
        self._aportado(ana, 9000, JUEVES - timedelta(days=40))
        self._foto(ana, 3, 9800.0, 9000.0)
        self._foto(ana, 1, 50000.0, 9000.0, source="medicion_vieja")
        self.precios = {"AAPL": 1010.0}

        b = self._cierre()

        self.assertEqual(b["day"]["as_of_base"], (JUEVES - timedelta(days=3)).isoformat())
        self.assertEqual(b["day"]["delta_usd"], 300.0)
        self.assertEqual(b["day"]["rotulo"], "en los últimos 3 días")
        r = self._reportes(ana)
        self.assertEqual(str(r["prev_date"])[:10], b["day"]["as_of_base"])
        self.assertEqual(r["usd"], b["day"]["delta_usd"])


class LaAlertaEsLaMismaCuentaTest(_Libro):

    def test_un_precio_roto_no_dispara(self):
        """La copia de la alerta no tenía la cota de cordura: ×5 sin aportes
        mandaba «subió 400 % hoy»."""
        roto = self._cliente("Roto")
        self._aportado(roto, 9000, JUEVES - timedelta(days=40))
        self._foto(roto, 1, 10000.0, 9000.0)
        self.precios = {"AAPL": 5000.0}

        res = self._alertas()

        self.assertEqual(res.get("fired"), 0, res)
        self.assertEqual(self.avisos, [])

    def test_un_movimiento_de_verdad_dispara_con_el_numero_del_mail(self):
        ana = self._cliente("Ana")
        self._aportado(ana, 9000, JUEVES - timedelta(days=40))
        self._foto(ana, 1, 10000.0, 9000.0)
        self.precios = {"AAPL": 1060.0}

        res = self._alertas()

        self.assertEqual(res.get("fired"), 1, res)
        self.assertEqual(self.avisos[0]["heading"], "La cartera de Ana subió 6,0% hoy")
        with main.db_abierta() as conn:
            ev = conn.execute("SELECT pct FROM advisor_alert_events WHERE client_uid=?",
                              (ana,)).fetchone()
        self.assertEqual(ev["pct"], self._reportes(ana, hora=14)["pct"])

    def test_sin_aportes_registrados_no_dispara_por_un_retiro_inventado(self):
        """+1 % con umbral de 5 %: no dispara. Con la regla vieja de la cuenta
        compartida era +81 % y disparaba."""
        juan = self._cliente("Juan")
        c = CASO["cierres"][0]
        self._foto(juan, c["dias_atras"], c["total_value"], c["net_deposited"],
                   costo=c["total_invested"])
        self.precios = {"AAPL": CASO["vivo"]["valor"] / 10}

        res = self._alertas()

        self.assertEqual(res.get("fired"), 0, res)

    def test_la_base_de_mas_de_4_dias_no_se_evalua(self):
        """La política de la alerta, encima del número compartido: 4 días cubre un
        finde largo; 5 ya no es «el día»."""
        viejo, cuatro = self._cliente("Viejo"), self._cliente("Cuatro")
        for cid, dias in ((viejo, 5), (cuatro, 4)):
            self._aportado(cid, 9000, JUEVES - timedelta(days=40))
            self._foto(cid, dias, 10000.0, 9000.0)
        self.precios = {"AAPL": 1060.0}

        self._alertas()

        self.assertEqual(len(self.avisos), 1)
        self.assertEqual(self.avisos[0]["heading"],
                         "La cartera de Cuatro subió 6,0% en los últimos 4 días")

    def test_sin_el_precio_de_hoy_no_dispara_con_el_de_ayer(self):
        ana = self._cliente("Ana")
        self._aportado(ana, 9000, JUEVES - timedelta(days=40))
        self._foto(ana, 1, 9000.0, 9000.0)
        self._precio_de_ayer_guardado("AAPL", 1000.0)     # +11 % contra la foto
        self.precios = {}

        res = self._alertas()

        self.assertEqual(res.get("fired"), 0, res)


if __name__ == "__main__":
    unittest.main()
