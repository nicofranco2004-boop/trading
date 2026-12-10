// Grafico — la sección «Gráfico» del menú (arriba de todo; Nico, 09/12/2026):
// «como poner TradingView y en 2 segundos ya estás en el gráfico». Antes
// había que abrir «Análisis de mercado», entrar a «Análisis técnico» y recién
// ahí estaba el gráfico, con el menú y las pestañas alrededor.
//
// No es otro gráfico: es la pestaña «Gráfico» de Análisis técnico
// (pages/GraficoTecnico.jsx) en pantalla completa de entrada (`pantallaEntera`).
// Mismos dibujos, misma lista del costado, el mismo activo abierto
// (hooks/useActivoDelGrafico.js): lo que se mejore en uno se ve en los dos.
// Pide lo de tu lista igual que Análisis técnico (useListaTecnica), para que el
// buscador del asesor ofrezca «De tus clientes» también acá.
import GraficoTecnico from './GraficoTecnico'
import { useListaTecnica } from './TuLista'

export default function Grafico() {
  const lista = useListaTecnica({ seguirLaWatchlist: true })
  return <GraficoTecnico lista={lista} pantallaEntera />
}
