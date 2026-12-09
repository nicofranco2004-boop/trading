// Las herramientas de la barra como la de TradingView (Nico, 08/12;
// utils/figuras.js): qué dibujo vale (la MISMA regla que el servidor,
// backend/tests/test_dibujos_figuras.py: uno que no vale no se guarda y se
// pierde la lista entera con un 422), la regresión, lo que mide un rango y lo
// que se dice en cada toque. Usarlas en la pantalla: components/asset/HerramientasBarra.test.js.
import { describe, it, expect } from 'vitest'
import { CON_TEXTO, FIGURAS, SIMBOLOS, TIPOS_QUE_CONOCE, cuentasDeRangoDePrecios, pasoDe, proporcion, regresion, simboloDe, toquesDe } from './figuras'
import { dibujoValido } from './dibujos'

const P = (d, precio = 100) => ({ d, mas: 0, precio })
const a = P('2026-10-19', 100), b = P('2026-10-23', 120)

describe('qué dibujo vale (la misma regla que el servidor)', () => {
  it('las de dos toques necesitan los dos puntos; las de uno, uno', () => {
    for (const [tipo, f] of Object.entries(FIGURAS).filter(([, f]) => f.toques === 2 && !f.escribe && !f.ancho)) {
      expect(dibujoValido({ id: 'x', tipo, a, b }), tipo).toBe(true)
      expect(dibujoValido({ id: 'x', tipo, a }), tipo).toBe(false)
      expect(f.lista, tipo).toBeFalsy()
    }
    for (const tipo of ['vertical', 'etiqueta', 'bandera']) {
      expect(dibujoValido({ id: 'x', tipo, a }), tipo).toBe(true)
      expect(dibujoValido({ id: 'x', tipo }), tipo).toBe(false)
    }
  })

  it('los patrones necesitan justo sus puntos; el resaltador, un trazo', () => {
    const lista = (n) => Array.from({ length: n }, (_, i) => P(`2026-10-${String(10 + i).padStart(2, '0')}`, 100 + i))
    for (const [tipo, n] of [['hch', 7], ['triangulo', 4], ['abcd', 4], ['xabcd', 5]]) {
      expect(dibujoValido({ id: 'x', tipo, puntos: lista(n) }), tipo).toBe(true)
      expect(dibujoValido({ id: 'x', tipo, puntos: lista(n - 1) }), tipo).toBe(false)
      expect(dibujoValido({ id: 'x', tipo, puntos: lista(n + 1) }), tipo).toBe(false)
    }
    expect(dibujoValido({ id: 'x', tipo: 'resaltador', puntos: lista(2) })).toBe(true)
    expect(dibujoValido({ id: 'x', tipo: 'resaltador', puntos: lista(1) })).toBe(false)
  })

  it('el texto y el globo, con texto (hasta 280 letras); el ícono, con un símbolo que existe', () => {
    expect(dibujoValido({ id: 'x', tipo: 'texto', a, texto: 'soporte' })).toBe(true)
    expect(dibujoValido({ id: 'x', tipo: 'texto', a, texto: '   ' })).toBe(false)
    expect(dibujoValido({ id: 'x', tipo: 'texto', a, texto: 'x'.repeat(281) })).toBe(false)
    expect(dibujoValido({ id: 'x', tipo: 'globo', a, b, texto: 'acá' })).toBe(true)
    expect(dibujoValido({ id: 'x', tipo: 'globo', a, texto: 'acá' })).toBe(false)
    expect(dibujoValido({ id: 'x', tipo: 'icono', a, simbolo: 'cohete' })).toBe(true)
    expect(dibujoValido({ id: 'x', tipo: 'icono', a, simbolo: 'espiral' })).toBe(false)
    expect(dibujoValido({ id: 'x', tipo: 'icono', a })).toBe(false)
  })

  it('el canal de Fibonacci necesita su ancho, como el canal', () => {
    expect(dibujoValido({ id: 'x', tipo: 'canal_fib', a, b, ancho: 5 })).toBe(true)
    expect(dibujoValido({ id: 'x', tipo: 'canal_fib', a, b })).toBe(false)
  })

  it('un tipo que no existe no vale', () => {
    expect(dibujoValido({ id: 'x', tipo: 'espiral', a, b })).toBe(false)
  })

  it('la pantalla le dice al servidor todos los tipos que conoce: los de antes y los nuevos', () => {
    for (const t of ['tendencia', 'horizontal', 'fibonacci', 'extension', 'elliott', 'canal', 'pincel', 'nota', 'posicion', ...Object.keys(FIGURAS)]) {
      expect(TIPOS_QUE_CONOCE, t).toContain(t)
    }
  })

  it('lo que se escribe (privado: ni al asesor ni a la imagen) es la nota, el texto y el globo', () => {
    expect(CON_TEXTO).toEqual(['nota', 'texto', 'globo'])
    expect(Object.keys(FIGURAS).filter(t => FIGURAS[t].escribe)).toEqual(['texto', 'globo'])
  })

  it('cada símbolo tiene su nombre y su dibujo, sin repetidos (el servidor acepta los mismos 20)', () => {
    expect(SIMBOLOS).toHaveLength(20)
    expect(new Set(SIMBOLOS.map(s => s.id)).size).toBe(20)
    expect(simboloDe('fuego').glifo).toBe('🔥')
    expect(simboloDe('nada')).toBeFalsy()
  })
})

describe('las cuentas', () => {
  it('la regresión de una recta perfecta da esa recta, sin desvío', () => {
    const r = regresion([0, 1, 2, 3, 4].map(k => ({ k, c: 10 + 2 * k })))
    expect(r.pendiente).toBeCloseTo(2, 10)
    expect(r.en(10)).toBeCloseTo(30, 10)
    expect(r.desvio).toBeCloseTo(0, 10)
  })

  it('la regresión: cuadrados mínimos y el desvío de lo que se aparta', () => {
    // 1, 3, 2, 4: pendiente 0,8; recta 1,3 + 0,8k; restos −0,3, 0,9, −0,9, 0,3.
    const r = regresion([1, 3, 2, 4].map((c, k) => ({ k, c })))
    expect(r.pendiente).toBeCloseTo(0.8, 10)
    expect(r.en(0)).toBeCloseTo(1.3, 10)
    expect(r.desvio).toBeCloseTo(Math.sqrt((0.09 + 0.81 + 0.81 + 0.09) / 4), 10)
  })

  it('sin dos cierres no hay regresión; los días sin precio no cuentan', () => {
    expect(regresion([{ k: 0, c: 10 }])).toBeNull()
    expect(regresion([{ k: 0, c: 10 }, { k: 1, c: undefined }, { k: 2, c: 0 }])).toBeNull()
    expect(regresion([{ k: 0, c: 10 }, { k: 1, c: undefined }, { k: 2, c: 14 }]).pendiente).toBeCloseTo(2, 10)
  })

  it('el rango de precios: la diferencia y cuánto es de la primera', () => {
    expect(cuentasDeRangoDePrecios(P('x', 100), P('y', 125))).toEqual({ diferencia: 25, pct: 25 })
    expect(cuentasDeRangoDePrecios(P('x', 200), P('y', 150))).toEqual({ diferencia: -50, pct: -25 })
  })

  it('las proporciones, como TradingView: hasta tres decimales', () => {
    expect(proporcion(0.6180339)).toBe('0,618')
    expect(proporcion(1.5)).toBe('1,5')
    expect(proporcion(Infinity)).toBe('')
  })

  it('cada toque dice qué sigue; el último se repite si te pasás', () => {
    expect(toquesDe('hch')).toBe(7)
    expect(toquesDe('rectangulo')).toBe(2)
    expect(toquesDe('etiqueta')).toBe(1)
    for (const [tipo, f] of Object.entries(FIGURAS)) {
      if (f.trazo) continue
      expect(f.pasos?.length, tipo).toBe(toquesDe(tipo))
      expect(pasoDe(tipo, 99), tipo).toBe(f.pasos.at(-1))
    }
  })
})
