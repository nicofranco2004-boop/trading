// informeAsesor — de lo que trae el informe del período (congelado) a lo que
// dibuja el papel (pages/ReportPublic).
// ═══════════════════════════════════════════════════════════════════════════
// El servidor manda (`composicion`, ver `_composicion_del_informe` en
// backend/main.py) las tortas por moneda y por broker ya calculadas, y para la
// de TIPO DE ACTIVO las filas que mira el clasificador de la app: activo, tipo
// del importador, ¿bolsa argentina?, ¿efectivo? y cuánto vale. Esa torta la
// arma `classifyAsset` (utils/assetClass) —la misma función que la torta por
// tipo del Dashboard del asesor y la de Análisis del cliente— y no una segunda
// regla del servidor: con la de los grupos, un CEDEAR importado de IOL sin tipo
// salía «Acciones de EE.UU.» y la app del cliente decía «CEDEARs» (revisión de
// la tanda 1, 02/12).
//
// Liviano a propósito: el informe público se carga con la portada (App.jsx lo
// importa de entrada), así que esto no puede traer recharts ni los módulos de
// valuación. Por eso el clasificador NO se importa acá: el papel lo pide a
// demanda (`import('./assetClass')`) y se lo pasa a `tortasDelInforme`.
//
// ── Los colores son FIJOS (R8.2 de frontend/CLAUDE.md) ─────────────────────
// El papel del informe es claro SIEMPRE, en los dos temas: lo abren diez
// personas con diez configuraciones y se imprime. Con `rgb(var(--x))` la torta
// seguía al tema de quien lo abría y, en oscuro, «Otros» salía gris pálido
// sobre blanco. Son los valores del tema CLARO de los mismos tokens que usa la
// torta de la app (index.css, primer `:root`); una prueba vigila que no se
// separen (informeAsesor.test.js).

import { agruparPorciones } from './porciones'

const C = {
  violeta: 'rgb(91 75 214)',     // --data-violet
  cian: 'rgb(10 122 140)',       // --data-cyan
  azul: 'rgb(31 111 212)',       // --rendi-accent
  verde: 'rgb(10 129 73)',       // --rendi-pos
  ambar: 'rgb(138 90 4)',        // --data-amber
  bronce: 'rgb(165 112 34)',     // --cat-bronze
  magenta: 'rgb(201 53 212)',    // --cat-magenta
  naranja: 'rgb(195 96 9)',      // --cat-orange
  pizarra: 'rgb(113 122 152)',   // --cat-slate
  gris: 'rgb(111 123 147)',      // --cat-gray-2
  indigo: 'rgb(119 101 248)',    // --cat-indigo
  verdeAgua: 'rgb(78 132 125)',  // --cat-teal
}

// Por clase de la app (ASSET_CLASS_META). El efectivo es la excepción
// declarada: allá es `--ink-1`, un gris que sobre el papel desaparece.
export const COLOR_DE_CLASE = {
  cedear: C.violeta, accion_ar: C.cian, accion_us: C.azul, etf: C.verde,
  bono: C.ambar, plazo_fijo: C.bronce, fci: C.magenta, cripto: C.naranja,
  cash: C.pizarra, otro: C.gris,
}
// Las claves de la primera versión de la v2 (la regla de los grupos), por si
// algún informe se generó con ella: se dibujan igual que antes.
const COLOR_DE_CLASE_DE_GRUPOS = {
  ar_stock: C.cian, cedear: C.violeta, us_stock: C.azul, bond: C.ambar,
  fund: C.magenta, crypto: C.naranja, efectivo: C.pizarra, otro: C.gris,
}

const COLOR_DE_MONEDA = { ARS: C.cian, USD: C.verde, USDT: C.naranja }

// Las cuentas no tienen color propio: van por orden, de la más grande a la más chica.
const COLORES_EN_ORDEN = [C.violeta, C.ambar, C.cian, C.magenta, C.verde, C.naranja, C.indigo, C.verdeAgua]

/** ¿Es un informe de la v2 en adelante? Un v1 ya mandado no trae `v: 2`. */
export const esInformeV2 = (r) => Number(r?.v || 1) >= 2

// «Otros» (agruparPorciones) trae el gris del tema: en el papel, el fijo.
const conOtrosFijo = (porciones) => porciones.map(p => (p.key === '__otros__' ? { ...p, color: C.gris } : p))

function porcionesDelServidor(lista, color) {
  return (lista || [])
    .filter(p => p && Number(p.value_usd) > 0)
    .map((p, i) => ({ key: p.key, label: p.label, color: color(p, i), value: Number(p.value_usd), pct: Number(p.pct) }))
}

/**
 * Las porciones de «Por tipo de activo»: con `clasificar` (el
 * `computeClassBreakdown` de utils/assetClass) sobre `tipo_filas`. Sin el
 * clasificador todavía cargado, null (el papel espera). Un informe de la
 * primera v2 trae la torta ya hecha (`tipo`): se usa tal cual.
 */
function porcionesPorTipo(composicion, clasificar) {
  if (Array.isArray(composicion.tipo_filas)) {
    if (!clasificar) return null
    const { items } = clasificar(composicion.tipo_filas.map(f => ({ ...f, value_usd: Number(f.value_usd) })))
    return items.map(it => ({ key: it.key, label: it.label, color: COLOR_DE_CLASE[it.key] || C.gris, value: it.value, pct: it.pct }))
  }
  return porcionesDelServidor(composicion.tipo, (p) => COLOR_DE_CLASE_DE_GRUPOS[p.key] || C.gris)
}

/**
 * tortasDelInforme — las tortas para dibujar, cada una
 * { clave, titulo, porciones: [{ key, label, color, value, pct }] }, o
 * `porciones: null` si es la de tipo y el clasificador todavía no llegó (el
 * papel deja su lugar). Una torta sin porciones no sale. Sin `composicion` (un
 * v1) devuelve [].
 */
export function tortasDelInforme(composicion, { clasificar = null } = {}) {
  if (!composicion) return []
  const tipo = porcionesPorTipo(composicion, clasificar)
  const tortas = [
    { clave: 'tipo', titulo: 'Por tipo de activo', items: tipo },
    { clave: 'moneda', titulo: 'Por moneda', items: porcionesDelServidor(composicion.moneda, (p) => COLOR_DE_MONEDA[p.key] || C.gris) },
    { clave: 'cuenta', titulo: 'Por broker', items: porcionesDelServidor(composicion.cuenta, (_p, i) => COLORES_EN_ORDEN[i % COLORES_EN_ORDEN.length]) },
  ]
  return tortas
    .map(({ clave, titulo, items }) => ({ clave, titulo, porciones: items === null ? null : conOtrosFijo(agruparPorciones(items)) }))
    .filter(t => t.porciones === null || t.porciones.length > 0)
}

/** Lo que el papel aclara debajo de las tortas. */
export function notasDeLasTortas(composicion) {
  if (!composicion) return []
  const notas = ['Incluye el efectivo de cada cuenta.']
  if ((composicion.moneda || []).length > 0) {
    notas.push('La moneda es la de la cuenta donde está cada tenencia: un CEDEAR comprado en pesos cuenta en pesos.')
  }
  // Desde la revisión de la tanda 1: lo que no tiene cotización cuenta a su
  // valor de compra (el piso de los grupos). La primera v2 lo dejaba afuera.
  const aCosto = Number(composicion.a_costo || 0)
  if (aCosto > 0) {
    notas.push(aCosto === 1
      ? 'Una tenencia sin cotización cuenta a su valor de compra.'
      : `${aCosto} tenencias sin cotización cuentan a su valor de compra.`)
  }
  const n = Number(composicion.sin_precio || 0)
  if (n > 0) {
    notas.push(n === 1
      ? 'Una tenencia sin cotización no entra en las tortas.'
      : `${n} tenencias sin cotización no entran en las tortas.`)
  }
  return notas
}
