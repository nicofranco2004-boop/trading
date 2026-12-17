// El registro contesta lo que dijo el anuncio (ver REGISTRO_SP500 y
// REGISTRO_TRADINGVIEW): el título, la bajada y la pantalla de la app.
import { describe, it, expect } from 'vitest'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  textoDelRegistro, versionDelAnuncio, REGISTRO_SP500, REGISTRO_TRADINGVIEW, REGISTRO_DOLAR, REGISTRO_DE_SIEMPRE,
  REGISTRO_TITULO, REGISTRO_BAJADA, DESPUES_DE_LA_PRUEBA,
} from './propuesta'
import { fmtArs, PLUS_PRICE_ARS_MONTHLY } from './pricing'
import { anuncioDeLaDireccion } from '../utils/origen'

const link = contenido =>
  `?utm_source=meta-anuncios&utm_medium=paid&utm_campaign=Conversion_2026-12&utm_content=${contenido}`
const VERSIONES = { REGISTRO_DE_SIEMPRE, REGISTRO_SP500, REGISTRO_TRADINGVIEW, REGISTRO_DOLAR }

describe('textoDelRegistro', () => {
  it('quien viene del anuncio del S&P 500 ve la misma pregunta que el anuncio', () => {
    // Pasa por la misma limpieza que en producción (utils/origen.js).
    expect(textoDelRegistro(anuncioDeLaDireccion(link('C4_Imagenes_sueltas')))).toBe(REGISTRO_SP500)
    expect(textoDelRegistro('a3_sp500')).toBe(REGISTRO_SP500)
    expect(REGISTRO_SP500.titulo).toBe('¿Le ganás al S&P 500?')
  })

  it('quien viene del carrusel de TradingView ve la misma pregunta y el precio de Plus', () => {
    expect(textoDelRegistro(anuncioDeLaDireccion(link('C2_TradingView')))).toBe(REGISTRO_TRADINGVIEW)
    expect(REGISTRO_TRADINGVIEW.titulo).toBe('¿Te parece caro TradingView?')
    // El precio sale de pricing.js: si cambia el plan, cambia la página sola.
    expect(REGISTRO_TRADINGVIEW.bajada).toContain(`$${fmtArs(PLUS_PRICE_ARS_MONTHLY)} por mes`)
  })

  it('quien viene del video v3 (C5) ve la pregunta del dólar', () => {
    expect(textoDelRegistro(anuncioDeLaDireccion(link('C5_Video_promo_registro')))).toBe(REGISTRO_DOLAR)
    expect(textoDelRegistro(anuncioDeLaDireccion(link('C5_Video_promo_portada')))).toBe(REGISTRO_DOLAR)
    expect(REGISTRO_DOLAR.titulo).toBe('¿Tu plata le está ganando al dólar?')
  })

  it('la copia del carrusel de TradingView que va a la portada sigue viendo TradingView', () => {
    expect(textoDelRegistro(anuncioDeLaDireccion(link('C2_TradingView_portada')))).toBe(REGISTRO_TRADINGVIEW)
  })

  it('cualquier otro anuncio, o ninguno, ve la versión de siempre', () => {
    expect(textoDelRegistro('c40_otro')).toBe(REGISTRO_DE_SIEMPRE)
    expect(textoDelRegistro('c3_mas_tranquilo')).toBe(REGISTRO_DE_SIEMPRE)
    expect(textoDelRegistro(null)).toBe(REGISTRO_DE_SIEMPRE)
    expect(textoDelRegistro(undefined)).toBe(REGISTRO_DE_SIEMPRE)
    expect(REGISTRO_DE_SIEMPRE).toMatchObject({ titulo: REGISTRO_TITULO, bajada: REGISTRO_BAJADA })
  })

  it.each(Object.entries(VERSIONES))('%s trae una pantalla de la app que existe y dice que es de ejemplo', (_, v) => {
    const { src, ancho, alto, alt, pie, encuadre } = v.imagen
    const archivo = fileURLToPath(new URL(`../../public${src}`, import.meta.url))
    expect(existsSync(archivo)).toBe(true)
    expect(ancho).toBeGreaterThan(0)
    expect(alto).toBeGreaterThan(0)
    expect(alt.length).toBeGreaterThan(10)
    expect(pie).toMatch(/cuenta de ejemplo$/)
    expect(encuadre).toMatch(/^object-(left|right|center)$/)
  })
})

describe('versionDelAnuncio — lo que lee la portada para su título', () => {
  it('es la misma versión que el registro para cada anuncio con pregunta propia', () => {
    for (const nombre of ['C4_Imagenes_sueltas', 'C2_TradingView', 'C2_TradingView_portada', 'C5_Video_promo_portada', 'C5_Video_promo_registro']) {
      const anuncio = anuncioDeLaDireccion(link(nombre))
      expect(versionDelAnuncio(anuncio), nombre).toBe(textoDelRegistro(anuncio))
      expect(versionDelAnuncio(anuncio), nombre).not.toBe(REGISTRO_DE_SIEMPRE)
    }
  })

  it('sin anuncio, o con uno sin pregunta propia, null: la portada queda como siempre', () => {
    // La portada sin anuncio es también el HTML ya escrito que lee Google.
    expect(versionDelAnuncio(null)).toBe(null)
    expect(versionDelAnuncio(undefined)).toBe(null)
    expect(versionDelAnuncio('c40_otro')).toBe(null)
    expect(versionDelAnuncio('c3_mas_tranquilo')).toBe(null)
  })
})

describe('DESPUES_DE_LA_PRUEBA', () => {
  it('dice el precio de Plus que cobra la página de planes', () => {
    expect(DESPUES_DE_LA_PRUEBA).toBe(`Después de la prueba, Plus cuesta $${fmtArs(PLUS_PRICE_ARS_MONTHLY)} por mes.`)
  })
})
