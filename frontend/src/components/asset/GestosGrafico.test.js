// El dedo sobre el gráfico, en el gráfico de verdad (LecturaTecnica entero):
// Nico, 10/12, después de usar TradingView en el celular: «es mucho más
// cómodo, más dinámico; Rendi se siente trabado». Medido en el navegador:
//   · en la sección «Gráfico» un deslizamiento apenas en diagonal no movía
//     NADA (se tomaba como bajar una página que ahí no existe);
//   · al soltar, el gráfico se frenaba en seco (sin inercia).
// En la ficha y en Análisis técnico, deslizar para arriba o para abajo tiene
// que seguir bajando la página.
// Y el precio más alto y el más bajo de lo que se ve, marcados en su vela.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { createElement as h } from 'react'
import { instalarNavegadorMinimo, montar, texto, enActo, medidas, clic, puntero } from '../../testing/navegadorMinimo'
import { pasarATodo } from '../../testing/menuGrafico'

const puntos = Array.from({ length: 700 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 9, 1) + i * 86400000).toISOString().slice(0, 10)
  const c = 100 + 20 * Math.sin(i / 40) + i * 0.05
  return { d, o: c, h: c * 1.01, l: c * 0.99, c, s50: null, s200: null, rsi: 50 }
})
let DATOS = {
  disponible: true, moneda: 'usd', ticker: 'ZZGE', convertida: null, puntos, fibonacci: undefined,
  lectura: { ruedas: 700, fecha: puntos[699].d, precio: puntos[699].c, rsi: 50 },
}

vi.mock('../../utils/api', () => ({
  getClientContext: () => null,
  EVENTO_CUENTA_CAMBIADA: 'rendi:cuenta-cambiada',
  api: { get: vi.fn(() => Promise.resolve(DATOS)) } }))

let LecturaTecnica
beforeAll(async () => {
  instalarNavegadorMinimo()
  medidas(() => ({ left: 0, top: 0, width: 1000, height: 250, right: 1000, bottom: 250 }))
  ;({ default: LecturaTecnica } = await import('./LecturaTecnica'))
})
afterAll(() => { medidas(null); vi.unstubAllGlobals() })

let montado
afterEach(async () => {
  if (montado) await montado.desmontar()
  montado = null
  localStorage.clear()
})

// `pantallaEntera`: la sección «Gráfico» (sin página atrás). Sin eso, la ficha.
let props = {}
const el = () => h(LecturaTecnica, { asset: 'ZZGE', ...props })
// De entrada abre en el último año (hay lugar para moverse a los dos lados);
// `todo`: la historia entera.
async function dibujar(p = {}, { todo = false } = {}) {
  props = p
  montado = await montar(el())
  for (let i = 0; i < 4; i++) await montado.redibujar(el())
  if (todo) await pasarATodo(montado.contenedor)
  for (let i = 0; i < 2; i++) await montado.redibujar(el())
}
const buscar = (f) => {
  const pila = [montado.contenedor]
  while (pila.length) { const n = pila.shift(); if (f(n)) return n; pila.push(...(n.childNodes || [])) }
  return null
}
const todos = (f) => {
  const pila = [montado.contenedor], out = []
  while (pila.length) { const n = pila.shift(); if (f(n)) out.push(n); pila.push(...(n.childNodes || [])) }
  return out
}
const area = () => buscar(n => n.getAttribute?.('data-area-grafico') === 'grafico')
const fechas = () => buscar(n => n.getAttribute?.('title')?.startsWith('Arrastrá hacia los costados'))
// Lo que se ve en el tiempo: cada rótulo de la fila de fechas y dónde cae.
const vistaFechas = () => fechas().childNodes.filter(n => n.nodeName === 'SPAN').map(n => `${texto(n)}@${n.style.left}`).join(' ')
// El precio «a mano» (lo deja así arrastrar en vertical): el área recorta lo
// que queda afuera. El botón «Auto» no sirve para esto: aparece también con
// las fechas corridas.
const precioAMano = () => String(area().getAttribute('class')).includes('overflow-hidden')

let reloj = 0
async function dedo(tipo, x, y) {
  reloj += 16
  await enActo(async () => {
    const t = { clientX: x, clientY: y }
    const ev = { type: tipo, target: area(), bubbles: true, cancelable: true, timeStamp: reloj,
      touches: tipo === 'touchend' ? [] : [t], changedTouches: [t], preventDefault() {}, stopPropagation() {} }
    for (const fn of montado.contenedor.escuchas[tipo] || []) fn(ev)
  })
}
// Un deslizamiento de (x0, y0) a (x0 + dx, y0 + dy) en `pasos` movimientos.
// `quietoAlFinal`: el dedo se queda quieto antes de soltar (sin inercia).
async function deslizar({ dx = 0, dy = 0, pasos = 8, quietoAlFinal = true }) {
  const x0 = 500, y0 = 120
  await dedo('touchstart', x0, y0)
  for (let k = 1; k <= pasos; k++) await dedo('touchmove', x0 + (dx * k) / pasos, y0 + (dy * k) / pasos)
  if (quietoAlFinal) reloj += 300
  await dedo('touchend', x0 + dx, y0 + dy)
  for (let i = 0; i < 2; i++) await montado.redibujar(el())
}
const esperar = (ms) => enActo(() => new Promise(r => setTimeout(r, ms)))
// Los precios rotulados en la columna de la derecha (los números, en criollo).
const preciosDeLaEscala = () => todos(n => n.nodeName === 'SPAN' && n.parentNode?.getAttribute?.('data-columna-precios') != null)
  .map(n => parseFloat(texto(n).replace(/\./g, '').replace(',', '.'))).filter(Number.isFinite)
// Pellizcar para acercar: dos dedos que se separan, `veces` movimientos.
async function pellizcar(veces) {
  const dos = (a, b) => [{ clientX: a, clientY: 120 }, { clientX: b, clientY: 120 }]
  const enviar = (tipo, touches) => enActo(async () => {
    reloj += 16
    const ev = { type: tipo, target: area(), bubbles: true, cancelable: true, timeStamp: reloj,
      touches, changedTouches: touches, preventDefault() {}, stopPropagation() {} }
    for (const fn of montado.contenedor.escuchas[tipo] || []) fn(ev)
  })
  await enviar('touchstart', dos(450, 550))
  for (let k = 1; k <= veces; k++) await enviar('touchmove', dos(450 - 60 * k, 550 + 60 * k))
  await enviar('touchend', [])
  for (let i = 0; i < 2; i++) await montado.redibujar(el())
}

describe('el dedo sobre el gráfico', () => {
  it('en la sección «Gráfico», deslizar en diagonal mueve el tiempo y el precio (antes no movía nada)', async () => {
    await dibujar({ pantallaEntera: true })
    expect(String(area().getAttribute('class'))).toContain('touch-none')
    const antes = vistaFechas()
    expect(precioAMano()).toBe(false)
    await deslizar({ dx: -60, dy: 90 })
    expect(vistaFechas()).not.toBe(antes)
    expect(precioAMano()).toBe(true)
  })

  it('el pulgar inclinado (35°) mueve sólo el tiempo: al acercar, la escala se acomoda a lo que se ve', async () => {
    // Como NFLX en la captura de Nico (10/12): la historia arranca muy abajo
    // (16 en 2022) y lo reciente está arriba (56 a 134). En «Todo» la escala
    // va de 0 a 140, y está bien; pero si el deslizamiento la dejaba fija, al
    // acercar a lo reciente las velas quedaban apretadas arriba y abajo,
    // de 0 a 50, no había nada.
    const original = DATOS
    const historia = Array.from({ length: 700 }, (_, i) => {
      const d = new Date(Date.UTC(2024, 9, 1) + i * 86400000).toISOString().slice(0, 10)
      const c = i < 350 ? 16 + i * 0.1 : 100 + 20 * Math.sin(i / 30)
      return { d, o: c, h: c * 1.01, l: c * 0.99, c, s50: null, s200: null, rsi: 50 }
    })
    DATOS = { ...original, puntos: historia, lectura: { ...original.lectura, fecha: historia[699].d, precio: historia[699].c } }
    try {
      await dibujar({ pantallaEntera: true }, { todo: true })
      expect(Math.min(...preciosDeLaEscala())).toBeLessThan(40)       // «Todo»: hasta abajo, bien
      await deslizar({ dx: -150, dy: 105 })                            // 35°: como desliza el pulgar
      expect(precioAMano()).toBe(false)
      await pellizcar(4)                                               // acercar a lo reciente
      expect(Math.min(...preciosDeLaEscala())).toBeGreaterThan(60)     // la escala siguió a lo que se ve
    } finally { DATOS = original }
  })

  it('en la sección, de costado mueve sólo el tiempo: la escala de precios sigue automática', async () => {
    await dibujar({ pantallaEntera: true })
    const antes = vistaFechas()
    await deslizar({ dx: -200, dy: 12 })
    expect(vistaFechas()).not.toBe(antes)
    expect(precioAMano()).toBe(false)
  })

  it('en la ficha, el mismo deslizamiento en diagonal es bajar la página: el gráfico no se mueve', async () => {
    await dibujar()
    expect(String(area().getAttribute('class'))).toContain('touch-pan-y')
    const antes = vistaFechas()
    await deslizar({ dx: -60, dy: 90 })
    expect(vistaFechas()).toBe(antes)
    expect(precioAMano()).toBe(false)
  })

  it('soltar deslizando rápido: el gráfico sigue andando y se frena solo', async () => {
    await dibujar({ pantallaEntera: true })
    await deslizar({ dx: 120, pasos: 4, quietoAlFinal: false })     // 120 px en 64 ms: 1,9 px/ms
    const alSoltar = vistaFechas()
    await esperar(1500)
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    const despues = vistaFechas()
    expect(despues).not.toBe(alSoltar)
    // Y se frenó: un rato después ya no se mueve.
    await esperar(600)
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    expect(vistaFechas()).toBe(despues)
  })

  it('soltar con el dedo quieto: el gráfico se queda donde lo dejaste', async () => {
    await dibujar({ pantallaEntera: true })
    await deslizar({ dx: 120, pasos: 4, quietoAlFinal: true })
    const alSoltar = vistaFechas()
    await esperar(800)
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    expect(vistaFechas()).toBe(alSoltar)
  })

  it('el gráfico sigue al dedo: muchos movimientos chicos llegan al mismo lugar que uno grande', async () => {
    // Antes, lo que no llegaba a una vela en cada movimiento se tiraba y el
    // gráfico se iba quedando atrás del dedo.
    await dibujar({ pantallaEntera: true })
    await deslizar({ dx: 300, pasos: 1 })
    const deUnaVez = vistaFechas()
    await montado.desmontar(); montado = null; localStorage.clear()
    await dibujar({ pantallaEntera: true })
    await deslizar({ dx: 300, pasos: 20 })
    expect(vistaFechas()).toBe(deUnaVez)
  })

  it('dos movimientos antes de que se vuelva a dibujar no se pisan', async () => {
    // La inercia y un dedo rápido pueden mandar dos antes del próximo dibujo:
    // cada uno tiene que partir de donde dejó el anterior.
    await dibujar({ pantallaEntera: true })
    await deslizar({ dx: 400, pasos: 2 })
    const separados = vistaFechas()
    await montado.desmontar(); montado = null; localStorage.clear()
    await dibujar({ pantallaEntera: true })
    await dedo('touchstart', 500, 120)
    await enActo(async () => {
      for (const [tipo, x] of [['touchmove', 700], ['touchmove', 900]]) {
        reloj += 16
        const t = { clientX: x, clientY: 120 }
        const ev = { type: tipo, target: area(), bubbles: true, cancelable: true, timeStamp: reloj,
          touches: [t], changedTouches: [t], preventDefault() {}, stopPropagation() {} }
        for (const fn of montado.contenedor.escuchas[tipo] || []) fn(ev)
      }
    })
    reloj += 300
    await dedo('touchend', 900, 120)
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    expect(vistaFechas()).toBe(separados)
  })

  it('tocar mientras sigue andando lo frena', async () => {
    await dibujar({ pantallaEntera: true })
    await deslizar({ dx: 120, pasos: 4, quietoAlFinal: false })
    await dedo('touchstart', 500, 120)
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    const tocado = vistaFechas()
    await esperar(600)
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    expect(vistaFechas()).toBe(tocado)
    await dedo('touchend', 500, 120)
  })

  it('«Auto» mientras sigue andando: vuelve a lo de siempre y se queda ahí', async () => {
    await dibujar({ pantallaEntera: true })
    const deEntrada = vistaFechas()
    await deslizar({ dx: 120, pasos: 4, quietoAlFinal: false })
    const auto = buscar(n => n.getAttribute?.('data-capa') === 'automatico')
    expect(auto, 'después de mover las fechas aparece «Auto»').toBeTruthy()
    await enActo(() => clic(montado.contenedor, auto))
    await esperar(800)
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    expect(vistaFechas()).toBe(deEntrada)
  })
})

describe('la cuadrícula del fondo (Nico, 10/12: «los rectángulos que tiene TV de fondo»)', () => {
  it('una línea parada en cada fecha de abajo, justo donde está la fecha, y siguen al mover el gráfico', async () => {
    await dibujar({ pantallaEntera: true })
    const comparar = () => {
      const svg = buscar(n => String(n.nodeName).toLowerCase() === 'svg' && (n.childNodes || []).some(c => c.getAttribute?.('data-grilla') === 'precio'))
      const ancho = Number(String(svg.getAttribute('viewBox')).split(' ')[2])
      const lineas = svg.childNodes.filter(c => c.getAttribute?.('data-grilla') === 'fecha')
        .map(c => `${Math.round((Number(c.getAttribute('x1')) / ancho) * 1000) / 10}`)
      const rotulos = fechas().childNodes.filter(n => n.nodeName === 'SPAN' && n.getAttribute('data-mira') == null)
        .map(n => `${Math.round(parseFloat(n.style.left) * 10) / 10}`)
      expect(rotulos.length).toBeGreaterThan(2)
      expect(lineas).toEqual(rotulos)
      // Y las de los precios siguen estando.
      expect(svg.childNodes.filter(c => c.getAttribute?.('data-grilla') === 'precio').length).toBeGreaterThan(2)
    }
    comparar()
    await pasarATodo(montado.contenedor)
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    comparar()
  })
})

describe('arrastrar no selecciona la página (Nico, 10/12, en Safari: «se me selecciona todo»)', () => {
  const pagina = () => document.documentElement.style
  const columna = () => buscar(n => n.getAttribute?.('data-columna-precios') != null)

  it('la columna de precios y la fila de fechas: mientras arrastrás, nada se selecciona; al soltar, vuelve', async () => {
    await dibujar({ pantallaEntera: true })
    for (const [nombre, manija] of [['columna de precios', columna()], ['fila de fechas', fechas()]]) {
      expect(pagina().userSelect || '', nombre).toBe('')
      await puntero('pointerdown', manija, { clientX: 990, clientY: 100 })
      expect(pagina().userSelect, nombre).toBe('none')
      await puntero('pointermove', manija, { clientX: 990, clientY: 180 })
      expect(pagina().userSelect, nombre).toBe('none')
      await puntero('pointerup', manija, { clientX: 990, clientY: 180 })
      expect(pagina().userSelect || '', nombre).toBe('')
    }
  })

  it('arrastrar el gráfico con el mouse, igual (vuelve cuando el mouse se suelta, donde sea)', async () => {
    await dibujar({ pantallaEntera: true })
    await enActo(async () => {
      const ev = { type: 'mousedown', target: area(), bubbles: true, cancelable: true, button: 0, clientX: 500, clientY: 120,
        preventDefault() {}, stopPropagation() {} }
      for (const fn of montado.contenedor.escuchas.mousedown || []) fn(ev)
    })
    expect(pagina().userSelect).toBe('none')
    // En el navegador el mouseup sube hasta la ventana aunque se suelte afuera del gráfico.
    await enActo(async () => { window.dispatchEvent(new Event('mouseup')) })
    expect(pagina().userSelect || '').toBe('')
  })
})

describe('el precio más alto y el más bajo de lo que se ve', () => {
  it('marcados en su vela, con el precio, y se mueven con lo que se ve', async () => {
    await dibujar({ pantallaEntera: true }, { todo: true })
    const extremos = () => Object.fromEntries(todos(n => n.getAttribute?.('data-extremo'))
      .map(n => [n.getAttribute('data-extremo'), { texto: texto(n), left: n.style.left }]))
    const a = extremos()
    expect(Object.keys(a).sort()).toEqual(['alto', 'bajo'])
    // «Todo»: el más alto es la mecha más alta de toda la serie; el más bajo, la más baja.
    const max = Math.max(...puntos.map(p => p.h)), min = Math.min(...puntos.map(p => p.l))
    const num = (t) => Number(t.replace(/\./g, '').replace(',', '.'))
    expect(num(a.alto.texto)).toBeCloseTo(max, 1)
    expect(num(a.bajo.texto)).toBeCloseTo(min, 1)
    // Corriendo el gráfico hacia adelante, el principio de la historia (donde
    // está el más bajo) sale de la vista: los marcados cambian.
    await deslizar({ dx: -500 })
    expect(extremos()).not.toEqual(a)
  })
})
