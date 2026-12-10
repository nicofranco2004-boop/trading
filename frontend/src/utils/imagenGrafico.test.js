// La imagen del gráfico técnico para compartir: qué lleva (specDelGrafico) y
// qué pinta (shareCard.pintarGrafico, con un canvas de mentira que anota cada
// texto y cada raya). El botón montado está en components/asset/CompartirGrafico.test.js.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { archivoDelGrafico, specDelGrafico } from './imagenGrafico'
import { renderShareCard } from './shareCard'
import { rangoConAire } from './escalaPrecio'

const dia = (i) => new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10)
function velas(n, f, extra = () => ({})) {
  return Array.from({ length: n }, (_, i) => {
    const c = f(i)
    return { d: dia(i), o: c * 0.99, h: c * 1.02, l: c * 0.97, c, v: 1000 + i, s50: c * 1.01, s200: c * 1.03,
      bb_arriba: c * 1.08, bb_abajo: c * 0.92, rsi: 50, ...extra(i) }
  })
}
const fmt = (x) => `US$ ${x.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const COLORES = {
  precio: 'rgb(var(--ink-0))', media200: 'rgb(var(--rendi-accent))', media50: 'rgb(var(--cat-orange))',
  bandas: 'rgb(var(--cat-olive))', fibonacci: 'rgb(var(--cat-magenta) / 1)', elliott: 'rgb(var(--cat-indigo) / 1)',
  sube: 'rgb(var(--rendi-pos-fill))', baja: 'rgb(var(--rendi-neg-fill))', positivo: 'rgb(var(--rendi-pos))',
  negativo: 'rgb(var(--rendi-neg))', grilla: 'rgb(var(--chart-grid))', balance: 'rgb(var(--data-violet))', dividendo: 'rgb(var(--cat-teal))',
}
const base = (extra = {}) => ({
  activo: 'aapl', moneda: 'usd', puntos: velas(60, i => 100 + i), huecos: 8, lo: 90, hi: 170,
  ver: { vol: true, s200: true }, tipo: 'linea', precio: fmt, colores: COLORES, now: new Date(2026, 9, 29), ...extra,
})

describe('specDelGrafico: qué lleva la imagen', () => {
  it('el activo, el período que se ve, la temporalidad, la moneda y el último precio', () => {
    const s = specDelGrafico(base())
    expect(s.kind).toBe('grafico')
    expect(s.activo).toBe('AAPL')
    expect(s.subtitulo).toBe('Línea · del 01/01/26 al 01/03/26 · en dólares')
    expect(s.precio.texto).toBe('US$ 159,00')
    expect(s.cambio.texto).toBe('+59,0 % en el período')
    expect(s.date).toBe('Hecho con Rendi el 29 de octubre de 2026')
    expect(specDelGrafico(base({ tipo: 'velas', semanales: true, moneda: 'ars' })).subtitulo)
      .toBe('Velas semanales · del 01/01/26 al 01/03/26 · en pesos')
    expect(specDelGrafico(base({ tipo: 'velas' })).subtitulo).toMatch(/^Velas diarias/)
  })

  it('el pie dice de dónde sale el precio con la MISMA frase que la pantalla (notaDeLaMoneda)', () => {
    // Un CEDEAR estimado en pesos (la acción de Nueva York × el MEP ÷ `escala`): la
    // imagen que se comparte también dice que es un estimado.
    const pie = specDelGrafico(base({ moneda: 'ars', convertida: 'mep', escala: 20 })).pie.join(' ')
    expect(pie).toContain('Precio estimado del CEDEAR')
    // Con el contado con liqui de cada día (el estimado de siempre desde el
    // 06/11/2026): la imagen nombra ese dólar, como la pantalla.
    expect(specDelGrafico(base({ moneda: 'ars', convertida: 'ccl', escala: 20 })).pie.join(' '))
      .toContain('pasada a pesos con el dólar contado con liqui (CCL) de cada día')
    expect(specDelGrafico(base({ moneda: 'ars', convertida: 'mep' })).pie)
      .toContain('El precio en dólares de cada día está pasado a pesos con el MEP de ese día.')
    expect(specDelGrafico(base()).pie.join(' ')).not.toMatch(/MEP|estimado/)
  })

  it('usa la escala de la pantalla (también la estirada a mano) y los lugares vacíos de la derecha', () => {
    const s = specDelGrafico(base({ lo: 50, hi: 250 }))
    const ult = s.grafico.etiquetas.find(e => e.principal)
    // 159 en una escala de 50 a 250: el 54,5 % desde arriba.
    expect(ult.y).toBeCloseTo((1 - (159 - 50) / 200) * 100, 6)
    // 60 velas + 8 huecos: la última va en el lugar 59 de 67, no contra el borde.
    expect(s.grafico.area[0].at(-1)[0]).toBeCloseTo((59 / 67) * 100, 6)
    // Sin escala (no debería pasar) arma una con los cierres.
    const sin = specDelGrafico(base({ lo: undefined, hi: undefined }))
    expect(sin.grafico.etiquetas[0].y).toBeGreaterThan(0)
    expect(sin.grafico.etiquetas[0].y).toBeLessThan(100)
  })

  it('las capas: sólo las prendidas, cada una con su referencia', () => {
    const nombres = (ver) => specDelGrafico(base({ ver })).leyenda.map(l => l.nombre)
    expect(nombres({ vol: true, s200: true })).toEqual(['Volumen', 'Promedio 200 días'])
    expect(nombres({ s50: true, bb: true })).toEqual(['Bandas de Bollinger', 'Promedio 50 días'])
    const s = specDelGrafico(base({ ver: { s200: false, s50: false, vol: false, rsi: false, fuerza: false } }))
    expect(s.grafico.lineas).toEqual([])
    expect(s.grafico.volumen).toEqual([])
    expect(s.rsi).toBe(null)
    // El RSI se ve salvo que se apague (como en la pantalla).
    expect(specDelGrafico(base()).rsi.ultimo.texto).toBe('50')
  })

  it('velas: una por punto, verde si cerró arriba de la apertura', () => {
    const s = specDelGrafico(base({ tipo: 'velas' }))
    expect(s.grafico.velas).toHaveLength(60)
    expect(s.grafico.area).toBe(null)
    expect(s.grafico.velas.every(v => v.sube)).toBe(true)
  })

  it('tus dibujos, cada uno en su color: línea, horizontal, canal, pincel, Fibonacci y Elliott', () => {
    const p = (k, precio) => ({ k, precio })
    const dibujos = [
      { id: 't', tipo: 'tendencia', a: p(5, 105), b: p(40, 140), color: 'ambar' },
      { id: 'h', tipo: 'horizontal', precio: 130, color: 'rosa' },
      { id: 'c', tipo: 'canal', a: p(10, 100), b: p(50, 140), ancho: 12, color: 'verde' },
      { id: 'p', tipo: 'pincel', puntos: [p(1, 100), p(2, 104), p(3, 101)] },
      { id: 'f', tipo: 'fibonacci', a: p(10, 110), b: p(50, 150), color: 'violeta' },
      { id: 'e', tipo: 'elliott', forma: 'impulso', puntos: [p(5, 100), p(10, 120), p(15, 110), p(25, 150)], color: 'rojo' },
    ]
    const s = specDelGrafico(base({ dibujos }))
    const colores = new Set(s.grafico.trazos.map(t => t.color))
    for (const tok of ['data-amber', 'cat-pink', 'rendi-pos', 'data-cyan', 'data-violet', 'rendi-neg']) {
      expect(colores.has(`rgb(var(--${tok}))`)).toBe(true)
    }
    // La horizontal, con su precio en la columna, en su color.
    expect(s.grafico.etiquetas).toContainEqual(expect.objectContaining({ texto: '130,00', color: 'rgb(var(--cat-pink))' }))
    // La franja del canal.
    expect(s.grafico.poligonos.some(x => x.color === 'rgb(var(--rendi-pos))')).toBe(true)
    // Los niveles del Fibonacci con su precio, y los números de las ondas.
    const textos = s.grafico.rotulos.map(r => r.texto)
    expect(textos).toEqual(expect.arrayContaining(['Pico · US$ 150,00', '50 % · US$ 130,00', 'Arranque · US$ 110,00']))
    expect(textos).toEqual(expect.arrayContaining(['1', '2', '3']))
    expect(s.leyenda.map(l => l.nombre)).toContain('Tus dibujos')
  })

  it('con 60 dibujos van los 60; sin dibujos no dice «Tus dibujos»', () => {
    const muchos = Array.from({ length: 60 }, (_, k) => ({ id: `h${k}`, tipo: 'horizontal', precio: 95 + k }))
    const s = specDelGrafico(base({ dibujos: muchos }))
    expect(s.grafico.trazos.length).toBe(60)
    expect(specDelGrafico(base()).leyenda.map(l => l.nombre)).not.toContain('Tus dibujos')
  })

  it('una cripto de centavos: los precios del costado no dicen todos «0,00»', () => {
    const s = specDelGrafico(base({ puntos: velas(60, i => 0.0004 + i * 0.000002), lo: 0.00038, hi: 0.00054,
      precio: (x) => `US$ ${x.toLocaleString('es-AR', { maximumSignificantDigits: 3 })}` }))
    const textos = s.grafico.eje.map(t => t.texto)
    expect(textos.length).toBeGreaterThan(2)
    expect(new Set(textos).size).toBe(textos.length)
    expect(textos.every(t => t !== '0' && t !== '0,00')).toBe(true)
  })

  it('«Todo» en la escala de siempre: ningún precio del costado bajo cero (23/11/2026)', () => {
    // Como Galicia en dólares con «Todo»: de US$ 0,5 a 9,5. El rango es el de
    // la pantalla (`compartible`: rangoConAire con el lugar del volumen), que
    // queda bajo cero; la imagen rotulaba «−2,5». Ver EjeSinNegativos.test.js.
    const [lo, hi] = rangoConAire(0.5, 9.5, 'lineal', 0.08, 0.25)
    expect(lo).toBeLessThan(0)                               // la franja existe
    const s = specDelGrafico(base({ puntos: velas(60, i => 0.5 + (i * 9) / 59), lo, hi }))
    const textos = s.grafico.eje.map(t => t.texto)
    expect(textos.length).toBeGreaterThan(2)
    expect(textos.filter(t => /^[-−]/.test(t))).toEqual([])
  })

  it('el Fibonacci y las ondas automáticas, sólo si están prendidos', () => {
    const fibonacci = { disponible: true, dir: 'suba', desde: { fecha: dia(10), precio: 110 }, hasta: { fecha: dia(50), precio: 150 },
      niveles: [0.236, 0.382, 0.5, 0.618, 0.786].map(n => ({ nivel: n, precio: 150 - 40 * n })), entre: [0.236, 0.382],
      ruptura: { fecha: dia(52), cierre: 151 } }
    const apagado = specDelGrafico(base({ fibonacci }))
    expect(apagado.leyenda.map(l => l.nombre)).not.toContain('Fibonacci automático')
    const s = specDelGrafico(base({ fibonacci, ver: { fib: true } }))
    expect(s.leyenda.map(l => l.nombre)).toContain('Fibonacci automático')
    expect(s.grafico.trazos.filter(t => t.color === COLORES.fibonacci).length).toBe(8)   // 7 niveles + el tramo
  })

  it('balances y dividendos sólo prendidos, y los pegados en una marca', () => {
    const eventos = [{ tipo: 'balance', fecha: dia(10) }, { tipo: 'dividendo', fecha: dia(11) }, { tipo: 'dividendo', fecha: dia(40) }]
    expect(specDelGrafico(base({ eventos })).marcas).toEqual([])
    const m = specDelGrafico(base({ eventos, ver: { eventos: true } })).marcas
    expect(m.map(x => [x.letra, x.cuantos])).toEqual([['B·D', 2], ['D', 1]])
    // Si los dividendos se pisarían (la regla de la pantalla), van sólo los balances.
    const amontonados = vi.fn(() => true)
    const sinD = specDelGrafico(base({ eventos, ver: { eventos: true }, amontonados })).marcas
    expect(sinD.map(x => x.letra)).toEqual(['B'])
    expect(amontonados.mock.calls[0][0].map(e => e.tipo)).toEqual(['balance', 'dividendo', 'dividendo'])
  })

  it('mirando el pasado, el precio grande dice de qué día es (no parece el de hoy)', () => {
    const pasado = specDelGrafico(base({ fechaDatos: dia(200) }))
    expect(pasado.precio).toEqual({ texto: 'US$ 159,00', fecha: 'Cierre del 01/03/26' })
    // Con lo último a la vista, no hace falta decirlo.
    expect(specDelGrafico(base({ fechaDatos: dia(59) })).precio.fecha).toBeUndefined()
  })

  it('«Tus dibujos» sólo si alguno se ve', () => {
    const p = (k, precio) => ({ k, precio })
    const afuera = [
      { id: 'h', tipo: 'horizontal', precio: 900 },
      { id: 'e', tipo: 'elliott', forma: 'impulso', puntos: [p(-80, 100), p(-60, 120), p(-40, 110)] },
    ]
    expect(specDelGrafico(base({ dibujos: afuera })).leyenda.map(l => l.nombre)).not.toContain('Tus dibujos')
    const unoAdentro = [...afuera, { id: 't', tipo: 'tendencia', a: p(5, 105), b: p(40, 140), color: 'rosa' }]
    const s = specDelGrafico(base({ dibujos: unoAdentro }))
    expect(s.leyenda.find(l => l.nombre === 'Tu dibujo')?.color).toBe('rgb(var(--cat-pink))')
  })

  it('en 1H/4H: dice las velas de horas, con día y hora (de Argentina), y la vela en curso va más transparente', () => {
    // 14 velas de 1 hora de Nueva York (10:30 a 16:30 acá) del 28 y 29/10; la última, en curso.
    const t0 = Date.UTC(2026, 9, 28, 13, 30) / 1000
    const puntos = velas(14, i => 100 + i, i => ({
      d: i < 7 ? '2026-10-28' : '2026-10-29', t: t0 + (i < 7 ? i : 24 + i - 7) * 3600, ...(i === 13 ? { enCurso: true } : {}),
    }))
    const s = specDelGrafico(base({ puntos, huecos: 2, tipo: 'velas', cada: '1h', ver: { s200: true, s50: true } }))
    expect(s.subtitulo).toBe('Velas de 1 hora · del 28/10/26 10:30 al 29/10/26 16:30 · en dólares')
    expect(s.leyenda.map(l => l.nombre)).toEqual(['Promedio 200 horas', 'Promedio 50 horas'])
    expect(s.pie[0]).toBe('Velas de 1 hora, en hora de Argentina; la última estaba en curso.')
    expect(s.precio.fecha).toBeUndefined()
    expect(s.grafico.velas.map(v => !!v.enCurso)).toEqual([...Array(13).fill(false), true])
    // Las fechas de abajo: horas y el cambio de día (no 14 veces «28»).
    const fechas = s.fechas.map(f => f.texto)
    expect(fechas).toContain('29 oct')
    expect(fechas.filter(f => f === '28').length).toBe(0)
    // Mirando una vela que ya cerró, el precio grande dice de cuál.
    const pasado = specDelGrafico(base({ puntos: puntos.slice(0, 7), tipo: 'velas', cada: '1h' }))
    expect(pasado.precio.fecha).toBe('Vela del 28/10/26 16:30')
    expect(specDelGrafico(base({ puntos, tipo: 'velas', cada: '4h' })).subtitulo).toMatch(/^Velas de 4 horas · /)
  })

  it('sin precios no hay imagen', () => {
    expect(specDelGrafico(base({ puntos: [] }))).toBe(null)
  })

  it('no tiene por dónde recibir nada de tu cartera', () => {
    // Aunque le pasaran tu precio o tus compras, no los mira: no hay
    // parámetro para eso.
    const s = specDelGrafico({ ...base(), promedio: 123.45, marcas: [{ fecha: dia(5), tipo: 'compra' }], pnlPct: 0.5 })
    const json = JSON.stringify(s)
    expect(json).not.toContain('Tu precio')
    expect(json).not.toContain('123,45')
    expect(json).not.toMatch(/"compra"|Compraste|marcas":\[\{/)
  })

  it('el nombre del archivo', () => {
    expect(archivoDelGrafico('GGAL.BA', new Date(2026, 9, 9))).toBe('ggal-ba-grafico-2026-10-09.png')
  })
})

// ── El canvas de mentira ──────────────────────────────────────────────────
// Anota cada texto (con dónde y con qué letra) y mide como una letra de ancho
// medio (0,55 del tamaño): alcanza para ver si algo se sale de la imagen.
function canvasDeMentira() {
  const textos = []
  const rayas = []
  let font = '10px sans'
  let align = 'left'
  const tam = () => Number((font.match(/(\d+)px/) || [])[1] || 10)
  const ctx = new Proxy({
    get font() { return font }, set font(f) { font = f },
    get textAlign() { return align }, set textAlign(a) { align = a },
    measureText: (t) => ({ width: String(t).length * tam() * 0.55 }),
    fillText: (t, x, y) => {
      const w = String(t).length * tam() * 0.55
      const izq = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x
      textos.push({ t: String(t), x0: izq, x1: izq + w, y, font })
    },
    moveTo: (x, y) => rayas.push([x, y]), lineTo: (x, y) => rayas.push([x, y]),
    createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
  }, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => { o[k] = v; return true } })
  return { canvas: { width: 0, height: 0, getContext: () => ctx }, textos, rayas }
}

describe('pintarGrafico: lo que se ve en la imagen', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  async function pintar(spec) {
    const falso = canvasDeMentira()
    vi.stubGlobal('document', { createElement: () => falso.canvas })
    await renderShareCard(spec)
    return falso
  }

  it('el activo, el precio, el período, las fechas, el aviso de que no es una recomendación y la marca', async () => {
    const { textos } = await pintar(specDelGrafico(base({ fechaDatos: dia(59) })))
    const t = textos.map(x => x.t)
    expect(t).toEqual(expect.arrayContaining(['AAPL', 'US$ 159,00', 'Rendi', 'rendi.finance',
      'Línea · del 01/01/26 al 01/03/26 · en dólares', '+59,0 % en el período', 'Datos al cierre del 01/03/26.',
      'Muestra cómo se movió el precio: no es una recomendación para comprar ni vender.']))
    expect(t).toContain('159,00')                        // el último precio en la columna
    // Mirando el pasado, de qué día es el precio grande, y el subtítulo entra igual.
    const { textos: pasado } = await pintar(specDelGrafico(base({ fechaDatos: dia(300) })))
    expect(pasado.map(x => x.t)).toContain('Cierre del 01/03/26 · ')
    const der = pasado.find(x => x.t.startsWith('Cierre del'))
    const sub = pasado.filter(x => x.y >= der.y - 2 && x.y < der.y + 70 && x.x0 < 100)
    expect(sub.map(x => x.t).join(' ')).toBe('Línea · del 01/01/26 al 01/03/26 · en dólares')
    for (const x of sub) expect(x.x1).toBeLessThan(der.x0)
    expect(t.some(x => /^(ene|feb|mar)$/.test(x))).toBe(true)   // las fechas de abajo
  })

  // La cuadrícula, como en la pantalla (Nico, 10/12/2026, «los rectángulos que
  // tiene TV de fondo»): además de las líneas de los precios, una parada en
  // cada fecha de abajo, de arriba a abajo del gráfico de precio.
  it('la cuadrícula: una línea vertical en cada fecha de abajo', async () => {
    const { textos, rayas } = await pintar(specDelGrafico(base({ fechaDatos: dia(59) })))
    const fechas = textos.filter(x => /^(ene|feb|mar)$/.test(x.t))
    expect(fechas.length).toBeGreaterThan(1)
    const verticales = []
    for (let k = 0; k + 1 < rayas.length; k++) {
      const [a, b] = [rayas[k], rayas[k + 1]]
      if (Math.abs(a[0] - b[0]) < 0.01 && Math.abs(b[1] - a[1]) > 200) verticales.push(a[0])
    }
    for (const f of fechas) {
      const centro = (f.x0 + f.x1) / 2
      expect(verticales.some(x => Math.abs(x - centro) < 1), f.t).toBe(true)
    }
  })

  it('nada se sale de la imagen, ni con todo prendido y 60 dibujos en un celular angosto de precios largos', async () => {
    const muchos = Array.from({ length: 60 }, (_, k) => ({ id: `h${k}`, tipo: 'horizontal', precio: 1_000_000 + k * 9000, color: 'ambar' }))
    const spec = specDelGrafico(base({
      activo: 'BRK.A-SUPERLARGO', puntos: velas(300, i => 1_000_000 + i * 2000, i => ({ adx: 20 + (i % 10), squeeze: Math.sin(i), squeeze_color: 'verde_fuerte' })),
      lo: 950_000, hi: 1_700_000, dibujos: muchos, tipo: 'velas',
      ver: { vol: true, s200: true, s50: true, bb: true, rsi: true, fuerza: true, eventos: true },
      squeeze: { verde_fuerte: ['rgb(var(--rendi-pos-fill))', 1] },
      precio: (x) => `US$ ${Math.round(x).toLocaleString('es-AR')}`,
    }))
    const { textos } = await pintar(spec)
    for (const x of textos) {
      expect(x.x0, x.t).toBeGreaterThanOrEqual(0)
      expect(x.x1, x.t).toBeLessThanOrEqual(1080)
      expect(x.y, x.t).toBeLessThanOrEqual(1350)
    }
    expect(textos.map(x => x.t)).toEqual(expect.arrayContaining(['RSI', 'Fuerza de la tendencia (ADX)']))
    // Las etiquetas de la columna no se pisan: con 60 horizontales juntas, van
    // las que entran (el último precio siempre).
    const columna = textos.filter(x => x.x0 > 900 && x.font.startsWith('600 22px'))
    expect(columna.length).toBeGreaterThan(3)
    expect(columna.length).toBeLessThan(40)
    expect(columna.map(x => x.t)).toContain('1.598.000')
    const ys = columna.map(x => x.y).sort((a, b) => a - b)
    for (let k = 1; k < ys.length; k++) expect(ys[k] - ys[k - 1]).toBeGreaterThanOrEqual(34)
  })

  it('un activo en pesos de nueve cifras: la etiqueta del precio no se sale por la derecha', async () => {
    const pesos = (x) => `$ ${x.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    const spec = specDelGrafico(base({ moneda: 'ars', puntos: velas(60, i => 123_456_789 + i * 1_000_000), lo: 120_000_000, hi: 190_000_000, precio: pesos,
      dibujos: [{ id: 'h', tipo: 'horizontal', precio: 150_123_456.78 }] }))
    const { textos } = await pintar(spec)
    const columna = textos.filter(x => x.x0 > 880)
    expect(columna.length).toBeGreaterThan(2)
    for (const x of columna) expect(x.x1, x.t).toBeLessThanOrEqual(1080 - 8)
  })

  it('las letras de la imagen son de 18 px para arriba (se mira achicada en el celular), también los 70 y 30 del RSI', async () => {
    const { textos } = await pintar(specDelGrafico(base({ ver: { vol: true, s200: true, rsi: true, fuerza: true },
      puntos: velas(60, i => 100 + i, i => ({ adx: 30, squeeze: 1, squeeze_color: 'verde_fuerte' })) })))
    const t = textos.map(x => x.t)
    expect(t).toEqual(expect.arrayContaining(['70', '30', '50', '23']))
    for (const x of textos) expect(Number(x.font.match(/(\d+)px/)[1]), x.t).toBeGreaterThanOrEqual(18)
  })
})


describe('specDelGrafico: la vela de hoy (sumarVelaDeHoy)', () => {
  const guardadas = velas(60, i => 100 + i)
  const hoy = { d: dia(60), o: 160, h: 163, l: 158, c: 162, v: 5, vivo: true, hoy: true, enCurso: true }
  it('el precio grande es el de hoy en curso (no un «cierre»), el pie lo dice y el RSI es el del último cierre', () => {
    const s = specDelGrafico(base({ puntos: [...guardadas, hoy], huecos: 7, fechaDatos: dia(59), ultimaFecha: dia(59), ver: { rsi: true } }))
    expect(s.precio).toEqual({ texto: 'US$ 162,00', fecha: 'Hoy, en curso' })
    expect(s.pie).toContain('Datos al cierre del 01/03/26; la última vela es la de hoy, en curso.')
    expect(s.rsi.ultimo.texto).toBe('50')      // la vela de hoy no trae RSI: el del último cierre
  })
  it('en semanales: la semana que incluye hoy, con la fecha de su último día (no la del lunes)', () => {
    const semanal = { ...guardadas[56], d: dia(56), hasta: dia(60), semana: true, c: 162, hoy: true, enCurso: false }
    const s = specDelGrafico(base({ puntos: [...guardadas.slice(0, 56), semanal], huecos: 2, tipo: 'velas', semanales: true,
      fechaDatos: dia(59), ultimaFecha: dia(59) }))
    expect(s.precio.fecha).toBe('Hoy')
    expect(s.pie.join(' ')).toContain('la última vela incluye hoy.')
    expect(s.subtitulo).toContain(`al ${dia(60).slice(8, 10)}/${dia(60).slice(5, 7)}/26`)
  })
})

// Las herramientas de la barra como la de TradingView (Nico, 08/12): la imagen
// las lleva con lo que dicen en la pantalla (FigurasDibujo marcasDeFigura, la
// misma cuenta), y NO lleva lo que escribiste (la nota, el texto, el globo).
describe('specDelGrafico: las figuras de la barra del 08/12', () => {
  const p = (k, precio) => ({ k, precio })
  it('lo escrito no va: ni el texto ni el globo, como la nota', () => {
    const s = specDelGrafico(base({ dibujos: [
      { id: 't', tipo: 'texto', a: p(20, 120), texto: 'compré acá por el balance' },
      { id: 'g', tipo: 'globo', a: p(20, 120), b: p(30, 140), texto: 'mi stop secreto' },
      { id: 'n', tipo: 'nota', a: p(20, 120), texto: 'nota mía' },
    ] }))
    const todo = JSON.stringify(s)
    for (const t of ['compré acá', 'mi stop secreto', 'nota mía']) expect(todo).not.toContain(t)
    expect(s.grafico.trazos).toHaveLength(0)
    expect(s.leyenda.map(l => l.nombre)).not.toContain('Tus dibujos')
  })

  it('lo sombreado, lo grueso del resaltador y lo que dicen: letras, proporciones, rango y precio', () => {
    const s = specDelGrafico(base({ dibujos: [
      { id: 'r', tipo: 'rectangulo', a: p(10, 110), b: p(20, 130) },
      { id: 'c', tipo: 'circulo', a: p(30, 120), b: p(35, 125) },
      { id: 'h', tipo: 'resaltador', puntos: [p(5, 100), p(8, 104), p(12, 102)] },
      { id: 'x', tipo: 'xabcd', puntos: [p(10, 100), p(20, 140), p(30, 115), p(40, 135), p(50, 105)] },
      { id: 'q', tipo: 'rango_precios', a: p(20, 100), b: p(30, 125) },
      { id: 'e', tipo: 'etiqueta', a: p(25, 120) },
    ] }))
    const g = s.grafico
    expect(g.poligonos.filter(x => x.alpha === 0.08)).toHaveLength(2)          // el rectángulo y el círculo
    expect(g.poligonos.some(x => x.puntos.length >= 40)).toBe(true)             // el círculo, redondo
    // El resaltador, de UN trazo con sus tres puntos: en tramitos sueltos, cada
    // unión se pintaba dos veces transparente y se veía una bolita (08/12).
    const resaltador = g.trazos.filter(t => t.ancho === 14 && t.alpha === 0.35)
    expect(resaltador).toHaveLength(1)
    expect(resaltador[0].puntos).toHaveLength(3)
    const rot = g.rotulos
    expect(rot.filter(r => r.forma === 'circulo').map(r => r.texto)).toEqual(['X', 'A', 'B', 'C', 'D'])
    // XABCD: AB/XA 25/40, BC/AB 20/25, CD/BC 30/20 y AD/XA 35/40.
    expect(rot.map(r => r.texto)).toEqual(expect.arrayContaining(['0,625', '0,8', '1,5', '0,875', '+US$ 25,00 (+25,0%)', 'US$ 120,00']))
    expect(rot.find(r => r.texto.startsWith('+US$')).borde).toBe(COLORES.positivo)   // sube: verde
    expect(s.leyenda.map(l => l.nombre)).toContain('Tus dibujos')
  })

  it('el triángulo de ruptura: su franja, sus líneas (punteadas hasta la punta) y lo que dice, como en la pantalla', () => {
    // Como llega de la pantalla (LecturaTecnica completarConVelas): sus
    // cuatro toques y lo que contaron las velas.
    const titulo = 'Triángulo simétrico · 2 toques arriba, 1 toque abajo', estado = 'Rompió para arriba el 05/12/26'
    const s = specDelGrafico(base({ dibujos: [{ id: 'tr', tipo: 'triangulo', puntos: [p(10, 140), p(20, 130), p(10, 100), p(20, 105)],
      triangulo: { titulo, estado, toques: { techo: [10, 15], piso: [12] }, ruptura: { k: 22, precio: 132, lado: 'arriba', enCurso: false } } }] }))
    const g = s.grafico
    expect(g.poligonos.filter(x => x.alpha === 0.07)).toHaveLength(1)           // la franja
    expect(g.trazos.filter(t => !t.punteada)).toHaveLength(2)                   // tus dos líneas
    expect(g.trazos.filter(t => t.punteada).length).toBeGreaterThanOrEqual(2)   // hasta la punta
    expect(g.rotulos.map(r => r.texto)).toEqual(expect.arrayContaining([titulo, estado]))
    expect(g.rotulos.find(r => r.texto === estado).borde).toBe(COLORES.positivo) // para arriba: verde
    expect(g.puntitos).toHaveLength(3)                                           // un puntito por toque
  })
})
