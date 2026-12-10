// shareCard — renderiza tarjetas compartibles (1080x1350 PNG) sobre Canvas.
// ═══════════════════════════════════════════════════════════════════════════
// Sprint 5 (Wrapped / viralidad). Cero dependencias: usa Canvas 2D nativo.
// Salida: 4:5 (1080x1350) — formato pensado para IG feed / Twitter / WhatsApp.
//
// Public API:
//   renderShareCard(spec)            → HTMLCanvasElement
//   shareCardToBlob(spec)            → Blob (PNG)
//   shareCardToDataURL(spec)         → data: URL (PNG)
//   downloadShareCard(spec, name?)   → trigger download
//   tryNativeShare(spec, opts?)      → Web Share API (mobile)
//   specFromInsight(card, now?)      → spec para una card de Behavioral
//   specFromMonth(monthRow, now?)    → spec para un mes de MonthlySummary
//   specDeDistribucion(args)         → spec para una torta de distribución
//   specDeRendimiento(args)          → spec para "Cartera vs benchmark"
//   (el del gráfico técnico de la ficha lo arma utils/imagenGrafico.js)
//   marcaParaLaImagen(perfil)        → la marca del asesor para ese spec (`spec.marca`), o null
//
// Todas las tarjetas llevan el mismo encabezado de marca: el isotipo violeta,
// "Rendi" y "rendi.finance" (el dominio real; antes decía RENDI.APP). La
// excepción es la del gráfico compartida por un asesor: lleva SU marca (ver
// «La marca del asesor», más abajo).
//
// Spec shape (insight / performance):
//   {
//     kind: 'insight' | 'performance',
//     eyebrow: string,        // mono uppercase, accent color
//     title: string,          // headline grande (wrap automático)
//     subtitle?: string,      // gris, debajo del headline
//     stats?: [{ label, value }],  // bloques key→value, máx ~4
//     pill?: { label, tone }, // tone: red | green | amber | blue | gray
//     date?: string,          // pie derecho ("MAYO 2026")
//   }
//
// Las de métricas ('distribucion' y 'rendimiento') tienen su propio armado, en
// violeta de marca y todo en Geist (nada de mono: ver R4 en frontend/CLAUDE.md).
// Sus shapes están en specDeDistribucion y specDeRendimiento. Los montos van
// sólo si el usuario dijo que sí en el modal (`mostrarMontos`): por defecto la
// imagen dice porcentajes, no cuánta plata tiene.

import { ubicarRotulos } from './rotulos'
import { barraEnPixeles, velaEnPixeles } from './velasNitidas'

// ── Constantes de diseño ──────────────────────────────────────────────────

const W = 1080
const H = 1350
const PAD = 72

const TONE = {
  red:   '#FF5360',
  green: '#21D07A',
  amber: '#E8B14A',
  blue:  '#4E83FF',
  gray:  '#9CA3B5',
}

const FONT_SANS = "Geist, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
const FONT_MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace"

// Violeta de marca (el del brand kit = --data-violet en oscuro) y las tintas
// del canvas, UNA vez cada una: las tarjetas viejas también las leen de acá.
// Hex a mano a propósito: el canvas no resuelve var() y la imagen es oscura
// siempre (R8, excepción 3).
const VIOLETA = '#8B7DFF'
const INK_0 = '#E6EAF2'
const INK_2 = TONE.gray
const INK_3 = '#5A6478'
const LINEA = '#1B2230'
// El fondo de arriba del degradado.
const FONDO_TINTA = '#0E1218'
// La tinta de TODOS los rótulos adentro de la torta: un negro tirando al
// violeta de marca (el VIOLETA llevado casi a negro). Una sola tinta fija, no
// una por porción: con blanco en unas y negro en otras la torta se veía
// despareja (pedido de producto, 2026-10-27).
const TINTA_PORCION = oscurecer(VIOLETA, 0.22)

const LOGO_SRC = '/brand/rendi-mark-violet.png'
const DOMINIO = 'rendi.finance'
// El recuadro detrás del logo de un asesor (pintarMarcaDelAsesor): blanco de
// verdad, el «fondo detrás del logo de una empresa» de R8. Un logo con fondo
// propio blanco (un JPG) se funde en él.
const BLANCO_LOGO = '#FFFFFF'

// Lo que no es una porción "de verdad": va al final y no puede ser el titular.
const PORCION_RESIDUAL = new Set(['__otros__', '__resto__', 'otro', 'sin_dato'])

// Más filas que estas no entran debajo de la torta en 1350 px de alto (la
// lista va en dos columnas de 6). La torta de la pantalla llega a 10 + "Otros":
// con 12 no se re-agrupa nada y la imagen dice los mismos % que la leyenda.
const MAX_FILAS_LEYENDA = 12

// ── Render principal ──────────────────────────────────────────────────────

export async function renderShareCard(spec) {
  // Best-effort: precargar fuentes web para los tamaños que vamos a usar.
  // CRÍTICO: document.fonts.ready puede no resolver nunca en algunos browsers,
  // así que usamos Promise.race con timeout corto. Si no carga la fuente web,
  // Canvas cae al fallback del sistema (system-ui) — preferimos eso a un hang.
  // La marca del asesor (y su logo) también se espera antes de pintar. Por
  // ahora la recibe SÓLO la imagen del gráfico: las demás tarjetas no tienen el
  // pie con «Hecho con Rendi · rendi.finance» que la acompaña.
  const [, logo, marca] = await Promise.all([
    ensureFontsReady(), cargarLogo(), prepararMarca(spec.kind === 'grafico' ? spec.marca : null),
  ])

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')

  if (spec.kind === 'distribucion') {
    pintarFondo(ctx, VIOLETA)
    pintarEncabezado(ctx, logo)
    pintarDistribucion(ctx, spec, logo)
    return canvas
  }
  if (spec.kind === 'composicion') {
    pintarFondo(ctx, VIOLETA)
    pintarEncabezado(ctx, logo)
    pintarComposicion(ctx, spec)
    return canvas
  }
  if (spec.kind === 'aportes') {
    pintarFondo(ctx, VIOLETA)
    pintarEncabezado(ctx, logo)
    pintarAportes(ctx, spec)
    return canvas
  }
  if (spec.kind === 'rendimiento') {
    pintarFondo(ctx, VIOLETA)
    pintarEncabezado(ctx, logo)
    pintarRendimiento(ctx, spec)
    return canvas
  }
  if (spec.kind === 'grafico') {
    pintarFondo(ctx, VIOLETA)
    const finEncabezado = pintarEncabezado(ctx, logo, marca)
    pintarGrafico(ctx, conFirmaDeRendi(spec, marca), finEncabezado)
    return canvas
  }

  const accent = TONE[spec.pill?.tone] || TONE.green

  pintarFondo(ctx, accent)
  pintarEncabezado(ctx, logo)

  let y = PAD + 110
  ctx.textBaseline = 'top'

  // ── Eyebrow ───────────────────────────────────────────────────────────
  if (spec.eyebrow) {
    ctx.fillStyle = accent
    ctx.font = `14px ${FONT_MONO}`
    ctx.fillText(String(spec.eyebrow).toUpperCase(), PAD, y)
    y += 40
  }

  // ── Title (headline grande, wrap) ─────────────────────────────────────
  if (spec.title) {
    ctx.fillStyle = INK_0
    const titleSize = spec.kind === 'performance' ? 92 : 54
    ctx.font = `500 ${titleSize}px ${FONT_SANS}`
    y = wrapText(ctx, String(spec.title), PAD, y, W - 2 * PAD, titleSize * 1.05)
    y += 18
  }

  // ── Subtitle ──────────────────────────────────────────────────────────
  if (spec.subtitle) {
    ctx.fillStyle = INK_2
    const subSize = 26
    ctx.font = `${subSize}px ${FONT_SANS}`
    y = wrapText(ctx, String(spec.subtitle), PAD, y, W - 2 * PAD, subSize * 1.35)
    y += 32
  }

  // ── Divider ───────────────────────────────────────────────────────────
  if (spec.stats?.length) {
    ctx.strokeStyle = LINEA
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(PAD, y)
    ctx.lineTo(W - PAD, y)
    ctx.stroke()
    y += 28

    // ── Stats rows ──────────────────────────────────────────────────────
    for (const stat of spec.stats.slice(0, 4)) {
      ctx.fillStyle = INK_3
      ctx.font = `12px ${FONT_MONO}`
      ctx.fillText(String(stat.label || '').toUpperCase(), PAD, y + 6)

      ctx.fillStyle = INK_0
      ctx.font = `500 24px ${FONT_SANS}`
      ctx.textAlign = 'right'
      ctx.fillText(String(stat.value || ''), W - PAD, y)
      ctx.textAlign = 'left'

      y += 44
    }
  }

  // ── Footer (pill izquierda + fecha derecha) ──────────────────────────
  const footerY = H - PAD - 38

  if (spec.pill?.label) {
    const label = String(spec.pill.label).toUpperCase()
    ctx.font = `12px ${FONT_MONO}`
    const padX = 16
    const pillH = 36
    const textW = ctx.measureText(label).width
    const pillW = textW + padX * 2

    ctx.fillStyle = hexToRgba(accent, 0.12)
    roundRect(ctx, PAD, footerY, pillW, pillH, 4)
    ctx.fill()

    ctx.strokeStyle = hexToRgba(accent, 0.30)
    ctx.lineWidth = 1
    roundRect(ctx, PAD, footerY, pillW, pillH, 4)
    ctx.stroke()

    ctx.fillStyle = accent
    ctx.textBaseline = 'middle'
    ctx.fillText(label, PAD + padX, footerY + pillH / 2 + 1)
    ctx.textBaseline = 'top'
  }

  if (spec.date) {
    ctx.fillStyle = INK_3
    ctx.font = `13px ${FONT_MONO}`
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(spec.date).toUpperCase(), W - PAD, footerY + 18)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
  }

  return canvas
}

// ── API de salida ─────────────────────────────────────────────────────────

export async function shareCardToBlob(spec) {
  const canvas = await renderShareCard(spec)
  return new Promise((resolve) => {
    if (canvas.toBlob) {
      canvas.toBlob((b) => resolve(b), 'image/png', 0.95)
    } else {
      // Fallback teórico: convertir dataURL → Blob
      const url = canvas.toDataURL('image/png')
      resolve(dataURLToBlob(url))
    }
  })
}

export async function shareCardToDataURL(spec) {
  const canvas = await renderShareCard(spec)
  return canvas.toDataURL('image/png')
}

export async function downloadShareCard(spec, filename = 'rendi-card.png') {
  const blob = await shareCardToBlob(spec)
  if (!blob) throw new Error('No se pudo generar el PNG')
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

// Devuelve true si compartió con el sistema, false si no hay soporte o canceló.
// `blob`: la imagen ya dibujada (la de la vista previa). Con ella se llama al
// compartir del sistema sin esperar nada después del toque: Safari en el
// iPhone puede rechazarlo si entre el toque y el pedido pasa demasiado tiempo
// (volver a dibujar espera las fuentes y el logo). `filename`: el nombre con
// el que llega el archivo (antes, siempre «rendi-card.png»).
export async function tryNativeShare(spec, { title = 'Rendi', text = '', filename = 'rendi-card.png', blob: lista = null } = {}) {
  if (typeof navigator === 'undefined' || !navigator.canShare || !navigator.share) {
    return false
  }
  const blob = lista || await shareCardToBlob(spec)
  if (!blob) return false
  const file = new File([blob], filename, { type: 'image/png' })
  if (!navigator.canShare({ files: [file] })) return false
  try {
    await navigator.share({ title, text, files: [file] })
    return true
  } catch {
    return false
  }
}

// ── Spec builders ─────────────────────────────────────────────────────────

const SEVERITY_TONE = {
  high:     'red',
  medium:   'amber',
  low:      'blue',
  positive: 'green',
  neutral:  'gray',
}

const SEVERITY_LABEL = {
  high:     'Severidad alta',
  medium:   'Severidad media',
  low:      'Severidad baja',
  positive: 'Patrón saludable',
  neutral:  'Sin datos',
}

const CARD_LABEL = {
  disposition_effect:   'Disposition effect',
  overtrade:            'Frecuencia de trades',
  loss_aversion:        'Loss aversion',
  averaging_down:       'Promedio a la baja',
  concentration:        'Concentración',
  inflation_loss:       'Pérdida por inflación',
  counterfactual:       'Tu yo de hace meses',
  winrate_payoff:       'Win rate · Payoff',
  home_bias:            'Home bias',
  cash_drag:            'Cash drag',
  recency_bias:         'Chase the pump',
  sector_concentration: 'Concentración sectorial',
}

export function specFromInsight(card, now = new Date()) {
  const code = card?.code || ''
  const sev = card?.severity || 'neutral'
  const tone = SEVERITY_TONE[sev] || 'gray'
  const eyebrow = CARD_LABEL[code] || code

  const stats = []
  if (card?.value_label) {
    stats.push({ label: 'Indicador', value: String(card.value_label) })
  }

  const dateLabel = now.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })

  return {
    kind: 'insight',
    eyebrow,
    title: card?.title || '',
    subtitle: card?.one_liner || '',
    stats,
    pill: { label: SEVERITY_LABEL[sev] || '', tone },
    date: dateLabel,
  }
}

export function specFromMonth(monthRow) {
  const pnlPct = Number(monthRow?.pnl_pct ?? 0)
  const positive = pnlPct >= 0
  const tone = positive ? 'green' : 'red'
  const sign = positive ? '+' : '−'
  const pctStr = `${sign}${Math.abs(pnlPct * 100).toFixed(2).replace('.', ',')}%`

  const label = monthRow?.month_label || monthRow?.month || ''

  const stats = []
  if (monthRow?.capital_inicio != null && !isNaN(monthRow.capital_inicio)) {
    stats.push({
      label: 'Capital inicial',
      value: `$${Math.round(monthRow.capital_inicio).toLocaleString('es-AR')}`,
    })
  }
  if (monthRow?.capital_final != null && !isNaN(monthRow.capital_final)) {
    stats.push({
      label: 'Capital final',
      value: `$${Math.round(monthRow.capital_final).toLocaleString('es-AR')}`,
    })
  }
  if (monthRow?.net != null && !isNaN(monthRow.net) && monthRow.net !== 0) {
    const netSign = monthRow.net >= 0 ? '+' : '−'
    stats.push({
      label: monthRow.net >= 0 ? 'Aportes netos' : 'Retiros netos',
      value: `${netSign}$${Math.abs(Math.round(monthRow.net)).toLocaleString('es-AR')}`,
    })
  }
  if (monthRow?.best_trade) {
    stats.push({ label: 'Mejor trade', value: String(monthRow.best_trade) })
  }

  return {
    kind: 'performance',
    eyebrow: label ? `Mi ${label} en Rendi` : 'Mi mes en Rendi',
    title: pctStr,
    subtitle: positive
      ? 'Rendimiento mensual de la cartera'
      : 'Mes negativo — cierre del período',
    stats,
    pill: { label: positive ? 'Mes positivo' : 'Mes negativo', tone },
    date: label,
  }
}

// ── Tarjetas de métricas ──────────────────────────────────────────────────

// 38.24 → "38,2%". Mismo formato que la leyenda de CompositionDonut.
export const pctTxt = (v) => (v !== null && v !== '' && Number.isFinite(Number(v))
  ? `${Number(v).toFixed(1).replace('.', ',')}%` : '—')
// El signo de lo que SE VE (con 1 decimal), como `pctVarSign` de la pantalla:
// un −0,04 se escribe "0,0%" y va neutro, nunca "−0,0%" en rojo.
const redondear1 = (v) => Math.round(Number(v) * 10) / 10
export const signoVisible = (v) => {
  const r = redondear1(v)
  return r > 0 ? 1 : r < 0 ? -1 : 0
}
export const tonoDe = (v) => ({ 1: 'green', '-1': 'red', 0: 'gray' })[signoVisible(v)]
// Con signo explícito y el menos tipográfico (U+2212), como el resto de la app.
export const pctConSigno = (v) => {
  if (!Number.isFinite(v)) return '—'
  const sg = signoVisible(v)
  return `${sg > 0 ? '+' : sg < 0 ? '−' : ''}${pctTxt(Math.abs(redondear1(v)))}`
}
// La diferencia entre dos % ya redondeados: así cierra con los dos números que
// se muestran al lado (10,0% − 5,1% = 4,9, no el 5,0 de restar sin redondear).
export const diferenciaEnPuntos = (a, b) => {
  const d = redondear1(redondear1(a) - redondear1(b))
  return { valor: d, texto: `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d).toFixed(1).replace('.', ',')} puntos` }
}

// El nombre que se imprime en una tarjeta pública. Nunca un email: hay
// cuentas cuyo `name` quedó como su email, y eso no se publica en una imagen.
// Tampoco algo que no parezca un nombre: un "juan [at] gmail", un número (un
// DNI cargado como nombre), algo sin letras.
export const nombreParaTarjeta = (nombre) => {
  const n = String(nombre || '').trim()
  if (!n || n.includes('@') || /[\[(]\s*at\s*[\])]/i.test(n)) return null
  if (!/\p{L}/u.test(n) || /\d{4,}/.test(n)) return null
  // Por caracteres de verdad (Array.from), no por unidades: no parte un emoji.
  const chars = Array.from(n)
  return chars.length > 40 ? chars.slice(0, 40).join('').trim() : n
}

// "Distribución por sector" → "distribucion-por-sector" (para el .png).
export const nombreDeArchivo = (texto) => String(texto || 'tarjeta')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'tarjeta'

export const fechaDeHoy = (now = new Date()) =>
  now.toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' })

/**
 * La tarjeta de una torta de distribución (por activo, por tipo, por sector).
 *
 * Recibe las MISMAS porciones que dibuja la leyenda de CompositionDonut —ya
 * ordenadas, con "Otros" agrupado y los residuales al final—, así que la
 * imagen no puede decir un % distinto del de la pantalla. Si hay más filas de
 * las que entran, las últimas se juntan en "Otros" (sumando sus %).
 *
 * @param {object}   a
 * @param {string}   a.titulo        "Distribución por sector"
 * @param {Array<{key,label,color,value,pct}>} a.porciones
 * @param {Function} a.fmt           formatea un monto (el mismo `fmt` de la torta)
 * @param {boolean}  a.mostrarMontos si van los montos; si no, sólo %
 * @param {string}   a.nombre        el nombre del usuario: va de titular grande.
 *                                   Sin nombre, el titular es el título de la torta.
 */
export function specDeDistribucion({ titulo, porciones = [], fmt = (v) => String(v), mostrarMontos = false, nombre = null, now = new Date() }) {
  const validas = porciones.filter(p => p && p.value > 0)
  const total = validas.reduce((s, p) => s + p.value, 0)

  let filas = validas
  if (validas.length > MAX_FILAS_LEYENDA) {
    const quedan = validas.slice(0, MAX_FILAS_LEYENDA - 1)
    const resto = validas.slice(MAX_FILAS_LEYENDA - 1)
    filas = [...quedan, {
      key: '__otros__',
      label: 'Otros',
      color: resto.find(p => PORCION_RESIDUAL.has(p.key))?.color || INK_2,
      value: resto.reduce((s, p) => s + p.value, 0),
      pct: resto.reduce((s, p) => s + p.pct, 0),
    }]
  }

  // El titular es DE QUIÉN es la cartera, no la porción más grande: la torta
  // y su lista ya dicen los %, y repetir el mayor arriba lo decía dos veces
  // (pedido de producto, 2026-10-27). Sin nombre, sube el título de la torta.
  const quien = nombreParaTarjeta(nombre)

  return {
    kind: 'distribucion',
    eyebrow: quien ? titulo : null,
    title: quien || titulo,
    porciones: filas.map(p => ({
      label: p.label,
      color: p.color,
      pct: p.pct,
      monto: mostrarMontos ? fmt(p.value) : null,
    })),
    total: mostrarMontos && total > 0 ? fmt(total) : null,
    date: fechaDeHoy(now),
  }
}

/**
 * La tarjeta de composición: la torta por TIPO de activo y, abajo, una
 * tarjetita por tipo con los activos que tiene adentro. Reemplaza a las dos
 * imágenes separadas (por tipo y por activo): la lista de abajo ya no repite
 * la torta, la abre.
 *
 * `porciones` son las MISMAS de la torta por tipo de la pantalla
 * (CompositionDonut → agruparPorciones), con su `detail`: los activos de cada
 * tipo, cuyos % suman el % del tipo (son % de la cartera entera).
 *
 * El centro dice "Invertido": todo lo que no es efectivo.
 */
export function specDeComposicion({ titulo, porciones = [], fmt = (v) => String(v), mostrarMontos = false, nombre = null, now = new Date() }) {
  const validas = porciones.filter(p => p && p.value > 0)
  const total = validas.reduce((s, p) => s + p.value, 0)
  const MAX_TIPOS = 8
  let tipos = validas
  if (validas.length > MAX_TIPOS) {
    const resto = validas.slice(MAX_TIPOS - 1)
    tipos = [...validas.slice(0, MAX_TIPOS - 1), {
      key: '__otros__', label: 'Otros', color: INK_2,
      value: resto.reduce((s, p) => s + p.value, 0),
      pct: resto.reduce((s, p) => s + p.pct, 0),
      detail: resto.map(p => ({ key: p.key, label: p.label, value: p.value, pct: p.pct })),
    }]
  }
  // El efectivo puede haber quedado ADENTRO de "Otros" (si pesa poco): se
  // busca también en su detalle; si no, el centro decía "Invertido 100%".
  const esEfectivo = (k) => k === 'cash' || k === 'efectivo'
  const efectivo = tipos.reduce((s, p) => s + (esEfectivo(p.key) ? p.pct
    : p.key === '__otros__' ? (p.detail || []).filter(d => esEfectivo(d.key)).reduce((a, d) => a + (d.pct || 0), 0)
      : 0), 0)
  const quien = nombreParaTarjeta(nombre)
  return {
    kind: 'composicion',
    eyebrow: quien ? titulo : null,
    title: quien || titulo,
    porciones: tipos.map(p => ({ label: p.label, color: p.color, pct: p.pct })),
    // Una tarjetita por tipo con activos adentro. Efectivo no lleva: ya está
    // en la torta y su "detalle" (USD, ARS) no agrega nada.
    grupos: tipos
      .filter(p => p.key !== 'cash' && p.key !== 'efectivo' && (p.detail || []).length > 0)
      .map(p => ({
        label: p.label,
        color: p.color,
        pct: p.pct,
        activos: [...p.detail].sort((a, b) => b.pct - a.pct).map(d => ({ label: d.label, pct: d.pct })),
      })),
    invertido: Math.max(0, 100 - efectivo),
    total: mostrarMontos && total > 0 ? fmt(total) : null,
    date: fechaDeHoy(now),
  }
}

/**
 * La tarjeta "Aportes vs mercado" (el gráfico de evolución del Dashboard):
 * cuánto de lo que vale la cartera lo pusiste vos y cuánto el mercado.
 *
 * Los números son los de las tarjetas "Capital aportado" y "Ganancia total"
 * del Dashboard (`resultadoTotal`), ya en la moneda de la vista; la curva es
 * la del gráfico (valor y aportado), sólo la forma.
 *
 * Sin montos: el reparto en % y la ganancia en %. El reparto es el mismo
 * cálculo que "Atribución del crecimiento" de Análisis (|aportes| y
 * |mercado| sobre la suma de los dos).
 *
 * @param {object} a
 * @param {number} a.aportado   capital aportado neto (moneda de la vista)
 * @param {number} a.valor      lo que vale hoy (moneda de la vista)
 * @param {number} a.ganancia   valor − aportado (moneda de la vista)
 * @param {number|null} a.pct   la ganancia como fracción (0,12 = 12%)
 * @param {Array<{ts:number, valor:number, aportado:number}>} a.serie
 * @param {string} a.periodo    "Último año"
 * @param {Function} a.fmt / a.fmtConSigno  formatean un monto de la vista
 */
export function specDeAportes({
  aportado, valor, ganancia, pct = null, serie = [], periodo = '',
  fmt = (v) => String(v), fmtConSigno = (v) => String(v),
  mostrarMontos = false, nombre = null, now = new Date(),
}) {
  // El reparto "X% lo pusiste vos / Y% el mercado" sólo se lee bien cuando
  // las dos partes suman lo que vale la cartera: aportado positivo y mercado a
  // favor. Con más retiros que depósitos (aportado negativo) o con pérdida,
  // "71% del total" al lado de un valor menor que lo aportado confunde: ahí
  // no van ni el reparto ni la barra.
  const gana = signoVisible(ganancia) >= 0
  const repartoValido = aportado > 0 && (ganancia || 0) >= 0 && valor > 0
  const parteAportes = repartoValido ? (aportado / (aportado + (ganancia || 0))) * 100 : null
  const parteMercado = repartoValido ? 100 - parteAportes : null
  const pctGanancia = Number.isFinite(pct) ? pctConSigno(pct * 100) : null
  const rotuloMercado = gana ? 'Lo que puso el mercado' : 'Lo que restó el mercado'
  const tonoMercado = gana ? 'green' : 'red'

  const stats = mostrarMontos ? [
    { label: 'Lo que aportaste', value: fmt(aportado), sub: repartoValido ? `${pctTxt(parteAportes)} de lo que vale` : null },
    // El % es el de la tarjeta "Ganancia total" del Dashboard, con su nombre.
    { label: rotuloMercado, value: fmtConSigno(ganancia), sub: pctGanancia ? `Ganancia total ${pctGanancia}` : null, tono: tonoMercado },
    { label: 'Lo que vale hoy', value: fmt(valor), sub: null },
  ] : [
    ...(repartoValido ? [
      { label: 'Lo que aportaste', value: pctTxt(parteAportes), sub: 'de lo que vale' },
      { label: rotuloMercado, value: pctTxt(parteMercado), sub: 'de lo que vale', tono: tonoMercado },
    ] : []),
    ...(pctGanancia ? [{ label: 'Ganancia total', value: pctGanancia, sub: null, tono: tonoDe(pct * 100) }] : []),
  ]

  const limpia = serie.filter(p => p && Number.isFinite(p.ts) && Number.isFinite(p.valor))
  const paso = Math.max(1, Math.ceil(limpia.length / 240))
  const rala = limpia.filter((_, i) => i % paso === 0 || i === limpia.length - 1)
  const quien = nombreParaTarjeta(nombre)

  return {
    kind: 'aportes',
    eyebrow: quien ? 'Aportes vs mercado' : null,
    title: quien || 'Aportes vs mercado',
    stats,
    gana,
    barra: repartoValido ? { aportes: parteAportes, mercado: parteMercado } : null,
    // Los números de arriba son de toda la historia (las tarjetas del
    // Dashboard); el gráfico, del período elegido. La imagen dice las dos cosas.
    alcance: 'Desde el inicio',
    serie: rala,
    periodo,
    date: fechaDeHoy(now),
  }
}

/**
 * La tarjeta "Mi cartera vs benchmark".
 *
 * `carteraPct` y `benchPct` son los del KPI "Acumulado" de la pantalla
 * (kpiRendimiento en Insights), no la punta de la curva: son los números que la
 * app publica, y la imagen no puede decir otro. La serie es sólo la FORMA.
 *
 * @param {object} a
 * @param {number} a.carteraPct   % acumulado de la cartera en el período
 * @param {number|null} a.benchPct % del benchmark entre las mismas fechas
 * @param {string} a.benchLabel   "S&P 500", "Inflación AR"…
 * @param {Array<{ts:number, cartera:number|null, bench:number|null}>} a.serie
 * @param {string} a.periodo      "Último año"
 * @param {'USD'|'ARS'} a.moneda
 * @param {string|null} a.patrimonio  valor de la cartera ya formateado
 * @param {boolean} a.mostrarMontos
 */
export function specDeRendimiento({
  carteraPct, benchPct = null, benchLabel = 'Benchmark', serie = [],
  periodo = '', nota = null, moneda = 'USD', patrimonio = null, mostrarMontos = false, now = new Date(),
}) {
  // Sin un número publicado no hay tarjeta (un NaN se dibujaba "−NaN%").
  if (!Number.isFinite(carteraPct)) return null
  const hayBench = benchPct != null && Number.isFinite(benchPct)
  const stats = [{ label: 'Mi cartera', value: pctConSigno(carteraPct), tono: tonoDe(carteraPct) }]
  let dif = null
  if (hayBench) {
    stats.push({ label: benchLabel, value: pctConSigno(benchPct), tono: 'gray' })
    dif = diferenciaEnPuntos(carteraPct, benchPct)
    stats.push({ label: 'Diferencia', value: dif.texto, tono: tonoDe(dif.valor) })
  }

  const enMoneda = moneda === 'ARS' ? 'en pesos' : 'en dólares'
  // Sin artículo a propósito: "Mejor que Inflación AR" se lee bien; "Le gané
  // al Inflación AR", no. Un empate (a la vista) es un empate.
  const veredicto = !dif ? null
    : dif.valor > 0 ? `Mejor que ${benchLabel}` : dif.valor < 0 ? `Por debajo de ${benchLabel}` : `Igual que ${benchLabel}`

  // Más de ~240 puntos no se distinguen en 936 px de ancho: se raleán (la
  // última fila se queda siempre, es el "hoy").
  const limpia = serie.filter(p => p && Number.isFinite(p.ts))
  const paso = Math.max(1, Math.ceil(limpia.length / 240))
  const rala = limpia.filter((_, i) => i % paso === 0 || i === limpia.length - 1)

  return {
    kind: 'rendimiento',
    eyebrow: `Mi cartera vs ${benchLabel}`,
    title: pctConSigno(carteraPct),
    tono: tonoDe(carteraPct),
    subtitle: [periodo, enMoneda, nota].filter(Boolean).join(' · '),
    veredicto,
    patrimonio: mostrarMontos && patrimonio ? patrimonio : null,
    stats,
    benchLabel,
    serie: rala,
    date: fechaDeHoy(now),
  }
}

// ── Pintores ──────────────────────────────────────────────────────────────

function pintarFondo(ctx, accent) {
  const grad = ctx.createLinearGradient(0, 0, 0, H)
  grad.addColorStop(0, FONDO_TINTA)
  grad.addColorStop(1, '#07090C')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, W, H)

  // Tira de acento arriba (4px)
  ctx.fillStyle = accent
  ctx.fillRect(0, 0, W, 4)

  // Glow sutil del accent en la diagonal (radial)
  const glow = ctx.createRadialGradient(W * 0.85, H * 0.18, 0, W * 0.85, H * 0.18, 480)
  glow.addColorStop(0, hexToRgba(accent, 0.10))
  glow.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, H)
}

// Isotipo + "Rendi" a la izquierda, el dominio a la derecha. Si el logo no
// cargó (offline, timeout), queda la palabra sola: peor sin imagen que colgado.
// Con `marca` (la de un asesor, ya preparada por prepararMarca) va la suya en
// lugar de la de Rendi. Devuelve el `y` donde termina el encabezado.
function pintarEncabezado(ctx, logo, marca = null) {
  if (marca) return pintarMarcaDelAsesor(ctx, marca)
  const alto = 44
  ctx.textBaseline = 'middle'
  let x = PAD
  if (logo) {
    const ancho = alto * (logo.naturalWidth / logo.naturalHeight || 0.83)
    ctx.drawImage(logo, PAD, PAD, ancho, alto)
    x += ancho + 16
  }
  ctx.fillStyle = INK_0
  ctx.font = `600 34px ${FONT_SANS}`
  ctx.fillText('Rendi', x, PAD + alto / 2 + 1)

  ctx.fillStyle = INK_2
  ctx.font = `500 22px ${FONT_SANS}`
  ctx.textAlign = 'right'
  ctx.fillText(DOMINIO, W - PAD, PAD + alto / 2 + 1)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  return PAD + alto
}

// ── La marca del asesor ──────────────────────────────────────────────────
// Un asesor (plan Asesor) que comparte el gráfico lo manda con SU marca: su
// logo, su nombre y su matrícula arriba, como en el encabezado del informe
// (ReportPublic.jsx). Rendi queda chiquito en el pie («Hecho con Rendi el … ·
// rendi.finance»). La marca la pone CompartirGrafico.jsx en `spec.marca`, de
// GET /api/advisor/profile, y SÓLO si el asesor la cargó en «Tu marca»: sin
// eso, la imagen sale con la de Rendi. Es la del asesor también cuando está
// adentro de un cliente. No es nada de la cartera de nadie.

const ALTO_MARCA = 56
const AIRE_LOGO = 8
const ANCHO_MAX_LOGO = 300
const MATRICULA = (m) => `Idóneo registrado CNV · Mat. N° ${m}`

/** De la respuesta de GET /api/advisor/profile a la marca de la imagen; null
 * si el asesor no la cargó (o no hay nada que mostrar). Sólo un logo raster en
 * data: (lo que acepta el servidor), nunca una dirección de afuera. */
export function marcaParaLaImagen(perfil) {
  if (!perfil?.cargada) return null
  const nombre = String(perfil.name || '').trim()
  const matricula = String(perfil.matricula || '').trim()
  const logo = /^data:image\/(png|jpeg|webp);base64,/.test(String(perfil.logo || '')) ? perfil.logo : null
  if (!nombre && !matricula && !logo) return null
  return { nombre, matricula, logo }
}

// La marca lista para pintar: el logo ya cargado (con tope de espera, como las
// letras) y si va sobre el recuadro claro. Si el logo no carga, queda el nombre.
async function prepararMarca(marca) {
  if (!marca) return null
  const imagen = marca.logo ? await conTope(imagenDe(marca.logo), 1500) : null
  if (!imagen && !marca.nombre && !marca.matricula) return null
  return { nombre: marca.nombre, matricula: marca.matricula, imagen,
    recuadro: imagen ? vaSobreRecuadroClaro(pixelesDe(imagen)) : false }
}

// El canvas es oscuro siempre (R8, excepción 3): un logo oscuro sobre él no se
// ve. Por eso el logo va sobre un recuadro blanco —como en «Tu marca» y en el
// informe, que es papel claro—, salvo que sea de tinta CLARA sobre fondo
// transparente (un logo blanco), que en el recuadro desaparecería: ése va
// directo sobre el fondo oscuro. Un logo con fondo propio (un JPG) va en el
// recuadro, que lo enmarca. `pixeles`: RGBA, como getImageData().data.
export function vaSobreRecuadroClaro(pixeles) {
  if (!pixeles?.length) return true
  let transparentes = 0, oscuros = 0, claros = 0
  for (let i = 0; i < pixeles.length; i += 4) {
    if (pixeles[i + 3] < 128) { transparentes++; continue }
    const l = luminancia(pixeles[i], pixeles[i + 1], pixeles[i + 2])
    // Menos de 0,08 se pierde sobre el fondo (contraste < 2,3:1); más de 0,4,
    // sobre el blanco (igual).
    if (l < 0.08) oscuros++
    else if (l > 0.4) claros++
  }
  if (transparentes < (pixeles.length / 4) * 0.05) return true
  return claros <= oscuros
}

// Luminancia relativa (la de WCAG) de un color sRGB de 0 a 255.
function luminancia(r, g, b) {
  const lin = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

// Los pixeles del logo, achicado (alcanza para saber de qué color es la tinta).
// Un logo data: no ensucia el canvas, así que getImageData se puede leer.
function pixelesDe(img) {
  try {
    const lado = 48
    const c = document.createElement('canvas')
    c.width = lado
    c.height = lado
    const g = c.getContext('2d')
    g.drawImage(img, 0, 0, lado, lado)
    return g.getImageData(0, 0, lado, lado).data
  } catch {
    return null
  }
}

function pintarMarcaDelAsesor(ctx, marca) {
  let x = PAD
  const img = marca.imagen
  if (img) {
    const prop = img.naturalWidth / img.naturalHeight || 1
    const aire = marca.recuadro ? AIRE_LOGO : 0
    const altoMax = ALTO_MARCA - 2 * aire
    const ancho = Math.min(altoMax * prop, ANCHO_MAX_LOGO - 2 * aire)
    const alto = ancho / prop
    if (marca.recuadro) {
      ctx.fillStyle = BLANCO_LOGO
      roundRect(ctx, x, PAD, ancho + 2 * aire, ALTO_MARCA, 12)
      ctx.fill()
    }
    ctx.drawImage(img, x + aire, PAD + (ALTO_MARCA - alto) / 2, ancho, alto)
    x += ancho + 2 * aire + 20
  }
  const disponible = W - PAD - x
  const renglones = [
    marca.nombre && { texto: marca.nombre, peso: 600, tam: 30, tinta: INK_0 },
    marca.matricula && { texto: MATRICULA(marca.matricula), peso: 500, tam: 20, tinta: INK_2 },
  ].filter(Boolean)
  ctx.textBaseline = 'middle'
  const centros = renglones.length > 1 ? [PAD + 17, PAD + 44] : [PAD + ALTO_MARCA / 2]
  renglones.forEach((r, k) => {
    ctx.fillStyle = r.tinta
    ajustarFuente(ctx, r.texto, disponible, r.tam, r.peso, Math.round(r.tam * 0.7))
    ctx.fillText(truncateToWidth(ctx, r.texto, disponible), x, centros[k])
  })
  ctx.textBaseline = 'top'
  return PAD + ALTO_MARCA
}

// Con la marca del asesor, el dominio de Rendi pasa del encabezado al pie.
function conFirmaDeRendi(spec, marca) {
  if (!marca || !spec.date) return spec
  return { ...spec, date: `${spec.date} · ${DOMINIO}` }
}

// Eyebrow violeta + titular. Devuelve el `y` donde sigue el contenido.
function pintarTitular(ctx, spec, { tamano = 64, color = INK_0 } = {}) {
  let y = PAD + 44 + 64
  ctx.textBaseline = 'top'
  if (spec.eyebrow) {
    ctx.fillStyle = VIOLETA
    ctx.font = `500 28px ${FONT_SANS}`
    y = wrapText(ctx, String(spec.eyebrow), PAD, y, W - 2 * PAD, 34, 2)
    y += 14
  }
  if (spec.title) {
    ctx.fillStyle = color
    // wrapText no parte una palabra: si la más larga no entra en el ancho (un
    // nombre de una sola palabra larga), se achica la letra.
    const palabraMasLarga = String(spec.title).split(/\s+/).reduce((a, w) => (w.length > a.length ? w : a), '')
    const tam = ajustarFuente(ctx, palabraMasLarga, W - 2 * PAD, tamano, 600, 32)
    y = wrapText(ctx, String(spec.title), PAD, y, W - 2 * PAD, tam * 1.08, 2)
  }
  return y
}

// Deja en ctx.font el tamaño más grande (hasta `max`) con el que `texto` entra
// en `ancho`. Devuelve ese tamaño.
function ajustarFuente(ctx, texto, ancho, max, peso = 400, min = 14) {
  let t = max
  ctx.font = `${peso} ${t}px ${FONT_SANS}`
  while (t > min && ctx.measureText(texto).width > ancho) {
    t -= 1
    ctx.font = `${peso} ${t}px ${FONT_SANS}`
  }
  return t
}

function pintarPie(ctx, spec) {
  if (!spec.date) return
  ctx.fillStyle = INK_3
  ctx.font = `22px ${FONT_SANS}`
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(String(spec.date), PAD, H - PAD + 8)
  ctx.textBaseline = 'top'
}

// La torta con sus rótulos adentro. La comparten la tarjeta de distribución
// (sector) y la de composición (tipo + activos): mismo dibujo, mismas reglas.
function pintarTorta(ctx, porciones, colores, { cx, cy, R, r }) {
  // ── La torta: grande, con el nombre y el % adentro de cada porción ────
  const sumaPct = porciones.reduce((s, p) => s + p.pct, 0) || 1
  const hueco = porciones.length > 1 ? 0.012 : 0
  const arcos = []
  let a0 = -Math.PI / 2
  porciones.forEach((p, i) => {
    const barrido = (p.pct / sumaPct) * Math.PI * 2
    const desde = a0 + hueco / 2
    const hasta = a0 + barrido - hueco / 2
    if (hasta > desde) {
      ctx.beginPath()
      ctx.arc(cx, cy, R, desde, hasta)
      ctx.arc(cx, cy, r, hasta, desde, true)
      ctx.closePath()
      ctx.fillStyle = colores[i]
      ctx.fill()
    }
    arcos.push({ desde, hasta })
    a0 += barrido
  })

  // Rótulos adentro: TODA porción lleva su nombre si de alguna forma entra.
  // Se prueba en este orden, y gana el primero que cabe:
  //   1. horizontal, nombre arriba y % abajo, achicando la letra;
  //   2. vertical (a lo largo del radio, como en la torta de referencia):
  //      nombre y % en dos renglones, después en uno solo, achicando;
  //   3. sólo el %, vertical.
  // Si nada entra, la porción queda leída en la lista de abajo. Nunca se
  // dibuja un rótulo que se salga de su porción.
  // El texto horizontal no sigue al anillo: según el ángulo, la caja entra
  // más cerca del borde de afuera o del de adentro. Se prueban varios radios.
  const rm = (r + R) / 2
  const radios = [rm, rm + 14, rm - 14, rm + 28, rm - 28]
  const medir = (texto, peso, tam) => { ctx.font = `${peso} ${tam}px ${FONT_SANS}`; return ctx.measureText(texto).width }

  porciones.forEach((p, i) => {
    const { desde, hasta } = arcos[i]
    if (!(hasta > desde)) return
    const medio = (desde + hasta) / 2
    const pct = pctTxt(p.pct)
    const nombre = String(p.label)

    // Los renglones de cada opción: [texto, peso, tamaño].
    const horizontales = [[22, 32], [19, 26], [16, 21], [14, 17]]
      .map(([fn, fp]) => [[nombre, 600, fn], [pct, 700, fp]])
    const verticales = [
      ...[[16, 18], [13, 15]].map(([fn, fp]) => [[nombre, 600, fn], [pct, 700, fp]]),
      ...[14, 12, 10].map(t => [[`${nombre} ${pct}`, 600, t]]),
      ...[14, 11].map(t => [[pct, 700, t]]),
    ]
    const caja = (renglones) => ({
      ancho: Math.max(...renglones.map(([t, w, f]) => medir(t, w, f))),
      alto: renglones.reduce((s, [, , f]) => s + f, 0) + (renglones.length - 1) * 3,
    })
    const dibujar = (renglones, alto) => {
      let y = -alto / 2
      for (const [t, w, f] of renglones) {
        ctx.font = `${w} ${f}px ${FONT_SANS}`
        ctx.fillText(t, 0, y + f / 2)
        y += f + 3
      }
    }
    ctx.fillStyle = TINTA_PORCION
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'

    for (const renglones of horizontales) {
      const { ancho, alto } = caja(renglones)
      const rad = radios.find(rr => cajaDentroDePorcion(
        cx + Math.cos(medio) * rr, cy + Math.sin(medio) * rr, ancho + 12, alto + 8,
        { cx, cy, r, R, desde, hasta }))
      if (rad == null) continue
      ctx.save()
      ctx.translate(cx + Math.cos(medio) * rad, cy + Math.sin(medio) * rad)
      dibujar(renglones, alto)
      ctx.restore()
      return
    }

    for (const renglones of verticales) {
      const { ancho, alto } = caja(renglones)
      const rad = radioQueEntraVertical(ancho + 10, alto + 4, { r, R, desde, hasta })
      if (rad == null) continue
      ctx.save()
      ctx.translate(cx + Math.cos(medio) * rad, cy + Math.sin(medio) * rad)
      // A lo largo del radio, y nunca cabeza abajo: del lado izquierdo de la
      // torta se gira media vuelta para que se lea de izquierda a derecha.
      ctx.rotate(Math.cos(medio) < 0 ? medio + Math.PI : medio)
      dibujar(renglones, alto)
      ctx.restore()
      return
    }
  })
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
}

function pintarDistribucion(ctx, spec, logo) {
  const yTitulo = pintarTitular(ctx, spec)

  // ── La torta: grande, con el nombre y el % adentro de cada porción ────
  const porciones = spec.porciones || []
  const colores = resolverColores(porciones.map(p => p.color)).map(suavizar)
  const cx = W / 2
  const R = 310
  const r = 150
  const cy = yTitulo + 30 + R
  pintarTorta(ctx, porciones, colores, { cx, cy, R, r })

  // El centro: el total si el usuario eligió mostrar montos; si no, el isotipo.
  ctx.textAlign = 'center'
  if (spec.total) {
    ctx.fillStyle = INK_2
    ctx.font = `24px ${FONT_SANS}`
    ctx.textBaseline = 'alphabetic'
    ctx.fillText('Total', cx, cy - 24)
    ctx.fillStyle = INK_0
    // Que entre en el agujero: su ancho a la altura del texto, con margen.
    ajustarFuente(ctx, spec.total, 2 * Math.sqrt(r * r - 30 * 30) - 28, 42, 600)
    ctx.fillText(spec.total, cx, cy + 28)
  } else if (logo) {
    const alto = 96
    const ancho = alto * (logo.naturalWidth / logo.naturalHeight || 0.83)
    ctx.globalAlpha = 0.9
    ctx.drawImage(logo, cx - ancho / 2, cy - alto / 2, ancho, alto)
    ctx.globalAlpha = 1
  }
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'

  // ── La lista, en dos columnas (se lee por columna, de arriba abajo) ───
  const sep = 40
  const anchoCol = (W - 2 * PAD - sep) / 2
  const porColumna = Math.ceil(porciones.length / 2)
  const yLista = cy + R + 32
  // 40 px por fila, salvo que no entren antes del pie (12 filas con un
  // titular de dos renglones): ahí se aprietan.
  const fila = Math.min(40, (H - PAD - 46 - yLista) / Math.max(porColumna, 1))
  porciones.forEach((p, i) => {
    const colIdx = i < porColumna ? 0 : 1
    const x0 = PAD + colIdx * (anchoCol + sep)
    const x1 = x0 + anchoCol
    const yc = yLista + (i % porColumna) * fila + fila / 2

    ctx.fillStyle = colores[i]
    roundRect(ctx, x0, yc - 8, 16, 16, 4)
    ctx.fill()

    ctx.textBaseline = 'middle'
    ctx.textAlign = 'right'
    ctx.fillStyle = INK_0
    ctx.font = `600 24px ${FONT_SANS}`
    const pct = pctTxt(p.pct)
    ctx.fillText(pct, x1, yc)
    let limite = x1 - ctx.measureText(pct).width - 16
    if (p.monto) {
      ctx.fillStyle = INK_2
      ctx.font = `20px ${FONT_SANS}`
      ctx.fillText(p.monto, limite, yc)
      limite -= ctx.measureText(p.monto).width + 16
    }
    ctx.textAlign = 'left'
    ctx.fillStyle = INK_0
    ctx.font = `24px ${FONT_SANS}`
    const xLabel = x0 + 28
    ctx.fillText(truncateToWidth(ctx, String(p.label), limite - xLabel), xLabel, yc)
    ctx.textBaseline = 'top'
  })

  pintarPie(ctx, spec)
}

// ¿Dónde entra un texto puesto a lo largo del radio? `ancho` va en dirección
// radial (tiene que caber en el grosor del anillo) y `alto` de costado (tiene
// que caber en la apertura de la porción, medida en su borde de ADENTRO, que es
// el más angosto). Devuelve el radio del centro de la caja, o null.
function radioQueEntraVertical(ancho, alto, { r, R, desde, hasta }) {
  const centro = (r + R) / 2
  for (const rc of [centro, centro + 10, centro - 10]) {
    const adentro = rc - ancho / 2
    if (adentro < r + 6 || rc + ancho / 2 > R - 6) continue
    const mitadNecesaria = Math.atan((alto / 2) / adentro)
    if (mitadNecesaria <= (hasta - desde) / 2 - 0.006) return rc
  }
  return null
}

// ¿Entra una caja de texto centrada en (x, y) adentro de la porción? Se miran
// las esquinas y los puntos medios de los bordes: cada uno tiene que caer en
// el anillo (con margen) y entre los dos ángulos de la porción.
function cajaDentroDePorcion(x, y, ancho, alto, { cx, cy, r, R, desde, hasta }) {
  const pts = []
  for (const dx of [-0.5, 0, 0.5]) for (const dy of [-0.5, 0, 0.5]) pts.push([x + dx * ancho, y + dy * alto])
  return pts.every(([px, py]) => {
    const d = Math.hypot(px - cx, py - cy)
    if (d < r + 6 || d > R - 6) return false
    let ang = Math.atan2(py - cy, px - cx)
    while (ang < desde) ang += Math.PI * 2
    while (ang > desde + Math.PI * 2) ang -= Math.PI * 2
    return ang <= hasta - 0.01 && ang >= desde + 0.01
  })
}

// La paleta de la app es intensa a propósito (en pantalla cada porción tiene
// que distinguirse de un vistazo); en la imagen para redes se ve fluorescente.
// Acá cada color se lleva un poco hacia el gris claro de la tinta: los mismos
// tonos, más apagados y parejos entre sí. Sólo en el canvas.
function suavizar(color) {
  const m = String(color).match(/\d+(\.\d+)?/g)
  if (!m || m.length < 3 || String(color).startsWith('#')) return color
  const [r, g, b] = m.slice(0, 3).map(Number)
  const n = parseInt(INK_0.slice(1), 16)
  const base = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  const k = 0.22
  const gris = (r + g + b) / 3
  const mezcla = [r, g, b].map((v, i) => {
    const desaturado = v + (gris - v) * 0.18
    return Math.round(desaturado + (base[i] - desaturado) * k)
  })
  return `rgb(${mezcla.join(', ')})`
}

// Un color hex llevado hacia el negro: `factor` 1 lo deja igual, 0 es negro.
function oscurecer(hex, factor) {
  const n = parseInt(String(hex).slice(1), 16)
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => Math.round(v * factor))
  return `rgb(${c.join(', ')})`
}

function pintarComposicion(ctx, spec) {
  const yTitulo = pintarTitular(ctx, spec)
  const porciones = spec.porciones || []
  const colores = resolverColores(porciones.map(p => p.color)).map(suavizar)
  const cx = W / 2
  const R = 255
  const r = 128
  const cy = yTitulo + 22 + R
  pintarTorta(ctx, porciones, colores, { cx, cy, R, r })

  // ── El centro: cuánto está invertido (y el total, si eligió montos) ───
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = INK_2
  ctx.font = `24px ${FONT_SANS}`
  ctx.fillText('Invertido', cx, cy - 26)
  ctx.fillStyle = INK_0
  ctx.font = `700 56px ${FONT_SANS}`
  ctx.fillText(pctTxt(spec.invertido), cx, cy + 30)
  if (spec.total) {
    ctx.fillStyle = INK_2
    ajustarFuente(ctx, `Total ${spec.total}`, 2 * Math.sqrt(r * r - 62 * 62) - 24, 20, 400)
    ctx.fillText(`Total ${spec.total}`, cx, cy + 62)
  }
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'

  // ── Detalle por activo: una tarjetita por tipo ────────────────────────
  const grupos = spec.grupos || []
  if (grupos.length) {
    const colorDe = new Map(porciones.map((p, i) => [p.label, colores[i]]))
    const y0 = cy + R + 34
    const y1 = H - PAD - 44
    const gap = 14
    // Hasta 5, en UNA fila (tarjetas altas: entran todos los activos); más,
    // en dos filas de 4.
    const cols = grupos.length <= 5 ? grupos.length : 4
    const filas = Math.ceil(grupos.length / cols)
    const ancho = (W - 2 * PAD - gap * (cols - 1)) / cols
    const alto = (y1 - y0 - gap * (filas - 1)) / filas
    const renglon = 26
    const entran = Math.max(1, Math.floor((alto - 52) / renglon))

    grupos.forEach((g, i) => {
      const x = PAD + (i % cols) * (ancho + gap)
      const y = y0 + Math.floor(i / cols) * (alto + gap)
      const color = colorDe.get(g.label) || INK_2

      ctx.fillStyle = 'rgba(255,255,255,0.035)'
      roundRect(ctx, x, y, ancho, alto, 12)
      ctx.fill()
      ctx.fillStyle = color
      roundRect(ctx, x, y, 4, alto, 2)
      ctx.fill()

      // Encabezado: el tipo en su color y su % al lado.
      const xi = x + 18
      const xd = x + ancho - 14
      ctx.textBaseline = 'middle'
      const tamG = ancho < 200 ? 18 : 21
      ctx.fillStyle = color
      const pctG = ` ${pctTxt(g.pct)}`
      ctx.font = `${tamG}px ${FONT_SANS}`
      const anchoPct = ctx.measureText(pctG).width
      ctx.font = `600 ${tamG}px ${FONT_SANS}`
      const etiqueta = truncateToWidth(ctx, g.label, xd - xi - anchoPct)
      ctx.fillText(etiqueta, xi, y + 24)
      const xp = xi + ctx.measureText(etiqueta).width
      ctx.fillStyle = INK_0
      ctx.font = `${tamG}px ${FONT_SANS}`
      ctx.fillText(pctG, xp, y + 24)

      // Los activos, del más pesado al más liviano.
      const sobran = g.activos.length > entran ? g.activos.length - (entran - 1) : 0
      const visibles = sobran ? g.activos.slice(0, entran - 1) : g.activos
      visibles.forEach((a, k) => {
        const ya = y + 56 + k * renglon
        ctx.font = `600 18px ${FONT_SANS}`
        ctx.fillStyle = INK_0
        ctx.textAlign = 'right'
        const pa = pctTxt(a.pct)
        ctx.fillStyle = INK_2
        ctx.font = `18px ${FONT_SANS}`
        ctx.fillText(pa, xd, ya)
        const anchoPa = ctx.measureText(pa).width
        ctx.textAlign = 'left'
        ctx.fillStyle = INK_0
        ctx.font = `600 18px ${FONT_SANS}`
        ctx.fillText(truncateToWidth(ctx, String(a.label), xd - anchoPa - 12 - xi), xi, ya)
      })
      if (sobran) {
        ctx.fillStyle = INK_2
        ctx.font = `17px ${FONT_SANS}`
        ctx.fillText(`y ${sobran} más`, xi, y + 56 + visibles.length * renglon)
      }
      ctx.textBaseline = 'top'
    })
  }

  pintarPie(ctx, spec)
}

function pintarAportes(ctx, spec) {
  let y = pintarTitular(ctx, spec) + 26
  ctx.textBaseline = 'top'
  if (spec.alcance) {
    ctx.fillStyle = INK_2
    ctx.font = `500 20px ${FONT_SANS}`
    ctx.fillText(spec.alcance, PAD, y)
    y += 36
  }

  // ── Los tres números ───────────────────────────────────────────────────
  const stats = spec.stats || []
  const col = (W - 2 * PAD) / Math.max(stats.length, 1)
  stats.forEach((st, i) => {
    const x = PAD + i * col
    ctx.fillStyle = INK_2
    ctx.font = `22px ${FONT_SANS}`
    ctx.fillText(truncateToWidth(ctx, st.label, col - 16), x, y)
    ctx.fillStyle = st.tono ? TONE[st.tono] : INK_0
    // Un monto no se corta con "…": se achica hasta que entre.
    ajustarFuente(ctx, String(st.value), col - 16, stats.length > 2 ? 36 : 42, 600)
    ctx.fillText(String(st.value), x, y + 32)
    if (st.sub) {
      ctx.fillStyle = INK_2
      ctx.font = `19px ${FONT_SANS}`
      ctx.fillText(truncateToWidth(ctx, st.sub, col - 16), x, y + 80)
    }
  })
  y += 128

  // ── La barra: cuánto de cada lado ────────────────────────────────────
  const aporteColor = INK_2
  const mercadoColor = spec.gana === false ? TONE.red : VIOLETA
  if (spec.barra) {
    const ancho = W - 2 * PAD
    const a = (spec.barra.aportes / 100) * ancho
    ctx.save()
    roundRect(ctx, PAD, y, ancho, 16, 8)
    ctx.clip()
    ctx.fillStyle = aporteColor
    ctx.fillRect(PAD, y, a, 16)
    ctx.fillStyle = mercadoColor
    ctx.fillRect(PAD + a, y, ancho - a, 16)
    ctx.restore()
    y += 16
  }
  y += 44

  // ── El gráfico: el valor arriba, lo aportado abajo, y entre los dos lo
  //    que puso (o sacó) el mercado ───────────────────────────────────────
  const gx0 = PAD
  const gx1 = W - PAD
  const gy0 = y
  const gy1 = H - PAD - 120
  const serie = spec.serie || []
  const valores = serie.flatMap(p => [p.valor, p.aportado]).filter(Number.isFinite)
  if (serie.length > 1 && valores.length > 1) {
    const t0 = serie[0].ts
    const t1 = serie[serie.length - 1].ts
    let vMin = Math.min(...valores)
    let vMax = Math.max(...valores)
    const m = (vMax - vMin) * 0.08 || Math.abs(vMax) * 0.05 || 1
    vMin -= m
    vMax += m
    const X = (t) => gx0 + ((t - t0) / ((t1 - t0) || 1)) * (gx1 - gx0)
    const Y = (v) => gy1 - ((v - vMin) / (vMax - vMin)) * (gy1 - gy0)
    const conAportado = serie.filter(p => Number.isFinite(p.aportado))

    // La franja entre las dos líneas: lo que puso el mercado.
    if (conAportado.length > 1) {
      ctx.beginPath()
      conAportado.forEach((p, i) => (i ? ctx.lineTo(X(p.ts), Y(p.valor)) : ctx.moveTo(X(p.ts), Y(p.valor))))
      for (let i = conAportado.length - 1; i >= 0; i--) ctx.lineTo(X(conAportado[i].ts), Y(conAportado[i].aportado))
      ctx.closePath()
      ctx.fillStyle = hexToRgba(spec.gana === false ? TONE.red : VIOLETA, 0.22)
      ctx.fill()

      ctx.strokeStyle = aporteColor
      ctx.lineWidth = 3
      ctx.setLineDash([10, 9])
      ctx.beginPath()
      conAportado.forEach((p, i) => (i ? ctx.lineTo(X(p.ts), Y(p.aportado)) : ctx.moveTo(X(p.ts), Y(p.aportado))))
      ctx.stroke()
      ctx.setLineDash([])
    }

    ctx.strokeStyle = VIOLETA
    ctx.lineWidth = 5
    ctx.lineJoin = 'round'
    ctx.beginPath()
    serie.forEach((p, i) => (i ? ctx.lineTo(X(p.ts), Y(p.valor)) : ctx.moveTo(X(p.ts), Y(p.valor))))
    ctx.stroke()
  }

  // ── Leyenda ───────────────────────────────────────────────────────────
  const yl = gy1 + 34
  ctx.textBaseline = 'middle'
  ctx.font = `21px ${FONT_SANS}`
  let x = PAD
  const item = (dibujarMarca, texto) => {
    dibujarMarca(x)
    ctx.fillStyle = INK_0
    ctx.fillText(texto, x + 42, yl)
    x += 42 + ctx.measureText(texto).width + 30
  }
  item((x0) => { ctx.strokeStyle = VIOLETA; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(x0, yl); ctx.lineTo(x0 + 30, yl); ctx.stroke() }, 'Valor de la cartera')
  item((x0) => { ctx.strokeStyle = aporteColor; ctx.lineWidth = 3; ctx.setLineDash([8, 6]); ctx.beginPath(); ctx.moveTo(x0, yl); ctx.lineTo(x0 + 30, yl); ctx.stroke(); ctx.setLineDash([]) }, 'Lo que aportaste')
  item((x0) => { ctx.fillStyle = hexToRgba(spec.gana === false ? TONE.red : VIOLETA, 0.35); roundRect(ctx, x0, yl - 9, 30, 18, 4); ctx.fill() }, 'Mercado')
  if (spec.periodo) {
    ctx.fillStyle = INK_2
    ctx.textAlign = 'right'
    ctx.fillText(`Gráfico: ${spec.periodo}`, W - PAD, yl)
    ctx.textAlign = 'left'
  }
  ctx.textBaseline = 'top'

  pintarPie(ctx, spec)
}

function pintarRendimiento(ctx, spec) {
  const colorTitulo = TONE[spec.tono] || INK_0
  let y = pintarTitular(ctx, spec, { tamano: 120, color: colorTitulo })

  // ── Subtítulo: período, moneda y (si eligió) el valor de la cartera ──
  ctx.textBaseline = 'top'
  ctx.fillStyle = INK_2
  ctx.font = `26px ${FONT_SANS}`
  const sub = [spec.subtitle, spec.patrimonio ? `Valor de la cartera ${spec.patrimonio}` : null]
    .filter(Boolean).join(' · ')
  y = wrapText(ctx, sub, PAD, y + 8, W - 2 * PAD, 34, 2)

  // ── Los números: cartera, benchmark, diferencia ───────────────────────
  y += 36
  const stats = spec.stats || []
  const col = (W - 2 * PAD) / Math.max(stats.length, 1)
  stats.forEach((s, i) => {
    const x = PAD + i * col
    ctx.fillStyle = INK_2
    ctx.font = `22px ${FONT_SANS}`
    ctx.fillText(truncateToWidth(ctx, String(s.label), col - 20), x, y)
    ctx.fillStyle = TONE[s.tono] && s.tono !== 'gray' ? TONE[s.tono] : INK_0
    ajustarFuente(ctx, String(s.value), col - 20, stats.length > 2 ? 34 : 40, 600)
    ctx.fillText(String(s.value), x, y + 34)
  })
  y += 120

  // ── El gráfico ───────────────────────────────────────────────────────
  const gx0 = PAD
  const gx1 = W - PAD
  const gy0 = y
  const gy1 = H - PAD - 120
  const serie = spec.serie || []
  const valores = serie.flatMap(p => [p.cartera, p.bench]).filter(Number.isFinite)
  if (serie.length > 1 && valores.length > 1) {
    const t0 = serie[0].ts
    const t1 = serie[serie.length - 1].ts
    let vMin = Math.min(0, ...valores)
    let vMax = Math.max(0, ...valores)
    const margen = (vMax - vMin) * 0.08 || 1
    vMin -= margen
    vMax += margen
    const X = (t) => gx0 + ((t - t0) / ((t1 - t0) || 1)) * (gx1 - gx0)
    const Y = (v) => gy1 - ((v - vMin) / (vMax - vMin)) * (gy1 - gy0)

    // El cero: punteado, la referencia de "ni gané ni perdí".
    ctx.strokeStyle = LINEA
    ctx.lineWidth = 2
    ctx.setLineDash([4, 8])
    ctx.beginPath()
    ctx.moveTo(gx0, Y(0))
    ctx.lineTo(gx1, Y(0))
    ctx.stroke()
    ctx.setLineDash([])

    // Tramos sin cortes: un null parte la línea (serie partida), como en la app.
    const tramos = (clave) => {
      const out = []
      let actual = []
      for (const p of serie) {
        if (Number.isFinite(p[clave])) actual.push(p)
        else if (actual.length) { out.push(actual); actual = [] }
      }
      if (actual.length) out.push(actual)
      return out
    }
    const trazar = (tramo, clave) => {
      ctx.beginPath()
      tramo.forEach((p, i) => (i ? ctx.lineTo(X(p.ts), Y(p[clave])) : ctx.moveTo(X(p.ts), Y(p[clave]))))
    }

    // El benchmark primero, debajo: gris punteado.
    ctx.strokeStyle = INK_2
    ctx.lineWidth = 3
    ctx.setLineDash([10, 10])
    for (const tramo of tramos('bench')) { trazar(tramo, 'bench'); ctx.stroke() }
    ctx.setLineDash([])

    // La cartera: violeta de marca, con el área debajo.
    for (const tramo of tramos('cartera')) {
      if (tramo.length > 1) {
        trazar(tramo, 'cartera')
        ctx.lineTo(X(tramo[tramo.length - 1].ts), gy1)
        ctx.lineTo(X(tramo[0].ts), gy1)
        ctx.closePath()
        const area = ctx.createLinearGradient(0, gy0, 0, gy1)
        area.addColorStop(0, hexToRgba(VIOLETA, 0.28))
        area.addColorStop(1, hexToRgba(VIOLETA, 0))
        ctx.fillStyle = area
        ctx.fill()
      }
      ctx.strokeStyle = VIOLETA
      ctx.lineWidth = 5
      ctx.lineJoin = 'round'
      trazar(tramo, 'cartera')
      ctx.stroke()
    }
  }

  // ── Leyenda + veredicto ───────────────────────────────────────────────
  const yLeyenda = gy1 + 34
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 5
  ctx.strokeStyle = VIOLETA
  ctx.beginPath(); ctx.moveTo(PAD, yLeyenda); ctx.lineTo(PAD + 34, yLeyenda); ctx.stroke()
  ctx.fillStyle = INK_0
  ctx.font = `22px ${FONT_SANS}`
  ctx.fillText('Mi cartera', PAD + 46, yLeyenda)
  const xBench = PAD + 46 + ctx.measureText('Mi cartera').width + 40
  ctx.lineWidth = 3
  ctx.strokeStyle = INK_2
  ctx.setLineDash([8, 7])
  ctx.beginPath(); ctx.moveTo(xBench, yLeyenda); ctx.lineTo(xBench + 34, yLeyenda); ctx.stroke()
  ctx.setLineDash([])
  ctx.fillText(String(spec.benchLabel || ''), xBench + 46, yLeyenda)

  if (spec.veredicto) {
    ctx.fillStyle = VIOLETA
    ctx.font = `600 22px ${FONT_SANS}`
    ctx.textAlign = 'right'
    ctx.fillText(spec.veredicto, W - PAD, yLeyenda)
    ctx.textAlign = 'left'
  }
  ctx.textBaseline = 'top'

  pintarPie(ctx, spec)
}

// ── El gráfico técnico de la ficha ────────────────────────────────────────
// El spec lo arma utils/imagenGrafico.js con las cuentas del gráfico de la
// pantalla: todo viene en lugares de 0 a 100 (x a lo ancho, y de arriba abajo)
// y acá sólo se lleva a píxeles. Vertical 4:5 como las demás tarjetas: en
// WhatsApp se ve entera en el chat (una más alta se recorta en la vista
// previa) y el gráfico conserva un ancho donde se distinguen las velas.
// Letra de 20 a 24 px como mínimo: en un celular la imagen se mira a un
// tercio de su tamaño.
const COLUMNA_PRECIOS = 118
const ALTO_FECHAS = 40
const ALTO_RSI = 140
const ALTO_ADX = 84
const ALTO_SQUEEZE = 56
const ENTRE_PANELES = 44

// Todos los colores del spec (vienen como `rgb(var(--x))`, los del tema), en
// UNA lectura al navegador.
function coloresDelSpec(spec) {
  const crudos = new Set()
  const juntar = (x) => {
    if (typeof x === 'string') { if (/^(rgb|#)/.test(x)) crudos.add(x) }
    else if (Array.isArray(x)) x.forEach(juntar)
    else if (x && typeof x === 'object') Object.values(x).forEach(juntar)
  }
  juntar(spec)
  const lista = [...crudos]
  const resueltos = resolverColores(lista)
  const mapa = new Map(lista.map((c, k) => [c, resueltos[k]]))
  return (c, defecto = INK_2) => (c ? mapa.get(c) || c : defecto)
}

// `finEncabezado`: dónde termina el encabezado (el del asesor es más alto que el de Rendi).
function pintarGrafico(ctx, spec, finEncabezado = PAD + 44) {
  const color = coloresDelSpec(spec)
  const x0 = PAD
  const x1 = W - PAD - COLUMNA_PRECIOS
  const X = (p) => x0 + (p / 100) * (x1 - x0)
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'

  // ── Arriba: el activo y su precio; el período y cuánto se movió ───────
  let y = finEncabezado + 40
  ctx.fillStyle = INK_0
  ctx.textAlign = 'right'
  ctx.font = `600 48px ${FONT_SANS}`
  ctx.fillText(spec.precio.texto, W - PAD, y + 8)
  const anchoPrecio = ctx.measureText(spec.precio.texto).width
  ctx.textAlign = 'left'
  ajustarFuente(ctx, spec.activo, W - 2 * PAD - anchoPrecio - 40, 64, 600, 32)
  ctx.fillText(spec.activo, PAD, y)
  y += 80
  // A la derecha: cuánto se movió en lo que se ve y, si lo que se ve termina
  // antes de hoy, de qué día es el precio grande («Cierre del 30/04/25 · »).
  let anchoCambio = 0
  ctx.textAlign = 'right'
  ctx.font = `500 24px ${FONT_SANS}`
  if (spec.cambio) {
    ctx.fillStyle = TONE[spec.cambio.tono] || INK_2
    ctx.fillText(spec.cambio.texto, W - PAD, y)
    anchoCambio = ctx.measureText(spec.cambio.texto).width
  }
  if (spec.precio.fecha) {
    const fecha = spec.cambio ? `${spec.precio.fecha} · ` : spec.precio.fecha
    ctx.fillStyle = INK_2
    ctx.fillText(fecha, W - PAD - anchoCambio, y)
    anchoCambio += ctx.measureText(fecha).width
  }
  if (anchoCambio) anchoCambio += 32
  ctx.textAlign = 'left'
  // El período, en uno o dos renglones (no se achica: se lee en un celular).
  ctx.fillStyle = INK_2
  ctx.font = `24px ${FONT_SANS}`
  y = wrapText(ctx, spec.subtitulo, PAD, y, W - 2 * PAD - anchoCambio, 32, 2) + 16

  // ── Qué se ve: una referencia de cada capa, con su color ──────────────
  ctx.font = `22px ${FONT_SANS}`
  let lx = PAD
  for (const item of spec.leyenda || []) {
    const ancho = 34 + ctx.measureText(item.nombre).width
    if (lx > PAD && lx + ancho > W - PAD) { lx = PAD; y += 34 }
    pintarMuestra(ctx, item, lx, y + 13, color(item.color))
    ctx.fillStyle = INK_2
    ctx.fillText(item.nombre, lx + 34, y + 1)
    lx += ancho + 26
  }
  if (spec.leyenda?.length) y += 34
  const arriba = y + 18

  // ── Abajo: el pie (de abajo hacia arriba) ─────────────────────────────
  const lineasPie = [...(spec.pie || []), spec.date].filter(Boolean)
  ctx.font = `21px ${FONT_SANS}`
  const alturaPie = lineasPie.length * 28
  const pieY = H - 52 - alturaPie
  lineasPie.forEach((l, k) => {
    ctx.fillStyle = k === lineasPie.length - 1 ? INK_2 : INK_3
    ctx.fillText(truncateToWidth(ctx, l, W - 2 * PAD), PAD, pieY + k * 28)
  })

  // ── El reparto del alto entre el precio y los paneles ─────────────────
  const altoMarcas = spec.marcas?.length ? 46 : 0
  const altoRsi = spec.rsi ? ENTRE_PANELES + ALTO_RSI : 0
  const altoFuerza = spec.fuerza ? ENTRE_PANELES + ALTO_ADX + 10 + ALTO_SQUEEZE : 0
  const abajo = pieY - 30
  const altoPrecio = Math.max(260, abajo - arriba - altoMarcas - ALTO_FECHAS - altoRsi - altoFuerza)
  const g = spec.grafico
  const top = arriba
  const Y = (p) => top + (p / 100) * altoPrecio

  // La grilla: a la altura de los precios del costado y, desde el 10/12/2026
  // (Nico, «los rectángulos que tiene TradingView de fondo»), también parada en
  // cada fecha de abajo. La misma que la pantalla (LecturaTecnica, `data-grilla`).
  ctx.strokeStyle = color(g.grilla, LINEA)
  ctx.lineWidth = 1.5
  for (const t of g.eje) linea(ctx, x0, Y(t.y), x1, Y(t.y))
  for (const f of spec.fechas || []) {
    const cx = X(f.x)
    if (cx > x0 && cx < x1) linea(ctx, cx, top, cx, top + altoPrecio)
  }
  ctx.strokeStyle = LINEA
  linea(ctx, x0, top + altoPrecio, x1, top + altoPrecio)

  ctx.save()
  ctx.beginPath()
  ctx.rect(x0, top, x1 - x0, altoPrecio)
  ctx.clip()
  // Cada vela y cada barra en píxeles enteros, con la regla de la pantalla
  // (utils/velasNitidas.js). La mecha, de 2 píxeles: la imagen se mira achicada.
  const espacio = (g.espacio / 100) * (x1 - x0)
  const NITIDA = { dpr: 1, mecha: 2 }
  for (const pol of g.poligonos) {
    ctx.globalAlpha = pol.alpha ?? 0.1
    ctx.fillStyle = color(pol.color)
    ctx.beginPath()
    pol.puntos.forEach(([px, py], k) => (k ? ctx.lineTo(X(px), Y(py)) : ctx.moveTo(X(px), Y(py))))
    ctx.closePath()
    ctx.fill()
  }
  ctx.globalAlpha = 0.28
  for (const b of g.volumen) {
    ctx.fillStyle = color(b.sube ? g.sube : g.baja)
    const r = barraEnPixeles({ x: X(b.x), arriba: Y(b.y), abajo: Y(100) }, espacio, NITIDA)
    ctx.fillRect(r.x, r.y, r.ancho, r.alto)
  }
  ctx.globalAlpha = 1
  if (g.area) {
    const grad = ctx.createLinearGradient(0, top, 0, top + altoPrecio)
    const tinta = color(g.precio, INK_0)
    grad.addColorStop(0, conAlfa(tinta, 0.14))
    grad.addColorStop(1, conAlfa(tinta, 0))
    for (const tramo of g.area) {
      ctx.fillStyle = grad
      ctx.beginPath()
      tramo.forEach(([px, py], k) => (k ? ctx.lineTo(X(px), Y(py)) : ctx.moveTo(X(px), Y(py))))
      ctx.lineTo(X(tramo[tramo.length - 1][0]), Y(100))
      ctx.lineTo(X(tramo[0][0]), Y(100))
      ctx.closePath()
      ctx.fill()
    }
  }
  for (const l of g.lineas) polilinea(ctx, l.puntos, X, Y, color(l.color), l.ancho, l.alpha)
  if (g.area) for (const tramo of g.area) polilinea(ctx, tramo, X, Y, color(g.precio, INK_0), g.anchoPrecio ?? 3)
  for (const v of g.velas) {
    ctx.fillStyle = color(v.sube ? g.sube : g.baja)
    // La vela en curso (todavía se mueve), más transparente, como en la pantalla.
    ctx.globalAlpha = v.enCurso ? 0.55 : 1
    const { mecha, cuerpo } = velaEnPixeles({ x: X(v.x), h: Y(v.h), l: Y(v.l), o: Y(v.o), c: Y(v.c) }, espacio, NITIDA)
    ctx.fillRect(mecha.x, mecha.y, mecha.ancho, mecha.alto)
    ctx.fillRect(cuerpo.x, cuerpo.y, cuerpo.ancho, cuerpo.alto)
  }
  ctx.globalAlpha = 1
  const principal = g.etiquetas.find(e => e.principal)
  if (principal) {
    ctx.globalAlpha = 0.55
    ctx.strokeStyle = color(principal.color)
    ctx.lineWidth = 1.5
    ctx.setLineDash([6, 6])
    linea(ctx, x0, Y(principal.y), x1, Y(principal.y))
    ctx.setLineDash([])
    ctx.globalAlpha = 1
  }
  for (const t of g.trazos) {
    ctx.globalAlpha = t.alpha ?? 1
    ctx.strokeStyle = color(t.color)
    ctx.lineWidth = t.ancho || 3
    ctx.lineCap = 'round'
    ctx.setLineDash(t.punteada ? [12, 9] : [])
    // Una curva (una línea tuya de la otra escala, utils/imagenGrafico.js) va de
    // un trazo: en pedacitos, el punteado arrancaría de nuevo en cada uno.
    if (t.puntos) {
      ctx.lineJoin = 'round'
      ctx.beginPath()
      t.puntos.forEach(([px, py], k) => (k ? ctx.lineTo(X(px), Y(py)) : ctx.moveTo(X(px), Y(py))))
      ctx.stroke()
    } else linea(ctx, X(t.x1), Y(t.y1), X(t.x2), Y(t.y2))
  }
  ctx.setLineDash([])
  ctx.globalAlpha = 1
  for (const p of g.puntitos) {
    if (p.x < 0 || p.x > 100 || p.y < 0 || p.y > 100) continue
    ctx.beginPath()
    ctx.arc(X(p.x), Y(p.y), 7, 0, Math.PI * 2)
    ctx.fillStyle = color(p.color)
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = FONDO_TINTA
    ctx.stroke()
  }
  ctx.restore()

  // Los rótulos (niveles, ondas): donde dos se pisarían, queda el más importante.
  pintarRotulos(ctx, g.rotulos, X, Y, color, { x0, x1, top, bottom: top + altoPrecio })

  // La columna de precios: los redondos y, encima, las etiquetas de color.
  ctx.font = `22px ${FONT_SANS}`
  ctx.textBaseline = 'middle'
  for (const t of g.eje) {
    if (g.etiquetas.some(e => Math.abs(Y(e.y) - Y(t.y)) < 30)) continue
    ctx.fillStyle = INK_2
    ctx.fillText(t.texto, x1 + 14, Y(t.y))
  }
  // Primero el último precio; después tus horizontales, las que entran sin
  // pisar a una ya puesta (la raya se ve igual). Con muchas horizontales
  // juntas, si no, quedaba una pila de etiquetas ilegible.
  ctx.font = `600 22px ${FONT_SANS}`
  const puestas = []
  for (const e of [...g.etiquetas].sort((a, b) => Number(!!b.principal) - Number(!!a.principal))) {
    if (puestas.some(y0 => Math.abs(y0 - Y(e.y)) < 36)) continue
    puestas.push(Y(e.y))
    const ancho = Math.min(ctx.measureText(e.texto).width + 16, W - (x1 + 4) - 8)
    ctx.fillStyle = color(e.color)
    roundRect(ctx, x1 + 4, Y(e.y) - 17, ancho, 34, 6)
    ctx.fill()
    ctx.fillStyle = FONDO_TINTA
    ctx.fillText(truncateToWidth(ctx, e.texto, ancho - 12), x1 + 12, Y(e.y) + 1)
  }
  ctx.textBaseline = 'top'
  y = top + altoPrecio

  // ── Balances y dividendos, en una fila debajo del precio ──────────────
  if (altoMarcas) {
    ctx.font = `600 18px ${FONT_SANS}`
    ctx.textBaseline = 'middle'
    let fin = -Infinity
    for (const m of spec.marcas) {
      const txt = m.cuantos > 1 ? `${m.letra} ${m.cuantos}` : m.letra
      const ancho = Math.max(ctx.measureText(txt).width + 18, 30)
      const bx = Math.min(Math.max(X(m.x) - ancho / 2, x0), x1 - ancho)
      if (bx < fin + 4) continue
      const c = color(m.color)
      ctx.fillStyle = conAlfa(c, 0.18)
      roundRect(ctx, bx, y + 8, ancho, 30, 15)
      ctx.fill()
      ctx.strokeStyle = c
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.fillStyle = c
      ctx.textAlign = 'center'
      ctx.fillText(txt, bx + ancho / 2, y + 24)
      ctx.textAlign = 'left'
      fin = bx + ancho
    }
    ctx.textBaseline = 'top'
    y += altoMarcas
  }

  // ── Las fechas ─────────────────────────────────────────────────────────
  ctx.font = `22px ${FONT_SANS}`
  ctx.fillStyle = INK_2
  ctx.textAlign = 'center'
  let finFecha = -Infinity
  for (const f of spec.fechas) {
    const ancho = ctx.measureText(f.texto).width
    const cx = X(f.x)
    if (cx - ancho / 2 < Math.max(x0, finFecha + 16) || cx + ancho / 2 > x1) continue
    ctx.fillText(f.texto, cx, y + 10)
    finFecha = cx + ancho / 2
  }
  ctx.textAlign = 'left'
  y += ALTO_FECHAS

  // ── RSI ────────────────────────────────────────────────────────────────
  if (spec.rsi) {
    y += ENTRE_PANELES
    const Yr = (p) => y + (p / 100) * ALTO_RSI
    tituloDePanel(ctx, 'RSI', x0, y)
    ctx.strokeStyle = color(g.grilla, LINEA)
    ctx.lineWidth = 1.5
    ctx.setLineDash([6, 6])
    for (const n of spec.rsi.niveles) linea(ctx, x0, Yr(n.y), x1, Yr(n.y))
    ctx.setLineDash([])
    panelRecortado(ctx, x0, y, x1 - x0, ALTO_RSI, () => {
      for (const t of spec.rsi.lineas) polilinea(ctx, t, X, Yr, color(spec.rsi.color, INK_0), 2.5)
    })
    rotulosDeColumna(ctx, spec.rsi.niveles, spec.rsi.ultimo, x1, Yr)
    y += ALTO_RSI
  }

  // ── Fuerza de la tendencia: el ADX con su 23 y las barras del Squeeze ─
  if (spec.fuerza) {
    y += ENTRE_PANELES
    const Ya = (p) => y + (p / 100) * ALTO_ADX
    tituloDePanel(ctx, 'Fuerza de la tendencia (ADX)', x0, y)
    ctx.strokeStyle = color(g.grilla, LINEA)
    ctx.lineWidth = 1.5
    ctx.setLineDash([6, 6])
    linea(ctx, x0, Ya(spec.fuerza.clave.y), x1, Ya(spec.fuerza.clave.y))
    ctx.setLineDash([])
    panelRecortado(ctx, x0, y, x1 - x0, ALTO_ADX, () => {
      for (const t of spec.fuerza.lineas) polilinea(ctx, t, X, Ya, color(spec.fuerza.color, INK_0), 2.5)
    })
    rotulosDeColumna(ctx, [spec.fuerza.clave], null, x1, Ya)
    y += ALTO_ADX + 10
    const Ys = (p) => y + (p / 100) * ALTO_SQUEEZE
    const anchoBarra = Math.max((g.espacio * 0.7) / 100 * (x1 - x0), 1.5)
    panelRecortado(ctx, x0, y, x1 - x0, ALTO_SQUEEZE, () => {
      for (const b of spec.fuerza.barras) {
        ctx.globalAlpha = b.alpha ?? 1
        ctx.fillStyle = color(b.color)
        ctx.fillRect(X(b.x) - anchoBarra / 2, Ys(b.y), anchoBarra, Math.max((b.alto / 100) * ALTO_SQUEEZE, 1))
      }
      ctx.globalAlpha = 1
    })
  }
}

// La muestra de una capa en la leyenda: una raya, una raya cortada, una franja,
// una barra o una letra, en su color.
function pintarMuestra(ctx, item, x, y, c) {
  ctx.save()
  ctx.strokeStyle = c
  ctx.fillStyle = c
  ctx.lineCap = 'round'
  if (item.forma === 'banda') {
    ctx.globalAlpha = 0.25
    ctx.fillRect(x, y - 8, 24, 16)
    ctx.globalAlpha = 1
    ctx.lineWidth = 2
    linea(ctx, x, y - 8, x + 24, y - 8)
    linea(ctx, x, y + 8, x + 24, y + 8)
  } else if (item.forma === 'barra') {
    ctx.globalAlpha = 0.6
    ctx.fillRect(x + 2, y - 2, 5, 10)
    ctx.fillRect(x + 10, y - 9, 5, 17)
    ctx.fillRect(x + 18, y - 5, 5, 13)
  } else if (item.forma === 'letra') {
    ctx.font = `600 18px ${FONT_SANS}`
    ctx.textBaseline = 'middle'
    ctx.fillText('B', x + 2, y)
  } else {
    ctx.lineWidth = 4
    if (item.forma === 'punteada') ctx.setLineDash([7, 5])
    linea(ctx, x, y, x + 24, y)
  }
  ctx.restore()
}

function pintarRotulos(ctx, rotulos, X, Y, color, { x0, x1, top, bottom }) {
  const alto = 32
  const cajas = rotulos.map((r) => {
    ctx.font = `${r.forma === 'circulo' ? '600 ' : ''}20px ${FONT_SANS}`
    const ancho = r.forma === 'circulo' ? Math.max(ctx.measureText(r.texto).width + 18, alto) : ctx.measureText(r.texto).width + 20
    const px = X(r.x), py = Y(r.y)
    const bx = r.ancla === 'izq' ? px + 8 : r.ancla === 'der' ? px - 8 - ancho : px - ancho / 2
    const separa = r.forma === 'circulo' ? 10 : 4
    const by = r.vertical === 'arriba' ? py - alto - separa : r.vertical === 'abajo' ? py + separa : py - alto / 2
    // Fuera de lo que se ve, el rótulo no se pinta (su raya tampoco se ve).
    if (py < top || py > bottom) return null
    return { prioridad: r.prioridad || 0, x0: bx, x1: bx + ancho, y0: by, y1: by + alto, limite: { x0, x1 } }
  })
  const { tapados } = ubicarRotulos(cajas.map(c => c || { x0: 0, x1: 0, y0: 0, y1: 0 }))
  rotulos.forEach((r, k) => {
    const c = cajas[k]
    if (!c || tapados.has(k) || c.y0 < top - 4 || c.y1 > bottom + 4) return
    const borde = color(r.borde)
    ctx.textBaseline = 'middle'
    if (r.forma === 'circulo') {
      ctx.font = `600 20px ${FONT_SANS}`
      roundRect(ctx, c.x0, c.y0, c.x1 - c.x0, alto, alto / 2)
      ctx.fillStyle = FONDO_TINTA
      ctx.fill()
      ctx.lineWidth = 3
      ctx.strokeStyle = borde
      ctx.stroke()
      ctx.fillStyle = INK_0
      ctx.textAlign = 'center'
      ctx.fillText(r.texto, (c.x0 + c.x1) / 2, c.y0 + alto / 2 + 1)
      ctx.textAlign = 'left'
    } else {
      ctx.font = `20px ${FONT_SANS}`
      ctx.globalAlpha = 0.9
      ctx.fillStyle = FONDO_TINTA
      roundRect(ctx, c.x0, c.y0, c.x1 - c.x0, alto, 5)
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.fillStyle = borde
      ctx.fillRect(c.x0, c.y0, 4, alto)
      ctx.fillStyle = INK_0
      ctx.fillText(r.texto, c.x0 + 12, c.y0 + alto / 2 + 1)
    }
    ctx.textBaseline = 'top'
  })
}

function tituloDePanel(ctx, texto, x, y) {
  ctx.font = `500 21px ${FONT_SANS}`
  ctx.fillStyle = INK_2
  ctx.textBaseline = 'bottom'
  ctx.fillText(texto, x, y - 8)
  ctx.textBaseline = 'top'
}

// Los números del costado de un panel (70 y 30 del RSI, el 23 del ADX) y el
// valor de hoy en su etiqueta.
function rotulosDeColumna(ctx, niveles, ultimo, x1, Yp) {
  ctx.font = `20px ${FONT_SANS}`
  ctx.textBaseline = 'middle'
  ctx.fillStyle = INK_3
  for (const n of niveles) {
    if (ultimo && Math.abs(Yp(n.y) - Yp(ultimo.y)) < 24) continue
    ctx.fillText(n.texto, x1 + 14, Yp(n.y))
  }
  if (ultimo) {
    ctx.font = `600 20px ${FONT_SANS}`
    const ancho = ctx.measureText(ultimo.texto).width + 16
    ctx.fillStyle = INK_2
    roundRect(ctx, x1 + 4, Yp(ultimo.y) - 15, ancho, 30, 6)
    ctx.fill()
    ctx.fillStyle = FONDO_TINTA
    ctx.fillText(ultimo.texto, x1 + 12, Yp(ultimo.y) + 1)
  }
  ctx.textBaseline = 'top'
}

function panelRecortado(ctx, x, y, w, h, pintar) {
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  pintar()
  ctx.restore()
}

function linea(ctx, ax, ay, bx, by) {
  ctx.beginPath()
  ctx.moveTo(ax, ay)
  ctx.lineTo(bx, by)
  ctx.stroke()
}

function polilinea(ctx, puntos, X, Y, c, ancho = 2, alpha = 1) {
  if (!puntos?.length) return
  ctx.globalAlpha = alpha
  ctx.strokeStyle = c
  ctx.lineWidth = ancho
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.beginPath()
  puntos.forEach(([px, py], k) => (k ? ctx.lineTo(X(px), Y(py)) : ctx.moveTo(X(px), Y(py))))
  ctx.stroke()
  ctx.globalAlpha = 1
}

// Un color ya resuelto («rgb(70, 198, 224)» o un hex) con transparencia.
function conAlfa(c, a) {
  const m = String(c).match(/rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/)
  if (m) return `rgba(${m[1]},${m[2]},${m[3]},${a})`
  return String(c).startsWith('#') ? hexToRgba(c, a) : c
}

// Los colores de las porciones vienen como `rgb(var(--x))` (siguen al tema en
// la app). El canvas no resuelve var(), así que se leen del navegador DENTRO de
// un contenedor `.dark`: la imagen es oscura siempre, y una porción tiene que
// verse con su color de modo oscuro aunque el usuario esté en claro.
function resolverColores(colores) {
  if (typeof document === 'undefined' || !document.body) {
    return colores.map(c => (c && !c.includes('var(') ? c : INK_3))
  }
  const caja = document.createElement('div')
  caja.className = 'dark'
  caja.style.display = 'none'
  const muestra = document.createElement('span')
  caja.appendChild(muestra)
  document.body.appendChild(caja)
  try {
    return colores.map((c) => {
      if (!c) return INK_3
      if (!c.includes('var(')) return c
      muestra.style.color = ''
      muestra.style.color = c
      return getComputedStyle(muestra).color || INK_3
    })
  } finally {
    caja.remove()
  }
}

// El isotipo se carga una vez por sesión. Con timeout, como las fuentes: sin
// logo la tarjeta sale igual (con la palabra "Rendi" sola).
let logoPromesa = null
function cargarLogo() {
  if (typeof Image === 'undefined') return Promise.resolve(null)
  if (!logoPromesa) {
    logoPromesa = imagenDe(LOGO_SRC).then((img) => { if (!img) logoPromesa = null; return img })
  }
  return conTope(logoPromesa, 1500)
}

// Una imagen ya cargada, o null si no se pudo (el isotipo, el logo del asesor).
function imagenDe(src) {
  if (typeof Image === 'undefined' || !src) return Promise.resolve(null)
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

// La promesa, o null si tarda más de `ms`: peor sin imagen que colgado.
// También la usa CompartirGrafico para no esperar sin fin la marca del asesor.
export function conTope(promesa, ms) {
  return Promise.race([promesa, new Promise((resolve) => setTimeout(() => resolve(null), ms))])
}

// ── Helpers internos ──────────────────────────────────────────────────────

export function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 6) {
  if (!text) return y
  const words = String(text).split(/\s+/).filter(Boolean)
  let line = ''
  let drawn = 0
  for (let i = 0; i < words.length; i++) {
    const test = line ? line + ' ' + words[i] : words[i]
    const w = ctx.measureText(test).width
    if (w > maxWidth && line) {
      ctx.fillText(line, x, y)
      y += lineHeight
      drawn++
      if (drawn >= maxLines - 1 && i < words.length - 1) {
        // Última línea: ellipsis con lo que queda
        const rest = words.slice(i).join(' ')
        const ell = truncateToWidth(ctx, rest, maxWidth, '…')
        ctx.fillText(ell, x, y)
        return y + lineHeight
      }
      line = words[i]
    } else {
      line = test
    }
  }
  if (line) {
    ctx.fillText(line, x, y)
    y += lineHeight
  }
  return y
}

function truncateToWidth(ctx, str, maxWidth, suffix = '…') {
  if (ctx.measureText(str).width <= maxWidth) return str
  let out = str
  while (out.length > 1 && ctx.measureText(out + suffix).width > maxWidth) {
    out = out.slice(0, -1)
  }
  return out + suffix
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

export function hexToRgba(hex, alpha) {
  const c = String(hex).replace('#', '')
  if (c.length !== 6) return `rgba(0,0,0,${alpha})`
  const n = parseInt(c, 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return `rgba(${r},${g},${b},${alpha})`
}

// Precarga de fuentes para Canvas con timeout. Si en 700ms no resuelve,
// seguimos con fallback de sistema — peor un PNG con system-ui que un hang.
async function ensureFontsReady() {
  if (typeof document === 'undefined' || !document.fonts) return
  try {
    const SIZES = [
      `28px Geist`, `54px Geist`, `92px Geist`, `26px Geist`, `24px Geist`,
      // Las de métricas (distribución / rendimiento) usan también estos pesos.
      `22px Geist`, `500 22px Geist`, `500 28px Geist`, `600 26px Geist`,
      `600 34px Geist`, `600 64px Geist`, `600 120px Geist`,
      `600 16px Geist`, `600 13px Geist`, `700 18px Geist`, `700 15px Geist`,
      // La del gráfico técnico (imagenGrafico.js).
      `20px Geist`, `600 20px Geist`, `600 48px Geist`, `600 22px Geist`,
      // La marca del asesor (pintarMarcaDelAsesor): su nombre y su matrícula.
      `600 30px Geist`, `500 20px Geist`,
      `12px "JetBrains Mono"`, `13px "JetBrains Mono"`, `14px "JetBrains Mono"`,
    ]
    const loads = SIZES.map((spec) => {
      try { return document.fonts.load(spec) } catch { return Promise.resolve() }
    })
    const all = Promise.all(loads)
    const timeout = new Promise((resolve) => setTimeout(resolve, 700))
    await Promise.race([all, timeout])
  } catch { /* ignore */ }
}

export function dataURLToBlob(dataURL) {
  const parts = dataURL.split(',')
  const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/png'
  const bstr = atob(parts[1])
  const len = bstr.length
  const u8 = new Uint8Array(len)
  for (let i = 0; i < len; i++) u8[i] = bstr.charCodeAt(i)
  return new Blob([u8], { type: mime })
}
