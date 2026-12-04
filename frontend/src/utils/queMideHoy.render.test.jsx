// Los dos «hoy», dibujados (decisión de Nico, 2026-12-03, «Camino 1»): la tarjeta
// «Hoy» del Dashboard dice «en dólares, desde anoche», y la columna de la Cartera
// del celular se llama «Var. día» —como en la compu— y no «Hoy», con la
// explicación a un toque. Las reglas del texto: queMideHoy.test.js.
import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../utils/api', () => ({ api: { get: vi.fn(() => new Promise(() => {})), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))

import { VarCell } from '../pages/Dashboard.jsx'
import { PositionsTable } from '../pages/PositionsMobile.jsx'
import { KpiCell } from '../pages/HomeMobile.jsx'
import { enDolaresDesde, VAR_DIA, QUE_MIDE_VAR_DIA } from './queMideHoy'

const texto = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, ' ')
const fmt = (n) => `${n < 0 ? '−' : '+'}US$ ${Math.abs(n)}`

describe('la tarjeta «Hoy» del Dashboard', () => {
  it('debajo del número dice qué mide, entero (sin cortarlo con «…»)', () => {
    const dia = { usd: -60, pct: -0.0035, dayDiff: 1, prevDate: '2026-12-02' }
    const html = renderToStaticMarkup(<VarCell label="Hoy" data={dia} fmtSigned={fmt} note={enDolaresDesde(dia)} />)
    expect(texto(html)).toContain('en dólares, desde anoche')
    // En el celular la tarjeta mide ~165 px: `truncate` lo dejaba en «en dólares, des…».
    const nota = html.match(/<div class="([^"]*)"[^>]*>en dólares, desde anoche<\/div>/)
    expect(nota).toBeTruthy()
    expect(nota[1]).not.toMatch(/\btruncate\b/)
  })
})

describe('«P&L Día» del inicio del celular', () => {
  // Pegado al % («+1,33 % · en dólares, desde anoche») no entraba en la mitad de
  // 375 px: se partía en dos líneas apretadas (`leading-none`) y quedaba pintado
  // del color de la ganancia o la pérdida. Va en su propio renglón, gris.
  const celda = (note) => renderToStaticMarkup(
    <KpiCell label="P&L Día" value="−$60" sub="−0,35 %" subTone="neg" tone="neg" note={note} />)
  it('el % solo en su renglón de color, y qué mide en otro, gris y que puede partirse', () => {
    const html = celda(enDolaresDesde({ dayDiff: 1 }))
    const pct = html.match(/<div class="([^"]*)"[^>]*>−0,35 %<\/div>/)
    expect(pct).toBeTruthy()
    expect(pct[1]).toContain('text-rendi-neg')
    const nota = html.match(/<div class="([^"]*)"[^>]*>en dólares, desde anoche<\/div>/)
    expect(nota).toBeTruthy()
    expect(nota[1]).toContain('text-ink-3')
    expect(nota[1]).not.toMatch(/leading-none|truncate|text-rendi-/)
  })
  it('sin nota, no agrega renglón', () => {
    expect(celda(null)).not.toContain('text-ink-3')
  })
})

describe('la tarjeta «Hoy» mirando en pesos', () => {
  it('dice «medido en dólares»: el monto está en pesos', () => {
    const dia = { usd: -60, pct: -0.0035, dayDiff: 1, prevDate: '2026-12-02' }
    const html = renderToStaticMarkup(<VarCell label="Hoy" data={dia} fmtSigned={fmt} note={enDolaresDesde(dia, 'ARS')} />)
    expect(texto(html)).toContain('medido en dólares, desde anoche')
  })
})

describe('la columna de la Cartera del celular', () => {
  const cabecera = () => renderToStaticMarkup(<MemoryRouter><PositionsTable>{null}</PositionsTable></MemoryRouter>)
  it('se llama «Var. día», como en la compu, y no «Hoy» como la tarjeta', () => {
    const t = texto(cabecera())
    expect(t).toContain(VAR_DIA)
    expect(t).not.toMatch(/\bHoy\b/)
  })
  it('el rótulo se puede tocar para leer qué mide (el globo de la compu no existe en el dedo)', () => {
    const html = cabecera()
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*>[\s\S]*?Var\. día/)
    // Cerrada, la explicación no ocupa lugar.
    expect(html).not.toContain(QUE_MIDE_VAR_DIA)
  })
})
