import { useEffect, useRef, useState } from 'react'

/**
 * Number-ticker (Magic UI pattern, toned down): eases the displayed value
 * toward the latest one instead of snapping on every tick. Instant under
 * prefers-reduced-motion, and on first mount.
 */
export function useAnimatedNumber(value: number | null, durationMs = 450, fromZero = false): number | null {
  const [display, setDisplay] = useState<number | null>(fromZero && value !== null ? 0 : value)
  const fromRef = useRef<number | null>(fromZero && value !== null ? 0 : value)
  const rafRef = useRef<number>(0)

  useEffect(() => {
    if (value === null) {
      fromRef.current = null
      setDisplay(null)
      return
    }
    const from = fromRef.current
    if (from === null || from === value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      fromRef.current = value
      setDisplay(value)
      return
    }
    const start = performance.now()
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs)
      const eased = 1 - Math.pow(1 - t, 3)
      const current = from + (value - from) * eased
      fromRef.current = current
      setDisplay(current)
      if (t < 1) rafRef.current = requestAnimationFrame(tick)
    }
    cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [value, durationMs])

  return display
}
