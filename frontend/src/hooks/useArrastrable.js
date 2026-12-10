// useArrastrable — mover la isla con el dedo, y que se quede donde la dejaste.
// ═══════════════════════════════════════════════════════════════════════════
// La isla flota SIEMPRE en el mismo lugar (arriba a la derecha) y eso tapa cosas:
// justo ahí viven los botones de varias pantallas. Pedido de Nico: mantener
// apretado y deslizar para correrla adonde uno quiera, cerrada y abierta.
//
// CUATRO DECISIONES QUE NO SON OBVIAS
//
// 1. Se mueve con `transform`, no cambiándole la posición. La isla se ubica de
//    formas distintas según el caso (pegada a la derecha cuando está cerrada,
//    de borde a borde en el celular cuando está abierta). Escribirle una
//    posición fija rompería todo eso; un desplazamiento se suma encima y la
//    acomoda igual en los dos casos.
//
// 2. Arrastrar y TOCAR se hacen con el mismo dedo. El botón de abrir, el
//    parlante y la X viven adentro de la zona que arrastra. Así que se mide
//    cuánto se movió: menos de 4 píxeles es un toque y el botón hace lo suyo;
//    más, es un arrastre y el clic se descarta. Sin eso, mover la isla te la
//    abría o te la cerraba al soltar.
//
// 3. No se puede ir de la pantalla. Se recorta al arrastrar, al rotar el
//    teléfono y —la que costó— al ABRIRSE: cerrada es una burbujita y abierta
//    es una tarjeta del ancho entero, así que el desplazamiento que a una le
//    queda bien a la otra la saca de la pantalla. Medido: arrastrar 140px a la
//    izquierda y abrir dejaba la tarjeta en x = -128.
//
// 4. La posición dura LO QUE DURA LA PESTAÑA, no para siempre. Pedido de
//    Nico: al volver a entrar, la isla tiene que estar en su lugar de siempre.
//    Uno la corre porque le tapa ALGO —la pantalla que está mirando ahora—, no
//    porque quiera que viva ahí. Guardarla para siempre haría que el que la
//    corrió una vez la encuentre meses después en un rincón raro sin acordarse
//    de por qué. Es el mismo criterio que la conversación (ver
//    utils/chatSession.js): sobrevive navegar y recargar, no cerrar la pestaña.
//
// Se usan eventos de PUNTERO: el mismo código para el mouse, el dedo y el
// lápiz, en vez de tres juegos de eventos que se pisan entre sí.

import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { leer as leerDelAlmacen, guardar as guardarEnAlmacen } from '../utils/almacen'
import { cortarSeleccion, esEditable } from '../utils/sinSeleccion'

// 🔴 CUÁNTO HAY QUE MOVERSE PARA QUE DEJE DE SER UN TOQUE.
//
// Reportado por Nico: "tuve que clickear varias veces para que abra la isla".
// MEDIDO simulando un toque con el temblor normal de un dedo: con CERO píxeles
// abría, con DOS ya no. La tolerancia era, en la práctica, ninguna.
//
// Dos errores encima del mismo número:
//
//   1. Se sumaban los dos ejes en vez de medir la distancia. Un movimiento
//      diagonal de 2px daba 2+2 = 4 y ya pasaba el umbral. Ahora se mide la
//      distancia de verdad, que para ese caso son 2,8.
//   2. Y 4px es un número de MOUSE. Un dedo tapa 40 píxeles de pantalla y se
//      mueve varios nada más que al levantarlo; los navegadores usan del orden
//      de 10 para decidir lo mismo.
//
// Por eso ahora depende de con qué se toca: preciso con el mouse, holgado con
// el dedo. Pasarse para el otro lado también cuesta —arrastrar se sentiría
// pegajoso— pero mucho menos: un arrastre de verdad recorre cientos de píxeles,
// no doce.
const UMBRAL_MOUSE = 5
const UMBRAL_DEDO = 12
// Cuánto tiene que quedar siempre visible del borde.
const MARGEN = 8

const acotar = (v, min, max) => (min > max ? min : Math.min(Math.max(v, min), max))

function leerGuardado(clave) {
  try {
    // sessionStorage y no localStorage: se borra al cerrar la pestaña, que es
    // lo que hace que la isla vuelva sola a su lugar de siempre.
    const raw = leerDelAlmacen(clave)
    if (!raw) return { dx: 0, dy: 0 }
    const v = JSON.parse(raw)
    return (Number.isFinite(v?.dx) && Number.isFinite(v?.dy)) ? { dx: v.dx, dy: v.dy } : { dx: 0, dy: 0 }
  } catch {
    return { dx: 0, dy: 0 }          // sin almacenamiento, arranca en su lugar
  }
}

/**
 * @param clave  dónde recordar la posición mientras dure la pestaña.
 * @returns { ref, estilo, manija }
 *   ref    — al elemento que se mueve.
 *   estilo — va en su `style`.
 *   manija — los props de la ZONA que se agarra (puede ser el mismo elemento).
 */
export function useArrastrable(clave) {
  const ref = useRef(null)
  const [pos, setPos] = useState(() => leerGuardado(clave))
  // Espejo para leer la posición adentro de los manejadores sin re-suscribirlos
  // en cada movimiento.
  const posRef = useRef(pos)
  posRef.current = pos
  // 🔴 DÓNDE LA DEJÓ EL USUARIO no es lo mismo que DÓNDE SE DIBUJA.
  //
  // Reportado por Nico (2026-10-07): "luego de cerrar la burbuja vuelve a una
  // posición; debería dejarla donde la arrojó el usuario". MEDIDO a 375px:
  // soltada en (166, 396), abierta, cerrada → aparecía en (20, 560).
  //
  // El mecanismo: al abrirse, la tarjeta es mucho más grande que la burbuja y
  // hay que correrla para que entre en la pantalla (punto 3 de arriba). Esa
  // corrección se guardaba ENCIMA de la posición elegida, así que al cerrar la
  // burbuja volvía al lugar corregido y no al suyo. Lo mismo pasaba en la compu
  // dejándola contra el borde izquierdo, y al rotar el teléfono ida y vuelta.
  //
  // Ahora son dos cosas: `pos` es dónde se DIBUJA (ya recortada contra los
  // bordes), y `elegidaRef` es dónde la dejó el usuario. Sólo un arrastre
  // cambia la elegida; el recorte siempre parte de ella y nunca la pisa.
  const elegidaRef = useRef(pos)
  const arrastreRef = useRef(null)
  const arrastroRef = useRef(false)

  // Dónde estaría la isla sin desplazamiento, para poder recortar contra los
  // bordes sin arrastrar el error del desplazamiento anterior.
  const recortar = useCallback((dx, dy) => {
    const el = ref.current
    if (!el || typeof window === 'undefined') return { dx, dy }
    const r = el.getBoundingClientRect()
    const izqNatural = r.left - posRef.current.dx
    const arrNatural = r.top - posRef.current.dy
    return {
      dx: acotar(dx, MARGEN - izqNatural, window.innerWidth - MARGEN - r.width - izqNatural),
      dy: acotar(dy, MARGEN - arrNatural, window.innerHeight - MARGEN - r.height - arrNatural),
    }
  }, [])

  const guardar = useCallback((p) => {
    try { guardarEnAlmacen(clave, JSON.stringify(p)) } catch { /* sin almacenamiento */ }
  }, [clave])

  const acomodar = useCallback(() => {
    setPos((p) => {
      const nueva = recortar(elegidaRef.current.dx, elegidaRef.current.dy)
      // Devolver el MISMO objeto cuando no cambió nada es lo que evita que
      // esto se llame a sí mismo para siempre: React no vuelve a dibujar.
      return (nueva.dx === p.dx && nueva.dy === p.dy) ? p : nueva
    })
  }, [recortar])

  // 🔴 AL ABRIRSE, LA ISLA NO CRECE: ES OTRO ELEMENTO.
  //
  // Cerrada es una burbujita y abierta es una tarjeta — React desmonta una y
  // monta la otra, no la agranda. Este efecto corría UNA vez y dejaba al
  // vigilante de tamaño mirando el elemento viejo, que ya no existe: el
  // recorte no se ejecutaba nunca para el nuevo.
  //
  // MEDIDO en el celular: arrastrar la burbuja 140px a la izquierda y tocarla
  // abría la tarjeta en x = -128, o sea 128 píxeles afuera de la pantalla por
  // la izquierda. La burbuja mide 159px y la tarjeta ocupa el ancho entero, así
  // que el mismo desplazamiento que a una le queda bien a la otra la saca.
  //
  // Por eso corre en CADA dibujo (sin lista de dependencias): es lo único que
  // se entera de que el elemento cambió. El vigilante se vuelve a enganchar
  // sólo cuando el elemento es de verdad otro.
  // 🔴 Y ACÁ NO SE PUEDE TOCAR EL ESTADO EN CADA DIBUJO.
  //
  // La primera versión llamaba a `acomodar()` arriba de todo, sin lista de
  // dependencias — o sea, después de CADA dibujo. Eso es un bucle esperando a
  // pasar: recortar cambia la posición, cambiar la posición redibuja, y
  // redibujar vuelve a recortar. Mientras nada se mueva el recorte da igual y
  // React corta solo; pero si el alto de la pantalla está cambiando cuadro a
  // cuadro —justo lo que hace el teclado del celular al abrirse— cada vuelta da
  // un número distinto y no corta nunca. React lo mata con "demasiados
  // redibujos", la isla desaparece y en el peor caso se lleva la pantalla.
  //
  // Nico reportó las dos caras de eso en su iPhone: primero "Se rompió esta
  // pantalla" al abrir la isla, después la isla desapareciendo sola al tocar el
  // cuadro para escribir (que es exactamente cuando sale el teclado).
  //
  // No pude reproducirlo —cuatro intentos, incluido falsear el alto de la
  // pantalla cuadro a cuadro— porque el teclado de iOS no mueve el mismo valor
  // que un navegador de escritorio. Pero el peligro se lee sin reproducirlo, y
  // no hace falta: el recorte sólo tiene que correr cuando algo CAMBIA —el
  // elemento, el tamaño de la pantalla, el tamaño de la isla— y nunca porque sí.
  const vigiaRef = useRef({ obs: null, nodo: null })
  useLayoutEffect(() => {
    const nodo = ref.current
    if (vigiaRef.current.nodo === nodo) return     // nada cambió: no tocar nada
    vigiaRef.current.obs?.disconnect()
    vigiaRef.current = { obs: null, nodo }
    if (!nodo) return
    acomodar()                                     // el elemento es OTRO: recortar
    if (typeof ResizeObserver !== 'undefined') {
      const o = new ResizeObserver(acomodar)
      o.observe(nodo)
      vigiaRef.current.obs = o
    }
  })

  // Rotar el teléfono da vuelta la pantalla sin tocar la isla.
  useLayoutEffect(() => {
    window.addEventListener('resize', acomodar)
    return () => {
      window.removeEventListener('resize', acomodar)
      vigiaRef.current.obs?.disconnect()
    }
  }, [acomodar])

  // 🔴 EL PUNTERO SE AGARRA RECIÉN CUANDO YA ES UN ARRASTRE, NO AL APRETAR.
  //
  // MEDIDO 2026-10-07 en Chrome con un mouse de verdad: hacer clic en la
  // burbuja NO abría la isla. Con el dedo sí, por eso pasó desapercibido.
  //
  // El mecanismo: al apretar se "agarraba" el puntero (setPointerCapture) con
  // el contenedor. Agarrarlo hace que todo lo que siga —el soltar y el clic—
  // vaya al contenedor y no al botón que está debajo del mouse. Registro del
  // clic: pointerdown → BOTÓN, gotpointercapture → contenedor, pointerup →
  // contenedor, click → contenedor. El `onClick` del botón de abrir no corría
  // nunca; lo mismo la X y el parlante de la isla abierta. Con el dedo el
  // navegador ya agarra el puntero con el elemento TOCADO (el botón), por eso
  // ahí andaba.
  //
  // Ahora: al apretar sólo se anota dónde, y el movimiento se escucha desde la
  // VENTANA (le llega aunque el puntero salga de la isla antes de pasar el
  // umbral). Mientras sea un toque nadie agarra nada y el clic cae en el botón.
  // Al pasar el umbral se agarra, para no perder el arrastre si el puntero se
  // va de la ventana.
  const manijaRef = useRef(null)
  const soltarEscuchas = useRef(() => {})

  const alMover = useCallback((e) => {
    const a = arrastreRef.current
    if (!a || e.pointerId !== a.id) return
    const mx = e.clientX - a.x
    const my = e.clientY - a.y
    // Distancia de VERDAD, no la suma de los dos lados.
    if (!arrastroRef.current && Math.hypot(mx, my) < a.umbral) return   // todavía es un toque
    if (!arrastroRef.current) {
      arrastroRef.current = true
      try { manijaRef.current?.setPointerCapture(e.pointerId) } catch { /* el navegador no lo soporta */ }
    }
    setPos(recortar(a.dx + mx, a.dy + my))
  }, [recortar])

  const alSoltar = useCallback((e) => {
    const a = arrastreRef.current
    if (!a || e.pointerId !== a.id) return
    arrastreRef.current = null
    soltarEscuchas.current()
    try { manijaRef.current?.releasePointerCapture(e.pointerId) } catch { /* ídem */ }
    if (arrastroRef.current) {
      elegidaRef.current = posRef.current
      guardar(posRef.current)
    }
  }, [guardar])

  const alApretar = useCallback((e) => {
    // Sólo el botón principal del mouse; el derecho abre el menú del sistema.
    if (e.button != null && e.button !== 0) return
    soltarEscuchas.current()            // un gesto anterior que no terminó bien
    arrastreRef.current = {
      id: e.pointerId,
      x: e.clientX, y: e.clientY, dx: posRef.current.dx, dy: posRef.current.dy,
      // `mouse` es preciso; `touch` y `pen` no. Si el navegador no lo dice,
      // se asume dedo: equivocarse hacia el lado holgado sólo hace que el
      // arrastre arranque un pelo más tarde; hacia el otro, no abre.
      umbral: e.pointerType === 'mouse' ? UMBRAL_MOUSE : UMBRAL_DEDO,
    }
    arrastroRef.current = false
    manijaRef.current = e.currentTarget
    // Arrastrar la ventana no selecciona la página (Nico, 10/12, en Safari:
    // el arrastre que sale de la manija pintaba todo de azul). Vuelve sola
    // al soltar (utils/sinSeleccion.js).
    if (!esEditable(e.target)) cortarSeleccion()
    window.addEventListener('pointermove', alMover)
    window.addEventListener('pointerup', alSoltar)
    window.addEventListener('pointercancel', alSoltar)
    soltarEscuchas.current = () => {
      window.removeEventListener('pointermove', alMover)
      window.removeEventListener('pointerup', alSoltar)
      window.removeEventListener('pointercancel', alSoltar)
      soltarEscuchas.current = () => {}
    }
  }, [alMover, alSoltar])

  // Si la isla se desmonta en medio de un gesto, no dejar escuchas colgadas.
  useLayoutEffect(() => () => soltarEscuchas.current(), [])

  // El clic que viene después de un arrastre no cuenta: si no, soltar la isla
  // encima de su propio botón la abría o la cerraba.
  const alHacerClic = useCallback((e) => {
    if (arrastroRef.current) {
      e.preventDefault()
      e.stopPropagation()
      arrastroRef.current = false
    }
  }, [])

  return {
    ref,
    estilo: (pos.dx || pos.dy) ? { transform: `translate3d(${pos.dx}px, ${pos.dy}px, 0)` } : undefined,
    manija: {
      onPointerDown: alApretar,
      onClickCapture: alHacerClic,
      // Sin esto el navegador se queda con el gesto para scrollear la página y
      // el arrastre no llega nunca en el celular.
      style: { touchAction: 'none' },
    },
  }
}
