"""El S&P 500 DIARIO del caché se vuelve a pedir cuando quedó viejo.

Revisión final de la tanda 1 del asesor (02/12/2026): `_bench_para_reportes`
sólo volvía a bajar la serie si estaba VACÍA. Un proceso con la serie de hace 5
días (nadie había abierto Métricas, que es lo único que la renovaba) medía
Reportes y el informe del período del asesor contra ese cierre viejo, y el
informe lo congela así para siempre.

Lo que se prueba, por el mismo camino que usan Reportes y el informe
(`_bench_para_reportes()`), con Yahoo reemplazado en su punto más bajo
(`_fetch_sp500_daily`):
  · serie vieja → se pide de nuevo y se usa (y se guarda) la nueva;
  · serie fresca → no se va a Yahoo;
  · dos pedidos seguidos con Yahoo sin nada nuevo → un solo intento (freno);
  · el inicio (`esperar=False`) nunca espera a Yahoo por esto.

Corre con: cd backend && python3 -m pytest tests/test_sp500_diario_viejo.py
"""
import os
import tempfile
import unittest
from datetime import date, timedelta
from unittest import mock

os.environ.setdefault("DB_PATH", tempfile.NamedTemporaryFile(suffix=".db", delete=False).name)

import main


def _serie(hasta_hace_dias: int, largo: int = 10) -> dict:
    fin = date.today() - timedelta(days=hasta_hace_dias)
    return {(fin - timedelta(days=i)).isoformat(): 100.0 + i for i in range(largo)}


class Sp500DiarioViejoTest(unittest.TestCase):
    def setUp(self):
        self._cache = dict(main._bench_cache)
        self._intento = dict(main._sp500_d_ultimo_intento)
        main._sp500_d_ultimo_intento["ts"] = 0.0

    def tearDown(self):
        main._bench_cache.clear()
        main._bench_cache.update(self._cache)
        main._sp500_d_ultimo_intento.clear()
        main._sp500_d_ultimo_intento.update(self._intento)

    def _con_cache(self, sp_d):
        main._bench_cache["data"] = {"inflation_ar": {"2026-01": 1.0},
                                     "sp500": {"2026-01": 1.0}, "sp500_d": sp_d}

    def test_serie_vieja_se_pide_de_nuevo_y_se_guarda(self):
        vieja, nueva = _serie(10), _serie(1)
        self._con_cache(vieja)
        with mock.patch.object(main, "_fetch_sp500_daily", return_value=nueva) as yahoo:
            out = main._bench_para_reportes()
        self.assertEqual(yahoo.call_count, 1)
        self.assertEqual(max(out["sp500_d"]), max(nueva))
        self.assertEqual(max(main._bench_cache["data"]["sp500_d"]), max(nueva))

    def test_serie_fresca_no_va_a_yahoo(self):
        self._con_cache(_serie(1))
        with mock.patch.object(main, "_fetch_sp500_daily") as yahoo:
            main._bench_para_reportes()
        yahoo.assert_not_called()

    def test_sin_nada_nuevo_no_reintenta_en_cada_informe(self):
        vieja = _serie(10)
        self._con_cache(vieja)
        with mock.patch.object(main, "_fetch_sp500_daily", return_value=vieja) as yahoo:
            out1 = main._bench_para_reportes()
            out2 = main._bench_para_reportes()
        self.assertEqual(yahoo.call_count, 1)
        # Lo que había sigue: `_sp500_del_periodo` decide si alcanza.
        self.assertEqual(out1["sp500_d"], vieja)
        self.assertEqual(out2["sp500_d"], vieja)

    def test_el_inicio_no_espera_a_yahoo_por_esto(self):
        self._con_cache(_serie(10))
        with mock.patch.object(main, "_fetch_sp500_daily") as yahoo:
            main._bench_para_reportes(esperar=False)
        yahoo.assert_not_called()


if __name__ == "__main__":
    unittest.main()
