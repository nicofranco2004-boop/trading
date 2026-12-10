// Pantalla completa del gráfico técnico y el cambio de intervalo (Nico, 31/10:
// «si estoy en pantalla completa y quiero cambiar de 1 día a 4 horas o 1 hora,
// que no me saque del gráfico. Tenía la pantalla ampliada y al cambiar se
// achicó, cambió, y ahí se agrandó de vuelta»). Montado de verdad
// (testing/navegadorMinimo.js), con el pedido de las velas de 4 horas DEMORADO
// a propósito: con las velas ya guardadas el salto no se veía (por eso le
// pasaba a veces sí y a veces no).
import { describe, it, expect, vi, beforeAll, afterAll, afterEach, beforeEach } from 'vitest'
import { createElement as h } from 'react'
import { instalarNavegadorMinimo, montar, clic, enActo, texto, medidas } from '../../testing/navegadorMinimo'

const DIARIOS = (() => {
  const out = []
  for (let t = Date.UTC(2025, 5, 2); t <= Date.UTC(2026, 9, 28); t += 86400000) {
    const w = new Date(t).getUTCDay()
    if (w === 0 || w === 6) continue
    const c = 200 + out.length * 0.2
    out.push({ d: new Date(t).toISOString().slice(0, 10), o: c, h: c + 1, l: c - 1, c, s50: c - 2, s200: c - 5, rsi: 55, v: 1000 })
  }
  return out
})()
const DIA = {
  disponible: true, moneda: 'usd', ticker: 'AAPL', convertida: null, puntos: DIARIOS,
  lectura: { ruedas: DIARIOS.length, fecha: '2026-10-28', precio: 300, media50: 298, dist_media50: 0.7,
    media200: 290, dist_media200: 3.4, pendiente_media200: 1, rsi: 55, dist_maximo_12m: -1, anio_completo: true },
}
const utc = (m, d, hh, mm = 0) => Date.UTC(2026, m - 1, d, hh, mm) / 1000
const CUATRO = (() => {
  const puntos = []
  for (const d of [26, 27, 28, 29]) {
    for (let k = 0; k < 2; k++) {
      const c = 300 + puntos.length
      puntos.push({ d: `2026-10-${d}`, t: utc(10, d, 13 + 4 * k, 30), o: c - 0.2, h: c + 0.6, l: c - 0.6, c, v: 100 })
    }
  }
  return {
    asset: 'AAPL', moneda: 'usd', cada: '4h', disponible: true, ticker: 'AAPL', convertida: null, mercado: 'us',
    sesion: { abre: 570, cierra: 960, desfase: -240, todos_los_dias: false, velas_por_dia: 2 },
    en_horario: false, actualizada: new Date().toISOString(), puntos,
  }
})()

let respuestas
vi.mock('../../utils/api', () => ({
  api: {
    get: vi.fn((ruta) => {
      const clave = Object.keys(respuestas).filter(k => ruta.startsWith(k)).sort((a, b) => b.length - a.length)[0]
      const r = clave ? (typeof respuestas[clave] === 'function' ? respuestas[clave](ruta) : respuestas[clave]) : []
      return r instanceof Promise ? r : Promise.resolve(r)
    }),
    put: vi.fn(() => Promise.resolve({ ok: true })),
    patch: vi.fn(() => Promise.resolve({})),
  },
  getClientContext: () => null,
  EVENTO_CUENTA_CAMBIADA: 'rendi:cuenta-cambiada',
}))

let LecturaTecnica, altoQueEntra, ALTO_MINIMO_GRANDE
beforeAll(async () => {
  instalarNavegadorMinimo()
  ;({ default: LecturaTecnica, altoQueEntra, ALTO_MINIMO_GRANDE } = await import('./LecturaTecnica'))
})
afterAll(() => { vi.unstubAllGlobals() })

let montado, soltarCuatro
beforeEach(() => {
  // Las de 4 horas no llegan hasta que la prueba lo diga: el caso lento.
  const demorado = new Promise(r => { soltarCuatro = () => r(CUATRO) })
  respuestas = {
    '/tecnico/AAPL?moneda=usd': DIA,
    '/tecnico/AAPL/horas?cada=4h&moneda=usd': () => demorado,
  }
  localStorage.setItem('rendi_grafico_tipo', 'velas')
  localStorage.setItem('rendi_user', JSON.stringify({ email: 'ana@prueba.test' }))
})
afterEach(async () => {
  if (montado) await montado.desmontar()
  montado = null
  localStorage.clear()
  medidas()
})

const props = { asset: 'AAPL', symbolMiniChart: 'AAPL' }
const otraVez = async () => { for (let i = 0; i < 4; i++) await montado.redibujar(h(LecturaTecnica, props)) }
function todos(pred) {
  const out = [], pila = [montado.contenedor]
  while (pila.length) {
    const n = pila.shift()
    if (pred(n)) out.push(n)
    pila.push(...(n.childNodes || []))
  }
  return out
}
const uno = (pred) => todos(pred)[0] || null
const clase = (n) => n?.getAttribute?.('class') || ''
const seccion = () => uno(n => n.nodeName === 'SECTION' && n.getAttribute?.('aria-label') === 'Análisis técnico')
const boton = (capa) => uno(n => n.nodeName === 'BUTTON' && n.getAttribute?.('data-capa') === capa)

// El alto que pide un nodo («h-[68vh] min-h-72 sm:h-[74vh]»): lo único que
// este navegador de prueba no mide, así que se compara lo pedido.
const alto = (n) => clase(n).split(/\s+/).filter(c => /^(sm:)?(min-)?h-/.test(c)).sort().join(' ')
const areaDelGrafico = () => uno(n => n.nodeName === 'DIV' && n.getAttribute?.('data-area-grafico') === 'grafico')
const cargandoGrafico = () => uno(n => n.getAttribute?.('role') === 'status' && n.getAttribute('aria-label') === 'Cargando gráfico')

async function abrir() {
  montado = await montar(h(LecturaTecnica, props))
  await otraVez()
}
async function elegirCuatroHoras() {
  await clic(montado.contenedor, boton('intervalo'))
  await clic(montado.contenedor, uno(n => n.getAttribute?.('data-intervalo') === '4h'))
  await otraVez()
}
async function lleganLasCuatroHoras() {
  await enActo(async () => { soltarCuatro(); for (let i = 0; i < 4; i++) await Promise.resolve() })
  await otraVez()
}

describe('pantalla completa y el cambio de intervalo', () => {
  it('ampliado, pasar de 1D a 4H con las velas tardando no lo achica: sigue ampliado y del mismo alto durante y después', async () => {
    await abrir()
    await clic(montado.contenedor, boton('pantalla'))
    await otraVez()
    expect(seccion().getAttribute('role')).toBe('dialog')
    const altoAmpliado = alto(areaDelGrafico())
    expect(altoAmpliado).toContain('h-[68vh]')

    await elegirCuatroHoras()
    // Mientras llegan: sigue en pantalla completa y el gris ocupa lo mismo que
    // el gráfico ampliado (antes, 22rem: «se achicó»).
    expect(seccion().getAttribute('role')).toBe('dialog')
    expect(boton('pantalla').getAttribute('aria-pressed')).toBe('true')
    expect(cargandoGrafico()).not.toBeNull()
    expect(alto(cargandoGrafico())).toBe(altoAmpliado)

    await lleganLasCuatroHoras()
    expect(cargandoGrafico()).toBeNull()
    expect(seccion().getAttribute('role')).toBe('dialog')
    expect(boton('pantalla').getAttribute('aria-pressed')).toBe('true')
    expect(alto(areaDelGrafico())).toBe(altoAmpliado)
  })

  it('sin ampliar, el gris de la carga también ocupa lo mismo que el gráfico (la página no salta)', async () => {
    await abrir()
    expect(seccion().getAttribute('role')).toBeNull()
    const altoNormal = alto(areaDelGrafico())
    await elegirCuatroHoras()
    expect(alto(cargandoGrafico())).toBe(altoNormal)
    await lleganLasCuatroHoras()
    expect(alto(areaDelGrafico())).toBe(altoNormal)
  })
})

// Nico, 08/12: «¿no se puede poner que la pantalla completa muestre únicamente
// el gráfico, y un botón abajo del todo que diga ver análisis, por si quiere ver
// lo que detecta Rendi? En TradingView y en la página que te mandé se ve mucho
// más amplio el gráfico».
describe('pantalla completa: sólo el gráfico, y «Ver análisis» abajo', () => {
  // Lo que detecta Rendi (las tarjetas de abajo y la aclaración del final),
  // adentro de la sección: «La lectura de hoy» va afuera, arriba del marco.
  const conAnalisis = () => /no es una recomendación para comprar ni vender/.test(texto(seccion()))
  const verAnalisis = () => boton('ver-analisis')

  it('fuera de pantalla completa, el análisis va abajo del gráfico como siempre, sin botón', async () => {
    await abrir()
    expect(conAnalisis()).toBe(true)
    expect(verAnalisis()).toBeNull()
  })

  it('en pantalla completa no está; «Ver análisis» lo abre, «Ocultar análisis» lo cierra, y al achicar vuelve', async () => {
    await abrir()
    await clic(montado.contenedor, boton('pantalla'))
    await otraVez()
    expect(conAnalisis()).toBe(false)
    expect(texto(verAnalisis())).toBe('Ver análisis')
    expect(verAnalisis().getAttribute('aria-expanded')).toBe('false')

    await clic(montado.contenedor, verAnalisis())
    await otraVez()
    expect(conAnalisis()).toBe(true)
    expect(texto(verAnalisis())).toBe('Ocultar análisis')
    expect(verAnalisis().getAttribute('aria-expanded')).toBe('true')

    await clic(montado.contenedor, verAnalisis())
    await otraVez()
    expect(conAnalisis()).toBe(false)

    // Abierto y achicando: afuera, como siempre; al volver a agrandar, otra vez sólo el gráfico.
    await clic(montado.contenedor, verAnalisis())
    await otraVez()
    await clic(montado.contenedor, boton('pantalla'))
    await otraVez()
    expect(seccion().getAttribute('role')).toBeNull()
    expect(conAnalisis()).toBe(true)
    expect(verAnalisis()).toBeNull()
    await clic(montado.contenedor, boton('pantalla'))
    await otraVez()
    expect(conAnalisis()).toBe(false)
  })

  it('el gráfico se estira hasta que el botón quede contra el borde de abajo, y el gris de 4H mide lo mismo', async () => {
    // Una pantalla de 800 de alto. La caja del gráfico arranca a 50 y, además
    // del gráfico, lleva 130 (fechas, ayuda, el botón): con el gráfico en 500
    // sobran 120 abajo → el gráfico pasa a 620.
    const area = () => uno(n => n.getAttribute?.('data-area-grafico') === 'grafico' || n.getAttribute?.('data-area-grafico') === 'cargando')
    const altoDe = (n) => parseFloat(n?.style?.height) || 500
    medidas((n) => {
      if (n.nodeName === 'SECTION') return { left: 0, top: 0, width: 1280, height: 800 }
      if (n.getAttribute?.('data-area-grafico')) return { left: 0, top: 60, width: 1100, height: altoDe(n) }
      // Con el análisis abierto la caja crece mucho (las tarjetas de abajo).
      if (n.getAttribute?.('data-caja-grafico') != null) {
        return { left: 0, top: 50, width: 1200, height: altoDe(area()) + 130 + (uno(x => x.getAttribute?.('data-analisis') != null) ? 900 : 0) }
      }
      return null
    })
    await abrir()
    await clic(montado.contenedor, boton('pantalla'))
    await otraVez()
    expect(areaDelGrafico().style.height).toBe('620px')

    // Abrir el análisis no achica el gráfico (ya no va contra el borde: se baja
    // hasta el análisis); cerrarlo tampoco lo cambia.
    await clic(montado.contenedor, boton('ver-analisis'))
    await otraVez()
    expect(areaDelGrafico().style.height).toBe('620px')
    await clic(montado.contenedor, boton('ver-analisis'))
    await otraVez()
    expect(areaDelGrafico().style.height).toBe('620px')

    // Pasar a 4H con las velas tardando: el gris, del mismo alto (Nico, 31/10).
    await elegirCuatroHoras()
    expect(cargandoGrafico().style.height).toBe('620px')
    await lleganLasCuatroHoras()
    expect(areaDelGrafico().style.height).toBe('620px')

    // Al achicar, el alto de siempre (el de la clase), sin el medido.
    await clic(montado.contenedor, boton('pantalla'))
    await otraVez()
    expect(areaDelGrafico().style.height || '').toBe('')
    expect(alto(areaDelGrafico())).toContain('h-[42vh]')
  })

  it('altoQueEntra: suma lo que sobra (o resta lo que falta), con un mínimo', () => {
    expect(altoQueEntra(500, 120)).toBe(620)
    expect(altoQueEntra(500, -80)).toBe(420)
    expect(altoQueEntra(300, -500)).toBe(ALTO_MINIMO_GRANDE)   // un celular acostado con todo prendido
    expect(altoQueEntra(500, 0.4)).toBeNull()                  // ya entra justo: no se toca (no da vueltas)
    expect(altoQueEntra(0, 100)).toBeNull()                    // todavía no se midió nada
  })
})

// Nico, 08/12 (mejora 2 del lienzo FHVyLjTbctHgYQSLmfsJcq): en la pestaña
// «Gráfico» de la compu el gráfico ocupa la pantalla — llega al borde de abajo
// de la ventana — y sus botones suben al renglón del activo de la página.
describe('pestaña «Gráfico» en la compu: hasta abajo y los botones en el renglón del activo', () => {
  // (Mientras se monta la primera vez todavía no hay `montado`: el alto de entrada.)
  const area = () => (montado ? uno(n => n.getAttribute?.('data-area-grafico') === 'grafico') : null)
  const altoDe = (n) => parseFloat(n?.style?.height) || 500
  const enLaPagina = (raiz, pred) => {
    const pila = [raiz]
    while (pila.length) {
      const n = pila.shift()
      if (pred(n)) return n
      pila.push(...(n.childNodes || []))
    }
    return null
  }
  const pantallaEn = (raiz) => enLaPagina(raiz, n => n.nodeName === 'BUTTON' && n.getAttribute?.('data-capa') === 'pantalla')
  // La página: el gráfico arranca 200 px más abajo del principio de la página
  // (en la pantalla, 200 menos lo que bajaste) y, debajo, sus paneles y las
  // fechas ocupan 150.
  const medirLaPagina = () => medidas((n) => {
    const arriba = 200 - (window.scrollY || 0)
    if (n.getAttribute?.('data-area-grafico')) return { left: 0, top: arriba, width: 1000, height: altoDe(n) }
    if (n.getAttribute?.('data-grafico-y-paneles') != null) return { left: 0, top: arriba, width: 1000, height: altoDe(area()) + 150 }
    return null
  })
  afterEach(() => { window.innerHeight = 800; window.scrollY = 0 })

  async function abrirCon(extra) {
    const p = { ...props, ...extra }
    montado = await montar(h(LecturaTecnica, p))
    for (let i = 0; i < 4; i++) await montado.redibujar(h(LecturaTecnica, p))
  }
  const cambiaLaVentana = (cambio) => enActo(async () => {
    Object.assign(window, cambio)
    window.dispatchEvent(new Event('resize'))
  })

  it('termina a 12 px del borde de abajo; si la ventana cambia, se acomoda solo; bajar la página no lo cambia', async () => {
    medirLaPagina()
    await abrirCon({ hastaAbajo: true })
    // 800 de ventana − 12 de margen − (200 + 500 + 150) = −62 → 438.
    expect(areaDelGrafico().style.height).toBe('438px')

    // Ventana más alta, sin redibujar nada desde la prueba: lo mide el aviso
    // de la ventana. 1000 − 12 − (200 + 438 + 150) = 200 → 638.
    await cambiaLaVentana({ innerHeight: 1000 })
    expect(areaDelGrafico().style.height).toBe('638px')

    // Con la página bajada 300 el gráfico sube en la pantalla, pero en la
    // página está donde estaba: no se estira para llenar lo que quedó abajo.
    await cambiaLaVentana({ scrollY: 300 })
    expect(areaDelGrafico().style.height).toBe('638px')

    // Pantalla completa no usa esta cuenta, y al achicar vuelve a ésta.
    await clic(montado.contenedor, boton('pantalla'))
    await montado.redibujar(h(LecturaTecnica, { ...props, hastaAbajo: true }))
    await clic(montado.contenedor, boton('pantalla'))
    await montado.redibujar(h(LecturaTecnica, { ...props, hastaAbajo: true }))
    await cambiaLaVentana({ scrollY: 0 })
    expect(areaDelGrafico().style.height).toBe('638px')
  })

  it('sin `hastaAbajo` (la ficha del activo, el celular) no se mide: el alto de siempre', async () => {
    medirLaPagina()
    await abrirCon({})
    await cambiaLaVentana({ innerHeight: 1000 })
    expect(areaDelGrafico().style.height || '').toBe('')
    expect(alto(areaDelGrafico())).toContain('h-[42vh]')
  })

  it('los botones van al hueco del renglón del activo; en pantalla completa vuelven al gráfico, y al achicar otra vez al hueco', async () => {
    const hueco = document.createElement('div')
    await abrirCon({ botonesEn: hueco })
    expect(pantallaEn(hueco)).not.toBeNull()
    expect(pantallaEn(seccion())).toBeNull()
    // Todos los botones, no sólo el de pantalla completa (el tutorial ilumina el grupo).
    expect(enLaPagina(hueco, n => n.getAttribute?.('data-tour') === 'grafico-vista')).not.toBeNull()

    await clic(hueco, pantallaEn(hueco))
    await montado.redibujar(h(LecturaTecnica, { ...props, botonesEn: hueco }))
    expect(seccion().getAttribute('role')).toBe('dialog')
    expect(pantallaEn(seccion())).not.toBeNull()
    expect(hueco.childNodes.length).toBe(0)

    await clic(montado.contenedor, pantallaEn(seccion()))
    await montado.redibujar(h(LecturaTecnica, { ...props, botonesEn: hueco }))
    expect(seccion().getAttribute('role')).toBeNull()
    expect(pantallaEn(hueco)).not.toBeNull()
    expect(pantallaEn(seccion())).toBeNull()
  })

  // En el celular el renglón del activo es UNA fila que se desliza de costado
  // (Nico, 09/12/2026, como TradingView): los botones no se parten, «Compartir»
  // va ahí y no abajo al lado de la ayuda, y los menús van fijos en la
  // pantalla (uno `absolute` quedaba cortado por la fila).
  it('en la fila que se desliza: sin partirse, con «Compartir», y los menús fijos en la pantalla', async () => {
    const hueco = document.createElement('div')
    await abrirCon({ botonesEn: hueco })
    const grupo = enLaPagina(hueco, n => n.getAttribute?.('data-tour') === 'grafico-vista')
    const clases = clase(grupo).split(' ')
    expect(clases).not.toContain('flex-wrap')
    expect(clases).toContain('lg:flex-wrap')
    const compartirArriba = enLaPagina(hueco, n => n.nodeName === 'BUTTON' && n.getAttribute?.('data-capa') === 'compartir')
    expect(compartirArriba).not.toBeNull()
    expect(clase(compartirArriba).split(' ')).not.toContain('hidden')
    // Primero cada cuánto es una vela y el período (en la compu, el orden de siempre).
    for (const capa of ['intervalo', 'vista']) {
      const caja = enLaPagina(hueco, n => n.nodeName === 'BUTTON' && n.getAttribute?.('data-capa') === capa).parentNode
      expect(clase(caja).split(' ')).toEqual(expect.arrayContaining(['order-first', 'lg:order-none']))
    }
    // Uno solo: el de abajo (al lado de la ayuda) no se dibuja.
    expect(todos(n => n.nodeName === 'BUTTON' && n.getAttribute?.('data-capa') === 'compartir')).toHaveLength(0)

    // El menú de cada cuánto es una vela: colgado del botón, fijo en la pantalla.
    medidas((n) => (n.getAttribute?.('data-capa') === 'intervalo' ? { left: 300, top: 10, width: 40, height: 32 } : null))
    const intervalo = enLaPagina(hueco, n => n.nodeName === 'BUTTON' && n.getAttribute?.('data-capa') === 'intervalo')
    await clic(hueco, intervalo)
    const menu = enLaPagina(hueco, n => n.getAttribute?.('role') === 'menu' && n.getAttribute?.('aria-label') === 'Cada vela es')
    expect(menu).not.toBeNull()
    expect(clase(menu).split(' ')).toContain('fixed')
    expect(clase(menu)).not.toContain('absolute')
    expect(parseFloat(menu.style.top)).toBe(46)       // 10 + 32 + 4 abajo del botón
    // Pegado a la derecha del botón: su borde derecho (340), corrido su propio ancho.
    expect(parseFloat(menu.style.left)).toBe(340)
    expect(clase(menu).split(' ')).toContain('-translate-x-full')
    // Deslizar la fila lo cierra: si no, quedaría flotando lejos de su botón.
    await enActo(async () => { window.dispatchEvent(new Event('scroll')) })
    expect(enLaPagina(hueco, n => n.getAttribute?.('role') === 'menu')).toBeNull()
  })

  // En la sección «Gráfico» del celular los botones van en la barra de abajo
  // (Nico, 10/12/2026, «como TV»): el menú no entra debajo y se abre ARRIBA del
  // botón. Antes se subía «lo que faltaba» y quedaba tapando el botón.
  it('con el botón contra el borde de abajo, el menú se abre arriba del botón, sin taparlo', async () => {
    const hueco = document.createElement('div')
    await abrirCon({ botonesEn: hueco })
    // Ventana de 800: el botón de 752 a 784; el menú mide 186 de alto.
    medidas((n) => {
      if (n.getAttribute?.('data-capa') === 'intervalo') return { left: 20, top: 752, width: 60, height: 32 }
      if (n.getAttribute?.('role') === 'menu') {
        const top = parseFloat(n.style.top) || 0
        return { left: 100, top, width: 170, height: 186 }
      }
      return null
    })
    const intervalo = enLaPagina(hueco, n => n.nodeName === 'BUTTON' && n.getAttribute?.('data-capa') === 'intervalo')
    await clic(hueco, intervalo)
    const menu = enLaPagina(hueco, n => n.getAttribute?.('role') === 'menu' && n.getAttribute?.('aria-label') === 'Cada vela es')
    expect(menu).not.toBeNull()
    // 752 − 4 − 186 = 562: termina 4 px arriba del botón.
    expect(parseFloat(menu.style.top)).toBe(562)
  })
})

// La sección «Gráfico» del menú (Nico, 09/12/2026): la página entera ya es el
// gráfico (pages/GraficoTecnico.jsx, `pantallaEntera`), en una capa fija.
describe('la sección «Gráfico» (`pantallaEntera`): sólo el gráfico, la caja hasta el borde', () => {
  const altoDe = (n) => parseFloat(n?.style?.height) || 500
  const esCaja = (n) => n.nodeName === 'DIV' && n.getAttribute?.('data-caja-grafico') != null
  // Una capa fija: su lugar en la pantalla no depende de cuánto esté bajada
  // la página de atrás. El gráfico arranca a 100 px; debajo, sus paneles y
  // las fechas (150) y el margen de adentro de la caja (16 arriba y abajo).
  // El gráfico de ADENTRO del nodo que se mide (mientras se monta la primera
  // vez todavía no hay `montado`).
  const graficoDe = (raiz) => {
    const pila = [raiz]
    while (pila.length) {
      const x = pila.shift()
      if (x.getAttribute?.('data-area-grafico') === 'grafico') return x
      pila.push(...(x.childNodes || []))
    }
    return null
  }
  const medirLaCapa = () => medidas((n) => {
    if (n.getAttribute?.('data-area-grafico')) return { left: 0, top: 100, width: 1000, height: altoDe(n) }
    if (n.getAttribute?.('data-grafico-y-paneles') != null) return { left: 0, top: 100, width: 1000, height: altoDe(graficoDe(n)) + 150 }
    if (esCaja(n)) return { left: 0, top: 84, width: 1000, height: altoDe(graficoDe(n)) + 150 + 32 }
    return null
  })
  afterEach(() => { window.innerHeight = 800; window.scrollY = 0 })
  const p = { ...props, soloGrafico: true, pantallaEntera: true }
  async function abrirEntera() {
    montado = await montar(h(LecturaTecnica, p))
    for (let i = 0; i < 4; i++) await montado.redibujar(h(LecturaTecnica, p))
  }

  it('sin lo que detecta Rendi abajo (está en Análisis técnico) y sin el botón de pantalla completa', async () => {
    await abrirEntera()
    expect(/no es una recomendación para comprar ni vender/.test(texto(seccion()))).toBe(false)
    expect(boton('pantalla')).toBeNull()
    expect(boton('ver-analisis')).toBeNull()
    // Sin el margen de abajo de la ficha: nada que separar.
    expect(clase(seccion())).not.toContain('mb-5')
    // El resto de los botones del gráfico, como siempre.
    expect(boton('velas')).not.toBeNull()
  })

  it('la CAJA entera termina a 12 px del borde de abajo, aunque la página de atrás esté bajada', async () => {
    // Venías de una pantalla bajada 300 px: la capa no se mueve con eso.
    window.scrollY = 300
    medirLaCapa()
    await abrirEntera()
    // 800 de ventana − 12 de margen − (84 + 500 + 182) = 22 → 522.
    expect(areaDelGrafico().style.height).toBe('522px')
  })

  it('en el celular deja libre el lugar de la barra de abajo (`--abajo-del-grafico`, que pone la sección)', async () => {
    // La sección (pages/GraficoTecnico.jsx) le pone a su capa cuánto ocupa la
    // barra que flota abajo, y la caja lo hereda. El navegador de prueba no
    // hereda variables: la caja la devuelve como la ve el de verdad (medido
    // en el navegador el 10/12: «64px» en la caja, a 375 de ancho).
    const real = globalThis.getComputedStyle
    const conBarra = (n) => {
      const e = real(n)
      if (!esCaja(n)) return e
      return Object.create(e, { getPropertyValue: { value: (p) => (p === '--abajo-del-grafico' ? '64px' : e.getPropertyValue(p)) } })
    }
    vi.stubGlobal('getComputedStyle', conBarra)
    try {
      medirLaCapa()
      await abrirEntera()
      // 800 − 12 − 64 de la barra − (84 + 500 + 182) = −42 → 458.
      expect(areaDelGrafico().style.height).toBe('458px')
    } finally { vi.stubGlobal('getComputedStyle', real) }
  })

  it('la pestaña «Gráfico» (sin `pantallaEntera`) sigue con su análisis abajo y su pantalla completa', async () => {
    montado = await montar(h(LecturaTecnica, { ...props, soloGrafico: true }))
    for (let i = 0; i < 4; i++) await montado.redibujar(h(LecturaTecnica, { ...props, soloGrafico: true }))
    expect(/no es una recomendación para comprar ni vender/.test(texto(seccion()))).toBe(true)
    expect(boton('pantalla')).not.toBeNull()
  })
})
