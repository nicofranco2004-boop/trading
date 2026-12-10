// Mejora 1 del lienzo del 08/12 (https://claude.ai/artifact/FHVyLjTbctHgYQSLmfsJcq):
// el panel «Indicadores» del gráfico dice qué marca hoy cada indicador, y con
// el mouse encima de uno apagado el gráfico lo dibuja «de prueba». Desde el
// mismo 08/12 es un panel de TARJETAS como el de Roxom (Nico: «armá la lista de
// indicadores en cuadrados»), cerrado de entrada.
// Montada de verdad en la lectura técnica (testing/navegadorMinimo.js), con
// /api/tecnico simulado en la frontera (utils/api), como BarraGrafico.test.js:
// el mismo camino que la ficha, de la respuesta del servidor al dibujo.
// Lo que se prueba:
//   · arranca cerrado, se abre con el botón y abrirlo no se guarda;
//   · cada tarjeta trae su dibujito con la MISMA serie que el gráfico;
//   · cada tarjeta dice lo MISMO que la tarjeta de abajo del gráfico (las
//     mismas funciones: utils/tecnico.js), prendida o no; sin datos, nada;
//   · con velas de horas no hay lectura (las líneas son de 200 velas de horas,
//     la lectura es del cierre diario);
//   · mouse encima de un indicador apagado → se dibuja, sin prenderlo; al
//     salir, se va;
//   · con el DEDO no: un toque no deja un indicador dibujado sin prender;
//   · tocar la tarjeta lo prende y corta la vista previa (y apagarlo con el
//     mouse encima, lo apaga de verdad);
//   · el aviso de la vista previa va ENCIMA del dibujito: no mueve nada (en la
//     lista de renglones, el aviso la ensanchaba y los ojitos se corrían);
//   · cerrar el panel con el mouse encima corta la vista previa.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { createElement as h } from 'react'
import { instalarNavegadorMinimo, montar, texto, clic, puntero, enActo } from '../../testing/navegadorMinimo'
import { tarjetas, tarjetaBandas, veredictoRsi, fmtAdx, tarjetaFuerza, fmtVolumen } from '../../utils/tecnico'
import { lecturasDeLaLista, verConPrevia, diaDeLaLectura } from '../../utils/lecturaDeLaLista'
import { abrirIndicadores, botonIndicadores, panelAbierto } from '../../testing/panelIndicadores'
import { GROSOR } from '../../utils/velasNitidas'

const puntos = Array.from({ length: 300 }, (_, i) => {
  const d = new Date(Date.UTC(2025, 9, 1) + i * 86400000).toISOString().slice(0, 10)
  const c = i < 180 ? 100 + i * 0.4 : 172 - (i - 180) * 0.25
  return {
    d, o: c, h: c * 1.01, l: c * 0.99, c, s50: c * 0.98, s200: c * 0.95, rsi: 50 + 10 * Math.sin(i / 9),
    bb_arriba: c * 1.04, bb_abajo: c * 0.96,
    v: 1000 + i, adx: 15 + (i % 20), squeeze: Math.sin(i / 7), squeeze_color: Math.sin(i / 7) > 0 ? 'verde_fuerte' : 'rojo_fuerte',
  }
})
// Lo que manda el servidor de hoy: arriba del promedio de 200, abajo del de 50,
// RSI 72 (subió muy rápido), ADX 28 empujando para arriba, en el medio de las bandas.
const LECTURA = {
  ruedas: 300, fecha: puntos[299].d, precio: puntos[299].c,
  tendencia: 'alcista', dist_media200: 8.43, pendiente_media200: 0.5,
  media50: 140, dist_media50: -2.31,
  rsi: 72.4, adx: 28.2, adx_pendiente: 0.4, squeeze: 1.2,
  bb_arriba: 150, bb_abajo: 130, bb_posicion: 0.5, bb_ancho_relativo: 1,
}
const DATOS = {
  disponible: true, moneda: 'usd', ticker: 'ZZBH', convertida: null, puntos, fibonacci: null, elliott: null,
  lectura: LECTURA,
}
const EVENTOS = {
  eventos: [{ tipo: 'balance', fecha: puntos[250].d, momento: 'despues_del_cierre',
    reaccion: { desde: puntos[250].d, hasta: puntos[251].d, pct: -4.2, cuando: 'al_otro_dia' } }],
}

let respuesta = DATOS
vi.mock('../../utils/api', async (original) => ({
  ...(await original()),
  api: { get: vi.fn((ruta) => Promise.resolve(ruta.includes('/eventos') ? EVENTOS : respuesta)) },
}))

let LecturaTecnica, almacenReal
beforeAll(async () => {
  instalarNavegadorMinimo()
  almacenReal = globalThis.localStorage
  ;({ default: LecturaTecnica } = await import('./LecturaTecnica'))
})
afterAll(() => { vi.unstubAllGlobals() })

let montado
afterEach(async () => {
  if (montado) await montado.desmontar()
  montado = null
  vi.stubGlobal('localStorage', almacenReal)
  localStorage.clear()
  respuesta = DATOS
})

// Tenés el activo: una compra adentro del gráfico y un resultado (tu precio).
const props = { asset: 'ZZBH', pnlPctUsd: 0.1, lotes: [{ entry_date: puntos[260].d, quantity: 2 }] }
const el = () => h(LecturaTecnica, props)
async function asentar() { for (let i = 0; i < 2; i++) await montado.redibujar(el()) }
// Montar y, salvo que se pida lo contrario, abrir el panel (arranca cerrado).
async function dibujar({ abrir = true } = {}) {
  montado = await montar(el())
  for (let i = 0; i < 4; i++) await montado.redibujar(el())
  if (abrir) { await abrirIndicadores(montado.contenedor); await asentar() }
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
const fila = (id) => nodos(n => n.nodeName === 'LI' && attr(n, 'data-fila') === id)[0] || null
const lectura = (id) => {
  const n = nodos(n => attr(n, 'data-lectura') === id)[0]
  return n ? texto(n).replace(/\s+/g, ' ').trim() : null
}
// El aviso «Vista previa» (arriba del dibujito de la tarjeta que se mira).
const avisos = () => nodos(n => attr(n, 'data-vista-previa') != null)
const cartel = () => {
  const n = avisos()[0]
  return n ? texto(n).replace(/\s+/g, ' ').trim() : null
}
// Adentro de la tarjeta de `id`.
function adentroDe(id, n) {
  for (let x = n; x; x = x.parentNode) if (attr(x, 'data-fila') === id) return true
  return false
}

// Cómo se reconoce cada capa en el gráfico dibujado (las de BarraGrafico.test.js,
// más las bandas).
const SE_VE = {
  // La de la tarjeta «Mediano plazo» también es naranja, pero de 1,6 y punteada:
  // la del gráfico es la de su grosor (utils/velasNitidas GROSOR) y punta redonda.
  s50: () => nodos(n => n.nodeName === 'PATH' && attr(n, 'stroke') === 'rgb(var(--cat-orange))' && attr(n, 'stroke-width') === String(GROSOR.s50) && attr(n, 'stroke-linecap') === 'round').length > 0,
  // El dibujito de la tarjeta de las bandas también es oliva: la del gráfico es la de su grosor (0,9).
  bb: () => nodos(n => n.nodeName === 'PATH' && attr(n, 'stroke') === 'rgb(var(--cat-olive))' && attr(n, 'stroke-width') === String(GROSOR.bandas)).length > 0,
  rsi: () => nodos(n => n.nodeName === 'SVG' && attr(n, 'viewBox') === '0 0 1000 64').length > 0,
  fuerza: () => nodos(n => n.nodeName === 'SVG' && attr(n, 'viewBox') === '0 0 1000 56').length > 0,
  eventos: () => nodos(n => attr(n, 'role') === 'group' && attr(n, 'aria-label') === 'Balances y dividendos').length > 0,
  marcas: () => nodos(n => (attr(n, 'title') || '').startsWith('Compraste el')).length > 0,
  prom: () => nodos(n => n.nodeName === 'LINE' && attr(n, 'stroke-dasharray') === '6 5').length > 0,
}
const APAGADOS_DE_FABRICA = Object.keys(SE_VE)

const de = (id) => tarjetas(LECTURA).find(t => t.id === id)

describe('el panel «Indicadores»: tarjetas, cerrado de entrada', () => {
  it('arranca cerrado (abierto tapa medio gráfico), se abre con el botón y no se guarda', async () => {
    await dibujar({ abrir: false })
    expect(panelAbierto(montado.contenedor)).toBe(false)
    expect(boton('s200')).toBeNull()
    // Cuenta sólo indicadores (vol y s200 de fábrica, de 9): el globo es un ajuste.
    expect(texto(botonIndicadores(montado.contenedor))).toContain('Indicadores · 2 de 9')
    await abrirIndicadores(montado.contenedor)
    await asentar()
    expect(panelAbierto(montado.contenedor)).toBe(true)
    expect(nodos(n => n.nodeName === 'LI' && attr(n, 'data-fila') != null).map(n => attr(n, 'data-fila')))
      .toEqual(['vol', 's200', 's50', 'bb', 'rsi', 'fuerza', 'eventos', 'marcas', 'prom'])
    // «Datos al pasar el mouse» no es tarjeta: es el interruptor del pie. Apagado de
    // fábrica desde el 09/12: la fila de precios de arriba dice lo mismo.
    expect(fila('globo')).toBeNull()
    expect(attr(boton('globo'), 'aria-pressed')).toBe('false')
    expect(texto(boton('globo'))).toBe('Datos al pasar el mouse')
    expect(localStorage.getItem('rendi_grafico_leyenda')).toBeNull()
    // Otra visita: cerrado otra vez.
    await montado.desmontar()
    await dibujar({ abrir: false })
    expect(panelAbierto(montado.contenedor)).toBe(false)
  })

  // Nico, 08/12: «clickeando en el gráfico cuando está abierto el menú de
  // indicadores, se debería cerrar». El toque de verdad (pointerdown, repartido
  // como en Chrome por testing/navegadorMinimo.js), no un clic armado.
  const elGrafico = () => nodos(n => attr(n, 'role') === 'img' && (attr(n, 'aria-label') || '').startsWith('Precio con su promedio'))[0]
  for (const pointerType of ['mouse', 'touch']) {
    it(`tocar el gráfico lo cierra (${pointerType === 'mouse' ? 'mouse' : 'dedo'})`, async () => {
      await dibujar()
      expect(panelAbierto(montado.contenedor)).toBe(true)
      await puntero('pointerdown', elGrafico(), { pointerType, clientX: 500, clientY: 120 })
      await puntero('pointerup', elGrafico(), { pointerType, clientX: 500, clientY: 120 })
      await asentar()
      expect(panelAbierto(montado.contenedor)).toBe(false)
      expect(boton('s200')).toBeNull()
    })
  }

  it('tocar adentro del panel (una tarjeta, el pie) no lo cierra; Esc sí', async () => {
    await dibujar()
    await puntero('pointerdown', fila('s50'), { pointerType: 'mouse' })
    await asentar()
    expect(panelAbierto(montado.contenedor)).toBe(true)
    await puntero('pointerdown', boton('fabrica'), { pointerType: 'mouse' })
    await asentar()
    expect(panelAbierto(montado.contenedor)).toBe(true)
    await enActo(() => { window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })) })
    await asentar()
    expect(panelAbierto(montado.contenedor)).toBe(false)
  })

  it('cerrado, tocar el gráfico no lo abre', async () => {
    await dibujar({ abrir: false })
    await puntero('pointerdown', elGrafico(), { pointerType: 'mouse', clientX: 500, clientY: 120 })
    await asentar()
    expect(panelAbierto(montado.contenedor)).toBe(false)
  })

  it('la ✕ lo cierra', async () => {
    await dibujar()
    const cruz = nodos(n => n.nodeName === 'BUTTON' && attr(n, 'aria-label') === 'Cerrar los indicadores')[0]
    await clic(montado.contenedor, cruz)
    await asentar()
    expect(panelAbierto(montado.contenedor)).toBe(false)
    expect(boton('s200')).toBeNull()
  })

  it('el panel toma el ancho y el alto del gráfico entero, no el de la caja de la lista', async () => {
    // Un celular (medido en el navegador el 08/12): lo que se observa es el área
    // de dibujo, 245 × 341; a su derecha queda la columna de precios. La caja de
    // la lista se frena antes de esa columna y el panel quedaba en 229 o 237 px:
    // las tarjetas cortaban todo, hasta «Alcista». La columna mide lo que piden
    // sus precios desde el 09/12 (antes, 72 fijos): el gráfico entero es el área
    // más ese ancho, que dice `data-lugar-precios`.
    globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb } observe() { this.cb([{ contentRect: { width: 245, height: 341 } }]) } disconnect() {} }
    try {
      await dibujar()
      const panel = nodos(n => attr(n, 'data-panel-indicadores') != null)[0]
      const lugar = Number(attr(nodos(n => attr(n, 'data-lugar-precios') != null)[0], 'data-lugar-precios'))
      expect(lugar).toBeGreaterThanOrEqual(52)
      expect(lugar).toBeLessThan(72)                 // precios de 3 cifras: más angosta que antes
      expect(panel.style.width).toBe(`${245 + lugar - 8}px`)   // el gráfico entero, 4 px de cada lado
      expect(panel.style.maxHeight).toBe('297px')    // y lo que no entra, se desplaza adentro
      expect(attr(panel, 'class')).toContain('overflow-y-auto')
    } finally {
      delete globalThis.ResizeObserver
    }
  })

  it('cada tarjeta: su dibujito con la serie del gráfico, y un «+» o un ✓', async () => {
    await dibujar()
    const mini = (id) => nodos(n => attr(n, 'data-mini') === id)[0]
    // El de la de 200: el precio y la línea azul, los últimos 90 días de la serie.
    const lineas = nodos(n => n.nodeName === 'PATH' && adentroDe('s200', n))
    expect(mini('s200').nodeName).toBe('SVG')
    const azul = lineas.find(n => attr(n, 'stroke') === 'rgb(var(--rendi-accent))')
    expect((attr(azul, 'd').match(/[ML]/g) || []).length).toBe(90)
    // El último punto del dibujito es el último de la serie: termina en x = 96
    // (deja 4 de 100 a la derecha para el punto de hoy), y el punto de hoy está ahí.
    expect(attr(azul, 'd')).toMatch(/L96\.00,[\d.]+$/)
    const punto = nodos(n => attr(n, 'data-hoy') === 's200')[0]
    expect(punto.style.left).toBe('96.0%')
    const yUltimo = Number(attr(azul, 'd').match(/,([\d.]+)$/)[1])
    expect(punto.style.top).toBe(`${(yUltimo / 40 * 100).toFixed(1)}%`)
    expect(nodos(n => attr(n, 'data-hoy') === 'vol')).toHaveLength(0)   // el volumen, sin punto
    for (const id of ['vol', 's50', 'bb', 'rsi', 'fuerza', 'prom']) expect(mini(id)?.nodeName, id).toBe('SVG')
    // Lo que no se dibuja en chiquito (balances, tus compras): su ícono.
    for (const id of ['eventos', 'marcas']) expect(mini(id)?.nodeName, id).toBe('SPAN')
    // La prendida lleva un ✓; la apagada, un «+» (las palabras no entraban
    // junto con la lectura). Lo que dicen, para el lector de pantalla.
    const accion = (id) => attr(nodos(n => attr(n, 'data-accion') != null && adentroDe(id, n))[0], 'data-accion')
    expect(accion('s200')).toBe('ocultar')
    expect(accion('s50')).toBe('mostrar')
    expect(texto(fila('s200'))).toContain('Ocultar Promedio 200 días')
    expect(texto(fila('s50'))).toContain('Mostrar Promedio 50 días')
  })
})

describe('cada tarjeta dice qué marca hoy', () => {
  it('con las palabras de la tarjeta de abajo, prendido o apagado', async () => {
    await dibujar()
    // Lo de fábrica: promedio de 200 prendido, el de 50 apagado. Los dos dicen lo suyo.
    expect(attr(boton('s200'), 'aria-pressed')).toBe('true')
    expect(attr(boton('s50'), 'aria-pressed')).toBe('false')
    expect(lectura('s200')).toBe(`${de('fondo').veredicto} 8,4% arriba`)
    expect(de('fondo').veredicto).toBe('Alcista')
    expect(lectura('s50')).toBe(`${de('corto').veredicto} 2,3% abajo`)
    expect(de('corto').veredicto).toBe('Bajista')
    expect(lectura('rsi')).toBe(`${veredictoRsi(72.4)} 72`)
    expect(lectura('fuerza')).toBe(`${tarjetaFuerza(LECTURA).veredicto} ${fmtAdx(28.2)}`)
    expect(lectura('bb')).toBe(tarjetaBandas(LECTURA).veredicto)
    // El volumen no tiene tarjeta: el del último día, abreviado como en el globo
    // del gráfico (en Chrome «1,3 mil»; Node trae otro diccionario y dice «1,3 K»).
    expect(lectura('vol')).toBe(`${fmtVolumen(puntos[299].v)} el último día`.replace(/\s+/g, ' '))
    // Lo que no es un indicador con lectura (tu precio, tus compras) queda como antes.
    expect(lectura('prom')).toBeNull()
    expect(lectura('marcas')).toBeNull()
    // Y de qué día es.
    const dia = nodos(n => attr(n, 'data-lectura-dia') != null)[0]
    expect(texto(dia)).toContain(`con el cierre del ${diaDeLaLectura(LECTURA)}`)
    expect(diaDeLaLectura(LECTURA)).toBe(`${puntos[299].d.slice(8, 10)}/${puntos[299].d.slice(5, 7)}`)
  })

  it('el porcentaje es el de la tarjeta, letra por letra', async () => {
    await dibujar()
    // La tarjeta lo escribe adentro de la frase: «El precio está 8,4% arriba…».
    expect(de('fondo').texto).toContain('8,4% arriba')
    expect(lectura('s200')).toContain('8,4% arriba')
    expect(de('corto').texto).toContain('2,3% abajo')
    expect(lectura('s50')).toContain('2,3% abajo')
  })

  it('un indicador que no se puede dibujar (faltan datos) no muestra lectura: se contradecían', async () => {
    // La lectura del servidor trae las bandas, pero la serie no las tiene
    // (el botón dice «Faltan datos»): «Entre las bandas» al lado no va.
    respuesta = { ...DATOS, puntos: puntos.map(({ bb_arriba, bb_abajo, ...p }) => p) }
    await dibujar()
    expect(attr(boton('bb'), 'aria-disabled')).toBe('true')
    expect(lectura('bb')).toBeNull()
    expect(lectura('s200')).not.toBeNull()   // los demás, igual
  })

  it('sin la lectura completa no inventa: lo que la tarjeta no sabe, la lista no lo dice', () => {
    const corta = { ruedas: 120, fecha: '2026-12-07', rsi: 40 }
    const lista = tarjetas(corta)
    expect(lista.find(t => t.id === 'fondo').veredicto).toBe('Faltan datos')
    const l = lecturasDeLaLista({ lista, lectura: corta, puntos: [] })
    expect(l.s200).toBeUndefined()      // «Faltan datos» no va en la lista
    expect(l.s50).toBeUndefined()
    expect(l.rsi).toEqual({ veredicto: veredictoRsi(40), tono: 'neutro', dato: '40' })
  })

  it('con velas de horas (1H/4H) no hay lectura: las líneas son de otra cosa', () => {
    const lista = tarjetas(LECTURA)
    expect(lecturasDeLaLista({ lista, lectura: LECTURA, puntos, cada: '1h' })).toEqual({})
    expect(lecturasDeLaLista({ lista, lectura: LECTURA, puntos, cada: '4h' })).toEqual({})
    expect(Object.keys(lecturasDeLaLista({ lista, lectura: LECTURA, puntos })).sort())
      .toEqual(['bb', 'fuerza', 'rsi', 's200', 's50', 'vol'])
  })
})

describe('mouse encima de un indicador: vista previa en el gráfico', () => {
  for (const id of APAGADOS_DE_FABRICA) {
    it(`«${id}» apagado: con el mouse encima se dibuja sin prenderse, y al salir se va`, async () => {
      await dibujar()
      expect(attr(boton(id), 'aria-pressed')).toBe('false')
      expect(SE_VE[id]()).toBe(false)

      await puntero('pointerover', fila(id), { pointerType: 'mouse' })
      await asentar()
      expect(SE_VE[id](), 'se dibuja').toBe(true)
      expect(attr(boton(id), 'aria-pressed'), 'sigue apagado').toBe('false')
      expect(cartel()).toBe('Vista previa')
      expect(adentroDe(id, avisos()[0]), 'en su tarjeta').toBe(true)

      await puntero('pointerout', fila(id), { pointerType: 'mouse' })
      await asentar()
      expect(SE_VE[id](), 'se va').toBe(false)
      expect(cartel()).toBeNull()
      // No se guardó nada: al volver, sigue apagado.
      expect(localStorage.getItem('rendi_grafico_capas')).toBeNull()
    })
  }

  it('el aviso va encima del dibujito: no mueve nada cuando vas a tocar', async () => {
    // Acá no hay medidas de pantalla: se mira la regla que lo garantiza. En la
    // lista de renglones, el aviso en una línea la ensanchaba ~35 px y el ojito
    // se iba de debajo del mouse (08/12, probado en la demo con AAPL).
    await dibujar()
    await puntero('pointerover', fila('s50'), { pointerType: 'mouse' })
    await asentar()
    const clases = (attr(avisos()[0], 'class') || '').split(/\s+/)
    expect(clases).toContain('absolute')
    expect(avisos()).toHaveLength(1)
  })

  it('con el dedo no: un toque no deja un indicador dibujado sin prender', async () => {
    await dibujar()
    await puntero('pointerover', fila('s50'), { pointerType: 'touch' })
    await asentar()
    expect(SE_VE.s50()).toBe(false)
    expect(cartel()).toBeNull()
  })

  it('tocar la tarjeta con el mouse encima lo prende y corta la vista previa', async () => {
    await dibujar()
    await puntero('pointerover', fila('s50'), { pointerType: 'mouse' })
    await asentar()
    expect(cartel()).not.toBeNull()
    await clic(montado.contenedor, boton('s50'))
    await asentar()
    expect(attr(boton('s50'), 'aria-pressed')).toBe('true')
    expect(SE_VE.s50()).toBe(true)
    expect(cartel()).toBeNull()             // ya no es «de prueba»
    // Y apagarlo con el mouse todavía encima lo saca del gráfico de verdad:
    // la vista previa no lo vuelve a dibujar.
    await clic(montado.contenedor, boton('s50'))
    await asentar()
    expect(attr(boton('s50'), 'aria-pressed')).toBe('false')
    expect(SE_VE.s50()).toBe(false)
  })

  it('uno prendido no muestra cartel de vista previa (ya se ve)', async () => {
    await dibujar()
    expect(attr(boton('s200'), 'aria-pressed')).toBe('true')
    await puntero('pointerover', fila('s200'), { pointerType: 'mouse' })
    await asentar()
    expect(cartel()).toBeNull()
  })

  it('cerrar el panel con el mouse encima corta la vista previa', async () => {
    await dibujar()
    await puntero('pointerover', fila('rsi'), { pointerType: 'mouse' })
    await asentar()
    expect(SE_VE.rsi()).toBe(true)
    // El «salir» de la tarjeta no llega nunca: la tarjeta desaparece.
    const cruz = nodos(n => n.nodeName === 'BUTTON' && attr(n, 'aria-label') === 'Cerrar los indicadores')[0]
    await clic(montado.contenedor, cruz)
    await asentar()
    expect(fila('rsi')).toBeNull()
    expect(SE_VE.rsi()).toBe(false)
  })
})

describe('verConPrevia (qué capas recibe el gráfico)', () => {
  const ver = { vol: true, s200: true, s50: false, globo: true }
  it('sin vista previa, lo que elegiste, sin copiarlo', () => {
    expect(verConPrevia(ver, null)).toBe(ver)
  })
  it('suma el que estás mirando, sin tocar lo elegido', () => {
    expect(verConPrevia(ver, 's50')).toEqual({ ...ver, s50: true })
    expect(ver.s50).toBe(false)
  })
  it('lo que no se dibuja en el gráfico (el globo, una herramienta) no tiene vista previa', () => {
    expect(verConPrevia({ ...ver, globo: false }, 'globo')).toEqual({ ...ver, globo: false })
    expect(verConPrevia(ver, 'medir')).toBe(ver)
  })
})
