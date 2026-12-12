// El botón ⓘ de cada usuario en /admin, dibujado con lo que arma el servidor
// (`describir` en backend/canal_de_origen.py). Las claves las fija
// `test_cada_usuario_dice_de_que_anuncio_llego` en
// backend/tests/test_origen_registros.py: si el servidor cambia una, se pone
// rojo allá.
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import OrigenDelUsuario, { antesDeRegistrarse, primeraVisita } from './OrigenDelUsuario'

const texto = (o, creado) => renderToStaticMarkup(<OrigenDelUsuario origen={o} creado={creado} />)
  .replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

const base = { codigo: null, anuncio: null, visto: null, fuente: null, antes_de_anotar: false }

describe('OrigenDelUsuario', () => {
  it('quien vino de un anuncio de Meta: el anuncio, lo anotado y la primera visita en hora de Argentina', () => {
    const t = texto({ ...base, codigo: 'meta-anuncios/paid/conversion_2026-12', anuncio: 'c2_tradingview',
      visto: '2026-12-11 14:30:00', canal: 'meta_anuncios', canal_nombre: 'Meta (anuncios)',
      explica: 'Anuncios cuyo link lleva el código meta-anuncios' }, '2026-12-11 14:42:00')
    expect(t).toContain('De dónde llegó: Meta (anuncios)')
    expect(t).toContain('Anuncio c2_tradingview')
    expect(t).toContain('meta-anuncios/paid/conversion_2026-12')
    expect(t).toContain('11/12/26')
    expect(t).toContain('11:30')   // 14:30 UTC = 11:30 en Argentina
    expect(t).toContain('(hora argentina), 12 minutos antes de registrarse')
  })

  it('un sitio que se reconoce solo dice cuál', () => {
    const t = texto({ ...base, codigo: 'sitio/google.com', canal: 'google', canal_nombre: 'Google',
      fuente: 'Google', explica: 'El buscador y los anuncios de Google' })
    expect(t).toContain('De dónde llegó: Google')
    expect(t).not.toContain('Google · Google')
    expect(t).not.toContain('Anuncio ')
  })

  it('sin dato: las causas, incluida la de otro aparato', () => {
    const t = texto({ ...base, canal: 'sin_dato', canal_nombre: 'Sin dato',
      explica: 'Escribió la dirección, usó un link guardado o la app no dijo de dónde venía' })
    expect(t).toContain('sin dato')
    expect(t).toContain('Escribió la dirección')
    expect(t).toContain('se registró en otro')
  })

  it('una cuenta de antes de que se anotara no dice «sin dato»', () => {
    const t = texto({ ...base, canal: 'sin_dato', canal_nombre: 'Sin dato', explica: 'x', antes_de_anotar: true })
    expect(t).toContain('antes del 19/10/2026')
    expect(t).not.toContain('sin dato')
  })

  it('no se cae si el servidor no lo manda', () => {
    expect(texto(undefined)).toContain('no mandó el origen')
  })

  it('antesDeRegistrarse: minutos, horas o días, y nada si falta un dato o da al revés', () => {
    expect(antesDeRegistrarse('2026-12-11 14:30:00', '2026-12-11 14:31:00')).toBe('1 minuto antes de registrarse')
    expect(antesDeRegistrarse('2026-12-11 10:00:00', '2026-12-11 15:00:00')).toBe('5 horas antes de registrarse')
    expect(antesDeRegistrarse('2026-12-01 10:00:00', '2026-12-11 10:00:00')).toBe('10 días antes de registrarse')
    expect(antesDeRegistrarse('2026-12-11 10:00:00', '2026-12-11 10:00:10')).toBe('el mismo minuto en que se registró')
    expect(antesDeRegistrarse('2026-12-11 15:00:00', '2026-12-11 10:00:00')).toBeNull()
    expect(antesDeRegistrarse(null, '2026-12-11 10:00:00')).toBeNull()
  })

  it('primeraVisita lee la hora con y sin zona, y no inventa una fecha', () => {
    expect(primeraVisita('2026-12-11T14:30:00Z')).toBe(primeraVisita('2026-12-11 14:30:00'))
    expect(primeraVisita(null)).toBeNull()
    expect(primeraVisita('cualquier cosa')).toBeNull()
  })
})
