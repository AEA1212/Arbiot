import { useEffect, useState } from 'react'
import { api, usePoll } from '../api'

/* ------------------------------------------------------------------ knowledge */
interface Entry {
  id: string; title: string; state: string; ai_eligible: boolean; body: string; created: string; expires: string
  expires_soon: boolean; dispute_note: string | null; source: string; updated_by: string | null; scopes: string[]; owners: string[]
}
interface Suggestion { id: number; title: string; body: string; scope: string | null; expires: string; replaces: string | null; case_id: number | null; created: string; by: string }
interface KnowledgeView { entries: Entry[]; suggestions: Suggestion[]; places: { id: string; name: string; layer: string }[]; ttl_days: number }

const STATE_BADGE: Record<string, string> = { disputed: 'urgent', expired: 'high', active: 'ok', stale: '' }
const STATE_TEXT: Record<string, string> = {
  disputed: 'A guest said this is wrong', expired: 'Expired, not used by the AI', active: 'Used by the AI', stale: 'Retired',
}

export function TeamKnowledge({ team, actor }: { team: string; actor: string }) {
  const [v, reload] = usePoll<KnowledgeView>(`/api/teams/${team}/knowledge`, 5000)
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState({ title: '', body: '' })
  const [adding, setAdding] = useState(false)
  const [nw, setNw] = useState({ title: '', body: '', scope_id: '' })
  const [msg, setMsg] = useState<string>()

  async function run(fn: () => Promise<unknown>, ok?: string) {
    setMsg(undefined)
    try { await fn(); if (ok) setMsg(ok); reload() } catch (e) { setMsg((e as Error).message) }
  }
  if (!v) return <div className="empty">Loading…</div>

  return (
    <div className="stack">
      {v.suggestions.length > 0 && (
        <section className="tool-sec">
          <h3>Suggested by the AI <span className="muted small">nothing is used until your team approves it</span></h3>
          <div className="stack">
            {v.suggestions.map((s) => (
              <div key={s.id} className="approval">
                <div className="row"><b>{s.title}</b><span className="muted small">for {s.scope ?? 'all'} · valid until {s.expires}{s.case_id ? ` · from case #${s.case_id}` : ''}</span></div>
                <pre className="small" style={{ whiteSpace: 'pre-wrap', margin: 0, font: 'inherit' }}>{s.body}</pre>
                <div className="row">
                  <button className="btn primary sm" onClick={() => run(() => api(`/api/knowledge/suggestions/${s.id}/approve`, { body: { actor } }), 'Added to the knowledge.')}>Approve</button>
                  <button className="btn danger sm" onClick={() => run(() => api(`/api/knowledge/suggestions/${s.id}/reject`, { body: { actor } }))}>Reject</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="tool-sec">
        <div className="row">
          <h3 style={{ margin: 0 }}>Our knowledge <span className="muted small">{v.entries.length} entries · each one expires after {v.ttl_days} days unless re-checked</span></h3>
          <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => setAdding(!adding)}>{adding ? 'Cancel' : '+ New entry'}</button>
        </div>
        {adding && (
          <div className="approval" style={{ marginTop: 10 }}>
            <input aria-label="Title" placeholder="Title, e.g. Loft 31: boiler F.28" value={nw.title} onChange={(e) => setNw({ ...nw, title: e.target.value })} />
            <select aria-label="Applies to" value={nw.scope_id} onChange={(e) => setNw({ ...nw, scope_id: e.target.value })}>
              <option value="">Applies to: everything</option>
              {v.places.map((p) => <option key={p.id} value={p.id}>{p.layer}: {p.name}</option>)}
            </select>
            <textarea aria-label="Text" placeholder="What guests or colleagues need to know. Door or key box codes are moved to the vault automatically." value={nw.body} onChange={(e) => setNw({ ...nw, body: e.target.value })} style={{ minHeight: 110 }} />
            <div className="row">
              <button className="btn primary" disabled={!nw.title.trim() || !nw.body.trim()} onClick={() => run(async () => {
                const r = await api<{ codes_moved_to_vault: number }>(`/api/teams/${team}/knowledge`, { body: { ...nw, scope_id: nw.scope_id || null, actor } })
                setNw({ title: '', body: '', scope_id: '' }); setAdding(false)
                if (r.codes_moved_to_vault) setMsg(`Saved. ${r.codes_moved_to_vault} code(s) were moved to the vault and hidden from the AI.`)
              })}>Save entry</button>
            </div>
          </div>
        )}
        {msg && <div className="small" style={{ marginTop: 8 }}>{msg}</div>}
        <div className="kn-list">
          {v.entries.map((e) => (
            <div key={e.id} className={`kn ${e.state}`}>
              <div className="row">
                <b>{e.title}</b>
                <span className={`badge ${STATE_BADGE[e.state] ?? ''}`}>{STATE_TEXT[e.state] ?? e.state}</span>
                {!e.ai_eligible && <span className="badge">not for the AI</span>}
                <span className="muted small" style={{ marginLeft: 'auto' }}>
                  {e.scopes.join(', ') || 'everything'} · written {e.created} · <span style={{ color: e.expires_soon ? 'var(--high)' : undefined }}>expires {e.expires}</span>
                </span>
              </div>
              <div className="small muted">Maintained by {e.owners.join(' + ')}{e.updated_by ? ` · last edit ${e.updated_by}` : ''}</div>
              {e.dispute_note && <div className="small error">{e.dispute_note}</div>}
              {editing === e.id ? (
                <div className="stack" style={{ marginTop: 6 }}>
                  <input aria-label="Title" value={draft.title} onChange={(x) => setDraft({ ...draft, title: x.target.value })} />
                  <textarea aria-label="Text" value={draft.body} onChange={(x) => setDraft({ ...draft, body: x.target.value })} style={{ minHeight: 140 }} />
                  <div className="row">
                    <button className="btn primary sm" onClick={() => run(async () => { await api(`/api/knowledge/${e.id}`, { method: 'PUT', body: { ...draft, actor } }); setEditing(null) }, 'Saved and re-checked: the expiry starts again.')}>Save &amp; mark checked</button>
                    <button className="btn sm" onClick={() => setEditing(null)}>Cancel</button>
                  </div>
                </div>
              ) : (
                <details><summary className="small">Text</summary><pre className="small" style={{ whiteSpace: 'pre-wrap', font: 'inherit' }}>{e.body}</pre></details>
              )}
              {editing !== e.id && (
                <div className="row" style={{ marginTop: 4 }}>
                  <button className="btn sm" onClick={() => { setEditing(e.id); setDraft({ title: e.title, body: e.body }) }}>Edit</button>
                  {e.state !== 'active' && <button className="btn sm" onClick={() => run(() => api(`/api/knowledge/${e.id}/state`, { body: { state: 'active', extend_days: v.ttl_days, actor } }), 'Marked as checked.')}>Still correct</button>}
                  {e.state !== 'stale' && <button className="btn sm danger" onClick={() => run(() => api(`/api/knowledge/${e.id}/state`, { body: { state: 'stale', actor } }))}>Retire</button>}
                </div>
              )}
            </div>
          ))}
          {v.entries.length === 0 && <div className="muted small">This team has no knowledge entries.</div>}
        </div>
      </section>
    </div>
  )
}

/* ------------------------------------------------------------------ data */
interface TableInfo { key: string; label: string }
interface TableData { key: string; label: string; columns: string[]; rows: (string | number | null)[][]; note?: string }

export function TeamData({ team }: { team: string }) {
  const [tables] = usePoll<TableInfo[]>(`/api/teams/${team}/data`, 60000)
  const [sel, setSel] = useState<string>()
  const [q, setQ] = useState('')
  const key = sel ?? tables?.[0]?.key
  const [data] = usePoll<TableData>(key ? `/api/teams/${team}/data/${key}` : null, 5000)
  useEffect(() => { setSel(undefined); setQ('') }, [team])

  const rows = (data?.rows ?? []).filter((r) => !q || r.join(' ').toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="stack">
      <div className="row">
        <div className="filters" style={{ border: 0, padding: 0 }}>
          {tables?.map((t) => (
            <button key={t.key} className={`filter ${key === t.key ? 'on' : ''}`} onClick={() => setSel(t.key)}>{t.label}</button>
          ))}
        </div>
        <input aria-label="Search" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220, marginLeft: 'auto' }} />
      </div>
      <div className="small muted">
        Read-only view of the database for this team{data?.note ? ` · ${data.note}` : ''} · {rows.length} rows. Phone numbers, e-mails and codes are not shown.
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr>{data?.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="small">{c === null || c === undefined ? '–' : String(c)}</td>)}</tr>)}
          </tbody>
        </table>
        {data && rows.length === 0 && <div className="empty">No rows.</div>}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ rules */
interface Param { key: string; label: string; kind: 'number' | 'bool'; value: number | boolean; default: number | boolean; unit: string; help: string; updated_by: string | null; updated_at: string | null }
interface Rule { rule: string; title: string; does: string; shared: boolean; owners: string[]; params: Param[] }

export function TeamRules({ team, actor }: { team: string; actor: string }) {
  const [rules, reload] = usePoll<Rule[]>(`/api/teams/${team}/rules`, 8000)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<Record<string, string>>({})

  async function save(p: Param, value: number | boolean, rule: string) {
    try {
      await api(`/api/settings/${p.key}`, { method: 'PUT', body: { team, value, actor } })
      setMsg({ ...msg, [rule]: 'Saved. The backend uses it from the next event.' })
      setEdits((e) => { const n = { ...e }; delete n[p.key]; return n })
      reload()
    } catch (e) { setMsg({ ...msg, [rule]: (e as Error).message }) }
  }
  if (!rules) return <div className="empty">Loading…</div>
  const own = rules.filter((r) => !r.shared), shared = rules.filter((r) => r.shared)

  const card = (r: Rule) => (
    <div key={r.rule} className="rule">
      <div className="row"><b>{r.title}</b><span className="muted small" style={{ marginLeft: 'auto' }}>owned by {r.owners.join(' + ')}</span></div>
      <div className="small">{r.does}</div>
      <div className="params">
        {r.params.map((p) => p.kind === 'bool' ? (
          <label key={p.key} className="param row">
            <input type="checkbox" checked={Boolean(p.value)} onChange={(e) => save(p, e.target.checked, r.rule)} />
            <span>{p.label}</span>
          </label>
        ) : (
          <div key={p.key} className="param">
            <label className="small muted" htmlFor={p.key}>{p.label}</label>
            <div className="row">
              <input id={p.key} type="number" step="any" min={0} style={{ width: 110 }} value={edits[p.key] ?? String(p.value)}
                onChange={(e) => setEdits({ ...edits, [p.key]: e.target.value })} />
              <span className="small muted">{p.unit}</span>
              {edits[p.key] !== undefined && edits[p.key] !== String(p.value) &&
                <button className="btn primary sm" onClick={() => save(p, Number(edits[p.key]), r.rule)}>Save</button>}
            </div>
            <div className="small muted">
              {p.help}{p.help ? ' · ' : ''}default {String(p.default)}{p.updated_by ? ` · changed by ${p.updated_by}, ${p.updated_at}` : ''}
            </div>
          </div>
        ))}
      </div>
      {msg[r.rule] && <div className="small">{msg[r.rule]}</div>}
    </div>
  )

  return (
    <div className="stack">
      <section className="tool-sec">
        <h3>Rules this team owns</h3>
        <div className="rules-grid">{own.length ? own.map(card) : <div className="muted small">No rules are owned only by this team.</div>}</div>
      </section>
      <section className="tool-sec">
        <h3>Shared settings <span className="muted small">used by every team; changes are logged with your name</span></h3>
        <div className="rules-grid">{shared.map(card)}</div>
      </section>
    </div>
  )
}

/* ------------------------------------------------------------------ schedule */
interface Shift { person: string; from: string; to: string; kind: 'desk' | 'oncall' }
interface CalItem { at: string; time: string; until: string | null; kind: string; title: string; detail: string; case_id: number | null; done: boolean }
interface CalDay { date: string; label: string; is_today: boolean; open_hours: string | null; shifts: Shift[]; items: CalItem[] }
interface Schedule { now: string; start: string; days: CalDay[] }

const KINDS: Record<string, string> = {
  deadline: 'Case deadline', task: 'Task due', followup: 'Promised update', arrival: 'Arrival', departure: 'Departure',
  cleaning: 'Cleaning', repair: 'Repair', building: 'Building notice', payment: 'Payment check',
}

function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T12:00:00')
  d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}

export function TeamSchedule({ team, onOpenCase }: { team: string; onOpenCase: (id: number) => void }) {
  const [start, setStart] = useState<string | null>(null)
  const [data] = usePoll<Schedule>(`/api/teams/${team}/schedule${start ? `?start=${start}` : ''}`, 5000)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  useEffect(() => { setStart(null) }, [team])
  if (!data) return <div className="empty">Loading…</div>

  const present = new Set(data.days.flatMap((d) => d.items.map((i) => i.kind)))
  const toggle = (k: string) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const nowDate = data.now.slice(0, 10), nowTime = data.now.slice(11, 16)

  return (
    <div className="stack">
      <div className="row">
        <button className="btn sm" onClick={() => setStart(addDays(data.start, -7))}>← Previous week</button>
        <button className="btn sm" disabled={start === null} onClick={() => setStart(null)}>This week</button>
        <button className="btn sm" onClick={() => setStart(addDays(data.start, 7))}>Next week →</button>
        <span className="small muted">{data.days[0]?.label} – {data.days[data.days.length - 1]?.label} · simulated now {nowTime}</span>
        <div className="legend-chips">
          {Object.entries(KINDS).filter(([k]) => present.has(k)).map(([k, label]) => (
            <button key={k} className={`kchip k-${k} ${hidden.has(k) ? 'off' : ''}`} onClick={() => toggle(k)} aria-pressed={!hidden.has(k)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="cal-wrap">
        <div className="cal">
          {data.days.map((d) => {
            const items = d.items.filter((i) => !hidden.has(i.kind))
            const showNow = d.date === nowDate
            let nowShown = false
            return (
              <section key={d.date} className={`cal-day ${d.is_today ? 'today' : ''} ${d.date < nowDate ? 'past' : ''}`}>
                <header className="cal-head">
                  <b>{d.label}</b>{d.is_today && <span className="badge ok">today</span>}
                  <div className="small muted">{d.open_hours ? `Team open ${d.open_hours}` : 'Team closed'}</div>
                </header>
                <div className="cal-shifts">
                  {d.shifts.length === 0 && <div className="small muted">Nobody scheduled</div>}
                  {d.shifts.map((sh, i) => (
                    <div key={i} className={`shift ${sh.kind}`}>
                      <span>{sh.kind === 'oncall' ? '📞 ' : ''}{sh.person}</span>
                      <span className="mono">{sh.from}–{sh.to}</span>
                    </div>
                  ))}
                </div>
                <div className="cal-items">
                  {items.map((it, i) => {
                    const marker = showNow && !nowShown && it.time > nowTime
                    if (marker) nowShown = true
                    return (
                      <div key={i}>
                        {marker && <div className="now-line"><span>now {nowTime}</span></div>}
                        <button className={`cal-item k-${it.kind} ${it.done ? 'done' : ''} ${it.at < data.now ? 'gone' : ''}`}
                          disabled={!it.case_id} onClick={() => it.case_id && onOpenCase(it.case_id)}
                          title={it.case_id ? 'Open the case' : undefined}>
                          <span className="mono t">{it.time}{it.until ? `–${it.until}` : ''}</span>
                          <span className="what">{it.title}</span>
                          {it.detail && <span className="small muted">{it.detail}</span>}
                        </button>
                      </div>
                    )
                  })}
                  {showNow && !nowShown && <div className="now-line"><span>now {nowTime}</span></div>}
                  {items.length === 0 && <div className="small muted">Nothing planned</div>}
                </div>
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}
