import { useMemo } from 'react'
import { RotateCw, WifiOff } from 'lucide-react'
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
import { useI18n } from '../lib/i18n'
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
  const { t, lang } = useI18n()
  const base = baseOf(instId)
  const lastClose = candles.length ? candles[candles.length - 1].close : undefined
  const shownPrice = price ?? lastClose
  const tone = easySummaryTone({ changePct, fundingPct, buyPct, trend })
  const badgeTone = changePct === null || !Number.isFinite(changePct) ? 'flat' : changePct > 0 ? 'up' : changePct < 0 ? 'down' : 'flat'
  const summary = useMemo(
    () => buildEasySummary({ changePct, fundingPct, buyPct, trend }, lang),
    [changePct, fundingPct, buyPct, trend, lang],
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
          <span className="easy-change-caption">{t('easy.24h')}</span>
        </div>
      </div>

      <div className="tf-bar easy-tf-bar" role="tablist" aria-label={t('easy.periodAria')} data-easy-tf-row>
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
            {t(`easy.tf.${option.key}`)}
          </button>
        ))}
      </div>

      <div className="easy-chart-card">
        {state === 'error' ? (
          <div className="chart-notice chart-notice--error easy-chart-notice">
            <span className="chart-notice-icon" aria-hidden="true">
              <WifiOff size={22} strokeWidth={1.6} />
            </span>
            <p>{t('chart.loadFailed')}</p>
            <button type="button" className="ghost-btn" onClick={retry}>
              <RotateCw size={14} strokeWidth={2} />
              {t('common.retry')}
            </button>
          </div>
        ) : state === 'loading' && !candles.length ? (
          <div className="chart-notice chart-skeleton easy-chart-notice" aria-label={t('chart.skeletonAria')}>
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

      {/* v0.16.7 i18n — easy.longTitle: 오를 것 같다 (롱) · easy.shortTitle: 내릴 것 같다 (숏) */}
      <div className="easy-actions" data-easy-actions>
        <button
          type="button"
          className="easy-action easy-action--long"
          data-easy-action="long"
          onClick={() => onPickSide('long')}
        >
          <span className="easy-action-title">{t('easy.longTitle')}</span>
          <span className="easy-action-tag">{t('easy.longTag')}</span>
        </button>
        <button
          type="button"
          className="easy-action easy-action--short"
          data-easy-action="short"
          onClick={() => onPickSide('short')}
        >
          <span className="easy-action-title">{t('easy.shortTitle')}</span>
          <span className="easy-action-tag">{t('easy.shortTag')}</span>
        </button>
      </div>
      <p className="easy-actions-hint">{t('easy.actionsHint')}</p>
    </div>
  )
}
