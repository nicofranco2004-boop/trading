// GraficoTecnico — la pestaña «Gráfico» de Análisis técnico (?tab=grafico):
// SÓLO el gráfico, para hacer tus análisis, como en TradingView (Nico, 30/10;
// propuesta aprobada: https://claude.ai/artifact/4Yr7u5rXnHZW4ADuYizC8t).
//   · Arriba a la izquierda, el activo: un botón que abre el buscador (los
//     últimos que miraste, tu cartera, tu lista y lo demás de la app).
//   · Se acuerda en qué activo lo dejaste (utils/graficoTecnico.js, en este
//     navegador) y lo pone en la dirección (?activo=GGAL), así recargar o
//     mandar el link abre el mismo. Es el MISMO activo que el de la pestaña
//     «Backtesting» (hooks/useActivoDelGrafico.js), que usa también este
//     renglón del activo (`Encabezado`).
//   · Cambiar de activo no borra nada: tus dibujos se guardan solos en tu
//     cuenta, por activo y por moneda (utils/dibujos.js).
// ════════════════════════════════════════════════════════════════════════════
// El gráfico es EL de la ficha (LecturaTecnica, sin tocarlo) con lo que le pasa
// la ficha, armado por la MISMA cuenta (hooks/useFichaDelActivo.js): tu precio,
// tus compras y «Desde que lo tenés» salen igual que en /activo/:ticker. El
// botón del activo va en su propio renglón, arriba de los botones del gráfico,
// y no en el lugar de su título: el gráfico no dibuja ese renglón mientras
// carga la primera vez ni con un activo sin historia de precios (un bono, uno
// que el servidor no pudo traer), y el botón desaparecía — sin él no había cómo
// cambiar de activo. En pantalla completa no está: se achica y se cambia.
//
// En la compu (Nico, 08/12, mejora 2 del lienzo FHVyLjTbctHgYQSLmfsJcq) los
// botones del gráfico (pantalla completa, velas/línea, plazo, moneda,
// indicadores) suben a ese MISMO renglón del activo, a la derecha — el gráfico
// los manda a un hueco que deja `Encabezado` —, y el gráfico se estira hasta el
// borde de abajo de la ventana (LecturaTecnica `hastaAbajo`); el análisis queda
// debajo, bajando. En el celular todo sigue como antes: los botones en su
// propio renglón y el gráfico del alto de siempre.
//
// Una sola pantalla para compu y celular (R6): en el celular el buscador ocupa
// el ancho de la pantalla.
//
// Al costado del gráfico, tu lista (components/ListaDelGrafico.jsx, como en
// TradingView; Nico, 10/11): en la compu un panel a la derecha que se abre y
// se cierra; en el celular, la misma lista como una hoja que sube desde abajo
// (el botón «Tu lista» del renglón del activo). Tocar un activo de la lista lo
// abre acá, por el mismo camino que el buscador. La lista vive AFUERA del
// gráfico de cada activo: cambiar de activo no la arma de nuevo (no vuelve
// arriba ni se cierra). Sus datos son los de la página (`lista`: useListaTecnica,
// que Análisis técnico pide una vez para todas sus pestañas).
//
// La sección «Gráfico» (menú, arriba de todo; Nico, 09/12/2026: «como poner
// TradingView y en 2 segundos ya estás en el gráfico») es ESTA misma pantalla
// con `pantallaEntera` (pages/Grafico.jsx): una capa fija sobre toda la página,
// sin el menú de Rendi, de entrada. Arriba, en el mismo renglón del activo,
// «Volver» (a la pantalla de antes, o al inicio si se entró directo) y «Ver
// análisis técnico» (la pestaña Gráfico de Análisis técnico con el MISMO
// activo: el gráfico con lo que detecta Rendi abajo). El buscador y tu lista
// siguen ahí (en la pantalla completa del gráfico de la ficha no están: hay
// que achicar para cambiar de activo). En el celular, lo mismo: el gráfico
// hasta abajo y tu lista como la hoja que sube.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useNavigationType } from 'react-router-dom'
import { ArrowLeft, ChevronDown, Search, X } from 'lucide-react'
import LecturaTecnica from '../components/asset/LecturaTecnica'
import ListaDelGrafico, { BotonDeLaLista, useVistaDeLaLista } from '../components/ListaDelGrafico'
import { useListaDelGrafico } from '../hooks/useListaDelGrafico'
import useCerrarAlTocarAfuera from '../hooks/useCerrarAlTocarAfuera'
import AssetTypeBadge from '../components/AssetTypeBadge'
import Skeleton from '../components/Skeleton'
import { useAdvisorContext } from '../contexts/AdvisorContext'
import { useAsesorEnSuNivel } from '../hooks/useAsesorEnSuNivel'
import { useActivoDelGrafico } from '../hooks/useActivoDelGrafico'
import { useFichaDelActivo } from '../hooks/useFichaDelActivo'
import { api } from '../utils/api'
import { urlDeActivo } from '../utils/buscadorRapido'
import { nombreDelCliente } from '../utils/navegacion'
import {
  activoValido, avisoDelBuscador, filtrosDelBuscador, motivoDeLaFalla, opcionesDelBuscador, CAPA_DEL_GRAFICO, MARGEN_DE_LA_CAPA,
} from '../utils/graficoTecnico'
import { cuantosClientes } from '../utils/listaTecnica'
import { claseDelFondo, useFondoDelGrafico } from '../utils/fondoDelGrafico'

// Cuántos de los últimos que miraste van al lado del botón (el resto, en el buscador).
const CHIPS = 3
// Cuánto espera el buscador a tu cartera y tu lista antes de avisar.
const ESPERA_MAXIMA_MS = 15000
// Lo que dice el pie del buscador en el Gráfico (en Backtesting no hay dibujos).
const PIE_DEL_GRAFICO = 'Al cambiar de activo, tus dibujos del que estabas quedan guardados en él.'

// La capa de la sección «Gráfico»: LA MISMA que la pantalla completa del
// gráfico (utils/graficoTecnico.js, CAPA_DEL_GRAFICO), así lo que ya se ve bien ahí
// (los menús del gráfico, el buscador) se ve bien acá.

/** La dirección de Análisis técnico con este activo abierto en su pestaña
 *  Gráfico (la de entrada). */
export const urlDelAnalisis = (activo) => `/analisis-tecnico?activo=${encodeURIComponent(activo)}`

/** `lista`: la de la página (useListaTecnica). Sin ella (otra pantalla que
 *  monte sólo el gráfico), la lista del costado pide la suya.
 *  `pantallaEntera`: la sección «Gráfico» (ver arriba). */
export default function GraficoTecnico({ lista = null, pantallaEntera = false }) {
  const { clientCtx } = useAdvisorContext()
  const cliente = nombreDelCliente(clientCtx)
  // El asesor en su nivel: sin cartera propia (la lista del costado no ofrece
  // «Cartera»; lo de sus clientes está en Tu lista).
  const libro = useAsesorEnSuNivel()
  // El activo abierto, el mismo que el de Backtesting (hooks/useActivoDelGrafico).
  const { activo, setActivo, recientes, enfocar, elegir, abierto } = useActivoDelGrafico()
  const datos = useListaDelGrafico(lista)
  const vista = useVistaDeLaLista()
  // Lo que sabe la ficha del activo abierto (tus lotes, si es de BYMA), para la
  // ficha corta de la lista: la misma cuenta que /activo/:ticker.
  const [deLaFicha, setDeLaFicha] = useState(null)
  const onFicha = useCallback((x) => setDeLaFicha(x), [])
  // Los botones del gráfico van al final del renglón del activo (Nico, 08/12:
  // mejora 2 del lienzo, un renglón menos antes del gráfico). `lugar`: el hueco
  // del renglón donde los pone el gráfico (LecturaTecnica, `botonesEn`). En la
  // compu el renglón se parte si no entra; en el celular es UNA fila que se
  // desliza de costado, como TradingView (Nico, 09/12/2026, «cambiá lo de
  // arriba»): antes eran cuatro renglones, 228 px antes del gráfico.
  const [lugar, setLugar] = useState(null)
  // En el celular la lista es una hoja que tapa la mitad de abajo: al abrirla,
  // la página sube hasta el gráfico para que quede a la vista arriba de la hoja
  // (como en el lienzo). Debajo de la barra de arriba del celular, que es fija.
  const filaDelGrafico = useRef(null)
  const alternarLista = () => {
    const abrir = !vista.abierta
    vista.cambiar({ abierta: abrir })
    const el = filaDelGrafico.current
    // En la sección «Gráfico» la página de atrás no se mueve: el gráfico ya
    // está arriba, a la vista sobre la hoja.
    if (!abrir || vista.compu || pantallaEntera || !el || typeof window === 'undefined') return
    const barra = parseFloat(window.getComputedStyle?.(document.documentElement)?.getPropertyValue('--alto-barra-celular')) || 0
    window.scrollTo?.({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - barra - 8), behavior: 'smooth' })
  }
  // En la sección «Gráfico», la página de atrás queda quieta mientras tanto
  // (como en la pantalla completa del gráfico: LecturaTecnica, `grande`).
  useEffect(() => {
    if (!pantallaEntera || typeof document === 'undefined') return undefined
    const antes = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = antes }
  }, [pantallaEntera])

  // Cómo llegaste a la sección «Gráfico», mirado UNA vez al entrar: con un
  // toque adentro de Rendi (el menú, un link: 'PUSH') o desde afuera (un
  // favorito, la dirección escrita, recargar: 'POP'). Después ya no sirve
  // preguntarlo: al abrir el activo la página lo anota en la dirección
  // (?activo=) y eso cuenta como otro cambio.
  const llegada = useNavigationType()
  // El color de fondo elegido para el gráfico: en el celular la sección entera
  // va de ese color, de borde a borde (utils/fondoDelGrafico.js).
  const fondo = useFondoDelGrafico()
  const [desdeAdentro] = useState(() => llegada === 'PUSH')

  // En el celular, los botones del gráfico van en una barra que flota abajo,
  // al alcance del pulgar (como TradingView; Nico, 10/12/2026: «armá lo de
  // TV»). `--abajo-del-grafico` es lo que ocupa: el gráfico lo deja libre al
  // medir hasta dónde llega (LecturaTecnica, `ajustar`). En la compu, 0.
  const entera = (hijos) => (pantallaEntera
    ? <div className={`${CAPA_DEL_GRAFICO} ${claseDelFondo(fondo)} ${LUGAR_DE_LA_BARRA_DE_ABAJO}`} data-seccion="grafico">{hijos}</div>
    : hijos)
  if (!activo) return entera(<Cargando />)
  const lado = <BotonDeLaLista abierta={vista.abierta} onAlternar={alternarLista} />
  return entera(
    <div className="flex flex-col gap-2">
      {/* Se arma de nuevo con cada activo (`key`): el botón nuevo toma el foco.
          En la sección, con su margen en el celular (el gráfico va de borde a borde). */}
      <div className={pantallaEntera ? MARGEN_DE_LA_CAPA : ''}>
      <Encabezado key={activo} activo={activo} recientes={recientes} cliente={cliente} enfocar={enfocar} onElegir={elegir}
        lista={lista} arribaDeTodo={pantallaEntera}
        antes={pantallaEntera ? <Volver atras={desdeAdentro} /> : null}
        extra={pantallaEntera
          ? <Link to={urlDelAnalisis(activo)} data-capa="ver-analisis-tecnico"
            className="shrink-0 whitespace-nowrap text-[13px] font-medium text-data-violet hover:underline px-1">Ver análisis técnico →</Link>
          : null}
        fin={lado}
        lugarDeBotones={setLugar} botonesAbajo={pantallaEntera} />
      </div>
      <div ref={filaDelGrafico} className="flex items-stretch gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <GraficoDe key={activo} activo={activo} onTuyo={(s) => setActivo(s)} onAbierto={abierto} onFicha={onFicha}
            hastaAbajo={vista.compu || pantallaEntera} botonesEn={lugar} pantallaEntera={pantallaEntera} />
        </div>
        <ListaDelGrafico datos={datos} activo={activo} onElegir={elegir} deLaFicha={deLaFicha} vista={vista}
          cliente={cliente} recientes={recientes} libro={libro} enCapa={pantallaEntera} />
      </div>
    </div>,
  )
}

// «Volver», arriba a la izquierda de la sección «Gráfico»: a la pantalla de
// antes si llegaste desde adentro de Rendi (`atras`); si entraste directo (un
// favorito, la dirección escrita), al inicio — «atrás» te sacaría de Rendi.
// Cambiar de activo adentro no suma pasos al «atrás» (useActivoDelGrafico).
// La barra que flota abajo en el celular, con los botones del gráfico: cada
// cuánto es una vela, el período y la moneda, línea o velas, compartir,
// deshacer. Si no entran, se desliza de costado. Va debajo de «Tu lista» (que
// en el celular es una hoja que sube desde abajo, z-60): abierta, la tapa. En
// la compu (`sm:`) vuelve a ser el hueco de siempre, en la fila de arriba.
// Su alto (44 de los botones + 8 de relleno + 2 de borde + 8 de margen = 62)
// es el que deja libre el gráfico: LUGAR_DE_LA_BARRA_DE_ABAJO, un poco más.
const BARRA_DE_ABAJO = 'max-sm:fixed max-sm:inset-x-2 max-sm:bottom-2 max-sm:z-[55] max-sm:flex max-sm:overflow-x-auto scrollbar-none ' +
  'max-sm:rounded-xl max-sm:border max-sm:border-line-2 max-sm:bg-bg-raised/95 max-sm:p-1 max-sm:shadow-lg'
const LUGAR_DE_LA_BARRA_DE_ABAJO = '[--abajo-del-grafico:64px] sm:[--abajo-del-grafico:0px]'

function Volver({ atras = false }) {
  const navigate = useNavigate()
  const volver = () => (atras ? navigate(-1) : navigate('/'))
  return (
    <button type="button" onClick={volver} data-capa="volver" aria-label="Volver a Rendi" title="Volver a Rendi, con su menú"
      className="shrink-0 inline-flex items-center gap-1.5 min-h-11 min-w-11 sm:min-h-9 sm:min-w-0 justify-center sm:px-2.5 rounded-lg text-[13px] font-medium text-ink-1 hover:text-ink-0 hover:bg-bg-2 transition-colors">
      <ArrowLeft size={16} aria-hidden="true" />
      <span className="sr-only sm:not-sr-only">Volver</span>
    </button>
  )
}

function GraficoDe({ activo, onTuyo, onAbierto, onFicha, hastaAbajo = false, botonesEn = null, pantallaEntera = false }) {
  // Lo tenés con otro nombre (pediste GGAL.BA y tu lote es GGAL de IOL; BTC y
  // tu lote es BTC-USD): el tuyo, con tu precio y tus compras. Lo decide la
  // ficha, que sabe en qué mercado está cada lote (tu GGAL de Schwab NO es
  // GGAL.BA). Sólo si ese nombre se puede abrir y es otro: si no («BRK B», con
  // un espacio), el gráfico sigue con lo pedido en vez de quedarse esperando.
  const ficha = useFichaDelActivo(activo, {
    conCotizacion: false,
    aceptaOtroNombre: (s) => { const a = activoValido(s); return !!a && a !== activo },
  })
  useEffect(() => {
    if (ficha.otroNombre) onTuyo(activoValido(ficha.otroNombre))
    else if (!ficha.loading) onAbierto(activo)
  }, [ficha.otroNombre, ficha.loading]) // eslint-disable-line react-hooks/exhaustive-deps
  // A la lista: «Lo tenés» (tus lotes, la cuenta de la ficha) y si se mira en BYMA.
  useEffect(() => {
    if (!ficha.loading && !ficha.otroNombre) onFicha?.({ activo, agg: ficha.agg, accionLocal: ficha.accionLocal })
  }, [ficha.loading, ficha.otroNombre, ficha.agg, ficha.accionLocal]) // eslint-disable-line react-hooks/exhaustive-deps

  if (ficha.loading) return <Skeleton className="h-[420px] w-full rounded-xl" />
  if (!ficha.grafico) {
    return (
      <div className="bg-bg-1 border border-line rounded-xl px-4 py-6 text-[14px] text-ink-1">
        Los fondos comunes no tienen gráfico de precios: se valúan una vez por día, por el valor de la cuotaparte.
        Elegí otro activo arriba a la izquierda.
      </div>
    )
  }
  return <LecturaTecnica key={`${activo}|${ficha.accionLocal}`} titulo={null} {...ficha.grafico} soloGrafico hastaAbajo={hastaAbajo} botonesEn={botonesEn} pantallaEntera={pantallaEntera} />
}

function Cargando() {
  return (
    <div className="flex flex-col gap-2" aria-busy="true">
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-[420px] w-full rounded-xl" />
    </div>
  )
}

// Arriba del gráfico: el activo (abre el buscador), los últimos que miraste y
// la ficha completa. Lo usa también la pestaña «Backtesting» (pages/Backtesting.jsx),
// con su propio `pie` del buscador (null: sin pie). `extra`: lo que va después
// de «Ver ficha» (en la sección «Gráfico», «Ver análisis técnico»). `fin`: lo
// que va al final, quieto (el botón «Tu lista» del celular). `lista`: la de la
// página (useListaTecnica), de donde el buscador del asesor en su nivel saca lo
// de sus clientes. `lugarDeBotones`: si viene, al final del renglón queda un
// hueco para los botones del gráfico (lo llena LecturaTecnica con `botonesEn`)
// y, en el celular, el renglón pasa a ser UNA fila que se desliza de costado,
// como TradingView, con `antes` y `fin` quietos en las puntas. `antes`: lo que
// va al principio (en la sección «Gráfico», «Volver»). `arribaDeTodo`: la
// sección «Gráfico» tapa la barra de arriba del celular, así que el buscador se
// cuelga del borde de la pantalla y no de abajo de esa barra. `botonesAbajo`:
// en el celular, el hueco de los botones del gráfico no va en la fila sino en
// una barra que flota abajo de todo (sección «Gráfico», como TradingView).
export function Encabezado({ activo, recientes, cliente, enfocar, onElegir, pie = PIE_DEL_GRAFICO, extra = null, fin = null, lista = null, lugarDeBotones = null, antes = null, arribaDeTodo = false, botonesAbajo = false }) {
  const [abierto, setAbierto] = useState(false)
  const caja = useRef(null)
  const boton = useRef(null)
  const otros = recientes.filter(s => s !== activo).slice(0, CHIPS)
  // Al cerrar el buscador, el teclado vuelve al botón (como el ⌘K). Si elegiste
  // otro activo, este renglón se arma de nuevo: el botón nuevo toma el foco al
  // aparecer (`autoFocus` de React no lo hacía: medido en el navegador, quedaba
  // en la página).
  const cerrar = () => { setAbierto(false); boton.current?.focus?.() }
  useEffect(() => { if (enfocar) boton.current?.focus?.() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // La fila que se desliza: el menú del buscador y los de los botones van
  // fijos en la pantalla (si no, la fila los cortaría). En la compu se parte.
  // Es `relative` para que lo que va `absolute` adentro (los textos para el
  // lector de pantalla, `sr-only`) quede adentro de ella: si no, se medía
  // contra la caja de afuera y estiraba la sección 260 px a la derecha, con
  // una barra de desplazamiento abajo de todo (visto en el navegador, 09/12).
  // En el celular, primero el activo y enseguida los botones del gráfico
  // (cada cuánto es una vela, el período), como TradingView; los links, al
  // final. En la compu, el orden de siempre.
  const enUnaFila = !!lugarDeBotones
  const primero = enUnaFila ? 'order-first lg:order-none' : ''
  return (
    <div ref={caja} className={`relative flex items-center gap-2 text-ink-0 ${enUnaFila ? '' : 'flex-wrap'}`}>
      {antes}
      <div data-fila-de-arriba={enUnaFila ? '' : undefined}
        className={enUnaFila ? 'relative flex min-w-0 flex-1 items-center gap-2 overflow-x-auto scrollbar-none lg:flex-wrap lg:overflow-visible' : 'contents'}>
      <button ref={boton} type="button" onClick={() => setAbierto(a => !a)} aria-haspopup="dialog" aria-expanded={abierto}
        aria-label={`Cambiar de activo (ahora: ${activo})`} data-capa="activo" data-tour="grafico-activo"
        className={`${primero} shrink-0 inline-flex items-center gap-2 min-h-11 sm:min-h-9 pl-2.5 pr-3 rounded-lg border border-line-3 bg-bg-2 hover:border-ink-3 transition-colors`}>
        <Search size={15} aria-hidden="true" className="text-ink-1" />
        <span className="text-[16px] font-semibold tracking-tight">{activo}</span>
        <ChevronDown size={14} aria-hidden="true" className={`text-ink-2 transition-transform ${abierto ? 'rotate-180' : ''}`} />
      </button>
      {otros.length > 0 && (
        <div className="shrink-0 flex items-center gap-1.5" role="group" aria-label="Últimos que miraste">
          {otros.map(s => (
            <button key={s} type="button" onClick={() => onElegir(s)}
              className="shrink-0 inline-flex items-center min-h-11 sm:min-h-8 px-2.5 rounded-full border border-line text-[13px] font-medium text-ink-1 hover:text-ink-0 hover:border-ink-3 transition-colors">
              {s}
            </button>
          ))}
        </div>
      )}
      <Link to={urlDeActivo(activo)} className="shrink-0 whitespace-nowrap text-[13px] font-medium text-data-violet hover:underline px-1">Ver ficha →</Link>
      {extra}
      {/* Con el alto de los botones desde el principio: llegan con el gráfico, y
          si el renglón crecía 2 px al llegar, la lista del costado (que se mide
          al abrir) quedaba 3 px más abajo que el gráfico. */}
      {lugarDeBotones && <div ref={lugarDeBotones} className={`${primero} lg:ml-auto shrink-0 min-h-11 sm:min-h-[38px] ${botonesAbajo ? BARRA_DE_ABAJO : ''}`}
        data-lugar="botones-del-grafico" data-abajo={botonesAbajo ? '' : undefined} />}
      </div>
      {fin}
      {abierto && (
        <Buscador activo={activo} recientes={recientes} cliente={cliente} caja={caja} pie={pie} lista={lista}
          arribaDeTodo={arribaDeTodo} onCerrar={cerrar}
          onElegir={(s) => { cerrar(); onElegir(s) }} />
      )}
    </div>
  )
}

// El buscador. No dice cuántos dibujos hay en cada activo: contados de la copia
// del navegador, en una compu compartida mostraba los de la persona anterior
// (auditoría 30/10; hoy esa copia va a nombre de su dueño, utils/dibujos.js).
function Buscador({ activo, recientes, cliente, caja, pie, lista: deLaPagina, arribaDeTodo = false, onCerrar, onElegir }) {
  // El asesor en su nivel no tiene cartera propia: en lugar de «Tu cartera»,
  // «De tus clientes» (Nico, 02/12/2026). Lo de sus clientes NO se pide acá:
  // son las `tenencias` de la lista de la página (useListaTecnica, el MISMO
  // pedido de «Tu lista», que el servidor arma con el libro del asesor), así
  // que el buscador y «Tu lista» muestran lo mismo. Sin la lista de la página
  // (otra pantalla que monte el buscador suelto), sin ese filtro.
  const libro = useAsesorEnSuNivel()
  const conClientes = libro && !!deLaPagina
  const filtros = filtrosDelBuscador({ libro, cliente }).filter(f => f.id !== 'cartera' || !libro || conClientes)
  const clientes = conClientes ? deLaPagina.tenencias : null
  const deTusClientes = !conClientes ? null
    : deLaPagina.error ? { estado: 'error', motivo: 'no llegó «Tu lista» de Análisis técnico' }
      : deLaPagina.cargando ? { estado: 'cargando' } : { estado: 'listo' }
  const [consulta, setConsulta] = useState('')
  const [filtro, setFiltro] = useState('todo')
  const [marcado, setMarcado] = useState(0)
  const [datos, setDatos] = useState({ posiciones: [], lista: [] })
  // Cómo vino cada una: 'cargando' | 'listo' | 'error' (con su motivo). Una
  // falla ya no se toma como «no tenés nada»: el filtro «Tu cartera» quedaba
  // vacío sin decir por qué (02/11).
  const [estado, setEstado] = useState({ cartera: { estado: 'cargando' }, lista: { estado: 'cargando' } })
  const [vuelta, setVuelta] = useState(0)
  const campo = useRef(null)

  // Tu cartera y tu lista: se piden al abrir (no al entrar a la pestaña), cada
  // una por su lado (si la lista tarda, tu cartera no la espera). «Reintentar»
  // las vuelve a pedir; mientras tanto queda lo que había. Un pedido no tiene
  // tope de tiempo (utils/api): a los ESPERA_MAXIMA_MS se avisa y se ofrece
  // «Reintentar» en vez de «Trayendo…» para siempre; si después llega, se usa.
  useEffect(() => {
    let vivo = true
    const relojes = []
    const pedir = (que, ruta, leer) => {
      setEstado(e => ({ ...e, [que]: { estado: 'cargando' } }))
      let llego = false
      relojes.push(setTimeout(() => {
        if (vivo && !llego) setEstado(e => ({ ...e, [que]: { estado: 'error', motivo: `tardó más de ${ESPERA_MAXIMA_MS / 1000} s` } }))
      }, ESPERA_MAXIMA_MS))
      api.get(ruta)
        .then(r => {
          const filas = leer(r)
          if (!Array.isArray(filas)) throw new Error('respuesta inesperada')
          llego = true
          if (!vivo) return
          setDatos(d => ({ ...d, [que === 'cartera' ? 'posiciones' : 'lista']: filas }))
          setEstado(e => ({ ...e, [que]: { estado: 'listo' } }))
        })
        .catch(err => {
          llego = true
          if (vivo) setEstado(e => ({ ...e, [que]: { estado: 'error', motivo: motivoDeLaFalla(err) } }))
        })
    }
    if (!conClientes) pedir('cartera', '/positions', r => r)
    pedir('lista', '/watchlist', r => r?.items)
    return () => { vivo = false; relojes.forEach(clearTimeout) }
  }, [vuelta, conClientes])
  useEffect(() => { campo.current?.focus?.() }, [])

  // Tocar afuera cierra (el Esc lo maneja el buscador: `teclaEnElBuscador`).
  useCerrarAlTocarAfuera(true, caja, onCerrar, { esc: false })

  const secciones = useMemo(
    () => opcionesDelBuscador({ consulta, filtro, recientes, cliente, ...datos, clientes }),
    [consulta, filtro, recientes, cliente, datos, clientes])
  const filas = secciones.flatMap(s => s.filas)
  const aviso = avisoDelBuscador({
    consulta, filtro, secciones, cliente, ...estado, posiciones: datos.posiciones, seguidos: datos.lista,
    clientes, ...(deTusClientes ? { cartera: deTusClientes } : {}),
  })
  // «Reintentar»: lo que falló. Lo de los clientes es el pedido de la página.
  const reintentar = () => {
    setVuelta(v => v + 1)
    if (deTusClientes?.estado === 'error') deLaPagina.reintentar?.()
  }
  useEffect(() => { setMarcado(0) }, [consulta, filtro])
  // La opción marcada con las flechas, siempre a la vista.
  const lista = useRef(null)
  useEffect(() => {
    lista.current?.querySelector?.(`#grafico-op-${marcado}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [marcado])

  // Esc cierra desde cualquier parte del buscador (el campo, un filtro, una
  // opción); las flechas y Enter, desde el campo.
  function teclaEnElBuscador(e) {
    if (e.key === 'Escape') { e.preventDefault(); onCerrar() }
  }
  function tecla(e) {
    if (e.key === 'ArrowDown') {
      e.preventDefault(); setMarcado(i => Math.min(filas.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault(); setMarcado(i => Math.max(0, i - 1))
    } else if (e.key === 'Enter' && filas[marcado]) {
      e.preventDefault(); onElegir(filas[marcado].simbolo)
    }
  }

  let n = -1
  return (
    // En la compu, colgado del botón. En el celular y en la tablet, a todo el
    // ancho (colgado del botón, en una tablet vertical con el menú abierto se
    // salía por la derecha), arriba de la página. En el celular, no más alto que
    // media pantalla: el teclado tapa la otra mitad (el alto de la pantalla no
    // se achica cuando aparece, ni en iPhone ni en Android).
    <div role="dialog" aria-label="Buscar un activo" onKeyDown={teclaEnElBuscador}
      className={`fixed inset-x-3 ${arribaDeTodo ? 'top-2' : 'top-[calc(var(--alto-barra-celular,80px)_+_8px)]'} z-[80] lg:absolute lg:inset-x-auto lg:left-0 lg:top-full lg:mt-1.5 lg:w-[34rem] max-h-[45vh] lg:max-h-[70vh] flex flex-col rounded-xl border border-line-2 bg-bg-raised shadow-lg overflow-hidden`}>
      <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-line">
        <Search size={17} aria-hidden="true" className="text-ink-1 shrink-0" />
        <label htmlFor="grafico-buscar" className="sr-only">Buscar un activo</label>
        <input id="grafico-buscar" ref={campo} value={consulta} onChange={e => setConsulta(e.target.value)} onKeyDown={tecla}
          placeholder="Ticker o nombre: GGAL, Apple, bitcoin…" autoComplete="off" spellCheck="false"
          role="combobox" aria-expanded="true" aria-controls="grafico-opciones"
          aria-activedescendant={filas[marcado] ? `grafico-op-${marcado}` : undefined}
          className="flex-1 min-w-0 bg-transparent outline-none text-[16px] text-ink-0 placeholder:text-ink-3" />
        <button type="button" onClick={onCerrar} aria-label="Cerrar el buscador"
          className="inline-flex items-center justify-center min-h-10 min-w-10 sm:min-h-8 sm:min-w-8 rounded text-ink-2 hover:text-ink-0">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="flex gap-1.5 px-3.5 py-2 border-b border-line overflow-x-auto scrollbar-none" role="group" aria-label="Qué mostrar">
        {filtros.map(f => (
          <button key={f.id} type="button" onClick={() => setFiltro(f.id)} aria-pressed={filtro === f.id}
            className={`shrink-0 min-h-9 sm:min-h-7 px-2.5 rounded-full border text-[12.5px] font-medium whitespace-nowrap transition-colors ${
              filtro === f.id ? 'border-rendi-accent bg-rendi-accent/15 text-ink-0' : 'border-line text-ink-1 hover:text-ink-0'}`}>
            {f.label}
          </button>
        ))}
      </div>
      {aviso && (
        <div role="status" className="px-3.5 py-3 border-b border-line text-[13px] text-ink-1">
          <p>
            {aviso.texto}
            {aviso.reintentar && (
              // El botón desaparece al tocarlo: el foco vuelve al campo (si
              // no, Esc y las flechas dejaban de andar).
              <button type="button" onClick={() => { reintentar(); campo.current?.focus?.() }}
                className="ml-1.5 inline-flex items-center min-h-10 sm:min-h-0 font-medium text-data-violet hover:underline">
                Reintentar
              </button>
            )}
          </p>
          {aviso.detalle && <p className="mt-0.5 text-[12px] text-ink-2">Detalle: {aviso.detalle}</p>}
        </div>
      )}
      <div id="grafico-opciones" ref={lista} role="listbox" aria-label="Activos" className="overflow-y-auto py-1">
        {secciones.length === 0 && !aviso && (
          <p className="px-3.5 py-4 text-[13px] text-ink-2">
            {consulta.trim() ? 'No encontramos ese activo. Probá con el ticker (GGAL, AAPL, BTC).' : 'Escribí el ticker o el nombre de un activo.'}
          </p>
        )}
        {secciones.map(sec => (
          <div key={sec.titulo} role="group" aria-label={sec.titulo}>
            <div className="px-3.5 pt-2.5 pb-1 text-[11.5px] font-semibold text-ink-2">{sec.titulo}</div>
            {sec.filas.map(f => {
              n += 1
              const i = n
              return (
                <button key={`${sec.titulo}:${f.simbolo}`} id={`grafico-op-${i}`} type="button" role="option"
                  aria-selected={i === marcado} onMouseEnter={() => setMarcado(i)} onClick={() => onElegir(f.simbolo)}
                  className={`w-full flex items-center gap-3 min-h-11 px-3.5 py-1.5 text-left ${i === marcado ? 'bg-bg-2' : ''}`}>
                  <span className="w-20 shrink-0 text-[14.5px] font-semibold text-ink-0 truncate">{f.simbolo}</span>
                  <span className="flex-1 min-w-0 text-[13px] text-ink-1 truncate">
                    {f.origen === 'escrito' ? `Abrir «${f.simbolo}»` : f.nombre || ''}
                  </span>
                  {f.clientes?.length > 0 && (
                    <span title={f.clientes.join(', ')} className="shrink-0 text-[12px] text-ink-2">{cuantosClientes(f.clientes)}</span>
                  )}
                  {f.origen !== 'escrito' && <AssetTypeBadge type={f.tipo} />}
                  {f.simbolo === activo && <span className="shrink-0 text-[12px] text-ink-2">abierto</span>}
                </button>
              )
            })}
          </div>
        ))}
      </div>
      {pie && <p className="px-3.5 py-2 border-t border-line text-[12px] text-ink-2">{pie}</p>}
    </div>
  )
}
