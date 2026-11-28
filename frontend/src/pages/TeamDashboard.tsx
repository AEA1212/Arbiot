import { useEffect, useRef, useState } from 'react'
import { api, getActor, setActorName, TEAM_SHORT, usePoll } from '../api'
import { TeamData, TeamKnowledge, TeamRules, TeamSchedule } from './TeamTools'

export interface Team {
  key: string; label: string; open: number; urgent: number; approvals: number; open_tasks: number
  is_open: boolean; on_duty: string[]; oncall: string | null; oncall_note?: string; knowledge_review?: number
}
interface CaseRow {
  id: number; title: string; category: string; priority: string; status: string; team: string; team_label: string
  assignee: string | null; unit: string | null; guest: string | null; due_human: string; overdue: boolean
  needs_human: boolean; created_by: string; open_tasks: number; pending_approvals: number; via_task?: boolean
  fix_confirmed: boolean; guest_informed: boolean; next_followup: string | null; summary?: string
}
interface Approval {
  id: number; case_id: number | null; case_title: string | null; team: string; action: string
  params: Record<string, any>; reason: string; requested_by: string; status: string; created_at: string
}
interface Detail {
  case: CaseRow
  reservation: { guest: string; language: string; channel: string; arrival: string; departure: string; state: string; guests: any } | null
  tasks: { id: number; team: string; assignee: string | null; description: string; status: string; due: string; overdue: boolean }[]
  log: { at: string; actor: string; kind: string; text: string; data: any }[]
  approvals: Approval[]
  messages: { at: string; incoming: boolean; from: string; text: string }[]
}

const STATUS_LABEL: Record<string, string> = {
  open: 'Open', in_progress: 'In progress', waiting_external: 'Waiting for partner', waiting_guest: 'Waiting for guest',
  resolved_pending_confirmation: 'Fixed, waiting for confirmation', closed: 'Closed',
}
type Filter = 'all' | 'ok' | 'overdue'
type TabKey = 'cases' | 'schedule' | 'knowledge' | 'data' | 'rules'
const TABS: { key: TabKey; label: string }[] = [
  { key: 'cases', label: 'Cases' },
  { key: 'schedule', label: 'Schedule' },
  { key: 'knowledge', label: 'Knowledge' },
  { key: 'data', label: 'Data' },
  { key: 'rules', label: 'Rules & settings' },
]
function tabFromHash(): TabKey {
  const h = window.location.hash.replace('#', '') as TabKey
  return TABS.some((t) => t.key === h) ? h : 'cases'
}

/** One team's own dashboard (opened at /team/<key>): case list and the open case in one window. */
export default function TeamDashboard({ team }: { team: string }) {
  const [teams] = usePoll<Team[]>('/api/teams', 3000)
  const [cases] = usePoll<CaseRow[]>(`/api/teams/${team}/cases`, 3000)
  const [selected, setSelected] = useState<number | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [actor, setActor] = useState(getActor())
  const [tab, setTab] = useState<TabKey>(tabFromHash)
  const current = teams?.find((t) => t.key === team)

  function openTab(t: TabKey) {
    setTab(t)
    try { history.replaceState(null, '', t === 'cases' ? window.location.pathname : `#${t}`) } catch { /* ignore */ }
  }
  useEffect(() => {
    const on = () => setTab(tabFromHash())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])

  useEffect(() => { setSelected(null) }, [team])
  useEffect(() => {
    if (cases && cases.length && (selected === null || !cases.some((c) => c.id === selected))) setSelected(cases[0].id)
  }, [cases, selected])
  useEffect(() => { if (current) document.title = `${current.label} · Arbiot` }, [current])

  if (teams && !current) return <div className="panel empty">Unknown team “{team}”. <a href="/">Back to the overview</a></div>

  const shown = (cases ?? []).filter((c) => filter === 'all' || (filter === 'ok' ? c.pending_approvals > 0 : c.overdue))
  const okCount = cases?.filter((c) => c.pending_approvals > 0).length ?? 0
  const overdueCount = cases?.filter((c) => c.overdue).length ?? 0

  return (
    <section className="inbox">
      <header className="inbox-head">
        <div>
          <div className="inbox-title">{current?.label ?? '…'}</div>
          {current && (
            <div className="small muted">
              {current.is_open ? '🟢 Open now' : '⚪ Closed now'}
              {current.on_duty.length > 0 && <> · on duty <b>{current.on_duty.join(', ')}</b></>}
              {current.oncall && <> · on call <b>{current.oncall}</b></>}
            </div>
          )}
        </div>
        <div className="row" style={{ marginLeft: 'auto' }}>
          <label className="small muted" htmlFor="actor">Signed in as</label>
          <input id="actor" style={{ width: 170 }} value={actor} onChange={(e) => { setActor(e.target.value); setActorName(e.target.value) }} />
        </div>
      </header>
      <nav className="team-tabs" role="tablist" aria-label="Team tools">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} className={`team-tab ${tab === t.key ? 'on' : ''}`} onClick={() => openTab(t.key)}>
            {t.label}
            {t.key === 'cases' && cases && <span className="count">{cases.length}</span>}
            {t.key === 'knowledge' && (current?.knowledge_review ?? 0) > 0 && <span className="count warn">{current?.knowledge_review}</span>}
          </button>
        ))}
      </nav>

      {tab === 'schedule' && <div className="tool-body"><TeamSchedule team={team} onOpenCase={(id) => { setSelected(id); setFilter('all'); openTab('cases') }} /></div>}
      {tab === 'knowledge' && <div className="tool-body"><TeamKnowledge team={team} actor={actor} /></div>}
      {tab === 'data' && <div className="tool-body"><TeamData team={team} /></div>}
      {tab === 'rules' && <div className="tool-body"><TeamRules team={team} actor={actor} /></div>}
      {tab === 'cases' && <div className="inbox-body">
        <aside className="inbox-list" aria-label="Cases">
          <div className="filters" role="tablist">
            <button role="tab" aria-selected={filter === 'all'} className={`filter ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>All <span>{cases?.length ?? 0}</span></button>
            <button role="tab" aria-selected={filter === 'ok'} className={`filter ${filter === 'ok' ? 'on' : ''}`} onClick={() => setFilter('ok')}>Waiting for OK <span>{okCount}</span></button>
            <button role="tab" aria-selected={filter === 'overdue'} className={`filter ${filter === 'overdue' ? 'on' : ''}`} onClick={() => setFilter('overdue')}>Overdue <span>{overdueCount}</span></button>
          </div>
          <div className="case-list">
            {shown.length === 0 && <div className="empty">{cases ? 'Nothing here.' : 'Loading…'}</div>}
            {shown.map((c) => (
              <button key={c.id} className={`case-item ${selected === c.id ? 'active' : ''} ${c.overdue ? 'overdue' : ''} prio-${c.priority}`}
                onClick={() => setSelected(c.id)} aria-current={selected === c.id}>
                <div className="row small">
                  <span className={`badge ${c.priority}`}>{c.priority}</span>
                  <span className="muted">#{c.id}</span>
                  {c.pending_approvals > 0 && <span className="badge ai">waiting for OK</span>}
                  {c.via_task && <span className="badge">task for you</span>}
                </div>
                <div className="title">{c.title}</div>
                <div className="small muted">
                  {c.guest ?? c.unit ?? '—'} · <span className="due">due {c.due_human}{c.overdue ? ' · overdue' : ''}</span>
                </div>
              </button>
            ))}
          </div>
        </aside>
        <div className="inbox-detail">
          {selected ? <CaseDetail id={selected} actor={actor} /> : <div className="empty">No open cases for this team.</div>}
        </div>
      </div>}
    </section>
  )
}

function CaseDetail({ id, actor }: { id: number; actor: string }) {
  const [d, reload] = usePoll<Detail>(`/api/cases/${id}`, 2500)
  const [reply, setReply] = useState('')
  const [note, setNote] = useState('')
  const [assist, setAssist] = useState<{ summary: string; next_steps: string[]; draft_reply: string }>()
  const [loadingAssist, setLoadingAssist] = useState(false)
  const [error, setError] = useState<string>()
  const convo = useRef<HTMLDivElement>(null)

  useEffect(() => { setAssist(undefined); setReply(''); setNote(''); setError(undefined) }, [id])
  // newest message in view when a case opens or a message arrives
  const msgCount = d?.messages.length ?? 0
  useEffect(() => { if (convo.current) convo.current.scrollTop = convo.current.scrollHeight }, [id, msgCount])

  async function call(path: string, body: unknown) {
    setError(undefined)
    try { await api(path, { body }); reload() } catch (e) { setError((e as Error).message) }
  }
  async function suggest() {
    setLoadingAssist(true)
    try {
      const r = await api<{ summary: string; next_steps: string[]; draft_reply: string }>(`/api/cases/${id}/suggest_reply`, { body: {} })
      setAssist(r)
      if (r.draft_reply) setReply(r.draft_reply)
    } catch (e) { setError((e as Error).message) } finally { setLoadingAssist(false) }
  }
  if (!d || d.case.id !== id) return <div className="empty">Loading…</div>
  const c = d.case
  const pending = d.approvals.filter((a) => a.status === 'pending')
  const openTasks = d.tasks.filter((t) => t.status !== 'done').length

  return (
    <article className="case">
      <header className="case-head">
        <div className="row small">
          <span className={`badge ${c.priority}`}>{c.priority}</span>
          <span className="muted">#{c.id} · {c.category} · {c.team_label}{c.assignee ? ` · ${c.assignee}` : ''}</span>
          <span className={`due-pill ${c.overdue ? 'late' : ''}`}>due {c.due_human}{c.overdue ? ' · overdue' : ''}</span>
        </div>
        <h2>{c.title}</h2>
        {c.summary && <p className="case-summary">{c.summary}</p>}
        {d.reservation && (
          <div className="small muted">
            Guest <b>{d.reservation.guest}</b> · {d.reservation.arrival} → {d.reservation.departure} · {d.reservation.channel} · speaks {d.reservation.language}
            {d.reservation.guests?.children ? ` · ${d.reservation.guests.children} children` : ''}
          </div>
        )}
        <div className="row case-controls">
          <select aria-label="Status" value={c.status} onChange={(e) => call(`/api/cases/${id}/status`, { status: e.target.value, actor })}>
            {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <label className="row small"><input type="checkbox" checked={c.fix_confirmed}
            onChange={(e) => call(`/api/cases/${id}/flags`, { fix_confirmed: e.target.checked, actor })} /> Fix confirmed</label>
          <label className="row small"><input type="checkbox" checked={c.guest_informed}
            onChange={(e) => call(`/api/cases/${id}/flags`, { guest_informed: e.target.checked, actor })} /> Guest told</label>
          <select aria-label="Move to team" value="" onChange={(e) => { if (e.target.value) call(`/api/cases/${id}/reassign`, { team: e.target.value, actor }) }}>
            <option value="">Move to team…</option>
            {Object.entries(TEAM_SHORT).filter(([k]) => !['cleaning_partner', 'technician'].includes(k)).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {c.next_followup && <span className="badge high">guest expects an update by {c.next_followup}</span>}
        </div>
        {error && <div className="error small">{error}</div>}
      </header>

      {pending.length > 0 && (
        <section className="case-sec">
          <h3>Waiting for your OK <span className="muted small">the AI prepared this but may not do it alone</span></h3>
          <div className="stack">{pending.map((a) => <ApprovalCard key={a.id} a={a} actor={actor} onDone={reload} />)}</div>
        </section>
      )}

      <div className="case-cols">
        <section className="case-sec">
          <h3>Who still has to do what <span className="muted small">{openTasks} open</span></h3>
          {d.tasks.length === 0 && <div className="muted small">No tasks.</div>}
          {d.tasks.map((t) => (
            <label key={t.id} className={`task ${t.status === 'done' ? 'done' : ''}`}>
              <input type="checkbox" checked={t.status === 'done'}
                onChange={(e) => call(`/api/tasks/${t.id}/status`, { status: e.target.checked ? 'done' : 'open', actor })} />
              <div>
                <div className="desc">{t.description}</div>
                <div className="small muted">{TEAM_SHORT[t.team] ?? t.team}{t.assignee ? ` · ${t.assignee}` : ''} · due {t.due}
                  {t.overdue && t.status !== 'done' && <span className="error"> · overdue</span>}</div>
              </div>
            </label>
          ))}

          <h3 style={{ marginTop: 16 }}>History</h3>
          <div className="log">
            {d.log.filter((l) => l.kind !== 'message_out' && l.kind !== 'message_in').map((l, i) => (
              <div key={i} className={`log-item ${l.kind}`}>
                <span className="muted">{l.at}</span> <span className="who">{l.actor}</span>: {l.text}
                {l.data?.trace && (
                  <details><summary className="small">AI steps ({l.data.trace.length}{l.data.confidence !== undefined ? `, confidence ${l.data.confidence}` : ''})</summary>
                    {l.data.policy?.length > 0 && <div className="small">Rules applied: {l.data.policy.join('; ')}</div>}
                    {l.data.trace.map((t: any, j: number) => (
                      <div key={j} className="mono">→ {t.tool}({JSON.stringify(t.args).slice(0, 160)}){t.result ? ` ⇒ ${String(t.result).slice(0, 200)}` : ''}</div>
                    ))}
                  </details>
                )}
              </div>
            ))}
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <input aria-label="Internal note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Internal note…" style={{ flex: 1 }} />
            <button className="btn" disabled={!note.trim()} onClick={() => { call(`/api/cases/${id}/note`, { text: note, actor }); setNote('') }}>Add note</button>
          </div>
        </section>

        <section className="case-sec">
          <h3>Guest conversation</h3>
          {!d.reservation && <div className="muted small">This case has no guest (for example a lock or a booking problem).</div>}
          {d.reservation && (
            <>
              <div className="convo" ref={convo}>
                {d.messages.slice(-14).map((m, i) => (
                  <div key={i} className={`bubble ${m.incoming ? 'in' : m.from === 'Arbio AI' ? 'ai' : 'out'}`}>
                    <div className="bubble-meta">{m.incoming ? 'Guest' : m.from} · {m.at}</div>
                    {m.text}
                  </div>
                ))}
              </div>
              {assist && (
                <div className="briefing small">
                  <b>AI briefing</b><div>{assist.summary}</div>
                  {assist.next_steps?.length > 0 && <ol>{assist.next_steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
                </div>
              )}
              <textarea aria-label="Reply to the guest" value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply to the guest…" />
              <div className="row" style={{ marginTop: 6 }}>
                <button className="btn ai" disabled={loadingAssist} onClick={suggest}>{loadingAssist ? 'Thinking…' : '✨ Brief me + draft reply'}</button>
                <button className="btn primary" disabled={!reply.trim()} onClick={() => { call(`/api/cases/${id}/reply`, { text: reply, actor }); setReply('') }}>Send to guest</button>
              </div>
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
    case 'send_guest_message': return 'Send this message to the guest'
    case 'send_external_message': return `Send this email to ${p.to ?? 'an outside party'}`
    case 'compensation': return `Give the guest ${p.amount ?? '?'} EUR compensation`
    case 'payment_link': return `Send a payment link for ${p.amount ?? '?'} EUR (${p.purpose ?? ''})`
    case 'spend': return `Spend ${p.amount ?? '?'} EUR`
    case 'backup_access': return 'Give the guest the key box code'
    default: return a.action.split('_').join(' ')
  }
}

function ApprovalCard({ a, actor, onDone }: { a: Approval; actor: string; onDone: () => void }) {
  const [text, setText] = useState<string>(a.params.text ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string>()
  const editable = typeof a.params.text === 'string'
  async function decide(kind: 'approve' | 'reject') {
    setBusy(true)
    setErr(undefined)
    try {
      await api(`/api/approvals/${a.id}/${kind}`, { body: { actor, text: editable && text !== a.params.text ? text : null } })
      onDone()
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="approval">
      <div className="row"><b>{approvalTitle(a)}</b><span className="muted small">prepared by {a.requested_by} · {a.created_at}</span></div>
      <div className="small">{a.reason}</div>
      {a.action === 'spend' && a.params.purpose && <div className="small muted">{a.params.purpose}</div>}
      {editable && <textarea aria-label="Message to approve" value={text} onChange={(e) => setText(e.target.value)} style={{ minHeight: 90 }} />}
      {editable && text.includes('[door code') && <div className="small muted">The code is filled in by the system when sent. The AI never sees it.</div>}
      <div className="row">
        <button className="btn primary" disabled={busy} onClick={() => decide('approve')}>{editable ? 'Approve and send' : 'Approve'}</button>
        <button className="btn danger" disabled={busy} onClick={() => decide('reject')}>Reject</button>
        {err && <span className="error small">{err}</span>}
      </div>
    </div>
  )
}
