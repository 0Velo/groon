import { useMarket } from '../hooks/useMarket'
import { cn } from '../lib/format'
import { useI18n } from '../lib/i18n'

interface TickerStripProps {
  /** 시세를 누르면 그 종목 차트로 — 없으면 표시만. */
  onOpenSymbol?: (instId: string) => void
}

// 시안 v2 순서 — BTC · SOL · ETH
const STRIP = [
  { instId: 'BTC-USDT-SWAP', base: 'BTC' },
  { instId: 'SOL-USDT-SWAP', base: 'SOL' },
  { instId: 'ETH-USDT-SWAP', base: 'ETH' },
]

function compactPrice(value: number): string {
  if (!isFinite(value) || value <= 0) return '—'
  if (value >= 1000) return value.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (value >= 1) return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (value >= 0.1) return value.toFixed(4)
  return value.toFixed(5)
}

/** 피드 상단 한 줄 실시간 시세 스트립 — OKX 무기한(BTC·ETH·SOL). */
export function TickerStrip({ onOpenSymbol }: TickerStripProps) {
  const { t } = useI18n()
  const { prices } = useMarket()

  return (
    <div className="ticker" role="group" aria-label={t('ticker.aria')}>
      {STRIP.map((item) => {
        const ticker = prices[item.instId]
        const tone = !ticker ? 'flat' : ticker.changePct > 0 ? 'up' : ticker.changePct < 0 ? 'down' : 'flat'
        const body = (
          <>
            <b>{item.base}</b>
            <span className="t-price num">{ticker ? compactPrice(ticker.last) : '—'}</span>
            <span className={cn('t-pct num', tone)}>
              {ticker ? `${ticker.changePct > 0 ? '+' : ''}${ticker.changePct.toFixed(1)}%` : ''}
            </span>
          </>
        )
        return onOpenSymbol ? (
          <button
            key={item.instId}
            type="button"
            className="tick"
            aria-label={t('ticker.itemAria', { base: item.base })}
            onClick={() => onOpenSymbol(item.instId)}
          >
            {body}
          </button>
        ) : (
          <span key={item.instId} className="tick">
            {body}
          </span>
        )
      })}
    </div>
  )
}
