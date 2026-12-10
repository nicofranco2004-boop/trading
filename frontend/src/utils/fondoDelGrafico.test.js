// El color de fondo del gráfico, a elección (Nico, 10/12/2026: «opciones de
// color de fondo que no sea 100 % negro»).
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { instalarNavegadorMinimo, montar, texto, enActo } from '../testing/navegadorMinimo'
import { FONDOS, FONDO_DE_FABRICA, claseDelFondo, elegirFondo, fondoElegido, useFondoDelGrafico } from './fondoDelGrafico'

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')

describe('el fondo del gráfico', () => {
  let montado
  beforeAll(() => { instalarNavegadorMinimo() })
  afterEach(async () => { await montado?.desmontar(); montado = null; localStorage.clear() })
  afterAll(() => { vi.unstubAllGlobals() })

  it('de fábrica, «Como Rendi»; lo guardado roto o desconocido, también', () => {
    expect(fondoElegido()).toBe(FONDO_DE_FABRICA)
    localStorage.setItem('rendi_grafico_fondo', 'fucsia')
    expect(fondoElegido()).toBe('rendi')
    expect(claseDelFondo('fucsia')).toBe('fondo-grafico-rendi')
  })

  it('elegir uno lo guarda; si después se borra lo guardado, vuelve el de fábrica', () => {
    elegirFondo('azul')
    expect(localStorage.getItem('rendi_grafico_fondo')).toBe('azul')
    expect(fondoElegido()).toBe('azul')
    localStorage.clear()
    expect(fondoElegido()).toBe('rendi')
    elegirFondo('inventado')                       // no es una opción: no cambia nada
    expect(localStorage.getItem('rendi_grafico_fondo')).toBe(null)
  })

  it('quien lo muestra se vuelve a dibujar al elegir otro (la caja y la sección cambian juntas)', async () => {
    function Muestra() { return h('span', null, useFondoDelGrafico()) }
    montado = await montar(h('div', null, h(Muestra), h(Muestra)))
    expect(texto(montado.contenedor)).toBe('rendirendi')
    await enActo(async () => { elegirFondo('grafito') })
    expect(texto(montado.contenedor)).toBe('grafitografito')
  })

  it('cada opción tiene su color en claro Y en oscuro, en canales (no hex: R8 del contrato)', () => {
    for (const f of FONDOS) {
      expect(f.clase).toBe(`fondo-grafico-${f.id}`)
      const claro = new RegExp(`^\\.${f.clase}\\s*\\{\\s*--grafico-fondo:\\s*([^;]+);`, 'm').exec(css)
      expect(claro, f.id).not.toBeNull()
      expect(claro[1]).not.toMatch(/#/)
      if (f.id === 'rendi') continue                  // usa bg-1, que ya cambia con el tema
      const oscuro = new RegExp(`\\.dark \\.${f.clase},\\s*\\.dark\\.${f.clase}\\s*\\{\\s*--grafico-fondo:\\s*(\\d+ \\d+ \\d+);`).exec(css)
      expect(oscuro, f.id).not.toBeNull()
      // Ninguno es negro del todo (lo que pidió Nico).
      expect(oscuro[1]).not.toBe('0 0 0')
    }
    // «Azul noche» en oscuro es el de TradingView, medido en la captura de Nico.
    expect(css).toMatch(/\.dark \.fondo-grafico-azul,\s*\.dark\.fondo-grafico-azul\s*\{\s*--grafico-fondo:\s*20 25 35;/)
  })
})
