import { useEffect, useMemo, useState } from 'react'
import type { FeedItem } from '../lib/types'
import { fetchFundingRate } from '../lib/okx'
import { briefingBaseOf, buildMarketBriefing, feedLongShortOf } from '../lib/briefing'
import { useMarket } from './useMarket'

/** 예측 탭처럼 펀딩비를 직접 읽을 때의 갱신 간격. */
export const BRIEFING_FUNDING_REFRESH_MS = 30_000

interface MarketBriefingOptions {
  instId: string
  active?: boolean
  items?: FeedItem[]
  /** 차트 탭은 useMarketDepth 의 펀딩비를 넘겨 중복 요청을 없앤다. */
  fundingPct?: number | null
}

/**
 * 0원 1줄 시장 브리핑 — OKX 공개 시세(24h 변동률·펀딩비) + 피드 롱/숏 비율.
 * 종목이 바뀌거나 시세·펀딩비가 갱신되면 즉시 다시 계산한다.
 */
export function useMarketBriefing({ instId, active = true, items = [], fundingPct }: MarketBriefingOptions): string | null {
  const { prices, ensureTicker } = useMarket()
  const [fetchedFunding, setFetchedFunding] = useState<number | null>(null)
  const hasOverride = fundingPct !== undefined

  useEffect(() => {
    if (instId) ensureTicker(instId)
  }, [instId, ensureTicker])

  useEffect(() => {
    if (hasOverride || !active || !instId) return
    let alive = true
    const pull = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      void fetchFundingRate(instId)
        .then((rate) => {
          if (alive) setFetchedFunding(rate)
        })
        .catch(() => {
          /* 펀딩비를 못 읽으면 그 조각만 뺀다 */
        })
    }
    setFetchedFunding(null)
    pull()
    const timer = window.setInterval(pull, BRIEFING_FUNDING_REFRESH_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') pull()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [instId, active, hasOverride])

  const ticker = prices[instId]
  const feed = useMemo(() => feedLongShortOf(items), [items])
  const funding = hasOverride ? fundingPct : fetchedFunding

  return useMemo(
    () =>
      buildMarketBriefing({
        base: briefingBaseOf(instId),
        changePct: ticker?.changePct ?? null,
        fundingPct: funding,
        longCount: feed.long,
        shortCount: feed.short,
      }),
    [instId, ticker?.changePct, funding, feed.long, feed.short],
  )
}
