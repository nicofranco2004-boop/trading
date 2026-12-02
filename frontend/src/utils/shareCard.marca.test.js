// La imagen del gráfico compartida por un asesor: con SU marca arriba (logo,
// nombre, matrícula) y Rendi chiquito en el pie. Se pinta por el mismo camino
// que en la app (renderShareCard → pintarEncabezado), sobre un canvas de
// mentira que anota cada texto, cada relleno y cada imagen. El botón montado
// (quién recibe la marca y cuándo) está en components/asset/CompartirGrafico.test.js.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { marcaParaLaImagen, renderShareCard, specDeDistribucion, vaSobreRecuadroClaro } from './shareCard'
import { specDelGrafico } from './imagenGrafico'

const dia = (i) => new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10)
const velas = Array.from({ length: 60 }, (_, i) => ({ d: dia(i), o: 100 + i, h: 102 + i, l: 98 + i, c: 100 + i, v: 1000 }))
const GRAFICO = specDelGrafico({
  activo: 'aapl', puntos: velas, huecos: 8, lo: 90, hi: 170, precio: (x) => `US$ ${x}`,
  colores: { precio: '#E6EAF2' }, now: new Date(2026, 9, 29),
})
const PIE_DE_RENDI = 'Hecho con Rendi el 29 de octubre de 2026'

// Los pixeles de un logo (48 × 48, como los lee pixelesDe), repitiendo `muestra`.
function pixeles(muestra) {
  const n = 48 * 48
  const out = new Uint8ClampedArray(n * 4)
  for (let i = 0; i < n; i++) out.set(muestra[i % muestra.length], i * 4)
  return out
}
const TRANSPARENTE = [0, 0, 0, 0]
const NEGRO = [20, 20, 40, 255]
const BLANCO = [255, 255, 255, 255]
const LOGO_OSCURO = pixeles([TRANSPARENTE, NEGRO])            // tinta oscura, fondo transparente
const LOGO_CLARO = pixeles([TRANSPARENTE, BLANCO])            // un logo blanco, fondo transparente
const JPG_FONDO_BLANCO = pixeles([BLANCO, BLANCO, BLANCO, NEGRO])  // sin transparencia

describe('marcaParaLaImagen: qué se usa de GET /api/advisor/profile', () => {
  it('sólo si el asesor la cargó; nombre y matrícula sin espacios de más', () => {
    expect(marcaParaLaImagen({ cargada: false, name: 'Nicolás', matricula: null, logo: null })).toBeNull()
    expect(marcaParaLaImagen(null)).toBeNull()
    expect(marcaParaLaImagen({ cargada: true, name: ' Estudio MB ', matricula: ' 1.234 ', logo: null }))
      .toEqual({ nombre: 'Estudio MB', matricula: '1.234', logo: null })
    expect(marcaParaLaImagen({ cargada: true, name: '', matricula: '', logo: null })).toBeNull()
  })

  it('el logo sólo como imagen raster en data: (nada de SVG ni direcciones de afuera)', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo='
    expect(marcaParaLaImagen({ cargada: true, name: 'MB', logo: png }).logo).toBe(png)
    expect(marcaParaLaImagen({ cargada: true, name: 'MB', logo: 'data:image/svg+xml;base64,PHN2Zz4=' }).logo).toBeNull()
    expect(marcaParaLaImagen({ cargada: true, name: 'MB', logo: 'https://otro.sitio/logo.png' }).logo).toBeNull()
  })

  it('lleva nombre, matrícula y logo, y nada más (ni lo que venga de más en la respuesta)', () => {
    const m = marcaParaLaImagen({ cargada: true, name: 'MB', matricula: '1', logo: null, email: 'x@y.z', clientes: 40 })
    expect(Object.keys(m).sort()).toEqual(['logo', 'matricula', 'nombre'])
  })
})

describe('vaSobreRecuadroClaro: un logo oscuro no se pierde en la imagen oscura', () => {
  it('tinta oscura sobre transparente → recuadro claro', () => {
    expect(vaSobreRecuadroClaro(LOGO_OSCURO)).toBe(true)
  })
  it('tinta clara sobre transparente (un logo blanco) → sin recuadro: en el blanco desaparecería', () => {
    expect(vaSobreRecuadroClaro(LOGO_CLARO)).toBe(false)
  })
  it('con fondo propio (un JPG) → recuadro, que lo enmarca', () => {
    expect(vaSobreRecuadroClaro(JPG_FONDO_BLANCO)).toBe(true)
    expect(vaSobreRecuadroClaro(pixeles([NEGRO, NEGRO, BLANCO]))).toBe(true)
  })
  it('sin poder leerlo → recuadro (como se ve en «Tu marca» y en el informe)', () => {
    expect(vaSobreRecuadroClaro(null)).toBe(true)
  })
})

// ── El canvas de mentira ──────────────────────────────────────────────────
// Anota textos (con dónde y con qué letra), rellenos (con qué color) e
// imágenes (cuál y dónde). getImageData devuelve los pixeles del logo de turno.
// El mismo canvas sirve también para leer el logo (pixelesDe lo dibuja chico en
// 0,0): por eso se mira el ÚLTIMO dibujo del logo, el de la imagen.
function canvasDeMentira(pixelesDelLogo) {
  const textos = [], rellenos = [], imagenes = [], orden = []
  let font = '10px sans', align = 'left', fillStyle = '#000'
  const tam = () => Number((font.match(/(\d+)px/) || [])[1] || 10)
  const ctx = new Proxy({
    get font() { return font }, set font(f) { font = f },
    get textAlign() { return align }, set textAlign(a) { align = a },
    get fillStyle() { return fillStyle }, set fillStyle(c) { fillStyle = c },
    measureText: (t) => ({ width: String(t).length * tam() * 0.55 }),
    fillText: (t, x, y) => {
      const w = String(t).length * tam() * 0.55
      const izq = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x
      textos.push({ t: String(t), x0: izq, x1: izq + w, y, font })
    },
    fill: () => { rellenos.push(fillStyle); orden.push(`relleno ${fillStyle}`) },
    drawImage: (img, x, y, w, h) => { imagenes.push({ src: img.src, x, y, w, h }); orden.push(`imagen ${img.src}`) },
    getImageData: () => ({ data: pixelesDelLogo }),
    createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
  }, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => { o[k] = v; return true } })
  return { canvas: { width: 0, height: 0, getContext: () => ctx }, textos, rellenos, imagenes, orden }
}

// Una imagen que «carga» en el acto, con su tamaño (un logo de 200 × 100).
class ImagenDeMentira {
  set src(v) {
    this._src = v
    setTimeout(() => { this.naturalWidth = 200; this.naturalHeight = 100; this.onload?.() }, 0)
  }
  get src() { return this._src }
}

const LOGO = 'data:image/png;base64,LOGO'
const ESTUDIO = { nombre: 'Estudio Beltrán', matricula: '1.234', logo: LOGO }
const MATRICULA = 'Idóneo registrado CNV · Mat. N° 1.234'

describe('pintarEncabezado: la imagen del gráfico con la marca del asesor', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  async function pintar(spec, pixelesDelLogo = LOGO_OSCURO) {
    const falso = canvasDeMentira(pixelesDelLogo)
    vi.stubGlobal('document', { createElement: () => falso.canvas })
    vi.stubGlobal('Image', ImagenDeMentira)
    await renderShareCard(spec)
    return { ...falso, t: falso.textos.map(x => x.t) }
  }
  const linea = (textos, t) => textos.find(x => x.t === t)

  it('usuario común (sin marca): la de Rendi arriba, como siempre', async () => {
    const { t, imagenes } = await pintar(GRAFICO)
    expect(t).toEqual(expect.arrayContaining(['Rendi', 'rendi.finance', PIE_DE_RENDI]))
    expect(imagenes.map(i => i.src)).toEqual(['/brand/rendi-mark-violet.png'])
  })

  it('asesor con logo oscuro: el logo sobre un recuadro blanco, su nombre y su matrícula; Rendi sólo en el pie', async () => {
    const { t, textos, orden, imagenes } = await pintar({ ...GRAFICO, marca: ESTUDIO }, LOGO_OSCURO)
    expect(t).toEqual(expect.arrayContaining(['Estudio Beltrán', MATRICULA]))
    expect(t).not.toContain('Rendi')
    expect(t).not.toContain('rendi.finance')
    expect(t).toContain(`${PIE_DE_RENDI} · rendi.finance`)
    // El recuadro blanco va ANTES que el logo (abajo de él), y el logo adentro.
    expect(orden).toContain('relleno #FFFFFF')
    expect(orden.lastIndexOf(`imagen ${LOGO}`)).toBeGreaterThan(orden.lastIndexOf('relleno #FFFFFF'))
    const logo = imagenes.filter(i => i.src === LOGO).at(-1)
    expect(logo).toMatchObject({ x: 72 + 8, w: 80, h: 40 })   // 2:1, 40 de alto adentro de 56
    // El nombre, a la derecha del recuadro; arriba la marca, abajo la matrícula.
    const nombre = linea(textos, 'Estudio Beltrán')
    expect(nombre.x0).toBeGreaterThan(72 + 8 + 80 + 8)
    expect(linea(textos, MATRICULA).y).toBeGreaterThan(nombre.y)
    expect(nombre.font).toMatch(/^600 30px/)
  })

  it('asesor con logo claro (blanco sobre transparente): sin recuadro, directo sobre el fondo oscuro', async () => {
    const { orden, imagenes } = await pintar({ ...GRAFICO, marca: ESTUDIO }, LOGO_CLARO)
    expect(orden).not.toContain('relleno #FFFFFF')
    expect(imagenes.filter(i => i.src === LOGO).at(-1)).toMatchObject({ x: 72, w: 112, h: 56 })
  })

  it('asesor sin logo: su nombre (y su matrícula) donde iba la marca', async () => {
    const { t, textos, orden, imagenes } = await pintar({ ...GRAFICO, marca: { ...ESTUDIO, logo: null } })
    expect(linea(textos, 'Estudio Beltrán').x0).toBe(72)
    expect(t).toContain(MATRICULA)
    expect(t).not.toContain('Rendi')
    expect(orden).not.toContain('relleno #FFFFFF')
    expect(imagenes.some(i => i.src === LOGO)).toBe(false)
  })

  it('sin matrícula: el nombre solo, centrado en el alto de la marca', async () => {
    const { t, textos } = await pintar({ ...GRAFICO, marca: { ...ESTUDIO, matricula: '' } })
    expect(t.some(x => x.startsWith('Idóneo'))).toBe(false)
    expect(linea(textos, 'Estudio Beltrán').y).toBe(72 + 28)
  })

  it('un nombre largo se achica o se corta: nunca se sale de la imagen', async () => {
    const largo = 'Estudio de Asesoramiento Financiero Integral Beltrán y Asociados Sociedad Anónima'
    const { textos } = await pintar({ ...GRAFICO, marca: { ...ESTUDIO, nombre: largo } })
    const nombre = textos.find(x => x.t.startsWith('Estudio de'))
    expect(nombre.x1).toBeLessThanOrEqual(1080 - 72)
  })

  it('el encabezado del asesor es más alto: el gráfico empieza 12 px más abajo, sin pisarlo', async () => {
    const comun = await pintar(GRAFICO)
    const asesor = await pintar({ ...GRAFICO, marca: ESTUDIO })
    expect(linea(asesor.textos, 'AAPL').y - linea(comun.textos, 'AAPL').y).toBe(12)
    expect(linea(asesor.textos, 'AAPL').y).toBeGreaterThan(72 + 56)
  })

  it('por ahora, SÓLO la imagen del gráfico: otra tarjeta con marca sale con la de Rendi', async () => {
    const torta = specDeDistribucion({ titulo: 'Distribución por sector', porciones: [
      { key: 'a', label: 'Tecnología', color: '#8B7DFF', value: 1, pct: 100 }], now: new Date(2026, 9, 29) })
    const { t } = await pintar({ ...torta, marca: ESTUDIO })
    expect(t).toEqual(expect.arrayContaining(['Rendi', 'rendi.finance']))
    expect(t).not.toContain('Estudio Beltrán')
  })

  it('si el logo no carga, queda el nombre (la imagen no se cuelga)', async () => {
    class QueNoCarga { set src(v) { this._src = v; setTimeout(() => this.onerror?.(), 0) } get src() { return this._src } }
    const falso = canvasDeMentira(LOGO_OSCURO)
    vi.stubGlobal('document', { createElement: () => falso.canvas })
    vi.stubGlobal('Image', QueNoCarga)
    await renderShareCard({ ...GRAFICO, marca: ESTUDIO })
    expect(falso.textos.find(x => x.t === 'Estudio Beltrán').x0).toBe(72)
    expect(falso.orden).not.toContain('relleno #FFFFFF')
  })
})
