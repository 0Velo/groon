// Groon v0.12.0 — BloFin 어필리에이트 자동 인증 · 일별 커미션 집계 (Edge Function).
//
// Deploy: supabase functions deploy blofin-affiliate --project-ref egvgrjrfirkoegvscohw
// Secrets: PICKT_SERVICE_KEY (service_role)
//          BLOFIN_AFFILIATE_API_KEY · BLOFIN_AFFILIATE_API_SECRET · BLOFIN_AFFILIATE_PASSPHRASE
//          (vault 의 groon_aff 어필리에이트 키 — 서버에만 둔다)
// Invoke:  POST { action: 'commission_summary' | 'invitees_list' | 'verify_uid', ... }
//          Authorization: Bearer <유저 JWT>
//          ?forceFunctionRegion=ap-northeast-1 — 서울 리전 출구 IP 는 BloFin 이 HTTP 451 로 막는다.
//
// BloFin 공식 문서(docs.blofin.com) 2026-12-22 기준:
//   · GET /api/v1/affiliate/basic            — 어필리에이트 기본 정보 (code 200 / 0)
//   · GET /api/v1/affiliate/invitees         — 직접 초대 가입자 목록 (uid · begin/end · limit 최대 200)
//   · GET /api/v1/affiliate/invitees/daily/info?uid=...&begin=...&end=...&limit=100
//                                             — 초대 가입자 1명의 일별 커미션
//   · 어필리에이트 미등록 시 HTTP 200 · code '80006' · msg 'non exist affiliate'
//   · 서명: ACCESS-SIGN = Base64( hex( HMAC-SHA256(secret, path + METHOD + timestamp + nonce + body) ) )
//
// 접근 제어 (이중 잠금):
//   · 모든 액션은 Supabase Auth /user 로 유저 JWT 를 먼저 검증한다(401 unauthorized).
//   · commission_summary · invitees_list 는 운영자만 — v0.12.2(C1) 부터 user_metadata 금지:
//     사용자 JWT 로 public.is_operator() RPC · 또는 app_admins(서버 파생 discordId)만 신뢰하고
//     비운영자는 403 { ok:false, error:'forbidden' }.
//   · verify_uid 는 본인 exchange_connections.uid(키/OAuth 검증 UID) 와 일치할 때만 자동 인증(H1).
//   · verify_uid 는 로그인한 본인의 BloFin UID 만 조회한다 — 산하 가입자면
//     affiliate_auto_verify_uid RPC 로 uid_verifications='verified' + point_wallets.is_member=true (인증 뱃지).
//     어필리에이트 세팅 전(80006)이거나 산하 가입자가 아니면 pending 상태를 유지해 운영자 수동 승인 폴백.
//   · 시크릿 원문은 응답·로그 어디에도 남기지 않는다.
// No supabase-js import — PostgREST 를 직접 호출한다(send-push · blofin-sync 와 같은 방식).
// v0.13.0 (M2) — CORS 오리진 화이트리스트(동적 반사 + Vary: Origin) · DB 기반 Rate Limit.
// @ts-nocheck Deno runtime

import {
  serveWithCors,
  hitRateLimit,
  clientIpHash,
  rateLimitedResponse,
} from '../_shared/security.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const BLOFIN_REST_BASE = 'https://openapi.blofin.com'
const BLOFIN_AFFILIATE_MISSING_CODE = '80006'
const AFFILIATE_PENDING_MESSAGE = '블로핀 어필리에이트 세팅 반영 대기 중 · 반영 즉시 자동 집계됩니다'

// CORS 헤더는 맨 바깥 serveWithCors 래퍼가 허용 오리진만 반사해 붙인다.
function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: extraHeaders })
}

function serviceKey(): string {
  return (Deno.env.get('PICKT_SERVICE_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim()
}

function restHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const key = serviceKey()
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra }
}

/* ------------------------------------------------------------------ */
/* BloFin REST (어필리에이트 키 서명)                                   */
/* ------------------------------------------------------------------ */

interface AffiliateCreds {
  apiKey: string
  secretKey: string
  passphrase: string
}

function affiliateCreds(): AffiliateCreds | null {
  const apiKey = (Deno.env.get('BLOFIN_AFFILIATE_API_KEY') || '').trim()
  const secretKey = (Deno.env.get('BLOFIN_AFFILIATE_API_SECRET') || '').trim()
  const passphrase = Deno.env.get('BLOFIN_AFFILIATE_PASSPHRASE') || ''
  if (!apiKey || !secretKey || !passphrase) return null
  return { apiKey, secretKey, passphrase }
}

async function signBloFin(secretKey: string, prehash: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secretKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(prehash)))
  let hex = ''
  for (let i = 0; i < sig.length; i += 1) hex += sig[i].toString(16).padStart(2, '0')
  // hex 문자열(ASCII) 자체를 Base64 로 감싼다 — raw digest 의 Base64 가 아니다.
  return btoa(hex)
}

interface BloFinResult {
  status: number
  body: Record<string, unknown> | null
}

async function blofinGet(path: string, creds: AffiliateCreds): Promise<BloFinResult> {
  const timestamp = String(Date.now())
  const nonce = crypto.randomUUID()
  const prehash = `${path}GET${timestamp}${nonce}`
  const sign = await signBloFin(creds.secretKey, prehash)
  let res: Response
  try {
    res = await fetch(`${BLOFIN_REST_BASE}${path}`, {
      method: 'GET',
      headers: {
        'ACCESS-KEY': creds.apiKey,
        'ACCESS-SIGN': sign,
        'ACCESS-TIMESTAMP': timestamp,
        'ACCESS-NONCE': nonce,
        'ACCESS-PASSPHRASE': creds.passphrase,
        'Content-Type': 'application/json',
        'User-Agent': 'Groon/0.12.0',
      },
    })
  } catch {
    return { status: 0, body: null }
  }
  const text = await res.text()
  let body: Record<string, unknown> | null = null
  try {
    const parsed = JSON.parse(text)
    body = parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    body = null
  }
  return { status: res.status, body }
}

function apiCode(result: BloFinResult): string {
  return String(result.body?.code ?? '').trim()
}

function apiOk(result: BloFinResult): boolean {
  if (!(result.status >= 200 && result.status < 300) || !result.body) return false
  const code = apiCode(result)
  return code === '0' || code === '200'
}

function affiliateMissing(result: BloFinResult): boolean {
  if (apiCode(result) === BLOFIN_AFFILIATE_MISSING_CODE) return true
  const msg = String(result.body?.msg ?? '')
  return /non exist affiliate|do not exit|do not exist/i.test(msg) && !apiOk(result)
}

/* ------------------------------------------------------------------ */
/* 값 정규화                                                           */
/* ------------------------------------------------------------------ */

function num(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback
  const text = String(value ?? '').replace(/,/g, '').trim()
  if (!text) return fallback
  const n = Number(text)
  return Number.isFinite(n) ? n : fallback
}

function str(value: unknown): string {
  return String(value ?? '').trim()
}

function kstDay(ms: number): string {
  // 초 단위로 오면 ms 로 올린다.
  const normalized = ms > 0 && ms < 1e12 ? ms * 1000 : ms
  const shifted = new Date(normalized + 9 * 3600 * 1000)
  return shifted.toISOString().slice(0, 10)
}

function maskKey(key: string): string {
  const k = str(key)
  if (k.length > 8) return `${k.slice(0, 4)}••••••${k.slice(-4)}`
  if (k.length >= 4) return `${k.slice(0, 2)}••••${k.slice(-2)}`
  return '••••'
}

function summarizeBasic(raw: unknown): Record<string, unknown> {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const updateTimeRaw = data.updateTime
  const updateTime = updateTimeRaw === undefined || updateTimeRaw === null || updateTimeRaw === '' ? null : num(updateTimeRaw, 0) || null
  return {
    commissionRate: num(data.commissionRate, 0),
    cashbackRate: num(data.cashbackRate, 0),
    totalCommission: num(data.totalCommission, 0),
    referralCode: str(data.referralCode),
    referralLink: str(data.referralLink),
    directInvitees: num(data.directInvitees, 0),
    subInvitees: num(data.subInvitees, 0),
    tradeInvitees: num(data.tradeInvitees, 0),
    totalTradingVolume: num(data.totalTradingVolume, 0),
    updateTime,
    directCommission7d: num(data.directCommission7d, 0),
    directCommission30d: num(data.directCommission30d, 0),
    subCommission7d: num(data.subCommission7d, 0),
    subCommission30d: num(data.subCommission30d, 0),
    directInvitee7d: num(data.directInvitee7d, 0),
    directInvitee30d: num(data.directInvitee30d, 0),
    subInvitee7d: num(data.subInvitee7d, 0),
    subInvitee30d: num(data.subInvitee30d, 0),
  }
}

function parseInvitee(row: Record<string, unknown>): Record<string, unknown> {
  const registerTimeRaw = row.registerTime
  const registerTime =
    registerTimeRaw === undefined || registerTimeRaw === null || registerTimeRaw === ''
      ? null
      : num(registerTimeRaw, 0) || null
  return {
    id: num(row.id, 0) || null,
    uid: str(row.uid),
    registerTime,
    totalTradingVolume: num(row.totalTradingVolume, 0),
    totalTradingFee: num(row.totalTradingFee, 0),
    totalCommision: num(row.totalCommision, 0),
    totalDeposit: num(row.totalDeposit, 0),
    totalWithdrawal: num(row.totalWithdrawal, 0),
    kycLevel: str(row.kycLevel),
    referralCode: str(row.referralCode),
    takerVol30Day: num(row.takerVol30Day, 0),
    makerVol30Day: num(row.makerVol30Day, 0),
    tradeVol30Day: num(row.tradeVol30Day, 0),
    depositAmount30Day: num(row.depositAmount30Day, 0),
    tradeVol90Day: num(row.tradeVol90Day, 0),
    vipLevel: num(row.vipLevel, 0),
  }
}

interface DailyPoint {
  day: string
  commission: number
  fee: number
  cashback: number
  tradingVolume: number
  invitees: number
}

function aggregateDaily(rows: { day: string; commission: number; fee: number; cashback: number; tradingVolume: number }[]): DailyPoint[] {
  const map = new Map<string, DailyPoint>()
  for (const row of rows) {
    if (!row.day) continue
    const cur = map.get(row.day) ?? { day: row.day, commission: 0, fee: 0, cashback: 0, tradingVolume: 0, invitees: 0 }
    cur.commission += row.commission
    cur.fee += row.fee
    cur.cashback += row.cashback
    cur.tradingVolume += row.tradingVolume
    cur.invitees += 1
    map.set(row.day, cur)
  }
  return [...map.values()]
    .map((point) => ({
      ...point,
      commission: Math.round(point.commission * 1e10) / 1e10,
      fee: Math.round(point.fee * 1e10) / 1e10,
      cashback: Math.round(point.cashback * 1e10) / 1e10,
      tradingVolume: Math.round(point.tradingVolume * 1e6) / 1e6,
    }))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
}

/* ------------------------------------------------------------------ */
/* DB helpers (service_role)                                           */
/* ------------------------------------------------------------------ */

async function saveSnapshot(payload: {
  status: 'ready' | 'pending_affiliate' | 'error'
  errorCode?: string | null
  basic?: unknown
  invitees?: unknown
  daily?: unknown
  inviteeCount?: number
}): Promise<void> {
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/blofin_affiliate_snapshots`, {
      method: 'POST',
      headers: restHeaders({ Prefer: 'return=minimal' }),
      body: JSON.stringify({
        fetched_at: new Date().toISOString(),
        status: payload.status,
        error_code: payload.errorCode ? String(payload.errorCode).slice(0, 40) : null,
        basic: payload.basic ?? null,
        invitees: payload.invitees ?? null,
        daily: payload.daily ?? null,
        invitee_count: Math.max(0, Math.round(payload.inviteeCount ?? 0)),
      }),
    })
    // 최근 20개만 남긴다 — 오래된 스냅샷 정리(실패해도 응답엔 영향 없음).
    const oldRes = await fetch(
      `${SUPABASE_URL}/rest/v1/blofin_affiliate_snapshots?select=id&order=fetched_at.desc&offset=20&limit=100`,
      { headers: restHeaders() },
    )
    if (oldRes.ok) {
      const oldRows = await oldRes.json().catch(() => [])
      if (Array.isArray(oldRows) && oldRows.length > 0) {
        const minId = Math.min(...oldRows.map((r: Record<string, unknown>) => num(r?.id, 0)).filter((n: number) => n > 0))
        if (minId > 0) {
          await fetch(`${SUPABASE_URL}/rest/v1/blofin_affiliate_snapshots?id=lte.${minId}`, {
            method: 'DELETE',
            headers: restHeaders(),
          })
        }
      }
    }
  } catch {
    /* 스냅샷 저장 실패는 집계 응답을 막지 않는다 */
  }
}

/* ------------------------------------------------------------------ */
/* 권한                                                                */
/* ------------------------------------------------------------------ */

function discordIdOf(user: Record<string, unknown>): string {
  // v0.12.2 (C1) — user_metadata 금지: auth.identities 의 discord identity 에서만 읽는다.
  const identities = Array.isArray(user.identities) ? (user.identities as Record<string, unknown>[]) : []
  for (const ident of identities) {
    if (str(ident?.provider).toLowerCase() !== 'discord') continue
    const data = (ident?.identity_data ?? {}) as Record<string, unknown>
    const pid = str(ident?.provider_id) || str(data.sub) || str(data.id)
    if (pid) return pid
  }
  return ''
}

/** v0.12.2 (C1) — 표시 닉네임은 profiles.nickname 하나만 본다. */
async function profileNicknameOf(userId: string, discordId: string): Promise<string> {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=nickname&limit=1`,
      { headers: restHeaders() },
    )
    if (res.ok) {
      const rows = await res.json().catch(() => [])
      const row = Array.isArray(rows) ? rows[0] : null
      const nick = str(row?.nickname).slice(0, 12)
      if (nick) return nick
    }
  } catch {
    /* fall through */
  }
  return `user-${discordId.slice(-4)}`.slice(0, 12) || '트레이더'
}

async function appAdminOf(discordId: string): Promise<boolean> {
  if (!discordId) return false
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/app_admins?discord_id=eq.${encodeURIComponent(discordId)}&select=discord_id&limit=1`,
      { headers: restHeaders() },
    )
    if (!res.ok) return false
    const rows = await res.json().catch(() => [])
    return Array.isArray(rows) && rows.length > 0
  } catch {
    return false
  }
}

/**
 * v0.12.2 (C1) — 운영자 판정은 user_metadata 를 절대 보지 않는다.
 * 사용자 JWT 로 public.is_operator() RPC 를 호출하고(서버 측 신원 기준),
 * 실패하면 service_role 로 app_admins 를 서버 파생 discordId 로 확인한다.
 */
async function isOperator(token: string, discordId: string): Promise<boolean> {
  if (token) {
    try {
      const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY') || serviceKey()).trim()
      const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/is_operator`, {
        method: 'POST',
        headers: { apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}',
      })
      if (res.ok) {
        const value = await res.json().catch(() => false)
        if (value === true) return true
      }
    } catch {
      /* fall through to app_admins */
    }
  }
  return appAdminOf(discordId)
}

/** v0.12.2 (H1) — BloFin API 키/OAuth 로 검증된 본인 연결 UID. */
async function connectedBloFinUidOf(discordId: string): Promise<string> {
  if (!discordId) return ''
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/exchange_connections?discord_id=eq.${encodeURIComponent(discordId)}&exchange=eq.blofin&select=uid,status&limit=1`,
      { headers: restHeaders() },
    )
    if (!res.ok) return ''
    const rows = await res.json().catch(() => [])
    const row = Array.isArray(rows) ? rows[0] : null
    if (!row || str(row.status) !== 'connected') return ''
    return str(row.uid)
  } catch {
    return ''
  }
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

function pendingResponse(fetchedAt: string): Response {
  return json({
    ok: true,
    status: 'pending_affiliate',
    code: BLOFIN_AFFILIATE_MISSING_CODE,
    message: AFFILIATE_PENDING_MESSAGE,
    fetchedAt,
  })
}

async function fetchInvitees(creds: AffiliateCreds, query = ''): Promise<{ result: BloFinResult; invitees: Record<string, unknown>[] }> {
  const result = await blofinGet(`/api/v1/affiliate/invitees?needEquity=false&limit=200${query}`, creds)
  const raw = Array.isArray(result.body?.data) ? (result.body?.data as Record<string, unknown>[]) : []
  const invitees = raw.map((row) => parseInvitee(row)).filter((row) => row.uid)
  return { result, invitees }
}

/** 운영자 전용 — 어필리에이트 기본 정보 + 초대 가입자 + 최근 N일 일별 커미션 집계. */
async function handleCommissionSummary(creds: AffiliateCreds, body: Record<string, unknown>): Promise<Response> {
  const fetchedAt = new Date().toISOString()
  const daysRaw = Math.round(num(body.days, 30))
  const days = Math.max(1, Math.min(90, daysRaw || 30))

  const basicRes = await blofinGet('/api/v1/affiliate/basic', creds)
  if (affiliateMissing(basicRes)) {
    await saveSnapshot({ status: 'pending_affiliate', errorCode: BLOFIN_AFFILIATE_MISSING_CODE })
    return pendingResponse(fetchedAt)
  }
  if (!apiOk(basicRes)) {
    const code = apiCode(basicRes) || String(basicRes.status || 'error')
    await saveSnapshot({ status: 'error', errorCode: code })
    return json({ ok: false, error: 'blofin_error', code: code.slice(0, 40), fetchedAt }, 502)
  }

  const basic = summarizeBasic(basicRes.body?.data)

  const { result: invRes, invitees } = await fetchInvitees(creds)
  if (affiliateMissing(invRes)) {
    await saveSnapshot({ status: 'pending_affiliate', errorCode: BLOFIN_AFFILIATE_MISSING_CODE, basic })
    return pendingResponse(fetchedAt)
  }
  if (!apiOk(invRes)) {
    const code = apiCode(invRes) || String(invRes.status || 'error')
    await saveSnapshot({ status: 'error', errorCode: code, basic })
    return json({ ok: false, error: 'blofin_error', code: code.slice(0, 40), fetchedAt }, 502)
  }

  // 일별 커미션 — 초대 가입자별 /api/v1/affiliate/invitees/daily/info (uid 필수) 를 모아 날짜로 합산.
  const now = Date.now()
  const begin = String(now - days * 24 * 3600 * 1000)
  const end = String(now)
  const rawDaily: { day: string; commission: number; fee: number; cashback: number; tradingVolume: number }[] = []
  const targets = invitees.slice(0, 200).map((row) => str(row.uid)).filter(Boolean)
  const BATCH = 5
  for (let i = 0; i < targets.length; i += BATCH) {
    const chunk = targets.slice(i, i + BATCH)
    const results = await Promise.all(
      chunk.map((uid) =>
        blofinGet(
          `/api/v1/affiliate/invitees/daily/info?uid=${encodeURIComponent(uid)}&begin=${begin}&end=${end}&limit=100`,
          creds,
        ),
      ),
    )
    for (const res of results) {
      if (!apiOk(res)) continue
      const rows = Array.isArray(res.body?.data) ? (res.body?.data as Record<string, unknown>[]) : []
      for (const row of rows) {
        const time = num(row.commissionTime, 0)
        if (!(time > 0)) continue
        rawDaily.push({
          day: kstDay(time),
          commission: num(row.commission, 0),
          fee: num(row.fee, 0),
          cashback: num(row.cashback, 0),
          tradingVolume: num(row.tradingVolume, 0),
        })
      }
    }
  }
  const daily = aggregateDaily(rawDaily)

  const depositInvitees = invitees.filter((row) => num(row.totalDeposit, 0) > 0).length
  const tradeUsersFromList = invitees.filter((row) => num(row.totalTradingVolume, 0) > 0).length
  const totalDeposit = invitees.reduce((acc, row) => acc + num(row.totalDeposit, 0), 0)
  const totalInviteeCommission = invitees.reduce((acc, row) => acc + num(row.totalCommision, 0), 0)
  const totalInviteeVolume = invitees.reduce((acc, row) => acc + num(row.totalTradingVolume, 0), 0)

  const summary = {
    directInvitees: num(basic.directInvitees, 0) || invitees.length,
    subInvitees: num(basic.subInvitees, 0),
    tradeInvitees: num(basic.tradeInvitees, 0) || tradeUsersFromList,
    inviteeCount: invitees.length,
    depositInvitees,
    tradeUsers: tradeUsersFromList,
    totalDeposit: Math.round(totalDeposit * 1e6) / 1e6,
    totalTradingVolume: num(basic.totalTradingVolume, 0) || Math.round(totalInviteeVolume * 1e6) / 1e6,
    totalCommission: num(basic.totalCommission, 0),
    totalInviteeCommission: Math.round(totalInviteeCommission * 1e10) / 1e10,
  }

  await saveSnapshot({
    status: 'ready',
    basic,
    invitees,
    daily,
    inviteeCount: invitees.length,
  })

  return json({ ok: true, status: 'ready', fetchedAt, basic, summary, invitees, daily })
}

/** 운영자 전용 — 직접 초대 가입자 목록. */
async function handleInviteesList(creds: AffiliateCreds, body: Record<string, unknown>): Promise<Response> {
  const fetchedAt = new Date().toISOString()
  const limitRaw = Math.round(num(body.limit, 200))
  const limit = Math.max(1, Math.min(200, limitRaw || 200))
  const uid = str(body.uid)
  const query = uid ? `&uid=${encodeURIComponent(uid)}` : ''
  const result = await blofinGet(`/api/v1/affiliate/invitees?needEquity=false&limit=${limit}${query}`, creds)
  if (affiliateMissing(result)) return pendingResponse(fetchedAt)
  if (!apiOk(result)) {
    const code = apiCode(result) || String(result.status || 'error')
    return json({ ok: false, error: 'blofin_error', code: code.slice(0, 40), fetchedAt }, 502)
  }
  const raw = Array.isArray(result.body?.data) ? (result.body?.data as Record<string, unknown>[]) : []
  const invitees = raw.map((row) => parseInvitee(row)).filter((row) => row.uid)
  return json({ ok: true, status: 'ready', fetchedAt, invitees })
}

/** 로그인 본인 — BloFin UID 가 어필리에이트 산하 가입자면 자동 인증(인증 뱃지). */
async function handleVerifyUid(creds: AffiliateCreds | null, user: Record<string, unknown>, discordId: string, body: Record<string, unknown>): Promise<Response> {
  const uid = str(body.uid).replace(/\s+/g, '')
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(uid)) return json({ ok: false, error: 'bad_uid' }, 400)
  if (!creds) return json({ ok: false, error: 'server_config' }, 500)

  // v0.12.2 (H1) — 본인 BloFin 연동 UID 와 제출 UID 가 같을 때만 자동 인증을 시도한다.
  // (불일치·미연동·비초대 모두 같은 pending 응답 — UID 열거 방지)
  const ownUid = await connectedBloFinUidOf(discordId)
  if (!ownUid || ownUid !== uid) {
    return json({ ok: true, verified: false, status: 'pending' })
  }

  const result = await blofinGet(
    `/api/v1/affiliate/invitees?uid=${encodeURIComponent(uid)}&needEquity=false&limit=10`,
    creds,
  )
  if (affiliateMissing(result)) {
    return json({
      ok: false,
      error: 'affiliate_not_ready',
      code: BLOFIN_AFFILIATE_MISSING_CODE,
      verified: false,
      status: 'pending',
      message: AFFILIATE_PENDING_MESSAGE,
    })
  }
  if (!apiOk(result)) {
    return json({ ok: false, error: 'blofin_error', code: (apiCode(result) || 'error').slice(0, 40) }, 502)
  }

  const rows = Array.isArray(result.body?.data) ? (result.body?.data as Record<string, unknown>[]) : []
  const match = rows.find((row) => str(row.uid) === uid) ?? null
  if (!match) {
    // 산하 가입자가 아니어도 pending 유지 — 응답을 단일화한다(UID 열거 방지).
    return json({ ok: true, verified: false, status: 'pending' })
  }

  const invitee = parseInvitee(match)
  let rpcRes: Response
  try {
    rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/affiliate_auto_verify_uid`, {
      method: 'POST',
      headers: restHeaders(),
      body: JSON.stringify({
        p_discord_id: discordId,
        p_uid: uid,
        p_deposit: num(invitee.totalDeposit, 0),
        p_volume: num(invitee.totalTradingVolume, 0),
        p_nickname: await profileNicknameOf(str(user.id), discordId),
      }),
    })
  } catch {
    return json({ ok: false, error: 'verify_failed' }, 502)
  }
  const rpcBody = (await rpcRes.json().catch(() => null)) as Record<string, unknown> | null
  if (!rpcRes.ok || !rpcBody || rpcBody.ok !== true) {
    // uid_mismatch / uid_unavailable(중복 인증) 모두 같은 pending 응답 — 열거 방지.
    return json({ ok: true, verified: false, status: 'pending' })
  }

  return json({
    ok: true,
    verified: true,
    status: 'verified',
    autoVerified: true,
    isMember: true,
    uid,
    invitee: {
      uid: invitee.uid,
      registerTime: invitee.registerTime,
      totalDeposit: invitee.totalDeposit,
      totalTradingVolume: invitee.totalTradingVolume,
      totalCommision: invitee.totalCommision,
    },
  })
}

/* ------------------------------------------------------------------ */
/* Entry                                                               */
/* ------------------------------------------------------------------ */

// v0.13.0 (M2) — 로그인 사용자·액션별 레이트리밋.
async function actionRateLimit(discordId: string, action: string, service: string) {
  switch (action) {
    case 'verify_uid':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-affiliate:verify`, 3600, 5)
    case 'commission_summary':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-affiliate:summary`, 60, 30)
    case 'invitees_list':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-affiliate:invitees`, 60, 30)
    default:
      return null
  }
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405)

  const service = serviceKey()
  if (!service) return json({ ok: false, error: 'server_config' }, 500)

  // v0.13.0 (M2) — IP 기준 1차 레이트리밋 (토큰 브루트포스·대량 남용 차단).
  const ipHash = await clientIpHash(req)
  const ipLimit = await hitRateLimit(SUPABASE_URL, service, `ip:blofin-affiliate:${ipHash}`, 60, 120)
  if (!ipLimit.allowed) return rateLimitedResponse(ipLimit, json)

  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!token) return json({ ok: false, error: 'unauthorized' }, 401)

  const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY') || service).trim()

  // 유저 JWT 검증 — Supabase Auth /user 가 유효한 토큰만 통과시킨다.
  let user: Record<string, unknown> | null = null
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
    })
    if (res.ok) user = (await res.json()) as Record<string, unknown>
  } catch {
    user = null
  }
  if (!user || !user.id) return json({ ok: false, error: 'unauthorized' }, 401)

  const discordId = discordIdOf(user)
  if (!discordId) return json({ ok: false, error: 'unauthorized' }, 401)

  let body: Record<string, unknown> = {}
  try {
    const parsed = await req.json()
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    body = {}
  }
  const action = str(body.action)

  // v0.13.0 (M2) — 유저·액션별 레이트리밋 (verify_uid 5회/시간 — UID 탐색 방지).
  const actionLimit = await actionRateLimit(discordId, action, service)
  if (actionLimit && !actionLimit.allowed) return rateLimitedResponse(actionLimit, json)

  try {
    const creds = affiliateCreds()

    if (action === 'verify_uid') {
      return await handleVerifyUid(creds, user, discordId, body)
    }

    const operatorOnly = action === 'commission_summary' || action === 'invitees_list'
    if (!operatorOnly) return json({ ok: false, error: 'bad_action' }, 400)

    // 운영자 이중 잠금 — JWT 는 이미 검증됐고, 여기서 운영자 여부를 다시 본다.
    const operator = await isOperator(token, discordId)
    if (!operator) return json({ ok: false, error: 'forbidden' }, 403)

    if (!creds) return json({ ok: false, error: 'server_config' }, 500)
    if (action === 'commission_summary') return await handleCommissionSummary(creds, body)
    return await handleInviteesList(creds, body)
  } catch {
    return json({ ok: false, error: 'server_error' }, 500)
  }
}

// v0.13.0 (M2) — CORS 오리진 화이트리스트 래퍼 (미허용 오리진 403 · OPTIONS 204).
Deno.serve((req: Request) => serveWithCors(req, handleRequest))
