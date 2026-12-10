// PanelDelRegistro — qué es Rendi y qué ofrece, al lado del formulario de
// «Registrarse» (pages/Login.jsx).
// ════════════════════════════════════════════════════════════════════════════
// 🔴 POR QUÉ (campaña de Meta, diciembre 2026). El botón «Registrarte» de los
// anuncios manda a /login?mode=register. Ahí había sólo el formulario: nombre,
// mail, contraseña y la casilla de los legales, sin una palabra de qué es Rendi
// ni de la oferta del anuncio. En noviembre, con el anuncio mandando a la
// portada, de 159 visitas salieron 2 formularios: quien llega frío necesita ver
// en la misma pantalla qué es y que la prueba es gratis y sin tarjeta.
//
// Cómo se ve, sin un archivo por tamaño de pantalla (frontend/CLAUDE.md, R6):
//   · celular: arriba del formulario y compacto (el logo, la oferta, el título,
//     la bajada y las cuatro ventajas como etiquetas) para que el formulario
//     empiece sin bajar;
//   · compu (lg): columna a la izquierda del formulario, con cada ventaja y su
//     detalle, y la prueba en una línea.
// Generación nueva del sistema visual: Geist, rótulos en sans sentence-case,
// radios de la escala (`rounded-xl`, `rounded-full`), colores del tema.
//
// Los textos no se escriben acá: salen de data/propuesta.js (lo que es Rendi)
// y de data/prueba.js (la oferta y la prueba). El título y la bajada cambian
// según el anuncio que trajo a la persona (textoDelRegistro). No toca el formulario ni lo que
// se mide al registrarse (eso es de Login.jsx y AuthContext.jsx).

import { BellRing, CandlestickChart, Check, CircleDollarSign, Sparkles } from 'lucide-react'
import RendiLogo from './RendiLogo'
import { REGISTRO_VENTAJAS, textoDelRegistro } from '../data/propuesta'
import { OFERTA, PRUEBA_EN_UNA_LINEA } from '../data/prueba'
import { anuncioDeLaDireccion, origenParaElRegistro } from '../utils/origen'

// El anuncio que trajo a la persona: el de esta dirección y, si no trae uno, el
// guardado al entrar (pudo pasar antes por la portada). Nunca tira.
function anuncioDeLaVisita() {
  try {
    return anuncioDeLaDireccion(window.location.search) || origenParaElRegistro()?.origen_anuncio || null
  } catch { return null }
}

const ICONOS = { dolar: CircleDollarSign, velas: CandlestickChart, alerta: BellRing, ia: Sparkles }

export default function PanelDelRegistro() {
  // El título contesta lo que dijo el anuncio (ver REGISTRO_SP500).
  const { titulo, bajada } = textoDelRegistro(anuncioDeLaVisita())
  return (
    <section aria-labelledby="registro-titulo" className="mb-3 lg:mb-0 text-center lg:text-left">
      <div className="flex items-center justify-center lg:justify-start gap-2 lg:gap-3 mb-2.5 lg:mb-10">
        {/* Un solo tamaño: RendiLogo dibuja con `display: block` en línea, que le
            gana a una clase `hidden`; dos logos por tamaño de pantalla se verían
            los dos. */}
        <RendiLogo size={26} />
        <span className="text-lg lg:text-2xl font-bold text-ink-0 tracking-tight">rendi</span>
      </div>

      <p className="inline-flex items-center gap-1.5 rounded-full bg-data-violet/10 border border-data-violet/30 text-data-violet text-[12.5px] lg:text-[13px] font-medium px-2.5 py-0.5 lg:py-1 mb-2 lg:mb-4">
        <Check size={13} strokeWidth={2.4} aria-hidden="true" />
        {OFERTA}
      </p>

      <h1 id="registro-titulo" className="text-[22px] lg:text-[40px] leading-tight lg:leading-[1.08] font-semibold tracking-tight text-ink-0 text-balance mb-1 lg:mb-4">
        {titulo}
      </h1>
      <p className="text-[13.5px] lg:text-[16.5px] leading-snug lg:leading-relaxed text-ink-1 max-w-[34em] mx-auto lg:mx-0 mb-2 lg:mb-8">
        {bajada}
      </p>

      {/* Celular: las ventajas en una línea de tildes (dos renglones como
          mucho), sin recuadro: cada renglón que se ahorra acá es formulario que
          se ve sin bajar. */}
      <ul className="lg:hidden flex flex-wrap justify-center gap-x-3 gap-y-0.5" aria-label="Lo que te da Rendi">
        {REGISTRO_VENTAJAS.map(v => (
          <li key={v.icono} className="inline-flex items-center gap-1 text-[12.5px] leading-[18px] text-ink-1">
            <Check size={12} strokeWidth={2.4} className="shrink-0 text-rendi-pos" aria-hidden="true" />
            {v.corto}
          </li>
        ))}
      </ul>

      {/* Compu: cada ventaja con su detalle. */}
      <ul className="hidden lg:grid gap-5" aria-label="Lo que te da Rendi">
        {REGISTRO_VENTAJAS.map(v => {
          const Icono = ICONOS[v.icono]
          return (
            <li key={v.icono} className="flex gap-3.5 items-start">
              <span className="w-9 h-9 shrink-0 rounded-xl bg-data-violet/10 border border-data-violet/25 text-data-violet grid place-items-center" aria-hidden="true">
                <Icono size={17} strokeWidth={1.9} />
              </span>
              <div className="min-w-0">
                <p className="text-[15px] font-medium text-ink-0">{v.titulo}</p>
                <p className="text-[13.5px] text-ink-2 leading-relaxed">{v.detalle}</p>
              </div>
            </li>
          )
        })}
      </ul>

      <p className="hidden lg:block text-[13px] text-ink-2 mt-8 pt-5 border-t border-line/70">{PRUEBA_EN_UNA_LINEA}</p>
    </section>
  )
}
