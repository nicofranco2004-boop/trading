import ModoRendimiento from '../components/ModoRendimiento'
import { useModoRendimiento } from '../contexts/ModoRendimientoContext'
import { useEffect, useMemo, useState, useRef } from 'react'
import { Link } from 'react-router-dom'
import { rutaParaImportar } from '../utils/navegacion'
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import { chartGrid, chartTick, chartTooltip, chartReferenceStroke, trendStroke, trendArea } from '../utils/chartTheme'
import { TrendingUp, TrendingDown, Upload, ArrowRight, Eye, EyeOff } from 'lucide-react'
import { BrokerCard } from '../components/BrokerManager'
import MonthlyTeaser from '../components/MonthlyTeaser'
import UpcomingEventsCard from '../components/UpcomingEventsCard'
import TopNewsCard from '../components/TopNewsCard'
import PageHeader from '../components/PageHeader'
import PreciosEnVivo from '../components/PreciosEnVivo'
import { hayPrecios } from '../utils/preciosEnVivo'
import AnalyzeButton from '../components/ai/AnalyzeButton'
import AskAIAbout from '../components/ai/AskAIAbout'
import AIDiscoveryBanner from '../components/ai/AIDiscoveryBanner'
import Card from '../components/Card'
import EmptyState from '../components/EmptyState'
import InfoTooltip from '../components/InfoTooltip'
import { DashboardSkeleton } from '../components/Skeleton'
import ExportCsvButton from '../components/plan/ExportCsvButton'
import { usePlanFeatures } from '../hooks/usePlanFeatures'
import YearReturnLine from '../components/YearReturnLine'
import RangeTabs, { RANGES } from '../components/RangeTabs'
import LazySparkline from '../components/LazySparkline'
import AssetLogo from '../components/AssetLogo'
import RecalculoDeCartera from '../components/RecalculoDeCartera'
import NumeroQueCambia, { textoDeDiferencia } from '../components/NumeroQueCambia'
import { useNumeroQueCambia } from '../hooks/useNumeroQueCambia'
import { useRecalculoDeCartera } from '../hooks/useRecalculoDeCartera'
import { usd, ars, fmtUsd, fmtArs, pct, pctSigned, usdCompact } from '../utils/format'
import { useCurrency, pickFinancialRate } from '../contexts/CurrencyContext'
import { usePrivacy, PrivacyMask, OCULTO } from '../contexts/PrivacyContext'
import { useFxHistory, useDolarMensual } from '../hooks/useFxHistory'
import { useAuth } from '../contexts/AuthContext'
import { useAdvisorContext } from '../contexts/AdvisorContext'
import AdvisorDashboard from './AdvisorDashboard'
import { api } from '../utils/api'
import { computeBrokerValue, noRealizadoEnVista, valorAlMep, priceSymbol, costInPesos, costInUsd, cryptoCostInUsd, cryptoUsdLotValue, pesoLotUsd, usdLotValue, isFciSym, trustMktValue, isArUsdBroker, buildPriceSymbols, coberturaDePrecios, setBrokersRegistry } from '../utils/valuation'
import { sePuedeGuardar, guardarPnlNoRealizado, yaSeGuardoLaFotoDeHoy, marcarFotoDeHoy } from '../utils/guardarValuacion'
import { useDuenoDeLosDatos, sigueSiendoDe } from '../utils/duenoDeLaPestana'
import { ENVIOS, enviarDe } from '../utils/enviosConDueno'
import { leer as leerDelAlmacen, borrar as borrarDelAlmacen } from '../utils/almacen'
import { CATALOGO } from '../utils/catalogoDelAlmacen'
import { auditPositions } from '../utils/valuationGuards'
import { isCrypto, cryptoBrokerFactor } from '../utils/crypto'
import { usePfRollup, pfUsd } from '../hooks/usePfRollup'
import CompositionDonut, { UnclassifiedNote } from '../components/CompositionDonut'
import BotonCompartir from '../components/BotonCompartir'
import { specDeAportes } from '../utils/shareCard'
import { computeClassBreakdown } from '../utils/assetClass'
import { assetSlicesFromPositions } from '../utils/bookComposition'
import DistribucionPorActivo from '../components/DistribucionPorActivo'
import { computeSectorBreakdown } from '../utils/assetSector'
import { toDistributionAiParams } from '../utils/distributionAi'
import { rendimientoParaIa } from '../utils/rendimientoAi'
import { useFueraDeHorarioDeConEspera } from '../hooks/useFueraDeHorario'
import { impactoFueraDeHorario } from '../utils/fueraDeHorario'
import { ChipFueraDeHorario, SiAbrieraAsi, EstadoSesion, LineaBroker } from '../components/FueraDeHorario'
import { buildPortfolioValueSeries, convertSeriesToArs, computeDailyPnl, computeReturnDelta, rendimientoDelRango, diagnosticoSinMedicion, textoSinMedicion, capitalMaximoAportado, retornoTotal } from '../utils/evolution'
import { buildDashboardInsight } from '../utils/insights'
import { resultadoTotal, aportadoEnPesosAl, restoEnPesos } from '../utils/capitalAportado'
import { realizadoGlobalDeLosMeses, realizadoGlobalDelMes } from '../utils/realizadoEnPesos'
import { applyMtmToMonthly, netCapitalContributed } from '../utils/insightsModel'
import { hoyISO } from '../utils/fecha'
import { useAlVerse } from '../hooks/useAlVerse'
import PuntaViva, { puntaEsDeAhora } from '../components/PuntaViva'
import { fechaCorta } from '../utils/lineaDelBono'
import { urlDeActivo } from '../utils/buscadorRapido'
import MapaCartera from '../components/MapaCartera'
import { sinLecturaDe } from '../utils/mapaCartera'
import { enDolaresDesde, QUE_MIDE_EN_DOLARES, HOY_NO_ES_VAR_DIA } from '../utils/queMideHoy'
import { filasDeLaLista } from '../utils/listaTecnica'
import { useListaTecnica } from './TuLista'

const REFRESH_MS = 90_000

// El asesor, en su propio nivel (sin haber entrado a la cuenta de un
// cliente), no tiene cartera propia — "Dashboard" le muestra el libro
// (AdvisorDashboard) en vez de una cartera personal. Adentro de un cliente
// (clientCtx activo) es SU cartera → el Dashboard normal de siempre.
// Wrapper aparte (no un branch adentro de PersonalDashboard) para que los
// effects de carga de cartera de PersonalDashboard ni se monten en ese caso.
export default function Dashboard() {
  const { user } = useAuth()
  const { clientCtx } = useAdvisorContext()
  if (user?.tier === 'advisor' && !clientCtx) return <AdvisorDashboard />
  return <PersonalDashboard />
}

function PersonalDashboard() {
  // De qué cuenta son los datos de esta pantalla (utils/duenoDeLaPestana): la
  // foto del día se manda y se marca SÓLO si la pestaña sigue en esa cuenta.
  const duenoDatos = useDuenoDeLosDatos()
  const [positions, setPositions] = useState([])
  const [operations, setOperations] = useState([])
  const [monthly, setMonthly] = useState([])
  const [config, setConfig] = useState({ tc_mep: 1415, tc_blue: 1415 })
  const [dolar, setDolar] = useState(null)
  const [brokers, setBrokers] = useState([])
  const [prices, setPrices] = useState({})
  const [snapshots, setSnapshots] = useState([])
  const [bench, setBench] = useState(null)
  const [loading, setLoading] = useState(true)
  const [lastUpdated, setLastUpdated] = useState(null)
  // ¿El total que se ve ya tiene precios (o no los necesita)? Lo lee el aviso de
  // recálculo: con `lastUpdated` solo, una cuenta sin nada que cotizar quedaba
  // en "Recalculando…" para siempre (auditoría 2026-10-09).
  const [totalListo, setTotalListo] = useState(false)
  // Hay un pedido de precios en viaje. Mientras tanto el encabezado dice
  // «Buscando precios…» en el lugar donde después va «Precios de hace…»: sin
  // ese renglón, al llegar los precios aparecía y bajaba toda la pantalla 30 px.
  const [pidiendoPrecios, setPidiendoPrecios] = useState(false)
  const [range, setRange] = useState('1M')
  // Sólo para decidir si se ofrece el puente a la tira semanal de Reportes, que
  // es material de Plus/Pro. El hook cachea a nivel módulo y en localStorage: el
  // tier se lee al instante, y el pedido a /plan/features se hace una vez por
  // sesión (si ninguna otra pantalla lo hizo antes, esa vez ocurre acá).
  const plan = usePlanFeatures()
  // El rendimiento histórico sale del MOTOR CANÓNICO (`/goals/cagr`, que es
  // `twr.curva_indexada`), no de un cálculo propio del Dashboard. Y con los mismos
  // dos modos que la tarjeta de Performance de Métricas — y la MISMA elección,
  // guardada hasta que el usuario la cambie (ModoRendimientoContext).
  const [modoRend, setModoRend] = useModoRendimiento()
  const [rendHist, setRendHist] = useState(null)
  // Fase A (2026-05-31): toggle currency global compartido entre Dashboard,
  // HomeMobile, PositionsMobile via CurrencyContext. Antes era local state
  // por página → inconsistencias entre desktop y mobile.
  // Migración soft: si el user tenía 'rendi_dashboard_currency' viejo, lo
  // migra al nuevo storage key al primer load.
  const { currency, setCurrency, setTcValuacion: publishTcValuacion, valuationDollar, costBasis } = useCurrency()
  const { hidden, toggle: togglePrivacy } = usePrivacy()
  useEffect(() => {
    try {
      const legacy = leerDelAlmacen(CATALOGO.monedaDelInicioVieja)
      if (legacy && (legacy === 'ARS' || legacy === 'USD')) {
        if (legacy !== currency) setCurrency(legacy)
        borrarDelAlmacen(CATALOGO.monedaDelInicioVieja)
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const latestRef = useRef({})

  useEffect(() => {
    loadAll()
    const id = setInterval(() => {
      const { pos, cfg, bkrs } = latestRef.current
      if (pos) loadPrices(pos, cfg, bkrs)
      api.get('/dolar').then(setDolar).catch(() => {})
    }, REFRESH_MS)
    return () => clearInterval(id)
  }, [])

  // Re-fetch cuando el portfolio cambió en OTRA vista (revertir import,
  // recalcular aggregates, wipe broker) o cuando el user vuelve a la ventana.
  // Sin esto, el dashboard mostraba data vieja cacheada en el mount: tras un
  // revert la DB ya estaba en cero pero los números (capital, retiradas)
  // seguían inflados hasta un reload manual.
  useEffect(() => {
    function refresh() { loadAll() }
    window.addEventListener('rendi:portfolio-changed', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('rendi:portfolio-changed', refresh)
      window.removeEventListener('focus', refresh)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ⚠️ EL RENDIMIENTO HISTÓRICO YA NO SE CALCULA ACÁ. Abajo vivía un cuarto motor
  // (`computeMonthlyReturns` + `computeCAGR` sobre la cadena mensual) que
  // anualizaba lo que hubiera: con 3 meses elevaba a la cuarta. El backend
  // (`/goals/cagr`) es `twr.curva_indexada` — mismos cortes, misma cota de
  // plausibilidad y el mismo piso de medio año para anualizar — así que el número
  // de acá y el de Métricas dejan de poder contradecirse.
  useEffect(() => {
    let vivo = true
    api.get(`/goals/cagr?modo=${modoRend}&moneda=${currency === 'ARS' ? 'ars' : 'usd'}`)
      .then(r => { if (vivo) setRendHist(r) })
      .catch(() => { if (vivo) setRendHist(null) })
    return () => { vivo = false }
  }, [modoRend, currency])

  async function loadAll() {
    try {
      const [pos, mon, cfg, bkrs, dol, snaps, ops] = await Promise.all([
        api.get('/positions'),
        api.get('/monthly'),
        api.get('/config'),
        api.get('/brokers'),
        api.get('/dolar').catch(() => null),
        api.get('/snapshots?days=3650').catch(() => []),
        // Necesario para el rendimiento por porción de las tortas: sin las
        // ventas y la renta (cupones/dividendos) el % sería el de las
        // posiciones abiertas nada más, que para renta fija es casi cero.
        // Si falla, las tortas se degradan a solo-peso en vez de mentir.
        api.get('/operations').catch(() => []),
      ])
      setPositions(pos)
      setOperations(ops || [])
      setMonthly(mon)
      setConfig(cfg)
      setBrokers(bkrs)
      // Idem Novedades: el registro se vacía en cada login y el Dashboard no pasa
      // por Posiciones. Sin él, la tarjeta de próximos eventos no sabe qué brokers
      // son argentinos y publica el dividendo en la escala equivocada.
      setBrokersRegistry(bkrs || [])
      setDolar(dol)
      setSnapshots(snaps || [])
      latestRef.current = { pos, cfg, bkrs }
      setLoading(false)
      loadPrices(pos, cfg, bkrs).catch(() => {})
    } catch (e) {
      console.error('Dashboard loadAll error:', e)
      setLoading(false)
    }

    // /benchmarks aparte del critical path:
    // hace 3 fetches externos (yfinance ^SP500TR + argentinadatos inflación + blue)
    // sin timeout total — en cache miss puede tardar 20-45s. Bloquearlo en el
    // Promise.all retrasa loading skeleton + ocupa worker del backend mientras
    // /prices y /heatmap se encolan. Fire-and-forget: la BenchmarksCard aparece
    // con tiles "—" mientras carga, y se actualiza cuando llega.
    api.get('/benchmarks').then(setBench).catch(() => {})
  }

  async function loadPrices(pos, cfg, bkrs) {
    // Símbolos por el helper canónico (espejo de computeBrokerValue). ANTES este
    // fetch pedía el ticker CRUDO para brokers USD → los CEDEARs/BYMA en cuentas
    // dólar no recibían su .BA y computeBrokerValue los caía a costo (P&L 0):
    // el total del Dashboard quedaba subvaluado vs mobile/Cartera, y el POST
    // /snapshots persistía ese total → salto fantasma en la serie cuando el cron
    // lo pisaba a la noche. Ver buildPriceSymbols en utils/valuation.
    const all = buildPriceSymbols(pos, bkrs).join(',')
    // Sin nada que cotizar (sólo efectivo o plazos fijos), el total ya es el de
    // verdad. `lastUpdated` no se toca acá: dice cuándo llegaron precios.
    if (!all) { setTotalListo(true); return }
    setPidiendoPrecios(true)
    try {
      const data = await api.get(`/prices?symbols=${all}`)
      setPrices(data)
      setLastUpdated(new Date())
      setTotalListo(true)
    } catch {} finally {
      setPidiendoPrecios(false)
    }
  }

  const tcValuacion = pickFinancialRate(dolar, valuationDollar) || config.tc_blue || 1415
  const tcCedear = pickFinancialRate(dolar, valuationDollar) || tcValuacion  // dólar financiero p/ CEDEARs
  const tcCripto = dolar?.cripto?.venta  // dólar cripto (~5% sobre spot) p/ crypto en broker AR

  // Fase B (2026-05-31): publicamos tcValuacion al CurrencyContext para que
  // los components que solo necesitan formatear (Reports cards, charts)
  // no tengan que fetchear /dolar por su cuenta.
  useEffect(() => {
    if (tcValuacion > 0) publishTcValuacion(tcValuacion)
  }, [tcValuacion, publishTcValuacion])

  // Fase C (2026-05-31): el dólar de cada fecha para la conversión histórica del
  // chart. Cuando el toggle está en ARS, cada punto usa el dólar ELEGIDO de SU
  // fecha (MEP; utils/tcHistorico.js), no el de hoy. Desde 2026-10-15 ese dólar
  // gana sobre el blue grabado en la foto (ver convertSeriesToArs).
  const { getRateOrFallback: getHistoricalFx } = useFxHistory(tcValuacion)
  // El dólar de cada mes, para llevar a pesos lo aportado en dólares (ver
  // capitalAportado.js). De la base propia: no espera a /benchmarks.
  const { dolarMes, tcEnFecha, listo: dolarMesListo } = useDolarMensual()
  const pf = pfUsd(usePfRollup(), tcValuacion)   // plazos fijos → USD (valor + capital)

  const brokerTotals = brokers.map(b => ({ ...b, ...computeBrokerValue(positions, prices, b, tcValuacion, tcCedear, tcCripto, costBasis) }))
  const totalValue = brokerTotals.reduce((s, b) => s + b.value, 0) + pf.valueUsd

  // Pre y post mercado: un ANTICIPO debajo del valor actual, nunca sumado (ni
  // al total, ni a «Hoy», ni a la curva). La cuenta es la de utils/fueraDeHorario.
  // ⚠️ EL ESQUELETO ESPERA SU PRIMERA RESPUESTA (con tope). Si la pantalla se
  // dibujaba antes, el estado de la sesión en el encabezado (+8 px) y el chip
  // con «si abriera así» en el valor actual (+35 px) aparecían después y bajaban
  // todo: CLS 0,175 en el celular, a cualquier hora fuera de la rueda (pre,
  // post y «post cerrado» de noche y el fin de semana; 17/11/2026). Si el chip
  // va o no lo decide esta respuesta, no los precios: con ella, el lugar del
  // chip existe desde el primer dibujo y los precios sólo cambian el monto.
  const { datos: fdh, aLaVista: fdhALaVista } = useFueraDeHorarioDeConEspera(positions, brokers, { desde: !loading })
  const impactoFdh = useMemo(
    () => impactoFueraDeHorario(positions, brokers, { prices, tcValuacion, tcCedear, tcCripto }, fdh),
    [positions, brokers, prices, tcValuacion, tcCedear, tcCripto, fdh])
  const sesionFdh = impactoFdh.aplica ? fdh.sesion : null
  const totalCostBasis = brokerTotals.reduce((s, b) => s + b.invested, 0) + pf.investedUsd
  const totalPnl = totalValue - totalCostBasis
  const totalPct = totalCostBasis > 0 ? totalPnl / totalCostBasis : 0
  // "P&L no realizado" en la moneda en que se mira: en pesos, el costo en los
  // pesos que se pagaron (ver `noRealizadoEnVista`, que comparte con el inicio
  // del celular). En dólares es exactamente `totalPnl`/`totalPct`.
  const noRealizado = useMemo(() => noRealizadoEnVista({
    positions, prices, brokers, tcValuacion, tcCedear, tcCripto, costBasis, moneda: currency,
    extraValorUsd: pf.valueUsd, extraCostoUsd: pf.investedUsd,
  }), [positions, prices, brokers, tcValuacion, tcCedear, tcCripto, costBasis, currency, pf.valueUsd, pf.investedUsd])

  // Capital aportado real = capital_inicio del PRIMER mes (lo que ya tenías en la
  // cuenta cuando empezaste a trackear) + acumulado de depósitos − retiros.
  // Sin la baseline, el % "sobre lo aportado" se infla porque divide por un
  // monto chiquito (solo los flujos explícitos, no la plata que ya estaba).
  // Mismo criterio que usa Insights para la curva de evolución.
  // Es `netCapitalContributed` (insightsModel.js): acá vivía una copia de la fórmula.
  const netDepositedBase = useMemo(
    () => netCapitalContributed(monthly.filter(m => m.broker === 'global')),
    [monthly],
  )
  // El capital del PF también es plata aportada → entra en el "neto depositado".
  const netDeposited = netDepositedBase + pf.investedUsd
  // Las comparaciones contra snapshots (que NO tienen PF) usan los totales
  // positions-only, para que el PF no aparezca como un salto del día/mes.
  const totalValuePositions = totalValue - pf.valueUsd
  const netDepositedPositions = netDeposited - pf.investedUsd
  // Lo que se COMPARA contra las fotos guardadas ("Hoy", "Este mes", el chip, la
  // punta de la curva) va al dólar de las fotos: MEP. El título sigue al dólar que
  // eligió el usuario. Con MEP elegido es el mismo número. Ver `valorAlMep`.
  const tcMep = pickFinancialRate(dolar, 'mep') || tcValuacion
  const valorFotos = useMemo(
    () => (tcMep === tcCedear && tcMep === tcValuacion
      ? totalValuePositions
      : valorAlMep(positions, prices, brokers, tcMep, tcCripto, costBasis)),
    [tcMep, tcCedear, tcValuacion, totalValuePositions, positions, prices, brokers, tcCripto, costBasis],
  )
  const totalCostBasisPositions = totalCostBasis - pf.investedUsd

  // Realized P&L (cumulative across all months from monthly_entries global).
  // En USD es la SUMA CRUDA — la usa la identidad contable de abajo
  // (realizedPnl + totalPnl = totalReturnUsd + gap), que mezcla magnitudes USD.
  const realizedPnl = monthly
    .filter(m => m.broker === 'global')
    .reduce((s, m) => s + (m.pnl_realized || 0), 0)
  // Para MOSTRAR en pesos: convert-then-sum con el FX del mes de cada resultado,
  // igual que Movimientos. Multiplicar el total por el dólar de hoy re-expresa
  // ganancias viejas al tipo de cambio actual (las infla con la devaluación
  // posterior) y hacía que este KPI y el "P&L Realizado" de Movimientos —mismo
  // nombre, misma plata— mostraran números distintos. En USD da idéntico, salvo
  // dos diferencias conocidas que vienen de `monthly_entries` y no de las ventas:
  // el realizado cargado a mano en /mensual y el GASTO de un pase entre brokers
  // («Mover a otro broker»), que por decisión de la especificación (D.8.3) es una
  // pérdida en el realizado del broker que lo paga; Movimientos lo muestra como
  // comisión, no como resultado de una venta.
  //
  // Y NO es "dólares × dólar del mes": las ventas en pesos aportan sus pesos de verdad
  // (cobrado − costo, la cuenta única de resultado_dual que también usan Movimientos y
  // Reportes); sólo lo que no tiene pesos (dividendos en dólares, lo cargado a mano en
  // /mensual) va al dólar del mes. Ver utils/realizadoEnPesos.js.
  const { realizedPnlDisp, realizedNota } = useMemo(() => {
    const r = realizadoGlobalDeLosMeses(monthly, {
      moneda: currency,
      oculto: hidden,
      fxDelMes: (m) => {
        // Último día del mes del asiento (Date.UTC con day=0 del mes siguiente)
        // → FX de ese momento. getHistoricalFx ya cae al dólar de hoy si no hay serie.
        const lastDay = new Date(Date.UTC(m.year, m.month, 0)).toISOString().slice(0, 10)
        return getHistoricalFx(lastDay) || tcValuacion
      },
    })
    return { realizedPnlDisp: r.monto, realizedNota: r.nota }
  }, [monthly, currency, tcValuacion, getHistoricalFx, hidden])

  // Total return = market value vs net deposited (so deposits aren't counted as performance)
  //
  // El DENOMINADOR no es el aportado de hoy sino el MÁXIMO histórico: con
  // retiros grandes el de hoy se achica y el % se infla solo (50k puestos, 45k
  // sacados, 35k de cartera daban +600 %), y si se pone negativo el call site
  // publicaba 0 % — que no es "no sé", es "no ganaste", sobre alguien que ganó.
  // Para quien nunca retiró el máximo ES el de hoy y el número no se mueve.
  // Ver capitalMaximoAportado, que explica por qué el guard del gráfico (pico
  // de la CARTERA) no se puede copiar acá.
  //
  // `pf.investedUsd` es el ajuste de escala: los snapshots no fotografían los
  // plazos fijos, y `netDeposited` sí los incluye.
  const capitalMaximo = useMemo(
    () => capitalMaximoAportado(snapshots, netDeposited, pf.investedUsd),
    [snapshots, netDeposited, pf.investedUsd],
  )
  const { usd: totalReturnUsd, pct: totalReturnPct } = retornoTotal({
    totalValue, netDeposited, capitalMaximo,
  })
  // Lo que se MUESTRA como "Capital aportado" y "Ganancia total" (y su %), en la
  // moneda en que se mira. En dólares es exactamente lo de arriba. En pesos NO es
  // "dólares × el dólar de hoy": un depósito de $10 M de hace un año se veía como
  // $10,86 M aportados y la devaluación se le descontaba a la ganancia. Ver
  // `resultadoTotal` (utils/capitalAportado.js), que también usa Análisis.
  // `totalReturnUsd`/`netDeposited` siguen siendo los de dólares: con ellos se
  // comparan las fotos guardadas y va el rendimiento a la IA.
  const resultado = useMemo(() => resultadoTotal({
    monthly, brokers, dolarMes, tcEnFecha, tcHoy: tcValuacion,
    valorHoyUsd: totalValue, moneda: currency, extraUsd: pf.investedUsd,
    capitalMaximoUsd: capitalMaximo,
  }), [monthly, brokers, dolarMes, tcEnFecha, tcValuacion, totalValue, currency, pf.investedUsd, capitalMaximo])

  // ── Discrepancia contable ───────────────────────────────────────────────────
  // Identidad: realizedPnl + unrealizedPnl = totalReturnUsd + discrepancia
  //
  // Si discrepancia > 0: la cartera vale MENOS de lo que explican los flujos y
  //   el P&L registrados. Antes esto se rotulaba "Ganancias retiradas", y era
  //   FALSO: `netDeposited` YA resta los retiros (ver netDepositedBase abajo),
  //   así que un retiro registrado da discrepancia CERO — probado con los cuatro
  //   casos (retirar toda la ganancia, parte, nada, o solo capital). Además, si
  //   fueran retiros la serie solo podría CRECER; medida en una cuenta real baja
  //   cuatro veces y salta ±800 en un mes.
  //   Causas reales: comisiones/impuestos no imputados, P&L realizado inflado
  //   (costo de venta mal), o tenencias valuadas por debajo del costo.
  //   Label: "Diferencia sin explicar" — porque eso es lo que es.
  //
  // Si discrepancia < 0: la cartera vale más de lo que explican los flujos
  //   registrados. Típicamente: dividendos/intereses cobrados que no se
  //   cargaron como pnl_realized, o ajustes de data (splits, baselines).
  //   Label: "Dividendos e intereses" (la causa #1 — el tooltip aclara que
  //   también puede incluir ajustes de splits/baselines en casos raros).
  //
  // Equivalencia algebraica: netDeposited + realizedPnl − totalCostBasis
  // (lo que pusiste + lo cerrado como ganancia − lo que está hoy posicionado).
  // Threshold de $500 para evitar ruido en cuentas limpias.
  const accountingGap = (realizedPnl + totalPnl) - totalReturnUsd
  const showAccountingGap = Math.abs(accountingGap) > 500
  const gapIsOutflow = accountingGap > 0
  // En pesos el desglose se cierra EN PESOS: lo que ni el realizado ni el no
  // realizado explican va a su propia tarjeta (`restoEnPesos`), y la tarjeta del
  // descuadre en dólares no se muestra — ese descuadre puede ser sólo el dólar
  // distinto del día del depósito y del de la compra, que en pesos no existe.
  const restoArs = restoEnPesos({ resultado, realizado: realizedPnlDisp, noRealizado: noRealizado.monto })
  const showResto = resultado.moneda === 'ARS' && Math.abs(restoArs) > 500 * tcValuacion
  const showGapUsd = resultado.moneda !== 'ARS' && showAccountingGap

  const portfolioTotal = totalValue
  // Si en Movimientos se borró algo (un depósito, un dividendo, una venta), la
  // primera pantalla con total que se abre lo muestra recalculándose: desde el
  // último total que se vio ACÁ al nuevo. Ver RecalculoDeCartera. El total va
  // en dólares (como `portfolioTotal`); `fmt` lo escribe en la moneda elegida.
  const recalculo = useRecalculoDeCartera({
    total: portfolioTotal, moneda: 'USD', listo: !loading && totalListo, pantalla: 'dashboard',
  })
  // Los números del Dashboard ya son los de verdad (posiciones, meses y
  // precios): recién ahí cada métrica muestra su cambio (NumeroQueCambia).
  // En pesos, además, la serie del dólar: sin ella lo aportado en dólares va al
  // dólar de hoy, y el número firme sería otro (ver useDolarMensual).
  const metricasListas = !loading && totalListo && (currency !== 'ARS' || dolarMesListo)

  // Dynamic insight line — uses largest gainers/losers from open positions
  const arsBrokerNames = useMemo(() => new Set(brokers.filter(b => b.currency === 'ARS').map(b => b.name)), [brokers])
  // Brokers que son EXCHANGE (Binance, Ripio…): crypto se valúa a spot. En un
  // broker NO-exchange (Cocos, Balanz…), crypto va al dólar cripto (~5% sobre spot).
  const exchangeBrokers = useMemo(() => new Set((brokers || []).filter(b => b.is_exchange).map(b => b.name)), [brokers])
  const positionsForInsight = useMemo(() => {
    const rows = positions.filter(p => !p.is_cash).map(p => {
      const isARS = arsBrokerNames.has(p.broker)
      // Cost basis económico = invested + buy commissions (igual que valuation.js).
      const realCost = (p.invested || 0) + (p.commissions || 0)
      // Cripto comprada en DÓLARES en una cuenta en pesos: costInUsd la excluye y
      // caía en la rama isARS (costo USD ÷ dólar → ~0). Mismo helper que el motor.
      const cripto = isARS && cryptoCostInUsd(p)
        ? cryptoUsdLotValue(p, prices, { cedearRate: tcCedear, tcCripto, isExchange: exchangeBrokers.has(p.broker) })
        : null
      let valueUsd = null
      let pnlUsd = null
      if (cripto) {
        valueUsd = cripto.valueUsd
        pnlUsd = valueUsd - cripto.investedUsd
      } else if (isARS && costInUsd(p)) {
        // Espejo de costInPesos: lote de COSTO EN DÓLARES (bono/ON/FCI-USD, o CEDEAR
        // comprado en dólar-MEP → currency='USD') que vive en un broker ARS (Balanz).
        // El costo YA está en USD (sin ÷blue); el valor va por el tipo de instrumento
        // (usdLotValue, que ya clampea con trustMktValue). Sin esto, la rama isARS de
        // abajo dividía el costo USD por el blue → colapsaba (~1/MEP). Gateado a broker
        // ARS: una acción US genuina (currency='USD' en Schwab/IBKR) NO entra acá
        // (usdLotValue le armaría 'AAPL.BA', inexistente en un broker USD) → va al else.
        const u = usdLotValue(p, prices, tcCedear)
        valueUsd = u.valueUsd
        pnlUsd = valueUsd - u.investedUsd
      } else if (isARS) {
        const priceArs = p.price_override ?? prices[priceSymbol(p.asset, true)]
        if (priceArs != null) {
          // Guard anti-distorsión: compará mkt vs costo en la MISMA moneda (ARS).
          // Un bono per-100 leído per-1 → ×100 → cae a costo (value==invested, pnl 0).
          const mktArs = priceArs * (p.quantity || 0)
          const trust = trustMktValue(mktArs, realCost, p.asset_type, p.price_override != null)
          valueUsd = (trust ? mktArs : realCost) / tcValuacion
          // FX-phantom fix: cost basis USD al blue actual (no al tc_compra)
          const invUsd = realCost / tcValuacion
          pnlUsd = valueUsd - invUsd
        }
      } else if (costInPesos(p)) {
        // Lote en PESOS en cuenta USD: costo Y valor a USD por el dólar-MEP
        // (.BA ÷ tcCedear), igual que un CEDEAR en broker AR. NO contar pesos
        // como dólares (inflaba invertido/P&L). Sin precio, value=invested → pnl 0.
        const u = pesoLotUsd(p, prices, tcCedear)
        // Guard anti-distorsión: mkt vs costo en USD (misma unidad); si no confiamos,
        // caemos a costo → value==invested → pnl 0.
        valueUsd = trustMktValue(u.valueUsd, u.investedUsd, p.asset_type, p.price_override != null) ? u.valueUsd : u.investedUsd
        pnlUsd = valueUsd - u.investedUsd
      } else if ((p.asset_type === 'CEDEAR' || isArUsdBroker(p.broker)) && !isCrypto(p.asset) && !isFciSym(p.asset) && p.price_override == null) {
        // Instrumento BYMA en broker USD (CEDEAR o acción AR en sub-broker '·USD'):
        // se valúa por su precio LOCAL .BA (ARS) ÷ MEP, igual que computeBrokerValue /
        // la Cartera. Sin esta rama caía al else y usaba prices[US] → GOOGL daba ~3× /
        // +157% en vez de su valor real. mkt y costo comparados en USD (misma unidad).
        // El FCI-USD NO entra: su precio es el NAV en USD (va al else, sin ÷MEP).
        const priceArs = prices[priceSymbol(p.asset, true, p.asset_type)]
        if (priceArs != null) {
          const mktUsd = (priceArs * (p.quantity || 0)) / tcCedear
          valueUsd = trustMktValue(mktUsd, realCost, p.asset_type, false) ? mktUsd : realCost
          pnlUsd = valueUsd - realCost
        }
      } else {
        // Key normalizada primero (BRK.B → 'BRK-B', la que el fetch pide), fallback
        // a la cruda (last-known del cron). CEDEAR solo llega acá con override.
        const price = p.price_override ?? prices[priceSymbol(p.asset, false, p.asset_type)] ?? prices[p.asset]
        // Cripto de una cuenta EN PESOS → escala valor Y costo al dólar cripto.
        // Factor 1 si la cuenta está en dólares (no hubo pesos que convertir), si no
        // es cripto, si es exchange, si tiene override o si falta el rate.
        const isExch = exchangeBrokers.has(p.broker)
        const f = cryptoBrokerFactor(p.asset, isExch, p.price_override != null, tcCripto, tcCedear, isARS ? 'ARS' : 'USD')
        if (price != null) {
          // Guard anti-distorsión: mkt y costo escalados por el MISMO factor f
          // (misma unidad) → el ratio es invariante; ×100 cae a costo, pnl 0.
          const mkt = price * (p.quantity || 0) * f
          const cost = realCost * f
          valueUsd = trustMktValue(mkt, cost, p.asset_type, p.price_override != null) ? mkt : cost
          pnlUsd = valueUsd - cost
        }
      }
      const isExchForPct = exchangeBrokers.has(p.broker)
      const fForPct = isARS ? 1 : cryptoBrokerFactor(p.asset, isExchForPct, p.price_override != null, tcCripto, tcCedear, 'USD')
      // costInUsd en broker ARS (lote USD en Balanz): el costo YA está en USD → sin
      // ÷blue, va antes que isARS (que sí divide por blue y colapsaría el denominador
      // del %). Gateado a broker ARS: una acción US genuina en broker USD cae al último
      // else → realCost * fForPct (fForPct=1 no-cripto) = realCost, ya en USD.
      const invForPct = cripto ? cripto.investedUsd : isARS && costInUsd(p) ? realCost : isARS ? realCost / tcValuacion : costInPesos(p) ? realCost / tcCedear : realCost * fForPct
      const pnlPct = pnlUsd != null && invForPct > 0 ? pnlUsd / invForPct : null
      return {
        asset: p.asset, value_usd: valueUsd, pnl_usd: pnlUsd, pnl_pct: pnlPct,
        // Campos de CLASIFICACIÓN (no de valuación): los consume la torta de
        // distribución vía assetClass/assetSector. El broker decide si el ticker
        // es un CEDEAR o la acción US; asset_type es la señal del importador.
        asset_type: p.asset_type, broker: p.broker, is_cash: p.is_cash,
      }
    })
    // Cinturón anti-inconsistencia (dev-only): alerta si alguna fila no cierra
    // (value/pnl vs %) o huele a inflado — caza la clase GOOGL/bono automáticamente.
    auditPositions(rows, 'Dashboard.positionsForInsight')
    return rows
  }, [positions, prices, tcValuacion, arsBrokerNames, exchangeBrokers, tcCripto, tcCedear])

  // Cash valuado, para la torta de distribución. Va aparte de positionsForInsight
  // a propósito: esa memo es la ruta auditada (auditPositions) y filtra el cash
  // por diseño. Pero una torta que omite el efectivo miente — si tenés 40% en
  // cash, ése es el dato más importante de tu asignación.
  // FX: pesos → USD por el dólar-MEP (tcCedear), NO por el blue. Espeja la rama
  // de cash de computeBrokerValue, que ya unificó cash y tenencias al MEP.
  const cashForComposition = useMemo(() => {
    return positions.filter(p => p.is_cash).map(p => ({
      asset: p.asset,
      broker: p.broker,
      is_cash: 1,
      asset_type: p.asset_type,
      value_usd: arsBrokerNames.has(p.broker)
        ? (p.invested || 0) / tcCedear
        : (p.invested || 0),
    }))
  }, [positions, arsBrokerNames, tcCedear])

  // ── Distribución: los dos ejes de la torta ────────────────────────────────
  // Los plazos fijos viven en otra tabla (no son posiciones) pero SÍ son parte
  // del patrimonio del hero — entran como porción sintética para que la torta
  // sume el mismo total que el número de arriba.
  const positionsForComposition = useMemo(
    () => [...positionsForInsight, ...cashForComposition],
    [positionsForInsight, cashForComposition],
  )
  const classBreakdown = useMemo(
    () => computeClassBreakdown(positionsForComposition, brokers,
      pf.valueUsd > 0 ? [{ key: 'plazo_fijo', value: pf.valueUsd, pnl: { total: pf.pnlUsd, cost: pf.investedUsd } }] : [], operations),
    [positionsForComposition, brokers, pf.valueUsd, operations],
  )
  const sectorBreakdown = useMemo(
    () => computeSectorBreakdown(positionsForComposition, brokers,
      pf.valueUsd > 0 ? [{ key: 'renta_fija', value: pf.valueUsd, pnl: { total: pf.pnlUsd, cost: pf.investedUsd } }] : [], operations),
    [positionsForComposition, brokers, pf.valueUsd, operations],
  )
  // El tercer eje: por activo (DistribucionPorActivo, la MISMA tarjeta de
  // Análisis). Misma lista y mismo plazo fijo que las dos de arriba → las tres
  // tortas suman el patrimonio del hero. Reemplaza a la barra top 5, que
  // repartía sólo las tenencias (sin efectivo ni plazo fijo) y daba otro %
  // para el mismo activo que Análisis.
  const assetBreakdown = useMemo(
    () => assetSlicesFromPositions(positionsForComposition, { plazoFijoUsd: pf.valueUsd }),
    [positionsForComposition, pf.valueUsd],
  )
  // Los breakdowns siempre vienen en USD (moneda interna de la valuación); el
  // formateo respeta el toggle global (USD / pesos al dólar de valuación).
  const compFmt = (v) => (currency === 'ARS' ? fmtArs(v * tcValuacion) : fmtUsd(v))

  // `capitalMaximo` va también acá: la frase de arriba del Dashboard y el chip
  // del hero son el MISMO número. Sin esto, cambiarle el denominador a uno
  // solo dejaba dos porcentajes distintos en la misma pantalla.
  const insight = useMemo(() => buildDashboardInsight({ totalValue, netDeposited, capitalMaximo, positions: positionsForInsight, resultado }), [totalValue, netDeposited, capitalMaximo, positionsForInsight, resultado])

  // Cobertura de precios: fracción del cost basis (lo que se cotiza, pesado en USD por el motor)
  // que tiene un precio real. Es el guard contra snapshots subvaluados: si
  // yfinance devolvió null para varias posiciones (caen a costo), la cobertura
  // baja y NO snapshoteamos — un snapshot con precios a medio cargar rompe la
  // variación diaria del día siguiente (parece una ganancia/pérdida falsa).
  // Un activo ilíquido chico (bono) no mueve la aguja; una caída masiva sí.
  // La regla es coberturaDePrecios (utils/valuation), la misma que usa Métricas.
  // Al MEP, como todo lo que se guarda: mirando en CCL, pesar al CCL podía dar
  // 95,1 % acá y 94,9 % en el resumen mensual para la misma cartera.
  const priceCoverage = useMemo(
    () => coberturaDePrecios(positions, prices, brokers, { tcValuacion: tcMep, tcCedear: tcMep, tcCripto }),
    [positions, prices, brokers, tcMep, tcCripto],
  )


  // ── Snapshot 1×/day (solo con cobertura de precios alta) ────────────────────
  useEffect(() => {
    if (loading || !lastUpdated || totalValuePositions <= 0) return
    // La serie histórica de snapshots vive en MEP (decisión de scope: el toggle
    // MEP/CCL es sólo display LIVE). Si el user está viendo en CCL, NO persistimos
    // este total (sería CCL-flavored y mezclaría rates en la curva); el cron del
    // backend igual snapshotea en MEP. Default (MEP) → escribe igual que siempre.
    if (valuationDollar !== 'mep') return
    // Con precios (≥ 95 % del costo): sePuedeGuardar (utils/guardarValuacion).
    // Comparación robusta: NaN/no-finito NO pasa (NaN >= x es false → no escribe).
    if (!sePuedeGuardar({ cobertura: priceCoverage })) return
    const today = hoyISO()
    // Los datos son de `duenoDatos`: si la pestaña ya está en otra cuenta, la
    // foto NO se manda (el pedido saldría a nombre de la cuenta nueva con los
    // números de la anterior) ni se marca. «Ya guardé la de hoy» es de la
    // persona Y de la cuenta (utils/guardarValuacion).
    if (!sigueSiendoDe(duenoDatos) || yaSeGuardoLaFotoDeHoy(duenoDatos, today)) return
    // Snapshots positions-only (sin PF) → la historia/gráfico/daily se mantienen
    // consistentes; el PF solo entra en las métricas estáticas del titular.
    // Sale por utils/enviosConDueno, que vuelve a mirar el dueño justo antes.
    enviarDe(ENVIOS.fotoDelDia, duenoDatos, { total_value: totalValuePositions, total_invested: totalCostBasisPositions, net_deposited: netDepositedPositions })
      .then(() => marcarFotoDeHoy(duenoDatos, today))
      .catch((e) => {
        // Un 5xx marca el día IGUAL. Antes el catch se tragaba el error sin
        // marcar, así que mientras el backend fallara esto se reintentaba en
        // CADA carga del Dashboard — que es la pantalla de inicio de todos los
        // usuarios. El 12/08, con el disco lleno, eso convirtió una falla del
        // servidor en una tormenta de escrituras contra la base que ya no podía
        // escribir: cada reintento era otro POST que fallaba y (por el bug de
        // conexiones sin cerrar) podía dejar el lock tomado 15s más.
        //
        // El snapshot es oportunista: si hoy no salió, mañana sale, y el cron
        // del backend snapshotea igual. Reintentar sin techo nunca valió lo que
        // costaba. Un 4xx tampoco se reintenta: no se va a arreglar solo.
        if (e?.status >= 400) marcarFotoDeHoy(duenoDatos, today)
      })
  }, [loading, lastUpdated, totalValuePositions, totalCostBasisPositions, netDepositedPositions, priceCoverage, valuationDollar])

  // ── Sync pnl_unrealized for current month ───────────────────────────────────
  useEffect(() => {
    if (loading || !lastUpdated || totalValue <= 0) return
    // Con precios (guardarPnlNoRealizado aplica la regla). Y AL MEP, mires el
    // dólar que mires: el campo guardado vive al MEP y ningún proceso del
    // servidor lo escribe — si se salteara en CCL, quien mira siempre en CCL
    // quedaba con el mes al costo. Los TC de acá abajo son los del MEP.
    if (!sePuedeGuardar({ cobertura: priceCoverage })) return
    const tcValuacionMep = tcMep, tcCedearMep = tcMep
    const filas = []

    let globalPnlUsd = 0
    brokers.forEach(b => {
      const bpos = positions.filter(p => p.broker === b.name)
      let pnlForBroker = 0
      let pnlForGlobal = 0

      if (b.currency === 'ARS') {
        let pnlArs = 0
        let pnlUsdDirect = 0   // P&L de lotes de COSTO EN USD (ya en dólares, sin ÷blue)
        for (const p of bpos) {
          if (p.is_cash) continue
          // Espejo de computeBrokerValue: lote de COSTO EN DÓLARES (bono/ON/FCI-USD,
          // o CEDEAR comprado en dólar-MEP → currency='USD') en un broker ARS. El
          // costo YA está en USD → su P&L es directo en USD (usdLotValue ya clampea),
          // NO entra a pnlArs (que se divide por el blue). Sin esto, el costo USD se
          // trataba como pesos y /tcValuacion lo colapsaba → el pnl_unrealized (y el
          // capital_final del mes → el punto de la curva) quedaba mal.
          if (costInUsd(p)) {
            const { investedUsd, valueUsd } = usdLotValue(p, prices, tcCedearMep)
            pnlUsdDirect += valueUsd - investedUsd
            continue
          }
          // Lo mismo para la CRIPTO comprada en dólares (costInUsd la excluye): su
          // P&L ya está en dólares. Antes caía abajo, el guard descartaba el precio
          // y el lote aportaba 0 al pnl_unrealized del mes.
          if (cryptoCostInUsd(p)) {
            const { investedUsd, valueUsd } = cryptoUsdLotValue(p, prices, { cedearRate: tcCedearMep, tcCripto, isExchange: b.is_exchange })
            pnlUsdDirect += valueUsd - investedUsd
            continue
          }
          const priceArs = p.price_override ?? prices[priceSymbol(p.asset, true)]
          if (priceArs == null) continue
          // Cost basis ARS = invested + commissions (ambos en pesos para broker ARS)
          const costArs = (p.invested || 0) + (p.commissions || 0)
          // Guard anti-distorsión: mkt vs costo en la MISMA moneda (ARS). Un bono
          // per-100 leído per-1 (×100) cae a costo → P&L de esa posición = 0.
          const mktArs = priceArs * (p.quantity || 0)
          const valArs = trustMktValue(mktArs, costArs, p.asset_type, p.price_override != null) ? mktArs : costArs
          pnlArs += valArs - costArs
          // FX-phantom fix: ambos lados al blue actual → P&L USD == P&L ARS / tcValuacionMep
          // Sin esto, los pesos quietos generaban "ganancia/pérdida fantasma" por
          // movimientos del blue aunque el activo no se hubiera movido.
        }
        pnlForBroker = pnlArs / tcValuacionMep + pnlUsdDirect
        pnlForGlobal = pnlForBroker
      } else {
        for (const p of bpos) {
          if (p.is_cash) continue
          // Lote en PESOS en cuenta USD: costo Y valor a USD por el dólar-MEP
          // (.BA ÷ tcCedearMep). NO contar pesos como dólares. Sin precio,
          // pesoLotUsd da valueUsd=investedUsd → pnl 0 (igual que el continue US).
          if (costInPesos(p)) {
            const { investedUsd, valueUsd } = pesoLotUsd(p, prices, tcCedearMep)
            // Guard anti-distorsión: mkt vs costo en USD (misma unidad); si no
            // confiamos, cae a costo → P&L 0.
            const v = trustMktValue(valueUsd, investedUsd, p.asset_type, p.price_override != null) ? valueUsd : investedUsd
            pnlForBroker += v - investedUsd
            continue
          }
          if ((p.asset_type === 'CEDEAR' || isArUsdBroker(p.broker)) && !isCrypto(p.asset) && !isFciSym(p.asset) && p.price_override == null) {
            // CEDEAR/·USD en broker USD → valor por .BA ÷ MEP (como la Cartera), NO
            // por prices[US]. Sin esta rama el pnl_unrealized (y el capital_final del
            // mes → el punto de la curva) se inflaba con el CEDEAR a precio US (~3×).
            // El FCI-USD NO entra: su precio es el NAV en USD (va al else, sin ÷MEP).
            const priceArs = prices[priceSymbol(p.asset, true, p.asset_type)]
            const costUsd = (p.invested || 0) + (p.commissions || 0)
            if (priceArs != null) {
              const mktUsd = (priceArs * (p.quantity || 0)) / tcCedearMep
              const v = trustMktValue(mktUsd, costUsd, p.asset_type, false) ? mktUsd : costUsd
              pnlForBroker += v - costUsd
            }
            continue
          }
          // Key normalizada primero (BRK.B → 'BRK-B'), fallback a la cruda —
          // mismo criterio que computeBrokerValue; sin esto el lote quedaba
          // fuera del pnl_unrealized con el precio ya en memoria.
          const price = p.price_override ?? prices[priceSymbol(p.asset, false, p.asset_type)] ?? prices[p.asset]
          if (price == null) continue
          // Crypto en broker NO-exchange → escala valor Y costo al dólar cripto
          // (factor 1 si no es crypto / es exchange / tiene override / falta rate),
          // así el P&L queda honesto (ambos lados al mismo dólar).
          const f = cryptoBrokerFactor(p.asset, b.is_exchange, p.price_override != null, tcCripto, tcCedearMep, b.currency)
          // Cost basis USD = invested + commissions
          const costUsd = (p.invested || 0) + (p.commissions || 0)
          // Guard anti-distorsión: mkt y costo escalados por el MISMO factor f
          // (ratio invariante). ×100 cae a costo → P&L 0.
          const mkt = price * (p.quantity || 0) * f
          const cost = costUsd * f
          const val = trustMktValue(mkt, cost, p.asset_type, p.price_override != null) ? mkt : cost
          pnlForBroker += val - cost
        }
        pnlForGlobal = pnlForBroker
      }

      globalPnlUsd += pnlForGlobal
      filas.push({ broker: b.name, pnl: pnlForBroker })
    })
    filas.push({ broker: 'global', pnl: globalPnlUsd })
    // Con el dueño de los datos: si otra pestaña cambió de cuenta, no sale.
    guardarPnlNoRealizado(duenoDatos, filas, { cobertura: priceCoverage, valuationDollar })
  }, [loading, lastUpdated]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Portfolio evolution series (depends on range) ───────────────────────────
  const rangeDays = RANGES.find(r => r.id === range)?.days
  const evoSeries = useMemo(() => {
    // Sin precios cargados el valor vivo sale al COSTO (computeBrokerValue cae a
    // costo sin precio): la punta de la curva y el chip esperan a `lastUpdated`.
    const vivo = lastUpdated && valorFotos > 0 ? valorFotos : null
    return buildPortfolioValueSeries(snapshots, rangeDays ?? null, vivo, netDepositedPositions)
  }, [snapshots, rangeDays, lastUpdated, valorFotos, netDepositedPositions])

  // Audit fix C1 (2026-05-31): cuando el toggle global está en ARS,
  // convertimos CADA punto usando el dólar elegido de su fecha (ver convertSeriesToArs).
  // Antes el Y-axis usaba tcValuacion actual y el tooltip usaba FX histórico
  // → inconsistencia visible. Ahora la DATA está convertida ANTES de pasar
  // al chart, así axis + tooltip muestran el mismo número.
  // En USD view, pasamos el evoSeries tal cual (sin conversión).
  // Helper `convertSeriesToArs` es testeable como función pura.
  const evoSeriesDisplay = useMemo(() => {
    if (currency !== 'ARS') return evoSeries
    // La línea de lo aportado, a los pesos que se pusieron (la misma regla que
    // el "Capital aportado" de arriba); el valor, al dólar de cada foto.
    const aportadoArs = aportadoEnPesosAl({ monthly, brokers, dolarMes, tcEnFecha, tcHoy: tcValuacion })
    // El punto de hoy va al MEP de HOY: el valor vivo está medido al MEP
    // (`valorAlMep`), así que × el MEP de hoy son sus pesos. Los anteriores, al
    // dólar elegido de su fecha (MEP).
    const hoy = hoyISO()
    const dolarDe = (d) => (d >= hoy ? tcMep : getHistoricalFx(d))
    return convertSeriesToArs(evoSeries, dolarDe, aportadoArs)
  }, [evoSeries, currency, getHistoricalFx, monthly, brokers, dolarMes, tcEnFecha, tcValuacion, tcMep])

  // For chart Y-axis nice domain — usa evoSeriesDisplay para que el dominio
  // refleje los valores realmente graficados (ARS o USD según toggle).
  const chartMin = useMemo(() => {
    if (evoSeriesDisplay.length === 0) return 0
    return Math.min(...evoSeriesDisplay.map(p => Math.min(p.valueUsd, p.netDeposited)))
  }, [evoSeriesDisplay])
  const chartMax = useMemo(() => {
    if (evoSeriesDisplay.length === 0) return 0
    return Math.max(...evoSeriesDisplay.map(p => Math.max(p.valueUsd, p.netDeposited)))
  }, [evoSeriesDisplay])

  // El gráfico se dibuja cuando llegás a él, no al cargar la página: montado
  // antes, la línea se dibujaba fuera de la vista. `graficoVisto` remonta el
  // AreaChart (key) para que recharts corra su animación de entrada entonces.
  const [refGrafico, graficoVisto] = useAlVerse()
  // La punta late sólo si ES el valor de ahora: con los precios cargados,
  // buildPortfolioValueSeries reemplaza el último punto por el vivo, fechado
  // hoy. Sin precios la punta es una foto guardada y no late.
  const puntaViva = puntaEsDeAhora(evoSeriesDisplay, !!(lastUpdated && valorFotos > 0), hoyISO())

  // Chip del rango: Δ(Total Return) ajustado por flujos, con el MISMO motor que
  // "Hoy" y "Este mes" (ver rendimientoDelRango). Antes restaba las puntas de la
  // curva: terminaba en la foto guardada de hoy en vez del valor vivo y abría en
  // un punto de cualquier antigüedad. En la demo publicó −64,9 % "en el mes" al
  // lado de una cartera que ganaba.
  // Espera a los precios (`lastUpdated`): sin ellos el valor vivo es el COSTO y
  // el chip saltaba de −10 % a +2 % mientras cargaba. MAX = "Ganancia total".
  const periodChange = useMemo(
    () => (lastUpdated && valorFotos > 0
      ? rendimientoDelRango(snapshots, {
          dias: rangeDays ?? null,
          liveValue: valorFotos,
          liveNetDeposited: netDepositedPositions,
          gananciaTotal: (totalValue > 0 && netDeposited > 0) ? { usd: totalReturnUsd, pct: totalReturnPct } : null,
        })
      : null),
    [snapshots, rangeDays, lastUpdated, valorFotos, netDepositedPositions, totalValue, netDeposited, totalReturnUsd, totalReturnPct],
  )

  // ── Variación reciente (cuadro diaria + mensual) ────────────────────────────
  // Δ(Total Return) cashflow-adjusted — mismo criterio que el P&L Día del Home.
  // Diaria = vs el último cierre; mensual = month-to-date (desde el cierre del
  // mes pasado). Excluye depósitos/retiros. Ver computeReturnDelta.
  // Guard: hasta que los precios live no llegaron, totalValue puede ser 0 y la
  // variación mostraría una pérdida falsa enorme. Esperamos a tener valor real.
  const dailyVar = useMemo(
    () => (valorFotos > 0 ? computeDailyPnl(snapshots, { liveValue: valorFotos, liveNetDeposited: netDepositedPositions }) : null),
    [snapshots, valorFotos, netDepositedPositions],
  )
  // El mapa de tu cartera: EL mismo del Panorama de Análisis técnico (uno solo,
  // 30/10), con las mismas filas de Tu lista (peso y tendencia del servidor).
  const listaTecnica = useListaTecnica()
  const filasDelMapa = useMemo(
    () => (listaTecnica.cargando || listaTecnica.error ? [] : filasDeLaLista(listaTecnica)),
    [listaTecnica.cargando, listaTecnica.error, listaTecnica.tenencias, listaTecnica.seguidos, listaTecnica.indice])
  const sinLecturaDelMapa = useMemo(() => sinLecturaDe(listaTecnica.sinMedir), [listaTecnica.sinMedir])
  const monthlyVar = useMemo(() => {
    if (!(valorFotos > 0)) return null
    const d = new Date()
    const monthStart = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
    return computeReturnDelta(snapshots, { liveValue: valorFotos, liveNetDeposited: netDepositedPositions, sinceDate: monthStart })
  }, [snapshots, valorFotos, netDepositedPositions])
  // ¿Por qué no hay número? Sólo se arma cuando efectivamente no lo hay: si
  // `monthlyVar`/`dailyVar` salieron, esto queda null y no se muestra nada.
  const sinMedicion = useMemo(
    () => ((dailyVar || monthlyVar) ? null : diagnosticoSinMedicion(snapshots)),
    [snapshots, dailyVar, monthlyVar],
  )
  // Realizado del MES en curso (flujo limpio: ventas cerradas + dividendos del mes).
  // Subdato del cuadro mensual — el único split realizado/no-realizado que aporta.
  // En pesos es el MISMO que el KPI «P&L realizado» (las ventas en pesos con sus pesos de verdad
  // y sólo el resto al dólar de hoy): con `pnl_realized × dólar`, la tarjeta del mes decía
  // «realizado +$15.000» al lado de un KPI que decía +$240.000. Ya está en la moneda que se mira.
  const realizedThisMonth = useMemo(() => {
    const d = new Date()
    return realizadoGlobalDelMes(monthly, { year: d.getFullYear(), month: d.getMonth() + 1, moneda: currency, fx: tcValuacion })
  }, [monthly, currency, tcValuacion])

  // Rendimiento acumulado (desde el inicio). Mismo número que el hero "Ganancia
  // total" y el KPI "Resultado total"; acá lo mostramos también por horizonte.
  // ⚠️ `totalVar` NO se renderiza en ninguna card: su único uso es decidir si
  // la sección "Rendimiento" aparece (ver el `&&` más abajo). Aflojarle la
  // condición a `totalValue > 0` hacía aparecer la sección VACÍA —título y
  // tooltip sin una sola card— para quien tiene el aportado en cero o negativo
  // y todavía no tiene serie. Queda como estaba.
  const totalVar = (totalValue > 0 && netDeposited > 0)
    ? { usd: totalReturnUsd, pct: totalReturnPct }
    : null

  // Rendimiento anual (CAGR time-weighted, Modified Dietz) — reusa el mismo
  // cálculo que la card de Insights. En USD, comparable con plazo fijo / S&P.
  // Guard: <3 meses de historial no se muestra (anualizar un período corto
  // amplifica ruido; ver doc de computeCAGR).
  const cagrVar = useMemo(() => {
    // El motor manda. `cagr` sólo viene cuando la ventana llega a medio año; si no,
    // se muestra el ACUMULADO del período con la ventana al lado, que es verdadero.
    if (rendHist) {
      // ⚠️ `/100`: el endpoint devuelve PORCENTAJE (16.66 = +16,66 %) y `VarCell`
      // pinta con `pctSigned`, que multiplica por 100 — o sea espera FRACCIÓN.
      // Sin esto la card mostraba "−52,0 %" donde el dato era −0,52 %.
      if (rendHist.cagr != null) {
        return { pct: rendHist.cagr / 100, months: rendHist.months, anual: true }
      }
      if (rendHist.total_return_pct != null) {
        return { pct: rendHist.total_return_pct / 100, months: rendHist.months,
                 dias: rendHist.dias, anual: false }
      }
      return null
    }
    return null
  }, [rendHist])



  if (loading || !fdhALaVista) return <DashboardSkeleton />

  // El Dashboard pide los precios UNA vez, al abrir: el cartel dice de cuándo
  // son y no promete que se actualizan, y su punto no late (antes latía
  // siempre, al lado de un dato que nadie volvía a pedir).
  // Sin ningún precio en la respuesta (proveedor caído) no hay "Precios de
  // hace…": la misma regla que Cartera (hayPrecios).
  // Mientras viajan los primeros precios, «Buscando precios…» en el MISMO lugar
  // (como Cartera del celular): el renglón existe desde el primer cuadro y no
  // empuja la pantalla al llegar (CLS, auditoría 16/11/2026). Si después no
  // llega ningún precio, el renglón se va: es el caso raro, no el de todos los días.
  const meta = (lastUpdated && hayPrecios(prices)) || (pidiendoPrecios && !lastUpdated)
    ? (
      <span className="inline-flex items-center gap-2 flex-wrap">
        {sesionFdh && <EstadoSesion datos={fdh} />}
        <PreciosEnVivo actualizado={lastUpdated} actualizando={pidiendoPrecios} />
      </span>
    )
    : null

  // Helper: convierte USD → moneda activa para mostrar.
  // Para ARS multiplica por tcValuacion actual (snapshot). No es histórico — los
  // valores de snapshot se ven al FX de hoy. Lo aclaramos en el hero.
  //
  // «Ocultar saldos» vive en estos formateadores y no tarjeta por tarjeta: todo
  // lo que formatean es plata tuya. Antes cada tarjeta tenía que acordarse
  // (`oculto={hidden}`, <PrivacyMask>) y las que no se acordaron —Rendimiento
  // «Hoy/Este mes», las tres tortas, Principales posiciones— mostraban los
  // montos con el ojito prendido (30/10). Los % no pasan por acá.
  const fmt = (usdValue) => {
    if (usdValue == null) return '—'
    if (hidden) return OCULTO
    return currency === 'ARS'
      ? fmtArs(usdValue * tcValuacion)
      : fmtUsd(usdValue)
  }
  const sign = (v) => v == null ? '' : (v >= 0 ? '+' : '−')
  const fmtSigned = (usdValue) => {
    if (usdValue == null) return '—'
    if (hidden) return OCULTO
    return currency === 'ARS'
      ? `${sign(usdValue)}ARS ${ars(Math.abs(usdValue * tcValuacion))}`
      : `${sign(usdValue)}USD ${usd(Math.abs(usdValue))}`
  }
  // Valores que YA vienen en la moneda de display (los convertimos nosotros con
  // el dólar de su fecha, o son pesos guardados) — no vuelven a multiplicar.
  const fmtDirect = (v) => {
    if (v == null) return '—'
    if (hidden) return OCULTO
    return currency === 'ARS' ? fmtArs(v) : fmtUsd(v)
  }
  // Igual que fmtSigned pero para valores que YA vienen en la moneda de display
  // (los que convertimos nosotros con FX histórico) — no vuelve a multiplicar.
  const fmtSignedDirect = (v) => {
    if (v == null) return '—'
    if (hidden) return OCULTO
    return currency === 'ARS'
      ? `${sign(v)}ARS ${ars(Math.abs(v))}`
      : `${sign(v)}USD ${usd(Math.abs(v))}`
  }

  // El chip pegado al gráfico. En "Máx" ES la "Ganancia total" del título, y en
  // pesos tiene que decir lo mismo que el título (lo aportado a los pesos que se
  // pusieron), no la ganancia en dólares × el dólar de hoy. `periodChange` sigue
  // en dólares: es lo que va a la IA, que recibe dólares y lo sabe.
  const chipRango = periodChange && (rangeDays > 0
    ? { texto: fmtSigned(periodChange.usd), pct: periodChange.pct, positivo: periodChange.usd >= 0 }
    : { texto: fmtSignedDirect(resultado.ganancia), pct: resultado.pct, positivo: resultado.ganancia >= 0 })

  return (
    <div className="page-shell">
      <RecalculoDeCartera cobro={recalculo.cobro} recalculando={recalculo.recalculando}
        total={portfolioTotal} formato={fmt} oculto={hidden} />
      <PageHeader
        eyebrow="Dashboard"
        title="Estado de la cartera"
        meta={meta}
        action={
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={togglePrivacy}
              className="flex items-center gap-1 text-xs text-ink-3 hover:text-ink-0 px-2 py-1.5 rounded-md hover:bg-bg-2 dark:hover:bg-bg-2/40 transition"
              title={hidden ? 'Mostrar saldos' : 'Ocultar saldos'}
            >
              {hidden ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
            {/* Analizar — abre el drawer con análisis IA contextual */}
            <AnalyzeButton
              screen="dashboard"
              // Las cifras de rendimiento que esta pantalla tiene a la vista, tal
              // cual las calculó: sin esto el análisis usaba un "30 días" propio
              // que no era el de ninguna card. Ver utils/rendimientoAi.js.
              params={{
                period: '30d',
                hoy: rendimientoParaIa(dailyVar),
                este_mes: rendimientoParaIa(monthlyVar),
                rango: range,
                rendimiento: rendimientoParaIa(periodChange),
                moneda: currency,
              }}
              subtitle="Estado de tu cartera"
            />
            {/* Export consolidado: todos los movimientos (compras, ventas,
                depósitos, retiros, dividendos, intereses) en una sola CSV.
                Pensado para "mandárselo al contador" — gated Pro. */}
            <ExportCsvButton
              resource="transactions"
              label="Exportar todo"
              source="dashboard_header"
              variant="compact"
            />
            {/* El selector de moneda salió de acá: es global y vive en el
                shell (sidebar en escritorio, barra superior en mobile), así
                está en el mismo lugar en todas las páginas. State compartido y
                persistido en localStorage — ver CurrencySwitcher.jsx. */}
          </div>
        }
      />

      {/* Banner descubrimiento IA — primer load por usuario */}
      <AIDiscoveryBanner />

      {positions.filter(p => !p.is_cash).length === 0 && !loading && (
        <Card className="mb-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="flex-1">
              <h2 className="font-semibold text-ink-0 mb-1">
                Empezá importando tu historial
              </h2>
              <p className="text-sm text-ink-2">
                Subí un CSV con tus operaciones. Reconstruimos tu cartera en segundos — vas a poder revisar fila por fila antes de guardar.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              {/* CTA principal — usa rendi-pos como verde de marca/CTA. Abre la
                  ventana de carga directo (antes dejaba en Configuración y había
                  que buscar «Importar CSV» ahí adentro). */}
              <Link
                to={rutaParaImportar('dashboard')}
                className="inline-flex items-center justify-center gap-1.5 text-sm bg-rendi-accent text-white hover:bg-rendi-accent/90 px-4 py-2 rounded-sm font-semibold transition"
              >
                <Upload size={14} strokeWidth={1.5} /> Subir mi CSV
              </Link>
              <a
                href="/posiciones"
                className="inline-flex items-center justify-center gap-1.5 text-sm text-ink-2 hover:text-ink-0 dark:hover:text-ink-0 px-3 py-2 transition"
              >
                Cargar manualmente <ArrowRight size={12} strokeWidth={1.5} />
              </a>
            </div>
          </div>
        </Card>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          HERO — la cifra única de la pantalla. Absorbe "Resultado total" (pill),
          el contexto (chips ≈FX / Aportado) y el insight (línea integrada) —
          antes la misma ganancia aparecía 3 veces (hero, banner, KPI strip).
          ══════════════════════════════════════════════════════════════════════ */}
      <div className="mb-6 sm:mb-8 bg-bg-1 border border-line rounded-xl px-5 sm:px-6 py-5">
        <div className="flex items-center gap-1.5 mb-2">
          <p className="text-[12.5px] font-medium text-ink-3">{currency === 'ARS' ? 'Valor actual · ARS' : 'Valor actual · USD'}</p>
          <InfoTooltip size={11} align="left">
            <p className="font-semibold text-ink-0">Valor de mercado de tu cartera</p>
            <p>Suma del cash + posiciones abiertas valuadas a precios actuales del mercado.</p>
            <p className="text-ink-3">
              {currency === 'ARS'
                ? `Conversión USD → ARS al dólar ${valuationDollar === 'ccl' ? 'CCL' : 'MEP'} (${tcValuacion}), el que elegiste para valuar. Los valores históricos no se reconvierten.`
                : `Para brokers ARS, la conversión a USD se hace al dólar ${valuationDollar === 'ccl' ? 'CCL' : 'MEP'} que elegiste.`}
            </p>
          </InfoTooltip>
        </div>
        <div className="text-[30px] sm:text-[34px] leading-none font-semibold text-ink-0 tabular">
          <PrivacyMask><NumeroQueCambia clave="dashboard:total" value={portfolioTotal} format={fmt}
            moneda="USD" listo={metricasListas} desdeCero /></PrivacyMask>
        </div>
        <div className="flex items-center gap-2 flex-wrap mt-3.5 text-[12.5px]">
          <span className={`inline-flex items-center gap-1.5 font-medium tabular rounded-full px-2.5 py-1 ${resultado.ganancia >= 0 ? 'bg-rendi-pos/10 text-rendi-pos' : 'bg-rendi-neg/10 text-rendi-neg'}`}>
            {resultado.ganancia >= 0 ? <TrendingUp size={13} strokeWidth={1.75} /> : <TrendingDown size={13} strokeWidth={1.75} />}
            <span>{resultado.ganancia >= 0 ? 'Ganancia total' : 'Pérdida total'}</span>
            <NumeroQueCambia clave="dashboard:ganancia-total" value={resultado.ganancia} format={fmtSignedDirect}
              moneda={resultado.moneda} listo={metricasListas} oculto={hidden} conDiferencia={false} />
            <span className="opacity-80">· {pctSigned(resultado.pct)}</span>
          </span>
          {!hidden && (
            <span className="inline-flex items-center rounded-full px-2.5 py-1 bg-bg-2 text-ink-2 tabular">
              {currency === 'ARS'
                ? <>≈ {fmtUsd(portfolioTotal)}<span className="text-ink-3 ml-1">al {valuationDollar === 'ccl' ? 'CCL' : 'MEP'} {tcValuacion}</span></>
                : <>≈ {fmtArs(portfolioTotal * tcValuacion)}<span className="text-ink-3 ml-1">al {valuationDollar === 'ccl' ? 'CCL' : 'MEP'} {tcValuacion}</span></>}
            </span>
          )}
          {!hidden && (
            <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 bg-bg-2 text-ink-2 tabular">
              <span className="text-ink-3">Aportado</span>
              <NumeroQueCambia clave="dashboard:aportado-chip" value={resultado.aportado} format={fmtDirect}
                moneda={resultado.moneda} listo={metricasListas} conDiferencia={false} />
            </span>
          )}
          {sesionFdh && (
            <ChipFueraDeHorario impacto={impactoFdh} sesion={sesionFdh} moneda={currency} oculto={hidden}
              monto={currency === 'ARS' ? impactoFdh.total.ars : impactoFdh.total.usd}
              pctFraccion={impactoFdh.total.pct} />
          )}
        </div>
        {sesionFdh && (
          <SiAbrieraAsi sesion={sesionFdh} moneda={currency} oculto={hidden} className="mt-2.5"
            total={currency === 'ARS'
              ? portfolioTotal * tcValuacion + impactoFdh.total.ars
              : portfolioTotal + impactoFdh.total.usd} />
        )}
        {insight && (
          <div className="flex items-center gap-2.5 mt-4 pt-3.5 border-t border-line/60 text-[13px] text-ink-2">
            <span className={`w-[7px] h-[7px] rounded-full flex-shrink-0 ${insight.tone === 'negative' ? 'bg-rendi-neg' : insight.tone === 'positive' ? 'bg-rendi-pos' : 'bg-ink-3'}`} />
            <span>{insight.text}</span>
          </div>
        )}
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          DESGLOSE — de dónde sale la ganancia del hero. Cards con aire (antes:
          strip de celdas con divisor 1px). "Resultado total" ya no se repite —
          vive en el hero; su explicación quedó en el ⓘ del título.
          ══════════════════════════════════════════════════════════════════════ */}
      <div className="mb-3 flex items-center gap-1.5">
        <h3 className="text-[15px] font-semibold text-ink-0 leading-tight">¿De dónde sale la ganancia?</h3>
        <InfoTooltip size={12} align="left">
          <p className="font-medium text-ink-0">Resultado total</p>
          <p>Cuánto vale tu cartera HOY de más (o de menos) respecto a lo que pusiste neto — es el número del hero.</p>
          <p className="text-ink-3 font-mono text-[11px]">= valor actual − capital aportado neto</p>
          {showResto && (
            <>
              <div className="border-t border-line/60 my-1.5" />
              <p className="font-medium text-ink-1">¿Por qué no es igual a realizado + no realizado?</p>
              <p className="text-ink-3">En pesos, parte de la ganancia viene del dólar sobre lo que tenés o pusiste en dólares (ver "Efecto del dólar y otros").</p>
            </>
          )}
          {showGapUsd && (
            <>
              <div className="border-t border-line/60 my-1.5" />
              <p className="font-medium text-ink-1">¿Por qué no es igual a realizado + no realizado?</p>
              <p className="text-ink-3">{gapIsOutflow
                ? 'La cartera vale menos de lo que explican tus flujos y tu P&L. No son retiros: los retiros ya están restados del aportado (ver "Diferencia sin explicar").'
                : 'La cartera tiene plusvalía no clasificada como P&L realizado, típicamente dividendos cobrados o intereses sobre cash (ver "Dividendos e intereses").'}
              </p>
            </>
          )}
        </InfoTooltip>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-8">
        <KpiCell
          label="Capital aportado"
          value={fmtDirect(resultado.aportado)}
          clave="dashboard:aportado" num={resultado.aportado} format={fmtDirect} moneda={resultado.moneda} listo={metricasListas} oculto={hidden}
          sub="depósitos netos"
          infoAlign="left"
          info={
            <>
              <p className="font-medium text-ink-0">Qué es</p>
              <p>Plata que pusiste de tu bolsillo y que sigue invertida.</p>
              <div className="border-t border-line/60 my-1.5" />
              <p className="font-medium text-ink-0">Cómo se calcula</p>
              <p className="text-ink-3 font-mono text-[11px]">= depósitos − retiros (+ saldo inicial si ya tenías plata al empezar)</p>
              <p className="text-ink-3">Si retirás y volvés a depositar lo mismo, no se duplica: solo cuenta el neto que está expuesto al mercado.</p>
              <p className="text-ink-3">En pesos, cada depósito cuenta los pesos que pusiste (los que entraron en dólares, al dólar de ese mes), no lo que valen al dólar de hoy.</p>
            </>
          }
        />
        <KpiCell
          label="P&L realizado"
          value={fmtSignedDirect(realizedPnlDisp)}
          clave="dashboard:realizado" num={realizedPnlDisp} format={fmtSignedDirect} moneda={currency} listo={metricasListas} oculto={hidden}
          tone={realizedPnlDisp >= 0 ? 'pos' : 'neg'}
          sub={realizedNota ? 'operaciones cerradas · en parte convertido' : 'operaciones cerradas'}
          info={
            <>
              <p className="font-medium text-ink-0">Qué es</p>
              <p>Ganancia (o pérdida) que ya está cerrada — ventas concretadas, dividendos cobrados, intereses.</p>
              <div className="border-t border-line/60 my-1.5" />
              <p className="font-medium text-ink-0">Cómo se calcula</p>
              <p className="text-ink-3 font-mono text-[11px]">= suma del P&L de cada venta cerrada (+ dividendos + intereses)</p>
              <p className="text-ink-3">Es plata que ya "tocaste". No cambia con los precios actuales: una vez cerrada la operación, queda fijo.</p>
              {currency === 'ARS' && (
                <>
                  <div className="border-t border-line/60 my-1.5" />
                  <p className="font-medium text-ink-0">En pesos</p>
                  <p className="text-ink-3">Las ventas en pesos suman los pesos reales (lo cobrado menos lo que costó), como los muestra tu broker.{realizedNota ? ` ${realizedNota.charAt(0).toUpperCase() + realizedNota.slice(1)}.` : ''}</p>
                </>
              )}
            </>
          }
        />
        <KpiCell
          label="P&L no realizado"
          value={fmtSignedDirect(noRealizado.monto)}
          clave="dashboard:no-realizado" num={noRealizado.monto} format={fmtSignedDirect} moneda={currency} listo={metricasListas} oculto={hidden}
          tone={noRealizado.monto >= 0 ? 'pos' : 'neg'}
          sub={`${pctSigned(noRealizado.pct)} sobre costo`}
          info={
            <>
              <p className="font-medium text-ink-0">Qué es</p>
              <p>Ganancia "en papel" de las posiciones que tenés abiertas hoy — lo que pasaría si vendieras ahora.</p>
              <div className="border-t border-line/60 my-1.5" />
              <p className="font-medium text-ink-0">Cómo se calcula</p>
              <p className="text-ink-3 font-mono text-[11px]">= valor actual − costo de compra</p>
              <p className="text-ink-3">Cambia todos los días con los precios del mercado: vale lo que vale HOY, no lo que valía cuando compraste. Sólo se convierte en realizado cuando vendés. El % es sobre el costo de compra.</p>
            </>
          }
        />
        {showResto && (
          <KpiCell
            label="Efecto del dólar y otros"
            value={fmtSignedDirect(restoArs)}
            clave="dashboard:resto-en-pesos" num={restoArs} format={fmtSignedDirect} moneda="ARS" listo={metricasListas} oculto={hidden}
            tone={restoArs >= 0 ? 'pos' : 'neg'}
            sub={restoArs >= 0 ? 'suma a la ganancia en pesos' : 'resta a la ganancia en pesos'}
            info={
              <>
                <p className="font-medium text-ink-0">Qué es</p>
                <p>La parte de tu ganancia en pesos que no explican el P&L realizado ni el no realizado. Sólo aparece mirando en pesos.</p>
                <div className="border-t border-line/60 my-1.5" />
                <p className="font-medium text-ink-0">Cómo se calcula</p>
                <p className="text-ink-3 tabular text-[11px]">= ganancia total − (realizado + no realizado)</p>
                <div className="border-t border-line/60 my-1.5" />
                <p className="font-medium text-ink-0">Qué suele haber adentro</p>
                <p className="text-ink-3">La suba (o baja) del dólar sobre la plata que tenés o pusiste en dólares: lo aportado cuenta el dólar del día en que entró y el no realizado, el de hoy.</p>
                <p className="text-ink-3">Tus ventas en dólares (o de lo que compraste en dólares): el P&L realizado las cuenta al dólar de cada fecha, y en pesos de hoy esa ganancia es otra. Las ventas en pesos cuentan sus pesos exactos y no dejan resto.</p>
                <p className="text-ink-3">Dividendos o intereses que no cargaste, o un costo mal cargado.</p>
              </>
            }
          />
        )}
        {showGapUsd && (
          <KpiCell
            label={gapIsOutflow ? 'Diferencia sin explicar' : 'Dividendos e intereses'}
            value={fmt(Math.abs(accountingGap))}
            clave={gapIsOutflow ? 'dashboard:diferencia' : 'dashboard:dividendos-intereses'}
            num={Math.abs(accountingGap)} format={fmt} moneda="USD" listo={metricasListas} oculto={hidden}
            tone={gapIsOutflow ? undefined : 'pos'}
            sub={gapIsOutflow ? 'revisar — no son retiros' : 'no cargados como P&L'}
            info={
              gapIsOutflow ? (
                <>
                  <p className="font-medium text-ink-0">Qué es</p>
                  <p>Tu cartera vale <strong>menos</strong> de lo que explican tus depósitos y tu P&L. Es un descuadre, no una categoría de plata.</p>
                  <div className="border-t border-line/60 my-1.5" />
                  <p className="font-medium text-ink-0">Cómo se calcula</p>
                  <p className="text-ink-3 font-mono text-[11px]">= (realizado + no realizado) − resultado total</p>
                  <p className="text-ink-3">Equivale a: aportado + realizado − costo de lo que tenés hoy.</p>
                  <div className="border-t border-line/60 my-1.5" />
                  <p className="font-medium text-ink-1">No son retiros</p>
                  <p className="text-ink-3">Retirar ganancias da <strong>cero</strong> acá: el retiro ya se resta del capital aportado, así que tu rendimiento no cambia por sacar plata. Antes esta card decía "Ganancias retiradas" y era incorrecto.</p>
                  <div className="border-t border-line/60 my-1.5" />
                  <p className="font-medium text-ink-1">Qué mirar</p>
                  <p className="text-ink-3">Comisiones o impuestos que no quedaron imputados, una venta con el costo mal cargado (infla el realizado), o una tenencia valuada por debajo de su costo.</p>
                </>
              ) : (
                <>
                  <p className="font-medium text-ink-0">Qué es</p>
                  <p>Plata real que está en tu cartera pero <strong>no se cargó como P&L realizado</strong>. Lo más común: <strong>dividendos cobrados</strong> e <strong>intereses sobre cash</strong> del broker.</p>
                  <div className="border-t border-line/60 my-1.5" />
                  <p className="font-medium text-ink-0">Cómo se calcula</p>
                  <p className="text-ink-3 font-mono text-[11px]">= resultado total − (realizado + no realizado)</p>
                  <p className="text-ink-3">Esto cierra el cálculo: lo que tenés HOY = realizado + no realizado + esto.</p>
                  <div className="border-t border-line/60 my-1.5" />
                  <p className="text-ink-3">En casos raros también puede incluir ajustes de splits, ajustes manuales o saldos iniciales mal cargados. Si lo querés ver dentro de "P&L realizado", cargá los dividendos/intereses como entradas mensuales con su valor.</p>
                </>
              )
            }
          />
        )}
      </div>

      {/* ── Rendimiento por horizonte (hoy · mes · total · anual) ──────────────
          Δ(Total Return) cashflow-adjusted (excluye depósitos/retiros), mismo
          criterio que el P&L Día del Home. "Total" es el acumulado desde el
          inicio (mismo número que el hero y el KPI "Resultado total"); "Anual"
          es la CAGR time-weighted (Modified Dietz), comparable con benchmarks.
          El desglose realizado/no-realizado ACUMULADO vive en el KPI strip. */}
      {(dailyVar || monthlyVar || totalVar || cagrVar) && (
        <div className="mb-4">
          <div className="flex items-center gap-1 mb-3">
            <h3 className="text-[15px] font-semibold text-ink-0 leading-tight">Rendimiento</h3>
            <ModoRendimiento valor={modoRend} onChange={setModoRend} className="ml-1" />
            <InfoTooltip size={11} align="left">
              <p className="font-medium text-ink-0">Variación de tus posiciones, sin contar aportes/retiros.</p>
              <p className="text-ink-2 mt-1"><strong className="text-ink-1">Hoy</strong>: vs cierre 23:59 ART. <strong className="text-ink-1">Este mes</strong>: vs cierre del mes anterior. <strong className="text-ink-1">Promedio anual</strong>: el promedio de toda tu historia (CAGR), no lo que va del año.</p>
              <div className="border-t border-line/60 my-1.5" />
              {/* Decía «dólar blue»: la tarjeta valúa al MEP (`valorFotos`). Y la
                  otra respuesta a «cuánto se movió hoy» es «Var. día» de la
                  Cartera (papel por papel, sin el dólar): ver utils/queMideHoy.js. */}
              <p className="text-ink-3">{QUE_MIDE_EN_DOLARES}</p>
              <p className="text-ink-3 mt-1">{HOY_NO_ES_VAR_DIA}</p>
              {currency === 'ARS' && (
                <p className="text-ink-3 mt-1">En pesos, el «realizado» que aparece bajo «Este mes» es el de tus ventas en pesos (lo que cobraste menos lo que pagaste, como lo ve tu broker); si vendiste o compraste en dólares, esas operaciones van al dólar de cada fecha. El monto de la tarjeta, en cambio, está medido en dólares y pasado al dólar de hoy, así que pueden no coincidir.</p>
              )}
            </InfoTooltip>
          </div>
          {/* Cards compactas con el % como protagonista (Hoy / Este mes / Anual),
              mismo lenguaje que el desglose de arriba. */}
          {/* Cuatro horizontes, todos del mismo tamaño y en orden temporal: lo
              corto, el mes, EL AÑO y el promedio de toda la historia. Antes el año
              vivía en una card suelta debajo, con dos tamaños distintos de bloque
              de rendimiento en la misma pantalla. */}
          <div className="grid grid-cols-2 sm:grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-3 max-w-4xl items-stretch">
            {[
              // ⚠️ LA CARD QUE FALTA TIENE QUE DECIR QUE FALTA. El bloque explicativo
              // de más abajo sólo aparece cuando NO hay NI diaria NI mensual; con una
              // de las dos presente, la otra simplemente DESAPARECÍA. En la cuenta de
              // prueba pasaba exacto: con la última foto de hace 17 días había "Hoy"
              // (rotulado "Últimos 17 días") y "Este mes" no estaba — ni el número ni
              // el motivo, un hueco donde el usuario esperaba un dato. El mismo
              // razonamiento que ya se aplicó al caso de las dos juntas.
              dailyVar
                ? {
                    key: 'd',
                    label: dailyVar.dayDiff === 1 ? 'Hoy' : `Últimos ${dailyVar.dayDiff} días`,
                    data: dailyVar,
                    // Qué mide (Nico, 03/12, «Camino 1»): en dólares desde la foto
                    // de anoche, con el dólar adentro. «Var. día» de la Cartera
                    // mide papel por papel y puede dar distinto.
                    note: enDolaresDesde(dailyVar, currency),
                    extra: sesionFdh && (
                      <LineaBroker sesion={sesionFdh} oculto={hidden} moneda={currency}
                        monto={currency === 'ARS' ? impactoFdh.total.ars : impactoFdh.total.usd}
                        pctFraccion={impactoFdh.total.pct} />
                    ),
                  }
                : { key: 'd', label: 'Hoy', vacio: 'falta el cierre de la rueda anterior' },
              monthlyVar
                ? {
                    key: 'm',
                    label: 'Este mes',
                    data: monthlyVar,
                    note: Math.abs(realizedThisMonth) >= 1 ? `realizado ${fmtSignedDirect(realizedThisMonth)}` : null,
                  }
                : { key: 'm', label: 'Este mes', vacio: 'todavía no hay una foto de este mes' },
              // ⚠️ EL ORDEN ES EL DEL RELOJ: hoy → este mes → este año → toda la
              // historia. `anio: true` no dibuja una VarCell sino la card del año,
              // que trae su propio dato; ponerla fuera del array la mandaba al
              // final, después del promedio de toda la historia.
              { key: 'y', anio: true },
              cagrVar && {
                key: 'a',
                // ⚠️ EL RÓTULO SIGUE AL NÚMERO. Decir "Anual" sobre un acumulado de
                // 44 días es la misma mentira que anualizarlo: el usuario compara
                // ese número contra un plazo fijo anual.
                // ⚠️ "PROMEDIO ANUAL", NO "ANUAL". Este número es la CAGR de toda
                // la historia; al lado, la línea de abajo publica cuánto rindió
                // ESTE año. Dos cards llamadas casi igual que miden cosas
                // distintas se leen como la misma, y el usuario compara la que no
                // era. El cálculo no cambia: cambia el rótulo y la nota.
                label: cagrVar.anual ? 'Promedio anual' : 'Desde que medimos',
                data: cagrVar,
                pctHero: true,
                note: cagrVar.anual
                  ? (cagrVar.months < 12 ? `${cagrVar.months}m · anualizado` : `toda tu historia · ${cagrVar.months} meses`)
                  : `${cagrVar.dias} días · sin anualizar`,
              },
            ].filter(Boolean).map((c) => (
              c.anio ? (
                <YearReturnLine key={c.key} modo={modoRend} />
              ) : c.vacio ? (
                <SinDatoCell key={c.key} label={c.label} motivo={c.vacio} />
              ) : (
                <VarCell
                  key={c.key}
                  label={c.label}
                  data={c.data}
                  note={c.note}
                  extra={c.extra}
                  pctHero={c.pctHero}
                  fmtSigned={fmtSigned}
                />
              )
            ))}
            {/* ⚠️ EL VACÍO TIENE QUE HABLAR. Sin esto, `.filter(Boolean)` hacía
                DESAPARECER las cards "Hoy" y "Este mes" sin decir una palabra: el
                usuario veía un hueco donde antes había un número y no tenía forma
                de saber si se rompió algo, si perdió datos o si no calificaba.
                Son 173 usuarios en la copia de producción. */}
            {sinMedicion && (
              <div className="col-span-2 sm:col-span-4 bg-bg-1 border border-line rounded-xl px-4 py-3.5">
                <div className="text-[12px] text-ink-3 leading-none font-medium">
                  Rendimiento del período
                </div>
                <div className="mt-2 text-[15px] font-medium text-ink-1 leading-snug">
                  Todavía no podemos medirlo
                </div>
                <p className="text-[12px] text-ink-3 mt-1.5 leading-snug">
                  {textoSinMedicion(sinMedicion)}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Acá vivía `BenchmarksLine`, que comparaba toda la historia junta contra
          el S&P: un número que no dice en qué año le ganaste y que para una cuenta
          de cinco años no se puede accionar. Lo reemplazó el año en curso, que
          ahora es una card más de la fila "Rendimiento" de arriba. */}
      <div className="mb-8" />

      {/* ── Mapa de tu cartera ──────────────────────────────────────────────
          El MISMO componente del Panorama de Análisis técnico: un cuadrito
          por activo del tamaño de lo que pesa y del color de su tendencia.
          Sin nada tuyo (cartera vacía), no aparece. */}
      {(listaTecnica.cargando || listaTecnica.error || filasDelMapa.some(f => f.tenes)) && (
        <div className="mb-8">
          <MapaCartera filas={filasDelMapa} cargando={listaTecnica.cargando} error={!!listaTecnica.error}
            hidden={hidden} sinLectura={sinLecturaDelMapa} rutaOtros="/analisis-tecnico?tab=lista" />
        </div>
      )}

      {/* ── Portfolio Evolution chart ────────────────────────────────────────── */}
      <AskAIAbout
        topic="dashboard.evolution"
        subtitle="Evolución de la cartera"
        // Los días salen de RANGES, la misma tabla que usa la curva. La cadena
        // de ternarios que había acá no conocía '1D' ni '1W' (y preguntaba por un
        // '3M' que no existe): con 1D o 1S elegido, la IA recibía 5 años.
        //
        // Y el rendimiento viaja CALCULADO: es el mismo objeto que dibuja el chip
        // (null cuando no muestra número). El servidor lo sacaba restando la
        // curva a secas, y con un depósito en el medio del mes la IA decía
        // "+83 %" al lado de un chip que decía "+1,4 %".
        params={{ period_days: rangeDays ?? 1825, rango: range, rendimiento: rendimientoParaIa(periodChange), moneda: currency }}
        className="mb-8"
        rounded={false}
      >
      <Card>
        <div className="flex items-start justify-between gap-3 flex-wrap mb-5">
          <div>
            <p className="eyebrow mb-1">Evolución</p>
            <div className="flex items-center gap-1.5">
              <h2 className="text-lg font-semibold text-ink-0 leading-tight">Performance de la cartera</h2>
              <InfoTooltip size={12} align="left">
                <p>Línea verde: valor de tu cartera. Línea punteada: capital aportado.</p>
                <p className="text-ink-3 mt-1">El delta de abajo descuenta tus aportes/retiros — refleja solo lo que ganaron tus inversiones.</p>
              </InfoTooltip>
            </div>
            <p className="text-xs text-ink-2 mt-1 max-w-md">
              Rendimiento ajustado por flujos de capital — aportes y retiros se neutralizan para reflejar performance pura.
            </p>
            {periodChange && evoSeries.length >= 2 ? (
              <span className={`inline-flex items-center gap-1.5 mt-3 text-[12.5px] font-medium tabular rounded-full px-2.5 py-1 ${chipRango.positivo ? 'bg-rendi-pos/10 text-rendi-pos' : 'bg-rendi-neg/10 text-rendi-neg'}`}>
                {/* Mismo formato que "Hoy" y "Este mes": sigue la moneda elegida
                    y se tapa con "ocultar saldos". Antes decía "USD" siempre y
                    quedaba a la vista con los saldos ocultos. */}
                <PrivacyMask>{chipRango.texto}</PrivacyMask>
                <span className="opacity-80">· {pctSigned(chipRango.pct)}</span>
                {/* El rótulo es el período MEDIDO: 1D dice cuántos días (como la
                    card "Hoy"); si no hubo un cierre pegado al arranque del rango,
                    dice desde qué fecha se midió. */}
                <span className="text-ink-3 font-normal">{
                  range === '1D' && periodChange.dayDiff > 1 ? `en los últimos ${periodChange.dayDiff} días`
                    : periodChange.desde ? `desde el ${fechaCorta(periodChange.desde)}`
                      : `en ${rangeLabel(range)}`
                }</span>
              </span>
            ) : lastUpdated && (sinMedicion || evoSeries.length >= 2) && (
              /* El chip se borraba sin decir nada — y está pegado al gráfico, que
                 es donde el usuario del caso 452 dedujo solo que algo no cerraba.
                 Con el motor único también falta cuando no hay un cierre fresco
                 al arranque del rango: la curva se dibuja igual, así que el vacío
                 tiene que hablar. */
              <span
                className="inline-flex items-center gap-1.5 mt-3 text-[12.5px] font-medium rounded-full px-2.5 py-1 bg-bg-2 text-ink-2 border border-line/60"
                title="Todavía no hay un cierre de tu cartera medido a precio de mercado con el que comparar."
              >
                Sin rendimiento medible en {rangeLabel(range)}
              </span>
            )}
          </div>
          {/* El selector y el puente van en UN solo hijo del flex a propósito:
              como tercer hermano, el espacio se repartiría en tres y el selector
              dejaría de quedar contra el borde.
              ⚠️ El id de la solapa es '1W'; lo que se VE en el botón es '1S'.
              Comparar contra '1S' compila, no rompe nada y el enlace no aparece
              nunca. Y sólo se ofrece a quien puede entrar: para un usuario Free
              el destino es un candado, y un enlace que promete y no cumple es
              peor que no estar. */}
          <div className="flex flex-col items-end gap-2">
            <div className="flex items-center gap-2">
              {/* Bajar el gráfico como imagen: aportes vs mercado. Espera a los
                  precios (`lastUpdated`): antes el valor vivo es el COSTO y la
                  imagen diría que el mercado no puso nada. */}
              {lastUpdated && evoSeries.length >= 2 && resultado.valor > 0 && (
                <BotonCompartir
                  source="dashboard"
                  etiqueta="Compartir aportes vs mercado"
                  filename="rendi-aportes-vs-mercado.png"
                  buildSpec={({ mostrarMontos, nombre }) => specDeAportes({
                    aportado: resultado.aportado,
                    valor: resultado.valor,
                    ganancia: resultado.ganancia,
                    pct: resultado.pct,
                    // La misma serie que dibuja el gráfico, en la moneda de la vista.
                    serie: evoSeriesDisplay.map(p => ({ ts: Date.parse(p.date), valor: p.valueUsd, aportado: p.netDeposited })),
                    periodo: PERIODO_IMAGEN[range] || rangeLabel(range),
                    fmt: fmtDirect,
                    fmtConSigno: fmtSignedDirect,
                    mostrarMontos,
                    nombre,
                  })}
                />
              )}
              <RangeTabs value={range} onChange={setRange} />
            </div>
            {range === '1W' && plan.can('reportes.historicos') && (
              <Link
                to="/analisis?tab=reportes&periodo=week"
                className="text-[12.5px] text-rendi-accent hover:text-rendi-accent/80 inline-flex items-center gap-0.5 transition-colors font-medium"
              >
                Ver semana a semana <ArrowRight size={11} strokeWidth={1.75} />
              </Link>
            )}
          </div>
        </div>

        {evoSeries.length < 2 ? (
          <EmptyState
            icon={<TrendingUp size={20} />}
            title="Todavía no hay historial suficiente"
            description="Vamos a registrar el valor de tu cartera cada vez que entres al Dashboard. Con dos días registrados ya podemos mostrar la evolución."
          />
        ) : (
          (() => {
            // Color condicional: verde solo si el portfolio gana, rojo si pierde.
            // Audit visual: verde es semántico, no decorativo.
            const isProfit = resultado.ganancia >= 0
            const lineColor = trendStroke(isProfit)
            const fillId = isProfit ? 'grad-value-pos' : 'grad-value-neg'
            const ultimo = evoSeriesDisplay.length - 1
            // Margen derecho 16 (era 8): el anillo de la punta viva se abre
            // hasta ~13 px y con 8 se cortaba contra el borde del gráfico.
            return (
              <div ref={refGrafico} className={graficoVisto ? '' : 'opacity-0'}>
              <ResponsiveContainer width="100%" height={300}>
                <AreaChart key={graficoVisto ? 'visto' : 'antes'} data={evoSeriesDisplay} margin={{ top: 10, right: 16, bottom: 0, left: 0 }}>
                  <defs>
                    <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
                      {/* La opacidad va adentro del color: sobre blanco la misma
                          transparencia se percibe más débil, así que sube por tema. */}
                      <stop offset="0%" stopColor={trendArea(isProfit)} stopOpacity={1} />
                      <stop offset="100%" stopColor={lineColor} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid {...chartGrid} />
                  <XAxis
                    dataKey="label"
                    tick={chartTick}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={40}
                    dy={4}
                  />
                  <YAxis
                    tick={chartTick}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={v => {
                      // «Ocultar saldos»: el eje dice cuánto vale tu cartera
                      // («US$42k»); con el ojito, sin números (la forma queda).
                      if (hidden) return ''
                      // Audit fix C1: evoSeriesDisplay YA está convertido a la
                      // currency del toggle. Acá solo formateamos con símbolo.
                      const abs = Math.abs(v)
                      const sym = currency === 'ARS' ? '$' : 'US$'
                      if (abs >= 1e9) return `${sym}${(v / 1e9).toFixed(1).replace('.', ',')}B`
                      if (abs >= 1e6) return `${sym}${(v / 1e6).toFixed(1).replace('.', ',')}M`
                      if (abs >= 1e3) return `${sym}${Math.round(v / 1e3)}k`
                      return `${sym}${Math.round(v)}`
                    }}
                    domain={[chartMin > 0 ? chartMin * 0.97 : 0, chartMax * 1.02]}
                    width={64}
                  />
                  <Tooltip
                    cursor={chartTooltip.cursor}
                    contentStyle={{ ...chartTooltip.contentStyle, padding: '10px 14px' }}
                    labelStyle={chartTooltip.labelStyle}
                    itemStyle={chartTooltip.itemStyle}
                    formatter={(v, name) => {
                      // Audit fix C1: data ya está en la currency target.
                      // Solo formateamos. Mismo valor que el axis.
                      const label = name === 'valueUsd' ? 'Valor' : 'Aportado'
                      return [hidden ? OCULTO : currency === 'ARS' ? fmtArs(v) : fmtUsd(v), label]
                    }}
                    labelFormatter={(label, payload) => {
                      // Mostramos la fecha + el FX que se usó para ese punto
                      // (transparencia: el user puede ver QUÉ blue se aplicó).
                      const p = payload?.[0]?.payload
                      if (!p) return label
                      if (currency === 'ARS' && p._fxUsed) {
                        return `${p.date}  ·  dólar ${Math.round(p._fxUsed)}`
                      }
                      return p.date || label
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="netDeposited"
                    stroke={chartReferenceStroke}
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    fill="none"
                    dot={false}
                    activeDot={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="valueUsd"
                    stroke={lineColor}
                    strokeWidth={1.75}
                    fill={`url(#${fillId})`}
                    animationDuration={1100}
                    animationEasing="ease-out"
                    dot={puntaViva
                      ? (props) => (props.index === ultimo
                        ? <PuntaViva key={props.key ?? 'punta'} cx={props.cx} cy={props.cy} color={lineColor} />
                        : null)
                      : false}
                    activeDot={{ r: 4, fill: lineColor, stroke: 'rgb(var(--bg-1))', strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
              </div>
            )
          })()
        )}

        {evoSeries.length >= 2 && (
          <div className="flex items-center gap-4 text-xs text-ink-2 mt-3 pt-3 border-t border-line/60">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-3 h-0.5 rounded-full"
                style={{ background: trendStroke(resultado.ganancia >= 0) }}
              />
              Valor de la cartera
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3 h-px border-t border-dashed border-ink-3" /> Capital aportado
            </span>
          </div>
        )}
      </Card>
      </AskAIAbout>

      {/* ── Distribución de activos + Top holdings ──────────────────────────── */}
      {positionsForInsight.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.4fr] gap-4 mb-8">
          {/* ✦ con los números de ESTA torta (portfolio.distribution_asset): antes
              usaba dashboard.composition, que arma el servidor con su propia
              valuación y un top 5, y la IA podía dar otro % que la porción. */}
          <AskAIAbout
            topic="portfolio.distribution_asset"
            params={toDistributionAiParams(assetBreakdown)}
            subtitle="Distribución de activos"
            rounded={false}
            className="h-full"
          >
            <DistribucionPorActivo items={assetBreakdown.items} fmt={compFmt} className="h-full" />
          </AskAIAbout>
          <AskAIAbout
            topic="dashboard.top_holdings"
            subtitle="Top holdings"
            rounded={false}
          >
            <TopHoldingsPanel
              positions={positionsForInsight}
              oculto={hidden}
              currency={currency}
              tcValuacion={tcValuacion}
            />
          </AskAIAbout>
        </div>
      )}

      {/* ── Distribución por tipo de activo y por sector ─────────────────────
          Los otros dos ejes de la misma cartera. La torta de arriba responde
          "en qué activos estoy"; estas dos responden "en qué clase de
          instrumento" y "a qué parte de la economía". Las tres incluyen
          efectivo y plazos fijos y salen de la misma lista
          (positionsForComposition), así que suman el patrimonio del hero.
          El ✦ usa topics propios (`portfolio.distribution_*`) cuyo packet lo
          arma el frontend: el corte y el resultado se calculan acá, y
          recalcularlos en Python daría números distintos a los de la pantalla.
          Ver la cabecera de backend/ai/builders/distribution.py. */}
      {classBreakdown.items.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-8">
          <AskAIAbout
            topic="portfolio.distribution_type"
            params={toDistributionAiParams(classBreakdown)}
            subtitle="Distribución por tipo de activo"
            rounded={false}
          >
          <CompositionDonut
            title="Distribución por tipo de activo"
            // Sin precios (`lastUpdated`) las tortas valen al costo: no se exportan.
            compartir={lastUpdated ? 'dashboard' : null}
            compartirConDetalle
            items={classBreakdown.items}
            fmt={compFmt}
            info={
              <>
                <p className="font-semibold text-ink-0">Cómo se calcula</p>
                <p>
                  Cada posición se clasifica por dónde cotiza y qué instrumento es:
                  primero el mercado (BYMA o exterior), después el ticker. Por eso
                  AAPL en un broker argentino es un CEDEAR y en uno del exterior es
                  la acción.
                </p>
                <p className="text-ink-3">
                  Incluye efectivo y plazos fijos, así que suma tu patrimonio total.
                </p>
              </>
            }
            footnote={<UnclassifiedNote data={classBreakdown.unclassified} kind="tipo" />}
          />
          </AskAIAbout>
          <AskAIAbout
            topic="portfolio.distribution_sector"
            params={toDistributionAiParams(sectorBreakdown)}
            subtitle="Distribución por sector"
            rounded={false}
          >
          <CompositionDonut
            title="Distribución por sector"
            // Sin precios (`lastUpdated`) las tortas valen al costo: no se exportan.
            compartir={lastUpdated ? 'dashboard' : null}
            items={sectorBreakdown.items}
            fmt={compFmt}
            info={
              <>
                <p className="font-semibold text-ink-0">Cómo se calcula</p>
                <p>
                  A qué parte de la economía estás expuesto. Un CEDEAR cuenta en el
                  sector de su empresa subyacente: un CEDEAR de NVDA es exposición a
                  semiconductores.
                </p>
                <p className="text-ink-3">
                  Bonos, letras, FCI, plazos fijos y efectivo no tienen sector
                  económico — van a su propia porción.
                </p>
              </>
            }
            footnote={<UnclassifiedNote data={sectorBreakdown.unclassified} kind="sector" />}
          />
          </AskAIAbout>
        </div>
      )}

      {/* ── Per-broker grid ──────────────────────────────────────────────────── */}
      {brokers.length > 0 && (
        <AskAIAbout
          topic="dashboard.brokers"
          subtitle="Detalle por broker"
          className="mb-8"
          rounded={false}
        >
        <div>
          <div className="mb-3 flex items-baseline justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-1.5">
              <h3 className="text-[15px] font-semibold text-ink-0 leading-tight">Brokers</h3>
              <InfoTooltip size={12} align="left">
                <p>Valor actual de tus posiciones por broker, con P&L total (incluye cash). Las mismas cards que ves en Cartera.</p>
              </InfoTooltip>
            </div>
            <Link
              to="/posiciones"
              className="text-[12.5px] text-rendi-accent hover:text-rendi-accent/80 inline-flex items-center gap-0.5 transition-colors font-medium"
            >
              Ir a Cartera <ArrowRight size={11} strokeWidth={1.75} />
            </Link>
          </div>
          <div className={`grid gap-3 ${brokers.length === 1 ? 'grid-cols-1 max-w-sm' : brokers.length === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2 md:grid-cols-3'}`}>
            {brokerTotals.map(b => (
              <BrokerCard key={b.id} broker={b} totals={b} hidden={hidden}
                fueraDeHorario={fdhDeBroker(sesionFdh, impactoFdh, b)} />
            ))}
          </div>
        </div>
        </AskAIAbout>
      )}

      {/* Próximos eventos del portfolio + noticias recientes.
          Cada card se renderea sólo si tiene contenido — el dashboard no
          se inunda con cards vacías. */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
        <AskAIAbout
          topic="dashboard.upcoming_events"
          subtitle="Próximos eventos"
          rounded={false}
        >
          <UpcomingEventsCard positions={positions} />
        </AskAIAbout>
        <TopNewsCard />
      </div>

      {/* El mes en curso con el MISMO número que la card "Este mes". */}
      <MonthlyTeaser mesEnCurso={monthlyVar} />
    </div>
  )
}

// El período como lo dice la imagen para compartir ("Último año"); el de
// rangeLabel va en medio de una frase ("en 1 año").
const PERIODO_IMAGEN = {
  '1D': 'Último día', '1W': 'Última semana', '1M': 'Último mes',
  '6M': 'Últimos 6 meses', '1Y': 'Último año', MAX: 'Desde el inicio',
}

function rangeLabel(id) {
  switch (id) {
    case '1D': return 'el día'
    case '1W': return 'la semana'
    case '1M': return 'el mes'
    case '6M': return '6 meses'
    case '1Y': return '1 año'
    case 'MAX': return 'todo el período'
    default: return id
  }
}

// Celda del strip "Rendimiento" — mismo lenguaje visual que KpiCell (label mono
// caps + valor tabular text-2xl + sub mono caps) para que combine con el strip
// de KPIs de arriba. Por defecto muestra monto USD firmado + % (Hoy / Este mes /
// Total). Con pctHero=true el % es el valor principal y no hay monto (Anual/CAGR).
// El subdato opcional (note) lleva contexto: "realizado", "desde el inicio",
// "anualizado". Renderiza igual en mobile y desktop.
// La misma caja que `VarCell`, para el horizonte que no se puede medir todavía.
// Ocupa su lugar en la fila y dice por qué no hay número: un hueco mudo se lee
// como "se rompió algo".
function SinDatoCell({ label, motivo }) {
  return (
    <div className="h-full bg-bg-1 border border-line rounded-xl px-4 py-3.5">
      <div className="text-[12px] text-ink-3 leading-none font-medium">{label}</div>
      <div className="mt-2 font-semibold tabular num leading-none text-[22px] tracking-tight text-ink-3">—</div>
      <div className="text-[11px] text-ink-3 mt-2 leading-snug">{motivo}</div>
    </div>
  )
}

// La línea de pre/post de una tarjeta de broker del Dashboard (la misma que en
// Cartera). null si en ese broker no aplica.
function fdhDeBroker(sesion, impacto, b) {
  const r = sesion ? impacto.porBroker?.[b.name] : null
  if (!r?.aplica) return null
  return { sesion, usd: r.usd, ars: r.ars, pct: r.pct, via: b.currency === 'ARS' || isArUsdBroker(b.name) ? 'EE.UU.' : '' }
}

export function VarCell({ label, data, fmtSigned, note = null, pctHero = false, extra = null }) {
  const pos = (pctHero ? data.pct : data.usd) >= 0
  const toneCls = pos ? 'text-rendi-pos' : 'text-rendi-neg'
  const subTone = pos ? 'text-rendi-pos/80' : 'text-rendi-neg/80'
  return (
    // `h-full`: comparte fila con la card del año, que es más alta porque lleva su
    // veredicto. Sin esto quedaban tres cajas de alturas distintas en la misma fila.
    <div className="h-full bg-bg-1 border border-line rounded-xl px-4 py-3.5">
      <div className="text-[12px] text-ink-3 leading-none font-medium">{label}</div>
      <div className={`mt-2 font-semibold tabular num leading-none text-[22px] tracking-tight ${toneCls}`}>{pctSigned(data.pct)}</div>
      {!pctHero && (
        <div className={`text-[12px] mt-1.5 leading-none ${subTone} tabular font-medium`}>{fmtSigned(data.usd)}</div>
      )}
      {/* Sin `truncate`: en el celular la tarjeta mide ~165 px y «en dólares,
          desde anoche» quedaba en «en dólares, des…» — justo lo que dice qué mide. */}
      {note && (
        <div className="text-[11px] text-ink-3 mt-1.5 leading-snug">{note}</div>
      )}
      {extra}
    </div>
  )
}

// Con `clave` + `num` + `format` la tarjeta muestra CÓMO CAMBIÓ después de que el
// usuario hizo algo (cobró, vendió, depositó, borró): cuenta del valor que tenía
// la última vez que se vio al de ahora, destella, y en el renglón de abajo dice
// la diferencia unos segundos (ahí, y no al lado del número: no hay lugar y no
// mueve la tarjeta). Sin cambio del usuario se ve como siempre. Ver
// hooks/useNumeroQueCambia. Sin esas props, `value` tal cual.
function KpiCell({ label, value, sub, tone, info, infoAlign = 'right',
                   clave, num, format, moneda = 'USD', listo = true, oculto = false }) {
  const valueColor =
    tone === 'pos' ? 'text-rendi-pos' :
    tone === 'neg' ? 'text-rendi-neg' :
    'text-ink-0'
  const vivo = clave != null && format != null
  const n = useNumeroQueCambia({ clave: vivo ? clave : null, value: vivo ? num : NaN, moneda, listo, format })
  const cambio = vivo && !oculto ? n.cambio : null
  return (
    <div ref={n.ref} className="bg-bg-1 border border-line rounded-xl px-4 py-3.5">
      <div className="flex items-center gap-1 leading-none">
        <div className="text-[12.5px] text-ink-2 font-medium">{label}</div>
        {info && <InfoTooltip size={11} align={infoAlign}>{info}</InfoTooltip>}
      </div>
      <div className={`mt-2 font-semibold tabular num leading-none text-[19px] tracking-tight ${valueColor}`}>
        {oculto ? '••••••' : vivo
          ? <span key={n.destello?.n || 0} className={n.destello ? (n.destello.dir === 'up' ? 'flash-up' : 'flash-down') : ''}>{format(n.mostrado)}</span>
          : value}
      </div>
      {cambio
        ? <div className={`entra text-[11.5px] mt-1.5 leading-none truncate tabular font-medium ${cambio.delta >= 0 ? 'text-rendi-pos' : 'text-rendi-neg'}`}>
            {textoDeDiferencia(cambio.delta, format)} respecto de antes
          </div>
        : <div className="text-[11.5px] text-ink-3 mt-1.5 leading-tight line-clamp-2" title={typeof sub === 'string' ? sub : undefined}>{sub}</div>}
    </div>
  )
}

// ─── Top holdings panel ──────────────────────────────────────────────────────
// Tabla compacta: top 5 holdings por value_usd, con sparkline 30d lazy. Cada
// fila abre la ficha del activo con su análisis técnico (el efectivo no tiene).

function TopHoldingsPanel({ positions, currency = 'USD', tcValuacion = 1, oculto = false }) {
  // Con «Ocultar saldos» quedan el activo y su %, como en la Cartera.
  const fmt = (v) => oculto ? OCULTO : currency === 'ARS' ? fmtArs(v * tcValuacion) : fmtUsd(v)
  const fmtSigned = (v) => {
    if (v == null) return ''
    if (oculto) return OCULTO
    const s = v >= 0 ? '+' : '−'
    return currency === 'ARS'
      ? `${s}${ars(Math.abs(v * tcValuacion))}`
      : `${s}${usd(Math.abs(v))}`
  }
  const top = useMemo(() => {
    // Consolidar y rankear por value_usd
    const byAsset = new Map()
    for (const p of positions) {
      if (!p.value_usd || p.value_usd <= 0) continue
      const cur = byAsset.get(p.asset) || { asset: p.asset, value_usd: 0, pnl_usd: 0, is_cash: !!p.is_cash }
      cur.value_usd += p.value_usd
      cur.pnl_usd += (p.pnl_usd || 0)
      byAsset.set(p.asset, cur)
    }
    return Array.from(byAsset.values())
      // pnl_pct AGREGADO de toda la posición: NO quedarse con el % del PRIMER lote
      // (un lote viejo con +157% hacía ver TODA la posición así aunque el P&L$ real
      // fuera +28%). El costo agregado = value − pnl (la identidad vale en todas las
      // ramas de positionsForInsight), así el % refleja la posición entera. Mismo
      // formato ratio que pnl_pct de origen (pctSigned lo lleva a %).
      .map(a => {
        const invested = a.value_usd - a.pnl_usd
        return { ...a, pnl_pct: invested > 0 ? a.pnl_usd / invested : null }
      })
      .sort((a, b) => b.value_usd - a.value_usd)
      .slice(0, 5)
  }, [positions])

  if (top.length === 0) return null

  return (
    <div className="border border-line rounded-xl bg-bg-1 overflow-hidden">
      <header className="px-5 pt-5 pb-3">
        <h3 className="text-[14.5px] font-semibold text-ink-0 leading-tight">Principales posiciones</h3>
        <p className="text-xs text-ink-3 mt-0.5">Top 5 por valor</p>
      </header>
      <div className="px-5 pb-4">
        {top.map((h, i) => {
          const positive = (h.pnl_pct ?? 0) >= 0
          const Fila = h.is_cash ? 'div' : Link
          return (
            <Fila key={h.asset} {...(h.is_cash ? {} : { to: urlDeActivo(h.asset), 'aria-label': `${h.asset}: ver la ficha` })}
              className={`flex items-center gap-3 py-2.5 -mx-2 px-2 rounded-lg ${h.is_cash ? '' : 'hover:bg-bg-2/50 transition-colors'} ${i > 0 ? 'border-t border-line/40' : ''}`}>
              <AssetLogo asset={h.asset} size={30} className="flex-shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-semibold text-ink-0 truncate leading-tight">{h.asset}</div>
                <div className={`text-[11px] tabular mt-0.5 ${positive ? 'text-rendi-pos/80' : 'text-rendi-neg/80'}`}>
                  {fmtSigned(h.pnl_usd)}
                </div>
              </div>
              <LazySparkline symbol={(h.asset || '').toUpperCase()} variant="row" />
              <div className="text-right flex-shrink-0">
                <div className="text-[13.5px] font-semibold text-ink-0 tabular leading-tight">{fmt(h.value_usd)}</div>
                {h.pnl_pct != null && (
                  <span className={`inline-block text-[10.5px] font-medium px-1.5 py-0.5 rounded-full mt-1 tabular ${positive ? 'bg-rendi-pos/10 text-rendi-pos' : 'bg-rendi-neg/10 text-rendi-neg'}`}>
                    {pctSigned(h.pnl_pct)}
                  </span>
                )}
              </div>
            </Fila>
          )
        })}
      </div>
    </div>
  )
}
