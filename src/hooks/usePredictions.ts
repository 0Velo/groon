import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createPrediction as createPredictionRequest,
  fmtPoints,
  loadPredictionFeed,
  placeBet as placeBetRequest,
  requestPayout as requestPayoutRequest,
  resolvePrediction as resolvePredictionRequest,
  watchMyBets,
  watchPredictions,
  type BetError,
  type CreateDraftLike,
  type MyBet,
  type PayoutError,
  type Prediction,
  type PredictionCategory,
  type PredictionFeed,
  type Side,
} from '../lib/predictions'
import { pushToast } from '../lib/toast'
import { showLocalNotification } from '../lib/notify'
import { useNow } from './useUi'

export type CategoryFilter = 'all' | PredictionCategory

export interface PredictionsState {
  loading: boolean
  busy: boolean
  feed: PredictionFeed | null
  mode: 'server' | 'local'
  localReason: PredictionFeed['localReason']
  predictions: Prediction[]
  filter: CategoryFilter
  setFilter: (filter: CategoryFilter) => void
  now: number
  betOf: (predictionId: string) => MyBet | null
  bet: (prediction: Prediction, side: Side, amount: number) => Promise<BetError | null>
  requestPayout: (input: { solAddress: string; points: number }) => Promise<PayoutError | null>
  createPrediction: (draft: CreateDraftLike) => Promise<string | null>
  resolve: (prediction: Prediction, outcome: Side | 'canceled') => Promise<string | null>
  reload: () => Promise<void>
}

export function usePredictions(discordId: string | null, notifySettled = true): PredictionsState {
  const [feed, setFeed] = useState<PredictionFeed | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState<CategoryFilter>('all')
  const now = useNow(1000)
  /**
   * 정산 알림의 기준선 — '이전에 안 정산됐던 베팅'만 골라 내기 위한 스냅숏.
   * 첫 피드(앱을 열었을 때 이미 끝나 있던 과거 정산)는 조용히 기준선으로만 쓰고
   * 토스트를 띄우지 않는다.
   */
  const settledSeen = useRef<Map<string, boolean> | null>(null)

  const reload = useCallback(async () => {
    const next = await loadPredictionFeed(discordId)
    setFeed(next)
    setLoading(false)
  }, [discordId])

  useEffect(() => {
    let cancelled = false
    void loadPredictionFeed(discordId).then((next) => {
      if (cancelled) return
      setFeed(next)
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [discordId])

  // 다른 기기에서 풀·정산이 바뀌면 실시간으로 다시 읽는다 (연결이 없으면 조용히 무시).
  useEffect(() => {
    let timer = 0
    const refresh = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void reload(), 700)
    }
    const stopPredictions = watchPredictions(refresh)
    const stopBets = discordId ? watchMyBets(discordId, refresh) : () => undefined
    return () => {
      window.clearTimeout(timer)
      stopPredictions()
      stopBets()
    }
  }, [reload, discordId])

  // 정산 순간 한 번만 알린다 — 목록을 다시 읽는 사이 상태가 사라지므로
  // 알림은 여기(피드가 갱신되는 한 곳)에서 만든다.
  useEffect(() => {
    const bets = feed?.bets ?? []
    const next = new Map(bets.map((bet) => [bet.id, bet.settled]))
    const previous = settledSeen.current
    settledSeen.current = next
    if (!previous || !feed || feed.mode !== 'server') return
    const fresh = bets.filter((bet) => previous.get(bet.id) === false && bet.settled)
    if (!fresh.length || !notifySettled) return
    // 당첨이 있으면 당첨부터 — 한 화면에 여러 건이 정산되면 가장 중요한 하나만 알린다.
    const won = fresh.filter((bet) => (bet.payout ?? 0) > bet.amount)
    const refunded = fresh.filter((bet) => {
      const payout = bet.payout ?? 0
      return payout > 0 && payout <= bet.amount
    })
    const picked = won[0] ?? refunded[0] ?? fresh[0]
    const others = fresh.length > 1 ? ` 외 ${fresh.length - 1}건` : ''
    const payout = Math.max(0, picked.payout ?? 0)
    const message =
      payout > picked.amount
        ? `🎉 +${fmtPoints(payout)} 적중!${others}`
        : payout > 0
          ? `베팅액 ${fmtPoints(payout)} 환불됐어요${others}`
          : `미적중이에요${others}`
    // 앱을 보고 있으면 토스트, 백그라운드면 알림 — 둘 다 한 번씩만.
    if (typeof document !== 'undefined' && document.hidden) {
      void showLocalNotification('예측 정산', message, `predict-${picked.id}`)
      return
    }
    pushToast(message, payout > picked.amount ? 'success' : 'info')
  }, [feed, notifySettled])

  const mode = feed?.mode ?? 'local'

  const bet = useCallback(
    async (prediction: Prediction, side: Side, amount: number): Promise<BetError | null> => {
      if (!feed) return 'NETWORK'
      if (feed.mode === 'server' && !discordId) return 'GUEST'
      setBusy(true)
      const result = await placeBetRequest({ mode: feed.mode, discordId, prediction, side, amount })
      if (result.feed) setFeed(result.feed)
      setBusy(false)
      return result.error
    },
    [feed, discordId],
  )

  const requestPayout = useCallback(
    async (input: { solAddress: string; points: number }): Promise<PayoutError | null> => {
      if (!feed) return 'NETWORK'
      if (feed.mode === 'server' && !discordId) return 'GUEST'
      setBusy(true)
      const result = await requestPayoutRequest({ mode: feed.mode, discordId, ...input })
      if (result.feed) setFeed(result.feed)
      setBusy(false)
      return result.error
    },
    [feed, discordId],
  )

  const createPrediction = useCallback(
    async (draft: CreateDraftLike): Promise<string | null> => {
      if (!feed) return 'NETWORK'
      setBusy(true)
      const result = await createPredictionRequest({
        mode: feed.mode,
        category: draft.category,
        title: draft.title,
        yesLabel: draft.yesLabel,
        noLabel: draft.noLabel,
        closesAt: draft.closesAt,
        createdBy: discordId ?? 'operator',
        auto: draft.auto ?? null,
      })
      if (result.error) {
        setBusy(false)
        return result.error
      }
      await reload()
      setBusy(false)
      return null
    },
    [feed, discordId, reload],
  )

  const resolve = useCallback(
    async (prediction: Prediction, outcome: Side | 'canceled'): Promise<string | null> => {
      if (!feed) return 'NETWORK'
      setBusy(true)
      const result = await resolvePredictionRequest({ mode: feed.mode, prediction, outcome })
      if (result.error) {
        setBusy(false)
        return result.error
      }
      await reload()
      setBusy(false)
      return null
    },
    [feed, reload],
  )

  const predictions = useMemo(() => {
    const all = feed?.predictions ?? []
    if (filter === 'all') return all
    return all.filter((prediction) => prediction.category === filter)
  }, [feed, filter])

  const bets = feed?.bets ?? []
  const betOf = useCallback(
    (predictionId: string) => bets.find((bet) => bet.predictionId === predictionId) ?? null,
    [bets],
  )

  return {
    loading,
    busy,
    feed,
    mode,
    localReason: feed?.localReason ?? null,
    predictions,
    filter,
    setFilter,
    now,
    betOf,
    bet,
    requestPayout,
    createPrediction,
    resolve,
    reload,
  }
}
