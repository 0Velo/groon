/** 서버 row → 화면 모델 변환 (Supabase 테이블 row 를 앱 타입으로). */
import type {
  MyBet,
  PayoutRequest,
  PayoutStatus,
  PointWallet,
  Prediction,
  PredictionCategory,
  PredictionStatus,
  Side,
} from './types'

export type Row = Record<string, unknown>

export function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(parsed) ? parsed : fallback
}

export function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

export function timeOf(value: unknown): number | null {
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
export function comparePredictions(a: Prediction, b: Prediction): number {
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

export function mapPrediction(row: Row): Prediction | null {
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
    resolvedAt: timeOf(row.resolves_at),
    autoKind: str(row.auto_kind) || null,
  }
}

export function marketFieldsFromPrediction(prediction: Prediction): Partial<MyBet> {
  return {
    predictionTitle: prediction.title,
    category: prediction.category,
    yesLabel: prediction.yesLabel,
    noLabel: prediction.noLabel,
    predictionStatus: prediction.status,
    predictionOutcome: prediction.outcome,
    closesAt: prediction.closesAt,
    resolvedAt: prediction.resolvesAt ?? null,
    autoKind: prediction.autoKind ?? null,
  }
}

/**
 * 베팅 row → 화면 모델. 마켓 정보는 ①조인 결과 ②목록에 남은 예측 순으로 붙인다.
 * 둘 다 없으면(아주 오래된 마켓) 제목 없이 금액·상태만 남는다.
 */
export function mapBets(rows: Row[], predictions: Prediction[]): MyBet[] {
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

export function mapWallet(row: Row): PointWallet {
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

export function mapPayout(row: Row): PayoutRequest | null {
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

export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  if (error.code === 'PGRST205' || error.code === '42P01' || error.code === 'PGRST202') return true
  return /does not exist|schema cache|could not find the table|find the function/i.test(error.message ?? '')
}
