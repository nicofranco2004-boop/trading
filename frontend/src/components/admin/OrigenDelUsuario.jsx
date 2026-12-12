// OrigenDelUsuario — de dónde llegó UNA cuenta: lo que abre el botón ⓘ de cada
// fila de la lista de usuarios de /admin (pages/Admin.jsx).
// ════════════════════════════════════════════════════════════════════════════
// 🔴 POR QUÉ (12/12/2026). El panel «Registros por origen» cuenta cuántos se
// registraron por canal y por anuncio, pero no dice de dónde vino cada persona:
// ante un registro nuevo no había forma de ver si entró por un anuncio.
//
// Los datos los arma el servidor (`describir` en backend/canal_de_origen.py,
// dentro de cada fila de /api/admin/users): el canal y su nombre son los MISMOS
// del panel, así que una cuenta nunca dice «Meta (anuncios)» acá y otra cosa
// allá. Este componente sólo los ordena en palabras:
//   · con origen: el canal (y el sitio o la app, si se sabe), el anuncio de Meta
//     si el link lo traía, lo que quedó anotado tal cual y la primera visita
//     (en hora argentina y cuánto antes de registrarse: la columna «Registro»
//     está en la hora del servidor, y comparar las dos confundía);
//   · sin origen y creada antes de que se anotara (`antes_de_anotar`): eso, y no
//     «Sin dato», que daría a entender que entró sin link;
//   · sin origen después: «Sin dato» con sus causas, sumando la que el panel no
//     dice y es la más común con anuncios: vio el anuncio en un aparato (el
//     celular) y se registró en otro (la compu), donde el origen no viaja.
// Sistema visual nuevo: Geist, rótulos sans sentence-case, colores del tema.

const ART = { timeZone: 'America/Argentina/Buenos_Aires', dateStyle: 'short', timeStyle: 'short' }

// El servidor guarda las horas en UTC, sin zona (`2026-12-11 14:30:00`) o con
// `Z`. Es la hora de la columna «Registro» de la tabla (3 h más que Argentina).
function leerUtc(valor) {
  if (!valor) return null
  const s = String(valor).trim().replace(' ', 'T')
  const fecha = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`)
  return Number.isNaN(fecha.getTime()) ? null : fecha
}

/** La primera visita en hora de Argentina. null si no se puede leer. */
export function primeraVisita(visto) {
  const fecha = leerUtc(visto)
  return fecha ? `${fecha.toLocaleString('es-AR', ART)} (hora argentina)` : null
}

/** Cuánto antes de registrarse fue la primera visita: «12 minutos antes de
 *  registrarse». Es lo que importa (¿se registró enseguida o volvió días
 *  después?) y no depende de en qué hora está cada columna. null si falta una
 *  de las dos o si da al revés. */
export function antesDeRegistrarse(visto, creado) {
  const a = leerUtc(visto), b = leerUtc(creado)
  if (!a || !b || b < a) return null
  const min = Math.round((b - a) / 60000)
  const [n, u] = min < 60 ? [min, 'minuto'] : min < 48 * 60 ? [Math.round(min / 60), 'hora'] : [Math.round(min / 1440), 'día']
  return n === 0 ? 'el mismo minuto en que se registró' : `${n} ${u}${n === 1 ? '' : 's'} antes de registrarse`
}

function Dato({ rotulo, children }) {
  return (
    <div className="flex gap-2">
      <dt className="w-32 shrink-0 text-ink-3">{rotulo}</dt>
      <dd className="text-ink-1 min-w-0 break-words">{children}</dd>
    </div>
  )
}

export default function OrigenDelUsuario({ origen, creado }) {
  if (!origen) return <p className="text-xs text-ink-3">El servidor no mandó el origen de esta cuenta.</p>
  const { codigo, anuncio, visto, canal, canal_nombre: nombre, explica, fuente, antes_de_anotar: antes } = origen

  if (canal === 'sin_dato') {
    return (
      <div className="text-xs space-y-1">
        <p className="font-medium text-ink-0">De dónde llegó: {antes ? 'no se anotaba todavía' : 'sin dato'}</p>
        {antes ? (
          <p className="text-ink-2">Se registró antes del 19/10/2026, cuando Rendi todavía no anotaba de dónde llega cada uno.</p>
        ) : (
          <p className="text-ink-2">
            El link no traía código y el navegador no dijo de dónde venía. {explica}. También pasa si vio
            el anuncio en un aparato (el celular) y se registró en otro (la compu): ahí el origen no viaja.
          </p>
        )}
      </div>
    )
  }

  const cuando = primeraVisita(visto)
  const cuanto = antesDeRegistrarse(visto, creado)
  return (
    <div className="text-xs space-y-1.5">
      <p className="font-medium text-ink-0">De dónde llegó: {nombre}{fuente && fuente !== nombre ? ` · ${fuente}` : ''}</p>
      <dl className="space-y-1">
        {anuncio && <Dato rotulo="Anuncio">{anuncio}</Dato>}
        <Dato rotulo="Lo que se anotó">{codigo}</Dato>
        {cuando && <Dato rotulo="Primera visita">{cuando}{cuanto ? `, ${cuanto}` : ''}</Dato>}
        <Dato rotulo="Qué entra acá">{explica}</Dato>
      </dl>
    </div>
  )
}
