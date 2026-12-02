import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tortasDelInforme, notasDeLasTortas, esInformeV2, COLOR_DE_CLASE } from './informeAsesor'
import { ASSET_CLASS_META, computeClassBreakdown } from './assetClass'

// Lo que manda el servidor para «Por tipo de activo» desde la revisión de la
// tanda 1 (02/12): las filas que mira el clasificador de la app.
const FILAS = [
  // CEDEAR importado de IOL/PPI sin tipo (el export no lo trae): con la regla
  // de los grupos salía «Acciones de EE.UU.»; la app dice CEDEARs.
  { asset: 'AAPL', asset_type: 'OTHER', is_ar_market: true, is_cash: false, value_usd: 400 },
  // Bono sin tipo: con la regla de los grupos, «Sin clasificar».
  { asset: 'AL30', asset_type: null, is_ar_market: true, is_cash: false, value_usd: 300 },
  // Acción de EE.UU. que no está en la lista, en un broker del exterior.
  { asset: 'SMCI', asset_type: null, is_ar_market: false, is_cash: false, value_usd: 200 },
  { asset: 'PESOS', asset_type: null, is_ar_market: false, is_cash: true, value_usd: 100 },
]

describe('tortasDelInforme', () => {
  it('sin composición (un v1) no hay tortas', () => {
    expect(tortasDelInforme(null)).toEqual([])
    expect(tortasDelInforme(undefined)).toEqual([])
  })

  it('«Por tipo de activo» la clasifica la regla de la app, no la de los grupos', () => {
    const [tipo] = tortasDelInforme({ tipo_filas: FILAS }, { clasificar: computeClassBreakdown })
    expect(tipo.titulo).toBe('Por tipo de activo')
    const porLabel = Object.fromEntries(tipo.porciones.map(p => [p.label, Math.round(p.pct)]))
    expect(porLabel).toEqual({ CEDEARs: 40, 'Bonos y letras': 30, 'Acciones US': 20, Efectivo: 10 })
  })

  it('con el clasificador todavía cargando, la torta por tipo guarda su lugar', () => {
    const tortas = tortasDelInforme({ tipo_filas: FILAS, moneda: [{ key: 'ARS', label: 'Pesos', value_usd: 1, pct: 100 }] })
    expect(tortas[0]).toEqual({ clave: 'tipo', titulo: 'Por tipo de activo', porciones: null })
    expect(tortas[1].clave).toBe('moneda')
  })

  it('un informe de la primera v2 (torta por tipo ya hecha) se sigue dibujando', () => {
    const [tipo] = tortasDelInforme({
      tipo: [
        { key: 'cedear', label: 'CEDEARs', value_usd: 900, pct: 90 },
        { key: 'bond', label: 'Bonos', value_usd: 70, pct: 7 },
        { key: 'fund', label: 'Fondos (FCI)', value_usd: 20, pct: 2 },
        { key: 'crypto', label: 'Cripto', value_usd: 6, pct: 0.6 },
        { key: 'ar_stock', label: 'Acciones argentinas', value_usd: 4, pct: 0.4 },
      ],
    })
    expect(tipo.porciones.map(p => p.label)).toEqual(['CEDEARs', 'Bonos', 'Fondos (FCI)', 'Otros (2)'])
    expect(tipo.porciones[3].pct).toBeCloseTo(1.0)
  })

  it('una torta vacía no sale', () => {
    const tortas = tortasDelInforme({ tipo: [{ key: 'cedear', label: 'CEDEARs', value_usd: 10, pct: 100 }], moneda: [], cuenta: [] })
    expect(tortas.map(t => t.clave)).toEqual(['tipo'])
  })

  it('los colores son fijos (el papel es claro siempre, R8.2): ni un var() del tema', () => {
    const t = tortasDelInforme({
      tipo_filas: FILAS,
      moneda: [{ key: 'ARS', label: 'Pesos', value_usd: 60, pct: 60 }, { key: 'USD', label: 'Dólares', value_usd: 40, pct: 40 }],
      cuenta: [{ key: 'Cocos', label: 'Cocos', value_usd: 60, pct: 60 }, { key: 'IOL', label: 'IOL', value_usd: 40, pct: 40 }],
    }, { clasificar: computeClassBreakdown })
    const colores = t.flatMap(x => x.porciones.map(p => p.color))
    expect(colores.length).toBeGreaterThan(0)
    for (const c of colores) expect(c).toMatch(/^rgb\(\d+ \d+ \d+\)$/)
    // «Otros» también: agruparPorciones le pone el gris del tema.
    const [tipo] = tortasDelInforme({
      tipo: [
        { key: 'cedear', label: 'CEDEARs', value_usd: 96, pct: 96 },
        { key: 'fund', label: 'Fondos', value_usd: 2, pct: 1 },
        { key: 'crypto', label: 'Cripto', value_usd: 2, pct: 1 },
      ],
    })
    expect(tipo.porciones.at(-1).label).toBe('Otros (2)')
    expect(tipo.porciones.at(-1).color).toMatch(/^rgb\(\d+ \d+ \d+\)$/)
  })

  it('cada color por tipo es el del tema CLARO del mismo token que usa la torta de la app', () => {
    // index.css: el primer valor de cada token es el del tema claro.
    const css = readFileSync(fileURLToPath(new URL('../index.css', import.meta.url)), 'utf8')
    const claro = (token) => {
      const m = css.match(new RegExp(`--${token}\\s*:\\s*(\\d+) (\\d+) (\\d+)`))
      return m && `rgb(${m[1]} ${m[2]} ${m[3]})`
    }
    for (const [clave, meta] of Object.entries(ASSET_CLASS_META)) {
      if (clave === 'cash') continue   // excepción declarada: --ink-1 desaparece sobre el papel
      const token = meta.color.match(/--([\w-]+)/)[1]
      expect(COLOR_DE_CLASE[clave], clave).toBe(claro(token))
    }
  })
})

describe('notasDeLasTortas', () => {
  it('lo que no tiene cotización cuenta a su valor de compra', () => {
    expect(notasDeLasTortas({ moneda: [{}], a_costo: 0 }).join(' ')).not.toMatch(/sin cotización/)
    expect(notasDeLasTortas({ moneda: [{}], a_costo: 1 }).join(' ')).toMatch(/Una tenencia sin cotización cuenta a su valor de compra/)
    expect(notasDeLasTortas({ moneda: [{}], a_costo: 3 }).join(' ')).toMatch(/3 tenencias sin cotización cuentan a su valor de compra/)
  })

  it('un informe de la primera v2 sigue diciendo que no entraron', () => {
    expect(notasDeLasTortas({ moneda: [{}], sin_precio: 1 }).join(' ')).toMatch(/Una tenencia sin cotización no entra en las tortas/)
  })
})

describe('esInformeV2', () => {
  it('v1, sin v y v2', () => {
    expect(esInformeV2({ v: 1 })).toBe(false)
    expect(esInformeV2({})).toBe(false)
    expect(esInformeV2({ v: 2 })).toBe(true)
  })
})
