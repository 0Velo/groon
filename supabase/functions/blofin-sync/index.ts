// Groon v0.10.4 — BloFin Read-Only API 실잔고·열린 포지션 프록시 (Edge Function).
//
// Deploy: supabase functions deploy blofin-sync --use-api  (또는 Management API)
// Secrets: PICKT_SERVICE_KEY (service_role) · BLOFIN_ENC_KEY (Base64 32바이트 AES-GCM 키)
// Invoke:  POST { action: 'connect' | 'sync' | 'disconnect' }  + Authorization: Bearer <유저 JWT>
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
// @ts-nocheck Deno runtime

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const BLOFIN_REST_BASE = 'https://openapi.blofin.com'
const BLOFIN_FILLS_LIMIT = 10

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: CORS_HEADERS })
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
    `${SUPABASE_URL}/rest/v1/exchange_connections?discord_id=eq.${encodeURIComponent(discordId)}&exchange=eq.blofin&select=exchange,status,key_label,last_sync_at,last_sync_status,updated_at`,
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

async function handleSync(discordId: string): Promise<Response> {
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

  return json({
    ok: true,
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
      last_sync_at: null,
      last_sync_status: null,
      updated_at: now,
    })
  } catch {
    return json({ ok: false, error: 'store_failed' }, 500)
  }
  return json({ ok: true, connection: await getConnection(discordId) })
}

/* ------------------------------------------------------------------ */
/* Entry                                                               */
/* ------------------------------------------------------------------ */

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS })
  if (req.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405)

  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!token) return json({ ok: false, error: 'unauthorized' }, 401)

  const service = serviceKey()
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

  const meta = (user.user_metadata ?? {}) as Record<string, unknown>
  // public.current_discord_id() 와 같은 순서: provider_id → sub → auth uid
  const discordId = String(meta.provider_id || meta.sub || user.id || '').trim()
  if (!discordId) return json({ ok: false, error: 'unauthorized' }, 401)

  if (!service) return json({ ok: false, error: 'server_config' }, 500)

  let body: Record<string, unknown> = {}
  try {
    const parsed = await req.json()
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    body = {}
  }
  const action = String(body.action ?? '').trim()

  try {
    if (action === 'connect') return await handleConnect(discordId, body)
    if (action === 'sync') return await handleSync(discordId)
    if (action === 'disconnect') return await handleDisconnect(discordId)
    return json({ ok: false, error: 'bad_action' }, 400)
  } catch {
    return json({ ok: false, error: 'server_error' }, 500)
  }
})
