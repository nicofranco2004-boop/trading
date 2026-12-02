// ReportPublic — el informe del período que abre el CLIENTE (/i/:token).
// ═══════════════════════════════════════════════════════════════════════════
// Público, sin login: el link viaja por WhatsApp/email. El contenido viene
// CONGELADO del backend (lo que el asesor mandó no cambia después). La marca
// es la del ASESOR — Rendi aparece solo en el pie. Papel claro a propósito:
// es un documento que se lee/imprime (mockup aprobado por Nico), no una
// pantalla de la app. "Descargar PDF" = window.print() con print CSS.
//
// ── DOS CAPAS, Y SOLO UNA SIGUE AL TEMA ───────────────────────────────────
// Un papel apoyado sobre una mesa. El PAPEL (la paleta `P` de abajo) es claro
// SIEMPRE, en los dos temas: el mismo link lo abren diez personas con diez
// configuraciones distintas y el informe tiene que verse igual para todas —
// además de que se imprime. Por eso `P` son hex fijos y NO variables, y eso
// es deliberado, no deuda.
// La MESA (el fondo del shell, los estados de carga y error, el botón
// "Descargar PDF") sí sigue al tema: es cromo de la app, no del documento.
// En claro la mesa queda gris y el papel blanco se separa por su sombra.

import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import PageMeta from '../components/PageMeta'
import { pedirAlServidor } from '../utils/api'
import { pctTxt } from '../utils/format'
import { displayTicker } from '../utils/porciones'
import { esInformeV2, tortasDelInforme, notasDeLasTortas } from '../utils/informeAsesor'
import { isChunkLoadError, recargarUnaVez } from '../utils/chunkErrors'
import Torta from '../components/reporte/Torta'

// La paleta del PAPEL. Hex fijos a propósito: el informe se ve igual para
// todo el que abra el link y para la impresora. No son variables de tema.
// Exportada: el reporte en PDF de la cartera del usuario (components/reporte/
// ReporteCartera) es el mismo papel, y una segunda copia de estos hex sería
// un segundo papel que diverge.
export const P = {
  paper: '#FDFDFB', paper2: '#F4F4F1', ink0: '#191D26', ink2: '#5C6474',
  // ink3 era más claro: 3,1 a 1 sobre el papel, con letra de 9-12 px (el aviso
  // legal, las notas). Éste llega a 5,0 y 4,65 (re-test D, ronda 2, 29/10).
  ink3: '#666E7E', line: '#E6E6E0', brand: '#1E1840',
  up: '#0FA968', down: '#E04250',
  // Estaban sueltos en el JSX, cada uno escrito a mano donde se usaba. Mismos
  // valores, una sola fuente: `line2` es el divisor de filas de la tabla de
  // movimientos, y el par `invite*` el aviso de "pedile que te invite".
  line2: '#F0F0EA', inviteBg: '#F5F3FF', inviteLine: '#E3DEFB',
  // El fondo verde clarito de "tu cartera" cuando el período dio positivo.
  upBg: '#F2FBF6',
}

// Los rótulos en mayúscula del papel, escritos una vez. Antes eran diez copias
// del mismo estilo; el vigilante de diseño (R2, `upper_inline`) cuenta cada
// copia, y sumar las secciones de la v2 copiándolo lo hacía crecer. Mismas
// propiedades, en el mismo orden: el papel de un informe v1 sale idéntico.
const ROTULO = { fontSize: 11, letterSpacing: '.1em', textTransform: 'uppercase', color: P.ink2, fontWeight: 700 }
const ROTULO_DATO = { fontSize: 10.5, letterSpacing: '.08em', textTransform: 'uppercase', color: P.ink2, fontWeight: 700 }

const fmtUsd = (n) => (n == null ? '—' : `US$ ${Math.round(n).toLocaleString('es-AR')}`)
const signed = (n) => (n == null ? '—' : `${n >= 0 ? '+' : '−'}US$ ${Math.abs(Math.round(n)).toLocaleString('es-AR')}`)

export default function ReportPublic() {
  const { token } = useParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    pedirAlServidor(`/reports/public/${encodeURIComponent(token || '')}`, {}, { freno: false })
      .then(async (res) => {
        const d = await res.json()
        if (cancelled) return
        if (!res.ok) { setError(typeof d.detail === 'string' ? d.detail : 'Informe no encontrado'); return }
        setData(d.report)
      })
      .catch(() => { if (!cancelled) setError('No pudimos cargar el informe. Probá de nuevo.') })
    return () => { cancelled = true }
  }, [token])

  if (error) {
    return (
      <div style={{ minHeight: '100vh', background: 'rgb(var(--bg-0))', display: 'grid', placeItems: 'center', padding: 20 }}>
        <div style={{ color: 'rgb(var(--ink-2))', fontSize: 14, textAlign: 'center' }}>
          <p style={{ color: 'rgb(var(--ink-0))', fontSize: 18, fontWeight: 600, marginBottom: 6 }}>Informe no disponible</p>
          {error}
        </div>
      </div>
    )
  }
  if (!data) {
    return (
      <div style={{ minHeight: '100vh', background: 'rgb(var(--bg-0))', display: 'grid', placeItems: 'center' }}>
        <p style={{ color: 'rgb(var(--ink-3))', fontSize: 14 }}>Cargando el informe…</p>
      </div>
    )
  }

  const r = data

  return (
    <div className="report-shell" style={{ minHeight: '100vh', background: 'rgb(var(--bg-0))', padding: '28px 14px 60px' }}>
      <PageMeta title={`Informe de cartera — ${r.client_label}`} noindex={true} />
      <style>{`
        @media print {
          /* La hoja entera en blanco, no sólo el shell: con el tema oscuro, el
             fondo de la página (html/body) salía en los márgenes del PDF y,
             desde que el informe ocupa dos hojas (v2), como una franja negra
             debajo del final del papel. */
          html, body { background: #fff !important; color-scheme: light !important; }
          .report-shell { background: #fff !important; padding: 0 !important; }
          .no-print { display: none !important; }
          /* Abierto desde una sesión logueada (asesor → "Abrir" → imprimir):
             el shell de la app quedaba EN el PDF — sidebar oscura encima y
             el papel corrido 220px (audit). */
          aside, nav, header { display: none !important; }
          main { margin-left: 0 !important; }
          .report-paper { box-shadow: none !important; border-radius: 0 !important; }
          /* Sin esto los navegadores omiten los backgrounds: el monograma y
             las barras de tenencias salían invisibles en el PDF (audit). */
          .report-paper, .report-paper * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <div style={{ maxWidth: 720, margin: '0 auto' }}>
        <div className="no-print" style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
          <button
            type="button"
            onClick={() => window.print()}
            style={{ background: 'rgb(var(--data-violet))', color: '#fff', border: 'none', borderRadius: 8, padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
          >
            Descargar PDF
          </button>
        </div>

        <PapelDelInforme r={r} />
      </div>
    </div>
  )
}

// El papel: todo lo que se imprime. Separado de la carga para poder dibujarlo
// con un informe en la mano (las pruebas dibujan un v1 ya mandado y un v2).
// `clasificar`: sólo para dibujar sin efectos (las pruebas, renderToStaticMarkup);
// en la página el papel lo pide solo (ver Composicion).
export function PapelDelInforme({ r, clasificar = null }) {
  const initials = (r.branding?.name || 'A').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()
  const holdingsMax = Math.max(...(r.holdings || []).map(h => h.weight_pct || 0), 1)
  const v2 = esInformeV2(r)

  return (
    <div className="report-paper" style={{ background: P.paper, color: P.ink0, borderRadius: 14, padding: '30px 32px', boxShadow: '0 24px 60px -24px rgba(0,0,0,.7)', fontFamily: "'Geist', -apple-system, 'Segoe UI', system-ui, sans-serif" }}>

      {/* Cabecera con la marca del asesor */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, borderBottom: `2px solid ${P.ink0}`, paddingBottom: 14, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
          {(r.branding?.logo && r.branding.logo.startsWith('data:image/')) ? (
            <img src={r.branding.logo} alt="" style={{ height: 40, maxWidth: 150, objectFit: 'contain', borderRadius: 6 }} />
          ) : (
            <div style={{ width: 40, height: 40, borderRadius: 10, background: P.brand, color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: 15 }}>{initials}</div>
          )}
          <div>
            <div style={{ fontSize: 15.5, fontWeight: 700 }}>{r.branding?.name || 'Tu asesor'}</div>
            {r.branding?.matricula && (
              <div style={{ fontSize: 10.5, color: P.ink2 }}>Idóneo registrado CNV · Mat. N° {r.branding.matricula}</div>
            )}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={ROTULO}>Informe de cartera</div>
          <div style={{ fontSize: 16, fontWeight: 700 }}>{r.period?.start} → {r.period?.end}</div>
          <div style={{ fontSize: 12, color: P.ink2, marginTop: 2 }}>{r.client_label}</div>
        </div>
      </div>

      {/* Números principales */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 14, margin: '18px 0 4px' }}>
        <div>
          <div style={{ ...ROTULO_DATO, marginBottom: 4 }}>Valor de la cartera</div>
          <div style={{ fontSize: 24, fontWeight: 750 }}>{fmtUsd(r.value_end_usd)}</div>
          <div style={{ fontSize: 11, color: P.ink2, marginTop: 3 }}>al {r.value_as_of || r.period?.end} · dólar MEP {r.tc_mep ? Math.round(r.tc_mep).toLocaleString('es-AR') : '—'}</div>
        </div>
        <div>
          <div style={{ ...ROTULO_DATO, marginBottom: 4 }}>Resultado del período</div>
          <div style={{ fontSize: 24, fontWeight: 750, color: (r.market_usd ?? 0) >= 0 ? P.up : P.down }}>
            {r.ret_pct != null ? `${r.ret_pct >= 0 ? '+' : ''}${pctTxt(r.ret_pct)}` : '—'}
          </div>
          <div style={{ fontSize: 11, color: P.ink2, marginTop: 3 }}>{signed(r.market_usd)} · neto de comisiones</div>
        </div>
        <div>
          <div style={{ ...ROTULO_DATO, marginBottom: 4 }}>Cómo se explica</div>
          <div style={{ fontSize: 13.5, lineHeight: 1.6 }}>
            Mercado <b style={{ color: (r.market_usd ?? 0) >= 0 ? P.up : P.down }}>{signed(r.market_usd)}</b><br />
            Aportes netos <b>{signed(r.flows_usd)}</b>
          </div>
          {r.base_note && (
            <div style={{ fontSize: 10.5, color: P.ink2, marginTop: 6 }}>
              {r.base_note === 'onboarding'
                ? `Medido desde el alta de la cuenta en Rendi${r.base_date ? ` (${r.base_date})` : ''}.`
                : r.base_note === 'dudosa'
                  // Una foto que no cierra entre la base y el fin: el resultado
                  // del período no se afirma. El texto es el del motor
                  // (`twr.MOTIVO_TEXTO`), el mismo que lee el cliente en la app.
                  ? (r.medicion_dudosa_texto || 'Entre dos fotos seguidas el valor saltó más de lo que explican tus aportes y retiros; el resultado del período no se afirma hasta revisarla.')
                  : `Comparado contra los últimos datos disponibles al ${r.base_date}.`}
            </div>
          )}
        </div>
      </div>

      {/* Nota del asesor */}
      {r.note && (
        <div style={{ background: P.paper2, borderLeft: `3px solid ${P.brand}`, borderRadius: '0 8px 8px 0', padding: '10px 14px', margin: '14px 0', fontSize: 13 }}>
          <div style={{ ...ROTULO_DATO, marginBottom: 3 }}>Nota de tu asesor</div>
          {r.note}
        </div>
      )}

      {/* Referencias: v2 = S&P 500 + MEP; un v1 ya mandado, sólo el MEP, como era */}
      {v2 ? (
        r.ret_pct != null && (r.sp500_pct != null || r.mep_var_pct != null) && <Referencias r={r} />
      ) : r.mep_var_pct != null && r.ret_pct != null && (
        <div style={{ display: 'flex', border: `1px solid ${P.line}`, borderRadius: 10, overflow: 'hidden', margin: '16px 0', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 150, padding: '10px 14px', borderRight: `1px solid ${P.line}`, background: r.ret_pct >= 0 ? P.upBg : 'transparent' }}>
            <div style={{ fontSize: 10.5, color: P.ink2 }}>Tu cartera (en dólares)</div>
            <div style={{ fontSize: 16, fontWeight: 750, color: r.ret_pct >= 0 ? P.up : P.down }}>{r.ret_pct >= 0 ? '+' : ''}{r.ret_pct}%</div>
          </div>
          <div style={{ flex: 1, minWidth: 150, padding: '10px 14px' }}>
            <div style={{ fontSize: 10.5, color: P.ink2 }}>Suba del dólar MEP en el período</div>
            <div style={{ fontSize: 16, fontWeight: 750 }}>{r.mep_var_pct >= 0 ? '+' : ''}{r.mep_var_pct}% <span style={{ fontSize: 10, fontWeight: 400, color: P.ink3 }}>(en pesos)</span></div>
            <div style={{ fontSize: 9, color: P.ink3, marginTop: 2 }}>Es cuánto subió el dólar, no un retorno comparable: tu resultado ya está medido en dólares.</div>
          </div>
        </div>
      )}

      {/* Evolución */}
      {r.series?.length >= 2 && <EvolutionSvg series={r.series} />}

      {/* Composición (v2): tortas por tipo, moneda y broker */}
      {v2 && <Composicion composicion={r.composicion} asOf={r.holdings_as_of} clasificarDado={clasificar} />}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 20, marginTop: 16 }}>
        {/* Movimientos */}
        <div>
          <div style={{ ...ROTULO, margin: '6px 0 8px' }}>Movimientos del período</div>
          {r.movements?.length ? (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <tbody>
                {r.movements.map((m, i) => (
                  <tr key={i} style={{ borderBottom: `1px solid ${P.line2}` }}>
                    <td style={{ padding: '7px 6px', color: P.ink2, whiteSpace: 'nowrap' }}>{m.date}</td>
                    <td style={{ padding: '7px 6px' }}>{m.type || 'Operación'} {displayTicker(m.asset)}{m.quantity ? ` · ${m.quantity}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p style={{ fontSize: 12.5, color: P.ink3, margin: 0 }}>No hubo compras ni ventas en este período.</p>
          )}
          {r.movements_total > (r.movements?.length || 0) && (
            <p style={{ fontSize: 11, color: P.ink3, marginTop: 6 }}>Se muestran los {r.movements.length} más recientes de {r.movements_total}.</p>
          )}
        </div>
        {/* Tenencias */}
        <div>
          <div style={{ ...ROTULO, margin: '6px 0 8px' }}>Principales tenencias{r.holdings_basis === 'cost' ? ' (a valor de compra)' : ''}{r.holdings_as_of ? ` — al ${r.holdings_as_of}` : ''}</div>
          {(r.holdings || []).map((h, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, padding: '4px 0' }}>
              <b style={{ width: 64, flexShrink: 0 }}>{displayTicker(h.asset)}{h.a_costo && r.holdings_basis !== 'cost' ? ' *' : ''}</b>
              {h.weight_pct != null ? (
                <>
                  <div style={{ flex: 1, height: 8, background: P.paper2, borderRadius: 4, overflow: 'hidden' }}>
                    <div style={{ width: `${Math.max(4, (h.weight_pct / holdingsMax) * 100)}%`, height: '100%', background: P.brand, borderRadius: 4 }} />
                  </div>
                  <span style={{ fontWeight: 700, width: 38, textAlign: 'right' }}>{h.weight_pct}%</span>
                </>
              ) : (
                <span style={{ marginLeft: 'auto', fontWeight: 700 }}>{fmtUsd(h.value_usd)}</span>
              )}
            </div>
          ))}
          {r.holdings_basis !== 'cost' && (r.holdings || []).some(h => h.a_costo) && (
            <div style={{ fontSize: 10.5, color: P.ink3, marginTop: 4 }}>* Sin cotización: cuenta a su valor de compra.</div>
          )}
        </div>
      </div>

      {/* Lo que más movió — resultado TOTAL por tenencia, desde la compra.
          Es el "Qué explica tu resultado" del reporte del usuario: no se suma
          otra sección con otro nombre. Lo que NO es: el resultado del período
          (para eso hacen falta los precios de cada activo al arrancar el
          período). En la v2 eso se dice ARRIBA y legible, con la fecha de los
          precios; en la v1 quedaba al pie en letra de 10 px. */}
      {(r.movers?.winners?.length || r.movers?.losers?.length) ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 20, marginTop: 16 }}>
          {v2 && (
            <div style={{ gridColumn: '1 / -1', fontSize: 11.5, color: P.ink2, lineHeight: 1.5, marginBottom: -10 }}>
              Cuánto ganó o perdió cada tenencia <b>desde que se compró</b>, a precios del {r.holdings_as_of || r.generated_at}.
              No es el resultado del período: ése es el de arriba.
            </div>
          )}
          <div>
            <div style={{ ...ROTULO, margin: '6px 0 8px' }}>Lo que más sumó</div>
            {(r.movers.winners || []).map((m, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, padding: '4px 0' }}>
                <b>{displayTicker(m.asset)}</b><span style={{ fontWeight: 700, color: P.up }}>{signed(m.pnl_usd)}</span>
              </div>
            ))}
            {!(r.movers.winners || []).length && <p style={{ fontSize: 12, color: P.ink3, margin: 0 }}>Por ahora ninguna tenencia está dando ganancia.</p>}
          </div>
          <div>
            <div style={{ ...ROTULO, margin: '6px 0 8px' }}>Lo que más restó</div>
            {(r.movers.losers || []).map((m, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, padding: '4px 0' }}>
                <b>{displayTicker(m.asset)}</b><span style={{ fontWeight: 700, color: P.down }}>{signed(m.pnl_usd)}</span>
              </div>
            ))}
            {!(r.movers.losers || []).length && <p style={{ fontSize: 12, color: P.ink3, margin: 0 }}>Ninguna tenencia está en pérdida.</p>}
          </div>
          {!v2 && <div style={{ gridColumn: '1 / -1', fontSize: 10, color: P.ink3, marginTop: -8 }}>Cuánto ganó o perdió cada tenencia desde que la compraste, a precios de hoy.</div>}
        </div>
      ) : null}

      {/* Invitación si el cliente todavía no reclamó su cuenta */}
      {r.claimed === false && (
        <div className="no-print" style={{ marginTop: 18, padding: '10px 14px', background: P.inviteBg, border: `1px solid ${P.inviteLine}`, borderRadius: 10, fontSize: 12.5, color: P.ink2 }}>
          ¿Querés seguir tu cartera al día, desde tu celular? Pedile a {r.branding?.name || 'tu asesor'} que te invite a tu cuenta de Rendi.
        </div>
      )}

      {/* Pie */}
      <div style={{ marginTop: 22, paddingTop: 12, borderTop: `1px solid ${P.line}`, fontSize: 9.5, color: P.ink3, lineHeight: 1.6 }}>
        Informe preparado por {r.branding?.name || 'tu asesor'}{r.branding?.matricula ? ` (Mat. CNV N° ${r.branding.matricula})` : ''} y
        generado con Rendi el {r.generated_at} · Valores en dólares al tipo de cambio MEP · Retornos netos de comisiones ·
        Este informe es de carácter informativo: no constituye oferta ni recomendación de inversión · Rendi registra y reporta — no opera ni custodia fondos.
      </div>
    </div>
  )
}

const conSigno = (n) => `${n > 0 ? '+' : ''}${pctTxt(n)}`

// Referencias del período (v2): la cartera, el S&P 500 y el dólar MEP, entre
// las MISMAS fechas (`ventana_referencias`: de la base al dato, las de la
// cartera). Son contexto, no una carrera: no se declara quién "ganó". La v1 lo
// hacía y una auditoría lo sacó, porque ponía un % en dólares contra la suba
// del dólar en pesos. El S&P sí está en dólares, como la cartera, pero tampoco
// se compara: el resultado de la cartera descuenta cuándo entró y salió plata,
// y el índice es punta a punta.
function Referencias({ r }) {
  const celda = { flex: 1, minWidth: 150, padding: '10px 14px' }
  const desde = r.ventana_referencias?.desde
  const hasta = r.ventana_referencias?.hasta
  return (
    <div style={{ margin: '16px 0', breakInside: 'avoid', pageBreakInside: 'avoid' }}>
      <div style={{ display: 'flex', border: `1px solid ${P.line}`, borderRadius: 10, overflow: 'hidden', flexWrap: 'wrap' }}>
        <div style={{ ...celda, borderRight: `1px solid ${P.line}`, background: r.ret_pct >= 0 ? P.upBg : 'transparent' }}>
          <div style={{ fontSize: 10.5, color: P.ink2 }}>Tu cartera (en dólares)</div>
          <div style={{ fontSize: 16, fontWeight: 750, color: r.ret_pct >= 0 ? P.up : P.down }}>{conSigno(r.ret_pct)}</div>
        </div>
        <div style={{ ...celda, borderRight: `1px solid ${P.line}` }}>
          <div style={{ fontSize: 10.5, color: P.ink2 }}>S&amp;P 500 (en dólares)</div>
          {r.sp500_pct != null ? (
            <div style={{ fontSize: 16, fontWeight: 750 }}>{conSigno(r.sp500_pct)}</div>
          ) : (
            <>
              <div style={{ fontSize: 16, fontWeight: 750, color: P.ink3 }}>Sin dato</div>
              <div style={{ fontSize: 9.5, color: P.ink3, marginTop: 2 }}>No había cierres del índice para estas fechas.</div>
            </>
          )}
        </div>
        <div style={celda}>
          <div style={{ fontSize: 10.5, color: P.ink2 }}>Suba del dólar MEP</div>
          {r.mep_var_pct != null ? (
            <div style={{ fontSize: 16, fontWeight: 750 }}>{conSigno(r.mep_var_pct)} <span style={{ fontSize: 10, fontWeight: 400, color: P.ink3 }}>(en pesos)</span></div>
          ) : (
            <div style={{ fontSize: 16, fontWeight: 750, color: P.ink3 }}>Sin dato</div>
          )}
          <div style={{ fontSize: 9.5, color: P.ink3, marginTop: 2 }}>Es cuánto subió el dólar, no un rendimiento: tu resultado ya está en dólares.</div>
        </div>
      </div>
      <div style={{ fontSize: 10.5, color: P.ink3, marginTop: 6, lineHeight: 1.5 }}>
        {desde && hasta ? `Las tres, del ${desde} al ${hasta}: las mismas fechas con que se mide tu cartera. ` : ''}
        Son referencias para poner el resultado en contexto, no una competencia.
      </div>
    </div>
  )
}

// Cómo está repartida la cartera (v2): tres tortas chicas una al lado de la
// otra (una debajo de la otra en el celular). El dibujo es el del reporte del
// usuario (components/reporte/Torta) y las porciones, las que congeló el
// servidor, con la regla de "Otros" de toda la app (utils/informeAsesor).
function Composicion({ composicion, asOf, clasificarDado = null }) {
  // «Por tipo de activo» la clasifica la MISMA función que la torta de la app
  // (utils/assetClass). Se pide a demanda: esta página carga con la portada y
  // ese módulo arrastra la valuación (ver utils/informeAsesor).
  const [clasificar, setClasificar] = useState(null)
  const [sinClasificador, setSinClasificador] = useState(false)
  useEffect(() => {
    if (clasificarDado || !Array.isArray(composicion?.tipo_filas)) return undefined
    let vivo = true
    import('../utils/assetClass')
      .then(m => { if (vivo) setClasificar(() => m.computeClassBreakdown) })
      .catch((e) => {
        // Si no bajó porque la página es de una versión vieja (un deploy en el
        // medio), la recarga única de la app lo arregla (utils/chunkErrors). Si
        // no, la torta por tipo se saca: un cuadrado vacío para siempre, no.
        if (isChunkLoadError(e?.message) && recargarUnaVez(e?.message)) return
        if (vivo) setSinClasificador(true)
      })
    return () => { vivo = false }
  }, [composicion, clasificarDado])
  const tortas = tortasDelInforme(composicion, { clasificar: clasificarDado || clasificar })
    .filter(t => !(sinClasificador && t.porciones === null))
  if (tortas.length === 0) return null
  return (
    <div style={{ marginTop: 16, breakInside: 'avoid', pageBreakInside: 'avoid' }}>
      <div style={{ ...ROTULO, margin: '14px 0 10px' }}>Cómo está repartida la cartera{asOf ? ` — al ${asOf}` : ''}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 22 }}>
        {tortas.map(t => (
          <div key={t.clave}>
            <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 8 }}>{t.titulo}</div>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}>
              {/* Mientras llega el clasificador, el lugar de la torta (sin saltos). */}
              {t.porciones ? <Torta porciones={t.porciones} tam={120} /> : <div style={{ width: 120, height: 120 }} />}
            </div>
            {(t.porciones || []).map(p => (
              <div key={p.key} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, padding: '4px 0', borderBottom: `1px solid ${P.line2}` }}>
                <span style={{ width: 9, height: 9, borderRadius: 2, background: p.color, flexShrink: 0 }} />
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.label}</span>
                <b style={{ fontVariantNumeric: 'tabular-nums' }}>{pctTxt(p.pct, 1)}</b>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div style={{ fontSize: 10.5, color: P.ink3, marginTop: 8, lineHeight: 1.5 }}>
        {notasDeLasTortas(composicion).join(' ')}
      </div>
    </div>
  )
}

// Línea de evolución con la punteada de aportado — misma semántica que el
// gráfico del libro (la brecha entre las dos es la ganancia).
function EvolutionSvg({ series }) {
  const W = 640, H = 110, PAD = 6
  const vals = series.flatMap(p => [p.v, p.nd])
  const mn = Math.min(...vals), mx = Math.max(...vals)
  const span = (mx - mn) || 1
  const x = (i) => (i / (series.length - 1)) * (W - PAD * 2) + PAD
  const y = (v) => H - PAD - ((v - mn) / span) * (H - PAD * 2 - 14)
  const path = (key) => series.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ')
  return (
    <div>
      <div style={{ ...ROTULO, margin: '14px 0 6px' }}>Evolución del período</div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
        <line x1="0" y1={H - PAD} x2={W} y2={H - PAD} stroke={P.line} strokeWidth="1" />
        <path d={`${path('v')} L${x(series.length - 1)},${H - PAD} L${PAD},${H - PAD} Z`} fill="rgba(30,24,64,.06)" />
        <path d={path('v')} fill="none" stroke={P.brand} strokeWidth="2.2" />
        <path d={path('nd')} fill="none" stroke={P.ink3} strokeWidth="1.4" strokeDasharray="4 4" />
        <text x={PAD} y="11" fontSize="10" fill={P.ink3}>— tu cartera &nbsp; - - plata aportada (la brecha es la ganancia)</text>
      </svg>
    </div>
  )
}
