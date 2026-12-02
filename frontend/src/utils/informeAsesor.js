// informeAsesor — de lo que trae el informe del período (congelado) a lo que
// dibuja el papel (pages/ReportPublic).
// ═══════════════════════════════════════════════════════════════════════════
// El servidor manda las tres tortas ya calculadas (`composicion`, ver
// `_composicion_del_informe` en backend/main.py): qué porciones, cuánto vale
// cada una y su %. Acá sólo se le pone color a cada porción y se agrupan las
// chicas en "Otros" con `agruparPorciones`, la misma regla de todas las tortas
// de la app. No se recalcula nada: el informe es una foto, y lo que se ve tiene
// que ser lo que se congeló.
//
// Liviano a propósito: el informe público se carga con la portada (App.jsx lo
// importa de entrada), así que esto no puede traer recharts ni los módulos de
// valuación. Por eso los colores de la torta por tipo están escritos acá y no
// importados de `ASSET_CLASS_META` (utils/assetClass, que arrastra la
// valuación); una prueba vigila que sean los mismos.

import { agruparPorciones } from './porciones'

// Las claves son las de `advisor_groups.classify` (backend), más el efectivo.
// Los colores, los de la torta por tipo de la app (ASSET_CLASS_META), salvo el
// efectivo: allá es `--ink-1`, un gris que en el tema oscuro es casi blanco y
// sobre el papel —claro siempre— desaparece.
export const COLOR_DE_CLASE = {
  ar_stock: 'rgb(var(--data-cyan))',      // = accion_ar
  cedear: 'rgb(var(--data-violet))',      // = cedear
  us_stock: 'rgb(var(--rendi-accent))',   // = accion_us
  bond: 'rgb(var(--data-amber))',         // = bono
  fund: 'rgb(var(--cat-magenta))',        // = fci
  crypto: 'rgb(var(--cat-orange))',       // = cripto
  efectivo: 'rgb(var(--cat-slate))',
  otro: 'rgb(var(--cat-gray-2))',         // = otro
}

const COLOR_DE_MONEDA = {
  ARS: 'rgb(var(--data-cyan))',
  USD: 'rgb(var(--rendi-pos))',
  USDT: 'rgb(var(--cat-orange))',
}

// Las cuentas no tienen color propio: van por orden, de la más grande a la más chica.
const COLORES_EN_ORDEN = [
  'rgb(var(--data-violet))', 'rgb(var(--data-amber))', 'rgb(var(--data-cyan))',
  'rgb(var(--cat-magenta))', 'rgb(var(--rendi-pos))', 'rgb(var(--cat-orange))',
  'rgb(var(--cat-indigo))', 'rgb(var(--cat-teal))',
]
const GRIS = 'rgb(var(--cat-gray-2))'

const TORTAS = [
  { clave: 'tipo', titulo: 'Por tipo de activo', color: (p) => COLOR_DE_CLASE[p.key] || GRIS },
  { clave: 'moneda', titulo: 'Por moneda', color: (p) => COLOR_DE_MONEDA[p.key] || GRIS },
  { clave: 'cuenta', titulo: 'Por broker', color: (_p, i) => COLORES_EN_ORDEN[i % COLORES_EN_ORDEN.length] },
]

/** ¿Es un informe de la v2 en adelante? Un v1 ya mandado no trae `v: 2`. */
export const esInformeV2 = (r) => Number(r?.v || 1) >= 2

/**
 * tortasDelInforme — las tortas para dibujar, cada una
 * { clave, titulo, porciones: [{ key, label, color, value, pct }] }.
 * Una torta sin porciones no sale. Sin `composicion` (un v1, o un informe a
 * valor de compra) devuelve [].
 */
export function tortasDelInforme(composicion) {
  if (!composicion) return []
  return TORTAS.map(({ clave, titulo, color }) => {
    const items = (composicion[clave] || [])
      .filter(p => p && Number(p.value_usd) > 0)
      .map((p, i) => ({ key: p.key, label: p.label, color: color(p, i), value: Number(p.value_usd), pct: Number(p.pct) }))
    return { clave, titulo, porciones: agruparPorciones(items) }
  }).filter(t => t.porciones.length > 0)
}

/** Lo que el papel aclara debajo de las tortas. */
export function notasDeLasTortas(composicion) {
  if (!composicion) return []
  const notas = ['Incluye el efectivo de cada cuenta.']
  if ((composicion.moneda || []).length > 0) {
    notas.push('La moneda es la de la cuenta donde está cada tenencia: un CEDEAR comprado en pesos cuenta en pesos.')
  }
  const n = Number(composicion.sin_precio || 0)
  if (n > 0) {
    notas.push(n === 1
      ? 'Una tenencia sin cotización no entra en las tortas.'
      : `${n} tenencias sin cotización no entran en las tortas.`)
  }
  return notas
}
