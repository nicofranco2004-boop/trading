// BotonGoogle — «Continuar con Google», arriba del formulario de pages/Login.jsx
// (en «Registrarse» y en «Iniciar sesión»), con el aviso de los legales abajo y
// el separador «o con tu mail».
//
// El botón lo dibuja Google (Google Identity Services, un iframe suyo): no se
// puede imitar con uno propio, porque lo que devuelve —el `credential`, un JWT
// firmado por Google— sólo lo da su botón. Este componente NO habla con nuestro
// servidor: le pasa el `credential` a Login.jsx, que lo manda a
// /api/auth/google y entra por AuthContext.entrar (la puerta única de la
// sesión, que vigila __guards__/puerta-de-la-sesion.test.js).
//
// Apagado por defecto: sin VITE_GOOGLE_CLIENT_ID en la compilación no se carga
// nada de Google y la pantalla queda idéntica (Login.jsx ni lo monta). El
// script de Google se pide recién acá, sólo en esta pantalla, y una sola vez.
// Si no carga (bloqueador, sin red), el bloque entero desaparece: queda el
// formulario de siempre, sin un botón muerto ni un separador colgado.
//
// Lo que permite la política de seguridad (frontend/vercel.json): el script en
// script-src, sus estilos en style-src, el iframe del botón en frame-src y sus
// pedidos en connect-src, todos bajo https://accounts.google.com/gsi/.
import { useEffect, useRef, useState } from 'react'
import { useTheme } from '../contexts/ThemeContext'

// SÓLO la clave, nunca `import.meta.env` como valor: Vite pegaría el objeto
// entero (con los datos del deploy) en el sitio. Ver
// __guards__/build-sin-datos-del-deploy.test.js.
const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || ''
export const GOOGLE_DISPONIBLE = !!CLIENT_ID

const SCRIPT_GIS = 'https://accounts.google.com/gsi/client'
// El ancho más grande que acepta el botón de Google.
const ANCHO_MAXIMO = 400

let cargando = null
function cargarGoogle() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google)
  if (cargando) return cargando
  cargando = new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = SCRIPT_GIS
    s.async = true
    s.onload = () => (window.google?.accounts?.id ? resolve(window.google) : reject(new Error('gis')))
    s.onerror = () => {
      // Se puede volver a intentar la próxima vez que se abra la pantalla.
      cargando = null
      s.remove()
      reject(new Error('gis'))
    }
    document.head.appendChild(s)
  })
  return cargando
}

// Google se inicializa UNA vez por página (inicializarlo de nuevo le pisa la
// configuración y lo avisa en la consola). La respuesta va al componente que
// esté montado ahora, no al primero que lo inicializó.
let inicializado = false
let alResponder = null

export default function BotonGoogle({ onCredencial, ocupado = false }) {
  const caja = useRef(null)
  const tema = useTheme()
  const oscuro = tema?.dark ?? true
  const [fallo, setFallo] = useState(false)
  const recibir = useRef(onCredencial)
  recibir.current = onCredencial

  useEffect(() => {
    if (!CLIENT_ID) return undefined
    let vivo = true
    cargarGoogle()
      .then((google) => {
        if (!vivo || !caja.current) return
        alResponder = (r) => recibir.current?.(r?.credential || null)
        if (!inicializado) {
          google.accounts.id.initialize({
            client_id: CLIENT_ID,
            callback: (r) => alResponder?.(r),
            ux_mode: 'popup',
            auto_select: false,
            cancel_on_tap_outside: true,
          })
          inicializado = true
        }
        // El mismo ancho que el formulario (Google lo pide en píxeles).
        const ancho = Math.min(ANCHO_MAXIMO, Math.max(200, Math.round(caja.current.offsetWidth || 320)))
        caja.current.innerHTML = ''
        google.accounts.id.renderButton(caja.current, {
          type: 'standard',
          theme: oscuro ? 'filled_black' : 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          logo_alignment: 'center',
          width: ancho,
          locale: 'es-419',
        })
      })
      .catch(() => { if (vivo) setFallo(true) })
    return () => { vivo = false }
  }, [oscuro])

  useEffect(() => () => { alResponder = null }, [])

  if (!CLIENT_ID || fallo) return null

  return (
    <div className="mb-4">
      {/* Mientras se entra, el botón no se puede volver a tocar (el iframe de
          Google no tiene «disabled»: se le cortan los clics desde afuera). */}
      <div
        ref={caja}
        className={`flex justify-center min-h-11 ${ocupado ? 'pointer-events-none opacity-50' : ''}`}
        aria-busy={ocupado ? 'true' : undefined}
      />
      <p className="mt-2 text-center text-xs text-ink-3 leading-relaxed">
        Al continuar con Google aceptás los{' '}
        <a href="/terminos" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">
          Términos y Condiciones
        </a>
        {' '}y la{' '}
        <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">
          Política de Privacidad
        </a>
      </p>
      <div className="mt-4 flex items-center gap-3" role="separator" aria-label="o con tu mail">
        <span className="h-px flex-1 bg-line" aria-hidden="true" />
        <span className="text-xs text-ink-3">o con tu mail</span>
        <span className="h-px flex-1 bg-line" aria-hidden="true" />
      </div>
    </div>
  )
}
