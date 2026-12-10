import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { createElement as h } from 'react'
import { instalarNavegadorMinimo, montar, enActo, puntero } from '../testing/navegadorMinimo'
import { useArrastrable } from './useArrastrable'
import { readFileSync } from 'node:fs'
import { CATALOGO, SESION } from '../utils/catalogoDelAlmacen'

const fuente = readFileSync(new URL('./useArrastrable.js', import.meta.url), 'utf8')
const isla = readFileSync(new URL('../components/voz/RendiMate.jsx', import.meta.url), 'utf8')

// Arrastrar la isla. No se puede montar acá (el frontend corre sus tests sin
// navegador), así que esto guarda las decisiones que ya costaron una prueba
// fallida; el comportamiento se midió en el navegador, cerrada y abierta, en
// escritorio y en 375px.
describe('mover la isla con el dedo', () => {
  it('un toque sigue siendo un toque', () => {
    // El botón de abrir, el parlante y la X viven ADENTRO de la zona que
    // arrastra, así que hay que decidir si el dedo vino a TOCAR o a ARRASTRAR.
    //
    // 🔴 Nico: "tuve que clickear varias veces para que abra la isla".
    // MEDIDO en el navegador, tocando la burbuja con distintos temblores de
    // dedo. ANTES: 0px abría, 2px YA NO. DESPUÉS: 2, 6 y 11px abren; 14 y 40
    // arrastran y no abren. Con mouse: 3px abre, 8px arrastra.
    //
    // Dos errores encima del mismo número, y los dos se vigilan acá:
    //   1. se SUMABAN los dos ejes en vez de medir la distancia (un temblor
    //      diagonal de 2px daba 4 y ya contaba como arrastre);
    //   2. y 4px es un número de MOUSE — un dedo tapa 40px de pantalla.
    expect(fuente).toMatch(/Math\.hypot\(mx, my\) < a\.umbral/)
    expect(fuente).not.toMatch(/Math\.abs\(mx\) \+ Math\.abs\(my\)/)
    // El umbral lo elige el TIPO de puntero, no es uno solo para todos.
    expect(fuente).toMatch(/umbral: e\.pointerType === 'mouse' \? UMBRAL_MOUSE : UMBRAL_DEDO/)
  })

  it('el dedo tiene más tolerancia que el mouse', () => {
    // Los números se LEEN de la fuente en vez de copiarse: un guard que repite
    // la constante sólo certifica que alguien escribió dos veces lo mismo.
    const nro = (nombre) => Number(fuente.match(new RegExp(`const ${nombre} = (\\d+)`))?.[1])
    const mouse = nro('UMBRAL_MOUSE')
    const dedo = nro('UMBRAL_DEDO')
    expect(mouse).toBeGreaterThan(0)
    // 10px es el orden que usan los navegadores para decidir lo mismo con un
    // dedo. Menos que eso es lo que produjo el reporte de Nico.
    expect(dedo).toBeGreaterThanOrEqual(10)
    expect(dedo).toBeGreaterThan(mouse)
    // Y pasarse para el otro lado también cuesta: un arrastre de verdad
    // recorre cientos de píxeles, pero con el umbral muy alto se siente
    // pegajoso al empezar.
    expect(dedo).toBeLessThanOrEqual(24)
  })

  it('el clic que viene DESPUÉS de arrastrar se descarta', () => {
    expect(fuente).toMatch(/onClickCapture/)
    expect(fuente).toMatch(/if \(arrastroRef\.current\) \{\s*\n\s*e\.preventDefault\(\)/)
  })

  it('cada toque nuevo arranca limpio', () => {
    // Si el "vengo de arrastrar" sobreviviera al gesto, se comería el toque
    // siguiente y la isla no abriría hasta el segundo intento.
    // Se lee el bloque REAL de `alApretar`, no una ventana de N caracteres:
    // este mismo test se puso en rojo solo al agregarle un comentario a la
    // función —la línea se corrió más allá del recorte y el test dijo que
    // faltaba algo que estaba ahí—. Un guard atado a un largo fijo vigila el
    // formato, no la decisión.
    const desde = fuente.indexOf('const alApretar')
    const apretar = fuente.slice(desde, fuente.indexOf('// Si la isla se desmonta', desde))
    expect(desde).toBeGreaterThan(0)
    expect(apretar).toMatch(/arrastroRef\.current = false/)
  })

  it('apretar NO agarra el puntero: si no, el clic del mouse no le llega al botón', () => {
    // 🔴 2026-10-07: con el mouse la burbuja no abría (con el dedo sí). Agarrar
    // el puntero al apretar manda el clic al contenedor y no al botón. El
    // comportamiento se prueba montando la isla en
    // components/voz/islaConMouse.test.js; esto sólo avisa rápido si alguien
    // vuelve a poner la captura en `alApretar`.
    const desde = fuente.indexOf('const alApretar')
    const apretar = fuente.slice(desde, fuente.indexOf('// Si la isla se desmonta', desde))
    expect(desde).toBeGreaterThan(0)
    expect(apretar).not.toMatch(/setPointerCapture/)
    expect(apretar).toMatch(/window\.addEventListener\('pointerup'/)
  })

  it('no se puede ir de la pantalla, ni al soltar ni al cambiar de tamaño', () => {
    // Al abrirse crece y al rotar el teléfono la pantalla se da vuelta: sin
    // recortar en esos momentos, quedaba con el cuadro de escribir afuera y
    // sin forma de volver a agarrarla.
    expect(fuente).toMatch(/ResizeObserver/)
    expect(fuente).toMatch(/window\.addEventListener\('resize', acomodar\)/)
    expect(fuente).toMatch(/MARGEN = 8/)
  })

  it('al ABRIRSE se vuelve a recortar, porque es otro elemento', () => {
    // Cerrada es una burbujita y abierta es una tarjeta del ancho entero: React
    // desmonta una y monta la otra. MEDIDO: arrastrar la burbuja 140px a la
    // izquierda y abrirla dejaba la tarjeta en x = -128, afuera de la pantalla.
    //
    // El efecto va SIN lista de dependencias —corre en cada dibujo— porque es
    // lo único que se entera de que el elemento cambió.
    const i = fuente.indexOf('const vigiaRef')
    const bloque = fuente.slice(i, fuente.indexOf('// Rotar el teléfono'))
    expect(bloque).toMatch(/useLayoutEffect\(\(\) => \{/)
    expect(bloque).not.toMatch(/\}, \[/)          // sin dependencias
    expect(bloque).toMatch(/acomodar\(\)/)
  })

  it('pero NO cambia el estado en cada dibujo', () => {
    // 🔴 Eso es un bucle esperando a pasar: recortar cambia la posición,
    // cambiar la posición redibuja, y redibujar vuelve a recortar. Mientras
    // nada se mueva React corta solo; pero con el alto de la pantalla cambiando
    // cuadro a cuadro —el teclado del celular abriéndose— cada vuelta da un
    // número distinto y no corta nunca. Nico reportó las dos caras: "Se rompió
    // esta pantalla" al abrir la isla, y la isla desapareciendo sola al tocar
    // el cuadro para escribir.
    //
    // La guarda: primero se pregunta si el elemento cambió y se sale si no.
    const i = fuente.indexOf('const vigiaRef')
    const bloque = fuente.slice(i, fuente.indexOf('// Rotar el teléfono'))
    const cuerpo = bloque.slice(bloque.indexOf('useLayoutEffect'))
    const salida = cuerpo.indexOf('if (vigiaRef.current.nodo === nodo) return')
    const trabajo = cuerpo.indexOf('acomodar()')
    expect(salida).toBeGreaterThan(0)
    expect(trabajo).toBeGreaterThan(salida)   // recorta DESPUÉS de la guarda
  })

  it('el vigilante se re-engancha al elemento nuevo', () => {
    expect(fuente).toMatch(/if \(vigiaRef\.current\.nodo === nodo\) return/)
    expect(fuente).toMatch(/vigiaRef\.current\.obs\?\.disconnect\(\)/)
  })

  it('el gesto no se lo queda el navegador para scrollear', () => {
    // Sin touchAction 'none' el arrastre no llega nunca en el celular.
    expect(fuente).toMatch(/touchAction: 'none'/)
  })

  it('la posición dura lo que dura la PESTAÑA', () => {
    // Pedido de Nico: al volver a entrar, la isla en su lugar de siempre. Uno
    // la corre porque le tapa la pantalla que está mirando AHORA.
    // Por la única puerta (utils/almacen), con una entrada del catálogo que
    // vive en la pestaña (SESION), no en el navegador para siempre.
    expect(fuente).toMatch(/leerDelAlmacen\(clave\)/)
    expect(fuente).toMatch(/guardarEnAlmacen\(clave, /)
    expect(CATALOGO.islaPosicion.donde).toBe(SESION)
    expect(CATALOGO.cuadroPosicion.donde).toBe(SESION)
  })

  it('la isla la usa cerrada Y abierta', () => {
    expect(isla).toMatch(/useArrastrable\(CATALOGO\.islaPosicion\)/)
    // Cerrada: toda la burbuja es la manija. Abierta: sólo la cabecera — el
    // hilo y el cuadro de escribir quedan afuera porque ahí se scrollea y se
    // selecciona texto.
    expect(isla).toMatch(/onPointerDown=\{manija\.onPointerDown\}/)
    expect(isla).toMatch(/<header\s*\n?\s*\{\.\.\.manija\}/)
  })
})

// Esta SÍ se monta: desde que existe navegadorMinimo se puede (el comentario de
// arriba es de antes). Nico, 10/12, en Safari: arrastrar una manija pintaba de
// azul la página entera. La ventana de Mervall-E es una de las cinco manijas.
describe('arrastrar la ventana no selecciona la página', () => {
  let montado
  beforeAll(() => { instalarNavegadorMinimo() })
  afterEach(async () => { await montado?.desmontar(); montado = null })
  afterAll(() => { vi.unstubAllGlobals() })

  function Ventana() {
    const { ref, manija } = useArrastrable(CATALOGO.cuadroPosicion)
    return h('div', { ref }, h('header', { ...manija, 'data-manija': '' }, 'Mervall-E'))
  }
  const manija = () => {
    const ir = (n) => (n.getAttribute?.('data-manija') != null ? n : (n.childNodes || []).map(ir).find(Boolean))
    return ir(montado.contenedor)
  }
  const pagina = () => document.documentElement.style
  // La ventana escucha el «soltó» en `window` (no agarra el puntero): se suelta ahí.
  const soltarEnLaVentana = () => enActo(async () => {
    window.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 1, clientX: 10, clientY: 10 }))
  })

  it('mientras la arrastrás, nada se selecciona; al soltar (donde sea), vuelve', async () => {
    montado = await montar(h(Ventana))
    await puntero('pointerdown', manija(), { clientX: 10, clientY: 10 })
    expect(pagina().userSelect).toBe('none')
    await soltarEnLaVentana()
    expect(pagina().userSelect || '').toBe('')
  })
})
