/**
 * Groon v0.12.0 — BloFin OAuth 브로커(Fast API) 1클릭 연결 어댑터.
 *
 * 공식 문서(docs.blofin.com/broker.html) · 2026-12-22 기준:
 *  · 승인 페이지  GET  https://blofin.com/oauth
 *      response_type=code · client_id · redirect_uri · scope=user:read create:apikey · state · mode=login
 *  · 토큰 교환    POST https://oauth.blofin.com/oauth/token (application/x-www-form-urlencoded)
 *  · 승인 사용자  GET  https://oauth.blofin.com/oauth/userinfo
 *  · API 키 생성  POST https://oauth.blofin.com/oauth/apikey/create  (type=BROKER_API · permissions=['READ'])
 *
 * client_secret · 토큰 교환 · READ 전용 API 키 생성은 전부 `blofin-oauth` Edge Function 안에서만 일어난다.
 * 브라우저는 승인 URL 로 이동하고, 돌아온 `?oauth=blofin&code=...&state=...` 를 서버로 넘겨 연결을 마친다.
 *
 * 승인 전(CLIENT_ID·SECRET 미설정)에는 버튼을 비활성 안내로 두고,
 * 기존 Read-Only API 키 수동 입력 폼이 그대로 동작한다.
 */
import { supabase } from '../supabase'
import { parseExchangeConnection, type ExchangeConnection } from './blofinConnection'

export const BLOFIN_OAUTH_AUTHORIZE_URL = 'https://blofin.com/oauth'
export const BLOFIN_OAUTH_SCOPES = 'user:read create:apikey'
export const BLOFIN_OAUTH_DEFAULT_REDIRECT_URI = 'https://groon-steel.vercel.app/?oauth=blofin'
export const BLOFIN_OAUTH_CALLBACK_PARAM = 'oauth'
export const BLOFIN_OAUTH_CALLBACK_VALUE = 'blofin'
export const BLOFIN_OAUTH_BUTTON_LABEL = '블로핀 1클릭 연결 (OAuth)'
export const BLOFIN_OAUTH_PENDING_MESSAGE =
  'OAuth 브로커 승인 대기 중 — 지금은 Read-Only API 키로 바로 연동할 수 있어요'
export const BLOFIN_OAUTH_READY_NOTE = '블로핀 계정으로 1클릭 승인 — Read 전용 API 키가 자동으로 만들어져요'

export type BloFinOAuthMode = 'login' | 'register'

export interface BloFinAuthorizeParams {
  clientId: string
  redirectUri?: string
  /** 16~32자 CSRF state — 서버(blofin-oauth `start`)가 만든다. */
  state: string
  mode?: BloFinOAuthMode
  /** 어필리에이트 귀속용 referral_code (선택). */
  referralCode?: string
  scopes?: string
}

/** BloFin 계정 승인 페이지 URL 을 만든다(순수 함수 — 테스트용). */
export function buildBloFinAuthorizeUrl(params: BloFinAuthorizeParams): string {
  const query = new URLSearchParams()
  query.set('response_type', 'code')
  query.set('client_id', params.clientId.trim())
  query.set('redirect_uri', (params.redirectUri || BLOFIN_OAUTH_DEFAULT_REDIRECT_URI).trim())
  query.set('scope', (params.scopes || BLOFIN_OAUTH_SCOPES).trim())
  query.set('state', params.state.trim())
  query.set('mode', params.mode === 'register' ? 'register' : 'login')
  if (params.referralCode?.trim()) query.set('referral_code', params.referralCode.trim())
  return `${BLOFIN_OAUTH_AUTHORIZE_URL}?${query.toString()}`
}

/** 빌드 환경변수에 OAuth 클라이언트 ID 가 들어 있으면 1클릭 연결이 활성화된다. */
export function isBloFinOAuthConfigured(clientIdOverride?: string): boolean {
  const raw =
    clientIdOverride !== undefined
      ? clientIdOverride
      : ((import.meta.env.VITE_BLOFIN_OAUTH_CLIENT_ID as string | undefined) ?? '')
  return Boolean(String(raw ?? '').trim())
}

/** 버튼 아래 한 줄 안내 — 승인 전/후. */
export function bloFinOAuthNote(configured: boolean): string {
  return configured ? BLOFIN_OAUTH_READY_NOTE : BLOFIN_OAUTH_PENDING_MESSAGE
}

export interface BloFinOAuthCallback {
  code: string | null
  state: string | null
  error: string | null
  errorDescription: string | null
}

/**
 * BloFin OAuth 리다이렉트(`?oauth=blofin&code=...&state=...` 또는 `?oauth=blofin&error=...`) 파싱.
 * BloFin OAuth 가 아닌 쿼리는 null.
 */
export function parseBloFinOAuthCallback(search: string): BloFinOAuthCallback | null {
  const query = new URLSearchParams(String(search ?? '').replace(/^\?/, ''))
  if (query.get(BLOFIN_OAUTH_CALLBACK_PARAM) !== BLOFIN_OAUTH_CALLBACK_VALUE) return null
  const code = query.get('code')?.trim() || null
  const state = query.get('state')?.trim() || null
  const error = query.get('error')?.trim() || null
  const errorDescription = query.get('error_description')?.trim() || null
  if (!code && !error && !errorDescription) return null
  return { code, state, error, errorDescription }
}

/** 주소창의 BloFin OAuth 쿼리를 읽기만 한다(지우지 않음 — 로그인 세션 복원을 기다릴 수 있게). */
export function peekBloFinOAuthCallback(): BloFinOAuthCallback | null {
  if (typeof window === 'undefined') return null
  return parseBloFinOAuthCallback(window.location.search)
}

/** 주소창에서 BloFin OAuth 쿼리(`oauth · code · state · error · error_description`)를 지운다. */
export function clearBloFinOAuthCallback(): void {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  for (const key of [BLOFIN_OAUTH_CALLBACK_PARAM, 'code', 'state', 'error', 'error_description']) {
    url.searchParams.delete(key)
  }
  const next = `${url.pathname}${url.search ? url.search : ''}${url.hash}`
  window.history.replaceState(null, '', next || '/')
}

export type BloFinOAuthError =
  | 'GUEST'
  | 'OAUTH_PENDING'
  | 'INVALID_STATE'
  | 'STATE_EXPIRED'
  | 'TOKEN_FAILED'
  | 'APIKEY_FAILED'
  | 'USERINFO_FAILED'
  | 'MISSING'
  | 'NETWORK'

function oauthErrorOf(payload: Record<string, unknown> | null | undefined, status: number): BloFinOAuthError {
  if (status === 401) return 'GUEST'
  if (status === 404) return 'MISSING'
  switch (payload?.error) {
    case 'unauthorized':
      return 'GUEST'
    case 'oauth_pending':
      return 'OAUTH_PENDING'
    case 'invalid_state':
    case 'state_mismatch':
    case 'missing_code':
      return 'INVALID_STATE'
    case 'state_expired':
      return 'STATE_EXPIRED'
    case 'token_failed':
      return 'TOKEN_FAILED'
    case 'apikey_failed':
      return 'APIKEY_FAILED'
    case 'userinfo_failed':
      return 'USERINFO_FAILED'
    case 'function_not_found':
      return 'MISSING'
    default:
      return 'NETWORK'
  }
}

/** BloFin OAuth 에러 코드 → 토스트·안내 문구. */
export function bloFinOAuthErrorMessage(error: BloFinOAuthError): string {
  switch (error) {
    case 'GUEST':
      return '디스코드 로그인 후 블로핀 1클릭 연결을 할 수 있어요'
    case 'OAUTH_PENDING':
      return BLOFIN_OAUTH_PENDING_MESSAGE
    case 'INVALID_STATE':
    case 'STATE_EXPIRED':
      return '승인이 만료됐어요 · 블로핀 1클릭 연결을 다시 눌러 주세요'
    case 'TOKEN_FAILED':
      return '블로핀 OAuth 승인을 확인하지 못했어요 · 다시 시도해 주세요'
    case 'APIKEY_FAILED':
      return '블로핀 Read 전용 API 키를 만들지 못했어요 · 잠시 뒤 다시 시도해 주세요'
    case 'USERINFO_FAILED':
      return '블로핀 승인 계정 정보를 읽지 못했어요 · 다시 시도해 주세요'
    case 'MISSING':
      return 'OAuth 연결 서버를 준비 중이에요 · 잠시 뒤 다시 시도해 주세요'
    default:
      return '블로핀 1클릭 연결에 실패했어요 · 잠시 뒤 다시 시도해 주세요'
  }
}

/** BloFin 리다이렉트의 error 파라미터(문자열) → 안내 문구. */
export function bloFinOAuthRedirectError(error: string, description?: string | null): string {
  const code = String(error ?? '').toLowerCase()
  if (code === 'access_denied') return '블로핀 OAuth 승인을 취소했어요'
  if (code === 'invalid_client') return 'OAuth 클라이언트 설정을 확인 중이에요 · 잠시 뒤 다시 시도해 주세요'
  const detail = String(description ?? '').replace(/\+/g, ' ').trim()
  return detail || '블로핀 OAuth 승인에 실패했어요 · 다시 시도해 주세요'
}

const BLOFIN_OAUTH_REGION = 'ap-northeast-1'

interface OAuthEdgeResult {
  error: BloFinOAuthError | null
  payload: Record<string, unknown> | null
}

async function invokeBloFinOAuth(body: Record<string, unknown>): Promise<OAuthEdgeResult> {
  if (!supabase) return { error: 'GUEST', payload: null }
  try {
    const baseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim().replace(/\/$/, '') ?? ''
    const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? ''
    const { data: sessionData } = await supabase.auth.getSession()
    const accessToken = sessionData?.session?.access_token
    if (!baseUrl || !accessToken) return { error: 'GUEST', payload: null }
    const res = await fetch(`${baseUrl}/functions/v1/blofin-oauth?forceFunctionRegion=${BLOFIN_OAUTH_REGION}`, {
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
    if (!res.ok) return { error: oauthErrorOf(payload, res.status), payload }
    if (!payload) return { error: 'NETWORK', payload: null }
    if (payload.ok === false) return { error: oauthErrorOf(payload, 400), payload }
    return { error: null, payload }
  } catch {
    return { error: 'NETWORK', payload: null }
  }
}

export interface StartBloFinOAuthResult {
  error: BloFinOAuthError | null
  url?: string
}

/** 1클릭 연결 시작 — 서버가 1회용 state 를 만들고 승인 URL 을 돌려준다. */
export async function startBloFinOAuth(options: { mode?: BloFinOAuthMode } = {}): Promise<StartBloFinOAuthResult> {
  const { error, payload } = await invokeBloFinOAuth({ action: 'start', mode: options.mode === 'register' ? 'register' : 'login' })
  if (error) return { error }
  const url = typeof payload?.url === 'string' ? payload.url.trim() : ''
  if (!url) return { error: 'NETWORK' }
  return { error: null, url }
}

export interface CompleteBloFinOAuthResult {
  error: BloFinOAuthError | null
  uid?: string
  connection?: ExchangeConnection
}

/** 승인 후 돌아온 code·state 를 서버에서 토큰 교환 → READ 전용 API 키 생성 → 암호화 저장. */
export async function completeBloFinOAuth(code: string, state: string): Promise<CompleteBloFinOAuthResult> {
  const { error, payload } = await invokeBloFinOAuth({ action: 'callback', code, state })
  if (error) return { error }
  const connection = parseExchangeConnection(payload?.connection) ?? undefined
  const uid = typeof payload?.uid === 'string' && payload.uid.trim() ? payload.uid.trim() : connection?.uid ?? undefined
  return { error: null, ...(uid ? { uid } : {}), ...(connection ? { connection } : {}) }
}
