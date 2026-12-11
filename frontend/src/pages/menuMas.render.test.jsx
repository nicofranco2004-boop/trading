import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { Star } from 'lucide-react'

// El menú "Más" del celular y el menú lateral de la compu, DIBUJADOS, tienen
// que llevar a los mismos lugares. "Más" tenía su propia copia de la lista y
// de la regla del asesor, y se desvió: el asesor tenía "Cobros" en la compu y
// en el celular no, y ningún otro enlace del celular llevaba ahí. Ahora los
// dos leen utils/navegacion.js; esto se pone en rojo si alguno vuelve a armar
// su propia lista.
//
// Se comparan los dos dibujos enteros (no la lista compartida): un menú que
// la lea bien y después se olvide de dibujar una parte tiene que dar rojo.

// El menú lateral recuerda en localStorage si estaba plegado; se prueban las
// dos formas, porque plegado dibuja otra lista (íconos sueltos, sin grupos).
let plegado = false
beforeAll(() => {
  vi.stubGlobal('localStorage', {
    getItem: (k) => (k === 'rendi_sidebar_collapsed' ? String(plegado) : null),
    setItem: () => {}, removeItem: () => {},
  })
})
afterAll(() => { vi.unstubAllGlobals() })

let usuario = { tier: 'pro' }
let cliente = null
let sinVer = 0
let push = { supported: false }
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: usuario, logout: () => {} }) }))
vi.mock('../contexts/AdvisorContext', () => ({ useAdvisorContext: () => ({ clientCtx: cliente }) }))
vi.mock('../contexts/AlertsContext', () => ({ useAlertsContext: () => ({ unseenCount: sinVer, markSeen: () => {} }) }))
vi.mock('../contexts/ThemeContext', () => ({ useTheme: () => ({ dark: true, toggle: () => {} }) }))
vi.mock('../contexts/CoachDrawerContext', () => ({ useCoachDrawer: () => ({ open: () => {} }) }))
vi.mock('../components/CurrencySwitcher', () => ({ default: () => null }))
vi.mock('../components/RecommendationsModal', () => ({ default: () => null }))
vi.mock('../components/Toast', () => ({ useToast: () => null }))
vi.mock('../hooks/usePushNotifications', () => ({ usePushNotifications: () => push }))
// Importar historial vive adentro del menú de Registrar (2026-10-19), que sólo
// se dibuja al tocarlo. Acá se lo dibuja como un enlace más, con lo que el
// menú lateral le pasa: si el lateral deja de pasárselo, «Importar» falta en la
// compu y la comparación con el celular da rojo.
vi.mock('../components/RegistrarMenu', () => ({
  default: ({ importar }) => (importar ? <a href={importar.abre}>Importar historial</a> : null),
}))

import More, { seccionesDelMenuMas } from './More'
import Sidebar from '../components/Sidebar'
import MobileTabBar, { QUICK_ACTIONS, QuickActionsSheet } from '../components/mobile/MobileTabBar'
import fuenteDeApp from '../App.jsx?raw'
import { EncabezadoCompacto, encabezadoCompactoVisible } from './PositionsMobile'
import { accionDelPedido } from '../utils/registrar'

const rutas = (html) => [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&'))
const dibujar = (Componente, u, c) => {
  usuario = u; cliente = c
  return renderToStaticMarkup(<MemoryRouter initialEntries={['/mas']}><Componente /></MemoryRouter>)
}
// Arriba del <nav> del menú lateral va primero el logo, que lleva a "/" para
// todos (también al asesor, que no tiene esa pantalla en su menú): es el logo,
// no una entrada del menú, y se descuenta. Lo demás de esa franja (Registrar
// con Importar adentro, la campanita de Alertas) SÍ cuenta: tiene que estar
// también en el celular.
const menuCompu = (u, c) => {
  const html = dibujar(Sidebar, u, c)
  const corte = html.indexOf('<nav')
  expect(corte, 'el menú lateral perdió su <nav>').toBeGreaterThan(0)
  const arriba = rutas(html.slice(0, corte))
  expect(arriba[0], 'lo primero del menú lateral es el logo').toBe('/')
  return { html, rutas: [...arriba.slice(1), ...rutas(html.slice(corte))] }
}
// Del lado del celular cuenta «Más» y también la hoja del "+" de la barra de
// abajo: Importar vive ahí (2026-10-19), como adentro de Registrar en la compu.
// La hoja sólo existe si la barra tiene el "+" (el asesor en su nivel no).
const menuMas = (u, c) => {
  const html = dibujar(More, u, c)
  const conMas = dibujar(MobileTabBar, u, c).includes('Abrir acciones rápidas')
  const hoja = conMas ? rutas(dibujar(() => <QuickActionsSheet onClose={() => {}} />, u, c)) : []
  return { html, rutas: [...rutas(html), ...hoja] }
}
const titulos = (html) => [...html.matchAll(/<h2[^>]*>\s*([^<]*?)\s*<\/h2>/g)].map(m => m[1])
const ordenadas = (r) => [...new Set(r)].sort()
const sinRepetidos = (r) => expect(r).toHaveLength(new Set(r).size)
// Los botones que no son pantallas y que el usuario tiene que encontrar en los
// dos: el modo claro en el celular vivió una vez SÓLO en la compu.
const ACCIONES = ['Mervall-E AI', 'data-tour="tema"', 'Recomendaciones', 'Cerrar sesión']

const CLIENTE = { id: 7, label: 'Ana' }
const CASOS = [
  ['usuario común', { tier: 'pro' }, null],
  ['asesor en su nivel', { tier: 'advisor' }, null],
  ['asesor adentro de un cliente', { tier: 'advisor' }, CLIENTE],
  ['admin sin plan asesor', { tier: 'pro', is_admin: true }, null],
  ['admin con plan admin', { tier: 'admin', is_admin: true }, null],
  ['asesor que además es admin, en su nivel', { tier: 'advisor', is_admin: true }, null],
  ['asesor que además es admin, adentro de un cliente', { tier: 'advisor', is_admin: true }, CLIENTE],
]

describe.each([['desplegado', false], ['plegado', true]])('menú de la compu %s', (_, estaPlegado) => {
  beforeAll(() => { plegado = estaPlegado })
  afterAll(() => { plegado = false })

  describe('"Más" (celular) y el menú lateral (compu) llevan a los mismos lugares', () => {
    for (const [quien, u, c] of CASOS) {
      it(quien, () => {
        const compu = menuCompu(u, c)
        const mas = menuMas(u, c)
        // Contra el falso verde: si un dibujo sale vacío, "iguales" no prueba nada.
        expect(compu.rutas.length).toBeGreaterThan(3)
        expect(ordenadas(mas.rutas)).toEqual(ordenadas(compu.rutas))
        // Cada lugar una sola vez en cada menú (Dashboard está en dos listas).
        sinRepetidos(compu.rutas)
        sinRepetidos(mas.rutas)
        for (const a of ACCIONES) {
          expect(compu.html, `compu: ${a}`).toContain(a)
          expect(mas.html, `celular: ${a}`).toContain(a)
        }
      })
    }
  })
})

describe('"Más": cómo se agrupa', () => {
  it('el asesor en su nivel: sólo "Plan Asesor", con el Dashboard del libro', () => {
    const { html, rutas: r } = menuMas({ tier: 'advisor' }, null)
    const t = titulos(html)
    expect(t).toContain('Plan Asesor')
    for (const no of ['Tu portfolio', 'Mercado', 'Análisis', 'Otras secciones']) expect(t).not.toContain(no)
    expect(html).toContain('Total administrado')        // el Dashboard del libro
    expect(html).not.toContain('de dónde sale la ganancia') // no el de una cartera
    expect(r).toContain('/cobros')
    expect(r).not.toContain('/posiciones')
  })

  it('adentro de un cliente: su cartera se llama con su nombre, y "Clientes" para volver', () => {
    const { html, rutas: r } = menuMas({ tier: 'advisor' }, CLIENTE)
    const t = titulos(html)
    expect(t).toContain('Cartera de Ana')
    expect(t).not.toContain('Tu portfolio')
    expect(t).toContain('Plan Asesor')
    expect(r).toContain('/clientes')
    expect(r).not.toContain('/cobros')
    expect(html).toContain('la cartera de Ana')          // Mervall-E AI trabaja sobre la de Ana
  })

  it('la compu dice lo mismo: adentro de un cliente su grupo es "Cartera de Ana", no "Tu Cartera"', () => {
    const { html } = menuCompu({ tier: 'advisor' }, CLIENTE)
    expect(html).toContain('Cartera de Ana')
    expect(html).not.toContain('>Tu Cartera<')
    expect(menuCompu({ tier: 'pro' }, null).html).toContain('>Tu Cartera<')
  })

  it('usuario común: las secciones de la compu, EN SU ORDEN, ninguna de relleno', () => {
    const t = titulos(menuMas({ tier: 'pro' }, null).html)
    for (const s of ['Tu portfolio', 'Análisis de mercado', 'Salud de cartera']) expect(t).toContain(s)
    // El orden lo pone la compu (GROUPS): el celular tenía el suyo escrito a
    // mano y se quedaba con el viejo al reordenar el menú lateral.
    const compu = menuCompu({ tier: 'pro' }, null).html
    const enLaCompu = ['Tu Cartera', 'Salud de cartera', 'Análisis de mercado'].sort((a, b) => compu.indexOf(`>${a}<`) - compu.indexOf(`>${b}<`))
    const aCelular = { 'Tu Cartera': 'Tu portfolio' }
    expect(t.filter(x => ['Tu portfolio', 'Análisis de mercado', 'Salud de cartera'].includes(x))).toEqual(enLaCompu.map(g => aCelular[g] || g))
    for (const no of ['Plan Asesor', 'Otras secciones']) expect(t).not.toContain(no)
  })

  it('ser admin no da "Clientes" (es del plan Asesor); sí el panel de Admin', () => {
    expect(menuMas({ tier: 'pro', is_admin: true }, null).rutas).not.toContain('/clientes')
    expect(menuMas({ tier: 'pro', is_admin: true }, null).rutas).toContain('/admin')
    expect(menuMas({ tier: 'pro' }, null).rutas).not.toContain('/admin')
  })
})

describe('el puntito de alertas sin ver', () => {
  afterAll(() => { sinVer = 0 })
  for (const [quien, u, c] of CASOS.slice(0, 3)) {
    it(`${quien}: si la compu lo muestra, el celular también (en "Más" y en su pestaña)`, () => {
      sinVer = 2
      expect(menuCompu(u, c).html).toContain('Tenés alertas sin ver')
      expect(menuMas(u, c).html).toContain('Tenés alertas sin ver')
      expect(dibujar(MobileTabBar, u, c)).toContain('Tenés alertas sin ver')
      sinVer = 0
      expect(menuMas(u, c).html).not.toContain('Tenés alertas sin ver')
      expect(dibujar(MobileTabBar, u, c)).not.toContain('Tenés alertas sin ver')
    })
  }
})

describe('«Gráfico» en el menú de la compu (Nico, 10/12: «pasa muy desapercibido»)', () => {
  it('del tamaño y el peso de las secciones, no de una fila de adentro', () => {
    const { html } = menuCompu({ tier: 'pro' }, null)
    const fila = html.match(/<a[^>]*data-menu="grafico"[^>]*>/)?.[0] || ''
    expect(fila).toContain('text-[15px]')
    expect(fila).toContain('font-semibold')
    // Las secciones (Tu Cartera…) llevan los mismos.
    expect(html).toMatch(/<button[^>]*text-\[15px\] font-semibold[^>]*>[\s\S]*?Tu Cartera/)
  })
  it('ya no dice «Nuevo» (Nico, 10/12: «sacale el nuevo al gráfico»)', async () => {
    const { GRAFICO } = await import('../utils/navegacion')
    const { html } = menuCompu({ tier: 'pro' }, null)
    const bloque = html.slice(html.indexOf('data-menu="grafico"'), html.indexOf('Mervall-E AI'))
    expect(bloque).toContain('Gráfico')
    expect(bloque.includes('Nuevo')).toBe(false)
    expect(GRAFICO.resaltadaHasta).toBeUndefined()
  })
})

describe('la barra de abajo del celular', () => {
  // Es una tercera lista (las pestañas fijas), escrita a mano a propósito:
  // cuáles van abajo es una decisión de diseño. Lo que no puede pasar es que
  // ofrezca un lugar que el menú de ese usuario no tiene.
  const destinos = (u, c) => rutas(dibujar(MobileTabBar, u, c))
    .filter(r => r !== '/mas').map(r => r.split('?')[0])
  for (const [quien, u, c] of CASOS) {
    it(`${quien}: cada pestaña está en su menú`, () => {
      const menu = new Set(menuCompu(u, c).rutas)
      for (const d of destinos(u, c)) expect(menu, d).toContain(d)
    })
  }
  it('«Gráfico» va en la barra, en el lugar de «Métricas» (Nico, 10/12), y Métricas sigue a mano en «Más»', () => {
    const barra = dibujar(MobileTabBar, { tier: 'pro' }, null)
    expect(barra).toMatch(/href="\/grafico"[^>]*>[\s\S]*?Gráfico/)
    expect(barra).not.toContain('Métricas')
    expect(barra).not.toContain('Insights')
    const mas = dibujar(More, { tier: 'pro' }, null)
    expect(rutas(mas)).toContain('/analisis')
    expect(mas).toContain('Métricas')
  })
  it('el asesor en su nivel también tiene «Gráfico» abajo, en el 4.º lugar como adentro de un cliente (Nico, 11/12)', () => {
    // El 10/12 entró a la barra común y la del asesor quedó sin él: tenía que
    // ir a «Más» → Análisis de mercado.
    const sinQuery = (html) => rutas(html).map(r => r.split('?')[0])
    const suNivel = dibujar(MobileTabBar, { tier: 'advisor' }, null)
    expect(sinQuery(suNivel)).toEqual(['/dashboard', '/clientes', '/novedades', '/grafico', '/mas'])
    // Cinco lugares: con la grilla de 4, «Más» bajaba a un segundo renglón.
    expect(suNivel).toContain('grid-cols-5')
    // Adentro de un cliente: Inicio · Cartera · [+] · Gráfico · Más — el «+»
    // es un botón, no un link, y ocupa el 3.º lugar. Gráfico queda 4.º en las dos.
    const conCliente = dibujar(MobileTabBar, { tier: 'advisor' }, CLIENTE)
    expect(sinQuery(conCliente)).toEqual(['/', '/posiciones', '/grafico', '/mas'])
    expect(conCliente).toContain('grid-cols-5')
  })
  it('el "+" (cargar compras) sólo con una cartera a la vista', () => {
    const conMas = (u, c) => dibujar(MobileTabBar, u, c).includes('Abrir acciones rápidas')
    expect(conMas({ tier: 'pro' }, null)).toBe(true)
    expect(conMas({ tier: 'advisor' }, CLIENTE)).toBe(true)
    expect(conMas({ tier: 'pro', is_admin: true }, null)).toBe(true)
    expect(conMas({ tier: 'advisor' }, null)).toBe(false)
  })
})

describe('seccionesDelMenuMas', () => {
  const p = (to, extra = {}) => ({ to, label: to, icon: Star, ...extra })
  const donde = (secciones, to) => secciones.find(s => s.items.some(i => i.to === to))?.label

  it('una pantalla nueva sin renglón propio en el celular aparece igual, en su grupo', () => {
    const s = seccionesDelMenuMas([p('/posiciones', { grupoId: 'cartera', grupo: 'Tu Cartera' }), p('/nueva', { grupoId: 'mercado', grupo: 'Mercado', label: 'Nueva' })])
    expect(s.find(x => x.label === 'Mercado').items.map(i => [i.to, i.label, i.sub])).toEqual([['/nueva', 'Nueva', undefined]])
  })
  it('una pantalla nueva del grupo "Tu Cartera" va a "Tu portfolio", no a una sección aparte', () => {
    const s = seccionesDelMenuMas([p('/posiciones', { grupoId: 'cartera', grupo: 'Tu Cartera' }), p('/watchlist', { grupoId: 'cartera', grupo: 'Tu Cartera' })])
    expect(s.map(x => x.label)).toEqual(['Tu portfolio'])
  })
  it('adentro de un cliente, lo del asesor que no es de la cartera va con "Clientes"', () => {
    // Si mañana navegacion.js deja "Cobros" adentro de un cliente (sin grupo,
    // como "Clientes"), tiene que ir en "Plan Asesor" y no en una sección suelta.
    const s = seccionesDelMenuMas([p('/clientes'), p('/cobros'), p('/dashboard', { grupoId: 'cartera', grupo: 'Cartera de Ana' })], { cliente: 'Ana' })
    expect(donde(s, '/clientes')).toBe('Plan Asesor')
    expect(donde(s, '/cobros')).toBe('Plan Asesor')
    expect(donde(s, '/dashboard')).toBe('Cartera de Ana')
  })
  it('el asesor en su nivel: todo en "Plan Asesor", en el orden del celular', () => {
    const s = seccionesDelMenuMas(['/alertas', '/cobros', '/dashboard', '/clientes'].map(to => p(to)), { atOwnLevel: true })
    expect(s.map(x => x.label)).toEqual(['Plan Asesor'])
    expect(s[0].items.map(i => i.to)).toEqual(['/dashboard', '/clientes', '/cobros', '/alertas'])
  })
})

describe('"+" de la barra de abajo: cada acción hace lo que dice', () => {
  // "Agregar a watchlist" iba a `/?action=watchlist`: la ruta existía, pero
  // ninguna pantalla leía esa acción y quedabas en el Inicio sin nada abierto.
  // Se corre la MISMA función con la que la Cartera lee el pedido.
  const rutasDeApp = new Set([...fuenteDeApp.matchAll(/path="([^"]+)"/g)].map(m => m[1]))
  const ESPERADO = { new_position: 'comprar', sell_position: 'vender', watchlist: null, search: null }
  it('todas las acciones del "+" están en la tabla (una nueva tiene que anotarse)', () => {
    expect(QUICK_ACTIONS.map(a => a.code).sort()).toEqual(Object.keys(ESPERADO).sort())
  })
  for (const a of QUICK_ACTIONS) {
    it(a.label, () => {
      const [ruta, consulta = ''] = a.to.split('?')
      expect(rutasDeApp, ruta).toContain(ruta)
      const esperado = ESPERADO[a.code]
      if (esperado) {
        // Comprar abre la compra y vender la venta, en la Cartera.
        expect(ruta).toBe('/posiciones')
        expect(accionDelPedido(`?${consulta}`)).toBe(esperado)
      } else {
        expect(consulta).not.toMatch(/action=/)
      }
    })
  }
})

describe('notificaciones push: el texto dice lo que de verdad se manda', () => {
  // Prometían "earnings, drawdowns y nuevos sesgos": sólo salen los avisos de
  // precio/variación (alerts_engine) y, al asesor, los movimientos de sus
  // clientes (advisor_alerts).
  afterAll(() => { push = { supported: false } })
  for (const subscribed of [false, true]) {
    it(subscribed ? 'activadas' : 'sin activar', () => {
      push = { supported: true, permission: 'default', subscribed, loading: false }
      const comun = menuMas({ tier: 'pro' }, null).html
      const asesor = menuMas({ tier: 'advisor' }, null).html
      expect(comun).toContain('avisos de precio y de variación')
      expect(asesor).toContain('movimientos de tus clientes')
      for (const html of [comun, asesor]) expect(html).not.toMatch(/earnings|drawdowns|sesgos/)
    })
  }
})

describe('decisiones de producto (2026-10-01)', () => {
  it('"/" se llama "Inicio" en la barra de abajo y en "Más" (era "Home" y "Resumen")', () => {
    const barra = dibujar(MobileTabBar, { tier: 'pro' }, null)
    expect(barra).toMatch(/href="\/"[^>]*>[\s\S]*?Inicio/)
    expect(barra).not.toContain('>Home<')
    const mas = menuMas({ tier: 'pro' }, null).html
    expect(mas).toMatch(/href="\/"[^>]*>[\s\S]*?Inicio/)
    expect(mas).not.toMatch(/>Resumen</)
  })
  it('el "+" dice "Registrar" (decía "Acciones", como los filtros de la lupa)', () => {
    const barra = dibujar(MobileTabBar, { tier: 'pro' }, null)
    expect(barra).toMatch(/Abrir acciones rápidas[\s\S]*?Registrar/)
    expect(barra).not.toMatch(/>\s*Acciones\s*</)
  })
  it('Cartera, al bajar: una tira de un renglón con el total, la moneda y la lupa, debajo de la barra', () => {
    const html = renderToStaticMarkup(<EncabezadoCompacto valor="$12.345" currency="USD" onMoneda={() => {}} onBuscar={() => {}} />)
    expect(html).toMatch(/^<div class="fixed top-\[var\(--alto-barra-celular,93px\)\]/)
    expect(html).toContain('$12.345')
    expect(html).toMatch(/aria-pressed="true"[^>]*>USD</)
    expect(html).toContain('aria-label="Buscar en tu cartera"')
    // Aparece recién cuando el encabezado completo pasó por debajo de la barra.
    expect(encabezadoCompactoVisible(300, 93)).toBe(false)
    expect(encabezadoCompactoVisible(93, 93)).toBe(true)
    expect(encabezadoCompactoVisible(40, 140)).toBe(true)
  })
})

describe('Importar historial: en el "+" del celular, no en «Más»', () => {
  it('usuario común: está en la hoja del "+", con su franja, y «Más» ya no lo lista', () => {
    usuario = { tier: 'pro' }; cliente = null
    const hoja = renderToStaticMarkup(<MemoryRouter><QuickActionsSheet onClose={() => {}} /></MemoryRouter>)
    expect(hoja).toContain('href="/imports?from=registrar"')
    expect(hoja).toContain('Importar historial')
    expect(hoja).toContain('¿Tenés el historial del broker?')
    // Va después de las acciones a mano, aparte.
    expect(hoja.indexOf('Importar historial')).toBeGreaterThan(hoja.indexOf('Buscar activo'))
    expect(rutas(dibujar(More, { tier: 'pro' }, null))).not.toContain('/imports')
  })
  it('asesor adentro de un cliente: también en el "+"', () => {
    usuario = { tier: 'advisor' }; cliente = CLIENTE
    const hoja = renderToStaticMarkup(<MemoryRouter><QuickActionsSheet onClose={() => {}} /></MemoryRouter>)
    expect(hoja).toContain('href="/imports?from=registrar"')
  })
})
