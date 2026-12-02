// porciones — qué porciones tiene una torta. Sin dibujo y sin recharts.
// ═══════════════════════════════════════════════════════════════════════════
// Vivía adentro de components/CompositionDonut.jsx, que importa recharts. El
// informe público del asesor (pages/ReportPublic.jsx) también arma tortas, y esa
// página se carga junto con la portada y el login (App.jsx la importa de
// entrada, no a pedido): traer la regla desde CompositionDonut le sumaba
// recharts (~500 KB) a la primera carga de cualquier visitante. Acá la regla es
// la misma —una sola definición— y no arrastra nada.
// CompositionDonut la re-exporta: quien la importaba de ahí sigue andando.

// Debajo de este peso la porción no se lista aparte: se agrupa en "Otros" para
// que la leyenda no se llene de slivers ilegibles. 10 clases de activo ya es
// mucho; con 19 sectores sería inusable.
//
// Es el DEFAULT, no una constante: el eje por ACTIVO del libro del asesor
// (~486 tickers en un libro de 100 clientes) ya viene cortado en top-N + un
// "Resto" explícito desde el agregador, y volver a agrupar acá partiría ese
// resto en dos "Otros" distintos. Ese caso pasa minSlicePct={0}.
export const MIN_SLICE_PCT = 1.5
// El mismo gris intermedio que el "Resto" de bookComposition (antes un hex
// a mano, el ink-3 oscuro, sobre el que el rótulo de la imagen no se leía).
export const OTHERS_COLOR = 'rgb(var(--ink-2))'

// 'FCI:FIMA-PREMIUM-A' → 'FIMA-PREMIUM-A'. El prefijo es interno (símbolo
// canónico del catálogo), no algo que el usuario reconozca.
export const displayTicker = (t) => String(t || '').replace(/^FCI:/, '')

/**
 * agruparPorciones — de los items de una torta a las porciones que se dibujan:
 * ordenadas de mayor a menor, las chicas (o las que pasan de `maxSlices`)
 * juntas en "Otros", y los residuales (sin clasificar, "Resto") al final.
 *
 * Es la ÚNICA definición de qué porciones tiene una torta. La usan la torta de
 * la pantalla (CompositionDonut), la imagen para compartir (que recibe estas porciones) y
 * el reporte en PDF (utils/reporteCartera) y el informe del asesor
 * (utils/informeAsesor). Si cada uno agrupara a su manera,
 * el "Otros" del PDF podría sumar distinto que el de la pantalla.
 */
export function agruparPorciones(items = [], { maxSlices = 10, minSlicePct = MIN_SLICE_PCT } = {}) {
  const sorted = [...items].filter(i => i.value > 0).sort((a, b) => b.value - a.value)
  if (sorted.length === 0) return []
  const keep = []
  const rest = []
  for (const it of sorted) {
    if (keep.length < maxSlices && it.pct >= minSlicePct) keep.push(it)
    else rest.push(it)
  }
  const withDetail = keep.map(it => ({
    ...it,
    detail: (it.assets || []).map(a => ({
      key: a.asset, label: displayTicker(a.asset), value: a.value, pct: a.pct, pnl: a.pnl,
      // Dispersión entre carteras — solo la manda el libro del asesor.
      spread: a.spread, asset: a.asset, market: a.market,
    })),
  }))
  // Las porciones RESIDUALES van al final, pegadas al "Otros" de agrupación:
  // si no, quedan mezcladas entre porciones reales y se leen como una más.
  // Son dos casos: las "no sé qué es" (otro / sin_dato) y el "Resto" que un
  // caller puede traer ya agrupado (el eje por activo del libro del asesor
  // corta en top-N y manda el resto en una porción propia). Ese Resto puede
  // pesar más que la porción más grande — en un libro de 486 tickers pesa
  // 16% mientras el primer activo pesa 14% — y sin esto encabezaría la
  // torta, que es exactamente lo que un residual no tiene que hacer.
  const RESIDUAL = new Set(['otro', 'sin_dato', '__resto__'])
  const unknownIdx = withDetail.findIndex(i => RESIDUAL.has(i.key))
  if (unknownIdx >= 0 && unknownIdx < withDetail.length - 1) {
    withDetail.push(withDetail.splice(unknownIdx, 1)[0])
  }
  if (rest.length === 1) {
    const r = rest[0]
    return [...withDetail, {
      ...r,
      detail: (r.assets || []).map(a => ({
        key: a.asset, label: displayTicker(a.asset), value: a.value, pct: a.pct, pnl: a.pnl,
        spread: a.spread, asset: a.asset, market: a.market,
      })),
    }]
  }
  if (rest.length > 1) {
    withDetail.push({
      key: '__otros__',
      label: `Otros (${rest.length})`,
      color: OTHERS_COLOR,
      value: rest.reduce((s, x) => s + x.value, 0),
      pct: rest.reduce((s, x) => s + x.pct, 0),
      // Acá el detalle son las porciones agrupadas, no activos sueltos:
      // desplegar "Otros" tiene que contestar "otros QUÉ".
      detail: rest.map(r => ({ key: r.key, label: r.label, value: r.value, pct: r.pct })),
    })
  }
  return withDetail
}
