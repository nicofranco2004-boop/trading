// Las velas nítidas y el grosor de las líneas del gráfico: una sola regla para
// la pantalla (LecturaTecnica.jsx) y para la imagen de «Compartir»
// (utils/imagenGrafico.js → utils/shareCard.js).
//
// Por qué existe (Nico, 09/12: «da sensación a malo o a trucho el gráfico de
// Rendi en comparación al de TradingView»): el gráfico se dibuja en una hoja de
// 1000 × 260 que después se estira al tamaño de la pantalla. Cada vela caía
// entre dos píxeles y el navegador la difuminaba: mechas grises de dos píxeles
// a media tinta, cuerpos con un borde borroso y anchos que cambiaban de una
// vela a la otra (una de 2 píxeles, la siguiente de 3). TradingView pone cada
// vela en píxeles enteros: todas del mismo ancho, con bordes duros y la mecha
// justo en el medio. Esto hace lo mismo.
//
// Todo se calcula en píxeles del APARATO (`dpr`: cuántos píxeles de la pantalla
// hay en cada píxel de la página; 2 en una Mac o un celular, 1 en un monitor
// común) y se devuelve en píxeles de la página.

/** El grosor de cada línea en la pantalla, en píxeles. El promedio de 200 era
 *  de 2,5 y el de 50 de 1,6: se veían como un marcador al lado de las velas
 *  (Nico, 09/12: «la media móvil también me parece como rara el diseño»).
 *  TradingView los dibuja de 1 a 2 píxeles. */
export const GROSOR = Object.freeze({ precio: 1.7, s200: 1.5, s50: 1.25, bandas: 0.9 })

/** La imagen de «Compartir» mide más que la pantalla y se mira achicada en el
 *  celular: sus líneas van más gruesas en esta proporción (antes cada una tenía
 *  su número a mano: 3 el precio, 1,6 las bandas, 4 y 2,6 los promedios). */
export const GROSOR_EN_LA_IMAGEN = 1.75

/** Qué parte del lugar de cada día ocupa el cuerpo de la vela. Era el 65 %:
 *  palitos finitos con mucho aire entre uno y otro. TradingView los junta más. */
export const ANCHO_DE_VELA = 0.8

// El ancho del cuerpo y dónde empiezan el cuerpo y la mecha, en píxeles del aparato.
function columna(x, espacio, dpr, mecha) {
  const lugar = espacio * dpr
  // Siempre al menos un píxel de aire entre una vela y la siguiente.
  let cuerpo = Math.max(mecha, Math.min(Math.floor(lugar * ANCHO_DE_VELA), Math.floor(lugar) - 1))
  // Para que la mecha quede justo en el medio, el cuerpo y la mecha tienen que
  // ser los dos pares o los dos impares. Si achicarlo un píxel lo dejaría del
  // ancho de la mecha (una vela de 2 con mecha de 1, en un monitor común), queda
  // así: medio píxel corrida no se ve, y sin cuerpo no se vería si sube o baja.
  if ((cuerpo - mecha) % 2 !== 0 && cuerpo - 1 > mecha) cuerpo -= 1
  const izqCuerpo = Math.round(x * dpr - cuerpo / 2)
  return { cuerpo, izqCuerpo, izqMecha: izqCuerpo + Math.floor((cuerpo - mecha) / 2) }
}

const aparato = (dpr) => (dpr > 0 && Number.isFinite(dpr) ? dpr : 1)

/**
 * Una vela en píxeles enteros.
 * `v`: { x, h, l, o, c } — x es el centro de la vela; h, l, o, c la altura
 *      (de arriba hacia abajo) del máximo, el mínimo, la apertura y el cierre.
 * `espacio`: cuánto hay de una vela a la siguiente.
 * `dpr`: píxeles del aparato por píxel de la página (window.devicePixelRatio).
 * `mecha`: el grosor de la mecha en píxeles del aparato; de entrada, uno de la
 *      página (2 en una Mac). La imagen la pide más gruesa: se mira achicada.
 * Devuelve { mecha, cuerpo }, cada uno { x, y, ancho, alto } en píxeles de la página.
 */
export function velaEnPixeles({ x, h, l, o, c }, espacio, { dpr = 1, mecha = null } = {}) {
  const r = aparato(dpr)
  const m = Math.max(1, Math.round(mecha ?? Math.floor(r)))
  const { cuerpo, izqCuerpo, izqMecha } = columna(x, espacio, r, m)
  // El cuerpo nunca más finito que la mecha: una vela que abre y cierra igual
  // (un doji) es una raya de ese grosor, no desaparece.
  const arriba = Math.round(Math.min(o, c) * r)
  const abajo = Math.max(arriba + m, Math.round(Math.max(o, c) * r))
  const alto = Math.round(Math.min(h, l) * r)
  const bajo = Math.max(alto + 1, Math.round(Math.max(h, l) * r))
  return {
    mecha: { x: izqMecha / r, y: alto / r, ancho: m / r, alto: (bajo - alto) / r },
    cuerpo: { x: izqCuerpo / r, y: arriba / r, ancho: cuerpo / r, alto: (abajo - arriba) / r },
  }
}

/** Una barra del volumen: del ancho del cuerpo de su vela, de `arriba` a `abajo`. */
export function barraEnPixeles({ x, arriba, abajo }, espacio, { dpr = 1, mecha = null } = {}) {
  return velaEnPixeles({ x, h: arriba, l: abajo, o: arriba, c: abajo }, espacio, { dpr, mecha }).cuerpo
}
