// El color de fondo del gráfico, a elección.
// ═══════════════════════════════════════════════════════════════════════════
// Nico, 10/12/2026, mirando TradingView: «opciones de color de fondo que no
// sea 100 % negro». Se elige en el panel «Indicadores», al pie («Fondo»), y
// vale para todos los gráficos de precio: la ficha, la sección «Gráfico» y la
// pantalla completa. Queda guardado en este navegador.
//
// Los colores NO están acá: cada opción es una clase de index.css
// (`.fondo-grafico-*`) con su valor en claro y en oscuro, en canales, como el
// resto del tema (R8 del contrato visual). Las clases van escritas enteras
// para que Tailwind y quien las busque las encuentren.
import { useSyncExternalStore } from 'react'
import { guardar as guardarEnAlmacen, leer as leerDelAlmacen } from './almacen'
import { CATALOGO } from './catalogoDelAlmacen'

export const FONDOS = [
  { id: 'rendi', nombre: 'Como Rendi', clase: 'fondo-grafico-rendi' },
  { id: 'azul', nombre: 'Azul noche (como TradingView)', clase: 'fondo-grafico-azul' },
  { id: 'grafito', nombre: 'Grafito', clase: 'fondo-grafico-grafito' },
  { id: 'violeta', nombre: 'Violeta', clase: 'fondo-grafico-violeta' },
]
export const FONDO_DE_FABRICA = 'rendi'

const escuchas = new Set()

// Si el navegador no dejó guardar lo elegido (modo privado, sin lugar), vale
// igual en esta pestaña hasta recargar. Sólo en ese caso: si se guardó, manda
// lo guardado (y si después alguien lo borra, vuelve el de fábrica).
let sinGuardar = null

/** El fondo elegido: el guardado; si no hay, el último elegido acá; si no, el de fábrica. */
export function fondoElegido() {
  let guardado = null
  try { guardado = leerDelAlmacen(CATALOGO.graficoFondo) } catch { /* sin almacenamiento */ }
  if (FONDOS.some(f => f.id === guardado)) return guardado
  return sinGuardar || FONDO_DE_FABRICA
}

/** La clase de index.css del fondo (`id` desconocido = el de fábrica). */
export function claseDelFondo(id) {
  return (FONDOS.find(f => f.id === id) || FONDOS[0]).clase
}

/**
 * Elige el fondo y avisa a todos los que lo muestran (la caja del gráfico y la
 * capa de la sección «Gráfico» lo leen por separado: los dos cambian juntos).
 */
export function elegirFondo(id) {
  if (!FONDOS.some(f => f.id === id)) return
  let guardado = null
  try { guardarEnAlmacen(CATALOGO.graficoFondo, id); guardado = leerDelAlmacen(CATALOGO.graficoFondo) } catch { /* sin almacenamiento */ }
  sinGuardar = guardado === id ? null : id
  for (const f of [...escuchas]) f()
}

function suscribir(f) {
  escuchas.add(f)
  return () => { escuchas.delete(f) }
}

/** El fondo elegido, y se vuelve a dibujar cuando se elige otro. */
export function useFondoDelGrafico() {
  return useSyncExternalStore(suscribir, fondoElegido, () => FONDO_DE_FABRICA)
}
