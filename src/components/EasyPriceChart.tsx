import { ChartLine } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { Candle, TimeframeKey } from '../lib/types'
import { cn } from '../lib/format'
import {
  EASY_CHART_PADDING,
  buildEasySeries,
  easyAreaPath,
  easySeriesTone,
  formatEasyPointTime,
  formatEasyPrice,
  nearestPointIndex,
  scaleEasySeries,
  smoothPath,
} from '../lib/easyChart'

interface EasyPriceChartProps {
  candles: Candle[]
  timeframe: TimeframeKey
  precision: number
  livePrice?: number
  base: string
}

const FALLBACK_WIDTH = 340
const FALLBACK_HEIGHT = 220

/**
 * Groon v0.16.6 — 쉬운 모드용 부드러운 라인 차트(SVG).
 * 캔들·RSI·거시 지표 없이 종가만 그라데이션과 함께 잇고,
 * 터치/마우스로 가까운 점의 가격을 툴팁으로 보여 준다.
 * 세로 드래그는 페이지 스크롤(touch-action: pan-y) — v0.16.1 핫픽스 유지.
 */
export function EasyPriceChart({ candles, timeframe, precision, livePrice, base }: EasyPriceChartProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const draggingRef = useRef(false)
  const [size, setSize] = useState({ width: FALLBACK_WIDTH, height: FALLBACK_HEIGHT })
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const gradientId = useId().replace(/:/g, '')

  useEffect(() => {
    const host = wrapRef.current
    if (!host) return
    const apply = () => {
      const width = Math.round(host.clientWidth)
      const height = Math.round(host.clientHeight)
      if (width > 0 && height > 0) {
        setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
      }
    }
    apply()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(apply)
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  const series = useMemo(() => buildEasySeries(candles, livePrice), [candles, livePrice])
  const tone = useMemo(() => easySeriesTone(series), [series])
  const points = useMemo(
    () => scaleEasySeries(series, size.width, size.height, EASY_CHART_PADDING),
    [series, size.width, size.height],
  )
  const linePath = useMemo(() => smoothPath(points), [points])
  const areaPath = useMemo(() => easyAreaPath(points, size.height), [points, size.height])
  const lastPoint = points.length ? points[points.length - 1] : null
  const activePoint =
    hoverIndex !== null && hoverIndex >= 0 && hoverIndex < points.length ? points[hoverIndex] : null

  // 캔들이 바뀌면 이전 툴팁 인덱스가 범위 밖일 수 있다.
  useEffect(() => {
    setHoverIndex((prev) => (prev !== null && prev >= points.length ? null : prev))
  }, [points.length])

  const updateHover = (clientX: number) => {
    const host = wrapRef.current
    if (!host || !points.length) return
    const rect = host.getBoundingClientRect()
    const x = clientX - rect.left
    const index = nearestPointIndex(points, x)
    if (index >= 0) setHoverIndex(index)
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    draggingRef.current = true
    updateHover(event.clientX)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' || draggingRef.current) updateHover(event.clientX)
  }

  const handlePointerUp = () => {
    draggingRef.current = false
  }

  const handlePointerLeave = (event: ReactPointerEvent<HTMLDivElement>) => {
    draggingRef.current = false
    if (event.pointerType === 'mouse') setHoverIndex(null)
  }

  const handlePointerCancel = () => {
    draggingRef.current = false
  }

  const tooltipLeft = activePoint
    ? Math.min(Math.max(activePoint.x, 56), Math.max(56, size.width - 56))
    : 0
  const tooltipTop = activePoint ? Math.max(6, activePoint.y - 52) : 0

  return (
    <div
      ref={wrapRef}
      className={cn('easy-chart', `easy-chart--${tone}`)}
      data-easy-chart
      data-easy-points={points.length}
      data-easy-tone={tone}
      data-easy-last={lastPoint ? String(lastPoint.value) : undefined}
      role="img"
      aria-label={`${base} 가격 흐름 차트`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      onPointerCancel={handlePointerCancel}
    >
      {points.length >= 2 ? (
        <svg
          className="easy-chart-svg"
          width={size.width}
          height={size.height}
          viewBox={`0 0 ${size.width} ${size.height}`}
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.24" />
              <stop offset="70%" stopColor="currentColor" stopOpacity="0.06" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>

          {[0.25, 0.5, 0.75].map((ratio) => (
            <line
              key={ratio}
              className="easy-chart-grid"
              x1={EASY_CHART_PADDING.left}
              x2={size.width - EASY_CHART_PADDING.right}
              y1={EASY_CHART_PADDING.top + (size.height - EASY_CHART_PADDING.top - EASY_CHART_PADDING.bottom) * ratio}
              y2={EASY_CHART_PADDING.top + (size.height - EASY_CHART_PADDING.top - EASY_CHART_PADDING.bottom) * ratio}
            />
          ))}

          <path className="easy-chart-area" d={areaPath} fill={`url(#${gradientId})`} />
          <path className="easy-chart-line" d={linePath} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />

          {activePoint ? (
            <>
              <line
                className="easy-chart-guide"
                x1={activePoint.x}
                x2={activePoint.x}
                y1={EASY_CHART_PADDING.top - 6}
                y2={size.height - EASY_CHART_PADDING.bottom}
              />
              <circle className="easy-chart-dot" cx={activePoint.x} cy={activePoint.y} r={5} />
            </>
          ) : null}

          {lastPoint ? (
            <>
              <circle className="easy-chart-dot easy-chart-dot--last" cx={lastPoint.x} cy={lastPoint.y} r={4.5} />
              <circle className="easy-chart-pulse" cx={lastPoint.x} cy={lastPoint.y} r={4.5} />
            </>
          ) : null}
        </svg>
      ) : (
        <div className="easy-chart-empty">
          <ChartLine size={20} strokeWidth={1.6} aria-hidden="true" />
          <span>가격 흐름을 준비하는 중이에요</span>
        </div>
      )}

      {activePoint ? (
        <div
          className="easy-chart-tooltip"
          data-easy-tooltip
          style={{ left: `${tooltipLeft}px`, top: `${tooltipTop}px` }}
        >
          <b className="num">{formatEasyPrice(activePoint.value, precision)}</b>
          <span>{formatEasyPointTime(activePoint.time, timeframe)}</span>
        </div>
      ) : null}
    </div>
  )
}
