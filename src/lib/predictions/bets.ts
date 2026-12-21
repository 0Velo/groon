/** 내 베팅 내역 — 상태 배지·요약. */
import type { BetState, BetSummary, MyBet } from './types'
import { categoryLabel } from './format'
import { marketWinStreak } from './streak'

/**
 * 정산 결과 — 돌려받은 P 가 건 P 보다 많으면 당첨, 0 이면 미적중,
 * 그 사이는 환불(취소 마켓은 건 만큼, 수수료·단독 베팅은 조금 적게).
 */
export function betStateOf(bet: MyBet): BetState {
  if (!bet.settled) return 'pending'
  const payout = bet.payout ?? 0
  if (payout > bet.amount) return 'win'
  if (payout > 0) return 'refund'
  return 'lose'
}

/** 마감은 됐는데 아직 정산 전인가 — '정산 중'과 '대기 중'을 가른다. */
export function isSettling(bet: MyBet, now = Date.now()): boolean {
  if (bet.settled) return false
  if (bet.predictionStatus === 'locked' || bet.predictionStatus === 'resolved') return true
  return typeof bet.closesAt === 'number' && bet.closesAt > 0 && bet.closesAt <= now
}

/** 내가 고른 쪽의 라벨 — 마켓 라벨(넘는다/못 넘는다)이 있으면 그걸 쓴다. */
export function betSideLabel(bet: MyBet): string {
  const label = bet.side === 'yes' ? bet.yesLabel : bet.noLabel
  return label?.trim() || (bet.side === 'yes' ? 'YES' : 'NO')
}

/** 마켓 종류 배지 — 자동 마켓은 '코인 5분'처럼 적는다(카드와 같은 규칙). */
export function betMarketLabel(bet: MyBet): string {
  const kind = bet.autoKind ?? ''
  if (kind === 'updown5') return '코인 5분'
  if (kind === 'updown15') return '코인 15분'
  if (kind.startsWith('price_')) return '코인 목표가'
  return bet.category ? categoryLabel(bet.category) : '예측'
}

/** 최근 회차 한 줄 — 예측 탭 상단 `최근 5회` 아코디언이 쓴다. */
export interface RecentRound {
  id: string
  /** 마켓 id — 연승 잭팟 마커를 붙일 때 쓴다. */
  predictionId: string
  title: string
  sideLabel: string
  state: BetState
  /** 돌려받은 P ÷ 건 P — 당첨 회차의 배수(예: 1.74x). 정산 전이면 null. */
  multiple: number | null
  amount: number
  payout: number
  createdAt: number
}

/** 정산된 베팅을 최신순으로 — 최근 N회 결과. */
export function recentRounds(bets: MyBet[], limit = 5): RecentRound[] {
  return bets
    .filter((bet) => bet.settled)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, limit)
    .map((bet) => ({
      id: bet.id,
      predictionId: bet.predictionId,
      title: bet.predictionTitle?.trim() || betMarketLabel(bet),
      sideLabel: betSideLabel(bet),
      state: betStateOf(bet),
      multiple: bet.amount > 0 ? Math.max(0, bet.payout ?? 0) / bet.amount : null,
      amount: bet.amount,
      payout: Math.max(0, bet.payout ?? 0),
      createdAt: bet.createdAt,
    }))
}

/**
 * 연속 적중 횟수 — 마켓 한 판 단위(정산 순손익 기준)로 최신부터 거슬러 올라가며 센다.
 * 환불(취소·단독 베팅)은 승리도 패배도 아니므로 건너뛴다.
 * 같은 마켓에 양쪽으로 걸어 연승을 만드는 걸 막기 위해 베팅 건이 아닌 마켓으로 센다.
 */
export function winStreak(bets: MyBet[]): number {
  return marketWinStreak(bets)
}

/** 내역 시트 상단 3칸 — 건수·적중률·순손익은 모두 정산 기준이다. */
export function summarizeBets(bets: MyBet[]): BetSummary {
  const summary: BetSummary = {
    total: bets.length,
    pending: 0,
    settled: 0,
    wins: 0,
    losses: 0,
    refunds: 0,
    staked: 0,
    returned: 0,
    net: 0,
    hitRate: null,
  }
  for (const bet of bets) {
    summary.staked += bet.amount
    const state = betStateOf(bet)
    if (state === 'pending') {
      summary.pending += 1
      continue
    }
    summary.settled += 1
    summary.returned += Math.max(0, bet.payout ?? 0)
    summary.net += Math.max(0, bet.payout ?? 0) - bet.amount
    if (state === 'win') summary.wins += 1
    else if (state === 'refund') summary.refunds += 1
    else summary.losses += 1
  }
  const decided = summary.wins + summary.losses
  summary.hitRate = decided > 0 ? Math.round((summary.wins / decided) * 100) : null
  return summary
}

/** 오늘(로컬 자정 이후) 정산된 베팅의 순손익 합 — 지갑·예측 탭의 '오늘 손익'. */
export function todayNet(bets: MyBet[], now = Date.now()): number {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const from = start.getTime()
  let net = 0
  for (const bet of bets) {
    if (!bet.settled) continue
    const at = bet.resolvedAt ?? bet.createdAt
    if (at < from) continue
    net += Math.max(0, bet.payout ?? 0) - bet.amount
  }
  return net
}

/** 오늘 베팅한 건수 — 지갑 탭 '오늘의 미션' 판정. */
export function todayBetCount(bets: MyBet[], now = Date.now(), filter?: (bet: MyBet) => boolean): number {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const from = start.getTime()
  return bets.filter((bet) => bet.createdAt >= from && (!filter || filter(bet))).length
}
