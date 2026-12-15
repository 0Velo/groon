import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type Logical,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { Candle, SignalItem, TimeframeKey } from '../lib/types'
import type { Analysis } from '../lib/indicators'
import { cn, fmtPrice, precisionFor } from '../lib/format'
import { CHART_COLORS, FONT_STACK } from '../lib/ui'
import { BAR_SECONDS } from '../lib/symbols'
import {
  FIB_LEVELS,
  MAX_TEXT_LENGTH,
  newDrawingId,
  type Drawing,
  type DrawPoint,
  type DrawTool,
  type RrDrawing,
} from '../lib/chartDrawings'
import { barTimeLabel, defaultStop, pctText, ratioLabel, rrNumbers } from '../lib/rr'
import { tickCandle } from '../lib/liveCandle'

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

const PRICE_SCALE_WIDTH = 80
const HIT_LINE = 14
const HIT_SEGMENT = 16

type RrHandleMode = 'entry' | 'tp' | 'sl' | 'width'

type GeoItem =
  | { id: string; type: 'hline'; y: number; price: number }
  | { id: string; type: 'trend'; x1: number; y1: number; x2: number; y2: number }
  | {
      id: string
      type: 'fib'
      x1: number
      y1: number
      x2: number
      y2: number
      levels: { label: string; y: number; price: number }[]
    }
  | {
      id: string
      type: 'rr'
      side: 'long' | 'short'
      x1: number
      x2: number
      entryY: number
      tpY: number
      slY: number
      entry: number
      tp: number
      sl: number
      profitPct: number
      lossPct: number
      ratio: number | null
    }
  | { id: string; type: 'rect'; x1: number; y1: number; x2: number; y2: number }
  | { id: string; type: 'vline'; x: number; label: string }
  | { id: string; type: 'text'; x: number; y: number; text: string }

/** Pixel geometry of every shape for the current pane, rebuilt as the chart moves. */
interface ChartGeometry {
  width: number
  height: number
  paneWidth: number
  scaleWidth: number
  items: GeoItem[]
  pending: { x: number; y: number } | null
}

function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1
  const dy = y2 - y1
  const lengthSq = dx * dx + dy * dy
  if (lengthSq === 0) return Math.hypot(px - x1, py - y1)
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSq))
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

function geometryKey(geo: ChartGeometry): string {
  const r = (value: number) => Math.round(value * 10) / 10
  const items = geo.items.map((item) => {
    switch (item.type) {
      case 'hline':
        return `h${item.id}:${r(item.y)}:${item.price}`
      case 'trend':
        return `t${item.id}:${r(item.x1)},${r(item.y1)},${r(item.x2)},${r(item.y2)}`
      case 'fib':
        return `f${item.id}:${r(item.x1)},${r(item.y1)},${r(item.x2)},${r(item.y2)}:${item.levels
          .map((level) => r(level.y))
          .join('|')}`
      case 'rr':
        return `r${item.id}:${r(item.x1)},${r(item.x2)},${r(item.entryY)},${r(item.tpY)},${r(item.slY)}:${item.entry},${item.tp},${item.sl}`
      case 'rect':
        return `b${item.id}:${r(item.x1)},${r(item.y1)},${r(item.x2)},${r(item.y2)}`
      case 'vline':
        return `v${item.id}:${r(item.x)}:${item.label}`
      default:
        return `x${item.id}:${r(item.x)},${r(item.y)}:${item.text}`
    }
  })
  return `${geo.width}/${geo.height}/${geo.paneWidth}/${geo.scaleWidth}/${
    geo.pending ? `${r(geo.pending.x)},${r(geo.pending.y)}` : ''
  }/${items.join(';')}`
}

/** Price label sitting in the right axis gutter, like the chart's own tags. */
function PriceTag({
  x,
  y,
  text,
  width,
  height,
  tone,
}: {
  x: number
  y: number
  text: string
  width: number
  height: number
  tone?: 'soft'
}) {
  return (
    <g className={cn('draw-tag', tone === 'soft' && 'is-soft')}>
      <rect x={x} y={y - height / 2} width={width} height={height} rx={3} />
      <text x={x + 4} y={y} dominantBaseline="central">
        {text}
      </text>
    </g>
  )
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
  const mainHostRef = useRef<HTMLDivElement | null>(null)
  const rsiHostRef = useRef<HTMLDivElement | null>(null)
  const overlayRef = useRef<SVGSVGElement | null>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const rsiChartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const ema20Ref = useRef<ISeriesApi<'Line'> | null>(null)
  const ema200Ref = useRef<ISeriesApi<'Line'> | null>(null)
  const rsiRef = useRef<ISeriesApi<'Line'> | null>(null)
  const levelLinesRef = useRef<IPriceLine[]>([])
  const signalLinesRef = useRef<IPriceLine[]>([])
  const rangeKeyRef = useRef('')
  /** Newest bar as drawn — props candle plus whatever the live ticks added. */
  const formingRef = useRef<Candle | null>(null)
  const dragRef = useRef<{ id: string; mode: RrHandleMode } | null>(null)

  const [geo, setGeo] = useState<ChartGeometry | null>(null)
  const geoRef = useRef<ChartGeometry | null>(null)
  geoRef.current = geo
  /** First anchor of a two-point shape still waiting for its second tap. */
  const [pending, setPending] = useState<DrawPoint | null>(null)
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; anchor: DrawPoint; value: string } | null>(null)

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
        background: { type: ColorType.Solid, color: '#000000' },
        textColor: '#8E8E93',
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
        scaleMargins: { top: 0.1, bottom: 0.08 },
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
          labelBackgroundColor: '#2C2C2E',
        },
        horzLine: {
          color: CHART_COLORS.crosshair,
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#2C2C2E',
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
        background: { type: ColorType.Solid, color: '#000000' },
        textColor: '#8E8E93',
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
          labelBackgroundColor: '#2C2C2E',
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
        color: 'rgba(255, 255, 255, 0.18)',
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
        text: marker.side === 'long' ? '롱' : '숏',
        size: 1,
      })),
    )
  }, [candles, analysis])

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
        color: '#FFFFFF',
        lineWidth: 1,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        axisLabelColor: '#FFFFFF',
        axisLabelTextColor: '#000000',
        title: '진입',
      }),
      series.createPriceLine({
        price: signal.tp,
        color: CHART_COLORS.up,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        axisLabelColor: CHART_COLORS.up,
        axisLabelTextColor: '#000000',
        title: '목표',
      }),
      series.createPriceLine({
        price: signal.sl,
        color: CHART_COLORS.down,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        axisLabelColor: CHART_COLORS.down,
        axisLabelTextColor: '#FFFFFF',
        title: '손절',
      }),
    ]
  }, [signal])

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

  const buildGeometry = useCallback((): ChartGeometry | null => {
    const chart = chartRef.current
    const series = candleRef.current
    const host = mainHostRef.current
    if (!chart || !series || !host || barStep <= 0) return null
    const width = host.clientWidth
    const height = host.clientHeight
    if (width < 60 || height < 60) return null
    const measured = chart.priceScale('right').width()
    const scaleWidth = measured > 0 ? measured : PRICE_SCALE_WIDTH
    const paneWidth = Math.max(0, width - scaleWidth)
    const timeScale = chart.timeScale()
    // logicalToCoordinate only answers for whole bars, so the fraction of a bar
    // is added back with the bar spacing — a line then keeps the exact x of a tap.
    const spacing = timeScale.options().barSpacing ?? 0
    const projectX = (time: number) => {
      const logical = (time - originTime) / barStep
      const base = Math.floor(logical)
      const baseX = timeScale.logicalToCoordinate(base as unknown as Logical)
      if (baseX === null) return null
      return baseX + (logical - base) * spacing
    }
    const projectY = (price: number) => series.priceToCoordinate(price)
    const project = (point: DrawPoint) => {
      const x = projectX(point.time)
      const y = projectY(point.price)
      if (x === null || y === null) return null
      return { x, y }
    }

    const items: GeoItem[] = []
    for (const drawing of drawings) {
      if (drawing.type === 'hline') {
        const y = projectY(drawing.price)
        if (y === null) continue
        items.push({ id: drawing.id, type: 'hline', y, price: drawing.price })
        continue
      }
      if (drawing.type === 'vline') {
        const x = projectX(drawing.time)
        if (x === null) continue
        items.push({ id: drawing.id, type: 'vline', x, label: barTimeLabel(drawing.time, barStep) })
        continue
      }
      if (drawing.type === 'text') {
        const point = project(drawing.a)
        if (!point) continue
        items.push({ id: drawing.id, type: 'text', x: point.x, y: point.y, text: drawing.text })
        continue
      }
      if (drawing.type === 'longRR' || drawing.type === 'shortRR') {
        const x1 = projectX(drawing.entry.time)
        const x2 = projectX(drawing.endTime)
        const entryY = projectY(drawing.entry.price)
        const tpY = projectY(drawing.tp)
        const slY = projectY(drawing.sl)
        if (x1 === null || x2 === null || entryY === null || tpY === null || slY === null) continue
        const side = drawing.type === 'longRR' ? 'long' : 'short'
        const numbers = rrNumbers(side, drawing.entry.price, drawing.tp, drawing.sl)
        items.push({
          id: drawing.id,
          type: 'rr',
          side,
          x1,
          x2: Math.max(x2, x1 + 6),
          entryY,
          tpY,
          slY,
          entry: drawing.entry.price,
          tp: drawing.tp,
          sl: drawing.sl,
          profitPct: numbers.profitPct,
          lossPct: numbers.lossPct,
          ratio: numbers.ratio,
        })
        continue
      }
      if (drawing.type === 'trend' || drawing.type === 'fib' || drawing.type === 'rect') {
        const a = project(drawing.a)
        const b = project(drawing.b)
        if (!a || !b) continue
        if (drawing.type === 'trend') {
          items.push({ id: drawing.id, type: 'trend', x1: a.x, y1: a.y, x2: b.x, y2: b.y })
          continue
        }
        if (drawing.type === 'rect') {
          items.push({ id: drawing.id, type: 'rect', x1: a.x, y1: a.y, x2: b.x, y2: b.y })
          continue
        }
        items.push({
          id: drawing.id,
          type: 'fib',
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          levels: FIB_LEVELS.map((level) => ({
            label: level.label,
            price: drawing.a.price + (drawing.b.price - drawing.a.price) * level.ratio,
            y: a.y + (b.y - a.y) * level.ratio,
          })),
        })
      }
    }

    const pendingPoint = pending ? project(pending) : null
    return { width, height, paneWidth, scaleWidth, items, pending: pendingPoint }
  }, [barStep, drawings, originTime, pending])

  // One animation frame is the cheapest way to stay glued to the candles while
  // the chart pans, pinch-zooms, resizes or the price axis is dragged — none of
  // which the library reports through a single subscription.
  useEffect(() => {
    let raf = 0
    let lastKey = '\u0000'
    const tick = () => {
      const next = buildGeometry()
      const key = next ? geometryKey(next) : ''
      if (key !== lastKey) {
        lastKey = key
        setGeo(next)
      }
      raf = window.requestAnimationFrame(tick)
    }
    raf = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(raf)
  }, [buildGeometry])

  useEffect(() => {
    setPending(null)
    setCursor(null)
    setHoverId(null)
    setTextDraft(null)
    dragRef.current = null
  }, [tool, instId, timeframe])

  const localPoint = (event: { clientX: number; clientY: number }) => {
    const rect = overlayRef.current?.getBoundingClientRect()
    if (!rect) return null
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const hitTest = useCallback((x: number, y: number): string | null => {
    const current = geoRef.current
    if (!current) return null
    for (let i = current.items.length - 1; i >= 0; i -= 1) {
      const item = current.items[i]
      if (item.type === 'hline') {
        if (Math.abs(y - item.y) <= HIT_LINE) return item.id
        continue
      }
      if (item.type === 'vline') {
        if (Math.abs(x - item.x) <= HIT_LINE) return item.id
        continue
      }
      if (item.type === 'text') {
        const width = Math.max(24, item.text.length * 6.2)
        if (Math.abs(x - item.x) <= width && Math.abs(y - item.y) <= 12) return item.id
        continue
      }
      if (item.type === 'rect') {
        const left = Math.min(item.x1, item.x2)
        const right = Math.max(item.x1, item.x2)
        const top = Math.min(item.y1, item.y2)
        const bottom = Math.max(item.y1, item.y2)
        if (x >= left - 6 && x <= right + 6 && y >= top - 6 && y <= bottom + 6) return item.id
        continue
      }
      if (item.type === 'rr') {
        const left = Math.min(item.x1, item.x2)
        const right = Math.max(item.x1, item.x2)
        if (x < left - 8 || x > right + 8) continue
        const lines = [item.entryY, item.tpY, item.slY]
        if (lines.some((line) => Math.abs(y - line) <= HIT_LINE - 2)) return item.id
        const top = Math.min(...lines)
        const bottom = Math.max(...lines)
        if (y >= top - 6 && y <= bottom + 6) return item.id
        continue
      }
      if (distanceToSegment(x, y, item.x1, item.y1, item.x2, item.y2) <= HIT_SEGMENT) return item.id
      if (item.type === 'fib') {
        const top = Math.min(item.levels[0].y, item.levels[item.levels.length - 1].y)
        const bottom = Math.max(item.levels[0].y, item.levels[item.levels.length - 1].y)
        if (item.levels.some((level) => Math.abs(y - level.y) <= HIT_LINE - 4)) return item.id
        if (x >= Math.min(item.x1, item.x2) - HIT_SEGMENT && x <= Math.max(item.x1, item.x2) + HIT_SEGMENT) {
          if (y >= top - 6 && y <= bottom + 6) return item.id
        }
      }
    }
    return null
  }, [])

  const dataPointAt = useCallback(
    (x: number, y: number): DrawPoint | null => {
      const chart = chartRef.current
      const series = candleRef.current
      if (!chart || !series || barStep <= 0) return null
      const timeScale = chart.timeScale()
      const bar = timeScale.coordinateToLogical(x)
      const price = series.coordinateToPrice(y)
      if (bar === null || price === null) return null
      // coordinateToLogical reports the whole bar under the finger; the rest of
      // the offset is added back so a line starts exactly where it was tapped.
      const barX = timeScale.logicalToCoordinate(bar)
      const spacing = timeScale.options().barSpacing ?? 0
      const logical = barX === null || spacing <= 0 ? bar : bar + (x - barX) / spacing
      return { time: Math.round(originTime + logical * barStep), price }
    },
    [barStep, originTime],
  )

  const handlePointerMove = (event: ReactPointerEvent<SVGRectElement>) => {
    const point = localPoint(event)
    if (!point) return
    setCursor(point)
    if (tool === 'erase') setHoverId(hitTest(point.x, point.y))
  }

  const handlePointerLeave = () => {
    setCursor(null)
    setHoverId(null)
  }

  const draftRef = useRef(textDraft)
  draftRef.current = textDraft

  const commitText = () => {
    const draft = draftRef.current
    if (!draft) return
    // Clear first: Enter commits, then the unmounting input can blur once more.
    draftRef.current = null
    setTextDraft(null)
    const text = draft.value.trim().slice(0, MAX_TEXT_LENGTH)
    if (text) onAddDrawing({ id: newDrawingId(), type: 'text', a: draft.anchor, text })
  }

  const handleTap = (event: ReactPointerEvent<SVGRectElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const point = localPoint(event)
    if (!point) return
    const current = geoRef.current
    // Taps on the price axis itself are not on the chart area.
    if (current && point.x > current.paneWidth) return

    if (tool === 'erase') {
      const id = hitTest(point.x, point.y)
      if (id) onEraseDrawing(id)
      return
    }

    const anchor = dataPointAt(point.x, point.y)
    if (!anchor) return

    if (tool === 'hline') {
      onAddDrawing({ id: newDrawingId(), type: 'hline', price: anchor.price })
      return
    }
    if (tool === 'vline') {
      onAddDrawing({ id: newDrawingId(), type: 'vline', time: anchor.time })
      return
    }
    if (tool === 'text') {
      setTextDraft({ x: point.x, y: point.y, anchor, value: '' })
      return
    }
    if (tool === 'trend' || tool === 'fib' || tool === 'rect') {
      if (!pending) {
        setPending(anchor)
        return
      }
      onAddDrawing({ id: newDrawingId(), type: tool, a: pending, b: anchor })
      setPending(null)
      return
    }
    if (tool === 'longRR' || tool === 'shortRR') {
      if (!pending) {
        setPending(anchor)
        return
      }
      const tick = Math.max(1 / Math.pow(10, precision), Math.abs(pending.price) * 1e-6)
      if (Math.abs(anchor.price - pending.price) < tick) {
        setPending(null)
        return
      }
      const side = tool === 'longRR' ? 'long' : 'short'
      const endTime =
        anchor.time > pending.time ? anchor.time : pending.time + Math.max(barStep, 60) * 3
      onAddDrawing({
        id: newDrawingId(),
        type: tool,
        entry: pending,
        endTime,
        tp: anchor.price,
        sl: defaultStop(side, pending.price, anchor.price),
      })
      setPending(null)
    }
  }

  /* ------------------------------------------------------------- rr handles */

  const rrAt = (id: string): RrDrawing | null => {
    const drawing = drawings.find((item) => item.id === id)
    if (!drawing || (drawing.type !== 'longRR' && drawing.type !== 'shortRR')) return null
    return drawing
  }

  const beginHandleDrag = (event: ReactPointerEvent<SVGElement>, id: string, mode: RrHandleMode) => {
    event.stopPropagation()
    event.preventDefault()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      /* capture is best-effort; a lost capture only ends the drag early */
    }
    dragRef.current = { id, mode }
    onBeginEdit()
  }

  const moveHandle = (event: ReactPointerEvent<SVGElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const drawing = rrAt(drag.id)
    if (!drawing) return
    const point = localPoint(event)
    if (!point) return
    const anchor = dataPointAt(point.x, point.y)
    if (!anchor) return

    let next: RrDrawing = drawing
    if (drag.mode === 'entry') {
      next = { ...drawing, entry: { time: anchor.time, price: anchor.price } }
    } else if (drag.mode === 'tp') {
      next = { ...drawing, tp: anchor.price }
    } else if (drag.mode === 'sl') {
      next = { ...drawing, sl: anchor.price }
    } else {
      next = { ...drawing, endTime: Math.max(drawing.entry.time + Math.max(barStep, 60), anchor.time) }
    }
    onEditDrawing(next)
  }

  const endHandleDrag = (event: ReactPointerEvent<SVGElement>) => {
    if (!dragRef.current) return
    dragRef.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      /* the pointer may already be gone */
    }
  }

  const active = tool !== 'move'
  const previewHead = geo?.pending ?? null
  const previewLine =
    (tool === 'trend' || tool === 'fib' || tool === 'rect') && previewHead && cursor
      ? { a: previewHead, b: cursor }
      : null
  const previewRr =
    (tool === 'longRR' || tool === 'shortRR') && previewHead && cursor
      ? { a: previewHead, b: cursor }
      : null
  const hoverLine = tool === 'hline' && cursor && geo ? cursor : null

  const previewTargetPrice =
    previewRr && candleRef.current ? candleRef.current.coordinateToPrice(previewRr.b.y) : null
  const previewPct =
    previewRr && previewTargetPrice !== null && pending
      ? ((previewTargetPrice - pending.price) / pending.price) * 100
      : null

  const tagWidth = (text: string, scaleWidth: number) =>
    Math.min(scaleWidth - 4, Math.max(32, text.length * 5.9 + 7))
  const fitText = (text: string, width: number) => {
    const budget = Math.max(3, Math.floor((width - 6) / 5.4))
    return text.length > budget ? `${text.slice(0, budget - 1)}…` : text
  }

  return (
    <div className="chart-stack">
      <div className="chart-main-wrap">
        <div className="chart-main" ref={mainHostRef} />
        <svg
          ref={overlayRef}
          className={cn('draw-layer', active ? 'is-drawing' : 'is-move')}
          width={geo?.width ?? 0}
          height={geo?.height ?? 0}
          viewBox={geo ? `0 0 ${geo.width} ${geo.height}` : undefined}
          role="presentation"
        >
          <g className="draw-shapes">
            {geo?.items.map((item) => {
              const hovered = item.id === hoverId
              if (item.type === 'hline') {
                const priceText = fmtPrice(item.price, precision)
                const width = tagWidth(priceText, geo.scaleWidth)
                return (
                  <g key={item.id} className={cn('draw-shape', hovered && 'is-hover')}>
                    <line className="draw-line" x1={0} x2={geo.paneWidth} y1={item.y} y2={item.y} />
                    <PriceTag
                      x={geo.paneWidth}
                      y={item.y}
                      text={fitText(priceText, width)}
                      width={width}
                      height={16}
                    />
                  </g>
                )
              }
              if (item.type === 'vline') {
                return (
                  <g key={item.id} className={cn('draw-shape draw-vline', hovered && 'is-hover')} data-x={Math.round(item.x)}>
                    <line className="draw-line" x1={item.x} x2={item.x} y1={0} y2={geo.height} />
                    <text className="draw-vline-label" x={item.x + 4} y={geo.height - 6}>
                      {item.label}
                    </text>
                  </g>
                )
              }
              if (item.type === 'text') {
                return (
                  <g key={item.id} className={cn('draw-shape draw-note', hovered && 'is-hover')}>
                    <text className="draw-note-text" x={item.x + 4} y={item.y - 5}>
                      {item.text}
                    </text>
                  </g>
                )
              }
              if (item.type === 'trend') {
                return (
                  <g key={item.id} className={cn('draw-shape', hovered && 'is-hover')}>
                    <line className="draw-line" x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} />
                    <circle className="draw-dot" cx={item.x1} cy={item.y1} r={2.6} />
                    <circle className="draw-dot" cx={item.x2} cy={item.y2} r={2.6} />
                  </g>
                )
              }
              if (item.type === 'rect') {
                const left = Math.min(item.x1, item.x2)
                const top = Math.min(item.y1, item.y2)
                return (
                  <g key={item.id} className={cn('draw-shape draw-rect', hovered && 'is-hover')}>
                    <rect
                      className="draw-rect-fill"
                      x={left}
                      y={top}
                      width={Math.max(1, Math.abs(item.x2 - item.x1))}
                      height={Math.max(1, Math.abs(item.y2 - item.y1))}
                    />
                  </g>
                )
              }
              if (item.type === 'rr') {
                const left = Math.min(item.x1, item.x2)
                const width = Math.max(2, Math.abs(item.x2 - item.x1))
                const winTop = Math.min(item.entryY, item.tpY)
                const winHeight = Math.max(1, Math.abs(item.tpY - item.entryY))
                const lossTop = Math.min(item.entryY, item.slY)
                const lossHeight = Math.max(1, Math.abs(item.slY - item.entryY))
                const badge = `손익비 ${ratioLabel(item.ratio)}`
                const badgeWidth = Math.min(Math.max(56, badge.length * 6.4 + 14), Math.max(56, width))
                // 진입선 위 왼쪽에 붙여, 오른쪽 축에 붙는 가격 라벨과 겹치지 않게.
                const badgeX = Math.min(left + 6, left + Math.max(0, width - badgeWidth - 6))
                const badgeY = item.entryY - 11
                const showPrices = width > 74
                return (
                  <g
                    key={item.id}
                    className={cn('draw-shape draw-rr', item.side === 'long' ? 'is-long' : 'is-short', hovered && 'is-hover')}
                    data-ratio={item.ratio === null ? '' : item.ratio.toFixed(2)}
                  >
                    <rect className="draw-rr-win" x={left} y={winTop} width={width} height={winHeight} />
                    <rect className="draw-rr-loss" x={left} y={lossTop} width={width} height={lossHeight} />
                    <line className="draw-rr-entry" x1={left} x2={left + width} y1={item.entryY} y2={item.entryY} />
                    <line className="draw-rr-tp" x1={left} x2={left + width} y1={item.tpY} y2={item.tpY} />
                    <line className="draw-rr-sl" x1={left} x2={left + width} y1={item.slY} y2={item.slY} />
                    <text className="draw-rr-pct is-win" x={left + 5} y={winTop + winHeight / 2} dominantBaseline="central">
                      {pctText(item.profitPct)}
                    </text>
                    <text className="draw-rr-pct is-loss" x={left + 5} y={lossTop + lossHeight / 2} dominantBaseline="central">
                      {pctText(-item.lossPct)}
                    </text>
                    {showPrices ? (
                      <>
                        <text className="draw-rr-price" x={left + width - 5} y={item.tpY - 4} textAnchor="end">
                          {fmtPrice(item.tp, precision)}
                        </text>
                        <text className="draw-rr-price" x={left + width - 5} y={item.entryY + 10} textAnchor="end">
                          {fmtPrice(item.entry, precision)}
                        </text>
                        <text className="draw-rr-price" x={left + width - 5} y={item.slY - 4} textAnchor="end">
                          {fmtPrice(item.sl, precision)}
                        </text>
                      </>
                    ) : null}
                    <g className="draw-rr-badge">
                      <rect x={badgeX} y={badgeY - 8} width={badgeWidth} height={16} rx={4} />
                      <text x={badgeX + badgeWidth / 2} y={badgeY} textAnchor="middle" dominantBaseline="central">
                        {badge}
                      </text>
                    </g>
                  </g>
                )
              }
              const top = Math.min(item.levels[0].y, item.levels[item.levels.length - 1].y)
              const bottom = Math.max(item.levels[0].y, item.levels[item.levels.length - 1].y)
              return (
                <g key={item.id} className={cn('draw-shape draw-fib', hovered && 'is-hover')}>
                  <rect
                    className="draw-fib-fill"
                    x={0}
                    y={top}
                    width={geo.paneWidth}
                    height={Math.max(1, bottom - top)}
                  />
                  <line className="draw-line draw-fib-anchor" x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} />
                  {item.levels.map((level) => {
                    const priceText = fmtPrice(level.price, precision)
                    const width = tagWidth(priceText, geo.scaleWidth)
                    return (
                      <g key={level.label}>
                        <line
                          className="draw-line draw-fib-line"
                          x1={0}
                          x2={geo.paneWidth}
                          y1={level.y}
                          y2={level.y}
                        />
                        <text className="draw-fib-ratio" x={4} y={level.y - 4}>
                          {level.label}
                        </text>
                        <PriceTag
                          x={geo.paneWidth}
                          y={level.y}
                          text={fitText(priceText, width)}
                          width={width}
                          height={14}
                          tone="soft"
                        />
                      </g>
                    )
                  })}
                </g>
              )
            })}
          </g>

          {/* 손익비 핸들 — 이동 모드에서만 잡힌다(그리기 탭을 가로막지 않게). */}
          {!active && geo ? (
            <g className="draw-handles">
              {geo.items.map((item) => {
                if (item.type !== 'rr') return null
                const midY = (Math.min(item.entryY, item.tpY, item.slY) + Math.max(item.entryY, item.tpY, item.slY)) / 2
                return (
                  <g key={item.id} className="draw-handle-group">
                    <circle
                      className="draw-handle"
                      data-handle="tp"
                      cx={item.x2}
                      cy={item.tpY}
                      r={5}
                      onPointerDown={(event) => beginHandleDrag(event, item.id, 'tp')}
                      onPointerMove={moveHandle}
                      onPointerUp={endHandleDrag}
                      onPointerCancel={endHandleDrag}
                    />
                    <circle
                      className="draw-handle"
                      data-handle="entry"
                      cx={item.x2}
                      cy={item.entryY}
                      r={5}
                      onPointerDown={(event) => beginHandleDrag(event, item.id, 'entry')}
                      onPointerMove={moveHandle}
                      onPointerUp={endHandleDrag}
                      onPointerCancel={endHandleDrag}
                    />
                    <circle
                      className="draw-handle"
                      data-handle="sl"
                      cx={item.x2}
                      cy={item.slY}
                      r={5}
                      onPointerDown={(event) => beginHandleDrag(event, item.id, 'sl')}
                      onPointerMove={moveHandle}
                      onPointerUp={endHandleDrag}
                      onPointerCancel={endHandleDrag}
                    />
                    <rect
                      className="draw-handle draw-handle--width"
                      data-handle="width"
                      x={item.x2 - 3}
                      y={midY - 9}
                      width={6}
                      height={18}
                      rx={3}
                      onPointerDown={(event) => beginHandleDrag(event, item.id, 'width')}
                      onPointerMove={moveHandle}
                      onPointerUp={endHandleDrag}
                      onPointerCancel={endHandleDrag}
                    />
                  </g>
                )
              })}
            </g>
          ) : null}

          {hoverLine ? (
            <line className="draw-preview" x1={0} x2={geo?.paneWidth ?? 0} y1={hoverLine.y} y2={hoverLine.y} />
          ) : null}

          {previewLine ? (
            <g className="draw-preview-group">
              {tool === 'fib'
                ? FIB_LEVELS.map((level) => {
                    const y = previewLine.a.y + (previewLine.b.y - previewLine.a.y) * level.ratio
                    return (
                      <line
                        key={level.label}
                        className="draw-preview"
                        x1={0}
                        x2={geo?.paneWidth ?? 0}
                        y1={y}
                        y2={y}
                      />
                    )
                  })
                : null}
              {tool === 'rect' ? (
                <rect
                  className="draw-preview-fill"
                  x={Math.min(previewLine.a.x, previewLine.b.x)}
                  y={Math.min(previewLine.a.y, previewLine.b.y)}
                  width={Math.max(1, Math.abs(previewLine.b.x - previewLine.a.x))}
                  height={Math.max(1, Math.abs(previewLine.b.y - previewLine.a.y))}
                />
              ) : null}
              <line
                className="draw-preview draw-preview--strong"
                x1={previewLine.a.x}
                y1={previewLine.a.y}
                x2={previewLine.b.x}
                y2={previewLine.b.y}
              />
              <circle className="draw-preview-dot" cx={previewLine.a.x} cy={previewLine.a.y} r={3} />
            </g>
          ) : null}

          {previewRr ? (
            <g className="draw-preview-group">
              <rect
                className="draw-preview-fill"
                x={Math.min(previewRr.a.x, previewRr.b.x)}
                y={Math.min(previewRr.a.y, previewRr.b.y)}
                width={Math.max(1, Math.abs(previewRr.b.x - previewRr.a.x))}
                height={Math.max(1, Math.abs(previewRr.b.y - previewRr.a.y))}
              />
              <line
                className="draw-preview draw-preview--strong"
                x1={0}
                x2={geo?.paneWidth ?? 0}
                y1={previewRr.a.y}
                y2={previewRr.a.y}
              />
              <line
                className="draw-preview draw-preview--strong"
                x1={0}
                x2={geo?.paneWidth ?? 0}
                y1={previewRr.b.y}
                y2={previewRr.b.y}
              />
              <circle className="draw-preview-dot" cx={previewRr.a.x} cy={previewRr.a.y} r={3} />
              {previewPct !== null ? (
                <text className={cn('draw-rr-pct', previewPct >= 0 ? 'is-win' : 'is-loss')} x={previewRr.b.x + 6} y={previewRr.b.y - 6}>
                  {pctText(previewPct)}
                </text>
              ) : null}
            </g>
          ) : null}

          <rect
            className="draw-capture"
            x={0}
            y={0}
            width={geo?.width ?? 0}
            height={geo?.height ?? 0}
            onPointerUp={handleTap}
            onPointerMove={handlePointerMove}
            onPointerLeave={handlePointerLeave}
            onPointerCancel={handlePointerLeave}
          />
        </svg>

        {textDraft ? (
          <input
            className="draw-text-input"
            style={{
              left: Math.max(4, Math.min(textDraft.x, (geo?.paneWidth ?? 240) - 110)),
              top: Math.max(10, Math.min(textDraft.y, (geo?.height ?? 240) - 12)),
            }}
            value={textDraft.value}
            autoFocus
            maxLength={MAX_TEXT_LENGTH}
            placeholder="메모"
            aria-label="차트 메모"
            onChange={(event) =>
              setTextDraft((draft) => (draft ? { ...draft, value: event.target.value.slice(0, MAX_TEXT_LENGTH) } : draft))
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commitText()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                setTextDraft(null)
              }
            }}
            onBlur={commitText}
            onPointerDown={(event) => event.stopPropagation()}
          />
        ) : null}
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
