"""data912 cotiza TODA la renta fija por cada 100 nominales: soberanos, BOPREAL,
ONs y también los CER (TX*/TZX*). `_resolve_ar_bond_price` devuelve el precio de
1 nominal, que es como el sistema guarda la cantidad → ÷100 siempre.

Historia, para no volver atrás:
  · hasta el 2026-06-27 dividía todo por 100 (correcto);
  · ese día (`fb1e295b`) se creyó que los CER venían «por 1» y se pasó a decidir
    por cuántos dólares valía el número (≥ 3 → ÷100). Se validó contra costos que
    también estaban guardados por cada 100 (la foto de IEB siembra el PPP, que
    viene por cada 100): precio y costo coincidían en estar mal;
  · el 2026-12-02, un cliente de Balanz con TX31, TZX28, TZXA7 (comprados bien,
    por 1 nominal) los vio al costo, con ganancia 0: precio × cantidad daba 100
    veces el costo y el guard anti-distorsión lo rechazaba. Ver
    test_bonos_en_pesos_cada_100.py.

Los números de abajo son el snapshot del feed del 2026-06-27 que pinnaba la regla
equivocada: el mismo TX26 a 702,9 es su capital ajustado por CER cada 100
nominales — uno solo valía 7,03.
"""
import unittest
from unittest.mock import patch

import main

# Snapshot de valores LIVE reales de data912 (2026-06-27), todos por cada 100 VN.
STUB = {
    # Soberanos / ON / BOPREAL
    "AL30": 96300.0, "AL30D": 64.23, "GD30": 98770.0, "GD30D": 65.09,
    "AE38": 126430.0, "AL35": 122800.0, "AO28": 146990.0,
    "YM39O": 171050.0, "BPOA7": 155860.0, "PNDCO": 64580.0,
    # CER
    "TX26": 702.9, "TX26D": 0.465, "TX28": 1665.0, "TX28D": 1.106,
    "TZX26": 394.65, "TZX27": 375.25, "TZX28": 337.85,
}


class BondUnitConventionTest(unittest.TestCase):
    def _resolve(self, sym):
        with patch.object(main, "_fetch_data912_bonds", return_value=STUB):
            return main._resolve_ar_bond_price(sym)

    def test_sovereign_ars_is_per100_divided(self):
        self.assertAlmostEqual(self._resolve("AL30.BA"), 963.0, places=2)
        self.assertAlmostEqual(self._resolve("AO28.BA"), 1469.9, places=2)

    def test_sovereign_usd_is_per100_divided(self):
        self.assertAlmostEqual(self._resolve("AL30"), 0.6423, places=4)
        self.assertAlmostEqual(self._resolve("GD30"), 0.6509, places=4)

    def test_cer_ars_is_per100_divided_too(self):
        # EL bug del 2026-12-02: estos se leían «por 1» y valían 100 veces más.
        self.assertAlmostEqual(self._resolve("TX26.BA"), 7.029, places=4)
        self.assertAlmostEqual(self._resolve("TX28.BA"), 16.65, places=4)
        self.assertAlmostEqual(self._resolve("TZX26.BA"), 3.9465, places=4)

    def test_cer_usd_is_per100_divided_too(self):
        self.assertAlmostEqual(self._resolve("TX26"), 0.00465, places=6)
        self.assertAlmostEqual(self._resolve("TX28"), 0.01106, places=6)

    def test_bond_price_per1_for_backfill_reference(self):
        # _bond_price_per1 (referencia del normalizador del backfill) per-1 correcto
        with patch.object(main, "_fetch_data912_bonds", return_value=STUB):
            self.assertAlmostEqual(main._bond_price_per1("TX26", "ARS"), 7.029, places=4)
            self.assertAlmostEqual(main._bond_price_per1("TX26", "USD"), 0.00465, places=6)
            self.assertAlmostEqual(main._bond_price_per1("AL30", "ARS"), 963.0, places=2)

    def test_non_bond_returns_none(self):
        self.assertIsNone(self._resolve("AAPL"))
        self.assertIsNone(self._resolve("MELI.BA"))

    def test_la_escala_no_depende_del_dolar(self):
        # La regla vieja dividía o no según el dólar del momento: con un dólar más
        # caro, un bono pasaba de «por 100» a «por 1» sin que nada cambiara en él
        # (hallazgo HAL-173 de la auditoría). Ahora la escala es la del papel.
        self.assertAlmostEqual(main._escala_bono(702.9), 7.029, places=9)
        self.assertAlmostEqual(main._escala_bono(96300.0), 963.0, places=9)
        self.assertIsNone(main._escala_bono(0))
        self.assertIsNone(main._escala_bono(None))


if __name__ == "__main__":
    unittest.main()
