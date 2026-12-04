// ResumenCartera — /resumen-cartera: el último resumen de tu cartera, adentro de Rendi.
// ═══════════════════════════════════════════════════════════════════════════
// Es adonde llevan la notificación del resumen (resumen_cartera.URL_ULTIMO) y
// «Leer el último» de Alertas (pedido de Nico, 2026-12-03: como el resumen del
// mercado, que tiene «Leer el de hoy»).
//
// El texto es el MISMO del mail: el servidor lo vuelve a armar con
// `contenido_del_mail` desde lo que guardó al mandarlo (GET
// /api/resumen-cartera/ultimo). Uno solo, como /resumen: el de hoy reemplaza al
// de ayer, y si el que hay no es de hoy se dice de qué día es.
//
// Trae plata tuya: con «Ocultar saldos» prendido, los montos se tapan (los %
// quedan, como en la Cartera).
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import Panel from '../components/Panel'
import { usePrivacy } from '../contexts/PrivacyContext'
import { api } from '../utils/api'
import { fechaLarga, hoyArgentina } from './ResumenMercado'

/** Tapa los montos de un renglón («+US$ 250,00» → «+US$ •••»), deja los %. */
export function taparMontos(texto) {
  return String(texto || '').replace(/US\$ [\d.]+(,\d+)?/g, 'US$ •••')
}

export function subtituloDelResumenDeCartera(resumen, hoy = hoyArgentina()) {
  if (!resumen) return 'Cuánto ganó o perdió tu cartera al cierre de cada día hábil.'
  if (resumen.fecha === hoy) return `El de hoy, ${fechaLarga(resumen.fecha)}.`
  return `El último que te llegó, del ${fechaLarga(resumen.fecha)}. ` +
    'Cuando llegue uno nuevo, reemplaza a este.'
}

const conMayuscula = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '')

export default function ResumenCartera() {
  const { hidden } = usePrivacy()
  const [estado, setEstado] = useState({ cargando: true, error: false, resumen: null })

  function cargar() {
    setEstado(e => ({ ...e, cargando: true, error: false }))
    return api.get('/resumen-cartera/ultimo')
      .then(d => setEstado({ cargando: false, error: false, resumen: (d && d.resumen) || null }))
      // Sin dato no se dice «no tenés ninguno»: sería mentira si el servidor
      // sólo tardó. Se avisa y se ofrece reintentar.
      .catch(() => setEstado({ cargando: false, error: true, resumen: null }))
  }

  useEffect(() => { cargar() }, [])

  const { cargando, error, resumen } = estado
  const ver = (t) => (hidden ? taparMontos(t) : t)

  return (
    <div className="page-shell">
      <PageHeader
        title="Resumen de tu cartera"
        subtitle={cargando || error ? undefined : subtituloDelResumenDeCartera(resumen)}
      />

      {cargando && (
        <Panel className="max-w-2xl">
          <div className="text-sm text-ink-3">Cargando el resumen…</div>
        </Panel>
      )}

      {!cargando && error && (
        <Panel className="max-w-2xl">
          <div className="text-sm text-ink-2">
            No pudimos traer el resumen.{' '}
            <button type="button" onClick={cargar} className="text-rendi-accent hover:underline">
              Reintentar
            </button>
          </div>
        </Panel>
      )}

      {!cargando && !error && !resumen && (
        <Panel className="max-w-2xl">
          <div className="text-sm text-ink-1">Todavía no te llegó ningún resumen de tu cartera.</div>
          <div className="text-xs text-ink-3 mt-1.5 leading-relaxed">
            Sale los días hábiles a las 18:30, cuando ya cerraron la Bolsa argentina y Wall Street. Se
            prende en <Link to="/alertas?tab=crear" className="text-rendi-accent hover:underline">Alertas</Link>.
          </div>
        </Panel>
      )}

      {!cargando && !error && resumen && (
        <Panel className="max-w-2xl" padding="lg">
          <h2 className="text-lg font-semibold text-ink-0 tabular">{ver(resumen.titulo)}</h2>
          <p className="text-sm text-ink-2 mt-1.5">{conMayuscula(resumen.detalle)}</p>
          <ul className="mt-4 space-y-2.5">
            {(resumen.lineas || []).map((l, i) => (
              <li key={i} className="text-[15px] text-ink-1 leading-relaxed tabular">{ver(l)}</li>
            ))}
          </ul>
          <p className="text-xs text-ink-2 leading-relaxed mt-8 pt-4 border-t border-line/40">
            Lo que se movió el precio de cada activo es el de la Cartera, en la rueda de hoy. Te
            llega cada día hábil al cierre; lo cambiás o lo apagás en{' '}
            <Link to="/alertas?tab=crear" className="text-rendi-accent hover:underline">Alertas</Link>.
          </p>
        </Panel>
      )}
    </div>
  )
}
