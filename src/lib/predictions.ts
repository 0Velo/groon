/**
 * 예측 시장(예측 탭) 데이터 계층 — 공개 진입점(barrel).
 *
 * 역할별 모듈로 나눈 구현을 그대로 다시 내보낸다(호출부 import 경로 유지):
 *   predictions/types.ts   타입 계약
 *   predictions/format.ts  포인트·라벨 표기
 *   predictions/payout.ts  풀·배당·수수료 계산, 주소 검증
 *   predictions/bets.ts    내 베팅 상태·요약
 *   predictions/rows.ts    서버 row → 화면 모델
 *   predictions/local.ts   로컬 시험 모드(localStorage 지갑·시뮬레이션)
 *   predictions/api.ts     Supabase 조회·RPC·Realtime 공개 API
 */

export type {
  PredictionCategory,
  PredictionStatus,
  Side,
  PayoutStatus,
  Prediction,
  MyBet,
  PointWallet,
  PayoutRequest,
  LocalReason,
  PredictionFeed,
  CreateDraftLike,
  BetError,
  PayoutError,
  ResolveError,
  BetState,
  BetSummary,
  OpenAutoMarket,
  StreakBonus,
  GroonConfig,
} from './predictions/types'

export {
  PAYOUT_MIN_POINTS,
  POINTS_PER_WON,
  AMOUNT_CHIPS,
  wonOf,
  fmtPoints,
  fmtSignedPoints,
  categoryLabel,
  predictionLabel,
  isAutoPrediction,
  autoSettleHint,
} from './predictions/format'

export { isSolAddress, feeRateOf, expectedPayout, multiplierOf, yesPercent } from './predictions/payout'

export {
  betStateOf,
  isSettling,
  betSideLabel,
  betMarketLabel,
  summarizeBets,
  recentRounds,
  winStreak,
  todayNet,
  todayBetCount,
  type RecentRound,
} from './predictions/bets'

export {
  HOUSE_SEED_BPS,
  houseSeedOf,
  housePoolOf,
  effectivePayout,
  effectiveMultiplier,
  houseAppliesTo,
  effectiveFeeRate,
} from './predictions/house'

export {
  STREAK_MILESTONES,
  STREAK_BONUSES,
  isStreakMilestone,
  streakBonusOf,
  marketResults,
  marketWinStreak,
  currentStreakMarkets,
  streakMilestoneAt,
  milestoneHistory,
  nextStreakGoal,
  type StreakMilestone,
  type MarketResult,
  type StreakGoal,
} from './predictions/streak'

export {
  loadPredictionFeed,
  placeBet,
  requestPayout,
  createPrediction,
  resolvePrediction,
  loadOpenAutoMarkets,
  loadRecentPredictionBets,
  watchPredictions,
  watchMyBets,
  type RecentBetRow,
} from './predictions/api'
