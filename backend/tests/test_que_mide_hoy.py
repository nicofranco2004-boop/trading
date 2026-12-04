"""Los dos «hoy» de la app: el servidor los nombra con las palabras de la pantalla.

La app tiene DOS respuestas a «¿cuánto se movió hoy mi cartera?», y las dos están
bien: la card «Hoy» del Dashboard / «P&L Día» / «Δ último cierre» (en dólares
desde la foto de anoche, con el MEP adentro) y «Var. día» de la Cartera, el mapa
y el chat (papel por papel, cada activo contra su cierre anterior, sin el dólar).
Reclamo del 2026-12-03: el mail y la card decían −0,35 %, la Cartera −0,67 %, y
ninguna pantalla decía qué medía.

Decisión de Nico («Camino 1»): no se cambia ninguna cuenta; cada una dice qué
mide, siempre. Los textos de la pantalla viven en
frontend/src/utils/queMideHoy.js. Acá: que el chat (get_portfolio_today), el ✦
(`rendimiento_pantalla.NOTA_HOY`) y el renglón «papel por papel» del mail digan
lo mismo con esas palabras. Si alguien renombra la columna o el rótulo en la
pantalla y no acá (o al revés), esto se pone rojo.

Que el ✦ reciba la nota por el camino de producción (/api/ai/chat) lo prueba
test_ia_mismo_numero_que_la_pantalla.py::QueMideElHoyTest.

Corre con: cd backend && python3 -m pytest tests/test_que_mide_hoy.py
"""
import pathlib
import re
import unittest

import main
import resumen_cartera
from ai.builders import rendimiento_pantalla

_JS = (pathlib.Path(__file__).resolve().parents[2] / "frontend" / "src" / "utils"
       / "queMideHoy.js").read_text(encoding="utf-8")


def _constante(nombre: str) -> str:
    m = re.search(r"export const %s = '([^']+)'" % nombre, _JS)
    assert m, "queMideHoy.js ya no exporta %s como texto simple" % nombre
    return m.group(1)


VAR_DIA = _constante("VAR_DIA")
PAPEL_POR_PAPEL = _constante("PAPEL_POR_PAPEL")
EN_DOLARES_DESDE_ANOCHE = _constante("EN_DOLARES_DESDE_ANOCHE")


def _la_pregunta_del_dia() -> str:
    """La sección del prompt del chat que cuenta el día (get_portfolio_today)."""
    p = main._AI_CHAT_SYSTEM
    i = p.index("LA PREGUNTA DEL DÍA (get_portfolio_today)")
    return p[i:p.index("\n\n", i)]


class LasPalabrasDeLaPantallaTest(unittest.TestCase):
    def test_los_textos_de_la_pantalla(self):
        self.assertEqual(VAR_DIA, "Var. día")
        self.assertEqual(PAPEL_POR_PAPEL, "papel por papel")
        self.assertEqual(EN_DOLARES_DESDE_ANOCHE, "en dólares, desde anoche")

    def test_el_chat_nombra_su_numero_y_conoce_el_de_la_card(self):
        """El chat cuenta el día papel por papel. Tiene que decirlo, nombrar la
        columna donde el usuario lo ve, y saber que la card «Hoy» mide en dólares
        desde anoche — si no, ante «la app me dice otra cosa» inventa un error."""
        s = _la_pregunta_del_dia()
        self.assertIn(PAPEL_POR_PAPEL, s)
        self.assertIn("«%s»" % VAR_DIA, s)
        self.assertIn("«%s»" % EN_DOLARES_DESDE_ANOCHE, s)
        self.assertIn("card «Hoy»", s)
        self.assertIn("no digas que una está mal", s)

    def test_la_nota_del_boton_dice_lo_mismo(self):
        n = rendimiento_pantalla.NOTA_HOY
        self.assertIn("«%s»" % EN_DOLARES_DESDE_ANOCHE, n)
        self.assertIn("«%s»" % VAR_DIA, n)
        self.assertIn(PAPEL_POR_PAPEL, n)
        self.assertIn("MEP", n)

    def test_la_nota_no_promete_anoche_si_faltaron_fotos(self):
        """La card dice «Últimos N días · en dólares, desde el DD/MM» cuando
        faltaron fotos: la nota iba a todas las respuestas con «hoy» y le decía al
        modelo «contra la foto de anoche», sin mirar `dias`."""
        n = rendimiento_pantalla.NOTA_HOY
        self.assertNotIn("contra la foto de la cartera de anoche", n)
        self.assertIn("`dias` = 1", n)
        self.assertIn("no digas «anoche»", n)

    def test_el_mail_manda_a_la_columna_con_su_nombre(self):
        """El renglón «papel por papel» del resumen dice «Es lo que ves en «Var.
        día» de la Cartera»: en el celular la columna se llamaba «Hoy», y la frase
        mandaba a buscar algo que no existía ahí."""
        d1 = {"usd": -60.09, "pct": -0.35, "prev_date": "2026-12-02", "dias": 1}
        movs = {"papel": {"usd": -114.0, "pct": -0.67}}
        linea = resumen_cartera._linea_papel(d1, movs, "2026-12-03")
        self.assertIsNotNone(linea)
        self.assertIn("«%s»" % VAR_DIA, linea)
        self.assertTrue(linea.lower().startswith(PAPEL_POR_PAPEL))


if __name__ == "__main__":
    unittest.main()
