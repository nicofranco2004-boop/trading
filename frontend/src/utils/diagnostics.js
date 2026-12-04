import { pctTxt, pctVar, decimalesFinos } from './format'
import { classifyAsset } from './assetClass'
import { OCULTO } from './ocultarSaldos'
// diagnostics.js
// ──────────────
// Motor de diagnóstico del portfolio. La idea es que existan MUCHOS
// generadores y que cada visita el usuario vea solo los más relevantes para
// su situación actual + algo de variedad día a día.
//
// Cómo funciona:
//  1. Cada generador es una función pura (data) => null | { id, severity, category, text }
//     Devuelve null si no aplica → no se muestra.
//  2. selectDiagnostics() agarra todos, ordena por severidad, y dentro de la
//     misma severidad rota por día calendario. Eso da variedad sin perder lo
//     importante: lo urgente siempre está arriba; lo informativo va rotando.
//
// Severidad:
//  • urgent   → rojo. Riesgo concreto y elevado.
//  • warn     → ámbar. Cosa a mirar.
//  • info     → slate. Observación neutra / educativa.
//  • positive → emerald. Hábito o métrica buena.
//
// Convención: para resaltar números/nombres en el bullet, envolverlos en
// **dobles asteriscos**. La UI los renderiza en negrita.

// ─── Helpers ────────────────────────────────────────────────────────────────

// «Ocultar saldos»: mientras `selectDiagnostics` arma los textos con
// `data.oculto`, los montos salen tapados (los % no pasan por acá). Es el único
// formateador de plata de este archivo: un texto nuevo que lo use ya nace tapado.
let ocultarMontos = false
const fmtUsd = (n) => {
  if (n == null || !isFinite(n)) return '—'
  if (ocultarMontos) return OCULTO
  return `${n >= 0 ? '+' : '−'}USD ${Math.abs(n).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
}

// Hash determinístico de un string → entero. Usado para tie-break diario
// estable: el mismo día se ve la misma rotación, pero entre días varía.
function hashString(s) {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  return h
}

function dayOfYearKey(date = new Date()) {
  // YYYY-DDD donde DDD = día del año. Cambia cada día calendario.
  const start = Date.UTC(date.getUTCFullYear(), 0, 0)
  const diff = date.getTime() - start
  const dayOfYear = Math.floor(diff / 86_400_000)
  return `${date.getUTCFullYear()}-${dayOfYear}`
}

// ─── Generadores ────────────────────────────────────────────────────────────
// Cada uno se centra en UN aspecto del portfolio. Convención: si la condición
// no aplica, devolver null. No emitir bullets vagos: si no hay un dato concreto
// para citar, no es útil mostrar la observación.

export const DIAGNOSTIC_GENERATORS = [
  // ─── Riesgo / concentración ─────────────────────────────────────────────
  {
    id: 'concentration_extreme',
    category: 'Riesgo',
    severity: 'urgent',
    generate: ({ pieData, totalPortfolio }) => {
      if (!pieData || !pieData.length || !totalPortfolio) return null
      const top = [...pieData].sort((a, b) => b.value - a.value)[0]
      const sharePct = (top.value / totalPortfolio) * 100
      // Un solo activo no puede ser >100% de la cartera: si sale así, el total está
      // distorsionado (cash muy negativo, o una valuación que no cierra) → no mostramos
      // un número absurdo (ej. 689%). El clamp de holdingValueUsd ya evita el caso más
      // común (bono con precio per-100/no reconocido), esto es el cinturón de seguridad.
      if (!isFinite(sharePct) || sharePct < 50 || sharePct > 110) return null
      const shownPct = Math.min(sharePct, 100)   // ~101% por redondeo de valuación → 100
      const impact = shownPct * 0.2
      return `**${top.name}** representa el **${shownPct.toFixed(0).replace('.', ',')}%** de tu cartera. Una caída del 20% en ese activo se traduce en **−${impact.toFixed(1).replace('.', ',')}%** sobre el total.`
    },
  },
  {
    id: 'concentration_high',
    category: 'Riesgo',
    severity: 'warn',
    generate: ({ pieData, totalPortfolio }) => {
      if (!pieData || !pieData.length || !totalPortfolio) return null
      const top = [...pieData].sort((a, b) => b.value - a.value)[0]
      const sharePct = (top.value / totalPortfolio) * 100
      if (sharePct < 35 || sharePct >= 50) return null
      return `**${top.name}** pesa **${sharePct.toFixed(0).replace('.', ',')}%** del portfolio. Concentración elevada en un único activo.`
    },
  },
  {
    id: 'concentration_top3',
    category: 'Riesgo',
    severity: 'warn',
    generate: ({ concentration }) => {
      if (!concentration || concentration.sharePct < 80) return null
      const top = concentration.top3 || []
      const n = top.length
      const names = top.map(t => t.asset).join(', ')
      return `El **${concentration.sharePct.toFixed(0).replace('.', ',')}%** de la cartera está concentrado en ${n} activo${n === 1 ? '' : 's'}: **${names}**.`
    },
  },
  {
    id: 'broker_concentration',
    category: 'Riesgo',
    severity: 'warn',
    generate: ({ brokerConcentration }) => {
      if (!brokerConcentration || brokerConcentration.top.sharePct < 70) return null
      return `**${brokerConcentration.top.sharePct.toFixed(0).replace('.', ',')}%** de tu capital está custodiado en **${brokerConcentration.top.name}**. Si ese broker tuviera un problema operativo o regulatorio, todo tu capital quedaría expuesto. Diversificar entre brokers reduce ese riesgo.`
    },
  },
  {
    id: 'asset_class_concentration',
    category: 'Riesgo',
    severity: 'warn',
    generate: ({ assetTypeBreakdown }) => {
      if (!assetTypeBreakdown || !assetTypeBreakdown.length) return null
      const top = [...assetTypeBreakdown].sort((a, b) => b.sharePct - a.sharePct)[0]
      if (top.sharePct < 70) return null
      return `**${top.sharePct.toFixed(0).replace('.', ',')}%** de la cartera está en una sola clase de activo (**${top.type}**). Diversificar entre instrumentos reduce la sensibilidad a un mismo factor.`
    },
  },
  {
    id: 'few_assets',
    category: 'Riesgo',
    severity: 'info',
    generate: ({ pieData }) => {
      if (!pieData) return null
      const n = pieData.length
      if (n === 0 || n >= 4) return null
      return `Tenés **${n} ${n === 1 ? 'activo' : 'activos'}** en cartera. Diversificación limitada: cada movimiento individual impacta de forma desproporcionada en el total.`
    },
  },

  // ─── Performance / atribución ──────────────────────────────────────────
  {
    id: 'growth_from_deposits',
    category: 'Performance',
    severity: 'warn',
    generate: ({ discipline }) => {
      if (!discipline || !discipline.deposits || !discipline.pnl) return null
      // Share de aportes en el MOVIMIENTO del portfolio = |aportes| / (|aportes| + |pnl|).
      // El denominador es la suma de magnitudes → siempre en [0,100]. Antes dividía
      // por |aportes+pnl|, que con pnl<0 (cartera en pérdida) daba >100%. Coincide
      // con la barra de atribución (PerformanceAttribution) que ya normalizaba así.
      const denom = Math.abs(discipline.deposits) + Math.abs(discipline.pnl)
      if (denom <= 0) return null
      const depositShare = (Math.abs(discipline.deposits) / denom) * 100
      if (depositShare < 70) return null
      return `El **${depositShare.toFixed(0).replace('.', ',')}%** del crecimiento de tu portfolio proviene de aportes, no del rendimiento del mercado. La performance real es la que genera tu capital existente.`
    },
  },
  {
    id: 'growth_from_market',
    category: 'Performance',
    severity: 'positive',
    generate: ({ discipline }) => {
      if (!discipline || !discipline.deposits || !discipline.pnl) return null
      // Complemento de growth_from_deposits: mismo denominador |aportes|+|pnl|
      // para que ambos shares sumen 100% y ninguno pase de 100.
      const denom = Math.abs(discipline.deposits) + Math.abs(discipline.pnl)
      if (denom <= 0 || discipline.pnl <= 0) return null
      const pnlShare = (discipline.pnl / denom) * 100
      if (pnlShare < 60) return null
      return `El **${pnlShare.toFixed(0).replace('.', ',')}%** del crecimiento proviene del rendimiento del mercado, no de aportes nuevos. Indicador positivo de gestión.`
    },
  },
  {
    id: 'gain_concentration',
    category: 'Performance',
    severity: 'warn',
    generate: ({ assetContribFull, totalResult }) => {
      if (!assetContribFull || !assetContribFull.length || !totalResult || totalResult <= 0) return null
      const positive = assetContribFull.filter(x => x.pnl > 0)
      if (!positive.length) return null
      const totalGains = positive.reduce((s, x) => s + x.pnl, 0)
      const top = positive.sort((a, b) => b.pnl - a.pnl)[0]
      const share = (top.pnl / totalGains) * 100
      if (share < 50) return null
      return `El **${share.toFixed(0).replace('.', ',')}%** de tus ganancias proviene de **${top.asset}**. Sin esa posición, el rendimiento se reduce significativamente.`
    },
  },
  {
    id: 'underperform_benchmark',
    category: 'Performance',
    severity: 'warn',
    generate: ({ vsSp500, currency }) => {
      if (currency !== 'USD' || !vsSp500 || vsSp500.pct == null) return null
      if (vsSp500.pct >= -5) return null
      return `Tu portfolio rinde **${Math.abs(vsSp500.pct).toFixed(1).replace('.', ',')}%** por debajo del **S&P 500**. Si la brecha persiste, conviene evaluar si la gestión activa justifica el costo frente a un índice.`
    },
  },
  {
    id: 'outperform_benchmark',
    category: 'Performance',
    severity: 'positive',
    generate: ({ vsSp500, currency }) => {
      if (currency !== 'USD' || !vsSp500 || vsSp500.pct == null) return null
      if (vsSp500.pct < 5) return null
      return `Tu portfolio rinde **+${vsSp500.pct.toFixed(1).replace('.', ',')}%** por encima del **S&P 500**, el índice de referencia del mercado de acciones de EEUU.`
    },
  },
  {
    id: 'beat_inflation_ars',
    category: 'Performance',
    severity: 'positive',
    // `vsInflacion` es LA respuesta a "¿le ganás a la inflación?" (benchmarkSim
    // `veredictoInflacion`): tu patrimonio de hoy, a precio de mercado, contra la
    // misma plata ajustada por inflación INDEC. Es el mismo número que la celda
    // "Inflación" de las alternativas, así que este hallazgo no la puede
    // contradecir. Antes cada uno deflactaba por su cuenta un retorno en pesos
    // armado sobre la cadena al costo (ver el comentario de `veredictoInflacion`).
    generate: ({ vsInflacion, currency }) => {
      if (currency !== 'ARS' || !vsInflacion || !isFinite(vsInflacion.pct)) return null
      if (vsInflacion.pct < 0) return null
      return `Tu cartera le gana a la inflación INDEC: hoy vale **${pctTxt(vsInflacion.pct, decimalesFinos(vsInflacion.pct, 1))}** más que la misma plata ajustada por inflación.`
    },
  },
  {
    id: 'lose_to_inflation_ars',
    category: 'Performance',
    severity: 'warn',
    // Mismo número que beat_inflation_ars y que la celda "Inflación".
    generate: ({ vsInflacion, currency }) => {
      if (currency !== 'ARS' || !vsInflacion || !isFinite(vsInflacion.pct)) return null
      if (vsInflacion.pct >= 0) return null
      // decimalesFinos: el mismo número que la celda "Inflación" de las
      // alternativas (−0,03 → "0,03%", no "0,0%").
      return `Tu cartera vale **${pctTxt(Math.abs(vsInflacion.pct), decimalesFinos(vsInflacion.pct, 1))}** menos que la misma plata ajustada por la inflación INDEC. Hay pérdida de poder adquisitivo en términos reales.`
    },
  },

  // ─── Drawdown ───────────────────────────────────────────────────────────
  {
    id: 'drawdown_severe',
    category: 'Riesgo',
    severity: 'urgent',
    generate: ({ drawdown }) => {
      if (!drawdown || drawdown.current >= -20) return null
      return `Drawdown profundo: **${pctTxt(drawdown.current, 1)}** desde el máximo histórico. Mantené tu plan — las decisiones impulsivas en esta zona suelen consolidar pérdidas.`
    },
  },
  {
    id: 'drawdown_moderate',
    category: 'Riesgo',
    severity: 'warn',
    generate: ({ drawdown }) => {
      if (!drawdown || drawdown.current >= -10 || drawdown.current < -20) return null
      return `Drawdown del **${pctTxt(drawdown.current, 1)}** desde el máximo histórico. Caída habitual del mercado — revisá si tu tesis de inversión sigue intacta.`
    },
  },
  {
    id: 'at_highs',
    category: 'Performance',
    severity: 'positive',
    generate: ({ drawdown }) => {
      if (!drawdown || drawdown.current < -1 || drawdown.max == null) return null
      if (drawdown.max > -3) return null  // sin drawdown histórico relevante, no es noticia
      return `Tu portfolio está en máximos históricos. Recuperado de un drawdown previo del **${Math.abs(drawdown.max).toFixed(1).replace('.', ',')}%**.`
    },
  },

  // ─── Comportamiento (operaciones cerradas) ──────────────────────────────
  {
    id: 'profit_factor_low_winrate_high',
    category: 'Comportamiento',
    severity: 'warn',
    generate: ({ winRate, profitFactor }) => {
      if (!winRate || !profitFactor || winRate.wins + winRate.losses < 5) return null
      if (winRate.pct < 60 || profitFactor.profitFactor >= 1) return null
      return `Win rate alto (**${winRate.pct.toFixed(0).replace('.', ',')}%**) pero profit factor de **${profitFactor.profitFactor.toFixed(2)}**: las pérdidas individuales superan a las ganancias. El sistema acierta más de lo que falla, pero pierde dinero neto.`
    },
  },
  {
    id: 'profit_factor_strong',
    category: 'Comportamiento',
    severity: 'positive',
    generate: ({ profitFactor }) => {
      if (!profitFactor || profitFactor.profitFactor === Infinity) return null
      if (profitFactor.profitFactor < 2) return null
      return `Profit factor de **${profitFactor.profitFactor.toFixed(1).replace('.', ',')}**: por cada dólar perdido, generás ${profitFactor.profitFactor.toFixed(1).replace('.', ',')}. Sistema con expectativa positiva sólida.`
    },
  },
  {
    id: 'disposition_effect',
    category: 'Comportamiento',
    severity: 'warn',
    generate: ({ holdTime }) => {
      if (!holdTime || holdTime.avgWin == null || holdTime.avgLoss == null) return null
      // Disposition effect = cortás ganadoras rápido, aguantás perdedoras
      if (holdTime.avgLoss <= holdTime.avgWin * 1.4) return null
      return `Sostenés perdedoras durante **${holdTime.avgLoss.toFixed(0)}d** en promedio frente a **${holdTime.avgWin.toFixed(0)}d** en las ganadoras. Patrón consistente con el "disposition effect", un sesgo conductual que erosiona retornos a largo plazo.`
    },
  },
  {
    id: 'cuts_losses_early',
    category: 'Comportamiento',
    severity: 'positive',
    generate: ({ holdTime }) => {
      if (!holdTime || holdTime.avgWin == null || holdTime.avgLoss == null) return null
      if (holdTime.avgWin <= holdTime.avgLoss * 1.4) return null
      return `Dejás correr ganadoras (**${holdTime.avgWin.toFixed(0)}d**) y cortás perdedoras temprano (**${holdTime.avgLoss.toFixed(0)}d**). Disciplina opuesta al disposition effect.`
    },
  },
  {
    id: 'low_sample_size',
    category: 'Comportamiento',
    severity: 'info',
    generate: ({ winRate }) => {
      if (!winRate) return null
      const total = winRate.wins + winRate.losses
      if (total === 0 || total >= 10) return null
      return `Muestra de **${total} ${total === 1 ? 'operación cerrada' : 'operaciones cerradas'}**. Métricas como win rate y profit factor requieren más historial para ser estadísticamente significativas.`
    },
  },

  // ─── Generadores nuevos (Sprint restructure 2026-05-27) ────────────────
  // Cubren las 5 métricas que antes vivían en la sección "Tu estilo de
  // inversor" (que eliminamos para evitar duplicación con el tab
  // "Comportamiento" del nav). Ahora rotan como observaciones del
  // diagnóstico principal.
  // (Se removió 'best_trade_celebration': era redundante con 'best_realized_op'
  //  más abajo — mismo dato bestWorstOp.best, mismo mensaje "Tu mejor operación
  //  cerrada fue…" → mostraba dos cards positivas casi idénticas. Se conserva
  //  'best_realized_op', que tiene umbral mínimo (>50) para evitar ruido.)
  {
    id: 'winrate_balanced_summary',
    category: 'Comportamiento',
    severity: 'info',
    generate: ({ winRate, profitFactor }) => {
      if (!winRate || !profitFactor) return null
      const total = winRate.wins + winRate.losses
      if (total < 10) return null  // bajo sample size lo cubre otro generador
      // Solo disparamos cuando NO disparan los otros generators de win rate
      // específicos. Caso: win rate normal (no extremo) Y profit factor sano.
      if (winRate.pct >= 60 && profitFactor.profitFactor < 1) return null  // ya cubre profit_factor_low_winrate_high
      if (profitFactor.profitFactor >= 2) return null  // ya cubre profit_factor_strong
      const pf = profitFactor.profitFactor === Infinity ? '∞' : profitFactor.profitFactor.toFixed(2).replace('.', ',')
      return `Win rate **${winRate.pct.toFixed(0).replace('.', ',')}%** (${winRate.wins} ganadoras vs ${winRate.losses} perdedoras), profit factor **${pf}**. Métricas dentro de un rango normal.`
    },
  },
  {
    id: 'hold_time_summary',
    category: 'Comportamiento',
    severity: 'info',
    generate: ({ holdTime }) => {
      if (!holdTime || holdTime.avg == null || holdTime.count < 3) return null
      const d = holdTime.avg
      // Categorizar el estilo: <30d = trader corto, 30-180 = mediano, >180 = largo
      let estilo
      if (d < 30) estilo = 'trader de corto plazo'
      else if (d < 180) estilo = 'horizonte intermedio'
      else estilo = 'inversor de largo plazo'
      return `Sostenés posiciones **${d.toFixed(0)} días** en promedio (${estilo}). Si bancás trades más de 1 año, en Argentina entran en régimen de plazo largo (relevante para tu contador).`
    },
  },
  {
    id: 'commissions_high',
    category: 'Comportamiento',
    severity: 'warn',
    generate: ({ commissionsStats }) => {
      if (!commissionsStats || commissionsStats.total <= 0) return null
      if (commissionsStats.pctOfGrossWin == null || commissionsStats.pctOfGrossWin < 15) return null
      return `Pagaste **${fmtUsd(commissionsStats.total)}** en comisiones — el **${commissionsStats.pctOfGrossWin.toFixed(1).replace('.', ',')}%** de tus ganancias brutas. Revisá si conviene operar menos o cambiar de broker.`
    },
  },
  {
    id: 'commissions_summary',
    category: 'Comportamiento',
    severity: 'info',
    generate: ({ commissionsStats }) => {
      if (!commissionsStats || commissionsStats.total <= 0) return null
      // Solo dispara si NO disparó el warn (comisiones < 15% de ganancias)
      if (commissionsStats.pctOfGrossWin != null && commissionsStats.pctOfGrossWin >= 15) return null
      const tag = commissionsStats.pctOfGrossWin != null && commissionsStats.pctOfGrossWin >= 5
        ? ` (${commissionsStats.pctOfGrossWin.toFixed(1).replace('.', ',')}% de tus ganancias brutas)`
        : ''
      return `Comisiones acumuladas: **${fmtUsd(commissionsStats.total)}** sobre ${commissionsStats.count} ${commissionsStats.count === 1 ? 'operación' : 'operaciones'}${tag}. Costo razonable en relación a lo generado.`
    },
  },

  // ─── Cash / asignación ──────────────────────────────────────────────────
  {
    id: 'cash_heavy',
    category: 'Asignación',
    severity: 'warn',
    generate: ({ positions, totalPortfolio, brokers, tcValuacion }) => {
      if (!positions || !totalPortfolio || !brokers || !tcValuacion) return null
      const arsBrokerSet = new Set(brokers.filter(b => b.currency === 'ARS').map(b => b.name))
      // Convertimos cada cash a USD según la moneda de su broker (mismo patrón
      // que fx_cash_ars_exposure): ARS → /tcValuacion, el resto ya está en USD.
      const cashUsd = positions
        .filter(p => p.is_cash)
        .reduce((s, p) => s + (arsBrokerSet.has(p.broker) ? (p.invested || 0) / tcValuacion : (p.invested || 0)), 0)
      const sharePct = (cashUsd / totalPortfolio) * 100
      if (sharePct < 30) return null
      return `**${sharePct.toFixed(0).replace('.', ',')}%** del portfolio está en cash. Aporta liquidez para aprovechar correcciones del mercado, pero también limita el rendimiento si el mercado tiene una tendencia alcista sostenida.`
    },
  },
  {
    id: 'cash_low',
    category: 'Asignación',
    severity: 'info',
    generate: ({ positions, totalPortfolio, brokers, tcValuacion }) => {
      if (!positions || !totalPortfolio || !brokers || !tcValuacion) return null
      const arsBrokerSet = new Set(brokers.filter(b => b.currency === 'ARS').map(b => b.name))
      // Convertimos cada cash a USD según la moneda de su broker; sin esto el
      // cash ARS (pesos) se sumaba crudo como si fuera USD e inflaba el % ~1400×.
      const cashUsd = positions
        .filter(p => p.is_cash)
        .reduce((s, p) => s + (arsBrokerSet.has(p.broker) ? (p.invested || 0) / tcValuacion : (p.invested || 0)), 0)
      const sharePct = (cashUsd / totalPortfolio) * 100
      if (sharePct >= 5 || sharePct < 0.5) return null
      return `Solo **${sharePct.toFixed(1).replace('.', ',')}%** del portfolio en cash. Una reserva mayor te permitiría aprovechar correcciones del mercado.`
    },
  },

  // ─── Posiciones abiertas ────────────────────────────────────────────────
  {
    id: 'open_loss_significant',
    category: 'Posiciones abiertas',
    severity: 'warn',
    generate: ({ openExtremes, totalPortfolio }) => {
      if (!openExtremes || !openExtremes.worst || openExtremes.worst.pnl_usd >= 0) return null
      const lossPct = (Math.abs(openExtremes.worst.pnl_usd) / (totalPortfolio || 1)) * 100
      if (lossPct < 3) return null
      // pnl_pct viene en escala de porcentaje (Insights.aiByAsset lo arma ×100).
      const pctPerdida = openExtremes.worst.pnl_pct != null ? ` (${pctVar(openExtremes.worst.pnl_pct, 1)})` : ''
      return `**${openExtremes.worst.asset}** acumula la mayor pérdida no realizada: **${fmtUsd(openExtremes.worst.pnl_usd)}**${pctPerdida}. Revisá si la tesis original sigue vigente o si conviene reasignar capital.`
    },
  },
  {
    id: 'open_winner_strong',
    category: 'Posiciones abiertas',
    // Una ganancia no realizada concentrada NO es un insight positivo:
    // es una alerta — el texto mismo dice 'una corrección podría reducir
    // o eliminar esta ganancia'. Es un riesgo de paper gains que conviene
    // realizar parcialmente. Por eso va en severity='warn', no 'positive'.
    severity: 'warn',
    generate: ({ openExtremes }) => {
      if (!openExtremes || !openExtremes.best || openExtremes.best.pnl_usd <= 0) return null
      if (openExtremes.best.pnl_pct == null || openExtremes.best.pnl_pct < 30) return null
      return `**${openExtremes.best.asset}** acumula **${pctVar(openExtremes.best.pnl_pct, 1)}** de ganancia no realizada. Una corrección del mercado podría reducir o eliminar esta ganancia hasta que la posición se cierre — las ganancias no realizadas se materializan solo al vender.`
    },
  },

  // ─── Currency ───────────────────────────────────────────────────────────
  {
    id: 'high_ars_exposure',
    category: 'Moneda',
    severity: 'warn',
    // NOTA: usa `brokerPieData` (por broker), no `pieData` (que está por activo).
    // Filtra por nombre de broker → solo tiene sentido sobre el agregado por broker.
    generate: ({ brokerPieData, totalPortfolio, brokers }) => {
      if (!brokerPieData || !brokers || !totalPortfolio) return null
      const arsBrokerSet = new Set(brokers.filter(b => b.currency === 'ARS').map(b => b.name))
      const arsValue = brokerPieData.filter(p => arsBrokerSet.has(p.name)).reduce((s, p) => s + p.value, 0)
      const sharePct = (arsValue / totalPortfolio) * 100
      if (sharePct < 60) return null
      return `**${sharePct.toFixed(0).replace('.', ',')}%** de la cartera está custodiada en brokers ARS. Tu rendimiento medido en USD depende de lo que se mueva el dólar (el MEP, o el CCL si lo elegiste para valuar).`
    },
  },
  {
    // Cash ARS específicamente: el USD-equivalente fluctúa con el dólar de
    // valuación (`tcValuacion`: MEP, o CCL si el usuario lo eligió; decía «blue»,
    // corregido 04/12 junto con el globo del Dashboard) sin que
    // hagas trades. Esa "ganancia/pérdida" cambia el Dashboard pero queda
    // invisible en el Resumen Mensual (que se cerró al blue del momento).
    // Esta es la razón principal por la que Dashboard ≠ Monthly capital_final.
    id: 'fx_cash_ars_exposure',
    category: 'Moneda',
    severity: 'info',
    generate: ({ positions, totalPortfolio, brokers, tcValuacion }) => {
      if (!positions || !brokers || !totalPortfolio || !tcValuacion) return null
      const arsBrokerSet = new Set(brokers.filter(b => b.currency === 'ARS').map(b => b.name))
      const cashArs = positions
        .filter(p => p.is_cash && arsBrokerSet.has(p.broker))
        .reduce((s, p) => s + (p.invested || 0), 0)
      if (cashArs <= 0) return null
      const cashUsd = cashArs / tcValuacion
      const sharePct = (cashUsd / totalPortfolio) * 100
      if (sharePct < 5) return null
      // Sensibilidad a un movimiento del 10% del blue
      const sensUsd = cashUsd * 0.1
      return `**${sharePct.toFixed(0).replace('.', ',')}%** del portfolio (≈ **${fmtUsd(cashUsd)}**) está en cash ARS. Una variación del 10% en el dólar (MEP, o CCL si lo elegiste para valuar) mueve tu valor en USD aproximadamente ±**${fmtUsd(sensUsd)}** sin operaciones — esto explica buena parte de la diferencia entre Dashboard y Resumen Mensual.`
    },
  },

  // ═════════════════════════════════════════════════════════════════════════
  // BLOQUE 2 — Reglas de comportamiento, costos, consistencia y oportunidad.
  // ═════════════════════════════════════════════════════════════════════════

  // ─── Actividad operativa ────────────────────────────────────────────────
  {
    id: 'inactivity_long',
    category: 'Comportamiento',
    severity: 'info',
    generate: ({ tradeOps }) => {
      if (!tradeOps || tradeOps.length === 0) return null
      const lastDate = tradeOps
        .map(o => o.date)
        .filter(Boolean)
        .sort()
        .pop()
      if (!lastDate) return null
      const days = Math.floor((Date.now() - new Date(lastDate).getTime()) / 86_400_000)
      if (days < 90) return null
      const months = Math.round(days / 30)
      return `Hace **${months} ${months === 1 ? 'mes' : 'meses'}** que no realizás operaciones. Si cambiaron tus circunstancias o las tesis originales, conviene revisar la cartera.`
    },
  },
  {
    id: 'overtrading',
    category: 'Comportamiento',
    severity: 'warn',
    generate: ({ tradeOps }) => {
      if (!tradeOps || tradeOps.length === 0) return null
      const cutoff = Date.now() - 30 * 86_400_000
      const recent = tradeOps.filter(o => o.date && new Date(o.date).getTime() >= cutoff)
      if (recent.length < 12) return null
      return `Realizaste **${recent.length} operaciones** en los últimos 30 días. Operar muy seguido suele erosionar el rendimiento por costos, spreads y ruido — los mejores resultados suelen venir de menos decisiones, mejor pensadas.`
    },
  },

  // ─── Mejor / peor operación cerrada ─────────────────────────────────────
  {
    id: 'best_realized_op',
    category: 'Comportamiento',
    severity: 'positive',
    generate: ({ bestWorstOp }) => {
      if (!bestWorstOp || !bestWorstOp.best || !bestWorstOp.best.asset) return null
      if ((bestWorstOp.best.pnl_usd || 0) <= 50) return null  // umbral mínimo para evitar ruido
      return `Tu mejor operación cerrada fue **${bestWorstOp.best.asset}** con **${fmtUsd(bestWorstOp.best.pnl_usd)}**. Vale la pena identificar qué características compartió esa tesis para repetir el patrón.`
    },
  },
  {
    id: 'worst_realized_op',
    category: 'Comportamiento',
    severity: 'warn',
    generate: ({ bestWorstOp }) => {
      if (!bestWorstOp || !bestWorstOp.worst || !bestWorstOp.worst.asset) return null
      if ((bestWorstOp.worst.pnl_usd || 0) >= -50) return null
      return `Tu peor operación cerrada fue **${bestWorstOp.worst.asset}** con **${fmtUsd(bestWorstOp.worst.pnl_usd)}**. Identificar qué falló — tesis equivocada, timing, tamaño excesivo — es la forma más barata de no repetir el error.`
    },
  },

  // ─── Rachas de operaciones cerradas ─────────────────────────────────────
  {
    id: 'losing_streak',
    category: 'Comportamiento',
    severity: 'urgent',
    generate: ({ tradeOps }) => {
      if (!tradeOps || tradeOps.length < 4) return null
      // Ordenar por fecha descendente y contar racha de pérdidas consecutivas
      const sorted = [...tradeOps]
        .filter(o => o.date && o.pnl_usd != null)
        .sort((a, b) => new Date(b.date) - new Date(a.date))
      let streak = 0
      for (const op of sorted) {
        if (op.pnl_usd < 0) streak++
        else break
      }
      if (streak < 4) return null
      return `Acumulás **${streak} operaciones perdedoras consecutivas**. Es el momento de pausar y revisar el sistema antes de que el sesgo emocional empuje a sobre-operar para "recuperar".`
    },
  },
  {
    id: 'winning_streak',
    category: 'Comportamiento',
    severity: 'warn',
    generate: ({ tradeOps }) => {
      if (!tradeOps || tradeOps.length < 5) return null
      const sorted = [...tradeOps]
        .filter(o => o.date && o.pnl_usd != null)
        .sort((a, b) => new Date(b.date) - new Date(a.date))
      let streak = 0
      for (const op of sorted) {
        if (op.pnl_usd > 0) streak++
        else break
      }
      if (streak < 5) return null
      return `Llevás **${streak} operaciones ganadoras seguidas**. Cuidado con la trampa más común: agrandar el tamaño de posición creyendo que la racha continuará. Mantené el sizing disciplinado.`
    },
  },

  // ─── Hold time / estilo del inversor ────────────────────────────────────
  {
    id: 'avg_hold_time_classifier',
    category: 'Comportamiento',
    severity: 'info',
    generate: ({ holdTime }) => {
      if (!holdTime || holdTime.avg == null || holdTime.avg <= 0) return null
      const d = holdTime.avg
      let style
      if (d < 7)        style = 'scalper / day-trader'
      else if (d < 30)  style = 'swing trader corto'
      else if (d < 90)  style = 'swing trader / posición corta'
      else if (d < 365) style = 'inversor de posición'
      else              style = 'inversor de largo plazo'
      return `Tu hold time promedio en operaciones cerradas es de **${d.toFixed(0)} días**. Tu perfil operativo se asemeja al de un **${style}** — útil para evaluar si tu estrategia y costos están alineados a ese horizonte.`
    },
  },

  // ─── Realizadas vs no realizadas ────────────────────────────────────────
  {
    id: 'unrealized_dominates',
    category: 'Performance',
    severity: 'warn',
    generate: ({ realizedPnl, unrealizedPnl }) => {
      if (realizedPnl == null || unrealizedPnl == null) return null
      const totalPnl = realizedPnl + unrealizedPnl
      if (totalPnl <= 0) return null  // si el total es pérdida, no aplica
      if (unrealizedPnl <= 0) return null
      const share = (unrealizedPnl / totalPnl) * 100
      if (share < 75) return null
      return `El **${share.toFixed(0).replace('.', ',')}%** de tu P&L total está sin realizar (${fmtUsd(unrealizedPnl)}). Es ganancia "en papel" que puede esfumarse con una corrección — considerá realizar parcialmente las posiciones más concentradas.`
    },
  },

  // ─── Comisiones y costos ────────────────────────────────────────────────
  {
    id: 'fees_drag',
    category: 'Performance',
    severity: 'warn',
    generate: ({ positions, totalPortfolio, brokers, tcValuacion }) => {
      if (!positions || !totalPortfolio) return null
      // FIX: las comisiones están en la moneda nativa del broker (ARS para
      // brokers AR, USD para resto). Antes las sumábamos sin convertir y
      // comparábamos contra totalPortfolio (USD) → un user con ARS 41k de
      // fees veía "USD 41,809 (726% del portfolio)" — unidad mixta.
      const arsBrokers = new Set(
        (brokers || []).filter(b => b.currency === 'ARS').map(b => b.name)
      )
      const tc = tcValuacion || 1415
      const totalCommissionsUsd = positions.reduce((s, p) => {
        const comm = p.commissions || 0
        if (!comm) return s
        // ARS broker → comm en pesos → dividir por TC
        return s + (arsBrokers.has(p.broker) ? comm / tc : comm)
      }, 0)
      if (totalCommissionsUsd <= 0) return null
      const share = (totalCommissionsUsd / totalPortfolio) * 100
      if (share < 0.5) return null
      return `Las comisiones acumuladas suman **${fmtUsd(totalCommissionsUsd)}** (**${share.toFixed(1).replace('.', ',')}%** del portfolio). Cada operación adicional come tu rendimiento — vale la pena chequear si el broker está cobrando comisiones competitivas.`
    },
  },

  // ─── Tax-loss harvesting ────────────────────────────────────────────────
  {
    id: 'tax_loss_opportunity',
    category: 'Performance',
    severity: 'info',
    generate: ({ pieData }) => {
      if (!pieData || pieData.length === 0) return null
      const losers = pieData.filter(p => (p.pnl != null) && p.pnl < -50)
      if (losers.length === 0) return null
      const totalLoss = losers.reduce((s, p) => s + p.pnl, 0)
      if (totalLoss > -100) return null
      return `Tenés **${losers.length} ${losers.length === 1 ? 'posición' : 'posiciones'}** con pérdida no realizada por **${fmtUsd(totalLoss)}**. Si tributás ganancias del año, realizar pérdidas (tax-loss harvesting) puede compensar parte de esa carga impositiva.`
    },
  },

  // ─── Posiciones pequeñas — drag de complejidad ──────────────────────────
  {
    id: 'tiny_positions_drag',
    category: 'Posiciones abiertas',
    severity: 'info',
    generate: ({ pieData, totalPortfolio }) => {
      if (!pieData || pieData.length < 5 || !totalPortfolio) return null
      const tinies = pieData.filter(p => (p.value / totalPortfolio) * 100 < 2)
      if (tinies.length < 3) return null
      const totalShare = tinies.reduce((s, p) => s + (p.value / totalPortfolio) * 100, 0)
      if (totalShare > 8) return null  // si la suma es >8%, no son tan menores
      return `Tenés **${tinies.length} posiciones** que pesan menos del 2% cada una y representan apenas el **${totalShare.toFixed(1).replace('.', ',')}%** del total. Posiciones tan chicas no mueven la aguja pero suman complejidad operativa — considerá consolidar o salir.`
    },
  },

  // ─── Posiciones estancadas (sin movimiento) ─────────────────────────────
  {
    id: 'stale_positions',
    category: 'Posiciones abiertas',
    severity: 'info',
    generate: ({ positions }) => {
      if (!positions || positions.length === 0) return null
      const cutoff = Date.now() - 365 * 86_400_000
      const stale = positions.filter(p =>
        !p.is_cash && p.entry_date && new Date(p.entry_date).getTime() < cutoff
      )
      if (stale.length < 2) return null
      return `**${stale.length} posiciones** llevan más de un año sin movimiento. Pueden ser convicciones de largo plazo o posiciones olvidadas — conviene revisar si la tesis original sigue vigente.`
    },
  },

  // ─── Concentración geográfica ───────────────────────────────────────────
  {
    id: 'geographic_concentration_ar',
    category: 'Moneda',
    severity: 'warn',
    generate: ({ positionsWithValue, totalPortfolio, brokers }) => {
      // Exposición argentina = pesos, acciones argentinas (y sus ADRs),
      // bonos/letras y FCI: la misma regla que Comportamiento (el servidor,
      // behavioral.detect_home_bias) con la clase de la torta (assetClass.js).
      // Antes contaba TODO lo que estaba en un broker en pesos, CEDEARs
      // incluidos, y por lo que COSTÓ: con Apple y Microsoft en Cocos esta
      // pestaña decía "100 % en activos argentinos" y Comportamiento "Casi sin
      // exposición a Argentina". Un CEDEAR es exposición a la empresa de afuera.
      // Ahora suma lo que VALE cada tenencia (value_usd, la misma valuación de
      // la torta), igual que el servidor.
      if (!positionsWithValue || !brokers || !totalPortfolio) return null
      const ARGENTINAS = new Set(['accion_ar', 'bono', 'fci'])
      const enPesos = new Set(brokers.filter(b => b.currency === 'ARS').map(b => b.name))
      const DOLARES = new Set(['USD', 'USDT', 'USDC', 'DAI'])
      const esArgentina = (p) => p.is_cash
        ? enPesos.has(p.broker) && !DOLARES.has(String(p.asset || '').toUpperCase())
        : ARGENTINAS.has(classifyAsset(p, brokers))
      const arValue = positionsWithValue
        .filter(esArgentina)
        .reduce((s, p) => s + (p.value_usd || 0), 0)
      const sharePct = (arValue / totalPortfolio) * 100
      if (sharePct < 50) return null
      return `**${sharePct.toFixed(0).replace('.', ',')}%** del portfolio está en activos argentinos (pesos, acciones, bonos y fondos locales; los CEDEARs no cuentan: son empresas de afuera). Concentración geográfica alta — para diversificar considerá cuentas USD con ETFs internacionales (SPY, EEM, VEA).`
    },
  },

  // ─── Recuperación de drawdown ───────────────────────────────────────────
  {
    id: 'drawdown_recovery',
    category: 'Performance',
    severity: 'positive',
    generate: ({ drawdown }) => {
      if (!drawdown || drawdown.max == null || drawdown.current == null) return null
      // Si tuvo un drawdown profundo (≤ -10%) y se recuperó (current > -3%)
      if (drawdown.max > -10) return null
      if (drawdown.current < -3) return null
      const recovered = Math.abs(drawdown.max) - Math.abs(drawdown.current)
      if (recovered < 5) return null
      return `Recuperaste **${recovered.toFixed(1).replace('.', ',')}** puntos de un drawdown que llegó a **${pctTxt(drawdown.max, 1)}**. Tu portfolio mostró resiliencia — el peor momento ya pasó y se sostuvo la disciplina.`
    },
  },

  // ─── Profit factor excepcional ──────────────────────────────────────────
  {
    id: 'profit_factor_excellent',
    category: 'Comportamiento',
    severity: 'positive',
    generate: ({ profitFactor }) => {
      if (!profitFactor || profitFactor.profitFactor === Infinity) return null
      if (profitFactor.profitFactor < 3) return null
      return `Profit factor de **${profitFactor.profitFactor.toFixed(1).replace('.', ',')}**: por cada dólar perdido, generás ${profitFactor.profitFactor.toFixed(1).replace('.', ',')}. Performance excepcional — el desafío ahora es mantener disciplina y no agrandar el sizing por sobre-confianza.`
    },
  },

  // ─── Consistencia mensual ───────────────────────────────────────────────
  {
    id: 'monthly_pnl_streak',
    category: 'Performance',
    severity: 'positive',
    generate: ({ globalMonthly }) => {
      if (!globalMonthly || globalMonthly.length < 3) return null
      // Ordenar de más reciente a más viejo y contar racha de meses positivos
      const sorted = [...globalMonthly].sort((a, b) =>
        b.year !== a.year ? b.year - a.year : b.month - a.month
      )
      let streak = 0
      for (const m of sorted) {
        const totalPnl = (m.pnl_realized || 0) + (m.pnl_unrealized || 0)
        if (totalPnl > 0) streak++
        else break
      }
      if (streak < 3) return null
      return `Llevás **${streak} meses consecutivos** en ganancia. Consistencia es la métrica más difícil de sostener — mantené el plan y evitá decisiones impulsivas en máximos.`
    },
  },
  {
    id: 'monthly_pnl_negative_streak',
    category: 'Performance',
    severity: 'warn',
    generate: ({ globalMonthly }) => {
      if (!globalMonthly || globalMonthly.length < 3) return null
      const sorted = [...globalMonthly].sort((a, b) =>
        b.year !== a.year ? b.year - a.year : b.month - a.month
      )
      let streak = 0
      for (const m of sorted) {
        const totalPnl = (m.pnl_realized || 0) + (m.pnl_unrealized || 0)
        if (totalPnl < 0) streak++
        else break
      }
      if (streak < 3) return null
      return `Llevás **${streak} meses consecutivos** en pérdida. Conviene revisar si la tesis macro sigue vigente, si el sizing es adecuado, o si vale pausar para no operar contra el viento.`
    },
  },

  // ─── Aniversario de portfolio ───────────────────────────────────────────
  {
    id: 'first_purchase_anniversary',
    category: 'Comportamiento',
    severity: 'info',
    generate: ({ positions, operations }) => {
      // Tomamos la fecha más antigua entre positions.entry_date y operations.date
      const dates = []
      if (positions) {
        for (const p of positions) {
          if (!p.is_cash && p.entry_date) dates.push(p.entry_date)
        }
      }
      if (operations) {
        for (const o of operations) {
          if (o.date) dates.push(o.date)
        }
      }
      if (dates.length === 0) return null
      const earliest = dates.sort()[0]
      const days = Math.floor((Date.now() - new Date(earliest).getTime()) / 86_400_000)
      const years = days / 365
      if (years < 1) return null
      const yLabel = years >= 2 ? `${Math.floor(years)} años` : '1 año'
      return `Llevás **${yLabel}** invirtiendo de forma trackeada (desde **${earliest}**). El tiempo en el mercado, no el timing del mercado, es lo que históricamente compone los retornos.`
    },
  },

  // ─── Cash vs invertido en broker idle ───────────────────────────────────
  {
    id: 'broker_idle_cash',
    category: 'Liquidez',
    severity: 'info',
    generate: ({ positions, brokers, tcValuacion, totalPortfolio }) => {
      if (!positions || !brokers || !tcValuacion || !totalPortfolio) return null
      // Detectamos brokers donde TODO el saldo está en cash (sin posiciones invertidas)
      const idleBrokers = []
      for (const b of brokers) {
        const bpos = positions.filter(p => p.broker === b.name)
        if (bpos.length === 0) continue
        const cashPos = bpos.filter(p => p.is_cash)
        const investPos = bpos.filter(p => !p.is_cash)
        if (cashPos.length === 0) continue
        if (investPos.length > 0) continue  // tiene inversiones, no es idle
        const cashUsd = cashPos.reduce((s, p) => {
          const amt = p.invested || 0
          return s + (b.currency === 'ARS' ? amt / tcValuacion : amt)
        }, 0)
        if (cashUsd < 100) continue  // umbral mínimo
        idleBrokers.push({ name: b.name, cashUsd, currency: b.currency })
      }
      if (idleBrokers.length === 0) return null
      const total = idleBrokers.reduce((s, b) => s + b.cashUsd, 0)
      const list = idleBrokers.map(b => `**${b.name}** (≈ ${fmtUsd(b.cashUsd).replace('+', '')})`).join(', ')
      return `${idleBrokers.length === 1 ? 'Tu broker' : 'Tus brokers'} ${list} ${idleBrokers.length === 1 ? 'tiene' : 'tienen'} cash sin invertir por **${fmtUsd(total)}** total. Si la tesis era esperar oportunidad, considerá si el costo de oportunidad lo justifica.`
    },
  },

  // ─── Métricas de riesgo/retorno (ex "Métricas Pro" — ahora diagnósticos
  // normales dentro de la grilla). Cada una fires si computeProMetrics la pudo
  // calcular (≥3 meses para stats; ≥6 para alpha/beta/IR vs S&P). Todas
  // severidad 'info' → viven en el tier "Diagnóstico". ────────────────────────
  {
    id: 'metric_cagr',
    category: 'Performance',
    severity: 'info',
    // GRATIS (no premium): CAGR es tu retorno anualizado — métrica básica de tu
    // propia cartera. Las ajustadas por riesgo (Sharpe/Sortino/…) sí son Plus.
    generate: ({ proMetrics }) => {
      const c = proMetrics?.cagr
      if (!c || c.cagr == null || !isFinite(c.cagr) || (c.months || 0) < 2) return null
      return `Tu CAGR anualizado es **${pctVar(c.cagr * 100, 1)}**. Es el ritmo de crecimiento compuesto de tu cartera proyectado a un año, sobre ${c.months} ${c.months === 1 ? 'mes' : 'meses'} de historial.`
    },
  },
  {
    id: 'metric_volatility',
    category: 'Riesgo',
    severity: 'info',
    // GRATIS (no premium): volatilidad = cuánto oscila tu cartera, métrica básica.
    generate: ({ proMetrics }) => {
      const v = proMetrics?.volatility
      if (v == null || !isFinite(v)) return null
      const pct = (v * 100).toFixed(1).replace('.', ',')
      const band = v < 0.10 ? 'baja (perfil conservador)'
        : v < 0.20 ? 'moderada (similar a equities diversificadas)'
        : v < 0.40 ? 'alta (cartera concentrada o sectorial)'
        : 'muy alta (cripto / especulativo)'
      return `Tu volatilidad anualizada es **${pctTxt(pct)}** — ${band}. Mide cuánto varían tus retornos mes a mes; el S&P 500 ronda 15-18%.`
    },
  },
  {
    id: 'metric_sharpe',
    category: 'Performance',
    severity: 'info',
    premium: true,
    lockedLabel: 'Tu Sharpe ratio',
    generate: ({ proMetrics }) => {
      const s = proMetrics?.sharpe
      if (!s || s.sharpe == null || !isFinite(s.sharpe)) return null
      const band = s.sharpe < 0 ? 'negativo — no compensaste el riesgo tomado'
        : s.sharpe < 1 ? 'aceptable' : s.sharpe < 2 ? 'bueno' : 'excelente'
      return `Tu Sharpe ratio es **${s.sharpe.toFixed(2).replace('.', ',')}** (${band}). Mide el retorno por unidad de riesgo total; por encima de 1 se considera bueno.`
    },
  },
  {
    id: 'metric_sortino',
    category: 'Performance',
    severity: 'info',
    premium: true,
    lockedLabel: 'Tu Sortino ratio',
    generate: ({ proMetrics }) => {
      const s = proMetrics?.sortino
      if (!s || s.sortino == null || !isFinite(s.sortino)) return null
      return `Tu Sortino ratio es **${s.sortino.toFixed(2).replace('.', ',')}**. Como el Sharpe pero penalizando solo la volatilidad a la BAJA — más justo si tenés meses muy buenos que inflan el desvío total.`
    },
  },
  {
    id: 'metric_beta',
    category: 'Riesgo',
    severity: 'info',
    premium: true,
    lockedLabel: 'Tu beta vs S&P 500',
    generate: ({ proMetrics }) => {
      const ab = proMetrics?.alphaBeta
      if (!ab || ab.beta == null || !isFinite(ab.beta)) return null
      const val = ab.beta.toFixed(2).replace('.', ',')
      const band = ab.beta > 1.2 ? 'más volátil que el mercado'
        : ab.beta < 0 ? 'te movés en contra del mercado (hedge)'
        : ab.beta < 0.8 ? 'más defensiva que el mercado'
        : 'te movés parecido al mercado'
      return `Tu beta vs S&P 500 es **${val}** — ${band}. Por cada 1% que se mueve el S&P, tu cartera se mueve ~${pctTxt(val)} (en promedio histórico).`
    },
  },
  {
    id: 'metric_alpha',
    category: 'Performance',
    severity: 'info',
    premium: true,
    lockedLabel: 'Tu alpha vs S&P 500',
    generate: ({ proMetrics }) => {
      const ab = proMetrics?.alphaBeta
      if (!ab || ab.alphaAnnual == null || !isFinite(ab.alphaAnnual)) return null
      const pos = ab.alphaAnnual >= 0
      return `Tu alpha anualizado vs S&P 500 es **${pctVar(ab.alphaAnnual * 100, 1)}**. Es el rendimiento ${pos ? 'por encima' : 'por debajo'} de lo que explicaría tu beta — ${pos ? 'el valor que agregaste vos' : 'quedaste corto vs el riesgo de mercado que tomaste'}.`
    },
  },
  {
    id: 'metric_info_ratio',
    category: 'Performance',
    severity: 'info',
    premium: true,
    lockedLabel: 'Tu Information Ratio',
    generate: ({ proMetrics }) => {
      const ir = proMetrics?.infoRatio
      if (!ir || ir.infoRatio == null || !isFinite(ir.infoRatio)) return null
      return `Tu Information Ratio es **${ir.infoRatio.toFixed(2).replace('.', ',')}**. Mide qué tan CONSISTENTE fue tu exceso de retorno sobre el S&P 500 (no solo cuánto, sino qué tan estable) — por encima de 0.5 es sólido.`
    },
  },
  {
    id: 'metric_calmar',
    category: 'Performance',
    severity: 'info',
    premium: true,
    lockedLabel: 'Tu Calmar ratio',
    generate: ({ proMetrics }) => {
      const c = proMetrics?.calmar
      if (!c || c.calmar == null || !isFinite(c.calmar)) return null
      const band = c.calmar < 0 ? 'negativo (CAGR negativo)'
        : c.calmar < 1 ? 'moderado' : c.calmar < 3 ? 'bueno' : 'excelente'
      return `Tu Calmar ratio es **${c.calmar.toFixed(2).replace('.', ',')}** (${band}). Es tu retorno anualizado dividido por tu peor caída — cuánto rendiste por cada unidad de "dolor" (drawdown) sufrido.`
    },
  },
]

// ─── Selector ───────────────────────────────────────────────────────────────

const SEVERITY_RANK = { urgent: 0, warn: 1, positive: 2, info: 3 }

/**
 * selectDiagnostics
 *
 * @param {object}  data       — datos del portfolio (las claves que cada
 *                              generador necesite). Pasar todo lo que se
 *                              tenga — los generadores ignoran lo que no usan.
 * @param {number}  maxBullets — cuántos bullets mostrar (default 5)
 * @param {Date}    today      — fecha (inyectable para tests)
 * @returns {Array} bullets ordenados por (severidad, rotación diaria)
 */
export function selectDiagnostics(data, maxBullets = 5, today = new Date()) {
  const fired = []
  for (const gen of DIAGNOSTIC_GENERATORS) {
    let text
    ocultarMontos = !!data.oculto
    try { text = gen.generate(data) } catch (_) { text = null } finally { ocultarMontos = false }
    if (!text) continue
    const item = { id: gen.id, category: gen.category, severity: gen.severity, text }
    // Métricas de riesgo (premium): para Free se muestran como TEASER bloqueado
    // — solo el título + "desbloqueá con Plus", sin el valor. La tarjeta sigue
    // en la grilla (y es descartable) → gancho de conversión. Plus+ ve el número.
    if (gen.premium && data.isFree) {
      item.locked = true
      item.lockedLabel = gen.lockedLabel || 'Métrica avanzada'
      item.unlockTier = 'plus'
      item.text = item.lockedLabel   // el card usa esto como título; NO expone el valor
    }
    fired.push(item)
  }

  if (fired.length === 0) return []

  // Tie-break determinístico por día. Mismo día = mismo orden; cambia a las
  // 00:00 UTC. Eso da variedad entre días sin romper la coherencia dentro del
  // mismo día (no se reordena en cada render).
  const seed = hashString(dayOfYearKey(today))
  fired.sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
    if (sevDiff !== 0) return sevDiff
    // Dentro de la misma severidad: tie-break por hash(id ⊕ seed)
    const ha = hashString(a.id) ^ seed
    const hb = hashString(b.id) ^ seed
    return ha - hb
  })

  return fired.slice(0, maxBullets)
}

// Para testing
export { hashString, dayOfYearKey }
