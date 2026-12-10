// Mientras se arrastra una manija, nada de la página se puede seleccionar.
// ═══════════════════════════════════════════════════════════════════════════
// Nico, 10/12/2026, en Safari: «cuando uso la barra lateral para agrandar y
// achicar, hay veces que se me selecciona todo». La columna de precios ya
// llevaba `select-none`, pero eso sólo dice que SU texto no se selecciona: si
// el arrastre sale de la columna, Safari arranca una selección igual y pinta
// de azul la pantalla entera (Volver, el activo, los botones, el gráfico).
//
// Por eso no alcanza con marcar cada manija: mientras dura el arrastre se corta
// la selección en TODA la página (y se borra la que hubiera), y al soltar
// vuelve como estaba. La usan todas las manijas que se arrastran: la columna de
// precios, la fila de fechas y el gráfico con el mouse (LecturaTecnica), la
// rayita de alto de los paneles (ManijaDeAlto) y la ventana flotante de
// Mervall-E (useArrastrable).
//
// Los editables (un campo de texto) no se tocan: ahí arrastrar ES seleccionar.

const EVENTOS_DE_SOLTAR = ['pointerup', 'pointercancel', 'mouseup', 'blur']
// `{ capture: true }` y no `true` a secas: el navegador acepta las dos, pero
// Node (las pruebas) no saca una escucha que se puso con `true`.
const CAPTURA = { capture: true }

// Arrastres a la vez (un dedo en la columna mientras el mouse suelta otra
// manija): la página vuelve a dejar seleccionar cuando termina el ÚLTIMO. La
// cuenta va por página, y cada arrastre corta la selección aunque la cuenta
// diga que ya estaba cortada: si alguna vez se perdiera un «soltó», el
// próximo arrastre igual funciona (no queda trabado para siempre).
const enCurso = new WeakMap()

/** `true` si el toque cayó en algo donde arrastrar es seleccionar texto. */
export function esEditable(destino) {
  return !!destino?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')
}

/**
 * Corta la selección de la página hasta soltar. La devuelve sola: escucha el
 * «soltó» (`pointerup`, `mouseup`, o que la ventana pierda el foco) en la
 * página entera, que lo recibe antes que nadie y aunque se suelte lejos de la
 * manija. Así las manijas sólo tienen que llamarla al apretar. Devuelve igual
 * la función de soltar, para quien quiera soltar antes (se puede llamar más de
 * una vez).
 */
export function cortarSeleccion({ documento = globalThis.document, ventana = globalThis.window } = {}) {
  const estilo = documento?.documentElement?.style
  if (!estilo) return () => {}
  documento.getSelection?.()?.removeAllRanges?.()
  const estado = enCurso.get(documento) || { activos: 0, antes: null }
  enCurso.set(documento, estado)
  if (estado.activos === 0 || !estado.antes) {
    estado.antes = { user: estilo.userSelect || '', webkit: estilo.webkitUserSelect || '' }
  }
  estado.activos++
  estilo.userSelect = 'none'
  // Safari todavía mira la propiedad con prefijo.
  estilo.webkitUserSelect = 'none'
  const cancelar = (e) => e.preventDefault?.()
  documento.addEventListener?.('selectstart', cancelar, CAPTURA)
  let listo = false
  const soltar = () => {
    if (listo) return
    listo = true
    documento.removeEventListener?.('selectstart', cancelar, CAPTURA)
    for (const t of EVENTOS_DE_SOLTAR) ventana?.removeEventListener?.(t, soltar, CAPTURA)
    estado.activos = Math.max(0, estado.activos - 1)
    if (estado.activos === 0 && estado.antes) {
      estilo.userSelect = estado.antes.user
      estilo.webkitUserSelect = estado.antes.webkit
      estado.antes = null
    }
  }
  for (const t of EVENTOS_DE_SOLTAR) ventana?.addEventListener?.(t, soltar, CAPTURA)
  return soltar
}
