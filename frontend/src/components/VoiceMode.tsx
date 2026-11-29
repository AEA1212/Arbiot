import { useCallback, useEffect, useRef, useState } from 'react'
import type { Ref } from 'react'
import { api } from '../api'

/* Hands-free voice conversation, docked under the chat (the chat stays visible and fills in as you talk).
   listening → (guest pauses) → thinking → speaking → listening …
   The orb follows the guest's voice while listening and Arbio's voice while speaking.
   What the guest says is written live (re-transcribed about every 1.2 s) and sent through the normal chat,
   so every guardrail still applies. Replies are spoken; their words light up as they are said. */

type Phase = 'starting' | 'listening' | 'hearing' | 'transcribing' | 'thinking' | 'speaking' | 'paused' | 'error'
interface Msg { id: number; incoming: boolean; text: string }

const UI = { 'x-fixdesk-ui': '2' }
const INTERIM_EVERY_MS = 1200
const INTERIM_MAX_MS = 25000
const SILENCE_END_MS = 1000
const STABLE_TEXT_END_MS = 3000 // backstop for noisy rooms: words stopped changing → the guest has finished
const MAX_UTTERANCE_MS = 45000
const IDLE_PAUSE_MS = 20000
const AFTER_SPEAKING_MS = 350 // let the room go quiet before listening again (no echo of the last words)

function pickMime(): string | undefined {
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
    .find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(m))
}

async function transcribe(token: string, blob: Blob): Promise<string> {
  const res = await fetch('/api/guest/voice/transcribe', {
    method: 'POST', body: blob, headers: { ...UI, authorization: `Bearer ${token}`, 'content-type': blob.type || 'audio/webm' },
  })
  if (res.status === 422) return ''
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof j.detail === 'string' ? j.detail : 'Could not understand the audio')
  return j.text as string
}

/** The Arbio voice orb: a soft, fluid sphere; --lvl (0..1) drives its size and glow every frame. */
export function VoiceOrb({ phase, orbRef, onClick, label, size = 112 }: {
  phase: string; orbRef: Ref<HTMLButtonElement>; onClick?: () => void; label: string; size?: number
}) {
  return (
    <button ref={orbRef} type="button" className={`arbio-vorb is-${phase}`} style={{ width: size, height: size }}
      onClick={onClick} aria-label={label}>
      <span className="arbio-vorb-glow" aria-hidden="true" />
      <span className="arbio-vorb-ball" aria-hidden="true">
        <i className="b1" /><i className="b2" /><i className="b3" /><i className="b4" />
        <i className="shine" />
      </span>
    </button>
  )
}

export default function VoiceMode({ token, onActivity, onSaid, onClose }: {
  token: string; onActivity: () => void; onSaid?: (text: string) => void; onClose: () => void
}) {
  const [phase, setPhase] = useState<Phase>('starting')
  const [live, setLive] = useState('')
  const [reply, setReply] = useState('')
  const [shown, setShown] = useState(0)
  const [error, setError] = useState<string>()

  const orb = useRef<HTMLButtonElement>(null)
  const caption = useRef<HTMLDivElement>(null)
  const ctx = useRef<AudioContext | null>(null)
  const micStream = useRef<MediaStream | null>(null)
  const micAnalyser = useRef<AnalyserNode | null>(null)
  const outAnalyser = useRef<AnalyserNode | null>(null)
  const playing = useRef<AudioBufferSourceNode | null>(null)
  const rec = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const finishNow = useRef<(() => void) | null>(null)
  const phaseRef = useRef<Phase>('starting')
  const alive = useRef(true)
  const level = useRef(0)

  const setP = useCallback((p: Phase) => { phaseRef.current = p; setPhase(p) }, [])
  // callbacks from the chat change on every chat render; keep them in refs so the conversation never restarts
  const onSaidRef = useRef(onSaid)
  const onActivityRef = useRef(onActivity)
  onSaidRef.current = onSaid
  onActivityRef.current = onActivity

  // one animation loop for the orb level (no React re-render per frame)
  useEffect(() => {
    let raf = 0
    const buf = new Float32Array(2048)
    const tick = () => {
      const p = phaseRef.current
      const an = p === 'speaking' ? outAnalyser.current : (p === 'listening' || p === 'hearing') ? micAnalyser.current : null
      let target = 0
      if (an) {
        an.getFloatTimeDomainData(buf)
        let sum = 0
        for (let i = 0; i < an.fftSize; i++) sum += buf[i] * buf[i]
        target = Math.min(1, Math.sqrt(sum / an.fftSize) * (p === 'speaking' ? 5 : 9))
      }
      level.current += (target - level.current) * (target > level.current ? 0.35 : 0.12)
      orb.current?.style.setProperty('--lvl', level.current.toFixed(3))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  const speak = useCallback(async (msgId: number, text: string) => {
    setReply(text)
    setShown(0)
    setP('speaking')
    const c = ctx.current!
    const res = await fetch(`/api/guest/voice/speak/${msgId}`, { headers: { ...UI, authorization: `Bearer ${token}` } })
    if (!res.ok) throw new Error('Could not read the reply aloud')
    const audio = await c.decodeAudioData(await res.arrayBuffer())
    const src = c.createBufferSource()
    src.buffer = audio
    const an = c.createAnalyser()
    an.fftSize = 2048
    src.connect(an)
    an.connect(c.destination)
    outAnalyser.current = an
    playing.current = src
    const words = text.split(/\s+/).length
    const started = c.currentTime
    const reveal = window.setInterval(() => setShown(Math.ceil(Math.min(1, (c.currentTime - started) / audio.duration) * words)), 120)
    await new Promise<void>((done) => { src.onended = () => done(); src.start() })
    window.clearInterval(reveal)
    setShown(words)
    playing.current = null
    await new Promise((d) => setTimeout(d, AFTER_SPEAKING_MS))
  }, [token, setP])

  const listen = useCallback(async (): Promise<void> => {
    if (!alive.current || !micStream.current) return
    setLive('')
    setReply('')
    setP('listening')
    const mime = pickMime()
    const r = new MediaRecorder(micStream.current, mime ? { mimeType: mime } : undefined)
    rec.current = r
    chunks.current = []
    r.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data) }
    r.start(300)

    const buf = new Float32Array(2048)
    const startedAt = performance.now()
    let floor = 0.01, peak = 0, heardAt = 0, lastLoud = 0, lastInterim = 0, interimBusy = false
    let liveText = '', liveChangedAt = 0

    const finished = await new Promise<'speech' | 'idle' | 'stopped'>((resolve) => {
      const iv = window.setInterval(() => {
        if (!alive.current || phaseRef.current === 'paused') { window.clearInterval(iv); resolve('stopped'); return }
        const an = micAnalyser.current!
        an.getFloatTimeDomainData(buf)
        let sum = 0
        for (let i = 0; i < an.fftSize; i++) sum += buf[i] * buf[i]
        const rms = Math.sqrt(sum / an.fftSize)
        const now = performance.now()
        // "quiet" is judged against the room's noise (learned all the time, not only before speaking)
        // and against how loud this guest speaks, so background noise can't keep the turn open
        const threshold = Math.max(0.012, floor * 2.5, peak * 0.2)
        const loud = rms > threshold
        if (!loud) floor = floor * 0.92 + rms * 0.08
        if (loud) {
          lastLoud = now
          peak = Math.max(peak * 0.995, rms)
          if (!heardAt) { heardAt = now; setP('hearing') }
        }
        if (heardAt && !interimBusy && now - lastInterim > INTERIM_EVERY_MS && now - heardAt < INTERIM_MAX_MS && chunks.current.length) {
          interimBusy = true
          lastInterim = now
          transcribe(token, new Blob(chunks.current, { type: r.mimeType || mime }))
            .then((t) => {
              if (t && alive.current && phaseRef.current === 'hearing') {
                setLive(t)
                if (t !== liveText) { liveText = t; liveChangedAt = performance.now() }
              }
            })
            .catch(() => undefined)
            .finally(() => { interimBusy = false })
        }
        const textSettled = liveText && now - liveChangedAt > STABLE_TEXT_END_MS
        if (heardAt && (now - lastLoud > SILENCE_END_MS || textSettled || now - heardAt > MAX_UTTERANCE_MS)) { window.clearInterval(iv); resolve('speech') }
        else if (!heardAt && now - startedAt > IDLE_PAUSE_MS) { window.clearInterval(iv); resolve('idle') }
      }, 100)
      finishNow.current = () => { window.clearInterval(iv); resolve(heardAt ? 'speech' : 'stopped') }
    })
    finishNow.current = null

    const blob = await new Promise<Blob>((done) => {
      r.onstop = () => done(new Blob(chunks.current, { type: r.mimeType || mime }))
      if (r.state !== 'inactive') r.stop(); else done(new Blob(chunks.current, { type: r.mimeType || mime }))
    })
    if (!alive.current) return
    if (finished === 'idle') { setP('paused'); return }
    if (finished === 'stopped') return

    try {
      setP('transcribing')
      const said = await transcribe(token, blob)
      if (!said) { setLive("Sorry, I didn't catch that."); await new Promise((d) => setTimeout(d, 900)); return listen() }
      setLive(said)
      onSaidRef.current?.(said)
      setP('thinking')
      const before = await api<Msg[]>('/api/guest/messages', { token })
      const lastId = Math.max(0, ...before.map((m) => m.id))
      const sending = api('/api/guest/chat', { body: { text: said }, token })   // same path as typing: all guardrails apply
      setTimeout(() => onActivityRef.current(), 400)                              // the stored message shows in the chat
      await sending
      onActivityRef.current()
      const after = await api<Msg[]>('/api/guest/messages', { token })
      const answer = [...after].reverse().find((m) => !m.incoming && m.id > lastId)
      if (answer && alive.current) await speak(answer.id, answer.text)
      if (alive.current) return listen()
    } catch (e) {
      setError((e as Error).message)
      setP('error')
    }
  }, [token, setP, speak])

  useEffect(() => {
    alive.current = true
    ;(async () => {
      try {
        const c = new AudioContext()
        ctx.current = c
        const stream = await navigator.mediaDevices.getUserMedia({
          // no automatic gain: it turns room noise up as soon as the guest stops, which hides the pause
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 },
        })
        micStream.current = stream
        const an = c.createAnalyser()
        an.fftSize = 2048
        c.createMediaStreamSource(stream).connect(an)   // analysed only, never played back
        micAnalyser.current = an
        void listen()
      } catch (e) {
        setError((e as DOMException)?.name === 'NotAllowedError' ? 'Please allow the microphone to talk with Arbio.' : 'Could not start the microphone.')
        setP('error')
      }
    })()
    return () => {
      alive.current = false
      try { playing.current?.stop() } catch { /* already stopped */ }
      if (rec.current?.state === 'recording') rec.current.stop()
      micStream.current?.getTracks().forEach((t) => t.stop())
      void ctx.current?.close()
    }
  }, [listen])

  // keep the word being spoken in view inside the caption
  useEffect(() => {
    const box = caption.current
    const said = box?.querySelectorAll('.is-said')
    const last = said && said[said.length - 1] as HTMLElement | undefined
    if (box && last) box.scrollTop = Math.max(0, last.offsetTop - box.offsetTop - box.clientHeight / 2)
  }, [shown])

  function tapOrb() {
    const p = phaseRef.current
    if (p === 'speaking') { try { playing.current?.stop() } catch { /* ok */ } }
    else if (p === 'hearing') finishNow.current?.()
    else if (p === 'paused' || p === 'error') { setError(undefined); void listen() }
  }

  const label: Record<Phase, string> = {
    starting: 'Starting the microphone…', listening: 'Listening', hearing: 'Listening · pause or tap the orb to send', transcribing: 'Sending',
    thinking: 'Thinking', speaking: 'Speaking · tap to interrupt', paused: 'Paused · tap to talk', error: 'Tap to try again',
  }
  const words = reply.split(/\s+/)

  return (
    <div className="arbio-vdock" role="region" aria-label="Voice conversation with Arbio">
      <VoiceOrb phase={phase} orbRef={orb} onClick={tapOrb} label={label[phase]} />
      <div className="arbio-vdock-main">
        <div className="d-flex align-items-center gap-2">
          <span className={`arbio-vdock-dot is-${phase}`} aria-hidden="true" />
          <span className="ark-t-mono-11uc" role="status" aria-live="polite">{label[phase]}</span>
        </div>
        <div className="arbio-vdock-caption" ref={caption}>
          {phase === 'speaking' && reply
            ? <span className="arbio-vdock-ai">{words.map((w, i) => <span key={i} className={i < shown ? 'is-said' : ''}>{w} </span>)}</span>
            : live
              ? <span>{live}{(phase === 'hearing' || phase === 'transcribing') && <span className="arbio-caret" aria-hidden="true" />}</span>
              : <span className="arbio-subtle">{phase === 'paused' ? 'Paused after a quiet moment.' : 'Just start talking. I answer when you pause.'}</span>}
        </div>
        {error && <div role="alert" className="small" style={{ color: 'var(--ark-urgent)' }}>{error}</div>}
      </div>
      <button type="button" className="btn ark-btn ark-btn-sm ark-btn-pill ark-btn-outline arbio-vdock-end" onClick={onClose} aria-label="End voice conversation">
        <i className="bi bi-x-lg" aria-hidden="true" /> <span className="d-none d-sm-inline">End</span>
      </button>
    </div>
  )
}
