import { useMemo } from 'react'
import { RotateCw } from 'lucide-react'
import type { Candle, TimeframeKey } from '../lib/types'
import type { CandleState } from '../hooks/useCandles'
import { assetClassOf, baseOf, displayNameOf } from '../lib/symbols'
import { cn, fmtPct } from '../lib/format'
import {
  EASY_TIMEFRAME_OPTIONS,
  buildEasySummary,
  easySummaryTone,
  type EasySide,
} from '../lib/chartMode'
import { formatEasyPrice } from '../lib/easyChart'
import { EasyPriceChart } from './EasyPriceChart'

interface EasyChartViewProps {
  instId: string
  candles: Candle[]
  state: CandleState
  retry: () => void
  price?: number
  changePct: number | null
  precision: number
  timeframe: TimeframeKey
  onTimeframe: (timeframe: TimeframeKey) => void
  fundingPct: number | null
  buyPct: number | null
  trend?: 'up' | 'down' | 'flat' | null
  onPickSide: (side: EasySide) => void
}

/**
 * Groon v0.16.6 — 차트 탭 '쉬운' 모드 화면.
 *   큰 가격 + 24h 등락률 배지 · 1시간/1일/1주 버튼 · 부드러운 라인 차트 ·
 *   1줄 쉬운 요약 카드 · 큰 행동 버튼 2개(오를 것 같다(롱) / 내릴 것 같다(숏)).
 */
export function EasyChartView({
  instId,
  candles,
  state,
  retry,
  price,
  changePct,
  precision,
  timeframe,
  onTimeframe,
  fundingPct,
  buyPct,
  trend,
  onPickSide,
}: EasyChartViewProps) {
  const base = baseOf(instId)
  const lastClose = candles.length ? candles[candles.length - 1].close : undefined
  const shownPrice = price ?? lastClose
  const tone = easySummaryTone({ changePct, fundingPct, buyPct, trend })
  const badgeTone = changePct === null || !Number.isFinite(changePct) ? 'flat' : changePct > 0 ? 'up' : changePct < 0 ? 'down' : 'flat'
  const summary = useMemo(
    () => buildEasySummary({ changePct, fundingPct, buyPct, trend }),
    [changePct, fundingPct, buyPct, trend],
  )
  const traditional = assetClassOf(instId) !== 'crypto'
  const koName = traditional && displayNameOf(instId) !== base ? displayNameOf(instId) : null

  return (
    <div className="easy-screen" data-easy-screen data-easy-tone={tone}>
      <div className="easy-hero">
        <div className="easy-hero-name">
          <b>{base}</b>
          <span>/ USDT</span>
          {koName ? <em>{koName}</em> : null}
        </div>
        <div className="easy-hero-price-row">
          <span className="easy-price num" data-easy-price>
            {shownPrice !== undefined ? formatEasyPrice(shownPrice, precision) : '—'}
          </span>
          <span className={cn('easy-change-badge', badgeTone)} data-easy-change>
            {changePct === null || !Number.isFinite(changePct) ? '—' : fmtPct(changePct, 1)}
          </span>
          <span className="easy-change-caption">24시간</span>
        </div>
      </div>

      <div className="tf-bar easy-tf-bar" role="tablist" aria-label="기간" data-easy-tf-row>
        {EASY_TIMEFRAME_OPTIONS.map((option) => (
          <button
            key={option.key}
            type="button"
            role="tab"
            aria-selected={option.key === timeframe}
            className={cn('tf-chip', option.key === timeframe && 'is-active')}
            data-easy-tf={option.key}
            onClick={() => onTimeframe(option.key)}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="easy-chart-card">
        {state === 'error' ? (
          <div className="chart-notice chart-notice--error easy-chart-notice">
            <p>시세를 불러오지 못했습니다</p>
            <button type="button" className="ghost-btn" onClick={retry}>
              <RotateCw size={14} strokeWidth={2} />
              다시 시도
            </button>
          </div>
        ) : state === 'loading' && !candles.length ? (
          <div className="chart-notice chart-skeleton easy-chart-notice" aria-label="시세 불러오는 중">
            <span className="skeleton-line skeleton-line--wide" />
            <span className="skeleton-line" />
            <span className="skeleton-line skeleton-line--short" />
          </div>
        ) : (
          <EasyPriceChart
            candles={candles}
            timeframe={timeframe}
            precision={precision}
            livePrice={price}
            base={base}
          />
        )}
      </div>

      <div className={cn('easy-summary-card', `is-${tone}`)} data-easy-summary role="status">
        <span className="easy-summary-dot" aria-hidden="true" />
        <p className="easy-summary-text">{summary}</p>
      </div>

      <div className="easy-actions" data-easy-actions>
        <button
          type="button"
          className="easy-action easy-action--long"
          data-easy-action="long"
          onClick={() => onPickSide('long')}
        >
          <span className="easy-action-title">오를 것 같다</span>
          <span className="easy-action-tag">(롱)</span>
        </button>
        <button
          type="button"
          className="easy-action easy-action--short"
          data-easy-action="short"
          onClick={() => onPickSide('short')}
        >
          <span className="easy-action-title">내릴 것 같다</span>
          <span className="easy-action-tag">(숏)</span>
        </button>
      </div>
      <p className="easy-actions-hint">누르면 아래 주문 화면으로 이어져요</p>
    </div>
  )
}
