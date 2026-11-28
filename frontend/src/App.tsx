import { useEffect } from 'react'
import { usePoll } from './api'
import Logo from './Logo'
import GuestChat from './pages/GuestChat'
import Hub from './pages/Hub'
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
  | { page: 'notfound' }

/** Each part of the system lives at its own URL (the backend serves index.html for every non-API path). */
function route(path: string): Route {
  const p = path.replace(/\/+$/, '') || '/'
  if (p === '/') return { page: 'hub' }
  if (p === '/guest') return { page: 'guest' }
  if (p === '/simulator') return { page: 'simulator' }
  const m = p.match(/^\/team\/([a-z_]+)$/)
  if (m) return { page: 'team', team: m[1] }
  return { page: 'notfound' }
}

const TITLES: Record<Route['page'], string> = {
  hub: 'Arbiot', guest: 'Arbiot · Guest help', team: 'Team dashboard · Arbiot', simulator: 'Simulator · Arbiot',
  notfound: 'Not found · Arbiot',
}

export default function App() {
  const r = route(window.location.pathname)
  // a team dashboard names itself after its team
  useEffect(() => { if (r.page !== 'team') document.title = TITLES[r.page] }, [r.page])

  if (r.page === 'guest') {
    return (
      <div className="guest-app">
        <header className="guest-top"><Logo className="brand" /><span className="muted small">guest help</span></header>
        <main><GuestChat /></main>
      </div>
    )
  }
  return <OpsShell r={r} />
}

function OpsShell({ r }: { r: Route }) {
  const [clock, reloadClock] = usePoll<ClockInfo>('/api/clock', 1500)
  const label = r.page === 'team' ? 'Team dashboard' : r.page === 'simulator' ? 'Simulator' : ''
  return (
    <>
      <header className="topbar">
        <a className="brand" href="/" style={{ color: 'inherit', textDecoration: 'none' }}><Logo /></a>
        {label && <span className="muted">/ {label}</span>}
        <div className="clock">
          <span className="muted small">Simulated time</span>
          <span className="time">{clock?.now_human ?? '…'}</span>
          {clock?.busy && <span className="badge ai">AI working…</span>}
          {clock && !clock.llm && <span className="badge urgent">LLM off</span>}
          {r.page !== 'hub' && <a className="btn sm" href="/">All links</a>}
        </div>
      </header>
      <main>
        {r.page === 'hub' && <Hub clock={clock} />}
        {r.page === 'team' && <TeamDashboard team={r.team} />}
        {r.page === 'simulator' && <Replay clock={clock} reloadClock={reloadClock} />}
        {r.page === 'notfound' && <div className="panel empty">This page does not exist. <a href="/">Open the overview</a></div>}
      </main>
    </>
  )
}
