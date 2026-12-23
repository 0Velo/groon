import { useEffect, useRef, useState } from 'react'
import { ChevronRight, ShieldCheck } from 'lucide-react'
import type { Side, Ticker } from '../lib/types'
import { SYMBOLS, TRADITIONAL_QUICK, baseOf, fallbackPrice } from '../lib/symbols'
import { cn, fmtInput, fmtPct, fmtPrice, precisionFor, roundTo } from '../lib/format'
import { defaultTpSl, riskReward } from '../lib/signal'
import type { SignalDraft } from '../hooks/useFeed'
import { fetchTicker } from '../lib/okx'
import { CoinPicker } from './CoinPicker'
import { Sheet } from './Sheet'
import { BloFinConnectSheet } from './BloFinConnectSheet'
import { useI18n } from '../lib/i18n'

interface SignalSheetProps {
  open: boolean
  initialInstId: string
  /** `/타점` 명령 누락 시 프리필 — 방향·레버리지 (없으면 롱·10x). */
  initialSide?: Side
  initialLeverage?: number
  /** 같은 instId 로 다시 열어도 프리필을 적용하도록 올리는 키. */
  prefillKey?: number
  prices: Record<string, Ticker>
  onClose: () => void
  onSubmit: (draft: SignalDraft) => void
  /** 로그인 여부 — 블로핀 API 연동 시트 진입용 (v0.10.1). */
  authed?: boolean
  onRequireLogin?: () => void
}

const LEV_PRESETS = [1, 5, 10, 20, 50, 100]

function livePrice(prices: Record<string, Ticker>, instId: string): number {
  return prices[instId]?.last ?? fallbackPrice(instId)
}

export function SignalSheet({ open, initialInstId, initialSide, initialLeverage, prefillKey = 0, prices, onClose, onSubmit, authed = false, onRequireLogin }: SignalSheetProps) {
  const { t, lang } = useI18n()
  const [instId, setInstId] = useState(initialInstId)
  const [side, setSide] = useState<Side>('long')
  const [entry, setEntry] = useState('')
  const [tp, setTp] = useState('')
  const [sl, setSl] = useState('')
  const [leverage, setLeverage] = useState(10)
  const [note, setNote] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [blofinOpen, setBlofinOpen] = useState(false)

  const pricesRef = useRef(prices)
  pricesRef.current = prices

  const applyPrice = (nextInstId: string, nextSide: Side) => {
    const price = livePrice(pricesRef.current, nextInstId)
    const precision = precisionFor(price)
    const entryNum = roundTo(price, precision)
    const defaults = defaultTpSl(entryNum, nextSide, precision)
    setEntry(fmtInput(entryNum, precision))
    setTp(fmtInput(defaults.tp, precision))
    setSl(fmtInput(defaults.sl, precision))
  }

  useEffect(() => {
    if (!open) return
    const startSide: Side = initialSide ?? 'long'
    const startLev = Math.max(1, Math.min(100, Math.round(initialLeverage ?? 10)))
    setInstId(initialInstId)
    setSide(startSide)
    setLeverage(startLev)
    setNote('')
    applyPrice(initialInstId, startSide)
    // The live ticker updates constantly; the form is filled once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialInstId, initialSide, initialLeverage, prefillKey])

  const chooseSymbol = (next: string) => {
    setInstId(next)
    if (pricesRef.current[next]?.last || fallbackPrice(next) > 0) {
      applyPrice(next, side)
      return
    }
    // Coin outside the popular list with no snapshot yet: fetch its price.
    setEntry('')
    setTp('')
    setSl('')
    fetchTicker(next)
      .then((ticker) => {
        if (!ticker) return
        pricesRef.current = { ...pricesRef.current, [next]: ticker }
        applyPrice(next, side)
      })
      .catch(() => {
        /* entry stays empty; user can type a price or tap 현재가로 */
      })
  }

  const chooseSide = (next: Side) => {
    setSide(next)
    const entryNum = Number(entry)
    if (!isFinite(entryNum) || entryNum <= 0) return
    const precision = precisionFor(entryNum)
    const defaults = defaultTpSl(entryNum, next, precision)
    setTp(fmtInput(defaults.tp, precision))
    setSl(fmtInput(defaults.sl, precision))
  }

  const fillLive = () => {
    if (pricesRef.current[instId]?.last || fallbackPrice(instId) > 0) {
      applyPrice(instId, side)
      return
    }
    fetchTicker(instId)
      .then((ticker) => {
        if (!ticker) return
        pricesRef.current = { ...pricesRef.current, [instId]: ticker }
        applyPrice(instId, side)
      })
      .catch(() => {})
  }

  const entryNum = Number(entry)
  const tpNum = Number(tp)
  const slNum = Number(sl)
  const valid = (value: number) => isFinite(value) && value > 0

  let error: string | null = null
  if (!valid(entryNum)) error = t('sigsheet.errEntry')
  else if (!valid(tpNum)) error = t('sigsheet.errTp')
  else if (side === 'long' ? tpNum <= entryNum : tpNum >= entryNum)
    error = side === 'long' ? t('sigsheet.errTpLong') : t('sigsheet.errTpShort')
  else if (!valid(slNum)) error = t('sigsheet.errSl')
  else if (side === 'long' ? slNum >= entryNum : slNum <= entryNum)
    error = side === 'long' ? t('sigsheet.errSlLong') : t('sigsheet.errSlShort')

  const rr = error ? null : riskReward(entryNum, tpNum, slNum)

  // Same math as the card's live P/L: price move × direction × leverage.
  // Shown only while entry/TP/SL form a valid signal, and live with the slider.
  const direction = side === 'long' ? 1 : -1
  const moveTo = (target: number) => ((target - entryNum) / entryNum) * 100 * direction * leverage
  const tpPnl = error ? null : moveTo(tpNum)
  const slPnl = error ? null : moveTo(slNum)

  const submit = () => {
    if (error) return
    onSubmit({
      instId,
      side,
      entry: entryNum,
      tp: tpNum,
      sl: slNum,
      leverage,
      note: note.trim().slice(0, 60),
    })
    onClose()
  }

  const price = livePrice(prices, instId)
  const precision = precisionFor(price)

  return (
    <Sheet
      open={open}
      title={t('sigsheet.title')}
      onClose={onClose}
      footer={
        <div className="sheet-footer-inner">
          <div className={cn('sheet-status', error && 'is-error')}>
            {error ? (
              <span>{error}</span>
            ) : (
              <span>
                {t('sigsheet.rr')} <b className="num">{rr === null ? '—' : `1 : ${rr.toFixed(1)}`}</b>
                <span className="sheet-status-sep">·</span>
                {side === 'long' ? t('common.long') : t('common.short')} {leverage}x
              </span>
            )}
          </div>
          <button type="button" className="primary-btn" disabled={!!error} onClick={submit}>
            {t('sigsheet.post')}
          </button>
        </div>
      }
    >
      <div className="sheet-section">
        <div className="chips chips--sheet" role="group" aria-label={t('sigsheet.symbolsAria')}>
          {SYMBOLS.some((symbol) => symbol.instId === instId) || TRADITIONAL_QUICK.some((symbol) => symbol.instId === instId) ? null : (
            <button type="button" className="chip is-active" aria-pressed="true">
              {baseOf(instId)}
            </button>
          )}
          {SYMBOLS.map((symbol) => (
            <button
              key={symbol.instId}
              type="button"
              className={cn('chip', symbol.instId === instId && 'is-active')}
              aria-pressed={symbol.instId === instId}
              onClick={() => chooseSymbol(symbol.instId)}
            >
              {symbol.base}
            </button>
          ))}
          {TRADITIONAL_QUICK.map((symbol) => (
            <button
              key={symbol.instId}
              type="button"
              className={cn('chip', symbol.instId === instId && 'is-active')}
              aria-pressed={symbol.instId === instId}
              onClick={() => chooseSymbol(symbol.instId)}
            >
              {symbol.nameKo ?? symbol.base}
            </button>
          ))}
          <button type="button" className="chip" onClick={() => setPickerOpen(true)}>
            {t('chart.allSymbols')}
          </button>
        </div>
        <p className="sheet-hint num">
          {t('sigsheet.currentPrice', { base: baseOf(instId), price: price > 0 ? fmtPrice(price, precision) : t('sigsheet.loading') })}
        </p>
      </div>

      <div className="side-toggle" role="group" aria-label={t('sigsheet.sideAria')}>
        <button
          type="button"
          className={cn('side-btn long', side === 'long' && 'is-active')}
          aria-pressed={side === 'long'}
          onClick={() => chooseSide('long')}
        >
          {t('common.long')}
        </button>
        <button
          type="button"
          className={cn('side-btn short', side === 'short' && 'is-active')}
          aria-pressed={side === 'short'}
          onClick={() => chooseSide('short')}
        >
          {t('common.short')}
        </button>
      </div>

      <div className="field">
        <div className="field-head">
          <label className="field-label" htmlFor="signal-entry">
            {t('sigsheet.entry')}
          </label>
          <button type="button" className="field-action" onClick={fillLive}>
            {t('sigsheet.useLive')}
          </button>
        </div>
        <input
          id="signal-entry"
          className="field-input num"
          inputMode="decimal"
          autoComplete="off"
          value={entry}
          onChange={(event) => setEntry(event.target.value)}
          placeholder="0"
        />
      </div>

      <div className="field-row">
        <div className="field">
          <label className="field-label" htmlFor="signal-tp">
            {t('sigsheet.tp')}
          </label>
          <input
            id="signal-tp"
            className="field-input num up-text"
            inputMode="decimal"
            autoComplete="off"
            value={tp}
            onChange={(event) => setTp(event.target.value)}
            placeholder="0"
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="signal-sl">
            {t('sigsheet.sl')}
          </label>
          <input
            id="signal-sl"
            className="field-input num down-text"
            inputMode="decimal"
            autoComplete="off"
            value={sl}
            onChange={(event) => setSl(event.target.value)}
            placeholder="0"
          />
        </div>
      </div>

      {tpPnl !== null && slPnl !== null ? (
        <p className="sheet-pnl num">
          <span>
            {t('sigsheet.tpShort')} <b className="up-text">{fmtPct(tpPnl, 1)}</b>
          </span>
          <span className="sheet-status-sep">·</span>
          <span>
            {t('sigsheet.slShort')} <b className="down-text">{fmtPct(slPnl, 1)}</b>
          </span>
          <span className="sheet-pnl-note">{t('sigsheet.basis', { leverage })}</span>
        </p>
      ) : null}

      <div className="field">
        <div className="field-head">
          <span className="field-label">{t('sigsheet.leverage')}</span>
          <span className="field-value num">{leverage}x</span>
        </div>
        <input
          className="range"
          type="range"
          min={1}
          max={100}
          step={1}
          value={leverage}
          aria-label={t('sigsheet.leverage')}
          style={{ ['--fill' as string]: `${((leverage - 1) / 99) * 100}%` }}
          onChange={(event) => setLeverage(Number(event.target.value))}
        />
        <div className="presets">
          {LEV_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={cn('chip chip--sm', leverage === preset && 'is-active')}
              onClick={() => setLeverage(preset)}
            >
              {preset}x
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <label className="field-label" htmlFor="signal-note">
          {t('sigsheet.note')}
        </label>
        <input
          id="signal-note"
          className="field-input"
          autoComplete="off"
          maxLength={60}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={t('sigsheet.notePlaceholder')}
        />
      </div>

      <button type="button" className="bf-signal-entry" onClick={() => setBlofinOpen(true)} aria-label={t('sigsheet.blofin')}>
        <ShieldCheck size={15} strokeWidth={2.1} aria-hidden="true" />
        <span className="bf-signal-entry-text">
          <b>{t('sigsheet.blofin')}</b>
          <em>
            {lang === 'ko' ? (
              <>실제 체결은 타점 카드에 <span>실체결 · BloFin</span> 배지가 붙어요</>
            ) : (
              t('sigsheet.blofinNote')
            )}
          </em>
        </span>
        <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
      </button>

      <CoinPicker
        open={pickerOpen}
        selected={instId}
        layer={70}
        onClose={() => setPickerOpen(false)}
        onPick={chooseSymbol}
      />
      <BloFinConnectSheet
        open={blofinOpen}
        onClose={() => setBlofinOpen(false)}
        authed={authed}
        onRequireLogin={onRequireLogin}
        layer={90}
      />
    </Sheet>
  )
}
