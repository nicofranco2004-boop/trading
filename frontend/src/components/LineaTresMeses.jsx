// LineaTresMeses — la línea chica de los últimos 3 meses de un activo: verde si
// subió en esos 3 meses, roja si bajó. Sin relleno ni ejes: es para ver la forma
// de un vistazo al lado del precio.
//
// La usan la tabla de «Tu lista» (pages/TuLista.jsx) y los renglones de la lista
// al costado del gráfico (components/ListaDelGrafico.jsx; Nico, 08/12: «la lista
// del costado más viva», mejora 3 del lienzo). Los puntos son los de la lectura
// técnica del servidor (`linea`, en dólares, como todo el análisis técnico), con
// la regla de cuándo hay línea en utils/listaTecnica.lineaVigente. El trazo, en
// utils/listaTecnica.trazoDeLinea.

import { trazoDeLinea } from '../utils/listaTecnica'

/** `linea`: [{ c }] o null. Sin línea, una raya gris (`vacio`) o nada. */
export default function LineaTresMeses({ linea, ancho = 64, alto = 22, vacio = '—', className = '' }) {
  const t = trazoDeLinea(linea, ancho, alto)
  if (!t) return vacio ? <span className={`text-ink-3 ${className}`}>{vacio}</span> : null
  return (
    <svg width={ancho} height={alto} viewBox={`0 0 ${ancho} ${alto}`} aria-hidden="true" className={`block ${className}`}>
      <path d={t.d} fill="none" strokeWidth="1.5" strokeLinejoin="round"
        className={t.sube ? 'stroke-rendi-pos' : 'stroke-rendi-neg'} />
    </svg>
  )
}
