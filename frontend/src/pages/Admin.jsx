import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Shield, ShieldCheck, Users, Activity, Database, Trash2, RefreshCw, Check, Clock, Sparkles, TrendingUp, RotateCcw, AlertTriangle, Mail, MailX, Send, Gift, Search, MessageSquare, Download, Info } from 'lucide-react'
import { api } from '../utils/api'
import { filtrarFilas, contarCaen, contarFrenadas } from '../utils/fxPanel'
import {
  enviarEnTandas, textoDeProgreso, esperar, ESPERA_TRAS_CORTE_MS, tomarEnvio, soltarEnvio,
  avanceEnvio, estadoEnvio, ultimoResultado, suscribirEnvios,
} from '../utils/envioEnTandas'
import StatCard from '../components/StatCard'
import UsoDeRendi from '../components/admin/UsoDeRendi'
import RegistrosPorOrigen from '../components/admin/RegistrosPorOrigen'
import OrigenDelUsuario from '../components/admin/OrigenDelUsuario'
import VigiaDiasPanel from '../components/admin/VigiaDias'
import InterruptorAdmin, { MoverEntreBrokersPanel, BotWhatsappPanel } from '../components/admin/InterruptorAdmin'
import { PageSkeleton } from '../components/Skeleton'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../components/Toast'
import { pctTxt, pctVar } from '../utils/format'
import { hoyISO } from '../utils/fecha'
import { Link } from 'react-router-dom'
import { confirmar } from '../utils/confirmar'

// Nombre de cada plan, en un solo lugar. Estaba escrito inline en tres sitios
// del grant y ninguno contemplaba 'advisor', asi que el Plan Asesor se
// anunciaba como Plus (en los confirms) o como Pro (en el mail al usuario).
const PLAN_LABEL = { free: 'Free', plus: 'Plus', pro: 'Pro', advisor: 'Asesor', admin: 'Admin' }

export default function Admin() {
  const { user } = useAuth()
  const [stats, setStats] = useState(null)
  const [users, setUsers] = useState([])
  const [conversion, setConversion] = useState(null)
  const [trialFunnel, setTrialFunnel] = useState(null)
  const [trialProgress, setTrialProgress] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [searchResults, setSearchResults] = useState(null)   // null = sin búsqueda activa
  const [searching, setSearching] = useState(false)
  const searchSeq = useRef(0)   // guard anti-carrera: sólo la última búsqueda pisa el estado
  // Lo mismo para la carga de la página: "Actualizar" y después "Aprobar" lanzan
  // dos cargas, y la que vuelve última no tiene por qué ser la más nueva.
  const cargaSeq = useRef(0)
  const yaCargo = useRef(false)   // el esqueleto de carga, sólo la primera vez
  const toast = useToast()

  useEffect(() => { load() }, [])

  // Búsqueda server-side (debounced) — encontrar a alguien entre miles sin scrollear.
  // Query vacío = null → la tabla vuelve a mostrar la lista completa.
  useEffect(() => {
    const q = query.trim()
    if (!q) { setSearchResults(null); setSearching(false); return }
    setSearching(true)
    const t = setTimeout(async () => {
      const seq = ++searchSeq.current    // esta corrida gana sobre las anteriores en vuelo
      try {
        const res = await runSearch(q) || []
        if (seq === searchSeq.current) setSearchResults(res)   // ignorá si ya hay una más nueva
      } catch (e) {
        if (seq === searchSeq.current) { setSearchResults([]); toast.push('Error buscando: ' + e.message, { type: 'error' }) }
      } finally {
        if (seq === searchSeq.current) setSearching(false)
      }
    }, 300)
    return () => clearTimeout(t)
  }, [query])

  async function load() {
    const n = ++cargaSeq.current
    setLoading(true)
    setError('')
    // ⭐ El `Promise.all` espera al MÁS LENTO, así que cada cosa que se le
    // suma acá es una forma nueva de que /admin no abra. Pasó, y feo: el
    // resumen de las pruebas hacía una consulta sin índice, tardaba minutos, y
    // la página entera se quedaba en el esqueleto de carga SIN UN SOLO ERROR —
    // ni en pantalla ni en la consola, porque nada falla: espera.
    //
    // Por eso acá adentro va sólo lo que la página NO PUEDE dibujar sin ello.
    // Todo panel que sea un agregado se pide aparte y se dibuja cuando llega.
    try {
      const [s, u, c, t] = await Promise.all([
        api.get('/admin/stats'),
        api.get('/admin/users'),
        api.get('/admin/plan/conversion').catch(() => null),  // optional, no romper si falla
        api.get('/admin/billing/trial-funnel?days=90').catch(() => null),
      ])
      if (n !== cargaSeq.current) return
      setStats(s)
      setUsers(u)
      setConversion(c)
      setTrialFunnel(t)
    } catch (e) {
      if (n === cargaSeq.current) setError(e.message)
    } finally {
      if (n === cargaSeq.current) {
        setLoading(false)
        yaCargo.current = true
      }
    }
    // Sin `await`: la página ya se dibujó y este panel se completa solo.
    cargarPruebas()
  }

  async function cargarPruebas() {
    setTrialProgress(null)
    try {
      setTrialProgress(await api.get('/admin/billing/trial-progress?days=30'))
    } catch (e) {
      // Que el panel diga que NO PUDO, en vez de quedarse en blanco haciendo
      // creer que no hay ninguna prueba.
      setTrialProgress({ error: e?.message || 'no respondió' })
    }
  }

  const [giftPickerFor, setGiftPickerFor] = useState(null)   // userId con el picker de plan abierto
  const [origenAbierto, setOrigenAbierto] = useState(() => new Set())   // userIds con «De dónde llegó» abierto (botón ⓘ): varios a la vez, para comparar
  const alternarOrigen = (id) => setOrigenAbierto(prev => {
    const sig = new Set(prev)
    if (sig.has(id)) sig.delete(id); else sig.add(id)
    return sig
  })

  const SEARCH_LIMIT = 100   // tope del backend; si vienen 100 avisamos que refine
  function runSearch(q) {
    return api.get(`/admin/users/search?q=${encodeURIComponent(q)}&limit=${SEARCH_LIMIT}`)
  }

  // Tras una acción (regalar/aprobar/borrar/restaurar): recargar la lista y, si hay
  // una búsqueda activa, re-correrla para reflejar el cambio en los resultados.
  async function refresh() {
    await load()
    const q = query.trim()
    if (q) {
      const seq = ++searchSeq.current
      try { const res = await runSearch(q) || []; if (seq === searchSeq.current) setSearchResults(res) } catch { /* noop */ }
    }
  }

  // Lista de mails para el "público personalizado" de Meta (anuncios). El
  // backend arma el CSV con las columnas que Meta reconoce solas.
  const [bajandoMails, setBajandoMails] = useState(false)
  async function bajarMailsMeta() {
    setBajandoMails(true)
    try {
      const blob = await api.getBlob('/admin/users/mails-meta.csv')
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      // El día de Argentina (utils/fecha): con toISOString, después de las 21 h
      // el archivo salía con la fecha de mañana.
      a.download = `rendi_mails_meta_${hoyISO()}.csv`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } catch (e) {
      toast.push('No se pudo bajar la lista: ' + e.message, { type: 'error' })
    } finally {
      setBajandoMails(false)
    }
  }

  async function approveUser(u) {
    if (!await confirmar(`¿Aprobar a ${u.email}? Una vez aprobado podrá iniciar sesión.`)) return
    try {
      await api.post(`/admin/users/${u.id}/approve`)
      refresh()
    } catch (e) {
      toast.push('Ocurrió un error: ' + e.message, { type: 'error' })
    }
  }

  async function deleteUser(u) {
    if (u.is_admin) return
    if (!await confirmar(`¿Eliminar la cuenta de ${u.email} junto a todos sus datos? Esta acción no se puede deshacer.`)) return
    try {
      await api.delete(`/admin/users/${u.id}`)
      refresh()
    } catch (e) {
      toast.push('Ocurrió un error: ' + e.message, { type: 'error' })
    }
  }

  async function cambiarMails(u, recibe) {
    try {
      if (!await cambiarMailsPromocionales({ u, recibe, confirmar, pedir: api.post })) return
      toast.push(recibe
        ? `${u.email} vuelve a recibir los mails promocionales.`
        : `Listo: no le vas a mandar más mails promocionales a ${u.email}.`, { type: 'success' })
      refresh()
    } catch (e) {
      toast.push('Ocurrió un error: ' + e.message, { type: 'error' })
    }
  }

  async function grantComp(u, plan) {
    setGiftPickerFor(null)
    const days = 30
    // ⚠️ Antes: `plan === 'pro' ? 'Pro' : 'Plus'`. El Plan Asesor se sumó al
    // picker pero no acá, así que caía en el else: al regalar ASESOR, los dos
    // confirms y el toast decían "Plus". Nico apretó "Asesor" y leyó "Extender
    // 30 días → Plus", que es exactamente lo que NO quería hacer, y canceló.
    const planLabel = PLAN_LABEL[plan] || plan
    const esAsesor = plan === 'advisor'
    if (!await confirmar(
      `¿Dar ${planLabel} por ${days} días a ${u.email}? Es de cortesía (gratis) y se vence solo.`
      + (esAsesor ? '\n\nEl Plan Asesor REEMPLAZA el plan de usuario que tenga y le habilita Clientes.' : '')
    )) return
    const url = `/admin/billing/grant-comp?email=${encodeURIComponent(u.email)}&plan=${plan}&days=${days}`
    try {
      let res = await api.post(url)
      if (res?.ok === false && res?.reason === 'credit_already_active') {
        // El caso más común es querer SUBIR de plan (Plus→Pro) a alguien con un
        // plan vigente. El mensaje viejo decía solo "¿Sumar 30 días más?" — no
        // mencionaba el cambio de plan, así que el admin lo cancelaba y el grant
        // "no hacía nada". Ahora distingue upgrade de extensión y muestra la
        // fecha resultante exacta (la calcula el backend en would_be_active_until).
        const cur = res.current_plan
        const hasta = (res.credit_active_until || '').slice(0, 10)
        const nuevoHasta = (res.would_be_active_until || '').slice(0, 10)
        // Tres casos distintos, y antes dos se contaban como el mismo:
        //  1. Mismo plan            → es una EXTENSIÓN.
        //  2. Otro plan             → es un REEMPLAZO (el que tenía se va).
        //  3. Sin plan ancla (null) → tiene tiempo activo pero NINGÚN plan
        //     colgado: es el estado normal de quien está en prueba gratis (ver
        //     project_free_trial). Caía en la rama 1 y afirmaba "ya tiene Plus
        //     activo" sobre un usuario que la tabla de al lado muestra en free.
        let msg
        if (!cur) {
          msg = `${u.email} tiene un período activo hasta ${hasta}, sin plan asociado`
              + ` (típico de una prueba gratis).\n\n`
              + `Darle ${planLabel} lo reemplaza: queda ${planLabel} hasta ${nuevoHasta}.`
        } else if (cur !== plan) {
          msg = `${u.email} tiene ${PLAN_LABEL[cur] || cur} activo (vence ${hasta}).\n\n`
              + `Al darle ${planLabel}, ${PLAN_LABEL[cur] || cur} SE VA y queda ${planLabel} hasta ${nuevoHasta}.`
        } else {
          msg = `${u.email} ya tiene ${planLabel} activo (vence ${hasta}).\n\n`
              + `Extender ${days} días → ${planLabel} hasta ${nuevoHasta}.`
        }
        // Al CAMBIAR de plan los días arrancan hoy (pedido de Nico: "30 exactos"),
        // así que si le quedaba MÁS que eso, el cambio le acorta el vencimiento.
        // Es la única forma de que le saque algo sin querer → se avisa fuerte y
        // decide él, con las dos fechas a la vista.
        if (nuevoHasta && hasta && nuevoHasta < hasta) {
          msg += `\n\n⚠️ OJO: hoy le queda hasta ${hasta} y le va a quedar hasta ${nuevoHasta}.`
               + ` Le estás ACORTANDO el acceso (los ${days} días del plan nuevo arrancan hoy).`
        }
        if (esAsesor) msg += '\n\nAdemás le habilita Clientes y su cuenta pasa a ser el libro.'
        if (!await confirmar(msg)) return
        res = await api.post(url + '&force=true')
      }
      if (res?.ok) {
        toast.push(res.detail || `${planLabel} otorgado a ${u.email}.`, { type: 'success' })
      } else {
        toast.push(res?.detail || 'No se pudo otorgar el plan.', { type: 'warn' })
      }
      refresh()
    } catch (e) {
      toast.push('Ocurrió un error: ' + e.message, { type: 'error' })
    }
  }

  async function restoreTier(u) {
    if (!await confirmar(`¿Restaurar el plan de ${u.email}? Usa el crédito que ya pagó (vigente), no recobra ni mueve fechas.`)) return
    try {
      const res = await api.post('/admin/billing/restore-tier?email=' + encodeURIComponent(u.email))
      if (res?.ok && res?.changed) {
        toast.push(`Plan restaurado a ${res.after_tier} para ${u.email}.`, { type: 'success' })
      } else if (res?.ok) {
        toast.push(res.detail || 'Sin cambios: el tier ya estaba alineado.', { type: 'info' })
      } else {
        toast.push(res?.detail || 'No se pudo restaurar el plan.', { type: 'warn' })
      }
      refresh()
    } catch (e) {
      toast.push('Ocurrió un error: ' + e.message, { type: 'error' })
    }
  }

  if (!user?.is_admin) {
    return (
      <div className="page-shell max-w-3xl">
        <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl p-6 text-center">
          <Shield className="mx-auto text-red-500 mb-2" size={28} />
          <p className="text-red-700 dark:text-red-300 font-medium">Acceso restringido</p>
          <p className="text-xs text-red-600/70 dark:text-red-400/70 mt-1">Esta sección está reservada para administradores.</p>
        </div>
      </div>
    )
  }

  // Sólo la PRIMERA carga: "Actualizar" (o aprobar, borrar, regalar un plan,
  // que recargan la lista) no puede desarmar la página, porque con ella se
  // desarman los paneles de mails a mitad de un envío. Aunque la primera haya
  // fallado: los paneles ya se ven y pueden estar mandando.
  if (loading && !yaCargo.current) return <PageSkeleton />

  const affected = users.filter(u => u.billing_affected)
  const searchActive = query.trim().length > 0
  const displayed = searchActive ? (searchResults || []) : users

  return (
    <div className="page-shell space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Shield size={22} className="text-rendi-accent" />
          <h1 className="text-xl font-bold text-ink-0">Panel de administración</h1>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="flex items-center gap-1 text-xs text-ink-3 hover:text-ink-0 dark:hover:text-ink-0 px-2 py-1 rounded-md hover:bg-bg-2 dark:hover:bg-bg-2/40 disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {loading ? 'Actualizando…' : 'Actualizar'}
        </button>
      </div>

      {error && (
        <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl p-4 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {stats && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <StatCard label="Usuarios totales" value={stats.users_total} sub={`${stats.users_admin} admin · ${stats.users_last_7d} nuevos en 7 días`} />
            <StatCard label="Pendientes de aprobación" value={stats.users_pending ?? 0} sub={stats.users_pending > 0 ? 'Requieren acción' : 'Sin solicitudes pendientes'} />
            <StatCard label="Iniciaron sesión (7 días)" value={stats.active_last_7d} sub="Hoy y los 6 días anteriores · sin admins ni cuentas de prueba" />
            <StatCard label="Posiciones" value={stats.positions_total} sub={`${stats.brokers_total} brokers configurados`} />
            <StatCard label="Operaciones" value={stats.operations_total} sub={`${stats.monthly_total} registros mensuales`} />
          </div>

          <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 shadow-sm dark:shadow-none rounded-xl p-5">
            <div className="flex items-center gap-2 mb-3">
              <Activity size={16} className="text-ink-3" />
              <h2 className="font-semibold text-ink-0">Estado del sistema</h2>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
              <Row label="Registro público">
                <span className={stats.registration_open ? 'text-emerald-500' : 'text-amber-500'}>
                  {stats.registration_open ? 'Habilitado · cualquier usuario puede registrarse' : 'Deshabilitado · solo el admin crea cuentas'}
                </span>
              </Row>
              <Row label="Snapshots almacenados"><Database size={12} className="inline text-ink-3" /> {stats.snapshots_total}</Row>
              <Row label="Tasa de actividad (7 días)">
                {/* Sobre quienes PUEDEN entrar (mail confirmado, sin admins ni
                    cuentas de prueba): antes dividía por "Usuarios totales", que
                    suma cuentas sin confirmar y bajaba la tasa sin motivo. */}
                {stats.active_base > 0 ? pctTxt((stats.active_last_7d / stats.active_base) * 100, 0) : '—'}
              </Row>
            </div>
          </div>

          <UsoDeRendi onElegirUsuario={email => {
            setQuery(email)
            document.getElementById('tabla-usuarios')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }} />

          <RegistrosPorOrigen />

          {/* ── Embudo de activación ─────────────────────────────────────── */}
          {stats.activation && (
            <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 shadow-sm dark:shadow-none rounded-xl p-5">
              <div className="flex items-center gap-2 mb-1">
                <Activity size={16} className="text-ink-3" />
                <h2 className="font-semibold text-ink-0">Embudo de activación</h2>
              </div>
              <p className="text-xs text-ink-3 mb-4">
                Usuarios reales (verificados, sin admins ni cuentas de test). Muestra en qué escalón se cae la gente camino al “aha”.
              </p>
              {(() => {
                const a = stats.activation
                const base = a.verified_real || 0
                const steps = [
                  { label: 'Verificó email', n: a.verified_real },
                  { label: 'Creó un broker', n: a.with_broker },
                  { label: 'Cargó una posición', n: a.with_position },
                  { label: 'Cargó ≥1 operación', n: a.with_operation },
                  { label: 'Cargó ≥2 operaciones', n: a.with_2plus_operations },
                ]
                return (
                  <div className="space-y-2">
                    {steps.map((s, i) => {
                      const pct = base > 0 ? Math.round((s.n / base) * 100) : 0
                      const prev = i > 0 ? steps[i - 1].n : s.n
                      const drop = prev > 0 ? Math.round(((prev - s.n) / prev) * 100) : 0
                      return (
                        <div key={s.label} className="flex items-center gap-3">
                          <div className="w-36 sm:w-44 text-sm text-ink-1 flex-shrink-0">{s.label}</div>
                          <div className="flex-1 h-6 bg-bg-1 dark:bg-bg-1/60 rounded overflow-hidden min-w-0">
                            <div className="h-full bg-data-violet/70 rounded" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="w-24 text-right text-sm tabular flex-shrink-0">
                            <span className="text-ink-0 font-medium">{s.n}</span>
                            <span className="text-ink-3"> · {pctTxt(pct)}</span>
                          </div>
                          <div className="w-14 text-right text-xs tabular text-rendi-neg flex-shrink-0">
                            {i > 0 && drop > 0 ? `−${pctTxt(drop)}` : ''}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )
              })()}
            </div>
          )}
        </>
      )}

      {/* ── Conversión Pro (paywall analytics) ─────────────────────────── */}
      <ConversionPanel data={conversion} />
      <TrialFunnelPanel data={trialFunnel} />
      <PruebasResumen data={trialProgress} />

      {/* ── Aviso de los cambios en la política de privacidad (texto fijo) ── */}
      <AvisoPrivacidadPanel toast={toast} />

      {/* ── Broadcast: mail custom que vos escribís a los usuarios ── */}
      <BroadcastPanel toast={toast} />

      {/* ── Re-engagement: mail a usuarios que no importaron su historial ── */}
      <ReengagementPanel toast={toast} />

      {/* ── Feedback: "¿qué te está pareciendo Rendi?" a los que están en la prueba ── */}
      <FeedbackPruebaPanel toast={toast} />

      {/* ── Cuentas en pausa: terminó la prueba y no eligieron plan ── */}
      <ReactivarPausaPanel toast={toast} />

      {/* ── Campaña regalo Pro: avisar que les regalamos un mes + cargá historial ── */}
      <TrialInvitePanel toast={toast} />
      <GiftPlanPanel toast={toast} />

      {/* ── Regalo masivo: N días de plan a todas las cuentas que no pagan ── */}
      <RegaloMasivoPanel toast={toast} />

      {/* ── Vigía: planes que vencen más tarde de lo que pagaron ── */}
      <VigiaDiasPanel toast={toast} />

      {/* ── Backup manual (S3) — hacelo ANTES de cualquier recompute/repair ── */}
      <BackupPanel toast={toast} />

      {/* Herramienta de una sola vez para el 1/11/2026. Se saca después. */}
      <div className="mb-5">
        <FinDelBeta />
      </div>


      {/* ── Backfill: recomputar posiciones de cuentas ya importadas (FIFO + amort) ── */}
      <BackfillPanel toast={toast} />

      <MtmBackfillPanel toast={toast} />

      <CurrencyBackfillPanel toast={toast} />

      <AlcanceAuditoriaPanel toast={toast} />
      <RepairInteresPfPanel toast={toast} />
      <ResultadoDosMonedasPanel toast={toast} />
      <RepairCaja1415Panel toast={toast} />
      <VelasPanel toast={toast} />
      <FciRefreshPanel toast={toast} />
      <AvisoRatioPanel toast={toast} />
      <MoverEntreBrokersPanel toast={toast} />
      <BotWhatsappPanel toast={toast} />
      <MtmAuditPanel toast={toast} />
      <FxMigratePanel toast={toast} />

      <RepairUserPanel toast={toast} />

      <ResetUserPanel toast={toast} />

      <MassRepairPanel toast={toast} />

      {/* ── Alerta de billing: pagaron pero figuran en Free ──────────────── */}
      {affected.length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 rounded-xl p-4 flex items-start gap-3">
          <AlertTriangle size={18} className="text-amber-500 flex-shrink-0 mt-0.5" />
          <div className="text-sm min-w-0">
            <p className="font-medium text-amber-800 dark:text-amber-300">
              {affected.length} usuario{affected.length > 1 ? 's' : ''} con crédito activo figura{affected.length > 1 ? 'n' : ''} en Free
            </p>
            <p className="text-amber-700/80 dark:text-amber-400/70 text-xs mt-0.5 leading-relaxed">
              Pagaron pero el tier quedó en free (clobber del cron de downgrade). Restauralos con el botón “Restaurar” en la tabla de abajo —
              usa el crédito que ya pagaron, no recobra ni mueve fechas.
            </p>
          </div>
        </div>
      )}

      <div id="tabla-usuarios" className="bg-bg-2/60 border border-line/80 dark:border-line/50 shadow-sm dark:shadow-none rounded-xl overflow-hidden scroll-mt-4">
        <div className="px-5 py-3 border-b border-line/50 flex items-center gap-2 flex-wrap">
          <Users size={16} className="text-ink-3" />
          <h2 className="font-semibold text-ink-0">
            Usuarios ({searchActive ? `${displayed.length} resultado${displayed.length === 1 ? '' : 's'}` : users.length})
          </h2>
          {affected.length > 0 && !searchActive && (
            <span className="ml-1 inline-flex items-center gap-1 text-[12px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-400 font-semibold">
              <AlertTriangle size={10} /> {affected.length} a restaurar
            </span>
          )}
          <button
            type="button"
            onClick={bajarMailsMeta}
            disabled={bajandoMails}
            title="Baja un CSV con mail, nombre y apellido de los usuarios para cargar como público personalizado en Meta. Sin admins, cuentas de prueba, clientes de asesores ni quienes se dieron de baja de los mails promocionales"
            className="ml-auto inline-flex items-center gap-1.5 text-sm px-2.5 py-1.5 rounded border border-line/60 text-ink-1 hover:border-rendi-accent/60 disabled:opacity-60"
          >
            {bajandoMails ? <RefreshCw size={13} className="animate-spin" /> : <Download size={13} />}
            Mails para Meta
          </button>
          <div className="relative">
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Buscar por email, nombre o id…"
              className="w-64 max-w-full text-sm pl-3 pr-8 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 border border-line/60 focus:border-rendi-accent/60 outline-none text-ink-1 placeholder:text-ink-3"
            />
            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-3">
              {searching ? <RefreshCw size={13} className="animate-spin" /> : <Search size={13} />}
            </span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line/50">
                {['ID', 'Email', 'Nombre', 'Plan', 'Registro', 'Último login', 'Pos', 'Ops', 'Mes', ''].map(h => (
                  <th key={h} className="px-3 py-2 text-left text-xs text-ink-3 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {searchActive && displayed.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-ink-3 text-xs">
                    {searching ? 'Buscando…' : `Sin resultados para "${query.trim()}".`}
                  </td>
                </tr>
              )}
              {displayed.map(u => (
                <Fragment key={u.id}>
                <tr className="border-b border-line/50 dark:border-line/30 hover:bg-bg-2 dark:hover:bg-bg-2/20">
                  <td className="px-3 py-2 text-ink-3 font-mono text-xs">{u.id}</td>
                  <td className="px-3 py-2 font-medium text-ink-0">
                    {u.email}
                    {u.is_admin && <span className="ml-2 text-[12px] px-1.5 py-0.5 rounded bg-rendi-accent/15 text-rendi-accent font-semibold">admin</span>}
                    {!u.approved && !u.cliente_de_asesor && <span className="ml-2 text-[12px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-400 font-semibold"><Clock size={10} className="inline -mt-0.5" /> Pendiente</span>}
                    {u.cliente_de_asesor && <ClienteDeAsesor c={u.cliente_de_asesor} />}
                    <MarcaSinMails u={u} />
                  </td>
                  <td className="px-3 py-2 text-ink-2">{u.name || '—'}</td>
                  <td className="px-3 py-2"><PlanBadge plan={u.plan} affected={u.billing_affected} creditActive={u.credit_active} daysRemaining={u.days_remaining} estado={u.estado} pausaMotivo={u.pausa_motivo} requiresPlan={u.requires_plan} /></td>
                  <td className="px-3 py-2 text-ink-3 text-xs">{u.created_at?.slice(0, 16) || '—'}</td>
                  <td className="px-3 py-2 text-ink-3 text-xs">{u.last_login_at?.slice(0, 16) || '—'}</td>
                  <td className="px-3 py-2 text-ink-2">{u.positions_count}</td>
                  <td className="px-3 py-2 text-ink-2">{u.operations_count}</td>
                  <td className="px-3 py-2 text-ink-2">{u.monthly_count}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      {/* De dónde llegó: canal, anuncio de Meta y primera visita
                          (components/admin/OrigenDelUsuario.jsx). */}
                      <button
                        type="button"
                        onClick={() => alternarOrigen(u.id)}
                        aria-expanded={origenAbierto.has(u.id)}
                        aria-label={`De dónde llegó la cuenta ${u.id}`}
                        title="De dónde llegó: canal, anuncio y primera visita"
                        className={`p-1 rounded hover:text-ink-0 ${origenAbierto.has(u.id) ? 'text-data-violet' : 'text-ink-3'}`}
                      >
                        <Info size={13} />
                      </button>
                      {!u.is_admin && (
                        giftPickerFor === u.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => grantComp(u, 'plus')}
                              className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-md bg-data-violet/20 text-data-violet hover:bg-data-violet/35"
                            >Plus</button>
                            <button
                              onClick={() => grantComp(u, 'pro')}
                              className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-md bg-data-violet/20 text-data-violet hover:bg-data-violet/35"
                            >Pro</button>
                            <button
                              onClick={() => grantComp(u, 'advisor')}
                              className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-md bg-data-violet/20 text-data-violet hover:bg-data-violet/35"
                              title="Plan Asesor (multi-cliente) — activa /clientes para este user"
                            >Asesor</button>
                            <button
                              onClick={() => setGiftPickerFor(null)}
                              aria-label="Cerrar"
                              className="text-xs text-ink-3 hover:text-ink-0 px-1"
                            ><span aria-hidden="true">✕</span></button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setGiftPickerFor(u.id)}
                            className="flex items-center gap-1 text-xs px-2 py-1 rounded-md bg-data-violet/15 text-data-violet hover:bg-data-violet/25"
                            title="Dar plan de regalo por 30 días (cortesía, se vence solo)"
                          >
                            <Gift size={12} /> Regalar
                          </button>
                        )
                      )}
                      {u.billing_affected && (
                        <button
                          onClick={() => restoreTier(u)}
                          className="flex items-center gap-1 text-xs px-2 py-1 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-400 hover:bg-amber-500/25"
                          title="Restaurar plan desde el crédito activo (no recobra)"
                        >
                          <RotateCcw size={12} /> Restaurar
                        </button>
                      )}
                      <BotonMails u={u} onCambiar={cambiarMails} />
                      {/* Un cliente de asesor no se aprueba ni se borra desde acá:
                          lo saca el asesor desde «Tus clientes». El servidor también
                          lo traba (`_frenar_si_es_cliente_de_asesor`). */}
                      {!u.approved && !u.is_admin && !u.cliente_de_asesor && (
                        <button
                          onClick={() => approveUser(u)}
                          className="flex items-center gap-1 text-xs px-2 py-1 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/25"
                          title="Aprobar usuario"
                        >
                          <Check size={12} /> Aprobar
                        </button>
                      )}
                      {!u.is_admin && !u.cliente_de_asesor && (
                        <button
                          onClick={() => deleteUser(u)}
                          className="text-ink-3 hover:text-red-500"
                          title="Eliminar usuario y todos sus datos"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                {origenAbierto.has(u.id) && (
                  <tr className="border-b border-line/50 dark:border-line/30 bg-bg-2/40">
                    <td />
                    <td colSpan={9} className="px-3 py-3"><OrigenDelUsuario origen={u.origen} creado={u.created_at} /></td>
                  </tr>
                )}
                </Fragment>
              ))}
              {searchActive && displayed.length >= SEARCH_LIMIT && (
                <tr>
                  <td colSpan={10} className="px-3 py-2 text-center text-ink-3 text-[11px]">
                    Mostrando los primeros {SEARCH_LIMIT}. Si no aparece, refiná la búsqueda (probá el email completo).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-ink-3 px-5 py-3 border-t border-line/50">
          Eliminar una cuenta también borra sus posiciones, operaciones, snapshots y brokers. Las cuentas de administrador no se pueden eliminar desde este panel.
        </p>
      </div>
    </div>
  )
}

// ── Baja de los mails promocionales, desde la tabla de Usuarios ──
// Para quien la pide por otro lado (le contesta un mail a Nico, le escribe por
// Instagram). Es la MISMA marca que el link «dejar de recibir» del pie de los
// mails (`users.marketing_baja_at`): la respetan todas las campañas del panel y
// la lista para Meta. El servidor: `admin_mails_promocionales` en main.py.

export function preguntaMails(u, recibe) {
  return recibe
    ? `¿Volver a mandarle mails promocionales a ${u.email}?\n\n`
      + 'Hacelo sólo si te equivocaste de fila o si te lo pidió: si pidió la baja, la ley obliga a respetarla.'
    : `¿Dar de baja a ${u.email} de los mails promocionales?\n\n`
      + 'No le van a llegar más las campañas que mandás desde el panel y sale de la lista para Meta. '
      + 'Le siguen llegando los mails de su cuenta: los códigos para entrar, los recibos, las alertas '
      + 'que armó y los avisos de que se le termina la prueba o el plan.'
}

// Pregunta y, si dice que sí, se lo pide al servidor. Devuelve la respuesta, o
// null si canceló. `confirmar` y `pedir` llegan de afuera para poder probarla.
export async function cambiarMailsPromocionales({ u, recibe, confirmar, pedir }) {
  if (!await confirmar(preguntaMails(u, recibe), { si: recibe ? 'Volver a mandarle' : 'Dar de baja' })) return null
  return pedir(`/admin/users/${u.id}/mails-promocionales`, { recibe })
}

export function MarcaSinMails({ u }) {
  if (!u.marketing_baja_at) return null
  return (
    <span
      className="ml-2 whitespace-nowrap text-[12px] px-1.5 py-0.5 rounded bg-bg-2 text-ink-2 font-semibold"
      title={`No recibe mails promocionales desde el ${u.marketing_baja_at.slice(0, 10)}`}
    ><MailX size={10} className="inline -mt-0.5" /> Sin mails</span>
  )
}

export function BotonMails({ u, onCambiar }) {
  if (u.is_admin) return null
  if (u.marketing_baja_at) {
    return (
      <button
        onClick={() => onCambiar(u, true)}
        className="flex items-center gap-1 whitespace-nowrap text-xs px-2 py-1 rounded text-ink-3 hover:text-ink-0 hover:bg-bg-2"
        title="Volver a mandarle los mails promocionales (sólo si te equivocaste de fila o si te lo pidió)"
      >
        <Mail size={12} /> Volver a mandarle
      </button>
    )
  }
  return (
    <button
      onClick={() => onCambiar(u, false)}
      className="flex items-center gap-1 whitespace-nowrap text-xs px-2 py-1 rounded bg-bg-2 text-ink-1 hover:bg-bg-2/60 hover:text-ink-0"
      title="No mandarle más mails promocionales: lo mismo que tocar «dejar de recibir» al pie de un mail"
    >
      <MailX size={12} /> Baja de mails
    </button>
  )
}

function Row({ label, children }) {
  return (
    <div>
      <p className="text-xs text-ink-3 mb-0.5">{label}</p>
      <p className="text-ink-1">{children}</p>
    </div>
  )
}

// ─── Envíos masivos: de a tandas, con lo que se vio ──────────────────────────
// Los seis mails masivos de este panel mandan con este hook (y el backend con
// `_envio_masivo`): la lista de la pantalla parte en tandas (utils/envioEnTandas),
// se ve el avance, y al terminar —también si se corta— se recarga la vista
// previa: con la lista vieja en pantalla el próximo click se armaría con datos
// que ya no son ciertos.
//
// `pregunta` es el "¿Seguro?" del panel: va acá adentro, detrás del freno
// (`tomarEnvio`, uno por mail), para que un doble click no abra un segundo
// cartel y lance otro envío en paralelo.
//
// El estado del envío (avance y último resultado) vive en utils/envioEnTandas,
// no en el panel: si el admin se va a otra pantalla el envío SIGUE —como
// cuando era un solo pedido— y al volver el panel muestra el avance, no deja
// lanzar el mismo mail otra vez y, al final, muestra el resultado.
//
// El botón vuelve recién con la lista ya recargada: si volviera antes, durante
// unos segundos ofrecería "Enviar a 45" con la lista vieja, justo cuando el
// admin cree que falló y vuelve a apretar.
function useEnvioEnTandas({ url, toast, recargar }) {
  const estado = useSyncExternalStore(suscribirEnvios, () => estadoEnvio(url))
  const resultado = useSyncExternalStore(suscribirEnvios, () => ultimoResultado(url))
  // La recarga del ÚLTIMO render, no la del momento del click: con aquella la
  // lista volvía con el texto o los filtros que había al apretar.
  const recargarActual = useRef(recargar)
  recargarActual.current = recargar
  const montado = useRef(true)
  useEffect(() => {
    montado.current = true
    return () => { montado.current = false }
  }, [])

  async function enviar({ clave = 'enviar', pregunta, cuerpo, vistos, lote }) {
    if (!vistos.length) return
    // Una vista previa sin `lote` la armó el servidor de ANTES de este cambio
    // (unos minutos en cada deploy: la web se publica antes que el servidor).
    // Ése ignora la lista vista y le manda a toda la suya en cada pedido.
    if (!lote) {
      toast.push('Se está publicando una versión nueva del servidor. Esperá un minuto y ' +
                 'apretá «Recalcular» antes de mandar.', { type: 'warn' })
      return
    }
    const anterior = ultimoResultado(url)
    if (!tomarEnvio(url, clave)) {
      toast.push('Este mail todavía se está mandando. Esperá a que termine.', { type: 'warn' })
      return
    }
    let r
    try {
      if (pregunta && !await confirmar(pregunta)) return
      r = await enviarEnTandas({
        post: (u, b) => api.post(u, b), url, cuerpo, vistos, lote,
        alAvanzar: p => avanceEnvio(url, p),
      })
      avisarResultado(toast, r)
      // Si el pedido se cortó en el camino (la red, el proxy), la tanda puede
      // seguir saliendo en el servidor: se espera a que termine antes de
      // recargar, y el freno sigue puesto (ver ESPERA_TRAS_CORTE_MS).
      if (r.cortado && !r.contesto) {
        avanceEnvio(url, { fase: 'esperando' })
        await esperar(ESPERA_TRAS_CORTE_MS)
      }
      if (montado.current) {
        avanceEnvio(url, { fase: 'recargando' })
        await recargarActual.current()
      }
    } finally {
      // Cancelado en el "¿Seguro?": vuelve el resultado que había.
      soltarEnvio(url, r === undefined ? anterior : r)
    }
  }

  return {
    enviando: estado ? estado.clave : null,
    resultado,
    enviar,
    textoEnviando: textoDeProgreso(estado?.progreso),
  }
}

// El aviso al terminar. Si algo salió mal no se va solo: puede llegar con el
// panel cerrado (el envío sigue aunque el admin se vaya a otra pantalla).
function avisarResultado(toast, r) {
  const dudosos = (r.inciertos?.length || 0) + (r.marcas_trabadas?.length || 0)
  const fijo = { duration: 0 }
  if (r.frenado) {
    toast.push(
      `Se frenó el envío: Resend no está confirmando los mails. Salieron ${r.sent_count}` +
      (r.inciertos?.length ? `; a ${r.inciertos.length} no sabemos si les llegó` : '') +
      '; al resto no se le mandó nada. Probá de nuevo más tarde.',
      { type: 'error', ...fijo }
    )
  } else if (r.cortado) {
    toast.push(
      `Se cortó a mitad de camino (${r.error}). Salieron ${r.sent_count}. ` +
      (r.contesto ? '' : 'Cuando termine la tanda que estaba saliendo se recalcula la lista. ') +
      'A los que ya les llegó no se les vuelve a mandar.',
      { type: 'error', ...fijo }
    )
  } else {
    const partes = [`Enviados ${r.sent_count}`, `fallados ${r.failed_count}`,
                    `salteados ${r.skipped_count}`]
    if (r.discarded_count) partes.push(`${r.discarded_count} ya no se podían mandar`)
    if (dudosos) partes.push(`${dudosos} para revisar`)
    const limpio = r.sent_count > 0 && !r.failed_count && !dudosos
    toast.push(partes.join(' · '), { type: limpio ? 'success' : 'warn', ...(dudosos ? fijo : {}) })
  }
}

// La vista previa de un envío masivo: la lista que se ve y de la que se manda.
// Cada pedido lleva un número y la respuesta que llega tarde se descarta: si se
// cambió el texto o un filtro mientras cargaba, aparecía la lista del texto
// viejo con el botón listo para mandar el nuevo. `invalidar` la borra cuando
// cambia algo que la define; si la recarga falla, también (sin lista fresca no
// se ofrece mandar con la vieja).
function useVistaPrevia(pedir, toast) {
  const [preview, setPreview] = useState(null)
  const [loading, setLoading] = useState(false)
  const pedido = useRef(0)

  async function recargar() {
    const n = ++pedido.current
    setLoading(true)
    try {
      const p = await pedir()
      if (n === pedido.current) setPreview(p)
    } catch (e) {
      if (n === pedido.current) {
        setPreview(null)
        toast.push('Error al previsualizar: ' + e.message, { type: 'error' })
      }
    } finally {
      if (n === pedido.current) setLoading(false)
    }
  }

  function invalidar() {
    pedido.current += 1
    setPreview(null)
    setLoading(false)
  }

  return { preview, loading, recargar, invalidar }
}

// El avance y el resultado de un envío masivo. `descartados` y `trabadas`
// cambian según el mail: qué quiere decir "ya no se le podía mandar" y dónde
// aparece el que quedó marcado sin haberlo recibido. Con `sinLista` (se volvió a
// la pantalla a mitad de un envío: la lista no está, y con ella el botón que
// muestra el avance) el avance va acá.
function ResultadoEnvio({ envio, sinLista, descartados = 'ya no se podían mandar', trabadas = '' }) {
  if (envio.enviando && sinLista) {
    return (
      <p className="text-xs text-ink-2">
        {envio.textoEnviando} <span className="text-ink-3">(es el envío que empezó antes de salir de esta pantalla)</span>
      </p>
    )
  }
  const r = envio.resultado
  if (!r) return null
  return (
    <div className="text-xs text-ink-2 bg-bg-1/40 border border-line/40 rounded-sm px-3 py-2">
      Resultado: <b className="text-emerald-600 dark:text-emerald-400">{r.sent_count} enviados</b>
      {r.failed_count > 0 && <> · <b className="text-red-500">{r.failed_count} fallados</b></>}
      {r.skipped_count > 0 && <> · {r.skipped_count} salteados (ya les llegó, o se los estaba mandando otro click)</>}
      {r.discarded_count > 0 && <> · {r.discarded_count} {descartados}</>}
      {r.frenado && <> · <b className="text-rendi-warn">se frenó: Resend no confirmaba los envíos</b>
        {' '}(a los que no se les mandó todavía no se los tocó; probá más tarde)</>}
      {r.cortado && !r.frenado && <> · <b className="text-rendi-warn">se cortó antes de terminar</b>
        {' '}({r.error}{!r.contesto && <>; estos números no cuentan la tanda que se cortó, que pudo
        haber salido igual</>})</>}
      {r.inciertos?.length > 0 && (
        <div className="mt-1 text-rendi-warn">
          Resend no confirmó el envío a {r.inciertos.map(t => t.email).join(', ')}: pudo haberles
          llegado igual. Quedaron marcados como enviados para no mandarles dos veces; fijate en el
          panel de Resend si salieron.
        </div>
      )}
      {r.marcas_trabadas?.length > 0 && (
        <div className="mt-1 text-rendi-neg">
          A {r.marcas_trabadas.map(t => t.email).join(', ')} no le llegó el mail, pero quedó
          marcado como que sí (la base no dejó corregirlo). {trabadas}
        </div>
      )}
    </div>
  )
}

// ─── AvisoPrivacidadPanel — el aviso de los cambios en la política de privacidad ───
// El texto es FIJO: lo arma el servidor (billing/emails.py, AVISO_PRIVACIDAD_*) y
// acá sólo se muestra, así este envío no puede mandar otra cosa. A diferencia del
// mail libre de abajo, le llega también a quien se dio de baja de los
// promocionales: es un aviso sobre sus datos, no publicidad (la política, §14,
// promete avisar por mail los cambios importantes). Cada mail lleva el link de
// baja de su destinatario. Mismo envío de a tandas y sin repetir que el libre.
function AvisoPrivacidadPanel({ toast }) {
  const { user } = useAuth()
  const [testing, setTesting] = useState(false)
  const { preview, loading, recargar } = useVistaPrevia(
    () => api.post('/admin/email/aviso-privacidad', { confirm: false }), toast)
  const envio = useEnvioEnTandas({ url: '/admin/email/aviso-privacidad', toast, recargar })
  const ocupado = envio.enviando !== null

  async function sendTest() {
    const addr = (user?.email || '').trim()
    if (!addr) { toast.push('No encuentro tu email.', { type: 'warn' }); return }
    setTesting(true)
    try {
      const r = await api.post('/admin/email/aviso-privacidad', { test_to: addr })
      toast.push(r.note || (r.sent ? `Prueba enviada a ${addr}` : 'No se envió'),
        { type: r.sent ? 'success' : 'warn' })
    } catch (e) { toast.push('Error: ' + e.message, { type: 'error' }) }
    finally { setTesting(false) }
  }

  const recipients = preview?.recipients || []
  const pendientes = recipients.filter(r => !r.ya_recibio)
  // Cómo le llega a cada uno: el saludo con su nombre y SU link de baja.
  const comoLlega = (preview?.cuerpo || '')
    .replace('{saludo}', 'Hola Ana,')
    .replace('{baja}', '‹su link para darse de baja›')

  async function send() {
    const n = pendientes.length
    if (n === 0) return
    await envio.enviar({
      pregunta: `¿Mandar el aviso de la política de privacidad a ${n} usuario${n > 1 ? 's' : ''}?\n\nLe llega también a quien se dio de baja de los promocionales: es un aviso, no publicidad. A los que ya lo recibieron no se les vuelve a mandar.`,
      cuerpo: {}, vistos: pendientes.map(r => ({ id: r.id })), lote: preview?.lote,
    })
  }

  const botonCls = 'flex items-center gap-1.5 text-xs px-3 py-2 rounded bg-bg-2 dark:bg-bg-2/40 text-ink-1 hover:text-ink-0 border border-line/60 disabled:opacity-40'

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center gap-2">
        <ShieldCheck size={16} className="text-data-violet" />
        <h2 className="font-semibold text-ink-0">Aviso · cambios en la política de privacidad</h2>
      </div>
      <p className="text-xs text-ink-3 leading-relaxed">
        El texto es fijo. Le llega a todos los que tienen el mail confirmado, también a quienes se
        dieron de baja de los promocionales: es un aviso sobre sus datos, no publicidad. Cada mail
        lleva el link de su destinatario para salir de la lista de Meta y de los promocionales. Los
        clientes de asesores no lo reciben, como en todos los envíos.
      </p>

      <div className="flex items-center gap-2 flex-wrap">
        <button onClick={sendTest} disabled={testing} className={botonCls}>
          <Mail size={13} /> {testing ? 'Enviando…' : 'Enviar prueba a mí'}
        </button>
        <button onClick={recargar} disabled={loading || ocupado} className={botonCls}>
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Ver el mail y a quién le llega
        </button>
      </div>

      {preview && (
        <div className="space-y-3 pt-1 border-t border-line/30">
          <div className="space-y-1.5">
            <p className="text-sm text-ink-0 font-medium">{preview.asunto}</p>
            <div className="text-[13px] text-ink-1 leading-relaxed whitespace-pre-line bg-bg-1/40 border border-line/40 rounded px-3 py-2 max-h-72 overflow-y-auto">
              {comoLlega}
            </div>
          </div>
          <p className="text-sm text-ink-1">
            Le llega a <b className="text-data-violet">{preview.total_recipients}</b> usuario{preview.total_recipients === 1 ? '' : 's'} con el mail confirmado
            {preview.dados_de_baja > 0 && <> · {preview.dados_de_baja === 1
              ? '1 se dio de baja de los promocionales y le llega igual'
              : `${preview.dados_de_baja} se dieron de baja de los promocionales y les llega igual`}</>}
            {preview.ya_recibieron > 0 && <> · {preview.ya_recibieron === 1
              ? '1 ya lo recibió y se saltea'
              : `${preview.ya_recibieron} ya lo recibieron y se saltean`}</>}.
          </p>
          {recipients.length > 0 && (
            <div className="max-h-56 overflow-y-auto border border-line/40 rounded-sm bg-bg-1/40">
              <table className="w-full text-xs">
                <thead><tr className="border-b border-line/40 text-ink-3 sticky top-0 bg-bg-2/80 backdrop-blur">
                  <th className="text-left px-2 py-1">Email</th><th className="text-left px-2 py-1">Nombre</th><th className="text-left px-2 py-1">Estado</th>
                </tr></thead>
                <tbody>{recipients.slice(0, 500).map(r => (
                  <tr key={r.id} className="border-b border-line/20">
                    <td className="px-2 py-1 text-ink-1">{r.email}</td>
                    <td className="px-2 py-1 text-ink-2">{r.name || '—'}</td>
                    <td className="px-2 py-1">
                      {r.ya_recibio
                        ? <span className="text-emerald-600 dark:text-emerald-400">ya lo recibió</span>
                        : <span className="text-ink-3">pendiente{r.dado_de_baja ? ' · se dio de baja de los promocionales' : ''}</span>}
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          {recipients.length > 500 && <p className="text-[11px] text-ink-3">Mostrando los primeros 500 · se envía a todos.</p>}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <p className="text-[11px] text-ink-3 max-w-md">
              Sale de a {preview.lote ?? 20} por vez, con una pausa entre mail y mail.
            </p>
            <button onClick={send} disabled={ocupado || loading || pendientes.length === 0}
              className="flex items-center gap-1.5 text-sm px-3.5 py-2 rounded bg-data-violet text-white font-medium hover:bg-data-violet/90 disabled:opacity-40 press">
              <Send size={14} /> {envio.enviando ? envio.textoEnviando : `Enviar a ${pendientes.length}`}
            </button>
          </div>
        </div>
      )}

      <ResultadoEnvio envio={envio} sinLista={!preview}
        descartados="ya no están en la lista (se desverificaron o borraron la cuenta)"
        trabadas="Si mandás el aviso otra vez, a esa persona se la saltea." />
    </div>
  )
}

// ─── BroadcastPanel — mail CUSTOM que el admin escribe, a los usuarios ────────
// Escribís asunto + cuerpo (texto plano; {nombre} se reemplaza). "Enviar prueba"
// te lo manda a vos primero. "Ver destinatarios" (dry-run) lista a quién le caería
// según el targeting y quién ya recibió ESTE mismo mail. "Enviar" manda, de a
// tandas, a los que todavía no lo recibieron: reintentar el mismo mail (o un
// doble click) no le llega dos veces a nadie; cambiarle el texto lo hace otro mail.
function BroadcastPanel({ toast }) {
  const { user } = useAuth()
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [plan, setPlan] = useState('')            // '' = todos
  const [onlyVerified, setOnlyVerified] = useState(true)
  const [branded, setBranded] = useState(true)
  const [testTo, setTestTo] = useState('')
  const [testing, setTesting] = useState(false)
  const base = () => ({ subject, body, only_verified: onlyVerified, plan: plan || null, branded })
  const ready = subject.trim() && body.trim()
  const { preview, loading, recargar, invalidar } = useVistaPrevia(
    () => api.post('/admin/email/broadcast', { ...base(), confirm: false }), toast)
  const envio = useEnvioEnTandas({ url: '/admin/email/broadcast', toast, recargar: loadPreview })
  const ocupado = envio.enviando !== null

  async function loadPreview() {
    if (!ready) { toast.push('Escribí asunto y cuerpo primero.', { type: 'warn' }); return }
    await recargar()
  }

  async function sendTest() {
    const addr = (testTo.trim() || user?.email || '').trim()
    if (!ready) { toast.push('Escribí asunto y cuerpo primero.', { type: 'warn' }); return }
    if (!addr) { toast.push('Poné un email de prueba.', { type: 'warn' }); return }
    setTesting(true)
    try {
      const r = await api.post('/admin/email/broadcast', { ...base(), test_to: addr })
      toast.push(r.note || (r.sent ? `Prueba enviada a ${addr}` : 'No se envió'),
        { type: r.sent ? 'success' : 'warn' })
    } catch (e) { toast.push('Error: ' + e.message, { type: 'error' }) }
    finally { setTesting(false) }
  }

  const recipients = preview?.recipients || []
  const pendientes = recipients.filter(r => !r.ya_recibio)

  async function send() {
    const n = pendientes.length
    if (n === 0) return
    await envio.enviar({
      pregunta: `¿Enviar este mail a ${n} usuario${n > 1 ? 's' : ''}?\n\nReintentar el MISMO mail no duplica (los que ya lo recibieron se saltean). Cambiarle el texto lo manda de nuevo.`,
      cuerpo: base(), vistos: pendientes.map(r => ({ id: r.id })), lote: preview?.lote,
    })
  }

  const inputCls = 'w-full text-sm px-3 py-2 rounded-md bg-bg-2 dark:bg-bg-2/40 border border-line/60 focus:border-data-violet/60 outline-none text-ink-1 placeholder:text-ink-3'

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center gap-2">
        <Send size={16} className="text-data-violet" />
        <h2 className="font-semibold text-ink-0">Email a usuarios · escribí el tuyo</h2>
      </div>

      <div className="space-y-3">
        <input value={subject} onChange={e => { setSubject(e.target.value); invalidar() }}
          disabled={ocupado} placeholder="Asunto" className={inputCls} maxLength={200} />
        <textarea value={body} onChange={e => { setBody(e.target.value); invalidar() }}
          disabled={ocupado}
          placeholder="Escribí el cuerpo del mail…&#10;&#10;Un párrafo por línea en blanco. Podés poner links (https://rendi.finance)."
          rows={7} className={inputCls + ' resize-y font-normal leading-relaxed'} maxLength={20000} />
        <p className="text-[11px] text-ink-3">
          <code className="px-1 rounded bg-bg-1/60">{'{nombre}'}</code> se reemplaza por el nombre de cada usuario (vacío si no tiene). El texto va como párrafos; los links se activan solos. Para una imagen, pegá su dirección de rendi.finance sola en un renglón (las de otros sitios quedan como link).
        </p>
      </div>

      <div className="flex items-center gap-3 flex-wrap text-[12px] text-ink-2 pt-1 border-t border-line/30">
        <label className="flex items-center gap-1.5">Plan:
          <select value={plan} onChange={e => { setPlan(e.target.value); invalidar() }}
            disabled={ocupado} className="bg-bg-2 dark:bg-bg-2/40 border border-line/60 rounded px-2 py-1 text-ink-1">
            <option value="">Todos</option><option value="free">Free</option>
            <option value="plus">Plus</option><option value="pro">Pro</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={onlyVerified} disabled={ocupado} onChange={e => { setOnlyVerified(e.target.checked); invalidar() }} className="accent-data-violet" />
          Solo verificados
        </label>
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={branded} disabled={ocupado} onChange={e => { setBranded(e.target.checked); invalidar() }} className="accent-data-violet" />
          Con diseño Rendi (header/footer)
        </label>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <input value={testTo} onChange={e => setTestTo(e.target.value)}
          placeholder={user?.email ? `Prueba a ${user.email}` : 'tu@email.com'}
          className={inputCls + ' flex-1 min-w-[180px]'} />
        <button onClick={sendTest} disabled={testing || !ready}
          className="flex items-center gap-1.5 text-xs px-3 py-2 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-1 hover:text-ink-0 border border-line/60 disabled:opacity-40">
          <Mail size={13} /> {testing ? 'Enviando…' : 'Enviar prueba a mí'}
        </button>
        <button onClick={loadPreview} disabled={loading || ocupado || !ready}
          className="flex items-center gap-1.5 text-xs px-3 py-2 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-1 hover:text-ink-0 border border-line/60 disabled:opacity-40">
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Ver destinatarios
        </button>
      </div>

      {preview && (
        <div className="space-y-3 pt-1 border-t border-line/30">
          <p className="text-sm text-ink-1">
            Le caería a <b className="text-data-violet">{preview.total_recipients}</b> usuario{preview.total_recipients === 1 ? '' : 's'}
            {preview.plan ? ` (plan ${preview.plan})` : ''}{preview.only_verified ? ' · verificados' : ''}.
            {preview.ya_recibieron > 0 && <> {preview.ya_recibieron} ya recibieron este mismo mail y se saltean.</>}
          </p>
          {recipients.length > 0 && (
            <div className="max-h-56 overflow-y-auto border border-line/40 rounded-sm bg-bg-1/40">
              <table className="w-full text-xs">
                <thead><tr className="border-b border-line/40 text-ink-3 sticky top-0 bg-bg-2/80 backdrop-blur">
                  <th className="text-left px-2 py-1">Email</th><th className="text-left px-2 py-1">Nombre</th><th className="text-left px-2 py-1">Plan</th><th className="text-left px-2 py-1">Estado</th>
                </tr></thead>
                {/* Se dibujan hasta 500 filas; se le manda a toda la lista. */}
                <tbody>{recipients.slice(0, 500).map(r => (
                  <tr key={r.id} className="border-b border-line/20">
                    <td className="px-2 py-1 text-ink-1">{r.email}</td>
                    <td className="px-2 py-1 text-ink-2">{r.name || '—'}</td>
                    <td className="px-2 py-1 text-ink-3">{r.plan}</td>
                    <td className="px-2 py-1">
                      {r.ya_recibio
                        ? <span className="text-emerald-600 dark:text-emerald-400">ya lo recibió</span>
                        : <span className="text-ink-3">pendiente</span>}
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          {recipients.length > 500 && <p className="text-[11px] text-ink-3">Mostrando los primeros 500 · se envía a todos.</p>}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <p className="text-[11px] text-ink-3 max-w-md">
              Sale de a {preview.lote ?? 20} por vez, con una pausa entre mail y mail.
            </p>
            <button onClick={send} disabled={ocupado || loading || pendientes.length === 0}
              className="flex items-center gap-1.5 text-sm px-3.5 py-2 rounded-md bg-data-violet text-white font-medium hover:bg-data-violet/90 disabled:opacity-40 press">
              <Send size={14} /> {envio.enviando ? envio.textoEnviando : `Enviar a ${pendientes.length}`}
            </button>
          </div>
        </div>
      )}

      <ResultadoEnvio envio={envio} sinLista={!preview}
        descartados="ya no están en la lista (cambiaron de plan, se desverificaron o borraron la cuenta)"
        trabadas="Si mandás este mismo mail otra vez, a esa persona se la saltea." />
    </div>
  )
}


// ─── ReengagementPanel — mail a usuarios que se registraron pero no importaron ─
// Preview (confirm:false) → muestra la lista exacta de destinatarios sin mandar
// nada. "Enviar" les manda, de a tandas, a los que se ven: el backend marca
// reengagement_email_sent_at antes de mandar contra la fecha que se vio, así que
// re-correr o un doble click no duplican; los fallidos se reintentan la próxima.
// "Reenviar" incluye a los que ya lo recibieron, menos a los de las últimas 24 h.
function ReengagementPanel({ toast }) {
  const [resend, setResend] = useState(false)
  const { preview, loading, recargar: loadPreview } = useVistaPrevia(
    () => api.post('/admin/email/re-engagement', { confirm: false }), toast)
  const envio = useEnvioEnTandas({ url: '/admin/email/re-engagement', toast, recargar: loadPreview })
  const ocupado = envio.enviando !== null

  const recipients = preview?.recipients || []
  const pending = recipients.filter(r => !r.already_sent_at)
  // Las filas con `espera` (lo recibieron hace poco) se ven pero no se reenvían.
  const toSend = resend ? recipients.filter(r => !r.espera) : pending

  async function send() {
    const n = toSend.length
    if (n === 0) return
    const msg = resend
      ? `¿Reenviar el mail a los ${n} destinatarios? Incluye a los que ya lo recibieron (re-test).`
      : `¿Mandar el mail de re-engagement a ${n} usuario${n > 1 ? 's' : ''}? Los que ya lo recibieron se saltean.`
    await envio.enviar({
      pregunta: msg, cuerpo: { resend }, lote: preview?.lote,
      vistos: toSend.map(r => ({ id: r.id, sent_at: r.already_sent_at })),
    })
  }

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Mail size={16} className="text-data-violet" />
          <h2 className="font-semibold text-ink-0">Re-engagement · importá tu historial</h2>
        </div>
        <button
          onClick={loadPreview}
          disabled={loading || ocupado}
          className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {preview ? 'Recalcular' : 'Ver destinatarios'}
        </button>
      </div>

      <p className="text-xs text-ink-3 leading-relaxed">
        Usuarios verificados con ≤1 operación cargada (se registraron pero no importaron su historial). El mail es el
        tono “lite”, sin presión. Los que ya lo recibieron quedan excluidos automáticamente — podés re-correrlo sin
        miedo a duplicar.
      </p>

      {preview && (
        <>
          <div className="grid grid-cols-3 gap-3">
            <ConvCell label="Candidatos" value={preview.total_candidates} hint="≤1 operación" />
            <ConvCell label="A enviar ahora" value={pending.length} hint="nunca recibieron" />
            <ConvCell label="Ya recibieron" value={preview.already_sent} hint="se saltean" />
          </div>

          {recipients.length > 0 ? (
            <div className="max-h-64 overflow-y-auto border border-line/40 rounded-sm bg-bg-1/40">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-line/40 text-ink-3 sticky top-0 bg-bg-2/80 backdrop-blur">
                    <th className="text-left px-2 py-1">Email</th>
                    <th className="text-left px-2 py-1">Nombre</th>
                    <th className="text-right px-2 py-1">Actividad</th>
                    <th className="text-left px-2 py-1">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {recipients.map(r => (
                    <tr key={r.id} className="border-b border-line/20">
                      <td className="px-2 py-1 text-ink-1">
                        {r.email}
                        {r.espera && <div className="text-[10px] text-rendi-warn">{r.espera}</div>}
                      </td>
                      <td className="px-2 py-1 text-ink-2">{r.name || '—'}</td>
                      <td className="px-2 py-1 text-right tabular text-ink-2">{r.activity}</td>
                      <td className="px-2 py-1">
                        {r.already_sent_at
                          ? <span className="text-emerald-600 dark:text-emerald-400">enviado</span>
                          : <span className="text-ink-3">pendiente</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-ink-3">No hay usuarios que cumplan el criterio.</p>
          )}

          <div className="flex items-center justify-between gap-3 pt-1 border-t border-line/30 flex-wrap">
            <div className="space-y-1.5">
              <p className="text-[11px] text-ink-3 max-w-md">
                Envía vía Resend, de a {preview.lote ?? 20} por vez y con una pausa entre mail y mail. Los que
                fallan no se marcan como enviados → se reintentan solos la próxima vez.
              </p>
              <label className="flex items-center gap-1.5 text-[11px] text-ink-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={resend}
                  disabled={ocupado}
                  onChange={e => setResend(e.target.checked)}
                  className="accent-data-violet"
                />
                Reenviar a los que ya recibieron (para re-testear el email) · no a los de
                las últimas {preview.espera_horas ?? 24} h
              </label>
            </div>
            <button
              onClick={send}
              disabled={ocupado || loading || toSend.length === 0}
              className="flex items-center gap-1.5 text-sm px-3.5 py-2 rounded-md bg-data-violet text-white font-medium hover:bg-data-violet/90 disabled:opacity-40 disabled:cursor-not-allowed press"
            >
              <Send size={14} /> {envio.enviando ? envio.textoEnviando : `Enviar a ${toSend.length}`}
            </button>
          </div>
        </>
      )}

      <ResultadoEnvio envio={envio} sinLista={!preview}
        descartados="ya no se podían mandar (cargaron operaciones, se desverificaron o lo recibieron hace poco)"
        trabadas="Figura como «enviado»: a partir de mañana se lo podés mandar con «Reenviar»." />
    </div>
  )
}

// ─── FeedbackPruebaPanel — "¿qué te está pareciendo Rendi?" a quien está probando ─
// Dos listas, siempre entre los que siguen en la prueba HOY: los que todavía no
// lo recibieron (botón principal) y los que ya (botón aparte, para volver a
// preguntarles). Al que se le termina la prueba o paga, el backend deja de
// traerlo. Cada envío manda los ids que se ven en pantalla: el que arrancó la
// prueba después de "Ver destinatarios" no recibe nada hasta que recalcules.
function FeedbackPruebaPanel({ toast }) {
  const { preview, loading, recargar: loadPreview } = useVistaPrevia(
    () => api.post('/admin/email/feedback-prueba', { confirm: false }), toast)
  // envio.enviando: null | 'nuevos' | 'ya_recibieron' (qué botón está mandando)
  const envio = useEnvioEnTandas({ url: '/admin/email/feedback-prueba', toast, recargar: loadPreview })
  const ocupado = envio.enviando !== null
  const [verMail, setVerMail] = useState(false)
  const [verReenvio, setVerReenvio] = useState(false)
  const [probando, setProbando] = useState(false)

  async function pruebaAMi(grupo = 'nuevos') {
    setProbando(true)
    try {
      const r = await api.post('/admin/email/feedback-prueba', { prueba_a_mi: true, grupo })
      toast.push(
        r.sent
          ? `Te lo mandé a ${r.to}. Fijate si cayó en Principal y respondelo para ver que la respuesta te llegue.`
          : `No salió el mail de prueba a ${r.to}.`,
        { type: r.sent ? 'success' : 'warn' }
      )
    } catch (e) {
      toast.push('Error al mandar la prueba: ' + e.message, { type: 'error' })
    } finally { setProbando(false) }
  }

  async function send(grupo) {
    const lista = ((grupo === 'nuevos' ? preview?.nuevos : preview?.ya_recibieron) || [])
      .filter(t => !t.espera)
    const n = lista.length
    if (n === 0) return
    const quien = n === 1 ? '1 persona que' : `${n} personas que`
    const recibio = n === 1 ? 'lo recibió' : 'lo recibieron'
    const msg = grupo === 'nuevos'
      ? `¿Mandar el mail de feedback a ${quien} todavía no ${recibio}?`
      : `¿Volver a mandar el mail de feedback a ${quien} YA ${recibio}?`
    await envio.enviar({
      clave: grupo, pregunta: msg, cuerpo: { grupo }, lote: preview?.lote,
      vistos: lista.map(t => ({ id: t.id, sent_at: t.sent_at })),
    })
  }

  const nuevos = preview?.nuevos || []
  const yaRecibieron = preview?.ya_recibieron || []
  const recien = preview?.recien_empezados || []
  // Las filas con `espera` se ven pero no salen: el botón cuenta sólo las otras.
  const nuevosListos = nuevos.filter(t => !t.espera)
  const reenvioListos = yaRecibieron.filter(t => !t.espera)

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <MessageSquare size={16} className="text-data-violet" />
          <h2 className="font-semibold text-ink-0">Feedback de la prueba · ¿qué te está pareciendo?</h2>
        </div>
        <button
          onClick={loadPreview}
          disabled={loading || ocupado}
          className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {preview ? 'Recalcular' : 'Ver destinatarios'}
        </button>
      </div>

      <p className="text-xs text-ink-3 leading-relaxed">
        Les pregunta qué les está pareciendo Rendi a los que están en la prueba gratis hoy (la misma regla que
        «Pruebas · En curso», sin las cuentas de admin). Al que le llega, sale de esta lista. Al que se le
        termina la prueba o paga, deja de aparecer. Los que tienen menos de {preview?.min_dias ?? 3} días de
        prueba pasan a esta lista cuando los cumplen. En gris: a quien le llegó otro mail de Rendi en las
        últimas {preview?.espera_horas ?? 24} h, o le toca un aviso automático de la prueba en las{' '}
        próximas {preview?.espera_horas ?? 24} h — se le puede mandar después, pero nada sale solo: hay que
        volver a apretar. Las respuestas llegan a soporte@.
      </p>

      {preview && (
        <>
          <div className="grid grid-cols-3 gap-3">
            <ConvCell label="En la prueba" value={preview.en_prueba} hint="hoy" />
            <ConvCell label="Sin recibirlo" value={nuevos.length + recien.length}
                      hint={`${nuevosListos.length} se pueden mandar hoy`} />
            <ConvCell label="Ya lo recibieron" value={yaRecibieron.length} hint="siguen probando" />
          </div>

          <div>
            <div className="flex items-center gap-4 flex-wrap">
              <button
                onClick={() => setVerMail(v => !v)}
                className="text-xs text-data-violet hover:underline"
              >
                {verMail ? 'Ocultar el mail' : 'Ver el mail que les llega'}
              </button>
              <button
                onClick={() => pruebaAMi('nuevos')}
                disabled={probando}
                className="text-xs text-data-violet hover:underline disabled:opacity-50"
              >
                {probando ? 'Mandando…' : 'Mandarme una prueba a mí'}
              </button>
            </div>
            {verMail && preview.mail && (
              <div className="mt-2 border border-line/40 rounded-sm bg-bg-1/40 px-3 py-2.5 text-xs text-ink-1 space-y-2">
                <div><span className="text-ink-3">Asunto:</span> {preview.mail.asunto}</div>
                <div className="whitespace-pre-line leading-relaxed">{preview.mail.texto}</div>
              </div>
            )}
          </div>

          {nuevos.length > 0 ? (
            <FeedbackPruebaTabla filas={nuevos} />
          ) : (
            <p className="text-sm text-ink-3">
              {preview.en_prueba === 0
                ? 'No hay nadie en la prueba ahora.'
                : recien.length > 0
                  ? 'Los que todavía no lo recibieron son recién empezados (abajo): entran solos.'
                  : 'Todos los que están en la prueba ya lo recibieron.'}
            </p>
          )}

          <div className="flex items-center justify-between gap-3 pt-1 border-t border-line/30 flex-wrap">
            <p className="text-[11px] text-ink-3 max-w-md">
              Envía vía Resend. Si un envío falla, esa persona sigue en esta lista para la próxima.
            </p>
            <button
              onClick={() => send('nuevos')}
              disabled={ocupado || loading || nuevosListos.length === 0}
              className="flex items-center gap-1.5 text-sm px-3.5 py-2 rounded bg-data-violet text-white font-medium hover:bg-data-violet/90 disabled:opacity-40 disabled:cursor-not-allowed press"
            >
              <Send size={14} /> {envio.enviando === 'nuevos' ? envio.textoEnviando : `Enviar a ${nuevosListos.length}`}
            </button>
          </div>

          {yaRecibieron.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-line/30">
              <h3 className="text-sm font-medium text-ink-1">
                Ya lo recibieron y siguen en la prueba ({yaRecibieron.length})
              </h3>
              <FeedbackPruebaTabla filas={yaRecibieron} conFecha />
              <div className="flex items-center gap-4 flex-wrap">
                <button
                  onClick={() => setVerReenvio(v => !v)}
                  className="text-xs text-data-violet hover:underline"
                >
                  {verReenvio ? 'Ocultar el mail del reenvío' : 'Ver el mail del reenvío'}
                </button>
                <button
                  onClick={() => pruebaAMi('ya_recibieron')}
                  disabled={probando}
                  className="text-xs text-data-violet hover:underline disabled:opacity-50"
                >
                  Mandarme la prueba del reenvío
                </button>
              </div>
              {verReenvio && preview.mail_reenvio && (
                <div className="border border-line/40 rounded-sm bg-bg-1/40 px-3 py-2.5 text-xs text-ink-1 space-y-2">
                  <div><span className="text-ink-3">Asunto:</span> {preview.mail_reenvio.asunto}</div>
                  <div className="whitespace-pre-line leading-relaxed">{preview.mail_reenvio.texto}</div>
                </div>
              )}
              <div className="flex justify-end">
                <button
                  onClick={() => send('ya_recibieron')}
                  disabled={ocupado || loading || reenvioListos.length === 0}
                  className="flex items-center gap-1.5 text-sm px-3.5 py-2 rounded border border-data-violet/60 text-data-violet font-medium hover:bg-data-violet/10 disabled:opacity-40 disabled:cursor-not-allowed press"
                >
                  <RotateCcw size={14} /> {envio.enviando === 'ya_recibieron' ? envio.textoEnviando : `Volver a mandar a ${reenvioListos.length}`}
                </button>
              </div>
            </div>
          )}

          {recien.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-line/30">
              <h3 className="text-sm font-medium text-ink-1">
                Recién empezados ({recien.length}) · entran a la lista con {preview.min_dias} días de prueba
              </h3>
              <FeedbackPruebaTabla filas={recien} />
            </div>
          )}
        </>
      )}

      <ResultadoEnvio envio={envio} sinLista={!preview}
        descartados="ya no se podían mandar (dejaron la prueba o les llegó otro mail)"
        trabadas="Aparece en «Ya lo recibieron»: a partir de mañana se lo podés mandar con «Volver a mandar»." />
    </div>
  )
}

// Fecha y hora cortas en horario argentino ("1/10 14:32"). Con la hora: si se
// reenvió el mismo día, sólo el día no deja ver a quién le llegó en cuál.
// El backend guarda la marca en UTC sin la "Z", y sin ella el navegador la
// leería como hora local.
function fechaCortaAR(iso) {
  if (!iso) return '—'
  const s = String(iso)
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z')
  if (isNaN(d)) return '—'
  return d.toLocaleString('es-AR', {
    day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    timeZone: 'America/Argentina/Buenos_Aires',
  })
}

function FeedbackPruebaTabla({ filas, conFecha = false }) {
  return (
    <div className="max-h-64 overflow-auto border border-line/40 rounded-sm bg-bg-1/40">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-line/40 text-ink-3 sticky top-0 bg-bg-2/80 backdrop-blur">
            <th className="text-left px-2 py-1">Email</th>
            <th className="text-left px-2 py-1">Saludo</th>
            <th className="text-left px-2 py-1">Etapa</th>
            <th className="text-right px-2 py-1">Le quedan</th>
            {conFecha && <th className="text-right px-2 py-1">Lo recibió</th>}
          </tr>
        </thead>
        <tbody>
          {filas.map(r => (
            <tr key={r.id} className={`border-b border-line/20 ${r.espera ? 'opacity-60' : ''}`}>
              <td className="px-2 py-1 text-ink-1">
                {r.email}
                {r.espera && <div className="text-[10px] text-rendi-warn">{r.espera}</div>}
              </td>
              <td className="px-2 py-1 text-ink-2 whitespace-nowrap" title={r.name ? `Nombre cargado: ${r.name}` : 'Sin nombre cargado'}>
                {r.saludo ? `Hola ${r.saludo},` : <span className="text-ink-3">Hola, (sin nombre)</span>}
              </td>
              <td className="px-2 py-1 text-ink-2">{PLAN_LABEL[r.stage] || '—'}</td>
              <td className="px-2 py-1 text-right tabular text-ink-2">
                {r.days_left} {r.days_left === 1 ? 'día' : 'días'}
              </td>
              {conFecha && (
                <td className="px-2 py-1 text-right tabular text-ink-2">{fechaCortaAR(r.sent_at)}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ─── ReactivarPausaPanel — mail a las cuentas EN PAUSA ───────────────────────
// Las que terminaron la prueba (o el plan) y no eligieron uno: no pueden
// entrar. Misma regla que el muro de la app, del lado del backend. El mail va
// personalizado (nombre, desde cuándo; al que no cargó nada le llega otro que
// le pregunta qué pasó), y cada fila deja ver el mail EXACTO que le llegaría.
// De la cartera sólo viaja SI cargó algo: ni activos ni cantidades, tampoco
// acá (la Política de Privacidad reserva esos datos para prestar el servicio). Dos botones: los que nunca lo recibieron
// (principal) y todos los que están en pausa.
function ReactivarPausaPanel({ toast }) {
  const { preview, loading, recargar: loadPreview } = useVistaPrevia(
    () => api.post('/admin/email/reactivar-pausa', { confirm: false }), toast)
  // envio.enviando: null | 'nuevos' | 'todos' (qué botón está mandando)
  const envio = useEnvioEnTandas({ url: '/admin/email/reactivar-pausa', toast, recargar: loadPreview })
  const ocupado = envio.enviando !== null
  const [probando, setProbando] = useState(null)

  const nuevos = preview?.nuevos || []
  const yaRecibieron = preview?.ya_recibieron || []
  const todas = [...nuevos, ...yaRecibieron]
  // Las filas con `espera` se ven pero no salen: los botones cuentan sólo las otras.
  const nuevosListos = nuevos.filter(t => !t.espera)
  const todosListos = todas.filter(t => !t.espera)
  const conCartera = todas.filter(t => t.con_cartera).length

  async function pruebaAMi(conCarteraCargada) {
    setProbando(conCarteraCargada ? 'con' : 'sin')
    try {
      const r = await api.post('/admin/email/reactivar-pausa',
        { prueba_a_mi: true, con_cartera: conCarteraCargada })
      toast.push(
        r.sent
          ? `Te lo mandé a ${r.to}. Fijate si cayó en Principal y respondelo para ver que la respuesta te llegue.`
          : `No salió el mail de prueba a ${r.to}.`,
        { type: r.sent ? 'success' : 'warn' }
      )
    } catch (e) {
      toast.push('Error al mandar la prueba: ' + e.message, { type: 'error' })
    } finally { setProbando(null) }
  }

  async function send(grupo) {
    const lista = grupo === 'nuevos' ? nuevosListos : todosListos
    const n = lista.length
    if (n === 0) return
    const yaLoTenian = lista.filter(t => t.sent_at).length
    const msg = grupo === 'nuevos'
      ? `¿Mandar el mail a ${n === 1 ? '1 cuenta en pausa que nunca lo recibió' : `${n} cuentas en pausa que nunca lo recibieron`}?`
      : `¿Mandar el mail a TODAS las cuentas en pausa (${n})?` +
        (yaLoTenian ? `\n\n${yaLoTenian} ya lo ${yaLoTenian === 1 ? 'recibió' : 'recibieron'} antes: les llega la versión de recordatorio.` : '')
    await envio.enviar({
      clave: grupo, pregunta: msg, cuerpo: { grupo }, lote: preview?.lote,
      vistos: lista.map(t => ({ id: t.id, sent_at: t.sent_at })),
    })
  }

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Clock size={16} className="text-data-violet" />
          <h2 className="font-semibold text-ink-0">Cuentas en pausa · volver a Rendi</h2>
        </div>
        <button
          onClick={loadPreview}
          disabled={loading || ocupado}
          className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {preview ? 'Recalcular' : 'Ver destinatarios'}
        </button>
      </div>

      <p className="text-xs text-ink-3 leading-relaxed">
        A los que se les terminó la prueba (o el plan) y no eligieron uno: hoy no pueden entrar. Es la misma
        regla que el cartel «en pausa» de la lista de usuarios. El mail va con el nombre de cada uno y desde cuándo
        está en pausa. Si cargó algo, le dice que todo sigue guardado; si no, le pregunta qué pasó. Nunca nombra
        lo que hay en su cartera: la Política de Privacidad promete usar esos datos sólo para el servicio. Tocá
        una fila para ver su mail. En gris: los
        que llevan menos de {preview?.min_dias ?? 3} días en pausa, a los que todavía no les llegó el aviso
        automático «terminó tu prueba», o a los que les llegó otro mail de Rendi en las
        últimas {preview?.espera_horas ?? 24} h. Las respuestas llegan a soporte@. Al que paga, deja de aparecer.
      </p>

      {preview && (
        <>
          <div className="grid grid-cols-3 gap-3">
            <ConvCell label="En pausa" value={preview.en_pausa} hint={`${conCartera} cargaron datos`} />
            <ConvCell label="Nunca lo recibieron" value={nuevos.length}
                      hint={`${nuevosListos.length} se pueden mandar hoy`} />
            <ConvCell label="Ya lo recibieron" value={yaRecibieron.length} hint="siguen en pausa" />
          </div>

          <div className="flex items-center gap-4 flex-wrap">
            <button
              onClick={() => pruebaAMi(true)}
              disabled={probando !== null}
              className="text-xs text-data-violet hover:underline disabled:opacity-50"
            >
              {probando === 'con' ? 'Mandando…' : 'Mandarme la versión «con cartera»'}
            </button>
            <button
              onClick={() => pruebaAMi(false)}
              disabled={probando !== null}
              className="text-xs text-data-violet hover:underline disabled:opacity-50"
            >
              {probando === 'sin' ? 'Mandando…' : 'Mandarme la versión «sin cartera»'}
            </button>
          </div>

          {nuevos.length > 0 ? (
            <PausaTabla filas={nuevos} />
          ) : (
            <p className="text-sm text-ink-3">
              {preview.en_pausa === 0
                ? 'No hay cuentas en pausa ahora.'
                : 'Todas las cuentas en pausa ya lo recibieron.'}
            </p>
          )}

          <div className="flex items-center justify-between gap-3 pt-1 border-t border-line/30 flex-wrap">
            <p className="text-[11px] text-ink-3 max-w-md">
              Envía vía Resend, de a {preview.lote ?? 20} por vez. Si un envío falla, esa persona sigue en la lista
              para la próxima.
            </p>
            <button
              onClick={() => send('nuevos')}
              disabled={ocupado || loading || nuevosListos.length === 0}
              className="flex items-center gap-1.5 text-sm px-3.5 py-2 rounded bg-data-violet text-white font-medium hover:bg-data-violet/90 disabled:opacity-40 disabled:cursor-not-allowed press"
            >
              <Send size={14} /> {envio.enviando === 'nuevos'
                ? envio.textoEnviando
                : `Enviar a ${nuevosListos.length} que nunca lo recibieron`}
            </button>
          </div>

          {yaRecibieron.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-line/30">
              <h3 className="text-sm font-medium text-ink-1">
                Ya lo recibieron y siguen en pausa ({yaRecibieron.length})
              </h3>
              <PausaTabla filas={yaRecibieron} conFecha />
            </div>
          )}

          {todas.length > 0 && (
            <div className="flex items-center justify-between gap-3 pt-3 border-t border-line/30 flex-wrap">
              <p className="text-[11px] text-ink-3 max-w-md">
                Para mandárselo a todos los que están en pausa, lo hayan recibido o no. A los que ya lo tenían les
                llega la versión de recordatorio (otra apertura, mismo asunto).
              </p>
              <button
                onClick={() => send('todos')}
                disabled={ocupado || loading || todosListos.length === 0}
                className="flex items-center gap-1.5 text-sm px-3.5 py-2 rounded border border-data-violet/60 text-data-violet font-medium hover:bg-data-violet/10 disabled:opacity-40 disabled:cursor-not-allowed press"
              >
                <Send size={14} /> {envio.enviando === 'todos'
                  ? envio.textoEnviando
                  : `Mandar a todos los en pausa (${todosListos.length})`}
              </button>
            </div>
          )}
        </>
      )}

      <ResultadoEnvio envio={envio} sinLista={!preview}
        descartados="ya no se podían mandar (pagaron, o les llegó otro mail hace poco)"
        trabadas="Aparece en «Ya lo recibieron»: a partir de mañana se lo podés mandar con «Mandar a todos»." />
    </div>
  )
}

// "2026-10-03" → "3/10". La fecha ya viene como día argentino.
function diaCorto(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '')
  return m ? `${Number(m[3])}/${Number(m[2])}` : '—'
}

function PausaTabla({ filas, conFecha = false }) {
  const [abierta, setAbierta] = useState(null)   // id de la fila con el mail a la vista
  const columnas = conFecha ? 5 : 4
  return (
    <div className="max-h-80 overflow-auto border border-line/40 rounded-sm bg-bg-1/40">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-line/40 text-ink-3 sticky top-0 bg-bg-2/80 backdrop-blur">
            <th className="text-left px-2 py-1">Email</th>
            <th className="text-left px-2 py-1">Saludo</th>
            <th className="text-left px-2 py-1">Cargó datos</th>
            <th className="text-right px-2 py-1">En pausa</th>
            {conFecha && <th className="text-right px-2 py-1">Lo recibió</th>}
          </tr>
        </thead>
        <tbody>
          {filas.map(r => (
            <PausaFila key={r.id} r={r} conFecha={conFecha} columnas={columnas}
              abierta={abierta === r.id}
              alTocar={() => setAbierta(a => (a === r.id ? null : r.id))} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function PausaFila({ r, conFecha, columnas, abierta, alTocar }) {
  return (
    <>
      <tr onClick={alTocar} title="Ver el mail que le llega"
        className={`border-b border-line/20 cursor-pointer hover:bg-bg-2/60 ${r.espera ? 'opacity-60' : ''}`}>
        <td className="px-2 py-1 text-ink-1">
          {r.email}
          {r.espera && <div className="text-[10px] text-rendi-warn">{r.espera}</div>}
        </td>
        <td className="px-2 py-1 text-ink-2 whitespace-nowrap" title={r.name ? `Nombre cargado: ${r.name}` : 'Sin nombre cargado'}>
          {r.saludo ? `Hola ${r.saludo},` : <span className="text-ink-3">Hola, (sin nombre)</span>}
        </td>
        <td className="px-2 py-1 text-ink-2">
          {r.con_cartera ? 'sí' : <span className="text-ink-3">nada cargado</span>}
        </td>
        <td className="px-2 py-1 text-right tabular text-ink-2 whitespace-nowrap">
          desde {diaCorto(r.pausa_desde)} · {r.dias_en_pausa} {r.dias_en_pausa === 1 ? 'día' : 'días'}
        </td>
        {conFecha && (
          <td className="px-2 py-1 text-right tabular text-ink-2">{fechaCortaAR(r.sent_at)}</td>
        )}
      </tr>
      {abierta && r.mail && (
        <tr className="border-b border-line/20 bg-bg-2/40">
          <td colSpan={columnas} className="px-3 py-2.5 text-ink-1 space-y-2">
            <div><span className="text-ink-3">Asunto:</span> {r.mail.asunto}</div>
            <div className="whitespace-pre-line leading-relaxed">{r.mail.texto}</div>
          </td>
        </tr>
      )}
    </>
  )
}

// ─── BackupPanel — backup manual de la base a S3 (antes de recompute/repair) ──
function BackupPanel({ toast }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)

  async function backup() {
    setBusy(true); setResult(null)
    try {
      const r = await api.post('/admin/backup-trigger')
      setResult(r)
      toast.push(r.ok ? 'Backup subido a S3 ✓' : 'Backup terminó con errores — revisá', { type: r.ok ? 'success' : 'warn' })
    } catch (e) {
      toast.push('Error en el backup: ' + (e.message || ''), { type: 'error' })
    } finally { setBusy(false) }
  }

  const st = result?.stats || {}
  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-2">
          <Database size={16} className="text-rendi-accent mt-0.5 flex-shrink-0" />
          <div>
            <h2 className="font-semibold text-ink-0">Backup ahora</h2>
            <p className="text-xs text-ink-3 leading-relaxed mt-0.5">
              Sube una copia de la base a S3 (el mismo backup que el cron diario). <b>Hacelo antes de
              Aplicar</b> cualquier Recompute o Reparar snapshots.
            </p>
          </div>
        </div>
        <button onClick={backup} disabled={busy}
          className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-md bg-rendi-accent/15 text-rendi-accent hover:bg-rendi-accent/25 disabled:opacity-50 flex-shrink-0">
          {busy ? <RefreshCw size={14} className="animate-spin" /> : <Database size={14} />}
          {busy ? 'Haciendo backup…' : 'Hacer backup'}
        </button>
      </div>
      {result && (
        <div className={`mt-3 text-xs px-3 py-2 rounded-md border ${result.ok ? 'bg-rendi-pos/10 border-rendi-pos/30 text-rendi-pos' : 'bg-rendi-warn/10 border-rendi-warn/30 text-rendi-warn'}`}>
          {result.ok ? '✅ Backup subido a S3' : '⚠ Backup con errores'}
          {(st.s3_key || st.key) && <span className="text-ink-2"> · {st.s3_key || st.key}</span>}
          {st.size_bytes && <span className="text-ink-2"> · {(st.size_bytes / 1e6).toFixed(1).replace('.', ',')} MB</span>}
          {st.errors?.length > 0 && <span className="text-ink-2"> · {st.errors.length} error(es)</span>}
        </div>
      )}
    </div>
  )
}

// ─── TrialInvitePanel — "ya podés probar Rendi Pro gratis", de a tandas ──────
// El aviso se manda por tandas al azar (50 por defecto) y cada persona avisada
// sale del bolillero: la tanda siguiente sortea sólo entre los que faltan. Así
// la difusión se abre de a poco —y con ella el gasto de IA— sin depender de un
// tope automático.
//
// Los candidatos salen de trial.eligibility(), el MISMO chequeo que decide si
// el botón aparece: nadie recibe una invitación que después no puede aceptar.
const TRIAL_VARIANTES = [
  { id: 'directo', label: 'Ahora podés probar Rendi Pro gratis', hint: 'el aviso derecho, sin vuelta' },
  { id: 'cartera', label: '¿Qué te diría de tu cartera?', hint: 'arranca por lo que va a ver de SU cartera' },
]

function TrialInvitePanel({ toast }) {
  const [limit, setLimit] = useState(50)
  const [variant, setVariant] = useState('directo')
  const { preview, loading, recargar: loadPreview, invalidar } = useVistaPrevia(
    () => api.post('/admin/email/trial-invite', { confirm: false, limit, variant }), toast)
  const envio = useEnvioEnTandas({ url: '/admin/email/trial-invite', toast, recargar: loadPreview })
  const ocupado = envio.enviando !== null

  // Se les manda a los que sorteó la vista previa (los que se ven), no a otro sorteo.
  async function send() {
    const lista = preview?.recipients || []
    const n = lista.length
    if (!n) return
    await envio.enviar({
      pregunta: `¿Mandar el aviso de la prueba gratis a ${n} persona${n > 1 ? 's' : ''}? `
                + 'Quedan marcadas y no vuelven a salir sorteadas.',
      cuerpo: { variant }, lote: preview?.lote, vistos: lista.map(r => ({ id: r.id })),
    })
  }

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Mail size={16} className="text-data-violet" />
          <h2 className="font-semibold text-ink-0">Prueba gratis · avisar por tandas</h2>
        </div>
        <button
          onClick={loadPreview}
          disabled={loading || ocupado}
          className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {preview ? 'Recalcular' : 'Ver la tanda'}
        </button>
      </div>

      <p className="text-xs text-ink-3 leading-relaxed">
        Sortea <b>{limit}</b> personas entre las que todavía no recibieron el aviso; al confirmar, les manda el mail
        a esas mismas (de a {preview?.lote ?? 20} por vez, con una pausa entre mail y mail) y las marca.
        La próxima tanda sortea sólo entre las que faltan, así que <b>nadie lo recibe dos veces</b>. Sólo entran
        quienes hoy <b>pueden activar la prueba</b> (mismo chequeo que el botón), así que nadie recibe una invitación
        que después no puede aceptar. Un envío que falla no deja la marca: vuelve al bolillero.
      </p>

      <div className="flex items-end gap-3 flex-wrap">
        <label className="text-[11px] text-ink-3">
          Tamaño de la tanda
          <input
            type="number" min={1} max={200} value={limit} disabled={ocupado}
            onChange={e => { setLimit(Math.max(1, Math.min(200, Number(e.target.value) || 1))); invalidar() }}
            className="mt-1 block w-24 bg-bg-2 dark:bg-bg-1 border border-line/60 rounded-md px-2 py-1 text-sm text-ink-0"
          />
        </label>
        <label className="text-[11px] text-ink-3 flex-1 min-w-[240px]">
          Texto del mail
          <select
            value={variant}
            disabled={ocupado}
            onChange={e => { setVariant(e.target.value); invalidar() }}
            className="mt-1 block w-full bg-bg-2 dark:bg-bg-1 border border-line/60 rounded-md px-2 py-1 text-sm text-ink-0"
          >
            {TRIAL_VARIANTES.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
          <span className="block mt-1 text-[10px] text-ink-3">
            {TRIAL_VARIANTES.find(v => v.id === variant)?.hint}
          </span>
        </label>
      </div>

      {preview && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <ConvCell label="En esta tanda" value={preview.en_esta_tanda} hint="se les manda ahora" />
            <ConvCell label="Elegibles" value={preview.elegibles} hint="pueden activar hoy" />
            <ConvCell label="Quedan después" value={preview.quedan_despues} hint="para próximas tandas" />
            <ConvCell label="Ya avisados" value={preview.ya_avisados} hint="no vuelven a salir" />
          </div>

          {preview.recipients?.length > 0 && (
            <div className="max-h-48 overflow-auto border border-line/50 rounded-md divide-y divide-line/40">
              {preview.recipients.map(r => (
                <div key={r.id} className="px-3 py-1.5 text-[11px] text-ink-2 flex justify-between gap-3">
                  <span className="truncate">{r.email}</span>
                  <span className="text-ink-3 flex-shrink-0">{r.name || '—'}</span>
                </div>
              ))}
            </div>
          )}

          <button
            onClick={send}
            disabled={ocupado || loading || !preview.en_esta_tanda}
            className="w-full text-sm font-medium bg-data-violet hover:bg-data-violet/90 text-white rounded-md py-2 disabled:opacity-50 transition-colors"
          >
            {envio.enviando ? envio.textoEnviando
              : preview.en_esta_tanda ? `Mandar el aviso a ${preview.en_esta_tanda}`
              : 'No queda nadie por avisar'}
          </button>
        </>
      )}

      <ResultadoEnvio envio={envio} sinLista={!preview}
        descartados="ya no se podían mandar (activaron la prueba o dejaron de poder activarla)"
        trabadas="No vuelve a salir en el sorteo: el aviso hay que mandárselo por otro lado." />
    </div>
  )
}


// ─── RegaloMasivoPanel — N días de plan a todas las cuentas que no pagan ─────
// La vista previa no toca nada: dice a quién le toca, qué recibe cada uno y
// quién queda afuera con su motivo (las reglas viven en el backend,
// `_regalo_masivo_clasificar`). "Regalar" manda de a tandas SÓLO las cuentas
// que se ven, y el backend vuelve a clasificar cada una en el momento: si
// alguien pagó entre la vista previa y el click, ya no recibe. Un segundo click
// el mismo día no suma otra vez. No manda mails.
const REGALO_GRUPOS = {
  prueba:   { label: 'En su prueba gratis', hint: 'la prueba se alarga' },
  regalo:   { label: 'Con un regalo vigente', hint: 'suma en el mismo plan' },
  sin_plan: { label: 'Sin plan vigente', hint: 'días de Pro desde hoy' },
}
const REGALO_MOTIVOS = {
  paga: 'Pagan',
  prueba_sin_usar: 'Tienen la prueba gratis sin usar',
  admin: 'Admin',
  asesor: 'Asesor o cliente de un asesor',
  ya_recibio: 'Ya lo recibieron hoy',
  revisar: 'Plan vigente sin pago ni regalo: revisar a mano',
}

// Manda las cuentas que se ven de a `lote`. Si un pedido falla, para ahí y
// devuelve lo hecho hasta entonces con `corte`: el backend no repite a quien ya
// recibió hoy, así que volver a apretar completa lo que faltó.
export async function regalarEnTandas({ cuentas, dias, lote, pedir, alAvanzar }) {
  const total = { regaladas: 0, salteadas: 0, errores: 0, corte: null }
  for (let i = 0; i < cuentas.length; i += lote) {
    alAvanzar?.(i)
    try {
      const r = await pedir({ days: dias, confirm: true, ids: cuentas.slice(i, i + lote).map(c => c.id) })
      total.regaladas += r.regaladas.length
      total.salteadas += r.salteadas.length
      total.errores += r.errores
    } catch (e) {
      total.corte = e.message || 'error'
      break
    }
  }
  return total
}

export function VistaPreviaRegalo({ preview }) {
  const afuera = Object.values(preview.por_motivo).reduce((a, b) => a + b, 0)
  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {Object.entries(REGALO_GRUPOS).map(([k, g]) => (
          <ConvCell key={k} label={g.label} value={preview.por_grupo[k] || 0} hint={g.hint} />
        ))}
      </div>
      {afuera > 0 && (
        <details className="text-xs text-ink-3">
          <summary className="cursor-pointer select-none">Quedan afuera: {afuera}</summary>
          <ul className="mt-2 space-y-1">
            {Object.entries(preview.por_motivo).map(([m, n]) => {
              const quienes = preview.excluidas.filter(x => x.motivo === m)
              return (
                <li key={m}>
                  <span className="text-ink-2">{REGALO_MOTIVOS[m] || m}</span>: <span className="tabular">{n}</span>
                  {' · '}{quienes.slice(0, 8).map(x => x.email).join(', ')}{quienes.length > 8 && ' …'}
                </li>
              )
            })}
          </ul>
        </details>
      )}
    </>
  )
}

function RegaloMasivoPanel({ toast }) {
  const [dias, setDias] = useState(5)
  const { preview, loading, recargar, invalidar } = useVistaPrevia(
    () => api.post('/admin/billing/regalo-masivo', { days: dias }), toast)
  const [regalando, setRegalando] = useState(null)   // { hechas, total } mientras corre
  const [resultado, setResultado] = useState(null)

  const cuentas = preview?.cuentas || []

  async function regalar() {
    const n = cuentas.length
    if (n === 0) return
    const ok = await confirmar(
      `¿Regalar ${preview.days} días a ${n} cuenta${n > 1 ? 's' : ''}? ` +
      'Quien paga no recibe nada. No se puede deshacer desde el panel.',
      { si: `Regalar ${preview.days} días` })
    if (!ok) return
    setResultado(null)
    const total = await regalarEnTandas({
      cuentas, dias: preview.days, lote: preview.lote || 50,
      pedir: (cuerpo) => api.post('/admin/billing/regalo-masivo', cuerpo),
      alAvanzar: (hechas) => setRegalando({ hechas, total: n }),
    })
    if (total.corte) {
      toast.push('Se cortó a mitad del regalo: ' + total.corte + '. Volvé a mirar la lista: lo hecho no se repite.', { type: 'error' })
    }
    setRegalando(null)
    setResultado(total)
    recargar()
  }

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Gift size={16} className="text-emerald-500" />
          <h2 className="font-semibold text-ink-0">Regalar días a todos</h2>
        </div>
        <button
          onClick={recargar}
          disabled={loading || regalando !== null}
          className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {preview ? 'Recalcular' : 'Ver a quiénes'}
        </button>
      </div>

      <p className="text-xs text-ink-3 leading-relaxed">
        Suma días a todas las cuentas que <b>no pagan</b>: a quien está en su prueba gratis se la alarga, a quien tiene
        un regalo se lo alarga en el mismo plan, y a quien no tiene plan vigente le da esos días de Pro desde hoy.
        Quedan afuera quienes pagan y quienes todavía tienen la prueba gratis sin usar (un regalo se la taparía).
        No manda mails.
      </p>

      <label className="flex items-center gap-2 text-xs text-ink-2">
        Días
        <input
          type="number" min={1} max={30} value={dias} disabled={regalando !== null}
          onChange={e => { setDias(Math.max(1, Math.min(30, Number(e.target.value) || 1))); invalidar() }}
          className="w-16 rounded border border-line bg-bg-1 px-2 py-1 text-ink-0 tabular"
        />
      </label>

      {preview && (
        <>
          <VistaPreviaRegalo preview={preview} />

          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={regalar}
              disabled={cuentas.length === 0 || regalando !== null}
              className="flex items-center gap-1.5 text-xs px-3 py-2 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25 disabled:opacity-50"
            >
              <Gift size={12} />
              {regalando
                ? `Regalando… ${regalando.hechas} de ${regalando.total}`
                : `Regalar ${preview.days} días a ${cuentas.length} cuenta${cuentas.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </>
      )}

      {resultado && (
        <p className="text-xs text-ink-2">
          Listo: <span className="tabular">{resultado.regaladas}</span> cuentas recibieron los días
          {resultado.salteadas > 0 && <>, <span className="tabular">{resultado.salteadas}</span> se saltearon (cambiaron desde la vista previa)</>}
          {resultado.errores > 0 && <>, <span className="tabular">{resultado.errores}</span> fallaron (volvé a apretar: lo hecho no se repite)</>}.
        </p>
      )}
    </div>
  )
}


// ─── GiftPlanPanel — mail "te regalamos un mes de Pro, cargá tu historial" ────
// Para usuarios con ≤1 operación a los que YA se les regaló un mes de Pro (vía
// grant-comp). Preview (confirm:false) muestra la lista + su tier/regalo sin
// mandar nada; "Enviar" les manda, de a tandas, a los que se ven: el backend
// marca gift_plan_email_sent_at antes de mandar contra la fecha que se vio, así
// que re-correr o un doble click no duplican. "Reenviar" no incluye a los que lo
// recibieron en las últimas 24 h.
//   • only_gifted: solo a quienes tienen un comp Pro/Plus activo (no promete un
//     regalo a quien no lo recibió). Default ON por seguridad.
//   • El backend excluye SIEMPRE a los que están en su prueba gratis y los
//     reporta en excluded_in_trial: su crédito no tiene anchor, así que pasaban
//     por "comp activo" y recibían el mail en la mitad de la prueba.
function GiftPlanPanel({ toast }) {
  const [resend, setResend] = useState(false)
  const [onlyGifted, setOnlyGifted] = useState(true)
  const { preview, loading, recargar: loadPreview, invalidar } = useVistaPrevia(
    () => api.post('/admin/email/gift-plan', { confirm: false, only_gifted: onlyGifted }), toast)
  const envio = useEnvioEnTandas({ url: '/admin/email/gift-plan', toast, recargar: loadPreview })
  const ocupado = envio.enviando !== null

  const recipients = preview?.recipients || []
  const pending = recipients.filter(r => !r.already_sent_at)
  // Las filas con `espera` (lo recibieron hace poco) se ven pero no se reenvían.
  const toSend = resend ? recipients.filter(r => !r.espera) : pending

  async function send() {
    const n = toSend.length
    if (n === 0) return
    const msg = resend
      ? `¿Reenviar el mail de regalo Pro a los ${n} destinatarios? Incluye a los que ya lo recibieron.`
      : `¿Mandar el mail "te regalamos un mes de Pro" a ${n} usuario${n > 1 ? 's' : ''}? Los que ya lo recibieron se saltean.`
    await envio.enviar({
      pregunta: msg, cuerpo: { resend, only_gifted: onlyGifted }, lote: preview?.lote,
      vistos: toSend.map(r => ({ id: r.id, sent_at: r.already_sent_at })),
    })
  }

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Mail size={16} className="text-emerald-500" />
          <h2 className="font-semibold text-ink-0">Regalo Pro · cargá tu historial</h2>
        </div>
        <button
          onClick={loadPreview}
          disabled={loading || ocupado}
          className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {preview ? 'Recalcular' : 'Ver destinatarios'}
        </button>
      </div>

      <p className="text-xs text-ink-3 leading-relaxed">
        Usuarios con ≤1 operación a los que les regalaste un mes de Pro. El mail les avisa del regalo y los empuja a
        importar su historial para aprovecharlo. Con <b>“solo con regalo activo”</b> se manda únicamente a quienes
        tienen un comp Pro/Plus vigente (no promete un regalo a quien no lo tiene). Los que ya lo recibieron se saltean.
        Los que están en su <b>prueba gratis</b> quedan siempre afuera: el mail les ofrecería de regalo lo que ya tienen,
        y la prueba trae su propia secuencia de avisos.
      </p>

      <label className="flex items-center gap-1.5 text-[11px] text-ink-3 cursor-pointer select-none">
        <input type="checkbox" checked={onlyGifted} disabled={ocupado} onChange={e => { setOnlyGifted(e.target.checked); invalidar() }} className="accent-emerald-500" />
        Solo a quienes tienen el regalo (Pro/Plus) activo
      </label>

      {preview && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <ConvCell label="Candidatos" value={preview.total_candidates} hint="≤1 operación" />
            <ConvCell label="Con regalo activo" value={preview.with_gift} hint="comp Pro/Plus vigente" />
            {/* Se muestra para que el número no se caiga en silencio: son los que
                quedaron afuera por estar en su prueba gratis. */}
            <ConvCell label="En prueba gratis" value={preview.excluded_in_trial ?? 0} hint="excluidos: ya lo tienen" />
            <ConvCell label="A enviar ahora" value={pending.length} hint="nunca recibieron" />
          </div>

          {recipients.length > 0 ? (
            <div className="max-h-64 overflow-y-auto border border-line/40 rounded-sm bg-bg-1/40">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-line/40 text-ink-3 sticky top-0 bg-bg-2/80 backdrop-blur">
                    <th className="text-left px-2 py-1">Email</th>
                    <th className="text-left px-2 py-1">Nombre</th>
                    <th className="text-right px-2 py-1">Actividad</th>
                    <th className="text-left px-2 py-1">Plan</th>
                    <th className="text-left px-2 py-1">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {recipients.map(r => (
                    <tr key={r.id} className="border-b border-line/20">
                      <td className="px-2 py-1 text-ink-1">
                        {r.email}
                        {r.espera && <div className="text-[10px] text-rendi-warn">{r.espera}</div>}
                      </td>
                      <td className="px-2 py-1 text-ink-2">{r.name || '—'}</td>
                      <td className="px-2 py-1 text-right tabular text-ink-2">{r.activity}</td>
                      <td className="px-2 py-1">
                        {r.has_gift
                          ? <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{r.tier}</span>
                          : <span className="text-amber-600 dark:text-amber-400" title="Sin comp activo — no recibió el regalo">{r.tier || 'free'} ⚠</span>}
                      </td>
                      <td className="px-2 py-1">
                        {r.already_sent_at
                          ? <span className="text-emerald-600 dark:text-emerald-400">enviado</span>
                          : <span className="text-ink-3">pendiente</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-ink-3">No hay usuarios que cumplan el criterio.</p>
          )}

          <div className="flex items-center justify-between gap-3 pt-1 border-t border-line/30 flex-wrap">
            <div className="space-y-1.5">
              <p className="text-[11px] text-ink-3 max-w-md">
                Envía vía Resend, de a {preview.lote ?? 20} por vez y con una pausa entre mail y mail. Los que
                fallan no se marcan como enviados → se reintentan solos la próxima vez.
              </p>
              <label className="flex items-center gap-1.5 text-[11px] text-ink-3 cursor-pointer select-none">
                <input type="checkbox" checked={resend} disabled={ocupado} onChange={e => setResend(e.target.checked)} className="accent-emerald-500" />
                Reenviar a los que ya recibieron (para re-testear el email) · no a los de
                las últimas {preview.espera_horas ?? 24} h
              </label>
            </div>
            <button
              onClick={send}
              disabled={ocupado || loading || toSend.length === 0}
              className="flex items-center gap-1.5 text-sm px-3.5 py-2 rounded-md bg-emerald-500 text-white font-medium hover:bg-emerald-500/90 disabled:opacity-40 disabled:cursor-not-allowed press"
            >
              <Send size={14} /> {envio.enviando ? envio.textoEnviando : `Enviar a ${toSend.length}`}
            </button>
          </div>
        </>
      )}

      <ResultadoEnvio envio={envio} sinLista={!preview}
        descartados="ya no se podían mandar (cargaron operaciones, arrancaron la prueba, perdieron el regalo o lo recibieron hace poco)"
        trabadas="Figura como «enviado»: a partir de mañana se lo podés mandar con «Reenviar»." />
    </div>
  )
}

// Badge de plan en la tabla de usuarios. `affected` = pagó pero quedó en free
// (mostramos "afectado" en ámbar). Caso contrario, color por plan.
//
// `estado` (backend: `_completar_estado_admin`) corrige lo que el tier solo no
// cuenta. Sin él, quien se registró y nunca confirmó el mail salía "free", y en
// la cohorte que nace sin plan gratis eso parecía una prueba que no arrancó:
// la prueba arranca recién al confirmar. Y al que se le terminó la prueba y no
// pagó también le decía "free", cuando lo que ve es la pantalla de elegir plan.
const TEXTO_PAUSA = {
  plan_terminado: 'Se le terminó un plan (pagado o regalado) y no eligió otro: ve la pantalla de elegir plan y no puede usar Rendi.',
  prueba_terminada: 'Terminó sus 20 días de prueba y no eligió plan: ve la pantalla de elegir plan y no puede usar Rendi.',
  prueba_usada: 'Esa casilla de mail ya había usado la prueba en otra cuenta, así que acá no arrancó: ve la pantalla de elegir plan.',
}

// Cliente que dio de alta un asesor (Plan Asesor). Hasta el 12/2026 la fila se
// veía igual que un registro abandonado —«sin confirmar», «Pendiente», mail
// raro— y con el tacho al lado: se borraron 3 clientes del asesor piloto
// creyendo que eran cuentas internas. Por eso dice de quién es, en palabras.
function ClienteDeAsesor({ c }) {
  return (
    <span
      className="ml-2 text-[12px] px-1.5 py-0.5 rounded bg-data-violet/15 text-data-violet font-semibold"
      title={'Cuenta que creó el asesor para cargar la cartera de un cliente suyo. '
        + 'No es de Rendi ni de prueba: tiene datos reales. No se borra ni se aprueba '
        + 'desde acá; si hay que sacarla, la quita el asesor desde «Tus clientes».'}
    >
      Cliente de {c.asesor}{c.etiqueta ? ` · ${c.etiqueta}` : ''}
    </span>
  )
}

function PlanBadge({ plan, affected, creditActive, daysRemaining, estado, pausaMotivo, requiresPlan }) {
  if (estado === 'cliente_de_asesor') {
    return (
      <span
        className="inline-flex items-center text-[12px] px-1.5 py-0.5 rounded font-semibold bg-data-violet/15 text-data-violet"
        title="Lo ve su asesor con su propio plan. La persona no entra hasta que reclama la cuenta."
      >
        del asesor
      </span>
    )
  }
  if (affected) {
    return (
      <span
        className="inline-flex items-center gap-1 text-[12px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-400 font-semibold"
        title="Tiene crédito vigente pero el tier quedó en free — restaurable"
      >
        <AlertTriangle size={10} /> afectado
      </span>
    )
  }
  if (estado === 'sin_confirmar') {
    return (
      <span
        className="inline-flex items-center text-[12px] px-1.5 py-0.5 rounded font-semibold bg-bg-2 text-ink-3 dark:bg-bg-2/60 italic"
        title={requiresPlan
          ? 'Se registró pero nunca confirmó el mail, así que no puede entrar. La prueba de 20 días arranca sola el día que lo confirme.'
          : 'Se registró pero nunca confirmó el mail, así que no puede entrar.'}
      >
        sin confirmar
      </span>
    )
  }
  if (estado === 'en_pausa') {
    return (
      <span
        className="inline-flex items-center text-[12px] px-1.5 py-0.5 rounded font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-400"
        title={TEXTO_PAUSA[pausaMotivo] || 'No tiene plan y ve la pantalla de elegir plan.'}
      >
        en pausa
        {pausaMotivo === 'prueba_usada' && (
          <span className="ml-1 font-medium opacity-70">· sin prueba</span>
        )}
      </span>
    )
  }
  const styles = {
    admin: 'bg-rendi-accent/15 text-rendi-accent',
    plus: 'bg-data-violet/15 text-data-violet',
    pro: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
    // El Asesor se distingue del resto a propósito: no es un escalón más de la
    // escalera Free→Plus→Pro, es otro producto (multi-cliente).
    advisor: 'bg-data-violet/25 text-data-violet ring-1 ring-data-violet/40',
    free: 'bg-bg-2 text-ink-3 dark:bg-bg-2/60',
  }
  const cls = styles[plan] || styles.free
  const etiqueta = plan === 'advisor' ? 'asesor' : (plan || 'free')
  const showDays = creditActive && plan !== 'free' && plan !== 'admin' && daysRemaining != null
  const lowDays = showDays && daysRemaining <= 5
  return (
    <span className={`inline-flex items-center text-[12px] px-1.5 py-0.5 rounded font-semibold ${cls}`}>
      {etiqueta}
      {showDays ? (
        <span
          className={`ml-1 normal-case font-medium ${lowDays ? 'text-amber-700 dark:text-amber-400' : 'opacity-70'}`}
          title={`Le ${daysRemaining === 1 ? 'queda' : 'quedan'} ${daysRemaining} ${daysRemaining === 1 ? 'día' : 'días'} de crédito antes de ${requiresPlan ? 'quedar en pausa (no tiene plan gratis)' : 'volver a Free'}`}
        >
          · {daysRemaining}d
        </span>
      ) : creditActive && plan !== 'free' && plan !== 'admin' && (
        <span className="ml-1 normal-case font-normal opacity-70" title="Crédito vigente">· crédito</span>
      )}
    </span>
  )
}

// ─── ConversionPanel — analytics del paywall Free → Pro ──────────────────────
// Aggregates de plan_events (Fase 3). Vacío si no hay events todavía.
// ─── BackfillPanel — recomputar posiciones de cuentas ya importadas ──────────
// Aplica a cuentas viejas los fixes de FIFO (currency-aware + neteo dólar-MEP) y
// la amortización de bonos, sin que el usuario re-importe. Simular (sobre copia,
// no toca nada) → revisar → Aplicar.
function BackfillPanel({ toast }) {
  const CHUNK = 25  // usuarios por request (clonar+recomputar a todos juntos timeout-eaba)
  const [preview, setPreview] = useState(null)
  const [loading, setLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [progress, setProgress] = useState(null)  // {done, total}
  const [costMode, setCostMode] = useState(false)  // false = solo seguro (cantidad); true = solo costo (sin tocar cantidades)

  // Procesa TODOS los usuarios por tandas de CHUNK, acumulando el resultado.
  async function runChunks(doApply) {
    let offset = 0, total = 1
    const safeOnly = costMode ? 'false' : 'true'
    const costOnly = costMode ? 'true' : 'false'
    const agg = { users_changed: 0, positions_changed: 0, cost_positions_changed: 0,
                  changes: [], cost_changes: [], errors: [], total_users: 0, cost_mode: costMode }
    do {
      const r = await api.post(`/admin/backfill-recompute?safe_only=${safeOnly}&cost_only=${costOnly}&apply=${doApply}&offset=${offset}&limit=${CHUNK}`)
      total = r.total_all_users || 0
      agg.users_changed += r.users_changed || 0
      agg.positions_changed += r.positions_changed || 0
      agg.cost_positions_changed += r.cost_positions_changed || 0
      agg.total_users = total
      if (agg.changes.length < 2000) agg.changes.push(...(r.changes || []))
      else agg.truncated = true
      if (agg.cost_changes.length < 2000) agg.cost_changes.push(...(r.cost_changes || []))
      if (r.errors?.length) agg.errors.push(...r.errors)
      offset += CHUNK
      setProgress({ done: Math.min(offset, total), total })
    } while (offset < total)
    return agg
  }

  async function simulate() {
    setLoading(true); setPreview(null); setProgress({ done: 0, total: 0 })
    try {
      setPreview(await runChunks(false))
    } catch (e) {
      toast.push('Error al simular: ' + e.message, { type: 'error' })
    } finally { setLoading(false); setProgress(null) }
  }

  async function apply() {
    if (!preview) return
    const detail = costMode
      ? `${preview.cost_positions_changed || 0} bonos a corregir (per-100→per-1), SIN tocar cantidades ni comisiones`
      : `${preview.positions_changed} cambios seguros de cantidad`
    if (!await confirmar(`¿Aplicar a ${preview.users_changed} cuenta${preview.users_changed === 1 ? '' : 's'} ` +
                 `(${detail})? Hacé un backup antes. Solo es reversible desde backup.`)) return
    setApplying(true); setProgress({ done: 0, total: 0 })
    try {
      const r = await runChunks(true)
      toast.push(`Aplicado: ${r.users_changed} cuentas · ${costMode ? `${r.cost_positions_changed} de costo` : `${r.positions_changed} seguros`}`, { type: 'success' })
      await simulate()  // re-simular → debería dar 0 cambios (idempotente)
    } catch (e) {
      toast.push('Error al aplicar: ' + e.message, { type: 'error' })
    } finally { setApplying(false); setProgress(null) }
  }

  const changes = preview?.changes || []

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <RotateCcw size={16} className="text-data-violet" />
          <h2 className="font-semibold text-ink-0">Recomputar posiciones — {costMode ? 'solo bonos (per-100→per-1)' : 'solo cambios seguros'}</h2>
        </div>
        <button
          onClick={simulate}
          disabled={loading || applying}
          className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {preview ? 'Volver a simular' : 'Simular corrección'}
        </button>
      </div>

      <label className="flex items-start gap-2 text-xs text-ink-2 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={costMode}
          onChange={e => { setCostMode(e.target.checked); setPreview(null) }}
          disabled={loading || applying}
          className="mt-0.5 accent-data-violet"
        />
        <span>
          <b>Modo solo bonos</b> — corrige la unidad de los bonos <b>per-100→per-1</b> sobre las posiciones
          <b>actuales</b>, <b>sin recomputar cantidades</b> (no re-corre el FIFO) y <b>sin tocar comisiones</b>
          (esa normalización es muy amplia/aproximada, se trabaja aparte). El "Simular" muestra solo el ÷100 de bonos; revisalo y hacé backup antes de aplicar.
        </span>
      </label>

      <p className="text-xs text-ink-3 leading-relaxed">
        Aplica a las cuentas <b>ya importadas</b> SOLO los cambios <b>inequívocos</b>: fantasmas dólar-MEP de acciones que
        van a <b>cero</b>, <b>letras vencidas</b>, <b>bonos 100% amortizados</b> y <b>amortizaciones limpias</b> (× su
        factor exacto). Todo lo dudoso de bonos-conducto (inflaciones, reducciones raras) se <b>omite</b> — así no rompe
        nada. <b>Simular</b> corre sobre una copia (no toca nada) y te muestra qué cambiaría; recién <b>Aplicar</b> modifica.
        Idempotente, no toca el cash. Hacé un backup antes de aplicar.
      </p>

      {progress && progress.total > 0 && (loading || applying) && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs text-ink-3">
            <span>{applying ? 'Aplicando…' : 'Simulando…'}</span>
            <span className="tabular">{progress.done} / {progress.total} cuentas</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-bg-2 dark:bg-bg-2/40 overflow-hidden">
            <div
              className="h-full bg-data-violet transition-all"
              style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
            />
          </div>
        </div>
      )}

      {preview && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <ConvCell label="Cuentas a corregir" value={preview.users_changed} hint={`de ${preview.total_users}`} />
            {costMode
              ? <ConvCell label="Cambios de costo" value={preview.cost_positions_changed || 0} hint="invested / comisión" />
              : <ConvCell label="Cambios seguros" value={preview.positions_changed} hint="solo lo inequívoco" />}
          </div>

          {!costMode && (changes.length > 0 ? (
            <div className="max-h-64 overflow-y-auto border border-line/40 rounded-sm bg-bg-1/40">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-line/40 text-ink-3 sticky top-0 bg-bg-2/80 backdrop-blur">
                    <th className="text-left px-2 py-1">Usuario</th>
                    <th className="text-left px-2 py-1">Broker</th>
                    <th className="text-left px-2 py-1">Activo</th>
                    <th className="text-left px-2 py-1">Tipo</th>
                    <th className="text-right px-2 py-1">Antes</th>
                    <th className="text-right px-2 py-1">Después</th>
                  </tr>
                </thead>
                <tbody>
                  {changes.map((c, i) => (
                    <tr key={i} className="border-b border-line/20">
                      <td className="px-2 py-1 text-ink-2">#{c.uid}</td>
                      <td className="px-2 py-1 text-ink-2">{c.broker}</td>
                      <td className="px-2 py-1 text-ink-1">{c.asset}</td>
                      <td className="px-2 py-1 text-ink-3">{c.kind || c.tag}</td>
                      <td className="px-2 py-1 text-right tabular text-ink-2">{c.before?.toLocaleString('es-AR')}</td>
                      <td className={`px-2 py-1 text-right tabular ${c.after === 0 ? 'text-rose-500' : 'text-ink-1'}`}>
                        {c.after?.toLocaleString('es-AR')} {c.after === 0 && '· eliminada'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.truncated && <p className="text-[11px] text-ink-3 px-2 py-1">… lista truncada; los totales de arriba son completos.</p>}
            </div>
          ) : (
            <p className="text-xs text-ink-3">No hay cambios pendientes — las cuentas ya están al día. ✅</p>
          ))}

          {costMode && (preview.cost_changes?.length > 0 ? (
            <div className="max-h-64 overflow-y-auto border border-line/40 rounded-sm bg-bg-1/40">
              <div className="text-[11px] font-medium text-ink-2 px-2 py-1 bg-bg-2/70 sticky top-0">Bonos a corregir (per-100→per-1)</div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-line/40 text-ink-3">
                    <th className="text-left px-2 py-1">Usuario</th>
                    <th className="text-left px-2 py-1">Broker</th>
                    <th className="text-left px-2 py-1">Activo</th>
                    <th className="text-right px-2 py-1">Invertido antes</th>
                    <th className="text-right px-2 py-1">Invertido después</th>
                    <th className="text-right px-2 py-1">Comisión</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.cost_changes.map((c, i) => (
                    <tr key={i} className="border-b border-line/20">
                      <td className="px-2 py-1 text-ink-2">#{c.uid}</td>
                      <td className="px-2 py-1 text-ink-2">{c.broker}</td>
                      <td className="px-2 py-1 text-ink-1">{c.asset}</td>
                      <td className="px-2 py-1 text-right tabular text-ink-2">{c.invested_before?.toLocaleString('es-AR')}</td>
                      <td className="px-2 py-1 text-right tabular text-ink-1">{c.invested_after?.toLocaleString('es-AR')}</td>
                      <td className="px-2 py-1 text-right tabular text-ink-3">
                        {c.comm_before !== c.comm_after ? `${c.comm_before?.toLocaleString('es-AR')} → ${c.comm_after?.toLocaleString('es-AR')}` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-ink-3">No hay cambios de costo pendientes — los costos ya están al día. ✅</p>
          ))}

          {preview.errors?.length > 0 && (
            <p className="text-xs text-rose-500">{preview.errors.length} cuenta(s) con error (se saltean): {preview.errors.slice(0, 5).map(e => `#${e.uid}`).join(', ')}</p>
          )}

          {preview.users_changed > 0 && (
            <button
              onClick={apply}
              disabled={applying || loading}
              className="flex items-center gap-1.5 text-sm px-4 py-2 rounded-md bg-data-violet text-white hover:bg-data-violet/90 disabled:opacity-50"
            >
              <Check size={14} className={applying ? 'animate-pulse' : ''} />
              {applying ? 'Aplicando…' : `Aplicar a ${preview.users_changed} cuenta${preview.users_changed === 1 ? '' : 's'}`}
            </button>
          )}
        </>
      )}
    </div>
  )
}


// ─── MtmBackfillPanel — valuación histórica a mercado (arregla chart + CAGR) ──
// Rellena monthly_entries.capital_final + snapshots de meses cerrados con el valor
// de MERCADO histórico → la curva de Evolución deja de estar plana y el CAGR refleja
// el retorno real. Simular (sobre copia) → revisar → Aplicar.
function MtmBackfillPanel({ toast }) {
  const CHUNK = 6  // usuarios por request — el fetch de precios históricos es lento
  const [preview, setPreview] = useState(null)
  const [loading, setLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [progress, setProgress] = useState(null)

  const sleep = (ms) => new Promise(r => setTimeout(r, ms))

  function absorb(agg, r) {
    agg.users_changed += r.users_changed || 0
    agg.skipped += r.skipped || 0
    agg.total_users = r.total_all_users || agg.total_users
    if (agg.changes.length < 2000) agg.changes.push(...(r.changes || []))
    else agg.truncated = true
    if (r.errors?.length) agg.errors.push(...r.errors)
  }

  // Corre TODAS las tandas resiliente: si una tanda falla (timeout de Yahoo /
  // 502 transitorio), NO aborta — la registra y sigue. Después hace una 2da
  // pasada SOLO sobre las que fallaron: para entonces el cache de precios del
  // backend ya quedó caliente del primer barrido, así que suelen completar.
  async function runChunks(doApply) {
    const agg = { users_changed: 0, changes: [], errors: [], total_users: 0, skipped: 0, failed_chunks: 0 }
    let offset = 0, total = 1, done = 0
    const fetchChunk = (off) => api.post(`/admin/backfill-mtm?apply=${doApply}&offset=${off}&limit=${CHUNK}`)
    const failedOffsets = []

    // 1ra pasada
    do {
      try {
        const r = await fetchChunk(offset)
        total = r.total_all_users || total
        absorb(agg, r)
      } catch (e) {
        failedOffsets.push(offset)
        if (total <= 1) throw e  // nunca supimos el total (1ra tanda cayó) → no se puede seguir
      }
      offset += CHUNK
      done = Math.min(offset, total)
      setProgress({ done, total, phase: 'run' })
    } while (offset < total)

    // 2da pasada — reintenta las tandas lentas con el cache ya caliente.
    if (failedOffsets.length) {
      setProgress({ done, total, phase: 'retry' })
      await sleep(2500)  // darle aire a Yahoo antes de reintentar
      const stillFailed = []
      for (const off of failedOffsets) {
        try { absorb(agg, await fetchChunk(off)) }
        catch (e) { stillFailed.push(off) }
      }
      agg.failed_chunks = stillFailed.length
    }
    return agg
  }

  function reportFailures(agg, verb) {
    if (!agg.failed_chunks) return
    toast.push(
      `${verb}, pero ${agg.failed_chunks} tanda${agg.failed_chunks === 1 ? '' : 's'} (~${agg.failed_chunks * CHUNK} cuentas) ` +
      `no respondieron a tiempo. Volvé a tocar el botón para completarlas — el cache ya quedó caliente.`,
      { type: 'warn', duration: 9000 })
  }

  async function simulate() {
    setLoading(true); setPreview(null); setProgress({ done: 0, total: 0, phase: 'run' })
    try { const agg = await runChunks(false); setPreview(agg); reportFailures(agg, 'Simulado') }
    catch (e) { toast.push('Error al simular: ' + e.message, { type: 'error' }) }
    finally { setLoading(false); setProgress(null) }
  }

  async function apply() {
    if (!preview) return
    if (!await confirmar(`¿Aplicar la valuación histórica a mercado en ${preview.users_changed} cuenta${preview.users_changed === 1 ? '' : 's'}? ` +
                 `Hacé un backup antes. Solo es reversible desde backup.`)) return
    setApplying(true); setProgress({ done: 0, total: 0, phase: 'run' })
    try {
      const r = await runChunks(true)
      if (r.failed_chunks) reportFailures(r, 'Aplicado parcial')
      else toast.push(`Aplicado: ${r.users_changed} cuenta${r.users_changed === 1 ? '' : 's'} con historia a mercado`, { type: 'success' })
      await simulate()  // re-simular → debería dar 0 (idempotente)
    } catch (e) { toast.push('Error al aplicar: ' + e.message, { type: 'error' }) }
    finally { setApplying(false); setProgress(null) }
  }

  const changes = preview?.changes || []

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp size={16} className="text-data-violet" />
          <h2 className="font-semibold text-ink-0">Valuación histórica a mercado — chart + CAGR</h2>
        </div>
        <button onClick={simulate} disabled={loading || applying}
          className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50">
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {preview ? 'Volver a simular' : 'Simular'}
        </button>
      </div>

      <p className="text-xs text-ink-3 leading-relaxed">
        Rellena la historia de las cuentas <b>importadas</b> con el valor de <b>mercado</b> de cada mes (reconstruye qué
        tenías y lo valúa al precio de cierre histórico). Arregla el chart de <b>Evolución</b> (la curva deja de estar
        plana y de "saltar" al final) y el <b>CAGR</b>. <b>Simular</b> corre sobre una copia (no toca nada) y muestra
        qué cambiaría; recién <b>Aplicar</b> modifica. Idempotente, degrada al costo si falta un precio (<b>nunca infla</b>),
        no toca posiciones ni cash, saltea cuentas sin import. Hacé un backup antes.
      </p>

      {progress && progress.total > 0 && (loading || applying) && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs text-ink-3">
            <span>{progress.phase === 'retry' ? 'Reintentando tandas lentas…' : (applying ? 'Aplicando…' : 'Simulando…')}</span>
            <span className="tabular">{progress.done} / {progress.total} cuentas</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-bg-2 dark:bg-bg-2/40 overflow-hidden">
            <div className={`h-full transition-all ${progress.phase === 'retry' ? 'bg-amber-500 animate-pulse' : 'bg-data-violet'}`} style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
          </div>
        </div>
      )}

      {preview && (
        <>
          {preview.failed_chunks > 0 && (
            <div className="text-xs px-3 py-2 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400">
              ⚠ {preview.failed_chunks} tanda{preview.failed_chunks === 1 ? '' : 's'} (~{preview.failed_chunks * CHUNK} cuentas) no respondieron a tiempo
              (Yahoo lento). Volvé a tocar <b>Simular</b> para completarlas — el cache ya quedó caliente y va a andar.
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <ConvCell label="Cuentas con historia a mercado" value={preview.users_changed} hint={`de ${preview.total_users}`} />
            <ConvCell label="Sin import (salteadas)" value={preview.skipped} hint="cuentas manuales" />
          </div>

          {changes.length > 0 ? (
            <div className="max-h-64 overflow-y-auto border border-line/40 rounded-sm bg-bg-1/40">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-line/40 text-ink-3 sticky top-0 bg-bg-2/80 backdrop-blur">
                    <th className="text-left px-2 py-1">Usuario</th>
                    <th className="text-right px-2 py-1">Meses</th>
                    <th className="text-left px-2 py-1">Primer mes (antes→después)</th>
                    <th className="text-left px-2 py-1">Último mes (antes→después)</th>
                    <th className="text-right px-2 py-1">Al costo</th>
                  </tr>
                </thead>
                <tbody>
                  {changes.map((c, i) => (
                    <tr key={i} className="border-b border-line/20">
                      <td className="px-2 py-1 text-ink-2">#{c.uid}</td>
                      <td className="px-2 py-1 text-right tabular text-ink-2">{c.months_changed}</td>
                      <td className="px-2 py-1 text-ink-1 tabular">{c.first_ym}: {Math.round(c.first_before).toLocaleString('es-AR')}→{Math.round(c.first_after).toLocaleString('es-AR')}</td>
                      <td className="px-2 py-1 text-ink-1 tabular">{c.last_ym}: {Math.round(c.last_before).toLocaleString('es-AR')}→{Math.round(c.last_after).toLocaleString('es-AR')}</td>
                      <td className="px-2 py-1 text-right tabular text-ink-3">{c.cost_fallbacks}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.truncated && <p className="text-[11px] text-ink-3 px-2 py-1">… lista truncada; los totales de arriba son completos.</p>}
            </div>
          ) : (
            <p className="text-xs text-ink-3">No hay cambios — la historia ya está a mercado, o no hay cuentas importadas reconstruibles. ✅</p>
          )}

          {preview.errors?.length > 0 && (
            <p className="text-xs text-rose-500">{preview.errors.length} cuenta(s) con error (se saltean): {preview.errors.slice(0, 5).map(e => `#${e.uid}`).join(', ')}</p>
          )}

          {preview.users_changed > 0 && (
            <button onClick={apply} disabled={applying || loading}
              className="flex items-center gap-1.5 text-sm px-4 py-2 rounded-md bg-data-violet text-white hover:bg-data-violet/90 disabled:opacity-50">
              <Check size={14} className={applying ? 'animate-pulse' : ''} />
              {applying ? 'Aplicando…' : `Aplicar a ${preview.users_changed} cuenta${preview.users_changed === 1 ? '' : 's'}`}
            </button>
          )}
        </>
      )}
    </div>
  )
}

// ─── FciRefreshPanel — re-seedear el catálogo de FCI ────────────────────────
// El catálogo sale de una allowlist por nombre exacto (backend/pricing/fci.py) y
// se seedea con un cron diario. Cuando se suman fondos —pasa cada vez que un
// usuario reporta "falta el mío"— hay que esperar al cron o dispararlo a mano.
// El endpoint existía pero es POST-only: sin botón, en la práctica había que
// esperar 24h para que el usuario que reportó pudiera cargar su fondo.
// ─── VelasPanel — el guardado nocturno de precios (análisis técnico) ─────────
// La lista única de cambios de ratio (backend/cambios_ratio.py). `factor` = por
// cuánto se multiplicó la cantidad = precio de antes ÷ precio de después: 2 =
// cada CEDEAR viejo son 2 nuevos ("se partió en 2"); 1/3 = tres viejos son uno.
function ratioTxt(f) {
  if (!f) return '?'
  const n = (x) => x.toLocaleString('es-AR', { maximumFractionDigits: 2 })
  return f >= 1 ? `se partió en ${n(f)}` : `se juntaron ${n(1 / f)} en 1`
}
const saltoTxt = (f) => {
  const p = 1 / f - 1
  return `${p >= 0 ? '+' : '−'}${Math.round(Math.abs(p) * 100)} % en un día`
}
const ESTADO_RATIO = { confirmado: '', sin_confirmar: ' · se pregunta', dudoso: ' · dudoso, no se ofrece' }

// La última corrida de la noche (velas_diarias.resumen): cuántos activos
// bajaron, cuántos cortó Yahoo (no contestó: quedan para mañana, no son «no
// existe») y cuántos no se le pidieron (no son tickers, o fallan siempre y se
// piden 1 vez por semana). La hora es la de «Última corrida», arriba.
function UltimaNoche({ n }) {
  const num = (x) => (x || 0).toLocaleString('es-AR')
  const cortes = (n.cortados_por_yahoo || 0) > 0
  return (
    <div className="text-xs space-y-1">
      <div className="text-ink-2 font-medium">Última corrida{n.seg != null && <span className="text-ink-3 font-normal tabular"> · {Math.round(n.seg)} s</span>}</div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Row label="Bajados"><span className="tabular">{num(n.bajados)} de {num(n.pedidos)} pedidos</span></Row>
        <Row label="Cortados por Yahoo"><span className={`tabular ${cortes ? 'text-rendi-warn' : ''}`}>{num(n.cortados_por_yahoo)}{n.pausas ? ` (${n.pausas} pausa${n.pausas === 1 ? '' : 's'})` : ''}</span></Row>
        <Row label="No son tickers"><span className="tabular">{num(n.no_son_tickers)}</span></Row>
        <Row label="Fallan siempre (1 vez por semana)"><span className="tabular">{num(n.en_espera_semanal)}</span></Row>
      </div>
      {cortes && <p className="text-rendi-warn">Yahoo dejó de contestar a mitad de la corrida: esos activos no se actualizaron hoy y van primeros mañana.</p>}
    </div>
  )
}

// Lee GET /api/admin/velas: cuántos activos tienen precios guardados, desde y
// hasta cuándo, cuándo corrió por última vez y cuáles fallaron. El botón corre
// el guardado ahora (la primera vez baja 5 años de cada activo: unos minutos).
function VelasPanel({ toast }) {
  const [e, setE] = useState(null)
  const [busy, setBusy] = useState(false)

  async function cargar() {
    try { setE(await api.get('/admin/velas')) } catch (ex) { toast.push('Error: ' + ex.message, { type: 'error' }) }
  }
  useEffect(() => { cargar() /* eslint-disable-next-line */ }, [])

  async function correr() {
    setBusy(true)
    try {
      const r = await api.post('/admin/velas/correr')
      toast.push(r.status === 'already_running' ? 'Ya estaba corriendo' : 'Arrancó: tarda unos minutos', { type: 'success' })
      setTimeout(cargar, 3000)
    } catch (ex) {
      toast.push('Error: ' + ex.message, { type: 'error' })
    } finally { setBusy(false) }
  }

  const sano = e && e.activos > 0 && e.fallados.length === 0 && e.atrasados.length === 0 && !e.sin_explicar?.length
  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <RefreshCw size={16} className="text-violet-500" />
          <h2 className="font-semibold text-ink-0">Precios guardados (análisis técnico)</h2>
        </div>
        <div className="flex gap-2">
          <button onClick={cargar} className="text-xs px-3 py-1.5 rounded border border-line text-ink-1 hover:bg-bg-3">Actualizar</button>
          <button onClick={correr} disabled={busy || e?.corriendo}
            className="text-xs px-3 py-1.5 rounded bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-50">
            {e?.corriendo ? 'Corriendo…' : busy ? 'Arrancando…' : 'Correr ahora'}
          </button>
        </div>
      </div>
      {!e ? <p className="text-xs text-ink-3">Cargando…</p> : (
        <>
          <p className={`text-sm font-medium ${e.activos === 0 ? 'text-rendi-warn' : sano ? 'text-rendi-pos' : 'text-rendi-warn'}`}>
            {e.activos === 0
              ? 'Todavía no se guardó nada: corre esta noche al final de la foto diaria, o tocá «Correr ahora».'
              : sano ? 'Todo al día.' : 'Hay activos con problemas (abajo).'}
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <Row label="Activos seguidos"><span className="tabular">{e.activos} ({e.ok} bien)</span></Row>
            <Row label="Velas guardadas"><span className="tabular">{e.filas.toLocaleString('es-AR')}</span></Row>
            <Row label="Desde / hasta"><span className="tabular">{e.desde || '—'} → {e.hasta || '—'}</span></Row>
            <Row label="Última corrida (UTC)"><span className="tabular">{e.ultima_corrida || '—'}</span></Row>
          </div>
          {e.ultima_noche && <UltimaNoche n={e.ultima_noche} />}
          {e.sin_historia > 0 && (
            <p className="text-xs text-ink-2">{e.sin_historia} todavía sin su historia completa (se bajan primero en la próxima corrida).</p>
          )}
          {e.fallados.length > 0 && (
            <div className="text-xs">
              <div className="text-ink-2 font-medium mb-1">Yahoo no devolvió datos ({e.fallados.length})</div>
              <div className="text-ink-3 leading-relaxed">{e.fallados.map(f => f.symbol).join(' · ')}</div>
            </div>
          )}
          {e.atrasados.length > 0 && (
            <div className="text-xs">
              <div className="text-ink-2 font-medium mb-1">Sin velas nuevas hace más de 5 días ({e.atrasados.length})</div>
              <div className="text-ink-3 leading-relaxed">{e.atrasados.map(a => `${a.symbol} (${a.hasta})`).join(' · ')}</div>
            </div>
          )}
          {e.sin_explicar?.length > 0 && (
            <div className="text-xs">
              <div className="text-rendi-warn font-medium mb-1">Saltos sin explicar: mirar a mano ({e.sin_explicar.length})</div>
              <p className="text-ink-3 mb-1">Acciones sin par en Nueva York con un salto de más de 40 % en un día. Puede ser real o un cambio de escala que Yahoo no corrigió: no se corrige solo.</p>
              <div className="text-ink-3 leading-relaxed">{e.sin_explicar.map(c => `${c.symbol} ${c.date} (${saltoTxt(c.factor)})`).join(' · ')}</div>
            </div>
          )}
          {e.cambios_de_ratio?.length > 0 && (
            <div className="text-xs">
              <div className="text-ink-2 font-medium mb-1">Cambios de ratio ({e.cambios_de_ratio.length})</div>
              <p className="text-ink-3 mb-1">Cambió cuántos CEDEARs son una acción. Si Yahoo no ajustó la historia, el gráfico en pesos la lleva a la escala nueva; los confirmados se le ofrecen a quien tiene un lote de antes («Ajustar»).</p>
              <div className="text-ink-3 leading-relaxed">{e.cambios_de_ratio.map(c => `${c.symbol} ${c.date} (${ratioTxt(c.factor)}${ESTADO_RATIO[c.estado] ?? ''})`).join(' · ')}</div>
            </div>
          )}
          {e.empalmes?.length > 0 && (
            <div className="text-xs">
              <div className="text-ink-2 font-medium mb-1">Saltos empalmados sólo en el gráfico ({e.empalmes.length})</div>
              <p className="text-ink-3 mb-1">Escisiones (la empresa separó una parte) y precios fuera de escala: el gráfico en pesos los empalma, pero no cambian la cantidad de nadie.</p>
              <div className="text-ink-3 leading-relaxed">{e.empalmes.map(c => `${c.symbol} ${c.date} (${c.tipo === 'escision' ? 'escisión' : 'precio fuera de escala'})`).join(' · ')}</div>
            </div>
          )}
          {e.pendientes?.length > 0 && (
            <div className="text-xs">
              <div className="text-ink-2 font-medium mb-1">Saltos de los últimos días, todavía sin decidir ({e.pendientes.length})</div>
              <div className="text-ink-3 leading-relaxed">{e.pendientes.map(c => `${c.symbol} ${c.date}`).join(' · ')}</div>
            </div>
          )}
          {e.precios_rotos?.length > 0 && (
            <div className="text-xs">
              <div className="text-ink-2 font-medium mb-1">Días con precio roto, sacados del gráfico ({e.precios_rotos.length})</div>
              <div className="text-ink-3 leading-relaxed">{e.precios_rotos.map(c => `${c.symbol} ${c.date}`).join(' · ')}</div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function FciRefreshPanel({ toast }) {
  const [r, setR] = useState(null)
  const [busy, setBusy] = useState(false)

  async function refrescar() {
    setBusy(true)
    try {
      const out = await api.post('/admin/fci/refresh')
      setR(out)
      toast.push('Catálogo FCI actualizado', { type: 'success' })
    } catch (e) {
      toast.push('Error: ' + e.message, { type: 'error' })
    } finally { setBusy(false) }
  }

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <RefreshCw size={16} className="text-violet-500" />
          <h2 className="font-semibold text-ink-0">Catálogo FCI</h2>
        </div>
        <button onClick={refrescar} disabled={busy}
          className="text-xs px-3 py-1.5 rounded-md bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-50">
          {busy ? 'Actualizando…' : 'Re-seedear y refrescar precios'}
        </button>
      </div>
      <p className="text-xs text-ink-3 leading-relaxed">
        Vuelve a leer la allowlist de <code>pricing/fci.py</code> contra ArgentinaDatos y
        actualiza las cuotapartes. Corrélo después de sumar fondos nuevos — si no, hay que
        esperar al cron diario para que el usuario que los pidió pueda cargarlos.
      </p>
      {r && (
        <p className="text-xs text-emerald-500 tabular">
          {Object.entries(r).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ')}
        </p>
      )}
    </div>
  )
}


// ─── AvisoRatioPanel — el interruptor del aviso «Ajustar» nuevo ─────────────
// El aviso nuevo de cambio de ratio (backend/cambios_ratio.py) arranca APAGADO:
// apagado, Posiciones muestra el aviso de siempre (lo que anota Yahoo). Se prende
// después de revisar la lista de abajo. Lee GET /api/admin/cambios-ratio; el
// botón es POST /api/admin/cambios-ratio/interruptor (sólo admins). El cargar, el
// botón y el renglón de estado son los de `InterruptorAdmin` (compartido con
// «Mover a otro broker»); acá sólo vive la lista.
const ESTADOS_RATIO = { confirmado: 'se ofrece', sin_confirmar: 'se pregunta', dudoso: 'no llega al aviso', descartado: 'descartado' }
const factorTxt = (f) => (!f ? '?' : f >= 1 ? `×${Number(f).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`
  : `1:${Number(1 / f).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`)

const TEXTOS_RATIO = {
  prender: 'Prender el aviso nuevo',
  apagar: 'Apagar el aviso nuevo',
  preguntaAlPrender: '¿Prender el aviso nuevo? Desde ahora Posiciones ofrece «Ajustar» con la lista nueva y la foto de tenencia acredita a $0 los CEDEARs de un cambio de ratio.',
  lineaPrendido: 'PRENDIDO: Posiciones ofrece «Ajustar» con la lista nueva.',
  lineaApagado: 'Apagado: Posiciones muestra el aviso de siempre (lo que anota Yahoo).',
  avisoPrendido: 'Aviso nuevo PRENDIDO',
  avisoApagado: 'Aviso nuevo apagado',
}

function ListaRatio({ e }) {
  const porEstado = {}
  for (const c of e?.lista || []) (porEstado[c.estado] ||= []).push(c)
  return (
    <>
      {Object.keys(ESTADOS_RATIO).filter((k) => porEstado[k]?.length).map((k) => (
        <div key={k} className="text-xs">
          <div className="text-ink-2 font-medium mb-1">{k.replace('_', ' ')}: {ESTADOS_RATIO[k]} ({porEstado[k].length})</div>
          <div className="text-ink-3 leading-relaxed">
            {porEstado[k].map((c) => `${c.cedear} ${c.fecha} (${factorTxt(c.factor || c.factor_medido)})`).join(' · ')}
          </div>
        </div>
      ))}
      {!e.lista?.length && <p className="text-xs text-ink-3">La lista todavía está vacía: se arma en la corrida de velas de la noche.</p>}
    </>
  )
}

function AvisoRatioPanel({ toast }) {
  return (
    <InterruptorAdmin toast={toast} ruta="cambios-ratio" titulo="Aviso de cambio de ratio («Ajustar»)" textos={TEXTOS_RATIO}>
      {(e) => <ListaRatio e={e} />}
    </InterruptorAdmin>
  )
}


// ─── RepairCaja1415Panel — re-dolariza la caja reconciliada al 1.415 fijo ────
// Medido: 22 meses, 21 usuarios, US$779.200 con ese dólar (~7 % de capital que
// nunca existió). Usa el MISMO dólar que hoy usa reconcile-cash (MEP del día 1
// del mes) y deja que el recálculo mensual arrastre deposits, global y capital.
function RepairCaja1415Panel({ toast }) {
  const [prev, setPrev] = useState(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)

  async function correr(apply) {
    setBusy(true)
    try {
      const out = await api.post(`/admin/repair-caja-1415?apply=${apply}`)
      if (apply) { setDone(out); setPrev(null); toast.push(`Corregidos ${out.meses_a_corregir.length} mes(es)`, { type: 'success' }) }
      else setPrev(out)
    } catch (e) {
      toast.push('Error: ' + e.message, { type: 'error' })
    } finally { setBusy(false) }
  }

  const n = prev?.meses_a_corregir?.length ?? 0
  const fmt = v => (v ?? 0).toLocaleString('es-AR')
  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle size={16} className="text-amber-500" />
          <h2 className="font-semibold text-ink-0">Caja reconciliada al dólar fijo 1.415</h2>
        </div>
        <div className="flex gap-2">
          <button onClick={() => correr(false)} disabled={busy}
            className="text-xs px-3 py-1.5 rounded border border-line text-ink-1 hover:bg-bg-1 disabled:opacity-50">
            {busy && !prev ? 'Mirando…' : '1 · Ver qué cambiaría'}
          </button>
          <button onClick={() => correr(true)} disabled={busy || !prev || n === 0}
            className="text-xs px-3 py-1.5 rounded bg-amber-600 text-white hover:bg-amber-500 disabled:opacity-40">
            {busy && prev ? 'Aplicando…' : `2 · Aplicar${n ? ` (${n})` : ''}`}
          </button>
        </div>
      </div>
      <p className="text-xs text-ink-3 leading-relaxed">
        Cuando un usuario reconciliaba su caja en pesos, el sistema dividía por un dólar de 1.415 escrito a
        mano en el código, sin importar la fecha. Esto vuelve a dolarizar esos montos con el dólar MEP del
        <b>día en que se hizo la reconciliación</b> (los pesos son de ese día, aunque se anoten en el mes
        más viejo del broker) y recalcula el capital de cada usuario. <b>Sólo toca los
        meses con esa firma</b>; apretarlo dos veces no hace nada la segunda. El paso 1 no modifica nada.
      </p>
      {prev && (
        <div className="text-xs space-y-1">
          <p className="text-ink-2">
            <b>{n}</b> mes(es) de <b>{prev.usuarios}</b> usuario(s). El capital aportado cambia en{' '}
            <b className={prev.cambio_capital_aportado_usd < 0 ? 'text-emerald-500' : 'text-amber-500'}>
              US$ {fmt(prev.cambio_capital_aportado_usd)}
            </b>{' '}
            (depósitos {prev.delta_depositos_usd >= 0 ? '+' : ''}{fmt(prev.delta_depositos_usd)} · retiros {prev.delta_retiros_usd >= 0 ? '+' : ''}{fmt(prev.delta_retiros_usd)}).
          </p>
          {prev.meses_a_corregir.map(c => (
            <p key={c.id} className="text-ink-3 tabular">
              anotado en {c.mes} · {c.broker} · reconciliado el {c.reconciliado_el} · dólar de ese día {fmt(c.tc_nuevo)}
              {c.manual_deposits && <> · depósitos US$ {fmt(c.manual_deposits.usd_antes)} → {fmt(c.manual_deposits.usd_despues)}</>}
              {c.manual_withdrawals && <> · retiros US$ {fmt(c.manual_withdrawals.usd_antes)} → {fmt(c.manual_withdrawals.usd_despues)}</>}
            </p>
          ))}
          {prev.sin_fecha.length > 0 && (
            <p className="text-amber-500">{prev.sin_fecha.length} mes(es) sin lote de importación con qué fechar la reconciliación: no se tocan.</p>
          )}
          {prev.ya_correctas.length > 0 && (
            <p className="text-ink-3">{prev.ya_correctas.length} mes(es) donde el dólar del día de la reconciliación era 1.415: no se tocan.</p>
          )}
        </div>
      )}
      {done && <p className="text-xs text-emerald-500">Listo: {done.meses_a_corregir.length} mes(es) corregidos y {done.usuarios} usuario(s) recalculado(s).</p>}
    </div>
  )
}


// ─── RepairInteresPfPanel — sella el TC en los intereses de plazo fijo viejos ──
// Medido con el botón de alcance: 1 usuario, 2 filas, $121.095 leídos como
// US$121.095. Las filas nuevas ya nacen con TC (F2); éstas nacieron sin él y
// ningún lector puede convertirlas. Dos pasos a propósito: primero se ve qué
// cambiaría, y recién ahí se aplica — modifica datos de producción.
function RepairInteresPfPanel({ toast }) {
  const [prev, setPrev] = useState(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)

  async function correr(apply) {
    setBusy(true)
    try {
      const out = await api.post(`/admin/repair-interes-pf?apply=${apply}`)
      if (apply) { setDone(out); setPrev(null); toast.push(`Selladas ${out.filas_a_sellar.length} fila(s)`, { type: 'success' }) }
      else setPrev(out)
    } catch (e) {
      toast.push('Error: ' + e.message, { type: 'error' })
    } finally { setBusy(false) }
  }

  const n = prev?.filas_a_sellar?.length ?? 0
  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle size={16} className="text-amber-500" />
          <h2 className="font-semibold text-ink-0">Interés de plazo fijo leído como dólares</h2>
        </div>
        <div className="flex gap-2">
          <button onClick={() => correr(false)} disabled={busy}
            className="text-xs px-3 py-1.5 rounded border border-line text-ink-1 hover:bg-bg-1 disabled:opacity-50">
            {busy && !prev ? 'Mirando…' : '1 · Ver qué cambiaría'}
          </button>
          <button onClick={() => correr(true)} disabled={busy || !prev || n === 0}
            className="text-xs px-3 py-1.5 rounded bg-amber-600 text-white hover:bg-amber-500 disabled:opacity-40">
            {busy && prev ? 'Aplicando…' : `2 · Aplicar${n ? ` (${n})` : ''}`}
          </button>
        </div>
      </div>
      <p className="text-xs text-ink-3 leading-relaxed">
        Los intereses de plazo fijo en pesos cargados antes del arreglo no tienen tipo de cambio
        guardado, así que cada pantalla los lee como si fueran dólares. Esto les pone el dólar MEP
        del día del cobro y recalcula el mes del usuario. <b>Sólo toca filas sin tipo de cambio</b>:
        apretarlo dos veces no hace nada la segunda. El paso 1 no modifica nada.
      </p>
      {prev && (
        <div className="text-xs space-y-1">
          <p className="text-ink-2">
            <b>{n}</b> fila(s) de <b>{prev.usuarios}</b> usuario(s): hoy se leen como{' '}
            <b className="text-rose-500">US$ {prev.pesos_leidos_como_usd.toLocaleString('es-AR')}</b>, quedarían en{' '}
            <b className="text-emerald-500">US$ {prev.usd_reales.toLocaleString('es-AR')}</b>.
          </p>
          {prev.filas_a_sellar.map(c => (
            <p key={c.id} className="text-ink-3 tabular">
              {c.fecha} · $ {c.monto_pesos.toLocaleString('es-AR')} pesos · dólar del día {c.tc} → US$ {c.queda_en_usd.toLocaleString('es-AR')}
            </p>
          ))}
          {prev.sin_tc.length > 0 && (
            <p className="text-amber-500">{prev.sin_tc.length} fila(s) sin dólar para su fecha: no se tocan.</p>
          )}
        </div>
      )}
      {done && <p className="text-xs text-emerald-500">Listo: {done.filas_a_sellar.length} fila(s) selladas y {done.usuarios} usuario(s) recalculado(s).</p>}
    </div>
  )
}


// ─── ResultadoDosMonedasPanel — corregir el resultado de las ventas viejas ──
// Desde el 24/10/2026 una venta guarda su resultado en pesos y en dólares, cada
// punta a su dólar, y el resultado en dólares es lo cobrado menos el costo al
// dólar de compra del lote (el que usa Cartera). Las ventas de antes tienen la
// regla vieja: ganancia en pesos ÷ dólar de la venta. Esto las corrige POR
// TANDAS, sólo en cuentas que usaron la app en los últimos 60 días, con la misma
// cuenta que una venta nueva (backend/resultado_dual.py). Dos pasos por tanda.
//
// Una cuenta que falla sigue pendiente y sería siempre la primera de la cola: sus
// user_id se mandan como `saltear` en las tandas siguientes para que avancen.
const SIN_DATO_TXT = {
  sin_fecha_compra: 'sin fecha de compra', sin_dolar_compra: 'sin dólar del día de compra',
  sin_dolar_venta: 'sin dólar del día de venta', sin_costo: 'sin costo cargado',
  moneda_del_lote: 'no se sabe en qué moneda se compró', retiro: 'retiros a costo',
  manual: 'cargadas o editadas a mano (no se tocan)',
  no_cierra: 'sus números no cierran (no se tocan)',
  implausible: 'resultado de otro orden de magnitud (no se tocan)',
}
function ResultadoDosMonedasPanel({ toast }) {
  const [prev, setPrev] = useState(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  const [tanda, setTanda] = useState(10)
  const [salteadas, setSalteadas] = useState([])

  function consulta(apply, tandaDe) {
    const q = `apply=${apply}&tanda=${tandaDe}&dias=60`
    return salteadas.length ? `${q}&saltear=${salteadas.join(',')}` : q
  }

  async function correr(apply) {
    setBusy(true)
    try {
      // Aplicar usa el tamaño con que se MIRÓ, no el que diga el selector ahora.
      const out = await api.post(`/admin/resultado-dos-monedas?${consulta(apply, apply ? (prev?.tandaPedida || tanda) : tanda)}`)
      if (apply) {
        setDone(out); setPrev(null)
        const fallaron = (out.errores || []).map(e => e.user_id)
        if (fallaron.length) setSalteadas(a => [...new Set([...a, ...fallaron])])
        toast.push(
          fallaron.length
            ? `Corregidas ${out.corregidas}; ${fallaron.length} con error (se saltean en la próxima)`
            : `Corregidas ${out.corregidas} cuenta(s); quedan ${out.quedan_despues}`,
          { type: fallaron.length ? 'warn' : 'success' })
      } else setPrev({ ...out, tandaPedida: tanda })
    } catch (e) {
      toast.push('Error: ' + e.message, { type: 'error' })
    } finally { setBusy(false) }
  }

  const usd = v => `US$ ${Number(v || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`
  const n = prev?.en_esta_tanda ?? 0
  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle size={16} className="text-amber-500" />
          <h2 className="font-semibold text-ink-0">Resultado en dólares de las ventas viejas</h2>
        </div>
        <div className="flex gap-2 items-center">
          <label className="text-xs text-ink-3">Cuentas por tanda
            <select value={tanda} disabled={busy} onChange={e => { setTanda(Number(e.target.value)); setPrev(null) }}
              className="ml-1 text-xs bg-bg-1 border border-line rounded px-1 py-1 disabled:opacity-50">
              {[1, 5, 10, 25, 50].map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
          <button onClick={() => correr(false)} disabled={busy}
            className="text-xs px-3 py-1.5 rounded border border-line text-ink-1 hover:bg-bg-1 disabled:opacity-50">
            {busy && !prev ? 'Mirando…' : '1 · Ver la próxima tanda'}
          </button>
          <button onClick={() => correr(true)} disabled={busy || !prev || n === 0}
            className="text-xs px-3 py-1.5 rounded bg-amber-600 text-white hover:bg-amber-500 disabled:opacity-40">
            {busy && prev ? 'Aplicando…' : `2 · Corregir esta tanda${n ? ` (${n})` : ''}`}
          </button>
        </div>
      </div>
      <p className="text-xs text-ink-3 leading-relaxed">
        Las ventas en pesos de algo comprado en pesos anotaban como ganancia en dólares la ganancia
        en pesos dividida por el dólar del día de la venta (GGAL de US$ 450 a US$ 460 figuraba
        +US$ 160). Esto las pasa a lo que mostraba Cartera: <b>lo cobrado menos lo que costó, cada
        uno a su dólar</b> (+US$ 10), y mueve el P&L realizado de los meses por la diferencia. Sólo
        cuentas que usaron la app en los últimos 60 días, de a una tanda; las cuentas en el dólar
        viejo esperan su migración y las ventas que no cierran, o las que el usuario cargó o editó,
        no se tocan. <b>El paso 1 no modifica nada.</b> Cada cuenta se corrige entera o no se toca.
      </p>
      {salteadas.length > 0 && (
        <p className="text-xs text-amber-500">
          Cuentas salteadas porque fallaron: {salteadas.join(', ')}.{' '}
          <button className="underline" onClick={() => { setSalteadas([]); setPrev(null) }}>Volver a incluirlas</button>
        </p>
      )}
      {prev && (
        <div className="text-xs space-y-1">
          <p className="text-ink-2">
            Usaron la app en 60 días: <b>{prev.activos}</b>. Con ventas por corregir: <b>{prev.con_ventas_pendientes}</b>
            {prev.v1_esperan_migracion > 0 && <> (y {prev.v1_esperan_migracion} en el dólar viejo, esperan su migración)</>}.
            Esta tanda: <b>{n}</b> cuenta(s), <b>{prev.ventas}</b> venta(s). P&L realizado de esas cuentas:{' '}
            <b>{usd(prev.realizado_antes)}</b> → <b>{usd(prev.realizado_despues)}</b>.
          </p>
          {prev.cuentas.map(c => (
            <div key={c.user_id} className="text-ink-3 tabular">
              <p>
                Cuenta {c.user_id}: {c.ventas} venta(s) · {usd(c.realizado_antes)} → {usd(c.realizado_despues)}
                {c.cambian_de_signo > 0 && <span className="text-amber-500"> · {c.cambian_de_signo} pasan de ganancia a pérdida o al revés</span>}
                {Object.entries(c.sin_dato || {}).map(([k, v]) => <span key={k} className="text-amber-500"> · {v} {SIN_DATO_TXT[k] || k}</span>)}
              </p>
              {c.ejemplos.map(e => (
                <p key={e.id} className="pl-3">
                  {e.fecha} · {e.activo} ({e.moneda || '?'}) · {usd(e.pnl_usd_antes)} → {usd(e.pnl_usd_despues)}
                </p>
              ))}
            </div>
          ))}
          {prev.errores?.length > 0 && prev.errores.map(e => (
            <p key={e.user_id} className="text-rose-500">Cuenta {e.user_id}: {e.error}</p>
          ))}
        </div>
      )}
      {done && (
        <div className="text-xs space-y-0.5">
          <p className="text-emerald-500">
            Listo: {done.corregidas} cuenta(s) corregidas, {done.ventas} venta(s). Quedan {done.quedan_despues} cuenta(s).
          </p>
          {done.errores?.length > 0 && done.errores.map(e => (
            <p key={e.user_id} className="text-rose-500">Cuenta {e.user_id} falló y no se tocó: {e.error}</p>
          ))}
        </div>
      )}
    </div>
  )
}


// ─── AlcanceAuditoriaPanel — cuánto muerde de verdad cada hallazgo ──────────
// La auditoría de cálculo dejó 222 hallazgos con su magnitud MEDIDA en casos de
// laboratorio, pero ninguno decía a cuántos usuarios reales les pasa. Eso sólo
// se contesta contra la base de producción.
//
// El camino documentado era `railway ssh` + pegar un archivo de 200 líneas: seis
// pasos y una terminal. Railway NO tiene consola web para un servicio (su
// dashboard sólo copia el comando SSH, que igual necesita la CLI instalada), así
// que el equivalente "desde el navegador" es esto: el servidor que atiende este
// panel es el que tiene la base abierta.
//
// Va como BOTÓN y no como link al endpoint por lo mismo que MtmAuditPanel:
// abrir la URL del backend a mano no lleva la sesión.
const VEREDICTO = {
  urgente: { txt: 'Urgente',  cls: 'bg-rose-500/15 text-rose-500 border-rose-500/30' },
  mirar:   { txt: 'Mirar',    cls: 'bg-amber-500/15 text-amber-500 border-amber-500/30' },
  ok:      { txt: 'Sin caso', cls: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30' },
  sin_dato:{ txt: 'Sin dato', cls: 'bg-ink-3/15 text-ink-3 border-ink-3/30' },
}

function AlcanceAuditoriaPanel({ toast }) {
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)

  async function medir() {
    setBusy(true)
    try {
      const out = await api.get('/admin/alcance-auditoria')
      setData(out)
      const u = out?.resumen?.urgentes ?? 0
      toast.push(u > 0 ? `${u} hallazgo(s) urgente(s)` : 'Ningún hallazgo urgente',
                 { type: u > 0 ? 'error' : 'success' })
    } catch (e) {
      toast.push('Error: ' + e.message, { type: 'error' })
    } finally { setBusy(false) }
  }

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Search size={16} className="text-cyan-500" />
          <h2 className="font-semibold text-ink-0">Alcance real de la auditoría</h2>
        </div>
        <button onClick={medir} disabled={busy}
          className="text-xs px-3 py-1.5 rounded bg-cyan-600 text-white hover:bg-cyan-500 disabled:opacity-50">
          {busy ? 'Midiendo…' : 'Medir alcance'}
        </button>
      </div>
      <p className="text-xs text-ink-3 leading-relaxed">
        Consultas de <b>solo lectura</b> contra la base de producción. No escriben nada y
        devuelven <b>sólo totales</b> — ningún email, ningún nombre, ninguna fila de nadie.
        Contestan cuántos usuarios reales tocó cada problema que arregló la auditoría.
        Podés apretarlo de nuevo dentro de un mes para ver si los números bajaron.
      </p>

      {data && (
        <div className="space-y-2 pt-1">
          <p className="text-xs text-ink-2">
            <b className="text-rose-500">{data.resumen.urgentes}</b> urgente(s) ·{' '}
            <b className="text-amber-500">{data.resumen.a_mirar}</b> para mirar ·{' '}
            <b className="text-emerald-500">{data.resumen.ok}</b> sin caso
          </p>
          {data.crudo?.Q6b?.length > 0 && (
            <details className="border border-line/60 rounded-lg p-3">
              <summary className="text-[12px] text-ink-1 cursor-pointer">
                Conversiones por broker (para entender el número de "plata fantasma")
              </summary>
              <div className="overflow-x-auto mt-2">
                <table className="text-[11px] tabular w-full">
                  <thead className="text-ink-3"><tr>
                    {Object.keys(data.crudo.Q6b[0]).map(k => <th key={k} className="text-left pr-3 font-medium">{k.replace(/_/g, ' ')}</th>)}
                  </tr></thead>
                  <tbody>{data.crudo.Q6b.map((row, i) => (
                    <tr key={i} className="border-t border-line/40">
                      {Object.values(row).map((v, j) => <td key={j} className="pr-3 py-0.5 whitespace-nowrap">{v ?? '—'}</td>)}
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </details>
          )}
          {data.hallazgos.map(h => {
            const v = VEREDICTO[h.veredicto] || VEREDICTO.sin_dato
            return (
              <div key={h.id} className="border border-line/60 rounded-lg p-3 flex gap-3 items-start">
                <div className="text-2xl font-bold tabular text-ink-0 min-w-[3.5rem] text-right">
                  {h.numero ?? '—'}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[13px] text-ink-0 font-medium">{h.pregunta}</p>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${v.cls}`}>
                      {v.txt}
                    </span>
                  </div>
                  <p className="text-[11.5px] text-ink-3 mt-1 leading-relaxed">{h.que_significa}</p>
                  {h.detalle && Object.keys(h.detalle).length > 0 && (
                    <p className="text-[10.5px] text-ink-3/70 mt-1 tabular break-words">
                      {Object.entries(h.detalle)
                        .filter(([, val]) => val !== null && val !== undefined)
                        .map(([k, val]) => `${k.replace(/_/g, ' ')}: ${val}`)
                        .join(' · ')}
                    </p>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}


// ─── MtmAuditPanel — reconcilia la cadena a COSTO contra la de MERCADO ──────
// Existe porque después de portar el parche MtM a Insights, la MISMA cuenta
// mostraba dos números incompatibles: Dashboard "Anual +18,4% · 19 meses"
// (cadena a costo) contra Insights "Acumulado histórico −5,2%" (cadena a
// mercado), y el drawdown máximo pasó de −8,7% a −26,5%. No se puede decidir
// cuál está mal leyendo el código: hay que ver los meses.
// Va como BOTÓN y no como link al endpoint porque abrir la URL del backend a
// mano no lleva la sesión ("Token inválido") — mismo pozo que el cleanup.
function MtmAuditPanel({ toast }) {
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  // Segundo nivel: bajar la "Diferencia sin explicar" de un mes a la OPERACIÓN.
  const [mes, setMes] = useState('')
  const [gap, setGap] = useState(null)

  async function correr() {
    setBusy(true)
    try {
      setData(await api.get('/insights/mtm-audit'))
    } catch (e) {
      toast.push('Error: ' + e.message, { type: 'error' })
    } finally { setBusy(false) }
  }

  async function verMes(m) {
    setMes(m); setBusy(true); setGap(null)
    try {
      setGap(await api.get(`/insights/gap-month?mes=${m}`))
    } catch (e) { toast.push('Error: ' + e.message, { type: 'error' }) }
    finally { setBusy(false) }
  }

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Activity size={16} className="text-violet-500" />
          <h2 className="font-semibold text-ink-0">Costo vs Mercado — reconciliación mensual</h2>
        </div>
        <div className="flex items-center gap-2">
          {data && (
            <button
              onClick={() => { navigator.clipboard?.writeText(JSON.stringify(data, null, 1)); toast.push('JSON copiado') }}
              className="text-xs px-2.5 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0">
              Copiar JSON
            </button>
          )}
          <button onClick={correr} disabled={busy}
            className="text-xs px-3 py-1.5 rounded-md bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-50">
            {busy ? 'Calculando…' : 'Reconciliar mi cuenta'}
          </button>
        </div>
      </div>
      <p className="text-xs text-ink-3 leading-relaxed">
        Compara, mes por mes, el retorno que sale de <b>monthly_entries</b> (a costo: los meses
        cerrados llevan <code>pnl_unrealized = 0</code>) contra el que sale de los <b>snapshots</b>
        {' '}(a mercado). Solo lee. Sirve para decidir cuál de las dos cadenas está mal cuando
        Dashboard y Métricas se contradicen.
      </p>

      {data && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <StatCard label="Acumulado a COSTO" value={pctVar(data.acumulado_costo_pct, 2)} />
            <StatCard label="Acumulado a MERCADO" value={pctVar(data.acumulado_mercado_pct, 2)} />
            <StatCard label="Meses" value={`${data.meses}`} />
            <StatCard label="Meses con snapshot" value={`${data.snapshots_por_mes}`} />
          </div>
          {/* EL DATO QUE DECIDE: si las dos fuentes discrepan en los FLUJOS, el
              parche está mezclando fuentes (valores de una, flujos de la otra) y
              el desencuentro entra como retorno inventado. Si coinciden, la
              brecha de nivel es no-realizado genuino y la cadena de mercado es
              la que tiene razón. */}
          {data.veredicto && (
            <p className={`text-xs font-medium ${
              (data.meses_con_fuentes_distintas || []).length ? 'text-red-400' : 'text-emerald-500'}`}>
              {data.veredicto}
              {(data.meses_con_fuentes_distintas || []).length > 0 && (
                <span className="block font-normal text-ink-2 mt-1">
                  {data.meses_con_fuentes_distintas.map(x =>
                    `${x.mes}: ΔG ${x.delta_G} (${pctTxt(x.pct)} del capital) → ${x.delta_pp}pp`
                  ).join(' · ')}
                </span>
              )}
            </p>
          )}
          {/* ⚠️ LO MÁS IMPORTANTE DEL PANEL. `_backfill_snapshots_from_monthly`
              fabrica snapshots de fin de mes con total_value = capital_final (la
              cadena a COSTO) y total_invested = net_deposited acumulado. Para esos
              meses la columna "mercado" NO es mercado: es la contabilidad
              congelada en el momento del backfill. Se reconocen porque no tienen
              ni blue ni composición — el cron sí los escribe. */}
          {data.snapshots_sinteticos?.meses?.length > 0 && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 space-y-1">
              <p className="text-xs text-red-400 font-medium">
                {data.snapshots_sinteticos.meses.length} mes(es) con snapshot SINTÉTICO —
                su columna "mercado" no es mercado: {data.snapshots_sinteticos.meses.join(', ')}
              </p>
              <p className="text-[11px] text-ink-3">{data.snapshots_sinteticos.prediccion}</p>
              <p className="text-[11px] text-ink-2">
                Predicción verificada en <b>{data.snapshots_sinteticos.aciertos}</b> de los meses
                sintéticos con ΔG medible:{' '}
                {data.snapshots_sinteticos.verificacion.map(v =>
                  `${v.mes} ΔG ${v.delta_G} vs realizado ${v.realizado}${v.coincide ? ' ✓' : ' ✗'}`
                ).join(' · ')}
              </p>
            </div>
          )}
          {data.meses_sin_cobertura?.length > 0 && (
            <p className="text-xs text-amber-500">
              <b>{data.meses_sin_cobertura.length} mes(es) sin cobertura de snapshots</b> — quedan a
              costo: {data.meses_sin_cobertura.join(', ')}
            </p>
          )}
          {gap && (
            <div className="rounded-lg border border-violet-500/30 bg-violet-500/5 p-3 space-y-2">
              <p className="text-xs text-ink-1">
                <b>{gap.mes}</b> — flujos {gap.identidad.flujos} · realizado {gap.identidad.realizado_del_mes}
                {' '}· Δcosto {gap.identidad.delta_costo ?? '—'} · <b>ΔG {gap.identidad.delta_G ?? '—'}</b>
              </p>
              <p className="text-[11px] text-ink-3">{gap.identidad.lectura}</p>
              {/* Triangular el "realizado" del mes por sus tres caminos aísla el
                  eslabón roto: si la cadena no coincide con lo guardado,
                  capital_final no cierra con su propia fórmula; si lo guardado no
                  coincide con las operaciones, el cache quedó desincronizado. */}
              {gap.realizado_triangulado && (() => {
                const t = gap.realizado_triangulado
                const rompeCadena = Math.abs(t.cadena_vs_guardado) > 1
                const rompeOps = Math.abs(t.guardado_vs_operaciones) > 1
                return (
                  <div className="rounded-md border border-line/60 p-2 space-y-1">
                    <p className="text-[11px] text-ink-2">
                      Realizado del mes por tres caminos: cadena <b>{t.implicito_por_la_cadena}</b>
                      {' '}· guardado <b>{t.guardado_en_monthly}</b> · operaciones <b>{t.suma_de_operaciones}</b>
                    </p>
                    <p className={`text-[11px] font-medium ${rompeCadena || rompeOps ? 'text-red-400' : 'text-emerald-500'}`}>
                      {rompeCadena
                        ? `capital_final NO cierra con su fórmula: sobran ${t.cadena_vs_guardado}`
                        : rompeOps
                          ? `el realizado guardado no coincide con las operaciones: difieren ${t.guardado_vs_operaciones}`
                          : 'los tres coinciden'}
                    </p>
                  </div>
                )
              })()}
              {/* El color sigue al VEREDICTO, no a "cero sospechosas": un mes sin
                  operaciones, o con operaciones que no se pueden verificar, no es
                  verde — es "no sé". */}
              <p className={`text-xs font-medium ${
                gap.sospechosas ? 'text-red-400'
                  : gap.verificables > 0 ? 'text-emerald-500' : 'text-amber-500'}`}>
                {gap.veredicto}
              </p>
              {/* Si el P&L por operación está bien, lo que se movió fue la TENENCIA.
                  El diff de holdings entre los dos cierres nombra el activo, y el
                  blue estampado descarta (o no) al FX con un número. */}
              <p className="text-[11px] text-ink-2">
                Blue {gap.fx?.blue_ini ?? '—'} → {gap.fx?.blue_fin ?? '—'}
                {gap.fx?.variacion_pct != null && (
                  <b className={Math.abs(gap.fx.variacion_pct) < 2 ? ' text-ink-3' : ' text-amber-500'}>
                    {' '}({gap.fx.variacion_pct > 0 ? '+' : ''}{pctTxt(gap.fx.variacion_pct)})
                  </b>
                )} — {gap.fx?.lectura}
              </p>
              {/* LA HIPÓTESIS FUERTE: futuros, dividendos e intereses suman P&L
                  realizado sin mover el costo de la tenencia. Si su total se
                  parece al ΔG del mes, la causa es ésa. */}
              {gap.pnl_sin_contrapartida_de_costo?.operaciones?.length > 0 && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 space-y-1">
                  <p className="text-[11px] text-amber-500 font-medium">
                    P&L sin contrapartida de costo: US$ {gap.pnl_sin_contrapartida_de_costo.total}
                    {gap.pnl_sin_contrapartida_de_costo.explica_del_delta_G_pct != null && (
                      <> — explica el <b>{pctTxt(gap.pnl_sin_contrapartida_de_costo.explica_del_delta_G_pct)}</b> del ΔG</>
                    )}
                  </p>
                  <p className="text-[10px] text-ink-3">{gap.pnl_sin_contrapartida_de_costo.lectura}</p>
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-ink-2">
                    {gap.pnl_sin_contrapartida_de_costo.operaciones.map((o, i) => (
                      <span key={i} className="tabular">
                        {o.fecha} <b>{o.activo}</b> ({o.tipo}) {o.pnl_usd > 0 ? '+' : ''}{o.pnl_usd}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {gap.sin_composicion_guardada && (
                <p className="text-[11px] text-ink-3">
                  Sin composición guardada en alguno de los dos cierres — no se puede diffear la
                  tenencia de este mes (los snapshots viejos no guardaban <code>holdings_json</code>).
                </p>
              )}
              {gap.movimientos_de_tenencia?.length > 0 && (
                <div className="overflow-x-auto">
                  <p className="text-[11px] text-ink-2 font-medium mb-1">Qué se movió en la tenencia</p>
                  <table className="w-full text-[11px]">
                    <tbody>
                      {gap.movimientos_de_tenencia.filter(m => m.evento || Math.abs(m.delta) > 50).map(m => (
                        <tr key={m.activo} className="border-b border-line/30">
                          <td className="py-1 pr-2 font-medium">{m.activo}</td>
                          <td className="py-1 pr-2 text-right tabular text-ink-3">
                            {m.valor_ini ?? '—'} → {m.valor_fin ?? '—'}
                          </td>
                          <td className="py-1 pr-2 text-right tabular">{m.delta}</td>
                          <td className={`py-1 ${m.evento ? 'text-amber-500 font-medium' : 'text-ink-3'}`}>
                            {m.evento}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {gap.las_sin_verificar?.length > 0 && (
                <p className="text-[11px] text-ink-3">
                  <b>Sin verificar:</b>{' '}
                  {gap.las_sin_verificar.map(o => `${o.fecha} ${o.activo} (${o.tipo || '—'})`).join(' · ')}
                </p>
              )}
              {gap.las_sospechosas?.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="text-ink-3 text-left border-b border-line/60">
                        <th className="py-1 pr-2">Fecha</th><th className="py-1 pr-2">Activo</th>
                        <th className="py-1 pr-2 text-right">Precio</th>
                        <th className="py-1 pr-2 text-right">P&L US$</th>
                        <th className="py-1 pr-2 text-right">% guardado</th>
                        <th className="py-1 pr-2 text-right">% por precios</th>
                        <th className="py-1 text-right">Desvío</th>
                      </tr>
                    </thead>
                    <tbody>
                      {gap.las_sospechosas.map(o => (
                        <tr key={o.id} className="border-b border-line/30">
                          <td className="py-1 pr-2 tabular">{o.fecha}</td>
                          <td className="py-1 pr-2">{o.activo} <span className="text-ink-3">({o.broker})</span></td>
                          <td className="py-1 pr-2 text-right tabular text-ink-3">{o.precio_entrada} → {o.precio_salida}</td>
                          <td className="py-1 pr-2 text-right tabular">{o.pnl_usd}</td>
                          <td className="py-1 pr-2 text-right tabular text-red-400">{pctTxt(o.pnl_pct_guardado)}</td>
                          <td className="py-1 pr-2 text-right tabular">{pctTxt(o.pnl_pct_por_precios)}</td>
                          <td className="py-1 text-right tabular text-red-400">{o.desvio_pp}pp</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-ink-3 text-left border-b border-line/60">
                  <th className="py-1.5 pr-3">Mes</th>
                  <th className="py-1.5 pr-3">Modo</th>
                  <th className="py-1.5 pr-3 text-right">Costo ci→cf</th>
                  <th className="py-1.5 pr-3 text-right">r costo</th>
                  <th className="py-1.5 pr-3 text-right">Mercado ci→cf</th>
                  <th className="py-1.5 pr-3 text-right">r mercado</th>
                  <th className="py-1.5 pr-3 text-right">Flujo</th>
                  <th className="py-1.5 pr-3 text-right" title="capital_final − total_invested: las 2 bases de COSTO, sin componente de mercado">ΔG</th>
                  <th className="py-1.5 text-right">Δ</th>
                </tr>
              </thead>
              <tbody>
                {(data.detalle || []).map(o => (
                  <tr key={o.mes} className="border-b border-line/30">
                    <td className="py-1.5 pr-3 tabular">
                      <button onClick={() => verMes(o.mes)}
                        className="underline decoration-dotted hover:text-violet-400"
                        title="Ver de qué operación sale la diferencia de este mes">
                        {o.mes}
                      </button>
                    </td>
                    <td className="py-1.5 pr-3 text-ink-3">{o.modo}</td>
                    <td className="py-1.5 pr-3 text-right tabular text-ink-3">{o.costo.ci} → {o.costo.cf}</td>
                    <td className="py-1.5 pr-3 text-right tabular">{pctVar(o.costo.r_pct, 2)}</td>
                    <td className="py-1.5 pr-3 text-right tabular text-ink-3">{o.mercado.ci} → {o.mercado.cf}</td>
                    <td className="py-1.5 pr-3 text-right tabular">{pctVar(o.mercado.r_pct, 2)}</td>
                    <td className="py-1.5 pr-3 text-right tabular text-ink-3">{o.net_flow}</td>
                    <td className={`py-1.5 pr-3 text-right tabular ${
                      o.delta_G_pct == null ? 'text-ink-3'
                        : Math.abs(o.delta_G_pct) > 2 ? 'text-red-400 font-medium' : 'text-ink-3'}`}>
                      {o.delta_G_pct == null ? '—' : `${pctTxt(o.delta_G_pct)}`}
                    </td>
                    <td className={`py-1.5 text-right tabular font-medium ${
                      o.delta_pp == null ? 'text-ink-3'
                        : o.delta_pp < -10 ? 'text-red-400'
                        : o.delta_pp > 10 ? 'text-emerald-500' : 'text-ink-2'}`}>
                      {o.delta_pp == null ? '—' : `${o.delta_pp > 0 ? '+' : ''}${o.delta_pp}pp`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}


// ─── FxMigratePanel — migrar cuentas al TC histórico (dólar de la fecha de cada op) ──
// Las cuentas viejas tienen TODO dolarizado al dólar del día en que importaron (medido:
// un usuario con 370 ventas de 10 años, todas al mismo 1415). El motor nuevo usa el TC
// de la fecha de cada operación, pero cada cuenta migra ENTERA (ventas + depósitos
// juntos) o no migra: por eso es cuenta por cuenta, con simulación previa.
function FxMigratePanel({ toast }) {
  const [cands, setCands] = useState(null)        // resultado de /candidates
  const [sel, setSel] = useState(new Set())       // user_ids seleccionados
  const [sims, setSims] = useState({})            // uid -> resultado del dry-run
  const [loading, setLoading] = useState(false)
  const [running, setRunning] = useState(null)    // 'sim' | 'apply' | null
  const [progress, setProgress] = useState(null)
  const [futuros, setFuturos] = useState(null)    // snapshots con fecha futura
  const [stale, setStale] = useState(false)      // el bundle del browser quedó viejo

  // El auto-update no recarga mientras estás trabajando (por diseño), así que se
  // puede simular 400 cuentas con código viejo y no enterarse. Acá el panel
  // compara su propio build contra el del server y avisa ANTES de que confíes en
  // un resultado calculado con reglas que ya cambiaron.
  useEffect(() => {
    let vivo = true
    fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store', credentials: 'omit' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        const mio = (typeof __BUILD_ID__ !== 'undefined' && __BUILD_ID__) || null
        if (vivo && d?.version && mio && d.version !== mio) setStale(true)
      })
      .catch(() => {})
    return () => { vivo = false }
  }, [])

  const [aportado, setAportado] = useState(null)

  // Abre el desglose del aportado por año de UNA cuenta. Es la evidencia que la
  // simulación no da: si los DEPOSIT son de años viejos (TC bajo) y los WITHDRAW
  // de años recientes (TC alto), el salto es real — esa plata entró cuando el
  // dólar valía menos. Si depósitos y retiros son del MISMO año y el neto igual
  // explota, hay que mirar si son transferencias internas contadas como flujo.
  async function verAportado(userId) {
    setAportado({ user_id: userId, loading: true })
    try {
      setAportado(await api.get(`/admin/fx-aportado-breakdown?user_id=${userId}`))
    } catch (e) {
      toast.push('Error: ' + e.message, { type: 'error' })
      setAportado(null)
    }
  }

  async function cargar(preserveSims = false) {
    setLoading(true)
    try {
      const r = await api.get('/admin/fx-migrate-candidates')
      setCands(r)
      // La verificación de lo recién aplicado es el mecanismo de seguridad del
      // flujo: NO se borra al refrescar estados (solo con "Recargar" manual).
      if (!preserveSims) { setSims({}); setSel(new Set()) }
    } catch (e) { toast.push('Error al cargar: ' + e.message, { type: 'error' }) }
    finally { setLoading(false) }
  }

  const migrables = (cands?.cuentas || []).filter(c => c.fx_version === 'v1' && !c.bloqueada_por_escala)

  // ── Encontrar algo entre 497 filas ────────────────────────────────────────
  // Con la lista ordenada por cantidad de ventas, las cuentas que hay que mirar
  // (las que más le mueven el rendimiento al usuario) quedan desparramadas entre
  // las que no cambian nada. Buscador + orden por caída + filtros.
  const [buscar, setBuscar] = useState('')
  const [orden, setOrden] = useState('default')   // 'default' | 'caida'
  const [filtro, setFiltro] = useState('todas')   // 'todas' | 'caen' | 'frenadas' | 'sinsim'

  const filas = useMemo(
    () => filtrarFilas(cands?.cuentas, sims, { buscar, orden, filtro }),
    [cands, sims, buscar, orden, filtro])
  const nCaen = useMemo(() => contarCaen(cands?.cuentas, sims), [cands, sims])
  const nFrenadas = useMemo(() => contarFrenadas(cands?.cuentas, sims), [cands, sims])

  // Snapshots con fecha FUTURA: el backfill de fin de mes los escribía también
  // para el mes en curso, con el capital SIN ganancia no realizada. Como el
  // "último snapshot" se elige por fecha máxima, ese punto define el AUM del
  // asesor y la punta del gráfico hasta fin de mes. Ya no se generan; esto
  // limpia los que quedaron.
  async function limpiarFuturos(apply) {
    if (apply && !await confirmar(`¿Borrar ${futuros?.snapshots_futuros} snapshot(s) con fecha futura ` +
                          `de ${futuros?.cuentas} cuenta(s)? Un snapshot fechado en el futuro es ` +
                          `incorrecto por definición: lo reemplazan el diario del cron y el de ` +
                          `fin de mes cuando el mes cierre.`)) return
    setRunning('cleanup')
    try {
      const r = await api.post(`/admin/cleanup-future-snapshots?apply=${apply}`)
      setFuturos(r)
      if (apply) toast.push(`Limpiados ${r.snapshots_futuros} snapshots futuros`, { type: 'success' })
    } catch (e) { toast.push('Error: ' + e.message, { type: 'error' }) }
    finally { setRunning(null) }
  }

  // Semáforo de la verificación: rojo si CUALQUIER señal falla, no solo el cash.
  function nivelVerif(s) {
    if (!s?.ok || !s.verificacion) return null
    const v = s.verificacion
    const [ok, tot] = String(v.ventas_al_tc_de_su_fecha || '0/0').split('/').map(Number)
    if (!v.cash_intacto || (v.ventas_con_tc_distinto || []).length > 0 ||
        (s.rebuild?.errores || []).length > 0 || (tot > 0 && ok < tot) ||
        v.delta_pnl_implausible) return 'rojo'
    if (v.en_pares_salteados > 0 || v.sin_serie_fx > 0 ||
        (v.flujos_manuales_usd_no_migrables || 0) > 0) return 'ambar'
    return 'verde'
  }

  function toggle(uid) {
    const s = new Set(sel)
    s.has(uid) ? s.delete(uid) : s.add(uid)
    setSel(s)
  }

  async function correr(apply, force = false) {
    const ids = [...sel]
    if (!ids.length) return
    if (apply) {
      const sinSim = ids.filter(id => !sims[id]?.ok)
      const rojas = ids.filter(id => nivelVerif(sims[id]) === 'rojo')
      if (rojas.length) {
        // La simulación de estas cuentas FALLÓ su propia verificación: no se
        // aplican en tanda, punto. Se destildan y se sigue con el resto.
        toast.push(`${rojas.length} cuenta(s) con verificación en ROJO quedan fuera: ` +
                   rojas.map(id => '#' + id).join(', '), { type: 'error' })
        const limpio = ids.filter(id => !rojas.includes(id))
        setSel(new Set(limpio))
        if (!limpio.length) return
        ids.length = 0; ids.push(...limpio)
      }
      if (sinSim.length && !await confirmar(`${sinSim.length} cuenta(s) sin simulación previa. ¿Aplicar igual?`)) return
      const dPnl = ids.reduce((a, id) => a + (sims[id]?.delta?.pnl_ventas_usd || 0), 0)
      const dDep = ids.reduce((a, id) => a + ((sims[id]?.delta?.deposits_usd || 0) - (sims[id]?.delta?.withdrawals_usd || 0)), 0)
      if (!await confirmar(`¿Migrar ${ids.length} cuenta(s) al TC histórico?\n` +
                   `Δ P&L de ventas (simulado): US$ ${Math.round(dPnl).toLocaleString('es-AR')}\n` +
                   `Δ Aportado neto (simulado): US$ ${Math.round(dDep).toLocaleString('es-AR')}\n` +
                   `El % por operación NO cambia. Hacé un backup antes.`)) return
    }
    setRunning(apply ? 'apply' : 'sim')
    setProgress({ done: 0, total: ids.length })
    const out = { ...sims }

    // Simular = UNA sola copia de la base para todo el lote (el endpoint por
    // cuenta copia la base entera cada vez: 579 cuentas = 579 copias).
    if (!apply) {
      // En TANDAS: el batch copia la base una vez por request, así que mandar 497
      // cuentas en un solo pedido se pasa del timeout del proxy (~30s) y se pierde
      // todo. De a 25 cada request queda corto, y si una tanda falla se reporta
      // sola sin arrastrar a las demás.
      const CHUNK = 25
      let fallidas = 0
      for (let i = 0; i < ids.length; i += CHUNK) {
        const tanda = ids.slice(i, i + CHUNK)
        try {
          const r = await api.post('/admin/fx-migrate-batch', { user_ids: tanda })
          for (const [k, v] of Object.entries(r.resultados || {})) out[k] = v
        } catch (e) {
          fallidas += tanda.length
          for (const id of tanda) out[id] = { ok: false, motivo: 'no se pudo simular: ' + e.message }
        }
        setSims({ ...out })
        setProgress({ done: Math.min(i + CHUNK, ids.length), total: ids.length })
      }
      if (fallidas) toast.push(`${fallidas} cuenta(s) no se pudieron simular — reintentá esas`, { type: 'error' })
      setRunning(null); setProgress(null)
      return
    }

    for (let i = 0; i < ids.length; i++) {
      try {
        out[ids[i]] = await api.post(`/admin/fx-migrate-user?user_id=${ids[i]}&apply=${apply}${force ? '&force=true' : ''}`)
      } catch (e) {
        const msg = String(e.message || '')
        if (apply && msg.includes('ya está en v2')) {
          // El apply anterior llegó al server aunque la conexión se haya cortado
          // (timeout del proxy): "ya está en v2" en un RETRY significa ÉXITO.
          out[ids[i]] = { ok: true, applied: true, motivo: 'migrada (el intento anterior había llegado)' }
        } else {
          out[ids[i]] = { ok: false, motivo: msg + (apply
            ? ' — OJO: si fue un timeout, la migración puede haber terminado igual en el servidor; recargá y fijate si quedó v2.'
            : '') }
        }
      }
      setProgress({ done: i + 1, total: ids.length })
      setSims({ ...out })
    }
    setRunning(null); setProgress(null)
    if (apply) {
      const okN = ids.filter(id => out[id]?.ok && out[id]?.applied).length
      toast.push(`Migradas ${okN}/${ids.length} cuentas`, { type: okN === ids.length ? 'success' : 'error' })
      await cargar(true)   // refrescar estados v1/v2 SIN borrar la verificación
    }
  }

  const fmt = (n) => (n == null ? '—' : Math.round(n).toLocaleString('es-AR'))

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <RefreshCw size={16} className="text-violet-500" />
          <h2 className="font-semibold text-ink-0">Migración FX — TC de la fecha de cada operación</h2>
        </div>
        <button onClick={cargar} disabled={loading || !!running}
          className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50">
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {cands ? 'Recargar' : 'Cargar cuentas'}
        </button>
      </div>

      {stale && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-500">
          <b>Tu navegador tiene una versión vieja de esta pantalla.</b> Los resultados que simules
          ahora pueden estar calculados con reglas que ya cambiaron.{' '}
          <button onClick={() => window.location.reload(true)} className="underline font-semibold">
            Recargar
          </button>
        </div>
      )}
      <p className="text-xs text-ink-3 leading-relaxed">
        Las cuentas viejas tienen el P&L y los depósitos dolarizados al <b>dólar del día en que importaron</b>
        (una venta de 2021 dividida por ~1450 en vez de ~190). Acá se migran al TC de la fecha de cada
        operación, <b>cuenta por cuenta y con las dos patas juntas</b> (ventas + depósitos), que es la única
        forma de que el rendimiento no quede a mitad de camino. Flujo: <b>Cargar → seleccionar → Simular</b>
        {' '}(corre sobre una copia, no toca nada) <b>→ revisar el antes/después → Aplicar</b>. El % por
        operación no cambia; el P&L en USD y el capital aportado sí. Las cuentas <b>bloqueadas por escala</b>
        {' '}(bug per-100) van por su reparación propia antes.
        <br />
        <b>Filas ARS</b> = todas las filas en pesos que se re-estampan (compras, ventas y depósitos). El
        <b> Δ Aportado</b> solo lo mueven los depósitos/retiros importados: si una cuenta tiene muchas filas
        pero Δ Aportado 0, su capital entró por carga manual (ver "flujos manuales no migrables" en Notas).
      </p>

      {progress && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs text-ink-3">
            <span>{running === 'apply' ? 'Aplicando…' : 'Simulando…'}</span>
            <span className="tabular">{progress.done} / {progress.total} cuentas</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-bg-2 dark:bg-bg-2/40 overflow-hidden">
            <div className="h-full transition-all bg-violet-500" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
          </div>
        </div>
      )}

      {cands && (
        <>
          <div className="grid grid-cols-3 gap-3">
            <StatCard label="Migrables (v1)" value={String(cands.v1_migrables)} />
            <StatCard label="Bloqueadas por escala" value={String(cands.v1_bloqueadas_por_escala)} />
            <StatCard label="Ya migradas (v2)" value={String(cands.v2_ya_migradas)} />
          </div>

          {/* Desglose del aportado por año — el "por qué" del salto. Se abre
              clickeando el #id de cualquier fila. */}
          {aportado && (
            <div className="rounded-lg border border-violet-500/40 bg-violet-500/5 p-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <b className="text-sm">De qué años viene el aportado de #{aportado.user_id}</b>
                <button onClick={() => setAportado(null)}
                  className="text-xs px-2 py-1 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0">Cerrar</button>
              </div>
              {aportado.loading ? <div className="text-xs text-ink-3">Calculando…</div> : (
                <>
                  <div className="text-xs text-ink-2">
                    Aportado neto US$ {Math.round(aportado.aportado_neto_v1 || 0).toLocaleString('es-AR')}
                    {' → '}US$ {Math.round(aportado.aportado_neto_v2 || 0).toLocaleString('es-AR')}
                    {aportado.factor != null ? ` (×${aportado.factor})` : ''}
                    {aportado.filas_sin_tc_en_serie ? ` · ${aportado.filas_sin_tc_en_serie} fila(s) sin TC en la serie` : ''}
                  </div>
                  {/* El seed del "Estado inicial" no se re-estampa: su monto está en
                      pesos de HOY y su fecha es `earliest − 1 día`. Se muestra aparte
                      para que se entienda por qué no figura en el desglose. */}
                  {(aportado.sinteticas?.filas || 0) > 0 && (
                    <div className="text-[11px] text-emerald-500/90">
                      + {aportado.sinteticas.filas} fila(s) del "Estado inicial"
                      ({Math.round(aportado.sinteticas.ars).toLocaleString('es-AR')} pesos, desde{' '}
                      {(aportado.sinteticas.desde || '').slice(0, 10)}) — quedan al dólar de HOY,
                      no se re-estampan: el usuario tipeó ese monto en pesos de hoy y el wizard
                      lo fechó un día antes del primer movimiento.
                    </div>
                  )}
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs tabular">
                      <thead className="text-ink-3">
                        <tr className="border-b border-line/40 text-left">
                          <th className="py-1 pr-3">Año</th><th className="py-1 pr-3">Movimiento</th>
                          <th className="py-1 pr-3 text-right">Filas</th>
                          <th className="py-1 pr-3 text-right">Pesos</th>
                          <th className="py-1 pr-3 text-right">USD ahora</th>
                          <th className="py-1 pr-3 text-right">USD migrado</th>
                          <th className="py-1 pr-3 text-right">Dólar usado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(aportado.por_anio || []).map((f, i) => (
                          <tr key={i} className="border-b border-line/20">
                            <td className="py-1 pr-3">{f.anio}</td>
                            <td className={`py-1 pr-3 ${f.op === 'DEPOSIT' ? 'text-emerald-500' : 'text-amber-500'}`}>
                              {f.op === 'DEPOSIT' ? 'Depósito' : 'Retiro'}
                            </td>
                            <td className="py-1 pr-3 text-right">{f.filas}</td>
                            <td className="py-1 pr-3 text-right">{Math.round(f.ars).toLocaleString('es-AR')}</td>
                            <td className="py-1 pr-3 text-right">{Math.round(f.usd_v1).toLocaleString('es-AR')}</td>
                            <td className="py-1 pr-3 text-right font-medium">{Math.round(f.usd_v2).toLocaleString('es-AR')}</td>
                            <td className="py-1 pr-3 text-right text-ink-3">
                              {f.tc_implicito_v1 ?? '—'} → {f.tc_implicito_v2 ?? '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {/* Las filas crudas que mandan. Es lo que cierra el diagnóstico:
                      con el archivo, el broker y la fila original se ve si la fecha
                      la rompió el parser o si ya venía mal del export. */}
                  {(aportado.top_filas || []).length > 0 && (
                    <details className="text-xs" open>
                      <summary className="cursor-pointer text-ink-2 hover:text-ink-0 py-1">
                        Las filas más pesadas (de dónde salen)
                      </summary>
                      <div className="overflow-x-auto mt-1">
                        <table className="w-full text-[11px] tabular">
                          <thead className="text-ink-3">
                            <tr className="border-b border-line/40 text-left">
                              <th className="py-1 pr-3">Fecha</th><th className="py-1 pr-3">Mov.</th>
                              <th className="py-1 pr-3 text-right">Pesos</th>
                              <th className="py-1 pr-3 text-right">Dólar</th>
                              <th className="py-1 pr-3 text-right">USD migrado</th>
                              <th className="py-1 pr-3 text-right">USD hoy</th>
                              <th className="py-1 pr-3">Broker</th>
                              <th className="py-1 pr-3">Archivo</th>
                            </tr>
                          </thead>
                          <tbody>
                            {aportado.top_filas.map((f, i) => (
                              <tr key={i} className="border-b border-line/20 align-top">
                                <td className="py-1 pr-3 whitespace-nowrap">{(f.date || '').slice(0, 10)}</td>
                                <td className={`py-1 pr-3 ${f.op === 'DEPOSIT' ? 'text-emerald-500' : 'text-amber-500'}`}>
                                  {f.op === 'DEPOSIT' ? 'Dep.' : 'Ret.'}
                                </td>
                                <td className="py-1 pr-3 text-right">{Math.round(f.ars).toLocaleString('es-AR')}</td>
                                <td className="py-1 pr-3 text-right text-ink-3">{f.tc ?? '—'}</td>
                                <td className="py-1 pr-3 text-right font-medium">{f.usd_v2 != null ? Math.round(f.usd_v2).toLocaleString('es-AR') : '—'}</td>
                                <td className="py-1 pr-3 text-right text-ink-3">{Math.round(f.usd_hoy).toLocaleString('es-AR')}</td>
                                <td className="py-1 pr-3">{f.broker || '—'}</td>
                                <td className="py-1 pr-3 max-w-[320px]">
                                  <div className="truncate">{f.archivo || f.parser || '—'}</div>
                                  {f.fila_original && (
                                    <div className="text-[10px] text-ink-3 truncate" title={f.fila_original}>
                                      {f.fila_original}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <p className="text-[10px] text-ink-3 mt-1">
                          Pasá el mouse por el archivo para ver la fila tal como vino en el export.
                        </p>
                      </div>
                    </details>
                  )}
                  <div className="text-[11px] text-ink-3 leading-relaxed">{aportado.como_leerlo}</div>
                </>
              )}
            </div>
          )}

          <div className="rounded-lg border border-line/60 dark:border-line/40 p-3 space-y-2">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <span className="text-xs text-ink-2 flex-1 min-w-[280px]">
                <b>Snapshots con fecha futura</b> — el backfill de fin de mes también escribía el
                mes EN CURSO: queda fechado en el futuro y con el capital SIN la ganancia no
                realizada. Como el "último snapshot" se elige por fecha máxima, ese punto define el
                AUM del asesor y la punta del gráfico hasta fin de mes. Ya no se generan; esto
                limpia los que quedaron.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button onClick={() => limpiarFuturos(false)} disabled={!!running}
                  className="text-xs px-2.5 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50">
                  {running === 'cleanup' ? 'Contando…' : 'Contar'}
                </button>
                {futuros?.snapshots_futuros > 0 && !futuros.applied && (
                  <button onClick={() => limpiarFuturos(true)} disabled={!!running}
                    className="text-xs px-3 py-1.5 rounded-md bg-amber-600 text-white hover:bg-amber-500 disabled:opacity-50">
                    Limpiar {futuros.snapshots_futuros}
                  </button>
                )}
              </div>
            </div>
            {futuros && (
              <p className={`text-xs ${futuros.snapshots_futuros && !futuros.applied ? 'text-amber-500' : 'text-emerald-500'}`}>
                {futuros.snapshots_futuros
                  ? (futuros.applied
                      ? `✓ ${futuros.snapshots_futuros} snapshot(s) futuro(s) borrado(s) de ${futuros.cuentas} cuenta(s)`
                      : `${futuros.snapshots_futuros} snapshot(s) futuro(s) en ${futuros.cuentas} cuenta(s) — apretá "Limpiar"`)
                  : '✓ Sin snapshots futuros'}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={() => setSel(new Set(migrables.slice(0, 10).map(c => c.user_id)))}
              disabled={!!running}
              className="text-xs px-2.5 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50">
              Seleccionar 10 más chicas
            </button>
            <button onClick={() => setSel(new Set(migrables.filter(c => !sims[c.user_id]?.applied).slice(0, 50).map(c => c.user_id)))}
              disabled={!!running}
              className="text-xs px-2.5 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50">
              Próximas 50
            </button>
            <button onClick={() => setSel(new Set(migrables.filter(c => !sims[c.user_id]?.applied).map(c => c.user_id)))}
              disabled={!!running}
              className="text-xs px-2.5 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50">
              Seleccionar todas ({migrables.filter(c => !sims[c.user_id]?.applied).length})
            </button>
            {(() => {
              // Destildar lo que la simulación marcó mal: rojas (verificación
              // fallida) + las que ni pudieron simular (bloqueadas, errores).
              const malas = [...sel].filter(id =>
                sims[id] && (!sims[id].ok || nivelVerif(sims[id]) === 'rojo'))
              return malas.length > 0 && (
                <button onClick={() => setSel(new Set([...sel].filter(id => !malas.includes(id))))}
                  disabled={!!running}
                  className="text-xs px-2.5 py-1.5 rounded-md bg-red-500/15 border border-red-500/30 text-red-400 hover:text-red-300 disabled:opacity-50">
                  Destildar las {malas.length} con problema
                </button>
              )
            })()}
            <div className="flex-1" />
            <button onClick={() => correr(false)} disabled={!sel.size || !!running}
              className="text-xs px-3 py-1.5 rounded-md bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-50">
              Simular {sel.size ? `(${sel.size})` : ''}
            </button>
            <button onClick={() => correr(true)} disabled={!sel.size || !!running}
              className="text-xs px-3 py-1.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50">
              Aplicar {sel.size ? `(${sel.size})` : ''}
            </button>
            {/* FORZAR: para las cuentas que la verificación frenó y ya revisaste.
                El freno de Δ P&L tiene un umbral ABSOLUTO (>US$100k) que no escala
                con el tamaño: una cuenta con miles de ventas y un delta por venta
                sano (la calibración dice 0-378 en sanas, 2.888+ en corruptas) lo
                cruza igual. El motivo de cada frenada trae el "US$ x/venta" —
                mirá ESE número antes de forzar, no el total. */}
            <button
              onClick={async () => {
                const n = sel.size
                if (!n) return
                if (!await confirmar(
                  `Forzar la migración de ${n} cuenta${n === 1 ? '' : 's'} SALTEANDO la verificación.\n\n` +
                  `Hacelo sólo si ya miraste el motivo de la frenada y entendés por qué.\n` +
                  `En el Δ P&L, el número que importa es el POR VENTA: las cuentas sanas ` +
                  `dan 0-378 y las corruptas 2.888 o más.\n\nEsto modifica la base.`)) return
                correr(true, true)
              }}
              disabled={!sel.size || !!running}
              title="Aplica igual aunque la verificación haya frenado la cuenta"
              className="text-xs px-3 py-1.5 rounded-md bg-amber-600/90 text-white hover:bg-amber-500 disabled:opacity-50">
              Forzar {sel.size ? `(${sel.size})` : ''}
            </button>
          </div>

          {/* Buscar / ordenar / filtrar: sin esto, las cuentas que hay que mirar
              quedan perdidas entre 497 filas ordenadas por cantidad de ventas. */}
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <div className="relative">
              <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-ink-3" />
              <input value={buscar} onChange={e => setBuscar(e.target.value)}
                placeholder="Buscar #id"
                className="pl-7 pr-2 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 border border-line/60 w-32" />
            </div>
            <button onClick={() => setOrden(orden === 'caida' ? 'default' : 'caida')}
              className={`px-2.5 py-1.5 rounded-md ${orden === 'caida' ? 'bg-violet-600 text-white' : 'bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0'}`}>
              {orden === 'caida' ? '↓ Por caída del rendimiento' : 'Ordenar por caída'}
            </button>
            {[
              ['todas', `Todas (${(cands.cuentas || []).length})`],
              ['caen', `Cambian +50 pts (${nCaen})`],
              ['frenadas', `Frenadas (${nFrenadas})`],
              ['sinsim', 'Sin simular'],
            ].map(([k, label]) => (
              <button key={k} onClick={() => setFiltro(k)}
                className={`px-2.5 py-1.5 rounded-md ${filtro === k ? 'bg-ink-0 text-bg-0' : 'bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0'}`}>
                {label}
              </button>
            ))}
            {(buscar || orden !== 'default' || filtro !== 'todas') && (
              <button onClick={() => { setBuscar(''); setOrden('default'); setFiltro('todas') }}
                className="px-2 py-1.5 text-ink-3 hover:text-ink-0">Limpiar</button>
            )}
            <span className="text-ink-3 ml-auto">{filas.length} de {(cands.cuentas || []).length}</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-ink-3 text-left border-b border-line/60">
                  <th className="py-1.5 pr-2"></th>
                  <th className="py-1.5 pr-3">Usuario</th>
                  <th className="py-1.5 pr-3">Estado</th>
                  <th className="py-1.5 pr-3 text-right">Ventas</th>
                  <th className="py-1.5 pr-3 text-right">Filas ARS</th>
                  <th className="py-1.5 pr-3 text-right">Δ P&L ventas</th>
                  <th className="py-1.5 pr-3 text-right">Δ Aportado</th>
                  <th className="py-1.5">Notas</th>
                </tr>
              </thead>
              <tbody>
                {filas.map(c => {
                  const s = sims[c.user_id]
                  const bloq = c.bloqueada_por_escala
                  const v2 = c.fx_version === 'v2'
                  return (
                    <tr key={c.user_id} className="border-b border-line/30">
                      <td className="py-1.5 pr-2">
                        <input type="checkbox" checked={sel.has(c.user_id)}
                          disabled={bloq || v2 || !!running}
                          onChange={() => toggle(c.user_id)} />
                      </td>
                      {/* El "por qué" del salto del aportado. La simulación dice CUÁNTO
                          se mueve; sin el desglose por año no se puede saber si ×18 es
                          la reparación (depósitos viejos, dólar barato) o el neteo de
                          depósitos viejos contra retiros nuevos. Read-only. */}
                      <td className="py-1.5 pr-3 tabular">
                        <button className="hover:underline hover:text-violet-400"
                          title="Ver de qué años viene el aportado"
                          onClick={() => verAportado(c.user_id)}>#{c.user_id}</button>
                        {c.tier ? ` · ${c.tier}` : ''}
                      </td>
                      <td className="py-1.5 pr-3">
                        {v2 ? <span className="text-emerald-500">v2 ✓</span>
                          : bloq ? <span className="text-amber-500">bloqueada (escala ×{c.ventas_con_escala_rota})</span>
                          : s?.applied ? <span className="text-emerald-500">migrada ✓</span>
                          : s?.ok ? <span className="text-violet-400">simulada</span>
                          : s ? <span className="text-red-400">error</span>
                          : <span className="text-ink-3">v1</span>}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular">{c.ventas}</td>
                      <td className="py-1.5 pr-3 text-right tabular">{c.flujos_ars}</td>
                      <td className="py-1.5 pr-3 text-right tabular">
                        {s?.ok ? fmt(s.delta?.pnl_ventas_usd) : '—'}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular">
                        {s?.ok ? fmt((s.delta?.deposits_usd || 0) - (s.delta?.withdrawals_usd || 0)) : '—'}
                      </td>
                      <td className="py-1.5 text-ink-3">
                        {s && !s.ok ? <span className="text-red-400">{(s.motivo || '').slice(0, 110)}</span>
                          : s?.ok && s.verificacion
                            ? (() => {
                                const v = s.verificacion
                                const nivel = nivelVerif(s)
                                const color = nivel === 'verde' ? 'text-emerald-500'
                                  : nivel === 'ambar' ? 'text-amber-500' : 'text-red-400'
                                const icono = nivel === 'verde' ? '✓' : nivel === 'ambar' ? '~' : '✗'
                                return <span className={color}>
                                  {icono} {v.ventas_al_tc_de_su_fecha} ventas al TC de su fecha
                                  {' · '}cash {v.cash_intacto ? 'intacto' : '⚠️ CAMBIÓ'}
                                  {' · '}TCs en flujos {v.tcs_distintos_en_flujos?.antes}→{v.tcs_distintos_en_flujos?.despues}
                                  {/* El aportado ANTES, para poder juzgar el Δ: "+US$ 3.320.849"
                                      no dice nada sin saber si la cuenta tenía 3 millones o 20 mil.
                                      Un múltiplo alto NO es necesariamente daño — es la firma de la
                                      reparación (un flujo de 2013 dolarizado a 1415 y re-derivado a
                                      ~5 se multiplica ×280). Lo que hay que mirar es si el múltiplo
                                      es coherente con la ÉPOCA de los flujos de esa cuenta. */}
                                  {v.aportado_antes_usd != null ? (
                                    <> · aportado US$ {Math.round(v.aportado_antes_usd).toLocaleString('es-AR')}
                                      {' → '}US$ {Math.round(v.aportado_despues_usd).toLocaleString('es-AR')}
                                      {v.aportado_delta_pct != null && Math.abs(v.aportado_delta_pct) >= 1
                                        ? ` (${v.aportado_delta_pct > 0 ? '+' : ''}${pctTxt(v.aportado_delta_pct)} · ×${(v.aportado_despues_usd / (v.aportado_antes_usd || 1)).toFixed(1).replace('.', ',')})`
                                        : ''}
                                    </>
                                  ) : ''}
                                  {/* LO QUE VA A VER EL USUARIO. Es la única forma de
                                      verificar sin entrar a una cuenta ajena: el hero del
                                      Dashboard muestra (cartera − aportado) / aportado, y
                                      migrar mueve SOLO el denominador (el valor de la
                                      cartera queda idéntico). Así que este salto es,
                                      literalmente, el cambio que el usuario va a abrir. */}
                                  {(v.rendimiento_antes_pct != null || v.rendimiento_despues_pct != null) ? (
                                    <span className={v.denominador_roto ? 'text-red-400 font-medium' : 'text-slate-300'}>
                                      {' · '}rendimiento del usuario{' '}
                                      {v.rendimiento_antes_pct != null ? `${v.rendimiento_antes_pct > 0 ? '+' : ''}${pctTxt(v.rendimiento_antes_pct)}` : '—'}
                                      {' → '}
                                      {v.rendimiento_despues_pct != null ? `${v.rendimiento_despues_pct > 0 ? '+' : ''}${pctTxt(v.rendimiento_despues_pct)}` : '—'}
                                      {v.valor_cartera_usd != null ? ` (cartera US$ ${Math.round(v.valor_cartera_usd).toLocaleString('es-AR')})` : ''}
                                    </span>
                                  ) : ''}
                                  {v.denominador_roto ? <span className="text-red-400"> · ⛔ {v.denominador_roto}</span> : ''}
                                  {v.fechas_sospechosas ? <span className="text-red-400"> · ⛔ {v.fechas_sospechosas}</span> : ''}
                                  {v.fechas_aviso ? <span className="text-amber-400"> · ⚠️ {v.fechas_aviso}</span> : ''}
                                  {v.cae_de_ganar_a_perder_todo && !v.fechas_sospechosas
                                    ? <span className="text-amber-400"> · ⚠️ pasa de ganar a perder casi todo lo aportado — revisá el desglose por año</span>
                                    : ''}
                                  {(v.baseline_borrada_usd || 0) !== 0
                                    ? <span className="text-amber-400"> · ⚠️ se borra el capital inicial cargado a mano (US$ {Math.round(v.baseline_borrada_usd).toLocaleString('es-AR')})</span>
                                    : ''}
                                  {v.delta_pnl_implausible ? ` · ⚠️ Δ P&L IMPLAUSIBLE (US$ ${Math.round(v.delta_pnl_por_venta).toLocaleString('es-AR')}/venta) — el P&L ya estaba corrupto y migrar lo multiplica` : ''}
                                  {(s.rebuild?.errores || []).length ? ` · ⚠️ ${s.rebuild.errores.length} activo(s) con error de rebuild` : ''}
                                  {(v.ventas_con_tc_distinto || []).length ? ` · ${v.ventas_con_tc_distinto.length} venta(s) con TC distinto` : ''}
                                  {v.en_pares_salteados ? ` · ${v.en_pares_salteados} venta(s) de pares manuales (TC viejo, esperado)` : ''}
                                  {v.sin_serie_fx ? ` · ${v.sin_serie_fx} pre-serie FX (TC viejo)` : ''}
                                  {(v.flujos_manuales_usd_no_migrables || 0) > 0 ? ` · US$ ${Math.round(v.flujos_manuales_usd_no_migrables).toLocaleString('es-AR')} de flujos manuales no migrables` : ''}
                                </span>
                              })()
                            : c.ventas_manuales > 0 ? `${c.ventas_manuales} venta(s) manual(es)` : ''}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <p className="text-xs text-ink-3 mt-1">{(cands.cuentas || []).length} cuentas.</p>
          </div>
        </>
      )}
    </div>
  )
}


// ─── CurrencyBackfillPanel — corregir moneda de cuentas con capital negativo gigante ──
// Corrige in-place las filas de import_normalized_tx envenenadas (pesos contados como
// dólares ×~tc_blue: FCI money-market, seed sintético, conductos dólar-MEP) y re-rebuildea.
// Solo toca cuentas con capital negativo < -50k (gate anti-falso-positivo). Simular → revisar
// (¡mirar los fondos FCI tocados!) → Aplicar.
function CurrencyBackfillPanel({ toast }) {
  const CHUNK = 12  // re-rebuild FIFO por cuenta; tanda moderada
  const [preview, setPreview] = useState(null)
  const [loading, setLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [progress, setProgress] = useState(null)

  function emptyAgg() {
    return { users_changed: 0, changes: [], needs_review: [], errors: [], total_users: 0, skipped: 0, fci_funds: {} }
  }
  function absorb(agg, r) {
    agg.users_changed += r.users_changed || 0
    agg.skipped += r.skipped || 0
    agg.total_users = r.total_all_users || agg.total_users
    if (agg.changes.length < 2000) agg.changes.push(...(r.changes || []))
    else agg.truncated = true
    if (r.needs_review?.length) agg.needs_review.push(...r.needs_review)
    if (r.errors?.length) agg.errors.push(...r.errors)
    for (const [sym, f] of Object.entries(r.fci_funds_touched || {})) {
      const g = agg.fci_funds[sym] || { count: 0, vcp_min: f.vcp_min, vcp_max: f.vcp_max, max_amt: 0 }
      g.count += f.count || 0
      g.vcp_min = Math.min(g.vcp_min, f.vcp_min)
      g.vcp_max = Math.max(g.vcp_max, f.vcp_max)
      g.max_amt = Math.max(g.max_amt, f.max_amt || 0)
      agg.fci_funds[sym] = g
    }
  }

  async function runChunks(doApply) {
    const agg = emptyAgg()
    let offset = 0, total = 1
    do {
      const r = await api.post(`/admin/backfill-currency?apply=${doApply}&offset=${offset}&limit=${CHUNK}`)
      total = r.total_all_users || total
      absorb(agg, r)
      offset += CHUNK
      setProgress({ done: Math.min(offset, total), total })
    } while (offset < total)
    return agg
  }

  async function simulate() {
    setLoading(true); setPreview(null); setProgress({ done: 0, total: 0 })
    try { setPreview(await runChunks(false)) }
    catch (e) { toast.push('Error al simular: ' + e.message, { type: 'error' }) }
    finally { setLoading(false); setProgress(null) }
  }

  async function apply() {
    if (!preview) return
    if (!await confirmar(`¿Aplicar la corrección de moneda en ${preview.users_changed} cuenta${preview.users_changed === 1 ? '' : 's'}? ` +
                 `Antes: (1) revisá que los fondos FCI tocados sean todos money-market, (2) hacé un backup. ` +
                 `Solo reversible desde backup.`)) return
    setApplying(true); setProgress({ done: 0, total: 0 })
    try {
      const r = await runChunks(true)
      toast.push(`Aplicado: ${r.users_changed} cuenta${r.users_changed === 1 ? '' : 's'} corregidas`, { type: 'success' })
      await simulate()  // re-simular → debería dar 0 (idempotente)
    } catch (e) { toast.push('Error al aplicar: ' + e.message, { type: 'error' }) }
    finally { setApplying(false); setProgress(null) }
  }

  const changes = preview?.changes || []
  const fciFunds = Object.entries(preview?.fci_funds || {}).sort((a, b) => b[1].max_amt - a[1].max_amt)
  const fmt = (n) => Math.round(n || 0).toLocaleString('es-AR')

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle size={16} className="text-amber-500" />
          <h2 className="font-semibold text-ink-0">Corregir moneda — capital negativo gigante</h2>
        </div>
        <button onClick={simulate} disabled={loading || applying}
          className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50">
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {preview ? 'Volver a simular' : 'Simular'}
        </button>
      </div>

      <p className="text-xs text-ink-3 leading-relaxed">
        Corrige las cuentas con <b>capital negativo de millones</b>: pesos que se contaron como dólares (×~1400)
        por FCI money-market mal-etiquetados, retiros sintéticos del seed, y conductos dólar-MEP con bono. Corrige
        las filas guardadas + re-rebuildea. <b>Solo toca cuentas con capital &lt; −50k</b> (una cuenta sana no se
        toca). <b>Simular</b> corre sobre una copia (no toca nada). ⚠️ <b>Antes de aplicar</b>: revisá abajo que los
        <b> fondos FCI tocados</b> sean todos money-market (RFPESOS/DOLINKA/…) — si hay un fondo raro, avisá. Hacé un backup.
      </p>

      {progress && progress.total > 0 && (loading || applying) && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs text-ink-3">
            <span>{applying ? 'Aplicando…' : 'Simulando…'}</span>
            <span className="tabular">{progress.done} / {progress.total} cuentas</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-bg-2 dark:bg-bg-2/40 overflow-hidden">
            <div className="h-full transition-all bg-amber-500" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
          </div>
        </div>
      )}

      {preview && (
        <>
          <div className="grid grid-cols-3 gap-3">
            <ConvCell label="Cuentas a corregir" value={preview.users_changed} hint="quedan sanas → se aplican" />
            <ConvCell label="A revisar (no se aplican)" value={preview.needs_review?.length || 0} hint="siguen en gigante" />
            <ConvCell label="Fondos FCI tocados" value={fciFunds.length} hint="verificar money-market" />
          </div>

          {/* Cuentas que el guard NO aplica: siguen en gigante tras corregir (over/under) */}
          {preview.needs_review?.length > 0 && (
            <div className="border border-rose-500/30 rounded-md bg-rose-500/5 p-3 space-y-1.5">
              <p className="text-[12.5px] font-semibold text-rose-600 dark:text-rose-400">
                ⛔ {preview.needs_review.length} cuenta(s) NO se aplican — siguen en gigante tras corregir (revisar aparte)
              </p>
              <div className="max-h-40 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead><tr className="text-ink-3">
                    <th className="text-left px-1 py-0.5">Usuario</th><th className="text-left px-1">Correcciones</th>
                    <th className="text-left px-1">Peor capital (antes→después)</th>
                  </tr></thead>
                  <tbody>
                    {preview.needs_review.map((c, i) => (
                      <tr key={i} className="border-t border-line/20">
                        <td className="px-1 py-0.5 text-ink-2">#{c.uid}</td>
                        <td className="px-1 text-ink-2 tabular">
                          {[c.corrections.fci && `${c.corrections.fci} FCI`, c.corrections.seed && `${c.corrections.seed} seed`,
                            c.corrections.conduit && `${c.corrections.conduit} cond.`].filter(Boolean).join(' · ')}
                        </td>
                        <td className="px-1 text-ink-1 tabular">{fmt(c.worst_before)} → <span className="text-rose-500">{fmt(c.worst_after)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ⭐ verificación humana del blocker: qué fondos toca la regla FCI */}
          {fciFunds.length > 0 && (
            <div className="border border-amber-500/30 rounded-md bg-amber-500/5 p-3 space-y-1.5">
              <p className="text-[12.5px] font-semibold text-amber-700 dark:text-amber-400">
                ⚠️ Fondos FCI convertidos a ARS — ¿son TODOS money-market peso?
              </p>
              <div className="max-h-40 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead><tr className="text-ink-3">
                    <th className="text-left px-1 py-0.5">Fondo</th><th className="text-right px-1">Filas</th>
                    <th className="text-right px-1">VCP</th><th className="text-right px-1">Monto máx</th>
                  </tr></thead>
                  <tbody>
                    {fciFunds.map(([sym, f], i) => (
                      <tr key={i} className="border-t border-line/20">
                        <td className="px-1 py-0.5 text-ink-1 font-medium">{sym}</td>
                        <td className="px-1 text-right tabular text-ink-2">{f.count}</td>
                        <td className="px-1 text-right tabular text-ink-2">{fmt(f.vcp_min)}–{fmt(f.vcp_max)}</td>
                        <td className="px-1 text-right tabular text-ink-2">{fmt(f.max_amt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {changes.length > 0 ? (
            <div className="max-h-64 overflow-y-auto border border-line/40 rounded-sm bg-bg-1/40">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-line/40 text-ink-3 sticky top-0 bg-bg-2/80 backdrop-blur">
                    <th className="text-left px-2 py-1">Usuario</th>
                    <th className="text-left px-2 py-1">Correcciones</th>
                    <th className="text-left px-2 py-1">Peor capital (antes→después)</th>
                  </tr>
                </thead>
                <tbody>
                  {changes.map((c, i) => (
                    <tr key={i} className="border-b border-line/20">
                      <td className="px-2 py-1 text-ink-2">#{c.uid}</td>
                      <td className="px-2 py-1 text-ink-2 tabular">
                        {[c.corrections.fci && `${c.corrections.fci} FCI`, c.corrections.seed && `${c.corrections.seed} seed`,
                          c.corrections.conduit && `${c.corrections.conduit} cond.`].filter(Boolean).join(' · ')}
                      </td>
                      <td className="px-2 py-1 text-ink-1 tabular">
                        {fmt(c.worst_before)} → <span className="text-emerald-600 dark:text-emerald-400">{fmt(c.worst_after)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.truncated && <p className="text-[11px] text-ink-3 px-2 py-1">… lista truncada; los totales de arriba son completos.</p>}
            </div>
          ) : (
            <p className="text-xs text-ink-3">No hay cuentas para corregir — ninguna con capital negativo gigante afectada. ✅</p>
          )}

          {preview.errors?.length > 0 && (
            <p className="text-xs text-rose-500">{preview.errors.length} cuenta(s) con error (se saltean): {preview.errors.slice(0, 5).map(e => `#${e.uid}`).join(', ')}</p>
          )}

          {preview.users_changed > 0 && (
            <button onClick={apply} disabled={applying || loading}
              className="flex items-center gap-1.5 text-sm px-4 py-2 rounded-md bg-amber-500 text-white hover:bg-amber-500/90 disabled:opacity-50">
              <Check size={14} className={applying ? 'animate-pulse' : ''} />
              {applying ? 'Aplicando…' : `Aplicar a ${preview.users_changed} cuenta${preview.users_changed === 1 ? '' : 's'}`}
            </button>
          )}
        </>
      )}
    </div>
  )
}

// ─── RepairUserPanel — reparar histórico de un usuario (snapshots contaminados) ──
function RepairUserPanel({ toast }) {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)

  async function repair() {
    const e = email.trim()
    if (!e) return
    if (!await confirmar(`¿Reparar el histórico de ${e}? Borra y regenera sus snapshots (no toca posiciones ni cash).`)) return
    setBusy(true); setResult(null)
    try {
      const r = await api.post('/admin/repair-user-history', { email: e })
      setResult(r)
      toast.push(`Histórico reparado: ${r.snapshots_before} → ${r.snapshots_after} snapshots`, { type: 'success' })
    } catch (ex) {
      toast.push('Error: ' + (ex.message || 'no se pudo reparar'), { type: 'error' })
    } finally { setBusy(false) }
  }

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center gap-2">
        <RotateCcw size={16} className="text-rendi-warn" />
        <h2 className="font-semibold text-ink-0">Reparar histórico de un usuario</h2>
      </div>
      <p className="text-xs text-ink-3 leading-relaxed">
        Para una cuenta cuyos <b>% de 30 días / anual / mes están rotos</b> (ej: +5941%) por snapshots viejos
        contaminados de un ciclo import → revertir → reimportar. Recalcula sus monthly_entries (mata el drift),
        borra los snapshots contaminados y los regenera limpios. <b>No toca posiciones ni cash.</b> Para la
        curva a valor de mercado, después corré "Valuación histórica" (MTM).
      </p>
      <div className="flex items-center gap-2">
        <input
          type="email" value={email} onChange={(ev) => setEmail(ev.target.value)}
          placeholder="email del usuario" disabled={busy}
          className="flex-1 text-sm px-3 py-2 rounded-md bg-bg-2 dark:bg-bg-1 border border-line/60 text-ink-0 placeholder:text-ink-3"
        />
        <button
          onClick={repair} disabled={busy || !email.trim()}
          className="flex items-center gap-1 text-xs px-3 py-2 rounded-md bg-rendi-warn/15 text-rendi-warn hover:bg-rendi-warn/25 disabled:opacity-50 flex-shrink-0"
        >
          <RotateCcw size={13} className={busy ? 'animate-spin' : ''} /> Reparar
        </button>
      </div>
      {result && (
        <div className="text-xs text-ink-2 bg-bg-1/40 border border-line/40 rounded-md px-3 py-2">
          ✅ <b>{result.email}</b>: snapshots {result.snapshots_before} → {result.snapshots_after}
          {result.corrupt_removed > 0 && ` · ${result.corrupt_removed} corruptos eliminados`}
          {result.netdep_updated > 0 && ` · ${result.netdep_updated} net_deposited corregidos`}
        </div>
      )}
    </div>
  )
}

// ─── ResetUserPanel — dejar la cuenta de UN usuario en cero, por email ───────
// Nació cuando el botón "Empezar de cero" del propio usuario estaba pausado
// (13/08 → pasaje a Postgres): la base era SQLite, de UN SOLO ESCRITOR, y un
// borrado masivo en hora pico dejaba a TODOS con "database is locked". Sigue
// sirviendo por el alcance —borra también alertas, credenciales y prefs— y porque
// antes de borrar se MIDE cuántas filas son.
function ResetUserPanel({ toast }) {
  const [email, setEmail] = useState('')
  const [confirmar, setConfirmar] = useState('')
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [prog, setProg] = useState(null)
  const timer = useRef(null)

  useEffect(() => () => clearInterval(timer.current), [])

  async function verPreview() {
    const e = email.trim()
    if (!e) return
    setBusy(true); setPreview(null); setProg(null); setConfirmar('')
    try {
      setPreview(await api.get(`/admin/reset-user/preview?email=${encodeURIComponent(e)}`))
    } catch (ex) {
      toast.push('Error: ' + (ex.message || 'no se pudo consultar'), { type: 'error' })
    } finally { setBusy(false) }
  }

  function seguirProgreso(userId) {
    clearInterval(timer.current)
    timer.current = setInterval(async () => {
      try {
        const st = await api.get(`/admin/reset-user/status?user_id=${userId}`)
        setProg(st)
        if (st.estado !== 'corriendo') {
          clearInterval(timer.current)
          setBusy(false)
          if (st.estado === 'listo') toast.push('Cuenta reseteada a cero', { type: 'success' })
          else toast.push('El reset se cortó: ' + (st.error || ''), { type: 'error' })
        }
      } catch { /* un poll que falla no rompe nada: el siguiente reintenta */ }
    }, 700)
  }

  async function resetear() {
    const e = email.trim()
    if (!preview || confirmar.trim().toLowerCase() !== e.toLowerCase()) return
    if (!await confirmar(`ÚLTIMA CONFIRMACIÓN\n\nVas a borrar ${preview.total_filas.toLocaleString('es-AR')} filas de ${preview.usuario.email}.\n\nNO se puede deshacer. Su login y su plan pago NO se tocan.`)) return
    setBusy(true); setProg({ estado: 'corriendo', pct: 0 })
    try {
      const r = await api.post('/admin/reset-user', { email: e, confirmar_email: confirmar.trim() })
      seguirProgreso(r.user_id)
    } catch (ex) {
      setBusy(false); setProg(null)
      toast.push('Error: ' + (ex.message || 'no se pudo resetear'), { type: 'error' })
    }
  }

  const puedeBorrar = preview && confirmar.trim().toLowerCase() === email.trim().toLowerCase()

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center gap-2">
        <Trash2 size={16} className="text-rose-500" />
        <h2 className="font-semibold text-ink-0">Dejar una cuenta en cero</h2>
      </div>
      <p className="text-xs text-ink-3 leading-relaxed">
        Para un usuario con datos arrastrados que no se van borrando el bróker. Le borra
        <b> cartera, operaciones, importaciones, historial del gráfico, alertas, seguidos,
        credenciales de brokers y preferencias</b>: queda como el día que se registró.
        <b className="text-ink-2"> Conserva el login y el plan pago</b> (no se le corta el acceso ni
        hay que volver a cobrarle). <b className="text-rose-500">No se puede deshacer</b> — si la
        cuenta es grande, hacé antes el "Backup manual (S3)" de arriba. Va por tandas y con freno,
        para no trabar la app a los demás; aun así, en una cuenta grande conviene una hora tranquila.
        Antes de tocar nada, primero probá "Reparar histórico" — si el problema es el aportado del
        gráfico, eso lo arregla sin borrarle la cartera.
      </p>

      <div className="flex items-center gap-2">
        <input
          type="email" value={email} onChange={(ev) => { setEmail(ev.target.value); setPreview(null); setProg(null) }}
          placeholder="email del usuario" disabled={busy}
          className="flex-1 text-sm px-3 py-2 rounded bg-bg-2 dark:bg-bg-1 border border-line/60 text-ink-0 placeholder:text-ink-3"
        />
        <button
          onClick={verPreview} disabled={busy || !email.trim()}
          className="flex items-center gap-1 text-xs px-3 py-2 rounded bg-bg-2 dark:bg-bg-1 border border-line/60 text-ink-1 hover:bg-line/30 disabled:opacity-50 flex-shrink-0"
        >
          <Search size={13} className={busy && !prog ? 'animate-pulse' : ''} /> Ver qué se va a borrar
        </button>
      </div>

      {preview && (
        <div className="space-y-3 text-xs">
          <div className="bg-bg-1/40 border border-line/40 rounded px-3 py-2 text-ink-2">
            <b className="text-ink-0">{preview.usuario.email}</b>
            {preview.usuario.name ? ` · ${preview.usuario.name}` : ''} · #{preview.usuario.id} ·
            plan <b>{PLAN_LABEL[preview.usuario.tier] || preview.usuario.tier || 'Free'}</b> ·
            alta {(preview.usuario.created_at || '').slice(0, 10)} ·
            último ingreso {(preview.usuario.last_login_at || '—').slice(0, 10)}
          </div>

          {preview.avisos?.length > 0 && (
            <ul className="space-y-1">
              {preview.avisos.map((a, i) => (
                <li key={i} className="flex items-start gap-1.5 text-amber-600 dark:text-amber-400">
                  <AlertTriangle size={12} className="mt-0.5 flex-shrink-0" /> <span>{a}</span>
                </li>
              ))}
            </ul>
          )}

          <div>
            <p className="text-ink-2 mb-1">
              Se borran <b className="tabular text-rose-500">{preview.total_filas.toLocaleString('es-AR')}</b> filas
              {preview.total_filas === 0 && ' — esta cuenta ya está vacía.'}
            </p>
            <div className="flex flex-wrap gap-1">
              {preview.filas.map((f) => (
                <span key={f.tabla} className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-600 dark:text-rose-400">
                  {f.tabla} <b className="tabular">{f.filas.toLocaleString('es-AR')}</b>
                </span>
              ))}
            </div>
          </div>

          <p className="text-ink-3">
            Sobreviven: suscripciones <b className="tabular">{preview.protegido.suscripciones}</b> ·
            crédito <b className="tabular">{preview.protegido.credit_ledger}</b> ·
            notificaciones <b className="tabular">{preview.protegido.push_subscriptions}</b> ·
            días de uso de IA <b className="tabular">{preview.protegido.uso_ia_dias}</b> · y el login.
          </p>

          {preview.tablas_ausentes?.length > 0 && (
            <p className="text-amber-600 dark:text-amber-400">
              No pude contar: {preview.tablas_ausentes.join(', ')} (se saltean al borrar).
            </p>
          )}

          {preview.total_filas > 0 && !prog && (
            <div className="border-t border-line/40 pt-3 space-y-2">
              <p className="text-ink-2">Para confirmar, escribí el email otra vez:</p>
              <div className="flex items-center gap-2">
                <input
                  type="email" value={confirmar} onChange={(ev) => setConfirmar(ev.target.value)}
                  placeholder={preview.usuario.email} disabled={busy}
                  className="flex-1 text-sm px-3 py-2 rounded bg-bg-2 dark:bg-bg-1 border border-line/60 text-ink-0 placeholder:text-ink-3"
                />
                <button
                  onClick={resetear} disabled={busy || !puedeBorrar}
                  className="flex items-center gap-1 text-xs px-3 py-2 rounded bg-rose-500 text-white hover:bg-rose-500/90 disabled:opacity-40 flex-shrink-0"
                >
                  <Trash2 size={13} /> Dejar en cero
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {prog && (
        <div className="space-y-2 text-xs">
          <div className="h-1.5 rounded-full bg-line/40 overflow-hidden">
            <div className="h-full bg-rose-500 transition-all" style={{ width: `${prog.pct || 0}%` }} />
          </div>
          <p className="text-ink-2">
            {prog.estado === 'corriendo' && (
              <>Borrando{prog.tabla ? ` ${prog.tabla}` : ''}… <b className="tabular">{(prog.hechas || 0).toLocaleString('es-AR')}</b> de <b className="tabular">{(prog.total || 0).toLocaleString('es-AR')}</b> filas ({prog.pct || 0}%)</>
            )}
            {prog.estado === 'listo' && (
              <>✅ Listo. La cuenta quedó en cero — el usuario puede entrar con su misma contraseña y empezar de nuevo.</>
            )}
            {prog.estado === 'error' && <span className="text-rose-500">{prog.error}</span>}
          </p>
          {prog.estado === 'listo' && prog.cleared && (
            <div className="flex flex-wrap gap-1">
              {Object.entries(prog.cleared).map(([t, n]) => (
                <span key={t} className="px-1.5 py-0.5 rounded bg-bg-1/60 border border-line/40 text-ink-3">
                  {t} <b className="tabular">{Number(n).toLocaleString('es-AR')}</b>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ─── MassRepairPanel — reparar snapshots contaminados de TODOS los usuarios ──
function MassRepairPanel({ toast }) {
  const CHUNK = 50
  const [preview, setPreview] = useState(null)
  const [loading, setLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [progress, setProgress] = useState(null)

  async function runChunks(doApply) {
    let offset = 0, total = 1
    const agg = { users_changed: 0, snapshots_removed: 0, errors: [], total_users: 0 }
    do {
      const r = await api.post(`/admin/repair-snapshots-all?apply=${doApply}&offset=${offset}&limit=${CHUNK}`)
      total = r.total_all_users || 0
      agg.users_changed += r.users_changed || 0
      agg.snapshots_removed += r.snapshots_removed || 0
      agg.total_users = total
      if (r.errors?.length) agg.errors.push(...r.errors)
      offset += CHUNK
      setProgress({ done: Math.min(offset, total), total })
    } while (offset < total)
    return agg
  }

  async function simulate() {
    setLoading(true); setPreview(null); setProgress({ done: 0, total: 0 })
    try { setPreview(await runChunks(false)) }
    catch (e) { toast.push('Error al simular: ' + e.message, { type: 'error' }) }
    finally { setLoading(false); setProgress(null) }
  }

  async function apply() {
    if (!preview) return
    if (!await confirmar(`¿Reparar snapshots de ${preview.users_changed} cuenta${preview.users_changed === 1 ? '' : 's'}? ` +
                 `Borra solo los contaminados (los diarios legítimos quedan). Hacé un backup antes.`)) return
    setApplying(true); setProgress({ done: 0, total: 0 })
    try {
      const r = await runChunks(true)
      toast.push(`Reparado: ${r.users_changed} cuentas · ${r.snapshots_removed} snapshots contaminados eliminados`, { type: 'success' })
      await simulate()  // re-simular → debería dar 0 (idempotente)
    } catch (e) { toast.push('Error al aplicar: ' + e.message, { type: 'error' }) }
    finally { setApplying(false); setProgress(null) }
  }

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <RotateCcw size={16} className="text-rendi-warn" />
          <h2 className="font-semibold text-ink-0">Reparar snapshots de TODOS los usuarios</h2>
        </div>
        <button onClick={simulate} disabled={loading || applying}
          className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md bg-bg-2 dark:bg-bg-2/40 text-ink-2 hover:text-ink-0 disabled:opacity-50">
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> {preview ? 'Volver a simular' : 'Simular'}
        </button>
      </div>
      <p className="text-xs text-ink-3 leading-relaxed">
        El mismo repair que el de un usuario pero a <b>escala</b> — para que los % rotos (30d / anual / mes) se
        arreglen para todos sin que nadie tenga que escribir. Recalcula monthly, regenera los snapshots de fin de
        mes y borra <b>solo los contaminados</b> (V-shapes + outliers de trayectoria); los diarios legítimos
        quedan. <b>Simular</b> corre sobre una copia (no toca nada); recién <b>Aplicar</b> modifica. Para la curva
        a valor de mercado, después corré "Valuación histórica" (MTM). Hacé un backup antes.
      </p>
      {progress && progress.total > 0 && (loading || applying) && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs text-ink-3">
            <span>{applying ? 'Aplicando…' : 'Simulando…'}</span>
            <span className="tabular">{progress.done} / {progress.total} cuentas</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-bg-2 dark:bg-bg-2/40 overflow-hidden">
            <div className="h-full bg-rendi-warn transition-all" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
          </div>
        </div>
      )}
      {preview && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <ConvCell label="Cuentas a reparar" value={preview.users_changed} hint={`de ${preview.total_users}`} />
            <ConvCell label="Snapshots contaminados" value={preview.snapshots_removed} hint="se eliminan" />
          </div>
          {preview.errors?.length > 0 && (
            <div className="text-xs text-rendi-neg">{preview.errors.length} errores (ver logs del server)</div>
          )}
          <button onClick={apply} disabled={applying || loading || !preview.users_changed}
            className="w-full text-sm px-3 py-2 rounded-md bg-rendi-warn/15 text-rendi-warn hover:bg-rendi-warn/25 disabled:opacity-50">
            {applying ? 'Aplicando…' : `Aplicar a ${preview.users_changed} cuenta${preview.users_changed === 1 ? '' : 's'}`}
          </button>
        </>
      )}
    </div>
  )
}

function ConversionPanel({ data }) {
  if (!data) {
    return (
      <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5">
        <div className="flex items-center gap-2 mb-2">
          <Sparkles size={16} className="text-data-violet" />
          <h2 className="font-semibold text-ink-0">Conversión Pro</h2>
        </div>
        <p className="text-sm text-ink-3">Sin data — todavía no hay events registrados.</p>
      </div>
    )
  }

  const totalBlocked = data.totals?.feature_blocked_clicked || 0
  const totalCta = data.totals?.upgrade_modal_cta_clicked || 0
  const totalHero = data.totals?.plan_hero_upgrade_clicked || 0
  const totalPromo = data.totals?.upgrade_promo_clicked || 0
  const totalEvents = Object.values(data.totals || {}).reduce((s, n) => s + n, 0)

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5 space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Sparkles size={16} className="text-data-violet" />
          <h2 className="font-semibold text-ink-0">Conversión Pro</h2>
        </div>
        <span className="text-[12.5px] text-ink-2 font-medium">
          {totalEvents} eventos totales · {data.last_30d_total} en 30 días
        </span>
      </div>

      {/* KPI strip de paywall events */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <ConvCell label="Bloqueos clicked"      value={totalBlocked} hint="LockedSection CTAs" />
        <ConvCell label="Upgrade modal CTA"     value={totalCta}     hint="Modal de upgrade" />
        <ConvCell label="Plan hero CTA"         value={totalHero}    hint="Banner en Config" />
        <ConvCell label="Drawer 429 CTA"        value={totalPromo}   hint="Cap semanal IA" />
      </div>

      {/* Por feature — qué bloqueo convierte más */}
      {data.by_feature?.length > 0 && (
        <div>
          <div className="flex items-center gap-2 mb-2">
            <TrendingUp size={13} className="text-ink-3" />
            <h3 className="text-sm font-medium text-ink-0">Por feature</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line/50 text-xs text-ink-3 font-medium">
                  <th className="text-left px-2 py-1.5">Feature</th>
                  <th className="text-right px-2 py-1.5">Clicks</th>
                  <th className="text-right px-2 py-1.5">Users únicos</th>
                </tr>
              </thead>
              <tbody>
                {data.by_feature.map(f => (
                  <tr key={f.feature_id} className="border-b border-line/30 hover:bg-bg-2/30">
                    <td className="px-2 py-1.5 font-mono text-xs text-ink-1">{f.feature_id}</td>
                    <td className="px-2 py-1.5 text-right tabular text-ink-0 font-medium">{f.clicks}</td>
                    <td className="px-2 py-1.5 text-right tabular text-ink-2">{f.users}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Por source — qué pantalla genera más intent */}
      {data.by_source?.length > 0 && (
        <div>
          <div className="flex items-center gap-2 mb-2">
            <Activity size={13} className="text-ink-3" />
            <h3 className="text-sm font-medium text-ink-0">Por pantalla</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line/50 text-xs text-ink-3 font-medium">
                  <th className="text-left px-2 py-1.5">Source</th>
                  <th className="text-right px-2 py-1.5">Clicks</th>
                  <th className="text-right px-2 py-1.5">Users únicos</th>
                </tr>
              </thead>
              <tbody>
                {data.by_source.map(s => (
                  <tr key={s.source} className="border-b border-line/30 hover:bg-bg-2/30">
                    <td className="px-2 py-1.5 font-mono text-xs text-ink-1">{s.source}</td>
                    <td className="px-2 py-1.5 text-right tabular text-ink-0 font-medium">{s.clicks}</td>
                    <td className="px-2 py-1.5 text-right tabular text-ink-2">{s.users}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Recent feed — debug útil para validar que los events llegan */}
      {data.recent?.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer text-xs text-ink-3 hover:text-ink-0 select-none">
            Ver últimos {data.recent.length} eventos (debug)
          </summary>
          <div className="mt-2 max-h-64 overflow-y-auto border border-line/40 rounded-sm bg-bg-1/40">
            <table className="w-full text-xs font-mono">
              <thead>
                <tr className="border-b border-line/40 text-ink-3 sticky top-0 bg-bg-2/80 backdrop-blur">
                  <th className="text-left px-2 py-1">Fecha</th>
                  <th className="text-left px-2 py-1">User</th>
                  <th className="text-left px-2 py-1">Tier</th>
                  <th className="text-left px-2 py-1">Event</th>
                  <th className="text-left px-2 py-1">Feature</th>
                  <th className="text-left px-2 py-1">Source</th>
                </tr>
              </thead>
              <tbody>
                {data.recent.map((e, i) => (
                  <tr key={i} className="border-b border-line/20">
                    <td className="px-2 py-1 text-ink-3">{e.created_at?.slice(5, 16)}</td>
                    <td className="px-2 py-1 text-ink-2">{e.user_id}</td>
                    <td className="px-2 py-1 text-ink-2">{e.tier}</td>
                    <td className="px-2 py-1 text-ink-1">{e.event_name?.replace('_clicked', '')}</td>
                    <td className="px-2 py-1 text-ink-2">{e.feature_id || '—'}</td>
                    <td className="px-2 py-1 text-ink-3">{e.source || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      <p className="text-[11px] text-ink-3 pt-1 border-t border-line/30">
        Telemetría auto-trackeada desde frontend → POST /api/plan/track. {data.distinct_free_users_with_intent} usuarios Free
        únicos han mostrado intent de upgrade.
      </p>
    </div>
  )
}

function ConvCell({ label, value, hint }) {
  return (
    <div className="border border-line/40 rounded-sm bg-bg-1/40 px-3 py-2.5">
      <div className="text-[12.5px] text-ink-2 leading-none font-medium">{label}</div>
      <div className="mt-1.5 text-xl font-medium tabular num leading-none text-ink-0">{value}</div>
      <div className="text-[10px] text-ink-3 mt-1 truncate">{hint}</div>
    </div>
  )
}


// ─── Embudo del free trial ────────────────────────────────────────────────
// Responde, en orden: ¿lo activan? ¿usan la app? ¿pagan? Un trial sin uso no
// falló al convertir — falló antes, y ahí el problema es el onboarding, no el
// precio. Por eso los pasos intermedios están a la vista y no solo la tasa.
function TrialFunnelPanel({ data }) {
  if (!data) return null
  const {
    activados, en_curso: enCurso, terminados, importaron, usaron_ia: usaronIa,
    convirtieron, pct_importaron: pctImp, pct_usaron_ia: pctIa,
    pct_conversion: pctConv, decidieron, cuando_pagan: cuando,
    enabled, monthly_cap: cap, activados_este_mes: esteMes, days,
    pro_upsell: upsell,
  } = data

  const paso = (label, n, pct, nota) => (
    <div className="flex items-baseline gap-3 py-1.5">
      <span className="text-sm text-ink-1 flex-1">{label}</span>
      <span className="text-sm font-medium text-ink-0 tabular-nums">{n ?? 0}</span>
      <span className="text-xs text-ink-3 tabular-nums w-14 text-right">
        {pct != null ? `${pctTxt(pct)}` : '—'}
      </span>
      {nota && <span className="text-[11px] text-ink-3">{nota}</span>}
    </div>
  )

  return (
    <section className="bg-bg-1 border border-line rounded-lg p-5 mb-5">
      <div className="flex items-center justify-between mb-1 flex-wrap gap-2">
        <h2 className="text-sm font-semibold text-ink-0">Free trial · últimos {days} días</h2>
        <span className={`text-[11px] px-2 py-0.5 rounded-sm ${enabled ? 'bg-rendi-pos/15 text-rendi-pos' : 'bg-rendi-warn/15 text-rendi-warn'}`}>
          {enabled ? 'activo' : 'apagado'}
          {cap ? ` · ${esteMes}/${cap} este mes` : ''}
        </span>
      </div>
      <p className="text-xs text-ink-3 mb-3">
        {enCurso} arrancaron y no vencieron · {terminados} terminados
      </p>

      {/* La lista de quiénes están probando AHORA vivía acá, con su etapa y
          los días que le quedan. Se fue a /admin/pruebas, que la muestra con
          todo lo que hace falta para actuar (qué cargó, cuándo entró, si
          avanza). Dos listas de la misma gente en la misma pantalla es una
          sola cosa que mantener por duplicado y dos números que un día se
          separan. El embudo vuelve a ser sólo el embudo. */}

      <div className="divide-y divide-line/60">
        {paso('Activaron la prueba', activados, null)}
        {paso('…y después importaron', importaron, pctImp, 'la app con datos adentro')}
        {paso('…y usaron la IA', usaronIa, pctIa)}
        {paso('…y se suscribieron', convirtieron, null)}
      </div>

      <div className="mt-3 pt-3 border-t border-line flex items-baseline gap-2 flex-wrap">
        <span className="text-sm text-ink-2">Conversión sobre los que ya decidieron:</span>
        <span className="text-lg font-semibold text-ink-0 tabular-nums">
          {pctConv != null ? `${pctTxt(pctConv)}` : '—'}
        </span>
        <span className="text-[11px] text-ink-3">
          ({decidieron ?? 0} decidieron: se les venció sin pagar, o pagaron)
        </span>
      </div>

      {cuando && (convirtieron > 0) && (
        <p className="text-xs text-ink-3 mt-2">
          Pagan: {cuando.durante_pro} en la semana de Pro · {cuando.durante_plus} en los días de Plus
          · {cuando.despues} después de que terminó.
        </p>
      )}

      {/* ⭐ La prueba de Pro sobre un plan PAGO. Va en su propio bloque y no
          sumada arriba: son preguntas distintas. En el trial la conversión es
          "¿pasó a pagar algo?"; acá el que prueba YA PAGA, así que la pregunta
          es "¿subió de Plus a Pro?". Antes de esto, quien la activaba no
          figuraba en NINGÚN lado del panel — el embudo se alimenta de
          trial_started_at y este mecanismo ni lo escribe. */}
      {/* SIEMPRE visible, aunque esté en cero. Esconderlo cuando no hay nadie
          hacía que "no lo usó nadie" y "está roto" se vieran EXACTAMENTE igual
          — y con un mecanismo nuevo, lo primero que uno quiere saber es cuál de
          las dos es. Si el bloque no aparece, el backend es viejo (no manda
          pro_upsell) y eso también es un dato. */}
      {upsell ? (
        <div className="mt-4 pt-3 border-t border-line">
          <div className="flex items-baseline gap-2 flex-wrap mb-2">
            <h3 className="text-sm font-medium text-ink-1">Probando Pro sobre su plan</h3>
            <span className="text-[11px] text-ink-3">
              el que ya paga Plus, {upsell.dias_prueba || 7} días de Pro sin dejar su plan
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <ConvCell label="La tienen activa" value={upsell.activos} hint="ahora mismo" />
            <ConvCell label="La activaron" value={upsell.activaron} hint={`últimos ${days} días`} />
            <ConvCell label="Terminaron" value={upsell.terminados} hint="ya decidieron" />
            <ConvCell
              label="Subieron a Pro"
              value={upsell.subieron_a_pro}
              hint={upsell.pct_upgrade != null ? `${pctTxt(upsell.pct_upgrade)} de los cerrados` : 'sobre los cerrados'}
            />
          </div>

          {upsell.usuarios?.length > 0 && (
            <div className="mt-2.5 max-h-40 overflow-auto divide-y divide-line/40">
              {upsell.usuarios.map(u => (
                <div key={u.id} className="py-1.5 flex items-baseline justify-between gap-3 text-[11px]">
                  <span className="text-ink-2 truncate flex-1">{u.email}</span>
                  <span className="px-1.5 py-0.5 rounded-sm font-mono text-[9px] tracking-caps bg-data-cyan/15 text-data-cyan">
                    {(u.plan || 'plus').toUpperCase()}
                  </span>
                  <span className="text-ink-3 tabular-nums w-20 text-right">
                    {u.days_left === 1 ? 'último día' : `${u.days_left} días`}
                  </span>
                </div>
              ))}
            </div>
          )}

          {upsell.activos === 0 && upsell.activaron === 0 && (
            <p className="text-[11px] text-ink-3 mt-2">
              Todavía no la activó nadie. El número se actualiza solo cuando alguien
              con plan pago aprieta “Probá Pro” en /planes.
            </p>
          )}
        </div>
      ) : (
        // El backend no manda `pro_upsell`: o la versión que está corriendo es
        // anterior a esta métrica, o la migración de las columnas no llegó a
        // aplicarse. Decirlo es mucho más útil que no mostrar nada, que es lo
        // que hacía antes y volvía indistinguible "nadie la usó" de "está roto".
        <p className="text-[11px] text-ink-3 mt-4 pt-3 border-t border-line">
          La prueba de Pro sobre un plan pago no está reportando. El backend que está
          corriendo no manda esa métrica — revisá que el último deploy haya levantado.
        </p>
      )}
    </section>
  )
}

// ─── Pruebas: el resumen chico ─────────────────────────────────────────────
// El detalle vive en /admin/pruebas, que es una tabla con una fila por
// persona. Acá quedan sólo los cuatro números que se miran de paso y el link,
// porque un panel de admin que tiene TODO arriba no se lee: se scrollea.
function PruebasResumen({ data }) {
  // Tres estados distintos, y confundirlos ya costó caro: TODAVÍA NO LLEGÓ,
  // NO PUDO, y llegó vacío. El panel se pide aparte de la página justamente
  // para que el primero no congele nada, así que tiene que poder mostrarse.
  if (!data) {
    return (
      <section className="bg-bg-1 border border-line rounded-lg p-5 mb-5">
        <h2 className="text-sm font-semibold text-ink-0 mb-1">Pruebas</h2>
        <p className="text-[11px] text-ink-3">Buscando…</p>
      </section>
    )
  }
  if (!data.resumen) {
    return (
      <section className="bg-bg-1 border border-line rounded-lg p-5 mb-5">
        <h2 className="text-sm font-semibold text-ink-0 mb-1">Pruebas</h2>
        <p className="text-[11px] text-rendi-warn">
          No se pudo traer el seguimiento de pruebas{data.error ? `: ${data.error}` : ''}.
          El resto del panel está bien — esto sólo afecta a este bloque.
        </p>
      </section>
    )
  }
  const r = data.resumen
  return (
    <section className="bg-bg-1 border border-line rounded-lg p-5 mb-5">
      <div className="flex items-baseline justify-between gap-2 flex-wrap mb-3">
        <h2 className="text-sm font-semibold text-ink-0">
          Pruebas <span className="text-ink-3 font-normal">· últimos {data.days} días</span>
        </h2>
        <Link to="/admin/pruebas" className="text-xs text-data-violet hover:underline">
          Ver todas ({r.total}) →
        </Link>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <ConvCell label="En curso" value={r.en_curso}
                  hint={`${r.en_pro} en Pro · ${r.en_plus} en Plus`} />
        <ConvCell label={`Se terminan en ≤${r.dias_aviso} días`} value={r.por_terminar}
                  hint={r.por_terminar ? 'les queda poco para decidir' : 'ninguna por ahora'} />
        <ConvCell label="Tasa de uso" value={pctTxt(r.tasa_uso)}
                  hint={`${r.con_datos} de ${r.total} cargaron datos`} />
        <ConvCell label="Conversión" value={pctTxt(r.tasa_conversion)}
                  hint={`${r.convirtieron} de ${r.decidieron} que ya decidieron`} />
      </div>

      {r.sin_datos > 0 && (
        <p className="text-[11px] text-rendi-neg mt-3">
          {r.sin_datos} {r.sin_datos === 1 ? 'está probando' : 'están probando'} una app vacía:
          nunca llegaron a cargar nada.
        </p>
      )}
    </section>
  )
}

// ─── Fin del beta: activarle la prueba a todos ─────────────────────────────
// Herramienta de UNA SOLA VEZ para el 1/11/2026. Dos pasos a propósito: «Ver
// qué haría» no escribe nada, y recién con el segundo botón se aplica.
//
// ⚠️ «Activar» contesta al instante pero NO terminó: son ~1.300 mails de
// bienvenida, entre 7 y 22 minutos (medido). Por eso después hay que mirar el
// avance con la misma vista previa — cuando `les_arranca_la_prueba` da 0, no
// queda nadie. La herramienta es idempotente: re-aplicar es seguro y nadie
// recibe 20 días dos veces.
function FinDelBeta() {
  const [previo, setPrevio] = useState(null)
  const [lanzado, setLanzado] = useState(false)
  const [busy, setBusy] = useState(false)
  // ⭐ Por tandas, y el motivo es de REPUTACIÓN, no técnico: un dominio que manda
  // un puñado de mails por día y de golpe manda 1.300 en 13 minutos es señal de
  // spam para Gmail y Outlook, por buena que sea la autenticación. Y de paso
  // reparte el muro del día 21, que si no le cae a 1.300 la misma mañana.
  const [tanda, setTanda] = useState(300)
  const toast = useToast()

  async function ver() {
    setBusy(true)
    try {
      setPrevio(await api.post(`/admin/billing/fin-del-beta?limite=${tanda}`))
    } catch (e) {
      toast.push('Error: ' + (e.message || ''), { type: 'error' })
    } finally { setBusy(false) }
  }

  async function activar() {
    setBusy(true)
    try {
      await api.post(`/admin/billing/fin-del-beta?apply=1&limite=${tanda}`)
      setLanzado(true)
      toast.push('Arrancó. Los mails tardan entre 7 y 22 minutos — mirá el avance.',
                 { type: 'success' })
    } catch (e) {
      toast.push('Error: ' + (e.message || ''), { type: 'error' })
    } finally { setBusy(false) }
  }

  const s = previo?.salteados || {}
  const fallaron = previo?.fallaron || []
  const pendientes = (previo?.les_arranca_la_prueba || 0)
    + (previo?.marca_sin_prueba_por_tener_plan || 0)

  return (
    <div className="bg-bg-2/60 border border-line/80 dark:border-line/50 rounded-xl p-5">
      <div className="flex items-start gap-2 mb-1">
        <Gift size={16} className="text-data-violet mt-0.5 flex-shrink-0" />
        <div>
          <h3 className="text-sm font-semibold text-ink-0">
            Fin del beta · activar la prueba a todos
          </h3>
          <p className="text-xs text-ink-2 mt-0.5">
            Les arranca la prueba de {previo?.dias_de_prueba ?? 20} días a los usuarios
            del beta y los deja con plan requerido. A quien hoy tiene plan (paga, regalo,
            asesor) no le arranca la prueba pero sí lo deja con plan requerido: sigue
            igual hasta que se le termine. No toca al admin ni a los clientes de asesores.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 mt-3 flex-wrap">
        <select
          value={tanda} onChange={e => { setTanda(Number(e.target.value)); setPrevio(null) }}
          className="px-2 py-1.5 rounded-lg border border-line bg-bg-1 text-ink-2 text-xs"
        >
          <option value={300}>de a 300 (recomendado)</option>
          <option value={500}>de a 500</option>
          <option value={5000}>todos de una</option>
        </select>
        <button
          onClick={ver} disabled={busy}
          className="px-3 py-1.5 rounded-lg border border-line text-ink-1 text-xs hover:bg-bg-2 disabled:opacity-50"
        >
          {busy ? 'Mirando…' : (lanzado ? 'Ver avance' : 'Ver qué haría')}
        </button>
        {/* Cuenta también a los que sólo se marcan (tienen plan hoy): sin
            ellos, con 0 pruebas para arrancar el botón no aparecía y no había
            forma de marcarlos desde acá. */}
        {previo && !lanzado && pendientes > 0 && fallaron.length === 0 && (
          <button
            onClick={activar} disabled={busy}
            className="px-3 py-1.5 rounded-lg bg-data-violet/15 border border-data-violet/40 text-data-violet text-xs font-medium hover:bg-data-violet/25 disabled:opacity-50"
          >
            Activar a {pendientes} persona(s)
          </button>
        )}
      </div>

      {lanzado && (
        <p className="mt-3 text-xs text-rendi-pos">
          Arrancó en segundo plano. Apretá «Ver avance»: cuando «les arranca la prueba»
          dé 0, no queda nadie.
        </p>
      )}

      {previo && (
        <div className="mt-3 text-xs space-y-1">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1 text-ink-2">
            <span>Les arranca la prueba
              <b className="text-ink-0 tabular ml-1">{previo.les_arranca_la_prueba}</b></span>
            <span>Sin verificar el mail
              <b className="text-ink-0 tabular ml-1">{previo.marca_sin_prueba_por_no_verificar}</b></span>
            <span>Ya tenían la marca
              <b className="text-ink-0 tabular ml-1">{s.ya_tenia_la_marca ?? 0}</b></span>
            <span>Pagan (marca sin prueba)
              <b className="text-ink-0 tabular ml-1">{s.paga ?? 0}</b></span>
            <span>Ya tienen plan (marca sin prueba)
              <b className="text-ink-0 tabular ml-1">{s.no_es_free ?? 0}</b></span>
            <span>Clientes de asesor
              <b className="text-ink-0 tabular ml-1">{s.cliente_de_asesor ?? 0}</b></span>
          </div>
          {/* 🔴 Si algo falló, NO se aplica: una prueba que no arrancó deja a esa
              persona con el muro puesto el día 1. El botón de activar desaparece. */}
          {previo.quedan_para_la_proxima_tanda && (
            <p className="text-rendi-warn mt-2">
              La tanda cortó la lista: quedan más para la próxima vuelta.
            </p>
          )}
          {fallaron.length > 0 ? (
            <p className="text-rendi-neg mt-2">
              🔴 {fallaron.length} fallaron — no apliques y avisá. Motivos:{' '}
              {[...new Set(fallaron.map(f => f.motivo))].join(', ')}
            </p>
          ) : (
            <p className="text-ink-3 mt-2">Ninguna falló.</p>
          )}
        </div>
      )}
    </div>
  )
}
