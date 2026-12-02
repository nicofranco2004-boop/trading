// «Guardar marca» en el formulario del informe del período (Nico, 02/12). La
// marca del asesor también sale en la imagen del gráfico que comparte
// (CompartirGrafico.jsx), y hasta acá sólo se guardaba al GENERAR un informe:
// un asesor que nunca generó uno compartía el gráfico con la marca de Rendi.
// Montado de verdad (testing/navegadorMinimo.js); el servidor es un simulado.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach, beforeEach } from 'vitest'
import { createElement as h } from 'react'
import { instalarNavegadorMinimo, montar, enActo, clic, texto, buscarBoton, escribir } from '../testing/navegadorMinimo'

let perfil
let guardar      // qué contesta el servidor al PATCH de la marca
vi.mock('../utils/api', () => ({
  api: {
    get: vi.fn(async (ruta) => {
      if (ruta === '/advisor/clients') return { clients: [{ client_uid: 3, label: 'Ana Gómez' }] }
      if (ruta === '/advisor/profile') return perfil
      if (ruta === '/advisor/groups') return { groups: [] }
      return {}
    }),
    patch: vi.fn((ruta, cuerpo) => guardar(ruta, cuerpo)),
    post: vi.fn(async () => ({ reports: [] })),
  },
}))
const avisos = []
vi.mock('../components/Toast', () => ({
  useToast: () => ({ push: (m, o) => avisos.push({ texto: m, tipo: o?.type || 'ok' }), dismiss: () => {} }),
}))
// La ventana en sí (foco, teclado, hoja del celular) no es lo que se prueba acá.
vi.mock('../components/Modal', () => ({ default: ({ children }) => children }))
vi.mock('../utils/track', () => ({ track: vi.fn() }))

let ReportModal, api
beforeAll(async () => {
  instalarNavegadorMinimo()
  ;({ ReportModal } = await import('./AdvisorDashboard'))
  ;({ api } = await import('../utils/api'))
})
afterAll(() => { vi.unstubAllGlobals() })

let montado
beforeEach(() => {
  avisos.length = 0
  api.patch.mockClear()
  api.post.mockClear()
  guardar = async () => ({ ok: true })
})
afterEach(async () => {
  if (montado) await montado.desmontar()
  montado = null
})

const vueltas = async () => { for (let i = 0; i < 4; i++) await enActo(async () => {}) }
async function abrir() {
  montado = await montar(h(ReportModal, { onClose: () => {} }))
  await vueltas()
}
const pantalla = () => texto(montado.contenedor)
const boton = (parte) => buscarBoton(montado.contenedor, parte)
async function tocar(parte) {
  const b = boton(parte)
  expect(b, `botón «${parte}»`).toBeTruthy()
  await enActo(async () => { clic(montado.contenedor, b) })
  await vueltas()
}
function campo(placeholder) {
  const pila = [montado.contenedor]
  while (pila.length) {
    const n = pila.shift()
    if (n.nodeName === 'INPUT' && n.getAttribute?.('placeholder') === placeholder) return n
    pila.push(...(n.childNodes || []))
  }
  return null
}

describe('Tu marca: guardarla sin generar un informe', () => {
  it('nunca la guardó: aunque el nombre venga lleno, avisa que falta y la guarda tal cual, sin generar nada', async () => {
    perfil = { name: 'Marcela Bianchi', matricula: null, logo: null, cargada: false }
    await abrir()
    expect(pantalla()).toContain('Todavía no la guardaste')
    await tocar('Guardar marca')
    expect(api.patch).toHaveBeenCalledTimes(1)
    expect(api.patch).toHaveBeenCalledWith('/advisor/profile', { display_name: 'Marcela Bianchi', cnv_matricula: null, logo_data: '' })
    expect(api.post).not.toHaveBeenCalled()
    expect(pantalla()).toContain('Marca guardada')
    expect(pantalla()).not.toContain('Todavía no la guardaste')
    expect(boton('Guardar marca')).toBeNull()
    expect(avisos.at(-1)).toEqual({ texto: expect.stringContaining('imágenes del gráfico'), tipo: 'ok' })
  })

  it('ya guardada: el botón aparece recién al tocarla; guardada, «Generar» no la vuelve a mandar', async () => {
    perfil = { name: 'Estudio MB', matricula: '1.234', logo: null, cargada: true }
    await abrir()
    expect(boton('Guardar marca')).toBeNull()
    expect(pantalla()).not.toContain('Todavía no la guardaste')
    await escribir(campo('Matrícula CNV (opcional)'), '5.678')
    await vueltas()
    await tocar('Guardar marca')
    expect(api.patch).toHaveBeenCalledWith('/advisor/profile', { display_name: 'Estudio MB', cnv_matricula: '5.678', logo_data: '' })
    await tocar('Generar 1 informe')
    expect(api.patch).toHaveBeenCalledTimes(1)
    expect(api.post).toHaveBeenCalledTimes(1)
  })

  it('si el servidor no la guarda: dice el motivo, no dice «guardada» y el botón sigue ahí', async () => {
    perfil = { name: 'Estudio MB', matricula: null, logo: null, cargada: true }
    guardar = async () => { throw new Error('La matrícula tiene caracteres inválidos') }
    await abrir()
    await escribir(campo('Matrícula CNV (opcional)'), '###')
    await vueltas()
    await tocar('Guardar marca')
    expect(avisos.at(-1)).toEqual({ texto: 'No se pudo guardar tu marca. La matrícula tiene caracteres inválidos', tipo: 'error' })
    expect(pantalla()).not.toContain('Marca guardada')
    expect(boton('Guardar marca')).toBeTruthy()
  })

  it('lo que se escribe MIENTRAS se guarda no queda como guardado', async () => {
    perfil = { name: 'Estudio MB', matricula: null, logo: null, cargada: true }
    let soltar
    guardar = () => new Promise((r) => { soltar = r })
    await abrir()
    await escribir(campo('Nombre / estudio'), 'Estudio MB y Asociados')
    await vueltas()
    await tocar('Guardar marca')
    expect(pantalla()).toContain('Guardando…')
    await escribir(campo('Nombre / estudio'), 'Estudio MB & Asociados')
    await enActo(async () => { soltar({ ok: true }) })
    await vueltas()
    expect(pantalla()).not.toContain('Marca guardada')
    expect(boton('Guardar marca')).toBeTruthy()
  })

  it('mientras la marca guardada no llegó, no se edita ni se manda: no borra el logo ni la matrícula', async () => {
    // Revisión de la tanda 1 (02/12): con el servidor lento, escribir el nombre y
    // tocar «Guardar marca» mandaba matrícula y logo VACÍOS (los borraba) y, al
    // llegar el perfil viejo, la pantalla decía «Marca guardada» con el logo a la vista.
    let soltarPerfil
    perfil = new Promise((r) => { soltarPerfil = r })
    await abrir()
    const deshabilitado = (n) => n?.disabled === true || n?.getAttribute?.('disabled') != null
    expect(deshabilitado(campo('Nombre / estudio'))).toBe(true)
    await escribir(campo('Nombre / estudio'), 'Estudio X')
    await vueltas()
    const b = boton('Guardar marca')
    if (b) { await enActo(async () => { clic(montado.contenedor, b) }); await vueltas() }
    expect(api.patch).not.toHaveBeenCalled()
    await enActo(async () => {
      soltarPerfil({ name: 'Estudio MB', matricula: '1.234', logo: 'data:image/png;base64,iVBORw0KGgo=', cargada: true })
    })
    await vueltas()
    expect(deshabilitado(campo('Nombre / estudio'))).toBe(false)
    expect(pantalla()).not.toContain('Marca guardada')
  })

  it('«Generar» con la marca tocada: si no se puede guardar, no genera nada (como antes)', async () => {
    perfil = { name: 'Estudio MB', matricula: null, logo: null, cargada: true }
    guardar = async () => { throw new Error('Sin conexión') }
    await abrir()
    await escribir(campo('Nombre / estudio'), 'Estudio Nuevo')
    await vueltas()
    await tocar('Generar 1 informe')
    expect(api.post).not.toHaveBeenCalled()
    expect(avisos.at(-1)).toEqual({ texto: 'No se pudo guardar tu marca — no generé nada. Sin conexión', tipo: 'error' })
  })
})
