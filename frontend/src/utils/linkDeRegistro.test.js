import { describe, it, expect } from 'vitest'
import { linkDeRegistro, REGISTRO } from './linkDeRegistro'
import { anuncioDeLaDireccion, codigoDeLaDireccion } from './origen'

describe('linkDeRegistro', () => {
  it('sin utm es el registro de siempre', () => {
    expect(linkDeRegistro('')).toBe(REGISTRO)
    expect(linkDeRegistro('?demo=1')).toBe(REGISTRO)
  })

  it('lleva los utm de un anuncio de Meta y el registro reconoce el mismo anuncio', () => {
    const visita = '?utm_source=meta-anuncios&utm_medium=paid&utm_campaign=Conversion_2026-12&utm_content=C5_Video_promo_portada&fbclid=abc'
    const link = linkDeRegistro(visita)
    expect(link.startsWith('/login?mode=register&')).toBe(true)
    const search = link.slice(link.indexOf('?'))
    expect(anuncioDeLaDireccion(search)).toBe(anuncioDeLaDireccion(visita))
    expect(codigoDeLaDireccion(search)).toBe(codigoDeLaDireccion(visita))
  })

  it('no pasa la marca del clic ni otros parámetros', () => {
    const link = linkDeRegistro('?utm_source=x&fbclid=abc&d=x-1&demo=1')
    expect(link).toBe('/login?mode=register&utm_source=x')
  })
})
