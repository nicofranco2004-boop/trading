/**
 * Clarity graba la pantalla, así que sólo se carga donde no hay nada de nadie:
 * en rendi.finance, con su ID puesto, sin una cuenta guardada y en una
 * dirección limpia (utils/clarity.js). Y se apaga si después aparece una cuenta
 * o una dirección con datos.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

const ID = 'prueba123'

function pestana(direccion, { hostname = 'rendi.finance', usuario = null, referrer = '' } = {}) {
  const u = new URL(direccion, 'https://rendi.finance')
  const scripts = []
  const guardado = new Map(usuario ? [['rendi_user', JSON.stringify(usuario)]] : [])
  const win = { location: { hostname, pathname: u.pathname, search: u.search, href: u.href } }
  const doc = { referrer, createElement: () => ({}), head: { appendChild: (s) => scripts.push(s) } }
  const tienda = { getItem: (k) => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, v), removeItem: (k) => guardado.delete(k) }
  win.window = win
  win.document = doc
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('localStorage', tienda)
  vi.stubGlobal('sessionStorage', tienda)
  const ir = (destino) => {
    const d = new URL(destino, 'https://rendi.finance')
    Object.assign(win.location, { pathname: d.pathname, search: d.search, href: d.href })
  }
  return { win, scripts, guardado, ir }
}

async function cargar(direccion, opciones, id = ID) {
  const p = pestana(direccion, opciones)
  const c = await import('./clarity.js')
  c.initClarity(id)
  return { ...p, c }
}

describe('cuándo se carga Clarity', () => {
  it('en la portada con un anuncio: sí, con el ID en la dirección del script', async () => {
    const { scripts, win } = await cargar('/?utm_source=facebook&utm_content=C4_Imagenes_sueltas')
    expect(scripts.map(s => s.src)).toEqual([`https://www.clarity.ms/tag/${ID}`])
    expect(typeof win.clarity).toBe('function')
  })
  it('sin ID (VITE_CLARITY_ID sin poner): no, y el sitio queda como antes', async () => {
    const { scripts, win } = await cargar('/', {}, '')
    expect(scripts).toEqual([])
    expect(win.clarity).toBeUndefined()
  })
  it('fuera de rendi.finance (servidor local, previews): no', async () => {
    const { scripts } = await cargar('/', { hostname: 'localhost' })
    expect(scripts).toEqual([])
  })
  it('con una cuenta de verdad guardada en el navegador: no', async () => {
    const { scripts } = await cargar('/', { usuario: { email: 'ana@ejemplo.com' } })
    expect(scripts).toEqual([])
  })
  it('entrando por una dirección con datos (/verify-email, /i/<token>): no', async () => {
    expect((await cargar('/verify-email?email=ana@ejemplo.com')).scripts).toEqual([])
    vi.resetModules()
    expect((await cargar('/i/abc123')).scripts).toEqual([])
  })
})

describe('se apaga si después aparece algo de alguien', () => {
  it('la persona entra a su cuenta: stop, una sola vez', async () => {
    const { c, win, guardado, ir } = await cargar('/login?mode=register')
    const pedidos = () => (win.clarity.q || []).map(a => a[0])
    c.sincronizarClarity()
    expect(pedidos()).toEqual([])
    guardado.set('rendi_user', JSON.stringify({ email: 'ana@ejemplo.com' }))
    ir('/dashboard')
    c.sincronizarClarity()
    c.sincronizarClarity()
    expect(pedidos()).toEqual(['stop'])
  })
  it('navega a una dirección con datos: stop', async () => {
    const { c, win, ir } = await cargar('/')
    ir('/verify-email?email=ana@ejemplo.com')
    c.sincronizarClarity()
    expect((win.clarity.q || []).map(a => a[0])).toEqual(['stop'])
  })
  it('sin Clarity cargado no hace nada', async () => {
    const { c, win } = await cargar('/', {}, '')
    expect(() => c.sincronizarClarity()).not.toThrow()
    expect(win.clarity).toBeUndefined()
  })
})
