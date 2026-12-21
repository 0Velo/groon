/**
 * 예측 '환불 방지' 하우스 풀 — 한쪽에만 베팅이 있으면 반대편에 소액 하우스 시드를 깐다.
 *
 * 서버 `resolve_prediction` (supabase/v095_house_pool_streak.sql) 과 같은 규칙:
 *   · 한쪽 풀만 있을 때, 그 풀의 25% (`HOUSE_SEED_BPS = 2500`)를 빈 반대편에 하우스가 건다.
 *   · 맞히면 하우스 시드가 섞인 판돈을 받아 환불(0.95x)이 아니라 수익이 난다.
 *   · 틀리면 하우스가 그 판을 가져간다(기존처럼 전액 환불되지 않는다).
 *
 * 서버 설정(groon_config.house_seed_bps)이 없는 환경에서는 UI 가 이 계산을 쓰지 않는다.
 */
import type { Prediction, Side } from './types'
import { expectedPayout, feeRateOf } from './payout'

export const HOUSE_SEED_BPS = 2_500

/** 하우스 시드 — 한쪽 풀의 25% (내림). 풀이 없으면 0. */
export function houseSeedOf(pool: number, seedBps = HOUSE_SEED_BPS): number {
  if (!(pool > 0)) return 0
  return Math.floor((pool * Math.max(0, seedBps)) / 10_000)
}

/**
 * 지금 마켓에 깔려 있는(또는 내가 베팅하면 깔릴) 하우스 풀.
 * 한쪽 풀만 있으면 반대편에 houseSeedOf(그 풀). 양쪽 다 있거나 둘 다 0 이면 null.
 */
export function housePoolOf(
  prediction: Pick<Prediction, 'yesPool' | 'noPool'>,
  seedBps = HOUSE_SEED_BPS,
): { side: Side; amount: number } | null {
  const { yesPool, noPool } = prediction
  if (yesPool > 0 && noPool === 0) {
    const amount = houseSeedOf(yesPool, seedBps)
    return amount > 0 ? { side: 'no', amount } : null
  }
  if (noPool > 0 && yesPool === 0) {
    const amount = houseSeedOf(noPool, seedBps)
    return amount > 0 ? { side: 'yes', amount } : null
  }
  return null
}

/**
 * 하우스 풀을 반영한 예상 정산액(P).
 *  · 반대쪽 풀이 이미 있으면 기존 파리뮤추얼(expectedPayout) 그대로.
 *  · 반대쪽이 0 이면 내 베팅을 더한 '내 쪽 풀'의 25%를 하우스가 반대편에 채워 정산한다.
 *    (서버 resolve_prediction 의 branch 와 같은 수식 — fee 는 floored)
 */
export function effectivePayout(
  prediction: Pick<Prediction, 'yesPool' | 'noPool' | 'feeBps'>,
  side: Side,
  amount: number,
  seedBps = HOUSE_SEED_BPS,
): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0
  const myPool = (side === 'yes' ? prediction.yesPool : prediction.noPool) + amount
  const otherPool = side === 'yes' ? prediction.noPool : prediction.yesPool
  if (otherPool > 0) {
    return expectedPayout(prediction as Prediction, side, amount)
  }
  const seed = houseSeedOf(myPool, seedBps)
  const total = myPool + seed
  const fee = Math.floor((total * Math.max(0, Math.min(9_900, prediction.feeBps || 0))) / 10_000)
  const dist = total - fee
  if (myPool <= 0) return 0
  return Math.floor((amount * dist) / myPool)
}

/** 하우스 풀 반영 배수 — effectivePayout ÷ amount. */
export function effectiveMultiplier(
  prediction: Pick<Prediction, 'yesPool' | 'noPool' | 'feeBps'>,
  side: Side,
  amount: number,
  seedBps = HOUSE_SEED_BPS,
): number {
  if (!(amount > 0)) return 0
  return effectivePayout(prediction, side, amount, seedBps) / amount
}

/** 이 마켓에 하우스 풀이 붙는가 — 한쪽 풀만 있는 상태(또는 첫 베팅). 설명 문구용. */
export function houseAppliesTo(prediction: Pick<Prediction, 'yesPool' | 'noPool'>, side: Side): boolean {
  const other = side === 'yes' ? prediction.noPool : prediction.yesPool
  return other === 0
}

/** 최소 100P·최대 하한 안에서 정산 예상 수익(수수료 반영) — 카드 힌트와 같은 계산. */
export function effectiveFeeRate(prediction: Pick<Prediction, 'feeBps'>): number {
  return feeRateOf(prediction.feeBps)
}
