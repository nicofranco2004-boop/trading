// Torta — el anillo de SVG de los reportes en papel.
// ═══════════════════════════════════════════════════════════════════════════
// Lo dibujan dos papeles: el reporte de la cartera del usuario
// (components/reporte/ReporteCartera) y el informe del período que el asesor le
// manda a cada cliente (pages/ReportPublic). Las porciones llegan ya armadas
// (`agruparPorciones`, utils/porciones) con su `pct` y su `color`, las mismas
// que la leyenda de al lado: la torta no decide nada, sólo dibuja.
//
// SVG a mano y no recharts por la misma razón que la curva del reporte: recharts
// anima al aparecer y mide el contenedor, y en la vista de impresión eso sale
// vacío o a medio dibujar. Y este archivo no importa nada: el informe público se
// carga con la portada, y no puede arrastrar recharts.

export default function Torta({ porciones, tam = 170 }) {
  const c = tam / 2
  const R = c - 2
  const r = R * 0.6
  const suma = porciones.reduce((s, p) => s + p.pct, 0) || 1
  const hueco = porciones.length > 1 ? 0.02 : 0
  let a = -Math.PI / 2
  const punto = (rad, ang) => `${(c + rad * Math.cos(ang)).toFixed(2)} ${(c + rad * Math.sin(ang)).toFixed(2)}`
  return (
    <svg width={tam} height={tam} viewBox={`0 0 ${tam} ${tam}`} style={{ flexShrink: 0 }} aria-hidden="true">
      {porciones.length === 1 ? (
        <circle cx={c} cy={c} r={(R + r) / 2} fill="none" stroke={porciones[0].color} strokeWidth={R - r} />
      ) : porciones.map((p, i) => {
        const barrido = (p.pct / suma) * Math.PI * 2
        const desde = a + hueco / 2
        const hasta = a + barrido - hueco / 2
        a += barrido
        if (!(hasta > desde)) return null
        const grande = hasta - desde > Math.PI ? 1 : 0
        const dPath = `M ${punto(R, desde)} A ${R} ${R} 0 ${grande} 1 ${punto(R, hasta)} L ${punto(r, hasta)} A ${r} ${r} 0 ${grande} 0 ${punto(r, desde)} Z`
        return <path key={i} d={dPath} fill={p.color} />
      })}
    </svg>
  )
}
