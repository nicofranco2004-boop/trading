// useCerrarAlTocarAfuera — un menú o panel abierto se cierra al tocar (o
// clickear) afuera de él, o con Esc.
// ════════════════════════════════════════════════════════════════════════════
// Una sola pieza para los menús del gráfico técnico. Antes cada uno tenía su
// copia: el de Fibonacci/Elliott (BarraGrafico.jsx `BotonConMenu`, en la
// ventana), el desplegable de las velas y la moneda (LecturaTecnica.jsx
// `Desplegable`, en el documento) y el buscador (GraficoTecnico.jsx, en el
// documento, sin Esc). El panel «Indicadores» iba a ser la cuarta (Nico, 08/12:
// «clickeando en el gráfico cuando está abierto el menú de indicadores, se
// debería cerrar»).
//
// Escucha en la VENTANA: el toque llega igual (sube del elemento al documento y
// a la ventana) y es lo que reparte el navegador de las pruebas
// (testing/navegadorMinimo.js), así que «tocar afuera cierra» se puede probar.
// `pointerdown` y no `click`: con el dedo, mouse y lápiz por igual, y antes de
// que el toque haga lo suyo (el gráfico igual recibe el toque: cerrar no lo come).
//
// `adentro`: el ref (o la lista de refs) de lo que NO cierra al tocarlo — el
// menú y el botón que lo abre (si no, tocar el botón lo cerraría y su clic lo
// volvería a abrir). `cerrar`: puede cambiar en cada dibujo, se usa el último.
// `esc: false` para quien ya maneja el Esc por su cuenta.

import { useEffect, useRef } from 'react'

export default function useCerrarAlTocarAfuera(abierto, adentro, cerrar, { esc = true } = {}) {
  const alCerrar = useRef(cerrar)
  alCerrar.current = cerrar
  const zonas = useRef(adentro)
  zonas.current = adentro
  useEffect(() => {
    if (!abierto) return
    const fuera = (e) => {
      const lista = Array.isArray(zonas.current) ? zonas.current : [zonas.current]
      if (lista.some(r => r?.current?.contains?.(e.target))) return
      alCerrar.current()
    }
    const tecla = (e) => { if (e.key === 'Escape') alCerrar.current() }
    window.addEventListener('pointerdown', fuera)
    if (esc) window.addEventListener('keydown', tecla)
    return () => {
      window.removeEventListener('pointerdown', fuera)
      window.removeEventListener('keydown', tecla)
    }
  }, [abierto, esc])
}
