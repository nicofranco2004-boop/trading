"""Los bonos en pesos se valúan a mercado, no al costo (asesor con cliente de Balanz, 02/12/2026).

Un asesor cargó un cliente de Balanz con bonos en pesos y el Dashboard le mostró
«Diferencia sin explicar USD 1.931». Casi la mitad venía de 7 lotes de TX31, TZX28,
TZXA7, D31M7 y D15E7 que quedaban AL COSTO (ganancia 0): el precio que guardaba la
app era el de CADA 100 nominales (TX31 1.442,5) contra una cantidad guardada por 1
nominal (240.219 a ~14,57) → precio × cantidad daba 100 veces el costo, el guard
anti-distorsión (`trustMktValue` / `_trust_mkt_value`) lo rechazaba con razón, y la
posición caía a costo. En el modo por defecto, además, ese costo se pasaba a dólares
con el dólar de hoy en vez del de la compra.

LA CAUSA, eslabón por eslabón:
  1. La fuente (data912, el feed de BYMA) publica TODA la renta fija por cada 100
     nominales: soberanos en dólares (AO27 169.550 pesos), CER (TX31 1.437,5), Boncap
     recién emitidos (TZXM8 104,8 — un papel de 1 peso de nominal no vale 104 pesos),
     TAMAR, duales, provinciales y letras. Medido contra el feed en vivo el 02/12/2026.
  2. Los importadores guardan todo por 1 nominal (el costo sale de la plata que se
     movió: `persister.reconciled_unit_price`, IOL, Bull Market, las fotos).
  3. `main._escala_bono` decidía «cada 100» o «cada 1» por cuántos DÓLARES valía el
     número: ≥ 3 dólares → ÷100. Eso sólo es cierto para los bonos en dólares. Un bono
     en pesos vale cada 100 nominales entre 0,05 y 2 dólares → se leía «por 1» y
     quedaba 100 veces más caro. Las letras ya tenían un parche propio (la unidad
     declarada de ArgentinaDatos); el resto de los bonos en pesos, no.
  4. Los dólar-linked (D31M7, D15E7) ni siquiera se le pedían a data912: viven en su
     tercera lista (`arg_notes`), que se había dejado afuera justamente porque el
     clasificador por magnitud la leía mal. Caían a Yahoo y al último precio guardado,
     también por cada 100.

Todo entra por las puertas de producción con la red reemplazada en su punto más bajo
(`requests.get` para data912 y ArgentinaDatos, Yahoo vacío): el pedido de precios de
la pantalla (`get_prices`, `/api/prices`), el valor en vivo del inicio y de Mervall-E
(`compute_live_portfolio_value`), la foto de la noche (`take_snapshot_for_user`) y la
herramienta de precios de la IA. Los números del feed son los reales del 02/12/2026;
las cantidades son inventadas (salvo la de TX31, la del caso), sin datos del cliente.

Corre con: cd backend && python3 -m pytest tests/test_bonos_en_pesos_cada_100.py
"""
import os
import sys
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)
os.environ.setdefault("SECRET_KEY", "test-secret")

import pandas as pd  # noqa: E402

import main  # noqa: E402
import snapshots_job as sj  # noqa: E402

# ── El feed en vivo de data912, tal como contestó el 02/12/2026 (por cada 100 VN) ──
ARG_BONDS = {
    "AL30": 81790.0, "AL30D": 49.467,          # soberano en dólares (en pesos y en MEP)
    "AO27": 169550.0, "AO27D": 102.55,         # Bonar en dólares: valuaban bien
    "AO28": 131410.0, "AO29": 119700.0, "BDC33": 171300.0,
    "TX31": 1437.5, "TX31D": 0.87,             # Boncer (CER)
    "TZX28": 364.9, "TZXA7": 132.6,            # Boncap CER cero cupón
    "TZXM8": 104.8,                            # recién emitido: cerca de 100 cada 100
}
ARG_CORP = {"YM39O": 171050.0}                 # una ON en dólares, cotizada en pesos
ARG_NOTES = {"D31M7": 161000.0, "D15E7": 160400.0, "S29E7": 107.39}  # dólar-linked y Lecap

# Lo que había en `asset_last_price` de producción ese día para estos papeles: el
# último precio "conocido" también estaba por cada 100.
ULTIMO_GUARDADO = {"TX31.BA": 1442.5, "TZX28.BA": 365.5, "TZXA7.BA": 132.2,
                   "D31M7.BA": 160100.0, "D15E7.BA": 160400.0}

# Lo que vale UN nominal, que es como guarda la cantidad Balanz (y todo importador).
POR_UNO = {
    "TX31.BA": 14.375, "TZX28.BA": 3.649, "TZXA7.BA": 1.326,
    "D31M7.BA": 1610.0, "D15E7.BA": 1604.0,
    "AO27.BA": 1695.5, "AO28.BA": 1314.1, "AO29.BA": 1197.0, "BDC33.BA": 1713.0,
    "TZXM8.BA": 1.048, "YM39O.BA": 1710.5, "S29E7.BA": 1.0739,
}

MEP = 1650.0

# La cartera de Balanz (en pesos): cantidad por 1 nominal y costo por nominal, como
# los deja el importador. TX31 es la del caso; el resto, inventado y cerca de mercado.
LOTES = [  # (papel, nominales, pesos pagados por nominal)
    ("TX31", 240219, 14.57),
    ("TZX28", 500000, 3.60),
    ("TZX28", 120000, 3.55),
    ("TZXA7", 1000000, 1.30),
    ("D31M7", 2000, 1595.0),
    ("D15E7", 2000, 1590.0),
    ("D15E7", 500, 1585.0),
    ("AO27", 1000, 1690.0),       # control: un bono en dólares que ya valuaba bien
]


class _Resp:
    def __init__(self, cuerpo, status=200):
        self._cuerpo, self.status_code = cuerpo, status

    def json(self):
        return self._cuerpo


def _get(url, *a, **k):
    """La red: data912 en vivo y ArgentinaDatos. Cualquier otra cosa, caída."""
    vivo = {"arg_bonds": ARG_BONDS, "arg_corp": ARG_CORP, "arg_notes": ARG_NOTES,
            "arg_cedears": {}, "arg_stocks": {}}
    for nombre, filas in vivo.items():
        if url.endswith("/live/" + nombre):
            return _Resp([{"symbol": s, "c": c, "pct_change": 0.0, "v": 1000.0}
                          for s, c in filas.items()])
    if "argentinadatos.com" in url and url.endswith("/letras"):
        return _Resp([])
    raise ConnectionError(f"sin red en la prueba: {url}")


def _valor_de_mercado_usd():
    return sum(q * POR_UNO[f"{t}.BA"] for t, q, _ in LOTES) / MEP


def _costo_usd():
    return sum(q * c for _, q, c in LOTES) / MEP


class _Mundo(unittest.TestCase):

    def setUp(self):
        for cache in (main._data912_cache, main._data912_eq_cache, main._ad_letras_cache):
            cache["data"], cache["ts"] = None, 0
        main._FUENTE_CAIDA.clear()
        main._PRICE_CACHE.clear()
        sj._LIVE_VALUE_CACHE.clear()
        for p in (mock.patch("requests.get", side_effect=_get),
                  mock.patch("pricing.yahoo.descargar", return_value=pd.DataFrame()),
                  mock.patch.object(main, "_fetch_one", return_value=None)):
            p.start()
            self.addCleanup(p.stop)
        conn = main.get_db()
        try:
            self.uid = conn.execute(
                "INSERT INTO users (email, password_hash, approved) VALUES (?,?,1)",
                (f"bonos-pesos-{id(self)}@rendi.test", "x")).lastrowid
            conn.execute("INSERT INTO brokers (user_id, name, currency) VALUES (?,?,?)",
                         (self.uid, "Balanz", "ARS"))
            for papel, q, c in LOTES:
                conn.execute(
                    "INSERT INTO positions (user_id, broker, asset, asset_type, is_cash, "
                    "invested, quantity, buy_price, commissions, currency) "
                    "VALUES (?,?,?,?,0,?,?,?,0,'ARS')",
                    (self.uid, "Balanz", papel, "BOND", q * c, q, c))
            for s, px in ULTIMO_GUARDADO.items():
                conn.execute(
                    "INSERT INTO asset_last_price (symbol, price, updated_at) "
                    "VALUES (?,?,CURRENT_TIMESTAMP) ON CONFLICT (symbol) DO UPDATE "
                    "SET price=EXCLUDED.price, updated_at=EXCLUDED.updated_at", (s, px))
            conn.commit()
        finally:
            conn.close()
        self.addCleanup(self._limpiar)

    def _limpiar(self):
        conn = main.get_db()
        try:
            for t in ("positions", "brokers", "snapshots"):
                conn.execute(f"DELETE FROM {t} WHERE user_id=?", (self.uid,))
            conn.execute("DELETE FROM users WHERE id=?", (self.uid,))
            conn.commit()
        finally:
            conn.close()
        main._PRICE_CACHE.clear()
        sj._LIVE_VALUE_CACHE.clear()


class LaPantallaRecibePrecioPorUnNominal(_Mundo):
    """`/api/prices`: lo que pide el Dashboard (y Posiciones, la ficha, Métricas)."""

    def test_bonos_en_pesos_y_en_dolares_por_1_nominal(self):
        r = main.get_prices(",".join(POR_UNO), self.uid)
        for sym, esperado in POR_UNO.items():
            self.assertIsNotNone(r.get(sym), sym)
            self.assertAlmostEqual(r[sym], esperado, delta=esperado * 1e-3, msg=sym)

    def test_desde_una_cuenta_en_dolares_tambien(self):
        # Sin '.BA': el papel en dólar-MEP (base + 'D'), en la misma unidad.
        r = main.get_prices("AL30,TX31,AO27", self.uid)
        self.assertAlmostEqual(r["AL30"], 0.49467, places=5)
        self.assertAlmostEqual(r["TX31"], 0.0087, places=6)
        self.assertAlmostEqual(r["AO27"], 1.0255, places=6)

    def test_precio_por_cantidad_cae_cerca_del_costo(self):
        # Lo que mira el guard: un bono no vale 100 veces lo que se pagó.
        r = main.get_prices("TX31.BA,TZX28.BA,TZXA7.BA,D31M7.BA,D15E7.BA", self.uid)
        for papel, q, c in LOTES:
            if papel == "AO27":
                continue
            mult = (q * r[f"{papel}.BA"]) / (q * c)
            self.assertTrue(0.9 < mult < 1.1, f"{papel}: precio×cantidad = {mult:.2f}× el costo")


class ElValorEnVivoYLaFotoDeLaNoche(_Mundo):

    def test_valor_en_vivo_del_inicio_y_de_mervall_e(self):
        conn = main.get_db()
        try:
            with mock.patch.object(sj, "_user_tc_cedear", return_value=MEP):
                v = sj.compute_live_portfolio_value(conn, self.uid, MEP, {})
        finally:
            conn.close()
        self.assertIsNotNone(v)
        # A mercado — no al costo (antes: exactamente el costo para los 7 lotes en pesos).
        self.assertAlmostEqual(v, _valor_de_mercado_usd(), delta=1.0)
        self.assertGreater(abs(v - _costo_usd()), 10.0)

    def test_foto_de_la_noche(self):
        conn = main.get_db()
        try:
            r = sj.take_snapshot_for_user(conn, self.uid, MEP, {}, tc_mep=MEP)
            self.assertTrue(r["ok"], r)
            self.assertAlmostEqual(r["total_value"], _valor_de_mercado_usd(), delta=1.0)
            # Y el último precio guardado queda por 1 nominal, no por cada 100.
            for sym in ("TX31.BA", "D31M7.BA"):
                px = conn.execute("SELECT price FROM asset_last_price WHERE symbol=?",
                                  (sym,)).fetchone()[0]
                self.assertAlmostEqual(px, POR_UNO[sym], delta=POR_UNO[sym] * 1e-3, msg=sym)
        finally:
            conn.rollback()
            conn.close()


class LaIAPideElMismoPrecio(_Mundo):

    def test_herramienta_de_precios_de_la_ia(self):
        syms = ["TX31.BA", "TZX28.BA", "TZXA7.BA", "D31M7.BA", "D15E7.BA", "AO27.BA"]
        r = main._execute_ai_tool_inner("get_current_prices", {"symbols": syms}, self.uid)
        for sym in syms:
            self.assertIsNotNone(r["prices"].get(sym), sym)
            self.assertAlmostEqual(r["prices"][sym], POR_UNO[sym],
                                   delta=POR_UNO[sym] * 1e-3, msg=sym)


if __name__ == "__main__":
    unittest.main()
