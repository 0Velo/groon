import { useEffect, useMemo, useState } from 'react'
import { RotateCw, X } from 'lucide-react'
import targetIcon from '../assets/icons/target.png'
import type { SignalItem, TimeframeKey } from '../lib/types'
import { SYMBOLS, TIMEFRAMES, baseOf, fallbackPrice } from '../lib/symbols'
import { analyze } from '../lib/indicators'
import { useCandles } from '../hooks/useCandles'
import { useChartDrawings } from '../hooks/useChartDrawings'
import { useMarket } from '../hooks/useMarket'
import { marketKindLabel, usePredictionShortcut } from '../hooks/usePredictionShortcut'
import { cn, clamp, fmtPct, fmtPnl, fmtPrice, precisionFor } from '../lib/format'
import { pnlPct } from '../lib/signal'
import { CoinPicker } from './CoinPicker'
import { DrawingToolbar } from './DrawingToolbar'
import { LiveBadge } from './LiveBadge'
import { PriceChart } from './PriceChart'
import { Sheet } from './Sheet'

interface ChartScreenProps {
  instId: string
  timeframe: TimeframeKey
  visibleTimeframes: TimeframeKey[]
  signal: SignalItem | null
  hidden: boolean
  showEma: boolean
  showRsi: boolean
  showLevels: boolean
  onSymbol: (instId: string) => void
  onTimeframe: (timeframe: TimeframeKey) => void
  onClearSignal: () => void
  /** Opens SignalSheet pre-filled with the coin currently on screen. */
  onShareSignal?: () => void
  /** 예측 탭으로 — 이 코인에 열린 예측이 있을 때만 pill 이 뜬다. */
  onPredict?: () => void
}

export function ChartScreen({
  instId,
  timeframe,
  visibleTimeframes,
  signal,
  hidden,
  showEma,
  showRsi,
  showLevels,
  onSymbol,
  onTimeframe,
  onClearSignal,
  onShareSignal,
  onPredict,
}: ChartScreenProps) {
  const { prices, status, ensureTicker } = useMarket()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [tfOpen, setTfOpen] = useState(false)
  const prediction = usePredictionShortcut(instId)

  useEffect(() => {
    ensureTicker(instId)
  }, [instId, ensureTicker])
  const { candles, state, retry } = useCandles(instId, timeframe)
  const analysis = useMemo(() => analyze(candles), [candles])
  const draw = useChartDrawings(instId)

  // ESC is the keyboard way back to the default cursor mode.
  const { tool: drawTool, setTool: setDrawTool } = draw
  useEffect(() => {
    if (drawTool === 'move') return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawTool('move')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawTool, setDrawTool])

  const drawHint =
    drawTool === 'move'
      ? null
      : drawTool === 'hline'
        ? '탭해서 가로선'
        : drawTool === 'vline'
          ? '탭해서 세로선'
          : drawTool === 'text'
            ? '탭해서 메모'
            : drawTool === 'erase'
              ? '선을 탭해 삭제'
              : drawTool === 'longRR'
                ? '진입가 → 목표가'
                : drawTool === 'shortRR'
                  ? '진입가 → 목표가'
                  : '시작점 → 끝점'

  const ticker = prices[instId]
  const price = ticker?.last
  const precision = precisionFor(price ?? fallbackPrice(instId))

  const lastClose = candles.length ? candles[candles.length - 1].close : null
  const ema20Last = analysis.ema20.length ? analysis.ema20[analysis.ema20.length - 1].value : null
  const emaPosition = lastClose !== null && ema20Last !== null ? (lastClose >= ema20Last ? '위' : '아래') : null
  const levelText = analysis.levels
    ? `24h ${fmtPrice(analysis.levels.low, precision)} – ${fmtPrice(analysis.levels.high, precision)}`
    : '24h 범위 계산 중'
  const subText = [emaPosition ? `EMA20 ${emaPosition}` : null, levelText].filter(Boolean).join(' · ')

  const changeTone = !ticker ? 'flat' : ticker.changePct > 0 ? 'up' : ticker.changePct < 0 ? 'down' : 'flat'

  // 24h low–high rail with the live price as a dot (same source as the legend).
  const low24 = ticker?.low24h ?? analysis.levels?.low
  const high24 = ticker?.high24h ?? analysis.levels?.high
  const rangePos =
    price !== undefined && low24 !== undefined && high24 !== undefined && high24 > low24
      ? clamp(((price - low24) / (high24 - low24)) * 100, 0, 100)
      : null
  const openSignal = signal && signal.status !== 'closed' ? signal : null
  const signalPnl = openSignal ? pnlPct(openSignal, price) : null
  const tfLabel = TIMEFRAMES.find((t) => t.key === timeframe)?.label ?? timeframe

  return (
    <section className={cn('pane chart-pane', hidden && 'is-hidden')} aria-hidden={hidden || undefined}>
      <header className="chart-head">
        <div className="chips" role="group" aria-label="종목 선택">
          {SYMBOLS.some((symbol) => symbol.instId === instId) ? null : (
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
              onClick={() => onSymbol(symbol.instId)}
            >
              {symbol.base}
            </button>
          ))}
          <button type="button" className="chip" onClick={() => setPickerOpen(true)}>
            전체 코인
          </button>
        </div>

        <div className="quote-row">
          <div className="quote">
            <span className="quote-price num">{price === undefined ? '—' : fmtPrice(price, precision)}</span>
            <span className={cn('quote-change num', changeTone)}>{ticker ? fmtPct(ticker.changePct) : '—'}</span>
          </div>
          {onShareSignal ? (
            <button
              type="button"
              className="chart-share-btn"
              onClick={onShareSignal}
              aria-label={`${baseOf(instId)} 타점 공유`}
            >
              <img className="share-icon" src={targetIcon} alt="" aria-hidden="true" width={15} height={15} draggable={false} />
              타점 공유
            </button>
          ) : null}
        </div>
        {prediction && onPredict ? (
          <div className="chart-predict-row">
            <button
              type="button"
              className="chart-predict-pill"
              onClick={onPredict}
              aria-label={
                prediction.count > 1
                  ? `${baseOf(instId)} 예측 ${prediction.count}개 보기`
                  : `${baseOf(instId)} ${marketKindLabel(prediction.kind)} 보기`
              }
            >
              <span className="chart-predict-dot" aria-hidden="true" />
              {prediction.count > 1
                ? `예측 ${prediction.count}개 보기`
                : `${marketKindLabel(prediction.kind)} 보기`}
              <span className="chart-predict-arrow" aria-hidden="true">
                →
              </span>
            </button>
          </div>
        ) : null}
        {rangePos !== null && low24 !== undefined && high24 !== undefined ? (
          <div
            className="range24"
            role="img"
            aria-label={`24시간 범위 ${fmtPrice(low24, precision)} ~ ${fmtPrice(high24, precision)}, 현재 ${fmtPrice(price ?? 0, precision)}`}
          >
            <span className="range24-end num">{fmtPrice(low24, precision)}</span>
            <span className="range24-track">
              <span className="range24-fill" style={{ width: `${rangePos}%` }} />
              <span className={cn('range24-dot', changeTone)} style={{ left: `${rangePos}%` }} />
            </span>
            <span className="range24-end num">{fmtPrice(high24, precision)}</span>
          </div>
        ) : null}
        <div className="tf-row">
          <div className="tf-bar" role="tablist" aria-label="타임프레임">
            {TIMEFRAMES.filter((item) => visibleTimeframes.includes(item.key)).map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={item.key === timeframe}
                className={cn('tf-chip', item.key === timeframe && 'is-active')}
                onClick={() => onTimeframe(item.key)}
              >
                {item.label}
              </button>
            ))}
            {!visibleTimeframes.includes(timeframe) ? (
              <button type="button" className="tf-chip is-active" aria-selected="true">
                {tfLabel}
              </button>
            ) : null}
            <button type="button" className="tf-chip tf-chip--more" onClick={() => setTfOpen(true)}>
              전체
            </button>
          </div>
        </div>

        <div className="summary">
          <p className="summary-main">
            <span className={cn('trend-dot', analysis.trend)} aria-hidden="true" />
            {state === 'ready'
              ? analysis.summary
              : state === 'loading'
                ? '시세 불러오는 중'
                : '시세를 불러오지 못했습니다'}
          </p>
          <p className="summary-sub num">{state === 'ready' ? subText : 'OKX 무기한 실시간 시세'}</p>
        </div>

        {openSignal ? (
          <div className="signal-banner">
            <div className="signal-banner-row">
              <span className={cn('side-pill', openSignal.side)}>{openSignal.side === 'long' ? '롱' : '숏'}</span>
              <span className="signal-banner-title">
                <b className="sig-symbol">{baseOf(openSignal.instId)}</b>
                <span className="num"> {openSignal.leverage}x · 진입 {fmtPrice(openSignal.entry, precision)}</span>
              </span>
              <span className={cn('signal-banner-pnl num', signalPnl === null ? 'flat' : signalPnl > 0 ? 'up' : signalPnl < 0 ? 'down' : 'flat')}>
                {fmtPnl(signalPnl)}
              </span>
              <button type="button" className="icon-btn icon-btn--sm" onClick={onClearSignal} aria-label="타점 닫기">
                <X size={15} strokeWidth={2} />
              </button>
            </div>
            <div className="signal-banner-sub num">
              목표 {fmtPrice(openSignal.tp, precision)} · 손절 {fmtPrice(openSignal.sl, precision)}
            </div>
          </div>
        ) : null}
      </header>

      <div className="chart-body">
        {state !== 'error' ? (
          <DrawingToolbar
            tool={draw.tool}
            canUndo={draw.canUndo}
            hasDrawings={draw.drawings.length > 0}
            hint={drawHint}
            onTool={draw.setTool}
            onUndo={draw.undo}
            onClear={draw.clearAll}
          />
        ) : null}
        <div className="legend">
          {showEma ? (
            <>
              <span className="legend-item">
                <i className="legend-dot ema20" />
                EMA20
              </span>
              <span className="legend-item">
                <i className="legend-dot ema200" />
                EMA200
              </span>
            </>
          ) : null}
          {showRsi ? (
            <span className="legend-item">
              <i className="legend-dot rsi" />
              RSI 14
            </span>
          ) : null}
          {showLevels ? (
            <span className="legend-item">
              <i className="legend-dash" />
              24h 고점·저점
            </span>
          ) : null}
        </div>

        <div className="chart-area">
          {state !== 'error' && !hidden ? (
            <PriceChart
              candles={candles}
              analysis={analysis}
              instId={instId}
              timeframe={timeframe}
              signal={openSignal}
              showEma={showEma}
              showRsi={showRsi}
              showLevels={showLevels}
              tool={draw.tool}
              drawings={draw.drawings}
              livePrice={price}
              liveTs={ticker?.ts}
              onAddDrawing={draw.addDrawing}
              onEraseDrawing={draw.eraseDrawing}
              onEditDrawing={draw.editDrawing}
              onBeginEdit={draw.beginEdit}
            />
          ) : null}
          {state === 'loading' ? (
            <div className="chart-notice chart-skeleton" aria-label="시세 불러오는 중">
              <span className="skeleton-line skeleton-line--wide" />
              <span className="skeleton-line" />
              <span className="skeleton-line skeleton-line--short" />
            </div>
          ) : null}
          {state === 'error' ? (
            <div className="chart-notice chart-notice--error">
              <p>시세를 불러오지 못했습니다</p>
              <button type="button" className="ghost-btn" onClick={retry}>
                <RotateCw size={14} strokeWidth={2} />
                다시 시도
              </button>
            </div>
          ) : null}
        </div>

        <div className="chart-foot">
          <span className="chart-source">OKX 무기한 · {tfLabel}</span>
          <LiveBadge status={status} />
        </div>
      </div>
      <Sheet open={tfOpen} title="타임프레임" onClose={() => setTfOpen(false)}>
        <div className="tf-grid">
          {TIMEFRAMES.map((item) => (
            <button
              key={item.key}
              type="button"
              className={cn('tf-grid-item', item.key === timeframe && 'is-active')}
              aria-pressed={item.key === timeframe}
              onClick={() => { onTimeframe(item.key); setTfOpen(false) }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <p className="sheet-hint">차트에 보일 타임프레임은 설정에서 3~8개까지 고를 수 있어요.</p>
      </Sheet>
      <CoinPicker open={pickerOpen} selected={instId} onClose={() => setPickerOpen(false)} onPick={onSymbol} />
    </section>
  )
}
