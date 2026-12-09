// panelIndicadores — abrir y cerrar el panel «Indicadores» del gráfico técnico
// (BarraGrafico.jsx `LeyendaIndicadores`) en las pruebas montadas, como lo hace
// una persona: tocando el botón «Indicadores · 2 de 9». Desde el 08/12 el panel
// arranca CERRADO (son tarjetas, como el de Roxom, y abierto tapa más de medio
// gráfico): las tarjetas, con su `data-capa`, sólo existen con el panel abierto.
// Sólo lo importan pruebas.

import { clic } from './navegadorMinimo'

function buscar(nodo, ok) {
  const pila = [nodo]
  while (pila.length) {
    const n = pila.shift()
    if (ok(n)) return n
    pila.push(...(n.childNodes || []))
  }
  return null
}

/** El grupo «Indicadores» (el botón y, abierto, el panel). */
export const grupoIndicadores = (c) => buscar(c, n => n.getAttribute?.('role') === 'group' && n.getAttribute('aria-label') === 'Indicadores')

/** El botón «Indicadores · 3 de 10», que abre y cierra el panel. Desde el 09/12
 *  va en un renglón junto con la fila de precios de la vela (LecturaTecnica
 *  `FilaDeLaVela`): ya no es hijo directo del grupo. Es el único que abre y
 *  cierra algo (`aria-expanded`); las tarjetas del panel se prenden (`aria-pressed`). */
export function botonIndicadores(c) {
  const g = grupoIndicadores(c)
  return g ? buscar(g, n => n.nodeName === 'BUTTON' && n.getAttribute?.('aria-expanded') != null) : null
}

export const panelAbierto = (c) => botonIndicadores(c)?.getAttribute('aria-expanded') === 'true'

/** Lo abre si está cerrado (si no hay gráfico, no hace nada). */
export async function abrirIndicadores(c) {
  const b = botonIndicadores(c)
  if (b && b.getAttribute('aria-expanded') !== 'true') await clic(c, b)
}

/** Lo cierra si está abierto. */
export async function cerrarIndicadores(c) {
  const b = botonIndicadores(c)
  if (b && b.getAttribute('aria-expanded') === 'true') await clic(c, b)
}
