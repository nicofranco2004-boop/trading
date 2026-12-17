// Del demo al registro, y lo que el demo no muestra (diciembre 2026).
//
// QUÉ PASABA
// ──────────
// · Quien tenía el demo abierto (la marca dura 12 h) y tocaba un anuncio o un
//   «Registrarse» que lleva a /login?mode=register caía en el inicio del demo,
//   sin formulario: /login sólo existe sin sesión, el usuario del demo cuenta
//   como sesión y el comodín de las rutas lo mandaba a «/». El «Crear cuenta»
//   de la barra del demo andaba porque sale del demo antes de navegar.
// · El inicio del demo mostraba «Tu setup en Rendi» (importá TU historial,
//   instalá la app) y el paseo «Novedades · 1 de 7», que tapa la pantalla
//   entera con el «Crear cuenta» incluido. Son para las cuentas de verdad
//   (utils/demo.js, ocultoEnElDemo).
//
// CÓMO SE PRUEBA
// ──────────────
// La app entera (testing/pantallaConOjito: shell, rutas y proveedores de verdad)
// con la marca del demo puesta, como la deja el demo en el navegador. Los
// tutoriales quedan como ya vistos (los tapa `dibujar`), así que el paseo de
// novedades se prueba en utils/demo.test.js.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { demoEscalado, prepararApp, dibujar } from '../testing/pantallaConOjito'
import { REGISTRO_TITULO } from '../data/propuesta'

vi.mock('../utils/demo', (io) => demoEscalado(io))
// El muñequito animado de Mervall-E dibuja un SVG que el navegador mínimo no tiene; no muestra datos.
vi.mock('../components/ai/mervalle/motor', async (io) => ({
  ...(await io()), crearMervallE: () => new Proxy({}, { get: () => () => {} }),
}))

describe('con el demo abierto (celular, 375 px)', () => {
  beforeAll(async () => { await prepararApp({ ancho: 375 }) }, 60000)

  it('/login?mode=register sale del demo y muestra el registro', async () => {
    const t = await dibujar('/login?mode=register', { ojito: false })
    expect(t, 'no se ve el panel del registro').toContain(REGISTRO_TITULO)
    expect(t, 'sigue la barra del demo').not.toContain('Modo demo activo')
    expect(localStorage.getItem('rendi_demo_mode'), 'la marca del demo quedó puesta').toBe(null)
  }, 60000)

  it('el inicio no muestra la lista de primeros pasos', async () => {
    const t = await dibujar('/', { ojito: false })
    expect(t, 'el inicio del demo no terminó de dibujarse').toContain('Tu cartera')
    expect(t).not.toContain('Tu setup en Rendi')
  }, 60000)
})
