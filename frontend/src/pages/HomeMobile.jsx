// HomeMobile — Home mobile (Sprint M1, item 01 del audit).
// ═══════════════════════════════════════════════════════════════════════════
// PRINCIPIO: paridad de features con desktop. Mismo contenido, distinto
// orden y layout. La filosofía mobile (chequeo rápido) se manifiesta en
// el ORDEN priorizado (lo importante arriba) — no en recortar features.
//
// Orden:
//   1. Hero balance (USD) + delta + sparkline 30d
//   2. KPI strip 2-col (P&L día · P&L mes · capital aportado · mejor activo)
//   3. "Hoy en tu cartera" — PersonalLayer (movimientos del día relevantes)
//   4. Heatmap S&P
//   5. Movers del día (top gainers + losers)
//   6. Watchlist
//   7. Noticias + Eventos (apilados, no en grid 2-col)

import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, TrendingUp, TrendingDown, Eye, EyeOff } from 'lucide-react'
import MiniSparkline from '../components/MiniSparkline'
import RecalculoDeCartera from '../components/RecalculoDeCartera'
import { useRecalculoDeCartera } from '../hooks/useRecalculoDeCartera'
import NumeroQueCambia from '../components/NumeroQueCambia'
import Skeleton from '../components/Skeleton'
import Panel from '../components/Panel'
import YearReturnLine from '../components/YearReturnLine'
import PersonalLayer from '../components/home/PersonalLayer'
import Heatmap from '../components/home/Heatmap'
import Termometro from '../components/home/Termometro'
import MoversRail from '../components/home/MoversRail'
import Watchlist from '../components/home/Watchlist'
import NewsPreview from '../components/home/NewsPreview'
import EventsPreview from '../components/home/EventsPreview'
import OnboardingChecklist from '../components/home/OnboardingChecklist'
import { useEsperaDeLaLista } from '../hooks/useEsperaDeLaLista'
import Eyebrow from '../components/Eyebrow'
import AnalyzeButton from '../components/ai/AnalyzeButton'
import AskAIAbout from '../components/ai/AskAIAbout'
import { rendimientoParaIa } from '../utils/rendimientoAi'
import { api } from '../utils/api'
import { usePrivacy } from '../contexts/PrivacyContext'
import { computeBrokerValue, noRealizadoEnVista, valorAlMep, priceSymbol, isArUsdBroker, costInPesos, costInUsd, cryptoCostInUsd, cryptoUsdLotValue, usdLotValue, isFciSym, trustMktValue, buildPriceSymbols } from '../utils/valuation'
import { isCrypto, cryptoBrokerFactor } from '../utils/crypto'
import { usePfRollup, pfUsd } from '../hooks/usePfRollup'
import { fechaCorta } from '../utils/lineaDelBono'
import { computeDailyPnl, computeReturnDelta, buildPortfolioValueSeries, rendimientoDelRango, diagnosticoSinMedicion, textoSinMedicion } from '../utils/evolution'
import { enDolaresDesde } from '../utils/queMideHoy'
import { capitalAportado } from '../utils/capitalAportado'
import { useDolarMensual, useFxHistory } from '../hooks/useFxHistory'
import { fmtUsd, fmtArs, ars, pctSigned, colorClass } from '../utils/format'
import { useCurrency, pickFinancialRate } from '../contexts/CurrencyContext'
import FueraDeHorarioMercado from '../components/home/FueraDeHorarioMercado'
import { useFueraDeHorarioDeConEstado } from '../hooks/useFueraDeHorario'
import { impactoFueraDeHorario } from '../utils/fueraDeHorario'
import { ChipFueraDeHorario, SiAbrieraAsi } from '../components/FueraDeHorario'

export default function HomeMobile() {
  // Fase A (2026-05-31): currency global via context — sincroniza con Dashboard.
  // Fase B: además publicamos tcValuacion al context para que Reports / charts
  // puedan leer sin re-fetchear /dolar.
  const { currency, toggle: toggleCurrency, setTcValuacion: publishTcValuacion, valuationDollar, costBasis } = useCurrency()
  const { hidden, toggle: togglePrivacy } = usePrivacy()
  const [positions, setPositions] = useState([])
  const [monthly, setMonthly] = useState([])
  const [brokers, setBrokers] = useState([])
  const [dolar, setDolar] = useState(null)
  const [prices, setPrices] = useState({})
  const [snapshots, setSnapshots] = useState([])
  const [bench, setBench] = useState(null)
  // El dólar de cada mes y de cada día, para "Capital aportado" en pesos (capitalAportado.js).
  const { dolarMes, tcEnFecha } = useDolarMensual()
  const [loading, setLoading] = useState(true)
  // Llegaron las posiciones y los brokers (los precios, todavía no): desde acá
  // se puede pedir el fuera de horario, en paralelo con los precios.
  const [carteraLlego, setCarteraLlego] = useState(false)

  useEffect(() => { loadAll() }, [])

  async function loadAll() {
    try {
      const [pos, mon, bkrs, dol, snaps] = await Promise.all([
        api.get('/positions').catch(() => []),
        api.get('/monthly').catch(() => []),
        api.get('/brokers').catch(() => []),
        api.get('/dolar').catch(() => null),
        // ⚠️ 40, NO 30. En el backend `days` es un LÍMITE DE FILAS, y el cierre
        // que ABRE "Últimos 30 días" es el de hace 30 días: la fila 31 contando
        // la foto de hoy. Con 30 filas no llegaba nunca, el motor caía a "empezaste
        // dentro del período" y medía 29 días (y "P&L Mes", a fin de mes, perdía
        // el cierre del mes anterior). 40 = 30 + los 5 días de tolerancia del
        // borde (`esBordeFresco`) + la foto de hoy, con margen.
        api.get('/snapshots?days=40').catch(() => []),
      ])
      setPositions(pos || [])
      setMonthly(mon || [])
      setBrokers(bkrs || [])
      setDolar(dol)
      setSnapshots(snaps || [])
      setCarteraLlego(true)
      await loadPrices(pos, bkrs)
    } finally {
      setLoading(false)
    }

    // /benchmarks aparte del critical path:
    // hace 3 fetches externos (yfinance ^SP500TR + argentinadatos inflación + blue)
    // sin timeout total — en cache miss puede tardar 20-45s. Bloquearlo en el
    // Promise.all retrasa loadPrices() + setLoading(false), generando que se vea
    // "Cargando…" hasta que termine. Fire-and-forget: la BenchmarksCard aparece
    // con tiles "—" mientras carga, y se actualiza cuando llega.
    api.get('/benchmarks').then(setBench).catch(() => {})
  }

  async function loadPrices(pos, bkrs) {
    if (!pos?.length || !bkrs?.length) return
    // Símbolos por el helper canónico (espejo de computeBrokerValue) — misma
    // lista que Dashboard/Positions/PositionsMobile. Suma sobre la versión previa:
    // la cripto en un sub-broker AR '· USD' se pide SPOT (antes se pedía BTC.BA
    // y la valuación lee prices[BTC] → caía a costo). Ver buildPriceSymbols.
    const all = buildPriceSymbols(pos, bkrs).join(',')
    if (!all) return
    try { setPrices(await api.get(`/prices?symbols=${all}`)) } catch { /* silent */ }
  }

  const tcValuacion = pickFinancialRate(dolar, valuationDollar) || 1415
  const tcCedear = pickFinancialRate(dolar, valuationDollar) || tcValuacion  // dólar financiero p/ CEDEARs
  const tcCripto = dolar?.cripto?.venta  // dólar cripto (~spot+5%) p/ cripto en broker AR
  const pf = pfUsd(usePfRollup(), tcValuacion)  // plazos fijos → USD (suma al total mostrado)

  // Fase B: publicamos tcValuacion al CurrencyContext (sin reemplazar el local;
  // el componente sigue usando `tcValuacion` para sus propios memos).
  useEffect(() => {
    if (tcValuacion > 0) publishTcValuacion(tcValuacion)
  }, [tcValuacion, publishTcValuacion])

  const totals = useMemo(() => {
    const bt = brokers.map(b => ({ ...b, ...computeBrokerValue(positions, prices, b, tcValuacion, tcCedear, tcCripto, costBasis) }))
    const totalValue = bt.reduce((s, b) => s + b.value, 0)
    const totalCost = bt.reduce((s, b) => s + b.invested, 0)
    const totalPnl = totalValue - totalCost
    // El "% histórico" del título, en la moneda en que se mira: en pesos, sobre
    // los pesos que se pagaron (la misma regla que "P&L no realizado" del
    // Dashboard, `noRealizadoEnVista`; acá sin los plazos fijos, como antes).
    const { pct } = noRealizadoEnVista({ positions, prices, brokers, tcValuacion, tcCedear, tcCripto, costBasis, moneda: currency })
    return { totalValue, totalCost, totalPnl, pct }
  }, [positions, prices, brokers, tcValuacion, tcCedear, tcCripto, costBasis, currency])

  // Pre y post mercado: un ANTICIPO debajo de «Tu cartera», nunca sumado. La
  // cuenta es la de utils/fueraDeHorario; la sección de Mercado de abajo
  // recibe esta misma cartera y esta misma respuesta para no volver a pedirlas.
  // ⚠️ UN SOLO PEDIDO, CON LAS LISTAS, APENAS LLEGA LA CARTERA, Y EL ESQUELETO
  // LO ESPERA (ver `espera`). Antes eran dos: éste, que perdía por poco la
  // carrera con los precios (el chip de abajo del total aparecía después y
  // bajaba «Últimos 30 días» 76 px), y el de la sección, que salía recién con la
  // pantalla terminada (la sección aparecía después, con 718 px). CLS 0,36 con
  // la lista cerrada, a cualquier hora fuera de la rueda (17/11/2026).
  const carteraFdh = useMemo(
    () => ({ positions, brokers, prices, tcValuacion, tcCedear, tcCripto }),
    [positions, brokers, prices, tcValuacion, tcCedear, tcCripto])
  const { datos: fdh, respondio: fdhRespondio } = useFueraDeHorarioDeConEstado(
    carteraLlego ? positions : null, carteraLlego ? brokers : null, { listas: carteraLlego })
  const impactoFdh = useMemo(
    () => impactoFueraDeHorario(positions, brokers, carteraFdh, fdh), [positions, brokers, carteraFdh, fdh])
  const sesionFdh = impactoFdh.aplica ? fdh.sesion : null

  // Total valuado SIEMPRE al MEP, SOLO para comparar contra snapshots (P&L Día /
  // P&L Mes / sparkline). Los snapshots viven en MEP por diseño; si el riel del
  // user es CCL, comparar el live-CCL contra un snapshot-MEP fabrica la brecha
  // CCL/MEP como "ganancia del día" fantasma. El riel gobierna solo el DISPLAY
  // (hero = totals); las comparaciones van ancladas al mismo sabor que la serie.
  // Con riel MEP (default) tcMep === tcCedear → mismo número, cero cambio.
  const tcMep = pickFinancialRate(dolar, 'mep') || tcValuacion
  // El dólar elegido de cada fecha (MEP; utils/tcHistorico.js) para las puntas viejas.
  const { getRateOrFallback: getHistoricalFx } = useFxHistory(tcValuacion)
  const totalsMep = useMemo(() => {
    if (tcMep === tcCedear) return null  // riel MEP: reusar totals (evita doble cálculo)
    // La misma cuenta que usa el Dashboard: `valorAlMep` (utils/valuation).
    return { totalValue: valorAlMep(positions, prices, brokers, tcMep, tcCripto, costBasis) }
  }, [positions, prices, brokers, tcMep, tcCedear, tcCripto])
  const compareValue = totalsMep ? totalsMep.totalValue : totals.totalValue

  // Capital aportado = baseline + flujos. Misma fórmula que compute_net_deposited
  // del backend → comparable 1:1 con snapshot.net_deposited (ambos en USD).
  // Es `capitalAportado` (utils/capitalAportado.js), la misma cuenta del
  // Dashboard: `usd` va a las comparaciones con las fotos; `ars` es lo que se
  // MUESTRA en pesos — a los pesos que se pusieron, no los dólares × el dólar de
  // hoy (un depósito de $10 M de hace un año se leía $10,86 M).
  const aportes = useMemo(
    () => capitalAportado({ monthly, brokers, dolarMes, tcEnFecha, tcHoy: tcValuacion }),
    [monthly, brokers, dolarMes, tcEnFecha, tcValuacion],
  )
  const aportado = aportes.usd
  // En pesos lo aportado puede dar negativo (se retiró más de lo que se puso):
  // el signo menos de verdad, separado del número.
  const aportadoTexto = (v) => `${v < 0 ? '−' : ''}$${fmtNumber(Math.abs(v))}`

  // Serie 30d desde snapshots + punto LIVE de hoy — base para sparkline + delta.
  // buildPortfolioValueSeries (mismo helper que la curva del Dashboard):
  //  · pone el valor VIVO como punto de hoy (reemplaza la foto guardada de hoy).
  //    Es el valor al MEP, la vara de las fotos: con MEP elegido coincide con el
  //    hero; con CCL, el hero va al CCL y la serie sigue al MEP (ver valorAlMep).
  //  · filtra por VENTANA DE FECHAS real con anchor (GET /snapshots?days=N es
  //    LIMIT de filas, no de días — con huecos del cron devolvía 40-60 días).
  // El delta del período va AJUSTADO POR FLUJOS: Δ(value − net_deposited). Antes
  // era Δtotal_value crudo → un depósito de $5.000 se mostraba como "+$5.000
  // (+52%) en 30 días" de ganancia fantasma.
  // ⚠️ Y SALE DEL MOTOR, NO DE LAS PUNTAS DE LA SPARKLINE. Restar el primer y el
  // último punto era la misma copia que tenía el chip del Dashboard: terminaba en
  // la foto guardada de hoy (la de la primera visita, no la cartera de ahora) y
  // abría en un punto de cualquier antigüedad. Ver rendimientoDelRango. `null` =
  // no se puede medir estos 30 días: la sparkline se dibuja igual y lo dice.
  const series30d = useMemo(() => {
    if (!snapshots?.length) return null
    const live = compareValue > 0 ? compareValue : null
    const points = buildPortfolioValueSeries(snapshots, 30, live, live != null ? aportado : null)
    if (!points || points.length < 2) return null
    const first = points[0]
    const last = points[points.length - 1]
    const delta = live != null
      ? rendimientoDelRango(snapshots, { dias: 30, liveValue: live, liveNetDeposited: aportado })
      : null
    return {
      values: points.map(p => p.valueUsd),
      first: first.valueUsd,
      firstDate: first.date,
      last: last.valueUsd,
      deltaUsd: delta ? delta.usd : null,
      // Sin un cierre pegado al arranque de los 30 días se mide desde el más
      // cercano y el título lo dice (ver rendimientoDelRango).
      desde: delta ? delta.desde : null,
      deltaPct: delta ? delta.pct : null,
      // El objeto entero, para el ✦ Analizar: la IA recibe este mismo número,
      // con su fecha de arranque y los aportes del tramo.
      rendimiento: delta,
      // Sin número, el color sigue a lo que dibuja la línea (valor menos aportado).
      positive: delta
        ? delta.usd >= 0
        : (last.valueUsd - last.netDeposited) >= (first.valueUsd - first.netDeposited),
    }
  }, [snapshots, compareValue, aportado])

  // KPIs: P&L mes (month-to-date desde snapshots) + delta vs día anterior
  // ¿Por qué no hay número? Se arma sólo cuando efectivamente falta la medición,
  // para que la sparkline y los KpiCell digan lo mismo y con las mismas palabras.
  const sinMedicion = useMemo(() => diagnosticoSinMedicion(snapshots), [snapshots])
  const kpis = useMemo(() => {
    // P&L Mes = Δ(Total Return) desde el cierre del mes pasado, MtM y ajustado
    // por flujos — MISMO cálculo que "Este mes" del Dashboard (computeReturnDelta
    // con sinceDate=1° del mes). ANTES leía pnl_realized+pnl_unrealized del último
    // monthly_entries: como los meses cerrados quedan a COSTO, ese pnl_unrealized
    // es el acumulado DE TODA LA VIDA (y encima solo lo sincroniza el Dashboard
    // desktop → stale en mobile-only). Cartera que ganó $8.000 en 2 años con un
    // julio de +$300 mostraba "P&L Mes +$8.000" (26× el real).
    // Guard compareValue > 0: hasta que los precios live no llegaron, el valor
    // puede estar incompleto y la variación mostraría una pérdida falsa.
    const d = new Date()
    const monthStart = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
    const monthDelta = compareValue > 0
      ? computeReturnDelta(snapshots, { liveValue: compareValue, liveNetDeposited: aportado, sinceDate: monthStart })
      : null
    const pnlMonth = monthDelta?.usd ?? null
    // P&L del día = Δ(Total Return) entre la cartera live de hoy y el cierre
    // anterior, EXCLUYENDO depósitos/retiros. El cálculo viejo (Δtotal_value)
    // contaminaba el dato: un retiro de $110 se mostraba como "P&L día −$110"
    // aunque no hubiera pérdida. Ver computeDailyPnl en utils/evolution.js.
    // compareValue = total al MEP (mismo sabor que los snapshots, ver totalsMep).
    const daily = compareValue > 0
      ? computeDailyPnl(snapshots, {
          liveValue: compareValue,
          liveNetDeposited: aportado,
        })
      : null
    const pnlDay = daily?.usd ?? null
    // Mejor activo hoy = mayor change_pct del día (necesitaría /prices con change — usamos % del PnL no real por ahora)
    let bestAsset = null
    let bestPct = -Infinity
    const exchangeBrokers = new Set((brokers || []).filter(b => b.is_exchange).map(b => b.name))
    const arsBrokerSet = new Set((brokers || []).filter(b => b.currency === 'ARS').map(b => b.name))
    for (const p of positions) {
      if (p.is_cash || !p.invested) continue
      const isAR = arsBrokerSet.has(p.broker)
      // Valuación CONSISTENTE con la Cartera (calcUSDT): un CEDEAR o cualquier
      // instrumento en un sub-broker '· USD' se valúa por su precio LOCAL .BA ÷ MEP,
      // NO por el ticker US. Antes usaba prices[p.asset] (Visa US ~$300 vs CEDEAR ~$19)
      // → valor inflado ~16× y P&L% disparado (V daba +160.658% en vez de +7%).
      // Cripto comprada en DÓLARES en una cuenta en pesos: valor y costo salen del
      // helper del motor. Antes caía al else, que lee el ticker pelado ('BTC') y el
      // riel ARS pide 'BTC.BA' → sin precio → quedaba afuera del ranking.
      const cripto = isAR && cryptoCostInUsd(p)
        ? cryptoUsdLotValue(p, prices, { cedearRate: tcCedear, tcCripto, isExchange: exchangeBrokers.has(p.broker) })
        : null
      let px
      if (cripto) {
        px = cripto.priceUsd
      } else if (isAR && costInUsd(p)) {
        // Espejo de costInPesos: lote de COSTO EN DÓLARES (bono/ON/FCI-USD, o CEDEAR
        // comprado en dólar-MEP → currency='USD') en un broker ARS (Balanz). El precio
        // por-unidad ya sale en USD de usdLotValue (CEDEAR/acción-AR por .BA÷MEP, resto
        // por NAV/precio USD nativo). Sin esto caía al else (prices[US]=null) → se
        // salteaba del ranking (o, con costo tratado como pesos, %/valor rotos). Gateado
        // a broker ARS: una acción US genuina en broker USD NO entra (usdLotValue le
        // armaría 'AAPL.BA', inexistente) → cae al else que sí usa prices[US] correcto.
        px = usdLotValue(p, prices, tcCedear).priceUsd
      } else if ((p.asset_type === 'CEDEAR' || isArUsdBroker(p.broker)) && !isCrypto(p.asset) && !isFciSym(p.asset) && p.price_override == null) {
        const priceArs = prices[priceSymbol(p.asset, true, p.asset_type)]
        px = priceArs != null ? priceArs / tcCedear : null
      } else {
        // Key normalizada primero (BRK.B → 'BRK-B', la que el fetch pide), fallback
        // a la cruda. CEDEAR solo llega acá con override (la rama .BA lo captura).
        px = p.price_override ?? prices[priceSymbol(p.asset, false, p.asset_type)] ?? prices[p.asset]
      }
      if (px == null) continue
      // Cripto en broker AR (no exchange, sin override) se valúa al dólar cripto:
      // escalamos value e invested por el mismo factor → el % queda invariante.
      const f = cryptoBrokerFactor(p.asset, exchangeBrokers.has(p.broker), p.price_override != null, tcCripto, tcCedear, isAR ? 'ARS' : 'USD')
      const mkt = cripto ? cripto.valueUsd : px * (p.quantity || 0) * f
      // Cost basis = invested + comisiones (igual que la Cartera). Sin las comisiones
      // el % se dispara cuando son parte grande del costo.
      const realCost = (p.invested || 0) + (p.commissions || 0)
      // costInPesos (CEDEAR/activo comprado en pesos en cuenta USD): el costo está en
      // ARS → a USD por el MEP, igual que px. El resto ya está en USD → escala por el
      // factor cripto. Sin esto, mkt(USD) vs invested(ARS) rompía el ratio del guard
      // y clampeaba de más los CEDEARs en pesos (mostraba 0% en vez de su ganancia).
      // costInUsd en broker ARS: costo YA en USD (sin ÷ ni factor). costInPesos: pesos
      // → USD por el MEP. Resto: escala por el factor cripto (1 para lo no-cripto-de-
      // broker) — la acción US en broker USD cae acá y realCost*1 ya está en USD.
      const invested = cripto ? cripto.investedUsd : isAR && costInUsd(p) ? realCost : costInPesos(p) ? realCost / tcCedear : realCost * f
      if (!(invested > 0)) continue
      // Clamp anti-distorsión (igual que computeBrokerValue): un bono per-100 leído
      // como per-1 infla el valor ×100 → pct fantasma. mkt e invested quedan en las
      // MISMAS unidades (USD), así que trustMktValue compara el ratio. Si no se
      // confía, cae a costo → P&L 0 para esta posición.
      const value = trustMktValue(mkt, invested, p.asset_type, p.price_override != null) ? mkt : invested
      const pct = (value - invested) / invested
      if (pct > bestPct) {
        bestPct = pct
        bestAsset = { symbol: p.asset, pct }
      }
    }
    // "Mejor activo" es el de MAYOR rendimiento: si el mejor está en negativo, ningún
    // activo está en verde → no tiene sentido rotularlo "mejor" con un % rojo (ej. el
    // -87,5% absurdo de un bono con costo aún sin recomputar). Mostramos '—'.
    if (bestAsset && bestPct <= 0) bestAsset = null
    return { pnlMonth, pnlMonthMeta: monthDelta, pnlDay, pnlDayMeta: daily, aportado, bestAsset }
  }, [snapshots, positions, prices, compareValue, aportado, brokers, tcCripto, tcCedear])

  // Si en Movimientos se borró algo, Inicio (la primera pantalla con total del
  // celular) lo muestra recalculándose: del último total visto acá al nuevo.
  // Antes del `if (loading) return` (regla: el hook no va después de un return).
  const totalUsd = totals.totalValue + pf.valueUsd
  const recalculo = useRecalculoDeCartera({ total: totalUsd, moneda: 'USD', listo: !loading, pantalla: 'inicio' })
  const fmtRecalculo = (usd) => currency === 'ARS'
    ? `$ ${(usd * tcValuacion).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `US$ ${Number(usd).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const avisoRecalculo = (
    <RecalculoDeCartera cobro={recalculo.cobro} recalculando={recalculo.recalculando}
      total={totalUsd} formato={fmtRecalculo} oculto={hidden} />
  )

  // ⚠️ LA LISTA DE PRIMEROS PASOS SE MONTA DESDE EL PRINCIPIO Y EL ESQUELETO LA
  // ESPERA. Antes vivía sólo en la pantalla terminada: sus pedidos salían recién
  // cuando ésta había cargado, y la lista aparecía después —968 px en el demo—
  // empujando todo hacia abajo justo cuando se iba a tocar una tarjeta (CLS 0,77
  // en 4 de 4 cargas, auditoría 16/11/2026). Ahora va escondida detrás del
  // esqueleto, en el MISMO lugar del árbol en las dos ramas (si cambiara de
  // lugar, React la volvería a crear y arrancaría de cero), y la pantalla se
  // muestra cuando la lista se decidió o venció el tope (useEsperaDeLaLista).
  // Y cuando contestó el fuera de horario (`fdhRespondio`, ver arriba).
  const espera = useEsperaDeLaLista({ desde: !loading, ademas: fdhRespondio })
  const pantallaLista = !loading && espera.lista
  const listaDePrimerosPasos = (
    <div className="px-4 pt-4" hidden={!pantallaLista}>
      <OnboardingChecklist onDecidida={espera.alDecidirse} aLaVista={pantallaLista} />
    </div>
  )

  if (!pantallaLista) {
    return (
      <div className="pb-8" aria-busy="true" aria-live="polite">
        {avisoRecalculo}
        {listaDePrimerosPasos}
        <div className="px-4 py-6 space-y-5">
          <div className="space-y-2">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-12 w-48" />
            <Skeleton className="h-4 w-40" />
          </div>
          <Skeleton className="h-16 w-full rounded-lg" />
          <div className="grid grid-cols-3 gap-3">
            {[0, 1, 2].map(i => <Skeleton key={i} className="h-16 rounded-lg" />)}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="pb-8">
      {avisoRecalculo}
      {/* ── 0. Onboarding checklist (mobile) ────────────────────────────
          Solo visible si el user no completó todos los items. Padding
          horizontal matchea el resto de la home mobile. Es el mismo elemento
          que va escondido en el esqueleto (ver `listaDePrimerosPasos`). */}
      {listaDePrimerosPasos}

      {/* ── 1. Hero balance ─────────────────────────────────────────── */}
      <section className="px-4 pt-5 pb-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <div className="text-[12.5px] text-ink-2 font-medium">
              Tu cartera
            </div>
            <button
              onClick={togglePrivacy}
              className="text-ink-3 hover:text-ink-0 active:text-ink-0 transition-colors"
              title={hidden ? 'Mostrar saldos' : 'Ocultar saldos'}
            >
              {hidden ? <EyeOff size={13} /> : <Eye size={13} />}
            </button>
          </div>
          {/* Botón primario de análisis del portfolio — siempre visible
              y prominente (no es hover-reveal porque mobile). */}
          <AnalyzeButton
            screen="home"
            // Las tres cards de esta pantalla, tal cual las muestra (null =
            // la card dice "—"). Antes la IA recibía el último cierre menos el
            // anterior: sin descontar depósitos y sin la cartera de ahora, o sea
            // otro número que "P&L Día". Ver utils/rendimientoAi.js.
            params={{
              hoy: rendimientoParaIa(kpis.pnlDayMeta),
              mes: rendimientoParaIa(kpis.pnlMonthMeta),
              ultimos_30_dias: rendimientoParaIa(series30d?.rendimiento),
              moneda: currency,
            }}
            subtitle="El mercado y tu cartera hoy"
            label="Analizar"
          />
        </div>
        {totals.pct != null && (
          <div className={`text-[12px] tabular mb-1.5 ${colorClass(totals.pct)} font-medium`}>
            {pctSigned(totals.pct)} histórico
          </div>
        )}

        {/* Balance grande — toggle USD/ARS al tap del badge.
            Fase A: sincronizado con Dashboard via CurrencyContext. */}
        <div className="text-5xl font-medium tabular tracking-tight text-ink-0 leading-none mb-3">
          {hidden
            ? <span className="opacity-40 tracking-[0.2em] select-none">••••••</span>
            : /* Cuenta de un valor al otro al cambiar de moneda, al llegar precios
                 nuevos y —desde el valor que tenía la última vez que se vio—
                 después de un cambio del usuario. Mismo formato de siempre. */
              <NumeroQueCambia clave="inicio:total" moneda={currency} listo={!loading}
                value={currency === 'ARS' ? (totals.totalValue + pf.valueUsd) * tcValuacion : totals.totalValue + pf.valueUsd}
                format={n => `$${fmtNumber(n)}`} conDiferencia={false} desdeCero />}
          <button
            onClick={toggleCurrency}
            className="text-base text-ink-3 ml-1.5 font-normal hover:text-ink-1 active:text-ink-0 transition-colors"
            title={`Cambiar a ${currency === 'USD' ? 'ARS' : 'USD'}`}
          >
            {currency}
          </button>
        </div>
        {sesionFdh && (
          <div className="-mt-1 mb-3 flex flex-col gap-1.5 items-start">
            <ChipFueraDeHorario impacto={impactoFdh} sesion={sesionFdh} moneda={currency} oculto={hidden} className="text-[12px]"
              monto={currency === 'ARS' ? impactoFdh.total.ars : impactoFdh.total.usd}
              pctFraccion={impactoFdh.total.pct} />
            <SiAbrieraAsi sesion={sesionFdh} moneda={currency} oculto={hidden}
              total={(currency === 'ARS' ? (totals.totalValue + pf.valueUsd) * tcValuacion : totals.totalValue + pf.valueUsd)
                + (currency === 'ARS' ? impactoFdh.total.ars : impactoFdh.total.usd)} />
          </div>
        )}

        {/* Sparkline 30d con delta del MISMO período (no histórico) */}
        {series30d ? (
          <Panel padding="sm">
            <div className="flex items-baseline justify-between mb-1.5">
              <div className="flex items-center gap-1.5">
                <span className="text-[12.5px] text-ink-2 font-medium">
                  {series30d.desde ? `Desde el ${fechaCorta(series30d.desde)}` : 'Últimos 30 días'}
                </span>
                {series30d.deltaPct != null && (
                  <span className={`inline-flex items-center gap-0.5 text-xs font-medium tabular ${series30d.positive ? 'text-rendi-pos' : 'text-rendi-neg'}`}>
                    {series30d.positive
                      ? <TrendingUp size={11} strokeWidth={1.75} />
                      : <TrendingDown size={11} strokeWidth={1.75} />}
                    {pctSigned(series30d.deltaPct)}
                  </span>
                )}
              </div>
              {series30d.deltaUsd != null ? (
                <span className={`text-xs tabular ${series30d.positive ? 'text-rendi-pos' : 'text-rendi-neg'}`}>
                  {hidden ? '••••••' : `${series30d.positive ? '+' : '−'}$${fmtNumber(Math.abs(currency === 'ARS' ? series30d.deltaUsd * tcMep : series30d.deltaUsd))}`}
                </span>
              ) : (
                <span className="text-[11px] text-ink-3">sin rendimiento medible</span>
              )}
            </div>
            <div className="h-12 -mx-1">
              <MiniSparkline
                data={series30d.values}
                positive={series30d.positive}
                width={400}
                height={48}
              />
            </div>
            <div className="flex items-baseline justify-between mt-1.5 text-[10px] text-ink-3">
              {/* En pesos, cada punta a SU dólar: la de hace 30 días al dólar elegido
                  de esa fecha (no al de hoy: así no parecía que la cartera creció
                  lo que subió el dólar), y la de hoy al MEP de hoy — la serie está
                  medida al MEP (`valorAlMep`), igual que el gráfico del Dashboard. */}
              <span className="tabular">Hace 30d · {hidden ? '••••••' : `$${fmtNumber(currency === 'ARS' ? series30d.first * getHistoricalFx(series30d.firstDate) : series30d.first)}`}</span>
              <span className="tabular">Hoy · {hidden ? '••••••' : `$${fmtNumber(currency === 'ARS' ? series30d.last * tcMep : series30d.last)}`}</span>
            </div>
          </Panel>
        ) : (
          /* ⚠️ ESTE MENSAJE ERA FALSO PARA CASI TODOS LOS QUE LO VEÍAN. Decía
             "Cargá tus snapshots diarios" — o sea le pedía al usuario que hiciera
             algo que YA HIZO: medido en la copia de producción del 16/08, de los
             174 que se quedaban sin sparkline, 168 TENÍAN ≥2 snapshots (el uid 107
             tiene 57). Lo que les falta no son snapshots: es que los que tienen
             sean MEDICIONES a precio de mercado y no la contabilidad que copió el
             import. Pedirle al usuario que repita lo que ya hizo es peor que no
             decirle nada. */
          <Panel padding="sm" className="text-[11px] text-ink-3 leading-snug">
            {sinMedicion
              ? <>
                  <span className="text-ink-2 font-medium">Todavía no podemos medir tu evolución.</span>{' '}
                  {textoSinMedicion(sinMedicion)}
                </>
              : 'Cargá tus snapshots diarios para ver la evolución 30d.'}
          </Panel>
        )}
      </section>

      {/* ── 1.5 Pre y post mercado — sólo existe en esas franjas ─────── */}
      <div className="px-4 pb-4 empty:hidden">
        <FueraDeHorarioMercado cartera={carteraFdh} datos={fdh} moneda={currency} oculto={hidden} />
      </div>

      {/* ── 2. KPI strip 2x2 ────────────────────────────────────────── */}
      <section className="px-4 mb-5">
        <Panel padding="none" className="grid grid-cols-2 overflow-hidden">
          <KpiCell
            label={kpis.pnlDayMeta && kpis.pnlDayMeta.dayDiff > 1 ? `P&L ${kpis.pnlDayMeta.dayDiff}d` : 'P&L Día'}
            value={hidden ? '••••••' : (kpis.pnlDay != null ? `${kpis.pnlDay >= 0 ? '+' : '−'}$${fmtNumber(Math.abs(currency === 'ARS' ? kpis.pnlDay * tcValuacion : kpis.pnlDay))}` : (sinMedicion ? 'Sin medir' : '—'))}
            // Qué mide (Nico, 03/12, «Camino 1»): en dólares desde la foto de
            // anoche, como la tarjeta «Hoy» del Dashboard. «Var. día» de la
            // Cartera mide papel por papel y puede dar distinto.
            // Va en su propio renglón (`note`), gris y que puede partirse: pegado
            // al % no entraba en la mitad de 375 px, se partía en dos líneas
            // apretadas y quedaba pintado del color de la ganancia o la pérdida.
            sub={kpis.pnlDay != null && kpis.pnlDayMeta ? pctSigned(kpis.pnlDayMeta.pct)
                 : (sinMedicion ? 'todavía no medimos tu cartera' : null)}
            note={kpis.pnlDay != null && kpis.pnlDayMeta ? enDolaresDesde(kpis.pnlDayMeta, currency) : null}
            subTone={kpis.pnlDay != null ? (kpis.pnlDay >= 0 ? 'pos' : 'neg') : null}
            tone={kpis.pnlDay != null ? (kpis.pnlDay >= 0 ? 'pos' : 'neg') : null}
            bordered
          />
          <KpiCell
            label="P&L Mes"
            value={hidden ? '••••••' : (kpis.pnlMonth != null ? `${kpis.pnlMonth >= 0 ? '+' : '−'}$${fmtNumber(Math.abs(currency === 'ARS' ? kpis.pnlMonth * tcValuacion : kpis.pnlMonth))}` : (sinMedicion ? 'Sin medir' : '—'))}
            sub={kpis.pnlMonth != null && kpis.pnlMonthMeta ? pctSigned(kpis.pnlMonthMeta.pct)
                 : (sinMedicion ? 'todavía no medimos tu cartera' : null)}
            subTone={kpis.pnlMonth != null ? (kpis.pnlMonth >= 0 ? 'pos' : 'neg') : null}
            tone={kpis.pnlMonth != null ? (kpis.pnlMonth >= 0 ? 'pos' : 'neg') : null}
            bordered
            leftBorder
          />
          <KpiCell
            label="Capital aportado"
            value={hidden ? '••••••' : (kpis.aportado > 0 ? aportadoTexto(currency === 'ARS' ? aportes.ars : kpis.aportado) : '—')}
            sub={`${currency} neto`}
            topBorder
          />
          <KpiCell
            label="Mejor activo"
            value={kpis.bestAsset ? kpis.bestAsset.symbol : '—'}
            sub={kpis.bestAsset ? pctSigned(kpis.bestAsset.pct) : null}
            subTone={kpis.bestAsset?.pct >= 0 ? 'pos' : 'neg'}
            topBorder
            leftBorder
          />
        </Panel>
      </section>

      {/* ── 2.5. Cómo viene ESTE año ───────────────────────────────
          Reemplaza la línea "vs el S&P 500" que comparaba toda la historia en un
          solo número. Una línea: el año en curso, el veredicto contra el índice
          y la puerta a Reportes, que tiene el año por año con las métricas. */}
      {totals.totalValue > 0 && (
        <section className="px-4 mb-5">
          <YearReturnLine />
        </section>
      )}

      {/* ── 3. Hoy en tu cartera ───────────────────────────────────── */}
      <section className="px-4 mb-5">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-[12.5px] text-ink-2 font-medium">
            Hoy en tu cartera
          </h2>
          <Link
            to="/posiciones"
            className="text-[12.5px] text-ink-2 hover:text-ink-0 inline-flex items-center gap-1 font-medium"
          >
            Ver todas <ArrowRight size={11} strokeWidth={1.75} />
          </Link>
        </div>
        <PersonalLayer />
      </section>

      {/* ── 4. Termómetro del mercado (pieza 7, el mismo recuadro que Home) */}
      <section className="px-4 mb-5">
        <Termometro />
      </section>

      {/* ── 4b. Heatmap S&P ────────────────────────────────────────── */}
      <section className="px-4 mb-5">
        <h2 className="text-[12.5px] text-ink-2 mb-2 font-medium">
          S&P 500 hoy
        </h2>
        <Heatmap defaultMarket="sp500" />
      </section>

      {/* ── 5. Movers del día (el título lo pone MoversRail) ───────── */}
      <section className="px-4 mb-5">
        <MoversRail market="sp500" />
      </section>

      {/* ── 6. Watchlist ───────────────────────────────────────────── */}
      <section className="px-4 mb-5">
        <Watchlist />
      </section>

      {/* ── 7. Noticias + Eventos (apilados en mobile) ─────────────── */}
      <section className="px-4 mb-5">
        <AskAIAbout topic="news" subtitle="Tus noticias del período">
          <NewsPreview />
        </AskAIAbout>
      </section>
      <section className="px-4">
        <AskAIAbout topic="events" subtitle="Tus eventos próximos">
          <EventsPreview />
        </AskAIAbout>
      </section>
    </div>
  )
}

// ─── KpiCell mobile ───────────────────────────────────────────────────────

export function KpiCell({ label, value, sub, note = null, tone, subTone, bordered, leftBorder, topBorder }) {
  const valueColor =
    tone === 'pos' ? 'text-rendi-pos'
    : tone === 'neg' ? 'text-rendi-neg'
    : 'text-ink-0'
  const subColor =
    subTone === 'pos' ? 'text-rendi-pos'
    : subTone === 'neg' ? 'text-rendi-neg'
    : 'text-ink-3'
  return (
    <div className={`px-3 py-3 ${leftBorder ? 'border-l border-line/40' : ''} ${topBorder ? 'border-t border-line/40' : ''}`}>
      <div className="text-[12.5px] text-ink-2 mb-1.5 leading-none font-medium">
        {label}
      </div>
      <div className={`text-base font-medium tabular leading-none ${valueColor}`}>
        {value}
      </div>
      {sub && (
        <div className={`text-[10px] tabular mt-1 leading-none ${subColor}`}>
          {sub}
        </div>
      )}
      {/* Qué mide el número (hoy, sólo «P&L Día»: utils/queMideHoy.js). */}
      {note && (
        <div className="text-[10px] mt-1 leading-snug text-ink-3">{note}</div>
      )}
    </div>
  )
}

function fmtNumber(n) {
  if (n == null || isNaN(n)) return '—'
  return Math.round(n).toLocaleString('es-AR')
}
