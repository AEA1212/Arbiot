import { useEffect, useRef, useState } from 'react'
import { api, usePoll } from '../api'

interface Me { first_name: string; unit: string; city: string; arrival: string; departure: string }
interface Msg { id: number; at: string; incoming: boolean; from: string; text: string }
interface Sms { to: string; text: string; at: string; used: boolean; reservation_id: string }

// one login per tab and per booking link (/guest?r=<number>), so several guests can be open side by side
const TOKEN_KEY = 'arbio.guestToken.' + (new URLSearchParams(window.location.search).get('r') ?? '')
function loadToken(): string | null {
  try { return sessionStorage.getItem(TOKEN_KEY) } catch { return null }
}
function saveToken(t: string | null) {
  try { if (t) sessionStorage.setItem(TOKEN_KEY, t); else sessionStorage.removeItem(TOKEN_KEY) } catch { /* blocked */ }
}

export default function GuestChat() {
  const [token, setToken] = useState<string | null>(loadToken)
  return token
    ? <ChatView token={token} onLogout={() => { saveToken(null); setToken(null) }} />
    : <Login onToken={(t) => { saveToken(t); setToken(t) }} />
}

function Login({ onToken }: { onToken: (t: string) => void }) {
  const [number, setNumber] = useState(() => new URLSearchParams(window.location.search).get('r') ?? '')
  const [code, setCode] = useState('')
  const [sentTo, setSentTo] = useState<string>()
  const [error, setError] = useState<string>()
  const [sms] = usePoll<Sms[]>(sentTo ? '/api/dev/sms' : null, 1500)

  async function sendCode(n = number) {
    setError(undefined)
    try {
      const r = await api<{ sent_to: string }>('/api/guest/login', { body: { reservation_number: n } })
      setSentTo(r.sent_to)
    } catch (e) { setError((e as Error).message) }
  }
  async function verify() {
    setError(undefined)
    try {
      const r = await api<{ token: string }>('/api/guest/verify', { body: { reservation_number: number, code } })
      onToken(r.token)
    } catch (e) { setError((e as Error).message) }
  }
  const latest = sms?.find((m) => !m.used)

  return (
    <div className="login-wrap">
      <section className="panel">
        <div className="panel-h"><h2>Help with your stay</h2></div>
        <div className="panel-b stack">
          <label className="small muted" htmlFor="resno">Reservation number (from your booking confirmation)</label>
          <input id="resno" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="e.g. 5173388875" />
          <button className="btn primary" disabled={!number} onClick={() => sendCode()}>Send me an SMS code</button>
          {sentTo && (
            <>
              <div className="small">We sent a 6-digit code to <b>{sentTo}</b>.</div>
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="6-digit code" inputMode="numeric" />
              <button className="btn primary" disabled={code.length < 6} onClick={verify}>Log in</button>
              {latest && (
                <div className="panel-b small" style={{ background: 'var(--panel-2)', borderRadius: 8 }}>
                  📱 Demo SMS outbox: “{latest.text}”{' '}
                  <button className="btn sm" onClick={() => setCode(latest.text.slice(-6))}>use</button>
                </div>
              )}
            </>
          )}
          {error && <div className="error small">{error}</div>}
        </div>
      </section>
    </div>
  )
}

function ChatView({ token, onLogout }: { token: string; onLogout: () => void }) {
  const [me, , meErr] = usePoll<Me>('/api/guest/me', 60000, token)
  const [msgs, reload] = usePoll<Msg[]>('/api/guest/messages', 2000, token)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string>()
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs?.length, sending])
  useEffect(() => { if (meErr && meErr.includes('log in')) onLogout() }, [meErr, onLogout])

  async function send() {
    const t = text.trim()
    if (!t) return
    setSending(true)
    setError(undefined)
    setText('')
    try { await api('/api/guest/chat', { body: { text: t }, token }) } catch (e) { setError((e as Error).message); setText(t) } finally {
      setSending(false)
      reload()
    }
  }

  return (
    <div className="chat-wrap">
      <section className="panel">
        <div className="panel-h"><h2>Your stay</h2></div>
        <div className="panel-b stack">
          {me ? (
            <>
              <div style={{ fontSize: 18, fontWeight: 600 }}>Hi {me.first_name} 👋</div>
              <div>{me.unit}, {me.city}</div>
              <div className="small muted">Check-in {me.arrival}<br />Check-out {me.departure}</div>
            </>
          ) : <div className="muted">Loading…</div>}
          <hr />
          <div className="small muted">Ask anything about your stay. Our assistant answers straight away and brings in our team when needed.</div>
          <button className="btn" onClick={onLogout}>Switch guest</button>
        </div>
      </section>
      <section className="panel chat">
        <div className="msgs">
          {msgs?.map((m) => (
            <div key={m.id} className={`msg ${m.incoming ? 'in' : 'out'}`}>
              {m.text}
              <div className="meta">{m.incoming ? 'You' : m.from} · {m.at}</div>
            </div>
          ))}
          {sending && <div className="typing">Arbio is typing…</div>}
          <div ref={end} />
        </div>
        {error && <div className="error small" style={{ padding: '0 12px' }}>{error}</div>}
        <div className="composer">
          <textarea value={text} placeholder="Write a message…" onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} />
          <button className="btn primary" disabled={sending || !text.trim()} onClick={send}>Send</button>
        </div>
      </section>
    </div>
  )
}
