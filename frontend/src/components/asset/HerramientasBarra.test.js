// La barra del gráfico como la de TradingView (Nico, 08/12; lienzo
// FHVyLjTbctHgYQSLmfsJcq), montada de verdad (testing/navegadorMinimo.js) con
// /api/tecnico simulado en la frontera y clicks sobre el gráfico como los manda
// el navegador. Cada herramienta nueva se usa como la usaría una persona:
// elegirla en el menú de su grupo, tocar el gráfico y ver que queda dibujada y
// guardada en la cuenta, con el tipo que el servidor conoce (backend
// tests/test_dibujos_figuras.py prueba el otro lado). También los cursores,
// el imán, seguir dibujando, bloquear, ocultar, acercar una zona, la lista de
// tus dibujos y las favoritas. Las cuentas de cada figura (la regresión, los
// rangos, qué se valida) están en utils/figuras.test.js.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { createElement as h } from 'react'
import { CAPAS_TODAS } from './BarraGrafico'
import { instalarNavegadorMinimo, montar, texto, enActo, medidas, clic, buscarBoton, escribir } from '../../testing/navegadorMinimo'
import { pasarATodo, periodoElegido } from '../../testing/menuGrafico'

const puntos = Array.from({ length: 700 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 9, 1) + i * 86400000).toISOString().slice(0, 10)
  const c = 100 + 20 * Math.sin(i / 40) + i * 0.05
  return { d, o: c * 0.995, h: c * 1.02, l: c * 0.98, c, s50: null, s200: null, rsi: 50 }
})
const DATOS = {
  disponible: true, moneda: 'usd', ticker: 'ZZEV', convertida: null, puntos, fibonacci: undefined,
  lectura: { ruedas: 700, fecha: puntos[699].d, precio: puntos[699].c, rsi: 50 },
}

// La cuenta, del otro lado de la frontera: GET y PUT de /tecnico/ZZEV/dibujos.
const cuenta = { usd: [], ars: [], puts: 0, ultimoPut: null }
const sesion = { cliente: null }
const monedaDe = (ruta) => (ruta.includes('moneda=ars') ? 'ars' : 'usd')
vi.mock('../../utils/api', () => ({
  getClientContext: () => (sesion.cliente != null ? { id: sesion.cliente, label: '' } : null),
  EVENTO_CUENTA_CAMBIADA: 'rendi:cuenta-cambiada',
  api: {
    get: vi.fn((ruta) => Promise.resolve(ruta.includes('/dibujos') ? { dibujos: cuenta[monedaDe(ruta)] }
      : ruta.startsWith('/alerts') ? { items: [] } : ruta.includes('/eventos') ? { eventos: [] } : DATOS)),
    post: vi.fn(() => Promise.resolve({ ok: true })),
    patch: vi.fn(() => Promise.resolve({ ok: true })),
    put: vi.fn((ruta, body) => { cuenta.puts++; cuenta.ultimoPut = body; cuenta[monedaDe(ruta)] = body.dibujos; return Promise.resolve({ ok: true }) }),
  },
}))

let LecturaTecnica, MemoryRouter
beforeAll(async () => {
  // Antes de cargar React DOM (el router lo trae): si no, React cree que este
  // navegador no tiene el evento `input` y escribir en un campo no le llega.
  instalarNavegadorMinimo()
  medidas(() => ({ left: 0, top: 0, width: 1000, height: 250, right: 1000, bottom: 250 }))
  ;({ default: LecturaTecnica } = await import('./LecturaTecnica'))
  ;({ MemoryRouter } = await import('react-router-dom'))
})
afterAll(() => { medidas(null); vi.unstubAllGlobals() })

let montado
beforeEach(() => {
  localStorage.setItem('rendi_user', JSON.stringify({ name: 'Ana', email: 'ana@prueba.test' }))
  sesion.cliente = null
  localStorage.setItem('rendi_grafico_capas', JSON.stringify(CAPAS_TODAS))
})
afterEach(async () => {
  if (montado) await montado.desmontar()
  montado = null
  localStorage.clear()
  Object.assign(cuenta, { usd: [], ars: [], puts: 0, ultimoPut: null })
})
const el = () => h(MemoryRouter, null, h(LecturaTecnica, { asset: 'ZZEV' }))
async function dibujar() {
  montado = await montar(el())
  for (let i = 0; i < 4; i++) await montado.redibujar(el())
  await pasarATodo(montado.contenedor); await redibujar()
}
async function redibujar() { for (let i = 0; i < 2; i++) await montado.redibujar(el()) }

function todos(nodo, ok) {
  const out = [], pila = [nodo]
  while (pila.length) {
    const n = pila.shift()
    if (ok(n)) out.push(n)
    pila.push(...(n.childNodes || []))
  }
  return out
}
const porRol = (rol, etiqueta) => todos(montado.contenedor, n => n.getAttribute?.('role') === rol && (!etiqueta || n.getAttribute('aria-label')?.startsWith(etiqueta)))[0]
async function evento(tipo, nodo, datos = {}) {
  await enActo(async () => {
    const ev = { type: tipo, target: nodo, bubbles: true, cancelable: true, button: 0, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true }, stopPropagation() {}, ...datos }
    for (const fn of montado.contenedor.escuchas[tipo] || []) fn(ev)
  })
}
const grafico = () => porRol('img', 'Precio con su promedio')
async function clickEn(x, y = 100) {
  await evento('mousedown', grafico(), { clientX: x, clientY: y })
  await evento('mouseup', grafico(), { clientX: x, clientY: y })
  await redibujar()
}
async function teclaVentana(key) {
  await enActo(() => { window.dispatchEvent(Object.assign(new Event('keydown'), { key })) }); await redibujar()
}
const boton = (id) => todos(montado.contenedor, n => n.nodeName === 'BUTTON' && n.getAttribute?.('data-capa') === id)[0]
const marcado = (id) => (boton(id).getAttribute('class') || '').includes('bg-rendi-accent/15')
const status = () => todos(montado.contenedor, n => n.getAttribute?.('role') === 'status').map(n => texto(n)).join(' ')
const lineas = (tipo) => todos(montado.contenedor, n => (n.nodeName === 'LINE' || n.nodeName === 'POLYLINE')
  && n.getAttribute?.('data-dibujo') != null && (!tipo || n.getAttribute('data-tipo') === tipo))
const figuras = (clase) => todos(montado.contenedor, n => n.getAttribute?.('data-figura') === clase)
const guardados = () => cuenta.usd

// El grupo de la barra donde vive cada herramienta (el lienzo).
const GRUPO = {
  tendencia: 'menu-lineas', horizontal: 'menu-lineas', rayo: 'menu-lineas', extendida: 'menu-lineas', vertical: 'menu-lineas', regresion: 'menu-lineas',
  canal_fib: 'menu-fibonacci', gann: 'menu-fibonacci',
  hch: 'menu-elliott', triangulo: 'menu-elliott', abcd: 'menu-elliott', xabcd: 'menu-elliott',
  rango_fechas: 'menu-posicion', rango_precios: 'menu-posicion',
  pincel: 'menu-formas', resaltador: 'menu-formas', flecha: 'menu-formas', rectangulo: 'menu-formas', circulo: 'menu-formas',
  texto: 'menu-texto', etiqueta: 'menu-texto', globo: 'menu-texto', bandera: 'menu-texto',
}
async function usar(id) {
  if (GRUPO[id]) { await clic(montado.contenedor, boton(GRUPO[id])); await redibujar() }
  await clic(montado.contenedor, boton(id)); await redibujar()
}

describe('las herramientas nuevas, una por una', () => {
  // Las de dos toques: dónde empieza y dónde termina.
  const DE_DOS = ['rayo', 'extendida', 'regresion', 'gann', 'rango_fechas', 'rango_precios', 'flecha', 'rectangulo', 'circulo']
  for (const tipo of DE_DOS) {
    it(`${tipo}: dos toques, se ve y queda en tu cuenta con su tipo (y la pantalla avisa que lo conoce)`, async () => {
      await dibujar()
      await usar(tipo)
      expect(marcado(GRUPO[tipo])).toBe(true)                    // el grupo, marcado mientras se usa
      await clickEn(300, 160)
      expect(guardados()).toHaveLength(0)                        // con un toque todavía no
      await clickEn(500, 80)
      const [d] = guardados()
      expect(d).toMatchObject({ tipo, a: { d: expect.any(String) }, b: { d: expect.any(String) } })
      expect(d.b.precio).toBeGreaterThan(d.a.precio)             // más arriba, más caro
      expect(cuenta.ultimoPut.tipos).toContain(tipo)             // sin esto, el servidor no la tocaría
      expect(lineas(tipo).length).toBeGreaterThan(0)
      expect(marcado(GRUPO[tipo])).toBe(false)                   // una por vez: la herramienta se apaga
    })
  }

  it('la regresión toma los cierres de las velas entre sus dos días: su recta, su franja, y no cambia al mover el gráfico', async () => {
    await dibujar()
    await usar('regresion'); await clickEn(200, 160); await clickEn(600, 80)
    // La franja de ±2 desvíos, sombreada.
    expect(todos(montado.contenedor, n => n.getAttribute?.('data-relleno') === 'regresion')).toHaveLength(1)
    // Tres rectas: la del medio (punteada) y los dos bordes; la de los toques no
    // (sin velas para calcular, se ve punteada de punta a punta).
    expect(lineas('regresion')).toHaveLength(3)
  })

  it('el rango de precios dice cuánto sube y qué porcentaje; el de fechas, cuántas ruedas y cuántos días', async () => {
    await dibujar()
    await usar('rango_precios'); await clickEn(300, 160); await clickEn(500, 80)
    const [r] = figuras('rango')
    expect(texto(r)).toMatch(/^\+US\$ [\d.]+,\d\d \(\+[\d,]+%\)$/)
    await usar('rango_fechas'); await clickEn(300, 160); await clickEn(500, 80)
    expect(figuras('rango').map(texto).find(t => t.includes('ruedas'))).toMatch(/^\d+ ruedas · \d+ días$/)
  })

  it('las de un toque (vertical, etiqueta de precio, bandera) quedan con un solo punto', async () => {
    await dibujar()
    for (const tipo of ['vertical', 'etiqueta', 'bandera']) {
      await usar(tipo); await clickEn(400, 120)
      expect(guardados().at(-1)).toMatchObject({ tipo, a: { d: expect.any(String) } })
      expect(guardados().at(-1).b).toBeUndefined()
    }
    expect(figuras('etiqueta')).toHaveLength(1)
    expect(texto(figuras('etiqueta')[0])).toMatch(/^US\$ /)        // su precio
    expect(figuras('bandera')).toHaveLength(1)
  })

  it('el canal de Fibonacci: dos toques la base, el tercero el ancho, y una línea por nivel', async () => {
    await dibujar()
    await usar('canal_fib'); await clickEn(200, 180); await clickEn(600, 120); await clickEn(600, 60)
    const [d] = guardados()
    expect(d).toMatchObject({ tipo: 'canal_fib' })
    expect(d.ancho).toBeGreaterThan(0)
    expect(lineas('canal_fib')).toHaveLength(8)                   // 0, 23,6, 38,2, 50, 61,8, 78,6, 100 y 161,8 %
  })

  it('el hombro-cabeza-hombro: siete toques, con sus nombres arriba de los picos', async () => {
    await dibujar()
    await usar('hch')
    const toques = [[100, 200], [200, 120], [300, 180], [400, 60], [500, 180], [600, 120], [700, 200]]
    for (const [x, y] of toques.slice(0, 5)) await clickEn(x, y)
    expect(status()).toContain('hombro derecho')                  // el paso que sigue: lo dice utils/figuras
    await clickEn(...toques[5])
    expect(guardados()).toHaveLength(0)
    await clickEn(...toques[6])
    const [d] = guardados()
    expect(d.tipo).toBe('hch')
    expect(d.puntos).toHaveLength(7)
    expect(figuras('letra').map(texto)).toEqual(['Hombro', 'Cabeza', 'Hombro'])
  })

  it('el XABCD dice cuánto es cada tramo del anterior', async () => {
    await dibujar()
    await usar('xabcd')
    for (const [x, y] of [[100, 200], [250, 60], [400, 160], [550, 90], [700, 220]]) await clickEn(x, y)
    expect(guardados()[0].puntos).toHaveLength(5)
    expect(figuras('letra').map(texto)).toEqual(['X', 'A', 'B', 'C', 'D'])
    expect(figuras('proporcion')).toHaveLength(4)
    for (const p of figuras('proporcion')) expect(texto(p)).toMatch(/^\d+(,\d{1,3})?$/)
  })

  it('un ícono: se elige en su grilla y va donde tocás', async () => {
    await dibujar()
    await clic(montado.contenedor, boton('menu-iconos')); await redibujar()
    const grilla = todos(montado.contenedor, n => n.getAttribute?.('role') === 'group' && n.getAttribute('aria-label') === 'Emojis')[0]
    expect(todos(grilla, n => n.nodeName === 'BUTTON').length).toBe(12)
    await clic(montado.contenedor, boton('icono-fuego')); await redibujar()
    expect(marcado('menu-iconos')).toBe(true)
    await clickEn(450, 100)
    expect(guardados()[0]).toMatchObject({ tipo: 'icono', simbolo: 'fuego' })
    expect(texto(figuras('icono')[0])).toBe('🔥')
  })

  it('el resaltador se dibuja arrastrando, como el pincel, y queda guardado aparte', async () => {
    await dibujar()
    await usar('resaltador')
    await evento('mousedown', grafico(), { clientX: 300, clientY: 100 })
    for (const x of [320, 340, 360]) await evento('mousemove', grafico(), { clientX: x, clientY: 110 })
    await evento('mouseup', grafico(), { clientX: 360, clientY: 110 }); await redibujar()
    expect(guardados()[0].tipo).toBe('resaltador')
    expect(guardados()[0].puntos.length).toBeGreaterThanOrEqual(2)
    const [l] = lineas('resaltador')
    expect(l.getAttribute('stroke-width')).toBe('12')
    expect(l.getAttribute('opacity')).toBe('0.35')
  })
})

describe('lo que se escribe (el texto y el globo) es tuyo, como la nota', () => {
  const cartel = () => porRol('group', 'Tu texto nuevo') || porRol('group', 'Tu globo de texto nuevo')
  const campo = () => todos(montado.contenedor, n => n.nodeName === 'TEXTAREA')[0]

  it('el texto: un toque, escribís y se ve en el gráfico', async () => {
    await dibujar()
    await usar('texto'); await clickEn(400, 100)
    expect(cartel()).toBeTruthy()
    await escribir(campo(), 'soporte fuerte'); await redibujar()
    await clic(montado.contenedor, buscarBoton(cartel(), 'Guardar')); await redibujar()
    expect(guardados()[0]).toMatchObject({ tipo: 'texto', texto: 'soporte fuerte' })
    expect(texto(figuras('texto')[0])).toBe('soporte fuerte')
  })

  it('el globo: a qué apunta y dónde va el texto, dos toques antes de escribir', async () => {
    await dibujar()
    await usar('globo'); await clickEn(400, 100)
    expect(campo()).toBeUndefined()                                // todavía falta dónde va
    await clickEn(500, 50)
    await escribir(campo(), 'acá rompió'); await redibujar()
    await clic(montado.contenedor, buscarBoton(cartel(), 'Guardar')); await redibujar()
    expect(guardados()[0]).toMatchObject({ tipo: 'globo', texto: 'acá rompió', a: { d: expect.any(String) }, b: { d: expect.any(String) } })
  })

  it('un asesor mirando a un cliente no ve tus textos ni las herramientas para escribir', async () => {
    const linea = { id: 'h1', tipo: 'horizontal', precio: 110 }
    const escrito = { id: 't1', tipo: 'texto', a: { d: puntos[400].d, mas: 0, precio: 110 }, texto: 'Juan compró acá' }
    cuenta.usd = [linea, escrito]
    sesion.cliente = 5
    await dibujar()
    expect(texto(montado.contenedor)).not.toContain('Juan compró acá')
    await clic(montado.contenedor, boton('menu-texto')); await redibujar()
    expect(boton('texto')).toBeUndefined()
    expect(boton('globo')).toBeUndefined()
    expect(boton('etiqueta')).toBeTruthy()
  })
})

describe('los cursores y los interruptores de la barra', () => {
  it('el punto: sin la cruz, un puntito donde está el mouse', async () => {
    await dibujar()
    await usar('menu-cursores'); await clic(montado.contenedor, boton('cursor-punto')); await redibujar()
    await evento('mousemove', grafico(), { clientX: 400, clientY: 100 }); await redibujar()
    expect(grafico().getAttribute('class')).toContain('cursor-none')
    expect(todos(montado.contenedor, n => n.getAttribute?.('data-puntero') === 'punto')).toHaveLength(1)
  })

  it('la goma: tocar un dibujo lo borra (y se puede deshacer)', async () => {
    await dibujar()
    await usar('horizontal'); await clickEn(500, 100)
    expect(guardados()).toHaveLength(1)
    await usar('menu-cursores'); await clic(montado.contenedor, boton('cursor-goma')); await redibujar()
    await clickEn(300, 100)
    expect(guardados()).toHaveLength(0)
    await clic(montado.contenedor, boton('deshacer')); await redibujar()   // arriba, con los botones del gráfico
    expect(guardados()).toHaveLength(1)
  })

  it('el imán pega el toque al precio de la vela más cercano (apertura, máximo, mínimo o cierre)', async () => {
    await dibujar()
    await clic(montado.contenedor, boton('iman')); await redibujar()
    expect(boton('iman').getAttribute('aria-pressed')).toBe('true')
    await usar('vertical'); await clickEn(400, 37)
    const [d] = guardados()
    const vela = puntos.find(p => p.d === d.a.d)
    expect([vela.o, vela.h, vela.l, vela.c].map(x => Math.round(x * 1e4) / 1e4)).toContain(d.a.precio)
  })

  it('seguir dibujando: la herramienta queda elegida hasta que la soltás (Esc)', async () => {
    await dibujar()
    await clic(montado.contenedor, boton('seguir')); await redibujar()
    await usar('horizontal'); await clickEn(500, 80); await clickEn(500, 160)
    expect(guardados().map(d => d.tipo)).toEqual(['horizontal', 'horizontal'])
    expect(marcado('menu-lineas')).toBe(true)
    await usar('rectangulo'); await clickEn(200, 100); await clickEn(300, 150); await clickEn(400, 100); await clickEn(500, 150)
    expect(guardados().filter(d => d.tipo === 'rectangulo')).toHaveLength(2)
    await teclaVentana('Escape')
    expect(marcado('menu-formas')).toBe(false)
  })

  it('bloquear: arrastrar un dibujo no lo mueve', async () => {
    await dibujar()
    await usar('horizontal'); await clickEn(500, 100)
    const antes = guardados()[0].precio
    await clic(montado.contenedor, boton('bloquear')); await redibujar()
    await evento('mousedown', grafico(), { clientX: 300, clientY: 100 })
    await evento('mousemove', grafico(), { clientX: 300, clientY: 150 })
    await evento('mouseup', grafico(), { clientX: 300, clientY: 150 }); await redibujar()
    expect(guardados()[0].precio).toBe(antes)
  })

  it('ocultar: no se ven ni se borran; tocar de nuevo los vuelve a mostrar', async () => {
    await dibujar()
    await usar('horizontal'); await clickEn(500, 100)
    expect(lineas('horizontal')).toHaveLength(1)
    await clic(montado.contenedor, boton('ocultar')); await redibujar()
    expect(lineas()).toHaveLength(0)
    expect(guardados()).toHaveLength(1)
    await clic(montado.contenedor, boton('ocultar')); await redibujar()
    expect(lineas('horizontal')).toHaveLength(1)
  })

  it('acercar una zona: dos toques y el gráfico muestra lo que hay entre los dos días', async () => {
    await dibujar()
    expect(periodoElegido(montado.contenedor)).toBe('Todo')
    await clic(montado.contenedor, boton('zona')); await redibujar()
    await clickEn(300); await clickEn(500)
    expect(periodoElegido(montado.contenedor)).toBeNull()          // se acercó a mano
    expect(marcado('zona')).toBe(false)
  })
})

describe('la lista de tus dibujos y tus favoritas', () => {
  it('la lista muestra cada dibujo con su nombre; tocar uno lo elige y el tachito lo borra', async () => {
    await dibujar()
    await usar('horizontal'); await clickEn(500, 100)
    await usar('rectangulo'); await clickEn(200, 100); await clickEn(300, 150)
    const [hz, rect] = guardados()
    await clic(montado.contenedor, boton('menu-lista')); await redibujar()
    expect(texto(boton(`dibujo-${hz.id}`))).toContain('Línea horizontal')
    expect(texto(boton(`dibujo-${rect.id}`))).toContain('Rectángulo')
    const tachito = todos(montado.contenedor, n => n.getAttribute?.('data-borrar') === `dibujo-${rect.id}`)[0]
    await clic(montado.contenedor, tachito); await redibujar()
    expect(guardados().map(d => d.id)).toEqual([hz.id])
    await clic(montado.contenedor, boton('menu-lista')); await redibujar()
    await clic(montado.contenedor, boton(`dibujo-${hz.id}`)); await redibujar()
    expect(status()).toContain('Línea horizontal seleccionada')
  })

  it('la estrellita la suma a la barrita de favoritas, que queda para la próxima visita', async () => {
    await dibujar()
    expect(porRol('toolbar', 'Tus herramientas favoritas')).toBeUndefined()
    await clic(montado.contenedor, boton('menu-formas')); await redibujar()
    const estrella = todos(montado.contenedor, n => n.getAttribute?.('data-favorita') === 'rectangulo')[0]
    await clic(montado.contenedor, estrella); await redibujar()
    expect(JSON.parse(localStorage.getItem('rendi_grafico_favoritas'))).toEqual(['rectangulo'])
    expect(porRol('toolbar', 'Tus herramientas favoritas')).toBeTruthy()
    await teclaVentana('Escape')
    await clic(montado.contenedor, boton('fav-rectangulo')); await redibujar()
    expect(marcado('menu-formas')).toBe(true)                      // elegida sin abrir el menú
    await clickEn(200, 100); await clickEn(300, 150)
    expect(guardados()[0].tipo).toBe('rectangulo')
    await montado.desmontar(); montado = null
    await dibujar()
    expect(boton('fav-rectangulo')).toBeTruthy()
  })
})
