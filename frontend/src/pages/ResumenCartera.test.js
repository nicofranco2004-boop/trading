// /resumen-cartera: lo puro de la página (el entorno de pruebas no dibuja).
import { describe, it, expect } from 'vitest'
import { taparMontos, subtituloDelResumenDeCartera } from './ResumenCartera'

describe('el último resumen de tu cartera', () => {
  it('con «Ocultar saldos» se tapan los montos y quedan los %', () => {
    expect(taparMontos('Lo que más subió hoy: AAPL +US$ 1.250,00 (+2,5%), MSFT −US$ 50,00 (−2,0%).'))
      .toBe('Lo que más subió hoy: AAPL +US$ ••• (+2,5%), MSFT −US$ ••• (−2,0%).')
    expect(taparMontos('Tu cartera hoy: +US$ 200,00 (+1,6%)')).toBe('Tu cartera hoy: +US$ ••• (+1,6%)')
  })

  it('dice de qué día es: el de hoy, o el último que llegó', () => {
    expect(subtituloDelResumenDeCartera({ fecha: '2026-12-03' }, '2026-12-03'))
      .toBe('El de hoy, jueves 3 de diciembre.')
    expect(subtituloDelResumenDeCartera({ fecha: '2026-12-03' }, '2026-12-04'))
      .toMatch(/^El último que te llegó, del jueves 3 de diciembre\./)
  })
})
