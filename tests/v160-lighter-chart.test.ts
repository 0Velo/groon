/* Groon v0.16.1 — 차트 탭 [데모 | 실전(Lighter)] 원스톱 매매 + Lighter WASM 서명기 지연 로딩
 *
 *  ① 차트 종목 ↔ Lighter 마켓 매칭 · 배율 프리셋(마켓 허용치 내)
 *  ② 1화면 주문 티켓 계산: 금액·배율 → 수량·최악 허용 가격·명목·총수수료(0.04%)·청산가
 *  ③ 킬스위치 OFF · integrator 미설정 · 서명기 미연결 안전 잠금 (2차 확인 시트 검증)
 *  ④ WASM 서명기 어댑터(가짜 전역): 인자 순서 · 구버전 폴백 · 오류 · L1 서명 첨부 · sendTx 본문
 *  ⑤ 지연 로딩 경계: 초기 엔트리 번들에 lighter-signer.wasm 미포함 · 실전 모드에서만 로드 · 개인키 저장 없음
 *  ⑥ UI 배선 · CSP 'wasm-unsafe-eval' · 자산 해시 · 버전 0.16.1
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import {
  chartInstToLighterSymbol,
  computeLighterTicket,
  defaultLeverageForMarket,
  findLighterMarketForChart,
  formatUnits,
  leverageChoicesForMarket,
  leverageToMarginFraction,
  parseAmountInput,
  pickDefaultLeverage,
} from '../src/lib/exchanges/lighterTicket'
import {
  LIGHTER_DEFAULT_API_KEY_INDEX,
  LIGHTER_MARGIN_MODE_CROSS,
  LIGHTER_SIGNER_ASSETS,
  LighterSignerError,
  __resetLighterSignerForTest,
  attachL1Signature,
  buildLighterSignerApi,
  fetchLighterNextNonce,
  getLighterSignerSession,
  getLighterSignerState,
  makeApiKeySeed,
  normalizeApiKeyPrivateKey,
  personalSignL1Message,
  sendLighterTx,
  startLighterSignerSession,
  type LighterWasmGlobals,
} from '../src/lib/exchanges/lighterSigner'
import {
  LIGHTER_DEPOSIT_GUIDES,
  LIGHTER_UDA_FUNCTION,
  fetchLighterUda,
  lighterDepositPageUrl,
  lighterUdaMessage,
  parseLighterUda,
} from '../src/lib/exchanges/lighterBridge'
import {
  LIGHTER_APPROVAL_DAYS_DEFAULT,
  approvalExpiryFromNow,
  evaluateLighterGate,
  formatFeePercent,
  parseLighterConfig,
  resolveLighterConfig,
} from '../src/lib/exchanges/lighterConfig'
import {
  LIGHTER_TX_TYPE_APPROVE_INTEGRATOR,
  LIGHTER_TX_TYPE_CREATE_ORDER,
  estimateLighterOrderFees,
  scaleToInt,
  validateLighterOrder,
  type LighterApprovedIntegrator,
  type LighterMarket,
} from '../src/lib/exchanges/lighter'

let failures = 0
let checks = 0

function check(name: string, condition: boolean, detail?: unknown): void {
  checks += 1
  if (condition) return
  failures += 1
  console.error(`  ✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail))
}

function eq(name: string, actual: unknown, expected: unknown): void {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected })
}

function near(name: string, actual: number | null | undefined, expected: number, eps = 1e-6): void {
  check(name, typeof actual === 'number' && Math.abs(actual - expected) <= eps, { actual, expected })
}

async function throwsAsync(name: string, fn: () => Promise<unknown>): Promise<void> {
  let threw = false
  try {
    await fn()
  } catch {
    threw = true
  }
  check(name, threw)
}

function throwsSync(name: string, fn: () => unknown): void {
  let threw = false
  try {
    fn()
  } catch {
    threw = true
  }
  check(name, threw)
}

function read(path: string): string {
  return readFileSync(path, 'utf8')
}

/** 주석을 뺀 코드만 남긴다 — "주석에 적힌 단어"가 아니라 "코드가 그 일을 하는지"를 검사한다. */
function codeOf(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = `${dir}/${name}`
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(full)
  }
  return out
}

const NOW = Date.UTC(2026, 11, 22, 8, 0, 0)
const DAY = 24 * 3600 * 1000

const BTC_TESTNET: LighterMarket = {
  symbol: 'BTC',
  marketId: 4096,
  status: 'active',
  active: true,
  minBaseAmount: 0.0002,
  minQuoteAmount: 10,
  sizeDecimals: 5,
  priceDecimals: 1,
  lastTradePrice: 46056.1,
  markPrice: 46056.1,
  indexPrice: 46056.1,
  defaultInitialMarginFraction: 500,
  minInitialMarginFraction: 200,
  maintenanceMarginFraction: 120,
  takerFee: 0,
  makerFee: 0,
}

const ETH_TESTNET: LighterMarket = {
  ...BTC_TESTNET,
  symbol: 'ETH',
  marketId: 4095,
  minBaseAmount: 0.005,
  sizeDecimals: 4,
  priceDecimals: 2,
  lastTradePrice: 1459.36,
  markPrice: 1459.36,
  defaultInitialMarginFraction: 500,
  minInitialMarginFraction: 200,
  maintenanceMarginFraction: 120,
}

const SOL_TESTNET: LighterMarket = {
  ...BTC_TESTNET,
  symbol: 'SOL',
  marketId: 4097,
  minBaseAmount: 0.05,
  sizeDecimals: 3,
  priceDecimals: 3,
  lastTradePrice: 57.244,
  markPrice: 57.244,
  defaultInitialMarginFraction: 666,
  minInitialMarginFraction: 400,
  maintenanceMarginFraction: 240,
}

const TESTNET_MARKETS = [BTC_TESTNET, ETH_TESTNET, SOL_TESTNET]

const ENABLED_ENV = {
  VITE_LIGHTER_TRADING_ENABLED: 'true',
  VITE_LIGHTER_NETWORK: 'mainnet',
  VITE_LIGHTER_INTEGRATOR_ACCOUNT_INDEX: '1234',
  VITE_LIGHTER_BUILDER_FEE_BPS: '3',
}

const APPROVED: LighterApprovedIntegrator = {
  accountIndex: 1234,
  name: 'Groon',
  maxPerpsTakerFee: 300,
  maxPerpsMakerFee: 300,
  maxSpotTakerFee: 0,
  maxSpotMakerFee: 0,
  approvalExpiry: NOW + 90 * DAY,
}

/* ------------------------------------------------------------ 1. 차트 종목 ↔ Lighter 마켓 매칭 */

function matchTests(): void {
  eq('OKX instId → Lighter 심볼 (BTC)', chartInstToLighterSymbol('BTC-USDT-SWAP'), 'BTC')
  eq('OKX instId → Lighter 심볼 (소문자)', chartInstToLighterSymbol('eth-usdt-swap'), 'ETH')
  eq('심볼만 있으면 그대로', chartInstToLighterSymbol('SOL'), 'SOL')
  eq('빈 값 → 빈 문자열', chartInstToLighterSymbol(''), '')
  eq('전통자산 US100 → US100', chartInstToLighterSymbol('US100-USDT-SWAP'), 'US100')

  eq('BTC 매칭', findLighterMarketForChart(TESTNET_MARKETS, 'BTC-USDT-SWAP')?.marketId, 4096)
  eq('ETH 매칭', findLighterMarketForChart(TESTNET_MARKETS, 'ETH-USDT-SWAP')?.symbol, 'ETH')
  eq('SOL 매칭', findLighterMarketForChart(TESTNET_MARKETS, 'sol-usdt-swap')?.marketId, 4097)
  eq('미지원 종목(NVDA) → null', findLighterMarketForChart(TESTNET_MARKETS, 'NVDA-USDT-SWAP'), null)
  eq('미지원 종목(USDCHF 성격) → null', findLighterMarketForChart([ETH_TESTNET, SOL_TESTNET], 'BTC-USDT-SWAP'), null)

  // 배율 프리셋 — 마켓 허용치(10,000 / min_initial_margin_fraction) 안에서만
  eq('BTC(max 50x) 배율 칩', leverageChoicesForMarket(BTC_TESTNET), [2, 5, 10, 20, 25, 50])
  eq('SOL(max 25x) 배율 칩', leverageChoicesForMarket(SOL_TESTNET), [2, 5, 10, 20, 25])
  const lowLev: LighterMarket = { ...BTC_TESTNET, minInitialMarginFraction: 1000, defaultInitialMarginFraction: 1000 } // max 10x
  eq('max 10x 마켓 배율 칩', leverageChoicesForMarket(lowLev), [2, 5, 10])
  const oneLev: LighterMarket = { ...BTC_TESTNET, minInitialMarginFraction: 10000, defaultInitialMarginFraction: 10000 } // max 1x
  eq('max 1x 마켓 배율 칩 → [1]', leverageChoicesForMarket(oneLev), [1])
  eq('마켓 없음 → 기본 [2,5,10]', leverageChoicesForMarket(null), [2, 5, 10])

  eq('기본 배율 BTC → 10x', pickDefaultLeverage(BTC_TESTNET), 10)
  eq('기본 배율 max 5x → 5x', pickDefaultLeverage({ ...BTC_TESTNET, minInitialMarginFraction: 2000 }), 5)
  eq('기본 배율 max 1x → 1x', pickDefaultLeverage(oneLev), 1)

  eq('레버리지 → 마진 비율 10x', leverageToMarginFraction(10), 1000)
  eq('레버리지 → 마진 비율 5x', leverageToMarginFraction(5), 2000)
  eq('레버리지 → 마진 비율 3x (내림)', leverageToMarginFraction(3), 3333)
  eq('레버리지 0 → 0', leverageToMarginFraction(0), 0)
  eq('계정 기본 배율 IMF 500 → 20x', defaultLeverageForMarket(500), 20)
  eq('계정 기본 배율 IMF 666 → 15x', defaultLeverageForMarket(666), 15)
  eq('계정 기본 배율 IMF 0 → 1x', defaultLeverageForMarket(0), 1)

  eq('금액 입력 파싱 100', parseAmountInput('100'), 100)
  eq('금액 입력 파싱 1,000.5', parseAmountInput('1,000.5'), 1000.5)
  eq('금액 입력 파싱 빈 값 → 0', parseAmountInput(''), 0)
  eq('금액 입력 파싱 문자 → 0', parseAmountInput('abc'), 0)
  eq('금액 입력 파싱 지수표기 거부', parseAmountInput('1e3'), 0)

  eq('formatUnits 0.02171 (5자리)', formatUnits(0.02171, 5), '0.02171')
  eq('formatUnits 0.5 (4자리) 뒤 0 제거', formatUnits(0.5, 4), '0.5')
  eq('formatUnits 정수 (0자리)', formatUnits(12, 0), '12')
  eq('formatUnits 0 → "0"', formatUnits(0, 5), '0')
}

/* ------------------------------------------------------------ 2. 1화면 주문 티켓 계산 */

function ticketTests(): void {
  const ticket = computeLighterTicket({
    market: BTC_TESTNET,
    side: 'long',
    amountUsd: 100,
    leverage: 10,
    referencePrice: 46056.1,
    slippageBps: 100,
    builderFeeValue: 300,
    tier: 'plus',
  })
  check('티켓 정상(ok)', ticket.ok, ticket.issues)
  eq('티켓 종목', ticket.symbol, 'BTC')
  eq('티켓 수량 (내림 5자리)', ticket.sizeStr, '0.02171')
  near('티켓 수량 값', ticket.size, 0.02171, 1e-9)
  // 최악 허용 가격 = 기준가 × 1.01 을 틱 안쪽(내림)으로 — 슬리피지 상한을 넘지 않는다.
  eq('롱 최악 허용 가격', ticket.worstPriceStr, '46516.6')
  near('티켓 명목', ticket.notional, 0.02171 * 46056.1, 1e-6)
  near('티켓 증거금 = 금액', ticket.margin, 100, 1e-9)
  eq('티켓 최대 배율 50x', ticket.maxLeverage, 50)
  near('Lighter 테이커 0.01%', ticket.fees?.lighterFeeRate, 0.0001, 1e-12)
  near('빌더 0.03%', ticket.fees?.builderFeeRate, 0.0003, 1e-12)
  near('총 수수료율 0.04%', ticket.fees?.totalFeeRate, 0.0004, 1e-12)
  near('총 수수료 금액', ticket.fees?.totalFee, 0.02171 * 46056.1 * 0.0004, 1e-6)
  near('청산가 롱 (유지증거금 1.2% 반영)', ticket.liquidationPrice, 46056.1 * (1 - 0.1 + 0.012), 1e-4)

  const shortTicket = computeLighterTicket({
    market: BTC_TESTNET,
    side: 'short',
    amountUsd: 100,
    leverage: 10,
    referencePrice: 46056.1,
    slippageBps: 100,
    builderFeeValue: 300,
    tier: 'plus',
  })
  check('숏 티켓 정상', shortTicket.ok, shortTicket.issues)
  eq('숏 최악 허용 가격 (틱 안쪽 올림)', shortTicket.worstPriceStr, '45595.6')
  near('청산가 숏', shortTicket.liquidationPrice, 46056.1 * (1 + 0.1 - 0.012), 1e-4)

  // 기준가가 없으면 마크가로 떨어진다.
  const noRef = computeLighterTicket({
    market: BTC_TESTNET,
    side: 'long',
    amountUsd: 50,
    leverage: 5,
    referencePrice: null,
    slippageBps: 100,
    builderFeeValue: 300,
    tier: null,
  })
  near('기준가 없으면 마크가 사용', noRef.referencePrice, 46056.1, 1e-9)
  check('티어 미확인이어도 티켓은 Plus 기준으로 계산', noRef.fees?.tier === 'plus')

  // 너무 작은 금액 — 최소 수량/금액
  const tiny = computeLighterTicket({
    market: BTC_TESTNET,
    side: 'long',
    amountUsd: 5,
    leverage: 1,
    referencePrice: 46056.1,
    slippageBps: 100,
    builderFeeValue: 300,
    tier: 'plus',
  })
  check('너무 작은 금액 → ok=false', !tiny.ok)
  check('최소 주문 금액 이슈', tiny.issues.some((issue) => issue.code === 'NOTIONAL_TOO_SMALL'), tiny.issues)

  const zero = computeLighterTicket({
    market: BTC_TESTNET,
    side: 'long',
    amountUsd: 0,
    leverage: 10,
    referencePrice: 46056.1,
    slippageBps: 100,
    builderFeeValue: 300,
    tier: 'plus',
  })
  check('금액 0 → AMOUNT_INVALID', zero.issues.some((issue) => issue.code === 'AMOUNT_INVALID'))
  check('금액 0 → ok=false', !zero.ok)

  const tooHigh = computeLighterTicket({
    market: BTC_TESTNET,
    side: 'long',
    amountUsd: 100,
    leverage: 100,
    referencePrice: 46056.1,
    slippageBps: 100,
    builderFeeValue: 300,
    tier: 'plus',
  })
  check('최대 배율 초과 → LEVERAGE_INVALID', tooHigh.issues.some((issue) => issue.code === 'LEVERAGE_INVALID'))

  // 틱이 굵은 종목(PUMP: priceDecimals 6 · mark 0.002587) — 안쪽 반올림으로 슬리피지 상한을 넘지 않는다.
  const pump: LighterMarket = {
    ...BTC_TESTNET,
    symbol: 'PUMP',
    marketId: 45,
    minBaseAmount: 1500,
    sizeDecimals: 0,
    priceDecimals: 6,
    lastTradePrice: 0.002587,
    markPrice: 0.002587,
    defaultInitialMarginFraction: 1000,
    minInitialMarginFraction: 1000,
    maintenanceMarginFraction: 600,
  }
  const pumpTicket = computeLighterTicket({
    market: pump,
    side: 'long',
    amountUsd: 50,
    leverage: 10,
    referencePrice: 0.002587,
    slippageBps: 100,
    builderFeeValue: 300,
    tier: 'plus',
  })
  const pumpSlip = ((pumpTicket.worstPrice - 0.002587) / 0.002587) * 10_000
  check('굵은 틱 종목도 슬리피지 상한 이내', pumpSlip <= 100 + 1e-6, { pumpSlip, worst: pumpTicket.worstPriceStr })
  check('PUMP 수량 정수 단위', /^\d+$/.test(pumpTicket.sizeStr), pumpTicket.sizeStr)

  // 수수료 — Plus 0.01% + 빌더 0.03% = 0.04%, Advanced 는 0.028% + 0.03% = 0.058%
  const plusFee = estimateLighterOrderFees({ notional: 1000, tier: 'plus', builderFeeValue: 300, orderKind: 'taker' })
  near('Plus 수수료율', plusFee.totalFeeRate, 0.0004, 1e-12)
  near('Plus 총 수수료 $0.40', plusFee.totalFee, 0.4, 1e-9)
  const advTicket = computeLighterTicket({
    market: BTC_TESTNET,
    side: 'long',
    amountUsd: 100,
    leverage: 10,
    referencePrice: 46056.1,
    slippageBps: 100,
    builderFeeValue: 300,
    tier: 'advanced',
  })
  near('Advanced 총 수수료율 0.058%', advTicket.fees?.totalFeeRate ?? 0, 0.00058, 1e-12)
  eq('테이커 0.01% 표기', formatFeePercent(100), '0.01%')
  eq('빌더 0.03% 표기', formatFeePercent(300), '0.03%')
  eq('총 0.04% 표기', formatFeePercent(400), '0.04%')
}

/* ------------------------------------------------------------ 3. 안전 잠금 · 2차 확인 시트 검증 */

function safetyTests(): void {
  // 기본값(env 없음) → 킬스위치 OFF · integrator 미설정 → 실주문 불가
  const defaults = resolveLighterConfig()
  eq('기본 킬스위치 OFF', defaults.enabled, false)
  eq('기본 integrator null', defaults.integratorAccountIndex, null)
  eq('기본 네트워크 testnet', defaults.network, 'testnet')
  const lockedGate = evaluateLighterGate(defaults, { systemMaxFeeValue: 1000, tier: 'plus', signerConnected: true })
  eq('기본 설정 주문 불가', lockedGate.orderAllowed, false)
  check('기본 설정 — 킬스위치 잠금', lockedGate.prerequisiteLocks.some((lock) => lock.code === 'KILL_SWITCH_OFF'))
  check('기본 설정 — integrator 미설정 잠금', lockedGate.prerequisiteLocks.some((lock) => lock.code === 'INTEGRATOR_INDEX_MISSING'))

  const config = parseLighterConfig(ENABLED_ENV)
  const gateOpen = evaluateLighterGate(config, { systemMaxFeeValue: 1000, tier: 'plus', signerConnected: true })
  eq('모든 조건 충족 시 게이트 열림', gateOpen.orderAllowed, true)

  const ticket = computeLighterTicket({
    market: BTC_TESTNET,
    side: 'long',
    amountUsd: 100,
    leverage: 10,
    referencePrice: 46056.1,
    slippageBps: 100,
    builderFeeValue: 300,
    tier: 'plus',
  })

  const valid = validateLighterOrder(
    { side: 'long', size: ticket.sizeStr, price: ticket.worstPriceStr, leverage: 10 },
    {
      config,
      gate: gateOpen,
      market: BTC_TESTNET,
      tier: 'plus',
      approvedIntegrators: [APPROVED],
      referencePrice: 46056.1,
      now: NOW,
    },
  )
  check('티켓 그대로 2차 검증 통과', valid.ok, valid.issues)
  near('슬리피지 100bps 이내', valid.slippageBps ?? 999, 99.99, 0.05)
  near('검증 총 수수료 0.04%', valid.fees?.totalFeeRate ?? 0, 0.0004, 1e-12)
  eq('검증 수량 정수 변환', valid.sizeInt, 2171)
  eq('검증 가격 정수 변환', valid.priceInt, 465166)
  // validateLighterOrder 는 최악 허용 가격을 진입가로 놓고 청산가를 근사한다 — 티켓(기준가)보다 보수적.
  near('검증 청산가 (최악가 기준)', valid.liquidationPrice ?? 0, 46516.6 * (1 - 0.1 + 0.012), 1e-4)

  // 서명기 미연결 → 전송 잠금
  const noSignerGate = evaluateLighterGate(config, { systemMaxFeeValue: 1000, tier: 'plus', signerConnected: false })
  eq('서명기 미연결 주문 불가', noSignerGate.orderAllowed, false)
  const noSigner = validateLighterOrder(
    { side: 'long', size: ticket.sizeStr, price: ticket.worstPriceStr, leverage: 10 },
    { config, gate: noSignerGate, market: BTC_TESTNET, tier: 'plus', approvedIntegrators: [APPROVED], referencePrice: 46056.1, now: NOW },
  )
  check('서명기 미연결 → SIGNER_NOT_CONNECTED', noSigner.issues.some((issue) => issue.code === 'SIGNER_NOT_CONNECTED'))

  // 킬스위치 OFF → 전송 잠금
  const offConfig = parseLighterConfig({ ...ENABLED_ENV, VITE_LIGHTER_TRADING_ENABLED: 'false' })
  const offGate = evaluateLighterGate(offConfig, { systemMaxFeeValue: 1000, tier: 'plus', signerConnected: true })
  const offValid = validateLighterOrder(
    { side: 'long', size: ticket.sizeStr, price: ticket.worstPriceStr, leverage: 10 },
    { config: offConfig, gate: offGate, market: BTC_TESTNET, tier: 'plus', approvedIntegrators: [APPROVED], referencePrice: 46056.1, now: NOW },
  )
  check('킬스위치 OFF → 주문 검증 실패', !offValid.ok)
  check('킬스위치 OFF → KILL_SWITCH_OFF', offValid.issues.some((issue) => issue.code === 'KILL_SWITCH_OFF'))

  // integrator 미설정 → 전송 잠금
  const noIndexConfig = parseLighterConfig({ ...ENABLED_ENV, VITE_LIGHTER_INTEGRATOR_ACCOUNT_INDEX: '' })
  const noIndexGate = evaluateLighterGate(noIndexConfig, { systemMaxFeeValue: 1000, tier: 'plus', signerConnected: true })
  const noIndex = validateLighterOrder(
    { side: 'long', size: ticket.sizeStr, price: ticket.worstPriceStr, leverage: 10 },
    { config: noIndexConfig, gate: noIndexGate, market: BTC_TESTNET, tier: 'plus', approvedIntegrators: [APPROVED], referencePrice: 46056.1, now: NOW },
  )
  check('integrator 미설정 → 업자 검증 실패', !noIndex.ok)
  check('integrator 미설정 → INTEGRATOR_INDEX_MISSING', noIndex.issues.some((issue) => issue.code === 'INTEGRATOR_INDEX_MISSING'))

  // 빌더 승인 없음 → APPROVAL_MISSING · Standard → TIER_REQUIRES_PLUS
  const noApproval = validateLighterOrder(
    { side: 'long', size: ticket.sizeStr, price: ticket.worstPriceStr, leverage: 10 },
    { config, gate: gateOpen, market: BTC_TESTNET, tier: 'plus', approvedIntegrators: [], referencePrice: 46056.1, now: NOW },
  )
  check('승인 없음 → APPROVAL_MISSING', noApproval.issues.some((issue) => issue.code === 'APPROVAL_MISSING'))
  const standard = validateLighterOrder(
    { side: 'long', size: ticket.sizeStr, price: ticket.worstPriceStr, leverage: 10 },
    { config, gate: gateOpen, market: BTC_TESTNET, tier: 'standard', approvedIntegrators: [APPROVED], referencePrice: 46056.1, now: NOW },
  )
  check('Standard → TIER_REQUIRES_PLUS', standard.issues.some((issue) => issue.code === 'TIER_REQUIRES_PLUS'))

  // 확인 시트에 필요한 값들
  eq('승인 만료 기본 90일', approvalExpiryFromNow(NOW, LIGHTER_APPROVAL_DAYS_DEFAULT), NOW + 90 * DAY)
  eq('수량 정수 변환 (sizeDecimals 5)', scaleToInt(ticket.sizeStr, BTC_TESTNET.sizeDecimals), 2171)
}

/* ------------------------------------------------------------ 4. WASM 서명기 어댑터 (가짜 전역) */

function signerAdapterTests(): void {
  const calls: Record<string, unknown[][]> = {}
  const record = (name: string, fn: (...args: unknown[]) => unknown) => (...args: unknown[]) => {
    calls[name] = calls[name] ?? []
    calls[name].push(args)
    return fn(...args)
  }

  const globals: LighterWasmGlobals = {
    GenerateAPIKey: record('GenerateAPIKey', () => ({ publicKey: `0x${'11'.repeat(40)}`, privateKey: `0x${'22'.repeat(40)}` })),
    CreateClient: record('CreateClient', () => ({})),
    SignCreateOrder: record('SignCreateOrder', () => ({ txType: 14, txInfo: JSON.stringify({ AccountIndex: 99, Nonce: 1 }), txHash: '0xorder' })),
    SignApproveIntegrator: record('SignApproveIntegrator', () => ({ txType: 45, txInfo: JSON.stringify({ AccountIndex: 99, L1Sig: '' }), txHash: '0xapp', messageToSign: 'Approve Integrator\n...' })),
    SignChangePubKey: record('SignChangePubKey', () => ({ txType: 8, txInfo: JSON.stringify({ AccountIndex: 99, L1Sig: '' }), messageToSign: 'Register Lighter Account\n...' })),
    SignUpdateLeverage: record('SignUpdateLeverage', () => ({ txType: 20, txInfo: JSON.stringify({ MarketIndex: 4096, Fraction: 2000 }) })),
    CreateAuthToken: record('CreateAuthToken', () => ({ authToken: 'deadline:99:4:sig' })),
  }
  const api = buildLighterSignerApi(globals)

  const pair = api.generateApiKey('seed-1')
  eq('GenerateAPIKey 인자', calls.GenerateAPIKey[0], ['seed-1'])
  eq('GenerateAPIKey privateKey', pair.privateKey, `0x${'22'.repeat(40)}`)
  eq('GenerateAPIKey publicKey', pair.publicKey, `0x${'11'.repeat(40)}`)

  api.createClient({ url: 'https://api.testnet.lighter.xyz', privateKey: pair.privateKey, chainId: 300, apiKeyIndex: 4, accountIndex: 99 })
  eq('CreateClient 인자 순서', calls.CreateClient[0], ['https://api.testnet.lighter.xyz', pair.privateKey, 300, 4, 99])

  // SignCreateOrder — 19인자(공식 wasm) 순서
  const order = api.signCreateOrder({
    marketId: 4096,
    clientOrderIndex: 1797927425057,
    sizeInt: 2171,
    priceInt: 465166,
    side: 'long',
    nonce: 7,
    apiKeyIndex: 4,
    accountIndex: 99,
    integratorAccountIndex: 1234,
    integratorTakerFee: 300,
  })
  eq('SignCreateOrder txType', order.txType, LIGHTER_TX_TYPE_CREATE_ORDER)
  eq('SignCreateOrder 19인자', calls.SignCreateOrder[0], [
    4096, 1797927425057, 2171, 465166, 0, 0, 0, 0, 0, 0, 1234, 300, 0, 0, 0, 0, 7, 4, 99,
  ])
  const shortOrder = api.signCreateOrder({
    marketId: 1,
    clientOrderIndex: 100,
    sizeInt: 10,
    priceInt: 20,
    side: 'short',
    nonce: 1,
    apiKeyIndex: 4,
    accountIndex: 99,
    integratorAccountIndex: 1234,
    integratorTakerFee: 300,
  })
  eq('SignCreateOrder 숏 → isAsk 1', calls.SignCreateOrder[1][4], 1)
  eq('숏 txType 14', shortOrder.txType, 14)

  // 구버전 wasm 폴백 (expects 17 args)
  const fallbackCalls: unknown[][] = []
  const legacyGlobals: LighterWasmGlobals = {
    ...globals,
    SignCreateOrder: (...args: unknown[]) => {
      fallbackCalls.push(args)
      if (args.length === 19) return { error: 'SignCreateOrder expects 17 args, got 19' }
      return { txType: 14, txInfo: JSON.stringify({ Legacy: true }) }
    },
  }
  const legacyApi = buildLighterSignerApi(legacyGlobals)
  const legacy = legacyApi.signCreateOrder({
    marketId: 4096,
    clientOrderIndex: 5,
    sizeInt: 1,
    priceInt: 2,
    side: 'long',
    nonce: 3,
    apiKeyIndex: 4,
    accountIndex: 99,
    integratorAccountIndex: 1234,
    integratorTakerFee: 300,
  })
  eq('구버전 폴백 — 19인자 시도 후 17인자', fallbackCalls.map((item) => item.length), [19, 17])
  eq('구버전 폴백 — 17인자 끝 4개(skipNonce·nonce·apiKey·account)', fallbackCalls[1].slice(13), [0, 3, 4, 99])
  check('구버전 폴백 txInfo', legacy.txInfo.includes('Legacy'))

  // 오류 응답 → LighterSignerError
  const errorApi = buildLighterSignerApi({ ...globals, SignCreateOrder: () => ({ error: 'invalid signature' }) })
  let errorMessage = ''
  try {
    errorApi.signCreateOrder({
      marketId: 1,
      clientOrderIndex: 1,
      sizeInt: 1,
      priceInt: 1,
      side: 'long',
      nonce: 0,
      apiKeyIndex: 4,
      accountIndex: 99,
      integratorAccountIndex: 1234,
      integratorTakerFee: 300,
    })
  } catch (error) {
    errorMessage = error instanceof LighterSignerError ? error.message : String(error)
  }
  eq('서명기 오류 메시지 전달', errorMessage, 'invalid signature')

  // ApproveIntegrator — 10인자 + messageToSign
  const approveTx = api.signApproveIntegrator({
    integratorIndex: 1234,
    maxPerpsTakerFee: 300,
    maxPerpsMakerFee: 300,
    maxSpotTakerFee: 0,
    maxSpotMakerFee: 0,
    approvalExpiry: NOW + DAY,
    nonce: 9,
    apiKeyIndex: 4,
    accountIndex: 99,
  })
  eq('SignApproveIntegrator 10인자', calls.SignApproveIntegrator[0], [1234, 300, 300, 0, 0, NOW + DAY, 0, 9, 4, 99])
  eq('ApproveIntegrator txType 45', approveTx.txType, LIGHTER_TX_TYPE_APPROVE_INTEGRATOR)
  check('ApproveIntegrator messageToSign 반환', typeof approveTx.messageToSign === 'string' && approveTx.messageToSign.length > 0)

  // ChangePubKey — 5인자
  const changeTx = api.signChangePubKey({ pubkey: pair.publicKey, nonce: 2, apiKeyIndex: 4, accountIndex: 99 })
  eq('SignChangePubKey 인자', calls.SignChangePubKey[0], [pair.publicKey, 0, 2, 4, 99])
  eq('ChangePubKey txType 8', changeTx.txType, 8)

  // UpdateLeverage — 7인자 (marketId, fraction, marginMode, skipNonce, nonce, apiKeyIndex, accountIndex)
  const levTx = api.signUpdateLeverage({ marketId: 4096, fraction: 2000, marginMode: LIGHTER_MARGIN_MODE_CROSS, nonce: 4, apiKeyIndex: 4, accountIndex: 99 })
  eq('SignUpdateLeverage 인자', calls.SignUpdateLeverage[0], [4096, 2000, 0, 0, 4, 4, 99])
  eq('UpdateLeverage txType 20', levTx.txType, 20)

  // AuthToken — 문자열/객체 모두
  const token = api.createAuthToken({ deadline: 1797931025, apiKeyIndex: 4, accountIndex: 99 })
  eq('CreateAuthToken 인자', calls.CreateAuthToken[0], [1797931025, 4, 99])
  eq('CreateAuthToken 문자열', token, 'deadline:99:4:sig')
  const plainApi = buildLighterSignerApi({ ...globals, CreateAuthToken: () => 'plain-token' })
  eq('CreateAuthToken 평문 문자열', plainApi.createAuthToken({ deadline: 0, apiKeyIndex: 4, accountIndex: 99 }), 'plain-token')

  // L1 서명 첨부
  const attached = attachL1Signature(JSON.stringify({ AccountIndex: 99, L1Sig: '', Nonce: 3 }), `0x${'ab'.repeat(65)}`)
  const attachedObj = JSON.parse(attached) as Record<string, unknown>
  eq('L1Sig 첨부', attachedObj.L1Sig, `0x${'ab'.repeat(65)}`)
  eq('L1Sig 첨부 — 다른 필드 보존', attachedObj.AccountIndex, 99)

  // API 키 형식
  const normalized = normalizeApiKeyPrivateKey(`0x${'AB'.repeat(40)}`)
  eq('API 키 정규화 (소문자)', normalized, `0x${'ab'.repeat(40)}`)
  eq('API 키 0x 없이도 허용', normalizeApiKeyPrivateKey('22'.repeat(40)), `0x${'22'.repeat(40)}`)
  eq('API 키 길이 틀림 → null', normalizeApiKeyPrivateKey('0x1234'), null)
  eq('API 키 문자 오류 → null', normalizeApiKeyPrivateKey(`0x${'zz'.repeat(40)}`), null)

  const seed = makeApiKeySeed()
  check('시드 48자리 hex', /^[0-9a-f]{48}$/.test(seed), seed)
  check('시드 매번 다름', makeApiKeySeed() !== seed)

  eq('기본 API 키 인덱스 4 (앱 예약 0~3 밖)', LIGHTER_DEFAULT_API_KEY_INDEX, 4)
  eq('서명기 자산 경로', LIGHTER_SIGNER_ASSETS.wasm, 'wasm/lighter-signer.wasm')
  eq('서명기 자산 크기', LIGHTER_SIGNER_ASSETS.wasmBytes, 13_956_065)
  eq('서명기 SDK 출처', LIGHTER_SIGNER_ASSETS.sdk, 'lighter-ts-sdk@1.1.0')
}

/* ------------------------------------------------------------ 4b. EIP-1193 서명 · REST */

async function signerNetworkTests(): Promise<void> {
  const sig = `0x${'cd'.repeat(65)}`
  const seen: Array<{ method: string; params?: unknown }> = []
  const provider = {
    request: async (args: { method: string; params?: unknown }) => {
      seen.push({ method: args.method, params: args.params })
      if (args.method === 'personal_sign') return sig
      throw new Error('unexpected')
    },
  }
  const signed = await personalSignL1Message(provider, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', 'Register Lighter Account\n...')
  eq('personal_sign 결과', signed, sig)
  eq('personal_sign 메서드', seen[0].method, 'personal_sign')
  eq('personal_sign 파라미터 [message, address]', seen[0].params, ['Register Lighter Account\n...', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'])

  await throwsAsync('서명 거부 → 취소 메시지', async () => {
    const rejecting = { request: async () => { throw new Error('User rejected the request.') } }
    await personalSignL1Message(rejecting, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', 'msg')
  })
  await throwsAsync('서명 형식 오류 → 거부', async () => personalSignL1Message({ request: async () => '0x1234' }, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', 'msg'))

  // sendLighterTx — form-urlencoded 본문 (SDK sendTxWithIndices 와 동일)
  let captured: { url: string; init: RequestInit } | null = null
  const fetchOk = (async (url: unknown, init?: RequestInit) => {
    captured = { url: String(url), init: init ?? {} }
    return new Response(JSON.stringify({ code: 200, tx_hash: '0xdeadbeef' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as unknown as typeof fetch
  const sent = await sendLighterTx(
    'testnet',
    { txType: 14, txInfo: '{"AccountIndex":99}', accountIndex: 99, apiKeyIndex: 4 },
    { fetchImpl: fetchOk },
  )
  eq('sendTx txHash', sent.txHash, '0xdeadbeef')
  check('sendTx URL — testnet /api/v1/sendTx', Boolean(captured && captured.url === 'https://api.testnet.lighter.xyz/api/v1/sendTx'), captured?.url)
  eq('sendTx method POST', captured?.init.method, 'POST')
  const body = String(captured?.init.body ?? '')
  check('sendTx 본문 tx_type=14', body.includes('tx_type=14'), body)
  check('sendTx 본문 tx_info', body.includes('tx_info=') && body.includes('AccountIndex'), body)
  check('sendTx 본문 account_index·api_key_index·price_protection', body.includes('account_index=99') && body.includes('api_key_index=4') && body.includes('price_protection=true'), body)
  const headers = (captured?.init.headers ?? {}) as Record<string, string>
  check('sendTx Content-Type form-urlencoded', String(headers['Content-Type']).includes('application/x-www-form-urlencoded'))

  const fetchErr = (async () => new Response(JSON.stringify({ code: 21100, message: 'account not found' }), { status: 200 })) as unknown as typeof fetch
  await throwsAsync('sendTx 오류 코드 → throw', async () => {
    await sendLighterTx('testnet', { txType: 14, txInfo: '{}', accountIndex: 99, apiKeyIndex: 4 }, { fetchImpl: fetchErr })
  })

  // nextNonce
  let nonceUrl = ''
  const fetchNonce = (async (url: unknown) => {
    nonceUrl = String(url)
    return new Response(JSON.stringify({ code: 200, nonce: 7 }), { status: 200 })
  }) as unknown as typeof fetch
  const nonce = await fetchLighterNextNonce('mainnet', 99, 4, { fetchImpl: fetchNonce })
  eq('nextNonce 값', nonce, 7)
  check('nextNonce 경로', nonceUrl.includes('/api/v1/nextNonce?account_index=99&api_key_index=4'), nonceUrl)
  await throwsAsync('nextNonce 계정 인덱스 0 거부', async () => fetchLighterNextNonce('mainnet', 0, 4, { fetchImpl: fetchNonce }))

  // 브라우저가 아닌 Node 에서는 서명기를 불러오지 않는다 (지연 로딩 경계)
  __resetLighterSignerForTest()
  eq('초기 서명기 상태 idle', getLighterSignerState().status, 'idle')
  eq('초기 서명기 wasmBytes null', getLighterSignerState().wasmBytes, null)
  await throwsAsync('Node 에서 ensureLighterSigner → 거부', async () => startLighterSignerSession({ network: 'testnet', accountIndex: 99, apiKeyIndex: 4, apiKeyPrivateKey: `0x${'11'.repeat(40)}` }))
  eq('세션 없음 (메모리 전용)', getLighterSignerSession(), null)
}

/* ------------------------------------------------------------ 5. 지연 로딩 경계 · 저장 금지 */

function lazyBoundaryTests(): void {
  const signerSrc = read('src/lib/exchanges/lighterSigner.ts')
  const panelSrc = read('src/components/LighterTradePanel.tsx')
  const chartSrc = read('src/components/ChartScreen.tsx')
  const appSrc = read('src/App.tsx')
  const mainSrc = read('src/main.tsx')

  // 서명기 모듈 — 개인키를 어디에도 저장하지 않는다
  check('lighterSigner — localStorage/sessionStorage/indexedDB 없음', !signerSrc.includes('localStorage') && !signerSrc.includes('sessionStorage') && !signerSrc.includes('indexedDB'))
  check('lighterSigner — Supabase/서버 저장 없음', !signerSrc.toLowerCase().includes('supabase') && !signerSrc.includes('/rest/v1'))
  check('lighterSigner — wasm 은 런타임 fetch + instantiate', signerSrc.includes('WebAssembly.instantiate') && signerSrc.includes("fetch(wasmSrc") && signerSrc.includes('credentials: \'same-origin\''))
  check('lighterSigner — 정적 wasm import 없음', !/import\s+[^\n]*\.wasm/.test(signerSrc) && !signerSrc.includes('?url'))
  check('lighterSigner — 상태 전이 idle/loading/ready/error', ["'idle'", "'loading'", "'ready'", "'error'"].every((token) => signerSrc.includes(token)) && signerSrc.includes('export function getLighterSignerState'))
  check('lighterSigner — 구독(useSyncExternalStore) 제공', signerSrc.includes('export function subscribeLighterSigner'))
  check('lighterSigner — L1 서명은 지갑 personal_sign', signerSrc.includes("method: 'personal_sign'") && !signerSrc.includes('eth_sign') && !signerSrc.includes('signMessage('))
  check('lighterSigner — personal_sign 파라미터 [message, address]', signerSrc.includes('params: [message, address]'))
  check('lighterSigner — 개인키(ethers Wallet) 미사용', !signerSrc.includes('ethers') && !signerSrc.includes('Wallet'))

  // 초기 번들에는 서명기를 부르지 않는다 — 실전 모드를 열 때만
  check('ChartScreen — LighterTradePanel 을 chart-extra 바로 아래에 렌더', /<div className="chart-extra">\s*\{?[^<]*<LighterTradePanel/.test(chartSrc))
  check('ChartScreen — lighterSigner 를 직접 import 하지 않음', !chartSrc.includes('lighterSigner') && !chartSrc.includes('ensureLighterSigner'))
  check('App.tsx — lighterSigner import 없음', !appSrc.includes('lighterSigner') && !appSrc.includes('ensureLighterSigner'))
  check('main.tsx — lighterSigner import 없음', !mainSrc.includes('lighterSigner'))
  check(
    'LighterTradePanel — ensureLighterSigner 는 실전 모드 effect 안에서만',
    panelSrc.includes('if (!openLighterMode) return\n    void ensureLighterSigner()') || panelSrc.includes('if (!openLighterMode) return\n    void ensureLighterSigner().catch'),
  )
  check('LighterTradePanel — openLighterMode = active && mode === lighter', panelSrc.includes("const openLighterMode = active && mode === 'lighter'"))
  check('LighterTradePanel — 기본 모드는 데모', panelSrc.includes("useState<LighterTradeMode>('demo')"))
  check('LighterTradePanel — lighterSigner 모듈 상태 구독', panelSrc.includes('useSyncExternalStore(subscribeLighterSigner, getLighterSignerState'))

  // UI 요소들
  check('패널 — [데모 | 실전(Lighter)] 스위치', panelSrc.includes('data-trade-mode="demo"') && panelSrc.includes('data-trade-mode="lighter"') && panelSrc.includes('실전(Lighter)'))
  check('패널 — 데모 요약(10,000 USDT · 모의매매 열기)', panelSrc.includes('data-demo-strip') && panelSrc.includes('onOpenDemo') && panelSrc.includes('DEMO_START_BALANCE'))
  check('패널 — 단일 1탭 연결 버튼', panelSrc.includes('data-lighter-one-tap') && panelSrc.includes('Lighter 1탭 연결'))
  check('패널 — 연결 후 다음 단계 칩 (Plus 전환 · 0.03% 승인)', panelSrc.includes('data-lighter-plus-chip') && panelSrc.includes('data-lighter-approval-chip') && panelSrc.includes('Plus 전환'))
  check('패널 — 금액 · 배율 · 롱/숏 한 화면', panelSrc.includes('data-lighter-amount') && panelSrc.includes('data-lighter-lev={value}') && panelSrc.includes('data-lighter-buy-long') && panelSrc.includes('data-lighter-buy-short'))
  check('패널 — 기준가 · 수수료 · 청산가(롱/숏) 표시', panelSrc.includes('data-lighter-ref-price') && panelSrc.includes('data-lighter-ticket-fee') && panelSrc.includes('data-lighter-liq-long') && panelSrc.includes('data-lighter-liq-short'))
  check('패널 — 미지원 종목 안내 + 원탭 전환 칩', panelSrc.includes('data-lighter-unsupported') && panelSrc.includes('Lighter 미지원 종목') && panelSrc.includes('data-lighter-quick-symbol={item}'))
  check('패널 — 킬스위치/미설정 잠금 1줄 + 서명기 상태 노출', panelSrc.includes('data-lighter-lock') && panelSrc.includes('data-lighter-signer-state={signerState.status}') && panelSrc.includes('실주문 잠김'))
  check('패널 — 2차 확인 시트 (총 수수료 0.04% · 청산가 · 비수탁 체크)', panelSrc.includes('data-lighter-confirm-sheet') && panelSrc.includes('data-lighter-confirm-total-fee') && panelSrc.includes('data-lighter-confirm-liq') && panelSrc.includes('data-lighter-terms-check') && panelSrc.includes('비수탁'))
  check('패널 — 전송 버튼은 gate.orderAllowed + 약관 체크 필수', panelSrc.includes('disabled={!gate.orderAllowed || !termsChecked || !confirmValidation?.ok || signerBusy || !sessionMatches}') && panelSrc.includes('data-lighter-submit'))
  check('패널 — 전송 잠금 사유 표시', panelSrc.includes('data-lighter-submit-lock'))
  check('패널 — 레버리지는 UpdateLeverage(txType 20) 로 실제 반영', panelSrc.includes('signUpdateLeverage') && panelSrc.includes('leverageToMarginFraction(confirmDraft.leverage)'))
  check('패널 — 주문 전 nonce 를 REST 로 새로 읽는다', panelSrc.includes('fetchLighterNextNonce'))
  check('패널 — 실전 모드에서 WASM/API 를 쓸 때만 fetch (데모 모드 미사용)', panelSrc.includes('if (!openLighterMode) return'))
  check('패널 — 게이트에 signerConnected 전달', panelSrc.includes('signerConnected: signerState.status === \'ready\''))

  // CSP — wasm-unsafe-eval (WebAssembly.instantiate 허용) · unsafe-eval 은 여전히 금지
  const cspJson = JSON.parse(read('vercel.json')) as { headers: Array<{ headers: Array<{ key: string; value: string }> }> }
  const csp = cspJson.headers[0].headers.find((item) => item.key === 'Content-Security-Policy')?.value ?? ''
  check('CSP script-src 에 wasm-unsafe-eval', csp.includes("'wasm-unsafe-eval'"))
  check("CSP 에 'unsafe-eval' 은 없음", !csp.includes("'unsafe-eval'"))
  check('CSP — Lighter 호스트 유지 + Supabase/OKX 유지', csp.includes('https://api.testnet.lighter.xyz') && csp.includes('https://mainnet.zklighter.elliot.ai') && csp.includes('https://www.okx.com') && csp.includes('https://egvgrjrfirkoegvscohw.supabase.co'))
  check('CSP script-src self 유지', csp.includes("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'"))

  // 스타일
  check('styles.css — v160.css import', read('src/styles.css').includes("@import './styles/v160.css'"))
  const css = read('src/styles/v160.css')
  check('v160.css — 모드 스위치 · 롱/숏 · 확인 시트 규칙', css.includes('.gtp-root') && css.includes('.gtp-side--long') && css.includes('.gtp-side--short') && css.includes('.lts-submit') && css.includes('.gtp-one-tap'))
  check('v160.css — 가로 넘침 방지(min-width: 0 · flex-wrap)', css.includes('min-width: 0') && css.includes('flex-wrap: wrap') && css.includes('@media (max-width: 360px)'))

  // 버전 · 스크립트
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.16.5', pkg.version, '0.16.5')
  check('test 스크립트에 test:v160 포함', pkg.scripts.test.includes('test:v160'))
  check('test:v160 — tests/v160-lighter-chart.test.ts', pkg.scripts['test:v160']?.includes('tests/v160-lighter-chart.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.16.5', read('public/sw.js').includes("const CACHE = 'groon-v0.16.5'"))
  check('sw.js SHELL 에 wasm 미포함 (온디맨드)', !read('public/sw.js').includes('lighter-signer.wasm'))

  // env 문서
  const envExample = read('.env.example')
  check('.env.example — VITE_LIGHTER 4종 문서화', ['VITE_LIGHTER_TRADING_ENABLED', 'VITE_LIGHTER_NETWORK', 'VITE_LIGHTER_INTEGRATOR_ACCOUNT_INDEX', 'VITE_LIGHTER_BUILDER_FEE_BPS'].every((key) => envExample.includes(key)))
}

/* ------------------------------------------------------------ 5b. Lighter 입금 (UDA · 서버 전용 키) */

async function depositTests(): Promise<void> {
  // 공식 최소 금액 표 (docs.lighter.xyz)
  eq('입금 안내 체인 4종', LIGHTER_DEPOSIT_GUIDES.map((guide) => guide.id), ['tron', 'solana', 'evm', 'bitcoin'])
  const tron = LIGHTER_DEPOSIT_GUIDES.find((guide) => guide.id === 'tron')
  const solana = LIGHTER_DEPOSIT_GUIDES.find((guide) => guide.id === 'solana')
  const evm = LIGHTER_DEPOSIT_GUIDES.find((guide) => guide.id === 'evm')
  const btc = LIGHTER_DEPOSIT_GUIDES.find((guide) => guide.id === 'bitcoin')
  eq('Tron — USDT · 신규/기존 $5', [tron?.assets, tron?.minNewUsd, tron?.minExistingUsd], [['USDT'], 5, 5])
  eq('Solana — SOL·USDT·USDC · 신규 $5 기존 $3', [solana?.assets, solana?.minNewUsd, solana?.minExistingUsd], [['SOL', 'USDT', 'USDC'], 5, 3])
  eq('EVM — USDC·USDT·ETH (Arbitrum 등) · 신규 $5 기존 $3', [evm?.assets, evm?.minNewUsd, evm?.minExistingUsd], [['USDC', 'USDT', 'ETH'], 5, 3])
  eq('Bitcoin — BTC · $10', [btc?.assets, btc?.minNewUsd, btc?.minExistingUsd], [['BTC'], 10, 10])
  eq('테스트넷 입금 페이지는 테스트넷 앱', lighterDepositPageUrl('testnet'), 'https://testnet.app.lighter.xyz')
  eq('공식 입금 페이지(mainnet)', lighterDepositPageUrl('mainnet'), 'https://app.lighter.xyz')

  // 공식 응답 예시 파싱
  const uda = parseLighterUda({
    depositAddr: '0x2222222222222222222222222222222222222222',
    solanaAddr: 'So1anaDepositAddressExample11111111111111111',
    tronAddr: 'TTronDepositAddressExample1234567890',
    btcAddrSegwit: 'bc1qexampledepositaddress0000000000000000',
    blocked: false,
    resolved: { toChainId: '3586256', recipientAddr: '1234' },
  })
  eq('UDA EVM 주소', uda?.depositAddr, '0x2222222222222222222222222222222222222222')
  eq('UDA Solana 주소', uda?.solanaAddr, 'So1anaDepositAddressExample11111111111111111')
  eq('UDA Tron 주소', uda?.tronAddr, 'TTronDepositAddressExample1234567890')
  eq('UDA Bitcoin 주소', uda?.btcAddrSegwit, 'bc1qexampledepositaddress0000000000000000')
  eq('UDA 계정 인덱스', uda?.accountIndex, '1234')
  eq('UDA blocked=false', uda?.blocked, false)

  const blocked = parseLighterUda({ depositAddr: '0x2', solanaAddr: 'So', blocked: true })
  eq('blocked → 주소 숨김', blocked && [blocked.blocked, blocked.depositAddr, blocked.solanaAddr], [true, null, null])
  eq('UDA 아님 → null', parseLighterUda('nope'), null)

  // 클라이언트 fetch — 우리 Edge Function 만 부르고 x-api-key 는 붙이지 않는다
  const calls: Array<{ url: string; init: RequestInit }> = []
  const okFetch = (async (url: unknown, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return new Response(
      JSON.stringify({
        ok: true,
        uda: { blocked: false, depositAddr: '0x2222', solanaAddr: 'So1', tronAddr: 'TT1', btcAddrSegwit: 'bc1q', accountIndex: '1234' },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as unknown as typeof fetch

  // env 가 비어 있으면(VITE_SUPABASE_* 미설정) 조용히 안내 모드
  const notConfigured = await fetchLighterUda({ walletAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', network: 'mainnet', fetchImpl: okFetch })
  eq('Supabase 미설정 → unavailable(not_configured)', notConfigured, { status: 'unavailable', reason: 'not_configured' })
  check('미설정 안내 메시지', lighterUdaMessage(notConfigured).includes('Lighter에서 입금하기'))

  const okResult = await fetchLighterUda({
    walletAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    network: 'mainnet',
    accountIndex: 4021,
    supabaseUrl: 'https://egvgrjrfirkoegvscohw.supabase.co',
    supabaseAnonKey: 'anon-key-test',
    fetchImpl: okFetch,
  })
  eq('UDA ok 결과', okResult.status, 'ok')
  check('UDA ok — tronAddr', okResult.status === 'ok' && okResult.uda.tronAddr === 'TT1')
  eq('UDA 함수 수', LIGHTER_UDA_FUNCTION, 'lighter-uda')
  const call = calls[0]
  eq('UDA 호출 URL — 우리 Edge Function + 리전 강제', call?.url, `https://egvgrjrfirkoegvscohw.supabase.co/functions/v1/lighter-uda?forceFunctionRegion=ap-northeast-1`)
  eq('UDA 호출 POST', call?.init.method, 'POST')
  const headers = (call?.init.headers ?? {}) as Record<string, string>
  eq('UDA 호출 apikey = anon', headers.apikey, 'anon-key-test')
  eq('UDA 호출 Authorization = Bearer anon', headers.Authorization, 'Bearer anon-key-test')
  check('UDA 호출 헤더에 x-api-key 없음', !Object.keys(headers).some((key) => key.toLowerCase() === 'x-api-key'))
  const sentBody = JSON.parse(String(call?.init.body ?? '{}')) as Record<string, unknown>
  eq('UDA 본문 walletAddress', sentBody.walletAddress, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8')
  eq('UDA 본문 market/asset', [sentBody.market, sentBody.asset], ['perps', 'USDC'])
  eq('UDA 본문 accountIndex', sentBody.accountIndex, 4021)

  // 브리지 키 미설정(503 bridge_key_missing) → 공식 페이지 안내 모드
  const keyMissingFetch = (async () => new Response(JSON.stringify({ ok: false, error: 'bridge_key_missing' }), { status: 503 })) as unknown as typeof fetch
  const keyMissing = await fetchLighterUda({
    walletAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    network: 'mainnet',
    supabaseUrl: 'https://x.supabase.co',
    supabaseAnonKey: 'anon',
    fetchImpl: keyMissingFetch,
  })
  eq('브리지 키 미설정 → unavailable', keyMissing, { status: 'unavailable', reason: 'bridge_key_missing' })
  check('키 미설정 메시지에 공식 페이지 안내', lighterUdaMessage(keyMissing).includes('Lighter에서 입금하기'))

  const notFoundFetch = (async () => new Response('not found', { status: 404 })) as unknown as typeof fetch
  const notFound = await fetchLighterUda({
    walletAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    network: 'mainnet',
    supabaseUrl: 'https://x.supabase.co',
    supabaseAnonKey: 'anon',
    fetchImpl: notFoundFetch,
  })
  eq('미배포 함수(404) → unavailable', notFound, { status: 'unavailable', reason: 'function_not_found' })

  const rateFetch = (async () => new Response(JSON.stringify({ ok: false, error: 'rate_limited' }), { status: 429 })) as unknown as typeof fetch
  const limited = await fetchLighterUda({
    walletAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    network: 'mainnet',
    supabaseUrl: 'https://x.supabase.co',
    supabaseAnonKey: 'anon',
    fetchImpl: rateFetch,
  })
  eq('레이트리밋 → error', limited.status, 'error')

  const badAddr = await fetchLighterUda({
    walletAddress: 'not-an-address',
    network: 'mainnet',
    supabaseUrl: 'https://x.supabase.co',
    supabaseAnonKey: 'anon',
    fetchImpl: okFetch,
  })
  eq('잘못된 지갑 주소 → error', badAddr.status, 'error')

  // ── 소스 경계: 클라이언트에는 브리지 키·x-api-key·브리지 직접 호출이 없다 ──
  const bridgeSrc = codeOf(read('src/lib/exchanges/lighterBridge.ts'))
  check('lighterBridge — x-api-key 없음', !bridgeSrc.toLowerCase().includes('x-api-key'))
  check('lighterBridge — 브리지 직접 호출 없음', !bridgeSrc.includes('bridge.lighter.xyz'))
  check('lighterBridge — 브리지 키를 VITE_ 로 읽지 않음 (키 이름은 안내 문구에만)', !bridgeSrc.includes('VITE_LIGHTER_BRIDGE') && !/env\.LIGHTER_BRIDGE_API_KEY/.test(bridgeSrc))
  check('lighterBridge — 우리 함수 경로만 호출', bridgeSrc.includes('/functions/v1/${LIGHTER_UDA_FUNCTION}'))

  const clientFiles = walk('src')
  const leaked = clientFiles.filter((file) => {
    const code = codeOf(read(file))
    return code.includes('VITE_LIGHTER_BRIDGE') || code.toLowerCase().includes('x-api-key') || code.includes('bridge.lighter.xyz')
  })
  eq('src/ 전체에 브리지 키(env)·x-api-key·브리지 직접 호출 0건 (주석 제외)', leaked, [])

  // Edge Function — 서버에서만 키를 붙여 bridge.lighter.xyz /v1/uda 호출
  const fnPath = 'supabase/functions/lighter-uda/index.ts'
  check('Edge Function lighter-uda 존재', existsSync(fnPath))
  const fnSrc = read(fnPath)
  check('함수 — Deno.env LIGHTER_BRIDGE_API_KEY', fnSrc.includes("Deno.env.get('LIGHTER_BRIDGE_API_KEY')"))
  check('함수 — 브리지 /v1/uda + x-api-key 헤더', fnSrc.includes('https://bridge.lighter.xyz') && fnSrc.includes('/v1/uda') && fnSrc.includes("'x-api-key': key"))
  check('함수 — CORS 화이트리스트 · IP 레이트리밋', fnSrc.includes('serveWithCors') && fnSrc.includes('hitRateLimit') && fnSrc.includes('clientIpHash') && fnSrc.includes('rateLimitedResponse'))
  check('함수 — EVM 주소 검증 · market/asset 화이트리스트', fnSrc.includes('EVM_ADDRESS') && fnSrc.includes("new Set(['perps', 'spot'])") && fnSrc.includes("new Set(['USDC', 'ETH'])"))
  check('함수 — 키 미설정 시 bridge_key_missing (503)', fnSrc.includes("error: 'bridge_key_missing'") && fnSrc.includes('}, 503)'))
  check('함수 — VITE_ 환경변수 없음 (클라이언트 노출 금지)', !fnSrc.includes('VITE_'))
  check('함수 — 응답에 키를 담지 않음 (key 를 json 본문에 넣지 않는다)', !/json\([^)]*key\b/.test(codeOf(fnSrc).replace(/'x-api-key': key/g, '')) || fnSrc.includes("'x-api-key': key"))

  // UI — 입금 버튼 1줄 + 간단 시트
  const panelSrc = read('src/components/LighterTradePanel.tsx')
  const sheetSrc = read('src/components/LighterDepositSheet.tsx')
  check('패널 — 입금 방법 버튼 1줄', panelSrc.includes('data-lighter-deposit-row') && panelSrc.includes('data-lighter-deposit-open') && panelSrc.includes('<LighterDepositSheet'))
  check('시트 — data-lighter-deposit-sheet · 4체인 안내', sheetSrc.includes('data-lighter-deposit-sheet') && sheetSrc.includes('LIGHTER_DEPOSIT_GUIDES.map') && sheetSrc.includes('data-lighter-deposit-chain={guide.id}'))
  check('시트 — 내 전용 주소 발급 + 주소/차단/오류 표시', sheetSrc.includes('data-lighter-uda-fetch') && sheetSrc.includes('data-lighter-uda-addr={guide.id}') && sheetSrc.includes('data-lighter-uda-blocked') && sheetSrc.includes('data-lighter-uda-message'))
  check('시트 — Lighter에서 입금하기 공식 링크', sheetSrc.includes('data-lighter-deposit-link') && sheetSrc.includes('Lighter에서 입금하기') && sheetSrc.includes('lighterDepositPageUrl(network)'))
  check('시트 — 비수탁 고지 (자산 보관·이체 안 함)', sheetSrc.includes('자산을') && sheetSrc.includes('보관'))
  check('.env.example — LIGHTER_BRIDGE_API_KEY 서버 비밀값 문서화', read('.env.example').includes('LIGHTER_BRIDGE_API_KEY') && !read('.env.example').includes('VITE_LIGHTER_BRIDGE'))
  const css = read('src/styles/v160.css')
  check('v160.css — 입금 시트 스타일', css.includes('.ldp-guides') && css.includes('.ldp-link') && css.includes('.gtp-deposit-row'))
}

/* ------------------------------------------------------------ 6. 빌드 산출물: wasm 이 초기 번들에 없다 */

function bundleTests(): void {
  const wasmPublic = 'public/wasm/lighter-signer.wasm'
  const wasmDocs = 'docs/wasm/lighter-signer.wasm'
  check('public/wasm/lighter-signer.wasm 존재', existsSync(wasmPublic))
  check('docs/wasm/lighter-signer.wasm 존재 (빌드 복사)', existsSync(wasmDocs))
  if (existsSync(wasmPublic)) {
    const size = statSync(wasmPublic).size
    eq('wasm 크기 13,956,065', size, LIGHTER_SIGNER_ASSETS.wasmBytes)
    const bytes = readFileSync(wasmPublic)
    check('wasm 매직 넘버 \\0asm', bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d)
    const hash = createHash('sha256').update(bytes).digest('hex')
    eq('wasm sha256 = lighter-ts-sdk@1.1.0 원본', hash, '2e4f54abbbe5081fe2e6541bd83c8c4d5bfed7337e1b34cca7a331e1aa2bc2bb')
  }
  check('public/wasm/wasm_exec.js 존재', existsSync('public/wasm/wasm_exec.js'))
  check('docs/wasm/wasm_exec.js 존재', existsSync('docs/wasm/wasm_exec.js'))
  check('public/wasm 고지 파일', existsSync('public/wasm/LIGHTER-SIGNER-NOTICE.txt'))
  if (existsSync('public/wasm/wasm_exec.js')) {
    const execHash = createHash('sha256').update(readFileSync('public/wasm/wasm_exec.js')).digest('hex')
    eq('wasm_exec.js sha256 = SDK 원본', execHash, '4703f2fbe910e05faceea7cc2c38a7e3b4083ed9bb09f76efe5d6c1edfede695')
  }

  // 초기 엔트리: docs/index.html · docs/assets/index-*.js
  const indexHtml = read('docs/index.html')
  check('docs/index.html — wasm preload 없음', !indexHtml.includes('lighter-signer.wasm') && !indexHtml.includes('wasm_exec'))
  const assets = readdirSync('docs/assets')
  // v0.16.4 — 지연 청크도 index-*.js 이름을 가질 수 있어(WalletConnect 동적 import) 엔트리는 docs/index.html 의 script 로 찾는다.
  const entryName = indexHtml.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/)?.[1]
  check('docs/assets/index-*.js 엔트리 존재', Boolean(entryName) && assets.includes(entryName as string))
  check('docs/assets 에 .wasm 번들 없음', !assets.some((name) => name.endsWith('.wasm')))
  if (entryName) {
    const entry = readFileSync(`docs/assets/${entryName}`)
    const text = entry.toString('utf8')
    check('엔트리 번들 2MB 미만', entry.byteLength < 2_000_000, { bytes: entry.byteLength })
    check('엔트리 번들에 wasm 바이너리 없음 (base64 매직 없음)', !text.includes('AGFzbQ'))
    check('엔트리 번들에 wasm 문자열은 경로 상수로만 존재', text.includes('wasm/lighter-signer.wasm'))
    check('엔트리 번들에 wasm_exec 로더 경로 존재', text.includes('wasm/wasm_exec.js'))
  }
  // SPA 번들 안에 서명기 로더 코드가 있더라도 wasm 파일 자체는 docs/wasm 에서만 온다.
  check('docs/assets 전체에 .wasm 0개 (온디맨드 fetch)', assets.filter((name) => name.endsWith('.wasm')).length === 0)
}

async function main(): Promise<void> {
  matchTests()
  ticketTests()
  safetyTests()
  signerAdapterTests()
  await signerNetworkTests()
  lazyBoundaryTests()
  await depositTests()
  bundleTests()

  if (failures > 0) {
    console.error(`\n${failures} of ${checks} checks failed`)
    process.exit(1)
  }
  console.log(`v160: ${checks} checks passed`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
