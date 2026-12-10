// Las velas nítidas en el gráfico de verdad (Nico, 09/12: «da sensación a malo o
// a trucho» al lado de TradingView). El gráfico se dibuja en una hoja de
// 1000 × 260 que se estira a lo que mide en la pantalla: antes cada vela caía
// entre dos píxeles y se veía borrosa, con anchos que cambiaban de una a otra.
// Acá se monta la ficha entera (testing/navegadorMinimo.js) con un gráfico de
// una medida incómoda (731 × 417, que no es múltiplo de nada) en una pantalla
// de Mac (2 píxeles por punto), y se mira lo que de verdad queda dibujado: cada
// borde de cada vela y de cada barra del volumen tiene que caer en un píxel
// entero de la pantalla. La regla en sí está probada en utils/velasNitidas.test.js.
// También la fila de precios de arriba a la izquierda (LecturaTecnica
// `FilaDeLaVela`, como la de TradingView): la última vela de entrada y la del
// mouse cuando se pasa por encima. Y el cartel del mouse, que desde el 09/12
// viene apagado (la fila dice lo mismo): lo guardado antes no lo vuelve a prender.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { createElement as h } from 'react'
import { instalarNavegadorMinimo, montar, medidas, texto, enActo } from '../../testing/navegadorMinimo'
import { CAPAS_DE_FABRICA, CAPAS_TODAS } from './BarraGrafico'
import { fechaDeLaMira } from '../../utils/ejesGrafico'
import { barrasDibujadas, velasDibujadas } from '../../testing/velasDelGrafico'

const ANCHO = 731, ALTO = 417, DPR = 2
const W = 1000, H = 260   // la hoja del gráfico (LecturaTecnica.jsx)

const puntos = Array.from({ length: 300 }, (_, i) => {
  const d = new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10)
  const c = 100 + 20 * Math.sin(i / 17) + i * 0.05
  const o = c * (i % 2 ? 1.012 : 0.988)
  return { d, o, h: Math.max(o, c) * 1.01, l: Math.min(o, c) * 0.99, c, v: 1000 + (i * 37) % 900, s50: null, s200: i >= 199 ? c * 0.9 : null, rsi: 50 }
})
const DATOS = {
  disponible: true, moneda: 'usd', ticker: 'ZZNT', convertida: null, puntos, fibonacci: undefined,
  lectura: { ruedas: 300, fecha: puntos[299].d, precio: puntos[299].c, rsi: 50 },
}
// Lo que contesta el servidor (una prueba lo cambia por precios largos).
let datosAhora = DATOS
vi.mock('../../utils/api', () => ({
  getClientContext: () => null,
  EVENTO_CUENTA_CAMBIADA: 'rendi:cuenta-cambiada',
  api: {
    get: vi.fn((ruta) => Promise.resolve(ruta.includes('/dibujos') ? { dibujos: [] }
      : ruta.startsWith('/alerts') ? { items: [] } : ruta.includes('/eventos') ? { eventos: [] } : datosAhora)),
    post: vi.fn(() => Promise.resolve({ ok: true })),
    patch: vi.fn(() => Promise.resolve({ ok: true })),
    put: vi.fn(() => Promise.resolve({ ok: true })),
  },
}))

let LecturaTecnica, FilaDeLaVela, anchoDeLaFila, MemoryRouter, montado
beforeAll(async () => {
  instalarNavegadorMinimo()
  vi.stubGlobal('devicePixelRatio', DPR)
  // El gráfico lo lee de `window`, que en navegadorMinimo es otro objeto: sin
  // esto la «pantalla de Mac» era de un monitor común (1 píxel por punto), y en
  // él la mecha y el cuerpo de una vela fina miden lo mismo y no se distinguen.
  window.devicePixelRatio = DPR
  medidas(() => ({ left: 0, top: 0, width: ANCHO, height: ALTO, right: ANCHO, bottom: ALTO }))
  ;({ default: LecturaTecnica, FilaDeLaVela, anchoDeLaFila } = await import('./LecturaTecnica'))
  ;({ MemoryRouter } = await import('react-router-dom'))
})
afterAll(() => { medidas(null); vi.unstubAllGlobals() })
afterEach(async () => {
  if (montado) await montado.desmontar()
  montado = null; localStorage.clear(); datosAhora = DATOS
  medidas(() => ({ left: 0, top: 0, width: ANCHO, height: ALTO, right: ANCHO, bottom: ALTO }))
})
// El gráfico mide `ancho` en la pantalla (todo lo que se mide mide eso).
const conAncho = (ancho) => medidas(() => ({ left: 0, top: 0, width: ancho, height: ALTO, right: ancho, bottom: ALTO }))

const el = () => h(MemoryRouter, null, h(LecturaTecnica, { asset: 'ZZNT' }))
function todos(ok) {
  const out = [], pila = [montado.contenedor]
  while (pila.length) {
    const n = pila.shift()
    if (ok(n)) out.push(n)
    pila.push(...(n.childNodes || []))
  }
  return out
}
// Cada rectángulo (en la hoja, ya pasado por el `transform` de su grupo: ver
// testing/velasDelGrafico.js), en píxeles de la pantalla (los del aparato: 2 por punto).
const enPantalla = (c) => ({ x: c.x * (ANCHO / W) * DPR, ancho: c.ancho * (ANCHO / W) * DPR, y: c.y * (ALTO / H) * DPR, alto: c.alto * (ALTO / H) * DPR })
const entero = (n) => Math.abs(n - Math.round(n)) < 1e-6
const cajaEntera = (c) => entero(c.x) && entero(c.ancho) && entero(c.y) && entero(c.alto)

describe('las velas del gráfico, en píxeles enteros', () => {
  it('cada vela cae justo en los píxeles de la pantalla, todas del mismo ancho y con la mecha en el medio', async () => {
    montado = await montar(el())
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    const velas = velasDibujadas(montado.contenedor)
    expect(velas.length).toBeGreaterThan(50)
    const anchos = new Set()
    for (const v of velas) {
      const mecha = enPantalla(v.mecha), cuerpo = enPantalla(v.cuerpo)
      expect(cajaEntera(mecha)).toBe(true)
      expect(cajaEntera(cuerpo)).toBe(true)
      expect(Math.round(mecha.ancho)).toBe(DPR)   // un punto de la página: la mecha fina de TradingView
      // En el medio; si sobra un píxel impar (cuerpo de 3 y mecha de 2), queda
      // medio píxel a la izquierda, como dice utils/velasNitidas `columna`.
      expect(Math.round(mecha.x - cuerpo.x)).toBe(Math.floor(Math.round(cuerpo.ancho - mecha.ancho) / 2))
      anchos.add(Math.round(cuerpo.ancho))
    }
    expect(anchos.size).toBe(1)
    // De verdad en la pantalla de Mac: el cuerpo más ancho que la mecha (con 1
    // píxel por punto, a este tamaño, medían lo mismo).
    expect([...anchos][0]).toBeGreaterThan(DPR)
    // Cada una de su color: la última (día 299) baja y la anterior sube (suben y bajan una por medio).
    const [penultima, ultima] = velas.slice(-2)
    expect([penultima.sube, ultima.sube]).toEqual([true, false])
    expect(penultima.figura.getAttribute('fill')).toBe('rgb(var(--rendi-pos-fill))')
    expect(ultima.figura.getAttribute('fill')).toBe('rgb(var(--rendi-neg-fill))')
    // Con los bordes duros: la figura lo pide para todas.
    expect(todos(n => n.nodeName === 'G' && n.getAttribute?.('data-velas') != null)[0].getAttribute('shape-rendering')).toBe('crispEdges')
  })

  it('las barras del volumen también, del ancho de su vela', async () => {
    montado = await montar(el())
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    const barras = barrasDibujadas(montado.contenedor).filter(b => b.figura.getAttribute('fill-opacity') === '0.2')
    expect(barras.length).toBeGreaterThan(50)
    const cuerpo = enPantalla(velasDibujadas(montado.contenedor)[0].cuerpo)
    for (const b of barras.map(enPantalla)) {
      expect(cajaEntera(b)).toBe(true)
      expect(Math.round(b.ancho)).toBe(Math.round(cuerpo.ancho))
    }
    expect(todos(n => n.nodeName === 'G' && n.getAttribute?.('data-volumen') != null)[0].getAttribute('shape-rendering')).toBe('crispEdges')
  })

  it('son unas pocas figuras, una por color, y no una pieza por vela (el zoom se sentía trabado)', async () => {
    // Cada vela al revés (abre donde antes cerraba): la primera a la vista pasa a ser una que baja.
    datosAhora = { ...DATOS, puntos: puntos.map(p => { const o = 2 * p.c - p.o; return { ...p, o, h: Math.max(p.h, o * 1.01), l: Math.min(p.l, o * 0.99) } }) }
    montado = await montar(el())
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    expect(velasDibujadas(montado.contenedor).length).toBeGreaterThan(50)
    const grupos = todos(n => n.nodeName === 'G' && (n.getAttribute?.('data-velas') != null || n.getAttribute?.('data-volumen') != null))
    expect(grupos).toHaveLength(2)
    // Sube y baja, siempre en ese orden aunque la primera vela a la vista baje
    // (acá baja): si dependiera de ella, al moverse cambiarían de lugar y el
    // navegador tendría que rearmarlas en cada paso.
    expect(velasDibujadas(montado.contenedor)[0].sube).toBe(false)
    for (const g of grupos) expect(g.childNodes.map(p => p.getAttribute('data-sube') != null)).toEqual([true, false])
    // Ni una pieza suelta por vela o por barra (antes: un <g> por vela con dos <rect>, y un <rect> por barra).
    const crisp = (n) => n.getAttribute?.('shape-rendering') === 'crispEdges'
    expect(todos(n => n.nodeName === 'RECT' && crisp(n)).length).toBe(0)
    expect(todos(n => n.nodeName === 'G' && crisp(n) && n.childNodes.some(c => c.nodeName === 'RECT')).length).toBe(0)
  })
})

// Como lo escribe la pantalla: «1.234,56» (dos decimales, coma), sin la moneda.
const precio = (x) => x.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fila = () => todos(n => n.getAttribute?.('data-fila-vela') != null)[0]
const globo = () => todos(n => n.getAttribute?.('data-globo') != null)[0]
// La fecha de abajo (la otra `data-mira` es el precio de la cruz, en la columna de precios).
const mira = () => todos(n => n.getAttribute?.('data-mira') != null && (n.getAttribute('class') || '').includes('-translate-x-1/2'))[0]
const grafico = () => todos(n => n.getAttribute?.('role') === 'img' && (n.getAttribute('aria-label') || '').startsWith('Precio con su promedio'))[0]
async function evento(tipo, nodo, datos = {}) {
  await enActo(async () => {
    const ev = { type: tipo, target: nodo, bubbles: true, cancelable: true, button: 0, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true }, stopPropagation() {}, ...datos }
    for (const fn of montado.contenedor.escuchas[tipo] || []) fn(ev)
  })
}

describe('la fila de precios de la vela, arriba a la izquierda (como TradingView)', () => {
  it('de entrada, la última vela: apertura, máximo, mínimo, cierre y cuánto se movió contra el cierre anterior', async () => {
    montado = await montar(el())
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    const u = puntos[299], a = puntos[298]
    const t = texto(fila())
    expect(t).toContain(`Ap. ${precio(u.o)}`)
    expect(t).toContain(`Máx. ${precio(u.h)}`)
    expect(t).toContain(`Mín. ${precio(u.l)}`)
    expect(t).toContain(`Cierre ${precio(u.c)}`)
    // El cambio, con los decimales del precio: «+0,38», no «+0,375» (con la regla
    // de los precios de menos de 1, la de una cripto de centavos, salía así).
    const pct = ((u.c - a.c) / a.c) * 100
    const signo = u.c >= a.c ? '+' : '−'
    expect(Math.abs(u.c - a.c)).toBeLessThan(1)   // el caso que salía con tres decimales
    expect(t).toContain(`${signo}${precio(Math.abs(u.c - a.c))} (${signo}${Math.abs(pct).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%)`)
    // Las líneas que se ven, con su valor y un espacio de verdad en el medio (el
    // lector de pantalla y el copiar decían «Prom. 20086,31»): de fábrica el
    // promedio de 200 y el volumen.
    expect(t).toContain(`Prom. 200 ${precio(u.s200)}`)
    expect(t).toMatch(/Vol\. \d/)
    // Los cuatro precios, del color de la vela: la última cierra abajo de su
    // apertura (i impar: abre 1,2 % arriba), en rojo.
    expect(u.c < u.o).toBe(true)
    // En el orden en que se leen (de izquierda a derecha), no por profundidad.
    const rojos = []
    const recorrer = (n) => { if (n.getAttribute?.('class') === 'text-rendi-neg') rojos.push(texto(n)); for (const c of n.childNodes || []) recorrer(c) }
    recorrer(fila())
    expect(rojos).toEqual([precio(u.o), precio(u.h), precio(u.l), precio(u.c)])
  })

  it('con el mouse encima, la vela del mouse; el cartel viene apagado (09/12) y la fecha de abajo dice qué día es', async () => {
    montado = await montar(el())
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    await evento('mousemove', grafico(), { clientX: 300, clientY: 150 })
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    expect(globo()).toBeUndefined()
    const cierre = /Cierre ([\d.]+,\d\d)/.exec(texto(fila()))[1]
    expect(cierre).not.toBe(precio(puntos[299].c))   // no es la última: es la del mouse
    // La vela de la fila es la del día que marca la fecha de abajo.
    const dia = texto(mira())
    expect(puntos.some(p => precio(p.c) === cierre && fechaDeLaMira(p.d) === dia)).toBe(true)
  })

  it('prendido a mano («Datos al pasar el mouse»), el cartel dice lo mismo que la fila', async () => {
    localStorage.setItem('rendi_grafico_capas', JSON.stringify(CAPAS_TODAS))
    montado = await montar(el())
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    await evento('mousemove', grafico(), { clientX: 300, clientY: 150 })
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    expect(globo()).toBeTruthy()
    const delGlobo = /US\$ ([\d.]+,\d\d)/.exec(texto(globo()))[1]
    expect(texto(fila())).toContain(`Cierre ${delGlobo}`)
  })

  it('lo guardado antes del 09/12 no vuelve a prender el cartel (era lo de fábrica, no algo elegido); lo demás se respeta', async () => {
    // Antes se guardaban todas las capas juntas, sin versión, con `globo: true`.
    localStorage.setItem('rendi_grafico_capas', JSON.stringify({ ...CAPAS_DE_FABRICA, globo: true, vol: false }))
    montado = await montar(el())
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    await evento('mousemove', grafico(), { clientX: 300, clientY: 150 })
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    expect(globo()).toBeUndefined()
    expect(texto(fila())).not.toMatch(/Vol\./)   // el volumen apagado sigue apagado
    await montado.desmontar()
    // Prendido otra vez desde el 09/12 (con versión): eso sí queda.
    localStorage.setItem('rendi_grafico_capas', JSON.stringify({ ...CAPAS_DE_FABRICA, globo: true, version: 2 }))
    montado = await montar(el())
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    await evento('mousemove', grafico(), { clientX: 300, clientY: 150 })
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    expect(globo()).toBeTruthy()
  })

  it('con el dedo, en un gráfico de celular: manteniendo apretado, la fecha de abajo sigue al dedo y la fila va entera; deslizar sin esperar, no', async () => {
    conAncho(330)   // un celular de 375: el gráfico queda en ~330
    montado = await montar(el())
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    const t = (cx) => ({ touches: [{ clientX: cx, clientY: 150 }], changedTouches: [{ clientX: cx, clientY: 150 }] })
    const fin = (cx) => ({ touches: [], changedTouches: [{ clientX: cx, clientY: 150 }] })
    // Quieta, corta: sin la apertura, el máximo y el mínimo.
    const entera = () => texto(fila()).includes('Ap.')
    expect(entera()).toBe(false)
    // Deslizar enseguida mueve el gráfico: sin fecha.
    await evento('touchstart', grafico(), t(300))
    await evento('touchmove', grafico(), t(200))
    expect(mira()).toBeUndefined()
    await evento('touchend', grafico(), fin(200))
    const ahora = Date.now()
    const reloj = vi.spyOn(Date, 'now').mockReturnValue(ahora)
    try {
      // A la izquierda: deslizar para la izquierda llevó el gráfico hacia el
      // aire de la derecha, y ahí (sin velas) el dedo no marca ningún día.
      await evento('touchstart', grafico(), t(60))
      reloj.mockReturnValue(ahora + 500)
      await evento('touchmove', grafico(), t(80))
      for (let i = 0; i < 2; i++) await montado.redibujar(el())
      const dia = texto(mira())
      const cierre = /Cierre ([\d.]+,\d\d)/.exec(texto(fila()))[1]
      expect(puntos.some(p => precio(p.c) === cierre && fechaDeLaMira(p.d) === dia)).toBe(true)
      expect(entera()).toBe(true)
      expect(texto(fila())).toContain('Prom. 200')
      await evento('touchend', grafico(), fin(80))
      for (let i = 0; i < 2; i++) await montado.redibujar(el())
    } finally { reloj.mockRestore() }
    expect(mira()).toBeUndefined()
    expect(entera()).toBe(false)
  })

  // Hasta el 09/12 la fila decidía si ir entera por el ancho de la VENTANA (640
  // px para arriba, entera). En la ventana de Nico (668 px) el gráfico mide 466
  // y la fila iba entera: dos renglones sobre las primeras velas. Ahora decide
  // por el ancho del gráfico, igual que los días que se ven al abrir.
  it('en un gráfico angosto (el de una ventana de 668 px) va corta: el cierre y cuánto se movió; con el mouse encima, entera', async () => {
    conAncho(466)
    montado = await montar(el())
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    const u = puntos[299]
    const quieta = texto(fila())
    expect(quieta).toContain(`Cierre ${precio(u.c)}`)
    expect(quieta).toMatch(/[+−][\d,]+ \([+−][\d,]+%\)/)
    for (const k of ['Ap.', 'Máx.', 'Mín.', 'Prom. 200', 'Vol.']) expect(quieta).not.toContain(k)
    // Con el mouse encima: entera, como el cartel que reemplaza.
    await evento('mousemove', grafico(), { clientX: 200, clientY: 150 })
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    for (const k of ['Ap.', 'Máx.', 'Mín.', 'Cierre', 'Prom. 200', 'Vol.']) expect(texto(fila())).toContain(k)
  })

  it('en un gráfico ancho va entera, salvo que su renglón de precios no entre al lado del botón (precios largos)', async () => {
    conAncho(600)
    montado = await montar(el())
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    expect(texto(fila())).toContain('Ap.')
    expect(texto(fila())).toContain('Prom. 200')
    await montado.desmontar()
    // El mismo gráfico con precios de un índice («2.150.420,00»): el renglón no
    // entra; antes la fila bajaba abajo del botón y eran tres renglones.
    const largos = puntos.map(p => ({ ...p, o: p.o * 20000, h: p.h * 20000, l: p.l * 20000, c: p.c * 20000, s200: p.s200 && p.s200 * 20000 }))
    datosAhora = { ...DATOS, puntos: largos, lectura: { ...DATOS.lectura, precio: largos[299].c } }
    montado = await montar(el())
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    const t = texto(fila())
    expect(t).toContain('Cierre ')
    expect(t).not.toContain('Ap.')
    expect(t).not.toContain('Prom. 200')
  })

  it('Esc con el mouse quieto sobre el gráfico: achica, entran menos días y la pantalla no se rompe (Nico, 09/12)', async () => {
    // El gráfico avisa su ancho con un ResizeObserver; acá se guarda quién
    // escucha para avisarle después que quedó angosto (fuera de pantalla completa
    // en una ventana chica entran menos días: «Lo reciente»).
    const escuchas = []
    let anchoAhora = ANCHO
    globalThis.ResizeObserver = class {
      constructor(cb) { this.cb = cb; escuchas.push(cb) }
      observe() { this.cb([{ contentRect: { width: anchoAhora, height: ALTO } }]) }
      disconnect() {}
    }
    try {
      montado = await montar(el())
      for (let i = 0; i < 4; i++) await montado.redibujar(el())
      await evento('click', todos(n => n.nodeName === 'BUTTON' && n.getAttribute?.('aria-label') === 'Ver el gráfico en pantalla completa')[0])
      for (let i = 0; i < 2; i++) await montado.redibujar(el())
      // El mouse en las últimas velas, a la derecha, y quieto.
      await evento('mousemove', grafico(), { clientX: ANCHO * 0.9, clientY: 150 })
      for (let i = 0; i < 2; i++) await montado.redibujar(el())
      const enPantallaCompleta = /Cierre ([\d.]+,\d\d)/.exec(texto(fila()))[1]
      // Esc: sale de pantalla completa y el gráfico queda angosto.
      await enActo(() => { window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })) })
      anchoAhora = 300
      await enActo(() => { for (const cb of escuchas) cb([{ contentRect: { width: anchoAhora, height: ALTO } }]) })
      for (let i = 0; i < 4; i++) await montado.redibujar(el())
      // Sigue el gráfico (no el cartel de «Se rompió esta pantalla») y la fila dice la última vela.
      expect(grafico()).toBeTruthy()
      expect(texto(montado.contenedor)).not.toContain('Se rompió esta pantalla')
      expect(texto(fila())).toContain(`Cierre ${precio(puntos[299].c)}`)
      expect(enPantallaCompleta).toBeTruthy()
    } finally { delete globalThis.ResizeObserver }
  })
})

describe('la fila de precios sola: qué entra en su lugar', () => {
  const p = { d: '2026-12-07', o: 101.2, h: 103.9, l: 99.8, c: 102.45, v: 1250000, s200: 95.12, s50: 101.3, bb_abajo: 90.1, bb_arriba: 110.2 }
  const ver = { s200: true, s50: true, bb: true, vol: true }
  const fila = (props) => h(FilaDeLaVela, { p, antes: 101.9, conVelas: true, moneda: 'usd', ver, ...props })

  it('si entra el renglón de los precios pero no el de las líneas, va sin las líneas (no parte el renglón en dos)', async () => {
    montado = await montar(fila({ lugar: 420 }))
    expect(texto(montado.contenedor)).toContain('Ap. 101,20')
    expect(texto(montado.contenedor)).not.toContain('Prom. 200')
    await montado.desmontar()
    montado = await montar(fila({ lugar: 700 }))
    for (const k of ['Ap. 101,20', 'Prom. 200 95,12', 'Prom. 50 101,30', 'Bandas 90,10 – 110,20', 'Vol.']) expect(texto(montado.contenedor)).toContain(k)
    await montado.desmontar()
    // Sin lugar, corta; y mirando un día, entera igual.
    montado = await montar(fila({ lugar: 150 }))
    expect(texto(montado.contenedor)).not.toContain('Ap.')
    expect(texto(montado.contenedor)).toContain('Cierre 102,45')
    await montado.desmontar()
    montado = await montar(fila({ lugar: 150, mirando: true }))
    expect(texto(montado.contenedor)).toContain('Ap. 101,20')
    expect(texto(montado.contenedor)).toContain('Prom. 200')
  })

  it('angosto va corta aunque le sobre lugar', async () => {
    montado = await montar(fila({ lugar: 2000, angosto: true }))
    expect(texto(montado.contenedor)).not.toContain('Ap.')
    expect(texto(montado.contenedor)).not.toContain('Prom. 200')
  })

  it('la cuenta a ojo nunca da menos que lo medido en el navegador (09/12, GGAL en dólares)', () => {
    // El renglón de los precios midió 296 px; el de las líneas, 259 (dos con rayita).
    expect(anchoDeLaFila(['Ap. 3,05', 'Máx. 3,07', 'Mín. 2,93', 'Cierre 2,94', '−0,05 (−1,5%)'], 8)).toBeGreaterThanOrEqual(296)
    expect(anchoDeLaFila(['Prom. 200 4,59', 'Prom. 50 3,53', 'Vol. 562,9 k'], 10) + 2 * 12).toBeGreaterThanOrEqual(259)
  })
})
