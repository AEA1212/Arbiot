import { useCallback, useEffect, useState } from 'react'

/* Alert sounds for the dashboards, synthesised with the Web Audio API (no audio files).
   Browsers only allow sound after the person has interacted with the page once, so the
   audio context is unlocked on the first click or key press. */

export type AlertTone = 'urgent' | 'normal'

const KEY = 'arbiot.sound'
let ctx: AudioContext | null = null

function audio(): AudioContext | null {
  if (ctx) return ctx
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AC) return null
  try { ctx = new AC() } catch { ctx = null }
  return ctx
}

/** Resume the audio context inside a user gesture (call from any click/keydown). */
export function unlockAudio(): void {
  const c = audio()
  if (c && c.state === 'suspended') void c.resume().catch(() => undefined)
}

function beep(c: AudioContext, at: number, freq: number, dur: number, gain = 0.18, type: OscillatorType = 'sine') {
  const osc = c.createOscillator()
  const g = c.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, at)
  g.gain.setValueAtTime(0.0001, at)
  g.gain.exponentialRampToValueAtTime(gain, at + 0.015)
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
  osc.connect(g).connect(c.destination)
  osc.start(at)
  osc.stop(at + dur + 0.02)
}

/** Play an alert. Returns false when the browser has not allowed sound yet. */
export function playAlert(tone: AlertTone): boolean {
  const c = audio()
  if (!c) return false
  if (c.state === 'suspended') {
    void c.resume().catch(() => undefined)
    if (c.state === 'suspended') return false
  }
  const t = c.currentTime + 0.02
  if (tone === 'urgent') {
    // two rising two-tone pulses: hard to miss, not a siren
    for (const off of [0, 0.42]) {
      beep(c, t + off, 880, 0.16, 0.22, 'triangle')
      beep(c, t + off + 0.17, 1175, 0.2, 0.22, 'triangle')
    }
  } else {
    // soft two-note chime
    beep(c, t, 660, 0.35, 0.14)
    beep(c, t + 0.14, 990, 0.45, 0.11)
  }
  return true
}

function readMuted(): boolean {
  try { return localStorage.getItem(KEY) === 'off' } catch { return false }
}

/** Per-browser mute setting, shared by every dashboard tab. */
export function useSoundSetting(): [boolean, (muted: boolean) => void] {
  const [muted, setMuted] = useState<boolean>(readMuted)
  useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key === KEY) setMuted(readMuted()) }
    window.addEventListener('storage', on)
    // unlock audio on the first interaction with the page
    const unlock = () => unlockAudio()
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    return () => {
      window.removeEventListener('storage', on)
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])
  const set = useCallback((m: boolean) => {
    setMuted(m)
    try { localStorage.setItem(KEY, m ? 'off' : 'on') } catch { /* storage blocked: setting lasts for this page */ }
  }, [])
  return [muted, set]
}
