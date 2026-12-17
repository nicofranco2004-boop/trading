import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { linkDeRegistro, REGISTRO, ENTRADA_DEL_DEMO, LINK_DEL_DEMO } from './linkDeRegistro'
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

describe('el link al demo', () => {
  it('abre en la cartera de ejemplo, en una pantalla que existe con sesión', () => {
    // Con sesión (el demo cuenta como sesión) una ruta que no está en AppRoutes
    // cae en «/», que es «El mercado hoy»: lo que se quería evitar.
    const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8')
    expect(app).toContain(`<Route path="${ENTRADA_DEL_DEMO}"`)
    expect(ENTRADA_DEL_DEMO).not.toBe('/')
    expect(LINK_DEL_DEMO).toBe(`${ENTRADA_DEL_DEMO}?demo=1`)
  })
})
