/**
 * Groon v0.14.0 — BloFin Demo Trading API (선택형) 클라이언트.
 *
 * 유저가 블로핀 데모 트레이딩에서 발급한 API Key 를 연결하면
 * `blofin-demo` Edge Function 이 `https://demo-trading-openapi.blofin.com` 으로
 * 실제 데모 계정 잔고·포지션을 읽고 시장가 주문·청산을 대신 서명한다.
 * API Secret 은 암호화되어 서버에만 보관되고 브라우저로 돌아오지 않는다.
 */
import { supabase } from '../supabase'
import { bloFinNumber, summarizeBloFinPositions, type BloFinSummaryPosition } from './blofin'

const BLOFIN_DEMO_REGION = 'ap-northeast-1'

export interface BloFinDemoConnection {
  connected: boolean
  keyLabel: string | null
  uid: string | null
  updatedAt: number | null
}

export interface BloFinDemoSnapshot {
  totalEquity: number
  available: number
  unrealizedPnl: number
  currency: string
  positions: BloFinSummaryPosition[]
  syncedAt: number
}

export type BloFinDemoError =
  | 'GUEST'
  | 'INVALID'
  | 'NOT_CONNECTED'
  | 'MISSING'
  | 'RATE_LIMITED'
  | 'BLOCKED'
  | 'BELOW_MIN'
  | 'BAD_INPUT'
  | 'NETWORK'

interface EdgeResult {
  error: BloFinDemoError | null
  payload: Record<string, unknown> | null
}

function errorOf(payload: Record<string, unknown> | null | undefined, status: number): BloFinDemoError {
  if (status === 401) return 'GUEST'
  if (status === 404) return 'MISSING'
  if (status === 429) return 'RATE_LIMITED'
  switch (payload?.error) {
    case 'unauthorized':
      return 'GUEST'
    case 'not_connected':
      return 'NOT_CONNECTED'
    case 'bad_key':
    case 'bad_secret':
    case 'bad_passphrase':
    case 'verify_failed':
      return 'INVALID'
    case 'rate_limited':
      return 'RATE_LIMITED'
    case 'below_min_size':
      return 'BELOW_MIN'
    case 'bad_inst':
    case 'bad_side':
    case 'bad_leverage':
    case 'bad_margin':
      return 'BAD_INPUT'
    case 'blofin_error':
    case 'not_found':
      return 'BLOCKED'
    case 'function_not_found':
      return 'MISSING'
    default:
      return 'NETWORK'
  }
}

async function invokeBloFinDemo(body: Record<string, unknown>): Promise<EdgeResult> {
  if (!supabase) return { error: 'GUEST', payload: null }
  try {
    const baseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim().replace(/\/$/, '') ?? ''
    const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? ''
    const { data: sessionData } = await supabase.auth.getSession()
    const accessToken = sessionData?.session?.access_token
    if (!baseUrl || !accessToken) return { error: 'GUEST', payload: null }
    const res = await fetch(`${baseUrl}/functions/v1/blofin-demo?forceFunctionRegion=${BLOFIN_DEMO_REGION}`, {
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
    if (!res.ok) return { error: errorOf(payload, res.status), payload }
    if (!payload) return { error: 'NETWORK', payload: null }
    if (payload.ok === false) return { error: errorOf(payload, 400), payload }
    return { error: null, payload }
  } catch {
    return { error: 'NETWORK', payload: null }
  }
}

export function parseBloFinDemoConnection(raw: unknown): BloFinDemoConnection {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const connected = obj.connected === true
  const label = typeof obj.keyLabel === 'string' && obj.keyLabel.trim() ? obj.keyLabel.trim() : null
  const uidRaw = obj.uid
  const uid = typeof uidRaw === 'string' && uidRaw.trim() ? uidRaw.trim() : typeof uidRaw === 'number' ? String(uidRaw) : null
  const updatedRaw = obj.updatedAt ?? obj.updated_at
  const updatedAt =
    typeof updatedRaw === 'number'
      ? updatedRaw
      : updatedRaw
        ? new Date(String(updatedRaw)).getTime()
        : null
  return { connected, keyLabel: label, uid, updatedAt: updatedAt && Number.isFinite(updatedAt) ? updatedAt : null }
}

export function parseBloFinDemoSnapshot(raw: unknown): BloFinDemoSnapshot | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  if (obj.ok === false) return null
  const source = (obj.snapshot && typeof obj.snapshot === 'object' ? obj.snapshot : obj) as Record<string, unknown>
  if (!('totalEquity' in source) && !('available' in source)) return null
  const syncedRaw = source.syncedAt
  const syncedAt =
    typeof syncedRaw === 'number' ? syncedRaw : syncedRaw ? new Date(String(syncedRaw)).getTime() : Date.now()
  return {
    totalEquity: bloFinNumber(source.totalEquity, 0),
    available: bloFinNumber(source.available, 0),
    unrealizedPnl: bloFinNumber(source.unrealizedPnl, 0),
    currency: String(source.currency ?? 'USDT').toUpperCase() || 'USDT',
    positions: summarizeBloFinPositions(source.positions),
    syncedAt: Number.isFinite(syncedAt) ? syncedAt : Date.now(),
  }
}

export async function getBloFinDemoStatus(): Promise<{ error: BloFinDemoError | null; connection: BloFinDemoConnection | null }> {
  const { error, payload } = await invokeBloFinDemo({ action: 'status' })
  if (error) return { error, connection: null }
  return { error: null, connection: parseBloFinDemoConnection(payload) }
}

export async function connectBloFinDemo(input: {
  apiKey: string
  secretKey: string
  passphrase: string
}): Promise<{ error: BloFinDemoError | null; connection: BloFinDemoConnection | null }> {
  const apiKey = input.apiKey.trim()
  const secretKey = input.secretKey.trim()
  if (apiKey.length < 8 || secretKey.length < 8 || !input.passphrase) return { error: 'INVALID', connection: null }
  const { error, payload } = await invokeBloFinDemo({
    action: 'connect',
    apiKey,
    secretKey,
    passphrase: input.passphrase,
  })
  if (error) return { error, connection: null }
  return { error: null, connection: parseBloFinDemoConnection(payload?.connection ?? payload) }
}

export async function disconnectBloFinDemo(): Promise<{ error: BloFinDemoError | null }> {
  const { error } = await invokeBloFinDemo({ action: 'disconnect' })
  return { error }
}

export async function syncBloFinDemo(): Promise<{ error: BloFinDemoError | null; snapshot?: BloFinDemoSnapshot }> {
  const { error, payload } = await invokeBloFinDemo({ action: 'sync' })
  if (error) return { error }
  const snapshot = parseBloFinDemoSnapshot(payload?.snapshot ?? payload)
  if (!snapshot) return { error: 'NETWORK' }
  return { error: null, snapshot }
}

export interface DemoOrderResult {
  orderId: string
  instId: string
  side: 'long' | 'short'
  leverage: number
  contracts: number
  price: number
}

export async function placeBloFinDemoOrder(input: {
  instId: string
  side: 'long' | 'short'
  leverage: number
  marginUsdt: number
}): Promise<{ error: BloFinDemoError | null; order?: DemoOrderResult }> {
  const { error, payload } = await invokeBloFinDemo({ action: 'order', ...input })
  if (error) return { error }
  const order = (payload?.order && typeof payload.order === 'object' ? payload.order : null) as Record<string, unknown> | null
  if (!order) return { error: 'NETWORK' }
  return {
    error: null,
    order: {
      orderId: String(order.orderId ?? ''),
      instId: String(order.instId ?? input.instId),
      side: order.side === 'short' ? 'short' : 'long',
      leverage: bloFinNumber(order.leverage, input.leverage),
      contracts: bloFinNumber(order.contracts, 0),
      price: bloFinNumber(order.price, 0),
    },
  }
}

export async function closeBloFinDemoPosition(instId: string): Promise<{ error: BloFinDemoError | null }> {
  const { error } = await invokeBloFinDemo({ action: 'close', instId })
  return { error }
}

export function bloFinDemoErrorMessage(error: BloFinDemoError): string {
  switch (error) {
    case 'GUEST':
      return '디스코드 로그인 후 블로핀 데모 API를 연결할 수 있어요'
    case 'INVALID':
      return 'API 키·Secret·Passphrase를 확인해 주세요 (블로핀 데모 트레이딩 키여야 해요)'
    case 'NOT_CONNECTED':
      return '블로핀 데모 API가 연결되어 있지 않아요'
    case 'MISSING':
      return '데모 API 서버를 준비 중이에요 · 잠시 뒤 다시 시도해 주세요'
    case 'RATE_LIMITED':
      return '요청이 너무 잦아요 · 잠시 뒤 다시 시도해 주세요'
    case 'BELOW_MIN':
      return '증거금이 최소 주문 수량보다 적어요 · 금액을 늘려 주세요'
    case 'BAD_INPUT':
      return '종목·방향·레버리지·증거금을 확인해 주세요'
    case 'BLOCKED':
      return '블로핀 데모 계좌에서 요청을 처리하지 못했어요'
    default:
      return '블로핀 데모 계좌와 통신하지 못했어요 · 잠시 뒤 다시 시도해 주세요'
  }
}
