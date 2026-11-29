import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import { api, usePoll } from '../api'
import VoiceMode from '../components/VoiceMode'
import { useReplyPlayer } from '../lib/voice'

interface Me {
  first_name: string
  unit: string
  city: string
  arrival: string
  departure: string
  language?: string
}
interface Msg {
  id: number
  at: string
  incoming: boolean
  from: string
  text: string
}
interface Sms {
  to: string
  text: string
  at: string
  used: boolean
  reservation_id: string
}

interface OtpCredentialResult {
  code?: string
}

// One login per tab and per booking link (/guest?r=<number>), so several guests can be open side by side
const TOKEN_KEY = 'arbio.guestToken.' + (new URLSearchParams(window.location.search).get('r') ?? '')

function loadToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function saveToken(t: string | null) {
  try {
    if (t) sessionStorage.setItem(TOKEN_KEY, t)
    else sessionStorage.removeItem(TOKEN_KEY)
  } catch {
    /* storage blocked */
  }
}

export default function GuestChat() {
  const [token, setToken] = useState<string | null>(loadToken)
  return token ? (
    <ChatView
      token={token}
      onLogout={() => {
        saveToken(null)
        setToken(null)
      }}
    />
  ) : (
    <Login
      onToken={(t) => {
        saveToken(t)
        setToken(t)
      }}
    />
  )
}

function Login({ onToken }: { onToken: (t: string) => void }) {
  const [number, setNumber] = useState(() => new URLSearchParams(window.location.search).get('r') ?? '')
  const [code, setCode] = useState('')
  const [sentTo, setSentTo] = useState<string>()
  const [sendingCode, setSendingCode] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [error, setError] = useState<string>()
  const [sms] = usePoll<Sms[]>(sentTo ? '/api/dev/sms' : null, 1500)
  const otpFormRef = useRef<HTMLFormElement>(null)
  const otpInputRef = useRef<HTMLInputElement>(null)
  const otpAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (sentTo) otpInputRef.current?.focus()
  }, [sentTo])

  function stopWebOtp() {
    if (otpAbortRef.current) {
      otpAbortRef.current.abort()
      otpAbortRef.current = null
    }
  }

  // Feature-detected WebOTP API lifecycle tied to the active OTP verification step
  useEffect(() => {
    if (!sentTo || !('OTPCredential' in window) || !navigator.credentials) return
    stopWebOtp()
    const ac = new AbortController()
    otpAbortRef.current = ac

    const creds = navigator.credentials as CredentialsContainer & {
      get(options: { otp: { transport: string[] }; signal: AbortSignal }): Promise<OtpCredentialResult | null>
    }

    creds
      .get({ otp: { transport: ['sms'] }, signal: ac.signal })
      .then((otp) => {
        if (otp?.code) {
          setCode(otp.code)
          window.requestAnimationFrame(() => otpFormRef.current?.requestSubmit())
        }
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return
      })

    return () => {
      ac.abort()
      if (otpAbortRef.current === ac) otpAbortRef.current = null
    }
  }, [sentTo])

  async function sendCode(e?: FormEvent) {
    e?.preventDefault()
    if (!number.trim()) return
    stopWebOtp()
    setSendingCode(true)
    setError(undefined)
    try {
      const r = await api<{ sent_to: string }>('/api/guest/login', { body: { reservation_number: number.trim() } })
      setSentTo(r.sent_to)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSendingCode(false)
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault()
    // MANDATORY: Abort any in-flight WebOTP request on manual/autofill submit
    stopWebOtp()
    if (code.trim().length < 6) return
    setVerifying(true)
    setError(undefined)
    try {
      const r = await api<{ token: string }>('/api/guest/verify', {
        body: { reservation_number: number.trim(), code: code.trim() },
      })
      onToken(r.token)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setVerifying(false)
    }
  }

  const sentPrefix = sentTo?.replace(/\s+/g, '').slice(0, 3) ?? ''
  const latest =
    (sentPrefix ? sms?.find((m) => !m.used && m.to.replace(/\s+/g, '').startsWith(sentPrefix)) : undefined) ??
    sms?.find((m) => !m.used)
  const latestCode = latest?.text.match(/(\d{6})\b/)?.[1] ?? latest?.text.slice(-6) ?? ''

  return (
    <div className="d-flex flex-column gap-4 py-3 py-md-4 mx-auto" style={{ maxWidth: 560 }}>
      <header className="d-flex flex-column gap-3">
        <div>
          <span className="ark-eyebrow">Your Stay</span>
        </div>
        <h1 className="ark-t-hero mb-0">Help with your stay</h1>
        <p className="arbio-subtle mb-0">
          Sign in with your reservation number and a one-time SMS verification code to reach your local Arbio concierge.
        </p>
      </header>

      <section className="ark-card">
        <div className="ark-card__body p-4 p-md-5 d-flex flex-column gap-4">
          <form onSubmit={sendCode} className="d-flex flex-column gap-3">
            <div className="d-flex flex-column gap-1">
              <label className="ark-t-mono-11uc arbio-subtle" htmlFor="resno">
                Reservation number
              </label>
              <p id="resno-hint" className="small arbio-subtle mb-1">
                Found on your Airbnb, Booking.com, Expedia, or direct confirmation.
              </p>
              <input
                id="resno"
                name="reservation_number"
                type="text"
                className="form-control"
                aria-describedby="resno-hint"
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                placeholder="e.g. 5173388875"
                required
              />
            </div>

            <button
              type="submit"
              className="btn ark-btn ark-btn-pill ark-btn-primary w-100"
              disabled={!number.trim() || sendingCode}
            >
              {sendingCode ? 'Sending code…' : sentTo ? 'Resend SMS code' : 'Send me an SMS code'}
            </button>
          </form>

          {sentTo && (
            <form ref={otpFormRef} onSubmit={verify} className="pt-4 border-top d-flex flex-column gap-3">
              <div className="d-flex flex-column gap-1">
                <label className="ark-t-mono-11uc arbio-subtle" htmlFor="otp-input">
                  Verification code
                </label>
                {/* Placed above the input so autofill bars and mobile keyboards never obscure it */}
                <p id="otp-format-hint" className="small arbio-subtle mb-1">
                  Enter the 6-digit code sent to{' '}
                  <span style={{ color: 'var(--ark-text-default)', fontWeight: 500 }}>{sentTo}</span>.
                </p>
                <input
                  ref={otpInputRef}
                  id="otp-input"
                  name="otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  maxLength={6}
                  aria-describedby="otp-format-hint"
                  className="form-control arbio-otp-input"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  required
                />
              </div>

              <button
                type="submit"
                className="btn ark-btn ark-btn-pill ark-btn-brand w-100"
                disabled={code.length < 6 || verifying}
              >
                {verifying ? 'Verifying…' : 'Open stay chat'}
              </button>

              {latest && (
                <div className="ark-inset d-flex flex-wrap align-items-center justify-content-between gap-3">
                  <div className="small">
                    <div className="ark-t-mono-11uc arbio-subtle mb-1">
                      <i className="bi bi-phone me-1" aria-hidden="true" /> Demo SMS outbox
                    </div>
                    <div>“{latest.text}”</div>
                  </div>
                  <button
                    type="button"
                    className="btn ark-btn ark-btn-sm ark-btn-outline"
                    onClick={() => setCode(latestCode)}
                  >
                    Fill code
                  </button>
                </div>
              )}
            </form>
          )}

          {error && (
            <div role="alert" className="ark-alert-error">
              <span className="d-inline-flex align-items-center gap-2">
                <i className="bi bi-exclamation-octagon-fill" aria-hidden="true" />
                <span>{error}</span>
              </span>
            </div>
          )}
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
  // the guest's own message is shown at once, before the server has stored it and the AI has answered
  const [pending, setPending] = useState<{ text: string; afterId: number } | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  // ---- voice: record → transcript in the box (guest checks it) · replies read aloud
  const [voiceOn] = usePoll<{ enabled: boolean }>('/api/guest/voice/status', 60000)
  const player = useReplyPlayer(token)
  const [readAloud, setReadAloud] = useState<boolean>(() => {
    try { return localStorage.getItem('arbiot.readAloud') === '1' } catch { return false }
  })
  const lastSpoken = useRef<number | null>(null)
  const [voiceMode, setVoiceMode] = useState(false)
  const voiceModeRef = useRef(false)
  voiceModeRef.current = voiceMode
  const startVoice = () => { player.stop(); setVoiceMode(true) }
  useEffect(() => {
    if (!msgs) return
    const lastReply = [...msgs].reverse().find((m) => !m.incoming)
    if (lastSpoken.current === null) { lastSpoken.current = lastReply?.id ?? 0; return }   // never read out the history
    if (readAloud && !voiceModeRef.current && lastReply && lastReply.id > lastSpoken.current) void player.play(lastReply.id)
    if (lastReply) lastSpoken.current = Math.max(lastSpoken.current, lastReply.id)
  }, [msgs, readAloud, player])
  const voiceReady = !!voiceOn?.enabled

  const pendingStored = !!pending && !!msgs?.some((m) => m.incoming && m.id > pending.afterId && m.text === pending.text)
  useEffect(() => {
    if (pendingStored) setPending(null)
  }, [pendingStored])

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    end.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' })
  }, [msgs?.length, sending, pending])

  useEffect(() => {
    if (meErr && meErr.includes('log in')) onLogout()
  }, [meErr, onLogout])

  async function send(e?: FormEvent) {
    e?.preventDefault()
    const t = text.trim()
    if (!t || sending) return
    setSending(true)
    setError(undefined)
    setText('')
    setPending({ text: t, afterId: Math.max(0, ...(msgs ?? []).map((m) => m.id)) })
    reload() // the server stores the message right away; pick it up while the AI is still thinking
    try {
      await api('/api/guest/chat', { body: { text: t }, token })
    } catch (err) {
      setError((err as Error).message)
      setText(t)
      setPending(null)
    } finally {
      setSending(false)
      reload()
    }
  }

  return (
    <div className="d-flex flex-column gap-4 pt-2">
      {/* Editorial Stay Header matching Arbio's official Your Trip screen */}
      <header className="row g-3 align-items-end">
        <div className="col-12 col-md-7">
          <div className="mb-3">
            <span className="ark-eyebrow">Your Stay</span>
          </div>
          <h1 className="ark-t-hero mb-0">{me ? `Hi ${me.first_name}` : 'Your Trip'}</h1>
        </div>
        <div className="col-12 col-md-5 d-flex flex-column align-items-md-end gap-2">
          {me ? (
            <div className="text-md-end">
              <div className="ark-t-display-24">{me.unit}</div>
              <div className="small arbio-subtle">{me.city}</div>
            </div>
          ) : (
            <div className="small arbio-subtle">Loading stay details…</div>
          )}
          <button
            type="button"
            className="btn ark-btn ark-btn-sm ark-btn-pill ark-btn-outline"
            onClick={onLogout}
          >
            <i className="bi bi-arrow-left-right" aria-hidden="true" /> Switch guest
          </button>
        </div>
      </header>

      {/* Official Divided Metadata Strip (CHECK-IN | CHECK-OUT | SUPPORT) */}
      {me && (
        <div className="ark-meta-strip" style={{ '--ark-meta-cols': 3 } as CSSProperties}>
          <div className="ark-meta-cell">
            <span className="ark-t-mono-11uc arbio-subtle">Check-in</span>
            <span className="ark-t-display-24 arbio-tabular">{me.arrival}</span>
            <span className="ark-t-mono-11uc arbio-subtle">Arrival schedule</span>
          </div>
          <div className="ark-meta-cell">
            <span className="ark-t-mono-11uc arbio-subtle">Check-out</span>
            <span className="ark-t-display-24 arbio-tabular">{me.departure}</span>
            <span className="ark-t-mono-11uc arbio-subtle">Departure schedule</span>
          </div>
          <div className="ark-meta-cell">
            <span className="ark-t-mono-11uc arbio-subtle">Concierge</span>
            <span className="ark-t-display-24">24/7 Local Team</span>
            <span className="ark-t-mono-11uc arbio-subtle">
              Instant AI · Language {(me.language ?? 'en').toUpperCase()}
            </span>
          </div>
        </div>
      )}

      {/* Conversation Sanctuary */}
      <section className="ark-card arbio-chat-shell" aria-label="Guest support conversation">
        <div className="ark-card__head">
          <span className="ark-section-eyebrow">Direct Concierge Chat</span>
          <span className="small arbio-subtle">
            Ask anything about your apartment, check-in, or stay.
          </span>
          {voiceReady && (
            <label className="d-inline-flex align-items-center gap-2 small mb-0 ms-auto" style={{ cursor: 'pointer' }}>
              <input type="checkbox" className="form-check-input m-0" checked={readAloud}
                onChange={(e) => {
                  setReadAloud(e.target.checked)
                  try { localStorage.setItem('arbiot.readAloud', e.target.checked ? '1' : '0') } catch { /* blocked */ }
                  if (!e.target.checked) player.stop()
                }} />
              <i className="bi bi-volume-up" aria-hidden="true" /> Read replies aloud
            </label>
          )}
        </div>

        <div className="arbio-chat-messages" aria-live="polite" aria-relevant="additions">
          {msgs && msgs.length === 0 && !sending && (
            <div className="ark-inset my-auto mx-auto text-center d-flex flex-column gap-2" style={{ maxWidth: 420 }}>
              <span className="ark-t-mono-11uc arbio-subtle">Arbio Concierge</span>
              <div className="small">
                Welcome{me ? `, ${me.first_name}` : ''}. Ask anything about check-in, Wi-Fi, amenities, or your apartment — we&apos;re here around the clock.
              </div>
            </div>
          )}
          {msgs?.map((m) => (
            <div key={m.id} className={`arbio-bubble ${m.incoming ? 'arbio-bubble-guest-self' : 'arbio-bubble-reply'}`}>
              <div>{m.text}</div>
              <div className="arbio-bubble-meta arbio-tabular d-flex align-items-center gap-2">
                <span>{m.incoming ? 'You' : m.from} · {m.at}</span>
                {!m.incoming && voiceReady && (
                  <button type="button" className="arbio-speak-btn"
                    aria-label={player.playing === m.id ? 'Stop reading' : 'Read this message aloud'}
                    onClick={() => (player.playing === m.id ? player.stop() : void player.play(m.id))}>
                    {player.loading === m.id
                      ? <span className="spinner-border spinner-border-sm" aria-hidden="true" />
                      : <i className={`bi ${player.playing === m.id ? 'bi-stop-circle' : 'bi-volume-up'}`} aria-hidden="true" />}
                  </button>
                )}
              </div>
            </div>
          ))}
          {pending && !pendingStored && (
            <div className="arbio-bubble arbio-bubble-guest-self" style={{ opacity: 0.75 }}>
              <div>{pending.text}</div>
              <div className="arbio-bubble-meta arbio-tabular">You · sending…</div>
            </div>
          )}
          {sending && (
            <div className="small arbio-subtle fst-italic d-inline-flex align-items-center gap-2">
              <span className="spinner-border spinner-border-sm" aria-hidden="true" />
              <span>Arbio is typing…</span>
            </div>
          )}
          <div ref={end} />
        </div>

        {error && (
          <div role="alert" className="px-4 pb-3 small" style={{ color: 'var(--ark-urgent)' }}>
            <i className="bi bi-exclamation-octagon-fill me-2" aria-hidden="true" />
            {error}
          </div>
        )}

        {voiceMode ? (
          <VoiceMode token={token} onActivity={reload}
            onSaid={(said) => setPending({ text: said, afterId: Math.max(0, ...(msgs ?? []).map((m) => m.id)) })}
            onClose={() => { setVoiceMode(false); reload() }} />
        ) : (
        <form onSubmit={send} className="p-3 p-md-4 border-top d-flex flex-column gap-2" style={{ backgroundColor: 'var(--ark-background-secondary)' }}>
          <div className="d-flex align-items-end gap-3">
            <label htmlFor="guest-chat-input" className="visually-hidden">
              Write a message to Arbio
            </label>
            {voiceReady && (
              <button type="button" className="btn ark-btn ark-btn-pill arbio-mic arbio-mic-voice flex-shrink-0" onClick={startVoice}
                disabled={sending} aria-label="Talk with Arbio (voice conversation)" title="Talk with Arbio">
                <i className="bi bi-mic-fill" aria-hidden="true" />
              </button>
            )}
            <textarea
              ref={input}
              id="guest-chat-input"
              className="form-control arbio-autogrow"
              maxLength={4000}
              value={text}
              placeholder="Write a message… (Enter to send, Shift+Enter for new line)"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  // IME-safe enter-to-submit (handles Safari WebKit bug 165004 via keyCode 229)
                  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
                  e.currentTarget.form?.requestSubmit()
                }
              }}
            />
            <button
              type="submit"
              className="btn ark-btn ark-btn-pill ark-btn-brand flex-shrink-0"
              disabled={sending || !text.trim()}
            >
              <i className="bi bi-send-fill" aria-hidden="true" /> Send
            </button>
          </div>
          {player.error && <div className="small" role="alert" style={{ color: 'var(--ark-urgent)' }}>{player.error}</div>}
          {text.length >= 3400 && (
            <div className="ark-t-mono-11uc arbio-subtle text-end">
              {text.length} / 4000 characters
            </div>
          )}
        </form>
        )}
      </section>
    </div>
  )
}
