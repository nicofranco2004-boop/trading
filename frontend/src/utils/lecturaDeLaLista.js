// La lectura de hoy al lado de cada indicador de la lista del gráfico
// («Indicadores · 3 de 10», components/asset/BarraGrafico.jsx `LeyendaIndicadores`).
// Mejora 1 del lienzo del 08/12 (https://claude.ai/artifact/FHVyLjTbctHgYQSLmfsJcq):
// antes de prender un indicador ya sabés qué marca en este activo.
// ════════════════════════════════════════════════════════════════════════════
// NO hace cuentas: el veredicto y el tono son los de las tarjetas de abajo del
// gráfico (utils/tecnico.js `tarjetas` y `tarjetaBandas`), y los números, los de
// la lectura del servidor que esas tarjetas usan. Acá sólo se elige cuál va con
// cada indicador y se acorta el número a un dato. Si una tarjeta cambia sus
// palabras, la lista las cambia sola.
//
// Sólo con velas diarias o semanales: la lectura es del último CIERRE diario.
// En 1H/4H las medias de la lista son de 200 y 50 VELAS de horas, y poner al
// lado «Bajista · 35 % abajo» del promedio de 200 DÍAS diría otra cosa que la
// línea que se dibuja. Ahí la lista queda como antes, sin lectura.

import { tarjetaBandas, fmtAdx, pct1, fmtVolumen } from './tecnico'

/**
 * { [id de la capa]: { veredicto, dato, tono } } para los indicadores que
 * tienen lectura. `lista`: las tarjetas (lo mismo que se dibuja abajo del
 * gráfico, `conAvisosDeHoy(tarjetas(lectura))`). `lectura`: la del servidor.
 * `puntos`: la serie diaria (para el volumen del último día). `cada`: '1h' o
 * '4h' con velas de horas (entonces no hay lectura).
 */
export function lecturasDeLaLista({ lista = [], lectura = null, puntos = [], cada = null } = {}) {
  if (cada || !lectura?.ruedas) return {}
  const de = (id) => lista.find(t => t.id === id)
  const sinFaltan = (t) => (t && t.veredicto !== 'Faltan datos' ? t : null)
  const out = {}

  const fondo = sinFaltan(de('fondo'))
  if (fondo && lectura.dist_media200 != null) {
    out.s200 = { veredicto: fondo.veredicto, tono: fondo.tono, dato: `${pct1(lectura.dist_media200)} ${lectura.dist_media200 >= 0 ? 'arriba' : 'abajo'}` }
  }
  const corto = sinFaltan(de('corto'))
  if (corto && lectura.dist_media50 != null) {
    out.s50 = { veredicto: corto.veredicto, tono: corto.tono, dato: `${pct1(lectura.dist_media50)} ${lectura.dist_media50 >= 0 ? 'arriba' : 'abajo'}` }
  }
  // La tarjeta de las bandas sólo se arma con la capa prendida (TarjetasPorTema):
  // acá se pide igual, con la misma función, para poder leerla antes de prenderla.
  const bandas = sinFaltan(tarjetaBandas(lectura))
  if (bandas) out.bb = { veredicto: bandas.veredicto, tono: bandas.tono || 'neutro', dato: '' }
  const rsi = sinFaltan(de('rsi'))
  if (rsi && lectura.rsi != null) out.rsi = { veredicto: rsi.veredicto, tono: rsi.tono, dato: String(Math.round(lectura.rsi)) }
  const fuerza = sinFaltan(de('fuerza'))
  if (fuerza) out.fuerza = { veredicto: fuerza.veredicto, tono: fuerza.tono || 'neutro', dato: lectura.adx != null ? fmtAdx(lectura.adx) : '' }

  // El volumen no tiene tarjeta: el del último día que lo trae, como el globo.
  for (let i = puntos.length - 1; i >= 0; i--) {
    if (puntos[i]?.v > 0) {
      out.vol = { veredicto: fmtVolumen(puntos[i].v), tono: 'neutro', dato: 'el último día' }
      break
    }
  }
  return out
}

/** «07/12» de la fecha de la lectura («2026-12-07»), para el renglón de arriba de la lista. */
export function diaDeLaLectura(lectura) {
  const f = lectura?.fecha
  return typeof f === 'string' && f.length >= 10 ? `${f.slice(8, 10)}/${f.slice(5, 7)}` : ''
}

// Qué indicadores se pueden mirar «de prueba» pasando el mouse por la lista
// (se dibujan en el gráfico mientras el mouse está encima, sin prenderlos).
// «Datos al pasar el mouse» no: es el cartel que aparece al pasar por el gráfico.
export const CON_VISTA_PREVIA = new Set(['vol', 's200', 's50', 'bb', 'rsi', 'fuerza', 'eventos', 'marcas', 'prom'])

/** Las capas que dibuja el gráfico con una vista previa encima de lo que elegiste. */
export function verConPrevia(ver, previa) {
  if (!previa || !CON_VISTA_PREVIA.has(previa) || ver?.[previa] === true) return ver
  return { ...ver, [previa]: true }
}
