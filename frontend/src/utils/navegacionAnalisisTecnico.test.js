// El menú del recuadro 22 (aprobado por Nico el 28/10): «Arriba, cómo está tu
// plata. Abajo, cómo están los activos». Tu Cartera igual; «Análisis» pasa a
// «Salud de cartera» (Métricas, Perfil de inversor); «Mercado» pasa a «Análisis
// de mercado» (Resumen, Análisis técnico, Análisis fundamental, Novedades).
// Las direcciones no cambian. El menú de la compu, «Más» del celular y el
// buscador ⌘K leen esta misma lista (utils/navegacion.js); la compu contra el
// celular, dibujados, la cuida menuMas.render.test.jsx.
import { describe, it, expect } from 'vitest'
import { GROUPS, GRAFICO, pantallasVisibles, menuVisible, RESUMEN_DEL_ASESOR } from './navegacion'
import { seccionesDelMenuMas } from '../pages/More'
import { pestanaDe, pestanasPara } from '../pages/AnalisisTecnico'

const grupo = (id) => GROUPS.find(g => g.id === id)
const items = (id) => grupo(id).items.map(i => [i.to, i.label])

describe('el menú del recuadro 22', () => {
  it('«Gráfico» (Nico, 09/12/2026): lo ven todos; fuera del acordeón en la compu, en Análisis de mercado del buscador y de «Más»', () => {
    expect(GRAFICO.to).toBe('/grafico')
    for (const [user, clientCtx] of [[{ tier: 'pro' }, null], [{ tier: 'free' }, null], [{ tier: 'advisor' }, null], [{ tier: 'advisor' }, { id: 7, label: 'Ana' }]]) {
      const m = menuVisible({ user, clientCtx })
      expect(m.grafico).toBe(GRAFICO)
      // No es una fila de ninguna sección: no hay que abrir nada para verlo.
      expect(m.groups.flatMap(g => g.items).some(i => i.to === '/grafico')).toBe(false)
      const enLaLista = pantallasVisibles({ user, clientCtx }).filter(i => i.to === '/grafico')
      expect(enLaLista).toHaveLength(1)
      expect(enLaLista[0].grupo).toBe('Análisis de mercado')
    }
  })

  it('Tu Cartera queda igual', () => {
    expect(grupo('cartera').label).toBe('Tu Cartera')
    expect(items('cartera')).toEqual([['/dashboard', 'Dashboard'], ['/posiciones', 'Cartera'], ['/operaciones', 'Movimientos']])
  })

  it('Salud de cartera: Métricas y Perfil de inversor', () => {
    expect(grupo('analisis').label).toBe('Salud de cartera')
    expect(items('analisis')).toEqual([['/analisis', 'Métricas'], ['/perfil-inversor', 'Perfil de inversor']])
  })

  it('Análisis de mercado: Resumen, Análisis técnico, Análisis fundamental, Novedades (las direcciones de siempre)', () => {
    expect(grupo('mercado').label).toBe('Análisis de mercado')
    expect(items('mercado')).toEqual([
      ['/', 'Resumen'], ['/analisis-tecnico', 'Análisis técnico'],
      ['/fundamentals', 'Análisis fundamental'], ['/novedades', 'Novedades'],
    ])
  })

  it('«Más» del celular: las mismas secciones, en el mismo orden, con su explicación', () => {
    const secciones = seccionesDelMenuMas(pantallasVisibles({ user: { tier: 'pro' } }))
    const de = (label) => secciones.find(s => s.label === label)?.items.map(i => i.to)
    expect(de('Salud de cartera')).toEqual(['/analisis', '/perfil-inversor'])
    // «Gráfico» primero (Nico, 09/12/2026): en la compu va suelto arriba del
    // menú, pero en «Más» es del mercado.
    expect(de('Análisis de mercado')).toEqual(['/grafico', '/', '/analisis-tecnico', '/fundamentals', '/novedades'])
    const tecnico = secciones.flatMap(s => s.items).find(i => i.to === '/analisis-tecnico')
    expect(tecnico.sub).toBe('Tu cartera y tu watchlist, con su análisis técnico')
    expect(secciones.flatMap(s => s.items).some(i => /calidad de cartera/i.test(i.label))).toBe(false)
  })

  it('el asesor en su nivel no ve las secciones de la cartera; adentro de un cliente, sí', () => {
    const asesor = { tier: 'advisor' }
    const suyas = pantallasVisibles({ user: asesor }).map(p => p.to)
    expect(suyas).not.toContain('/posiciones')
    expect(suyas).not.toContain('/analisis')
    const deAna = pantallasVisibles({ user: asesor, clientCtx: { id: 3, label: 'Ana' } }).map(p => p.to)
    expect(deAna).toContain('/posiciones')
    expect(deAna).toContain('/analisis-tecnico')
  })

  // Pedido de Nico (02/12/2026): las herramientas de mercado en la cuenta del
  // asesor, sin entrar a un cliente. El Resumen en /mercado y no en «/», que lo
  // devuelve a su Dashboard (la puerta de entrada: App.jsx). Novedades una sola
  // vez: la suya (la de los activos de sus clientes), arriba.
  it('el asesor en su nivel ve Análisis de mercado: Resumen (en /mercado), Técnico y Fundamental', () => {
    const asesor = { tier: 'advisor' }
    const m = menuVisible({ user: asesor })
    expect(m.groups).toHaveLength(1)
    expect(m.groups[0].label).toBe('Análisis de mercado')
    expect(m.groups[0].items.map(i => [i.to, i.label])).toEqual([
      [RESUMEN_DEL_ASESOR, 'Resumen'], ['/analisis-tecnico', 'Análisis técnico'], ['/fundamentals', 'Análisis fundamental'],
    ])
    expect(RESUMEN_DEL_ASESOR).not.toBe('/')
    const tos = pantallasVisibles({ user: asesor }).map(p => p.to)
    expect(tos.filter(t => t === '/novedades')).toHaveLength(1)
    expect(tos).not.toContain('/')
    // Lo mismo en «Más» del celular: en su sección, con la ayuda de su caso.
    const secciones = seccionesDelMenuMas(pantallasVisibles({ user: asesor }), { atOwnLevel: true })
    const mercado = secciones.find(s => s.label === 'Análisis de mercado')
    expect(mercado.items.map(i => i.to)).toEqual(['/grafico', RESUMEN_DEL_ASESOR, '/analisis-tecnico', '/fundamentals'])
    expect(mercado.items.find(i => i.to === '/analisis-tecnico').sub).toMatch(/tus clientes/)
    expect(secciones.find(s => s.label === 'Plan Asesor').items.map(i => i.to)).toContain('/novedades')
  })
})

// Adentro de Análisis técnico, el asesor en su nivel no tiene las pestañas que
// miden TU plata (Panorama: el % de tu cartera alcista y su mapa; Señales: lo
// que cambió en tu cartera y el resumen de los sábados). Un link viejo a una
// de ellas abre el Gráfico, no una pestaña vacía.
describe('las pestañas de Análisis técnico del asesor en su nivel', () => {
  it('sin Panorama ni Señales; con Gráfico, Tu lista, Backtesting y Comparar', () => {
    expect(pestanasPara(true).filter(p => !p.pronto).map(p => p.id)).toEqual(['grafico', 'lista', 'backtesting', 'comparar'])
    expect(pestanasPara(false).map(p => p.id)).toContain('panorama')
  })
  it('un link a Panorama o Señales le abre el Gráfico; a Tu lista, Tu lista', () => {
    expect(pestanaDe(new URLSearchParams('tab=panorama'), true)).toBe('grafico')
    expect(pestanaDe(new URLSearchParams('tab=senales'), true)).toBe('grafico')
    expect(pestanaDe(new URLSearchParams('tab=lista'), true)).toBe('lista')
    expect(pestanaDe(new URLSearchParams('tab=senales'))).toBe('senales')
  })
})

