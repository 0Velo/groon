import { useEffect, useMemo, useState } from 'react'
import { Check, Search } from 'lucide-react'
import { useMarket } from '../hooks/useMarket'
import {
  ASSET_CLASS_LABEL,
  SYMBOLS,
  TRADITIONAL_SYMBOLS,
  assetClassOf,
  baseOf,
  displayNameOf,
  symbolMeta,
  type AssetClass,
} from '../lib/symbols'
import { cn, fmtPct, fmtPrice } from '../lib/format'
import { Sheet } from './Sheet'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { useI18n } from '../lib/i18n'

interface CoinPickerProps {
  open: boolean
  selected: string
  /** Stacking order; pass a higher layer when opened from another sheet. */
  layer?: number
  onClose: () => void
  onPick: (instId: string) => void
}

const MAX_ROWS = 100

type CategoryFilter = 'all' | AssetClass

const CATEGORY_FILTERS: { key: CategoryFilter; label: string }[] = [
  { key: 'all', label: '전체' },
  { key: 'crypto', label: ASSET_CLASS_LABEL.crypto },
  { key: 'stock', label: ASSET_CLASS_LABEL.stock },
  { key: 'macro', label: ASSET_CLASS_LABEL.macro },
]

/** v0.14.0 — Searchable picker over every OKX USDT perpetual: 코인 + 주식 + 원자재·지수. */
export function CoinPicker({ open, selected, layer = 60, onClose, onPick }: CoinPickerProps) {
  const { t } = useI18n()
  const { prices, instruments, ensureTicker, refreshSnapshot } = useMarket()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<CategoryFilter>('all')

  useEffect(() => {
    if (!open) return
    setQuery('')
    setCategory('all')
    refreshSnapshot()
  }, [open, refreshSnapshot])

  const counts = useMemo(() => {
    const out: Record<CategoryFilter, number> = { all: instruments.length, crypto: 0, stock: 0, macro: 0 }
    for (const instId of instruments) out[assetClassOf(instId)] += 1
    return out
  }, [instruments])

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase()
    // v0.14.0 — 코인 빠른 목록 + 전통자산 대표 종목(금·은·나스닥·엔비디아 …)을 카테고리 안 상단에 고정
    const popularRank = new Map([...SYMBOLS, ...TRADITIONAL_SYMBOLS].map((s, i) => [s.instId, i]))
    const volumeOf = (instId: string) => {
      const ticker = prices[instId]
      return ticker ? (ticker.volCcy24h ?? 0) * ticker.last : 0
    }
    const matches = (instId: string) => {
      if (category !== 'all' && assetClassOf(instId) !== category) return false
      if (!q) return true
      const meta = symbolMeta(instId)
      return (
        baseOf(instId).includes(q) ||
        instId.includes(q) ||
        (meta.nameKo ? meta.nameKo.toUpperCase().includes(q) : false)
      )
    }
    return instruments
      .filter(matches)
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
  }, [instruments, prices, query, selected, category])

  const visible = rows.slice(0, MAX_ROWS)

  return (
    <Sheet open={open} title={t('picker.title', { count: instruments.length })} onClose={onClose} layer={layer}>
      <div className="field">
        <input
          className="field-input"
          autoComplete="off"
          autoCapitalize="characters"
          placeholder={t('picker.searchPlaceholder')}
          aria-label={t('picker.searchAria')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      <div className="picker-cats" role="tablist" aria-label={t('picker.catsAria')}>
        {CATEGORY_FILTERS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={category === item.key}
            className={cn('picker-cat', category === item.key && 'is-active')}
            data-picker-cat={item.key}
            onClick={() => setCategory(item.key)}
          >
            {item.key === 'all' ? t('common.all') : t(`asset.${item.key}`)}
            <span className="picker-cat-count num">{counts[item.key]}</span>
          </button>
        ))}
      </div>

      <div>
        {visible.map((instId, index) => {
          const ticker = prices[instId]
          const tone = !ticker ? 'flat' : ticker.changePct > 0 ? 'up' : ticker.changePct < 0 ? 'down' : 'flat'
          const assetClass = assetClassOf(instId)
          const nameKo = displayNameOf(instId)
          const isCrypto = assetClass === 'crypto'
          return (
            <button
              key={instId}
              type="button"
              className="settings-row settings-row--link coin-row"
              data-coin-row={instId}
              data-coin-class={assetClass}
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
                  {!isCrypto && nameKo !== baseOf(instId) ? (
                    <span className="coin-row-name">{nameKo}</span>
                  ) : null}
                </span>
                <span className="settings-row-hint num">
                  {instId}
                  {!isCrypto ? (
                    <span className={cn('coin-row-class', `is-${assetClass}`)}>{t(`asset.${assetClass}`)}</span>
                  ) : null}
                </span>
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
          <EmptyState
            className="picker-empty"
            icon={<Search size={22} strokeWidth={EMPTY_ICON_STROKE} />}
            title={t('picker.noResults')}
            hint={t('picker.noResultsHint')}
            data-picker-empty
          />
        ) : null}
        {rows.length > visible.length ? (
          <p className="sheet-hint">
            {t('picker.showing', { total: rows.length, visible: visible.length })}
          </p>
        ) : null}
      </div>
    </Sheet>
  )
}
