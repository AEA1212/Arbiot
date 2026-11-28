import { useEffect, useId, useState } from 'react'
import { api, usePoll } from '../api'
import { useToast } from '../components/ToastContext'
import { addIsoDays } from '../lib/dates'

/* ------------------------------------------------------------------ knowledge */
interface Entry {
  id: string
  title: string
  state: string
  ai_eligible: boolean
  body: string
  created: string
  expires: string
  expires_soon: boolean
  dispute_note: string | null
  source: string
  updated_by: string | null
  scopes: string[]
  owners: string[]
}

interface Suggestion {
  id: number
  title: string
  body: string
  scope: string | null
  expires: string
  replaces: string | null
  case_id: number | null
  created: string
  by: string
}

interface KnowledgeView {
  entries: Entry[]
  suggestions: Suggestion[]
  places: { id: string; name: string; layer: string }[]
  ttl_days: number
}

const STATE_PILL: Record<string, { cls: string; icon: string; label: string }> = {
  disputed: { cls: 'arbio-pill-urgent', icon: 'bi-exclamation-triangle-fill', label: 'A guest said this is wrong' },
  expired: { cls: 'arbio-pill-high', icon: 'bi-clock-history', label: 'Expired, not used by AI' },
  active: { cls: 'arbio-pill-ok', icon: 'bi-check-circle-fill', label: 'Used by AI' },
  stale: { cls: '', icon: 'bi-archive', label: 'Retired' },
}

export function TeamKnowledge({ team, actor, onChanged }: { team: string; actor: string; onChanged?: () => void }) {
  const [v, reload] = usePoll<KnowledgeView>(`/api/teams/${team}/knowledge`, 5000)
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState({ title: '', body: '' })
  const [adding, setAdding] = useState(false)
  const [nw, setNw] = useState({ title: '', body: '', scope_id: '' })
  const [msg, setMsg] = useState<string>()
  const { notify } = useToast()

  async function run(fn: () => Promise<unknown>, ok?: string) {
    setMsg(undefined)
    try {
      await fn()
      if (ok) {
        setMsg(ok)
        notify(ok, 'success')
      }
      reload()
      onChanged?.()
    } catch (e) {
      const err = (e as Error).message
      setMsg(err)
      notify(err, 'error')
    }
  }

  if (!v) return <div className="p-4 text-center small arbio-subtle">Loading knowledge…</div>

  return (
    <div className="d-flex flex-column gap-4">
      {v.suggestions.length > 0 && (
        <section className="d-flex flex-column gap-3">
          <div className="d-flex flex-wrap align-items-baseline justify-content-between gap-2">
            <span className="ark-section-eyebrow">Suggested by AI</span>
            <span className="small arbio-subtle">Nothing is used until your team approves it</span>
          </div>
          <div className="d-flex flex-column gap-3">
            {v.suggestions.map((s) => (
              <div key={s.id} className="arbio-approval-card d-flex flex-column gap-3">
                <div className="d-flex flex-wrap justify-content-between gap-2">
                  <span style={{ fontWeight: 500 }}>{s.title}</span>
                  <span className="ark-t-mono-11uc arbio-subtle">
                    for {s.scope ?? 'all'} · valid until {s.expires}
                    {s.case_id ? ` · case #${s.case_id}` : ''}
                  </span>
                </div>
                <pre className="small mb-0" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>
                  {s.body}
                </pre>
                <div className="d-flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn ark-btn ark-btn-sm ark-btn-brand"
                    onClick={() =>
                      void run(
                        () => api(`/api/knowledge/suggestions/${s.id}/approve`, { body: { actor } }),
                        'Added to knowledge.',
                      )
                    }
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className="btn ark-btn ark-btn-sm ark-btn-danger"
                    onClick={() => void run(() => api(`/api/knowledge/suggestions/${s.id}/reject`, { body: { actor } }))}
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="d-flex flex-column gap-3">
        <div className="d-flex flex-wrap align-items-end justify-content-between gap-3">
          <div className="d-flex flex-column gap-1">
            <span className="ark-section-eyebrow">Team Knowledge</span>
            <div className="small arbio-subtle">
              {v.entries.length} entries · each expires after {v.ttl_days} days unless re-checked
            </div>
          </div>
          <button
            type="button"
            className="btn ark-btn ark-btn-sm ark-btn-pill ark-btn-primary"
            onClick={() => setAdding(!adding)}
          >
            {adding ? 'Cancel' : '+ New entry'}
          </button>
        </div>

        {adding && (
          <div className="arbio-approval-card d-flex flex-column gap-3">
            <label htmlFor="new-kn-title" className="visually-hidden">
              Knowledge entry title
            </label>
            <input
              id="new-kn-title"
              type="text"
              className="form-control form-control-sm"
              placeholder="Title, e.g. Loft 31: boiler F.28"
              value={nw.title}
              onChange={(e) => setNw({ ...nw, title: e.target.value })}
            />
            <label htmlFor="new-kn-scope" className="visually-hidden">
              Applies to
            </label>
            <select
              id="new-kn-scope"
              className="form-select form-select-sm"
              value={nw.scope_id}
              onChange={(e) => setNw({ ...nw, scope_id: e.target.value })}
            >
              <option value="">Applies to: everything</option>
              {v.places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.layer}: {p.name}
                </option>
              ))}
            </select>
            <label htmlFor="new-kn-body" className="visually-hidden">
              Knowledge entry text
            </label>
            <textarea
              id="new-kn-body"
              className="form-control form-control-sm arbio-autogrow"
              placeholder="What guests or colleagues need to know. Door or key box codes are moved to the vault automatically."
              value={nw.body}
              onChange={(e) => setNw({ ...nw, body: e.target.value })}
            />
            <div>
              <button
                type="button"
                className="btn ark-btn ark-btn-sm ark-btn-brand"
                disabled={!nw.title.trim() || !nw.body.trim()}
                onClick={() =>
                  void run(async () => {
                    const r = await api<{ codes_moved_to_vault: number }>(`/api/teams/${team}/knowledge`, {
                      body: { ...nw, scope_id: nw.scope_id || null, actor },
                    })
                    setNw({ title: '', body: '', scope_id: '' })
                    setAdding(false)
                    if (r.codes_moved_to_vault) {
                      setMsg(`Saved. ${r.codes_moved_to_vault} code(s) were moved to the vault and hidden from the AI.`)
                    }
                  })
                }
              >
                Save entry
              </button>
            </div>
          </div>
        )}

        {msg && (
          <div role="status" className="ark-alert-status">
            {msg}
          </div>
        )}

        <div className="d-flex flex-column gap-3">
          {v.entries.map((e) => {
            const meta = STATE_PILL[e.state] ?? { cls: '', icon: 'bi-circle', label: e.state }
            const borderStyle =
              e.state === 'disputed'
                ? { borderColor: 'var(--ark-urgent)' }
                : e.state === 'expired'
                  ? { borderColor: 'var(--ark-high)' }
                  : undefined
            return (
              <div
                key={e.id}
                className={`ark-card ${e.state === 'stale' ? 'opacity-75' : ''}`}
                style={borderStyle}
              >
                <div className="ark-card__body d-flex flex-column gap-3">
                  <div className="d-flex flex-wrap align-items-center gap-2">
                    <span className="ark-t-display-20">{e.title}</span>
                    <span className={`arbio-pill ${meta.cls}`}>
                      <i className={`bi ${meta.icon}`} aria-hidden="true" /> {meta.label}
                    </span>
                    {!e.ai_eligible && <span className="arbio-pill">not for AI</span>}
                    <span className="ms-auto ark-t-mono-11uc arbio-subtle">
                      {e.scopes.join(', ') || 'everything'} · written {e.created} ·{' '}
                      <span style={e.expires_soon ? { color: 'var(--ark-high)' } : undefined}>
                        expires {e.expires}
                      </span>
                    </span>
                  </div>

                  <div className="small arbio-subtle">
                    Maintained by {e.owners.join(' + ')}
                    {e.updated_by ? ` · last edit ${e.updated_by}` : ''}
                  </div>

                  {e.dispute_note && (
                    <div className="small" style={{ color: 'var(--ark-urgent)' }}>
                      <i className="bi bi-exclamation-circle-fill me-2" aria-hidden="true" />
                      {e.dispute_note}
                    </div>
                  )}

                  {editing === e.id ? (
                    <div className="d-flex flex-column gap-3">
                      <input
                        aria-label="Entry title"
                        type="text"
                        className="form-control form-control-sm"
                        value={draft.title}
                        onChange={(x) => setDraft({ ...draft, title: x.target.value })}
                      />
                      <textarea
                        aria-label="Entry body"
                        className="form-control form-control-sm arbio-autogrow"
                        value={draft.body}
                        onChange={(x) => setDraft({ ...draft, body: x.target.value })}
                      />
                      <div className="d-flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn ark-btn ark-btn-sm ark-btn-brand"
                          onClick={() =>
                            void run(async () => {
                              await api(`/api/knowledge/${e.id}`, { method: 'PUT', body: { ...draft, actor } })
                              setEditing(null)
                            }, 'Saved and re-checked: expiry timer reset.')
                          }
                        >
                          Save &amp; mark checked
                        </button>
                        <button type="button" className="btn ark-btn ark-btn-sm ark-btn-outline" onClick={() => setEditing(null)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <details>
                      <summary className="ark-t-mono-11uc arbio-subtle" style={{ cursor: 'pointer' }}>
                        Read entry text
                      </summary>
                      <pre className="ark-inset small mt-2 mb-0" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>
                        {e.body}
                      </pre>
                    </details>
                  )}

                  {editing !== e.id && (
                    <div className="d-flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="btn ark-btn ark-btn-sm ark-btn-outline"
                        onClick={() => {
                          setEditing(e.id)
                          setDraft({ title: e.title, body: e.body })
                        }}
                      >
                        Edit
                      </button>
                      {e.state !== 'active' && (
                        <button
                          type="button"
                          className="btn ark-btn ark-btn-sm ark-btn-outline"
                          onClick={() =>
                            void run(
                              () =>
                                api(`/api/knowledge/${e.id}/state`, {
                                  body: { state: 'active', extend_days: v.ttl_days, actor },
                                }),
                              'Marked as checked.',
                            )
                          }
                        >
                          Still correct
                        </button>
                      )}
                      {e.state !== 'stale' && (
                        <button
                          type="button"
                          className="btn ark-btn ark-btn-sm ark-btn-danger"
                          onClick={() =>
                            void run(() => api(`/api/knowledge/${e.id}/state`, { body: { state: 'stale', actor } }))
                          }
                        >
                          Retire
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
          {v.entries.length === 0 && <div className="small arbio-subtle">This team has no knowledge entries.</div>}
        </div>
      </section>
    </div>
  )
}

/* ------------------------------------------------------------------ data */
interface TableInfo {
  key: string
  label: string
}
interface TableData {
  key: string
  label: string
  columns: string[]
  rows: (string | number | null)[][]
  note?: string
}

export function TeamData({ team }: { team: string }) {
  const [tables] = usePoll<TableInfo[]>(`/api/teams/${team}/data`, 60000)
  const [sel, setSel] = useState<string>()
  const [q, setQ] = useState('')
  const captionId = useId()
  const key = sel ?? tables?.[0]?.key
  const [data] = usePoll<TableData>(key ? `/api/teams/${team}/data/${key}` : null, 5000)

  useEffect(() => {
    setSel(undefined)
    setQ('')
  }, [team])

  const rows = (data?.rows ?? []).filter((r) => !q || r.join(' ').toLowerCase().includes(q.toLowerCase()))

  return (
    <div className="d-flex flex-column gap-3">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
        <div
          className="d-flex flex-wrap gap-2"
          role="tablist"
          aria-label="Database tables"
          {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
        >
          {tables?.map((t) => {
            const isSelected = key === t.key
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className="arbio-filter-btn"
                onClick={() => setSel(t.key)}
                {...(isSelected ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
              >
                {t.label}
              </button>
            )
          })}
        </div>

        <div style={{ width: 240 }}>
          <label htmlFor="team-data-search" className="visually-hidden">
            Search rows
          </label>
          <input
            id="team-data-search"
            type="search"
            className="form-control form-control-sm"
            placeholder="Filter table rows…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>

      {/* Container-query responsive table with keyboard-scrollable region & sticky headers */}
      <div tabIndex={0} role="region" aria-labelledby={captionId} className="arbio-table-wrap">
        <table className="arbio-table">
          <caption id={captionId}>
            {data?.label ?? 'Team data'} — read-only database view
            {data?.note ? ` · ${data.note}` : ''} · {rows.length} rows (phone numbers, emails, and codes redacted).
          </caption>
          <thead>
            <tr>
              {data?.columns.map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((cell, j) => {
                  const text = cell === null || cell === undefined ? '–' : String(cell)
                  if (j === 0) {
                    return (
                      <th key={j} scope="row">
                        {text}
                      </th>
                    )
                  }
                  return (
                    <td key={j} data-label={data?.columns[j] ?? ''}>
                      {text}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {data && rows.length === 0 && <div className="p-4 text-center small arbio-subtle">No matching rows.</div>}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ rules */
interface Param {
  key: string
  label: string
  kind: 'number' | 'bool'
  value: number | boolean
  default: number | boolean
  unit: string
  help: string
  updated_by: string | null
  updated_at: string | null
}
interface Rule {
  rule: string
  title: string
  does: string
  shared: boolean
  owners: string[]
  params: Param[]
}

export function TeamRules({ team, actor }: { team: string; actor: string }) {
  const [rules, reload] = usePoll<Rule[]>(`/api/teams/${team}/rules`, 8000)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<Record<string, string>>({})
  const { notify } = useToast()

  async function save(p: Param, value: number | boolean, rule: string) {
    try {
      await api(`/api/settings/${p.key}`, { method: 'PUT', body: { team, value, actor } })
      const okText = 'Saved. The backend uses this value from the next event.'
      setMsg({ ...msg, [rule]: okText })
      notify(`${p.label} updated.`, 'success')
      setEdits((e) => {
        const n = { ...e }
        delete n[p.key]
        return n
      })
      reload()
    } catch (e) {
      const err = (e as Error).message
      setMsg({ ...msg, [rule]: err })
      notify(err, 'error')
    }
  }

  if (!rules) return <div className="p-4 text-center small arbio-subtle">Loading rules…</div>
  const own = rules.filter((r) => !r.shared)
  const shared = rules.filter((r) => r.shared)

  const renderCard = (r: Rule) => (
    <div key={r.rule} className="col-12 col-md-6 d-flex">
      <div className="ark-card w-100">
        <div className="ark-card__body d-flex flex-column gap-3">
          <div className="d-flex flex-wrap justify-content-between align-items-baseline gap-2">
            <span className="ark-t-display-20">{r.title}</span>
            <span className="ark-t-mono-11uc arbio-subtle">owned by {r.owners.join(' + ')}</span>
          </div>
          <div className="small arbio-subtle">{r.does}</div>
          <div className="d-flex flex-column gap-3 pt-1">
            {r.params.map((p) =>
              p.kind === 'bool' ? (
                <label key={p.key} className="form-check d-flex align-items-center gap-2 mb-0 small" style={{ fontWeight: 500 }}>
                  <input
                    type="checkbox"
                    className="form-check-input m-0"
                    checked={Boolean(p.value)}
                    onChange={(e) => void save(p, e.target.checked, r.rule)}
                  />
                  <span>{p.label}</span>
                </label>
              ) : (
                <div key={p.key} className="d-flex flex-column gap-1">
                  <label className="small mb-0" style={{ fontWeight: 500 }} htmlFor={p.key}>
                    {p.label}
                  </label>
                  <div className="d-flex flex-wrap align-items-center gap-2">
                    <input
                      id={p.key}
                      type="number"
                      step="any"
                      min={0}
                      className="form-control form-control-sm arbio-tabular"
                      style={{ width: 115 }}
                      value={edits[p.key] ?? String(p.value)}
                      onChange={(e) => setEdits({ ...edits, [p.key]: e.target.value })}
                    />
                    <span className="ark-t-mono-11uc arbio-subtle">{p.unit}</span>
                    {edits[p.key] !== undefined && edits[p.key] !== String(p.value) && (
                      <button
                        type="button"
                        className="btn ark-btn ark-btn-sm ark-btn-brand"
                        onClick={() => void save(p, Number(edits[p.key]), r.rule)}
                      >
                        Save
                      </button>
                    )}
                  </div>
                  <div className="small arbio-subtle">
                    {p.help}
                    {p.help ? ' · ' : ''}default {String(p.default)}
                    {p.updated_by ? ` · changed by ${p.updated_by}, ${p.updated_at}` : ''}
                  </div>
                </div>
              ),
            )}
          </div>
          {msg[r.rule] && (
            <div role="status" className="small" style={{ color: 'var(--ark-ok)', fontWeight: 500 }}>
              {msg[r.rule]}
            </div>
          )}
        </div>
      </div>
    </div>
  )

  return (
    <div className="d-flex flex-column gap-4">
      <section className="d-flex flex-column gap-3">
        <span className="ark-section-eyebrow">Rules this team owns</span>
        <div className="row g-4">
          {own.length ? (
            own.map(renderCard)
          ) : (
            <div className="col-12 small arbio-subtle">No rules are owned exclusively by this team.</div>
          )}
        </div>
      </section>

      <section className="ark-section-divider d-flex flex-column gap-3">
        <div className="d-flex flex-wrap align-items-baseline justify-content-between gap-2">
          <span className="ark-section-eyebrow">Shared settings</span>
          <span className="small arbio-subtle">Used by every team · changes are logged with your name</span>
        </div>
        <div className="row g-4">{shared.map(renderCard)}</div>
      </section>
    </div>
  )
}

/* ------------------------------------------------------------------ schedule */
interface Shift {
  person: string
  from: string
  to: string
  kind: 'desk' | 'oncall'
}
interface CalItem {
  at: string
  time: string
  until: string | null
  kind: string
  title: string
  detail: string
  case_id: number | null
  done: boolean
}
interface CalDay {
  date: string
  label: string
  is_today: boolean
  open_hours: string | null
  shifts: Shift[]
  items: CalItem[]
}
interface Schedule {
  now: string
  start: string
  days: CalDay[]
}

const KINDS: Record<string, string> = {
  deadline: 'Case deadline',
  task: 'Task due',
  followup: 'Promised update',
  arrival: 'Arrival',
  departure: 'Departure',
  cleaning: 'Cleaning',
  repair: 'Repair',
  building: 'Building notice',
  payment: 'Payment check',
}

export function TeamSchedule({ team, onOpenCase }: { team: string; onOpenCase: (id: number) => void }) {
  const [start, setStart] = useState<string | null>(null)
  const [data] = usePoll<Schedule>(`/api/teams/${team}/schedule${start ? `?start=${start}` : ''}`, 5000)
  const [hidden, setHidden] = useState<Set<string>>(new Set())

  useEffect(() => {
    setStart(null)
  }, [team])

  if (!data) return <div className="p-4 text-center small arbio-subtle">Loading schedule…</div>

  const present = new Set(data.days.flatMap((d) => d.items.map((i) => i.kind)))
  const toggle = (k: string) =>
    setHidden((h) => {
      const n = new Set(h)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })

  const nowDate = data.now.slice(0, 10)
  const nowTime = data.now.slice(11, 16)

  return (
    <div className="d-flex flex-column gap-4">
      <div className="d-flex flex-wrap align-items-center gap-3">
        <div className="d-inline-flex flex-wrap gap-2" role="group" aria-label="Week navigation">
          <button
            type="button"
            className="btn ark-btn ark-btn-sm ark-btn-outline"
            onClick={() => setStart(addIsoDays(data.start, -7))}
          >
            ← Prev week
          </button>
          <button
            type="button"
            className="btn ark-btn ark-btn-sm ark-btn-outline"
            disabled={start === null}
            onClick={() => setStart(null)}
          >
            This week
          </button>
          <button
            type="button"
            className="btn ark-btn ark-btn-sm ark-btn-outline"
            onClick={() => setStart(addIsoDays(data.start, 7))}
          >
            Next week →
          </button>
        </div>

        <span className="ark-t-mono-11uc arbio-subtle">
          {data.days[0]?.label} – {data.days[data.days.length - 1]?.label} · simulated now {nowTime}
        </span>

        <div className="ms-auto d-flex flex-wrap gap-2">
          {Object.entries(KINDS)
            .filter(([k]) => present.has(k))
            .map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`arbio-kchip k-${k} ${hidden.has(k) ? 'is-off' : ''}`}
                onClick={() => toggle(k)}
                aria-pressed={!hidden.has(k)}
              >
                {label}
              </button>
            ))}
        </div>
      </div>

      <div className="arbio-cal-wrap">
        <div className="arbio-cal-grid">
          {data.days.map((d) => {
            const items = d.items.filter((i) => !hidden.has(i.kind))
            const showNow = d.date === nowDate
            let nowShown = false
            return (
              <section
                key={d.date}
                className={`arbio-cal-day ${d.is_today ? 'is-today' : ''} ${d.date < nowDate ? 'is-past' : ''}`}
              >
                <header className="p-3 border-bottom">
                  <div className="d-flex align-items-center justify-content-between gap-2">
                    <span className="small" style={{ fontWeight: 500 }}>
                      {d.label}
                    </span>
                    {d.is_today && <span className="arbio-pill arbio-pill-ai">today</span>}
                  </div>
                  <div className="ark-t-mono-11uc arbio-subtle mt-1">
                    {d.open_hours ? `Open ${d.open_hours}` : 'Team closed'}
                  </div>
                </header>

                <div
                  className="p-2 border-bottom d-flex flex-column gap-1"
                  style={{ backgroundColor: 'var(--ark-background-secondary)' }}
                >
                  {d.shifts.length === 0 && <div className="small arbio-subtle px-1">Nobody scheduled</div>}
                  {d.shifts.map((sh, i) => (
                    <div
                      key={i}
                      className={`arbio-pill justify-content-between w-100 rounded-2 ${
                        sh.kind === 'oncall' ? 'arbio-pill-high' : 'arbio-pill-ok'
                      }`}
                    >
                      <span className="text-truncate">
                        {sh.kind === 'oncall' && <i className="bi bi-telephone-fill me-1" aria-hidden="true" />}
                        {sh.person}
                      </span>
                      <span className="arbio-tabular">
                        {sh.from}–{sh.to}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="p-2 d-flex flex-column gap-2">
                  {items.map((it, i) => {
                    const marker = showNow && !nowShown && it.time > nowTime
                    if (marker) nowShown = true
                    return (
                      <div key={i}>
                        {marker && (
                          <div className="arbio-now-line">
                            <span>now {nowTime}</span>
                          </div>
                        )}
                        <button
                          type="button"
                          className={`arbio-cal-item k-${it.kind} ${it.done ? 'is-done' : ''} ${it.at < data.now ? 'is-gone' : ''}`}
                          disabled={!it.case_id}
                          onClick={() => it.case_id && onOpenCase(it.case_id)}
                          title={it.case_id ? 'Open case' : undefined}
                        >
                          <span className="ark-t-mono-11uc arbio-subtle">
                            {it.time}
                            {it.until ? `–${it.until}` : ''}
                          </span>
                          <span className="arbio-cal-what" style={{ fontWeight: 500 }}>
                            {it.title}
                          </span>
                          {it.detail && <span className="arbio-subtle">{it.detail}</span>}
                        </button>
                      </div>
                    )
                  })}
                  {showNow && !nowShown && (
                    <div className="arbio-now-line">
                      <span>now {nowTime}</span>
                    </div>
                  )}
                  {items.length === 0 && <div className="small arbio-subtle px-1">Nothing planned</div>}
                </div>
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ occupancy */
interface Stay {
  reservation_id: string; guest: string; from: number; to: number; starts_before: boolean; ends_after: boolean
  arrival: string; departure: string; state: string; payment: string | null; channel: string; overlap: boolean
  guests: number | null; in_house: boolean; lane: number
}
interface FlatRow {
  id: string; name: string; city: string; max_guests: number | null; lanes: number; stays: Stay[]
  turnovers: { day: number; out: string; in: string }[]; broken: string[]; occupied_nights: number
}
interface Occupancy {
  now: string; start: string; days: number
  dates: { date: string; dow: string; day: string; weekend: boolean; is_today: boolean }[]
  per_night_pct: number[]; flats: FlatRow[]; color_by: 'state' | 'payment'
  summary: { flats: number; occupancy_pct: number; tonight: number | null; arrivals_today: number; departures_today: number; double_bookings: number; tight_turnovers: number }
}

function stayClass(st: Stay, by: 'state' | 'payment'): string {
  if (st.overlap) return 'is-overlap'
  if (by === 'payment') {
    if (st.payment === 'paid') return 'is-paid'
    if (st.payment && /failed|invalid/.test(st.payment)) return 'is-failed'
    return 'is-unpaid'
  }
  if (st.in_house) return 'is-inhouse'
  if (['post_checkout', 'completed'].includes(st.state)) return 'is-past'
  return 'is-upcoming'
}

export function TeamOccupancy({ team }: { team: string }) {
  const [start, setStart] = useState<string | null>(null)
  const [data] = usePoll<Occupancy>(`/api/teams/${team}/occupancy${start ? `?start=${start}` : ''}`, 6000)
  const [picked, setPicked] = useState<{ flat: string; stay: Stay } | null>(null)

  useEffect(() => { setStart(null); setPicked(null) }, [team])
  if (!data) return <div className="p-4 text-center small arbio-subtle">Loading occupancy…</div>

  const sm = data.summary
  const cols = `minmax(170px, 210px) repeat(${data.days}, minmax(44px, 1fr))`
  let row = 2 // row 1 is the date header
  const legend = data.color_by === 'payment'
    ? [['is-paid', 'Paid'], ['is-unpaid', 'Not fully paid'], ['is-failed', 'Payment failed'], ['is-overlap', 'Double booking']]
    : [['is-inhouse', 'Guest in the flat'], ['is-upcoming', 'Booked'], ['is-past', 'Checked out'], ['is-overlap', 'Double booking']]

  return (
    <div className="d-flex flex-column gap-4">
      <div className="d-flex flex-wrap align-items-center gap-3">
        <div className="d-inline-flex flex-wrap gap-2" role="group" aria-label="Date navigation">
          <button type="button" className="btn ark-btn ark-btn-sm ark-btn-outline" onClick={() => setStart(addIsoDays(data.start, -7))}>← 1 week</button>
          <button type="button" className="btn ark-btn ark-btn-sm ark-btn-outline" disabled={start === null} onClick={() => setStart(null)}>Today</button>
          <button type="button" className="btn ark-btn ark-btn-sm ark-btn-outline" onClick={() => setStart(addIsoDays(data.start, 7))}>1 week →</button>
        </div>
        <span className="ark-t-mono-11uc arbio-subtle">
          {data.dates[0]?.day} – {data.dates[data.dates.length - 1]?.day} · {sm.flats} flats
        </span>
        <div className="ms-auto d-flex flex-wrap gap-2">
          <span className="arbio-pill">{sm.occupancy_pct}% occupied</span>
          {sm.tonight !== null && <span className="arbio-pill arbio-pill-ok">tonight {sm.tonight}/{sm.flats}</span>}
          <span className="arbio-pill">{sm.arrivals_today} arriving today</span>
          <span className="arbio-pill">{sm.departures_today} leaving today</span>
          {sm.tight_turnovers > 0 && <span className="arbio-pill arbio-pill-high">{sm.tight_turnovers} same-day turnovers</span>}
          {sm.double_bookings > 0 && <span className="arbio-pill arbio-pill-urgent"><i className="bi bi-exclamation-triangle-fill" aria-hidden="true" /> {sm.double_bookings} double booking{sm.double_bookings > 1 ? 's' : ''}</span>}
        </div>
      </div>

      <div className="arbio-occ-wrap">
        <div className="arbio-occ" style={{ gridTemplateColumns: cols }}>
          <div className="arbio-occ-corner ark-t-mono-11uc arbio-subtle">Flat</div>
          {data.dates.map((d, i) => (
            <div key={d.date} className={`arbio-occ-date ${d.weekend ? 'is-weekend' : ''} ${d.is_today ? 'is-today' : ''}`} style={{ gridColumn: i + 2, gridRow: 1 }}>
              <span>{d.dow}</span><b className="arbio-tabular">{d.day}</b>
            </div>
          ))}

          {data.flats.map((f) => {
            const r = row
            row += f.lanes
            return [
              <div key={`${f.id}-name`} className="arbio-occ-flat" style={{ gridRow: `${r} / span ${f.lanes}` }}>
                <span className="fw-medium">{f.name}</span>
                <span className="ark-t-mono-11uc arbio-subtle">{f.city} · max {f.max_guests ?? '?'} · {f.occupied_nights}/{data.days} nights</span>
                {f.broken.length > 0 && <span className="arbio-pill arbio-pill-high mt-1"><i className="bi bi-tools" aria-hidden="true" /> {f.broken.join(', ')}</span>}
              </div>,
              ...data.dates.map((d, i) => (
                <div key={`${f.id}-bg-${i}`} className={`arbio-occ-cell ${d.weekend ? 'is-weekend' : ''} ${d.is_today ? 'is-today' : ''}`}
                  style={{ gridColumn: i + 2, gridRow: `${r} / span ${f.lanes}` }} />
              )),
              ...f.turnovers.map((t, k) => (
                <span key={`${f.id}-to-${k}`} className="arbio-occ-turn" style={{ gridColumn: t.day + 2, gridRow: r }}
                  title={`Same-day turnover: out ${t.out}, in ${t.in}`} aria-label={`Same-day turnover, out ${t.out}, in ${t.in}`}>
                  <i className="bi bi-arrow-left-right" aria-hidden="true" />
                </span>
              )),
              ...f.stays.filter((st) => st.to > st.from).map((st) => (
                <button key={`${f.id}-${st.reservation_id}`} type="button"
                  className={`arbio-occ-stay ${stayClass(st, data.color_by)} ${st.starts_before ? 'cut-start' : ''} ${st.ends_after ? 'cut-end' : ''} ${picked?.stay.reservation_id === st.reservation_id ? 'is-picked' : ''}`}
                  style={{ gridColumn: `${st.from + 2} / ${st.to + 2}`, gridRow: r + st.lane }}
                  title={`${st.guest} · ${st.arrival} → ${st.departure}`}
                  onClick={() => setPicked({ flat: f.name, stay: st })}>
                  {st.overlap && <i className="bi bi-exclamation-triangle-fill me-1" aria-hidden="true" />}
                  <span className="text-truncate">{st.guest}</span>
                </button>
              )),
            ]
          })}

          <div className="arbio-occ-flat arbio-occ-foot ark-t-mono-11uc arbio-subtle" style={{ gridRow: row }}>Occupied</div>
          {data.per_night_pct.map((p, i) => (
            <div key={`pct-${i}`} className={`arbio-occ-pct arbio-tabular ${p >= 90 ? 'is-full' : ''}`} style={{ gridColumn: i + 2, gridRow: row }}>{p}%</div>
          ))}
        </div>
      </div>

      <div className="d-flex flex-wrap align-items-start gap-4">
        <div className="d-flex flex-wrap gap-3 small arbio-subtle">
          {legend.map(([cls, label]) => (
            <span key={cls} className="d-inline-flex align-items-center gap-2"><span className={`arbio-occ-swatch ${cls}`} />{label}</span>
          ))}
          <span className="d-inline-flex align-items-center gap-2"><i className="bi bi-arrow-left-right" aria-hidden="true" />Same-day turnover</span>
        </div>
        {picked && (
          <div className="ark-card ms-auto" style={{ minWidth: 280 }}>
            <div className="p-3 d-flex flex-column gap-1 small">
              <div className="d-flex justify-content-between gap-2">
                <span className="fw-medium">{picked.stay.guest}</span>
                <button type="button" className="btn-close btn-sm" aria-label="Close" onClick={() => setPicked(null)} />
              </div>
              <span>{picked.flat}</span>
              <span className="arbio-tabular">{picked.stay.arrival} → {picked.stay.departure}</span>
              <span className="arbio-subtle">
                {picked.stay.guests ? `${picked.stay.guests} guest${picked.stay.guests === 1 ? '' : 's'} · ` : ''}{picked.stay.channel} · {picked.stay.state.split('_').join(' ')} · payment {picked.stay.payment?.split('_').join(' ') ?? '–'}
              </span>
              {picked.stay.overlap && <span className="arbio-pill arbio-pill-urgent mt-1">Overlaps another booking</span>}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
