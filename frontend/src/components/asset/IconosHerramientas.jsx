// IconosHerramientas — los dibujitos de los botones de la barra del gráfico
// técnico como la de TradingView (Nico, 08/12; lienzo FHVyLjTbctHgYQSLmfsJcq).
// ════════════════════════════════════════════════════════════════════════════
// Nico pidió «mismos logos» y, al probarla, «los logos son distintos a los de
// TradingView». Los de TradingView son suyos y no se copian, así que se sigue
// su ESTILO con dibujos propios:
//   · trazo fino (1,25 sobre 24) y de un solo color (`currentColor`, el del
//     texto del botón: sigue al tema y se pone violeta en el menú si está en uso);
//   · las herramientas que se tocan en el gráfico llevan sus puntas como
//     circulitos HUECOS (las «manijas»), y la línea termina en el borde del
//     circulito, no lo atraviesa;
//   · la cruz con el centro libre, el imán parado, el candado abierto mientras
//     los dibujos se pueden mover.
// Los objetos de todos los días (regla, tacho, lupa, ojo, candado, pincel,
// estrella…) son de lucide, la librería de íconos libre que ya usa la app,
// con el mismo trazo fino. El tamaño lo decide la caja que los contiene (la
// barra, 24 px; los menús, 20 px).
import {
  Brush, Circle, Eraser, Eye, EyeOff, Flag, Highlighter, Layers, Lock, LockOpen, MessageSquare,
  MousePointer2, MoveUpRight, Ruler, Smile, Star, StickyNote, Trash, Type, ZoomIn,
} from 'lucide-react'

export const GROSOR = 1.25
// El radio de los circulitos huecos de las puntas.
const R = 1.9
const red = (n) => Math.round(n * 100) / 100

// Un tramo [x1, y1, x2, y2] como camino SVG, cortado en el borde del
// circulito si alguna de sus puntas es una manija.
function tramo([x1, y1, x2, y2], manijas) {
  const largo = Math.hypot(x2 - x1, y2 - y1) || 1
  const ux = (x2 - x1) / largo
  const uy = (y2 - y1) / largo
  const esManija = (x, y) => manijas.some(([mx, my]) => Math.abs(mx - x) < 0.01 && Math.abs(my - y) < 0.01)
  const a = esManija(x1, y1) ? R : 0
  const b = esManija(x2, y2) ? R : 0
  return `M${red(x1 + ux * a)} ${red(y1 + uy * a)}L${red(x2 - ux * b)} ${red(y2 - uy * b)}`
}

/**
 * Un ícono propio, en una cuadrícula de 24 × 24:
 *   d  — trazos libres (camino SVG);
 *   s  — tramos [x1, y1, x2, y2] que se cortan en las manijas;
 *   sp — lo mismo, punteados;
 *   h  — manijas: circulitos huecos [x, y];
 *   p  — puntos rellenos [x, y, radio];
 *   f  — una zona sombreada (camino SVG, relleno suave).
 */
export function Icono({ d = '', s = [], sp = [], h = [], p = [], f = '' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={GROSOR}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="block w-full h-full">
      {f && <path d={f} fill="currentColor" fillOpacity="0.2" stroke="none" />}
      {d && <path d={d} />}
      {s.length > 0 && <path d={s.map(x => tramo(x, h)).join('')} />}
      {sp.length > 0 && <path d={sp.map(x => tramo(x, h)).join('')} strokeDasharray="1.5 2.2" />}
      {h.map(([x, y], k) => <circle key={`h${k}`} cx={x} cy={y} r={R} />)}
      {p.map(([x, y, r = 1], k) => <circle key={`p${k}`} cx={x} cy={y} r={r} fill="currentColor" stroke="none" />)}
    </svg>
  )
}

// La posición: la caja con la zona que gana sombreada (arriba si es de
// compra, abajo si es de venta) y la entrada con su manija.
const posicion = (venta) => ({
  d: 'M8 4h12v16H8z', s: [[4, 12, 20, 12]], h: [[4, 12]],
  f: venta ? 'M8 12h12v8H8z' : 'M8 4h12v8H8z',
})
const xabcd = {
  s: [[3, 18, 8, 5], [8, 5, 12, 14], [12, 14, 16, 7], [16, 7, 21, 19]],
  sp: [[3, 18, 12, 14], [12, 14, 21, 19]],
  h: [[3, 18], [8, 5], [12, 14], [16, 7], [21, 19]],
}
const fibonacci = {
  s: [[3, 5, 19, 5], [3, 9.5, 21, 9.5], [3, 14.5, 21, 14.5], [5, 19, 21, 19]],
  sp: [[5, 19, 19, 5]],
  h: [[19, 5], [5, 19]],
}
const tendencia = { s: [[5, 19, 19, 5]], h: [[5, 19], [19, 5]] }
const pincel = { lucide: Brush }

// Cada uno por el id de su herramienta (o de su grupo).
export const CAMINOS = {
  // ── Cursores ──
  cruz: { d: 'M12 3.5v6M12 14.5v6M3.5 12h6M14.5 12h6' },
  punto: { p: [[12, 12, 2.2]] },
  flecha_cursor: { lucide: MousePointer2 },
  goma: { lucide: Eraser },
  // ── Líneas ──
  lineas: tendencia,
  tendencia,
  horizontal: { s: [[3, 12, 12, 12], [12, 12, 21, 12]], h: [[12, 12]] },
  canal: { s: [[4, 13, 20, 5], [4, 20, 20, 12]], h: [[4, 13], [20, 5], [4, 20]] },
  rayo: { s: [[5, 19, 12, 12], [12, 12, 20.5, 3.5]], h: [[5, 19], [12, 12]] },
  extendida: { s: [[3, 21, 9, 15], [9, 15, 15, 9], [15, 9, 21, 3]], h: [[9, 15], [15, 9]] },
  vertical: { s: [[12, 3, 12, 12], [12, 12, 12, 21]], h: [[12, 12]] },
  regresion: { s: [[4, 15, 20, 9]], sp: [[4, 10.5, 20, 4.5], [4, 19.5, 20, 13.5]], h: [[4, 15], [20, 9]] },
  // ── Fibonacci y Gann ──
  fibonacci,
  extension: {
    s: [[4, 20, 8, 10], [8, 10, 11.5, 15], [14, 4, 21, 4], [14, 8.5, 21, 8.5], [14, 13, 21, 13]],
    h: [[4, 20], [8, 10], [11.5, 15]],
  },
  canal_fib: { s: [[4, 16.5, 20, 8.5], [4, 12, 20, 4]], sp: [[4, 21, 20, 13]], h: [[4, 16.5], [20, 8.5]] },
  gann: {
    s: [[4, 4, 20, 4], [20, 4, 20, 20], [20, 20, 4, 20], [4, 20, 4, 4], [4, 20, 20, 4]],
    sp: [[9.3, 4, 9.3, 20], [14.7, 4, 14.7, 20], [4, 9.3, 20, 9.3], [4, 14.7, 20, 14.7]],
    h: [[4, 20], [20, 4]],
  },
  // ── Patrones ──
  patrones: xabcd,
  xabcd,
  abcd: { s: [[4, 19, 9, 6], [9, 6, 14, 14], [14, 14, 20, 4]], h: [[4, 19], [9, 6], [14, 14], [20, 4]] },
  hch: { d: 'M2.5 18L6 11l2.5 4L12 5l3.5 10L18 11l3.5 7', sp: [[4.5, 15.5, 19.5, 15.5]] },
  triangulo: { d: 'M3 5L21 11.5M3 18L21 11.5', s: [[5, 7.5, 8, 15.5], [8, 15.5, 11.5, 9], [11.5, 9, 14, 13.5]] },
  impulso: {
    s: [[3, 20, 7, 12], [7, 12, 9.5, 15.5], [9.5, 15.5, 15, 4], [15, 4, 17.5, 9], [17.5, 9, 21, 5]],
    h: [[3, 20], [21, 5]],
  },
  correccion: { s: [[3, 4, 9, 15], [9, 15, 13, 10], [13, 10, 20, 20]], h: [[3, 4], [9, 15], [13, 10], [20, 20]] },
  // ── Pronóstico y medición ──
  posicion: posicion(false),
  posicion_venta: posicion(true),
  rango_fechas: { d: 'M4 4v16M20 4v16M5.5 12h13M8 9l-3 3 3 3M16 9l3 3-3 3' },
  rango_precios: { d: 'M4 4h16M4 20h16M12 5.5v13M9 8l3-3 3 3M9 16l3 3 3-3' },
  // ── Formas ──
  formas: pincel,
  pincel,
  resaltador: { lucide: Highlighter },
  flecha: { lucide: MoveUpRight },
  rectangulo: { s: [[4, 6, 20, 6], [20, 6, 20, 18], [20, 18, 4, 18], [4, 18, 4, 6]], h: [[4, 18], [20, 6]] },
  circulo: { lucide: Circle },
  // ── Texto ──
  textos: { lucide: Type },
  texto: { lucide: Type },
  nota: { lucide: StickyNote },
  etiqueta: { d: 'M3 12l4.5-5.5H21v11H7.5z', h: [[8.5, 12]] },
  globo: { lucide: MessageSquare },
  bandera: { lucide: Flag },
  // ── El resto de la barra ──
  iconos: { lucide: Smile },
  medir: { lucide: Ruler },
  zona: { lucide: ZoomIn },
  // El imán parado, con sus dos puntas arriba.
  iman: { d: 'M5 4v8a7 7 0 0 0 14 0V4h-4v8a3 3 0 0 1-6 0V4zM5 8h4M15 8h4' },
  // El lápiz con su candadito: la herramienta queda «trabada» elegida.
  seguir: { d: 'M3.5 17.5l.9-3.7 8.9-8.9 2.8 2.8-8.9 8.9zM11.6 6.6l2.8 2.8M15 15.5h6v5h-6zM16.3 15.5v-1.3a1.7 1.7 0 0 1 3.4 0v1.3' },
  // Abierto mientras se pueden mover; cerrado, bloqueados.
  desbloqueado: { lucide: LockOpen },
  bloquear: { lucide: Lock },
  ocultar: { lucide: Eye },
  ocultos: { lucide: EyeOff },
  borrar: { lucide: Trash },
  lista: { lucide: Layers },
  favoritas: { lucide: Star },
}

/** El ícono de una herramienta o un grupo por su id (null si no hay uno acá). */
export function IconoDe({ id }) {
  const c = CAMINOS[id]
  if (!c) return null
  if (c.lucide) {
    const L = c.lucide
    return <L strokeWidth={GROSOR} aria-hidden="true" className="block w-full h-full" />
  }
  return <Icono {...c} />
}
