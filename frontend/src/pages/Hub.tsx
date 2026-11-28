import type { CSSProperties } from 'react'
import { usePoll } from '../api'
import type { ClockInfo } from '../App'
import type { Team } from './TeamDashboard'

interface Situation {
  id: string
  title: string
  enabled: boolean
  guests: { reservation_id: string; name: string; number: string }[]
}

interface PartnerRow { key: string; name: string; kind: string; city: string; members: string[]; open_jobs: number; new_jobs: number; late_jobs: number }

interface OverviewStats {
  events_processed: number
  ai_messages: number
  cases: number
  open_cases: number
  pending_approvals: number
}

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
  const [overview] = usePoll<OverviewStats>('/api/overview', 4000)
  const [partnerList] = usePoll<PartnerRow[]>('/api/partners', 8000)

  const totalOpen = overview?.open_cases ?? teams?.reduce((sum, t) => sum + t.open, 0) ?? 0
  const totalUrgent = teams?.reduce((sum, t) => sum + t.urgent, 0) ?? 0
  const totalApprovals = overview?.pending_approvals ?? teams?.reduce((sum, t) => sum + t.approvals, 0) ?? 0
  const activeSits = sits?.filter((s) => s.enabled).length ?? 0

  return (
    <div className="d-flex flex-column gap-5">
      {/* Editorial Header — exact rhythm of Arbio's official guest reservation hub */}
      <section className="d-flex flex-column gap-4 pt-2">
        <div className="row g-4 align-items-end">
          <div className="col-12 col-lg-8">
            <div className="mb-3">
              <span className="ark-eyebrow">Arbiot · Operations Command</span>
            </div>
            <h1 className="ark-t-hero mb-3">
              AI in the background.
              <br />
              People in the foreground.
            </h1>
            <p className="arbio-subtle mb-0" style={{ maxWidth: '58ch' }}>
              Every workspace opens at its own URL. Guests message through their stay sanctuary, each operations team manages cases, knowledge, and rules, and the simulator replays real-world events around them.
            </p>
          </div>

          <div className="col-12 col-lg-4 d-flex flex-column align-items-lg-end gap-3">
            <div className="text-lg-end">
              <div className="ark-t-display-20">Berlin &amp; Vienna Portfolio</div>
              <div className="small arbio-subtle">
                {teams ? `${teams.length} operations teams` : 'Loading teams…'} · {activeSits} active situations
              </div>
            </div>
            <div className="d-flex flex-wrap gap-2">
              <a
                className="btn ark-btn ark-btn-pill ark-btn-brand"
                href="/simulator"
                target="_blank"
                rel="noopener"
              >
                <i className="bi bi-play-fill" aria-hidden="true" /> Open Simulator
              </a>
              <a
                className="btn ark-btn ark-btn-pill ark-btn-outline"
                href="/guest"
                target="_blank"
                rel="noopener"
              >
                Guest Portal
              </a>
              <a
                className="btn ark-btn ark-btn-pill ark-btn-outline"
                href="/demo"
                target="_blank"
                rel="noopener"
              >
                <i className="bi bi-diagram-3" aria-hidden="true" /> Watch Demo
              </a>
            </div>
          </div>
        </div>

        {/* Official Arbio Divided Metadata Strip (matches CHECK-IN | CHECK-OUT) */}
        <div className="ark-meta-strip" style={{ '--ark-meta-cols': 4 } as CSSProperties}>
          <div className="ark-meta-cell">
            <span className="ark-t-mono-11uc arbio-subtle">Simulated time</span>
            <span className="ark-t-display-24 arbio-tabular">{clock?.now_human ?? '…'}</span>
            <span className="ark-t-mono-11uc arbio-subtle text-truncate">
              {clock?.next_event
                ? `Next ${clock.next_event.at_human} · ${clock.next_event.kind}`
                : 'No scheduled events remaining'}
            </span>
          </div>

          <div className="ark-meta-cell">
            <span className="ark-t-mono-11uc arbio-subtle">Open cases</span>
            <span className="ark-t-display-24 arbio-tabular">{totalOpen}</span>
            <span className="ark-t-mono-11uc arbio-subtle">
              {overview
                ? `${overview.events_processed} events · ${overview.ai_messages} AI replies`
                : `Across ${teams?.length ?? 6} desks`}
            </span>
          </div>

          <div className="ark-meta-cell">
            <span className="ark-t-mono-11uc arbio-subtle">Urgent</span>
            <span
              className="ark-t-display-24 arbio-tabular"
              style={totalUrgent > 0 ? { color: 'var(--ark-urgent)' } : undefined}
            >
              {totalUrgent}
            </span>
            <span className="ark-t-mono-11uc arbio-subtle">
              {totalUrgent > 0 ? 'Immediate response required' : 'Queue calm'}
            </span>
          </div>

          <div className="ark-meta-cell">
            <span className="ark-t-mono-11uc arbio-subtle">Awaiting OK</span>
            <span className="ark-t-display-24 arbio-tabular">{totalApprovals}</span>
            <span className="ark-t-mono-11uc arbio-subtle">Human-in-the-loop sign-offs</span>
          </div>
        </div>
      </section>

      {/* Team Dashboards */}
      <section aria-labelledby="hub-teams-heading">
        <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4">
          <div className="d-flex flex-column gap-2">
            <span className="ark-section-eyebrow">Operations Teams</span>
            <h2 id="hub-teams-heading" className="ark-t-display-24 mb-0">
              Team dashboards
            </h2>
          </div>
          <p className="small arbio-subtle mb-0">
            Cases, Schedule, Knowledge, Data, and Rules &amp; settings per team. Opens in a new tab.
          </p>
        </div>

        <div className="row g-4">
          {teams?.map((t) => (
            <div key={t.key} className="col-12 col-md-6 col-xl-4 d-flex">
              <a className="ark-link-card w-100" href={`/team/${t.key}`} target="_blank" rel="noopener">
                <div className="d-flex align-items-baseline justify-content-between gap-2">
                  <span className="ark-t-display-20">{t.label}</span>
                  <span className="d-inline-flex align-items-center gap-2 ark-t-mono-11uc arbio-subtle flex-shrink-0">
                    <span className={`arbio-status-dot ${t.is_open ? 'is-open' : ''}`} aria-hidden="true" />
                    <span>{t.is_open ? 'Open' : 'Closed'}</span>
                  </span>
                </div>

                <div className="small arbio-subtle">{TEAM_ROLE[t.key]}</div>

                <div className="d-flex flex-wrap gap-2 pt-1">
                  {t.urgent > 0 && (
                    <span className="arbio-pill arbio-pill-urgent">
                      <i className="bi bi-exclamation-triangle-fill" aria-hidden="true" /> {t.urgent} urgent
                    </span>
                  )}
                  <span className="arbio-pill arbio-tabular">
                    <i className="bi bi-folder2-open" aria-hidden="true" /> {t.open} open
                  </span>
                  {t.open_tasks > 0 && (
                    <span className="arbio-pill arbio-tabular">
                      <i className="bi bi-list-check" aria-hidden="true" /> {t.open_tasks} tasks
                    </span>
                  )}
                  {t.approvals > 0 && (
                    <span className="arbio-pill arbio-pill-ai">
                      <i className="bi bi-check2-circle" aria-hidden="true" /> {t.approvals} to OK
                    </span>
                  )}
                  {(t.knowledge_review ?? 0) > 0 && (
                    <span className="arbio-pill arbio-pill-high">
                      <i className="bi bi-book" aria-hidden="true" /> {t.knowledge_review} KB check
                    </span>
                  )}
                </div>

                <div className="small mt-auto pt-3 border-top arbio-subtle">
                  {t.on_duty.length > 0 ? (
                    <>
                      On duty:{' '}
                      <span style={{ color: 'var(--ark-text-default)', fontWeight: 500 }}>{t.on_duty.join(', ')}</span>
                    </>
                  ) : (
                    <span>Nobody at the desk</span>
                  )}
                  {t.oncall && <span> · on call {t.oncall}</span>}
                </div>
              </a>
            </div>
          ))}
        </div>
      </section>

      {/* Guest Chat Launchpad */}
      <section className="ark-section-divider" aria-labelledby="hub-partners-heading">
        <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4">
          <div>
            <span className="ark-section-eyebrow">External partners</span>
            <h2 id="hub-partners-heading" className="ark-t-display-24 mb-0">Partner portal</h2>
          </div>
          <span className="small arbio-subtle">Cleaning companies and technicians see only their own jobs. Opens in a new tab.</span>
        </div>
        <div className="row g-3">
          {partnerList?.map((p) => (
            <div key={p.key} className="col-12 col-md-6 col-xl-4">
              <a className="ark-card d-flex flex-column gap-2 p-4 h-100 text-decoration-none text-reset" href={`/partner/${p.key}`} target="_blank" rel="noopener">
                <div className="d-flex justify-content-between align-items-start gap-2">
                  <span className="ark-t-display-20">{p.name}</span>
                  <span className="arbio-pill">{p.kind === 'cleaning' ? 'Cleaning' : 'Technician'}</span>
                </div>
                <span className="small arbio-subtle">{p.city}{p.members.length ? ` · ${p.members.join(', ')}` : ''}</span>
                <div className="d-flex flex-wrap gap-2">
                  <span className="arbio-pill">{p.open_jobs} open</span>
                  {p.new_jobs > 0 && <span className="arbio-pill arbio-pill-high">{p.new_jobs} to accept</span>}
                  {p.late_jobs > 0 && <span className="arbio-pill arbio-pill-urgent">{p.late_jobs} past planned time</span>}
                </div>
              </a>
            </div>
          ))}
        </div>
      </section>

      <section className="ark-section-divider" aria-labelledby="hub-guests-heading">
        <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4">
          <div className="d-flex flex-column gap-2">
            <span className="ark-section-eyebrow">Guest Sanctuary</span>
            <h2 id="hub-guests-heading" className="ark-t-display-24 mb-0">
              Guest chat portals
            </h2>
          </div>
          <p className="small arbio-subtle mb-0">
            SMS verification codes appear on the login page in demo mode and inside the simulator&apos;s SMS outbox.
          </p>
        </div>

        <div className="row g-4">
          <div className="col-12 col-md-6 col-xl-4 d-flex">
            <a className="ark-link-card w-100" href="/guest" target="_blank" rel="noopener">
              <div className="d-flex align-items-baseline justify-content-between gap-2">
                <span className="ark-t-display-20">Guest chat</span>
                <span className="arbio-pill arbio-pill-ai">
                  <i className="bi bi-chat-dots" aria-hidden="true" /> Empty login
                </span>
              </div>
              <div className="small arbio-subtle">
                Standard guest flow: enter reservation number, verify SMS code, and start chatting.
              </div>
            </a>
          </div>

          {sits?.flatMap((s) =>
            s.guests.map((g) => (
              <div key={g.reservation_id} className="col-12 col-md-6 col-xl-4 d-flex">
                <a
                  className={`ark-link-card w-100 ${s.enabled ? '' : 'is-dim'}`}
                  href={`/guest?r=${encodeURIComponent(g.number)}`}
                  target="_blank"
                  rel="noopener"
                >
                  <div className="d-flex align-items-baseline justify-content-between gap-2">
                    <span className="ark-t-display-20">{g.name}</span>
                    <span className={`arbio-pill ${s.enabled ? 'arbio-pill-ok' : ''}`}>{s.id}</span>
                  </div>
                  <div className="small arbio-subtle">
                    {s.title}
                    {s.enabled ? '' : ' · off in simulator'}
                  </div>
                </a>
              </div>
            )),
          )}
        </div>
      </section>
    </div>
  )
}
