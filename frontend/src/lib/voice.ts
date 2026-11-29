import { useCallback, useEffect, useRef, useState } from 'react'

/* Reading chat replies aloud (Google Text-to-Speech, EU) for the speaker buttons and "Read replies aloud".
   The live voice conversation itself lives in components/VoiceMode.tsx. Nothing is stored. */

const UI_HEADER = { 'x-fixdesk-ui': '2' }

/** Play replies aloud; one at a time. */
export function useReplyPlayer(token: string) {
  const [playing, setPlaying] = useState<number | null>(null)
  const [loading, setLoading] = useState<number | null>(null)
  const [error, setError] = useState<string>()
  const audio = useRef<HTMLAudioElement | null>(null)
  const urls = useRef(new Map<number, string>())

  const stop = useCallback(() => { audio.current?.pause(); setPlaying(null) }, [])

  const play = useCallback(async (id: number) => {
    setError(undefined)
    audio.current?.pause()
    try {
      let url = urls.current.get(id)
      if (!url) {
        setLoading(id)
        const res = await fetch(`/api/guest/voice/speak/${id}`, { headers: { ...UI_HEADER, authorization: `Bearer ${token}` } })
        if (!res.ok) throw new Error('Could not read this message aloud')
        url = URL.createObjectURL(await res.blob())
        urls.current.set(id, url)
      }
      const a = new Audio(url)
      audio.current = a
      a.onended = () => setPlaying(null)
      setPlaying(id)
      await a.play()
    } catch (e) {
      setPlaying(null)
      setError((e as Error).name === 'NotAllowedError' ? 'Tap the speaker icon to play.' : (e as Error).message)
    } finally {
      setLoading(null)
    }
  }, [token])

  useEffect(() => () => { audio.current?.pause(); urls.current.forEach((u) => URL.revokeObjectURL(u)) }, [])
  return { playing, loading, error, play, stop }
}
