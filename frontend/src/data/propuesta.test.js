// El título del registro contesta lo que dijo el anuncio (ver REGISTRO_SP500).
import { describe, it, expect } from 'vitest'
import { textoDelRegistro, REGISTRO_SP500, REGISTRO_TITULO, REGISTRO_BAJADA } from './propuesta'
import { anuncioDeLaDireccion } from '../utils/origen'

const DE_SIEMPRE = { titulo: REGISTRO_TITULO, bajada: REGISTRO_BAJADA }
const link = contenido =>
  `?utm_source=meta-anuncios&utm_medium=paid&utm_campaign=Conversion_2026-12&utm_content=${contenido}`

describe('textoDelRegistro', () => {
  it('quien viene del anuncio del S&P 500 ve la misma pregunta que el anuncio', () => {
    // Pasa por la misma limpieza que en producción (utils/origen.js).
    expect(textoDelRegistro(anuncioDeLaDireccion(link('C4_Imagenes_sueltas')))).toBe(REGISTRO_SP500)
    expect(textoDelRegistro('a3_sp500')).toBe(REGISTRO_SP500)
    expect(REGISTRO_SP500.titulo).toBe('¿Le ganás al S&P 500?')
  })

  it('cualquier otro anuncio, o ninguno, ve el título de siempre', () => {
    expect(textoDelRegistro(anuncioDeLaDireccion(link('C2_TradingView')))).toEqual(DE_SIEMPRE)
    expect(textoDelRegistro('c40_otro')).toEqual(DE_SIEMPRE)
    expect(textoDelRegistro(null)).toEqual(DE_SIEMPRE)
    expect(textoDelRegistro(undefined)).toEqual(DE_SIEMPRE)
  })
})
