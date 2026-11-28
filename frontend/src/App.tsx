import { useEffect } from 'react'
import { usePoll } from './api'
import Logo from './Logo'
import BrandLogo from './components/BrandLogo'
import ThemeToggle from './components/ThemeToggle'
import GuestChat from './pages/GuestChat'
import Demo from './pages/Demo'
import Hub from './pages/Hub'
import PartnerPortal from './pages/PartnerPortal'
import Replay from './pages/Replay'
import TeamDashboard from './pages/TeamDashboard'

export interface ClockInfo {
  now: string
  now_human: string
  playing: boolean
  speed: number
  busy: boolean
  llm: boolean
  next_event: { at_human: string; kind: string; text: string; situation: string | null } | null
}

type Route =
  | { page: 'hub' }
  | { page: 'guest' }
  | { page: 'team'; team: string }
  | { page: 'simulator' }
  | { page: 'demo' }
  | { page: 'partner'; key: string | null }
  | { page: 'notfound' }

/** Each part of the system lives at its own URL (the backend serves index.html for every non-API path). */
function route(path: string): Route {
  const p = path.replace(/\/+$/, '') || '/'
  if (p === '/') return { page: 'hub' }
  if (p === '/guest') return { page: 'guest' }
  if (p === '/simulator') return { page: 'simulator' }
  if (p === '/demo') return { page: 'demo' }
  if (p === '/partner') return { page: 'partner', key: null }
  const pm = p.match(/^\/partner\/([a-z0-9-]+)$/)
  if (pm) return { page: 'partner', key: pm[1] }
  const m = p.match(/^\/team\/([a-z_]+)$/)
  if (m) return { page: 'team', team: m[1] }
  return { page: 'notfound' }
}

const TITLES: Record<Route['page'], string> = {
  hub: 'Arbiot',
  guest: 'Your Stay · Arbiot',
  team: 'Team Workspace · Arbiot',
  simulator: 'World Simulator · Arbiot',
  demo: 'Demo · Arbiot',
  partner: 'Partner portal · Arbiot',
  notfound: 'Not found · Arbiot',
}

export default function App() {
  const r = route(window.location.pathname)
  useEffect(() => {
    if (r.page !== 'team') document.title = TITLES[r.page]
  }, [r.page])

  if (r.page === 'partner') {
    return (
      <div className="min-vh-100 d-flex flex-column">
        <header className="ark-app-bar">
          <div className="ark-app-bar__inner">
            <div className="d-flex align-items-center gap-3">
              <a href="/partner" className="text-decoration-none d-inline-flex align-items-center" aria-label="Arbiot partner portal">
                <BrandLogo height={22} />
              </a>
              <span className="border-start ps-3 ark-t-mono-12uc arbio-subtle">Partner portal</span>
            </div>
            <ThemeToggle />
          </div>
        </header>
        <main className="ark-editorial-shell flex-grow-1">
          <PartnerPortal partnerKey={r.key} />
        </main>
      </div>
    )
  }

  if (r.page === 'guest') {
    return (
      <div className="min-vh-100 d-flex flex-column">
        <header className="ark-app-bar">
          <div className="ark-app-bar__inner">
            <div className="d-flex align-items-center gap-3">
              <a href="/guest" className="text-decoration-none d-inline-flex align-items-center" aria-label="Arbiot Guest Stay">
                <BrandLogo height={22} />
              </a>
              <span className="border-start ps-3 ark-t-mono-12uc arbio-subtle">Your Stay</span>
            </div>
            <div className="d-flex align-items-center gap-3">
              <ThemeToggle />
              <a className="btn ark-btn ark-btn-sm ark-btn-pill ark-btn-primary d-none d-sm-inline-flex" href="/">
                Arbiot
              </a>
            </div>
          </div>
        </header>

        <main className="ark-editorial-shell flex-grow-1">
          <GuestChat />
        </main>

        <footer className="ark-site-footer">
          <div className="ark-site-footer__inner">
            <BrandLogo height={18} />
            <span className="ark-t-mono-11uc arbio-subtle">Arbiot Guest Sanctuary · 24/7 Local Concierge</span>
          </div>
        </footer>
      </div>
    )
  }

  return <OpsShell r={r} />
}

function OpsShell({ r }: { r: Route }) {
  const [clock, reloadClock] = usePoll<ClockInfo>('/api/clock', 1500)
  const routeLabel = r.page === 'team' ? 'Team Workspace' : r.page === 'simulator' ? 'World Simulator' : r.page === 'demo' ? 'Demo' : ''

  return (
    <div className="min-vh-100 d-flex flex-column">
      <header className="ark-app-bar">
        <div className="ark-app-bar__inner">
          <div className="d-flex align-items-center gap-3">
            <a
              href="/"
              className="text-decoration-none d-inline-flex align-items-center gap-3 text-reset"
              aria-label="Arbiot overview"
            >
              <BrandLogo height={22} />
              <span className="border-start ps-3 d-inline-flex align-items-center">
                <Logo />
              </span>
            </a>
            {routeLabel && (
              <span className="d-none d-md-inline-flex align-items-center gap-2 ark-t-mono-12uc arbio-subtle">
                <i className="bi bi-chevron-right" aria-hidden="true" />
                <span>{routeLabel}</span>
              </span>
            )}
          </div>

          <div className="d-flex flex-wrap align-items-center gap-2 gap-md-3">
            <div className="ark-header-chip" title="Simulated operations clock">
              <i className="bi bi-clock" aria-hidden="true" />
              <span className="d-none d-lg-inline arbio-subtle">SIM</span>
              <span className="arbio-tabular">{clock?.now_human ?? '…'}</span>
            </div>

            {clock?.busy && (
              <span className="arbio-pill arbio-pill-ai">
                <i className="bi bi-stars" aria-hidden="true" /> AI working…
              </span>
            )}
            {clock && !clock.llm && (
              <span className="arbio-pill arbio-pill-urgent">
                <i className="bi bi-exclamation-triangle-fill" aria-hidden="true" /> LLM off
              </span>
            )}

            <ThemeToggle />

            {r.page === 'hub' ? (
              <a
                className="btn ark-btn ark-btn-sm ark-btn-pill ark-btn-primary"
                href="/simulator"
                target="_blank"
                rel="noopener"
              >
                World Simulator
              </a>
            ) : (
              <a className="btn ark-btn ark-btn-sm ark-btn-pill ark-btn-outline" href="/">
                <i className="bi bi-grid" aria-hidden="true" /> All links
              </a>
            )}
          </div>
        </div>
      </header>

      <main
        className={
          r.page === 'hub' || r.page === 'demo'
            ? 'ark-editorial-shell flex-grow-1'
            : r.page === 'team'
              ? 'ark-page-shell ark-page-shell--workspace flex-grow-1'
              : 'ark-page-shell flex-grow-1'
        }
      >
        {r.page === 'hub' && <Hub clock={clock} />}
        {r.page === 'team' && <TeamDashboard team={r.team} />}
        {r.page === 'simulator' && <Replay clock={clock} reloadClock={reloadClock} />}
        {r.page === 'demo' && <Demo />}
        {r.page === 'notfound' && (
          <div className="ark-card my-4">
            <div className="ark-card__body p-5 text-center d-flex flex-column align-items-center gap-3">
              <span className="ark-eyebrow">404</span>
              <h1 className="ark-t-display-24 mb-0">Page not found</h1>
              <p className="arbio-subtle mb-0">This Arbiot route does not exist.</p>
              <a className="btn ark-btn ark-btn-pill ark-btn-primary mt-1" href="/">
                Open overview
              </a>
            </div>
          </div>
        )}
      </main>

      {r.page === 'hub' && (
        <footer className="ark-site-footer">
          <div className="ark-site-footer__inner">
            <div className="d-flex align-items-center gap-3">
              <BrandLogo height={18} />
              <span className="border-start ps-3 d-inline-flex align-items-center">
                <Logo />
              </span>
            </div>
            <span className="ark-t-mono-11uc arbio-subtle">
              AI in the background · People in the foreground · Berlin &amp; Vienna
            </span>
          </div>
        </footer>
      )}
    </div>
  )
}
