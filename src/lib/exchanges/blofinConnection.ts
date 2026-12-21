/**
 * BloFin Read-Only API 연동 상태 — 마스킹 라벨·검증·RPC 래퍼 (v0.10.1).
 *
 * 서버는 API Key/Secret/Passphrase 원문을 저장하지 않고 마스킹 라벨·지문만 남긴다.
 * (v101_blofin_exchange.sql — save/list/disconnect_exchange_connection)
 */
import { supabase } from '../supabase'

export type ExchangeConnectionState = 'unlinked' | 'connected' | 'disconnected'

export interface ExchangeConnection {
  exchange: string
  status: 'connected' | 'disconnected' | 'error'
  keyLabel: string | null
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

export function connectionStatusLabel(connection: ExchangeConnection | null | undefined): string {
  return CONNECTION_STATUS_LABEL[connectionStateOf(connection)]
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
  return {
    exchange,
    status,
    keyLabel: typeof label === 'string' && label.trim() ? label.trim() : null,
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

interface PostgresLikeError {
  code?: string
  message?: string
}

function isMissingSchema(error: PostgresLikeError | null | undefined): boolean {
  if (!error) return false
  const code = error.code ?? ''
  const message = error.message ?? ''
  if (code === '42P01' || code === 'PGRST205' || code === '42883' || code === 'PGRST202') return true
  return /does not exist|schema cache|could not find the table|could not find the function/i.test(message)
}

export type ConnectionError = 'GUEST' | 'INVALID' | 'MISSING' | 'NETWORK'

function rpcErrorOf(body: Record<string, unknown> | null | undefined): ConnectionError | null {
  switch (body?.error) {
    case 'not_logged_in':
      return 'GUEST'
    case 'bad_exchange':
    case 'bad_key':
    case 'bad_secret':
    case 'bad_passphrase':
      return 'INVALID'
    default:
      return null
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

/** BloFin 연동 저장 — RPC 가 마스킹 라벨·지문만 저장하고 연결 상태를 돌려준다. */
export async function saveBloFinConnection(input: {
  apiKey: string
  secretKey: string
  passphrase: string
}): Promise<SaveConnectionResult> {
  const check = validateBloFinCredentials(input)
  if (!check.ok) return { error: 'INVALID' }
  if (!supabase) return { error: 'GUEST' }
  try {
    const { data, error } = await supabase.rpc('save_exchange_connection', {
      p_exchange: 'blofin',
      p_api_key: input.apiKey.trim(),
      p_secret_key: input.secretKey.trim(),
      p_passphrase: input.passphrase,
    })
    if (error) return { error: isMissingSchema(error) ? 'MISSING' : 'NETWORK' }
    const body = (data ?? null) as Record<string, unknown> | null
    if (!body?.ok) return { error: rpcErrorOf(body) ?? 'NETWORK' }
    return { error: null, connection: parseExchangeConnection(body.connection) ?? undefined }
  } catch {
    return { error: 'NETWORK' }
  }
}

export interface DisconnectResult {
  error: ConnectionError | null
  connection?: ExchangeConnection | null
}

/** BloFin 연동 해제 — 키 라벨을 지우고 상태를 '해제'로 바꾼다. */
export async function disconnectBloFinConnection(): Promise<DisconnectResult> {
  if (!supabase) return { error: 'GUEST' }
  try {
    const { data, error } = await supabase.rpc('disconnect_exchange_connection', { p_exchange: 'blofin' })
    if (error) return { error: isMissingSchema(error) ? 'MISSING' : 'NETWORK' }
    const body = (data ?? null) as Record<string, unknown> | null
    if (!body?.ok) return { error: rpcErrorOf(body) ?? 'NETWORK' }
    return { error: null, connection: parseExchangeConnection(body.connection) ?? null }
  } catch {
    return { error: 'NETWORK' }
  }
}

/** 에러 코드 → 토스트 문구. */
export function connectionErrorMessage(error: ConnectionError): string {
  switch (error) {
    case 'GUEST':
      return '디스코드 로그인 후 연동할 수 있어요'
    case 'INVALID':
      return '키 형식을 다시 확인해 주세요'
    case 'MISSING':
      return '연동 기능을 준비 중이에요 · 잠시 뒤 다시 시도해 주세요'
    default:
      return '연동 저장에 실패했어요 · 잠시 뒤 다시 시도해 주세요'
  }
}
