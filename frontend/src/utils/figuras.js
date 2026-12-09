// figuras — las herramientas de dibujo de la barra como la de TradingView
// (Nico, 08/12: «la misma barra lateral que TradingView, mismas herramientas»;
// lienzo FHVyLjTbctHgYQSLmfsJcq, «Todo el lienzo»).
// ════════════════════════════════════════════════════════════════════════════
// La lista ÚNICA de los dibujos que se sumaron ese día: cómo se llama cada uno,
// qué hace (el renglón del menú), cuántos toques lleva, qué se dice en cada
// toque y qué se dice con uno elegido. La barra (LecturaTecnica `botones`), el
// toque (`tocar`), la validación de lo guardado (utils/dibujos.dibujoValido), el
// dibujo en pantalla (CapaDibujos.jsx) y el servidor (main._FIGURAS_DE_DOS…, la
// misma lista) leen de acá. Los de antes (tendencia, horizontal, Fibonacci,
// Elliott, canal, pincel, nota, posición) siguen con su código propio.
//
// Cómo se guarda cada uno (los puntos, como siempre: día y precio, utils/dibujos):
//   · `toques: 2` → a y b (el rayo y la línea extendida, el canal de regresión,
//     la caja de Gann, los rangos, la flecha, el rectángulo, el círculo: centro
//     y borde; el globo: a dónde apunta y dónde va el texto);
//   · `toques: 1` → a (la vertical, el texto, la etiqueta de precio, la bandera
//     y el ícono, con su `simbolo`);
//   · `lista: n` → `puntos`, exactamente n (los patrones);
//   · el canal de Fibonacci, como el canal: a, b y su `ancho`;
//   · el resaltador, como el pincel: un trazo (`puntos`).
// `escribe`: después de los toques se escribe un texto (el texto y el globo),
// como la nota: es lo que ESCRIBISTE y tiene su regla de privacidad (ver CON_TEXTO).

import { aEje, precioEnLaRecta } from './escalaPrecio'

/** Todas, en el orden de sus menús. */
export const FIGURAS = {
  // ── Líneas ────────────────────────────────────────────────────────────
  rayo: {
    nombre: 'Rayo', toques: 2, escala: true,
    detalle: 'Arranca en un punto y sigue hasta el borde, en la dirección del segundo: para ver hasta dónde llega una tendencia.',
    pasos: ['Rayo: tocá dónde arranca.', 'Ahora tocá un segundo punto: la línea sigue en esa dirección hasta el borde.'],
    elegido: ['Rayo seleccionado. Arrastralo para moverlo, o arrastrá una punta para cambiarle la dirección.', 'Borrar este rayo'],
  },
  extendida: {
    nombre: 'Línea extendida', toques: 2, escala: true,
    detalle: 'Pasa por dos puntos y sigue de borde a borde, para los dos lados.',
    pasos: ['Línea extendida: tocá un punto por donde pasa.', 'Ahora tocá otro punto: la línea sigue de borde a borde.'],
    elegido: ['Línea extendida seleccionada. Arrastrala para moverla, o arrastrá una punta para inclinarla.', 'Borrar esta línea'],
  },
  vertical: {
    nombre: 'Línea vertical', toques: 1,
    detalle: 'Marca un día: un balance, un anuncio, una fecha que querés tener a la vista.',
    pasos: ['Tocá el día que querés marcar.'],
    elegido: ['Línea vertical seleccionada. Arrastrala para cambiarla de día.', 'Borrar esta línea'],
  },
  regresion: {
    nombre: 'Canal de regresión', toques: 2,
    detalle: 'Rendi traza la recta que mejor sigue los cierres entre dos días y su franja de siempre: dos desvíos para cada lado.',
    pasos: ['Canal de regresión: tocá el primer día.', 'Ahora tocá el último día: Rendi calcula la recta con los cierres del medio.'],
    elegido: ['Canal de regresión seleccionado. Arrastrá una punta para cambiar los días que mide, o todo para moverlo.', 'Borrar este canal'],
  },
  // ── Fibonacci y Gann ──────────────────────────────────────────────────
  canal_fib: {
    nombre: 'Canal de Fibonacci', toques: 3, escala: true, ancho: true,
    detalle: 'Como el canal paralelo, con líneas en los niveles de Fibonacci (23,6 %, 38,2 %, 50 %, 61,8 %…) y uno más afuera (161,8 %).',
    pasos: ['Canal de Fibonacci: tocá donde empieza la línea de base.', 'Ahora tocá donde termina esa línea.',
      'Ahora tocá a qué altura va el 100 %: el ancho del canal.'],
    elegido: ['Canal de Fibonacci seleccionado. Arrastralo para moverlo, una punta para corregir la base, o el 100 % para ensancharlo.', 'Borrar este canal'],
  },
  gann: {
    nombre: 'Caja de Gann', toques: 2,
    detalle: 'Un rectángulo entre dos puntos dividido en cuartos y en los niveles de Fibonacci, con sus dos diagonales: mide tiempo y precio a la vez.',
    pasos: ['Caja de Gann: tocá una esquina.', 'Ahora tocá la esquina opuesta.'],
    elegido: ['Caja de Gann seleccionada. Arrastrala para moverla, o arrastrá una esquina para cambiarle el tamaño.', 'Borrar esta caja'],
  },
  // ── Patrones ──────────────────────────────────────────────────────────
  hch: {
    nombre: 'Hombro-cabeza-hombro', lista: 7, etiquetas: ['', 'Hombro', '', 'Cabeza', '', 'Hombro', ''],
    detalle: 'Siete toques: el arranque, el hombro izquierdo, el cuello, la cabeza, el cuello otra vez, el hombro derecho y el final. Rendi dibuja la línea del cuello.',
    pasos: ['Hombro-cabeza-hombro: tocá dónde arranca.', 'Ahora la punta del hombro izquierdo.', 'Ahora el primer pozo (o pico, si es invertido): la línea del cuello.',
      'Ahora la punta de la cabeza.', 'Ahora el segundo punto de la línea del cuello.', 'Ahora la punta del hombro derecho.', 'Y por último, dónde termina.'],
    elegido: ['Hombro-cabeza-hombro seleccionado. Arrastralo para moverlo, o arrastrá un punto para corregirlo.', 'Borrar este patrón'],
  },
  // El triángulo de ruptura (Nico, 08/12: «lo hago a mano porque en
  // TradingView no está»): dos líneas que se van cerrando (una bajista y una
  // alcista, o un soporte y una bajista); el precio rebota adentro hasta que
  // rompe para un lado. Rendi alarga las dos hasta donde se juntan, cuenta los
  // rebotes y marca la ruptura (`analizarTriangulo`).
  triangulo: {
    nombre: 'Triángulo', lista: 4, etiquetas: ['', '', '', ''], escala: true,
    detalle: 'Dos líneas que se van cerrando (dos toques cada una): Rendi las alarga hasta donde se juntan, cuenta los rebotes y marca si rompió para arriba o para abajo.',
    pasos: ['Triángulo: tocá dos puntos de una de las líneas (por ejemplo, dos máximos que van bajando).', 'Ahora el segundo punto de esa línea.',
      'Ahora dos puntos de la otra línea (dos mínimos que van subiendo, o un soporte).', 'Y por último, el segundo punto de la otra línea.'],
    elegido: ['Triángulo seleccionado. Arrastralo para moverlo, o arrastrá un punto para corregir una línea.', 'Borrar este triángulo'],
  },
  abcd: {
    nombre: 'Patrón ABCD', lista: 4, etiquetas: ['A', 'B', 'C', 'D'],
    detalle: 'Cuatro toques (A, B, C y D): Rendi muestra cuánto retrocede y cuánto se extiende cada tramo respecto del anterior.',
    pasos: ['Patrón ABCD: tocá el punto A.', 'Ahora el punto B.', 'Ahora el punto C.', 'Y por último el punto D.'],
    elegido: ['Patrón ABCD seleccionado. Arrastralo para moverlo, o arrastrá un punto para corregirlo.', 'Borrar este patrón'],
  },
  xabcd: {
    nombre: 'Patrón XABCD', lista: 5, etiquetas: ['X', 'A', 'B', 'C', 'D'],
    detalle: 'Cinco toques (X, A, B, C y D), el de los patrones armónicos: Rendi muestra la proporción de cada tramo.',
    pasos: ['Patrón XABCD: tocá el punto X.', 'Ahora el punto A.', 'Ahora el punto B.', 'Ahora el punto C.', 'Y por último el punto D.'],
    elegido: ['Patrón XABCD seleccionado. Arrastralo para moverlo, o arrastrá un punto para corregirlo.', 'Borrar este patrón'],
  },
  // ── Pronóstico y medición ─────────────────────────────────────────────
  rango_fechas: {
    nombre: 'Rango de fechas', toques: 2,
    detalle: 'Cuántas velas y cuántos días hay entre dos puntos. Queda dibujado.',
    pasos: ['Rango de fechas: tocá dónde empieza.', 'Ahora tocá dónde termina.'],
    elegido: ['Rango de fechas seleccionado. Arrastralo para moverlo, o arrastrá una punta para corregirlo.', 'Borrar este rango'],
  },
  rango_precios: {
    nombre: 'Rango de precios', toques: 2,
    detalle: 'Cuánto hay entre dos precios, en plata y en porcentaje. Queda dibujado.',
    pasos: ['Rango de precios: tocá el primer precio.', 'Ahora tocá el segundo.'],
    elegido: ['Rango de precios seleccionado. Arrastralo para moverlo, o arrastrá una punta para corregirlo.', 'Borrar este rango'],
  },
  // ── Formas ────────────────────────────────────────────────────────────
  resaltador: {
    nombre: 'Resaltador', trazo: true,
    detalle: 'Un trazo grueso y transparente, para pintar una zona como con un marcador.',
    pasos: ['Pintá con el mouse apretado (en el celular, con el dedo). Podés hacer varios trazos; Esc o «Listo» para terminar.'],
    elegido: ['Trazo del resaltador seleccionado. Arrastralo para moverlo.', 'Borrar este trazo'],
  },
  flecha: {
    nombre: 'Flecha', toques: 2,
    detalle: 'De un punto a otro, con la punta en el segundo.',
    pasos: ['Flecha: tocá dónde arranca.', 'Ahora tocá a dónde apunta.'],
    elegido: ['Flecha seleccionada. Arrastrala para moverla, o arrastrá una punta para corregirla.', 'Borrar esta flecha'],
  },
  rectangulo: {
    nombre: 'Rectángulo', toques: 2,
    detalle: 'Dos esquinas: para marcar una zona de precios entre dos fechas.',
    pasos: ['Rectángulo: tocá una esquina.', 'Ahora tocá la esquina opuesta.'],
    elegido: ['Rectángulo seleccionado. Arrastralo para moverlo, o arrastrá una esquina para cambiarle el tamaño.', 'Borrar este rectángulo'],
  },
  circulo: {
    nombre: 'Círculo', toques: 2,
    detalle: 'Tocá el centro y después hasta dónde llega.',
    pasos: ['Círculo: tocá el centro.', 'Ahora tocá hasta dónde llega el borde.'],
    elegido: ['Círculo seleccionado. Arrastralo para moverlo, o arrastrá el borde para agrandarlo.', 'Borrar este círculo'],
  },
  // ── Texto ─────────────────────────────────────────────────────────────
  texto: {
    nombre: 'Texto', toques: 1, escribe: true,
    detalle: 'Un texto escrito sobre el gráfico, como un cartel. Sólo lo ves vos.',
    pasos: ['Tocá dónde va el texto.'],
    elegido: ['Texto seleccionado. Arrastralo para moverlo o corregí lo que dice.', 'Borrar este texto'],
  },
  etiqueta: {
    nombre: 'Etiqueta de precio', toques: 1,
    detalle: 'Un cartelito con el precio de ese punto.',
    pasos: ['Tocá el precio que querés marcar.'],
    elegido: ['Etiqueta de precio seleccionada. Arrastrala para cambiarle el precio.', 'Borrar esta etiqueta'],
  },
  globo: {
    nombre: 'Globo de texto', toques: 2, escribe: true,
    detalle: 'Un texto con una colita que apunta a un punto del gráfico. Sólo lo ves vos.',
    pasos: ['Globo de texto: tocá a qué punto apunta.', 'Ahora tocá dónde va el globo.'],
    elegido: ['Globo de texto seleccionado. Arrastralo para moverlo o corregí lo que dice.', 'Borrar este globo'],
  },
  bandera: {
    nombre: 'Bandera', toques: 1,
    detalle: 'Una banderita para marcar un punto.',
    pasos: ['Tocá dónde va la bandera.'],
    elegido: ['Bandera seleccionada. Arrastrala para moverla.', 'Borrar esta bandera'],
  },
  // ── Íconos ───────────────────────────────────────────────────────────
  icono: {
    nombre: 'Ícono', toques: 1,
    detalle: 'Un emoji, una flecha o una forma en un punto del gráfico.',
    pasos: ['Tocá dónde va el ícono.'],
    elegido: ['Ícono seleccionado. Arrastralo para moverlo.', 'Borrar este ícono'],
  },
}

/** Los íconos que se pueden poner (la misma lista que el servidor, main._SIMBOLOS).
 *  Los emojis van con sus colores; las flechas y formas, en el color del dibujo. */
export const SIMBOLOS = [
  { id: 'cohete', glifo: '🚀', nombre: 'Cohete', emoji: true },
  { id: 'fuego', glifo: '🔥', nombre: 'Fuego', emoji: true },
  { id: 'plata', glifo: '💰', nombre: 'Bolsa de plata', emoji: true },
  { id: 'sube', glifo: '📈', nombre: 'Sube', emoji: true },
  { id: 'baja', glifo: '📉', nombre: 'Baja', emoji: true },
  { id: 'atencion', glifo: '⚠️', nombre: 'Atención', emoji: true },
  { id: 'bien', glifo: '👍', nombre: 'Bien', emoji: true },
  { id: 'mal', glifo: '👎', nombre: 'Mal', emoji: true },
  { id: 'estrella', glifo: '⭐', nombre: 'Estrella', emoji: true },
  { id: 'ojo', glifo: '👀', nombre: 'Ojo', emoji: true },
  { id: 'objetivo', glifo: '🎯', nombre: 'Objetivo', emoji: true },
  { id: 'diamante', glifo: '💎', nombre: 'Diamante', emoji: true },
  { id: 'flecha_arriba', glifo: '↑', nombre: 'Flecha para arriba' },
  { id: 'flecha_abajo', glifo: '↓', nombre: 'Flecha para abajo' },
  { id: 'flecha_derecha', glifo: '→', nombre: 'Flecha a la derecha' },
  { id: 'flecha_izquierda', glifo: '←', nombre: 'Flecha a la izquierda' },
  { id: 'circulo', glifo: '●', nombre: 'Círculo' },
  { id: 'cuadrado', glifo: '■', nombre: 'Cuadrado' },
  { id: 'triangulo_arriba', glifo: '▲', nombre: 'Triángulo para arriba' },
  { id: 'triangulo_abajo', glifo: '▼', nombre: 'Triángulo para abajo' },
]
export const simboloDe = (id) => SIMBOLOS.find(s => s.id === id) || null

/** Los que llevan lo que ESCRIBISTE: mirando la cuenta de un cliente (asesor)
 *  no se ven ni se tocan, y no van en la imagen para compartir (como las notas
 *  desde el 30/10). La misma lista que el servidor (main._CON_TEXTO). */
export const CON_TEXTO = ['nota', 'texto', 'globo']

/** Los tipos que esta pantalla sabe dibujar. Va con cada guardado (`tipos`):
 *  lo guardado de un tipo que no está acá (de una versión más nueva) el
 *  servidor lo deja como estaba. */
export const TIPOS_QUE_CONOCE = ['tendencia', 'horizontal', 'fibonacci', 'extension', 'elliott', 'canal', 'pincel', 'nota', 'posicion',
  ...Object.keys(FIGURAS)]

/** Los niveles del canal de Fibonacci (en veces su ancho): el 0 y el 100 % son sus bordes. */
export const NIVELES_CANAL_FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618]
/** Dónde se corta la caja de Gann (en las dos direcciones): cuartos y Fibonacci. */
export const CORTES_GANN = [0.25, 0.382, 0.5, 0.618, 0.75]

/** Cuántos toques lleva una herramienta antes de quedar dibujada (o de
 *  escribir su texto). El canal de Fibonacci, como el canal, tres. */
export const toquesDe = (tipo) => FIGURAS[tipo]?.lista || FIGURAS[tipo]?.toques || 0

/** Lo que se dice mientras se dibuja, por cuántos toques van. */
export function pasoDe(tipo, hechos) {
  const pasos = FIGURAS[tipo]?.pasos || []
  return pasos[Math.min(hechos, pasos.length - 1)] || ''
}

/**
 * La recta de regresión de los cierres (`cierres`: [{ k, c }], el lugar y el
 * cierre de cada vela entre los dos días), la que hace mínima la suma de los
 * cuadrados de lo que se aparta cada cierre (mínimos cuadrados), y cuánto se
 * aparta en promedio (`desvio`: el desvío estándar de esas distancias). null
 * con menos de dos cierres.
 */
export function regresion(cierres) {
  const ps = cierres.filter(p => Number.isFinite(p.k) && p.c > 0)
  const n = ps.length
  if (n < 2) return null
  const mk = ps.reduce((s, p) => s + p.k, 0) / n
  const mc = ps.reduce((s, p) => s + p.c, 0) / n
  let num = 0, den = 0
  for (const p of ps) { num += (p.k - mk) * (p.c - mc); den += (p.k - mk) ** 2 }
  const pendiente = den ? num / den : 0
  const en = (k) => mc + pendiente * (k - mk)
  const desvio = Math.sqrt(ps.reduce((s, p) => s + (p.c - en(p.k)) ** 2, 0) / n)
  return { en, pendiente, desvio }
}

// ── El triángulo de ruptura ──────────────────────────────────────────────
// Cuánto de la altura del triángulo (en ese lugar) cuenta como «tocó la
// línea»: la vela llegó hasta ahí sin cerrar del otro lado.
export const TOLERANCIA_DEL_TOQUE = 0.1
// Una línea es «plana» (un soporte o una resistencia) si en lo que dibujaste
// se mueve menos que esto de la altura del triángulo al principio.
const PLANA = 0.2
// Más lejos que esto (en veces lo que mide de ancho lo dibujado), las dos
// líneas son casi paralelas: no se dice dónde se juntan.
const VERTICE_LEJOS = 3

const NOMBRE_DEL_TRIANGULO = {
  simetrico: 'Triángulo simétrico', ascendente: 'Triángulo ascendente', descendente: 'Triángulo descendente',
  cuna_sube: 'Cuña ascendente', cuna_baja: 'Cuña descendente', se_abre: 'Triángulo que se abre', paralelas: 'Líneas casi paralelas',
}

/**
 * La forma de un triángulo de ruptura, sin velas (Nico, 08/12). `puntos`: los
 * cuatro toques { k, precio } (los dos primeros, una línea; los otros dos, la
 * otra); `escala`: en la que se dibujó (las líneas son rectas en ella, como
 * la tendencia). null si falta algo para que sean dos líneas.
 *   · `techo` y `piso`: [a, b], los dos puntos de cada línea (cuál es cuál
 *     lo dice cuál pasa más arriba en el medio de lo dibujado);
 *   · `techoEn(k)` / `pisoEn(k)`: el precio de cada línea en el lugar k;
 *   · `kIni` / `kUlt`: el primer y el último toque;
 *   · `vertice`: { k, precio } donde se juntan, si es para adelante y no tan
 *     lejos que sean casi paralelas; si no, null;
 *   · `tipo` y `nombre`: simétrico (techo que baja y piso que sube),
 *     ascendente (techo plano, piso que sube), descendente (piso plano, techo
 *     que baja), cuña (las dos para el mismo lado), que se abre, o casi paralelas.
 */
export function formaDelTriangulo(puntos, escala) {
  if (!Array.isArray(puntos) || puntos.length !== 4) return null
  if (puntos.some(p => !p || !Number.isFinite(p.k) || !(p.precio > 0))) return null
  const [a1, b1, a2, b2] = puntos
  if (a1.k === b1.k || a2.k === b2.k) return null
  const kIni = Math.min(...puntos.map(p => p.k))
  const kUlt = Math.max(...puntos.map(p => p.k))
  const medio = (kIni + kUlt) / 2
  const primeraArriba = precioEnLaRecta(a1, b1, medio, escala) >= precioEnLaRecta(a2, b2, medio, escala)
  const techo = primeraArriba ? [a1, b1] : [a2, b2]
  const piso = primeraArriba ? [a2, b2] : [a1, b1]
  const techoEn = (k) => precioEnLaRecta(techo[0], techo[1], k, escala)
  const pisoEn = (k) => precioEnLaRecta(piso[0], piso[1], k, escala)
  // En el eje del gráfico (lineal o logarítmico) cada una es una recta: su
  // pendiente, por lugar, y la altura entre las dos en el primer toque.
  const u = (f, k) => aEje(f(k), escala)
  const mT = u(techoEn, kIni + 1) - u(techoEn, kIni)
  const mP = u(pisoEn, kIni + 1) - u(pisoEn, kIni)
  const altura0 = u(techoEn, kIni) - u(pisoEn, kIni)
  let vertice = null
  if (mT !== mP) {
    const kv = kIni + altura0 / (mP - mT)
    if (kv > kUlt && kv - kUlt <= VERTICE_LEJOS * Math.max(1, kUlt - kIni)) vertice = { k: kv, precio: techoEn(kv) }
  }
  const plana = (m) => Math.abs((m * (kUlt - kIni)) / (Math.abs(altura0) || 1)) < PLANA
  let tipo
  if (!vertice) tipo = mT > mP ? 'se_abre' : 'paralelas'
  else if (plana(mT) && !plana(mP)) tipo = 'ascendente'
  else if (plana(mP) && !plana(mT)) tipo = 'descendente'
  else if (mT < 0 && mP > 0) tipo = 'simetrico'
  else tipo = mT > 0 ? 'cuna_sube' : 'cuna_baja'
  return { techo, piso, techoEn, pisoEn, kIni, kUlt, vertice, tipo, nombre: NOMBRE_DEL_TRIANGULO[tipo] }
}

/**
 * Lo que dice un triángulo de ruptura con las velas: su forma
 * (`formaDelTriangulo`) y además, vela por vela desde el primer toque:
 *   · `toques`: { techo: [k…], piso: [k…] }, dónde el precio llegó a cada
 *     línea sin cerrar del otro lado (velas seguidas tocando = una vez; la
 *     vela que cuenta es la que más se acercó). Hasta la ruptura, o hasta la
 *     última vela, o hasta el vértice;
 *   · `ruptura`: { k, precio, lado: 'arriba' | 'abajo', enCurso }, la primera
 *     vela después del último toque tuyo que CIERRA afuera, antes del
 *     vértice; `enCurso`: la vela todavía no cerró (la de hoy, con el mercado
 *     abierto). null si no rompió;
 *   · `faltan`: cuántas velas faltan para el vértice desde la última (null
 *     sin vértice); `sinRomper`: llegó al vértice sin romper.
 * `vela(k)`: la vela del lugar k ({ h, l, c, enCurso }) o nada; `ultimo`: el
 * lugar de la última vela que hay.
 */
export function analizarTriangulo(puntos, vela, ultimo, escala) {
  const forma = formaDelTriangulo(puntos, escala)
  if (!forma) return null
  const { techoEn, pisoEn, kIni, kUlt, vertice } = forma
  const hasta = Math.min(ultimo, vertice ? Math.floor(vertice.k) : ultimo)
  const toques = { techo: [], piso: [] }
  // El toque que se está contando en cada línea: { k, distancia }.
  const abiertos = { techo: null, piso: null }
  const cerrar = (lado) => { if (abiertos[lado]) toques[lado].push(abiertos[lado].k); abiertos[lado] = null }
  let ruptura = null
  for (let k = Math.ceil(kIni); k <= hasta; k++) {
    const v = vela(k)
    if (!v || !(v.c > 0)) { cerrar('techo'); cerrar('piso'); continue }
    const T = techoEn(k), P = pisoEn(k)
    if (k > kUlt && (v.c > T || v.c < P)) {
      ruptura = { k, precio: v.c, lado: v.c > T ? 'arriba' : 'abajo', enCurso: !!v.enCurso }
      break
    }
    const tol = Math.max(0, T - P) * TOLERANCIA_DEL_TOQUE
    const h = v.h > 0 ? v.h : v.c, l = v.l > 0 ? v.l : v.c
    for (const [lado, toca, distancia] of [['techo', h >= T - tol && v.c <= T, Math.abs(T - h)], ['piso', l <= P + tol && v.c >= P, Math.abs(l - P)]]) {
      if (!toca) { cerrar(lado); continue }
      if (!abiertos[lado] || distancia < abiertos[lado].distancia) abiertos[lado] = { k, distancia }
    }
  }
  cerrar('techo'); cerrar('piso')
  return {
    ...forma, toques, ruptura,
    faltan: vertice ? Math.ceil(vertice.k - ultimo) : null,
    sinRomper: !ruptura && !!vertice && ultimo >= vertice.k,
  }
}

/**
 * Lo que se dice de un triángulo ya analizado (`analizarTriangulo`), en dos
 * renglones: `titulo` (qué es y cuántas veces tocó cada línea) y `estado`
 * (si rompió, para dónde y cuándo; si no, cuánto le falta para cerrarse).
 * `unidad`: 'ruedas', 'semanas' o 'velas'; `fechaDe(k)`: el día (o el día y
 * la hora) de la vela del lugar k, ya escrito.
 */
export function textosDelTriangulo(t, unidad, fechaDe) {
  const veces = (n) => `${n} ${n === 1 ? 'toque' : 'toques'}`
  const titulo = `${t.nombre} · ${veces(t.toques.techo.length)} arriba, ${veces(t.toques.piso.length)} abajo`
  const unidadDe = (n) => (n === 1 ? unidad.slice(0, -1) : unidad)
  let estado
  if (t.ruptura) {
    estado = t.ruptura.enCurso
      ? `Está rompiendo para ${t.ruptura.lado}: falta que cierre la vela`
      : `Rompió para ${t.ruptura.lado} el ${fechaDe(t.ruptura.k)}`
  } else if (t.sinRomper) estado = 'Llegó a la punta sin romper'
  else if (t.vertice) estado = `Todavía adentro · se cierra en ${t.faltan} ${unidadDe(t.faltan)}`
  else estado = 'Todavía adentro'
  return { titulo, estado }
}

/** Lo que mide un rango de precios: la diferencia y cuánto es de la primera. */
export function cuentasDeRangoDePrecios(a, b) {
  const diferencia = b.precio - a.precio
  return { diferencia, pct: a.precio > 0 ? (diferencia / a.precio) * 100 : null }
}

/** Cuánto es una proporción de un patrón, como la escribe TradingView (0,618). */
export const proporcion = (x) => (Number.isFinite(x) ? x.toLocaleString('es-AR', { maximumFractionDigits: 3 }) : '')
