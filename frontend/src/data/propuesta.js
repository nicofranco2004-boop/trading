// propuesta — qué es Rendi, en palabras, para quien todavía no lo conoce.
// ════════════════════════════════════════════════════════════════════════════
// Las frases que le dicen a un visitante qué es Rendi y por qué puede confiar.
// Viven acá y no en cada página porque las usan dos lugares que tienen que
// decir lo mismo: la portada (`pages/Landing.jsx`) y la pestaña «Registrarse»
// del login (`components/PanelDelRegistro.jsx`), que es adonde manda el botón
// «Registrarte» de los anuncios de Meta. Los números no se escriben acá: los
// días de la prueba salen de `planCatalog.js` (ver `data/prueba.js`) y el
// precio de Plus de `data/pricing.js`. La única cifra escrita a mano es la de
// REGISTRADOS, que está medida y fechada en su comentario.
//
// Reglas de estos textos: castellano rioplatense, nada de «comprá/vendé», nada
// de prometer ganancias y ninguna cifra que no salga del producto o de la base.

import { fmtArs, PLUS_PRICE_ARS_MONTHLY } from './pricing'

/** Lo que tranquiliza a quien todavía no se registró. La portada las pone
 *  debajo de sus botones; el registro, debajo del formulario. */
export const GARANTIAS = ['Sin tarjeta', 'Sólo lectura', 'No pedimos las claves de tu broker']

/** Cuántos se registraron, para quien llega frío y no conoce a nadie que use
 *  Rendi. Medido en la base el 11/12/2026: 1.262 cuentas propias (sin contar
 *  los clientes que cargan los asesores). Es el mismo «+1.200 registrados» de
 *  los anuncios; si se cambia, se cambia en los dos lados. Lo dicen el
 *  registro (pages/Login.jsx) y el bloque del fundador de la portada: hasta el
 *  16/12/2026 la portada ponía la cuenta en vivo de /api/stats/public («1.261
 *  inversores») al lado de este «+1.200», y las dos cifras no coincidían. */
export const REGISTRADOS = '+1.200 inversores ya se registraron'

/** Lo que cuesta después de la prueba, en la misma pantalla del registro: quien
 *  viene de un anuncio con precio («$8.900 por mes») tiene que volver a verlo. */
export const DESPUES_DE_LA_PRUEBA = `Después de la prueba, Plus cuesta $${fmtArs(PLUS_PRICE_ARS_MONTHLY)} por mes.`

// Cada versión del registro tiene `titulo` y `bajada` del panel, e `imagen`:
// una pantalla real de la app, de la cuenta de ejemplo (por eso el pie lo
// dice). El anuncio mostraba la app; si la página es sólo texto, quien tocó
// «Registrarte» no vuelve a ver lo que le gustó. Las imágenes están en
// `public/registro/` (cortes de las capturas de los anuncios de diciembre 2026,
// `design/outputs/anuncios-meta-2026-12/fuente/cap/`); `ancho` y `alto` son los
// del archivo, para que la página no salte mientras carga. `encuadre` es la
// clase de Tailwind que elige qué lado se ve cuando el celular la recorta: el
// del número que importa (escrita entera para que Tailwind la encuentre).

/** El de siempre: dice lo mismo que los anuncios de diciembre 2026 («Toda tu
 *  cartera, en dólares MEP»). */
export const REGISTRO_TITULO = 'Toda tu cartera, en dólares MEP.'
export const REGISTRO_BAJADA =
  'Juntá Cocos, IOL, Balanz y Binance en un solo número, con el análisis técnico sobre tus compras y Mervall-E AI.'
export const REGISTRO_DE_SIEMPRE = {
  titulo: REGISTRO_TITULO,
  bajada: REGISTRO_BAJADA,
  imagen: {
    src: '/registro/cartera-en-dolares.webp', ancho: 1200, alto: 271, encuadre: 'object-left',
    alt: 'La cartera en Rendi: el valor total en dólares, la ganancia total y el equivalente en pesos al dólar MEP.',
    pie: 'Tu cartera en dólares MEP · cuenta de ejemplo',
  },
}

/** El registro para quien viene del anuncio del S&P 500 (C4, «¿Le ganás al
 *  S&P 500?»). El anuncio hace una pregunta y la página tiene que contestarla
 *  con las mismas palabras: si llega a «Toda tu cartera, en dólares MEP», la
 *  persona no ve lo que le prometieron y se va. Lo que dice lo hace la app hoy:
 *  la cartera contra el S&P 500 (components/YearReturnLine.jsx, BenchmarksLine.jsx). */
export const REGISTRO_SP500 = {
  titulo: '¿Le ganás al S&P 500?',
  bajada: 'Fijate con tu cartera real: juntá Cocos, IOL, Balanz y Binance en dólares MEP y comparala contra el S&P 500.',
  imagen: {
    src: '/registro/cartera-vs-sp500.webp', ancho: 1200, alto: 311, encuadre: 'object-right',
    alt: 'Gráfico de un año: la cartera en verde contra el S&P 500 en celeste, en dólares.',
    pie: 'Tu cartera (verde) contra el S&P 500 (celeste) · cuenta de ejemplo',
  },
}

/** El registro para quien viene del carrusel de TradingView (C2, «¿Te parece
 *  caro TradingView?»): el anuncio compara precios y muestra el gráfico con la
 *  compra marcada, así que la página repite las dos cosas. A TradingView se lo
 *  nombra sólo con palabras (nada de su logo ni su pantalla), igual que en el
 *  anuncio. Lo que dice lo hace la app hoy: el gráfico con indicadores y las
 *  compras (components/asset/LecturaTecnica.jsx) y las alertas (components/alerts/). */
export const REGISTRO_TRADINGVIEW = {
  titulo: '¿Te parece caro TradingView?',
  bajada: `Por $${fmtArs(PLUS_PRICE_ARS_MONTHLY)} por mes: el gráfico con indicadores, tus compras sobre las velas, alertas y toda tu cartera en dólares MEP.`,
  imagen: {
    src: '/registro/compra-sobre-velas.webp', ancho: 1200, alto: 365, encuadre: 'object-center',
    alt: 'Gráfico de velas con una compra marcada, su objetivo, su stop y una alerta sobre una línea dibujada.',
    pie: 'Tu compra, tu objetivo y tu stop sobre las velas · cuenta de ejemplo',
  },
}

/** El registro para quien viene del video v3 (C5, «Tenía plata en Cocos, IOL y
 *  Binance y nunca sabía si le estaba ganando al dólar»). El título lo eligió
 *  Nico el 14/12/2026; la bajada y la pantalla son las de siempre, que ya
 *  contestan eso: toda la cartera junta, en dólares MEP. */
export const REGISTRO_DOLAR = {
  titulo: '¿Tu plata le está ganando al dólar?',
  bajada: REGISTRO_BAJADA,
  imagen: REGISTRO_DE_SIEMPRE.imagen,
}

// Qué anuncio trajo a la persona, por su nombre (utm_content, ya en minúsculas
// por utils/origen.js): empieza con c4 / c2 o nombra el tema.
const ANUNCIO_SP500 = /^c4[_-]|sp-?500|s-p-500/
const ANUNCIO_TRADINGVIEW = /^c2[_-]|tradingview/
const ANUNCIO_DOLAR = /^c5[_-]/

/** La versión que contesta el anuncio que trajo a la persona (el nombre que da
 *  utils/origen.js, anuncioDeLaVisita): la del S&P 500, la de TradingView o la
 *  del dólar. null si no vino de un anuncio o si es uno sin pregunta propia.
 *  La usan el registro (textoDelRegistro) y el título de la portada
 *  (pages/Landing.jsx), que sin anuncio queda como está: es también el HTML ya
 *  escrito que lee Google. */
export function versionDelAnuncio(anuncio) {
  if (!anuncio) return null
  if (ANUNCIO_SP500.test(anuncio)) return REGISTRO_SP500
  if (ANUNCIO_TRADINGVIEW.test(anuncio)) return REGISTRO_TRADINGVIEW
  if (ANUNCIO_DOLAR.test(anuncio)) return REGISTRO_DOLAR
  return null
}

/** La versión del registro según el anuncio que trajo a la persona (null si no
 *  vino de un anuncio): la del anuncio (versionDelAnuncio) o la de siempre. */
export function textoDelRegistro(anuncio) {
  return versionDelAnuncio(anuncio) || REGISTRO_DE_SIEMPRE
}

/** Las cuatro ventajas del panel del registro, sólo en la compu (en el celular
 *  ese lugar lo ocupa la pantalla de la app): `titulo` y `detalle`. `icono` es
 *  el nombre del ícono de lucide que le pone el panel. Cada una es algo que la
 *  app hace hoy:
 *    · el MEP del día de cada operación (la cuenta de la cartera);
 *    · las compras sobre el gráfico (components/asset/LecturaTecnica.jsx);
 *    · los avisos por precio y por una línea dibujada (components/alerts/);
 *    · la salud de cartera y Mervall-E AI. */
export const REGISTRO_VENTAJAS = [
  {
    icono: 'dolar',
    titulo: 'Tu ganancia real, en dólares MEP',
    detalle: 'Cada operación en pesos, al dólar MEP del día en que la hiciste.',
  },
  {
    icono: 'velas',
    titulo: 'Tus compras, sobre las velas',
    detalle: 'El gráfico técnico con indicadores y, encima, lo que pagaste en cada compra.',
  },
  {
    icono: 'alerta',
    titulo: 'Alertas al mail y al celular',
    detalle: 'Cuando el precio llega a tu objetivo o toca la línea que dibujaste.',
  },
  {
    icono: 'ia',
    titulo: 'Mervall-E AI y la salud de tu cartera',
    detalle: 'Te marca el riesgo y te explica tu cartera con tus propios números.',
  },
]
