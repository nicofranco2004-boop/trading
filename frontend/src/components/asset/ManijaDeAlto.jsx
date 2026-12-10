// ManijaDeAlto — la rayita de arriba de cada panel de abajo del gráfico (el RSI,
// el ADX y el Squeeze) que se arrastra para agrandarlo o achicarlo.
// ═══════════════════════════════════════════════════════════════════════════
// Pedido de Nico (08/12): «el SQZ, el ADX, el RSI se tienen que poder achicar,
// cuánto ocupan del gráfico: en la parte superior tendría que aparecer esa
// liñita para achicar o agrandar», como los separadores de TradingView.
//
// CÓMO SE COMPORTA
//   · Arrastrar hacia ARRIBA agranda el panel y hacia abajo lo achica: la
//     rayita es su borde de arriba, como en TradingView.
//   · En pantalla completa el gráfico de precio se acomoda solo para que todo
//     siga entrando (LecturaTecnica: `Marco` mide lo que sobra), así que lo que
//     crece el panel se lo saca al gráfico. Fuera de pantalla completa la
//     página se alarga o se acorta.
//   · Doble click: vuelve al alto de siempre (como los precios y las fechas,
//     que con doble click vuelven a automático).
//   · Con el teclado: flecha arriba agranda y flecha abajo achica, de a 8 px.
//   · Entre 32 y 320 px: más chico no se lee la línea; más grande, en el
//     celular el gráfico de precio deja de entrar.
//   · Arranca a mover recién después de 3 px: un click suelto, o el primero de
//     un doble click, no deja guardado el alto de siempre como si fuera elegido
//     (eso apagaba «Volver a lo de fábrica» sin que nada cambiara).
//   · Se recuerda en el navegador (`rendi_grafico_altos`), como línea o velas y
//     la escala: es cómo le gusta ver el gráfico. «Volver a lo de fábrica» lo
//     olvida.
//
// Se guarda en píxeles, no en proporción: el almacenamiento es de cada
// navegador, así que lo que se eligió en la compu no viaja al celular.
//
// Eventos de PUNTERO, como el resto del gráfico: el mismo código para mouse,
// dedo y lápiz. `touch-none` para que arrastrar con el dedo no mueva la página.

import { useRef, useState } from 'react'
import { borrar as borrarDelAlmacen, guardar as guardarEnAlmacen, leer as leerDelAlmacen } from '../../utils/almacen'
import { CATALOGO } from '../../utils/catalogoDelAlmacen'
// Arrastrar la rayita no selecciona la página (Nico, 10/12, en Safari).
import { cortarSeleccion } from '../../utils/sinSeleccion'

export const ALTO_PANEL_MIN = 32
export const ALTO_PANEL_MAX = 320
const PASO_TECLA = 8
const UMBRAL_PX = 3
/** Los paneles que tienen manija, con el nombre que se guarda. */
export const PANELES = Object.freeze(['rsi', 'adx', 'squeeze'])

export const limitarAlto = (px) => Math.round(Math.min(ALTO_PANEL_MAX, Math.max(ALTO_PANEL_MIN, px)))

/**
 * Los altos elegidos la última vez ({ rsi: 140 }). Lo que no está (nunca lo
 * tocó) va con el de siempre. Almacenamiento bloqueado o valor roto: ninguno.
 */
export function altosGuardados() {
  const altos = {}
  try {
    const g = JSON.parse(leerDelAlmacen(CATALOGO.graficoAltos) || 'null')
    if (g && typeof g === 'object') {
      for (const k of PANELES) if (Number.isFinite(g[k])) altos[k] = limitarAlto(g[k])
    }
  } catch { /* sin almacenamiento o valor roto: los de siempre */ }
  return altos
}

export function guardarAltos(altos) {
  try {
    if (Object.keys(altos).length) guardarEnAlmacen(CATALOGO.graficoAltos, JSON.stringify(altos))
    else borrarDelAlmacen(CATALOGO.graficoAltos)
  } catch { /* sin almacenamiento */ }
}

export function olvidarAltos() {
  try { borrarDelAlmacen(CATALOGO.graficoAltos) } catch { /* sin almacenamiento */ }
}

/** El alto del panel: el elegido o, si no eligió, el de siempre (`deSiempre`, clases de Tailwind). */
export function altoDelPanel(elegido, deSiempre) {
  return elegido > 0 ? { className: '', style: { height: `${elegido}px` } } : { className: deSiempre, style: undefined }
}

/**
 * `panel`: 'rsi', 'adx' o 'squeeze' (queda en `data-manija`, para las pruebas).
 * `nombre`: el del panel, para el lector de pantalla. `area`: la referencia al
 * dibujo del panel (para medir de dónde se arranca). `alto`: el elegido, o
 * null si va el de siempre. `onAlto(px | null)`: null vuelve al de siempre.
 */
export default function ManijaDeAlto({ nombre, panel, area, alto = null, onAlto }) {
  const inicio = useRef(null)
  const [arrastrando, setArrastrando] = useState(false)
  const medido = () => area?.current?.getBoundingClientRect?.().height || 0
  const soltar = () => { inicio.current = null; setArrastrando(false) }
  return (
    <div role="separator" aria-orientation="horizontal" tabIndex={0} data-manija={panel}
      aria-label={`Alto del panel ${nombre}: arrastrá hacia arriba para agrandarlo o hacia abajo para achicarlo`}
      aria-valuemin={ALTO_PANEL_MIN} aria-valuemax={ALTO_PANEL_MAX} aria-valuenow={alto ?? undefined}
      title="Arrastrá hacia arriba para agrandar o hacia abajo para achicar. Doble click: vuelve al alto de siempre."
      className="group relative mt-0.5 h-5 sm:h-4 cursor-row-resize touch-none select-none outline-none"
      onPointerDown={e => {
        if (e.pointerType === 'mouse' && e.button !== 0) return
        e.currentTarget.setPointerCapture?.(e.pointerId)
        cortarSeleccion()
        inicio.current = { y: e.clientY, alto: alto ?? medido(), movio: false }
        setArrastrando(true)
      }}
      onPointerMove={e => {
        const i = inicio.current
        if (!i) return
        const dy = e.clientY - i.y
        if (!i.movio && Math.abs(dy) < UMBRAL_PX) return
        i.movio = true
        const nuevo = limitarAlto(i.alto - dy)
        if (nuevo !== alto) onAlto?.(nuevo)
      }}
      onPointerUp={soltar} onPointerCancel={soltar}
      onDoubleClick={() => onAlto?.(null)}
      onKeyDown={e => {
        const paso = e.key === 'ArrowUp' ? PASO_TECLA : e.key === 'ArrowDown' ? -PASO_TECLA : 0
        if (!paso) return
        e.preventDefault()
        onAlto?.(limitarAlto((alto ?? medido()) + paso))
      }}>
      {/* La rayita de lado a lado (el borde que ya separaba los paneles) y, en
          el medio, la manija que dice «esto se agarra». */}
      <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-1/2 h-px ${arrastrando ? 'bg-rendi-accent' : 'bg-line/40 group-hover:bg-line-2 group-focus-visible:bg-rendi-accent'}`} />
      <span aria-hidden="true" className={`pointer-events-none absolute left-1/2 top-1/2 h-1 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full ${arrastrando ? 'bg-rendi-accent' : 'bg-line-2 group-hover:bg-ink-3 group-focus-visible:bg-rendi-accent'}`} />
    </div>
  )
}
