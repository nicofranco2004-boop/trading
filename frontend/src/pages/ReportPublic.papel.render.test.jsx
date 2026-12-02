import { describe, it, expect } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PapelDelInforme } from './ReportPublic'

// El papel del informe del período que el asesor le manda a cada cliente.
//
// Un informe se CONGELA al generarse: los que ya están en el WhatsApp de los
// clientes son v1 y nadie los va a regenerar. La v2 (dic 2026) suma tortas y el
// S&P 500; un v1 tiene que seguir saliendo como salía.
//
// `informe-v1.html` es lo que dibujaba el papel ANTES de la v2 (el código de
// origin/main, con el papel apenas separado de la carga), para el informe de
// `informe-v1.json`. Si esta prueba se pone roja, un informe ya mandado cambió.

const fixture = (nombre) => readFileSync(fileURLToPath(new URL(`./__fixtures__/${nombre}`, import.meta.url)), 'utf8')
const dibujar = (r) => renderToStaticMarkup(h(PapelDelInforme, { r }))
const texto = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ')

describe('informe v1 (ya mandado)', () => {
  const v1 = JSON.parse(fixture('informe-v1.json'))

  it('se dibuja exactamente como antes de la v2', () => {
    expect(dibujar(v1) + '\n').toBe(fixture('informe-v1.html'))
  })

  it('no inventa secciones de la v2', () => {
    const t = texto(dibujar(v1))
    expect(t).not.toMatch(/S&P 500/)
    expect(t).not.toMatch(/Cómo está repartida/)
    expect(t).toMatch(/Suba del dólar MEP en el período/)
  })

  it('un v1 con lo mínimo no rompe', () => {
    const t = texto(dibujar({ v: 1, branding: { name: 'Ana' }, client_label: 'Juan', period: { start: '2026-07-01', end: '2026-07-31' } }))
    expect(t).toMatch(/Informe de cartera/)
    expect(t).toMatch(/Juan/)
  })

  it('un informe sin `v` (el más viejo) se trata como v1', () => {
    const { v, ...sinV } = v1
    expect(dibujar(sinV)).toBe(dibujar(v1))
  })
})

describe('informe v2', () => {
  const v2 = JSON.parse(fixture('informe-v2.json'))

  it('muestra el S&P 500 al lado de la cartera y del MEP, con las fechas, sin ganador', () => {
    const t = texto(dibujar(v2))
    expect(t).toMatch(/S&P 500 \(en dólares\) \+2,41%/)
    expect(t).toMatch(/Tu cartera \(en dólares\) \+4,05%/)
    expect(t).toMatch(/del 2026-10-31 al 2026-11-30/)
    expect(t).not.toMatch(/le ganaste|le ganó|quedaste .* abajo|superó/i)
  })

  it('sin dato del S&P lo dice, no lo inventa', () => {
    const t = texto(dibujar({ ...v2, sp500_pct: null }))
    expect(t).toMatch(/S&P 500 \(en dólares\) Sin dato/)
  })

  it('las tres tortas, con sus porciones y las chicas en "Otros"', () => {
    const html = dibujar(v2)
    const t = texto(html)
    expect(t).toMatch(/Cómo está repartida la cartera — al 2026-12-01/)
    expect(t).toMatch(/Por tipo de activo/)
    expect(t).toMatch(/Por moneda/)
    expect(t).toMatch(/Por broker/)
    expect(t).toMatch(/CEDEARs 43,5%/)
    expect(t).toMatch(/Pesos 62,2%/)
    expect(t).toMatch(/Cocos 68,4%/)
    // Fondos (1,9 %) y Sin clasificar (1,0 %): el de 1,0 queda bajo el corte de
    // 1,5 % y, como es uno solo, se muestra con su nombre (agruparPorciones).
    expect(t).toMatch(/Sin clasificar 1,0%/)
    expect(t).toMatch(/Una tenencia sin cotización no entra en las tortas/)
    expect((html.match(/<svg width="120"/g) || []).length).toBe(3)
  })

  it('la forma de hoy: el tipo de activo lo clasifica la regla de la app y lo sin cotización va al costo', async () => {
    // Revisión de la tanda 1 (02/12): el servidor manda las filas del
    // clasificador (`tipo_filas`) y `a_costo`; el papel clasifica con
    // computeClassBreakdown, la misma función que la torta de la app.
    const { computeClassBreakdown } = await import('../utils/assetClass')
    const r = {
      ...v2,
      holdings: [{ asset: 'AAPL', value_usd: 21000, weight_pct: 43, a_costo: false },
                 { asset: 'XYZ1O', value_usd: 460, weight_pct: 1, a_costo: true }],
      composicion: {
        ...v2.composicion, tipo: undefined, sin_precio: undefined, a_costo: 1,
        tipo_filas: [
          { asset: 'AAPL', asset_type: 'OTHER', is_ar_market: true, is_cash: false, value_usd: 21000 },
          { asset: 'GGAL', asset_type: null, is_ar_market: true, is_cash: false, value_usd: 9650 },
          { asset: 'PESOS', asset_type: null, is_ar_market: false, is_cash: true, value_usd: 9000 },
          { asset: 'AL30', asset_type: null, is_ar_market: true, is_cash: false, value_usd: 7240 },
          { asset: 'FCI:FIMA-PREMIUM-A', asset_type: 'FUND', is_ar_market: true, is_cash: false, value_usd: 900 },
          { asset: 'XYZ1O', asset_type: null, is_ar_market: true, is_cash: false, value_usd: 460 },
        ],
      },
    }
    const html = renderToStaticMarkup(h(PapelDelInforme, { r, clasificar: computeClassBreakdown }))
    const t = texto(html)
    expect(t).toMatch(/CEDEARs 43,5%/)
    expect(t).toMatch(/Acciones AR 20,0%/)
    expect(t).toMatch(/Bonos y letras 16,0%/)   // AL30 + la ON XYZ1O
    expect(t).toMatch(/Efectivo 18,7%/)
    expect(t).toMatch(/Una tenencia sin cotización cuenta a su valor de compra/)
    expect(t).toMatch(/XYZ1O \*/)
    expect(t).toMatch(/Sin cotización: cuenta a su valor de compra/)
    expect(html).not.toMatch(/var\(--/)   // R8.2: el papel no sigue al tema
    expect((html.match(/<svg width="120"/g) || []).length).toBe(3)
  })

  it('a valor de compra (sin tortas) no deja un título vacío', () => {
    const t = texto(dibujar({ ...v2, composicion: null }))
    expect(t).not.toMatch(/Cómo está repartida/)
  })

  it('"Lo que más movió" avisa arriba que no es el resultado del período', () => {
    const t = texto(dibujar(v2))
    expect(t).toMatch(/desde que se compró , a precios del 2026-12-01\. No es el resultado del período/)
    expect(t).not.toMatch(/a precios de hoy/)
  })

  it('los fondos se muestran sin el prefijo interno FCI:', () => {
    const t = texto(dibujar(v2))
    expect(t).toMatch(/FIMA-PREMIUM-A/)
    expect(t).not.toMatch(/FCI:/)
  })
})
