import type { Candle } from './types'

/** Keep the series bounded exactly like the REST snapshot does. */
export const MAX_CANDLES = 400

/**
 * Merge one candle into the list: replace the bar with the same open time,
 * append when it is newer, patch in place when it fills a hole.
 */
export function mergeCandle(list: Candle[], candle: Candle): Candle[] {
  if (!list.length) return [candle]
  const last = list[list.length - 1]
  if (candle.time === last.time) return [...list.slice(0, -1), { ...last, ...candle }]
  if (candle.time > last.time) return [...list, candle].slice(-MAX_CANDLES)
  const index = list.findIndex((c) => c.time === candle.time)
  if (index < 0) return list
  const next = list.slice()
  next[index] = { ...next[index], ...candle }
  return next
}

/**
 * Fold a live price tick into the newest candle.
 *
 * The bar is decided from the candle's own open time, never from the wall
 * clock: a tick belongs to the last bar until `last.time + barSeconds`, and
 * only after that does a new bar open. A skewed or lagging ticker therefore
 * can never rewind the series or spawn a bar in the future.
 *
 * Returns the candle to hand to `series.update()` — the same bar with a new
 * close/high/low, or a brand-new bar — and `null` when the tick is too old or
 * carries no usable price.
 */
export function tickCandle(last: Candle, price: number, tsSeconds: number, barSeconds: number): Candle | null {
  if (!isFinite(price) || price <= 0 || !isFinite(barSeconds) || barSeconds <= 0) return null
  if (!isFinite(last.time)) return null
  // More than one bar behind the series: this tick says nothing new.
  if (isFinite(tsSeconds) && tsSeconds < last.time - barSeconds) return null

  if (!isFinite(tsSeconds) || tsSeconds < last.time + barSeconds) {
    const high = Math.max(last.high, price)
    const low = Math.min(last.low, price)
    if (high === last.high && low === last.low && price === last.close) return null
    return { ...last, high, low, close: price }
  }

  return {
    time: last.time + barSeconds,
    open: last.close,
    high: Math.max(last.close, price),
    low: Math.min(last.close, price),
    close: price,
    volume: 0,
  }
}
