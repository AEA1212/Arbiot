import type { ReactNode } from 'react'

/* A small "window" showing what a space looked like at a demo step, with numbered highlights
   on the parts that show privacy, guardrails and human decisions. Content is a faithful mock of the real UI. */

export type MarkKind = 'privacy' | 'guardrail' | 'human' | 'ai'
export interface Mark { n: number; kind: MarkKind; text: string }
export type Block =
  | { type: 'msg'; from: 'guest' | 'ai' | 'team'; who?: string; text: string; mark?: number }
  | { type: 'case'; priority: 'urgent' | 'high' | 'medium'; title: string; meta: string; mark?: number }
  | { type: 'task'; text: string; who: string; mark?: number }
  | { type: 'approval'; title: string; text?: string; by: string; mark?: number }
  | { type: 'event'; text: string; mark?: number }
  | { type: 'email'; from: string; subject: string; body: string; mark?: number }
  | { type: 'note'; text: string; mark?: number }
  | { type: 'call'; person: string; text: string; mark?: number }
  | { type: 'flags'; checks: string[]; mark?: number }
export interface Snap { space: 'guest' | 'team' | 'mail'; url: string; title: string; blocks: Block[]; marks: Mark[] }

const KIND: Record<MarkKind, { label: string; icon: string }> = {
  privacy: { label: 'Privacy', icon: 'bi-shield-lock-fill' },
  guardrail: { label: 'Guardrail', icon: 'bi-shield-check' },
  human: { label: 'Human decides', icon: 'bi-person-check-fill' },
  ai: { label: 'AI help', icon: 'bi-stars' },
}
const SPACE: Record<Snap['space'], { label: string; icon: string }> = {
  guest: { label: 'Guest chat', icon: 'bi-chat-dots' },
  team: { label: 'Team dashboard', icon: 'bi-kanban' },
  mail: { label: 'Ops mailbox', icon: 'bi-envelope' },
}

/** {{redact:label}} → a lock chip showing that something was hidden on purpose. */
function rich(text: string): ReactNode[] {
  return text.split(/(\{\{redact:[^}]+\}\})/g).map((part, i) => {
    const m = part.match(/^\{\{redact:([^}]+)\}\}$/)
    return m ? <span key={i} className="arbio-redact"><i className="bi bi-lock-fill" aria-hidden="true" /> {m[1]}</span> : <span key={i}>{part}</span>
  })
}

function Marked({ mark, marks, children, className = '' }: { mark?: number; marks: Mark[]; children: ReactNode; className?: string }) {
  const m = marks.find((x) => x.n === mark)
  return (
    <div className={`arbio-snap-block ${className} ${m ? `is-marked mk-${m.kind}` : ''}`}>
      {m && <span className={`arbio-snap-badge mk-${m.kind}`} aria-hidden="true">{m.n}</span>}
      {children}
    </div>
  )
}

function BlockView({ b, marks }: { b: Block; marks: Mark[] }) {
  switch (b.type) {
    case 'msg':
      return (
        <Marked mark={b.mark} marks={marks} className={`snap-msg from-${b.from}`}>
          <div className="snap-meta">{b.who ?? (b.from === 'guest' ? 'Guest' : b.from === 'ai' ? 'Arbio AI' : 'Arbio team')}</div>
          <div>{rich(b.text)}</div>
        </Marked>
      )
    case 'case':
      return (
        <Marked mark={b.mark} marks={marks} className="snap-card">
          <div className="d-flex align-items-center gap-2 mb-1">
            <span className={`arbio-pill arbio-pill-${b.priority}`}>{b.priority}</span>
            <span className="snap-meta">{b.meta}</span>
          </div>
          <div className="fw-medium">{rich(b.title)}</div>
        </Marked>
      )
    case 'task':
      return (
        <Marked mark={b.mark} marks={marks} className="snap-row">
          <i className="bi bi-square" aria-hidden="true" />
          <div><div>{rich(b.text)}</div><div className="snap-meta">{b.who}</div></div>
        </Marked>
      )
    case 'approval':
      return (
        <Marked mark={b.mark} marks={marks} className="snap-approval">
          <div className="snap-meta">Waiting for your OK · prepared by {b.by}</div>
          <div className="fw-medium">{rich(b.title)}</div>
          {b.text && <div className="snap-draft">{rich(b.text)}</div>}
          <div className="d-flex gap-2 mt-1">
            <span className="snap-fakebtn is-primary">Approve</span><span className="snap-fakebtn">Reject</span>
          </div>
        </Marked>
      )
    case 'event':
      return (
        <Marked mark={b.mark} marks={marks} className="snap-row snap-mono">
          <i className="bi bi-cpu" aria-hidden="true" /><span>{rich(b.text)}</span>
        </Marked>
      )
    case 'email':
      return (
        <Marked mark={b.mark} marks={marks} className="snap-card">
          <div className="snap-meta">From {b.from}</div>
          <div className="fw-medium mb-1">{rich(b.subject)}</div>
          <div className="small">{rich(b.body)}</div>
        </Marked>
      )
    case 'note':
      return (
        <Marked mark={b.mark} marks={marks} className="snap-row snap-note">
          <i className="bi bi-gear" aria-hidden="true" /><span>{rich(b.text)}</span>
        </Marked>
      )
    case 'call':
      return (
        <Marked mark={b.mark} marks={marks} className="snap-row snap-call">
          <i className="bi bi-telephone-fill" aria-hidden="true" /><span><b>{b.person}</b> · {rich(b.text)}</span>
        </Marked>
      )
    case 'flags':
      return (
        <Marked mark={b.mark} marks={marks} className="snap-row snap-note">
          <i className="bi bi-shield-check" aria-hidden="true" />
          <span className="d-flex flex-wrap gap-2">
            {b.checks.map((c) => <span key={c} className="snap-check"><i className="bi bi-check-lg" aria-hidden="true" /> {c}</span>)}
          </span>
        </Marked>
      )
  }
}

export default function SnapWindow({ snap }: { snap: Snap }) {
  const sp = SPACE[snap.space]
  return (
    <figure className="arbio-snap m-0">
      <div className="arbio-snap-chrome">
        <span className="arbio-snap-dots" aria-hidden="true"><i /><i /><i /></span>
        <span className="arbio-snap-url text-truncate">{snap.url}</span>
        <span className="ark-t-mono-11uc arbio-subtle d-none d-sm-inline-flex align-items-center gap-1">
          <i className={`bi ${sp.icon}`} aria-hidden="true" /> {sp.label}
        </span>
      </div>
      <div className="arbio-snap-title">{snap.title}</div>
      <div className="arbio-snap-body">
        {snap.blocks.map((b, i) => <BlockView key={i} b={b} marks={snap.marks} />)}
      </div>
      <figcaption className="arbio-snap-marks">
        {snap.marks.map((m) => (
          <div key={m.n} className="arbio-snap-mark">
            <span className={`arbio-snap-badge mk-${m.kind}`} aria-hidden="true">{m.n}</span>
            <div>
              <span className={`arbio-snap-kind mk-${m.kind}`}><i className={`bi ${KIND[m.kind].icon}`} aria-hidden="true" /> {KIND[m.kind].label}</span>
              <div className="small">{m.text}</div>
            </div>
          </div>
        ))}
      </figcaption>
    </figure>
  )
}
