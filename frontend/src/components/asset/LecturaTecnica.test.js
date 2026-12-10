// La lectura técnica montada de verdad (testing/navegadorMinimo.js), con los
// pedidos al servidor simulados en la frontera (utils/api). Lo que se prueba es
// el ARMADO que las cuentas (utils/tecnico.test.js) no ven:
//   · con velas: las tarjetas, la leyenda y "contra tu precio" con el resultado
//     de la ficha;
//   · en pesos, el aviso de que el dólar cambia la lectura;
//   · sin velas (o si el pedido falla): el gráfico de 30 días de siempre.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach, beforeEach } from 'vitest'
import { CAPAS_TODAS } from './BarraGrafico'
import { createElement as h } from 'react'
import { instalarNavegadorMinimo, montar, texto, buscar, buscarBoton, clic, enActo } from '../../testing/navegadorMinimo'
import { abrirIndicadores } from '../../testing/panelIndicadores'
import { elegirEnLaVista, opcionesDeLaVista, periodoElegido } from '../../testing/menuGrafico'
import { barrasDibujadas, velasDibujadas as lasVelas } from '../../testing/velasDelGrafico'

function puntos(n, f) {
  return Array.from({ length: n }, (_, i) => ({
    d: new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10),
    c: f(i), s50: f(i) * 1.02, s200: f(i) * 1.05, rsi: 40,
  }))
}
const USD = {
  disponible: true, moneda: 'usd', ticker: 'AAPL', convertida: null,
  puntos: puntos(504, i => 250 - i * 0.03),
  lectura: { ruedas: 760, fecha: '2026-10-21', precio: 235, media50: 241, dist_media50: -2.5,
    media200: 250, dist_media200: -6, tendencia: 'bajista', pendiente_media200: -1, rsi: 38, dist_maximo_12m: -14, anio_completo: true },
}
const ARS = {
  ...USD, moneda: 'ars', ticker: 'AAPL.BA',
  lectura: { ...USD.lectura, dist_media200: 24, tendencia: 'alcista', pendiente_media200: 3 },
}

// Con la fuerza de la tendencia: el ADX pasó 23 ayer con el Squeeze en verde.
const CON_FUERZA = {
  ...USD,
  puntos: USD.puntos.map((p, i) => ({ ...p, adx: 10 + i * 0.03, squeeze: Math.sin(i / 9), squeeze_color: Math.sin(i / 9) > 0 ? 'verde_fuerte' : 'rojo_fuerte' })),
  lectura: { ...USD.lectura, adx: 24.6, adx_pendiente: 1.8, adx_cruce: { tipo: 'paso_arriba', hace: 1, squeeze: 1 },
    squeeze: 0.8, squeeze_color: 'verde_fuerte', squeeze_activo: false },
}

let respuestas
vi.mock('../../utils/api', () => ({
  // La copia de los dibujos es de la persona y la cuenta (utils/duenoDeLaPestana).
  getClientContext: () => null,
  EVENTO_CUENTA_CAMBIADA: 'rendi:cuenta-cambiada',
  api: {
    get: vi.fn((ruta) => {
      const clave = Object.keys(respuestas).find(k => ruta.startsWith(k))
      const r = clave ? respuestas[clave] : []
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r)
    }),
  },
}))

// Cada dibujo de la vela viva (para ver lo que pasa ENTRE dos pintadas, que
// desde afuera no se ve): el precio de la última vela si es viva, o null.
const espia = vi.hoisted(() => ({ dibujadas: [] }))
vi.mock('../../utils/tecnico', async (original) => {
  const m = await original()
  return { ...m, sumarVelaDeHoy: (a) => {
    const r = m.sumarVelaDeHoy(a)
    const u = r.puntos[r.puntos.length - 1]
    espia.dibujadas.push(u?.vivo ? u.c : null)
    return r
  } }
})

let LecturaTecnica, ladoGlobo
beforeAll(async () => {
  instalarNavegadorMinimo()
  ;({ default: LecturaTecnica, ladoGlobo } = await import('./LecturaTecnica'))
})
afterAll(() => { vi.unstubAllGlobals() })

let montado
// De fábrica el gráfico viene limpio (precio, promedio de 200 y volumen). Estas
// pruebas miran las demás capas: arrancan con todas prendidas, como quien las
// prende desde «Indicadores» (lo que se prende queda guardado así).
beforeEach(() => { try { localStorage.setItem('rendi_grafico_capas', JSON.stringify(CAPAS_TODAS)) } catch { /* sin almacenamiento */ } })
afterEach(async () => {
  if (montado) await montado.desmontar()
  montado = null
  localStorage.clear()   // lo que apaga una prueba no pasa a la siguiente
})

// Un botón de la barra de herramientas, por su capa (data-capa).
function botonDe(id) {
  const pila = [montado.contenedor]
  while (pila.length) {
    const n = pila.shift()
    if (n.nodeName === 'BUTTON' && n.getAttribute?.('data-capa') === id) return n
    pila.push(...(n.childNodes || []))
  }
  return null
}
function porEtiqueta(parte) {
  const pila = [montado.contenedor]
  while (pila.length) {
    const n = pila.shift()
    if ((n.getAttribute?.('aria-label') || '').startsWith(parte)) return n
    pila.push(...(n.childNodes || []))
  }
  return null
}
function contar(pred) {
  let k = 0
  const pila = [montado.contenedor]
  while (pila.length) {
    const n = pila.shift()
    if (pred(n)) k++
    pila.push(...(n.childNodes || []))
  }
  return k
}
function buscarRol(rol, parte) {
  const pila = [montado.contenedor]
  while (pila.length) {
    const n = pila.shift()
    if (n.getAttribute?.('role') === rol && texto(n).includes(parte)) return n
    pila.push(...(n.childNodes || []))
  }
  return null
}
// Las velas van juntas en una figura por color (testing/velasDelGrafico.js).
const velasDibujadas = () => lasVelas(montado.contenedor).length
const puntosDeCompra = () => contar(n => n.nodeName === 'SPAN' && (n.getAttribute?.('title') || '').startsWith('Compraste el'))
async function otraVez(props) {
  for (let i = 0; i < 2; i++) await montado.redibujar(h(LecturaTecnica, { asset: 'AAPL', symbolMiniChart: 'AAPL.BA', ...props }))
}

// El primer nodo con ese atributo (`data-estimado`, …) dentro de lo montado.
function conAtributo(contenedor, atributo) {
  const pila = [contenedor]
  while (pila.length) {
    const n = pila.shift()
    if (n.getAttribute?.(atributo) != null) return n
    pila.push(...(n.childNodes || []))
  }
  return null
}

async function dibujar(props) {
  const el = () => h(LecturaTecnica, { asset: 'AAPL', symbolMiniChart: 'AAPL.BA', ...props })
  montado = await montar(el())
  for (let i = 0; i < 4; i++) await montado.redibujar(el())
  // El panel «Indicadores» arranca cerrado (08/12): se abre como lo haría una persona.
  await abrirIndicadores(montado.contenedor)
  for (let i = 0; i < 2; i++) await montado.redibujar(el())
  return texto(montado.contenedor)
}

describe('LecturaTecnica', () => {
  it('con velas: tarjetas en castellano, leyenda y contra tu precio', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': ARS }
    const t = await dibujar({ pnlPctUsd: -0.081, lotes: [{ entry_date: '2025-03-01', quantity: 5 }] })
    expect(t).toContain('Largo plazo')
    expect(t).toContain('Bajista')
    expect(t).toContain('Promedio 200 días')
    expect(t).toContain('Tu precio promedio')
    expect(t).toContain('Contra lo que pagaste')
    expect(t).toContain('Perdés 8,1%')
    expect(t).toContain('no es una recomendación')
    expect(t).not.toContain('En pesos la tendencia es otra')
  })

  it('en pesos avisa que el dólar cambia la lectura', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': ARS }
    await dibujar({ pnlPctUsd: 0.1 })
    await elegirEnLaVista(montado.contenedor, 'Pesos')
    // Pesos se piden recién ahora: que vuelva el pedido.
    for (let i = 0; i < 4; i++) await montado.redibujar(h(LecturaTecnica, { asset: 'AAPL', symbolMiniChart: 'AAPL.BA', pnlPctUsd: 0.1 }))
    const t = texto(montado.contenedor)
    expect(t).toContain('En pesos, la tendencia es distinta que en dólares')
    expect(t).toContain('Alcista')
  })

  it('un CEDEAR estimado en pesos dice abajo del gráfico que es un estimado (Nico, 06/11)', async () => {
    // Sin su serie en pesos, el servidor manda la acción de Nueva York × el
    // contado con liqui de cada día ÷ `escala` (backend/tecnico.py). Antes no
    // dividía: Apple ×20, sin aviso.
    const estimado = { ...ARS, ticker: 'AAPL', convertida: 'ccl', escala: 20 }
    respuestas = { '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': estimado }
    await dibujar({})
    await elegirEnLaVista(montado.contenedor, 'Pesos')
    for (let i = 0; i < 4; i++) await montado.redibujar(h(LecturaTecnica, { asset: 'AAPL', symbolMiniChart: 'AAPL.BA' }))
    const t = texto(montado.contenedor)
    expect(t).toContain('Precio estimado del CEDEAR: la acción de Nueva York pasada a pesos con el dólar contado con liqui (CCL) de cada día')
    expect(t).toContain('alrededor de 1 % arriba o abajo de su precio en la Bolsa')
    expect(t).not.toContain('El precio en dólares de cada día está pasado a pesos')
    // Pegada al gráfico (en su pie, el de «Pellizcá para acercar…») y una sola
    // vez: al final de la sección quedaba después de todas las tarjetas, lejos del
    // precio que explica (auditoría 06/11, H11).
    const nota = conAtributo(montado.contenedor, 'data-estimado')
    expect(texto(nota)).toContain('Precio estimado del CEDEAR')
    expect(nota.parentNode.getAttribute('data-ayuda')).not.toBeNull()
    expect(t.split('Precio estimado del CEDEAR').length - 1).toBe(1)
  })

  it('un CEDEAR en pesos sin escala conocida dice qué falta y deja volver a dólares', async () => {
    // El servidor no lo dibuja en pesos (`motivo: 'sin_escala'`): no sabe cuántos
    // CEDEARs hacen una acción. Decía «Este activo no tiene precio en pesos», que
    // no es cierto (auditoría 06/11, H9).
    respuestas = { '/tecnico/AAPL?moneda=usd': USD,
      '/tecnico/AAPL?moneda=ars': { asset: 'AAPL', moneda: 'ars', disponible: false, motivo: 'sin_escala' } }
    await dibujar({})
    await elegirEnLaVista(montado.contenedor, 'Pesos')
    for (let i = 0; i < 4; i++) await montado.redibujar(h(LecturaTecnica, { asset: 'AAPL', symbolMiniChart: 'AAPL.BA' }))
    const t = texto(montado.contenedor)
    expect(t).toContain('En pesos no podemos estimar el precio de este CEDEAR: no sabemos con certeza cuántos CEDEARs hacen una acción.')
    expect(t).not.toContain('Este activo no tiene precio en pesos')
    expect((await opcionesDeLaVista(montado.contenedor)).some(o => o.startsWith('Dólares'))).toBe(true)
  })

  it('«Los precios son del…» sólo si el servidor dice que están viejos (la compu no cuenta días)', async () => {
    // `vieja` viene de GET /api/tecnico/{activo} (tecnico.es_vieja: sin precios de
    // la última semana contada desde el día argentino). Antes se contaba acá desde
    // las 9 de la mañana con el reloj de la compu (auditoría 06/11, H7). Los puntos
    // de USD terminan en mayo de 2026: contando en la compu, eran «viejos».
    respuestas = { '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': ARS }
    expect(await dibujar({})).not.toContain('Los precios son del')
    await montado.desmontar()
    const ultimo = USD.puntos[USD.puntos.length - 1].d
    respuestas = { '/tecnico/AAPL?moneda=usd': { ...USD, vieja: true }, '/tecnico/AAPL?moneda=ars': ARS }
    const t = await dibujar({})
    const [y, m, d] = ultimo.split('-')
    expect(t).toContain(`Los precios son del ${d}/${m}/${y.slice(2)}.`)
    expect(t).toContain('No se pudieron actualizar desde ese día.')
  })

  it('sin velas todavía: el gráfico de 30 días de siempre', async () => {
    respuestas = { '/tecnico/': { disponible: false }, '/prices/history': { points: [] } }
    const t = await dibujar({})
    expect(t).toContain('últimos 30 días')
    expect(t).not.toContain('Análisis técnico')
  })

  it('si el pedido falla lo dice y deja reintentar (no muestra otro gráfico)', async () => {
    respuestas = { '/tecnico/': new Error('caído'), '/prices/history': { points: [] } }
    const t = await dibujar({})
    expect(t).toContain('No se pudo cargar el gráfico')
    expect(t).not.toContain('últimos 30 días')
    respuestas = { '/tecnico/AAPL?moneda=usd': USD }
    await clic(montado.contenedor, buscarBoton(montado.contenedor, 'Reintentar'))
    for (let i = 0; i < 3; i++) await montado.redibujar(h(LecturaTecnica, { asset: 'AAPL', symbolMiniChart: 'AAPL.BA' }))
    expect(texto(montado.contenedor)).toContain('Largo plazo')
  })

  it('la línea de tu precio usa el dólar de compra; sin ese dato no se dibuja y lo dice', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD }
    let t = await dibujar({ pnlPctUsd: 0.4, pnlPctLinea: 0.1 })
    expect(botonDe('prom').getAttribute('aria-pressed')).toBe('true')
    expect(t).toContain('Tu precio')               // el cartel de la línea, en la columna de precios
    expect(t).toContain('Ganás 40,0%')            // la tarjeta: el mismo resultado de arriba
    await montado.desmontar(); montado = null
    t = await dibujar({ pnlPctUsd: 0.4, pnlPctLinea: null, lineaSinTc: true })
    expect(botonDe('prom').getAttribute('aria-disabled')).toBe('true')
    expect(texto(botonDe('prom'))).toContain('A alguna de tus compras le falta la cotización del dólar de ese día')
    expect(t).toContain('le falta la cotización del dólar de ese día')
  })

  it('tus compras y ventas: sin ninguna, el botón deshabilitado con el porqué', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD }
    await dibujar({ pnlPctUsd: 0.1 })
    expect(botonDe('marcas').getAttribute('aria-disabled')).toBe('true')
    expect(texto(botonDe('marcas'))).toContain('No hay compras ni ventas tuyas de este activo')
    await montado.desmontar(); montado = null
    const ultimo = USD.puntos[USD.puntos.length - 10].d
    await dibujar({ pnlPctUsd: 0.1, lotes: [{ entry_date: ultimo, quantity: 1 }] })
    expect(botonDe('marcas').getAttribute('aria-pressed')).toBe('true')
    expect(puntosDeCompra()).toBe(1)
    await clic(montado.contenedor, botonDe('marcas'))
    await otraVez({ pnlPctUsd: 0.1, lotes: [{ entry_date: ultimo, quantity: 1 }] })
    expect(puntosDeCompra()).toBe(0)
  })

  it('pide pesos recién al tocarlos, y una acción argentina pide su precio local', async () => {
    const { api } = await import('../../utils/api')
    api.get.mockClear()
    respuestas = { '/tecnico/GGAL?moneda=usd&local=1': USD, '/tecnico/GGAL?moneda=ars&local=1': ARS }
    const el = () => h(LecturaTecnica, { asset: 'GGAL', accionLocal: true })
    montado = await montar(el())
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    const todos = () => api.get.mock.calls.map(c => c[0]).filter(r => r.startsWith('/tecnico'))
    const pedidos = () => todos().filter(r => !r.includes('/eventos') && !r.includes('/dibujos') && !r.includes('/hoy'))
    expect(pedidos()).toEqual(['/tecnico/GGAL?moneda=usd&local=1'])
    await elegirEnLaVista(montado.contenedor, 'Pesos')
    for (let i = 0; i < 4; i++) await montado.redibujar(el())
    expect(pedidos()).toEqual(['/tecnico/GGAL?moneda=usd&local=1', '/tecnico/GGAL?moneda=ars&local=1'])
    // Los balances y dividendos, también por moneda y con la acción local.
    expect(todos().filter(r => r.includes('/eventos'))).toEqual(
      ['/tecnico/GGAL/eventos?moneda=usd&local=1', '/tecnico/GGAL/eventos?moneda=ars&local=1'])
    // La vela de hoy, igual: de la moneda que se ve y con la acción local.
    expect([...new Set(todos().filter(r => r.includes('/hoy')))]).toEqual(
      ['/tecnico/GGAL/hoy?moneda=usd&local=1', '/tecnico/GGAL/hoy?moneda=ars&local=1'])
  })

  it('en pesos, tu precio sale de lo que pagaste en pesos (con comisiones)', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': ARS }
    // Último cierre en pesos: 250 − 503 × 0,03 = 234,91. 10 unidades valen
    // 2.349,10; pagaste 2.000 + 100 de comisión → +11,9 %.
    await dibujar({ pnlPctUsd: 0.5, costoPesos: { invertido: 2100, cantidad: 10 } })
    await elegirEnLaVista(montado.contenedor, 'Pesos')
    for (let i = 0; i < 4; i++) await montado.redibujar(h(LecturaTecnica, { asset: 'AAPL', symbolMiniChart: 'AAPL.BA', pnlPctUsd: 0.5, costoPesos: { invertido: 2100, cantidad: 10 } }))
    expect(texto(montado.contenedor)).toContain('Ganás 11,9%')
  })

  it('quien nunca eligió ve velas diarias de entrada (Nico, 02/11)', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': ARS }
    expect(localStorage.getItem('rendi_grafico_tipo')).toBeNull()
    await dibujar({ pnlPctUsd: 0.1 })
    expect(botonDe('velas').getAttribute('aria-pressed')).toBe('true')
    expect(botonDe('linea').getAttribute('aria-pressed')).toBe('false')
    expect(velasDibujadas()).toBeGreaterThan(200)     // toda la historia, una vela por día
    expect(texto(montado.contenedor)).not.toContain('Cada vela es una semana')
    // Ver velas de entrada no es elegirlas: no se guarda nada.
    expect(localStorage.getItem('rendi_grafico_tipo')).toBeNull()
  })

  it('quien eligió línea sigue viendo línea; lo que no es «linea» ni «velas» cae en velas', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': ARS }
    localStorage.setItem('rendi_grafico_tipo', 'linea')
    await dibujar({ pnlPctUsd: 0.1 })
    expect(botonDe('linea').getAttribute('aria-pressed')).toBe('true')
    expect(velasDibujadas()).toBe(0)
    await montado.desmontar()
    localStorage.setItem('rendi_grafico_tipo', 'barras')   // un valor que nunca guardamos
    await dibujar({ pnlPctUsd: 0.1 })
    expect(botonDe('velas').getAttribute('aria-pressed')).toBe('true')
  })

  it('con el almacenamiento bloqueado (modo privado) arranca en velas igual', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': ARS }
    const leer = vi.spyOn(localStorage, 'getItem').mockImplementation(() => { throw new Error('SecurityError') })
    try {
      await dibujar({ pnlPctUsd: 0.1 })
      expect(leer).toHaveBeenCalled()                  // de verdad no pudo leer
      expect(botonDe('velas').getAttribute('aria-pressed')).toBe('true')
    } finally { leer.mockRestore() }
  })

  it('con el botón Velas dibuja velas diarias, y semanales sólo si se eligen', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': ARS }
    localStorage.setItem('rendi_grafico_tipo', 'linea')   // venía de elegir línea
    await dibujar({ pnlPctUsd: 0.1 })
    expect(velasDibujadas()).toBe(0)
    expect(botonDe('linea').getAttribute('aria-pressed')).toBe('true')
    await clic(montado.contenedor, buscarBoton(montado.contenedor, 'Velas'))
    for (let i = 0; i < 2; i++) await montado.redibujar(h(LecturaTecnica, { asset: 'AAPL', symbolMiniChart: 'AAPL.BA', pnlPctUsd: 0.1 }))
    expect(botonDe('velas').getAttribute('aria-pressed')).toBe('true')
    expect(botonDe('linea').getAttribute('aria-pressed')).toBe('false')
    expect(velasDibujadas()).toBeGreaterThan(200)     // toda la historia, una vela por día
    expect(texto(montado.contenedor)).not.toContain('Cada vela es una semana')
    // Con toda la historia siguen siendo diarias; las semanales se eligen en el
    // menú de las velas («1D», como TradingView).
    expect(texto(montado.contenedor)).toContain('Cada vela es un día')
    await clic(montado.contenedor, buscarBoton(montado.contenedor, '1D'))
    for (let i = 0; i < 2; i++) await montado.redibujar(h(LecturaTecnica, { asset: 'AAPL', symbolMiniChart: 'AAPL.BA', pnlPctUsd: 0.1 }))
    await clic(montado.contenedor, buscarBoton(montado.contenedor, 'Semanales'))
    for (let i = 0; i < 2; i++) await montado.redibujar(h(LecturaTecnica, { asset: 'AAPL', symbolMiniChart: 'AAPL.BA', pnlPctUsd: 0.1 }))
    expect(texto(montado.contenedor)).toContain('Cada vela es una semana')
  })

  it('siempre ampliado, dentro de la ficha: sin Agrandar/Achicar ni pantalla completa (Nico, 24/10)', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': ARS }
    await dibujar({ pnlPctUsd: 0.1 })
    const seccion = buscar(montado.contenedor, 'section')
    expect(seccion.getAttribute('role')).toBeNull()
    expect(seccion.getAttribute('class')).not.toContain('fixed')
    expect(buscarBoton(montado.contenedor, 'Agrandar')).toBeNull()
    expect(buscarBoton(montado.contenedor, 'Achicar')).toBeNull()
    // El alto del modo ampliado de antes en compu; en el celular, uno que no se come la pantalla.
    const area = porEtiqueta('Precio con su promedio')
    expect(area.getAttribute('class')).toContain('sm:h-[58vh]')
    expect(area.getAttribute('class')).toMatch(/(^| )h-\[42vh\]/)
    // Esc ya no hace nada raro (no hay nada que achicar) y la página no queda trabada.
    await enActo(() => { window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })) })
    expect(document.body.style.overflow).not.toBe('hidden')
  })

  it('«Pantalla completa» pone el gráfico sobre toda la página; «Achicar» y Esc vuelven a la ficha (Nico, 28/10)', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': ARS }
    await dibujar({ pnlPctUsd: 0.1 })
    const otra = () => montado.redibujar(h(LecturaTecnica, { asset: 'AAPL', symbolMiniChart: 'AAPL.BA', pnlPctUsd: 0.1 }))
    const seccion = () => buscar(montado.contenedor, 'section')
    const area = () => porEtiqueta('Precio con su promedio')
    const altoNormal = area().getAttribute('class')
    await clic(montado.contenedor, buscarBoton(montado.contenedor, 'Pantalla completa'))
    await otra()
    expect(seccion().getAttribute('role')).toBe('dialog')
    expect(seccion().getAttribute('class')).toContain('fixed inset-0')
    expect(document.body.style.overflow).toBe('hidden')        // la página de atrás no se mueve
    expect(area().getAttribute('class')).toContain('sm:h-[74vh]')   // el gráfico, más alto
    expect(area().getAttribute('class')).not.toEqual(altoNormal)
    await clic(montado.contenedor, buscarBoton(montado.contenedor, 'Achicar'))
    await otra()
    expect(seccion().getAttribute('role')).toBeNull()
    expect(document.body.style.overflow).not.toBe('hidden')
    // Esc también achica…
    await clic(montado.contenedor, buscarBoton(montado.contenedor, 'Pantalla completa'))
    await otra()
    const esc = () => enActo(() => { window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })) })
    await esc(); await otra()
    expect(seccion().getAttribute('role')).toBeNull()
    // …pero si hay algo a medio dibujar, el primer Esc cancela eso y el gráfico sigue grande.
    await clic(montado.contenedor, buscarBoton(montado.contenedor, 'Pantalla completa'))
    await otra()
    await clic(montado.contenedor, buscarBoton(montado.contenedor, 'Medir entre dos puntos'))
    await otra()
    await esc(); await otra()
    expect(seccion().getAttribute('role')).toBe('dialog')
    await esc(); await otra()
    expect(seccion().getAttribute('role')).toBeNull()
  })

  it('el volumen: barras abajo del precio y un botón para apagarlas; sin datos, no aparece', async () => {
    const conVolumen = { ...USD, puntos: USD.puntos.map((p, i) => ({ ...p, v: 1000 + i })) }
    respuestas = { '/tecnico/AAPL?moneda=usd': conVolumen, '/tecnico/AAPL?moneda=ars': ARS }
    const t = await dibujar({ pnlPctUsd: 0.1 })
    expect(t).toContain('Volumen')
    const barras = () => barrasDibujadas(montado.contenedor).filter(b => b.figura.getAttribute('fill-opacity') === '0.2').length
    expect(barras()).toBeGreaterThan(200)          // un año de ruedas, una barra por día
    await clic(montado.contenedor, buscarBoton(montado.contenedor, 'Volumen'))
    for (let i = 0; i < 2; i++) await montado.redibujar(h(LecturaTecnica, { asset: 'AAPL', symbolMiniChart: 'AAPL.BA', pnlPctUsd: 0.1 }))
    expect(barras()).toBe(0)
  })

  it('Bandas de Bollinger: prendidas de entrada; el botón las apaga junto con su tarjeta', async () => {
    const conBandas = {
      ...USD,
      puntos: USD.puntos.map((p, i) => (i < 19 ? p : { ...p, bb_arriba: p.c * 1.04, bb_abajo: p.c * 0.96 })),
      lectura: { ...USD.lectura, bb_arriba: 240, bb_abajo: 226, bb_posicion: 0.64, bb_ancho_relativo: 0.5, mov_dia: 2.04, mov_mes: 9.4 },
    }
    respuestas = { '/tecnico/AAPL?moneda=usd': conBandas, '/tecnico/AAPL?moneda=ars': ARS }
    const relleno = () => {
      let n = 0
      const pila = [montado.contenedor]
      while (pila.length) {
        const x = pila.shift()
        if (x.nodeName === 'PATH' && x.getAttribute?.('fill-opacity') === '0.045') n++
        pila.push(...(x.childNodes || []))
      }
      return n
    }
    const t = await dibujar({ pnlPctUsd: 0.1 })
    expect(t).toContain('Bandas de Bollinger')        // el botón de la leyenda
    expect(t).toContain('más angostas que lo habitual')
    expect(t).toContain('Entre las bandas')           // la tarjeta, de entrada
    expect(t).toContain('Cuánto se mueve')           // ésta va siempre
    expect(t).toContain('alrededor de 2,0%')
    expect(relleno()).toBe(1)
    await clic(montado.contenedor, buscarBoton(montado.contenedor, 'Bandas de Bollinger'))
    for (let i = 0; i < 2; i++) await montado.redibujar(h(LecturaTecnica, { asset: 'AAPL', symbolMiniChart: 'AAPL.BA', pnlPctUsd: 0.1 }))
    const t2 = texto(montado.contenedor)
    // Se va la tarjeta (su texto)… pero «Entre las bandas» sigue en la lista
    // «Indicadores», al lado del nombre: lo que marca hoy, prendido o no
    // (mejora 1 del 08/12, LecturaDeLaLista.test.js).
    expect(t2).not.toContain('más angostas que lo habitual')
    expect(t2).toContain('Bandas de BollingerEntre las bandas')
    expect(relleno()).toBe(0)
  })

  it('una banda de abajo negativa (un salto brusco) no lleva el eje abajo de 0', async () => {
    const salto = {
      ...USD,
      puntos: USD.puntos.map((p, i) => (i < 480 ? p : { ...p, bb_arriba: p.c * 1.6, bb_abajo: -5.44 })),
      lectura: { ...USD.lectura, bb_arriba: 400, bb_abajo: -5.44, bb_posicion: 0.6, bb_ancho_relativo: 3 },
    }
    respuestas = { '/tecnico/AAPL?moneda=usd': salto, '/tecnico/AAPL?moneda=ars': ARS }
    // De fábrica son velas: ésta mira la línea (quien la eligió).
    try { localStorage.setItem('rendi_grafico_tipo', 'linea') } catch { /* sin almacenamiento */ }
    await dibujar({ pnlPctUsd: 0.1 })
    // La línea del precio sigue ocupando el alto del gráfico (con el eje hasta
    // −5,44 y +400 quedaba aplastada en una franja finita).
    const pila = [montado.contenedor]
    let linea = null
    while (pila.length) {
      const x = pila.shift()
      if (x.nodeName === 'PATH' && x.getAttribute?.('stroke-width') === '1.7') linea = x
      pila.push(...(x.childNodes || []))
    }
    const ys = [...linea.getAttribute('d').matchAll(/,(-?[\d.]+)/g)].map(m => Number(m[1]))
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(100)   // de 260 de alto
  })

  it('sin volumen en los datos el botón queda deshabilitado y, al tocarlo, dice por qué', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': ARS }
    await dibujar({ pnlPctUsd: 0.1 })
    const b = botonDe('vol')
    expect(b.getAttribute('aria-disabled')).toBe('true')
    expect(b.getAttribute('aria-pressed')).toBeNull()
    expect(texto(montado.contenedor)).not.toContain('Volumen: No hay datos de volumen para este activo.Cerrar')
    await clic(montado.contenedor, b)
    await otraVez({ pnlPctUsd: 0.1 })
    const aviso = buscarRol('status', 'Volumen: ')
    expect(texto(aviso)).toContain('Volumen: No hay datos de volumen para este activo.')
    // Tocar otro botón lo saca.
    await clic(montado.contenedor, botonDe('s50'))
    await otraVez({ pnlPctUsd: 0.1 })
    expect(buscarRol('status', 'Volumen: ')).toBeNull()
  })

  it('sin tenencia no dibuja tu precio', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': ARS }
    const t = await dibujar({ pnlPctUsd: null })
    expect(t).not.toContain('Contra lo que pagaste')
    expect(t).not.toContain('Tu precio·')
    // Sin tenerlo ni haberlo operado, la barra no muestra nada tuyo (Nico, 24/10).
    expect(botonDe('prom')).toBeNull()
    expect(botonDe('marcas')).toBeNull()
    expect(t).not.toContain('Tu precio promedio')
    expect(t).not.toContain('Tus compras y ventas')
  })

  it('vendiste todo: tus compras y ventas siguen, tu precio promedio no', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': USD }
    const ultimo = USD.puntos[USD.puntos.length - 10].d
    await dibujar({ pnlPctUsd: null, operaciones: [{ date: ultimo, type: 'SELL', quantity: 1 }] })
    expect(botonDe('marcas')).not.toBeNull()
    expect(botonDe('prom')).toBeNull()
  })

  it('fuerza de la tendencia: panel del ADX con el Squeeze y la tarjeta con su frase destacada', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': CON_FUERZA }
    const t = await dibujar({ pnlPctUsd: null })
    expect(t).toContain('Fuerza de la tendencia (ADX)')
    expect(t).toContain('al alza')
    expect(t).toContain('La tendencia se fortalece')
    expect(t).toContain('la fuerza de la tendencia (ADX) superó 23 con el Squeeze (indica si el precio empuja al alza o a la baja) en verde: el precio viene subiendo con fuerza.')
    // El panel: una barra por día con Squeeze y la línea del ADX.
    const nodos = (n) => [n, ...(n.childNodes || []).flatMap(nodos)]
    const panel = nodos(montado.contenedor).find(n => n.getAttribute?.('aria-label')?.startsWith('Fuerza de la tendencia'))
    expect(panel.getAttribute('aria-label')).toContain('(ADX): 25, con la línea de 23')
    const barras = nodos(montado.contenedor).find(n => n.getAttribute?.('aria-label')?.startsWith('Barras del Squeeze'))
    expect(barrasDibujadas(barras, 'data-squeeze').length).toBeGreaterThan(200)
  })

  it('sin ADX (pocos días) no dibuja el panel y la tarjeta dice que faltan datos', async () => {
    respuestas = { '/tecnico/AAPL?moneda=usd': { ...USD, lectura: { ...USD.lectura, ruedas: 20, adx: null, squeeze: null } } }
    const t = await dibujar({ pnlPctUsd: null })
    expect(t).not.toContain('Fuerza de la tendencia (ADX)')
    expect(t).toContain('Para calcularla hacen falta unos 28 días de mercado y este activo tiene 20')
  })

  it('el globo del mouse nunca se sale del gráfico (celular: gráfico de 250 px, globo de 200)', () => {
    const ancho = 250, globo = 200
    for (let pct = 0; pct <= 100; pct += 1) {
      const izq = ladoGlobo(pct, ancho, globo)
      expect(izq).toBeGreaterThanOrEqual(0)
      expect(izq + globo).toBeLessThanOrEqual(ancho + 68)
    }
    // En la compu (gráfico ancho) va pegado al punto: a la derecha y, cerca del borde, a la izquierda.
    expect(ladoGlobo(50, 900, 200)).toBe(462)
    expect(ladoGlobo(95, 900, 200)).toBe(855 - 212)
  })
})

// La vela de HOY (useVelaDeHoy + sumarVelaDeHoy): se pide aparte, se dibuja
// al final y no toca la lectura.
describe('LecturaTecnica — la vela de hoy', () => {
  const ultimo = USD.puntos[USD.puntos.length - 1].d
  const manana = new Date(Date.parse(ultimo + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
  const VELA = { d: manana, o: 234.9, h: 238, l: 234, c: 237.5, v: 900, hoy: true }
  const HOY = { velas: [VELA], en_rueda: true, demora_min: 0, actualizada: '2026-10-30T17:32:05Z', ultima_guardada: ultimo }
  const RUTA = '/tecnico/AAPL/hoy?moneda=usd'
  const pedidosDeHoy = async () => {
    const { api } = await import('../../utils/api')
    return api.get.mock.calls.filter(([r]) => r.startsWith('/tecnico/AAPL/hoy')).length
  }
  const enCurso = () => lasVelas(montado.contenedor).filter(v => v.enCurso).length
  const tramoHoy = () => contar(n => n.getAttribute?.('data-tramo-hoy') === '')
  const props = { asset: 'AAPL', symbolMiniChart: 'AAPL.BA', pnlPctUsd: 0.1 }
  const repintar = async (otras = {}) => { for (let i = 0; i < 2; i++) await montado.redibujar(h(LecturaTecnica, { ...props, ...otras })) }
  const nodos = (n) => [n, ...(n.childNodes || []).flatMap(nodos)]
  const etiqueta = (inicio) => nodos(montado.contenedor).find(n => n.getAttribute?.('aria-label')?.startsWith(inicio))?.getAttribute('aria-label')

  it('en línea: el último tramo punteado y el pie dice de qué hora es el precio; la lectura no cambia', async () => {
    respuestas = { [RUTA]: HOY, '/tecnico/AAPL?moneda=usd': USD }
    localStorage.setItem('rendi_grafico_tipo', 'linea')
    const t = await dibujar({ pnlPctUsd: 0.1 })
    expect(t).toContain('La última vela es la de hoy, en curso (precio de las 14:32): se actualiza sola cada minuto.')
    expect(tramoHoy()).toBe(1)
    expect(etiqueta('Precio con su promedio')).toContain('Precio de hoy, en curso US$ 237,50')
  })

  it('en velas: una vela de más, transparente; en semanales se suma a la última semana y conserva la demora', async () => {
    respuestas = { [RUTA]: { ...HOY, demora_min: 20 }, '/tecnico/AAPL?moneda=usd': USD }
    await dibujar({ pnlPctUsd: 0.1 })
    expect(enCurso()).toBe(1)                          // de entrada, en velas
    // Su barra del volumen (la única: los días cerrados de esta prueba no traen
    // volumen), también más tenue que las de los días cerrados (0,2).
    expect(barrasDibujadas(montado.contenedor).map(b => b.figura.getAttribute('fill-opacity'))).toEqual(['0.1'])
    await clic(montado.contenedor, buscarBoton(montado.contenedor, '1D'))
    await repintar()
    await clic(montado.contenedor, buscarBoton(montado.contenedor, 'Semanales'))
    await repintar()
    expect(texto(montado.contenedor)).toContain('La última vela incluye hoy, en curso: se actualiza sola cada minuto, pero los precios de esta bolsa llegan con unos 20 minutos de demora.')
    expect(enCurso()).toBe(1)
  })

  it('con la vela de hoy siguen los números del ADX y del Squeeze (los del último cierre)', async () => {
    const ultimoF = CON_FUERZA.puntos[CON_FUERZA.puntos.length - 1].d
    respuestas = { [RUTA]: { ...HOY, ultima_guardada: ultimoF }, '/tecnico/AAPL?moneda=usd': CON_FUERZA }
    await dibujar({ pnlPctUsd: null })
    expect(enCurso()).toBe(1)                          // de entrada, en velas
    expect(etiqueta('Fuerza de la tendencia')).toContain('(ADX): 25, con la línea de 23')
    expect(etiqueta('Barras del Squeeze')).toMatch(/Al último cierre, (verde|roja)\./)
  })

  it('si la vela no sigue a la serie que tiene la pantalla, no se dibuja y la serie se vuelve a pedir sola', async () => {
    const { api } = await import('../../utils/api')
    api.get.mockClear()
    // La noche guardó una vela más (`ultima_guardada` es mañana para esta pantalla).
    respuestas = { [RUTA]: { ...HOY, ultima_guardada: manana, velas: [{ ...VELA, d: '2099-01-01' }] }, '/tecnico/AAPL?moneda=usd': USD }
    await dibujar({ pnlPctUsd: 0.1 })
    expect(tramoHoy()).toBe(0)
    const series = api.get.mock.calls.filter(([r]) => r.startsWith('/tecnico/AAPL?moneda=usd')).length
    expect(series).toBe(2)
  })

  it('si la vela de hoy viene en otra cuenta que la serie, no se pega y la serie se vuelve a pedir sola', async () => {
    // La ficha abierta en pesos mientras se publicaba el cambio del dólar: la serie
    // que tiene la pantalla es la de antes (con el MEP) y el servidor ya arma la
    // vela de hoy con el contado con liqui. Pegada, «subía» 4 % un día en que el
    // papel bajó (auditoría del 06/11, H3 de la pantalla).
    const { api } = await import('../../utils/api')
    const rutaPesos = '/tecnico/AAPL/hoy?moneda=ars'
    const estimado = { ...ARS, ticker: 'AAPL', convertida: 'mep', escala: 20 }
    const pesosDe = (c, cuenta) => ({ ...HOY, velas: [{ ...VELA, o: c, h: c, l: c, c }], ...cuenta })
    for (const [c, cuenta, pega] of [[99_999, { convertida: 'ccl', escala: 20 }, false],
      [12_345, { convertida: 'mep', escala: 20 }, true], [23_456, {}, true]]) {
      api.get.mockClear()
      respuestas = { [RUTA]: HOY, [rutaPesos]: pesosDe(c, cuenta), '/tecnico/AAPL?moneda=usd': USD,
        '/tecnico/AAPL?moneda=ars': estimado }
      await dibujar({ pnlPctUsd: 0.1 })
      await elegirEnLaVista(montado.contenedor, 'Pesos')
      espia.dibujadas.length = 0
      for (let i = 0; i < 4; i++) await montado.redibujar(h(LecturaTecnica, props))
      expect(espia.dibujadas.includes(c)).toBe(pega)
      const series = api.get.mock.calls.filter(([r]) => r.startsWith('/tecnico/AAPL?moneda=ars')).length
      expect(series).toBe(pega ? 1 : 2)
      await montado.desmontar()
      montado = null
    }
  })

  it('sin vela todavía (antes de la apertura) no dibuja nada, pero con la rueda abierta sigue pidiendo', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      const { api } = await import('../../utils/api')
      api.get.mockClear()
      respuestas = { [RUTA]: { ...HOY, velas: [] }, '/tecnico/AAPL?moneda=usd': USD }
      const t = await dibujar({ pnlPctUsd: 0.1 })
      expect(t).not.toContain('La última vela')
      expect(enCurso()).toBe(0)
      // Llega el primer precio del día: aparece sola, sin volver a abrir la ficha.
      respuestas[RUTA] = HOY
      vi.advanceTimersByTime(60_000)
      await repintar()
      expect(await pedidosDeHoy()).toBe(2)
      expect(enCurso()).toBe(1)
      // Yahoo no contesta un minuto: la vela que se veía no se borra.
      respuestas[RUTA] = { ...HOY, velas: [] }
      vi.advanceTimersByTime(60_000)
      await repintar()
      expect(enCurso()).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('cerrada la rueda se espacia a la próxima media hora, y vuelve a pedir sola', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    try {
      vi.setSystemTime(new Date('2026-10-30T20:05:00Z'))
      const { api } = await import('../../utils/api')
      api.get.mockClear()
      respuestas = { [RUTA]: { ...HOY, en_rueda: false }, '/tecnico/AAPL?moneda=usd': USD }
      await dibujar({ pnlPctUsd: 0.1 })
      expect(await pedidosDeHoy()).toBe(1)
      expect(texto(montado.contenedor)).toContain('la rueda cerró y se guarda esta noche')
      // De a un minuto, como pasa de verdad (la respuesta llega entre tic y tic).
      const minutos = async (n) => { for (let i = 0; i < n; i++) { vi.advanceTimersByTime(60_000); await repintar() } }
      await minutos(20)                                 // 20:25: todavía no
      expect(await pedidosDeHoy()).toBe(1)
      await minutos(10)                                 // 20:35: pasó la media hora (+ margen)
      expect(await pedidosDeHoy()).toBe(2)
      await minutos(20)                                 // 20:55: la próxima es a las 21
      expect(await pedidosDeHoy()).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  // Hoy contra el cierre (Nico, 02/11): la tarjeta dice «Bajista» con el cierre
  // y el gráfico dibuja hoy el precio arriba del promedio. La lectura no cambia;
  // abajo va el aviso, con lo que el servidor dice que da vuelta (`contra_el_cierre`).
  const CIERRE = { ...USD, lectura: { ...USD.lectura, fecha: ultimo } }
  const DA_VUELTA = [{ senal: 'media200', estado: 'en_curso', fecha: manana, cierre: 'bajista', pasa_a: 'alcista', dist: 2.4 }]
  const AVISO_200 = 'Hoy, en curso, el precio está 2,4% arriba de su promedio de 200 días. Si cierra así, mañana esta lectura pasa a alcista.'

  it('hoy da vuelta el largo plazo: aviso abajo de la lectura y en su tarjeta; la lectura sigue «Bajista»', async () => {
    respuestas = { [RUTA]: { ...HOY, mercado: 'us', contra_el_cierre: DA_VUELTA }, '/tecnico/AAPL?moneda=usd': CIERRE }
    const t = await dibujar({ pnlPctUsd: 0.1 })
    const lectura = buscarRol('region', 'La lectura de hoy')
    expect(texto(lectura)).toContain(`Largo plazo · ${AVISO_200}`)
    expect(texto(lectura)).not.toContain('Mediano plazo · Hoy')
    expect(texto(buscarRol('group', 'Largo plazo'))).toContain('Bajista')
    // La tarjeta de la pestaña «Tendencia» lo dice también.
    expect(texto(buscarRol('tabpanel', 'Largo plazo'))).toContain(AVISO_200)
    expect(t).toContain('Datos al cierre del')
  })

  it('en la pestaña «Gráfico» (sin «La lectura de hoy») el aviso va en la tarjeta', async () => {
    respuestas = { [RUTA]: { ...HOY, mercado: 'us', contra_el_cierre: DA_VUELTA }, '/tecnico/AAPL?moneda=usd': CIERRE }
    const t = await dibujar({ pnlPctUsd: 0.1, soloGrafico: true })
    expect(t).not.toContain('La lectura de hoy')
    expect(t.split(AVISO_200).length - 1).toBe(1)
  })

  it('hoy del mismo lado que el cierre: no hay aviso', async () => {
    respuestas = { [RUTA]: { ...HOY, mercado: 'us', contra_el_cierre: [] }, '/tecnico/AAPL?moneda=usd': CIERRE }
    const t = await dibujar({ pnlPctUsd: 0.1 })
    expect(t).not.toContain('Hoy, en curso')
    expect(contar(n => n.getAttribute?.('role') === 'note')).toBe(0)
  })

  it('cripto: «hoy» es su día, que cierra a las 21; el mediano plazo y el máximo también', async () => {
    respuestas = { [RUTA]: { ...HOY, mercado: 'cripto', contra_el_cierre: [...DA_VUELTA,
      { senal: 'media50', estado: 'en_curso', fecha: manana, cierre: 'bajista', pasa_a: 'alcista', dist: 1.1 },
      { senal: 'maximo_12m', estado: 'en_curso', fecha: manana, cierre: 'abajo', pasa_a: 'en_maximo', dist: 0.8 }] }, '/tecnico/AAPL?moneda=usd': CIERRE }
    const t = await dibujar({ pnlPctUsd: 0.1 })
    expect(t).toContain('Largo plazo · Hoy, en curso, el precio está 2,4% arriba de su promedio de 200 días. '
      + 'Si a las 21 h (hora argentina), cuando cierra su día, sigue así, esta lectura pasa a alcista.')
    expect(t).toContain('Mediano plazo · Hoy, en curso, el precio está 1,1% arriba de su promedio de 50 días.')
    expect(t).toContain('Hoy, en curso, el precio está 0,8% arriba del cierre más alto de los últimos 12 meses. '
      + 'Si a las 21 h (hora argentina), cuando cierra su día, sigue así, esta tarjeta pasa a «En su máximo».')
    // Describe, no aconseja (CNV): ni «comprá/vendé» ni «es momento de…».
    const avisos = nodos(montado.contenedor).filter(n => n.getAttribute?.('role') === 'note').map(texto)
    expect(avisos).toHaveLength(5)                     // 2 en la lectura de arriba + 3 tarjetas
    for (const a of avisos) expect(a).not.toMatch(/compr|vend|momento|conviene|oportunidad|deber[ií]as|mejor/i)
  })

  // Ya cerrada la rueda, la vela de hoy se sigue dibujando hasta el guardado de
  // la noche: el aviso sigue, en pasado (Nico, 02/11).
  const CERRO = DA_VUELTA.map(x => ({ ...x, estado: 'cerro' }))

  it('rueda cerrada antes del guardado: «Cerró hoy (dd/mm)…: mañana esta lectura pasa a alcista»', async () => {
    respuestas = { [RUTA]: { ...HOY, en_rueda: false, mercado: 'us', contra_el_cierre: [...CERRO,
      { senal: 'maximo_12m', estado: 'cerro', fecha: manana, cierre: 'abajo', pasa_a: 'en_maximo', dist: 0.8 }] },
    '/tecnico/AAPL?moneda=usd': CIERRE }
    const t = await dibujar({ pnlPctUsd: 0.1 })
    const dia = `${manana.slice(8, 10)}/${manana.slice(5, 7)}`
    expect(t).toContain(`Largo plazo · Cerró hoy (${dia}) 2,4% arriba de su promedio de 200 días: mañana esta lectura pasa a alcista.`)
    expect(t).toContain(`Cerró hoy (${dia}) 0,8% arriba del cierre más alto de los últimos 12 meses: mañana esta tarjeta pasa a «En su máximo».`)
    expect(t).not.toContain('Si cierra así')
  })

  it('cripto después de las 21: su día cerró y la lectura cambia con el guardado de esta noche', async () => {
    respuestas = { [RUTA]: { ...HOY, mercado: 'cripto', contra_el_cierre: CERRO }, '/tecnico/AAPL?moneda=usd': CIERRE }
    const t = await dibujar({ pnlPctUsd: 0.1 })
    expect(t).toContain(`Largo plazo · Su día del ${manana.slice(8, 10)}/${manana.slice(5, 7)} cerró a las 21 h (hora argentina) 2,4% arriba de su promedio de 200 días: `
      + 'esta lectura pasa a alcista con el guardado de esta noche.')
    expect(t).not.toContain('sigue así')
  })

  it('si la vela de hoy no sigue a la lectura que se ve (la noche guardó otra), no hay aviso', async () => {
    respuestas = { [RUTA]: { ...HOY, mercado: 'us', contra_el_cierre: DA_VUELTA },
      '/tecnico/AAPL?moneda=usd': { ...USD, lectura: { ...USD.lectura, fecha: '2026-10-21' } } }
    const t = await dibujar({ pnlPctUsd: 0.1 })
    expect(t).not.toContain('Hoy, en curso')
  })

  it('al volver a una moneda ya cargada no se dibuja ni un instante la vela de la otra', async () => {
    const pesos = { ...VELA, o: 345000, h: 346000, l: 344000, c: 345500 }
    respuestas = { [RUTA]: HOY, '/tecnico/AAPL/hoy?moneda=ars': { ...HOY, velas: [pesos] },
      '/tecnico/AAPL?moneda=usd': USD, '/tecnico/AAPL?moneda=ars': ARS }
    await dibujar({ pnlPctUsd: 0.1 })
    expect(etiqueta('Precio con su promedio')).toContain('237,50')
    await elegirEnLaVista(montado.contenedor, 'Pesos')
    for (let i = 0; i < 4; i++) await montado.redibujar(h(LecturaTecnica, props))
    expect(etiqueta('Precio con su promedio')).toContain('345.500')
    // De vuelta a dólares: la serie ya está cargada y se dibuja enseguida; la
    // vela de pesos (345.500) no puede aparecer sobre ella ni en un dibujo.
    espia.dibujadas.length = 0
    await elegirEnLaVista(montado.contenedor, 'Dólares')
    for (let i = 0; i < 4; i++) await montado.redibujar(h(LecturaTecnica, props))
    expect(espia.dibujadas).not.toContain(345500)
    expect(espia.dibujadas[espia.dibujadas.length - 1]).toBe(237.5)
  })
})
