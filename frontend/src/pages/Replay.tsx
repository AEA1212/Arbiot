import { useState } from 'react'
import { api, usePoll } from '../api'
import type { ClockInfo } from '../App'

interface Ev {
  id: number; at_human: string; kind: string; source: string; text: string; status: string; conditional: boolean
  situation: string | null; case_id: number | null; result: string | null; refs: Record<string, any>
}
interface Situation { id: string; title: string; what: string; enabled: boolean; guests: { reservation_id: string; name: string; number: string }[] }
interface Sms { to: string; text: string; at: string; used: boolean }

const KINDS = ['guest_message', 'email', 'device_event', 'technician_note', 'partner_update', 'phone_call', 'outside_world', 'cleaning']

export default function Replay({ clock, reloadClock }: { clock?: ClockInfo; reloadClock: () => void }) {
  const [filter, setFilter] = useState<string>('')
  const [events, reloadEvents] = usePoll<Ev[]>(`/api/events${filter ? `?situation=${filter}` : ''}`, 2500)
  const [sits, reloadSits] = usePoll<Situation[]>('/api/situations', 5000)
  const [sms] = usePoll<Sms[]>('/api/dev/sms', 4000)
  const [busy, setBusy] = useState(false)
  const [lastLog, setLastLog] = useState<string[]>([])
  const [manual, setManual] = useState({ kind: 'guest_message', text: '', source: 'manual', reservation: '', subject: '' })

  async function run(path: string, body: unknown = {}) {
    setBusy(true)
    try {
      const r = await api<any>(path, { body })
      if (r?.log) setLastLog(r.log)
      if (r?.result) setLastLog([String(r.result)])
    } catch (e) { alert((e as Error).message) } finally {
      setBusy(false)
      reloadClock(); reloadEvents(); reloadSits()
    }
  }
  async function reset() {
    if (!confirm('Reset the whole simulation to Saturday 10:00? All cases, messages and approvals are deleted.')) return
    await run('/api/dev/reset')
  }
  async function sendManual() {
    const refs: Record<string, string> = {}
    if (manual.reservation) refs.reservationResourceId = manual.reservation
    if (manual.kind === 'email' && manual.subject) refs.subject = manual.subject
    await run('/api/events', { kind: manual.kind, text: manual.text, source: manual.source, refs })
    setManual({ ...manual, text: '' })
  }
  const allGuests = sits?.flatMap((s) => s.guests.map((g) => ({ ...g, sit: s.id }))) ?? []
  const working = busy || clock?.busy

  return (
    <div className="replay">
      <div className="stack">
        <section className="panel">
          <div className="panel-h"><h2>Clock</h2>{working && <span className="badge ai">AI working…</span>}</div>
          <div className="panel-b stack">
            <div style={{ fontSize: 20, fontWeight: 700 }}>{clock?.now_human}</div>
            {clock?.next_event
              ? <div className="small">Next: <b>{clock.next_event.at_human}</b> · {clock.next_event.kind}{clock.next_event.situation ? ` (${clock.next_event.situation})` : ''}<br /><span className="muted">{clock.next_event.text.slice(0, 120)}</span></div>
              : <div className="small muted">No scheduled events left.</div>}
            <div className="row">
              <button className="btn primary" disabled={!!working} onClick={() => run('/api/clock/step')}>⏭ Next event</button>
              <button className="btn" disabled={!!working} onClick={() => run('/api/clock/advance', { minutes: 15 })}>+15 min</button>
              <button className="btn" disabled={!!working} onClick={() => run('/api/clock/advance', { minutes: 60 })}>+1 h</button>
              <button className="btn" disabled={!!working} onClick={() => run('/api/clock/advance', { minutes: 360 })}>+6 h</button>
            </div>
            <div className="row">
              {clock?.playing
                ? <button className="btn" onClick={() => run('/api/clock/pause')}>⏸ Pause</button>
                : <>
                  <button className="btn" onClick={() => run('/api/clock/play', { speed: 60 })}>▶ ×60</button>
                  <button className="btn" onClick={() => run('/api/clock/play', { speed: 600 })}>▶ ×600</button>
                </>}
              <button className="btn danger" disabled={!!working} onClick={reset}>Reset simulation</button>
            </div>
            {lastLog.length > 0 && <details open><summary className="small">Last run ({lastLog.length})</summary>
              {lastLog.map((l, i) => <div key={i} className="mono">{l}</div>)}</details>}
          </div>
        </section>
        <section className="panel">
          <div className="panel-h"><h2>Situations</h2><span className="muted small">S01, S02, S05, S10 are on by default</span></div>
          <div className="panel-b">
            {sits?.map((s) => (
              <div key={s.id} className="sit">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span><b>{s.id}</b> {s.title}</span>
                  <span className="row">
                    {s.enabled ? <span className="badge ok">on</span> : <button className="btn sm" onClick={() => run(`/api/situations/${s.id}/enable`)}>enable</button>}
                    <button className="btn sm" onClick={() => setFilter(filter === s.id ? '' : s.id)}>{filter === s.id ? 'all' : 'filter'}</button>
                  </span>
                </div>
                <details><summary className="small">What is going on</summary><div className="small">{s.what}</div></details>
              </div>
            ))}
          </div>
        </section>
        <section className="panel">
          <div className="panel-h"><h2>Inject an event</h2></div>
          <div className="panel-b stack">
            <select value={manual.kind} onChange={(e) => setManual({ ...manual, kind: e.target.value })}>
              {KINDS.map((k) => <option key={k}>{k}</option>)}
            </select>
            <select value={manual.reservation} onChange={(e) => setManual({ ...manual, reservation: e.target.value })}>
              <option value="">(no guest)</option>
              {allGuests.map((g) => <option key={g.reservation_id + g.sit} value={g.reservation_id}>{g.sit} · {g.name}</option>)}
            </select>
            <input value={manual.source} onChange={(e) => setManual({ ...manual, source: e.target.value })} placeholder="From (sender / device / partner)" />
            {manual.kind === 'email' && <input value={manual.subject} onChange={(e) => setManual({ ...manual, subject: e.target.value })} placeholder="Subject" />}
            <textarea value={manual.text} onChange={(e) => setManual({ ...manual, text: e.target.value })} placeholder="Text" />
            <button className="btn primary" disabled={!manual.text.trim() || !!working} onClick={sendManual}>Send event now</button>
          </div>
        </section>
        <section className="panel">
          <div className="panel-h"><h2>📱 SMS outbox (demo)</h2></div>
          <div className="panel-b">
            {sms?.length === 0 && <div className="muted small">No SMS sent.</div>}
            {sms?.map((m, i) => <div key={i} className="small">{m.at} → {m.to}: <b>{m.text}</b>{m.used ? ' (used)' : ''}</div>)}
          </div>
        </section>
      </div>
      <section className="panel">
        <div className="panel-h">
          <h2>Event timeline</h2>
          <span className="muted small">{filter ? `situation ${filter}` : 'all'} · “If …” events only happen when you trigger them</span>
        </div>
        <div className="panel-b" style={{ overflowX: 'auto' }}>
          <table>
            <thead><tr><th>When</th><th>Kind</th><th>What</th><th>Status / result</th></tr></thead>
            <tbody>
              {events?.map((e) => (
                <tr key={e.id} className={e.status}>
                  <td className="small" style={{ whiteSpace: 'nowrap' }}>{e.at_human}<br /><span className="muted">{e.situation ?? ''}</span></td>
                  <td className="small">{e.kind}<br /><span className="muted">{e.source}</span></td>
                  <td className="small" style={{ maxWidth: 420 }}>{e.text}</td>
                  <td className="small" style={{ maxWidth: 360 }}>
                    <span className={`badge ${e.status === 'processed' ? 'ok' : e.status === 'failed' ? 'urgent' : e.status === 'conditional' ? 'ai' : ''}`}>{e.status}</span>
                    {e.case_id && <span className="muted"> case #{e.case_id}</span>}
                    {e.status === 'conditional' && (
                      <span className="row" style={{ marginTop: 4 }}>
                        <button className="btn sm ai" disabled={!!working} onClick={() => run(`/api/events/${e.id}/trigger`)}>Trigger now</button>
                        <button className="btn sm" disabled={!!working} onClick={() => run(`/api/events/${e.id}/skip`)}>Skip</button>
                      </span>
                    )}
                    {e.result && <div className="muted" style={{ marginTop: 4 }}>{e.result.slice(0, 260)}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
