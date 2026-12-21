/**
 * 예측 연승 잭팟 — 3연승·5연승 달성 시 보너스 포인트.
 *
 * 연승은 '베팅 한 건'이 아니라 '마켓 한 판' 단위로 센다(같은 마켓에 양쪽으로 걸어
 * 연승을 만드는 걸 막는다). 한 마켓의 정산 순손익 = 돌려받은 P − 건 P.
 *   · 순이익 > 0  → 적중(win)
 *   · 순손익 = 0  → 환불(refund) — 연승을 이어도 끊지도 않는다
 *   · 순손실 < 0  → 미적중(lose) — 연승 끊김
 *
 * 서버 `resolve_prediction` 안의 streak 계산과 같은 규칙이다.
 */
import type { MyBet } from './types'

export const STREAK_MILESTONES = [3, 5] as const
export type StreakMilestone = (typeof STREAK_MILESTONES)[number]

/** 3연승·5연승 잭팟 보너스(P). 서버 SQL 의 상수와 같게 맞춘다. */
export const STREAK_BONUSES: Record<StreakMilestone, number> = {
  3: 3_000,
  5: 10_000,
}

export interface MarketResult {
  predictionId: string
  title: string
  /** 돌려받은 P − 건 P */
  net: number
  state: 'win' | 'lose' | 'refund'
  /** 이 마켓의 정산(또는 마지막 베팅) 시각 — 최신순 정렬 기준. */
  at: number
  staked: number
  returned: number
  /** 이 마켓이 적중일 때의 배수(환불·미적중이면 null). */
  multiple: number | null
  /** 그 마켓에 가장 최근에 건 베팅 id — 최근 회차 표시와 잇기용. */
  lastBetId: string
}

export function isStreakMilestone(streak: number): streak is StreakMilestone {
  return streak === 3 || streak === 5
}

export function streakBonusOf(streak: number): number {
  return isStreakMilestone(streak) ? STREAK_BONUSES[streak] : 0
}

/** 정산된 베팅을 마켓(예측) 단위로 묶어 최신순 결과 — 연승 계산의 단일 기준. */
export function marketResults(bets: MyBet[]): MarketResult[] {
  const groups = new Map<
    string,
    { title: string; amount: number; payout: number; at: number; lastAt: number; lastBetId: string }
  >()
  for (const bet of bets) {
    if (!bet.settled) continue
    const key = bet.predictionId
    const payout = Math.max(0, bet.payout ?? 0)
    // 정산 시각(resolvedAt)이 있으면 그걸, 없으면 베팅 시각(로컬·구버전).
    const at = bet.resolvedAt && bet.resolvedAt > 0 ? bet.resolvedAt : bet.createdAt
    const group = groups.get(key)
    if (!group) {
      groups.set(key, {
        title: bet.predictionTitle?.trim() || '지난 예측',
        amount: bet.amount,
        payout,
        at,
        lastAt: bet.createdAt,
        lastBetId: bet.id,
      })
      continue
    }
    group.amount += bet.amount
    group.payout += payout
    group.at = Math.max(group.at, at)
    if (bet.createdAt >= group.lastAt) {
      group.lastAt = bet.createdAt
      group.lastBetId = bet.id
    }
  }
  return [...groups.entries()]
    .map(([predictionId, group]) => {
      const net = group.payout - group.amount
      return {
        predictionId,
        title: group.title,
        net,
        state: net > 0 ? 'win' : net < 0 ? 'lose' : 'refund',
        at: group.at,
        staked: group.amount,
        returned: group.payout,
        multiple: net > 0 && group.amount > 0 ? group.payout / group.amount : null,
        lastBetId: group.lastBetId,
      } satisfies MarketResult
    })
    .sort((a, b) => b.at - a.at || (a.predictionId < b.predictionId ? -1 : 1))
}

/** 지금 연승을 이어 가는 마켓들 — 최신부터, 환불은 건너뛰고 미적중에서 멈춘다. */
export function currentStreakMarkets(bets: MyBet[]): MarketResult[] {
  const list: MarketResult[] = []
  for (const round of marketResults(bets)) {
    if (round.state === 'refund') continue
    if (round.state === 'win') list.push(round)
    else break
  }
  return list
}

/** 연속 적중 마켓 수 — 최신 마켓부터 거슬러 올라가며 환불은 건너뛰고 미적중에서 멈춘다. */
export function marketWinStreak(bets: MyBet[]): number {
  return currentStreakMarkets(bets).length
}

/**
 * 특정 마켓이 연승 마일스톤(3·5)을 채웠는지 — 그 마켓 정산 직후의 연승을 계산한다.
 * 마켓이 아직 적중이 아니거나, 마일스톤이 아니면 null.
 */
export function streakMilestoneAt(bets: MyBet[], predictionId: string): { streak: StreakMilestone; points: number } | null {
  const rounds = marketResults(bets)
  const target = rounds.find((round) => round.predictionId === predictionId)
  if (!target || target.state !== 'win') return null
  // 목표 마켓보다 최신인 마켓 중 미적중이 있으면 목표 마켓은 이미 끊긴 연승이다.
  // 그 마켓이 정산된 시점의 연승 = 목표 마켓부터 더 오래된 쪽으로 이어지는 적중 수(환불은 건너뜀).
  let streak = 0
  let seen = false
  for (const round of rounds) {
    if (round.state === 'refund') continue
    if (!seen) {
      if (round.predictionId === predictionId) {
        seen = true
        streak = 1
      } else if (round.state === 'lose') {
        return null
      }
      continue
    }
    if (round.state === 'lose') break
    streak += 1
  }
  if (!seen || !isStreakMilestone(streak)) return null
  return { streak, points: STREAK_BONUSES[streak] }
}

/**
 * 정산 순서(오래된 → 최신)대로 연승을 세어, 3연승·5연승 마일스톤을 채운 마켓들.
 * 예측 탭 '최근 회차' 에서 그 판에 '잭팟' 표시를 달 때 쓴다.
 */
export function milestoneHistory(bets: MyBet[]): Map<string, { streak: StreakMilestone; points: number }> {
  const map = new Map<string, { streak: StreakMilestone; points: number }>()
  const chronological = [...marketResults(bets)].reverse()
  let streak = 0
  for (const round of chronological) {
    if (round.state === 'refund') continue
    if (round.state === 'lose') {
      streak = 0
      continue
    }
    streak += 1
    if (isStreakMilestone(streak)) {
      map.set(round.predictionId, { streak, points: STREAK_BONUSES[streak] })
    }
  }
  return map
}

export interface StreakGoal {
  /** 다음 목표 마일스톤 — 이미 5연승 이상이면 null */
  target: StreakMilestone | null
  /** 목표까지 남은 승수 */
  left: number
  points: number
}

/** 상단 잭팟 안내 — 다음 목표(3연승 → 5연승)와 남은 승수. */
export function nextStreakGoal(streak: number): StreakGoal {
  const s = Math.max(0, Math.floor(streak))
  if (s < 3) return { target: 3, left: 3 - s, points: STREAK_BONUSES[3] }
  if (s < 5) return { target: 5, left: 5 - s, points: STREAK_BONUSES[5] }
  return { target: null, left: 0, points: 0 }
}
