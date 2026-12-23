/**
 * BloFin Read-Only API 연동 상태 — 마스킹 라벨·검증·blofin-sync Edge Function 래퍼 (v0.10.1 → v0.10.4).
 *
 * 키 원문은 bloFin-sync Edge Function 이 검증한 뒤 AES-GCM 으로 암호화해
 * 서버 전용 테이블(exchange_credentials · RLS 차단)에만 보관한다.
 * 브라우저·공개 테이블·응답에는 마스킹 라벨과 지문만 남는다.
 */
import { supabase } from '../supabase'
import { parseBloFinSyncSnapshot, type BloFinSyncSnapshot } from './blofin'
import { t, type Lang } from '../i18n'

export type ExchangeConnectionState = 'unlinked' | 'connected' | 'disconnected'

export interface ExchangeConnection {
  exchange: string
  status: 'connected' | 'disconnected' | 'error'
  keyLabel: string | null
  /** BloFin query-apikey 로 확인된 UID — UID 인증 입력란 프리필용 (v0.11.0). */
  uid?: string | null
  /** 연동 방식 — 수동 Read-Only API 키(manual) / 1클릭 OAuth 브로커(oauth) (v0.12.0). */
  authType?: 'manual' | 'oauth'
  lastSyncAt: number | null
  lastSyncStatus: 'pending' | 'ok' | 'error' | null
  updatedAt: number
}

export const CONNECTION_STATUS_LABEL: Record<ExchangeConnectionState, string> = {
  unlinked: '미연동',
  connected: '연동됨',
  disconnected: '해제',
}

/** 화면에 보여 주는 마스킹 라벨 — 앞 4 · 뒤 4만 남긴다. */
export function maskApiKey(key: string): string {
  const trimmed = String(key ?? '').trim()
  if (!trimmed) return ''
  if (trimmed.length > 8) return `${trimmed.slice(0, 4)}••••••${trimmed.slice(-4)}`
  if (trimmed.length >= 4) return `${trimmed.slice(0, 2)}••••${trimmed.slice(-2)}`
  return '••••'
}

export function connectionStateOf(connection: ExchangeConnection | null | undefined): ExchangeConnectionState {
  if (!connection) return 'unlinked'
  if (connection.status === 'connected') return 'connected'
  if (connection.status === 'disconnected') return 'disconnected'
  return 'unlinked'
}

export function connectionStatusLabel(connection: ExchangeConnection | null | undefined, lang: Lang = 'ko'): string {
  const state = connectionStateOf(connection)
  return t(state === 'connected' ? 'conn.connected' : state === 'disconnected' ? 'conn.disconnected' : 'conn.unlinked', undefined, lang)
}

function timeOf(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const parsed = new Date(String(value)).getTime()
  return Number.isFinite(parsed) ? parsed : null
}

/** RPC jsonb 한 건 파싱 — snake_case/camelCase 모두 허용. */
export function parseExchangeConnection(raw: unknown): ExchangeConnection | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const exchange = String(row.exchange ?? '').trim().toLowerCase()
  if (!exchange) return null
  const rawStatus = String(row.status ?? '').trim().toLowerCase()
  const status: ExchangeConnection['status'] =
    rawStatus === 'connected' || rawStatus === 'disconnected' || rawStatus === 'error' ? rawStatus : 'connected'
  const rawSync = row.lastSyncStatus ?? row.last_sync_status
  const syncStatus: ExchangeConnection['lastSyncStatus'] =
    rawSync === 'ok' || rawSync === 'error' || rawSync === 'pending' ? rawSync : null
  const label = row.keyLabel ?? row.key_label
  const uidRaw = row.uid
  const uid = typeof uidRaw === 'string' && uidRaw.trim() ? uidRaw.trim() : typeof uidRaw === 'number' ? String(uidRaw) : null
  const authRaw = row.authType ?? row.auth_type
  return {
    exchange,
    status,
    keyLabel: typeof label === 'string' && label.trim() ? label.trim() : null,
    ...(uid ? { uid } : {}),
    authType: authRaw === 'oauth' ? 'oauth' : 'manual',
    lastSyncAt: timeOf(row.lastSyncAt ?? row.last_sync_at),
    lastSyncStatus: syncStatus,
    updatedAt: timeOf(row.updatedAt ?? row.updated_at) ?? 0,
  }
}

export function parseExchangeConnections(data: unknown): ExchangeConnection[] {
  const list = Array.isArray(data) ? data : data && typeof data === 'object' ? [data] : []
  const out: ExchangeConnection[] = []
  for (const item of list) {
    const parsed = parseExchangeConnection(item)
    if (parsed) out.push(parsed)
  }
  return out
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatSyncTime(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** 마지막 동기화 상태 한 줄 — 아직 동기화한 적이 없으면 솔직하게 '아직 없음'. */
export function lastSyncLabelOf(connection: ExchangeConnection | null | undefined): string {
  if (!connection || connection.status !== 'connected') return '마지막 동기화 · 아직 없음'
  if (connection.lastSyncStatus === 'ok' && connection.lastSyncAt) {
    return `마지막 동기화 ${formatSyncTime(connection.lastSyncAt)}`
  }
  if (connection.lastSyncStatus === 'error') {
    return connection.lastSyncAt ? `마지막 동기화 실패 · ${formatSyncTime(connection.lastSyncAt)}` : '마지막 동기화 실패'
  }
  if (connection.lastSyncAt) return `마지막 동기화 ${formatSyncTime(connection.lastSyncAt)}`
  return '마지막 동기화 · 아직 없음'
}

export interface CredentialCheck {
  ok: boolean
  error: string | null
}

/** 입력 검증 — 서버 RPC 와 같은 규칙(앞뒤 공백 제거, 길이·공백). */
export function validateBloFinCredentials(input: {
  apiKey: string
  secretKey: string
  passphrase: string
}): CredentialCheck {
  const apiKey = input.apiKey.trim()
  const secretKey = input.secretKey.trim()
  const passphrase = input.passphrase
  if (apiKey.length < 8) return { ok: false, error: 'API Key를 8자 이상 입력해 주세요' }
  if (/\s/.test(apiKey)) return { ok: false, error: 'API Key에는 공백이 들어갈 수 없어요' }
  if (apiKey.length > 200) return { ok: false, error: 'API Key가 너무 길어요' }
  if (secretKey.length < 8) return { ok: false, error: 'Secret Key를 8자 이상 입력해 주세요' }
  if (secretKey.length > 200) return { ok: false, error: 'Secret Key가 너무 길어요' }
  if (passphrase.length < 1) return { ok: false, error: 'Passphrase를 입력해 주세요' }
  if (passphrase.length > 200) return { ok: false, error: 'Passphrase가 너무 길어요' }
  return { ok: true, error: null }
}

export type ConnectionError =
  | 'GUEST'
  | 'INVALID'
  | 'READ_ONLY'
  | 'NOT_CONNECTED'
  | 'MISSING'
  | 'DUPLICATE'
  | 'NOT_FOUND'
  | 'BAD_LEVELS'
  | 'HIDDEN'
  | 'NETWORK'

function edgeErrorOf(payload: Record<string, unknown> | null | undefined, status: number): ConnectionError {
  if (status === 401) return 'GUEST'
  if (status === 404) return 'MISSING'
  if (status === 409) return 'DUPLICATE'
  switch (payload?.error) {
    case 'unauthorized':
      return 'GUEST'
    case 'trade_hidden':
      return 'HIDDEN'
    case 'not_read_only':
      return 'READ_ONLY'
    case 'not_connected':
      return 'NOT_CONNECTED'
    case 'duplicate':
      return 'DUPLICATE'
    case 'not_found':
    case 'bad_source':
      return 'NOT_FOUND'
    case 'bad_levels':
      return 'BAD_LEVELS'
    case 'bad_key':
    case 'bad_secret':
    case 'bad_passphrase':
    case 'verify_failed':
      return 'INVALID'
    case 'function_not_found':
      return 'MISSING'
    default:
      return 'NETWORK'
  }
}

interface EdgeResult {
  error: ConnectionError | null
  payload: Record<string, unknown> | null
}

/**
 * blofin-sync Edge Function 호출 — Authorization 헤더에 유저 JWT 를 붙인다.
 *
 * v0.10.5 — 리전 고정(도쿄 ap-northeast-1): 블로핀 openapi 는 한국(서울 리전) 출구 IP 에
 * HTTP 451(지역 제한)을 돌려줘 키 검증·잔고 조회가 모두 실패한다(2026-12-21 실측 —
 * us-west-2·ap-northeast-1·ap-southeast-1·eu-central-1 200, ap-northeast-2 만 451).
 *
 * v0.10.6 — supabase-js `functions.invoke({ region })` 는 `x-region` 헤더를 붙이는데
 * 블로핀 엣지 함수의 CORS 허용 헤더에 없어 브라우저 프리플라이트가 막힌다. 그래서
 * 게이트웨이가 지원하는 `forceFunctionRegion` 쿼리만으로 리전을 강제한다(헤더는 CORS 허용된
 * authorization·apikey·content-type 만 사용).
 */
const BLOFIN_SYNC_REGION = 'ap-northeast-1'

async function invokeBloFinSync(body: Record<string, unknown>): Promise<EdgeResult> {
  if (!supabase) return { error: 'GUEST', payload: null }
  try {
    const baseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim().replace(/\/$/, '') ?? ''
    const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? ''
    const { data: sessionData } = await supabase.auth.getSession()
    const accessToken = sessionData?.session?.access_token
    if (!baseUrl || !accessToken) return { error: 'GUEST', payload: null }
    const res = await fetch(`${baseUrl}/functions/v1/blofin-sync?forceFunctionRegion=${BLOFIN_SYNC_REGION}`, {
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
    if (!res.ok) return { error: edgeErrorOf(payload, res.status), payload }
    if (!payload) return { error: 'NETWORK', payload: null }
    if (payload.ok === false) return { error: edgeErrorOf(payload, 400), payload }
    return { error: null, payload }
  } catch {
    return { error: 'NETWORK', payload: null }
  }
}

/** 내 거래소 연동 목록 (본인 행만 · 미로그인/미적용이면 빈 배열). */
export async function loadExchangeConnections(): Promise<ExchangeConnection[]> {
  if (!supabase) return []
  try {
    const { data, error } = await supabase.rpc('list_exchange_connections')
    if (error || !data) return []
    return parseExchangeConnections(data)
  } catch {
    return []
  }
}

export interface SaveConnectionResult {
  error: ConnectionError | null
  connection?: ExchangeConnection
}

/** BloFin 연동 저장 — bloFin-sync `connect`: 블로핀 query-apikey 로 검증 후 암호화 저장. */
export async function saveBloFinConnection(input: {
  apiKey: string
  secretKey: string
  passphrase: string
}): Promise<SaveConnectionResult> {
  const check = validateBloFinCredentials(input)
  if (!check.ok) return { error: 'INVALID' }
  const { error, payload } = await invokeBloFinSync({
    action: 'connect',
    apiKey: input.apiKey.trim(),
    secretKey: input.secretKey.trim(),
    passphrase: input.passphrase,
  })
  if (error) return { error }
  const connection = parseExchangeConnection(payload?.connection)
  return { error: null, connection: connection ?? undefined }
}

export interface DisconnectResult {
  error: ConnectionError | null
  connection?: ExchangeConnection | null
}

/** BloFin 연동 해제 — bloFin-sync `disconnect`: 저장 자격증명 삭제 + 상태 '해제'. */
export async function disconnectBloFinConnection(): Promise<DisconnectResult> {
  const { error, payload } = await invokeBloFinSync({ action: 'disconnect' })
  if (error) return { error }
  return { error: null, connection: parseExchangeConnection(payload?.connection) ?? null }
}

export interface SyncResult {
  error: ConnectionError | null
  snapshot?: BloFinSyncSnapshot
}

/** BloFin 실제 잔고·열린 포지션 동기화 — bloFin-sync `sync`. */
export async function syncBloFinAccount(): Promise<SyncResult> {
  const { error, payload } = await invokeBloFinSync({ action: 'sync' })
  if (error) return { error }
  const snapshot = parseBloFinSyncSnapshot(payload?.snapshot ?? payload)
  if (!snapshot) return { error: 'NETWORK' }
  return { error: null, snapshot }
}

export interface ShareVerifiedTradeResult {
  error: ConnectionError | null
  itemId?: string
  push?: { followers: number; subscribers: number; sent: number }
}

/**
 * 실체결 1탭 공유 — bloFin-sync `share_verified_trade` (v0.11.0).
 * 진입가·방향·종목은 서버가 BloFin 포지션/체결을 다시 조회해 검증한다.
 * 같은 체결을 두 번 올리면 DUPLICATE.
 */
export async function shareVerifiedTrade(input: {
  source: 'position' | 'fill'
  positionId?: string
  tradeId?: string
  orderId?: string
  instId: string
  side: 'long' | 'short'
  tp: number
  sl: number
  leverage: number
  note?: string
}): Promise<ShareVerifiedTradeResult> {
  const { error, payload } = await invokeBloFinSync({ action: 'share_verified_trade', ...input })
  if (error) return { error }
  const item = (payload?.item && typeof payload.item === 'object' ? payload.item : null) as Record<string, unknown> | null
  const pushRaw = payload?.push && typeof payload.push === 'object' ? (payload.push as Record<string, unknown>) : null
  return {
    error: null,
    itemId: item ? String(item.id ?? '') || undefined : undefined,
    push: pushRaw
      ? {
          followers: Number(pushRaw.followers ?? 0) || 0,
          subscribers: Number(pushRaw.subscribers ?? 0) || 0,
          sent: Number(pushRaw.sent ?? 0) || 0,
        }
      : undefined,
  }
}

/** 실체결 공유 에러 코드 → 토스트 문구. */
export function shareErrorMessage(error: ConnectionError): string {
  switch (error) {
    case 'DUPLICATE':
      return '이미 공유한 실체결이에요'
    case 'HIDDEN':
      return '현재 실체결 숨김 중 — 공개로 전환 후 공유 가능'
    case 'NOT_FOUND':
      return '블로핀에서 해당 포지션·체결을 찾지 못했어요'
    case 'NOT_CONNECTED':
      return '블로핀 연동이 해제돼 있어요 · 다시 연동해 주세요'
    case 'GUEST':
      return '디스코드 로그인 후 실체결을 공유할 수 있어요'
    case 'MISSING':
      return '실체결 공유 서버를 준비 중이에요 · 잠시 뒤 다시 시도해 주세요'
    case 'BAD_LEVELS':
      return '목표가·손절가 방향을 확인해 주세요'
    default:
      return '실체결 타점을 공유하지 못했어요 · 잠시 뒤 다시 시도해 주세요'
  }
}

/** 에러 코드 → 토스트 문구. */
export function connectionErrorMessage(error: ConnectionError): string {
  switch (error) {
    case 'GUEST':
      return '디스코드 로그인 후 연동할 수 있어요'
    case 'INVALID':
      return '키 정보를 확인할 수 없어요 · API Key·Secret·Passphrase를 다시 확인해 주세요'
    case 'READ_ONLY':
      return 'Read 권한만 있는 API 키만 연동할 수 있어요'
    case 'NOT_CONNECTED':
      return '블로핀 연동이 해제돼 있어요 · 다시 연동해 주세요'
    case 'MISSING':
      return '연동 기능을 준비 중이에요 · 잠시 뒤 다시 시도해 주세요'
    default:
      return '연동 저장에 실패했어요 · 잠시 뒤 다시 시도해 주세요'
  }
}

/** 동기화 에러 코드 → 잔고 카드 한 줄 문구. */
export function syncErrorMessage(error: ConnectionError): string {
  switch (error) {
    case 'GUEST':
      return '디스코드 로그인 후 잔고를 볼 수 있어요'
    case 'NOT_CONNECTED':
      return '블로핀 연동이 해제됐어요'
    case 'MISSING':
      return '블로핀 동기화 서버를 준비 중이에요'
    case 'INVALID':
    case 'READ_ONLY':
      return '블로핀 API 키를 다시 확인해 주세요'
    default:
      return '블로핀 잔고를 불러오지 못했어요 · 잠시 뒤 다시 시도해 주세요'
  }
}
