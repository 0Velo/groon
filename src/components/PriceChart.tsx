import { useEffect, useMemo, useRef } from 'react'
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { Candle, SignalItem, TimeframeKey } from '../lib/types'
import type { Analysis } from '../lib/indicators'
import { precisionFor } from '../lib/format'
import { CHART_COLORS, FONT_STACK } from '../lib/ui'
import { BAR_SECONDS } from '../lib/symbols'
import type { Drawing, DrawTool } from '../lib/chartDrawings'
import { tickCandle } from '../lib/liveCandle'
import { PRICE_SCALE_WIDTH } from './chart/types'
import { useChartDrawings } from './chart/useChartDrawings'
import { useI18n, t } from '../lib/i18n'
import { DrawingOverlay } from './chart/DrawingOverlay'

interface PriceChartProps {
  candles: Candle[]
  analysis: Analysis
  instId: string
  timeframe: TimeframeKey
  signal: SignalItem | null
  showEma: boolean
  showRsi: boolean
  showLevels: boolean
  /** Active drawing tool — `move` leaves the chart's own pan/zoom untouched. */
  tool: DrawTool
  drawings: Drawing[]
  /** Live ticker (`ticker.last`) — folds into the forming candle tick by tick. */
  livePrice?: number
  /** Ticker timestamp in ms, so a bar boundary is read from the exchange clock. */
  liveTs?: number
  onAddDrawing: (drawing: Drawing) => void
  onEraseDrawing: (id: string) => void
  /** Drag frame — replace a shape without pushing history. */
  onEditDrawing: (drawing: Drawing) => void
  /** Called once when a handle drag starts, so one 되돌리기 undoes the drag. */
  onBeginEdit: () => void
}

/**
 * Mirror of the newest bar on the chart host. The candle series paints to a
 * canvas, so this dataset is the only way to check (by hand or in an automated
 * pass) that a live tick really moved the forming candle.
 */
function mirrorCandle(host: HTMLElement | null, candle: Candle | null): void {
  if (!host) return
  if (!candle) {
    delete host.dataset.lastClose
    delete host.dataset.lastHigh
    delete host.dataset.lastLow
    delete host.dataset.lastTime
    return
  }
  host.dataset.lastClose = String(candle.close)
  host.dataset.lastHigh = String(candle.high)
  host.dataset.lastLow = String(candle.low)
  host.dataset.lastTime = String(candle.time)
}

export function PriceChart({
  candles,
  analysis,
  instId,
  timeframe,
  signal,
  showEma,
  showRsi,
  showLevels,
  tool,
  drawings,
  livePrice,
  liveTs,
  onAddDrawing,
  onEraseDrawing,
  onEditDrawing,
  onBeginEdit,
}: PriceChartProps) {
  const { lang } = useI18n()
  const mainHostRef = useRef<HTMLDivElement | null>(null)
  const rsiHostRef = useRef<HTMLDivElement | null>(null)
  const overlayRef = useRef<SVGSVGElement | null>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const rsiChartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const ema20Ref = useRef<ISeriesApi<'Line'> | null>(null)
  const ema200Ref = useRef<ISeriesApi<'Line'> | null>(null)
  const volumeRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const rsiRef = useRef<ISeriesApi<'Line'> | null>(null)
  const levelLinesRef = useRef<IPriceLine[]>([])
  const signalLinesRef = useRef<IPriceLine[]>([])
  const rangeKeyRef = useRef('')
  /** Newest bar as drawn — props candle plus whatever the live ticks added. */
  const formingRef = useRef<Candle | null>(null)

  useEffect(() => {
    const mainHost = mainHostRef.current
    const rsiHost = rsiHostRef.current
    if (!mainHost || !rsiHost) return

    // iOS Safari fires gesturestart for pinch and would zoom the whole
    // page; swallow it on the chart so Lightweight Charts gets the pinch.
    const preventGesture = (event: Event) => event.preventDefault()
    mainHost.addEventListener('gesturestart', preventGesture)
    rsiHost.addEventListener('gesturestart', preventGesture)

    const chart = createChart(mainHost, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#FFFFFF' },
        textColor: '#666D79',
        fontSize: 11,
        fontFamily: FONT_STACK,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: CHART_COLORS.grid },
        horzLines: { color: CHART_COLORS.grid },
      },
      rightPriceScale: {
        borderColor: CHART_COLORS.border,
        minimumWidth: PRICE_SCALE_WIDTH,
        scaleMargins: { top: 0.1, bottom: 0.2 },
      },
      timeScale: {
        visible: false,
        borderColor: CHART_COLORS.border,
        rightOffset: 4,
        barSpacing: 7,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: CHART_COLORS.crosshair,
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#111111',
        },
        horzLine: {
          color: CHART_COLORS.crosshair,
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#111111',
        },
      },
      localization: { locale: 'ko-KR' },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      // Pinch/wheel zoom scales the chart time axis, never the page.
      handleScale: { pinch: true, mouseWheel: true, axisPressedMouseMove: { time: true, price: true } },
      kineticScroll: { touch: true, mouse: false },
    })

    const rsiChart = createChart(rsiHost, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#FFFFFF' },
        textColor: '#666D79',
        fontSize: 10,
        fontFamily: FONT_STACK,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: 'transparent' },
        horzLines: { color: CHART_COLORS.grid },
      },
      rightPriceScale: {
        borderColor: CHART_COLORS.border,
        minimumWidth: PRICE_SCALE_WIDTH,
        scaleMargins: { top: 0.22, bottom: 0.06 },
      },
      timeScale: {
        borderColor: CHART_COLORS.border,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 4,
        barSpacing: 7,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: CHART_COLORS.crosshair,
          width: 1,
          style: LineStyle.Dashed,
          labelVisible: false,
        },
        horzLine: {
          color: CHART_COLORS.crosshair,
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#111111',
        },
      },
      localization: { locale: 'ko-KR' },
      handleScroll: false,
      handleScale: false,
    })

    const candlesSeries = chart.addCandlestickSeries({
      upColor: CHART_COLORS.up,
      downColor: CHART_COLORS.down,
      borderUpColor: CHART_COLORS.up,
      borderDownColor: CHART_COLORS.down,
      wickUpColor: CHART_COLORS.up,
      wickDownColor: CHART_COLORS.down,
      priceLineVisible: false,
    })

    const ema20 = chart.addLineSeries({
      color: CHART_COLORS.ema20,
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    })

    const ema200 = chart.addLineSeries({
      color: CHART_COLORS.ema200,
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    })

    const volume = chart.addHistogramSeries({
      priceScaleId: '',
      priceFormat: { type: 'volume' },
      priceLineVisible: false,
      lastValueVisible: false,
    })
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })

    const rsi = rsiChart.addLineSeries({
      color: CHART_COLORS.rsi,
      lineWidth: 1,
      priceFormat: { type: 'price', precision: 0, minMove: 1 },
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
    })

    for (const level of [70, 30]) {
      rsi.createPriceLine({
        price: level,
        color: 'rgba(17, 17, 17, 0.2)',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: false,
        title: '',
      })
    }

    // The RSI pane cannot be scrolled on its own, so the range only flows down.
    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range) return
      rsiChart.timeScale().setVisibleLogicalRange(range)
    })

    chartRef.current = chart
    rsiChartRef.current = rsiChart
    candleRef.current = candlesSeries
    ema20Ref.current = ema20
    ema200Ref.current = ema200
    volumeRef.current = volume
    rsiRef.current = rsi

    return () => {
      mainHost.removeEventListener('gesturestart', preventGesture)
      rsiHost.removeEventListener('gesturestart', preventGesture)
      chart.remove()
      rsiChart.remove()
      chartRef.current = null
      rsiChartRef.current = null
      candleRef.current = null
      ema20Ref.current = null
      ema200Ref.current = null
      volumeRef.current = null
      rsiRef.current = null
      levelLinesRef.current = []
      signalLinesRef.current = []
      rangeKeyRef.current = ''
      formingRef.current = null
    }
  }, [])

  useEffect(() => {
    const series = candleRef.current
    if (!series) return
    series.setData(
      candles.map((candle) => ({
        time: candle.time as UTCTimestamp,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
      })),
    )
    formingRef.current = candles.length ? candles[candles.length - 1] : null
    mirrorCandle(mainHostRef.current, formingRef.current)
    ema20Ref.current?.setData(analysis.ema20.map((point) => ({ time: point.time as UTCTimestamp, value: point.value })))
    ema200Ref.current?.setData(analysis.ema200.map((point) => ({ time: point.time as UTCTimestamp, value: point.value })))
    volumeRef.current?.setData(
      candles.map((candle) => ({
        time: candle.time as UTCTimestamp,
        value: candle.volume,
        color: candle.close >= candle.open ? 'rgba(217, 45, 58, 0.42)' : 'rgba(27, 107, 214, 0.42)',
      })),
    )
    // Pad the first 14 bars so the RSI pane shares the candle index space.
    const rsiByTime = new Map(analysis.rsi.map((point) => [point.time, point.value]))
    rsiRef.current?.setData(
      candles.map((candle) => {
        const time = candle.time as UTCTimestamp
        const value = rsiByTime.get(candle.time)
        return value === undefined ? { time } : { time, value }
      }),
    )

    series.setMarkers(
      analysis.rsiMarkers.slice(-6).map((marker) => ({
        time: marker.time as UTCTimestamp,
        position: marker.side === 'long' ? ('belowBar' as const) : ('aboveBar' as const),
        color: marker.side === 'long' ? CHART_COLORS.up : CHART_COLORS.down,
        shape: marker.side === 'long' ? ('arrowUp' as const) : ('arrowDown' as const),
        text: marker.side === 'long' ? t('common.long', undefined, lang) : t('common.short', undefined, lang),
        size: 1,
      })),
    )
  }, [candles, analysis, lang])

  // A live ticker tick moves only the forming bar: `update()` on the last candle
  // keeps the history and the scroll position exactly where they are, while a
  // whole `setData()` on every tick is what used to make the chart stutter.
  useEffect(() => {
    const series = candleRef.current
    const last = formingRef.current
    if (!series || !last) return
    if (livePrice === undefined || !Number.isFinite(livePrice) || livePrice <= 0) return
    const seconds = liveTs && Number.isFinite(liveTs) ? Math.floor(liveTs / 1000) : Math.floor(Date.now() / 1000)
    const next = tickCandle(last, livePrice, seconds, BAR_SECONDS[timeframe])
    if (!next) return
    series.update({
      time: next.time as UTCTimestamp,
      open: next.open,
      high: next.high,
      low: next.low,
      close: next.close,
    })
    formingRef.current = next
    mirrorCandle(mainHostRef.current, next)
  }, [livePrice, liveTs, timeframe])

  useEffect(() => {
    ema20Ref.current?.applyOptions({ visible: showEma })
    ema200Ref.current?.applyOptions({ visible: showEma })
  }, [showEma])

  useEffect(() => {
    rsiRef.current?.applyOptions({ visible: showRsi })
  }, [showRsi])

  useEffect(() => {
    const chart = chartRef.current
    const rsiChart = rsiChartRef.current
    if (!chart || !rsiChart || candles.length < 40) return
    const key = `${instId}:${timeframe}`
    if (rangeKeyRef.current === key) return
    rangeKeyRef.current = key
    const range = { from: Math.max(0, candles.length - 96), to: candles.length + 6 }
    chart.timeScale().setVisibleLogicalRange(range)
    rsiChart.timeScale().setVisibleLogicalRange(range)
  }, [candles, instId, timeframe])

  const high = analysis.levels?.high ?? null
  const low = analysis.levels?.low ?? null

  useEffect(() => {
    const series = candleRef.current
    if (!series) return
    for (const line of levelLinesRef.current) series.removePriceLine(line)
    levelLinesRef.current = []
    if (!showLevels) return
    if (high === null || low === null) return
    levelLinesRef.current = [
      series.createPriceLine({
        price: high,
        color: CHART_COLORS.level,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
        title: '',
      }),
      series.createPriceLine({
        price: low,
        color: CHART_COLORS.level,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
        title: '',
      }),
    ]
  }, [high, low, showLevels])

  useEffect(() => {
    const series = candleRef.current
    if (!series) return
    for (const line of signalLinesRef.current) series.removePriceLine(line)
    signalLinesRef.current = []
    if (!signal) return
    signalLinesRef.current = [
      series.createPriceLine({
        price: signal.entry,
        color: '#111111',
        lineWidth: 1,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        axisLabelColor: '#111111',
        axisLabelTextColor: '#FFFFFF',
        title: t('chart.entry', undefined, lang),
      }),
      series.createPriceLine({
        price: signal.tp,
        color: CHART_COLORS.up,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        axisLabelColor: CHART_COLORS.up,
        axisLabelTextColor: '#FFFFFF',
        title: t('chart.target', undefined, lang),
      }),
      series.createPriceLine({
        price: signal.sl,
        color: CHART_COLORS.down,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        axisLabelColor: CHART_COLORS.down,
        axisLabelTextColor: '#FFFFFF',
        title: t('chart.stop', undefined, lang),
      }),
    ]
  }, [signal, lang])

  const lastClose = candles.length ? candles[candles.length - 1].close : null
  const precision = precisionFor(lastClose ?? 1)

  useEffect(() => {
    const format = { type: 'price' as const, precision, minMove: 1 / Math.pow(10, precision) }
    candleRef.current?.applyOptions({ priceFormat: format })
  }, [precision])

  // The two panes line up only when their price scales are equally wide.
  useEffect(() => {
    const chart = chartRef.current
    const rsiChart = rsiChartRef.current
    if (!chart || !rsiChart) return
    const width = chart.priceScale('right').width()
    if (width > 0) rsiChart.priceScale('right').applyOptions({ minimumWidth: width })
  }, [candles])

  /* ---------------------------------------------------------------- drawings */

  /** Seconds per bar — drawings convert between bar index and wall-clock time. */
  const barStep = useMemo(() => {
    if (candles.length < 4) return 0
    const diffs: number[] = []
    for (let i = candles.length - 1; i > 0 && diffs.length < 40; i -= 1) {
      diffs.push(candles[i].time - candles[i - 1].time)
    }
    diffs.sort((a, b) => a - b)
    const median = diffs[Math.floor(diffs.length / 2)]
    return median > 0 ? median : 0
  }, [candles])

  const originTime = candles.length ? candles[0].time : 0

  const {
    geo,
    hoverId,
    active,
    previewLine,
    previewRr,
    hoverLine,
    previewPct,
    handlePointerMove,
    handlePointerLeave,
    handleTap,
    beginHandleDrag,
    moveHandle,
    endHandleDrag,
    textDraft,
    setTextDraft,
    commitText,
  } = useChartDrawings({
    chartRef,
    candleRef,
    mainHostRef,
    overlayRef,
    barStep,
    originTime,
    precision,
    tool,
    drawings,
    instId,
    timeframe,
    onAddDrawing,
    onEraseDrawing,
    onEditDrawing,
    onBeginEdit,
  })

  return (
    <div className="chart-stack">
      <div className="chart-main-wrap">
        <div className="chart-main" ref={mainHostRef} />
        <DrawingOverlay
          overlayRef={overlayRef}
          geo={geo}
          hoverId={hoverId}
          active={active}
          precision={precision}
          tool={tool}
          hoverLine={hoverLine}
          previewLine={previewLine}
          previewRr={previewRr}
          previewPct={previewPct}
          handlePointerMove={handlePointerMove}
          handlePointerLeave={handlePointerLeave}
          handleTap={handleTap}
          beginHandleDrag={beginHandleDrag}
          moveHandle={moveHandle}
          endHandleDrag={endHandleDrag}
          textDraft={textDraft}
          setTextDraft={setTextDraft}
          commitText={commitText}
        />
      </div>
      <div className={showRsi ? 'rsi-host' : 'rsi-host is-hidden'} ref={rsiHostRef}>
        {showRsi ? (
          <span className="rsi-tag">
            RSI 14{analysis.rsiValue === null ? '' : ` · ${Math.round(analysis.rsiValue)}`}
          </span>
        ) : null}
      </div>
    </div>
  )
}
