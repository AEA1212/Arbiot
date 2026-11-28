import { usePoll } from '../api'
import Logo from '../Logo'
import type { ClockInfo } from '../App'
import type { Team } from './TeamDashboard'

interface Situation { id: string; title: string; enabled: boolean; guests: { reservation_id: string; name: string; number: string }[] }

const TEAM_ROLE: Record<string, string> = {
  guest_comm_de_at: 'Answers guests, owns every guest case',
  property_management_de: 'Berlin flats, owners, technicians',
  property_management_at: 'Vienna flats, owners, technicians',
  guest_experience: 'Compensation, damage, reviews',
  central_ops: 'Calendars, relocations, double bookings',
  finops: 'Payments, refunds, deposits',
}

export default function Hub({ clock }: { clock?: ClockInfo }) {
  const [teams] = usePoll<Team[]>('/api/teams', 4000)
  const [sits] = usePoll<Situation[]>('/api/situations', 15000)

  return (
    <div className="hub">
      <section className="hub-intro">
        <h1><Logo /></h1>
        <p className="muted">Every part of the system has its own link, like in real life. Guests use the chat, each team works in its own dashboard, and the simulator plays the world around them. Links open in a new tab.</p>
      </section>

      <section className="hub-group">
        <h2>Simulator</h2>
        <a className="hub-card wide" href="/simulator" target="_blank" rel="noopener">
          <div className="hub-card-h"><b>World simulator</b><span className="badge ai">control room</span></div>
          <div className="small">Simulated time <b>{clock?.now_human ?? '…'}</b>{clock?.busy && <> · <span className="badge ai">AI working…</span></>}</div>
          <div className="small muted">
            {clock?.next_event ? <>Next: {clock.next_event.at_human} · {clock.next_event.kind}{clock.next_event.situation ? ` (${clock.next_event.situation})` : ''}</> : 'No scheduled events left'}
          </div>
          <div className="small muted">Step the clock, trigger “If …” events, inject emails or device events, reset.</div>
        </a>
      </section>

      <section className="hub-group">
        <h2>Team dashboards</h2>
        <p className="small muted" style={{ margin: '0 0 8px' }}>Each team page has four tabs: Cases, Knowledge, Data (its view of the database) and Rules &amp; settings it owns.</p>
        <div className="hub-grid">
          {teams?.map((t) => (
            <a key={t.key} className="hub-card" href={`/team/${t.key}`} target="_blank" rel="noopener">
              <div className="hub-card-h">
                <b>{t.label}</b>
                <span className={`dot ${t.is_open ? 'on' : ''}`} title={t.is_open ? 'open now' : 'closed now'} />
              </div>
              <div className="small muted">{TEAM_ROLE[t.key]}</div>
              <div className="row small">
                {t.urgent > 0 && <span className="badge urgent">{t.urgent} urgent</span>}
                <span className="badge">{t.open} open</span>
                {t.approvals > 0 && <span className="badge ai">{t.approvals} to approve</span>}
                {(t.knowledge_review ?? 0) > 0 && <span className="badge high">{t.knowledge_review} knowledge to check</span>}
              </div>
              <div className="small">
                {t.on_duty.length > 0 ? <>On duty: <b>{t.on_duty.join(', ')}</b></> : <span className="muted">Nobody at the desk</span>}
                {t.oncall && <span className="muted"> · on call {t.oncall}</span>}
              </div>
            </a>
          ))}
        </div>
      </section>

      <section className="hub-group">
        <h2>Guest chat</h2>
        <div className="hub-grid">
          <a className="hub-card" href="/guest" target="_blank" rel="noopener">
            <div className="hub-card-h"><b>Guest chat (empty login)</b></div>
            <div className="small muted">What a guest sees: booking number, SMS code, then the chat.</div>
          </a>
          {sits?.flatMap((s) => s.guests.map((g) => (
            <a key={g.reservation_id} className={`hub-card ${s.enabled ? '' : 'dim'}`} href={`/guest?r=${encodeURIComponent(g.number)}`} target="_blank" rel="noopener">
              <div className="hub-card-h"><b>{g.name}</b><span className="mono muted">{s.id}</span></div>
              <div className="small muted">{s.title}{s.enabled ? '' : ' · situation off in simulator'}</div>
            </a>
          )))}
        </div>
        <p className="small muted">The SMS code shows on the login page in demo mode and in the simulator's SMS outbox.</p>
      </section>

    </div>
  )
}
