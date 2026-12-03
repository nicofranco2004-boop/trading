// El resumen de tu cartera al cierre: lo puro de su interruptor (el entorno de
// pruebas no dibuja pantallas). Auditoría del 2026-12-03.
import { describe, it, expect } from 'vitest'
import { CANALES_RESUMEN_CARTERA, porDonde } from './useResumenCartera'
import { CANALES } from '../utils/tusSenales'
import { escrituraTocaLaCartera } from '../utils/api'

describe('resumen de tu cartera', () => {
  it('las opciones son las del resumen de los sábados: una sola lista, con «No recibirlo»', () => {
    expect(CANALES_RESUMEN_CARTERA).toBe(CANALES)
    expect(CANALES_RESUMEN_CARTERA.map(c => c.id)).toEqual(['mail', 'push', 'ambos', 'no'])
  })

  it('dice por dónde llega, y nada si está apagado', () => {
    expect(porDonde('mail')).toBe('por mail')
    expect(porDonde('push')).toBe('por notificación')
    expect(porDonde('ambos')).toBe('por mail y notificación')
    expect(porDonde('no')).toBe('')
  })

  it('elegir el canal no cuenta como un cambio en la cartera (no relee ni anima los números)', () => {
    expect(escrituraTocaLaCartera('/resumen-cartera/canal')).toBe(false)
  })
})
