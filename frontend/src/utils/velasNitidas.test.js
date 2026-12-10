import { describe, expect, it } from 'vitest'
import { ANCHO_DE_VELA, barraEnPixeles, caminoDeCajas, escalaDelAparato, velaEnPixeles } from './velasNitidas'

// En píxeles del aparato: lo que hay que mirar para saber si la vela cae justo.
const enAparato = (caja, dpr) => Object.fromEntries(Object.entries(caja).map(([k, v]) => [k, v * dpr]))
const entero = (n) => Math.abs(n - Math.round(n)) < 1e-9

describe('las velas nítidas (en píxeles enteros, como TradingView)', () => {
  it('en una Mac (2 píxeles por punto): todo cae en píxeles enteros y la mecha queda en el medio', () => {
    // Una vela que cae a mitad de camino entre dos píxeles: el caso que se veía borroso.
    const v = velaEnPixeles({ x: 123.37, h: 40.21, l: 97.8, o: 50.55, c: 80.13 }, 3.25, { dpr: 2 })
    const m = enAparato(v.mecha, 2), c = enAparato(v.cuerpo, 2)
    for (const n of [...Object.values(m), ...Object.values(c)]) expect(entero(n)).toBe(true)
    expect(m.ancho).toBe(2)   // un punto de la página: dos píxeles de la Mac
    expect(c.ancho).toBe(4)   // 6,5 de lugar × 0,8 = 5, achicado a 4 para centrar la mecha
    expect(m.x - c.x).toBe((c.ancho - m.ancho) / 2)
  })

  it('todas las velas del mismo ancho, estén donde estén', () => {
    const anchos = new Set()
    for (let k = 0; k < 200; k++) {
      anchos.add(velaEnPixeles({ x: k * 3.27 + 0.4, h: 10, l: 90, o: 30, c: 70 }, 3.27, { dpr: 2 }).cuerpo.ancho)
    }
    expect([...anchos]).toEqual([2])
  })

  it('siempre queda aire entre una vela y la siguiente', () => {
    for (const espacio of [2, 2.6, 3, 3.25, 4, 5.5, 8, 13]) {
      for (const dpr of [1, 1.25, 1.5, 2, 3]) {
        const a = velaEnPixeles({ x: 100, h: 0, l: 10, o: 2, c: 8 }, espacio, { dpr }).cuerpo
        const b = velaEnPixeles({ x: 100 + espacio, h: 0, l: 10, o: 2, c: 8 }, espacio, { dpr }).cuerpo
        if (espacio * dpr >= 2) expect(b.x).toBeGreaterThan(a.x + a.ancho - 1e-9)
      }
    }
  })

  it('en un monitor común con poco lugar, el cuerpo sigue viéndose (2 píxeles, no una raya)', () => {
    const v = velaEnPixeles({ x: 50, h: 0, l: 40, o: 10, c: 30 }, 3.25, { dpr: 1 })
    expect(v.mecha.ancho).toBe(1)
    expect(v.cuerpo.ancho).toBe(2)
  })

  it('con lugar de sobra, el cuerpo ocupa el 80 % y la mecha sigue de un píxel', () => {
    const v = velaEnPixeles({ x: 50, h: 0, l: 40, o: 10, c: 30 }, 20, { dpr: 1 })
    expect(v.cuerpo.ancho).toBe(15)   // 20 × 0,8 = 16, achicado a 15 (impar, como la mecha)
    expect(v.mecha.ancho).toBe(1)
    expect(ANCHO_DE_VELA).toBe(0.8)
  })

  it('un doji (abre y cierra igual) es una raya del grueso de la mecha, no desaparece', () => {
    const v = velaEnPixeles({ x: 50, h: 10, l: 30, o: 20, c: 20 }, 6, { dpr: 2 })
    expect(v.cuerpo.alto).toBe(1)   // dos píxeles de la Mac
    expect(v.mecha.alto).toBe(20)
  })

  it('el cuerpo y la mecha van de arriba hacia abajo aunque la vela baje (cierre arriba de la apertura en pantalla)', () => {
    const sube = velaEnPixeles({ x: 50, h: 10, l: 90, o: 70, c: 30 }, 6, { dpr: 1 })
    const baja = velaEnPixeles({ x: 50, h: 10, l: 90, o: 30, c: 70 }, 6, { dpr: 1 })
    expect(sube.cuerpo).toEqual(baja.cuerpo)
    expect(sube.cuerpo.y).toBe(30)
    expect(sube.cuerpo.alto).toBe(40)
  })

  it('la imagen pide la mecha más gruesa (se mira achicada) y el cuerpo la acompaña', () => {
    const v = velaEnPixeles({ x: 500.3, h: 10, l: 90, o: 30, c: 70 }, 7.4, { dpr: 1, mecha: 2 })
    expect(v.mecha.ancho).toBe(2)
    expect((v.cuerpo.ancho - v.mecha.ancho) % 2).toBe(0)
    expect(v.mecha.x - v.cuerpo.x).toBe((v.cuerpo.ancho - v.mecha.ancho) / 2)
  })

  it('sin dpr (un navegador viejo, las pruebas) cuenta 1', () => {
    expect(velaEnPixeles({ x: 50, h: 0, l: 40, o: 10, c: 30 }, 10, { dpr: undefined }))
      .toEqual(velaEnPixeles({ x: 50, h: 0, l: 40, o: 10, c: 30 }, 10, { dpr: 1 }))
    expect(velaEnPixeles({ x: 50, h: 0, l: 40, o: 10, c: 30 }, 10, { dpr: 0 }).mecha.ancho).toBe(1)
  })

  it('la barra del volumen: del ancho del cuerpo de su vela, en píxeles enteros', () => {
    const b = barraEnPixeles({ x: 123.37, arriba: 210.4, abajo: 260 }, 3.25, { dpr: 2 })
    const v = velaEnPixeles({ x: 123.37, h: 0, l: 1, o: 0, c: 1 }, 3.25, { dpr: 2 })
    expect(b.x).toBe(v.cuerpo.x)
    expect(b.ancho).toBe(v.cuerpo.ancho)
    expect(b.y * 2).toBe(Math.round(210.4 * 2))
    expect((b.y + b.alto) * 2).toBe(520)
  })
})

describe('muchas cajas en una sola figura (el zoom se sentía trabado: una pieza por vela)', () => {
  it('cada caja es un rectángulo cerrado, en el orden en que llegó, en píxeles enteros del aparato', () => {
    const v = velaEnPixeles({ x: 123.37, h: 40.21, l: 97.8, o: 50.55, c: 80.13 }, 3.25, { dpr: 2 })
    const d = caminoDeCajas([v.mecha, v.cuerpo], { escala: 2 })
    const m = enAparato(v.mecha, 2), c = enAparato(v.cuerpo, 2)
    expect(d).toBe(`M${m.x} ${m.y}h${m.ancho}v${m.alto}h${-m.ancho}z` + `M${c.x} ${c.y}h${c.ancho}v${c.alto}h${-c.ancho}z`)
    expect(d).not.toMatch(/\.\d/)   // enteros: ni un decimal
  })

  it('con decimales, para lo que no va en píxeles justos (las barras del Squeeze)', () => {
    expect(caminoDeCajas([{ x: 1.23456, y: 2, ancho: 0.7, alto: 10.006 }], { decimales: 2 })).toBe('M1.23 2h0.7v10.01h-0.7z')
    expect(caminoDeCajas([])).toBe('')
  })

  it('la escala lleva los píxeles del aparato a la hoja: ida y vuelta, el mismo píxel', () => {
    // Hoja de 1000 × 260 que en la página mide 731 × 417, en una Mac.
    const [, sx, sy] = /^scale\((\S+) (\S+)\)$/.exec(escalaDelAparato(1000, 260, 731, 417, 2)).map(Number)
    // Un píxel del aparato → la hoja → la página (la hoja se estira a 731 × 417) → el aparato.
    expect(37 * sx * (731 / 1000) * 2).toBeCloseTo(37, 9)
    expect(37 * sy * (417 / 260) * 2).toBeCloseTo(37, 9)
    // Con un dpr raro, como si fuera 1.
    expect(escalaDelAparato(1000, 260, 500, 260, NaN)).toBe('scale(2 1)')
  })
})
