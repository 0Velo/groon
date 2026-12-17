/** 차트 위 그리기 도구 상호작용 — 탭 그리기, 지우기, 손익비 핸들 드래그, 메모 입력. */
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type PointerEvent as ReactPointerEvent } from 'react'
import type { IChartApi, ISeriesApi } from 'lightweight-charts'
import type { TimeframeKey } from '../../lib/types'
import {
  MAX_TEXT_LENGTH,
  newDrawingId,
  type Drawing,
  type DrawPoint,
  type DrawTool,
  type RrDrawing,
} from '../../lib/chartDrawings'
import { defaultStop } from '../../lib/rr'
import { buildGeometry as buildGeometryFor, geometryKey, hitTestGeometry } from './geometry'
import type { ChartGeometry, RrHandleMode } from './types'

export interface UseChartDrawingsArgs {
  chartRef: MutableRefObject<IChartApi | null>
  candleRef: MutableRefObject<ISeriesApi<'Candlestick'> | null>
  mainHostRef: MutableRefObject<HTMLDivElement | null>
  overlayRef: MutableRefObject<SVGSVGElement | null>
  barStep: number
  originTime: number
  precision: number
  tool: DrawTool
  drawings: Drawing[]
  instId: string
  timeframe: TimeframeKey
  onAddDrawing: (drawing: Drawing) => void
  onEraseDrawing: (id: string) => void
  onEditDrawing: (drawing: Drawing) => void
  onBeginEdit: () => void
}

export interface TextDraft {
  x: number
  y: number
  anchor: DrawPoint
  value: string
}

export function useChartDrawings({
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
}: UseChartDrawingsArgs) {
  const dragRef = useRef<{ id: string; mode: RrHandleMode } | null>(null)

  const [geo, setGeo] = useState<ChartGeometry | null>(null)
  const geoRef = useRef<ChartGeometry | null>(null)
  geoRef.current = geo
  /** First anchor of a two-point shape still waiting for its second tap. */
  const [pending, setPending] = useState<DrawPoint | null>(null)
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null)

  const buildGeometry = useCallback((): ChartGeometry | null => {
    const chart = chartRef.current
    const series = candleRef.current
    const host = mainHostRef.current
    if (!chart || !series || !host || barStep <= 0) return null
    return buildGeometryFor({ chart, series, host, barStep, originTime, drawings, pending })
  }, [barStep, drawings, originTime, pending, chartRef, candleRef, mainHostRef])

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

  const hitTest = useCallback((x: number, y: number): string | null => hitTestGeometry(geoRef.current, x, y), [])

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
    [barStep, originTime, chartRef, candleRef],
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

  return {
    geo,
    pending,
    cursor,
    hoverId,
    textDraft,
    setTextDraft,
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
    commitText,
  }
}
