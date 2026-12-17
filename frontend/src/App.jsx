import { useEffect, useRef, useState, lazy, Suspense } from 'react'
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { VozProvider } from './contexts/VozContext'
import RendiMate from './components/voz/RendiMate'
import IslaSegura from './components/voz/IslaSegura'
import TourNovedades from './components/tour/TourNovedades'
import TourTecnico from './components/tour/TourTecnico'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { CurrencyProvider } from './contexts/CurrencyContext'
import { PrivacyProvider } from './contexts/PrivacyContext'
import { ModoRendimientoProvider } from './contexts/ModoRendimientoContext'
import { CoachDrawerProvider } from './contexts/CoachDrawerContext'
import { AlertsProvider } from './contexts/AlertsContext'
import { AdvisorProvider, useAdvisorContext } from './contexts/AdvisorContext'
import ClientContextBar from './components/advisor/ClientContextBar'
import CuentaCambiadaEnOtraPestana from './components/CuentaCambiadaEnOtraPestana'
import Sidebar from './components/Sidebar'
import TransicionDePantalla from './components/TransicionDePantalla'
import BuscadorRapido from './components/BuscadorRapido'
import { muroTapaLaPantalla } from './utils/muroDePlan'
import { faltaConfigurar, bienvenidaTapaLaPantalla } from './utils/bienvenidaObligatoria'
import { getClientContext } from './utils/api'
import { PageSkeleton } from './components/Skeleton'
import MobileTabBar from './components/mobile/MobileTabBar'
import MobileTopBar from './components/mobile/MobileTopBar'
import MarketTicker from './components/MarketTicker'
import DemoBanner from './components/DemoBanner'
// Barra del free trial — en el shell, no en /planes: el aviso del día 8
// ("mañana pasás a Plus") tiene que verlo el que está usando la app.
import { TrialBanner } from './components/plan/TrialCta'
import MuroElegirPlan from './components/plan/MuroElegirPlan'
import AvisoPrecios from './components/plan/AvisoPrecios'
import SupportWhatsAppFab from './components/SupportWhatsAppFab'
import { useIsMobile } from './hooks/useIsMobile'
import { trackRoute } from './utils/track'
import { registrarPantalla } from './utils/uso'
import { actualizarDireccionParaGoogle, trackPageView } from './utils/analytics'
import { sincronizarPixelConLaDireccion, trackMetaPageView } from './utils/metaPixel'
import { sincronizarClarity } from './utils/clarity'
import { useAutoUpdate } from './utils/autoUpdate'
import { RESUMEN_DEL_ASESOR } from './utils/navegacion'
// Las páginas públicas salen de una sola lista (ver paginasPublicas.js): la
// misma que se publica ya escrita para los buscadores y las IA.
import { COMPONENTES_PUBLICOS } from './paginasPublicas'

// ─── Eager imports: páginas del flujo no-autenticado ──────────────────────────
// Estas son las primeras que ve un user sin login (Landing → Login →
// VerifyEmail/ResetPassword). Mantenerlas eager elimina un lazy load del
// path crítico de adquisición.
import Login from './pages/Login'
import Landing from './pages/Landing'
import VerifyEmail from './pages/VerifyEmail'
import ResetPassword from './pages/ResetPassword'
import ClaimAccount from './pages/ClaimAccount'
import AdvisorAccessRequest from './pages/AdvisorAccessRequest'
import ReportPublic from './pages/ReportPublic'
// Empieza a contar los cambios de la cartera (para que cada número muestre cómo
// cambió: components/NumeroQueCambia). Tiene que escuchar desde ANTES de la
// primera escritura, por eso se carga acá y no con la primera pantalla.
import './utils/valoresVistos'

// ─── Lazy imports: páginas del flujo autenticado ──────────────────────────────
// Cada página queda en su propio chunk JS, descargado on-demand al navegar.
// Beneficio: bundle main pasa de ~600KB → ~150KB gzip (Insights 2869L,
// Positions 2481L, Reports, Wrapped, Recharts ~150KB ya no entran al main).
// TTI inicial mejora ~1.5-2.5s en mobile 4G.
const Home = lazy(() => import('./pages/Home'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Positions = lazy(() => import('./pages/Positions'))
const Monthly = lazy(() => import('./pages/Monthly'))
const Operations = lazy(() => import('./pages/Operations'))
const Config = lazy(() => import('./pages/Config'))
const Insights = lazy(() => import('./pages/Insights'))
const Admin = lazy(() => import('./pages/Admin'))
const AdminPruebas = lazy(() => import('./pages/AdminPruebas'))
const Goals = lazy(() => import('./pages/Goals'))
const Imports = lazy(() => import('./pages/Imports'))
const IolLab = lazy(() => import('./pages/IolLab'))   // escondida: /lab/iol (PLAN_iol_sync.md)
const Alertas = lazy(() => import('./pages/Alertas'))
const RendiAI = lazy(() => import('./pages/RendiAI'))
const Reports = lazy(() => import('./pages/Reports'))
const Novedades = lazy(() => import('./pages/Novedades'))
const ResumenMercado = lazy(() => import('./pages/ResumenMercado'))
const ResumenCartera = lazy(() => import('./pages/ResumenCartera'))
const FirstInsight = lazy(() => import('./pages/FirstInsight'))
const Behavioral = lazy(() => import('./pages/Behavioral'))
const Wrapped = lazy(() => import('./pages/Wrapped'))
// Restructure 2026-05-27: páginas wrapper que consolidan secciones del nav.
// Analisis = Insights + Comportamiento + Reportes en 4 tabs.
// Cartera = Posiciones + Dashboard + Objetivos en 4 tabs.
// Las páginas internas siguen existiendo como rutas (alias) — ver redirects.
const Analisis = lazy(() => import('./pages/Analisis'))
const Fundamentals = lazy(() => import('./pages/Fundamentals'))
const AssetDetail = lazy(() => import('./pages/AssetDetail'))
const AnalisisTecnico = lazy(() => import('./pages/AnalisisTecnico'))
const Grafico = lazy(() => import('./pages/Grafico'))
const Cartera = lazy(() => import('./pages/Cartera'))
const PerfilInversor = lazy(() => import('./pages/PerfilInversor'))
// Plan Asesor: roster de clientes + drill-down + operación grupal (tier advisor)
const AdvisorClients = lazy(() => import('./pages/AdvisorClients'))
// Plan Asesor: carga de historiales de varios clientes por tanda (nivel propio)
const AdvisorImports = lazy(() => import('./pages/AdvisorImports'))
const AdvisorCobros = lazy(() => import('./pages/AdvisorCobros'))
const More = lazy(() => import('./pages/More'))
const Planes = COMPONENTES_PUBLICOS['/planes']
// BillingReturn exporta 3 componentes — Vite los dedupea en un solo chunk
// porque comparten el import path. El user solo entra a UNO de los 3 según
// el resultado de Mercado Pago, pero los 3 quedan en el mismo bundle.
const BillingSuccess = lazy(() => import('./pages/BillingReturn').then(m => ({ default: m.BillingSuccess })))
const BillingPending = lazy(() => import('./pages/BillingReturn').then(m => ({ default: m.BillingPending })))
const BillingFailure = lazy(() => import('./pages/BillingReturn').then(m => ({ default: m.BillingFailure })))
const MobileSearch = lazy(() => import('./pages/MobileSearch'))
const PositionDetailMobile = lazy(() => import('./pages/PositionDetailMobile'))
// Páginas legales — accesibles SIN login (compliance: el user puede leer
// los T&C antes de pagar / sin tener una cuenta). Lazy igual porque la
// mayoría de los visitantes no las necesitan ver.
const Terminos = COMPONENTES_PUBLICOS['/terminos']
const Reembolso = COMPONENTES_PUBLICOS['/reembolso']
const Privacidad = COMPONENTES_PUBLICOS['/privacidad']

// SEO landings — páginas keyword-específicas que rankean long-tail
// (cocos, iol, binance, cedears, bonos AR, cripto e impuestos). Accesibles
// sin login. Lazy porque solo se cargan cuando alguien viene de Google.
const LandingCocos = COMPONENTES_PUBLICOS['/brokers/cocos']
const LandingIOL = COMPONENTES_PUBLICOS['/brokers/iol']
const LandingBalanz = COMPONENTES_PUBLICOS['/brokers/balanz']
const LandingBullMarket = COMPONENTES_PUBLICOS['/brokers/bull-market']
const LandingPPI = COMPONENTES_PUBLICOS['/brokers/ppi']
const LandingBinance = COMPONENTES_PUBLICOS['/brokers/binance']
const LandingCedears = COMPONENTES_PUBLICOS['/cedears']
const LandingBonosAR = COMPONENTES_PUBLICOS['/bonos-argentinos']
const LandingAfipCripto = COMPONENTES_PUBLICOS['/afip-cripto']

// Blog — accesible sin login. Cada artículo es un componente JSX por
// simplicidad (no markdown). Para agregar uno: crear el archivo + entry
// en pages/Blog.jsx POSTS + ruta acá + sitemap.
const Blog = COMPONENTES_PUBLICOS['/blog']
const BlogFifoCedears = COMPONENTES_PUBLICOS['/blog/fifo-cedears-argentina']
const BlogPnlRealUsdBlue = COMPONENTES_PUBLICOS['/blog/pnl-real-usd-blue-argentina']
const BlogComparativaBrokers = COMPONENTES_PUBLICOS['/blog/comparativa-brokers-argentina']

// La bienvenida obligatoria con Mervall-E: una cuenta nueva no ve Rendi hasta
// subir y confirmar un archivo de su broker. La manda acá la puerta de Layout
// (utils/bienvenidaObligatoria.js) y se dibuja sin el armazón de la app.
const Onboarding = lazy(() => import('./pages/Onboarding'))

// Guía / Manual completo — accesible sin login. Index + 6 sub-secciones.
// Linkeado desde la Landing (botón "Ver guía completa" en HowItWorks) y
// desde el Sidebar (footer) para usuarios logueados. SEO friendly: cada
// sub-página tiene su propio canonical + metadescription.
const Guia = COMPONENTES_PUBLICOS['/guia']
const GuiaEmpezar = COMPONENTES_PUBLICOS['/guia/empezar']
const GuiaCarteraYOperaciones = COMPONENTES_PUBLICOS['/guia/cartera-y-operaciones']
const GuiaInsightsYReportes = COMPONENTES_PUBLICOS['/guia/insights-y-reportes']
const GuiaCoachIA = COMPONENTES_PUBLICOS['/guia/coach-ia']
const GuiaNovedades = COMPONENTES_PUBLICOS['/guia/novedades']
const GuiaCuentaYPlanes = COMPONENTES_PUBLICOS['/guia/cuenta-y-planes']
const GuiaAsesores = COMPONENTES_PUBLICOS['/guia/asesores']

// Fallback mínimo mientras carga el chunk. El shell (Sidebar / MobileTopBar)
// queda montado, así que la nav no parpadea — solo el content area se reemplaza.
function PageFallback() {
  return <PageSkeleton />
}

export function RouteTracker() {
  // Trackea cambios de ruta automáticamente. Vive adentro del <BrowserRouter>
  // implícito de App.jsx (asume que react-router-dom está montado por encima).
  // Manda el route change a 2 destinos:
  //   - trackRoute(): nuestro backend telemetry interno (api.post /track)
  //   - trackPageView(): Google Analytics 4 (page_view event)
  const location = useLocation()
  const prev = useRef(location.pathname)
  // Auto-update proactivo: chequea si hay un bundle más nuevo publicado y
  // recarga en un momento seguro (navegación / reapertura). Complementa el
  // handler de "chunk viejo" de main.jsx. Vive acá porque RouteTracker se
  // monta una sola vez, siempre, dentro del router.
  useAutoUpdate(location.pathname)
  // Page view inicial — el primer render no dispara el useEffect con prev≠new,
  // así que lo trackeamos explícito.
  useEffect(() => {
    trackPageView(location.pathname)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (prev.current !== location.pathname) {
      trackRoute(prev.current, location.pathname)
      // La pantalla inicial la cuenta activarUso (AuthContext), acá sólo los cambios.
      registrarPantalla(location.pathname)
      trackPageView(location.pathname)
      trackMetaPageView()  // Meta Pixel — PageView en navegación SPA (retargeting)
      prev.current = location.pathname
    }
  }, [location.pathname])
  // También cuando sólo cambian los parámetros (una pestaña, un porcentaje):
  // lo que gtag.js manda solo (scroll, tiempo en la página) lleva la última
  // dirección que se le dio, y tiene que ser la limpia de ahora; y el píxel de
  // Meta se calla en una dirección que no es limpia (utils/metaPixel.js).
  useEffect(() => {
    actualizarDireccionParaGoogle()
    sincronizarPixelConLaDireccion()
    // Clarity se apaga al entrar a una cuenta o a una dirección con datos.
    sincronizarClarity()
  }, [location.pathname, location.search])
  return null
}

// El acompañante sólo aparece con sesión y fuera de los flujos que piden la
// pantalla entera: durante el onboarding o la primera lectura, una tarjeta
// flotando arriba a la derecha estorba en vez de acompañar.
const SIN_ACOMPANANTE = ['/onboarding', '/bienvenida', '/claim', '/verify-email', '/reset-password']

function VozGate() {
  const { user, isDemo } = useAuth()
  const { pathname } = useLocation()
  if (!user) return null
  if (SIN_ACOMPANANTE.some(r => pathname.startsWith(r))) return null
  // Mientras le falta cargar su historial, tampoco: la isla y los tutoriales
  // presentan una app que todavía no puede ver (la puerta lo manda a
  // /onboarding, y en el instante del cambio no tienen que asomarse).
  if (faltaConfigurar(user, { isDemo, clientCtx: getClientContext() })) return null
  // Con la cuenta EN PAUSA tampoco. Visto en el navegador: la burbuja quedaba
  // flotando ENCIMA del muro, con sus propios botones, ofreciéndose a explicar
  // una app a la que esa persona no puede entrar. Y encima le tapaba la mitad
  // del muro, que es la única pantalla que le queda.
  if (user.cuenta_en_pausa) return null
  // EL ASESOR TAMBIÉN. Quedó afuera cuando esto se armó, con un motivo que era
  // cierto entonces: el acompañante le habría mandado el snapshot de su cuenta
  // personal, que está vacía. Desde que el modo LIBRO existe eso ya no pasa —
  // el servidor arma el contexto del libro solo, mirando quién pregunta, y el
  // acompañante directamente no le pide la cartera personal (ver VozContext).
  //
  // Y le sirve igual o más: el asesor se pasa el día mirando carteras de
  // clientes, que es exactamente cuando conviene poder preguntar sin salir de
  // la pantalla.
  // La isla va ADENTRO de su propia red: si falla, se apaga sola y el resto de
  // la app sigue. Un acompañante que se lleva puesta la pantalla de la cartera
  // es una desproporción, aunque esté roto. `reintentarEn` le da otra
  // oportunidad al cambiar de sección.
  return (
    <IslaSegura reintentarEn={pathname}>
      <RendiMate />
      {/* El tutorial va en la misma red: si algo falla al resaltar, se apaga
          solo en vez de dejar la pantalla oscurecida y sin salida — que sería
          peor que no tenerlo. */}
      <TourNovedades />
      <TourTecnico />
    </IslaSegura>
  )
}

function AdvisorLandingRedirect() {
  // Plan Asesor: "/" es la PUERTA de entrada y la del asesor en su propio
  // nivel es su Dashboard. Redirigimos SIEMPRE que caiga ahí (login, click en
  // el logo, catch-all de rutas, re-login en la misma pestaña, el ícono
  // instalado) a su Dashboard. La marca once-per-tab vieja fallaba en el
  // re-login (audit: el logout no la limpiaba → aterrizaba en una página
  // sin nav). Adentro de un cliente, "/" es válida (Mercado del cliente).
  // El Resumen de mercado SÍ es suyo desde el 02/12/2026, pero en su propia
  // dirección (RESUMEN_DEL_ASESOR, /mercado: utils/navegacion.js), que es la
  // que le ofrece el menú; así esta puerta sigue siendo una sola regla.
  const { user } = useAuth()
  const { clientCtx } = useAdvisorContext()
  const location = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    if (user?.tier !== 'advisor' || clientCtx) return
    if (location.pathname !== '/') return
    navigate('/dashboard', { replace: true })
  }, [user?.tier, clientCtx, location.pathname, navigate])
  return null
}

function AppRoutes() {
  // Las rutas son las mismas en desktop y mobile — el layout cambia, el
  // árbol de rutas no. Algunas páginas detectan useIsMobile() internamente
  // para variar el render.
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      {/* El Resumen de mercado del asesor en su nivel: la misma pantalla en
          otra dirección, porque «/» lo lleva a su Dashboard
          (RESUMEN_DEL_ASESOR en utils/navegacion.js). */}
      <Route path={RESUMEN_DEL_ASESOR} element={<Home />} />
      {/* Restructure 2026-05-27: rutas wrapper consolidadas. Las URLs viejas
          (/dashboard, /insights, etc.) mantienen redirects para no romper
          bookmarks ni links externos. */}
      <Route path="/posiciones" element={<Cartera />} />
      <Route path="/analisis" element={<Analisis />} />
      <Route path="/fundamentals" element={<Fundamentals />} />
      <Route path="/activo/:ticker" element={<AssetDetail />} />
      {/* «Análisis técnico» (menú → Análisis de mercado), en pestañas: Panorama,
          Tu lista (?tab=lista, también desde «Ver como tablero» del inicio) y
          Señales de la semana (?tab=senales). /tu-lista era la dirección de la
          lista antes de tener lugar en el menú. */}
      <Route path="/analisis-tecnico" element={<AnalisisTecnico />} />
      {/* «Gráfico» (menú, arriba de todo; Nico, 09/12/2026): el MISMO gráfico
          de la pestaña «Gráfico» de Análisis técnico, solo y en pantalla
          completa de entrada (pages/Grafico.jsx). */}
      <Route path="/grafico" element={<Grafico />} />
      <Route path="/tu-lista" element={<Navigate to="/analisis-tecnico?tab=lista" replace />} />
      {/* Dashboard vuelve a ser página propia (ítem "Dashboard" del sidebar,
          principal dentro de "Tu Cartera"). Antes era un tab de Cartera. */}
      {/* Informe del período: el link público TAMBIÉN debe resolver con
          sesión activa — un cliente logueado (o el propio asesor tocando
          "Abrir") caía al catch-all y aterrizaba en Home (audit). */}
      <Route path="/i/:token" element={<ReportPublic />} />
      {/* Pedido de acceso del asesor: aceptar exige sesión, así que la ruta
          tiene que resolver TAMBIÉN acá — si no, el que vuelve del login cae
          al catch-all y aterriza en Home sin haber respondido nada. */}
      <Route path="/acceso" element={<AdvisorAccessRequest />} />
      <Route path="/dashboard"       element={<Dashboard />} />
      <Route path="/objetivos"       element={<Navigate to="/posiciones?tab=objetivos"   replace />} />
      <Route path="/insights"        element={<Navigate to="/analisis?tab=diagnostico"   replace />} />
      <Route path="/comportamiento"  element={<Navigate to="/analisis?tab=comportamiento" replace />} />
      <Route path="/reportes"        element={<Navigate to="/analisis?tab=reportes"      replace />} />
      <Route path="/mensual" element={<Monthly />} />
      <Route path="/novedades" element={<Novedades />} />
      {/* Lo abre la notificación del resumen del mercado
          (market_brief.PUSH_URL). Si se mueve, mover también esa constante. */}
      <Route path="/resumen" element={<ResumenMercado />} />
      {/* El último resumen de tu cartera: lo abren su notificación y «Leer el
          último» de Alertas (resumen_cartera.URL_ULTIMO). Si se mueve, mover
          también esa constante. */}
      <Route path="/resumen-cartera" element={<ResumenCartera />} />
      {/* Redirects back-compat */}
      <Route path="/eventos"  element={<Navigate to="/novedades?tab=eventos"  replace />} />
      <Route path="/noticias" element={<Navigate to="/novedades?tab=noticias" replace />} />
      <Route path="/operaciones" element={<Operations />} />
      <Route path="/config" element={<Config />} />
      {/* Perfil de inversor = el CRUCE "perfil declarado vs. tu cartera real"
          (ítem propio del sidebar en "Análisis"; antes era un tab de /analisis).
          El TEST/cuestionario sigue en Configuración › Test de inversor; esta
          página tiene el CTA para completarlo. */}
      <Route path="/perfil-inversor" element={<PerfilInversor />} />
      {/* Plan Asesor — gateado adentro por tier (advisor/admin) */}
      <Route path="/clientes" element={<AdvisorClients />} />
      <Route path="/importar-historiales" element={<AdvisorImports />} />
      <Route path="/cobros" element={<AdvisorCobros />} />
      {/* /objetivos sigue siendo redirect a /posiciones?tab=objetivos arriba */}
      <Route path="/wrapped" element={<Wrapped />} />
      <Route path="/imports" element={<Imports />} />
      <Route path="/lab/iol" element={<IolLab />} />
      <Route path="/alertas" element={<Alertas />} />
      <Route path="/ai" element={<RendiAI />} />
      {/* Back-compat: las alertas vivían en Config › Notificaciones */}
      <Route path="/config/notificaciones" element={<Navigate to="/alertas" replace />} />
      <Route path="/bienvenida" element={<FirstInsight />} />
      {/* La dibuja Layout ANTES de los armazones (sin menú ni barras): esta
          ruta queda para que la lista de pantallas de las pruebas la incluya. */}
      <Route path="/onboarding" element={<Onboarding />} />
      <Route path="/admin" element={<Admin />} />
      <Route path="/admin/pruebas" element={<AdminPruebas />} />
      <Route path="/planes" element={<Planes />} />
      {/* Páginas legales — duplicadas en flow no-auth abajo para que sean
          accesibles sin login (linkeadas desde Planes.jsx antes del CTA de pago). */}
      <Route path="/terminos" element={<Terminos />} />
      <Route path="/reembolso" element={<Reembolso />} />
      <Route path="/privacidad" element={<Privacidad />} />
      {/* SEO landings + blog — también duplicadas abajo para flow no-auth */}
      <Route path="/brokers/cocos" element={<LandingCocos />} />
      <Route path="/brokers/iol" element={<LandingIOL />} />
      <Route path="/brokers/balanz" element={<LandingBalanz />} />
      <Route path="/brokers/bull-market" element={<LandingBullMarket />} />
      <Route path="/brokers/ppi" element={<LandingPPI />} />
      <Route path="/brokers/binance" element={<LandingBinance />} />
      <Route path="/cedears" element={<LandingCedears />} />
      <Route path="/bonos-argentinos" element={<LandingBonosAR />} />
      <Route path="/afip-cripto" element={<LandingAfipCripto />} />
      <Route path="/blog" element={<Blog />} />
      <Route path="/blog/fifo-cedears-argentina" element={<BlogFifoCedears />} />
      <Route path="/blog/pnl-real-usd-blue-argentina" element={<BlogPnlRealUsdBlue />} />
      <Route path="/blog/comparativa-brokers-argentina" element={<BlogComparativaBrokers />} />
      {/* Guía / manual de uso — index + 6 secciones */}
      <Route path="/guia" element={<Guia />} />
      <Route path="/guia/empezar" element={<GuiaEmpezar />} />
      <Route path="/guia/cartera-y-operaciones" element={<GuiaCarteraYOperaciones />} />
      <Route path="/guia/insights-y-reportes" element={<GuiaInsightsYReportes />} />
      <Route path="/guia/coach-ia" element={<GuiaCoachIA />} />
      <Route path="/guia/novedades" element={<GuiaNovedades />} />
      <Route path="/guia/cuenta-y-planes" element={<GuiaCuentaYPlanes />} />
      <Route path="/guia/asesores" element={<GuiaAsesores />} />
      <Route path="/billing/success" element={<BillingSuccess />} />
      <Route path="/billing/pending" element={<BillingPending />} />
      <Route path="/billing/failure" element={<BillingFailure />} />
      {/* Mobile-only: "Más" drawer page + buscador full-screen + detail */}
      <Route path="/mas" element={<More />} />
      <Route path="/buscar" element={<MobileSearch />} />
      <Route path="/posiciones/:id" element={<PositionDetailMobile />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

// EL MURO de "elegí un plan". Hermano de <Layout/> por el mismo motivo que el
// acompañante: montado adentro habría que ponerlo en los DOS shells (celular y
// escritorio) y el día que alguien toque uno solo, el muro desaparece en el
// otro. Acá se monta una vez y tapa los dos.
//
// El muro de verdad lo aplica el backend: 402 `plan_requerido` en cualquier
// endpoint de datos. Esto es la cara visible de ese 402 — sin esta pantalla, la
// cuenta en pausa mostraría la app llena de errores rojos sin explicación.
function MuroDePlanGate() {
  const { user } = useAuth()
  const { pathname } = useLocation()
  const [anual, setAnual] = useState(false)

  // Cuenta en pausa, salvo /planes y /billing (por donde sale de la pausa): la
  // regla vive en utils/muroDePlan.js, compartida con el buscador ⌘K.
  if (!muroTapaLaPantalla(user, pathname)) return null

  return (
    <MuroElegirPlan
      anual={anual}
      onCambiarPeriodo={setAnual}
      resumen={user.pausa_resumen || null}
      motivo={user.pausa_motivo || null}
    />
  )
}


function Layout() {
  const { user, isDemo, bootstrapped, exitDemo } = useAuth()
  const isMobile = useIsMobile()
  const { pathname } = useLocation()

  // ─── Del demo al login o al registro ───────────────────────────────────
  // /login sólo existe SIN sesión (abajo): con sesión, el comodín de AppRoutes
  // manda todo lo desconocido a «/». El usuario del demo cuenta como sesión, así
  // que quien tenía el demo abierto (dura 12 h) y tocaba un anuncio o un
  // «Registrarse» que lleva a /login?mode=register caía en el inicio del demo,
  // sin formulario (diciembre 2026). El «Crear cuenta» de la barra del demo
  // andaba porque sale del demo ANTES de navegar; un link directo no.
  // Acá, en el único lugar por donde pasa cualquier llegada a /login (link,
  // dirección escrita, botón): se sale del demo y la dirección queda como vino
  // (con su ?mode=register y sus utm_*), que sin sesión dibuja el formulario.
  const delDemoAlLogin = isDemo && pathname.startsWith('/login')
  useEffect(() => {
    if (delDemoAlLogin) exitDemo()
  }, [delDemoAlLogin, exitDemo])
  if (delDemoAlLogin) return <PageFallback />

  if (!user) {
    return (
      <Suspense fallback={<PageFallback />}>
        <Routes>
          {/* Landing pública — primer punto de contacto sin login */}
          <Route path="/" element={<Landing />} />
          {/* Rutas accesibles SIN login — el user pasa por acá tras registrarse
              o tras clickear un magic link de password reset. */}
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          {/* Plan Asesor: link de invitación — el cliente reclama la cuenta
              que su asesor cargó, poniendo su propia contraseña. */}
          <Route path="/claim" element={<ClaimAccount />} />
          {/* Plan Asesor: pedido de acceso a una cuenta que YA existe. Acá no
              se reclama nada — el dueño acepta o rechaza. */}
          <Route path="/acceso" element={<AdvisorAccessRequest />} />
          {/* Informe del período (Plan Asesor): el link que el asesor le
              manda a su cliente — público, contenido congelado al generar. */}
          <Route path="/i/:token" element={<ReportPublic />} />
          {/* Planes — accesible sin login (el visitante decide comprar ANTES
              de crear cuenta; el flow de subscribe en sí requiere login pero
              la página de pricing es 100% pública e indexable por Google). */}
          <Route path="/planes" element={<Planes />} />
          {/* Legal — accesibles sin login (compliance + el user puede leer
              T&C antes de crear cuenta). Lazy igual que las del flow auth. */}
          <Route path="/terminos" element={<Terminos />} />
          <Route path="/reembolso" element={<Reembolso />} />
          <Route path="/privacidad" element={<Privacidad />} />
          {/* SEO landings públicas — visitantes desde Google sin sesión.
              Cada una rankea para una keyword AR-específica. */}
          <Route path="/brokers/cocos" element={<LandingCocos />} />
          <Route path="/brokers/iol" element={<LandingIOL />} />
          <Route path="/brokers/balanz" element={<LandingBalanz />} />
          <Route path="/brokers/bull-market" element={<LandingBullMarket />} />
          <Route path="/brokers/ppi" element={<LandingPPI />} />
          <Route path="/brokers/binance" element={<LandingBinance />} />
          <Route path="/cedears" element={<LandingCedears />} />
          <Route path="/bonos-argentinos" element={<LandingBonosAR />} />
          <Route path="/afip-cripto" element={<LandingAfipCripto />} />
          {/* Blog público */}
          <Route path="/blog" element={<Blog />} />
          <Route path="/blog/fifo-cedears-argentina" element={<BlogFifoCedears />} />
          <Route path="/blog/pnl-real-usd-blue-argentina" element={<BlogPnlRealUsdBlue />} />
          <Route path="/blog/comparativa-brokers-argentina" element={<BlogComparativaBrokers />} />
          {/* Guía / manual público — index + secciones, indexables. `asesores` no se
              lista para cuentas de usuario (el index filtra por tier), pero la URL es
              pública: sirve para mostrarle Rendi a un asesor antes de que tenga cuenta. */}
          <Route path="/guia" element={<Guia />} />
          <Route path="/guia/empezar" element={<GuiaEmpezar />} />
          <Route path="/guia/cartera-y-operaciones" element={<GuiaCarteraYOperaciones />} />
          <Route path="/guia/insights-y-reportes" element={<GuiaInsightsYReportes />} />
          <Route path="/guia/coach-ia" element={<GuiaCoachIA />} />
          <Route path="/guia/novedades" element={<GuiaNovedades />} />
          <Route path="/guia/cuenta-y-planes" element={<GuiaCuentaYPlanes />} />
          <Route path="/guia/asesores" element={<GuiaAsesores />} />
          <Route path="*" element={<Login />} />
        </Routes>
      </Suspense>
    )
  }

  // ─── La bienvenida obligatoria ─────────────────────────────────────────
  // UNA puerta para los dos armazones (celular y compu): está antes de que se
  // elija cuál, así el día que alguien toque uno solo no queda abierta en el
  // otro. La regla vive en utils/bienvenidaObligatoria.js (la consultan también
  // la isla de Mervall-E y el buscador ⌘K). El cliente abierto sale de
  // utils/api, la misma fuente que hidrata AdvisorProvider (que todavía no
  // está montado acá).
  if (bienvenidaTapaLaPantalla(user, pathname, { isDemo, clientCtx: getClientContext() })) {
    // Antes de que el servidor confirme la sesión, el usuario sale de lo
    // guardado en el navegador: no se decide con eso. Se espera sin mostrar la
    // app (si no, asomaba el inicio y después lo sacaba).
    if (!bootstrapped) return <PageFallback />
    return <Navigate to="/onboarding" replace />
  }
  // /onboarding se dibuja SIN el armazón, para cualquiera: sin menú, sin las
  // barras del celular, sin la barra de la prueba ni la cinta de cotizaciones,
  // sin ⌘K. Sólo la página, el aviso de «otra persona entró en otra pestaña» y
  // el botón de WhatsApp. (Si a quien entra no le falta nada, la página misma
  // lo manda al inicio.)
  if (pathname.startsWith('/onboarding')) {
    return (
      <>
        <CuentaCambiadaEnOtraPestana />
        <Suspense fallback={<PageFallback />}>
          <Onboarding />
        </Suspense>
        <SupportWhatsAppFab />
      </>
    )
  }

  // ─── Mobile shell ──────────────────────────────────────────────────────
  // Suspense envuelve SOLO el content area — el shell (TopBar/TabBar) sigue
  // montado mientras carga el chunk de la nueva ruta. Sin parpadeo en la nav.
  if (isMobile) {
    return (
      <AlertsProvider>
      <AdvisorProvider>
        <AdvisorLandingRedirect />
        <CuentaCambiadaEnOtraPestana />
        {/* Los avisos de arriba de todo van ADENTRO de la barra: así su alto
            entra en lo que la barra mide y nada de lo que se pega debajo
            queda tapado (ver components/mobile/avisos.js). */}
        <MobileTopBar>
          <ClientContextBar enLaBarra />
          <DemoBanner enLaBarra />
          {/* La barra del trial va en los DOS shells. Cuando se montó quedó
              solo en el de desktop (el reemplazo matcheó una sola indentación)
              y se verificó en viewport de escritorio, o sea justo la mitad que
              andaba: la mayoría de los usuarios de Rendi entra desde el celular
              y no veía ni el contador ni el aviso del día 8 — que es la mitad
              del mecanismo del trial encadenado. */}
          <TrialBanner enLaBarra />
        </MobileTopBar>
        <main className="min-h-screen">
          <TransicionDePantalla>
            <Suspense fallback={<PageFallback />}>
              <AppRoutes />
            </Suspense>
          </TransicionDePantalla>
        </main>
        <MobileTabBar />
        <SupportWhatsAppFab />
      </AdvisorProvider>
      </AlertsProvider>
    )
  }

  // ─── Desktop shell ─────────────────────────────────────────────────────
  // AlertsProvider envuelve el shell autenticado → el Sidebar lee unseenCount
  // para el badge y /alertas lo marca visto. Sólo para usuarios logueados
  // (queda tras el gate `if (!user)`), así useAlerts nunca fetchea sin sesión.
  return (
    <AlertsProvider>
    <AdvisorProvider>
      <AdvisorLandingRedirect />
      <CuentaCambiadaEnOtraPestana />
      <Sidebar />
      {/* main content shifteado dinámicamente por --sidebar-w
          (la sidebar setea esta CSS var según expandida/colapsada) */}
      <main
        className="min-h-screen transition-[margin] duration-200 ease-out"
        style={{ marginLeft: 'var(--sidebar-w, 220px)' }}
      >
        {/* La cinta de cotizaciones, la misma que en el celular va dentro de
            MobileTopBar. Acá no es fija: se va con el scroll, para no tapar
            los encabezados de las páginas que sí se quedan arriba. */}
        <MarketTicker className="border-b border-line bg-bg-0" />
        <ClientContextBar />
        <DemoBanner />
        <TrialBanner />
        <TransicionDePantalla>
          <Suspense fallback={<PageFallback />}>
            <AppRoutes />
          </Suspense>
        </TransicionDePantalla>
      </main>
      <SupportWhatsAppFab />
      {/* ⌘K / Ctrl+K: buscar una pantalla, un activo, una acción, o
          preguntarle a Mervall-E AI. Sólo compu (en el celular está /buscar). */}
      <BuscadorRapido />
    </AdvisorProvider>
    </AlertsProvider>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <CurrencyProvider>
          <PrivacyProvider>
          <ModoRendimientoProvider>
          <CoachDrawerProvider>
          <VozProvider>
            <div className="min-h-screen bg-bg-0 text-ink-0">
              {/* RouteTracker vive ACÁ (no dentro de los shells autenticados)
                  para que GA4 + Meta también midan al visitante SIN login:
                  Landing, /login, /verify-email. Antes solo se montaba tras el
                  gate `if (!user)`, así que el embudo de adquisición (el que
                  importa para los ads) era invisible en analytics. */}
              <RouteTracker />
              <Layout />
              <MuroDePlanGate />
              {/* Aviso único de cambio de precios. Hermano del muro y no hijo
                  de una página: así aparece una vez al entrar, sin importar en
                  qué pantalla caiga la sesión. No choca con el muro — el muro
                  es para cuentas en pausa y esto es sólo para quien paga. */}
              <AvisoPrecios />
              {/* EL ACOMPAÑANTE. Hermano de <Layout/>, no hijo de una página:
                  montado adentro el router lo desmontaría al navegar, el
                  <audio> se destruiría y Rendi se callaría a mitad de frase —
                  justo lo que se pidió que no pasara. Mismo patrón que el
                  selector de moneda del sidebar. Ver contexts/VozContext.jsx. */}
              <VozGate />
              {/* Mervall-E AI vive en /ai (página propia) — el drawer lateral se
                  retiró (clean pass 2026-07). useCoachDrawer().open() navega. */}
            </div>
          </VozProvider>
          </CoachDrawerProvider>
          </ModoRendimientoProvider>
          </PrivacyProvider>
        </CurrencyProvider>
      </AuthProvider>
    </ThemeProvider>
  )
}
