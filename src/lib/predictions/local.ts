/**
 * 로컬 시험 모드 (표가 없는 환경) — 목업 데이터와 localStorage 지갑.
 * 서버·로컬 시험 환경에서 같은 화면이 에러 표시 없이 그대로 동작한다.
 */
import type {
  BetError,
  GroonConfig,
  LocalReason,
  MyBet,
  PayoutError,
  PayoutRequest,
  Prediction,
  PredictionCategory,
  PredictionFeed,
  PredictionStatus,
  Side,
  StreakBonus,
} from './types'
import { PAYOUT_MIN_POINTS } from './format'
import { feeRateOf } from './payout'
import { comparePredictions, marketFieldsFromPrediction, num } from './rows'
import { HOUSE_SEED_BPS } from './house'
import { streakMilestoneAt } from './streak'

const LOCAL_KEY = 'tcapp.predict.v1'
const DEFAULT_LOCAL_POINTS = 128_000

export interface LocalState {
  seededAt: number
  points: number
  bets: MyBet[]
  payouts: PayoutRequest[]
  added: Prediction[]
  done: Record<string, { status: PredictionStatus; outcome: Side | null; at?: number }>
  pools: Record<string, { yes: number; no: number }>
  /** 연승 잭팟(3연승·5연승) 보너스 기록 — 서버 streak_bonuses 와 같은 모양. */
  bonuses: StreakBonus[]
}

/** 로컬 시험 모드 설정 — 서버 v095 와 같은 하우스 풀·연승 잭팟이 켜져 있다. */
export const LOCAL_CONFIG: GroonConfig = { houseSeedBps: HOUSE_SEED_BPS, streakJackpot: true }

type SeedPrediction = Omit<Prediction, 'id' | 'closesAt' | 'createdAt'> & { id: string; afterMin: number }

const SEED: SeedPrediction[] = [
  {
    id: 'demo-btc-15m',
    afterMin: 9,
    category: 'crypto',
    title: 'BTC, 15분 뒤 1억 2,000만 원을 넘을까?',
    description: '바이낸스 BTCUSDT 15분봉 종가 기준',
    yesLabel: '넘는다',
    noLabel: '못 넘는다',
    resolvesAt: null,
    status: 'open',
    outcome: null,
    yesPool: 62_500,
    noPool: 38_200,
    feeBps: 500,
  },
  {
    id: 'demo-eth-5m',
    afterMin: 4,
    category: 'crypto',
    title: 'ETH 5분봉 종가가 시가보다 높을까?',
    description: '이번 5분봉 기준',
    yesLabel: '양봉',
    noLabel: '음봉',
    resolvesAt: null,
    status: 'open',
    outcome: null,
    yesPool: 21_000,
    noPool: 24_500,
    feeBps: 500,
  },
  {
    id: 'demo-sol-week',
    afterMin: 60 * 26,
    category: 'crypto',
    title: 'SOL, 24시간 안에 +8% 갈까?',
    description: '직전 24시간 종가 대비',
    yesLabel: '간다',
    noLabel: '안 간다',
    resolvesAt: null,
    status: 'open',
    outcome: null,
    yesPool: 140_000,
    noPool: 96_000,
    feeBps: 500,
  },
  {
    id: 'demo-bok-rate',
    afterMin: 60 * 52,
    category: 'macro',
    title: '한국은행, 다음 금통위에서 기준금리를 내릴까?',
    description: '결과 발표 시각에 맞춰 정산',
    yesLabel: '내린다',
    noLabel: '동결·인상',
    resolvesAt: null,
    status: 'open',
    outcome: null,
    yesPool: 88_000,
    noPool: 132_000,
    feeBps: 500,
  },
  {
    id: 'demo-cpi',
    afterMin: 60 * 74,
    category: 'macro',
    title: '미국 CPI, 3% 아래로 내려올까?',
    description: '다음 발표 헤드라인 기준',
    yesLabel: '아래',
    noLabel: '3% 이상',
    resolvesAt: null,
    status: 'open',
    outcome: null,
    yesPool: 45_000,
    noPool: 59_000,
    feeBps: 500,
  },
  {
    id: 'demo-assembly',
    afterMin: 60 * 30,
    category: 'politics',
    title: '이번 주 국회 본회의, 예산안을 통과시킬까?',
    description: '본회의 표결 결과 기준',
    yesLabel: '통과',
    noLabel: '부결',
    resolvesAt: null,
    status: 'open',
    outcome: null,
    yesPool: 33_000,
    noPool: 17_500,
    feeBps: 500,
  },
]

function emptyLocal(): LocalState {
  return {
    seededAt: Date.now(),
    points: DEFAULT_LOCAL_POINTS,
    bets: [],
    payouts: [],
    added: [],
    done: {},
    pools: {},
    bonuses: [],
  }
}

export function readLocal(): LocalState {
  try {
    const raw = localStorage.getItem(LOCAL_KEY)
    if (!raw) return emptyLocal()
    const parsed = JSON.parse(raw) as Partial<LocalState>
    if (!parsed || typeof parsed !== 'object') return emptyLocal()
    return {
      seededAt: num(parsed.seededAt, Date.now()),
      points: num(parsed.points, DEFAULT_LOCAL_POINTS),
      bets: Array.isArray(parsed.bets) ? parsed.bets : [],
      payouts: Array.isArray(parsed.payouts) ? parsed.payouts : [],
      added: Array.isArray(parsed.added) ? parsed.added : [],
      done: parsed.done && typeof parsed.done === 'object' ? parsed.done : {},
      pools: parsed.pools && typeof parsed.pools === 'object' ? parsed.pools : {},
      bonuses: Array.isArray(parsed.bonuses) ? parsed.bonuses : [],
    }
  } catch {
    return emptyLocal()
  }
}

export function writeLocal(state: LocalState): void {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(state))
  } catch {
    /* 저장이 막힌 브라우저: 이번 화면에서만 유지 */
  }
}

export function localPredictions(state: LocalState): Prediction[] {
  const seeds: Prediction[] = SEED.map((item) => ({
    id: item.id,
    category: item.category,
    title: item.title,
    description: item.description,
    yesLabel: item.yesLabel,
    noLabel: item.noLabel,
    closesAt: state.seededAt + item.afterMin * 60_000,
    resolvesAt: null,
    status: item.status,
    outcome: item.outcome,
    yesPool: item.yesPool,
    noPool: item.noPool,
    feeBps: item.feeBps,
    createdAt: state.seededAt,
  }))
  return [...state.added, ...seeds]
    .map((prediction) => {
      const done = state.done[prediction.id]
      const pools = state.pools[prediction.id]
      const next: Prediction = {
        ...prediction,
        status: done ? done.status : prediction.status,
        outcome: done ? done.outcome : prediction.outcome,
        resolvesAt: done ? done.at ?? prediction.resolvesAt : prediction.resolvesAt,
        yesPool: pools ? pools.yes : prediction.yesPool,
        noPool: pools ? pools.no : prediction.noPool,
      }
      // 마감 시각이 지난 열린 예측은 화면에서 자동으로 '마감'으로 보인다.
      if (next.status === 'open' && next.closesAt <= Date.now()) next.status = 'locked'
      return next
    })
    .sort(comparePredictions)
}

export function localFeed(reason: LocalReason): PredictionFeed {
  const state = readLocal()
  const predictions = localPredictions(state)
  const byId = new Map(predictions.map((prediction) => [prediction.id, prediction]))
  return {
    mode: 'local',
    localReason: reason,
    predictions,
    wallet: {
      discordId: 'local',
      username: null,
      points: state.points,
      isMember: true,
      hasTag: true,
    },
    // 서버 모드와 같은 모양으로: 베팅마다 마켓 제목·라벨·결과를 붙인다.
    bets: state.bets
      .map((bet) => {
        const known = byId.get(bet.predictionId)
        return known ? { ...bet, ...marketFieldsFromPrediction(known) } : bet
      })
      .sort((a, b) => b.createdAt - a.createdAt),
    payouts: state.payouts,
    streakBonuses: state.bonuses,
    config: LOCAL_CONFIG,
  }
}

function settleLocally(state: LocalState, prediction: Prediction, outcome: Side): void {
  const total = prediction.yesPool + prediction.noPool
  const winning = outcome === 'yes' ? prediction.yesPool : prediction.noPool
  const fee = feeRateOf(prediction.feeBps)
  // 한쪽 풀만 있으면 반대편에 하우스 시드 25% — 서버 resolve_prediction 과 같은 수식.
  const seed = total > 0 && (winning <= 0 || winning === total) ? Math.floor((total * HOUSE_SEED_BPS) / 10_000) : 0
  const pot = total + seed
  const dist = pot - Math.floor((pot * Math.max(0, prediction.feeBps || 0)) / 10_000)
  const winPool = winning > 0 ? winning : seed
  state.bets = state.bets.map((bet) => {
    if (bet.predictionId !== prediction.id || bet.settled) return bet
    if (winning <= 0 || bet.side !== outcome) return { ...bet, settled: true, payout: 0 }
    const payout =
      seed === 0
        ? Math.floor((bet.amount * total) / winning * (1 - fee))
        : Math.floor((bet.amount * dist) / winPool)
    state.points += payout
    return { ...bet, settled: true, payout }
  })
  // 연승 잭팟 — 이 마켓이 3연승·5연승을 채웠으면 보너스 포인트를 넣는다.
  const settledBets = state.bets.map((bet) => ({
    ...bet,
    resolvedAt: state.done[bet.predictionId]?.at ?? bet.createdAt,
  }))
  const milestone = streakMilestoneAt(settledBets, prediction.id)
  if (milestone) {
    const exists = state.bonuses.some((b) => b.predictionId === prediction.id && b.streak === milestone.streak)
    if (!exists) {
      const bonus: StreakBonus = {
        id: `local-bonus-${Date.now()}-${milestone.streak}`,
        discordId: 'local',
        predictionId: prediction.id,
        streak: milestone.streak,
        points: milestone.points,
        createdAt: Date.now(),
      }
      state.points += milestone.points
      state.bonuses = [bonus, ...state.bonuses]
    }
  }
}

export function placeLocalBet(
  prediction: Prediction,
  side: Side,
  amount: number,
): { error: BetError | null; feed?: PredictionFeed } {
  const state = readLocal()
  const live = localPredictions(state).find((item) => item.id === prediction.id)
  if (!live || live.status !== 'open' || live.closesAt <= Date.now()) return { error: 'CLOSED' }
  if (state.points < amount) return { error: 'INSUFFICIENT' }
  state.points -= amount
  state.bets = [
    {
      id: `local-${Date.now()}`,
      predictionId: prediction.id,
      side,
      amount,
      payout: null,
      settled: false,
      createdAt: Date.now(),
    },
    ...state.bets,
  ]
  const pools = state.pools[prediction.id] ?? { yes: live.yesPool, no: live.noPool }
  state.pools[prediction.id] = {
    yes: pools.yes + (side === 'yes' ? amount : 0),
    no: pools.no + (side === 'no' ? amount : 0),
  }
  writeLocal(state)
  return { error: null, feed: localFeed('offline') }
}

export function requestLocalPayout(
  address: string,
  points: number,
): { error: PayoutError | null; feed?: PredictionFeed } {
  if (points < PAYOUT_MIN_POINTS) return { error: 'MIN' }
  const state = readLocal()
  if (state.points < points) return { error: 'INSUFFICIENT' }
  state.points -= points
  state.payouts = [
    {
      id: `local-${Date.now()}`,
      solAddress: address,
      points,
      status: 'pending',
      txSig: null,
      error: null,
      createdAt: Date.now(),
    },
    ...state.payouts,
  ]
  writeLocal(state)
  return { error: null, feed: localFeed('offline') }
}

export function createLocalPrediction(input: {
  category: PredictionCategory
  title: string
  yesLabel: string
  noLabel: string
  closesAt: number
  autoKind: string | null
}): { error: string | null; feed?: PredictionFeed } {
  const state = readLocal()
  state.added = [
    {
      id: `local-${Date.now()}`,
      category: input.category,
      title: input.title,
      description: null,
      yesLabel: input.yesLabel.trim().slice(0, 16) || 'YES',
      noLabel: input.noLabel.trim().slice(0, 16) || 'NO',
      closesAt: input.closesAt,
      resolvesAt: null,
      status: 'open',
      outcome: null,
      yesPool: 0,
      noPool: 0,
      feeBps: 500,
      createdAt: Date.now(),
      autoKind: input.autoKind,
    },
    ...state.added,
  ]
  writeLocal(state)
  return { error: null, feed: localFeed('offline') }
}

export function resolveLocalPrediction(
  prediction: Prediction,
  outcome: Side | 'canceled',
): { error: null; feed?: PredictionFeed } {
  const state = readLocal()
  const live = localPredictions(state).find((item) => item.id === prediction.id) ?? prediction
  if (outcome === 'canceled') {
    // 취소: 건 포인트는 그대로 돌려준다.
    state.bets = state.bets.map((bet) => {
      if (bet.predictionId !== prediction.id || bet.settled) return bet
      state.points += bet.amount
      return { ...bet, settled: true, payout: bet.amount }
    })
    state.done[prediction.id] = { status: 'canceled', outcome: null }
  } else {
    // 정산 시각은 단조 증가 — 같은 밀리초에 여러 판이 정산돼도 순서가 뒤섞이지 않게.
    const prevMax = Object.values(state.done).reduce((max, item) => Math.max(max, item.at ?? 0), 0)
    const at = Math.max(Date.now(), prevMax + 1)
    state.done[prediction.id] = { status: 'resolved', outcome, at }
    settleLocally(state, live, outcome)
  }
  writeLocal(state)
  return { error: null, feed: localFeed('offline') }
}
