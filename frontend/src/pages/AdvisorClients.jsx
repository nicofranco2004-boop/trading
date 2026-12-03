// AdvisorClients — el roster del Plan Asesor (/clientes).
// ═══════════════════════════════════════════════════════════════════════════
// F1: roster de clientes (cards con AUM del último snapshot) + agregar cliente
//     managed + drill-down a "el Rendi del cliente" (setea el contexto y navega
//     al Dashboard — TODAS las páginas existentes sirven la cuenta del cliente
//     vía el header X-Rendi-Client-Id, con visión Pro).
// F2: datos y notas privadas por cliente + OPERACIÓN GRUPAL (block trade): una compra
//     asignada a N clientes con broker/cantidad/precio por fila + deshacer lote.
//
// Split del 2026-07-23: el libro (AUM total, motor estrella, colas, distribución)
// vivía acá bundleado (F3) — se separó a AdvisorDashboard.jsx (/dashboard cuando
// isAdvisor && !clientCtx). Esta página quedó SOLO roster: agregar/invitar/
// operación grupal/notas — ningún dato agregado del libro.
//
// Gate: tier 'advisor' (o admin para testeo). El resto de los tiers ni ve la
// ruta (el sidebar no la muestra y la página redirige a /).

import { useCallback, useEffect, useMemo, useState } from 'react'
import { track } from '../utils/track'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Users, Plus, Layers, Pencil, MoreVertical, Trash2, ChevronRight,
  ArrowRight, ArrowLeft, AlertTriangle, Undo2, Briefcase, Wallet, Mail,
} from 'lucide-react'
import PageHeader from '../components/PageHeader'
import GroupsBar from '../components/advisor/GroupsBar'
import GroupWhatsAppModal from '../components/advisor/GroupWhatsAppModal'
import { TEXTO_EDITAR_CLIENTE } from '../components/advisor/textos'
import Skeleton from '../components/Skeleton'
import { useToast } from '../components/Toast'
import { api } from '../utils/api'
import { whatsappUrl } from '../utils/support'
import { WhatsAppIcon } from '../components/SupportWhatsAppFab'
import { useAuth } from '../contexts/AuthContext'
import { useAdvisorContext } from '../contexts/AdvisorContext'
import Modal from '../components/Modal'
import { usd, fmtMoney, parseNum } from '../utils/format'
import { confirmar } from '../utils/confirmar'

// ─── Página ──────────────────────────────────────────────────────────────────

export default function AdvisorClients() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const { enterClient, exitClient, clientCtx } = useAdvisorContext()
  const [searchParams, setSearchParams] = useSearchParams()

  const [clients, setClients] = useState(null)   // null = cargando
  // Grupo activo (filtro dinámico guardado). null = todos.
  const [group, setGroup] = useState(null)
  const [groupIds, setGroupIds] = useState(null)   // Set de client_uid del grupo
  const [waGroup, setWaGroup] = useState(false)
  // Semáforo de datos: desde cuándo la historia de cada cliente es una medición
  // a mercado. Read-only; si falla no rompe nada, sólo no se muestra el chip.
  const [salud, setSalud] = useState(null)
  useEffect(() => {
    api.get('/advisor/data-health')
      .then(d => {
        const m = {}
        for (const c of (d.clientes || [])) m[c.client_uid] = c
        setSalud({ porCliente: m, resumen: d.resumen })
      })
      .catch(() => setSalud(null))
  }, [])
  const [error, setError] = useState(null)
  const [addOpen, setAddOpen] = useState(false)
  const [editFor, setEditFor] = useState(null)  // cliente cuyo modal «Editar cliente» está abierto
  const [groupOpOpen, setGroupOpOpen] = useState(false)
  useEffect(() => {
    if (!group) { setGroupIds(null); return }
    // Vaciar ANTES de pedir. Si no, mientras viaja el request `groupIds` seguía
    // valiendo lo de antes (null = "sin grupo" = pasan todos) y el asesor podía
    // abrir el WhatsApp "del grupo" con TODO el libro adentro, o ver los del
    // grupo anterior bajo el nombre del nuevo.
    setGroupIds(undefined)
    let cancel = false
    api.get(`/advisor/groups/${group.id}/clients`)
      .then(d => { if (!cancel) setGroupIds(new Set((d.clients || []).map(c => c.client_uid))) })
      .catch(() => { if (!cancel) setGroupIds(new Set()) })
    return () => { cancel = true }
  }, [group])

  // Deep-link ?groupop=TICKER (lo emite la IA del libro): abre la operación
  // grupal PRECARGADA con ese activo — la IA nunca registra sola, solo trae
  // al asesor hasta acá con el formulario ya arrancado.
  const [groupOpAsset, setGroupOpAsset] = useState(null)
  const [inviteFor, setInviteFor] = useState(null) // cliente cuyo modal de invitar está abierto
  const [menuFor, setMenuFor] = useState(null)    // client_uid del menú ⋯ abierto

  useEffect(() => {
    const t = (searchParams.get('groupop') || '').trim().toUpperCase().slice(0, 20)
    if (!t) return
    if (clients === null) return  // esperar el roster — decide si abrir o avisar
    // Limpiar el param SIEMPRE: un refresh o el botón Back no re-abren nada.
    const next = new URLSearchParams(searchParams)
    next.delete('groupop')
    setSearchParams(next, { replace: true })
    if (clients.length === 0) {
      // Con 0 clientes el modal era un callejón sin salida (paso 2 vacío,
      // audit) — mismo criterio que el botón del header, que está disabled.
      toast.push('Todavía no tenés clientes — agregá el primero para usar la operación grupal')
      return
    }
    setGroupOpAsset(t)
    setGroupOpOpen(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, clients])

  // Gate por IDENTIDAD (useAuth), no por plan features: en contexto de
  // cliente /plan/features devuelve el lente 'pro' y un gate por tier
  // rebotaba al asesor a "/" justo cuando volvía al roster (race del review).
  // is_admin NO es un bypass acá — el plan Asesor se paga o se otorga por
  // grant-comp, no lo desbloquea genéricamente ser cuenta de administrador.
  const isAdvisor = user?.tier === 'advisor'

  const load = useCallback(async () => {
    try {
      const d = await api.get('/advisor/clients')
      setClients(d.clients || [])
      setError(null)
    } catch (e) {
      setError(e.message || 'No se pudo cargar el roster')
      // Si ya había un roster cargado, un error transitorio (ej. recarga en
      // segundo plano) no debe vaciarlo a "sin clientes".
      setClients(prev => (prev === null ? [] : prev))
    }
  }, [])

  useEffect(() => {
    if (isAdvisor) load()
  }, [isAdvisor, load])

  // Si el asesor llega al roster con un contexto de cliente colgado (ej. volvió
  // con el botón Back del browser), lo limpiamos: el roster ES "afuera".
  useEffect(() => {
    if (clientCtx) exitClient()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (user && !isAdvisor) return <Navigate to="/" replace />

  const openClient = (c) => {
    enterClient({ id: c.client_uid, label: c.label })
    navigate('/dashboard')
  }

  const revoke = async (c) => {
    if (!await confirmar(`¿Quitar a "${c.label}" de tu lista? Sus datos no se borran; solo dejás de verlo.`)) return
    try {
      await api.post(`/advisor/clients/${c.client_uid}/revoke`)
      toast.push('Cliente quitado de tu lista')
      load()
    } catch (e) {
      toast.push(e.message || 'No se pudo quitar', { type: 'error' })
    }
  }

  // Clientes visibles = todos, o los del grupo activo (el grupo es un filtro,
  // no una lista aparte: el roster sigue siendo el mismo).
  // `undefined` = grupo pedido pero todavía no llegó → no mostramos nada
  // (mostrar "todos" bajo el nombre del grupo es lo que hacía el bug).
  const groupLoading = group && groupIds === undefined
  const visibleClients = !group ? (clients || [])
    : groupLoading ? []
    : (clients || []).filter(c => groupIds.has(c.client_uid))

  return (
    <div className="page-shell-wide" onClick={() => setMenuFor(null)}>
      <PageHeader
        eyebrow="Plan Asesor"
        title="Tus clientes"
        subtitle="Todas las carteras que administrás en un solo lugar — entrá a cada cliente con visión Pro."
        action={(
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setGroupOpOpen(true)}
              disabled={!clients?.length}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-1 hover:text-ink-0 bg-bg-1 hover:bg-bg-2 border border-line rounded-md px-3 py-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Layers size={13} strokeWidth={1.75} />
              Operación grupal
            </button>
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className={btnPrimary}
            >
              <Plus size={13} strokeWidth={2} />
              Agregar cliente
            </button>
          </div>
        )}
      />

      {error && (
        <div className="mb-4 text-sm text-rendi-neg bg-rendi-neg/[0.06] border border-rendi-neg/30 rounded-md px-3 py-2">
          {error}
        </div>
      )}

      {clients === null ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-36 rounded-xl" />)}
        </div>
      ) : clients.length === 0 ? (
        <EmptyRoster onAdd={() => setAddOpen(true)} />
      ) : (
        <>
        <GroupsBar activeId={group?.id || null} onPick={setGroup} />
        {group && (
          <p className="text-xs text-ink-3 mb-3">
            Mostrando <span className="text-ink-1 font-medium">{group.name}</span>
            {group.description ? ` — ${group.description.toLowerCase()}` : ''} ·{' '}
            <button type="button" onClick={() => setGroup(null)} className="text-rendi-accent hover:underline">
              ver todos
            </button>
            {visibleClients.some(c => c.phone) && (
              <>
                {' · '}
                <button type="button" onClick={() => setWaGroup(true)} className="text-rendi-accent hover:underline">
                  escribirles por WhatsApp
                </button>
              </>
            )}
          </p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {visibleClients.map((c) => (
            <ClientCard
              key={c.client_uid}
              c={c}
              salud={salud?.porCliente?.[c.client_uid]}
              menuOpen={menuFor === c.client_uid}
              onToggleMenu={(e) => { e.stopPropagation(); setMenuFor(menuFor === c.client_uid ? null : c.client_uid) }}
              onOpen={() => openClient(c)}
              onEdit={(e) => { e.stopPropagation(); setMenuFor(null); setEditFor(c) }}
              onInvite={(e) => { e.stopPropagation(); setMenuFor(null); setInviteFor(c) }}
              onRevoke={(e) => { e.stopPropagation(); setMenuFor(null); revoke(c) }}
            />
          ))}
        </div>
        {group && visibleClients.length === 0 && (
          <p className="text-xs text-ink-3 text-center py-6">
            {groupLoading
              ? 'Buscando quiénes entran en este grupo…'
              : 'Ningún cliente cumple las condiciones de este grupo ahora mismo.'}
          </p>
        )}
        </>
      )}

      {waGroup && group && (

        <GroupWhatsAppModal group={group} clients={visibleClients} onClose={() => setWaGroup(false)} />

      )}

      {addOpen && <AddClientModal onClose={() => setAddOpen(false)} onCreated={() => { setAddOpen(false); load() }} />}
      {editFor && <EditClientModal client={editFor} onClose={() => setEditFor(null)} onSaved={() => { setEditFor(null); load() }} />}
      {inviteFor && <InviteModal client={inviteFor} onClose={() => setInviteFor(null)} onSent={() => { setInviteFor(null); load() }} />}
      {groupOpOpen && (
        <GroupOpModal
          initialAsset={groupOpAsset}
          onClose={() => { setGroupOpOpen(false); setGroupOpAsset(null) }}
          onApplied={() => load()}
        />
      )}
    </div>
  )
}

// ─── Card de cliente ─────────────────────────────────────────────────────────

const CLAIM_BADGE = {
  invited: { label: 'Invitado', cls: 'text-data-violet bg-data-violet/10' },
  claimed: { label: 'Su cuenta', cls: 'text-rendi-pos bg-rendi-pos/10' },
}

// Mes y año en criollo, desde una fecha ISO: '2025-03-04' → 'marzo 2025'.
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
               'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
function mesDe(iso) {
  const [y, m] = String(iso || '').split('-')
  return MESES[Number(m) - 1] ? `${MESES[Number(m) - 1]} ${y}` : iso
}

// Estado del pedido de acceso a una cuenta que ya existía. Pisa al badge de
// invitación porque cuenta algo distinto: acá la pelota no está en el asesor.
const LINKREQ_BADGE = {
  pending: { label: 'Acceso pedido', cls: 'text-data-violet bg-data-violet/10' },
  rejected: { label: 'Acceso rechazado', cls: 'text-rendi-neg bg-rendi-neg/10' },
  expired: { label: 'Pedido vencido', cls: 'text-rendi-warn bg-rendi-warn/10' },
}

function ClientCard({ c, salud, onOpen, onEdit, onInvite, onRevoke, menuOpen, onToggleMenu }) {
  // Orden de precedencia. Un pedido PENDIENTE manda: la pelota está del lado
  // del cliente y es lo único que el asesor tiene que saber. Pero uno ya
  // resuelto (rechazado/vencido) NO puede tapar lo que pasó DESPUÉS: si el
  // asesor se dio cuenta de que erró el email y mandó una invitación de claim
  // nueva, la ficha está esperando una contraseña, no un permiso — y la card
  // decía "Acceso rechazado" en rojo sobre una ficha perfectamente viva.
  const lr = c.link_request
  const badge = (lr?.status === 'pending' ? LINKREQ_BADGE.pending : null)
    || (c.invite_expired && c.claim_status !== 'claimed'
      ? { label: 'Invitación vencida', cls: 'bg-rendi-warn/10 text-rendi-warn' }
      : CLAIM_BADGE[c.claim_status])
    || (lr ? LINKREQ_BADGE[lr.status] : null)
  // Chip del semáforo. Cuando NO se puede medir decimos el motivo, nunca un
  // número: es más barato no decir nada que decir algo que después hay que
  // salir a explicar.
  const chipSalud = !salud ? null : salud.medible_desde
    ? { txt: `Historia medible desde ${mesDe(salud.medible_desde)}`,
        cls: 'text-ink-3', title: `${salud.snapshots} cierres guardados` }
    : { txt: salud.motivo === 'importado_sin_mediciones'
             ? 'Importado — sin mediciones a mercado'
             : 'Todavía sin historia medible',
        cls: 'text-rendi-warn/80', title: salud.motivo_texto || '' }
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen() }}
      className="relative text-left bg-bg-1 border border-line/60 hover:border-data-violet/50 rounded-xl p-4 cursor-pointer transition-colors group"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink-0 truncate">{c.label}</p>
          <p className="text-[11px] text-ink-3 mt-0.5 flex items-center gap-1.5 flex-wrap">
            <span>{c.link_type === 'managed' ? 'Cuenta administrada' : 'Vinculado'}{c.notes ? ' · 📝' : ''}</span>
            {badge && (
              <span className={`text-[10px] font-medium rounded px-1.5 py-0.5 ${badge.cls}`}>{badge.label}</span>
            )}
          </p>
          {chipSalud && (
            <p className={`text-[10.5px] mt-1 ${chipSalud.cls}`} title={chipSalud.title}>
              {chipSalud.txt}
            </p>
          )}
        </div>
        <div className="flex items-center gap-0.5 flex-shrink-0">
        {c.phone && (
          <a
            href={whatsappUrl(`Hola ${(c.name || c.label || '').split(' ')[0]}!`, c.phone)}
            target="_blank" rel="noreferrer noopener"
            onClick={(e) => e.stopPropagation()}
            aria-label="Escribirle por WhatsApp"
            className="p-1.5 rounded-md text-[rgb(var(--whatsapp))] hover:bg-[rgb(var(--whatsapp))]/10 transition-colors"
          >
            <WhatsAppIcon size={14} />
          </a>
        )}
        <button
          type="button"
          onClick={onToggleMenu}
          aria-label="Opciones del cliente"
          className="p-1.5 -m-1 rounded-md text-ink-3 hover:text-ink-0 hover:bg-bg-2 transition-colors"
        >
          <MoreVertical size={14} strokeWidth={1.75} />
        </button>
        </div>
        {menuOpen && (
          <div className="absolute right-3 top-10 z-20 w-60 bg-bg-1 border border-line rounded-lg shadow-xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            {/* Primero y diciendo QUÉ se edita. Hasta 2026-12 el celular sólo se
                podía cambiar desde un ítem que se llamaba «Notas privadas», y un
                asesor (Dario) no lo encontró: «quise cambiar el teléfono del
                cliente pero no me deja». */}
            <button type="button" onClick={onEdit}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs text-ink-1 hover:bg-bg-2 transition-colors text-left">
              <Pencil size={12} strokeWidth={1.75} /> {TEXTO_EDITAR_CLIENTE}
            </button>
            {c.claim_status !== 'claimed' && (
              <button type="button" onClick={onInvite}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-ink-1 hover:bg-bg-2 transition-colors text-left border-t border-line/40">
                <Mail size={12} strokeWidth={1.75} />
                {c.link_request?.status === 'pending' ? 'Reenviar el pedido de acceso'
                  : c.link_request ? 'Pedirle acceso de nuevo'
                  : c.claim_status === 'invited' ? 'Reenviar invitación' : 'Invitar a esta cuenta'}
              </button>
            )}
            <button type="button" onClick={onRevoke}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs text-rendi-neg hover:bg-rendi-neg/[0.06] transition-colors text-left border-t border-line/40">
              <Trash2 size={12} strokeWidth={1.75} /> Quitar de mi lista
            </button>
          </div>
        )}
      </div>

      <div className="mt-3">
        {c.aum_usd != null ? (
          <>
            <p className="text-xl font-semibold text-ink-0 tabular-nums">{usd(c.aum_usd, 0)}</p>
            <p className="text-[11px] text-ink-3 mt-0.5">AUM · snapshot {c.aum_date}</p>
          </>
        ) : (
          <>
            <p className="text-xl font-semibold text-ink-3">—</p>
            <p className="text-[11px] text-ink-3 mt-0.5">
              {c.positions_count > 0 ? 'AUM se calcula esta noche' : 'Sin posiciones cargadas'}
            </p>
          </>
        )}
      </div>

      <div className="mt-3 flex items-center gap-3 text-[11px] text-ink-2">
        <span className="inline-flex items-center gap-1"><Wallet size={11} strokeWidth={1.75} />{c.brokers_count} broker{c.brokers_count === 1 ? '' : 's'}</span>
        <span className="inline-flex items-center gap-1"><Briefcase size={11} strokeWidth={1.75} />{c.positions_count} posicion{c.positions_count === 1 ? '' : 'es'}</span>
        <span className="ml-auto inline-flex items-center gap-0.5 text-data-violet opacity-0 group-hover:opacity-100 transition-opacity font-medium">
          Entrar <ChevronRight size={12} strokeWidth={2} />
        </span>
      </div>
    </div>
  )
}

function EmptyRoster({ onAdd }) {
  return (
    <div className="border border-dashed border-line rounded-xl p-10 text-center">
      <Users size={28} strokeWidth={1.5} className="mx-auto text-ink-3 mb-3" />
      <h3 className="text-sm font-semibold text-ink-0 mb-1">Todavía no tenés clientes</h3>
      <p className="text-xs text-ink-2 max-w-sm mx-auto mb-4">
        Agregá tu primer cliente y cargale la foto de su cartera (posiciones actuales)
        desde adentro de su cuenta. El historial se construye solo, noche a noche.
      </p>
      <button
        type="button"
        onClick={onAdd}
        className={btnPrimary}
      >
        <Plus size={13} strokeWidth={2} /> Agregar cliente
      </button>
    </div>
  )
}

// Modal compartido (components/Modal): BottomSheet en mobile + prop `wide`.

const inputCls = 'w-full bg-bg-1 border border-line rounded-md px-3 py-2 text-sm text-ink-0 placeholder-ink-3 focus:outline-none focus:border-data-violet focus:ring-2 focus:ring-data-violet/20 transition-colors'
const btnPrimary = 'inline-flex items-center gap-1.5 text-xs font-medium text-white bg-data-violet hover:bg-data-violet/85 rounded-md px-3.5 py-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed'

// ─── Agregar cliente ─────────────────────────────────────────────────────────

function AddClientModal({ onClose, onCreated }) {
  const toast = useToast()
  const [label, setLabel] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)

  const submit = async (e) => {
    e.preventDefault()
    if (!label.trim() || saving) return
    setSaving(true)
    setErr(null)
    try {
      await api.post('/advisor/clients', { label: label.trim(), name: name.trim() || null, phone: phone.trim() || null })
      track('cliente_agregado')
      toast.push(`Cliente "${label.trim()}" creado — entrá y cargale su cartera`)
      onCreated()
    } catch (ex) {
      setErr(ex.message || 'No se pudo crear el cliente')
      setSaving(false)
    }
  }

  return (
    <Modal title="Agregar cliente" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label htmlFor="adv-label" className="block text-xs text-ink-2 mb-1">¿Cómo lo identificás? *</label>
          <input id="adv-label" autoFocus className={inputCls} value={label} maxLength={100}
                 onChange={(e) => setLabel(e.target.value)} placeholder='Ej: "Juan P — conservador"' />
        </div>
        <div>
          <label htmlFor="adv-name" className="block text-xs text-ink-2 mb-1">Nombre real (opcional)</label>
          <input id="adv-name" className={inputCls} value={name} maxLength={100}
                 onChange={(e) => setName(e.target.value)} placeholder="Juan Pérez" />
        </div>
        <CelularField id="adv-phone" value={phone} onChange={setPhone} />
        <p className="text-[11px] text-ink-3 leading-relaxed">
          Se crea una cuenta administrada por vos. Después entrás a su Rendi y le cargás
          la foto de su cartera (import del broker o carga manual). Tu cliente no recibe
          ningún email.
        </p>
        {err && <p className="text-xs text-rendi-neg">{err}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="text-xs text-ink-2 hover:text-ink-0 px-3 py-2 transition-colors">Cancelar</button>
          <button type="submit" disabled={!label.trim() || saving}
                  className={btnPrimary}>
            {saving ? 'Creando…' : 'Crear cliente'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

// ─── Celular (alta y edición) ────────────────────────────────────────────────
// Un solo campo para los dos modales: antes el de alta y el de edición tenían
// estilos y textos distintos, y la ayuda de «cómo se escribe» sólo estaba en uno.

function CelularField({ id, value, onChange }) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs text-ink-2 mb-1">Celular para WhatsApp (opcional)</label>
      <input id={id} value={value} onChange={(e) => onChange(e.target.value)}
        inputMode="tel" maxLength={32}
        placeholder="Ej: 5491122334455"
        className={inputCls} />
      <p className="text-[11px] text-ink-3 mt-1">
        Con 549 adelante, sin el 0 ni el 15. Así le escribís por WhatsApp desde Rendi.
      </p>
    </div>
  )
}

// ─── Editar cliente: nombre, celular y notas ─────────────────────────────────
// Hasta 2026-12 esto era «Notas privadas» y el celular vivía escondido abajo de
// las notas: un asesor no encontró cómo cambiarlo. Además, borrar el celular no
// lo borraba (se mandaba `null`, que el servidor lee como «no lo toques»); ahora
// se manda el texto vacío, que el servidor guarda como «sin celular».

function EditClientModal({ client, onClose, onSaved }) {
  const toast = useToast()
  const [label, setLabel] = useState(client.label || '')
  const [phone, setPhone] = useState(client.phone || '')
  const [notes, setNotes] = useState(client.notes || '')
  const [saving, setSaving] = useState(false)

  const save = async (e) => {
    e.preventDefault()
    if (saving || !label.trim()) return
    setSaving(true)
    try {
      await api.patch(`/advisor/clients/${client.client_uid}`, {
        label: label.trim(),
        phone: phone.trim(),
        notes,
      })
      toast.push('Cambios guardados')
      onSaved()
    } catch (ex) {
      toast.push(ex.message || 'No se pudo guardar', { type: 'error' })
      setSaving(false)
    }
  }

  return (
    <Modal title="Editar cliente" onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <div>
          <label htmlFor="adv-edit-label" className="block text-xs text-ink-2 mb-1">¿Cómo lo identificás? *</label>
          <input id="adv-edit-label" className={inputCls} value={label} maxLength={100}
                 onChange={(e) => setLabel(e.target.value)} placeholder='Ej: "Juan P — conservador"' />
        </div>
        <CelularField id="adv-edit-phone" value={phone} onChange={setPhone} />
        <div>
          <label htmlFor="adv-edit-notes" className="block text-xs text-ink-2 mb-1">Notas privadas</label>
          <textarea
            id="adv-edit-notes"
            rows={5}
            className={inputCls + ' resize-y'}
            value={notes}
            maxLength={2000}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Comisión acordada, perfil, próxima llamada… Solo vos ves esto."
          />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="text-xs text-ink-2 hover:text-ink-0 px-3 py-2 transition-colors">Cancelar</button>
          <button type="submit" disabled={saving || !label.trim()}
                  className={btnPrimary}>
            {saving ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

// ─── Invitar a reclamar la cuenta (F4a) ──────────────────────────────────────
// El asesor pone el email REAL del cliente → le llega un link para poner
// contraseña y entrar a ver LO MISMO que el asesor le cargó (misma cuenta).
//
// Salvo que ese email YA tenga cuenta de Rendi (el cliente que se hizo la
// cuenta solo, o el que la usaba de antes). Ahí no hay nada que reclamar: esa
// cuenta tiene dueño y cartera propia. El backend responde 409 y el modal pasa
// al segundo paso — pedirle ACCESO a su cuenta, que él acepta o rechaza.

function InviteModal({ client, onClose, onSent }) {
  const toast = useToast()
  const [email, setEmail] = useState(client.link_request?.email || client.invited_email || '')
  const [sending, setSending] = useState(false)
  const [err, setErr] = useState(null)
  // Payload del 409: { email, shadow_positions }. Null = estamos en el paso 1
  // (invitación normal). Si de esta ficha YA salió un pedido de acceso,
  // arrancamos directo en el paso 2 y con el email puesto: el menú promete
  // "reenviar el pedido" y abrir un formulario en blanco obligaba al asesor a
  // acordarse de memoria a quién se lo había mandado.
  const [existente, setExistente] = useState(() => (
    client.link_request
      ? { email: client.link_request.email, shadow_positions: client.positions_count || 0 }
      : null
  ))
  const [permission, setPermission] = useState('read_write')
  const alreadyInvited = client.claim_status === 'invited'

  const enviar = async (body, okMsg) => {
    setSending(true)
    setErr(null)
    try {
      await api.post(`/advisor/clients/${client.client_uid}/invite`, body)
      toast.push(okMsg)
      onSent()
    } catch (ex) {
      const detalle = ex?.payload?.detail
      if (ex?.status === 409 && detalle?.code === 'existing_account') {
        setExistente(detalle)   // no es un error: es el otro flujo
      } else {
        setErr(ex.message || 'No se pudo enviar')
      }
      setSending(false)
    }
  }

  const submit = (e) => {
    e.preventDefault()
    if (!email.trim() || sending) return
    enviar({ email: email.trim() }, `Invitación enviada a ${email.trim()}`)
  }

  const pedirAcceso = () => {
    if (sending) return
    enviar(
      { email: existente.email, mode: 'link_request', permission },
      `Le mandamos el pedido a ${existente.email}`,
    )
  }

  // ── Paso 2: ese email ya tiene cuenta ──────────────────────────────────────
  if (existente) {
    const conDatos = (existente.shadow_positions || 0) > 0
    return (
      <Modal title="Esa persona ya tiene Rendi" onClose={onClose}>
        <div className="space-y-3">
          <p className="text-xs text-ink-2 leading-relaxed">
            <span className="text-ink-0 font-medium">{existente.email}</span> ya tiene
            su cuenta de Rendi, con su propia cartera adentro. No podemos crearle otra
            ni pisar la que tiene — pero sí <span className="text-ink-0">pedirle acceso</span>:
            le llega un email y él acepta o rechaza.
          </p>
          <div className="space-y-1.5">
            <p className="text-xs text-ink-2">Si acepta, vas a poder:</p>
            <label className="flex items-start gap-2 cursor-pointer">
              <input type="radio" name="perm" className="mt-0.5 accent-data-violet"
                     checked={permission === 'read_write'}
                     onChange={() => setPermission('read_write')} />
              <span className="text-xs text-ink-0">Ver su cartera y registrar operaciones
                <span className="block text-[11px] text-ink-3">Lo que necesitás para la operación grupal</span>
              </span>
            </label>
            <label className="flex items-start gap-2 cursor-pointer">
              <input type="radio" name="perm" className="mt-0.5 accent-data-violet"
                     checked={permission === 'read'}
                     onChange={() => setPermission('read')} />
              <span className="text-xs text-ink-0">Solo ver su cartera
                <span className="block text-[11px] text-ink-3">No podés cargar ni editar nada</span>
              </span>
            </label>
          </div>
          <div className="flex items-start gap-2 rounded border border-amber-500/30 bg-amber-500/[0.06] px-3 py-2">
            <AlertTriangle size={13} strokeWidth={1.75} className="text-amber-500 mt-0.5 flex-shrink-0" />
            <p className="text-[11px] text-ink-2 leading-relaxed">
              Si acepta, vas a ver <span className="text-ink-0">la cartera de SU cuenta</span> y
              esta ficha ({client.label}) sale de tu lista.
              {conDatos && <> Lo que cargaste acá —{existente.shadow_positions} {existente.shadow_positions === 1 ? 'posición' : 'posiciones'}— no se copia a su cuenta.</>}
            </p>
          </div>
          {err && <p className="text-xs text-rendi-neg">{err}</p>}
          {/* La salida del "me equivoqué de mail": sin esto el paso 2 queda
              clavado en la dirección que disparó el 409. */}
          <button type="button" onClick={() => { setExistente(null); setErr(null) }}
                  className="text-[11px] text-data-violet hover:underline">
            Usar otro email
          </button>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="text-xs text-ink-2 hover:text-ink-0 px-3 py-2 transition-colors">Cancelar</button>
            <button type="button" onClick={pedirAcceso} disabled={sending} className={btnPrimary}>
              <Mail size={12} strokeWidth={1.75} />
              {sending ? 'Enviando…' : 'Pedirle acceso'}
            </button>
          </div>
        </div>
      </Modal>
    )
  }

  // ── Paso 1: invitación normal ──────────────────────────────────────────────
  return (
    <Modal title={`Invitar a ${client.label}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-xs text-ink-2 leading-relaxed">
          {alreadyInvited
            ? 'Ya le mandamos un link a este cliente. Si ingresás un email nuevo, se lo reenviamos ahí (el link anterior deja de servir).'
            : 'Le mandamos un email para que ponga su propia contraseña y entre a ver — con visión Free — la cartera que le cargaste. Es la MISMA cuenta: lo que vos edites, él lo ve; lo que él edite, vos lo ves.'}
        </p>
        <div>
          <label htmlFor="inv-email" className="block text-xs text-ink-2 mb-1">Email real del cliente *</label>
          <input id="inv-email" type="email" autoFocus className={inputCls} value={email}
                 maxLength={254} onChange={(e) => setEmail(e.target.value)}
                 placeholder="juan.perez@gmail.com" />
        </div>
        {err && <p className="text-xs text-rendi-neg">{err}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="text-xs text-ink-2 hover:text-ink-0 px-3 py-2 transition-colors">Cancelar</button>
          <button type="submit" disabled={!email.trim() || sending} className={btnPrimary}>
            <Mail size={12} strokeWidth={1.75} />
            {sending ? 'Enviando…' : (alreadyInvited ? 'Reenviar' : 'Mandar invitación')}
          </button>
        </div>
      </form>
    </Modal>
  )
}

// ─── Operación grupal (block trade) ─────────────────────────────────────────
// 3 pasos: (1) la operación común, (2) para quiénes, (3) tabla de asignación
// con broker/cantidad/precio POR FILA (las posiciones viven por broker: sin
// esto no se sabe a qué cuenta-broker entra la compra de cada cliente).

function GroupOpModal({ onClose, onApplied, initialAsset = null }) {
  const toast = useToast()
  const [step, setStep] = useState(1)
  // Paso 1 — operación común (initialAsset: viene del deep-link ?groupop=)
  const [asset, setAsset] = useState(initialAsset || '')
  const [price, setPrice] = useState('')
  // Fecha LOCAL (audit: toISOString es UTC — de noche en Argentina el lote
  // grupal quedaba registrado con la fecha de MAÑANA en todas las cuentas).
  const [date, setDate] = useState(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
  const [currency, setCurrency] = useState('ARS')
  // Grupos guardados: en vez de tildar 12 clientes a mano, "Los de Amazon".
  const [groups, setGroups] = useState([])
  useEffect(() => {
    api.get('/advisor/groups').then(d => setGroups(d.groups || [])).catch(() => setGroups([]))
  }, [])
  async function applyGroup(g) {
    try {
      const d = await api.get(`/advisor/groups/${g.id}/clients`)
      const ids = new Set((d.clients || []).map(c => c.client_uid))
      const sel = {}
      prep.forEach((c) => { sel[c.client_uid] = ids.has(c.client_uid) && c.brokers.length > 0 })
      setSelected(sel)
    } catch { /* si falla, la selección queda como estaba */ }
  }

  // Paso 2/3 — clientes + asignación
  const [prep, setPrep] = useState(null)         // respuesta de /prep
  const [selected, setSelected] = useState({})   // client_uid → bool
  const [rows, setRows] = useState({})           // client_uid → {broker, quantity, price}
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState(null)     // respuesta del POST (para undo)

  const goStep2 = async () => {
    if (!asset.trim() || !price) return
    try {
      const d = await api.get(`/advisor/group-op/prep?asset=${encodeURIComponent(asset.trim().toUpperCase())}&currency=${encodeURIComponent(currency)}`)
      const clients = d.clients || []
      setPrep(clients)
      // Preselección: todos los que tienen algún broker
      const sel = {}
      clients.forEach((c) => { sel[c.client_uid] = c.brokers.length > 0 })
      setSelected(sel)
      setStep(2)
    } catch (e) {
      toast.push(e.message || 'No se pudo preparar la operación', { type: 'error' })
    }
  }

  const goStep3 = () => {
    const r = {}
    prep.filter((c) => selected[c.client_uid]).forEach((c) => {
      // Preservar lo ya tipeado si el asesor volvió al paso 2 y re-entra:
      // perder 15 cantidades/precios cargados era el bug del review.
      r[c.client_uid] = rows[c.client_uid] || {
        broker: c.suggested_broker || (c.brokers[0]?.name ?? ''),
        quantity: '',
        price: price,
      }
    })
    setRows(r)
    setStep(3)
  }

  const chosen = useMemo(() => (prep || []).filter((c) => selected[c.client_uid]), [prep, selected])
  const validRows = useMemo(() => chosen.filter((c) => {
    const r = rows[c.client_uid]
    return r && r.broker && parseNum(r.quantity) > 0 && parseNum(r.price) >= 0
  }), [chosen, rows])

  const submit = async () => {
    if (!validRows.length || submitting) return
    setSubmitting(true)
    try {
      const body = {
        asset: asset.trim().toUpperCase(),
        currency,
        entry_date: date || null,
        rows: validRows.map((c) => ({
          client_uid: c.client_uid,
          broker: rows[c.client_uid].broker,
          quantity: parseNum(rows[c.client_uid].quantity),
          buy_price: parseNum(rows[c.client_uid].price),
        })),
      }
      const d = await api.post('/advisor/group-op', body)
      setResult(d)
      onApplied()
    } catch (e) {
      toast.push(e.message || 'No se pudo aplicar la operación', { type: 'error' })
      setSubmitting(false)
    }
  }

  const undo = async () => {
    if (!result?.batch_id) return
    try {
      await api.post(`/advisor/group-op/${result.batch_id}/undo`)
      toast.push('Lote deshecho — posiciones borradas y cash re-acreditado')
      onApplied()
      onClose()
    } catch (e) {
      toast.push(e.message || 'No se pudo deshacer', { type: 'error' })
    }
  }

  // ── Resultado ──
  if (result) {
    return (
      <Modal title="Operación aplicada" onClose={onClose} wide>
        <div className="space-y-3">
          <p className="text-sm text-ink-1">
            <span className="font-semibold text-ink-0">{asset.trim().toUpperCase()}</span> registrada
            en <span className="font-semibold text-ink-0">{result.applied.length}</span> cuenta{result.applied.length === 1 ? '' : 's'}.
          </p>
          {result.skipped?.length > 0 && (
            <div className="text-xs text-ink-2 bg-bg-1 border border-line/60 rounded-md p-3 space-y-1">
              <p className="font-medium text-ink-1 flex items-center gap-1.5"><AlertTriangle size={12} className="text-rendi-warn" /> {result.skipped.length} fila{result.skipped.length === 1 ? '' : 's'} salteada{result.skipped.length === 1 ? '' : 's'}:</p>
              {result.skipped.map((s, i) => (
                <p key={i}>· Cliente {s.client_uid}: {s.reason}</p>
              ))}
            </div>
          )}
          <div className="flex justify-between items-center pt-2">
            <button type="button" onClick={undo}
                    className="inline-flex items-center gap-1.5 text-xs text-rendi-neg hover:bg-rendi-neg/[0.06] border border-rendi-neg/30 rounded-md px-3 py-2 transition-colors">
              <Undo2 size={12} strokeWidth={1.75} /> Deshacer lote completo
            </button>
            <button type="button" onClick={onClose}
                    className={btnPrimary}>
              Listo
            </button>
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal title={`Operación grupal — paso ${step} de 3`} onClose={onClose} wide={step === 3}>
      {step === 1 && (
        <div className="space-y-3">
          <div>
            <label htmlFor="gop-asset" className="block text-xs text-ink-2 mb-1">Activo (ticker) *</label>
            <input id="gop-asset" autoFocus className={inputCls} value={asset}
                   onChange={(e) => setAsset(e.target.value)} placeholder="AL30, GGAL, AAPL…" maxLength={100} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="gop-price" className="block text-xs text-ink-2 mb-1">Precio *</label>
              <input id="gop-price" type="text"
                          inputMode="decimal" className={inputCls} value={price}
                     onChange={(e) => setPrice(e.target.value)} placeholder="58.900" />
            </div>
            <div>
              <label htmlFor="gop-date" className="block text-xs text-ink-2 mb-1">Fecha</label>
              <input id="gop-date" type="date" className={inputCls} value={date}
                     onChange={(e) => setDate(e.target.value)} />
            </div>
            <div>
              <label htmlFor="gop-ccy" className="block text-xs text-ink-2 mb-1">Moneda</label>
              <select id="gop-ccy" className={inputCls} value={currency} onChange={(e) => setCurrency(e.target.value)}>
                <option value="ARS">ARS</option>
                <option value="USD">USD</option>
              </select>
            </div>
          </div>
          <p className="text-[11px] text-ink-3">El precio se precarga en todas las filas del paso 3 — después lo ajustás por cliente si los fills difirieron.</p>
          <div className="flex justify-end pt-1">
            <button type="button" onClick={goStep2} disabled={!asset.trim() || !price}
                    className={btnPrimary}>
              Elegir clientes <ArrowRight size={12} strokeWidth={2} />
            </button>
          </div>
        </div>
      )}

      {step === 2 && prep && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs text-ink-2">¿A quiénes les registrás la compra de <span className="font-semibold text-ink-0">{asset.trim().toUpperCase()}</span>?</p>
            <button type="button" className="text-[11px] text-data-violet hover:underline"
                    onClick={() => {
                      const all = prep.every((c) => selected[c.client_uid] || c.brokers.length === 0)
                      const sel = {}
                      prep.forEach((c) => { sel[c.client_uid] = !all && c.brokers.length > 0 })
                      setSelected(sel)
                    }}>
              Alternar todos
            </button>
          </div>
          {groups.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] text-ink-3">Elegir por grupo:</span>
              {groups.map(g => (
                <button key={g.id} type="button" onClick={() => applyGroup(g)}
                  title={g.description}
                  className="text-[11px] border border-line hover:border-data-violet/50 text-ink-2 hover:text-ink-0 rounded-full px-2.5 py-1 transition-colors">
                  {g.name} <span className="opacity-60">{g.count ?? 0}</span>
                </button>
              ))}
            </div>
          )}
          <div className="border border-line/60 rounded-lg divide-y divide-line/40 max-h-72 overflow-y-auto">
            {prep.map((c) => (
              <label key={c.client_uid} className={`flex items-center gap-3 px-3 py-2.5 text-sm ${c.brokers.length === 0 ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer hover:bg-bg-1'}`}>
                <input
                  type="checkbox"
                  className="accent-data-violet"
                  disabled={c.brokers.length === 0}
                  checked={!!selected[c.client_uid]}
                  onChange={(e) => setSelected({ ...selected, [c.client_uid]: e.target.checked })}
                />
                <span className="flex-1 min-w-0 truncate text-ink-0">{c.label}</span>
                {c.has_asset && <span className="text-[10px] text-data-violet bg-data-violet/10 rounded px-1.5 py-0.5">ya lo tiene</span>}
                {c.brokers.length === 0 && <span className="text-[10px] text-ink-3">sin brokers</span>}
              </label>
            ))}
          </div>
          <div className="flex justify-between pt-1">
            <button type="button" onClick={() => setStep(1)} className="inline-flex items-center gap-1 text-xs text-ink-2 hover:text-ink-0 px-2 py-2 transition-colors">
              <ArrowLeft size={12} /> Volver
            </button>
            <button type="button" onClick={goStep3} disabled={!chosen.length}
                    className={btnPrimary}>
              Asignar cantidades ({chosen.length}) <ArrowRight size={12} strokeWidth={2} />
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-3">
          <p className="text-xs text-ink-2">
            <span className="font-semibold text-ink-0">{asset.trim().toUpperCase()}</span> · {currency} · {date} — una fila por cliente. El broker sugerido es donde ya tiene el activo (o su único broker).
          </p>
          <div className="border border-line/60 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[10.5px] uppercase tracking-wide text-ink-3 border-b border-line/60">
                  <th className="text-left px-3 py-2 font-medium">Cliente</th>
                  <th className="text-left px-3 py-2 font-medium">Broker</th>
                  <th className="text-right px-3 py-2 font-medium">Cantidad</th>
                  <th className="text-right px-3 py-2 font-medium">Precio</th>
                  <th className="text-right px-3 py-2 font-medium">Monto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/40">
                {chosen.map((c) => {
                  const r = rows[c.client_uid] || {}
                  const amount = parseNum(r.quantity) > 0 && parseNum(r.price) >= 0
                    ? parseNum(r.quantity) * parseNum(r.price) : null
                  const set = (patch) => setRows({ ...rows, [c.client_uid]: { ...r, ...patch } })
                  return (
                    <tr key={c.client_uid}>
                      <td className="px-3 py-2 text-ink-0 whitespace-nowrap max-w-[160px] truncate">{c.label}</td>
                      <td className="px-3 py-2">
                        <select
                          aria-label={`Broker de ${c.label}`}
                          className="bg-bg-1 border border-line rounded px-2 py-1 text-xs text-ink-0 focus:outline-none focus:border-data-violet"
                          value={r.broker || ''}
                          onChange={(e) => set({ broker: e.target.value })}
                        >
                          {c.brokers.map((b) => (
                            <option key={b.name} value={b.name}>{b.name} ({b.currency})</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input type="text"
                          inputMode="decimal" aria-label={`Cantidad de ${c.label}`}
                               className="w-24 bg-bg-1 border border-line rounded px-2 py-1 text-xs text-right text-ink-0 focus:outline-none focus:border-data-violet"
                               value={r.quantity ?? ''} onChange={(e) => set({ quantity: e.target.value })} />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input type="text"
                          inputMode="decimal" aria-label={`Precio de ${c.label}`}
                               className="w-24 bg-bg-1 border border-line rounded px-2 py-1 text-xs text-right text-ink-0 focus:outline-none focus:border-data-violet"
                               value={r.price ?? ''} onChange={(e) => set({ price: e.target.value })} />
                      </td>
                      <td className="px-3 py-2 text-right text-xs text-ink-1 tabular-nums whitespace-nowrap">
                        {amount != null ? fmtMoney(amount, currency) : '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="flex justify-between items-center pt-1">
            <button type="button" onClick={() => setStep(2)} className="inline-flex items-center gap-1 text-xs text-ink-2 hover:text-ink-0 px-2 py-2 transition-colors">
              <ArrowLeft size={12} /> Volver
            </button>
            <button type="button" onClick={submit} disabled={!validRows.length || submitting}
                    className={btnPrimary}>
              {submitting ? 'Aplicando…' : `Registrar en ${validRows.length} cuenta${validRows.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      )}
    </Modal>
  )
}
