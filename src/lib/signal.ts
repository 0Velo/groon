import type { SignalItem, Side } from './types'
import { roundTo } from './format'

/** Leveraged PnL % of the position (not of the margin). Null when price is unknown. */
export function pnlPct(signal: Pick<SignalItem, 'side' | 'entry' | 'leverage'>, price: number | undefined | null): number | null {
  if (!price || !signal.entry) return null
  const move = ((price - signal.entry) / signal.entry) * 100
  return move * (signal.side === 'long' ? 1 : -1) * signal.leverage
}

export function riskReward(entry: number, tp: number, sl: number): number | null {
  const reward = Math.abs(tp - entry)
  const risk = Math.abs(entry - sl)
  if (!risk) return null
  return reward / risk
}

export function defaultTpSl(entry: number, side: Side, precision: number): { tp: number; sl: number } {
  const target = side === 'long' ? entry * 1.025 : entry * 0.975
  const stop = side === 'long' ? entry * 0.99 : entry * 1.01
  return { tp: roundTo(target, precision), sl: roundTo(stop, precision) }
}

/** Where the current price sits between SL (0) and TP (1). */
export function trackPosition(price: number | undefined, sl: number, tp: number): number | null {
  if (!price || tp === sl) return null
  return (price - sl) / (tp - sl)
}
