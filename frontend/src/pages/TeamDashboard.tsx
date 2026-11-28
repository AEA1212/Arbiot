import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, MouseEvent as RMouseEvent, SyntheticEvent } from 'react'
import { api, getActor, setActorName, TEAM_SHORT, usePoll } from '../api'
import { useToast } from '../components/ToastContext'
import { playAlert, unlockAudio, useSoundSetting } from '../lib/sound'
import { TeamData, TeamFinance, TeamKnowledge, TeamOccupancy, TeamRules, TeamSchedule } from './TeamTools'

interface PartnerJob {
  id: number; partner_key: string | null; partner: string | null; partner_status: string
  done_by: string | null; done_note: string | null; suggested_key: string | null; suggested: string | null
  choices: { key: string; name: string }[]
}

const PARTNER_STATUS: Record<string, string> = {
  new: 'not accepted yet', accepted: 'accepted', on_the_way: 'on the way', done: 'done', problem: 'reported a problem',
}

interface TeamNotification {
  id: number
  at: string
  team: string
  person: string | null
  channel: string
  text: string
  case_id: number | null
}

export interface Team {
  key: string
  label: string
  open: number
  urgent: number
  approvals: number
  open_tasks: number
  is_open: boolean
  on_duty: string[]
  oncall: string | null
  oncall_note?: string
  knowledge_review?: number
  has_occupancy?: boolean
  has_finance?: boolean
}

interface CaseRow {
  id: number
  title: string
  category: string
  priority: string
  status: string
  team: string
  team_label: string
  assignee: string | null
  unit: string | null
  guest: string | null
  due_human: string
  overdue: boolean
  needs_human: boolean
  created_by: string
  open_tasks: number
  pending_approvals: number
  via_task?: boolean
  fix_confirmed: boolean
  guest_informed: boolean
  next_followup: string | null
  summary?: string
}

interface Approval {
  id: number
  case_id: number | null
  case_title: string | null
  team: string
  action: string
  params: Record<string, unknown>
  reason: string
  requested_by: string
  status: string
  created_at: string
}

interface TraceStep {
  tool: string
  args: unknown
  result?: unknown
}

interface LogEntry {
  at: string
  actor: string
  kind: string
  text: string
  data?: {
    trace?: TraceStep[]
    confidence?: number
    policy?: string[]
  }
}

interface Detail {
  case: CaseRow
  reservation: {
    guest: string
    language: string
    channel: string
    arrival: string
    departure: string
    state: string
    guests?: { children?: number }
  } | null
  tasks: {
    id: number; team: string; assignee: string | null; description: string; status: string; due: string; overdue: boolean
    job: PartnerJob | null
  }[]
  log: LogEntry[]
  approvals: Approval[]
  messages: { at: string; incoming: boolean; from: string; text: string }[]
}

const STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  in_progress: 'In progress',
  waiting_external: 'Waiting for partner',
  waiting_guest: 'Waiting for guest',
  resolved_pending_confirmation: 'Fixed, waiting for confirmation',
  closed: 'Closed',
}

type Filter = 'all' | 'ok' | 'overdue'
type TabKey = 'cases' | 'schedule' | 'occupancy' | 'finance' | 'knowledge' | 'data' | 'rules'

const TABS: { key: TabKey; label: string; icon: string }[] = [
  { key: 'cases', label: 'Cases', icon: 'bi-inbox' },
  { key: 'schedule', label: 'Schedule', icon: 'bi-calendar3' },
  { key: 'occupancy', label: 'Occupancy', icon: 'bi-building' },
  { key: 'finance', label: 'Finance sheet', icon: 'bi-cash-stack' },
  { key: 'knowledge', label: 'Knowledge', icon: 'bi-book' },
  { key: 'data', label: 'Data', icon: 'bi-table' },
  { key: 'rules', label: 'Rules & settings', icon: 'bi-sliders' },
]

function tabFromHash(): TabKey {
  const h = window.location.hash.replace('#', '') as TabKey
  return TABS.some((t) => t.key === h) ? h : 'cases'
}

function priorityIcon(p: string): string {
  if (p === 'urgent') return 'bi-exclamation-triangle-fill'
  if (p === 'high') return 'bi-arrow-up-circle-fill'
  if (p === 'medium') return 'bi-dash-circle-fill'
  return 'bi-circle'
}

function priorityPillClass(p: string): string {
  if (p === 'urgent') return 'arbio-pill-urgent'
  if (p === 'high') return 'arbio-pill-high'
  if (p === 'medium') return 'arbio-pill-medium'
  return ''
}

/** One team's own dashboard (opened at /team/<key>): case list and open case in one workspace. */
export default function TeamDashboard({ team }: { team: string }) {
  const [includeClosed, setIncludeClosed] = useState(false)
  const [teams, reloadTeams] = usePoll<Team[]>('/api/teams', 3000)
  const [cases, reloadCases] = usePoll<CaseRow[]>(`/api/teams/${team}/cases${includeClosed ? '?include_closed=true' : ''}`, 3000)
  const [notifications] = usePoll<TeamNotification[]>(`/api/notifications?team=${team}&limit=30`, 4000, undefined, true)
  const [muted, setMuted] = useSoundSetting()
  const [soundBlocked, setSoundBlocked] = useState(false)
  const seenAlerts = useRef<Set<number> | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [actor, setActor] = useState(getActor())
  const [tab, setTab] = useState<TabKey>(tabFromHash)
  const tabRefs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({})
  const notifRef = useRef<HTMLDivElement>(null)
  const current = teams?.find((t) => t.key === team)

  const shown = useMemo(
    () => (cases ?? []).filter((c) => filter === 'all' || (filter === 'ok' ? c.pending_approvals > 0 : c.overdue)),
    [cases, filter],
  )

  function openCaseById(id: number) {
    if (cases && !cases.some((c) => c.id === id) && !includeClosed) {
      setIncludeClosed(true)
    }
    setSelected(id)
    setFilter('all')
    openTab('cases')
    try {
      ;(notifRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null)?.hidePopover?.()
    } catch {
      /* popover already closed */
    }
  }

  function refreshWorkspace() {
    reloadCases()
    reloadTeams()
  }

  function openTab(t: TabKey) {
    setTab(t)
    const btn = tabRefs.current[t]
    btn?.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' } as ScrollIntoViewOptions)
    try {
      history.replaceState(null, '', t === 'cases' ? window.location.pathname : `#${t}`)
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    const on = () => setTab(tabFromHash())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])

  useEffect(() => {
    setSelected(null)
    setIncludeClosed(false)
    seenAlerts.current = null
  }, [team])

  // sound for alerts that arrive while the dashboard is open (never for the history already there)
  useEffect(() => {
    if (!notifications) return
    if (seenAlerts.current === null) {
      seenAlerts.current = new Set(notifications.map((n) => n.id))
      return
    }
    const fresh = notifications.filter((n) => !seenAlerts.current!.has(n.id))
    fresh.forEach((n) => seenAlerts.current!.add(n.id))
    if (fresh.length === 0 || muted) return
    const urgent = fresh.some((n) => n.channel === 'phone' || /urgent|overdue|call/i.test(n.text))
    setSoundBlocked(!playAlert(urgent ? 'urgent' : 'normal'))
  }, [notifications, muted])

  useEffect(() => {
    if (!cases) return
    if (shown.length > 0 && (selected === null || !shown.some((c) => c.id === selected))) {
      setSelected(shown[0].id)
    } else if (shown.length === 0 && selected !== null) {
      setSelected(null)
    }
  }, [cases, shown, selected])

  useEffect(() => {
    if (current) document.title = `${current.label} · Arbiot`
  }, [current])

  if (teams && !current) {
    return (
      <div className="ark-card my-4">
        <div className="ark-card__body p-5 text-center d-flex flex-column align-items-center gap-3">
          <span className="ark-eyebrow">Team Not Found</span>
          <h1 className="ark-t-display-24 mb-0">Unknown team “{team}”</h1>
          <a className="btn ark-btn ark-btn-pill ark-btn-primary" href="/">
            Back to overview
          </a>
        </div>
      </div>
    )
  }

  const okCount = cases?.filter((c) => c.pending_approvals > 0).length ?? 0
  const overdueCount = cases?.filter((c) => c.overdue).length ?? 0

  return (
    <section className="arbio-inbox-shell">
      <header className="px-4 py-3 border-bottom d-flex flex-wrap align-items-center justify-content-between gap-3">
        <div className="d-flex flex-column gap-1">
          <div className="d-flex flex-wrap align-items-center gap-3">
            <h1 className="ark-t-display-24 mb-0">{current?.label ?? '…'}</h1>
            {current && (
              <span className="d-inline-flex align-items-center gap-2 ark-t-mono-11uc arbio-subtle">
                <span className={`arbio-status-dot ${current.is_open ? 'is-open' : ''}`} aria-hidden="true" />
                <span>{current.is_open ? 'Open now' : 'Closed now'}</span>
              </span>
            )}
          </div>
          {current && (
            <div className="small arbio-subtle d-flex flex-wrap align-items-center gap-2">
              {current.on_duty.length > 0 ? (
                <span>
                  On duty:{' '}
                  <span style={{ color: 'var(--ark-text-default)', fontWeight: 500 }}>{current.on_duty.join(', ')}</span>
                </span>
              ) : (
                <span>Nobody at the desk</span>
              )}
              {current.oncall && (
                <span>
                  · On call:{' '}
                  <span style={{ color: 'var(--ark-text-default)', fontWeight: 500 }}>{current.oncall}</span>
                </span>
              )}
            </div>
          )}
        </div>

        <div className="d-flex flex-wrap align-items-center gap-3">
          <button
            type="button"
            className={`btn ark-btn ark-btn-sm ark-btn-pill ${muted ? 'ark-btn-outline' : 'ark-btn-outline arbio-sound-on'}`}
            aria-pressed={!muted}
            title={muted ? 'Alert sounds are off' : 'Alert sounds are on'}
            onClick={() => {
              unlockAudio()
              const next = !muted
              setMuted(next)
              if (!next) setSoundBlocked(!playAlert('normal'))  // short preview when turning sound on
            }}
          >
            <i className={`bi ${muted ? 'bi-volume-mute' : 'bi-volume-up'}`} aria-hidden="true" />
            <span>{muted ? 'Muted' : 'Sound on'}</span>
          </button>
          {soundBlocked && !muted && (
            <button type="button" className="btn ark-btn ark-btn-sm ark-btn-pill ark-btn-brand"
              onClick={() => { unlockAudio(); setSoundBlocked(!playAlert('normal')) }}>
              Click to allow sound
            </button>
          )}
          <button
            type="button"
            className="btn ark-btn ark-btn-sm ark-btn-pill ark-btn-outline"
            {...({ popovertarget: 'team-notifs-popover' } as Record<string, string>)}
          >
            <i className="bi bi-bell" aria-hidden="true" />
            <span>Alerts</span>
            {notifications && notifications.length > 0 && (
              <span className="arbio-tab-count is-warn">{notifications.length}</span>
            )}
          </button>

          <div
            ref={notifRef}
            id="team-notifs-popover"
            className="arbio-notif-popover"
            {...({ popover: 'auto' } as Record<string, string>)}
          >
            <div className="ark-card__head">
              <span className="ark-section-eyebrow">Team Alerts</span>
              <button
                type="button"
                className="btn ark-btn ark-btn-sm ark-btn-outline"
                style={{ minHeight: '1.7rem', padding: '0.15rem 0.5rem' }}
                aria-label="Close alerts"
                {...({ popovertarget: 'team-notifs-popover', popovertargetaction: 'hide' } as Record<string, string>)}
              >
                <i className="bi bi-x-lg" aria-hidden="true" />
              </button>
            </div>
            <div className="arbio-notif-list">
              {(!notifications || notifications.length === 0) && (
                <div className="p-4 text-center small arbio-subtle">No team alerts yet.</div>
              )}
              {notifications?.map((n) => (
                <div key={n.id} className="arbio-notif-row">
                  <div className="d-flex align-items-center justify-content-between gap-2">
                    <span className="ark-t-mono-11uc arbio-subtle">
                      {n.at} · {n.channel}
                      {n.person ? ` · ${n.person}` : ''}
                    </span>
                    {n.case_id && (
                      <button
                        type="button"
                        className="btn ark-btn ark-btn-sm ark-btn-outline"
                        style={{ minHeight: '1.6rem', padding: '0.1rem 0.5rem' }}
                        onClick={() => openCaseById(n.case_id!)}
                      >
                        Case #{n.case_id}
                      </button>
                    )}
                  </div>
                  <div className="small">{n.text}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="d-flex align-items-center gap-2">
            <label className="ark-t-mono-11uc arbio-subtle text-nowrap mb-0" htmlFor="actor">
              Signed in as
            </label>
            <input
              id="actor"
              type="text"
              className="form-control form-control-sm"
              style={{ width: 175 }}
              value={actor}
              onChange={(e) => {
                setActor(e.target.value)
                setActorName(e.target.value)
              }}
            />
          </div>
        </div>
      </header>

      {/* Single-row scrollable focusgroup tablist (activation selection because tabs change hash & fetch data) */}
      <div
        className="arbio-tablist"
        role="tablist"
        aria-label="Team tools"
        {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
      >
        {TABS.filter((t) => (t.key !== 'occupancy' || current?.has_occupancy) && (t.key !== 'finance' || current?.has_finance)).map((t) => {
          const isSelected = tab === t.key
          return (
            <button
              key={t.key}
              ref={(el) => {
                tabRefs.current[t.key] = el
              }}
              id={`team-tab-${t.key}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className="arbio-tab"
              onClick={() => openTab(t.key)}
              {...(isSelected ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
            >
              <i className={`bi ${t.icon}`} aria-hidden="true" />
              <span>{t.label}</span>
              {t.key === 'cases' && cases && <span className="arbio-tab-count">{cases.length}</span>}
              {t.key === 'knowledge' && (current?.knowledge_review ?? 0) > 0 && (
                <span className="arbio-tab-count is-warn">{current?.knowledge_review}</span>
              )}
            </button>
          )
        })}
      </div>

      {tab === 'schedule' && (
        <div role="tabpanel" aria-labelledby="team-tab-schedule" className="overflow-auto p-4">
          <TeamSchedule team={team} onOpenCase={openCaseById} />
        </div>
      )}
      {tab === 'occupancy' && (
        <div role="tabpanel" aria-labelledby="team-tab-occupancy" className="overflow-auto p-4">
          {current && !current.has_occupancy
            ? <div className="small arbio-subtle">This team has no occupancy view.</div>
            : <TeamOccupancy team={team} />}
        </div>
      )}
      {tab === 'finance' && (
        <div role="tabpanel" aria-labelledby="team-tab-finance" className="overflow-auto p-4">
          {current && !current.has_finance
            ? <div className="small arbio-subtle">The finance sheet belongs to FinOps.</div>
            : <TeamFinance team={team} />}
        </div>
      )}
      {tab === 'knowledge' && (
        <div role="tabpanel" aria-labelledby="team-tab-knowledge" className="overflow-auto p-4">
          <TeamKnowledge team={team} actor={actor} onChanged={reloadTeams} />
        </div>
      )}
      {tab === 'data' && (
        <div role="tabpanel" aria-labelledby="team-tab-data" className="overflow-auto p-4">
          <TeamData team={team} />
        </div>
      )}
      {tab === 'rules' && (
        <div role="tabpanel" aria-labelledby="team-tab-rules" className="overflow-auto p-4">
          <TeamRules team={team} actor={actor} />
        </div>
      )}

      {tab === 'cases' && (
        <div role="tabpanel" aria-labelledby="team-tab-cases" className="arbio-inbox-body">
          <aside className="arbio-inbox-list" aria-label="Team cases">
            <div className="arbio-filter-list align-items-center">
              <div
                className="d-inline-flex flex-nowrap gap-1"
                role="tablist"
                aria-label="Filter cases"
                {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
              >
                {(
                  [
                    { key: 'all', label: 'All', count: cases?.length ?? 0 },
                    { key: 'ok', label: 'To OK', count: okCount },
                    { key: 'overdue', label: 'Overdue', count: overdueCount },
                  ] as const
                ).map((f) => {
                  const isSelected = filter === f.key
                  return (
                    <button
                      key={f.key}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      className="arbio-filter-btn"
                      onClick={() => setFilter(f.key)}
                      {...(isSelected ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
                    >
                      {f.label} <span className="arbio-tabular opacity-75 ms-1">{f.count}</span>
                    </button>
                  )
                })}
              </div>
              {cases && (
                <button
                  type="button"
                  className="arbio-filter-btn ms-auto"
                  aria-pressed={includeClosed}
                  onClick={() => setIncludeClosed((v) => !v)}
                  title="Include closed cases in list"
                >
                  {includeClosed ? 'Hide closed' : '+ Closed'}
                </button>
              )}
            </div>

            <div className="arbio-case-scroll">
              {shown.length === 0 && (
                <div className="p-4 text-center small arbio-subtle">{cases ? 'No matching cases.' : 'Loading…'}</div>
              )}
              {shown.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`arbio-case-row prio-${c.priority} ${selected === c.id ? 'is-active' : ''}`}
                  onClick={() => setSelected(c.id)}
                  aria-current={selected === c.id ? 'true' : undefined}
                >
                  <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                    <span className={`arbio-pill ${priorityPillClass(c.priority)}`}>
                      <i className={`bi ${priorityIcon(c.priority)}`} aria-hidden="true" /> {c.priority}
                    </span>
                    <span className="ark-t-mono-11uc arbio-subtle">#{c.id}</span>
                    {c.pending_approvals > 0 && (
                      <span className="arbio-pill arbio-pill-ai">
                        <i className="bi bi-check2-circle" aria-hidden="true" /> OK needed
                      </span>
                    )}
                    {c.via_task && <span className="arbio-pill">task</span>}
                  </div>
                  <div className="small lh-sm mb-1" style={{ fontWeight: 500 }}>
                    {c.title}
                  </div>
                  <div className="small arbio-subtle">
                    {c.guest ?? c.unit ?? '—'} ·{' '}
                    <span
                      className="arbio-tabular"
                      style={c.overdue ? { color: 'var(--ark-urgent)', fontWeight: 500 } : undefined}
                    >
                      due {c.due_human}
                      {c.overdue ? ' · overdue' : ''}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </aside>

          <div className="arbio-inbox-detail">
            {selected ? (
              <CaseDetail id={selected} actor={actor} onChanged={refreshWorkspace} />
            ) : (
              <div className="p-5 text-center arbio-subtle small">
                {cases && cases.length > 0 ? 'No cases match the current filter.' : 'No open cases for this team.'}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

function CaseDetail({ id, actor, onChanged }: { id: number; actor: string; onChanged: () => void }) {
  const [d, reload] = usePoll<Detail>(`/api/cases/${id}`, 2500)
  const [reply, setReply] = useState('')
  const [note, setNote] = useState('')
  const [assist, setAssist] = useState<{ summary: string; next_steps: string[]; draft_reply: string }>()
  const [loadingAssist, setLoadingAssist] = useState(false)
  const [error, setError] = useState<string>()
  const convo = useRef<HTMLDivElement>(null)
  const { notify } = useToast()

  useEffect(() => {
    setAssist(undefined)
    setReply('')
    setNote('')
    setError(undefined)
  }, [id])

  const msgCount = d?.messages.length ?? 0
  useEffect(() => {
    if (convo.current) convo.current.scrollTop = convo.current.scrollHeight
  }, [id, msgCount])

  async function call(path: string, body: unknown, toastText?: string) {
    setError(undefined)
    try {
      await api(path, { body })
      reload()
      onChanged()
      if (toastText) notify(toastText, 'success')
    } catch (e) {
      const msg = (e as Error).message
      setError(msg)
      notify(msg, 'error')
    }
  }

  async function suggest() {
    setLoadingAssist(true)
    setError(undefined)
    try {
      const r = await api<{ summary: string; next_steps: string[]; draft_reply: string }>(`/api/cases/${id}/suggest_reply`, {
        body: {},
      })
      setAssist(r)
      if (r.draft_reply) setReply(r.draft_reply)
    } catch (e) {
      const msg = (e as Error).message
      setError(msg)
      notify(msg, 'error')
    } finally {
      setLoadingAssist(false)
    }
  }

  function handleSendReply(e: FormEvent) {
    e.preventDefault()
    if (!reply.trim()) return
    void call(`/api/cases/${id}/reply`, { text: reply, actor }, 'Reply sent to guest.')
    setReply('')
  }

  function handleAddNote(e: FormEvent) {
    e.preventDefault()
    if (!note.trim()) return
    void call(`/api/cases/${id}/note`, { text: note, actor }, 'Internal note saved.')
    setNote('')
  }

  if (!d || d.case.id !== id) {
    return <div className="p-5 text-center arbio-subtle small">Loading case…</div>
  }

  const c = d.case
  const pending = d.approvals.filter((a) => a.status === 'pending')
  const openTasks = d.tasks.filter((t) => t.status !== 'done').length

  return (
    <article>
      <header className="p-4 border-bottom d-flex flex-column gap-3">
        <div className="d-flex flex-wrap align-items-center gap-2 small">
          <span className={`arbio-pill ${priorityPillClass(c.priority)}`}>
            <i className={`bi ${priorityIcon(c.priority)}`} aria-hidden="true" /> {c.priority}
          </span>
          <span className="ark-t-mono-11uc arbio-subtle">
            #{c.id} · {c.category} · {c.team_label}
            {c.assignee ? ` · ${c.assignee}` : ''}
          </span>
          <span
            className="ms-auto ark-t-mono-11uc"
            style={c.overdue ? { color: 'var(--ark-urgent)' } : { color: 'var(--ark-text-subtle)' }}
          >
            <i className="bi bi-clock-history me-1" aria-hidden="true" />
            due {c.due_human}
            {c.overdue ? ' · overdue' : ''}
          </span>
        </div>

        <div className="d-flex flex-column gap-1">
          <h2 className="ark-t-display-24 mb-0">{c.title}</h2>
          {c.summary && (
            <p className="mb-0 small arbio-subtle" style={{ maxWidth: '84ch' }}>
              {c.summary}
            </p>
          )}
        </div>

        {d.reservation && (
          <div className="small arbio-subtle d-flex flex-wrap gap-2">
            <span>
              <i className="bi bi-person me-1" aria-hidden="true" />
              <span style={{ color: 'var(--ark-text-default)', fontWeight: 500 }}>{d.reservation.guest}</span>
            </span>
            <span>· {d.reservation.arrival} → {d.reservation.departure}</span>
            <span>· {d.reservation.channel}</span>
            <span>· speaks {d.reservation.language}</span>
            {d.reservation.guests?.children ? <span>· {d.reservation.guests.children} children</span> : null}
          </div>
        )}

        <div className="d-flex flex-wrap align-items-center gap-3 pt-1">
          <select
            aria-label="Case status"
            className="form-select form-select-sm w-auto"
            value={c.status}
            onChange={(e) =>
              void call(
                `/api/cases/${id}/status`,
                { status: e.target.value, actor },
                `Case #${id} marked ${STATUS_LABEL[e.target.value] ?? e.target.value}.`,
              )
            }
          >
            {Object.entries(STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>

          <label className="form-check form-check-inline mb-0 small d-inline-flex align-items-center gap-2">
            <input
              type="checkbox"
              className="form-check-input m-0"
              checked={c.fix_confirmed}
              onChange={(e) => void call(`/api/cases/${id}/flags`, { fix_confirmed: e.target.checked, actor })}
            />
            <span>Fix confirmed</span>
          </label>

          <label className="form-check form-check-inline mb-0 small d-inline-flex align-items-center gap-2">
            <input
              type="checkbox"
              className="form-check-input m-0"
              checked={c.guest_informed}
              onChange={(e) => void call(`/api/cases/${id}/flags`, { guest_informed: e.target.checked, actor })}
            />
            <span>Guest told</span>
          </label>

          <select
            aria-label="Move case to another team"
            className="form-select form-select-sm w-auto"
            value=""
            onChange={(e) => {
              if (e.target.value) {
                void call(
                  `/api/cases/${id}/reassign`,
                  { team: e.target.value, actor },
                  `Moved case #${id} to ${TEAM_SHORT[e.target.value] ?? e.target.value}.`,
                )
              }
            }}
          >
            <option value="">Move to team…</option>
            {Object.entries(TEAM_SHORT)
              .filter(([k]) => !['cleaning_partner', 'technician'].includes(k))
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>

          {c.next_followup && (
            <span className="arbio-pill arbio-pill-high">
              <i className="bi bi-bell" aria-hidden="true" /> Update due {c.next_followup}
            </span>
          )}
        </div>

        {error && (
          <div role="alert" className="ark-alert-error">
            <span className="d-inline-flex align-items-center gap-2">
              <i className="bi bi-exclamation-octagon-fill" aria-hidden="true" />
              <span>{error}</span>
            </span>
          </div>
        )}
      </header>

      {/* Human-in-the-loop Approval Band */}
      {pending.length > 0 && (
        <section className="arbio-approval-band p-4">
          <div className="d-flex flex-wrap align-items-baseline justify-content-between gap-2 mb-3">
            <span className="ark-section-eyebrow" style={{ color: 'var(--ark-text-default)' }}>
              Waiting for your OK
            </span>
            <span className="small arbio-subtle">Prepared by AI — requires human sign-off before execution</span>
          </div>
          <div className="d-flex flex-column gap-3">
            {pending.map((a) => (
              <ApprovalCard
                key={a.id}
                a={a}
                actor={actor}
                onDone={() => {
                  reload()
                  onChanged()
                }}
              />
            ))}
          </div>
        </section>
      )}

      <div className="arbio-case-cols">
        {/* Left: Ownership Tasks + Audit Log */}
        <section className="arbio-case-sec p-4">
          <div className="d-flex align-items-center justify-content-between gap-2 mb-3">
            <h3 className="ark-section-eyebrow mb-0">Tasks &amp; ownership</h3>
            <span className="ark-t-mono-11uc arbio-subtle">{openTasks} open</span>
          </div>

          {d.tasks.length === 0 && <p className="small arbio-subtle mb-0">No tasks assigned.</p>}
          {d.tasks.map((t) => (
            <label key={t.id} className={`arbio-task-row ${t.status === 'done' ? 'is-done' : ''}`}>
              <input
                type="checkbox"
                className="form-check-input mt-1 flex-shrink-0"
                checked={t.status === 'done'}
                onChange={(e) => void call(`/api/tasks/${t.id}/status`, { status: e.target.checked ? 'done' : 'open', actor })}
              />
              <div>
                <div className="arbio-task-desc small" style={{ fontWeight: 500 }}>
                  {t.description}
                </div>
                <div className="small arbio-subtle">
                  {TEAM_SHORT[t.team] ?? t.team}
                  {t.assignee ? ` · ${t.assignee}` : ''} · due {t.due}
                  {t.overdue && t.status !== 'done' && (
                    <span style={{ color: 'var(--ark-urgent)', fontWeight: 500 }}> · overdue</span>
                  )}
                </div>
                {t.job && <PartnerLine job={t.job} actor={actor} onDone={() => reload()} />}
              </div>
            </label>
          ))}

          <div className="mt-4 pt-3 border-top">
            <h3 className="ark-section-eyebrow mb-3">Audit history</h3>
            <div className="arbio-log-scroll">
              {d.log
                .filter((l) => l.kind !== 'message_out' && l.kind !== 'message_in')
                .map((l, i) => (
                  <div key={i} className="arbio-log-item">
                    <span className="ark-t-mono-11uc arbio-subtle me-2">{l.at}</span>
                    <span
                      style={{
                        fontWeight: 500,
                        color:
                          l.kind === 'escalation'
                            ? 'var(--ark-urgent)'
                            : l.kind === 'tool'
                              ? 'var(--ark-brand-ink)'
                              : 'var(--ark-text-default)',
                      }}
                    >
                      {l.actor}
                    </span>
                    : {l.text}
                    {l.data?.trace && (
                      <details className="mt-2">
                        <summary className="ark-t-mono-11uc arbio-subtle" style={{ cursor: 'pointer' }}>
                          AI steps ({l.data.trace.length}
                          {l.data.confidence !== undefined ? `, confidence ${l.data.confidence}` : ''})
                        </summary>
                        <div className="ark-inset mt-2 d-flex flex-column gap-1">
                          {l.data.policy && l.data.policy.length > 0 && (
                            <div className="small mb-1">
                              <span style={{ fontWeight: 500 }}>Rules applied:</span> {l.data.policy.join('; ')}
                            </div>
                          )}
                          {l.data.trace.map((step, j) => (
                            <div key={j} className="arbio-mono arbio-subtle">
                              → {step.tool}({JSON.stringify(step.args).slice(0, 160)})
                              {step.result ? ` ⇒ ${String(step.result).slice(0, 200)}` : ''}
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </div>
                ))}
            </div>

            <form onSubmit={handleAddNote} className="d-flex gap-2 mt-3">
              <label htmlFor={`case-note-${id}`} className="visually-hidden">
                Internal note
              </label>
              <input
                id={`case-note-${id}`}
                type="text"
                className="form-control form-control-sm"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Add internal note…"
              />
              <button type="submit" className="btn ark-btn ark-btn-sm ark-btn-outline" disabled={!note.trim()}>
                Add note
              </button>
            </form>
          </div>
        </section>

        {/* Right: Guest Conversation + AI Copilot */}
        <section className="arbio-case-sec p-4">
          <h3 className="ark-section-eyebrow mb-3">Guest conversation</h3>
          {!d.reservation && (
            <p className="small arbio-subtle mb-0">
              This case is not linked to a guest reservation (for example a smart-lock or double-booking alert).
            </p>
          )}
          {d.reservation && (
            <>
              <div
                ref={convo}
                className="d-flex flex-column gap-3 overflow-auto mb-3 pe-1"
                style={{ maxHeight: 360 }}
                aria-live="polite"
              >
                {d.messages.slice(-14).map((m, i) => (
                  <div
                    key={i}
                    className={`arbio-bubble ${
                      m.incoming
                        ? 'arbio-bubble-team-in'
                        : m.from === 'Arbio AI' || m.from.startsWith('Arbio (automatic')
                          ? 'arbio-bubble-team-ai'
                          : 'arbio-bubble-team-out'
                    }`}
                  >
                    <div className="arbio-bubble-meta arbio-tabular mt-0 mb-1">
                      {m.incoming ? 'Guest' : m.from} · {m.at}
                    </div>
                    <div>{m.text}</div>
                  </div>
                ))}
              </div>

              {assist && (
                <div className="arbio-briefing-card small mb-3">
                  <div className="ark-t-mono-11uc mb-2 d-inline-flex align-items-center gap-2">
                    <i className="bi bi-stars" aria-hidden="true" /> AI briefing
                  </div>
                  <div>{assist.summary}</div>
                  {assist.next_steps?.length > 0 && (
                    <ol className="mb-0 mt-2 ps-3">
                      {assist.next_steps.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ol>
                  )}
                </div>
              )}

              <form onSubmit={handleSendReply} className="d-flex flex-column gap-3">
                <label htmlFor={`case-reply-${id}`} className="visually-hidden">
                  Reply to the guest
                </label>
                <textarea
                  id={`case-reply-${id}`}
                  className="form-control arbio-autogrow"
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="Reply to the guest… (Enter to send, Shift+Enter for new line)"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
                      e.currentTarget.form?.requestSubmit()
                    }
                  }}
                />
                <div className="d-flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn ark-btn ark-btn-sm ark-btn-outline"
                    disabled={loadingAssist}
                    onClick={suggest}
                  >
                    <i className="bi bi-stars" aria-hidden="true" />
                    {loadingAssist ? 'Thinking…' : 'Brief me + draft'}
                  </button>
                  <button
                    type="submit"
                    className="btn ark-btn ark-btn-sm ark-btn-brand"
                    disabled={!reply.trim()}
                  >
                    <i className="bi bi-send-fill" aria-hidden="true" /> Send to guest
                  </button>
                </div>
              </form>
            </>
          )}
        </section>
      </div>
    </article>
  )
}

function approvalTitle(a: Approval): string {
  const p = a.params
  switch (a.action) {
    case 'send_guest_message':
      return 'Send this message to the guest'
    case 'send_external_message':
      return `Send this email to ${String(p.to ?? 'an outside party')}`
    case 'compensation':
      return `Give the guest ${String(p.amount ?? '?')} EUR compensation`
    case 'payment_link':
      return `Send a payment link for ${String(p.amount ?? '?')} EUR (${String(p.purpose ?? '')})`
    case 'spend':
      return `Spend ${String(p.amount ?? '?')} EUR`
    case 'backup_access':
      return 'Give the guest the key box code'
    default:
      return a.action.split('_').join(' ')
  }
}

function ApprovalCard({ a, actor, onDone }: { a: Approval; actor: string; onDone: () => void }) {
  const initialText = typeof a.params.text === 'string' ? a.params.text : ''
  const [text, setText] = useState<string>(initialText)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string>()
  const editable = typeof a.params.text === 'string'
  const { notify } = useToast()

  async function decide(kind: 'approve' | 'reject') {
    setBusy(true)
    setErr(undefined)
    try {
      await api(`/api/approvals/${a.id}/${kind}`, {
        body: { actor, text: editable && text !== initialText ? text : null },
      })
      notify(kind === 'approve' ? 'Action approved and executed.' : 'Action rejected.', kind === 'approve' ? 'success' : 'info')
      onDone()
    } catch (e) {
      const msg = (e as Error).message
      setErr(msg)
      notify(msg, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="arbio-approval-card d-flex flex-column gap-3">
      <div className="d-flex flex-wrap align-items-baseline justify-content-between gap-2">
        <span style={{ fontWeight: 500 }}>{approvalTitle(a)}</span>
        <span className="ark-t-mono-11uc arbio-subtle">
          prepared by {a.requested_by} · {a.created_at}
        </span>
      </div>
      <div className="small">{a.reason}</div>
      {a.action === 'spend' && typeof a.params.purpose === 'string' && (
        <div className="small arbio-subtle">{a.params.purpose}</div>
      )}
      {editable && (
        <div className="d-flex flex-column gap-2">
          <label htmlFor={`approval-text-${a.id}`} className="visually-hidden">
            Message to approve
          </label>
          <textarea
            id={`approval-text-${a.id}`}
            className="form-control form-control-sm arbio-autogrow"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {text.includes('[door code') && (
            <div className="small arbio-subtle">
              <i className="bi bi-lock-fill me-1" aria-hidden="true" />
              The code is filled in by the server when sent. The AI never sees it.
            </div>
          )}
        </div>
      )}
      <div className="d-flex flex-wrap align-items-center gap-2">
        <button type="button" className="btn ark-btn ark-btn-sm ark-btn-brand" disabled={busy} onClick={() => void decide('approve')}>
          <i className="bi bi-check-lg" aria-hidden="true" />
          {editable ? 'Approve and send' : 'Approve'}
        </button>
        <button
          type="button"
          className="btn ark-btn ark-btn-sm ark-btn-danger"
          disabled={busy}
          onClick={() => void decide('reject')}
        >
          Reject
        </button>
        {err && (
          <span role="alert" className="small" style={{ color: 'var(--ark-urgent)' }}>
            {err}
          </span>
        )}
      </div>
    </div>
  )
}


/** Partner job behind a case task: who does it, what they reported, and assigning a partner (with a suggestion). */
function PartnerLine({ job, actor, onDone }: { job: PartnerJob; actor: string; onDone: () => void }) {
  const [pick, setPick] = useState<string>(job.suggested_key ?? job.choices[0]?.key ?? '')
  const [busy, setBusy] = useState(false)
  async function assign(e: RMouseEvent) {
    e.preventDefault()
    if (!pick) return
    setBusy(true)
    try { await api(`/api/jobs/${job.id}/assign`, { body: { partner_key: pick, actor } }); onDone() } finally { setBusy(false) }
  }
  const stop = (e: SyntheticEvent) => e.preventDefault()
  if (job.partner) {
    const st = job.partner_status
    return (
      <div className="arbio-partner-line">
        <i className="bi bi-person-gear" aria-hidden="true" />
        <span>{job.partner}</span>
        <span className={`arbio-pill ${st === 'done' ? 'arbio-pill-ok' : st === 'problem' ? 'arbio-pill-urgent' : st === 'new' ? 'arbio-pill-high' : 'arbio-pill-medium'}`}>
          {PARTNER_STATUS[st] ?? st}
        </span>
        {job.done_note && <span className="arbio-subtle">“{job.done_note}”</span>}
      </div>
    )
  }
  return (
    <div className="arbio-partner-line" onClick={stop}>
      <i className="bi bi-person-gear" aria-hidden="true" />
      <span className="arbio-subtle">No partner yet</span>
      <select className="form-select form-select-sm w-auto arbio-fin-select" aria-label="Choose partner" value={pick}
        onChange={(e) => setPick(e.target.value)} onClick={stop}>
        {job.choices.map((c) => <option key={c.key} value={c.key}>{c.name}{c.key === job.suggested_key ? ' (suggested)' : ''}</option>)}
      </select>
      <button type="button" className="btn ark-btn ark-btn-sm ark-btn-primary" disabled={busy || !pick} onClick={assign}>Assign</button>
    </div>
  )
}
