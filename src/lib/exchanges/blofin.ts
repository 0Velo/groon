/**
 * BloFin Read-Only API 연동 어댑터 (v0.10.1 → v0.10.4 실제 잔고·열린 포지션 실연동).
 *
 * 공식 문서(docs.blofin.com) · 2026-12-21 실측 기준:
 *  · REST  https://openapi.blofin.com  (데모: https://demo-trading-openapi.blofin.com)
 *  · WS    wss://openapi.blofin.com/ws/private  (데모: wss://demo-trading-openapi.blofin.com/ws/private)
 *  · ACCESS-TIMESTAMP  밀리초 정수 문자열(String(Date.now()))
 *  · ACCESS-NONCE      요청마다 새 UUID(crypto.randomUUID())
 *  · 서명  Base64( hex( HMAC-SHA256(secret, requestPath + METHOD + timestamp + nonce + body) ) )
 *  · 헤더  ACCESS-KEY · ACCESS-SIGN · ACCESS-TIMESTAMP · ACCESS-NONCE · ACCESS-PASSPHRASE
 *
 * 브라우저는 이 모듈로 bloFin-sync Edge Function 응답을 해석·표시만 하고,
 * 실제 키 보관·서명 호출은 서버(service_role · Edge Function)에서 이 규칙대로 이뤄진다.
 */
import type { Side } from '../types'

export const BLOFIN_ID = 'blofin' as const
export const BLOFIN_DISPLAY_NAME = 'BloFin'

export const BLOFIN_REST_BASE = 'https://openapi.blofin.com'
export const BLOFIN_DEMO_REST_BASE = 'https://demo-trading-openapi.blofin.com'
export const BLOFIN_WS_PRIVATE = 'wss://openapi.blofin.com/ws/private'
export const BLOFIN_WS_PRIVATE_DEMO = 'wss://demo-trading-openapi.blofin.com/ws/private'
/** v0.14.0 — 공개 WebSocket(시세·캔들). 비밀키 서명 없이 브라우저에서 바로 연결 가능. */
export const BLOFIN_WS_PUBLIC = 'wss://openapi.blofin.com/ws/public'
export const BLOFIN_WS_PUBLIC_DEMO = 'wss://demo-trading-openapi.blofin.com/ws/public'

/** v0.14.0 — BloFin 데모 트레이딩 REST 경로 (docs.blofin.com · demo-trading-openapi).
 *  실제 주문은 서버(blofin-demo Edge Function)에서만 서명한다 — API Secret 은 브라우저에 내리지 않는다. */
export const BLOFIN_DEMO_ENDPOINTS = {
  queryApiKey: '/api/v1/user/query-apikey',
  balance: '/api/v1/account/balance',
  positions: '/api/v1/account/positions',
  setLeverage: '/api/v1/account/set-leverage',
  placeOrder: '/api/v1/trade/order',
  closePosition: '/api/v1/trade/close-position',
  instruments: '/api/v1/market/instruments',
  tickers: '/api/v1/market/tickers',
} as const

/** 어댑터가 쓰는 엔드포인트 — 문서의 path 그대로. */
export const BLOFIN_ENDPOINTS = {
  /** API 키 정보 조회 — key 유효성·readOnly·uid 검증 (GET, READ 권한). */
  queryApiKey: '/api/v1/user/query-apikey',
  /** 최근 체결 내역 (GET, READ 권한). */
  fills: '/api/v1/trade/fills-history',
  /** 현재 포지션 (GET, READ 권한). */
  positions: '/api/v1/account/positions',
  /** 선물 계좌 잔고 (GET, READ 권한). */
  balance: '/api/v1/account/balance',
} as const

/** 사설 WebSocket 채널 이름. */
export const BLOFIN_WS_CHANNELS = {
  positions: 'positions',
  orders: 'orders',
  account: 'account',
} as const

export const BLOFIN_WS_LOGIN_PATH = '/users/self/verify'

/** 발급할 때 체크해야 하는 최소 권한 — 거래·출금 권한은 쓰지 않는다. */
export const BLOFIN_REQUIRED_PERMISSION = 'READ' as const
export const BLOFIN_READ_ONLY_NOTICE = '거래·출금 권한 없이 체결 조회만 사용합니다'

export interface BloFinCredentials {
  apiKey: string
  secretKey: string
  passphrase: string
}

/** GET /api/v1/trade/fills-history 응답 항목 (문자열 숫자 그대로). */
export interface BloFinFill {
  instId: string
  tradeId: string
  orderId: string
  fillPrice: string
  fillSize: string
  fillPnl?: string | null
  positionSide?: string | null
  side: string
  fee?: string | null
  ts: string
  brokerId?: string | null
  leverage?: string | null
}

/** GET /api/v1/account/positions 응답 항목 중 어댑터가 쓰는 필드. */
export interface BloFinPosition {
  positionId: string
  instId: string
  instType?: string
  marginMode?: string
  positionSide?: string
  positions: string
  availablePositions?: string
  averagePrice: string
  leverage: string
  markPrice?: string
  margin?: string
  marginRatio?: string
  liquidationPrice?: string
  unrealizedPnl?: string
  unrealizedPnlRatio?: string
  realizedPnl?: string
  createTime?: string
  updateTime?: string
}

export interface BloFinApiEnvelope<T> {
  code: string
  msg: string
  data: T
}

/** GET /api/v1/account/balance 의 details[] 항목 (USDT 선물 계좌). */
export interface BloFinBalanceDetail {
  currency?: string
  equity?: string
  balance?: string
  available?: string
  availableEquity?: string
  frozen?: string
  orderFrozen?: string
  equityUsd?: string
  isolatedUnrealizedPnl?: string
  unrealizedPnl?: string
  bonus?: string
}

export interface BloFinBalance {
  ts?: string
  totalEquity?: string
  isolatedEquity?: string
  details?: BloFinBalanceDetail[]
}

/** GET /api/v1/user/query-apikey 응답 data — 키 검증용. */
export interface BloFinApiKeyInfo {
  uid?: string
  apiName?: string
  readOnly?: number | boolean | string
  ips?: string[]
  type?: number
  createTime?: string
  expireTime?: string
  referralCode?: string
  parentUid?: string
}

/* ------------------------------------------------------------------ */
/* v0.10.4 — 실제 잔고·열린 포지션 요약 (blofin-sync 응답 파싱)          */
/* ------------------------------------------------------------------ */

/** 열린 포지션 한 건 — 화면 표시용으로 정규화한 모양. */
export interface BloFinSummaryPosition {
  positionId: string
  instId: string
  side: Side
  leverage: number
  /** 계약 수(절댓값). */
  contracts: number
  entryPrice: number | null
  markPrice: number | null
  unrealizedPnl: number
  /** 수익률(비율, 예: 0.0123 = +1.23%). */
  unrealizedPnlRatio: number | null
  marginMode: string | null
  /** 청산가 — BloFin /account/positions 의 liquidationPrice (v0.12.2). */
  liquidationPrice?: number | null
  /** 증거금(USDT) — 있으면 실시간 PnL = 증거금 × ROI 로 정확히 계산한다 (v0.12.2). */
  margin?: number | null
}

/** 잔고 요약 — 항상 숫자(0 이면 실제 0.00 USDT 로 표시). */
export interface BloFinBalanceSummary {
  totalEquity: number
  available: number
  unrealizedPnl: number
  currency: string
}

/** bloFin-sync `sync` 응답의 snapshot. */
export interface BloFinSyncSnapshot extends BloFinBalanceSummary {
  positions: BloFinSummaryPosition[]
  fills: BloFinFill[]
  syncedAt: number
}

/** 문자열/숫자 → 유한한 숫자. 비어 있거나 이상하면 fallback. */
export function bloFinNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback
  const text = String(value ?? '').replace(/,/g, '').trim()
  if (!text) return fallback
  const n = Number(text)
  return Number.isFinite(n) ? n : fallback
}

/** USDT 금액 표시 — 0 이어도 "0.00 USDT" 로 솔직하게 보여 준다. */
export function formatUsdt(value: unknown, digits = 2): string {
  const n = bloFinNumber(value, 0)
  const fixed = n.toFixed(digits)
  const [whole, frac] = fixed.split('.')
  const sign = whole.startsWith('-') ? '-' : ''
  const grouped = whole.replace(/^-/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${sign}${grouped}${frac ? `.${frac}` : ''} USDT`
}

/** 수익률 비율(0.0123) → 부호 포함 퍼센트 문자열(+1.23%). */
export function formatPnlPercent(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '—'
  const pct = ratio * 100
  const sign = pct > 0 ? '+' : ''
  return `${sign}${pct.toFixed(2)}%`
}

/** 부호 포함 USDT 손익 문자열 (+1.23 USDT · -0.50 USDT). */
export function formatSignedUsdt(value: number, digits = 2): string {
  const n = Number.isFinite(value) ? value : 0
  const sign = n > 0 ? '+' : ''
  return `${sign}${formatUsdt(n, digits)}`
}

/** GET /api/v1/account/balance data → 요약. details 의 USDT 행을 우선한다. */
export function summarizeBloFinBalance(raw: unknown): BloFinBalanceSummary {
  const data = (raw && typeof raw === 'object' ? raw : {}) as BloFinBalance
  const details = Array.isArray(data.details) ? data.details : []
  const usdt = details.find((row) => String(row?.currency ?? '').toUpperCase() === 'USDT') ?? details[0]
  const totalEquity = bloFinNumber(data.totalEquity, 0)
  const available = bloFinNumber(usdt?.available ?? usdt?.availableEquity, 0)
  const unrealizedPnl = bloFinNumber(usdt?.unrealizedPnl ?? usdt?.isolatedUnrealizedPnl, 0)
  return { totalEquity, available, unrealizedPnl, currency: String(usdt?.currency ?? 'USDT').toUpperCase() || 'USDT' }
}

/** GET /api/v1/account/positions data[] (또는 이미 요약된 목록) → 화면용 열린 포지션 목록(0 계약은 제외). */
export function summarizeBloFinPositions(raw: unknown): BloFinSummaryPosition[] {
  if (!Array.isArray(raw)) return []
  const out: BloFinSummaryPosition[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const p = item as unknown as Record<string, unknown>
    const contracts = Math.abs(bloFinNumber(p.contracts !== undefined ? p.contracts : p.positions, 0))
    if (!(contracts > 0)) continue
    const instId = String(p.instId ?? '').trim().toUpperCase()
    if (!instId) continue
    const directSide = String(p.side ?? '').toLowerCase()
    const side: Side | null =
      directSide === 'long' || directSide === 'short'
        ? directSide
        : bloFinPositionSide({ positionSide: p.positionSide as string | undefined }, p.positions)
    if (!side) continue
    const leverage = Math.max(1, Math.round(bloFinNumber(p.leverage, 1)))
    const ratioRaw = p.unrealizedPnlRatio
    const ratio = ratioRaw === undefined || ratioRaw === null || ratioRaw === '' ? null : bloFinNumber(ratioRaw, 0)
    const entryRaw = p.entryPrice !== undefined ? p.entryPrice : p.averagePrice
    const markRaw = p.markPrice
    const liqRaw = p.liquidationPrice
    const liq = liqRaw !== undefined && liqRaw !== null && bloFinNumber(liqRaw, 0) ? bloFinNumber(liqRaw, 0) : null
    const marginRaw = p.margin
    const margin = marginRaw !== undefined && marginRaw !== null && bloFinNumber(marginRaw, 0) ? bloFinNumber(marginRaw, 0) : null
    out.push({
      positionId: String(p.positionId ?? ''),
      instId,
      side,
      leverage,
      contracts,
      entryPrice: entryRaw !== undefined && entryRaw !== null && bloFinNumber(entryRaw, 0) ? bloFinNumber(entryRaw, 0) : null,
      markPrice: markRaw !== undefined && markRaw !== null && bloFinNumber(markRaw, 0) ? bloFinNumber(markRaw, 0) : null,
      unrealizedPnl: bloFinNumber(p.unrealizedPnl, 0),
      unrealizedPnlRatio: ratio,
      marginMode: p.marginMode ? String(p.marginMode) : null,
      liquidationPrice: liq,
      margin,
    })
  }
  return out
}

/** 포지션 방향 — hedge 모드(positionSide) 우선, net 이면 positions 부호로 판단. */
export function bloFinPositionSide(p: Pick<BloFinPosition, 'positionSide'>, positionsRaw: unknown): Side | null {
  const positionSide = String(p.positionSide ?? '').toLowerCase()
  if (positionSide === 'long') return 'long'
  if (positionSide === 'short') return 'short'
  const qty = bloFinNumber(positionsRaw, 0)
  if (qty > 0) return 'long'
  if (qty < 0) return 'short'
  return null
}

function parseFinitePositions(raw: unknown): BloFinSummaryPosition[] {
  return summarizeBloFinPositions(raw)
}

/** bloFin-sync 응답 jsonb → snapshot. 형식이 틀리면 null. */
export function parseBloFinSyncSnapshot(raw: unknown): BloFinSyncSnapshot | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  if (obj.ok === false) return null
  const source = (obj.snapshot && typeof obj.snapshot === 'object' ? obj.snapshot : obj) as Record<string, unknown>
  if (!('totalEquity' in source) && !('available' in source)) return null
  const totalEquity = bloFinNumber(source.totalEquity, 0)
  const available = bloFinNumber(source.available, 0)
  const positions = parseFinitePositions(source.positions)
  const sumPnl = positions.reduce((acc, p) => acc + p.unrealizedPnl, 0)
  const unrealizedPnl = source.unrealizedPnl !== undefined && source.unrealizedPnl !== null ? bloFinNumber(source.unrealizedPnl, 0) : sumPnl
  const fillsRaw = Array.isArray(source.fills) ? (source.fills as BloFinFill[]) : []
  const syncedRaw = source.syncedAt
  const syncedAt =
    typeof syncedRaw === 'number'
      ? syncedRaw
      : syncedRaw
        ? new Date(String(syncedRaw)).getTime()
        : Date.now()
  return {
    totalEquity,
    available,
    unrealizedPnl,
    currency: String(source.currency ?? 'USDT').toUpperCase() || 'USDT',
    positions,
    fills: fillsRaw,
    syncedAt: Number.isFinite(syncedAt) ? syncedAt : Date.now(),
  }
}

/* ------------------------------------------------------------------ */
/* 서명 · 인증                                                         */
/* ------------------------------------------------------------------ */

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** ASCII(hex) 문자열 → Base64. btoa 가 없는 환경에서도 동작한다. */
function base64OfAscii(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i += 3) {
    const c1 = text.charCodeAt(i)
    const c2 = i + 1 < text.length ? text.charCodeAt(i + 1) : Number.NaN
    const c3 = i + 2 < text.length ? text.charCodeAt(i + 2) : Number.NaN
    out += B64_ALPHABET[c1 >> 2]
    out += B64_ALPHABET[((c1 & 0x03) << 4) | (Number.isNaN(c2) ? 0 : c2 >> 4)]
    out += Number.isNaN(c2) ? '=' : B64_ALPHABET[((c2 & 0x0f) << 2) | (Number.isNaN(c3) ? 0 : c3 >> 6)]
    out += Number.isNaN(c3) ? '=' : B64_ALPHABET[c3 & 0x3f]
  }
  return out
}

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0')
  return out
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder()
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('WebCrypto unavailable')
  const key = await subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await subtle.sign('HMAC', key, encoder.encode(message))
  return bytesToHex(new Uint8Array(signature))
}

/**
 * BloFin 서명 — HMAC-SHA256 결과를 **hex 문자열**로 바꾼 뒤 그 ASCII 바이트를 Base64 로 인코딩한다.
 * (다른 거래소처럼 raw digest 를 바로 Base64 하지 않는다.)
 */
export async function signBloFinPayload(secretKey: string, prehash: string): Promise<string> {
  const hex = await hmacSha256Hex(secretKey, prehash)
  return base64OfAscii(hex)
}

/** 서명 대상 문자열: requestPath + METHOD + timestamp + nonce + body. */
export function bloFinPrehash(input: {
  requestPath: string
  method: string
  timestamp: string | number
  nonce: string
  body?: string
}): string {
  const body = input.body ?? ''
  return `${input.requestPath}${input.method.toUpperCase()}${String(input.timestamp)}${input.nonce}${body}`
}

/** 매 요청 새 난수 — timestamp 재사용 금지(152407). */
export function bloFinNonce(): string {
  const c = globalThis.crypto as Crypto | undefined
  if (c?.randomUUID) return c.randomUUID()
  return `bf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export interface BloFinAuthInput {
  apiKey: string
  secretKey: string
  passphrase: string
  method: 'GET' | 'POST'
  /** 쿼리스트링을 포함한 path (예: `/api/v1/trade/fills-history?limit=20`). */
  requestPath: string
  body?: string
  timestamp?: number | string
  nonce?: string
}

/** REST 요청에 붙는 인증 헤더 일체. */
export async function bloFinAuthHeaders(input: BloFinAuthInput): Promise<Record<string, string>> {
  const timestamp = String(input.timestamp ?? Date.now())
  const nonce = input.nonce ?? bloFinNonce()
  const body = input.body ?? ''
  const prehash = bloFinPrehash({
    requestPath: input.requestPath,
    method: input.method,
    timestamp,
    nonce,
    body,
  })
  const sign = await signBloFinPayload(input.secretKey, prehash)
  const headers: Record<string, string> = {
    'ACCESS-KEY': input.apiKey,
    'ACCESS-SIGN': sign,
    'ACCESS-TIMESTAMP': timestamp,
    'ACCESS-NONCE': nonce,
    'ACCESS-PASSPHRASE': input.passphrase,
  }
  if (body) headers['Content-Type'] = 'application/json'
  return headers
}

/** 사설 WebSocket 로그인 프레임 — path 는 항상 `/users/self/verify`. */
export async function bloFinWsLoginPayload(input: {
  apiKey: string
  secretKey: string
  passphrase: string
  timestamp?: number | string
  nonce?: string
}): Promise<{
  op: 'login'
  args: [{ apiKey: string; passphrase: string; timestamp: string; sign: string; nonce: string }]
}> {
  const timestamp = String(input.timestamp ?? Date.now())
  const nonce = input.nonce ?? bloFinNonce()
  const prehash = bloFinPrehash({
    requestPath: BLOFIN_WS_LOGIN_PATH,
    method: 'GET',
    timestamp,
    nonce,
  })
  const sign = await signBloFinPayload(input.secretKey, prehash)
  return {
    op: 'login',
    args: [{ apiKey: input.apiKey, passphrase: input.passphrase, timestamp, sign, nonce }],
  }
}

export function bloFinSubscribePayload(channels: string[] = Object.values(BLOFIN_WS_CHANNELS)) {
  return { op: 'subscribe' as const, args: channels.map((channel) => ({ channel })) }
}

/* ------------------------------------------------------------------ */
/* 체결 조회                                                           */
/* ------------------------------------------------------------------ */

export interface BloFinFillsParams {
  instId?: string
  orderId?: string
  after?: string
  before?: string
  begin?: number
  end?: number
  limit?: number
}

/** `/api/v1/trade/fills-history` + 쿼리. before/after 는 동시에 쓰지 않는다. */
export function bloFinFillsPath(params: BloFinFillsParams = {}): string {
  const query = new URLSearchParams()
  if (params.instId) query.set('instId', params.instId)
  if (params.orderId) query.set('orderId', params.orderId)
  if (params.after) query.set('after', params.after)
  else if (params.before) query.set('before', params.before)
  if (params.begin !== undefined) query.set('begin', String(Math.round(params.begin)))
  if (params.end !== undefined) query.set('end', String(Math.round(params.end)))
  if (params.limit !== undefined) {
    const limit = Math.max(1, Math.min(100, Math.round(params.limit)))
    query.set('limit', String(limit))
  }
  const qs = query.toString()
  return qs ? `${BLOFIN_ENDPOINTS.fills}?${qs}` : BLOFIN_ENDPOINTS.fills
}

interface BloFinFetchOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
  timestamp?: number | string
  nonce?: string
}

/** 서명된 GET 으로 체결 내역을 읽는다 (READ 권한 전용). */
export async function fetchBloFinFills(
  credentials: BloFinCredentials,
  params: BloFinFillsParams = {},
  options: BloFinFetchOptions = {},
): Promise<BloFinFill[]> {
  const requestPath = bloFinFillsPath(params)
  const headers = await bloFinAuthHeaders({
    apiKey: credentials.apiKey,
    secretKey: credentials.secretKey,
    passphrase: credentials.passphrase,
    method: 'GET',
    requestPath,
    timestamp: options.timestamp,
    nonce: options.nonce,
  })
  const doFetch = options.fetchImpl ?? fetch
  const response = await doFetch(`${options.baseUrl ?? BLOFIN_REST_BASE}${requestPath}`, {
    method: 'GET',
    headers,
  })
  if (!response.ok) throw new Error(`BloFin HTTP ${response.status}`)
  const body = (await response.json()) as BloFinApiEnvelope<BloFinFill[]>
  if (String(body.code) !== '0') throw new Error(`BloFin ${body.code}: ${body.msg ?? ''}`)
  return Array.isArray(body.data) ? body.data : []
}

/* ------------------------------------------------------------------ */
/* 정규화 — BloFinFill → Groon 타점                                    */
/* ------------------------------------------------------------------ */

/** BloFin 체결 하나를 Groon 타점 카드가 먹을 수 있는 모양으로 바꾼 결과. */
export interface BloFinNormalizedFill {
  exchange: typeof BLOFIN_ID
  verifiedExchange: typeof BLOFIN_ID
  isVerifiedTrade: true
  fillId: string
  orderId: string
  /** OKX 무기한 형식 — Groon 차트·시세 조회가 그대로 쓴다 (BTC-USDT → BTC-USDT-SWAP). */
  instId: string
  rawInstId: string
  side: Side
  entry: number
  size: number
  fee: number | null
  pnl: number | null
  leverage: number | null
  tp: number | null
  sl: number | null
  note: string
  filledAt: number
  createdAt: number
}

export interface BloFinNormalizeOptions {
  leverage?: number
  tp?: number
  sl?: number
}

/** BloFin instrument id (BTC-USDT / BTC-USDC / BTC-USD) → Groon OKX 스타일 id. */
export function bloFinToGroonInstId(instId: string): string {
  const trimmed = instId.trim().toUpperCase()
  if (!trimmed) return ''
  if (trimmed.endsWith('-SWAP')) return trimmed
  return `${trimmed}-SWAP`
}

/** Groon instId → BloFin instrument id (BTC-USDT-SWAP → BTC-USDT). */
export function groonToBloFinInstId(instId: string): string {
  return instId.trim().toUpperCase().replace(/-SWAP$/, '')
}

function positiveNumber(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/,/g, '').trim())
  return Number.isFinite(n) && n > 0 ? n : null
}

function finiteNumber(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim())
  return Number.isFinite(n) ? n : null
}

function fillSideOf(fill: Pick<BloFinFill, 'positionSide' | 'side'>): Side | null {
  const positionSide = String(fill.positionSide ?? '').toLowerCase()
  if (positionSide === 'long') return 'long'
  if (positionSide === 'short') return 'short'
  const side = String(fill.side ?? '').toLowerCase()
  if (side === 'buy') return 'long'
  if (side === 'sell') return 'short'
  return null
}

/** ms epoch 정규화 — 초 단위로 오면 ms 로 올린다. */
function timestampOf(raw: unknown): number | null {
  const n = finiteNumber(raw)
  if (n === null || n <= 0) return null
  const ms = n < 1e12 ? Math.round(n * 1000) : Math.round(n)
  return Number.isFinite(ms) && ms > 0 ? ms : null
}

export function normalizeBloFinFill(
  fill: BloFinFill | null | undefined,
  options: BloFinNormalizeOptions = {},
): BloFinNormalizedFill | null {
  if (!fill) return null
  const rawInstId = String(fill.instId ?? '').trim().toUpperCase()
  const instId = bloFinToGroonInstId(rawInstId)
  const entry = positiveNumber(fill.fillPrice)
  const size = positiveNumber(fill.fillSize)
  const side = fillSideOf(fill)
  const filledAt = timestampOf(fill.ts)
  const fillId = String(fill.tradeId ?? '').trim()
  if (!instId || !fillId || entry === null || size === null || side === null || filledAt === null) {
    return null
  }
  const leverageRaw = options.leverage ?? positiveNumber(fill.leverage)
  const leverage = leverageRaw ? Math.max(1, Math.min(100, Math.round(leverageRaw))) : null
  const tp = positiveNumber(options.tp)
  const sl = positiveNumber(options.sl)
  const fee = finiteNumber(fill.fee)
  const pnl = finiteNumber(fill.fillPnl)
  const orderId = String(fill.orderId ?? '').trim()
  return {
    exchange: BLOFIN_ID,
    verifiedExchange: BLOFIN_ID,
    isVerifiedTrade: true,
    fillId,
    orderId,
    instId,
    rawInstId,
    side,
    entry,
    size,
    fee: fee === null ? null : Math.abs(fee),
    pnl,
    leverage,
    tp,
    sl,
    note: bloFinFillNote({ rawInstId, side, leverage, size }),
    filledAt,
    createdAt: filledAt,
  }
}

export function normalizeBloFinFills(
  fills: BloFinFill[] | null | undefined,
  options: BloFinNormalizeOptions = {},
): BloFinNormalizedFill[] {
  if (!Array.isArray(fills)) return []
  const out: BloFinNormalizedFill[] = []
  for (const fill of fills) {
    const normalized = normalizeBloFinFill(fill, options)
    if (normalized) out.push(normalized)
  }
  return out
}

function bloFinFillNote(input: { rawInstId: string; side: Side; leverage: number | null; size: number }): string {
  const lev = input.leverage ? ` ${input.leverage}x` : ''
  const text = `BloFin 실체결 · ${input.rawInstId} ${input.side === 'long' ? '롱' : '숏'}${lev} ${formatSize(input.size)}`
  return text.slice(0, 60)
}

function formatSize(size: number): string {
  if (size >= 1000) return String(Math.round(size))
  if (size >= 1) return String(Math.round(size * 100) / 100)
  return String(Math.round(size * 100000) / 100000)
}

/** Groon 타점 올리기 초안 — 실제 체결에 목표·손절을 붙여 카드로 올릴 때 쓴다. */
export interface GroonVerifiedSignalDraft {
  instId: string
  side: Side
  entry: number
  tp: number
  sl: number
  leverage: number
  note: string
  verifiedExchange: typeof BLOFIN_ID
  isVerifiedTrade: true
  exchangeFillId: string
}

/**
 * 정규화된 체결 + 목표/손절 → Groon 타점 초안.
 * 목표·손절이 방향과 맞지 않으면 null (수동 타점과 같은 규칙).
 */
export function toGroonVerifiedSignal(
  fill: BloFinNormalizedFill,
  levels: { tp: number; sl: number; leverage?: number; note?: string },
): GroonVerifiedSignalDraft | null {
  const tp = positiveNumber(levels.tp)
  const sl = positiveNumber(levels.sl)
  if (tp === null || sl === null) return null
  if (fill.side === 'long' ? tp <= fill.entry || sl >= fill.entry : tp >= fill.entry || sl <= fill.entry) {
    return null
  }
  const leverage = Math.max(1, Math.min(100, Math.round(levels.leverage ?? fill.leverage ?? 1)))
  const note = (levels.note ?? fill.note).trim().slice(0, 60)
  return {
    instId: fill.instId,
    side: fill.side,
    entry: fill.entry,
    tp,
    sl,
    leverage,
    note,
    verifiedExchange: BLOFIN_ID,
    isVerifiedTrade: true,
    exchangeFillId: fill.fillId,
  }
}
