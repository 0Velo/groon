/**
 * Groon v0.16.0 — Lighter 입금(UDA · Universal Deposit Address) 안내 어댑터.
 *
 * Lighter 공식 브리지(https://bridge.lighter.xyz/v1/uda · Fun.xyz)는 모든 요청에 `x-api-key` 가 필요하다.
 *  · 그 키(서버 비밀값 `LIGHTER_BRIDGE_API_KEY`)는 **Edge Function `lighter-uda` 안에만** 있다.
 *  · 이 클라이언트 파일은 브리지를 직접 부르지 않는다 — 우리 Supabase Edge Function 만 호출하고,
 *    키가 아직 없으면(`bridge_key_missing`) Lighter 공식 입금 페이지로 안내한다.
 *  · 브라우저 번들에는 LIGHTER_BRIDGE_API_KEY 도, x-api-key 헤더도 없다(테스트로 강제).
 *
 * 공식 문서(2026-12-22 확인 · docs.lighter.xyz/developers/integration-guides/deposits-transfers-and-withdrawals):
 *  · 지원 체인: Ethereum · Arbitrum · Base · Optimism · Polygon · BNB · HyperEVM · Monad · Robinhood · Solana · Tron · Bitcoin
 *  · 입금 자산은 Lighter 계정에서 USDC(또는 ETH)로 자동 스왑·브리지돼 적립된다.
 *  · 첫 입금이 Lighter 계정을 자동 생성한다(account_index 발급).
 *  · 최소 금액: 신규 $5 (Ethereum·EVM·Solana·Tron) · Bitcoin $10 / 기존 $3 (EVM·Solana) · Tron $5 · BTC $10
 */

import { lighterEndpoint, type LighterNetwork } from './lighterConfig'

export const LIGHTER_UDA_FUNCTION = 'lighter-uda'
export const LIGHTER_UDA_FUNCTION_REGION = 'ap-northeast-1'

export type LighterDepositChainId = 'tron' | 'solana' | 'evm' | 'bitcoin'

export interface LighterDepositGuide {
  id: LighterDepositChainId
  chain: string
  assets: string[]
  /** 신규 계정 최소 입금액 (USD). */
  minNewUsd: number
  /** 기존 계정 최소 입금액 (USD). */
  minExistingUsd: number
  /** UDA 응답에서 이 체인의 입금 주소가 담긴 필드. */
  udaField: 'tronAddr' | 'solanaAddr' | 'depositAddr' | 'btcAddrSegwit'
}

/** 공식 문서 입금 최소 금액 표 (docs.lighter.xyz). */
export const LIGHTER_DEPOSIT_GUIDES: readonly LighterDepositGuide[] = [
  { id: 'tron', chain: 'Tron', assets: ['USDT'], minNewUsd: 5, minExistingUsd: 5, udaField: 'tronAddr' },
  { id: 'solana', chain: 'Solana', assets: ['SOL', 'USDT', 'USDC'], minNewUsd: 5, minExistingUsd: 3, udaField: 'solanaAddr' },
  { id: 'evm', chain: 'Arbitrum 등 EVM', assets: ['USDC', 'USDT', 'ETH'], minNewUsd: 5, minExistingUsd: 3, udaField: 'depositAddr' },
  { id: 'bitcoin', chain: 'Bitcoin', assets: ['BTC'], minNewUsd: 10, minExistingUsd: 10, udaField: 'btcAddrSegwit' },
]

/** 공식 Lighter 앱(입금 페이지) — 테스트넷은 테스트넷 앱. */
export function lighterDepositPageUrl(network: LighterNetwork): string {
  return lighterEndpoint(network).appUrl
}

export interface LighterUdaAddresses {
  blocked: boolean
  /** EVM 체인 공통 입금 주소. */
  depositAddr: string | null
  solanaAddr: string | null
  tronAddr: string | null
  btcAddrSegwit: string | null
  /** 적립 대상 Lighter 계정 인덱스(있으면). */
  accountIndex: string | null
}

export function parseLighterUda(raw: unknown): LighterUdaAddresses | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
  const blocked = obj.blocked === true
  const pick = (value: unknown): string | null => (blocked ? null : str(value))
  return {
    blocked,
    depositAddr: pick(obj.depositAddr),
    solanaAddr: pick(obj.solanaAddr),
    tronAddr: pick(obj.tronAddr),
    btcAddrSegwit: pick(obj.btcAddrSegwit),
    accountIndex: str(obj.accountIndex) ?? (obj.resolved && typeof obj.resolved === 'object' ? str((obj.resolved as Record<string, unknown>).recipientAddr) : null),
  }
}

export type LighterUdaResult =
  | { status: 'ok'; uda: LighterUdaAddresses }
  | { status: 'unavailable'; reason: 'not_configured' | 'bridge_key_missing' | 'function_not_found' }
  | { status: 'error'; message: string }

const UNAVAILABLE_MESSAGE: Record<Extract<LighterUdaResult, { status: 'unavailable' }>['reason'], string> = {
  not_configured: '입금 주소 발급 서버가 아직 연결되지 않았어요 — Lighter에서 입금하기로 안내할게요',
  bridge_key_missing: '그룬 서버에 Lighter 브리지 키(LIGHTER_BRIDGE_API_KEY)가 아직 없어요 — Lighter에서 입금하기로 안내할게요',
  function_not_found: '입금 주소 발급 함수(lighter-uda)가 아직 배포되지 않았어요 — Lighter에서 입금하기로 안내할게요',
}

export function lighterUdaMessage(result: LighterUdaResult): string {
  if (result.status === 'unavailable') return UNAVAILABLE_MESSAGE[result.reason]
  if (result.status === 'error') return result.message
  return ''
}

export interface FetchLighterUdaParams {
  walletAddress: string
  network: LighterNetwork
  accountIndex?: number | null
  market?: 'perps' | 'spot'
  asset?: 'USDC' | 'ETH'
  fetchImpl?: typeof fetch
  timeoutMs?: number
  /** 테스트·대체 환경용 — 기본은 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. */
  supabaseUrl?: string
  supabaseAnonKey?: string
}

/**
 * 우리 Edge Function `lighter-uda` 호출 — 브라우저는 여기까지만 안다.
 * (anon key + 선택적 유저 JWT. x-api-key 는 서버 함수가 붙인다.)
 */
export async function fetchLighterUda(params: FetchLighterUdaParams): Promise<LighterUdaResult> {
  if (!/^0x[a-fA-F0-9]{40}$/.test(params.walletAddress.trim())) {
    return { status: 'error', message: 'EVM 지갑 주소가 올바르지 않아요' }
  }
  const env = ((import.meta as unknown as { env?: Record<string, unknown> }).env ?? {}) as Record<string, unknown>
  const baseUrl = String(params.supabaseUrl ?? env.VITE_SUPABASE_URL ?? '').trim().replace(/\/$/, '')
  const anonKey = String(params.supabaseAnonKey ?? env.VITE_SUPABASE_ANON_KEY ?? '').trim()
  if (!baseUrl || !anonKey) return { status: 'unavailable', reason: 'not_configured' }

  const fetchImpl = params.fetchImpl ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 15_000)
  try {
    const response = await fetchImpl(`${baseUrl}/functions/v1/${LIGHTER_UDA_FUNCTION}?forceFunctionRegion=${LIGHTER_UDA_FUNCTION_REGION}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      body: JSON.stringify({
        walletAddress: params.walletAddress.trim(),
        market: params.market ?? 'perps',
        asset: params.asset ?? 'USDC',
        ...(params.accountIndex && params.accountIndex > 0 ? { accountIndex: params.accountIndex } : {}),
      }),
      signal: controller.signal,
    })
    let payload: Record<string, unknown> | null = null
    try {
      const parsed = (await response.json()) as unknown
      payload = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
    } catch {
      payload = null
    }
    const errorCode = typeof payload?.error === 'string' ? payload.error : ''
    if (response.status === 404 || errorCode === 'function_not_found') {
      return { status: 'unavailable', reason: 'function_not_found' }
    }
    if (errorCode === 'bridge_key_missing' || errorCode === 'server_config') {
      return { status: 'unavailable', reason: 'bridge_key_missing' }
    }
    if (!response.ok || !payload) {
      const message =
        errorCode === 'rate_limited'
          ? '요청이 너무 잦아요 — 잠시 뒤 다시 시도해 주세요'
          : errorCode === 'bridge_forbidden'
            ? '브리지 키 권한이 없어요 — Lighter에서 입금하기를 이용해 주세요'
            : errorCode === 'bridge_unreachable' || errorCode === 'bridge_error'
              ? 'Lighter 브리지가 잠시 응답하지 않아요 — 잠시 뒤 다시 시도해 주세요'
              : '입금 주소를 만들지 못했어요 — Lighter에서 입금하기를 이용해 주세요'
      return { status: 'error', message }
    }
    if (payload.ok !== true) return { status: 'error', message: '입금 주소를 만들지 못했어요' }
    const uda = parseLighterUda(payload.uda)
    if (!uda) return { status: 'error', message: '입금 주소 응답을 해석하지 못했어요' }
    return { status: 'ok', uda }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return { status: 'error', message: '입금 주소 요청이 느려요 — 잠시 뒤 다시 시도해 주세요' }
    }
    return { status: 'error', message: '입금 주소 서버에 연결하지 못했어요 — Lighter에서 입금하기를 이용해 주세요' }
  } finally {
    clearTimeout(timer)
  }
}
