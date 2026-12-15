/**
 * 예측 시장(예측 탭) 데이터 계층.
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
 *
 * 표가 아직 없는 서버·로컬 시험 환경에서는 같은 화면이 목업 데이터와
 * localStorage 지갑으로 그대로 동작한다 (에러 표시 없음).
 */
import { supabase } from './supabase'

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
  /** 자동 마켓 종류(updown5·updown15·price_*). 배지에 '코인 5분'처럼 적는다. */
  autoKind?: string | null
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

/** 백엔드 RPC 는 HTTP 200 + {ok:false, error:'...'} 로 실패를 돌려준다. */
interface RpcBody {
  ok?: boolean
  error?: string
}

function rpcCodeOf(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const parsed = body as RpcBody
  if (parsed.ok !== false) return null
  return typeof parsed.error === 'string' ? parsed.error : 'error'
}

/** 50,000P = 5,000원: 환전 최소 단위와 P→원 비율. */
export const PAYOUT_MIN_POINTS = 50_000
export const POINTS_PER_WON = 10
export const AMOUNT_CHIPS = [500, 1_000, 5_000, 10_000]

export function wonOf(points: number): number {
  return Math.floor(points / POINTS_PER_WON)
}

export function fmtPoints(points: number): string {
  return `${Math.max(0, Math.round(points)).toLocaleString('ko-KR')}P`
}

export function categoryLabel(category: PredictionCategory): string {
  if (category === 'crypto') return '코인'
  if (category === 'macro') return '경제·금리'
  if (category === 'politics') return '정치·이슈'
  return '기타'
}

/** 카드 배지 — 자동 마켓은 종류를 그대로 적는다(5분·15분·목표가). */
export function predictionLabel(prediction: Prediction): string {
  if (prediction.autoKind === 'updown5') return '코인 5분'
  if (prediction.autoKind === 'updown15') return '코인 15분'
  if (prediction.autoKind?.startsWith('price_')) return '코인 목표가'
  return categoryLabel(prediction.category)
}

/** 자동 정산 마켓인가 — 배지·문구를 자동/수동으로 가르는 단일 기준. */
export function isAutoPrediction(prediction: Prediction): boolean {
  return !!prediction.autoKind
}

/** 자동 정산이 무엇을 보는지 한 줄로 — 카드 안내용. */
export function autoSettleHint(prediction: Prediction): string {
  const kind = prediction.autoKind ?? ''
  if (kind === 'updown5' || kind === 'updown15') return '마감 시각 OKX 1분봉 종가로 자동 정산'
  if (kind === 'price_above') return '마감 시각 OKX 종가가 목표가 이상이면 성공'
  if (kind === 'price_below') return '마감 시각 OKX 종가가 목표가 이하이면 성공'
  if (kind === 'price_touch_above') return '마감까지 OKX가 목표가를 한 번이라도 찍으면 성공'
  if (kind === 'price_touch_below') return '마감까지 OKX가 목표가를 한 번이라도 찍으면 성공'
  return '마감 시각 시세로 자동 정산'
}

const SOL_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export function isSolAddress(value: string): boolean {
  return SOL_ADDRESS_RE.test(value.trim())
}

/** 5% 수수료(fee_bps) 반영 예상 수익 — 이기면 amount × total / winning. */
export function expectedPayout(prediction: Prediction, side: Side, amount: number): number {
  if (amount <= 0) return 0
  const winning = (side === 'yes' ? prediction.yesPool : prediction.noPool) + amount
  const total = prediction.yesPool + prediction.noPool + amount
  const fee = Math.min(9_900, Math.max(0, prediction.feeBps || 0)) / 10_000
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

/* ------------------------------------------------------------------ */
/* 내 베팅 내역 — 상태 배지·요약                                        */
/* ------------------------------------------------------------------ */

export type BetState = 'pending' | 'win' | 'refund' | 'lose'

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

/** 부호를 붙인 P 표기 — fmtPoints 는 음수를 0 으로 만들어 손익에 못 쓴다. */
export function fmtSignedPoints(points: number): string {
  const rounded = Math.round(points)
  if (!rounded) return '0P'
  return `${rounded > 0 ? '+' : '-'}${Math.abs(rounded).toLocaleString('ko-KR')}P`
}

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

/* ------------------------------------------------------------------ */
/* 서버 row → 화면 모델                                                */
/* ------------------------------------------------------------------ */

type Row = Record<string, unknown>

function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(parsed) ? parsed : fallback
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function timeOf(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null
  const time = new Date(value).getTime()
  return Number.isNaN(time) ? null : time
}

function categoryOf(value: unknown): PredictionCategory {
  const raw = str(value).toLowerCase()
  if (raw === 'crypto' || raw === 'macro' || raw === 'politics') return raw
  return 'etc'
}

function statusOf(value: unknown): PredictionStatus {
  const raw = str(value).toLowerCase()
  if (raw === 'locked' || raw === 'resolved' || raw === 'canceled') return raw
  return 'open'
}

/** 아직 살아 있는 베팅 → 마감(정산 대기) → 정산/취소. 살아 있는 것만 마감 임박순. */
function comparePredictions(a: Prediction, b: Prediction): number {
  const now = Date.now()
  const rank = (item: Prediction) => {
    if (item.status === 'open') return item.closesAt > now ? 0 : 1
    if (item.status === 'locked') return 1
    return 2
  }
  const diff = rank(a) - rank(b)
  if (diff !== 0) return diff
  return rank(a) === 0 ? a.closesAt - b.closesAt : b.closesAt - a.closesAt
}

function mapPrediction(row: Row): Prediction | null {
  const id = str(row.id)
  const title = str(row.title ?? row.question)
  const closesAt = timeOf(row.closes_at) ?? 0
  if (!id || !title || !closesAt) return null
  const outcomeRaw = str(row.outcome).toLowerCase()
  return {
    id,
    category: categoryOf(row.category),
    title,
    description: str(row.description) || null,
    yesLabel: str(row.yes_label, 'YES'),
    noLabel: str(row.no_label, 'NO'),
    closesAt,
    resolvesAt: timeOf(row.resolves_at),
    status: statusOf(row.status),
    outcome: outcomeRaw === 'yes' || outcomeRaw === 'no' ? (outcomeRaw as Side) : null,
    yesPool: Math.max(0, num(row.yes_pool)),
    noPool: Math.max(0, num(row.no_pool)),
    feeBps: num(row.fee_bps, 500),
    createdAt: timeOf(row.created_at) ?? Date.now(),
    autoKind: str(row.auto_kind) || null,
    autoInstId: str(row.auto_inst_id) || null,
    autoTargetPrice: row.auto_target_price === null || row.auto_target_price === undefined
      ? null
      : num(row.auto_target_price) || null,
  }
}

function mapBet(row: Row): MyBet | null {
  const id = str(row.id)
  const predictionId = str(row.prediction_id)
  const side = str(row.side).toLowerCase() === 'no' ? 'no' : 'yes'
  if (!id || !predictionId) return null
  return {
    id,
    predictionId,
    side,
    amount: Math.max(0, num(row.amount)),
    payout: row.payout === null || row.payout === undefined ? null : num(row.payout),
    settled: row.settled === true,
    createdAt: timeOf(row.created_at) ?? Date.now(),
  }
}

/** `prediction:predictions(...)` 조인 결과(객체 또는 1개짜리 배열)를 꺼낸다. */
function embedOf(row: Row): Row | null {
  const raw = row.prediction
  if (Array.isArray(raw)) return (raw[0] as Row | undefined) ?? null
  return raw && typeof raw === 'object' ? (raw as Row) : null
}

function marketFieldsFromRow(row: Row): Partial<MyBet> | null {
  const title = str(row.title)
  if (!title) return null
  const outcomeRaw = str(row.outcome).toLowerCase()
  return {
    predictionTitle: title,
    category: categoryOf(row.category),
    yesLabel: str(row.yes_label, 'YES'),
    noLabel: str(row.no_label, 'NO'),
    predictionStatus: statusOf(row.status),
    predictionOutcome: outcomeRaw === 'yes' || outcomeRaw === 'no' ? (outcomeRaw as Side) : null,
    closesAt: timeOf(row.closes_at),
    autoKind: str(row.auto_kind) || null,
  }
}

function marketFieldsFromPrediction(prediction: Prediction): Partial<MyBet> {
  return {
    predictionTitle: prediction.title,
    category: prediction.category,
    yesLabel: prediction.yesLabel,
    noLabel: prediction.noLabel,
    predictionStatus: prediction.status,
    predictionOutcome: prediction.outcome,
    closesAt: prediction.closesAt,
    autoKind: prediction.autoKind ?? null,
  }
}

/**
 * 베팅 row → 화면 모델. 마켓 정보는 ①조인 결과 ②목록에 남은 예측 순으로 붙인다.
 * 둘 다 없으면(아주 오래된 마켓) 제목 없이 금액·상태만 남는다.
 */
function mapBets(rows: Row[], predictions: Prediction[]): MyBet[] {
  const byId = new Map(predictions.map((prediction) => [prediction.id, prediction]))
  const bets: MyBet[] = []
  for (const row of rows) {
    const bet = mapBet(row)
    if (!bet) continue
    const embed = embedOf(row)
    const market = (embed ? marketFieldsFromRow(embed) : null) ?? null
    if (market) bets.push({ ...bet, ...market })
    else {
      const known = byId.get(bet.predictionId)
      bets.push(known ? { ...bet, ...marketFieldsFromPrediction(known) } : bet)
    }
  }
  return bets.sort((a, b) => b.createdAt - a.createdAt)
}

/** 조인해서 가져올 마켓 컬럼 — prediction_bets 의 FK(prediction_id)로 붙는다. */
const BET_DETAIL_COLUMNS =
  '*, prediction:predictions(id, category, title, yes_label, no_label, status, outcome, closes_at, auto_kind)'

async function loadMyBets(discordId: string, predictions: Prediction[]): Promise<MyBet[]> {
  if (!supabase) return []
  const detailed = await supabase
    .from('prediction_bets')
    .select(BET_DETAIL_COLUMNS)
    .eq('discord_id', discordId)
    .order('created_at', { ascending: false })
    .limit(200)
  if (!detailed.error) return mapBets((detailed.data ?? []) as Row[], predictions)
  // 조인(관계·컬럼)이 없는 서버에서도 내역은 보이게: 평범한 조회 + 목록 매칭.
  const plain = await supabase
    .from('prediction_bets')
    .select('*')
    .eq('discord_id', discordId)
    .order('created_at', { ascending: false })
    .limit(200)
  if (plain.error || !plain.data) return []
  return mapBets(plain.data as Row[], predictions)
}

function mapWallet(row: Row): PointWallet {
  return {
    discordId: str(row.discord_id),
    username: str(row.username) || null,
    points: Math.max(0, num(row.points)),
    isMember: row.is_member === true,
    hasTag: row.has_tag === true,
  }
}

function payoutStatusOf(value: unknown): PayoutStatus {
  const raw = str(value).toLowerCase()
  if (raw === 'processing' || raw === 'paid' || raw === 'failed') return raw
  return 'pending'
}

function mapPayout(row: Row): PayoutRequest | null {
  const id = str(row.id)
  if (!id) return null
  return {
    id,
    solAddress: str(row.sol_address),
    points: Math.max(0, num(row.points)),
    status: payoutStatusOf(row.status),
    txSig: str(row.tx_sig) || null,
    error: str(row.error) || null,
    createdAt: timeOf(row.created_at) ?? Date.now(),
  }
}

function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  if (error.code === 'PGRST205' || error.code === '42P01' || error.code === 'PGRST202') return true
  return /does not exist|schema cache|could not find the table|find the function/i.test(error.message ?? '')
}

/* ------------------------------------------------------------------ */
/* 로컬 시험 모드 (표가 없는 환경)                                     */
/* ------------------------------------------------------------------ */

const LOCAL_KEY = 'tcapp.predict.v1'
const DEFAULT_LOCAL_POINTS = 128_000

interface LocalState {
  seededAt: number
  points: number
  bets: MyBet[]
  payouts: PayoutRequest[]
  added: Prediction[]
  done: Record<string, { status: PredictionStatus; outcome: Side | null }>
  pools: Record<string, { yes: number; no: number }>
}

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
  }
}

function readLocal(): LocalState {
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
    }
  } catch {
    return emptyLocal()
  }
}

function writeLocal(state: LocalState): void {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(state))
  } catch {
    /* 저장이 막힌 브라우저: 이번 화면에서만 유지 */
  }
}

function localPredictions(state: LocalState): Prediction[] {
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
        yesPool: pools ? pools.yes : prediction.yesPool,
        noPool: pools ? pools.no : prediction.noPool,
      }
      // 마감 시각이 지난 열린 예측은 화면에서 자동으로 '마감'으로 보인다.
      if (next.status === 'open' && next.closesAt <= Date.now()) next.status = 'locked'
      return next
    })
    .sort(comparePredictions)
}

function localFeed(reason: LocalReason): PredictionFeed {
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
  }
}

function settleLocally(state: LocalState, prediction: Prediction, outcome: Side): void {
  const total = prediction.yesPool + prediction.noPool
  const winning = outcome === 'yes' ? prediction.yesPool : prediction.noPool
  const fee = Math.min(9_900, Math.max(0, prediction.feeBps || 0)) / 10_000
  state.bets = state.bets.map((bet) => {
    if (bet.predictionId !== prediction.id || bet.settled) return bet
    if (bet.side !== outcome || winning <= 0) return { ...bet, settled: true, payout: 0 }
    const payout = Math.floor((bet.amount * total) / winning * (1 - fee))
    state.points += payout
    return { ...bet, settled: true, payout }
  })
}

/* ------------------------------------------------------------------ */
/* 공개 API                                                            */
/* ------------------------------------------------------------------ */

export async function loadPredictionFeed(discordId: string | null): Promise<PredictionFeed> {
  if (!supabase) return localFeed('offline')
  const { data, error } = await supabase
    .from('predictions')
    .select('*')
    // 최신 마감이 먼저: 5분 마켓이 계속 생기므로 오래된 것만 200개로 잘리지 않게.
    .order('closes_at', { ascending: false })
    .limit(300)
  if (error) return localFeed(isMissingTable(error) ? 'missing' : 'error')

  const predictions = ((data ?? []) as Row[])
    .map(mapPrediction)
    .filter((item): item is Prediction => !!item)
    .sort(comparePredictions)

  let wallet: PointWallet | null = null
  let bets: MyBet[] = []
  let payouts: PayoutRequest[] = []
  if (discordId) {
    const [walletRes, betList, payoutRes] = await Promise.all([
      supabase.from('point_wallets').select('*').eq('discord_id', discordId).maybeSingle(),
      // 5분 마켓이 계속 쌓여 목록에서 밀려난 마켓도 제목·결과가 남도록 마켓을 조인해 읽는다.
      loadMyBets(discordId, predictions),
      supabase
        .from('payout_requests')
        .select('*')
        .eq('discord_id', discordId)
        .order('created_at', { ascending: false })
        .limit(20),
    ])
    if (walletRes.data) wallet = mapWallet(walletRes.data as Row)
    bets = betList
    if (payoutRes.data) {
      payouts = (payoutRes.data as Row[]).map(mapPayout).filter((item): item is PayoutRequest => !!item)
    }
  }

  return { mode: 'server', localReason: null, predictions, wallet, bets, payouts }
}

export async function placeBet(input: {
  mode: 'server' | 'local'
  discordId: string | null
  prediction: Prediction
  side: Side
  amount: number
}): Promise<{ error: BetError | null; feed?: PredictionFeed }> {
  const { mode, discordId, prediction, side, amount } = input
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'AMOUNT' }

  if (mode === 'local') {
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

  if (!supabase || !discordId) return { error: 'GUEST' }
  const { data, error } = await supabase.rpc('place_prediction_bet', {
    p_prediction_id: prediction.id,
    p_side: side,
    p_amount: amount,
  })
  if (error) {
    const message = error.message.toLowerCase()
    if (/insufficient|잔액|balance|not enough/.test(message)) return { error: 'INSUFFICIENT' }
    if (/closed|locked|마감|ended/.test(message)) return { error: 'CLOSED' }
    if (/amount|금액|invalid/.test(message)) return { error: 'AMOUNT' }
    return { error: 'NETWORK' }
  }
  const code = rpcCodeOf(data)
  if (code) {
    if (code === 'not_logged_in') return { error: 'GUEST' }
    if (code === 'insufficient') return { error: 'INSUFFICIENT' }
    if (code === 'closed' || code === 'not_found') return { error: 'CLOSED' }
    return { error: 'AMOUNT' }
  }
  return { error: null, feed: await loadPredictionFeed(discordId) }
}

export async function requestPayout(input: {
  mode: 'server' | 'local'
  discordId: string | null
  solAddress: string
  points: number
}): Promise<{ error: PayoutError | null; feed?: PredictionFeed }> {
  const { mode, discordId, points } = input
  const address = input.solAddress.trim()
  if (!isSolAddress(address)) return { error: 'ADDRESS' }
  if (!Number.isFinite(points) || points < PAYOUT_MIN_POINTS) return { error: 'MIN' }

  if (mode === 'local') {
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

  if (!supabase || !discordId) return { error: 'GUEST' }
  const { data, error } = await supabase.rpc('request_sol_payout', {
    p_sol_address: address,
    p_points: points,
  })
  if (error) {
    const message = error.message.toLowerCase()
    if (/insufficient|잔액|balance/.test(message)) return { error: 'INSUFFICIENT' }
    if (/minimum|최소|50000|50,000/.test(message)) return { error: 'MIN' }
    if (/address|주소/.test(message)) return { error: 'ADDRESS' }
    return { error: 'NETWORK' }
  }
  const code = rpcCodeOf(data)
  if (code) {
    if (code === 'not_logged_in') return { error: 'GUEST' }
    if (code === 'min_points') return { error: 'MIN' }
    if (code === 'bad_address') return { error: 'ADDRESS' }
    if (code === 'insufficient') return { error: 'INSUFFICIENT' }
    if (code === 'not_eligible' || code === 'no_wallet') return { error: 'NOT_ELIGIBLE' }
    return { error: 'NETWORK' }
  }
  return { error: null, feed: await loadPredictionFeed(discordId) }
}

export async function createPrediction(input: {
  mode: 'server' | 'local'
  category: PredictionCategory
  title: string
  yesLabel: string
  noLabel: string
  closesAt: number
  createdBy: string
  auto?: { coin: 'BTC' | 'ETH' | 'SOL'; direction: 'above' | 'below'; targetPrice: number } | null
}): Promise<{ error: string | null; feed?: PredictionFeed; discordId?: string | null }> {
  const title = input.title.trim().slice(0, 120)
  if (!title) return { error: 'EMPTY' }
  if (!Number.isFinite(input.closesAt) || input.closesAt <= Date.now()) return { error: 'CLOSE' }
  const auto = input.auto && input.auto.targetPrice > 0 ? input.auto : null
  const autoKind = auto ? (auto.direction === 'above' ? 'price_above' : 'price_below') : null

  if (input.mode === 'local') {
    const state = readLocal()
    state.added = [
      {
        id: `local-${Date.now()}`,
        category: input.category,
        title,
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
        autoKind,
      },
      ...state.added,
    ]
    writeLocal(state)
    return { error: null, feed: localFeed('offline') }
  }

  if (!supabase) return { error: 'NETWORK' }
  const { error } = await supabase.from('predictions').insert({
    category: input.category,
    title,
    yes_label: input.yesLabel.trim().slice(0, 16) || 'YES',
    no_label: input.noLabel.trim().slice(0, 16) || 'NO',
    closes_at: new Date(input.closesAt).toISOString(),
    created_by: input.createdBy,
    // 자동 정산을 고른 경우에만 컬럼을 채운다(비우면 수동 마켓).
    ...(auto
      ? {
          auto_kind: autoKind,
          auto_inst_id: `${auto.coin}-USDT`,
          auto_target_price: auto.targetPrice,
        }
      : {}),
  })
  if (error) return { error: /permission|policy|row-level/i.test(error.message) ? 'FORBIDDEN' : 'NETWORK' }
  return { error: null }
}

export async function resolvePrediction(input: {
  mode: 'server' | 'local'
  prediction: Prediction
  outcome: Side | 'canceled'
}): Promise<{ error: ResolveError | null; feed?: PredictionFeed }> {
  const { mode, prediction, outcome } = input

  if (mode === 'local') {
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
      settleLocally(state, live, outcome)
      state.done[prediction.id] = { status: 'resolved', outcome }
    }
    writeLocal(state)
    return { error: null, feed: localFeed('offline') }
  }

  if (!supabase) return { error: 'NETWORK' }
  const { data, error } = await supabase.rpc('resolve_prediction', {
    p_prediction_id: prediction.id,
    p_outcome: outcome,
  })
  if (error) return { error: /permission|admin|policy/i.test(error.message) ? 'FORBIDDEN' : 'NETWORK' }
  const code = rpcCodeOf(data)
  if (code === 'forbidden') return { error: 'FORBIDDEN' }
  if (code === 'already_done' || code === 'not_found') return { error: 'ALREADY' }
  if (code) return { error: 'NETWORK' }
  return { error: null }
}

/**
 * 진행 중인 자동 마켓만 가볍게 읽는다(차트 → 예측 바로가기용).
 * 300장 목록·지갑까지 끌어오는 loadPredictionFeed 와 달리 4개 컬럼만 본다.
 */
export interface OpenAutoMarket {
  /** 종목 베이스 — 'BTC-USDT-SWAP' → 'BTC'. */
  base: string
  /** updown5 · updown15 · price_above · price_below … */
  kind: string
  closesAt: number
}

export async function loadOpenAutoMarkets(): Promise<OpenAutoMarket[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('predictions')
    .select('id, auto_kind, auto_inst_id, closes_at')
    .eq('status', 'open')
    .not('auto_inst_id', 'is', null)
    .gt('closes_at', new Date().toISOString())
    .order('closes_at', { ascending: true })
    .limit(200)
  if (error || !data) return []
  const markets: OpenAutoMarket[] = []
  for (const row of data as Row[]) {
    const instId = str(row.auto_inst_id)
    const base = instId.split('-')[0]
    const kind = str(row.auto_kind)
    const closesAt = timeOf(row.closes_at)
    if (!base || !kind || !closesAt) continue
    markets.push({ base, kind, closesAt })
  }
  return markets
}

/** 예측 목록·풀 변화를 실시간으로 받아 화면 숫자를 맞춘다. */
export function watchPredictions(onChange: () => void): () => void {
  if (!supabase) return () => undefined
  try {
    const channel = supabase
      .channel('tcapp-predictions')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'predictions' }, () => onChange())
      .subscribe()
    return () => {
      void supabase?.removeChannel(channel)
    }
  } catch {
    return () => undefined
  }
}

/**
 * 내 베팅의 정산(settled·payout UPDATE)만 실시간으로 받는다.
 * 목록 채널 하나로도 다시 읽지만, 정산은 화면에 바로 알려야 해서 따로 좁혀 듣는다.
 */
export function watchMyBets(discordId: string, onChange: () => void): () => void {
  if (!supabase || !discordId) return () => undefined
  try {
    const channel = supabase
      .channel(`tcapp-my-bets-${discordId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'prediction_bets', filter: `discord_id=eq.${discordId}` },
        () => onChange(),
      )
      .subscribe()
    return () => {
      void supabase?.removeChannel(channel)
    }
  } catch {
    return () => undefined
  }
}
