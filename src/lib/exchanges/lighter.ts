/**
 * Groon v0.15.0 — Lighter Perp DEX 어댑터 (읽기 전용 조회 + 빌더 요청/검증 빌더).
 *
 * 이 파일은 실자금·실계정 개인키를 다루지 않는다.
 *  · 읽기: account · accountsByL1Address · orderBookDetails · orderBookOrders · trades · systemConfig · feeTiers
 *          (accountLimits 만 API 키 기반 Auth Token 이 필요 — 사용자가 읽기 전용 토큰을 넣었을 때만 조회)
 *  · 쓰기 없음: changeAccountTier / sendTx 는 호출하지 않는다.
 *  · 승인(ApproveIntegrator)·주문(CreateOrder)은 "요청 페이로드 빌더 + 안전 검증"만 제공한다.
 *    실제 서명(WASM signer)은 번들 용량(공식 lighter-ts-sdk 1.1.0 unpacked 45.7MB · wasm 약 14MB)과
 *    API 키 등록(L1 서명) 흐름이 필요해 v0.15.0에서는 연결하지 않는다 — 킬스위치 기본 OFF · 서명 엔진 미연결.
 *
 * 공식 문서(docs.lighter.xyz · 2026-12-22 확인):
 *  · fee = trade_quote_value × fee_value / 1e6 (100 = 1 bp · 0.03% = 3 bps = 300)
 *  · 비영구(빌더) 수수료 > 0 은 Plus/Advanced 계정만 · Standard 는 수수료 0(추적 전용)만
 *  · 비영구 수수료 > 0 + 커스텀 self-trade mode 금지(21159) → self-trade mode (0,0) 강제
 *  · 주문은 IOC 지정가: price = 최악 허용 가격, orderExpiry 0, timeInForce 0
 *  · ApproveIntegrator txType 45 · CreateOrder txType 14
 */

import {
  LIGHTER_FEE_TICK_MAX,
  LIGHTER_MAX_ACCOUNT_INDEX,
  LIGHTER_MAX_APPROVED_INTEGRATORS,
  LIGHTER_MAX_TIMESTAMP,
  LIGHTER_TIER_RATES,
  feeValueToRate,
  lighterEndpoint,
  normalizeLighterTier,
  type LighterConfig,
  type LighterGate,
  type LighterNetwork,
  type LighterTier,
} from './lighterConfig'

/* ------------------------------------------------------------ 상수 */

export const LIGHTER_TX_TYPE_CREATE_ORDER = 14
export const LIGHTER_TX_TYPE_APPROVE_INTEGRATOR = 45

/** L2 속성 키 (lighter-go types/txtypes/tx_attributes.go). */
export const LIGHTER_ATTRIBUTE_KEYS = {
  integratorAccountIndex: 1,
  integratorTakerFee: 2,
  integratorMakerFee: 3,
  selfTradeBehaviorMode: 6,
  selfTradeEqualityMode: 7,
} as const

/** self-trade mode (0,0) — 비영구 수수료 > 0 주문에서 유일하게 허용되는 기본값. */
export const LIGHTER_SAFE_SELF_TRADE_MODE = [0, 0] as const

export const LIGHTER_PATHS = {
  account: '/api/v1/account',
  accountsByL1Address: '/api/v1/accountsByL1Address',
  accountLimits: '/api/v1/accountLimits',
  orderBookDetails: '/api/v1/orderBookDetails',
  orderBookOrders: '/api/v1/orderBookOrders',
  trades: '/api/v1/trades',
  systemConfig: '/api/v1/systemConfig',
  feeTiers: '/api/v1/feeTiers',
  nextNonce: '/api/v1/nextNonce',
  changeAccountTier: '/api/v1/changeAccountTier',
  sendTx: '/api/v1/sendTx',
} as const

export const LIGHTER_API_KEY_INDEX_MIN = 0
export const LIGHTER_API_KEY_INDEX_MAX = 254
/** Lighter 앱이 쓰는 예약 슬롯(0~3) — 앱은 4~254 를 쓴다. */
export const LIGHTER_APP_API_KEY_INDEX_MIN = 4

/* ------------------------------------------------------------ 오류 · 유틸 */

export class LighterApiError extends Error {
  code: number
  constructor(message: string, code = 0) {
    super(message)
    this.name = 'LighterApiError'
    this.code = code
  }
}

export function lighterErrorMessage(error: unknown): string {
  if (error instanceof LighterApiError) {
    if (error.code === 20013 || error.code === 401) return 'Lighter 인증 토큰이 올바르지 않거나 만료됐어요'
    if (error.code === 21100) return '이 지갑 주소로 만든 Lighter 계정이 없어요'
    return error.message || 'Lighter 요청을 처리하지 못했어요'
  }
  if (error instanceof Error) {
    if (error.name === 'AbortError') return 'Lighter 응답이 느려요 — 잠시 뒤 다시 시도해 주세요'
    if (/failed to fetch|networkerror|load failed/i.test(error.message)) return 'Lighter 서버에 연결하지 못했어요'
    return error.message
  }
  return '알 수 없는 오류가 났어요'
}

function toNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : fallback
  }
  return fallback
}

export function isEvmAddress(value: unknown): value is string {
  return typeof value === 'string' && /^0x[a-fA-F0-9]{40}$/.test(value.trim())
}

export function shortAddress(address: string): string {
  const trimmed = address.trim()
  if (trimmed.length <= 12) return trimmed
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`
}

export function isValidAccountIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= LIGHTER_MAX_ACCOUNT_INDEX
}

export function isValidApiKeyIndex(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= LIGHTER_API_KEY_INDEX_MIN &&
    value <= LIGHTER_API_KEY_INDEX_MAX
  )
}

/* ------------------------------------------------------------ EIP-1193 지갑 */

export interface Eip1193RequestArgs {
  method: string
  params?: unknown[] | Record<string, unknown>
}

export interface Eip1193Provider {
  request(args: Eip1193RequestArgs): Promise<unknown>
  on?: (event: string, listener: (...args: unknown[]) => void) => void
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void
}

export function getInjectedEvmProvider(): Eip1193Provider | null {
  if (typeof window === 'undefined') return null
  const candidate = (window as unknown as { ethereum?: Eip1193Provider }).ethereum
  return candidate && typeof candidate.request === 'function' ? candidate : null
}

/** EIP-1193 `eth_requestAccounts` — 지갑 연결(서명 없음 · 읽기 전용 주소만). */
export async function connectEvmWallet(provider: Eip1193Provider): Promise<string | null> {
  const accounts = await provider.request({ method: 'eth_requestAccounts' })
  if (!Array.isArray(accounts)) return null
  const first = accounts.find((item): item is string => typeof item === 'string' && isEvmAddress(item))
  return first ?? null
}

/* ------------------------------------------------------------ REST 읽기 전용 */

export interface LighterRequestOptions {
  authToken?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

export async function lighterGetJson<T = Record<string, unknown>>(
  network: LighterNetwork,
  pathWithQuery: string,
  options: LighterRequestOptions = {},
): Promise<T> {
  const fetchImpl = options.fetchImpl ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 12_000)
  try {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (options.authToken) headers.Authorization = options.authToken
    const response = await fetchImpl(`${lighterEndpoint(network).restBase}${pathWithQuery}`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    })
    let payload: Record<string, unknown> | null = null
    try {
      payload = (await response.json()) as Record<string, unknown>
    } catch {
      payload = null
    }
    const apiCode = typeof payload?.code === 'number' ? payload.code : response.status
    if (!response.ok) {
      throw new LighterApiError(
        typeof payload?.message === 'string' && payload.message ? payload.message : `Lighter 요청 실패 (${response.status})`,
        apiCode,
      )
    }
    if (!payload || typeof payload !== 'object') {
      throw new LighterApiError('Lighter 응답을 해석하지 못했어요')
    }
    if (payload.code !== 200) {
      throw new LighterApiError(
        typeof payload.message === 'string' && payload.message ? payload.message : `Lighter 오류 (${String(payload.code)})`,
        typeof payload.code === 'number' ? payload.code : 0,
      )
    }
    return payload as T
  } finally {
    clearTimeout(timer)
  }
}

export interface LighterAccountRef {
  index: number
  l1Address: string
  collateral: number
  availableBalance: number
}

export function parseAccountsByL1Address(raw: Record<string, unknown>): LighterAccountRef[] {
  const list = Array.isArray(raw.sub_accounts)
    ? raw.sub_accounts
    : Array.isArray(raw.accounts)
      ? raw.accounts
      : []
  const out: LighterAccountRef[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const index = toNumber(row.index ?? row.account_index, 0)
    if (!isValidAccountIndex(index)) continue
    out.push({
      index,
      l1Address: typeof row.l1_address === 'string' ? row.l1_address : '',
      collateral: toNumber(row.collateral, 0),
      availableBalance: toNumber(row.available_balance, 0),
    })
  }
  return out.sort((a, b) => a.index - b.index)
}

export async function fetchLighterAccountsByL1(
  network: LighterNetwork,
  l1Address: string,
  options: LighterRequestOptions = {},
): Promise<LighterAccountRef[]> {
  if (!isEvmAddress(l1Address)) throw new LighterApiError('EVM 지갑 주소가 올바르지 않아요')
  const raw = await lighterGetJson<Record<string, unknown>>(
    network,
    `${LIGHTER_PATHS.accountsByL1Address}?l1_address=${encodeURIComponent(l1Address)}`,
    options,
  )
  return parseAccountsByL1Address(raw)
}

export interface LighterPosition {
  marketId: number
  symbol: string
  /** 1 롱 · -1 숏 */
  sign: number
  size: number
  avgEntryPrice: number
  positionValue: number
  unrealizedPnl: number
  liquidationPrice: number
  marginMode: number
  allocatedMargin: number
}

export interface LighterApprovedIntegrator {
  accountIndex: number
  name: string
  maxPerpsTakerFee: number
  maxPerpsMakerFee: number
  maxSpotTakerFee: number
  maxSpotMakerFee: number
  /** Unix ms (문서 기준 · 1e12 미만 값은 초 단위로 보고 ms 로 보정). */
  approvalExpiry: number
}

export interface LighterAccountSnapshot {
  index: number
  l1Address: string
  status: number
  collateral: number
  availableBalance: number
  totalAssetValue: number
  positions: LighterPosition[]
  approvedIntegrators: LighterApprovedIntegrator[]
}

function normalizeExpiryMs(value: unknown): number {
  const raw = toNumber(value, 0)
  if (raw <= 0) return 0
  return raw < 1e12 ? raw * 1000 : raw
}

export function parseLighterAccount(raw: Record<string, unknown>): LighterAccountSnapshot | null {
  const list = Array.isArray(raw.accounts) ? raw.accounts : []
  const first = list.find((item) => item && typeof item === 'object') as Record<string, unknown> | undefined
  if (!first) return null
  const index = toNumber(first.index ?? first.account_index, 0)
  if (!isValidAccountIndex(index)) return null
  const rawPositions = Array.isArray(first.positions) ? first.positions : []
  const positions: LighterPosition[] = []
  for (const item of rawPositions) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const size = toNumber(row.position, 0)
    if (size === 0) continue
    positions.push({
      marketId: toNumber(row.market_id, 0),
      symbol: typeof row.symbol === 'string' ? row.symbol : '',
      sign: toNumber(row.sign, size >= 0 ? 1 : -1),
      size: Math.abs(size),
      avgEntryPrice: toNumber(row.avg_entry_price, 0),
      positionValue: toNumber(row.position_value, 0),
      unrealizedPnl: toNumber(row.unrealized_pnl, 0),
      liquidationPrice: toNumber(row.liquidation_price, 0),
      marginMode: toNumber(row.margin_mode, 0),
      allocatedMargin: toNumber(row.allocated_margin, 0),
    })
  }
  const rawApprovals = Array.isArray(first.approved_integrators) ? first.approved_integrators : []
  const approvedIntegrators: LighterApprovedIntegrator[] = []
  for (const item of rawApprovals) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const accountIndex = toNumber(row.account_index, 0)
    if (!isValidAccountIndex(accountIndex)) continue
    approvedIntegrators.push({
      accountIndex,
      name: typeof row.name === 'string' ? row.name : '',
      maxPerpsTakerFee: toNumber(row.max_perps_taker_fee, 0),
      maxPerpsMakerFee: toNumber(row.max_perps_maker_fee, 0),
      maxSpotTakerFee: toNumber(row.max_spot_taker_fee, 0),
      maxSpotMakerFee: toNumber(row.max_spot_maker_fee, 0),
      approvalExpiry: normalizeExpiryMs(row.approval_expiry),
    })
  }
  return {
    index,
    l1Address: typeof first.l1_address === 'string' ? first.l1_address : '',
    status: toNumber(first.status, 0),
    collateral: toNumber(first.collateral, 0),
    availableBalance: toNumber(first.available_balance, 0),
    totalAssetValue: toNumber(first.total_asset_value ?? first.collateral, 0),
    positions,
    approvedIntegrators,
  }
}

export async function fetchLighterAccount(
  network: LighterNetwork,
  accountIndex: number,
  options: LighterRequestOptions = {},
): Promise<LighterAccountSnapshot | null> {
  if (!isValidAccountIndex(accountIndex)) throw new LighterApiError('Lighter 계정 인덱스가 올바르지 않아요')
  const raw = await lighterGetJson<Record<string, unknown>>(
    network,
    `${LIGHTER_PATHS.account}?by=index&value=${accountIndex}`,
    options,
  )
  return parseLighterAccount(raw)
}

export interface LighterMarket {
  symbol: string
  marketId: number
  status: string
  active: boolean
  minBaseAmount: number
  minQuoteAmount: number
  sizeDecimals: number
  priceDecimals: number
  lastTradePrice: number
  markPrice: number
  indexPrice: number
  defaultInitialMarginFraction: number
  minInitialMarginFraction: number
  maintenanceMarginFraction: number
  takerFee: number
  makerFee: number
}

export function parseLighterMarket(raw: Record<string, unknown>): LighterMarket | null {
  const symbol = typeof raw.symbol === 'string' ? raw.symbol : ''
  const marketId = toNumber(raw.market_id, -1)
  if (!symbol || !Number.isInteger(marketId) || marketId < 0) return null
  const status = typeof raw.status === 'string' ? raw.status : ''
  const markPrice = toNumber(raw.mark_price, 0)
  const lastTradePrice = toNumber(raw.last_trade_price, 0)
  return {
    symbol,
    marketId,
    status,
    active: status === 'active',
    minBaseAmount: toNumber(raw.min_base_amount, 0),
    minQuoteAmount: toNumber(raw.min_quote_amount, 0),
    sizeDecimals: Math.max(0, Math.round(toNumber(raw.size_decimals, 0))),
    priceDecimals: Math.max(0, Math.round(toNumber(raw.price_decimals, 0))),
    lastTradePrice,
    markPrice: markPrice > 0 ? markPrice : lastTradePrice,
    indexPrice: toNumber(raw.index_price, 0),
    defaultInitialMarginFraction: toNumber(raw.default_initial_margin_fraction, 0),
    minInitialMarginFraction: toNumber(raw.min_initial_margin_fraction, 0),
    maintenanceMarginFraction: toNumber(raw.maintenance_margin_fraction, 0),
    takerFee: toNumber(raw.taker_fee, 0),
    makerFee: toNumber(raw.maker_fee, 0),
  }
}

export async function fetchLighterPerpMarkets(
  network: LighterNetwork,
  options: LighterRequestOptions = {},
): Promise<LighterMarket[]> {
  const raw = await lighterGetJson<Record<string, unknown>>(
    network,
    `${LIGHTER_PATHS.orderBookDetails}?filter=perp`,
    options,
  )
  const list = Array.isArray(raw.order_book_details) ? raw.order_book_details : []
  const markets: LighterMarket[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const market = parseLighterMarket(item as Record<string, unknown>)
    if (market && market.active) markets.push(market)
  }
  return markets
}

export interface LighterSystemConfig {
  maxIntegratorPerpsTakerFee: number
  maxIntegratorPerpsMakerFee: number
  maxIntegratorSpotTakerFee: number
  maxIntegratorSpotMakerFee: number
}

export function parseLighterSystemConfig(raw: Record<string, unknown>): LighterSystemConfig {
  return {
    maxIntegratorPerpsTakerFee: toNumber(raw.max_integrator_perps_taker_fee, 0),
    maxIntegratorPerpsMakerFee: toNumber(raw.max_integrator_perps_maker_fee, 0),
    maxIntegratorSpotTakerFee: toNumber(raw.max_integrator_spot_taker_fee, 0),
    maxIntegratorSpotMakerFee: toNumber(raw.max_integrator_spot_maker_fee, 0),
  }
}

export async function fetchLighterSystemConfig(
  network: LighterNetwork,
  options: LighterRequestOptions = {},
): Promise<LighterSystemConfig> {
  const raw = await lighterGetJson<Record<string, unknown>>(network, LIGHTER_PATHS.systemConfig, options)
  return parseLighterSystemConfig(raw)
}

export interface LighterFeeTierRow {
  name: string
  makerFeeTicks: number
  takerFeeTicks: number
  takerLatencyMs: number
}

export function parseLighterFeeTiers(raw: Record<string, unknown>): LighterFeeTierRow[] {
  const list = Array.isArray(raw.user_tiers) ? raw.user_tiers : []
  const out: LighterFeeTierRow[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    if (typeof row.name !== 'string') continue
    out.push({
      name: row.name,
      makerFeeTicks: toNumber(row.maker_fee_ticks, 0),
      takerFeeTicks: toNumber(row.taker_fee_ticks, 0),
      takerLatencyMs: toNumber(row.taker_latency_ms, 0),
    })
  }
  return out
}

export async function fetchLighterFeeTiers(
  network: LighterNetwork,
  options: LighterRequestOptions = {},
): Promise<LighterFeeTierRow[]> {
  const raw = await lighterGetJson<Record<string, unknown>>(
    network,
    `${LIGHTER_PATHS.feeTiers}?filter=perps`,
    options,
  )
  return parseLighterFeeTiers(raw)
}

export interface LighterAccountLimits {
  tier: LighterTier | null
  tierName: string
  currentMakerFeeTick: number
  currentTakerFeeTick: number
  rawTier: string
}

export function parseLighterAccountLimits(raw: Record<string, unknown>): LighterAccountLimits {
  const rawTier = typeof raw.user_tier === 'string' ? raw.user_tier : ''
  const tierName = typeof raw.user_tier_name === 'string' ? raw.user_tier_name : rawTier
  return {
    tier: normalizeLighterTier(rawTier || tierName),
    tierName,
    currentMakerFeeTick: toNumber(raw.current_maker_fee_tick, 0),
    currentTakerFeeTick: toNumber(raw.current_taker_fee_tick, 0),
    rawTier,
  }
}

/**
 * accountLimits — Auth Token 필요 (API 키로 서명한 토큰 · 최대 8시간).
 * 그룬은 개인키를 보관하지 않으므로 사용자가 넣은 읽기 전용 토큰으로만 호출한다.
 */
export async function fetchLighterAccountLimits(
  network: LighterNetwork,
  accountIndex: number,
  authToken: string,
  options: LighterRequestOptions = {},
): Promise<LighterAccountLimits> {
  if (!isValidAccountIndex(accountIndex)) throw new LighterApiError('Lighter 계정 인덱스가 올바르지 않아요')
  const token = authToken.trim()
  if (!token) throw new LighterApiError('읽기 전용 Lighter 토큰을 먼저 입력해 주세요')
  const raw = await lighterGetJson<Record<string, unknown>>(
    network,
    `${LIGHTER_PATHS.accountLimits}?account_index=${accountIndex}`,
    { ...options, authToken: token },
  )
  return parseLighterAccountLimits(raw)
}

export interface LighterTradeFill {
  tradeId: string
  marketId: number
  price: number
  size: number
  usdAmount: number
  askAccountId: number
  bidAccountId: number
  timestampMs: number
  type: string
  integratorFee?: number
  fee?: number
  isTaker?: boolean
}

function parseTimestampMs(value: unknown): number {
  const raw = toNumber(value, 0)
  if (raw <= 0) return 0
  return raw < 1e12 ? raw * 1000 : raw
}

export function parseLighterTrades(raw: Record<string, unknown>, viewerAccountIndex?: number): LighterTradeFill[] {
  const list = Array.isArray(raw.trades) ? raw.trades : []
  const out: LighterTradeFill[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const askAccountId = toNumber(row.ask_account_id, 0)
    const bidAccountId = toNumber(row.bid_account_id, 0)
    out.push({
      tradeId: String(row.trade_id ?? ''),
      marketId: toNumber(row.market_id, 0),
      price: toNumber(row.price, 0),
      size: toNumber(row.size, 0),
      usdAmount: toNumber(row.usd_amount, 0),
      askAccountId,
      bidAccountId,
      timestampMs: parseTimestampMs(row.timestamp),
      type: typeof row.type === 'string' ? row.type : 'trade',
      integratorFee: row.integrator_fee === undefined ? undefined : toNumber(row.integrator_fee, 0),
      fee: row.fee === undefined ? undefined : toNumber(row.fee, 0),
      isTaker:
        viewerAccountIndex === undefined
          ? undefined
          : askAccountId === viewerAccountIndex
            ? toNumber(row.ask_is_taker, 0) === 1
            : bidAccountId === viewerAccountIndex
              ? toNumber(row.bid_is_taker, 0) === 1
              : undefined,
    })
  }
  return out
}

/** 계정 체결(내부 이름 userFills) — 공개 엔드포인트 `/api/v1/trades` (인증 불필요). */
export async function fetchLighterUserFills(
  network: LighterNetwork,
  accountIndex: number,
  limit = 20,
  options: LighterRequestOptions = {},
): Promise<LighterTradeFill[]> {
  if (!isValidAccountIndex(accountIndex)) throw new LighterApiError('Lighter 계정 인덱스가 올바르지 않아요')
  const safeLimit = Math.min(100, Math.max(1, Math.round(limit)))
  const raw = await lighterGetJson<Record<string, unknown>>(
    network,
    `${LIGHTER_PATHS.trades}?account_index=${accountIndex}&sort_by=timestamp&limit=${safeLimit}`,
    options,
  )
  return parseLighterTrades(raw, accountIndex)
}

export interface LighterBookTop {
  bestBid: number | null
  bestAsk: number | null
}

export async function fetchLighterOrderBookTop(
  network: LighterNetwork,
  marketId: number,
  options: LighterRequestOptions = {},
): Promise<LighterBookTop> {
  const raw = await lighterGetJson<Record<string, unknown>>(
    network,
    `${LIGHTER_PATHS.orderBookOrders}?market_id=${marketId}&limit=1`,
    options,
  )
  const bids = Array.isArray(raw.bids) ? raw.bids : []
  const asks = Array.isArray(raw.asks) ? raw.asks : []
  const bestBid = bids[0] && typeof bids[0] === 'object' ? toNumber((bids[0] as Record<string, unknown>).price, 0) : 0
  const bestAsk = asks[0] && typeof asks[0] === 'object' ? toNumber((asks[0] as Record<string, unknown>).price, 0) : 0
  return { bestBid: bestBid > 0 ? bestBid : null, bestAsk: bestAsk > 0 ? bestAsk : null }
}

/* ------------------------------------------------------------ 수수료 · 청산 추정 */

export interface LighterFeeEstimate {
  orderKind: 'taker' | 'maker'
  tier: LighterTier
  notional: number
  lighterFeeRate: number
  lighterFee: number
  builderFeeRate: number
  builderFee: number
  totalFeeRate: number
  totalFee: number
}

/**
 * 예상 수수료.
 *  · 테이커: Lighter Plus 0.01% + 빌더 0.03% = 0.04% (Standard 는 빌더 수수료 불가)
 *  · 메이커: Lighter Plus 0.004% · 빌더 수수료는 테이커 체결분에만 청구(메이커 0%)
 */
export function estimateLighterOrderFees(input: {
  notional: number
  tier: LighterTier
  builderFeeValue: number
  orderKind?: 'taker' | 'maker'
}): LighterFeeEstimate {
  const orderKind = input.orderKind ?? 'taker'
  const rates = LIGHTER_TIER_RATES[input.tier]
  const lighterFeeRate = orderKind === 'taker' ? rates.taker : rates.maker
  const builderFeeRate = orderKind === 'taker' ? feeValueToRate(input.builderFeeValue) : 0
  const notional = Number.isFinite(input.notional) && input.notional > 0 ? input.notional : 0
  const lighterFee = notional * lighterFeeRate
  const builderFee = notional * builderFeeRate
  return {
    orderKind,
    tier: input.tier,
    notional,
    lighterFeeRate,
    lighterFee,
    builderFeeRate,
    builderFee,
    totalFeeRate: lighterFeeRate + builderFeeRate,
    totalFee: lighterFee + builderFee,
  }
}

/**
 * 참고용 청산가 근사 (격리 · 유지증거금률 반영 · 수수료 무시).
 * Lighter orderBookDetails 의 initial/maintenance margin fraction 은 1/10000 단위 (100 = 1%).
 */
export function estimateLiquidationPrice(input: {
  side: 'long' | 'short'
  entryPrice: number
  leverage: number
  maintenanceMarginFraction: number
}): number | null {
  const { side, entryPrice, leverage } = input
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return null
  if (!Number.isFinite(leverage) || leverage <= 0) return null
  const mmr = Math.min(0.5, Math.max(0, input.maintenanceMarginFraction / 10_000))
  const raw = side === 'long' ? entryPrice * (1 - 1 / leverage + mmr) : entryPrice * (1 + 1 / leverage - mmr)
  return raw > 0 ? raw : null
}

export function maxLeverageForMarket(market: LighterMarket): number {
  const fraction = market.minInitialMarginFraction > 0 ? market.minInitialMarginFraction : market.defaultInitialMarginFraction
  if (!Number.isFinite(fraction) || fraction <= 0) return 10
  return Math.min(100, Math.max(1, Math.floor(10_000 / fraction)))
}

/* ------------------------------------------------------------ 주문 검증 */

export interface LighterOrderDraft {
  side: 'long' | 'short'
  size: string
  price: string
  leverage: number
}

export interface LighterValidationIssue {
  code: string
  message: string
}

export interface LighterOrderValidationContext {
  config: LighterConfig
  gate: LighterGate
  market: LighterMarket
  tier: LighterTier | null
  approvedIntegrators: LighterApprovedIntegrator[]
  /** 슬리피지 비교 기준가 — 롱은 최우선 매도호가, 숏은 최우선 매수호가 (없으면 마크가). */
  referencePrice: number | null
  now: number
}

export interface LighterOrderValidationResult {
  ok: boolean
  issues: LighterValidationIssue[]
  sizeInt: number | null
  priceInt: number | null
  notional: number | null
  margin: number | null
  fees: LighterFeeEstimate | null
  liquidationPrice: number | null
  maxLeverage: number
  slippageBps: number | null
}

export function countDecimals(value: string | number): number | null {
  const text = typeof value === 'number' ? String(value) : value.trim()
  if (!/^\d+(\.\d+)?$/.test(text)) return null
  const dot = text.indexOf('.')
  if (dot === -1) return 0
  return text.slice(dot + 1).replace(/0+$/, '').length
}

export function scaleToInt(value: string | number, decimals: number): number | null {
  const numeric = typeof value === 'number' ? value : Number(String(value).trim())
  if (!Number.isFinite(numeric) || numeric <= 0) return null
  const factor = 10 ** decimals
  const scaled = numeric * factor
  const rounded = Math.round(scaled)
  if (Math.abs(scaled - rounded) > 1e-6) return null
  if (!Number.isSafeInteger(rounded)) return null
  return rounded
}

/** 승인 목록에서 내 빌더 계정의 승인 상태를 찾는다. */
export function integratorApprovalStatus(
  approvedIntegrators: LighterApprovedIntegrator[],
  integratorIndex: number | null,
  builderFeeValue: number,
  now: number,
): 'approved' | 'not_approved' | 'expired' | 'cap_too_low' {
  if (integratorIndex === null) return 'not_approved'
  const entry = approvedIntegrators.find((item) => item.accountIndex === integratorIndex)
  if (!entry) return 'not_approved'
  if (entry.approvalExpiry > 0 && entry.approvalExpiry <= now) return 'expired'
  if (entry.maxPerpsTakerFee < builderFeeValue) return 'cap_too_low'
  return 'approved'
}

export function validateLighterOrder(
  draft: LighterOrderDraft,
  ctx: LighterOrderValidationContext,
): LighterOrderValidationResult {
  const issues: LighterValidationIssue[] = []
  const { market, config, gate } = ctx
  const maxLeverage = maxLeverageForMarket(market)

  for (const lock of gate.locks) issues.push({ code: lock.code, message: lock.message })

  // 티어: 비영구 수수료 > 0 이면 Plus/Advanced 만
  if (config.builderFeeValue > 0 && ctx.tier !== 'plus' && ctx.tier !== 'advanced') {
    if (!issues.some((item) => item.code === 'TIER_NOT_VERIFIED' || item.code === 'TIER_REQUIRES_PLUS')) {
      issues.push({
        code: ctx.tier === null ? 'TIER_NOT_VERIFIED' : 'TIER_REQUIRES_PLUS',
        message:
          ctx.tier === null
            ? '계정 티어를 확인하지 못했어요 — Plus/Advanced 확인이 필요해요'
            : 'Standard 계정은 빌더 수수료를 붙일 수 없어요 — Plus/Advanced 전환이 필요해요',
      })
    }
  }

  // 빌더 승인 상태
  if (config.integratorAccountIndex === null) {
    if (!issues.some((item) => item.code === 'INTEGRATOR_INDEX_MISSING')) {
      issues.push({ code: 'INTEGRATOR_INDEX_MISSING', message: '빌더 계정 인덱스가 설정되지 않았어요' })
    }
  } else {
    const entry = ctx.approvedIntegrators.find((item) => item.accountIndex === config.integratorAccountIndex)
    if (!entry) {
      if (ctx.approvedIntegrators.length >= LIGHTER_MAX_APPROVED_INTEGRATORS) {
        issues.push({
          code: 'APPROVAL_LIMIT',
          message: `계정당 빌더 승인은 최대 ${LIGHTER_MAX_APPROVED_INTEGRATORS}곳까지예요 — 기존 승인을 취소해야 해요`,
        })
      } else {
        issues.push({ code: 'APPROVAL_MISSING', message: '빌더 수수료 승인(ApproveIntegrator)이 아직 없어요' })
      }
    } else if (entry.approvalExpiry > 0 && entry.approvalExpiry <= ctx.now) {
      issues.push({ code: 'APPROVAL_EXPIRED', message: '빌더 수수료 승인이 만료됐어요 — 다시 승인해 주세요' })
    } else if (entry.maxPerpsTakerFee < config.builderFeeValue) {
      issues.push({
        code: 'APPROVAL_CAP_TOO_LOW',
        message: `승인된 최대 테이커 수수료(${entry.maxPerpsTakerFee}/1e6)가 빌더 수수료(${config.builderFeeValue}/1e6)보다 낮아요`,
      })
    }
  }

  // 수량
  let sizeInt: number | null = null
  const sizeDecimals = countDecimals(draft.size)
  const sizeNumeric = Number(String(draft.size).trim())
  if (sizeDecimals === null || !Number.isFinite(sizeNumeric) || sizeNumeric <= 0) {
    issues.push({ code: 'SIZE_INVALID', message: '수량은 0보다 큰 숫자로 입력해 주세요' })
  } else if (sizeDecimals > market.sizeDecimals) {
    issues.push({
      code: 'SIZE_DECIMALS',
      message: `${market.symbol} 수량은 소수점 ${market.sizeDecimals}자리까지만 입력할 수 있어요`,
    })
  } else {
    sizeInt = scaleToInt(draft.size, market.sizeDecimals)
    if (sizeInt === null || sizeInt <= 0) {
      issues.push({ code: 'SIZE_INVALID', message: '수량을 정수 단위로 변환하지 못했어요' })
    } else if (market.minBaseAmount > 0 && sizeNumeric < market.minBaseAmount) {
      issues.push({
        code: 'SIZE_TOO_SMALL',
        message: `최소 주문 수량은 ${market.minBaseAmount} ${market.symbol} 이에요`,
      })
    }
  }

  // 가격
  let priceInt: number | null = null
  const priceDecimals = countDecimals(draft.price)
  const priceNumeric = Number(String(draft.price).trim())
  if (priceDecimals === null || !Number.isFinite(priceNumeric) || priceNumeric <= 0) {
    issues.push({ code: 'PRICE_INVALID', message: '가격은 0보다 큰 숫자로 입력해 주세요' })
  } else if (priceDecimals > market.priceDecimals) {
    issues.push({
      code: 'PRICE_DECIMALS',
      message: `${market.symbol} 가격은 소수점 ${market.priceDecimals}자리까지만 입력할 수 있어요`,
    })
  } else {
    priceInt = scaleToInt(draft.price, market.priceDecimals)
    if (priceInt === null || priceInt <= 0) {
      issues.push({ code: 'PRICE_INVALID', message: '가격을 정수 단위로 변환하지 못했어요' })
    }
  }

  const notional = sizeNumeric > 0 && priceNumeric > 0 ? sizeNumeric * priceNumeric : null
  if (notional !== null && market.minQuoteAmount > 0 && notional < market.minQuoteAmount) {
    issues.push({
      code: 'NOTIONAL_TOO_SMALL',
      message: `최소 주문 금액은 ${market.minQuoteAmount} USDC 이에요 (지금 ${notional.toFixed(2)} USDC)`,
    })
  }

  // 레버리지
  if (!Number.isInteger(draft.leverage) || draft.leverage < 1 || draft.leverage > maxLeverage) {
    issues.push({
      code: 'LEVERAGE_TOO_HIGH',
      message: `레버리지는 1~${maxLeverage}x 범위에서 고를 수 있어요`,
    })
  }

  // 슬리피지 상한 (IOC 지정가 = 최악 허용 가격)
  let slippageBps: number | null = null
  const reference = ctx.referencePrice && ctx.referencePrice > 0 ? ctx.referencePrice : null
  if (reference && priceNumeric > 0) {
    const rawBps =
      draft.side === 'long'
        ? ((priceNumeric - reference) / reference) * 10_000
        : ((reference - priceNumeric) / reference) * 10_000
    slippageBps = rawBps
    if (rawBps > config.maxSlippageBps) {
      issues.push({
        code: 'SLIPPAGE_EXCEEDED',
        message: `허용 슬리피지 ${config.maxSlippageBps / 100}%를 넘어요 (현재 ${(rawBps / 100).toFixed(2)}%)`,
      })
    }
  }

  const fees =
    notional !== null && notional > 0
      ? estimateLighterOrderFees({
          notional,
          tier: ctx.tier ?? 'plus',
          builderFeeValue: config.builderFeeValue,
          orderKind: 'taker',
        })
      : null
  const margin =
    notional !== null && Number.isInteger(draft.leverage) && draft.leverage > 0 ? notional / draft.leverage : null
  const liquidationPrice =
    priceNumeric > 0 && Number.isInteger(draft.leverage) && draft.leverage > 0
      ? estimateLiquidationPrice({
          side: draft.side,
          entryPrice: priceNumeric,
          leverage: draft.leverage,
          maintenanceMarginFraction: market.maintenanceMarginFraction,
        })
      : null

  return {
    ok: issues.length === 0,
    issues,
    sizeInt,
    priceInt,
    notional,
    margin,
    fees,
    liquidationPrice,
    maxLeverage,
    slippageBps,
  }
}

/* ------------------------------------------------------------ 요청 빌더 (서명 없음) */

export interface LighterOrderRequestInput {
  market: LighterMarket
  side: 'long' | 'short'
  size: string | number
  price: string | number
  clientOrderIndex: number
  nonce: number
  apiKeyIndex: number
  accountIndex: number
  integratorAccountIndex: number
  integratorTakerFee: number
  integratorMakerFee?: number
}

export interface LighterCreateOrderTxInfo {
  AccountIndex: number
  ApiKeyIndex: number
  MarketIndex: number
  ClientOrderIndex: number
  BaseAmount: number
  Price: number
  /** 0 = 매수(롱) · 1 = 매도(숏) */
  IsAsk: 0 | 1
  /** 0 = Limit (IOC 지정가 = 최악 허용 가격) */
  Type: 0
  /** 0 = Immediate-or-Cancel */
  TimeInForce: 0
  ReduceOnly: 0
  TriggerPrice: 0
  OrderExpiry: 0
  ExpiredAt: 0
  Nonce: number
  L2Attributes: Record<string, number>
}

export interface LighterOrderRequest {
  txType: typeof LIGHTER_TX_TYPE_CREATE_ORDER
  txInfo: LighterCreateOrderTxInfo
  selfTradeMode: readonly [0, 0]
  summary: string
}

/**
 * SignCreateOrder 인자 순서(공식 WASM signer)와 같은 순서·타입의 요청을 만든다.
 *  · self-trade mode 는 항상 (0,0) — 비영구 수수료 > 0 주문에서 다른 값은 Lighter 가 21159 로 거부.
 *  · 수수료 필드: IntegratorAccountIndex · IntegratorTakerFee · IntegratorMakerFee.
 *  · 주문 유형은 안전하게 IOC 지정가만 만든다 (orderExpiry 0 · timeInForce 0).
 */
export function buildLighterOrderRequest(input: LighterOrderRequestInput): LighterOrderRequest {
  const { market } = input
  if (!Number.isInteger(market.marketId) || market.marketId < 0) throw new Error('Lighter 마켓 ID가 올바르지 않아요')
  if (!isValidAccountIndex(input.accountIndex)) throw new Error('Lighter 계정 인덱스가 올바르지 않아요')
  if (!isValidApiKeyIndex(input.apiKeyIndex)) throw new Error('Lighter API 키 인덱스가 올바르지 않아요')
  if (!isValidAccountIndex(input.integratorAccountIndex)) {
    throw new Error('빌더 계정 인덱스가 설정되지 않아 주문 요청을 만들 수 없어요')
  }
  if (!Number.isInteger(input.clientOrderIndex) || input.clientOrderIndex <= 0 || input.clientOrderIndex > LIGHTER_MAX_TIMESTAMP) {
    throw new Error('clientOrderIndex 가 올바르지 않아요')
  }
  if (!Number.isInteger(input.nonce) || input.nonce < 0) throw new Error('nonce 가 올바르지 않아요')
  if (
    !Number.isInteger(input.integratorTakerFee) ||
    input.integratorTakerFee < 0 ||
    input.integratorTakerFee > LIGHTER_FEE_TICK_MAX
  ) {
    throw new Error('빌더 테이커 수수료가 올바르지 않아요')
  }
  const integratorMakerFee = input.integratorMakerFee ?? 0
  if (!Number.isInteger(integratorMakerFee) || integratorMakerFee < 0 || integratorMakerFee > LIGHTER_FEE_TICK_MAX) {
    throw new Error('빌더 메이커 수수료가 올바르지 않아요')
  }
  const sizeInt = scaleToInt(input.size, market.sizeDecimals)
  if (sizeInt === null || sizeInt <= 0) throw new Error('수량을 Lighter 정수 단위로 변환하지 못했어요')
  const priceInt = scaleToInt(input.price, market.priceDecimals)
  if (priceInt === null || priceInt <= 0) throw new Error('가격을 Lighter 정수 단위로 변환하지 못했어요')
  if (market.minBaseAmount > 0 && Number(input.size) < market.minBaseAmount) {
    throw new Error(`최소 주문 수량은 ${market.minBaseAmount} ${market.symbol} 이에요`)
  }
  if (market.minQuoteAmount > 0 && Number(input.size) * Number(input.price) < market.minQuoteAmount) {
    throw new Error(`최소 주문 금액은 ${market.minQuoteAmount} USDC 이에요`)
  }

  const isAsk: 0 | 1 = input.side === 'short' ? 1 : 0
  const txInfo: LighterCreateOrderTxInfo = {
    AccountIndex: input.accountIndex,
    ApiKeyIndex: input.apiKeyIndex,
    MarketIndex: market.marketId,
    ClientOrderIndex: input.clientOrderIndex,
    BaseAmount: sizeInt,
    Price: priceInt,
    IsAsk: isAsk,
    Type: 0,
    TimeInForce: 0,
    ReduceOnly: 0,
    TriggerPrice: 0,
    OrderExpiry: 0,
    ExpiredAt: 0,
    Nonce: input.nonce,
    L2Attributes: {
      [String(LIGHTER_ATTRIBUTE_KEYS.integratorAccountIndex)]: input.integratorAccountIndex,
      [String(LIGHTER_ATTRIBUTE_KEYS.integratorTakerFee)]: input.integratorTakerFee,
      [String(LIGHTER_ATTRIBUTE_KEYS.integratorMakerFee)]: integratorMakerFee,
      [String(LIGHTER_ATTRIBUTE_KEYS.selfTradeBehaviorMode)]: 0,
      [String(LIGHTER_ATTRIBUTE_KEYS.selfTradeEqualityMode)]: 0,
    },
  }
  return {
    txType: LIGHTER_TX_TYPE_CREATE_ORDER,
    txInfo,
    selfTradeMode: LIGHTER_SAFE_SELF_TRADE_MODE,
    summary: `${input.side === 'long' ? '롱' : '숏'} ${market.symbol} · 수량 ${input.size} · 최악 가격 ${input.price} · 빌더 ${integratorAccountIndexLabel(input.integratorAccountIndex)} (${input.integratorTakerFee}/1e6)`,
  }
}

export interface LighterApproveIntegratorInput {
  integratorAccountIndex: number
  maxPerpsTakerFee: number
  maxPerpsMakerFee: number
  maxSpotTakerFee?: number
  maxSpotMakerFee?: number
  /** Unix ms · 수수료가 하나라도 > 0 이면 0 불가. 취소(모두 0)는 0 = 즉시 만료. */
  approvalExpiry: number
  accountIndex: number
  apiKeyIndex: number
  nonce: number
  now: number
  /** 같은 L1 소유주(마스터·서브계정)이면 L1 서명 불필요 — 그룬 빌더는 다른 소유주라 기본 false(=필요). */
  sameOwner?: boolean
}

export interface LighterApproveIntegratorTxInfo {
  AccountIndex: number
  ApiKeyIndex: number
  IntegratorAccountIndex: number
  MaxPerpsTakerFee: number
  MaxPerpsMakerFee: number
  MaxSpotTakerFee: number
  MaxSpotMakerFee: number
  ApprovalExpiry: number
  ExpiredAt: 0
  Nonce: number
}

export interface LighterApproveIntegratorRequest {
  txType: typeof LIGHTER_TX_TYPE_APPROVE_INTEGRATOR
  txInfo: LighterApproveIntegratorTxInfo
  requiresL1Signature: boolean
  isRevocation: boolean
  summary: string
}

function validateFeeTick(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > LIGHTER_FEE_TICK_MAX) {
    throw new Error(`${name} 는 0~${LIGHTER_FEE_TICK_MAX} (/1e6) 사이의 정수여야 해요`)
  }
}

export function buildLighterApproveIntegratorRequest(
  input: LighterApproveIntegratorInput,
): LighterApproveIntegratorRequest {
  if (!isValidAccountIndex(input.accountIndex)) throw new Error('Lighter 계정 인덱스가 올바르지 않아요')
  if (!isValidApiKeyIndex(input.apiKeyIndex)) throw new Error('Lighter API 키 인덱스가 올바르지 않아요')
  if (!isValidAccountIndex(input.integratorAccountIndex)) {
    throw new Error('빌더 계정 인덱스가 설정되지 않아 승인 요청을 만들 수 없어요')
  }
  if (!Number.isInteger(input.nonce) || input.nonce < 0) throw new Error('nonce 가 올바르지 않아요')
  validateFeeTick('maxPerpsTakerFee', input.maxPerpsTakerFee)
  validateFeeTick('maxPerpsMakerFee', input.maxPerpsMakerFee)
  const maxSpotTakerFee = input.maxSpotTakerFee ?? 0
  const maxSpotMakerFee = input.maxSpotMakerFee ?? 0
  validateFeeTick('maxSpotTakerFee', maxSpotTakerFee)
  validateFeeTick('maxSpotMakerFee', maxSpotMakerFee)

  const allFeesZero =
    input.maxPerpsTakerFee === 0 && input.maxPerpsMakerFee === 0 && maxSpotTakerFee === 0 && maxSpotMakerFee === 0
  const isRevocation = allFeesZero && input.approvalExpiry === 0

  if (!Number.isInteger(input.approvalExpiry) || input.approvalExpiry < 0 || input.approvalExpiry > LIGHTER_MAX_TIMESTAMP) {
    throw new Error('approval_expiry 가 올바르지 않아요 (Unix ms · 최대 2^48-1)')
  }
  if (input.approvalExpiry === 0 && !allFeesZero) {
    throw new Error('만료 0 은 모든 수수료가 0인 취소(Revoke) 요청에만 허용돼요')
  }
  if (!isRevocation && input.approvalExpiry <= input.now) {
    throw new Error('approval_expiry 는 현재 시각보다 미래여야 해요')
  }

  const requiresL1Signature = !isRevocation && !allFeesZero && input.sameOwner !== true
  const txInfo: LighterApproveIntegratorTxInfo = {
    AccountIndex: input.accountIndex,
    ApiKeyIndex: input.apiKeyIndex,
    IntegratorAccountIndex: input.integratorAccountIndex,
    MaxPerpsTakerFee: input.maxPerpsTakerFee,
    MaxPerpsMakerFee: input.maxPerpsMakerFee,
    MaxSpotTakerFee: maxSpotTakerFee,
    MaxSpotMakerFee: maxSpotMakerFee,
    ApprovalExpiry: input.approvalExpiry,
    ExpiredAt: 0,
    Nonce: input.nonce,
  }
  return {
    txType: LIGHTER_TX_TYPE_APPROVE_INTEGRATOR,
    txInfo,
    requiresL1Signature,
    isRevocation,
    summary: isRevocation
      ? `빌더 승인 취소 · 계정 ${input.accountIndex} · 빌더 ${input.integratorAccountIndex}`
      : `빌더 승인 · 계정 ${input.accountIndex} → 빌더 ${input.integratorAccountIndex} · 테이커 최대 ${input.maxPerpsTakerFee}/1e6 · 만료 ${new Date(input.approvalExpiry).toISOString()}`,
  }
}

/** 언제든 취소: 모든 수수료 0 + 만료 0 — L2 서명만 필요. */
export function buildLighterRevokeIntegratorRequest(input: {
  integratorAccountIndex: number
  accountIndex: number
  apiKeyIndex: number
  nonce: number
  now: number
}): LighterApproveIntegratorRequest {
  return buildLighterApproveIntegratorRequest({
    ...input,
    maxPerpsTakerFee: 0,
    maxPerpsMakerFee: 0,
    maxSpotTakerFee: 0,
    maxSpotMakerFee: 0,
    approvalExpiry: 0,
  })
}

/** changeAccountTier 요청 미리보기 — 실제 호출은 API 키 Auth Token 이 필요해 그룬에서 하지 않는다. */
export interface LighterChangeTierPreview {
  method: 'POST'
  path: typeof LIGHTER_PATHS.changeAccountTier
  body: { account_index: number; new_tier: 'standard' | 'plus' | 'advanced' }
  auth: 'api-key-auth-token'
  note: string
}

export function buildChangeAccountTierPreview(accountIndex: number, newTier: LighterTier): LighterChangeTierPreview {
  if (!isValidAccountIndex(accountIndex)) throw new Error('Lighter 계정 인덱스가 올바르지 않아요')
  return {
    method: 'POST',
    path: LIGHTER_PATHS.changeAccountTier,
    body: { account_index: accountIndex, new_tier: newTier },
    auth: 'api-key-auth-token',
    note: 'Lighter API 의 changeAccountTier 는 API 키로 만든 Auth Token(L2)이 필요해요. 그룬은 개인키를 보관하지 않아 자동 호출하지 않고, Lighter 앱에서 같은 전환을 안내해요. 업그레이드는 즉시, 다운그레이드만 24시간 1회 제한.',
  }
}

function integratorAccountIndexLabel(index: number): string {
  return `#${index}`
}
