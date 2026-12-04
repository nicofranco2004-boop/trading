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
