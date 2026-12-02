"""«Tu lista, con su lectura técnica» (tecnico.para_la_lista + POST /api/tecnico/lista).

Entra por el camino de producción, igual que test_radiografia_tecnica.py: las
posiciones y la watchlist se cargan por HTTP, las velas las guarda el trabajo
nocturno real (`main._run_velas_diarias_job`, que sigue lo que alguien tiene Y
lo que alguien sigue) con Yahoo reemplazado en su punto más bajo, y la lectura
se pide por HTTP.

Los casos que importan:
  · cada activo trae la MISMA lectura que su ficha (GET /api/tecnico/{asset}),
    lo tengas o sólo lo sigas;
  · un activo que está SÓLO en la watchlist tiene velas (las guarda la noche) y
    lectura;
  · un CEDEAR se lee en dólares (bajista aunque en pesos suba);
  · una acción argentina se lee con su BYMA ÷ el MEP, no con el ADR;
  · la línea chica son los cierres de los últimos 3 meses, el último = el precio
    de la lectura;
  · el «último cambio» sale de `tecnico.cambios_desde` (la cuenta única de la
    pieza «qué cambió esta semana»), el más reciente del último año;
  · un bono, un fondo o un activo sin velas vuelven «sin lectura» sin romper el
    pedido; con velas cortadas la lectura trae SU fecha y `vieja` (el servidor
    la marca con LA regla de «precio viejo», `tecnico.es_vieja`; los bordes, en
    tests/test_precio_viejo.py; la pantalla sólo la muestra: utils/listaTecnica.test.js).

Corre con: cd backend && python3 -m pytest tests/test_lista_tecnica.py
"""
import os
import sys
import tempfile
import unittest
import uuid
from datetime import date, timedelta
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

TMP_DB = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
TMP_DB.close()
os.environ["DB_PATH"] = TMP_DB.name

from fastapi.testclient import TestClient

import main
import tecnico
from fechas import hoy_art_date
from tests.test_radiografia_tecnica import YahooFalso, _ruedas  # noqa: E402


class ListaTecnicaTest(unittest.TestCase):

    def setUp(self):
        self.client = TestClient(main.app)
        tag = uuid.uuid4().hex[:8]
        with main.db_abierta() as conn:
            for t in ("velas_diarias", "velas_estado", "watchlist", "positions", "brokers",
                      "fx_rates_daily"):
                conn.execute(f"DELETE FROM {t}")
            cur = conn.execute(
                "INSERT INTO users (email, password_hash, approved, email_verified, tier) "
                "VALUES (?, 'x', 1, 1, 'pro')", (f"lista-{tag}@rendi.test",))
            self.uid = cur.lastrowid
            conn.commit()
        self.h = {"Authorization": f"Bearer {main.create_token(self.uid)}"}
        self.hoy = hoy_art_date()
        self.dias = _ruedas(self.hoy, 760)
        self.n = len(self.dias)
        self.yahoo = YahooFalso(self.hoy)
        self._p = [mock.patch("main._check_rate_limit"),
                   mock.patch("pricing.yahoo._historia", self.yahoo),
                   mock.patch("main._fetch_data912_equities", lambda: {})]
        for p in self._p:
            p.start()

    def tearDown(self):
        for p in self._p:
            p.stop()

    def _broker(self, name, currency):
        r = self.client.post("/api/brokers", json={"name": name, "currency": currency}, headers=self.h)
        self.assertEqual(r.status_code, 200, r.text)

    def _posicion(self, broker, asset, asset_type):
        r = self.client.post("/api/positions", json={"broker": broker, "asset": asset, "quantity": 10,
                                                     "buy_price": 100, "asset_type": asset_type},
                             headers=self.h)
        self.assertIn(r.status_code, (200, 201), r.text)

    def _seguir(self, symbol, asset_type=None):
        r = self.client.post("/api/watchlist", json={"symbol": symbol, "asset_type": asset_type}, headers=self.h)
        self.assertEqual(r.status_code, 200, r.text)

    def _mep(self, f):
        with main.db_abierta() as conn:
            for i, d in enumerate(self.dias):
                conn.execute("INSERT INTO fx_rates_daily (date, blue_venta, mep_venta) VALUES (?,?,?)",
                             (d.isoformat(), f(i) * 1.1, f(i)))
            conn.commit()

    def _lista(self, activos):
        r = self.client.post("/api/tecnico/lista", json={"activos": activos}, headers=self.h)
        self.assertEqual(r.status_code, 200, r.text)
        return {(x["asset"], x["local"]): x for x in r.json()["lecturas"]}

    def _ficha(self, asset, local=False):
        return self.client.get(f"/api/tecnico/{asset}?moneda=usd{'&local=1' if local else ''}",
                               headers=self.h).json()

    def _armar(self):
        self._broker("IOL", "ARS")
        self._broker("Schwab", "USD")
        self._posicion("IOL", "AAPL", "CEDEAR")
        self._posicion("IOL", "GGAL", "ACCION")
        self._posicion("IOL", "AL30", "BONO")
        self._posicion("Schwab", "GGAL", "STOCK")      # el ADR
        # Sólo en la watchlist: una acción de afuera y una argentina (como la
        # guarda la estrella de la ficha: con su .BA).
        self._seguir("TSLA")
        self._seguir("PAMP.BA")
        self._mep(lambda i: 1000 + i)
        self.yahoo.precios["AAPL"] = lambda i, d: 300 - i * 0.1
        self.yahoo.precios["AAPL.BA"] = lambda i, d: (300 - i * 0.1) * (1000 + i * 2) / 20
        self.yahoo.precios["GGAL.BA"] = lambda i, d: 5000 + i * 20
        self.yahoo.precios["GGAL"] = lambda i, d: 80 - i * 0.05
        self.yahoo.precios["TSLA"] = lambda i, d: 200 + i * 0.3
        self.yahoo.precios["PAMP.BA"] = lambda i, d: 3000 + i * 5
        main._run_velas_diarias_job()

    def test_la_misma_lectura_que_la_ficha_lo_tengas_o_lo_sigas(self):
        self._armar()
        pedido = [{"asset": "AAPL"}, {"asset": "GGAL", "local": True}, {"asset": "GGAL"},
                  {"asset": "TSLA"}, {"asset": "PAMP", "local": True}]
        c = self._lista(pedido)
        # Vuelve también lo que TENÉS (lo pone el servidor, 29/10), con el bono
        # AL30 sin lectura: acá se comparan los pedidos, que tienen velas.
        for clave in [(a["asset"], a.get("local", False)) for a in pedido]:
            x = c[clave]
            asset, local = clave
            self.assertTrue(x["disponible"], asset)
            self.assertEqual(x["lectura"], self._ficha(asset, local)["lectura"],
                             f"{asset}: la lista y la ficha leen distinto")
        # Y la misma que la radiografía de la Cartera (el otro que la usa).
        cartera = self.client.post("/api/tecnico/cartera", json={"activos": pedido}, headers=self.h).json()
        for x in cartera["lecturas"]:
            self.assertEqual(x["lectura"], c[(x["asset"], x["local"])]["lectura"], x["asset"])

    def test_solo_en_la_watchlist(self):
        self._armar()
        c = self._lista([{"asset": "TSLA"}, {"asset": "PAMP", "local": True}])
        tsla = c[("TSLA", False)]
        self.assertTrue(tsla["disponible"], "la noche guarda velas de lo que seguís aunque no lo tengas")
        self.assertGreater(tsla["lectura"]["dist_media200"], 0)
        pamp = c[("PAMP", True)]["lectura"]
        ultimo = self.n - 1
        self.assertAlmostEqual(pamp["precio"], (3000 + ultimo * 5) / (1000 + ultimo), places=6,
                               msg="una acción argentina que seguís: su BYMA ÷ el MEP")

    def test_cedear_en_dolares_y_accion_local_contra_adr(self):
        self._armar()
        c = self._lista([{"asset": "AAPL"}, {"asset": "GGAL", "local": True}, {"asset": "GGAL"}])
        self.assertLess(c[("AAPL", False)]["lectura"]["dist_media200"], 0,
                        "un CEDEAR se mide en dólares: bajista aunque en pesos suba")
        self.assertGreater(c[("GGAL", True)]["lectura"]["dist_media200"], 0, "GGAL de IOL: su BYMA ÷ MEP, sube")
        self.assertLess(c[("GGAL", False)]["lectura"]["dist_media200"], 0, "el ADR baja: es otra lectura")

    def test_linea_de_tres_meses(self):
        self._armar()
        x = self._lista([{"asset": "TSLA"}])[("TSLA", False)]
        linea = x["linea"]
        primero = date.fromisoformat(linea[0]["d"])
        ultimo = date.fromisoformat(linea[-1]["d"])
        self.assertEqual(linea[-1]["d"], x["lectura"]["fecha"])
        self.assertAlmostEqual(linea[-1]["c"], x["lectura"]["precio"], places=4)
        self.assertLessEqual((ultimo - primero).days, tecnico.DIAS_LINEA)
        self.assertGreater((ultimo - primero).days, tecnico.DIAS_LINEA - 7, "son 3 meses, no menos")
        self.assertEqual([p["d"] for p in linea], sorted(p["d"] for p in linea))

    def test_linea_trae_el_promedio_de_200_dias_de_la_lectura(self):
        # La línea punteada del mini-gráfico es el MISMO promedio que decide la
        # tendencia de largo plazo: su último punto es la `media200` de la lectura.
        self._armar()
        x = self._lista([{"asset": "TSLA"}])[("TSLA", False)]
        self.assertAlmostEqual(x["linea"][-1]["m"], x["lectura"]["media200"], places=4)
        self.assertTrue(all(p["m"] is not None for p in x["linea"]))

    def test_ultimo_cambio_sale_de_la_cuenta_unica(self):
        # La cuenta de cambios es `tecnico.cambios_desde` (la de «Tus señales»):
        # la lista se queda con el primero (el más nuevo) del último año contado
        # desde HOY. MSFT venía bajando y hace 3 ruedas saltó arriba de las dos
        # medias: ese día cambió todo junto; manda el de 200 (el orden de
        # TIPOS_CAMBIO).
        self._armar()
        self._seguir("MSFT")
        n = self.n
        self.yahoo.precios["MSFT"] = lambda i, d: 150.0 if i >= n - 3 else 100 - i * 0.01
        main._run_velas_diarias_job()
        espia = mock.patch.object(tecnico, "cambios_desde", wraps=tecnico.cambios_desde)
        with espia as contar:
            x = self._lista([{"asset": "MSFT"}])[("MSFT", False)]
        desde = (self.hoy - timedelta(days=tecnico.DIAS_ULTIMO_CAMBIO)).isoformat()
        self.assertEqual(contar.call_args.args[1], desde, "el año se cuenta desde hoy, no desde la última vela")
        with main.db_abierta() as conn:
            velas = tecnico.serie(conn, "MSFT", "usd")["velas"]
        import senales_semana
        esperado = tecnico.cambios_desde(velas, desde)[0]
        self.assertEqual(x["ultimo_cambio"], {**esperado, **senales_semana.texto_del_cambio(esperado)},
                         "el cambio y sus palabras: los mismos de «Tus señales»")
        self.assertEqual(x["ultimo_cambio"]["etiqueta"], "Tendencia de largo plazo")
        self.assertTrue(x["ultimo_cambio"]["texto"].startswith("superó su promedio de 200 días"))
        self.assertEqual(x["ultimo_cambio"]["tipo"], "media200")
        self.assertEqual(x["ultimo_cambio"]["sentido"], "arriba")
        self.assertEqual(x["ultimo_cambio"]["fecha"], self.dias[n - 3].isoformat())

        # La cuenta cambia sin que cambien las velas: lo ya leído (tecnico._leer_varios)
        # contestaría lo de antes, que es lo correcto en producción.
        tecnico.olvidar_lo_leido()
        with mock.patch.object(tecnico, "cambios_desde", lambda v, d: []):
            self.assertIsNone(self._lista([{"asset": "MSFT"}])[("MSFT", False)]["ultimo_cambio"])

    def test_bono_fondo_y_sin_velas(self):
        self._armar()
        c = self._lista([{"asset": "AL30", "local": True}, {"asset": "FCI PIONERO PESOS"},
                         {"asset": "ZZZZ"}, {"asset": "TSLA"}, {"asset": "TSLA"}])
        self.assertFalse(c[("AL30", True)]["disponible"], "un bono no tiene velas")
        self.assertFalse(c[("FCI PIONERO PESOS", False)]["disponible"], "un fondo no es un ticker")
        self.assertFalse(c[("ZZZZ", False)]["disponible"])
        self.assertTrue(c[("TSLA", False)]["disponible"])
        # El mismo activo dos veces se lee una; además vienen las 4 tenencias
        # (AAPL, GGAL local, AL30 local —el mismo que se pidió— y el ADR GGAL).
        r = self.client.post("/api/tecnico/lista", json={"activos": [{"asset": "TSLA"}, {"asset": "TSLA"}]}, headers=self.h).json()
        claves = [(x["asset"], x["local"]) for x in r["lecturas"]]
        self.assertEqual(len(claves), len(set(claves)), "nada se lee dos veces")
        self.assertEqual(claves.count(("TSLA", False)), 1)
        self.assertEqual(len(c), 4 + 3, "4 pedidos distintos + 3 tenencias que no se pidieron")

    def test_velas_viejas_traen_su_fecha(self):
        self._armar()
        corte = self.dias[self.n - 15].isoformat()
        with main.db_abierta() as conn:
            conn.execute("DELETE FROM velas_diarias WHERE symbol='TSLA' AND date > ?", (corte,))
            conn.commit()
        x = self._lista([{"asset": "TSLA"}])[("TSLA", False)]
        self.assertEqual(x["lectura"]["fecha"], corte)
        self.assertEqual(x["linea"][-1]["d"], corte)
        self.assertIs(x["vieja"], True, "15 ruedas atrás: sin precios de la última semana")
        self.assertIs(self._lista([{"asset": "AAPL"}])[("AAPL", False)]["vieja"], False)

    def test_tope_y_sesion(self):
        r = self.client.post("/api/tecnico/lista",
                             json={"activos": [{"asset": f"A{i}"} for i in range(tecnico.MAX_ACTIVOS_CARTERA + 1)]},
                             headers=self.h)
        self.assertEqual(r.status_code, 422, "el tope se corta al leer el pedido")
        r = self.client.post("/api/tecnico/lista", json={"activos": [{"asset": "AAPL"}]})
        self.assertIn(r.status_code, (401, 403))


if __name__ == "__main__":
    unittest.main()


class MervalleConoceAnalisisTecnicoTest(unittest.TestCase):
    """Mervall-E sólo puede linkear a una lista cerrada de pantallas (el bloque
    «actions»). Análisis técnico y sus pestañas están en esa lista, en los dos
    modos (Pro y Free), y /fundamentals se llama «Análisis fundamental»."""

    def test_las_rutas_que_puede_linkear(self):
        for prompt in (main._AI_CHAT_SYSTEM, main._AI_CHAT_SYSTEM_FREE):
            self.assertIn("/analisis-tecnico", prompt)
            self.assertIn("?tab=lista", prompt)
            self.assertIn("?tab=senales", prompt)
            self.assertNotIn("Calidad de cartera", prompt)
        self.assertIn("/fundamentals (Análisis fundamental)", main._AI_CHAT_SYSTEM)


class ListaTecnicaDelAsesorTest(unittest.TestCase):
    """El asesor EN SU NIVEL (sin haber entrado a un cliente; pedido de Nico,
    02/12/2026): «lo que tenés» de Tu lista es lo que tienen sus clientes
    activos (`_advisor_ticker_holders`, la lista de Novedades y Eventos del
    asesor), cada activo con quiénes lo tienen y sin peso. Adentro de un
    cliente, la lista de siempre: la cartera de ESE cliente, con su peso.

    Por el camino de producción: las posiciones de los clientes las carga el
    asesor por HTTP con el cliente abierto (el header de contexto), la noche
    guarda sus velas y la lista se pide por HTTP con el token del asesor.
    El armado (Yahoo de mentira, MEP, usuario común) es el de ListaTecnicaTest,
    sin heredar sus pruebas."""

    _mep = ListaTecnicaTest._mep

    def setUp(self):
        ListaTecnicaTest.setUp(self)
        tag = uuid.uuid4().hex[:8]
        with main.db_abierta() as conn:
            conn.execute("DELETE FROM advisor_clients")
            self.asesor = conn.execute(
                "INSERT INTO users (email, password_hash, approved, email_verified, tier) "
                "VALUES (?, 'x', 1, 1, 'advisor')", (f"asesor-{tag}@rendi.test",)).lastrowid
            self.clientes = {}
            for nombre in ("Ana", "Bruno", "Carla"):
                uid = conn.execute(
                    "INSERT INTO users (email, password_hash, approved, email_verified, managed_by) "
                    "VALUES (?, 'x', 0, 1, ?)", (f"{nombre.lower()}-{tag}@rendi.test", self.asesor)).lastrowid
                conn.execute(
                    "INSERT INTO advisor_clients (advisor_uid, client_uid, link_type, permission, status, label) "
                    "VALUES (?,?,?,?,?,?)", (self.asesor, uid, "managed", "read_write", "active", nombre))
                self.clientes[nombre] = uid
            conn.commit()
        self.del_asesor = {"Authorization": f"Bearer {main.create_token(self.asesor)}"}

    def tearDown(self):
        with main.db_abierta() as conn:
            conn.execute("DELETE FROM advisor_clients WHERE advisor_uid=?", (self.asesor,))
            conn.commit()
        ListaTecnicaTest.tearDown(self)

    def _en(self, nombre):
        return {**self.del_asesor, "X-Rendi-Client-Id": str(self.clientes[nombre])}

    def _cargar(self, nombre, posiciones):
        h = self._en(nombre)
        r = self.client.post("/api/brokers", json={"name": "IOL", "currency": "ARS"}, headers=h)
        self.assertEqual(r.status_code, 200, r.text)
        for asset, tipo in posiciones:
            r = self.client.post("/api/positions", json={"broker": "IOL", "asset": asset, "quantity": 10,
                                                         "buy_price": 100, "asset_type": tipo}, headers=h)
            self.assertIn(r.status_code, (200, 201), r.text)

    def _armar_libro(self):
        self._cargar("Ana", [("GGAL", "ACCION"), ("AAPL", "CEDEAR"), ("AL30", "BONO")])
        self._cargar("Bruno", [("GGAL", "ACCION")])
        self._cargar("Carla", [("TSLA", "CEDEAR")])
        # Después, el vínculo con Carla queda en pausa: lo suyo ya no es del libro.
        with main.db_abierta() as conn:
            conn.execute("UPDATE advisor_clients SET status='paused' WHERE client_uid=?", (self.clientes["Carla"],))
            conn.commit()
        self._mep(lambda i: 1000 + i)
        self.yahoo.precios["AAPL"] = lambda i, d: 300 - i * 0.1
        self.yahoo.precios["GGAL.BA"] = lambda i, d: 5000 + i * 20
        self.yahoo.precios["TSLA"] = lambda i, d: 200 + i * 0.3
        main._run_velas_diarias_job()

    def test_en_su_nivel_lo_que_tienen_sus_clientes_con_quienes(self):
        self._armar_libro()
        r = self.client.post("/api/tecnico/lista", json={"activos": []}, headers=self.del_asesor)
        self.assertEqual(r.status_code, 200, r.text)
        d = r.json()
        ten = [(t["asset"], t["local"], t["clientes"], t["peso"], t["tipo"]) for t in d["tenencias"]]
        # Primero el que más clientes tiene; GGAL de un ALyC es la de BYMA. El
        # tipo del lote viaja (un bono dice en pantalla que no se mide). De qué
        # panel es cada uno sale POR LOTE (broker y moneda), como adentro de cada
        # cliente: AL30 en IOL es de BYMA, igual que en la lista de Ana.
        self.assertEqual(ten, [("GGAL", True, ["Ana", "Bruno"], None, "ACCION"),
                               ("AAPL", False, ["Ana"], None, "CEDEAR"),
                               ("AL30", True, ["Ana"], None, "BONO")])
        lecturas = {(x["asset"], x["local"]): x for x in d["lecturas"]}
        self.assertTrue(lecturas[("GGAL", True)]["disponible"])
        self.assertTrue(lecturas[("AAPL", False)]["disponible"])
        self.assertNotIn(("TSLA", False), lecturas, "un cliente con el vínculo en pausa no entra al libro")
        self.assertEqual(d["sin_medir"], {"efectivo": None, "plazos_fijos": None})

    def test_en_su_nivel_el_panel_sale_de_cada_lote_y_los_clientes_por_numero(self):
        """Revisión de la tanda 1 (02/12). AGRO está en el panel argentino
        (Agrometal), pero AGRO comprado en un broker en dólares es Adecoagro de
        Nueva York: con la regla del nombre suelto, el libro mostraba la lectura
        de Agrometal con el nombre del cliente al lado. Y dos clientes cargados
        con el mismo nombre contaban como uno."""
        with main.db_abierta() as conn:
            conn.execute("UPDATE advisor_clients SET label='Ana' WHERE client_uid=?",
                         (self.clientes["Bruno"],))   # dos «Ana»
            conn.commit()
        h = self._en("Bruno")
        r = self.client.post("/api/brokers", json={"name": "Schwab", "currency": "USD"}, headers=h)
        self.assertEqual(r.status_code, 200, r.text)
        r = self.client.post("/api/positions", json={"broker": "Schwab", "asset": "AGRO", "quantity": 10,
                                                     "buy_price": 10}, headers=h)
        self.assertIn(r.status_code, (200, 201), r.text)
        self._cargar("Ana", [("GGAL", "ACCION")])
        self._cargar("Bruno", [("GGAL", "ACCION")])
        # Carla compró GGAL EN PESOS pero quedó guardado en una cuenta en dólares:
        # se valúa por su .BA (la moneda del costo la decide el lote), y adentro de
        # su cuenta se lee como BYMA. En el libro, igual (segunda revisión, 02/12).
        h = self._en("Carla")
        self.assertEqual(self.client.post("/api/brokers", json={"name": "Schwab", "currency": "USD"},
                                          headers=h).status_code, 200)
        with main.db_abierta() as conn:
            conn.execute(
                "INSERT INTO positions (user_id, broker, asset, quantity, invested, is_cash, currency) "
                "VALUES (?,?,?,?,?,0,'ARS')", (self.clientes["Carla"], "Schwab", "GGAL", 10, 50000))
            conn.commit()
        r = self.client.post("/api/tecnico/lista", json={"activos": []}, headers=self.del_asesor)
        self.assertEqual(r.status_code, 200, r.text)
        ten = {(t["asset"], t["local"]): t["clientes"] for t in r.json()["tenencias"]}
        self.assertEqual(ten[("AGRO", False)], ["Ana"])        # Adecoagro, no Agrometal
        self.assertNotIn(("AGRO", True), ten)
        # Dos «Ana» son dos clientes; y el GGAL en pesos de Carla, de BYMA.
        self.assertEqual(ten[("GGAL", True)], ["Ana", "Ana", "Carla"])
        self.assertNotIn(("GGAL", False), ten)

    def test_adentro_de_un_cliente_la_cartera_de_ese_cliente(self):
        self._armar_libro()
        r = self.client.post("/api/tecnico/lista", json={"activos": []}, headers=self._en("Ana"))
        self.assertEqual(r.status_code, 200, r.text)
        ten = r.json()["tenencias"]
        self.assertEqual(sorted(t["asset"] for t in ten), ["AAPL", "AL30", "GGAL"])
        self.assertTrue(all("clientes" not in t and t["peso"] > 0 for t in ten), ten)

    def test_un_usuario_comun_no_ve_un_libro(self):
        # Mismo camino, sin plan Asesor: su propia cartera (vacía), nunca la de otros.
        self._armar_libro()
        r = self.client.post("/api/tecnico/lista", json={"activos": []}, headers=self.h)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["tenencias"], [])
