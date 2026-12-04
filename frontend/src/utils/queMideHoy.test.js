// Los dos «hoy» de la app: cada uno dice qué mide (decisión de Nico, 2026-12-03,
// «Camino 1»). Reclamo de origen: la tarjeta «Hoy» decía −0,35 % y «Var. día» de
// la Cartera −0,67 %, sin que ninguna dijera qué medía; y en el celular la columna
// de la Cartera también se llamaba «Hoy».
//
// Acá: la regla del renglón de la tarjeta, y que TODAS las pantallas que muestran
// una de las dos medidas tomen el texto de utils/queMideHoy.js (no una copia).
// Lo que se ve dibujado lo prueban MapaCartera.dia.render.test.jsx,
// Reports.periodRow.render.test.jsx y queMideHoy.render.test.jsx.
import { describe, it, expect } from 'vitest'
import {
  enDolaresDesde, enDolares, EN_DOLARES_DESDE_ANOCHE, EN_DOLARES, VAR_DIA, PAPEL_POR_PAPEL,
  QUE_MIDE_VAR_DIA, QUE_MIDE_EN_DOLARES, HOY_NO_ES_VAR_DIA,
} from './queMideHoy'
import fuenteDashboard from '../pages/Dashboard.jsx?raw'
import fuenteHomeMobile from '../pages/HomeMobile.jsx?raw'
import fuenteReports from '../pages/Reports.jsx?raw'
import fuentePositions from '../pages/Positions.jsx?raw'
import fuentePositionsMobile from '../pages/PositionsMobile.jsx?raw'
import fuenteMapa from '../components/MapaCartera.jsx?raw'

describe('el renglón de la tarjeta del día', () => {
  it('con la foto de anoche de base: «en dólares, desde anoche»', () => {
    expect(enDolaresDesde({ dayDiff: 1, prevDate: '2026-12-02' })).toBe('en dólares, desde anoche')
  })
  it('si faltaron fotos no dice «anoche»: dice desde qué fecha', () => {
    expect(enDolaresDesde({ dayDiff: 3, prevDate: '2026-11-30' })).toBe('en dólares, desde el 30/11')
  })
  it('sin fecha, sólo la moneda', () => {
    expect(enDolaresDesde({ dayDiff: 4 })).toBe(EN_DOLARES)
    expect(enDolaresDesde(null)).toBe(EN_DOLARES)
  })
  it('mirando en pesos el monto está en pesos: dice que la MEDIDA es en dólares', () => {
    expect(enDolaresDesde({ dayDiff: 1, prevDate: '2026-12-02' }, 'ARS')).toBe('medido en dólares, desde anoche')
    expect(enDolaresDesde({ dayDiff: 3, prevDate: '2026-11-30' }, 'ARS')).toBe('medido en dólares, desde el 30/11')
    expect(enDolaresDesde({ dayDiff: 1 }, 'USD')).toBe(EN_DOLARES_DESDE_ANOCHE)
    expect(enDolares('ARS')).toBe('medido en dólares')
    expect(enDolares('USD')).toBe(EN_DOLARES)
  })
  it('las explicaciones nombran a la otra medida con su nombre de pantalla', () => {
    expect(QUE_MIDE_VAR_DIA).toContain('«Hoy» del Dashboard')
    expect(QUE_MIDE_VAR_DIA).toContain('dólar')
    expect(HOY_NO_ES_VAR_DIA).toContain(`«${VAR_DIA}»`)
    // El globo viejo decía «dólar blue»: la tarjeta valúa al MEP.
    expect(QUE_MIDE_EN_DOLARES).toContain('MEP')
    expect(QUE_MIDE_EN_DOLARES).not.toMatch(/blue/i)
  })
})

// Cada pantalla de la lista que se le presentó a Nico, con el texto de este módulo.
const usa = (fuente, ...nombres) => nombres.every(n => new RegExp(`\\b${n}\\b`).test(fuente.replace(/^\s*(\/\/|\*).*$/gm, '')))

describe('todas las pantallas toman el texto del mismo lugar', () => {
  it('«en dólares»: tarjeta «Hoy» del Dashboard, «P&L Día» del celular y «Δ último cierre» de Reportes', () => {
    expect(usa(fuenteDashboard, 'enDolaresDesde', 'QUE_MIDE_EN_DOLARES', 'HOY_NO_ES_VAR_DIA')).toBe(true)
    expect(usa(fuenteHomeMobile, 'enDolaresDesde')).toBe(true)
    expect(usa(fuenteReports, 'enDolares')).toBe(true)
  })
  it('las tres le pasan la moneda en que se mira (en pesos: «medido en dólares»)', () => {
    expect(fuenteDashboard).toMatch(/enDolaresDesde\(dailyVar, currency\)/)
    expect(fuenteHomeMobile).toMatch(/enDolaresDesde\(kpis\.pnlDayMeta, currency\)/)
    // …y en «P&L Día» va como `note` (su renglón gris), no pegado al % del `sub`.
    expect(fuenteHomeMobile).toMatch(/note=\{[^}]*enDolaresDesde\(kpis\.pnlDayMeta/)
    expect(fuenteHomeMobile).not.toMatch(/sub=\{[^\n]*enDolaresDesde/)
    expect(fuenteReports).toMatch(/enDolares\(mon\)/)
  })
  it('el globo del Dashboard ya no dice «dólar blue»', () => {
    expect(fuenteDashboard).not.toMatch(/los movimientos del dólar blue afectan/)
  })
  it('«Var. día»: las dos Carteras, con su explicación', () => {
    expect(usa(fuentePositions, 'VAR_DIA', 'QUE_MIDE_VAR_DIA')).toBe(true)
    expect(usa(fuentePositionsMobile, 'VAR_DIA', 'QUE_MIDE_VAR_DIA')).toBe(true)
    // La columna del celular se llamaba «Hoy», como la tarjeta.
    expect(fuentePositionsMobile).not.toMatch(/\{\s*id:\s*'day',\s*label:\s*'Hoy'\s*\}/)
    expect(fuentePositions).not.toMatch(/>Var\. día</)
  })
  it('«papel por papel»: el renglón del Mapa de tu cartera', () => {
    expect(usa(fuenteMapa, 'PAPEL_POR_PAPEL', 'QUE_MIDE_PAPEL_POR_PAPEL')).toBe(true)
    expect(PAPEL_POR_PAPEL).toBe('papel por papel')
    expect(EN_DOLARES_DESDE_ANOCHE.startsWith(EN_DOLARES)).toBe(true)
  })
})
