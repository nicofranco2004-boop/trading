// El demo lee los parámetros del pedido como el servidor: decodificados.
//
// Una pantalla que arma el pedido con encodeURIComponent manda las comas como
// «%2C» y el «^» de un índice como «%5E». El servidor (FastAPI) los decodifica
// antes de que la ruta los vea; el demo (utils/demo `handleDemoRequest`) los
// leía con expresiones regulares sobre el texto crudo y no encontraba nada.
// Así Análisis fundamental mostraba «Tu P&L 0,0 %» en todo el demo (02/12/2026,
// la prueba de la pantalla entera: pages/fundamentalsTuPnlEnElDemo.render.test.jsx).
//
// Acá: la misma pregunta, escrita de las dos maneras, tiene la misma respuesta.
// Lo que no ve: un parámetro que ninguna pantalla manda codificado (días,
// mercado, límite: letras y números, que encodeURIComponent deja iguales) —
// para esos, la regla de abajo sobre cómo se lee la consulta.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { handleDemoRequest } from './demo'

const pedir = (ruta) => handleDemoRequest('GET', ruta)
const codificada = (base, params) =>
  `${base}?${Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`
const cruda = (base, params) =>
  `${base}?${Object.entries(params).map(([k, v]) => `${k}=${v}`).join('&')}`

// Las rutas del demo que leen texto libre del pedido, con lo que mandan las
// pantallas que las piden codificado.
const CASOS = [
  // Análisis fundamental (CarteraList) y Alertas: varios símbolos en un pedido.
  ['/prices', { symbols: 'NVDA,AAPL,MSFT,TSLA,AAPL.BA' }],
  ['/prices/prev-close', { symbols: 'NVDA,AAPL,MSFT,TSLA,AAPL.BA' }],
  // Los minigráficos (LazySparkline, AssetMiniChart): un índice con «^».
  ['/prices/history', { symbol: '^MERV', period: '3m' }],
  ['/prices/history', { symbol: 'NVDA', period: '1m' }],
]

describe('el demo lee el pedido como el servidor: codificado o no, la misma respuesta', () => {
  it.each(CASOS)('%s %o', (base, params) => {
    expect(pedir(codificada(base, params))).toEqual(pedir(cruda(base, params)))
  })

  it('/prices con las comas codificadas trae los cuatro precios (no un objeto vacío)', () => {
    const r = pedir(codificada('/prices', { symbols: 'NVDA,AAPL,MSFT,TSLA' }))
    expect(Object.keys(r).sort()).toEqual(['AAPL', 'MSFT', 'NVDA', 'TSLA'])
  })

  it('el minigráfico de un índice se arma para «^MERV», no para «%5EMERV»', () => {
    expect(pedir(codificada('/prices/history', { symbol: '^MERV', period: '1m' })).symbol).toBe('^MERV')
  })

  it('la lista de símbolos se arma como main.get_prices: sin espacios, en mayúsculas, sin vacíos', () => {
    expect(pedir('/prices?symbols= nvda , aapl ,,')).toEqual(pedir('/prices?symbols=NVDA,AAPL'))
  })

  it('ninguna ruta del demo lee la consulta cruda con una expresión regular', () => {
    // La forma vieja: `(query || '').match(/symbols=([^&]+)/)`. No decodifica.
    // Todas leen de `parametrosDelPedido` (URLSearchParams). Mira el texto de
    // utils/demo.js: una lectura escrita de otra forma no la ve.
    const src = readFileSync(join(__dirname, 'demo.js'), 'utf8')
    expect(src).not.toMatch(/query\b[^\n]*\.match\(\s*\/[\w-]+=/)
  })
})
