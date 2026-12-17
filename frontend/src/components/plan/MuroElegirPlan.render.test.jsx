import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

// El cartel de arriba del muro según POR QUÉ la cuenta está en pausa. El motivo
// lo manda el backend (`motivo_de_pausa`, por /api/auth/me); acá se mira que
// cada uno se dibuje con su frase y que ninguno le mienta a la persona.
//
// 2/12/2026: a un ex-cliente que pagó tres meses de Plus el muro le iba a decir
// "Ya usaste tu prueba" —nunca hizo ninguna— porque no existía el caso
// 'plan_terminado' y caía en el de la casilla de mail repetida.

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ logout: () => {} }) }))
vi.mock('../../hooks/usePlanFeatures', () => ({
  usePlanFeatures: () => ({ trial: { total_days: 30, pro_days: 15 } }),
}))
vi.mock('../../utils/track', () => ({ track: () => {} }))
vi.mock('../../utils/api', () => ({ api: { get: vi.fn(), post: vi.fn(), getBlob: vi.fn() } }))

import MuroElegirPlan from './MuroElegirPlan.jsx'

const dibujar = (motivo) => renderToStaticMarkup(
  <MemoryRouter>
    <MuroElegirPlan anual={false} onCambiarPeriodo={() => {}} resumen="2 brokers y 40 movimientos"
                    motivo={motivo} />
  </MemoryRouter>,
)

describe('MuroElegirPlan — el cartel dice lo que de verdad pasó', () => {
  it('al que se le terminó un plan pagado o regalado: «Terminó tu plan»', () => {
    const html = dibujar('plan_terminado')
    expect(html).toContain('Terminó tu plan')
    expect(html).not.toContain('Ya usaste tu prueba')
    expect(html).not.toContain('días de prueba')
    // Pagaba Plus, o le regalaron días: no "usó Pro los primeros 15 días".
    expect(html).not.toContain('primeros 15 días')
    // Tiene cosas cargadas y las conserva: la frase de lo guardado sigue.
    expect(html).toContain('2 brokers y 40 movimientos')
  })

  it('al que hizo su prueba: «Terminaron tus 30 días de prueba»', () => {
    const html = dibujar('prueba_terminada')
    // Los dos números salen del backend (`trial.total_days` y `trial.pro_days`).
    expect(html).toContain('Terminaron tus 30 días de prueba')
    expect(html).toContain('El que usaste los primeros 15 días')
    expect(html).not.toContain('Terminó tu plan')
  })

  it('al que nunca tuvo prueba en esta cuenta: «Ya usaste tu prueba»', () => {
    const html = dibujar('prueba_usada')
    expect(html).toContain('Ya usaste tu prueba')
    expect(html).not.toContain('Terminó tu plan')
  })
})
