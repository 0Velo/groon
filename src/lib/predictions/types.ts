/**
 * 예측 시장(예측 탭) 타입 정의.
 *
 * 백엔드 계약 (Supabase):
 *   public.predictions       id, category, title, description, yes_label, no_label,
 *                            closes_at, resolves_at, status(open|locked|resolved|canceled),
 *                            outcome(yes|no|null), yes_pool, no_pool, fee_bps, created_by, created_at
 *   public.prediction_bets   id, prediction_id, discord_id, author, side, amount, payout, settled, created_at
 *   public.point_wallets     discord_id, username, points, is_member, has_tag, updated_at
 *   public.payout_requests   id, discord_id, author, sol_address, points, status(pending|processing|paid|failed),
 *                            tx_sig, error, created_at
 *   rpc place_prediction_bet(p_prediction_id, p_side, p_amount)
 *       request_sol_payout(p_sol_address, p_points)
 *       resolve_prediction(p_prediction_id, p_outcome)
 */

export type PredictionCategory = 'crypto' | 'macro' | 'politics' | 'etc'
export type PredictionStatus = 'open' | 'locked' | 'resolved' | 'canceled'
export type Side = 'yes' | 'no'
export type PayoutStatus = 'pending' | 'processing' | 'paid' | 'failed'

export interface Prediction {
  id: string
  category: PredictionCategory
  title: string
  description: string | null
  yesLabel: string
  noLabel: string
  closesAt: number
  resolvesAt: number | null
  status: PredictionStatus
  outcome: Side | null
  yesPool: number
  noPool: number
  feeBps: number
  createdAt: number
  /** 자동 업다운 마켓이면 'updown5' / 'updown15', 운영자가 만든 마켓이면 null. */
  autoKind?: string | null
  /** 자동 마켓의 OKX 종목 — 업다운은 '-USDT-SWAP', 목표가는 '-USDT'(현물). */
  autoInstId?: string | null
  /** 업다운 = 마켓이 열릴 때의 기준가, 목표가 = 목표 가격. */
  autoTargetPrice?: number | null
}

export interface MyBet {
  id: string
  predictionId: string
  side: Side
  amount: number
  payout: number | null
  settled: boolean
  createdAt: number
  /** 마켓 정보 — 5분 마켓이 목록(300개)에서 밀려나도 내역의 제목·결과가 깨지지 않게 함께 담는다. */
  predictionTitle?: string | null
  category?: PredictionCategory | null
  yesLabel?: string | null
  noLabel?: string | null
  predictionStatus?: PredictionStatus | null
  predictionOutcome?: Side | null
  closesAt?: number | null
  /** 정산 시각 — 연승 잭팟 계산·최근 회차 정렬에 쓴다. */
  resolvedAt?: number | null
  /** 자동 마켓 종류(updown5·updown15·price_*). 배지에 '코인 5분'처럼 적는다. */
  autoKind?: string | null
}

/** 연승 잭팟(3연승·5연승) 보너스 지급 기록 — 서버 streak_bonuses 행. */
export interface StreakBonus {
  id: string
  discordId: string
  predictionId: string
  streak: number
  points: number
  createdAt: number
}

/** 서버 기능 설정(groon_config) — 하우스 풀·연승 잭팟이 켜진 서버인지. */
export interface GroonConfig {
  /** 하우스 시드 비율(bps) — 2500 = 한쪽 풀의 25% */
  houseSeedBps: number
  /** 연승 잭팟 사용 */
  streakJackpot: boolean
}

export interface PointWallet {
  discordId: string
  username: string | null
  points: number
  isMember: boolean
  hasTag: boolean
}

export interface PayoutRequest {
  id: string
  solAddress: string
  points: number
  status: PayoutStatus
  txSig: string | null
  error: string | null
  createdAt: number
}

export type LocalReason = 'offline' | 'missing' | 'error'

export interface PredictionFeed {
  mode: 'server' | 'local'
  localReason: LocalReason | null
  predictions: Prediction[]
  wallet: PointWallet | null
  bets: MyBet[]
  payouts: PayoutRequest[]
  /** 내 연승 잭팟 보너스 기록 (없으면 빈 배열). */
  streakBonuses: StreakBonus[]
  /** 하우스 풀·연승 잭팟 설정. null 이면 서버에 아직 v095 SQL 이 적용되지 않은 것 — UI 를 켜지 않는다. */
  config: GroonConfig | null
}

export interface CreateDraftLike {
  category: PredictionCategory
  title: string
  yesLabel: string
  noLabel: string
  closesAt: number
  /** 자동 정산(코인 목표가) — 비우면 수동 예측. */
  auto?: { coin: 'BTC' | 'ETH' | 'SOL'; direction: 'above' | 'below'; targetPrice: number } | null
}

export type BetError = 'GUEST' | 'INSUFFICIENT' | 'CLOSED' | 'AMOUNT' | 'NETWORK'
export type PayoutError = 'GUEST' | 'INSUFFICIENT' | 'MIN' | 'ADDRESS' | 'NOT_ELIGIBLE' | 'NETWORK'
export type ResolveError = 'FORBIDDEN' | 'ALREADY' | 'NETWORK'

export type BetState = 'pending' | 'win' | 'refund' | 'lose'

export interface BetSummary {
  total: number
  pending: number
  settled: number
  wins: number
  losses: number
  refunds: number
  staked: number
  returned: number
  net: number
  /** 당첨·미적중으로 끝난 건 중 당첨 비율(%). 정산 전이면 null. */
  hitRate: number | null
}

export interface OpenAutoMarket {
  /** 종목 베이스 — 'BTC-USDT-SWAP' → 'BTC'. */
  base: string
  /** updown5 · updown15 · price_above · price_below … */
  kind: string
  closesAt: number
}
