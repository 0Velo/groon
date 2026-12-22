// Groon v0.14.0 — BloFin Demo Trading API 프록시 (선택형 · Edge Function)
//
// 유저가 블로핀 데모 트레이딩에서 발급한 API Key 를 연결하면
// https://demo-trading-openapi.blofin.com 으로 실제 데모 계좌 잔고·포지션을 읽고
// 시장가 주문·청산을 서버에서만 서명한다. API Secret 은 브라우저로 내려가지 않는다.
//
// 문서(docs.blofin.com) 확인:
//   · 데모 REST  https://demo-trading-openapi.blofin.com   · 데모 WS wss://demo-trading-openapi.blofin.com/ws/public
//   · GET  /api/v1/user/query-apikey
//   · GET  /api/v1/account/balance · /api/v1/account/positions
//   · POST /api/v1/account/set-leverage  { instId, leverage, marginMode }
//   · POST /api/v1/trade/order           { instId, marginMode, positionSide, side, orderType:'market', size }
//   · POST /api/v1/trade/close-position  { instId, marginMode, positionSide }
//   · 서명 규칙은 blofin-sync 와 동일 (TIMESTAMP ms · NONCE UUID · Base64(hex(HMAC-SHA256))).
//
// 보안: service_role 전용 테이블 public.blofin_demo_accounts (AES-256-GCM 암호문 · RLS 차단) ·
//       CORS 화이트리스트(_shared/security.ts) · DB 레이트리밋 · 유저 JWT + auth.identities 기준.
// @ts-nocheck Deno runtime

import {
  serveWithCors,
  hitRateLimit,
  clientIpHash,
  rateLimitedResponse,
} from '../_shared/security.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const BLOFIN_DEMO_BASE = 'https://demo-trading-openapi.blofin.com'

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
/* 암호화 (AES-256-GCM — blofin-sync 와 같은 규칙/키)                    */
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

/* ------------------------------------------------------------------ */
/* BloFin Demo REST (서명)                                              */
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
  return btoa(hex)
}

interface BloFinResult {
  status: number
  body: Record<string, unknown> | null
}

async function blofinDemoFetch(
  method: 'GET' | 'POST',
  path: string,
  creds: BloFinCreds,
  payload?: Record<string, unknown>,
): Promise<BloFinResult> {
  const timestamp = String(Date.now())
  const nonce = crypto.randomUUID()
  const bodyStr = payload ? JSON.stringify(payload) : ''
  const prehash = `${path}${method}${timestamp}${nonce}${bodyStr}`
  const sign = await signBloFin(creds.secretKey, prehash)
  let res: Response
  try {
    res = await fetch(`${BLOFIN_DEMO_BASE}${path}`, {
      method,
      headers: {
        'ACCESS-KEY': creds.apiKey,
        'ACCESS-SIGN': sign,
        'ACCESS-TIMESTAMP': timestamp,
        'ACCESS-NONCE': nonce,
        'ACCESS-PASSPHRASE': creds.passphrase,
        'Content-Type': 'application/json',
        'User-Agent': 'Groon/0.14.0',
      },
      ...(bodyStr ? { body: bodyStr } : {}),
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

async function blofinDemoPublic(path: string): Promise<BloFinResult> {
  let res: Response
  try {
    res = await fetch(`${BLOFIN_DEMO_BASE}${path}`, {
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Groon/0.14.0' },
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
  return {
    totalEquity: num(data.totalEquity, 0),
    available: num(usdt.available ?? usdt.availableEquity, 0),
    unrealizedPnl: num(usdt.unrealizedPnl ?? usdt.isolatedUnrealizedPnl, 0),
    currency: String(usdt.currency ?? 'USDT').toUpperCase() || 'USDT',
  }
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
      liquidationPrice: num(p.liquidationPrice, 0) || null,
      margin: num(p.margin, 0) || null,
    })
  }
  return out
}

/* ------------------------------------------------------------------ */
/* DB helpers (service_role · public.blofin_demo_accounts)             */
/* ------------------------------------------------------------------ */

interface DemoAccountRow {
  credentialsEnc: string
  keyLabel: string | null
  uid: string | null
  status: string
  updatedAt: string | null
}

async function getDemoAccount(discordId: string): Promise<DemoAccountRow | null> {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/blofin_demo_accounts?discord_id=eq.${encodeURIComponent(discordId)}&select=credentials_enc,key_label,uid,status,updated_at&limit=1`,
      { headers: restHeaders() },
    )
    if (!res.ok) return null
    const rows = await res.json().catch(() => [])
    const row = Array.isArray(rows) ? rows[0] : null
    if (!row) return null
    return {
      credentialsEnc: String(row.credentials_enc ?? ''),
      keyLabel: row.key_label ?? null,
      uid: row.uid ?? null,
      status: String(row.status ?? 'connected'),
      updatedAt: row.updated_at ?? null,
    }
  } catch {
    return null
  }
}

async function upsertDemoAccount(discordId: string, row: Record<string, unknown>): Promise<boolean> {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/blofin_demo_accounts?on_conflict=discord_id`, {
      method: 'POST',
      headers: restHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify({ discord_id: discordId, ...row, updated_at: new Date().toISOString() }),
    })
    return res.ok
  } catch {
    return false
  }
}

async function deleteDemoAccount(discordId: string): Promise<void> {
  await fetch(`${SUPABASE_URL}/rest/v1/blofin_demo_accounts?discord_id=eq.${encodeURIComponent(discordId)}`, {
    method: 'DELETE',
    headers: restHeaders(),
  }).catch(() => {})
}

/* ------------------------------------------------------------------ */
/* Auth helpers                                                        */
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

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

async function handleStatus(discordId: string): Promise<Response> {
  const row = await getDemoAccount(discordId)
  const connected = Boolean(row && row.status === 'connected' && row.credentialsEnc)
  return json({
    ok: true,
    connected,
    keyLabel: connected ? row?.keyLabel ?? null : null,
    uid: connected ? row?.uid ?? null : null,
    updatedAt: connected ? row?.updatedAt ?? null : null,
  })
}

async function handleConnect(discordId: string, body: Record<string, unknown>): Promise<Response> {
  const apiKey = String(body.apiKey ?? '').trim()
  const secretKey = String(body.secretKey ?? '').trim()
  const passphrase = String(body.passphrase ?? '')
  if (apiKey.length < 8 || apiKey.length > 200 || /\s/.test(apiKey)) return json({ ok: false, error: 'bad_key' }, 400)
  if (secretKey.length < 8 || secretKey.length > 200) return json({ ok: false, error: 'bad_secret' }, 400)
  if (passphrase.length < 1 || passphrase.length > 200) return json({ ok: false, error: 'bad_passphrase' }, 400)

  const creds: BloFinCreds = { apiKey, secretKey, passphrase }
  // 데모 환경에서만 키 검증 — 실제 계좌 키는 데모 API 에서 401/실패한다.
  const info = await blofinDemoFetch('GET', '/api/v1/user/query-apikey', creds)
  if (!apiOk(info)) {
    return json({ ok: false, error: 'verify_failed', detail: String(info.body?.msg ?? 'blofin_demo_verify_failed').slice(0, 120) }, 400)
  }
  const data = (info.body?.data ?? {}) as Record<string, unknown>
  const uid = String(data.uid ?? '').trim().slice(0, 64)
  let enc = ''
  try {
    enc = await encryptCreds(creds)
  } catch {
    return json({ ok: false, error: 'server_config' }, 500)
  }
  const stored = await upsertDemoAccount(discordId, {
    credentials_enc: enc,
    key_label: maskKey(apiKey),
    uid: uid || null,
    status: 'connected',
  })
  if (!stored) return json({ ok: false, error: 'store_failed' }, 500)
  const row = await getDemoAccount(discordId)
  return json({
    ok: true,
    connection: {
      connected: true,
      keyLabel: row?.keyLabel ?? maskKey(apiKey),
      uid: row?.uid ?? (uid || null),
      updatedAt: row?.updatedAt ?? new Date().toISOString(),
    },
  })
}

async function handleDisconnect(discordId: string): Promise<Response> {
  await deleteDemoAccount(discordId)
  return json({ ok: true, connected: false })
}

async function loadCreds(discordId: string): Promise<{ creds: BloFinCreds | null; error: string | null }> {
  const row = await getDemoAccount(discordId)
  if (!row || row.status !== 'connected' || !row.credentialsEnc) return { creds: null, error: 'not_connected' }
  try {
    return { creds: await decryptCreds(row.credentialsEnc), error: null }
  } catch {
    return { creds: null, error: 'server_config' }
  }
}

async function handleSync(discordId: string): Promise<Response> {
  const loaded = await loadCreds(discordId)
  if (!loaded.creds) return json({ ok: false, error: loaded.error ?? 'not_connected' }, loaded.error === 'not_connected' ? 400 : 500)
  const creds = loaded.creds
  let balance: BloFinResult
  let positions: BloFinResult
  try {
    ;[balance, positions] = await Promise.all([
      blofinDemoFetch('GET', '/api/v1/account/balance', creds),
      blofinDemoFetch('GET', '/api/v1/account/positions', creds),
    ])
  } catch {
    return json({ ok: false, error: 'blofin_unreachable' }, 502)
  }
  if (!apiOk(balance) || !apiOk(positions)) {
    const failed = !apiOk(balance) ? balance : positions
    const code = String(failed.body?.code ?? failed.status ?? 'error').slice(0, 40)
    return json({ ok: false, error: 'blofin_error', detail: code }, 502)
  }
  const summary = summarizeBalance(balance.body?.data)
  const positionList = summarizePositions(positions.body?.data)
  const sumPnl = positionList.reduce((acc, p) => acc + num(p.unrealizedPnl, 0), 0)
  const unrealizedPnl = positionList.length > 0 ? sumPnl : summary.unrealizedPnl
  return json({
    ok: true,
    snapshot: {
      totalEquity: summary.totalEquity,
      available: summary.available,
      unrealizedPnl,
      currency: summary.currency,
      positions: positionList,
      syncedAt: new Date().toISOString(),
    },
  })
}

async function handleOrder(discordId: string, body: Record<string, unknown>): Promise<Response> {
  const loaded = await loadCreds(discordId)
  if (!loaded.creds) return json({ ok: false, error: loaded.error ?? 'not_connected' }, loaded.error === 'not_connected' ? 400 : 500)
  const creds = loaded.creds

  const instId = String(body.instId ?? '').trim().toUpperCase()
  if (!/^[A-Z0-9]{2,20}-(USDT|USDC)$/.test(instId)) return json({ ok: false, error: 'bad_inst' }, 400)
  const sideRaw = String(body.side ?? '').trim().toLowerCase()
  if (sideRaw !== 'long' && sideRaw !== 'short') return json({ ok: false, error: 'bad_side' }, 400)
  const leverage = Math.round(num(body.leverage, 0))
  if (!(leverage >= 1 && leverage <= 100)) return json({ ok: false, error: 'bad_leverage' }, 400)
  const marginUsdt = num(body.marginUsdt, 0)
  if (!(marginUsdt > 0) || marginUsdt > 1_000_000) return json({ ok: false, error: 'bad_margin' }, 400)

  // 데모 공개 시세·계약 정보 — 계약 수량 계산용 (2026-12-22 docs.blofin.com)
  const [instRes, tickRes] = await Promise.all([
    blofinDemoPublic(`/api/v1/market/instruments?instId=${encodeURIComponent(instId)}`),
    blofinDemoPublic(`/api/v1/market/tickers?instId=${encodeURIComponent(instId)}`),
  ])
  if (!apiOk(instRes) || !apiOk(tickRes)) return json({ ok: false, error: 'blofin_error', detail: 'market_unreachable' }, 502)
  const inst = Array.isArray(instRes.body?.data) ? (instRes.body?.data as Record<string, unknown>[])[0] : null
  const tick = Array.isArray(tickRes.body?.data) ? (tickRes.body?.data as Record<string, unknown>[])[0] : null
  if (!inst || !tick) return json({ ok: false, error: 'blofin_error', detail: 'instrument_not_found' }, 400)
  if (String(inst.state ?? '').toLowerCase() !== 'live') return json({ ok: false, error: 'blofin_error', detail: 'not_live' }, 400)
  const maxLev = Math.round(num(inst.maxLeverage, 0))
  if (maxLev > 0 && leverage > maxLev) return json({ ok: false, error: 'bad_leverage', maxLeverage: maxLev }, 400)

  const price = num(tick.last, 0)
  const contractValue = num(inst.contractValue, 0)
  const lotSize = num(inst.lotSize, 1) || 1
  const minSize = num(inst.minSize, 0) || 0
  if (!(price > 0) || !(contractValue > 0)) return json({ ok: false, error: 'blofin_error', detail: 'price_unavailable' }, 502)
  const notional = marginUsdt * leverage
  const rawContracts = notional / (price * contractValue)
  const steps = Math.floor(rawContracts / lotSize + 1e-9)
  const contracts = Number((steps * lotSize).toFixed(8))
  if (!(contracts > 0) || (minSize > 0 && contracts < minSize)) {
    return json({ ok: false, error: 'below_min_size', minSize, price, contractValue }, 400)
  }

  const levRes = await blofinDemoFetch('POST', '/api/v1/account/set-leverage', creds, {
    instId,
    leverage: String(leverage),
    marginMode: 'cross',
  })
  if (!apiOk(levRes)) {
    return json({ ok: false, error: 'blofin_error', detail: String(levRes.body?.msg ?? levRes.body?.code ?? 'set_leverage_failed').slice(0, 120) }, 502)
  }

  const orderRes = await blofinDemoFetch('POST', '/api/v1/trade/order', creds, {
    instId,
    marginMode: 'cross',
    positionSide: 'net',
    side: sideRaw === 'long' ? 'buy' : 'sell',
    orderType: 'market',
    size: String(contracts),
  })
  if (!apiOk(orderRes)) {
    return json({ ok: false, error: 'blofin_error', detail: String(orderRes.body?.msg ?? orderRes.body?.code ?? 'order_failed').slice(0, 120) }, 502)
  }
  const orderData = orderRes.body?.data as unknown
  const first = Array.isArray(orderData) ? (orderData[0] as Record<string, unknown>) : (orderData as Record<string, unknown>)
  return json({
    ok: true,
    order: {
      orderId: String(first?.orderId ?? first?.clientOrderId ?? ''),
      instId,
      side: sideRaw,
      leverage,
      contracts,
      price,
      marginUsdt,
    },
  })
}

async function handleClose(discordId: string, body: Record<string, unknown>): Promise<Response> {
  const loaded = await loadCreds(discordId)
  if (!loaded.creds) return json({ ok: false, error: loaded.error ?? 'not_connected' }, loaded.error === 'not_connected' ? 400 : 500)
  const instId = String(body.instId ?? '').trim().toUpperCase()
  if (!/^[A-Z0-9]{2,20}-(USDT|USDC)$/.test(instId)) return json({ ok: false, error: 'bad_inst' }, 400)
  const res = await blofinDemoFetch('POST', '/api/v1/trade/close-position', loaded.creds, {
    instId,
    marginMode: 'cross',
    positionSide: 'net',
  })
  if (!apiOk(res)) {
    return json({ ok: false, error: 'blofin_error', detail: String(res.body?.msg ?? res.body?.code ?? 'close_failed').slice(0, 120) }, 502)
  }
  return json({ ok: true })
}

/* ------------------------------------------------------------------ */
/* Entry                                                               */
/* ------------------------------------------------------------------ */

async function actionRateLimit(discordId: string, action: string, service: string) {
  switch (action) {
    case 'status':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-demo:status`, 60, 60)
    case 'connect':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-demo:connect`, 3600, 10)
    case 'disconnect':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-demo:disconnect`, 3600, 10)
    case 'sync':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-demo:sync`, 60, 30)
    case 'order':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-demo:order`, 60, 20)
    case 'close':
      return await hitRateLimit(SUPABASE_URL, service, `u:${discordId}:blofin-demo:close`, 60, 20)
    default:
      return null
  }
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405)
  const service = serviceKey()
  if (!service) return json({ ok: false, error: 'server_config' }, 500)

  const ipHash = await clientIpHash(req)
  const ipLimit = await hitRateLimit(SUPABASE_URL, service, `ip:blofin-demo:${ipHash}`, 60, 120)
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
  const limit = await actionRateLimit(discordId, action, service)
  if (limit && !limit.allowed) return rateLimitedResponse(limit, json)

  try {
    if (action === 'status') return await handleStatus(discordId)
    if (action === 'connect') return await handleConnect(discordId, body)
    if (action === 'disconnect') return await handleDisconnect(discordId)
    if (action === 'sync') return await handleSync(discordId)
    if (action === 'order') return await handleOrder(discordId, body)
    if (action === 'close') return await handleClose(discordId, body)
    return json({ ok: false, error: 'bad_action' }, 400)
  } catch {
    return json({ ok: false, error: 'server_error' }, 500)
  }
}

Deno.serve((req: Request) => serveWithCors(req, handleRequest))
