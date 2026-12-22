import { useEffect, useRef, useState } from 'react'

export type FlashTone = '' | 'is-flash-up' | 'is-flash-down'

/**
 * 값이 바뀔 때 잠깐 상승/하락 플래시 클래스를 돌려준다 (v0.12.2).
 * 실시간 PnL·ROI·현재가가 갱신될 때 미세한 배경/색 플래시만 준다.
 */
export function useValueFlash(value: number | null | undefined, ms = 560): FlashTone {
  const prevRef = useRef<number | null | undefined>(undefined)
  const timerRef = useRef<number>(0)
  const [flash, setFlash] = useState<FlashTone>('')

  useEffect(() => {
    const prev = prevRef.current
    prevRef.current = value
    if (prev === undefined || prev === null || value === null || value === undefined) return
    if (!Number.isFinite(prev) || !Number.isFinite(value)) return
    if (Math.abs(value - prev) < 1e-9) return
    setFlash(value > prev ? 'is-flash-up' : 'is-flash-down')
    window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setFlash(''), ms)
    return () => window.clearTimeout(timerRef.current)
  }, [value, ms])

  return flash
}
