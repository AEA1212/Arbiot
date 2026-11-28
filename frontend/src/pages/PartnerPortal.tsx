import { useEffect, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import { api, usePoll } from '../api'

/* Portal for cleaning companies and technicians: /partner (pick company) and /partner/<key> (login, jobs). */

interface Partner { key: string; name: string; kind: 'cleaning' | 'technician'; city: string; members: string[] }
interface Me { key: string; name: string; kind: string; city: string; member: string | null; availability: string | null; description: string; now: string }
interface PJob {
  id: number; name: string; department: string; kind: string; flat: string; address: string | null; where: string | null
  planned: string; status: string; finished: boolean; done_note: string | null; done_by: string | null; notes: string
  assignees: string[]; late: boolean; guard: string | null; next_arrival: string | null
  checklist: Record<string, boolean>; checklist_items: string[]; access_open: boolean
}

const STATUS: Record<string, { label: string; cls: string }> = {
  new: { label: 'New, please accept', cls: 'arbio-pill-high' },
  accepted: { label: 'Accepted', cls: 'arbio-pill-medium' },
  on_the_way: { label: 'On the way', cls: 'arbio-pill-medium' },
  done: { label: 'Done', cls: 'arbio-pill-ok' },
  problem: { label: 'Problem reported', cls: 'arbio-pill-urgent' },
}

const tokenKey = (key: string) => `arbiot.partnerToken.${key}`
function loadToken(key: string): string | null { try { return sessionStorage.getItem(tokenKey(key)) } catch { return null } }
function saveToken(key: string, t: string | null) {
  try { if (t) sessionStorage.setItem(tokenKey(key), t); else sessionStorage.removeItem(tokenKey(key)) } catch { /* blocked */ }
}

export default function PartnerPortal({ partnerKey }: { partnerKey: string | null }) {
  const [token, setToken] = useState<string | null>(() => (partnerKey ? loadToken(partnerKey) : null))
  if (!partnerKey) return <Directory />
  if (!token) return <Login partnerKey={partnerKey} onToken={(t) => { saveToken(partnerKey, t); setToken(t) }} />
  return <Jobs token={token} onLogout={() => { saveToken(partnerKey, null); setToken(null) }} />
}

function Directory() {
  const [list] = usePoll<Partner[]>('/api/partner/directory', 60000)
  return (
    <div className="d-flex flex-column gap-4 pt-2">
      <div>
        <span className="ark-eyebrow">Arbiot · Partners</span>
        <h1 className="ark-t-hero mt-3 mb-2">Partner portal</h1>
        <p className="arbio-subtle mb-0" style={{ maxWidth: '60ch' }}>For our cleaning companies and technicians: see your jobs, accept them, report problems and mark them done.</p>
      </div>
      <div className="row g-3">
        {list?.map((p) => (
          <div key={p.key} className="col-12 col-md-6 col-lg-4">
            <a href={`/partner/${p.key}`} className="ark-card d-block p-4 text-decoration-none text-reset h-100">
              <div className="d-flex justify-content-between align-items-start gap-2">
                <span className="ark-t-display-20">{p.name}</span>
                <span className="arbio-pill">{p.kind === 'cleaning' ? 'Cleaning' : 'Technician'}</span>
              </div>
              <div className="small arbio-subtle mt-1">{p.city}{p.members.length ? ` · ${p.members.join(', ')}` : ''}</div>
            </a>
          </div>
        ))}
      </div>
    </div>
  )
}

function Login({ partnerKey, onToken }: { partnerKey: string; onToken: (t: string) => void }) {
  const [dir] = usePoll<Partner[]>('/api/partner/directory', 60000)
  const [demo] = usePoll<{ member: string | null; password: string }[]>(`/api/partner/prototype-passwords/${partnerKey}`, 60000)
  const p = dir?.find((x) => x.key === partnerKey)
  const [member, setMember] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string>()
  const demoPw = demo?.find((d) => (d.member ?? '') === member)?.password

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr(undefined)
    try {
      const r = await api<{ token: string }>('/api/partner/login', { body: { partner_key: partnerKey, member: member || null, password } })
      onToken(r.token)
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  if (dir && !p) return <div className="ark-card p-5 my-4 text-center">Unknown partner. <a href="/partner">See all partners</a></div>

  return (
    <div className="mx-auto pt-4" style={{ maxWidth: 460 }}>
      <form className="ark-card p-4 d-flex flex-column gap-3" onSubmit={submit}>
        <span className="ark-eyebrow align-self-start">Partner login</span>
        <h1 className="ark-t-display-24 mb-0">{p?.name ?? '…'}</h1>
        {/* lets the browser's password manager tell the accounts apart */}
        <input type="text" name="username" autoComplete="username" value={`${partnerKey}${member ? `/${member}` : ''}`} readOnly hidden />
        {p && p.members.length > 0 && (
          <div className="d-flex flex-column gap-1">
            <label className="ark-t-mono-11uc arbio-subtle" htmlFor="member">Who is logging in?</label>
            <select id="member" className="form-select" value={member} onChange={(e) => { setMember(e.target.value); setPassword(''); setErr(undefined) }}>
              <option value="">Company account (dispatch)</option>
              {p.members.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
        )}
        <div className="d-flex flex-column gap-1">
          <label className="ark-t-mono-11uc arbio-subtle" htmlFor="pw">Password</label>
          <div className="input-group">
            <input id="pw" name="password" type={show ? 'text' : 'password'} className="form-control" autoComplete="current-password"
              value={password} onChange={(e) => setPassword(e.target.value)} required />
            <button type="button" className="btn ark-btn ark-btn-outline" onClick={() => setShow(!show)} aria-pressed={show}
              aria-label={show ? 'Hide password' : 'Show password'}>
              <i className={`bi ${show ? 'bi-eye-slash' : 'bi-eye'}`} aria-hidden="true" />
            </button>
          </div>
        </div>
        <button type="submit" className="btn ark-btn ark-btn-pill ark-btn-brand" disabled={busy || !password}>{busy ? 'Logging in…' : 'Log in'}</button>
        {err && <div role="alert" className="small" style={{ color: 'var(--ark-urgent)' }}>{err}</div>}
        {demoPw && (
          <div className="ark-inset small d-flex align-items-center justify-content-between gap-2">
            <span><i className="bi bi-key me-1" aria-hidden="true" />Prototype password: <b className="arbio-tabular">{demoPw}</b></span>
            <button type="button" className="btn ark-btn ark-btn-sm ark-btn-outline" onClick={() => setPassword(demoPw)}>Use</button>
          </div>
        )}
      </form>
    </div>
  )
}

function Jobs({ token, onLogout }: { token: string; onLogout: () => void }) {
  const [me, , meErr] = usePoll<Me>('/api/partner/me', 30000, token)
  const [jobs, reload] = usePoll<PJob[]>('/api/partner/jobs', 5000, token)
  useEffect(() => { if (meErr && /log in/i.test(meErr)) onLogout() }, [meErr, onLogout])
  useEffect(() => { if (me) document.title = `${me.member ?? me.name} · Arbiot Partner` }, [me])

  const open = (jobs ?? []).filter((j) => !j.finished)
  const fresh = open.filter((j) => j.status === 'new')
  const active = open.filter((j) => j.status !== 'new')
  const done = (jobs ?? []).filter((j) => j.finished)

  return (
    <div className="d-flex flex-column gap-4 pt-2">
      <header className="d-flex flex-wrap align-items-end justify-content-between gap-3">
        <div>
          <span className="ark-eyebrow">Partner portal · {me?.city ?? ''}</span>
          <h1 className="ark-t-hero mt-3 mb-1">{me ? (me.member ?? me.name) : '…'}</h1>
          {me && <div className="small arbio-subtle">{me.member ? `${me.name} · ` : ''}{me.description} · simulated now {me.now}</div>}
        </div>
        <button type="button" className="btn ark-btn ark-btn-sm ark-btn-pill ark-btn-outline" onClick={onLogout}>Log out</button>
      </header>

      <div className="ark-meta-strip" style={{ '--ark-meta-cols': 3 } as CSSProperties}>
        <div className="ark-meta-cell"><span className="ark-t-mono-11uc arbio-subtle">To accept</span><span className="ark-t-display-24">{fresh.length}</span><span className="ark-t-mono-11uc arbio-subtle">new jobs</span></div>
        <div className="ark-meta-cell"><span className="ark-t-mono-11uc arbio-subtle">Open</span><span className="ark-t-display-24">{active.length}</span><span className="ark-t-mono-11uc arbio-subtle">{open.filter((j) => j.late).length} past planned time</span></div>
        <div className="ark-meta-cell"><span className="ark-t-mono-11uc arbio-subtle">Done</span><span className="ark-t-display-24">{done.length}</span><span className="ark-t-mono-11uc arbio-subtle">last 2 days</span></div>
      </div>

      {jobs && jobs.length === 0 && <div className="ark-card p-4 text-center arbio-subtle">No jobs right now.</div>}
      {fresh.length > 0 && <JobGroup title="New jobs" jobs={fresh} token={token} reload={reload} />}
      {active.length > 0 && <JobGroup title="Your open jobs" jobs={active} token={token} reload={reload} />}
      {done.length > 0 && <JobGroup title="Done" jobs={done} token={token} reload={reload} />}
      <p className="small arbio-subtle mb-0">
        <i className="bi bi-shield-lock me-1" aria-hidden="true" />
        You see the flat and the job, not who the guests are. Entry codes are shown only for an accepted job around its planned time, and every release is logged.
      </p>
    </div>
  )
}

function JobGroup({ title, jobs, token, reload }: { title: string; jobs: PJob[]; token: string; reload: () => void }) {
  return (
    <section className="d-flex flex-column gap-3">
      <h2 className="ark-section-eyebrow mb-0">{title}</h2>
      {jobs.map((j) => <JobCard key={j.id} j={j} token={token} reload={reload} />)}
    </section>
  )
}

type Panel = null | 'done' | 'problem' | 'request'

function JobCard({ j, token, reload }: { j: PJob; token: string; reload: () => void }) {
  const [panel, setPanel] = useState<Panel>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string>()
  const [msg, setMsg] = useState<string>()
  const [note, setNote] = useState('')
  const [checks, setChecks] = useState<Record<string, boolean>>(j.checklist ?? {})
  const [reqKind, setReqKind] = useState<'more_time' | 'extra_cost'>('more_time')
  const [amount, setAmount] = useState('')
  const [codes, setCodes] = useState<{ codes: { label: string; code: string }[]; note: string } | null>(null)
  const st = STATUS[j.status] ?? { label: j.status, cls: '' }

  async function act(path: string, body: unknown, ok: string) {
    setBusy(true); setErr(undefined)
    try { await api(path, { body, token }); setMsg(ok); setPanel(null); setNote(''); reload() }
    catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  async function showCodes() {
    setErr(undefined)
    try { setCodes(await api(`/api/partner/jobs/${j.id}/access`, { token })) } catch (x) { setErr((x as Error).message) }
  }

  return (
    <article className={`ark-card arbio-pjob ${j.late ? 'is-late' : ''} ${j.finished ? 'is-done' : ''}`}>
      <div className="p-4 d-flex flex-column gap-2">
        <div className="d-flex flex-wrap align-items-center gap-2">
          <span className="arbio-pill">{j.kind}</span>
          <span className={`arbio-pill ${st.cls}`}>{st.label}</span>
          {j.late && <span className="arbio-pill arbio-pill-urgent">past planned time</span>}
          <span className="ms-auto ark-t-mono-11uc arbio-subtle arbio-tabular">{j.planned}</span>
        </div>
        <h3 className="ark-t-display-20 mb-0">{j.name}</h3>
        <div className="small">
          <b>{j.flat}</b>{j.address ? ` · ${j.address}` : ''}{j.where ? ` · ${j.where}` : ''}
        </div>
        {j.guard && <div className="arbio-pjob-guard small"><i className="bi bi-door-closed me-1" aria-hidden="true" />{j.guard}</div>}
        {j.next_arrival && <div className="small arbio-subtle"><i className="bi bi-clock me-1" aria-hidden="true" />{j.next_arrival}</div>}
        {j.notes && <div className="small arbio-subtle">{j.notes}</div>}
        {j.finished && <div className="small"><i className="bi bi-check2-circle me-1" aria-hidden="true" />Done by {j.done_by ?? '—'}{j.done_note ? ` · “${j.done_note}”` : ''}</div>}
        {msg && <div className="small" style={{ color: 'var(--ark-ok)' }}>{msg}</div>}
        {err && <div role="alert" className="small" style={{ color: 'var(--ark-urgent)' }}>{err}</div>}

        {codes && (
          <div className="ark-inset small d-flex flex-column gap-1">
            {codes.codes.map((c) => <div key={c.label}><span className="arbio-subtle">{c.label}:</span> <b className="arbio-tabular">{c.code}</b></div>)}
            <span className="arbio-subtle">{codes.note}</span>
          </div>
        )}

        {!j.finished && (
          <div className="d-flex flex-wrap gap-2 pt-1">
            {j.status === 'new' && <button type="button" className="btn ark-btn ark-btn-sm ark-btn-primary" disabled={busy}
              onClick={() => act(`/api/partner/jobs/${j.id}/status`, { status: 'accepted' }, 'Accepted. The team can see it.')}>Accept job</button>}
            {(j.status === 'accepted' || j.status === 'problem') && <button type="button" className="btn ark-btn ark-btn-sm ark-btn-outline" disabled={busy}
              onClick={() => act(`/api/partner/jobs/${j.id}/status`, { status: 'on_the_way' }, 'The team knows you are on the way.')}>On my way</button>}
            {j.status !== 'new' && <button type="button" className="btn ark-btn ark-btn-sm ark-btn-brand" onClick={() => setPanel(panel === 'done' ? null : 'done')}>Mark done</button>}
            <button type="button" className="btn ark-btn ark-btn-sm ark-btn-outline" onClick={() => setPanel(panel === 'problem' ? null : 'problem')}>Report a problem</button>
            <button type="button" className="btn ark-btn ark-btn-sm ark-btn-outline" onClick={() => setPanel(panel === 'request' ? null : 'request')}>More time or cost</button>
            {j.access_open && !codes && <button type="button" className="btn ark-btn ark-btn-sm ark-btn-outline" onClick={showCodes}><i className="bi bi-key" aria-hidden="true" /> Entry codes</button>}
          </div>
        )}

        {panel === 'done' && (
          <div className="ark-inset d-flex flex-column gap-2">
            {j.checklist_items.length > 0 && (
              <fieldset className="d-flex flex-column gap-1">
                <legend className="ark-t-mono-11uc arbio-subtle mb-1">Checklist</legend>
                {j.checklist_items.map((c) => (
                  <label key={c} className="d-flex align-items-center gap-2 small">
                    <input type="checkbox" className="form-check-input m-0" checked={!!checks[c]} onChange={(e) => setChecks({ ...checks, [c]: e.target.checked })} />
                    {c}
                  </label>
                ))}
              </fieldset>
            )}
            <textarea className="form-control" rows={2} placeholder="Note for the team (what you did, anything missing)" aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
            <button type="button" className="btn ark-btn ark-btn-sm ark-btn-primary align-self-start" disabled={busy}
              onClick={() => act(`/api/partner/jobs/${j.id}/status`, { status: 'done', note, checklist: j.checklist_items.length ? checks : null }, 'Marked done. The team was told.')}>
              Confirm done
            </button>
          </div>
        )}
        {panel === 'problem' && (
          <div className="ark-inset d-flex flex-column gap-2">
            <textarea className="form-control" rows={2} placeholder="What is wrong? e.g. guests still inside, something broken" aria-label="Problem" value={note} onChange={(e) => setNote(e.target.value)} />
            <button type="button" className="btn ark-btn ark-btn-sm ark-btn-primary align-self-start" disabled={busy || !note.trim()}
              onClick={() => act(`/api/partner/jobs/${j.id}/problem`, { text: note }, 'Sent to the team. They will get back to you.')}>
              {busy ? 'Sending…' : 'Send to the team'}
            </button>
          </div>
        )}
        {panel === 'request' && (
          <div className="ark-inset d-flex flex-column gap-2">
            <div className="d-flex gap-2">
              <button type="button" className={`btn ark-btn ark-btn-sm ark-btn-pill ${reqKind === 'more_time' ? 'ark-btn-primary' : 'ark-btn-outline'}`} onClick={() => setReqKind('more_time')}>More time</button>
              <button type="button" className={`btn ark-btn ark-btn-sm ark-btn-pill ${reqKind === 'extra_cost' ? 'ark-btn-primary' : 'ark-btn-outline'}`} onClick={() => setReqKind('extra_cost')}>Extra cost</button>
            </div>
            {reqKind === 'extra_cost' && <input className="form-control" inputMode="decimal" placeholder="Amount in EUR" aria-label="Amount in EUR" value={amount} onChange={(e) => setAmount(e.target.value)} />}
            <textarea className="form-control" rows={2} placeholder={reqKind === 'more_time' ? 'Why, and until when? e.g. part arrives Monday' : 'What for? e.g. weekend call-out, spare part'} aria-label="Reason" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="small arbio-subtle">Property Management decides. Please don’t promise anything to the guests.</div>
            <button type="button" className="btn ark-btn ark-btn-sm ark-btn-primary align-self-start" disabled={busy || !note.trim() || (reqKind === 'extra_cost' && !(Number(amount) > 0))}
              onClick={() => act(`/api/partner/jobs/${j.id}/request`, { kind: reqKind, text: note, amount_eur: reqKind === 'extra_cost' ? Number(amount) : null }, 'Sent for approval.')}>
              Send request
            </button>
          </div>
        )}
      </div>
    </article>
  )
}
