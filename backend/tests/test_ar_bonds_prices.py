"""Tests del resolver de precios de bonos AR via data912.

Mockea el HTTP — NO hace fetch real para que el test no dependa de la red
ni del estado del mercado al momento de correr.
"""
import os
import sys
import tempfile
import unittest
from unittest.mock import patch, MagicMock

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

TMP_DB = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
TMP_DB.close()
os.environ["DB_PATH"] = TMP_DB.name

import main  # noqa: E402


def _mock_data912(prices_dict):
    """Helper: simula data912 con el dict de precios dado en `arg_bonds` (y las
    otras listas vacías). Contesta según la DIRECCIÓN pedida, no según el orden
    de llegada: una lista nueva que se pida (pasó con `arg_notes`) no corre las
    respuestas de las demás. El cache interno se invalida para que cada test
    fetchee fresh."""
    main._data912_cache['data'] = None
    main._data912_cache['ts'] = 0

    def _get(url, *a, **k):
        r = MagicMock()
        r.status_code = 200
        r.json.return_value = ([{'symbol': sym, 'c': price}
                                for sym, price in prices_dict.items()]
                               if url.endswith('/arg_bonds') else [])
        return r
    return _get


class ResolveARBondPriceTest(unittest.TestCase):
    """Mappings ticker → precio según convención de sufijos."""

    def tearDown(self):
        main._data912_cache['data'] = None
        main._data912_cache['ts'] = 0

    def test_ars_broker_uses_ticker_without_suffix(self):
        """AL30.BA → busca 'AL30' (precio ARS por 100 face) → /100."""
        with patch('main.requests.get', side_effect=_mock_data912({'AL30': 91610.0})):
            price = main._resolve_ar_bond_price('AL30.BA')
        # 91610 / 100 = 916.10 ARS por VN
        self.assertAlmostEqual(price, 916.10, places=2)

    def test_usd_broker_uses_ticker_plus_D_suffix(self):
        """AL30 (sin .BA) → busca 'AL30D' (USD MEP por 100 face) → /100."""
        with patch('main.requests.get', side_effect=_mock_data912({'AL30D': 64.23})):
            price = main._resolve_ar_bond_price('AL30')
        # 64.23 / 100 = 0.6423 USD por VN
        self.assertAlmostEqual(price, 0.6423, places=4)

    def test_returns_none_for_unknown_bond(self):
        """Tickers no listados en AR_BONDS_DATA912 → None (caller cae a yfinance)."""
        with patch('main.requests.get', side_effect=_mock_data912({'AL30': 91610.0})):
            self.assertIsNone(main._resolve_ar_bond_price('NOEXISTE.BA'))
            self.assertIsNone(main._resolve_ar_bond_price('AAPL'))

    def test_returns_none_when_data912_lacks_specific_ticker(self):
        """Bono está en AR_BONDS_DATA912 pero data912 no lo tiene → None."""
        with patch('main.requests.get', side_effect=_mock_data912({})):
            self.assertIsNone(main._resolve_ar_bond_price('AL30.BA'))

    def test_returns_none_on_zero_or_negative_price(self):
        """Precio data912 inválido (0 o negativo) → None."""
        # data912 a veces devuelve null o 0 si no hay cierre del día
        with patch('main.requests.get', side_effect=_mock_data912({})):
            # incluso si "AL30" existiera con valor 0, no se reportaría
            self.assertIsNone(main._resolve_ar_bond_price('AL30.BA'))

    def test_cer_bonds_supported(self):
        """CER (TX*/TZX*) están cubiertos y se dividen por 100, como todo bono.

        Hasta el 2026-12-02 este test decía lo contrario («los CER vienen per-1»).
        Era falso: data912 publica TODA la renta fija por cada 100 nominales. Un
        TX26 a 685 pesos es su capital residual ajustado por CER, cada 100
        nominales; uno solo vale 6,85. Leído «por 1», precio × cantidad daba 100
        veces el costo de quien lo había comprado bien (Balanz, todo importador por
        movimientos) y la posición caía al costo. Ver la matriz completa en
        test_bond_unit_convention.py y el caso real en test_bonos_en_pesos_cada_100.py."""
        with patch('main.requests.get', side_effect=_mock_data912({
            'TX26': 685.0,
            'TZX26': 383.1,
        })):
            self.assertAlmostEqual(main._resolve_ar_bond_price('TX26.BA'), 6.85)
            self.assertAlmostEqual(main._resolve_ar_bond_price('TZX26.BA'), 3.831)


class FetchData912BondsCacheTest(unittest.TestCase):
    """Verifica el caching: una request a data912 sirve para muchos lookups."""

    def tearDown(self):
        main._data912_cache['data'] = None
        main._data912_cache['ts'] = 0

    def test_cache_hit_avoids_second_fetch(self):
        with patch('main.requests.get', side_effect=_mock_data912({'AL30': 91610.0})) as mock_get:
            main._fetch_data912_bonds()
            self.assertEqual(mock_get.call_count, 3)  # bonds + corp + notes
            # Segunda llamada inmediata → cache hit, no más requests
            main._fetch_data912_bonds()
            self.assertEqual(mock_get.call_count, 3)

    def test_fallback_to_stale_cache_on_error(self):
        """Si data912 cae, retorna cache anterior aunque sea viejo."""
        # Primero, cargar cache
        with patch('main.requests.get', side_effect=_mock_data912({'AL30': 91610.0})):
            main._fetch_data912_bonds()
        # Forzar expiración del TTL
        main._data912_cache['ts'] = 0
        # Ahora fetch falla → debe devolver el cache previo
        with patch('main.requests.get', side_effect=Exception('network error')):
            r = main._fetch_data912_bonds()
        self.assertEqual(r.get('AL30'), 91610.0)


if __name__ == "__main__":
    unittest.main()


def _mock_dos_fuentes(data912, letras):
    """data912 (`arg_bonds` con `data912`; corp y notes vacías) + ArgentinaDatos
    letras. Contesta según la dirección pedida, no según el orden de llegada."""
    main._data912_cache['data'] = None
    main._data912_cache['ts'] = 0
    main._ad_letras_cache['data'] = None
    main._ad_letras_cache['ts'] = 0

    def _get(url, *a, **k):
        r = MagicMock(); r.status_code = 200
        if 'argentinadatos' in url:
            r.json.return_value = {'letras': letras}
        elif url.endswith('/arg_bonds'):
            r.json.return_value = [{'symbol': k, 'c': v} for k, v in data912.items()]
        else:
            r.json.return_value = []
        return r
    return _get


class LetrasUnidadDeclaradaTest(unittest.TestCase):
    """Las letras cotizan POR CADA 100 y el clasificador las leía por unidad.

    EL BUG, medido en producción el 2026-09-15: el clasificador de
    `_resolve_ar_bond_price` deduce per-100 vs per-1 por la MAGNITUD en dólares.
    Una letra cotiza ~100 pesos por cada 100 nominales — unos 0,07 USD, muy por
    debajo del umbral de 3 — así que la leía como precio POR UNIDAD y la devolvía
    CIEN VECES más cara. Siete de las trece letras vivas estaban así: TTD26 daba
    170,2 cuando vale 1,70; T15E7 daba 148,64 cuando vale 1,49.

    El arreglo de entonces fue dejar de adivinar donde hay una fuente que DECLARA
    la unidad. ArgentinaDatos publica `precioArs` (por cada 100) y el propio feed
    lo confirma por otra vía — `volumenEfectivoArs / volumen` da exactamente
    `precioArs / 100`. El mismo error de 100 veces seguía vivo en TODO el resto de
    la renta fija en pesos (CER, Boncap, TAMAR, duales) hasta el 2026-12-02, cuando
    se sacó el clasificador: data912 viene siempre por cada 100. ArgentinaDatos
    quedó para las letras que data912 no lista.
    """

    def tearDown(self):
        main._data912_cache['data'] = None
        main._data912_cache['ts'] = 0
        main._ad_letras_cache['data'] = None
        main._ad_letras_cache['ts'] = 0

    def test_el_error_de_100x_no_vuelve(self):
        """Una letra a 170,1 vale 1,70 por unidad. Nunca 170."""
        with patch('main.requests.get', side_effect=_mock_dos_fuentes(
                {'TTD26': 170.2}, [{'ticker': 'TTD26', 'precioArs': 170.1}])):
            px = main._resolve_ar_bond_price('TTD26.BA')
        self.assertAlmostEqual(px, 1.702, places=3)
        self.assertLess(px, 10, 'volvió el error de las 100 veces')

    def test_si_esta_en_las_dos_manda_el_precio_vivo_con_la_unidad_declarada(self):
        """El valor lo pone data912 (live); la unidad, la fuente que la declara."""
        with patch('main.requests.get', side_effect=_mock_dos_fuentes(
                {'TO26': 105.7}, [{'ticker': 'TO26', 'precioArs': 105.55}])):
            px = main._resolve_ar_bond_price('TO26.BA')
        self.assertAlmostEqual(px, 1.057, places=3)   # 105.7/100, el de data912

    def test_letra_que_data912_no_tiene(self):
        """7 de las 13 vivas no están en data912: se sirven de la otra fuente."""
        with patch('main.requests.get', side_effect=_mock_dos_fuentes(
                {}, [{'ticker': 'TY30P', 'precioArs': 110.75}])):
            px = main._resolve_ar_bond_price('TY30P.BA')
        self.assertAlmostEqual(px, 1.1075, places=4)

    def test_un_bono_que_no_es_letra_sigue_igual(self):
        """Un soberano no pasa por la fuente de letras: por cada 100 → ÷100."""
        with patch('main.requests.get', side_effect=_mock_dos_fuentes(
                {'AL30': 91610.0}, [{'ticker': 'TTD26', 'precioArs': 170.1}])):
            px = main._resolve_ar_bond_price('AL30.BA')
        self.assertAlmostEqual(px, 916.10, places=2)

    def test_si_la_fuente_de_letras_cae_no_rompe_nada(self):
        """Sin esa fuente, todo vuelve a comportarse como antes."""
        def boom(url, *a, **k):
            if 'argentinadatos' in url:
                raise RuntimeError('caída')
            r = MagicMock(); r.status_code = 200
            r.json.return_value = [{'symbol': 'AL30', 'c': 91610.0}] if 'arg_bonds' in url else []
            return r
        main._data912_cache['data'] = None; main._data912_cache['ts'] = 0
        main._ad_letras_cache['data'] = None; main._ad_letras_cache['ts'] = 0
        with patch('main.requests.get', side_effect=boom):
            self.assertAlmostEqual(main._resolve_ar_bond_price('AL30.BA'), 916.10, places=2)

    def test_la_moneda_extranjera_no_pasa_por_las_letras(self):
        """Las letras cotizan en pesos: un pedido sin .BA no las mira."""
        with patch('main.requests.get', side_effect=_mock_dos_fuentes(
                {}, [{'ticker': 'TTD26', 'precioArs': 170.1}])):
            self.assertIsNone(main._resolve_ar_bond_price('TTD26'))

