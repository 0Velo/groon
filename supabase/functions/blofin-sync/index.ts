// Groon v0.12.2 — BloFin Read-Only API 실잔고·열린 포지션 프록시 + 실체결 1탭 공유 (Edge Function).
// v0.12.2 — 신원은 auth.identities(discord) · 닉네임은 profiles.nickname · 숨김 유저 공유 차단(trade_hidden) · 청산가/증거금 반환.
//
// Deploy: supabase functions deploy blofin-sync --use-api  (또는 Management API)
// Secrets: PICKT_SERVICE_KEY (service_role) · BLOFIN_ENC_KEY (Base64 32바이트 AES-GCM 키)
// Invoke:  POST { action: 'connect' | 'sync' | 'disconnect' | 'share_verified_trade' }  + Authorization: Bearer <유저 JWT>
//
// v0.11.0 — share_verified_trade:
//  · 유저 JWT → 암호화된 BloFin 키 복호화 → /api/v1/account/positions 또는
//    /api/v1/trade/fills-history 를 서버에서 다시 조회해 실제 포지션/체결을 검증한다.
//  · service_role 로 feed_items 에 is_verified_trade=true · verified_exchange='blofin' ·
//    exchange_fill_id=<고유ID> 로 INSERT (일반 클라이언트 스푸핑은 DB 트리거가 차단).
//  · 같은 exchange_fill_id 는 중복 게시 불가(부분 유니크 인덱스 + 사전 조회).
//  · 게시 성공 시 작성자를 팔로우한 유저의 push_subscriptions 에게만 send-push 로
//    `[실체결] {닉네임}님이 {종목} {롱/숏} 타점을 공유했어요` 를 보낸다.
//  · 서울 리전 IP 는 BloFin 451 차단 → 클라이언트는 ?forceFunctionRegion=ap-northeast-1 로 호출한다.
//
// 보안:
//  · 키 원문(API Key / Secret Key / Passphrase)은 AES-256-GCM 으로 암호화해
//    서버 전용 테이블 public.exchange_credentials (RLS 차단 · service_role 전용)에만 저장한다.
//  · 응답·로그·공개 테이블 어디에도 시크릿 원문을 반환하지 않는다.
//  · BloFin 서명 규칙(2026-12-21 실측):
//      ACCESS-TIMESTAMP = String(Date.now())  (밀리초 정수 문자열)
//      ACCESS-NONCE     = crypto.randomUUID() (요청마다 새 UUID)
//      ACCESS-SIGN      = Base64( hex( HMAC-SHA256(secret, requestPath + METHOD + timestamp + nonce + body) ) )
// No supabase-js import — PostgREST 를 직접 호출한다(send-push 와 같은 방식).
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
const BLOFIN_FILLS_LIMIT = 10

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
/* 암호화 (AES-256-GCM)                                                */
/* ------------------------------------------------------------------ */

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
  return out
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

let cachedAesKey: CryptoKey | null = null

async function aesKey(): Promise<CryptoKey> {
  if (cachedAesKey) return cachedAesKey
  const raw = (Deno.env.get('BLOFIN_ENC_KEY') || '').trim()
  if (!raw) throw new Error('missing_enc_key')
  const bytes = b64ToBytes(raw)
  if (bytes.length !== 32) throw new Error('bad_enc_key')
  cachedAesKey = await crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  return cachedAesKey
}

interface BloFinCreds {
  apiKey: string
  secretKey: string
  passphrase: string
}

async function encryptCreds(creds: BloFinCreds): Promise<string> {
  const key = await aesKey()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const plain = new TextEncoder().encode(JSON.stringify(creds))
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain))
  const out = new Uint8Array(iv.length + cipher.length)
  out.set(iv, 0)
  out.set(cipher, iv.length)
  return bytesToB64(out)
}

async function decryptCreds(blob: string): Promise<BloFinCreds> {
  const key = await aesKey()
  const all = b64ToBytes(blob)
  if (all.length < 12 + 16) throw new Error('bad_cipher')
  const iv = all.slice(0, 12)
  const cipher = all.slice(12)
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher)
  const parsed = JSON.parse(new TextDecoder().decode(plain))
  if (!parsed || typeof parsed !== 'object') throw new Error('bad_plain')
  return {
    apiKey: String(parsed.apiKey ?? ''),
    secretKey: String(parsed.secretKey ?? ''),
    passphrase: String(parsed.passphrase ?? ''),
  }
}

function maskKey(key: string): string {
  const k = String(key ?? '').trim()
  if (k.length > 8) return `${k.slice(0, 4)}••••••${k.slice(-4)}`
  if (k.length >= 4) return `${k.slice(0, 2)}••••${k.slice(-2)}`
  return '••••'
}

async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  let out = ''
  for (let i = 0; i < digest.length; i += 1) out += digest[i].toString(16).padStart(2, '0')
  return out
}

/* ------------------------------------------------------------------ */
/* BloFin REST (서명)                                                  */
/* ------------------------------------------------------------------ */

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

async function blofinGet(path: string, creds: BloFinCreds): Promise<BloFinResult> {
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
        'User-Agent': 'Groon/0.10.4',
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

function apiOk(result: BloFinResult): boolean {
  return result.status >= 200 && result.status < 300 && result.body !== null && String(result.body.code ?? '') === '0'
}

function num(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback
  const text = String(value ?? '').replace(/,/g, '').trim()
  if (!text) return fallback
  const n = Number(text)
  return Number.isFinite(n) ? n : fallback
}

function summarizeBalance(raw: unknown) {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const details = Array.isArray(data.details) ? (data.details as Record<string, unknown>[]) : []
  const usdt =
    details.find((row) => String(row?.currency ?? '').toUpperCase() === 'USDT') ?? details[0] ?? ({} as Record<string, unknown>)
  const totalEquity = num(data.totalEquity, 0)
  const available = num(usdt.available ?? usdt.availableEquity, 0)
  const unrealizedPnl = num(usdt.unrealizedPnl ?? usdt.isolatedUnrealizedPnl, 0)
  return { totalEquity, available, unrealizedPnl, currency: String(usdt.currency ?? 'USDT').toUpperCase() || 'USDT' }
}

function summarizePositions(raw: unknown) {
  if (!Array.isArray(raw)) return []
  const out: Record<string, unknown>[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const p = item as Record<string, unknown>
    const contracts = Math.abs(num(p.positions, 0))
    if (!(contracts > 0)) continue
    const instId = String(p.instId ?? '').trim().toUpperCase()
    if (!instId) continue
    const positionSide = String(p.positionSide ?? '').toLowerCase()
    let side: 'long' | 'short' | null = null
    if (positionSide === 'long') side = 'long'
    else if (positionSide === 'short') side = 'short'
    else {
      const qty = num(p.positions, 0)
      if (qty > 0) side = 'long'
      else if (qty < 0) side = 'short'
    }
    if (!side) continue
    const ratioRaw = p.unrealizedPnlRatio
    const ratio = ratioRaw === undefined || ratioRaw === null || ratioRaw === '' ? null : num(ratioRaw, 0)
    out.push({
      positionId: String(p.positionId ?? ''),
      instId,
      side,
      leverage: Math.max(1, Math.round(num(p.leverage, 1))),
      contracts,
      entryPrice: num(p.averagePrice, 0) || null,
      markPrice: num(p.markPrice, 0) || null,
      unrealizedPnl: num(p.unrealizedPnl, 0),
      unrealizedPnlRatio: ratio,
      marginMode: p.marginMode ? String(p.marginMode) : null,
      // v0.12.2 — 실시간 PnL·청산가 표시용
      liquidationPrice: num(p.liquidationPrice, 0) || null,
      margin: num(p.margin, 0) || null,
    })
  }
  return out
}

/* ------------------------------------------------------------------ */
/* DB helpers (service_role)                                           */
/* ------------------------------------------------------------------ */

async function getCredentials(discordId: string): Promise<{ enc: string; exists: boolean }> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/exchange_credentials?discord_id=eq.${encodeURIComponent(discordId)}&exchange=eq.blofin&select=credentials_enc`,
    { headers: restHeaders() },
  )
  if (!res.ok) return { enc: '', exists: false }
  const rows = await res.json().catch(() => [])
  const row = Array.isArray(rows) ? rows[0] : null
  return { enc: String(row?.credentials_enc ?? ''), exists: Boolean(row?.credentials_enc) }
}

async function getConnection(discordId: string) {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/exchange_connections?discord_id=eq.${encodeURIComponent(discordId)}&exchange=eq.blofin&select=exchange,status,key_label,uid,last_sync_at,last_sync_status,updated_at`,
    { headers: restHeaders() },
  )
  if (!res.ok) return null
  const rows = await res.json().catch(() => [])
  const row = Array.isArray(rows) ? rows[0] : null
  if (!row) return null
  return {
    exchange: row.exchange,
    status: row.status,
    keyLabel: row.key_label,
    uid: row.uid ?? null,
    lastSyncAt: row.last_sync_at,
    lastSyncStatus: row.last_sync_status,
    updatedAt: row.updated_at,
  }
}

async function upsertCredentials(discordId: string, enc: string): Promise<boolean> {
  const now = new Date().toISOString()
  const res = await fetch(`${SUPABASE_URL}/rest/v1/exchange_credentials?on_conflict=discord_id,exchange`, {
    method: 'POST',
    headers: restHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
    body: JSON.stringify({
      discord_id: discordId,
      exchange: 'blofin',
      credentials_enc: enc,
      key_ver: 1,
      updated_at: now,
    }),
  })
  return res.ok
}

async function upsertConnection(discordId: string, patch: Record<string, unknown>): Promise<void> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/exchange_connections?on_conflict=discord_id,exchange`,
    {
      method: 'POST',
      headers: restHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' }),
      body: JSON.stringify([{ discord_id: discordId, exchange: 'blofin', ...patch }]),
    },
  )
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`connection_upsert_failed:${res.status}:${text.slice(0, 160)}`)
  }
}

async function deleteCredentials(discordId: string): Promise<void> {
  await fetch(
    `${SUPABASE_URL}/rest/v1/exchange_credentials?discord_id=eq.${encodeURIComponent(discordId)}&exchange=eq.blofin`,
    { method: 'DELETE', headers: restHeaders() },
  )
}

/* ------------------------------------------------------------------ */
/* v0.11.0 — 실체결 1탭 공유 (share_verified_trade)                     */
/* ------------------------------------------------------------------ */

function groonInstIdOf(rawInstId: string): string {
  const up = rawInstId.trim().toUpperCase()
  if (!up) return ''
  return up.endsWith('-SWAP') ? up : `${up}-SWAP`
}

function baseOfGroonInst(instId: string): string {
  return instId.replace(/-USDT-SWAP$/i, '').replace(/-SWAP$/i, '').replace(/-USDT$/i, '')
}

function sideOfFill(row: Record<string, unknown>): 'long' | 'short' | null {
  const ps = String(row.positionSide ?? '').toLowerCase()
  if (ps === 'long') return 'long'
  if (ps === 'short') return 'short'
  const side = String(row.side ?? '').toLowerCase()
  if (side === 'buy') return 'long'
  if (side === 'sell') return 'short'
  return null
}

function optionalNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').trim())
  return Number.isFinite(n) ? n : null
}

function roundPrice(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return Number(value.toPrecision(12))
}

/** 목표·손절 검증 — 없으면 기본 ±2.5% / ∓1% 로 채운다. 방향이 틀리면 null. */
function verifiedLevels(
  entry: number,
  side: 'long' | 'short',
  tpRaw: unknown,
  slRaw: unknown,
): { tp: number; sl: number } | null {
  const dir = side === 'long' ? 1 : -1
  const tpIn = optionalNumber(tpRaw)
  const slIn = optionalNumber(slRaw)
  const tp = tpIn !== null ? tpIn : roundPrice(entry * (1 + dir * 0.025))
  const sl = slIn !== null ? slIn : roundPrice(entry * (1 - dir * 0.01))
  if (!(tp > 0) || !(sl > 0)) return null
  if (side === 'long' ? !(tp > entry && sl < entry) : !(tp < entry && sl > entry)) return null
  return { tp: roundPrice(tp), sl: roundPrice(sl) }
}

function discordIdOfIdentity(user: Record<string, unknown>): string {
  const identities = Array.isArray(user.identities) ? (user.identities as Record<string, unknown>[]) : []
  for (const ident of identities) {
    if (String(ident?.provider ?? '').toLowerCase() !== 'discord') continue
    const data = (ident?.identity_data ?? {}) as Record<string, unknown>
    const pid = String(ident?.provider_id ?? data.sub ?? data.id ?? '').trim()
    if (pid) return pid
  }
  return ''
}

/** v0.12.2 (C1) — 작성자 닉네임은 profiles.nickname 하나만 본다 (user_metadata 신뢰 제거). */
async function profileOf(userId: string): Promise<{ nickname: string | null; avatarUrl: string | null }> {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=nickname,avatar_url&limit=1`,
      { headers: restHeaders() },
    )
    if (!res.ok) return { nickname: null, avatarUrl: null }
    const rows = await res.json().catch(() => [])
    const row = Array.isArray(rows) ? rows[0] : null
    const nick = row && typeof row.nickname === 'string' ? row.nickname.trim().slice(0, 32) : ''
    const url = row && typeof row.avatar_url === 'string' ? row.avatar_url.trim() : ''
    return { nickname: nick || null, avatarUrl: url || null }
  } catch {
    return { nickname: null, avatarUrl: null }
  }
}

interface VerifiedTrade {
  source: 'position' | 'fill'
  instId: string
  rawInstId: string
  side: 'long' | 'short'
  entry: number
  leverage: number
  fillId: string
}

async function resolveVerifiedTrade(
  creds: BloFinCreds,
  body: Record<string, unknown>,
): Promise<{ trade: VerifiedTrade | null; error: string | null; status: number }> {
  const source = String(body.source ?? '').trim().toLowerCase()
  if (source !== 'position' && source !== 'fill') {
    return { trade: null, error: 'bad_source', status: 400 }
  }

  if (source === 'position') {
    const res = await blofinGet('/api/v1/account/positions', creds)
    if (!apiOk(res)) return { trade: null, error: 'blofin_error', status: 502 }
    const live = summarizePositions(res.body?.data)
    const positionId = String(body.positionId ?? '').trim()
    const wantInst = String(body.instId ?? '').trim().toUpperCase()
    const wantSide = String(body.side ?? '').trim().toLowerCase()
    const match = live.find((p) => {
      if (positionId) return String(p.positionId ?? '') === positionId
      return String(p.instId ?? '') === wantInst && String(p.side ?? '') === wantSide
    })
    if (!match) return { trade: null, error: 'not_found', status: 400 }
    const entry = num(match.entryPrice, 0)
    const rawInstId = String(match.instId ?? '').trim().toUpperCase()
    const side = match.side === 'short' ? 'short' : 'long'
    if (!(entry > 0) || !rawInstId) return { trade: null, error: 'not_found', status: 400 }
    const pid = String(match.positionId ?? '').trim() || `${rawInstId}-${side}`
    return {
      trade: {
        source: 'position',
        instId: groonInstIdOf(rawInstId),
        rawInstId,
        side,
        entry,
        leverage: Math.max(1, Math.min(100, Math.round(num(match.leverage, 1)))),
        fillId: `blofin:position:${pid}`,
      },
      error: null,
      status: 200,
    }
  }

  const res = await blofinGet('/api/v1/trade/fills-history?limit=100', creds)
  if (!apiOk(res)) return { trade: null, error: 'blofin_error', status: 502 }
  const rows = Array.isArray(res.body?.data) ? (res.body?.data as Record<string, unknown>[]) : []
  const tradeId = String(body.tradeId ?? '').trim()
  const orderId = String(body.orderId ?? '').trim()
  const row = rows.find((r) => {
    if (tradeId) return String(r.tradeId ?? '') === tradeId
    if (orderId) return String(r.orderId ?? '') === orderId
    return false
  })
  if (!row) return { trade: null, error: 'not_found', status: 400 }
  const rawInstId = String(row.instId ?? '').trim().toUpperCase()
  const side = sideOfFill(row)
  const entry = num(row.fillPrice, 0)
  const tid = String(row.tradeId ?? tradeId).trim()
  if (!rawInstId || !side || !(entry > 0) || !tid) return { trade: null, error: 'not_found', status: 400 }
  const levRaw = optionalNumber(row.leverage) ?? optionalNumber(body.leverage) ?? 1
  return {
    trade: {
      source: 'fill',
      instId: groonInstIdOf(rawInstId),
      rawInstId,
      side,
      entry,
      leverage: Math.max(1, Math.min(100, Math.round(levRaw))),
      fillId: `blofin:fill:${tid}`,
    },
    error: null,
    status: 200,
  }
}

/** 작성자를 팔로우한 유저의 기기에만 실체결 푸시 — 실패해도 게시는 성공으로 둔다. */
async function notifyFollowers(
  author: string,
  authorUserId: string,
  itemId: string,
  trade: VerifiedTrade,
): Promise<{ followers: number; subscribers: number; sent: number }> {
  const empty = { followers: 0, subscribers: 0, sent: 0 }
  try {
    const folRes = await fetch(
      `${SUPABASE_URL}/rest/v1/follows?following_name=eq.${encodeURIComponent(author)}&select=follower_name`,
      { headers: restHeaders() },
    )
    if (!folRes.ok) return empty
    const folRows = await folRes.json().catch(() => [])
    const names = [
      ...new Set(
        (Array.isArray(folRows) ? folRows : [])
          .map((r: Record<string, unknown>) => String(r?.follower_name ?? '').trim())
          .filter(Boolean),
      ),
    ]
    if (!names.length) return empty

    // follows 는 닉네임, push_subscriptions 는 auth uid — profiles 로 이어 붙인다.
    const profRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=id,nickname&limit=5000`, {
      headers: restHeaders(),
    })
    if (!profRes.ok) return { followers: names.length, subscribers: 0, sent: 0 }
    const profRows = await profRes.json().catch(() => [])
    const wanted = new Set(names.map((n) => n.toLowerCase()))
    const userIds = [
      ...new Set(
        (Array.isArray(profRows) ? profRows : [])
          .filter((r: Record<string, unknown>) => wanted.has(String(r?.nickname ?? '').trim().toLowerCase()))
          .map((r: Record<string, unknown>) => String(r?.id ?? '').trim())
          .filter((id: string) => Boolean(id) && id !== authorUserId),
      ),
    ]
    if (!userIds.length) return { followers: names.length, subscribers: 0, sent: 0 }

    const subRes = await fetch(
      `${SUPABASE_URL}/rest/v1/push_subscriptions?user_id=in.(${userIds.join(',')})&select=user_id&limit=1`,
      { headers: restHeaders() },
    )
    if (!subRes.ok) return { followers: names.length, subscribers: 0, sent: 0 }
    const subRows = await subRes.json().catch(() => [])
    if (!Array.isArray(subRows) || subRows.length === 0) {
      return { followers: names.length, subscribers: 0, sent: 0 }
    }

    const base = baseOfGroonInst(trade.instId)
    const sideKo = trade.side === 'long' ? '롱' : '숏'
    const pushRes = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, {
      method: 'POST',
      headers: restHeaders(),
      body: JSON.stringify({
        title: '[실체결]',
        body: `${author}님이 ${base} ${sideKo} 타점을 공유했어요`,
        tag: `feed-${itemId}`,
        url: './',
        // v0.13.0 (M3) — send-push 가 작성자·이벤트 종류별 쿨다운/상한을 걸 수 있게 식별자를 싣는다.
        kind: 'verified_trade',
        author,
        userIds,
        excludeUserId: authorUserId,
      }),
    })
    const pushBody = await pushRes.json().catch(() => ({}) as Record<string, unknown>)
    return {
      followers: names.length,
      subscribers: userIds.length,
      sent: Number((pushBody as Record<string, unknown>)?.sent ?? 0) || 0,
    }
  } catch {
    return empty
  }
}

/* ------------------------------------------------------------------ */
/* v0.14.0 — 증분 체결 감지 → 팔로워/본인 웹 푸시 (중복 0건)             */
/* ------------------------------------------------------------------ */

interface FillNotifyState {
  lastId: string | null
  lastTs: number | null
}

async function getFillNotifyState(discordId: string): Promise<FillNotifyState> {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/exchange_connections?discord_id=eq.${encodeURIComponent(discordId)}&exchange=eq.blofin&select=last_notified_fill_id,last_notified_fill_ts&limit=1`,
      { headers: restHeaders() },
    )
    if (!res.ok) return { lastId: null, lastTs: null }
    const rows = await res.json().catch(() => [])
    const row = Array.isArray(rows) ? rows[0] : null
    const id = String(row?.last_notified_fill_id ?? '').trim()
    const tsRaw = row?.last_notified_fill_ts
    const ts = tsRaw === null || tsRaw === undefined || tsRaw === '' ? null : num(tsRaw, 0)
    return { lastId: id || null, lastTs: ts && ts > 0 ? Math.round(ts) : null }
  } catch {
    return { lastId: null, lastTs: null }
  }
}

/** Fill ts → ms epoch (초 단위로 오면 올린다). */
function fillTsOf(row: Record<string, unknown>): number {
  const n = num(row.ts, 0)
  if (!(n > 0)) return 0
  return n < 1e12 ? Math.round(n * 1000) : Math.round(n)
}

interface FreshFill {
  tradeId: string
  ts: number
  row: Record<string, unknown>
}

/**
 * 마지막으로 알린 (tradeId, ts) 이후에 새로 생긴 체결을 오래된 순으로 고른다.
 * 마지막 식별자가 없으면 첫 스냅샷 = 기준선만 잡는다(과거 체결 알림 폭탄 방지).
 */
function detectFreshFills(fills: Record<string, unknown>[], state: FillNotifyState): { fresh: FreshFill[]; baseline: boolean } {
  const rows: FreshFill[] = []
  for (const row of fills) {
    const tradeId = String(row?.tradeId ?? '').trim()
    if (!tradeId) continue
    rows.push({ tradeId, ts: fillTsOf(row), row })
  }
  rows.sort((a, b) => a.ts - b.ts)
  if (!state.lastId) return { fresh: [], baseline: true }
  const lastTs = state.lastTs ?? 0
  const fresh = rows.filter((f) => f.ts > lastTs || (f.ts === lastTs && f.tradeId !== state.lastId))
  return { fresh, baseline: false }
}

/** compare-and-set — 이 프로세스가 알림 권한을 확실히 가져갈 때만 true(동시 폴링 중복 발송 0건). */
async function claimFillNotify(discordId: string, prevId: string | null, newId: string, newTs: number): Promise<boolean> {
  const now = new Date().toISOString()
  const filter = prevId
    ? `last_notified_fill_id=eq.${encodeURIComponent(prevId)}`
    : 'last_notified_fill_id=is.null'
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/exchange_connections?discord_id=eq.${encodeURIComponent(discordId)}&exchange=eq.blofin&${filter}`,
      {
        method: 'PATCH',
        headers: restHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify({
          last_notified_fill_id: newId,
          last_notified_fill_ts: newTs,
          last_fill_notified_at: now,
          updated_at: now,
        }),
      },
    )
    if (!res.ok) return false
    const rows = await res.json().catch(() => [])
    return Array.isArray(rows) && rows.length > 0
  } catch {
    return false
  }
}

/** 이 유저의 닉네임을 팔로우한 사람들 + 본인 auth uid 목록. */
async function fillPushTargets(author: string, selfUserId: string): Promise<string[]> {
  const ids = new Set<string>()
  if (selfUserId) ids.add(selfUserId)
  try {
    const folRes = await fetch(
      `${SUPABASE_URL}/rest/v1/follows?following_name=eq.${encodeURIComponent(author)}&select=follower_name`,
      { headers: restHeaders() },
    )
    if (!folRes.ok) return [...ids]
    const folRows = await folRes.json().catch(() => [])
    const names = [
      ...new Set(
        (Array.isArray(folRows) ? folRows : [])
          .map((r: Record<string, unknown>) => String(r?.follower_name ?? '').trim().toLowerCase())
          .filter(Boolean),
      ),
    ]
    if (!names.length) return [...ids]
    const profRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=id,nickname&limit=5000`, {
      headers: restHeaders(),
    })
    if (!profRes.ok) return [...ids]
    const profRows = await profRes.json().catch(() => [])
    const wanted = new Set(names)
    for (const r of Array.isArray(profRows) ? profRows : []) {
      const nick = String((r as Record<string, unknown>)?.nickname ?? '').trim().toLowerCase()
      if (wanted.has(nick)) {
        const id = String((r as Record<string, unknown>)?.id ?? '').trim()
        if (id) ids.add(id)
      }
    }
  } catch {
    /* followers lookup is best-effort — self still gets the push */
  }
  return [...ids]
}

/**
 * handleSync 가 새 체결을 감지하면 send-push(M3 쿨다운·상한 포함)로 팔로워/본인에게 알린다.
 * 실패해도 sync 응답은 그대로 성공 — 알림은 best-effort.
 */
async function notifyFreshFills(
  discordId: string,
  userId: string,
  fills: Record<string, unknown>[],
): Promise<{ fresh: number; notified: boolean; sent: number }> {
  try {
    const state = await getFillNotifyState(discordId)
    const { fresh, baseline } = detectFreshFills(fills, state)
    if (baseline) {
      // 첫 동기화 — 가장 최신 체결을 기준선으로만 저장하고 알리지 않는다.
      const newest = [...fills]
        .map((row) => ({ tradeId: String(row?.tradeId ?? '').trim(), ts: fillTsOf(row) }))
        .filter((f) => f.tradeId && f.ts > 0)
        .sort((a, b) => a.ts - b.ts)
        .pop()
      if (newest) await claimFillNotify(discordId, null, newest.tradeId, newest.ts)
      return { fresh: 0, notified: false, sent: 0 }
    }
    if (!fresh.length) return { fresh: 0, notified: false, sent: 0 }
    const newest = fresh[fresh.length - 1]
    const claimed = await claimFillNotify(discordId, state.lastId, newest.tradeId, newest.ts)
    if (!claimed) return { fresh: fresh.length, notified: false, sent: 0 }

    const profile = await profileOf(userId)
    const author = profile.nickname || `user-${discordId.slice(-4)}`.slice(0, 32) || '트레이더'
    const userIds = await fillPushTargets(author, userId)
    if (!userIds.length) return { fresh: fresh.length, notified: true, sent: 0 }

    const rawInstId = String(newest.row.instId ?? '').trim().toUpperCase()
    const base = baseOfGroonInst(groonInstIdOf(rawInstId))
    const side = sideOfFill(newest.row) ?? 'long'
    const sideKo = side === 'long' ? '롱' : '숏'
    const levRaw = optionalNumber(newest.row.leverage) ?? 1
    const leverage = Math.max(1, Math.min(100, Math.round(levRaw)))
    const price = num(newest.row.fillPrice, 0)
    const priceText = price > 0 ? (price >= 100 ? price.toFixed(2) : String(Number(price.toPrecision(6)))) : '—'
    const pushRes = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, {
      method: 'POST',
      headers: restHeaders(),
      body: JSON.stringify({
        title: '[실체결 체결]',
        body: `${author}님 ${base} ${sideKo} ${leverage}x 체결 · ${priceText}`,
        tag: `fill-${newest.tradeId}`,
        url: './',
        kind: 'blofin_fill',
        author,
        userIds,
      }),
    })
    const pushBody = await pushRes.json().catch(() => ({}) as Record<string, unknown>)
    return {
      fresh: fresh.length,
      notified: true,
      sent: Number((pushBody as Record<string, unknown>)?.sent ?? 0) || 0,
    }
  } catch {
    return { fresh: 0, notified: false, sent: 0 }
  }
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

async function handleConnect(discordId: string, body: Record<string, unknown>): Promise<Response> {
  const apiKey = String(body.apiKey ?? '').trim()
  const secretKey = String(body.secretKey ?? '').trim()
  const passphrase = String(body.passphrase ?? '')
  if (apiKey.length < 8 || apiKey.length > 200 || /\s/.test(apiKey)) return json({ ok: false, error: 'bad_key' }, 400)
  if (secretKey.length < 8 || secretKey.length > 200) return json({ ok: false, error: 'bad_secret' }, 400)
  if (passphrase.length < 1 || passphrase.length > 200) return json({ ok: false, error: 'bad_passphrase' }, 400)

  const creds: BloFinCreds = { apiKey, secretKey, passphrase }
  // 실제 BloFin 호출로 키 유효성·readOnly·uid 검증
  const info = await blofinGet('/api/v1/user/query-apikey', creds)
  if (!apiOk(info)) {
    return json({ ok: false, error: 'verify_failed', detail: String(info.body?.msg ?? 'blofin_verify_failed').slice(0, 120) }, 400)
  }
  const data = (info.body?.data ?? {}) as Record<string, unknown>
  const readOnlyRaw = data.readOnly
  const readOnly = readOnlyRaw === 1 || readOnlyRaw === '1' || readOnlyRaw === true
  if (!readOnly) {
    return json({ ok: false, error: 'not_read_only' }, 400)
  }
  const uid = String(data.uid ?? '').trim()
  if (!uid) return json({ ok: false, error: 'verify_failed', detail: 'missing_uid' }, 400)

  let enc = ''
  try {
    enc = await encryptCreds(creds)
  } catch {
    return json({ ok: false, error: 'server_config' }, 500)
  }
  const stored = await upsertCredentials(discordId, enc)
  if (!stored) return json({ ok: false, error: 'store_failed' }, 500)

  const fingerprint = await sha256Hex(`${apiKey}:${secretKey}:${passphrase}`)
  const now = new Date().toISOString()
  try {
    await upsertConnection(discordId, {
      status: 'connected',
      permission: 'read_only',
      key_label: maskKey(apiKey),
      key_fingerprint: fingerprint,
      uid: uid.slice(0, 64),
      // v0.12.0 — 수동 Read-Only API 키 연동은 manual · OAuth 연결 표시를 지운다.
      auth_type: 'manual',
      oauth_linked_at: null,
      last_sync_at: null,
      last_sync_status: 'pending',
      updated_at: now,
    })
  } catch {
    return json({ ok: false, error: 'store_failed' }, 500)
  }
  const connection = await getConnection(discordId)
  return json({ ok: true, uid, readOnly: true, connection })
}

async function handleSync(discordId: string, userId: string): Promise<Response> {
  const credsRow = await getCredentials(discordId)
  if (!credsRow.exists) return json({ ok: false, error: 'not_connected' }, 400)

  let creds: BloFinCreds
  try {
    creds = await decryptCreds(credsRow.enc)
  } catch (error) {
    return json({ ok: false, error: String((error as Error).message ?? 'decrypt_failed') }, 500)
  }

  let balance: BloFinResult
  let positions: BloFinResult
  let fills: BloFinResult
  try {
    ;[balance, positions, fills] = await Promise.all([
      blofinGet('/api/v1/account/balance', creds),
      blofinGet('/api/v1/account/positions', creds),
      blofinGet(`/api/v1/trade/fills-history?limit=${BLOFIN_FILLS_LIMIT}`, creds),
    ])
  } catch {
    const now = new Date().toISOString()
    await upsertConnection(discordId, { last_sync_at: now, last_sync_status: 'error', updated_at: now }).catch(() => {})
    return json({ ok: false, error: 'blofin_unreachable' }, 502)
  }

  const now = new Date().toISOString()
  if (!apiOk(balance) || !apiOk(positions)) {
    const failed = !apiOk(balance) ? balance : positions
    await upsertConnection(discordId, { last_sync_at: now, last_sync_status: 'error', updated_at: now }).catch(() => {})
    const code = String(failed.body?.code ?? failed.status ?? 'error').slice(0, 40)
    return json({ ok: false, error: 'blofin_error', detail: code }, 502)
  }

  const summary = summarizeBalance(balance.body?.data)
  const positionList = summarizePositions(positions.body?.data)
  const sumPositionPnl = positionList.reduce((acc, p) => acc + num(p.unrealizedPnl, 0), 0)
  const unrealizedPnl = positionList.length > 0 ? sumPositionPnl : summary.unrealizedPnl
  const fillList = apiOk(fills) && Array.isArray(fills.body?.data) ? (fills.body?.data as unknown[]).slice(0, BLOFIN_FILLS_LIMIT) : []

  await upsertConnection(discordId, { last_sync_at: now, last_sync_status: 'ok', updated_at: now }).catch(() => {})

  // v0.14.0 — 새 체결이면 팔로워/본인에게 웹 푸시 (M3 쿨다운·상한은 send-push 가 적용).
  // 수동 sync·활성 폴링이 겹쳐도 compare-and-set 으로 한 번만 알린다(중복 0건).
  const fillNotify = apiOk(fills)
    ? await notifyFreshFills(discordId, userId, fillList as Record<string, unknown>[])
    : { fresh: 0, notified: false, sent: 0 }

  return json({
    ok: true,
    fillNotify,
    snapshot: {
      totalEquity: summary.totalEquity,
      available: summary.available,
      unrealizedPnl,
      currency: summary.currency,
      positions: positionList,
      fills: fillList,
      syncedAt: now,
    },
    connection: await getConnection(discordId),
  })
}

async function handleDisconnect(discordId: string): Promise<Response> {
  await deleteCredentials(discordId)
  const now = new Date().toISOString()
  try {
    await upsertConnection(discordId, {
      status: 'disconnected',
      permission: 'read_only',
      key_label: null,
      key_fingerprint: null,
      uid: null,
      last_sync_at: null,
      last_sync_status: null,
      updated_at: now,
    })
  } catch {
    return json({ ok: false, error: 'store_failed' }, 500)
  }
  return json({ ok: true, connection: await getConnection(discordId) })
}

async function profileHidesVerifiedTrades(userId: string): Promise<boolean> {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=hide_verified_trades&limit=1`,
      { headers: restHeaders() },
    )
    if (!res.ok) return false
    const rows = await res.json().catch(() => [])
    const row = Array.isArray(rows) ? rows[0] : null
    return row?.hide_verified_trades === true
  } catch {
    return false
  }
}

async function handleShareVerifiedTrade(
  discordId: string,
  userId: string,
  user: Record<string, unknown>,
  body: Record<string, unknown>,
): Promise<Response> {
  // v0.12.2 — [내 실체결 내역 숨기기] 가 켜져 있으면 공유를 거부한다(프라이버시 이중 잠금).
  if (await profileHidesVerifiedTrades(userId)) {
    return json(
      { ok: false, error: 'trade_hidden', message: '현재 실체결 숨김 중 — 공개로 전환 후 공유 가능' },
      403,
    )
  }

  const credsRow = await getCredentials(discordId)
  if (!credsRow.exists) return json({ ok: false, error: 'not_connected' }, 400)

  let creds: BloFinCreds
  try {
    creds = await decryptCreds(credsRow.enc)
  } catch (error) {
    return json({ ok: false, error: String((error as Error).message ?? 'decrypt_failed') }, 500)
  }

  // 서버에서 BloFin 포지션/체결을 다시 조회해 실제 거래임을 검증한다.
  const resolved = await resolveVerifiedTrade(creds, body)
  if (!resolved.trade) {
    return json({ ok: false, error: resolved.error ?? 'not_found' }, resolved.status)
  }
  const trade = resolved.trade

  const levels = verifiedLevels(trade.entry, trade.side, body.tp, body.sl)
  if (!levels) return json({ ok: false, error: 'bad_levels' }, 400)

  const levRaw = optionalNumber(body.leverage)
  const leverage = Math.max(1, Math.min(100, Math.round(levRaw ?? trade.leverage)))
  const base = baseOfGroonInst(trade.instId)
  const sideKo = trade.side === 'long' ? '롱' : '숏'
  const defaultNote = `BloFin 실체결 · ${base} ${sideKo} ${leverage}x`
  const note = (String(body.note ?? '').trim() || defaultNote).slice(0, 60)
  const profile = await profileOf(userId)
  const author = profile.nickname || `user-${discordId.slice(-4)}`.slice(0, 32) || '트레이더'
  const avatarUrl = profile.avatarUrl

  // 동일 exchange_fill_id 중복 게시 방지 (사전 조회 + 부분 유니크 인덱스).
  const dupRes = await fetch(
    `${SUPABASE_URL}/rest/v1/feed_items?verified_exchange=eq.blofin&exchange_fill_id=eq.${encodeURIComponent(trade.fillId)}&select=id&limit=1`,
    { headers: restHeaders() },
  )
  const dupRows = dupRes.ok ? await dupRes.json().catch(() => []) : []
  if (Array.isArray(dupRows) && dupRows.length > 0) {
    return json({ ok: false, error: 'duplicate', existing_id: dupRows[0].id }, 409)
  }

  const insertBody: Record<string, unknown> = {
    kind: 'signal',
    author,
    author_is_admin: false,
    inst_id: trade.instId,
    side: trade.side,
    entry: trade.entry,
    tp: levels.tp,
    sl: levels.sl,
    leverage,
    note,
    status: 'open',
    is_verified_trade: true,
    verified_exchange: 'blofin',
    exchange_fill_id: trade.fillId,
  }
  if (avatarUrl) insertBody.author_avatar = avatarUrl

  const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/feed_items`, {
    method: 'POST',
    headers: restHeaders({ Prefer: 'return=representation' }),
    body: JSON.stringify(insertBody),
  })
  if (!insertRes.ok) {
    const text = await insertRes.text().catch(() => '')
    if (insertRes.status === 409 || text.includes('23505') || text.includes('feed_items_verified_exchange_fill_uidx')) {
      return json({ ok: false, error: 'duplicate' }, 409)
    }
    return json({ ok: false, error: 'insert_failed' }, 500)
  }
  const insertedRaw = await insertRes.json().catch(() => null)
  const inserted = (Array.isArray(insertedRaw) ? insertedRaw[0] : insertedRaw) as Record<string, unknown> | null
  const itemId = String(inserted?.id ?? '')

  const push = await notifyFollowers(author, userId, itemId, trade)

  return json({
    ok: true,
    item: inserted
      ? {
          id: inserted.id,
          kind: inserted.kind,
          author: inserted.author,
          author_avatar: inserted.author_avatar ?? null,
          author_is_admin: inserted.author_is_admin === true,
          inst_id: inserted.inst_id,
          side: inserted.side,
          entry: inserted.entry,
          tp: inserted.tp,
          sl: inserted.sl,
          leverage: inserted.leverage,
          note: inserted.note,
          status: inserted.status,
          created_at: inserted.created_at,
          is_verified_trade: true,
          verified_exchange: 'blofin',
          exchange_fill_id: inserted.exchange_fill_id,
        }
      : null,
    trade: {
      source: trade.source,
      instId: trade.instId,
      side: trade.side,
      entry: trade.entry,
      leverage,
      exchangeFillId: trade.fillId,
    },
    push,
  })
}

/* ------------------------------------------------------------------ */
/* Entry                                                               */
/* ------------------------------------------------------------------ */

// v0.13.0 (M2) — 로그인 사용자·액션별 레이트리밋 (정상 폴링 20초=3회/분의 10배 여유).
async function actionRateLimit(discordId: string, action: string, service: string) {
  switch (action) {
    case 'sync':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-sync:sync`, 60, 30)
    case 'connect':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-sync:connect`, 3600, 20)
    case 'disconnect':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-sync:disconnect`, 3600, 20)
    case 'share_verified_trade':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-sync:share`, 60, 12)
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
  const ipLimit = await hitRateLimit(SUPABASE_URL, service, `ip:blofin-sync:${ipHash}`, 60, 120)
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

  // v0.12.2 (C1) — user_metadata 금지: auth.identities 의 discord identity 에서만 디스코드 ID 를 읽는다.
  const discordId = discordIdOfIdentity(user)
  if (!discordId) return json({ ok: false, error: 'unauthorized' }, 401)

  let body: Record<string, unknown> = {}
  try {
    const parsed = await req.json()
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    body = {}
  }
  const action = String(body.action ?? '').trim()

  // v0.13.0 (M2) — 유저·액션별 레이트리밋.
  const actionLimit = await actionRateLimit(discordId, action, service)
  if (actionLimit && !actionLimit.allowed) return rateLimitedResponse(actionLimit, json)

  try {
    if (action === 'connect') return await handleConnect(discordId, body)
    if (action === 'sync') return await handleSync(discordId, String(user.id))
    if (action === 'disconnect') return await handleDisconnect(discordId)
    if (action === 'share_verified_trade') return await handleShareVerifiedTrade(discordId, String(user.id), user, body)
    return json({ ok: false, error: 'bad_action' }, 400)
  } catch {
    return json({ ok: false, error: 'server_error' }, 500)
  }
}

// v0.13.0 (M2) — CORS 오리진 화이트리스트 래퍼 (미허용 오리진 403 · OPTIONS 204).
Deno.serve((req: Request) => serveWithCors(req, handleRequest))
