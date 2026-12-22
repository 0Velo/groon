import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DEMO_STORAGE_KEY,
  closeDemoPosition,
  demoEquity,
  demoOpenPnl,
  demoStats,
  openDemoPosition,
  readDemoAccount,
  resetDemoAccount,
  settleDemoLiquidations,
  writeDemoAccount,
  type DemoAccount,
  type DemoClosedTrade,
  type DemoOpenInput,
  type DemoOrderError,
  type DemoPosition,
} from '../lib/demoTrading'
import type { Ticker } from '../lib/types'

export interface DemoState {
  account: DemoAccount
  positions: DemoPosition[]
  open: (input: DemoOpenInput) => { position?: DemoPosition; error?: DemoOrderError }
  close: (positionId: string, price: number | undefined) => DemoClosedTrade | null
  reset: () => void
  /** 실시간 시세로 강제청산 판정 — 청산된 포지션 목록을 돌려준다. */
  settle: (prices: Record<string, Pick<Ticker, 'last'> | undefined>) => DemoClosedTrade[]
  equity: number
  openPnl: number
  stats: ReturnType<typeof demoStats>
}

/** 가상 데모 트레이딩 계좌 — localStorage 에 저장하고 다른 탭 변경도 따라간다. */
export function useDemoTrading(prices: Record<string, Pick<Ticker, 'last'> | undefined>): DemoState {
  const [account, setAccount] = useState<DemoAccount>(() => readDemoAccount())
  const ref = useRef<DemoAccount>(account)

  const commit = useCallback((next: DemoAccount) => {
    const saved = writeDemoAccount(next)
    ref.current = saved
    setAccount(saved)
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== DEMO_STORAGE_KEY) return
      const next = readDemoAccount()
      ref.current = next
      setAccount(next)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const open = useCallback(
    (input: DemoOpenInput) => {
      const result = openDemoPosition(ref.current, input)
      if (result.error || !result.position) return { error: result.error }
      commit(result.account)
      return { position: result.position }
    },
    [commit],
  )

  const close = useCallback(
    (positionId: string, price: number | undefined): DemoClosedTrade | null => {
      if (!price || !(price > 0)) return null
      const result = closeDemoPosition(ref.current, positionId, price)
      if (!result.closed) return null
      commit(result.account)
      return result.closed
    },
    [commit],
  )

  const reset = useCallback(() => {
    commit(resetDemoAccount())
  }, [commit])

  const settle = useCallback(
    (live: Record<string, Pick<Ticker, 'last'> | undefined>): DemoClosedTrade[] => {
      if (ref.current.positions.length === 0) return []
      const result = settleDemoLiquidations(ref.current, live)
      if (result.liquidated.length === 0) return []
      commit(result.account)
      return result.liquidated
    },
    [commit],
  )

  const positions = useMemo(
    () => [...account.positions].sort((a, b) => b.openedAt - a.openedAt),
    [account.positions],
  )
  const equity = useMemo(() => demoEquity(account, prices), [account, prices])
  const openPnl = useMemo(() => demoOpenPnl(account, prices), [account, prices])
  const stats = useMemo(() => demoStats(account), [account])

  return { account, positions, open, close, reset, settle, equity, openPnl, stats }
}
