/** 예측 시장 공개 API — Supabase 조회·RPC·Realtime, 그리고 로컬 모드 위임. */
import { supabase } from '../supabase'
import type {
  BetError,
  GroonConfig,
  MyBet,
  OpenAutoMarket,
  PayoutError,
  PayoutRequest,
  PointWallet,
  Prediction,
  PredictionCategory,
  PredictionFeed,
  ResolveError,
  Side,
  StreakBonus,
} from './types'
import { isSolAddress } from './payout'
import { PAYOUT_MIN_POINTS } from './format'
import {
  isMissingTable,
  mapBets,
  mapPayout,
  mapPrediction,
  mapWallet,
  num,
  str,
  timeOf,
  type Row,
  comparePredictions,
} from './rows'
import {
  createLocalPrediction,
  localFeed,
  placeLocalBet,
  requestLocalPayout,
  resolveLocalPrediction,
} from './local'
import { HOUSE_SEED_BPS } from './house'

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

/** 조인해서 가져올 마켓 컬럼 — prediction_bets 의 FK(prediction_id)로 붙는다. */
const BET_DETAIL_COLUMNS =
  '*, prediction:predictions(id, category, title, yes_label, no_label, status, outcome, closes_at, resolves_at, auto_kind)'

/** 서버 설정 groon_config — 표가 없으면(v095 SQL 전) null → 하우스 풀·잭팟 UI 를 끈다. */
async function loadGroonConfig(): Promise<GroonConfig | null> {
  if (!supabase) return null
  try {
    const { data, error } = await supabase.from('groon_config').select('key,value').limit(20)
    if (error || !Array.isArray(data) || data.length === 0) return null
    const map = new Map<string, string>()
    for (const row of data as Row[]) {
      const key = str(row.key)
      if (key) map.set(key, String(row.value ?? ''))
    }
    const bps = Number(map.get('house_seed_bps'))
    return {
      houseSeedBps: Number.isFinite(bps) && bps >= 0 ? Math.floor(bps) : HOUSE_SEED_BPS,
      streakJackpot: map.get('streak_jackpot') === '1' || map.get('streak_jackpot') === 'true',
    }
  } catch {
    return null
  }
}

async function loadStreakBonuses(discordId: string): Promise<StreakBonus[]> {
  if (!supabase) return []
  try {
    const { data, error } = await supabase
      .from('streak_bonuses')
      .select('*')
      .eq('discord_id', discordId)
      .order('created_at', { ascending: false })
      .limit(30)
    if (error || !Array.isArray(data)) return []
    const list: StreakBonus[] = []
    for (const row of data as Row[]) {
      const id = str(row.id)
      const predictionId = str(row.prediction_id)
      const createdAt = timeOf(row.created_at)
      if (!id || !predictionId || !createdAt) continue
      list.push({
        id,
        discordId,
        predictionId,
        streak: Math.max(0, num(row.streak)),
        points: Math.max(0, num(row.points)),
        createdAt,
      })
    }
    return list
  } catch {
    return []
  }
}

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

export async function loadPredictionFeed(discordId: string | null): Promise<PredictionFeed> {
  if (!supabase) return localFeed('offline')
  const [{ data, error }, config] = await Promise.all([
    supabase
      .from('predictions')
      .select('*')
      // 최신 마감이 먼저: 5분 마켓이 계속 생기므로 오래된 것만 200개로 잘리지 않게.
      .order('closes_at', { ascending: false })
      .limit(300),
    loadGroonConfig(),
  ])
  if (error) return localFeed(isMissingTable(error) ? 'missing' : 'error')

  const predictions = ((data ?? []) as Row[])
    .map(mapPrediction)
    .filter((item): item is Prediction => !!item)
    .sort(comparePredictions)

  let wallet: PointWallet | null = null
  let bets: MyBet[] = []
  let payouts: PayoutRequest[] = []
  let streakBonuses: StreakBonus[] = []
  if (discordId) {
    const [walletRes, betList, payoutRes, bonusList] = await Promise.all([
      supabase.from('point_wallets').select('*').eq('discord_id', discordId).maybeSingle(),
      // 5분 마켓이 계속 쌓여 목록에서 밀려난 마켓도 제목·결과가 남도록 마켓을 조인해 읽는다.
      loadMyBets(discordId, predictions),
      supabase
        .from('payout_requests')
        .select('*')
        .eq('discord_id', discordId)
        .order('created_at', { ascending: false })
        .limit(20),
      loadStreakBonuses(discordId),
    ])
    if (walletRes.data) wallet = mapWallet(walletRes.data as Row)
    bets = betList
    if (payoutRes.data) {
      payouts = (payoutRes.data as Row[]).map(mapPayout).filter((item): item is PayoutRequest => !!item)
    }
    streakBonuses = bonusList
  }

  return { mode: 'server', localReason: null, predictions, wallet, bets, payouts, streakBonuses, config }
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

  if (mode === 'local') return placeLocalBet(prediction, side, amount)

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

  if (mode === 'local') return requestLocalPayout(address, points)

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
    return createLocalPrediction({
      category: input.category,
      title,
      yesLabel: input.yesLabel,
      noLabel: input.noLabel,
      closesAt: input.closesAt,
      autoKind,
    })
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

  if (mode === 'local') return resolveLocalPrediction(prediction, outcome)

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

/** 실시간 참여 한 줄 — 남의 베팅도 닉네임·방향·금액만 공개하는 RPC 결과. */
export interface RecentBetRow {
  predictionId: string
  author: string
  side: Side
  amount: number
  createdAt: number
}

/**
 * 최근 베팅 참여자(닉네임·방향·금액) — 예측 카드의 '실시간 참여' 목록.
 * 서버에 `recent_prediction_bets` 함수(v096 SQL)가 있으면 읽고, 없으면 빈 배열.
 */
export async function loadRecentPredictionBets(ids: string[], limit = 6): Promise<RecentBetRow[]> {
  if (!supabase || !ids.length) return []
  try {
    const { data, error } = await supabase.rpc('recent_prediction_bets', {
      p_prediction_ids: ids,
      p_limit: limit,
    })
    if (error || !Array.isArray(data)) return []
    const rows: RecentBetRow[] = []
    for (const row of data as Row[]) {
      const predictionId = str(row.prediction_id)
      const author = str(row.author)
      if (!predictionId || !author) continue
      rows.push({
        predictionId,
        author,
        side: str(row.side).toLowerCase() === 'no' ? 'no' : 'yes',
        amount: Math.max(0, num(row.amount)),
        createdAt: timeOf(row.created_at) ?? 0,
      })
    }
    return rows
  } catch {
    return []
  }
}
