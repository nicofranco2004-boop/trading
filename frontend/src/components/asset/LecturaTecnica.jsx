// LecturaTecnica — el gráfico técnico y su lectura en la ficha del activo.
// ════════════════════════════════════════════════════════════════════════════
// Gráfico de precio con las medias de 50 y 200 días, las Bandas de Bollinger
// (prendidas de entrada, Nico 28/10: apagadas no las encontraba; su ojito de la
// leyenda las apaga junto con su tarjeta), tu precio promedio y tus
// compras y ventas; la fuerza del movimiento (RSI) abajo; y tarjetas en
// castellano. El Fibonacci muestra la capa del último tramo de suba o bajada (o del impulso de 5 ondas de Elliott)
// (CapaFibonacci.jsx) y las ondas de Elliott un conteo posible (CapaElliott.jsx).
// Cada capa se prende y se apaga desde la barra de herramientas del costado
// (BarraGrafico.jsx): todo arranca prendido y se recuerda lo que cada uno apaga. Se mide en
// DÓLARES por defecto: un CEDEAR en pesos sube con el dólar aunque la empresa
// no se mueva (ver backend/tecnico.py).
//
// Encima del gráfico, los balances («B») y dividendos («D») de la empresa con
// lo que se movió el precio (GET /api/tecnico/{asset}/eventos), el modo «Medir
// entre dos puntos» y el rango «Desde que lo tenés». Debajo de las tarjetas,
// «Cuánto se mueve este papel» (backend/movimiento.py). Todo es lo que YA pasó:
// nada de esto anticipa nada. Las palabras: utils/cuantoSeMueve.js.
//
// Los números vienen de GET /api/tecnico (las velas que se guardan de noche, o
// que el servidor baja en el momento si nadie seguía el activo). Sirve también
// para un activo que no tenés: sin lotes no hay tu precio, tus compras ni
// «Contra lo que pagaste». Si no hay velas (un bono/fondo, o el servidor no las
// pudo traer), se muestra el gráfico de 30 días de siempre (`AssetMiniChart`).
//
// Una sola vista para compu y celular (R6): el gráfico es `width: 100%`, los
// precios del eje van en su propia columna a la derecha (no tapan la línea) y
// las tarjetas se acomodan en la grilla. Colores sólo por variables del tema
// (R8): `rgb(var(--token))` en el SVG, que sigue al modo claro y al oscuro.
// Lo que cambia en un gráfico angosto (el celular) se decide por el ancho del
// GRÁFICO, que él mismo mide, nunca por el de la pantalla: abre con lo reciente
// (diasRecientes) y, si los dividendos se pisarían, muestra sólo los balances
// (dividendosAmontonados).
//
// «Compartir» (CompartirGrafico.jsx) arma una imagen de lo que se ve para
// WhatsApp (utils/imagenGrafico.js), sin nada de tu cartera.
//
// Debajo del RSI, la fuerza de la tendencia en dos franjas: el ADX con su línea
// de 23 y las barras del Squeeze (el combo «DMI/ADX/KEYLEVEL» + «SQZMOM_LB» de
// TradingView), con su tarjeta «Fuerza de la tendencia».
//
// «✦ Analizar con Mervall-E» (ResumenMervalle.jsx): en la ficha, dentro de «La
// lectura de hoy» (el párrafo a pedido, uno por activo y por día, que ven todos,
// y las preguntas para seguir en el chat); en la pestaña «Gráfico», que no tiene
// esa tarjeta, debajo de la leyenda.
//
// En la pestaña «Gráfico», en la compu (Nico, 08/12), el gráfico se estira
// hasta el borde de abajo de la ventana (`hastaAbajo`) y sus botones suben al
// renglón del activo de esa página (`botonesEn`). En la ficha no cambia nada.

import { cloneElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import useCerrarAlTocarAfuera from '../../hooks/useCerrarAlTocarAfuera'
import { Bell, ChevronDown, LineChart, Maximize2, Minimize2, Redo2, RotateCcw, Trash2, Undo2 } from 'lucide-react'
import { usePrivacy } from '../../contexts/PrivacyContext'
import AssetMiniChart from '../home/AssetMiniChart'
import ManijaDeAlto, { altoDelPanel, altosGuardados, guardarAltos, olvidarAltos } from './ManijaDeAlto'
import BarraGrafico, { BarraFavoritas, BotonLapiz, CAPAS_DE_FABRICA, LeyendaIndicadores, capasGuardadas, guardarCapas, olvidarCapas, sonDeFabrica, TIPO_DE_FABRICA } from './BarraGrafico'
import { lecturasDeLaLista, diaDeLaLectura, verConPrevia } from '../../utils/lecturaDeLaLista'
import MiniIndicador from './MiniIndicador'
import CapaFibonacci, { COLOR_FIB, ID_FIB_AUTO, TarjetaFibonacci, preciosDeLaCapa, trazosDelFibonacci, ventanaDelTramo, ventanaDesde } from './CapaFibonacci'
import CapaElliott, { COLOR_ELLIOTT, ID_ELL_AUTO, TarjetaElliott, fechaDelConteo, preciosDelConteo, trazosDelConteo } from './CapaElliott'
import CapaDibujos, { anchoDelCanal, colorDe, marcaDeEscala, posicionBajo, preciosAlBorde, trazosDeDibujos } from './CapaDibujos'
import CompartirGrafico from './CompartirGrafico'
import LecturaDeHoy, { AvisoDeHoy } from './LecturaDeHoy'
import TarjetasPorTema from './TarjetasPorTema'
import Banderitas, { CartelDeNotas, banderitaEn, banderitasEnVista, esClaveDeGrupo, esClaveDeTesis } from './NotasGrafico'
import { BotonMervalle, PanelMervalle, useResumenMervalle } from './ResumenMervalle'
import { BotonAvisame, BotonAvisameLinea, alertaDeLinea, useAvisosTecnicos, senalDeTarjeta } from '../alerts/AvisameTecnico'
import { api, getClientContext } from '../../utils/api'
import { factorDeFechas, fechaDeLaMira, marcasDeFechas, marcasDePrecioEn, empezarAMano, correrAMano, estirarAMano, arrastreDentroDelTope } from '../../utils/ejesGrafico'
import { ESCALA_DE_FABRICA, anchoQueVale, armarEscala, cabeEnLaEscala, escalaDe, esLog, ladoDeAfuera, largoEnEje, precioALaAltura, precioCorrido, rangoConAire } from '../../utils/escalaPrecio'
import { PRIORIDAD, taparRotulos } from '../../utils/rotulos'
import { GROSOR, barraEnPixeles, caminoDeCajas, escalaDelAparato, pixelesDelAparato, velaEnPixeles } from '../../utils/velasNitidas'
import { ANCHO_DEL_GRAFICO, archivoDelGrafico, specDelGrafico } from '../../utils/imagenGrafico'
// Lo que queda libre abajo del gráfico estirado hasta el borde (`hastaAbajo`):
// el mismo margen de la lista del costado, así los dos terminan a la misma altura.
import { MARGEN_ABAJO_PX, CAPA_DEL_GRAFICO, MARGEN_DE_LA_CAPA } from '../../utils/graficoTecnico'
// Arrastrar una manija (la columna de precios, la fila de fechas, el gráfico)
// no selecciona la página (Nico, 10/12, en Safari).
import { cortarSeleccion, esEditable } from '../../utils/sinSeleccion'
import { claseDelFondo, elegirFondo, useFondoDelGrafico } from '../../utils/fondoDelGrafico'
import {
  DIBUJOS_MAXIMOS, copiaLocal, etiquetasDe, diaDelPunto, dibujoCorrido, dibujoTocado, dibujosDelServidor, dibujosGuardados, guardarDibujos, idNuevo,
  marcarSubidos, PINCEL_MAXIMO, COLORES_DIBUJO, colorDeLosNuevos, recordarColor, precioRedondo, puntasDe, puntoDelDia, subirDibujos,
  limpiarNota, useDuenoDeLaCopia, posicionNueva, resultadoDePosicion, favoritasGuardadas, guardarFavoritas,
} from '../../utils/dibujos'
import { CON_TEXTO, FIGURAS, SIMBOLOS, analizarTriangulo, pasoDe, regresion, simboloDe, textosDelTriangulo, toquesDe } from '../../utils/figuras'
import { IconoDe } from './IconosHerramientas'
import {
  haciaDondeVa,
  RSI_CASTIGADO, RSI_ESTIRADO, ADX_CLAVE, fmtAdx, tarjetas, conAvisosDeHoy, tarjetaBandas, lineaPromedio, marcas, variacionDeHoy,
  indiceDeFecha, tendenciasDistintas, velaCompleta, velasSemanales, zoomVentana, zoomEnElTope, moverVentana, RUEDAS_MINIMAS,
  ventanaInicial, margenDerecho, futuroMaximo, sumarVelaDeHoy, textoVelaDeHoy, notaDeLaMoneda, sinPrecioEnPesos,
  mismaCuenta, fmtVolumen, pasosDelArrastre, pasoDeInercia, velocidadAlSoltar, INERCIA, extremosVisibles,
} from '../../utils/tecnico'
import { useVelaDeHoy } from '../../hooks/useVelaDeHoy'
import { cierreDeVela, textoCuenta } from '../../utils/cierreDeVela'
import {
  medicion as medirEntre, pctConSigno, primeraCompra, puntosDesde, tarjetasMovimiento, textoGrupo, textoMedicion,
} from '../../utils/cuantoSeMueve'
import {
  INTERVALOS_POR_HORA, esIntradia, fechaHoraCorta, fechaHoraDeLaMira, marcasDeHoras, primeraVelaDelDia, textoEnCurso,
  textoMedicionPorHora, ubicadorPorHora, useVelasPorHora, velasRecientes,
} from '../../utils/velasPorHora'
import { proximoTic } from '../../utils/preciosEnVivo'
import { borrar as borrarDelAlmacen, guardar as guardarEnAlmacen, leer as leerDelAlmacen } from '../../utils/almacen'
import { CATALOGO } from '../../utils/catalogoDelAlmacen'

const v = (t) => `rgb(var(--${t}))`
// El cursor del mouse sobre el gráfico según el puntero elegido en la barra
// (Nico, 08/12): la cruz, un punto (sin flecha: el punto se dibuja), la flecha
// de siempre o la goma de borrar.
const CLASE_PUNTERO = { cruz: 'cursor-crosshair', punto: 'cursor-none', flecha: 'cursor-default', goma: 'cursor-default' }

const COLOR = {
  precio: v('ink-0'),
  media200: v('rendi-accent'),
  // Naranja categórico, no celeste: con el azul de la media de 200 tenían la
  // misma luminosidad en modo claro y para un daltónico eran la misma línea.
  media50: v('cat-orange'),
  promedio: v('ink-2'),
  // Balances y dividendos: violeta de la marca y verde azulado, que se
  // distinguen también por claridad (no sólo por el tono) y por la letra.
  balance: v('data-violet'),
  dividendo: v('cat-teal'),
  medir: v('rendi-accent'),
  // Tus dibujos (líneas de tendencia y horizontales): cian, que no es ninguna
  // de las capas calculadas.
  dibujo: v('data-cyan'),
  // Bandas de Bollinger: verde oliva. No se confunde con el azul de la de 200,
  // el naranja de la de 50, el magenta del Fibonacci ni el verde azulado de
  // los dividendos.
  bandas: v('cat-olive'),
}
// Los colores de las líneas en los dibujitos del panel «Indicadores»
// (MiniIndicador.jsx): los mismos de arriba, no otros.
const COLORES_MINI = { s200: COLOR.media200, s50: COLOR.media50, bb: COLOR.bandas, prom: COLOR.promedio }
const W = 1000
const H = 260
// Dos marcas de balance o dividendo más cerca que esto (en la pantalla) se
// juntan: es lo que ocupa una marca con su número al lado («D 2»).
const MARCA_PX = 34

// Con qué se abre un gráfico ANGOSTO (Nico, 29/10). En el celular el gráfico
// mide ~250 px: con «Todo» eran 752 velas a 0,33 px cada una, una mancha. La
// temporalidad (velas diarias o semanales) no cambia sola nunca, como en
// TradingView: lo que cambia es cuánto se ve al abrir. Las velas más recientes
// que entran a PX_POR_VELA, terminando hoy y con el aire de la derecha de
// siempre; «Todo» sigue en el menú y muestra la historia entera.
//   · 4 px: la vela es el 65 % de su lugar, así que queda un cuerpo de 2,6 px
//     con su color y 1,4 px de aire con la de al lado: se distingue cada una.
//     En 250 px entran ~60 velas, unos 3 meses de diarias (o ~14 meses de
//     semanales): el panorama del viejo rango «3M». Con 6 px serían 2 meses y
//     ya no se ve hacia dónde venía el precio.
//   · Se mide el ancho del GRÁFICO (no de la pantalla, R6): angosto es menos de
//     ANCHO_ANGOSTO. El celular más ancho (430 px) deja un gráfico de ~350; en
//     la compu, aun con la ficha angosta, pasa de 600.
export const PX_POR_VELA = 4
export const ANCHO_ANGOSTO = 480
/**
 * Cuántos días de mercado se ven al abrir un gráfico de `ancho` px, o null si
 * es «Todo» (gráfico ancho, sin medir todavía, o la historia ya entra
 * completa). `porVela`: días por vela (5 en semanales).
 */
export function diasRecientes(ancho, total, porVela = 1) {
  if (!(ancho > 0) || ancho >= ANCHO_ANGOSTO) return null
  const lugares = Math.floor(ancho / PX_POR_VELA)
  // Las velas más su aire de la derecha (tecnico.margenDerecho, en días) tienen que entrar.
  let velas = lugares
  while (velas > RUEDAS_MINIMAS && velas + margenDerecho(velas * porVela) / porVela > lugares) velas--
  const dias = velas * porVela
  return dias < total ? dias : null
}

// Cuánto tiempo se ve al abrir, según cada cuánto es una vela (Nico, 02/11:
// «si te muestra todo de una, parece que es muy poco historial»). Como en
// TradingView: se abre en un período fijo terminando hoy y la historia entera
// está alejando o en «Todo». En meses de calendario, así «1 año» es un año
// aunque el activo opere 5 o 7 días por semana:
//   · 1H: 1 mes (~140 velas en Nueva York, ~120 en BYMA).
//   · 4H: 3 meses (~130 velas).
//   · 1D (y la línea): 1 año (~250 velas).
//   · 1S: 3 años (~155 velas).
// En un gráfico angosto manda lo que entra legible (diasRecientes,
// velasRecientes) si es menos.
export const MESES_DE_ENTRADA = { '1h': 1, '4h': 3, dia: 12, semana: 36 }
/**
 * Cuántos de los últimos puntos de `serie` caen en los últimos `meses`, o null
 * si la historia entera ya cabe ahí (entonces se abre con «Todo»).
 */
export function puntosDelPeriodo(serie, meses) {
  const ultimo = serie[serie.length - 1]?.d
  if (!ultimo || !(meses > 0)) return null
  const [y, m, d] = ultimo.split('-').map(Number)
  const desde = new Date(Date.UTC(y, m - 1 - meses, d)).toISOString().slice(0, 10)
  const n = Math.max(RUEDAS_MINIMAS, puntosDesde(serie, desde))
  return n < serie.length ? n : null
}

/**
 * Balances y dividendos en lo que se ve (Nico, 29/10): si dos dividendos
 * seguidos quedarían a menos de MARCA_PX en la pantalla, los dividendos no se
 * muestran (con la historia entera en el celular, cada marca era «4», mezcla
 * de todo). Quedan los balances, que son de a uno por trimestre; los
 * dividendos aparecen al acercar, cuando entran separados. `pctX(i)`: dónde
 * cae el lugar `i` (0 a 100); `ancho`: el del gráfico en px; `pxMaximo`: los
 * px por lugar con lo más acercado que se puede (RUEDAS_MINIMAS). Dos
 * dividendos tan pegados que ni así se separan (uno especial y uno normal en
 * la misma semana) no cuentan: si no, no se verían nunca y «acercá» sería
 * mentira; esos se juntan en una marca, como antes.
 */
export function dividendosAmontonados(eventos, pctX, ancho, pxMaximo = Infinity) {
  const ds = eventos.filter(e => e.tipo === 'dividendo').sort((a, b) => a.i - b.i)
  return ds.some((e, k) => k > 0
    && ((pctX(e.i) - pctX(ds[k - 1].i)) / 100) * ancho < MARCA_PX
    && (e.i - ds[k - 1].i) * pxMaximo >= MARCA_PX)
}
const H_RSI = 64
// Cuánto hay entre los dos primeros dedos (para pellizcar).
// Cuánto hay que mantener el dedo quieto para que deslizar pasee el globo de
// los datos en vez de mover el gráfico (como TradingView).
const MANTENER_MS = 400
const distanciaDedos = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
const VOL_ALTO = 0.15  // la franja del volumen: el 15 % de abajo del gráfico de precio (más bajo y tenue: Nico, 29/10)
const H_ADX = 56
const H_SQUEEZE = 40
// El ADX se dibuja de 0 a 50 (casi nunca pasa; si pasa, la escala se estira).
const ADX_TOPE = 50
// Las barras del Squeeze: fuerte (creciendo) bien pintada, apagada (perdiendo
// empuje) más transparente, como en TradingView. La apagada no baja de 0,55: con
// 0,38 casi no se veía contra el fondo en modo claro (auditoría 22/10).
const SQUEEZE = {
  verde_fuerte: [v('rendi-pos-fill'), 1], verde_apagado: [v('rendi-pos-fill'), 0.55],
  rojo_fuerte: [v('rendi-neg-fill'), 1], rojo_apagado: [v('rendi-neg-fill'), 0.55],
}
// Línea o velas: lo que eligió la persona la última vez (se guarda sólo al
// tocar el botón). Si nunca eligió, o el navegador tiene el almacenamiento
// bloqueado (modo privado), el de fábrica: velas (BarraGrafico.TIPO_DE_FABRICA).
function tipoGuardado() {
  try {
    const t = leerDelAlmacen(CATALOGO.graficoTipo)
    return t === 'velas' || t === 'linea' ? t : TIPO_DE_FABRICA
  } catch { return TIPO_DE_FABRICA }
}
function guardarTipo(t) {
  try { guardarEnAlmacen(CATALOGO.graficoTipo, t) } catch { /* sin almacenamiento */ }
}
function olvidarTipo() {
  try { borrarDelAlmacen(CATALOGO.graficoTipo) } catch { /* sin almacenamiento */ }
}
// La escala de precios (Nico, 12/11: un usuario la pidió): la de siempre o la
// logarítmica (utils/escalaPrecio.js). Como línea o velas: se recuerda al tocar
// «Log» y, sin nada guardado o con el almacenamiento bloqueado, la de siempre.
function escalaGuardada() {
  try { return escalaDe(leerDelAlmacen(CATALOGO.graficoEscala)) } catch { return ESCALA_DE_FABRICA }
}
function guardarEscala(e) {
  try { guardarEnAlmacen(CATALOGO.graficoEscala, e) } catch { /* sin almacenamiento */ }
}
function olvidarEscala() {
  try { borrarDelAlmacen(CATALOGO.graficoEscala) } catch { /* sin almacenamiento */ }
}


function fmtPrecio(x, moneda) {
  if (x == null) return '—'
  // Abajo de 1 (una cripto de US$ 0,0004) van cifras significativas: con dos
  // decimales fijos el eje entero diría "US$ 0,00".
  const n = Math.abs(x) >= 1000 ? x.toLocaleString('es-AR', { maximumFractionDigits: 0 })
    : Math.abs(x) >= 1 ? x.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : x.toLocaleString('es-AR', { maximumSignificantDigits: 3 })
  return moneda === 'ars' ? `$ ${n}` : `US$ ${n}`
}

function fechaCorta(iso) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y.slice(2)}`
}

// La ficha abierta desde el aviso de una línea tuya («Ver en el gráfico» de
// Mis alertas, el botón del mail o el push: /activo/AAPL?linea=…&moneda=…):
// cuál y en qué moneda (alerts_engine._camino_a_la_ficha). null si no vino.
// La ayuda de cómo se usa el gráfico («Pellizcá…» en el celular, «Ruedita…» en
// la compu), sólo en las primeras visitas (Nico, 09/12/2026: TradingView no la
// muestra, y ese renglón es del gráfico). Cuenta VISITAS —cada vez que se abre
// Rendi y se mira un gráfico—, no gráficos: cambiar de activo en la misma visita
// no gasta una vez. Y se decide una sola vez por visita, para que no se esfume
// mientras la estás leyendo. Sin almacenamiento (modo privado), se ve siempre.
export const VISITAS_CON_AYUDA = 3
let ayudaDeEstaVisita = null
export function verAyudaDeUso() {
  if (ayudaDeEstaVisita == null) {
    let vistas = 0
    try { vistas = parseInt(leerDelAlmacen(CATALOGO.graficoAyudaDeUso) || '0', 10) || 0 } catch { /* sin almacenamiento */ }
    ayudaDeEstaVisita = vistas < VISITAS_CON_AYUDA
    if (ayudaDeEstaVisita) {
      try { guardarEnAlmacen(CATALOGO.graficoAyudaDeUso, String(vistas + 1)) } catch { /* sin almacenamiento */ }
    }
  }
  return ayudaDeEstaVisita
}
/** Para las pruebas: como si se abriera Rendi de nuevo. */
export function olvidarVisitaDeLaAyuda() { ayudaDeEstaVisita = null }

function lineaDeLaDireccion() {
  try {
    const q = new URLSearchParams(window.location.search)
    const id = q.get('linea')
    return id ? { id, moneda: q.get('moneda') === 'ars' ? 'ars' : 'usd' } : null
  } catch { return null }
}

export default function LecturaTecnica({
  asset, symbolMiniChart, lotes = [], operaciones = [], pnlPctUsd = null,
  pnlPctLinea = undefined, lineaSinTc = false, referencia = null,
  costoPesos = null, accionLocal = false, tenencia = null, pesoEnCartera = null,
  // La ficha pone el título de la sección («Análisis técnico») y pasa null.
  titulo = 'Análisis técnico',
  // Tu tesis de este activo, cada versión (los `items` de /api/tesis de este
  // activo): una banderita por versión, en el día en que la escribiste
  // (NotasGrafico.jsx). `onVerTesis` lleva a la tesis de la ficha, donde se edita.
  tesis = [], onVerTesis = null,
  // La pestaña «Gráfico» de Análisis técnico: sólo el gráfico, sin «La lectura
  // de hoy» arriba y con las tarjetas de abajo como antes, en una grilla. En la
  // ficha van la lectura y las tarjetas en pestañas (LecturaDeHoy.jsx,
  // TarjetasPorTema.jsx).
  soloGrafico = false,
  // La pestaña «Gráfico» en la compu (Nico, 08/12: mejora 2 del lienzo, «que el
  // gráfico ocupe la pantalla»): el gráfico se estira hasta el borde de abajo
  // de la ventana (`hastaAbajo`) y sus botones van en el renglón del activo de
  // la página (`botonesEn`, el lugar que deja pages/GraficoTecnico.jsx). En
  // pantalla completa, todo como siempre.
  hastaAbajo = false, botonesEn = null,
  // La sección «Gráfico» (menú → Gráfico; Nico, 09/12/2026): la página entera
  // ya es el gráfico, en pantalla completa (pages/GraficoTecnico.jsx,
  // `pantallaEntera`). Sin lo que detecta Rendi abajo (eso está en Análisis
  // técnico, a un toque con «Ver análisis técnico») y sin el botón de pantalla
  // completa, que ahí no tiene nada que agrandar. Va con `hastaAbajo`: la caja
  // del gráfico termina en el borde de abajo de la ventana.
  pantallaEntera = false,
}) {
  const { hidden: oculto } = usePrivacy()
  const [moneda, setMoneda] = useState(() => (lineaDeLaDireccion()?.moneda === 'ars' ? 'ars' : 'usd'))
  // «Todo» (toda la historia que guarda Rendi), «Desde que lo tenés» o, en un
  // gráfico angosto, «Lo reciente» (diasRecientes). null = el de entrada: lo
  // reciente si el gráfico es angosto, si no «Todo». Los rangos cortos (3M,
  // 1A, 2A) se sacaron (Nico, 29/10); para acercar está la ruedita, pellizcar o
  // arrastrar las fechas.
  const [rango, setRango] = useState(null)
  // El ancho del gráfico en px, que mide el propio gráfico (null = sin medir).
  const [anchoGrafico, setAnchoGrafico] = useState(null)
  const [datos, setDatos] = useState({ usd: undefined, ars: undefined })
  // Qué capas se ven: la barra de herramientas prende y apaga cada una. De
  // entrada, todas (Nico, 24/10); lo que cada uno apaga queda guardado.
  const [ver, setVerEstado] = useState(capasGuardadas)
  const setVer = (f) => setVerEstado(x => { const n = typeof f === 'function' ? f(x) : f; guardarCapas(n); return n })
  // El indicador que se está mirando «de prueba» con el mouse encima de su
  // renglón en la lista (utils/lecturaDeLaLista.js `verConPrevia`): se dibuja
  // mientras dure el mouse, sin prenderlo ni guardarlo.
  const [previa, setPrevia] = useState(null)
  // Lo que dice un botón sin datos al tocarlo (en el celular no hay globo).
  const [aviso, setAviso] = useState(null)
  // Balances y dividendos de la empresa, por moneda (lo que se movió el precio
  // es sobre la serie de esa moneda). Llegan después del gráfico: piden Yahoo.
  const [eventos, setEventos] = useState({ usd: undefined, ars: undefined })
  // Medir entre dos puntos, como la regla de TradingView: cada punto es un día
  // (`i`, contado sobre los días del gráfico; puede pasar de hoy, hacia
  // adelante) y el PRECIO donde se tocó, no el cierre (Nico, 24/10). Por día y
  // no por lugar en pantalla: sobreviven al zoom y al arrastre. a sin b =
  // esperando el segundo toque.
  const [medir, setMedirEstado] = useState({ activo: false, a: null, b: null })
  // Dibujar (utils/dibujos.js): la herramienta elegida ('tendencia',
  // 'horizontal'; a mano: 'fibonacci' (retroceso) y 'extension' de Fibonacci,
  // 'impulso' y 'correccion' de Elliott) y los toques ya hechos ({ i, precio }).
  // Una herramienta por vez: medir, dibujar o ninguna.
  const [dibujar, setDibujarEstado] = useState({ tipo: null, puntos: [] })
  const setMedir = (f) => { setDibujarEstado({ tipo: null, puntos: [] }); setMedirEstado(f) }
  // Lo de la barra como la de TradingView (Nico, 08/12), por esta visita:
  // `puntero` (la cruz, un punto, la flecha o la goma de borrar), el imán
  // (pega cada toque al precio de apertura, cierre, máximo o mínimo de su
  // vela), seguir dibujando (la herramienta queda elegida después de cada
  // dibujo), bloquear (que no se muevan sin querer) y ocultar (no se ven, no
  // se borran).
  const [puntero, setPuntero] = useState('cruz')
  const [iman, setIman] = useState(false)
  const [seguirDibujando, setSeguirDibujando] = useState(false)
  const [bloqueados, setBloqueados] = useState(false)
  const [ocultos, setOcultos] = useState(false)
  // Tus herramientas preferidas (la estrellita de cada una en los menús) y la
  // barrita flotante que las muestra: quedan en este navegador (utils/dibujos).
  const [favoritas, setFavoritas] = useState(favoritasGuardadas)
  const [verFavoritas, setVerFavoritas] = useState(() => favoritasGuardadas().length > 0)
  const alternarFavorita = (id) => {
    const nuevas = favoritas.includes(id) ? favoritas.filter(x => x !== id) : [...favoritas, id]
    setFavoritas(nuevas); guardarFavoritas(nuevas)
    if (!favoritas.includes(id)) setVerFavoritas(true)
  }
  // Prender una herramienta suelta lo elegido: si no, con una nota elegida y
  // otra escribiéndose, Suprimir borraba la elegida sin que se viera.
  // Con una herramienta elegida, tus dibujos se vuelven a ver (si no, dibujarías
  // a ciegas encima de los ocultos); y el puntero vuelve a ser la cruz.
  const setDibujar = (f) => {
    setMedirEstado({ activo: false, a: null, b: null }); setElegido(null); setDibujarEstado(f)
    if (f?.tipo) { setOcultos(false); setPuntero(p => (p === 'goma' ? 'cruz' : p)) }
  }
  useEffect(() => {
    setMedirEstado(m => ({ ...m, a: null, b: null }))
    setDibujarEstado(d => ({ ...d, puntos: [] }))
    setElegido(null)
    setTextoNota('')
  }, [moneda])
  // Tus dibujos, por moneda (en pesos y en dólares los precios son otros), y el
  // que está elegido para borrarlo. Se muestra al instante la copia de este
  // navegador; los de tu cuenta llegan después y mandan (utils/dibujos.js).
  // Son de una persona en una cuenta (`dueno`, utils/dibujos.js): si cambia
  // (el asesor pasa a otro cliente, otra pestaña cambia la sesión) se arranca
  // de cero con los de la cuenta nueva, en vez de seguir mostrando —y subiendo
  // a la nueva— los de la anterior.
  const dueno = useDuenoDeLaCopia()
  const [dibujos, setDibujos] = useState({})
  const [elegido, setElegido] = useState(null)
  // Tus notas (NotasGrafico.jsx): lo que se está escribiendo, en una nota
  // nueva o en la elegida (`editandoNota`: true mientras se corrige).
  const [textoNota, setTextoNota] = useState('')
  const [editandoNota, setEditandoNota] = useState(false)
  useEffect(() => { setEditandoNota(false) }, [elegido])
  useEffect(() => { if (!seEscribe(dibujar.tipo)) setTextoNota('') }, [dibujar.tipo])
  // Mirando la cuenta de un cliente (asesor), tus notas no van: son tuyas y no
  // dicen de qué cliente son (el servidor tampoco las manda ni las toca ahí).
  // Desde el 08/12, tampoco tus textos y globos de texto (utils/figuras CON_TEXTO).
  const conNotas = !getClientContext()
  const misDibujos = (dibujos[moneda] ?? dibujosGuardados(asset, moneda, dueno)).filter(d => conNotas || !CON_TEXTO.includes(d.tipo))
  // Las monedas en las que ya dibujaste algo en esta visita: si los de la
  // cuenta llegan después, no pisan lo recién dibujado.
  const tocados = useRef(new Set())
  // Deshacer y rehacer (Nico, 29/10), como TradingView: cada cambio de tus
  // dibujos queda anotado con cómo estaba ANTES ({ dibujos } y, si el cambio
  // también apagó un automático, { ver: { fib } }). Deshacer vuelve a esa
  // foto y guarda la de ahora para rehacer; un cambio nuevo borra lo que había
  // para rehacer. Por activo y moneda, y sólo en esta visita (hasta 50 pasos).
  const historia = useRef({ atras: [], adelante: [] })
  useEffect(() => { historia.current = { atras: [], adelante: [] } }, [asset, moneda])
  const fotoComo = (e) => ({
    ...(e.dibujos ? { dibujos: misDibujos } : {}),
    ...(e.ver ? { ver: Object.fromEntries(Object.keys(e.ver).map(k => [k, !!ver[k]])) } : {}),
    // Los avisos que el cambio apagó (al borrar su línea): ir para un lado los
    // prende, para el otro los apaga.
    ...(e.avisos ? { avisos: { ids: e.avisos.ids, prender: !e.avisos.prender } } : {}),
  })
  const anotar = (e) => {
    const h = historia.current
    h.atras = [...h.atras.slice(-49), e]
    h.adelante = []
  }
  const volver = (de, a) => {
    const e = historia.current[de].pop()
    if (!e) return
    historia.current[a].push(fotoComo(e))
    if (e.dibujos) cambiarDibujos(e.dibujos, { sinAnotar: true })
    if (e.ver) setVer(x => ({ ...x, ...e.ver }))
    if (e.avisos) {
      Promise.all(e.avisos.ids.map(id => api.patch(`/alerts/${id}`, { active: e.avisos.prender }).catch(() => null)))
        .then(() => avisos.recargar())
    }
    setNotaAviso(null)
    setElegido(null)
    setDibujarEstado({ tipo: null, puntos: [] })
  }
  const deshacer = () => volver('atras', 'adelante')
  const rehacer = () => volver('adelante', 'atras')
  // Otra persona u otra cuenta en esta pestaña (`dueno`): se arranca de cero,
  // sin los dibujos ni la historia de deshacer de la anterior.
  const duenoVisto = useRef(dueno)
  if (duenoVisto.current !== dueno) {
    duenoVisto.current = dueno
    tocados.current = new Set()
    historia.current = { atras: [], adelante: [] }
    if (Object.keys(dibujos).length) setDibujos({})
  }
  // `apaga`: el automático que este cambio apaga ('fib' o 'ell'), para que
  // deshacer lo vuelva a prender.
  // El color de los dibujos nuevos: el último que elegiste (utils/dibujos).
  const [colorNuevo, setColorNuevo] = useState(colorDeLosNuevos)
  const cambiarDibujos = (listaPedida, { sinAnotar = false, apaga = null } = {}) => {
    // Un dibujo nuevo (que no estaba) sale con el color de los nuevos.
    const lista = sinAnotar || colorNuevo === 'cian' ? listaPedida
      : listaPedida.map(d => (d.color || misDibujos.some(x => x.id === d.id) ? d : { ...d, color: colorNuevo }))
    if (!sinAnotar) anotar({ dibujos: misDibujos, ...(apaga ? { ver: { [apaga]: !!ver[apaga] } } : {}) })
    // Otro cambio: el cartel del aviso (y su «Deshacer») era del anterior.
    setNotaAviso(null)
    tocados.current.add(moneda)
    // `dueno` es el de los dibujos que se ven (el de este dibujo): si otra
    // pestaña ya cambió la cuenta y esto todavía no se redibujó, ni la copia
    // ni la subida van a la cuenta nueva.
    const m = moneda, d = dueno
    guardarDibujos(asset, m, lista, true, d)
    setDibujos(x => ({ ...x, [m]: lista }))
    subirDibujos(asset, m, lista, d).then(ok => {
      if (ok === true) marcarSubidos(asset, m, lista, d)
      else if (ok?.cuentaCambiada) setAviso('No se guardó: en otra pestaña se cambió de cuenta y este gráfico muestra la anterior. Recargá la página.')
      else if (ok) setAviso(`Tus dibujos quedaron sólo en este navegador. ${ok}`)
      else setAviso('No se pudieron guardar tus dibujos en tu cuenta: por ahora quedaron en este navegador. Se vuelve a intentar la próxima vez que abras este gráfico.')
    })
  }
  useEffect(() => {
    let vivo = true
    const m = moneda
    const d = dueno
    dibujosDelServidor(asset, m).then(deLaCuenta => {
      if (!vivo || deLaCuenta == null || tocados.current.has(m)) return
      const local = copiaLocal(asset, m, d)
      if (local.pendiente) {
        // Un cambio hecho acá —por ESTA persona en ESTA cuenta— que no llegó a
        // la cuenta (el guardado falló): se sube. `=== true`: si el servidor lo
        // rechaza, `subirDibujos` devuelve el motivo (un texto, E3) y eso no es
        // «subido».
        subirDibujos(asset, m, local.dibujos, d).then(ok => { if (ok === true) marcarSubidos(asset, m, local.dibujos, d) })
        return
      }
      guardarDibujos(asset, m, deLaCuenta, false, d)
      setDibujos(x => ({ ...x, [m]: deLaCuenta }))
    })
    return () => { vivo = false }
  }, [asset, moneda, dueno])
  // Borrar el Fibonacci o el conteo AUTOMÁTICOS es apagarlos (Nico, 28/10: «si
  // el usuario la borra, es como desactivarla»); se prenden de nuevo desde su
  // botón de la barra. Lo demás son tus dibujos.
  const borrarDibujo = (id) => {
    if (id === ID_FIB_AUTO) { anotar({ ver: { fib: !!ver.fib } }); setVer(x => ({ ...x, fib: false })) }
    else if (id === ID_ELL_AUTO) { anotar({ ver: { ell: !!ver.ell } }); setVer(x => ({ ...x, ell: false })) }
    else {
      const d = misDibujos.find(x => x.id === id)
      cambiarDibujos(misDibujos.filter(x => x.id !== id))
      const apagados = apagarAvisosDe([id])
      anotarAvisos(apagados)
      if (apagados.length) {
        setNotaAviso({ texto: `Borraste ${d?.tipo === 'canal' ? 'tu canal' : 'tu línea'} y se apagó su aviso. Queda en Mis alertas, apagado.`, deshacer: true, tono: 'borrado' })
      }
    }
    setElegido(null)
  }
  // Borrar una línea con aviso apaga el aviso en el momento (el servidor
  // también lo apagaría esa noche, al no encontrarla). Apagado, no borrado:
  // queda en Mis alertas por si fue sin querer.
  function apagarAvisosDe(ids) {
    const lista = ids.map(dibujo => alertaDeLinea(avisos.items, { asset, moneda, dibujo })).filter(Boolean)
    if (!lista.length) return []
    Promise.all(lista.map(a => api.patch(`/alerts/${a.id}`, { active: false }).catch(() => null)))
      .then(() => avisos.recargar())
    return lista.map(a => a.id)
  }
  // El borrado recién anotado también apagó estos avisos: deshacerlo los prende.
  function anotarAvisos(ids) {
    const ultimo = historia.current.atras[historia.current.atras.length - 1]
    if (ids.length && ultimo) ultimo.avisos = { ids, prender: true }
  }
  // Si el automático elegido se apaga por otro lado (su botón), deja de estar elegido.
  useEffect(() => {
    if ((elegido === ID_FIB_AUTO && !ver.fib) || (elegido === ID_ELL_AUTO && !ver.ell)) setElegido(null)
  }, [elegido, ver.fib, ver.ell])
  const queEsElegido = elegido === ID_FIB_AUTO ? 'fibAuto' : elegido === ID_ELL_AUTO ? 'ellAuto'
    : misDibujos.find(d => d.id === elegido)?.tipo
  // ¿Borrar todos? Se pregunta antes: es trabajo de la persona y no se deshace.
  const [borrarTodos, setBorrarTodos] = useState(false)
  // Con una línea elegida, la tecla Suprimir (o la de borrar) la borra. Y Esc,
  // como en TradingView, cancela lo que se está dibujando o midiendo (se borra
  // lo marcado a medias y la herramienta se apaga).
  const borrarRef = useRef(null)
  // Una banderita de tu tesis o un grupo de banderitas no se borran con la tecla:
  // la tesis se borra donde se edita (la ficha) y el grupo es varias cosas.
  // Con una nota escribiéndose o corrigiéndose, las teclas son del texto
  // (aunque el foco haya quedado afuera): ni Suprimir ni Cmd+Z tocan los dibujos.
  const escribiendo = (seEscribe(dibujar.tipo) && dibujar.puntos.length >= toquesParaEscribir(dibujar.tipo)) || editandoNota
  borrarRef.current = elegido && !escribiendo && !dibujar.tipo && !esClaveDeTesis(elegido) && !esClaveDeGrupo(elegido) ? () => borrarDibujo(elegido) : null
  const cancelarRef = useRef(null)
  const deshacerRef = useRef(null)
  const rehacerRef = useRef(null)
  deshacerRef.current = escribiendo ? null : deshacer
  rehacerRef.current = escribiendo ? null : rehacer
  cancelarRef.current = (dibujar.tipo || medir.activo)
    ? () => { setDibujarEstado({ tipo: null, puntos: [] }); setMedirEstado({ activo: false, a: null, b: null }) }
    : null
  useEffect(() => {
    const tecla = (e) => {
      if (e.key === 'Escape' && cancelarRef.current) { cancelarRef.current(); return }
      // Cmd/Ctrl+Z deshace; Cmd/Ctrl+Shift+Z o Ctrl+Y rehace (fuera de un campo de texto).
      const z = String(e.key).toLowerCase()
      if ((e.metaKey || e.ctrlKey) && (z === 'z' || z === 'y') && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') && !e.target?.isContentEditable) {
        e.preventDefault()
        if (z === 'y' || e.shiftKey) rehacerRef.current?.()
        else deshacerRef.current?.()
        return
      }
      if (!borrarRef.current || !['Delete', 'Backspace'].includes(e.key)) return
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') || e.target?.isContentEditable) return
      e.preventDefault()
      borrarRef.current()
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [])
  const [tipo, setTipoEstado] = useState(tipoGuardado)
  const setTipo = (t) => { setTipoEstado(t); guardarTipo(t) }
  const [escalaDePrecio, setEscalaEstado] = useState(escalaGuardada)
  const setEscalaDePrecio = (e) => { setEscalaEstado(e); guardarEscala(e) }
  // El alto de los paneles de abajo (RSI, ADX, Squeeze) que se eligió con su
  // rayita (ManijaDeAlto.jsx). Sin elegir, el de siempre. null = volver a ese.
  const [altosPaneles, setAltosPaneles] = useState(altosGuardados)
  const setAltoPanel = (k, px) => {
    const n = { ...altosPaneles }
    if (px == null) delete n[k]; else n[k] = px
    setAltosPaneles(n); guardarAltos(n)
  }
  // Zoom con la rueda y arrastre: qué ruedas se ven ({ n: cuántas, fin: hasta
  // cuál, sin incluirla }). null = el del rango elegido («Todo», «Lo reciente» o «Desde que lo tenés»).
  const [ventana, setVentana] = useState(null)
  // Velas diarias siempre; semanales sólo si se eligen (para mirar el panorama
  // de 2 años). El análisis (Fibonacci, giros) se hace sobre las diarias.
  // 1H y 4H (Nico, 30/10): sus velas vienen de su propio pedido y la última
  // se mueve sola cada minuto (utils/velasPorHora.js). Sólo con velas.
  const [intervalo, setIntervalo] = useState('dia')
  const cadaHoras = tipo === 'velas' && esIntradia(intervalo) ? intervalo : null
  const porHoras = useVelasPorHora({ asset, moneda, local: accionLocal, cada: cadaHoras })
  // Otra temporalidad son otros lugares: el zoom y lo marcado a medias eran de la anterior.
  useEffect(() => {
    setVentana(null)
    setMedirEstado(m => ({ ...m, a: null, b: null }))
    setDibujarEstado(d => ({ ...d, puntos: [] }))
    setElegido(null)
  }, [cadaHoras])
  // Empezó otra hora y llegó una vela nueva: si se estaba mirando hasta la
  // última (acercado o corrido a mano), la vista la sigue, como TradingView.
  const velasHoras = porHoras.datos?.puntos?.length || 0
  const antesHoras = useRef({ clave: null, n: 0 })
  useEffect(() => {
    const clave = `${moneda}|${cadaHoras}`, antes = antesHoras.current
    antesHoras.current = { clave, n: velasHoras }
    if (!cadaHoras || antes.clave !== clave || !antes.n || velasHoras <= antes.n) return
    setVentana(v => (v && v.fin >= antes.n ? { ...v, fin: v.fin + (velasHoras - antes.n) } : v))
  }, [velasHoras, cadaHoras, moneda])
  // En 1H/4H, dólares y pesos pueden ser otro ticker con otras velas (la
  // acción de Nueva York o el CEDEAR de BYMA): el zoom, que cuenta velas, era
  // de las otras. En diarias queda como siempre.
  useEffect(() => {
    if (cadaHoras) setVentana(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moneda])
  // Pantalla completa (Nico, 28/10: «para un análisis profundo, que toda la
  // pantalla sea el gráfico, como entrar a TradingView»): la misma sección, fija
  // sobre toda la página y con el gráfico más alto; «Achicar» o Esc vuelven a la
  // ficha con el menú de Rendi. Mientras tanto la página de atrás no se mueve.
  // Esc primero cancela lo que se esté dibujando; recién el siguiente achica.
  const [grande, setGrande] = useState(false)
  const [conAyuda] = useState(verAyudaDeUso)
  // En el celular, las herramientas de dibujo escondidas detrás del lápiz
  // (BotonLapiz): cerradas de entrada, como TradingView; abrirlas no se guarda.
  const [conHerramientas, setConHerramientas] = useState(false)
  // El color de fondo elegido (Nico, 10/12/2026): el mismo en todos los gráficos.
  const fondo = useFondoDelGrafico()
  // En pantalla completa el gráfico ocupa todo el alto que queda (Nico, 08/12:
  // «que la pantalla completa muestre únicamente el gráfico… en TradingView se
  // ve mucho más amplio»): lo mide Marco y llega acá en px. Al achicar, se olvida.
  // Fuera de pantalla completa, con `hastaAbajo`, lo mismo: el alto que entra
  // hasta el borde de abajo de la ventana. Sin ninguno de los dos, se olvida.
  const [altoGrande, setAltoGrande] = useState(null)
  // Hasta el borde de abajo: la pestaña «Gráfico» de la compu (`hastaAbajo`) y
  // la sección «Gráfico» (`pantallaEntera`, que siempre llega al borde). UNA
  // cuenta para el alto que se guarda y para el marco que lo mide.
  const llegaAlBorde = hastaAbajo || pantallaEntera
  const ajustado = grande || llegaAlBorde
  useEffect(() => { if (!ajustado) setAltoGrande(null) }, [ajustado])
  useEffect(() => {
    if (!grande) return
    const antes = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const tecla = (e) => { if (e.key === 'Escape' && !cancelarRef.current) setGrande(false) }
    window.addEventListener('keydown', tecla)
    return () => { document.body.style.overflow = antes; window.removeEventListener('keydown', tecla) }
  }, [grande])
  const elegirRango = (r) => { setRango(r); setVentana(null) }
  // Otra temporalidad abre en SU período de entrada (MESES_DE_ENTRADA): el
  // zoom a mano era de la anterior. «Todo» o «Desde que lo tenés», si se
  // eligieron, quedan.
  const elegirIntervalo = (i) => { setIntervalo(i); setVentana(null) }
  // Las alertas de la cuenta, para que cada «Avisame» sepa si ya hay una igual.
  // Arriba de los return de abajo: un hook después de un return rompe la ficha.
  const avisos = useAvisosTecnicos()
  // La escala de precios del gráfico para la imagen de «Compartir»: la de la
  // pantalla sin estirarse hasta tu precio, también la estirada a mano (que
  // arranca de esa, no de la pantalla: ejesGrafico.empezarAMano), con su
  // escala ({ min, max, escalaDePrecio }: el rango y su regla van juntos).
  const escala = useRef(null)
  // Lo que le pasó al aviso de la línea que moviste o borraste (Nico, 29/10):
  // { texto, deshacer, tono } o null. Lo limpia el próximo cambio.
  const [notaAviso, setNotaAviso] = useState(null)
  // Abierta desde el aviso de una línea: esa línea elegida, cuando tus dibujos
  // de esa moneda están (la copia del navegador o, después, los de la cuenta).
  const lineaPedida = useRef(lineaDeLaDireccion())
  const anclaLinea = useRef(null)
  useEffect(() => {
    const p = lineaPedida.current
    if (!p || p.moneda !== moneda || !misDibujos.some(d => d.id === p.id)) return
    lineaPedida.current = null
    setElegido(p.id)
    anclaLinea.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }, [moneda, misDibujos])

  // Dólares al abrir; pesos recién la primera vez que se tocan (la mayoría no
  // los mira y es otra cuenta en el servidor). Otro activo = otro componente
  // (la ficha lo monta con `key`), así que no hay que limpiar nada a mano.
  // Un pedido que falla se guarda como { error } (no como "no hay datos"): la
  // pantalla lo dice y ofrece reintentar, en vez de mostrar otro gráfico.
  const ref = referencia?.simbolo ? `&ref=${encodeURIComponent(referencia.simbolo)}` : ''
  useEffect(() => {
    if (datos[moneda] !== undefined) return
    let vivo = true
    api.get(`/tecnico/${encodeURIComponent(asset)}?moneda=${moneda}${accionLocal ? '&local=1' : ''}${ref}`)
      .then(r => { if (vivo) setDatos(d => ({ ...d, [moneda]: r })) })
      .catch(() => { if (vivo) setDatos(d => ({ ...d, [moneda]: { error: true } })) })
    return () => { vivo = false }
  }, [asset, moneda, accionLocal, ref, datos])
  const reintentar = () => setDatos(d => ({ ...d, [moneda]: undefined }))

  const actual = datos[moneda]
  const conGrafico = !!actual?.disponible
  // «✦ Analizar con Mervall-E»: el estado acá (antes de los `return` tempranos),
  // el botón y el panel donde toque (ResumenMervalle.jsx).
  const mervalle = useResumenMervalle({
    asset, moneda, local: accionLocal, resumen: actual?.resumen,
    alTenerlo: (r) => setDatos(d => ({ ...d, [moneda]: { ...d[moneda], resumen: r } })),
  })
  // La vela de hoy (y algún día cerrado que la noche todavía no guardó): se
  // dibuja (sumarVelaDeHoy) y cuenta para medir, tu tesis y tus compras de hoy;
  // la lectura, el Fibonacci y los dibujos siguen con las velas guardadas.
  const vivas = useVelaDeHoy(asset, moneda, accionLocal, conGrafico)
  // La ficha quedó abierta de un día para el otro y la noche guardó otra vela:
  // la serie se vuelve a pedir sola (sin el gris de carga), y así la de hoy
  // sigue a la última guardada en vez de quedar pegada a la de anteayer. Lo
  // mismo si la vela de hoy viene en otra cuenta (otro dólar u otra escala:
  // `mismaCuenta`): la serie de la pantalla quedó de antes de un cambio.
  const ultimaDeLaSerie = actual?.puntos?.[actual.puntos.length - 1]?.d
  const cuentaDeLaSerie = actual ? { convertida: actual.convertida ?? null, escala: actual.escala ?? null } : null
  const otraCuenta = !!vivas && !!cuentaDeLaSerie && !mismaCuenta(vivas, cuentaDeLaSerie)
  useEffect(() => {
    if (!vivas?.base || !ultimaDeLaSerie || !(vivas.base > ultimaDeLaSerie || otraCuenta)) return undefined
    let vivo = true
    api.get(`/tecnico/${encodeURIComponent(asset)}?moneda=${moneda}${accionLocal ? '&local=1' : ''}${ref}`)
      .then(r => { if (vivo && r?.disponible) setDatos(d => ({ ...d, [moneda]: r })) })
      .catch(() => {})
    return () => { vivo = false }
  }, [vivas?.base, ultimaDeLaSerie, otraCuenta, asset, moneda, accionLocal, ref])
  useEffect(() => {
    if (!conGrafico || eventos[moneda] !== undefined) return
    let vivo = true
    api.get(`/tecnico/${encodeURIComponent(asset)}/eventos?moneda=${moneda}${accionLocal ? '&local=1' : ''}`)
      .then(r => { if (vivo) setEventos(e => ({ ...e, [moneda]: r?.eventos || [] })) })
      .catch(() => { if (vivo) setEventos(e => ({ ...e, [moneda]: [] })) })
    return () => { vivo = false }
  }, [asset, moneda, accionLocal, conGrafico, eventos])
  // «Desde que lo tenés»: sólo si tenés el activo hoy.
  const primera = primeraCompra(lotes)

  // Otra persona está bajando la historia de este activo ahora mismo
  // (`motivo: 'bajando'`): el servidor no deja un pedido esperando, así que se
  // vuelve a pedir solo, unas pocas veces.
  const intentos = useRef(0)
  useEffect(() => {
    if (actual?.motivo !== 'bajando' || intentos.current >= 5) return
    const t = setTimeout(() => { intentos.current += 1; reintentar() }, 3000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actual])

  // Tu resultado para dibujar la LÍNEA de tu precio:
  //   · dólares: al dólar del día de cada compra (`pnlPctLinea`), sin importar
  //     la preferencia de la pantalla; null si a alguna compra le falta ese dólar;
  //   · pesos: sólo si todo lo compraste en pesos (`costoPesos`, con la cuenta
  //     de costo de la ficha) y el gráfico es el de BYMA (misma unidad que tus
  //     lotes). Si no, no se dibuja: no hay un "precio en pesos" tuyo que sea verdad.
  const pnlPct = useMemo(() => {
    if (moneda === 'usd') return pnlPctLinea === undefined ? pnlPctUsd : pnlPctLinea
    if (!actual?.disponible || actual.convertida || !costoPesos) return null
    const ultimo = actual.puntos[actual.puntos.length - 1]?.c
    return costoPesos.invertido > 0 && ultimo > 0
      ? (costoPesos.cantidad * ultimo) / costoPesos.invertido - 1 : null
  }, [moneda, pnlPctUsd, pnlPctLinea, actual, costoPesos])

  // `visto`: el rango que se está viendo (null si se acercó o movió a mano);
  // `recientes`: cuántos días es «Lo reciente» (null = no hace falta).
  // `arriba`: «La lectura de hoy», encima del marco. Su lugar existe siempre
  // (null mientras carga): así el marco no se vuelve a armar al llegar los datos.
  const marco = (hijos, { conPesos = datos.ars?.disponible !== false, visto = ventana ? null : rango ?? (anchoGrafico > 0 && anchoGrafico < ANCHO_ANGOSTO ? 'reciente' : 'todo'), recientes = null, textoReciente = null, compartir = null, antesDeCompartir = null, arriba = null, analisis = null, deshacer = null } = {}) => (
    <>{arriba}<Marco analisis={pantallaEntera ? null : analisis} entera={pantallaEntera} deshacer={deshacer} onAlto={setAltoGrande} hastaAbajo={llegaAlBorde} botonesEn={botonesEn} moneda={moneda} setMoneda={setMoneda} rango={visto} setRango={elegirRango} recientes={recientes} textoReciente={textoReciente} compartir={compartir} antesDeCompartir={antesDeCompartir} archivo={archivoDelGrafico(asset)}
      conPesos={conPesos} conTuyo={!!primera} tipo={tipo} setTipo={setTipo} intervalo={intervalo} setIntervalo={elegirIntervalo}
      grande={grande} setGrande={pantallaEntera ? null : setGrande} titulo={titulo}>{hijos}</Marco></>
  )
  // Cargando: el marco con sus botones queda quieto y el gris va adentro, con la
  // altura del gráfico ya reservada (antes desaparecía todo y la página saltaba).
  // La MISMA altura que el gráfico (altoDelGrafico), también en pantalla
  // completa: era un 22rem fijo y, al pasar a 4H con las velas tardando, el
  // gráfico ampliado se achicaba y volvía a agrandarse (Nico, 31/10).
  const areaCargando = altoDelArea(grande, ajustado ? altoGrande : null)
  const cargando = <div role="status" aria-label="Cargando gráfico" data-area-grafico="cargando" style={areaCargando.style} className={`${areaCargando.className} rounded-lg bg-bg-2/40 esqueleto`} />
  if (actual === undefined) {
    return moneda === 'usd' && datos.ars === undefined && !datos.usd ? (
      <div role="status" aria-label="Cargando gráfico" className="h-72 mb-5 rounded-lg bg-bg-2/40 border border-line esqueleto" />
    ) : marco(cargando)
  }
  if (actual?.error) {
    return marco(
      <div className="flex flex-wrap items-center gap-3 py-6 justify-center text-sm text-ink-1">
        No se pudo cargar el gráfico.
        <button type="button" onClick={reintentar}
          className="min-h-10 px-3 rounded-lg border border-line-2 text-ink-0 hover:bg-bg-2">Reintentar</button>
      </div>)
  }
  if (!actual?.disponible) {
    // Un CEDEAR sin escala conocida (`motivo: 'sin_escala'`): con el menú para
    // pasar a dólares aunque los dólares todavía no se hayan pedido (se llega
    // en pesos desde el link de una alerta en pesos: auditoría 06/11, H9).
    if (moneda === 'ars' && (datos.usd?.disponible || actual?.motivo === 'sin_escala')) {
      return marco(<p className="text-sm text-ink-2">{sinPrecioEnPesos(actual?.motivo)}</p>, { conPesos: false })
    }
    // Sin velas: el gráfico de siempre. Si el servidor no las pudo traer en el
    // momento (un activo que nadie sigue), se dice por qué (`motivo`).
    const aviso = actual?.motivo === 'bajando' && intentos.current < 5
      ? 'Estamos trayendo la historia de este activo…'
      : actual?.motivo === 'tope' || actual?.motivo === 'bajando'
      ? 'Ahora no pudimos traer la historia completa de este activo. Probá de nuevo en un rato.'
      : actual?.motivo === 'sin_datos'
        ? 'No encontramos la historia de precios de este activo para el análisis técnico.'
        : null
    return symbolMiniChart ? (
      <section className="mb-5">
        {aviso && <p className="text-[13px] text-ink-1 mb-2">{aviso}</p>}
        <div className="text-[12.5px] text-ink-2 mb-2 font-medium">Precio · últimos 30 días</div>
        <div className="bg-bg-1 border border-line/60 rounded-lg p-3">
          <AssetMiniChart symbol={symbolMiniChart} />
        </div>
      </section>
    ) : null
  }

  // En 1H y 4H el gráfico dibuja las velas de horas (`serie`); la lectura, las
  // tarjetas, tu precio y lo demás siguen saliendo de las diarias (`actual`).
  // Lo que se guarda por día (tus dibujos, tus notas) se ubica por fecha y
  // hora con `porHora` (utils/velasPorHora.ubicadorPorHora).
  const horas = cadaHoras && porHoras.datos?.disponible && porHoras.datos.puntos?.length ? porHoras.datos : null
  const serie = horas ? horas.puntos : actual.puntos
  const porHora = horas ? ubicadorPorHora(serie, { sesion: horas.sesion, cada: cadaHoras, diarios: actual.puntos }) : null
  const total = serie.length
  const semanales = tipo === 'velas' && intervalo === 'semana'
  // Cuántos días muestra el rango elegido; «Desde que lo tenés», desde tu
  // primera compra; «Lo reciente», el período de entrada de esta temporalidad
  // (MESES_DE_ENTRADA) o, si es menos, las velas que entran a un ancho legible.
  const porPeriodo = puntosDelPeriodo(serie, MESES_DE_ENTRADA[horas ? cadaHoras : semanales ? 'semana' : 'dia'])
  const porAncho = horas ? velasRecientes(anchoGrafico, total) : diasRecientes(anchoGrafico, total, semanales ? 5 : 1)
  const recientes = porPeriodo && porAncho ? Math.min(porPeriodo, porAncho) : porPeriodo || porAncho
  const rangoVisto = rango ?? (recientes ? 'reciente' : 'todo')
  const nRango = rangoVisto === 'tuyo' && primera
    ? Math.max(RUEDAS_MINIMAS, puntosDesde(serie, primera))
    : rangoVisto === 'reciente' && recientes ? recientes
      : total
  // La ventana en LUGARES (ver tecnico.margenDerecho): los días que se ven más
  // el aire vacío de la derecha, por donde se puede arrastrar hacia el futuro.
  const inicial = ventanaInicial(nRango, total)
  const v0 = ventana || inicial
  const nVista = v0.n
  const finVista = Math.min(v0.fin, total + futuroMaximo(nVista))
  const inicioVista = Math.max(0, finVista - nVista)
  const diarios = serie.slice(inicioVista, Math.min(finVista, total))
  const huecosDias = Math.max(0, finVista - total)
  const puntos = semanales ? velasSemanales(diarios, actual.puntos.slice(Math.max(0, inicioVista - 7), inicioVista)) : diarios
  const huecos = semanales ? Math.round(huecosDias / 5) : huecosDias
  // La vela de hoy (useVelaDeHoy) se suma a las diarias y semanales; en 1H/4H
  // las horas traen su propia vela en curso (al juntar las dos, 30/10).
  const dibujo = sumarVelaDeHoy({ puntos, huecos, vivas: horas ? null : vivas, ultimaGuardada: actual.puntos[actual.puntos.length - 1]?.d,
    semanales, diarios, previos: actual.puntos.slice(Math.max(0, inicioVista - 7), inicioVista), alBorde: finVista >= total,
    cuenta: cuentaDeLaSerie })
  const conHoy = dibujo.puntos[dibujo.puntos.length - 1]?.hoy ? dibujo.puntos[dibujo.puntos.length - 1] : null
  // El contador de cuánto falta para que cierre la vela en curso, debajo del
  // precio (Nico, 02/11, como TradingView): sólo si la última vela que se ve
  // está en curso (el servidor lo sabe: rueda abierta, feriados, cierre
  // temprano). Cuenta hasta el cierre de ESTA temporalidad (utils/cierreDeVela).
  const ultimaVista = dibujo.puntos[dibujo.puntos.length - 1]
  const cuenta = horas ? (ultimaVista?.enCurso ? { mercado: horas.mercado, cada: cadaHoras } : null)
    : conHoy?.enCurso && vivas?.mercado ? { mercado: vivas.mercado, cada: semanales ? 'semana' : 'dia' } : null
  // Las velas vivas que se ven, como días más de la serie (en diarias ocupan
  // los lugares siguientes al último guardado, `diaDelLugar` da esos índices):
  // medir, tu tesis de hoy y tus compras de hoy caen en ellas y no en «lo que
  // todavía no pasó».
  const vivasVistas = semanales ? [] : dibujo.puntos.slice(puntos.length)
  const serieConHoy = horas ? serie : vivasVistas.length ? [...actual.puntos, ...vivasVistas] : actual.puntos
  const vista = { n: nVista, fin: finVista, total }
  // true = el gesto ya usó lo que venía juntando: movió el gráfico o lo empujó
  // contra el tope (ver tecnico.zoomEnElTope). Los tres gestos empiezan de cero.
  const zoom = (factor, f) => { const v2 = zoomVentana(vista, factor, f); if (v2) setVentana(v2); return !!v2 || zoomEnElTope(vista, factor) }
  // Desde la ventana ANTERIOR (no la de este dibujo): la inercia y un dedo
  // rápido mandan varios movimientos antes de que se vuelva a dibujar, y con la
  // de este dibujo el segundo repetía el primero y se perdía.
  const mover = (frac) => setVentana(prev => {
    const base = prev ? { n: prev.n, fin: Math.min(prev.fin, total + futuroMaximo(prev.n)), total } : vista
    return moverVentana(base, frac) || prev
  })
  const promedio = lineaPromedio(actual.puntos, pnlPct,
    moneda === 'usd' ? variacionDeHoy(referencia?.precio, actual.cierre_ref) : 0)
  const ultimaFecha = actual.puntos[actual.puntos.length - 1]?.d
  // Hasta el último día que se dibuja: con la vela de hoy, hoy; en 1H/4H, hoy
  // también (las diarias todavía no lo tienen).
  const misMarcas = marcas(lotes, operaciones).filter(m => m.fecha <= serieConHoy[serieConHoy.length - 1]?.d)
  // Sin precios de la última semana se avisa arriba (antes sólo se veía la fecha
  // en letra chica al pie). Lo dice el servidor (`vieja`, tecnico.es_vieja, desde
  // el día argentino): antes se contaba acá desde las 9 de la mañana del último
  // precio con el reloj de la compu, y el octavo día hasta las 9 el Backtesting ya
  // decía «viejo» y el gráfico todavía no (auditoría de «1 año» 06/11, H7).
  // Con el aviso de hoy en la tarjeta que el precio de hoy da vuelta (la
  // lectura sigue con el cierre: utils/tecnico.js `avisosDeHoy`).
  const lista = conAvisosDeHoy(tarjetas(actual.lectura), vivas, actual.lectura)
  const distintas = tendenciasDistintas(datos.usd?.lectura, datos.ars?.lectura)
  const alternar = (k) => setVer(x => ({ ...x, [k]: !x[k] }))
  const losEventos = eventos[moneda] || []
  // Al prender el Fibonacci o las ondas, el gráfico se acerca a lo medido si se
  // ve chico, con el aire de la derecha de siempre.
  const acercar = (v2) => { if (v2) setVentana({ n: v2.n + margenDerecho(v2.n), fin: v2.fin + margenDerecho(v2.n) }) }
  const deFabrica = sonDeFabrica(ver) && tipo === TIPO_DE_FABRICA && escalaDePrecio === ESCALA_DE_FABRICA && !Object.keys(altosPaneles).length
  const volverDeFabrica = () => {
    setVerEstado({ ...CAPAS_DE_FABRICA }); olvidarCapas()
    setTipoEstado(TIPO_DE_FABRICA); olvidarTipo()
    setEscalaEstado(ESCALA_DE_FABRICA); olvidarEscala()
    setAltosPaneles({}); olvidarAltos()
    setMedirEstado({ activo: false, a: null, b: null })
    setDibujarEstado({ tipo: null, puntos: [] })
  }
  // Un toque en el gráfico (modo medir): el lugar `k` (puede caer en el
  // espacio vacío de la derecha) y el precio a esa altura. En velas semanales,
  // el ÚLTIMO día de esa semana (el de la vela); hacia adelante, cada vela son 5
  // días de mercado.
  const porVela = semanales ? 5 : 1
  const diaDelLugar = (k) => {
    if (k > puntos.length - 1) return total - 1 + Math.round((k - (puntos.length - 1)) * porVela)
    if (!semanales) return inicioVista + k
    const sig = puntos[k + 1]
    const j = sig ? Math.max(0, indiceDeFecha(diarios, sig.d) - 1) : diarios.length - 1
    return inicioVista + j
  }
  // Y al revés: dónde cae en lo que se ve un día medido (fuera de la vista,
  // un lugar afuera del ancho; el gráfico lo dibuja contra el borde).
  const lugarDelDia = (i) => {
    // Una vela por lugar (diarias, 1H y 4H): siempre a su distancia del primer
    // lugar que se ve, también hacia adelante o antes de la historia. La
    // cuenta de abajo, «desde la última vela que se ve», sólo valía mirando
    // hasta hoy: con el gráfico corrido hacia atrás, una línea que llegaba a
    // la vela en curso (con decimales, en 1H) se dibujaba corrida.
    if (!semanales) return i - inicioVista
    if (i > total - 1) return puntos.length - 1 + (i - (total - 1)) / porVela
    // Antes de la historia guardada (un punto anclado en un día que ya se
    // borró): afuera a la izquierda, a su distancia (utils/dibujos diaDelPunto).
    if (i < 0) return lugarDelDia(0) + i / porVela
    const d = actual.puntos[i]?.d
    const k = d ? indiceDeFecha(puntos, d) : null
    return k != null ? k : (d < (puntos[0]?.d || '') ? -1 : puntos.length)
  }
  // Lo que se guarda de un punto tocado (`i`: su lugar en la serie del
  // gráfico) y, al revés, en qué lugar cae un punto guardado: por día en
  // diarias y semanales; por fecha y hora en 1H/4H (null: antes de las velas
  // de horas que hay, no se sabe dónde va y no se dibuja).
  const puntoGuardado = (i, precio, f = 0) => (porHora
    ? porHora.puntoDelLugar(i + f, precio, { fraccion: f > 0 }) : puntoDelDia(actual.puntos, i, precio, f))
  const lugarGuardado = (q) => (porHora ? porHora.lugarDelPunto(q) : diaDelPunto(actual.puntos, q))
  // Después de un dibujo, la herramienta se apaga (como TradingView), salvo con
  // «Seguir dibujando» prendido: queda elegida para hacer otro igual.
  const terminado = () => setDibujarEstado(d => ({ tipo: seguirDibujando ? d.tipo : null, puntos: [], ...(seguirDibujando && d.simbolo ? { simbolo: d.simbolo } : {}) }))
  const tocar = (k, precio) => {
    if (!(precio > 0)) return
    const p = { i: diaDelLugar(k), precio }
    const guardado = (q) => puntoGuardado(q.i, q.precio)
    if (seEscribe(dibujar.tipo) && dibujar.tipo !== 'nota') {
      // El texto y el globo (utils/figuras): sus toques y después el texto (el
      // cartel de arriba). Tocar de nuevo antes de guardar cambia de lugar el último.
      const n = toquesDe(dibujar.tipo)
      const puntos = dibujar.puntos.length >= n ? [...dibujar.puntos.slice(0, n - 1), p] : [...dibujar.puntos, p]
      setDibujarEstado({ tipo: dibujar.tipo, puntos })
    } else if (FIGURAS[dibujar.tipo]) {
      const tipo = dibujar.tipo, f = FIGURAS[tipo]
      const puntos = [...dibujar.puntos, p]
      if (puntos.length < toquesDe(tipo)) { setDibujarEstado({ ...dibujar, puntos }); return }
      if (f.ancho) {
        // El canal de Fibonacci, como el canal: el tercer toque es el ancho (su 100 %).
        const [a, b] = puntos.map(guardado)
        const crudo = anchoDelCanal({ k: puntos[0].i, precio: puntos[0].precio }, { k: puntos[1].i, precio: puntos[1].precio }, { k: p.i, precio: p.precio }, escalaDePrecio)
        const ancho = Math.round(crudo * 1e4) / 1e4 || crudo
        if (anchoQueVale(ancho, escalaDePrecio)) cambiarDibujos([...misDibujos, { id: idNuevo(), tipo, a, b, ancho, ...marcaDeEscala(escalaDePrecio) }])
        else if (crudo !== 0) setAviso('Ese canal no entra en la escala logarítmica: sus líneas quedarían a cientos de millones de veces una de la otra. Probá con la base menos empinada o con el tercer toque más cerca de ella.')
      } else if (f.lista) {
        cambiarDibujos([...misDibujos, { id: idNuevo(), tipo, puntos: puntos.map(guardado), ...(f.escala ? marcaDeEscala(escalaDePrecio) : {}) }])
      } else {
        const [a, b] = puntos.map(guardado)
        cambiarDibujos([...misDibujos, { id: idNuevo(), tipo, a, ...(b ? { b } : {}),
          ...(f.escala ? marcaDeEscala(escalaDePrecio) : {}), ...(tipo === 'icono' ? { simbolo: dibujar.simbolo || 'cohete' } : {}) }])
      }
      terminado()
    } else if (dibujar.tipo === 'zona') {
      // «Acercar una zona»: dos toques y el gráfico muestra lo que queda entre los dos días.
      if (!dibujar.puntos.length) { setDibujarEstado({ tipo: 'zona', puntos: [p] }); return }
      const i1 = Math.min(dibujar.puntos[0].i, p.i), i2 = Math.max(dibujar.puntos[0].i, p.i)
      const n = Math.max(RUEDAS_MINIMAS * (semanales ? 5 : 1), i2 - i1 + 1)
      setVentana({ n, fin: Math.min(i1 + n, total + futuroMaximo(n)) })
      setDibujarEstado({ tipo: null, puntos: [] })
    } else if (dibujar.tipo === 'nota') {
      // Una nota: el punto y después el texto (el cartel de arriba). Tocar
      // otro punto antes de guardar la cambia de lugar.
      setDibujarEstado({ tipo: 'nota', puntos: [p] })
    } else if (dibujar.tipo === 'horizontal') {
      cambiarDibujos([...misDibujos, { id: idNuevo(), tipo: 'horizontal', precio: precioRedondo(precio) }])
      terminado()     // una línea por vez, como TradingView (salvo «Seguir dibujando»)
    } else if (dibujar.tipo === 'tendencia' || dibujar.tipo === 'fibonacci') {
      if (!dibujar.puntos.length) { setDibujarEstado({ tipo: dibujar.tipo, puntos: [p] }); return }
      // La tendencia recuerda la escala en que se dibujó (recta en ella, también
      // para el aviso); el Fibonacci no: sus niveles son precios.
      cambiarDibujos([...misDibujos, { id: idNuevo(), tipo: dibujar.tipo, a: guardado(dibujar.puntos[0]), b: guardado(p),
        ...(dibujar.tipo === 'tendencia' ? marcaDeEscala(escalaDePrecio) : {}) }],
        { apaga: dibujar.tipo === 'fibonacci' ? 'fib' : null })
      // Tu Fibonacci reemplaza al automático (si no, se mezclan las rayas);
      // el automático se vuelve a prender desde su botón.
      if (dibujar.tipo === 'fibonacci') {
        setVer(x => ({ ...x, fib: false }))
        // En 1H/4H el automático no se ve: se dice, si no, al volver a 1D no estaba.
        if (horas && ver.fib) setAviso('Se apagó el Fibonacci automático de las velas diarias, para que no se mezcle con el tuyo. Se vuelve a prender desde el botón Fibonacci, en 1D.')
      }
      terminado()
    } else if (dibujar.tipo === 'canal') {
      // El canal paralelo (Nico, 29/10): dos toques para la línea de abajo y
      // el tercero, a la altura de la paralela (arriba o abajo).
      const puntos = [...dibujar.puntos, p]
      if (puntos.length < 3) { setDibujarEstado({ tipo: 'canal', puntos }); return }
      const [a, b] = puntos.map(guardado)
      // En la escala que se mira: en logarítmica, el ancho es cuánto multiplica la paralela.
      const crudo = anchoDelCanal({ k: puntos[0].i, precio: puntos[0].precio }, { k: puntos[1].i, precio: puntos[1].precio }, { k: p.i, precio: p.precio }, escalaDePrecio)
      const ancho = Math.round(crudo * 1e4) / 1e4 || crudo
      // La misma regla que la cuenta: uno que no vale trabaría el guardado de todos tus dibujos.
      if (anchoQueVale(ancho, escalaDePrecio)) cambiarDibujos([...misDibujos, { id: idNuevo(), tipo: 'canal', a, b, ancho, ...marcaDeEscala(escalaDePrecio) }])
      else if (crudo !== 0) setAviso('Ese canal no entra en la escala logarítmica: sus dos líneas quedarían a cientos de millones de veces una de la otra. Probá con la primera línea menos empinada o con el tercer toque más cerca de ella.')
      terminado()
    } else if (dibujar.tipo === 'extension') {
      const puntos = [...dibujar.puntos, p]
      if (puntos.length < 3) { setDibujarEstado({ tipo: 'extension', puntos }); return }
      const [a, b, c] = puntos.map(guardado)
      cambiarDibujos([...misDibujos, { id: idNuevo(), tipo: 'extension', a, b, c }])
      terminado()
    } else if (LADO_POSICION[dibujar.tipo]) {
      // La posición (Nico, 03/11): un toque, en la entrada. Sale como en
      // TradingView: unas velas hacia adelante y con el stop a un 8 % de lo
      // que se ve de alto (el objetivo, al doble: ratio 2). Después se ajusta
      // arrastrando el objetivo, el stop o el borde. En logarítmica, ese 8 %
      // del alto es un porcentaje del precio (lo que se ve de alto).
      const e = escala.current?.escalaDePrecio
      const lo = escala.current?.min ?? precio * 0.9, hi = escala.current?.max ?? precio * 1.1
      const riesgo = esLog(e) ? precio - precioCorrido(precio, -0.08 * largoEnEje(lo, hi, e), e) : (hi - lo) * 0.08
      const a = guardado(p)
      const b = puntoGuardado(diaDelLugar(k + VELAS_DE_LA_POSICION), precio)
      cambiarDibujos([...misDibujos, { id: idNuevo(), ...posicionNueva(LADO_POSICION[dibujar.tipo], a, b, riesgo) }])
      terminado()
    } else if (FORMA_ELLIOTT[dibujar.tipo]) {
      // El segundo click de un doble click cae en el mismo lugar que el
      // primero: no es una onda nueva (el doble click termina el conteo).
      const ult = dibujar.puntos[dibujar.puntos.length - 1]
      if (ult && ult.i === p.i && Math.abs(ult.precio - p.precio) <= ult.precio * 0.002) return
      const puntos = [...dibujar.puntos, p]
      if (puntos.length >= etiquetasDe(FORMA_ELLIOTT[dibujar.tipo]).length) terminarElliott(puntos)
      else setDibujarEstado({ tipo: dibujar.tipo, puntos })
    } else {
      setMedirEstado(m => (m.a && !m.b ? { ...m, b: p } : { activo: true, a: p, b: null }))
    }
  }
  // Tu conteo de Elliott se termina con «Terminar acá», con doble click o click
  // derecho en el gráfico (uno que va por la onda 3) o solo, al llegar a la 5
  // (impulso) o a la C (corrección). Como con el Fibonacci, apaga el automático.
  function terminarElliott(puntos = dibujar.puntos) {
    const forma = FORMA_ELLIOTT[dibujar.tipo]
    if (puntos.length >= 2 && forma) {
      cambiarDibujos([...misDibujos, { id: idNuevo(), tipo: 'elliott', forma, puntos: puntos.map(q => puntoGuardado(q.i, q.precio)) }], { apaga: 'ell' })
      setVer(x => ({ ...x, ell: false }))
      if (horas && ver.ell) setAviso('Se apagó el conteo automático de Elliott de las velas diarias, para que no se mezcle con el tuyo. Se vuelve a prender desde el botón Patrones, en 1D.')
    }
    terminado()
  }
  // Un trazo del pincel (Nico, 29/10), ya soltado: cada punto a su día, con
  // la fracción del lugar para que no quede en escalones. La herramienta
  // sigue prendida (se dibuja de a varios trazos) hasta Esc o «Listo».
  const trazarPincel = (lista) => {
    // Sólo precios de verdad: en la franja del volumen la altura puede dar
    // cero o menos, y un punto así haría que tu cuenta rechace TODOS tus
    // dibujos de este activo (la lista va entera).
    const puntos = lista.filter(q => q.precio > 0).map(q => {
      const base = Math.max(0, Math.floor(q.k))
      return puntoGuardado(diaDelLugar(base), q.precio, q.k - base)
    })
    // El resaltador (Nico, 08/12) es un trazo igual, que se ve grueso y transparente.
    const tipo = dibujar.tipo === 'resaltador' ? 'resaltador' : 'pincel'
    if (puntos.length >= 2) cambiarDibujos([...misDibujos, { id: idNuevo(), tipo, puntos: puntos.slice(0, PINCEL_MAXIMO) }])
  }
  // El imán (Nico, 08/12): el precio tocado va al más cercano de su vela
  // (apertura, máximo, mínimo o cierre), como el imán fuerte de TradingView.
  // `k`: el lugar en lo que se ve. Hacia adelante (sin vela) queda donde se tocó.
  const imantar = (k, precio) => {
    const v = dibujo.puntos[k]
    const precios = v ? [v.o, v.h, v.l, v.c].filter(x => x > 0) : []
    return precios.length ? precios.reduce((m, x) => (Math.abs(x - precio) < Math.abs(m - precio) ? x : m)) : precio
  }
  // La goma de borrar: un dibujo tuyo (o el Fibonacci o el conteo automáticos,
  // que se apagan) se borra; una banderita de tu tesis no se borra desde acá: se elige.
  const borrarConGoma = (id) => {
    if (esClaveDeTesis(id) || esClaveDeGrupo(id)) { setElegido(id); return }
    borrarDibujo(id)
  }
  // Doble click o click derecho en el gráfico mientras se cuenta: «hasta acá».
  const terminarDesdeElGrafico = () => {
    if (FORMA_ELLIOTT[dibujar.tipo] && dibujar.puntos.length >= 2) { terminarElliott(); return true }
    return false
  }
  // Soltaste un dibujo arrastrado (Grafico): `que` es la punta agarrada o
  // 'todo'; `dk`, cuántos lugares se corrió y `dp`, cuánto en el eje de la
  // escala que se mira (plata en lineal; en log, cuánto multiplica). Cada punta
  // se guarda otra vez por día, como al dibujarla: en diarias un lugar es un
  // día; en semanales, el día de esa vela (o 5 días por vela antes del gráfico).
  const moverDibujo = (id, que, dk, dp) => {
    const correr = (q) => {
      const i = lugarGuardado(q)
      // En 1H/4H se corre por velas y se guarda el momento nuevo; corrida sólo
      // de precio, el punto queda donde estaba (día, hora y todo), como en diarias.
      if (porHora && !dk) return { ...q, precio: precioRedondo(precioCorrido(q.precio, dp, escalaDePrecio)) }
      if (porHora) return porHora.puntoDelLugar(Math.max(0, i + dk), precioCorrido(q.precio, dp, escalaDePrecio), { fraccion: q.f != null })
      const k = lugarDelDia(i) + dk
      // Corrida sólo de precio, el día queda (en semanales, si no, iría al
      // último día de su semana) y también su hora, si se dibujó en 1H/4H.
      // El pincel conserva dónde iba dentro del día (`f`).
      const i2 = !semanales || !dk ? i + dk : k >= 0 ? diaDelLugar(Math.round(k)) : i + Math.round(dk * porVela)
      const nuevo = puntoDelDia(actual.puntos, Math.max(0, i2), precioCorrido(q.precio, dp, escalaDePrecio), q.f || 0)
      return !dk && q.t != null ? { ...nuevo, t: q.t } : nuevo
    }
    const correrPrecio = (x) => precioRedondo(precioCorrido(x, dp, escalaDePrecio))
    const correrPunta = (x) => precioCorrido(x, dp, escalaDePrecio, false)
    cambiarDibujos(misDibujos.map(d => {
      if (d.id !== id) return d
      // El ancho de un canal se mide en su punta, a mitad de camino POR LUGAR:
      // con el canal como se ve (dibujosEnVista), igual que mientras se
      // arrastraba. Con la vista en otra escala que el canal, medirlo en otro
      // lugar daría otro ancho que el que se vio.
      if (que === 'ancho') {
        const visto = dibujosEnVista.find(x => x.id === id)
        return visto ? { ...d, ancho: dibujoCorrido(visto, que, correr, correrPrecio, correrPunta).ancho } : d
      }
      return dibujoCorrido(d, que, correr, correrPrecio)
    }))
    // Con aviso: el aviso la sigue (lee la línea guardada cada noche). Se dice.
    if (alertaDeLinea(avisos.items, { asset, moneda, dibujo: id })) {
      const canal = misDibujos.find(d => d.id === id)?.tipo === 'canal'
      setNotaAviso({ texto: `Moviste ${canal ? 'tu canal' : 'tu línea'}. El aviso ${canal ? 'lo' : 'la'} sigue: desde la próxima rueda mira esta posición.`, deshacer: true })
    }
  }
  // Lo que se calcula con las velas, para un dibujo ya en lo que se ve (con
  // `k`): la recta del canal de regresión (los cierres entre sus dos días, de
  // la serie de esta temporalidad) y lo que mide un rango de fechas (cuántas
  // velas y cuántos días corridos), y lo que dice un triángulo de ruptura
  // (dónde tocó cada línea, si rompió y cuándo: utils/figuras
  // analizarTriangulo). La misma cuenta para lo guardado y para lo que se está
  // dibujando (CapaDibujos `completar`).
  function completarConVelas(d) {
    if (d.tipo === 'triangulo') {
      // Con TODAS las velas desde el primer toque hasta hoy (también las que
      // quedan fuera de lo que se ve); en semanales, las semanas que se ven.
      const vela = (k) => (semanales ? dibujo.puntos[k] : serieConHoy[inicioVista + k])
      const ultimo = semanales ? dibujo.puntos.length - 1 : serieConHoy.length - 1 - inicioVista
      const t = analizarTriangulo(d.puntos, vela, ultimo, d.escala)
      if (!t) return d
      const fechaDe = (k) => (horas ? fechaHoraCorta(serieConHoy[inicioVista + k]?.t) : fechaCorta(vela(k)?.d))
      const { titulo, estado } = textosDelTriangulo(t, horas ? 'velas' : semanales ? 'semanas' : 'ruedas', fechaDe)
      return { ...d, triangulo: { titulo, estado, toques: t.toques, ruptura: t.ruptura } }
    }
    if (d.tipo !== 'regresion' && d.tipo !== 'rango_fechas') return d
    if (!d.a || !d.b) return d
    const [p, q] = d.a.k <= d.b.k ? [d.a, d.b] : [d.b, d.a]
    if (d.tipo === 'rango_fechas') {
      const velas = Math.round(q.k - p.k)
      const i1 = diaDelLugar(Math.round(p.k)), i2 = diaDelLugar(Math.round(q.k))
      const f1 = serieConHoy[Math.min(Math.max(0, i1), serieConHoy.length - 1)]?.d
      const f2 = serieConHoy[Math.min(Math.max(0, i2), serieConHoy.length - 1)]?.d
      const corridos = f1 && f2 && i2 <= serieConHoy.length - 1 ? Math.round((Date.parse(f2) - Date.parse(f1)) / 86400000) : null
      const unidad = horas ? 'velas' : semanales ? 'semanas' : 'ruedas'
      const textoVelas = `${velas} ${velas === 1 ? unidad.slice(0, -1) : unidad}`
      return { ...d, rotulo: corridos != null && !horas ? `${textoVelas} · ${corridos} ${corridos === 1 ? 'día' : 'días'}` : textoVelas }
    }
    // La regresión: con los cierres de TODAS las velas entre los dos días,
    // también las que quedan fuera de lo que se ve (así no cambia al mover el
    // gráfico; en 1H/4H, las horas). En semanales, las semanas que se ven.
    const vela = (k) => (semanales ? dibujo.puntos[k] : serieConHoy[inicioVista + k])
    const cierres = []
    for (let k = Math.ceil(p.k); k <= Math.floor(q.k); k++) cierres.push({ k, c: vela(k)?.c })
    const r = regresion(cierres)
    return r ? { ...d, recta: { k1: p.k, k2: q.k, p1: r.en(p.k), p2: r.en(q.k), desvio: r.desvio } } : d
  }
  // Los dibujos en lo que se ve: cada punto en su lugar (`k`) y su precio.
  // En 1H/4H el lugar ya trae la fracción de la vela; un dibujo con algún
  // punto sin lugar (antes de las velas de horas que hay) no se dibuja ahí.
  const enVista = (q) => {
    const i = lugarGuardado(q)
    return i == null ? null : { k: lugarDelDia(i) + (porHora ? 0 : (q.f || 0)), precio: q.precio }
  }
  // Lo que lleva una lista de puntos (un conteo, un trazo, un patrón) los pasa todos.
  const dibujosEnVista = misDibujos.map(d => (d.tipo === 'horizontal' ? d
    : Array.isArray(d.puntos) ? { ...d, puntos: d.puntos.map(enVista) }
      : { ...d, a: enVista(d.a), ...(d.b ? { b: enVista(d.b) } : {}), ...(d.c ? { c: enVista(d.c) } : {}) }))
    .filter(d => !(d.puntos || [d.a, d.b, d.c]).some(q => q === null))
    .map(completarConVelas)
  const sinLugarEnHoras = porHora ? misDibujos.length - dibujosEnVista.length : 0
  // Qué pasó con cada posición desde la entrada, con las velas que hay (en
  // semanales, las diarias: el objetivo o el stop se tocan un día, no una
  // semana), y en qué lugar de lo que se ve pasó.
  const resultados = {}
  for (const d of misDibujos) {
    if (d.tipo !== 'posicion') continue
    const ia = lugarGuardado(d.a), ib = lugarGuardado(d.b)
    if (ia == null || ib == null) continue
    const r = resultadoDePosicion(d, serieConHoy, Math.floor(ia), Math.floor(ib))
    const precioHecho = r.estado === 'objetivo' ? d.objetivo : r.estado === 'stop' ? d.stop : r.precio
    resultados[d.id] = r.i != null ? { ...r, k: lugarDelDia(r.i), precio: precioHecho } : r
  }
  // Cada versión de tu tesis, en el día en que la escribiste (o el día de
  // mercado de antes, si fue un fin de semana) y al cierre de ese día. Antes
  // de lo que hay guardado, no va.
  // En 1H/4H, la última vela de ese día: su cierre es el del día.
  const tesisEnVista = tesis.map(t => {
    const i = indiceDeFecha(serieConHoy, String(t.escrita_el || '').slice(0, 10))
    if (i == null || !(serieConHoy[i]?.c > 0)) return null
    return { id: t.id, texto: t.texto, escrita_el: t.escrita_el, k: lugarDelDia(i), precio: serieConHoy[i].c }
  }).filter(Boolean)
  // La nota nueva, ya escrita: se guarda con el resto (deshacer la incluye).
  // Dónde está un dibujo, para la lista de tus dibujos: su precio, o su día y
  // su precio; lo que escribiste, su comienzo.
  const dondeDelDibujo = (d) => {
    if (d.tipo === 'horizontal') return fmtPrecio(d.precio, moneda)
    if (CON_TEXTO.includes(d.tipo)) { const t = String(d.texto || ''); return `«${t.length > 40 ? `${t.slice(0, 40)}…` : t}»` }
    const p = d.a || d.puntos?.[0]
    return p ? `${fechaCorta(p.d)}${p.mas ? ` (+${p.mas})` : ''} · ${fmtPrecio(p.precio, moneda)}` : ''
  }
  // Lo mismo para el texto y el globo de texto (utils/figuras: `escribe`).
  const guardarNota = () => {
    const tipo = dibujar.tipo, texto = limpiarNota(textoNota)
    const [p, q] = dibujar.puntos
    if (!texto || !p || (tipo === 'globo' && !q)) return
    cambiarDibujos([...misDibujos, { id: idNuevo(), tipo, a: puntoGuardado(p.i, p.precio), ...(tipo === 'globo' ? { b: puntoGuardado(q.i, q.precio) } : {}), texto }])
    setDibujarEstado({ tipo: null, puntos: [] })
    setTextoNota('')
  }
  const corregirNota = (id, texto) => {
    const t = limpiarNota(texto)
    if (!t) return
    cambiarDibujos(misDibujos.map(d => (d.id === id ? { ...d, texto: t } : d)))
    setEditandoNota(false)
  }
  // «Ver tu tesis»: desde pantalla completa, primero vuelve a la ficha.
  const verTesis = onVerTesis ? () => { setElegido(null); if (grande) setGrande(false); setTimeout(onVerTesis, 0) } : null
  // Los avisos de líneas miran cada noche la línea por DÍA (backend
  // tecnico.valor_de_linea): una inclinada dibujada en 1H/4H con las dos
  // puntas el mismo día no la pueden seguir (nunca avisaban), y una que
  // cruza días la seguirían con la inclinación que tiene en diarias, no la
  // que se ve en horas. Por eso el aviso de una inclinada se pone en diarias,
  // y nunca para una que empieza y termina el mismo día. Con un aviso ya
  // puesto, el botón queda: es por donde se apaga.
  const sinAvisoDeLinea = (() => {
    const d = misDibujos.find(x => x.id === elegido)
    if (!d || (d.tipo !== 'tendencia' && d.tipo !== 'canal')) return null
    if (alertaDeLinea(avisos.items, { asset, moneda, dibujo: d.id })) return null
    if (horas) return 'Los avisos de líneas miran el cierre de cada día: para ponerle uno a esta, elegila en velas diarias (1D).'
    if (diaDelPunto(actual.puntos, d.a) === diaDelPunto(actual.puntos, d.b)) {
      return 'Esta línea empieza y termina el mismo día: el aviso, que mira el cierre de cada día, no la puede seguir.'
    }
    return null
  })()
  const herramienta = medir.activo ? 'medir' : dibujar.tipo
  const medida = medir.activo ? medirEntre(serieConHoy, medir.a, medir.b) : null
  // Lo que dice un punto medido: su día, o cuántos días de mercado después de
  // hoy. En 1H/4H, su día y su hora, o cuántas velas después de la última.
  const diaDicho = (fecha, adelante) => (fecha ? `el ${fechaCorta(fecha)}` : `dentro de ${adelante} día${adelante === 1 ? '' : 's'} de mercado`)
  const cuandoDicho = (i) => {
    const adelante = i - (total - 1)
    if (!horas) return diaDicho(serieConHoy[i]?.d, i - (serieConHoy.length - 1))
    return adelante > 0 ? `dentro de ${adelante} vela${adelante === 1 ? '' : 's'}` : `el ${fechaHoraCorta(serie[i].t)}`
  }
  const textoDeMedicion = (m) => (horas ? textoMedicionPorHora(m, cadaHoras) : textoMedicion(m))
  const tenenciaEnMoneda = tenencia?.valorUsd > 0
    ? { valor: moneda === 'usd' ? tenencia.valorUsd : tenencia.valorUsd * (tenencia.tc || 0) } : null

  // «Compartir» (Nico, 29/10): la imagen de lo que se ve, con las capas
  // prendidas y tus dibujos (utils/imagenGrafico.js). No recibe tu precio,
  // tus compras ni tus avisos: la imagen no lleva nada de tu cartera.
  // «Desde que lo tenés» arranca el día de tu primera compra (y el «% en el
  // período» sería casi lo que ganaste): antes de armarla, el gráfico pasa a
  // «Todo», así lo que se manda sigue siendo lo que se ve (auditoría 29/10).
  const antesDeCompartir = rangoVisto === 'tuyo' && !ventana ? () => elegirRango('todo') : null
  // El cartel de las notas: escribiendo una nueva (con su punto ya tocado) o
  // con una nota, una versión de tu tesis o un grupo de banderitas elegido.
  const cartelDeNotas = borrarTodos ? null
    : seEscribe(dibujar.tipo) ? (dibujar.puntos.length >= toquesParaEscribir(dibujar.tipo) ? 'escribir' : null)
      : !dibujar.tipo && elegido && (CON_TEXTO.includes(queEsElegido) || esClaveDeTesis(elegido) || esClaveDeGrupo(elegido)) ? 'elegido' : null
  const lugaresMinimos = (RUEDAS_MINIMAS + margenDerecho(RUEDAS_MINIMAS)) / (semanales ? 5 : 1)
  const compartir = () => specDelGrafico({
    activo: asset, moneda, puntos: dibujo.puntos, huecos: dibujo.huecos, lo: escala.current?.min, hi: escala.current?.max,
    escalaDePrecio: escala.current?.escalaDePrecio,
    // Con «Ocultar dibujos» prendido, la imagen tampoco los lleva: lleva lo que se ve.
    ver, tipo, semanales, cada: horas ? cadaHoras : null, dibujos: ocultos ? [] : dibujosEnVista,
    fibonacci: horas ? null : actual.fibonacci, elliott: horas ? null : actual.elliott,
    eventos: losEventos, convertida: actual.convertida, escala: actual.escala, fechaDatos: actual.lectura?.fecha,
    precio: (x) => fmtPrecio(x, moneda), volAlto: VOL_ALTO, adxTope: ADX_TOPE, squeeze: SQUEEZE, ultimaFecha,
    // Los dividendos que se pisarían se esconden con la misma regla que en la pantalla, al ancho de la imagen.
    amontonados: (evs, pctX) => dividendosAmontonados(evs, pctX, ANCHO_DEL_GRAFICO, ANCHO_DEL_GRAFICO / Math.max(1, lugaresMinimos - 1)),
    colores: { ...COLOR, fibonacci: COLOR_FIB, elliott: COLOR_ELLIOTT, grilla: v('chart-grid'),
      sube: v('rendi-pos-fill'), baja: v('rendi-neg-fill'), positivo: v('rendi-pos'), negativo: v('rendi-neg') },
  })

  const botones = botonesDeLaBarra({
    actual, ver, alternar, losEventos, eventosCargando: eventos[moneda] === undefined,
    misMarcas, promedio, moneda, pnlPctUsd, lineaSinTc, medir, setMedir,
    tenes: pnlPctUsd != null, operaste: pnlPctUsd != null || lotes.length > 0 || operaciones.length > 0,
    dibujar, setDibujar, cuantosDibujos: misDibujos.length, conNotas, cuantosSon: cuantosSon(misDibujos), pedirBorrarTodos: () => { setElegido(null); setBorrarTodos(true) },
    nVista, acercar, serie, cada: horas ? cadaHoras : null,
    puntero, setPuntero, iman, setIman, seguirDibujando, setSeguirDibujando, bloqueados, setBloqueados, ocultos, setOcultos,
    verFavoritas, setVerFavoritas, favoritas, alternarFavorita, listaDeDibujos: misDibujos, elegido, setElegido,
    elegirDibujo: setElegido, borrarUnDibujo: borrarDibujo, nombreDelDibujo, dondeDelDibujo,
  })
  // Deshacer y rehacer (Nico, 29/10) van arriba, con los botones del gráfico
  // (como en TradingView), desde que la barra del costado es la del lienzo (08/12).
  const deshacerRehacer = (
    <div className="inline-flex gap-0.5 bg-bg-2 border border-line rounded-lg p-0.5" role="group" aria-label="Deshacer y rehacer">
      {[['deshacer', 'Deshacer', 'Vuelve atrás el último cambio de tus dibujos (Cmd/Ctrl+Z)', <Undo2 key="d" size={16} aria-hidden="true" />,
        historia.current.atras.length > 0, deshacer, 'Todavía no hay nada para deshacer.'],
      ['rehacer', 'Rehacer', 'Vuelve a hacer lo que deshiciste (Cmd/Ctrl+Shift+Z)', <Redo2 key="r" size={16} aria-hidden="true" />,
        historia.current.adelante.length > 0, rehacer, 'No hay nada para rehacer: primero deshacé algo.'],
      ].map(([id, nombre, ayuda, icono, puede, hacer, motivo]) => (
        <button key={id} type="button" data-capa={id} aria-disabled={puede ? undefined : true} title={puede ? `${nombre}: ${ayuda}` : `${nombre}: ${motivo}`}
          onClick={() => { if (puede) { setAviso(null); hacer() } else setAviso(`${nombre}: ${motivo}`) }}
          className={`inline-flex items-center justify-center min-h-11 min-w-11 sm:min-h-8 sm:min-w-8 rounded transition-colors ${puede ? 'text-ink-1 hover:text-ink-0 hover:bg-bg-1' : 'text-ink-3 opacity-50 cursor-not-allowed'}`}>
          {icono}<span className="sr-only">{nombre}</span>
        </button>
      ))}
    </div>
  )
  // Al lado de cada indicador de la lista, lo que marca hoy: las palabras de las
  // tarjetas (`lista`), no otra cuenta. Con velas de horas elegidas, nada (la
  // lectura es del cierre diario). Y lo que se dibuja: lo elegido más la vista previa.
  const lecturas = lecturasDeLaLista({ lista, lectura: actual.lectura, puntos: actual.puntos, cada: cadaHoras })
  const verVista = verConPrevia(ver, previa)
  // De dónde sale el precio si no es el que cotiza en esta moneda (el MEP; en
  // pesos, un CEDEAR estimado): la MISMA frase que la imagen de «Compartir». La
  // del estimado va pegada al gráfico, que es donde está el precio que explica:
  // al final de la sección quedaba después de todas las tarjetas (auditoría 06/11, H11).
  const notaMoneda = notaDeLaMoneda(actual.convertida, moneda, actual.escala)
  const notaEstimado = moneda === 'ars' && actual.escala ? notaMoneda : ''

  return marco(
    <>
      {actual.vieja && ultimaFecha && (
        <div className="rounded-lg border border-rendi-warn/40 bg-rendi-warn/10 px-3.5 py-2.5 mb-3 text-[13px] text-ink-1">
          <b className="text-rendi-warn font-semibold">Los precios son del {fechaCorta(ultimaFecha)}.</b> No se pudieron actualizar desde ese día.
        </div>
      )}
      {moneda === 'ars' && distintas && (
        <div className="rounded-lg border border-rendi-warn/40 bg-rendi-warn/10 px-3.5 py-3 mb-3">
          <div className="text-sm font-semibold text-rendi-warn">En pesos, la tendencia es distinta que en dólares.</div>
          <p className="text-[13px] text-ink-1 leading-relaxed mt-1">
            Parte de lo que se mueve en pesos es el dólar, no la empresa. Por eso Rendi mira la tendencia en dólares.
          </p>
        </div>
      )}

      {/* La barra de herramientas parada al costado; en el celular, escondida
          detrás del lápiz y flotando sobre el gráfico (BarraGrafico): ahí la
          columna no ocupa lugar, y tampoco el hueco entre ella y el gráfico. */}
      <div className="flex sm:gap-3">
        <BarraGrafico onAviso={setAviso} grupos={botones.barra} abierta={conHerramientas} />
        <div className="min-w-0 flex-1">
          {aviso && (
            <div role="status" className="mb-2 flex items-start justify-between gap-2 rounded-lg border border-line-2 bg-bg-2/60 px-3 py-2 text-[12.5px] text-ink-1 leading-relaxed">
              <span>{aviso}</span>
              <button type="button" onClick={() => setAviso(null)} aria-label="Cerrar aviso"
                className="shrink-0 -my-1 -mr-1 min-h-8 px-2 rounded text-ink-2 hover:text-ink-0">✕</button>
            </div>
          )}
          {/* Lo que dicen las herramientas de dibujo y la de medir (qué tocar,
              borrar la línea elegida, cuánto dio): arriba del gráfico. Abajo
              quedaba debajo de todos los paneles (en el celular, fuera de la
              pantalla) y encima del gráfico tapaba justo donde se quiere tocar. */}
          {medir.activo && (
            <div role="status" aria-live="polite"
              className="mb-2 rounded-lg border border-rendi-accent/30 bg-rendi-accent/10 px-3 py-2 text-[12.5px] text-ink-1 leading-relaxed">
              {!medir.a && 'Tocá cualquier punto del gráfico para empezar a medir: el precio y el día donde tocás. También podés tocar el espacio vacío de la derecha, para medir hacia adelante.'}
              {medir.a && !medir.b && (
                <span className="tabular">{`Desde ${fmtPrecio(medir.a.precio, moneda)}, ${cuandoDicho(medir.a.i)}. Ahora tocá el otro punto.`}</span>
              )}
              {medida && (
                <>
                  <b className={`font-semibold tabular ${medida.diferencia === 0 ? 'text-ink-0' : medida.pct >= 0 ? 'text-rendi-pos' : 'text-rendi-neg'}`}>{textoDeMedicion(medida)}</b>
                  {medida.diferencia !== 0 && (
                    <span className="tabular">{`: de ${fmtPrecio(medida.precioDesde, moneda)} (${cuandoDicho(Math.min(medir.a.i, medir.b.i))}) a ${fmtPrecio(medida.precioHasta, moneda)} (${cuandoDicho(Math.max(medir.a.i, medir.b.i))}), ${medida.diferencia > 0 ? '+' : '−'}${fmtPrecio(Math.abs(medida.diferencia), moneda)}. `}</span>
                  )}
                  {medida.adelanteHasta > 0 && 'La parte a la derecha de hoy es una proyección: todavía no hay precios ahí. '}
                  Tocá otro punto para medir de nuevo.
                </>
              )}
            </div>
          )}
          <span ref={anclaLinea} aria-hidden="true" />
          {notaAviso && (
            <div role="status" aria-live="polite"
              className={`mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border px-3 py-2 text-[12.5px] text-ink-1 leading-relaxed ${notaAviso.tono === 'borrado' ? 'border-rendi-warn/45 bg-rendi-warn/10' : 'border-data-cyan/40 bg-data-cyan/10'}`}>
              <Bell size={14} aria-hidden="true" className={`flex-shrink-0 ${notaAviso.tono === 'borrado' ? 'text-rendi-warn' : 'text-data-cyan'}`} />
              <span className="flex-1 min-w-[12rem]">{notaAviso.texto}</span>
              {notaAviso.deshacer && (
                <button type="button" onClick={deshacer}
                  className="min-h-10 sm:min-h-8 px-3 rounded-lg border border-data-violet/50 bg-data-violet/10 text-ink-0 font-medium">Deshacer</button>
              )}
              <button type="button" onClick={() => setNotaAviso(null)}
                className="min-h-10 sm:min-h-8 px-3 rounded-lg border border-line-2 text-ink-1 hover:text-ink-0">Listo</button>
            </div>
          )}
          {cartelDeNotas ? (
            // Tus notas y tu tesis (NotasGrafico.jsx): escribir la nueva, o
            // leer, corregir, colorear o borrar la elegida. Arriba del
            // gráfico y a todo el ancho: en el celular, se lee entera.
            <div role="group" aria-label={cartelDeNotas === 'escribir' ? (NUEVO_ESCRITO[dibujar.tipo] || 'Tu nota nueva') : (ESCRITO_ELEGIDO[queEsElegido] || 'Tu nota')}
              className="mb-2 rounded-lg border border-data-cyan/40 bg-data-cyan/10 px-3 py-2 text-[12.5px] text-ink-1 leading-relaxed">
              <CartelDeNotas modo={cartelDeNotas} tipo={dibujar.tipo || 'nota'} elegido={elegido} notas={misDibujos.filter(d => CON_TEXTO.includes(d.tipo))} tesis={tesis}
                texto={textoNota} setTexto={setTextoNota} onGuardar={guardarNota}
                onCancelar={() => { setDibujarEstado({ tipo: null, puntos: [] }); setTextoNota('') }}
                editando={editandoNota} setEditando={setEditandoNota} onCorregir={corregirNota}
                onBorrar={borrarDibujo} onElegir={setElegido} onListo={() => setElegido(null)} onVerTesis={verTesis}
                precio={(x) => fmtPrecio(x, moneda)} fecha={fechaCorta}
                colores={(n) => (
                  <ColoresDelDibujo actual={n.color || 'cian'} onElegir={(c) => {
                    cambiarDibujos(misDibujos.map(d => (d.id === n.id ? { ...d, color: c } : d)))
                    setColorNuevo(c); recordarColor(c)
                  }} />
                )} />
            </div>
          ) : (dibujar.tipo || elegido || borrarTodos) && (
            <div role="status" aria-live="polite"
              className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-data-cyan/40 bg-data-cyan/10 px-3 py-2 text-[12.5px] text-ink-1 leading-relaxed">
              <span className="flex-1 min-w-[12rem]">
                {borrarTodos ? `¿Borrar ${cuantosSon(misDibujos)} de este activo en ${moneda === 'usd' ? 'dólares' : 'pesos'}? No se puede deshacer.`
                  : dibujar.tipo ? textoDibujando(dibujar)
                    : elegidoDe(queEsElegido)?.[0]}
              </span>
              {borrarTodos ? (
                <>
                  <button type="button" onClick={() => {
                    const off = apagarAvisosDe(misDibujos.map(d => d.id)); cambiarDibujos([]); anotarAvisos(off); setBorrarTodos(false); setElegido(null)
                    if (off.length) setNotaAviso({ texto: off.length === 1 ? 'Se apagó el aviso de una de tus líneas. Queda en Mis alertas, apagado.' : `Se apagaron los avisos de ${off.length} de tus líneas. Quedan en Mis alertas, apagados.`, deshacer: true, tono: 'borrado' })
                  }}
                    className="min-h-10 sm:min-h-8 px-3 rounded-lg border border-rendi-neg/50 bg-rendi-neg/10 text-ink-0 font-medium">Sí, borrar</button>
                  <button type="button" onClick={() => setBorrarTodos(false)}
                    className="min-h-10 sm:min-h-8 px-3 rounded-lg border border-line-2 text-ink-1 hover:text-ink-0">No</button>
                </>
              ) : elegido && !dibujar.tipo ? (
                <>
                  <button type="button" onClick={() => borrarDibujo(elegido)}
                    className="inline-flex items-center gap-1.5 min-h-10 sm:min-h-8 px-3 rounded-lg border border-rendi-neg/50 bg-rendi-neg/10 text-ink-0 font-medium">
                    <Trash2 size={14} aria-hidden="true" />{elegidoDe(queEsElegido)?.[1] || 'Borrar esta línea'}
                  </button>
                  {elegido !== ID_FIB_AUTO && elegido !== ID_ELL_AUTO && queEsElegido !== 'posicion' && misDibujos.some(d => d.id === elegido) && (
                    <ColoresDelDibujo actual={misDibujos.find(d => d.id === elegido)?.color || 'cian'} onElegir={(c) => {
                      cambiarDibujos(misDibujos.map(d => (d.id === elegido ? { ...d, color: c } : d)))
                      setColorNuevo(c); recordarColor(c)
                    }} />
                  )}
                  {(queEsElegido === 'horizontal' || queEsElegido === 'tendencia' || queEsElegido === 'canal') && (
                    sinAvisoDeLinea
                      ? <span data-sin-aviso="" className="text-[12px] text-ink-2 leading-snug">{sinAvisoDeLinea}</span>
                      : <BotonAvisameLinea avisos={avisos} asset={asset} accionLocal={accionLocal} moneda={moneda}
                          dibujo={elegido} tipoLinea={queEsElegido} />
                  )}
                  <button type="button" onClick={() => setElegido(null)}
                    className="min-h-10 sm:min-h-8 px-3 rounded-lg border border-line-2 text-ink-1 hover:text-ink-0">Listo</button>
                </>
              ) : (
                <>
                  {FORMA_ELLIOTT[dibujar.tipo] && dibujar.puntos.length >= 2 && (
                    <button type="button" onClick={() => terminarElliott()}
                      className="min-h-10 sm:min-h-8 px-3 rounded-lg border border-data-cyan/60 bg-data-cyan/15 text-ink-0 font-medium">Terminar acá</button>
                  )}
                  <button type="button" onClick={() => setDibujarEstado({ tipo: null, puntos: [] })}
                    className="min-h-10 sm:min-h-8 px-3 rounded-lg border border-line-2 text-ink-1 hover:text-ink-0">
                    {/* Con el pincel lo dibujado ya quedó guardado: no se cancela nada, se termina. */}
                    {dibujar.tipo === 'pincel' || dibujar.tipo === 'resaltador' ? 'Listo' : 'Cancelar'}
                  </button>
                </>
              )}
            </div>
          )}
          {cadaHoras && !horas ? (
            // 1H o 4H todavía sin sus velas: cargando, o lo que pasó (la
            // lectura y las tarjetas de abajo siguen siendo las diarias).
            porHoras.datos === undefined ? cargando : (
              <div role="status" data-area-grafico="sin-velas" style={altoDelArea(grande, ajustado ? altoGrande : null).style} className={`${altoDelArea(grande, ajustado ? altoGrande : null).className} flex flex-col items-center justify-center gap-3 text-center text-sm text-ink-1 px-4`}>
                {porHoras.datos?.error
                  ? `No se pudieron traer las velas de ${INTERVALOS_POR_HORA[cadaHoras].nombre}.`
                  : porHoras.datos?.motivo === 'tope'
                    // El servidor llegó a su cupo de primeras descargas de la hora
                    // (velas_horarias.NUEVOS_*): no es que no existan.
                    ? `Ahora no pudimos traer las velas de ${INTERVALOS_POR_HORA[cadaHoras].nombre} de este activo. Probá de nuevo en un rato.`
                    : `No encontramos velas de ${INTERVALOS_POR_HORA[cadaHoras].nombre} de este activo.`}
                <span className="flex flex-wrap justify-center gap-2">
                  {(porHoras.datos?.error || porHoras.datos?.motivo === 'tope') && (
                    <button type="button" onClick={porHoras.reintentar}
                      className="min-h-10 px-3 rounded-lg border border-line-2 text-ink-0 hover:bg-bg-2">Reintentar</button>
                  )}
                  <button type="button" onClick={() => setIntervalo('dia')}
                    className="min-h-10 px-3 rounded-lg border border-line-2 text-ink-0 hover:bg-bg-2">Ver velas diarias</button>
                </span>
              </div>
            )
          ) : (
          <Grafico leyenda={
            <LeyendaIndicadores items={botones.indicadores} onAviso={setAviso} deFabrica={deFabrica} onFabrica={volverDeFabrica}
              fondo={fondo} onFondo={elegirFondo}
              antes={<BotonLapiz abierta={conHerramientas} onClick={() => setConHerramientas(a => !a)}
                prendida={botones.barra.some(g => g.some(b => b.herramienta && b.activo))} />}
              lecturas={lecturas} dia={diaDeLaLectura(actual.lectura)} previa={previa} onPrevia={setPrevia}
              mini={(i) => <MiniIndicador id={i.id} puntos={serie} promedio={promedio} colores={COLORES_MINI} icono={i.icono} />} />
          } flotante={verFavoritas && botones.favoritas.length ? <BarraFavoritas items={botones.favoritas} onAviso={setAviso} /> : null}
            grande={grande} sinPagina={pantallaEntera} altoFijo={ajustado ? altoGrande : null} puntos={dibujo.puntos} huecos={dibujo.huecos} moneda={moneda} promedio={verVista.prom ? promedio : null}
            marcas={verVista.marcas ? misMarcas : []} ver={verVista} tipo={tipo} cada={horas ? cadaHoras : null} cuenta={cuenta}
            escalaDePrecio={escalaDePrecio} onEscala={setEscalaDePrecio}
            altosPaneles={altosPaneles} onAltoPanel={setAltoPanel}
            fibonacci={ver.fib && !horas ? actual.fibonacci : null} elliott={ver.ell && !horas ? actual.elliott : null} onZoom={zoom} onMover={mover}
            pie={
              // Cómo se usa, corto (Nico, 29/10): en el celular, para el dedo
              // (antes hablaba de «la ruedita»). Va pegado a las fechas, antes
              // del RSI y la fuerza: abajo de todo, con esos paneles prendidos,
              // caía donde flotan WhatsApp y Mervall-E y quedaba tapado.
              <div className="flex items-start gap-2">
                <p data-ayuda="" className="flex-1 min-w-0 text-[11.5px] text-ink-2 mt-0.5 leading-snug">
                  {notaEstimado && <span data-estimado="" className="text-ink-1">{notaEstimado} </span>}
                  {esLog(escalaDePrecio) && <span data-escala-log="">Escala logarítmica: una suba del mismo porcentaje mide lo mismo en todo el gráfico. </span>}
                  {/* Una línea o un canal de la otra escala se ve curvo: que nadie crea que se rompió. */}
                  {misDibujos.some(d => (d.tipo === 'tendencia' || d.tipo === 'canal') && escalaDe(d.escala) !== escalaDe(escalaDePrecio)) && (
                    <span data-curvas="">{`Las líneas que dibujaste en la escala ${esLog(escalaDePrecio) ? 'de siempre' : 'logarítmica'} se ven curvas acá: son las mismas, y si tienen aviso, sigue mirando ese mismo precio. `}</span>
                  )}
                  {semanales && 'Cada vela es una semana. '}
                  {horas && (
                    <>
                      {`Cada vela es ${cadaHoras === '4h' ? 'un bloque de 4 horas' : 'una hora'}, en hora de Argentina. `}
                      <EnCurso puntos={serie} actualizada={horas.actualizada} demora={horas.demora_min} />
                      {sinLugarEnHoras > 0 && `${sinLugarEnHoras === 1 ? 'Uno de tus dibujos arranca' : `${sinLugarEnHoras} de tus dibujos arrancan`} antes de las velas de ${INTERVALOS_POR_HORA[cadaHoras].nombre} que hay: ${sinLugarEnHoras === 1 ? 'se ve' : 'se ven'} en diarias. `}
                    </>
                  )}
                  {/* Ayuda de uso: sólo en las primeras visitas, como «Pellizcá…»
                      (TradingView no tiene renglón de ayuda; Nico, 10/12/2026,
                      «armá lo de TV»). Lo que es dato —de qué es cada vela en
                      horas o semanas, la vela de hoy— sigue siempre. */}
                  {conAyuda && tipo === 'velas' && !semanales && !horas && diarios.length > 300 && 'Cada vela es un día: acercá o pasá a velas semanales. '}
                  {conHoy && <span data-hoy="">{textoVelaDeHoy(conHoy, semanales)} </span>}
                  {conAyuda && <span className="sm:hidden">{`Pellizcá para acercar o alejar, deslizá para moverte, mantené apretado para ver cada ${horas ? 'vela' : 'día'} y tocá un dibujo para elegirlo.`}</span>}
                  {conAyuda && <span className="hidden sm:inline">Ruedita: acercar o alejar. Arrastrar: moverte. Doble click en los precios o las fechas: vuelve a automático.</span>}
                </p>
                {/* «Compartir» en el celular: en la ficha no entra en el renglón de
                    los controles. En el Gráfico (`botonesEn`) va arriba, en la fila
                    que se desliza. */}
                {(!botonesEn || grande) && <CompartirGrafico armar={compartir} antes={antesDeCompartir} archivo={archivoDelGrafico(asset)} className="sm:hidden shrink-0" />}
              </div>
            }
            lugaresMinimos={lugaresMinimos}
            onAncho={setAnchoGrafico} onFechasAuto={() => setVentana(null)} fechasAMano={ventana != null} reinicioPrecio={`${moneda}|${rangoVisto}|${tipo}|${intervalo}|${escalaDePrecio}`}
            eventos={verVista.eventos ? losEventos : []}
            medicion={medir.activo ? {
              a: medir.a && { k: lugarDelDia(medir.a.i), precio: medir.a.precio },
              b: medir.b && { k: lugarDelDia(medir.b.i), precio: medir.b.precio }, m: medida,
              // Con el primer punto puesto, lo que daría la medición hasta el mouse.
              hasta: medir.a && !medir.b ? (k, precio) => medirEntre(serieConHoy, medir.a, { i: diaDelLugar(k), precio }) : null,
            } : null}
            onToque={herramienta && !esTrazo(herramienta) ? tocar : null} onTerminar={terminarDesdeElGrafico}
            onPincel={esTrazo(herramienta) ? trazarPincel : null} tipoDeTrazo={herramienta}
            colorNuevo={colorNuevo === 'cian' ? null : colorNuevo}
            // «Ocultar dibujos» no los borra: no se ven ni se tocan. «Bloquear», no se arrastran.
            dibujos={ocultos ? [] : dibujosEnVista} resultados={resultados} elegido={elegido} onElegir={setElegido} onMoverDibujo={bloqueados ? null : moverDibujo} escala={escala} tesis={tesisEnVista}
            puntero={puntero} imantar={iman ? imantar : null} completar={completarConVelas}
            onBorrarDibujo={puntero === 'goma' && !herramienta ? borrarConGoma : null}
            conAviso={misDibujos.filter(d => alertaDeLinea(avisos.items, { asset, moneda, dibujo: d.id })).map(d => d.id)}
            trazo={dibujar.puntos.length || (dibujar.tipo && toquesDe(dibujar.tipo) === 1)
              ? { tipo: dibujar.tipo, puntos: dibujar.puntos.map(q => ({ k: lugarDelDia(q.i), precio: q.precio })), texto: textoNota, simbolo: dibujar.simbolo } : null} />
          )}
          {rangoVisto === 'tuyo' && !ventana && primera && primera < serie[0].d && (
            <p className="text-[11.5px] text-ink-2 mt-1">Lo tenés desde el {fechaCorta(primera)}; el gráfico empieza el {fechaCorta(serie[0].d)}, porque desde ahí hay historia de precios guardada.</p>
          )}
        </div>
      </div>

    </>,
    // «Lo reciente» en palabras, por las fechas que abarca (en 1H/4H no son días de mercado).
    { visto: ventana ? null : rangoVisto, recientes, textoReciente: recientes ? cuantoEsReciente(serie[total - recientes].d, serie[total - 1].d) : null, compartir, antesDeCompartir,
      deshacer: deshacerRehacer,
      // Lo que detecta Rendi, abajo del gráfico. En pantalla completa se ve
      // sólo con «Ver análisis» (Marco).
      analisis: <>
      {/* En la pestaña «Gráfico» no hay «La lectura de hoy»: Mervall-E va acá. */}
      {soloGrafico && mervalle.ofrecido && (
        <div className="mt-3 overflow-hidden rounded-xl border border-line/60">
          <div className="px-4 py-3"><BotonMervalle r={mervalle} /></div>
          <PanelMervalle r={mervalle} direccion={actual.fibonacci?.en_curso?.dir} />
        </div>
      )}

      <TarjetasPorTema enPestanas={!soloGrafico} Tarjeta={Tarjeta} lista={lista} lectura={actual.lectura} puntos={actual.puntos}
        ver={ver} fibonacci={actual.fibonacci} elliott={actual.elliott} moneda={moneda}
        precio={(x) => fmtPrecio(x, moneda)} fecha={fechaCorta} avisos={avisos} asset={asset} accionLocal={accionLocal}
        // En dólares, el MISMO resultado de arriba de la ficha; en pesos, el de lo que pagaste en pesos.
        resultado={moneda === 'usd' ? pnlPctUsd : pnlPct} lineaSinTc={lineaSinTc}
        movimiento={actual.movimiento} tenencia={tenenciaEnMoneda} peso={tenencia?.valorUsd > 0 ? pesoEnCartera : null}
        periodo={periodoDeMovimiento(actual.movimiento)} colores={{ media200: COLOR.media200, media50: COLOR.media50 }} />

      <p className="text-[12px] text-ink-2 mt-3 leading-relaxed">
        {moneda === 'usd' && 'Se mira en dólares aunque uses la app en pesos, porque en pesos el precio también sube con el dólar. Para verlo en pesos, tocá «US$» arriba del gráfico y elegí «Pesos». '}
        {notaMoneda && !notaEstimado && `${notaMoneda} `}
        Datos al cierre del {fechaCorta(actual.lectura?.fecha)}. Muestra cómo se movió el precio: no es una recomendación para comprar ni vender.
      </p>
      </>,
      arriba: soloGrafico ? null : <LecturaDeHoy lectura={actual.lectura} lista={lista} puntos={actual.puntos} adxTope={ADX_TOPE}
        boton={<BotonMervalle r={mervalle} ancho />}
        panel={<PanelMervalle r={mervalle} direccion={actual.fibonacci?.en_curso?.dir} />} /> },
  )
}

// La vela que todavía se mueve, en 1H/4H: «La última vela está en curso ·
// hace 20 s.» (en BYMA, con la demora de sus precios). Se reescribe sola
// (cada segundo; cada 15 s cuando ya dice minutos), sin redibujar el gráfico entero.
function EnCurso({ puntos, actualizada, demora = 0 }) {
  const [ahora, setAhora] = useState(Date.now)
  const ultima = puntos[puntos.length - 1]
  const enCurso = !!ultima?.enCurso
  useEffect(() => {
    if (!enCurso) return
    const t = setTimeout(() => setAhora(Date.now()), proximoTic(actualizada, ahora))
    return () => clearTimeout(t)
  }, [ahora, actualizada, enCurso])
  if (!ultima) return null
  if (!enCurso) return `La última vela es la del ${fechaHoraCorta(ultima.t)}. `
  // BYMA llega con demora (velas_diarias.DEMORA_MIN, la única): se dice, así el «hace
  // 20 s» no parece el precio de hace 20 s.
  return <span data-en-curso="">{`La última vela está ${textoEnCurso(actualizada, ahora)}${demora > 0 ? ` (los precios de esta bolsa llegan con unos ${demora} minutos de demora)` : ''}. `}</span>
}

// Las herramientas de Elliott a mano y la forma de conteo que dibujan.
const FORMA_ELLIOTT = { impulso: 'impulso', correccion: 'correccion' }
// Lo que se escribe después de sus toques (Nico, 30/10 y 08/12): la nota (un
// toque), el texto (uno) y el globo de texto (dos: a qué apunta y dónde va).
const seEscribe = (tipo) => tipo === 'nota' || !!FIGURAS[tipo]?.escribe
// El nombre del cartel de lo que se escribe (para el lector de pantalla).
const NUEVO_ESCRITO = { nota: 'Tu nota nueva', texto: 'Tu texto nuevo', globo: 'Tu globo de texto nuevo' }
const ESCRITO_ELEGIDO = { texto: 'Tu texto', globo: 'Tu globo de texto' }
// Las que se dibujan arrastrando (un trazo), no con toques: el pincel y el resaltador.
const esTrazo = (tipo) => tipo === 'pincel' || tipo === 'resaltador'
const toquesParaEscribir = (tipo) => (tipo === 'nota' ? 1 : toquesDe(tipo))
// Las de la posición y su lado; cuántas velas mide al crearla.
const LADO_POSICION = { 'posicion-compra': 'compra', 'posicion-venta': 'venta' }
const VELAS_DE_LA_POSICION = 20

// Lo que dice el cartel mientras se dibuja. «Esc cancela», como TradingView.
function textoDibujando({ tipo, puntos }) {
  const esc = ' (Esc cancela.)'
  // Las de la barra del 08/12: lo que dice cada toque está en utils/figuras.
  if (FIGURAS[tipo]) return pasoDe(tipo, puntos.length) + (FIGURAS[tipo].trazo ? '' : esc)
  if (tipo === 'zona') {
    return (puntos.length ? 'Ahora tocá dónde termina la zona: el gráfico muestra lo que queda entre los dos días.'
      : 'Acercar una zona: tocá dónde empieza lo que querés ver de cerca.') + esc
  }
  if (tipo === 'horizontal') return 'Tocá la altura del gráfico (el precio) donde va la línea horizontal.' + esc
  if (tipo === 'nota') return 'Tocá el punto del gráfico donde va tu nota: el día y el precio. Después la escribís.' + esc
  if (LADO_POSICION[tipo]) {
    return `Tocá dónde entraste (o entrarías): el día y el precio de tu ${tipo === 'posicion-venta' ? 'venta' : 'compra'}. Después arrastrás el objetivo y el stop a donde quieras.` + esc
  }
  if (tipo === 'tendencia') {
    return (puntos.length ? 'Ahora tocá donde termina la línea (también podés tocar el espacio vacío de la derecha).'
      : 'Tocá donde empieza la línea de tendencia.') + esc
  }
  if (tipo === 'fibonacci') {
    return (puntos.length ? 'Ahora tocá donde termina el tramo (el máximo de la suba o el mínimo de la bajada).'
      : 'Retroceso: tocá donde empieza el tramo que querés medir (el mínimo donde arrancó una suba o el máximo donde arrancó una bajada). Al terminar se desactiva el Fibonacci automático, para que no se superpongan.') + esc
  }
  if (tipo === 'canal') {
    return ['Canal: tocá donde empieza la línea de abajo (o la de arriba).', 'Ahora tocá donde termina esa línea.',
      'Ahora tocá a qué altura va la paralela: el ancho del canal.'][puntos.length] + esc
  }
  if (tipo === 'pincel') return 'Dibujá con el mouse apretado (en el celular, con el dedo). Podés hacer varios trazos; Esc o «Listo» para terminar.'
  if (tipo === 'extension') {
    return ['Extensión: tocá donde empieza el movimiento (por ejemplo, el mínimo donde arrancó la suba).',
      'Ahora tocá donde termina el movimiento (por ejemplo, el máximo de la suba).',
      'Ahora tocá donde terminó el retroceso: desde ese punto se proyectan los niveles hacia adelante.'][puntos.length] + esc
  }
  if (FORMA_ELLIOTT[tipo]) {
    const etiquetas = etiquetasDe(FORMA_ELLIOTT[tipo])
    if (!puntos.length) {
      return (tipo === 'impulso'
        ? 'Impulso: tocá el arranque (el 0) y después, una por una, las ondas 1 a 5.'
        : 'Corrección: tocá dónde arranca y después las ondas A, B y C.') + ' Al terminar se desactiva el conteo automático.' + esc
    }
    return `Ahora tocá la onda ${etiquetas[puntos.length]}${puntos.length >= 2 ? '. Para terminar acá: doble click, click derecho o «Terminar acá»' : ''}.${esc}`
  }
  return ''
}

// «tu dibujo», «tus 3 dibujos», «tus 2 dibujos y tu nota»: las notas, aparte.
function cuantosSon(lista) {
  const n = lista.filter(d => d.tipo === 'nota').length, d = lista.length - n
  const dib = d === 1 ? 'dibujo' : `${d} dibujos`, not = n === 1 ? 'nota' : `${n} notas`
  return d && n ? `tus ${dib} y ${n === 1 ? 'tu' : 'tus'} ${not}` : n ? (n === 1 ? 'tu nota' : `tus ${not}`) : (d === 1 ? 'tu dibujo' : `tus ${dib}`)
}

// El cartel de un dibujo elegido: [qué es, el botón de borrar]. Los de la
// barra del 08/12, desde utils/figuras.
const elegidoDe = (tipo) => ELEGIDO[tipo] || FIGURAS[tipo]?.elegido
const ELEGIDO = {
  horizontal: ['Línea horizontal seleccionada. Arrastrala para cambiarle el precio.', 'Borrar esta línea'],
  tendencia: ['Línea de tendencia seleccionada. Arrastrala para moverla, o arrastrá una punta para corregirla.', 'Borrar esta línea'],
  fibonacci: ['Fibonacci seleccionado. Arrastralo para moverlo, o arrastrá una punta para corregir el tramo.', 'Borrar este Fibonacci'],
  extension: ['Extensión de Fibonacci seleccionada. Arrastrala para moverla, o arrastrá uno de sus puntos para corregirla.', 'Borrar esta extensión'],
  fibAuto: ['Fibonacci automático seleccionado. Si lo borrás, se desactiva; podés volver a activarlo desde el botón Fibonacci de la barra.', 'Borrar el Fibonacci automático'],
  ellAuto: ['Conteo automático de Elliott seleccionado. Si lo borrás, se desactiva; podés volver a activarlo desde el botón Patrones de la barra.', 'Borrar el conteo automático'],
  elliott: ['Conteo de Elliott seleccionado. Arrastralo para moverlo, o arrastrá una onda para corregirla.', 'Borrar este conteo'],
  canal: ['Canal seleccionado. Arrastralo para moverlo, arrastrá una punta para corregir la línea, o la paralela para ensancharlo.', 'Borrar este canal'],
  pincel: ['Trazo seleccionado. Arrastralo para moverlo.', 'Borrar este trazo'],
  posicion: ['Posición seleccionada. Arrastrá el objetivo (arriba o abajo) o el stop para cambiarlos, el borde derecho para alargarla, o la entrada para correrla.', 'Borrar esta posición'],
}

// «Últimos 2 años» o, si hay menos guardado, desde cuándo.
function periodoDeMovimiento(m) {
  if (!m?.desde || !m?.hasta) return ''
  const dias = (Date.parse(m.hasta) - Date.parse(m.desde)) / 86400000
  return dias >= 700 ? 'Últimos 2 años' : `Desde el ${fechaCorta(m.desde)}`
}

function Marco({ moneda, setMoneda, rango, setRango, recientes = null, textoReciente = null, conPesos = true, conTuyo = false, tipo, setTipo, intervalo, setIntervalo, grande = false, setGrande, titulo, compartir = null, antesDeCompartir = null, archivo, analisis = null, onAlto = null, hastaAbajo = false, botonesEn = null, deshacer = null, entera = false, children }) {
  // El color de fondo de la caja y de la pantalla completa: el elegido en
  // «Indicadores» → «Fondo» (utils/fondoDelGrafico.js; lo lee cada uno, y
  // cambian juntos al elegir otro).
  const fondo = useFondoDelGrafico()
  // En la ficha, ya ampliado (Nico, 24/10: «que sea automáticamente ampliado»).
  // Con «Pantalla completa», la MISMA sección fija sobre toda la página (no es
  // otra vista: mismos datos, mismos botones; R6). Arriba a la derecha, en UN
  // renglón (Nico, 29/10: en el celular eran dos antes del gráfico): pantalla
  // completa, línea o velas, cada cuánto es una vela y un menú con la moneda y
  // el período. En el celular, «Pantalla completa» es sólo el ícono y cada
  // botón mide 44 px de alto (lo que pide un dedo).
  //
  // Pantalla completa = SÓLO el gráfico (Nico, 08/12: «que la pantalla completa
  // muestre únicamente el gráfico, y un botón abajo del todo que diga ver
  // análisis… en TradingView se ve mucho más amplio»): menos margen, el gráfico
  // estirado hasta que «Ver análisis» quede justo en el borde de abajo, y lo que
  // detecta Rendi (`analisis`) recién al tocarlo. Fuera de pantalla completa,
  // todo como siempre: el análisis abajo del gráfico, sin botón.
  const [verAnalisis, setVerAnalisis] = useState(false)
  useEffect(() => { if (!grande) setVerAnalisis(false) }, [grande])
  const seccion = useRef(null)
  const caja = useRef(null)
  const elGrafico = useRef(null)
  const elAnalisis = useRef(null)
  // Fuera de pantalla completa, en la pestaña «Gráfico» de la compu
  // (`hastaAbajo`; Nico, 08/12: «que el gráfico ocupe la pantalla», mejora 2
  // del lienzo): el gráfico, con el RSI y lo que haya prendido abajo, termina
  // en el borde de abajo de la ventana, como la lista del costado
  // (ListaDelGrafico.jsx, que deja el mismo margen). El análisis sigue debajo,
  // bajando la página, como siempre.
  const ajustaAbajo = !grande && hastaAbajo
  // El alto que entra: lo que sobra (o falta) abajo, sumado al alto de hoy del
  // gráfico. En pantalla completa, abajo de la caja (con «Ver análisis»); con el
  // análisis abierto no se mide: el botón ya no va contra el borde. Con
  // `hastaAbajo`, abajo del gráfico y sus paneles, medido en la PÁGINA (no en
  // la pantalla): con la página bajada, el alto no cambia.
  const ajustar = useRef(null)
  ajustar.current = () => {
    if (!onAlto || !(grande ? !verAnalisis : ajustaAbajo)) return
    const area = areaDelGrafico(caja.current)
    if (!area) return
    let sobra
    if (grande) {
      const sec = seccion.current
      if (!sec || !(sec.clientHeight > 0)) return
      const arriba = sec.getBoundingClientRect().top
      const abajoDeLaCaja = caja.current.getBoundingClientRect().bottom - arriba + (sec.scrollTop || 0)
      const margen = parseFloat(getComputedStyle(sec).paddingBottom) || 0
      sobra = sec.clientHeight - margen - abajoDeLaCaja
    } else {
      // En la sección «Gráfico» (`entera`) no hay nada abajo: termina en el
      // borde la CAJA entera, no sólo el gráfico (si no, su margen de abajo y el
      // de la sección quedaban afuera y la pantalla se podía correr 30 px).
      const fin = entera ? caja.current : elGrafico.current
      if (!fin || !(window.innerHeight > 0)) return
      // En la sección «Gráfico» la caja va en una capa fija sobre la página:
      // lo que la página de atrás esté bajada no la mueve y no se suma.
      const abajoEnLaPagina = fin.getBoundingClientRect().bottom + (entera ? 0 : (window.scrollY || 0))
      // En la sección «Gráfico» del celular, abajo flota la barra con los
      // botones del gráfico (pages/GraficoTecnico.jsx, BARRA_DE_ABAJO): su
      // lugar lo dice la sección en `--abajo-del-grafico` (0 en la compu).
      const barra = entera ? (parseFloat(getComputedStyle(fin)?.getPropertyValue?.('--abajo-del-grafico')) || 0) : 0
      sobra = window.innerHeight - MARGEN_ABAJO_PX - barra - abajoEnLaPagina
    }
    const nuevo = altoQueEntra(area.getBoundingClientRect().height, sobra)
    if (nuevo != null) onAlto(nuevo)
  }
  // Se vuelve a medir en DOS momentos:
  //   · después de cada dibujo, antes de que se vea: prender el RSI o agrandar
  //     un panel con su rayita (ManijaDeAlto.jsx) pasa por acá, y el gráfico se
  //     achica o se agranda para que todo siga entrando.
  //   · cuando el vigilante de tamaños (ResizeObserver) avisa que cambió la
  //     pantalla o la caja.
  // El vigilante solo NO alcanzaba (medido 08/12 arrastrando la rayita del RSI):
  // avisa cuando la caja cambia de tamaño, y si en el mismo instante un panel
  // se achica 40 px y el gráfico crece 40 por el ajuste anterior, la caja queda
  // igual, no avisa, y esos 40 quedaban de hueco abajo de «Ver análisis».
  //   · fuera de pantalla completa, también cuando cambia el alto de la
  //     ventana (la sección no cambia de tamaño y el vigilante no avisa).
  useLayoutEffect(() => { ajustar.current() })
  const seAjusta = grande ? !verAnalisis : ajustaAbajo
  useLayoutEffect(() => {
    if (!seAjusta || !onAlto) return undefined
    const medir = () => ajustar.current()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(medir)
    if (ro && seccion.current) ro.observe(seccion.current)
    if (ro && caja.current) ro.observe(caja.current)
    if (!grande) window.addEventListener('resize', medir)
    return () => { ro?.disconnect(); window.removeEventListener('resize', medir) }
  }, [seAjusta, grande, onAlto])
  // Al abrirlo, se va hasta el análisis (abajo del gráfico).
  useEffect(() => {
    if (verAnalisis) elAnalisis.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }, [verAnalisis])
  // Los botones de arriba a la derecha (deshacer y rehacer, pantalla completa,
  // línea o velas, cada cuánto es una vela y la moneda con el período).
  // data-tour: lo ilumina el recorrido de Análisis técnico (tour/pasosTecnico.js).
  // En el renglón del activo de la página (`botonesEn`), sin partirse: en el
  // celular ese renglón es una sola fila que se desliza de costado, como
  // TradingView (Nico, 09/12/2026, «cambiá lo de arriba»).
  const enLaFila = !!botonesEn && !grande
  // En esa fila del celular, primero cada cuánto es una vela y el período (lo
  // que más se toca, como TradingView): si no, «deshacer» y «Compartir» los
  // dejaban afuera de la vista. En la compu, el orden de siempre.
  const alFrente = enLaFila ? 'order-first lg:order-none' : ''
  const botones = (
    <div data-tour="grafico-vista" className={`flex items-center justify-end gap-1.5 sm:gap-2 ${enLaFila ? 'shrink-0 lg:flex-wrap' : 'flex-wrap'}`}>
      {/* «Compartir»: la imagen del gráfico (CompartirGrafico.jsx); sólo con
          gráfico. En el celular de la ficha va al lado de la ayuda, abajo de
          las fechas; en la fila que se desliza, acá. */}
      {deshacer}
      {compartir && <CompartirGrafico armar={compartir} antes={antesDeCompartir} archivo={archivo} className={enLaFila ? 'inline-flex' : 'hidden sm:inline-flex'} />}
      {setGrande && (
        <button type="button" data-capa="pantalla" onClick={() => setGrande(!grande)} aria-pressed={grande}
          title={grande ? 'Volver a la ficha, con el menú de Rendi (también con Esc)' : 'Ver el gráfico en pantalla completa'}
          className={`inline-flex items-center justify-center gap-1.5 min-h-11 min-w-11 sm:min-h-8 sm:min-w-0 sm:px-3 rounded-lg border text-xs font-medium transition-colors ${grande ? 'border-line-2 bg-bg-2 text-ink-0 hover:border-ink-3' : 'border-rendi-accent/55 bg-rendi-accent/15 text-ink-0 hover:border-rendi-accent'}`}>
          {grande ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
          <span className="sr-only sm:not-sr-only">{grande ? 'Achicar' : 'Pantalla completa'}</span>
        </button>
      )}
      {setTipo && (
        <div className="inline-flex gap-0.5 bg-bg-2 border border-line rounded-lg p-0.5" role="group" aria-label="Tipo de gráfico">
          {[['linea', 'Línea', <LineChart key="l" size={16} aria-hidden="true" />], ['velas', 'Velas', <IconoVelas key="v" />]].map(([id, nombre, icono]) => (
            <button key={id} type="button" data-capa={id} onClick={() => setTipo(id)} aria-pressed={tipo === id}
              title={`Gráfico de ${nombre.toLowerCase()}`}
              className={`inline-flex items-center justify-center min-h-11 min-w-11 sm:min-h-8 sm:min-w-8 rounded transition-colors ${tipo === id ? 'bg-bg-1 text-ink-0 shadow-sm' : 'text-ink-2 hover:text-ink-0 opacity-70 hover:opacity-100'}`}>
              {icono}<span className="sr-only">{nombre}</span>
            </button>
          ))}
        </div>
      )}
      {tipo === 'velas' && setIntervalo && (
        <ElegirIntervalo valor={intervalo} alElegir={setIntervalo} className={alFrente} />
      )}
      <ElegirVista className={alFrente} moneda={moneda} setMoneda={setMoneda} conPesos={conPesos}
        rango={rango} setRango={setRango} recientes={recientes} textoReciente={textoReciente} conTuyo={conTuyo} />
    </div>
  )
  return (
    <section ref={seccion} aria-label="Análisis técnico" role={grande ? 'dialog' : undefined} aria-modal={grande || undefined}
      className={grande ? `${CAPA_DEL_GRAFICO} ${claseDelFondo(fondo)}` : entera ? '' : 'mb-5'}>
      {/* Los botones van en su renglón, arriba del gráfico; en la pestaña
          «Gráfico» de la compu, en el renglón del activo de la página
          (`botonesEn`; Nico, 08/12, mejora 2 del lienzo): un renglón menos
          antes del gráfico. En pantalla completa, siempre acá. */}
      {enLaFila ? (
        <>
          {titulo && <div className="text-[12.5px] text-ink-2 font-medium mb-2">{titulo}</div>}
          {createPortal(botones, botonesEn)}
        </>
      ) : (
        <div className={`flex flex-wrap items-center justify-between gap-2 mb-2 ${grande ? MARGEN_DE_LA_CAPA : ''}`}>
          {titulo ? <div className="text-[12.5px] text-ink-2 font-medium">{titulo}</div> : <span />}
          {botones}
        </div>
      )}
      {/* Con menos margen en pantalla completa y en la sección «Gráfico»: todo
          para el gráfico. En el celular, sin recuadro: de borde a borde
          (CAPA_DEL_GRAFICO). */}
      {/* El fondo, el elegido en «Indicadores» → «Fondo» (utils/fondoDelGrafico.js). */}
      <div ref={caja} data-caja-grafico="" data-fondo={fondo} className={`bg-grafico-fondo ${claseDelFondo(fondo)} ${grande || entera ? 'sm:border sm:border-line/60 sm:rounded-xl sm:p-3' : 'border border-line/60 rounded-xl p-3 sm:p-4'}`}>
        {/* El gráfico y sus paneles: hasta acá llega lo que se estira con `hastaAbajo`. */}
        <div ref={elGrafico} data-grafico-y-paneles="">{children}</div>
        {grande && analisis && (
          <div className="mt-2 flex justify-center">
            <button type="button" data-capa="ver-analisis" aria-expanded={verAnalisis} onClick={() => setVerAnalisis(!verAnalisis)}
              title="Lo que detecta Rendi: la tendencia, el impulso y la fuerza, los niveles, tu posición y cuánto se mueve"
              className="inline-flex items-center gap-1.5 min-h-11 sm:min-h-8 px-4 rounded-lg border border-line-2 bg-bg-2 text-xs font-medium text-ink-0 hover:border-ink-3">
              <ChevronDown size={14} aria-hidden="true" className={`text-ink-2 transition-transform ${verAnalisis ? 'rotate-180' : ''}`} />
              {verAnalisis ? 'Ocultar análisis' : 'Ver análisis'}
            </button>
          </div>
        )}
        {analisis && (!grande ? analisis : verAnalisis && <div ref={elAnalisis} data-analisis="" className={MARGEN_DE_LA_CAPA}>{analisis}</div>)}
      </div>
    </section>
  )
}

// Un botón que despliega sus opciones debajo (como el «1D» de TradingView):
// se cierra al elegir, al tocar afuera o con Esc. `contenido(cerrar)` dibuja
// las opciones.
function Desplegable({ capa, etiqueta, titulo, boton, ancho = 'w-44', contenido, className = '' }) {
  // null = cerrado; si no, dónde va el menú en la pantalla.
  const [lugar, setLugar] = useState(null)
  const caja = useRef(null)
  const menu = useRef(null)
  const abierto = !!lugar
  useCerrarAlTocarAfuera(abierto, caja, () => setLugar(null))
  // El menú va FIJO en la pantalla, colgado del botón: en la fila de arriba que
  // se desliza (el celular, Nico 09/12/2026) un menú `absolute` quedaba cortado
  // por la fila. Si se desliza la fila o la página, se cierra (si no, quedaría
  // flotando lejos de su botón); deslizar adentro del menú, no.
  useEffect(() => {
    if (!abierto || typeof window === 'undefined') return undefined
    const cerrar = (e) => { if (!menu.current?.contains?.(e?.target)) setLugar(null) }
    window.addEventListener('scroll', cerrar, true)
    window.addEventListener('resize', cerrar)
    return () => { window.removeEventListener('scroll', cerrar, true); window.removeEventListener('resize', cerrar) }
  }, [abierto])
  // Ya dibujado, se mide: si a la izquierda se saldría de la pantalla, se corre
  // lo justo; si abajo no entra, se abre ARRIBA del botón (en la sección
  // «Gráfico» del celular los botones van en la barra de abajo: subirlo «lo que
  // haga falta» lo dejaba tapando el botón). Si tampoco entra arriba, pegado al
  // borde de arriba (y se desliza adentro: `max-h`). No mira el ancho de la
  // ventana (eso decide cosas por tamaño de pantalla, y tiene un solo dueño:
  // design-contract.test.js, «el breakpoint sigue teniendo un solo dueño»).
  useLayoutEffect(() => {
    if (!lugar || lugar.medido || !menu.current?.getBoundingClientRect || typeof window === 'undefined') return
    const r = menu.current.getBoundingClientRect()
    const vh = window.innerHeight || 0
    const arreglo = { medido: true }
    if (r.width > 0 && r.left < 8) arreglo.left = lugar.left + (8 - r.left)
    if (r.height > 0 && vh > 0 && r.bottom > vh - 8) arreglo.top = Math.max(8, lugar.arriba - 4 - r.height)
    setLugar(l => (l ? { ...l, ...arreglo } : l))
  }, [lugar])
  const alternar = (el) => {
    if (lugar) { setLugar(null); return }
    const r = el?.getBoundingClientRect?.() || { right: 0, bottom: 0, top: 0 }
    // Pegado a la derecha del botón (su borde derecho en `left`, y el menú
    // corrido su propio ancho hacia la izquierda: `-translate-x-full`): suele
    // ser el último del renglón y, a la derecha, en el celular se saldría.
    setLugar({ top: r.bottom + 4, left: r.right, arriba: r.top })
  }
  return (
    <div ref={caja} className={`relative shrink-0 ${className}`}>
      <button type="button" data-capa={capa} aria-haspopup="menu" aria-expanded={abierto} onClick={(e) => alternar(e.currentTarget)}
        title={titulo}
        className="inline-flex items-center gap-1 min-h-11 sm:min-h-8 px-3 rounded-lg border border-line bg-bg-2 text-xs font-medium text-ink-0 hover:border-ink-3 whitespace-nowrap">
        {boton}
        <ChevronDown size={13} aria-hidden="true" className={`text-ink-2 transition-transform ${abierto ? 'rotate-180' : ''}`} />
      </button>
      {abierto && (
        <div ref={menu} role="menu" aria-label={etiqueta}
          style={{ top: lugar.top, left: lugar.left }}
          className={`fixed z-[80] -translate-x-full ${ancho} max-h-[calc(100vh_-_16px)] overflow-y-auto rounded-lg border border-line-2 bg-bg-raised p-1 shadow-lg`}>
          {contenido(() => setLugar(null))}
        </div>
      )}
    </div>
  )
}

// Una opción de un Desplegable: el nombre y, a la derecha, lo corto.
function Opcion({ elegida, onClick, nombre, detalle, ...resto }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={elegida} onClick={onClick} {...resto}
      className={`flex w-full items-center justify-between gap-2 min-h-11 sm:min-h-8 px-2.5 rounded text-left text-[12.5px] ${elegida ? 'bg-bg-2 text-ink-0 font-medium' : 'text-ink-1 hover:bg-bg-2 hover:text-ink-0'}`}>
      <span>{nombre}</span>{detalle && <span className="tabular text-ink-2 font-normal">{detalle}</span>}
    </button>
  )
}

// Cada cuánto es una vela, como TradingView (Nico, 29/10): un botón con lo
// elegido («1D») que al tocarlo despliega las opciones. 1 hora y 4 horas
// (Nico, 30/10): sus velas se piden a Yahoo al elegirlas y la última se mueve
// sola (utils/velasPorHora.js); la lectura de abajo sigue siendo la diaria.
const INTERVALOS = [['1h', '1H', '1 hora'], ['4h', '4H', '4 horas'], ['dia', '1D', 'Diarias'], ['semana', '1S', 'Semanales']]
function ElegirIntervalo({ valor, alElegir, className = '' }) {
  const actual = INTERVALOS.find(i => i[0] === valor) || INTERVALOS.find(i => i[0] === 'dia')
  return (
    <Desplegable capa="intervalo" className={className} etiqueta="Cada vela es" titulo={`Cada vela es: ${actual[2].toLowerCase()}`}
      boton={<><span className="sr-only">Cada vela es </span>{actual[1]}</>}
      contenido={(cerrar) => INTERVALOS.map(([id, corto, nombre]) => (
        <Opcion key={id} data-intervalo={id} elegida={valor === id} nombre={nombre} detalle={corto}
          onClick={() => { alElegir(id); cerrar() }} />
      ))} />
  )
}

// La moneda y el período, en UN menú (Nico, 29/10: eran dos filas de botones
// antes del gráfico). El botón dice lo elegido («US$ · Todo»); sin período
// cuando se acercó o movió a mano (ya no es ninguno de los de la lista).
const MONEDAS = [['usd', 'Dólares', 'US$'], ['ars', 'Pesos', '$']]
const RANGOS = { reciente: 'Lo reciente', todo: 'Todo', tuyo: 'Desde que lo tenés' }
// Lo corto, para el botón: en el celular, con velas, entra en el renglón hasta
// «US$ · Reciente» (medido a 375 px; «Desde tu compra» lo mandaba abajo).
const RANGOS_CORTOS = { reciente: 'Reciente', todo: 'Todo', tuyo: 'Lo tuyo' }
// «Lo reciente» en palabras, por el calendario entre la primera fecha que se ve
// y la última: «1 año», «3 meses», «1 mes», «6 semanas». Años sólo si son
// redondos (18 meses dice «18 meses», no «2 años»).
export function cuantoEsReciente(desde, hasta) {
  const dias = (Date.parse(hasta) - Date.parse(desde)) / 86400000
  const meses = Math.round(dias / 30.44)
  const resto = meses % 12
  if (meses >= 11 && (resto <= 1 || resto >= 11)) { const a = Math.round(meses / 12); return a === 1 ? '1 año' : `${a} años` }
  if (meses >= 2) return `${meses} meses`
  if (meses === 1 && dias >= 26) return '1 mes'
  return `${Math.max(1, Math.round(dias / 7))} semanas`
}
function ElegirVista({ moneda, setMoneda, conPesos, rango, setRango, recientes, textoReciente = null, conTuyo, className = '' }) {
  const m = MONEDAS.find(x => x[0] === moneda) || MONEDAS[0]
  const rangos = [...(recientes || rango === 'reciente' ? ['reciente'] : []), 'todo', ...(conTuyo ? ['tuyo'] : [])]
  const titulo = (t) => <div className="px-2.5 pt-1.5 pb-0.5 text-[11px] font-semibold text-ink-2">{t}</div>
  return (
    <Desplegable capa="vista" className={className} etiqueta="Moneda y período" ancho="w-56"
      titulo={`En ${m[1].toLowerCase()}${rango ? `; ${RANGOS[rango].toLowerCase()}` : ''}`}
      boton={<><span className="sr-only">Moneda y período: </span>{m[2]}{rango && <span className="text-ink-1 font-normal">{` · ${RANGOS_CORTOS[rango]}`}</span>}</>}
      contenido={(cerrar) => (
        <>
          <div role="group" aria-label="Moneda">
            {titulo('Moneda')}
            {MONEDAS.filter(([id]) => id === 'usd' || conPesos).map(([id, nombre, corto]) => (
              <Opcion key={id} data-moneda={id} elegida={moneda === id} nombre={nombre} detalle={corto}
                onClick={() => { setMoneda(id); cerrar() }} />
            ))}
          </div>
          <div role="group" aria-label="Período" className="border-t border-line/60 mt-1 pt-0.5">
            {titulo('Período')}
            {rangos.map(id => (
              <Opcion key={id} data-rango={id} elegida={rango === id} nombre={RANGOS[id]}
                detalle={id === 'reciente' && recientes ? textoReciente : null}
                onClick={() => { setRango(id); cerrar() }} />
            ))}
          </div>
        </>
      )} />
  )
}

/**
 * Los botones de la barra de herramientas (BarraGrafico.jsx), en grupos: el
 * tipo de gráfico; lo que va sobre el precio; los paneles de abajo; lo tuyo y
 * lo de la empresa; las herramientas. Una capa sin datos para este activo va
 * con `sinDatos` (el porqué): el botón queda, deshabilitado. Lo tuyo es la
 * excepción: si nunca operaste el activo no hay «Tus compras y ventas», y si
 * hoy no lo tenés no hay «Tu precio promedio» (Nico, 24/10: en la ficha de un
 * activo que no tenés no aparece nada tuyo).
 */
function botonesDeLaBarra({
  actual, ver, alternar, losEventos, eventosCargando, misMarcas, promedio, moneda,
  pnlPctUsd, lineaSinTc, tenes, operaste, medir, setMedir, nVista, acercar,
  dibujar, setDibujar, cuantosDibujos, cuantosSon: cuantosLista = '', conNotas = true, pedirBorrarTodos,
  serie = actual.puntos, cada = null,
  puntero = 'cruz', setPuntero = () => {}, iman = false, setIman = () => {}, seguirDibujando = false, setSeguirDibujando = () => {},
  bloqueados = false, setBloqueados = () => {}, ocultos = false, setOcultos = () => {}, verFavoritas = false, setVerFavoritas = () => {},
  favoritas = [], alternarFavorita = () => {}, listaDeDibujos = [], elegido = null, setElegido = () => {}, elegirDibujo = () => {},
  borrarUnDibujo = () => {}, nombreDelDibujo = (d) => d.tipo, dondeDelDibujo = () => '',
}) {
  const capa = (id, nombre, icono, sinDatos, onClick) => ({
    id, nombre, icono, activo: !sinDatos && !!ver[id], sinDatos: sinDatos || null, onClick: onClick || (() => alternar(id)),
  })
  const hay = (k) => serie.some(p => p[k] != null)
  const fib = actual.fibonacci
  const ell = actual.elliott
  // En 1H/4H: las velas de horas (las medias son de 200 y 50 VELAS).
  const unidad = cada === '4h' ? 'velas de 4 h' : cada ? 'horas' : 'días'
  const faltan = (n) => `Faltan datos: hacen falta ${n} ${cada ? unidad : 'días de mercado'}.`
  const sinFib = cada ? 'El Fibonacci automático se calcula con las velas diarias: elegí «1D» para verlo.'
    : !fib ? 'Este activo todavía no tiene el cálculo del Fibonacci.'
    : !fib.disponible && !fib.en_curso
      ? (fib.motivo === 'pocos_datos' ? 'Faltan datos: este activo tiene poca historia todavía.' : 'No hay un tramo de suba o de bajada para medir.')
      : null
  const sinEll = cada ? 'El conteo automático de ondas se hace con las velas diarias: elegí «1D» para verlo.'
    : !ell ? 'Este activo todavía no tiene el conteo de ondas.'
    : !ell.disponible
      ? (ell.motivo === 'pocos_datos'
        ? `Faltan datos: para contar ondas hacen falta al menos 30 días de mercado y este activo tiene ${ell.ruedas}.`
        : 'Con los máximos y mínimos de este activo no aparece ningún conteo que cumpla las reglas de la teoría, y Rendi no fuerza uno.')
      : null
  const sinProm = promedio != null ? null
    : moneda === 'usd' && lineaSinTc ? 'A alguna de tus compras le falta la cotización del dólar de ese día: sin ese dato, la línea quedaría mal ubicada.'
      : moneda === 'ars' && pnlPctUsd != null ? 'En pesos, sólo se dibuja si compraste todo en pesos y el gráfico es el de la Bolsa de Buenos Aires.'
        : 'Falta el resultado de tu compra para ubicar la línea.'
  const lleno = cuantosDibujos >= DIBUJOS_MAXIMOS ? `Llegaste a ${DIBUJOS_MAXIMOS} dibujos en este activo: borrá alguno para hacer otro.` : null
  // Una herramienta de dibujo en el menú de su grupo: su nombre, qué hace, su
  // ícono y su estrellita de favorita (la barrita flotante, `favoritas`).
  const aMano = (id, nombre, detalle, icono = <IconoDe id={id} />, extra = {}) => ({
    id, nombre, detalle, icono, activo: dibujar.tipo === id, sinDatos: lleno,
    favorita: favoritas.includes(id), onFavorita: () => alternarFavorita(id),
    onClick: () => setDibujar({ tipo: id, puntos: [] }), ...extra,
  })
  const deFigura = (id) => aMano(id, FIGURAS[id].nombre, FIGURAS[id].detalle)
  // Un botón con su menú (un grupo de herramientas, como TradingView): muestra
  // el ícono de la que se está usando o, si ninguna, el del grupo.
  const grupo = (id, nombre, icono, items, estado) => {
    const lista = items.filter(Boolean)
    const usando = lista.find(o => o.activo && !o.interruptor)
    return { id, nombre, icono: usando?.icono || icono, menu: lista,
      activo: lista.some(o => o.activo && !o.sinDatos),
      estado: usando ? `Usando: ${usando.nombre}` : estado }
  }
  const interruptor = (id, nombre, icono, activo, estado, onClick) => ({ id, nombre, icono, activo, herramienta: true, estado, onClick })
  const sinHerramienta = !dibujar.tipo && !medir.activo
  // Los íconos (Nico, 08/12): una grilla de emojis y otra de flechas y formas.
  const cuadroDeIconos = [
    ['Emojis', SIMBOLOS.filter(x => x.emoji)], ['Íconos y flechas', SIMBOLOS.filter(x => !x.emoji)],
  ].map(([titulo, lista]) => ({
    titulo,
    items: lista.map(x => ({ id: `icono-${x.id}`, glifo: x.glifo, nombre: x.nombre, emoji: !!x.emoji,
      activo: dibujar.tipo === 'icono' && dibujar.simbolo === x.id, sinDatos: lleno,
      onClick: () => setDibujar({ tipo: 'icono', puntos: [], simbolo: x.id }) })),
  }))
  const grupos = [
    // ── Los cursores y las herramientas de dibujo (como la barra de TradingView) ──
    [
      grupo('menu-cursores', 'Cursores', <IconoDe id={CURSORES.find(c => c.id === puntero)?.icono || 'cruz'} />,
        CURSORES.map(c => ({ id: `cursor-${c.id}`, nombre: c.nombre, detalle: c.detalle, icono: <IconoDe id={c.icono} />,
          activo: sinHerramienta && puntero === c.id,
          onClick: () => { setDibujar({ tipo: null, puntos: [] }); setMedir({ activo: false, a: null, b: null }); setPuntero(c.id) } })),
        'La cruz, un punto, la flecha o la goma de borrar'),
      grupo('menu-lineas', 'Líneas de tendencia', <IconoDe id="lineas" />, [
        ...LINEAS.filter(l => l.id !== 'pincel').map(l => aMano(l.id, l.nombre, l.detalle, l.icono)),
        deFigura('rayo'), deFigura('extendida'), deFigura('vertical'), deFigura('regresion'),
      ], 'Tendencia, horizontal, canal, rayo, vertical y regresión'),
      grupo('menu-fibonacci', 'Fibonacci y Gann', <IconoDe id="fibonacci" />, [
        { id: 'fib', nombre: 'Fibonacci automático', interruptor: true, activo: !!ver.fib, sinDatos: sinFib,
          detalle: 'Rendi mide el último tramo de suba o de bajada (o el impulso entero de 5 ondas, si el conteo de Elliott lo encuentra) y dibuja sus niveles.',
          onClick: () => {
            // Al prenderlo, el gráfico se acerca al tramo medido (si se ve chico).
            if (!ver.fib) acercar(ventanaDelTramo(actual.puntos, fib, nVista))
            alternar('fib')
          } },
        aMano('fibonacci', 'Retroceso de Fibonacci a mano', 'Marcá el tramo: dónde empieza y dónde termina. Desactiva el automático.'),
        aMano('extension', 'Extensión de Fibonacci', 'Tres toques: dónde empieza y dónde termina un movimiento, y dónde terminó su retroceso. Proyecta niveles hacia adelante.'),
        deFigura('canal_fib'), deFigura('gann'),
      ], 'Lo calcula Rendi o lo marcás a mano'),
      grupo('menu-elliott', 'Patrones', <IconoDe id="patrones" />, [
        { id: 'ell', nombre: 'Ondas de Elliott automáticas', interruptor: true, activo: !!ver.ell, sinDatos: sinEll,
          detalle: 'Rendi busca un conteo posible sobre los máximos y mínimos del gráfico.',
          onClick: () => {
            if (!ver.ell) acercar(ventanaDesde(actual.puntos, fechaDelConteo(ell), nVista))
            alternar('ell')
          } },
        aMano('impulso', 'Impulso de Elliott 1-5 a mano', 'Tocá el 0 y las ondas 1 a 5. Desactiva el automático.'),
        aMano('correccion', 'Corrección de Elliott A-B-C a mano', 'Tocá dónde empieza y las ondas A, B y C. Desactiva el automático.'),
        deFigura('hch'), deFigura('triangulo'), deFigura('abcd'), deFigura('xabcd'),
      ], 'Ondas de Elliott, hombro-cabeza-hombro, triángulo, ABCD'),
      // La posición (Nico, 03/11), como la de TradingView: tu entrada, tu
      // objetivo y tu stop, con cuánto ganás o perdés en cada uno.
      grupo('menu-posicion', 'Pronóstico y medición', <IconoDe id="posicion" />, [
        aMano('posicion-compra', 'Posición de compra (larga)', 'Ganás si sube: el objetivo va arriba de tu entrada y el stop, abajo.', <IconoDe id="posicion" />),
        aMano('posicion-venta', 'Posición de venta (corta)', 'Ganás si baja: el objetivo va abajo de tu entrada y el stop, arriba.', <IconoDe id="posicion_venta" />),
        deFigura('rango_fechas'), deFigura('rango_precios'),
      ], 'Tu objetivo y tu stop, o cuánto hay entre dos fechas o dos precios'),
      grupo('menu-formas', 'Formas y pincel', <IconoDe id="formas" />, [
        aMano('pincel', 'Pincel', 'Para marcar a mano alzada, como con una birome.'),
        deFigura('resaltador'), deFigura('flecha'), deFigura('rectangulo'), deFigura('circulo'),
      ], 'Pincel, resaltador, flecha, rectángulo y círculo'),
      // Lo que se escribe (la nota, el texto y el globo) es tuyo: mirando a un
      // cliente no va (ver `conNotas`).
      grupo('menu-texto', 'Texto y notas', <IconoDe id="textos" />, [
        conNotas && aMano('nota', 'Nota', 'Escribí una nota en un día y un precio, con su banderita; sólo la ves vos.'),
        conNotas && deFigura('texto'), deFigura('etiqueta'), conNotas && deFigura('globo'), deFigura('bandera'),
      ], conNotas ? 'Notas, textos, etiquetas de precio y banderas' : 'Etiquetas de precio y banderas'),
      { ...grupo('menu-iconos', 'Íconos', <IconoDe id="iconos" />, [], 'Emojis, flechas y formas para marcar un punto'),
        activo: dibujar.tipo === 'icono', cuadricula: cuadroDeIconos },
    ],
    [
      { id: 'medir', nombre: 'Medir entre dos puntos', icono: <IconoDe id="medir" />, activo: medir.activo, herramienta: true,
        estado: medir.activo ? 'Tocá dos puntos del gráfico' : 'Cuánto sube o baja entre dos puntos, también hacia adelante',
        onClick: () => setMedir(m => ({ activo: !m.activo, a: null, b: null })) },
      { id: 'zona', nombre: 'Acercar una zona', icono: <IconoDe id="zona" />, activo: dibujar.tipo === 'zona', herramienta: true,
        estado: dibujar.tipo === 'zona' ? 'Tocá dónde empieza y dónde termina' : 'Marcás dos días y el gráfico muestra lo que hay entre ellos',
        onClick: () => setDibujar(dibujar.tipo === 'zona' ? { tipo: null, puntos: [] } : { tipo: 'zona', puntos: [] }) },
    ],
    [
      interruptor('iman', 'Imán', <IconoDe id="iman" />, iman,
        iman ? 'Prendido: cada toque va al precio de apertura, cierre, máximo o mínimo de su vela' : 'Pega cada toque a la apertura, el cierre, el máximo o el mínimo de su vela',
        () => setIman(!iman)),
      interruptor('seguir', 'Seguir dibujando', <IconoDe id="seguir" />, seguirDibujando,
        seguirDibujando ? 'Prendido: la herramienta queda elegida después de cada dibujo (Esc para dejarla)' : 'La herramienta queda elegida después de cada dibujo, para hacer varios seguidos',
        () => setSeguirDibujando(!seguirDibujando)),
      interruptor('bloquear', 'Bloquear dibujos', <IconoDe id={bloqueados ? 'bloquear' : 'desbloqueado'} />, bloqueados,
        bloqueados ? 'Bloqueados: no se mueven aunque los arrastres' : 'Que tus dibujos no se muevan sin querer',
        () => setBloqueados(!bloqueados)),
      interruptor('ocultar', 'Ocultar dibujos', <IconoDe id={ocultos ? 'ocultos' : 'ocultar'} />, ocultos,
        ocultos ? 'Ocultos: no se ven ni se borran; tocá de nuevo para verlos' : 'Esconde todos tus dibujos sin borrarlos',
        () => { setElegido(null); setOcultos(!ocultos) }),
      { id: 'borrarDibujos', nombre: 'Borrar mis dibujos', icono: <IconoDe id="borrar" />,
        sinDatos: cuantosDibujos ? null : 'Todavía no dibujaste ni anotaste nada en este activo (en esta moneda).',
        estado: `${cuantosLista.charAt(0).toUpperCase()}${cuantosLista.slice(1)} de este activo. Para borrar uno solo, tocalo en el gráfico.`,
        onClick: pedirBorrarTodos },
    ],
    [
      // La lista de tus dibujos de este activo: tocar uno lo elige (y lo
      // muestra, si estaban ocultos); el tachito lo borra.
      { ...grupo('menu-lista', 'Lista de dibujos', <IconoDe id="lista" />,
        listaDeDibujos.map(d => ({ id: `dibujo-${d.id}`, nombre: nombreDelDibujo(d), detalle: dondeDelDibujo(d),
          icono: iconoDelDibujo(d), activo: elegido === d.id,
          onClick: () => { setOcultos(false); elegirDibujo(d.id) }, onBorrar: () => borrarUnDibujo(d.id) })),
        'Todos tus dibujos de este activo, para elegir o borrar uno'),
      sinDatos: listaDeDibujos.length ? null : 'Todavía no dibujaste nada en este activo (en esta moneda).', activo: false },
      interruptor('favoritas', 'Favoritas', <IconoDe id="favoritas" />, verFavoritas,
        favoritas.length ? (verFavoritas ? 'Se ve la barrita con tus preferidas' : 'Muestra una barrita con tus herramientas preferidas')
          : 'Marcá tus preferidas con la estrellita de cada herramienta en los menús',
        () => setVerFavoritas(!verFavoritas)),
    ],
  ]
  // Las preferidas, para la barrita flotante: las herramientas marcadas con
  // la estrellita, en el orden de la barra.
  const preferidas = grupos.flat().flatMap(b => b.menu || []).filter(o => o.favorita)
  return {
    // La barra del costado: las herramientas de análisis (Nico, 28/10), como
    // la de TradingView (Nico, 08/12; lienzo FHVyLjTbctHgYQSLmfsJcq): los
    // cursores y los grupos de herramientas, cada uno con su menú; medir y
    // acercar una zona; imán, seguir dibujando, bloquear, ocultar y borrar; la
    // lista de tus dibujos y tus favoritas. Deshacer y rehacer van arriba, con
    // los botones del gráfico (Marco).
    barra: grupos,
    favoritas: preferidas,
    // La lista de arriba a la izquierda del gráfico: los indicadores, con su ojito.
    indicadores: [
      capa('vol', 'Volumen', <IconoVolumen />, serie.some(p => p.v > 0) ? null : 'No hay datos de volumen para este activo.'),
      capa('s200', `Promedio 200 ${unidad}`, <IconoLinea color={COLOR.media200} grueso />, hay('s200') ? null : faltan(200)),
      capa('s50', `Promedio 50 ${unidad}`, <IconoLinea color={COLOR.media50} />, hay('s50') ? null : faltan(50)),
      capa('bb', 'Bandas de Bollinger', <IconoBandas />, hay('bb_arriba') ? null : faltan(20)),
      capa('rsi', 'RSI', <IconoRsi />, hay('rsi') ? null : cada ? faltan(15) : 'Faltan datos: hacen falta al menos 15 días de mercado.'),
      capa('fuerza', 'Fuerza de la tendencia', <IconoFuerza />, hay('adx') || hay('squeeze') ? null : 'Faltan datos para calcularla.'),
      capa('eventos', 'Balances y dividendos', <span className="inline-flex gap-px"><Letra tipo="balance" /><Letra tipo="dividendo" /></span>,
        eventosCargando ? 'Cargando los balances y dividendos…'
          : losEventos.length ? null : 'No hay balances ni dividendos de este activo (pasa con las criptos, los índices y los fondos).'),
      operaste && capa('marcas', 'Tus compras y ventas', <IconoPuntos />, misMarcas.length ? null : 'No hay compras ni ventas tuyas de este activo.'),
      tenes && capa('prom', 'Tu precio promedio', <IconoLinea color={COLOR.promedio} punteado />, sinProm),
      // Un ajuste del gráfico, no un indicador: va abajo del panel, como interruptor.
      { ...capa('globo', 'Datos al pasar el mouse', <IconoGlobo />, null), ajuste: true },
    ].filter(Boolean),
  }
}

// Los íconos de la barra muestran cómo se ve cada capa (su color y su forma):
// hacen también de referencia de colores, en lugar de la leyenda de abajo.
function IconoLinea({ color, grueso, punteado }) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18">
      <path d={punteado ? 'M1 9h16' : 'M1 13c4-1 5-7 9-7s4 3 7 2'} fill="none" stroke={color} strokeWidth={grueso ? 3 : 2}
        strokeLinecap="round" strokeDasharray={punteado ? '3.5 2.5' : undefined} />
    </svg>
  )
}
function IconoVelas() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18">
      <line x1="5" y1="2" x2="5" y2="15" stroke={v('rendi-pos-fill')} strokeWidth="1.3" />
      <rect x="2.5" y="5" width="5" height="7" rx="0.6" fill={v('rendi-pos-fill')} />
      <line x1="13" y1="3" x2="13" y2="16" stroke={v('rendi-neg-fill')} strokeWidth="1.3" />
      <rect x="10.5" y="6" width="5" height="6" rx="0.6" fill={v('rendi-neg-fill')} />
    </svg>
  )
}
// Las dos bandas y el relleno de entre medio, como se ven en el gráfico.
function IconoBandas() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke={COLOR.bandas} strokeWidth="1.5" strokeLinecap="round">
      <path d="M1 7c4-3 6-3 8-1s5 1 8-2V12c-3 3-6 3-8 1s-4-2-8 1Z" fill={COLOR.bandas} fillOpacity="0.15" stroke="none" />
      <path d="M1 7c4-3 6-3 8-1s5 1 8-2" />
      <path d="M1 14c4-3 6-3 8-1s5 1 8-1" />
    </svg>
  )
}
function IconoVolumen() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18">
      <rect x="1.5" y="9" width="3.5" height="7" fill={v('rendi-pos-fill')} />
      <rect x="7.25" y="4" width="3.5" height="12" fill={v('rendi-neg-fill')} />
      <rect x="13" y="7" width="3.5" height="9" fill={v('rendi-pos-fill')} />
    </svg>
  )
}
function IconoRsi() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18">
      <line x1="1" y1="4" x2="17" y2="4" stroke={v('rendi-pos-fill')} strokeWidth="1" strokeDasharray="2 2" />
      <line x1="1" y1="14" x2="17" y2="14" stroke={v('rendi-neg-fill')} strokeWidth="1" strokeDasharray="2 2" />
      <path d="M1 11c2-5 4-6 6-3s3 4 5 0 3-4 5-3" fill="none" stroke={v('ink-1')} strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}
function IconoFuerza() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18">
      <rect x="2" y="11" width="2.5" height="5" fill={v('rendi-neg-fill')} />
      <rect x="6" y="9" width="2.5" height="7" fill={v('rendi-neg-fill')} fillOpacity="0.55" />
      <rect x="10" y="8" width="2.5" height="8" fill={v('rendi-pos-fill')} fillOpacity="0.55" />
      <rect x="14" y="5" width="2.5" height="11" fill={v('rendi-pos-fill')} />
      <path d="M1 8c3 0 5-5 8-5s5 2 8 0" fill="none" stroke={v('ink-1')} strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}
// Las herramientas del botón «Líneas y pincel».
const LINEAS = [
  { id: 'tendencia', nombre: 'Línea de tendencia', icono: <IconoDe id="tendencia" />, estado: 'Tocá dos puntos del gráfico',
    detalle: 'De un punto a otro, para marcar una tendencia.' },
  { id: 'horizontal', nombre: 'Línea horizontal', icono: <IconoDe id="horizontal" />, estado: 'Tocá la altura del precio',
    detalle: 'Un precio que querés seguir de cerca (un soporte o una resistencia).' },
  { id: 'canal', nombre: 'Canal paralelo', icono: <IconoDe id="canal" />, estado: 'Tocá tres puntos del gráfico',
    detalle: 'Dos líneas paralelas: el piso y el techo de un precio que va de costado o en tendencia.' },
  { id: 'pincel', nombre: 'Pincel', icono: <IconoDe id="pincel" />, estado: 'Dibujá con el mouse apretado',
    detalle: 'Para marcar a mano alzada, como con una birome.' },
]

// Los cursores de la barra (Nico, 08/12), como los de TradingView.
const CURSORES = [
  { id: 'cruz', icono: 'cruz', nombre: 'Cruz', detalle: 'Las dos líneas que siguen al mouse, con su precio y su fecha (la de siempre).' },
  { id: 'punto', icono: 'punto', nombre: 'Punto', detalle: 'Un punto chico donde está el mouse, sin las líneas: tapa menos.' },
  { id: 'flecha', icono: 'flecha_cursor', nombre: 'Flecha', detalle: 'La flecha de siempre, sin líneas.' },
  { id: 'goma', icono: 'goma', nombre: 'Goma de borrar', detalle: 'Tocá un dibujo y se borra. Se puede deshacer.' },
]

// Cómo se llama cada dibujo en la lista de tus dibujos (los del 08/12, desde utils/figuras).
const NOMBRE_DEL_TIPO = {
  tendencia: 'Línea de tendencia', horizontal: 'Línea horizontal', fibonacci: 'Retroceso de Fibonacci',
  extension: 'Extensión de Fibonacci', elliott: 'Conteo de Elliott', canal: 'Canal paralelo', pincel: 'Trazo del pincel', nota: 'Nota',
}
function nombreDelDibujo(d) {
  if (d.tipo === 'posicion') return d.lado === 'venta' ? 'Posición de venta' : 'Posición de compra'
  if (d.tipo === 'icono') return `Ícono: ${simboloDe(d.simbolo)?.nombre || ''}`.replace(/: $/, '')
  return NOMBRE_DEL_TIPO[d.tipo] || FIGURAS[d.tipo]?.nombre || 'Dibujo'
}
// Su ícono en la lista: el de su herramienta (IconosHerramientas.jsx).
function iconoDelDibujo(d) {
  if (d.tipo === 'icono') return <span className="text-[15px] leading-none">{simboloDe(d.simbolo)?.glifo}</span>
  if (d.tipo === 'elliott') return <IconoDe id={d.forma === 'correccion' ? 'correccion' : 'impulso'} />
  if (d.tipo === 'posicion') return <IconoDe id={d.lado === 'venta' ? 'posicion_venta' : 'posicion'} />
  return <IconoDe id={d.tipo} />
}

// El color de tu dibujo elegido (Nico, 29/10): siete, del tema. El elegido queda
// guardado en el dibujo y pasa a ser el de los nuevos.
function ColoresDelDibujo({ actual, onElegir }) {
  return (
    <span role="group" aria-label="Color del dibujo" className="inline-flex items-center gap-1">
      {COLORES_DIBUJO.map(c => (
        <button key={c.id} type="button" data-color={c.id} aria-pressed={actual === c.id} title={c.nombre}
          onClick={() => onElegir(c.id)}
          className={`inline-flex items-center justify-center w-8 h-8 sm:w-6 sm:h-6 rounded-full border-2 ${actual === c.id ? 'border-ink-0' : 'border-transparent hover:border-line-2'}`}>
          <span aria-hidden="true" className="block w-4 h-4 rounded-full" style={{ background: `rgb(var(--${c.token}))` }} />
          <span className="sr-only">{c.nombre}</span>
        </button>
      ))}
    </span>
  )
}


// El cartel con los datos del día (precio, apertura, máximo, mínimo…).
function IconoGlobo() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18">
      <rect x="2" y="3" width="14" height="10" rx="2" fill="none" stroke={v('ink-1')} strokeWidth="1.5" />
      <line x1="5" y1="7" x2="13" y2="7" stroke={v('ink-1')} strokeWidth="1.3" strokeLinecap="round" />
      <line x1="5" y1="10" x2="10" y2="10" stroke={v('ink-1')} strokeWidth="1.3" strokeLinecap="round" />
      <path d="M7 13 9 15.5 11 13" fill="none" stroke={v('ink-1')} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  )
}
function IconoPuntos() {
  return (
    <span className="inline-flex gap-0.5">
      <span className="w-2 h-2 rounded-full bg-rendi-pos-fill" />
      <span className="w-2 h-2 rounded-full bg-rendi-neg-fill" />
    </span>
  )
}

// La «B» de un balance o la «D» de un dividendo: un círculo con la letra.
// `mixto`: un balance y un dividendo en la misma marca (mitad y mitad).
function Letra({ tipo, grande: g = false }) {
  const fondo = tipo === 'mixto' ? `linear-gradient(90deg, ${COLOR.balance} 50%, ${COLOR.dividendo} 50%)`
    : tipo === 'balance' ? COLOR.balance : COLOR.dividendo
  return (
    <span className={`inline-flex items-center justify-center rounded-full font-bold leading-none ${g ? 'w-[18px] h-[18px] text-[10px]' : 'w-3.5 h-3.5 text-[9px]'}`}
      style={{ background: fondo, color: v('bg-0') }}>
      {tipo === 'balance' ? 'B' : tipo === 'dividendo' ? 'D' : ''}
    </span>
  )
}

// `pie`: el «Avisame» de la señal de esa tarjeta (AvisameTecnico), arriba a la
// derecha, chico, para no competir con la lectura. `dibujo`: el dibujito de la
// tarjeta en la ficha (TarjetasPorTema), debajo del veredicto. `t.hoy`: el
// aviso de que el precio de hoy (en curso o ya cerrado) la da vuelta (`conAvisosDeHoy`).
function Tarjeta({ t, pie, dibujo = null }) {
  const tono = t.tono === 'pos' ? 'text-rendi-pos' : t.tono === 'neg' ? 'text-rendi-neg' : 'text-ink-0'
  return (
    <div className="rounded-lg border border-line/60 bg-bg-2/40 px-3.5 py-3">
      <div className="flex items-start justify-between gap-2">
        <div className="text-[12px] text-ink-2 font-medium">{t.titulo}</div>
        {pie && <div className="-mt-1.5 flex-shrink-0">{pie}</div>}
      </div>
      <div className={`text-[15px] font-semibold mt-0.5 tabular ${tono}`}>{t.veredicto}</div>
      {dibujo}
      {t.rsi != null && <BarraRsi rsi={t.rsi} />}
      {t.adx != null && <BarraAdx adx={t.adx} />}
      <div className="text-[12.5px] text-ink-1 leading-relaxed mt-1.5">{t.texto}</div>
      {t.hoy && <AvisoDeHoy texto={t.hoy} className="mt-2" />}
      {t.cruce && (
        <div className="text-[12.5px] text-ink-0 leading-relaxed mt-2 rounded border border-rendi-accent/30 bg-rendi-accent/10 px-2.5 py-1.5">
          {t.cruce}
        </div>
      )}
    </div>
  )
}

// La regla del RSI dibujada: 0 a 100, con 30 y 70 marcados y dónde está hoy.
function BarraRsi({ rsi }) {
  const pos = Math.min(100, Math.max(0, rsi))
  return (
    <div className="mt-2.5" aria-hidden="true">
      <div className="relative h-2 rounded-full overflow-hidden bg-bg-3">
        <div className="absolute inset-y-0 left-0 bg-rendi-neg-fill/35" style={{ width: `${RSI_CASTIGADO}%` }} />
        <div className="absolute inset-y-0 right-0 bg-rendi-pos-fill/35" style={{ width: `${100 - RSI_ESTIRADO}%` }} />
      </div>
      <div className="relative h-0">
        <div className="absolute -top-3 w-1 h-4 rounded-full bg-ink-0 shadow-sm" style={{ left: `calc(${pos}% - 2px)` }} />
      </div>
      <div className="relative h-4 mt-1 text-[11px] text-ink-2 tabular">
        <span className="absolute left-0">0</span>
        <span className="absolute -translate-x-1/2" style={{ left: `${RSI_CASTIGADO}%` }}>{RSI_CASTIGADO}</span>
        <span className="absolute -translate-x-1/2" style={{ left: '50%' }}>50</span>
        <span className="absolute -translate-x-1/2" style={{ left: `${RSI_ESTIRADO}%` }}>{RSI_ESTIRADO}</span>
        <span className="absolute right-0">100</span>
      </div>
      <div className="flex justify-between text-[11px] text-ink-2 mt-0.5">
        <span>← pierde impulso</span><span>gana impulso →</span>
      </div>
    </div>
  )
}

// La regla del ADX dibujada: 0 a 50, con la línea de 23 y dónde está hoy.
function BarraAdx({ adx }) {
  const pos = (Math.min(ADX_TOPE, Math.max(0, adx)) / ADX_TOPE) * 100
  const clave = (ADX_CLAVE / ADX_TOPE) * 100
  return (
    <div className="mt-2.5" aria-hidden="true">
      <div className="relative h-2 rounded-full overflow-hidden bg-bg-3">
        <div className="absolute inset-y-0 right-0 bg-rendi-accent/30" style={{ width: `${100 - clave}%` }} />
      </div>
      <div className="relative h-0">
        <div className="absolute -top-3 w-1 h-4 rounded-full bg-ink-0 shadow-sm" style={{ left: `calc(${pos}% - 2px)` }} />
      </div>
      <div className="relative h-4 mt-1 text-[11px] text-ink-2 tabular">
        <span className="absolute left-0">0</span>
        <span className="absolute -translate-x-1/2" style={{ left: `${clave}%` }}>{ADX_CLAVE}</span>
        <span className="absolute right-0">{ADX_TOPE}+</span>
      </div>
      <div className="flex justify-between text-[11px] text-ink-2 mt-0.5">
        <span>← sin tendencia</span><span>con fuerza →</span>
      </div>
    </div>
  )
}

// El alto del gráfico, uno solo: lo usan el gráfico y lo que ocupa su lugar
// mientras llegan sus velas o si no llegaron (cargando, 1H/4H sin velas). Con
// dos copias, el gris quedó en 22rem y en pantalla completa el gráfico se
// achicaba al cambiar de intervalo (Nico, 31/10).
const altoDelGrafico = (grande) => (grande ? 'h-[68vh] min-h-72 sm:h-[74vh]' : 'h-[42vh] min-h-56 sm:h-[58vh] sm:min-h-64')
// El alto del área del gráfico y de lo que la reemplaza mientras carga (el gris,
// el cartel de 1H/4H sin velas): el que entra en la pantalla (`fijo`, en px, lo
// mide Marco), en pantalla completa o en la pestaña «Gráfico» de la compu; si
// todavía no se midió, o donde no se ajusta (null), el de siempre. El MISMO para
// los tres: al pasar a 4H con las velas tardando no se achica ni se agranda
// (Nico, 31/10).
function altoDelArea(grande, fijo) {
  return fijo > 0
    ? { className: '', style: { height: `${fijo}px` } }
    : { className: altoDelGrafico(grande), style: undefined }
}
// Lo más bajo que queda el gráfico en pantalla completa, aunque con el RSI y la
// fuerza prendidos en un celular acostado no entre todo (ahí se desplaza).
export const ALTO_MINIMO_GRANDE = 220
/**
 * Cuánto tiene que medir el gráfico para que lo de abajo termine justo en el
 * borde de la pantalla: `actual` (lo que mide hoy) más `sobra` (el lugar que
 * queda libre abajo; negativo si algo quedó afuera). null = ya entra justo.
 */
export function altoQueEntra(actual, sobra) {
  if (!(actual > 0) || !Number.isFinite(sobra) || Math.abs(sobra) < 1) return null
  return Math.max(ALTO_MINIMO_GRANDE, Math.round(actual + sobra))
}
// El área del gráfico de verdad (no el gris de la carga: mientras carga, el alto
// queda quieto) adentro de `raiz`. Sin `querySelector` donde no lo hay (el
// navegador de las pruebas devuelve siempre null).
function areaDelGrafico(raiz) {
  const sel = raiz?.querySelector?.('[data-area-grafico="grafico"]')
  if (sel) return sel
  const pila = [raiz]
  while (pila.length) {
    const n = pila.shift()
    if (n?.getAttribute?.('data-area-grafico') === 'grafico') return n
    pila.push(...(n?.childNodes || []))
  }
  return null
}

// En el mismo cartel del precio, debajo (Nico, 02/11: «en un solo cartel»,
// como TradingView), cuánto falta para que cierre la vela en curso (12:05,
// 3:12:05, 2d 5h). Es la fila de abajo del cartel, que toma el ancho de la
// más larga de las dos; el precio queda a la altura de su raya. Se mueve sola cada segundo, sin redibujar el gráfico. Al
// cerrar una vela sigue con la siguiente (cripto, o la próxima hora de la
// rueda); al cerrar la rueda, desaparece.
function CuentaRegresiva({ mercado, cada }) {
  const [ahora, setAhora] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setAhora(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const fin = cierreDeVela(mercado, cada, ahora)
  if (fin == null) return null
  return (
    <span data-cuenta="" title="Cuánto falta para que cierre esta vela"
      className="-mt-0.5 px-1.5 pb-0.5 text-[10.5px] font-medium">
      <span className="opacity-80">{textoCuenta(fin - ahora)}</span>
    </span>
  )
}

// Lo que el área de dibujo deja a la derecha para la columna de precios: ya no
// es fijo (eran 72 px), lo calcula `lugarDePrecios` con el precio más largo que
// puede aparecer, y va a la variable `--precios` del gráfico: el área y los
// paneles de abajo la dejan libre (`mr-[var(--precios)]`) y la columna mide 4
// menos. `ancho` mide sólo el área de dibujo, y el panel «Indicadores» necesita
// el ancho del gráfico entero (`ancho + lugar`).

// Lo que ocupa, arriba a la izquierda, el botón «Indicadores · 3 de 9» antes de
// la fila de precios (FilaDeLaVela): 136 px medidos en el navegador (09/12), 12
// de separación (gap-x-3) y 8 del borde de la leyenda (BarraGrafico
// `LeyendaIndicadores`). Se redondea para arriba por si la cuenta crece un dígito.
const LUGAR_DEL_BOTON = 164
// Cada cuántos píxeles, como mínimo, un precio en la columna de la derecha.
const PX_POR_PRECIO = 44
function Grafico({ leyenda = null, grande = false, altoFijo = null, puntos, huecos = 0, moneda, promedio, marcas: lista, ver, tipo = 'linea', cada = null, cuenta = null, fibonacci = null, elliott = null, onZoom, onMover, onFechasAuto, fechasAMano = false, reinicioPrecio, eventos = [], medicion = null, onToque = null, dibujos = [], elegido = null, onElegir = null, trazo = null, onTerminar = null, onMoverDibujo = null, conAviso = [], onPincel = null, colorNuevo = null, resultados = {}, onAncho = null, pie = null, lugaresMinimos = RUEDAS_MINIMAS + margenDerecho(RUEDAS_MINIMAS), escala: escalaRef = null, tesis = [], escalaDePrecio = 'lineal', onEscala = null, altosPaneles = {}, onAltoPanel = null, puntero = 'cruz', imantar = null, onBorrarDibujo = null, completar = null, tipoDeTrazo = 'pincel', flotante = null, sinPagina = false }) {
  const conVelas = tipo === 'velas'
  // `sinPagina`: el gráfico ocupa la pantalla y atrás no hay página que bajar
  // (la sección «Gráfico»). Ahí el dedo mueve el gráfico para cualquier lado,
  // como TradingView; en la ficha y en Análisis técnico deslizar para arriba o
  // para abajo sigue bajando la página (Nico, 10/12: «se siente trabado» — en
  // la sección, un deslizamiento apenas en diagonal no movía nada: se tomaba
  // como bajar una página que no existe).
  // Los dibujos de los paneles de abajo: la rayita de cada uno mide de acá el alto del que arranca.
  const areaRsi = useRef(null)
  const areaAdx = useRef(null)
  const areaSqueeze = useRef(null)
  const enLog = esLog(escalaDePrecio)
  // Los lugares del ancho: los días más el aire vacío de la derecha.
  const lugares = puntos.length + huecos
  const ref = useRef(null)
  const arrastre = useRef(null)
  // Un toque del dedo (para medir): dónde empezó y si se movió. El navegador
  // después del dedo manda también un click de mouse: se ignora un rato.
  const dedo = useRef(null)
  // Al soltar después de un deslizamiento rápido el gráfico sigue andando y se
  // frena solo (tecnico.js, INERCIA). Lee `onMover` y los lugares de ACÁ: cada
  // cuadro de la animación tiene que usar lo del último dibujo, no lo del
  // momento en que soltaste.
  const inercia = useRef(null)
  const moverRef = useRef(onMover)
  moverRef.current = onMover
  const lugaresRef = useRef(lugares)
  lugaresRef.current = lugares
  const frenar = () => { if (inercia.current) cancelAnimationFrame(inercia.current); inercia.current = null }
  useEffect(() => frenar, [])
  // Otro período, moneda, tipo o escala (o «Auto»): lo que seguía andando del
  // deslizamiento anterior correría lo nuevo que elegiste.
  useEffect(() => { frenar() }, [reinicioPrecio])
  const seguirAndando = (v0) => {
    frenar()
    let v = v0, resto = 0, antes = null
    const cuadro = (ahora) => {
      const dt = antes == null ? 16 : Math.min(50, ahora - antes)
      antes = ahora
      const paso = pasoDeInercia(v, dt)
      v = paso.v; resto += paso.dx
      const p = pasosDelArrastre(resto, ref.current?.getBoundingClientRect?.().width, lugaresRef.current)
      if (p) { moverRef.current?.(p.frac); resto -= p.px }
      inercia.current = Math.abs(v) < INERCIA.parar ? null : requestAnimationFrame(cuadro)
    }
    inercia.current = requestAnimationFrame(cuadro)
  }
  // Mirando un día con el dedo (mantener apretado y deslizar): la fecha de abajo
  // lo sigue, como la cruz sigue al mouse. Con el dedo no hay cruz.
  const [miraDedo, setMiraDedo] = useState(false)
  const ultimoDedo = useRef(0)
  // El balance o dividendo que se está mirando (su globo): la clave del grupo.
  const [eventoSel, setEventoSel] = useState(null)
  const conMouse = useRef(false)
  // El ancho del gráfico en pantalla: con él se sabe qué marcas se pisarían y,
  // en la ficha (`onAncho`), cuánto se ve al abrir (diasRecientes).
  const [ancho, setAncho] = useState(1000)
  const [alto, setAlto] = useState(300)
  const anchoRef = useRef(onAncho)
  anchoRef.current = onAncho
  // Antes de pintar: si no, el celular mostraría un instante la historia
  // entera antes de pasar a lo reciente.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const medir = (w) => { setAncho(w); anchoRef.current?.(Math.round(w)) }
    // Se mide ya (con la página en segundo plano el aviso de abajo no llega
    // hasta que vuelve a verse) y después se sigue cada cambio de tamaño.
    const caja = el.getBoundingClientRect?.()
    if (caja?.width > 0) medir(caja.width)
    if (caja?.height > 0) setAlto(caja.height)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => {
      if (e?.contentRect?.width) medir(e.contentRect.width)
      if (e?.contentRect?.height) setAlto(e.contentRect.height)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // Los ejes se arrastran como en TradingView (utils/ejesGrafico.js): la
  // columna de precios estira el gráfico en vertical y deja el precio "a mano"
  // (`precioMano` = { lo, hi, comp } fijo, la pantalla y la imagen de «Compartir»
  // (ejesGrafico.empezarAMano); null = automático), y la fila de fechas
  // acerca o aleja. Con el precio a mano, arrastrar el gráfico también lo mueve
  // para arriba y para abajo. Doble click o «Auto»: vuelve a automático;
  // otro rango, moneda, tipo de gráfico o escala (`reinicioPrecio`) también:
  // un rango hecho en lineal (que puede bajar de cero) no se mira en log.
  const [precioMano, setPrecioMano] = useState(null)
  useEffect(() => { setPrecioMano(null) }, [reinicioPrecio])
  const ejeY = useRef(null)
  const ejeX = useRef(null)
  // La rueda tiene que frenar el scroll de la página mientras está sobre el
  // gráfico: eso sólo se puede con un escucha "no pasivo" (el onWheel de React
  // es pasivo y no puede frenarlo).
  const zoomRef = useRef(onZoom)
  zoomRef.current = onZoom
  useEffect(() => {
    const el = ref.current
    if (!el) return
    // La ruedita hace lo mismo que arrastrar la fila de fechas: acerca o aleja
    // el tiempo con el ÚLTIMO día quieto, no alrededor del mouse (Nico, 23/10:
    // «que amplíe como el eje X»). Hacia arriba acerca; hacia abajo aleja.
    // Proporcional a cuánto se giró: un paso de ruedita de mouse (~100) mueve
    // ~8 % y el trackpad, que manda muchos pasitos, va de a poco (antes cada
    // evento era un 15 % fijo y con el trackpad volaba). Lo girado se junta
    // hasta que alcanza para mover una rueda.
    let girado = 0
    const rueda = (e) => {
      if (!zoomRef.current) return
      e.preventDefault()
      const paso = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY
      girado = Math.max(-600, Math.min(600, girado + paso))
      if (zoomRef.current(Math.exp(girado * 0.0008), 1)) girado = 0
    }
    // Con dos dedos (pellizcar para acercar) o arrastrando un dibujo, la
    // página no se tiene que mover: lo mismo, un escucha no pasivo.
    const quieta = (e) => { if (e.cancelable && (e.touches.length >= 2 || dedo.current?.agarre || dedo.current?.pincel)) e.preventDefault() }
    el.addEventListener('wheel', rueda, { passive: false })
    el.addEventListener('touchmove', quieta, { passive: false })
    return () => { el.removeEventListener('wheel', rueda); el.removeEventListener('touchmove', quieta) }
  }, [])
  const gid = useId().replace(/:/g, '')
  const [hoverCrudo, setHover] = useState(null)
  // El día bajo el mouse (o el dedo) es un LUGAR en `puntos`, y `puntos` cambia
  // sin que el mouse se mueva: Esc achica la pantalla completa y entran menos
  // días, llega una vela nueva, otro período. El lugar viejo puede ya no
  // existir. Se valida acá, una sola vez, para todos los que lo leen: antes cada
  // uno se cuidaba con su `ph &&`, y la fila de precios (09/12), que no lo hacía,
  // rompía la pantalla entera (Nico: Esc con el mouse quieto sobre el gráfico).
  const hover = hoverCrudo != null && puntos[hoverCrudo] ? hoverCrudo : null
  // El globo se mide para que nunca se salga de la pantalla: en un celular el
  // gráfico mide ~250 px y el globo ~200; con la regla fija «a la derecha hasta
  // el 62 %» la página se ensanchaba o el precio quedaba cortado (auditoría 22/10).
  const globoRef = useRef(null)
  const [anchoGlobo, setAnchoGlobo] = useState(0)
  useLayoutEffect(() => {
    const w = globoRef.current?.offsetWidth
    if (w && Math.abs(w - anchoGlobo) > 1) setAnchoGlobo(w)
  })
  // Con todas las capas prendidas, los rótulos de una pueden caer sobre los de
  // otra: después de cada dibujo se miden y se esconde el de menos prioridad
  // (utils/rotulos.js). La raya queda; sólo se va el texto.
  useLayoutEffect(() => { taparRotulos(ref.current) })

  // La escala de precios (utils/escalaPrecio.js): en logarítmica todo se
  // calcula en el eje (el logaritmo), y lo que no es un precio mayor que cero
  // (una banda de Bollinger negativa después de un salto, un nivel de
  // Fibonacci bajo cero) no entra en la cuenta ni se dibuja.
  const { escalaY, path, area, min, max, velas, volumen, promFuera, compartible } = useMemo(() => {
    const cabe = (x) => cabeEnLaEscala(x, escalaDePrecio)
    const valores = []
    let prevC = null
    for (const p of puntos) {
      valores.push(p.c)
      if (conVelas) {
        const vela = velaCompleta(p, prevC)
        valores.push(vela.h, vela.l)
        prevC = p.c
      }
      if (ver.s50 && p.s50 != null) valores.push(p.s50)
      if (ver.s200 && p.s200 != null) valores.push(p.s200)
    }
    valores.push(...preciosDeLaCapa(fibonacci, puntos), ...preciosDelConteo(elliott, puntos))
    const entran = enLog ? valores.filter(cabe) : valores
    let lo = Math.min(...entran), hi = Math.max(...entran)
    // Las bandas estiran la escala sólo cerca de lo que se ve, y nunca abajo de
    // 0: después de un salto brusco (un pump, un cambio de ratio que Yahoo no
    // corrige) la de abajo da un precio negativo y aplastaba todo el gráfico
    // contra un eje con precios bajo cero (auditoría 28/10). Lo que queda
    // afuera se corta en el borde, como en TradingView.
    if (ver.bb) {
      // «Cerca»: hasta un 35 % del rango más allá, medido en el eje (en log, un porcentaje).
      let bLo = lo, bHi = hi
      for (const p of puntos) {
        if (p.bb_arriba == null || p.bb_abajo == null) continue
        if (p.bb_abajo >= 0 && cabe(p.bb_abajo) && !ladoDeAfuera(p.bb_abajo, lo, hi, escalaDePrecio, 0.35)) bLo = Math.min(bLo, p.bb_abajo)
        if (cabe(p.bb_arriba) && !ladoDeAfuera(p.bb_arriba, lo, hi, escalaDePrecio, 0.35)) bHi = Math.max(bHi, p.bb_arriba)
      }
      lo = bLo; hi = bHi
    }
    // La escala sin tu precio: la de la imagen de «Compartir», que no lleva
    // nada de tu cartera (si se estirara hasta tu precio, la franja vacía
    // diría más o menos a cuánto compraste).
    const sinTuPrecio = [lo, hi]
    // Tu precio entra en la escala sólo si está cerca de lo que se ve. Si está
    // muy lejos (ganás 70 %, o perdés 60 %), estirar la escala aplastaría el
    // gráfico contra un borde: va una etiqueta en ese borde con una flecha.
    let fuera = null
    if (promedio != null) {
      fuera = ladoDeAfuera(promedio, lo, hi, escalaDePrecio, 0.35)
      if (!fuera) { lo = Math.min(lo, promedio); hi = Math.max(hi, promedio) }
    }
    // El volumen va en la franja de abajo (el 20 % del alto): se le deja ese
    // lugar para que las barras no tapen las velas.
    const maxVol = ver.vol ? Math.max(0, ...puntos.map(p => p.v || 0)) : 0
    const conAire = ([a, b]) => rangoConAire(a, b, escalaDePrecio, 0.08, maxVol > 0 ? 0.25 : 0)
    ;[lo, hi] = conAire([lo, hi])
    let compartible = conAire(sinTuPrecio)
    if (precioMano) {
      lo = precioMano.lo; hi = precioMano.hi
      // La imagen, con SU rango a mano: arrancó de `compartible`, no de la
      // pantalla estirada hasta tu precio (auditoría D4).
      compartible = [precioMano.comp.lo, precioMano.comp.hi]
      fuera = promedio == null ? null : promedio < lo ? 'abajo' : promedio > hi ? 'arriba' : null
    }
    const y = armarEscala(lo, hi, H, escalaDePrecio).y
    const x = (i) => (lugares > 1 ? (i / (lugares - 1)) * W : W / 2)
    const linea = (k, hasta = puntos.length) => {
      let d = '', abierto = false
      puntos.forEach((p, i) => {
        if (i >= hasta || p[k] == null || !cabe(p[k])) { abierto = false; return }
        d += `${abierto ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`
        abierto = true
      })
      return d
    }
    // La vela de hoy (sumarVelaDeHoy) en la línea: el último tramo va
    // punteado, porque ese precio todavía se mueve o no se guardó.
    const n = puntos.length
    const conHoy = n > 1 && puntos[n - 1].hoy && puntos[n - 2].c != null
    const c = linea('c', conHoy ? n - 1 : n)
    const tramoHoy = conHoy
      ? `M${x(n - 2).toFixed(1)},${y(puntos[n - 2].c).toFixed(1)}L${x(n - 1).toFixed(1)},${y(puntos[n - 1].c).toFixed(1)}` : ''
    // El relleno entre las bandas: cada tramo seguido va por la de arriba hacia
    // adelante y vuelve por la de abajo.
    let bandas = ''
    if (ver.bb) {
      let tramo = []
      const cerrar = () => {
        if (tramo.length > 1) {
          bandas += tramo.map((i, k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(puntos[i].bb_arriba).toFixed(1)}`).join('')
            + [...tramo].reverse().map(i => `L${x(i).toFixed(1)},${y(puntos[i].bb_abajo).toFixed(1)}`).join('') + 'Z'
        }
        tramo = []
      }
      puntos.forEach((p, i) => { if (p.bb_arriba != null && p.bb_abajo != null && cabe(p.bb_arriba) && cabe(p.bb_abajo)) tramo.push(i); else cerrar() })
      cerrar()
    }
    // Las velas: la mecha va del mínimo al máximo y el cuerpo de la apertura al
    // cierre. Acá sólo dónde cae cada precio; el ancho y los píxeles justos los
    // pone `nitidas`, más abajo, con el tamaño real de la pantalla.
    let pc = null
    const velas = conVelas ? puntos.map((p, i) => {
      const vela = velaCompleta(p, pc)
      pc = p.c
      return { k: i, x: x(i), sube: vela.c >= vela.o, yh: y(vela.h), yl: y(vela.l), yo: y(vela.o), yc: y(vela.c), enCurso: !!p.enCurso }
    }) : []
    // Las barras del volumen, abajo de todo, del color de la vela (o de si cerró
    // arriba o abajo del día anterior, en el gráfico de línea).
    const volumen = maxVol > 0 ? puntos.map((p, i) => {
      if (!(p.v > 0)) return null
      const antes = i > 0 ? puntos[i - 1].c : null
      const vela = velaCompleta(p, antes)
      const sube = conVelas ? vela.c >= vela.o : (antes == null || p.c >= antes)
      const alto = (p.v / maxVol) * H * VOL_ALTO
      return { k: i, x: x(i), y: H - alto, sube, enCurso: !!p.enCurso }
    }).filter(Boolean) : []
    return {
      escalaY: y, min: lo, max: hi, velas, volumen, promFuera: fuera, compartible,
      path: { c, hoy: tramoHoy, s50: linea('s50'), s200: linea('s200'), bbArriba: linea('bb_arriba'), bbAbajo: linea('bb_abajo'), bandas },
      area: c ? `${c}L${x(conHoy ? n - 2 : n - 1).toFixed(1)},${H}L0,${H}Z` : '',
    }
  }, [puntos, lugares, promedio, ver.s50, ver.s200, ver.bb, ver.vol, conVelas, fibonacci, elliott, precioMano, escalaDePrecio, enLog])
  if (escalaRef) escalaRef.current = { min: compartible[0], max: compartible[1], escalaDePrecio }
  // Las velas y el volumen en píxeles enteros (utils/velasNitidas.js, Nico 09/12:
  // se veían borrosos al lado de TradingView). Se calculan en los píxeles de la
  // pantalla —`ancho` × `alto`, lo que mide el gráfico de verdad— y se vuelven a
  // pasar a la hoja de W × H, que se estira justo a ese tamaño: así cada borde cae
  // en un píxel y todas las velas miden lo mismo.
  // Una figura por color, no una pieza por vela (utils/velasNitidas
  // caminoDeCajas, Nico 10/12: el zoom se sentía trabado). La vela en curso va
  // aparte, más transparente. Las medidas van en píxeles del aparato y `escala`
  // las lleva a la hoja.
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1
  const nitidas = useMemo(() => {
    const sx = ancho / W, sy = alto / H
    if (!(sx > 0) || !(sy > 0)) return { escala: undefined, velas: [], volumen: [] }
    const espacio = ancho / Math.max(lugares - 1, 1)
    const r = pixelesDelAparato(dpr)
    // Siempre en el mismo orden: si dependiera de cómo es la primera vela a la
    // vista, las figuras cambiarían de lugar al moverse y habría que rearmarlas.
    const porColor = (lista, cajasDe) => {
      const grupos = new Map(['sube', 'baja', 'sube-en-curso', 'baja-en-curso'].map(clave => [clave, []]))
      for (const b of lista) grupos.get(`${b.sube ? 'sube' : 'baja'}${b.enCurso ? '-en-curso' : ''}`).push(...cajasDe(b))
      return [...grupos].filter(([, cajas]) => cajas.length).map(([clave, cajas]) => ({
        clave, sube: clave.startsWith('sube'), enCurso: clave.endsWith('en-curso'), d: caminoDeCajas(cajas, { escala: r }),
      }))
    }
    return {
      escala: escalaDelAparato(W, H, ancho, alto, dpr),
      velas: porColor(velas, b => {
        const p = velaEnPixeles({ x: b.x * sx, h: b.yh * sy, l: b.yl * sy, o: b.yo * sy, c: b.yc * sy }, espacio, { dpr })
        return [p.mecha, p.cuerpo]
      }),
      volumen: porColor(volumen, b => [barraEnPixeles({ x: b.x * sx, arriba: b.y * sy, abajo: alto }, espacio, { dpr })]),
    }
  }, [velas, volumen, ancho, alto, lugares, dpr])

  const rsiPath = useMemo(() => {
    let d = '', abierto = false
    puntos.forEach((p, i) => {
      if (p.rsi == null) { abierto = false; return }
      const xx = lugares > 1 ? (i / (lugares - 1)) * W : W / 2
      d += `${abierto ? 'L' : 'M'}${xx.toFixed(1)},${(H_RSI - (p.rsi / 100) * H_RSI).toFixed(1)}`
      abierto = true
    })
    return d
  }, [puntos, lugares])

  // La fuerza de la tendencia, en dos franjas: el ADX como línea (0 abajo, 50
  // arriba) con la de 23, y debajo el Squeeze como barras desde el medio
  // (arriba, verde; abajo, rojo). Juntos en una franja, la línea de 23 caía
  // casi sobre el cero del Squeeze y no se distinguían. El Squeeze está en
  // unidades de precio: sólo importan su lado y su tamaño.
  const fuerza = useMemo(() => {
    const conAdx = puntos.filter(p => p.adx != null)
    const conSq = puntos.filter(p => p.squeeze != null)
    if (!conAdx.length && !conSq.length) return null
    const tope = Math.max(ADX_TOPE, ...conAdx.map(p => p.adx))
    const yAdx = (a) => H_ADX - (a / tope) * H_ADX
    const xx = (i) => (lugares > 1 ? (i / (lugares - 1)) * W : W / 2)
    let d = '', abierto = false
    puntos.forEach((p, i) => {
      if (p.adx == null) { abierto = false; return }
      d += `${abierto ? 'L' : 'M'}${xx(i).toFixed(1)},${yAdx(p.adx).toFixed(1)}`
      abierto = true
    })
    const maxSq = Math.max(...conSq.map(p => Math.abs(p.squeeze)), 0) || 1
    const ancho = Math.max((W / Math.max(lugares, 1)) * 0.7, 1)
    const medio = H_SQUEEZE / 2
    // Una figura por color y siempre en el mismo orden, como las velas (ver
    // `nitidas`): una pieza por día eran otras 250 cosas en cada paso del zoom.
    const porColor = new Map(Object.keys(SQUEEZE).map(clave => [clave, []]))
    puntos.forEach((p, i) => {
      // En 0 no empuja para ningún lado: sin barra (si no, rayitas rojas).
      if (!p.squeeze || !SQUEEZE[p.squeeze_color]) return
      const alto = Math.max((Math.abs(p.squeeze) / maxSq) * (medio * 0.92), 0.5)
      porColor.get(p.squeeze_color).push({ x: xx(i) - ancho / 2, ancho, y: p.squeeze > 0 ? medio - alto : medio, alto })
    })
    const barras = [...porColor].filter(([, cajas]) => cajas.length)
      .map(([clave, cajas]) => ({ clave, color: SQUEEZE[clave], d: caminoDeCajas(cajas, { decimales: 2 }) }))
    return { d, barras, yClave: yAdx(ADX_CLAVE), pctAdx: (a) => (yAdx(a) / H_ADX) * 100 }
  }, [puntos, lugares])

  const pctX = (i) => (lugares > 1 ? (i / (lugares - 1)) * 100 : 50)
  const pctY = (val) => (escalaY(val) / H) * 100
  const desde = puntos[0]?.d
  // En la primera vela de ese día (en diarias y semanales, la del día; en
  // 1H/4H, la primera hora de esa rueda).
  const visibles = lista
    .filter(m => m.fecha >= desde)
    .map(m => ({ ...m, i: primeraVelaDelDia(puntos, m.fecha) }))
    .filter(m => m.i != null && pctY(puntos[m.i].c) >= 0 && pctY(puntos[m.i].c) <= 100)

  // El mouse o el dedo: el punto más cercano en el tiempo.
  function indiceEn(clientX) {
    const r = ref.current?.getBoundingClientRect()
    if (!r || !puntos.length) return null
    const i = Math.round(((clientX - r.left) / r.width) * (lugares - 1))
    // En el aire de la derecha (el futuro) no hay día: ni globo ni medición.
    return i > puntos.length - 1 ? null : Math.max(0, i)
  }
  function mover(clientX) {
    setHover(indiceEn(clientX))
  }
  // Para medir, cualquier punto: el lugar (también en el aire de la derecha,
  // hacia adelante) y el precio a esa altura, no el cierre (Nico, 24/10).
  function lugarEn(clientX) {
    const r = ref.current?.getBoundingClientRect()
    if (!r || !r.width) return null
    return Math.min(lugares - 1, Math.max(0, Math.round(((clientX - r.left) / r.width) * (lugares - 1))))
  }
  // null en la franja de abajo que no es precio (bajo cero, en la escala de
  // siempre): la mira no la rotula y el toque y el pincel no ponen nada ahí.
  function precioEn(clientY) {
    const r = ref.current?.getBoundingClientRect()
    if (!r || !r.height) return null
    return precioALaAltura(min, max, (clientY - r.top) / r.height, escalaDePrecio)
  }
  // Con el imán (Nico, 08/12), el precio va al más cercano de su vela:
  // apertura, cierre, máximo o mínimo (`imantar`, LecturaTecnica).
  function tocarEn(clientX, clientY) {
    const k = lugarEn(clientX), crudo = precioEn(clientY)
    if (k == null || !(crudo > 0)) return false
    onToque(k, imantar ? imantar(k, crudo) : crudo)
    return true
  }
  // Mover y corregir un dibujo ya hecho (Nico, 28/10), como TradingView:
  // agarrado de una punta la corre a ella sola; de cualquier otro lado, lo
  // mueve entero. Mientras se arrastra se ve corrido acá (`agarrado`: { id,
  // que, dk, dp }: cuántos lugares y cuánto precio); al soltar, la ficha lo
  // guarda (onMoverDibujo). Con el mouse, cualquier dibujo tuyo; con el dedo,
  // sólo el elegido (si no, cada deslizar para mover la página agarraría una línea).
  const [agarrado, setAgarrado] = useState(null)
  const vistos = agarrado ? dibujos.map(d => (d.id !== agarrado.id ? d
    : dibujoCorrido(d, agarrado.que, (p) => ({ ...p, k: p.k + agarrado.dk, precio: precioCorrido(p.precio, agarrado.dp, escalaDePrecio) }),
      (x) => precioCorrido(x, agarrado.dp, escalaDePrecio), (x) => precioCorrido(x, agarrado.dp, escalaDePrecio, false)))) : dibujos
  // Tus dibujos en pantalla (CapaDibujos.jsx), como trazos: para saber a cuál
  // se le tocó encima y para el precio de las horizontales en la columna.
  const trazos = trazosDeDibujos(vistos, pctX, pctY, conAviso, escalaDePrecio, { ancho, alto })
  // Lo que se puede elegir tocándolo: tus dibujos y también el Fibonacci y el
  // conteo AUTOMÁTICOS (elegirlos y borrarlos los apaga).
  const elegibles = [...trazos, ...trazosDelFibonacci(fibonacci, puntos, pctX, pctY), ...trazosDelConteo(elliott, puntos, pctX, pctY)]
  // Las banderitas de tus notas y de tu tesis (NotasGrafico.jsx), ya juntadas
  // las que se pisarían. La nota que se está escribiendo, con la suya.
  const notaNueva = trazo?.tipo === 'nota' ? trazo.puntos[0] : null
  const banderitas = banderitasEnVista({
    notas: vistos.filter(d => d.tipo === 'nota'), tesis, pctX, pctY, ancho, alto, elegido,
    provisoria: notaNueva && { ...notaNueva, color: colorDe({ color: colorNuevo }) },
  })
  // Un click (o un toque) sin herramienta, cerca de un dibujo: lo elige (para
  // borrarlo); lejos de todos, suelta el que estaba elegido. Una banderita
  // gana: está encima de todo.
  function dibujoBajo(clientX, clientY, radio) {
    const r = ref.current?.getBoundingClientRect()
    if (!r || !r.width) return null
    const bandera = banderitaEn(banderitas, clientX - r.left, clientY - r.top, radio / 2, elegido)
    if (bandera) return bandera
    if (!elegibles.length) return null
    const px = (t) => ({ id: t.id, ax: (t.x1 / 100) * r.width, ay: (t.y1 / 100) * r.height, bx: (t.x2 / 100) * r.width, by: (t.y2 / 100) * r.height })
    // Una línea cerca gana; si no, la posición que tenga el punto adentro de su caja.
    return dibujoTocado(elegibles.map(px), clientX - r.left, clientY - r.top, radio)
      || posicionBajo(vistos, ((clientX - r.left) / r.width) * 100, ((clientY - r.top) / r.height) * 100, pctX, pctY)
  }
  // El pincel (Nico, 29/10): con la herramienta prendida, apretar y arrastrar
  // dibuja. El trazo se ve mientras se hace (`pincel`: [{ k, precio }], k con
  // decimales para que no quede en escalones) y al soltar se guarda
  // (onPincel). Un punto cada 3 px como mínimo y, si son más de los que se
  // guardan, se toman parejos a lo largo del trazo.
  const [pincel, setPincel] = useState(null)
  const trazoPincel = useRef(null)
  function lugarExacto(clientX) {
    const r = ref.current.getBoundingClientRect()
    return Math.min(lugares - 1, Math.max(0, ((clientX - r.left) / r.width) * (lugares - 1)))
  }
  // Un punto del trazo, o ninguno si cae en la franja sin precio (precioEn):
  // lo que se ve mientras se dibuja es lo que después se guarda.
  const puntoDelPincel = (x, y) => {
    const precio = precioEn(y)
    return precio == null ? [] : [{ k: lugarExacto(x), precio }]
  }
  function empezarPincel(x, y) {
    trazoPincel.current = { x, y, puntos: puntoDelPincel(x, y) }
    setPincel(trazoPincel.current.puntos)
  }
  function seguirPincel(x, y) {
    const t = trazoPincel.current
    if (!t || Math.hypot(x - t.x, y - t.y) < 3) return
    t.x = x; t.y = y
    t.puntos = [...t.puntos, ...puntoDelPincel(x, y)]
    setPincel(t.puntos)
  }
  function terminarPincel() {
    const t = trazoPincel.current
    trazoPincel.current = null
    setPincel(null)
    if (!t || t.puntos.length < 2) return
    let ps = t.puntos
    if (ps.length > PINCEL_MAXIMO) ps = Array.from({ length: PINCEL_MAXIMO }, (_, n) => ps[Math.round((n * (ps.length - 1)) / (PINCEL_MAXIMO - 1))])
    onPincel?.(ps)
  }
  // Qué se agarra apretando en (clientX, clientY): uno de TUS dibujos (el
  // automático no se mueve: es una cuenta) y de dónde. `soloId`: con el dedo, el elegido.
  function agarreEn(clientX, clientY, radio, soloId) {
    if (!onMoverDibujo || onToque || onPincel || onBorrarDibujo) return null
    const id = dibujoBajo(clientX, clientY, radio)
    const d = id && (!soloId || id === soloId) ? dibujos.find(x => x.id === id) : null
    if (!d) return null
    const r = ref.current.getBoundingClientRect()
    let que = 'todo', cerca = radio * 1.5
    for (const [nombre, p] of puntasDe(d)) {
      const dist = Math.hypot((pctX(p.k) / 100) * r.width - (clientX - r.left), (pctY(p.precio) / 100) * r.height - (clientY - r.top))
      if (dist <= cerca) { que = nombre; cerca = dist }
    }
    return { id, que }
  }
  // Lo corrido desde donde se apretó, en lugares y en el eje de la escala
  // (plata en lineal; en log, el logaritmo de cuánto multiplica).
  function corrimiento(g, x0, y0, x, y) {
    const r = ref.current.getBoundingClientRect()
    return { ...g, dk: Math.round(((x - x0) / r.width) * (lugares - 1)), dp: ((y0 - y) / r.height) * largoEnEje(min, max, escalaDePrecio) }
  }
  function soltar(g) {
    setAgarrado(null)
    if (g && (g.dk || g.dp)) onMoverDibujo(g.id, g.que, g.dk, g.dp)
    if (g) onElegir?.(g.id)
  }
  // Con la goma de borrar (Nico, 08/12), tocar un dibujo lo borra en vez de elegirlo.
  function elegirEn(clientX, clientY, radio) {
    if (onBorrarDibujo) {
      const id = dibujoBajo(clientX, clientY, radio)
      if (id) onBorrarDibujo(id)
      return !!id
    }
    if (!onElegir) return false
    const id = dibujoBajo(clientX, clientY, radio)
    if (id || elegido) onElegir(id)
    return !!id
  }
  // El dibujo que está bajo el mouse (sin ninguna herramienta prendida): la
  // manito y la línea un poco más gruesa, como TradingView, para saber que un
  // click lo va a elegir (Nico, 28/10). Con el mismo margen que el click.
  const [sobreDibujo, setSobreDibujo] = useState(null)
  useEffect(() => { if (onToque) setSobreDibujo(null) }, [onToque])
  // Dónde está el mouse, mientras se mide: la cruz con su precio y, con el
  // primer punto puesto, lo que daría la medición hasta ahí.
  const [cursor, setCursor] = useState(null)
  // La cruz se ve con el puntero «Cruz» (el de siempre) y siempre que se está
  // dibujando o midiendo: ahí hace falta la precisión.
  const cruzVisible = puntero === 'cruz' || !!onToque || !!onPincel

  // Balances y dividendos dentro de lo que se ve, con su lugar (Galicia paga
  // todos los meses: en el celular eran doce «D» pisadas).
  // En semanales, el último día de la última semana (`hasta`), no su lunes:
  // un balance del jueves de esta semana también va.
  const hasta = puntos[puntos.length - 1]?.hasta || puntos[puntos.length - 1]?.d
  // Cada dividendo con el anterior (para comparar) y qué parte del precio de
  // ese día fue, si el precio está en su misma moneda (Nico, 29/10).
  const divs = eventos.filter(e => e.tipo === 'dividendo').sort((a, b) => (a.fecha < b.fecha ? -1 : 1))
  const evVisibles = eventos
    .filter(e => e.fecha >= (puntos[0]?.d || '') && e.fecha <= (hasta || ''))
    .map(e => ({ ...e, i: primeraVelaDelDia(puntos, e.fecha) }))
    .filter(e => e.i != null)
    .map(e => {
      if (e.tipo !== 'dividendo') return e
      const k = divs.findIndex(x => x.fecha === e.fecha)
      // El cierre de ese día: en 1H/4H, el de su última vela.
      const c = puntos[indiceDeFecha(puntos, e.fecha)]?.c
      return { ...e, anterior: k > 0 ? divs[k - 1].monto : null,
        rendimiento: e.monto > 0 && c > 0 && e.moneda === moneda ? (e.monto / c) * 100 : null }
    })
  // Una sola fila de marcas sobre las fechas (antes, una por tipo): las que en
  // la pantalla quedarían a menos de MARCA_PX se juntan en UNA, aunque sean un
  // balance y un dividendo; su globo las lista. Si los dividendos se pisarían
  // entre ellos, se ven sólo los balances (dividendosAmontonados).
  const sinDividendos = dividendosAmontonados(evVisibles, pctX, ancho, ancho / Math.max(1, lugaresMinimos - 1))
  const grupos = []
  let actual = null
  for (const e of evVisibles.filter(e => !sinDividendos || e.tipo !== 'dividendo').sort((a, b) => a.i - b.i)) {
    const x = pctX(e.i)
    if (actual && ((x - actual.x0) / 100) * ancho < MARCA_PX) {
      actual.items.push(e)
      actual.x = (actual.x0 + x) / 2
      if (actual.tipo !== e.tipo) actual.tipo = 'mixto'
    } else {
      actual = { clave: `${e.tipo}|${e.fecha}`, tipo: e.tipo, x0: x, x, items: [e] }
      grupos.push(actual)
    }
  }
  const grupoSel = grupos.find(g => g.clave === eventoSel) || null

  // La medición, dibujada: cada punto tocado en su lugar (`k`, que manda la
  // ficha; fuera de lo que se ve, contra el borde) y a la altura de SU precio.
  // Con un solo punto puesto, el otro extremo va siguiendo al mouse.
  const enVista = (p) => p && { x: pctX(Math.min(Math.max(p.k, 0), lugares - 1)), fuera: p.k < 0 || p.k > lugares - 1, precio: p.precio }
  const previa = medicion?.hasta && cursor ? medicion.hasta(cursor.k, cursor.precio) : null
  const mA = enVista(medicion?.a)
  const mB = enVista(medicion?.b || (previa ? cursor : null))
  const mMed = medicion?.m || previa
  const yDe = (precio) => (precio != null ? Math.min(100, Math.max(0, pctY(precio))) : null)
  const precioA = mA?.precio
  const precioB = mB?.precio
  const ph = hover != null ? puntos[hover] : null
  const ultimo = puntos[puntos.length - 1]
  // Los ejes como TradingView (utils/ejesGrafico.js): precios redondos a lo
  // largo de la columna y fechas con el detalle que entra. Uno cada ~44 px como
  // mínimo (antes 56): con 56, un gráfico de 450 px saltaba de pasos de 0,50 a
  // pasos de 1 y la columna quedaba con 4 precios sueltos (Nico, 09/12).
  const ticks = marcasDePrecioEn(min, max, alto, escalaDePrecio, PX_POR_PRECIO)
  // Los precios del costado sin «,00» cuando son redondos («400», no
  // «400,00»); con decimales si el paso los necesita (una cripto de centavos).
  // El último precio y el del mouse siguen con todos sus decimales.
  const enteros = ticks.every(t => Number.isInteger(t))
  const rotuloDePrecio = (t) => (enteros ? t.toLocaleString('es-AR') : fmtPrecio(t, moneda).replace(/^US\$ /, ''))
  // El último precio, con su raya punteada a lo ancho: verde si sube, rojo si
  // baja, gris si igual (con velas, contra la apertura de la vela: tecnico.haciaDondeVa).
  const va = haciaDondeVa(puntos, conVelas)
  const colorDelDia = va > 0 ? v('rendi-pos') : va < 0 ? v('rendi-neg') : COLOR.precio
  const meses = (cada ? marcasDeHoras : marcasDeFechas)(puntos, (ancho * puntos.length) / Math.max(lugares, 1))
  // Los rótulos del eje se esconden si chocan con la etiqueta del último precio
  // o con la de tu precio (que pesan más).
  const promVisible = promedio != null && !promFuera
  const promCerca = promVisible && ultimo && Math.abs(pctY(promedio) - pctY(ultimo.c)) < 9
  // El ancho de la columna de precios (ver `lugarDePrecios`): lo más largo que
  // puede escribirse en ella con lo que se ve — los extremos de la escala (el
  // precio del mouse queda adentro), el último precio, los rótulos y tus líneas
  // (con la campanita, 12 px más).
  const sinMoneda = (x) => fmtPrecio(x, moneda).replace(/^US\$ /, '')
  const conCampana = vistos.some(d => conAviso.includes(d.id))
  // El precio más alto y el más bajo de lo que se ve, marcados en su vela.
  const extremos = extremosVisibles(puntos, conVelas)
  const lugar = lugarDePrecios(
    [sinMoneda(max), sinMoneda(min), ultimo && sinMoneda(ultimo.c), ...ticks.map(rotuloDePrecio)],
    [promVisible && LUGAR_TU_PRECIO, promFuera && LUGAR_TU_PRECIO_FUERA,
      conCampana && lugarDePrecios([sinMoneda(max), sinMoneda(min)]) + 12],
  )
  const cerca = (val) => (ultimo && Math.abs(pctY(val) - pctY(ultimo.c)) < 7)
    || (promVisible && !promCerca && Math.abs(pctY(val) - pctY(promedio)) < 7)
  // RSI, ADX y Squeeze: los del último día guardado. Una vela viva no los trae
  // (sumarVelaDeHoy), y sin esto los carteles de la derecha desaparecían
  // durante toda la rueda (auditoría 30/10).
  const ultimoInd = ultimo?.vivo ? [...puntos].reverse().find(p => !p.vivo) : ultimo
  const rsiCerca = (nivel) => ultimoInd?.rsi != null && Math.abs(nivel - ultimoInd.rsi) < 12
  const verRsi = ver.rsi !== false
  const verAdx = !!fuerza && ver.fuerza !== false

  return (
    <div data-lugar-precios={lugar} style={{ '--precios': `${lugar}px` }}>
      <div className="relative">
        {/* Área del gráfico: deja libre la columna de la derecha para los precios. */}
        {/* Con la escala vertical a mano, lo que queda fuera se recorta (como en
            TradingView); en automático no hace falta y el punto del último
            precio puede asomar sobre el borde. */}
        {/* Siempre ampliado (Nico, 24/10). En el celular, un alto que deja ver
            la barra y el RSI sin comerse la pantalla; en compu, el de antes con «Agrandar». */}
        <div ref={ref} data-area-grafico="grafico" style={altoDelArea(grande, altoFijo).style} className={`relative mr-[var(--precios)] ${altoDelArea(grande, altoFijo).className} select-none ${sinPagina ? 'touch-none' : 'touch-pan-y'} ${agarrado ? 'cursor-grabbing' : sobreDibujo ? 'cursor-pointer' : CLASE_PUNTERO[cruzVisible ? 'cruz' : puntero] || 'cursor-default'} ${precioMano ? 'overflow-hidden' : ''}`}
          onMouseDown={e => {
            if (e.button != null && e.button !== 0) return
            // Arrastrar el gráfico no es seleccionar la página (Safari, 10/12:
            // salía del gráfico y pintaba todo de azul). Ver utils/sinSeleccion.js.
            if (!esEditable(e.target)) cortarSeleccion()
            if (onPincel) { arrastre.current = { pincel: true }; empezarPincel(e.clientX, e.clientY); return }
            arrastre.current = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, agarre: agarreEn(e.clientX, e.clientY, 8) }
          }}
          onMouseUp={e => {
            // Un click sin arrastrar, en el modo medir, marca ese día. Sólo el
            // botón izquierdo: el derecho termina un conteo (onContextMenu).
            const a = arrastre.current
            arrastre.current = null
            if (e.button != null && e.button !== 0) return
            if (a?.pincel) { terminarPincel(); return }
            if (a?.movido) { soltar(a.ultimo); return }
            if (!a || Date.now() - ultimoDedo.current < 800) return
            if (Math.abs(e.clientX - a.x0) >= 5 || Math.abs(e.clientY - a.y0) >= 5) return
            if (onToque) tocarEn(e.clientX, e.clientY)
            else elegirEn(e.clientX, e.clientY, 8)
          }}
          onMouseMove={e => {
            const a = arrastre.current
            if (a?.pincel) { seguirPincel(e.clientX, e.clientY); mover(e.clientX); return }
            if (a?.agarre) {
              // Arrastrando un dibujo tuyo: el gráfico queda quieto.
              if (!a.movido && Math.abs(e.clientX - a.x0) < 5 && Math.abs(e.clientY - a.y0) < 5) return
              a.movido = true
              a.ultimo = corrimiento(a.agarre, a.x0, a.y0, e.clientX, e.clientY)
              setAgarrado(a.ultimo)
              mover(e.clientX)
              return
            }
            if (a) {
              const r = ref.current.getBoundingClientRect()
              const paso = pasosDelArrastre(e.clientX - a.x, r.width, lugares)
              if (onMover && paso) { onMover(paso.frac); a.x += paso.px }
              // También para arriba y para abajo, hasta donde quieras aunque no
              // haya precios ahí, como TradingView (Nico, 29/10). Arrastrar en
              // vertical deja el precio «a mano» (vuelve con «Auto» o
              // doble click en los precios); en automático hace falta moverse
              // 12 px para arriba o abajo, así un arrastre de costado con el
              // pulso torcido no lo saca de automático.
              const fy = (e.clientY - a.y) / r.height
              if ((precioMano || a.vertical || Math.abs(e.clientY - a.y0) >= 12) && Math.abs(fy) >= 0.005) {
                a.vertical = true
                setPrecioMano(correrAMano(precioMano || empezarAMano([min, max], compartible), fy, escalaDePrecio)); a.y = e.clientY
              }
            }
            mover(e.clientX)
            // La cruz del mouse, siempre (como TradingView): su precio en la
            // columna y su día en la fila de fechas.
            // Con el imán y una herramienta, la cruz ya va al precio donde caería el toque.
            const kCursor = lugarEn(e.clientX), precioCursor = precioEn(e.clientY)
            const rc = ref.current.getBoundingClientRect()
            setCursor({ k: kCursor, precio: imantar && onToque && precioCursor > 0 ? imantar(kCursor, precioCursor) : precioCursor,
              x: rc.width ? ((e.clientX - rc.left) / rc.width) * 100 : null })
            if (!onToque && onElegir && !onPincel) setSobreDibujo(a ? null : dibujoBajo(e.clientX, e.clientY, 8))
          }}
          onMouseLeave={() => {
            // Sacar el mouse del gráfico arrastrando un dibujo es soltarlo ahí.
            if (arrastre.current?.pincel) terminarPincel()
            else if (arrastre.current?.movido) soltar(arrastre.current.ultimo)
            setHover(null); setCursor(null); setSobreDibujo(null); arrastre.current = null
          }}
          onDoubleClick={() => { onTerminar?.() }}
          onContextMenu={e => { if (onToque && onTerminar?.()) e.preventDefault(); else if (onToque) e.preventDefault() }}
          onTouchStart={e => {
            const t = e.touches[0]
            // Tocar de nuevo frena lo que seguía andando del deslizamiento anterior.
            frenar()
            // Dos dedos: pellizcar acerca o aleja, como la ruedita (Nico, 28/10).
            if (e.touches.length >= 2) {
              // Un segundo dedo a mitad de un trazo: era para acercar, el trazo no va.
              setAgarrado(null); trazoPincel.current = null; setPincel(null)
              dedo.current = { pellizco: distanciaDedos(e.touches), quieto: false }
              return
            }
            if (onPincel) {
              dedo.current = { pincel: true, quieto: false }
              empezarPincel(t.clientX, t.clientY)
              return
            }
            dedo.current = { x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY, quieto: true, t0: Date.now(),
              xa: t.clientX, ya: t.clientY, modo: null, agarre: elegido ? agarreEn(t.clientX, t.clientY, 16, elegido) : null,
              muestras: [{ x: t.clientX, t: e.timeStamp }] }
            mover(t.clientX)
          }}
          onTouchMove={e => {
            const t = e.touches[0], d = dedo.current
            if (d?.pellizco && e.touches.length >= 2) {
              // Abrir los dedos acerca (menos días), cerrarlos aleja; con el
              // último día quieto, como la ruedita. Lo que no alcanza para
              // mover un día se junta para el próximo movimiento.
              const ahora = distanciaDedos(e.touches)
              if (ahora > 0 && onZoom?.(d.pellizco / ahora, 1)) d.pellizco = ahora
              return
            }
            if (d?.pincel) { seguirPincel(t.clientX, t.clientY); return }
            if (d?.agarre) {
              d.x = t.clientX
              d.y = t.clientY
              if (!d.movido && Math.abs(t.clientX - d.x0) <= 6 && Math.abs(t.clientY - d.y0) <= 6) return
              d.movido = true
              d.quieto = false
              d.ultimo = corrimiento(d.agarre, d.x0, d.y0, t.clientX, t.clientY)
              setAgarrado(d.ultimo)
              return
            }
            if (d) {
              d.x = t.clientX
              d.y = t.clientY
              const dx = t.clientX - d.x0, dy = t.clientY - d.y0
              if (Math.abs(dx) > 10 || Math.abs(dy) > 10) d.quieto = false
              // Con un dedo, como TradingView (Nico, 29/10: «deslizá para
              // moverte»): deslizar de costado lleva el gráfico para atrás o
              // para adelante en el tiempo; mantener apretado (MANTENER_MS) y
              // después deslizar pasea el globo con los datos de cada día; para
              // arriba o abajo se mueve la página (touch-pan-y). Se decide con
              // el primer movimiento y no cambia hasta levantar el dedo.
              // Sin página atrás (`sinPagina`) no hay página que mover: el dedo
              // arrastra el gráfico para cualquier lado, como el mouse. Si el
              // primer movimiento es más de costado que vertical, sólo el
              // tiempo y la escala de precios sigue en automático; si es más
              // vertical, también el precio (queda «a mano» hasta «Auto»).
              // El corte va en 45°, no antes: el pulgar desliza inclinado (30°
              // o 40° es lo normal) y con el corte en 27° eso congelaba la
              // escala; al acercar después a lo reciente, las velas quedaban
              // apretadas en un tercio del gráfico (la captura de Nico, 10/12:
              // NFLX de 2025 a 2026 con la escala de «Todo», de 0 a 160).
              if (!d.modo && !d.quieto) {
                d.modo = Date.now() - d.t0 >= MANTENER_MS ? 'mira' : (sinPagina || Math.abs(dx) > Math.abs(dy)) ? 'arrastre' : 'pagina'
                if (d.modo === 'mira') setMiraDedo(true)
                d.conPrecio = d.modo === 'arrastre' && sinPagina && (!!precioMano || Math.abs(dy) > Math.abs(dx))
              }
              if (d.modo === 'arrastre') {
                setHover(null)
                const r = ref.current.getBoundingClientRect()
                const paso = pasosDelArrastre(t.clientX - d.xa, r.width, lugares)
                if (onMover && paso) { onMover(paso.frac); d.xa += paso.px }
                const fy = (t.clientY - d.ya) / r.height
                if (d.conPrecio && Math.abs(fy) >= 0.005) {
                  setPrecioMano(correrAMano(precioMano || empezarAMano([min, max], compartible), fy, escalaDePrecio)); d.ya = t.clientY
                }
                d.muestras.push({ x: t.clientX, t: e.timeStamp })
                if (d.muestras.length > 12) d.muestras.shift()
                return
              }
              if (d.modo === 'pagina') { setHover(null); return }
            }
            mover(t.clientX)
          }}
          onTouchEnd={e => {
            // Un toque quieto (sin deslizar) en el modo medir marca ese punto.
            const d = dedo.current
            dedo.current = null
            setHover(null); setMiraDedo(false)
            if (d?.pincel) {
              terminarPincel()
              ultimoDedo.current = Date.now()
              if (e.cancelable) e.preventDefault()
            } else if (d?.movido) {
              soltar(d.ultimo)
              ultimoDedo.current = Date.now()
              if (e.cancelable) e.preventDefault()
            } else if (d?.quieto && onToque && tocarEn(d.x, d.y)) {
              ultimoDedo.current = Date.now()
              if (e.cancelable) e.preventDefault()
            } else if (d?.quieto && !onToque && elegirEn(d.x, d.y, 16)) {
              // Con el dedo hace falta más margen para acertarle a una línea.
              ultimoDedo.current = Date.now()
              if (e.cancelable) e.preventDefault()
            } else if (d?.modo === 'arrastre' && onMover) {
              // Soltaste deslizando rápido: sigue andando y se frena solo.
              const v = velocidadAlSoltar(d.muestras, e.timeStamp)
              if (Math.abs(v) >= INERCIA.minima) seguirAndando(v)
            }
          }}
          role="img" aria-label={`Precio con su promedio de 200 y de 50 días. ${ultimo?.enCurso ? 'Precio de hoy, en curso' : 'Último cierre'} ${fmtPrecio(ultimo?.c, moneda)}.${extremos ? ` Lo más alto que se ve, ${fmtPrecio(extremos.alto.precio, moneda)}; lo más bajo, ${fmtPrecio(extremos.bajo.precio, moneda)}.` : ''}${enLog ? ' En escala logarítmica.' : ''}`}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 w-full h-full" aria-hidden="true">
            <defs>
              <linearGradient id={`area-${gid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" style={{ stopColor: COLOR.precio, stopOpacity: 0.12 }} />
                <stop offset="100%" style={{ stopColor: COLOR.precio, stopOpacity: 0 }} />
              </linearGradient>
            </defs>
            {/* La grilla: lisa y suave, a la altura de los precios del costado
                (como TradingView; antes, punteada y más marcada) y, desde el
                10/12/2026, también parada en cada fecha de abajo: juntas forman
                los cuadros del fondo de TradingView (Nico, «estos rectángulos
                que tiene TV de fondo»). La imagen de Compartir pinta la misma
                (utils/shareCard.js). */}
            {ticks.map((t, k) => (
              <line key={k} data-grilla="precio" x1="0" x2={W} y1={escalaY(t)} y2={escalaY(t)} stroke={v('chart-grid')} strokeWidth="1"
                strokeOpacity="0.55" vectorEffect="non-scaling-stroke" />
            ))}
            {meses.map(m => (
              <line key={`f${m.i}`} data-grilla="fecha" x1={(pctX(m.i) / 100) * W} x2={(pctX(m.i) / 100) * W} y1="0" y2={H} stroke={v('chart-grid')} strokeWidth="1"
                strokeOpacity="0.55" vectorEffect="non-scaling-stroke" />
            ))}
            {!conVelas && <path d={area} fill={`url(#area-${gid})`} />}
            {nitidas.volumen.length > 0 && (
              <g data-volumen="" transform={nitidas.escala} shapeRendering="crispEdges">
                {nitidas.volumen.map(g => (
                  <path key={g.clave} d={g.d} data-sube={g.sube ? '' : undefined}
                    fill={g.sube ? v('rendi-pos-fill') : v('rendi-neg-fill')} fillOpacity={g.enCurso ? 0.1 : 0.2} />
                ))}
              </g>
            )}
            {ver.bb && (
              <>
                {/* Más livianas (Nico, 29/10): eran lo que más pesaba en la vista. */}
                <path d={path.bandas} fill={COLOR.bandas} fillOpacity="0.045" stroke="none" />
                <path d={path.bbArriba} fill="none" stroke={COLOR.bandas} strokeWidth={GROSOR.bandas} strokeOpacity="0.75" vectorEffect="non-scaling-stroke" />
                <path d={path.bbAbajo} fill="none" stroke={COLOR.bandas} strokeWidth={GROSOR.bandas} strokeOpacity="0.75" vectorEffect="non-scaling-stroke" />
              </>
            )}
            {/* Finitos, como TradingView (utils/velasNitidas GROSOR): el de 200
                era de 2,5 px y se veía como un marcador (Nico, 09/12). */}
            {ver.s200 && <path d={path.s200} fill="none" stroke={COLOR.media200} strokeWidth={GROSOR.s200} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
            {ver.s50 && <path d={path.s50} fill="none" stroke={COLOR.media50} strokeWidth={GROSOR.s50} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
            {promedio != null && !promFuera && (
              <line x1="0" x2={W} y1={escalaY(promedio)} y2={escalaY(promedio)} stroke={COLOR.promedio}
                strokeWidth="1.3" strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />
            )}
            {conVelas ? (
              // La vela de hoy mientras se mueve, más transparente: todavía no es una vela cerrada.
              // La mecha también es un rectángulo: una raya de 1 px se suaviza aunque caiga justo.
              <g data-velas="" transform={nitidas.escala} shapeRendering="crispEdges">
                {nitidas.velas.map(g => (
                  <path key={g.clave} d={g.d} data-sube={g.sube ? '' : undefined} data-en-curso={g.enCurso ? '' : undefined}
                    fill={g.sube ? v('rendi-pos-fill') : v('rendi-neg-fill')} opacity={g.enCurso ? 0.55 : undefined} />
                ))}
              </g>
            ) : (
              <>
                <path d={path.c} fill="none" stroke={COLOR.precio} strokeWidth={GROSOR.precio} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                {path.hoy && <path d={path.hoy} data-tramo-hoy="" fill="none" stroke={COLOR.precio} strokeWidth={GROSOR.precio} strokeDasharray="3 3" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
              </>
            )}
            {/* La raya del balance o dividendo que se está mirando (antes iba
                una por cada balance, siempre: ensuciaba el gráfico). */}
            {grupos.filter(g => g === grupoSel).flatMap(g => g.items.map(e => (
              <line key={`e${e.tipo}${e.fecha}`} x1={(pctX(e.i) / 100) * W} x2={(pctX(e.i) / 100) * W} y1="0" y2={H}
                stroke={e.tipo === 'balance' ? COLOR.balance : COLOR.dividendo}
                strokeOpacity={g === grupoSel ? 0.9 : 0.3} strokeWidth="1" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
            )))}
            {mA && mB && (
              <>
                <rect x={(Math.min(mA.x, mB.x) / 100) * W} width={(Math.abs(mB.x - mA.x) / 100) * W} y="0" height={H}
                  fill={COLOR.medir} fillOpacity="0.08" />
                <line x1={(mA.x / 100) * W} y1={(yDe(precioA) / 100) * H} x2={(mB.x / 100) * W} y2={(yDe(precioB) / 100) * H}
                  stroke={COLOR.medir} strokeWidth="1.4" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
              </>
            )}
          </svg>

          <CapaFibonacci fib={fibonacci} puntos={puntos} pctX={pctX} pctY={pctY} precio={(x) => fmtPrecio(x, moneda)}
            marcado={sobreDibujo === ID_FIB_AUTO || elegido === ID_FIB_AUTO} />
          <CapaElliott elliott={elliott} puntos={puntos} pctX={pctX} pctY={pctY} precio={(x) => fmtPrecio(x, moneda)}
            marcado={sobreDibujo === ID_ELL_AUTO || elegido === ID_ELL_AUTO} />
          {/* Tus dibujos, y lo que se está dibujando (hasta el mouse). */}
          <CapaDibujos dibujos={pincel ? [...vistos, { id: '__pincel__', tipo: tipoDeTrazo === 'resaltador' ? 'resaltador' : 'pincel', puntos: pincel, ...(colorNuevo ? { color: colorNuevo } : {}) }] : vistos} extendidos={conAviso} colorNuevo={colorNuevo} resultados={agarrado ? {} : resultados} elegido={elegido} resaltado={agarrado?.id || sobreDibujo} trazo={notaNueva ? null : trazo} cursor={onToque && !notaNueva ? cursor : null}
            pctX={pctX} pctY={pctY} precio={(x) => fmtPrecio(x, moneda)} escalaDePrecio={escalaDePrecio} medidas={{ ancho, alto }} completar={completar} />
          {/* Tus notas y tu tesis: banderitas (sin línea). */}
          <Banderitas grupos={banderitas} elegido={elegido} resaltado={agarrado?.id || sobreDibujo} ancho={ancho} />
          {/* Marcas y el punto del mouse van en HTML: un círculo dentro de un
              SVG estirado (preserveAspectRatio=none) se deformaría en óvalo. */}
          {visibles.map((m, k) => (
            <span key={k} title={`${m.tipo === 'compra' ? 'Compraste' : 'Vendiste'} el ${fechaCorta(m.fecha)}`}
              className={`absolute w-3 h-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg-1 shadow-sm ${m.tipo === 'compra' ? 'bg-rendi-pos-fill' : 'bg-rendi-neg-fill'}`}
              style={{ left: `${pctX(m.i)}%`, top: `${pctY(puntos[m.i].c)}%` }} />
          ))}
          {/* El punto donde termina la línea. Con velas, no (Nico, 02/11): la
              vela ya muestra el precio y el punto le tapaba la mecha. */}
          {ultimo && tipo !== 'velas' && (
            <span aria-hidden="true" className="absolute w-2 h-2 -translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{ left: `${pctX(puntos.length - 1)}%`, top: `${pctY(ultimo.c)}%`, background: COLOR.precio }} />
          )}
          {/* El precio más alto y el más bajo de lo que se ve (Nico, 10/12, como
              TradingView): al lado de su vela, con una rayita, hacia el centro
              del gráfico para no salirse por los bordes. Con el precio a mano,
              si quedó afuera de lo que se ve, no va. */}
          {extremos && [['alto', extremos.alto], ['bajo', extremos.bajo]].map(([lado, e]) => {
            const top = pctY(e.precio), left = pctX(e.k)
            if (!(top >= 0 && top <= 100)) return null
            const haciaIzquierda = left > 50
            return (
              <span key={lado} data-extremo={lado} aria-hidden="true"
                className={`pointer-events-none absolute flex items-center gap-1 -translate-y-1/2 text-[11px] leading-none tabular text-ink-1 whitespace-nowrap ${haciaIzquierda ? '-translate-x-full flex-row-reverse pr-0.5' : 'pl-0.5'}`}
                style={{ left: `${left}%`, top: `${top}%`, textShadow: `0 0 3px ${v('grafico-fondo')}, 0 0 3px ${v('grafico-fondo')}` }}>
                <span className="w-2.5 h-px bg-ink-2" />
                {sinMoneda(e.precio)}
              </span>
            )
          })}
          {[[mA, precioA], [mB, precioB]].map(([l, precio], k) => l && !l.fuera && precio != null && (
            <span key={`m${k}`} aria-hidden="true" className="pointer-events-none absolute w-3 h-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg-1"
              style={{ left: `${l.x}%`, top: `${yDe(precio)}%`, background: COLOR.medir }} />
          ))}
          {mA && mB && mMed && mMed.diferencia !== 0 && (
            <span aria-hidden="true" data-rotulo={PRIORIDAD.medicion}
              className={`pointer-events-none absolute z-10 top-1 rounded border border-rendi-accent/40 bg-bg-raised/95 px-2 py-1 text-[12px] font-semibold tabular whitespace-nowrap shadow-sm ${(mA.x + mB.x) / 2 > 60 ? '-translate-x-full' : (mA.x + mB.x) / 2 < 40 ? '' : '-translate-x-1/2'} ${mMed.pct >= 0 ? 'text-rendi-pos' : 'text-rendi-neg'}`}
              style={{ left: `${(mA.x + mB.x) / 2}%` }}>
              {cada ? textoMedicionPorHora(mMed, cada) : textoMedicion(mMed)}
            </span>
          )}
          {/* Midiendo: la cruz del mouse, como en TradingView (la vertical, sólo
              en el aire de la derecha: sobre los días ya está la del globo). */}
          {ultimo && pctY(ultimo.c) >= 0 && pctY(ultimo.c) <= 100 && (
            <div aria-hidden="true" data-raya-ultimo="" className="pointer-events-none absolute inset-x-0 h-0 border-t border-dashed"
              style={{ top: `${pctY(ultimo.c)}%`, borderColor: colorDelDia, opacity: 0.55 }} />
          )}
          {cursor?.precio != null && cruzVisible && (
            <>
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 h-0 border-t border-dashed border-ink-2/70" style={{ top: `${yDe(cursor.precio)}%` }} />
              {hover == null && <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-ink-2/50" style={{ left: `${pctX(cursor.k)}%` }} />}
            </>
          )}
          {/* El puntero «Punto» (Nico, 08/12): un punto chico donde está el mouse, sin la cruz. */}
          {cursor?.precio != null && !cruzVisible && puntero === 'punto' && cursor.x != null && (
            <span aria-hidden="true" data-puntero="punto" className="pointer-events-none absolute w-1.5 h-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink-0"
              style={{ left: `${cursor.x}%`, top: `${yDe(cursor.precio)}%` }} />
          )}
          {ph && (
            <>
              <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-ink-2/50" style={{ left: `${pctX(hover)}%` }} />
              <span aria-hidden="true" className="pointer-events-none absolute w-2.5 h-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg-1"
                style={{ left: `${pctX(hover)}%`, top: `${pctY(ph.c)}%`, background: COLOR.precio }} />
              {/* El globo va pegado al punto que se mira (abajo a la derecha;
                  del otro lado si no entra), chico y de un renglón por dato:
                  arriba y fijo tapaba casi todo el gráfico (Nico, 22/10). Se
                  puede ocultar como un indicador más (Nico, 28/10: «hay veces
                  que es muy molesto»): queda la raya y el punto del día. */}
              {ver.globo !== false && (
              <div ref={globoRef} data-globo="" className={`pointer-events-none absolute z-10 rounded border border-line-2 bg-bg-raised/95 px-2 py-1.5 text-[11px] leading-tight shadow-sm tabular whitespace-nowrap ${pctY(ph.c) > 55 ? '-translate-y-[calc(100%+12px)]' : 'translate-y-3'}`}
                style={{ left: `${ladoGlobo(pctX(hover), ref.current?.clientWidth, anchoGlobo)}px`, top: `${pctY(ph.c)}%` }}>
                <div className="flex items-baseline gap-2">
                  <span className="text-ink-0 font-semibold text-[12px]">{fmtPrecio(ph.c, moneda)}</span>
                  <span className="text-ink-2">{ph.semana ? `semana del ${fechaCorta(ph.d)}` : cada ? fechaHoraCorta(ph.t) : fechaCorta(ph.d)}{ph.enCurso ? ' · en curso' : ph.hoy ? ' · hoy' : ''}</span>
                </div>
                {conVelas && (() => {
                  const vela = velaCompleta(ph, hover > 0 ? puntos[hover - 1].c : null)
                  return (
                    <>
                      <div className="text-ink-2 mt-0.5">
                        Ap. <span className="text-ink-1">{fmtPrecio(vela.o, moneda).replace(/^US\$ |^\$ /, '')}</span>
                        {' · '}Máx. <span className="text-ink-1">{fmtPrecio(vela.h, moneda).replace(/^US\$ |^\$ /, '')}</span>
                        {' · '}Mín. <span className="text-ink-1">{fmtPrecio(vela.l, moneda).replace(/^US\$ |^\$ /, '')}</span>
                      </div>
                    </>
                  )
                })()}
                <div className="flex gap-2.5 mt-0.5">
                  {ph.s200 != null && <Fila color={COLOR.media200} k="200" v={fmtPrecio(ph.s200, moneda).replace(/^US\$ |^\$ /, '')} />}
                  {ph.s50 != null && <Fila color={COLOR.media50} k="50" v={fmtPrecio(ph.s50, moneda).replace(/^US\$ |^\$ /, '')} />}
                  {ver.vol && ph.v > 0 && <Fila k="Vol." v={fmtVolumen(ph.v)} />}
                </div>
                {ver.bb && ph.bb_arriba != null && (
                  <div className="flex gap-2.5 mt-0.5">
                    {/* La de abajo puede dar negativa después de un salto brusco: un
                        precio bajo cero no existe, se dice «menos de 0». */}
                    <Fila color={COLOR.bandas} k="Bandas" v={`${ph.bb_abajo < 0 ? 'menos de 0' : fmtPrecio(ph.bb_abajo, moneda).replace(/^US\$ |^\$ /, '')} – ${fmtPrecio(ph.bb_arriba, moneda).replace(/^US\$ |^\$ /, '')}`} />
                  </div>
                )}
                {/* RSI y ADX en su propio renglón: en uno solo el globo no
                    entraba en un celular. */}
                {((verRsi && ph.rsi != null) || (verAdx && ph.adx != null)) && (
                  <div className="flex gap-2.5 mt-0.5">
                    {verRsi && ph.rsi != null && <Fila k="RSI" v={Math.round(ph.rsi)} />}
                    {verAdx && ph.adx != null && <Fila k="ADX" v={fmtAdx(ph.adx)} />}
                  </div>
                )}
                {visibles.filter(m => m.i === hover).map(m => (
                  <div key={m.tipo} className={`mt-0.5 font-medium ${m.tipo === 'compra' ? 'text-rendi-pos' : 'text-rendi-neg'}`}>
                    {m.tipo === 'compra' ? 'Compraste' : 'Vendiste'} {ph.semana ? 'esta semana' : cada ? 'ese día' : 'este día'}
                  </div>
                ))}
              </div>
              )}
            </>
          )}
        </div>

        {/* Los indicadores, arriba a la izquierda (como TradingView): afuera del
            área que escucha el mouse, para que tocar un ojito no sea tocar el gráfico. */}
        {/* Al lado, la fila de precios de la vela (FilaDeLaVela, como TradingView). */}
        {(() => {
          const i = hover ?? puntos.length - 1
          // Su lugar: esta caja (left-1 y, a la derecha, la columna de precios
          // más 4: el ancho del área menos 8) y, si hay leyenda, menos su botón.
          const lugarDeLaFila = ancho - 8 - (leyenda ? LUGAR_DEL_BOTON : 0)
          const fila = <FilaDeLaVela p={puntos[i]} antes={i > 0 ? puntos[i - 1].c : null} conVelas={conVelas} moneda={moneda} ver={ver} mirando={hover != null}
            angosto={ancho > 0 && ancho < ANCHO_ANGOSTO} lugar={lugarDeLaFila} />
          return (
            <div className="absolute left-1 top-1 right-[calc(var(--precios)_+_4px)] z-20 pointer-events-none">
              {leyenda ? cloneElement(leyenda, { anchoDisponible: ancho + lugar, altoDisponible: alto, plegada: !!onToque, junto: fila }) : fila}
            </div>
          )
        })()}
        {/* La barrita de tus herramientas favoritas (BarraFavoritas), abajo en el
            medio del gráfico de precio: arriba están los indicadores. */}
        {flotante && <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%_-_var(--precios)_-_12px)] overflow-x-auto">{flotante}</div>}
        {/* Columna de precios: la grilla, tu precio y el último precio. Se
            arrastra para estirar el gráfico en vertical (ver ejesGrafico.js). */}
        <div data-columna-precios="" className="absolute inset-y-0 right-0 w-[calc(var(--precios)_-_4px)] cursor-ns-resize touch-none select-none"
          title="Arrastrá hacia arriba o hacia abajo para estirar o achicar el gráfico. Doble click: vuelve a la escala automática."
          onPointerDown={e => { e.currentTarget.setPointerCapture?.(e.pointerId); cortarSeleccion(); ejeY.current = { y: e.clientY, ...(precioMano || empezarAMano([min, max], compartible)) } }}
          onPointerMove={e => {
            const t = ejeY.current
            if (!t) return
            // Lo arrastrado más allá del tope no se guarda (ver arrastreDentroDelTope).
            const dy = arrastreDentroDelTope(e.clientY - t.y)
            t.y = e.clientY - dy
            setPrecioMano(estirarAMano(t, dy, escalaDePrecio))
          }}
          onPointerUp={() => { ejeY.current = null }} onPointerCancel={() => { ejeY.current = null }}
          onDoubleClick={() => setPrecioMano(null)}>
          {ticks.map((t, k) => !cerca(t) && (
            <span key={k} className="absolute left-1.5 -translate-y-1/2 text-[11px] text-ink-2 tabular whitespace-nowrap"
              style={{ top: `${pctY(t)}%` }}>{rotuloDePrecio(t)}</span>
          ))}
          {promVisible && !promCerca && pctY(promedio) >= 0 && pctY(promedio) <= 100 && (
            <span className="absolute left-0 -translate-y-1/2 rounded border border-dashed border-ink-3 bg-bg-1 px-1 text-[10.5px] text-ink-1 tabular whitespace-nowrap"
              style={{ top: `${pctY(promedio)}%` }}>Tu precio</span>
          )}
          {promFuera && (
            <span className={`absolute left-0 rounded border border-dashed border-ink-3 bg-bg-1 px-1 text-[10.5px] text-ink-1 tabular whitespace-nowrap ${promFuera === 'abajo' ? 'bottom-0' : 'top-0'}`}
              title={`Tu precio: ${fmtPrecio(promedio, moneda)}, fuera de este gráfico`}>
              {promFuera === 'abajo' ? '↓' : '↑'} Tu precio
            </span>
          )}
          {ultimo && pctY(ultimo.c) >= 0 && pctY(ultimo.c) <= 100 && (
            // Con el contador, el cartel crece hacia abajo: se corre media fila
            // de precio (10,5 px, lo que mide la fila sola) y no medio cartel,
            // así el precio sigue a la altura de su raya.
            // A todo el ancho de la columna, como TradingView (Nico, 09/12); las
            // otras etiquetas de la columna (tus líneas, la del mouse), igual.
            <span data-ultimo="" className={`absolute left-0 right-1 flex flex-col rounded-sm text-[11px] font-semibold tabular whitespace-nowrap ${cuenta ? '-translate-y-[10.5px]' : '-translate-y-1/2'}`}
              style={{ top: `${pctY(ultimo.c)}%`, background: colorDelDia, color: v('bg-0') }}>
              <span className="px-1.5 py-0.5">{fmtPrecio(ultimo.c, moneda).replace(/^US\$ /, '')}</span>
              {cuenta && <CuentaRegresiva {...cuenta} />}
            </span>
          )}
          {trazos.filter(t => t.tipo === 'horizontal' && t.y1 >= 0 && t.y1 <= 100).map(t => (
            <span key={t.id} data-aviso={conAviso.includes(t.id) ? '' : undefined}
              className="absolute left-0 right-1 -translate-y-1/2 inline-flex items-center gap-0.5 rounded-sm px-1.5 py-0.5 text-[11px] font-semibold tabular whitespace-nowrap"
              style={{ top: `${t.y1}%`, background: t.color || COLOR.dibujo, color: v('bg-0') }}>
              {conAviso.includes(t.id) && <Bell size={10} strokeWidth={2.5} aria-label="Con aviso" />}
              {fmtPrecio(t.precio, moneda).replace(/^US\$ /, '')}
            </span>
          ))}
          {/* Tu línea de tendencia o tu canal con aviso (Nico, 29/10): en la
              columna, con la campanita, dónde está hoy (en la última vela, la
              que mira el aviso; no en el borde derecho, que es el futuro). */}
          {vistos.filter(d => d.tipo !== 'horizontal' && conAviso.includes(d.id))
            .flatMap(d => preciosAlBorde(d, puntos.length - 1).map((p, k) => ({ key: `${d.id}-${k}`, p, color: colorDe(d) })))
            .filter(t => t.p > 0 && pctY(t.p) >= 0 && pctY(t.p) <= 100).map(t => (
              <span key={t.key} data-aviso="" className="absolute left-0 right-1 -translate-y-1/2 inline-flex items-center gap-0.5 rounded-sm px-1.5 py-0.5 text-[11px] font-semibold tabular whitespace-nowrap"
                style={{ top: `${pctY(t.p)}%`, background: t.color, color: v('bg-0') }}>
                <Bell size={10} strokeWidth={2.5} aria-label="Con aviso" />
                {fmtPrecio(t.p, moneda).replace(/^US\$ /, '')}
              </span>
            ))}
          {cursor?.precio != null && (
            <span aria-hidden="true" data-mira="" className="pointer-events-none absolute left-0 right-1 z-10 -translate-y-1/2 rounded-sm px-1.5 py-0.5 text-[11px] font-semibold tabular whitespace-nowrap"
              style={{ top: `${yDe(cursor.precio)}%`, background: v('ink-2'), color: v('bg-0') }}>
              {fmtPrecio(cursor.precio, moneda).replace(/^US\$ /, '')}
            </span>
          )}
          {/* Debajo de la columna, al lado de las fechas (abajo de todo lo
              pisaba «↓ Tu precio»), como TradingView: «Log» siempre, y «Auto»
              a su izquierda mientras el precio o las fechas están a mano. El
              doble click no se descubre solo y en el celular no existe: ese
              botón vuelve LAS DOS cosas a automático (uno solo, no dos iguales
              uno al lado del otro). Los dos entran en el ancho de la columna
              (con «Automático» entero se metían 32 px sobre la fila de fechas y
              la de balances: tapaban la última marca, auditoría 12/11). Los dos
              frenan el apretar y el doble click: si no, empezarían a estirar la
              columna o la volverían a automático. */}
          {(onEscala || precioMano || fechasAMano) && (
            <div className="absolute top-full mt-1 right-0 z-10 flex gap-0.5" onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
              {(precioMano || fechasAMano) && (
                <button type="button" data-capa="automatico" onClick={() => { frenar(); setPrecioMano(null); onFechasAuto?.() }}
                  aria-label="Automático" title="Vuelve el precio y las fechas a automático"
                  className="inline-flex items-center rounded border border-line-2 bg-bg-1 px-1 py-0.5 text-[10.5px] text-ink-1 hover:text-ink-0 whitespace-nowrap">
                  {/* Sólo el ícono (Nico, 09/12/2026: la columna más angosta): con
                      la palabra, «Auto» y «Log» pedían 70 px y se metían sobre las fechas. */}
                  <RotateCcw size={11} strokeWidth={2.25} aria-hidden="true" className="my-px" />
                </button>
              )}
              {onEscala && (
                <button type="button" data-capa="escala-log" aria-pressed={enLog} aria-label="Escala logarítmica"
                  title={enLog ? 'Escala logarítmica: una suba del mismo porcentaje mide lo mismo en todo el gráfico. Tocá para volver a la de siempre.'
                    : 'Pasar a escala logarítmica: una suba del mismo porcentaje mide lo mismo en todo el gráfico (sirve para mirar varios años).'}
                  onClick={() => onEscala(enLog ? 'lineal' : 'log')}
                  className={`rounded border px-1 py-0.5 text-[10.5px] whitespace-nowrap ${enLog ? 'border-data-violet bg-data-violet/15 text-ink-0 font-medium' : 'border-line-2 bg-bg-1 text-ink-1 hover:text-ink-0'}`}>
                  Log
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Balances («B») y dividendos («D»), sobre el eje de fechas. Cada uno es
          un botón: con el mouse encima, con el foco o con un toque, el globo
          dice qué fue y cuánto se movió el precio. */}
      {grupos.length > 0 && (
        <div className="relative mr-[var(--precios)] mt-1 h-4" role="group" aria-label="Balances y dividendos">
          {grupos.map(g => {
            const t = textoGrupo(g.items)
            return (
              <button key={g.clave} type="button" aria-label={`${t.titulo}. ${t.lineas.join(' ')}`}
                aria-expanded={g.clave === eventoSel}
                className="absolute top-0 -translate-x-1/2 inline-flex items-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-rendi-accent"
                style={{ left: `${g.x}%` }}
                onPointerEnter={ev => { if (ev.pointerType === 'mouse') { conMouse.current = true; setEventoSel(g.clave) } }}
                onPointerLeave={ev => { if (ev.pointerType === 'mouse') { conMouse.current = false; setEventoSel(null) } }}
                onFocus={() => setEventoSel(g.clave)} onBlur={() => setEventoSel(null)}
                onClick={() => setEventoSel(s => (s === g.clave && !conMouse.current ? null : g.clave))}>
                <Letra tipo={g.tipo} />
                {g.items.length > 1 && <span className="ml-0.5 text-[9.5px] font-semibold text-ink-2 tabular">{g.items.length}</span>}
              </button>
            )
          })}
          {grupoSel && (() => {
            const t = textoGrupo(grupoSel.items)
            const x = grupoSel.x
            return (
              // En el celular el globo ocupa el ancho del gráfico (pegado a la
              // marca quedaba de una palabra por renglón); desde sm, va junto a
              // la marca, del lado en que entra.
              <div aria-hidden="true"
                className={`pointer-events-none absolute bottom-full mb-1 z-20 left-0 right-0 sm:right-auto sm:left-[var(--x)] sm:w-max sm:max-w-[16rem] rounded border border-line-2 bg-bg-raised/95 px-2.5 py-1.5 text-[11.5px] leading-snug shadow-sm ${x > 62 ? 'sm:-translate-x-full' : x < 38 ? '' : 'sm:-translate-x-1/2'}`}
                style={{ '--x': `${x}%` }}>
                <div className="text-ink-0 font-semibold text-[12px]">{t.titulo}</div>
                {t.lineas.map((l, k) => <div key={k} className="text-ink-1 tabular">{l}</div>)}
              </div>
            )
          })()}
        </div>
      )}

      {/* Meses. Se arrastran para acercar o alejar en el tiempo, con el último
          día quieto (ver ejesGrafico.js). */}
      <div className="relative mr-[var(--precios)] h-6 mt-1 pt-0.5 text-[11px] text-ink-2 cursor-ew-resize touch-none select-none"
        title="Arrastrá hacia los costados para acercar o alejar el gráfico. Doble click: vuelve a la escala automática."
        onPointerDown={e => { e.currentTarget.setPointerCapture?.(e.pointerId); cortarSeleccion(); ejeX.current = { x: e.clientX } }}
        onPointerMove={e => {
          if (!ejeX.current || !onZoom) return
          const dx = e.clientX - ejeX.current.x
          // Como la ruedita: lo que no alcanza para mover una rueda se junta
          // (antes se tiraba, y acercado del todo un arrastre lento no alejaba).
          if (Math.abs(dx) >= 4 && onZoom(factorDeFechas(dx), 1)) ejeX.current.x = e.clientX
        }}
        onPointerUp={() => { ejeX.current = null }} onPointerCancel={() => { ejeX.current = null }}
        onDoubleClick={() => { frenar(); onFechasAuto?.() }}>
        {meses.map(m => (
          <span key={m.i} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${pctX(m.i)}%` }}>{m.texto}</span>
        ))}
        {/* El día bajo el mouse —o bajo el dedo, manteniendo apretado—, encima de
            los rótulos (como TradingView). Con el dedo no hay cruz (`cursor`): va
            el día que se mira (`hover`), sólo en ese modo (arrastrando un dibujo
            con el mouse no tiene que aparecer). Desde que el cartel del mouse
            viene apagado (09/12) es lo que dice de qué día es la fila de precios. */}
        {(() => {
          const k = cursor?.k ?? (miraDedo ? hover : null)
          return k != null && puntos[k] && (
            <span aria-hidden="true" data-mira="" className="pointer-events-none absolute z-10 -translate-x-1/2 rounded px-1.5 py-0.5 text-[11px] font-semibold tabular whitespace-nowrap"
              style={{ left: `${pctX(k)}%`, top: 0, background: v('ink-2'), color: v('bg-0') }}>{cada ? fechaHoraDeLaMira(puntos[k].t) : fechaDeLaMira(puntos[k].d)}</span>
          )
        })()}
      </div>
      {sinDividendos && (
        <p data-dividendos-ocultos="" className="mr-[var(--precios)] text-[11px] text-ink-2">Acercá el gráfico para ver los dividendos.</p>
      )}
      {pie}

      {/* RSI. La rayita de arriba lo agranda o lo achica (ManijaDeAlto.jsx). */}
      {ver.rsi !== false && (
      <div>
        <ManijaDeAlto panel="rsi" nombre="Impulso (RSI)" area={areaRsi} alto={altosPaneles.rsi ?? null} onAlto={px => onAltoPanel?.('rsi', px)} />
        <div className="flex justify-between items-baseline text-[12px] text-ink-2 mr-[var(--precios)]">
          <span>Impulso (RSI)</span>
        </div>
        <div className="relative mt-1.5">
          <div ref={areaRsi} data-panel="rsi" className={`relative mr-[var(--precios)] ${altoDelPanel(altosPaneles.rsi, 'h-14 sm:h-24').className}`} style={altoDelPanel(altosPaneles.rsi).style}>
            <svg viewBox={`0 0 ${W} ${H_RSI}`} preserveAspectRatio="none" className="absolute inset-0 w-full h-full" aria-hidden="true">
              <rect x="0" y="0" width={W} height={H_RSI * (1 - RSI_ESTIRADO / 100)} fill={v('rendi-pos-fill')} fillOpacity="0.09" />
              <rect x="0" y={H_RSI * (1 - RSI_CASTIGADO / 100)} width={W} height={H_RSI * (RSI_CASTIGADO / 100)} fill={v('rendi-neg-fill')} fillOpacity="0.09" />
              <line x1="0" x2={W} y1={H_RSI / 2} y2={H_RSI / 2} stroke={v('chart-grid')} strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
              <path d={rsiPath} fill="none" stroke={v('ink-1')} strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
            </svg>
            {ph?.rsi != null && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-ink-2/50" style={{ left: `${pctX(hover)}%` }} />
            )}
          </div>
          <div className="absolute inset-y-0 right-0 w-[calc(var(--precios)_-_4px)] text-[11px] text-ink-2 tabular pointer-events-none">
            {!rsiCerca(RSI_ESTIRADO) && <span className="absolute left-1.5 -translate-y-1/2" style={{ top: `${100 - RSI_ESTIRADO}%` }}>{RSI_ESTIRADO}</span>}
            {!rsiCerca(RSI_CASTIGADO) && <span className="absolute left-1.5 -translate-y-1/2" style={{ top: `${100 - RSI_CASTIGADO}%` }}>{RSI_CASTIGADO}</span>}
            {ultimoInd?.rsi != null && (
              <span className="absolute left-0 -translate-y-1/2 rounded px-1.5 py-0.5 font-semibold"
                style={{ top: `${100 - ultimoInd.rsi}%`, background: v('ink-1'), color: v('bg-0') }}>{Math.round(ultimoInd.rsi)}</span>
            )}
          </div>
        </div>
      </div>
      )}

      {/* Fuerza de la tendencia: ADX + Squeeze, cada uno con su rayita para
          agrandarlo o achicarlo (ManijaDeAlto.jsx). */}
      {fuerza && ver.fuerza !== false && (
        <div>
          <ManijaDeAlto panel="adx" nombre="Fuerza de la tendencia (ADX)" area={areaAdx} alto={altosPaneles.adx ?? null} onAlto={px => onAltoPanel?.('adx', px)} />
          <div className="flex flex-wrap items-baseline gap-x-2 text-[12px] text-ink-2 mr-[var(--precios)]">
            <span>Fuerza de la tendencia (ADX)</span>
            <span className="inline-flex items-center gap-1 text-[11px]">
              <svg width="14" height="4" aria-hidden="true"><line x1="0" y1="2" x2="14" y2="2" stroke={v('rendi-accent')} strokeWidth="1.5" strokeDasharray="3 2" /></svg>
              arriba de {ADX_CLAVE}: con fuerza
            </span>
          </div>
          <div className="relative mt-1.5">
            <div ref={areaAdx} data-panel="adx" className={`relative mr-[var(--precios)] ${altoDelPanel(altosPaneles.adx, 'h-14 sm:h-24').className}`} style={altoDelPanel(altosPaneles.adx).style} role="img"
              aria-label={`Fuerza de la tendencia (ADX)${ultimoInd?.adx != null ? `: ${fmtAdx(ultimoInd.adx)}` : ''}, con la línea de ${ADX_CLAVE}.`}>
              <svg viewBox={`0 0 ${W} ${H_ADX}`} preserveAspectRatio="none" className="absolute inset-0 w-full h-full" aria-hidden="true">
                <rect x="0" y="0" width={W} height={fuerza.yClave} fill={v('rendi-accent')} fillOpacity="0.07" />
                <line x1="0" x2={W} y1={fuerza.yClave} y2={fuerza.yClave} stroke={v('rendi-accent')} strokeWidth="1.2"
                  strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
                <path d={fuerza.d} fill="none" stroke={v('ink-1')} strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              </svg>
              {/* El «23» va adentro, pegado a su línea a la izquierda: en la
                  columna de la derecha lo tapaba el cartel del ADX de hoy. */}
              <span aria-hidden="true" className="pointer-events-none absolute left-1 -translate-y-full pb-px text-[10.5px] leading-none text-rendi-accent tabular"
                style={{ top: `${fuerza.pctAdx(ADX_CLAVE)}%` }}>{ADX_CLAVE}</span>
              {ph && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-ink-2/50" style={{ left: `${pctX(hover)}%` }} />
              )}
            </div>
            <div className="absolute inset-y-0 right-0 w-[calc(var(--precios)_-_4px)] text-[11px] tabular pointer-events-none">
              {ultimoInd?.adx != null && (
                <span aria-hidden="true" className="absolute left-0 -translate-y-1/2 rounded px-1.5 py-0.5 font-semibold"
                  style={{ top: `${Math.min(85, Math.max(15, fuerza.pctAdx(ultimoInd.adx)))}%`, background: v('ink-1'), color: v('bg-0') }}>{fmtAdx(ultimoInd.adx)}</span>
              )}
            </div>
          </div>
          <ManijaDeAlto panel="squeeze" nombre="Squeeze" area={areaSqueeze} alto={altosPaneles.squeeze ?? null} onAlto={px => onAltoPanel?.('squeeze', px)} />
          <div className="flex flex-wrap items-center gap-x-2 text-[12px] text-ink-2 mr-[var(--precios)]">
            <span>Squeeze · si el precio empuja al alza o a la baja</span>
            <span className="inline-flex items-center gap-1 text-[11px]">
              <span className="w-1.5 h-2.5 rounded-xs bg-rendi-pos-fill" aria-hidden="true" />al alza
              <span className="w-1.5 h-2.5 rounded-xs bg-rendi-neg-fill ml-1.5" aria-hidden="true" />a la baja
            </span>
          </div>
          <div ref={areaSqueeze} data-panel="squeeze" className={`relative mr-[var(--precios)] mt-1 ${altoDelPanel(altosPaneles.squeeze, 'h-10 sm:h-16').className}`} style={altoDelPanel(altosPaneles.squeeze).style} role="img"
            aria-label={`Barras del Squeeze (si el precio empuja al alza o a la baja): verdes al alza, rojas a la baja.${ultimoInd?.squeeze ? ` ${ultimoInd === ultimo ? 'Hoy' : 'Al último cierre'}, ${ultimoInd.squeeze > 0 ? 'verde' : 'roja'}.` : ''}`}>
            <svg viewBox={`0 0 ${W} ${H_SQUEEZE}`} preserveAspectRatio="none" className="absolute inset-0 w-full h-full" aria-hidden="true">
              <line x1="0" x2={W} y1={H_SQUEEZE / 2} y2={H_SQUEEZE / 2} stroke={v('chart-grid')} strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <g data-squeeze="">
                {fuerza.barras.map(b => (
                  <path key={b.clave} d={b.d} fill={b.color[0]} fillOpacity={b.color[1]} />
                ))}
              </g>
            </svg>
            {ph && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-ink-2/50" style={{ left: `${pctX(hover)}%` }} />
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Dónde va el borde izquierdo del globo, en px desde el borde del gráfico. A la
 * derecha del punto si entra (puede usar la columna de los precios, 68 px); si
 * no, a la izquierda; si tampoco, pegado al borde que tenga lugar. `pct` es
 * dónde está el punto (0 a 100), `ancho` el del gráfico y `globo` el del globo.
 */
export function ladoGlobo(pct, ancho, globo) {
  if (!ancho) return 0
  const g = globo || 200
  const x = (pct / 100) * ancho
  const tope = ancho + 68
  if (x + 12 + g <= tope) return x + 12
  if (x - 12 - g >= 0) return x - 12 - g
  return Math.max(0, tope - g)
}

// La fila de precios de arriba a la izquierda, como la de TradingView (Nico,
// 09/12: el gráfico «da sensación a trucho» al lado de TradingView). Siempre a
// la vista, sin tapar el gráfico: la apertura, el máximo, el mínimo y el cierre
// de la vela que se mira (la del mouse; si no, la última) del color de la vela,
// y cuánto se movió contra el cierre anterior. Abajo, lo que marcan ese día
// las líneas que se ven (los promedios, las bandas) y el volumen, cada uno con
// la rayita de su color: también dice qué línea es cuál.
// CORTA (sólo el cierre y cuánto se movió) en un gráfico angosto: entera
// ocupaba tres renglones y tapaba medio gráfico (09/12, visto en el navegador a
// 375 px). Angosto se mide en el GRÁFICO, no en la ventana (R6), igual que los
// días que se ven al abrir (`angosto`: menos de ANCHO_ANGOSTO). Hasta el 09/12
// lo decidía el ancho de la ventana (`sm:`) y en una ventana de 668 px, con el
// gráfico en 466, iba entera: dos renglones sobre las primeras velas.
// Y aunque el gráfico no sea angosto, cada renglón va sólo si entra entero en el
// `lugar` que tiene (px, al lado del botón «Indicadores»): con precios largos
// («2.150.420») el primero no entraba, la fila bajaba abajo del botón y eran
// tres renglones. Si no entra el de los precios, va corta; si no entra el de las
// líneas, va sin él. Mientras se mira un día (`mirando`: el mouse encima, o el
// dedo apretado y deslizando) va entera igual: es lo que hacía el cartel del
// mouse, que desde el 09/12 viene apagado. El texto lleva un borde suave del
// color del fondo: arriba suele haber velas y sin él no se leía.
// `p`: el punto; `antes`: el cierre del punto anterior (null en el primero).
export function FilaDeLaVela({ p, antes, conVelas, moneda, ver = {}, mirando = false, angosto = false, lugar = null }) {
  if (!p || p.c == null) return null
  const vela = velaCompleta(p, antes)
  const sinMoneda = (x) => fmtPrecio(x, moneda).replace(/^US\$ |^\$ /, '')
  const tono = conVelas ? (vela.c >= vela.o ? 'text-rendi-pos' : 'text-rendi-neg') : 'text-ink-0'
  const dato = (k, x) => (
    <span className="whitespace-nowrap"><span className="text-ink-2">{k}</span> <span className={tono}>{sinMoneda(x)}</span></span>
  )
  const cambio = antes > 0 ? p.c - antes : null
  // El cambio, con los decimales del PRECIO (como TradingView): «+0,38» en una
  // acción de 95. fmtPrecio mira el número que le dan, y un cambio de menos de 1
  // lo escribía como el precio de una cripto de centavos («+0,375»).
  // Los mismos tres escalones que fmtPrecio, elegidos por el precio y no por el cambio.
  const delCambio = (x) => {
    const a = Math.abs(p.c)
    if (a >= 1000) return Math.round(x).toLocaleString('es-AR')
    if (a >= 1) return x.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    return x.toLocaleString('es-AR', { maximumSignificantDigits: 3 })
  }
  const lineas = [
    ver.s200 && p.s200 != null && { k: 'Prom. 200', color: COLOR.media200, v: sinMoneda(p.s200) },
    ver.s50 && p.s50 != null && { k: 'Prom. 50', color: COLOR.media50, v: sinMoneda(p.s50) },
    ver.bb && p.bb_arriba != null && { k: 'Bandas', color: COLOR.bandas, v: `${p.bb_abajo < 0 ? 'menos de 0' : sinMoneda(p.bb_abajo)} – ${sinMoneda(p.bb_arriba)}` },
    ver.vol && p.v > 0 && { k: 'Vol.', v: fmtVolumen(p.v) },
  ].filter(Boolean)
  const textoCambio = cambio == null ? null
    : `${cambio > 0 ? '+' : cambio < 0 ? '−' : ''}${delCambio(Math.abs(cambio))} (${pctConSigno((cambio / antes) * 100)})`
  const rotulo = p.enCurso ? 'Ahora' : 'Cierre'   // la vela de hoy todavía se mueve: no es un cierre
  const precios = [
    ...(conVelas ? [['Ap.', vela.o], ['Máx.', vela.h], ['Mín.', vela.l]] : []),
    [rotulo, vela.c],
  ].map(([k, x]) => `${k} ${sinMoneda(x)}`)
  const entra = (px) => lugar == null || px <= lugar
  const entera = mirando || (!angosto && entra(anchoDeLaFila([...precios, textoCambio].filter(Boolean), SEPARACION_PRECIOS)))
  const conLineas = lineas.length > 0 && (mirando || (entera
    && entra(anchoDeLaFila(lineas.map(l => `${l.k} ${l.v}`), SEPARACION_LINEAS) + RAYITA * lineas.filter(l => l.color).length)))
  return (
    <div data-fila-vela="" className="text-[11.5px] leading-5 tabular"
      style={{ textShadow: `0 0 3px ${v('grafico-fondo')}, 0 0 3px ${v('grafico-fondo')}` }}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        {conVelas && entera && <>{dato('Ap.', vela.o)}{dato('Máx.', vela.h)}{dato('Mín.', vela.l)}</>}
        {dato(rotulo, vela.c)}
        {textoCambio && (
          <span data-cambio="" className={`whitespace-nowrap ${cambio > 0 ? 'text-rendi-pos' : cambio < 0 ? 'text-rendi-neg' : 'text-ink-2'}`}>
            {textoCambio}
          </span>
        )}
      </div>
      {conLineas && (
        <div className="flex flex-wrap items-baseline gap-x-2.5">
          {lineas.map(l => <Fila key={l.k} color={l.color} k={l.k} v={l.v} />)}
        </div>
      )}
    </div>
  )
}

// Cuánto mide un renglón de la fila de precios, a ojo y de más. Medido en el
// navegador el 09/12 (11,5 px, Geist): cada cifra ocupa 6,8 px (van todas del
// mismo ancho, `tabular`) y lo demás —letras, puntos, signos, espacios— 5,1 en
// promedio. Se cuenta con 6,9 y 5,4: el renglón de GGAL en dólares («Ap. 3,05 …
// −0,05 (−1,5%)») mide 296 y da 328; el de sus líneas mide 259 y da 277. De más
// a propósito: si no entra justo, mejor la fila corta que partida en dos.
// `textos`: lo que va separado (cada dato); `separacion`: los px entre uno y otro.
const SEPARACION_PRECIOS = 8    // gap-x-2 del renglón de los precios
const SEPARACION_LINEAS = 10    // gap-x-2.5 del renglón de las líneas
const RAYITA = 12               // la rayita del color de cada línea y su aire (Fila)
// La columna de precios mide lo que pide su texto más largo, como TradingView
// (Nico, 09/12/2026: «achicá los precios»). Medido ese día: la de TradingView
// mide 60 px (letra de 12) y la de Rendi medía 72 FIJOS (letra de 11) aunque el
// precio fuera «2,94», que ocupa 26. Cuenta, a ojo y de más (letra de 11, semi
// negrita): cada cifra 6,7 px y lo demás 5,2. Al texto se le suman los costados
// del cartel del último precio (12), su separación del borde (4) y la del área
// del gráfico (4). Con un mínimo: lo que miden «Log» y «Auto» debajo de la
// columna (50 px; con menos se metían sobre las fechas). De a 4 px, para que no
// cambie de ancho con cada movimiento del gráfico. `extra`: otros anchos ya
// sabidos (el cartel de «Tu precio»).
export const PRECIOS_MINIMO = 52
const PRECIOS_PASO = 4
export function lugarDePrecios(textos, extra = []) {
  let largo = 0
  for (const t of textos) {
    if (!t) continue
    let px = 0
    for (const ch of String(t)) px += /\d/.test(ch) ? 6.7 : 5.2
    largo = Math.max(largo, px)
  }
  const pedido = Math.max(PRECIOS_MINIMO, largo + 12 + 4 + 4, ...extra.filter(Number.isFinite))
  return Math.ceil(pedido / PRECIOS_PASO) * PRECIOS_PASO
}
// El cartel de «Tu precio» en la columna (letra de 10,5, con su borde punteado),
// medido en el navegador el 10/12/2026: 52,6 px, y con la flechita de «fuera
// del gráfico» 62,5. La columna mide 4 menos que su lugar. Con la misma
// medición, el último precio «20.086,31» ocupa 64,3 y la cuenta de arriba le
// da 72 (80 de lugar); «2,94», 34,8 de 44.
const LUGAR_TU_PRECIO = 60
const LUGAR_TU_PRECIO_FUERA = 68

export function anchoDeLaFila(textos, separacion = SEPARACION_PRECIOS) {
  let px = separacion * Math.max(0, textos.length - 1)
  for (const t of textos) for (const ch of t) px += /\d/.test(ch) ? 6.9 : 5.4
  return px
}

// Un dato del globo, en una sola línea: la rayita del color de su línea, el
// nombre corto y el valor. El espacio entre el nombre y el valor no se ve (lo da
// el `gap`), pero sin él el lector de pantalla y el copiar decían «20086,31»
// (el mismo arreglo que las etiquetas de BarraGrafico, «Alcista8,4% arriba»).
function Fila({ color, k, v: valor }) {
  return (
    <span className="inline-flex items-center gap-1 text-ink-2 whitespace-nowrap">
      {color && <span className="w-2 h-0.5 rounded-full" style={{ background: color }} />}{k}{' '}
      <span className="text-ink-1">{valor}</span>
    </span>
  )
}
