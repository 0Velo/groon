import { useCallback, useEffect, useRef, useState } from 'react'
import type { BloFinFill, BloFinSyncSnapshot } from '../lib/exchanges/blofin'
import { detectNewFills, fillTradeIdOf } from '../lib/exchanges/liveFills'

export interface BloFinLiveFillsState {
  /** 이번 세션에서 새로 감지한 체결 — 최신순, 최대 5건. */
  liveFills: BloFinFill[]
  /** 가장 최근 새 체결 — 토스트용. */
  latest: BloFinFill | null
  /** 새 체결 카드 하나 닫기(무시). */
  dismiss: (tradeId: string) => void
  clear: () => void
}

/**
 * Groon v0.14.0 — BloFin 연동 계정의 신규 체결 감지 훅.
 *
 * WalletScreen 이 `blofin-sync` 스냅샷을 새로 받을 때마다(폴링 · 포커스 복귀 · 수동 새로고침)
 * 이 훅이 이전에 본 적 없는 tradeId 를 골라 새 체결 카드·토스트로 내보낸다.
 * 첫 스냅샷은 기준선으로만 쓰고, 계정이 바뀌거나 연결이 끊기면 기준선을 초기화한다.
 */
export function useBloFinLiveFills(
  accountKey: string | null,
  snapshot: BloFinSyncSnapshot | null,
): BloFinLiveFillsState {
  const [liveFills, setLiveFills] = useState<BloFinFill[]>([])
  const [latest, setLatest] = useState<BloFinFill | null>(null)
  const seenRef = useRef<Set<string> | null>(null)
  const keyRef = useRef<string | null>(accountKey)
  const lastIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (keyRef.current !== accountKey) {
      keyRef.current = accountKey
      seenRef.current = null
      lastIdRef.current = null
      setLiveFills([])
      setLatest(null)
    }
    if (!accountKey) {
      seenRef.current = null
      lastIdRef.current = null
      return
    }
    if (!snapshot) return
    const detected = detectNewFills(seenRef.current, snapshot.fills)
    seenRef.current = detected.next
    if (detected.baseline || detected.fresh.length === 0) return
    // 같은 스냅샷을 두 번 처리해도(리렌더) latest 가 중복되지 않도록 최신 tradeId 로 막는다.
    const newest = detected.fresh[detected.fresh.length - 1]
    const newestId = fillTradeIdOf(newest)
    if (!newestId || newestId === lastIdRef.current) return
    lastIdRef.current = newestId
    setLiveFills((prev) => {
      const fresh = [...detected.fresh].reverse()
      const merged = [...fresh, ...prev]
      const seenIds = new Set<string>()
      const out: BloFinFill[] = []
      for (const fill of merged) {
        const id = fillTradeIdOf(fill)
        if (!id || seenIds.has(id)) continue
        seenIds.add(id)
        out.push(fill)
        if (out.length >= 5) break
      }
      return out
    })
    setLatest(newest)
  }, [accountKey, snapshot])

  const dismiss = useCallback((tradeId: string) => {
    setLiveFills((prev) => prev.filter((fill) => fillTradeIdOf(fill) !== tradeId))
  }, [])

  const clear = useCallback(() => {
    setLiveFills([])
    setLatest(null)
  }, [])

  return { liveFills, latest, dismiss, clear }
}
