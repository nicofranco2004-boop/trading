// Guia — índice del manual de Rendi. Página /guia.
// ════════════════════════════════════════════════════════════════════════════
// Hub de las 6 secciones del manual. Cada card linkea a su sub-página.
// Linkeado desde:
//   - Landing.jsx → botón "Ver guía completa" en HowItWorks
//   - Sidebar.jsx → item "Guía" en el footer (users logueados)

import { Link } from 'react-router-dom'
import {
  Rocket, Briefcase, Compass, Bell, UserCog,
  ArrowRight, BookOpen, Users,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import CabeceraPublica, { SoloVisitantes } from '../components/CabeceraPublica'
import PageMeta from '../components/PageMeta'
import { MervallEIcono } from '../components/ai/MervallE'
import { LINK_DEL_DEMO } from '../utils/linkDeRegistro'

// Sección EXTRA para cuentas de asesor. No va en SECTIONS porque no se le muestra a
// un usuario común: el índice la antepone solo si el tier es 'advisor', y a quien
// llega sin sesión se la ofrece aparte, debajo de la grilla. Lo operativo
// (cargar posiciones, vender, marcar depósitos) NO se duplica — el asesor hace todo eso
// adentro de cada cliente, así que le sirven las MISMAS secciones de abajo.
const SECCION_ASESORES = {
  to: '/guia/asesores',
  icon: Users,
  title: 'Para asesores',
  desc: 'Tu libro, clientes, grupos dinámicos, operar sobre un grupo entero, alertas e informes con tu marca.',
}

// Mantener esta lista alineada con las sub-páginas de pages/guia/ y con
// los links prev/next dentro de cada sub-página.
const SECTIONS = [
  {
    n: 1,
    to: '/guia/empezar',
    icon: Rocket,
    title: 'Empezar',
    desc: 'Crear cuenta, agregar broker, importar CSV o cargar tu primera operación manual.',
    descAsesor: 'Agregar el broker, importar el CSV y cargar la primera operación — adentro de la cuenta de cada cliente.',
  },
  {
    n: 2,
    to: '/guia/cartera-y-operaciones',
    icon: Briefcase,
    title: 'Cartera y operaciones',
    desc: 'Posiciones, compra/venta con FIFO, bonos AR, CEDEARs, crypto y resumen mensual.',
    descAsesor: 'La cartera de cada cliente: comprar y vender con FIFO, bonos AR, CEDEARs y marcarle los depósitos.',
  },
  {
    n: 3,
    to: '/guia/insights-y-reportes',
    icon: Compass,
    title: 'Métricas y reportes',
    desc: 'Las 5 cards de análisis, timeline histórico, detectores de comportamiento y export CSV.',
    descAsesor: 'El análisis de cada cliente con lente Pro: qué mirar antes de llamarlo y qué mandarle en el informe.',
  },
  {
    n: 4,
    to: '/guia/coach-ia',
    icon: MervallEIcono,
    title: 'Mervall-E AI',
    desc: '12 preguntas guiadas, chat libre (Pro), registrar operaciones por chat, memoria persistente y cuotas semanales.',
    descAsesor: 'A tu nivel responde sobre TODO tu libro ("¿a quiénes les pega esta noticia?"); adentro de un cliente, sobre su cartera.',
  },
  {
    n: 5,
    to: '/guia/novedades',
    icon: Bell,
    title: 'Novedades y alertas',
    desc: 'Eventos del mercado, noticias filtradas por tus tickers, noticias macro generales y alertas de precio objetivo o variación %.',
    descAsesor: 'Novedades de los activos de todos tus clientes juntos. Tu única alerta hoy: cuando la cartera de un cliente sube o baja X%.',
  },
  {
    n: 6,
    to: '/guia/cuenta-y-planes',
    icon: UserCog,
    title: 'Cuenta y planes',
    desc: 'Configuración, planes Plus y Pro, cambio de plan, cancelación y push notifications.',
    descAsesor: 'Tus datos, seguridad, moneda de valuación y notificaciones. Los planes Plus y Pro no son los tuyos.',
  },
]

export default function Guia() {
  // Misma entrada "Guía" en el sidebar para todos; lo que cambia es QUÉ ve cada uno.
  // El asesor arranca por su sección propia y sigue con las mismas de siempre, porque
  // adentro de un cliente opera igual que un usuario.
  const { user } = useAuth()
  const esAsesor = user?.tier === 'advisor'
  const secciones = esAsesor ? [SECCION_ASESORES, ...SECTIONS] : SECTIONS
  return (
    <div className="min-h-screen bg-bg-0 text-ink-0">
      <PageMeta
        title="Guía completa de Rendi — Manual de uso"
        description="Cómo usar Rendi paso a paso: cargar operaciones, importar CSV, métricas, Mervall-E AI y tu suscripción. Manual para inversores argentinos."
        canonical="/guia"
      />

      <CabeceraPublica ancho="max-w-4xl">
        <Link to="/planes" className="text-ink-2 hover:text-ink-0">Planes</Link>
        <Link to="/login" className="text-ink-2 hover:text-ink-0">Iniciar sesión</Link>
      </CabeceraPublica>

      <main className="max-w-4xl mx-auto px-6 py-12 md:py-16">

        {/* Hero */}
        <section className="mb-12 text-center">
          <div className="inline-flex items-center gap-2 mb-4 px-3 py-1 rounded-full bg-data-violet/10 border border-data-violet/30">
            <BookOpen size={14} strokeWidth={1.75} className="text-data-violet" />
            <span className="text-[12px] text-data-violet font-medium">
              Guía completa
            </span>
          </div>
          <h1 className="text-3xl md:text-5xl font-semibold tracking-tight mb-4 text-ink-0">
            {esAsesor ? 'Cómo usar Rendi como asesor' : 'Cómo usar Rendi'}
          </h1>
          <p className="text-base md:text-lg text-ink-2 max-w-2xl mx-auto leading-relaxed">
            {esAsesor
              ? `Empezá por la sección de asesores: tu libro, tus clientes y los grupos. El resto es igual que para cualquier usuario — cargar posiciones, vender, marcar depósitos — solo que lo hacés adentro de cada cliente. ${secciones.length} secciones, lectura de 5-10 min cada una.`
              : `Todo lo que necesitás saber para sacarle el jugo a Rendi. Desde cargar tu primera operación hasta usar Mervall-E AI con memoria. ${SECTIONS.length} secciones, lectura de 5-10 min cada una.`}
          </p>
        </section>

        {/* Grid de secciones */}
        <section>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {secciones.map((s, i) => {
              const Icon = s.icon
              return (
                <Link
                  key={s.to}
                  to={s.to}
                  className="block border border-line/60 hover:border-data-violet/40 hover:bg-data-violet/[0.03] rounded-lg p-6 transition-colors group"
                >
                  <div className="flex items-start gap-4">
                    <div className="w-10 h-10 rounded-md bg-data-violet/10 flex items-center justify-center flex-shrink-0 group-hover:bg-data-violet/15 transition-colors">
                      <Icon size={18} strokeWidth={1.75} className="text-data-violet" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-[12.5px] text-ink-2 font-medium">
                          {esAsesor ? `${i + 1} de ${secciones.length}` : `${s.n} de ${SECTIONS.length}`}
                        </span>
                      </div>
                      <h2 className="text-lg font-semibold text-ink-0 mb-1.5 group-hover:text-data-violet transition-colors">
                        {s.title}
                      </h2>
                      <p className="text-sm text-ink-2 leading-relaxed mb-3">
                        {/* Las secciones compartidas tienen DOS bajadas: el asesor
                            hace lo mismo pero adentro de un cliente, y en tres casos
                            (IA, alertas, planes) lo del usuario directamente no
                            aplica a su cuenta. Ver AdvisorNote. */}
                        {(esAsesor && s.descAsesor) || s.desc}
                      </p>
                      <div className="inline-flex items-center gap-1.5 text-xs text-data-violet font-medium">
                        Leer sección
                        <ArrowRight size={12} strokeWidth={1.75} className="group-hover:translate-x-0.5 transition-transform" />
                      </div>
                    </div>
                  </div>
                </Link>
              )
            })}
          </div>

          {/* La guía para asesores, para quien llega SIN sesión. Con cuenta de
              asesor ya es la primera tarjeta de la grilla (arriba); a un usuario
              común con sesión no se le ofrece, porque no aplica a su cuenta. Sin
              este link, ninguna página pública enlazaba /guia/asesores: para
              Google y para un asesor que todavía no tiene cuenta, no existía
              (auditoría SEO del 16/11/2026). */}
          <SoloVisitantes>
            <Link
              to={SECCION_ASESORES.to}
              className="mt-4 flex items-center gap-4 border border-line/60 hover:border-data-violet/40 hover:bg-data-violet/[0.03] rounded-lg px-6 py-4 transition-colors group"
            >
              <div className="w-10 h-10 rounded bg-data-violet/10 flex items-center justify-center flex-shrink-0 group-hover:bg-data-violet/15 transition-colors">
                <Users size={18} strokeWidth={1.75} className="text-data-violet" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-ink-0 group-hover:text-data-violet transition-colors">
                  ¿Sos asesor financiero? Guía para asesores
                </p>
                <p className="text-xs text-ink-2 leading-relaxed mt-0.5">{SECCION_ASESORES.desc}</p>
              </div>
              <ArrowRight size={14} strokeWidth={1.75} className="text-data-violet flex-shrink-0 group-hover:translate-x-0.5 transition-transform" />
            </Link>
          </SoloVisitantes>
        </section>

        {/* Recursos rápidos */}
        <section className="mt-12 pt-10 border-t border-line/40">
          <h2 className="text-sm text-ink-3 mb-4 font-medium">
            Recursos rápidos
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Con sesión, "Probar demo" te cambiaba tu cuenta por la de la demo
                (hasta 12 h) y "Preguntas frecuentes" caía en el Inicio de la app:
                las preguntas viven en la portada pública. */}
            <SoloVisitantes>
            <a
              href={LINK_DEL_DEMO}
              className="block border border-line/60 hover:border-line-3 rounded-sm px-4 py-3 transition-colors"
            >
              <div className="text-sm font-medium text-ink-1 mb-0.5">Probar demo</div>
              <div className="text-xs text-ink-3">Sin cuenta. Sin compromiso.</div>
            </a>
            <Link
              to="/#faq"
              className="block border border-line/60 hover:border-line-3 rounded-sm px-4 py-3 transition-colors"
            >
              <div className="text-sm font-medium text-ink-1 mb-0.5">Preguntas frecuentes</div>
              <div className="text-xs text-ink-3">Lo que más nos consultan.</div>
            </Link>
            </SoloVisitantes>
            <Link
              to="/planes"
              className="block border border-line/60 hover:border-line-3 rounded-sm px-4 py-3 transition-colors"
            >
              <div className="text-sm font-medium text-ink-1 mb-0.5">
                {esAsesor ? 'Tu Plan Asesor' : 'Planes y precios'}
              </div>
              {/* Plus/Pro son los planes INDIVIDUALES (el Free ya no se ofrece desde
                  el 22/09): al asesor no le aplican
                  (la pantalla /planes ya se lo dice, ver Planes.jsx). */}
              <div className="text-xs text-ink-3">
                {esAsesor ? 'Plus y Pro no son los tuyos.' : 'Plus y Pro.'}
              </div>
            </Link>
          </div>
        </section>

      </main>

      <footer className="border-t border-line mt-16">
        <div className="max-w-4xl mx-auto px-6 py-6 flex items-center justify-between text-xs text-ink-3">
          <Link to="/" className="hover:text-ink-1">← Volver al inicio</Link>
          <div className="flex items-center gap-4">
            <Link to="/planes" className="hover:text-ink-1">Planes</Link>
            <Link to="/terminos" className="hover:text-ink-1">Términos</Link>
          </div>
        </div>
      </footer>
    </div>
  )
}
