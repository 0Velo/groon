// Groon v0.12.0 — BloFin OAuth 브로커 (Fast API) 1클릭 연결 (Edge Function).
//
// Deploy: supabase functions deploy blofin-oauth --project-ref egvgrjrfirkoegvscohw
// Secrets: PICKT_SERVICE_KEY (service_role) · BLOFIN_ENC_KEY (Base64 32바이트 AES-GCM 키 — blofin-sync 와 공용)
//          BLOFIN_OAUTH_CLIENT_ID · BLOFIN_OAUTH_CLIENT_SECRET   (Broker Workbench OAuth 앱 — 승인 후 발급)
//          BLOFIN_OAUTH_REDIRECT_URI   (기본 https://groon-steel.vercel.app/?oauth=blofin — 앱에 등록한 값과 정확히 같아야 함)
//          BLOFIN_OAUTH_BROKER_ID      (Broker Program broker_id — 있으면 apikey/create 에 실어 보낸다)
//          BLOFIN_OAUTH_REFERRAL_CODE  (선택 — authorize URL 에 referral_code 로 붙어 OAuth 가입자 어필리에이트 귀속)
// Invoke:  POST { action: 'status' | 'start' | 'callback', ... } + Authorization: Bearer <유저 JWT>
//          ?forceFunctionRegion=ap-northeast-1
//
// BloFin 공식 문서(docs.blofin.com/broker.html) 2026-12-22 기준:
//   · Authorize  GET  https://blofin.com/oauth?response_type=code&client_id=...&redirect_uri=...&scope=user:read create:apikey&state=...&mode=login
//   · Token      POST https://oauth.blofin.com/oauth/token   (application/x-www-form-urlencoded — JSON 본문 거부)
//   · User info  GET  https://oauth.blofin.com/oauth/userinfo            (Authorization: Bearer access_token)
//   · API key    POST https://oauth.blofin.com/oauth/apikey/create       (type: BROKER_API · permissions: ['READ'])
//   · access_token 2시간 · refresh_token 7일 — 이 함수는 승인 직후 READ 전용 API 키를 만들어
//     blofin-sync 와 같은 AES-256-GCM 암호문(exchange_credentials)으로 저장하고, 토큰은 보관하지 않는다.
//
// 보안:
//   · CLIENT_SECRET · 생성된 API 키(secret) · passphrase 원문은 응답·로그에 남기지 않는다.
//   · state 는 1회용 · 10분 만료 · 요청한 디스코드 계정과 일치할 때만 사용한다.
//   · 승인 전(환경변수 미설정)에는 { ok:false, error:'oauth_pending' } 만 돌려주고
//     앱은 기존 수동 Read-Only API 키 입력 폼을 그대로 쓴다.
// No supabase-js import — PostgREST 를 직접 호출한다.
// v0.13.0 (M2) — CORS 오리진 화이트리스트(동적 반사 + Vary: Origin) · DB 기반 Rate Limit.
// @ts-nocheck Deno runtime

import {
  serveWithCors,
  hitRateLimit,
  clientIpHash,
  rateLimitedResponse,
} from '../_shared/security.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const BLOFIN_AUTHORIZE_URL = 'https://blofin.com/oauth'
const BLOFIN_OAUTH_BASE = 'https://oauth.blofin.com'
const BLOFIN_OAUTH_SCOPES = 'user:read create:apikey'
const BLOFIN_OAUTH_DEFAULT_REDIRECT = 'https://groon-steel.vercel.app/?oauth=blofin'
const STATE_TTL_MS = 10 * 60 * 1000
const PENDING_MESSAGE = 'OAuth 브로커 승인 대기 중 — 지금은 Read-Only API 키로 바로 연동할 수 있어요'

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
/* 설정                                                                */
/* ------------------------------------------------------------------ */

interface OAuthConfig {
  clientId: string
  clientSecret: string
  redirectUri: string
  brokerId: string
  referralCode: string
}

function oauthConfig(): OAuthConfig {
  return {
    clientId: (Deno.env.get('BLOFIN_OAUTH_CLIENT_ID') || '').trim(),
    clientSecret: (Deno.env.get('BLOFIN_OAUTH_CLIENT_SECRET') || '').trim(),
    redirectUri: (Deno.env.get('BLOFIN_OAUTH_REDIRECT_URI') || BLOFIN_OAUTH_DEFAULT_REDIRECT).trim(),
    brokerId: (Deno.env.get('BLOFIN_OAUTH_BROKER_ID') || Deno.env.get('BLOFIN_BROKER_ID') || '').trim(),
    referralCode: (Deno.env.get('BLOFIN_OAUTH_REFERRAL_CODE') || '').trim(),
  }
}

function configured(cfg: OAuthConfig): boolean {
  return Boolean(cfg.clientId && cfg.clientSecret && cfg.redirectUri)
}

/* ------------------------------------------------------------------ */
/* 암호화 (AES-256-GCM — blofin-sync 와 같은 형식)                      */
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

function randomState(): string {
  // 32자 hex (문서 권장 16~32자) — CSRF 방지용 1회용 state.
  return crypto.randomUUID().replace(/-/g, '')
}

function randomPassphrase(length = 16): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) out += alphabet[bytes[i] % alphabet.length]
  return out
}

/* ------------------------------------------------------------------ */
/* BloFin OAuth API                                                    */
/* ------------------------------------------------------------------ */

/** GET https://blofin.com/oauth — 사용자를 BloFin 승인 페이지로 보내는 URL. */
function buildAuthorizeUrl(cfg: OAuthConfig, state: string, mode: string): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    scope: BLOFIN_OAUTH_SCOPES,
    state,
  })
  if (mode === 'register') params.set('mode', 'register')
  else params.set('mode', 'login')
  if (cfg.referralCode) params.set('referral_code', cfg.referralCode)
  return `${BLOFIN_AUTHORIZE_URL}?${params.toString()}`
}

interface OAuthHtmlResult {
  ok: boolean
  status: number
  body: Record<string, unknown> | null
  text: string
}

async function oauthFetch(url: string, init: RequestInit): Promise<OAuthHtmlResult> {
  let res: Response
  try {
    res = await fetch(url, {
      ...init,
      headers: { 'User-Agent': 'Groon/0.12.0', ...(init.headers as Record<string, string>) },
    })
  } catch {
    return { ok: false, status: 0, body: null, text: '' }
  }
  const text = await res.text().catch(() => '')
  let body: Record<string, unknown> | null = null
  try {
    const parsed = JSON.parse(text)
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    body = null
  }
  return { ok: res.ok, status: res.status, body, text: text.slice(0, 400) }
}

function oauthCodeOk(body: Record<string, unknown> | null, httpOk: boolean): boolean {
  if (!httpOk || !body) return false
  const code = String(body.code ?? '').trim()
  return code === '' || code === '0' || code === '200' || code === 'Success' || code === 'success'
}

/** POST https://oauth.blofin.com/oauth/token — authorization_code → access_token. */
async function exchangeCode(cfg: OAuthConfig, code: string, redirectUri: string): Promise<{ ok: boolean; accessToken: string; error: string }> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    code,
    redirect_uri: redirectUri,
  })
  const res = await oauthFetch(`${BLOFIN_OAUTH_BASE}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: form.toString(),
  })
  if (!res.ok || !res.body || typeof res.body.access_token !== 'string' || !res.body.access_token) {
    const detail = String(res.body?.error_description ?? res.body?.error ?? `http_${res.status}`).slice(0, 120)
    return { ok: false, accessToken: '', error: detail }
  }
  return { ok: true, accessToken: res.body.access_token, error: '' }
}

/** GET https://oauth.blofin.com/oauth/userinfo — 승인된 사용자 UID(비식별). */
async function fetchUserInfo(accessToken: string): Promise<{ ok: boolean; uid: string; status: number }> {
  const res = await fetch(`${BLOFIN_OAUTH_BASE}/oauth/userinfo`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': 'Groon/0.12.0' },
  }).catch(() => null)
  if (!res) return { ok: false, uid: '', status: 0 }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  const data = (body?.data ?? {}) as Record<string, unknown>
  const uid = String(data.uid ?? '').trim()
  if (!oauthCodeOk(body, res.ok) || !uid) return { ok: false, uid: '', status: res.status }
  return { ok: true, uid, status: res.status }
}

/** POST https://oauth.blofin.com/oauth/apikey/create — READ 전용 Broker API 키 자동 생성. */
async function createReadOnlyApiKey(
  cfg: OAuthConfig,
  accessToken: string,
  discordId: string,
): Promise<{ ok: boolean; apiKey: string; secretKey: string; passphrase: string; error: string }> {
  const digits = discordId.replace(/\D/g, '').slice(-6) || '000000'
  const name = `groon_read_${digits}`.slice(0, 20)
  const passphrase = randomPassphrase(16)
  const payload: Record<string, unknown> = {
    name,
    permissions: ['READ'],
    passphrase,
    type: 'BROKER_API',
  }
  if (cfg.brokerId) payload.broker_id = cfg.brokerId
  const res = await oauthFetch(`${BLOFIN_OAUTH_BASE}/oauth/apikey/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(payload),
  })
  const data = (res.body?.data ?? {}) as Record<string, unknown>
  const apiKey = String(data.api_key ?? '').trim()
  const secretKey = String(data.secret_key ?? '').trim()
  if (!oauthCodeOk(res.body, res.ok) || !apiKey || !secretKey) {
    const detail = String(res.body?.msg ?? `http_${res.status}`).slice(0, 120)
    return { ok: false, apiKey: '', secretKey: '', passphrase: '', error: detail }
  }
  return { ok: true, apiKey, secretKey, passphrase, error: '' }
}

/* ------------------------------------------------------------------ */
/* DB helpers (service_role)                                           */
/* ------------------------------------------------------------------ */

async function saveOAuthState(state: string, discordId: string, redirectUri: string): Promise<boolean> {
  const now = new Date()
  const expires = new Date(now.getTime() + STATE_TTL_MS)
  const res = await fetch(`${SUPABASE_URL}/rest/v1/blofin_oauth_states`, {
    method: 'POST',
    headers: restHeaders({ Prefer: 'return=minimal' }),
    body: JSON.stringify({
      state,
      discord_id: discordId,
      redirect_uri: redirectUri,
      created_at: now.toISOString(),
      expires_at: expires.toISOString(),
    }),
  }).catch(() => null)
  return Boolean(res && res.ok)
}

interface StateRow {
  state: string
  discord_id: string
  redirect_uri: string
  expires_at: string
}

async function consumeOAuthState(state: string): Promise<StateRow | null> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/blofin_oauth_states?state=eq.${encodeURIComponent(state)}&select=state,discord_id,redirect_uri,expires_at&limit=1`,
    { headers: restHeaders() },
  ).catch(() => null)
  if (!res || !res.ok) return null
  const rows = await res.json().catch(() => [])
  const row = Array.isArray(rows) && rows[0] ? (rows[0] as StateRow) : null
  if (!row) return null
  await fetch(`${SUPABASE_URL}/rest/v1/blofin_oauth_states?state=eq.${encodeURIComponent(state)}`, {
    method: 'DELETE',
    headers: restHeaders(),
  }).catch(() => null)
  return row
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
  }).catch(() => null)
  return Boolean(res && res.ok)
}

async function upsertOAuthConnection(discordId: string, patch: Record<string, unknown>): Promise<boolean> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/exchange_connections?on_conflict=discord_id,exchange`,
    {
      method: 'POST',
      headers: restHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify([{ discord_id: discordId, exchange: 'blofin', ...patch }]),
    },
  ).catch(() => null)
  return Boolean(res && res.ok)
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

async function handleStatus(cfg: OAuthConfig): Promise<Response> {
  return json({
    ok: true,
    configured: configured(cfg),
    brokerIdConfigured: Boolean(cfg.brokerId),
    redirectUri: cfg.redirectUri,
    scopes: BLOFIN_OAUTH_SCOPES,
    ...(configured(cfg) ? {} : { message: PENDING_MESSAGE }),
  })
}

async function handleStart(cfg: OAuthConfig, discordId: string, body: Record<string, unknown>): Promise<Response> {
  if (!configured(cfg)) {
    return json({ ok: false, error: 'oauth_pending', message: PENDING_MESSAGE })
  }
  const state = randomState()
  const stored = await saveOAuthState(state, discordId, cfg.redirectUri)
  if (!stored) return json({ ok: false, error: 'state_store_failed' }, 500)
  const mode = String(body.mode ?? '').trim() === 'register' ? 'register' : 'login'
  return json({
    ok: true,
    url: buildAuthorizeUrl(cfg, state, mode),
    state,
    expiresIn: Math.round(STATE_TTL_MS / 1000),
  })
}

async function handleCallback(
  cfg: OAuthConfig,
  discordId: string,
  body: Record<string, unknown>,
): Promise<Response> {
  if (!configured(cfg)) {
    return json({ ok: false, error: 'oauth_pending', message: PENDING_MESSAGE })
  }
  const code = String(body.code ?? '').trim()
  const state = String(body.state ?? '').trim()
  if (!code) return json({ ok: false, error: 'missing_code' }, 400)
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(state)) return json({ ok: false, error: 'invalid_state' }, 400)

  const row = await consumeOAuthState(state)
  if (!row) return json({ ok: false, error: 'invalid_state' }, 400)
  if (row.discord_id !== discordId) return json({ ok: false, error: 'state_mismatch' }, 403)
  const expiresAt = new Date(row.expires_at).getTime()
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return json({ ok: false, error: 'state_expired' }, 400)

  const redirectUri = row.redirect_uri || cfg.redirectUri
  const token = await exchangeCode(cfg, code, redirectUri)
  if (!token.ok) return json({ ok: false, error: 'token_failed', detail: token.error }, 400)

  const info = await fetchUserInfo(token.accessToken)
  if (!info.ok) return json({ ok: false, error: 'userinfo_failed' }, 502)

  const key = await createReadOnlyApiKey(cfg, token.accessToken, discordId)
  if (!key.ok) return json({ ok: false, error: 'apikey_failed', detail: key.error }, 502)

  const creds: BloFinCreds = { apiKey: key.apiKey, secretKey: key.secretKey, passphrase: key.passphrase }
  let enc = ''
  try {
    enc = await encryptCreds(creds)
  } catch {
    return json({ ok: false, error: 'server_config' }, 500)
  }
  const storedCreds = await upsertCredentials(discordId, enc)
  if (!storedCreds) return json({ ok: false, error: 'store_failed' }, 500)

  const fingerprint = await sha256Hex(`${creds.apiKey}:${creds.secretKey}:${creds.passphrase}`)
  const now = new Date().toISOString()
  const storedConn = await upsertOAuthConnection(discordId, {
    status: 'connected',
    permission: 'read_only',
    key_label: maskKey(creds.apiKey),
    key_fingerprint: fingerprint,
    uid: info.uid.slice(0, 64),
    auth_type: 'oauth',
    oauth_linked_at: now,
    last_sync_at: null,
    last_sync_status: 'pending',
    updated_at: now,
  })
  if (!storedConn) return json({ ok: false, error: 'store_failed' }, 500)

  return json({
    ok: true,
    uid: info.uid,
    connection: {
      exchange: 'blofin',
      status: 'connected',
      keyLabel: maskKey(creds.apiKey),
      uid: info.uid,
      authType: 'oauth',
      lastSyncAt: null,
      lastSyncStatus: 'pending',
      updatedAt: now,
    },
  })
}

/* ------------------------------------------------------------------ */
/* Entry                                                               */
/* ------------------------------------------------------------------ */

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

// v0.13.0 (M2) — 로그인 사용자·액션별 레이트리밋.
async function actionRateLimit(discordId: string, action: string, service: string) {
  switch (action) {
    case 'status':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-oauth:status`, 60, 60)
    case 'start':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-oauth:start`, 3600, 10)
    case 'callback':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-oauth:callback`, 3600, 20)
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
  const ipLimit = await hitRateLimit(SUPABASE_URL, service, `ip:blofin-oauth:${ipHash}`, 60, 120)
  if (!ipLimit.allowed) return rateLimitedResponse(ipLimit, json)

  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!token) return json({ ok: false, error: 'unauthorized' }, 401)

  const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY') || service).trim()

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
  const cfg = oauthConfig()

  // v0.13.0 (M2) — 유저·액션별 레이트리밋 (start 10회/시간 등).
  const actionLimit = await actionRateLimit(discordId, action, service)
  if (actionLimit && !actionLimit.allowed) return rateLimitedResponse(actionLimit, json)

  try {
    if (action === 'status') return await handleStatus(cfg)
    if (action === 'start') return await handleStart(cfg, discordId, body)
    if (action === 'callback') return await handleCallback(cfg, discordId, body)
    return json({ ok: false, error: 'bad_action' }, 400)
  } catch {
    return json({ ok: false, error: 'server_error' }, 500)
  }
}

// v0.13.0 (M2) — CORS 오리진 화이트리스트 래퍼 (미허용 오리진 403 · OPTIONS 204).
Deno.serve((req: Request) => serveWithCors(req, handleRequest))
