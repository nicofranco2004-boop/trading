// TourNovedades — el paseo que presenta la voz, el micrófono, la isla, Alertas
// y el tema. El mecanismo es Tour.jsx (el mismo del de Análisis técnico); acá
// van sólo sus pasos (pasos.js), dónde se guarda que ya lo vio y dónde no va.
//
// ⚠️ SUBIR LA VERSIÓN DE `vioNovedades` (utils/catalogoDelAlmacen.js) ES LA
// ÚNICA FORMA DE QUE UNA NOVEDAD LLEGUE A QUIEN YA VIO EL TUTORIAL. El
// almacenamiento guarda un sí/no, no qué pasos vio, así que con la clave vieja
// un paso nuevo sólo lo verían los usuarios nuevos — o sea, exactamente los que
// no lo necesitan. El costo es que todos vuelven a ver el tutorial entero una
// vez. Se sube SÓLO cuando se agrega algo que vale ese costo; v2 = el modo claro.

import Tour from './Tour'
import { PASOS } from './pasos'
import { CATALOGO } from '../../utils/catalogoDelAlmacen'
import { recienConfigurado } from '../../utils/bienvenidaObligatoria'
import { ocultoEnElDemo } from '../../utils/demo'

// Nunca en las pantallas que piden la pantalla entera (login, alta de cuenta,
// la primera lectura). Tampoco en la sección «Gráfico» (/grafico): su capa tapa
// el menú, la barra de arriba y la burbuja de Mervall-E, que son lo que el
// paseo señala; se veía el primer cartel apuntando a una burbuja escondida
// (visto en el navegador el 09/12/2026). Le toca al volver a Rendi.
// Y no en la misma visita en que terminó la bienvenida obligatoria: aterriza en
// el inicio con la lista de primeros pasos y ya tuvo bastante; le toca la
// próxima vez que entre (utils/bienvenidaObligatoria.js).
const PANTALLA_ENTERA = /^\/(login|registro|onboarding|bienvenida|claim|verify-email|reset-password)/
const TAPA_EL_MENU = /^\/grafico\/?$/
export const dondeVaNovedades = (pathname) => !PANTALLA_ENTERA.test(pathname) && !TAPA_EL_MENU.test(pathname) && !recienConfigurado()

export default function TourNovedades() {
  // En el demo no: tapa la pantalla entera, «Crear cuenta» incluido, a quien
  // vino a mirar una cartera de ejemplo (utils/demo.js, ocultoEnElDemo).
  if (ocultoEnElDemo('tour-novedades')) return null
  return (
    <Tour id="novedades" pasos={PASOS} entrada={CATALOGO.vioNovedades} etiqueta="Novedades"
      cuando={dondeVaNovedades} />
  )
}
