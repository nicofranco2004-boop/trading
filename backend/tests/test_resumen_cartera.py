"""El resumen de la cartera al cierre (resumen_cartera.py).

Entra por el camino de producción: el cron de cierre de siempre
(POST /api/advisor/brief/run-cron?kind=close) → la vuelta de cierre
(`main._vuelta_de_cierre`: el mail del asesor y después el de los inversores) →
`resumen_cartera.correr` → la valuación con precios del momento
(`main._valor_vivo_mercado`) → el resultado de `_portfolio_snapshot_summary` →
la puerta de todos los avisos (`alerts_engine.entrega` / `enviar`) → el mail y
el push. Yahoo se reemplaza en su punto más bajo
(`snapshots_job.fetch_prices_for_symbols`), el reloj con `fechas.ahora_art` y
`resumen_cartera._ahora`, y el proveedor de mails con `emails._send`.

Los casos que importan:
  · el número del mail es el MISMO que el de Reportes y la tarjeta «Hoy»
    (`_portfolio_snapshot_summary`), y además es el que da la cuenta a mano;
  · los viernes va también la semana, desde el cierre del viernes anterior;
  · la plata que entró no es ganancia, y el mail lo dice;
  · a las 17:15 de un día de diciembre (Wall Street abierta hasta las 18:00 de
    Argentina) no sale, y el parte al admin dice por qué;
  · una sola vez por día, sólo a quien lo prendió, y sin precios no se manda un
    número viejo (y se puede volver a intentar);
  · el parte al admin llega siempre.

Corre con: cd backend && python3 -m pytest tests/test_resumen_cartera.py
"""
import os
import sys
import threading
import unittest
import uuid
from datetime import date, datetime, timedelta
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

from fastapi.testclient import TestClient  # noqa: E402

import main  # noqa: E402
import resumen_cartera  # noqa: E402
import snapshots_job  # noqa: E402
from billing import emails  # noqa: E402

TOKEN = "tok-cierre-test"
JUEVES = date(2026, 12, 3)
VIERNES = date(2026, 12, 4)
VIERNES_ANTERIOR = date(2026, 11, 27)
JULIO = date(2026, 7, 16)          # horario de verano de Nueva York


def _utc(dia, hora_art, minuto=0):
    """El instante UTC (naive, como `datetime.utcnow()`) de una hora ARGENTINA."""
    return datetime(dia.year, dia.month, dia.day, hora_art, minuto) + timedelta(hours=3)


_HILO_REAL = threading.Thread


def _ThreadSincrono(*args, target=None, **kw):
    """El hilo de LA CORRIDA del cron (`main._correr_en_fondo`, su `_bg`) corre
    acá mismo: el endpoint contesta «arrancó» y hace el trabajo en otro hilo, y
    así el test lo espera. Cualquier otro hilo es uno de verdad: «qué se movió
    hoy» (`main._lotes_del_dia`) pide tres cosas en paralelo con un
    ThreadPoolExecutor, y sus hilos esperan trabajo para siempre: corridos acá
    mismo, la prueba se colgaba."""
    if getattr(target, "__name__", "") != "_bg":
        return _HILO_REAL(*args, target=target, **kw)

    class _Corrida:
        def start(self):
            target(*kw.get("args", ()), **(kw.get("kwargs") or {}))

    return _Corrida()


class ResumenCarteraTest(unittest.TestCase):

    def setUp(self):
        os.environ["ADVISOR_BRIEF_TOKEN"] = TOKEN
        self.http = TestClient(main.app)
        tag = uuid.uuid4().hex[:8]
        with main.db_abierta() as conn:
            for t in ("positions", "brokers", "snapshots", "monthly_entries",
                      "resumen_cartera_prefs", "resumen_cartera_envios",
                      "asset_last_price", "advisor_brief_log"):
                conn.execute(f"DELETE FROM {t}")
            self.email = f"cartera-{tag}@rendi.test"
            cur = conn.execute(
                "INSERT INTO users (email, name, password_hash, approved, email_verified, tier) "
                "VALUES (?, 'Ana Prueba', 'x', 1, 1, 'pro')", (self.email,))
            self.uid = cur.lastrowid
            conn.execute("INSERT INTO brokers (user_id, name, currency) VALUES (?, 'IBKR', 'USD')",
                         (self.uid,))
            conn.execute(
                "INSERT INTO positions (user_id, broker, asset, asset_type, quantity, invested, "
                "is_cash, currency) VALUES (?, 'IBKR', 'AAPL', 'stock', 10, 9000, 0, 'USD')",
                (self.uid,))
            conn.commit()
        self.h = {"Authorization": f"Bearer {main.create_token(self.uid)}"}
        self.precios = {"AAPL": 1025.0}
        # El dólar sale de dolarapi, reemplazado en su punto más bajo
        # (`main._fetch_dolar`): el caché, su refresco al empezar la vuelta y lo
        # que lee la valuación son los de producción. Arranca FRÍO, como después
        # de un deploy.
        self.mep = 1000.0
        # El caché del dólar es del proceso: se devuelve como estaba al terminar
        # (si no, los archivos que corren después heredaban el MEP de 1.000 de
        # acá: lo vieron dos pruebas de la foto nocturna).
        self._dolar_antes = dict(main._dolar_cache)
        main._dolar_cache.clear()
        main._dolar_cache.update({"data": None, "ts": 0.0})
        self.mails, self.pushes, self.partes = [], [], []
        snapshots_job._LIVE_VALUE_CACHE.clear()
        main._CHAT_PRECIOS.clear()
        # «Qué se movió hoy» (`main._lotes_del_dia`, LA cuenta del chat y del
        # mapa): el precio de la pantalla contra el cierre anterior de cada
        # activo, y de qué rueda es. Se reemplaza sólo lo que sale a internet.
        self.pantalla = {"AAPL": 1025.0}
        self.cierres = {"AAPL": 1000.0}
        _precios = lambda syms, crypto_yf, tope=None: {s: self.precios.get(s) for s in syms}

        def _cierres(sym_list, uid):
            from fechas import hoy_art
            return ({s: self.cierres.get(s) for s in sym_list},
                    {s: ("eeuu", hoy_art()) for s in sym_list})

        self._p = [
            mock.patch("main._check_rate_limit"),
            mock.patch("main._fetch_dolar",
                       lambda casa: ({"compra": self.mep, "venta": self.mep, "medio": self.mep}
                                     if self.mep else None)),
            mock.patch("snapshots_job.fetch_prices_for_symbols", _precios),
            mock.patch("main.fetch_prices_for_symbols", _precios),
            mock.patch("main.get_prices",
                       lambda symbols, uid=None: {s: self.pantalla.get(s) for s in symbols.split(",")}),
            mock.patch("main._prev_close_con_rueda", _cierres),
            mock.patch("main._rueda_byma", lambda _hoy=None: _hoy),
            mock.patch("billing.emails._send",
                       lambda to, subject, html, text, **kw: (self.mails.append(
                           {"to": to, "asunto": subject, "html": html, "texto": text}), True)[1]),
            mock.patch("main._send_push_to_user",
                       lambda uid, payload: (self.pushes.append((uid, payload)), 1)[1]),
            mock.patch.object(emails, "send_cierre_run_admin",
                              lambda **kw: (self.partes.append(kw), True)[1]),
            mock.patch.object(emails, "PAUSA_ENTRE_ENVIOS", 0),
        ]
        for p in self._p:
            p.start()

    def tearDown(self):
        for p in self._p:
            p.stop()
        main._dolar_cache.clear()
        main._dolar_cache.update(self._dolar_antes)

    # — los datos, como los deja la app —

    def _foto(self, dia, valor, aportado):
        """Un cierre medido por el cron de la noche."""
        with main.db_abierta() as conn:
            conn.execute(
                "INSERT INTO snapshots (user_id, date, total_value, total_invested, net_deposited, "
                "source) VALUES (?,?,?,?,?,'cron')",
                (self.uid, dia.isoformat(), valor, aportado, aportado))
            conn.commit()

    def _aportado(self, total, dia=JUEVES):
        with main.db_abierta() as conn:
            conn.execute(
                "INSERT INTO monthly_entries (user_id, year, month, broker, deposits, withdrawals) "
                "VALUES (?, ?, ?, 'global', ?, 0)", (self.uid, dia.year, dia.month, total))
            conn.commit()

    def _prender(self, canal="ambos"):
        r = self.http.put("/api/resumen-cartera/canal", json={"canal": canal}, headers=self.h)
        self.assertEqual(r.status_code, 200, r.text)

    def _cierre(self, dia, hora=18, minuto=30):
        """El cron de cierre, como lo pega cron-job.org, a esa hora ARGENTINA."""
        art = datetime(dia.year, dia.month, dia.day, hora, minuto)
        with mock.patch("fechas.ahora_art", lambda: art), \
                mock.patch.object(resumen_cartera, "_ahora", lambda: _utc(dia, hora, minuto)):
            snapshots_job._LIVE_VALUE_CACHE.clear()
            # Sólo durante el pedido: el hilo de la corrida corre acá mismo.
            with mock.patch.object(main.threading, "Thread", _ThreadSincrono):
                r = self.http.post(f"/api/advisor/brief/run-cron?kind=close&token={TOKEN}")
        self.assertEqual(r.status_code, 200, r.text)
        return self.partes[-1]

    def _lo_de_la_pantalla(self, dia):
        """Lo que muestran Reportes y la tarjeta «Hoy» del Dashboard ese día."""
        art = datetime(dia.year, dia.month, dia.day, 18, 30)
        with mock.patch("fechas.ahora_art", lambda: art), main.db_abierta() as conn:
            snapshots_job._LIVE_VALUE_CACHE.clear()
            return main._portfolio_snapshot_summary(
                conn, self.uid, "global",
                live_value_override=main._valor_vivo_mercado(conn, self.uid))

    def _mails_a_ana(self):
        return [m for m in self.mails if m["to"] == self.email]

    # — los casos —

    def test_el_jueves_manda_el_dia_con_el_numero_de_la_pantalla(self):
        self._aportado(9000)
        self._foto(JUEVES - timedelta(days=1), 10000.0, 9000.0)
        self._prender("ambos")

        parte = self._cierre(JUEVES)

        mails = self._mails_a_ana()
        self.assertEqual(len(mails), 1)
        # A mano: 10 AAPL × 1.025 = 10.250 contra el cierre de 10.000, sin aportes.
        self.assertIn("+US$ 250,00", mails[0]["asunto"])
        self.assertIn("+2,5%", mails[0]["asunto"])
        self.assertNotIn("semana", mails[0]["asunto"])
        # Y es el número de la pantalla, no uno parecido.
        d1 = self._lo_de_la_pantalla(JUEVES)["delta_1d"]
        self.assertAlmostEqual(d1["usd"], 250.0, places=2)
        with main.db_abierta() as conn:
            fila = conn.execute("SELECT * FROM resumen_cartera_envios WHERE user_id=?",
                                (self.uid,)).fetchone()
        self.assertAlmostEqual(fila["hoy_usd"], d1["usd"], places=2)
        self.assertAlmostEqual(fila["hoy_pct"], d1["pct"], places=2)
        self.assertIsNone(fila["semana_usd"])
        self.assertEqual((fila["push_ok"], fila["mail_ok"]), (1, 1))
        # El push también.
        (destino, push), = self.pushes
        self.assertEqual(destino, self.uid)
        self.assertEqual(push["body"], "+US$ 250,00 (+2,5%) hoy")
        # La notificación abre el resumen entero, como la del resumen del mercado.
        self.assertEqual(push["url"], "/resumen-cartera")
        # Uno por cuenta: con un tag fijo, el resumen de un cliente del asesor
        # tapaba en el celular al del otro.
        self.assertEqual(push["tag"], f"resumen-cartera-{self.uid}")
        self.assertEqual(parte["cartera"]["mandados"], 1)

    def test_el_viernes_va_tambien_la_semana(self):
        self._aportado(9000, VIERNES)
        self._foto(VIERNES_ANTERIOR, 9800.0, 9000.0)
        self._foto(JUEVES, 10000.0, 9000.0)
        self._prender("mail")

        self._cierre(VIERNES)

        mail, = self._mails_a_ana()
        # La semana, desde el cierre del viernes pasado: 10.250 − 9.800 = +450
        # sobre 9.800 → +4,6%. El día: +250 (+2,5%).
        self.assertIn("+US$ 450,00 (+4,6%) en la semana", mail["asunto"])
        self.assertIn("+US$ 250,00 (+2,5%) hoy", mail["asunto"])
        self.assertIn("desde el cierre del viernes 27/11", mail["texto"])
        d7 = self._lo_de_la_pantalla(VIERNES)["delta_7d"]
        self.assertAlmostEqual(d7["usd"], 450.0, places=2)
        self.assertEqual(self.pushes, [], "pidió sólo mail")

    def test_sin_la_foto_del_viernes_pasado_no_llama_viernes_a_un_jueves(self):
        """Revisión del 2026-12-02: la base de la semana puede ser el jueves si
        faltó la foto del viernes. Decía «desde el cierre del viernes 26/11» y
        «en la semana» de 8 días."""
        self._aportado(9000, VIERNES)
        self._foto(VIERNES_ANTERIOR - timedelta(days=1), 9800.0, 9000.0)   # jueves 26/11
        self._foto(JUEVES, 10000.0, 9000.0)
        self._prender("mail")

        self._cierre(VIERNES)

        mail, = self._mails_a_ana()
        self.assertIn("desde el cierre del jueves 26/11", mail["texto"])
        self.assertIn("en los últimos 8 días", mail["asunto"])
        self.assertNotIn("viernes 26/11", mail["texto"])

    def test_lo_que_no_llego_por_ningun_lado_no_cuenta_como_mandado(self):
        """Pidió notificación y no tiene ningún celular con las notificaciones
        activadas: el parte al admin no lo puede contar como «salió»."""
        self._aportado(9000)
        self._foto(JUEVES - timedelta(days=1), 10000.0, 9000.0)
        self._prender("push")

        with mock.patch("main._send_push_to_user", lambda uid, payload: 0):
            parte = self._cierre(JUEVES)

        self.assertEqual(parte["cartera"]["mandados"], 0)
        self.assertEqual(parte["cartera"]["motivos"].get("no_llego"), 1)

    def test_la_plata_que_entro_no_es_ganancia(self):
        # Ayer: 10.000 con 9.000 aportados. Hoy depositó 500 y compró 0,5 AAPL
        # más: vale 10.762,50 con 9.500 aportados → ganó 262,50, no 762,50 (con centavos, como la pantalla).
        self._aportado(9500)
        self._foto(JUEVES - timedelta(days=1), 10000.0, 9000.0)
        with main.db_abierta() as conn:
            conn.execute("UPDATE positions SET quantity=10.5 WHERE user_id=?", (self.uid,))
            conn.commit()
        self._prender("mail")

        self._cierre(JUEVES)

        mail, = self._mails_a_ana()
        self.assertIn("+US$ 262,50", mail["asunto"])
        self.assertIn("Entraron US$ 500,00, que no cuentan como ganancia", mail["texto"])

    def test_una_sola_vez_por_dia(self):
        self._aportado(9000)
        self._foto(JUEVES - timedelta(days=1), 10000.0, 9000.0)
        self._prender("mail")

        self._cierre(JUEVES)
        parte = self._cierre(JUEVES)

        self.assertEqual(len(self._mails_a_ana()), 1)
        self.assertEqual(parte["cartera"]["motivos"].get("ya_salio"), 1)

    def test_sin_prenderlo_no_llega_nada(self):
        self._aportado(9000)
        self._foto(JUEVES - timedelta(days=1), 10000.0, 9000.0)
        # Sin fila: opt-in.
        parte = self._cierre(JUEVES)
        self._prender("no")
        self._cierre(JUEVES)

        self.assertEqual(self._mails_a_ana(), [])
        self.assertEqual(self.pushes, [])
        self.assertEqual(parte["cartera"]["prendidos"], 0)

    def test_a_las_17_15_de_diciembre_no_sale_y_el_parte_lo_dice(self):
        """Wall Street cierra a las 18:00 de Argentina de noviembre a marzo: a la
        hora vieja del cierre del asesor, una acción de EE.UU. todavía cotiza."""
        self._aportado(9000)
        self._foto(JUEVES - timedelta(days=1), 10000.0, 9000.0)
        self._prender("ambos")

        parte = self._cierre(JUEVES, 17, 15)

        self.assertEqual(self._mails_a_ana(), [])
        self.assertEqual(self.pushes, [])
        self.assertEqual(parte["cartera"]["no_corrio"], "todavía no cerró Wall Street")
        # El del asesor corrió igual (es su hora de siempre hasta que se mueva el cron).
        self.assertIsNotNone(parte["asesor"])
        with main.db_abierta() as conn:
            self.assertIsNone(conn.execute(
                "SELECT 1 FROM resumen_cartera_envios WHERE user_id=?", (self.uid,)).fetchone())

        # Movido a las 18:30, sale.
        self._cierre(JUEVES)
        self.assertEqual(len(self._mails_a_ana()), 1)

    def _precio_de_ayer(self, simbolo, precio):
        """El último precio conocido que dejó la app ayer: en producción
        `asset_last_price` SIEMPRE tiene algo (auditoría del 2026-12-03: la
        prueba anterior lo borraba y así tapaba el caso)."""
        ayer = (datetime.utcnow() - timedelta(days=1)).isoformat()
        with main.db_abierta() as conn:
            conn.execute("INSERT INTO asset_last_price (symbol, price, updated_at) VALUES (?,?,?)",
                         (simbolo, precio, ayer))
            conn.commit()

    def test_con_yahoo_caido_no_sale_el_precio_de_ayer_como_si_fuera_hoy(self):
        self._aportado(9000)
        self._foto(JUEVES - timedelta(days=1), 10000.0, 9000.0)
        self._precio_de_ayer("AAPL", 1000.0)
        self._prender("mail")
        self.precios = {}            # Yahoo no contesta

        parte = self._cierre(JUEVES)

        # Antes: «Tu cartera hoy: US$ 0,00 (+0,0%)… con los precios de las 18:30».
        self.assertEqual(self._mails_a_ana(), [])
        self.assertEqual(parte["cartera"]["no_corrio"],
                         "Yahoo no dio los precios de hoy (llegaron 0 de 1)")
        # Sin fila: si el cron se vuelve a correr con precios, sale.
        self.precios = {"AAPL": 1025.0}
        self._cierre(JUEVES)
        mail, = self._mails_a_ana()
        self.assertIn("+US$ 250,00", mail["asunto"])

    def test_si_a_una_cartera_le_falta_un_precio_de_hoy_a_esa_no_se_le_manda(self):
        """Yahoo dio AAPL pero no MSFT (20 % de lo invertido). MSFT tiene su
        precio de ayer guardado: rellenarlo con eso daría un número que no es el
        de hoy. El piso de cobertura (95 %) lo frena."""
        with main.db_abierta() as conn:
            conn.execute(
                "INSERT INTO positions (user_id, broker, asset, asset_type, quantity, invested, "
                "is_cash, currency) VALUES (?, 'IBKR', 'MSFT', 'stock', 5, 2250, 0, 'USD')",
                (self.uid,))
            conn.commit()
        self._aportado(11250)
        self._foto(JUEVES - timedelta(days=1), 12500.0, 11250.0)
        self._precio_de_ayer("MSFT", 500.0)
        self._prender("mail")

        parte = self._cierre(JUEVES)

        self.assertEqual(self._mails_a_ana(), [])
        self.assertEqual(parte["cartera"]["motivos"].get("sin_precios_de_hoy"), 1)
        with main.db_abierta() as conn:
            self.assertIsNone(conn.execute(
                "SELECT 1 FROM resumen_cartera_envios WHERE user_id=?", (self.uid,)).fetchone())

    def test_con_el_dolar_frio_una_cartera_en_pesos_quieta_da_cero(self):
        """Auditoría del 2026-12-03: con el caché del dólar vacío (un deploy) las
        acciones en pesos se valuaban al dólar de la configuración (1415, el del
        registro): una cartera de GGAL quieta salía −29,3 %. La vuelta baja el
        dólar antes de valuar."""
        with main.db_abierta() as conn:
            conn.execute("DELETE FROM positions WHERE user_id=?", (self.uid,))
            conn.execute("INSERT INTO brokers (user_id, name, currency) VALUES (?, 'Cocos', 'ARS')",
                         (self.uid,))
            # 100 GGAL a $ 10.000 = $ 1.000.000 = US$ 1.000 al MEP de 1.000.
            conn.execute(
                "INSERT INTO positions (user_id, broker, asset, asset_type, quantity, invested, "
                "is_cash, currency) VALUES (?, 'Cocos', 'GGAL', 'stock', 100, 1000000, 0, 'ARS')",
                (self.uid,))
            conn.commit()
        self.precios = {"GGAL.BA": 10000.0}
        self._aportado(1000)
        self._foto(JUEVES - timedelta(days=1), 1000.0, 1000.0)
        self._prender("mail")

        self._cierre(JUEVES)

        mail, = self._mails_a_ana()
        self.assertIn("US$ 0,00 (+0,0%)", mail["asunto"])

    def test_sin_el_dolar_de_hoy_no_sale(self):
        self._aportado(9000)
        self._foto(JUEVES - timedelta(days=1), 10000.0, 9000.0)
        self._prender("mail")
        self.mep = None              # dolarapi caído, caché frío

        parte = self._cierre(JUEVES)

        self.assertEqual(self._mails_a_ana(), [])
        self.assertEqual(parte["cartera"]["no_corrio"], "no se pudo bajar el dólar MEP de hoy")
        self.assertTrue(any("dólar" in e for e in parte["errores"]))

    def test_sin_el_dolar_de_hoy_el_mail_del_asesor_sale_sin_el_resultado_del_dia(self):
        """El mismo arreglo, propagado al mail de cierre del asesor (auditoría
        del 2026-12-03): con el dólar de otro día, la diferencia de dólar salía
        como resultado del libro. Sin el de hoy, el mail sale sin esa sección,
        como cuando faltan los precios."""
        import advisor_brief
        self._aportado(9000)
        self._foto(JUEVES - timedelta(days=1), 10000.0, 9000.0)
        with main.db_abierta() as conn:
            cur = conn.execute(
                "INSERT INTO users (email, name, password_hash, approved, email_verified, tier) "
                "VALUES (?, 'Asesora', 'x', 1, 1, 'advisor')",
                (f"asesora-{uuid.uuid4().hex[:6]}@rendi.test",))
            asesora = cur.lastrowid
            conn.execute("INSERT INTO advisor_clients (advisor_uid, client_uid, status, label) "
                         "VALUES (?, ?, 'active', 'Ana')", (asesora, self.uid))
            conn.commit()
        valuaciones = []
        vivo = lambda c, ids, cache: (valuaciones.append(ids), {self.uid: 10250.0})[1]
        with mock.patch.object(advisor_brief, "live_book_values", vivo), \
                mock.patch("fechas.ahora_art", lambda: datetime(2026, 12, 3, 18, 30)), \
                main.db_abierta() as conn:
            sin_dolar = advisor_brief.build_brief(conn, asesora, "close", {}, dolar_de_hoy=False)
            con_dolar = advisor_brief.build_brief(conn, asesora, "close", {}, dolar_de_hoy=True)
        self.assertNotIn("day", sin_dolar)
        self.assertEqual(con_dolar["day"]["delta_usd"], 250.0)
        self.assertEqual(len(valuaciones), 1, "sin el dólar de hoy no se valúa")

    def test_una_cuenta_en_pausa_no_lo_recibe(self):
        """No puede entrar a /alertas a apagarlo y el mail no trae cómo darse de
        baja. Lo mismo el del mercado (auditoría del 2026-12-03)."""
        self._aportado(9000)
        self._foto(JUEVES - timedelta(days=1), 10000.0, 9000.0)
        self._prender("mail")
        with main.db_abierta() as conn:
            conn.execute("UPDATE users SET requires_plan=1, tier='free' WHERE id=?", (self.uid,))
            conn.execute("INSERT INTO market_brief_prefs (user_id, enabled) VALUES (?, 1) "
                         "ON CONFLICT(user_id) DO UPDATE SET enabled=1", (self.uid,))
            conn.commit()

        parte = self._cierre(JUEVES)

        self.assertEqual(self._mails_a_ana(), [])
        self.assertEqual(parte["cartera"]["motivos"].get("en_pausa"), 1)
        import market_brief
        with main.db_abierta() as conn:
            self.assertNotIn(self.uid, market_brief.subscriber_uids(conn))

    def test_con_el_proveedor_de_mails_caido_se_frena_y_lo_que_falta_queda_para_despues(self):
        """`emails.Tanda`: con dos «no se sabe si llegó» seguidos, la corrida se
        frena. Lo que no se intentó queda sin fila: sale si se corre otra vez."""
        otros = []
        with main.db_abierta() as conn:
            for n in range(2):
                cur = conn.execute(
                    "INSERT INTO users (email, name, password_hash, approved, email_verified, tier) "
                    "VALUES (?, 'Otro', 'x', 1, 1, 'pro')", (f"otro{n}-{uuid.uuid4().hex[:6]}@rendi.test",))
                otros.append(cur.lastrowid)
            conn.commit()
        for uid in [self.uid] + otros:
            with main.db_abierta() as conn:
                if uid != self.uid:
                    conn.execute("INSERT INTO brokers (user_id, name, currency) VALUES (?, 'IBKR', 'USD')",
                                 (uid,))
                    conn.execute(
                        "INSERT INTO positions (user_id, broker, asset, asset_type, quantity, "
                        "invested, is_cash, currency) VALUES (?, 'IBKR', 'AAPL', 'stock', 10, 9000, 0, 'USD')",
                        (uid,))
                    conn.execute("INSERT INTO monthly_entries (user_id, year, month, broker, deposits, "
                                 "withdrawals) VALUES (?, ?, ?, 'global', 9000, 0)",
                                 (uid, JUEVES.year, JUEVES.month))
                    conn.execute("INSERT INTO snapshots (user_id, date, total_value, total_invested, "
                                 "net_deposited, source) VALUES (?,?,10000,9000,9000,'cron')",
                                 (uid, (JUEVES - timedelta(days=1)).isoformat()))
                conn.execute("INSERT INTO resumen_cartera_prefs (user_id, canal) VALUES (?, 'mail') "
                             "ON CONFLICT(user_id) DO UPDATE SET canal='mail'", (uid,))
                conn.commit()
        self._aportado(9000)
        self._foto(JUEVES - timedelta(days=1), 10000.0, 9000.0)

        def _resend_caido(to, subject, html, text, **kw):
            emails._anotar(emails.INCIERTO)
            return False

        with mock.patch("billing.emails._send", _resend_caido):
            parte = self._cierre(JUEVES)

        self.assertEqual(parte["cartera"]["mandados"], 0)
        self.assertEqual(parte["cartera"]["motivos"].get("incierto"), 2)
        self.assertEqual(parte["cartera"]["motivos"].get("frenado"), 1)
        with main.db_abierta() as conn:
            filas = conn.execute("SELECT COUNT(*) FROM resumen_cartera_envios").fetchone()[0]
        self.assertEqual(filas, 2, "el que no se intentó no tiene fila: sale si se corre otra vez")

    def test_dos_corridas_a_la_vez_no_mandan_dos_veces(self):
        """La guarda de «ya corre» vive en la memoria de cada proceso: en un
        deploy pueden correr dos. La fila del día la gana una sola (INSERT … ON
        CONFLICT DO NOTHING), aunque la otra no la haya visto al mirar."""
        self._aportado(9000)
        self._foto(JUEVES - timedelta(days=1), 10000.0, 9000.0)
        self._prender("mail")
        with main.db_abierta() as conn:
            conn.execute("INSERT INTO resumen_cartera_envios (user_id, fecha, canal) VALUES (?,?,'mail')",
                         (self.uid, JUEVES.isoformat()))
            conn.commit()

        with mock.patch.object(resumen_cartera, "_ya_salio", lambda conn, uid, fecha: False):
            parte = self._cierre(JUEVES)

        self.assertEqual(self._mails_a_ana(), [])
        self.assertEqual(parte["cartera"]["motivos"].get("ya_salio"), 1)

    def _con_msft_que_bajo(self, foto=12500.0):
        """AAPL sube 2,5 % (10 × 1.000 → 1.025) y MSFT baja 2 % (5 × 500 → 490).
        `foto`: lo que valía en la foto de anoche (12.500 = a los cierres)."""
        with main.db_abierta() as conn:
            conn.execute(
                "INSERT INTO positions (user_id, broker, asset, asset_type, quantity, invested, "
                "is_cash, currency) VALUES (?, 'IBKR', 'MSFT', 'stock', 5, 2250, 0, 'USD')",
                (self.uid,))
            conn.commit()
        self.precios["MSFT"] = 490.0
        self.pantalla["MSFT"] = 490.0
        self.cierres["MSFT"] = 500.0
        self._aportado(11250)
        self._foto(JUEVES - timedelta(days=1), foto, 11250.0)

    def test_dice_lo_que_mas_subio_y_lo_que_mas_bajo(self):
        """Pedido de Nico al ver el primero (2026-12-03): «no te dice qué cosas se
        movieron más… para explicar a qué se debió ese movimiento». Sale de LA
        cuenta de «qué se movió hoy» de la app (`_lotes_del_dia`, la del chat y
        del mapa), con los precios de «Var. día»."""
        self._con_msft_que_bajo()
        self._prender("mail")

        self._cierre(JUEVES)

        mail, = self._mails_a_ana()
        self.assertIn("Lo que más subió hoy: AAPL +US$ 250,00 (+2,5%).", mail["texto"])
        self.assertIn("Lo que más bajó hoy: MSFT −US$ 50,00 (−2,0%).", mail["texto"])
        # El total sigue siendo el de Reportes: 12.700 contra 12.500.
        self.assertIn("+US$ 200,00", mail["asunto"])
        # Papel por papel da lo mismo (+1,6 %): no hace falta decirlo dos veces.
        self.assertNotIn("Papel por papel", mail["texto"])

    def test_si_la_cartera_y_la_tarjeta_hoy_no_coinciden_dice_las_dos(self):
        """El primer reclamo (2026-12-03): «perfecto ahí me llegó, aunque no
        concuerda con la app». Medido en esa cuenta (todo CEDEARs en pesos): el
        mail decía −0,35 % —lo mismo que la tarjeta «Hoy»— y «Var. día» de la
        Cartera −0,67 %. La tarjeta mide en dólares desde la foto de anoche;
        «Var. día», cada papel contra su cierre anterior sin el dólar. Ese día
        las separaban el MEP que bajó y una foto que no valía lo mismo que los
        cierres. Acá, lo segundo: la foto de anoche vale 12.600 y a los cierres
        de ayer la cartera valía 12.500."""
        self._con_msft_que_bajo(foto=12600.0)
        self._prender("mail")

        self._cierre(JUEVES)

        mail, = self._mails_a_ana()
        # Arriba, la tarjeta «Hoy»: 12.700 contra la foto de 12.600.
        self.assertIn("+US$ 100,00 (+0,8%)", mail["asunto"])
        # Abajo, la Cartera: +250 de AAPL − 50 de MSFT sobre 12.500.
        self.assertIn("Papel por papel, cada uno contra su cierre de ayer: +US$ 200,00 (+1,6%). "
                      "Es lo que ves en «Var. día» de la Cartera.", mail["texto"])
        self.assertIn("se mide en dólares desde la foto de anoche", mail["texto"])
        # Va antes de lo que más se movió, que es parte de la misma cuenta.
        self.assertLess(mail["texto"].index("Papel por papel"),
                        mail["texto"].index("Lo que más subió hoy"))

    def test_si_lo_de_cada_activo_falla_el_resumen_sale_igual(self):
        self._con_msft_que_bajo()
        self._prender("mail")

        def _explota(uid):
            raise RuntimeError("Yahoo no contestó los cierres")

        with mock.patch("main._lotes_del_dia", _explota):
            self._cierre(JUEVES)

        mail, = self._mails_a_ana()
        self.assertIn("+US$ 200,00", mail["asunto"])
        self.assertNotIn("Lo que más", mail["texto"])

    def test_el_ultimo_se_lee_en_la_app_con_el_mismo_texto(self):
        """«Leer el último» (Alertas) y la notificación abren /resumen-cartera:
        el mismo texto que el mail, armado de lo que se guardó al mandarlo."""
        r = self.http.get("/api/resumen-cartera/ultimo", headers=self.h)
        self.assertEqual(r.json(), {"resumen": None})
        self._con_msft_que_bajo()
        self._prender("push")

        self._cierre(JUEVES)

        res = self.http.get("/api/resumen-cartera/ultimo", headers=self.h).json()["resumen"]
        self.assertEqual(res["fecha"], JUEVES.isoformat())
        self.assertEqual(res["hora"], "18:30")
        self.assertEqual(res["titulo"], "Tu cartera hoy: +US$ 200,00 (+1,6%)")
        self.assertIn("Lo que más subió hoy: AAPL +US$ 250,00 (+2,5%).", res["lineas"])
        (_, push), = self.pushes
        self.assertEqual(push["url"], "/resumen-cartera")

    def test_lo_que_dice_el_mail_es_cierto(self):
        """Auditoría del 2026-12-03: decía «Ahora vale US$ X. Es el mismo número
        que ves en Rendi», y no: el Dashboard suma los plazos fijos y valúa al
        dólar que eligió cada uno. Y «Cambiar o desactivar» llevaba a una fila
        que sólo apaga."""
        self._aportado(9000)
        self._foto(JUEVES - timedelta(days=1), 10000.0, 9000.0)
        self._prender("mail")

        self._cierre(JUEVES)

        mail, = self._mails_a_ana()
        self.assertNotIn("mismo número", mail["texto"])
        self.assertNotIn("Ahora vale", mail["texto"])
        self.assertIn("/alertas?tab=crear", mail["html"])

    def test_el_canal_se_lee_y_se_guarda(self):
        r = self.http.get("/api/resumen-cartera/canal", headers=self.h)
        self.assertEqual(r.json(), {"canal": "no"})
        self._prender("push")
        self.assertEqual(self.http.get("/api/resumen-cartera/canal", headers=self.h).json(),
                         {"canal": "push"})
        r = self.http.put("/api/resumen-cartera/canal", json={"canal": "whatsapp"}, headers=self.h)
        self.assertEqual(r.status_code, 422)


class TocaTest(unittest.TestCase):
    """Cuándo sale: días hábiles, con las dos ruedas cerradas y 15 minutos de
    margen. La hora de cada cierre es la de `alerts_engine`."""

    def test_diciembre(self):
        self.assertEqual(resumen_cartera.toca(_utc(JUEVES, 18, 30)), (True, None))
        self.assertEqual(resumen_cartera.toca(_utc(JUEVES, 18, 10)),
                         (False, "todavía no cerró Wall Street"))
        self.assertEqual(resumen_cartera.toca(_utc(JUEVES, 16, 0)),
                         (False, "todavía no cerró BYMA"))

    def test_julio_wall_street_cierra_a_las_17(self):
        self.assertEqual(resumen_cartera.toca(_utc(JULIO, 17, 20)), (True, None))
        self.assertEqual(resumen_cartera.toca(_utc(JULIO, 17, 10)),
                         (False, "todavía no cerró BYMA"))

    def test_fin_de_semana(self):
        sabado = VIERNES + timedelta(days=1)
        self.assertEqual(resumen_cartera.toca(_utc(sabado, 18, 30)), (False, "fin de semana"))

    def test_muy_tarde_no_sale(self):
        """A las 23:59 se escribe la foto de la noche: un cron atrasado hasta
        acá no manda nada (auditoría del 2026-12-03)."""
        ok, motivo = resumen_cartera.toca(_utc(JUEVES, 23, 40))
        self.assertFalse(ok)
        self.assertIn("medianoche", motivo)


class TextosTest(unittest.TestCase):
    """Lo que dice cada texto, con un número que mide más de un día (faltó
    una foto): nunca «hoy» (auditoría del 2026-12-03)."""

    def test_el_viernes_con_un_dia_de_mas_el_asunto_no_dice_hoy(self):
        r = {"fecha": "2026-12-04",
             "hoy": {"usd": 400.0, "pct": 4.0, "prev_date": "2026-12-02", "dias": 2, "flows": 0},
             "semana": {"usd": 450.0, "pct": 4.6, "prev_date": "2026-11-27", "dias": 7,
                        "flows": 0, "desde": None}}
        m = resumen_cartera.contenido_del_mail(r, hora="18:30")
        self.assertIn("+US$ 400,00 (+4,0%) en los últimos 2 días", m["heading"])
        self.assertNotIn(" hoy", m["heading"])

    def test_el_titulo_del_push_no_dice_hoy_de_varios_dias(self):
        r = {"fecha": "2026-12-03", "semana": None,
             "hoy": {"usd": 10.0, "pct": 0.1, "prev_date": "2026-11-30", "dias": 3, "flows": 0}}
        self.assertEqual(resumen_cartera.titulo_del_push(r), "Tu cartera")
        self.assertEqual(resumen_cartera.titulo_del_push(r, "Juan"), "[Juan] Su cartera")
        self.assertEqual(resumen_cartera.texto_del_push(r), "+US$ 10,00 (+0,1%) en los últimos 3 días")
        r["hoy"]["prev_date"] = "2026-12-02"
        self.assertEqual(resumen_cartera.titulo_del_push(r), "Tu cartera hoy")


class ParteAlAdminTest(unittest.TestCase):
    """El parte de la vuelta de cierre, con el mail de verdad (sólo el proveedor
    reemplazado): cuando el resumen no sale por la hora, el asunto lo dice."""

    def test_el_cron_en_la_hora_vieja_se_lee_en_el_asunto(self):
        enviados = []
        with mock.patch("billing.emails._send",
                        lambda to, subject, html, text, **kw: (enviados.append((subject, text)), True)[1]):
            emails.send_cierre_run_admin(
                asesor={"sent": 2, "skipped": 0, "failed": 0},
                cartera={"fecha": "2026-12-03", "hora": "17:15", "prendidos": 3, "mandados": 0,
                         "no_corrio": "todavía no cerró Wall Street", "motivos": {}},
                errores=[])
        (asunto, texto), = enviados
        self.assertIn("NO salió", asunto)
        self.assertIn("18:30", texto)
        self.assertIn("2 enviados", texto)


if __name__ == "__main__":
    unittest.main()
