// Mientras se arrastra una manija, nada de la página se puede seleccionar
// (Nico, 10/12, en Safari: arrastrar la columna de precios pintaba de azul la
// pantalla entera). Con una página de mentira que SÍ selecciona: el navegador
// de las pruebas no tiene selección de texto.
import { describe, it, expect, vi } from 'vitest'
import { cortarSeleccion, esEditable } from './sinSeleccion'

function pagina() {
  const documento = new EventTarget()
  documento.documentElement = { style: {} }
  const seleccion = { removeAllRanges: vi.fn() }
  documento.getSelection = () => seleccion
  const ventana = new EventTarget()
  // ¿El navegador empezaría a seleccionar? (`selectstart` sin cancelar).
  const seleccionaria = () => documento.dispatchEvent(new Event('selectstart', { cancelable: true }))
  return { documento, ventana, seleccion, seleccionaria, estilo: documento.documentElement.style }
}

describe('cortarSeleccion', () => {
  it('mientras arrastrás no se selecciona nada (también en Safari) y la selección que había se borra', () => {
    const p = pagina()
    expect(p.seleccionaria()).toBe(true)
    cortarSeleccion(p)
    expect(p.seleccion.removeAllRanges).toHaveBeenCalled()
    expect(p.estilo.userSelect).toBe('none')
    expect(p.estilo.webkitUserSelect).toBe('none')
    expect(p.seleccionaria()).toBe(false)
    p.ventana.dispatchEvent(new Event('pointerup'))
  })

  it('si se perdiera un «soltó», el próximo arrastre igual corta la selección (no queda trabado)', () => {
    const p = pagina()
    cortarSeleccion(p)                        // nadie lo suelta
    p.estilo.userSelect = ''                  // algo la devolvió por otro lado
    const soltar = cortarSeleccion(p)
    expect(p.estilo.userSelect).toBe('none')
    expect(p.seleccionaria()).toBe(false)
    soltar()
  })

  it('al soltar (en cualquier lado de la pantalla) vuelve como estaba', () => {
    for (const soltarCon of ['pointerup', 'pointercancel', 'mouseup', 'blur']) {
      const p = pagina()
      p.estilo.userSelect = 'text'
      cortarSeleccion(p)
      p.ventana.dispatchEvent(new Event(soltarCon))
      expect(p.estilo.userSelect, soltarCon).toBe('text')
      expect(p.estilo.webkitUserSelect, soltarCon).toBe('')
      expect(p.seleccionaria(), soltarCon).toBe(true)
    }
  })

  it('dos arrastres a la vez: vuelve a seleccionar cuando termina el último, no el primero', () => {
    const p = pagina()
    const soltarUno = cortarSeleccion(p)
    const soltarOtro = cortarSeleccion(p)
    soltarUno()
    expect(p.estilo.userSelect).toBe('none')
    expect(p.seleccionaria()).toBe(false)
    soltarOtro()
    expect(p.estilo.userSelect).toBe('')
    expect(p.seleccionaria()).toBe(true)
  })

  it('soltar dos veces (la manija y la ventana avisan las dos) no descuenta de más', () => {
    const p = pagina()
    const soltar = cortarSeleccion(p)
    soltar(); soltar()
    p.ventana.dispatchEvent(new Event('pointerup'))
    const otro = cortarSeleccion(p)
    expect(p.estilo.userSelect).toBe('none')
    otro()
    expect(p.estilo.userSelect).toBe('')
  })

  it('en los campos de texto arrastrar ES seleccionar: no se corta', () => {
    const en = (selector) => ({ closest: (s) => (s.split(', ').some(x => x === selector) ? {} : null) })
    expect(esEditable(en('input'))).toBe(true)
    expect(esEditable(en('textarea'))).toBe(true)
    expect(esEditable(en('[contenteditable="true"]'))).toBe(true)
    expect(esEditable(en('div'))).toBe(false)
    expect(esEditable(null)).toBe(false)
  })
})
