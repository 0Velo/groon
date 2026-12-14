import { useEffect, useMemo, useState } from 'react'
import { Check } from 'lucide-react'
import { useMarket } from '../hooks/useMarket'
import { SYMBOLS, baseOf } from '../lib/symbols'
import { cn, fmtPct, fmtPrice } from '../lib/format'
import { Sheet } from './Sheet'

interface CoinPickerProps {
  open: boolean
  selected: string
  /** Stacking order; pass a higher layer when opened from another sheet. */
  layer?: number
  onClose: () => void
  onPick: (instId: string) => void
}

const MAX_ROWS = 100

/** Searchable picker over every OKX USDT perpetual coin. */
export function CoinPicker({ open, selected, layer = 60, onClose, onPick }: CoinPickerProps) {
  const { prices, instruments, ensureTicker, refreshSnapshot } = useMarket()
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!open) return
    setQuery('')
    refreshSnapshot()
  }, [open, refreshSnapshot])

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase()
    const popularRank = new Map(SYMBOLS.map((s, i) => [s.instId, i]))
    const volumeOf = (instId: string) => {
      const ticker = prices[instId]
      return ticker ? (ticker.volCcy24h ?? 0) * ticker.last : 0
    }
    return instruments
      .filter((instId) => !q || baseOf(instId).includes(q) || instId.includes(q))
      .sort((a, b) => {
        if (a === selected) return -1
        if (b === selected) return 1
        const rankA = popularRank.get(a)
        const rankB = popularRank.get(b)
        if (!q && (rankA !== undefined || rankB !== undefined)) {
          return (rankA ?? 999) - (rankB ?? 999)
        }
        const byVolume = volumeOf(b) - volumeOf(a)
        return byVolume !== 0 ? byVolume : baseOf(a).localeCompare(baseOf(b))
      })
  }, [instruments, prices, query, selected])

  const visible = rows.slice(0, MAX_ROWS)

  return (
    <Sheet open={open} title={`코인 선택 · ${instruments.length}종`} onClose={onClose} layer={layer}>
      <div className="field">
        <input
          className="field-input"
          autoComplete="off"
          autoCapitalize="characters"
          placeholder="코인 검색 (예: PEPE, WIF, RENDER)"
          aria-label="코인 검색"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      <div>
        {visible.map((instId, index) => {
          const ticker = prices[instId]
          const tone = !ticker ? 'flat' : ticker.changePct > 0 ? 'up' : ticker.changePct < 0 ? 'down' : 'flat'
          return (
            <button
              key={instId}
              type="button"
              className="settings-row settings-row--link coin-row"
              style={{ animationDelay: `${Math.min(index, 10) * 16}ms` }}
              aria-pressed={instId === selected}
              onClick={() => {
                ensureTicker(instId)
                onPick(instId)
                onClose()
              }}
            >
              <span className="settings-row-text">
                <span className={cn('settings-row-label', instId === selected && 'settings-row-label--emphasis')}>
                  {baseOf(instId)}
                </span>
                <span className="settings-row-hint num">{instId}</span>
              </span>
              <span className="settings-row-value num">
                {ticker ? fmtPrice(ticker.last) : '—'}
                {ticker ? (
                  <span className={cn('quote-change num', tone)}> {fmtPct(ticker.changePct)}</span>
                ) : null}
              </span>
              {instId === selected ? (
                <span className="settings-row-chev" aria-hidden="true">
                  <Check size={16} strokeWidth={2} />
                </span>
              ) : null}
            </button>
          )
        })}
        {visible.length === 0 ? (
          <div className="picker-empty">
            <p className="feed-empty-title">검색 결과가 없습니다</p>
            <p className="feed-empty-hint">심볼을 다시 확인해보세요</p>
          </div>
        ) : null}
        {rows.length > visible.length ? (
          <p className="sheet-hint">
            {rows.length}종 중 거래량 상위 {visible.length}종 표시 중 · 검색하면 나머지도 찾을 수 있어요
          </p>
        ) : null}
      </div>
    </Sheet>
  )
}
