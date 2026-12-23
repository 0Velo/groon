import type { Candle, TimeframeKey } from './types'

/**
 * Groon v0.16.6 — 쉬운 모드 라인 차트 계산(순수 함수).
 * 캔들 종가만 이어 부드러운 곡선(카테시안 Catmull-Rom → 큐빅 베지어)으로 그리고,
 * 터치 툴팁은 가장 가까운 점을 고른다. DOM/캔버스 접근은 EasyPriceChart 가 맡는다.
 */
export interface EasyPoint {
  time: number
  value: number
}

export interface EasyScaledPoint {
  x: number
  y: number
  time: number
  value: number
}

export interface EasyPadding {
  top: number
  right: number
  bottom: number
  left: number
}

export const EASY_CHART_PADDING: EasyPadding = { top: 18, right: 12, bottom: 12, left: 12 }

/** 쉬운 라인 차트에 쓸 최근 점 개수 — 320봉을 다 그리면 너무 촘촘하다. */
export const EASY_SERIES_MAX_POINTS = 120

/** 캔들 종가 시리즈 — 실시간 가격이 있으면 마지막 점을 그 가격으로 덮는다. */
export function buildEasySeries(
  candles: Candle[],
  livePrice?: number,
  maxPoints: number = EASY_SERIES_MAX_POINTS,
): EasyPoint[] {
  const limit = Math.max(2, Math.floor(maxPoints))
  const tail = candles.length > limit ? candles.slice(candles.length - limit) : candles
  const series: EasyPoint[] = tail.map((candle) => ({ time: candle.time, value: candle.close }))
  if (
    series.length &&
    typeof livePrice === 'number' &&
    Number.isFinite(livePrice) &&
    livePrice > 0
  ) {
    series[series.length - 1] = { ...series[series.length - 1], value: livePrice }
  }
  return series
}

/** 보이는 기간의 첫 점보다 끝 점이 높으면 상승(빨강), 낮으면 하락(파랑), 같으면 flat. */
export function easySeriesTone(series: EasyPoint[]): 'up' | 'down' | 'flat' {
  if (series.length < 2) return 'flat'
  const first = series[0].value
  const last = series[series.length - 1].value
  if (last > first) return 'up'
  if (last < first) return 'down'
  return 'flat'
}

/** 값 → 픽셀 좌표. 위아래 여유 6% 를 둬 곡선이 카드 밖으로 잘리지 않게 한다. */
export function scaleEasySeries(
  series: EasyPoint[],
  width: number,
  height: number,
  padding: EasyPadding = EASY_CHART_PADDING,
): EasyScaledPoint[] {
  if (!series.length || !(width > 0) || !(height > 0)) return []
  const values = series.map((point) => point.value)
  let min = Math.min(...values)
  let max = Math.max(...values)
  if (min === max) {
    const bump = Math.abs(min) * 0.01 || 1
    min -= bump
    max += bump
  }
  const span = max - min
  const paddedMin = min - span * 0.06
  const paddedMax = max + span * 0.06
  const usableW = Math.max(1, width - padding.left - padding.right)
  const usableH = Math.max(1, height - padding.top - padding.bottom)
  return series.map((point, index) => ({
    time: point.time,
    value: point.value,
    x:
      series.length === 1
        ? padding.left + usableW / 2
        : padding.left + (usableW * index) / (series.length - 1),
    y: padding.top + usableH * (1 - (point.value - paddedMin) / (paddedMax - paddedMin)),
  }))
}

/** 카테시안 Catmull-Rom → 큐빅 베지어 SVG path. 점 1개면 점만 찍는다. */
export function smoothPath(points: { x: number; y: number }[]): string {
  if (!points.length) return ''
  const first = points[0]
  if (points.length === 1) return `M ${first.x.toFixed(2)} ${first.y.toFixed(2)}`
  let d = `M ${first.x.toFixed(2)} ${first.y.toFixed(2)}`
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] ?? points[i]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[i + 2] ?? p2
    const c1x = p1.x + (p2.x - p0.x) / 6
    const c1y = p1.y + (p2.y - p0.y) / 6
    const c2x = p2.x - (p3.x - p1.x) / 6
    const c2y = p2.y - (p3.y - p1.y) / 6
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`
  }
  return d
}

/** 곡선 아래를 바닥(baseY)까지 채우는 그라데이션 영역 path. */
export function easyAreaPath(points: { x: number; y: number }[], baseY: number): string {
  if (!points.length) return ''
  const line = smoothPath(points)
  const first = points[0]
  const last = points[points.length - 1]
  return `${line} L ${last.x.toFixed(2)} ${baseY.toFixed(2)} L ${first.x.toFixed(2)} ${baseY.toFixed(2)} Z`
}

/** 터치/마우스 x 좌표에서 가장 가까운 점 인덱스. */
export function nearestPointIndex(points: { x: number }[], x: number): number {
  if (!points.length) return -1
  let best = 0
  let bestDist = Infinity
  for (let i = 0; i < points.length; i += 1) {
    const dist = Math.abs(points[i].x - x)
    if (dist < bestDist) {
      bestDist = dist
      best = i
    }
  }
  return best
}

/** 큰 가격 표기 — `$94,210` 처럼 불필요한 소수점 0 은 뺀다. */
export function formatEasyPrice(price: number, precision: number): string {
  if (!Number.isFinite(price)) return '—'
  const p = Math.max(0, Math.min(8, Math.floor(precision)))
  const fixed = price.toLocaleString('en-US', { minimumFractionDigits: p, maximumFractionDigits: p })
  if (p > 0 && fixed.includes('.')) {
    return `$${fixed.replace(/0+$/, '').replace(/\.$/, '')}`
  }
  return `$${fixed}`
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** 툴팁용 짧은 시각 표기. */
export function formatEasyPointTime(timeSec: number, timeframe: TimeframeKey): string {
  if (!Number.isFinite(timeSec)) return ''
  const date = new Date(timeSec * 1000)
  const monthDay = `${date.getMonth() + 1}월 ${date.getDate()}일`
  if (timeframe === '1w') return `${date.getFullYear()}년 ${monthDay}`
  if (timeframe === '1h') return `${monthDay} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  return monthDay
}
