import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { HelmetProvider } from 'react-helmet-async'

// Lo que rodea al menú "Más" en el celular, DIBUJADO: la barra de arriba y
// sus avisos, lo que se pega debajo al bajar, las páginas públicas con la
// sesión abierta y a dónde lleva la lupa. Cada caso es un hallazgo de auditoría
// que se veía en pantalla. (Dónde pone App.jsx cada aviso, en cada armado, lo
// prueba appShell.render.test.jsx dibujando la app entera.)
let usuario = { tier: 'pro' }
let cliente = null
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: usuario, logout: () => {} }) }))
vi.mock('../../contexts/AdvisorContext', () => ({
  useAdvisorContext: () => ({ clientCtx: cliente, enterClient: () => {}, exitClient: () => {} }),
}))
vi.mock('../../contexts/CoachDrawerContext', () => ({ useCoachDrawer: () => ({ open: () => {} }) }))
vi.mock('../CurrencySwitcher', () => ({ default: () => null }))
vi.mock('../Toast', () => ({ useToast: () => null }))

import MobileTopBar, { anotarAltoDeLaBarra, VARIABLE_ALTO_BARRA } from './MobileTopBar'
import fuenteBarra from './MobileTopBar.jsx?raw'
import ClientContextBar from '../advisor/ClientContextBar'
import MobileSearch from '../../pages/MobileSearch'
import fuenteDeApp from '../../App.jsx?raw'
import fuenteDePublicas from '../../paginasPublicas.js?raw'
import { CTA_PRUEBA } from '../../data/prueba'
import { LINK_DEL_DEMO } from '../../utils/linkDeRegistro'

const dibujar = (Componente, { u = usuario, c = cliente, props = {} } = {}) => {
  usuario = u; cliente = c
  // HelmetProvider: las páginas públicas ponen su <title> como en producción (main.jsx).
  return renderToStaticMarkup(<HelmetProvider context={{}}><MemoryRouter><Componente {...props} /></MemoryRouter></HelmetProvider>)
}
const ANA = { id: 7, label: 'Ana' }
const rutas = (html) => [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&'))
const cabeceraDelCelular = (html) => html.slice(html.indexOf('<header'), html.indexOf('</header>') + 9)

describe('la barra de arriba del celular', () => {
  it('lo que le pasa App.jsx (los avisos) va ADENTRO de la barra, que se queda fija al bajar', () => {
    const html = dibujar(MobileTopBar, { props: { children: <p>AVISO-DE-PRUEBA</p> } })
    const header = cabeceraDelCelular(html)
    expect(header).toContain('AVISO-DE-PRUEBA')
    expect(header).toMatch(/^<header[^>]*class="[^"]*\bsticky top-0\b/)
  })
  it('la franja del cliente, dentro de la barra: corta, con el nombre a la vista', () => {
    // A 360-375 px "Estás viendo la cuenta de" + "Volver a mis clientes" no
    // dejaban lugar y el nombre del cliente quedaba cortado.
    const enLaBarra = dibujar(ClientContextBar, { u: { tier: 'advisor' }, c: ANA, props: { enLaBarra: true } })
    expect(enLaBarra).toMatch(/Cuenta de\s*<span[^>]*>Ana<\/span>/)
    expect(enLaBarra).toContain('aria-label="Volver a mis clientes"')
    expect(enLaBarra).not.toMatch(/\bsticky\b/)   // la que se queda fija es la barra
  })
  it('en la compu la franja va en el contenido, pegada arriba', () => {
    const contenido = dibujar(ClientContextBar, { u: { tier: 'advisor' }, c: ANA })
    expect(contenido).toContain('Estás viendo la cuenta de')
    expect(contenido).toMatch(/class="[^"]*\bsticky top-0\b/)
  })
  it('la lupa aparece para todos, también para el asesor en su nivel (tiene Análisis de mercado desde el 02/12/2026)', () => {
    expect(rutas(dibujar(MobileTopBar, { u: { tier: 'pro' }, c: null }))).toContain('/buscar')
    expect(rutas(dibujar(MobileTopBar, { u: { tier: 'advisor' }, c: ANA }))).toContain('/buscar')
    expect(rutas(dibujar(MobileTopBar, { u: { tier: 'advisor' }, c: null }))).toContain('/buscar')
  })
})

describe('la barra anota su alto, y lo que se pega debajo lo lee', () => {
  // Las cabeceras de Cartera y Movimientos, la burbuja de Rendi y la ficha de
  // una tenencia se pegan DEBAJO de la barra al bajar. Cuando
  // cada una tenía el alto escrito a mano (88 px, 0) quedaban tapadas, o
  // tapaban la barra, cada vez que la barra cambió de alto.
  const raizFalsa = () => {
    const vars = {}
    return { vars, style: { setProperty: (k, v) => { vars[k] = v }, removeProperty: (k) => { delete vars[k] } } }
  }
  it('mide, vuelve a medir cuando la barra cambia y se borra al desarmarse', () => {
    let alto = 140.4
    const el = { getBoundingClientRect: () => ({ height: alto }) }
    let avisar = null, observado = null, desconectado = false
    class Observador { constructor(cb) { avisar = cb } observe(x) { observado = x } disconnect() { desconectado = true } }
    const raiz = raizFalsa()
    const deshacer = anotarAltoDeLaBarra(el, raiz, Observador)
    expect(raiz.vars[VARIABLE_ALTO_BARRA]).toBe('140px')
    expect(observado).toBe(el)
    alto = 93; avisar()                              // se cerró el cliente: la barra achicó
    expect(raiz.vars[VARIABLE_ALTO_BARRA]).toBe('93px')
    deshacer()                                       // se pasó al armado de compu
    expect(VARIABLE_ALTO_BARRA in raiz.vars).toBe(false)
    expect(desconectado).toBe(true)
  })
  it('sin ResizeObserver (Safari viejo) igual mide una vez', () => {
    const raiz = raizFalsa()
    anotarAltoDeLaBarra({ getBoundingClientRect: () => ({ height: 93 }) }, raiz, undefined)
    expect(raiz.vars[VARIABLE_ALTO_BARRA]).toBe('93px')
  })
  it('lo que mide es la barra ENTERA (el <header>), no una parte', () => {
    expect(fuenteBarra).toMatch(/<header\s+ref={barraRef}/)
    expect(fuenteBarra).toMatch(/useAnotarAlto\(barraRef\)/)
  })
})

// El árbol entero: cada elemento que se queda arriba (`sticky` o `fixed` con
// `top-…`). Se recorren las clases —también las partidas en varios renglones o
// dentro de una condición—, no el archivo (un comentario que nombra la variable
// no cuenta), y se reconocen todas las formas de escribir un alto fijo.
describe('nada se pega arriba con un alto escrito a mano', () => {
  const fuentes = import.meta.glob(['/src/**/*.{js,jsx}', '!/src/**/*.test.{js,jsx}'], { query: '?raw', import: 'default', eager: true })
  // Los que pueden pegarse con un número, y por qué. Un archivo nuevo que se
  // pegue arriba tiene que leer la variable o anotarse acá con su motivo.
  const PERMITIDOS = {
    'components/mobile/MobileTopBar.jsx': 'es la barra (y su indicador de tirar para actualizar)',
    'components/Sidebar.jsx': 'el menú lateral de la compu: no se dibuja en el celular',
    'components/mobile/avisos.js': 'los avisos en la compu (en el celular van dentro de la barra)',
    'components/import/ImportWizard.jsx': 'encabezado de una tabla con su propio scroll',
    'components/import/TenenciaUpload.jsx': 'encabezado de una tabla con su propio scroll',
    'pages/Admin.jsx': 'encabezados de tablas con su propio scroll',
    'pages/AdminPruebas.jsx': 'encabezados de tablas con su propio scroll',
    'pages/Positions.jsx': 'encabezado de la tabla de la compu',
    'pages/Landing.jsx': 'portada pública: no tiene la barra de la app',
  }
  // Las clases de verdad: className="…" y className={`…`} (aunque ocupen varios
  // renglones) y las cadenas sueltas que arman clases ('sticky top-0 …', como
  // en avisos.js o en una condición). Buscar "lo que está entre comillas" en
  // todo el archivo se desfasaba con una comilla suelta de un comentario.
  const clasesDe = (src) => [
    ...[...src.matchAll(/className="([^"]*)"/g)].map(m => m[1]),
    ...[...src.matchAll(/className=\{`([^`]*)`\}/g)].map(m => m[1]),
    ...[...src.matchAll(/'([^'\n]*)'/g)].map(m => m[1]),
  ]
  const pegadosArriba = (src) => {
    const out = []
    for (const clase of clasesDe(src)) {
      if (!/\b(sticky|fixed)\b/.test(clase)) continue
      if (/\binset-0\b/.test(clase)) continue   // pantalla completa (un modal, un velo)
      for (const t of clase.matchAll(/(?:^|\s)((?:[a-z-]+:)?top-[[\d]\S*)/g)) out.push(t[1])
    }
    return out
  }
  it('recorre la app entera', () => {
    expect(Object.keys(fuentes).length).toBeGreaterThan(200)
  })
  it('la barra anota el MISMO nombre que leen los demás', () => {
    // Si la barra cambia el nombre y los que lo leen no, todos caen a su valor
    // de respaldo (93 px) y la regresión vuelve sin que nada falle.
    expect(VARIABLE_ALTO_BARRA).toBe('--alto-barra-celular')
  })
  it('todo `sticky` con `top-…` lee --alto-barra-celular (o está en la lista, con su motivo)', () => {
    const malos = []
    for (const [ruta, src] of Object.entries(fuentes)) {
      const corta = ruta.replace('/src/', '')
      if (PERMITIDOS[corta]) continue
      for (const top of pegadosArriba(src)) {
        if (/^(sm|md|lg|xl):/.test(top)) continue   // sólo pantallas grandes
        if (!top.includes(VARIABLE_ALTO_BARRA)) malos.push(`${corta}: ${top}`)
      }
    }
    expect(malos).toEqual([])
  })
  it('y los que tienen que leerla, la leen en la CLASE (no en un comentario)', () => {
    // (La bienvenida, pages/Onboarding.jsx, estaba en esta lista: desde la
    // bienvenida obligatoria se dibuja SIN la barra del celular —App.jsx, Layout—
    // y no tiene nada pegado arriba.)
    for (const nombre of ['pages/PositionsMobile.jsx', 'pages/Operations.jsx', 'pages/PositionDetailMobile.jsx']) {
      const src = fuentes[`/src/${nombre}`]
      expect(pegadosArriba(src).some(t => t.includes(VARIABLE_ALTO_BARRA)), nombre).toBe(true)
    }
    // La burbuja de Rendi: abierta, debajo de la barra (el panel tapaba "Volver"
    // o "Ver planes"); cerrada, en la compu también. En el celular, cerrada,
    // arranca abajo a la izquierda (arriba tapaba el USD/Pesos de Cartera).
    const rendiSrc = fuentes['/src/components/voz/RendiMate.jsx']
    const rendi = pegadosArriba(rendiSrc)
    expect(rendi.length).toBe(2)
    for (const t of rendi) expect(t).toContain(VARIABLE_ALTO_BARRA)
    expect(rendiSrc).toMatch(/className="fixed bottom-\[calc\(80px_\+_env\(safe-area-inset-bottom\)\)\] left-4 md:bottom-auto/)
  })
})

describe('páginas públicas con la sesión abierta', () => {
  // Se dibujan adentro de la app. El encabezado público le ofrecía "Iniciar
  // sesión" a quien ya estaba adentro, "Probar demo" le cambiaba la cuenta por
  // la de la demo, y "Probar 20 días gratis" aparecía al final de las notas.
  // Se toman de las RUTAS que App.jsx registra para el que ya entró (AppRoutes):
  // una página nueva entra sola. Cuentan las que tienen algo para visitantes.
  const modulos = import.meta.glob(['/src/pages/**/*.jsx', '!/src/pages/**/*.test.jsx'], { import: 'default', eager: true })
  const fuentes = import.meta.glob(['/src/pages/**/*.jsx', '!/src/pages/**/*.test.jsx'], { query: '?raw', import: 'default', eager: true })
  const desde = fuenteDeApp.indexOf('function AppRoutes()')
  const rutasDeAdentro = fuenteDeApp.slice(desde, fuenteDeApp.indexOf('</Routes>', desde))
  const componentes = new Set([...rutasDeAdentro.matchAll(/element={<([A-Z]\w*)/g)].map(m => m[1]))
  // Las públicas salen de la lista única (`const Guia = COMPONENTES_PUBLICOS['/guia']`):
  // su archivo se lee de paginasPublicas.js.
  const archivoDeRuta = Object.fromEntries(
    [...fuenteDePublicas.matchAll(/'(\/[^']*)': \(\) => import\('\.\/(pages\/[^']+)'\)/g)].map(m => [m[1], m[2]]))
  const archivoDe = Object.fromEntries([
    ...fuenteDeApp.matchAll(/const (\w+) = lazy\(\(\) => import\('\.\/(pages\/[^']+)'\)\)/g),
    ...fuenteDeApp.matchAll(/import (\w+) from '\.\/(pages\/[^']+)'/g),
    ...[...fuenteDeApp.matchAll(/const (\w+) = COMPONENTES_PUBLICOS\['([^']+)'\]/g)].map(m => [m[0], m[1], archivoDeRuta[m[2]]]),
  ].map(m => [m[1], `/src/${m[2].replace(/\.jsx$/, '')}.jsx`]))
  // Una página "pública" es la que tiene algo para visitantes: el encabezado
  // público (directo o por su plantilla: GuidePage, BlogPost, KeywordLanding),
  // la demo, o un encabezado con el logo copiado a mano (justo lo que no tiene
  // que volver).
  const esPublica = (src) => /CabeceraPublica|SoloVisitantes|GuidePage|BlogPost|KeywordLanding|\?demo=1/.test(src)
    || (/<header/.test(src) && /RendiLogo/.test(src) && /to="\/(planes|login)/.test(src))
  const paginas = [...componentes].map(c => [c, archivoDe[c]]).filter(([, f]) => f && fuentes[f] && esPublica(fuentes[f]))

  const OFERTAS = [/>\s*Iniciar sesión\s*</, /Probar gratis/, new RegExp(CTA_PRUEBA), /Probar demo/, /Probá Rendi con tu cartera/, /Probalo con tu propia cartera/]
  const cabecera = /<header class="border-b border-line">/

  it('son por lo menos las 21 de hoy (Guía, Blog, landings de búsqueda, legales)', () => {
    expect(paginas.length).toBeGreaterThanOrEqual(21)
  })
  // Las que SÓLO existen con la sesión abierta: la regla de arriba las toma
  // porque se parecen a un encabezado copiado a mano, pero no lo son.
  //   · Onboarding (la bienvenida obligatoria): se dibuja sin el armazón de la
  //     app (App.jsx, Layout), así que lleva su propio logo arriba, y al pie un
  //     link a Planes (lo que la puerta deja a la vista). Sin sesión no existe:
  //     Layout manda cualquier dirección desconocida al login. Se le sigue
  //     exigiendo lo de «con sesión»; el encabezado público, no.
  const SOLO_CON_SESION = new Set(['Onboarding'])
  for (const [nombre, archivo] of paginas) {
    it(`${nombre}: con sesión, nada para visitantes; sin sesión, su encabezado`, () => {
      const Pagina = modulos[archivo]
      const adentro = dibujar(Pagina, { u: { tier: 'pro' }, c: null })
      expect(adentro).not.toMatch(cabecera)
      for (const oferta of OFERTAS) expect(adentro, String(oferta)).not.toMatch(oferta)
      // Por destino, no sólo por texto: un "Crear mi cuenta" también cuenta.
      expect(rutas(adentro).filter(r => r.startsWith('/login') || r.includes('demo=1'))).toEqual([])
      if (!SOLO_CON_SESION.has(nombre)) expect(dibujar(Pagina, { u: null, c: null })).toMatch(cabecera)
    })
  }
  it('con sesión, la Guía no queda con una frase cortada ("Andá a . Te pedimos…")', () => {
    const adentro = dibujar(modulos[archivoDe['GuiaEmpezar']], { u: { tier: 'pro' }, c: null })
    expect(adentro).toMatch(/Andá a <strong>Crear cuenta<\/strong>\. Te pedimos/)
    expect(dibujar(modulos[archivoDe['GuiaEmpezar']], { u: null, c: null })).toMatch(/Andá a <a href="\/login\?mode=register">Crear cuenta<\/a>/)
  })
  it('al visitante no se le esconde nada de más', () => {
    const afuera = (n) => dibujar(modulos[archivoDe[n]], { u: null, c: null })
    // Guía: el encabezado con "Iniciar sesión" y la tarjeta de la demo (que
    // abre en la cartera de ejemplo: utils/linkDeRegistro.js).
    expect(afuera('Guia')).toMatch(/>\s*Iniciar sesión\s*</)
    expect(rutas(afuera('Guia'))).toContain(LINK_DEL_DEMO)
    // Landing de búsqueda: el "Registrarse" de arriba, el botón grande y el
    // del final — los tres llevan a registrarse (se mira a dónde, no el texto).
    const cedears = afuera('LandingCedears')
    expect(rutas(cedears).filter(r => r === '/login?mode=register').length).toBeGreaterThanOrEqual(3)
    expect(cedears).toContain('Probalo con tu propia cartera')
    // Nota del Blog: el recuadro del final.
    expect(afuera('BlogFifoCedears')).toContain('Probá Rendi con tu cartera')
  })
})

describe('la lupa del celular (/buscar)', () => {
  // Cada fila es un enlace: se ve en el dibujo a dónde lleva. Sin nada escrito
  // ofrece los activos populares (los tuyos llegan después, del servidor). La
  // regla de cada tipo (CEDEAR, bono, ADR) la prueba utils/buscadorRapido.test.js.
  const destinos = (u, c) => rutas(dibujar(MobileSearch, { u, c }))
  it('lleva a donde lleva el ⌘K: la ficha del activo, lo tengas o no', () => {
    const r = destinos({ tier: 'pro' }, null)
    expect(r).toContain('/activo/AAPL')
    expect(r.some(x => x.startsWith('/activo/YPFD'))).toBe(true)
    expect(r.some(x => x.startsWith('/fundamentals'))).toBe(false)
    expect(r.some(x => x.startsWith('/posiciones'))).toBe(false)
  })
  it('una acción argentina sin ADR también abre su ficha (tiene gráfico) y se ilumina al tocarla', () => {
    const html = dibujar(MobileSearch, { u: { tier: 'pro' }, c: null })
    expect(html).toContain('>COME<')
    expect(rutas(html).filter(x => x.includes('COME'))).toEqual(['/activo/COME', '/activo/COME'])
    // La fila es el elemento con `border-t` más cercano antes del ticker; se mira
    // su clase entera, sin depender del orden de las clases.
    const antes = html.slice(0, html.indexOf('>COME<'))
    const filas = [...antes.matchAll(/<div class="([^"]*\bborder-t\b[^"]*)"/g)]
    expect(filas[filas.length - 1][1]).toMatch(/\bactive:/)
  })
  it('al asesor en su nivel le ofrece watchlist y fichas (no cartera, que no tiene); adentro de un cliente, también', () => {
    const estrella = 'aria-label="Agregar a watchlist"'
    expect(dibujar(MobileSearch, { u: { tier: 'pro' }, c: null })).toContain(estrella)
    expect(dibujar(MobileSearch, { u: { tier: 'advisor' }, c: ANA })).toContain(estrella)
    expect(destinos({ tier: 'advisor' }, ANA)).toContain('/activo/AAPL')
    // Desde el 02/12/2026 tiene Análisis de mercado y «Tu lista» (su watchlist).
    const suNivel = dibujar(MobileSearch, { u: { tier: 'advisor' }, c: null })
    expect(suNivel).toContain(estrella)
    expect(destinos({ tier: 'advisor' }, null)).toContain('/activo/AAPL')
    expect(suNivel).not.toContain('En tu portfolio')
  })
})
