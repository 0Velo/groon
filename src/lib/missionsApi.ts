/**
 * 오늘의 미션 서버 API — Supabase RPC `claim_daily_mission` · 수령 기록 · 포인트 내역.
 * SQL(v100_missions_follows.sql)이 아직 없으면 조용히 빈 값 / MISSING 으로 돌려준다.
 */
import { supabase } from './supabase'
import { kstDayKey, type MissionKey } from './missions'

export interface MissionClaim {
  missionKey: MissionKey
  claimDay: string
  points: number
  createdAt: number
}

export interface PointTransaction {
  id: string
  amount: number
  kind: string
  reason: string
  refId: string | null
  createdAt: number
}

export type MissionClaimError = 'GUEST' | 'NOT_COMPLETED' | 'ALREADY' | 'MISSING' | 'NETWORK'

export interface MissionClaimResult {
  error: MissionClaimError | null
  points?: number
  balance?: number
}

interface PostgresLikeError {
  code?: string
  message?: string
}

function isMissingSchema(error: PostgresLikeError | null | undefined): boolean {
  if (!error) return false
  const code = error.code ?? ''
  const message = error.message ?? ''
  if (code === '42P01' || code === 'PGRST205' || code === '42883') return true
  return /does not exist|schema cache|could not find the table|could not find the function/i.test(message)
}

function numOf(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : 0
}

function timeOf(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string') {
    const t = new Date(value).getTime()
    return Number.isFinite(t) ? t : 0
  }
  return Math.max(0, Date.now())
}

/** 오늘(KST) 내가 이미 받은 미션 기록. authenticated RLS 로 본인 행만 읽힌다. */
export async function loadTodayMissionClaims(discordId: string | null, now: number = Date.now()): Promise<MissionClaim[]> {
  if (!supabase || !discordId) return []
  try {
    const { data, error } = await supabase
      .from('daily_mission_claims')
      .select('mission_key, claim_day, points, created_at')
      .eq('discord_id', discordId)
      .eq('claim_day', kstDayKey(now))
      .limit(10)
    if (error || !Array.isArray(data)) return []
    const out: MissionClaim[] = []
    for (const raw of data as Record<string, unknown>[]) {
      const key = raw.mission_key === 'predict' || raw.mission_key === 'feed' ? raw.mission_key : null
      if (!key) continue
      out.push({
        missionKey: key,
        claimDay: String(raw.claim_day ?? kstDayKey(now)),
        points: Math.max(0, numOf(raw.points)),
        createdAt: timeOf(raw.created_at),
      })
    }
    return out
  } catch {
    return []
  }
}

/** 최근 포인트 내역 — 지갑 탭 '최근 내역'에 미션 보상 etc. 를 합쳐 보여 준다. */
export async function loadPointTransactions(discordId: string | null, limit = 40): Promise<PointTransaction[]> {
  if (!supabase || !discordId) return []
  try {
    const { data, error } = await supabase
      .from('point_transactions')
      .select('id, amount, kind, reason, ref_id, created_at')
      .eq('discord_id', discordId)
      .order('created_at', { ascending: false })
      .limit(Math.max(1, Math.min(100, limit)))
    if (error || !Array.isArray(data)) return []
    const out: PointTransaction[] = []
    for (const raw of data as Record<string, unknown>[]) {
      const id = String(raw.id ?? '')
      if (!id) continue
      out.push({
        id,
        amount: numOf(raw.amount),
        kind: String(raw.kind ?? 'etc'),
        reason: String(raw.reason ?? ''),
        refId: raw.ref_id == null ? null : String(raw.ref_id),
        createdAt: timeOf(raw.created_at),
      })
    }
    return out
  } catch {
    return []
  }
}

interface ClaimRpcBody {
  ok?: boolean
  error?: string
  points?: number
  balance?: number
}

/**
 * 오늘의 미션 수령 — 서버가 완료 여부를 다시 검증하고 하루 1회만 +500P 적립.
 * 결과를 토스트·수령 기록·지갑 잔액 갱신에 그대로 쓴다.
 */
export async function claimDailyMission(key: MissionKey): Promise<MissionClaimResult> {
  if (!supabase) return { error: 'GUEST' }
  try {
    const { data, error } = await supabase.rpc('claim_daily_mission', { p_mission_key: key })
    if (error) {
      if (isMissingSchema(error)) return { error: 'MISSING' }
      return { error: 'NETWORK' }
    }
    const body = (data ?? null) as ClaimRpcBody | null
    if (body?.ok) {
      return { error: null, points: Math.max(0, numOf(body.points) || 500), balance: body.balance }
    }
    switch (body?.error) {
      case 'not_logged_in':
        return { error: 'GUEST' }
      case 'not_completed':
        return { error: 'NOT_COMPLETED' }
      case 'already_claimed':
        return { error: 'ALREADY' }
      case 'bad_mission':
        return { error: 'NETWORK' }
      default:
        return { error: 'NETWORK' }
    }
  } catch {
    return { error: 'NETWORK' }
  }
}
