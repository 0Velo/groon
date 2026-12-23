import type { FeedItem } from '../lib/types'
import { cn } from '../lib/format'
import { useMarketBriefing } from '../hooks/useMarketBriefing'
import { useI18n } from '../lib/i18n'

interface MarketBriefingProps {
  instId: string
  active?: boolean
  items?: FeedItem[]
  /** 차트 탭은 useMarketDepth 펀딩비를 그대로 넘긴다(중복 요청 0). */
  fundingPct?: number | null
  className?: string
}

/**
 * Groon v0.12.2 — 0원 AI 1줄 시장 브리핑 배지.
 * OKX 펀딩비·24h 변동률과 피드 롱/숏 비율만으로 계산한 실제 숫자 한 줄.
 *   "BTC 펀딩 +0.012% · 24h +2.4% · 피드 롱 68% 쏠림"
 */
export function MarketBriefing({ instId, active = true, items = [], fundingPct, className }: MarketBriefingProps) {
  const { t, lang } = useI18n()
  const text = useMarketBriefing({ instId, active, items, fundingPct, lang })
  if (!text) return null
  return (
    <div className={cn('mkt-brief', className)} data-market-briefing role="status" aria-label={t('brief.aria')}>
      <span className="mkt-brief-dot" aria-hidden="true" />
      <span className="mkt-brief-text">{text}</span>
    </div>
  )
}
