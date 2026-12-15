import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  createPrediction as createPredictionRequest,
  loadPredictionFeed,
  placeBet as placeBetRequest,
  requestPayout as requestPayoutRequest,
  resolvePrediction as resolvePredictionRequest,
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

export function usePredictions(discordId: string | null): PredictionsState {
  const [feed, setFeed] = useState<PredictionFeed | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState<CategoryFilter>('all')
  const now = useNow(1000)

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
    const stop = watchPredictions(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void reload(), 700)
    })
    return () => {
      window.clearTimeout(timer)
      stop()
    }
  }, [reload])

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
