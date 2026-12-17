// clarity — Microsoft Clarity: grabaciones de cómo se recorre el sitio público.
// ════════════════════════════════════════════════════════════════════════════
// Para qué (revisión de la portada, 16/12/2026). Los anuncios de Meta traen
// visitas y ningún registro, y GA4 dice CUÁNTOS se van pero no DÓNDE se traban:
// Clarity graba la visita (clics, desplazamiento, lo que se ve) y deja ver los
// mapas de calor de la portada, el demo y el registro.
//
// Se carga como GA4 y el píxel (analytics.js, metaPixel.js): desde main.jsx, al
// arrancar, sólo en rendi.finance (utils/medicion.js) y nunca en el HTML
// estático que leen los buscadores. A diferencia de esos dos, el ID va por
// variable de entorno: mientras VITE_CLARITY_ID no esté puesta en Vercel, este
// archivo no hace nada y el sitio queda igual que antes. (analytics.js cuenta
// que Vercel no inyectaba bien las VITE_; si Clarity no aparece después de
// ponerla, mirar eso primero.)
//
// QUÉ NO SE GRABA. Una grabación lleva la pantalla entera, así que la regla es
// más estricta que la de Google y Meta (rutasSensibles.js), que sólo mandan la
// dirección:
//   · Con una cuenta de verdad guardada en el navegador (sesionGuardada.js) no
//     se carga. El demo no guarda sesión: muestra la cartera de ejemplo, y ver
//     dónde se traba alguien en el demo es justo lo que se busca.
//   · Si se entra por una dirección que no es limpia (/i/<token>, /verify-email,
//     un parámetro que no está en la lista de permitidos) o desde una página
//     con datos, no se carga.
//   · Si después de cargar aparece una de las dos cosas (la persona entra a su
//     cuenta, o navega a una dirección que no es limpia), se apaga y no vuelve
//     a prender hasta la próxima carga de la página. RouteTracker (App.jsx) lo
//     revisa en cada cambio de dirección.
// Lo que se escribe en los campos (email, contraseña) Clarity lo tapa solo; en
// su panel conviene dejar el enmascarado en «Estricto» o «Equilibrado».

import { seMideAca } from './medicion'
import { referenteConDatos, urlTieneDatosSensibles } from './rutasSensibles'
import { personaGuardada } from './sesionGuardada'

let cargado = false
let apagado = false

function sePuedeGrabar() {
  if (personaGuardada()) return false
  return !urlTieneDatosSensibles(window.location.pathname, window.location.search)
    && !referenteConDatos(document.referrer)
}

/**
 * Carga Clarity. Llamar 1 sola vez al arranque (main.jsx). No-op sin ID, fuera
 * de rendi.finance, con una cuenta guardada o en una dirección que no es limpia.
 * El ID se puede pasar para las pruebas; en el sitio sale de VITE_CLARITY_ID.
 */
export function initClarity(id = import.meta.env.VITE_CLARITY_ID) {
  if (cargado || !id || !seMideAca() || !sePuedeGrabar()) return
  // El fragmento oficial de Clarity, escrito a la vista: deja window.clarity
  // encolando lo que se le pida hasta que baje el script.
  window.clarity = window.clarity || function (...args) {
    (window.clarity.q = window.clarity.q || []).push(args)
  }
  const script = document.createElement('script')
  script.async = true
  script.src = `https://www.clarity.ms/tag/${encodeURIComponent(id)}`
  document.head.appendChild(script)
  cargado = true
}

/** En cada cambio de dirección (RouteTracker): se apaga si ya no se puede grabar. */
export function sincronizarClarity() {
  if (!cargado || apagado || typeof window.clarity !== 'function') return
  if (sePuedeGrabar()) return
  window.clarity('stop')
  apagado = true
}
