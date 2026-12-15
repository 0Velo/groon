import { useEffect, useId, useMemo, useState } from 'react'
import type { Candle, TimeframeKey } from '../lib/types'
import { fetchCandlesCached } from '../lib/okx'
import { cn } from '../lib/format'
import type { AutoTone } from '../lib/autoMarket'

interface PredictMiniChartProps {
  instId: string
  /** updown5 · updown15 · price_above … */
  kind: string
  /** 가로 점선값 — 업다운은 기준가, 목표가는 목표 가격. */
  line: number | null
  /** 실시간 현재가. 들어오면 선 끝에 붙여 지금 위치를 그린다. */
  live: number | undefined
  tone: AutoTone
  /** 화면에 보이지 않거나 마감된 카드는 폴링을 멈춘다(배터리·API 절약). */
  paused: boolean
}

const VIEW_W = 100
const VIEW_H = 44
/** 선·도트가 오른쪽 끝에서 잘리지 않도록 4%를 남긴다. */
const PLOT_W = 96

/**
 * 예측 카드 안의 미니 라인 차트.
 *
 * canvas 인스턴스를 카드마다 만들지 않고 SVG 한 장으로 그린다 —
 * 선은 `vector-effect: non-scaling-stroke` 라 가로로 늘려도 두께가 일정하다.
 * 캔들은 공개 REST(`/api/v5/market/candles`)에서 받아 모듈 캐시에 담고,
 * 업다운 5·15분은 1분봉 20개(30초 TTL), 목표가 마켓은 1시간봉 72개(5분 TTL)를 쓴다.
 */
export function PredictMiniChart({ instId, kind, line, live, tone, paused }: PredictMiniChartProps) {
  const updown = kind === 'updown5' || kind === 'updown15'
  const timeframe: TimeframeKey = updown ? '1m' : '1h'
  const limit = updown ? 20 : 72
  const ttl = updown ? 30_000 : 300_000
  const refresh = updown ? 30_000 : 120_000
  const [candles, setCandles] = useState<Candle[]>([])
  const gradientId = useId().replace(/:/g, '')

  useEffect(() => {
    let alive = true
    const load = () => {
      fetchCandlesCached(instId, timeframe, limit, ttl)
        .then((list) => {
          if (alive && list.length) setCandles(list)
        })
        .catch(() => {
          /* 시세가 안 오면 차트만 빠진다 — 카드 기능은 그대로 */
        })
    }
    load()
    if (paused) return () => { alive = false }
    const timer = window.setInterval(load, refresh)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [instId, timeframe, limit, ttl, refresh, paused])

  const geo = useMemo(() => {
    const closes = candles.map((candle) => candle.close).filter((value) => isFinite(value) && value > 0)
    const points = live !== undefined && live > 0 ? [...closes, live] : closes
    if (points.length < 2) return null
    const values = line !== null ? [...points, line] : points
    let lo = Math.min(...values)
    let hi = Math.max(...values)
    if (!(hi > lo)) {
      const bump = Math.max(Math.abs(lo) * 0.001, 1e-9)
      lo -= bump
      hi += bump
    }
    const pad = (hi - lo) * 0.12
    lo -= pad
    hi += pad
    const yOf = (value: number) => VIEW_H - ((value - lo) / (hi - lo)) * VIEW_H
    const xOf = (index: number) => (index / (points.length - 1)) * PLOT_W
    const path = points
      .map((value, index) => `${index ? 'L' : 'M'}${xOf(index).toFixed(2)},${yOf(value).toFixed(2)}`)
      .join(' ')
    const area = `${path} L${PLOT_W},${VIEW_H} L0,${VIEW_H} Z`
    const lastY = yOf(points[points.length - 1])
    return {
      path,
      area,
      lineY: line !== null ? yOf(line) : null,
      dotTop: (lastY / VIEW_H) * 100,
    }
  }, [candles, live, line])

  if (!geo) return null

  return (
    <div
      className={cn('pred-chart', `is-${tone}`)}
      role="img"
      aria-label={
        line !== null
          ? `최근 시세 차트 · 기준선 ${line}`
          : '최근 시세 차트'
      }
    >
      <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        {geo.lineY !== null ? (
          <line
            className="pred-chart-rule"
            x1="0"
            x2={PLOT_W}
            y1={geo.lineY}
            y2={geo.lineY}
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
        <path className="pred-chart-area" d={geo.area} fill={`url(#${gradientId})`} />
        <path className="pred-chart-line" d={geo.path} vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="pred-chart-dot" style={{ top: `${geo.dotTop}%` }} />
    </div>
  )
}
