// Las herramientas de la barra como la de TradingView (Nico, 08/12;
// utils/figuras.js): qué dibujo vale (la MISMA regla que el servidor,
// backend/tests/test_dibujos_figuras.py: uno que no vale no se guarda y se
// pierde la lista entera con un 422), la regresión, lo que mide un rango y lo
// que se dice en cada toque. Usarlas en la pantalla: components/asset/HerramientasBarra.test.js.
import { describe, it, expect } from 'vitest'
import { CON_TEXTO, FIGURAS, SIMBOLOS, TIPOS_QUE_CONOCE, analizarTriangulo, cuentasDeRangoDePrecios, formaDelTriangulo, pasoDe, proporcion, regresion, simboloDe, textosDelTriangulo, toquesDe } from './figuras'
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

// El triángulo de ruptura (Nico, 08/12: «una tendencia bajista y una alcista
// se forma un triángulo… puede romper para abajo o para arriba»). Dos toques
// por línea; las velas, armadas a mano para saber de antemano qué tiene que dar.
describe('el triángulo de ruptura', () => {
  const q = (k, precio) => ({ k, precio })
  // Techo de 120 a 110 y piso de 100 a 105, del lugar 0 al 10: se juntan en el
  // 13,33 (la altura, 20, se cierra 1,5 por lugar).
  const SIMETRICO = [q(0, 120), q(10, 110), q(0, 100), q(10, 105)]
  const T = (k) => 120 - k, P = (k) => 100 + 0.5 * k
  // Una vela en el medio, lejos de las dos líneas; `cambio` la corre.
  const adentro = (k) => { const m = (T(k) + P(k)) / 2, r = (T(k) - P(k)) * 0.1; return { h: m + r, l: m - r, c: m } }
  const velas = (cambios = {}) => (k) => (k in cambios ? { ...adentro(k), ...cambios[k] } : adentro(k))

  it('dice qué tipo es por cómo se mueve cada línea', () => {
    const tipo = (ps) => formaDelTriangulo(ps, 'lineal')?.tipo
    expect(tipo(SIMETRICO)).toBe('simetrico')
    expect(tipo([q(0, 120), q(10, 120), q(0, 100), q(10, 110)])).toBe('ascendente')   // techo plano, piso que sube
    expect(tipo([q(0, 120), q(10, 110), q(0, 100), q(10, 100)])).toBe('descendente')  // piso plano, techo que baja
    expect(tipo([q(0, 110), q(10, 130), q(0, 100), q(10, 125)])).toBe('cuna_sube')
    expect(tipo([q(0, 130), q(10, 105), q(0, 120), q(10, 100)])).toBe('cuna_baja')
    expect(tipo([q(0, 110), q(10, 120), q(0, 100), q(10, 95)])).toBe('se_abre')
    expect(tipo([q(0, 110), q(10, 120), q(0, 100), q(10, 110)])).toBe('paralelas')
    expect(formaDelTriangulo([q(0, 110), q(10, 120), q(0, 100), q(10, 110)], 'lineal').vertice).toBeNull()
  })

  it('cualquier línea puede ir primero: el techo es la que pasa más arriba', () => {
    const a = formaDelTriangulo(SIMETRICO, 'lineal')
    const b = formaDelTriangulo([SIMETRICO[2], SIMETRICO[3], SIMETRICO[0], SIMETRICO[1]], 'lineal')
    expect(b.techo).toEqual(a.techo)
    expect(b.vertice.k).toBeCloseTo(40 / 3, 9)
    expect(b.vertice.precio).toBeCloseTo(120 - 40 / 3, 9)
  })

  it('las líneas son rectas en la escala en que se dibujó: en logarítmica se juntan en otro lugar', () => {
    // Techo que se divide por 2 y piso que se duplica en 10 lugares: en log, la
    // altura (8 veces) se cierra igual de los dos lados y se juntan en el 15; en
    // lineal (140 de alto, 10 por lugar), en el 14.
    const ps = [q(0, 160), q(10, 80), q(0, 20), q(10, 40)]
    expect(formaDelTriangulo(ps, 'log').vertice.k).toBeCloseTo(15, 9)
    expect(formaDelTriangulo(ps, 'log').tipo).toBe('simetrico')
    expect(formaDelTriangulo(ps, 'lineal').vertice.k).toBeCloseTo(14, 9)
  })

  it('cuenta los toques de cada línea (velas seguidas, uno) y marca la primera vela que cierra afuera', () => {
    const t = analizarTriangulo(SIMETRICO, velas({
      0: { h: 120 }, 5: { h: 115 }, 6: { h: 113.9 },     // el techo: dos veces (la 5 y la 6 son una)
      2: { l: 101 }, 8: { l: 104 },                      // el piso: dos veces
      4: { c: 117 },                                     // cierra afuera ANTES de tu último toque: no es la ruptura
      11: { c: 112, h: 112.5 },                          // cierra arriba del techo (109): rompió
    }), 15, 'lineal')
    expect(t.toques).toEqual({ techo: [0, 5], piso: [2, 8] })
    expect(t.ruptura).toEqual({ k: 11, precio: 112, lado: 'arriba', enCurso: false })
    expect(textosDelTriangulo(t, 'ruedas', k => `día ${k}`)).toEqual({
      titulo: 'Triángulo simétrico · 2 toques arriba, 2 toques abajo', estado: 'Rompió para arriba el día 11' })
  })

  it('para abajo: cierra debajo del piso', () => {
    const t = analizarTriangulo(SIMETRICO, velas({ 12: { c: 104, l: 103 } }), 15, 'lineal')
    expect(t.ruptura).toMatchObject({ k: 12, lado: 'abajo' })
  })

  it('la vela de hoy que todavía no cerró: «está rompiendo», no «rompió»', () => {
    const t = analizarTriangulo(SIMETRICO, velas({ 11: { c: 112, enCurso: true } }), 11, 'lineal')
    expect(textosDelTriangulo(t, 'ruedas', String).estado).toBe('Está rompiendo para arriba: falta que cierre la vela')
  })

  it('sin romper: cuánto falta para la punta; pasada la punta, que llegó sin romper', () => {
    const adentroHoy = analizarTriangulo(SIMETRICO, velas({ 3: { h: 117 } }), 11, 'lineal')
    expect(adentroHoy.ruptura).toBeNull()
    expect(textosDelTriangulo(adentroHoy, 'ruedas', String)).toEqual({
      titulo: 'Triángulo simétrico · 1 toque arriba, 0 toques abajo', estado: 'Todavía adentro · se cierra en 3 ruedas' })
    expect(textosDelTriangulo(analizarTriangulo(SIMETRICO, velas(), 13, 'lineal'), 'semanas', String).estado)
      .toBe('Todavía adentro · se cierra en 1 semana')
    expect(textosDelTriangulo(analizarTriangulo(SIMETRICO, velas(), 20, 'lineal'), 'ruedas', String).estado)
      .toBe('Llegó a la punta sin romper')
  })

  it('con líneas que no se juntan no se inventa una punta', () => {
    // Las velas en el medio de las dos (de 100 + k a 110 + k), sin tocarlas.
    const t = analizarTriangulo([q(0, 110), q(10, 120), q(0, 100), q(10, 110)], k => ({ h: 106 + k, l: 104 + k, c: 105 + k }), 20, 'lineal')
    expect(t.vertice).toBeNull()
    expect(textosDelTriangulo(t, 'ruedas', String)).toMatchObject({ estado: 'Todavía adentro' })
    expect(t.nombre).toBe('Líneas casi paralelas')
  })

  it('sin dos líneas no hay triángulo (dos toques en el mismo lugar, o menos de cuatro)', () => {
    expect(formaDelTriangulo([q(0, 120), q(0, 110), q(0, 100), q(10, 105)], 'lineal')).toBeNull()
    expect(formaDelTriangulo(SIMETRICO.slice(0, 3), 'lineal')).toBeNull()
  })

  it('se dibuja una línea y después la otra, y guarda su escala como la tendencia', () => {
    expect(FIGURAS.triangulo.escala).toBe(true)
    expect(pasoDe('triangulo', 0)).toMatch(/una de las líneas/)
    expect(pasoDe('triangulo', 2)).toMatch(/la otra línea/)
  })
})
