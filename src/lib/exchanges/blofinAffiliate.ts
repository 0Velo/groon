/**
 * Groon v0.12.0 — BloFin 어필리에이트 자동 인증 · 어드민 실적 대시보드 클라이언트.
 *
 * BloFin 어필리에이트 API(docs.blofin.com · 2026-12-22):
 *  · GET /api/v1/affiliate/basic                     — 어필리에이트 기본 정보
 *  · GET /api/v1/affiliate/invitees?uid=&limit=      — 직접 초대 가입자 (limit 최대 200)
 *  · GET /api/v1/affiliate/invitees/daily/info?uid=  — 가입자별 일별 커미션
 *  · 미등록 시 HTTP 200 · code '80006' · msg 'non exist affiliate'
 *
 * 서버(`blofin-affiliate` Edge Function)가 어필리에이트 키로 조회해 집계한다.
 *  · commission_summary · invitees_list → 운영자 전용 (비운영자 403 forbidden)
 *  · verify_uid → 로그인 본인 UID 자동 인증 (인증 뱃지 = point_wallets.is_member)
 * 키 원문·시크릿은 브라우저로 내려오지 않는다.
 */
import { supabase } from '../supabase'

export const AFFILIATE_MISSING_CODE = '80006'
export const AFFILIATE_PENDING_MESSAGE = '블로핀 어필리에이트 세팅 반영 대기 중 · 반영 즉시 자동 집계됩니다'
export const AFFILIATE_REGION = 'ap-northeast-1'

/* ------------------------------------------------------------------ */
/* 모델                                                                */
/* ------------------------------------------------------------------ */

export interface AffiliateBasic {
  commissionRate: number
  cashbackRate: number
  totalCommission: number
  referralCode: string
  referralLink: string
  directInvitees: number
  subInvitees: number
  tradeInvitees: number
  totalTradingVolume: number
  updateTime: number | null
  directCommission7d: number
  directCommission30d: number
  subCommission7d: number
  subCommission30d: number
  directInvitee7d: number
  directInvitee30d: number
  subInvitee7d: number
  subInvitee30d: number
}

export interface AffiliateInvitee {
  uid: string
  uidMasked: string
  registerTime: number | null
  totalDeposit: number
  totalTradingVolume: number
  totalTradingFee: number
  totalCommision: number
  tradeVol30Day: number
  kycLevel: string
  referralCode: string
}

export interface AffiliateDailyPoint {
  day: string
  commission: number
  fee: number
  cashback: number
  tradingVolume: number
  invitees: number
}

export interface AffiliateSummary {
  directInvitees: number
  subInvitees: number
  tradeInvitees: number
  inviteeCount: number
  depositInvitees: number
  tradeUsers: number
  totalDeposit: number
  totalTradingVolume: number
  totalCommission: number
  totalInviteeCommission: number
}

export interface AffiliateDashboardData {
  status: 'ready' | 'pending_affiliate'
  fetchedAt: number
  basic: AffiliateBasic | null
  summary: AffiliateSummary
  daily: AffiliateDailyPoint[]
  invitees: AffiliateInvitee[]
  message?: string
}

export const EMPTY_AFFILIATE_SUMMARY: AffiliateSummary = {
  directInvitees: 0,
  subInvitees: 0,
  tradeInvitees: 0,
  inviteeCount: 0,
  depositInvitees: 0,
  tradeUsers: 0,
  totalDeposit: 0,
  totalTradingVolume: 0,
  totalCommission: 0,
  totalInviteeCommission: 0,
}

/* ------------------------------------------------------------------ */
/* 값 정규화 · 포맷                                                     */
/* ------------------------------------------------------------------ */

export function affiliateNum(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback
  const text = String(value ?? '').replace(/,/g, '').trim()
  if (!text) return fallback
  const n = Number(text)
  return Number.isFinite(n) ? n : fallback
}

function strOf(value: unknown): string {
  return String(value ?? '').trim()
}

/** UID 마스킹 — 앞 4 · 뒤 4만 남긴다 (예: 6114••••015). */
export function maskAffiliateUid(uid: unknown): string {
  const text = strOf(uid)
  if (text.length > 8) return `${text.slice(0, 4)}••••${text.slice(-4)}`
  if (text.length >= 4) return `${text.slice(0, 2)}••••${text.slice(-2)}`
  return text ? '••••' : '—'
}

/** 숫자 → 천 단위 쉼표 문자열 (예: 1234.5 → '1,234.50'). */
export function formatAffiliateAmount(value: unknown, digits = 2): string {
  const n = affiliateNum(value, 0)
  const fixed = n.toFixed(digits)
  const [whole, frac] = fixed.split('.')
  const sign = whole.startsWith('-') ? '-' : ''
  const grouped = whole.replace(/^-/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${sign}${grouped}${frac ? `.${frac}` : ''}`
}

/** 금액 + USDT 단위 (예: '1,234.50 USDT'). */
export function formatAffiliateUsdt(value: unknown, digits = 2): string {
  return `${formatAffiliateAmount(value, digits)} USDT`
}

/** KST 기준 YYYY.MM.DD — 운영체제 타임존과 무관하게 같은 날짜를 보여 준다. */
export function formatAffiliateDate(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return '—'
  const d = new Date(ms + 9 * 3600 * 1000)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}.${m}.${day}`
}

/** 'YYYY-MM-DD' → 'MM.DD' (차트 축 라벨). */
export function formatAffiliateDay(day: string): string {
  const parts = strOf(day).split('-')
  if (parts.length !== 3) return strOf(day).slice(5) || '—'
  return `${parts[1]}.${parts[2]}`
}

function kstDayOf(ms: number): string {
  const normalized = ms > 0 && ms < 1e12 ? ms * 1000 : ms
  return new Date(normalized + 9 * 3600 * 1000).toISOString().slice(0, 10)
}

/* ------------------------------------------------------------------ */
/* 파싱                                                                */
/* ------------------------------------------------------------------ */

export function parseAffiliateBasic(raw: unknown): AffiliateBasic {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const updateRaw = data.updateTime
  const updateTime = updateRaw === undefined || updateRaw === null || updateRaw === '' ? null : affiliateNum(updateRaw, 0) || null
  return {
    commissionRate: affiliateNum(data.commissionRate, 0),
    cashbackRate: affiliateNum(data.cashbackRate, 0),
    totalCommission: affiliateNum(data.totalCommission, 0),
    referralCode: strOf(data.referralCode),
    referralLink: strOf(data.referralLink),
    directInvitees: affiliateNum(data.directInvitees, 0),
    subInvitees: affiliateNum(data.subInvitees, 0),
    tradeInvitees: affiliateNum(data.tradeInvitees, 0),
    totalTradingVolume: affiliateNum(data.totalTradingVolume, 0),
    updateTime,
    directCommission7d: affiliateNum(data.directCommission7d, 0),
    directCommission30d: affiliateNum(data.directCommission30d, 0),
    subCommission7d: affiliateNum(data.subCommission7d, 0),
    subCommission30d: affiliateNum(data.subCommission30d, 0),
    directInvitee7d: affiliateNum(data.directInvitee7d, 0),
    directInvitee30d: affiliateNum(data.directInvitee30d, 0),
    subInvitee7d: affiliateNum(data.subInvitee7d, 0),
    subInvitee30d: affiliateNum(data.subInvitee30d, 0),
  }
}

export function parseAffiliateInvitee(raw: unknown): AffiliateInvitee | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const uid = strOf(row.uid)
  if (!uid) return null
  const registerRaw = row.registerTime
  const registerTime =
    registerRaw === undefined || registerRaw === null || registerRaw === '' ? null : affiliateNum(registerRaw, 0) || null
  return {
    uid,
    uidMasked: maskAffiliateUid(uid),
    registerTime,
    totalDeposit: affiliateNum(row.totalDeposit, 0),
    totalTradingVolume: affiliateNum(row.totalTradingVolume, 0),
    totalTradingFee: affiliateNum(row.totalTradingFee, 0),
    totalCommision: affiliateNum(row.totalCommision ?? row.totalCommission, 0),
    tradeVol30Day: affiliateNum(row.tradeVol30Day, 0),
    kycLevel: strOf(row.kycLevel),
    referralCode: strOf(row.referralCode),
  }
}

/** 직접 초대 가입자 원본 목록 → 화면 모델 (커미션 높은 순). */
export function parseAffiliateInvitees(raw: unknown): AffiliateInvitee[] {
  if (!Array.isArray(raw)) return []
  const out: AffiliateInvitee[] = []
  for (const item of raw) {
    const parsed = parseAffiliateInvitee(item)
    if (parsed) out.push(parsed)
  }
  return out.sort((a, b) => b.totalCommision - a.totalCommision || b.totalTradingVolume - a.totalTradingVolume)
}

/**
 * BloFin `/api/v1/affiliate/invitees/daily/info` 원본 행(여러 가입자 합본)을 KST 날짜별로 합산한다.
 * 입력 행: { uid?, commission, commissionTime(ms), fee, cashback, tradingVolume }
 */
export function aggregateDailyCommission(raw: unknown): AffiliateDailyPoint[] {
  if (!Array.isArray(raw)) return []
  const map = new Map<string, { point: AffiliateDailyPoint; uids: Set<string>; rows: number }>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const time = affiliateNum(row.commissionTime, 0)
    if (!(time > 0)) continue
    const day = kstDayOf(time)
    if (!map.has(day)) {
      map.set(day, {
        point: { day, commission: 0, fee: 0, cashback: 0, tradingVolume: 0, invitees: 0 },
        uids: new Set<string>(),
        rows: 0,
      })
    }
    const bucket = map.get(day)!
    bucket.point.commission += affiliateNum(row.commission, 0)
    bucket.point.fee += affiliateNum(row.fee, 0)
    bucket.point.cashback += affiliateNum(row.cashback, 0)
    bucket.point.tradingVolume += affiliateNum(row.tradingVolume, 0)
    bucket.rows += 1
    const uid = strOf(row.uid)
    if (uid) bucket.uids.add(uid)
  }
  return [...map.values()]
    .map(({ point, uids, rows }) => ({
      day: point.day,
      commission: Math.round(point.commission * 1e10) / 1e10,
      fee: Math.round(point.fee * 1e10) / 1e10,
      cashback: Math.round(point.cashback * 1e10) / 1e10,
      tradingVolume: Math.round(point.tradingVolume * 1e6) / 1e6,
      invitees: uids.size > 0 ? uids.size : rows,
    }))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
}

export function parseAffiliateDaily(raw: unknown): AffiliateDailyPoint[] {
  if (!Array.isArray(raw)) return []
  const out: AffiliateDailyPoint[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const day = strOf(row.day)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue
    out.push({
      day,
      commission: affiliateNum(row.commission, 0),
      fee: affiliateNum(row.fee, 0),
      cashback: affiliateNum(row.cashback, 0),
      tradingVolume: affiliateNum(row.tradingVolume, 0),
      invitees: Math.max(0, Math.round(affiliateNum(row.invitees, 0))),
    })
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
}

/** basic · 초대 가입자 · 일별 행 → 대시보드 데이터(요약 KPI 포함). */
export function buildAffiliateDashboard(
  basicRaw: unknown,
  inviteeRowsRaw: unknown,
  dailyRowsRaw: unknown,
): { basic: AffiliateBasic; summary: AffiliateSummary; invitees: AffiliateInvitee[]; daily: AffiliateDailyPoint[] } {
  const basic = parseAffiliateBasic(basicRaw)
  const invitees = parseAffiliateInvitees(inviteeRowsRaw)
  const daily = parseAffiliateDaily(dailyRowsRaw)
  const depositInvitees = invitees.filter((row) => row.totalDeposit > 0).length
  const tradeUsers = invitees.filter((row) => row.totalTradingVolume > 0).length
  const totalDeposit = invitees.reduce((acc, row) => acc + row.totalDeposit, 0)
  const totalInviteeVolume = invitees.reduce((acc, row) => acc + row.totalTradingVolume, 0)
  const totalInviteeCommission = invitees.reduce((acc, row) => acc + row.totalCommision, 0)
  const summary: AffiliateSummary = {
    directInvitees: basic.directInvitees || invitees.length,
    subInvitees: basic.subInvitees,
    tradeInvitees: basic.tradeInvitees || tradeUsers,
    inviteeCount: invitees.length,
    depositInvitees,
    tradeUsers,
    totalDeposit: Math.round(totalDeposit * 1e6) / 1e6,
    totalTradingVolume: basic.totalTradingVolume || Math.round(totalInviteeVolume * 1e6) / 1e6,
    totalCommission: basic.totalCommission,
    totalInviteeCommission: Math.round(totalInviteeCommission * 1e10) / 1e10,
  }
  return { basic, summary, invitees, daily }
}

export function pendingAffiliateDashboard(fetchedAt = Date.now(), message = AFFILIATE_PENDING_MESSAGE): AffiliateDashboardData {
  return {
    status: 'pending_affiliate',
    fetchedAt,
    basic: null,
    summary: { ...EMPTY_AFFILIATE_SUMMARY },
    daily: [],
    invitees: [],
    message,
  }
}

function timeOfIso(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const parsed = value ? new Date(String(value)).getTime() : Number.NaN
  return Number.isFinite(parsed) ? parsed : Date.now()
}

/** `blofin-affiliate` Edge Function `commission_summary` 응답 → 대시보드 모델. */
export function parseAffiliateSummaryResponse(payload: unknown): AffiliateDashboardData | null {
  if (!payload || typeof payload !== 'object') return null
  const obj = payload as Record<string, unknown>
  if (obj.ok === false) return null
  const fetchedAt = timeOfIso(obj.fetchedAt)
  const status = strOf(obj.status)
  if (status === 'pending_affiliate' || strOf(obj.code) === AFFILIATE_MISSING_CODE) {
    return pendingAffiliateDashboard(fetchedAt, strOf(obj.message) || AFFILIATE_PENDING_MESSAGE)
  }
  if (status !== 'ready' && !obj.basic && !Array.isArray(obj.invitees)) return null
  const built = buildAffiliateDashboard(obj.basic, obj.invitees, obj.daily)
  // 서버가 계산한 summary(입금·거래 인원 등)가 있으면 그 값을 우선한다.
  const srv = (obj.summary && typeof obj.summary === 'object' ? obj.summary : {}) as Record<string, unknown>
  const summary: AffiliateSummary = {
    directInvitees: affiliateNum(srv.directInvitees, built.summary.directInvitees),
    subInvitees: affiliateNum(srv.subInvitees, built.summary.subInvitees),
    tradeInvitees: affiliateNum(srv.tradeInvitees, built.summary.tradeInvitees),
    inviteeCount: affiliateNum(srv.inviteeCount, built.summary.inviteeCount),
    depositInvitees: affiliateNum(srv.depositInvitees, built.summary.depositInvitees),
    tradeUsers: affiliateNum(srv.tradeUsers, built.summary.tradeUsers),
    totalDeposit: affiliateNum(srv.totalDeposit, built.summary.totalDeposit),
    totalTradingVolume: affiliateNum(srv.totalTradingVolume, built.summary.totalTradingVolume),
    totalCommission: affiliateNum(srv.totalCommission, built.summary.totalCommission),
    totalInviteeCommission: affiliateNum(srv.totalInviteeCommission, built.summary.totalInviteeCommission),
  }
  return {
    status: 'ready',
    fetchedAt,
    basic: built.basic,
    summary,
    daily: built.daily,
    invitees: built.invitees,
  }
}

/** 일별 추이 최근 N일 + 막대 높이(0~100%). */
export function dailyTrend(points: AffiliateDailyPoint[], maxDays = 14): { point: AffiliateDailyPoint; barPct: number }[] {
  if (!Array.isArray(points) || points.length === 0) return []
  const slice = points.slice(-Math.max(1, maxDays))
  const max = Math.max(...slice.map((p) => p.commission), 0)
  return slice.map((point) => ({
    point,
    barPct: max > 0 ? Math.max(2, Math.round((point.commission / max) * 100)) : 0,
  }))
}

/** 초대자 TOP — 커미션 순 상위 N명. */
export function topAffiliateInvitees(invitees: AffiliateInvitee[], limit = 10): AffiliateInvitee[] {
  return [...invitees].sort((a, b) => b.totalCommision - a.totalCommision || b.totalTradingVolume - a.totalTradingVolume).slice(0, Math.max(1, limit))
}

/* ------------------------------------------------------------------ */
/* 접근 제어 · 에러                                                     */
/* ------------------------------------------------------------------ */

/** UI 이중 잠금 1단계 — 운영자(어드민)일 때만 실적 대시보드를 그린다. */
export function canOpenBloFinDashboard(isAdmin: boolean): boolean {
  return isAdmin === true
}

export type AffiliateError = 'GUEST' | 'FORBIDDEN' | 'MISSING' | 'NETWORK'

/** HTTP 상태 · payload → 에러 코드 (403 forbidden = 비운영자). */
export function affiliateErrorOf(payload: Record<string, unknown> | null | undefined, status: number): AffiliateError {
  if (status === 401) return 'GUEST'
  if (status === 403) return 'FORBIDDEN'
  if (status === 404) return 'MISSING'
  switch (payload?.error) {
    case 'unauthorized':
      return 'GUEST'
    case 'forbidden':
      return 'FORBIDDEN'
    case 'function_not_found':
      return 'MISSING'
    default:
      return 'NETWORK'
  }
}

export function affiliateErrorMessage(error: AffiliateError): string {
  switch (error) {
    case 'GUEST':
      return '디스코드 로그인 후 실적을 볼 수 있어요'
    case 'FORBIDDEN':
      return '운영자만 볼 수 있는 실적이에요'
    case 'MISSING':
      return '실적 서버를 준비 중이에요 · 잠시 뒤 다시 시도해 주세요'
    default:
      return '블로핀 실적을 불러오지 못했어요 · 잠시 뒤 다시 시도해 주세요'
  }
}

/* ------------------------------------------------------------------ */
/* 네트워크 래퍼                                                        */
/* ------------------------------------------------------------------ */

interface AffiliateEdgeResult {
  error: AffiliateError | null
  payload: Record<string, unknown> | null
}

async function invokeBloFinAffiliate(body: Record<string, unknown>): Promise<AffiliateEdgeResult> {
  if (!supabase) return { error: 'GUEST', payload: null }
  try {
    const baseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim().replace(/\/$/, '') ?? ''
    const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? ''
    const { data: sessionData } = await supabase.auth.getSession()
    const accessToken = sessionData?.session?.access_token
    if (!baseUrl || !accessToken) return { error: 'GUEST', payload: null }
    const res = await fetch(`${baseUrl}/functions/v1/blofin-affiliate?forceFunctionRegion=${AFFILIATE_REGION}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
    })
    let payload: Record<string, unknown> | null = null
    try {
      const parsed = await res.json()
      payload = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
    } catch {
      payload = null
    }
    if (!res.ok) return { error: affiliateErrorOf(payload, res.status), payload }
    if (!payload) return { error: 'NETWORK', payload: null }
    if (payload.ok === false) return { error: affiliateErrorOf(payload, 400), payload }
    return { error: null, payload }
  } catch {
    return { error: 'NETWORK', payload: null }
  }
}

export interface AffiliateSummaryResult {
  error: AffiliateError | null
  data?: AffiliateDashboardData
}

/** 어드민 실적 대시보드 — commission_summary (운영자 전용 · 비운영자 FORBIDDEN). */
export async function loadBloFinAffiliateSummary(days = 30): Promise<AffiliateSummaryResult> {
  const { error, payload } = await invokeBloFinAffiliate({ action: 'commission_summary', days })
  if (error) return { error }
  const data = parseAffiliateSummaryResponse(payload)
  if (!data) return { error: 'NETWORK' }
  return { error: null, data }
}

export interface AffiliateInviteesResult {
  error: AffiliateError | null
  pending?: boolean
  invitees?: AffiliateInvitee[]
}

/** 운영자 전용 — 직접 초대 가입자 목록. */
export async function loadBloFinAffiliateInvitees(limit = 200): Promise<AffiliateInviteesResult> {
  const { error, payload } = await invokeBloFinAffiliate({ action: 'invitees_list', limit })
  if (error) return { error }
  if (strOf(payload?.status) === 'pending_affiliate' || strOf(payload?.code) === AFFILIATE_MISSING_CODE) {
    return { error: null, pending: true, invitees: [] }
  }
  return { error: null, pending: false, invitees: parseAffiliateInvitees(payload?.invitees) }
}

export type AffiliateAutoVerifyStatus = 'verified' | 'pending' | 'unavailable' | 'error'

export interface AffiliateAutoVerifyResult {
  status: AffiliateAutoVerifyStatus
  error?: AffiliateError
  uid?: string
  invitee?: { uid: string; totalDeposit: number; totalTradingVolume: number; totalCommision: number; registerTime: number | null }
}

/**
 * UID 인증 신청 직후 호출 — BloFin 어필리에이트 산하 가입자면 서버가 자동 승인한다.
 * · verified      → uid_verifications='verified' + 인증 뱃지(point_wallets.is_member=true)
 * · pending       → 산하 가입자가 아니라 운영자 수동 승인 폴백 유지
 * · unavailable   → 어필리에이트 세팅 전(80006) 등 — 수동 승인 폴백 유지(조용히)
 */
export async function autoVerifyBloFinAffiliateUid(uid: string): Promise<AffiliateAutoVerifyResult> {
  const clean = String(uid ?? '').replace(/\s+/g, '').trim()
  if (!clean) return { status: 'error', error: 'NETWORK' }
  const { error, payload } = await invokeBloFinAffiliate({ action: 'verify_uid', uid: clean })
  if (error) return { status: 'unavailable', error }
  if (payload?.ok === true && payload?.verified === true) {
    const inv = (payload.invitee && typeof payload.invitee === 'object' ? payload.invitee : {}) as Record<string, unknown>
    return {
      status: 'verified',
      uid: strOf(payload.uid) || clean,
      invitee: {
        uid: strOf(inv.uid) || clean,
        totalDeposit: affiliateNum(inv.totalDeposit, 0),
        totalTradingVolume: affiliateNum(inv.totalTradingVolume, 0),
        totalCommision: affiliateNum(inv.totalCommision, 0),
        registerTime: affiliateNum(inv.registerTime, 0) || null,
      },
    }
  }
  if (payload?.error === 'affiliate_not_ready') return { status: 'unavailable' }
  if (payload?.ok === true && payload?.verified === false) return { status: 'pending' }
  return { status: 'error' }
}
