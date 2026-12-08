// MiniIndicador — el dibujito de cada tarjeta del panel «Indicadores» del
// gráfico técnico (BarraGrafico.jsx `LeyendaIndicadores`), como las tarjetas de
// Roxom/TradingView: el indicador sobre los últimos meses del precio, para ver
// cómo queda antes de prenderlo.
// ════════════════════════════════════════════════════════════════════════════
// No calcula nada: dibuja los MISMOS puntos que el gráfico grande (la serie de
// /api/tecnico, con s200, s50, bb_arriba/bb_abajo, rsi, adx y v ya calculados
// por el servidor) y con los mismos colores (los de las líneas llegan por
// `colores`, desde el COLOR de LecturaTecnica.jsx; el resto son las mismas
// variables del tema que usan los paneles de RSI y de fuerza).
// Lo que no se puede dibujar en chiquito (balances, tus compras) muestra su
// ícono, más grande.
// Diseño propio (Nico, 08/12: «cambiale un poco el diseño así no es igual»): la
// línea del indicador con un relleno suave abajo (las bandas, relleno entre las
// dos) y un punto en el valor de HOY, el que dice la etiqueta de la tarjeta.
// El dibujo termina un poco antes del borde derecho para que el punto entre.
// Sin el grosor ni el punteado de las líneas del gráfico grande a propósito:
// las pruebas reconocen cada capa del gráfico por esos detalles.

import { useMemo } from 'react'
import { RSI_CASTIGADO, RSI_ESTIRADO, ADX_CLAVE } from '../../utils/tecnico'

const v = (t) => `rgb(var(--${t}))`
// Unos 4 meses de velas diarias: se ve hacia dónde venía, sin hacerse una mancha.
const ULTIMOS = 90
const W = 100
const H = 40
const AIRE = 3
// Lo que se deja a la derecha para que el punto de hoy no quede cortado.
const DERECHA = 4
const X = (i, n) => (i / (n - 1)) * (W - DERECHA)

function trazo(ps, valor, y) {
  let d = ''
  let lapiz = false
  ps.forEach((p, i) => {
    const val = valor(p)
    if (val == null || !Number.isFinite(val)) { lapiz = false; return }
    d += `${lapiz ? 'L' : 'M'}${X(i, ps.length).toFixed(2)},${y(val).toFixed(2)}`
    lapiz = true
  })
  return d
}

// El relleno de abajo de una línea (o entre dos, con `abajo`): sólo con los
// puntos que tienen valor, unidos aunque haya un hueco.
function relleno(ps, valor, y, abajo = null) {
  const arriba = []
  const debajo = []
  ps.forEach((p, i) => {
    const a = valor(p)
    const b = abajo ? abajo(p) : null
    if (a == null || !Number.isFinite(a) || (abajo && (b == null || !Number.isFinite(b)))) return
    const x = X(i, ps.length).toFixed(2)
    arriba.push(`${x},${y(a).toFixed(2)}`)
    debajo.push(`${x},${(abajo ? y(b) : H).toFixed(2)}`)
  })
  if (arriba.length < 2) return ''
  return `M${arriba.join('L')}L${debajo.reverse().join('L')}Z`
}

// El último valor de la serie, en % del dibujito (para el punto de hoy).
function hoy(ps, valor, y) {
  for (let i = ps.length - 1; i >= 0; i--) {
    const val = valor(ps[i])
    if (val != null && Number.isFinite(val)) return { x: (X(i, ps.length) / W) * 100, y: (y(val) / H) * 100 }
  }
  return null
}

// De valor a altura: el más alto arriba, con un poco de aire.
function escala(valores, lo = null, hi = null) {
  const vs = valores.filter(x => x != null && Number.isFinite(x))
  const a = lo ?? Math.min(...vs)
  const b = hi ?? Math.max(...vs)
  const rango = b - a || 1
  return (x) => AIRE + (1 - (x - a) / rango) * (H - 2 * AIRE)
}

const LINEA = { fill: 'none', vectorEffect: 'non-scaling-stroke', strokeLinejoin: 'round' }

/**
 * `id`: la capa (s200, s50, bb, vol, rsi, fuerza, prom; las demás, ícono).
 * `puntos`: la serie que dibuja el gráfico. `promedio`: tu precio promedio (prom).
 * `colores`: { s200, s50, bb, prom }. `icono`: el de la lista, para las que no
 * tienen dibujito.
 */
export default function MiniIndicador({ id, puntos = [], promedio = null, colores = {}, icono = null }) {
  const ps = useMemo(() => puntos.filter(p => p?.c != null).slice(-ULTIMOS), [puntos])
  const { dibujo, punto } = useMemo(() => {
    const nada = { dibujo: null, punto: null }
    if (ps.length < 2) return nada
    const precio = (y) => <path d={trazo(ps, p => p.c, y)} stroke={v('ink-3')} strokeWidth="1" {...LINEA} />
    const hoyDelPrecio = (y) => ({ ...hoy(ps, p => p.c, y), color: v('ink-1') })
    if (id === 's200' || id === 's50') {
      const y = escala(ps.flatMap(p => [p.c, p[id]]))
      if (!ps.some(p => p[id] != null)) return nada
      return {
        dibujo: (
          <>
            <path d={relleno(ps, p => p[id], y)} fill={colores[id]} fillOpacity="0.12" stroke="none" />
            {precio(y)}
            <path d={trazo(ps, p => p[id], y)} stroke={colores[id]} strokeWidth="1.3" {...LINEA} />
          </>
        ),
        punto: { ...hoy(ps, p => p[id], y), color: colores[id] },
      }
    }
    if (id === 'bb') {
      if (!ps.some(p => p.bb_arriba != null)) return nada
      const y = escala(ps.flatMap(p => [p.c, p.bb_arriba, p.bb_abajo]))
      return {
        dibujo: (
          <>
            <path d={relleno(ps, p => p.bb_arriba, y, p => p.bb_abajo)} fill={colores.bb} fillOpacity="0.12" stroke="none" />
            <path d={trazo(ps, p => p.bb_arriba, y)} stroke={colores.bb} strokeWidth="1.1" {...LINEA} />
            <path d={trazo(ps, p => p.bb_abajo, y)} stroke={colores.bb} strokeWidth="1.1" {...LINEA} />
            {precio(y)}
          </>
        ),
        punto: hoyDelPrecio(y),
      }
    }
    if (id === 'prom') {
      if (!(promedio > 0)) return nada
      const y = escala([...ps.map(p => p.c), promedio])
      return {
        dibujo: <>{precio(y)}<line x1="0" x2={W} y1={y(promedio)} y2={y(promedio)} stroke={colores.prom} strokeWidth="1.1" strokeDasharray="3 2" vectorEffect="non-scaling-stroke" /></>,
        punto: hoyDelPrecio(y),
      }
    }
    if (id === 'vol') {
      const max = Math.max(...ps.map(p => p.v || 0))
      if (!(max > 0)) return nada
      const ancho = W / ps.length
      // Sin punto: la última barra ya es «hoy».
      return {
        dibujo: ps.map((p, i) => {
          const alto = ((p.v || 0) / max) * (H - AIRE)
          const sube = p.o == null || p.c >= p.o
          return <rect key={i} x={i * ancho} y={H - alto} width={Math.max(ancho * 0.7, 0.3)} height={alto}
            fill={v(sube ? 'rendi-pos-fill' : 'rendi-neg-fill')} fillOpacity="0.55" />
        }),
        punto: null,
      }
    }
    if (id === 'rsi') {
      if (!ps.some(p => p.rsi != null)) return nada
      const y = escala([], 0, 100)
      return {
        dibujo: (
          <>
            <rect x="0" y="0" width={W} height={y(RSI_ESTIRADO)} fill={v('rendi-pos-fill')} fillOpacity="0.1" />
            <rect x="0" y={y(RSI_CASTIGADO)} width={W} height={H - y(RSI_CASTIGADO)} fill={v('rendi-neg-fill')} fillOpacity="0.1" />
            <path d={trazo(ps, p => p.rsi, y)} stroke={v('ink-1')} strokeWidth="1.1" {...LINEA} />
          </>
        ),
        punto: { ...hoy(ps, p => p.rsi, y), color: v('ink-0') },
      }
    }
    if (id === 'fuerza') {
      if (!ps.some(p => p.adx != null)) return nada
      const y = escala([], 0, Math.max(40, ...ps.map(p => p.adx ?? 0)))
      return {
        dibujo: (
          <>
            <path d={relleno(ps, p => p.adx, y)} fill={v('ink-1')} fillOpacity="0.08" stroke="none" />
            <line x1="0" x2={W} y1={y(ADX_CLAVE)} y2={y(ADX_CLAVE)} stroke={v('rendi-accent')} strokeWidth="1" strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />
            <path d={trazo(ps, p => p.adx, y)} stroke={v('ink-1')} strokeWidth="1.1" {...LINEA} />
          </>
        ),
        punto: { ...hoy(ps, p => p.adx, y), color: v('ink-0') },
      }
    }
    return nada
  }, [ps, id, promedio, colores])

  if (!dibujo) {
    return <span data-mini={id} aria-hidden="true" className="flex h-full w-full items-center justify-center scale-125 opacity-80">{icono}</span>
  }
  return (
    <span className="relative block h-full w-full">
      <svg data-mini={id} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-full w-full" aria-hidden="true">
        {dibujo}
      </svg>
      {/* El punto va afuera del SVG: estirado sin proporción (`preserveAspectRatio`),
          un círculo adentro saldría ovalado. */}
      {punto?.x != null && (
        <span data-hoy={id} aria-hidden="true" className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-bg-0"
          style={{ left: `${punto.x.toFixed(1)}%`, top: `${punto.y.toFixed(1)}%`, backgroundColor: punto.color }} />
      )}
    </span>
  )
}
