import type { Candle } from './types'
import { t, type Lang } from './i18n'

export interface LinePoint {
  time: number
  value: number
}

export interface RsiMarker {
  time: number
  side: 'long' | 'short'
}

export interface Levels {
  high: number
  low: number
}

export type Trend = 'up' | 'down' | 'flat'

export interface Analysis {
  ema20: LinePoint[]
  ema200: LinePoint[]
  rsi: LinePoint[]
  rsiValue: number | null
  rsiMarkers: RsiMarker[]
  levels: Levels | null
  trend: Trend
  /** 한 줄 요약: '상승 추세 · RSI 34 눌림 구간' */
  summary: string
  trendLabel: string
  rsiLabel: string
}

const DAY = 86_400

export function emaSeries(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null)
  if (values.length < period) return out
  const k = 2 / (period + 1)
  let sum = 0
  for (let i = 0; i < period; i++) sum += values[i]
  let prev = sum / period
  out[period - 1] = prev
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k)
    out[i] = prev
  }
  return out
}

export function rsiSeries(values: number[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null)
  if (values.length <= period) return out

  let gain = 0
  let loss = 0
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1]
    if (diff >= 0) gain += diff
    else loss -= diff
  }
  let avgGain = gain / period
  let avgLoss = loss / period
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss)

  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1]
    const g = diff > 0 ? diff : 0
    const l = diff < 0 ? -diff : 0
    avgGain = (avgGain * (period - 1) + g) / period
    avgLoss = (avgLoss * (period - 1) + l) / period
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss)
  }
  return out
}

function toPoints(candles: Candle[], values: (number | null)[]): LinePoint[] {
  const out: LinePoint[] = []
  for (let i = 0; i < candles.length; i++) {
    const v = values[i]
    if (v !== null && isFinite(v)) out.push({ time: candles[i].time, value: v })
  }
  return out
}

/** RSI crosses: up through 30 marks a long, down through 70 marks a short. */
function rsiCrossMarkers(candles: Candle[], rsi: (number | null)[]): RsiMarker[] {
  const out: RsiMarker[] = []
  for (let i = 1; i < candles.length; i++) {
    const prev = rsi[i - 1]
    const cur = rsi[i]
    if (prev === null || cur === null) continue
    if (prev < 30 && cur >= 30) out.push({ time: candles[i].time, side: 'long' })
    else if (prev > 70 && cur <= 70) out.push({ time: candles[i].time, side: 'short' })
  }
  return out.slice(-10)
}

/** High / low of the trailing 24 hours, in candle terms. */
export function trailing24hLevels(candles: Candle[]): Levels | null {
  if (!candles.length) return null
  const lastTime = candles[candles.length - 1].time
  const window = candles.filter((c) => c.time >= lastTime - DAY)
  const bars = window.length >= 4 ? window : candles
  let high = -Infinity
  let low = Infinity
  for (const c of bars) {
    if (c.high > high) high = c.high
    if (c.low < low) low = c.low
  }
  return isFinite(high) && isFinite(low) ? { high, low } : null
}

function describe(trend: Trend, rsi: number | null, lang: Lang = 'ko'): { trendLabel: string; rsiLabel: string } {
  const trendLabel = trend === 'up' ? t('ind.up', undefined, lang) : trend === 'down' ? t('ind.down', undefined, lang) : t('ind.flat', undefined, lang)

  if (rsi === null) return { trendLabel, rsiLabel: t('ind.rsiCalc', undefined, lang) }

  const r = Math.round(rsi)
  if (rsi >= 70) return { trendLabel, rsiLabel: t('ind.rsiOverbought', { r }, lang) }
  if (rsi <= 30) return { trendLabel, rsiLabel: t('ind.rsiOversold', { r }, lang) }
  if (trend === 'up' && rsi < 45) return { trendLabel, rsiLabel: t('ind.rsiPullback', { r }, lang) }
  if (trend === 'down' && rsi > 55) return { trendLabel, rsiLabel: t('ind.rsiBounce', { r }, lang) }
  return { trendLabel, rsiLabel: t('ind.rsiNeutral', { r }, lang) }
}

export function analyze(candles: Candle[], lang: Lang = 'ko'): Analysis {
  const closes = candles.map((c) => c.close)
  const ema20Raw = emaSeries(closes, 20)
  const ema200Raw = emaSeries(closes, 200)
  const rsiRaw = rsiSeries(closes, 14)

  const rsiTail = [...rsiRaw].reverse().find((v) => v !== null) ?? null
  const ema20Tail = [...ema20Raw].reverse().find((v) => v !== null) ?? null
  const ema200Tail = [...ema200Raw].reverse().find((v) => v !== null) ?? null
  const last = closes.length ? closes[closes.length - 1] : null

  let trend: Trend = 'flat'
  if (last !== null && ema20Tail !== null && ema200Tail !== null) {
    if (last > ema200Tail && ema20Tail > ema200Tail) trend = 'up'
    else if (last < ema200Tail && ema20Tail < ema200Tail) trend = 'down'
  }

  const { trendLabel, rsiLabel } = describe(trend, rsiTail, lang)

  return {
    ema20: toPoints(candles, ema20Raw),
    ema200: toPoints(candles, ema200Raw),
    rsi: toPoints(candles, rsiRaw),
    rsiValue: rsiTail,
    rsiMarkers: rsiCrossMarkers(candles, rsiRaw),
    levels: trailing24hLevels(candles),
    trend,
    trendLabel,
    rsiLabel,
    summary: `${trendLabel} · ${rsiLabel}`,
  }
}
