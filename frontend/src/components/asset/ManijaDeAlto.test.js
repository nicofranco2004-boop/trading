// La rayita de arriba de los paneles de abajo del gráfico (RSI, ADX, Squeeze),
// que se arrastra para agrandarlos o achicarlos (ManijaDeAlto.jsx). Pedido de
// Nico (08/12): «el SQZ, el ADX, el RSI se tienen que poder achicar, cuánto
// ocupan del gráfico: arriba tendría que aparecer esa liñita».
//
// Montado de verdad (testing/navegadorMinimo.js): el gráfico entero, con el
// arrastre repartido como lo reparte Chrome (`puntero`) y el alto de cada panel
// medido por `medidas`: el alto que tiene escrito, o el de siempre (96 px el RSI
// y el ADX, 64 el Squeeze, los de la compu).
//
// Lo que NO cubre este navegador de prueba: que en pantalla completa el gráfico
// de precio se achique cuando un panel crece. Eso lo hace el ResizeObserver de
// `Marco`, que acá no avisa; se midió en el navegador de verdad.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach, beforeEach } from 'vitest'
import { createElement as h } from 'react'
import { instalarNavegadorMinimo, montar, clic, enActo, medidas, puntero, tecla } from '../../testing/navegadorMinimo'
import { abrirIndicadores } from '../../testing/panelIndicadores'

const DIARIOS = (() => {
  const out = []
  for (let t = Date.UTC(2025, 5, 2); t <= Date.UTC(2026, 9, 28); t += 86400000) {
    const w = new Date(t).getUTCDay()
    if (w === 0 || w === 6) continue
    const i = out.length
    const c = 200 + i * 0.2
    out.push({ d: new Date(t).toISOString().slice(0, 10), o: c, h: c + 1, l: c - 1, c, s50: c - 2, s200: c - 5, rsi: 55, v: 1000,
      adx: 10 + i * 0.03, squeeze: Math.sin(i / 9), squeeze_color: Math.sin(i / 9) > 0 ? 'verde_fuerte' : 'rojo_fuerte' })
  }
  return out
})()
const DIA = {
  disponible: true, moneda: 'usd', ticker: 'AAPL', convertida: null, puntos: DIARIOS,
  lectura: { ruedas: DIARIOS.length, fecha: '2026-10-28', precio: 300, media50: 298, dist_media50: 0.7,
    media200: 290, dist_media200: 3.4, pendiente_media200: 1, rsi: 55, dist_maximo_12m: -1, anio_completo: true,
    adx: 24.6, adx_pendiente: 1.8, adx_cruce: null, squeeze: 0.8, squeeze_color: 'verde_fuerte', squeeze_activo: false },
}

let respuestas
vi.mock('../../utils/api', () => ({
  api: {
    get: vi.fn((ruta) => {
      const clave = Object.keys(respuestas).filter(k => ruta.startsWith(k)).sort((a, b) => b.length - a.length)[0]
      return Promise.resolve(clave ? respuestas[clave] : [])
    }),
    put: vi.fn(() => Promise.resolve({ ok: true })),
    patch: vi.fn(() => Promise.resolve({})),
  },
  getClientContext: () => null,
  EVENTO_CUENTA_CAMBIADA: 'rendi:cuenta-cambiada',
}))

let LecturaTecnica, altosGuardados, CAPAS_DE_FABRICA
beforeAll(async () => {
  instalarNavegadorMinimo()
  ;({ default: LecturaTecnica } = await import('./LecturaTecnica'))
  ;({ altosGuardados } = await import('./ManijaDeAlto'))
  ;({ CAPAS_DE_FABRICA } = await import('./BarraGrafico'))
})
afterAll(() => { vi.unstubAllGlobals() })

const DE_SIEMPRE = { rsi: 96, adx: 96, squeeze: 64 }
let montado
beforeEach(() => {
  respuestas = { '/tecnico/AAPL?moneda=usd': DIA }
  localStorage.setItem('rendi_grafico_capas', JSON.stringify({ ...CAPAS_DE_FABRICA, rsi: true, fuerza: true }))
  localStorage.setItem('rendi_user', JSON.stringify({ email: 'ana@prueba.test' }))
  // Cada panel mide lo que tiene escrito o, si no, el de siempre.
  medidas(n => {
    const p = n.getAttribute?.('data-panel')
    if (!p) return null
    return { left: 0, top: 0, width: 600, height: parseFloat(n.style.height) || DE_SIEMPRE[p] }
  })
})
afterEach(async () => {
  if (montado) await montado.desmontar()
  montado = null
  localStorage.clear()
  medidas()
})

const props = { asset: 'AAPL', symbolMiniChart: 'AAPL' }
const otraVez = async () => { for (let i = 0; i < 4; i++) await montado.redibujar(h(LecturaTecnica, props)) }
function uno(pred) {
  const pila = [montado.contenedor]
  while (pila.length) {
    const n = pila.shift()
    if (pred(n)) return n
    pila.push(...(n.childNodes || []))
  }
  return null
}
const manija = (p) => uno(n => n.getAttribute?.('data-manija') === p)
const area = (p) => uno(n => n.getAttribute?.('data-panel') === p)
const clase = (n) => n?.getAttribute?.('class') || ''
const altoEscrito = (p) => area(p).style.height || null
const guardado = () => JSON.parse(localStorage.getItem('rendi_grafico_altos') || 'null')
const boton = (capa) => uno(n => n.nodeName === 'BUTTON' && n.getAttribute?.('data-capa') === capa)

async function abrir() {
  montado = await montar(h(LecturaTecnica, props))
  await otraVez()
}
/** Agarrar la rayita en `desde` y soltarla en `hasta` (px de la pantalla, de arriba hacia abajo). */
async function arrastrar(p, desde, hasta, pointerType = 'mouse') {
  await puntero('pointerdown', manija(p), { clientY: desde, pointerType })
  await puntero('pointermove', manija(p), { clientY: hasta, pointerType })
  await puntero('pointerup', manija(p), { clientY: hasta, pointerType })
  await otraVez()
}
async function dobleClick(nodo) {
  await enActo(async () => {
    const ev = { type: 'dblclick', target: nodo, bubbles: true, cancelable: true, button: 0, detail: 2,
      preventDefault() {}, stopPropagation() {} }
    for (const fn of montado.contenedor.escuchas.dblclick || []) fn(ev)
  })
  await otraVez()
}

describe('la rayita de los paneles de abajo: agrandar o achicar', () => {
  it('los tres paneles tienen la suya, arriba, y arrancan con el alto de siempre', async () => {
    await abrir()
    for (const p of ['rsi', 'adx', 'squeeze']) {
      const m = manija(p)
      expect(m, p).not.toBeNull()
      expect(m.getAttribute('role')).toBe('separator')
      expect(clase(m)).toContain('cursor-row-resize')
      expect(clase(m)).toContain('touch-none')
      expect(altoEscrito(p), p).toBeNull()
    }
    expect(clase(area('rsi'))).toContain('h-14 sm:h-24')
    expect(clase(area('squeeze'))).toContain('h-10 sm:h-16')
    // La rayita va ANTES del título de su panel: es su borde de arriba.
    const rsi = manija('rsi').parentNode
    expect(rsi.childNodes.indexOf(manija('rsi'))).toBe(0)
  })

  it('con el mouse: hacia arriba lo agranda, hacia abajo lo achica, y queda guardado al volver a entrar', async () => {
    await abrir()
    await arrastrar('rsi', 500, 440)
    expect(altoEscrito('rsi')).toBe('156px')
    expect(clase(area('rsi'))).not.toContain('h-14')
    expect(guardado()).toEqual({ rsi: 156 })

    await arrastrar('rsi', 500, 540)
    expect(altoEscrito('rsi')).toBe('116px')
    expect(guardado()).toEqual({ rsi: 116 })

    await montado.desmontar()
    await abrir()
    expect(altoEscrito('rsi')).toBe('116px')
  })

  it('mientras la arrastrás no se selecciona la página; al soltar, vuelve (Nico, 10/12, en Safari)', async () => {
    await abrir()
    const pagina = () => document.documentElement.style
    await puntero('pointerdown', manija('rsi'), { clientY: 500, pointerType: 'mouse' })
    expect(pagina().userSelect).toBe('none')
    await puntero('pointermove', manija('rsi'), { clientY: 460, pointerType: 'mouse' })
    expect(pagina().userSelect).toBe('none')
    await puntero('pointerup', manija('rsi'), { clientY: 460, pointerType: 'mouse' })
    expect(pagina().userSelect || '').toBe('')
  })

  it('con el dedo, igual (y cada panel cambia sólo el suyo)', async () => {
    await abrir()
    await arrastrar('adx', 600, 520, 'touch')
    await arrastrar('squeeze', 700, 730, 'touch')
    expect(altoEscrito('adx')).toBe('176px')
    expect(altoEscrito('squeeze')).toBe('34px')
    expect(altoEscrito('rsi')).toBeNull()
    expect(guardado()).toEqual({ adx: 176, squeeze: 34 })
  })

  it('no baja de 32 px ni pasa de 320', async () => {
    await abrir()
    await arrastrar('rsi', 500, 0)
    expect(altoEscrito('rsi')).toBe('320px')
    await arrastrar('rsi', 100, 900)
    expect(altoEscrito('rsi')).toBe('32px')
  })

  it('un click suelto (se movió menos de 3 px) no cambia nada ni deja guardado el alto de siempre', async () => {
    await abrir()
    await arrastrar('rsi', 500, 502)
    expect(altoEscrito('rsi')).toBeNull()
    expect(guardado()).toBeNull()
  })

  it('doble click vuelve al alto de siempre y lo olvida', async () => {
    await abrir()
    await arrastrar('rsi', 500, 400)
    await arrastrar('adx', 500, 450)
    await dobleClick(manija('rsi'))
    expect(altoEscrito('rsi')).toBeNull()
    expect(clase(area('rsi'))).toContain('h-14 sm:h-24')
    expect(guardado()).toEqual({ adx: 146 })
    await dobleClick(manija('adx'))
    expect(guardado()).toBeNull()
  })

  it('con el teclado: flecha arriba agranda y flecha abajo achica, de a 8 px', async () => {
    await abrir()
    expect(manija('rsi').getAttribute('tabindex')).toBe('0')
    await tecla(manija('rsi'), 'ArrowUp')
    await otraVez()
    expect(altoEscrito('rsi')).toBe('104px')
    await tecla(manija('rsi'), 'ArrowDown')
    await tecla(manija('rsi'), 'ArrowDown')
    await otraVez()
    expect(altoEscrito('rsi')).toBe('88px')
    expect(manija('rsi').getAttribute('aria-valuenow')).toBe('88')
  })

  it('«Volver a lo de fábrica» se habilita con sólo un alto cambiado, y lo olvida', async () => {
    // Las capas de fábrica (RSI y fuerza apagados) y un alto elegido de antes.
    localStorage.setItem('rendi_grafico_capas', JSON.stringify(CAPAS_DE_FABRICA))
    localStorage.setItem('rendi_grafico_altos', JSON.stringify({ rsi: 150 }))
    await abrir()
    await abrirIndicadores(montado.contenedor)
    await otraVez()
    expect(boton('fabrica').getAttribute('disabled')).toBeNull()
    await clic(montado.contenedor, boton('fabrica'))
    await otraVez()
    expect(guardado()).toBeNull()
    expect(boton('fabrica').getAttribute('disabled')).not.toBeNull()
    // Al prender el RSI, viene con el de siempre.
    await clic(montado.contenedor, boton('rsi'))
    await otraVez()
    expect(altoEscrito('rsi')).toBeNull()
  })
})

describe('en pantalla completa, el panel le saca lugar al gráfico de precio', () => {
  // Una pantalla de 800 de alto. La caja del gráfico arranca a 50 y, además del
  // gráfico de precio, lleva 130 (fechas, ayuda, el botón «Ver análisis») más
  // los tres paneles: 96 + 96 + 64 de siempre. Lo que crece un panel lo pierde
  // el gráfico, para que el botón siga contra el borde de abajo.
  //
  // Medido 08/12 en el navegador: el vigilante de tamaños (ResizeObserver) no
  // avisaba si en el mismo instante el panel y el gráfico cambiaban al revés, y
  // quedaba un hueco de 40 px abajo. Este navegador de prueba no tiene vigilante:
  // si el gráfico se reacomoda acá, es porque se mide después de cada dibujo.
  const grafico = () => uno(n => n.getAttribute?.('data-area-grafico') === 'grafico')
  const altoDe = (n, deSiempre) => parseFloat(n?.style?.height) || deSiempre
  beforeEach(() => {
    medidas((n) => {
      if (n.nodeName === 'SECTION') return { left: 0, top: 0, width: 1280, height: 800 }
      if (n.getAttribute?.('data-area-grafico')) return { left: 0, top: 60, width: 1100, height: altoDe(n, 500) }
      const p = n.getAttribute?.('data-panel')
      if (p) return { left: 0, top: 0, width: 1100, height: altoDe(n, DE_SIEMPRE[p]) }
      if (n.getAttribute?.('data-caja-grafico') != null) {
        const paneles = ['rsi', 'adx', 'squeeze'].reduce((s, k) => s + (area(k) ? altoDe(area(k), DE_SIEMPRE[k]) : 0), 0)
        return { left: 0, top: 50, width: 1200, height: altoDe(grafico(), 500) + 130 + paneles }
      }
      return null
    })
  })

  it('agrandar el RSI achica el gráfico lo mismo; achicarlo se lo devuelve', async () => {
    await abrir()
    await clic(montado.contenedor, boton('pantalla'))
    await otraVez()
    // 800 − 50 − 130 − 256 de los paneles = 364 para el gráfico de precio.
    expect(grafico().style.height).toBe('364px')

    await arrastrar('rsi', 500, 440)          // el RSI, de 96 a 156
    expect(altoEscrito('rsi')).toBe('156px')
    expect(grafico().style.height).toBe('304px')

    await arrastrar('rsi', 500, 600)          // de 156 a 56
    expect(altoEscrito('rsi')).toBe('56px')
    expect(grafico().style.height).toBe('404px')
  })
})

describe('lo guardado', () => {
  it('roto, sin nada o fuera de los límites: los de siempre o recortado', () => {
    localStorage.setItem('rendi_grafico_altos', 'basura')
    expect(altosGuardados()).toEqual({})
    localStorage.setItem('rendi_grafico_altos', JSON.stringify({ rsi: 9999, adx: 5, squeeze: 'alto', otro: 100 }))
    expect(altosGuardados()).toEqual({ rsi: 320, adx: 32 })
    localStorage.removeItem('rendi_grafico_altos')
    expect(altosGuardados()).toEqual({})
  })
})
