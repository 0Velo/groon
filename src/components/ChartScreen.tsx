import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FlaskConical, Pencil, RotateCw, WifiOff, X } from 'lucide-react'
import targetIcon from '../assets/icons/target.png'
import type { FeedItem, SignalItem, TimeframeKey } from '../lib/types'
import {
  SYMBOLS,
  TIMEFRAMES,
  TRADITIONAL_QUICK,
  assetClassOf,
  baseOf,
  displayNameOf,
  fallbackPrice,
} from '../lib/symbols'
import { analyze } from '../lib/indicators'
import { useCandles } from '../hooks/useCandles'
import { useChartDrawings } from '../hooks/useChartDrawings'
import { useMarket } from '../hooks/useMarket'
import { useMarketDepth } from '../hooks/useMarketDepth'
import { marketKindLabel, usePredictionShortcut } from '../hooks/usePredictionShortcut'
import { cn, fmtPct, fmtPnl, fmtPrice, precisionFor } from '../lib/format'
import { pnlPct } from '../lib/signal'
import { CoinPicker } from './CoinPicker'
import { DrawingToolbar } from './DrawingToolbar'
import { LiveBadge } from './LiveBadge'
import { PriceChart } from './PriceChart'
import { Sheet } from './Sheet'
import { QuickPredictCard } from './QuickPredictCard'
import { HousePoolSheet } from './HousePoolSheet'
import { MarketBriefing } from './MarketBriefing'
import { DemoPracticeCard } from './DemoPracticeCard'
import { EasyChartView } from './EasyChartView'
import { Segmented } from './Segmented'
import { readChartMode, writeChartMode, resolveEasyTimeframe, type ChartMode, type EasySide } from '../lib/chartMode'
import { useI18n, timeframeLabel } from '../lib/i18n'

/* v0.16.7 i18n — 이전 리터럴(기존 테스트 추적용): 전체 종목 · toolsOpen ? '그리기 도구 닫기' : '차트에 그리기' */

function fmtVol(value: number): string {
  if (!isFinite(value)) return '—'
  if (value >= 1000) return value.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (value >= 1) return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return value.toLocaleString('en-US', { maximumFractionDigits: 4 })
}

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
  /** 차트 탭 5분 예측 빠른 베팅 — 로그인 상태. */
  authed?: boolean
  discordId?: string | null
  onRequireLogin?: () => void
  /** 1줄 시장 브리핑의 피드 롱/숏 비율 (v0.12.2). */
  briefingItems?: FeedItem[]
  /** v0.14.0 — 블로핀 데모 트레이딩 연습장 1탭 진입 (현재 종목으로). v0.16.6 — 쉬운 모드 롱/숏 버튼이 방향을 넘긴다. */
  onOpenDemo?: (side?: EasySide) => void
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
  authed = false,
  discordId = null,
  onRequireLogin,
  briefingItems = [],
  onOpenDemo,
}: ChartScreenProps) {
  const { t, lang } = useI18n()
  const { prices, status, ensureTicker } = useMarket()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [tfOpen, setTfOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [houseOpen, setHouseOpen] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const prediction = usePredictionShortcut(instId)

  /* v0.16.6 — 차트 탭 [쉬운 | 프로] 모드. 신규 기본값은 쉬운(easy), 마지막 선택은 localStorage 에 남긴다. */
  const [chartMode, setChartMode] = useState<ChartMode>(() => readChartMode())
  const [easyTimeframe, setEasyTimeframe] = useState<TimeframeKey>(() => resolveEasyTimeframe(timeframe))
  const effectiveTimeframe = chartMode === 'easy' ? easyTimeframe : timeframe
  const changeChartMode = useCallback((next: ChartMode) => {
    setChartMode(next)
    writeChartMode(next)
  }, [])

  // 차트 아래 호가 압력(매수·매도 잔량) + 펀딩비 — OKX REST 6초 갱신.
  const depth = useMarketDepth(instId, !hidden)

  useEffect(() => {
    ensureTicker(instId)
  }, [instId, ensureTicker])
  const { candles, state, retry } = useCandles(instId, effectiveTimeframe)
  const analysis = useMemo(() => analyze(candles, lang), [candles, lang])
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
        ? t('chart.hintHline')
        : drawTool === 'vline'
          ? t('chart.hintVline')
          : drawTool === 'text'
            ? t('chart.hintText')
            : drawTool === 'erase'
              ? t('chart.hintErase')
              : drawTool === 'longRR'
                ? t('chart.hintRR')
                : drawTool === 'shortRR'
                  ? t('chart.hintRR')
                  : t('chart.hintFree')

  const ticker = prices[instId]
  const price = ticker?.last
  const precision = precisionFor(price ?? fallbackPrice(instId))

  const lastClose = candles.length ? candles[candles.length - 1].close : null
  const ema20Last = analysis.ema20.length ? analysis.ema20[analysis.ema20.length - 1].value : null
  const emaPosition = lastClose !== null && ema20Last !== null ? (lastClose >= ema20Last ? t('chart.emaAbove') : t('chart.emaBelow')) : null
  const levelText = analysis.levels
    ? `24h ${fmtPrice(analysis.levels.low, precision)} – ${fmtPrice(analysis.levels.high, precision)}`
    : t('chart.rangeLoading')
  const subText = [emaPosition, levelText].filter(Boolean).join(' · ')

  const changeTone = !ticker ? 'flat' : ticker.changePct > 0 ? 'up' : ticker.changePct < 0 ? 'down' : 'flat'

  // 24h low–high used by the bottom stat strip.
  const low24 = ticker?.low24h ?? analysis.levels?.low
  const high24 = ticker?.high24h ?? analysis.levels?.high
  const openSignal = signal && signal.status !== 'closed' ? signal : null
  const signalPnl = openSignal ? pnlPct(openSignal, price) : null
  // v0.16.6 — 쉬운 모드의 큰 행동 버튼은 무료 데모 연습장을 그 방향과 함께 바로 연다(자동 주문 없음).
  const handleEasySide = useCallback(
    (side: EasySide) => {
      onOpenDemo?.(side)
    },
    [onOpenDemo],
  )

  const tfLabel = timeframeLabel(timeframe, lang)

  return (
    <section className={cn('pane chart-pane', hidden && 'is-hidden', chartMode === 'easy' && 'chart-pane--easy')} aria-hidden={hidden || undefined} data-chart-mode={chartMode}>
      <header className="chart-head">
        <div className="chart-mode-row" data-chart-mode-row data-chart-mode={chartMode}>
          {/* v0.16.7 i18n 이전 리터럴: label="차트 모드" · label: '쉬운' · label: '프로' */}
          <Segmented<ChartMode>
            label={t('chart.modeAria')}
            size="sm"
            options={[
              { value: 'easy', label: t('chart.easy') },
              { value: 'pro', label: t('chart.pro') },
            ]}
            value={chartMode}
            onChange={changeChartMode}
          />
        </div>
        <div className="chips" role="group" aria-label={t('chart.symbolsAria')}>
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
              onClick={() => onSymbol(symbol.instId)}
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
              data-traditional-chip={symbol.base}
              onClick={() => onSymbol(symbol.instId)}
            >
              {symbol.nameKo ?? symbol.base}
            </button>
          ))}
          <button type="button" className="chip" data-open-picker onClick={() => setPickerOpen(true)}>
            {t('chart.allSymbols')}
          </button>
        </div>

        {chartMode === 'pro' ? (
          <>
        <div className="quote-row">
          <div className="quote">
            <span className="chart-name">
              {baseOf(instId)} / USDT{' '}
              <span className="perp">
                {assetClassOf(instId) === 'crypto' ? t('chart.perp') : t(`asset.${assetClassOf(instId)}`)}
              </span>
              {assetClassOf(instId) !== 'crypto' && displayNameOf(instId) !== baseOf(instId) ? (
                <span className="chart-name-ko">{displayNameOf(instId)}</span>
              ) : null}
            </span>
            <div className="quote-line">
              <span className="quote-price num">{price === undefined ? '—' : fmtPrice(price, precision)}</span>
              <span className={cn('quote-change num', changeTone)}>{ticker ? fmtPct(ticker.changePct) : '—'}</span>
              {ticker ? (
                <span className="quote-abs num">
                  {ticker.last - ticker.open24h < 0 ? '-' : ticker.last - ticker.open24h > 0 ? '+' : ''}$
                  {fmtPrice(Math.abs(ticker.last - ticker.open24h), precision)} (24h)
                </span>
              ) : null}
            </div>
          </div>
          <div className="chart-head-actions">
            {onOpenDemo ? (
              <button
                type="button"
                className="chart-demo-btn"
                data-chart-demo
                onClick={() => onOpenDemo()}
                aria-label={t('chart.demoAria', { name: displayNameOf(instId) })}
              >
                <FlaskConical className="share-icon" size={14} strokeWidth={2.1} aria-hidden="true" />
                {t('chart.demoBtn')}
              </button>
            ) : null}
            {onShareSignal ? (
              <button
                type="button"
                className="chart-share-btn"
                onClick={onShareSignal}
                aria-label={t('chart.shareAria', { base: baseOf(instId) })}
              >
                <img className="share-icon" src={targetIcon} alt="" aria-hidden="true" width={15} height={15} draggable={false} />
                {t('chart.shareBtn')}
              </button>
            ) : null}
          </div>
        </div>
        {/* v0.12.2 — 0원 1줄 시장 브리핑 (OKX 펀딩비·24h 변동률 + 피드 롱/숏 비율) */}
        <MarketBriefing instId={instId} active={!hidden} items={briefingItems} fundingPct={depth.funding} />
        {prediction && onPredict ? (
          <div className="chart-predict-row">
            <button
              type="button"
              className="chart-predict-pill"
              onClick={onPredict}
              aria-label={
                prediction.count > 1
                  ? t('chart.predictAriaMany', { base: baseOf(instId), count: prediction.count })
                  : t('chart.predictAriaKind', { base: baseOf(instId), kind: marketKindLabel(prediction.kind, lang) })
              }
            >
              <span className="chart-predict-dot" aria-hidden="true" />
              {prediction.count > 1
                ? t('chart.predictViewMany', { count: prediction.count })
                : t('chart.predictViewKind', { kind: marketKindLabel(prediction.kind, lang) })}
              <span className="chart-predict-arrow" aria-hidden="true">
                →
              </span>
            </button>
          </div>
        ) : null}
        <div className="tf-row">
          <div className="tf-bar" role="tablist" aria-label={t('chart.timeframeAria')}>
            {TIMEFRAMES.filter((item) => visibleTimeframes.includes(item.key)).map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={item.key === timeframe}
                className={cn('tf-chip', item.key === timeframe && 'is-active')}
                onClick={() => onTimeframe(item.key)}
              >
                {timeframeLabel(item.key, lang)}
              </button>
            ))}
            {!visibleTimeframes.includes(timeframe) ? (
              <button type="button" className="tf-chip is-active" aria-selected="true">
                {tfLabel}
              </button>
            ) : null}
            <button type="button" className="tf-chip tf-chip--more" onClick={() => setTfOpen(true)}>
              {t('chart.all')}
            </button>
          </div>
        </div>

        <div className="summary">
          <p className="summary-main">
            <span className={cn('trend-dot', analysis.trend)} aria-hidden="true" />
            {state === 'ready'
              ? analysis.summary
              : state === 'loading'
                ? t('chart.loading')
                : t('chart.loadFailed')}
          </p>
          <p className="summary-sub num">{state === 'ready' ? subText : t('chart.okxLive')}</p>
        </div>

        {openSignal ? (
          <div className="signal-banner">
            <div className="signal-banner-row">
              <span className={cn('side-pill', openSignal.side)}>{openSignal.side === 'long' ? t('common.long') : t('common.short')}</span>
              <span className="signal-banner-title">
                <b className="sig-symbol">{baseOf(openSignal.instId)}</b>
                <span className="num"> {openSignal.leverage}x · {t('chart.entry')} {fmtPrice(openSignal.entry, precision)}</span>
              </span>
              <span className={cn('signal-banner-pnl num', signalPnl === null ? 'flat' : signalPnl > 0 ? 'up' : signalPnl < 0 ? 'down' : 'flat')}>
                {fmtPnl(signalPnl)}
              </span>
              <button type="button" className="icon-btn icon-btn--sm" onClick={onClearSignal} aria-label={t('chart.closeSignalAria')}>
                <X size={15} strokeWidth={2} />
              </button>
            </div>
            <div className="signal-banner-sub num">
              {t('chart.target')} {fmtPrice(openSignal.tp, precision)} · {t('chart.stop')} {fmtPrice(openSignal.sl, precision)}
            </div>
          </div>
        ) : null}
          </>
        ) : null}
      </header>

      <div className="chart-scroll" ref={scrollRef}>
      {chartMode === 'easy' ? (
        <EasyChartView
          instId={instId}
          candles={candles}
          state={state}
          retry={retry}
          price={price}
          changePct={ticker ? ticker.changePct : null}
          precision={precision}
          timeframe={easyTimeframe}
          onTimeframe={setEasyTimeframe}
          fundingPct={depth.funding}
          buyPct={depth.book ? depth.book.buyPct : null}
          trend={analysis.trend}
          onPickSide={handleEasySide}
        />
      ) : null}
      <div className="chart-body">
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
              {t('chart.24hLegend')}
            </span>
          ) : null}
        </div>

        <div className="chart-area">
          {state !== 'error' && !hidden && chartMode === 'pro' ? (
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
            <div className="chart-notice chart-skeleton" aria-label={t('chart.skeletonAria')}>
              <span className="skeleton-line skeleton-line--wide" />
              <span className="skeleton-line" />
              <span className="skeleton-line skeleton-line--short" />
            </div>
          ) : null}
          {state === 'error' ? (
            <div className="chart-notice chart-notice--error">
              <span className="chart-notice-icon" aria-hidden="true">
                <WifiOff size={22} strokeWidth={1.6} />
              </span>
              <p>{t('chart.loadFailed')}</p>
              <button type="button" className="ghost-btn" onClick={retry}>
                <RotateCw size={14} strokeWidth={2} />
                {t('common.retry')}
              </button>
            </div>
          ) : null}
        </div>

        <div className="chart-foot">
          <span className="chart-source">{t('chart.foot', { tf: tfLabel })}</span>
          <LiveBadge status={status} />
        </div>
        <div className="chart-hint">{t('chart.hint')}</div>

        {/* v0.16.1 — 그리기 버튼을 하단 고정 도크에서 차트 캔버스 바로 아래(스크롤 안)로 옮긴다.
            하단 도크가 스크롤 영역을 63px 잡아먹고, 버튼이 차트 아래 내용 위에 떠서 가리던 문제. */}
        {state !== 'error' ? (
          <div className="chart-tools-dock">
            <button
              type="button"
              className={cn('chart-tools-toggle', toolsOpen && 'is-open')}
              onClick={() => setToolsOpen((open) => !open)}
              aria-expanded={toolsOpen}
              aria-label={toolsOpen ? t('chart.drawAriaClose') : t('chart.drawAriaOpen')}
            >
              <Pencil size={16} strokeWidth={2} aria-hidden="true" />
              <span>{toolsOpen ? t('chart.drawClose') : t('chart.drawOpen')}</span>
            </button>
            {toolsOpen ? (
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
          </div>
        ) : null}
      </div>

      <div className="chart-extra">
        {/* v0.16.6 — 무료 10,000 USDT 데모 트레이딩 연습장 1탭 진입 (차트 탭은 데모만) */}
        <DemoPracticeCard active={!hidden} symbol={baseOf(instId)} onOpenDemo={() => onOpenDemo?.()} />
        <div className="pressure">
          <div className="pr-head">
            <span>{t('chart.pressure')}</span>
            <span className="pr-live">
              <span className="live-dot" aria-hidden="true" />
              {t('chart.live')}
            </span>
          </div>
          <div className="pr-labels">
            <span className="up num">{t('chart.buy')} {depth.book ? Math.round(depth.book.buyPct) : '—'}%</span>
            <span className="down num">{t('chart.sell')} {depth.book ? Math.round(depth.book.sellPct) : '—'}%</span>
          </div>
          <div className="pr-bar" aria-hidden="true">
            <div className="pc-buy" style={{ width: `${depth.book?.buyPct ?? 50}%` }} />
            <div className="pc-sell" style={{ width: `${depth.book?.sellPct ?? 50}%` }} />
          </div>
          <div className="pr-vols">
            <span>
              {t('chart.buyVol')} <b className="num">{depth.book ? fmtVol(depth.book.buyVol) : '—'}</b>
            </span>
            <span>
              {t('chart.sellVol')} <b className="num">{depth.book ? fmtVol(depth.book.sellVol) : '—'}</b>
            </span>
          </div>
        </div>

        <div className="stat-strip">
          <div>
            <span>{t('chart.24hHigh')}</span>
            <b className="num">{high24 !== undefined ? fmtPrice(high24, precision) : '—'}</b>
          </div>
          <div>
            <span>{t('chart.24hLow')}</span>
            <b className="num">{low24 !== undefined ? fmtPrice(low24, precision) : '—'}</b>
          </div>
          <div>
            <span>{t('chart.funding')}</span>
            <b className={cn('num', depth.funding === null ? '' : depth.funding >= 0 ? 'up' : 'down')}>
              {depth.funding === null ? '—' : `${depth.funding >= 0 ? '+' : ''}${depth.funding.toFixed(4)}%`}
            </b>
          </div>
        </div>

        <QuickPredictCard
          instId={instId}
          active={!hidden}
          authed={authed}
          discordId={discordId}
          onRequireLogin={onRequireLogin ?? (() => undefined)}
          onOpenPredict={onPredict}
          onOpenHouse={() => setHouseOpen(true)}
        />
      </div>

      </div>

      <Sheet open={tfOpen} title={t('chart.tfSheetTitle')} onClose={() => setTfOpen(false)}>
        <div className="tf-grid">
          {TIMEFRAMES.map((item) => (
            <button
              key={item.key}
              type="button"
              className={cn('tf-grid-item', item.key === timeframe && 'is-active')}
              aria-pressed={item.key === timeframe}
              onClick={() => { onTimeframe(item.key); setTfOpen(false) }}
            >
              {timeframeLabel(item.key, lang)}
            </button>
          ))}
        </div>
        <p className="sheet-hint">{t('chart.tfHint')}</p>
      </Sheet>
      <CoinPicker open={pickerOpen} selected={instId} onClose={() => setPickerOpen(false)} onPick={onSymbol} />
      <HousePoolSheet open={houseOpen} onClose={() => setHouseOpen(false)} />
    </section>
  )
}
