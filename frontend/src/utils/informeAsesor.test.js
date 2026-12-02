import { describe, it, expect } from 'vitest'
import { tortasDelInforme, notasDeLasTortas, esInformeV2, COLOR_DE_CLASE } from './informeAsesor'
import { ASSET_CLASS_META } from './assetClass'

describe('tortasDelInforme', () => {
  it('sin composición (un v1, o a valor de compra) no hay tortas', () => {
    expect(tortasDelInforme(null)).toEqual([])
    expect(tortasDelInforme(undefined)).toEqual([])
  })

  it('agrupa las porciones chicas en "Otros" con la regla de toda la app', () => {
    const [tipo] = tortasDelInforme({
      tipo: [
        { key: 'cedear', label: 'CEDEARs', value_usd: 900, pct: 90 },
        { key: 'bond', label: 'Bonos', value_usd: 70, pct: 7 },
        { key: 'fund', label: 'Fondos (FCI)', value_usd: 20, pct: 2 },
        { key: 'crypto', label: 'Cripto', value_usd: 6, pct: 0.6 },
        { key: 'ar_stock', label: 'Acciones argentinas', value_usd: 4, pct: 0.4 },
      ],
    })
    expect(tipo.titulo).toBe('Por tipo de activo')
    expect(tipo.porciones.map(p => p.label)).toEqual(['CEDEARs', 'Bonos', 'Fondos (FCI)', 'Otros (2)'])
    expect(tipo.porciones[3].pct).toBeCloseTo(1.0)
  })

  it('una torta vacía no sale', () => {
    const tortas = tortasDelInforme({ tipo: [{ key: 'cedear', label: 'CEDEARs', value_usd: 10, pct: 100 }], moneda: [], cuenta: [] })
    expect(tortas.map(t => t.clave)).toEqual(['tipo'])
  })

  it('las cuentas toman color por orden; las monedas, el suyo', () => {
    const t = tortasDelInforme({
      moneda: [{ key: 'ARS', label: 'Pesos', value_usd: 60, pct: 60 }, { key: 'USD', label: 'Dólares', value_usd: 40, pct: 40 }],
      cuenta: [{ key: 'Cocos', label: 'Cocos', value_usd: 60, pct: 60 }, { key: 'IOL', label: 'IOL', value_usd: 40, pct: 40 }],
    })
    const [moneda, cuenta] = t
    expect(moneda.porciones.map(p => p.color)).toEqual(['rgb(var(--data-cyan))', 'rgb(var(--rendi-pos))'])
    expect(new Set(cuenta.porciones.map(p => p.color)).size).toBe(2)
  })

  it('los colores por tipo son los de la torta por tipo de la app', () => {
    // utils/informeAsesor no importa ASSET_CLASS_META (arrastraría la valuación
    // al informe público, que carga con la portada): los copia. Esto vigila que
    // la copia no se separe. El efectivo es la excepción declarada.
    const equivalente = { ar_stock: 'accion_ar', cedear: 'cedear', us_stock: 'accion_us', bond: 'bono', fund: 'fci', crypto: 'cripto', otro: 'otro' }
    for (const [clave, deLaApp] of Object.entries(equivalente)) {
      expect(COLOR_DE_CLASE[clave], clave).toBe(ASSET_CLASS_META[deLaApp].color)
    }
  })
})

describe('notasDeLasTortas', () => {
  it('cuenta las tenencias que no entraron', () => {
    expect(notasDeLasTortas({ moneda: [{}], sin_precio: 0 }).join(' ')).not.toMatch(/sin cotización/)
    expect(notasDeLasTortas({ moneda: [{}], sin_precio: 1 }).join(' ')).toMatch(/Una tenencia sin cotización/)
    expect(notasDeLasTortas({ moneda: [{}], sin_precio: 3 }).join(' ')).toMatch(/3 tenencias sin cotización/)
  })
})

describe('esInformeV2', () => {
  it('v1, sin v y v2', () => {
    expect(esInformeV2({ v: 1 })).toBe(false)
    expect(esInformeV2({})).toBe(false)
    expect(esInformeV2({ v: 2 })).toBe(true)
  })
})
