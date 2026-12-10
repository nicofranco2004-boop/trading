// propuesta — qué es Rendi, en palabras, para quien todavía no lo conoce.
// ════════════════════════════════════════════════════════════════════════════
// Las frases que le dicen a un visitante qué es Rendi y por qué puede confiar.
// Viven acá y no en cada página porque las usan dos lugares que tienen que
// decir lo mismo: la portada (`pages/Landing.jsx`) y la pestaña «Registrarse»
// del login (`components/PanelDelRegistro.jsx`), que es adonde manda el botón
// «Registrarte» de los anuncios de Meta. Ninguna lleva un número escrito: los
// días de la prueba salen de `planCatalog.js` (ver `data/prueba.js`).
//
// Reglas de estos textos: castellano rioplatense, nada de «comprá/vendé», nada
// de prometer ganancias y ninguna cifra que no salga del producto.

/** Lo que tranquiliza a quien todavía no se registró. La portada las pone
 *  debajo de sus botones; el registro, debajo del formulario. */
export const GARANTIAS = ['Sin tarjeta', 'Sólo lectura', 'No pedimos las claves de tu broker']

/** El registro, en una frase: el título y la bajada del panel. Dice lo mismo
 *  que los anuncios de diciembre 2026 («Toda tu cartera, en dólares MEP»). */
export const REGISTRO_TITULO = 'Toda tu cartera, en dólares MEP.'
export const REGISTRO_BAJADA =
  'Juntá Cocos, IOL, Balanz y Binance en un solo número, con el análisis técnico sobre tus compras y Mervall-E AI.'

/** El registro para quien viene del anuncio del S&P 500 (C4, «¿Le ganás al
 *  S&P 500?»). El anuncio hace una pregunta y la página tiene que contestarla
 *  con las mismas palabras: si llega a «Toda tu cartera, en dólares MEP», la
 *  persona no ve lo que le prometieron y se va. Lo que dice lo hace la app hoy:
 *  la cartera contra el S&P 500 (components/YearReturnLine.jsx, BenchmarksLine.jsx). */
export const REGISTRO_SP500 = {
  titulo: '¿Le ganás al S&P 500?',
  bajada: 'Fijate con tu cartera real: juntá Cocos, IOL, Balanz y Binance en dólares MEP y comparala contra el S&P 500.',
}

// Qué anuncios hablan del S&P 500: el nombre del anuncio (utm_content, ya en
// minúsculas por utils/origen.js) empieza con c4 o lo nombra.
const ANUNCIO_SP500 = /^c4[_-]|sp-?500|s-p-500/

/** Título y bajada del registro según el anuncio que trajo a la persona
 *  (null si no vino de un anuncio): el del S&P 500 o el de siempre. */
export function textoDelRegistro(anuncio) {
  if (anuncio && ANUNCIO_SP500.test(anuncio)) return REGISTRO_SP500
  return { titulo: REGISTRO_TITULO, bajada: REGISTRO_BAJADA }
}

/** Las cuatro ventajas del panel del registro. `corto` es lo que entra en el
 *  celular (una etiqueta); en la compu se ven `titulo` y `detalle`. `icono` es
 *  el nombre del ícono de lucide que le pone el panel. Cada una es algo que la
 *  app hace hoy:
 *    · el MEP del día de cada operación (la cuenta de la cartera);
 *    · las compras sobre el gráfico (components/asset/LecturaTecnica.jsx);
 *    · los avisos por precio y por una línea dibujada (components/alerts/);
 *    · la salud de cartera y Mervall-E AI. */
export const REGISTRO_VENTAJAS = [
  {
    icono: 'dolar',
    corto: 'En dólares MEP',
    titulo: 'Tu ganancia real, en dólares MEP',
    detalle: 'Cada operación en pesos, al dólar MEP del día en que la hiciste.',
  },
  {
    icono: 'velas',
    corto: 'Tus compras en el gráfico',
    titulo: 'Tus compras, sobre las velas',
    detalle: 'El gráfico técnico con indicadores y, encima, lo que pagaste en cada compra.',
  },
  {
    icono: 'alerta',
    corto: 'Alertas al celular',
    titulo: 'Alertas al mail y al celular',
    detalle: 'Cuando el precio llega a tu objetivo o toca la línea que dibujaste.',
  },
  {
    icono: 'ia',
    corto: 'Mervall-E AI',
    titulo: 'Mervall-E AI y la salud de tu cartera',
    detalle: 'Te marca el riesgo y te explica tu cartera con tus propios números.',
  },
]
