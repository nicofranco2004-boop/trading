// CrearAlerta — la pestaña «Crear alerta» de /alertas.
// ═══════════════════════════════════════════════════════════════════════════
// Las cuatro cosas que Rendi te puede avisar, una al lado de la otra, para elegir:
//   • Resumen del mercado: un mail por día hábil. Se PRENDE, no se arma.
//   • Resumen de tu cartera: cuánto ganó o perdió al cierre de cada día hábil
//     (18:30), y los viernes también la semana. Se prende eligiendo por dónde
//     llega: mail, notificación, las dos, o no recibirlo (useResumenCartera).
//   • Aviso de precio: abre el formulario (AlertaForm), que adentro elige entre
//     «llega a un precio» y «se mueve un %».
//   • Señal técnica: el mismo formulario, en «Señal técnica» (cruza su
//     promedio de 200 días, el RSI, el máximo del año, o una línea o un canal
//     que dibujaste). También se arma con el «Avisame» de cada tarjeta de la
//     ficha técnica y del cartel de tu línea elegida.
// Lo que ya armaste vive en la otra pestaña (MisAlertas).
//
// Las dos tarjetas llevan las marcas del tutorial de novedades
// (components/tour/pasos.js): el tutorial abre esta pestaña con ?tab=crear y
// resalta cada una. Van en las tarjetas, que están SIEMPRE en pantalla en esta
// pestaña, prendido o no el resumen.
//
// Sistema visual: generación nueva — Panel como superficie (rounded-xl),
// rótulos sans sentence-case, números con `tabular`.
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Sunrise, Target, Check, LineChart, Wallet } from 'lucide-react'
import Panel from '../Panel'
import Pill from '../Pill'
import ResumenMercadoCuerpo from './ResumenMercadoCuerpo'
import AvisoNotificaciones from '../AvisoNotificaciones'
import { CANALES_RESUMEN_CARTERA, porDonde } from '../../hooks/useResumenCartera'

// El ejemplo es FIJO y el mismo para todos, a propósito (decisión de Nico, sep
// 2026): el mail real ya llega a la casilla, ocupaba media pantalla y gastaba una
// llamada al modelo por clic para enseñar un formato que no cambia. Escrito a
// mano sobre resúmenes reales, con datos inventados y dichos.
const EJEMPLO = {
  titular: 'El petróleo sube y presiona a las tasas',
  mercado: [
    'El crudo subió 4% por tensiones en Medio Oriente. Cuando la energía se ' +
    'encarece, presiona la inflación de todo el mundo. Por eso el mercado ' +
    'espera que los bancos centrales tarden más en bajar las tasas.',
    'En Argentina, el riesgo país cerró en 490 puntos. Es lo que el mercado ' +
    'cobra de más por prestarle al país, y subió por la caída de los bonos.',
  ],
  tu_cartera: [
    'YPFD y PAMP acompañan la suba del petróleo. GGAL cae con los bonos, ' +
    'como suele pasar con los bancos cuando sube el riesgo país.',
  ],
  agenda: [
    { ticker: 'AAPL', label: 'Reporte trimestral' },
    { ticker: 'AL30', label: 'Cupón + amortización' },
  ],
}

const BOTON = 'inline-flex items-center justify-center h-11 px-5 rounded-lg bg-data-violet text-white text-sm font-semibold hover:bg-rendi-violet-hover disabled:opacity-50 transition-colors'
/** La tarjeta del resumen de tu cartera. `cartera` = useResumenCartera();
 *  `onElegir(canal)` lo guarda (y pide permiso de notificaciones si hace falta)
 *  y devuelve si se guardó; `push` = usePushNotifications() de la página, para
 *  avisar AHÍ MISMO si en este dispositivo las notificaciones no se pueden
 *  activar.
 *
 *  Se ve como la del resumen del mercado (pedido de Nico, 2026-12-03: «una vez
 *  que selecciono se cierra»): apagado, «Activar»; prendido, «Te llega por …»
 *  con «Cambiar» y «Leer el último». Las opciones se abren sólo para elegir y se
 *  cierran al guardar. Son las del resumen de los sábados («Tus señales»: las
 *  mismas palabras, con «No recibirlo» para apagarlo). Mientras se guarda NO se
 *  apagan (perderían el foco del teclado): el toque se ignora. Al cerrarse, el
 *  foco vuelve al botón que las abrió. */
function TarjetaResumenCartera({ cartera, onElegir, push }) {
  const [eligiendo, setEligiendo] = useState(false)
  const abridor = useRef(null)
  const devolverFoco = useRef(false)
  const conPush = cartera.canal === 'push' || cartera.canal === 'ambos'

  useEffect(() => {
    if (!eligiendo && devolverFoco.current) {
      devolverFoco.current = false
      abridor.current?.focus()
    }
  }, [eligiendo])

  const cerrar = () => { devolverFoco.current = true; setEligiendo(false) }
  async function elegir(c) {
    if (c === cartera.canal || cartera.guardando) return
    const ok = await onElegir(c)
    if (ok !== false) cerrar()
  }

  // Las opciones: para prenderlo, sin «No recibirlo»; para cambiarlo, con.
  const opciones = CANALES_RESUMEN_CARTERA.filter(c => cartera.prendido || c.id !== 'no')
  return (
    <Panel padding="lg" className="flex flex-col gap-4">
      <div className="w-12 h-12 rounded-xl bg-bg-2 flex items-center justify-center text-rendi-pos" aria-hidden="true">
        <Wallet size={24} strokeWidth={1.75} />
      </div>
      <div className="flex-1 space-y-1.5">
        <h2 id="resumen-cartera-titulo" className="text-lg font-semibold text-ink-0">Resumen de tu cartera</h2>
        <p className="text-sm text-ink-2 leading-relaxed">
          Cada día hábil a las 18:30, cuando ya cerraron la Bolsa argentina y Wall Street: cuánto ganó o perdió tu cartera en el día, en dólares. Los viernes, también la semana.
        </p>
      </div>
      {cartera.error ? (
        <p className="text-sm text-ink-2">
          No pudimos leer tu configuración.{' '}
          <button type="button" onClick={cartera.cargar} className="text-data-violet hover:underline">Reintentar</button>
        </p>
      ) : eligiendo ? (
        <div className="space-y-2">
          <p id="resumen-cartera-por-donde" className="text-sm text-ink-1">¿Por dónde te llega?</p>
          <div className="flex flex-col gap-1.5" role="group" aria-labelledby="resumen-cartera-por-donde"
            aria-busy={cartera.guardando || undefined}>
            {opciones.map(c => {
              const on = cartera.cargado && cartera.canal === c.id
              return (
                <button key={c.id} type="button" aria-pressed={on} disabled={!cartera.cargado}
                  onClick={() => elegir(c.id)}
                  className={`flex items-center gap-2.5 text-left text-[13.5px] px-3 py-2.5 min-h-[40px] rounded-lg border transition disabled:opacity-50 ${cartera.guardando ? 'opacity-60' : ''} ${
                    on ? 'border-data-violet bg-data-violet/10 text-ink-0' : 'border-line bg-bg-1 text-ink-1 hover:text-ink-0'}`}>
                  <span aria-hidden="true" className={`w-3.5 h-3.5 rounded-full flex-none box-border ${on ? 'border-4 border-data-violet' : 'border border-ink-3'}`} />
                  {c.label}
                </button>
              )
            })}
          </div>
          <button type="button" onClick={cerrar} className="text-sm text-data-violet hover:underline">
            Cancelar
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {cartera.prendido ? (
            <>
              <span className="inline-flex items-center gap-1.5 h-11 text-sm text-rendi-pos">
                <Check size={16} strokeWidth={2.25} aria-hidden="true" /> Te llega {porDonde(cartera.canal)}
              </span>
              <button type="button" ref={abridor} onClick={() => setEligiendo(true)}
                className="text-sm text-data-violet hover:underline">
                Cambiar
              </button>
              <Link to="/resumen-cartera" className="text-sm text-data-violet hover:underline">Leer el último</Link>
            </>
          ) : (
            <button type="button" ref={abridor} className={BOTON} disabled={!cartera.cargado}
              onClick={() => setEligiendo(true)}>
              Activar
            </button>
          )}
        </div>
      )}
      {/* Pidió notificación y en este dispositivo no se pueden activar: se dice
          acá, donde lo eligió (antes sólo en «Mis alertas», y acá decía «Listo»). */}
      {conPush && push?.motivo && (
        <AvisoNotificaciones motivo={push.motivo} plataforma={push.plataforma} origen="alertas" />
      )}
    </Panel>
  )
}

export default function CrearAlerta({ resumen, cartera, onElegirCanalCartera, push, onCrearAviso, onCrearTecnica, alTope, alertsMax, puedeMovimiento }) {
  const [verEjemplo, setVerEjemplo] = useState(false)

  return (
    <div className="space-y-4">
      <p className="text-[15px] text-ink-1">¿Qué querés que te avisemos?</p>

      <div className="grid gap-4 sm:grid-cols-2">
        {/* Resumen del mercado */}
        <Panel padding="lg" className="flex flex-col gap-4" data-tour="resumen-mercado">
          <div className="w-12 h-12 rounded-xl bg-bg-2 flex items-center justify-center text-rendi-warn" aria-hidden="true">
            <Sunrise size={24} strokeWidth={1.75} />
          </div>
          <div className="flex-1 space-y-1.5">
            <h2 className="text-lg font-semibold text-ink-0">Resumen del mercado</h2>
            <p className="text-sm text-ink-2 leading-relaxed">
              Un mail cada día hábil a las 11:00 con lo que pasó en el mercado y lo que toca a tus activos.
            </p>
          </div>
          {resumen.error ? (
            <p className="text-sm text-ink-2">
              No pudimos leer tu configuración.{' '}
              <button type="button" onClick={resumen.cargar} className="text-data-violet hover:underline">Reintentar</button>
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {resumen.prendido ? (
                <span className="inline-flex items-center gap-1.5 h-11 text-sm text-rendi-pos">
                  <Check size={16} strokeWidth={2.25} /> Ya te llega
                </span>
              ) : (
                <button type="button" className={BOTON} disabled={!resumen.cargado}
                  onClick={() => resumen.cambiar(true)}>
                  Activar
                </button>
              )}
              <button type="button" onClick={() => setVerEjemplo(v => !v)} aria-expanded={verEjemplo}
                className="text-sm text-data-violet hover:underline">
                {verEjemplo ? 'Ocultar el ejemplo' : 'Ver un ejemplo'}
              </button>
              {resumen.prendido && (
                <Link to="/resumen" className="text-sm text-data-violet hover:underline">Leer el de hoy</Link>
              )}
            </div>
          )}
          {verEjemplo && (
            <div className="border-t border-line pt-3 space-y-3">
              <p className="text-xs text-ink-2">
                Un ejemplo con datos inventados, para que veas el formato. El tuyo se arma con las noticias del día y tus activos.
              </p>
              <ResumenMercadoCuerpo resumen={EJEMPLO} compacto />
            </div>
          )}
        </Panel>

        {/* Resumen de tu cartera */}
        {cartera && <TarjetaResumenCartera cartera={cartera} onElegir={onElegirCanalCartera} push={push} />}

        {/* Aviso de precio */}
        <Panel padding="lg" className="flex flex-col gap-4" data-tour="nueva-alerta">
          <div className="w-12 h-12 rounded-xl bg-bg-2 flex items-center justify-center text-data-blue" aria-hidden="true">
            <Target size={24} strokeWidth={1.75} />
          </div>
          <div className="flex-1 space-y-1.5">
            <h2 className="text-lg font-semibold text-ink-0">Aviso de precio</h2>
            <p className="text-sm text-ink-2 leading-relaxed">
              Te avisamos cuando un activo llega al precio que elegís, o cuando sube o cae más de un %.
              {!puedeMovimiento && <> <Pill tone="info">El % es de Plus</Pill></>}
            </p>
          </div>
          {alTope ? (
            <p className="text-sm text-ink-1">
              Llegaste al máximo de tu plan (<span className="tabular">{alertsMax}</span>).{' '}
              <Link to="/config?tab=planes" className="text-data-violet font-medium hover:underline">Ver planes</Link>
            </p>
          ) : (
            <div>
              <button type="button" className={BOTON} onClick={onCrearAviso}>
                Crear aviso
              </button>
            </div>
          )}
        </Panel>

        {/* Señal técnica */}
        <Panel padding="lg" className="flex flex-col gap-4">
          <div className="w-12 h-12 rounded-xl bg-bg-2 flex items-center justify-center text-data-violet" aria-hidden="true">
            <LineChart size={24} strokeWidth={1.75} />
          </div>
          <div className="flex-1 space-y-1.5">
            <h2 className="text-lg font-semibold text-ink-0">Señal técnica</h2>
            <p className="text-sm text-ink-2 leading-relaxed">
              Te avisamos cuando un activo cruza su promedio de 200 o de 50 días, cuando su impulso (RSI) cruza 30 o 70, cuando cierra en su máximo del año, o cuando el precio toca una línea o sale de un canal que dibujaste en su gráfico. Las líneas y los canales se miran durante la rueda; lo demás, una vez por día con el cierre.
            </p>
          </div>
          {alTope ? (
            <p className="text-sm text-ink-1">
              Llegaste al máximo de tu plan (<span className="tabular">{alertsMax}</span>).{' '}
              <Link to="/config?tab=planes" className="text-data-violet font-medium hover:underline">Ver planes</Link>
            </p>
          ) : (
            <div>
              <button type="button" className={BOTON} onClick={onCrearTecnica}>
                Crear aviso técnico
              </button>
            </div>
          )}
        </Panel>
      </div>
    </div>
  )
}
