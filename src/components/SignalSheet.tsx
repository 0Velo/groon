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
  if (!valid(entryNum)) error = '진입가를 입력해 주세요'
  else if (!valid(tpNum)) error = '목표가를 입력해 주세요'
  else if (side === 'long' ? tpNum <= entryNum : tpNum >= entryNum)
    error = side === 'long' ? '롱 목표가는 진입가보다 높아야 합니다' : '숏 목표가는 진입가보다 낮아야 합니다'
  else if (!valid(slNum)) error = '손절가를 입력해 주세요'
  else if (side === 'long' ? slNum >= entryNum : slNum <= entryNum)
    error = side === 'long' ? '롱 손절가는 진입가보다 낮아야 합니다' : '숏 손절가는 진입가보다 높아야 합니다'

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
      title="타점 공유"
      onClose={onClose}
      footer={
        <div className="sheet-footer-inner">
          <div className={cn('sheet-status', error && 'is-error')}>
            {error ? (
              <span>{error}</span>
            ) : (
              <span>
                손익비 <b className="num">{rr === null ? '—' : `1 : ${rr.toFixed(1)}`}</b>
                <span className="sheet-status-sep">·</span>
                {side === 'long' ? '롱' : '숏'} {leverage}x
              </span>
            )}
          </div>
          <button type="button" className="primary-btn" disabled={!!error} onClick={submit}>
            피드에 올리기
          </button>
        </div>
      }
    >
      <div className="sheet-section">
        <div className="chips chips--sheet" role="group" aria-label="종목">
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
            전체 종목
          </button>
        </div>
        <p className="sheet-hint num">
          {baseOf(instId)} 현재가 {price > 0 ? fmtPrice(price, precision) : '불러오는 중'} · OKX 무기한
        </p>
      </div>

      <div className="side-toggle" role="group" aria-label="포지션 방향">
        <button
          type="button"
          className={cn('side-btn long', side === 'long' && 'is-active')}
          aria-pressed={side === 'long'}
          onClick={() => chooseSide('long')}
        >
          롱
        </button>
        <button
          type="button"
          className={cn('side-btn short', side === 'short' && 'is-active')}
          aria-pressed={side === 'short'}
          onClick={() => chooseSide('short')}
        >
          숏
        </button>
      </div>

      <div className="field">
        <div className="field-head">
          <label className="field-label" htmlFor="signal-entry">
            진입가
          </label>
          <button type="button" className="field-action" onClick={fillLive}>
            현재가로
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
            목표가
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
            손절가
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
            목표 <b className="up-text">{fmtPct(tpPnl, 1)}</b>
          </span>
          <span className="sheet-status-sep">·</span>
          <span>
            손절 <b className="down-text">{fmtPct(slPnl, 1)}</b>
          </span>
          <span className="sheet-pnl-note">{leverage}x 기준</span>
        </p>
      ) : null}

      <div className="field">
        <div className="field-head">
          <span className="field-label">레버리지</span>
          <span className="field-value num">{leverage}x</span>
        </div>
        <input
          className="range"
          type="range"
          min={1}
          max={100}
          step={1}
          value={leverage}
          aria-label="레버리지"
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
          한 줄 메모
        </label>
        <input
          id="signal-note"
          className="field-input"
          autoComplete="off"
          maxLength={60}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="근거를 한 줄로 (선택)"
        />
      </div>

      <button type="button" className="bf-signal-entry" onClick={() => setBlofinOpen(true)} aria-label="블로핀 API 연동">
        <ShieldCheck size={15} strokeWidth={2.1} aria-hidden="true" />
        <span className="bf-signal-entry-text">
          <b>블로핀 API 연동</b>
          <em>실제 체결은 타점 카드에 <span>실체결 · BloFin</span> 배지가 붙어요</em>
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
