import { useEffect, useMemo, useState, useRef, Fragment } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Plus, ChevronDown, ChevronUp, Wallet, TrendingUp, TrendingDown, Layers as LayersIcon, Rows3 as RowsIcon, Search, X, Eye, EyeOff, HelpCircle } from 'lucide-react'
import ActionMenu from '../components/ActionMenu'
import Modal from '../components/Modal'
import TickerSearch from '../components/TickerSearch'
import DateInput from '../components/DateInput'
import { useFxHistory } from '../hooks/useFxHistory'
import { useToast } from '../components/Toast'
import AssetLogo from '../components/AssetLogo'
import AddPositionFlow from '../components/AddPositionFlow'
import PlazosFijosGroup from '../components/PlazosFijosGroup'
import FuturosGroup from '../components/FuturosGroup'
import PosicionesArchivadas from '../components/PosicionesArchivadas'
import { filasDeLaTarjeta } from '../utils/tarjetaBroker'
import { lineaDelBono } from '../utils/lineaDelBono'
import { bondSummaryDeLaFila } from '../utils/bondSummaryMerge'
import { filaSinUnaPata } from '../utils/filaFusionada'
import { groupBrokersIntoAccounts, flattenAccounts, brokerLegLabel } from '../utils/brokerAccounts'
import { admiteDosMonedas, brokersParaElegir, formularioDeCaja, cuentaDe } from '../utils/pataDeLaMoneda'
import { precioCedearEnDolares } from '../utils/opcionesCedear'
import { opcionesDeVenta, lotesDeLaVenta, etiquetaDeVenta, vistaPreviaDeLaVenta } from '../utils/opcionesDeVenta'
import PfFormModal from '../components/PfFormModal'
import BondCashflowModal from '../components/BondCashflowModal'
import CuponesPorCobrar from '../components/CuponesPorCobrar'
import DividendosPorCobrar from '../components/DividendosPorCobrar'
import RecalculoDeCartera from '../components/RecalculoDeCartera'
import { useRecalculoDeCartera } from '../hooks/useRecalculoDeCartera'
import NumeroQueCambia from '../components/NumeroQueCambia'
import SplitRatioBanner from '../components/SplitRatioBanner'
import { isBondPosition, CATEGORY_ASSET_TYPE } from '../utils/tickers'
import { tipoDeLaEleccion, avisoDeCambioDeTipo, monedaAlCambiarDeTipo } from '../utils/cambioDeTipo'
import { buildPositionActions } from '../utils/positionActions'
import { useMoverDeBroker } from '../hooks/useMoverDeBroker'
import { puedeMoverse } from '../utils/moverDeBroker'
import CashFlowModal from '../components/cash/CashFlowModal'
import CashMenuModal from '../components/cash/CashMenuModal'
import ConvertMenuModal from '../components/cash/ConvertMenuModal'
import { accionDelPedido, cajasParaConvertir } from '../utils/registrar'
import { rutaParaImportar } from '../utils/navegacion'
import { detectPendingCashflows, esPagoDelBono, esCobroAMano, cobradoDelBonoUsd, fxDeCobroAMano } from '../utils/pendingCashflows'
import { getBondMeta, formatBondType, formatCouponLabel, formatCouponTooltip } from '../utils/bondMeta'
import InlineAIButton from '../components/ai/InlineAIButton'
import { track } from '../utils/track'
import { nextPaymentForPosition } from '../utils/bondSchedule'
import BondDetailRow from '../components/BondDetail'
import ReturnFxHint from '../components/ReturnFxHint'
import StalePricesNotice from '../components/StalePricesNotice'
import { usd, ars, pct, fmtUsd, fmtArs, pctSigned, colorClass, pctTxt, parseNum, parseNumOrNull, numToInput, numACampo } from '../utils/format'
import { leerVenta, cuerpoDeVenta, leerConversion, cuerpoDeConversion } from '../utils/formulariosCartera'
import { api, errorMessage } from '../utils/api'
import { pfUsd } from '../hooks/usePfRollup'
import { sumarBrokers, noRealizadoEnVista, computeBrokerValue, sellPriceSuggestion, priceSymbol, fciLabel, isArUsdBroker, setBrokersRegistry, costInPesos, costInUsd, cryptoCostInUsd, cryptoUsdLotValue, usdLotValue, isFciSym, trustMktValue, valuePositionLot, buildPriceSymbols, costBasisRate, lotMissingPurchaseRate, avgCostUsdPerUnit, avgCostArsPerUnit, brokerCurrencyLabel, cashAssetLabel, sumRowUSDT, sumRowARS } from '../utils/valuation'
import { linkDeAlerta } from '../components/alerts/alertaDePosicion'
import TcMissingBadge from '../components/TcMissingBadge'
import { EtiquetaMoneda, EtiquetaEfectivo, EtiquetaBono, EtiquetaFaltaTc } from '../components/EtiquetaFila'
import { isCrypto, cryptoBrokerFactor } from '../utils/crypto'
import { variacionDelDia, variacionDelDiaUsd } from '../utils/variacionDelDia'
import { VAR_DIA, QUE_MIDE_VAR_DIA } from '../utils/queMideHoy'
import { useCurrency, pickFinancialRate } from '../contexts/CurrencyContext'
import { usePrivacy, PrivacyMask } from '../contexts/PrivacyContext'
import PageHeader from '../components/PageHeader'
import ExportCsvButton from '../components/plan/ExportCsvButton'
import BrokerManager from '../components/BrokerManager'
import EmptyState from '../components/EmptyState'
import LazySparkline from '../components/LazySparkline'
import FlashValue from '../components/FlashValue'
import PreciosEnVivo from '../components/PreciosEnVivo'
import { preciosQueCambiaron, hayPrecios } from '../utils/preciosEnVivo'
import { useUltimoPedido } from '../hooks/useUltimoPedido'
import { useEnVuelo } from '../hooks/useEnVuelo'
import PesoEnCartera from '../components/PesoEnCartera'
import RadiografiaTecnica, { useLecturasCartera, lecturaDeLaFila, TendenciaChip, FuerzaRsi } from '../components/RadiografiaTecnica'
import { relojVisible, PRECIOS_CARTERA_MS } from '../utils/relojVisible'
import { useFueraDeHorarioDeConEspera } from '../hooks/useFueraDeHorario'
import { impactoFueraDeHorario, sumarTenencias } from '../utils/fueraDeHorario'
import { ChipFueraDeHorario, SiAbrieraAsi, EstadoSesion, EncabezadoColumna, CeldaFueraDeHorario } from '../components/FueraDeHorario'
import PositionsMobile from './PositionsMobile'
import { useIsMobile } from '../hooks/useIsMobile'
import { useCerSeries } from '../hooks/useCerSeries'
import { hoyISO } from '../utils/fecha'
import { confirmar } from '../utils/confirmar'
import { guardar as guardarEnAlmacen, leer as leerDelAlmacen } from '../utils/almacen'
import { CATALOGO } from '../utils/catalogoDelAlmacen'


export const today = () => hoyISO()

export const EMPTY_POS = {
  broker: '', asset: '', is_cash: false,
  buy_price: '', quantity: '', invested: '', tc_compra: '', commissions: '', notes: '',
  price_override: '',
  entry_date: '', asset_type: '', currency: '',
}

// "Agregar compra" desde una fila de Cartera: UNA definición para escritorio y
// celular. Una fila que junta las dos patas no tiene `broker` (en escritorio iba
// vacío: el form mostraba "—" y el alta fallaba; el celular mandaba a desplegar
// la fila). Se manda la CUENTA del primer lote; la moneda, la de la fila si es
// una sola — si mezcla, ver compraDeFilaSinMoneda.
export function formDeCompraDeFila(p, brokers) {
  const lote = (p._lots && p._lots[0]) || p
  return {
    ...EMPTY_POS,
    broker: p.broker || cuentaDe(lote.broker, brokers),
    asset: p.asset,
    asset_type: p.asset_type || lote.asset_type || '',
    currency: p._multiCcy ? '' : (p.currency || lote.currency || ''),
    entry_date: today(),
  }
}

// La fila junta lotes en pesos y en dólares de una cuenta argentina: no hay UNA
// moneda que precargar. Se abre el buscador con el ticker escrito y se elige ahí
// "AAPL en pesos" o "AAPLD en dólares" — la misma decisión que en un alta nueva.
// Escritorio y celular usan esta misma regla.
export function compraDeFilaSinMoneda(p, brokers) {
  const f = formDeCompraDeFila(p, brokers)
  return !f.currency && !!p?._multiCcy && admiteDosMonedas(f.broker, brokers)
}

// Lo que el flujo "Agregar" (AddPositionFlow) le pasa al formulario de compra.
// UNA definición para escritorio y celular: el celular escribía la suya y no
// mandaba el tipo (un CEDEAR cargado desde el teléfono quedaba sin asset_type).
// `currency` es la moneda que eligió el usuario al elegir el activo (CEDEAR en
// pesos / en dólares); vacía, el backend la infiere del broker.
export function formDesdeElFlujo(f, { asset, broker, category, currency }) {
  return {
    ...f,
    asset,
    broker: broker || f.broker,
    asset_type: CATEGORY_ASSET_TYPE[category] || '',
    currency: currency || '',
    // Precio e invertido se vacían: si cambió el activo (o de pesos a dólares) los
    // de antes están en otra moneda, y con el precio lleno el formulario no
    // trae el nuevo. La cantidad se respeta.
    buy_price: '', invested: '',
  }
}

const BROKER_COLORS = [
  { text: 'text-blue-500 dark:text-blue-400', bg: 'bg-blue-600/20', hover: 'hover:bg-blue-600/30' },
  { text: 'text-violet-500 dark:text-violet-400', bg: 'bg-violet-600/20', hover: 'hover:bg-violet-600/30' },
  { text: 'text-emerald-500 dark:text-emerald-400', bg: 'bg-emerald-600/20', hover: 'hover:bg-emerald-600/30' },
  { text: 'text-amber-500 dark:text-amber-400', bg: 'bg-amber-600/20', hover: 'hover:bg-amber-600/30' },
  { text: 'text-cyan-500 dark:text-cyan-400', bg: 'bg-cyan-600/20', hover: 'hover:bg-cyan-600/30' },
]

// Opciones de orden de la barra de filtros. Todas descendentes salvo Nombre
// (A-Z). El cash siempre queda al final, no se rankea (ver sortPositions).
// La cabecera de «Var. día» (Nico, 03/12, «Camino 1»): la columna mide papel por
// papel, sin el dólar, y la tarjeta «Hoy» del Dashboard en dólares desde anoche.
// Dan distinto cuando se mueve el MEP, así que dice qué mide: el `title` del <th>
// (como «Tendencia» y «RSI», al lado) con el (?) que avisa que está. Un globo que
// se abre con clic quedaría cortado por el scroll de costado de la tabla.
function EncabezadoVarDia() {
  return (
    <span className="inline-flex items-center gap-1">
      {VAR_DIA}
      <HelpCircle size={11} strokeWidth={1.75} className="text-ink-3" aria-hidden="true" />
    </span>
  )
}

const SORT_OPTIONS = [
  { id: 'value',   label: 'Valor' },
  { id: 'pnl_usd', label: 'P&L USD' },
  { id: 'pnl_pct', label: 'P&L %' },
  { id: 'day_pct', label: `${VAR_DIA} %` },
  { id: 'name',    label: 'Nombre A-Z' },
  { id: 'qty',     label: 'Cantidad' },
]

export default function Positions() {
  const isMobile = useIsMobile()
  if (isMobile) return <PositionsMobile />
  return <PositionsDesktop />
}

function PositionsDesktop() {
  // Fase A: currency global compartido — Positions desktop respeta el toggle
  // global USD/ARS (mismo state que Dashboard, HomeMobile, PositionsMobile).
  const { currency: displayCurrency, setTcValuacion: publishTcValuacion, valuationDollar, costBasis } = useCurrency()
  const { hidden, toggle: togglePrivacy } = usePrivacy()
  const [positions, setPositions] = useState([])
  const [prices, setPrices] = useState({})
  // Cierre del día anterior por símbolo (mismo keying que `prices`: ASSET para
  // USD, ASSET.BA para ARS). Base de la variación diaria por posición. Se
  // fetchea en paralelo a /prices y NO bloquea el render si falla.
  const [prevClose, setPrevClose] = useState({})
  const [config, setConfig] = useState({ tc_mep: 1415, tc_blue: 1415 })
  const [dolar, setDolar] = useState(null)
  const [brokers, setBrokers] = useState([])
  const [snapshots, setSnapshots] = useState([])
  const [cargaLista, setCargaLista] = useState(false)
  const toast = useToast()
  const navigate = useNavigate()
  const location = useLocation()
  const [modal, setModal] = useState(null)
  // «Mover a otro broker» (hooks/useMoverDeBroker): el MISMO flujo que el
  // celular. `openMove` es null mientras el servidor no lo habilite, y así el
  // ítem del menú no aparece. «+ Crear un broker nuevo» abre el alta de siempre
  // (la de BrokerManager), con un pedido que se cuenta.
  const [pedidoAltaBroker, setPedidoAltaBroker] = useState(0)
  const mover = useMoverDeBroker({
    brokers, source: 'desktop', onHecho: loadAll,
    onCrearBroker: () => setPedidoAltaBroker(n => n + 1),
  })
  const openMove = mover.abrir
  // Lo que el buscador del alta abre ya escrito (ver compraDeFilaSinMoneda).
  const [flowQuery, setFlowQuery] = useState('')
  // Lo que pide el botón «Registrar» del menú lateral (`/posiciones?action=…`,
  // ver utils/registrar.js): se guarda acá hasta que hay con qué atenderlo.
  //   - datosListos: llegaron posiciones y brokers (los selectores de venta,
  //     efectivo y conversión se arman con esas listas). Ahí se atiende.
  //   - cargaTerminada: la primera carga terminó, bien o mal, precios incluidos.
  //     Sin datos y terminada = falló: se avisa en vez de esperar para siempre.
  const [pedido, setPedido] = useState(null)
  const [datosListos, setDatosListos] = useState(false)
  const [cargaTerminada, setCargaTerminada] = useState(false)
  // Edición a nivel grupo: la fila agregada que se está editando + su contexto
  // (ventas registradas / lotes importados) para los avisos del modal.
  const [groupTarget, setGroupTarget] = useState(null)
  const [groupCtx, setGroupCtx] = useState(null)
  // Plazos fijos: el form se abre desde el flujo de alta o el header del grupo.
  const [pfFormOpen, setPfFormOpen] = useState(false)
  const [pfReloadKey, setPfReloadKey] = useState(0)
  const [pfTotals, setPfTotals] = useState({})  // {ARS, USD} reportado por el grupo PF
  // Modales del botón «Registrar» del menú lateral (antes, los 3 botones del
  // header: Compra, Venta, Cash):
  //   - sell-selector: lista todas las posiciones no-cash y deja elegir cuál vender
  //   - cash-menu: selector broker + direction (deposit/withdraw) antes de abrir cashflow
  //   - convert-menu: de qué efectivo sale la conversión pesos ↔ dólares
  // Estos NO modifican el modal classic — el del top puede coexistir con los antiguos.
  const [form, setForm] = useState(EMPTY_POS)
  const [sellForm, setSellForm] = useState({ broker: '', asset: '', currency: 'USDT', quantity: '', exit_price: '', tc_venta: '', date: '', commissions: '' })
  const [cashFlowForm, setCashFlowForm] = useState({ broker: '', currency: 'USDT', direction: 'deposit', amount: '', available: 0,
    // Fecha del movimiento, HOY por defecto. Antes no existía: todo depósito caía
    // en el mes en curso, así que uno viejo se registraba en el mes equivocado y
    // corría la curva de evolución.
    date: hoyISO() })
  // Cash menu (selector broker + direction) — pre-flow del cashflow tradicional.
  const [cashMenuForm, setCashMenuForm] = useState({ broker: '', direction: 'deposit' })
  const [convertForm, setConvertForm] = useState({
    direction: 'ars_to_usd',  // 'ars_to_usd' | 'usd_to_ars'
    from_broker: '',
    available: 0,
    kind: 'MEP',
    ars_amount: '',
    usd_amount: '',
    tc: '',
    date: today(),
  })
  const [lastUpdated, setLastUpdated] = useState(null)
  // Hay un pedido de precios en viaje. Mientras viajan los primeros, el
  // encabezado dice «Buscando precios…» donde después va «Precios de hace…»
  // (como el Dashboard y Cartera del celular): sin ese renglón, al llegar los
  // precios aparecía, y con él el estado del pre/post mercado (CLS, 17/11/2026).
  const [pidiendoPrecios, setPidiendoPrecios] = useState(false)
  // ¿El último refresco movió algún precio? Decide si late el punto del
  // cartel de precios (PreciosEnVivo). Con el mercado cerrado, no.
  const [preciosSeMueven, setPreciosSeMueven] = useState(false)
  const preciosAntesRef = useRef(null)
  // El reloj de 90 s y la recarga tras editar pueden dejar dos pedidos de
  // precios en vuelo: gana el último (el mismo resguardo que ya tenía el
  // celular). Sin él, una respuesta vieja llegaba después y pisaba la nueva.
  const nuevoPedidoPrecios = useUltimoPedido()
  // Per-broker "show detail" state. Default = collapsed (clean view).
  // Stored as a Set of broker names; flipping a name toggles its detail mode.
  const [detailBrokers, setDetailBrokers] = useState(() => new Set())
  // ─── Filtros + orden (barra arriba de las secciones por broker) ──────────
  // Mismo patrón que Operaciones y la vista mobile. Todo client-side sobre las
  // `positions` ya cargadas: filtrar por activo (texto), por broker (Todos |
  // uno) y ordenar dentro de cada broker. NO toca el hero (cartera completa).
  const [filterAsset, setFilterAsset] = useState('')
  const [filterBroker, setFilterBroker] = useState('all')
  const [sortBy, setSortBy] = useState('value')
  // Vista por lotes: por defecto AGREGADA (1 fila por ticker, sin ruido).
  // expandedTickers = tickers con los lotes desplegados (key del grupo).
  // showAllLots = toggle global "ver todos los lotes".
  // Cuando el selector de venta se abre desde una fila que fusiona las dos patas,
  // lista SÓLO los lotes de ese activo en vez de toda la cartera.
  const [sellPickFrom, setSellPickFrom] = useState(null)
  const [sellQuery, setSellQuery] = useState('')
  // Igual que sellPickFrom pero para editar: las PATAS de un activo comprado en
  // las dos monedas de la cuenta. Cada entrada trae los lotes de esa pata.
  const [editPickFrom, setEditPickFrom] = useState(null)
  const [expandedTickers, setExpandedTickers] = useState(() => new Set())
  const [showAllLots, setShowAllLots] = useState(false)
  // Densidad de la tabla (cómodo/compacto), persistida. Feedback de un usuario
  // Pro: con muchas columnas la tabla scrollea de costado y se hace tediosa.
  const [compact, setCompact] = useState(() => {
    try { return leerDelAlmacen(CATALOGO.densidadCartera) === 'compact' } catch { return false }
  })
  function toggleCompact() {
    setCompact(v => {
      const next = !v
      try { guardarEnAlmacen(CATALOGO.densidadCartera, next ? 'compact' : 'comfortable') } catch { /* no-op */ }
      return next
    })
  }
  // Cuenta unificada: el broker en pesos y su sub-broker "· USD" se dibujan como
  // UNA tarjeta, que es como los muestra el broker real. Es el default.
  //
  // El modo separado se conserva a pedido, y no es una segunda implementación:
  // los dos usan la MISMA valuación por fila (`calcRowCuenta`) sobre el mismo
  // pool de lotes — lo único que cambia es por qué se agrupa (ticker vs
  // ticker+moneda) y cuántas tarjetas se emiten. Sirve para ver el precio
  // promedio de cada pata sin promediar entre monedas.
  // Qué cuentas el usuario decidió ver SEPARADAS (por defecto van unificadas).
  // Es por cuenta y no global: con Cocos y Balanz podés querer una junta y la
  // otra abierta. El control vive en el header de cada tarjeta — en la toolbar
  // quedaba como el sexto botón de una fila y no lo encontraba nadie.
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
  function toggleTicker(key) {
    setExpandedTickers(prev => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }
  // Estado del modal de cobranza de bonos. null = cerrado; {flowType, broker, brokerCurrency, asset} = abierto.
  const [bondCashflow, setBondCashflow] = useState(null)
  // Posiciones de bono expandidas inline (mostrar meta + historial cobranzas).
  // Keyeado por `${broker}:${asset}` para que múltiples bonos puedan estar abiertos.
  const [expandedBonds, setExpandedBonds] = useState(() => new Set())
  // Todos los cobros de renta (Cupón/Amortización cargados a mano + Dividendo/
  // Interés/Renta importados). Se carga de /operations al montar y se refresca
  // con loadAll() después de un INSERT. Con ESTA lista se decide si un pago del
  // cronograma ya entró (bandeja de pendientes y ✓ del cronograma): un cupón
  // importado se guarda como 'Dividendo', y si la bandeja sólo miraba 'Cupón'
  // lo ofrecía como pendiente y confirmarlo anotaba la plata dos veces.
  const [cobrosRenta, setCobrosRenta] = useState([])
  // ¿Llegaron las operaciones y los "No lo cobré"? Si alguno de los dos pedidos
  // falla NO se calculan pendientes: con la lista vacía, la ficha del bono
  // pintaba en ámbar todos los pagos de dos años como "sin cobrar".
  const [cobrosListos, setCobrosListos] = useState(false)
  // Sólo los cargados a mano (Cupón/Amortización): alimentan `bondCashflowsByKey`
  // (totales "ya cobraste" y el aporte al P&L de la fila). Los importados quedan
  // afuera de ESOS totales a propósito: su `pnl_usd` ya está en dólares y el de
  // los manuales en moneda nativa, y la cuenta de abajo los divide por el TC.
  const bondOps = useMemo(
    () => cobrosRenta.filter(esCobroAMano),
    [cobrosRenta])
  // Phase 3C: serie diaria de CER para el ajuste de capital de los bonos.
  // La serie vive en un hook con cache de sesión (`useCerSeries`), compartido
  // con las pantallas de eventos: antes se pedía sólo acá y sólo al expandir un
  // bono, así que el inbox de pendientes y el modal que registra el cobro
  // dependían de que el usuario hubiera abierto el detalle antes.
  const _tieneCer = (positions || []).some(
    p => !p.is_cash && getBondMeta(p.asset)?.type === 'cer')
  const { series: cerSeries, stale: cerStale, basis: cerBasis } = useCerSeries(_tieneCer)
  // Phase 3E: skips de cobranzas teóricas (pagos del cronograma que el user
  // marcó como "no aplica"). Persistido en backend; lo cargamos al mount.
  const [bondSkips, setBondSkips] = useState([])
  const latestRef = useRef({})

  // TC blue/MEP derivados — se declaran ACÁ (arriba de los useMemo que los
  // consumen vía closure/deps) para evitar ReferenceError por temporal dead
  // zone si JS evalúa el array de deps antes de la declaración de `const`.
  // UN SOLO dólar de valuación para toda la pantalla. Antes eran dos expresiones
  // idénticas salvo por el fallback (config.tc_blue vs config.tc_mep), así que
  // mientras `dolar` no hubiera llegado —request asíncrona, y el backend se duerme
  // en Hobby— cada una caía a un valor guardado DISTINTO. Las filas se convertían
  // con uno y el TOTAL del pie con el otro: caso real, filas al 1.341,71 (viejo) y
  // pie al 1.521,10 (el MEP), 13,4% de diferencia en la misma tabla.
  //
  // `tcValuacion` es el dólar que ELIGE el usuario: MEP o CCL, nunca el blue
  // (ver pickFinancialRate). `tcMep` queda como alias del MISMO número para los
  // consumidores que todavía lo nombran así.
  const tcValuacion = pickFinancialRate(dolar, valuationDollar) || config.tc_mep || config.tc_blue || 1415
  const tcMep = tcValuacion
  // Cotizaciones históricas: para mostrar a qué dólar se convierte un movimiento
  // con fecha pasada (el backend usa el mismo criterio para guardarlo).
  const fxHist = useFxHistory(tcValuacion)
  // MEP ESTRICTO (no sigue el toggle MEP/CCL): para conversiones rotuladas
  // literalmente "MEP" (cross-currency de bonos) — así el badge no miente mostrando
  // un CCL/blue. Al MEDIO como el resto de la valuación (no a la punta de compra).
  const tcMepStrict = dolar?.mep?.medio ?? dolar?.mep?.venta ?? config.tc_mep ?? 1415
  // Dólar para valuar CEDEARs (sigue el toggle MEP/CCL del user). Se compran por
  // dólar financiero (plata local), así que valuamos a ese — es lo que muestra el
  // broker (Cocos). tcMep ya cascadea mep/ccl/blue vía pickFinancialRate.
  const tcCedear = tcMep || tcValuacion
  // Dólar cripto (~spot + 5%). La cripto en un BROKER (Cocos/Balanz, no exchange)
  // se valúa al cripto-dólar para empatar lo que muestra el broker AR; en un
  // EXCHANGE (Binance/Ripio) queda a spot. cryptoBrokerFactor aplica esto.
  const tcCripto = dolar?.cripto?.venta
  // Set de brokers que son exchange (cripto a spot). Se usa en el cálculo inline
  // por-posición (calcUSDT) que sólo tiene el NOMBRE del broker.
  const exchangeBrokers = useMemo(
    () => new Set((brokers || []).filter(b => b.is_exchange).map(b => b.name)),
    [brokers]
  )

  // Fase B: publicamos tcValuacion al CurrencyContext (mismo pattern que las
  // otras pages que ya fetchean /dolar — Reports / charts lo leen sin re-fetch).
  useEffect(() => {
    if (tcValuacion > 0) publishTcValuacion(tcValuacion)
  }, [tcValuacion, publishTcValuacion])

  function toggleBondExpand(p) {
    // La MISMA clave que arma la fila (con todas las patas del grupo): con
    // `${p.broker}:` la fila de cuenta unificada abría y cerraba una clave
    // ("null:GD30") distinta de la que consulta el panel.
    const key = `${(p._brokers || [p.broker]).join('+')}:${p.asset}`
    setExpandedBonds(prev => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }

  function openBondCashflow(p, flowType, prefill = null) {
    const broker = brokers.find(b => b.name === p.broker)
    setBondCashflow({
      flowType,
      broker: p.broker,
      brokerCurrency: broker?.currency || 'USDT',
      asset: p.asset,
      // Phase 3D: pasamos la posición para que el modal pueda pre-llenar la
      // fecha + monto estimado del próximo pago según el cronograma.
      position: p,
      // Pago CONCRETO a registrar (viene del inbox de pendientes). Si está,
      // manda sobre el cálculo del cronograma — ver confirmPendingCashflow.
      prefill,
    })
  }

  // Phase 3E — Inbox de cobranzas pendientes (detección + acciones)
  // ────────────────────────────────────────────────────────────────────────
  // Compara cronograma teórico vs operations vs skips para listar pagos
  // pendientes de confirmar. Usa los cobrosRenta + bondSkips ya cargados.
  const pendingCashflows = useMemo(() => {
    // Con `cerSeries`: el pago pendiente de un bono CER se detecta y se PRE-LLENA
    // con el monto ajustado, que es el que el usuario cobró. Sin ella salía en
    // nominal —hasta 37× por debajo— y el `prefill` tiene prioridad absoluta en
    // el modal, así que ese número era el que terminaba escrito.
    // `brokers`: el cupón en dólares de un bono comprado en pesos se acredita en
    // la otra pata de la cuenta ("Cocos · USD"); sin la lista no se reconoce.
    if (!cobrosListos) return []
    return detectPendingCashflows(positions, cobrosRenta, bondSkips, { cerSeries, brokers })
  }, [positions, cobrosRenta, bondSkips, cerSeries, brokers, cobrosListos])

  // Fechas pendientes por bono (`broker:asset` → Set de fechas ISO) — el
  // timeline del detalle las marca en ámbar ("venció sin confirmar").
  // Un pago pendiente es de TODA la cuenta (lotes de las dos patas): se anota
  // bajo cada pata que tiene lotes, y la fila junta las de sus patas
  // (`pendientesDeLaFila`). Con una sola llave (`broker:asset`) la fila de la otra
  // pata —y la que fusiona las dos— mostraba "sin registro" en vez de ámbar.
  const pendingDatesByKey = useMemo(() => {
    const m = new Map()
    for (const it of pendingCashflows) {
      const patas = new Set([it.broker, ...(it.lotes || []).map(l => l.broker)])
      for (const b of patas) {
        const k = `${b}:${it.asset}`
        if (!m.has(k)) m.set(k, new Set())
        m.get(k).add(it.date)
      }
    }
    return m
  }, [pendingCashflows])
  const pendientesDeLaFila = (p) => {
    const out = new Set()
    for (const b of (p._brokers && p._brokers.length ? p._brokers : [p.broker])) {
      for (const d of (pendingDatesByKey.get(`${b}:${p.asset}`) || [])) out.add(d)
    }
    return out
  }

  // La confirmación de los cobros vive en <CuponesPorCobrar> (bandeja de bonos,
  // gemela de la de dividendos): confirmar, editar, "No lo cobré" y deshacer.

  // Tras registrar un cupón/amortización: recargar positions (cash actualizado)
  // + refrescar el listado de cobranzas para el bond expandable.
  async function onBondCashflowSuccess(cobro) {
    setBondCashflow(null)
    // El modal avisa qué se cobró; sin eso (un llamador viejo), sólo se recarga.
    if (cobro) await anotarCobro(cobro)
    else await loadAll()
  }

  function toggleDetail(brokerName) {
    setDetailBrokers(prev => {
      const next = new Set(prev)
      next.has(brokerName) ? next.delete(brokerName) : next.add(brokerName)
      return next
    })
  }

  useEffect(() => {
    // `cargaLista`: posiciones Y precios llegaron (loadAll espera a los precios):
    // recién ahí el total es el de verdad (ver useRecalculoDeCartera).
    // Si la carga falla, NO queda "lista": se recordaría un total de 0 o a
    // medias como el último visto (auditoría 2026-10-09).
    loadAll().then(ok => { if (ok) setCargaLista(true); setCargaTerminada(true) })
    // Precios cada 90 s, sólo con la pestaña a la vista (relojVisible, el
    // mismo reloj de la cinta y las secciones de mercado). Antes era un
    // setInterval que seguía pidiendo con la pestaña oculta.
    const apagarReloj = relojVisible(() => {
      const { pos, cfg, bkrs } = latestRef.current
      if (pos) fetchPrices(pos, cfg, bkrs)
      api.get('/dolar').then(setDolar).catch(() => {})
    }, PRECIOS_CARTERA_MS)
    // El Coach IA registró/deshizo una operación (drawer sobre esta página):
    // recargar al instante — sin esto el usuario tenía que refrescar a mano
    // para ver la posición nueva.
    const onPortfolioChanged = () => loadAll()
    window.addEventListener('rendi:portfolio-changed', onPortfolioChanged)
    return () => {
      apagarReloj()
      window.removeEventListener('rendi:portfolio-changed', onPortfolioChanged)
    }
  }, [])

  // Si el broker filtrado desaparece (lo borraste/renombraste vía BrokerManager,
  // que dispara loadAll y reconstruye `brokers`), el filtro quedaría apuntando a
  // un nombre inexistente → todas las secciones se ocultan y se ve "Sin
  // coincidencias" sin que lo hayas pedido. Lo reseteamos a 'Todos'.
  useEffect(() => {
    // El filtro guarda la KEY de la sección (el id del broker padre), no el
    // nombre: filtrar por nombre escondía la otra pata de la misma cuenta.
    if (filterBroker !== 'all' && brokers.length > 0 && !brokers.some(b => String(b.id) === filterBroker)) {
      setFilterBroker('all')
    }
  }, [brokers, filterBroker])

  async function loadAll() {
    try {
      const [pos, cfg, bkrs, dol, snaps, ops, skips] = await Promise.all([
        api.get('/positions'),
        api.get('/config'),
        api.get('/brokers'),
        api.get('/dolar').catch(() => null),
        api.get('/snapshots?days=30').catch(() => []),
        api.get('/operations').catch(() => null),
        api.get('/bonds/cashflow/skips').catch(() => null),
      ])
      setPositions(pos)
      setConfig(cfg)
      setBrokers(bkrs)
      setBrokersRegistry(bkrs)   // parent-aware isArUsdBroker (robusto al rename)
      setDolar(dol)
      setSnapshots(snaps || [])
      // Si un pedido falló se conserva lo que había (ver `cobrosListos`).
      if (ops) setCobrosRenta(ops.filter(esPagoDelBono))
      if (skips) setBondSkips(skips)
      setCobrosListos(!!ops && !!skips)
      setDatosListos(true)
      latestRef.current = { pos, cfg, bkrs }
      await fetchPrices(pos, cfg, bkrs)
      return true
    } catch (e) {
      console.error('Positions loadAll error:', e)
      return false
    }
  }

  // Índice por `${broker}:${asset}` con totales y lista cronológica de cobranzas.
  // Phase 3D: distinguimos DOS conceptos críticos por op (especialmente amorts):
  //
  //   • TOTAL (cash recibido): lo que efectivamente entró al broker. Es lo
  //     que el user "cobró". Cupones + amortizaciones se suman acá.
  //
  //   • PNL CONTRIBUTION (aporte al P&L): la ganancia REAL que ese flujo
  //     aporta al P&L del bono. Para cupones = total (100% es ganancia).
  //     Para amorts = total − cost_basis_consumed (sólo la ganancia
  //     realizada, no la devolución de capital).
  //
  //   Ejemplo (AL30 comprado a 70):
  //     Amort de USD 76.92 → cost_basis_consumed=53.84, gain=23.08.
  //     → "Ya cobraste" suma 76.92 (cash). "P&L con cupones" suma 23.08.
  //
  //   También: conversión a USD canónico vía fx_to_usd o fallback al blue.
  const bondCashflowsByKey = useMemo(() => {
    const map = new Map()
    for (const op of bondOps) {
      const key = `${op.broker}:${op.asset}`
      if (!map.has(key)) map.set(key, {
        ops: [],
        coupons: 0, amortizations: 0, total: 0,    // cash neto recibido
        couponsUsd: 0, amortizationsUsd: 0, totalUsd: 0,
        pnlContribution: 0,                         // aporte al P&L
        pnlContributionUsd: 0,
        usdByOpId: new Map(),                       // op.id → su monto en USD
        hasLegacyOps: false,
        currency: op.currency || null,
      })
      const entry = map.get(key)
      entry.ops.push(op)
      // Lo que ENTRÓ a la caja. Desde 2026-10-09 va en `quantity` (como el
      // importador) y `pnl_usd` es la ganancia; los cobros viejos sólo tienen
      // `pnl_usd`, que entonces era el cobro entero.
      const amt = +(op.quantity ?? op.pnl_usd) || 0
      entry.total += amt

      // Conversión a USD: fx_to_usd stampado en op (Phase 3D), o fallback.
      //
      // `fx` está en NATIVA POR USD (ej: 1250 ARS/USD) — la misma convención que
      // usa el resto del sistema para `fx_to_usd` (persister, ventas, autodepósito)
      // y la que espera resolveHistoricalFx. Por eso se DIVIDE para llegar a USD.
      // Antes acá se guardaba el recíproco y se multiplicaba: mientras el campo
      // llegaba siempre NULL o 1.0 daba igual, pero en cuanto el backend empiece a
      // sellar el MEP del día, multiplicar por 1250 convierte un cupón de $95.000
      // en US$118 millones.
      // Misma regla que lo cobrado "aparte" (`fxDeCobroAMano`): una sola.
      if (!(op.fx_to_usd > 0)) entry.hasLegacyOps = true
      const fx = fxDeCobroAMano(op, tcValuacion)
      const amtUsd = amt / fx
      entry.totalUsd += amtUsd
      // Pata USD de ESTA op: las filas del historial tienen que mostrar el mismo
      // dólar con el que se sumó el total, no re-dividir por el blue de hoy.
      entry.usdByOpId.set(op.id, amtUsd)

      // Aporte al P&L: cupones = 100%; amorts = sólo la ganancia realizada.
      let pnlContrib = amt
      if (op.op_type === 'Amortización' && op.quantity != null) {
        // Cobro nuevo: el servidor ya guardó la ganancia (cobro − costo).
        pnlContrib = +op.pnl_usd || 0
      } else if (op.op_type === 'Amortización') {
        const cbConsumed = op.cost_basis_consumed
        if (cbConsumed != null && cbConsumed >= 0) {
          pnlContrib = amt - cbConsumed  // puede ser negativo si compró premium
        } else {
          // Op legacy sin cost_basis_consumed stampado. Sin la info, no
          // podemos calcular la ganancia → conservativo: asume 0 (toda la
          // amort es devolución de capital).
          pnlContrib = 0
          entry.hasLegacyOps = true
        }
      }
      entry.pnlContribution += pnlContrib
      entry.pnlContributionUsd += pnlContrib / fx

      if (op.op_type === 'Cupón') {
        entry.coupons += amt
        entry.couponsUsd += amtUsd
      } else {
        entry.amortizations += amt
        entry.amortizationsUsd += amtUsd
      }
    }
    // Ordenar por fecha desc (más reciente primero)
    for (const v of map.values()) {
      v.ops.sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    }
    return map
  }, [bondOps, tcValuacion])

  async function fetchPrices(pos, cfg, bkrs) {
    // Símbolos por el helper canónico (espejo de computeBrokerValue) — misma
    // lista en las 4 pantallas que valúan (Dashboard/Positions/mobile). Suma
    // sobre la versión previa de este archivo: la cripto en un sub-broker AR
    // '· USD' se pide SPOT (antes se pedía BTC.BA y la valuación lee prices[BTC]
    // → caía a costo). Ver buildPriceSymbols en utils/valuation.
    const all = buildPriceSymbols(pos, bkrs).join(',')
    if (!all) return
    const vigente = nuevoPedidoPrecios()
    setPidiendoPrecios(true)
    try {
      const data = await api.get(`/prices?symbols=${all}`)
      if (vigente()) {
        setPreciosSeMueven(preciosQueCambiaron(preciosAntesRef.current, data) > 0)
        preciosAntesRef.current = data
        setPrices(data)
        if (hayPrecios(data)) setLastUpdated(new Date())
      }
    } catch {} finally {
      if (vigente()) setPidiendoPrecios(false)
    }
    // Prev-close para la variación diaria por posición. Endpoint aparte y
    // best-effort: si falla, las celdas "Var. día" muestran '—' sin romper nada.
    try {
      const prev = await api.get(`/prices/prev-close?symbols=${all}`)
      if (vigente()) setPrevClose(prev)
    } catch {}
  }

  function openAdd(broker) {
    // Flujo: (broker →) tipo de activo → ticker → form. Si viene un broker
    // preseleccionado (menú de un broker puntual), el flow saltea el paso de
    // broker; si no, lo elige el user en el paso 1. Por eso NO defaulteamos a
    // brokers[0] cuando no hay broker — dejamos vacío para que muestre el paso.
    track('position_add_started', { source: 'desktop' })
    setForm({ ...EMPTY_POS, broker: broker || '', entry_date: today() })
    setModal('add-flow')
  }

  // "Agregar compra" desde el menú (3 puntitos) de una posición: saltea el flow
  // (broker → tipo → ticker) y abre el form DIRECTO con el MISMO ticker/broker/tipo
  // pre-cargados — espejo de openSell(). El form auto-completa el precio actual y
  // deja cambiar el ticker con "onChangeAsset" si hiciera falta. Para cash cae al
  // flow normal (no tiene sentido "comprar más" de una posición de efectivo).
  function openBuyForPosition(p) {
    if (!p || p.is_cash) return openAdd(p?.broker)
    track('position_add_started', { source: 'desktop_fila' })
    setForm(formDeCompraDeFila(p, brokers))
    if (compraDeFilaSinMoneda(p, brokers)) {
      setFlowQuery(p.asset)
      setModal('add-flow')
      return
    }
    setModal('add')
  }

  // "Crear alerta" desde el menú de la posición: el ticker en su riel y, si es un
  // CEDEAR comprado en dólares, en dólares — ver components/alerts/alertaDePosicion
  // (el mismo que el celular).
  function openAlertForPosition(p) {
    if (!p || p.is_cash) return
    navigate(linkDeAlerta(p))
  }


  // Callback del AddPositionFlow cuando el user selecciona un ticker. Trae el
  // broker elegido en el paso 1 (o el preseleccionado). Abre el form.
  function onAssetSelectedFromFlow(sel) {
    setFlowQuery('')
    setForm(f => formDesdeElFlujo(f, sel))
    setModal('add')
  }
  function openEdit(p) {
    // Muchas posiciones (imports) tienen buy_price null/0 en la DB: la grilla
    // deriva el precio de invested/quantity, pero el form mostraba 0 → para
    // editar solo los nominales había que re-buscar el precio. Mismo fallback
    // que la grilla, redondeado para que el input quede editable.
    const fallbackPrice = (!p.is_cash && !p.buy_price && p.quantity > 0 && p.invested > 0)
      ? +(p.invested / p.quantity).toFixed(6)
      : null
    // Los números guardados entran como texto con coma (numACampo): crudos, un
    // precio de 12.345 quedaba escrito "12.345" y al corregirlo se leía doce mil.
    setForm({
      ...p,
      is_cash: !!p.is_cash,
      buy_price: numACampo(p.buy_price || fallbackPrice),
      quantity: numACampo(p.quantity),
      invested: numACampo(p.invested),
      tc_compra: numACampo(p.tc_compra),
      price_override: numACampo(p.price_override),
      commissions: numACampo(p.commissions),
      notes: p.notes ?? '',
      entry_date: p.entry_date ?? '',
    })
    setModal('edit')
  }

  // Editar la posición ENTERA (fila agregada de N lotes). Pide el contexto al backend
  // (ventas ya registradas / lotes importados) para poder avisar ANTES de tocar nada.
  async function openEditGroup(p) {
    // Fila que fusiona las dos patas: no hay UNA posición que editar (los campos
    // bajan a los lotes, y los de cada pata están en otra moneda). Se elige la
    // pata y desde ahí sigue el flujo de edición normal — mismo criterio que la
    // venta. Antes esto cortaba con un aviso y el editar ni siquiera aparecía en
    // el menú: había que descubrir que vivía detrás de "Ver lotes".
    // `_multiCcy` además de `_multiBroker`: una sola pata puede tener lotes en
    // dos monedas (un lote en pesos dentro del sub-broker dólar, que es
    // justamente el caso que crea el importador de Balanz). Esa fila tampoco
    // tiene UN costo que editar, y sin el guard `saveGroup` mandaba
    // `currency: undefined` y el backend elegía por su cuenta.
    if (filaSinUnaPata(p)) {
      const porPata = new Map()
      for (const l of (p._lots || [])) {
        // Por (broker, MONEDA): con lotes en dos monedas dentro del mismo
        // broker, agrupar sólo por broker volvería a juntar lo que no se puede.
        const k = `${l.broker}\u0000${_ccyDeLote(l)}`
        if (!porPata.has(k)) porPata.set(k, [])
        porPata.get(k).push(l)
      }
      // La moneda viaja con la pata: el selector rotulaba (y armaba el grupo) con
      // la moneda del BROKER, así que con 2+ lotes en pesos dentro de la pata USD
      // la edición viajaba con currency USD y el servidor (`_group_lots`, que
      // filtra por moneda) editaba los lotes EN DÓLARES en vez de los de pesos.
      setEditPickFrom([...porPata.values()].map(lots => ({
        broker: lots[0].broker, lots, moneda: _ccyDeLote(lots[0]) })))
      setModal('edit-picker')
      return
    }
    setGroupTarget(p)
    setGroupCtx(null)
    setModal('edit-group')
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
      setModal(null)
      loadAll()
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

  // Número tolerante a la coma decimal, que es lo que se tipea acá. Antes, con
  // el campo como `<input type="number">`, tipear "1448,6" podía llegar tal cual
  // y `+valor` daba NaN → se mandaba null y el backend BORRABA el TC que ya
  // estaba. El parseo lo hace parseNum (utils/format), el único de la app: la
  // copia local que vivía en esta línea sólo cambiaba la coma por punto y por eso
  // leía "1.448,60" como 1,448. Se conserva el `> 0` porque un TC en cero es
  // inválido (división por cero) y tiene que viajar como null.
  function _numLoose(v) {
    const n = parseNum(v)
    return Number.isFinite(n) && n > 0 ? n : null
  }

  async function save() {
    const body = {
      ...form,
      buy_price: parseNumOrNull(form.buy_price),
      quantity: parseNumOrNull(form.quantity),
      invested: parseNumOrNull(form.invested),
      // TC de compra: 0 o vacío → null. El backend exige tc_compra > 0 (un TC=0 es
      // inválido: div-by-zero). Antes mandábamos tc_compra:0 → el PUT daba 422 y,
      // sin manejo de error, el modal fallaba EN SILENCIO ("el botón no guarda").
      // Muchas posiciones importadas vienen con TC=0 → no se podían editar.
      tc_compra: _numLoose(form.tc_compra),
      // Precio actual a mano: sólo para lo que no cotizamos solos. Vacío → null,
      // así el activo vuelve a valuarse por el precio de mercado si algún día
      // empieza a cotizar (mandar 0 lo dejaría clavado en cero).
      price_override: _numLoose(form.price_override),
      commissions: parseNum(form.commissions) || 0,
      entry_date: form.entry_date || null,
      // Moneda del lote (mismo ticker en ARS vs USD). Vacío → el backend la
      // infiere del broker.
      currency: form.currency || null,
    }
    // MAN-03: no guardar posiciones rotas. Sin activo/cantidad/precio quedan
    // valuadas en $0 y el usuario concluye que "la app no funciona".
    if (!form.is_cash) {
      if (!body.asset || !String(body.asset).trim()) {
        return toast.push('Ingresá el activo (ticker).', { type: 'warn' })
      }
      if (!body.quantity || body.quantity <= 0) {
        return toast.push('Ingresá una cantidad válida (mayor a 0).', { type: 'warn' })
      }
      if (body.buy_price == null && body.invested == null) {
        return toast.push('Ingresá el precio de compra o el monto invertido.', { type: 'warn' })
      }
    }
    // try/catch: si el backend rechaza (422/400/red), mostramos un toast y NO
    // cerramos el modal (así el usuario puede corregir). Antes el error se tragaba
    // → el botón "no hacía nada".
    try {
      if (modal === 'edit') {
        await api.put(`/positions/${form.id}`, body)
      } else {
        await api.post('/positions', body)
        // Activación: milestone "cargó su primera posición" (GA4 lo dedup por user).
        track('position_add_completed', { source: 'desktop', asset: body.asset, broker: body.broker })
      }
      setModal(null)
      loadAll()
    } catch (e) {
      // `e.response.data.detail` es la forma de AXIOS, y en este proyecto no hay
      // axios: `api.js` usa fetch y arma el error con { message, status, payload }.
      // O sea que `detail` daba SIEMPRE undefined y el toast caía siempre al
      // genérico — el usuario veía "Revisá los datos" incluso cuando el backend
      // devolvía un 500 explicando la causa exacta. El error real nunca llegaba
      // a la pantalla y tampoco quedaba en los logs del server: ciego de los dos
      // lados. Ahora leemos la forma que este cliente sí produce.
      toast.push(
        errorMessage(e) || 'No se pudo guardar la posición. Revisá los datos e intentá de nuevo.',
        { type: 'error' },
      )
    }
  }

  // Las posiciones IMPORTADAS ahora pasan por la cascada del backend (revierte el
  // cash, recalcula todo y deja el tombstone para que no resuciten al re-importar) y
  // devuelven token de deshacer. Puede bloquear con un mensaje claro (bono, compra ya
  // vendida en parte, lote de foto de tenencia) → hay que mostrarlo, antes el fallo
  // era silencioso porque no había try/catch.
  // Freno: mientras el borrado viaja, volver a abrir el menú y borrar otra vez
  // mandaba un segundo DELETE que terminaba en error después del éxito.
  const borrando = useEnVuelo()
  const del = (id) => borrando.correr(async () => {
    if (!await confirmar(
      '¿Eliminar esta posición?\n\n' +
      'Si vino de un import, se recalcula todo: efectivo, capital aportado, ' +
      'rendimiento y la curva de evolución. Deja de contar en todos los cálculos.'
    )) return
    try {
      const res = await api.delete(`/positions/${id}`)
      track('position_deleted', { source: 'desktop' })
      await loadAll()
      const token = res?.undo_token
      if (token) {
        toast.push('Posición borrada.', {
          type: 'success', duration: 12000, actionLabel: 'Deshacer',
          onAction: async () => {
            try {
              await api.post(`/operations/undo/${token}`)
              await loadAll()
              toast.push('Listo, la restauramos.', { type: 'success' })
            } catch (ex) {
              toast.push(ex?.message || 'No se pudo deshacer.', { type: 'error', duration: 8000 })
            }
          },
        })
      } else {
        toast.push('Posición borrada.', { type: 'success' })
      }
    } catch (ex) {
      toast.push(ex?.message || 'No se pudo borrar la posición.', { type: 'error', duration: 8000 })
    }
  }, id)

  function openSell(p) {
    if (p.is_cash) return
    track('position_sell_started', { source: 'desktop' })
    // Lo que se vende es (cuenta, activo, MONEDA) — opcionesDeVenta. Si la fila
    // junta compras en pesos y en dólares, se pregunta cuál; si es una sola
    // moneda (aunque viva en Cocos y en Cocos · USD) va directo: el servidor
    // busca los lotes en toda la cuenta igual.
    const opciones = opcionesDeVenta(p._lots || [p], brokers)
    if (opciones.length > 1) {
      setSellPickFrom(p._lots || [])
      setSellQuery('')
      setModal('sell-selector')
      return
    }
    if (!opciones.length) return
    abrirVenta(opciones[0], filaSinUnaPata(p) ? opciones[0].lots[0] : p)
  }

  // `o`: la opción de venta (cuenta, activo, moneda). `p`: una fila o lote de
  // ella, sólo para sugerir el precio de hoy.
  function abrirVenta(o, p) {
    // Moneda de la venta = la del LOTE (el mismo ticker se puede tener en ARS y
    // USD). Define qué lotes consume el FIFO y la sugerencia de precio/tc.
    const sellCcy = o.moneda
    const isARS = sellCcy === 'ARS'
    // El precio sugerido sale del MISMO helper que usa mobile. Antes cada pantalla
    // lo derivaba de su propio motor de filas (acá calcARS/calcUSDT, allá una key
    // escrita a mano) y por eso la misma venta se prefilleaba distinto según el
    // aparato.
    //
    // NO es delta 0 exacto, y la diferencia está sólo en el BORDE del guard
    // anti-distorsión: calcARS/calcUSDT comparaban valor contra costo total
    // (`invested + commissions`) y el helper compara precio contra `buy_price`,
    // los dos por unidad. Con comisiones grandes el ratio no da idéntico, así que
    // un caso justo en el límite (×50) puede caer de un lado distinto. En todo lo
    // demás el número es el mismo: las ramas están reproducidas una por una.
    const suggested = sellPriceSuggestion(p, prices, {
      enPesos: isARS,
      cedearRate: tcCedear,
      tcCripto,
      isExchange: exchangeBrokers.has(p.broker),
    })
    setSellForm({
      // La pata de esa moneda: ahí entra lo cobrado (y el servidor la vuelve a
      // resolver con _pata_de_la_moneda).
      broker: o.broker,
      asset: o.asset,
      currency: sellCcy,
      quantity: '',
      // Con coma (numACampo): un "12.345" crudo se leía doce mil al corregirlo.
      exit_price: suggested != null ? numACampo(+suggested.toFixed(4)) : '',
      tc_venta: isARS ? numACampo(+tcValuacion.toFixed(2)) : '',
      date: today(),
      commissions: '',
    })
    setModal('sell')
  }

  async function confirmSell() {
    // Se lee con la misma función que dibuja el modal (utils/formulariosCartera).
    const { body, error } = cuerpoDeVenta(sellForm)
    if (error) return toast.push(error, { type: 'warn' })
    try {
      const res = await api.post('/positions/sell', body)
      track('position_sold', { source: 'desktop', asset: body.asset, broker: body.broker })
      setModal(null)
      loadAll()
      // Mensaje breve
      if (res.closed_count > 1) {
        // FIFO cerró múltiples lotes
      }
    } catch (e) {
      toast.push('No se pudo registrar la venta: ' + e.message, { type: 'error' })
    }
  }

  function openCashFlow(p, direction) {
    // Desde la fila de efectivo: la moneda es la de ESA caja (la de pesos de
    // Cocos o la de dólares de 'Cocos · USD'). formularioDeCaja es el mismo
    // armado que usa el celular.
    setCashFlowForm(formularioDeCaja({
      brokers, positions, brokerName: p.broker,
      moneda: cuentaDe(p.broker, brokers) !== p.broker ? 'USD' : 'ARS',
      direction, date: hoyISO(),
    }))
    setModal('cashflow')
  }

  // ─── Entradas del botón «Registrar» del menú lateral ───────────────────
  // Entrypoints generales que NO requieren contexto previo (a diferencia
  // de los 3-puntitos por fila). Pensados para users que quieren registrar
  // una operación sin tener que buscar la posición en la grilla primero.
  // Fueron los botones del encabezado (Compra, Venta, Cash) hasta 2026-10-11.

  // El pedido llega por la dirección. Se guarda y la dirección se limpia en el
  // acto: recargar la página no tiene que volver a abrir el formulario.
  useEffect(() => {
    const accion = accionDelPedido(location.search)
    if (!accion) return
    setPedido(accion)
    navigate('/posiciones', { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search])

  useEffect(() => {
    if (!pedido) return
    if (!datosListos) {
      // La carga falló: sin las listas no hay formulario que abrir, y callarse
      // dejaría al usuario mirando la Cartera sin saber qué pasó.
      if (cargaTerminada) {
        setPedido(null)
        toast.push('No pudimos cargar tu cartera, así que no se abrió el formulario. Tocá Reintentar y volvé a elegir qué registrar.', { type: 'error', duration: 8000 })
      }
      return
    }
    setPedido(null)
    atenderPedido(pedido)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedido, datosListos, cargaTerminada])

  function atenderPedido(accion) {
    if (!brokers.length) {
      toast.push('Primero sumá el broker donde tenés tus inversiones.', { type: 'info' })
      return
    }
    if (accion === 'comprar') openAdd()
    // Con una sola tenencia la venta va directo al formulario, que sugiere el
    // precio de hoy. Si los precios todavía no llegaron (el pedido se atiende
    // apenas hay posiciones, sin esperarlos) pasa por el selector: para cuando
    // el usuario la elige ya están, y no se queda mirando la Cartera sin que
    // pase nada.
    else if (accion === 'vender') openSellFromHeader({ directoSiHayUna: cargaTerminada })
    else if (accion === 'depositar') openCashMenu('deposit')
    else if (accion === 'retirar') openCashMenu('withdraw')
    else if (accion === 'convertir') openConvertMenu()
  }

  function openSellFromHeader({ directoSiHayUna = true } = {}) {
    setSellPickFrom(null)          // desde el header se listan TODAS
    setSellQuery('')
    // Filtramos posiciones cash (no se "venden", se retiran). Si hay 1 sola
    // saltamos el selector — es la única opción posible.
    const opciones = opcionesDeVenta(positions, brokers)
    if (opciones.length === 0) {
      setModal('sell-empty')
      return
    }
    if (opciones.length === 1 && directoSiHayUna) {
      abrirVenta(opciones[0], opciones[0].lots[0])
      return
    }
    setModal('sell-selector')
  }

  function openCashMenu(direction) {
    // Pre-popular con el primer broker disponible y con lo que se eligió en el
    // menú (depósito o retiro). El user puede cambiar broker y direction
    // adentro del modal antes de continuar.
    setCashMenuForm({
      broker: brokersParaElegir(brokers)[0]?.name || '',
      direction,
      moneda: 'ARS',
    })
    setModal('cash-menu')
  }

  // «Movimiento»: pesos ↔ dólares adentro de una cuenta. Con una sola caja
  // convertible va directo al formulario; con varias (o ninguna) pregunta.
  function openConvertMenu() {
    const cajas = cajasParaConvertir(positions, brokers)
    if (cajas.length === 1) {
      openConvert(cajas[0].p, cajas[0].direction)
      return
    }
    setModal('convert-menu')
  }

  function continueCashMenu() {
    // Después de elegir broker + direction en el cash-menu modal, abrimos
    // el cashflow modal estándar. Buscamos la posición cash existente del
    // broker para que `available` (saldo para retiros) sea preciso. Si el
    // broker no tiene cash todavía, usamos available=0.
    const brokerName = cashMenuForm.broker
    if (!brokers.some(b => b.name === brokerName)) return
    // La cuenta + la moneda elegida → la caja real (Cocos en dólares = la de
    // 'Cocos · USD'), con SU saldo como tope del retiro.
    setCashFlowForm(formularioDeCaja({
      brokers, positions, brokerName, moneda: cashMenuForm.moneda,
      direction: cashMenuForm.direction, date: hoyISO(),
    }))
    setModal('cashflow')
  }

  function openConvert(p, direction) {
    // p es la posición cash desde la cual se inicia la conversión.
    // Para usd_to_ars guardamos también el `tc_compra` promedio del cash USD
    // para poder previsualizar el P&L cambiario en el modal.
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
    setModal('convert')
  }

  async function confirmConvert() {
    // Se lee con la misma función que dibuja el modal (utils/formulariosCartera).
    const { body, error } = cuerpoDeConversion(convertForm)
    if (error) return toast.push(error, { type: 'warn' })
    // Validar saldo según dirección
    const debit = convertForm.direction === 'ars_to_usd' ? body.ars_amount : body.usd_amount
    if (debit > convertForm.available + 0.001) {
      const curr = convertForm.direction === 'ars_to_usd' ? 'ARS' : 'USD'
      return toast.push(`Saldo insuficiente. Disponible: ${convertForm.available.toFixed(2).replace('.', ',')} ${curr}.`, { type: 'warn' })
    }
    try {
      await api.post('/conversions', body)
      setModal(null)
      loadAll()
    } catch (e) {
      toast.push('Ocurrió un error: ' + e.message, { type: 'error' })
    }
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
        date: cashFlowForm.date,
        // Dólares "en Cocos" → la caja de 'Cocos · USD' (la crea si no existe).
        currency: cashFlowForm.moneda || null,
        // El backend resuelve el dólar por la FECHA; esto queda de fallback para
        // cuando no hay cotización guardada de ese día.
        tc_blue: tcValuacion,
      })
      track('cash_flow_recorded', { source: 'desktop', broker: cashFlowForm.broker, direction: cashFlowForm.direction })
      setModal(null)
      loadAll()
    } catch (e) {
      toast.push('Ocurrió un error: ' + e.message, { type: 'error' })
    }
  }

  const sortCash = arr => [...arr.filter(p => !p.is_cash), ...arr.filter(p => p.is_cash)]

  // Clave de orden de una posición o agregado, igual a lo que muestra la fila.
  // Para bonos con cobranzas el P&L se aumenta con la contribución de cupones
  // (mismo criterio que la celda). Brokers ARS usan valor/P&L en USD como clave.
  function _rowSortKeys(p, isARS) {
    const c = isARS ? calcARS(p) : calcUSDT(p)
    const dv = dvFor(p, isARS)
    const isBond = isBondPosition(p) && !p.is_cash
    // El MISMO resumen que usa la celda (por todas las patas del grupo). Con
    // la clave de una sola pata, una fila de cuenta unificada se ORDENABA por
    // un P&L sin cupones mientras MOSTRABA uno con cupones: la tabla quedaba
    // ordenada por un número que no estaba en pantalla.
    // La ganancia de la fila es SÓLO por precio (no realizada): lo cobrado del
    // bono es realizado y se muestra aparte, nunca sumado (misma regla que los
    // dividendos, 2026-10-09). Ordena por el mismo número que muestra la celda.
    const adjPnl = isARS ? c.pnlArs : c.pnl
    const adjPnlPct = c.pnlPct
    return {
      value:  isARS ? c.valueUsd : c.value,
      pnl:    adjPnl,
      pnlPct: adjPnlPct,
      dayPct: dv ? dv.pct : null,
      qty:    p.quantity ?? null,
      name:   (p.asset || '').toUpperCase(),
    }
  }

  // Comparador descendente que empuja los null al fondo (sin generar NaN).
  const _descNum = (a, b) => {
    if (a == null && b == null) return 0
    if (a == null) return 1
    if (b == null) return -1
    return b - a
  }

  // Comparador de posiciones/grupos según `sortBy` (default: valor desc).
  function _posComparator(isARS) {
    return (pa, pb) => {
      const a = _rowSortKeys(pa, isARS)
      const b = _rowSortKeys(pb, isARS)
      switch (sortBy) {
        case 'pnl_usd': return _descNum(a.pnl, b.pnl)
        case 'pnl_pct': return _descNum(a.pnlPct, b.pnlPct)
        case 'day_pct': return _descNum(a.dayPct, b.dayPct)
        case 'qty':     return _descNum(a.qty, b.qty)
        case 'name':    return a.name.localeCompare(b.name)
        default:        return _descNum(a.value, b.value)
      }
    }
  }

  function sortPositions(arr, isARS) {
    const noCash = arr.filter(p => !p.is_cash)
    const cash = arr.filter(p => p.is_cash)
    noCash.sort(_posComparator(isARS))
    return [...noCash, ...cash]
  }

  // Posición agregada sintética de varios lotes del mismo (broker, asset):
  // cantidad/invertido/comisiones sumados + precio compra promedio ponderado.
  // El P&L no realizado de la posición abierta = valor − costo (independiente
  // del orden de lotes), así que sumar los lotes ABIERTOS da el costo FIFO
  // La moneda de un lote, en un solo lugar. Sale de `p.currency` (que estampa el
  // backend); si falta, se infiere: un lote en el sub-broker '· USD' es USD, y si
  // no, manda el contexto del broker. `isARS` es ese contexto y sólo se usa como
  // último recurso — en la tarjeta unificada, donde conviven las dos patas, no
  // hay un contexto único, así que ahí importa que `p.currency` venga estampado.
  function _ccyDeLote(p, isARS = false) {
    const c = (p.currency || '').toUpperCase()
    if (c === 'ARS') return 'ARS'
    if (c === 'USD' || c === 'USDT') return 'USD'
    // ⚠️ SIN `currency` ESTAMPADA manda el BROKER REAL del lote, no un default.
    // No es un caso raro: CINCO `INSERT INTO positions` del backend omiten la
    // columna (el cash inicial de POST /api/brokers, `_adjust_broker_cash` y los
    // otros caminos de efectivo), así que TODO el efectivo nace con currency
    // NULL. Con un default a USD, los pesos de la caja de un broker ARS se
    // valuaban como dólares — y en la tarjeta unificada, además, empataban con
    // la pata dólar y la fila dejaba de detectarse como mixta.
    const b = _brokerDe(p.broker)
    if (b) return (b.currency || '').toUpperCase() === 'ARS' ? 'ARS' : 'USD'
    // Broker desconocido (posición huérfana de un rename viejo): última red.
    if (isArUsdBroker(p.broker)) return 'USD'
    return isARS ? 'ARS' : 'USD'
  }

  // Índice por nombre — `brokers.find` dentro de un map por fila es O(n·m).
  const _brokersPorNombre = new Map((brokers || []).map(b => [b.name, b]))
  const _brokerDe = name => _brokersPorNombre.get(name)

  // correcto. id 'agg:...' la distingue de una posición real (no se edita/borra).
  function _buildAgg(asset, lots, ccy) {
    const totalQty = lots.reduce((s, x) => s + (x.quantity || 0), 0)
    const totalInv = lots.reduce((s, x) => s + (x.invested || 0), 0)
    const totalComm = lots.reduce((s, x) => s + (x.commissions || 0), 0)
    const overrides = [...new Set(lots.map(x => x.price_override).filter(v => v != null))]
    const dates = lots.map(x => x.entry_date).filter(Boolean).sort()
    // ¿Los lotes vienen de más de una pata de la cuenta, o de más de una moneda?
    // Sólo puede pasar en la tarjeta unificada (el pool cruza padre y sub-broker).
    const brokersDelGrupo = [...new Set(lots.map(x => x.broker))]
    const multiBroker = brokersDelGrupo.length > 1
    const multiCcy = new Set(lots.map(x => _ccyDeLote(x))).size > 1
    return {
      id: `agg:${brokersDelGrupo.join('+')}:${asset}:${ccy || ''}`,
      // `broker: null` cuando la fila cruza patas: NUNCA lots[0].broker, que
      // sería arbitrario. El nombre del broker es el contrato de PRECIO
      // (`isArUsdBroker` decide con él si un CEDEAR cotiza por su `.BA` o por el
      // ticker US) y además es a dónde iría a parar una venta o una edición. Con
      // null, las acciones de escritura tienen que preguntar por cuál pata.
      broker: multiBroker ? null : lots[0].broker,
      _multiBroker: multiBroker,
      // Con lotes de dos monedas no hay un precio promedio con unidad: 100 GGAL
      // a ARS 1.000 más 50 a US$0,80 daría 100.040/150 = 666,93, que no es
      // ninguna de las dos cosas. La fila lo muestra como '—' y el desglose por
      // lote sigue teniendo el precio real de cada compra.
      _multiCcy: multiCcy,
      _brokers: brokersDelGrupo,
      asset,
      currency: multiCcy ? null : (ccy || lots[0].currency || null),
      asset_type: lots[0].asset_type || null,
      is_cash: false,
      quantity: totalQty,
      // invested/buy_price crudos NO tienen sentido cruzando monedas: la fila
      // multi-moneda se valúa sumando `valuePos` lote por lote (cada uno con la
      // regla de SU broker) y no pasa por acá.
      invested: multiCcy ? null : totalInv,
      commissions: totalComm,
      buy_price: (multiCcy || !(totalQty > 0)) ? null : totalInv / totalQty,
      price_override: overrides.length === 1 ? overrides[0] : null,
      tc_compra: multiCcy ? null : lots[0].tc_compra,
      // _lots: los lotes reales, para rutear el costo USD POR LOTE (cada uno a su
      // tc_compra) en modo 'purchase' — dividir el costo sumado por UN solo tc_compra
      // daría un invertido USD erróneo y dependiente del orden de los lotes.
      _lots: lots,
      entry_date: dates[0] || null,
    }
  }

  // Agrupa por ticker → 1 fila por activo (vista default, sin ruido). Lote
  // único: la posición real tal cual (editar/eliminar siguen andando). Multi-
  // lote: fila agregada + los lotes quedan para expandir. Cash: sin agregar.
  // Devuelve grupos {key, p, lots, isAgg} ya ordenados (cash al final).
  //
  // `scopeKey` identifica la TABLA que va a dibujar estos grupos, y entra en la
  // key de cada grupo. Sin él, la key era `t:${asset}:${ccy}` y colisionaba
  // entre tablas: `expandedTickers` es un Set único de toda la página, así que
  // abrir los lotes de AL30 en IOL abría también los de AL30 en Balanz. La
  // convención correcta ya estaba en este mismo archivo — `expandedBonds` keyea
  // por broker y activo — sólo que la de acá no la seguía.
  //
  // `unified`: en la tarjeta de cuenta (padre + sub-broker "· USD") se agrupa por
  // TICKER solo, no por (ticker, moneda) — un renglón por activo, que es lo que
  // muestra el broker real. Lo único que no sobrevive a esa fusión es el precio
  // promedio, y por eso la fila mixta lo deja en '—'. Todo el resto (cantidad,
  // invertido, valor, P&L) sí se suma, una vez convertido a la moneda de display.
  function aggregateAndSort(arr, isARS, scopeKey = '', unified = false) {
    const cash = arr.filter(p => p.is_cash)
    const noCash = arr.filter(p => !p.is_cash)
    // Agrupar por (asset, MONEDA): el MISMO ticker se puede tener en pesos Y en
    // dólares en el mismo broker (dólar-MEP) → dos filas separadas, cada una con su
    // P&L/valuación. La moneda sale de p.currency (estampada por el backend); si
    // falta, se infiere (sub-broker '· USD' → USD; si no, el contexto del broker).
    const byAsset = new Map()
    for (const p of noCash) {
      const ccy = _ccyDeLote(p, isARS)
      // En la cuenta unificada la clave es sólo el ticker: el mismo activo
      // comprado en pesos y por dólar-MEP es UNA posición para el usuario.
      const k = unified ? p.asset : `${p.asset}::${ccy}`
      if (!byAsset.has(k)) byAsset.set(k, { asset: p.asset, ccy, lots: [] })
      byAsset.get(k).lots.push(p)
    }
    const groups = []
    for (const [, { asset, ccy, lots }] of byAsset) {
      const key = `t:${scopeKey}:${asset}:${unified ? '*' : ccy}`
      groups.push(lots.length === 1
        ? { key, p: lots[0], lots, isAgg: false }
        : { key, p: _buildAgg(asset, lots, ccy), lots, isAgg: true })
    }
    const cmp = _posComparator(isARS)
    groups.sort((ga, gb) => cmp(ga.p, gb.p))
    const cashGroups = cash.map(c => ({ key: `cash:${c.id}`, p: c, lots: [c], isAgg: false }))
    return [...groups, ...cashGroups]
  }

  // Aplana grupos a filas de tabla: fila del activo + (si el agregado está
  // expandido) sus lotes. Flags por fila: isAgg (resumen multi-lote, con
  // chevron), isLot (lote dentro de un agregado, atenuado), lotCount.
  function flattenGroups(groups) {
    const rows = []
    for (const g of groups) {
      rows.push({ key: g.key, p: g.p, isAgg: g.isAgg, isLot: false, lotCount: g.lots.length })
      if (g.isAgg && (lotesVisibles || expandedTickers.has(g.key))) {
        for (const lot of g.lots) {
          rows.push({ key: `${g.key}:${lot.id}`, p: lot, isAgg: false, isLot: true, lotCount: 0 })
        }
      }
    }
    return rows
  }

  // Costo USD ruteado por el modo (columna INV. USD). Para un agregado multi-lote
  // suma POR LOTE (cada uno a su tc_compra) — sin esto, en 'purchase' dividir el costo
  // sumado por el tc_compra del primer lote da un invertido erróneo y dependiente del
  // orden, y no reconcilia con el subtotal del broker (que itera por-lote). En 'today'
  // Σ(cost_i/rate) === Σcost/rate → byte-idéntico.
  function routedInvUsd(p, rate) {
    const lots = p._lots
    if (lots && lots.length) {
      return lots.reduce((s, l) => s + ((l.invested || 0) + (l.commissions || 0)) / costBasisRate(l, rate, costBasis), 0)
    }
    return ((p.invested || 0) + (p.commissions || 0)) / costBasisRate(p, rate, costBasis)
  }

  // Precio promedio por unidad en USD, ruteado por el modo (columna "Precio
  // prom." en vista dólares). La lógica vive en valuation.js para poder testearla
  // pura; acá solo inyectamos el modo activo. Ver avgCostUsdPerUnit.
  function routedAvgPriceUsd(p, rate, isArsBroker) {
    return avgCostUsdPerUnit(p, rate, costBasis, isArsBroker,
      { tcCripto, cedearRate: tcCedear, esExchange: (l) => exchangeBrokers.has(l.broker) })
  }

  // Cripto comprada en DÓLARES que vive en un broker EN PESOS → el MISMO helper
  // que usa el motor (valuePositionLot rama 3b). Antes la fila caía en el camino
  // de los pesos: costo USD ÷ dólar y precio en pesos contra costo en dólares.
  function criptoUsdEnArs(p) {
    return cryptoUsdLotValue(p, prices, { cedearRate: tcCedear, tcCripto, isExchange: exchangeBrokers.has(p.broker) })
  }

  function calcUSDT(p) {
    if (p.is_cash) return { value: p.invested, pnl: 0, pnlPct: 0, price: null, investedUsd: p.invested }
    // La tabla de la cuenta unificada (padre ARS + "· USD") manda por acá los lotes
    // EN DÓLARES del padre. Para la cripto, el broker real es en pesos: se valúa
    // igual que en su total (calcARS / el motor), no como si viviera en el "· USD"
    // — eso leía el ticker pelado que el riel en pesos no pide, y sin el factor.
    if (cryptoCostInUsd(p) && _brokerDe(p.broker)?.currency === 'ARS') {
      const c = criptoUsdEnArs(p)
      const pnl = c.valueUsd - c.investedUsd
      return { value: c.valueUsd, pnl, pnlPct: c.investedUsd > 0 ? pnl / c.investedUsd : 0, price: c.priceUsd, investedUsd: c.investedUsd }
    }
    // Lote en PESOS (currency='ARS') en una cuenta USD → estilo-ARS por el MEP
    // (tcCedear): costo Y valor a USD por el mismo rate. Sin esto el costo en pesos
    // se contaba como dólares (P&L de la fila roto). investedUsd = realCost/tcCedear
    // alimenta la columna "Invertido" (no los pesos crudos como dólares).
    if (costInPesos(p)) {
      // Costo DISPLAY: en modo 'purchase' va al tc_compra del lote (los USD que
      // realmente puso); en 'today' al MEP (byte-idéntico). El VALOR (línea abajo)
      // siempre va al MEP de hoy. No hay guard en esta rama → sin flip. Multi-lote:
      // suma por-lote (routedInvUsd), no divide el costo sumado por un solo tc_compra.
      const realCost = routedInvUsd(p, tcCedear)
      const priceArs = p.price_override ?? prices[priceSymbol(p.asset, true, p.asset_type)]
      if (priceArs == null) return { value: null, pnl: null, pnlPct: null, price: null, investedUsd: realCost }
      const value = (priceArs * p.quantity) / tcCedear
      const pnl = value - realCost
      return { value, pnl, pnlPct: realCost > 0 ? pnl / realCost : 0, price: priceArs / tcCedear, investedUsd: realCost }
    }
    let price
    if ((p.asset_type === 'CEDEAR' || isArUsdBroker(p.broker)) && !isCrypto(p.asset) && !isFciSym(p.asset) && p.price_override == null) {
      // Instrumento de BYMA en broker USD: CEDEAR o acción AR (PAMP/YPFD) en un
      // sub-broker "· USD". Se valúa por su precio LOCAL .BA (ARS) ÷ MEP, NO por
      // el ticker US (MELI se preciaría a ~US$1.600 en vez de ~14; PAMP/YPFD ni
      // existen como acción US → quedaban en "—"). El FCI-USD NO entra: su precio
      // es el NAV en USD (va al else, sin ÷MEP); sin excluirlo, un FCI ruteado a
      // un "· USD" se dividía por el MEP → colapsaba al costo.
      const priceArs = prices[priceSymbol(p.asset, true, p.asset_type)]
      price = priceArs != null ? priceArs / tcCedear : null
    } else {
      // Key normalizada primero (BRK.B → 'BRK-B', la que el fetch pide), fallback
      // a la cruda. CEDEAR solo llega acá con override (la rama .BA lo captura).
      price = p.price_override ?? prices[priceSymbol(p.asset, false, p.asset_type)] ?? prices[p.asset]
    }
    // Cripto de una cuenta EN PESOS se valúa al cripto-dólar (~spot+4%). Acá el riel
    // es DÓLARES (calcUSDT), así que el factor es 1: la persona puso dólares y el
    // broker le muestra dólares, no hay pesos que convertir. Cuando aplica, escala
    // valor y costo por igual y el P&L% queda invariante.
    const f = cryptoBrokerFactor(p.asset, exchangeBrokers.has(p.broker), p.price_override != null, tcCripto, tcCedear, 'USD')
    // Cost basis = invested + commissions (las comisiones de compra son costo real).
    const realCost = ((p.invested || 0) + (p.commissions || 0)) * f
    if (price == null) return { value: null, pnl: null, pnlPct: null, price: null, investedUsd: realCost }
    const value = price * p.quantity * f
    // Guard anti-distorsión (mismo que el total del broker): si el valor de mercado
    // se va absurdamente lejos del costo — típico bono/ON con precio manual en
    // convención per-100 → ×100 — NO lo confiamos y mostramos costo (P&L 0).
    if (!trustMktValue(value, realCost, p.asset_type, p.price_override != null)) {
      return { value: realCost, pnl: 0, pnlPct: 0, price: null, investedUsd: realCost }
    }
    const pnl = value - realCost
    return { value, pnl, pnlPct: realCost > 0 ? pnl / realCost : 0, price, investedUsd: realCost }
  }

  // OJO CON EL TIPO DE CAMBIO: la conversión a USD va al dólar-MEP (tcCedear),
  // NO al blue. El TOTAL del pie sale de computeBrokerValue → valuePositionLot,
  // que en un broker ARS usa cedearRate para TODO (tenencias Y cash, ver el
  // comentario de la rama 1 en valuation.js). Esta función usaba tcValuacion, así que
  // cada fila salía MEP/blue veces más grande que su aporte al total: con un MEP
  // ~13% arriba del blue, 10 filas que sumaban USD 64.147,88 daban un TOTAL de
  // USD 56.582,51. El ratio era uniforme —cash incluido— justamente porque era
  // el tipo de cambio y no una fila puntual.
  function calcARS(p) {
    if (p.is_cash) {
      return { valueArs: p.invested, valueUsd: p.invested / tcCedear, pnlArs: 0, pnlUsd: 0, pnlPct: 0, priceArs: null }
    }
    // Espejo de costInPesos: lote de COSTO EN DÓLARES (bono/ON/FCI-USD, o CEDEAR
    // comprado en dólar-MEP → currency='USD') que vive en un broker ARS (Balanz
    // importa cada pata en su moneda). El costo YA está en USD → NO se divide por
    // el MEP; el valor va por el tipo de instrumento (usdLotValue). Sin esto, el
    // path .BA de abajo dividía el costo USD por el MEP y el guard descartaba el
    // precio real → la tenencia dólar colapsaba (~1/MEP). El lado ARS se deriva
    // ×tcCedear para que la columna en pesos siga cerrando.
    if (costInUsd(p)) {
      const { investedUsd, valueUsd, priceUsd } = usdLotValue(p, prices, tcCedear)
      const pnlUsd = valueUsd - investedUsd
      return {
        valueArs: valueUsd * tcCedear,
        valueUsd,
        pnlArs: pnlUsd * tcCedear,
        pnlUsd,
        pnlPct: investedUsd > 0 ? pnlUsd / investedUsd : 0,
        priceArs: priceUsd != null ? priceUsd * tcCedear : null,
        invUsd: investedUsd,
      }
    }
    // Lo mismo para la CRIPTO comprada en dólares (costInUsd la excluye).
    if (cryptoCostInUsd(p)) {
      const c = criptoUsdEnArs(p)
      const pnlUsd = c.valueUsd - c.investedUsd
      return {
        valueArs: c.valueUsd * tcCedear,
        valueUsd: c.valueUsd,
        pnlArs: pnlUsd * tcCedear,
        pnlUsd,
        pnlPct: c.investedUsd > 0 ? pnlUsd / c.investedUsd : 0,
        priceArs: c.priceUsd != null ? c.priceUsd * tcCedear : null,
        invUsd: c.investedUsd,
      }
    }
    const priceArs = p.price_override ?? prices[priceSymbol(p.asset, true)]
    if (priceArs == null) return { valueArs: null, valueUsd: null, pnlArs: null, pnlUsd: null, pnlPct: null, priceArs: null }
    // Cost basis ARS = invested + commissions (ambos en pesos para broker ARS).
    const realCostArs = (p.invested || 0) + (p.commissions || 0)
    const valueArs = priceArs * p.quantity
    // Guard anti-distorsión (ver calcUSDT): bono/ON con precio manual per-100 → ×100.
    // Guardea con realCostArs (pesos NATIVOS, mode-independent) → el modo 'purchase'
    // nunca afloja el guard. La columna INV USD (invUsd) sí va al tc_compra.
    if (!trustMktValue(valueArs, realCostArs, p.asset_type, p.price_override != null)) {
      const invUsd = routedInvUsd(p, tcCedear)
      return { valueArs: realCostArs, valueUsd: invUsd, pnlArs: 0, pnlUsd: 0, pnlPct: 0, priceArs: null, invUsd }
    }
    const pnlArs = valueArs - realCostArs
    const valueUsd = valueArs / tcCedear
    // Costo USD de la columna INV USD: en modo 'today' al blue actual (FX-neutral,
    // el default histórico); en 'purchase' al tc_compra del lote (los USD reales
    // invertidos → el P&L USD absorbe la devaluación). El valor sigue al blue de hoy.
    // Multi-lote: suma por-lote (routedInvUsd), no divide el costo sumado por un tc.
    const invUsd = routedInvUsd(p, tcCedear)
    const pnlUsd = valueUsd - invUsd
    return { valueArs, valueUsd, pnlArs, pnlUsd, pnlPct: realCostArs > 0 ? pnlArs / realCostArs : 0, priceArs, invUsd }
  }

  // ── Valuación de una FILA de la tabla ────────────────────────────────────
  // Una fila AGREGADA se valúa SUMANDO sus lotes, no re-valuando el agregado como
  // si fuera una posición sola. `_buildAgg` aplana los campos que deciden CÓMO se
  // valúa: `asset_type` sale de lots[0] (si un ticker tiene lotes CEDEAR y otros
  // con asset_type NULL, toda la fila se precia con el criterio del primero) y
  // `price_override` sobrevive solo si TODOS los lotes tienen el mismo. Además
  // `trustMktValue` corría sobre el agregado en vez de lote por lote.
  //
  // Eso hacía que la suma de las filas NO diera el TOTAL del pie, que se calcula
  // con computeBrokerValue sobre los lotes CRUDOS (bposRaw). Reportado con captura:
  // 10 filas que sumaban USD 64.147,88 sobre un TOTAL de USD 56.582,51.
  //
  // Es el mismo ruteo por-lote vía `p._lots` que ya hacen routedInvUsd y
  // avgCostUsdPerUnit para el COSTO; esto lo extiende al VALOR. Sin `_lots` (fila
  // real, lote único) el comportamiento es idéntico al de antes.
  function calcRowUSDT(p) {
    const lots = p._lots
    if (!lots || lots.length < 2) return calcUSDT(p)
    return sumRowUSDT(lots.map(calcUSDT))
  }

  function calcRowARS(p) {
    const lots = p._lots
    if (!lots || lots.length < 2) return calcARS(p)
    return sumRowARS(lots.map(calcARS))
  }

  // ── Valuación de una fila de la tarjeta de CUENTA (padre + sub-broker) ────
  // Shape único para las dos patas, porque en la tabla unificada conviven en la
  // misma lista. Devuelve SIEMPRE `valueUsd` (la moneda común, en la que se
  // suman los totales) y, cuando existe MEDIDO, también `valueArs`.
  //
  // Por qué las dos y no sólo USD: en un broker ARS los pesos son el número
  // NATIVO (el que el usuario cargó) y el dólar es el derivado. Devolver sólo
  // USD y multiplicar de vuelta metería un ida y vuelta de redondeo en la
  // pantalla de una cuenta que ni siquiera tiene sub-broker. `valueArs: null`
  // significa "no lo medí, derivalo del USD", no "vale cero" — que es
  // exactamente la trampa de `computeBrokerValue` para brokers USD.
  //
  // EL PRECIO PROMEDIO SÍ SE MUESTRA, también en la fila que fusiona monedas.
  // Lo que no tiene unidad es `Σinvested / Σqty` con los montos CRUDOS (100.000
  // pesos + 40 dólares / 150 = 666,93, que no es ninguna de las dos cosas).
  // Convirtiendo ANTES de dividir, el promedio es real: (100.000 + 58.000)/150 =
  // ARS 1.053,33, que es efectivamente lo que pagó por unidad. Por eso el
  // promedio sale de `investedX / quantity` en cada moneda, y no de `buy_price`.
  //
  // Esto vale porque las dos patas del par tienen el MISMO instrumento — cambia
  // la moneda con la que se pagó, no la cosa comprada. NO valdría entre un CEDEAR
  // y la acción real del mismo ticker, donde una unidad no es la misma unidad (hay
  // un ratio de conversión de por medio); pero eso son dos brokers distintos, no
  // las dos patas de uno.
  function calcRowCuenta(p) {
    if (p._multiCcy) {
      // Fila que fusiona monedas: se suma lote por lote con `valuePos`, que
      // rutea cada uno por la regla de SU broker real.
      const lots = p._lots || [p]
      let valueUsd = 0, investedUsd = 0
      for (const l of lots) {
        const v = valuePos(l)
        valueUsd += v.valueUsd || 0
        investedUsd += v.investedUsd || 0
      }
      const pnlUsd = valueUsd - investedUsd
      const qty = p.quantity || 0
      return {
        valueUsd, investedUsd, pnlUsd,
        pnlPct: investedUsd > 0 ? pnlUsd / investedUsd : null,
        valueArs: null, investedArs: null, pnlArs: null,   // derivar ×tc
        // Precio actual = valor / cantidad. Las dos patas del par cotizan por el
        // MISMO símbolo (el `.BA`; la pata dólar sólo lo divide por el MEP), así
        // que hay un precio de mercado único y lo único que cambia es la moneda
        // en la que se expresa. Derivarlo del valor en vez de leer un símbolo
        // tiene además la ventaja de que la fila SIEMPRE cierra consigo misma:
        // precio × cantidad = el valor que se muestra al lado, incluso si algún
        // lote cayó a costo por falta de cotización.
        priceLocal: qty > 0 ? valueUsd / qty : null,
        avgUsd: qty > 0 ? investedUsd / qty : null,
        avgArs: null,                                       // derivar ×tc
        ccy: null,
      }
    }
    const qty = p.quantity || 0
    const ccy = _ccyDeLote(p)
    if (ccy === 'ARS') {
      const c = calcRowARS(p)
      const invUsd = c.invUsd ?? routedInvUsd(p, tcValuacion)
      const invArs = (p.invested || 0) + (p.commissions || 0)
      return {
        valueUsd: c.valueUsd, investedUsd: invUsd,
        pnlUsd: c.pnlUsd, pnlPct: c.pnlPct,
        valueArs: c.valueArs, investedArs: invArs, pnlArs: c.pnlArs,
        priceLocal: c.priceArs,
        avgUsd: qty > 0 ? invUsd / qty : null,
        // Los pesos pagados, sin comisiones: la MISMA regla que la sección de una
        // sola pata y que el celular (avgCostArsPerUnit). Con `invArs` (que lleva
        // las comisiones) la misma compra mostraba otro promedio según la cuenta
        // estuviera unificada o no.
        avgArs: avgCostArsPerUnit(p),
        ccy: 'ARS',
      }
    }
    const c = calcRowUSDT(p)
    const invUsd = c.investedUsd ?? ((p.invested || 0) + (p.commissions || 0))
    return {
      valueUsd: c.value, investedUsd: invUsd,
      pnlUsd: c.pnl, pnlPct: c.pnlPct,
      valueArs: null, investedArs: null, pnlArs: null,     // derivar ×tc
      priceLocal: c.price,
      avgUsd: qty > 0 ? invUsd / qty : null,
      avgArs: null,                                        // derivar ×tc
      ccy: 'USD',
    }
  }

  // Adapta cualquier fila al shape que consume la tabla (el de `calcARS`), para
  // que las dos patas convivan en una sola tabla sin tocar el render de abajo.
  // Una sección de UNA pata devuelve `calcRowARS` tal cual: delta cero exacto.
  function calcRowTabla(p, isPair) {
    if (!isPair) return calcRowARS(p)
    if (!p._multiCcy && _ccyDeLote(p) === 'ARS') return calcRowARS(p)
    // Fila de la pata dólar, o fila que fusiona las dos: se valúa en USD y la
    // pata pesos se deriva. `priceArs` de una fila fusionada queda en null —
    // cada pata cotiza por su propio símbolo y no hay un precio único.
    const v = calcRowCuenta(p)
    const x = n => (n == null ? null : n * tcValuacion)
    return {
      valueArs: x(v.valueUsd), valueUsd: v.valueUsd,
      pnlArs: x(v.pnlUsd), pnlUsd: v.pnlUsd, pnlPct: v.pnlPct,
      priceArs: x(v.priceLocal), invUsd: v.investedUsd,
      _v: v,          // el shape rico, para las celdas que lo necesiten
    }
  }

  // Valuación unificada por posición (en USD). Despacha a
  // calcARS/calcUSDT según la moneda del broker REAL de la posición (la sección es
  // cross-broker) — misma lógica que las tablas, sin duplicar valuación. Si no hay
  // precio, cae al costo (P&L 0), como el resto de la app.
  function valuePos(p) {
    const b = brokers.find(bb => bb.name === p.broker)
    if (b && b.currency === 'ARS') {
      const c = calcARS(p)
      // Tomar el costo de calcARS (invUsd): para un lote costInUsd el costo YA está
      // en USD y NO debe dividirse por el blue (sino el P&L% del bono explota). El
      // fallback ÷tcValuacion solo aplica a lotes ARS (calcARS omite invUsd sin precio).
      const invUsd = c.invUsd ?? routedInvUsd(p, tcValuacion)
      const valueUsd = c.valueUsd != null ? c.valueUsd : invUsd
      const pnlUsd = valueUsd - invUsd
      return { valueUsd, investedUsd: invUsd, pnlUsd, pnlPct: invUsd > 0 ? pnlUsd / invUsd : 0 }
    }
    const c = calcUSDT(p)
    // invUsd respeta el lote en PESOS: calcUSDT.investedUsd = realCost/tcCedear
    // para currency='ARS' (no los pesos crudos como dólares), y realCost USD si no.
    const invUsd = c.investedUsd ?? ((p.invested || 0) + (p.commissions || 0))
    const valueUsd = c.value != null ? c.value : invUsd
    const pnlUsd = valueUsd - invUsd
    return { valueUsd, investedUsd: invUsd, pnlUsd, pnlPct: invUsd > 0 ? pnlUsd / invUsd : 0 }
  }

  // Variación del día por posición: la cuenta vive en utils/variacionDelDia.js.
  // En un broker en pesos
  // el monto va en pesos; en uno en dólares, en dólares. El % es invariante.
  // Lo que pide la cuenta del día; la valuación (`brokerDe`, `tcValuacion`,
  // `costBasis`) decide si confía en el precio, como en el total del broker.
  const ctxDelDia = { prices, prevClose, tcValuacion, tcCedear, tcCripto, costBasis, exchangeBrokers, brokerDe: _brokerDe }
  function dvFor(p, isARS) {
    return variacionDelDia(p, isARS, ctxDelDia)
  }

  // sticky top-0 + bg matched al thead row para que al scrollear la tabla
  // (especialmente en mobile o brokers con muchas posiciones) el header
  // quede pegado arriba — convención fintech standard (Robinhood, Stripe).
  // Densidad: compacto baja padding (y alto de fila) para que entren más columnas.
  const thBase = `${compact ? 'px-2 py-1' : 'px-2 py-2.5'} text-left kpi-label whitespace-nowrap sticky top-0 bg-bg-2/95 backdrop-blur-sm`
  const thClass = `${thBase} z-10`
  // Columna "Activo" FIJA al scrollear de costado (sticky left): no perdés la
  // referencia de qué activo estás viendo. Fondo sólido (bg-bg-1) para que el
  // contenido scrolleado no se transparente por debajo + divisor/sombra a la
  // derecha que marca que está fija. El header va z-20 (sobre el resto z-10).
  const thClassSticky = `${thBase} left-0 z-20 border-r border-line`
  const tdClass = `${compact ? 'px-2 py-1 text-[12px]' : 'px-2 py-2.5 text-[13px]'} whitespace-nowrap`
  const tdClassSticky = `${compact ? 'px-2 py-1 text-[12px]' : 'px-2 py-2.5'} whitespace-nowrap sticky left-0 z-10 bg-bg-1 border-r border-line shadow-[6px_0_10px_-8px_rgba(0,0,0,0.45)]`
  // Columna de ACCIONES (kebab) FIJA a la derecha: el menú de los tres puntitos
  // queda SIEMPRE visible aunque la tabla scrollee de costado (antes quedaba
  // cortado fuera del borde derecho en ventanas angostas). Espejo del sticky-left.
  const thClassStickyRight = `${thBase} right-0 z-20 border-l border-line`
  const tdClassStickyRight = `${compact ? 'px-2 py-1' : 'px-2 py-2.5'} whitespace-nowrap sticky right-0 z-10 bg-bg-1 border-l border-line shadow-[-6px_0_10px_-8px_rgba(0,0,0,0.45)]`
  const inputClass = 'w-full bg-bg-2 border border-line rounded-md px-3 py-2 text-sm text-ink-0'
  // Chips de la fila (CASH/moneda/CEDEAR) a escala de la celda en compacto.
  const chipSize = compact ? 'text-[11.5px]' : 'text-[12.5px]'

  const selectedBrokerCurrency = brokers.find(b => b.name === form.broker)?.currency ?? 'USDT'

  // Totales agregados (USD) para el hero "Tu cartera hoy".
  // IMPORTANTE: useMemo va ANTES del early return — los hooks deben llamarse
  // en el mismo orden en cada render (rules of hooks).
  const totals = useMemo(() => {
    const { value, invested, byBroker } = sumarBrokers({ brokers, positions, prices, tcValuacion, tcCedear, tcCripto, costBasis })
    const pnl = value - invested
    const pct = invested > 0 ? pnl / invested : 0
    return { value, invested, pnl, pct, byBroker }
  }, [brokers, positions, prices, tcValuacion, tcCedear, tcCripto, costBasis])


  // Totales en modo 'today' (mode-independent) para el hero en display ARS: el peso
  // no tiene "dólar de compra", así que su Invertido/P&L no cambian con el toggle.
  // Se calcula a 'today' y se convierte ×tcValuacion → captura TODO el portfolio (incluidos
  // los brokers USD, que en pesos van a USD×dólar-de-hoy). NO uso r.valueArs/r.invArs:
  // computeBrokerValue solo los acumula para brokers ARS (0 para USD) → dropearía las
  // tenencias en dólares. El hero en display USD usa `totals` (que sí refleja el modo).
  const totalsToday = useMemo(() => {
    const { value, invested } = sumarBrokers({ brokers, positions, prices, tcValuacion, tcCedear, tcCripto, costBasis: 'today' })
    return { value, invested }
  }, [brokers, positions, prices, tcValuacion, tcCedear, tcCripto])

  // Pre y post mercado de Wall Street: un ANTICIPO al lado del total, nunca
  // sumado. La cuenta es la de utils/fueraDeHorario (la misma del celular, el
  // Dashboard y el inicio).
  // ⚠️ LA PÁGINA ESPERA SU PRIMERA RESPUESTA (con tope; ver el esqueleto más
  // abajo). Se mostraba apenas llegaban las posiciones y el pedido salía recién
  // ahí: el «si abriera así» del total (+18 px) y el renglón de cada broker
  // (+30) aparecían una vuelta después y bajaban todo. CLS 0,09–0,14 a las
  // 18:30 (17/11/2026); pasa a cualquier hora fuera de la rueda.
  const { datos: fdh, aLaVista: fdhALaVista } = useFueraDeHorarioDeConEspera(positions, brokers, { desde: datosListos })
  const impactoFdh = useMemo(
    () => impactoFueraDeHorario(positions, brokers, { prices, tcValuacion, tcCedear, tcCripto }, fdh),
    [positions, brokers, prices, tcValuacion, tcCedear, tcCripto, fdh])
  const sesionFdh = impactoFdh.aplica ? fdh.sesion : null

  // Delta vs último snapshot guardado. Se llama "variación diaria" cuando
  // dayDiff === 1, pero si el usuario no abrió la app durante varios días
  // el snapshot anterior puede ser de hace 5/16/N días — en ese caso el
  // copy refleja la realidad ("últimos N días" o "desde DATE") en lugar
  // de mentir con un "HOY" engañoso.
  // Para variación diaria 100% confiable hace falta un cron server-side
  // que tome snapshot automático cada noche (tarea spawneada aparte).
  const daily = useMemo(() => {
    if (!totals.value || snapshots.length === 0) return null
    const today = hoyISO()
    const lastClose = snapshots.find(s => s.date < today)  // snapshots vienen DESC
    if (!lastClose || !lastClose.total_value) return null
    const delta = totals.value - lastClose.total_value
    const pct = delta / lastClose.total_value
    const dayDiff = Math.round((new Date(today) - new Date(lastClose.date)) / 86_400_000)
    // Label corto del badge (lo que va dentro del banner como kicker)
    const badgeLabel = dayDiff === 1
      ? 'Hoy'
      : dayDiff <= 7
      ? `${dayDiff} días`
      : 'Variación'
    // Label largo de referencia (lo que aclara el período exacto)
    const refLabel = dayDiff === 1
      ? 'desde el cierre de ayer'
      : dayDiff <= 7
      ? `últimos ${dayDiff} días`
      : `desde ${lastClose.date}`
    return { delta, pct, badgeLabel, refLabel, lastValue: lastClose.total_value, dayDiff }
  }, [totals.value, snapshots])

  // Plazos fijos → USD, coherente: valor (capital + devengado), capital
  // (invertido) y P&L (devengado). Suma al titular del patrimonio. No entra en
  // la variación diaria (los snapshots históricos no tienen PF).
  // La cuenta es `noRealizadoEnVista` (valuation.js), la misma del Dashboard y
  // del reporte en PDF: acá se le pasan las sumas ya memoizadas.
  const pfRoll = pfUsd(pfTotals, tcValuacion)
  const pfValueUsd = pfRoll.valueUsd
  const extraPf = { extraValorUsd: pfRoll.valueUsd, extraCostoUsd: pfRoll.investedUsd }
  const heroUsd = noRealizadoEnVista({ ...extraPf, tcValuacion, moneda: 'USD', totales: totals })
  const heroValue = heroUsd.valor
  const heroInvested = heroUsd.costo
  const heroPnl = heroUsd.monto
  const heroPct = heroUsd.pct

  // Radiografía técnica: la lectura de cada fila y, en el mismo pedido, el % de
  // tu plata en tendencia alcista (lo arma el servidor: senales_semana.reparto,
  // la misma cuenta que Análisis técnico). Una sola vez para toda la página.
  const lecturas = useLecturasCartera(positions)
  // Las dos columnas técnicas de una fila (las dos tablas). El lote de una fila
  // abierta no las repite; el efectivo no tiene.
  const celdasTecnicas = (p, isLot) => {
    const { estado, x } = lecturaDeLaFila(lecturas, p)
    const gris = (t, title) => <span className="text-ink-3" title={title}>{t}</span>
    const celda = (lleno) => (
      <td className={tdClass}>
        {(p.is_cash || isLot) ? gris(isLot ? '' : '—')
          : estado === 'cargando' ? gris('…')
            : estado === 'error' ? gris('—', 'No pudimos traer el análisis técnico')
              : lleno}
      </td>
    )
    return <>{celda(<TendenciaChip x={x} p={p} />)}{celda(<FuerzaRsi x={x} />)}</>
  }
  // Hero en display ARS: cifras mode-INDEPENDENT (pesos nativos + tenencias USD al
  // dólar de hoy), a partir del total 'today' ×tcValuacion. Incluye PF. Así ARS-nativo
  // queda nativo y USD queda USD×hoy, sin filtrar el modo ni dropear brokers USD.
  const heroArs = noRealizadoEnVista({ ...extraPf, tcValuacion, moneda: 'ARS', totales: totalsToday })
  const heroValueArs = heroArs.valor
  const heroInvestedArs = heroArs.costo
  const heroPnlArs = heroArs.monto
  const heroPctArs = heroArs.pct
  // Cifras del hero según el display: ARS → nativas (mode-independent); USD → reflejan
  // el modo (en 'purchase' el invertido/P&L en USD absorben la devaluación).
  const isArsDisp = displayCurrency === 'ARS'
  // Después de anotar un cobro (dividendo, cupón) —acá o, antes de entrar, en
  // Movimientos— el total se muestra recalculándose. Ver RecalculoDeCartera.
  const recalculo = useRecalculoDeCartera({
    total: isArsDisp ? heroValueArs : heroValue, moneda: displayCurrency, listo: cargaLista,
  })
  const anotarCobro = (cobro) => recalculo.anotar(cobro, async () => {
    if (await loadAll()) setCargaLista(true)
  })
  const heroPnlDisp = isArsDisp ? heroPnlArs : heroPnl
  // Cómo se escriben los montos del encabezado y de las tarjetas de broker
  // (los números que cuentan cuando cambian: <NumeroQueCambia>).
  const montoSinSigno = (n) => (isArsDisp ? `ARS ${ars(n)}` : `USD ${usd(n)}`)
  const montoConSigno = (n) => `${n >= 0 ? '+' : '−'}${montoSinSigno(Math.abs(n))}`
  const heroPctDisp = isArsDisp ? heroPctArs : heroPct

  // El esqueleto: mientras viaja la cartera y, ya con ella, mientras viaja la
  // primera respuesta del fuera de horario (`fdhALaVista`, arriba).
  const esqueleto = (
    <div className="page-shell-xwide">
      <PageHeader eyebrow="Posiciones / Activas" title="Tu cartera en vivo" />
      <div className="space-y-3 mt-6" aria-live="polite" aria-busy="true">
        <div className="h-32 w-full bg-bg-1 rounded-xl esqueleto" />
        <div className="h-24 w-2/5 bg-bg-1 rounded-xl esqueleto" />
        <div className="h-64 w-full bg-bg-1 rounded-xl esqueleto" />
      </div>
    </div>
  )

  if (brokers.length === 0) {
    // «Todavía no llegó» no es «no tiene brokers». Hasta 2026-10-11 esta
    // pantalla le decía "sumá tu primer broker" a cualquiera mientras la lista
    // viajaba —y para siempre si la carga fallaba—. Con el servidor lento se
    // veía varios segundos, justo lo que encuentra quien llega desde el botón
    // «Registrar» esperando un formulario.
    if (!datosListos) {
      if (!cargaTerminada) return esqueleto
      return (
        <div className="page-shell-xwide">
          <PageHeader eyebrow="Posiciones / Activas" title="Tu cartera en vivo" />
          <div className="bg-bg-1 border border-line rounded-xl mt-6">
            <EmptyState
              title="No pudimos cargar tu cartera"
              description="Tus datos están guardados: suele ser la conexión. Probá de nuevo."
              action={
                <button
                  type="button"
                  onClick={() => loadAll().then(ok => { if (ok) setCargaLista(true) })}
                  className="inline-flex items-center gap-2 bg-data-violet hover:bg-data-violet/90 text-white text-sm font-medium rounded-sm px-4 py-2 transition-colors"
                >
                  Reintentar
                </button>
              }
            />
          </div>
        </div>
      )
    }
    return (
      <div className="page-shell-xwide">
        <PageHeader
          eyebrow="Posiciones / Activas"
          title="Tu cartera en vivo"
          subtitle="Para empezar, sumá el broker donde tenés tus inversiones."
        />

        {/* BrokerManager con su propio botón "+ Agregar broker" abre el
            modal con form (nombre + moneda) y POSTea a /brokers. Antes,
            el EmptyState decía "configurá desde Config" pero esa UI ya
            no existe — ahora el flow vive acá en Posiciones. */}
        <BrokerManager brokers={brokers} onChange={loadAll} abrirAlta={pedidoAltaBroker} />

        <div className="bg-bg-1 border border-line rounded-xl mt-6">
          <EmptyState
            title="Sumá tu primer broker"
            description='Apretá "+ Agregar broker" arriba para empezar. Después vas a poder cargar posiciones, importar CSV o sumar más cuentas.'
          />
        </div>
      </div>
    )
  }
  if (!fdhALaVista) return esqueleto

  // FR-02: tiene broker(s) pero NINGUNA posición todavía (caso típico post-skip
  // o post-import sin filas). Se usa abajo para reemplazar la grilla vacía por
  // un empty-state con CTA al aha (cargar / importar), reusando los modales que
  // ya viven en el render principal (no early-return, para no duplicar el flow).
  const hasAnyPosition = positions.some(p => !p.is_cash)

  // Cartera SÍ vuelve a pedir los precios solos (relojVisible, cada
  // PRECIOS_CARTERA_MS con la pestaña a la vista): puede prometerlo.
  // Mientras viajan los primeros precios, «Buscando precios…» en el MISMO lugar
  // (ver `pidiendoPrecios`): el renglón —y el estado del pre/post mercado, que
  // va en él— existe desde el primer cuadro. Si no llega ningún precio, se va.
  const meta = lastUpdated || pidiendoPrecios
    ? (
      <span className="inline-flex items-center gap-2 flex-wrap">
        {sesionFdh && <EstadoSesion datos={fdh} />}
        <PreciosEnVivo actualizado={lastUpdated} actualizando={pidiendoPrecios} seActualizanSolos seMueven={preciosSeMueven} />
      </span>
    )
    : null

  // ─── Estado derivado de los filtros ──────────────────────────────────────
  // assetFiltering: hay texto de búsqueda. matchesAsset(p): la posición matchea
  // ese texto (substring case-insensitive del ticker). isFiltering: hay algún
  // filtro activo (activo o broker). visibleBrokerCount: cuántas secciones de
  // broker quedan visibles tras filtrar (para el estado vacío). El orden NO
  // cuenta como filtro — siempre hay un orden activo.
  const assetQuery = filterAsset.trim().toLowerCase()
  const assetFiltering = assetQuery !== ''
  const matchesAsset = p => !assetFiltering || (p.asset || '').toLowerCase().includes(assetQuery)
  const isFiltering = assetFiltering || filterBroker !== 'all'
  const displayBrokers = sortBrokersForDisplay(brokers)

  // Las SECCIONES que se dibujan. Un solo render las consume: el modo separado
  // no es otro camino, es el caso de una pata por sección. Así no hay dos
  // implementaciones de la tabla que puedan divergir con el tiempo.
  //
  //   unificado → una sección por CUENTA  (padre + sub-brokers juntos)
  //   separado  → una sección por BROKER  (exactamente lo de hoy)
  // Sin useMemo A PROPÓSITO: esto vive DESPUÉS del early return de
  // `brokers.length === 0`, así que un hook acá se saltea en el primer render
  // (brokers vacío mientras carga) y se ejecuta en el segundo → React cuenta
  // distinta cantidad de hooks entre renders y tira la pantalla abajo. El
  // cálculo es un par de Maps sobre una lista de 3-5 brokers; no necesita memo.
  const displaySections = (() => {
    // 'USDT' es plumbing del importador: el usuario tiene dólares, no tethers.
    const monedaDe = b => {
      const c = (b.currency || '').toUpperCase()
      return c === 'USDT' ? 'USD' : (c || '?')
    }
    const out = []
    for (const a of groupBrokersIntoAccounts(brokers)) {
      // Cuenta con dos patas que el usuario NO abrió → una sola sección.
      if (a.isPair && !cuentasSeparadas.has(a.key)) {
        out.push({
          key: a.key,
          label: a.label,
          parent: a.parent,
          patas: a.patas,
          patasNames: a.patasNames,
          isPair: true,
          // La moneda de la sección es la del PADRE: decide el orden por defecto
          // y las columnas de detalle. En una cuenta con dos patas es sólo un
          // default de presentación — cada fila se valúa por su propio broker.
          currency: a.parent.currency,
          subLabel: null,
          // Datos para el control del header. `accountKey` está en las dos
          // formas (junta y abierta) para que el botón sepa qué togglear.
          accountKey: a.key,
          puedeUnificarse: true,
          monedasCuenta: a.patas.map(monedaDe),
        })
        continue
      }
      // Cuenta abierta (o de una sola pata) → una sección por broker, que es
      // exactamente lo que la página dibujaba antes de todo esto.
      for (const pata of a.patas) {
        out.push({
          key: String(pata.id),
          label: pata.name,
          parent: pata,
          patas: [pata],
          patasNames: new Set([pata.name]),
          isPair: false,
          currency: pata.currency,
          subLabel: pata.id !== a.parent.id ? `sub-broker de ${a.parent.name}` : null,
          accountKey: a.key,
          puedeUnificarse: a.isPair,
          monedasCuenta: a.patas.map(monedaDe),
        })
      }
    }
    return out
  })()

  // ¿Hay algo que desglosar EN LO QUE SE VE? "Ver lotes" sólo se ofrece si
  // alguna de las tablas que se dibujan tiene un activo con más de un lote.
  // Se decide con los MISMOS grupos que arma la tabla (mismas patas, mismo
  // filtro de broker y de búsqueda, mismas filas, misma clave por moneda o por
  // ticker en cuentas unificadas) — no con una regla aparte: una segunda regla
  // ya divergía en cuatro casos (auditoría de f9a38c27). Las filas salen de
  // `filasDeLaTarjeta`, la misma función que las pide la tabla de abajo.
  const multiLote = displaySections.some(section => {
    if (filterBroker !== 'all' && section.key !== filterBroker) return false
    const raw = filasDeLaTarjeta(positions, section, matchesAsset)
    return aggregateAndSort(raw, section.currency === 'ARS', section.key, section.isPair).some(g => g.isAgg)
  })
  // El desglose sólo cuenta mientras haya algo que desglosar: sin esto, un
  // "Ver lotes" que quedó prendido y ya no tiene botón (vendió, filtró) seguía
  // mandando en la tabla. Derivado, no un hook: acá abajo ya hubo renders que
  // cortan antes y un hook nuevo en este punto cambia el conteo entre renders.
  const lotesVisibles = showAllLots && multiLote

  const visibleSectionCount = displaySections.filter(s => {
    if (filterBroker !== 'all' && s.key !== filterBroker) return false
    if (assetFiltering) return positions.some(p => s.patasNames.has(p.broker) && matchesAsset(p))
    return true
  }).length
  const visibleBrokerCount = visibleSectionCount
  // Contador de resultados (activos = posiciones no-cash) para feedback al
  // filtrar, igual que Operaciones ("X de Y"). El cash no se cuenta.
  const totalAssetCount = positions.filter(p => !p.is_cash).length
  const visibleAssetCount = positions.filter(p =>
    !p.is_cash && (filterBroker === 'all'
      || displaySections.find(s => s.key === filterBroker)?.patasNames.has(p.broker))
    && matchesAsset(p)
  ).length

  return (
    <div className="page-shell-xwide">
      <RecalculoDeCartera cobro={recalculo.cobro} recalculando={recalculo.recalculando}
        total={isArsDisp ? heroValueArs : heroValue} formato={isArsDisp ? fmtArs : fmtUsd} oculto={hidden} />
      <PageHeader
        eyebrow="Posiciones / Activas"
        title="Tu cartera en vivo"
        meta={meta}
        action={
          // Registrar compra · Registrar venta · Cash vivían acá: ahora son el
          // botón violeta «Registrar» del menú lateral (RegistrarMenu), que se
          // ve desde cualquier pantalla y abre estos mismos formularios.
          <ExportCsvButton resource="positions" source="positions_header" variant="compact" />
        }
      />

      {/* Cobros de bonos que ya pagaron y el usuario no anotó (cupón y, si el bono
          amortiza, la cuota de capital). Gemela de la bandeja de dividendos y el
          MISMO componente en Cartera de celular (R6): datos y acciones en
          hooks/useCuponesPorCobrar. */}
      <CuponesPorCobrar positions={positions} brokers={brokers} cerSeries={cerSeries} cerStale={cerStale}
        mep={tcMepStrict} onCambio={(cobro) => (cobro ? anotarCobro(cobro) : loadAll())} className="mb-6" />

      {/* Dividendos que las empresas ya pagaron y el usuario no anotó. Mismo
          componente en Cartera de celular (R6): datos y acciones en
          hooks/useDividendosPorCobrar. */}
      <DividendosPorCobrar positions={positions} brokers={brokers} mep={tcMepStrict} onCambio={anotarCobro} className="mb-6" />

      {/* CEDEARs con cambio de ratio (split) sin ajustar → pérdida fantasma.
          Detecta y ofrece el ajuste de un clic. */}
      <SplitRatioBanner onAdjusted={loadAll} />

      {/* ══════════════════════════════════════════════════════════════════════
          HERO — 'Tu cartera hoy' agregado total. Single hero per page rule.
          Phase A: respeta el toggle global USD/ARS — los pesos siguen al user
          a través de todas las pantallas.
          ══════════════════════════════════════════════════════════════════════ */}
      <div className="mb-5 bg-bg-1 border border-line rounded-xl px-5 sm:px-6 py-5">
        <p className="eyebrow mb-2">Tu cartera hoy</p>
        <div className="flex items-end gap-3">
          <span className="text-[30px] sm:text-[34px] leading-none font-semibold text-ink-0 tabular">
            <PrivacyMask><NumeroQueCambia clave="cartera:total" value={isArsDisp ? heroValueArs : heroValue}
              format={isArsDisp ? fmtArs : fmtUsd} moneda={displayCurrency} listo={cargaLista} desdeCero /></PrivacyMask>
          </span>
          <button onClick={togglePrivacy} className="mb-0.5 text-ink-3 hover:text-ink-0 transition-colors flex-shrink-0" title={hidden ? 'Mostrar saldos' : 'Ocultar saldos'}>
            {hidden ? <EyeOff size={20} strokeWidth={1.5} /> : <Eye size={20} strokeWidth={1.5} />}
          </button>
        </div>
        <div className="flex items-center gap-2 flex-wrap mt-3.5 text-[12.5px]">
          <span
            className={`inline-flex items-center gap-1.5 font-medium tabular rounded-full px-2.5 py-1 ${heroPnlDisp >= 0 ? 'bg-rendi-pos/10 text-rendi-pos' : 'bg-rendi-neg/10 text-rendi-neg'}`}
            title="P&L no realizado"
          >
            {heroPnlDisp >= 0 ? <TrendingUp size={13} strokeWidth={1.75} /> : <TrendingDown size={13} strokeWidth={1.75} />}
            <NumeroQueCambia clave="cartera:pnl" value={heroPnlDisp} format={montoConSigno}
              moneda={displayCurrency} listo={cargaLista} oculto={hidden} conDiferencia={false} />
            <span className="opacity-80">· {pctSigned(heroPctDisp)}</span>
          </span>
          {!hidden && (
            <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 bg-bg-2 text-ink-2 tabular">
              <span className="text-ink-3">Invertido</span>
              <NumeroQueCambia clave="cartera:invertido" value={isArsDisp ? heroInvestedArs : heroInvested}
                format={montoSinSigno} moneda={displayCurrency} listo={cargaLista} conDiferencia={false} />
            </span>
          )}
          {/* Cuentas, no filas de `brokers`: la pata en dólares de Cocos no es
              otro broker (ahora nace sola con la primera compra en dólares, y
              decía "3 brokers activos" al lado de "2 cuentas conectadas"). */}
          {(() => {
            const n = brokersParaElegir(brokers).length
            return (
              <span className="inline-flex items-center rounded-full px-2.5 py-1 bg-bg-2 text-ink-2">
                {n} {n === 1 ? 'broker activo' : 'brokers activos'}
              </span>
            )
          })()}
          {sesionFdh && (
            <ChipFueraDeHorario impacto={impactoFdh} sesion={sesionFdh} moneda={displayCurrency} oculto={hidden}
              monto={isArsDisp ? impactoFdh.total.ars : impactoFdh.total.usd}
              pctFraccion={impactoFdh.total.pct} />
          )}
          {/* Reconciliación: el hero suma TODO. La renta fija ya NO está afuera —
              volvió a la tabla de su broker, así que las tarjetas la suman. Lo
              único que sigue sin tarjeta es el plazo fijo, y sólo por eso puede
              haber diferencia entre sumar las tarjetas y este total. */}
          {!hidden && pfValueUsd > 0 && (
            <span
              className="inline-flex items-center rounded-full px-2.5 py-1 bg-bg-2 text-ink-3 text-[12px]"
              title="Este total incluye todo lo que tenés: las tarjetas por broker de acá abajo y los plazos fijos, que no tienen tarjeta propia. Por eso sumar solo las tarjetas da menos."
            >
              incluye plazos fijos
            </span>
          )}
        </div>
        {sesionFdh && (
          <SiAbrieraAsi sesion={sesionFdh} moneda={displayCurrency} oculto={hidden} className="mt-2.5"
            total={isArsDisp ? heroValueArs + impactoFdh.total.ars : heroValue + impactoFdh.total.usd} />
        )}
      </div>

      {/* Radiografía técnica: cuánto de tu plata está en tendencia alcista. La
          MISMA pieza que en el celular (R6). */}
      <RadiografiaTecnica lotes={positions} reparto={lecturas.reparto}
        cargando={lecturas.cargando} error={lecturas.error} className="mb-5" />

      {/* Banner de variación diaria deshabilitado — requiere snapshots
          confiables (cron server-side) que aún no están implementados. */}

      {/* Broker cards + agregar (movido desde /config). Va debajo del hero
          KPI y antes del breakdown detallado por broker para que el user
          vea sus cuentas conectadas de un vistazo, con valor y P&L nativos. */}
      <BrokerManager brokers={brokers} onChange={loadAll} totals={totals.byBroker} hidden={hidden} abrirAlta={pedidoAltaBroker}
        fueraDeHorario={sesionFdh ? { sesion: sesionFdh, porBroker: impactoFdh.porBroker } : null} />

      {/* ─── Barra de filtros + orden ─────────────────────────────────────
          Buscar activo · filtrar por broker (Todos | uno) · ordenar dentro de
          cada broker. Todo client-side. No es sticky a propósito: los headers
          de columna de cada tabla ya son sticky y se taparían entre sí. */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="relative">
          <Search size={13} strokeWidth={1.75} aria-hidden="true" className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" />
          <input
            value={filterAsset}
            onChange={e => setFilterAsset(e.target.value)}
            placeholder="Buscar activo…"
            aria-label="Buscar activo"
            className="bg-bg-2 border border-line rounded-full pl-8 pr-3 py-1.5 text-xs text-ink-1 placeholder:text-ink-3 focus:outline-none focus:border-ink-2 w-44"
          />
        </div>
        <FilterPill
          label="Broker"
          value={filterBroker}
          onChange={setFilterBroker}
          options={[{ id: 'all', label: 'Todos' }, ...displaySections.map(s => ({ id: s.key, label: s.label }))]}
        />
        <FilterPill label="Ordenar" value={sortBy} onChange={setSortBy} options={SORT_OPTIONS} />
        {multiLote && (
          <button
            type="button"
            onClick={() => setShowAllLots(v => !v)}
            className={`inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-full border transition ${lotesVisibles ? 'bg-data-violet/15 border-data-violet/40 text-data-violet' : 'bg-bg-2 border-line-2 text-ink-1 hover:text-ink-0 hover:border-line-3 hover:bg-bg-3'} font-medium`}
            title="Por defecto se ve la posición total por ticker (precio promedio + P&L total). Activá esto para desglosar cada compra (lote)."
          >
            <LayersIcon size={12} strokeWidth={1.75} aria-hidden="true" /> {lotesVisibles ? 'Ver agregado' : 'Ver lotes'}
          </button>
        )}
        <button
          type="button"
          onClick={toggleCompact}
          className={`inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-full border transition ${compact ? 'bg-data-violet/15 border-data-violet/40 text-data-violet' : 'bg-bg-2 border-line-2 text-ink-1 hover:text-ink-0 hover:border-line-3 hover:bg-bg-3'} font-medium`}
          title={compact ? 'Vista compacta activa: filas más bajas y letra más chica. Tocá para volver a la cómoda.' : 'Achica filas y letra para ver más activos y columnas sin scrollear.'}
        >
          <RowsIcon size={12} strokeWidth={1.75} aria-hidden="true" /> {compact ? 'Cómodo' : 'Compacto'}
        </button>
        {isFiltering && (
          <button
            type="button"
            onClick={() => { setFilterAsset(''); setFilterBroker('all') }}
            className="inline-flex items-center gap-1 text-[12.5px] text-ink-3 hover:text-ink-0 px-2 py-1 rounded-sm hover:bg-bg-2 transition font-medium"
          >
            <X size={12} strokeWidth={1.75} aria-hidden="true" /> Limpiar
          </button>
        )}
        {isFiltering && (
          <span className="text-[11px] font-mono text-ink-3 tabular ml-auto" aria-live="polite">
            {visibleAssetCount} de {totalAssetCount} {totalAssetCount === 1 ? 'activo' : 'activos'}
          </span>
        )}
      </div>

      {/* FR-02: hay broker(s) pero ninguna posición → empty-state con CTA al aha
          (reusa los modales del render principal: setModal('add-flow')). */}
      {!hasAnyPosition && (
        <div className="bg-bg-1 border border-line rounded">
          <EmptyState
            title="Todavía no cargaste posiciones"
            description="Cargá una manualmente o importá el export de tu broker. En segundos ves tu cartera valuada en USD."
            action={
              <div className="flex items-center justify-center gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={() => setModal('add-flow')}
                  className="inline-flex items-center gap-2 bg-data-violet hover:bg-data-violet/90 text-white text-sm font-medium rounded-sm px-4 py-2 transition-colors"
                >
                  <Plus size={15} strokeWidth={2} />
                  Cargar posición
                </button>
                <button
                  type="button"
                  onClick={() => navigate(rutaParaImportar('cartera'))}
                  className="inline-flex items-center gap-2 border border-line-3 hover:border-ink-2 text-ink-0 text-sm font-medium rounded-sm px-4 py-2 transition-colors"
                >
                  Importar CSV
                </button>
              </div>
            }
          />
        </div>
      )}

      {/* `__meta` ya viene acotado a los símbolos de ESTA cartera (el endpoint
          responde sólo lo que se le pidió), así que no hace falta filtrar más. */}
      {hasAnyPosition && <StalePricesNotice meta={prices.__meta} />}

      {hasAnyPosition && displaySections.map((section, bi) => {
        const broker = section.parent
        const parentName = section.subLabel
        // Filtro por sección (single-select): si hay una elegida y no es ésta,
        // salteamos. El color se mantiene estable porque `bi` sigue el índice
        // del array completo (no del filtrado) — y una cuenta unificada tiene
        // UN color, no uno por pata como cuando eran dos tarjetas.
        if (filterBroker !== 'all' && section.key !== filterBroker) return null
        const color = BROKER_COLORS[bi % BROKER_COLORS.length]
        const isARS = section.currency === 'ARS'
        // Filtro por activo: filas de este broker que matchean la búsqueda. Si
        // hay búsqueda activa y no hay coincidencias, ocultamos la sección
        // entera (no dejamos el header vacío). `bpos` queda ordenado + cash al
        // final; `r` (header + footer) se calcula sobre el subset visible, así
        // los totales reflejan lo que se ve. Sin filtros: idéntico a antes.
        // TODOS los activos de la cuenta, renta fija incluida: el bono es una
        // fila más (ver utils/tarjetaBroker.js). El subtotal del broker se
        // calcula sobre este mismo subconjunto, así que ahora incluye la renta
        // fija y sumar las tarjetas vuelve a dar el total del encabezado.
        // El pool de lotes de la sección: TODAS sus patas. En modo separado es
        // una sola, así que da exactamente el filtro de antes.
        const bposRaw = filasDeLaTarjeta(positions, section, matchesAsset)
        if (assetFiltering && bposRaw.length === 0) return null
        // Vista default: 1 fila por ticker (agregado). bposRows aplana los grupos
        // a filas (activo + lotes si está expandido). bposRaw sigue teniendo TODOS
        // los lotes (para el footer/total y la variación diaria del broker).
        const bposRows = flattenGroups(
          aggregateAndSort(bposRaw, isARS, section.key, section.isPair))
        const isSubBroker = !section.isPair && broker.parent_broker_id != null
        const showDetail = detailBrokers.has(section.key)
        // Un `computeBrokerValue` POR PATA, sumado en USD. La firma queda
        // intacta (los otros 11 call-sites no se tocan) y la suma va en dólares
        // porque `valueArs` NO es aditivo entre brokers: en una cuenta USD el
        // motor lo deja en 0 —o peor, en un parcial creíble cuando hay lotes
        // cargados en pesos— así que sumarlo daría un total en pesos plausible
        // y equivocado. Los pesos se derivan UNA vez, al final, del total en USD.
        const sumarTarjeta = (pool) => {
          const rPorPata = section.patas.map(b => computeBrokerValue(
            pool.filter(p => p.broker === b.name),
            prices, b, tcValuacion, tcCedear, tcCripto, costBasis))
          // La pata pesos se recompone POR PATA: de una pata ARS se toma su peso
          // NATIVO (lo que el usuario cargó, mode-independent) y de una pata USD se
          // deriva ×tc, porque ahí el peso no está medido. Derivar TODO del total
          // en USD haría que el "invertido en pesos" pase por `costBasisRate`, o
          // sea el peso ruteado al tc_compra del lote y multiplicado por el dólar
          // de hoy: un número que el usuario nunca aportó.
          //
          // Y NO se usa el `valueArs` de una pata USD aunque venga con algo: el
          // motor lo llena sólo con los lotes cargados en pesos que vivan ahí, así
          // que es un PARCIAL creíble. El `value` en USD sí está completo.
          const _esArs = i => (section.patas[i]?.currency || '').toUpperCase() === 'ARS'
          const _sumaArs = (campoArs, campoUsd) => rPorPata.reduce(
            (acc, x, i) => acc + (_esArs(i) ? (x[campoArs] || 0) : (x[campoUsd] || 0) * tcValuacion), 0)
          const r = section.patas.length === 1 ? rPorPata[0] : {
            value: rPorPata.reduce((s, x) => s + (x.value || 0), 0),
            invested: rPorPata.reduce((s, x) => s + (x.invested || 0), 0),
            pnlUsd: rPorPata.reduce((s, x) => s + (x.pnlUsd || 0), 0),
            valueArs: _sumaArs('valueArs', 'value'),
            invArs: _sumaArs('invArs', 'invested'),
            pnlArs: _sumaArs('pnlArs', 'pnlUsd'),
          }
          return r
        }
        const r = sumarTarjeta(bposRaw)
        // La columna de pre/post sólo en las tablas donde algo la tiene: en la
        // de un exchange de cripto sería una columna de rayas.
        const fdhAca = Boolean(sesionFdh) && section.patas.some(b => impactoFdh.porBroker[b.name]?.aplica)
        // El peso de cada fila (PesoEnCartera) va sobre la tarjeta COMPLETA, no
        // sobre lo que dejó el buscador: con "NVDA" en la búsqueda la tarjeta
        // queda con esa sola fila y decía "Pesa 100 % de Schwab" (es 28,9 %).
        // El encabezado sigue mostrando el subtotal filtrado, como siempre.
        const rCompleta = assetFiltering ? sumarTarjeta(filasDeLaTarjeta(positions, section)) : r

        // Variación del día agregada del broker (suma de los Δ por posición con
        // cierre anterior disponible). En la moneda nativa del broker. `hasDay`
        // distingue "sin movimiento" (0) de "sin data" (todos los símbolos sin
        // prev-close) → en ese caso el TOTAL muestra '—'.
        let brokerDay = 0
        let brokerHasDay = false
        if (!section.isPair) {
          for (const p of bposRaw) {
            const dv = dvFor(p, isARS)
            if (dv) { brokerDay += dv.amount; brokerHasDay = true }
          }
        } else {
          // Cuenta con dos patas: `dvFor` elige el SÍMBOLO según la moneda que se
          // le pasa, así que hay que pasarle la del broker REAL de cada lote y no
          // la de la sección. Con la de la sección, un activo del sub-broker que
          // no cotiza en `.BA` (un USDT, una acción US real) pedía un símbolo que
          // no existe y quedaba sin variación.
          // Los montos vuelven en monedas distintas, así que se acumulan en USD y
          // se convierten UNA vez — el pie de esta tabla espera pesos.
          const patasArs = new Set(section.patas.filter(b => b.currency === 'ARS').map(b => b.name))
          let dayUsd = 0
          for (const p of bposRaw) {
            const pEsArs = patasArs.has(p.broker)
            const dv = variacionDelDiaUsd(p, pEsArs, ctxDelDia)
            if (dv) {
              dayUsd += dv.amount
              brokerHasDay = true
            }
          }
          brokerDay = dayUsd * tcCedear
        }

        // ── Header (compartido) ────────────────────────────────────────────
        // Eyebrow 'Broker' + nombre prominente · badges discretos · métricas
        // inline · acciones a la derecha. Patrón specimen sheet del audit.
        // El P&L del header (monto, signo, color y %) sigue el riel de DISPLAY
        // (isArsDisp), no la moneda nativa del broker. En modo 'purchase' con
        // devaluación r.pnlArs y r.pnlUsd pueden tener SIGNO OPUESTO → keyear el
        // color/% en la cifra mostrada (pnlDisp) evita pill verde con "−USD X" y
        // el % de la pata equivocada. Para broker USD el % es el mismo en ambas
        // patas (no divergen), por eso cae siempre a pnlUsd/invested.
        // `arsMedido`: la sección tiene la pata pesos MEDIDA (no derivada). Es
        // así en un broker ARS de una sola pata. En una cuenta unificada vale
        // null a propósito — los pesos se derivan del total en USD, una sola vez.
        // Ojo con `??`: para un broker USD el motor devuelve 0, no null, así que
        // un `r.valueArs ?? derivado` se quedaría con el 0 y borraría la pata.
        // Con UNA sola pata la pata pesos está MEDIDA (pesos nativos, mode-
        // independent) y se usa tal cual — eso no cambió. En una cuenta con dos
        // patas se deriva del USD, que SÍ es mode-dependent: en modo 'purchase'
        // el costo de la pata en pesos va al tc_compra del lote, así que el
        // "invertido en pesos" pasaría a ser el peso ruteado por un dólar viejo
        // y multiplicado por el de hoy — un número que el usuario nunca aportó.
        // Por eso la pata pesos se recompone sumando los pesos NATIVOS de las
        // patas ARS, y sólo lo que no es nativo (la pata dólar) se deriva ×tc.
        const arsMedido = isARS && r.valueArs != null
        const headerPnlPct = arsMedido
          ? (isArsDisp
              ? (r.invArs > 0 ? r.pnlArs / r.invArs : 0)
              : (r.invested > 0 ? r.pnlUsd / r.invested : 0))
          : (r.invested > 0 ? r.pnlUsd / r.invested : 0)
        // Cifras del header en la moneda de DISPLAY (toggle global). El LAYOUT y
        // la valuación siguen dependiendo de `isARS` (moneda nativa del broker);
        // acá sólo convertimos el número a la moneda elegida. Para brokers ARS
        // tenemos ambas patas (r.valueArs/r.value); para brokers USD la pata ARS
        // no se acumula (r.valueArs=0) → derivamos ×tcValuacion. El signo/color/% no
        // cambian con la conversión (tcValuacion > 0).
        const valueDisp = isArsDisp ? (arsMedido ? r.valueArs : r.value * tcValuacion) : r.value
        // Lo mismo, de la tarjeta completa: el total del peso de cada fila, en
        // la moneda que se está mostrando (mismo criterio que valueDisp).
        const totalPesoDisp = isArsDisp
          ? ((isARS && rCompleta.valueArs != null) ? rCompleta.valueArs : rCompleta.value * tcValuacion)
          : rCompleta.value
        const investedDisp = isArsDisp ? (arsMedido ? r.invArs : r.invested * tcValuacion) : r.invested
        const pnlDisp = isArsDisp ? (arsMedido ? r.pnlArs : r.pnlUsd * tcValuacion) : r.pnlUsd
        // Pata de display del P&L para los COLORES del tfoot (el texto del monto/%
        // ya se ternariza con isArsDisp). El tfoot muestra r.pnlUsd crudo en vista
        // USD (no ×tcValuacion), así que footPnl usa r.pnlUsd para alinear color↔cifra.
        const footPnl = isArsDisp ? (arsMedido ? r.pnlArs : r.pnlUsd * tcValuacion) : r.pnlUsd
        const Header = (
          <div className="flex flex-col gap-3 px-4 sm:px-5 py-4 border-b border-line">
            <div className="flex items-start justify-between flex-wrap gap-3">
              <div className="min-w-0 flex items-center gap-2 flex-wrap">
                {isSubBroker && (
                  <span className="text-ink-3 select-none text-sm" title={parentName || undefined}>└─</span>
                )}
                <h3 className={`text-base font-semibold leading-tight ${color.text}`}>{section.label}</h3>
                {/* En qué monedas opera la cuenta (NO la moneda de display: eso lo
                    dice el toggle global). Con la pastilla de EtiquetaFila: antes el
                    "ARS" iba en el ámbar de las advertencias. Una cuenta con dos
                    patas no tiene UNA moneda nativa: van las dos. */}
                <EtiquetaMoneda
                  moneda={section.isPair ? 'AMBAS' : (isARS ? 'ARS' : 'USD')}
                  className="text-[11px]"
                />
                {isSubBroker && (
                  <span className="text-[10.5px] rounded-full px-2 py-0.5 bg-bg-2 text-ink-3" title="Creado automáticamente al convertir ARS a USD">
                    sub-broker
                  </span>
                )}
                {/* El control de unificar/separar vive ACÁ, pegado al nombre de
                    la cuenta que se unificó, y no en la toolbar: allá era el
                    sexto botón de una fila y pasaba desapercibido justo la
                    función más importante de la pantalla. Es por cuenta, así
                    que con dos brokers bimonetarios se pueden ver distinto. */}
                {section.puedeUnificarse && (
                  <button
                    type="button"
                    onClick={() => toggleCuentaSeparada(section.accountKey)}
                    className={`text-[10.5px] font-medium rounded-full px-2 py-0.5 border transition ${section.isPair
                      ? 'bg-data-violet/10 text-data-violet border-data-violet/30 hover:bg-data-violet/20'
                      : 'bg-bg-2 text-ink-3 border-line hover:text-ink-1 hover:border-line-3'}`}
                    title={section.isPair
                      ? 'Estás viendo las dos monedas de la cuenta juntas. Tocá para separarlas en una tarjeta por moneda.'
                      : 'Tocá para ver las dos monedas de esta cuenta en una sola tarjeta.'}
                  >
                    {section.isPair ? 'separar' : 'unificar'} {(section.monedasCuenta || []).join(' / ')}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                {/* Ya no se ofrece «Crear sub-broker USD»: la pata en dólares se
                    crea sola con la primera compra o depósito en dólares de la
                    cuenta (_pata_de_la_moneda en el backend). */}
                <button
                  onClick={() => toggleDetail(section.key)}
                  className="flex items-center gap-1 text-[11px] text-ink-3 hover:text-ink-0 px-2 py-1 rounded-sm hover:bg-bg-2 transition"
                  title={showDetail ? 'Ocultar columnas auxiliares' : 'Mostrar invertido, tipo de cambio y P&L en USD'}
                >
                  {showDetail ? <ChevronUp size={12} strokeWidth={1.5} /> : <ChevronDown size={12} strokeWidth={1.5} />}
                  {showDetail ? 'Ocultar detalle' : 'Detalle'}
                </button>
                <button onClick={() => openAdd(section.isPair ? undefined : broker.name)} className="flex items-center gap-1 text-xs bg-bg-2 hover:bg-bg-3 border border-line text-ink-1 px-2.5 py-1.5 rounded-sm transition"
                  title={section.isPair ? 'Vas a elegir en qué moneda de la cuenta cargarla' : undefined}>
                  <Plus size={12} strokeWidth={1.5} /> Agregar
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[12px] tabular">
              <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 bg-bg-2">
                <span className="text-ink-3">Valor</span>
                <span className="font-semibold text-ink-0">
                  {/* Cuenta hasta el valor nuevo cuando llegan precios (y al
                      cambiar de moneda), como el total de arriba. */}
                  <NumeroQueCambia clave={`cartera:broker:${section.key}:valor`} value={valueDisp}
                    format={isArsDisp ? fmtArs : fmtUsd} moneda={displayCurrency} listo={cargaLista}
                    oculto={hidden} desdeCero />
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 bg-bg-2 text-ink-2">
                <span className="text-ink-3">Invertido</span>
                <NumeroQueCambia clave={`cartera:broker:${section.key}:invertido`} value={investedDisp}
                  format={isArsDisp ? fmtArs : fmtUsd} moneda={displayCurrency} listo={cargaLista}
                  oculto={hidden} conDiferencia={false} />
              </span>
              <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ${pnlDisp >= 0 ? 'bg-rendi-pos/10 text-rendi-pos' : 'bg-rendi-neg/10 text-rendi-neg'}`}>
                <NumeroQueCambia clave={`cartera:broker:${section.key}:pnl`} value={pnlDisp}
                  format={montoConSigno} moneda={displayCurrency} listo={cargaLista}
                  oculto={hidden} conDiferencia={false} />
                <span className="opacity-80">· {pctSigned(headerPnlPct)}</span>
              </span>
              {isArsDisp && (
                <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 bg-bg-2 text-ink-3">
                  TC MEP <span className="text-ink-2">{tcValuacion}</span>
                </span>
              )}
            </div>
          </div>
        )

        // ── ARS broker ─────────────────────────────────────────────────────
        // Qué árbol de tabla se dibuja. La rama "ARS" tiene el SUPERSET de
        // columnas (las tres de detalle —TC Compra, Inv. USD, P&L USD— que la
        // rama USD no tiene), así que una cuenta con las dos patas va por ahí:
        // las filas de la pata dólar llenan esas columnas con su propio dato.
        // Una sección de una sola pata sigue eligiendo exactamente como antes.
        if (isARS || section.isPair) {
          return (
            <div key={broker.id} className="bg-bg-1 border border-line rounded-xl overflow-hidden mb-6">
              {Header}
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-line/50 bg-bg-2/40">
                      <th className={thClassSticky}>Activo</th>
                      <th className={thClass}>30D</th>
                      <th className={thClass}>Cantidad</th>
                      <th className={thClass}>Precio prom.</th>
                      <th className={thClass}>Actual</th>
                      {showDetail && <th className={thClass}>Invertido</th>}
                      {showDetail && isArsDisp && <th className={thClass}>TC Compra</th>}
                      {showDetail && isArsDisp && <th className={thClass}>Inv. USD</th>}
                      <th className={thClass}>Valor</th>
                      <th className={thClass}>P&L</th>
                      {showDetail && isArsDisp && <th className={thClass}>P&L USD</th>}
                      <th className={thClass} title={QUE_MIDE_VAR_DIA}><EncabezadoVarDia /></th>
                      {fdhAca && <th className={thClass}><EncabezadoColumna sesion={sesionFdh} /></th>}
                      <th className={thClass} title="Tendencia de fondo, en dólares: el precio contra su promedio de los últimos 200 días">Tendencia</th>
                      <th className={thClass} title="Impulso (RSI): de 0 a 100, qué tan rápido subió o bajó el precio en las últimas 3 semanas (como la ficha y Tu lista)">Impulso (RSI)</th>
                      <th className={thClassStickyRight}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {bposRows.map(({ key: rowKey, p, isAgg, isLot, lotCount }) => {
                      const tickerExpanded = lotesVisibles || expandedTickers.has(rowKey)
                      const c = calcRowTabla(p, section.isPair)
                      // Moneda de ESTA fila (null si fusiona las dos patas).
                      const rowCcy = p._multiCcy ? null : _ccyDeLote(p, isARS)
                      const isBond = isBondPosition(p) && !p.is_cash
                      // La clave incluye TODAS las patas del grupo: una fila de cuenta
                      // unificada fusiona el mismo bono de la pata pesos y la dólar, y
                      // su `broker` es null a propósito (ver `_buildAgg`). Con
                      // `${p.broker}:` esa fila buscaba "null:GD30", no encontraba nada
                      // y se comía los cupones: US$1.298 de diferencia con la misma
                      // cuenta separada (medido 2026-09-22, ver bondSummaryMerge.js).
                      const bondKey = `${(p._brokers || [p.broker]).join('+')}:${p.asset}`
                      const bondSummary = isBond ? bondSummaryDeLaFila(p, bondCashflowsByKey, brokers) : null
                      // La ganancia de la fila es SÓLO por precio (no realizada). Lo
                      // cobrado del bono —cupones y la ganancia de las amortizaciones,
                      // a mano o importados— es REALIZADO y va aparte, debajo, nunca
                      // sumado: misma regla que los dividendos (Nico, 2026-10-09).
                      // Hasta acá se sumaba sólo lo cargado a mano: un cupón importado
                      // no aparecía y uno confirmado sí, para el mismo bono.
                      const cobradoUsd = isBond ? cobradoDelBonoUsd(cobrosRenta, p, brokers, tcValuacion) : 0
                      const adjPnlArs = c.pnlArs
                      const adjPnlUsd = c.pnlUsd
                      const adjPnlDisp = isArsDisp ? adjPnlArs : adjPnlUsd
                      // El % debe derivar de la MISMA pata (ARS/USD) que el monto
                      // mostrado (adjPnlDisp). En 'purchase' ARS% ≠ USD%. Vista USD
                      // → adjPnlUsd/c.invUsd (bonos) o c.pnlUsd/c.invUsd; vista ARS
                      // → el % nativo. Guardas contra división por cero / sin precio.
                      const adjPnlPct = isArsDisp
                        ? ((isBond && adjPnlArs != null && p.invested > 0)
                            ? adjPnlArs / p.invested
                            : c.pnlPct)
                        : ((isBond && adjPnlUsd != null && c.invUsd > 0)
                            ? adjPnlUsd / c.invUsd
                            : (c.invUsd > 0 && c.pnlUsd != null ? c.pnlUsd / c.invUsd : null))
                      // Precio promedio. Para las filas de la pata dólar y para
                      // la que fusiona las dos, sale de `calcRowCuenta`, que
                      // divide el invertido YA CONVERTIDO por la cantidad. Ése es
                      // el promedio real: (ARS 100.000 + US$40×TC) / 150 unidades.
                      // Lo que no tiene unidad es dividir la suma CRUDA de pesos y
                      // dólares, que es lo que hace `p.invested / p.quantity` — por
                      // eso `_buildAgg` deja `invested: null` en la fila mixta.
                      // Vale porque las dos patas tienen el MISMO instrumento:
                      // cambia la moneda con la que se pagó, no la cosa comprada.
                      // En vista USD el promedio se rutea por el modo (ver
                      // routedAvgPriceUsd); en 'today' da lo mismo que antes.
                      const avgPriceUsdDisp = c._v ? c._v.avgUsd : routedAvgPriceUsd(p, tcValuacion, true)
                      // En pesos, los pesos que se pagaron (avgCostArsPerUnit, el
                      // mismo helper que el celular). Un lote con el costo en
                      // DÓLARES no tiene precio en pesos: antes `invested / quantity`
                      // publicaba esos dólares rotulados ARS; ahora se deriva ×tc.
                      const avgPriceArs = c._v
                        ? (c._v.avgArs ?? (c._v.avgUsd != null ? c._v.avgUsd * tcValuacion : null))
                        : (avgCostArsPerUnit(p)
                          ?? (avgPriceUsdDisp != null ? avgPriceUsdDisp * tcValuacion : null))
                      // El broker REAL del lote, no la moneda de la sección: es
                      // la misma corrección que ya tiene el TOTAL del día. Con una
                      // sección de una sola pata ARS da exactamente lo de antes.
                      const dvArs = dvFor(p, section.isPair
                        ? (_brokerDe(p.broker)?.currency || '').toUpperCase() === 'ARS'
                        : true)
                      const expanded = isBond && !isLot && expandedBonds.has(bondKey)
                      // colSpan del detalle de bono = total de columnas de la fila.
                      // Base 9 (Activo,30D,Cant,Prom,Actual,Valor,P&L,Var.día,acciones)
                      // + Invertido si showDetail (+1) + TC Compra/Inv.USD/P&L USD si
                      // showDetail && vista ARS (+3). USD: los 3 helpers cross-moneda
                      // se ocultan (redundantes con las columnas ya-en-USD).
                      const arsColSpan = (showDetail ? (isArsDisp ? 13 : 10) : 9) + (fdhAca ? 1 : 0) + 2   // +2: Tendencia e Impulso (RSI)
                      const cobradoDisp = isArsDisp ? cobradoUsd * tcValuacion : cobradoUsd
                      return (
                        <Fragment key={rowKey}>
                        <tr className={`border-b border-line/50 hover:bg-bg-2/40 ${p.is_cash ? 'bg-bg-2/30' : ''} ${isLot ? 'bg-bg-2/15' : ''}`}>
                          <td className={tdClassSticky}>
                            <div
                            className={`flex items-center gap-2.5 min-w-0 ${isLot ? 'pl-6 opacity-75' : ''} ${p.is_cash ? '' : 'cursor-pointer'}`}
                            onClick={p.is_cash ? undefined : () => navigate(`/activo/${encodeURIComponent(p.asset)}`)}
                            title={p.is_cash ? undefined : `Ver detalle de ${p.asset} — operaciones, FIFO y gráfico`}
                          >
                              {isLot && <span className="text-ink-3 font-mono text-sm select-none -ml-3" title="Lote">└</span>}
                              <AssetLogo asset={cashAssetLabel(p)} isCash={p.is_cash} size={isLot ? (compact ? 18 : 22) : (compact ? 26 : 32)} />
                              <div className="min-w-0">
                                <div className="font-semibold text-ink-0 flex items-center gap-1.5 flex-wrap">
                                  {p.is_cash ? cashAssetLabel(p) : (
                                    <button
                                      type="button"
                                      onClick={() => navigate(`/activo/${encodeURIComponent(p.asset)}`)}
                                      className="hover:text-rendi-accent transition-colors"
                                      title={`Ver detalle de ${p.asset}`}
                                    >
                                      {p.asset}
                                    </button>
                                  )}
                                  {!!p.is_cash && <EtiquetaEfectivo className={chipSize} />}
                                  {/* Chip de moneda: sólo en la cuenta unificada,
                                      donde conviven las dos patas y hace falta
                                      saber de cuál viene cada fila. En una cuenta
                                      de una sola pata sería ruido — la moneda ya
                                      la dice el badge del header. */}
                                  {section.isPair && !p.is_cash && (
                                    rowCcy === null ? (
                                      <EtiquetaMoneda moneda="AMBAS" className={chipSize}
                                        title={`Comprado en pesos y en dólares (${(p._brokers || []).join(' y ')})`} />
                                    ) : (
                                      <EtiquetaMoneda moneda={rowCcy === 'ARS' ? 'ARS' : 'USD'} className={chipSize}
                                        title={`Comprado en ${rowCcy === 'ARS' ? 'pesos' : 'dólares'} — ${brokerLegLabel(p.broker, brokers)}`} />
                                    )
                                  )}
                                  {isBond && <EtiquetaBono className={chipSize} />}
                                  {!!p.price_override && <span className="text-rendi-warn" title="Precio manual configurado">●</span>}
                                </div>
                                <div className="text-[11px] text-ink-3 mt-0.5 tabular flex items-center gap-2">
                                  <span>{
                                    // En un bono, el renglón de contexto dice vencimiento y
                                    // próximo cobro en vez de la fecha de compra: es lo que la
                                    // zona "Renta Fija" mostraba en su card y lo que hace que el
                                    // bono se entienda siendo una fila más. En un LOTE suelto
                                    // sigue yendo la fecha, que es lo único que lo distingue de
                                    // sus hermanos (el vencimiento es el mismo para todos).
                                    (!isLot && lineaDelBono(p))
                                    || (isAgg && lotCount > 1 ? `desde ${p.entry_date || '—'}` : (p.entry_date || 'sin fecha'))
                                  }</span>
                                  {/* En el renglón de la fecha y no al lado del nombre: con la
                                      moneda ya ahí, la columna no da para las dos y la fila
                                      se partía en dos renglones. */}
                                  {/* Sobre los LOTES, no sobre la fila. La fila
                                      agregada es sintética: su `tc_compra` sale de
                                      un lote (o de ninguno, si fusiona monedas), así
                                      que preguntarle a ella daba las dos respuestas
                                      equivocadas — badge de más cuando los lotes SÍ
                                      tienen su TC, y badge de menos cuando le faltaba
                                      al segundo lote pero no al primero. */}
                                  {(p._lots || [p]).some(l => lotMissingPurchaseRate(l, costBasis, true)) && (
                                    <EtiquetaFaltaTc
                                      className="text-[11px]"
                                      onClick={e => {
                                        // stopPropagation: la celda entera navega al
                                        // detalle del activo, que es READ-ONLY. La
                                        // etiqueta dice "falta el TC", así que tiene que
                                        // llevar a donde se carga.
                                        e.stopPropagation()
                                        const faltan = (p._lots || [p]).filter(
                                          l => lotMissingPurchaseRate(l, costBasis, true))
                                        if (faltan.length === 1) openEdit(faltan[0])
                                        else if (isAgg) openEditGroup(p)
                                        else openEdit(p)
                                      }}
                                    />
                                  )}
                                  {isAgg && lotCount > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => navigate(`/activo/${encodeURIComponent(p.asset)}`)}
                                      className="inline-flex items-center gap-0.5 text-rendi-accent hover:text-rendi-accent/80 normal-case tracking-normal"
                                      title={`Ver los ${lotCount} lotes de ${p.asset} (operaciones, FIFO y gráfico)`}
                                    >
                                      <LayersIcon size={10} strokeWidth={1.75} /> {lotCount} lotes
                                    </button>
                                  )}
                                  {isBond && !isLot && (
                                    <button
                                      onClick={(e) => { e.stopPropagation(); toggleBondExpand(p) }}
                                      className="inline-flex items-center gap-0.5 text-rendi-accent hover:text-rendi-accent/80 normal-case tracking-normal"
                                      title={expanded ? 'Ocultar cobranzas y meta del bono' : 'Ver meta + historial de cobranzas'}
                                    >
                                      {expanded ? <ChevronUp size={10} strokeWidth={1.75} /> : <ChevronDown size={10} strokeWidth={1.75} />}
                                      {expanded
                                        ? 'Ocultar cobranzas'
                                        : `Ver cobranzas${bondSummary?.ops?.length ? ` (${bondSummary.ops.length})` : ''}`}
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className={`${tdClass}`}>
                            {p.is_cash ? (
                              <span className="text-ink-3 text-xs">—</span>
                            ) : (
                              <LazySparkline symbol={(p.asset || '').toUpperCase()} variant="row" />
                            )}
                          </td>
                          <td className={`${tdClass} text-ink-2 tabular`}>{hidden && p.is_cash ? '••••••' : (p.quantity ?? '—')}</td>
                          <td className={`${tdClass} text-ink-2 tabular`}>{isArsDisp
                            ? (avgPriceArs != null ? `ARS ${ars(avgPriceArs)}` : '—')
                            : (avgPriceUsdDisp != null ? `USD ${usd(avgPriceUsdDisp)}` : '—')}</td>
                          <td className={`${tdClass} text-ink-1 tabular`}>{c.priceArs != null ? <FlashValue value={c.priceArs}>{isArsDisp ? `ARS ${ars(c.priceArs)}` : `USD ${usd(c.priceArs / tcValuacion)}`}</FlashValue> : <span title="Cargando precio" className="text-ink-3">—</span>}</td>
                          {showDetail && <td className={`${tdClass} text-ink-1 tabular`}>{hidden ? '••••••' : (isArsDisp
                            /* `p.invested` está en la moneda del LOTE. En la fila que
                               fusiona las dos patas es null a propósito (sumar pesos con
                               dólares crudos no da nada), así que el invertido en pesos
                               sale del costo YA convertido. */
                            ? ((c._v ? (c._v.investedArs ?? (c._v.investedUsd != null ? c._v.investedUsd * tcValuacion : null)) : p.invested) != null
                                ? fmtArs(c._v ? (c._v.investedArs ?? c._v.investedUsd * tcValuacion) : p.invested) : '—')
                            : (c.invUsd != null ? fmtUsd(c.invUsd) : '—'))}</td>}
                          {showDetail && isArsDisp && <td className={`${tdClass} text-ink-3 text-xs tabular`}>{p.tc_compra ?? '—'}</td>}
                          {showDetail && isArsDisp && <td className={`${tdClass} text-ink-2 tabular`}>{c.invUsd != null ? (hidden ? '••••••' : fmtUsd(c.invUsd)) : '—'}</td>}
                          <td className={`${tdClass} text-ink-0 font-medium tabular`}>{hidden ? '••••••' : (isArsDisp ? (c.valueArs != null ? <FlashValue value={c.valueArs}>{fmtArs(c.valueArs)}</FlashValue> : <span title="Cargando precio" className="text-ink-3">—</span>) : (c.valueUsd != null ? <FlashValue value={c.valueUsd}>{fmtUsd(c.valueUsd)}</FlashValue> : <span title="Cargando precio" className="text-ink-3">—</span>))}{!isLot && <PesoEnCartera valor={isArsDisp ? c.valueArs : c.valueUsd} total={totalPesoDisp} nombre={section.label} />}</td>
                          <td className={`${tdClass} tabular`}>
                            <span className="inline-flex items-center gap-1.5">
                              <span className={`font-semibold ${colorClass(adjPnlDisp)}`}>
                                {hidden ? '••••••' : (adjPnlDisp != null ? `${adjPnlDisp >= 0 ? '+' : '-'}${isArsDisp ? `ARS ${ars(Math.abs(adjPnlDisp))}` : `USD ${usd(Math.abs(adjPnlDisp))}`}` : '—')}
                              </span>
                              {adjPnlPct != null && (
                                <span className={`text-[11px] font-medium px-1.5 py-0.5 rounded-full ${adjPnlPct >= 0 ? 'bg-rendi-pos/10 text-rendi-pos' : 'bg-rendi-neg/10 text-rendi-neg'}`}>{pctSigned(adjPnlPct)}</span>
                              )}
                            </span>
                            {!hidden && isBond && !isLot && Math.abs(cobradoUsd) >= 0.005 && (
                              <span className="block text-[11px] text-rendi-pos tabular normal-case" title="Ganancia realizada: lo que ya cobraste de este bono (cupones y lo ganado al amortizar). No está sumado a la ganancia por precio.">
                                aparte: {cobradoDisp >= 0 ? '+' : '−'}{isArsDisp ? `ARS ${ars(Math.abs(cobradoDisp))}` : `USD ${usd(Math.abs(cobradoDisp))}`} cobrado
                              </span>
                            )}
                          </td>
                          {showDetail && isArsDisp && <td className={`${tdClass} font-medium tabular ${colorClass(c.pnlUsd)}`}>{hidden ? '••••••' : (c.pnlUsd != null ? `${c.pnlUsd >= 0 ? '+' : '-'}USD ${usd(Math.abs(c.pnlUsd))}` : '—')}</td>}
                          <td className={`${tdClass} tabular`}>
                            {dvArs ? (
                              <div className="leading-tight">
                                <div className={`font-medium ${colorClass(dvArs.amount)}`}>{hidden ? '••••••' : <>{dvArs.amount >= 0 ? '+' : '-'}{isArsDisp ? `ARS ${ars(Math.abs(dvArs.amount))}` : `USD ${usd(Math.abs(dvArs.amount / tcValuacion))}`}</>}</div>
                                <div className={`text-[10px] font-mono ${colorClass(dvArs.amount)}`}>{pctSigned(dvArs.pct)}</div>
                              </div>
                            ) : (
                              <span className="text-ink-3" title="Sin cierre anterior disponible para este símbolo">—</span>
                            )}
                          </td>
                          {fdhAca && (
                            <td className={`${tdClass} tabular`}>
                              <CeldaFueraDeHorario r={sumarTenencias((p._lots || [p]).map(l => l.id), impactoFdh)}
                                moneda={displayCurrency} oculto={hidden} />
                            </td>
                          )}
                          {celdasTecnicas(p, isLot)}
                          <td className={tdClassStickyRight}>
                            <div className="flex items-center gap-1 justify-end">
                              {!p.is_cash && (
                                <InlineAIButton
                                  topic="position"
                                  params={{ asset: p.asset, broker: p.broker }}
                                  subtitle={`${p.asset} · ${brokerLegLabel(p.broker, brokers)}`}
                                />
                              )}
                              <ActionMenu items={buildPositionMenu(p, { openEdit, openEditGroup, openAdd, openBuy: openBuyForPosition, openSell, openMove, openAlert: openAlertForPosition, del, openCashFlow, openConvert, openBondCashflow, broker: _brokerDe(p.broker) || broker, isAgg, lotCount, expanded: tickerExpanded, onToggleLots: () => toggleTicker(rowKey) })} />
                            </div>
                          </td>
                        </tr>
                        {expanded && (
                          <BondDetailRow
                            p={p}
                            filaFusionada={filaSinUnaPata(p)}
                            colSpan={arsColSpan}
                            summary={bondSummary}
                            pendingDates={pendientesDeLaFila(p)}
                            cobros={cobrosRenta}
                            brokers={brokers}
                            isARS={true}
                            isArsDisp={isArsDisp}
                            tcValuacion={tcValuacion}
                            currentPrice={c.priceArs}
                            tcMep={tcMepStrict}
                            cerSeries={cerSeries} cerBasis={cerBasis}
                            cerStale={cerStale}
                            onAddCoupon={() => openBondCashflow(p, 'coupon')}
                            onAddAmortization={() => openBondCashflow(p, 'amortization')}
                          />
                        )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-line-2 bg-bg-2/40">
                      {/* Activo + 30D + Cantidad + Precio prom + Actual collapsed (colSpan=5) */}
                      <td colSpan={5} className="px-3 py-2.5 text-xs font-bold text-ink-2">TOTAL</td>
                      {showDetail && <td className="px-3 py-2.5 text-xs font-bold text-ink-0 tabular">{hidden ? '••••••' : (isArsDisp ? fmtArs(investedDisp) : fmtUsd(investedDisp))}</td>}
                      {showDetail && isArsDisp && <td className="px-3 py-2.5 text-xs text-ink-3">—</td>}
                      {showDetail && isArsDisp && <td className="px-3 py-2.5 text-xs font-bold text-ink-0 tabular">{hidden ? '••••••' : fmtUsd(r.invested)}</td>}
                      <td className="px-3 py-2.5 text-xs font-bold text-ink-0 tabular">{hidden ? '••••••' : (isArsDisp ? fmtArs(valueDisp) : fmtUsd(valueDisp))}</td>
                      <td className="px-3 py-2.5 text-xs tabular">
                        <span className="inline-flex items-center gap-1.5">
                          <span className={`font-bold ${colorClass(footPnl)}`}>{hidden ? '••••••' : (isArsDisp ? `${pnlDisp >= 0 ? '+' : '-'}ARS ${ars(Math.abs(pnlDisp))}` : `${pnlDisp >= 0 ? '+' : '-'}USD ${usd(Math.abs(pnlDisp))}`)}</span>
                          {investedDisp > 0 && (
                            <span className={`text-[11px] font-medium px-1.5 py-0.5 rounded-full ${footPnl >= 0 ? 'bg-rendi-pos/10 text-rendi-pos' : 'bg-rendi-neg/10 text-rendi-neg'}`}>{pctSigned(headerPnlPct)}</span>
                          )}
                          {!hidden && (
                            <ReturnFxHint pnlArs={r.pnlArs} invArs={r.invArs}
                                          pnlUsd={r.pnlUsd} invUsd={r.invested}
                                          isArsDisp={isArsDisp} />
                          )}
                        </span>
                      </td>
                      {showDetail && isArsDisp && <td className={`px-3 py-2.5 text-xs font-bold tabular ${colorClass(r.pnlUsd)}`}>{hidden ? '••••••' : `${r.pnlUsd >= 0 ? '+' : '-'}USD ${usd(Math.abs(r.pnlUsd))}`}</td>}
                      <td className="px-3 py-2.5 text-xs font-bold tabular">
                        {brokerHasDay
                          ? <span className={colorClass(brokerDay)}>{hidden ? '••••••' : (isArsDisp ? `${brokerDay >= 0 ? '+' : '-'}ARS ${ars(Math.abs(brokerDay))}` : `${brokerDay >= 0 ? '+' : '-'}USD ${usd(Math.abs(brokerDay / tcValuacion))}`)}</span>
                          : <span className="text-ink-3">—</span>}
                      </td>
                      {fdhAca && (
                        <td className="px-3 py-2.5 text-xs font-bold tabular">
                          <CeldaFueraDeHorario soloMonto r={sumarTenencias(bposRaw.map(l => l.id), impactoFdh)}
                            moneda={displayCurrency} oculto={hidden} />
                        </td>
                      )}
                      <td colSpan={2} />
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )
        }

        // ── USD broker ─────────────────────────────────────────────────────
        return (
          <div key={broker.id} className="bg-bg-1 border border-line rounded-xl overflow-hidden mb-6">
            {Header}
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-line/30">
                    <th className={thClassSticky}>Activo</th>
                    <th className={thClass}>30D</th>
                    <th className={thClass}>Cantidad</th>
                    <th className={thClass}>Precio prom.</th>
                    <th className={thClass}>Actual</th>
                    {showDetail && <th className={thClass}>Invertido</th>}
                    <th className={thClass}>Valor</th>
                    <th className={thClass}>P&L</th>
                    <th className={thClass} title={QUE_MIDE_VAR_DIA}><EncabezadoVarDia /></th>
                    {fdhAca && <th className={thClass}><EncabezadoColumna sesion={sesionFdh} /></th>}
                    <th className={thClass} title="Tendencia de fondo, en dólares: el precio contra su promedio de los últimos 200 días">Tendencia</th>
                    <th className={thClass} title="Impulso (RSI): de 0 a 100, qué tan rápido subió o bajó el precio en las últimas 3 semanas (como la ficha y Tu lista)">Impulso (RSI)</th>
                    <th className={thClassStickyRight}></th>
                  </tr>
                </thead>
                <tbody>
                  {bposRows.map(({ key: rowKey, p, isAgg, isLot, lotCount }) => {
                    const tickerExpanded = lotesVisibles || expandedTickers.has(rowKey)
                    const c = calcRowUSDT(p)
                    const isBond = isBondPosition(p) && !p.is_cash
                    // Ver el comentario equivalente en la tabla ARS: la clave lleva
                    // TODAS las patas, porque la fila de cuenta unificada no tiene una.
                    const bondKey = `${(p._brokers || [p.broker]).join('+')}:${p.asset}`
                    const bondSummary = isBond ? bondSummaryDeLaFila(p, bondCashflowsByKey, brokers) : null
                    // La ganancia de la fila es SÓLO por precio; lo cobrado va aparte
                    // (ver el comentario equivalente en la tabla ARS).
                    const cobradoUsd = isBond ? cobradoDelBonoUsd(cobrosRenta, p, brokers, tcValuacion) : 0
                    const cobradoDisp = isArsDisp ? cobradoUsd * tcValuacion : cobradoUsd
                    const adjPnl = c.pnl
                    // P&L en la moneda de DISPLAY: calcUSDT sólo da USD → la pata ARS
                    // se deriva ×tcValuacion. El % (abajo) es adimensional, no se convierte.
                    const adjPnlDisp = isArsDisp ? (adjPnl != null ? adjPnl * tcValuacion : null) : adjPnl
                    // P&L% del bono sobre el costo en USD (c.investedUsd ya respeta
                    // la moneda del lote: un bono en pesos va ÷MEP, no se cuenta crudo).
                    const adjPnlCost = c.investedUsd ?? p.invested
                    const adjPnlPct = (isBond && adjPnl != null && adjPnlCost > 0)
                      ? adjPnl / adjPnlCost
                      : c.pnlPct
                    // Lote(s) cuyo COSTO está en pesos alojados en una cuenta USD
                    // (acción AR/bono comprado en pesos, CEDEAR sin sibling): ahí
                    // `p.buy_price`/`p.invested` están en PESOS y mostrarlos como
                    // dólares infla ~1500×. Esos van por el ruteo (que además
                    // respeta el tc_compra del lote); el resto conserva EXACTO el
                    // comportamiento previo (buy_price primero).
                    const _lotsUsd = (p._lots && p._lots.length) ? p._lots : [p]
                    const _anyCostInPesos = _lotsUsd.some(l => costInPesos(l))
                    const avgPrice = (!p.is_cash && p.quantity > 0)
                      ? (_anyCostInPesos
                        ? routedAvgPriceUsd(p, tcCedear, false)
                        : (p.buy_price ?? (p.invested ? p.invested / p.quantity : null)))
                      : null
                    const dvUsd = dvFor(p, false)
                    const expanded = isBond && !isLot && expandedBonds.has(bondKey)
                    return (
                      <Fragment key={rowKey}>
                      <tr className={`border-b border-line/50 hover:bg-bg-2/40 ${p.is_cash ? 'bg-bg-2/30' : ''} ${isLot ? 'bg-bg-2/15' : ''}`}>
                        <td className={tdClassSticky}>
                          <div
                            className={`flex items-center gap-2.5 min-w-0 ${isLot ? 'pl-6 opacity-75' : ''} ${p.is_cash ? '' : 'cursor-pointer'}`}
                            onClick={p.is_cash ? undefined : () => navigate(`/activo/${encodeURIComponent(p.asset)}`)}
                            title={p.is_cash ? undefined : `Ver detalle de ${p.asset} — operaciones, FIFO y gráfico`}
                          >
                            {isLot && <span className="text-ink-3 font-mono text-sm select-none -ml-3" title="Lote">└</span>}
                            <AssetLogo asset={cashAssetLabel(p)} isCash={p.is_cash} size={isLot ? (compact ? 18 : 22) : (compact ? 26 : 32)} />
                            <div className="min-w-0">
                              <div className="font-semibold text-ink-0 flex items-center gap-1.5 flex-wrap">
                                {p.is_cash ? cashAssetLabel(p) : (
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/activo/${encodeURIComponent(p.asset)}`)}
                                    className="hover:text-rendi-accent transition-colors"
                                    title={`Ver detalle de ${p.asset}`}
                                  >
                                    {p.asset}
                                  </button>
                                )}
                                {!!p.is_cash && <EtiquetaEfectivo className="text-[12.5px]" />}
                                {isBond && <EtiquetaBono className="text-[12.5px]" />}
                                {!!p.price_override && <span className="text-rendi-warn" title="Precio manual configurado">●</span>}
                              </div>
                              <div className="text-[11px] text-ink-3 mt-0.5 tabular flex items-center gap-2">
                                <span>{
                                    // En un bono, el renglón de contexto dice vencimiento y
                                    // próximo cobro en vez de la fecha de compra: es lo que la
                                    // zona "Renta Fija" mostraba en su card y lo que hace que el
                                    // bono se entienda siendo una fila más. En un LOTE suelto
                                    // sigue yendo la fecha, que es lo único que lo distingue de
                                    // sus hermanos (el vencimiento es el mismo para todos).
                                    (!isLot && lineaDelBono(p))
                                    || (isAgg && lotCount > 1 ? `desde ${p.entry_date || '—'}` : (p.entry_date || 'sin fecha'))
                                  }</span>
                                {/* En el renglón de la fecha, igual que la otra tabla. */}
                                {!hidden && <TcMissingBadge p={p} costBasis={costBasis} className="text-[11px]" />}
                                {isAgg && lotCount > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/activo/${encodeURIComponent(p.asset)}`)}
                                    className="inline-flex items-center gap-0.5 text-rendi-accent hover:text-rendi-accent/80 normal-case tracking-normal"
                                    title={`Ver los ${lotCount} lotes de ${p.asset} (operaciones, FIFO y gráfico)`}
                                  >
                                    <LayersIcon size={10} strokeWidth={1.75} /> {lotCount} lotes
                                  </button>
                                )}
                                {isBond && !isLot && (
                                  <button
                                    onClick={(e) => { e.stopPropagation(); toggleBondExpand(p) }}
                                    className="inline-flex items-center gap-0.5 text-rendi-accent hover:text-rendi-accent/80 normal-case tracking-normal"
                                    title={expanded ? 'Ocultar cobranzas y meta del bono' : 'Ver meta + historial de cobranzas'}
                                  >
                                    {expanded ? <ChevronUp size={10} strokeWidth={1.75} /> : <ChevronDown size={10} strokeWidth={1.75} />}
                                    {expanded
                                      ? 'Ocultar cobranzas'
                                      : `Ver cobranzas${bondSummary?.ops?.length ? ` (${bondSummary.ops.length})` : ''}`}
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className={`${tdClass}`}>
                          {p.is_cash ? (
                            <span className="text-ink-3 text-xs">—</span>
                          ) : (
                            <LazySparkline symbol={(p.asset || '').toUpperCase()} variant="row" />
                          )}
                        </td>
                        <td className={`${tdClass} text-ink-2 tabular`}>{hidden && p.is_cash ? '••••••' : (p.quantity ?? '—')}</td>
                        <td className={`${tdClass} text-ink-2 tabular`}>{avgPrice != null ? (isArsDisp ? fmtArs(avgPrice * tcValuacion) : fmtUsd(avgPrice)) : '—'}</td>
                        <td className={`${tdClass} text-ink-1 tabular`}>{c.price != null ? <FlashValue value={c.price}>{isArsDisp ? fmtArs(c.price * tcValuacion) : fmtUsd(c.price)}</FlashValue> : <span title="Cargando precio" className="text-ink-3">—</span>}</td>
                        {showDetail && <td className={`${tdClass} text-ink-1 tabular`}>{hidden ? '••••••' : (isArsDisp ? fmtArs((c.investedUsd ?? p.invested) * tcValuacion) : fmtUsd(c.investedUsd ?? p.invested))}</td>}
                        <td className={`${tdClass} text-ink-0 font-medium tabular`}>{hidden ? '••••••' : (c.value != null ? <FlashValue value={c.value}>{isArsDisp ? fmtArs(c.value * tcValuacion) : fmtUsd(c.value)}</FlashValue> : <span title="Cargando precio" className="text-ink-3">—</span>)}{!isLot && <PesoEnCartera valor={c.value != null && isArsDisp ? c.value * tcValuacion : c.value} total={totalPesoDisp} nombre={section.label} />}</td>
                        <td className={`${tdClass} tabular`}>
                          <span className="inline-flex items-center gap-1.5">
                            <span className={`font-semibold ${colorClass(adjPnlDisp)}`}>
                              {hidden ? '••••••' : (adjPnlDisp != null ? `${adjPnlDisp >= 0 ? '+' : '-'}${isArsDisp ? `ARS ${ars(Math.abs(adjPnlDisp))}` : `USD ${usd(Math.abs(adjPnlDisp))}`}` : '—')}
                            </span>
                            {adjPnlPct != null && (
                              <span className={`text-[11px] font-medium px-1.5 py-0.5 rounded-full ${adjPnlPct >= 0 ? 'bg-rendi-pos/10 text-rendi-pos' : 'bg-rendi-neg/10 text-rendi-neg'}`}>{pctSigned(adjPnlPct)}</span>
                            )}
                          </span>
                          {!hidden && isBond && !isLot && Math.abs(cobradoUsd) >= 0.005 && (
                            <span className="block text-[11px] text-rendi-pos tabular normal-case" title="Ganancia realizada: lo que ya cobraste de este bono (cupones y lo ganado al amortizar). No está sumado a la ganancia por precio.">
                              aparte: {cobradoDisp >= 0 ? '+' : '−'}{isArsDisp ? `ARS ${ars(Math.abs(cobradoDisp))}` : `USD ${usd(Math.abs(cobradoDisp))}`} cobrado
                            </span>
                          )}
                        </td>
                        <td className={`${tdClass} tabular`}>
                          {dvUsd ? (
                            <div className="leading-tight">
                              <div className={`font-medium ${colorClass(dvUsd.amount)}`}>{hidden ? '••••••' : <>{dvUsd.amount >= 0 ? '+' : '-'}{isArsDisp ? `ARS ${ars(Math.abs(dvUsd.amount * tcValuacion))}` : `USD ${usd(Math.abs(dvUsd.amount))}`}</>}</div>
                              <div className={`text-[10px] font-mono ${colorClass(dvUsd.amount)}`}>{pctSigned(dvUsd.pct)}</div>
                            </div>
                          ) : (
                            <span className="text-ink-3" title="Sin cierre anterior disponible para este símbolo">—</span>
                          )}
                        </td>
                        {fdhAca && (
                          <td className={`${tdClass} tabular`}>
                            <CeldaFueraDeHorario r={sumarTenencias((p._lots || [p]).map(l => l.id), impactoFdh)}
                              moneda={displayCurrency} oculto={hidden} />
                          </td>
                        )}
                        {celdasTecnicas(p, isLot)}
                        <td className={tdClassStickyRight}>
                          <div className="flex items-center gap-1 justify-end">
                            {!p.is_cash && (
                              <InlineAIButton
                                topic="position"
                                params={{ asset: p.asset, broker: p.broker }}
                                subtitle={`${p.asset} · ${brokerLegLabel(p.broker, brokers)}`}
                              />
                            )}
                            <ActionMenu items={buildPositionMenu(p, { openEdit, openEditGroup, openAdd, openBuy: openBuyForPosition, openSell, openMove, openAlert: openAlertForPosition, del, openCashFlow, openConvert, openBondCashflow, broker: _brokerDe(p.broker) || broker, isAgg, lotCount, expanded: tickerExpanded, onToggleLots: () => toggleTicker(rowKey) })} />
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <BondDetailRow
                          p={p}
                          filaFusionada={filaSinUnaPata(p)}
                          colSpan={(showDetail ? 10 : 9) + (fdhAca ? 1 : 0) + 2}
                          summary={bondSummary}
                          pendingDates={pendientesDeLaFila(p)}
                          cobros={cobrosRenta}
                          brokers={brokers}
                          isARS={false}
                          isArsDisp={isArsDisp}
                          tcValuacion={tcValuacion}
                          currentPrice={c.price}
                          tcMep={tcMepStrict}
                          cerSeries={cerSeries} cerBasis={cerBasis}
                          cerStale={cerStale}
                          onAddCoupon={() => openBondCashflow(p, 'coupon')}
                          onAddAmortization={() => openBondCashflow(p, 'amortization')}
                        />
                      )}
                      </Fragment>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-line-2 bg-bg-2/30">
                    {/* Activo + 30D + Cantidad + Precio prom + Actual collapsed (colSpan=5) */}
                    <td colSpan={5} className="px-3 py-2.5 text-xs font-bold text-ink-2">TOTAL</td>
                    {showDetail && <td className="px-3 py-2.5 text-xs font-bold text-ink-0 tabular">{hidden ? '••••••' : (isArsDisp ? fmtArs(r.invested * tcValuacion) : fmtUsd(r.invested))}</td>}
                    <td className="px-3 py-2.5 text-xs font-bold text-ink-0 tabular">{hidden ? '••••••' : (isArsDisp ? fmtArs(r.value * tcValuacion) : fmtUsd(r.value))}</td>
                    <td className="px-3 py-2.5 text-xs tabular">
                      <span className="inline-flex items-center gap-1.5">
                        <span className={`font-bold ${colorClass(r.pnlUsd)}`}>{hidden ? '••••••' : (isArsDisp ? `${r.pnlUsd >= 0 ? '+' : '-'}ARS ${ars(Math.abs(r.pnlUsd * tcValuacion))}` : `${r.pnlUsd >= 0 ? '+' : '-'}USD ${usd(Math.abs(r.pnlUsd))}`)}</span>
                        {r.invested > 0 && (
                          <span className={`text-[11px] font-medium px-1.5 py-0.5 rounded-full ${r.pnlUsd >= 0 ? 'bg-rendi-pos/10 text-rendi-pos' : 'bg-rendi-neg/10 text-rendi-neg'}`}>{pctSigned(r.pnlUsd / r.invested)}</span>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-xs font-bold tabular">
                      {brokerHasDay
                        ? <span className={colorClass(brokerDay)}>{hidden ? '••••••' : (isArsDisp ? `${brokerDay >= 0 ? '+' : '-'}ARS ${ars(Math.abs(brokerDay * tcValuacion))}` : `${brokerDay >= 0 ? '+' : '-'}USD ${usd(Math.abs(brokerDay))}`)}</span>
                        : <span className="text-ink-3">—</span>}
                    </td>
                    {fdhAca && (
                      <td className="px-3 py-2.5 text-xs font-bold tabular">
                        <CeldaFueraDeHorario soloMonto r={sumarTenencias(bposRaw.map(l => l.id), impactoFdh)}
                          moneda={displayCurrency} oculto={hidden} />
                      </td>
                    )}
                    <td colSpan={2} />
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )
      })}

      {/* Estado vacío: todos los brokers quedaron filtrados (búsqueda sin
          coincidencias). El grupo de Plazos Fijos sigue mostrándose debajo —
          es una clase de activo aparte y no entra en el filtro de posiciones. */}
      {isFiltering && visibleBrokerCount === 0 && (
        <div className="bg-bg-1 border border-line rounded-xl mb-6">
          <EmptyState
            title="Sin coincidencias"
            description="Ninguna posición coincide con los filtros. Probá limpiar la búsqueda o elegir otro broker."
          />
        </div>
      )}

      {/* Lo que quedó de la zona Renta Fija: el listado de secciones que el
          usuario archivó en su momento, para poder restaurarlas. Sin esto no
          habría ninguna pantalla desde donde traerlas de vuelta. */}
      <PosicionesArchivadas reloadKey={positions.length} onChanged={loadAll} />

      {/* Futuros abiertos: sección propia porque un futuro NO es una tenencia
          (no tenés el activo, y un short vale al revés). */}
      <FuturosGroup brokers={brokers} onChange={loadAll} />

      {/* Grupo Plazos fijos + su form de alta (lo dispara el flujo o el header del grupo) */}
      <PlazosFijosGroup reloadKey={pfReloadKey} onAdd={() => setPfFormOpen(true)} onTotals={setPfTotals} brokers={brokers} onChange={loadAll} />
      {pfFormOpen && (
        <PfFormModal
          onClose={() => setPfFormOpen(false)}
          onSaved={() => { setPfFormOpen(false); setPfReloadKey(k => k + 1); loadAll() }}
          brokers={brokers}
        />
      )}

      {modal === 'add-flow' && (
        <AddPositionFlow
          onClose={() => { setFlowQuery(''); setModal(null) }}
          onAssetSelected={onAssetSelectedFromFlow}
          brokers={brokers}
          initialBroker={form.broker || null}
          initialQuery={flowQuery}
          onPlazoFijo={() => { setModal(null); setPfFormOpen(true) }}
        />
      )}

      {(modal === 'add' || modal === 'edit') && (
        <PositionFormModal
          mode={modal}
          form={form}
          setForm={setForm}
          brokers={brokers}
          selectedBrokerCurrency={selectedBrokerCurrency}
          tcValuacion={tcValuacion}
          onClose={() => setModal(null)}
          onSave={save}
          onChangeAsset={modal === 'add'
            ? () => { setForm(f => ({ ...f, asset: '' })); setModal('add-flow') }
            : undefined}
          // Editar ya no cambia el broker: el enlace abre «Mover a otro broker»
          // con el lote tal como está guardado (no con el formulario a medio editar).
          onMove={openMove
            ? () => { setModal(null); openMove(positions.find(x => x.id === form.id) || form) }
            : null}
        />
      )}

      {mover.host}

      {modal === 'edit-group' && groupTarget && (
        <EditGroupModal
          group={groupTarget}
          ctx={groupCtx}
          brokers={brokers}
          onClose={() => setModal(null)}
          onSave={saveGroup}
        />
      )}

      {modal === 'cashflow' && (
        <CashFlowModal
          form={cashFlowForm}
          setForm={setCashFlowForm}
          tcValuacion={tcValuacion}
          fxHist={fxHist}
          onClose={() => setModal(null)}
          onConfirm={confirmCashFlow}
        />
      )}

      {modal === 'sell' && (
        <SellModal
          form={sellForm}
          setForm={setSellForm}
          positions={positions}
          brokers={brokers}
          tcValuacion={tcValuacion}
          fxHist={fxHist}
          onClose={() => setModal(null)}
          onConfirm={confirmSell}
        />
      )}

      {/* Modal: "Registrar venta" sin posiciones abiertas — mensaje + CTA
          a registrar compra. Evita que el user clickee venta y se quede
          sin feedback (pasaba antes con el primer-uso). */}
      {modal === 'sell-empty' && (
        <Modal title="Todavía no hay posiciones para vender" onClose={() => setModal(null)}>
          <div className="space-y-4">
            <p className="text-sm text-ink-2 leading-relaxed">
              Primero tenés que registrar una compra. Una vez que tengas posiciones
              abiertas, vas a poder venderlas con FIFO automático desde acá.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => { setModal(null); setSellPickFrom(null) }}
                className="text-xs text-ink-3 hover:text-ink-0 px-3 py-2 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => { setModal(null); openAdd() }}
                className="inline-flex items-center gap-1.5 text-xs bg-data-violet hover:bg-data-violet/90 text-white px-4 py-2 rounded-sm transition-colors"
              >
                <Plus size={12} strokeWidth={2} /> Registrar compra
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal: selector de posición para vender — aparece cuando hay 2+
          posiciones no-cash. Si hay 1 sola, openSellFromHeader la abre
          directo sin pasar por acá. */}
      {/* Elegir la pata a editar cuando el activo está comprado en las dos
          monedas de la cuenta. Una pata con un solo lote va directo al editor de
          posición; con varios, al de grupo — los dos caminos que ya existían. */}
      {modal === 'edit-picker' && editPickFrom && (
        <Modal title="¿Cuál querés editar?" onClose={() => { setModal(null); setEditPickFrom(null) }}>
          <div className="space-y-2">
            <p className="text-xs text-ink-3 leading-relaxed mb-2">
              Tenés este activo comprado en las dos monedas de la cuenta. Cada una tiene
              su propio precio de compra y su tipo de cambio, así que se editan por separado.
            </p>
            <ul className="space-y-1.5">
              {editPickFrom.map(({ broker, lots, moneda }) => {
                const qty = lots.reduce((t, l) => t + (l.quantity || 0), 0)
                const esArs = moneda === 'ARS'
                const inv = lots.reduce((t, l) => t + (l.invested || 0) + (l.commissions || 0), 0)
                return (
                  <li key={`${broker}:${moneda}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setModal(null); setEditPickFrom(null)
                        setTimeout(() => {
                          if (lots.length === 1) openEdit(lots[0])
                          else openEditGroup(_buildAgg(lots[0].asset, lots, esArs ? 'ARS' : 'USD'))
                        }, 0)
                      }}
                      className="w-full p-3 border border-line hover:border-data-violet hover:bg-data-violet/[0.04] rounded text-left transition-all group flex items-center gap-3"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-0.5">
                          <span className="text-sm font-semibold text-ink-0">{cuentaDe(broker, brokers)}</span>
                          <EtiquetaMoneda moneda={esArs ? 'ARS' : 'USD'} className="text-[11.5px]" />
                        </div>
                        <div className="text-xs text-ink-3 leading-relaxed">
                          {qty} unidades · {lots.length} {lots.length === 1 ? 'lote' : 'lotes'} ·
                          {' '}invertido {esArs ? `ARS ${ars(inv)}` : `USD ${usd(inv)}`}
                        </div>
                      </div>
                      <span className="text-xs font-medium text-data-violet group-hover:translate-x-0.5 transition-transform">
                        Editar →
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            <div className="flex justify-end pt-3 mt-2 border-t border-line/40">
              <button
                type="button"
                onClick={() => { setModal(null); setEditPickFrom(null) }}
                className="text-xs text-ink-3 hover:text-ink-0 px-3 py-2 transition-colors"
              >
                Cancelar
              </button>
            </div>
          </div>
        </Modal>
      )}

      {modal === 'sell-selector' && (
        <Modal title={sellPickFrom ? '¿De cuál querés vender?' : '¿Qué posición querés vender?'} onClose={() => { setModal(null); setSellPickFrom(null); setSellQuery('') }}>
          <div className="space-y-2 max-h-[60vh] overflow-y-auto -mx-2 px-2">
            <p className="text-xs text-ink-3 leading-relaxed mb-2">
              {sellPickFrom
                ? 'Tenés este activo comprado en pesos y en dólares. Elegí cuál vendés: se venden primero las compras más viejas de esa moneda.'
                : 'Seleccioná la posición y te abrimos el formulario de venta con FIFO automático.'}
            </p>
            <div className="relative mb-2">
              <Search size={13} strokeWidth={1.75} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" />
              <input
                autoFocus
                type="text"
                value={sellQuery}
                onChange={e => setSellQuery(e.target.value)}
                placeholder="Buscar activo…"
                className="w-full bg-bg-2 border border-line rounded-sm pl-8 pr-7 py-2 text-sm text-ink-0 placeholder:text-ink-3 focus:outline-none focus:border-ink-2"
              />
              {sellQuery && (
                <button type="button" onClick={() => setSellQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink-0"
                  aria-label="Limpiar búsqueda">
                  <X size={13} strokeWidth={1.75} />
                </button>
              )}
            </div>
            {(() => {
              // Una fila por (cuenta, activo, moneda), con todas sus compras
              // sumadas: la venta cierra primero las más viejas de esa moneda,
              // así que no hay "cuál compra" que elegir (ver opcionesDeVenta).
              const q = sellQuery.trim().toLowerCase()
              const opciones = opcionesDeVenta(sellPickFrom || positions, brokers)
                .filter(o => !q || `${o.asset} ${fciLabel(o.asset)} ${etiquetaDeVenta(o)}`.toLowerCase().includes(q))
                .sort((a, b) => a.cuenta.localeCompare(b.cuenta)
                  || fciLabel(a.asset).localeCompare(fciLabel(b.asset))
                  || a.moneda.localeCompare(b.moneda))
              return (
                <>
                  <ul className="space-y-1.5">
                    {opciones.map(o => (
                      <li key={o.key}>
                        <button
                          type="button"
                          onClick={() => { setModal(null); setSellPickFrom(null); setTimeout(() => abrirVenta(o, o.lots[0]), 0) }}
                          className="w-full p-3 border border-line hover:border-data-violet hover:bg-data-violet/[0.04] rounded text-left transition-all group flex items-center gap-3"
                        >
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                              <span className="text-sm font-semibold text-ink-0">{fciLabel(o.asset)}</span>
                              <span className="text-xs text-ink-3">{o.cuenta}</span>
                              {/* Siempre: una cuenta del exterior con el mismo activo en
                                  dos monedas mostraba dos renglones idénticos. */}
                              <EtiquetaMoneda moneda={o.moneda} className="text-[11.5px]" />
                            </div>
                            <div className="text-xs text-ink-3 leading-relaxed tabular">
                              {o.qty.toLocaleString('es-AR', { maximumFractionDigits: 6 })} unidades
                              {o.lots.length > 1 ? ` · ${o.lots.length} compras` : ''}
                              {' · '}invertido {o.moneda === 'ARS' ? `$ ${ars(o.invested)}` : `US$ ${usd(o.invested)}`}
                            </div>
                          </div>
                          <span className="text-xs font-medium text-data-violet group-hover:translate-x-0.5 transition-transform">
                            Vender →
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {q && opciones.length === 0 && (
                    <p className="text-xs text-ink-3 py-6 text-center">
                      Ningún activo coincide con «{sellQuery.trim()}».
                    </p>
                  )}
                </>
              )
            })()}
            <div className="flex justify-end pt-3 mt-2 border-t border-line/40">
              <button
                type="button"
                onClick={() => { setModal(null); setSellPickFrom(null); setSellQuery('') }}
                className="text-xs text-ink-3 hover:text-ink-0 px-3 py-2 transition-colors"
              >
                Cancelar
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal: cash menu (selector broker + direction) — pre-flow del
          cashflow tradicional. El user elige acá broker y dirección antes
          de pasar al modal de monto. */}
      {modal === 'cash-menu' && (
        <CashMenuModal
          form={cashMenuForm}
          setForm={setCashMenuForm}
          brokers={brokers}
          onClose={() => setModal(null)}
          onContinue={continueCashMenu}
        />
      )}

      {modal === 'convert-menu' && (
        <ConvertMenuModal
          cajas={cajasParaConvertir(positions, brokers)}
          brokers={brokers}
          onClose={() => setModal(null)}
          onPick={(p, direction) => openConvert(p, direction)}
        />
      )}

      {modal === 'convert' && (
        <ConvertModal
          form={convertForm}
          setForm={setConvertForm}
          tcValuacion={tcValuacion}
          onClose={() => setModal(null)}
          onConfirm={confirmConvert}
        />
      )}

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

    </div>
  )
}

export function ConvertModal({ form, setForm, tcValuacion, onClose, onConfirm }) {
  // Conversión interna ARS ↔ USD dentro de un mismo broker. La modal soporta
  // ambas direcciones; los campos cambian de etiqueta según `direction`.
  // Al confirmar, llama a POST /api/conversions que:
  //   1. Debita la moneda de origen
  //   2. Acredita la moneda de destino (auto-creando el sub-broker USD si es la primera conversión)
  //   3. Registra una operación tipo CONVERSION (auditoría)
  // El freno del doble click vive en el modal: escritorio y celular lo montan
  // los dos, y ninguno tiene que acordarse de pasarlo (ver hooks/useEnVuelo).
  const enVuelo = useEnVuelo()
  const isArsToUsd = form.direction === 'ars_to_usd'
  const leido = leerConversion(form)
  const arsNum = leido.ars_amount || 0
  const usdNum = leido.usd_amount || 0
  const tcNum = leido.tc || 0

  // Auto-cálculo: si el usuario tipea ARS o TC, recalculamos USD (y viceversa).
  // Mantiene los dos campos editables pero coherentes.
  // El campo guarda el TEXTO tal cual se tipea y el otro lado se deriva con
  // parseNum: con `+v` a secas, escribir "200.000,50" daba NaN y el campo espejo
  // dejaba de actualizarse sin ningún aviso.
  function setArs(v) {
    const ars = parseNum(v)
    const next = { ...form, ars_amount: v }
    if (ars > 0 && tcNum > 0) next.usd_amount = numToInput(+(ars / tcNum).toFixed(2))
    setForm(next)
  }
  function setUsd(v) {
    const usd = parseNum(v)
    const next = { ...form, usd_amount: v }
    if (usd > 0 && tcNum > 0) next.ars_amount = numToInput(+(usd * tcNum).toFixed(2))
    setForm(next)
  }
  function setTc(v) {
    const tc = parseNum(v)
    const next = { ...form, tc: v }
    // Si hay ARS, recalculamos USD; si solo hay USD, recalculamos ARS.
    if (arsNum > 0 && tc > 0) next.usd_amount = numToInput(+(arsNum / tc).toFixed(2))
    else if (usdNum > 0 && tc > 0) next.ars_amount = numToInput(+(usdNum * tc).toFixed(2))
    setForm(next)
  }

  const inputCls = 'w-full bg-bg-2 border border-line-2 rounded-md px-3 py-2 text-sm text-ink-0 focus:outline-none focus:ring-2 focus:ring-rendi-accent/40 focus:border-rendi-accent/60'

  const title = isArsToUsd
    ? `Comprar USD desde ${form.from_broker}`
    : `Vender USD a ARS en ${form.from_broker}`

  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-xs text-ink-3 leading-relaxed">
          {isArsToUsd
            ? 'Se debitan los pesos del broker y se acreditan los dólares en un sub-broker USD asociado. Si es la primera vez, el sub-broker se crea automáticamente.'
            : 'Se debitan los dólares del sub-broker USD y se acreditan los pesos en el broker padre.'}
        </p>

        <div className="bg-bg-2/40 rounded-lg px-3 py-2 text-xs text-ink-3">
          Disponible: <span className="font-semibold text-ink-1 tabular">
            {form.available?.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {isArsToUsd ? 'ARS' : 'USD'}
          </span>
        </div>

        {/* Tipo de operación */}
        <div>
          <label className="block text-xs text-ink-3 mb-1.5">Tipo</label>
          <div className="flex gap-1 bg-bg-2/60 rounded-md p-1">
            {['MEP', 'CCL', 'USDT', 'Otro'].map(k => (
              <button
                key={k}
                type="button"
                onClick={() => setForm(f => ({ ...f, kind: k }))}
                className={`flex-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  form.kind === k
                    ? 'bg-bg-2 text-ink-0 shadow-sm'
                    : 'text-ink-3 hover:text-ink-0'
                }`}
              >
                {k}
              </button>
            ))}
          </div>
        </div>

        {/* Montos */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-ink-3 mb-1">
              {isArsToUsd ? 'Monto ARS a convertir' : 'ARS a recibir'}
            </label>
            <input
              type="text"
                          inputMode="decimal"
              autoFocus={isArsToUsd}
              value={form.ars_amount}
              onChange={e => setArs(e.target.value)}
              className={inputCls}
              placeholder="0"
            />
          </div>
          <div>
            <label className="block text-xs text-ink-3 mb-1">
              {isArsToUsd ? 'USD a recibir' : 'Monto USD a convertir'}
            </label>
            <input
              type="text"
                          inputMode="decimal"
              autoFocus={!isArsToUsd}
              value={form.usd_amount}
              onChange={e => setUsd(e.target.value)}
              className={inputCls}
              placeholder="0"
            />
          </div>
        </div>

        {/* Tipo de cambio */}
        <div>
          <label className="block text-xs text-ink-3 mb-1">Tipo de cambio (ARS por USD)</label>
          <input
            type="text"
                          inputMode="decimal"
            value={form.tc}
            onChange={e => setTc(e.target.value)}
            className={inputCls}
            placeholder={String(tcValuacion || 1500)}
          />
          {tcNum > 0 && tcValuacion > 0 && (
            <p className="text-[10px] text-ink-3 mt-1">
              Blue actual: {tcValuacion} · {Math.abs((tcNum - tcValuacion) / tcValuacion * 100).toFixed(1).replace('.', ',')}% {tcNum > tcValuacion ? 'por encima' : 'por debajo'}
            </p>
          )}
        </div>

        {/* Fecha */}
        <div>
          <label className="block text-xs text-ink-3 mb-1">Fecha</label>
          <DateInput
            value={form.date}
            onChange={v => setForm(f => ({ ...f, date: v }))}
          />
        </div>

        {/* Resumen */}
        {arsNum > 0 && usdNum > 0 && tcNum > 0 && (
          <div className="bg-rendi-accent/[0.06] border border-rendi-accent/25 rounded-md px-3 py-2 text-xs leading-relaxed">
            {isArsToUsd ? (
              <>
                Vas a convertir <span className="font-semibold tabular">ARS {arsNum.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</span>{' '}
                en <span className="font-semibold tabular">USD {usdNum.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</span>{' '}
                a un TC de <span className="font-semibold tabular">{tcNum}</span>.
              </>
            ) : (
              <>
                Vas a convertir <span className="font-semibold tabular">USD {usdNum.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</span>{' '}
                en <span className="font-semibold tabular">ARS {arsNum.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</span>{' '}
                a un TC de <span className="font-semibold tabular">{tcNum}</span>.
              </>
            )}
          </div>
        )}

        {/* P&L cambiario — solo en venta de USD, cuando hay tc_compra promedio */}
        {!isArsToUsd && form.tc_compra_avg && form.tc_compra_avg > 0 && usdNum > 0 && tcNum > 0 && (() => {
          const costBasisArs = usdNum * form.tc_compra_avg
          const arsReceived = arsNum > 0 ? arsNum : usdNum * tcNum
          const pnlArs = arsReceived - costBasisArs
          const pnlUsd = pnlArs / tcNum
          const isProfit = pnlArs >= 0
          return (
            <div className={`rounded-md px-3 py-2 text-xs leading-relaxed border ${
              isProfit
                ? 'bg-emerald-500/[0.07] border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-red-500/[0.07] border-red-500/30 text-red-700 dark:text-red-300'
            }`}>
              <p className="font-semibold mb-1">
                {isProfit ? 'Ganancia cambiaria realizada' : 'Pérdida cambiaria realizada'}
              </p>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
                <span>Costo en pesos (TC compra prom.):</span>
                <span className="text-right tabular font-medium">ARS {costBasisArs.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</span>
                <span>Pesos a recibir:</span>
                <span className="text-right tabular font-medium">ARS {arsReceived.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</span>
                <span className="font-semibold">P&L:</span>
                <span className="text-right tabular font-bold">
                  {isProfit ? '+' : '-'}ARS {Math.abs(pnlArs).toLocaleString('es-AR', { maximumFractionDigits: 2 })}
                  {' '}({isProfit ? '+' : '-'}USD {Math.abs(pnlUsd).toLocaleString('es-AR', { maximumFractionDigits: 2 })})
                </span>
              </div>
              <p className="text-[10px] mt-1.5 opacity-80">
                TC compra promedio: {form.tc_compra_avg.toFixed(2).replace('.', ',')} · TC venta: {tcNum.toFixed(2).replace('.', ',')}
              </p>
            </div>
          )
        })()}

        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className="px-4 py-2 text-sm text-ink-3 hover:text-ink-0">
            Cancelar
          </button>
          <button
            onClick={() => enVuelo.correr(onConfirm)}
            disabled={!arsNum || !usdNum || !tcNum || enVuelo.activo()}
            className="px-4 py-2 text-sm rounded-md font-semibold text-white bg-rendi-accent hover:bg-rendi-accent/90 disabled:opacity-40 disabled:cursor-not-allowed transition"
          >
            {enVuelo.activo() ? 'Guardando…' : 'Confirmar conversión'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

// Build the row-action menu items for a position. Centralized so the ARS and
// USD tables stay consistent and we can add/reorder actions in one place.
// Ordena la lista de brokers para que el render visual los muestre agrupados:
// cada padre va seguido inmediatamente por sus hijos. Los brokers sin relación
// padre-hijo se intercalan en el orden en que llegan del backend.
//
// Devuelve: [{ broker, indent, parentName }] donde:
//   - indent: true si es hijo (sub-broker)
//   - parentName: nombre del padre (solo en hijos)
// Pill de filtro/orden (label + select). Mismo patrón visual que Operaciones;
// definido local acá para no acoplar las dos páginas vía un export compartido.
function FilterPill({ label, value, onChange, options }) {
  return (
    <label className="inline-flex items-center gap-1.5 text-xs">
      <span className="text-[12.5px] text-ink-2 font-medium">{label}</span>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="bg-bg-2 border border-line rounded-sm px-2 py-1 text-xs text-ink-1 font-mono focus:outline-none focus:border-ink-2"
      >
        {options.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  )
}

// Deriva del agrupado por cuenta en vez de reconstruir el árbol padre→hijo acá:
// dos constructores de la misma relación son dos cosas que pueden divergir, y
// este repo ya tiene bastante de eso. La forma de salida no cambia.
function sortBrokersForDisplay(brokers) {
  return flattenAccounts(groupBrokersIntoAccounts(brokers))
}

// Lo que cambia al pasar de CEDEAR a acción (o al revés), debajo del buscador de
// las dos ediciones. Ver utils/cambioDeTipo.
function AvisoDeTipo({ aviso }) {
  if (!aviso) return null
  const cls = aviso.tono === 'aviso'
    ? 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/25'
    : 'text-ink-2 bg-bg-2/50 border-line'
  return <p className={`text-xs leading-relaxed border rounded px-3 py-2 ${cls}`}>{aviso.texto}</p>
}

// Editar la posición ENTERA (todos sus lotes). La fila agregada es una VISTA, no un
// registro: cada campo baja a los lotes con una regla distinta, y la pantalla tiene
// que decir cuál, porque no son intercambiables (ver el docstring del endpoint).
export function EditGroupModal({ group, ctx, brokers, onClose, onSave }) {
  const lots = group?._lots || []
  const totalQty = lots.reduce((s, l) => s + (l.quantity || 0), 0)
  const totalInv = lots.reduce((s, l) => s + (l.invested || 0), 0)
  const avgNow = totalQty > 0 ? totalInv / totalQty : 0
  const isARS = (group?.currency || '').toUpperCase() === 'ARS'

  const [asset, setAsset] = useState(group?.asset || '')
  // Lo elegido en el buscador (CEDEAR o acción: mismo código). Sólo cuenta si
  // cambia el tipo que tienen hoy los lotes.
  const [eleccion, setEleccion] = useState(null)
  const [avg, setAvg] = useState('')
  const [tcMode, setTcMode] = useState('')          // '' | 'historical' | 'fixed'
  const [tcValue, setTcValue] = useState('')
  const enVuelo = useEnVuelo()
  const saving = enVuelo.activo()

  const avgNum = parseNumOrNull(avg)
  const k = (avgNum && avgNow > 0) ? avgNum / avgNow : null
  const renamed = asset && asset !== group?.asset
  const tipoNuevo = tipoDeLaEleccion(eleccion)
  // Contra TODOS los lotes, no sólo el primero (que es el que rotula la fila): si
  // alguno quedó con otro tipo, elegir el mismo que el primero también lo iguala.
  const retipado = !!tipoNuevo
    && lots.some(l => String(l.asset_type || '').toUpperCase() !== tipoNuevo)
  const avisoTipo = avisoDeCambioDeTipo({
    antes: group?.asset_type, eleccion, broker: group?.broker, brokers })
  const nothing = !renamed && !retipado && avgNum == null && !tcMode
  const badAvg = avg !== '' && !(avgNum > 0)
  const badTc = tcMode === 'fixed' && !(parseNum(tcValue) > 0)

  const fmtN = n => n == null ? '—' : Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 })

  return (
    <Modal title={`Editar ${group?.asset || 'posición'} · ${lots.length} lotes`} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-xs text-ink-3 leading-relaxed">
          Los cambios se aplican a los <b className="text-ink-2">{lots.length} lotes</b> juntos.
          Las cantidades y las fechas de compra no se tocan — eso sigue siendo lote por lote
          (repartir cantidad cambiaría el orden en que se venden).
        </p>

        <div>
          <label className="block text-xs text-ink-3 mb-1">Activo</label>
          <TickerSearch
            value={asset}
            onChange={(v, el) => { setAsset(v); setEleccion(tipoDeLaEleccion(el) ? el : null) }}
            currency={group?.currency}
          />
          {renamed && (
            <p className="text-[11px] text-ink-3 mt-1">
              Se renombra en los {lots.length} lotes, en sus operaciones y en el import que
              los creó (si no, la próxima importación lo volvería a dejar como estaba).
            </p>
          )}
          {avisoTipo && <div className="mt-2"><AvisoDeTipo aviso={avisoTipo} /></div>}
        </div>

        <div>
          <label className="block text-xs text-ink-3 mb-1">
            Precio promedio {isARS ? '(ARS)' : '(USD)'} — hoy {fmtN(avgNow)}
          </label>
          <input
            value={avg} onChange={e => setAvg(e.target.value)} inputMode="decimal"
            placeholder={`Dejalo vacío para no tocarlo (${fmtN(avgNow)})`}
            className="w-full bg-bg-2 border border-line rounded-md px-3 py-2 text-sm text-ink-0 focus:outline-none focus:ring-2 focus:ring-rendi-accent/40"
          />
          {k && (
            <p className="text-[11px] text-ink-3 mt-1">
              Se reparte proporcional: cada lote se multiplica por {k.toFixed(4).replace('.', ',')}. El lote más
              barato sigue siendo el más barato.
            </p>
          )}
        </div>

        {/* Preview: sin esto el usuario acepta a ciegas un cambio sobre N lotes. */}
        {k && (
          <div className="rounded-md border border-line overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-ink-3">
                <tr className="border-b border-line/60">
                  <th className="text-left px-2 py-1.5 font-normal">Lote</th>
                  <th className="text-right px-2 py-1.5 font-normal">Cant.</th>
                  <th className="text-right px-2 py-1.5 font-normal">Antes</th>
                  <th className="text-right px-2 py-1.5 font-normal">Después</th>
                </tr>
              </thead>
              <tbody className="text-ink-2 tabular">
                {lots.slice(0, 4).map(l => {
                  const before = l.buy_price || (l.quantity ? (l.invested || 0) / l.quantity : 0)
                  return (
                    <tr key={l.id} className="border-b border-line/40 last:border-0">
                      <td className="px-2 py-1.5 text-ink-3">{l.entry_date || '—'}</td>
                      <td className="px-2 py-1.5 text-right">{fmtN(l.quantity)}</td>
                      <td className="px-2 py-1.5 text-right">{fmtN(before)}</td>
                      <td className="px-2 py-1.5 text-right text-ink-0">{fmtN(before * k)}</td>
                    </tr>
                  )
                })}
                {lots.length > 4 && (
                  <tr><td colSpan={4} className="px-2 py-1.5 text-ink-3">
                    …y {lots.length - 4} lotes más, con el mismo factor.
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {isARS && (
          <div>
            <label className="block text-xs text-ink-3 mb-1">Tipo de cambio de la compra</label>
            <div className="space-y-1.5">
              {[
                ['', 'No tocarlo'],
                ['historical', 'Usar el dólar de la fecha de cada lote'],
                ['fixed', 'Poner uno solo para todos'],
              ].map(([v, label]) => (
                <label key={v} className="flex items-center gap-2 text-sm text-ink-1 cursor-pointer">
                  <input type="radio" name="tcmode" checked={tcMode === v}
                         onChange={() => setTcMode(v)} />
                  {label}
                </label>
              ))}
            </div>
            {tcMode === 'fixed' && (
              <input
                value={tcValue} onChange={e => setTcValue(e.target.value)} inputMode="decimal"
                placeholder="Ej.: 1400"
                className="mt-2 w-full bg-bg-2 border border-line rounded-md px-3 py-2 text-sm text-ink-0 focus:outline-none focus:ring-2 focus:ring-rendi-accent/40"
              />
            )}
            {tcMode === 'historical' && (
              <p className="text-[11px] text-ink-3 mt-1">
                Rendi ya sabe el dólar de cada día: a cada lote le pone el de SU fecha. Es lo
                más fiel — no inventa nada.
              </p>
            )}
          </div>
        )}

        {/* Las ventas ya registradas conservan el resultado que se calculó con el costo
            anterior: cambiar el costo ahora no las reescribe. Decirlo antes, no después. */}
        {avgNum != null && ctx?.sales > 0 && (
          <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/25 rounded-md px-3 py-2">
            Ojo: este activo ya tiene {ctx.sales} {ctx.sales === 1 ? 'venta registrada' : 'ventas registradas'}.
            Su resultado quedó calculado con el costo anterior y no se recalcula.
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose}
                  className="px-4 py-2 text-sm text-ink-2 hover:text-ink-0">Cancelar</button>
          <button
            type="button"
            disabled={nothing || badAvg || badTc || saving}
            onClick={() => enVuelo.correr(() => onSave({
              new_asset: renamed ? asset : undefined,
              new_asset_type: retipado ? tipoNuevo : undefined,
              avg_price: avgNum ?? undefined,
              tc_mode: tcMode || undefined,
              tc_value: tcMode === 'fixed' ? parseNum(tcValue) : undefined,
            }))}
            className="px-4 py-2 text-sm rounded-md font-semibold text-white bg-rendi-accent hover:bg-rendi-accent/90 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? 'Guardando…' : `Aplicar a ${lots.length} lotes`}
          </button>
        </div>
      </div>
    </Modal>
  )
}

// Adaptador: los ítems del menú los decide `buildPositionActions` (uno solo
// para las dos anchuras, ver utils/positionActions.js). Acá sólo se traduce el
// descriptor neutro al shape que espera ActionMenu — el ícono como JSX y el
// `tone` como color.
const TONO_ICONO = {
  pos:    'text-rendi-pos',
  neg:    'text-rendi-neg',
  warn:   'text-data-amber',
  accent: 'text-data-violet',
}

function buildPositionMenu(p, { openEdit, openEditGroup, openAdd, openBuy, openSell, openMove, openAlert, del, openCashFlow, openConvert, openBondCashflow, broker, isAgg, lotCount, expanded, onToggleLots }) {
  const acciones = buildPositionActions(p, {
    onBuy:   pos => (pos?.is_cash ? openAdd(pos?.broker) : openBuy(pos)),
    onSell:  openSell,
    onMove:  openMove,
    onAlert: openAlert,
    onEdit:  openEdit,
    onEditGroup: openEditGroup,
    // `del` toma el id, no la fila.
    onDelete: pos => del(pos.id),
    onCashFlow: openCashFlow,
    onConvert:  openConvert,
    onBondCashflow: openBondCashflow,
    onToggleLots,
  }, {
    broker,
    isAgg,
    isBond: !p.is_cash && isBondPosition(p),
    lotCount,
    expanded,
  })

  return acciones.map(a => {
    if (a.divider) return a
    const Icon = a.icon
    return {
      label: a.label,
      onClick: a.onClick,
      danger: a.danger,
      icon: Icon ? <Icon size={13} className={a.danger ? undefined : TONO_ICONO[a.tone]} /> : null,
    }
  })
}

export function SellModal({ form, setForm, positions, brokers, tcValuacion, fxHist, onClose, onConfirm }) {
  // Freno del doble click: una venta repetida es, para el servidor, una
  // segunda venta legítima si quedan nominales. Vive en el modal para que
  // escritorio y celular lo tengan sin pasarlo (ver hooks/useEnVuelo).
  const enVuelo = useEnVuelo()
  // Con qué regla anota el servidor el resultado en dólares de ESTA cuenta (v2: cada
  // punta a su dólar; v1: la de siempre). Mientras no responde —o si falla— el
  // «Profit estimado» NO se muestra: asumir una regla mostraba un número que después
  // no era el que quedaba anotado.
  const [reglaDeVenta, setReglaDeVenta] = useState(null)
  useEffect(() => {
    let vivo = true
    api.get('/positions/regla-de-venta')
      .then(r => { if (vivo) setReglaDeVenta(r?.cada_punta_a_su_dolar === true ? true : (r?.cada_punta_a_su_dolar === false ? false : null)) })
      .catch(() => {})
    return () => { vivo = false }
  }, [])
  // Los lotes que va a cerrar la venta, con la MISMA regla que el servidor: toda
  // la cuenta (Cocos y Cocos · USD), sólo los de la moneda de la venta, del más
  // viejo al más nuevo (ver utils/opcionesDeVenta). Antes era sólo el broker
  // elegido y sin mirar la moneda: el disponible y la vista previa mezclaban la
  // compra en pesos con la de dólares, y el servidor hacía otra cosa.
  const lots = lotesDeLaVenta(positions, brokers, {
    broker: form.broker, asset: form.asset, currency: form.currency })

  const totalQty = lots.reduce((s, p) => s + (p.quantity || 0), 0)
  const totalInvested = lots.reduce((s, p) => s + (p.invested || 0), 0)
  const avgBuy = totalInvested && totalQty ? totalInvested / totalQty : null
  const isARS = form.currency === 'ARS'

  // Misma lectura que arma lo que se manda (cuerpoDeVenta): lo que se ve acá
  // es lo que llega al servidor.
  const leido = leerVenta(form)
  const qtyNum = leido.quantity || 0
  const priceNum = leido.exit_price || 0
  const comisionNum = leido.commissions || 0
  // TC de la venta = el que existía en la FECHA de la venta, no el de hoy.
  // Mismo criterio que el aporte con fecha (MEP del día, blue de fallback; y
  // para hoy/futuro el blue actual porque el MEP de hoy puede no estar aún).
  // La sugerencia sigue a la fecha elegida hasta que el user edita el TC a
  // mano — ahí dejamos de pisarlo.
  const tcTouchedRef = useRef(false)
  function tcForDate(v) {
    const hoy = hoyISO()
    if (!v || v >= hoy) return tcValuacion
    return (fxHist?.getMepOrFallback?.(v)) || tcValuacion
  }
  function handleSellDateChange(v) {
    setForm(f => {
      const next = { ...f, date: v }
      if (isARS && !tcTouchedRef.current && v) {
        const r = tcForDate(v)
        if (r > 0) next.tc_venta = numACampo(+r.toFixed(2))
      }
      return next
    })
  }

  // Preview FIFO — las mismas cuentas que el servidor (utils/opcionesDeVenta,
  // vistaPreviaDeLaVenta): comisión de venta, costo del lote, dólar de compra y de venta.
  // El dólar de la venta: el que escribió el usuario o, con el campo vacío, el de la FECHA
  // de la venta (el que usa el servidor), no el de hoy.
  const tcVenta = leido.tc_venta || (form.date ? tcForDate(form.date) : tcValuacion) || 1
  const preview = vistaPreviaDeLaVenta({
    lots, quantity: qtyNum, price: priceNum, commission: comisionNum, enPesos: isARS, tcVenta,
    tcCompraDe: f => fxHist?.getMepOrFallback?.(f), cadaPuntaASuDolar: reglaDeVenta === true,
  })
  const fifoPreview = preview.filas
  const totalPnl = preview.total
  const exceeds = qtyNum > totalQty + 1e-9

  const inputCls = 'w-full bg-bg-2 border border-line-2 rounded-md px-3 py-2 text-sm text-ink-0 focus:outline-none focus:ring-2 focus:ring-rendi-accent/40 focus:border-rendi-accent/60'

  return (
    <Modal title={`Vender ${form.asset} en ${admiteDosMonedas(form.broker, brokers)
      ? `${cuentaDe(form.broker, brokers)} · en ${form.currency === 'ARS' ? 'pesos' : 'dólares'}`
      : form.broker}`} onClose={onClose}>
      <div className="space-y-3">
        {/* Resumen del activo */}
        <div className="bg-bg-2/50 rounded-lg p-3 grid grid-cols-3 gap-3 text-xs">
          <div>
            <div className="text-ink-3">Total disponible</div>
            <div className="font-mono font-semibold text-ink-0 dark:text-white">{totalQty.toLocaleString('es-AR', { maximumFractionDigits: 8 })}</div>
          </div>
          <div>
            <div className="text-ink-3">Lotes ({lots.length})</div>
            <div className="font-mono font-semibold text-ink-0 dark:text-white">FIFO</div>
          </div>
          <div>
            <div className="text-ink-3">Precio compra prom.</div>
            <div className="font-mono font-semibold text-ink-0 dark:text-white">
              {avgBuy != null ? (isARS ? `$${ars(avgBuy)}` : `$${usd(avgBuy)}`) : '—'}
            </div>
          </div>
        </div>

        {/* Lotes FIFO */}
        <div className="border border-line rounded-lg overflow-hidden">
          <div className="bg-bg-2 px-3 py-1.5 text-[12px] font-semibold text-ink-3">
            Lotes · orden de cierre FIFO
          </div>
          <div className="max-h-32 overflow-y-auto divide-y divide-line">
            {lots.map((p, i) => {
              const preview = fifoPreview.find(f => f.lot_id === p.id)
              return (
                <div key={p.id} className="px-3 py-1.5 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-ink-3 font-mono">#{i + 1}</span>
                    <span className="text-ink-1">{p.entry_date || 'sin fecha'}</span>
                    <span className="text-ink-3">·</span>
                    <span className="font-mono text-ink-0 dark:text-white">{p.quantity}</span>
                  </div>
                  {preview && (
                    <div className="flex items-center gap-2">
                      <span className="text-rendi-accent font-mono text-[11px]">
                        −{preview.take}{preview.partial ? ' (parcial)' : ''}
                      </span>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {/* Slider de cantidad */}
        <QtySlider
          totalQty={totalQty}
          quantity={form.quantity}
          onChange={q => setForm(f => ({ ...f, quantity: q }))}
          asset={form.asset}
          priceUsd={isARS ? (priceNum && tcVenta ? priceNum / tcVenta : 0) : priceNum}
          pnlUsd={qtyNum > 0 && priceNum > 0 && reglaDeVenta !== null ? totalPnl : null}
        />

        {/* Precio de venta */}
        <div>
          <label className="block text-xs text-ink-3 mb-1">
            Precio de venta {isARS ? '(ARS)' : '(USD)'}
          </label>
          <input
            type="text"
                          inputMode="decimal"
            value={form.exit_price}
            onChange={e => setForm(f => ({ ...f, exit_price: e.target.value }))}
            className={inputCls}
          />
          <p className="text-[10px] text-ink-3 mt-1">
            Se autocompleta con el precio actual de mercado. Ajustá si la venta se realizó a otro precio.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-ink-3 mb-1">Fecha de venta</label>
            <DateInput value={form.date} onChange={handleSellDateChange} />
          </div>
          <div>
            <label className="block text-xs text-ink-3 mb-1">
              Comisiones {isARS ? '(ARS)' : '(USD)'}
            </label>
            <input
              type="text"
                          inputMode="decimal"
              value={form.commissions}
              onChange={e => setForm(f => ({ ...f, commissions: e.target.value }))}
              className={inputCls}
              placeholder="0"
            />
          </div>
        </div>

        {isARS && (
          <div>
            <label className="block text-xs text-ink-3 mb-1">TC Venta</label>
            <input
              type="text"
                          inputMode="decimal"
              value={form.tc_venta}
              onChange={e => { tcTouchedRef.current = true; setForm(f => ({ ...f, tc_venta: e.target.value })) }}
              className={inputCls}
            />
            <p className="text-[10px] text-ink-3 mt-1">
              Se autocompleta con el dólar de la fecha de venta. Ajustá si tu operación usó otro TC.
            </p>
          </div>
        )}

        {/* Net cash recibido = (qty × precio) − comisiones */}
        {qtyNum > 0 && priceNum > 0 && (
          <div className="bg-bg-2/50 rounded-md px-3 py-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-ink-3">Bruto</span>
              <span className="font-mono text-ink-1">
                {(qtyNum * priceNum).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {isARS ? 'ARS' : 'USD'}
              </span>
            </div>
            {comisionNum > 0 && (
              <div className="flex items-center justify-between mt-1">
                <span className="text-ink-3">Comisiones</span>
                <span className="font-mono text-red-500 dark:text-red-400">
                  −{comisionNum.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {isARS ? 'ARS' : 'USD'}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-line/50 mt-1.5 pt-1.5">
              <span className="text-ink-2 font-medium">Neto recibido</span>
              <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                {(qtyNum * priceNum - comisionNum).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {isARS ? 'ARS' : 'USD'}
              </span>
            </div>
          </div>
        )}

        {exceeds && (
          <div className="bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 rounded-lg p-2 text-xs">
            La cantidad ingresada supera el total disponible ({totalQty}).
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className="px-4 py-2 text-sm text-ink-3 hover:text-ink-0">
            Cancelar
          </button>
          <button
            onClick={() => enVuelo.correr(onConfirm)}
            disabled={exceeds || !qtyNum || !priceNum || enVuelo.activo()}
            className="px-4 py-2 text-sm bg-rendi-accent text-white rounded-md font-semibold hover:bg-rendi-accent/90 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {enVuelo.activo() ? 'Guardando…' : 'Confirmar venta'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function Field({ label, value, onChange, hint, type = 'text', autoFocus = false, inputRef, placeholder = '0', step, autoCalculated = false }) {
  // autoCalculated: el campo está siendo derivado de los otros 2 inputs
  // (fórmula precio × cantidad = invertido). Si el user lo edita, el badge
  // desaparece automáticamente porque pasa a ser un input "manual" — el
  // estado se actualiza en el componente padre.
  return (
    <div>
      <label className="flex items-center gap-1.5 text-xs text-ink-3 mb-1">
        <span>{label}</span>
        {autoCalculated && (
          <span
            className="inline-flex items-center gap-1 text-[12.5px] text-data-violet bg-data-violet/10 border border-data-violet/30 px-1.5 py-0.5 rounded font-medium"
            title="Se calcula solo a partir de los otros dos campos. Editalo si querés sobrescribirlo."
          >
            <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
              <polyline points="21 3 21 8 16 8" />
            </svg>
            auto
          </span>
        )}
      </label>
      {/* type="number" se renderiza como TEXTO con teclado numérico. Con el type
          nativo el navegador valida contra SU idioma: en uno configurado en
          inglés, tipear "1037,74" deja el campo inválido y `e.target.value` llega
          VACÍO — el usuario ve en pantalla lo que escribió y se guarda un nulo,
          sin un solo error a la vista. */}
      <input
        ref={inputRef}
        type={type === 'number' ? 'text' : type}
        inputMode={type === 'number' ? 'decimal' : undefined}
        step={type === 'number' ? undefined : step}
        autoFocus={autoFocus}
        value={value}
        onChange={e => onChange(e.target.value)}
        className={`w-full bg-bg-2 rounded-md px-3 py-2 text-sm text-ink-0 focus:outline-none focus:ring-2 focus:ring-rendi-accent/40 focus:border-rendi-accent/60 transition ${
          autoCalculated
            ? 'border border-data-violet/40 bg-data-violet/[0.03]'
            : 'border border-line-2'
        }`}
        placeholder={placeholder}
      />
      {hint && <p className="text-xs text-ink-3 mt-1">{hint}</p>}
    </div>
  )
}

// ─── PositionFormModal ───────────────────────────────────────────────────────
// UX simplificada para agregar/editar posiciones.
// Features:
//  • Auto-fill precio actual al elegir ticker (editable).
//  • Autocálculo trilateral: la fórmula `invested = price × qty` permite
//    derivar cualquiera de los 3 si tenés los otros 2. Trackeamos `editOrder`
//    (orden de los últimos edits) — el campo MENOS recientemente editado es
//    el "derivado" y se autocompleta. Ej: tipeás cantidad e invertido → el
//    precio sale solo. Tipeás precio e invertido → cantidad sale sola.
//  • Sin "Precio override" — quien quiera editar el precio actual lo hace
//    directo en el campo principal.
//  • Comisiones: campo opcional. Real cost = invertido + comisiones.
export function PositionFormModal({ mode, form, setForm, brokers, selectedBrokerCurrency, tcValuacion, onClose, onSave, onChangeAsset, onMove }) {
  // Freno del doble click. En el alta es lo único que lo frena: dos POST de la
  // misma compra son, para el servidor, dos compras (ver hooks/useEnVuelo).
  const enVuelo = useEnVuelo()
  // La moneda de ESTA compra: la del lote si la eligió el usuario (el CEDEAR en
  // pesos o en dólares del buscador, o la del lote que se edita), si no la del
  // broker. Antes salía sólo del broker: una compra en dólares en Cocos se
  // pedía en pesos, y editar un lote en dólares de una cuenta en pesos
  // mostraba sus montos con la etiqueta ARS.
  const lotCcy = form.currency
    ? (String(form.currency).toUpperCase() === 'ARS' ? 'ARS' : 'USD')
    : (selectedBrokerCurrency === 'ARS' ? 'ARS' : 'USD')
  const isARS = lotCcy === 'ARS'
  const dosMonedas = admiteDosMonedas(form.broker, brokers)
  // UX mejorada (user feedback): el form pedía 3 valores (precio + cantidad +
  // invertido) pero matemáticamente solo necesita 2. Trackeamos el orden de
  // los últimos edits del user para que el campo MENOS recientemente editado
  // sea el "derivado" — se autocompleta con la fórmula `invested = price × qty`.
  //
  // Default order: ['buy_price', 'quantity', 'invested']
  //   → derivado = invested (típico cuando el ticker autocompleta el precio
  //     y el user solo tipea cantidad).
  //
  // Cuando el user edita 'invested' → derivado pasa a ser 'quantity'.
  // Cuando edita 'quantity' o 'invested' sin haber editado precio → derivado
  // pasa a ser 'buy_price' (caso: tipo desde extracto sin saber el precio
  // exacto, pero conoce monto total e units).
  const [editOrder, setEditOrder] = useState(['buy_price', 'quantity', 'invested'])
  const [pricesFetched, setPricesFetched] = useState(false)
  // El tipo con que se abrió el formulario y lo último elegido en el buscador:
  // con los dos se avisa si la edición pasa de CEDEAR a acción (o al revés).
  const [tipoAlAbrir] = useState(form.asset_type || '')
  const [eleccion, setEleccion] = useState(null)
  const avisoTipo = mode === 'edit' && eleccion
    ? avisoDeCambioDeTipo({ antes: tipoAlAbrir, eleccion, broker: form.broker, brokers })
    : null
  const inputClass = 'w-full bg-bg-2 border border-line-2 rounded-md px-3 py-2 text-sm text-ink-0 focus:outline-none focus:ring-2 focus:ring-rendi-accent/40 focus:border-rendi-accent/60 transition'

  // Si el asset viene preseteado desde el AddPositionFlow (no por TickerSearch
  // interno), hacemos el auto-fetch de precio igual. Solo al montar / cuando
  // cambia el asset por la prop externa.
  useEffect(() => {
    if (mode === 'add' && form.asset && !pricesFetched && !form.buy_price) {
      fetchAndFillPrice(form.asset)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, form.asset])

  // Redondeo razonable según rango (cripto = más decimales, acciones = menos)
  // Devuelven TEXTO con coma, no un número: es lo que va a parar al input y tiene
  // que leerse igual que lo que el usuario tipea. Devolver el número hacía que el
  // campo autocalculado mostrara "1037.74" con punto al lado de los que él
  // escribió con coma.
  const roundQty = (n) => {
    if (!n || !isFinite(n)) return ''
    if (n < 1) return numToInput(+n.toFixed(8))
    if (n < 100) return numToInput(+n.toFixed(6))
    return numToInput(+n.toFixed(4))
  }
  const roundMoney = (n) => {
    if (!n || !isFinite(n)) return ''
    // Menos de 1: 4 decimales (hay CEDEARs en dólares a US$ 0,29; con 2 la
    // precarga ya salía 1 % corrida).
    return numToInput(+n.toFixed(n < 1 ? 4 : 2))
  }

  // Auto-fill del precio cuando elegís ticker (solo en modo "add", para no
  // pisar lo que ya estaba al editar). `ccy`: la moneda de la compra — se pasa
  // explícita al cambiarla con el selector (el estado todavía no se actualizó).
  async function fetchAndFillPrice(ticker, ccy = lotCcy) {
    if (!ticker || mode === 'edit') return
    const enPesos = ccy === 'ARS'
    const symbol = priceSymbol(ticker, enPesos)
    try {
      // CEDEAR en dólares: su precio en la Bolsa (AAPLD), no el de la acción en
      // Nueva York — que es lo que daba `priceSymbol` sin el sufijo .BA (US$ 230
      // por un CEDEAR que vale US$ 18). Vale para la pata en dólares de una
      // cuenta argentina y para cualquier broker en dólares con un CEDEAR; NO
      // para cripto ni fondos, que tienen su precio propio.
      const cedearUsd = !enPesos && !getBondMeta(ticker) && !isCrypto(ticker) && !isFciSym(ticker)
        && (form.asset_type === 'CEDEAR' || isArUsdBroker(form.broker))
      let price
      if (cedearUsd) {
        // Sin precio D, nada: el de /prices para un CEDEAR sería el de pesos o el
        // de Nueva York, los dos en otra escala. Mejor el campo vacío.
        price = await precioCedearEnDolares(ticker)
      } else {
        const data = await api.get(`/prices?symbols=${symbol}`)
        price = data?.[symbol]
      }
      if (price && price > 0) {
        setForm(f => {
          // Si ya hay precio puesto a mano, no pisar
          if (f.buy_price && f.buy_price !== '') return f
          const next = { ...f, buy_price: roundMoney(price) }
          // Recalcular el campo derivado (el menos recientemente editado).
          // Si el user ya tipeó cantidad o invertido, el otro se autocompleta.
          const expectedDerived = editOrder[editOrder.length - 1]
          if (expectedDerived !== 'buy_price') {
            const update = recalcDerived(next, expectedDerived)
            return { ...next, ...update }
          }
          return next
        })
      }
    } catch {}
    setPricesFetched(true)
  }

  // `eleccion`: de qué lista del buscador salió (ver TickerSearch). Es lo que
  // separa el CEDEAR de IREN de la acción IREN — mismo código —, así que el tipo
  // y la moneda se toman de acá. Tipeado a mano no la trae: el tipo queda como
  // estaba.
  function onAssetChange(v, eleccion) {
    const upper = (v || '').toUpperCase()
    const tipo = tipoDeLaEleccion(eleccion)
    setForm(f => tipo
      ? { ...f, asset: upper, asset_type: tipo,
          currency: monedaAlCambiarDeTipo({ moneda: f.currency, eleccion, broker: f.broker, brokers }) }
      : { ...f, asset: upper })
    setEleccion(tipo ? eleccion : null)
    setPricesFetched(false)
    if (upper.length >= 2) {
      // Pequeño debounce implícito: solo si el ticker tiene al menos 2 chars
      setTimeout(() => fetchAndFillPrice(upper), 150)
    }
  }

  // El campo derivado es el último en editOrder (el menos recientemente editado).
  const derivedField = editOrder[editOrder.length - 1]

  // Recalcula el campo derivado a partir de los otros 2. Devuelve partial
  // update para aplicar via setForm. Si no se puede derivar (faltan inputs),
  // devuelve {} y el form no cambia.
  function recalcDerived(formState, derived) {
    const price = parseNum(formState.buy_price)
    const qty = parseNum(formState.quantity)
    const inv = parseNum(formState.invested)
    if (derived === 'invested' && price > 0 && qty > 0) {
      return { invested: roundMoney(price * qty) }
    }
    if (derived === 'quantity' && price > 0 && inv > 0) {
      return { quantity: roundQty(inv / price) }
    }
    if (derived === 'buy_price' && qty > 0 && inv > 0) {
      return { buy_price: roundMoney(inv / qty) }
    }
    return {}
  }

  // Movés un campo al frente del orden de edición. El último elemento del
  // array (menos editado) pasa a ser el "derivado" y se recalcula desde
  // los otros 2.
  function recordEdit(field) {
    setEditOrder(prev => {
      if (prev[0] === field) return prev  // mismo campo, no cambia el orden
      return [field, ...prev.filter(f => f !== field)]
    })
  }

  // Handler unificado para los 3 inputs (precio, cantidad, invertido).
  // Actualiza el campo + recalcula el derivado (= el que no se editó
  // recientemente, según editOrder).
  function handleNumericChange(field, v) {
    recordEdit(field)
    setForm(f => {
      const next = { ...f, [field]: v }
      // Calcular derivado en base al nuevo orden. Como recordEdit es
      // asíncrono (setState), construimos el orden esperado manualmente.
      const expectedOrder = editOrder[0] === field
        ? editOrder
        : [field, ...editOrder.filter(x => x !== field)]
      const expectedDerived = expectedOrder[expectedOrder.length - 1]
      if (expectedDerived !== field) {
        const update = recalcDerived(next, expectedDerived)
        return { ...next, ...update }
      }
      return next
    })
  }

  // Wrappers explícitos (los inputs en el JSX llaman a estos para mantener
  // legibilidad).
  function onPriceChange(v)     { handleNumericChange('buy_price', v) }
  function onQuantityChange(v)  { handleNumericChange('quantity', v) }
  function onInvestedChange(v)  { handleNumericChange('invested', v) }

  // Costo real total (incluye comisiones) — feedback en vivo
  const realCost = (() => {
    const inv = parseNum(form.invested) || 0
    const com = parseNum(form.commissions) || 0
    return inv + com
  })()
  const moneyLabel = isARS ? 'ARS' : 'USD'

  // Si es bono, mostramos un banner con la meta-data arriba del form
  const bondMeta = form.asset ? getBondMeta(form.asset) : null

  return (
    <Modal title={mode === 'edit' ? 'Editar posición' : 'Nueva posición'} onClose={onClose}>
      <div className="space-y-3">
        {bondMeta && (
          <div className="px-3 py-2.5 rounded bg-rendi-accent/[0.06] border border-rendi-accent/25">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-[12.5px] tracking-[0.12em] px-1.5 py-0.5 rounded-sm bg-rendi-accent/15 text-rendi-accent border border-rendi-accent/30 font-medium">
                Bono
              </span>
              <span className="text-xs font-semibold text-ink-0">{formatBondType(bondMeta.type)} · {bondMeta.issuer}</span>
            </div>
            <p className="text-[11px] text-ink-2 font-mono">
              {bondMeta.maturity ? `Vence ${bondMeta.maturity}` : 'Sin vencimiento (ETF)'}
              {(bondMeta.couponRate > 0 || bondMeta.couponSchedule || bondMeta.couponFreq === 'none') && (
                <>
                  {' · '}
                  <span
                    className="border-b border-dotted border-ink-3/40 cursor-help"
                    title={formatCouponTooltip(bondMeta)}
                  >
                    {formatCouponLabel(bondMeta)}
                  </span>
                </>
              )}
              {` · moneda ${bondMeta.currency}`}
            </p>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-ink-3 mb-1">Broker</label>
            {mode === 'add' ? (
              // En 'add' el broker se elige en el paso 1 del flow; acá solo lo
              // mostramos como contexto (no editable, para no duplicar el control).
              <div className="flex items-center gap-2 bg-bg-2 border border-line rounded-md px-3 py-2 h-[38px]">
                <Wallet size={14} className="text-ink-3 flex-shrink-0" aria-hidden="true" />
                <span className="text-sm text-ink-0 font-medium truncate">{cuentaDe(form.broker, brokers) || '—'}</span>
                {(dosMonedas || selectedBrokerCurrency) && (
                  <span className="ml-auto text-[12px] text-ink-3 font-medium">
                    {dosMonedas ? (isARS ? 'En pesos' : 'En dólares') : selectedBrokerCurrency}
                  </span>
                )}
              </div>
            ) : (
              // Editar NO cambia el broker (el servidor lo rechaza): cambiar el
              // nombre en el lote dejaba la compra contada en un broker y la plata
              // en el otro. Pasar los títulos es «Mover a otro broker», que lleva
              // el costo y la fecha de compra y deja a los dos brokers cuadrados.
              // El PUT sigue mandando el mismo broker.
              <div>
                <div className="flex items-center gap-2 bg-bg-2 border border-line rounded-lg px-3 py-2 min-h-[38px]">
                  <Wallet size={14} className="text-ink-3 flex-shrink-0" aria-hidden="true" />
                  <span className="text-sm text-ink-0 font-medium truncate">{form.broker || '—'}</span>
                  {brokers.some(b => b.name === form.broker) && (
                    <span className="ml-auto text-[12px] text-ink-3 font-medium">
                      {brokerCurrencyLabel(brokers.find(b => b.name === form.broker), brokers)}
                    </span>
                  )}
                </div>
                {onMove && puedeMoverse(form) ? (
                  <button type="button" onClick={onMove} className="mt-1 text-xs text-rendi-accent hover:underline">
                    Mover a otro broker
                  </button>
                ) : (
                  // Sin «Mover a otro broker» (la opción está apagada, o este activo
                  // no se pasa: bonos, fondos, efectivo) el broker igual no se edita:
                  // que diga cómo corregirlo, en vez de un campo fijo sin pista.
                  <p className="mt-1 text-xs text-ink-3">
                    Para cambiarlo de broker, borralo y cargalo de nuevo en el correcto.
                  </p>
                )}
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs text-ink-3 mb-1">Activo</label>
            {/* En modo 'add' el asset viene preseleccionado desde el flow
                (AddPositionFlow → step 2). Mostramos un display con logo +
                botón 'Cambiar' que vuelve al flow. En modo 'edit' o si no
                hay asset (fallback), mantenemos el TickerSearch. */}
            {mode === 'add' && form.asset && onChangeAsset ? (
              <div className="flex items-center gap-2.5 bg-bg-2 border border-line rounded-md px-3 py-2">
                <AssetLogo asset={form.asset} size={28} />
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold text-ink-0 text-sm tabular">{form.asset}</span>
                  {/* En una cuenta argentina el mismo CEDEAR (o bono) existe en
                      pesos y en dólares: que se vea cuál se eligió, porque decide
                      de qué caja sale la plata. Para cambiarlo, "Cambiar". */}
                  {dosMonedas && !form.is_cash && (
                    <span className="block text-[11px] text-ink-3">
                      {form.asset_type === 'CEDEAR' ? 'CEDEAR en' : form.asset_type === 'BOND' ? 'Bono en' : 'En'} {isARS ? 'pesos' : 'dólares'}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={onChangeAsset}
                  className="text-xs text-rendi-accent hover:underline"
                >
                  Cambiar
                </button>
              </div>
            ) : (
              <TickerSearch
                value={form.asset}
                onChange={onAssetChange}
                currency={selectedBrokerCurrency}
              />
            )}
          </div>
        </div>
        <AvisoDeTipo aviso={avisoTipo} />

        {/* Sin selector "¿En qué moneda pagaste?": en una cuenta argentina la
            moneda la decide el activo elegido en el buscador (AAPL o AAPLD, AL30
            o AL30D, el fondo en pesos o en dólares). Preguntarlo de nuevo era un
            paso que no agregaba nada — el precio que pagaste ya dice la moneda. */}
        {/* "Es cash" solo al EDITAR una fila que YA es efectivo (corregir un saldo
            mal importado). Al CREAR está oculto a propósito: esta alta NO registra
            el aporte —`_insert_manual_position` saltea toda la contabilidad con
            `if not p.is_cash` (main.py)— así que cargar efectivo por acá subía el
            valor de la cartera sin subir el "aportado", y Rendi lo leía como
            GANANCIA. El camino correcto es Depósito, que sí lo asienta en
            monthly_entries. */}
        {mode !== 'add' && form.is_cash && (
          <label className="flex items-center gap-2 text-sm text-ink-1 cursor-pointer">
            <input type="checkbox" checked={form.is_cash} onChange={e => setForm(f => ({ ...f, is_cash: e.target.checked }))} />
            Es cash
          </label>
        )}

        {/* Donde estaba el checkbox: el usuario que venía a cargar efectivo por acá
            necesita saber a dónde ir, si no queda buscando la opción que sacamos. */}
        {mode === 'add' && (
          <p className="text-xs text-ink-3 leading-relaxed bg-bg-2/50 border border-line rounded-md px-3 py-2">
            ¿Querés registrar <b className="text-ink-2">efectivo</b>? Cerrá esto y usá
            <b className="text-ink-2"> Movimiento de cash</b> (Depósito o Retiro) desde el menú
            del broker: por ahí queda contado como aporte y tu rendimiento no se distorsiona.
          </p>
        )}

        {!form.is_cash && (
          <>
            {/* Precio de compra — autofill al elegir ticker. Para bonos
                agregamos hint sobre la convención (precio por unidad VN,
                no por 100 VN) — esto es ambiguo en la UI de Cocos/BYMA
                donde el precio quoted es típicamente por 100 nominal. */}
            <Field
              label={`Precio de compra ${bondMeta ? '· por unidad VN' : ''}(${moneyLabel})`}
              value={form.buy_price}
              onChange={onPriceChange}
              type="number"
              step="any"
              autoCalculated={derivedField === 'buy_price' && !!form.buy_price && parseNum(form.quantity) > 0 && parseNum(form.invested) > 0}
              hint={
                bondMeta
                  ? `Convención del sistema: precio por 1 VN (valor nominal). Si Cocos te muestra "${form.buy_price ? Math.round(parseNum(form.buy_price)*100) : '71.5'} por 100 VN", entrá ${form.buy_price ? numToInput(+parseNum(form.buy_price).toFixed(3)) : '0.715'} acá (precio quote ÷ 100). El total invertido se autocompleta abajo.`
                  : (pricesFetched && form.buy_price ? 'Precio actual de mercado · editable.' : 'Se autocompleta al seleccionar el activo. Ajustalo si la compra se realizó a otro precio.')
              }
            />

            {/* Invertido ⇄ Cantidad — bidireccional. El campo "auto" es
                el menos recientemente editado (calculado desde los otros 2). */}
            <div className="grid grid-cols-2 gap-3">
              <Field
                label={`Invertido (${moneyLabel})`}
                value={form.invested}
                onChange={onInvestedChange}
                type="number"
                step="any"
                autoCalculated={derivedField === 'invested' && !!form.invested && parseNum(form.buy_price) > 0 && parseNum(form.quantity) > 0}
              />
              <Field
                label={bondMeta ? 'Cantidad (VN)' : 'Cantidad'}
                value={form.quantity}
                onChange={onQuantityChange}
                autoCalculated={derivedField === 'quantity' && !!form.quantity && parseNum(form.buy_price) > 0 && parseNum(form.invested) > 0}
                type="number"
                step="any"
                hint={bondMeta ? 'Valor nominal: 1 VN = 1 unidad de face value. Ej: 1000 VN de AL30 = USD 1000 face.' : undefined}
              />
            </div>
          </>
        )}

        {/* Comisiones (compra) — afectan el cost basis real */}
        {!form.is_cash && (
          <Field
            label={`Comisiones (${moneyLabel})`}
            value={form.commissions}
            onChange={v => setForm(f => ({ ...f, commissions: v }))}
            type="number"
            step="any"
            hint={(parseNum(form.commissions) || 0) > 0
              ? `Costo total: ${realCost.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${moneyLabel} (invertido + comisión).`
              : 'Opcional. Se incluye en el costo de adquisición sin modificar la cantidad.'}
          />
        )}

        {isARS && !form.is_cash && (
          <Field
            label="TC Compra"
            value={form.tc_compra}
            onChange={v => setForm(f => ({ ...f, tc_compra: v }))}
            type="number"
            step="any"
            placeholder="auto: dólar de la fecha"
            hint="Tipo de cambio del momento de la compra, para el costo equivalente en USD. Si lo dejás vacío, se completa solo con el dólar MEP de la fecha de entrada."
          />
        )}

        {/* Precio actual a mano. Va para los activos que no cotizamos solos —
            un CEDEAR recién listado, una ON del interior, un bono provincial.
            Sin esto quedaban valuados a lo que costaron (o en "—") y no había
            forma de corregirlos desde la app: el campo ya existía en el backend
            (`price_override`) pero nunca se había expuesto. */}
        {!form.is_cash && (
          <Field
            label={`Precio actual (${moneyLabel})`}
            value={form.price_override}
            onChange={v => setForm(f => ({ ...f, price_override: v }))}
            type="number"
            step="any"
            placeholder="auto: precio de mercado"
            hint="Dejalo vacío y lo cotizamos nosotros. Completalo sólo si es un activo que no seguimos, para que la cartera muestre su valor real en vez del precio al que lo compraste."
          />
        )}

        <div>
          <label className="block text-xs text-ink-3 mb-1">Fecha de entrada</label>
          <DateInput
            value={form.entry_date}
            onChange={v => setForm(f => ({ ...f, entry_date: v }))}
          />
          <p className="text-xs text-ink-3 mt-1">Por defecto se completa con la fecha de hoy. Ajustala para posiciones históricas.</p>
        </div>

        <Field label="Notas (opcional)" value={form.notes} onChange={v => setForm(f => ({ ...f, notes: v }))} placeholder="" />

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className="px-4 py-2 text-sm text-ink-3 hover:text-ink-0">Cancelar</button>
          <button
            onClick={() => enVuelo.correr(onSave)}
            disabled={enVuelo.activo()}
            className="px-4 py-2 text-sm bg-rendi-accent hover:bg-rendi-accent/90 text-white rounded-md font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {enVuelo.activo() ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function QtySlider({ totalQty, quantity, onChange, asset, priceUsd, pnlUsd }) {
  const qtyNum = parseNum(quantity) || 0
  const pctRaw = totalQty > 0 ? (qtyNum / totalQty) * 100 : 0
  const pct = Math.max(0, Math.min(100, pctRaw))
  const usdEq = priceUsd && qtyNum ? priceUsd * qtyNum : 0

  function setPct(p) {
    const newQty = (totalQty * p) / 100
    // redondeo razonable: 8 decimales para cripto, 4 para acciones
    const decimals = totalQty < 1 ? 8 : 6
    onChange(numACampo(+newQty.toFixed(decimals)))
  }

  // Se guarda el TEXTO tal cual y se lee con parseNum (como el resto del modal).
  // Con `+q`, escribir "0,5" dejaba NaN escrito en el campo y "1.000" saltaba a 1.
  function setQty(q) {
    onChange(q)
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <label className="text-xs text-ink-3">Cantidad a vender</label>
        <span className="text-xs text-ink-3">
          Disp. <span className="font-mono text-ink-1">{totalQty.toLocaleString('es-AR', { maximumFractionDigits: 8 })}</span>
        </span>
      </div>

      {/* Input combinado: cantidad + porcentaje */}
      <div className="flex items-stretch gap-2 mb-3">
        <div className="flex-1 relative">
          <input
            type="text"
                          inputMode="decimal"
            value={quantity}
            onChange={e => setQty(e.target.value)}
            placeholder="0"
            className="w-full bg-bg-2 border border-line-2 rounded-md pl-3 pr-14 py-2 text-sm font-mono text-ink-0 focus:outline-none focus:ring-2 focus:ring-rendi-accent/40 focus:border-rendi-accent/60"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-ink-3 font-medium pointer-events-none">
            {asset}
          </span>
        </div>
        <div className="w-20 bg-bg-2 border border-line-2 rounded-md px-2 flex items-center justify-center">
          <span className="font-mono text-sm font-semibold text-rendi-accent">{pct.toFixed(0).replace('.', ',')}%</span>
        </div>
      </div>

      {/* Slider */}
      <div className="px-1">
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          value={pct}
          onChange={e => setPct(+e.target.value)}
          className="rendi-range w-full"
          style={{ '--val': `${pct}%` }}
        />
        {/* Marks */}
        <div className="flex justify-between mt-2">
          {[0, 25, 50, 75, 100].map(p => (
            <button
              key={p}
              type="button"
              onClick={() => setPct(p)}
              className={`text-[10px] font-medium px-1.5 py-0.5 rounded transition ${
                Math.abs(pct - p) < 1
                  ? 'text-rendi-accent'
                  : 'text-ink-3 hover:text-ink-1'
              }`}
            >
              {p === 100 ? 'MAX' : `${pctTxt(p)}`}
            </button>
          ))}
        </div>
      </div>

      {/* USD equivalente + P&L */}
      <div className="mt-3 px-3 py-2 bg-bg-2/50 rounded-md space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-xs text-ink-3">Equivalente</span>
          <span className="font-mono text-sm font-semibold text-ink-0 dark:text-white">
            ≈ ${usdEq.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
          </span>
        </div>
        {pnlUsd != null && (
          <div className="flex items-center justify-between border-t border-line/50 pt-1.5">
            <span className="text-xs text-ink-3">Profit estimado</span>
            <span className={`font-mono text-sm font-semibold ${pnlUsd >= 0 ? 'text-emerald-500 dark:text-emerald-400' : 'text-red-500 dark:text-red-400'}`}>
              {pnlUsd >= 0 ? '+' : ''}${Math.abs(pnlUsd).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
