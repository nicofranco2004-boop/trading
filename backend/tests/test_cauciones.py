"""importing/cauciones.py — las patas de una caución se reducen a su interés.

Cada caso es una forma REAL medida en la copia de producción del 2026-12-02
(montos y números de boleto sacados de ahí). Lo que se exige siempre:
  1. la caja por moneda queda igual al centavo que sumando las patas sueltas;
  2. el interés llega como INTERÉS (ganancia), nunca como depósito;
  3. lo que no se puede aparear con certeza queda como vino, con una nota.
"""
import unittest

from importing.cauciones import fila_neta_de_caucion, netear, pata_de_caucion
from importing.schema import RawRow

ENTRA = {"DEPOSITO", "INTERES", "DIVIDENDO"}
SALE = {"RETIRO", "FEE", "IMPUESTO"}


def _f(i, fecha, tipo, monto, notas, moneda="ARS", broker="Balanz"):
    return RawRow(row_index=i, data={"fecha": fecha, "tipo": tipo, "broker": broker,
                                     "moneda": moneda, "monto": str(monto), "notas": notas})


def _caja(rows):
    out = {}
    for r in rows:
        d = r.data
        m = float(d["monto"])
        s = m if d["tipo"] in ENTRA else (-m if d["tipo"] in SALE else 0.0)
        out[d["moneda"]] = round(out.get(d["moneda"], 0.0) + s, 4)
    return {k: v for k, v in out.items() if v}


class CaucionesTest(unittest.TestCase):
    def _netea(self, rows):
        out = netear(rows)
        self.assertEqual(_caja(out), _caja(rows), "la caja por moneda cambió")
        return out

    def test_reconoce_las_patas(self):
        self.assertEqual(pata_de_caucion("Boleto / 8895532 / APCOLCON / 0 / $"),
                         {"nro": "8895532", "fam": "col", "lado": "con", "mon": "ARS"})
        self.assertEqual(pata_de_caucion("Boleto / 12807982 / APCOLFUT / 3 / usd")["mon"], "USD")
        self.assertEqual(pata_de_caucion("Boleto / 1 / APTOMCONC / 1 / usd")["fam"], "tom")
        self.assertEqual(pata_de_caucion("Boleto / 1 / APCOLFUT / 1 / U$S")["mon"], "USD")
        # Lo que NO es una pata de caución.
        self.assertIsNone(pata_de_caucion("Boleto / 111 / COMPRA / 0 / GD46 / $"))
        self.assertIsNone(pata_de_caucion("Resultado neto APCOLCON_APCOLFUT"))
        self.assertIsNone(pata_de_caucion("Interés de caución colocadora (boletos 1, 2)"))

    def test_colocadora_en_pesos_es_un_interes(self):
        # El caso del reporte (uid 1390).
        out = self._netea([
            _f(1, "2026-08-11", "RETIRO", "25000000.0", "Boleto / 8895532 / APCOLCON / 0 / $"),
            _f(2, "2026-08-11", "DEPOSITO", "25013851.98", "Boleto / 8895533 / APCOLFUT / 1 / $"),
        ])
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0].data["tipo"], "INTERES")
        self.assertAlmostEqual(float(out[0].data["monto"]), 13851.98, places=2)
        self.assertEqual(out[0].row_index, 1)

    def test_export_viejo_la_futura_con_numero_anterior_y_lejano(self):
        # Exports 2022–2023: la pata futura lleva un número MENOR y no contiguo.
        out = self._netea([
            _f(1, "2022-12-12", "DEPOSITO", "20369.81", "Boleto / 2198701 / APCOLFUT / 1 / $"),
            _f(2, "2022-12-12", "RETIRO", "20335.75", "Boleto / 2199400 / APCOLCON / 0 / $"),
        ])
        self.assertEqual([r.data["tipo"] for r in out], ["INTERES"])
        self.assertAlmostEqual(float(out[0].data["monto"]), 34.06, places=2)

    def test_una_colocacion_que_vuelve_en_dos_pagos(self):
        out = self._netea([
            _f(1, "2025-08-14", "RETIRO", "5940120.35", "Boleto / 1 / APCOLCON / 0 / $"),
            _f(2, "2025-08-14", "DEPOSITO", "3022532.88", "Boleto / 2 / APCOLFUT / 30 / $"),
            _f(3, "2025-08-14", "DEPOSITO", "2979464.27", "Boleto / 3 / APCOLFUT / 30 / $"),
        ])
        self.assertEqual([r.data["tipo"] for r in out], ["INTERES"])
        self.assertAlmostEqual(float(out[0].data["monto"]), 61876.80, places=2)

    def test_dos_cauciones_el_mismo_dia_pesos_y_dolares_intercaladas(self):
        # 2025-12-30 real: contado ARS, contado USD, futuro ARS, y el futuro USD
        # con sus gastos en una fila aparte EN PESOS (mismo boleto, moneda "usd").
        out = self._netea([
            _f(1, "2025-12-30", "RETIRO", "2950000.0", "Boleto / 12807979 / APCOLCON / 0 / $"),
            _f(2, "2025-12-30", "RETIRO", "6000.0", "Boleto / 12807980 / APCOLCON / 0 / usd", "USD"),
            _f(3, "2025-12-30", "DEPOSITO", "2969891.05", "Boleto / 12807981 / APCOLFUT / 3 / $"),
            _f(4, "2025-12-30", "RETIRO", "171.17", "Boleto / 12807982 / APCOLFUT / 3 / usd"),
            _f(5, "2025-12-30", "DEPOSITO", "6003.2", "Boleto / 12807982 / APCOLFUT / 3 / usd", "USD"),
        ])
        por = {(r.data["tipo"], r.data["moneda"]): float(r.data["monto"]) for r in out}
        self.assertEqual(len(out), 3, [r.data for r in out])
        self.assertAlmostEqual(por[("INTERES", "ARS")], 19891.05, places=2)
        self.assertAlmostEqual(por[("INTERES", "USD")], 3.20, places=2)
        self.assertAlmostEqual(por[("FEE", "ARS")], 171.17, places=2)

    def test_tomadora_es_un_costo(self):
        # APTOMCONC entra (te prestan), APTOMFUTC sale (devolvés más) + gastos en pesos.
        out = self._netea([
            _f(1, "2025-03-10", "DEPOSITO", "5000.0", "Boleto / 7 / APTOMCONC / 0 / usd", "USD"),
            _f(2, "2025-03-10", "RETIRO", "5001.5", "Boleto / 8 / APTOMFUTC / 1 / usd", "USD"),
            _f(3, "2025-03-10", "RETIRO", "120.0", "Boleto / 8 / APTOMFUTC / 1 / usd", "ARS"),
        ])
        por = {(r.data["tipo"], r.data["moneda"]): float(r.data["monto"]) for r in out}
        self.assertEqual(set(por), {("FEE", "USD"), ("FEE", "ARS")})
        self.assertAlmostEqual(por[("FEE", "USD")], 1.5, places=2)
        self.assertNotIn("DEPOSITO", [r.data["tipo"] for r in out])

    def test_inviu_lee_las_patas_como_comision_e_interes(self):
        # inviu: la que sale era COMISIÓN y la que vuelve INTERÉS → ganancia neta
        # bien, pero «comisiones» e «intereses» inflados en el capital entero.
        out = self._netea([
            _f(1, "15/3/2024", "FEE", "1000000", "Boleto / 55 / APCOLCON / 0 / $", broker="inviu"),
            _f(2, "15/3/2024", "INTERES", "1000950", "Boleto / 56 / APCOLFUT / 1 / $", broker="inviu"),
        ])
        self.assertEqual([(r.data["tipo"], float(r.data["monto"])) for r in out],
                         [("INTERES", 950.0)])

    def test_pata_suelta_queda_como_vino_con_nota(self):
        # Contado sin su futura (el export la cortó): no inventamos una pérdida.
        rows = [_f(1, "2026-11-30", "RETIRO", "1000000", "Boleto / 9 / APCOLCON / 0 / $")]
        out = self._netea(rows)
        self.assertEqual(out[0].data["tipo"], "RETIRO")
        self.assertIn("sin su otra pata", out[0].data["notas"])

    def test_dos_contado_y_una_futura_no_se_netea(self):
        # Neto ≈ −capital: no es un interés, falta una pata. Queda como vino.
        rows = [
            _f(1, "2026-11-30", "RETIRO", "1000000", "Boleto / 1 / APCOLCON / 0 / $"),
            _f(2, "2026-11-30", "RETIRO", "500000", "Boleto / 2 / APCOLCON / 0 / $"),
            _f(3, "2026-11-30", "DEPOSITO", "1000300", "Boleto / 3 / APCOLFUT / 1 / $"),
        ]
        out = self._netea(rows)
        self.assertEqual([r.data["tipo"] for r in out], ["RETIRO", "RETIRO", "DEPOSITO"])
        self.assertTrue(all("signo al revés" in r.data["notas"] for r in out))

    def test_una_futura_sin_su_contado_no_es_un_interes(self):
        # 1 contado + 2 futuras donde una no es de este grupo: el "neto" sería
        # casi el capital entero. Supera el tope → queda como vino.
        rows = [
            _f(1, "2026-11-30", "RETIRO", "1000000", "Boleto / 1 / APCOLCON / 0 / $"),
            _f(2, "2026-11-30", "DEPOSITO", "1000300", "Boleto / 2 / APCOLFUT / 1 / $"),
            _f(3, "2026-11-30", "DEPOSITO", "800000", "Boleto / 3 / APCOLFUT / 7 / $"),
        ]
        out = self._netea(rows)
        self.assertEqual([r.data["tipo"] for r in out], ["RETIRO", "DEPOSITO", "DEPOSITO"])

    def test_dias_distintos_no_se_mezclan(self):
        out = self._netea([
            _f(1, "2026-09-01", "RETIRO", "100", "Boleto / 1 / APCOLCON / 0 / $"),
            _f(2, "2026-09-01", "DEPOSITO", "101", "Boleto / 2 / APCOLFUT / 1 / $"),
            _f(3, "2026-09-02", "RETIRO", "101", "Boleto / 3 / APCOLCON / 0 / $"),
            _f(4, "2026-09-02", "DEPOSITO", "102.5", "Boleto / 4 / APCOLFUT / 1 / $"),
        ])
        self.assertEqual([(r.data["fecha"], float(r.data["monto"])) for r in out],
                         [("2026-09-01", 1.0), ("2026-09-02", 1.5)])

    def test_neto_cero_no_deja_fila(self):
        # inviu en dólares: 5 grupos reales con interés 0 en USD.
        out = self._netea([
            _f(1, "2024-05-02", "FEE", "300", "Boleto / 1 / APCOLCON / 0 / U$S", "USD", "inviu"),
            _f(2, "2024-05-02", "INTERES", "300", "Boleto / 2 / APCOLFUT / 1 / U$S", "USD", "inviu"),
        ])
        self.assertEqual(out, [])

    def test_lo_que_no_es_caucion_no_se_toca(self):
        rows = [
            _f(1, "2026-09-01", "DEPOSITO", "500", "Recibo de Cobro / 1"),
            _f(2, "2026-09-01", "FEE", "50", "Boleto / 112 / COMPRA / 0 / GD46 / $"),
        ]
        self.assertEqual([r.data for r in netear(rows)], [r.data for r in rows])

    def test_por_los_lectores_reales_de_balanz_e_inviu(self):
        # Que las notas que dejan los dos lectores sean las que este paso
        # reconoce: si un lector cambia su texto, esto se pone rojo.
        from importing.parsers.balanz_movimientos import BalanzMovimientosParser
        from importing.parsers.inviu import InviuParser
        balanz = BalanzMovimientosParser().parse(
            "Descripcion,Ticker,Tipo de Instrumento,Concertacion,Cantidad,Precio,"
            "Liquidacion,Moneda,Importe\n"
            "Boleto / 8895532 / APCOLCON / 0 / $,,,2026-08-11,0,-1,2026-08-11,Pesos,-25000000\n"
            "Boleto / 8895533 / APCOLFUT / 1 / $,,,2026-08-11,0,-1,2026-08-12,Pesos,25013851.98\n")
        inviu = InviuParser().parse(
            "Fecha de Concertación,Fecha de Liquidación,Descripción,Tipo de Operación,"
            "Ticker,Cantidad VN,Precio,Import Bruto,Importe Neto,Saldo\n"
            "PESOS - $,,,,,,,,,\n"
            "14/3/2024,14/3/2024,Boleto / 55 / APCOLCON / 0 / $,APCOLCON,-,-,0,-250000,-250000,0\n"
            "14/3/2024,15/3/2024,Boleto / 56 / APCOLFUT / 1 / $,APCOLFUT,-,-,0,250210.5,250210.5,250210.5\n")
        for nombre, res, interes in (("balanz", balanz, 13851.98), ("inviu", inviu, 210.5)):
            self.assertEqual(len(res.raw_rows), 2, f"{nombre}: {[r.data for r in res.raw_rows]}")
            out = self._netea(res.raw_rows)
            self.assertEqual([(r.data["tipo"], round(float(r.data["monto"]), 2)) for r in out],
                             [("INTERES", interes)], nombre)

    def test_dia_ya_importado_con_patas_no_se_netea(self):
        # El usuario ya tiene ese día con la forma vieja: las patas quedan como
        # vinieron (sin nota) para que el anti-duplicados las reconozca.
        rows = [
            _f(1, "2026-08-11", "RETIRO", "25000000.0", "Boleto / 8895532 / APCOLCON / 0 / $"),
            _f(2, "2026-08-11", "DEPOSITO", "25013851.98", "Boleto / 8895533 / APCOLFUT / 1 / $"),
            _f(3, "2026-09-14", "RETIRO", "100", "Boleto / 9 / APCOLCON / 0 / $"),
            _f(4, "2026-09-14", "DEPOSITO", "101", "Boleto / 10 / APCOLFUT / 1 / $"),
        ]
        out = self._netea_con(rows, {("2026-08-11", "col", "ARS")})
        self.assertEqual([r.data for r in out[:2]], [r.data for r in rows[:2]])
        self.assertEqual([(r.data["tipo"], r.data["monto"]) for r in out[2:]], [("INTERES", "1.0")])

    def _netea_con(self, rows, ya):
        out = netear(rows, ya_en_patas=ya)
        self.assertEqual(_caja(out), _caja(rows), "la caja por moneda cambió")
        return out

    def test_la_pata_anotada_se_sigue_reconociendo_y_la_nota_no_se_repite(self):
        # «Editar y rehacer» vuelve a pasar por netear las filas ya guardadas.
        una = netear([_f(1, "2026-11-30", "RETIRO", "1000000", "Boleto / 9 / APCOLCON / 0 / $")])
        notas = una[0].data["notas"]
        self.assertEqual(pata_de_caucion(notas)["lado"], "con")
        dos = netear(una)
        self.assertEqual(dos[0].data["notas"], notas)
        self.assertEqual(notas.count("sin su otra pata"), 1)

    def test_monto_negativo_en_una_entrada_resta_como_en_el_normalizer(self):
        # Un lector que mande la salida como DEPOSITO con monto negativo: el
        # normalizer la convierte en RETIRO, así que también resta acá.
        out = self._netea([
            _f(1, "2026-08-11", "DEPOSITO", "-25000000", "Boleto / 1 / APCOLCON / 0 / $"),
            _f(2, "2026-08-11", "DEPOSITO", "25013851.98", "Boleto / 2 / APCOLFUT / 1 / $"),
        ])
        self.assertEqual([(r.data["tipo"], round(float(r.data["monto"]), 2)) for r in out],
                         [("INTERES", 13851.98)])

    def test_reconoce_las_filas_que_emite(self):
        neta = netear([
            _f(1, "2026-08-11", "RETIRO", "25000000.0", "Boleto / 1 / APCOLCON / 0 / $"),
            _f(2, "2026-08-11", "DEPOSITO", "25013851.98", "Boleto / 2 / APCOLFUT / 1 / $"),
        ])[0].data["notas"]
        self.assertEqual(fila_neta_de_caucion(neta), "col")
        self.assertEqual(fila_neta_de_caucion("Costo de caución tomadora (boletos 7, 8)"), "tom")
        self.assertIsNone(fila_neta_de_caucion("Interés caución"))
        self.assertIsNone(pata_de_caucion(neta))

    def test_es_idempotente(self):
        rows = [
            _f(1, "2026-08-11", "RETIRO", "25000000.0", "Boleto / 8895532 / APCOLCON / 0 / $"),
            _f(2, "2026-08-11", "DEPOSITO", "25013851.98", "Boleto / 8895533 / APCOLFUT / 1 / $"),
        ]
        una = netear(rows)
        self.assertEqual([r.data for r in netear(una)], [r.data for r in una])


if __name__ == "__main__":
    unittest.main()
