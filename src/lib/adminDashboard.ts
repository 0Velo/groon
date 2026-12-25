/**
 * Groon v0.19.3 — 어드민 대시보드 데이터.
 *
 *  · 그룬 실시간 집계 — Supabase 직접 조회(profiles · uid_verifications(alphax) · predictions · feed_items).
 *    운영자(is_operator())만 RLS 상 전체 행을 볼 수 있다.
 *  · 알파엑스 A97KvA 어필리에이트 스냅샷 — public.affiliate_snapshots (supabase/v193_admin_dashboard.sql).
 *    알파엑스는 어필리에이트 API 가 없어 1시간 자동 체크가 파트너 대시보드에서 읽은 값을 업로드한다.
 *    표는 운영자 전용 RLS(anon 접근 불가)라 일반 유저 화면에는 절대 나오지 않는다.
 *  · 이 파일의 커미션·거래량 수치는 어드민 패널 대시보드 안에서만 표시한다.
 */
import { isSupabaseConfigured, supabase } from './supabase'
import { ALPHAX_CODE } from './alphax'

export interface AffiliateCustomer {
  uid: string
  registeredAt: number | null
  firstDepositAt: number | null
  depositUsdt: number | null
  volumeUsdt: number | null
  note: string | null
}

export interface AffiliateSnapshot {
  id: string
  exchange: string
  referralCode: string
  /** 알파엑스 파트너 대시보드 기준 확인 시각(매시 :15 갱신). */
  capturedAt: number
  /** Supabase 에 업로드된 시각. */
  syncedAt: number
  totalReferrals: number
  signups7d: number | null
  depositors7d: number | null
  depositUsdt7d: number | null
  traders7d: number | null
  spotVolume7dUsdt: number | null
  futuresVolume7dUsdt: number | null
  commission7dUsdt: number | null
  totalVolumeUsdt: number | null
  totalCommissionUsdt: number | null
  customers: AffiliateCustomer[]
  source: string
}

export interface DashboardCounts {
  members: number
  uidPending: number
  uidVerified: number
  uidRejected: number
  predictionsOpen: number
  predictionsTotal: number
  chats: number
  signals: number
}

export interface SnapshotLoad {
  snapshot: AffiliateSnapshot | null
  /** v193 SQL 미적용(표 없음) 또는 Supabase 미연결. */
  missing: boolean
  error: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''))
  return Number.isFinite(parsed) ? parsed : null
}

function timeOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const parsed = new Date(String(value)).getTime()
  return Number.isFinite(parsed) ? parsed : null
}

export function parseAffiliateCustomer(raw: unknown): AffiliateCustomer | null {
  if (!isRecord(raw)) return null
  const uid = String(raw.uid ?? raw.UID ?? '').trim()
  if (!uid) return null
  const noteRaw = raw.note ?? raw.memo
  return {
    uid: uid.slice(0, 64),
    registeredAt: timeOrNull(raw.registeredAt ?? raw.registered_at ?? raw.registerAt),
    firstDepositAt: timeOrNull(raw.firstDepositAt ?? raw.first_deposit_at ?? raw.firstDepositTime),
    depositUsdt: numOrNull(raw.depositUsdt ?? raw.deposit_usdt),
    volumeUsdt: numOrNull(raw.volumeUsdt ?? raw.volume_usdt),
    note: noteRaw ? String(noteRaw).slice(0, 120) : null,
  }
}

/** 최근 가입순(registeredAt 내림차순, 날짜 없는 행은 뒤로). */
export function sortCustomers(customers: AffiliateCustomer[]): AffiliateCustomer[] {
  return [...customers].sort((a, b) => (b.registeredAt ?? 0) - (a.registeredAt ?? 0))
}

export function parseAffiliateSnapshot(raw: unknown): AffiliateSnapshot | null {
  if (!isRecord(raw)) return null
  const id = String(raw.id ?? '').trim()
  const capturedAt = timeOrNull(raw.captured_at ?? raw.capturedAt)
  if (!id || capturedAt === null) return null
  const rawCustomers = Array.isArray(raw.customers) ? raw.customers : []
  const customers = sortCustomers(
    rawCustomers
      .map((item) => parseAffiliateCustomer(item))
      .filter((item): item is AffiliateCustomer => item !== null),
  )
  return {
    id,
    exchange: String(raw.exchange ?? 'alphax').trim().toLowerCase() || 'alphax',
    referralCode: String(raw.referral_code ?? raw.referralCode ?? ALPHAX_CODE).trim() || ALPHAX_CODE,
    capturedAt,
    syncedAt: timeOrNull(raw.synced_at ?? raw.syncedAt) ?? capturedAt,
    totalReferrals: Math.max(0, numOrNull(raw.total_referrals ?? raw.totalReferrals) ?? 0),
    signups7d: numOrNull(raw.signups_7d ?? raw.signups7d),
    depositors7d: numOrNull(raw.depositors_7d ?? raw.depositors7d),
    depositUsdt7d: numOrNull(raw.deposit_usdt_7d ?? raw.depositUsdt7d),
    traders7d: numOrNull(raw.traders_7d ?? raw.traders7d),
    spotVolume7dUsdt: numOrNull(raw.spot_volume_7d_usdt ?? raw.spotVolume7dUsdt),
    futuresVolume7dUsdt: numOrNull(raw.futures_volume_7d_usdt ?? raw.futuresVolume7dUsdt),
    commission7dUsdt: numOrNull(raw.commission_7d_usdt ?? raw.commission7dUsdt),
    totalVolumeUsdt: numOrNull(raw.total_volume_usdt ?? raw.totalVolumeUsdt),
    totalCommissionUsdt: numOrNull(raw.total_commission_usdt ?? raw.totalCommissionUsdt),
    customers,
    source: String(raw.source ?? 'manual').trim() || 'manual',
  }
}

/** 최근 7일 거래량 = 현물 + 선물 (둘 다 없으면 null → 화면에 `—`). */
export function volume7dTotal(snapshot: AffiliateSnapshot | null | undefined): number | null {
  if (!snapshot) return null
  const spot = snapshot.spotVolume7dUsdt
  const futures = snapshot.futuresVolume7dUsdt
  if (spot === null && futures === null) return null
  return (spot ?? 0) + (futures ?? 0)
}

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  if (error.code === '42P01' || error.code === 'PGRST205') return true
  return /does not exist|schema cache|relation .*affiliate_snapshots/i.test(error.message ?? '')
}

/** 어드민 대시보드 — 그룬 앱 실시간 집계(운영자 RLS 로 전체 행 조회). 실패 시 null. */
export async function fetchDashboardCounts(): Promise<DashboardCounts | null> {
  if (!isSupabaseConfigured || !supabase) return null
  try {
    const head = { count: 'exact' as const, head: true }
    const [members, pending, verified, rejected, openPred, totalPred, chats, signals] = await Promise.all([
      supabase.from('profiles').select('id', head),
      supabase.from('uid_verifications').select('discord_id', head).eq('exchange', 'alphax').eq('status', 'pending'),
      supabase.from('uid_verifications').select('discord_id', head).eq('exchange', 'alphax').eq('status', 'verified'),
      supabase.from('uid_verifications').select('discord_id', head).eq('exchange', 'alphax').eq('status', 'rejected'),
      supabase.from('predictions').select('id', head).eq('status', 'open'),
      supabase.from('predictions').select('id', head),
      supabase.from('feed_items').select('id', head).eq('kind', 'chat'),
      supabase.from('feed_items').select('id', head).eq('kind', 'signal'),
    ])
    if (members.error) return null
    return {
      members: members.count ?? 0,
      uidPending: pending.error ? 0 : (pending.count ?? 0),
      uidVerified: verified.error ? 0 : (verified.count ?? 0),
      uidRejected: rejected.error ? 0 : (rejected.count ?? 0),
      predictionsOpen: openPred.error ? 0 : (openPred.count ?? 0),
      predictionsTotal: totalPred.error ? 0 : (totalPred.count ?? 0),
      chats: chats.error ? 0 : (chats.count ?? 0),
      signals: signals.error ? 0 : (signals.count ?? 0),
    }
  } catch {
    return null
  }
}

/** 최신 알파엑스 스냅샷 1건. 표가 없으면 missing=true 로 조용히 떨어진다(앱 크래시 금지). */
export async function loadLatestAffiliateSnapshot(): Promise<SnapshotLoad> {
  if (!isSupabaseConfigured || !supabase) return { snapshot: null, missing: true, error: null }
  try {
    const { data, error } = await supabase
      .from('affiliate_snapshots')
      .select('*')
      .eq('exchange', 'alphax')
      .order('captured_at', { ascending: false })
      .limit(1)
    if (error) {
      if (isMissingTableError(error)) return { snapshot: null, missing: true, error: null }
      return { snapshot: null, missing: false, error: error.message || 'snapshot_load_failed' }
    }
    const row = Array.isArray(data) && data.length > 0 ? data[0] : null
    return { snapshot: row ? parseAffiliateSnapshot(row) : null, missing: false, error: null }
  } catch (err) {
    return { snapshot: null, missing: false, error: err instanceof Error ? err.message : 'snapshot_load_failed' }
  }
}

/* ------------------------------------------------------------------ 표시 포맷 */

const countFormatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const usdtFormatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

/** 0 이면 0, 아니면 값 그대로(소수 둘째 자리까지) + ` —` 는 null. */
export function fmtUsdt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `${usdtFormatter.format(value)} USDT`
}

export function fmtUsdtNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return usdtFormatter.format(value)
}

export function fmtCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return countFormatter.format(Math.round(value))
}

const kstFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** KST 기준 `YYYY-MM-DD HH:mm`. */
export function fmtKstDateTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) return '—'
  const parts = kstFormatter.formatToParts(new Date(ms))
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  const hour = pick('hour') === '24' ? '00' : pick('hour')
  return `${pick('year')}-${pick('month')}-${pick('day')} ${hour}:${pick('minute')}`
}

/** KST 기준 `MM-DD HH:mm` — UID 목록용 짧은 표기. */
export function fmtKstShort(ms: number | null | undefined): string {
  const full = fmtKstDateTime(ms)
  return full === '—' ? full : full.slice(5)
}
