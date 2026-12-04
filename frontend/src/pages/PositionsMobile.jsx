// PositionsMobile — lista densa agrupada por broker (Sprint M1 + broker grouping).
// ═══════════════════════════════════════════════════════════════════════════
// Pares con la vista desktop: positions agrupadas por broker, cash al final
// de cada sección. Filtro por broker (Todos | cada uno) y botón "+ agregar".
//
// UX por sección:
//   ┌─ COCOS · ARS · $1,247 total
//   │  MSFT  44 · ARS    +3.5%    $638
//   │  AMZN  313 · ARS   +27.6%   $605
//   │  ...
//   │  ARS · Cash         —        $947   ← cash siempre al final
//   └─
//
// Filtro: tap en chip "Cocos" filtra a ese broker. "Todos" muestra todo.
// Botón "+" violeta abre modal de agregar broker (mismo flow que desktop).

import { useEffect, useMemo, useState, useRef, useCallback, lazy, Suspense, memo, createContext, useContext } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { ArrowDownUp, Search, Repeat, Star, Check, Briefcase, Plus, Pencil, Trash2, X, TrendingDown, TrendingUp, Download, Wallet, ChevronDown, ArrowRight, MoreVertical, HelpCircle } from 'lucide-react'
import { VAR_DIA, QUE_MIDE_VAR_DIA } from '../utils/queMideHoy'
import { AREA_TOCABLE } from '../components/InfoTooltip'
import { groupBrokersIntoAccounts } from '../utils/brokerAccounts'
import { brokersParaElegir, formularioDeCaja, cuentaDe } from '../utils/pataDeLaMoneda'
import { opcionesDeVenta, etiquetaDeVenta } from '../utils/opcionesDeVenta'
import { useVoz } from '../contexts/VozContext'
import AssetLogo from '../components/AssetLogo'
import FlashValue from '../components/FlashValue'
import EmptyState from '../components/EmptyState'
import BottomSheet from '../components/mobile/BottomSheet'
import Modal from '../components/Modal'
import UpgradeModal from '../components/plan/UpgradeModal'
// AddPositionFlow es un chunk pesado (~600 tickers de CRYPTO/STOCKS_US/CEDEARs/
// ETFs/INDICES/AR_LIDER/AR_GENERAL/BONDS_*). Lazy-load para que el primer
// render de /cartera no espere a parsearlo — solo cuando el user abre el flow.
const AddPositionFlow = lazy(() => import('../components/AddPositionFlow'))
import { PositionFormModal, SellModal, ConvertModal, EditGroupModal, EMPTY_POS, today, formDesdeElFlujo, formDeCompraDeFila, compraDeFilaSinMoneda } from './Positions'
import CashFlowModal from '../components/cash/CashFlowModal'
import CashMenuModal from '../components/cash/CashMenuModal'
import ConvertMenuModal from '../components/cash/ConvertMenuModal'
import { accionDelPedido, cajasParaConvertir } from '../utils/registrar'
import BondCashflowModal from '../components/BondCashflowModal'
import { buildPositionActions } from '../utils/positionActions'
import { useMoverDeBroker } from '../hooks/useMoverDeBroker'
import PlazosFijosGroup from '../components/PlazosFijosGroup'
import PosicionesArchivadas from '../components/PosicionesArchivadas'
import { lineaDelBono } from '../utils/lineaDelBono'
import { filaSinUnaPata } from '../utils/filaFusionada'
import { pctEnVista } from '../utils/pctDeLaFila'
import PfFormModal from '../components/PfFormModal'
import SplitRatioBanner from '../components/SplitRatioBanner'
import CuponesPorCobrar from '../components/CuponesPorCobrar'
import DividendosPorCobrar from '../components/DividendosPorCobrar'
import RecalculoDeCartera from '../components/RecalculoDeCartera'
import { useRecalculoDeCartera } from '../hooks/useRecalculoDeCartera'
import NumeroQueCambia from '../components/NumeroQueCambia'
import { useToast } from '../components/Toast'
import { api } from '../utils/api'
import { fmtUsd, ars, pctSigned, pctVar, colorClass, LOCALE, parseNum, parseNumOrNull, numACampo } from '../utils/format'
import { cuerpoDeVenta, cuerpoDeConversion } from '../utils/formulariosCartera'
import { priceSymbol, fciLabel, isArUsdBroker, costInPesos, costInUsd, cryptoCostInUsd, cryptoUsdLotValue, pesoLotUsd, usdLotValue, isFciSym, trustMktValue, buildPriceSymbols, costBasisRate, cashAssetLabel, setBrokersRegistry, avgCostUsdPerUnit, avgCostArsPerUnit, sellPriceSuggestion, sellCurrency } from '../utils/valuation'
import { linkDeAlerta } from '../components/alerts/alertaDePosicion'
import { isBondPosition } from '../utils/tickers'
import { EtiquetaMoneda } from '../components/EtiquetaFila'
import { isCrypto, cryptoBrokerFactor } from '../utils/crypto'
import { useCurrency, pickFinancialRate } from '../contexts/CurrencyContext'
import { track } from '../utils/track'
import { notifyWatchlistChanged } from '../utils/watchlistEvents'
import { refreshPlanFeatures } from '../hooks/usePlanFeatures'
import { useFxHistory } from '../hooks/useFxHistory'
import { useCerSeries } from '../hooks/useCerSeries'
import { getBondMeta } from '../utils/bondMeta'
import { hoyISO } from '../utils/fecha'
import PesoEnCartera from '../components/PesoEnCartera'
import RadiografiaTecnica, { useLecturasCartera, LecturasTecnicasProvider, useLecturaDeFila, TendenciaChip, FuerzaRsi } from '../components/RadiografiaTecnica'
import PreciosEnVivo from '../components/PreciosEnVivo'
import { preciosQueCambiaron, hayPrecios } from '../utils/preciosEnVivo'
import { PRECIOS_CARTERA_MS } from '../utils/relojVisible'
import { useRelojVisible } from '../hooks/useRelojVisible'
import { useUltimoPedido } from '../hooks/useUltimoPedido'
import { useEnVuelo } from '../hooks/useEnVuelo'
import { avisoBorrarBroker } from '../utils/avisoBorrarBroker'
import { confirmar } from '../utils/confirmar'
import { useFueraDeHorarioDeConEspera } from '../hooks/useFueraDeHorario'
import { usePrivacy, OCULTO } from '../contexts/PrivacyContext'
import { impactoFueraDeHorario, sumarTenencias, nombreCorto } from '../utils/fueraDeHorario'
import { ChipFueraDeHorario, SiAbrieraAsi, IconoSesion, tonoDeSesion } from '../components/FueraDeHorario'
import { guardar as guardarEnAlmacen, leer as leerDelAlmacen } from '../utils/almacen'
import { CATALOGO } from '../utils/catalogoDelAlmacen'

const SORT_OPTIONS = [
  { id: 'value',  label: 'Valor' },
  { id: 'pnl',    label: 'P&L %' },
  { id: 'alpha',  label: 'A-Z' },
]

const ALL_FILTER = '__all__'

// Paleta para distinguir brokers visualmente en la vista agrupada. Usamos
// los data accents del design system Rendi (no neón, no decorativo —
// función de identificación, no de jerarquía).
//
// La asignación es DETERMINÍSTICA por el nombre del broker (hash) — así
// "Schwab" siempre cae al mismo color entre re-renders y entre sesiones,
// y dos brokers con nombres distintos no compiten por el mismo color
// salvo colisión de hash.
const BROKER_PALETTE = [
  { dot: 'bg-data-violet', text: 'text-data-violet', bg: 'bg-data-violet/[0.10]', border: 'border-data-violet/30', ring: 'ring-data-violet/40' },
  { dot: 'bg-data-cyan',   text: 'text-data-cyan',   bg: 'bg-data-cyan/[0.10]',   border: 'border-data-cyan/30',   ring: 'ring-data-cyan/40' },
  { dot: 'bg-data-blue',   text: 'text-data-blue',   bg: 'bg-data-blue/[0.10]',   border: 'border-data-blue/30',   ring: 'ring-data-blue/40' },
  { dot: 'bg-data-amber',  text: 'text-data-amber',  bg: 'bg-data-amber/[0.10]',  border: 'border-data-amber/30',  ring: 'ring-data-amber/40' },
  { dot: 'bg-rendi-pos',   text: 'text-rendi-pos',   bg: 'bg-rendi-pos/[0.10]',   border: 'border-rendi-pos/30',   ring: 'ring-rendi-pos/40' },
]

function brokerColor(name) {
  if (!name) return BROKER_PALETTE[0]
  // djb2-ish hash — estable, sin Math.random, cero deps
  let h = 5381
  for (let i = 0; i < name.length; i++) h = ((h << 5) + h + name.charCodeAt(i)) | 0
  return BROKER_PALETTE[Math.abs(h) % BROKER_PALETTE.length]
}

// Flag "este browser ya sabe que las columnas de la cartera se deslizan".
// Mismo patrón que utils/positionsDiscovered (`rendi_positions_discovered`) y
// que `rendi_ai_discovered`: valor '1', lectura defensiva porque en navegación
// privada `localStorage` puede tirar al leerlo, no sólo al escribirlo.
//
// ⚠️ AuthContext borra TODOS los `rendi_*` al logout salvo su PRESERVE list
// (hoy: `rendi_theme` y `rendi_ai_discovered`). Esta clave NO está ahí a
// propósito: si vuelve el aviso después de un logout+login, el costo es una
// línea de texto que se apaga al primer deslizamiento. Se decidió no tocar la
// lista de una decisión de seguridad por algo tan barato.
const PISTA_SCROLL_KEY = 'rendi_cartera_scroll_descubierto'

function yaDescubrioElScrollLateral() {
  try {
    return leerDelAlmacen(CATALOGO.pistaDeslizar) === '1'
  } catch {
    return false
  }
}

// ¿Se muestra la tira de un renglón? Cuando el encabezado completo ya pasó por
// debajo de la barra de arriba (su borde de abajo quedó tapado por ella).
export function encabezadoCompactoVisible(bordeDeAbajoDelEncabezado, altoDeLaBarra) {
  return bordeDeAbajoDelEncabezado <= altoDeLaBarra
}

// La tira de un renglón que reemplaza al encabezado al bajar: el total, la
// moneda, y una lupa que sube y abre el buscador (que se fue con la página).
export function EncabezadoCompacto({ valor, currency, onMoneda, onBuscar }) {
  return (
    <div className="fixed top-[var(--alto-barra-celular,93px)] left-0 right-0 z-20 bg-bg-0/95 backdrop-blur-md border-b border-line/40 px-4 py-2 flex items-center gap-3">
      <div className="text-lg font-medium tabular text-ink-0 leading-none min-w-0 truncate">{valor}</div>
      <div className="ml-auto flex items-center gap-2 flex-shrink-0">
        <div className="inline-flex bg-bg-2 border border-line/60 rounded p-0.5" role="group" aria-label="Moneda">
          {['USD', 'ARS'].map(c => (
            <button key={c} type="button" onClick={() => onMoneda(c)} aria-pressed={currency === c}
              className={`px-2 py-0.5 text-xs font-medium rounded transition-colors ${currency === c ? 'bg-bg-3 text-ink-0' : 'text-ink-3 hover:text-ink-1'}`}>
              {c}
            </button>
          ))}
        </div>
        <button type="button" onClick={onBuscar} aria-label="Buscar en tu cartera"
          className="inline-flex items-center justify-center w-8 h-8 rounded bg-bg-2 border border-line/60 text-ink-2 hover:text-ink-0">
          <Search size={13} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  )
}

// Lo que esta pantalla entiende por la dirección (`/posiciones?action=…`) vive
// en utils/registrar.js: es la misma lista para el "+" de la barra de abajo, el
// botón «Registrar» del menú lateral y la Cartera de la compu.

export default function PositionsMobile() {
  const montoCard = useMontoCard()
  // Fase A (2026-05-31): currency global via context — sincroniza con Dashboard/HomeMobile.
  const { currency, toggle: toggleCurrency, setTcValuacion: publishTcValuacion, valuationDollar, costBasis } = useCurrency()
  const navigate = useNavigate()
  const location = useLocation()
  const toast = useToast()
  // Un pedido (?action=sell, deposit, …) que llega antes de que carguen las
  // posiciones → lo dejamos pendiente y lo disparamos cuando termina de cargar
  // (la venta, el efectivo y la conversión necesitan las listas).
  const pendingRef = useRef(null)
  const [positions, setPositions] = useState([])
  const [brokers, setBrokers] = useState([])
  const [prices, setPrices] = useState({})
  // Cierre del día hábil anterior por símbolo (mismo shape que /prices) para la
  // columna "Var. día". Endpoint aparte y best-effort: si falla, las celdas
  // muestran "—" sin romper el resto de la vista.
  const [prevClose, setPrevClose] = useState({})
  const [dolar, setDolar] = useState(null)
  const [loading, setLoading] = useState(true)
  // Loading separado para precios live — la página se muestra apenas
  // tenemos positions/brokers (con cost basis), pero los precios cargan en
  // background. Mientras no hay ninguno, el cartel de precios (PreciosEnVivo)
  // dice "Buscando precios…", así el user sabe que los % y valores se van a
  // actualizar en segundos.
  const [pricesLoading, setPricesLoading] = useState(false)
  // Cuándo llegaron los últimos precios y si movieron algo: el cartel
  // "Precios de hace 40 s · se actualizan solos" (PreciosEnVivo), el mismo
  // de la compu. Antes el celular no decía de cuándo eran los precios.
  const [preciosEn, setPreciosEn] = useState(null)
  const [preciosSeMueven, setPreciosSeMueven] = useState(false)
  const preciosAntesRef = useRef(null)
  const [sortBy, setSortBy] = useState('value')
  const [query, setQuery] = useState('')
  const [brokerFilter, setBrokerFilter] = useState(ALL_FILTER)
  // Vista agregada por ticker (paridad con desktop). Por defecto se ve UNA card
  // por ticker (posición agregada de todos los lotes). Se puede expandir a los
  // lotes individuales por ticker (tap en la card → expandedTickers) o global
  // con el toggle "Ver lotes" (showAllLots).
  // MISMA clave de localStorage que desktop, a propósito: si el usuario separó
  // Cocos en la compu, el teléfono tiene que mostrarla separada también. Que las
  // dos pantallas dijeran cosas distintas del mismo par es justo lo que este
  // trabajo vino a cerrar.
  const [cuentasSeparadas, setCuentasSeparadas] = useState(() => {
    try { return new Set(JSON.parse(leerDelAlmacen(CATALOGO.cuentasSeparadas) || '[]')) }
    catch { return new Set() }
  })
  function toggleCuentaSeparada(key) {
    setCuentasSeparadas(prev => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      try { guardarEnAlmacen(CATALOGO.cuentasSeparadas, JSON.stringify([...next])) } catch { /* no-op */ }
      return next
    })
  }
  // Selector de "¿qué vendo?" del botón + . Una entrada por (activo, pata).
  const [sellPicker, setSellPicker] = useState(null)
  const [sellQuery, setSellQuery] = useState('')
  const [expandedTickers, setExpandedTickers] = useState(() => new Set())
  const [showAllLots, setShowAllLots] = useState(false)
  function toggleTicker(key) {
    setExpandedTickers(prev => {
      const n = new Set(prev)
      n.has(key) ? n.delete(key) : n.add(key)
      return n
    })
  }
  // ¿Ya descubrió que las columnas se deslizan? Ver PistaDeScroll para el
  // porqué. Vive acá arriba y no en la tabla porque el aviso lo muestra UNA
  // sola (la primera) y lo apaga CUALQUIERA: si el estado viviera en cada
  // scroller, deslizar el de Balanz no apagaría el aviso del de Cocos.
  const [pistaScrollVisible, setPistaScrollVisible] = useState(() => !yaDescubrioElScrollLateral())
  // El ref corta las escrituras repetidas: `onScroll` dispara decenas de veces
  // por gesto y sin esto cada una pegaría en localStorage.
  const scrollYaDescubierto = useRef(false)
  const marcarScrollDescubierto = useCallback(() => {
    if (scrollYaDescubierto.current) return
    scrollYaDescubierto.current = true
    try { guardarEnAlmacen(CATALOGO.pistaDeslizar, '1') } catch { /* navegación privada */ }
    setPistaScrollVisible(false)
  }, [])
  // Sheet "Ver y ordenar": se lleva el sort, el filtro por broker y "Ver lotes".
  // El toggle "Detalle USD" ya no está: cantidad y precio promedio, que era lo
  // que revelaba, ahora son columnas fijas de la tabla. El equivalente en USD
  // del P&L lo da el toggle global USD|ARS del header. Antes eran cuatro
  // controles pegados al header y sumaban
  // 235px de cromo pegajoso antes de la primera posición. Mismo patrón que el
  // sheet de filtros de Movimientos.
  const [viewSheet, setViewSheet] = useState(false)
  // Bottom sheet con las 4 acciones rápidas: Registrar compra, Registrar
  // venta, Cash, Exportar CSV. Antes el botón "+ Nueva" solo abría el
  // add-flow; ahora pone parity con el desktop que tiene los 4 atajos.
  const [actionsSheet, setActionsSheet] = useState(false)
  // Modales de gestión de broker (mismo flow que el desktop BrokerManager)
  const [showAddBroker, setShowAddBroker] = useState(false)
  const [editingBroker, setEditingBroker] = useState(null)
  // «Mover a otro broker» (hooks/useMoverDeBroker): el MISMO flujo que la compu.
  // `openMove` es null mientras el servidor no lo habilite (el ítem no aparece);
  // «+ Crear un broker nuevo» abre el alta de esta pantalla.
  const mover = useMoverDeBroker({
    brokers, source: 'mobile', onHecho: loadAll,
    onCrearBroker: () => setShowAddBroker(true),
  })
  const openMove = mover.abrir
  const [newBroker, setNewBroker] = useState({ name: '', currency: 'USDT' })
  const [brokerUpgrade, setBrokerUpgrade] = useState(null)
  // Modales unificados del flow de gestión de posiciones.
  //
  //   addModal = null         → ningún modal abierto
  //              'add-flow'   → picker de tipo de activo + ticker search (Nueva pos)
  //              'add'        → form completo, modo nueva posición
  //              'edit'       → form completo, modo edición
  //              'sell'       → modal de venta con FIFO preview
  //              'cashflow'   → depositar / retirar (solo cash positions)
  const [addModal, setAddModal] = useState(null)
  // Lo que el buscador del alta abre ya escrito (ver compraDeFilaSinMoneda).
  const [flowQuery, setFlowQuery] = useState('')
  const [pfFormOpen, setPfFormOpen] = useState(false)
  const [pfReloadKey, setPfReloadKey] = useState(0)
  const [pfTotals, setPfTotals] = useState({})
  const [addForm, setAddForm] = useState(EMPTY_POS)
  // Venta FIFO: reusa el SellModal de desktop (form shape compartido).
  const [sellForm, setSellForm] = useState({
    broker: '', asset: '', currency: 'USDT', quantity: '', exit_price: '',
    tc_venta: '', date: '', commissions: '',
  })
  // Depósito / retiro de cash. direction: 'deposit' | 'withdraw'.
  // `date` NO es decorativa: es el mes en el que el backend bookea el aporte.
  // Faltaba, y sin ella todo depósito cargado desde el teléfono entraba como
  // aporte del mes de HOY aunque fuera de marzo — ver components/cash/CashFlowModal.
  const [cashFlowForm, setCashFlowForm] = useState({
    broker: '', currency: 'USDT', direction: 'deposit', amount: '', available: 0,
    date: today(),
  })
  // Paso previo al cashflow: en qué broker y qué movimiento. Antes el celular
  // se lo salteaba y clavaba brokers[0] + 'deposit'.
  const [cashMenuForm, setCashMenuForm] = useState({ broker: '', direction: 'deposit' })
  // Conversión de moneda dentro de la cuenta (Comprar USD / Vender USD a ARS).
  const [convertForm, setConvertForm] = useState(null)
  // Cupón / amortización de un bono.
  const [bondCashflow, setBondCashflow] = useState(null)
  // "Editar posición" sobre la fila AGREGADA: los cambios bajan a todos los
  // lotes del ticker (PATCH /positions/group), no a un id.
  const [groupTarget, setGroupTarget] = useState(null)
  const [groupCtx, setGroupCtx] = useState(null)

  useEffect(() => { loadAll() }, [])

  // Precios cada 90 s con la pantalla a la vista — el mismo ritmo que la
  // Cartera de la compu. Antes el celular pedía los precios UNA vez al abrir y
  // la cartera quedaba congelada hasta salir y volver; sin refresco tampoco
  // había destello posible en el valor de las filas.
  const ultimosCargados = useRef({ pos: [], bkrs: [] })
  const nuevoPedidoPrecios = useUltimoPedido()
  useRelojVisible(() => {
    const { pos, bkrs } = ultimosCargados.current
    if (!pos.length) return
    loadPrices(pos, bkrs)
    api.get('/dolar').then(setDolar).catch(() => {})
  }, PRECIOS_CARTERA_MS)

  // Handler reusable para abrir el flow de Nueva Posición. Usado por:
  //   1. El useEffect del query ?action=new (FAB del MobileTabBar)
  //   2. El botón "+ Nueva" del header de la página
  function openNewPositionFlow(source) {
    track('position_add_started', { source: source || 'unknown' })
    // Sin broker default: el paso 1 del flow lo elige (salvo que se preseleccione).
    setAddForm({
      ...EMPTY_POS,
      broker: '',
      entry_date: today(),
    })
    setAddModal('add-flow')
  }

  // Handler reusable de "Registrar venta". Usado por el FAB (?action=sell) y el
  // ActionsSheet. 0 tenencias → aviso; 1 → abre el SellModal directo; varias →
  // la lista de abajo, con un hint para que el user toque la que quiere vender.
  // Abre los lotes de una fila fusionada para que el usuario elija la pata.
  function onToggleTickerRef(p) {
    if (!p) return
    setExpandedTickers(prev => {
      const next = new Set(prev)
      next.add(tickerKey(p))
      return next
    })
  }

  function openSellFlow(source) {
    track('position_sell_started', { source: source || 'unknown' })
    // Una opción por (cuenta, activo, MONEDA) — opcionesDeVenta, la misma lista
    // que escritorio: "NFLX · Cocos · en pesos" / "en dólares", no una por
    // sub-broker. Es la unidad sobre la que corre el FIFO del servidor.
    const opciones = opcionesDeVenta(positions, brokers)
    if (opciones.length === 0) {
      toast.push('No tenés posiciones para vender. Agregá una primero.', { type: 'info' })
      return
    }
    if (opciones.length === 1) {
      abrirVenta(opciones[0], opciones[0].lots[0])
      return
    }
    setSellQuery('')
    setSellPicker(opciones.sort((a, b) => b.valueUsd - a.valueUsd))
  }

  // ─── Handlers de acciones por posición ──────────────────────────────────
  // Estos callbacks se pasan a PositionRow (memoizado) para que pueda
  // gatillar la acción correspondiente desde el swipe sheet.

  function openSell(p) {
    if (p.is_cash) return
    // Fila que junta compras en pesos y en dólares: se pregunta cuál se vende
    // (la misma lista del botón Vender). Si es una sola moneda —aunque viva en
    // Cocos y en Cocos · USD— va directo: el servidor busca en toda la cuenta.
    const opciones = opcionesDeVenta(p._lots || [p], brokers)
    if (opciones.length > 1) {
      setSellQuery('')
      setSellPicker(opciones)
      return
    }
    if (!opciones.length) return
    abrirVenta(opciones[0], filaSinUnaPata(p) ? opciones[0].lots[0] : p)
  }

  // `o`: la opción de venta (cuenta, activo, moneda). `p`: una fila o lote de
  // ella, sólo para sugerir el precio de hoy.
  function abrirVenta(o, p) {
    // La moneda de la venta la decide el LOTE antes que el broker (opcionesDeVenta
    // usa `sellCurrency`, la misma regla que el servidor y que escritorio).
    const sellCcy = o.moneda
    const isARS = sellCcy === 'ARS'
    // El precio sugerido lo calcula `sellPriceSuggestion`, que vive al lado de la
    // valuación: usa LA MISMA key que `buildPriceSymbols` pide y que la valuación
    // lee, y devuelve el número en la moneda del broker. Antes esta pantalla leía
    // `prices[p.asset]` con key propia y para una cripto en un broker EN PESOS eso
    // no llegaba nunca → el modal caía al PRECIO DE COMPRA y una venta confirmada
    // sin editar registraba P&L 0. El docstring de la función explica por qué la
    // conversión de moneda tiene que ir adentro y no acá.
    const price = sellPriceSuggestion(p, prices, {
      enPesos: isARS,
      cedearRate: tcCedear,
      tcCripto,
      isExchange: exchangeBrokerSet.has(p.broker),
    })
    // El guard anti-distorsión vive adentro del helper: si el precio de mercado es
    // absurdo devuelve undefined y acá caemos al costo.
    const suggested = price ?? p.buy_price ?? ''
    setSellForm({
      // La pata de esa moneda: ahí entra lo cobrado.
      broker: o.broker,
      asset: o.asset,
      currency: sellCcy,
      quantity: '',
      // Con coma (numACampo): un "12.345" crudo se leía doce mil al corregirlo.
      exit_price: suggested ? numACampo(+(+suggested).toFixed(4)) : '',
      tc_venta: isARS ? numACampo(+(pickFinancialRate(dolar, valuationDollar) || 1415).toFixed(2)) : '',
      date: today(),
      commissions: '',
    })
    setAddModal('sell')
  }

  async function confirmSell() {
    // Se lee con la misma función que dibuja el SellModal (utils/formulariosCartera).
    // Mobile antes no mandaba la moneda y el backend caía a la del broker: un lote
    // en pesos alojado en una cuenta en dólares consumía los de la otra moneda.
    // Ahora el cuerpo es uno solo para los dos aparatos.
    const { body, error } = cuerpoDeVenta(sellForm)
    if (error) return alert(error)
    try {
      await api.post('/positions/sell', body)
      track('position_sold', { asset: sellForm.asset, broker: sellForm.broker })
      setAddModal(null)
      await loadAll()
    } catch (ex) {
      alert('No se pudo registrar la venta: ' + (ex?.message || 'Error'))
    }
  }

  function openCashFlow(p, direction) {
    // El saldo es `invested` de la caja (formularioDeCaja lo lee de la fila de
    // efectivo de ESA pata), que es la columna que el backend descuenta y sobre
    // la que valida el sobregiro. Mismo armado que escritorio.
    setCashFlowForm(formularioDeCaja({
      brokers, positions, brokerName: p.broker,
      moneda: cuentaDe(p.broker, brokers) !== p.broker ? 'USD' : 'ARS',
      direction, date: today(),
    }))
    setAddModal('cashflow')
  }

  // Paso previo: elegir broker y dirección. Es el mismo modal que el botón
  // "Cash" del header en escritorio. Antes el sheet de acciones del celular
  // llamaba directo a openCashFlow con `brokers[0]` y 'deposit' clavados: el
  // que tenía tres cuentas no tenía forma de registrar un retiro en la tercera.
  function openCashMenu(direction = 'deposit') {
    if (!brokers.length) {
      toast.push('Primero agregá un broker.', { type: 'info' })
      return
    }
    setCashMenuForm({ broker: brokersParaElegir(brokers)[0]?.name || brokers[0].name, direction, moneda: 'ARS' })
    setAddModal('cash-menu')
  }

  function continueCashMenu() {
    const brokerName = cashMenuForm.broker
    if (!brokers.some(b => b.name === brokerName)) return
    // El saldo disponible (tope del retiro) sale de la caja real de la cuenta en
    // la moneda elegida; si todavía no existe, arranca en 0 y sólo se puede
    // depositar.
    setCashFlowForm(formularioDeCaja({
      brokers, positions, brokerName, moneda: cashMenuForm.moneda,
      direction: cashMenuForm.direction, date: today(),
    }))
    setAddModal('cashflow')
  }

  async function confirmCashFlow() {
    const amount = parseNum(cashFlowForm.amount)
    if (!amount || amount <= 0) return toast.push('Ingresá un monto válido.', { type: 'warn' })
    if (cashFlowForm.direction === 'withdraw' && amount > cashFlowForm.available + 0.001) {
      return toast.push(`Saldo insuficiente. Disponible: ${cashFlowForm.available.toFixed(2).replace('.', ',')} ${cashFlowForm.currency}.`, { type: 'warn' })
    }
    try {
      await api.post('/cash/flow', {
        broker_name: cashFlowForm.broker,
        direction: cashFlowForm.direction,
        amount,
        // La FECHA decide el mes en que se asienta el aporte/retiro en
        // monthly_entries. Sin mandarla, el backend cae a hoy: un depósito de
        // marzo cargado desde el celular entraba como aporte de este mes y
        // corría el capital aportado, que es el denominador del rendimiento.
        // Escritorio la manda desde siempre.
        date: cashFlowForm.date,
        // Dólares "en Cocos" → la caja de 'Cocos · USD' (la crea si no existe).
        currency: cashFlowForm.moneda || null,
        // `tc_blue` es el fallback para dolarizar un flujo en pesos cuando no
        // hay cotización guardada de esa fecha. El backend resuelve primero por
        // la fecha (`_manual_flow_rate`).
        tc_blue: tcValuacion,
      })
      track('cash_flow_recorded', {
        broker: cashFlowForm.broker,
        direction: cashFlowForm.direction,
      })
      setAddModal(null)
      await loadAll()
    } catch (ex) {
      toast.push(`No se pudo registrar el ${cashFlowForm.direction === 'deposit' ? 'depósito' : 'retiro'}: ${ex?.message || 'Error'}`, { type: 'error' })
    }
  }

  // «Movimiento» del botón Registrar: con una sola caja convertible va directo
  // al formulario; con varias (o ninguna) pregunta. Igual que en la compu.
  function openConvertMenu() {
    const cajas = cajasParaConvertir(positions, brokers)
    if (cajas.length === 1) {
      openConvert(cajas[0].p, cajas[0].direction)
      return
    }
    setAddModal('convert-menu')
  }

  // Lo que pide la dirección, una vez que hay listas con qué atenderlo.
  function atenderPedido(accion) {
    if (accion === 'vender') openSellFlow('mobile_fab')
    else if (accion === 'depositar') openCashMenu('deposit')
    else if (accion === 'retirar') openCashMenu('withdraw')
    else if (accion === 'convertir') openConvertMenu()
  }

  // ─── Conversión de moneda dentro de la cuenta ───────────────────────────
  // "Comprar USD" (desde el efectivo en pesos) y "Vender USD a ARS" (desde el
  // efectivo en dólares de un sub-broker). Sólo existían en escritorio.
  function openConvert(p, direction) {
    setConvertForm({
      direction,
      from_broker: p.broker,
      available: p.invested || 0,
      tc_compra_avg: direction === 'usd_to_ars' ? (p.tc_compra || null) : null,
      kind: 'MEP',
      ars_amount: '',
      usd_amount: '',
      tc: tcValuacion ? numACampo(tcValuacion) : '',
      date: today(),
    })
    setAddModal('convert')
  }

  async function confirmConvert() {
    // Se lee con la misma función que dibuja el ConvertModal (utils/formulariosCartera).
    const { body, error } = cuerpoDeConversion(convertForm)
    if (error) return toast.push(error, { type: 'warn' })
    const debit = convertForm.direction === 'ars_to_usd' ? body.ars_amount : body.usd_amount
    if (debit > convertForm.available + 0.001) {
      const curr = convertForm.direction === 'ars_to_usd' ? 'ARS' : 'USD'
      return toast.push(`Saldo insuficiente. Disponible: ${convertForm.available.toFixed(2).replace('.', ',')} ${curr}.`, { type: 'warn' })
    }
    try {
      await api.post('/conversions', body)
      setAddModal(null)
      setConvertForm(null)
      await loadAll()
    } catch (ex) {
      toast.push('Ocurrió un error: ' + (ex?.message || 'Error'), { type: 'error' })
    }
  }

  // ─── Cupón / amortización de un bono ────────────────────────────────────
  function openBondCashflow(p, flowType, prefill = null) {
    const broker = brokers.find(b => b.name === p.broker)
    setBondCashflow({
      flowType,
      broker: p.broker,
      brokerCurrency: broker?.currency || 'USDT',
      asset: p.asset,
      position: p,
      prefill,
    })
  }

  async function onBondCashflowSuccess(cobro) {
    setBondCashflow(null)
    // Igual que Cartera de escritorio: el total se ve recalcular con el cupón
    // adentro. Antes acá se ignoraba lo que avisa el modal (auditoría 2026-10-09).
    if (cobro) await recalculo.anotar(cobro, loadAll)
    else await loadAll()
  }

  // ─── "Agregar compra" sobre una posición existente ──────────────────────
  // Saltea el flow (broker → tipo → ticker) y abre el form DIRECTO con el mismo
  // ticker/broker/tipo precargados — espejo de openSell(). Para efectivo cae al
  // flow normal: no tiene sentido "comprar más" de una posición de caja.
  function openBuyForPosition(p) {
    if (!p || p.is_cash) return openNewPositionFlow('mobile_row_menu')
    // El mismo armado que escritorio: con la fila que junta pesos y dólares se
    // abre el buscador con el ticker escrito, para elegir cuál se compró.
    setAddForm(formDeCompraDeFila(p, brokers))
    if (compraDeFilaSinMoneda(p, brokers)) {
      setFlowQuery(p.asset)
      setAddModal('add-flow')
      return
    }
    setAddModal('add')
  }

  // ─── "Crear alerta" ─────────────────────────────────────────────────────
  // El ticker en su riel y, si es un CEDEAR comprado en dólares, en dólares:
  // ver components/alerts/alertaDePosicion (el mismo que la compu).
  function openAlertForPosition(p) {
    if (!p || p.is_cash) return
    navigate(linkDeAlerta(p))
  }


  // ─── "Editar posición" de una fila AGREGADA ─────────────────────────────
  // El agregado es sintético: su `id` es la string 'agg:<broker>:<ticker>', así
  // que mandarlo por `PUT /positions/{id}` da 422 y el formulario muere en
  // "no pudimos guardar". La edición de un ticker con varios lotes va por
  // `PATCH /positions/group`, que aplica el cambio a TODOS los lotes y devuelve
  // un token para deshacer. Es exactamente lo que hace la pantalla grande.
  //
  // La fila que junta dos patas no llega acá: el menú manda antes al selector
  // de pata (ver PositionRow).
  async function openEditGroup(p) {
    if (filaSinUnaPata(p)) return
    setGroupTarget(p)
    setGroupCtx(null)
    setAddModal('edit-group')
    try {
      const q = new URLSearchParams({ broker: p.broker, asset: p.asset })
      if (p.currency) q.set('currency', p.currency)
      setGroupCtx(await api.get(`/positions/group/context?${q.toString()}`))
    } catch { /* el aviso es un extra: si falla, el modal igual funciona */ }
  }

  async function saveGroup(changes) {
    const p = groupTarget
    try {
      const res = await api.patch('/positions/group', {
        broker: p.broker, asset: p.asset, currency: p.currency || undefined, ...changes,
      })
      setAddModal(null)
      setGroupTarget(null)
      await loadAll()
      toast.push(`Listo: ${res.lots} ${res.lots === 1 ? 'lote actualizado' : 'lotes actualizados'}.`, {
        type: 'success', duration: 12000, actionLabel: 'Deshacer',
        onAction: async () => {
          try {
            await api.post(`/positions/group/undo/${res.undo_token}`)
            loadAll()
            toast.push('Listo, lo dejamos como estaba.', { type: 'success' })
          } catch (ex) {
            toast.push(ex?.message || 'No se pudo deshacer.', { type: 'error', duration: 8000 })
          }
        },
      })
    } catch (ex) {
      toast.push(ex?.message || 'No se pudo editar la posición.', { type: 'error', duration: 8000 })
    }
  }

  function openEditPosition(p) {
    // Fila que fusiona las dos patas de la cuenta: no hay UN broker al que
    // mandar la escritura, y elegir el primer lote la metería en el ledger FIFO
    // equivocado. Se abren los lotes — cada uno es su posición real, con su
    // broker y su precio de compra.
    if (filaSinUnaPata(p)) {
      onToggleTickerRef(p)
      toast.push('Esta fila junta tus compras en pesos y en dólares. Elegí de cuál abajo.', { type: 'info' })
      return
    }
    setAddForm({
      ...p,
      is_cash: !!p.is_cash,
      // Con coma (numACampo): un "12.345" crudo se leía doce mil al corregirlo.
      buy_price: numACampo(p.buy_price),
      quantity: numACampo(p.quantity),
      invested: numACampo(p.invested),
      tc_compra: numACampo(p.tc_compra),
      commissions: numACampo(p.commissions),
      notes: p.notes ?? '',
      entry_date: p.entry_date ?? '',
    })
    setAddModal('edit')
  }

  // Igual que `_numLoose` de desktop: acepta la COMA decimal, que en es-AR es lo
  // que la gente escribe. Sin eso, "312,68" se convertía en NaN y el precio
  // manual se descartaba en silencio.
  // Mismo criterio que `_numLoose` de desktop: el parseo lo hace parseNum
  // (utils/format), el único de la app. Se conserva el `> 0` porque un TC en
  // cero es inválido y tiene que viajar como null.
  function _numLooseMobile(v) {
    const n = parseNum(v)
    return Number.isFinite(n) && n > 0 ? n : null
  }

  async function saveEditPosition() {
    const body = {
      ...addForm,
      buy_price:   parseNumOrNull(addForm.buy_price),
      quantity:    parseNumOrNull(addForm.quantity),
      invested:    parseNumOrNull(addForm.invested),
      tc_compra:   parseNumOrNull(addForm.tc_compra),
      commissions: parseNum(addForm.commissions) || 0,
      // Faltaba, y el comentario de arriba ya prometía "misma normalización que
      // desktop": el campo "Precio actual" arranca en '' y se mandaba tal cual,
      // así que el backend rechazaba el alta entera con
      // `float_parsing: unable to parse string as a number`. Desktop lo pasa por
      // `_numLoose` (Positions.jsx). null = "cotizalo vos", que es el default
      // que el placeholder promete.
      price_override: _numLooseMobile(addForm.price_override),
      entry_date:  addForm.entry_date  || null,
    }
    try {
      await api.put(`/positions/${addForm.id}`, body)
      setAddModal(null)
      setAddForm(EMPTY_POS)
      await loadAll()
    } catch (ex) {
      alert('No pudimos guardar los cambios. ' + (ex?.message || 'Probá de nuevo.'))
    }
  }

  // Freno: el mismo que escritorio (Positions.jsx `del`). Mientras el borrado
  // viaja, volver a abrir el menú y borrar otra vez no manda un segundo DELETE.
  const borrando = useEnVuelo()
  const deletePosition = (p) => borrando.correr(() => borrarPosicion(p), p.id)
  async function borrarPosicion(p) {
    // Fila que fusiona las dos patas de la cuenta: no hay UN broker al que
    // mandar la escritura, y elegir el primer lote la metería en el ledger FIFO
    // equivocado. Se abren los lotes — cada uno es su posición real, con su
    // broker y su precio de compra.
    if (filaSinUnaPata(p)) {
      onToggleTickerRef(p)
      toast.push('Esta fila junta tus compras en pesos y en dólares. Elegí de cuál abajo.', { type: 'info' })
      return
    }

    if (!await confirmar(`¿Eliminar la posición ${p.asset} en ${p.broker}? La acción no se puede deshacer.`)) return
    try {
      await api.delete(`/positions/${p.id}`)
      track('position_deleted', { asset: p.asset, broker: p.broker })
      await loadAll()
    } catch (ex) {
      alert('No se pudo eliminar la posición: ' + (ex?.message || 'Error'))
    }
  }

  // ?action=… (el "+" de abajo o el botón Registrar) → abrir el flow
  // automáticamente. Limpiamos el query param para que un reload posterior no
  // re-abra el modal.
  useEffect(() => {
    const action = accionDelPedido(location.search)
    if (!action) return
    navigate('/posiciones', { replace: true })
    if (action === 'comprar') {
      openNewPositionFlow('mobile_fab')
      return
    }
    // El resto necesita las listas de posiciones y brokers (carga async): si ya
    // cargaron lo disparamos directo; si no, queda pendiente y lo dispara el
    // effect de abajo.
    if (!loading) atenderPedido(action)
    else pendingRef.current = action
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, brokers.length])

  // Dispara el pedido pendiente cuando terminan de cargar las posiciones.
  useEffect(() => {
    if (!loading && pendingRef.current) {
      const action = pendingRef.current
      pendingRef.current = null
      atenderPedido(action)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading])

  async function loadAll() {
    try {
      // 1. Fetchear positions / brokers / dolar en paralelo. Esto es rápido
      //    (queries locales en SQLite + 1 API call al blue). Tras esto ya
      //    podemos mostrar la cartera al user con cost basis values —
      //    NO esperamos los precios live de yfinance.
      const [pos, bkrs, dol] = await Promise.all([
        api.get('/positions').catch(() => []),
        api.get('/brokers').catch(() => []),
        api.get('/dolar').catch(() => null),
      ])
      setPositions(pos || [])
      setBrokers(bkrs || [])
      ultimosCargados.current = { pos: pos || [], bkrs: bkrs || [] }
      // El registry de brokers ES un input de la valuación: sin él,
      // isArUsdBroker cae a un fallback por NOMBRE (/·\s*USD$/) y un
      // sub-broker AR renombrado se precia por su ADR US en vez del .BA local
      // (~10× en GGAL/BMA), o queda congelado al costo si no tiene ADR. Acá no
      // se llamaba nunca: sus dos únicos llamadores eran Positions.jsx (código
      // muerto en mobile, corta antes en el fork) y useMonthlyData (sólo se
      // alcanza entrando al Dashboard). O sea que el número de esta pantalla
      // dependía de si el usuario había pasado antes por otra.
      setBrokersRegistry(bkrs || [])
      setDolar(dol)
      setLoading(false)  // ← Mostrar la página AHORA con cost basis

      // 2. Fetchear precios en background. yfinance puede tardar 5-10s para
      //    muchos símbolos — no queremos bloquear la primera pintada. Cuando
      //    los precios lleguen, el state actualiza y las filas re-renderean
      //    con valores live (memo permite que solo se re-pinten las filas
      //    cuyos precios cambian).
      setPricesLoading(true)
      loadPrices(pos || [], bkrs || []).finally(() => setPricesLoading(false))
    } catch (ex) {
      // Si falla la carga base (positions/brokers), igual sacamos el loading
      // para no quedarnos en skeleton infinito.
      setLoading(false)
    }
  }

  async function loadPrices(pos, bkrs) {
    // Símbolos por el helper canónico (espejo de computeBrokerValue). ANTES esta
    // versión no pedía el .BA de los lotes costInPesos (ARS en broker USD, ej.
    // IOL sin sibling) → pesoLotUsd no encontraba la key y la fila caía a costo
    // (P&L 0, Var. día "—") SOLO en mobile — desktop sí lo pedía. También fixea
    // la cripto en '· USD' (se pedía BTC.BA; la valuación lee spot). El mismo
    // set alimenta /prices/prev-close → la Var. día del .BA compara .BA vs .BA.
    const all = buildPriceSymbols(pos, bkrs).join(',')
    if (!all) return
    // Con el refresco periódico puede haber dos cargas en vuelo (el reloj y una
    // recarga tras editar): la respuesta vieja, con los símbolos de antes, no
    // pisa a la nueva.
    const vigente = nuevoPedidoPrecios()
    try {
      const r = await api.get(`/prices?symbols=${all}`)
      if (vigente()) {
        setPreciosSeMueven(preciosQueCambiaron(preciosAntesRef.current, r) > 0)
        preciosAntesRef.current = r
        setPrices(r)
        if (hayPrecios(r)) setPreciosEn(new Date())
      }
    } catch { /* silent */ }
    // Prev-close para "Var. día" — best-effort, no bloquea ni rompe si falla.
    try { const r = await api.get(`/prices/prev-close?symbols=${all}`); if (vigente()) setPrevClose(r) } catch { /* silent */ }
  }

  async function addBroker(e) {
    e.preventDefault()
    if (!newBroker.name.trim()) return
    try {
      await api.post('/brokers', { name: newBroker.name.trim(), currency: newBroker.currency })
      setNewBroker({ name: '', currency: 'USDT' })
      setShowAddBroker(false)
      await loadAll()
      refreshPlanFeatures()
    } catch (ex) {
      if (ex?.status === 403 && ex?.payload?.detail?.upgrade) {
        const detail = ex.payload.detail
        track('feature_blocked_clicked', { feature: 'brokers.create', source: 'positions_mobile' })
        setBrokerUpgrade({
          message: detail.error || 'Llegaste al máximo de brokers de tu plan.',
          benefits: detail.upgrade?.benefits,
        })
        return
      }
      alert('No pudimos agregar el broker. Probá de nuevo.')
    }
  }

  async function saveEditBroker(e) {
    e.preventDefault()
    if (!editingBroker.name.trim()) return
    await api.put(`/brokers/${editingBroker.id}`, { name: editingBroker.name.trim(), currency: editingBroker.currency })
    setEditingBroker(null)
    await loadAll()
  }

  async function deleteBrokerAction(b) {
    // Fase 5: doble confirmación cuando el broker tiene data. Mismo flow que
    // BrokerManager.jsx (el mobile tiene su propio path; el TEXTO del aviso ya
    // es uno solo: utils/avisoBorrarBroker).
    try {
      await api.delete(`/brokers/${b.id}`)
    } catch (ex) {
      const detail = ex?.payload?.detail
      if (ex?.status !== 409 || !detail?.counts) {
        alert(`No se pudo eliminar: ${ex?.message || 'error desconocido'}`)
        return
      }
      const msg = avisoBorrarBroker(b.name, detail)
      if (!await confirmar(msg)) return
      try {
        await api.delete(`/brokers/${b.id}?force=true`)
      } catch (ex2) {
        alert(`Error al borrar: ${ex2?.message || 'desconocido'}`)
        return
      }
    }
    if (brokerFilter === b.name || brokerFilter === String(b.id)) setBrokerFilter(ALL_FILTER)
    await loadAll()
    refreshPlanFeatures()
  }

  const tcValuacion = pickFinancialRate(dolar, valuationDollar) || 1415
  const tcCedear = pickFinancialRate(dolar, valuationDollar) || tcValuacion  // dólar financiero p/ CEDEARs
  const tcCripto = dolar?.cripto?.venta  // dólar cripto (~spot+5%) p/ cripto en broker AR
  // Cotizaciones históricas para el SellModal. Mismo hook que desktop
  // (Positions.jsx:245): sin esto, `tcForDate` degrada en silencio al dólar de HOY
  // y una venta con fecha pasada se registra al TC equivocado.
  const fxHist = useFxHistory(tcValuacion)
  // Serie CER para el ajuste de capital al registrar un cupón/amortización.
  // Misma condición que escritorio: se pide sólo si hay un bono CER en cartera.
  const _tieneCer = (positions || []).some(
    p => !p.is_cash && getBondMeta(p.asset)?.type === 'cer')
  const { series: cerSeries, stale: cerStale } = useCerSeries(_tieneCer)
  // Resolutor de broker POR NOMBRE para las filas (ver PositionRow).
  const brokerDe = useCallback(name => brokers.find(b => b.name === name), [brokers])

  // Fase B: publish tcValuacion al CurrencyContext (mismo pattern que Dashboard/HomeMobile)
  useEffect(() => {
    if (tcValuacion > 0) publishTcValuacion(tcValuacion)
  }, [tcValuacion, publishTcValuacion])

  const arsBrokerSet = useMemo(
    () => new Set(brokers.filter(b => b.currency === 'ARS').map(b => b.name)),
    [brokers]
  )

  // Brokers que son EXCHANGE (Binance, Ripio…): la cripto adentro queda a spot.
  // En un broker NO-exchange (Cocos, Balanz…) la cripto se valúa al dólar cripto
  // (~spot+5%) para igualar al broker AR. cryptoBrokerFactor encapsula la regla.
  const exchangeBrokerSet = useMemo(
    () => new Set((brokers || []).filter(b => b.is_exchange).map(b => b.name)),
    [brokers]
  )
  // "Precio prom." de la cripto comprada en dólares en una cuenta en pesos: lleva
  // el mismo factor cripto/MEP que su "Invertido" (ver avgCostUsdPerUnit).
  const criptoProm = { tcCripto, cedearRate: tcCedear, esExchange: (l) => exchangeBrokerSet.has(l.broker) }

  // Enriquecemos cada posición con su valor USD y P&L %.
  // Para cash: NO computamos P/L (cash es cash, no tiene "variación").
  const enriched = useMemo(() => {
    return positions.map(p => {
      const isAR = arsBrokerSet.has(p.broker)
      const qty = p.quantity || 0
      const cashInvested = p.invested || 0
      // Costo económico = lo pagado + comisiones de compra. Es la definición de la
      // casa (computeBrokerValue, las filas del desktop, usdLotValue, pesoLotUsd y
      // el backend en persister.py:747); este archivo era el último que no la
      // seguía, y por eso la MISMA posición mostraba distinto P&L% en el celular
      // que en la computadora. El CASH no lleva comisión: usa `cashInvested`.
      const invested = cashInvested + (p.commissions || 0)
      // Costo en USD por moneda del LOTE, no de la cuenta: lote de COSTO EN DÓLARES
      // (currency='USD') EN BROKER ARS → tal cual, sin ÷blue (bono/ON/FCI-USD, CEDEAR-
      // MEP de Balanz); ARS broker → blue; lote en PESOS (currency='ARS') alojado en
      // cuenta USD → MEP (tcCedear); USD-nativo (incluida la acción US en broker USD)
      // → tal cual (última rama). Es también el fallback de valor cuando no hay precio.
      // Costo a HOY (mode-independent): base del guard anti-distorsión, del fallback
      // de valor sin precio, y de las magnitudes en PESOS de un broker ARS (el P&L y
      // el % en pesos NO dependen del "dólar de compra"). El costo DISPLAY en USD del
      // modo 'purchase' se calcula aparte abajo (investedUsdDisplay), solo para las
      // figuras en dólares. Así el modo nunca toca el valor ni las cifras en pesos.
      // Cripto comprada en DÓLARES en una cuenta en pesos: costInUsd la excluye, así
      // que sin esto caía en la rama isAR — costo USD ÷ dólar y precio en pesos
      // contra costo en dólares → la fila valía ~costo÷MEP. Valor, costo y precio
      // salen del MISMO helper que usa el motor (valuePositionLot rama 3b).
      const cripto = !p.is_cash && isAR && cryptoCostInUsd(p)
        ? cryptoUsdLotValue(p, prices, { cedearRate: tcCedear, tcCripto, isExchange: exchangeBrokerSet.has(p.broker) })
        : null
      let investedUsd = cripto ? cripto.investedUsd
        : isAR && costInUsd(p) ? invested
        : isAR ? invested / tcValuacion
        : costInPesos(p) ? invested / tcCedear
        : invested
      let valueUsd = 0
      let priceLocal = null
      // ¿confiamos en el precio de mercado? false cuando el guard anti-distorsión
      // (trustMktValue) lo rechaza (bono per-100 leído per-1 → ×100) o no hay precio.
      // Gatea la Var.día de abajo: si el valor cayó a costo, no emitimos variación.
      let priceTrusted = false
      if (p.is_cash) {
        valueUsd = isAR ? cashInvested / tcValuacion : cashInvested
        return {
          ...p, valueUsd, priceLocal: null, pnlUsd: null, pnlPct: null,
          // El efectivo TIENE costo, y es su propio valor. La casa lo dice
          // explícito en valuation.js (`investedUsd: cashUsd` con el comentario
          // "cash en pesos: invested USD = value USD (no FX gain)"), pero esta
          // rama no devolvía el campo: quedaba `undefined`. Mientras nadie lo
          // sumaba no se notaba; al agregar el pie TOTAL por broker, el efectivo
          // aportaba su valor y CERO costo, y el P&L del broker salía inflado
          // exactamente en el saldo en efectivo — medido: +$1.250 en Schwab,
          // que es su caja al dólar.
          investedUsd: valueUsd, investedUsdToday: valueUsd,
          pnlLocal: null, dayVarLocal: null, dayVarUsd: null, dayVarPct: null, isAR,
        }
      } else if (isAR && costInUsd(p)) {
        // Espejo de costInPesos: lote de COSTO EN DÓLARES (bono/ON/FCI-USD, o CEDEAR
        // comprado en dólar-MEP → currency='USD') que vive en un broker ARS (Balanz
        // importa cada pata en su moneda). El costo YA está en USD (investedUsd de
        // arriba, sin ÷blue); el VALOR va por el tipo de instrumento (usdLotValue:
        // CEDEAR/acción-AR por .BA÷MEP, resto por precio USD nativo). Sin esto, la
        // rama isAR de abajo dividía el costo USD por el blue → la fila colapsaba.
        // Gateado a broker ARS: una acción US genuina en broker USD NO entra acá
        // (usdLotValue le armaría 'AAPL.BA', inexistente) → cae al else que usa prices[US].
        const u = usdLotValue(p, prices, tcCedear)
        priceLocal = u.priceUsd
        // usdLotValue ya clampea: si no confía en el precio, valueUsd cae a su
        // investedUsd (con commissions). priceTrusted = hubo precio Y no fue clampeado.
        priceTrusted = u.priceUsd != null && u.valueUsd !== u.investedUsd
        // Value del helper; costo = investedUsd local (que ahora YA incluye las
        // comisiones, igual que usdLotValue) → sin precio confiable, P&L exacto 0.
        valueUsd = priceTrusted ? u.valueUsd : investedUsd
      } else if (cripto) {
        // Precio en USD (spot × factor), como la rama de arriba. El factor ya viene
        // aplicado a valor y costo: el `f` de abajo vale 1 en broker ARS.
        priceLocal = cripto.priceUsd
        priceTrusted = cripto.priceTrusted === true
        valueUsd = cripto.valueUsd
      } else if (isAR) {
        priceLocal = p.price_override ?? prices[priceSymbol(p.asset, true)]
        // Guard anti-distorsión: un precio absurdo (p.ej. bono per-100 leído per-1
        // → ×100) cae a costo. mkt y cost comparados en las MISMAS unidades (USD).
        if (priceLocal) {
          const mkt = (priceLocal * qty) / tcValuacion
          priceTrusted = trustMktValue(mkt, investedUsd, p.asset_type, p.price_override != null)
          valueUsd = priceTrusted ? mkt : investedUsd
        }
        else valueUsd = investedUsd
      } else if ((p.asset_type === 'CEDEAR' || isArUsdBroker(p.broker)) && !isCrypto(p.asset) && !isFciSym(p.asset) && p.price_override == null) {
        // Instrumento BYMA en broker USD (CEDEAR o acción AR como PAMP/YPFD en un
        // sub-broker "· USD"): precio LOCAL .BA (ARS) → USD via MEP, no el ticker
        // US. priceLocal queda en USD. El FCI-USD NO entra (su precio es el NAV en
        // USD → va al else, sin ÷MEP; si no, un FCI ruteado a "· USD" colapsaría).
        const priceArs = prices[priceSymbol(p.asset, true, p.asset_type)]
        priceLocal = priceArs != null ? priceArs / tcCedear : null
        if (priceLocal != null) {
          const mkt = priceLocal * qty
          priceTrusted = trustMktValue(mkt, investedUsd, p.asset_type, p.price_override != null)
          valueUsd = priceTrusted ? mkt : investedUsd
        }
        else valueUsd = investedUsd
      } else if (costInPesos(p)) {
        // Lote en PESOS (currency='ARS') NO-CEDEAR en cuenta USD (acción AR/bono
        // comprado en pesos): el VALOR va por su precio LOCAL .BA ÷ tcCedear, NO
        // por el ticker US. El costo (investedUsd) ya quedó en MEP arriba. f=1.
        const u = pesoLotUsd(p, prices, tcCedear)
        priceLocal = u.priceUsd
        // Sin precio → fallback al investedUsd local (con comisiones, igual que
        // pesoLotUsd) para que el P&L quede exactamente 0.
        // Guard: pesoLotUsd no clampea; envolvemos su salida acá (mkt vs invested USD).
        priceTrusted = u.priceUsd != null
          && trustMktValue(u.valueUsd, investedUsd, p.asset_type, p.price_override != null)
        valueUsd = priceTrusted ? u.valueUsd : investedUsd
      } else {
        // Key normalizada primero (BRK.B → 'BRK-B', la que el fetch pide), fallback
        // a la cruda. CEDEAR solo llega acá con override (la rama .BA lo captura).
        priceLocal = p.price_override ?? prices[priceSymbol(p.asset, false, p.asset_type)] ?? prices[p.asset]
        if (priceLocal) {
          const mkt = priceLocal * qty
          priceTrusted = trustMktValue(mkt, investedUsd, p.asset_type, p.price_override != null)
          valueUsd = priceTrusted ? mkt : investedUsd
        }
        else valueUsd = investedUsd
      }
      // Cripto en un broker NO-exchange (Cocos/Balanz…) se valúa al dólar cripto
      // (~spot+5%), no al spot, para igualar al broker AR. El factor escala valor
      // Y costo por igual ⇒ el P&L% queda intacto. Para todo lo demás (no-cripto,
      // exchanges, override, sin tasa) f=1 y nada cambia.
      // OJO — broker AR (isAR): la rama .BA de arriba YA trae el premium (el precio
      // '<c>.BA' viene en spot×cripto y se divide por el MEP ⇒ spot×cripto/MEP).
      // Aplicar el factor de nuevo acá lo DUPLICARÍA (spot×cripto²/MEP²). El factor
      // SOLO corre en las ramas que valúan al spot-USD por símbolo bare: cripto en
      // exchange (f=1) o en sub-broker '· USD' (f=cripto/MEP). Espejo EXACTO de
      // computeBrokerValue / PositionDetailMobile, que nunca aplican factor en ARS.
      const isExch = exchangeBrokerSet.has(p.broker)
      const f = isAR ? 1 : cryptoBrokerFactor(p.asset, isExch, p.price_override != null, tcCripto, tcCedear, 'USD')
      if (f !== 1) { valueUsd *= f; investedUsd *= f }
      // Costo DISPLAY en USD del modo elegido: en 'purchase' los lotes en pesos van al
      // tc_compra del lote (los USD que realmente puso). Solo para lotes CON precio
      // confiable: sin cotización el P&L es 0 en cualquier vista → no inventamos
      // "pérdida por devaluación" sobre algo que no cotiza. f escala igual que
      // investedUsd. En 'today' investedUsdDisplay === investedUsd (byte-idéntico).
      const investedUsdDisplay = !priceTrusted ? investedUsd
        : cripto ? investedUsd   // costo ya en dólares: el modo no lo toca
        : (isAR && costInUsd(p)) ? invested * f
        : isAR ? (invested / costBasisRate(p, tcValuacion, costBasis)) * f
        : costInPesos(p) ? (invested / costBasisRate(p, tcCedear, costBasis)) * f
        : invested * f
      // Regla del modo: las cifras en PESOS de un broker ARS son NATIVAS (el peso no
      // tiene "dólar de compra") → se derivan del costo de HOY (investedUsd). Las
      // cifras en USD reflejan el modo (investedUsdDisplay). En un broker USD el P&L
      // principal ES en USD → refleja el modo directamente.
      const pnlUsd = valueUsd - investedUsdDisplay        // P&L USD (refleja el modo)
      const pnlUsdToday = valueUsd - investedUsd          // P&L USD a hoy (base de las cifras en pesos)
      const pnlPct = isAR
        ? (investedUsd > 0 ? pnlUsdToday / investedUsd : 0)            // % en pesos, nativo
        : (investedUsdDisplay > 0 ? pnlUsd / investedUsdDisplay : 0)   // % en USD, refleja el modo
      // P&L en la moneda local del broker: ARS → P&L en pesos NATIVO; USD → P&L USD del modo.
      const pnlLocal = isAR ? pnlUsdToday * tcValuacion : pnlUsd

      // ─── Variación diaria de mercado (precio hoy vs cierre anterior) ────────
      // Montos en la MISMA moneda local que el precio: ARS para .BA, USD resto.
      // Saltamos precios manuales (price_override no comparte fuente con el
      // cierre de mercado → comparación inválida). Cash ya retornó arriba.
      let dayVarLocal = null, dayVarUsd = null, dayVarPct = null
      // priceTrusted: si el guard rechazó el precio (valor cayó a costo), no
      // emitimos Var.día — sería una variación sobre un precio no confiable.
      if (!p.price_override && priceLocal != null && priceTrusted) {
        // costInPesos: el lote se valúa por su .BA÷MEP (pesoLotUsd) → la Var. día
        // usa el MISMO símbolo .BA para el cierre previo. ANTES caía al lookup
        // prevClose[p.asset] = el ADR US: GGAL local a 6,65 USD comparado contra
        // el cierre del ADR (~64 USD) daba "−90%" fantasma (aplica a GGAL/BMA/
        // SUPV/CEPU/LOMA/TGS, tickers que coinciden con su ADR). La cripto se
        // EXCLUYE del ruteo .BA (se valúa spot → prev spot, prevClose[p.asset]).
        const cedearUsd = !isAR && !isCrypto(p.asset) && (p.asset_type === 'CEDEAR' || isArUsdBroker(p.broker) || costInPesos(p))
        // Lote de COSTO EN USD en broker ARS (rama isAR && costInUsd): priceLocal ya
        // está en USD (usdLotValue). El símbolo del cierre previo es el mismo que valúa
        // (priceSymbol(...,true,...) → '.BA' o 'FCI:'). Si es '.BA', el prevClose viene
        // en ARS → hay que pasarlo a USD (÷MEP) igual que el CEDEAR-USD; si no (FCI/
        // nativo USD), ya está en USD. Sin esto, priceLocal(USD) − prev(ARS) daba ~-100%.
        const usdInArBroker = isAR && costInUsd(p)
        const usdSymBA = usdInArBroker && priceSymbol(p.asset, true, p.asset_type).endsWith('.BA')
        const prevRaw = prevClose[(isAR || cedearUsd) ? priceSymbol(p.asset, true, p.asset_type) : p.asset]
        // priceLocal del CEDEAR-USD (o del lote USD-en-broker-ARS priceado por .BA) ya
        // está en USD; el cierre previo viene en ARS (.BA) → lo pasamos a USD ÷MEP.
        // Cripto en dólares de una cuenta en pesos: el cierre previo llega como su
        // '.BA' en pesos → se pasa a USD con la MISMA conversión que el precio de hoy.
        const prev = (cripto && prevRaw != null)
          ? (cripto.priceLocal > 0 ? prevRaw * (cripto.priceUsd / cripto.priceLocal) : null)
          : ((cedearUsd || usdSymBA) && prevRaw != null) ? prevRaw / tcCedear : prevRaw
        if (prev != null && prev > 0) {
          const perUnit = priceLocal - prev
          // Mismo factor cripto que el valor: el monto absoluto de var. día queda
          // coherente con el valor mostrado. El % (perUnit/prev) es invariante.
          if (usdInArBroker || cripto) {
            // Lote USD en broker ARS: perUnit ya está en USD (priceLocal y prev en USD).
            // dayVarUsd en USD; dayVarLocal en ARS al MISMO rate que la agregación
            // (curLocalValue = valueUsd × tcValuacion) → el % agregado cierra aunque tcValuacion y
            // tcCedear difirieran (hoy son el mismo pickFinancialRate, pero robusto).
            dayVarUsd = perUnit * qty
            dayVarLocal = dayVarUsd * tcValuacion
          } else {
            dayVarLocal = perUnit * qty * f
            dayVarUsd = isAR ? dayVarLocal / tcValuacion : dayVarLocal
          }
          dayVarPct = perUnit / prev
        }
      }
      return {
        // investedUsd expuesto = el DISPLAY (refleja el modo) para los consumidores
        // de la fila; investedUsdToday se carga aparte para la derivación de las
        // cifras en pesos al re-agregar por ticker.
        ...p, valueUsd, investedUsd: investedUsdDisplay, investedUsdToday: investedUsd,
        priceLocal, pnlUsd, pnlUsdToday, pnlPct, pnlLocal,
        // priceTrusted sube a la fila: sin cotización el valor ES el costo y el
        // P&L es 0 por construcción. La card lo dice ("al costo" / "sin
        // cotización") en vez de publicar un 0 que se lee como "no ganaste".
        priceTrusted,
        dayVarLocal, dayVarUsd, dayVarPct, isAR,
        // Columna "Precio prom.": ESPEJO del desktop, no una segunda definición.
        // Positions.jsx:1864 (broker ARS) y :2106-2109 (broker USD) rutean por
        // `avgCostUsdPerUnit`, que respeta el tc_compra del lote en modo
        // 'purchase'. La rama USD conserva el atajo `buy_price` cuando NINGÚN
        // lote tiene el costo en pesos — ahí el promedio ya está en dólares y
        // rutearlo no cambia nada; con costo en pesos, en cambio, tomar
        // `buy_price` crudo lo inflaría ~1500×.
        avgPriceUsd: avgPriceUsdDe(p, isAR, tcValuacion, tcCedear, costBasis, criptoProm),
        // Y en pesos, los pesos que se pagaron — no el promedio en USD × el dólar
        // de hoy (ver avgCostArsPerUnit). null fuera de un broker ARS: se deriva.
        avgPriceArs: isAR ? avgCostArsPerUnit(p) : null,
      }
    })
  }, [positions, prices, prevClose, arsBrokerSet, exchangeBrokerSet, tcValuacion, tcCedear, tcCripto, costBasis])

  // Filtro de búsqueda libre (asset o broker name)
  const filteredBySearch = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return enriched
    return enriched.filter(p =>
      (p.asset || '').toLowerCase().includes(q) ||
      (p.broker || '').toLowerCase().includes(q)
    )
  }, [enriched, query])

  // Filtro de broker (chip seleccionado)
  const filteredByBroker = useMemo(() => {
    if (brokerFilter === ALL_FILTER) return filteredBySearch
    // El filtro guarda la clave de la CUENTA, no un nombre de broker: filtrar
    // por "Cocos" escondía en silencio la mitad en dólares de la misma cuenta.
    const cuenta = groupBrokersIntoAccounts(brokers).find(a => a.key === brokerFilter)
    if (cuenta) return filteredBySearch.filter(p => cuenta.patasNames.has(p.broker))
    return filteredBySearch.filter(p => p.broker === brokerFilter)
  }, [filteredBySearch, brokerFilter, brokers])

  // Comparador interno por sort criterion (cash siempre al final)
  function comparePositions(a, b) {
    // Cash al final
    if (a.is_cash && !b.is_cash) return 1
    if (!a.is_cash && b.is_cash) return -1
    switch (sortBy) {
      case 'pnl':   return (pctEnVista(b, currency) || 0) - (pctEnVista(a, currency) || 0)
      case 'alpha': return (a.asset || '').localeCompare(b.asset || '')
      case 'value':
      default:      return (b.valueUsd || 0) - (a.valueUsd || 0)
    }
  }

  // ─── Agregación por ticker (paridad con la vista desktop) ────────────────
  // Junta los lotes (compras) del mismo (broker, asset) en UNA fila agregada:
  // cantidad total, precio compra promedio ponderado, P&L total y valor total.
  // Lote único: devolvemos la fila REAL tal cual (NO sintética) para que
  // editar/eliminar sigan operando sobre la posición real. Cash: nunca se
  // agrega (no tiene lotes ni P&L). El P&L no realizado de una posición abierta
  // = valor − costo, independiente del orden de lotes, así que sumar los lotes
  // abiertos da el costo correcto.
  // `unified`: en una cuenta con dos patas (el broker en pesos + su sub-broker
  // "· USD") se agrupa por TICKER solo, cruzando patas — un renglón por activo,
  // como lo muestra el broker real. Misma regla que la tabla de desktop.
  function aggregateMobile(rows, unified = false) {
    const cash = rows.filter(p => p.is_cash)
    const noCash = rows.filter(p => !p.is_cash)
    const byKey = new Map()
    for (const p of noCash) {
      const key = unified ? p.asset : `${p.broker}:${p.asset}`
      if (!byKey.has(key)) byKey.set(key, [])
      byKey.get(key).push(p)
    }
    const out = []
    for (const [, lots] of byKey) {
      if (lots.length === 1) {
        // Una sola compra → la fila real (editar/eliminar siguen andando).
        out.push(lots[0])
        continue
      }
      // Con lotes de patas distintas no hay una moneda nativa de la fila: se
      // trabaja en USD, que es la moneda común y en la que mobile ya calcula
      // todo. `broker: null` porque no hay uno solo al que mandar una escritura
      // — elegir lots[0] mandaría la venta al ledger FIFO equivocado.
      const brokersDelGrupo = [...new Set(lots.map(x => x.broker))]
      const multiBroker = brokersDelGrupo.length > 1
      const multiCcy = new Set(lots.map(x => !!x.isAR)).size > 1
      const isAR = multiCcy ? false : lots[0].isAR
      const totalQty = lots.reduce((s, x) => s + (x.quantity || 0), 0)
      const totalInv = lots.reduce((s, x) => s + (x.invested || 0), 0)
      const valueUsd = lots.reduce((s, x) => s + (x.valueUsd || 0), 0)
      // Reusa el costo USD ya resuelto por lote (costo por moneda del LOTE, no de la
      // cuenta) en vez de recomputarlo por broker. investedUsd = DISPLAY (modo);
      // investedUsdToday = a hoy, base de las cifras en pesos (nativas). Misma regla
      // que el memo por-lote: pesos de un broker ARS nativos, USD reflejan el modo.
      const investedUsd = lots.reduce((s, x) => s + (x.investedUsd || 0), 0)
      const investedUsdToday = lots.reduce((s, x) => s + (x.investedUsdToday ?? x.investedUsd ?? 0), 0)
      const pnlUsd = valueUsd - investedUsd
      const pnlUsdToday = valueUsd - investedUsdToday
      const pnlPct = isAR
        ? (investedUsdToday > 0 ? pnlUsdToday / investedUsdToday : 0)
        : (investedUsd > 0 ? pnlUsd / investedUsd : 0)
      const pnlLocal = isAR ? pnlUsdToday * tcValuacion : pnlUsd
      // Var. día agregada: solo si algún lote la tiene (símbolo con cierre
      // anterior). Sumamos los montos de los lotes que la tienen; el % se
      // recalcula sobre el valor de mercado de ayer (valor hoy − var. día).
      const hasDay = lots.some(x => x.dayVarLocal != null)
      const dayVarUsd = hasDay ? lots.reduce((s, x) => s + (x.dayVarUsd || 0), 0) : null
      // ⚠️ `dayVarLocal` viene en la moneda NATIVA de cada lote: la pata en pesos
      // en ARS y la pata dólar en USD. Sumarlos crudo da pesos+dólares, y encima
      // el % los divide por un valor que está en USD (isAR es false acá). En una
      // fila que cruza monedas la única suma con unidad es la de `dayVarUsd`,
      // que ya es la moneda común — y coincide con `curLocalValue`, que también
      // queda en USD. Con una sola moneda se sigue sumando la nativa, exacto.
      const dayVarLocal = !hasDay ? null
        : (multiCcy ? dayVarUsd : lots.reduce((s, x) => s + (x.dayVarLocal || 0), 0))
      const curLocalValue = isAR ? valueUsd * tcValuacion : valueUsd
      const dayVarPct = (hasDay && curLocalValue - (dayVarLocal || 0) > 0)
        ? dayVarLocal / (curLocalValue - dayVarLocal)
        : null
      out.push({
        ...lots[0],
        id: `agg:${brokersDelGrupo.join('+')}:${lots[0].asset}`,
        broker: multiBroker ? null : lots[0].broker,
        _multiBroker: multiBroker,
        _multiCcy: multiCcy,
        _brokers: brokersDelGrupo,
        isAR,
        quantity: totalQty,
        // Sumar `invested` crudo cruzando monedas da un número sin unidad
        // (pesos + dólares). El promedio con unidad es `avgPriceUsd`, que se
        // calcula abajo sobre los lotes YA convertidos.
        invested: multiCcy ? null : totalInv,
        buy_price: (multiCcy || !(totalQty > 0)) ? null : totalInv / totalQty,
        price_override: null,
        valueUsd, investedUsd, investedUsdToday, pnlUsd, pnlUsdToday, pnlPct, pnlLocal,
        // El agregado se marca "sin cotización" sólo si NINGÚN lote tiene precio.
        // Con 2 de 3 lotes priceados el total es mayormente de mercado y decir
        // "sin cotización" mentiría al revés.
        priceTrusted: lots.some(x => x.priceTrusted),
        dayVarLocal, dayVarUsd, dayVarPct,
        _isAgg: true, _lotCount: lots.length, _lots: lots,
        // El promedio del AGREGADO se recalcula sobre todos los lotes. El
        // `...lots[0]` de arriba traía el del primer lote, que es el precio de
        // una sola compra y no el promedio del ticker.
        avgPriceUsd: avgPriceUsdDe({ ...lots[0], quantity: totalQty, _lots: lots }, isAR, tcValuacion, tcCedear, costBasis, criptoProm),
        avgPriceArs: isAR ? avgCostArsPerUnit({ ...lots[0], quantity: totalQty, _lots: lots }) : null,
      })
    }
    return [...out, ...cash]
  }

  // Aplana las filas agregadas a filas de lista: la fila del ticker + (si el
  // agregado está expandido) cada lote individual marcado con _isLot. La
  // expansión es por ticker (expandedTickers) o global (showAllLots).
  function flattenMobile(aggRows) {
    const out = []
    for (const p of aggRows) {
      const exp = showAllLots || expandedTickers.has(tickerKey(p))
      out.push(p._isAgg ? { ...p, _expanded: exp } : p)
      // `_enFusion`: el lote vive dentro de una fila que junta las dos patas, así
      // que su moneda es lo que lo distingue de sus hermanos (más que el nombre
      // del broker, donde el de pesos no declara la suya).
      if (p._isAgg && exp) for (const lot of p._lots) out.push({ ...lot, _isLot: true, _enFusion: !!p._multiBroker })
    }
    return out
  }

  // Agrupación por broker (solo cuando filterBroker = ALL).
  // Cada grupo: { broker: brokerObj, positions: [...], totalUsd }
  const grouped = useMemo(() => {
    if (brokerFilter !== ALL_FILTER) return null
    // Se agrupa por CUENTA, no por broker: el par padre + "· USD" es una sola
    // tarjeta salvo que el usuario la haya separado. Antes, además, al ordenar
    // por valor las dos patas del mismo broker podían quedar separadas por otro
    // broker en el medio, sin ninguna marca de que eran la misma cuenta.
    const cuentas = groupBrokersIntoAccounts(brokers)
    const seccionDe = new Map()   // nombre de broker → clave de sección
    const metaDe = new Map()      // clave de sección → { label, patas, cuenta }
    for (const a of cuentas) {
      const junta = a.isPair && !cuentasSeparadas.has(a.key)
      for (const pata of a.patas) {
        const key = junta ? a.key : String(pata.id)
        seccionDe.set(pata.name, key)
        if (!metaDe.has(key)) {
          metaDe.set(key, {
            broker: junta ? a.parent : pata,
            label: junta ? a.label : pata.name,
            unified: junta,
            accountKey: a.key,
            puedeUnificarse: a.isPair,
            monedasCuenta: a.patas.map(b => {
              const c = (b.currency || '').toUpperCase()
              return c === 'USDT' ? 'USD' : (c || '?')
            }),
          })
        }
      }
    }

    // El total COMPLETO de cada tarjeta, sin el buscador: es el denominador del
    // peso de cada fila (PesoEnCartera). Con "NVDA" en la búsqueda la tarjeta
    // queda con esa sola fila y, sumando sólo lo visible, decía "100 %".
    const completoPorSeccion = new Map()
    for (const p of enriched) {
      const key = seccionDe.get(p.broker) || p.broker
      completoPorSeccion.set(key, (completoPorSeccion.get(key) || 0) + (p.valueUsd || 0))
    }

    const map = new Map()
    for (const p of filteredByBroker) {
      // La renta fija NO se saltea: el bono es un activo más de la lista de su
      // broker, igual que en escritorio (ver utils/tarjetaBroker.js).
      // Una posición de un broker que ya no está en `brokers` (huérfana de un
      // rename viejo) cae en su propia sección, como antes.
      const key = seccionDe.get(p.broker) || p.broker
      if (!map.has(key)) {
        const meta = metaDe.get(key)
        map.set(key, {
          key,   // única por SECCIÓN. Ver el comentario de la key de React abajo.
          broker: meta?.broker || brokers.find(x => x.name === p.broker) || { name: p.broker, currency: 'USDT' },
          label: meta?.label || p.broker,
          unified: !!meta?.unified,
          accountKey: meta?.accountKey || null,
          puedeUnificarse: !!meta?.puedeUnificarse,
          monedasCuenta: meta?.monedasCuenta || [],
          positions: [], totalUsd: 0,
          totalPesoUsd: completoPorSeccion.get(key) || 0,
        })
      }
      const g = map.get(key)
      g.positions.push(p)
      g.totalUsd += (p.valueUsd || 0)
    }
    // Agregar por ticker (1 fila por activo), ordenar (cash al final) y aplanar
    // a filas de lista (incluyendo lotes si el ticker está expandido). g.totalUsd
    // se computó sobre los lotes crudos, así que el total del broker no cambia.
    const groups = Array.from(map.values())
    for (const g of groups) {
      const agg = aggregateMobile(g.positions, g.unified)
      agg.sort(comparePositions)
      g.positions = flattenMobile(agg)
    }
    groups.sort((a, b) => b.totalUsd - a.totalUsd)
    return groups
  }, [filteredByBroker, enriched, brokerFilter, brokers, sortBy, expandedTickers, showAllLots, tcValuacion, cuentasSeparadas, currency])

  // Lista plana cuando hay filtro de broker activo
  const flatList = useMemo(() => {
    if (brokerFilter === ALL_FILTER) return null
    const cuenta = groupBrokersIntoAccounts(brokers).find(a => a.key === brokerFilter)
    const junta = !!cuenta?.isPair && !cuentasSeparadas.has(cuenta.key)
    const agg = aggregateMobile([...filteredByBroker], junta)
    agg.sort(comparePositions)
    return flattenMobile(agg)
  }, [filteredByBroker, brokerFilter, sortBy, expandedTickers, showAllLots, tcValuacion, brokers, cuentasSeparadas, currency])

  // ¿Hay algo que desglosar en lo que se ve? Sale de los MISMOS grupos que se
  // dibujan (`grouped` / `flatList`), no de una regla aparte — misma decisión
  // que el escritorio. Sin esto, "Ver lotes" aparecía sin hacer nada.
  const multiLote = brokerFilter === ALL_FILTER
    ? (grouped || []).some(g => (g.positions || []).some(p => p._isAgg))
    : (flatList || []).some(p => p._isAgg)

  // ¿La vista filtrada está mirando una cuenta unificada? Lo necesita el render
  // para decidir si cada fila lleva su chip de moneda.
  const filtroEsCuentaUnificada = (() => {
    if (brokerFilter === ALL_FILTER) return false
    const c = groupBrokersIntoAccounts(brokers).find(a => a.key === brokerFilter)
    return !!c?.isPair && !cuentasSeparadas.has(c.key)
  })()

  // Totales del pie para la vista filtrada (que es un solo broker). Mismo
  // filtro anti-doble-conteo que BrokerSection: la fila agregada Y sus lotes
  // conviven en la lista cuando el ticker está expandido.
  // El total COMPLETO de la cuenta filtrada, sin el buscador: denominador del
  // peso de cada fila (mismo criterio que `completoPorSeccion` en las tarjetas).
  const totalPesoFiltro = useMemo(() => {
    if (brokerFilter === ALL_FILTER) return null
    const cuenta = groupBrokersIntoAccounts(brokers).find(a => a.key === brokerFilter)
    const esDeLaCuenta = p => (cuenta ? cuenta.patasNames.has(p.broker) : p.broker === brokerFilter)
    return enriched.reduce((s, p) => s + (esDeLaCuenta(p) ? (p.valueUsd || 0) : 0), 0)
  }, [brokerFilter, brokers, enriched])

  // Cómo se llama la cuenta filtrada, para el globo del peso de cada fila.
  const nombreFiltro = useMemo(() => {
    if (brokerFilter === ALL_FILTER) return null
    const cuenta = groupBrokersIntoAccounts(brokers).find(a => a.key === brokerFilter)
    return cuenta?.label || cuenta?.name || brokerFilter
  }, [brokerFilter, brokers])

  const pieFiltrado = useMemo(() => {
    if (!flatList) return null
    const filas = flatList.filter(p => !p._isLot)
    const valorUsd = filas.reduce((s, p) => s + (p.valueUsd || 0), 0)
    const enPesos = currency === 'ARS'
    const invertidoUsd = filas.reduce(
      (s, p) => s + (enPesos ? (p.investedUsdToday ?? p.investedUsd ?? 0) : (p.investedUsd || 0)), 0)
    return {
      valorUsd, invertidoUsd,
      pnlUsd: valorUsd - invertidoUsd,
      pnlPct: invertidoUsd > 0 ? (valorUsd - invertidoUsd) / invertidoUsd : 0,
    }
  }, [flatList, currency])

  const total = enriched.reduce((s, p) => s + (p.valueUsd || 0), 0)
  const pfValueUsd = (pfTotals.USD?.valor || 0) + (pfTotals.ARS?.valor || 0) / tcValuacion  // PF → USD para el total
  const pfInvestedUsd = (pfTotals.USD?.capital || 0) + (pfTotals.ARS?.capital || 0) / tcValuacion

  // Radiografía técnica: la MISMA pieza que en la compu (R6). El % lo manda el
  // servidor en el mismo pedido que la lectura de cada fila (senales_semana.reparto).
  const lecturas = useLecturasCartera(positions)

  // ─── El P&L no realizado del hero ───────────────────────────────────────
  // Espejo del desktop (Positions.jsx:1377-1398). Se deriva SUMANDO lo mismo
  // que publica cada fila —`investedUsd` / `investedUsdToday`— en vez de
  // recalcularlo por otro camino: así el número de arriba cierra con lo que se
  // lee abajo. Sumar `enriched` (no `grouped`) es a propósito: incluye la renta
  // fija, que vive en su propia zona, igual que el total.
  const invertidoUsd = enriched.reduce((s, p) => s + (p.investedUsd || 0), 0) + pfInvestedUsd
  const invertidoHoyUsd = enriched.reduce((s, p) => s + (p.investedUsdToday ?? p.investedUsd ?? 0), 0) + pfInvestedUsd
  // En pesos las cifras son mode-INDEPENDENT, como en el desktop: el peso no
  // tiene "dólar de compra", así que el invertido y el P&L en ARS no cambian
  // con el modo de costo. Es la misma regla que ya aplica la fila
  // (`pnlUsdToday × tcValuacion`), y por eso el hero cierra con la suma de las filas.
  const heroInvertido = currency === 'ARS' ? invertidoHoyUsd * tcValuacion : invertidoUsd
  const heroValor = currency === 'ARS' ? (total + pfValueUsd) * tcValuacion : (total + pfValueUsd)

  // Pre y post mercado: un ANTICIPO al lado del total, nunca sumado. La cuenta
  // es la de utils/fueraDeHorario, la misma de la compu, el Dashboard y el
  // inicio. Las filas y los brokers la leen del contexto (FdhCtx).
  // ⚠️ EL ESQUELETO ESPERA SU PRIMERA RESPUESTA (con tope). La página se
  // mostraba apenas llegaban las posiciones y el pedido salía recién ahí: el
  // chip y el «si abriera así» del encabezado, el renglón de cada fila y el de
  // cada broker aparecían una vuelta después y bajaban la lista. Pasa a
  // cualquier hora fuera de la rueda (pre, post y «post cerrado», 17/11/2026).
  const { datos: fdh, aLaVista: fdhALaVista } = useFueraDeHorarioDeConEspera(positions, brokers, { desde: !loading })
  const impactoFdh = useMemo(
    () => impactoFueraDeHorario(positions, brokers, { prices, tcValuacion, tcCedear, tcCripto }, fdh),
    [positions, brokers, prices, tcValuacion, tcCedear, tcCripto, fdh])
  const sesionFdh = impactoFdh.aplica ? fdh.sesion : null
  // El ojito de los saldos (ver useMontoCard, abajo de todo).
  const { hidden: ocultoFdh } = usePrivacy()
  const fdhCtx = useMemo(() => (sesionFdh ? { sesion: sesionFdh, impacto: impactoFdh, oculto: ocultoFdh } : null),
    [sesionFdh, impactoFdh, ocultoFdh])
  // El total recalculándose después de anotar o borrar un cobro (mismo hook que
  // Cartera de escritorio). Con centavos: el hero redondea a pesos/dólares
  // enteros y un dividendo de US$ 2,65 no se vería moverse.
  // Posiciones Y precios llegaron: recién ahí los números son los de verdad.
  const numerosListos = !loading && !pricesLoading
  const recalculo = useRecalculoDeCartera({ total: heroValor, moneda: currency, listo: numerosListos })
  const fmtRecalculo = n => ocultoFdh ? OCULTO : `${currency === 'ARS' ? '$' : 'US$'} ${Number(n).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const heroPnl = heroValor - heroInvertido
  const heroPct = heroInvertido > 0 ? heroPnl / heroInvertido : 0
  // Contador de posiciones reales (lotes), independiente de la vista
  // agregada/expandida — `flatList`/`grouped` ahora tienen filas sintéticas y
  // de lote que harían fluctuar el número al expandir/colapsar.
  const visibleCount = filteredByBroker.length

  // Los defaults de la vista, en UN solo lugar: el contador del botón y el
  // "Restablecer" del sheet se derivan de acá, no de literales sueltos.
  const VISTA_INICIAL = { sortBy: 'value', brokerFilter: ALL_FILTER, showAllLots: false }
  const vistaActual = { sortBy, brokerFilter, showAllLots }
  // El filtro guarda la KEY de la cuenta (un id), no el nombre: hay que resolver
  // la etiqueta antes de imprimirla. El `|| brokerFilter` cubre la posición
  // huérfana, donde la key ES el nombre del broker.
  const brokerFilterLabel = brokerFilter === ALL_FILTER ? null
    : (groupBrokersIntoAccounts(brokers).find(a => a.key === brokerFilter)?.label || brokerFilter)
  const ajustesActivos = Object.keys(VISTA_INICIAL)
    .filter(k => vistaActual[k] !== VISTA_INICIAL[k]).length
  // El hero baja un escalón de tipografía cuando el número no entra: 48px sirve
  // para "$41.417" pero no para "$58.977.218". Se mide por largo del string, que
  // es lo que determina el ancho con dígitos tabulares.
  // Un solo formato para el texto que se mide y el que cuenta (AnimatedNumber).
  const fmtHero = n => (ocultoFdh ? OCULTO : '$' + Math.round(n).toLocaleString(LOCALE))
  const heroTexto = fmtHero(heroValor)
  const heroClass = heroTexto.length >= 13 ? 'text-3xl' : heroTexto.length >= 10 ? 'text-4xl' : 'text-5xl'

  // Al bajar, el encabezado completo (total, ganancia, precios, buscador: ~171 px,
  // la cuarta parte de un celular chico) se va con la página y aparece, pegada
  // debajo de la barra de arriba, una tira de UN renglón con el total y la
  // moneda. Antes el encabezado entero quedaba fijo. No se achica el mismo
  // encabezado: eso movería la lista de golpe al cruzar el umbral.
  const encabezadoRef = useRef(null)
  const buscarRef = useRef(null)
  const [compacto, setCompacto] = useState(false)
  useEffect(() => {
    let cuadro = 0
    const medir = () => {
      cuadro = 0
      const el = encabezadoRef.current
      if (!el) return
      const barra = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--alto-barra-celular')) || 93
      setCompacto(encabezadoCompactoVisible(el.getBoundingClientRect().bottom, barra))
    }
    const alBajar = () => { if (!cuadro) cuadro = requestAnimationFrame(medir) }
    window.addEventListener('scroll', alBajar, { passive: true })
    medir()
    return () => { window.removeEventListener('scroll', alBajar); if (cuadro) cancelAnimationFrame(cuadro) }
  }, [loading, fdhALaVista])
  function irABuscar() {
    window.scrollTo({ top: 0, behavior: 'smooth' })
    setTimeout(() => buscarRef.current?.focus(), 350)
  }

  function restablecerVista() {
    setSortBy(VISTA_INICIAL.sortBy)
    setBrokerFilter(VISTA_INICIAL.brokerFilter)
    setShowAllLots(VISTA_INICIAL.showAllLots)
  }
  // El toggle "Detalle" solo aporta en brokers ARS (revela el equivalente USD).
  // Si el user no tiene ningún broker en pesos, no mostramos el botón.
  if (loading || !fdhALaVista) {
    // Skeleton mínimo en lugar de texto plano — el user ve inmediatamente
    // que la página está cargando contenido (perceived performance), no
    // un mensaje genérico que parpadea.
    return (
      <div className="px-4 py-6 space-y-3" aria-live="polite" aria-busy="true">
        <div className="h-7 w-40 bg-bg-2 rounded-sm esqueleto" />
        <div className="h-9 w-full bg-bg-2 rounded-sm esqueleto" />
        <div className="space-y-2 pt-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-14 w-full bg-bg-1 rounded-sm esqueleto" />
          ))}
        </div>
      </div>
    )
  }

  return (
    <FdhCtx.Provider value={fdhCtx}>
    <LecturasTecnicasProvider value={lecturas}>
    <div className="pb-8">
      <RecalculoDeCartera cobro={recalculo.cobro} recalculando={recalculo.recalculando}
        total={heroValor} formato={fmtRecalculo} />
      {/* Al bajar: la tira de un renglón (ver `compacto` arriba). Se pega justo
          debajo de la barra de arriba: su alto lo anota MobileTopBar en
          --alto-barra-celular (con un cliente abierto o la prueba mide más). */}
      {compacto && (
        <EncabezadoCompacto
          // El total ya formateado, quieto: con AnimatedNumber contaba desde 0
          // cada vez que la tira aparecía al bajar.
          valor={heroTexto}
          currency={currency}
          onMoneda={(c) => { if (currency !== c) toggleCurrency() }}
          onBuscar={irABuscar}
        />
      )}

      {/* Header con total + sort (se va con la página al bajar) */}
      <header ref={encabezadoRef} className="bg-bg-0 border-b border-line/40 px-4 py-3">
        {/* Fila 1 — el número por el que se entra a la pantalla, con su toggle al
            lado. Estaba en text-xl (el tamaño de un título de sección) y el
            toggle era el código de moneda en text-ink-3, sin borde: el dueño lo
            reportó como "falta el toggle", o sea que como control era invisible.
            El tamaño baja un escalón cuando el número es largo — en pesos son 8
            dígitos y a 48px no entran en 375px. */}
        <div className="flex items-center gap-3 mb-2.5">
          <div className={`${heroClass} font-medium tabular text-ink-0 leading-none tracking-tight min-w-0 truncate`}>
            {/* Cuenta de un valor al otro al cambiar de moneda o al llegar precios
                nuevos; el texto final es el mismo `heroTexto` de siempre. */}
            <NumeroQueCambia clave="cartera:total" value={heroValor} format={fmtHero} moneda={currency}
              listo={numerosListos} conDiferencia={false} desdeCero />
          </div>
          <div className="ml-auto flex items-center gap-2 flex-shrink-0">
            <div className="inline-flex bg-bg-2 border border-line/60 rounded p-0.5" role="group" aria-label="Moneda">
              {['USD', 'ARS'].map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => { if (currency !== c) toggleCurrency() }}
                  aria-pressed={currency === c}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                    currency === c ? 'bg-bg-3 text-ink-0' : 'text-ink-3 hover:text-ink-1'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* El P&L NO REALIZADO, que el desktop tiene en su hero y acá faltaba: el
            número por el que se entra a la pantalla no decía si vas ganando.
            Mismo par de chips que el desktop (Positions.jsx:1528-1545), en una
            línea de 12px para no devolverle cromo a un header del que venimos
            sacando. */}
        <div className="flex items-center gap-1.5 flex-wrap mb-2.5 text-[12px]">
          <span
            className={`inline-flex items-center gap-1 font-medium tabular rounded-full px-2 py-0.5 ${heroPnl >= 0 ? 'bg-rendi-pos/10 text-rendi-pos' : 'bg-rendi-neg/10 text-rendi-neg'}`}
            title="P&L no realizado"
          >
            {heroPnl >= 0
              ? <TrendingUp size={12} strokeWidth={1.75} aria-hidden="true" />
              : <TrendingDown size={12} strokeWidth={1.75} aria-hidden="true" />}
            <NumeroQueCambia clave="cartera:pnl" value={heroPnl} format={(n) => montoCard(n, currency, { signed: true })}
              moneda={currency} listo={numerosListos} conDiferencia={false} />
            <span className="opacity-80">· {pctSigned(heroPct)}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 bg-bg-2 text-ink-2 tabular">
            <span className="text-ink-3">Invertido</span>
            <NumeroQueCambia clave="cartera:invertido" value={heroInvertido} format={(n) => montoCard(n, currency)}
              moneda={currency} listo={numerosListos} conDiferencia={false} />
          </span>
          {sesionFdh && (
            <ChipFueraDeHorario impacto={impactoFdh} sesion={sesionFdh} moneda={currency} oculto={ocultoFdh} className="py-0.5"
              monto={currency === 'ARS' ? impactoFdh.total.ars : impactoFdh.total.usd}
              pctFraccion={impactoFdh.total.pct} />
          )}
        </div>
        {sesionFdh && (
          <SiAbrieraAsi sesion={sesionFdh} moneda={currency} oculto={ocultoFdh} className="-mt-1 mb-2.5"
            total={heroValor + (currency === 'ARS' ? impactoFdh.total.ars : impactoFdh.total.usd)} />
        )}
        {/* De cuándo son los precios y si se están moviendo. Reemplaza el
            puntito violeta que sólo decía "cargando". */}
        <div className="-mt-1 mb-2.5">
          <PreciosEnVivo actualizado={preciosEn} actualizando={pricesLoading} seActualizanSolos seMueven={preciosSeMueven} />
        </div>

        {/* Fila 2 — búsqueda + los dos accesos. "Ver y ordenar" abre el sheet con
            el sort, el filtro por broker y los toggles; antes eran cuatro
            controles pegados al header. */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search size={13} strokeWidth={1.75} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
            <input
              ref={buscarRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar…"
              className="w-full bg-bg-2 border border-line/40 rounded pl-8 pr-3 py-2 text-sm text-ink-0 placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-rendi-accent/40"
            />
          </div>
          <button
            type="button"
            onClick={() => setViewSheet(true)}
            aria-label="Ver y ordenar"
            className="relative flex-shrink-0 inline-flex items-center justify-center w-9 h-9 rounded bg-bg-2 border border-line/60 text-ink-2 hover:text-ink-0 hover:bg-bg-3 transition-colors"
          >
            <ArrowDownUp size={14} strokeWidth={1.75} />
            {ajustesActivos > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-rendi-accent text-bg-0 text-[9px] font-semibold tabular flex items-center justify-center">
                {ajustesActivos}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActionsSheet(true)}
            aria-label="Acciones rápidas"
            className="flex-shrink-0 inline-flex items-center justify-center w-9 h-9 rounded bg-data-violet hover:bg-data-violet/90 text-white transition-colors shadow-sm press"
          >
            <Plus size={16} strokeWidth={2.5} />
          </button>
        </div>
      </header>

      {/* CEDEARs con cambio de ratio (split) sin ajustar → pérdida fantasma. */}
      <div className="px-4 pt-3">
        <SplitRatioBanner onAdjusted={loadAll} />
        {/* Cobros de bonos para confirmar: el MISMO componente que Cartera de
            escritorio (R6), con su propio pedido de datos. */}
        <CuponesPorCobrar positions={positions} brokers={brokers} cerSeries={cerSeries} cerStale={cerStale}
          mep={dolar?.mep?.medio ?? dolar?.mep?.venta ?? tcValuacion}
          onCambio={(cobro) => (cobro ? recalculo.anotar(cobro, loadAll) : loadAll())} className="mt-3" />
        {/* Dividendos para confirmar: el MISMO componente que Cartera de
            escritorio (R6), con su propio pedido de datos. */}
        <DividendosPorCobrar positions={positions} brokers={brokers}
          mep={dolar?.mep?.medio ?? dolar?.mep?.venta ?? tcValuacion}
          onCambio={(cobro) => recalculo.anotar(cobro, loadAll)} className="mt-3" />
        {/* Radiografía técnica: el MISMO componente que Cartera de escritorio (R6). */}
        <RadiografiaTecnica lotes={enriched} reparto={lecturas.reparto}
          cargando={lecturas.cargando} error={lecturas.error} className="mt-3" />
      </div>

      {/* Los ajustes de vista viven en un sheet, así que la lista tiene que
          DECIR cuáles están puestos y ofrecer la salida sin volver a abrirlo —
          mismo requisito que se aplicó en Movimientos. */}
      {ajustesActivos > 0 && (
        <div className="mx-4 mt-3 flex items-center justify-between gap-2 rounded border border-line/60 bg-bg-1 px-3 py-2">
          <span className="text-[12.5px] text-ink-2 min-w-0 truncate">
            {[
              brokerFilter !== ALL_FILTER && brokerFilterLabel,
              sortBy !== 'value' && `orden: ${SORT_OPTIONS.find(o => o.id === sortBy)?.label}`,
              showAllLots && multiLote && 'por lote',
            ].filter(Boolean).join(' · ')}
          </span>
          <button
            type="button"
            onClick={restablecerVista}
            className="flex-shrink-0 text-[12.5px] text-data-blue hover:text-rendi-accent font-medium"
          >
            Quitar
          </button>
        </div>
      )}

      {/* Lista */}
      {visibleCount === 0 ? (
        <div className="px-4">
          <EmptyState
            icon={<Briefcase size={18} strokeWidth={1.5} />}
            eyebrow="Cartera vacía"
            title={query ? 'Sin coincidencias' : (brokerFilter !== ALL_FILTER ? `Sin posiciones en ${brokerFilterLabel}` : 'No tenés posiciones cargadas')}
            description={
              query
                ? 'Probá con otro ticker, broker o limpiá la búsqueda.'
                : 'Cargá tus tenencias actuales con el botón [+] del medio o desde "Más → Importaciones".'
            }
          />
        </div>
      ) : brokerFilter === ALL_FILTER ? (
        // Vista agrupada por broker
        <>
          <div className="divide-y divide-line/20">
            {/* key = la de la SECCIÓN, no la de la cuenta: con la cuenta separada
                las dos patas comparten accountKey, así que una key derivada de
                ésta salía REPETIDA y React duplicaba secciones al togglear en
                vez de reemplazarlas. */}
            {grouped?.map((g, i) => (
              <BrokerSection
                key={g.key || g.broker.name}
                conPista={i === 0 && pistaScrollVisible}
                onDeslizar={marcarScrollDescubierto}
                broker={g.broker}
                label={g.label}
                unified={g.unified}
                puedeUnificarse={g.puedeUnificarse}
                monedasCuenta={g.monedasCuenta}
                onToggleUnificar={g.accountKey ? () => toggleCuentaSeparada(g.accountKey) : null}
                positions={g.positions}
                totalUsd={g.totalUsd}
                listo={numerosListos}
                totalPesoUsd={g.totalPesoUsd}
                displayCurrency={currency}
                tcValuacion={tcValuacion}
                onEdit={() => setEditingBroker({ ...g.broker })}
                onDelete={() => deleteBrokerAction(g.broker)}
                brokerDe={brokerDe}
                onSellPosition={openSell}
                onMovePosition={openMove}
                onBuyPosition={openBuyForPosition}
                onAlertPosition={openAlertForPosition}
                onCashFlowPosition={openCashFlow}
                onConvertPosition={openConvert}
                onBondCashflowPosition={openBondCashflow}
                onEditPosition={openEditPosition}
                onEditGroupPosition={openEditGroup}
                onDeletePosition={deletePosition}
                onToggleTicker={toggleTicker}
              />
            ))}
          </div>
          <div className="px-4 pb-2">
            {/* Lo que quedó de la zona Renta Fija: las secciones archivadas, para
                poder restaurarlas. Los bonos ya son filas de la lista de su broker. */}
            <PosicionesArchivadas reloadKey={enriched.length} onChanged={loadAll} />
            <PlazosFijosGroup reloadKey={pfReloadKey} onAdd={() => setPfFormOpen(true)} onTotals={setPfTotals} brokers={brokers} onChange={loadAll} />
          </div>
        </>
      ) : (
        // Vista filtrada — lista plana del broker seleccionado
        <>
          <PositionsTable
            conPista={pistaScrollVisible}
            onDeslizar={marcarScrollDescubierto}
            pie={pieFiltrado && <PieDelBroker {...pieFiltrado} moneda={currency} tcValuacion={tcValuacion} />}
          >
            {flatList?.map(p => (
              <PositionRow
                key={p._isLot
                  ? `${p.broker}:${p.asset}:${p.id}`
                  : (p._isAgg ? `agg:${p.broker}:${p.asset}` : `${p.broker}:${p.asset}:${p.id || p.entry_date}`)}
                p={p}
                enCuentaUnificada={filtroEsCuentaUnificada}
                displayCurrency={currency}
                tcValuacion={tcValuacion}
                totalCuenta={totalPesoFiltro}
                nombreCuenta={nombreFiltro}
                brokerDe={brokerDe}
                onSell={openSell}
                onMove={openMove}
                onBuy={openBuyForPosition}
                onAlert={openAlertForPosition}
                onCashFlow={openCashFlow}
                onConvert={openConvert}
                onBondCashflow={openBondCashflow}
                onEditPos={openEditPosition}
                onEditGroup={openEditGroup}
                onDeletePos={deletePosition}
                onToggleTicker={toggleTicker}
              />
            ))}
          </PositionsTable>
        </>
      )}

      {/* Modal: agregar broker */}
      {showAddBroker && (
        <Modal title="Agregar broker" onClose={() => setShowAddBroker(false)}>
          <form onSubmit={addBroker} className="space-y-3">
            <div>
              <label className="block text-xs text-ink-3 mb-1">Nombre del broker</label>
              <input
                value={newBroker.name}
                onChange={e => setNewBroker(b => ({ ...b, name: e.target.value }))}
                placeholder="Ej.: Binance, Cocos, IOL, IBKR…"
                className="w-full bg-bg-2 border border-line rounded-sm px-3 py-2 text-sm text-ink-0 placeholder:text-ink-3 focus:outline-none focus:border-ink-2"
                autoFocus
              />
            </div>
            <div>
              <label className="block text-xs text-ink-3 mb-1">Tipo de moneda</label>
              <select
                value={newBroker.currency}
                onChange={e => setNewBroker(b => ({ ...b, currency: e.target.value }))}
                className="w-full bg-bg-2 border border-line rounded-sm px-3 py-2 text-sm text-ink-0 focus:outline-none focus:border-ink-2"
              >
                <option value="USDT">USDT — Exchange crypto (Binance, Bybit, etc.)</option>
                <option value="USD">USD — Broker en dólares (IBKR, Schwab, etc.)</option>
                <option value="ARS">ARS — Broker en pesos (Cocos, IOL, Balanz)</option>
              </select>
              <p className="text-[10px] text-ink-3 mt-1 leading-relaxed">
                Brokers ARS se convierten al blue para el valor total en USD.
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddBroker(false)}
                className="text-xs text-ink-3 hover:text-ink-0 px-3 py-2 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 text-xs bg-data-violet/10 text-data-violet border border-data-violet/30 hover:bg-data-violet/15 px-4 py-2 rounded-sm transition-colors"
              >
                <Plus size={12} strokeWidth={2} /> Agregar
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Modal: editar broker */}
      {editingBroker && (
        <Modal title={`Editar "${editingBroker.name}"`} onClose={() => setEditingBroker(null)}>
          <form onSubmit={saveEditBroker} className="space-y-3">
            <div>
              <label className="block text-xs text-ink-3 mb-1">Nombre del broker</label>
              <input
                value={editingBroker.name}
                onChange={e => setEditingBroker(eb => ({ ...eb, name: e.target.value }))}
                className="w-full bg-bg-2 border border-line rounded-sm px-3 py-2 text-sm text-ink-0 focus:outline-none focus:border-ink-2"
                autoFocus
              />
            </div>
            <div>
              <label className="block text-xs text-ink-3 mb-1">Tipo de moneda</label>
              <select
                value={editingBroker.currency}
                onChange={e => setEditingBroker(eb => ({ ...eb, currency: e.target.value }))}
                className="w-full bg-bg-2 border border-line rounded-sm px-3 py-2 text-sm text-ink-0 focus:outline-none focus:border-ink-2"
              >
                <option value="USDT">USDT</option>
                <option value="USD">USD</option>
                <option value="ARS">ARS</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingBroker(null)}
                className="text-xs text-ink-3 hover:text-ink-0 px-3 py-2 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="text-xs bg-rendi-pos/10 text-rendi-pos border border-rendi-pos/30 hover:bg-rendi-pos/15 px-4 py-2 rounded-sm transition-colors"
              >
                Guardar
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Modal de upgrade cuando intenta agregar broker n°2 en Free */}
      {brokerUpgrade && (
        <UpgradeModal
          title="Pasate a Rendi Pro para más brokers"
          message={brokerUpgrade.message}
          feature="brokers.create"
          source="positions_mobile"
          benefits={brokerUpgrade.benefits}
          onClose={() => setBrokerUpgrade(null)}
        />
      )}

      {/* Flow de Nueva Posición — gatillado por el FAB del MobileTabBar.
          Step 1: AddPositionFlow muestra picker de tipo de activo + ticker search.
          Step 2: tras seleccionar ticker, cerramos el flow y abrimos
                  PositionFormModal con el asset preseteado.

          AddPositionFlow se lazy-loadea para no bloquear el primer render
          de /cartera con ~600 tickers parseados. Mientras carga el chunk,
          mostramos un placeholder neutro (no flicker). */}
      {/* "¿Qué querés vender?" del botón + . La misma lista que escritorio
          (opcionesDeVenta): una entrada por (cuenta, activo, moneda). Un activo
          comprado en pesos y en dólares aparece dos veces porque el FIFO del
          servidor corre por moneda; las varias compras de la misma moneda van
          en una sola entrada. */}
      {sellPicker && (
        <BottomSheet open onClose={() => { setSellPicker(null); setSellQuery('') }} title="¿Qué querés vender?">
          <div className="px-4 pb-4">
            <div className="relative mb-2">
              <Search size={14} strokeWidth={1.75} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" />
              <input
                type="text"
                value={sellQuery}
                onChange={e => setSellQuery(e.target.value)}
                placeholder="Buscar activo…"
                className="w-full bg-bg-2 border border-line rounded-lg pl-9 pr-9 py-2.5 text-[15px] text-ink-0 placeholder:text-ink-3 focus:outline-none focus:border-ink-2"
              />
              {sellQuery && (
                <button type="button" onClick={() => setSellQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-ink-3 active:text-ink-0"
                  aria-label="Limpiar búsqueda">
                  <X size={14} strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>
          <div className="px-4 pb-4 space-y-1 max-h-[55vh] overflow-y-auto">
            {sellPicker
              // Por ticker, por nombre mostrado (los FCI se conocen por el largo)
              // y por cuenta y moneda ("cocos dólares").
              .filter(o => {
                const q = sellQuery.trim().toLowerCase()
                return !q || `${o.asset} ${fciLabel(o.asset)} ${etiquetaDeVenta(o)}`.toLowerCase().includes(q)
              })
              .map(o => {
              const esArs = o.moneda === 'ARS'
              return (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => {
                    setSellPicker(null)
                    setTimeout(() => abrirVenta(o, o.lots[0]), 0)
                  }}
                  className="w-full flex items-center gap-3 px-3 py-3 rounded text-left active:bg-bg-2 transition-colors"
                >
                  <AssetLogo asset={o.asset} size={26} />
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[15px] font-medium text-ink-0 truncate">{fciLabel(o.asset)}</span>
                      <EtiquetaMoneda corta className="text-[10px]" moneda={esArs ? 'ARS' : 'USD'} />
                    </span>
                    <span className="block text-[12.5px] text-ink-3 truncate tabular">
                      {etiquetaDeVenta(o)} · {o.qty.toLocaleString('es-AR', { maximumFractionDigits: 6 })} unidades
                      {o.lots.length > 1 ? ` · ${o.lots.length} compras` : ''}
                    </span>
                  </span>
                  <ArrowRight size={16} strokeWidth={1.75} className="text-ink-3 flex-none" />
                </button>
              )
            })}
            {sellQuery.trim() && !sellPicker.some(o =>
              `${o.asset} ${fciLabel(o.asset)} ${etiquetaDeVenta(o)}`.toLowerCase().includes(sellQuery.trim().toLowerCase())) && (
              <p className="text-[13px] text-ink-3 py-8 text-center">
                Ningún activo coincide con «{sellQuery.trim()}».
              </p>
            )}
          </div>
        </BottomSheet>
      )}

      {addModal === 'add-flow' && (
        <Suspense fallback={
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center">
            <div className="text-ink-2 text-sm">Cargando…</div>
          </div>
        }>
          <AddPositionFlow
            onClose={() => { setFlowQuery(''); setAddModal(null) }}
            brokers={brokers}
            initialBroker={addForm.broker || null}
            initialQuery={flowQuery}
            onPlazoFijo={() => { setAddModal(null); setPfFormOpen(true) }}
            // MAN-01: sin brokers, en vez de un dead-end ("creá desde Config")
            // ofrecemos crear el primero acá mismo (cierra el flow + abre el alta).
            onCreateBroker={() => { setAddModal(null); setShowAddBroker(true) }}
            onAssetSelected={sel => {
              setFlowQuery('')
              setAddForm(f => formDesdeElFlujo(f, sel))
              setAddModal('add')
            }}
          />
        </Suspense>
      )}
      {pfFormOpen && (
        <PfFormModal
          onClose={() => setPfFormOpen(false)}
          onSaved={() => { setPfFormOpen(false); setPfReloadKey(k => k + 1); loadAll() }}
          brokers={brokers}
        />
      )}
      {addModal === 'add' && (
        <PositionFormModal
          mode="add"
          form={addForm}
          setForm={setAddForm}
          brokers={brokers}
          selectedBrokerCurrency={brokers.find(b => b.name === addForm.broker)?.currency ?? 'USDT'}
          tcValuacion={pickFinancialRate(dolar, valuationDollar) || 1415}
          onClose={() => setAddModal(null)}
          onSave={saveNewPosition}
          onChangeAsset={() => {
            setAddForm(f => ({ ...f, asset: '' }))
            setAddModal('add-flow')
          }}
        />
      )}

      {/* Edit posición — mismo PositionFormModal, mode='edit' */}
      {addModal === 'edit' && (
        <PositionFormModal
          mode="edit"
          form={addForm}
          setForm={setAddForm}
          brokers={brokers}
          selectedBrokerCurrency={brokers.find(b => b.name === addForm.broker)?.currency ?? 'USDT'}
          tcValuacion={pickFinancialRate(dolar, valuationDollar) || 1415}
          onClose={() => setAddModal(null)}
          onSave={saveEditPosition}
          // Editar ya no cambia el broker: el enlace abre «Mover a otro broker»
          // con el lote tal como está guardado.
          onMove={openMove
            ? () => { setAddModal(null); openMove(positions.find(x => x.id === addForm.id) || addForm) }
            : null}
        />
      )}

      {mover.host}

      {/* Vender posición — SellModal de Positions.jsx con preview FIFO */}
      {addModal === 'sell' && (
        <SellModal
          form={sellForm}
          setForm={setSellForm}
          positions={positions}
          brokers={brokers}
          tcValuacion={tcValuacion}
          // Faltaba: el mismo modal en desktop (Positions.jsx:2942) sí la pasa.
          // Sin `fxHist`, el TC por fecha degradaba al MEP de hoy y una venta
          // retroactiva en pesos hecha desde el celular quedaba registrada —en
          // `operations`, para siempre— con un P&L calculado al dólar equivocado.
          fxHist={fxHist}
          onClose={() => setAddModal(null)}
          onConfirm={confirmSell}
        />
      )}

      {/* Depositar / Retirar — modal simple para posiciones cash */}
      {/* Depositar / Retirar — el MISMO componente que escritorio (con la
          fecha, que acá faltaba). Ver components/cash/CashFlowModal.jsx. */}
      {addModal === 'cashflow' && (
        <CashFlowModal
          form={cashFlowForm}
          setForm={setCashFlowForm}
          tcValuacion={tcValuacion}
          fxHist={fxHist}
          onClose={() => setAddModal(null)}
          onConfirm={confirmCashFlow}
        />
      )}

      {/* Paso previo: ¿en qué broker y qué movimiento? */}
      {addModal === 'cash-menu' && (
        <CashMenuModal
          form={cashMenuForm}
          setForm={setCashMenuForm}
          brokers={brokers}
          onClose={() => setAddModal(null)}
          onContinue={continueCashMenu}
        />
      )}

      {/* Editar TODOS los lotes de un ticker — mismo modal que escritorio. */}
      {addModal === 'edit-group' && groupTarget && (
        <EditGroupModal
          group={groupTarget}
          ctx={groupCtx}
          brokers={brokers}
          onClose={() => { setAddModal(null); setGroupTarget(null) }}
          onSave={saveGroup}
        />
      )}

      {/* «Movimiento»: ¿de qué efectivo sale la conversión? */}
      {addModal === 'convert-menu' && (
        <ConvertMenuModal
          cajas={cajasParaConvertir(positions, brokers)}
          brokers={brokers}
          onClose={() => setAddModal(null)}
          onPick={(p, direction) => openConvert(p, direction)}
        />
      )}

      {/* Comprar USD / Vender USD a ARS — mismo modal que escritorio. */}
      {addModal === 'convert' && convertForm && (
        <ConvertModal
          form={convertForm}
          setForm={setConvertForm}
          tcValuacion={tcValuacion}
          onClose={() => { setAddModal(null); setConvertForm(null) }}
          onConfirm={confirmConvert}
        />
      )}

      {/* Cupón / amortización de un bono. */}
      {bondCashflow && (
        <BondCashflowModal
          flowType={bondCashflow.flowType}
          broker={bondCashflow.broker}
          brokerCurrency={bondCashflow.brokerCurrency}
          asset={bondCashflow.asset}
          position={bondCashflow.position}
          prefill={bondCashflow.prefill}
          cerSeries={cerSeries}
          onClose={() => setBondCashflow(null)}
          onSuccess={onBondCashflowSuccess}
        />
      )}

      {/* ─── Bottom sheet de acciones rápidas (header "Acciones") ─────────
          Paridad con los 4 CTAs del header del desktop. Cada item:
            1. Cierra el sheet
            2. Dispara su handler (open* o export)
          Para venta/cash, los handlers usan el selector inline del modal
          existente cuando hay múltiples opciones disponibles. */}
      {/* Sheet "Ver y ordenar" — se lleva el sort, el filtro por broker y los
          dos toggles. Antes vivían pegados al header y eran la mitad del cromo. */}
      <BottomSheet
        open={viewSheet}
        onClose={() => setViewSheet(false)}
        eyebrow="Cartera"
        title="Ver y ordenar"
      >
        <div className="p-4 space-y-5">
          <OpcionesVista
            label="Ordenar por"
            options={SORT_OPTIONS}
            value={sortBy}
            onChange={setSortBy}
          />
          <OpcionesVista
            label="Broker"
            options={[{ id: ALL_FILTER, label: 'Todos' },
              ...groupBrokersIntoAccounts(brokers).map(a => ({ id: a.key, label: a.label }))]}
            value={brokerFilter}
            onChange={setBrokerFilter}
          />
          {multiLote && (
            <div>
              <div className="text-[12.5px] text-ink-2 mb-2 font-medium">Detalle</div>
              <div className="space-y-2">
                <FilaToggle
                  label="Ver lotes"
                  hint="Desglosa cada compra en vez de una card por ticker."
                  active={showAllLots}
                  onToggle={() => setShowAllLots(v => !v)}
                />
              </div>
            </div>
          )}
          <div className="pt-2 flex items-center gap-2">
            <button
              onClick={restablecerVista}
              className="flex-1 text-xs text-ink-2 hover:text-ink-0 border border-line/60 hover:bg-bg-2/60 rounded py-2.5 transition-colors font-medium"
            >
              Restablecer
            </button>
            <button
              onClick={() => setViewSheet(false)}
              className="flex-1 text-xs bg-rendi-pos/10 text-rendi-pos border border-rendi-pos/30 hover:bg-rendi-pos/15 rounded py-2.5 transition-colors font-medium"
            >
              Listo
            </button>
          </div>
        </div>
      </BottomSheet>

      {actionsSheet && (
        <ActionsSheet
          onClose={() => setActionsSheet(false)}
          positions={positions}
          brokers={brokers}
          onBuy={() => {
            setActionsSheet(false)
            openNewPositionFlow('mobile_actions_sheet')
          }}
          onSell={() => {
            setActionsSheet(false)
            openSellFlow('mobile_actions_sheet')
          }}
          onCash={() => {
            setActionsSheet(false)
            // Antes esto clavaba `brokers[0]` y 'deposit' sin preguntar nada.
            // Ahora abre el MISMO paso previo que la pantalla grande: en qué
            // broker y qué movimiento.
            openCashMenu()
          }}
        />
      )}
    </div>
    </LecturasTecnicasProvider>
    </FdhCtx.Provider>
  )

  // Save de Nueva Posición desde mobile — misma normalización que desktop
  // Positions.save(). La declaramos como inner function porque accede al state
  // del componente padre via closure.
  async function saveNewPosition() {
    const body = {
      ...addForm,
      buy_price:   parseNumOrNull(addForm.buy_price),
      quantity:    parseNumOrNull(addForm.quantity),
      invested:    parseNumOrNull(addForm.invested),
      tc_compra:   parseNumOrNull(addForm.tc_compra),
      commissions: parseNum(addForm.commissions) || 0,
      // Mismo arreglo que en saveEditPosition: sin esto el alta se rechazaba
      // entera con `float_parsing` porque el campo vacío viajaba como ''.
      price_override: _numLooseMobile(addForm.price_override),
      entry_date:  addForm.entry_date  || null,
    }
    try {
      await api.post('/positions', body)
      track('position_add_completed', { source: 'mobile_fab', asset: addForm.asset })
      setAddModal(null)
      setAddForm(EMPTY_POS)
      await loadAll()
    } catch (ex) {
      console.error('Save position error:', ex)
      alert('No pudimos guardar la posición. ' + (ex?.message || 'Probá de nuevo.'))
    }
  }
}

// ─── BrokerFilterChip ──────────────────────────────────────────────────────

function BrokerFilterChip({ active, onClick, label, currency }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 text-[11px] font-medium rounded-sm px-2.5 py-1.5 whitespace-nowrap transition-colors ${
        active
          ? 'bg-ink-0 text-bg-0 border border-ink-0'
          : 'bg-bg-2 border border-line/50 text-ink-1 hover:bg-bg-3'
      }`}
    >
      {label}
      {currency && (
        <span className={`text-[9px] px-1 py-px rounded-sm ${
          active ? 'bg-bg-0/15 text-bg-0' : 'bg-bg-3 text-ink-3'
        }`}>
          {currency}
        </span>
      )}
    </button>
  )
}

// ─── Controles del sheet "Ver y ordenar" ────────────────────────────────────

function OpcionesVista({ label, options, value, onChange }) {
  return (
    <div>
      <div className="text-[12.5px] text-ink-2 mb-2 font-medium">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {options.map(o => (
          <button
            key={o.id}
            onClick={() => onChange(o.id)}
            className={`text-xs px-3 py-1.5 rounded border transition-colors ${
              value === o.id
                ? 'bg-rendi-accent/15 text-rendi-accent border-rendi-accent/40'
                : 'bg-bg-2 text-ink-2 border-line/60 hover:bg-bg-3 hover:text-ink-0'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function FilaToggle({ label, hint, active, onToggle }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      className={`w-full flex items-center justify-between gap-3 text-left rounded border px-3 py-2.5 transition-colors ${
        active ? 'bg-rendi-accent/10 border-rendi-accent/40' : 'bg-bg-2 border-line/60 hover:bg-bg-3'
      }`}
    >
      <span className="min-w-0">
        <span className={`block text-xs font-medium ${active ? 'text-rendi-accent' : 'text-ink-1'}`}>{label}</span>
        <span className="block text-[11px] text-ink-3 mt-0.5 leading-snug">{hint}</span>
      </span>
      <span className={`flex-shrink-0 w-9 h-5 rounded-full p-0.5 transition-colors ${active ? 'bg-rendi-accent/40' : 'bg-bg-3'}`}>
        <span className={`block w-4 h-4 rounded-full bg-ink-0 transition-transform ${active ? 'translate-x-4' : ''}`} />
      </span>
    </button>
  )
}

// ─── BrokerSection ─────────────────────────────────────────────────────────
// Header con nombre del broker + currency + valor total + acciones edit/delete.
// Debajo, las positions del broker (cash siempre al final).

const BrokerSection = memo(function BrokerSection({
  broker, positions, totalUsd, totalPesoUsd = null, displayCurrency = 'USD', tcValuacion = 1, conPista = false, onDeslizar,
  listo = true,
  label, unified = false, puedeUnificarse = false, monedasCuenta = [], onToggleUnificar,
  onEdit, onDelete, brokerDe,
  onSellPosition, onMovePosition, onBuyPosition, onAlertPosition, onCashFlowPosition, onConvertPosition,
  onBondCashflowPosition, onEditPosition, onEditGroupPosition, onDeletePosition, onToggleTicker,
}) {
  const montoCard = useMontoCard()
  // Color asignado por nombre — estable entre re-renders. Antes el header
  // de cada broker era casi invisible (text-[11px] mono sobre bg-0). Ahora
  // cada sección tiene identidad visual clara: avatar circular con la
  // inicial, nombre en text-sm semibold, currency chip coloreado, y bg
  // sutil del color del broker.
  // ─── Los totales del pie ────────────────────────────────────────────────
  // ⚠️ Se suma SÓLO sobre las filas que NO son lote. `flattenMobile` mete la
  // fila AGREGADA de un ticker y, si está expandida, además cada uno de sus
  // lotes: sumar `positions` entero contaría dos veces lo mismo y el total
  // cambiaría al abrir y cerrar los lotes. Con este filtro hay exactamente una
  // entrada por ticker, expandido o no.
  const filasQueSuman = positions.filter(p => !p._isLot)
  const totValorUsd = filasQueSuman.reduce((s, p) => s + (p.valueUsd || 0), 0)
  // Igual que la fila y que el hero: en dólares el invertido refleja el modo de
  // costo; en pesos va el de HOY, porque el peso no tiene "dólar de compra".
  const enPesos = displayCurrency === 'ARS'
  const totInvertidoUsd = filasQueSuman.reduce(
    (s, p) => s + (enPesos ? (p.investedUsdToday ?? p.investedUsd ?? 0) : (p.investedUsd || 0)), 0)
  const totPnlUsd = totValorUsd - totInvertidoUsd
  const totPnlPct = totInvertidoUsd > 0 ? totPnlUsd / totInvertidoUsd : 0

  const color = brokerColor(broker.name)
  // 'USDT' en sub-broker '· USD' (padre ARS) = dólares reales, no Tether.
  const nombre = label || broker.name
  // Unificada: la cuenta no tiene UNA moneda nativa, opera en las dos.
  const curLabel = unified
    ? monedasCuenta.join(' + ')
    : ((broker.currency || '').toUpperCase() === 'USDT' && isArUsdBroker(broker.name) ? 'USD' : broker.currency)
  const initial = (broker.name || '?').charAt(0).toUpperCase()

  return (
    <section className="mt-3 first:mt-0">
      {/* Sticky header con identidad visual del broker. Sin backdrop-blur
          (es caro en mobile durante scroll). Usamos bg-bg-1 sólido (elevated
          surface) + border-y del color del broker para que el tinte venga
          del borde, el avatar y el texto — no del background semi-trans. */}
      {/* Separador, ya no sticky. Con la card por posición, dos capas pegadas
          (header + broker) se comían 285px de los 812 de un iPhone. */}
      <div className={`px-4 py-2.5 flex items-center justify-between gap-2 border-b ${color.border}`}>
        <div className="flex items-center gap-2.5 min-w-0">
          {/* Avatar circular con la inicial del broker */}
          <span
            className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold tabular flex-shrink-0 ${color.text} ${color.bg} border ${color.border}`}
            aria-hidden="true"
          >
            {initial}
          </span>
          <div className="flex items-baseline gap-2 min-w-0">
            <span className={`text-sm font-semibold ${color.text} truncate`}>
              {nombre}
            </span>
            <span className={`text-[12.5px] px-1.5 py-0.5 rounded-sm ${color.bg} ${color.text} border ${color.border} flex-shrink-0 font-medium`}>
              {curLabel}
            </span>
          </div>
          {/* Mismo control que en desktop y en el mismo lugar (pegado al nombre
              de la cuenta), para que la pantalla chica no tenga otro modelo
              mental que la grande. El estado se comparte por localStorage. */}
          {puedeUnificarse && onToggleUnificar && (
            <button
              type="button"
              onClick={e => { e.stopPropagation(); onToggleUnificar() }}
              className={`mt-1 text-[10.5px] font-medium rounded-full px-2 py-0.5 border transition ${unified
                ? 'bg-data-violet/10 text-data-violet border-data-violet/30'
                : 'bg-bg-2 text-ink-3 border-line'}`}
            >
              {unified ? 'separar' : 'unificar'} {monedasCuenta.join(' / ')}
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <span className="flex flex-col items-end">
            <span className="text-sm font-semibold tabular text-ink-0">
              {/* Cuenta hasta el valor nuevo cuando llegan precios, como el total de arriba. */}
              <NumeroQueCambia clave={`cartera:broker:${broker.name}:valor`}
                value={displayCurrency === 'ARS' ? totalUsd * tcValuacion : totalUsd}
                format={(n) => montoCard(n, displayCurrency)} moneda={displayCurrency}
                listo={listo} conDiferencia={false} desdeCero />
            </span>
            <FdhDelBroker filas={positions} moneda={displayCurrency} />
          </span>
          <button
            type="button"
            onClick={onEdit}
            className="p-1.5 rounded-sm text-ink-3 hover:text-ink-0 hover:bg-bg-2 transition-colors"
            aria-label={`Editar ${broker.name}`}
          >
            <Pencil size={12} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="p-1.5 rounded-sm text-ink-3 hover:text-rendi-neg hover:bg-bg-2 transition-colors"
            aria-label={`Eliminar ${broker.name}`}
          >
            <Trash2 size={12} strokeWidth={1.75} />
          </button>
        </div>
      </div>
      <PositionsTable
        conPista={conPista}
        onDeslizar={onDeslizar}
        pie={
          <PieDelBroker
            valorUsd={totValorUsd}
            invertidoUsd={totInvertidoUsd}
            pnlUsd={totPnlUsd}
            pnlPct={totPnlPct}
            moneda={displayCurrency}
            tcValuacion={tcValuacion}
          />
        }
      >
        {positions.map(p => (
          <PositionRow
            key={p._isLot
              ? `${p.broker}:${p.asset}:${p.id}`
              : (p._isAgg ? `agg:${p.broker}:${p.asset}` : `${p.broker}:${p.asset}:${p.id || p.entry_date}`)}
            p={p}
            enCuentaUnificada={unified}
            displayCurrency={displayCurrency}
            tcValuacion={tcValuacion}
            totalCuenta={totalPesoUsd ?? totValorUsd}
            nombreCuenta={label || broker?.name}
            brokerDe={brokerDe}
            onSell={onSellPosition}
            onMove={onMovePosition}
            onBuy={onBuyPosition}
            onAlert={onAlertPosition}
            onCashFlow={onCashFlowPosition}
            onConvert={onConvertPosition}
            onBondCashflow={onBondCashflowPosition}
            onEditPos={onEditPosition}
            onEditGroup={onEditGroupPosition}
            onDeletePos={onDeletePosition}
            onToggleTicker={onToggleTicker}
          />
        ))}
      </PositionsTable>
    </section>
  )
})

// ─── Geometría de la tabla ────────────────────────────────────────────────
// Patrón Schwab: el símbolo queda ANCLADO a la izquierda y las columnas de
// valores se deslizan por debajo.
//
// ⚠️ FLEX, NO GRID. Con `display:grid` el bloque contenedor de un grid item es
// su PROPIA CELDA, así que `position:sticky` sólo puede pegarse dentro de esos
// 118px y después el ancla se va con el scroll. Con flex el bloque contenedor
// es la fila entera y el ancla se queda de punta a punta.
//
// ⚠️ Y NINGÚN ancestro de la fila puede tener `overflow:hidden` ni `transform`:
// cualquiera de los dos crea un nuevo bloque contenedor y el ancla vuelve a
// escaparse. MEDIDO en el prototipo: envolviendo la fila como lo hacía
// `SwipeRow` (un `overflow-hidden` + un `translateX`), con la tabla scrolleada
// al máximo el ancla pasa de quedarse en 0px a irse a −396px, o sea se va
// entera de pantalla. Por eso las filas ya NO van envueltas en SwipeRow y las
// acciones se abren con pulsación larga (ver PositionRow).
//
// Que las columnas escondidas se DESCUBRAN no es gratis: lo resuelve
// `PistaDeScroll`, un aviso de una sola vez debajo del primer scroller. Ver
// ahí por qué no alcanza con dejar asomar la próxima columna.
// La clave de expansión de un ticker. La fila que fusiona las dos patas tiene
// `broker: null` a propósito, así que interpolarlo daba `t:null:AAPL` — la
// MISMA cadena para toda cuenta unificada, y `expandedTickers` es un Set único
// de la página: desplegar AAPL en Cocos lo desplegaba en cualquier otra cuenta
// que también lo tuviera en sus dos patas. Se usa el scope de la fila (sus
// brokers reales), que es lo mismo que hace desktop con `scopeKey`.
function tickerKey(p) {
  const scope = p?._brokers?.length ? p._brokers.join('+') : (p?.broker ?? '')
  return `t:${scope}:${p?.asset}`
}

const ANCHO_ANCLA = 118
const ANCHO_COL = 108

// El orden es el del desktop (Valor · P&L · Var. día) y después lo que hasta
// ahora escondía el toggle "Detalle USD", que por eso desaparece del sheet.
// ⚠️ «Var. día», NO «Hoy» (Nico, 03/12, «Camino 1»): se llamaba igual que la
// tarjeta «Hoy» del Dashboard, que mide otra cosa (en dólares desde anoche; ésta,
// papel por papel sin el dólar). `queMide`: el rótulo se toca y explica.
const COLUMNAS = [
  { id: 'value', label: 'Valor' },
  { id: 'pnl', label: 'P&L' },
  { id: 'day', label: VAR_DIA, queMide: QUE_MIDE_VAR_DIA },
  { id: 'qty', label: 'Cantidad' },
  { id: 'avg', label: 'Precio prom.' },
  { id: 'tend', label: 'Tendencia' },
]

// Celda de valores: 108px, alineada a la derecha, hasta dos renglones (monto
// arriba, % abajo). A 108px los montos entran SIN abreviar — ése era el único
// motivo de existir de `compactAmount`/`compactValue`, que ya no están.
// ─── Pre y post mercado (el contexto lo llena PositionsMobile) ──────────────
const FdhCtx = createContext(null)

// «☾ +0,85 % · +$53» debajo del valor de la fila. Nada si no aplica.
function FdhDeLaFila({ p, moneda }) {
  const montoCard = useMontoCard()
  const ctx = useContext(FdhCtx)
  if (!ctx || p.is_cash) return null
  const r = sumarTenencias((p._lots || [p]).map(l => l.id), ctx.impacto)
  if (!r) return null
  const t = tonoDeSesion(ctx.sesion)
  if (r.pct == null) {
    return <div className={`${LINEA_2} text-ink-3 flex items-center gap-1`}><span className={t.texto}><IconoSesion sesion={ctx.sesion} size={10} /></span>sin operar</div>
  }
  const monto = moneda === 'ARS' ? r.ars : r.usd
  return (
    <div className={`${LINEA_2} tabular flex items-center gap-1 whitespace-nowrap ${colorClass(r.pct)}`}
      title="Lo que se mueve fuera de la rueda. No está sumado al valor.">
      <span className={t.texto}><IconoSesion sesion={ctx.sesion} size={10} /></span>
      {pctVar(r.pct)} · {ctx.oculto ? '••••' : montoCard(monto, moneda, { signed: true })}
    </div>
  )
}

// «☾ +$118» debajo del valor del broker. Suma sus filas (sin contar dos veces
// los lotes de una fila abierta).
function FdhDelBroker({ filas, moneda }) {
  const montoCard = useMontoCard()
  const ctx = useContext(FdhCtx)
  if (!ctx) return null
  const ids = filas.filter(p => !p._isLot).flatMap(p => (p._lots || [p]).map(l => l.id))
  const r = sumarTenencias(ids, ctx.impacto)
  if (!r) return null
  const monto = moneda === 'ARS' ? r.ars : r.usd
  const t = tonoDeSesion(ctx.sesion)
  return (
    <span className={`text-[11px] tabular inline-flex items-center gap-1 ${t.texto}`}
      title="Lo que se mueve este broker fuera de la rueda. No está sumado al valor.">
      <IconoSesion sesion={ctx.sesion} size={10} />{nombreCorto(ctx.sesion)}
      <span className={colorClass(monto)}>{ctx.oculto ? '••••' : montoCard(monto, moneda, { signed: true })}</span>
    </span>
  )
}

function Celda({ children }) {
  return (
    <div
      className="flex-none flex flex-col justify-center items-end px-2.5 text-right"
      style={{ width: ANCHO_COL, scrollSnapAlign: 'end' }}
    >
      {children}
    </div>
  )
}

const LINEA_1 = 'text-[14px] font-medium tabular leading-[1.15]'
const LINEA_2 = 'text-[11px] tabular leading-[1.15] mt-[3px]'

// Un guión cuando la columna no aplica (efectivo, o sin cotización previa).
function Vacio() {
  return <div className={`${LINEA_1} text-ink-3`}>—</div>
}

// La pista de descubrimiento. A 375px se ven el ancla + Valor + P&L, y quedan
// escondidas Hoy, Cantidad y Precio prom. — 307px de tabla a la derecha.
//
// POR QUÉ HACE FALTA UNA PISTA EXPLÍCITA. El recurso normal para anunciar un
// scroll horizontal es dejar asomar la punta de la próxima columna: la de
// Netflix, la del App Store, la del propio Schwab. Acá NO sirve, y se midió:
// de la columna "Hoy" asoman 17px, pero como las celdas van alineadas a la
// DERECHA el contenido se apoya contra el borde lejano y quedan 0px de texto
// visibles en las 5 filas medidas. O sea que el asomo existe y está vacío: se
// lee como "la tabla termina acá", que es exactamente lo contrario de lo que
// tendría que sugerir. La sombra del ancla tampoco alcanza sola sobre #07090C.
//
// Se muestra UNA VEZ y en el PRIMER scroller nada más (hay uno por broker;
// repetirlo ~10 veces sería volver a llenar de cromo la pantalla que venimos
// despejando). Se apaga apenas el usuario desliza CUALQUIER tabla, y no vuelve.
//
// Y sólo si HAY algo escondido de verdad — ver `usaDesbordeHorizontal`: los
// 307px de arriba son a 375px, pero esta pantalla llega hasta 767px y ahí la
// tabla entra entera.
function PistaDeScroll() {
  return (
    <p className="flex items-center justify-end gap-1.5 px-4 pt-2 text-[11px] text-ink-3">
      Deslizá para ver más columnas
      <ArrowRight size={12} strokeWidth={1.75} aria-hidden="true" />
    </p>
  )
}

// ─── El pie TOTAL de cada broker ──────────────────────────────────────────
// Lo que el desktop pone en su <tfoot> (Positions.jsx:2020-2046) más los chips
// del encabezado del broker: invertido, valor y P&L en monto Y porcentaje.
//
// NO es una fila de la tabla, y eso fue una corrección: primero lo hice con la
// geometría de las columnas, y en pesos "Invertido $27.330.405" se pasaba 5px
// del ancla de 118px. Un número recortado es un número que miente. Acá va a lo
// ancho de la pantalla, fuera del scroller, así que se lee entero y sin
// deslizar — que es justo el problema que este pie viene a resolver.
//
// Dos renglones para que entre en 375px con cifras en pesos de 8 dígitos.
function PieDelBroker({ valorUsd, invertidoUsd, pnlUsd, pnlPct, moneda, tcValuacion }) {
  const montoCard = useMontoCard()
  const aMoneda = n => (n == null ? null : moneda === 'ARS' ? n * tcValuacion : n)
  const pnl = aMoneda(pnlUsd)
  return (
    <div className="px-4 py-2.5 bg-bg-1 border-t border-line-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-ink-2 tracking-wide">TOTAL</span>
        <span
          className={`inline-flex items-baseline gap-1.5 font-medium tabular rounded-full px-2 py-0.5 text-[12.5px] ${pnl >= 0 ? 'bg-rendi-pos/10 text-rendi-pos' : 'bg-rendi-neg/10 text-rendi-neg'}`}
          title="P&L no realizado"
        >
          {montoCard(pnl, moneda, { signed: true })}
          <span className="text-[11px] opacity-80">{pctSigned(pnlPct)}</span>
        </span>
      </div>
      <div className="flex items-baseline gap-3 mt-1 text-[11.5px] tabular">
        <span className="text-ink-3">
          Invertido <span className="text-ink-1">{montoCard(aMoneda(invertidoUsd), moneda)}</span>
        </span>
        <span className="text-ink-3">
          Valor <span className="text-ink-1">{montoCard(aMoneda(valorUsd), moneda)}</span>
        </span>
      </div>
    </div>
  )
}

// `conPista` la enciende sólo el primer scroller de la pantalla; `onDeslizar`
// avisa al padre que el gesto ya se descubrió. El umbral de 4px es para que un
// sub-píxel del rebote de `scroll-snap` no cuente como haber deslizado.
const PX_PARA_CONTAR_COMO_DESLIZADO = 4

// EL MISMO umbral decide si la pista se MUESTRA. No es simetría cosmética: es
// lo que vuelve inalcanzable el estado "pista indestructible". `useIsMobile`
// corta en 767px, pero la tabla mide fijo 658px, así que arriba de ~690px de
// viewport ya no desborda — y ahí el aviso decía "deslizá" con las cinco
// columnas a la vista, `onScroll` no podía dispararse nunca, el flag no se
// escribía y volvía en cada recarga, para siempre. Medido en la app a 744px
// (iPad mini vertical, y un Plus/Galaxy en horizontal anda por 736-740):
// clientWidth 712 = scrollWidth 712, scrollLeft máximo alcanzable 0.
// Atando las dos condiciones a la misma medida, si no se puede apagar tampoco
// se muestra.
function usaDesbordeHorizontal(ref, activo) {
  const [desborda, setDesborda] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!activo || !el) { setDesborda(false); return }
    const medir = () => setDesborda(el.scrollWidth - el.clientWidth > PX_PARA_CONTAR_COMO_DESLIZADO)
    medir()
    // Rotar el teléfono o achicar la ventana cambia la respuesta. Sin
    // ResizeObserver (jsdom en los tests) queda la medición del montaje.
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(medir)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, activo])
  return desborda
}

export function PositionsTable({ children, pie = null, conPista = false, onDeslizar }) {
  const scroller = useRef(null)
  const hayColumnasEscondidas = usaDesbordeHorizontal(scroller, conPista)
  // Qué mide la columna que se tocó (hoy, sólo «Var. día»). Va AFUERA del
  // scroller, a lo ancho: un globo adentro quedaría cortado por el scroll de
  // costado, y con una sola fila no tendría alto donde abrirse.
  const [explicada, setExplicada] = useState(null)
  const queMide = COLUMNAS.find(c => c.id === explicada)?.queMide
  return (
    <>
    {queMide && (
      <p role="note" className="mx-4 mb-2 px-3 py-2 rounded-lg bg-bg-2/60 text-[12px] leading-snug text-ink-1">
        <span className="font-semibold text-ink-0">{COLUMNAS.find(c => c.id === explicada).label}:</span> {queMide}
      </p>
    )}
    <div
      ref={scroller}
      className="overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      // scrollPaddingRight = el ancho del botón de acciones, que es `sticky
      // right-0` y OPACO: cada punto de snap alinea el borde derecho de una
      // columna con el del scrollport, que es exactamente donde vive el botón,
      // así que tapaba los últimos 27px de la cifra recién traída a la vista —
      // los dígitos menos significativos, en TODA posición de reposo y para
      // toda fila, con par o sin par. Con el padding, el snap deja la columna
      // completa a la vista.
      style={{ scrollSnapType: 'x proximity', WebkitOverflowScrolling: 'touch', scrollPaddingRight: 37 }}
      onScroll={e => {
        if (e.currentTarget.scrollLeft > PX_PARA_CONTAR_COMO_DESLIZADO) onDeslizar?.()
      }}
    >
      <div className="w-max min-w-full">
        {/* Encabezado: scrollea CON el contenido, como en Schwab. Fijarlo arriba
            sumaría otra capa sticky a una pantalla de la que venimos sacando
            cromo. */}
        <div className="flex items-stretch w-max border-b border-line-2">
          <div
            className="sticky left-0 z-[2] flex-none bg-bg-0 flex items-end gap-2 pb-2 pr-2 text-[11.5px] font-medium tracking-wide text-ink-2"
            style={{ width: ANCHO_ANCLA }}
          >
            <span className="w-[3px] flex-none" aria-hidden="true" />
            <span>Activo</span>
          </div>
          {COLUMNAS.map(c => (
            <div
              key={c.id}
              className="flex-none flex items-end justify-end px-2.5 pb-2 text-[11.5px] font-medium tracking-wide text-ink-2"
              style={{ width: ANCHO_COL, scrollSnapAlign: 'end' }}
            >
              {c.queMide ? (
                <button type="button" aria-expanded={explicada === c.id}
                  aria-label={`${c.label}: qué mide`}
                  onClick={() => setExplicada(e => (e === c.id ? null : c.id))}
                  className={`${AREA_TOCABLE} inline-flex items-center gap-1 font-medium tracking-wide text-ink-2`}>
                  {c.label}
                  <HelpCircle size={11} strokeWidth={1.75} className="text-ink-3" aria-hidden="true" />
                </button>
              ) : c.label}
            </div>
          ))}
        </div>
        {children}
      </div>
    </div>
    {conPista && hayColumnasEscondidas && <PistaDeScroll />}
    {pie}
    </>
  )
}

// ─── Row ──────────────────────────────────────────────────────────────────
// Una fila de 72px: el ancla de 118px (barrita de color + logo + ticker +
// "broker · N lotes") y las cinco columnas de 108px que se deslizan.
//
// 72px es el intermedio: entran 7 posiciones en pantalla con el ticker a 13,5px
// y su contexto a 10px. La card anterior medía 164px y entraban dos.
//
// La barrita de color es la dirección del DÍA — verde, roja, o apagada cuando
// no hay cotización. Se lee sin leer.
//
// ACCIONES: antes se revelaban swipeando a la izquierda (SwipeRow). El swipe
// horizontal ahora es del scroll de columnas, y además el wrapper de SwipeRow
// rompía el `position:sticky` del ancla (ver la nota de geometría arriba). Las
// mismas acciones, sin perder ninguna, se abren con PULSACIÓN LARGA sobre la
// fila. El tap corto sigue navegando al detalle, como antes.
//
// Componente MEMOIZADO — props (p + callbacks) son estables entre renders
// porque los callbacks se definen en el padre con closure sobre el state.

// Pulsación larga que no pelea con el scroll: si el dedo se mueve más de 8px
// (está deslizando columnas) o se levanta antes, no dispara.
const MS_PULSACION = 450
const TOLERANCIA_PX = 8

const PositionRow = memo(function PositionRow({ p, brokerDe, enCuentaUnificada = false, displayCurrency = 'USD', tcValuacion = 1, totalCuenta = null, nombreCuenta = null,
  onSell, onMove, onBuy, onAlert, onCashFlow, onConvert, onBondCashflow, onEditPos, onEditGroup, onDeletePos, onToggleTicker }) {
  const montoCard = useMontoCard()
  // El broker de LA FILA, no el de la sección: en una cuenta unificada conviven
  // la pata en pesos y la pata en dólares, y de cuál sea depende si el efectivo
  // ofrece "Comprar USD" o "Vender USD a ARS". Espeja `_brokerDe(p.broker)` del
  // escritorio.
  const brokerDeLaFila = brokerDe?.(p.broker)
  // "Analizar" le pregunta a Rendi por esta posición y la respuesta cae en el
  // acompañante flotante. Antes abría un panel lateral (ver AnalyzeButton).
  const { analizar } = useVoz()
  // La lectura técnica de la fila (tendencia y RSI), del contexto que llena la página.
  const tecnica = useLecturaDeFila(p)

  // El MONTO del P&L sigue al toggle global, como el desktop
  // (Positions.jsx:979: `const basePnl = isARS ? c.pnlArs : c.pnl`). Antes iba
  // en la moneda del BROKER (`pnlLocal`), así que con el toggle en pesos un
  // broker USD seguía mostrando dólares.
  // El PORCENTAJE sale de la MISMA moneda que el monto (ver pctEnVista), igual
  // que el desktop desde 932bebfc. Hasta el 21/10 acá se dejaba el % nominal en
  // pesos también con la vista en dólares, y el comentario decía que así lo
  // hacía el desktop — no era cierto: GGAL salía "−$133 · +13,4 %" en el
  // celular y "−USD 132,56 · −16,4 %" en la compu, la misma posición.
  // En la fila que fusiona las dos monedas, `aggregateMobile` fuerza isAR=false y
  // manda el PORCENTAJE a la base display (pnlUsd/investedUsd, ruteada por
  // tc_compra). Si el MONTO siguiera saliendo de `pnlUsdToday` (base HOY), en la
  // misma celda quedarían un monto y un % que no se corresponden — y encima
  // desktop dibuja el ruteado. Con una sola moneda no cambia nada.
  const pnlDisplay = displayCurrency === 'ARS'
    ? ((p._multiCcy ? p.pnlUsd : p.pnlUsdToday) * tcValuacion)
    : p.pnlUsd
  const pnlPctDisplay = pctEnVista(p, displayCurrency)
  const [accionesAbiertas, setAccionesAbiertas] = useState(false)
  // Selector de pata para la fila que junta las dos monedas de la cuenta:
  // 'sell' | 'edit' | null. Desktop abre un modal con lo mismo.
  const [pataPara, setPataPara] = useState(null)
  // Propio: `navigate` vive en PositionsMobile y este componente es hermano,
  // no hijo — sin este hook, tocar la fila tiraba ReferenceError y el detalle
  // mobile era inalcanzable.
  const navigate = useNavigate()

  // Las patas de una fila fusionada, agrupadas por (broker, MONEDA).
  //
  // Por la MONEDA además del broker, y no sólo por el broker: un mismo broker
  // puede tener lotes en las dos —es lo que produce el importador de Balanz— y
  // agrupando sólo por nombre esos dos volvían a caer en el mismo renglón, que
  // es justo lo que la pantalla está tratando de separar. La moneda la resuelve
  // `sellCurrency`, la misma que decide en qué moneda se registra una venta.
  const patasDeLaFila = (() => {
    if (!p._multiBroker && !p._multiCcy) return []
    const m = new Map()
    for (const l of (p._lots || [])) {
      const k = `${l.broker}\u0000${sellCurrency(l, brokerDe?.(l.broker))}`
      if (!m.has(k)) m.set(k, [])
      m.get(k).push(l)
    }
    // La moneda viaja con la pata: rotular por `lots[0].isAR` (la moneda del
    // BROKER) decía "En dólares" sobre un lote en pesos alojado en la pata USD.
    return [...m.values()].map(lots => ({
      broker: lots[0].broker, lots,
      moneda: sellCurrency(lots[0], brokerDe?.(lots[0].broker)),
    }))
  })()

  // Los ítems del menú los decide `buildPositionActions`, el mismo que usa la
  // pantalla grande (utils/positionActions.js). Antes esta lista estaba escrita
  // a mano acá y se había quedado en cuatro opciones — sin "Agregar compra",
  // sin "Crear alerta", sin cupón/amortización de bonos y sin "Comprar USD".
  //
  // Lo que SÍ es propio del teléfono son dos desvíos, y por eso se resuelven
  // envolviendo los callbacks en vez de bifurcando el builder:
  //   · la fila que fusiona las dos monedas de la cuenta abre antes un selector
  //     de PATA (en escritorio eso lo resuelve un modal aparte);
  //   · "Analizar" existe sólo acá — la pantalla grande tiene su botón ✦ al lado
  //     de la fila.
  const actions = buildPositionActions(p, {
    onAnalyze: () => {
      track('ai_analyze_opened', { source: 'mobile_row', asset: p.asset })
      // Lo mismo que el ✦ de la fila en la compu (InlineAIButton). Llamaba a
      // `setAiOpen`, que no existe desde que el análisis pasó a la burbuja de
      // Rendi (fa024075): tocar "Analizar" en el celular no hacía nada.
      analizar({ screen: 'position', params: { asset: p.asset, broker: p.broker } })
    },
    onBuy: onBuy && (pos => {
      track('mobile_row_action', { code: 'buy', asset: p.asset })
      onBuy(pos)
    }),
    onSell: onSell && (pos => {
      track('mobile_row_action', { code: 'sell', asset: p.asset })
      // Directo a `onSell`: la venta ya pregunta pesos o dólares cuando la fila
      // junta las dos (opcionesDeVenta), y si es UNA moneda en dos patas va
      // directo — el servidor busca los lotes en toda la cuenta. El selector de
      // patas de abajo queda sólo para EDITAR.
      onSell(pos)
    }),
    // Igual que vender: directo a la página, que pregunta pesos o dólares cuando
    // la fila junta las dos (con los lotes de ESTA fila, `p._lots || [p]`).
    onMove: onMove && (pos => {
      track('mobile_row_action', { code: 'move', asset: p.asset })
      onMove(pos)
    }),
    onAlert,
    onEdit: onEditPos && (pos => {
      track('mobile_row_action', { code: pos.is_cash ? 'edit_cash' : 'edit', asset: pos.asset })
      onEditPos(pos)
    }),
    // Fila agregada: "Editar posición" baja los cambios a TODOS los lotes del
    // ticker (PATCH /positions/group), no a un id — el agregado es sintético y
    // su `id` es la string 'agg:…'. Cuando la fila junta dos patas no hay un
    // grupo único al que mandarlo, así que primero se elige la pata: es la
    // unidad que el usuario reconoce ("la parte en pesos") y el mismo criterio
    // que escritorio (`openEditGroup`, que corta con `_multiBroker || _multiCcy`).
    onEditGroup: (filaSinUnaPata(p) ? (() => setPataPara('edit')) : onEditGroup),
    onDelete: onDeletePos && (pos => {
      track('mobile_row_action', { code: pos.is_cash ? 'delete_cash' : 'delete', asset: pos.asset })
      onDeletePos(pos)
    }),
    onCashFlow: onCashFlow && ((pos, dir) => {
      track('mobile_row_action', { code: dir === 'deposit' ? 'cash_deposit' : 'cash_withdraw', broker: pos.broker })
      onCashFlow(pos, dir)
    }),
    onConvert,
    onBondCashflow,
    onToggleLots: onToggleTicker && (pos => {
      track('mobile_row_action', { code: pos._expanded ? 'collapse_lots' : 'edit_expand', asset: pos.asset })
      onToggleTicker(tickerKey(pos))
    }),
  }, {
    broker: brokerDeLaFila,
    isAgg: !!p._isAgg,
    isBond: !p.is_cash && isBondPosition(p),
    lotCount: (p._lots || []).length,
    expanded: !!p._expanded,
  })

  const irAlDetalle = (p._isLot || p.is_cash)
    ? () => navigate(p.id ? `/posiciones/${p.id}` : '/posiciones')
    : () => navigate(`/activo/${encodeURIComponent(p.asset)}`)

  // — Pulsación larga —
  const temporizador = useRef(null)
  const origen = useRef([0, 0])
  const yaDisparo = useRef(false)
  function cancelar() {
    if (temporizador.current) { clearTimeout(temporizador.current); temporizador.current = null }
  }
  function alPresionar(e) {
    if (!actions.length) return
    yaDisparo.current = false
    origen.current = [e.clientX, e.clientY]
    cancelar()
    temporizador.current = setTimeout(() => {
      yaDisparo.current = true
      setAccionesAbiertas(true)
    }, MS_PULSACION)
  }
  function alMover(e) {
    // Si el dedo se movió, está deslizando las columnas (o scrolleando la
    // lista): no es una pulsación.
    if (Math.abs(e.clientX - origen.current[0]) > TOLERANCIA_PX
      || Math.abs(e.clientY - origen.current[1]) > TOLERANCIA_PX) cancelar()
  }
  function alSoltar() { cancelar() }
  function alTocar() {
    // El click que sigue a una pulsación larga NO debe navegar además de abrir
    // las acciones.
    if (yaDisparo.current) { yaDisparo.current = false; return }
    irAlDetalle()
  }

  // La barrita: dirección del día. Apagada si no hay cotización (o es efectivo),
  // que es distinto de "no se movió".
  const barra = (p.is_cash || p.dayVarPct == null) ? 'bg-line-2'
    : p.dayVarPct > 0 ? 'bg-rendi-pos'
    : p.dayVarPct < 0 ? 'bg-rendi-neg'
    : 'bg-line-2'

  const valorDisp = displayCurrency === 'ARS' ? p.valueUsd * tcValuacion : p.valueUsd
  const dayDisp = p.dayVarUsd == null ? null
    : displayCurrency === 'ARS' ? p.dayVarUsd * tcValuacion : p.dayVarUsd
  // En pesos, el promedio en pesos que se pagó; sólo si no lo hay (costo en
  // dólares, otra moneda) se deriva del de USD. Mismo criterio que el desktop.
  const avgDisp = displayCurrency === 'ARS'
    ? (p.avgPriceArs ?? (p.avgPriceUsd != null ? p.avgPriceUsd * tcValuacion : null))
    : p.avgPriceUsd

  // La línea de contexto del ancla. Para un LOTE va la fecha de compra, que es
  // lo único que lo distingue de sus hermanos. Se corta la fecha a mano en vez
  // de parsearla: `entry_date` llega a veces con 'T' y a veces con espacio.
  const fecha = String(p.entry_date || '').slice(0, 10).split('-').reverse().join('/')
  const monedaDeLote = p.isAR ? 'ARS' : 'USD'
  // Dentro de una cuenta unificada el broker es SIEMPRE el mismo, así que
  // repetirlo en cada subtítulo no informa nada — y encima lo hacía de tres
  // formas distintas ("Cocos · USD", "Cocos" a secas donde ARS había que
  // deducirlo, y nada en las fusionadas). La moneda pasa a un chip en TODAS las
  // filas, como en desktop, y el subtítulo se queda con lo que sí varía.
  // En un bono el renglón dice cuándo cobrás — lo que la zona "Renta Fija"
  // mostraba en su card, ahora que el bono es una fila más.
  // Dos excepciones, y las dos son para NO tapar información que ya estaba:
  //   • un LOTE: lo único que lo distingue de sus hermanos es la fecha;
  //   • una fila AGRUPADA: acá el "N lotes" es el ÚNICO aviso de que esa fila
  //     junta varias compras (a diferencia de escritorio, que tiene un botón
  //     aparte). Poniendo el bono encima, un AL30 comprado dos veces se veía
  //     como una compra sola. El vencimiento se ve igual tocando la fila.
  const delBono = (p._isLot || p._isAgg || p._multiBroker)
    ? null
    : lineaDelBono(p, undefined, { compacta: true })
  const contexto = p.is_cash ? 'Efectivo'
    : delBono ? delBono
    : p._multiBroker ? `${p._lotCount} lotes`
    : p._isAgg ? (enCuentaUnificada ? `${p._lotCount} lotes` : `${p.broker} · ${p._lotCount} lotes`)
    : p._isLot ? `${(enCuentaUnificada || p._enFusion) ? monedaDeLote : p.broker} · ${fecha || 'lote'}`
    : (enCuentaUnificada ? (fecha || '') : p.broker)

  return (
    <>
    <div
      role="button"
      tabIndex={0}
      onClick={alTocar}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); irAlDetalle() } }}
      onPointerDown={alPresionar}
      onPointerMove={alMover}
      onPointerUp={alSoltar}
      onPointerCancel={alSoltar}
      onContextMenu={e => e.preventDefault()}
      className={`group flex items-stretch w-max min-h-[72px] border-b border-line/70 cursor-pointer active:bg-bg-1 ${p._isLot ? 'opacity-80' : ''}`}
      style={{ touchAction: 'pan-x pan-y' }}
    >
      {/* El ancla. `bg-bg-0` OPACO a propósito: es lo que tapa las columnas que
          pasan por debajo. La sombra del borde derecho es la señal de que hay
          contenido escondido. */}
      <div
        className="sticky left-0 z-[2] flex-none bg-bg-0 group-active:bg-bg-1 flex items-center gap-2 pr-2 [box-shadow:8px_0_10px_-8px_rgba(0,0,0,0.85)]"
        style={{ width: ANCHO_ANCLA }}
      >
        <span className={`w-[3px] self-stretch flex-none rounded-r ${barra}`} aria-hidden="true" />
        <AssetLogo asset={cashAssetLabel(p)} isCash={!!p.is_cash} size={p._isLot ? 22 : 26} />
        <div className="min-w-0">
          <div className="text-[13.5px] font-semibold text-ink-0 leading-[1.15] truncate">
            {/* cashAssetLabel: el efectivo del sub-broker dólar de un broker AR se
                guarda como 'USDT' (centinela interno) pero son dólares reales. */}
            <span className="inline-flex items-center gap-1 min-w-0">
              <span className="truncate">{p.is_cash ? cashAssetLabel(p) : fciLabel(p.asset)}</span>
              {/* La moneda, en la pastilla corta ("$", "US$", "$ y US$") de
                  EtiquetaFila: el ancla mide 118px y tiene `truncate`, así que
                  va UNA sola etiqueta — dos dejaban la segunda cortada fuera de
                  la vista y la fila se leía como de una sola moneda. */}
              {enCuentaUnificada && !p.is_cash && !p._isLot && (
                <EtiquetaMoneda corta className="text-[10px]"
                  moneda={p._multiBroker ? 'AMBAS' : (p.isAR ? 'ARS' : 'USD')} />
              )}
            </span>
          </div>
          <div className="text-[10px] text-ink-3 leading-[1.15] mt-[2px] truncate">{contexto}</div>
        </div>
      </div>

      {/* Valor */}
      <Celda>
        <div className={`${LINEA_1} text-ink-0`}>
          <FlashValue value={p.valueUsd}>{montoCard(valorDisp, displayCurrency)}</FlashValue>
        </div>
        {!p.is_cash && !p.priceTrusted && (
          <div className={`${LINEA_2} text-ink-3`}>al costo</div>
        )}
        {/* Peso dentro de su broker: fila ÷ el total COMPLETO de su tarjeta
            (sin el buscador). No en las filas de lote: su fila agregada ya lo
            muestra, y sumarlas contaría la misma plata dos veces. */}
        {!p._isLot && <PesoEnCartera valor={p.valueUsd} total={totalCuenta} nombre={nombreCuenta} />}
        <FdhDeLaFila p={p} moneda={displayCurrency} />
      </Celda>

      {/* P&L — el monto y el % están en la MISMA moneda (pctEnVista), así que
          tienen el mismo signo. Se siguen coloreando cada uno por su número. */}
      <Celda>
        {p.is_cash ? <Vacio /> : !p.priceTrusted ? (
          /* Sin cotización el valor ES el costo y el P&L es 0 por construcción.
             Publicar "+0,0%" se lee como "no ganaste" cuando lo que pasa es
             "no sé cuánto vale". */
          <div className={`${LINEA_2} text-ink-3`}>sin cotización</div>
        ) : (
          <>
            <div className={`${LINEA_1} ${colorClass(pnlDisplay)}`}>
              {montoCard(pnlDisplay, displayCurrency, { signed: true })}
            </div>
            <div className={`${LINEA_2} ${colorClass(pnlPctDisplay)}`}>{pctSigned(pnlPctDisplay)}</div>
          </>
        )}
      </Celda>

      {/* Hoy */}
      <Celda>
        {(p.is_cash || p.dayVarPct == null || dayDisp == null) ? <Vacio /> : (
          <>
            <div className={`${LINEA_1} ${colorClass(dayDisp)}`}>
              {montoCard(dayDisp, displayCurrency, { signed: true })}
            </div>
            <div className={`${LINEA_2} ${colorClass(p.dayVarPct)}`}>{pctSigned(p.dayVarPct)}</div>
          </>
        )}
      </Celda>

      {/* Cantidad */}
      <Celda>
        {p.is_cash ? <Vacio /> : (
          <>
            <div className={`${LINEA_1} text-ink-0`}>{formatQty(p.quantity)}</div>
            <div className={`${LINEA_2} text-ink-3`}>{unidadDe(p)}</div>
          </>
        )}
      </Celda>

      {/* Precio prom. */}
      <Celda>
        {(p.is_cash || avgDisp == null) ? <Vacio /> : (
          <div className={`${LINEA_1} text-ink-0`}>{precioCard(avgDisp, displayCurrency)}</div>
        )}
      </Celda>

      {/* Tendencia de fondo e impulso (RSI): las mismas celdas que la compu. El
          lote de una fila abierta no las repite. */}
      <Celda>
        {(p.is_cash || p._isLot) ? <Vacio /> : tecnica.estado === 'cargando' ? (
          <div className={`${LINEA_1} text-ink-3`}>…</div>
        ) : tecnica.estado === 'error' ? <Vacio /> : (
          <>
            <TendenciaChip x={tecnica.x} p={p} className="text-[11.5px]" />
            <FuerzaRsi x={tecnica.x} sinGuion className="mt-[5px]" />
          </>
        )}
      </Celda>

      {/* Acciones. La pulsación larga sigue funcionando y abre lo mismo, pero
          nadie la descubre sola: sin un botón visible, editar y vender eran
          invisibles en el teléfono. Va STICKY a la derecha —no al final de la
          fila— porque las columnas scrollean y "el final" está fuera de
          pantalla hasta deslizar. */}
      {!!actions.length && (
        <div className="sticky right-0 z-[2] flex-none flex items-center bg-bg-0 pl-1 pr-1">
          <button
            type="button"
            onClick={e => { e.stopPropagation(); setAccionesAbiertas(true) }}
            className="p-2 -mr-1 rounded-full text-ink-3 active:bg-bg-2 active:text-ink-0 transition-colors"
            aria-label={`Acciones de ${p.is_cash ? cashAssetLabel(p) : p.asset}`}
          >
            <MoreVertical size={17} strokeWidth={1.75} />
          </button>
        </div>
      )}
    </div>

    {/* Las acciones de la fila, por pulsación larga. Son las MISMAS que revelaba
        el swipe: no se perdió ninguna. */}
    {accionesAbiertas && (
      <BottomSheet
        open
        onClose={() => setAccionesAbiertas(false)}
        title={p.is_cash ? cashAssetLabel(p) : fciLabel(p.asset)}
        eyebrow={contexto}
      >
        <div className="px-4 pb-4 space-y-1">
          {actions.map((a, i) => {
            // El builder compartido intercala separadores (el popover de la
            // pantalla grande los dibuja como línea); acá son un respiro.
            if (a.divider) return <div key={`sep-${i}`} className="my-1 border-t border-line/50" />
            const Icon = a.icon
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => { setAccionesAbiertas(false); a.onClick() }}
                className={`w-full flex items-center gap-3 px-3 py-3 rounded text-[15px] font-medium text-left active:bg-bg-2 transition-colors ${TONO_ACCION[a.tone] || 'text-ink-0'}`}
              >
                {Icon && <Icon size={17} strokeWidth={1.75} />}
                {a.label}
              </button>
            )
          })}
        </div>
      </BottomSheet>
    )}

    {pataPara && (
      <BottomSheet
        open
        onClose={() => setPataPara(null)}
        title={fciLabel(p.asset)}
        eyebrow="¿Cuál editás?"
      >
        <div className="px-4 pb-4 space-y-1">
          <p className="text-[13px] text-ink-3 leading-relaxed pb-1">
            Tenés este activo comprado en las dos monedas de la cuenta. Cada una
            tiene su propio precio de compra y su tipo de cambio.
          </p>
          {patasDeLaFila.map(({ broker, lots, moneda }) => {
            const qty = lots.reduce((t, l) => t + (l.quantity || 0), 0)
            const esArs = moneda === 'ARS'
            return (
              <button
                key={`${broker}:${moneda}`}
                type="button"
                onClick={() => {
                  setPataPara(null)
                  if (lots.length === 1) {
                    onEditPos?.(lots[0])
                  } else {
                    // EDITAR sí se despliega: cada lote tiene su propio precio
                    // de compra y su fecha, y no hay una edición única que los
                    // cubra. Es el mismo criterio que la fila agregada normal.
                    onToggleTicker?.(tickerKey(p))
                  }
                }}
                className="w-full flex items-center justify-between gap-3 px-3 py-3 rounded text-left active:bg-bg-2 transition-colors"
              >
                <span className="min-w-0">
                  <span className="block text-[15px] font-medium text-ink-0">
                    {esArs ? 'En pesos' : 'En dólares'}
                  </span>
                  <span className="block text-[12.5px] text-ink-3">
                    {qty} unidades · {lots.length} {lots.length === 1 ? 'lote' : 'lotes'}
                  </span>
                </span>
                <ArrowRight size={16} strokeWidth={1.75} className="text-ink-3 flex-none" />
              </button>
            )
          })}
        </div>
      </BottomSheet>
    )}

    </>
  )
})

// El tono ya no pinta un botón de fondo entero (como en el swipe) sino el texto
// y el ícono de una fila del sheet.
const TONO_ACCION = {
  pos: 'text-rendi-pos',
  neg: 'text-rendi-neg',
  warn: 'text-rendi-warn',
  accent: 'text-ink-0',
  neutral: 'text-ink-0',
}

// Monto de card: sin abreviar y SIN el código de moneda. El código lo dice el
// segmentado del header y la línea del valor; repetirlo en cada chip es lo que
// hacía que "+$1.794.240 ARS" no entrara y se cortara en "+$1.794.240 A…".
// `currency` ya no decide el formato de los separadores —se escriben siempre a
// la argentina, ver LOCALE en utils/format— pero sigue en la firma porque el
// tercer argumento (`{ signed }`) se correría de posición. No volver a usarlo
// para ramificar el idioma del número.
function montoCardRaw(n, currency, { signed = false } = {}) {
  if (n == null || isNaN(n)) return '—'
  const abs = Math.abs(n)
  const body = abs.toLocaleString(LOCALE, { maximumFractionDigits: 0 })
  const sign = signed ? (n > 0 ? '+' : n < 0 ? '−' : '') : (n < 0 ? '−' : '')
  return `${sign}$${body}`
}

function formatQty(q) {
  if (q == null || isNaN(q)) return '—'
  if (Math.abs(q) >= 1000) return Math.round(q).toLocaleString(LOCALE)
  // maximumFractionDigits sin minimum = el mismo "sacá los ceros de atrás" que
  // hacía el .replace(/\.00$/), pero con la coma decimal que corresponde.
  if (Math.abs(q) >= 1) return q.toLocaleString(LOCALE, { maximumFractionDigits: 2 })
  return q.toLocaleString(LOCALE, { minimumFractionDigits: 4, maximumFractionDigits: 4 })
}

// «Ocultar saldos»: cada monto de la Cartera del celular pasa por acá. Lo pide
// cada componente que dibuja plata (también las filas, que están en `memo`: al
// pedirlo se redibujan cuando cambia el ojito). Antes esta pantalla sólo lo
// miraba para el «si abriera así»: con el ojito prendido se veían el total, lo
// invertido, lo ganado y cada posición (30/10). Precios, cantidades y % quedan.
function useMontoCard() {
  const { hidden } = usePrivacy()
  return (n, currency, opts) => (hidden ? OCULTO : montoCardRaw(n, currency, opts))
}

// El PRECIO sí lleva decimales: `montoCard` redondea a entero (sirve para un
// valor de cartera, no para un precio unitario — un CEDEAR a US$14,37 se
// mostraría "US$14").
function precioCard(n, currency) {  // `currency` idem montoCard: no ramifica el idioma
  if (n == null || isNaN(n)) return '—'
  const abs = Math.abs(n)
  // Precios chicos (cripto, un bono per-1) necesitan más resolución que una
  // acción; sin esto una posición a US$0,0043 se lee "$0,00".
  const dec = abs >= 1000 ? 0 : abs >= 1 ? 2 : 4
  const body = abs.toLocaleString(LOCALE, { minimumFractionDigits: dec, maximumFractionDigits: dec })
  return `${n < 0 ? '−' : ''}$${body}`
}

// La unidad en la que se cuenta la posición. Un FCI tiene cuotapartes y un bono
// valor nominal; llamarlos "unidades" a los tres es lo que hacía la fila vieja.
function unidadDe(p) {
  if (isFciSym(p.asset)) return 'cuotapartes'
  if (isBondPosition(p)) return 'nominales'
  return 'unidades'
}

// Precio promedio en USD — ESPEJO del desktop (Positions.jsx:1864 y :2106-2109).
// Vive a nivel de módulo porque lo necesitan DOS lugares con el mismo criterio:
// el memo por-lote y la fila agregada por ticker (que promedia sobre `_lots`,
// no sobre el primer lote).
function avgPriceUsdDe(p, isAR, tcValuacion, tcCedear, costBasis, cripto) {
  if (!p || p.is_cash || !(p.quantity > 0)) return null
  if (isAR) return avgCostUsdPerUnit(p, tcValuacion, costBasis, true, cripto)
  const lotes = (p._lots && p._lots.length) ? p._lots : [p]
  if (lotes.some(l => costInPesos(l))) return avgCostUsdPerUnit(p, tcCedear, costBasis, false)
  return p.buy_price ?? (p.invested ? p.invested / p.quantity : null)
}



// ─── ActionsSheet ───────────────────────────────────────────────────────────
// Bottom sheet con los 4 atajos del header desktop. Se monta condicionalmente
// desde el render principal. Cada item dispara el handler que le corresponde
// y luego se cierra. Para Exportar CSV usa el endpoint /api/export/positions.csv
// con feature-gate de Plus/Pro (mismo que ExportCsvButton).
function ActionsSheet({ onClose, positions, brokers, onBuy, onSell, onCash }) {
  // Para Exportar CSV reusamos la lógica de ExportCsvButton inline (no podemos
  // usar el componente directamente porque queremos integrar el flow del
  // sheet). Mismo behavior: blob download + filename amistoso + fallback
  // upgrade modal si el user es Free.
  const [exporting, setExporting] = useState(false)
  // El 403 del backend tal cual: `{ error, upgrade: { target_tier, benefits } }`.
  const [bloqueo, setBloqueo] = useState(null)
  // usePlanFeatures vive en el outer (hooks pueden romper si los importamos
  // acá doble). Para mantener el componente simple, no chequeamos pre-flight
  // — el backend responde 403 si Free y caemos al upgrade modal.

  async function handleExport() {
    if (exporting) return
    track('export_csv_downloaded', { resource: 'positions', source: 'mobile_actions_sheet' })
    setExporting(true)
    try {
      const blob = await api.getBlob('/export/positions.csv')
      const filename = `rendi_posiciones_${hoyISO()}.csv`
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      onClose()
    } catch (ex) {
      const detail = ex?.status === 403 ? ex?.payload?.detail : null
      if (detail?.upgrade) {
        track('feature_blocked_clicked', { feature: 'export.csv', source: 'mobile_actions_sheet' })
        // La lista la arma el backend (billing/plan_textos). Acá se abría el
        // modal SIN ella, y el modal caía en la del Pro escrita a mano.
        setBloqueo(detail)
      } else {
        console.error('Export CSV failed:', ex)
        alert('No pudimos generar el CSV. Probá de nuevo.')
      }
    } finally {
      setExporting(false)
    }
  }

  const sellableCount = positions.filter(p => !p.is_cash).length
  const brokerCount = brokers.length

  const items = [
    {
      id: 'buy',
      icon: <Plus size={20} strokeWidth={2} />,
      label: 'Registrar compra',
      sub: 'Nueva posición en algún broker',
      onClick: onBuy,
      primary: true,
    },
    {
      id: 'sell',
      icon: <TrendingDown size={20} strokeWidth={2} />,
      label: 'Registrar venta',
      sub: sellableCount === 0
        ? 'Sin posiciones para vender todavía'
        : sellableCount === 1
          ? 'Vender tu única posición'
          : `Elegir entre ${sellableCount} posiciones`,
      onClick: onSell,
      disabled: sellableCount === 0,
    },
    {
      id: 'cash',
      icon: <Wallet size={20} strokeWidth={2} />,
      label: 'Cash · depósito / retiro',
      sub: brokerCount === 0 ? 'Agregá un broker primero' : 'Modificar saldo en alguno de tus brokers',
      onClick: onCash,
      disabled: brokerCount === 0,
    },
    {
      id: 'export',
      icon: <Download size={20} strokeWidth={2} />,
      label: exporting ? 'Exportando…' : 'Exportar CSV',
      sub: 'Bajá todas tus posiciones para tu contador',
      onClick: handleExport,
      disabled: exporting,
    },
  ]

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end"
        onClick={onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full bg-bg-1 border-t border-line rounded-t-2xl px-4 pt-4 pb-8 max-h-[85vh] overflow-y-auto"
        >
          {/* Handle visual estilo bottom sheet iOS */}
          <div className="w-10 h-1 bg-ink-3/40 rounded-full mx-auto mb-4" aria-hidden="true" />

          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-ink-0">Acciones rápidas</h2>
            <button
              onClick={onClose}
              className="p-1.5 rounded-md text-ink-3 hover:text-ink-0 hover:bg-bg-2 transition-colors"
              aria-label="Cerrar"
            >
              <X size={16} strokeWidth={2} />
            </button>
          </div>

          <div className="space-y-2">
            {items.map((it) => (
              <button
                key={it.id}
                type="button"
                disabled={it.disabled}
                onClick={it.onClick}
                className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-lg border transition-colors ${
                  it.disabled
                    ? 'border-line/40 bg-bg-2/50 opacity-60 cursor-not-allowed'
                    : it.primary
                      ? 'border-data-violet/50 bg-data-violet/10 hover:bg-data-violet/20 active:bg-data-violet/25'
                      : 'border-line bg-bg-2 hover:bg-bg-3 active:bg-bg-3'
                }`}
              >
                <span className={`flex-shrink-0 w-10 h-10 rounded-full flex items-center justify-center ${
                  it.primary ? 'bg-data-violet/20 text-data-violet' : 'bg-bg-3 text-ink-1'
                }`}>
                  {it.icon}
                </span>
                <div className="flex-1 text-left min-w-0">
                  <p className={`text-sm font-medium ${it.primary ? 'text-data-violet' : 'text-ink-0'}`}>
                    {it.label}
                  </p>
                  <p className="text-xs text-ink-3 mt-0.5">{it.sub}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {bloqueo && (
        <UpgradeModal
          targetTier={bloqueo.upgrade.target_tier}
          message={bloqueo.error}
          feature="export.csv"
          source="mobile_actions_sheet"
          benefits={bloqueo.upgrade.benefits}
          onClose={() => setBloqueo(null)}
        />
      )}
    </>
  )
}

