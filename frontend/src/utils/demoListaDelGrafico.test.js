// El demo y la lista al costado del gráfico: el visitante puede poner banderas,
// nombrarlas y ordenar su lista, y queda en SU navegador (el overlay del demo),
// con la misma forma que contesta el servidor (main.watchlist_list).
import { describe, it, expect, beforeEach } from 'vitest'
import { instalarNavegadorMinimo } from '../testing/navegadorMinimo'
import { handleDemoRequest } from './demo.js'
import { BANDERAS } from './listaDelGrafico'

beforeEach(() => { instalarNavegadorMinimo() })

const lista = () => handleDemoRequest('GET', '/watchlist')

describe('el demo guarda las banderas del visitante', () => {
  it('GET /watchlist trae las siete banderas, en el orden de la pantalla, sin nombre', () => {
    const r = lista()
    expect(r.banderas.map(b => b.id)).toEqual(BANDERAS.map(b => b.id))
    expect(r.banderas.every(b => b.nombre === null)).toBe(true)
    expect(r.items.length).toBeGreaterThan(0)
  })

  it('agregar con bandera, cambiarla, nombrarla y ordenar: todo vuelve en el GET', () => {
    handleDemoRequest('POST', '/watchlist', { symbol: 'AAPL.BA', bandera: 'naranja' })
    let aapl = lista().items.find(i => i.symbol === 'AAPL.BA')
    expect(aapl.bandera).toBe('naranja')
    // Va al final de «como los acomodás».
    expect(aapl.orden).toBe(Math.max(...lista().items.map(i => i.orden ?? -1)))

    handleDemoRequest('PATCH', '/watchlist/AAPL.BA', { bandera: 'azul' })
    aapl = lista().items.find(i => i.symbol === 'AAPL.BA')
    expect(aapl.bandera).toBe('azul')
    handleDemoRequest('PATCH', '/watchlist/AAPL.BA', { bandera: 'dorada' })
    expect(lista().items.find(i => i.symbol === 'AAPL.BA').bandera).toBeNull()

    handleDemoRequest('PUT', '/watchlist/banderas/azul', { nombre: '  Para   comprar ' })
    expect(lista().banderas.find(b => b.id === 'azul').nombre).toBe('Para comprar')
    handleDemoRequest('PUT', '/watchlist/banderas/azul', { nombre: '' })
    expect(lista().banderas.find(b => b.id === 'azul').nombre).toBeNull()

    const simbolos = lista().items.map(i => i.symbol).reverse()
    handleDemoRequest('PUT', '/watchlist/orden', { simbolos })
    const lugar = Object.fromEntries(lista().items.map(i => [i.symbol, i.orden]))
    expect(simbolos.map(s => lugar[s])).toEqual(simbolos.map((_, i) => i))
  })

  it('«Cartera»: lo del demo, uno por ticker, cotizado como lo valúa Posiciones', () => {
    const { items } = handleDemoRequest('GET', '/watchlist/cartera')
    const de = Object.fromEntries(items.map(x => [x.symbol, x]))
    // Sin el efectivo; AAPL una vez (el primer lote, el de Schwab).
    expect(Object.keys(de)).toEqual(['NVDA', 'AAPL', 'MSFT', 'TSLA', 'SPY', 'GGAL', 'YPFD', 'AL30', 'BTC', 'ETH', 'SOL'])
    expect([de.GGAL.cotiza, de.GGAL.local]).toEqual(['GGAL.BA', true])
    // Como el servidor (backend/accion_local.es_lote_local, main.watchlist_cartera):
    // lo que se cotiza en BYMA y no es CEDEAR ni cripto, un bono en pesos también.
    // Hasta el 19/11 el demo tenía su propia regla y decía que no.
    expect([de.AL30.cotiza, de.AL30.local]).toEqual(['AL30.BA', true])
    expect([de.NVDA.cotiza, de.BTC.cotiza, de.BTC.mercado]).toEqual(['NVDA', 'BTC', 'cripto'])
    // La variación es la de Posiciones del demo (+4,4 % NVDA, la del mapa de calor).
    expect(de.NVDA.change_pct).toBeCloseTo(4.4, 1)
    expect(de.NVDA.change).toBeGreaterThan(0)
  })

  // Nico, 08/12 (mejora 3 del lienzo): el renglón muestra cuánto se movió hoy
  // en plata y en %. El servidor manda las dos (main.watchlist_list); el demo
  // mandaba sólo el % y la plata salía «—».
  it('GET /watchlist trae cuánto se movió hoy en plata y en %, con el mismo signo', () => {
    const { items } = lista()
    for (const i of items) {
      expect(Number.isFinite(i.change), i.symbol).toBe(true)
      expect(Math.sign(i.change), i.symbol).toBe(Math.sign(i.change_pct))
    }
    // El % es el del mapa de calor (−2,10 %), no el −2,09 % del cierre redondeado.
    expect(items.find(i => i.symbol === 'PLTR').change_pct).toBe(-2.1)
  })

  it('un activo en «Lista» y en «Cartera» se movió lo mismo en las dos', () => {
    handleDemoRequest('POST', '/watchlist', { symbol: 'NVDA' })
    const enLista = lista().items.find(i => i.symbol === 'NVDA')
    const enCartera = handleDemoRequest('GET', '/watchlist/cartera').items.find(i => i.symbol === 'NVDA')
    expect([enLista.price, enLista.change, enLista.change_pct]).toEqual([enCartera.price, enCartera.change, enCartera.change_pct])
  })

  it('una bandera que no existe no se nombra', () => {
    const r = handleDemoRequest('PUT', '/watchlist/banderas/dorada', { nombre: 'x' })
    expect(r.__demoBlocked).toBe(true)
  })
})
