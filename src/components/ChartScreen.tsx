import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FlaskConical, Pencil, RotateCw, X } from 'lucide-react'
import targetIcon from '../assets/icons/target.png'
import type { FeedItem, SignalItem, TimeframeKey } from '../lib/types'
import {
  SYMBOLS,
  TIMEFRAMES,
  TRADITIONAL_QUICK,
  assetClassLabel,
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

  const tfLabel = TIMEFRAMES.find((t) => t.key === timeframe)?.label ?? timeframe

  return (
    <section className={cn('pane chart-pane', hidden && 'is-hidden', chartMode === 'easy' && 'chart-pane--easy')} aria-hidden={hidden || undefined} data-chart-mode={chartMode}>
      <header className="chart-head">
        <div className="chart-mode-row" data-chart-mode-row data-chart-mode={chartMode}>
          <Segmented<ChartMode>
            label="차트 모드"
            size="sm"
            options={[
              { value: 'easy', label: '쉬운' },
              { value: 'pro', label: '프로' },
            ]}
            value={chartMode}
            onChange={changeChartMode}
          />
        </div>
        <div className="chips" role="group" aria-label="종목 선택">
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
            전체 종목
          </button>
        </div>

        {chartMode === 'pro' ? (
          <>
        <div className="quote-row">
          <div className="quote">
            <span className="chart-name">
              {baseOf(instId)} / USDT{' '}
              <span className="perp">
                {assetClassOf(instId) === 'crypto' ? '영구' : assetClassLabel(instId)}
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
                aria-label={`${displayNameOf(instId)} 데모 트레이딩 연습하기`}
              >
                <FlaskConical className="share-icon" size={14} strokeWidth={2.1} aria-hidden="true" />
                모의매매
              </button>
            ) : null}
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
              24h 고점·저점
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
        <div className="chart-hint">차트를 누르거나 드래그해 시점별 가격 보기</div>

        {/* v0.16.1 — 그리기 버튼을 하단 고정 도크에서 차트 캔버스 바로 아래(스크롤 안)로 옮긴다.
            하단 도크가 스크롤 영역을 63px 잡아먹고, 버튼이 차트 아래 내용 위에 떠서 가리던 문제. */}
        {state !== 'error' ? (
          <div className="chart-tools-dock">
            <button
              type="button"
              className={cn('chart-tools-toggle', toolsOpen && 'is-open')}
              onClick={() => setToolsOpen((open) => !open)}
              aria-expanded={toolsOpen}
              aria-label={toolsOpen ? '차트 그리기 도구 닫기' : '차트 그리기 도구 열기'}
            >
              <Pencil size={16} strokeWidth={2} aria-hidden="true" />
              <span>{toolsOpen ? '그리기 도구 닫기' : '차트에 그리기'}</span>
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
            <span>호가 압력</span>
            <span className="pr-live">
              <span className="live-dot" aria-hidden="true" />
              실시간
            </span>
          </div>
          <div className="pr-labels">
            <span className="up num">매수 {depth.book ? Math.round(depth.book.buyPct) : '—'}%</span>
            <span className="down num">매도 {depth.book ? Math.round(depth.book.sellPct) : '—'}%</span>
          </div>
          <div className="pr-bar" aria-hidden="true">
            <div className="pc-buy" style={{ width: `${depth.book?.buyPct ?? 50}%` }} />
            <div className="pc-sell" style={{ width: `${depth.book?.sellPct ?? 50}%` }} />
          </div>
          <div className="pr-vols">
            <span>
              매수 잔량 <b className="num">{depth.book ? fmtVol(depth.book.buyVol) : '—'}</b>
            </span>
            <span>
              매도 잔량 <b className="num">{depth.book ? fmtVol(depth.book.sellVol) : '—'}</b>
            </span>
          </div>
        </div>

        <div className="stat-strip">
          <div>
            <span>24시간 고가</span>
            <b className="num">{high24 !== undefined ? fmtPrice(high24, precision) : '—'}</b>
          </div>
          <div>
            <span>24시간 저가</span>
            <b className="num">{low24 !== undefined ? fmtPrice(low24, precision) : '—'}</b>
          </div>
          <div>
            <span>펀딩비</span>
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
      <HousePoolSheet open={houseOpen} onClose={() => setHouseOpen(false)} />
    </section>
  )
}
