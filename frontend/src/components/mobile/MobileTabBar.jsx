// MobileTabBar — bottom tabs + FAB central (Sprint M1 mobile).
// ═══════════════════════════════════════════════════════════════════════════
// 5 tabs: Inicio · Cartera · [+] · Gráfico · Más.
// El asesor en su nivel (sin cliente abierto), 5 sin el "+":
// Dashboard · Clientes · Novedades · Gráfico · Más (ver ADVISOR_TABS).
// El "+" no es navegación — abre un sheet de quick actions (Nueva op, Nueva
// posición, Watchlist, Buscar). El sheet vive como sibling acá para no tener
// que duplicar lógica en cada página. Abajo, en una franja aparte, «Importar
// historial» (como adentro del botón Registrar de la compu; 2026-10-19 salió
// de «Más» y vino acá).
//
// Patrón del audit:
// - Tab bar fija al fondo, h=56px, separada del body por border-line.
// - Tab activa: text-ink-0 + dot signal verde (no background pill).
// - FAB: violet accent (data-violet token), 56×56, ligeramente elevado.
// - Pulsado del FAB → bottom sheet con 4 acciones.
//
// IMPORTANTE: solo se renderiza cuando useIsMobile() es true. App.jsx hace
// el switch desktop/mobile a nivel layout.

import { useState } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import {
  Home, Briefcase, MoreHorizontal, Plus,
  PlusCircle, Repeat, Star, Search, TrendingDown,
  LayoutDashboard, Users, Newspaper,
} from 'lucide-react'
import BottomSheet from './BottomSheet'
import { ESPACIO_ABAJO_CELULAR } from './espacioAbajo'
import { track } from '../../utils/track'
import { prefetchRoute } from '../../utils/routePrefetch'
import { useAuth } from '../../contexts/AuthContext'
import { useAdvisorContext } from '../../contexts/AdvisorContext'
import { useAlertsContext } from '../../contexts/AlertsContext'
import { menuVisible, GRAFICO } from '../../utils/navegacion'
import { direccionDeRegistrar, IMPORTAR_HISTORIAL } from '../../utils/registrar'

const TABS = [
  // "Inicio", igual que en "Más" (antes: "Home" acá y "Resumen" allá, para
  // la misma pantalla).
  { to: '/',             label: 'Inicio',     icon: Home },
  { to: '/posiciones',   label: 'Cartera',    icon: Briefcase },
  // [+] FAB ocupa el slot 3 — no es NavLink
  // «Gráfico», a un toque como entrar a TradingView (Nico, 10/12: eligió que
  // ocupe el lugar de «Métricas», que sigue en «Más» → Salud de cartera). El
  // mismo destino, nombre e ícono que el menú de la compu (utils/navegacion.js).
  { to: GRAFICO.to,      label: GRAFICO.label, icon: GRAFICO.icon },
  { to: '/mas',          label: 'Más',        icon: MoreHorizontal },
]

// El asesor EN SU PROPIO NIVEL no tiene cartera propia (audit: la bar
// mostraba Home/Cartera/Insights — superficies que su nav oculta — y el FAB
// registraba compras EN SU CUENTA DE TRABAJO). Sus tabs son las de su mundo,
// sin FAB. Adentro de un cliente vuelven las TABS normales (es SU cartera).
// «Gráfico» también va acá (Nico, 11/12): el 10/12 entró a la barra de TABS y
// ésta quedó sin él — el asesor tenía que ir a «Más» → Análisis de mercado.
// Va en el 4.º lugar, el mismo que en TABS, para que no cambie de sitio al
// entrar o salir de un cliente.
const ADVISOR_TABS = [
  { to: '/dashboard',  label: 'Dashboard', icon: LayoutDashboard },
  { to: '/clientes',   label: 'Clientes',  icon: Users },
  { to: '/novedades',  label: 'Novedades', icon: Newspaper },
  { to: GRAFICO.to,    label: GRAFICO.label, icon: GRAFICO.icon },
  { to: '/mas',        label: 'Más',       icon: MoreHorizontal },
]

const ESPACIO_STYLE = { height: `calc(${ESPACIO_ABAJO_CELULAR}px + env(safe-area-inset-bottom, 0px))` }

export default function MobileTabBar() {
  const [fabOpen, setFabOpen] = useState(false)
  const { user } = useAuth()
  const { clientCtx } = useAdvisorContext()
  // La regla del asesor es la del menú lateral y del menú "Más"
  // (utils/navegacion.js): una sola, para que las tres no se desvíen.
  const { atOwnLevel } = menuVisible({ user, clientCtx })

  if (atOwnLevel) {
    return (
      <>
        <div aria-hidden data-espacio-abajo="" style={ESPACIO_STYLE} />
        <nav
          className="fixed bottom-0 left-0 right-0 z-40 bg-bg-0/95 backdrop-blur-md border-t border-line"
          role="navigation"
          aria-label="Navegación principal"
          style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        >
          <div className="grid grid-cols-5 h-14">
            {ADVISOR_TABS.map((t) => <TabItem key={t.to} {...t} />)}
          </div>
        </nav>
      </>
    )
  }

  return (
    <>
      {/* Lo que se deja libre al final: la barra Y los botones flotantes que se
          apoyan encima (espacioAbajo.js; auditoría D8: con 64 px el final de
          cada página quedaba debajo de Mervall-E y WhatsApp). */}
      <div aria-hidden data-espacio-abajo="" style={ESPACIO_STYLE} />

      <nav
        className="fixed bottom-0 left-0 right-0 z-40 bg-bg-0/95 backdrop-blur-md border-t border-line"
        role="navigation"
        aria-label="Navegación principal"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="grid grid-cols-5 h-14">
          {TABS.slice(0, 2).map((t) => <TabItem key={t.to} {...t} />)}

          {/* FAB central */}
          <button
            onClick={() => {
              track('mobile_fab_opened')
              setFabOpen(true)
            }}
            aria-label="Abrir acciones rápidas"
            className="relative flex items-center justify-center"
          >
            <span
              aria-hidden
              className="absolute -top-4 w-12 h-12 rounded-full bg-data-violet flex items-center justify-center shadow-lg shadow-data-violet/30 hover:bg-data-violet/90 active:scale-95 transition-transform"
            >
              <Plus size={20} strokeWidth={2} className="text-white" />
            </span>
            {/* "Registrar": decía "Acciones", que se confundía con los filtros
                "Acciones US / AR" de la lupa. */}
            <span className="absolute bottom-1 text-[12.5px] text-ink-3 font-medium">
              Registrar
            </span>
          </button>

          {TABS.slice(2).map((t) => <TabItem key={t.to} {...t} />)}
        </div>
      </nav>

      {fabOpen && <QuickActionsSheet onClose={() => setFabOpen(false)} />}
    </>
  )
}

// ─── Tab item ────────────────────────────────────────────────────────────

function TabItem({ to, label, icon: Icon }) {
  const ruta = to.split('?')[0]
  // "Más" lleva el puntito de alertas sin ver, como "Alertas" en el menú de la
  // compu: en el celular Alertas vive adentro de "Más".
  const { unseenCount = 0 } = useAlertsContext()
  const puntito = ruta === '/mas' && unseenCount > 0
  return (
    <NavLink
      to={to}
      end={to === '/'}
      onTouchStart={() => prefetchRoute(ruta)}
      onFocus={() => prefetchRoute(ruta)}
      className={({ isActive }) =>
        // BUG FIX (audit 2026-05-25): el `absolute top-1` del dot indicator
        // necesita `position: relative` en el padre, sino el dot se posiciona
        // respecto al <nav fixed bottom-0> (todos en top-left, invisible).
        `relative flex flex-col items-center justify-center gap-0.5 text-[10px] transition-colors ${
          isActive ? 'text-ink-0' : 'text-ink-3 hover:text-ink-1'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <span className="relative">
            <Icon size={18} strokeWidth={1.75} />
            {puntito && (
              <span title="Tenés alertas sin ver"
                className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-data-violet" />
            )}
          </span>
          <span className="text-[12px] font-medium">{label}</span>
          {isActive && (
            <span
              aria-hidden
              className="absolute top-1 w-1 h-1 rounded-full bg-rendi-pos"
            />
          )}
        </>
      )}
    </NavLink>
  )
}

// ─── Quick actions sheet ─────────────────────────────────────────────────
// Versión inicial M1 (sheet simple). En M2 va a usar el BottomSheet
// formal con drag handle + sticky footer.

// Exportadas para la prueba que exige que cada una vaya a una pantalla que la
// entienda ("Agregar a watchlist" iba a `/?action=watchlist`, que nadie leía).
export const QUICK_ACTIONS = [
  // Compra y venta separadas, igual que desktop. La compra es el alta de la
  // posición; la venta abre el flow FIFO — si hay 1 sola tenencia la vende
  // directo, si hay varias lleva a elegir de la lista. La dirección de cada una
  // sale de utils/registrar.js, la lista que también lee el botón «Registrar»
  // del menú lateral de la compu.
  {
    code: 'new_position',
    label: 'Registrar compra',
    sub: 'Agregar una tenencia nueva',
    icon: PlusCircle,
    tone: 'accent',
    to: direccionDeRegistrar('comprar'),
  },
  {
    code: 'sell_position',
    label: 'Registrar venta',
    sub: 'Vender una tenencia',
    icon: TrendingDown,
    tone: 'pos',
    to: direccionDeRegistrar('vender'),
  },
  {
    code: 'watchlist',
    label: 'Agregar a watchlist',
    sub: 'Seguir un ticker',
    icon: Star,
    tone: 'warn',
    // El buscador tiene la estrella para seguir un ticker. Iba a
    // `/?action=watchlist`, que nadie lee: caía en Inicio sin abrir nada.
    to: '/buscar',
  },
  {
    code: 'search',
    label: 'Buscar activo',
    // La lupa no muestra precios: abre tu ficha, la empresa, o lo seguís.
    sub: 'Tu ficha, la empresa o seguirlo',
    icon: Search,
    tone: 'info',
    to: '/buscar',
  },
]

const TONE_CLASS = {
  pos:    'bg-rendi-pos/10 text-rendi-pos border-rendi-pos/30',
  accent: 'bg-rendi-accent/10 text-rendi-accent border-rendi-accent/30',
  warn:   'bg-rendi-warn/10 text-rendi-warn border-rendi-warn/30',
  info:   'bg-data-cyan/10 text-data-cyan border-data-cyan/30',
}

// Exportada para la prueba que compara a dónde lleva el celular con el menú de
// la compu (Importar vive acá, no en «Más»).
export function QuickActionsSheet({ onClose }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { clientCtx } = useAdvisorContext()
  // Quién ve Importar sale de la lista compartida (utils/navegacion.js), la
  // misma que usa el botón Registrar de la compu.
  const { importar } = menuVisible({ user, clientCtx })

  function handleAction(action) {
    // Sin evento propio: cada acción ya se mide donde llega (la pantalla, o
    // «Empezó a agregar/vender»). Marcarla acá contaba el mismo toque dos veces
    // en el panel de uso (auditoría 2026-10-08).
    onClose()
    navigate(action.to)
  }

  return (
    <BottomSheet
      open
      onClose={onClose}
      eyebrow="Acciones rápidas"
      title="¿Qué querés hacer?"
      ariaLabel="Acciones rápidas"
    >
      <ul className="px-3 py-2">
        {QUICK_ACTIONS.map((a) => {
          const Icon = a.icon
          return (
            <li key={a.code}>
              <button
                onClick={() => handleAction(a)}
                className="w-full flex items-center gap-3 px-3 py-3 rounded-lg hover:bg-bg-2/60 active:bg-bg-3 transition-colors text-left"
              >
                <span className={`w-10 h-10 rounded-full border ${TONE_CLASS[a.tone] || TONE_CLASS.info} flex items-center justify-center flex-shrink-0`}>
                  <Icon size={16} strokeWidth={1.75} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-ink-0 leading-tight">{a.label}</span>
                  <span className="block text-[11px] text-ink-3 leading-tight mt-0.5">{a.sub}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {importar && (() => {
        const ImportIcon = importar.icon
        return (
          <div className="mx-3 mb-3 pt-2 border-t border-line">
            <p className="px-3 pt-1 pb-1 text-[12px] text-ink-3">{IMPORTAR_HISTORIAL.pregunta}</p>
            <Link
              to={importar.abre}
              onClick={onClose}
              className="w-full flex items-center gap-3 px-3 py-3 rounded-lg bg-bg-1 hover:bg-bg-2/60 active:bg-bg-3 transition-colors text-left"
            >
              <span className="w-10 h-10 rounded-full border border-dashed border-data-violet/60 text-data-violet flex items-center justify-center flex-shrink-0">
                <ImportIcon size={16} strokeWidth={1.75} aria-hidden="true" />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium text-ink-0 leading-tight">{IMPORTAR_HISTORIAL.label}</span>
                <span className="block text-[11px] text-ink-3 leading-tight mt-0.5">{IMPORTAR_HISTORIAL.sub}</span>
              </span>
            </Link>
          </div>
        )
      })()}
    </BottomSheet>
  )
}
