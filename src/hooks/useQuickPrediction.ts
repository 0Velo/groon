import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  loadPredictionFeed,
  placeBet as placeBetRequest,
  type BetError,
  type MyBet,
  type PointWallet,
  type Prediction,
  type PredictionFeed,
  type Side,
} from '../lib/predictions'
import { useNow } from './useUi'

/** 차트 탭 '지금 이 자리 5분 예측' — 이 코인의 열린 5분 마켓 하나만 고른다. */
export interface QuickPredictionState {
  loading: boolean
  busy: boolean
  now: number
  market: Prediction | null
  wallet: PointWallet | null
  myBet: MyBet | null
  mode: 'server' | 'local'
  place: (side: Side, amount: number) => Promise<BetError | null>
}

export function useQuickPrediction(instId: string, active: boolean, discordId: string | null): QuickPredictionState {
  const [feed, setFeed] = useState<PredictionFeed | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const now = useNow(1000)
  const base = instId.split('-')[0]

  useEffect(() => {
    if (!active) return
    let alive = true
    setLoading(true)
    void loadPredictionFeed(discordId).then((next) => {
      if (!alive) return
      setFeed(next)
      setLoading(false)
    })
    // 열린 5분 마켓은 5분마다 새로 생기고 풀도 계속 변한다 — 보이는 동안 15초마다 다시 읽는다.
    const timer = window.setInterval(() => {
      void loadPredictionFeed(discordId).then((next) => {
        if (alive) setFeed(next)
      })
    }, 15_000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [active, discordId])

  const market = useMemo(() => {
    if (!feed) return null
    const open = feed.predictions.filter(
      (item) =>
        item.status === 'open' &&
        item.autoKind === 'updown5' &&
        item.closesAt > now &&
        (!item.autoInstId || item.autoInstId.split('-')[0] === base),
    )
    if (!open.length) return null
    return [...open].sort((a, b) => a.closesAt - b.closesAt)[0]
  }, [feed, base, now])

  const myBet = feed?.bets.find((item) => item.predictionId === market?.id) ?? null

  const place = useCallback(
    async (side: Side, amount: number): Promise<BetError | null> => {
      if (!feed || !market) return 'CLOSED'
      setBusy(true)
      const result = await placeBetRequest({ mode: feed.mode, discordId, prediction: market, side, amount })
      if (result.feed) setFeed(result.feed)
      setBusy(false)
      return result.error
    },
    [feed, market, discordId],
  )

  return {
    loading,
    busy,
    now,
    market,
    wallet: feed?.wallet ?? null,
    myBet,
    mode: feed?.mode ?? 'local',
    place,
  }
}
