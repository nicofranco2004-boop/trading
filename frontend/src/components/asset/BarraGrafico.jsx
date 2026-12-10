// BarraGrafico — la barra de herramientas del gráfico técnico y la lista de
// indicadores, como en TradingView.
// ════════════════════════════════════════════════════════════════════════════
// Dos lugares, cada uno con lo suyo (Nico, 28/10: «quedó demasiado cargada la
// barra lateral… ponelo como aparece en TradingView»):
//   · BarraGrafico, al costado: las herramientas de ANÁLISIS. Desde el 08/12,
//     la MISMA barra que TradingView (Nico: «mismas herramientas y mismos
//     logos»; lienzo FHVyLjTbctHgYQSLmfsJcq), con íconos propios
//     (IconosHerramientas.jsx): los cursores; los grupos de herramientas
//     (líneas, Fibonacci y Gann, patrones, pronóstico y medición, formas,
//     texto y notas, íconos), cada uno UN botón con su menú, con el ícono de
//     cada herramienta y su estrellita de favorita; medir y acercar una zona;
//     imán, seguir dibujando, bloquear, ocultar y borrar; la lista de tus
//     dibujos y tus favoritas (BarraFavoritas, la barrita flotante).
//   · LeyendaIndicadores, arriba a la izquierda del gráfico: los INDICADORES
//     (volumen, promedios, RSI, fuerza de la tendencia, balances, lo tuyo). Desde
//     el 08/12, un botón que abre un panel de tarjetas, como el de Roxom: cada
//     una con su nombre y su ojito, su dibujito y lo que marca hoy. Diseño propio,
//     no el de Roxom (Nico, 08/12).
// Línea o velas van arriba a la derecha, con los otros selectores de la ficha.
//
// De fábrica, una VISTA LIMPIA (Nico, 29/10, en lugar del «todo prendido» del
// 24/10): el precio, el promedio de 200 días y el volumen; el resto a un toque
// desde «Indicadores» y los menús de Fibonacci y Elliott. Lo que cada uno prende
// o apaga se guarda en el navegador (`rendi_grafico_capas`, como el tipo de
// gráfico en `rendi_grafico_tipo` y la escala en `rendi_grafico_escala`);
// «Volver a lo de fábrica» lo olvida, vuelve a la escala de siempre y deja
// los paneles de abajo (RSI, ADX, Squeeze) de su alto de siempre (ManijaDeAlto.jsx).
// El tipo de fábrica es VELAS (Nico, 02/11): el que nunca eligió ve velas; el
// que tocó «Línea» la sigue viendo, porque eso quedó guardado.
//
// Una sola barra para compu y celular (R6): en compu va parada, pegada a la
// izquierda del gráfico, con el ícono solo y el nombre al pasar el mouse; en el
// celular es la MISMA fila acostada arriba del gráfico, que se desliza de costado,
// con botones de 44 × 44 px y también sólo el ícono (Nico, 29/10: con el nombre
// al lado era un renglón más antes del gráfico). El nombre queda para el lector
// de pantalla y, en los que abren un menú, como título del menú.
// Los botones son PLANOS, como en TradingView (Nico, 09/12: la barra «da
// sensación a malo o a trucho»): el ícono solo, sin cajita ni borde; el fondo
// aparece al pasar el mouse, y el prendido va con el ícono y un fondo del azul
// de Rendi. Hasta el 09/12 cada botón era una cajita gris con borde: una
// columna de 17 cajitas que se veía de juguete.
// El menú de cada grupo se abre al lado del botón (o debajo, si al lado no
// entra) y por encima de todo: adentro de la fila que se desliza quedaría cortado.
//
// Algo sin datos para este activo (sin volumen, sin conteo de Elliott, sin
// compras tuyas) no se esconde: queda gris y, al tocarlo, dice por qué.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import useCerrarAlTocarAfuera from '../../hooks/useCerrarAlTocarAfuera'
import { Check, ChevronDown, Eye, EyeOff, Pencil, RotateCcw, Star, Trash2, X } from 'lucide-react'
import { borrar as borrarDelAlmacen, guardar as guardarEnAlmacen, leer as leerDelAlmacen } from '../../utils/almacen'
import { CATALOGO } from '../../utils/catalogoDelAlmacen'
import { FONDOS } from '../../utils/fondoDelGrafico'
import { CON_VISTA_PREVIA } from '../../utils/lecturaDeLaLista'
// Los colores de la lectura de hoy: los de la franja «La lectura de hoy», no otros.
import { TEXTO_TONO, ETIQUETA_TONO } from './LecturaDeHoy'

const CLAVE = 'rendi_grafico_capas'

/** Cómo viene el gráfico: la vista limpia (precio, promedio de 200 y volumen). */
export const CAPAS_DE_FABRICA = Object.freeze({
  vol: true, s200: true, s50: false, bb: false, fib: false, ell: false, rsi: false, fuerza: false,
  eventos: false, marcas: false, prom: false,
  // El cartel con los datos del día que sigue al mouse: APAGADO desde el 09/12
  // (Nico: «Sí, apagalo»). La fila de precios de arriba a la izquierda
  // (LecturaTecnica `FilaDeLaVela`, como TradingView) dice lo mismo sin tapar las
  // velas. Se prende en «Indicadores» → «Datos al pasar el mouse».
  globo: false,
})

/** La versión de lo guardado. 2 = desde el 09/12, cuando el cartel del mouse
 *  pasó a venir apagado: lo guardado antes trae casi siempre `globo: true`, que
 *  era lo de fábrica y no algo elegido (se guardaban todas las capas juntas al
 *  tocar cualquiera). Para el cartel vale sólo lo guardado desde la versión 2; si
 *  alguien lo vuelve a prender, eso sí queda. */
const VERSION_CAPAS = 2

/** Línea o velas para quien nunca eligió (y al «Volver a lo de fábrica»). El único lugar que lo decide. */
export const TIPO_DE_FABRICA = 'velas'
const NOMBRE_DEL_TIPO = { velas: 'velas', linea: 'línea' }

/** Todo prendido: lo que las pruebas del gráfico dejan guardado para ver todas las capas. */
export const CAPAS_TODAS = Object.freeze({ ...Object.fromEntries(Object.keys(CAPAS_DE_FABRICA).map(k => [k, true])), version: VERSION_CAPAS })

/**
 * Lo que la persona dejó prendido y apagado la última vez. Lo que no está
 * guardado (nunca lo tocó, o es una capa nueva) viene de fábrica. El navegador
 * puede tener el almacenamiento bloqueado (modo privado) o un valor roto: de
 * fábrica.
 */
export function capasGuardadas() {
  const capas = { ...CAPAS_DE_FABRICA }
  try {
    const g = JSON.parse(leerDelAlmacen(CATALOGO.graficoCapas) || 'null')
    if (g && typeof g === 'object') {
      for (const k of Object.keys(capas)) {
        if (typeof g[k] !== 'boolean') continue
        if (k === 'globo' && !(g.version >= VERSION_CAPAS)) continue   // ver VERSION_CAPAS
        capas[k] = g[k]
      }
    }
  } catch { /* sin almacenamiento o valor roto: de fábrica */ }
  return capas
}

export function guardarCapas(capas) {
  try { guardarEnAlmacen(CATALOGO.graficoCapas, JSON.stringify({ ...capas, version: VERSION_CAPAS })) } catch { /* sin almacenamiento */ }
}

export function olvidarCapas() {
  try { borrarDelAlmacen(CATALOGO.graficoCapas) } catch { /* sin almacenamiento */ }
}

export const sonDeFabrica = (capas) => Object.keys(CAPAS_DE_FABRICA).every(k => capas[k] === CAPAS_DE_FABRICA[k])

/**
 * `grupos`: listas de botones, separadas por una rayita. Cada botón:
 *   { id, nombre, icono, onClick,
 *     activo     — prendido (true) / apagado (false); undefined = no es un
 *                  interruptor (hace algo), se ve neutro,
 *     herramienta — se prende para usarla (medir, dibujar): apagada se ve como
 *                  un botón común,
 *     menu       — en vez de onClick, las opciones que abre (un grupo de
 *                  herramientas; Fibonacci y Elliott: automático o a mano):
 *                  [{ id, nombre, detalle, activo, interruptor, sinDatos,
 *                  onClick, icono, favorita, onFavorita, onBorrar }].
 *                  `icono`: el de la herramienta (en vez del tilde);
 *                  `favorita`/`onFavorita`: su estrellita; `onBorrar`: un
 *                  tachito al costado (la lista de tus dibujos),
 *     cuadricula — además del menú, grillas de botones chicos (los íconos):
 *                  [{ titulo, items: [{ id, glifo, nombre, emoji, activo, onClick }] }],
 *     estado     — el texto del globo,
 *     sinDatos   — por qué no se puede usar en este activo (deshabilitado) }
 * `onAviso(texto)`: al tocar algo sin datos, la explicación (en el celular no
 * hay globo al pasar el mouse); null al tocar cualquier otra cosa.
 */
export default function BarraGrafico({ grupos, onAviso, abierta = false }) {
  // La barra va parada al costado y toma el alto del gráfico SIN decidirlo (por
  // eso va `absolute` adentro de su columna): con los 17 botones es más alta que
  // el gráfico, y si lo decidiera, el gráfico estirado hasta el borde de la
  // ventana (LecturaTecnica `hastaAbajo`) se medía con la barra y quedaba en su
  // mínimo (medido 08/12). Si no entra, se desliza (como TradingView).
  // En el celular (Nico, 10/12/2026, «armá lo de TV»): escondida detrás del
  // lápiz que va al lado de «Indicadores» (`BotonLapiz`; `abierta`), y abierta
  // FLOTA sobre el borde izquierdo del gráfico, sin quitarle ancho: la columna
  // no ocupa lugar (`w-0`). Antes (09/12, «poné las herramientas al costado»)
  // era una columna fija de 44 px. Los botones miden 44 (lo que pide un dedo)
  // y en la compu 36; en la compu va siempre a la vista, como antes.
  return (
    <div className="relative w-0 shrink-0 sm:w-9">
      <div role="toolbar" aria-label="Herramientas del gráfico" data-tour="grafico-herramientas" data-abierta={abierta ? '' : undefined}
        className={`absolute left-0 top-10 z-30 max-h-[calc(100%_-_3rem)] w-12 flex-col gap-1 overflow-x-hidden overflow-y-auto scrollbar-none rounded-r-lg border border-l-0 border-line-2 bg-bg-raised/95 p-0.5 shadow-lg ${
          abierta ? 'flex' : 'hidden'} sm:inset-y-0 sm:z-auto sm:flex sm:max-h-none sm:w-9 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none`}>
        {grupos.filter(g => g.length).map((g, k) => (
          <div key={k} className={`flex flex-col gap-1 shrink-0 ${k > 0 ? 'border-t border-line/70 pt-1' : ''}`}>
            {g.map(b => (b.menu ? <BotonConMenu key={b.id} b={b} onAviso={onAviso} /> : <Boton key={b.id} b={b} onAviso={onAviso} />))}
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * El lápiz del celular: muestra o esconde las herramientas de dibujo (como
 * TradingView; Nico, 10/12/2026). Va al lado de «Indicadores», arriba a la
 * izquierda del gráfico. En la compu no está: ahí la barra va siempre a la
 * vista. `prendida`: hay una herramienta en uso (dibujando o midiendo); el
 * lápiz se pinta de azul aunque la barra esté escondida, para que se sepa
 * por qué el dedo dibuja en vez de mover el gráfico.
 */
export function BotonLapiz({ abierta, prendida = false, onClick }) {
  return (
    <button type="button" data-capa="herramientas" onClick={onClick} aria-expanded={abierta}
      aria-label={abierta ? 'Esconder las herramientas de dibujo' : 'Mostrar las herramientas de dibujo'}
      className={`pointer-events-auto sm:hidden shrink-0 inline-flex items-center justify-center w-9 min-h-8 rounded border transition-colors ${
        abierta || prendida ? 'border-rendi-accent/60 bg-rendi-accent/15 text-rendi-accent' : 'border-line/60 bg-bg-1/85 text-ink-1 hover:text-ink-0'}`}>
      <Pencil size={15} aria-hidden="true" />
    </button>
  )
}

function Boton({ b, onAviso, refBoton, abierto }) {
  // El globo con el nombre va FIJO en la pantalla, al lado del botón: adentro
  // de la barra que se desliza quedaría cortado. Al pasar el mouse o con el
  // foco del teclado (sólo compu).
  const [globo, setGlobo] = useState(null)
  const mostrarGlobo = (el) => {
    if (typeof window === 'undefined' || (window.innerWidth || 0) < 640 || !el?.getBoundingClientRect) return
    const r = el.getBoundingClientRect()
    setGlobo({ left: r.right + 8, top: r.top + r.height / 2 })
  }
  const interruptor = typeof b.activo === 'boolean'
  const estado = b.sinDatos || b.estado || ''
  // Planos (ver arriba): sin cajita; el prendido, con el ícono azul sobre un fondo azul suave.
  const clase = b.sinDatos
    ? 'text-ink-3 opacity-55 cursor-not-allowed'
    : b.activo ? 'bg-rendi-accent/15 text-rendi-accent hover:bg-rendi-accent/25'
      : 'text-ink-1 hover:text-ink-0 hover:bg-bg-2'
  return (
    <button type="button" data-capa={b.id} ref={refBoton}
      aria-pressed={interruptor && !b.sinDatos && !b.menu ? b.activo : undefined}
      aria-haspopup={b.menu ? 'menu' : undefined} aria-expanded={b.menu ? !!abierto : undefined}
      aria-disabled={b.sinDatos ? true : undefined}
      onClick={() => {
        setGlobo(null)
        if (b.sinDatos) { onAviso?.(`${b.nombre}: ${b.sinDatos}`); return }
        onAviso?.(null)
        b.onClick()
      }}
      onMouseEnter={(e) => mostrarGlobo(e.currentTarget)} onMouseLeave={() => setGlobo(null)}
      onFocus={(e) => { let teclado = false; try { teclado = e.currentTarget.matches(':focus-visible') } catch { /* navegador viejo */ } if (teclado) mostrarGlobo(e.currentTarget) }}
      onBlur={() => setGlobo(null)}
      className={`group relative shrink-0 inline-flex items-center justify-center h-11 w-11 sm:h-9 sm:w-9 rounded text-[12.5px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-rendi-accent ${clase}`}>
      {/* El ícono a 24 px, con trazo fino (IconosHerramientas.jsx), como TradingView. */}
      <span aria-hidden="true" className={`relative inline-flex items-center justify-center w-6 h-6 ${b.sinDatos ? 'opacity-45 grayscale' : ''}`}>
        {b.icono}
      </span>
      <span className="sr-only">{b.nombre}</span>
      {/* La marquita de «tiene opciones» en la esquina (como TradingView). */}
      {b.menu && <span aria-hidden="true" className="absolute right-0.5 bottom-0.5 w-0 h-0 border-l-4 border-l-transparent border-b-4 border-b-ink-3" />}
      {b.sinDatos && <span className="sr-only">{`: ${b.sinDatos}`}</span>}
      {/* El globo con el nombre, al pasar el mouse o con el foco (sólo compu). */}
      {!abierto && (
        <span aria-hidden="true" style={globo || undefined}
          className={`pointer-events-none fixed -translate-y-1/2 z-[70] ${globo ? 'block' : 'hidden'} w-max max-w-[16rem] rounded border border-line-2 bg-bg-raised px-2 py-1 text-left text-[11.5px] leading-snug shadow-sm`}>
          <span className="block font-semibold text-ink-0">{b.nombre}</span>
          {estado && <span className="block text-ink-2">{estado}</span>}
        </span>
      )}
    </button>
  )
}

// Un botón que abre sus opciones (Fibonacci y Elliott: automático o a mano).
function BotonConMenu({ b, onAviso }) {
  const [lugar, setLugar] = useState(null)       // null = cerrado; si no, dónde va el menú
  const boton = useRef(null)
  const menu = useRef(null)
  // Tocar afuera (ni el menú ni su botón) o Esc lo cierra: la pieza compartida.
  useCerrarAlTocarAfuera(!!lugar, [menu, boton], () => setLugar(null))
  useEffect(() => {
    if (!lugar) return
    // Va fijo en la pantalla: si se desliza la página o la fila de botones, se
    // cierra (si no, quedaría flotando lejos de su botón).
    const cerrar = () => setLugar(null)
    window.addEventListener('scroll', cerrar, true)
    window.addEventListener('resize', cerrar)
    return () => { window.removeEventListener('scroll', cerrar, true); window.removeEventListener('resize', cerrar) }
  }, [lugar])
  // Abajo de todo (la lista de tus dibujos, las favoritas) el menú se saldría
  // de la pantalla: ya dibujado, se mide y se sube lo que haga falta.
  useLayoutEffect(() => {
    if (!lugar || !menu.current || typeof window === 'undefined') return
    const alto = menu.current.getBoundingClientRect?.().height || 0
    const tope = Math.max(8, (window.innerHeight || 0) - alto - 8)
    if (alto > 0 && lugar.top > tope) setLugar(l => (l ? { ...l, top: tope } : l))
  }, [lugar])
  const abrir = () => {
    if (lugar) { setLugar(null); return }
    const r = boton.current?.getBoundingClientRect?.() || { left: 0, right: 0, top: 0, bottom: 0 }
    const ancho = ANCHO_MENU
    const vw = typeof window !== 'undefined' ? window.innerWidth || 1024 : 1024
    // Al lado del botón (la barra va parada, también en el celular), sin
    // salirse de la pantalla: en un celular angosto se corre un poco sobre la
    // barra en vez de taparle el botón de abajo.
    setLugar({ left: Math.max(8, Math.min(r.right + 8, vw - ancho - 8)), top: r.top })
  }
  return (
    <>
      <Boton b={{ ...b, onClick: abrir }} onAviso={onAviso} refBoton={boton} abierto={!!lugar} />
      {lugar && (
        <div ref={menu} role="menu" aria-label={b.nombre}
          className="fixed z-[60] w-72 max-h-[80vh] overflow-y-auto rounded-lg border border-line-2 bg-bg-raised p-1 shadow-lg"
          style={{ left: lugar.left, top: lugar.top }}>
          <div className="px-2.5 pt-1.5 pb-1 text-[12px] font-semibold text-ink-0">{b.nombre}</div>
          {b.menu.map(o => (
            <div key={o.id} className="flex items-stretch gap-0.5">
              <button type="button" data-capa={o.id}
                role={o.interruptor ? 'menuitemcheckbox' : 'menuitem'}
                aria-checked={o.interruptor && !o.sinDatos ? !!o.activo : undefined}
                aria-current={!o.interruptor && o.activo ? 'true' : undefined}
                aria-disabled={o.sinDatos ? true : undefined}
                onClick={() => {
                  setLugar(null)
                  // Cada opción dice qué es por sí sola («Fibonacci automático»).
                  if (o.sinDatos) { onAviso?.(`${o.nombre}: ${o.sinDatos}`); return }
                  onAviso?.(null)
                  o.onClick()
                }}
                className={`min-w-0 flex-1 flex items-start gap-2 rounded px-2.5 py-2 min-h-11 sm:min-h-0 text-left hover:bg-bg-2 ${o.activo && !o.interruptor ? 'bg-rendi-accent/10' : ''} ${o.sinDatos ? 'opacity-55 cursor-not-allowed' : ''}`}>
                {o.icono && !o.interruptor ? (
                  <span aria-hidden="true" className={`mt-px inline-flex items-center justify-center w-5 h-5 shrink-0 ${o.activo ? 'text-rendi-accent' : 'text-ink-1'}`}>{o.icono}</span>
                ) : (
                  <span aria-hidden="true" className={`mt-0.5 inline-flex items-center justify-center w-4 h-4 shrink-0 rounded border text-[10px] font-bold ${o.activo && !o.sinDatos ? 'border-rendi-accent bg-rendi-accent text-bg-0' : 'border-line-2 text-transparent'}`}>✓</span>
                )}
                <span className="min-w-0">
                  <span className="block text-[12.5px] text-ink-0">{o.nombre}</span>
                  <span className="block text-[11.5px] text-ink-2 leading-snug">{o.sinDatos || o.detalle}</span>
                </span>
              </button>
              {/* La estrellita: la herramienta va a la barrita de tus favoritas. */}
              {o.onFavorita && (
                <button type="button" data-favorita={o.id} aria-pressed={!!o.favorita}
                  aria-label={o.favorita ? `Sacar ${o.nombre} de tus favoritas` : `Agregar ${o.nombre} a tus favoritas`}
                  title={o.favorita ? 'Sacar de tus favoritas' : 'Agregar a tus favoritas'}
                  onClick={() => o.onFavorita()}
                  className={`shrink-0 inline-flex items-center justify-center w-9 rounded hover:bg-bg-2 ${o.favorita ? 'text-data-amber' : 'text-ink-3 hover:text-ink-1'}`}>
                  <Star size={15} fill={o.favorita ? 'currentColor' : 'none'} aria-hidden="true" />
                </button>
              )}
              {o.onBorrar && (
                <button type="button" data-borrar={o.id} aria-label={`Borrar ${o.nombre}`} title="Borrar"
                  onClick={() => { setLugar(null); onAviso?.(null); o.onBorrar() }}
                  className="shrink-0 inline-flex items-center justify-center w-9 rounded text-ink-2 hover:text-rendi-neg hover:bg-bg-2">
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
          {/* Los íconos: una grilla por clase (emojis; flechas y formas). */}
          {(b.cuadricula || []).map(g => (
            <div key={g.titulo} className="px-1.5 pb-1.5">
              <div className="px-1 pt-1.5 pb-1 text-[11.5px] text-ink-2">{g.titulo}</div>
              <div role="group" aria-label={g.titulo} className="grid grid-cols-6 gap-1">
                {g.items.map(x => (
                  <button key={x.id} type="button" data-capa={x.id} role="menuitem" aria-label={x.nombre} title={x.nombre}
                    aria-current={x.activo ? 'true' : undefined} aria-disabled={x.sinDatos ? true : undefined}
                    onClick={() => {
                      setLugar(null)
                      if (x.sinDatos) { onAviso?.(`${b.nombre}: ${x.sinDatos}`); return }
                      onAviso?.(null)
                      x.onClick()
                    }}
                    className={`inline-flex items-center justify-center h-10 sm:h-9 rounded border text-[18px] leading-none ${x.activo ? 'border-rendi-accent bg-rendi-accent/15' : 'border-line bg-bg-2 hover:border-ink-3'} ${x.emoji ? '' : 'font-bold text-ink-0'}`}>
                    {x.glifo}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

// El ancho del menú de un grupo (el del lienzo: 300 px; w-72 son 288).
const ANCHO_MENU = 288

/**
 * La barrita flotante con tus herramientas favoritas (Nico, 08/12: las
 * «Favoritas» de TradingView): las que marcaste con la estrellita en los
 * menús, una al lado de la otra, sin abrir ningún menú. Va abajo en el medio
 * del gráfico (arriba están los indicadores). `items`: las opciones de los
 * menús, tal cual (su ícono, su nombre, prendida o no, qué hace).
 */
export function BarraFavoritas({ items, onAviso }) {
  if (!items?.length) return null
  return (
    <div role="toolbar" aria-label="Tus herramientas favoritas" data-favoritas=""
      className="flex items-center gap-0.5 rounded-lg border border-line-2 bg-bg-raised/95 p-0.5 shadow-md">
      {items.map(o => (
        <button key={o.id} type="button" data-capa={`fav-${o.id}`} aria-pressed={!!o.activo} title={o.nombre}
          aria-disabled={o.sinDatos ? true : undefined}
          onClick={() => {
            if (o.sinDatos) { onAviso?.(`${o.nombre}: ${o.sinDatos}`); return }
            onAviso?.(null)
            o.onClick()
          }}
          className={`inline-flex items-center justify-center h-10 w-10 sm:h-8 sm:w-8 rounded ${o.activo ? 'bg-rendi-accent/15 text-rendi-accent' : 'text-ink-1 hover:bg-bg-2 hover:text-ink-0'} ${o.sinDatos ? 'opacity-50 cursor-not-allowed' : ''}`}>
          <span aria-hidden="true" className="inline-flex items-center justify-center w-5 h-5">{o.icono}</span>
          <span className="sr-only">{o.nombre}</span>
        </button>
      ))}
    </div>
  )
}

// Ancho y alto del panel según el gráfico entero (ver `anchoDisponible`). El
// panel arranca 4 px adentro del borde y abajo del botón «Indicadores».
const ANCHO_PANEL = 512
const ARRIBA_DEL_PANEL = 44
export function medidaDelPanel(ancho, alto) {
  const m = {}
  if (ancho > 0) m.width = Math.max(200, Math.min(ANCHO_PANEL, Math.round(ancho) - 8))
  if (alto > 0) m.maxHeight = Math.max(160, Math.round(alto) - ARRIBA_DEL_PANEL)
  return m
}

/**
 * El panel «Indicadores», arriba a la izquierda del gráfico. Hasta el 08/12 era
 * una lista con un ojito por renglón, abierta de entrada en la compu; desde el
 * 08/12 (Nico: «armá la lista de indicadores en cuadrados como los que tiene el
 * gráfico que te pasé», el de Roxom) es un panel de TARJETAS, como el menú de
 * indicadores de Roxom y TradingView:
 *   · cada tarjeta: un dibujito del indicador sobre los últimos meses
 *     (`mini(item)`, MiniIndicador.jsx), el nombre, lo que marca hoy
 *     (`lecturas`, utils/lecturaDeLaLista.js: las palabras de las tarjetas de
 *     abajo del gráfico) en una etiqueta de su color. Mostrar u ocultar va con el
 *     ojito de la lista de antes, arriba a la derecha, y no con palabras: «+
 *     Mostrar» / «Ocultar» no entraban junto con la lectura y la cortaban
 *     («Alcis…», 08/12, visto en el navegador). Las palabras siguen en el
 *     globito del mouse y para el lector de pantalla. La tarjeta entera es el
 *     botón; la prendida va con el borde azul. Orden y estilo propios (nombre
 *     arriba, etiqueta abajo) para no copiar el de Roxom (Nico, 08/12).
 *   · CERRADO de entrada, y abrirlo no se guarda: abierto tapa más de medio
 *     gráfico (3 columnas en la compu, 2 en el celular). Se abre con el botón
 *     «Indicadores · 2 de 9» y se cierra con el mismo botón o con la ✕.
 *   · Al pie, los AJUSTES del gráfico (`ajuste: true`, hoy «Datos al pasar el
 *     mouse») como interruptor, y «Volver a lo de fábrica». La cuenta del botón
 *     es sólo de indicadores.
 *   · Vista previa: con el MOUSE encima de una tarjeta, el gráfico dibuja ese
 *     indicador aunque esté apagado (`onPrevia(id)`; al salir, `onPrevia(null)`),
 *     y la tarjeta lo dice arriba de su dibujito. Tocarla lo deja prendido y
 *     corta la vista previa. Con el dedo no hay «encima» (el toque también
 *     dispara el «entrar» del puntero y el indicador quedaría dibujado sin
 *     prender): sólo `pointerType === 'mouse'`, y con el teclado, sólo el foco
 *     que se ve (`:focus-visible`), que un toque no da.
 * `items`: { id, nombre, icono, activo, sinDatos, onClick, ajuste? }. `plegada`: hay una herramienta de dibujar o de medir prendida.
 * Abierto, el panel tapa el gráfico y ahí no se podía dibujar ni medir
 * (auditoría D, 29/10): mientras dure la herramienta se pliega solo y al
 * terminar vuelve como estaba; con el botón se puede abrir igual.
 * `dia`: «07/12», el cierre de la lectura, en el título del panel.
 * `antes`: lo que va antes del botón (el lápiz de las herramientas en el celular).
 * `fondo` / `onFondo`: el color de fondo del gráfico y cómo elegir otro
 *   (utils/fondoDelGrafico.js). Va al pie, con los ajustes: un circulito de
 *   cada color, pintado con el color de verdad (en claro o en oscuro, según el
 *   tema). Elegirlo cambia todos los gráficos y queda guardado.
 * `junto`: lo que va al lado del botón, en el mismo renglón (desde el 09/12, la
 * fila de precios de la vela, LecturaTecnica `FilaDeLaVela`, como TradingView).
 * No toma clicks: el gráfico de abajo los sigue recibiendo.
 * `anchoDisponible`: el ancho del gráfico entero, CON la columna de precios
 * (LecturaTecnica.jsx `lugarDePrecios`, que ya no es fijo); `altoDisponible`: el alto del área de
 * dibujo. El panel usa ese ancho (hasta 512 px) y no el de la caja de la lista,
 * que se frena antes de la columna de precios: en el celular eso lo dejaba en
 * 229 px de 375 y las tarjetas cortaban todo, hasta «Alcista» (08/12, visto en
 * el navegador). Y si no entra de alto, se desplaza adentro del gráfico en vez
 * de tapar la página.
 */
export function LeyendaIndicadores({ items, onAviso, deFabrica, onFabrica, plegada = false, lecturas = {}, dia = '', previa = null, onPrevia = null, mini = null, anchoDisponible = null, altoDisponible = null, junto = null, antes = null, fondo = null, onFondo = null }) {
  const [elegida, setElegida] = useState(false)
  const [abiertaIgual, setAbiertaIgual] = useState(false)
  useEffect(() => { setAbiertaIgual(false) }, [plegada])
  const abierta = plegada ? abiertaIgual : elegida
  // Si el panel se cierra (o se va) con el mouse encima de una tarjeta, el
  // «salir» de esa tarjeta no llega nunca: la vista previa se corta acá.
  useEffect(() => { if (!abierta) onPrevia?.(null) }, [abierta]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onPrevia?.(null), []) // eslint-disable-line react-hooks/exhaustive-deps
  const mirando = previa && items.find(i => i.id === previa && !i.activo && !i.sinDatos)
  // Sin datos para dibujarlo, tampoco lectura: «Entre las bandas» al lado de
  // «Faltan datos» en la misma tarjeta se contradecían.
  const lecturaDe = (i) => (i.sinDatos ? null : lecturas[i.id])
  const conLectura = items.some(lecturaDe)
  const setAbierta = (x) => { if (plegada) setAbiertaIgual(x); else setElegida(x) }
  // Abierto, tocar el gráfico (o cualquier cosa fuera del botón y del panel) o
  // Esc lo cierra, como los otros menús (Nico, 08/12). El toque sigue de largo:
  // el gráfico lo recibe igual.
  const grupo = useRef(null)
  useCerrarAlTocarAfuera(abierta, grupo, () => setAbierta(false))
  // Las tarjetas son los indicadores; los AJUSTES del gráfico (`ajuste: true`:
  // «Datos al pasar el mouse») van abajo, como un interruptor. No tienen lectura
  // ni dibujito ni vista previa, y como tarjeta sumaban una 4.ª fila sólo para
  // ellos: el panel no entraba en el alto del gráfico (486 px de 455, 08/12).
  const tarjetas = items.filter(i => !i.ajuste)
  const ajustes = items.filter(i => i.ajuste)
  const usables = tarjetas.filter(i => !i.sinDatos)
  const prendidos = usables.filter(i => i.activo).length
  return (
    // `w-max`: del ancho de lo que se ve, no del gráfico. Como bloque ocupaba
    // todo el ancho de arriba del gráfico (invisible) y se comía los clicks: no
    // se podía elegir el Fibonacci automático ni arrastrar una línea hacia
    // arriba (Nico, 29/10). Y por si la caja vuelve a crecer: los clicks los
    // toma sólo lo que se ve (el botón y el panel), nunca la caja que los envuelve.
    <div ref={grupo} className="w-max max-w-[calc(100%-8px)] text-[11.5px] pointer-events-none" role="group" aria-label="Indicadores">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        {/* `antes`: el lápiz de las herramientas, en el celular (BotonLapiz). */}
        {antes && <div className="flex shrink-0 items-start gap-1.5 -mr-1.5">{antes}</div>}
        <button type="button" onClick={() => setAbierta(!abierta)} aria-expanded={abierta}
          className="pointer-events-auto shrink-0 inline-flex items-center gap-1 min-h-8 sm:min-h-6 px-2 rounded border border-line/60 bg-bg-1/85 text-ink-1 hover:text-ink-0">
          Indicadores <span className="tabular text-ink-2">· {prendidos} de {usables.length}</span>
          <ChevronDown size={13} aria-hidden="true" className={`transition-transform ${abierta ? 'rotate-180' : ''}`} />
        </button>
        {junto && <div className="min-w-0 pt-1.5 sm:pt-0.5">{junto}</div>}
      </div>
      {abierta && (
        <div data-panel-indicadores="" style={medidaDelPanel(anchoDisponible, altoDisponible)}
          className="pointer-events-auto mt-1 w-[32rem] overflow-y-auto overscroll-contain rounded-lg border border-line-2 bg-bg-raised p-1.5 shadow-lg">
          <div className="flex items-start gap-2 pb-1.5 pl-0.5">
            {conLectura && dia
              ? <span data-lectura-dia="" className="flex-1 pt-0.5 text-[11px] text-ink-2">Lo que marca cada uno con el cierre del {dia}</span>
              : <span className="flex-1 pt-0.5 text-[11px] text-ink-2">Tocá uno para mostrarlo en el gráfico</span>}
            <button type="button" onClick={() => setAbierta(false)} aria-label="Cerrar los indicadores"
              className="inline-flex items-center justify-center w-8 h-8 sm:w-6 sm:h-6 -mt-0.5 rounded text-ink-2 hover:text-ink-0 hover:bg-bg-2">
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          <ul className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {tarjetas.map(i => {
              const ve = i.activo && !i.sinDatos
              const l = lecturaDe(i)
              const viendo = mirando?.id === i.id
              // Sólo lo que se dibuja en el gráfico tiene vista previa (no el globo).
              const conPrevia = !!onPrevia && !i.sinDatos && CON_VISTA_PREVIA.has(i.id)
              return (
                <li key={i.id} data-fila={i.id} className="min-w-0"
                  onPointerEnter={conPrevia ? (e) => { if (e.pointerType === 'mouse') onPrevia(i.id) } : undefined}
                  onPointerLeave={conPrevia ? (e) => { if (e.pointerType === 'mouse') onPrevia(null) } : undefined}>
                  <button type="button" data-capa={i.id}
                    aria-pressed={i.sinDatos ? undefined : !!i.activo} aria-disabled={i.sinDatos ? true : undefined}
                    title={i.sinDatos ? `${i.nombre}: ${i.sinDatos}` : `${i.activo ? 'Ocultar' : 'Mostrar'} ${i.nombre}`}
                    onFocus={conPrevia ? (e) => { if (e.currentTarget.matches?.(':focus-visible')) onPrevia(i.id) } : undefined}
                    onBlur={conPrevia ? () => onPrevia(null) : undefined}
                    onClick={() => {
                      if (i.sinDatos) { onAviso?.(`${i.nombre}: ${i.sinDatos}`); return }
                      onAviso?.(null)
                      // Prenderlo (o apagarlo) corta la vista previa: si no,
                      // apagarlo con el mouse encima no cambiaría nada en el gráfico.
                      onPrevia?.(null)
                      i.onClick()
                    }}
                    className={`flex h-full w-full flex-col gap-1 rounded-lg border p-1.5 text-left transition-colors ${
                      i.sinDatos ? 'border-line/50 opacity-55 cursor-not-allowed'
                        : viendo ? 'border-data-violet bg-bg-2'
                          : ve ? 'border-rendi-accent/60 bg-rendi-accent/5 hover:bg-bg-2'
                            : 'border-line/60 hover:border-line-2 hover:bg-bg-2'}`}>
                    {/* Arriba el nombre y el ojito (el de la lista de antes: se ve /
                        no se ve); en el medio el dibujito; abajo, lo que marca hoy en
                        una etiqueta del color de la lectura. Diseño propio a pedido
                        de Nico (08/12: «cambiale un poco el diseño así no es igual»
                        al de Roxom, que va dibujito, nombre y «+ Add» abajo). */}
                    <span className="flex min-w-0 items-center gap-1">
                      {/* El ícono al lado del nombre sólo si no hay dibujito: repetía lo
                          que el dibujito ya muestra (el color de la línea, los circulitos de
                          balances) y le comía lugar al nombre («Balances y dividend…»). Del
                          ancho del ícono (`min-w-4`): el de balances son dos circulitos. */}
                      {!mini && <span aria-hidden="true" className="inline-flex min-w-4 h-4 shrink-0 items-center justify-center">{i.icono}</span>}
                      <span className={`flex-1 truncate ${ve ? 'text-ink-0' : 'text-ink-1'}`}>{i.nombre}</span>
                      {!i.sinDatos && (
                        <span aria-hidden="true" data-accion={ve ? 'ocultar' : 'mostrar'}
                          className={`inline-flex w-4 h-4 shrink-0 items-center justify-center ${ve ? 'text-rendi-accent' : 'text-ink-3'}`}>
                          {ve ? <Eye size={13} /> : <EyeOff size={13} />}
                        </span>
                      )}
                    </span>
                    <span aria-hidden="true" className={`relative block h-11 overflow-hidden rounded bg-bg-0/60 ${i.sinDatos ? 'grayscale' : ''}`}>
                      {mini ? mini(i) : <span className="flex h-full items-center justify-center">{i.icono}</span>}
                      {viendo && (
                        <span data-vista-previa="" className="absolute left-1 top-1 rounded bg-bg-raised/90 px-1 text-[10px] leading-4 text-data-violet">
                          Vista previa
                        </span>
                      )}
                    </span>
                    {l ? (
                      <span data-lectura={i.id}
                        className={`inline-flex max-w-full min-w-0 items-center gap-1 self-start overflow-hidden whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] leading-tight ${ETIQUETA_TONO[l.tono] || ETIQUETA_TONO.neutro}`}>
                        <span className={`truncate font-medium ${TEXTO_TONO[l.tono] || TEXTO_TONO.neutro}`}>{l.veredicto}</span>
                        {/* El espacio no se ve (lo da el `gap`), pero sin él el lector
                            de pantalla y el copiar dicen «Alcista8,4% arriba». Si no
                            entra, se achica primero el número (`shrink-[4]`): la palabra
                            es lo que importa, y se cortaba entera («● ▏1,3% arriba»). */}
                        {l.dato && <>{' '}<span className="tabular truncate text-ink-2 shrink-[4]">{l.dato}</span></>}
                      </span>
                    ) : <span className="truncate px-0.5 py-0.5 text-[11px] leading-tight text-ink-3">{i.sinDatos ? 'Sin datos' : '\u00a0'}</span>}
                    <span className="sr-only">{i.sinDatos ? `${i.nombre}: ${i.sinDatos}` : `${i.activo ? 'Ocultar' : 'Mostrar'} ${i.nombre}`}</span>
                  </button>
                </li>
              )
            })}
          </ul>
          <div className="border-t border-line/60 mt-1.5 pt-1 flex flex-wrap items-center gap-x-2">
            {ajustes.map(i => (
              <button key={i.id} type="button" data-capa={i.id} aria-pressed={!!i.activo}
                title={`${i.activo ? 'Ocultar' : 'Mostrar'} ${i.nombre}`}
                onClick={() => { onAviso?.(null); onPrevia?.(null); i.onClick() }}
                className="inline-flex items-center gap-1.5 min-h-9 sm:min-h-7 px-1.5 rounded text-ink-1 hover:text-ink-0 hover:bg-bg-2">
                <span aria-hidden="true" className={`inline-flex w-3.5 h-3.5 items-center justify-center rounded-sm border ${i.activo ? 'border-rendi-accent bg-rendi-accent/15 text-rendi-accent' : 'border-line-2 text-transparent'}`}>
                  <Check size={10} strokeWidth={3} />
                </span>
                {i.nombre}
              </button>
            ))}
            {onFondo && (
              <div role="radiogroup" aria-label="Color de fondo del gráfico" data-fondos=""
                className="inline-flex items-center gap-1.5 min-h-9 sm:min-h-7 px-1.5 text-ink-1">
                <span aria-hidden="true">Fondo</span>
                {FONDOS.map(f => (
                  <button key={f.id} type="button" role="radio" aria-checked={fondo === f.id} data-fondo={f.id}
                    aria-label={f.nombre} title={f.nombre}
                    onClick={() => { onAviso?.(null); onFondo(f.id) }}
                    className={`${f.clase} bg-grafico-fondo inline-flex w-8 h-8 sm:w-5 sm:h-5 shrink-0 rounded-full border transition-shadow ${
                      fondo === f.id ? 'border-rendi-accent ring-2 ring-rendi-accent/40' : 'border-line-2 hover:border-ink-3'}`} />
                ))}
              </div>
            )}
            <button type="button" data-capa="fabrica" onClick={onFabrica} disabled={deFabrica}
              title={deFabrica ? `El gráfico ya está como al principio: la vista limpia, en ${NOMBRE_DEL_TIPO[TIPO_DE_FABRICA]}, en la escala de siempre y con los paneles de abajo de su alto de siempre` : `Vuelve a la vista limpia y pasa el gráfico a ${NOMBRE_DEL_TIPO[TIPO_DE_FABRICA]}, en la escala de siempre (no logarítmica) y con los paneles de abajo (RSI, ADX, Squeeze) de su alto de siempre`}
              className="ml-auto inline-flex items-center gap-1.5 min-h-9 sm:min-h-7 px-1.5 rounded text-ink-2 enabled:hover:text-ink-0 enabled:hover:bg-bg-2 disabled:opacity-50">
              <RotateCcw size={13} aria-hidden="true" />Volver a lo de fábrica
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
