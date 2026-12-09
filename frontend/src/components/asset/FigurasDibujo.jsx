// FigurasDibujo — cómo se ven en el gráfico las herramientas de la barra como
// la de TradingView (Nico, 08/12; utils/figuras.js): el rayo y la línea
// extendida, la vertical, el canal de regresión, el canal de Fibonacci, la caja
// de Gann, los patrones (hombro-cabeza-hombro, el triángulo de ruptura, ABCD y XABCD), los
// rangos de fechas y de precios, la flecha, el rectángulo, el círculo, el
// resaltador, el texto, la etiqueta de precio, el globo, la bandera y los íconos.
// ════════════════════════════════════════════════════════════════════════════
// Tres cosas por dibujo, todas en lugares de 0 a 100 de lo que se ve (como el
// resto de CapaDibujos.jsx, que es quien las usa):
//   · `trazosDeFigura`: los trazos. Sirven para dibujarlo Y para saber si se lo
//     tocó (los `oculto` no se ven: son el borde de un rango o el lugar de un
//     texto, para poder agarrarlo). La imagen para compartir usa los mismos
//     (utils/imagenGrafico.js).
//   · `rellenosDeFigura`: lo sombreado (un rectángulo, un círculo, la franja de
//     la regresión, un patrón).
//   · `marcasDeFigura`: lo que DICE encima (los textos, la etiqueta, la
//     bandera, el ícono, las letras de los patrones, los niveles y lo que mide
//     un rango), como datos; `RotulosFigura` lo dibuja en HTML (adentro del SVG
//     estirado las letras se deformarían) y la imagen para compartir, en su
//     canvas: la misma cuenta para las dos.
// La flecha, el círculo y las puntas de flecha se calculan en PÍXELES
// (`medidas`: el ancho y el alto del gráfico): en lugares de 0 a 100 el círculo
// sería un óvalo y la punta saldría torcida.
//
// Acá viven también `puntosDeLaRecta` y `tramos` (antes en CapaDibujos): los
// usan las líneas de antes y las nuevas, y el número de cada curva tiene que
// ser uno solo para todas (si no, `juntarCurvas` uniría dos curvas distintas).

import { Flag } from 'lucide-react'
import { aEje, deEje, escalaDe, precioEnLaRecta, precioMasAncho } from '../../utils/escalaPrecio'
import { CORTES_GANN, FIGURAS, NIVELES_CANAL_FIB, cuentasDeRangoDePrecios, formaDelTriangulo, proporcion, simboloDe } from '../../utils/figuras'
import { nivelPct } from '../../utils/fibonacci'
import { pctConSigno } from '../../utils/cuantoSeMueve'

// Cuántos tramos lleva una recta mirada en la otra escala (se ve curva): esa
// cantidad parejos en días y otra tanta parejos en la altura.
const TRAMOS_DE_CURVA = 24

/** Los puntos ([x, y] en lo que se ve, de 0 a 100) de la recta de a a b, recta
 *  en `escala`, entre los lugares k1 y k2, corrida `mas` en el eje de su escala
 *  (la paralela de un canal). Mirada en su misma escala es recta: dos puntos;
 *  en la otra, una curva. Con puntos parejos sólo en días, una línea que
 *  multiplica mucho su precio se apartaba varios píxeles de la de verdad donde
 *  se empina (auditoría 12/11): por eso también van puntos parejos en la
 *  altura, que se juntan justo ahí. */
export function puntosDeLaRecta(a, b, k1, k2, escala, vista, pctX, pctY, mas = 0) {
  // Las dos puntas en el mismo lugar (en semanales, dos días de la misma
  // semana): una raya de una a la otra, como siempre.
  if (a.k === b.k) return [a, b].map(p => [pctX(p.k), pctY(precioMasAncho(p.precio, mas, escala))])
  const precioEn = (k) => precioMasAncho(precioEnLaRecta(a, b, k, escala), mas, escala)
  if (escalaDe(escala) === escalaDe(vista)) return [k1, k2].map(k => [pctX(k), pctY(precioEn(k))])
  const ks = new Set()
  for (let j = 0; j <= TRAMOS_DE_CURVA; j++) ks.add(k1 + ((k2 - k1) * j) / TRAMOS_DE_CURVA)
  // A cada altura pareja (en el eje de lo que se ve), el lugar donde la recta
  // pasa por ahí: su precio en el eje de la recta, sin la paralela.
  const v1 = aEje(precioEn(k1), vista), v2 = aEje(precioEn(k2), vista)
  const ua = aEje(a.precio, escala), ub = aEje(b.precio, escala)
  if (Number.isFinite(v1) && Number.isFinite(v2) && v1 !== v2 && ub !== ua) {
    for (let j = 1; j < TRAMOS_DE_CURVA; j++) {
      const precio = deEje(v1 + ((v2 - v1) * j) / TRAMOS_DE_CURVA, vista)
      const k = a.k + ((aEje(precio, escala) - mas - ua) / (ub - ua)) * (b.k - a.k)
      if (Number.isFinite(k) && k > Math.min(k1, k2) && k < Math.max(k1, k2)) ks.add(k)
    }
  }
  return [...ks].sort((x, y) => (k2 >= k1 ? x - y : y - x)).map(k => [pctX(k), pctY(precioEn(k))])
}

// Una lista de puntos como trazos seguidos, cada uno con `datos` (id, tipo…).
// Los de una curva (más de dos puntos) llevan `curva`: el mismo número para
// todos los de esa curva, así se pueden juntar para dibujarla de un trazo
// (`juntarCurvas`). Para tocarla, siguen sueltos.
let curvas = 0
export function tramos(puntos, datos) {
  const out = []
  const curva = puntos.length > 2 ? ++curvas : null
  for (let j = 1; j < puntos.length; j++) {
    out.push({ ...datos, x1: puntos[j - 1][0], y1: puntos[j - 1][1], x2: puntos[j][0], y2: puntos[j][1], ...(curva ? { curva } : {}) })
  }
  return out
}

// Sin medidas (las pruebas, una pantalla que todavía no se midió): un gráfico
// de compu cualquiera. Sólo cambia cuán redondo se ve el círculo.
const MEDIDAS = { ancho: 800, alto: 400 }
const medidasDe = (m) => (m?.ancho > 0 && m?.alto > 0 ? m : MEDIDAS)

// Las dos alitas de una punta de flecha en (x2, y2), viniendo de (x1, y1): en
// píxeles (si no, salen torcidas), de `largo` px.
export function alitas(x1, y1, x2, y2, medidas, largo = 10) {
  const { ancho, alto } = medidasDe(medidas)
  const W = ancho / 100, H = alto / 100
  const dx = (x2 - x1) * W, dy = (y2 - y1) * H
  const L = Math.hypot(dx, dy)
  if (!L) return []
  const ux = -dx / L, uy = -dy / L
  return [Math.PI / 7, -Math.PI / 7].map(g => {
    const rx = ux * Math.cos(g) - uy * Math.sin(g), ry = ux * Math.sin(g) + uy * Math.cos(g)
    return [x2, y2, x2 + (rx * largo) / W, y2 + (ry * largo) / H]
  })
}

/** Los puntos de un círculo (en píxeles) con centro en a y que pasa por b. */
export function puntosDelCirculo(xa, ya, xb, yb, medidas, n = 48) {
  const { ancho, alto } = medidasDe(medidas)
  const W = ancho / 100, H = alto / 100
  const r = Math.hypot((xb - xa) * W, (yb - ya) * H)
  return Array.from({ length: n + 1 }, (_, j) => {
    const t = (2 * Math.PI * j) / n
    return [xa + (r * Math.cos(t)) / W, ya + (r * Math.sin(t)) / H]
  })
}

// Dónde se puede agarrar un texto: unos trazos invisibles sobre el lugar que
// ocupa (`lineas` renglones de `anchoPx`, centrados en la altura del punto).
const RENGLON_PX = 16
function lugarDeTexto(x, y, anchoPx, lineas, medidas, datos) {
  const { ancho, alto } = medidasDe(medidas)
  const out = []
  for (let j = 0; j < lineas; j++) {
    const yj = y + ((j - (lineas - 1) / 2) * RENGLON_PX) / (alto / 100)
    out.push({ ...datos, x1: x, y1: yj, x2: x + anchoPx / (ancho / 100), y2: yj, oculto: true })
  }
  return out
}
// Cuánto ocupa un texto (aproximado: 7 px por letra, hasta el ancho del globo).
export const ANCHO_TEXTO_PX = 240
function medidaDeTexto(texto) {
  const largo = Array.from(String(texto || '')).length
  const ancho = Math.min(ANCHO_TEXTO_PX, Math.max(24, largo * 7 + 8))
  const renglones = String(texto || '').split('\n').reduce((n, r) => n + Math.max(1, Math.ceil((Array.from(r).length * 7) / ANCHO_TEXTO_PX)), 0)
  return { ancho, renglones: Math.min(renglones, 12) }
}

// El punto de un patrón (o de un dibujo cualquiera) en lo que se ve.
const xy = (p, pctX, pctY) => [pctX(p.k), pctY(p.precio)]

/**
 * Los trazos de una de las herramientas de utils/figuras.js, en lo que se ve.
 * `vista`: la escala del gráfico (el rayo y la extendida son rectos en la suya,
 * como la tendencia); `medidas`: { ancho, alto } en píxeles.
 */
export function trazosDeFigura(d, pctX, pctY, vista, medidas) {
  const datos = { id: d.id, tipo: d.tipo }
  const seg = (x1, y1, x2, y2, extra = {}) => ({ ...datos, x1, y1, x2, y2, ...extra })
  const out = []
  const [xa, ya] = d.a ? xy(d.a, pctX, pctY) : [0, 0]
  const [xb, yb] = d.b ? xy(d.b, pctX, pctY) : [xa, ya]
  // El lugar (k) donde la recta de a a b pasa por la altura x de lo que se ve.
  const kEn = (x) => d.a.k + ((x - xa) / (xb - xa)) * (d.b.k - d.a.k)
  switch (d.tipo) {
    case 'rayo': {
      if (xa === xb) { out.push(seg(xa, ya, xb, yb)); break }
      const hacia = xb > xa ? 100 : 0
      const kFin = xb > xa ? Math.max(kEn(hacia), d.b.k) : Math.min(kEn(hacia), d.b.k)
      out.push(...tramos(puntosDeLaRecta(d.a, d.b, d.a.k, kFin, d.escala, vista, pctX, pctY), datos))
      break
    }
    case 'extendida': {
      if (xa === xb) { out.push(seg(xa, 0, xa, 100)); break }
      const k0 = kEn(0), k1 = kEn(100)
      out.push(...tramos(puntosDeLaRecta(d.a, d.b, Math.min(k0, k1, d.a.k, d.b.k), Math.max(k0, k1, d.a.k, d.b.k), d.escala, vista, pctX, pctY), datos))
      break
    }
    case 'vertical':
      out.push(seg(xa, 0, xa, 100))
      break
    case 'regresion': {
      const r = d.recta
      if (!r) { out.push(seg(xa, ya, xb, yb, { correccion: true })); break }
      // La recta (punteada, como la del medio de un canal) y la franja: dos
      // desvíos arriba y abajo.
      for (const [mas, medio] of [[0, true], [2 * r.desvio, false], [-2 * r.desvio, false]]) {
        out.push(seg(pctX(r.k1), pctY(r.p1 + mas), pctX(r.k2), pctY(r.p2 + mas), medio ? { medio: true, correccion: true } : {}))
      }
      break
    }
    case 'canal_fib':
      for (const nivel of NIVELES_CANAL_FIB) {
        out.push(...tramos(puntosDeLaRecta(d.a, d.b, d.a.k, d.b.k, d.escala, vista, pctX, pctY, d.ancho * nivel),
          { ...datos, nivel: { nivel, extremo: nivel === 0 || nivel === 1 } }))
      }
      break
    case 'gann': {
      for (const [x1, y1, x2, y2] of [[xa, ya, xb, ya], [xb, ya, xb, yb], [xb, yb, xa, yb], [xa, yb, xa, ya]]) out.push(seg(x1, y1, x2, y2))
      for (const f of CORTES_GANN) {
        const x = xa + f * (xb - xa), y = ya + f * (yb - ya)
        out.push(seg(x, ya, x, yb, { nivel: { nivel: f } }), seg(xa, y, xb, y, { nivel: { nivel: f } }))
      }
      out.push(seg(xa, ya, xb, yb, { medio: true }), seg(xa, yb, xb, ya, { medio: true }))
      break
    }
    case 'triangulo':
      out.push(...trazosDelTriangulo(d, pctX, pctY, vista, datos))
      break
    case 'hch': case 'abcd': case 'xabcd': {
      const ps = d.puntos.map(p => xy(p, pctX, pctY))
      for (let j = 1; j < ps.length; j++) out.push(seg(ps[j - 1][0], ps[j - 1][1], ps[j][0], ps[j][1]))
      out.push(...lineasDelPatron(d.tipo, ps).map(([p, q, extra]) => seg(p[0], p[1], q[0], q[1], extra)))
      break
    }
    case 'rango_fechas': case 'rango_precios': case 'rectangulo': {
      const borde = d.tipo === 'rectangulo' ? {} : { oculto: true }
      for (const [x1, y1, x2, y2] of [[xa, ya, xb, ya], [xb, ya, xb, yb], [xb, yb, xa, yb], [xa, yb, xa, ya]]) out.push(seg(x1, y1, x2, y2, borde))
      // La flecha de lo que se mide: de costado (fechas) o parada (precios), por el medio.
      if (d.tipo !== 'rectangulo') {
        const [x1, y1, x2, y2] = d.tipo === 'rango_fechas' ? [xa, (ya + yb) / 2, xb, (ya + yb) / 2] : [(xa + xb) / 2, ya, (xa + xb) / 2, yb]
        out.push(seg(x1, y1, x2, y2), ...alitas(x1, y1, x2, y2, medidas).map(w => seg(...w)))
      }
      break
    }
    case 'flecha':
      out.push(seg(xa, ya, xb, yb), ...alitas(xa, ya, xb, yb, medidas, 12).map(w => seg(...w)))
      break
    case 'circulo':
      out.push(...tramos(puntosDelCirculo(xa, ya, xb, yb, medidas), datos))
      break
    case 'resaltador':
      // De UN trazo (`tramos` le pone su número de curva y `juntarCurvas` lo
      // une): en tramitos sueltos, cada uno transparente por su cuenta, donde
      // se tocaban se sumaba la transparencia y se veía una fila de bolitas
      // (Nico, 08/12). Lo mismo en la imagen de Compartir, que pinta lo mismo.
      out.push(...tramos(d.puntos.map(p => [pctX(p.k), pctY(p.precio)]), { ...datos, resaltador: true }))
      break
    case 'texto': {
      const m = medidaDeTexto(d.texto)
      out.push(...lugarDeTexto(xa, ya, m.ancho, m.renglones, medidas, datos))
      break
    }
    case 'globo': {
      // La colita, de lo que señala al globo; el globo, como un texto.
      const m = medidaDeTexto(d.texto)
      out.push(seg(xa, ya, xb, yb, { medio: true }), ...lugarDeTexto(xb, yb, m.ancho + 16, m.renglones, medidas, datos))
      break
    }
    case 'etiqueta':
      out.push(...lugarDeTexto(xa, ya, 76, 1, medidas, datos))
      break
    case 'bandera': {
      // El mástil arranca en el punto y la bandera flamea arriba a la derecha.
      const { ancho, alto } = medidasDe(medidas)
      const arriba = ya - 16 / (alto / 100)
      out.push(seg(xa, ya, xa, arriba, { oculto: true }), seg(xa, arriba + 4 / (alto / 100), xa + 12 / (ancho / 100), arriba + 4 / (alto / 100), { oculto: true }))
      break
    }
    case 'icono': {
      const { ancho, alto } = medidasDe(medidas)
      const w = 11 / (ancho / 100), h = 11 / (alto / 100)
      out.push(seg(xa - w, ya, xa + w, ya, { oculto: true }), seg(xa, ya - h, xa, ya + h, { oculto: true }))
      break
    }
    default:
      break
  }
  return out
}

// El triángulo de ruptura (Nico, 08/12; utils/figuras.formaDelTriangulo):
// cada línea entre sus dos toques, firme, recta en la escala en que se dibujó;
// lo que Rendi le agrega, punteado: hacia atrás hasta el primer toque de la
// otra (así la franja arranca pareja) y hacia adelante hasta donde se juntan.
// A medio dibujar, las líneas que ya tienen sus dos puntas.
function trazosDelTriangulo(d, pctX, pctY, vista, datos) {
  const ps = d.puntos
  const recta = (a, b, k1, k2, extra = {}) => tramos(puntosDeLaRecta(a, b, k1, k2, d.escala, vista, pctX, pctY), { ...datos, ...extra })
  const forma = formaDelTriangulo(ps, d.escala)
  if (!forma) return [[ps[0], ps[1]], [ps[2], ps[3]]].filter(([a, b]) => a && b).flatMap(([a, b]) => recta(a, b, a.k, b.k))
  const kFin = forma.vertice ? forma.vertice.k : forma.kUlt
  const out = []
  for (const [a, b] of [forma.techo, forma.piso]) {
    const [p, q] = a.k <= b.k ? [a, b] : [b, a]
    out.push(...recta(p, q, p.k, q.k))
    if (p.k > forma.kIni) out.push(...recta(p, q, forma.kIni, p.k, { correccion: true }))
    if (kFin > q.k) out.push(...recta(p, q, q.k, kFin, { correccion: true }))
  }
  return out
}

// Las rectas de ayuda de cada patrón (punteadas: `correccion`), entre sus
// puntos ya en lo que se ve. Con el patrón a medio hacer, sólo las que tienen
// sus dos puntas.
function lineasDelPatron(tipo, ps) {
  const p = (j) => ps[j]
  const hay = (...js) => js.every(j => ps[j])
  const out = []
  if (tipo === 'hch' && hay(2, 4)) {
    // La línea del cuello: por los dos pozos (o picos), de punta a punta del patrón.
    const [x2, y2] = p(2), [x4, y4] = p(4)
    const desde = ps[0][0], hasta = ps[ps.length - 1][0]
    const yEn = (x) => (x4 === x2 ? y2 : y2 + ((x - x2) / (x4 - x2)) * (y4 - y2))
    out.push([[Math.min(desde, x2), yEn(Math.min(desde, x2))], [Math.max(hasta, x4), yEn(Math.max(hasta, x4))], { correccion: true }])
  }
  if (tipo === 'abcd') {
    if (hay(0, 2)) out.push([p(0), p(2), { correccion: true }])
    if (hay(1, 3)) out.push([p(1), p(3), { correccion: true }])
  }
  if (tipo === 'xabcd') {
    for (const [i, j] of [[0, 2], [1, 3], [2, 4], [0, 4]]) if (hay(i, j)) out.push([p(i), p(j), { correccion: true }])
  }
  return out
}

/** Lo sombreado de una figura: [{ puntos: [[x, y]…], opacidad }] en lo que se ve.
 *  `vista`: la escala del gráfico (la franja del triángulo sigue sus líneas,
 *  curvas si se dibujó en la otra). */
export function rellenosDeFigura(d, pctX, pctY, medidas, vista = 'lineal') {
  const r = (puntos, opacidad = 0.08) => ({ puntos, opacidad })
  const caja = () => {
    const [xa, ya] = xy(d.a, pctX, pctY), [xb, yb] = xy(d.b, pctX, pctY)
    return [[xa, ya], [xb, ya], [xb, yb], [xa, yb]]
  }
  switch (d.tipo) {
    case 'rectangulo': case 'gann': return [r(caja())]
    case 'rango_fechas': case 'rango_precios': return [r(caja(), 0.12)]
    case 'circulo': {
      const [xa, ya] = xy(d.a, pctX, pctY), [xb, yb] = xy(d.b, pctX, pctY)
      return [r(puntosDelCirculo(xa, ya, xb, yb, medidas))]
    }
    case 'regresion': {
      const q = d.recta
      if (!q) return []
      const lado = (mas) => [[pctX(q.k1), pctY(q.p1 + mas)], [pctX(q.k2), pctY(q.p2 + mas)]]
      return [r([...lado(2 * q.desvio), ...lado(-2 * q.desvio).reverse()])]
    }
    case 'hch':
      return d.puntos.length >= 3 ? [r(d.puntos.map(p => xy(p, pctX, pctY)), 0.07)] : []
    case 'triangulo': {
      // La franja entre las dos líneas, del primer toque hasta donde se juntan.
      const forma = formaDelTriangulo(d.puntos, d.escala)
      if (!forma) return []
      const kFin = forma.vertice ? forma.vertice.k : forma.kUlt
      return [r([...puntosDeLaRecta(forma.techo[0], forma.techo[1], forma.kIni, kFin, d.escala, vista, pctX, pctY),
        ...puntosDeLaRecta(forma.piso[0], forma.piso[1], kFin, forma.kIni, d.escala, vista, pctX, pctY)], 0.07)]
    }
    case 'xabcd': {
      const ps = d.puntos.map(p => xy(p, pctX, pctY))
      return [ps.slice(0, 3), ps.slice(2, 5)].filter(t => t.length === 3).map(t => r(t, 0.1))
    }
    default: return []
  }
}

// Una etiqueta del gráfico (una letra, una proporción): arriba de un pico,
// abajo de un pozo; fuera de lo que se ve, no va.
const adentro = (x, y) => x >= 0 && x <= 100 && y >= 0 && y <= 100

/**
 * Lo que dice una figura encima del gráfico, como DATOS (una sola cuenta para
 * la pantalla, `RotulosFigura`, y para la imagen para compartir,
 * utils/imagenGrafico.js): cada marca con su `clase` (texto, punto, globo,
 * etiqueta, bandera, icono, rango, nivel, letra, proporcion), su lugar (`x`,
 * `y`, de 0 a 100), su `texto` y para qué lado va (`vertical`: arriba, abajo o
 * medio). Fuera de lo que se ve, no va. `precio(x)`: el precio con su moneda.
 */
export function marcasDeFigura(d, pctX, pctY, precio) {
  const f = FIGURAS[d.tipo]
  if (!f) return []
  const [xa, ya] = d.a ? xy(d.a, pctX, pctY) : [null, null]
  const [xb, yb] = d.b ? xy(d.b, pctX, pctY) : [null, null]
  const m = (clase, x, y, extra = {}) => (adentro(x, y) ? [{ clase, x, y, vertical: 'medio', ...extra }] : [])
  const borde = (v) => Math.max(0, Math.min(100, v))
  switch (d.tipo) {
    case 'texto': return m('texto', xa, ya, { texto: d.texto })
    case 'globo': return [...m('punto', xa, ya), ...m('globo', xb, yb, { texto: d.texto })]
    case 'etiqueta': return m('etiqueta', xa, ya, { texto: precio(d.a.precio) })
    case 'bandera': return m('bandera', xa, ya, { vertical: 'arriba' })
    case 'icono': {
      const sm = simboloDe(d.simbolo)
      return sm ? m('icono', xa, ya, { texto: sm.glifo, emoji: !!sm.emoji, nombre: sm.nombre }) : []
    }
    case 'rango_fechas':
      // Abajo de la caja, en el medio (pegado al borde si la caja sale de lo que se ve).
      return d.rotulo ? m('rango', borde((xa + xb) / 2), Math.min(100, Math.max(ya, yb)), { texto: d.rotulo, vertical: 'abajo' }) : []
    case 'rango_precios': {
      const { diferencia, pct } = cuentasDeRangoDePrecios(d.a, d.b)
      const sube = diferencia >= 0
      return m('rango', borde((xa + xb) / 2), borde(yb), { sube, vertical: sube ? 'arriba' : 'abajo',
        texto: `${sube ? '+' : '−'}${precio(Math.abs(diferencia))}${pct != null ? ` (${pctConSigno(pct)})` : ''}` })
    }
    case 'canal_fib': {
      // El nombre de cada nivel, en la punta derecha de su línea.
      const [p, q] = d.a.k <= d.b.k ? [d.a, d.b] : [d.b, d.a]
      return NIVELES_CANAL_FIB.flatMap(n => m('nivel', pctX(q.k), pctY(precioMasAncho(precioEnLaRecta(p, q, q.k, d.escala), d.ancho * n, d.escala)), { texto: nivelPct(n) }))
    }
    case 'triangulo': return marcasDelTriangulo(d, pctX, pctY)
    case 'hch': case 'abcd': case 'xabcd': return marcasDelPatron(d, pctX, pctY)
    default: return []
  }
}

// Lo que dice el triángulo de ruptura, con lo que contaron las velas
// (`d.triangulo`: LecturaTecnica completarConVelas, utils/figuras
// analizarTriangulo y textosDelTriangulo): qué es y cuántas veces tocó cada
// línea, arriba del techo en el medio de lo dibujado; un puntito en cada toque
// contado (para ver qué contó); y si rompió, en la vela que cerró afuera (verde
// para arriba, rojo para abajo, como un rango de precios); si no, abajo del piso.
function marcasDelTriangulo(d, pctX, pctY) {
  const t = d.triangulo
  const forma = t && formaDelTriangulo(d.puntos, d.escala)
  if (!forma) return []
  const en = (f, k) => [pctX(k), pctY(f(k))]
  const marca = (clase, [x, y], extra) => (adentro(x, y) ? [{ clase, x, y, vertical: 'medio', ...extra }] : [])
  const kMedio = (forma.kIni + forma.kUlt) / 2
  const toques = [...t.toques.techo.map(k => en(forma.techoEn, k)), ...t.toques.piso.map(k => en(forma.pisoEn, k))]
  const r = t.ruptura
  return [
    ...marca('rango', en(forma.techoEn, kMedio), { texto: t.titulo, vertical: 'arriba' }),
    ...toques.flatMap(p => marca('punto', p)),
    ...(r ? marca('rango', [pctX(r.k), pctY(r.precio)], { texto: t.estado, sube: r.lado === 'arriba', vertical: r.lado === 'arriba' ? 'arriba' : 'abajo' })
      : marca('rango', en(forma.pisoEn, kMedio), { texto: t.estado, vertical: 'abajo' })),
  ]
}

// Las letras de un patrón (o los nombres del hombro-cabeza-hombro), arriba de
// un pico y abajo de un pozo, y las proporciones entre sus tramos (ABCD y
// XABCD), en el medio de su recta de ayuda, como en TradingView.
function marcasDelPatron(d, pctX, pctY) {
  const etiquetas = FIGURAS[d.tipo].etiquetas
  const ps = d.puntos
  const letras = ps.flatMap((p, j) => {
    const [x, y] = xy(p, pctX, pctY)
    if (!etiquetas[j] || !adentro(x, y)) return []
    const vecinos = [ps[j - 1], ps[j + 1]].filter(Boolean)
    const pico = vecinos.length ? vecinos.every(v => p.precio >= v.precio) : true
    return [{ clase: 'letra', x, y, texto: etiquetas[j], vertical: pico ? 'arriba' : 'abajo' }]
  })
  // Cuánto es cada tramo del anterior (o del primero, el AD/XA).
  const largo = (i, j) => Math.abs(ps[j].precio - ps[i].precio)
  const cuentas = d.tipo === 'abcd' ? [[[0, 2], () => largo(1, 2) / largo(0, 1)], [[1, 3], () => largo(2, 3) / largo(1, 2)]]
    : d.tipo === 'xabcd' ? [[[0, 2], () => largo(1, 2) / largo(0, 1)], [[1, 3], () => largo(2, 3) / largo(1, 2)], [[2, 4], () => largo(3, 4) / largo(2, 3)], [[0, 4], () => largo(1, 4) / largo(0, 1)]]
      : []
  const razones = cuentas.filter(([[, j]]) => ps[j]).flatMap(([[i, j], cuenta]) => {
    const v = cuenta()
    const x = (pctX(ps[i].k) + pctX(ps[j].k)) / 2, y = (pctY(ps[i].precio) + pctY(ps[j].precio)) / 2
    return Number.isFinite(v) && adentro(x, y) ? [{ clase: 'proporcion', x, y, texto: proporcion(v), vertical: 'medio' }] : []
  })
  return [...letras, ...razones]
}

/**
 * Lo que va en HTML de una figura (`marcasDeFigura`, dibujadas): adentro del
 * SVG estirado las letras se deformarían. `color`: el del dibujo (CapaDibujos
 * colorDe).
 */
export function RotulosFigura({ d, pctX, pctY, precio, color }) {
  const marcas = marcasDeFigura(d, pctX, pctY, precio)
  if (!marcas.length) return null
  const chico = 'absolute rounded bg-bg-1/85 px-1 text-[10.5px] leading-tight tabular whitespace-nowrap text-ink-1'
  const lugar = (x, y) => ({ left: `${x}%`, top: `${y}%` })
  return marcas.map((r, k) => {
    switch (r.clase) {
      case 'texto':
        return (
          <span key={k} data-figura="texto" className="absolute -translate-y-1/2 rounded bg-bg-1/60 px-1 text-[13px] font-semibold leading-4 whitespace-pre-wrap break-words"
            style={{ ...lugar(r.x, r.y), color, maxWidth: ANCHO_TEXTO_PX }}>{r.texto}</span>
        )
      case 'punto':
        return <span key={k} data-figura="punto" className="absolute w-2 h-2 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ ...lugar(r.x, r.y), background: color }} />
      case 'globo':
        return (
          <span key={k} data-figura="globo" className="absolute -translate-y-1/2 rounded-lg border-2 bg-bg-raised px-2 py-1 text-[12px] leading-4 text-ink-0 whitespace-pre-wrap break-words shadow-sm"
            style={{ ...lugar(r.x, r.y), borderColor: color, maxWidth: ANCHO_TEXTO_PX }}>{r.texto}</span>
        )
      case 'etiqueta':
        return (
          <span key={k} data-figura="etiqueta" className="absolute -translate-y-1/2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold leading-tight tabular whitespace-nowrap text-bg-1"
            style={{ ...lugar(r.x, r.y), background: color }}>
            <span className="w-1.5 h-1.5 rounded-full bg-bg-1" aria-hidden="true" />{r.texto}
          </span>
        )
      case 'bandera':
        return (
          <span key={k} data-figura="bandera" className="absolute -translate-y-full" style={{ ...lugar(r.x, r.y), marginLeft: -3 }}>
            <Flag size={18} color={color} fill={color} fillOpacity={0.35} strokeWidth={2} />
          </span>
        )
      case 'icono':
        return (
          <span key={k} data-figura="icono" title={r.nombre} className="absolute -translate-x-1/2 -translate-y-1/2 text-[20px] leading-none font-bold"
            style={{ ...lugar(r.x, r.y), ...(r.emoji ? {} : { color }) }}>{r.texto}</span>
        )
      case 'rango':
        return (
          <span key={k} data-figura="rango" className={`absolute -translate-x-1/2 ${r.vertical === 'arriba' ? '-translate-y-[calc(100%+4px)]' : 'translate-y-1'} rounded border border-line-2 bg-bg-raised/95 px-1.5 py-0.5 text-[11px] leading-tight tabular whitespace-nowrap ${r.sube == null ? 'text-ink-0' : r.sube ? 'text-rendi-pos' : 'text-rendi-neg'}`}
            style={lugar(r.x, r.y)}>{r.texto}</span>
        )
      case 'nivel':
        return <span key={k} className={`${chico} -translate-y-1/2`} style={{ left: `calc(${r.x}% + 4px)`, top: `${r.y}%`, borderLeft: `2px solid ${color}` }}>{r.texto}</span>
      case 'letra':
        return (
          <span key={k} data-figura="letra"
            className={`absolute -translate-x-1/2 ${r.vertical === 'arriba' ? '-translate-y-[calc(100%+4px)]' : 'translate-y-1'} inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full border bg-bg-1 text-[11px] font-semibold leading-none text-ink-0`}
            style={{ ...lugar(r.x, r.y), borderColor: color }}>{r.texto}</span>
        )
      case 'proporcion':
        return <span key={k} data-figura="proporcion" className={`${chico} -translate-x-1/2 -translate-y-1/2`} style={{ ...lugar(r.x, r.y), borderLeft: `2px solid ${color}` }}>{r.texto}</span>
      default:
        return null
    }
  })
}

/**
 * Lo que se está dibujando con una de estas herramientas, con el mouse como el
 * próximo toque (`ps`: los toques y el mouse, en lo que se ve). Las de un solo
 * toque se ven donde está el mouse, antes de tocar; las que se escriben, con
 * el texto que se va escribiendo (`texto`). null: todavía no hay nada que ver.
 */
export function figuraEnCurso(trazo, ps, vista, marcaDeEscala, anchoDelCanal) {
  const f = FIGURAS[trazo.tipo]
  if (!f) return null
  const base = { id: '__en_curso__', tipo: trazo.tipo }
  if (f.lista) return ps.length >= 2 ? { ...base, puntos: ps, ...(f.escala ? marcaDeEscala(vista) : {}) } : null
  if (f.escribe && trazo.puntos.length >= f.toques) {
    const hechos = trazo.puntos.slice(0, f.toques)
    return { ...base, a: hechos[0], ...(hechos[1] ? { b: hechos[1] } : {}), texto: trazo.texto || '…' }
  }
  if (f.toques === 1) {
    if (f.escribe) return null
    const a = ps[ps.length - 1]
    return { ...base, a, ...(trazo.tipo === 'icono' ? { simbolo: trazo.simbolo } : {}) }
  }
  if (ps.length < 2) return null
  if (f.ancho) {
    // Con dos toques, la base; el tercero (el mouse) dice el ancho.
    if (ps.length < 3) return { id: '__en_curso__', tipo: 'tendencia', a: ps[0], b: ps[1], ...marcaDeEscala(vista) }
    return { ...base, a: ps[0], b: ps[1], ancho: anchoDelCanal(ps[0], ps[1], ps[2], vista) || 1e-9, ...marcaDeEscala(vista) }
  }
  if (f.escribe) return { ...base, a: ps[0], b: ps[1], texto: '…' }
  return { ...base, a: ps[0], b: ps[1], ...(f.escala ? marcaDeEscala(vista) : {}) }
}
