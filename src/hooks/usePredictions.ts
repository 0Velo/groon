import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createPrediction as createPredictionRequest,
  fmtPoints,
  isStreakMilestone,
  loadPredictionFeed,
  placeBet as placeBetRequest,
  requestPayout as requestPayoutRequest,
  resolvePrediction as resolvePredictionRequest,
  streakBonusOf,
  watchMyBets,
  watchPredictions,
  winStreak,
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

  /**
   * iOS 는 앱을 다시 열어도 Realtime 웹소켓이 끊긴 채 남는 일이 있어, 화면이 보이는
   * 동안에는 15초마다 직접 다시 읽는다 — 새 5분 마켓과 정산이 웹소켓 없이도 따라온다.
   * 앱으로 돌아오거나 창이 포커스를 받으면 그 자리에서 한 번 먼저 읽는다.
   */
  const lastLoadAt = useRef(0)
  const refreshNow = useCallback(() => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
    // focus 와 visibilitychange 가 같이 오므로 1.5초 안의 중복은 버린다.
    const at = Date.now()
    if (at - lastLoadAt.current < 1500) return
    lastLoadAt.current = at
    void reload()
  }, [reload])

  useEffect(() => {
    let poll = 0
    const startPolling = () => {
      window.clearInterval(poll)
      poll = window.setInterval(refreshNow, 15_000)
    }
    const stopPolling = () => {
      window.clearInterval(poll)
      poll = 0
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshNow()
        startPolling()
        return
      }
      stopPolling()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', refreshNow)
    if (document.visibilityState === 'visible') startPolling()
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', refreshNow)
      stopPolling()
    }
  }, [refreshNow])

  /**
   * 마감 직후 자동 추적 — 마감된 마켓이 보이면 +10초·+18초에 한 번씩 더 읽는다.
   * 봇 정산이 9~11초 걸리고 그 직후 다음 5분 마켓이 열리므로, 그 두 순간을
   * 사용자가 새로고침을 누르지 않아도 잡아 준다. 마켓(closesAt)마다 한 번만 예약한다.
   */
  const closeTracked = useRef<Set<number>>(new Set())
  const closeTimers = useRef<number[]>([])
  useEffect(() => {
    const list = feed?.predictions ?? []
    for (const prediction of list) {
      const closesAt = prediction.closesAt
      if (!closesAt || closesAt > now) continue
      // 한참 전에 끝난 마켓(앱을 오래 닫아 둔 경우)은 이미 정산돼 있다 — 예약하지 않는다.
      if (now - closesAt > 60_000) continue
      if (closeTracked.current.has(closesAt)) continue
      closeTracked.current.add(closesAt)
      for (const delay of [10_000, 18_000]) {
        closeTimers.current.push(window.setTimeout(() => void reload(), delay))
      }
    }
  }, [feed, now, reload])

  useEffect(
    () => () => {
      for (const timer of closeTimers.current) window.clearTimeout(timer)
      closeTimers.current = []
    },
    [],
  )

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
    // 연승 잭팟이 켜진 서버면 3·5연승 달성 순간을 잭팟 토스트로 알린다.
    const streak = feed.config?.streakJackpot ? winStreak(bets) : 0
    const message =
      isStreakMilestone(streak)
        ? `🎉 ${streak}연승 잭팟! +${fmtPoints(streakBonusOf(streak))}`
        : payout > picked.amount
          ? `🎉 +${fmtPoints(payout)} 적중!${others}`
          : payout > 0
            ? `베팅액 ${fmtPoints(payout)} 환불됐어요${others}`
            : `미적중이에요${others}`
    // 앱을 보고 있으면 토스트, 백그라운드면 알림 — 둘 다 한 번씩만.
    if (typeof document !== 'undefined' && document.hidden) {
      void showLocalNotification('예측 정산', message, `predict-${picked.id}`)
      return
    }
    pushToast(message, payout > picked.amount || isStreakMilestone(streak) ? 'success' : 'info')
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
