// Análisis fundamental en el demo: la columna «Tu P&L» dice lo que ganó cada
// acción, no 0,0 %.
//
// EL ERROR (visto en producción el 02/12/2026, «Probar sin cuenta»): NVDA, AAPL,
// MSFT y TSLA decían «Tu P&L 0,0 %» mientras el análisis técnico de la misma
// cartera decía NVDA «+25,3 % desde que compraste». El bot de posts descartó el
// caso porque la captura mostraba un número falso.
//
// La cadena, de la pantalla hacia atrás:
//   1. La tabla (components/fundamentals/CarteraList) saca el % de valueEquityLot:
//      valor de hoy contra lo pagado. Bien: sin precio, valúa a costo y da 0.
//   2. Los precios los pide con `encodeURIComponent('NVDA,AAPL,…')`: las comas
//      viajan como «%2C». Bien: el servidor de verdad las decodifica.
//   3. En el demo el pedido no va al servidor: lo contesta utils/demo.js. Ahí
//      estaba el error — leía `symbols` con una expresión regular sobre el texto
//      crudo, «NVDA%2CAAPL%2C…» era UN símbolo inexistente y /prices contestaba
//      vacío. Sin precio, cada acción valía lo que costó: 0,0 %.
//
// Esta prueba monta la APP ENTERA (testing/pantallaConOjito) en /fundamentals con
// la cuenta del demo: la pantalla, utils/api.js y la puerta del demo de verdad,
// como en producción. Ninguna respuesta se escribe para la prueba. Lo esperado
// sale de los lotes y precios del propio demo con la cuenta de siempre (valor
// de hoy contra lo pagado + comisiones), no de la función de la pantalla.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { createElement as h } from 'react'
import {
  demoEscalado, prepararApp, textoConCortes, cargando, estado,
} from '../testing/pantallaConOjito'
import { montar } from '../testing/navegadorMinimo'
import { CLAVES_DE_LOS_TOURS } from '../components/tour/recorrido'
import { handleDemoRequest, EVENTO_MODO_DEMO } from '../utils/demo'

// Con factor 1 el demo contesta tal cual; el envoltorio cuenta los pedidos en
// vuelo, para saber cuándo la pantalla terminó de cargar.
vi.mock('../utils/demo', (io) => demoEscalado(io))
// El muñequito animado de Mervall-E dibuja un SVG que el navegador mínimo no tiene; no muestra datos.
vi.mock('../components/ai/mervalle/motor', async (io) => ({
  ...(await io()), crearMervallE: () => new Proxy({}, { get: () => () => {} }),
}))

const esperar = (ms) => new Promise(r => setTimeout(r, ms))

// Las filas de la tabla «Tus acciones y CEDEARs»: { ticker: lo que dice «Tu P&L» }.
function filasDeTuCartera(contenedor) {
  const tablas = []
  const pila = [contenedor]
  while (pila.length) {
    const n = pila.pop()
    if (n?.atributos?.role === 'table') tablas.push(n)
    if (n?.childNodes) pila.push(...n.childNodes)
  }
  const out = {}
  for (const tabla of tablas) {
    for (const fila of tabla.childNodes || []) {
      if (fila.nodeName !== 'BUTTON') continue
      const t = textoConCortes(fila).replace(/\s+/g, ' ').trim()
      const ticker = t.split(' ')[0]
      // «Tu P&L» es la última columna: el último % de la fila.
      const pnl = t.match(/([+−-]?\d[\d.]*,\d+%)\s*$/)?.[1] ?? null
      if (out[ticker] === undefined) out[ticker] = pnl
    }
  }
  return out
}

async function dibujarFundamentals() {
  localStorage.clear()
  localStorage.setItem('rendi_demo_mode', String(Date.now()))
  window.dispatchEvent(new Event(EVENTO_MODO_DEMO))
  localStorage.setItem('rendi_privacy', '0')
  for (const k of CLAVES_DE_LOS_TOURS) localStorage.setItem(k, '1')
  estado.factor = 1
  const { HelmetProvider } = await import('react-helmet-async')
  const { ToastProvider } = await import('../components/Toast')
  const { MemoryRouter } = await import('react-router-dom')
  const { default: App } = await import('../App')
  const el = () => h(HelmetProvider, null, h(ToastProvider, null,
    h(MemoryRouter, { initialEntries: ['/fundamentals'] }, h(App))))
  const m = await montar(el())
  let antes = null, quietas = 0
  for (let i = 0; i < 150 && (i < 8 || quietas < 6); i++) {
    await esperar(60)
    await m.redibujar(el())
    const t = textoConCortes(m.contenedor)
    quietas = (t === antes && estado.pendientes === 0 && !cargando(m.contenedor)) ? quietas + 1 : 0
    antes = t
  }
  const filas = filasDeTuCartera(m.contenedor)
  const sinTerminar = cargando(m.contenedor)
  await m.desmontar()
  if (sinTerminar) throw new Error('/fundamentals no terminó de cargar')
  return filas
}

// El % como lo escribe la pantalla (utils/format `pctVar` con 1 decimal).
const comoLaPantalla = (n) => {
  const v = Number(n.toFixed(1))
  const signo = v > 0 ? '+' : v < 0 ? '−' : ''
  return `${signo}${Math.abs(v).toFixed(1).replace('.', ',')}%`
}
const leerPct = (s) => Number(String(s).replace('−', '-').replace('%', '').replace(/\./g, '').replace(',', '.'))

// Lo que ganó un lote, del lote y el precio del demo: valor de hoy contra lo
// pagado + comisiones, en la moneda del lote (las dos puntas al mismo dólar).
function pnlDelLote(p) {
  const simbolo = p.broker === 'Cocos' ? `${p.asset}.BA` : p.asset
  const precio = handleDemoRequest('GET', `/prices?symbols=${simbolo}`)[simbolo]
  const costo = (p.invested || 0) + (p.commissions || 0)
  return ((precio * p.quantity - costo) / costo) * 100
}

let filas
beforeAll(async () => {
  await prepararApp({ ancho: 1280 })
  filas = await dibujarFundamentals()
}, 120000)

describe('Análisis fundamental del demo: «Tu P&L» de cada acción', () => {
  const lotes = () => handleDemoRequest('GET', '/positions').filter(p => !p.is_cash)
  const delTicker = (t) => lotes().filter(p => p.asset === t)

  it('la tabla está y tiene las cuatro acciones del demo', () => {
    for (const t of ['NVDA', 'AAPL', 'MSFT', 'TSLA']) expect(filas, `falta la fila de ${t}`).toHaveProperty(t)
  })

  it('ninguna dice 0,0 %: a todas les llegó el precio', () => {
    for (const t of ['NVDA', 'AAPL', 'MSFT', 'TSLA']) {
      expect(filas[t], `${t} sin «Tu P&L»`).not.toBeNull()
      expect(leerPct(filas[t]), `${t} dice ${filas[t]}: valuada a costo, sin precio`).not.toBe(0)
    }
  })

  it('NVDA dice +25,3 %, lo mismo que el análisis técnico («+25,3 % desde que compraste»)', () => {
    expect(filas.NVDA).toBe('+25,3%')
  })

  it('NVDA, MSFT y TSLA (un lote cada una, en Schwab) dicen lo que ganó su lote', () => {
    for (const t of ['NVDA', 'MSFT', 'TSLA']) {
      const [lote, ...otros] = delTicker(t)
      expect(otros, `${t} tiene un solo lote en el demo`).toHaveLength(0)
      expect(filas[t], t).toBe(comoLaPantalla(pnlDelLote(lote)))
    }
  })

  it('AAPL junta sus dos lotes (Schwab y el CEDEAR en Cocos): queda entre lo que ganó cada uno', () => {
    const pcts = delTicker('AAPL').map(pnlDelLote)
    expect(pcts).toHaveLength(2)
    const v = leerPct(filas.AAPL)
    expect(v).toBeGreaterThan(Math.min(...pcts) - 0.05)
    expect(v).toBeLessThan(Math.max(...pcts) + 0.05)
  })
})
