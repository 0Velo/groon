/**
 * Groon v0.11.0 — 거래소 UID 인증 신청·심사 모델 (v0.18.0: AlphaX 추가 · BloFin 데이터 보존).
 *
 * `인증` 뱃지는 public_profiles.is_member → point_wallets.is_member 에서 온다.
 * 유저가 거래소 UID 를 입력해 신청하면 uid_verifications 에 pending 행이 생기고,
 * 검증(운영자 승인 또는 v0.18.0 알파엑스 자동 검증)이 끝나면 verified 로 바뀌며
 * 인증 뱃지(is_member)가 붙는다.
 */
import { supabase } from './supabase'
import { t, type Lang } from './i18n'

export type UidExchange = 'blofin' | 'alphax'
export type UidVerificationStatus = 'pending' | 'verified' | 'rejected'

/** v0.18.0 — 유저 화면 UID 인증은 AlphaX 단독. (blofin 행·데이터는 그대로 보존) */
export const UID_EXCHANGES: { id: UidExchange; label: string; placeholder: string }[] = [
  { id: 'alphax', label: 'AlphaX', placeholder: 'AlphaX UID (예: 1234567)' },
]

export interface UidVerification {
  discordId: string
  exchange: UidExchange
  uid: string
  status: UidVerificationStatus
  nickname: string | null
  /** BloFin 어필리에이트 산하 가입자 조회로 자동 승인됐는지 (v0.12.0). */
  autoVerified?: boolean
  matchedDeposit?: number | null
  matchedVolume?: number | null
  reviewedAt: number | null
  createdAt: number
  updatedAt: number
}

export function exchangeLabelOf(exchange: string | null | undefined): string {
  const id = String(exchange ?? '').trim().toLowerCase()
  if (id === 'alphax') return 'AlphaX'
  if (id === 'blofin') return '블로핀'
  return '거래소'
}

export function asUidExchange(value: unknown): UidExchange {
  return String(value ?? '').trim().toLowerCase() === 'blofin' ? 'blofin' : 'alphax'
}

/** v0.18.0 — AlphaX UID 카드가 쓰는 상태 라벨 i18n 키. */
export function alphaxStatusKey(status: UidVerificationStatus | null | undefined): string {
  switch (status) {
    case 'pending':
      return 'alphax.statusPending'
    case 'verified':
      return 'alphax.statusVerified'
    case 'rejected':
      return 'alphax.statusRejected'
    default:
      return 'alphax.statusNone'
  }
}

export function normalizeUid(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, '').trim()
}

/** 서버 RPC 와 같은 규칙 — 영문·숫자·_·- 3~64자. */
export function isValidUid(value: unknown): boolean {
  return /^[A-Za-z0-9_-]{3,64}$/.test(normalizeUid(value))
}

export function uidInputError(value: unknown): string | null {
  const uid = normalizeUid(value)
  if (!uid) return '거래소 UID를 입력해 주세요'
  if (!isValidUid(uid)) return 'UID는 영문·숫자·_·- 3~64자로 입력해 주세요'
  return null
}

export function uidStatusLabel(status: UidVerificationStatus | null | undefined): string {
  switch (status) {
    case 'pending':
      return '심사 중'
    case 'verified':
      return '인증 완료'
    case 'rejected':
      return '거절됨'
    default:
      return '미인증'
  }
}

/** 시트에 그대로 보여 주는 한 줄 상태 문구. */
export function uidVerificationSummary(v: Pick<UidVerification, 'status' | 'uid'> | null | undefined, lang: Lang = 'ko'): string {
  if (!v) return t('uid.none', undefined, lang)
  if (v.status === 'pending') return t('uid.pending', { uid: v.uid }, lang)
  if (v.status === 'verified') return t('uid.verified', { uid: v.uid }, lang)
  return t('uid.rejected', { uid: v.uid }, lang)
}

function timeOf(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const parsed = new Date(String(value)).getTime()
  return Number.isFinite(parsed) ? parsed : null
}

function statusOf(value: unknown): UidVerificationStatus {
  return value === 'verified' || value === 'rejected' ? value : 'pending'
}

/** uid_verifications row (camel/snake) → 화면 모델. 알려진 거래소(alphax·blofin) 외 행은 무시한다. */
export function parseUidVerification(raw: unknown): UidVerification | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const discordId = String(row.discordId ?? row.discord_id ?? '').trim()
  const uid = normalizeUid(row.uid)
  const exchange = String(row.exchange ?? '').trim().toLowerCase()
  if (!discordId || !uid || (exchange && exchange !== 'blofin' && exchange !== 'alphax')) return null
  const nicknameRaw = row.requested_nickname ?? row.requestedNickname ?? row.nickname
  const matchedDeposit = row.matched_deposit ?? row.matchedDeposit
  const matchedVolume = row.matched_volume ?? row.matchedVolume
  return {
    discordId,
    exchange: exchange === 'blofin' ? 'blofin' : 'alphax',
    uid,
    status: statusOf(row.status),
    nickname: nicknameRaw ? String(nicknameRaw) : null,
    autoVerified: row.auto_verified === true || row.autoVerified === true,
    matchedDeposit: matchedDeposit === undefined || matchedDeposit === null || matchedDeposit === '' ? null : Number(matchedDeposit),
    matchedVolume: matchedVolume === undefined || matchedVolume === null || matchedVolume === '' ? null : Number(matchedVolume),
    reviewedAt: timeOf(row.reviewed_at ?? row.reviewedAt),
    createdAt: timeOf(row.created_at ?? row.createdAt) ?? 0,
    updatedAt: timeOf(row.updated_at ?? row.updatedAt) ?? 0,
  }
}

export function parseUidVerificationList(data: unknown): UidVerification[] {
  if (!Array.isArray(data)) return []
  const out: UidVerification[] = []
  for (const item of data) {
    const parsed = parseUidVerification(item)
    if (parsed) out.push(parsed)
  }
  return out
}

export function pickVerification(list: UidVerification[], exchange: UidExchange = 'alphax'): UidVerification | null {
  return list.find((item) => item.exchange === exchange) ?? null
}

export function pendingCount(list: UidVerification[]): number {
  return list.filter((item) => item.status === 'pending').length
}

export function uidErrorMessage(code: string | null | undefined): string {
  switch (String(code ?? '')) {
    case 'not_logged_in':
      return '디스코드 로그인 후 신청할 수 있어요'
    case 'bad_exchange':
      return '거래소를 다시 선택해 주세요'
    case 'bad_uid':
      return 'UID는 영문·숫자·_·- 3~64자로 입력해 주세요'
    case 'forbidden':
      return '운영자만 승인·거절할 수 있어요'
    case 'not_found':
      return '신청 기록을 찾을 수 없어요'
    case 'not_pending':
      return '이미 처리된 신청이에요'
    default:
      return '처리하지 못했어요 · 잠시 뒤 다시 시도해 주세요'
  }
}

export interface UidSubmitResult {
  ok: boolean
  error: string | null
  status?: UidVerificationStatus
  uid?: string
  already?: boolean
}

export interface UidReviewResult {
  ok: boolean
  error: string | null
  status?: UidVerificationStatus
  isMember?: boolean
}

/** 유저 본인 — BloFin UID 인증 신청/갱신. */
export async function submitUidVerification(exchange: UidExchange, uidInput: string): Promise<UidSubmitResult> {
  const uid = normalizeUid(uidInput)
  const localError = uidInputError(uid)
  if (localError) return { ok: false, error: 'bad_uid' }
  if (!supabase) return { ok: false, error: 'network' }
  try {
    const { data, error } = await supabase.rpc('submit_uid_verification', {
      p_exchange: exchange,
      p_uid: uid,
    })
    if (error || !data) return { ok: false, error: 'network' }
    const res = data as Record<string, unknown>
    if (res.ok !== true) return { ok: false, error: String(res.error ?? 'unknown') }
    return {
      ok: true,
      error: null,
      status: statusOf(res.status),
      uid: normalizeUid(res.uid ?? uid),
      already: res.already === true,
    }
  } catch {
    return { ok: false, error: 'network' }
  }
}

/** 내 UID 인증 신청 목록 (RLS: 본인 행만). */
export async function loadMyUidVerifications(discordId: string | null | undefined): Promise<UidVerification[]> {
  if (!supabase || !discordId) return []
  try {
    const { data, error } = await supabase
      .from('uid_verifications')
      .select('*')
      .eq('discord_id', discordId)
      .order('updated_at', { ascending: false })
    if (error || !data) return []
    return parseUidVerificationList(data)
  } catch {
    return []
  }
}

/** 운영자 — 대기 중인 UID 인증 신청 목록 (RLS: 운영자 전체 SELECT). */
export async function loadPendingUidVerifications(): Promise<UidVerification[]> {
  if (!supabase) return []
  try {
    const { data, error } = await supabase
      .from('uid_verifications')
      .select('*')
      .eq('status', 'pending')
      .order('updated_at', { ascending: true })
      .limit(200)
    if (error || !data) return []
    return parseUidVerificationList(data)
  } catch {
    return []
  }
}

/** 운영자 — 대기 중인 신청 1탭 승인(인증 뱃지 즉시 부여) / 거절. */
export async function reviewUidVerification(discordId: string, approve: boolean): Promise<UidReviewResult> {
  if (!supabase) return { ok: false, error: 'network' }
  try {
    const { data, error } = await supabase.rpc('review_uid_verification', {
      p_discord_id: discordId,
      p_approve: approve,
    })
    if (error || !data) return { ok: false, error: 'network' }
    const res = data as Record<string, unknown>
    if (res.ok !== true) return { ok: false, error: String(res.error ?? 'unknown') }
    return {
      ok: true,
      error: null,
      status: statusOf(res.status),
      isMember: res.is_member === true,
    }
  } catch {
    return { ok: false, error: 'network' }
  }
}
