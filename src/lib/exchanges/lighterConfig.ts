/**
 * Groon v0.15.0 — Lighter Perp DEX 빌더(파트너 어트리뷰션) 설정 · 킬스위치.
 *
 * docs.lighter.xyz 기준 (2026-12-22 확인):
 *  · REST  mainnet https://mainnet.zklighter.elliot.ai (L2 chainId 304)
 *          testnet https://api.testnet.lighter.xyz (L2 chainId 300 · L1 Sepolia 11155111)
 *  · 빌더 수수료 단위: fee = trade_quote_value × fee_value / 1e6
 *      100 = 1 bp = 0.01%  →  0.03% = 3 bps = 300
 *  · Plus 계정 (Lighter Core): Maker 0.004% (40 ticks) · Taker 0.01% (100 ticks)
 *    Standard (기본): 일반 주문 Maker/Taker 0% — 단, 비영구(빌더) 수수료 > 0 은 Plus/Advanced 만 허용
 *    Advanced (구 Premium): Maker 0.004% · Taker 0.028% (스테이킹 할인 별도)
 *  · ApproveIntegrator: 다른 L1 주소이고 수수료 > 0 이면 L1 서명 + L2 확인 필요.
 *    수수료 0(추적 전용)·취소는 L2 서명만. approval_expiry 는 Unix ms (최대 2^48-1).
 *  · changeAccountTier: Authorization 헤더의 API 키 기반 Auth Token(L2) 필요 — 실측 없음 401 code 20013 "invalid auth".
 *    업그레이드(Standard→Plus)는 즉시 가능, 다운그레이드만 24시간 1회 제한.
 *
 * 안전 원칙:
 *  · 기본값은 잠금이다 — tradingEnabled=false · network='testnet' · integratorAccountIndex=null.
 *  · 없는 integrator_account_index 를 지어내지 않는다. 미설정이면 실주문·승인 모두 잠긴다.
 *  · Vite 클라이언트에는 VITE_ 접두사 환경변수만 노출된다:
 *      VITE_LIGHTER_TRADING_ENABLED=true|false      (킬스위치 · 기본 false)
 *      VITE_LIGHTER_NETWORK=testnet|mainnet         (기본 testnet — 오타·누락 시 testnet)
 *      VITE_LIGHTER_INTEGRATOR_ACCOUNT_INDEX=<번호>  (본인 Lighter 계정 인덱스 · 기본 미설정)
 *      VITE_LIGHTER_BUILDER_FEE_BPS=3               (0.03% = 3 bps = 300 · 최대 10 bps)
 *      VITE_LIGHTER_APPROVAL_DAYS=90                (선택)
 *      VITE_LIGHTER_MAX_SLIPPAGE_BPS=100            (선택 · 1%)
 */

export type LighterNetwork = 'testnet' | 'mainnet'
export type LighterTier = 'standard' | 'plus' | 'advanced'

export interface LighterEndpointProfile {
  network: LighterNetwork
  label: string
  restBase: string
  wsBase: string
  /** L2 서명 chainId — 환경과 반드시 일치해야 한다 (304 mainnet · 300 testnet). */
  chainId: number
  /** L1 체인 (mainnet Ethereum 1 · testnet Sepolia 11155111). */
  l1ChainId: number
  appUrl: string
}

export const LIGHTER_ENDPOINTS: Record<LighterNetwork, LighterEndpointProfile> = {
  mainnet: {
    network: 'mainnet',
    label: 'Lighter Mainnet',
    restBase: 'https://mainnet.zklighter.elliot.ai',
    wsBase: 'wss://mainnet.zklighter.elliot.ai/stream',
    chainId: 304,
    l1ChainId: 1,
    appUrl: 'https://app.lighter.xyz',
  },
  testnet: {
    network: 'testnet',
    label: 'Lighter Testnet',
    restBase: 'https://api.testnet.lighter.xyz',
    wsBase: 'wss://api.testnet.lighter.xyz/stream',
    chainId: 300,
    l1ChainId: 11155111,
    appUrl: 'https://testnet.app.lighter.xyz',
  },
}

/** 빌더 수수료 기본값 0.03% = 3 bps = fee_value 300 / 1e6. */
export const LIGHTER_BUILDER_FEE_BPS_DEFAULT = 3
/** mainnet systemConfig `max_integrator_perps_taker_fee` = 1000 (10 bps = 0.1%). */
export const LIGHTER_BUILDER_FEE_BPS_MAX = 10
export const LIGHTER_FEE_VALUE_DENOMINATOR = 1_000_000
export const LIGHTER_BPS_TO_FEE_VALUE = 100
export const LIGHTER_FEE_TICK_MAX = 1000
export const LIGHTER_MAX_ACCOUNT_INDEX = 281_474_976_710_655 // 2^48 - 1
export const LIGHTER_MAX_TIMESTAMP = 281_474_976_710_655 // 2^48 - 1 (approval_expiry 최대)
export const LIGHTER_MAX_APPROVED_INTEGRATORS = 4
export const LIGHTER_APPROVAL_DAYS_DEFAULT = 90
export const LIGHTER_APPROVAL_DAYS_MIN = 1
export const LIGHTER_APPROVAL_DAYS_MAX = 3650
export const LIGHTER_MAX_SLIPPAGE_BPS_DEFAULT = 100 // 1.00%
export const LIGHTER_MAX_SLIPPAGE_BPS_CAP = 500 // 안전 상한 5%

/** Lighter Core 계정 티어별 요율 (docs.lighter.xyz/trading/trading-fees · account-types). */
export const LIGHTER_TIER_RATES: Record<LighterTier, { maker: number; taker: number; label: string; note: string }> = {
  standard: {
    maker: 0,
    taker: 0,
    label: 'Standard',
    note: '기본 · 일반 주문 0% / 0% (TWAP·RFQ 0.01%) · 빌더 수수료 붙는 주문 불가',
  },
  plus: {
    maker: 0.00004,
    taker: 0.0001,
    label: 'Plus',
    note: '메이커 0.004% · 테이커 0.01% · 빌더 수수료 사용 가능',
  },
  advanced: {
    maker: 0.00004,
    taker: 0.00028,
    label: 'Advanced',
    note: '메이커 0.004% · 테이커 0.028% (LIT 스테이킹 할인 별도)',
  },
}

export interface LighterConfig {
  /** 킬스위치 — false 면 승인·주문 버튼 모두 잠김. */
  enabled: boolean
  network: LighterNetwork
  /** 내(운영자) Lighter 계정 인덱스 = 빌더 수수료가 쌓이는 계정. 미설정 null. */
  integratorAccountIndex: number | null
  builderFeeBps: number
  /** Lighter API에 넣는 fee_value (0.03% → 300). */
  builderFeeValue: number
  approvalDays: number
  maxSlippageBps: number
  configErrors: string[]
}

export type LighterEnvRecord = Record<string, unknown>

export function readLighterEnv(): LighterEnvRecord {
  const env = ((import.meta as unknown as { env?: Record<string, unknown> }).env ?? {}) as Record<string, unknown>
  return {
    VITE_LIGHTER_TRADING_ENABLED: env.VITE_LIGHTER_TRADING_ENABLED,
    VITE_LIGHTER_NETWORK: env.VITE_LIGHTER_NETWORK,
    VITE_LIGHTER_INTEGRATOR_ACCOUNT_INDEX: env.VITE_LIGHTER_INTEGRATOR_ACCOUNT_INDEX,
    VITE_LIGHTER_BUILDER_FEE_BPS: env.VITE_LIGHTER_BUILDER_FEE_BPS,
    VITE_LIGHTER_APPROVAL_DAYS: env.VITE_LIGHTER_APPROVAL_DAYS,
    VITE_LIGHTER_MAX_SLIPPAGE_BPS: env.VITE_LIGHTER_MAX_SLIPPAGE_BPS,
  }
}

/** 0.03% → 300 (fee_value / 1e6). */
export function bpsToFeeValue(bps: number): number {
  return Math.round(bps * LIGHTER_BPS_TO_FEE_VALUE)
}

/** 300 → 3 bps. */
export function feeValueToBps(feeValue: number): number {
  return feeValue / LIGHTER_BPS_TO_FEE_VALUE
}

/** 300 → 0.03 (%). */
export function feeValueToPercent(feeValue: number): number {
  return (feeValue / LIGHTER_FEE_VALUE_DENOMINATOR) * 100
}

/** 300 → "0.03%" · 40 → "0.004%" · 100 → "0.01%". */
export function formatFeePercent(feeValue: number): string {
  const percent = feeValueToPercent(feeValue)
  if (!Number.isFinite(percent)) return '—'
  const rounded = Number(percent.toFixed(4))
  return `${rounded}%`
}

/** 표시용 비율 (300 → 0.0003). */
export function feeValueToRate(feeValue: number): number {
  return feeValue / LIGHTER_FEE_VALUE_DENOMINATOR
}

export function parseLighterNetwork(value: unknown): { network: LighterNetwork; error?: string } {
  if (value === undefined || value === null || String(value).trim() === '') return { network: 'testnet' }
  const normalized = String(value).trim().toLowerCase()
  if (normalized === 'mainnet') return { network: 'mainnet' }
  if (normalized === 'testnet') return { network: 'testnet' }
  // 알 수 없는 값은 fail-safe: 테스트넷으로 내리고 설정 오류를 남긴다.
  return { network: 'testnet', error: 'VITE_LIGHTER_NETWORK는 testnet 또는 mainnet 이어야 해요 (임시값 testnet)' }
}

export function parseIntegratorIndex(value: unknown): { index: number | null; error?: string } {
  if (value === undefined || value === null) return { index: null }
  const text = String(value).trim()
  if (text === '') return { index: null }
  if (!/^\d+$/.test(text)) return { index: null, error: 'VITE_LIGHTER_INTEGRATOR_ACCOUNT_INDEX는 0이 아닌 정수여야 해요' }
  const parsed = Number(text)
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > LIGHTER_MAX_ACCOUNT_INDEX) {
    return { index: null, error: 'VITE_LIGHTER_INTEGRATOR_ACCOUNT_INDEX 범위가 올바르지 않아요' }
  }
  return { index: parsed }
}

export function parseBuilderFeeBps(value: unknown): { bps: number; feeValue: number; error?: string } {
  if (value === undefined || value === null || String(value).trim() === '') {
    const bps = LIGHTER_BUILDER_FEE_BPS_DEFAULT
    return { bps, feeValue: bpsToFeeValue(bps) }
  }
  const numeric = Number(String(value).trim())
  if (!Number.isFinite(numeric) || numeric < 0) {
    return { bps: 0, feeValue: 0, error: 'VITE_LIGHTER_BUILDER_FEE_BPS는 0 이상의 숫자여야 해요' }
  }
  const feeValue = Math.round(numeric * LIGHTER_BPS_TO_FEE_VALUE)
  if (Math.abs(numeric * LIGHTER_BPS_TO_FEE_VALUE - feeValue) > 1e-9) {
    return { bps: 0, feeValue: 0, error: 'VITE_LIGHTER_BUILDER_FEE_BPS는 0.0001% 단위까지만 설정할 수 있어요' }
  }
  if (feeValue > LIGHTER_FEE_TICK_MAX || numeric > LIGHTER_BUILDER_FEE_BPS_MAX) {
    return { bps: 0, feeValue: 0, error: `빌더 수수료는 최대 ${LIGHTER_BUILDER_FEE_BPS_MAX} bps (0.1%)까지만 설정할 수 있어요` }
  }
  return { bps: numeric, feeValue }
}

export function parseBoundedInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  name: string,
): { value: number; error?: string } {
  if (value === undefined || value === null || String(value).trim() === '') return { value: fallback }
  const numeric = Number(String(value).trim())
  if (!Number.isInteger(numeric) || numeric < min || numeric > max) {
    return { value: fallback, error: `${name}은(는) ${min}~${max} 사이의 정수여야 해요` }
  }
  return { value: numeric }
}

/**
 * 환경값을 안전하게 해석한다. 잘못된 값은 잠금 방향으로 떨어진다.
 * (잘못된 수수료 → 0 + configError → 게이트 잠김)
 */
export function parseLighterConfig(env: LighterEnvRecord): LighterConfig {
  const errors: string[] = []
  const rawEnabled = env.VITE_LIGHTER_TRADING_ENABLED
  const enabled = rawEnabled === true || String(rawEnabled ?? '').trim().toLowerCase() === 'true'

  const net = parseLighterNetwork(env.VITE_LIGHTER_NETWORK)
  if (net.error) errors.push(net.error)

  const integrator = parseIntegratorIndex(env.VITE_LIGHTER_INTEGRATOR_ACCOUNT_INDEX)
  if (integrator.error) errors.push(integrator.error)

  const fee = parseBuilderFeeBps(env.VITE_LIGHTER_BUILDER_FEE_BPS)
  if (fee.error) errors.push(fee.error)

  const days = parseBoundedInt(
    env.VITE_LIGHTER_APPROVAL_DAYS,
    LIGHTER_APPROVAL_DAYS_DEFAULT,
    LIGHTER_APPROVAL_DAYS_MIN,
    LIGHTER_APPROVAL_DAYS_MAX,
    'VITE_LIGHTER_APPROVAL_DAYS',
  )
  if (days.error) errors.push(days.error)

  const slip = parseBoundedInt(
    env.VITE_LIGHTER_MAX_SLIPPAGE_BPS,
    LIGHTER_MAX_SLIPPAGE_BPS_DEFAULT,
    1,
    LIGHTER_MAX_SLIPPAGE_BPS_CAP,
    'VITE_LIGHTER_MAX_SLIPPAGE_BPS',
  )
  if (slip.error) errors.push(slip.error)

  return {
    enabled,
    network: net.network,
    integratorAccountIndex: integrator.index,
    builderFeeBps: fee.bps,
    builderFeeValue: fee.feeValue,
    approvalDays: days.value,
    maxSlippageBps: slip.value,
    configErrors: errors,
  }
}

export function resolveLighterConfig(env: LighterEnvRecord = readLighterEnv()): LighterConfig {
  return parseLighterConfig(env)
}

export function lighterEndpoint(network: LighterNetwork): LighterEndpointProfile {
  return LIGHTER_ENDPOINTS[network]
}

export type LighterLockCode =
  | 'KILL_SWITCH_OFF'
  | 'CONFIG_INVALID'
  | 'INTEGRATOR_INDEX_MISSING'
  | 'SYSTEM_CAP_UNKNOWN'
  | 'FEE_OVER_SYSTEM_CAP'
  | 'TIER_NOT_VERIFIED'
  | 'TIER_REQUIRES_PLUS'
  | 'SIGNER_NOT_CONNECTED'

export interface LighterLock {
  code: LighterLockCode
  message: string
}

export interface LighterGateContext {
  /** 라이브 systemConfig 의 max_integrator_perps_taker_fee (mainnet 1000 · testnet 10). */
  systemMaxFeeValue?: number | null
  /** accountLimits 로 확인한 계정 티어. 모르면 null. */
  tier?: LighterTier | null
  /** 서명 엔진(WASM signer)이 연결돼 실제 전송 가능한 상태인가. v0.16.0 부터 ensureLighterSigner() ready 여부를 넣는다. */
  signerConnected?: boolean
}

export interface LighterGate {
  tradingEnabled: boolean
  network: LighterNetwork
  integratorReady: boolean
  systemCapKnown: boolean
  feeWithinSystemCap: boolean
  tierOk: boolean
  /** ApproveIntegrator 요청을 만들 수 있는가. */
  approvalAllowed: boolean
  /** 실제 주문 전송 버튼을 열 수 있는가 (승인 가능 + 티어 OK + 서명 엔진 연결). */
  orderAllowed: boolean
  /** 승인·주문 공통으로 막는 이유 + 티어/서명 이유를 모두 담는다. */
  locks: LighterLock[]
  /** 킬스위치·빌더 계정·수수료 한도(실행 전제조건)만 추린 잠금. */
  prerequisiteLocks: LighterLock[]
}

export function evaluateLighterGate(config: LighterConfig, ctx: LighterGateContext = {}): LighterGate {
  const prerequisiteLocks: LighterLock[] = []
  if (!config.enabled) {
    prerequisiteLocks.push({
      code: 'KILL_SWITCH_OFF',
      message: '킬스위치 LIGHTER_TRADING_ENABLED가 꺼져 있어요',
    })
  }
  if (config.configErrors.length > 0) {
    prerequisiteLocks.push({ code: 'CONFIG_INVALID', message: config.configErrors.join(' · ') })
  }
  if (config.integratorAccountIndex === null) {
    prerequisiteLocks.push({
      code: 'INTEGRATOR_INDEX_MISSING',
      message: '빌더 계정 인덱스(LIGHTER_INTEGRATOR_ACCOUNT_INDEX)가 설정되지 않았어요',
    })
  }

  const cap = ctx.systemMaxFeeValue
  const systemCapKnown = typeof cap === 'number' && Number.isFinite(cap) && cap >= 0
  let feeWithinSystemCap = false
  if (!systemCapKnown) {
    prerequisiteLocks.push({ code: 'SYSTEM_CAP_UNKNOWN', message: 'Lighter 네트워크 수수료 한도를 확인하는 중이에요' })
  } else {
    feeWithinSystemCap = config.builderFeeValue <= cap && config.builderFeeValue <= LIGHTER_FEE_TICK_MAX
    if (!feeWithinSystemCap) {
      prerequisiteLocks.push({
        code: 'FEE_OVER_SYSTEM_CAP',
        message: `빌더 수수료 ${formatFeePercent(config.builderFeeValue)}가 이 네트워크 최대치(${formatFeePercent(cap)})를 넘어요`,
      })
    }
  }

  const tier = ctx.tier ?? null
  const feeIsZero = config.builderFeeValue === 0
  const tierOk = feeIsZero || tier === 'plus' || tier === 'advanced'

  const tierLocks: LighterLock[] = []
  if (!tierOk) {
    if (tier === null) {
      tierLocks.push({
        code: 'TIER_NOT_VERIFIED',
        message: '계정 티어를 확인하지 못했어요 — Plus/Advanced 확인이 필요해요',
      })
    } else {
      tierLocks.push({
        code: 'TIER_REQUIRES_PLUS',
        message: `Standard 계정은 빌더 수수료(${formatFeePercent(config.builderFeeValue)})를 붙일 수 없어요 — Plus/Advanced 전환이 필요해요`,
      })
    }
  }

  const signerLocks: LighterLock[] = []
  if (ctx.signerConnected !== true) {
    signerLocks.push({
      code: 'SIGNER_NOT_CONNECTED',
      message: '주문 서명기(WASM)가 아직 준비되지 않았어요',
    })
  }

  const approvalAllowed = prerequisiteLocks.length === 0
  const orderAllowed = approvalAllowed && tierOk && signerLocks.length === 0

  return {
    tradingEnabled: config.enabled,
    network: config.network,
    integratorReady: config.integratorAccountIndex !== null,
    systemCapKnown,
    feeWithinSystemCap,
    tierOk,
    approvalAllowed,
    orderAllowed,
    locks: [...prerequisiteLocks, ...tierLocks, ...signerLocks],
    prerequisiteLocks,
  }
}

/** 계정 티어가 비영구 (빌더) 수수료를 붙일 수 있는가 — Standard 는 수수료 0(추적 전용)만 허용. */
export function tierAllowsBuilderFee(tier: LighterTier | null, feeValue: number): boolean {
  if (feeValue === 0) return tier !== null
  return tier === 'plus' || tier === 'advanced'
}

export function normalizeLighterTier(raw: unknown): LighterTier | null {
  const value = String(raw ?? '').trim().toLowerCase()
  if (value === 'standard') return 'standard'
  if (value === 'plus') return 'plus'
  if (value === 'advanced' || value === 'premium' || value.startsWith('premium_') || value.startsWith('advanced_')) {
    return 'advanced'
  }
  return null
}

/** 승인 만료 시각(ms) — 기본 90일 뒤. */
export function approvalExpiryFromNow(nowMs: number, days: number = LIGHTER_APPROVAL_DAYS_DEFAULT): number {
  const expiry = nowMs + Math.round(days * 24 * 3600 * 1000)
  return Math.min(expiry, LIGHTER_MAX_TIMESTAMP)
}
