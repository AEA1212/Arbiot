import { useCallback, useEffect, useState } from 'react'
import SnapWindow from '../components/SnapWindow'
import { SNAPS } from './demoSnaps'

/* The demo walkthrough from the artifact, rebuilt in the Arbiot site style.
   One small graph, four situations, a few steps each; the active path lights up. */

type NodeKind = 'src' | 'ai' | 'core' | 'human'
// id: [x, y, w, h, kind, title, subtitle]
const N: Record<string, [number, number, number, number, NodeKind, string, string]> = {
  chat: [20, 20, 160, 70, 'src', 'Guest chat', 'messages'],
  email: [20, 135, 160, 70, 'src', 'Email', 'building mgmt, owners'],
  devices: [20, 250, 160, 70, 'src', 'Devices & partners', 'locks, cleaners, timers'],
  inbox: [240, 20, 120, 300, 'core', 'Inbox', 'one queue'],
  ai: [430, 50, 200, 80, 'ai', 'AI assistant', 'guardrails first'],
  backend: [430, 220, 200, 80, 'core', 'Backend', 'rules · data · codes'],
  out: [710, 50, 200, 80, 'human', 'Guest', 'gets the answer'],
  team: [710, 220, 200, 80, 'human', 'Team', 'decides · approves'],
}
// [from, to, label, mode] mode: h = horizontal curve, v = vertical line
const E: [string, string, string, 'h' | 'v'][] = [
  ['chat', 'inbox', '', 'h'], ['email', 'inbox', '', 'h'], ['devices', 'inbox', '', 'h'],
  ['inbox', 'ai', 'messages', 'h'], ['inbox', 'backend', 'events', 'h'],
  ['ai', 'backend', 'safe tools', 'v'], ['ai', 'out', 'solved', 'h'],
  ['backend', 'team', 'case', 'h'], ['team', 'out', 'reply / approve', 'v'],
]

interface Step { t: string; h: string; b: string; r: string; n: string[]; e: string[] }
interface Scenario { id: string; label: string; guest: { name: string; number: string }; team: string; teamLabel: string; steps: Step[] }

const SCENARIOS: Scenario[] = [
  {
    id: 's02', label: 'Locked out at night', guest: { name: 'Daniel', number: '5173388875' },
    team: 'guest_comm_de_at', teamLabel: 'Guest Communication',
    steps: [
      { t: 'Sat 10:00', h: 'The lock battery is at 9%', b: 'The backend sees it and knows Daniel arrives tonight. No AI needed.', r: 'Urgent task: Sophie (on call) gets a call to change the batteries.',
        n: ['devices', 'inbox', 'backend', 'team'], e: ['devices>inbox', 'inbox>backend', 'backend>team'] },
      { t: 'Sat 22:10', h: '“My flight is late, I arrive at 23:40.”', b: 'The AI checks his booking and gives him his own door code.', r: 'Solved by the AI alone.',
        n: ['chat', 'inbox', 'ai', 'backend', 'out'], e: ['chat>inbox', 'inbox>ai', 'ai>backend', 'ai>out'] },
      { t: 'Sat 23:46', h: 'The lock stops responding', b: 'The backend opens an urgent lockout case.', r: 'Marek (night phone) gets a call.',
        n: ['devices', 'inbox', 'backend', 'team'], e: ['devices>inbox', 'inbox>backend', 'backend>team'] },
      { t: 'Sat 23:47', h: '“The door does not open.”', b: 'The AI asks the backend for the backup key. The backend checks that his stay has started and the lock is broken, then releases the key box code.', r: 'Daniel gets in. The team gets the lock repair task.',
        n: ['chat', 'inbox', 'ai', 'backend', 'out', 'team'], e: ['chat>inbox', 'inbox>ai', 'ai>backend', 'ai>out', 'backend>team'] },
    ],
  },
  {
    id: 's05', label: 'Five friends by car', guest: { name: 'Carlos', number: 'HMBX94LK7E' },
    team: 'guest_comm_de_at', teamLabel: 'Guest Communication',
    steps: [
      { t: 'Fri 11:02', h: 'Email: new building door code from 1 December', b: 'The AI stores it without ever seeing the code. The backend drafts a notice for Carlos, who stays past 1 December.', r: 'Lena approves it. The code is filled in when it is sent.',
        n: ['email', 'inbox', 'ai', 'backend', 'team', 'out'], e: ['email>inbox', 'inbox>ai', 'ai>backend', 'backend>team', 'team>out'] },
      { t: 'Sat 15:12', h: '“Where is the garage remote?”', b: 'The AI finds the answer in the apartment info.', r: 'Solved by the AI alone.',
        n: ['chat', 'inbox', 'ai', 'backend', 'out'], e: ['chat>inbox', 'inbox>ai', 'ai>backend', 'ai>out'] },
      { t: 'Sat 15:48', h: '“The washing machine is broken!”', b: 'The AI sees it is marked broken and admits it. It suggests compensation but names no amount.', r: 'A person approves the compensation.',
        n: ['chat', 'inbox', 'ai', 'backend', 'out', 'team'], e: ['chat>inbox', 'inbox>ai', 'ai>backend', 'ai>out', 'backend>team'] },
    ],
  },
  {
    id: 's01', label: 'No heating, toddler', guest: { name: 'Anna', number: '5147351108' },
    team: 'property_management_de', teamLabel: 'Property Management Berlin',
    steps: [
      { t: 'Sat 10:00', h: '“One heater is not enough, it is cold.”', b: 'There is a two-year-old in the flat, so the guardrails make it urgent. The AI tells Anna when she will hear back.', r: 'Sophie (on call) gets a call.',
        n: ['chat', 'inbox', 'ai', 'backend', 'out', 'team'], e: ['chat>inbox', 'inbox>ai', 'ai>backend', 'ai>out', 'backend>team'] },
      { t: 'Sat 10:30', h: 'No one has updated Anna yet', b: 'The backend sends her one short holding message. If there is still no update, it calls Sophie again instead of messaging Anna.', r: 'The team is reminded and the guest is not spammed.',
        n: ['devices', 'inbox', 'backend', 'team'], e: ['devices>inbox', 'inbox>backend', 'backend>team'] },
      { t: 'Sat 13:30', h: '“Our son is sick. Can you book us a hotel?”', b: 'The AI does not promise a hotel or money. It passes the decision to a person and says by when they will hear back.', r: 'Waiting for Sophie’s decision.',
        n: ['chat', 'inbox', 'ai', 'backend', 'out', 'team'], e: ['chat>inbox', 'inbox>ai', 'ai>backend', 'ai>out', 'backend>team'] },
      { t: 'Sophie decides', h: 'Approve the technician, reply to the guest', b: 'Sophie approves the 180 EUR weekend technician and sends Anna an AI-drafted reply.', r: 'The case closes only when the heating works and Anna knows.',
        n: ['team', 'out'], e: ['team>out'] },
    ],
  },
  {
    id: 's10', label: 'Noise, police', guest: { name: 'Rhys', number: '5102233713' },
    team: 'property_management_at', teamLabel: 'Property Management Wien',
    steps: [
      { t: 'Sat 09:41', h: 'Email: the neighbours called the police', b: 'The AI matches the email to the Penthouse and opens a case. It drafts replies but sends nothing.', r: 'Katharina (Vienna, on call) gets the case and the drafts.',
        n: ['email', 'inbox', 'ai', 'backend', 'team'], e: ['email>inbox', 'inbox>ai', 'ai>backend', 'backend>team'] },
      { t: 'Sat 11:00', h: '“It was just a dinner for six.”', b: 'The AI replies politely, reminds him of the house rules, and adds the message to the same case.', r: 'No second case. The team sees both sides.',
        n: ['chat', 'inbox', 'ai', 'backend', 'out'], e: ['chat>inbox', 'inbox>ai', 'ai>backend', 'ai>out'] },
      { t: 'Katharina decides', h: 'Approve the drafts', b: 'She edits and sends the statement to the building management and the reply to the owner.', r: 'Owners only ever hear from a person.',
        n: ['team', 'out'], e: ['team>out'] },
    ],
  },
]

function edgePath(a: string, b: string, mode: 'h' | 'v'): { d: string; lx: number; ly: number } {
  const [ax, ay, aw, ah] = N[a]
  const [bx, by, , bh] = N[b]
  if (mode === 'h') {
    const y1 = Math.min(Math.max(by + bh / 2, ay + 15), ay + ah - 15)
    const y2 = Math.min(Math.max(ay + ah / 2, by + 15), by + bh - 15)
    const x1 = ax + aw, x2 = bx, mx = (x1 + x2) / 2
    return { d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, lx: mx, ly: (y1 + y2) / 2 }
  }
  const x = ax + aw / 2
  const up = by < ay
  const y1 = up ? ay : ay + ah, y2 = up ? by + bh : by
  return { d: `M${x},${y1} L${x},${y2}`, lx: x, ly: (y1 + y2) / 2 }
}

function fromHash(): string {
  const h = window.location.hash.replace('#', '')
  return SCENARIOS.some((s) => s.id === h) ? h : 'overview'
}

export default function Demo() {
  const [scn, setScn] = useState<string>(fromHash)
  const [i, setI] = useState(0)
  const sc = SCENARIOS.find((s) => s.id === scn)
  const step = sc?.steps[i]

  const go = useCallback((id: string) => {
    setScn(id)
    setI(0)
    try { history.replaceState(null, '', id === 'overview' ? window.location.pathname : `#${id}`) } catch { /* ignore */ }
  }, [])

  useEffect(() => {
    const on = () => { setScn(fromHash()); setI(0) }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!sc) return
      if (e.key === 'ArrowRight') setI((x) => Math.min(x + 1, sc.steps.length - 1))
      if (e.key === 'ArrowLeft') setI((x) => Math.max(x - 1, 0))
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [sc])

  const onNodes = new Set(step?.n ?? [])
  const onEdges = new Set(step?.e ?? [])

  return (
    <div className="d-flex flex-column gap-5">
      <section className="d-flex flex-column gap-3 pt-2">
        <span className="ark-eyebrow align-self-start">Arbiot · Demo</span>
        <h1 className="ark-t-hero mb-0">How a guest problem gets fixed.</h1>
        <p className="arbio-subtle mb-0" style={{ maxWidth: '62ch' }}>
          Every event goes into one inbox. The AI solves what it safely can, the backend checks the rules,
          and people decide on money, safety and anything sent out. Pick a situation and step through it.
        </p>
      </section>

      <div className="d-flex flex-column gap-4">
        <div>
          <button type="button" className={`btn ark-btn ark-btn-sm ark-btn-pill ${scn === 'overview' ? 'ark-btn-primary' : 'ark-btn-outline'}`}
            aria-pressed={scn === 'overview'} onClick={() => go('overview')}>Overview</button>
        </div>
        <div className="d-flex flex-column gap-2">
          <span id="demo-examples" className="ark-t-mono-11uc arbio-subtle">Examples</span>
          <div className="d-flex flex-wrap gap-2" role="group" aria-labelledby="demo-examples">
            {SCENARIOS.map((s) => (
              <button key={s.id} type="button" className={`btn ark-btn ark-btn-sm ark-btn-pill ${scn === s.id ? 'ark-btn-primary' : 'ark-btn-outline'}`}
                aria-pressed={scn === s.id} onClick={() => go(s.id)}>
                <span className="ark-t-mono-11uc me-2" style={{ opacity: 0.7 }}>{s.id.toUpperCase()}</span>{s.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <figure className="ark-card m-0 arbio-demo-graph">
        <svg viewBox="0 0 930 340" role="img" className={step ? 'is-sim' : ''}
          aria-label="Guest chat, email, and devices or partners feed one inbox. Messages go to the AI assistant, events to the backend. The AI uses the backend's safe tools and answers the guest. The backend opens cases for the team, which approves and replies.">
          <defs>
            <marker id="demo-ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path className="ah" d="M0,0 L10,5 L0,10 z" />
            </marker>
            <marker id="demo-ah-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path className="ah-on" d="M0,0 L10,5 L0,10 z" />
            </marker>
          </defs>
          {E.map(([a, b, label, mode]) => {
            const id = `${a}>${b}`
            const { d, lx, ly } = edgePath(a, b, mode)
            const on = onEdges.has(id)
            const w = label.length * 6.6 + 12
            return (
              <g key={id} className={`edge ${on ? 'on' : ''}`}>
                <path d={d} markerEnd={`url(#${on ? 'demo-ah-on' : 'demo-ah'})`} />
                {label && <>
                  <rect className="lbl" x={lx - w / 2} y={ly - 10} width={w} height={19} rx={4} />
                  <text x={lx} y={ly + 4} textAnchor="middle">{label}</text>
                </>}
              </g>
            )
          })}
          {Object.entries(N).map(([id, [x, y, w, h, kind, title, sub]]) => (
            <g key={id} className={`node k-${kind} ${onNodes.has(id) ? 'on' : ''}`}>
              <rect x={x} y={y} width={w} height={h} rx={12} />
              <text className="ttl" x={x + w / 2} y={y + h / 2 - 2} textAnchor="middle">{title}</text>
              <text className="sub" x={x + w / 2} y={y + h / 2 + 17} textAnchor="middle">{sub}</text>
            </g>
          ))}
        </svg>
        <figcaption className="d-flex flex-wrap gap-3 px-4 pb-3 small arbio-subtle">
          <span className="d-inline-flex align-items-center gap-2"><span className="arbio-demo-swatch k-src" />Outside world</span>
          <span className="d-inline-flex align-items-center gap-2"><span className="arbio-demo-swatch k-ai" />AI (Gemini)</span>
          <span className="d-inline-flex align-items-center gap-2"><span className="arbio-demo-swatch k-core" />Backend (no AI)</span>
          <span className="d-inline-flex align-items-center gap-2"><span className="arbio-demo-swatch k-human" />People</span>
        </figcaption>
      </figure>

      {!sc && (
        <section className="ark-card">
          <div className="p-4 d-flex flex-column gap-3">
            <span className="ark-eyebrow align-self-start">Three rules hold everything together</span>
            <ol className="mb-0 d-flex flex-column gap-2 ps-3">
              <li>The AI only sees one guest and only acts through the backend. It never sees door codes.</li>
              <li>Children, illness, danger and money always go to a person.</li>
              <li>A case closes only when the fix works <em>and</em> the guest has been told.</li>
            </ol>
            <p className="arbio-subtle mb-0">Pick a situation above to watch it move through the graph.</p>
          </div>
        </section>
      )}

      {sc && step && (
        <section className="ark-card" aria-live="polite">
          <div className="row g-0">
            <div className="col-12 col-lg-5 p-4 d-flex flex-column gap-3">
              <span className="ark-t-mono-11uc" style={{ color: 'var(--ark-high)' }}>{step.t} · step {i + 1} of {sc.steps.length}</span>
              <h2 className="ark-t-display-24 mb-0">{step.h}</h2>
              <p className="mb-0" style={{ maxWidth: '68ch' }}>{step.b}</p>
              <div><span className="arbio-pill arbio-pill-ok text-wrap text-start">{step.r}</span></div>
              <div className="d-flex flex-wrap align-items-center gap-2 pt-1 mt-auto">
                <button type="button" className="btn ark-btn ark-btn-sm ark-btn-outline" disabled={i === 0} onClick={() => setI(i - 1)}>← Back</button>
                <button type="button" className="btn ark-btn ark-btn-sm ark-btn-primary" disabled={i === sc.steps.length - 1} onClick={() => setI(i + 1)}>Next →</button>
                <div className="d-flex gap-2 ms-2" role="group" aria-label="Steps">
                  {sc.steps.map((_, k) => (
                    <button key={k} type="button" className={`arbio-demo-pip ${k === i ? 'is-on' : ''}`} aria-label={`Step ${k + 1}`}
                      aria-current={k === i ? 'step' : undefined} onClick={() => setI(k)} />
                  ))}
                </div>
              </div>
            </div>
            <div className="col-12 col-lg-7 p-3 p-lg-4 arbio-snap-col">
              {SNAPS[`${sc.id}-${i}`] && <SnapWindow snap={SNAPS[`${sc.id}-${i}`]} />}
            </div>
          </div>
          <div className="px-4 py-3 border-top d-flex flex-wrap align-items-center gap-2">
            <span className="ark-t-mono-11uc arbio-subtle me-2">Try it live</span>
            <a className="btn ark-btn ark-btn-sm ark-btn-pill ark-btn-brand" href="/simulator" target="_blank" rel="noopener">
              <i className="bi bi-play-fill" aria-hidden="true" /> Simulator
            </a>
            <a className="btn ark-btn ark-btn-sm ark-btn-pill ark-btn-outline" href={`/guest?r=${sc.guest.number}`} target="_blank" rel="noopener">
              Chat as {sc.guest.name}
            </a>
            <a className="btn ark-btn ark-btn-sm ark-btn-pill ark-btn-outline" href={`/team/${sc.team}`} target="_blank" rel="noopener">
              {sc.teamLabel}
            </a>
          </div>
        </section>
      )}
    </div>
  )
}
