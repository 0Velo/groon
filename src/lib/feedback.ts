/** Haptic tap and a short UI tone, both best-effort and silent when unsupported. */

let audio: AudioContext | null = null

function context(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!audio) audio = new Ctor()
  if (audio.state === 'suspended') void audio.resume()
  return audio
}

export function haptic(pattern: number | number[] = 8): void {
  try {
    navigator.vibrate?.(pattern)
  } catch {
    /* unsupported */
  }
}

export function tone(kind: 'on' | 'off' | 'tap' = 'tap'): void {
  const ctx = context()
  if (!ctx) return
  const now = ctx.currentTime
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(kind === 'on' ? 880 : kind === 'off' ? 520 : 660, now)
  osc.frequency.exponentialRampToValueAtTime(kind === 'on' ? 1320 : kind === 'off' ? 360 : 660, now + 0.07)
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(0.05, now + 0.012)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11)
  osc.connect(gain).connect(ctx.destination)
  osc.start(now)
  osc.stop(now + 0.12)
}
