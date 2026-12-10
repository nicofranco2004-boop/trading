// La barra de herramientas del gráfico (BarraGrafico.jsx) montada de verdad en
// la lectura técnica (testing/navegadorMinimo.js), con /api/tecnico simulado
// en la frontera (utils/api). Lo que se prueba es lo que ve la persona:
//   · todo prendido de entrada, Fibonacci y Elliott incluidos (Nico, 24/10);
//   · cada botón saca SU capa del gráfico y la vuelve a poner;
//   · lo que se apaga se recuerda al volver (otro montaje = otra visita);
//   · «Volver a lo de fábrica» prende todo y olvida lo guardado;
//   · con el almacenamiento bloqueado o un valor roto, todo prendido y sin romperse.
// Los botones sin datos (sin volumen, sin conteo, sin compras) están en
// LecturaTecnica.test.js, CapaElliott.test.js y CapaFibonacci.test.js.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach, beforeEach } from 'vitest'
import { CAPAS_DE_FABRICA, CAPAS_TODAS } from './BarraGrafico'
import { createElement as h } from 'react'
import { instalarNavegadorMinimo, montar, texto, clic, medidas, enActo } from '../../testing/navegadorMinimo'
import { abrirIndicadores } from '../../testing/panelIndicadores'
import { GROSOR } from '../../utils/velasNitidas'
import { barrasDibujadas } from '../../testing/velasDelGrafico'

const puntos = Array.from({ length: 300 }, (_, i) => {
  const d = new Date(Date.UTC(2025, 9, 1) + i * 86400000).toISOString().slice(0, 10)
  const c = i < 180 ? 100 + i * 0.4 : 172 - (i - 180) * 0.25
  return {
    d, o: c, h: c * 1.01, l: c * 0.99, c, s50: c * 0.98, s200: c * 0.95, rsi: 50 + 10 * Math.sin(i / 9),
    v: 1000 + i, adx: 15 + (i % 20), squeeze: Math.sin(i / 7), squeeze_color: Math.sin(i / 7) > 0 ? 'verde_fuerte' : 'rojo_fuerte',
  }
})
const FIB = {
  disponible: true, n_pivote: 3, dir: 'suba',
  desde: { fecha: puntos[100].d, precio: 140 }, hasta: { fecha: puntos[180].d, precio: 172 },
  ruptura: { fecha: puntos[200].d, cierre: 167, nivel: 168, nivel_fecha: puntos[170].d },
  niveles: [0.236, 0.382, 0.5, 0.618, 0.786].map(n => ({ nivel: n, precio: 172 - n * 32 })),
  retroceso_hoy: 0.45, retroceso_maximo: { valor: 0.46, fecha: puntos[299].d }, entre: [0.382, 0.5],
}
const onda = (o, i, precio, tipo) => ({ onda: o, fecha: puntos[i].d, precio, tipo })
const ELL = {
  disponible: true, n_pivote: 3, alternativo: null,
  principal: {
    tipo: 'impulso', dir: 'suba', ahora: 'onda_5', confianza: 'media',
    ondas: [onda('0', 120, 148, 'pozo'), onda('1', 140, 156, 'pico'), onda('2', 150, 152, 'pozo'),
      onda('3', 170, 168, 'pico'), onda('4', 175, 164, 'pozo')],
    invalida: { precio: 156, lado: 'debajo', por: 'final_1' },
    pautas: [{ id: 'onda2', valor: 0.5, cumple: true }],
  },
}
const DATOS = {
  disponible: true, moneda: 'usd', ticker: 'ZZBH', convertida: null, puntos, fibonacci: FIB, elliott: ELL,
  lectura: { ruedas: 300, fecha: puntos[299].d, precio: puntos[299].c, rsi: 50 },
}
const EVENTOS = {
  eventos: [{ tipo: 'balance', fecha: puntos[250].d, momento: 'despues_del_cierre',
    reaccion: { desde: puntos[250].d, hasta: puntos[251].d, pct: -4.2, cuando: 'al_otro_dia' } }],
}

vi.mock('../../utils/api', () => ({
  // La copia de los dibujos es de la persona y la cuenta (utils/duenoDeLaPestana).
  getClientContext: () => null,
  EVENTO_CUENTA_CAMBIADA: 'rendi:cuenta-cambiada',
  api: { get: vi.fn((ruta) => Promise.resolve(ruta.includes('/eventos') ? EVENTOS : DATOS)) },
}))

let LecturaTecnica, almacenReal
beforeAll(async () => {
  instalarNavegadorMinimo()
  almacenReal = globalThis.localStorage
  ;({ default: LecturaTecnica } = await import('./LecturaTecnica'))
})
afterAll(() => { vi.unstubAllGlobals() })

// De fábrica el gráfico viene limpio (Nico, 29/10). Para probar cada capa,
// las pruebas arrancan con todas prendidas (lo guardado, como quien las prendió);
// las que prueban lo de fábrica lo borran primero (`deFabrica()`).
beforeEach(() => { localStorage.setItem('rendi_grafico_capas', JSON.stringify(CAPAS_TODAS)) })
const deFabrica = () => localStorage.removeItem('rendi_grafico_capas')
// Lo que viene de fábrica, para cada capa de la prueba: 'true' o 'false'.
const fabrica = (id) => String(!!CAPAS_DE_FABRICA[id])

let montado
afterEach(async () => {
  if (montado) await montado.desmontar()
  montado = null
  vi.stubGlobal('localStorage', almacenReal)
  localStorage.clear()
})

// Tenés el activo: una compra adentro del gráfico y un resultado (tu precio).
const props = { asset: 'ZZBH', pnlPctUsd: 0.1, lotes: [{ entry_date: puntos[260].d, quantity: 2 }] }
const el = () => h(LecturaTecnica, props)
async function dibujar() {
  montado = await montar(el())
  for (let i = 0; i < 4; i++) await montado.redibujar(el())
  // El panel «Indicadores» arranca cerrado (08/12): se abre como lo haría una persona.
  await abrirIndicadores(montado.contenedor)
  for (let i = 0; i < 2; i++) await montado.redibujar(el())
}
// Fibonacci y Elliott automáticos viven en el menú de su botón de la barra.
const MENU = { fib: 'menu-fibonacci', ell: 'menu-elliott' }
async function tocar(id) {
  if (MENU[id]) {
    await clic(montado.contenedor, boton(MENU[id]))
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
  }
  await clic(montado.contenedor, boton(id))
  for (let i = 0; i < 2; i++) await montado.redibujar(el())
}

function nodos(pred) {
  const out = []
  const pila = [montado.contenedor]
  while (pila.length) {
    const n = pila.shift()
    if (pred(n)) out.push(n)
    pila.push(...(n.childNodes || []))
  }
  return out
}
const attr = (n, k) => n.getAttribute?.(k)
const boton = (id) => nodos(n => n.nodeName === 'BUTTON' && attr(n, 'data-capa') === id)[0] || null
// Prendido o apagado: el ojito de la lista (aria-pressed) o, en un menú, la
// opción tildada (aria-checked: se abre, se lee y se cierra).
async function prendido(id) {
  if (!MENU[id]) return attr(boton(id), 'aria-pressed')
  await clic(montado.contenedor, boton(MENU[id]))
  for (let i = 0; i < 2; i++) await montado.redibujar(el())
  const v = attr(boton(id), 'aria-checked')
  await clic(montado.contenedor, boton(MENU[id]))
  for (let i = 0; i < 2; i++) await montado.redibujar(el())
  return v
}

// Cómo se reconoce cada capa en el gráfico dibujado.
const SE_VE = {
  vol: () => barrasDibujadas(montado.contenedor).some(b => attr(b.figura, 'fill-opacity') === '0.2'),
  s200: () => nodos(n => n.nodeName === 'PATH' && attr(n, 'stroke') === 'rgb(var(--rendi-accent))' && attr(n, 'stroke-width') === String(GROSOR.s200)).length > 0,
  s50: () => nodos(n => n.nodeName === 'PATH' && attr(n, 'stroke') === 'rgb(var(--cat-orange))' && attr(n, 'stroke-width') === String(GROSOR.s50)).length > 0,
  fib: () => texto(montado.contenedor).includes('Pico · US$ 172,00'),
  ell: () => texto(montado.contenedor).includes('El conteo dejaría de valer · US$ 156,00'),
  rsi: () => nodos(n => n.nodeName === 'SVG' && attr(n, 'viewBox') === '0 0 1000 64').length > 0,
  fuerza: () => nodos(n => n.nodeName === 'SVG' && attr(n, 'viewBox') === '0 0 1000 56').length > 0,
  eventos: () => nodos(n => attr(n, 'role') === 'group' && attr(n, 'aria-label') === 'Balances y dividendos').length > 0,
  marcas: () => nodos(n => (attr(n, 'title') || '').startsWith('Compraste el')).length > 0,
  prom: () => nodos(n => n.nodeName === 'LINE' && attr(n, 'stroke-dasharray') === '6 5').length > 0,
}
const CAPAS = Object.keys(SE_VE)

describe('la barra de herramientas del gráfico', () => {
  it('de entrada, la vista limpia: precio, promedio de 200 y volumen; lo demás a un toque (Nico, 29/10)', async () => {
    deFabrica()
    await dibujar()
    expect(CAPAS.filter(id => CAPAS_DE_FABRICA[id])).toEqual(['vol', 's200'])
    for (const id of CAPAS) {
      expect(await prendido(id), id).toBe(fabrica(id))
      expect(SE_VE[id](), id).toBe(!!CAPAS_DE_FABRICA[id])
    }
    // Velas de entrada (Nico, 02/11: TIPO_DE_FABRICA), para quien nunca eligió.
    expect(await prendido('velas')).toBe('true')
    expect(await prendido('linea')).toBe('false')
    expect(await prendido('medir')).toBe('false')     // medir es una herramienta: se prende para usarla
    // La leyenda de chips de abajo ya no está: un solo lugar para prender cada cosa.
    expect(nodos(n => attr(n, 'aria-label') === 'Qué líneas mostrar')).toHaveLength(0)
    expect(nodos(n => attr(n, 'role') === 'toolbar' && attr(n, 'aria-label') === 'Herramientas del gráfico')).toHaveLength(1)
  })

  for (const id of CAPAS) {
    it(`«${id}»: el botón saca su capa y la vuelve a poner, sin tocar las otras`, async () => {
      await dibujar()
      await tocar(id)
      expect(await prendido(id)).toBe('false')
      expect(SE_VE[id]()).toBe(false)
      for (const otra of CAPAS.filter(k => k !== id)) expect(SE_VE[otra](), `${otra} al apagar ${id}`).toBe(true)
      await tocar(id)
      expect(await prendido(id)).toBe('true')
      expect(SE_VE[id]()).toBe(true)
    })
  }

  it('cada botón tiene su nombre (para el lector de pantalla y, en compu, en el globo; a la vista no: sólo el ícono)', async () => {
    await dibujar()
    const nombres = {
      linea: 'Línea', velas: 'Velas', vol: 'Volumen', s200: 'Promedio 200 días', s50: 'Promedio 50 días',
      'menu-fibonacci': 'Fibonacci y Gann', 'menu-elliott': 'Patrones', rsi: 'RSI', fuerza: 'Fuerza de la tendencia',
      eventos: 'Balances y dividendos', marcas: 'Tus compras y ventas', prom: 'Tu precio promedio',
      medir: 'Medir entre dos puntos', fabrica: 'Volver a lo de fábrica',
    }
    for (const [id, nombre] of Object.entries(nombres)) expect(texto(boton(id)), id).toContain(nombre)
    expect(texto(boton('vol'))).toContain('Ocultar Volumen')
    await tocar('vol')
    expect(texto(boton('vol'))).toContain('Mostrar Volumen')
  })

  it('lo que se apaga se recuerda al volver', async () => {
    await dibujar()
    await tocar('vol')
    await tocar('ell')
    await tocar('linea')                        // eligió línea a propósito (lo de fábrica son velas)
    expect(JSON.parse(localStorage.getItem('rendi_grafico_capas'))).toMatchObject({ vol: false, ell: false, fib: true })
    expect(localStorage.getItem('rendi_grafico_tipo')).toBe('linea')
    await montado.desmontar()
    await dibujar()                             // otra visita a la ficha
    expect(await prendido('vol')).toBe('false')
    expect(await prendido('ell')).toBe('false')
    expect(await prendido('fib')).toBe('true')
    expect(await prendido('linea')).toBe('true')
    expect(await prendido('velas')).toBe('false')
    expect(SE_VE.vol()).toBe(false)
    expect(SE_VE.ell()).toBe(false)
    expect(SE_VE.fib()).toBe(true)
  })

  it('«Volver a lo de fábrica» vuelve a la vista limpia, a las velas y olvida lo guardado', async () => {
    await dibujar()
    for (const id of ['vol', 'fib', 'ell', 'rsi', 'prom']) await tocar(id)
    await tocar('linea')
    await tocar('medir')
    // Con una herramienta prendida la lista se pliega sola (D1): se abre a mano.
    await clic(montado.contenedor, nodos(n => n.nodeName === 'BUTTON' && attr(n, 'aria-expanded') != null && texto(n).startsWith('Indicadores'))[0])
    for (let i = 0; i < 2; i++) await montado.redibujar(el())
    expect(attr(boton('fabrica'), 'disabled')).toBeNull()
    await tocar('fabrica')
    for (const id of CAPAS) {
      expect(await prendido(id), id).toBe(fabrica(id))
      expect(SE_VE[id](), id).toBe(!!CAPAS_DE_FABRICA[id])
    }
    expect(await prendido('velas')).toBe('true')
    expect(await prendido('linea')).toBe('false')
    expect(await prendido('medir')).toBe('false')
    expect(localStorage.getItem('rendi_grafico_capas')).toBeNull()
    expect(localStorage.getItem('rendi_grafico_tipo')).toBeNull()
    expect(attr(boton('fabrica'), 'disabled')).not.toBeNull()   // ya está todo como viene
    await montado.desmontar()
    await dibujar()
    for (const id of CAPAS) expect(await prendido(id), id).toBe(fabrica(id))
    expect(await prendido('velas')).toBe('true')
  })

  it('medir es una herramienta: se prende, se usa y se apaga; no hay botón de agrandar (siempre ampliado)', async () => {
    await dibujar()
    await tocar('medir')
    expect(await prendido('medir')).toBe('true')
    expect(texto(montado.contenedor)).toContain('Tocá cualquier punto del gráfico para empezar a medir')
    await tocar('medir')
    expect(texto(montado.contenedor)).not.toContain('Tocá cualquier punto del gráfico')
    expect(boton('grande')).toBeNull()
    // Medir no se guarda: la próxima vez el gráfico arranca normal.
    expect(JSON.parse(localStorage.getItem('rendi_grafico_capas'))).toEqual(CAPAS_TODAS)
  })

  it('con el almacenamiento bloqueado (modo privado): lo de fábrica y los botones andan igual', async () => {
    const roto = () => { throw new Error('SecurityError') }
    vi.stubGlobal('localStorage', { getItem: roto, setItem: roto, removeItem: roto, clear: () => {} })
    await dibujar()
    for (const id of CAPAS) expect(await prendido(id), id).toBe(fabrica(id))
    await tocar('vol')
    expect(SE_VE.vol()).toBe(false)
    await tocar('rsi')
    expect(SE_VE.rsi()).toBe(true)
    await tocar('fabrica')
    expect(SE_VE.vol()).toBe(true)
    expect(SE_VE.rsi()).toBe(false)
  })

  it('un valor guardado roto o de otra versión: lo de fábrica, y cuenta sólo lo que se entiende', async () => {
    localStorage.setItem('rendi_grafico_capas', '{esto no es json')
    await dibujar()
    for (const id of CAPAS) expect(await prendido(id), id).toBe(fabrica(id))
    await montado.desmontar()
    // Sólo cuenta un sí/no de una capa conocida: lo demás, de fábrica.
    localStorage.setItem('rendi_grafico_capas', JSON.stringify({ vol: false, rsi: true, ell: 'true', capaQueYaNoExiste: true }))
    await dibujar()
    expect(await prendido('vol')).toBe('false')
    expect(await prendido('rsi')).toBe('true')
    for (const id of CAPAS.filter(k => k !== 'vol' && k !== 'rsi')) expect(await prendido(id), id).toBe(fabrica(id))
  })

  it('rótulos de capas distintas que se pisan: se esconde el menos importante, no la capa', async () => {
    // Todos los rótulos en el mismo lugar (el peor caso): quedan sólo los de
    // más prioridad, los números de las ondas; los niveles del Fibonacci y la
    // raya de Elliott se esconden, pero sus rayas siguen dibujadas.
    medidas(n => (n.getAttribute('data-rotulo') != null ? { left: 100, top: 50, width: 80, height: 14 } : null))
    try {
      await dibujar()
      const rotulos = () => nodos(n => attr(n, 'data-rotulo') != null)
      const visibles = () => rotulos().filter(n => attr(n, 'data-tapado') == null).map(n => texto(n))
      const tapados = () => rotulos().filter(n => attr(n, 'data-tapado') != null)
      expect(visibles()).toEqual(['1'])                     // la onda 1: la primera de más prioridad
      expect(tapados().some(n => texto(n).startsWith('Pico ·'))).toBe(true)
      expect(tapados().every(n => n.style.visibility === 'hidden')).toBe(true)
      expect(SE_VE.fib()).toBe(true)                         // la capa sigue: el texto está, escondido
      // Sin Elliott, el Fibonacci recupera su rótulo de más arriba.
      await tocar('ell')
      expect(visibles()).toHaveLength(1)
      expect(visibles()[0]).toMatch(/·/)
      expect(tapados().every(n => attr(n, 'data-rotulo') === '4')).toBe(true)
    } finally {
      medidas(null)
    }
  })

  it('el Fibonacci y el conteo AUTOMÁTICOS también se eligen con la manito, y borrarlos los apaga (Nico, 28/10)', async () => {
    // El área del gráfico mide 1000 × 250 (lo demás, nada: no estorba).
    medidas(n => (attr(n, 'aria-label')?.startsWith('Precio con su promedio') ? { left: 0, top: 0, width: 1000, height: 250 } : null))
    const evento = (tipo, datos) => enActo(() => {
      const ev = { type: tipo, target: area(), bubbles: true, cancelable: true, button: 0, defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true }, stopPropagation() {}, ...datos }
      for (const fn of montado.contenedor.escuchas[tipo] || []) fn(ev)
    })
    const area = () => nodos(n => attr(n, 'aria-label')?.startsWith('Precio con su promedio'))[0]
    const otra = async () => { for (let i = 0; i < 2; i++) await montado.redibujar(el()) }
    const estado = () => nodos(n => attr(n, 'role') === 'status').map(n => texto(n)).join(' ')
    try {
      await dibujar()
      // La raya del «Pico» del Fibonacci: su altura, en píxeles, sale de su lugar en el dibujo.
      const pico = nodos(n => n.nodeName === 'SPAN' && texto(n).startsWith('Pico ·'))[0].parentNode
      const y = (parseFloat(pico.style.top) / 100) * 250
      await evento('mousemove', { clientX: 950, clientY: y + 3 }); await otra()
      expect(attr(area(), 'class')).toContain('cursor-pointer')
      await evento('mousedown', { clientX: 950, clientY: y + 3 }); await evento('mouseup', { clientX: 950, clientY: y + 3 }); await otra()
      expect(estado()).toContain('Fibonacci automático seleccionado.')
      expect(nodos(n => n.getAttribute?.('data-color') != null)).toEqual([])   // lo calculado no se pinta
      await clic(montado.contenedor, nodos(n => n.nodeName === 'BUTTON' && texto(n).includes('Borrar el Fibonacci automático'))[0]); await otra()
      expect(SE_VE.fib()).toBe(false)
      expect(await prendido('fib')).toBe('false')                 // borrado = apagado: se prende de nuevo desde su botón
      expect(SE_VE.ell()).toBe(true)                               // el conteo no se tocó
      // El conteo automático, igual: su raya de «El conteo dejaría de valer».
      const inv = nodos(n => n.nodeName === 'SPAN' && texto(n).startsWith('El conteo dejaría de valer'))[0].parentNode
      const yi = (parseFloat(inv.style.top) / 100) * 250
      await evento('mousedown', { clientX: 980, clientY: yi }); await evento('mouseup', { clientX: 980, clientY: yi }); await otra()
      expect(estado()).toContain('Conteo automático de Elliott seleccionado.')
      await enActo(() => { window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Delete' })) }); await otra()
      expect(SE_VE.ell()).toBe(false)
      expect(await prendido('ell')).toBe('false')
    } finally {
      medidas(null)
    }
  })
})

// El color de fondo, al pie del panel «Indicadores» (Nico, 10/12/2026: «opciones
// de color de fondo que no sea 100 % negro»). Cambia la caja del gráfico y
// queda guardado para la próxima vez.
describe('el color de fondo del gráfico', () => {
  const caja = () => nodos(n => attr(n, 'data-caja-grafico') != null)[0]
  const circulito = (id) => nodos(n => n.nodeName === 'BUTTON' && attr(n, 'data-fondo') === id)[0]
  const clasesDeLaCaja = () => attr(caja(), 'class').split(/\s+/)

  it('de fábrica, «Como Rendi»; elegir «Azul noche» cambia la caja y queda guardado al volver', async () => {
    await dibujar()
    expect(attr(caja(), 'data-fondo')).toBe('rendi')
    expect(clasesDeLaCaja()).toEqual(expect.arrayContaining(['bg-grafico-fondo', 'fondo-grafico-rendi']))
    expect(attr(circulito('rendi'), 'aria-checked')).toBe('true')
    // Cada circulito se pinta con su propio color (su clase), no con el elegido.
    expect(attr(circulito('violeta'), 'class')).toContain('fondo-grafico-violeta bg-grafico-fondo')

    await clic(montado.contenedor, circulito('azul'))
    expect(attr(caja(), 'data-fondo')).toBe('azul')
    expect(clasesDeLaCaja()).toContain('fondo-grafico-azul')
    expect(clasesDeLaCaja()).not.toContain('fondo-grafico-rendi')
    expect(attr(circulito('azul'), 'aria-checked')).toBe('true')
    expect(attr(circulito('rendi'), 'aria-checked')).toBe('false')
    expect(localStorage.getItem('rendi_grafico_fondo')).toBe('azul')

    await montado.desmontar()
    await dibujar()
    expect(attr(caja(), 'data-fondo')).toBe('azul')
  })

  it('«Volver a lo de fábrica» no toca el fondo: es un gusto, como el tema claro u oscuro', async () => {
    deFabrica()
    localStorage.setItem('rendi_grafico_fondo', 'grafito')
    await dibujar()
    await clic(montado.contenedor, circulito('grafito'))     // ya elegido: sigue
    await tocar('s200')                                       // algo distinto de fábrica
    await clic(montado.contenedor, boton('fabrica'))
    expect(attr(caja(), 'data-fondo')).toBe('grafito')
  })
})

// La barra parada al costado (Nico, 09/12/2026, «poné las herramientas al
// costado»: antes era una fila arriba del gráfico que le comía ~50 px de alto).
// En el celular, desde el 10/12 («armá lo de TV»), escondida detrás de un lápiz
// y flotando sobre el gráfico cuando se abre: como columna fija le quitaba 44 px
// de ancho al gráfico. En la compu, siempre a la vista, como antes.
describe('la barra de herramientas: al costado en la compu, detrás del lápiz en el celular', () => {
  const barraDeHerramientas = () => nodos(n => attr(n, 'role') === 'toolbar' && attr(n, 'aria-label') === 'Herramientas del gráfico')[0]
  const clasesDe = (n) => attr(n, 'class').split(/\s+/)

  it('va en columna sin depender del ancho, con botones de 44 px en el celular y 36 en la compu', async () => {
    await dibujar()
    const barra = barraDeHerramientas()
    const clases = clasesDe(barra)
    expect(clases).toContain('flex-col')
    expect(clases).toContain('absolute')
    expect(clases).toContain('overflow-y-auto')
    // Nada que la vuelva fila en algún ancho.
    expect(clases.some(c => /^(sm|md|lg):flex-col$/.test(c) || c === 'overflow-x-auto')).toBe(false)
    // En el celular la columna no ocupa lugar (flota); en la compu, 36 px.
    expect(clasesDe(barra.parentNode)).toEqual(expect.arrayContaining(['w-0', 'sm:w-9']))
    // Al lado del gráfico, no arriba: su fila no cambia de dirección en el celular.
    expect(clasesDe(barra.parentNode.parentNode)).not.toContain('flex-col')
    const unBoton = nodos(n => n.nodeName === 'BUTTON' && barra.childNodes.some(g => g.childNodes?.includes(n)))[0]
    expect(attr(unBoton, 'class')).toContain('h-11 w-11 sm:h-9 sm:w-9')
  })

  it('en el celular arranca escondida; el lápiz la muestra y la esconde; en la compu, siempre a la vista', async () => {
    await dibujar()
    const lapiz = () => boton('herramientas')
    // Escondida en el celular (`hidden`), a la vista desde `sm:`.
    expect(clasesDe(barraDeHerramientas())).toEqual(expect.arrayContaining(['hidden', 'sm:flex']))
    expect(attr(lapiz(), 'aria-expanded')).toBe('false')
    // El lápiz es sólo del celular.
    expect(clasesDe(lapiz())).toContain('sm:hidden')
    await clic(montado.contenedor, lapiz())
    expect(clasesDe(barraDeHerramientas())).toContain('flex')
    expect(clasesDe(barraDeHerramientas())).not.toContain('hidden')
    expect(attr(lapiz(), 'aria-expanded')).toBe('true')
    await clic(montado.contenedor, lapiz())
    expect(clasesDe(barraDeHerramientas())).toContain('hidden')
  })

  it('con una herramienta en uso, el lápiz se pinta aunque la barra esté escondida', async () => {
    await dibujar()
    const azul = () => clasesDe(boton('herramientas')).includes('text-rendi-accent')
    expect(azul()).toBe(false)
    await clic(montado.contenedor, boton('medir'))
    expect(attr(boton('herramientas'), 'aria-expanded')).toBe('false')
    expect(azul()).toBe(true)
  })

  it('el menú de un grupo se abre al costado del botón, sin salirse de un celular angosto', async () => {
    await dibujar()
    const anchoAntes = window.innerWidth
    window.innerWidth = 375
    medidas((n) => (attr(n, 'data-capa') === MENU.fib ? { left: 12, top: 300, width: 44, height: 44 } : null))
    try {
      await clic(montado.contenedor, boton(MENU.fib))
      const menu = nodos(n => attr(n, 'role') === 'menu')[0]
      // Al costado (56 + 8 = 64) entraría hasta 352; el menú mide 288: 375 − 288 − 8 = 79 como tope.
      expect(parseFloat(menu.style.left)).toBe(64)
      expect(parseFloat(menu.style.top)).toBe(300)
    } finally { window.innerWidth = anchoAntes; medidas() }
  })
})
