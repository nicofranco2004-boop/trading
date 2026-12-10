// Las velas, el volumen y el Squeeze del gráfico (LecturaTecnica.jsx) se
// dibujan como unas pocas figuras —una por color— y no como una pieza por vela
// (utils/velasNitidas caminoDeCajas; Nico, 10/12: el zoom se sentía trabado).
// Esto las vuelve a separar para las pruebas: cada vela con su mecha y su
// cuerpo, en unidades de la hoja del gráfico (W × H), ya pasadas por el
// `transform` de su grupo, como las ve el navegador.

const CAJA = /M(-?[\d.]+) (-?[\d.]+)h(-?[\d.]+)v(-?[\d.]+)h(-?[\d.]+)z/g

/** Los rectángulos de un camino `M x y h ancho v alto h -ancho z`, en sus unidades.
 *  Si sobra algo que no es un rectángulo, falla: la prueba no tiene que leer a medias. */
export function cajasDelCamino(d = '') {
  const out = []
  for (const m of d.matchAll(CAJA)) {
    if (Number(m[5]) !== -Number(m[3])) throw new Error(`Rectángulo que no cierra: ${m[0]}`)
    out.push({ x: Number(m[1]), y: Number(m[2]), ancho: Number(m[3]), alto: Number(m[4]) })
  }
  if (d.replace(CAJA, '') !== '') throw new Error(`El camino tiene algo que no es un rectángulo: ${d.replace(CAJA, '').slice(0, 60)}`)
  return out
}

function nodos(raiz) {
  const out = [], pila = [raiz]
  while (pila.length) {
    const n = pila.shift()
    out.push(n)
    pila.push(...(n.childNodes || []))
  }
  return out
}

const escalaDe = (g) => {
  const t = g.getAttribute?.('transform')
  if (!t) return [1, 1]
  const m = /^scale\((\S+) (\S+)\)$/.exec(t)
  if (!m) throw new Error(`transform inesperado: ${t}`)
  return [Number(m[1]), Number(m[2])]
}

// Las figuras de los grupos marcados con `marca`, con sus cajas en la hoja.
function figuras(raiz, marca) {
  return nodos(raiz).filter(n => n.nodeName === 'G' && n.getAttribute?.(marca) != null).flatMap(g => {
    const [sx, sy] = escalaDe(g)
    return (g.childNodes || []).filter(p => p.nodeName === 'PATH').map(p => ({
      figura: p,
      cajas: cajasDelCamino(p.getAttribute('d')).map(c => ({ x: c.x * sx, y: c.y * sy, ancho: c.ancho * sx, alto: c.alto * sy })),
    }))
  })
}

/** Las velas dibujadas, de izquierda a derecha: { mecha, cuerpo, sube, enCurso, figura }. */
export function velasDibujadas(raiz) {
  const out = []
  for (const { figura, cajas } of figuras(raiz, 'data-velas')) {
    if (cajas.length % 2) throw new Error('Una vela sin su mecha o sin su cuerpo')
    for (let i = 0; i < cajas.length; i += 2) {
      out.push({ mecha: cajas[i], cuerpo: cajas[i + 1], sube: figura.getAttribute('data-sube') != null,
        enCurso: figura.getAttribute('data-en-curso') != null, figura })
    }
  }
  return out.sort((a, b) => a.cuerpo.x - b.cuerpo.x)
}

/** Las barras del volumen (`data-volumen`) o del Squeeze (`data-squeeze`), cada una con su figura. */
export function barrasDibujadas(raiz, marca = 'data-volumen') {
  return figuras(raiz, marca).flatMap(({ figura, cajas }) => cajas.map(c => ({ ...c, figura })))
}
