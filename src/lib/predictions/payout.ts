/** 풀·배당·수수료 계산. 정산(로컬·서버)과 화면 예상 배당이 함께 쓰는 단일 규칙. */
import type { Prediction, Side } from './types'

const SOL_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export function isSolAddress(value: string): boolean {
  return SOL_ADDRESS_RE.test(value.trim())
}

/** 수수료율(0~0.99) — fee_bps 는 1/10000 단위, 음수는 0, 상한 99%. */
export function feeRateOf(feeBps: number | null | undefined): number {
  return Math.min(9_900, Math.max(0, feeBps || 0)) / 10_000
}

/** 5% 수수료(fee_bps) 반영 예상 수익 — 이기면 amount × total / winning. */
export function expectedPayout(prediction: Prediction, side: Side, amount: number): number {
  if (amount <= 0) return 0
  const winning = (side === 'yes' ? prediction.yesPool : prediction.noPool) + amount
  const total = prediction.yesPool + prediction.noPool + amount
  const fee = feeRateOf(prediction.feeBps)
  if (winning <= 0) return 0
  return Math.floor((amount * total) / winning * (1 - fee))
}

export function multiplierOf(prediction: Prediction, side: Side, amount: number): number {
  if (amount <= 0) return 0
  return expectedPayout(prediction, side, amount) / amount
}

export function yesPercent(prediction: Prediction): number {
  const total = prediction.yesPool + prediction.noPool
  if (total <= 0) return 50
  return Math.round((prediction.yesPool / total) * 100)
}
