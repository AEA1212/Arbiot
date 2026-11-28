import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import { api, usePoll } from '../api'
import type { ClockInfo } from '../App'
import ConfirmDialog from '../components/ConfirmDialog'
import { useToast } from '../components/ToastContext'

interface Ev {
  id: number
  at_human: string
  kind: string
  source: string
  text: string
  status: string
  conditional: boolean
  situation: string | null
  case_id: number | null
  result: string | null
  refs: Record<string, unknown>
}

interface Situation {
  id: string
  title: string
  what: string
  enabled: boolean
  guests: { reservation_id: string; name: string; number: string }[]
}

interface Sms {
  to: string
  text: string
  at: string
  used: boolean
}

const KINDS = [
  'guest_message',
  'email',
  'device_event',
  'technician_note',
  'partner_update',
  'phone_call',
  'outside_world',
  'cleaning',
]

function eventStatusMeta(status: string): { cls: string; icon: string } {
  if (status === 'processed') return { cls: 'arbio-pill-ok', icon: 'bi-check-circle-fill' }
  if (status === 'failed') return { cls: 'arbio-pill-urgent', icon: 'bi-exclamation-octagon-fill' }
  if (status === 'conditional') return { cls: 'arbio-pill-ai', icon: 'bi-lightning-charge-fill' }
  return { cls: '', icon: 'bi-clock' }
}

export default function Replay({ clock, reloadClock }: { clock?: ClockInfo; reloadClock: () => void }) {
  const [filter, setFilter] = useState<string>('')
  const [events, reloadEvents] = usePoll<Ev[]>(`/api/events${filter ? `?situation=${filter}` : ''}`, 2500)
  const [sits, reloadSits] = usePoll<Situation[]>('/api/situations', 5000)
  const [sms] = usePoll<Sms[]>('/api/dev/sms', 4000)
  const [busy, setBusy] = useState(false)
  const [lastLog, setLastLog] = useState<string[]>([])
  const [errorBanner, setErrorBanner] = useState<string>()
  const [confirmResetOpen, setConfirmResetOpen] = useState(false)
  const [manual, setManual] = useState({
    kind: 'guest_message',
    text: '',
    source: 'manual',
    reservation: '',
    subject: '',
  })
  const timelineCaptionId = useId()
  const { notify } = useToast()

  async function run(path: string, body: unknown = {}, successToast?: string) {
    setBusy(true)
    setErrorBanner(undefined)
    try {
      const r = await api<{ log?: string[]; result?: unknown }>(path, { body })
      if (r?.log) setLastLog(r.log)
      if (r?.result) setLastLog([String(r.result)])
      if (successToast) notify(successToast, 'success')
    } catch (e) {
      const msg = (e as Error).message
      setErrorBanner(msg)
      notify(msg, 'error')
    } finally {
      setBusy(false)
      reloadClock()
      reloadEvents()
      reloadSits()
    }
  }

  async function sendManual(e: FormEvent) {
    e.preventDefault()
    if (!manual.text.trim() || working) return
    const refs: Record<string, string> = {}
    if (manual.reservation) refs.reservationResourceId = manual.reservation
    if (manual.kind === 'email' && manual.subject) refs.subject = manual.subject
    await run('/api/events', { kind: manual.kind, text: manual.text, source: manual.source, refs }, 'Event injected.')
    setManual({ ...manual, text: '' })
  }

  const allGuests = sits?.flatMap((s) => s.guests.map((g) => ({ ...g, sit: s.id }))) ?? []
  const working = busy || Boolean(clock?.busy)

  return (
    <div className="d-flex flex-column gap-4">
      {/* Editorial Control Room Header */}
      <header className="d-flex flex-wrap align-items-end justify-content-between gap-3 pb-3 border-bottom">
        <div className="d-flex flex-column gap-2">
          <div>
            <span className="ark-eyebrow">Control Room</span>
          </div>
          <h1 className="ark-t-display-32 mb-0">World Simulator</h1>
        </div>
        <div className="d-flex flex-wrap align-items-center gap-2">
          {working && (
            <span className="arbio-pill arbio-pill-ai">
              <i className="bi bi-stars" aria-hidden="true" /> AI working…
            </span>
          )}
          <button
            type="button"
            className="btn ark-btn ark-btn-sm ark-btn-pill ark-btn-danger"
            disabled={working}
            onClick={() => setConfirmResetOpen(true)}
          >
            <i className="bi bi-arrow-counterclockwise" aria-hidden="true" /> Reset simulation
          </button>
        </div>
      </header>

      {errorBanner && (
        <div role="alert" className="ark-alert-error">
          <span className="d-inline-flex align-items-center gap-2">
            <i className="bi bi-exclamation-octagon-fill" aria-hidden="true" />
            <span>{errorBanner}</span>
          </span>
          <button
            type="button"
            className="btn ark-btn ark-btn-sm ark-btn-outline"
            style={{ minHeight: '1.75rem', padding: '0.2rem 0.5rem' }}
            aria-label="Dismiss error"
            onClick={() => setErrorBanner(undefined)}
          >
            <i className="bi bi-x-lg" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="row g-4 align-items-start">
        {/* Left Control Column */}
        <div className="col-12 col-xl-4 d-flex flex-column gap-4">
          {/* Clock Deck */}
          <section className="ark-card">
            <div className="ark-card__head">
              <span className="ark-section-eyebrow">Simulation Clock</span>
              <span className="ark-t-mono-11uc arbio-subtle">{clock?.playing ? `Playing ×${clock.speed}` : 'Paused'}</span>
            </div>
            <div className="ark-card__body d-flex flex-column gap-3">
              <div className="ark-t-display-32 arbio-tabular">{clock?.now_human ?? '…'}</div>

              {clock?.next_event ? (
                <div className="ark-inset small d-flex flex-column gap-1">
                  <div className="ark-t-mono-11uc">
                    Next · {clock.next_event.at_human} · {clock.next_event.kind}
                    {clock.next_event.situation ? ` (${clock.next_event.situation})` : ''}
                  </div>
                  <div className="arbio-subtle">{clock.next_event.text.slice(0, 120)}</div>
                </div>
              ) : (
                <div className="small arbio-subtle">No scheduled events remaining.</div>
              )}

              <div className="d-flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn ark-btn ark-btn-sm ark-btn-brand"
                  disabled={working}
                  onClick={() => void run('/api/clock/step')}
                >
                  <i className="bi bi-skip-forward-fill" aria-hidden="true" /> Next event
                </button>
                <button
                  type="button"
                  className="btn ark-btn ark-btn-sm ark-btn-outline"
                  disabled={working}
                  onClick={() => void run('/api/clock/advance', { minutes: 15 })}
                >
                  +15 min
                </button>
                <button
                  type="button"
                  className="btn ark-btn ark-btn-sm ark-btn-outline"
                  disabled={working}
                  onClick={() => void run('/api/clock/advance', { minutes: 60 })}
                >
                  +1 h
                </button>
                <button
                  type="button"
                  className="btn ark-btn ark-btn-sm ark-btn-outline"
                  disabled={working}
                  onClick={() => void run('/api/clock/advance', { minutes: 360 })}
                >
                  +6 h
                </button>
              </div>

              <div className="d-flex flex-wrap gap-2 pt-3 border-top">
                {clock?.playing ? (
                  <button
                    type="button"
                    className="btn ark-btn ark-btn-sm ark-btn-primary"
                    onClick={() => void run('/api/clock/pause')}
                  >
                    <i className="bi bi-pause-fill" aria-hidden="true" /> Pause
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn ark-btn ark-btn-sm ark-btn-outline"
                      onClick={() => void run('/api/clock/play', { speed: 60 })}
                    >
                      <i className="bi bi-play-fill" aria-hidden="true" /> ×60
                    </button>
                    <button
                      type="button"
                      className="btn ark-btn ark-btn-sm ark-btn-outline"
                      onClick={() => void run('/api/clock/play', { speed: 600 })}
                    >
                      <i className="bi bi-fast-forward-fill" aria-hidden="true" /> ×600
                    </button>
                  </>
                )}
              </div>

              {lastLog.length > 0 && (
                <details open>
                  <summary className="ark-t-mono-11uc arbio-subtle" style={{ cursor: 'pointer' }}>
                    Last run ({lastLog.length})
                  </summary>
                  <div className="ark-inset mt-2 d-flex flex-column gap-1">
                    {lastLog.map((l, i) => (
                      <div key={i} className="arbio-mono">
                        {l}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          </section>

          {/* Situations Toggle Card */}
          <section className="ark-card">
            <div className="ark-card__head">
              <span className="ark-section-eyebrow">Situations</span>
              <span className="ark-t-mono-11uc arbio-subtle">S01 · S02 · S05 · S10 default</span>
            </div>
            <div className="ark-card__body p-0" style={{ maxHeight: 380, overflowY: 'auto' }}>
              {sits?.map((s) => (
                <div key={s.id} className="px-4 py-3 border-bottom">
                  <div className="d-flex align-items-center justify-content-between gap-2">
                    <span className="small">
                      <span className="arbio-mono me-2" style={{ fontWeight: 500 }}>
                        {s.id}
                      </span>
                      <span>{s.title}</span>
                    </span>
                    <span className="d-inline-flex align-items-center gap-2 flex-shrink-0">
                      {s.enabled ? (
                        <span className="arbio-pill arbio-pill-ok">on</span>
                      ) : (
                        <button
                          type="button"
                          className="btn ark-btn ark-btn-sm ark-btn-outline"
                          style={{ minHeight: '1.7rem', padding: '0.15rem 0.6rem' }}
                          onClick={() => void run(`/api/situations/${s.id}/enable`, {}, `${s.id} enabled.`)}
                        >
                          Enable
                        </button>
                      )}
                      <button
                        type="button"
                        className={`btn ark-btn ark-btn-sm ${filter === s.id ? 'ark-btn-primary' : 'ark-btn-outline'}`}
                        style={{ minHeight: '1.7rem', padding: '0.15rem 0.6rem' }}
                        onClick={() => setFilter(filter === s.id ? '' : s.id)}
                      >
                        {filter === s.id ? 'All' : 'Filter'}
                      </button>
                    </span>
                  </div>
                  <details className="mt-2">
                    <summary className="ark-t-mono-11uc arbio-subtle" style={{ cursor: 'pointer' }}>
                      What is going on
                    </summary>
                    <p className="small mb-0 mt-2 arbio-subtle">{s.what}</p>
                  </details>
                </div>
              ))}
            </div>
          </section>

          {/* Manual Event Injector */}
          <section className="ark-card">
            <div className="ark-card__head">
              <span className="ark-section-eyebrow">Inject an Event</span>
            </div>
            <form onSubmit={sendManual} className="ark-card__body d-flex flex-column gap-3">
              <div>
                <label htmlFor="manual-kind" className="ark-t-mono-11uc arbio-subtle d-block mb-1">
                  Event kind
                </label>
                <select
                  id="manual-kind"
                  className="form-select form-select-sm"
                  value={manual.kind}
                  onChange={(e) => setManual({ ...manual, kind: e.target.value })}
                >
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="manual-rsv" className="ark-t-mono-11uc arbio-subtle d-block mb-1">
                  Guest reservation
                </label>
                <select
                  id="manual-rsv"
                  className="form-select form-select-sm"
                  value={manual.reservation}
                  onChange={(e) => setManual({ ...manual, reservation: e.target.value })}
                >
                  <option value="">(no guest)</option>
                  {allGuests.map((g) => (
                    <option key={g.reservation_id + g.sit} value={g.reservation_id}>
                      {g.sit} · {g.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="manual-source" className="ark-t-mono-11uc arbio-subtle d-block mb-1">
                  Source
                </label>
                <input
                  id="manual-source"
                  type="text"
                  className="form-control form-control-sm"
                  value={manual.source}
                  onChange={(e) => setManual({ ...manual, source: e.target.value })}
                  placeholder="From (sender / device / partner)"
                />
              </div>

              {manual.kind === 'email' && (
                <div>
                  <label htmlFor="manual-subject" className="ark-t-mono-11uc arbio-subtle d-block mb-1">
                    Email subject
                  </label>
                  <input
                    id="manual-subject"
                    type="text"
                    className="form-control form-control-sm"
                    value={manual.subject}
                    onChange={(e) => setManual({ ...manual, subject: e.target.value })}
                    placeholder="Subject"
                  />
                </div>
              )}

              <div>
                <label htmlFor="manual-text" className="ark-t-mono-11uc arbio-subtle d-block mb-1">
                  Payload
                </label>
                <textarea
                  id="manual-text"
                  className="form-control form-control-sm arbio-autogrow"
                  value={manual.text}
                  onChange={(e) => setManual({ ...manual, text: e.target.value })}
                  placeholder="Event message or payload…"
                />
              </div>

              <button
                type="submit"
                className="btn ark-btn ark-btn-pill ark-btn-primary w-100"
                disabled={!manual.text.trim() || working}
              >
                <i className="bi bi-send-fill" aria-hidden="true" /> Send event now
              </button>
            </form>
          </section>

          {/* Demo SMS Outbox */}
          <section className="ark-card">
            <div className="ark-card__head">
              <span className="ark-section-eyebrow">SMS Outbox (Demo)</span>
            </div>
            <div className="ark-card__body d-flex flex-column gap-2 small">
              {sms?.length === 0 && <div className="arbio-subtle">No SMS sent yet.</div>}
              {sms?.map((m, i) => (
                <div key={i} className="pb-2 border-bottom">
                  <span className="ark-t-mono-11uc arbio-subtle me-2">{m.at}</span>
                  <span>→ {m.to}: </span>
                  <span style={{ fontWeight: 500 }}>{m.text}</span>
                  {m.used ? ' (used)' : ''}
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Right Event Timeline Table */}
        <div className="col-12 col-xl-8">
          <section className="ark-card">
            <div className="ark-card__head">
              <span className="ark-section-eyebrow">Event Timeline</span>
              <span className="ark-t-mono-11uc arbio-subtle">
                {filter ? `Filtered: ${filter}` : 'All active situations'} · Conditional events fire on trigger
              </span>
            </div>
            <div className="ark-card__body">
              <div tabIndex={0} role="region" aria-labelledby={timelineCaptionId} className="arbio-table-wrap">
                <table className="arbio-table">
                  <caption id={timelineCaptionId}>
                    Simulated world event timeline ({events?.length ?? 0} events)
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">When</th>
                      <th scope="col">Kind</th>
                      <th scope="col">What</th>
                      <th scope="col">Status / Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events?.map((e) => {
                      const sm = eventStatusMeta(e.status)
                      return (
                        <tr key={e.id} className={`is-${e.status}`}>
                          <th scope="row" className="arbio-tabular">
                            <div>{e.at_human}</div>
                            {e.situation && <div className="ark-t-mono-11uc arbio-subtle mt-1">{e.situation}</div>}
                          </th>
                          <td data-label="Kind">
                            <div>{e.kind}</div>
                            <div className="small arbio-subtle">{e.source}</div>
                          </td>
                          <td data-label="What" style={{ maxWidth: 420 }}>
                            {e.text}
                          </td>
                          <td data-label="Status" style={{ maxWidth: 340 }}>
                            <div className="d-flex flex-wrap align-items-center gap-2">
                              <span className={`arbio-pill ${sm.cls}`}>
                                <i className={`bi ${sm.icon}`} aria-hidden="true" /> {e.status}
                              </span>
                              {e.case_id && <span className="ark-t-mono-11uc arbio-subtle">case #{e.case_id}</span>}
                            </div>
                            {e.status === 'conditional' && (
                              <div className="d-flex flex-wrap gap-2 mt-2">
                                <button
                                  type="button"
                                  className="btn ark-btn ark-btn-sm ark-btn-brand"
                                  disabled={working}
                                  onClick={() => void run(`/api/events/${e.id}/trigger`)}
                                >
                                  Trigger now
                                </button>
                                <button
                                  type="button"
                                  className="btn ark-btn ark-btn-sm ark-btn-outline"
                                  disabled={working}
                                  onClick={() => void run(`/api/events/${e.id}/skip`)}
                                >
                                  Skip
                                </button>
                              </div>
                            )}
                            {e.result && <div className="small arbio-subtle mt-2">{e.result.slice(0, 260)}</div>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Native <dialog> modal replacing blocking window.confirm() */}
      <ConfirmDialog
        open={confirmResetOpen}
        title="Reset the entire simulation?"
        description="This rewinds the simulated clock to Saturday 28 Nov at 10:00 and deletes all created cases, messages, and approvals."
        confirmLabel="Reset simulation"
        cancelLabel="Keep current state"
        destructive
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={() => {
          setConfirmResetOpen(false)
          void run('/api/dev/reset', {}, 'Simulation reset to Saturday 10:00.')
        }}
      />
    </div>
  )
}
