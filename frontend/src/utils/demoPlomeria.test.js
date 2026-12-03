/**
 * El demo no deja salir nada al backend real, no dice "listo" a lo que no guarda
 * y no atrapa a nadie para siempre.
 *
 * Lo medido el 2026-09-25 en producción, como visitante sin sesión:
 *   · Movimientos mostraba "Unauthorized" y Alertas "No pudimos leer tu
 *     configuración": 11 GET que el demo no conocía salían al backend.
 *   · Con una cuenta real abierta en el mismo navegador, esos GET traían SUS
 *     datos (sus movimientos, sus plazos fijos sumados al total del demo).
 *   · 95 escrituras contestaban "listo" sin guardar nada; "Suscribirme"
 *     terminaba en "No pudimos generar el checkout".
 *   · Quien volvía otro día a rendi.finance veía el demo, no la portada.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { handleDemoRequest, demoVencido, DEMO_DURA_MS, enableDemoMode, isDemoMode, vencerDemoSiCorresponde } from './demo.js'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

// Los que se escapaban, con la forma que lee cada pantalla.
const LOS_ONCE = [
  ['/movements', r => Array.isArray(r) && r.length > 0],
  ['/plazos-fijos', r => Array.isArray(r)],
  ['/futures', r => Array.isArray(r)],
  ['/bonds/cashflow/skips', r => Array.isArray(r)],
  ['/positions/split-check', r => Array.isArray(r.suggestions)],
  ['/sections/archived', r => Array.isArray(r.archived)],
  ['/market-brief/prefs', r => typeof r.enabled === 'boolean'],
  ['/me/advisor', r => Array.isArray(r.advisors) && Array.isArray(r.requests)],
  ['/wallbit/status', r => r.connected === false],
  ['/advisor/alerts', r => Array.isArray(r.history)],
  ['/fx-rates', r => Array.isArray(r) && r.every(f => f.date && f.blue > 0)],
]

describe('el demo contesta lo que piden sus pantallas', () => {
  for (const [path, formaOk] of LOS_ONCE) {
    it(`GET ${path}`, () => {
      const r = handleDemoRequest('GET', path)
      expect(r, `${path} caía al backend real`).not.toBeNull()
      expect(formaOk(r)).toBe(true)
    })
  }

  // Las que encontró el 19/11/2026 __guards__/demo-contesta-todo, con la forma
  // del endpoint de backend/main.py que nombra cada una.
  it.each([
    ['/primeros-pasos', r => r.app_instalada === false && r.dispositivos_push === 0
      && r.alertas === handleDemoRequest('GET', '/alerts').items.length && r.resumen_activo === false],
    ['/tesis', r => Array.isArray(r.items) && typeof r.hoy === 'object'],
    ['/dividendos/salteados', r => Array.isArray(r)],
    ['/alerts/lineas', r => typeof r.lineas === 'object' && !Array.isArray(r.lineas)],
    ['/me/reset-data/status', r => r.estado === 'inactivo'],
    ['/positions/regla-de-venta', r => r.cada_punta_a_su_dolar === false],
    ['/cobros', r => Array.isArray(r.cobros) && Array.isArray(r.pagos_mixtos) && Array.isArray(r.anios_previos)
      && /^\d{4}-\d{2}-\d{2}$/.test(r.hoy)],
  ])('GET %s (main.py)', (path, formaOk) => {
    expect(formaOk(handleDemoRequest('GET', path))).toBe(true)
  })

  it('Cobros cuenta lo mismo que Movimientos (las mismas filas, la misma regla)', () => {
    const movs = handleDemoRequest('GET', '/movements')
    const r = handleDemoRequest('GET', '/cobros')
    const cobrado = movs.filter(m => m.type === 'DIVIDEND' || m.type === 'INTEREST').reduce((s, m) => s + m.amount_usd, 0)
    const enCobros = r.cobros.reduce((s, c) => s + c.usd, 0) + r.anios_previos.reduce((s, a) => s + a.usd, 0)
    expect(enCobros).toBeCloseTo(cobrado, 2)
    // Los días hasta el pago son la regla medida del servidor, no una copia que envejece sola.
    const reglas = readFileSync(join(__dirname, '../../../backend/dividendos.py'), 'utf8')
    expect(reglas).toContain(`"dias_hasta_el_pago": ${r.dias_hasta_el_pago},`)
  })

  it('el modal «Editar» avisa de las ventas ya registradas de ese activo', () => {
    // NVDA en Schwab: un lote abierto y dos ventas en OPERATIONS.
    const r = handleDemoRequest('GET', '/positions/group/context?broker=Schwab&asset=NVDA')
    const ventas = handleDemoRequest('GET', '/operations').filter(o => o.broker === 'Schwab' && o.asset === 'NVDA')
    expect(r).toEqual({ lots: 1, sales: ventas.length, imported_lots: 0 })
    expect(ventas.length).toBeGreaterThan(0)
  })

  it('Movimientos cuenta la misma historia que las operaciones cerradas', () => {
    const movs = handleDemoRequest('GET', '/movements')
    const ops = handleDemoRequest('GET', '/operations')
    const ventas = movs.filter(m => m.type === 'SELL')
    expect(ventas).toHaveLength(ops.length)
    const pnl = (xs) => xs.reduce((s, x) => s + (x.pnl_usd || 0), 0)
    expect(pnl(ventas)).toBeCloseTo(pnl(ops), 6)
    expect(movs.some(m => m.type === 'DEPOSIT')).toBe(true)
  })
})

describe('en demo, un GET desconocido no sale a la red', () => {
  it('api.get tira el error del demo sin llamar a fetch', async () => {
    vi.stubGlobal('window', Object.assign(Object.create(globalThis), { addEventListener() {}, removeEventListener() {} }))
    vi.stubGlobal('localStorage', { getItem: (k) => (k === 'rendi_demo_mode' ? String(Date.now()) : null), setItem() {}, removeItem() {} })
    const fetchEspia = vi.fn(() => Promise.resolve(new Response('{}')))
    vi.stubGlobal('fetch', fetchEspia)
    const { api } = await import('./api.js')
    await expect(api.get('/algo-que-el-demo-no-conoce')).rejects.toMatchObject({ demoBlocked: true })
    expect(fetchEspia).not.toHaveBeenCalled()
  })
})

describe('lo que el visitante guarda a mano se bloquea; lo de fondo, no', () => {
  const bloqueada = (m, p) => handleDemoRequest(m, p, {})?.__demoBlocked === true
  it.each([
    ['POST', '/cash/flow'], ['POST', '/alerts'], ['PATCH', '/alerts/7'], ['DELETE', '/alerts/7'],
    ['POST', '/goals'], ['PUT', '/goals/3'], ['POST', '/plazos-fijos'], ['POST', '/futures'],
    ['POST', '/wallbit/connect'], ['PATCH', '/market-brief/prefs'], ['POST', '/billing/subscribe'],
    ['POST', '/billing/trial/start'], ['DELETE', '/movements/me-1-dep'], ['PATCH', '/positions/group'],
    ['POST', '/positions/12/adjust-ratio'], ['POST', '/monthly'], ['DELETE', '/me'],
    ['PUT', '/tus-senales/canal'], ['PUT', '/resumen-cartera/canal'],
    // Desde que el demo contesta la bandeja de dividendos y las tesis (19/11/2026).
    ['POST', '/dividendos/cobro'], ['POST', '/dividendos/saltear'], ['DELETE', '/dividendos/saltear'],
    ['PUT', '/tesis'], ['DELETE', '/tesis/3'], ['PUT', '/tesis/3/recordatorio'],
    // Activar los avisos al celular: la clave ya dice «creá una cuenta».
    ['GET', '/push/vapid-public-key'],
    // «Mover a otro broker»: la vista previa, el confirmar y el deshacer.
    ['POST', '/positions/traspaso/vista-previa'], ['POST', '/positions/traspaso'],
    ['POST', '/positions/traspaso/abc123/deshacer'],
  ])('%s %s → "creá una cuenta"', (m, p) => {
    expect(bloqueada(m, p)).toBe(true)
  })
  it.each([
    ['POST', '/snapshots'], ['POST', '/monthly/sync-unrealized'], ['POST', '/plan/track'],
    ['POST', '/alerts/events/seen'], ['POST', '/auth/logout'],
  ])('%s %s sigue en silencio (nadie la pidió a mano)', (m, p) => {
    expect(bloqueada(m, p)).toBe(false)
  })
  it('agregar a la watchlist y registrar una posición siguen funcionando en el demo', () => {
    expect(bloqueada('POST', '/watchlist')).toBe(false)
    expect(bloqueada('POST', '/positions')).toBe(false)
  })
  it('una compra sin "invertido" queda con su costo, igual que en el servidor', () => {
    // El servidor completa precio × cantidad (`fx.costo_del_lote`). Si el demo
    // guardara el vacío, Cartera mostraría el lote entero como ganancia.
    const sin = handleDemoRequest('POST', '/positions',
      { broker: 'Cocos', asset: 'GGAL', quantity: 10, buy_price: 5000 })
    expect(sin.invested).toBe(50000)
    const con = handleDemoRequest('POST', '/positions',
      { broker: 'Cocos', asset: 'GGAL', quantity: 10, buy_price: 5000, invested: 48000 })
    expect(con.invested).toBe(48000)
  })
})

describe('el modo demo vence', () => {
  it('la marca vieja, sin fecha, está vencida', () => {
    expect(demoVencido('1')).toBe(true)
  })
  it('recién activada no está vencida; pasadas 12 horas, sí', () => {
    const ahora = Date.now()
    expect(demoVencido(String(ahora - 60_000), ahora)).toBe(false)
    expect(demoVencido(String(ahora - DEMO_DURA_MS - 1), ahora)).toBe(true)
  })
  it('sin marca no hay nada que vencer', () => {
    expect(demoVencido(null)).toBe(false)
  })
})

describe('entrar al demo y seguir en el demo (el formato nuevo de la marca)', () => {
  const almacen = () => {
    const m = new Map()
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }
  }
  it('después de enableDemoMode, isDemoMode dice que sí (y al reabrir la app, también)', () => {
    // La primera versión guardaba la fecha pero isDemoMode seguía esperando '1':
    // el demo entero habría dejado de funcionar.
    vi.stubGlobal('window', globalThis)
    vi.stubGlobal('localStorage', almacen())
    enableDemoMode()
    expect(isDemoMode()).toBe(true)
    expect(vencerDemoSiCorresponde()).toBe(false)
    expect(isDemoMode()).toBe(true)
  })
  it('una marca vieja se limpia al abrir la app y deja ver la portada', () => {
    vi.stubGlobal('window', globalThis)
    const ls = almacen()
    ls.setItem('rendi_demo_mode', '1')
    vi.stubGlobal('localStorage', ls)
    expect(vencerDemoSiCorresponde()).toBe(true)
    expect(isDemoMode()).toBe(false)
  })
})


// «Mover a otro broker» en el demo (spec E.8, revisión E12 problema 4): los tres
// brokers del demo son de familias distintas (Cocos argentino, Schwab de afuera,
// Binance exchange), así que ninguna tenencia tiene a dónde pasarse y el menú
// muestra el aviso «no tenés otro broker», no un formulario que termina en
// «creá una cuenta». Antes Binance venía sin `is_exchange` y caía en la familia
// de Schwab: NVDA de Schwab abría el formulario con Binance ya elegido.
describe('«Mover a otro broker» en el demo: ninguna tenencia tiene a dónde pasarse', () => {
  it('los brokers traen `is_exchange` como los estampa GET /api/brokers', () => {
    const brokers = handleDemoRequest('GET', '/brokers')
    expect(brokers.find(b => b.name === 'Binance').is_exchange).toBe(1)
    expect(brokers.filter(b => b.name !== 'Binance').every(b => b.is_exchange === 0)).toBe(true)
  })

  it('cada tenencia del demo: sin destinos posibles (→ el aviso, no el modal)', async () => {
    const { opcionesDeVenta } = await import('./opcionesDeVenta')
    const { destinosPosibles, familiaDeCuenta } = await import('./moverDeBroker')
    const brokers = handleDemoRequest('GET', '/brokers')
    const posiciones = handleDemoRequest('GET', '/positions')
    expect(brokers.map(b => familiaDeCuenta(b.name, brokers)).sort()).toEqual(['AR', 'EXCHANGE', 'EXTERIOR'])
    const opciones = opcionesDeVenta(posiciones, brokers)
    expect(opciones.length).toBeGreaterThan(5)
    for (const o of opciones) expect(destinosPosibles(o, brokers), `${o.asset} en ${o.cuenta}`).toEqual([])
  })
})
