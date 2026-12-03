import { isDemoMode, handleDemoRequest, EVENTO_MODO_DEMO, rutaDelDemoEnElServidor, contextoTecnicoDelDemo } from './demo'
import { quienEs } from './quienEs'
import { borrar as borrarDelAlmacen, guardar as guardarEnAlmacen, leer as leerDelAlmacen, borrarLoDeOtrasPersonas } from './almacen'
import { CATALOGO } from './catalogoDelAlmacen'
import { personaGuardada, olvidarLaSesionSiEsDe } from './sesionGuardada'

// Wrapper de fetch para llamadas al API.
//
// Auth: vía cookie HttpOnly (`rendi_token`). El backend la setea en /auth/login,
// /auth/register, /auth/verify-email, /auth/reset-password. El JS del frontend
// NO la puede leer (HttpOnly) — sólo el browser la adjunta al request si
// `credentials: 'include'` está activo. Esto cierra el vector XSS-roba-token.
//
// Cookies legacy: hay limpieza one-time abajo para borrar `rendi_token` y
// `rendi_user` del localStorage si quedaron de versiones anteriores.

if (typeof window !== 'undefined') {
  try {
    borrarDelAlmacen(CATALOGO.tokenViejo)  // legacy: ahora es cookie HttpOnly
  } catch {}
}

// ── Contexto de cliente (Plan Asesor) ────────────────────────────────────────
// Cuando el asesor entra a "el Rendi de un cliente", TODOS los requests llevan
// el header X-Rendi-Client-Id → el backend (get_effective_user) resuelve la
// cuenta del cliente para endpoints de datos, e IGNORA el header en los
// prefijos exentos (auth/billing/ai/push/advisor). El servidor no guarda «qué
// cliente tiene abierto»: lo decide en cada pedido por ese encabezado.
// AdvisorContext (React) espeja este estado y fuerza el refetch de plan
// features al entrar/salir.
//
// 🔴 CADA PESTAÑA TIENE SU CLIENTE (re-test a ciegas 3 y 4, 30/10). Antes era
// uno para todas: la pestaña ADOPTABA el que eligía otra y sus pedidos pasaban
// a ir ahí mientras la pantalla seguía mostrando el anterior —lo que la persona
// tocaba mirando al 2 se guardaba en el 3—. Ahora:
//   · el de ESTA pestaña vive en su almacén (`clienteDeLaPestana`, que dura lo
//     que la pestaña y sobrevive a recargarla), con la persona a la que es:
//     si al recargar la persona ya es otra, no vale (era de la anterior);
//   · el compartido (`clienteAbierto`) es sólo con qué cliente ARRANCA una
//     pestaña nueva: el último que se eligió en cualquiera. Lo que otra
//     pestaña escriba ahí no cambia a ésta.
// Dos pestañas con dos clientes trabajan a la vez, cada una con el suyo.
const valido = (c) => (c && typeof c.id === 'number' ? { id: c.id, label: c.label || '' } : null)
const leerJSON = (entrada) => {
  try { return JSON.parse(leerDelAlmacen(entrada) || 'null') } catch { return null }
}

/** El cliente con que arranca esta pestaña: el suyo si lo tiene (y es de la
 *  misma persona); si no, el último que se eligió en cualquiera. */
export function clienteAlCargarLaPestana() {
  const propio = leerJSON(CATALOGO.clienteDeLaPestana)
  if (propio && 'cliente' in propio && propio.persona === personaGuardada()) return valido(propio.cliente)
  return valido(leerJSON(CATALOGO.clienteAbierto))
}
let _clientCtx = typeof window !== 'undefined' ? clienteAlCargarLaPestana() : null

export function getClientContext() {
  return _clientCtx
}

// 🔴 CAMBIAR DE CUENTA SE AVISA. Acá se decide a qué cuenta va cada pedido,
// pero lo que el navegador ya trajo de la cuenta anterior no se entera solo: la
// foto de la cartera y la conversación con la IA (VozContext, que vive arriba
// de todo y no se re-monta) siguieron siendo las del cliente A con la cuenta
// del cliente B abierta — la IA contestaba sobre B con las operaciones, los
// brokers y la charla de A (medido en el navegador, 2026-10-05).
// Se avisa desde ACÁ y no desde AdvisorContext porque éste es el único lugar
// por el que pasan todas las formas de cambiar de cliente en esta pestaña:
// entrar, salir, cerrar sesión adentro de uno. (Lo que haga otra pestaña no
// cambia el de ésta; que cambie la PERSONA logueada lo mira VozContext aparte.)
export const EVENTO_CUENTA_CAMBIADA = 'rendi:cuenta-cambiada'
function avisarSiCambioLaCuenta(antes) {
  if ((antes?.id ?? null) === (_clientCtx?.id ?? null)) return
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENTO_CUENTA_CAMBIADA))
}

export function setClientContext(ctx) {
  // ctx: { id: <client_uid>, label: <string> }
  const antes = _clientCtx
  _clientCtx = valido(ctx)
  try {
    guardarEnAlmacen(CATALOGO.clienteDeLaPestana, JSON.stringify({ persona: _personaDeLaPestana, cliente: _clientCtx }))
  } catch { /* sin almacenamiento: vale mientras la página esté abierta */ }
  try {
    if (_clientCtx) guardarEnAlmacen(CATALOGO.clienteAbierto, JSON.stringify(_clientCtx))
    else borrarDelAlmacen(CATALOGO.clienteAbierto)
  } catch { /* ignore */ }
  avisarSiCambioLaCuenta(antes)
}

export function clearClientContext() {
  setClientContext(null)
}

// 🔴 SIN EL PLAN ASESOR NO HAY CLIENTE ABIERTO. El servidor no deja mirar la
// cuenta de un cliente a quien no tiene el plan (`_resolve_client_context`): le
// contesta 403 a cada pedido. Pero la pestaña recuerda el último cliente
// (`clienteAbierto` sobrevive a cerrar el navegador), así que a quien se le
// venció o se le quitó el plan la app le abría adentro del cliente y todo daba
// error. AuthContext la llama con el plan que contesta /auth/me, que es el de
// quien mira (/api/auth no sigue al cliente). Devuelve true si soltó uno.
export function soltarClienteSinPlanAsesor(tier) {
  if (!_clientCtx || tier === 'advisor') return false
  clearClientContext()
  return true
}

// 🔴 LA PERSONA Y EL DEMO SÍ SON UNO PARA TODAS LAS PESTAÑAS. La sesión es una
// cookie, y la marca del demo se guarda una vez para todo el navegador. Si en
// otra pestaña entra otra persona —o se entra o se sale del demo—, ésta seguía
// mostrando lo suyo y mandando con la sesión de la otra (re-test a ciegas 4).
// Entonces la pestaña queda DESFASADA: no sale ningún pedido por ninguna
// salida de este archivo —tampoco los reintentos, ni lo que contesta el
// demo—, components/CuentaCambiadaEnOtraPestana lo dice y AuthContext la
// recarga.
//
// LA REGLA (re-test a ciegas 6, después de cinco vueltas en que cada arreglo
// abría un hueco en una secuencia que nadie probó; la prueba por escenarios al
// azar la vigila: pages/sesionAlAzar.render.test.jsx):
//   · La persona de ESTA pestaña (`_personaDeLaPestana`) es la de los datos que
//     muestra. La fija SÓLO la pestaña, a propósito: al cargar (la guardada),
//     al entrar ella (AuthContext.login) y al salir ella (logout). Nada más la
//     cambia: ni lo que escribe otra pestaña, ni una sesión vencida (un 401
//     deja la pantalla con los datos de antes hasta que se va), ni la respuesta
//     de «¿quién soy?». Antes se re-leía del almacén compartido en cada
//     escritura de la sesión, y eso apagaba el freno justo cuando la pestaña
//     mostraba a Ana y la cookie ya era de Bruno.
//   · El desfase se calcula EN VIVO contra lo guardado en común, en cada pedido:
//     otra persona → frena con cartel; «nadie» (salió alguien) → frena sin
//     cartel. No depende de que llegue a tiempo el aviso del navegador.
//   · El demo igual: `_demoDeLaPestana` es el modo con que arrancó o al que
//     pasó ELLA (demo.js avisa con EVENTO_MODO_DEMO).
//   · Queda la ventana entre la cookie nueva y lo guardado en común
//     (milisegundos): ésa la cierra el servidor (X-Rendi-Persona, abajo).
//   · 🔴 Una pestaña que MUESTRA una cuenta y no sabe de quién es, frena (re-test
//     a ciegas 8). Antes la falta de persona dejaba pasar todo —en la pestaña y
//     en el servidor—, así que cuando una pantalla de entrada se olvidó de fijarla
//     («restablecer la contraseña») no hubo ningún error: los pedidos salían sin
//     decir de quién eran y se guardaban en la cuenta de quien tuviera la cookie.
//     Ahora AuthContext dice qué cuenta muestra (`mostrandoLaCuentaDe`, en cada
//     cambio del usuario, lo haya cambiado quien lo haya cambiado) y, si no es
//     la de la pestaña, la pestaña frena (motivo 'sinDueno', sin cartel) y se
//     recarga para volver a preguntar. El servidor cuenta los pedidos del
//     navegador que no dicen de quién son (main.py, PERSONA_HEADER: paso 1 de
//     dos; rechazarlos de una rompía /acceso y el día de publicar).
let _demoDeLaPestana = typeof window !== 'undefined' ? isDemoMode() : false
let _rechazadoPorElServidor = false   // un 409 persona_cambiada
let _recargando = false               // va a recargar: frena sin cartel
let _arranquePendiente = typeof window !== 'undefined'   // AuthContext todavía no preguntó «¿quién soy?»
let _rechazoEnElArranque = false
let _entrando = false                 // AuthContext.entrar: esperando «¿quién soy?» con la sesión nueva
let _recargaFrenada = false           // pidió recargar y la página siguió (un «¿Salir del sitio?»)
let _sinMasRecargas = false           // ver recargarPorPersona
let _mostrando = null                 // la cuenta que muestra la pantalla (AuthContext); null: ninguna o el demo
export const EVENTO_PESTANA_DESFASADA = 'rendi:pestana-desfasada'

/** null si la pestaña puede hablar con el servidor; si no, por qué.
 *  `motivo`: 'demo' | 'persona' (con cartel) | 'sinSesion' | 'sinDueno' |
 *  'entrando' | 'recargando' (sin cartel). */
export function pestanaDesfasada() {
  const sinSalida = (_sinMasRecargas || _recargaFrenada) || undefined
  if (isDemoMode() !== _demoDeLaPestana) return { motivo: 'demo', estabaEnDemo: _demoDeLaPestana, sinSalida }
  if (_demoDeLaPestana) return null
  if (_entrando) return { motivo: 'entrando' }
  if (_rechazadoPorElServidor) return { motivo: 'persona', sinSalida }
  if (_recargando) return { motivo: 'recargando' }
  if (_mostrando && _mostrando !== _personaDeLaPestana) return { motivo: 'sinDueno' }
  if (_personaDeLaPestana) {
    const enComun = personaGuardada()
    if (enComun !== _personaDeLaPestana) return enComun ? { motivo: 'persona', sinSalida } : { motivo: 'sinSesion' }
  }
  return null
}

// El cartel se redibuja con CADA cambio, no sólo al entrar o salir del desfase:
// si después cambia el motivo, tiene que decir el de ahora.
let _desfaseAvisado = 'null'
export function avisarDesfase() {
  const ahora = JSON.stringify(pestanaDesfasada())
  if (ahora === _desfaseAvisado || typeof window === 'undefined') return
  _desfaseAvisado = ahora
  window.dispatchEvent(new Event(EVENTO_PESTANA_DESFASADA))
}

// 🔴 Y EL SERVIDOR CIERRA LA VENTANA. Entre que el navegador recibe la cookie
// de otra persona y lo guardado en común dice quién es, pasan milisegundos en
// los que nada de acá sabe que cambió (re-test a ciegas 4, P2). Por eso cada
// pedido dice de qué persona es esta pestaña (`X-Rendi-Persona`) y el servidor
// (get_current_user) lo rechaza con 409 `persona_cambiada` si la sesión es de
// otra: no toca nada, y la pantalla lo trata como el cambio de persona.
export const PERSONA_HEADER = 'X-Rendi-Persona'
let _personaDeLaPestana = typeof window !== 'undefined' ? personaGuardada() : null

/** La pestaña pasa a ser de `persona` (null: nadie). Sólo AuthContext, cuando
 *  ESTA pestaña entra o sale. `borrarOtras`: al entrar, lo que otra persona
 *  guardó en este navegador se borra —si su sesión venció sola, quedaba con su
 *  email en los nombres (re-test 5)—. Se borra acá y no al abrir: al entrar,
 *  la sesión es de `persona` sin duda; al abrir puede estar cambiando en otra
 *  pestaña (re-test 6: se borraban las ayudas de quien tenía la sesión). */
export function fijarPersonaDeLaPestana(persona, { borrarOtras = false } = {}) {
  _personaDeLaPestana = persona ? String(persona).trim().toLowerCase() : null
  _entrando = false
  _rechazadoPorElServidor = false
  _sinMasRecargas = false
  _recargaFrenada = false
  if (borrarOtras && _personaDeLaPestana) {
    try { borrarLoDeOtrasPersonas(_personaDeLaPestana) } catch { /* sin almacenamiento */ }
  }
  avisarDesfase()
}

export function personaDeLaPestana() { return _personaDeLaPestana }

/** AuthProvider, al montarse: la pestaña ABRE. Vuelve a leer lo guardado y la
 *  persona de la pestaña pasa a ser ésa; devuelve el usuario guardado, el que
 *  la pantalla va a mostrar. Una sola lectura para las dos cosas: eran dos
 *  (al cargar este archivo y al montar AuthContext) y, si en el medio otra
 *  pestaña salía y entraba Bruno, la pantalla mostraba a Bruno con la pestaña
 *  «de nadie» (re-test a ciegas 8, hallazgo 4). */
export function abrirLaPestana() {
  const usuario = leerJSON(CATALOGO.usuario)
  const persona = quienEs(usuario)
  if (persona !== _personaDeLaPestana) {
    _personaDeLaPestana = persona
    _clientCtx = clienteAlCargarLaPestana()
    avisarDesfase()
  }
  return usuario
}

/** AuthContext, con cada cambio del usuario: qué cuenta muestra la pantalla
 *  (null: ninguna, o el demo). Si no es la de la pestaña, frena; si sigue así
 *  medio segundo —no es el instante entre «la pestaña sale» y «la pantalla se
 *  vacía»—, recarga. */
let _esperaSinDueno = null
export function mostrandoLaCuentaDe(persona) {
  _mostrando = persona ? String(persona).trim().toLowerCase() : null
  avisarDesfase()
  if (typeof window === 'undefined') return
  clearTimeout(_esperaSinDueno)
  if (pestanaDesfasada()?.motivo !== 'sinDueno') return
  _esperaSinDueno = setTimeout(() => {
    if (pestanaDesfasada()?.motivo === 'sinDueno') recargarPorPersona(0)
  }, 500)
}

/** ¿La sesión del navegador sigue siendo la de esta pestaña? Lo que decide si
 *  el cartel puede ofrecer «Cerrar sesión»: cerrar sesión cierra la del
 *  navegador, y si ya es de otra persona sería cerrarle la suya (re-test a
 *  ciegas 7 y 8). El servidor, igual, no la cierra si es de otra. */
export function laSesionEsDeEstaPestana() {
  return !_demoDeLaPestana && !!_personaDeLaPestana && !_rechazadoPorElServidor
    && personaGuardada() === _personaDeLaPestana
}

/** AuthContext.entrar: la pestaña está iniciando sesión; hasta que el servidor
 *  diga quién es (fijarPersonaDeLaPestana), no sale nada salvo esa pregunta. */
export function entrandoALaSesion() {
  _entrando = true
  avisarDesfase()
}

// 🔴 UNA SOLA PUERTA PARA HABLARLE AL SERVIDOR (re-test a ciegas 9, 31/10).
// Había 7 `fetch` sueltos con la sesión (descargas, importar, el chat, el
// dictado, el uso, el pedido de acceso del asesor) y cada uno tenía que
// acordarse de decir de quién era: la vista previa de /acceso se olvidó, el
// servidor la vio como «nadie logueado» y el cliente nunca podía aceptar a su
// asesor. Ahora todo pedido a /api sale de acá, con o sin sesión:
//   · dice de quién es la pestaña (`persona`; por defecto la de ahora —el que
//     reintenta pasa la del pedido original—; null: no lo dice, sólo «¿quién
//     soy?»);
//   · dice que viene de esta versión de la web (`X-Rendi-Version`): el servidor
//     cuenta los pedidos con la sesión que llegan sin persona, separados por si
//     traen la marca. Sin marca = la web vieja; con marca y sin persona = un
//     olvido de la nueva. Con ese número se decide cuándo rechazar (main.py,
//     PERSONA_HEADER);
//   · pasa por el freno de la pestaña (`freno: false`: las pantallas de entrada
//     y lo que no usa la sesión, que antes tampoco frenaban).
// Lo vigila el armado de las pruebas (testing/vigilarPedidos.js): cualquier
// pedido a /api que salga sin la marca —o sea, por fuera de acá— da rojo en
// la prueba que lo haya hecho, sea cual sea.
export const VERSION_HEADER = 'X-Rendi-Version'
/* global __BUILD_ID__ */
const VERSION_DE_LA_WEB = (typeof __BUILD_ID__ !== 'undefined' && __BUILD_ID__) || 'dev'
export async function pedirAlServidor(path, init = {}, { freno = true, persona = _personaDeLaPestana, sinSesion = false } = {}) {
  if (freno) await frenoDeLaPestana()
  const headers = { ...(init.headers || {}), [VERSION_HEADER]: VERSION_DE_LA_WEB }
  if (persona && !sinSesion) headers[PERSONA_HEADER] = encodeURIComponent(persona)   // un encabezado no lleva cualquier letra
  // `sinSesion`: la puerta del demo (`pedirLoDelDemo`) no lleva la cookie de nadie.
  return fetch('/api' + path, { ...init, headers, credentials: sinSesion ? 'omit' : 'include' })
}

// El análisis técnico del demo lo arma el servidor con el motor de las cuentas
// (utils/demo.js, `rutaDelDemoEnElServidor`; backend/main.py, «La puerta del
// demo»): un POST con la cuenta de ejemplo y SIN la cookie, así no viaja la
// sesión de quien tenga su cuenta abierta en este navegador. Es una lectura: si
// el servidor está ocupado (503), se reintenta sola, como cualquier otra.
async function pedirLoDelDemo(ruta, cuerpo, opts) {
  const doFetch = () => pedirAlServidor(ruta, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ demo: contextoTecnicoDelDemo(), cuerpo: cuerpo ?? null }),
    signal: opts?.signal,
  }, { sinSesion: true })
  const res = await withGatewayRetry(doFetch, { signal: opts?.signal })
  if (!res.ok) throw await buildHttpError(res, { write: false })
  return res.json()
}

// 🔴 LAS RECARGAS QUE DECIDE LA PESTAÑA SOLA TIENEN TOPE (re-test a ciegas 5).
// Si algo la deja rechazada en cada apertura, recargar no lo arregla: era una
// recarga sin fin (37 en 20 s). La causa la cierra AuthContext (al abrir se le
// cree al servidor); esto es el cinturón: a lo sumo 2 en 30 s de las que la
// pestaña decide SOLA (un rechazo del servidor, adoptar la sesión al abrir).
// Las que vienen de un cambio de verdad en otra pestaña (`porAviso`) no
// cuentan: con «salgo y entro con la cuenta correcta» la pestaña quedaba
// trabada (re-test a ciegas 6). Al pasar el tope, el cartel ofrece «Recargar».
const VENTANA_DE_RECARGAS_MS = 30_000
const RECARGAS_MAXIMAS = 2
let _recargaPedida = false
/** Recarga la pestaña a los `demora` ms. Frena todo hasta entonces (sin
 *  cartel). true si va a recargar; false si la pestaña pasó el tope. */
export function recargarPorPersona(demora = 300, { porAviso = false } = {}) {
  if (typeof window === 'undefined') return false
  if (_recargaPedida) return true
  if (!porAviso) {
    let antes = []
    try { antes = JSON.parse(leerDelAlmacen(CATALOGO.recargasPorPersona) || '[]') } catch { antes = [] }
    const ahora = Date.now()
    const recientes = (Array.isArray(antes) ? antes : []).filter(t => ahora - t < VENTANA_DE_RECARGAS_MS)
    if (recientes.length >= RECARGAS_MAXIMAS) {
      _sinMasRecargas = true
      _recargando = false
      _rechazadoPorElServidor = true
      avisarDesfase()
      return false
    }
    try { guardarEnAlmacen(CATALOGO.recargasPorPersona, JSON.stringify([...recientes, ahora])) } catch { /* sin almacenamiento */ }
  }
  _recargaPedida = true
  _recargando = true
  avisarDesfase()
  setTimeout(() => {
    _recargaPedida = false
    window.location.reload()
    // Si la recarga no se hizo (el «¿Salir del sitio?» de una importación en
    // curso), la pestaña sigue frenada por lo que la frenaba —lo guardado no
    // coincide, o el rechazo del servidor— y con su cartel, que ya no dice
    // «se recarga sola» (re-test a ciegas 7).
    _recargando = false
    setTimeout(() => { _recargaFrenada = true; avisarDesfase() }, 1500)
    avisarDesfase()
  }, demora)
  return true
}

/** AuthContext, cuando contestó (o falló) «¿quién soy?» al abrir. Un rechazo
 *  del servidor mientras tanto no recargó: lo resuelve el arranque (si la
 *  sesión es de otra, adopta y recarga UNA vez). Si quedó un rechazo sin
 *  resolver (no contestó), recién ahí se recarga. */
export function arranqueResuelto() {
  _arranquePendiente = false
  if (!_rechazoEnElArranque) return
  _rechazoEnElArranque = false
  if (_recargaPedida) return                         // el arranque ya adoptó y recarga
  _recargando = false
  _rechazadoPorElServidor = true
  recargarPorPersona()
}

/** ¿El servidor rechazó el pedido porque la sesión es de otra persona? Si sí,
 *  la pestaña queda como con el aviso de otra persona y se recarga. */
export function rechazoPorPersona(status, payload) {
  if (status !== 409 || payload?.detail?.code !== 'persona_cambiada') return false
  // Mientras se pregunta «¿quién soy?» al abrir, no se recarga: el arranque
  // adopta la sesión del servidor y recarga una vez (antes, con un servidor
  // lento, eran dos recargas y el cartel dos veces).
  if (_arranquePendiente) {
    _recargando = true                               // frena sin cartel hasta que conteste
    _rechazoEnElArranque = true
    avisarDesfase()
    return true
  }
  _rechazadoPorElServidor = true
  recargarPorPersona()
  return true
}

if (typeof window !== 'undefined') {
  window.addEventListener(EVENTO_MODO_DEMO, () => { _demoDeLaPestana = isDemoMode(); avisarDesfase() })
  window.addEventListener('storage', (e) => {
    if (e.key === null || e.key === CATALOGO.modoDemo.clave || e.key === CATALOGO.usuario.clave) avisarDesfase()
  })
}

function errorCuentaCambiada() {
  const err = new Error('En otra pestaña cambió la sesión (otra persona, o el modo demo): esta pestaña no mandó nada y se va a recargar.')
  err.cuentaCambiada = true
  return err
}

/** Ningún pedido sale de una pestaña desfasada. Lo usan las salidas de acá y
 *  lo poco que habla con el servidor sin pasar por ellas (el dictado). */
export async function frenoDeLaPestana() {
  if (pestanaDesfasada()) throw errorCuentaCambiada()
}

async function req(method, path, body, opts) {
  // Primero el freno: si otra pestaña entró al demo, el simulador de abajo le
  // contestaría a esta pantalla —de una cuenta real— con la cartera de ejemplo.
  // `opts.sinFreno` / `opts.sinPersona`: sólo para las dos preguntas que tienen
  // que salir aunque la pestaña esté desfasada (AuthContext: «¿quién soy?» al
  // abrir y «cerrar sesión»; el guardián envios-con-dueno no deja otras).
  const sinFreno = !!opts?.sinFreno
  if (!sinFreno) await frenoDeLaPestana()
  // ── Demo mode interceptor ────────────────────────────────────────────────
  // Si el user está en modo demo, devolvemos fixtures hardcodeadas en lugar
  // de pegarle al backend. handleDemoRequest devuelve:
  //   - null → no hay mock → seguir al fetch real (defensa)
  //   - { __demoBlocked: true, message } → la acción no está soportada en
  //     demo (ej. vender una posición). Lanzamos Error con mensaje claro
  //     para que el componente lo muestre como error inline.
  //   - cualquier otro objeto → respuesta normal.
  // El simulador contesta según el modo de ESTA pestaña, no la marca común:
  // con la marca puesta por otra pestaña, el «cerrar sesión» de una pestaña de
  // una cuenta real lo contestaba el simulador y la sesión real seguía abierta
  // (re-test a ciegas 6). Desfasada, el freno de arriba ya no deja pasar nada.
  if (_demoDeLaPestana) {
    const delServidor = rutaDelDemoEnElServidor(method, path)
    if (delServidor) return pedirLoDelDemo(delServidor, body, opts)
    const mock = handleDemoRequest(method, path, body)
    if (mock !== null) {
      // Mini-delay para evitar UI parpadeante "demasiado rápida"
      await new Promise(r => setTimeout(r, 80))
      if (mock && mock.__demoBlocked) {
        const err = new Error(mock.message || 'Acción no disponible en modo demo.')
        err.demoBlocked = true
        throw err
      }
      // Error HTTP simulado (ej. 429 de cuota) — mismo shape que buildHttpError
      // (err.status + err.payload) para que los callers lo traten como el real.
      if (mock && mock.__demoHttpError) {
        const e = mock.__demoHttpError
        const err = new Error(e.message || `HTTP ${e.status}`)
        err.status = e.status
        err.payload = e.payload
        throw err
      }
      // El demo también guarda (en memoria): "agregar una posición" tiene que
      // dejar vieja la lectura igual que en una cuenta de verdad.
      if (method !== 'GET') avisarEscritura(path)
      return mock
    }
    // ⚠️ EN DEMO NADA SALE AL BACKEND REAL. Antes, un GET que el demo no conocía
    // caía al `fetch` de abajo CON LA COOKIE del navegador: a un visitante sin
    // sesión le volvía un 401 ("Unauthorized" en Movimientos) y a uno con su
    // cuenta abierta en el mismo navegador le volvían SUS datos, mezclados con
    // los del demo (sus plazos fijos sumados al total). Sin simulación, no hay
    // dato: la pantalla lo trata como cualquier otro error.
    const err = new Error('Esta sección no está disponible en modo demo.')
    err.demoBlocked = true
    throw err
  }

  const headers = { 'Content-Type': 'application/json' }
  // Plan Asesor: contexto de cliente activo → el backend resuelve la cuenta
  // del cliente (o ignora el header en los prefijos exentos).
  // `opts.clientId` pisa el contexto SOLO para este pedido: lo usa la carga
  // de historiales por tanda, que desde el nivel propio del asesor le habla a
  // varios clientes seguidos sin "entrar" en ninguno.
  const ctxId = clientIdFor(opts)
  if (ctxId) headers['X-Rendi-Client-Id'] = ctxId
  const delPedido = _personaDeLaPestana

  // Cada intento vuelve a pasar por el freno: entre un reintento y otro puede
  // haber entrado otra persona en otra pestaña (re-test a ciegas 4). Y dice la
  // persona de cuando se pidió, no la de cuando se reintenta.
  const doFetch = () => pedirAlServidor(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: opts?.signal,
  }, { freno: !sinFreno, persona: opts?.sinPersona ? null : delPedido })
  // GET es idempotente → se reintenta solo. El resto (POST/PATCH/DELETE) no:
  // repetirlo podría duplicar un alta. Salvo las lecturas que van por POST
  // (`esLecturaPorPost`): no escriben nada, y el servidor las frena con un 503
  // cuando hay demasiadas a la vez entre todos.
  const res = method === 'GET' || esLecturaPorPost(method, path)
    ? await withGatewayRetry(doFetch, { signal: opts?.signal })
    : await doFetch()

  if (res.status === 401) {
    throw sesionVencida(delPedido)
  }

  if (!res.ok) {
    throw await buildHttpError(res, { write: method !== 'GET' })
  }

  const datos = await res.json()
  if (method !== 'GET' && !esLecturaPorPost(method, path)) avisarEscritura(path)
  return datos
}

// Las lecturas que van por POST porque mandan una lista larga en el cuerpo
// («Tu lista», la radiografía de la Cartera, la tendencia del diario). Son las
// del servidor marcadas `@no_escribe_en_el_cliente` que sólo LEEN (los dibujos
// también están marcados, pero guardan). Con varias cuentas pidiendo lecturas
// pesadas a la vez, el servidor contesta 503 «probá en unos segundos» (el tope
// entre todos, `PESADOS_A_LA_VEZ`); antes sólo se reintentaban los GET, y estas
// tres mostraban el error en el 37 % de los pedidos con 3 cuentas atacando
// (re-test E1, ronda 2). Tampoco avisan «cambió la cartera»: no la cambian.
// Las vistas previas de «Mover a otro broker» (en una fecha y tal cual) también:
// arman el pase y no guardan nada (el servidor las marca `@no_escribe_en_el_cliente`).
const LECTURAS_POR_POST = ['/tecnico/cartera', '/tecnico/lista', '/tecnico/en-fechas',
  '/positions/traspaso/vista-previa', '/positions/tal-cual/vista-previa']
export function esLecturaPorPost(method, path) {
  return method === 'POST' && LECTURAS_POR_POST.includes(String(path || '').split('?')[0])
}

// ¿Cambió la cartera en el servidor desde esta pestaña? Cada escritura que sale
// bien (cargar, editar o borrar una operación, un broker, un movimiento de
// caja…) lo avisa con este evento. Lo que guarda una lectura para reusarla la
// tira al oírlo: la isla de Mervall-E muestra "12 posiciones" y, sin esto,
// seguía diciendo 12 después de cargar la 13 a mano — `rendi:portfolio-changed`
// lo emiten el importador y el chat, y las altas a mano son decenas de caminos
// que no lo emiten.
// No ve lo que se cambia desde otra pestaña u otro dispositivo.
export const EVENTO_ESCRITURA = 'rendi:escritura'

// Lo que se escribe y NO toca la cartera (posiciones, historial, brokers,
// operaciones). Sin esta lista, cada respuesta HABLADA tiraba la lectura —pedir
// el audio es un POST a /ai/voz— y volvían a salir los cuatro pedidos en cada
// respuesta (auditoría 2026-10-05). Va por lo que NO toca, a propósito: una
// escritura nueva que nadie clasificó avisa, y lo peor que pasa es una lectura
// de más; al revés, una que cambia la cartera y no avisa deja números viejos a
// la vista.
// Ojo con los prefijos anchos: `/me/reset-data` ("Empezar de cero") BORRA la
// cartera y `/sections/restore` devuelve posiciones archivadas — por eso va
// `/me/advisor` y no `/me`, y `/sections` no está.
// /monthly/sync-unrealized y /snapshots son la valuación a precio de hoy
// que el Dashboard guarda cada 90 s (una vez por broker, más el total): no
// cambian qué tenés, y el servidor vuelve a valuar al contestar. Con ellas
// adentro, la isla abierta se ponía a releer cada 90 s. Van EXACTAS: `/monthly/7`
// (editar un mes) sí avisa.
const NO_TOCAN_LA_CARTERA = [
  '/ai', '/fundamentals', '/market-brief', '/alerts', '/push', '/watchlist', '/goals',
  '/diagnostics', '/feedback', '/auth', '/plan', '/billing', '/me/advisor',
  '/monthly/sync-unrealized', '/snapshots',
  // «Abrí Rendi desde el ícono» (utils/instalarApp.js): sin esto, cada apertura
  // desde el inicio del celular hacía releer la cartera.
  '/primeros-pasos',
  // Por dónde te llega el resumen de tu cartera (como '/market-brief'): elegir
  // el canal no cambia nada de la cartera (auditoría del 2026-12-03).
  '/resumen-cartera',
]
export function escrituraTocaLaCartera(path) {
  const p = String(path || '').split('?')[0]
  return !NO_TOCAN_LA_CARTERA.some((pre) => p === pre || p.startsWith(pre + '/'))
}
function avisarEscritura(path) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
  if (escrituraTocaLaCartera(path)) window.dispatchEvent(new Event(EVENTO_ESCRITURA))
}

// Parsea el body del error y arma un Error con mensaje legible. FastAPI puede
// devolver `detail` como string ("Token inválido") o como dict ({error,usage}
// — el caso del 429 de IA). Si es dict, intentamos extraer .error / .message /
// .detail; si no, JSON.stringify como último recurso. Adjuntamos el payload
// crudo en err.payload por si el caller necesita info adicional (ej. usage).
// El 402 de "elegí un plan" avisa a la app, no sólo al caller.
// ════════════════════════════════════════════════════════════════════════════
// El muro se dibuja con `user.cuenta_en_pausa`, que sale de /auth/me y sólo se
// refresca al montar la app. Sin este aviso, a quien se le vence la prueba con
// la pestaña abierta le empieza a fallar TODO —402 en cada request— y el muro
// no aparece hasta que recargue: ve la app rompiéndose sin una sola
// explicación, que es justo el usuario que estamos tratando de convertir.
//
// Se hace con un evento del navegador y no importando el contexto de sesión
// para no crear un import circular (AuthContext ya importa este archivo).
export const EVENTO_PLAN_REQUERIDO = 'rendi:plan-requerido'

function avisarPlanRequerido(res, payload) {
  if (res.status !== 402) return
  if (payload?.detail?.code !== 'plan_requerido') return
  try {
    window.dispatchEvent(new CustomEvent(EVENTO_PLAN_REQUERIDO))
  } catch { /* navegador sin CustomEvent: el muro aparece al recargar */ }
}

async function buildHttpError(res, ctx = {}) {
  let message = GATEWAY_ERRORS.includes(res.status)
    ? gatewayMessage(ctx)
    : `HTTP ${res.status}`
  let payload = null
  try {
    payload = await res.json()
    const detail = payload?.detail
    if (typeof detail === 'string') {
      message = detail
    } else if (detail && typeof detail === 'object') {
      // `mensaje`: los errores con forma del servidor en castellano (el 409 «sin
      // precio» de «Mover a otro broker», `{codigo, mensaje, moneda_precio}`). Sin
      // esto el modal mostraba el JSON crudo.
      message = detail.error || detail.message || detail.mensaje || detail.detail || JSON.stringify(detail)
    }
  } catch { /* body no es JSON — dejamos el HTTP {status} */ }
  avisarPlanRequerido(res, payload)
  const err = new Error(message)
  err.status = res.status
  err.payload = payload
  if (rechazoPorPersona(res.status, payload)) err.cuentaCambiada = true
  return err
}

// Mensaje mostrable de un error que salió de `req()`. Existe porque la forma del
// error de ESTE cliente (fetch → { message, status, payload }) no es la de axios
// (`e.response.data.detail`), y ya hubo pantallas leyendo la de axios: `detail`
// daba siempre undefined y el usuario veía el texto genérico pase lo que pase,
// incluso ante un 500 que traía la causa exacta adentro.
//
// El caso que `buildHttpError` no cubre bien es el 422 de Pydantic, donde
// `detail` es una LISTA de errores por campo: ahí caía en JSON.stringify y al
// usuario le llegaba un choclo de JSON. Acá lo traducimos a "campo: qué pasa".
//
// Devuelve '' si no hay nada legible, para que el caller ponga SU fallback (que
// tiene contexto: "no se pudo guardar la posición" ≠ "no se pudo borrar").
export function errorMessage(e) {
  const detail = e?.payload?.detail
  if (typeof detail === 'string' && detail.trim()) return detail
  if (Array.isArray(detail)) {
    const partes = detail
      .map(d => {
        // loc = ['body', 'campo', ...] — el primer tramo es siempre dónde vino
        // (body/query/path) y al usuario no le dice nada.
        const campo = Array.isArray(d?.loc) ? d.loc.slice(1).join('.') : ''
        return campo ? `${campo}: ${d?.msg || 'valor inválido'}` : (d?.msg || '')
      })
      .filter(Boolean)
    if (partes.length) return partes.join(' · ')
  }
  return e?.message || ''
}

// La política de reintento (502/503/504, delays con jitter, no reintentar lo
// cancelado) vive en ./gatewayRetry.js — ahí la puede importar el test.
import { GATEWAY_ERRORS, withGatewayRetry } from './gatewayRetry'

// El mensaje de gateway decía "se está reiniciando — suele tardar menos de un
// minuto. Probá de nuevo." Las dos mitades pueden ser falsas y lo fueron:
//
//  · El 2026-08-10 el backend no estaba reiniciando: estaba COLGADO (una
//    migración de arranque se quedaba con el lock de escritura de SQLite y el
//    threadpool se llenaba). Duró mucho más de un minuto. La promesa mandaba a
//    la gente a esperar en vez de a reportarlo.
//  · "Probá de nuevo" es un consejo peligroso sobre una ESCRITURA: un 502 no
//    dice si el servidor llegó a procesar. Un usuario que quería darse de baja
//    vio el cartel y reintentó una cancelación que ya había ocurrido.
//
// Así que no prometemos duración, y separamos leer de escribir.
export function gatewayMessage({ write } = {}) {
  return write
    ? 'El servidor no respondió, así que no sabemos si la operación llegó a completarse. ' +
      'Revisá el estado antes de repetirla — si no cambió nada, volvé a intentar en un rato.'
    : 'No pudimos conectarnos con el servidor. Suele ser una actualización en curso: ' +
      'esperá un momento y recargá. Si sigue igual, escribinos a soporte.'
}

// Resuelve a qué cliente va un pedido: el explícito de `opts.clientId` gana
// sobre el contexto global. Un solo lugar para las 2 rutas que lo aceptan
// (req y upload); getBlob y chatStream siguen el contexto — no hay caso de uso
// que baje un CSV o chatee "a nombre de" un cliente sin haber entrado.
function clientIdFor(opts) {
  if (opts && opts.clientId != null) return String(opts.clientId)
  return _clientCtx?.id ? String(_clientCtx.id) : null
}

async function upload(path, formData, opts) {
  await frenoDeLaPestana()
  // En demo mode no soportamos imports (el wizard de CSV requiere parsing
  // server-side). Throw inmediato con mensaje claro.
  if (_demoDeLaPestana) {
    const err = new Error('En modo demo no podés importar archivos. Creá una cuenta gratis para subir tu CSV.')
    err.demoBlocked = true
    throw err
  }
  // No setear Content-Type — el browser agrega multipart/form-data con su boundary.
  // Contexto de cliente (Plan Asesor): mismo header que req() — sin esto el
  // import caía SILENCIOSAMENTE en la cuenta del asesor con el ctx activo.
  const upHeaders = {}
  const delPedido = _personaDeLaPestana
  const upCtxId = clientIdFor(opts)
  if (upCtxId) upHeaders['X-Rendi-Client-Id'] = upCtxId
  const doFetch = () => pedirAlServidor(path, {
    method: 'POST',
    headers: upHeaders,
    body: formData,
  }, { persona: delPedido })
  // El PREVIEW solo arma un borrador que el usuario todavía tiene que
  // confirmar: repetirlo es inofensivo. El CONFIRM no se reintenta solo
  // (podría duplicar la importación) — ahí el error se explica y decide
  // la persona.
  const isPreview = /\/preview(\?|$)/.test(path)
  const res = isPreview ? await withGatewayRetry(doFetch) : await doFetch()

  if (res.status === 401) throw sesionVencida(delPedido)
  if (!res.ok) {
    throw await buildHttpError(res, { write: !isPreview })
  }
  const datos = await res.json()
  if (!isPreview) avisarEscritura(path)
  return datos
}

// Variante para GETs que devuelven binarios (ej. CSV, PDF). Propaga errores
// con el mismo shape (status/payload) que el req() normal. En demo levanta
// un error explicativo.
async function getBlob(path) {
  await frenoDeLaPestana()
  if (_demoDeLaPestana) {
    const err = new Error('Las descargas no están disponibles en modo demo.')
    err.demoBlocked = true
    throw err
  }
  // Contexto de cliente (Plan Asesor): mismo header que req() — sin esto el
  // export CSV bajaba la cartera del ASESOR presentada como la del cliente.
  const blobHeaders = {}
  const delPedido = _personaDeLaPestana
  if (_clientCtx?.id) blobHeaders['X-Rendi-Client-Id'] = String(_clientCtx.id)
  const res = await pedirAlServidor(path, {
    method: 'GET',
    headers: blobHeaders,
  }, { persona: delPedido })
  if (res.status === 401) throw sesionVencida(delPedido)
  if (!res.ok) {
    throw await buildHttpError(res, { write: false })
  }
  return res.blob()
}

// Chat IA con streaming (SSE). Emite cada pedacito de texto vía onDelta(text)
// para que la UI lo muestre token por token. Los errores PRE-stream (429 cuota,
// 403 gate) llegan como HTTP non-200 y se parsean con buildHttpError → mismo
// shape que api.post (err.status/err.payload) para conservar la UX de errores
// (UpgradePromoCard, etc). Un error del LLM a mitad del stream llega como frame
// `error` y se lanza con el mismo shape. En demo mode no hay streaming real:
// usamos el mock y emitimos todo de una.
async function chatStream(body, { onDelta, onReset, onPaso, onPregunta, onVoz, signal } = {}) {
  await frenoDeLaPestana()
  if (_demoDeLaPestana) {
    const res = await req('POST', '/ai/chat', { ...body, stream: false })
    // El mock demo resuelve por setTimeout (inabortable): respetar el abort
    // acá — sin esto, reset()/"Nuevo" en demo dejaba una burbuja fantasma.
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }
    if (onPregunta && res?.pregunta) onPregunta(res.pregunta)
    if (onDelta && res?.reply) onDelta(res.reply)
    return { tier: res?.tier, portfolioChanged: !!res?.portfolio_changed }
  }

  // Contexto de cliente (Plan Asesor): la IA SIGUE al contexto — con ctx
  // activo el coach lee/escribe la cuenta del CLIENTE (IA per-cliente).
  const chatHeaders = { 'Content-Type': 'application/json' }
  const delPedido = _personaDeLaPestana
  if (_clientCtx?.id) chatHeaders['X-Rendi-Client-Id'] = String(_clientCtx.id)
  const res = await pedirAlServidor('/ai/chat', {
    method: 'POST',
    headers: chatHeaders,
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  }, { persona: delPedido })

  if (res.status === 401) throw sesionVencida(delPedido)
  if (!res.ok || !res.body) {
    throw await buildHttpError(res, { write: true })   // 429/403/500 → mismo shape que api.post
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let tier = null
  // El turno ESCRIBIÓ en la cartera (registro/undo por chat) — el caller
  // dispara el refresh de Cartera y del snapshot sin F5 del usuario.
  let portfolioChanged = false
  // Resumen hablado firmado (ver el frame `done` más abajo). null si el turno
  // no produjo uno — entonces la respuesta queda sólo escrita.
  let voz = null
  let streamErr = null
  // B-6 (audit IA #2): sin sentinel de fin, un stream CORTADO a mitad (Vercel
  // corta a 30s, red móvil, proxy) terminaba el reader sin frame terminal y se
  // devolvía como si la respuesta estuviera COMPLETA — el user leía media
  // respuesta creyendo que era toda. Solo `done`/`error` marcan fin legítimo.
  let sawTerminal = false

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let sep
    // Frames SSE separados por línea en blanco (\n\n).
    while ((sep = buf.indexOf('\n\n')) !== -1) {
      const frame = buf.slice(0, sep)
      buf = buf.slice(sep + 2)
      for (const line of frame.split('\n')) {
        if (!line.startsWith('data:')) continue   // ignora comentarios (`: ok`)
        const payload = line.slice(5).trim()
        if (!payload) continue
        let evt
        try { evt = JSON.parse(payload) } catch { continue }
        if (evt.t === 'delta') {
          if (onDelta && evt.d) onDelta(evt.d)
        } else if (evt.t === 'voz') {
          // El resumen hablado, FIRMADO, apenas el modelo lo terminó de
          // escribir — sin esperar a que dibuje las tarjetas. Son ~5 segundos
          // de silencio menos con la respuesta ya escrita en pantalla.
          // Sigue viniendo también en `done`: este frame lo ADELANTA, no lo
          // reemplaza, así un turno sin él (o un backend viejo) suena igual.
          if (evt.voz && typeof evt.voz.text === 'string' && typeof evt.voz.sig === 'string') {
            voz = { text: evt.voz.text, sig: evt.voz.sig }
            if (onVoz) onVoz(voz)
          }
        } else if (evt.t === 'pregunta') {
          // Turno del botón ✦: la pregunta la escribió el servidor (el
          // navegador mandó qué botón se tocó, no un texto). Llega antes que
          // el primer pedazo de respuesta para que la burbuja del usuario se
          // pinte arriba y recién después la de Rendi.
          if (onPregunta && evt.d) onPregunta(evt.d)
        } else if (evt.t === 'paso') {
          // Qué está haciendo Rendi ahora mismo ("Buscando los precios de hoy").
          // Es sólo para mostrar: no cambia la respuesta ni el flujo.
          if (onPaso && evt.d) onPaso(evt.d)
        } else if (evt.t === 'reset') {
          // B-13: el turno anterior terminó en tool_use — lo streameado hasta
          // acá era el PREÁMBULO ("déjame consultar…"), no la respuesta. El
          // caller limpia la burbuja y vuelve al loader.
          // Lo streameado era preámbulo: si ya se había arrancado el audio
          // con su voz, hablaba de algo que se acaba de borrar de la pantalla.
          voz = null
          if (onReset) onReset()
        } else if (evt.t === 'done') {
          sawTerminal = true
          tier = evt.tier ?? tier
          if (evt.portfolio_changed) portfolioChanged = true
          // El resumen HABLADO + su firma. Viene sólo en respuestas de
          // análisis (el registro de operaciones no se lee en voz alta) y
          // viaja acá, no en un delta, porque no es texto que el user LEA:
          // es el guion del audio. Se devuelve tal cual — cambiarle un
          // espacio rompe la firma y el backend lo rechaza.
          if (evt.voz && typeof evt.voz.text === 'string' && typeof evt.voz.sig === 'string') {
            voz = { text: evt.voz.text, sig: evt.voz.sig }
          }
        } else if (evt.t === 'error') {
          // Error del LLM a mitad de stream: lo guardamos y cortamos la lectura.
          sawTerminal = true
          const err = new Error(evt.message || 'Error en el chat')
          err.status = 503
          err.payload = { detail: { error: evt.code, message: evt.message } }
          streamErr = err
        }
      }
      if (streamErr) break
    }
    if (streamErr) break
  }
  try { reader.cancel() } catch {}
  if (streamErr) throw streamErr
  if (!sawTerminal) {
    const err = new Error('La respuesta se cortó antes de terminar.')
    err.truncated = true
    throw err
  }
  return { tier, portfolioChanged, voz }
}

// La sesión venció (401). Con su código, como los demás errores HTTP: sin él,
// quien distingue "el servidor contestó" de "se cortó en el camino" (los
// envíos masivos del panel admin) lo tomaba por un corte de red.
// 🔴 UN 401: LA SESIÓN DEL PEDIDO VENCIÓ. Una sola manera para las cuatro
// salidas (eran cuatro copias). Lo guardado («quién está logueado») se borra
// SÓLO si todavía es de quien mandó el pedido: un 401 que llegaba tarde borraba
// a la persona que acababa de entrar en otra pestaña, y esa pestaña se
// recargaba (re-test a ciegas 7). La página igual vuelve al inicio: la sesión
// de esta pestaña ya no está.
function sesionVencida(delPedido) {
  const guardada = personaGuardada()
  olvidarLaSesionSiEsDe(delPedido)
  if (guardada || delPedido) window.location.href = '/'
  return errorDeSesion()
}

function errorDeSesion() {
  const err = new Error('Unauthorized')
  err.status = 401
  return err
}

export const api = {
  get: (path, opts) => req('GET', path, undefined, opts),
  post: (path, body, opts) => req('POST', path, body, opts),
  put: (path, body, opts) => req('PUT', path, body, opts),
  patch: (path, body, opts) => req('PATCH', path, body, opts),
  delete: (path, body, opts) => req('DELETE', path, body, opts),
  upload,
  getBlob,
  chatStream,
}
