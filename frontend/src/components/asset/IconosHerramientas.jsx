// IconosHerramientas — los dibujitos de los botones de la barra del gráfico
// técnico como la de TradingView (Nico, 08/12; lienzo FHVyLjTbctHgYQSLmfsJcq).
// ════════════════════════════════════════════════════════════════════════════
// Son PROPIOS (Nico: «mismas herramientas y mismos logos», pero los de
// TradingView son suyos y no se copian): trazos simples de 20 × 20 en el color
// del texto del botón (`currentColor`), así siguen al tema y al estado del
// botón (prendido, apagado, sin datos). Los de los grupos son los del lienzo.
// Los de las herramientas de antes (tendencia, horizontal, canal, Fibonacci,
// Elliott, posición, nota, pincel) siguen en LecturaTecnica.jsx.

// Un ícono de trazos (`d`, un camino SVG). `puntos`: circulitos rellenos
// ([x, y, r]) para las puntas de una línea.
export function Icono({ d, puntos = [], relleno = false, tam = 18 }) {
  return (
    <svg width={tam} height={tam} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} fill={relleno ? 'currentColor' : 'none'} fillOpacity={relleno ? 0.25 : undefined} />
      {puntos.map(([x, y, r = 1.8], k) => <circle key={k} cx={x} cy={y} r={r} fill="currentColor" stroke="none" />)}
    </svg>
  )
}

// Los caminos de cada uno, por el id de su herramienta (o de su grupo).
export const CAMINOS = {
  // Grupos (los del lienzo)
  cursores: { d: 'M10 3v14M3 10h14' },
  lineas: { d: 'M4 16L16 4', puntos: [[4, 16], [16, 4]] },
  fibonacci: { d: 'M3 4h14M3 8h14M3 12h14M3 16h14M5 17L15 3' },
  patrones: { d: 'M2 15L6 6L10 12L14 4L18 13' },
  pronostico: { d: 'M3 3h14v14H3zM3 10h14' },
  formas: { d: 'M3 15c3-8 6 4 9-4s3-6 5-6' },
  textos: { d: 'M4 4h12M10 4v13M7 17h6' },
  iconos: { d: 'M10 2.5a7.5 7.5 0 1 0 0.01 0zM7 12c1.5 2 4.5 2 6 0M7.5 8v1M12.5 8v1' },
  medir: { d: 'M2 13L13 2l5 5L7 18zM5 10l2 2M8 7l2 2M11 4l2 2' },
  zona: { d: 'M8.5 3a5.5 5.5 0 1 0 0.01 0zM12.5 12.5L17 17M6 8.5h5M8.5 6v5' },
  iman: { d: 'M5 3v7a5 5 0 0 0 10 0V3M5 6h3M12 6h3' },
  seguir: { d: 'M3 17l1-4 9-9 3 3-9 9zM12 5l3 3' },
  bloquear: { d: 'M5 9h10v8H5zM7 9V6a3 3 0 0 1 6 0v3' },
  ocultar: { d: 'M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10zM10 7.5a2.5 2.5 0 1 0 0.01 0zM3 17L17 3' },
  borrar: { d: 'M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11' },
  lista: { d: 'M10 3l7 4-7 4-7-4zM3 11l7 4 7-4' },
  favoritas: { d: 'M10 2.5l2.3 4.8 5.2.7-3.8 3.6.9 5.2-4.6-2.5-4.6 2.5.9-5.2L2.5 8l5.2-.7z' },
  // Cursores
  cruz: { d: 'M10 3v14M3 10h14' },
  punto: { d: '', puntos: [[10, 10, 2.6]] },
  flecha_cursor: { d: 'M5 3l10 6.5-4.6 1.2L8.2 15z' },
  goma: { d: 'M3 13.5l7-7 5 5-4.5 4.5H7zM8 16h9M6.5 10l5 5' },
  // Líneas
  rayo: { d: 'M4 16L17 3', puntos: [[4, 16], [10, 9.8]] },
  extendida: { d: 'M2 18L18 2', puntos: [[7, 13], [13, 7]] },
  vertical: { d: 'M10 2v16', puntos: [[10, 10]] },
  regresion: { d: 'M3 15L17 7M3 11L17 3M3 19L17 11' },
  // Fibonacci y Gann
  canal_fib: { d: 'M3 15L17 7M3 12L17 4M3 18L17 10M3 9.5L17 1.5' },
  gann: { d: 'M3 3h14v14H3zM3 17L17 3M3 3l14 14M10 3v14M3 10h14' },
  // Patrones
  hch: { d: 'M2 15L5 9L7.5 12.5L10 4L12.5 12.5L15 9L18 15M4 12.5h12' },
  triangulo: { d: 'M2 4L18 10M2 16L18 10M3 5L5 14L9 7L11 12' },
  abcd: { d: 'M3 15L7 5L12 11L17 3', puntos: [[3, 15, 1.4], [7, 5, 1.4], [12, 11, 1.4], [17, 3, 1.4]] },
  xabcd: { d: 'M2 13L6 4L10 11L14 6L18 15', puntos: [[2, 13, 1.3], [6, 4, 1.3], [10, 11, 1.3], [14, 6, 1.3], [18, 15, 1.3]] },
  // Pronóstico y medición
  rango_fechas: { d: 'M3 4v12M17 4v12M3 10h14M14 7l3 3-3 3M6 7l-3 3 3 3' },
  rango_precios: { d: 'M4 3h12M4 17h12M10 3v14M7 6l3-3 3 3M7 14l3 3 3-3' },
  // Formas
  resaltador: { d: 'M4 16l2.5-1 7.5-7.5-1.5-1.5L5 13.5zM12.5 6l1.5 1.5M11 4.5l4.5 4.5', relleno: true },
  flecha: { d: 'M4 16L16 4M9 4h7v7' },
  rectangulo: { d: 'M3 5h14v10H3z' },
  circulo: { d: 'M10 3a7 7 0 1 0 0.01 0z' },
  // Texto
  texto: { d: 'M4 4h12M10 4v13M7 17h6' },
  etiqueta: { d: 'M2.5 10L7 5h10.5v10H7z', puntos: [[7.5, 10, 1.3]] },
  globo: { d: 'M3 4h14v9H9l-4 3.5V13H3z' },
  bandera: { d: 'M5 18V3M5 4h10l-2.2 3.5L15 11H5' },
}

/** El ícono de una herramienta o un grupo por su id (null si no tiene uno propio acá). */
export function IconoDe({ id, tam = 18 }) {
  const c = CAMINOS[id]
  return c ? <Icono d={c.d} puntos={c.puntos} relleno={c.relleno} tam={tam} /> : null
}
