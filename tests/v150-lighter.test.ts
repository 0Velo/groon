/* Groon v0.15.0 — Lighter Perp DEX 빌더 연동 모듈
 *
 *  ① 설정·킬스위치: 기본값 잠금(enabled=false · testnet · integrator=null) · 수수료 단위 0.03% ↔ 300/1e6
 *  ② 게이트: Standard 비영구 수수료 차단 · 킬스위치 · 미설정 integrator · systemConfig 한도 · 서명 엔진 미연결
 *  ③ 수수료·청산 추정: Plus 0.01% + 빌더 0.03% = 0.04% · maker 0% 빌더
 *  ④ 주문 검증: 소수점·최소 수량/금액·슬리피지 상한·승인 상태·만료
 *  ⑤ 요청 빌더: CreateOrder(txType 14 · self-trade (0,0) 강제 · integrator 3필드) · ApproveIntegrator(txType 45 · L1 서명 요건)
 *  ⑥ 공식 문서 fixture 파서 · UI/배선/버전 회귀 검사
 *  + 버전: package.json 0.15.0 · sw.js 캐시 groon-v0.15.0 · test:v150 등록
 */
import { readFileSync } from 'node:fs'
import {
  LIGHTER_APPROVAL_DAYS_DEFAULT,
  LIGHTER_FEE_TICK_MAX,
  LIGHTER_MAX_TIMESTAMP,
  LIGHTER_TIER_RATES,
  approvalExpiryFromNow,
  bpsToFeeValue,
  evaluateLighterGate,
  feeValueToBps,
  feeValueToPercent,
  feeValueToRate,
  formatFeePercent,
  normalizeLighterTier,
  parseBuilderFeeBps,
  parseIntegratorIndex,
  parseLighterConfig,
  parseLighterNetwork,
  resolveLighterConfig,
  tierAllowsBuilderFee,
} from '../src/lib/exchanges/lighterConfig'
import {
  LIGHTER_ATTRIBUTE_KEYS,
  LIGHTER_SAFE_SELF_TRADE_MODE,
  LIGHTER_TX_TYPE_APPROVE_INTEGRATOR,
  LIGHTER_TX_TYPE_CREATE_ORDER,
  buildChangeAccountTierPreview,
  buildLighterApproveIntegratorRequest,
  buildLighterOrderRequest,
  buildLighterRevokeIntegratorRequest,
  countDecimals,
  estimateLighterOrderFees,
  estimateLiquidationPrice,
  integratorApprovalStatus,
  maxLeverageForMarket,
  parseAccountsByL1Address,
  parseLighterAccount,
  parseLighterAccountLimits,
  parseLighterFeeTiers,
  parseLighterMarket,
  parseLighterSystemConfig,
  parseLighterTrades,
  scaleToInt,
  shortAddress,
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

function throws(name: string, fn: () => unknown): void {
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
  defaultInitialMarginFraction: 100,
  minInitialMarginFraction: 100,
  maintenanceMarginFraction: 50,
  takerFee: 0,
  makerFee: 0,
}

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

/* ------------------------------------------------------------ 1. 설정 · 킬스위치 · 단위 */

function configTests(): void {
  // 기본값은 잠금 — 환경변수가 없으면 킬스위치 OFF · testnet · integrator 미설정.
  const defaults = parseLighterConfig({})
  eq('기본 킬스위치 OFF', defaults.enabled, false)
  eq('기본 네트워크 testnet', defaults.network, 'testnet')
  eq('기본 integrator 미설정(null)', defaults.integratorAccountIndex, null)
  eq('기본 빌더 수수료 3 bps', defaults.builderFeeBps, 3)
  eq('기본 빌더 수수료 fee_value 300', defaults.builderFeeValue, 300)
  eq('기본 승인 90일', defaults.approvalDays, LIGHTER_APPROVAL_DAYS_DEFAULT)
  eq('기본 설정 오류 없음', defaults.configErrors, [])
  check('resolveLighterConfig() 기본도 잠금', resolveLighterConfig().enabled === false && resolveLighterConfig().integratorAccountIndex === null)

  // 수수료 단위 변환: 0.03% = 3 bps = 300 / 1e6
  eq('bpsToFeeValue(3) = 300', bpsToFeeValue(3), 300)
  eq('bpsToFeeValue(0.1) = 10 (테스트넷 캡)', bpsToFeeValue(0.1), 10)
  eq('bpsToFeeValue(10) = 1000 (mainnet 캡)', bpsToFeeValue(10), 1000)
  eq('feeValueToBps(300) = 3', feeValueToBps(300), 3)
  near('feeValueToPercent(300) = 0.03%', feeValueToPercent(300), 0.03, 1e-12)
  near('feeValueToRate(300) = 0.0003', feeValueToRate(300), 0.0003, 1e-12)
  eq('formatFeePercent(300) = 0.03%', formatFeePercent(300), '0.03%')
  eq('formatFeePercent(40) = 0.004%', formatFeePercent(40), '0.004%')
  eq('formatFeePercent(100) = 0.01%', formatFeePercent(100), '0.01%')

  // 킬스위치 — 'true' 만 ON
  eq('킬스위치 "true" 만 ON', parseLighterConfig({ VITE_LIGHTER_TRADING_ENABLED: 'true' }).enabled, true)
  eq('킬스위치 "1" 은 OFF', parseLighterConfig({ VITE_LIGHTER_TRADING_ENABLED: '1' }).enabled, false)
  eq('킬스위치 "yes" 는 OFF', parseLighterConfig({ VITE_LIGHTER_TRADING_ENABLED: 'yes' }).enabled, false)

  // 네트워크 — mainnet 만 명시 시 mainnet, 오타는 testnet + 오류
  eq('네트워크 mainnet 명시', parseLighterNetwork('mainnet').network, 'mainnet')
  eq('네트워크 MAINNET 대문자', parseLighterNetwork(' MAINNET ').network, 'mainnet')
  eq('네트워크 누락 → testnet', parseLighterNetwork(undefined).network, 'testnet')
  eq('네트워크 오타 → testnet', parseLighterNetwork('mainet').network, 'testnet')
  check('네트워크 오타는 오류 기록', Boolean(parseLighterNetwork('mainet').error))

  // integrator index — 없거나 0·문자열이면 null
  eq('integrator 1234', parseIntegratorIndex('1234').index, 1234)
  eq('integrator 빈 값 → null', parseIntegratorIndex('').index, null)
  eq('integrator 미설정 → null', parseIntegratorIndex(undefined).index, null)
  eq('integrator 0 거부', parseIntegratorIndex('0').index, null)
  eq('integrator 음수 거부', parseIntegratorIndex('-5').index, null)
  eq('integrator 문자 거부', parseIntegratorIndex('0x1234').index, null)
  eq('integrator 소수 거부', parseIntegratorIndex('12.5').index, null)
  check('integrator 0 오류 기록', Boolean(parseIntegratorIndex('0').error))

  // 빌더 수수료 — 0~10 bps · 0.0001% 단위
  eq('수수료 0 bps 허용(추적 전용)', parseBuilderFeeBps('0').feeValue, 0)
  eq('수수료 3 → 300', parseBuilderFeeBps('3').feeValue, 300)
  eq('수수료 10 → 1000', parseBuilderFeeBps('10').feeValue, 1000)
  eq('수수료 11 bps 거부', parseBuilderFeeBps('11').feeValue, 0)
  check('수수료 11 bps 오류 기록', Boolean(parseBuilderFeeBps('11').error))
  eq('수수료 음수 거부', parseBuilderFeeBps('-1').feeValue, 0)
  eq('수수료 3.555 bps(정수 단위 아님) 거부', parseBuilderFeeBps('3.555').feeValue, 0)
  check('수수료 3.555 오류 기록', Boolean(parseBuilderFeeBps('3.555').error))

  // 승인 만료
  eq('approvalExpiryFromNow 90일', approvalExpiryFromNow(NOW, 90), NOW + 90 * DAY)
  eq('approvalExpiry 상한 2^48-1', approvalExpiryFromNow(LIGHTER_MAX_TIMESTAMP - 1000, 90), LIGHTER_MAX_TIMESTAMP)
}

/* ------------------------------------------------------------ 2. 게이트 (킬스위치 · 미설정 · 티어 · 한도) */

function gateTests(): void {
  const enabled = parseLighterConfig(ENABLED_ENV)

  // 기본 설정 — 모든 잠금
  const locked = evaluateLighterGate(parseLighterConfig({}), {
    systemMaxFeeValue: 1000,
    tier: 'plus',
    signerConnected: true,
  })
  eq('기본 게이트 승인 불가', locked.approvalAllowed, false)
  eq('기본 게이트 주문 불가', locked.orderAllowed, false)
  check('기본 게이트 — 킬스위치 잠금', locked.locks.some((item) => item.code === 'KILL_SWITCH_OFF'))
  check('기본 게이트 — integrator 미설정 잠금', locked.locks.some((item) => item.code === 'INTEGRATOR_INDEX_MISSING'))
  check('기본 게이트 네트워크는 testnet', locked.network === 'testnet')

  // 킬스위치 off → integrator 다 있어도 막힘
  const off = evaluateLighterGate(parseLighterConfig({ ...ENABLED_ENV, VITE_LIGHTER_TRADING_ENABLED: 'false' }), {
    systemMaxFeeValue: 1000,
    tier: 'plus',
    signerConnected: true,
  })
  eq('킬스위치 OFF 주문 불가', off.orderAllowed, false)
  check('킬스위치 OFF 코드', off.locks.some((item) => item.code === 'KILL_SWITCH_OFF'))

  // integrator 미설정 → 승인·주문 불가
  const noIndex = evaluateLighterGate(
    parseLighterConfig({ ...ENABLED_ENV, VITE_LIGHTER_INTEGRATOR_ACCOUNT_INDEX: '' }),
    { systemMaxFeeValue: 1000, tier: 'plus', signerConnected: true },
  )
  eq('integrator 미설정 승인 불가', noIndex.approvalAllowed, false)
  eq('integrator 미설정 주문 불가', noIndex.orderAllowed, false)
  check('integrator 미설정 코드', noIndex.locks.some((item) => item.code === 'INTEGRATOR_INDEX_MISSING'))

  // Standard 계정 — 비영구 수수료(300) 차단
  const standard = evaluateLighterGate(enabled, { systemMaxFeeValue: 1000, tier: 'standard', signerConnected: true })
  eq('Standard 승인 요청은 가능(티어와 별개)', standard.approvalAllowed, true)
  eq('Standard 주문 불가', standard.orderAllowed, false)
  eq('Standard tierOk false', standard.tierOk, false)
  check('Standard 잠금 코드 TIER_REQUIRES_PLUS', standard.locks.some((item) => item.code === 'TIER_REQUIRES_PLUS'))

  // 티어 미확인
  const unknownTier = evaluateLighterGate(enabled, { systemMaxFeeValue: 1000, tier: null, signerConnected: true })
  eq('티어 미확인 주문 불가', unknownTier.orderAllowed, false)
  check('티어 미확인 코드 TIER_NOT_VERIFIED', unknownTier.locks.some((item) => item.code === 'TIER_NOT_VERIFIED'))

  // Plus + signer 미연결 → v0.15.0 기본 (읽기·준비 모드)
  const plusNoSigner = evaluateLighterGate(enabled, { systemMaxFeeValue: 1000, tier: 'plus', signerConnected: false })
  eq('Plus 승인 가능', plusNoSigner.approvalAllowed, true)
  eq('서명 엔진 미연결 주문 불가', plusNoSigner.orderAllowed, false)
  check('서명 엔진 미연결 코드', plusNoSigner.locks.some((item) => item.code === 'SIGNER_NOT_CONNECTED'))

  // 모든 조건 충족 (대조군 — 게이트가 실제로 열릴 수 있는지)
  const open = evaluateLighterGate(enabled, { systemMaxFeeValue: 1000, tier: 'plus', signerConnected: true })
  eq('모든 조건 충족 시 승인 가능', open.approvalAllowed, true)
  eq('모든 조건 충족 시 주문 가능', open.orderAllowed, true)
  eq('모든 조건 충족 시 잠금 0', open.locks.length, 0)

  const adv = evaluateLighterGate(enabled, { systemMaxFeeValue: 1000, tier: 'advanced', signerConnected: true })
  eq('Advanced 도 주문 가능', adv.orderAllowed, true)

  // 테스트넷 systemConfig 캡(10) 보다 300 이 큼 → mainnet 수수료를 testnet 에서 승인 불가
  const testnetCap = evaluateLighterGate(
    parseLighterConfig({ ...ENABLED_ENV, VITE_LIGHTER_NETWORK: 'testnet' }),
    { systemMaxFeeValue: 10, tier: 'plus', signerConnected: true },
  )
  eq('테스트넷 캡 초과 승인 불가', testnetCap.approvalAllowed, false)
  check('테스트넷 캡 초과 코드', testnetCap.locks.some((item) => item.code === 'FEE_OVER_SYSTEM_CAP'))
  // 테스트넷 수수료 0.1bps(10) 는 허용
  const testnetOk = evaluateLighterGate(
    parseLighterConfig({ ...ENABLED_ENV, VITE_LIGHTER_NETWORK: 'testnet', VITE_LIGHTER_BUILDER_FEE_BPS: '0.1' }),
    { systemMaxFeeValue: 10, tier: 'plus', signerConnected: true },
  )
  eq('테스트넷 캡 이하 승인 가능', testnetOk.approvalAllowed, true)

  // systemConfig 미확인 → 승인 불가
  const noCap = evaluateLighterGate(enabled, { systemMaxFeeValue: null, tier: 'plus', signerConnected: true })
  eq('systemConfig 없으면 승인 불가', noCap.approvalAllowed, false)
  check('systemConfig 미확인 코드', noCap.locks.some((item) => item.code === 'SYSTEM_CAP_UNKNOWN'))

  // 수수료 0(추적 전용)은 Standard 도 가능
  const zeroFee = parseLighterConfig({ ...ENABLED_ENV, VITE_LIGHTER_BUILDER_FEE_BPS: '0' })
  const zeroGate = evaluateLighterGate(zeroFee, { systemMaxFeeValue: 1000, tier: 'standard', signerConnected: true })
  eq('수수료 0 은 Standard 도 주문 가능', zeroGate.orderAllowed, true)
  eq('tierAllowsBuilderFee standard·0 = true', tierAllowsBuilderFee('standard', 0), true)
  eq('tierAllowsBuilderFee standard·300 = false', tierAllowsBuilderFee('standard', 300), false)
  eq('tierAllowsBuilderFee plus·300 = true', tierAllowsBuilderFee('plus', 300), true)
  eq('tierAllowsBuilderFee null·300 = false', tierAllowsBuilderFee(null, 300), false)

  // 잘못된 설정(수수료 11 bps) → CONFIG_INVALID 로 잠김
  const bad = evaluateLighterGate(parseLighterConfig({ ...ENABLED_ENV, VITE_LIGHTER_BUILDER_FEE_BPS: '11' }), {
    systemMaxFeeValue: 1000,
    tier: 'plus',
    signerConnected: true,
  })
  eq('잘못된 수수료 설정 승인 불가', bad.approvalAllowed, false)
  check('CONFIG_INVALID 코드', bad.locks.some((item) => item.code === 'CONFIG_INVALID'))

  // 문서 기준 계정 요율
  near('Plus maker 0.004%', LIGHTER_TIER_RATES.plus.maker, 0.00004, 1e-12)
  near('Plus taker 0.01%', LIGHTER_TIER_RATES.plus.taker, 0.0001, 1e-12)
  near('Advanced maker 0.004%', LIGHTER_TIER_RATES.advanced.maker, 0.00004, 1e-12)
  near('Advanced taker 0.028%', LIGHTER_TIER_RATES.advanced.taker, 0.00028, 1e-12)
  eq('Standard maker 0', LIGHTER_TIER_RATES.standard.maker, 0)
  eq('Standard taker 0', LIGHTER_TIER_RATES.standard.taker, 0)
  eq('normalizeLighterTier premium_3 → advanced', normalizeLighterTier('premium_3'), 'advanced')
  eq('normalizeLighterTier advanced → advanced', normalizeLighterTier('advanced'), 'advanced')
  eq('normalizeLighterTier plus → plus', normalizeLighterTier('plus'), 'plus')
  eq('normalizeLighterTier standard → standard', normalizeLighterTier('standard'), 'standard')
  eq('normalizeLighterTier 모르는 값 → null', normalizeLighterTier('vip'), null)
}

/* ------------------------------------------------------------ 3. 수수료 · 청산가 추정 */

function feeTests(): void {
  const taker = estimateLighterOrderFees({ notional: 1000, tier: 'plus', builderFeeValue: 300, orderKind: 'taker' })
  near('Plus 테이커 Lighter 수수료 0.01% = $0.10', taker.lighterFee, 0.1, 1e-9)
  near('빌더 수수료 0.03% = $0.30', taker.builderFee, 0.3, 1e-9)
  near('합계 $0.40', taker.totalFee, 0.4, 1e-9)
  near('합계 요율 0.04%', taker.totalFeeRate, 0.0004, 1e-12)

  const maker = estimateLighterOrderFees({ notional: 1000, tier: 'plus', builderFeeValue: 300, orderKind: 'maker' })
  near('Plus 메이커 Lighter 0.004% = $0.04', maker.lighterFee, 0.04, 1e-9)
  eq('메이커 빌더 수수료 0', maker.builderFee, 0)
  near('메이커 합계 $0.04', maker.totalFee, 0.04, 1e-9)

  near('롱 청산가 (100 · 10x · mmr 6%) = 96', estimateLiquidationPrice({ side: 'long', entryPrice: 100, leverage: 10, maintenanceMarginFraction: 600 }), 96, 1e-9)
  near('숏 청산가 (100 · 10x · mmr 6%) = 104', estimateLiquidationPrice({ side: 'short', entryPrice: 100, leverage: 10, maintenanceMarginFraction: 600 }), 104, 1e-9)
  eq('청산가 가격 0 → null', estimateLiquidationPrice({ side: 'long', entryPrice: 0, leverage: 10, maintenanceMarginFraction: 50 }), null)

  eq('최대 레버리지 — minInitial 100 → 100x', maxLeverageForMarket(BTC_TESTNET), 100)
  eq('최대 레버리지 — minInitial 1000 → 10x', maxLeverageForMarket({ ...BTC_TESTNET, minInitialMarginFraction: 1000 }), 10)
}

/* ------------------------------------------------------------ 4. 주문 검증 */

function validationContext(overrides: Partial<Parameters<typeof validateLighterOrder>[1]> = {}) {
  const config = parseLighterConfig(ENABLED_ENV)
  const gate = evaluateLighterGate(config, { systemMaxFeeValue: 1000, tier: 'plus', signerConnected: true })
  return {
    config,
    gate,
    market: BTC_TESTNET,
    tier: 'plus' as const,
    approvedIntegrators: [APPROVED],
    referencePrice: 46000,
    now: NOW,
    ...overrides,
  }
}

function validationTests(): void {
  // 정상 주문
  const ok = validateLighterOrder({ side: 'long', size: '0.001', price: '46000.5', leverage: 10 }, validationContext())
  eq('정상 주문 ok', ok.ok, true)
  eq('정상 주문 sizeInt', ok.sizeInt, 100)
  eq('정상 주문 priceInt', ok.priceInt, 460005)
  near('정상 주문 notional', ok.notional, 46.0005, 1e-9)
  near('정상 주문 증거금', ok.margin, 4.60005, 1e-9)
  near('정상 주문 총 수수료 0.04%', ok.fees?.totalFee ?? null, 46.0005 * 0.0004, 1e-9)
  near('정상 주문 청산가 근사', ok.liquidationPrice, 46000.5 * (1 - 0.1 + 0.005), 1e-6)
  eq('정상 주문 최대 레버리지', ok.maxLeverage, 100)

  // Standard 차단
  const standard = validateLighterOrder(
    { side: 'long', size: '0.001', price: '46000.5', leverage: 10 },
    validationContext({ tier: 'standard' }),
  )
  eq('Standard 주문 차단', standard.ok, false)
  check('Standard 오류 코드', standard.issues.some((item) => item.code === 'TIER_REQUIRES_PLUS'))

  const unknownTier = validateLighterOrder(
    { side: 'long', size: '0.001', price: '46000.5', leverage: 10 },
    validationContext({ tier: null }),
  )
  check('티어 미확인 차단', unknownTier.issues.some((item) => item.code === 'TIER_NOT_VERIFIED'))

  // 승인 없음 / 만료 / 상한 부족 / 4곳 초과
  const missing = validateLighterOrder(
    { side: 'long', size: '0.001', price: '46000.5', leverage: 10 },
    validationContext({ approvedIntegrators: [] }),
  )
  check('승인 없음 → APPROVAL_MISSING', missing.issues.some((item) => item.code === 'APPROVAL_MISSING'))

  const expired = validateLighterOrder(
    { side: 'long', size: '0.001', price: '46000.5', leverage: 10 },
    validationContext({ approvedIntegrators: [{ ...APPROVED, approvalExpiry: NOW - 1 }] }),
  )
  check('승인 만료 → APPROVAL_EXPIRED', expired.issues.some((item) => item.code === 'APPROVAL_EXPIRED'))

  const lowCap = validateLighterOrder(
    { side: 'long', size: '0.001', price: '46000.5', leverage: 10 },
    validationContext({ approvedIntegrators: [{ ...APPROVED, maxPerpsTakerFee: 200 }] }),
  )
  check('승인 상한 부족 → APPROVAL_CAP_TOO_LOW', lowCap.issues.some((item) => item.code === 'APPROVAL_CAP_TOO_LOW'))

  const others: LighterApprovedIntegrator[] = [1, 2, 3, 4].map((n) => ({ ...APPROVED, accountIndex: 9000 + n }))
  const full = validateLighterOrder(
    { side: 'long', size: '0.001', price: '46000.5', leverage: 10 },
    validationContext({ approvedIntegrators: others }),
  )
  check('4곳 초과 → APPROVAL_LIMIT', full.issues.some((item) => item.code === 'APPROVAL_LIMIT'))

  // 킬스위치 / integrator 미설정
  const offConfig = parseLighterConfig({ ...ENABLED_ENV, VITE_LIGHTER_TRADING_ENABLED: 'false' })
  const offGate = evaluateLighterGate(offConfig, { systemMaxFeeValue: 1000, tier: 'plus', signerConnected: true })
  const offResult = validateLighterOrder(
    { side: 'long', size: '0.001', price: '46000.5', leverage: 10 },
    validationContext({ config: offConfig, gate: offGate }),
  )
  check('킬스위치 OFF → KILL_SWITCH_OFF', offResult.issues.some((item) => item.code === 'KILL_SWITCH_OFF'))

  const noIdxConfig = parseLighterConfig({ ...ENABLED_ENV, VITE_LIGHTER_INTEGRATOR_ACCOUNT_INDEX: '' })
  const noIdxGate = evaluateLighterGate(noIdxConfig, { systemMaxFeeValue: 1000, tier: 'plus', signerConnected: true })
  const noIdxResult = validateLighterOrder(
    { side: 'long', size: '0.001', price: '46000.5', leverage: 10 },
    validationContext({ config: noIdxConfig, gate: noIdxGate }),
  )
  check('integrator 미설정 → INTEGRATOR_INDEX_MISSING', noIdxResult.issues.some((item) => item.code === 'INTEGRATOR_INDEX_MISSING'))

  // 소수점 · 최소 수량 · 최소 금액
  const tooManyDecimals = validateLighterOrder(
    { side: 'long', size: '0.000001', price: '46000.5', leverage: 10 },
    validationContext(),
  )
  check('수량 소수점 초과 → SIZE_DECIMALS', tooManyDecimals.issues.some((item) => item.code === 'SIZE_DECIMALS'))

  const tooSmall = validateLighterOrder({ side: 'long', size: '0.0001', price: '46000.5', leverage: 10 }, validationContext())
  check('최소 수량 미만 → SIZE_TOO_SMALL', tooSmall.issues.some((item) => item.code === 'SIZE_TOO_SMALL'))

  const smallNotional = validateLighterOrder({ side: 'long', size: '0.0002', price: '500', leverage: 10 }, validationContext())
  check('최소 금액 미만 → NOTIONAL_TOO_SMALL', smallNotional.issues.some((item) => item.code === 'NOTIONAL_TOO_SMALL'))

  const badSize = validateLighterOrder({ side: 'long', size: 'abc', price: '46000.5', leverage: 10 }, validationContext())
  check('수량 비숫자 → SIZE_INVALID', badSize.issues.some((item) => item.code === 'SIZE_INVALID'))

  const priceDecimals = validateLighterOrder({ side: 'long', size: '0.001', price: '46000.51', leverage: 10 }, validationContext())
  check('가격 소수점 초과 → PRICE_DECIMALS', priceDecimals.issues.some((item) => item.code === 'PRICE_DECIMALS'))

  // 슬리피지 상한 1% (maxSlippageBps 100)
  const longSlip = validateLighterOrder({ side: 'long', size: '0.001', price: '46500', leverage: 10 }, validationContext())
  check('롱 슬리피지 초과 → SLIPPAGE_EXCEEDED', longSlip.issues.some((item) => item.code === 'SLIPPAGE_EXCEEDED'))
  const shortSlip = validateLighterOrder({ side: 'short', size: '0.001', price: '45500', leverage: 10 }, validationContext())
  check('숏 슬리피지 초과 → SLIPPAGE_EXCEEDED', shortSlip.issues.some((item) => item.code === 'SLIPPAGE_EXCEEDED'))
  const shortOk = validateLighterOrder({ side: 'short', size: '0.001', price: '45990', leverage: 10 }, validationContext())
  eq('숏 슬리피지 이내 ok', shortOk.ok, true)

  // 레버리지
  const highLev = validateLighterOrder({ side: 'long', size: '0.001', price: '46000.5', leverage: 101 }, validationContext())
  check('최대 레버리지 초과 → LEVERAGE_TOO_HIGH', highLev.issues.some((item) => item.code === 'LEVERAGE_TOO_HIGH'))
  const zeroLev = validateLighterOrder({ side: 'long', size: '0.001', price: '46000.5', leverage: 0 }, validationContext())
  check('레버리지 0 → LEVERAGE_TOO_HIGH', zeroLev.issues.some((item) => item.code === 'LEVERAGE_TOO_HIGH'))

  // 소수점 카운트 · 정수 스케일
  eq('countDecimals("0.00100") = 3', countDecimals('0.00100'), 3)
  eq('countDecimals("12") = 0', countDecimals('12'), 0)
  eq('countDecimals("1e-5") = null', countDecimals('1e-5'), null)
  eq('scaleToInt(0.001, 5) = 100', scaleToInt('0.001', 5), 100)
  eq('scaleToInt(0.000001, 5) = null', scaleToInt('0.000001', 5), null)
  eq('integratorApprovalStatus 승인됨', integratorApprovalStatus([APPROVED], 1234, 300, NOW), 'approved')
  eq('integratorApprovalStatus 미승인', integratorApprovalStatus([], 1234, 300, NOW), 'not_approved')
  eq('integratorApprovalStatus 만료', integratorApprovalStatus([{ ...APPROVED, approvalExpiry: NOW - 1 }], 1234, 300, NOW), 'expired')
  eq('integratorApprovalStatus 상한 부족', integratorApprovalStatus([{ ...APPROVED, maxPerpsTakerFee: 100 }], 1234, 300, NOW), 'cap_too_low')
}

/* ------------------------------------------------------------ 5. 요청 빌더 (CreateOrder · ApproveIntegrator) */

function builderTests(): void {
  const order = buildLighterOrderRequest({
    market: BTC_TESTNET,
    side: 'long',
    size: '0.001',
    price: '46000.5',
    clientOrderIndex: 12345,
    nonce: 7,
    apiKeyIndex: 4,
    accountIndex: 99,
    integratorAccountIndex: 1234,
    integratorTakerFee: 300,
  })
  eq('주문 txType 14', order.txType, LIGHTER_TX_TYPE_CREATE_ORDER)
  eq('주문 txType 14 값', order.txType, 14)
  eq('주문 MarketIndex', order.txInfo.MarketIndex, 4096)
  eq('주문 BaseAmount 정수 스케일', order.txInfo.BaseAmount, 100)
  eq('주문 Price 정수 스케일', order.txInfo.Price, 460005)
  eq('롱 IsAsk 0', order.txInfo.IsAsk, 0)
  eq('IOC 지정가 Type 0', order.txInfo.Type, 0)
  eq('IOC TimeInForce 0', order.txInfo.TimeInForce, 0)
  eq('IOC OrderExpiry 0', order.txInfo.OrderExpiry, 0)
  eq('주문 AccountIndex', order.txInfo.AccountIndex, 99)
  eq('주문 ApiKeyIndex', order.txInfo.ApiKeyIndex, 4)
  eq('주문 Nonce', order.txInfo.Nonce, 7)
  // 빌더 3필드
  eq('L2 속성 — IntegratorAccountIndex(1)', order.txInfo.L2Attributes[String(LIGHTER_ATTRIBUTE_KEYS.integratorAccountIndex)], 1234)
  eq('L2 속성 — IntegratorTakerFee(2)', order.txInfo.L2Attributes['2'], 300)
  eq('L2 속성 — IntegratorMakerFee(3) 0', order.txInfo.L2Attributes['3'], 0)
  // self-trade mode (0,0) 강제
  eq('self-trade behavior(6) = 0 강제', order.txInfo.L2Attributes['6'], 0)
  eq('self-trade equality(7) = 0 강제', order.txInfo.L2Attributes['7'], 0)
  eq('selfTradeMode [0,0]', order.selfTradeMode, [0, 0])
  eq('LIGHTER_SAFE_SELF_TRADE_MODE [0,0]', [...LIGHTER_SAFE_SELF_TRADE_MODE], [0, 0])

  const shortOrder = buildLighterOrderRequest({
    market: BTC_TESTNET,
    side: 'short',
    size: '0.001',
    price: '46000.5',
    clientOrderIndex: 12346,
    nonce: 8,
    apiKeyIndex: 4,
    accountIndex: 99,
    integratorAccountIndex: 1234,
    integratorTakerFee: 300,
  })
  eq('숏 IsAsk 1', shortOrder.txInfo.IsAsk, 1)

  throws('빌더 인덱스 0 이면 주문 빌더 거부', () =>
    buildLighterOrderRequest({
      market: BTC_TESTNET,
      side: 'long',
      size: '0.001',
      price: '46000.5',
      clientOrderIndex: 1,
      nonce: 1,
      apiKeyIndex: 4,
      accountIndex: 99,
      integratorAccountIndex: 0,
      integratorTakerFee: 300,
    }),
  )
  throws('수량 소수점 초과면 빌더 거부', () =>
    buildLighterOrderRequest({
      market: BTC_TESTNET,
      side: 'long',
      size: '0.000001',
      price: '46000.5',
      clientOrderIndex: 1,
      nonce: 1,
      apiKeyIndex: 4,
      accountIndex: 99,
      integratorAccountIndex: 1234,
      integratorTakerFee: 300,
    }),
  )
  throws('최소 수량 미만이면 빌더 거부', () =>
    buildLighterOrderRequest({
      market: BTC_TESTNET,
      side: 'long',
      size: '0.0001',
      price: '46000.5',
      clientOrderIndex: 1,
      nonce: 1,
      apiKeyIndex: 4,
      accountIndex: 99,
      integratorAccountIndex: 1234,
      integratorTakerFee: 300,
    }),
  )
  throws('수수료 1000 초과는 빌더 거부', () =>
    buildLighterOrderRequest({
      market: BTC_TESTNET,
      side: 'long',
      size: '0.001',
      price: '46000.5',
      clientOrderIndex: 1,
      nonce: 1,
      apiKeyIndex: 4,
      accountIndex: 99,
      integratorAccountIndex: 1234,
      integratorTakerFee: LIGHTER_FEE_TICK_MAX + 1,
    }),
  )

  // ApproveIntegrator
  const expiry = NOW + 90 * DAY
  const approve = buildLighterApproveIntegratorRequest({
    integratorAccountIndex: 1234,
    maxPerpsTakerFee: 300,
    maxPerpsMakerFee: 300,
    approvalExpiry: expiry,
    accountIndex: 99,
    apiKeyIndex: 4,
    nonce: 7,
    now: NOW,
  })
  eq('승인 txType 45', approve.txType, LIGHTER_TX_TYPE_APPROVE_INTEGRATOR)
  eq('승인 txType 45 값', approve.txType, 45)
  eq('승인 빌더 계정', approve.txInfo.IntegratorAccountIndex, 1234)
  eq('승인 최대 테이커 300', approve.txInfo.MaxPerpsTakerFee, 300)
  eq('승인 최대 메이커 300', approve.txInfo.MaxPerpsMakerFee, 300)
  eq('승인 최대 spot 0', approve.txInfo.MaxSpotTakerFee, 0)
  eq('승인 만료', approve.txInfo.ApprovalExpiry, expiry)
  eq('다른 L1 소유주 + 수수료 > 0 → L1 서명 필요', approve.requiresL1Signature, true)
  eq('취소 아님', approve.isRevocation, false)

  const sameOwner = buildLighterApproveIntegratorRequest({
    integratorAccountIndex: 1234,
    maxPerpsTakerFee: 300,
    maxPerpsMakerFee: 300,
    approvalExpiry: expiry,
    accountIndex: 99,
    apiKeyIndex: 4,
    nonce: 7,
    now: NOW,
    sameOwner: true,
  })
  eq('같은 L1 소유주면 L1 서명 불필요', sameOwner.requiresL1Signature, false)

  const revoke = buildLighterRevokeIntegratorRequest({
    integratorAccountIndex: 1234,
    accountIndex: 99,
    apiKeyIndex: 4,
    nonce: 8,
    now: NOW,
  })
  eq('취소 — isRevocation', revoke.isRevocation, true)
  eq('취소 — 모든 수수료 0', revoke.txInfo.MaxPerpsTakerFee, 0)
  eq('취소 — 만료 0', revoke.txInfo.ApprovalExpiry, 0)
  eq('취소 — L1 서명 불필요', revoke.requiresL1Signature, false)

  throws('수수료 있는데 만료 0 → 거부', () =>
    buildLighterApproveIntegratorRequest({
      integratorAccountIndex: 1234,
      maxPerpsTakerFee: 300,
      maxPerpsMakerFee: 300,
      approvalExpiry: 0,
      accountIndex: 99,
      apiKeyIndex: 4,
      nonce: 7,
      now: NOW,
    }),
  )
  throws('수수료 1001 → 거부', () =>
    buildLighterApproveIntegratorRequest({
      integratorAccountIndex: 1234,
      maxPerpsTakerFee: 1001,
      maxPerpsMakerFee: 300,
      approvalExpiry: expiry,
      accountIndex: 99,
      apiKeyIndex: 4,
      nonce: 7,
      now: NOW,
    }),
  )
  throws('과거 만료 → 거부', () =>
    buildLighterApproveIntegratorRequest({
      integratorAccountIndex: 1234,
      maxPerpsTakerFee: 300,
      maxPerpsMakerFee: 300,
      approvalExpiry: NOW - 1,
      accountIndex: 99,
      apiKeyIndex: 4,
      nonce: 7,
      now: NOW,
    }),
  )
  throws('만료 상한 초과 → 거부', () =>
    buildLighterApproveIntegratorRequest({
      integratorAccountIndex: 1234,
      maxPerpsTakerFee: 300,
      maxPerpsMakerFee: 300,
      approvalExpiry: LIGHTER_MAX_TIMESTAMP + 1,
      accountIndex: 99,
      apiKeyIndex: 4,
      nonce: 7,
      now: NOW,
    }),
  )
  throws('빌더 인덱스 0 승인 요청 거부', () =>
    buildLighterApproveIntegratorRequest({
      integratorAccountIndex: 0,
      maxPerpsTakerFee: 300,
      maxPerpsMakerFee: 300,
      approvalExpiry: expiry,
      accountIndex: 99,
      apiKeyIndex: 4,
      nonce: 7,
      now: NOW,
    }),
  )

  const tierPreview = buildChangeAccountTierPreview(99, 'plus')
  eq('changeAccountTier 미리보기 경로', tierPreview.path, '/api/v1/changeAccountTier')
  eq('changeAccountTier 미리보기 tier', tierPreview.body.new_tier, 'plus')
  eq('changeAccountTier 미리보기 인증 필요 표시', tierPreview.auth, 'api-key-auth-token')
}

/* ------------------------------------------------------------ 6. 공식 응답 fixture 파서 */

function parserTests(): void {
  // 실측 응답 모양 (2026-12-22 · api.testnet.lighter.xyz / mainnet.zklighter.elliot.ai)
  const accounts = parseAccountsByL1Address({
    code: 200,
    l1_address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    sub_accounts: [{ code: 0, account_type: 0, index: 888, l1_address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', collateral: '10194.426821', available_balance: '', status: 1 }],
  })
  eq('accountsByL1Address 파싱', accounts.length, 1)
  eq('accountsByL1Address index', accounts[0].index, 888)
  near('accountsByL1Address collateral', accounts[0].collateral, 10194.426821, 1e-6)

  const snapshot = parseLighterAccount({
    code: 200,
    accounts: [
      {
        index: 99,
        l1_address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
        status: 1,
        collateral: '1000',
        available_balance: '900',
        total_asset_value: '1000',
        positions: [
          { market_id: 0, symbol: 'BTC', sign: 1, position: '0.01', avg_entry_price: '46000', position_value: '460', unrealized_pnl: '12.5', liquidation_price: '41000', margin_mode: 0, allocated_margin: '46' },
          { market_id: 1, symbol: 'ETH', sign: -1, position: '0', avg_entry_price: '0' },
        ],
        approved_integrators: [
          { account_index: 1234, name: 'Groon', max_perps_taker_fee: 300, max_perps_maker_fee: 300, max_spot_taker_fee: 0, max_spot_maker_fee: 0, approval_expiry: 1797974400 },
        ],
      },
    ],
  })
  check('account 파싱됨', snapshot !== null)
  eq('account index', snapshot?.index, 99)
  eq('position 1개만 (0 수량 제외)', snapshot?.positions.length, 1)
  eq('position symbol', snapshot?.positions[0].symbol, 'BTC')
  eq('approved_integrators 파싱', snapshot?.approvedIntegrators.length, 1)
  eq('approval_expiry 초 → ms 보정', snapshot?.approvedIntegrators[0].approvalExpiry, 1797974400 * 1000)
  eq('integration cap', snapshot?.approvedIntegrators[0].maxPerpsTakerFee, 300)

  const market = parseLighterMarket({
    symbol: 'BTC',
    market_id: 4096,
    market_type: 'perp',
    status: 'active',
    min_base_amount: '0.00020',
    min_quote_amount: '10.000000',
    size_decimals: 5,
    price_decimals: 1,
    last_trade_price: 46056.1,
    mark_price: '46056.1',
    index_price: '46056.1',
    default_initial_margin_fraction: 100,
    min_initial_margin_fraction: 100,
    maintenance_margin_fraction: 50,
    taker_fee: '0.0000',
    maker_fee: '0.0000',
  })
  eq('market 파싱 symbol', market?.symbol, 'BTC')
  eq('market active', market?.active, true)
  eq('market minBase 0.0002', market?.minBaseAmount, 0.0002)
  eq('market sizeDecimals 5', market?.sizeDecimals, 5)
  eq('market priceDecimals 1', market?.priceDecimals, 1)
  eq('market maxLeverage 100', market ? maxLeverageForMarket(market) : 0, 100)
  eq('비활성 마켓은 active=false', parseLighterMarket({ symbol: 'HYUNDAI', market_id: 141, status: 'inactive', size_decimals: 6, price_decimals: 0 })?.active, false)

  const sysMain = parseLighterSystemConfig({ code: 200, max_integrator_perps_taker_fee: 1000, max_integrator_perps_maker_fee: 1000, max_integrator_spot_taker_fee: 10000, max_integrator_spot_maker_fee: 10000 })
  eq('mainnet systemConfig 캡 1000 (10 bps)', sysMain.maxIntegratorPerpsTakerFee, 1000)
  const sysTest = parseLighterSystemConfig({ code: 200, max_integrator_perps_taker_fee: 10, max_integrator_perps_maker_fee: 10, max_integrator_spot_taker_fee: 10000, max_integrator_spot_maker_fee: 20 })
  eq('testnet systemConfig 캡 10 (0.1 bps)', sysTest.maxIntegratorPerpsTakerFee, 10)

  const tiers = parseLighterFeeTiers({
    code: 200,
    user_tiers: [
      { name: 'standard', level: 1, maker_fee_ticks: 0, taker_fee_ticks: 0, taker_latency_ms: 300 },
      { name: 'plus', level: 2, maker_fee_ticks: 40, taker_fee_ticks: 100, taker_latency_ms: 300 },
      { name: 'advanced', level: 20, maker_fee_ticks: 40, taker_fee_ticks: 280, taker_latency_ms: 140 },
    ],
  })
  eq('feeTiers 3종', tiers.length, 3)
  eq('Plus maker tick 40', tiers[1].makerFeeTicks, 40)
  eq('Plus taker tick 100', tiers[1].takerFeeTicks, 100)

  eq('accountLimits plus', parseLighterAccountLimits({ user_tier: 'plus', user_tier_name: 'plus', current_maker_fee_tick: 40, current_taker_fee_tick: 100 }).tier, 'plus')
  eq('accountLimits premium → advanced', parseLighterAccountLimits({ user_tier: 'premium', user_tier_name: 'premium_3' }).tier, 'advanced')
  eq('accountLimits standard', parseLighterAccountLimits({ user_tier: 'standard', user_tier_name: 'standard' }).tier, 'standard')

  const trades = parseLighterTrades(
    {
      code: 200,
      trades: [
        { trade_id: 145, market_id: 0, size: '0.01', price: '46000', usd_amount: '460', ask_account_id: 99, bid_account_id: 5, ask_is_taker: 1, bid_is_taker: 0, timestamp: 1797608496, integrator_fee: '0.138', fee: '0.046' },
      ],
    },
    99,
  )
  eq('trades 파싱', trades.length, 1)
  eq('trades isTaker (ask=본인 · ask_is_taker=1)', trades[0].isTaker, true)
  near('trades integratorFee', trades[0].integratorFee ?? -1, 0.138, 1e-9)
  eq('trades timestamp 초 → ms', trades[0].timestampMs, 1797608496000)

  eq('shortAddress 축약', shortAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8'), '0x7099…79C8')
}

/* ------------------------------------------------------------ 7. UI · 배선 · CSP · 버전 */

function wiringTests(): void {
  const configSrc = read('src/lib/exchanges/lighterConfig.ts')
  const adapterSrc = read('src/lib/exchanges/lighter.ts')
  const sheet = read('src/components/LighterBuilderSheet.tsx')
  const settings = read('src/components/SettingsScreen.tsx')
  const wallet = read('src/components/WalletScreen.tsx')
  const vercel = read('vercel.json')

  // 격리 모듈 3파일
  check('lighterConfig.ts 존재 · 킬스위치 env', configSrc.includes('VITE_LIGHTER_TRADING_ENABLED') && configSrc.includes('VITE_LIGHTER_NETWORK') && configSrc.includes('VITE_LIGHTER_INTEGRATOR_ACCOUNT_INDEX') && configSrc.includes('VITE_LIGHTER_BUILDER_FEE_BPS'))
  check('lighter.ts 존재 · 공식 경로', adapterSrc.includes('/api/v1/accountsByL1Address') && adapterSrc.includes('/api/v1/accountLimits') && adapterSrc.includes('/api/v1/orderBookDetails') && adapterSrc.includes('/api/v1/systemConfig') && adapterSrc.includes('/api/v1/trades'))
  check('lighter.ts — 네트워크는 GET 조회만 (POST 전송·서명 호출 없음)', adapterSrc.includes("method: 'GET'") && !adapterSrc.includes('lighterPostJson') && !adapterSrc.includes('eth_sendTransaction') && !adapterSrc.includes('personal_sign') && !adapterSrc.includes('SignApproveIntegrator('))
  check('lighter.ts — 개인키 저장/수집 없음', !adapterSrc.includes('localStorage') && !adapterSrc.includes('sessionStorage') && !adapterSrc.includes('privateKey'))
  check('가짜 integrator index 하드코딩 없음 (기본 null)', configSrc.includes('integratorAccountIndex: number | null') && configSrc.includes('integratorAccountIndex: integrator.index') && !configSrc.includes("VITE_LIGHTER_INTEGRATOR_ACCOUNT_INDEX: '"))
  check('lighter.ts — self-trade (0,0) 강제', adapterSrc.includes('LIGHTER_SAFE_SELF_TRADE_MODE = [0, 0] as const') && adapterSrc.includes('selfTradeBehaviorMode') && adapterSrc.includes('selfTradeEqualityMode'))
  check('lighter.ts — changeAccountTier 는 미리보기만 (실호출·sendTx 없음)', adapterSrc.includes('buildChangeAccountTierPreview') && !adapterSrc.includes('lighterGetJson<Record<string, unknown>>(\n    network,\n    `${LIGHTER_PATHS.changeAccountTier}') && !adapterSrc.includes('LIGHTER_PATHS.sendTx'))

  // UI 구성 5요소
  check('시트 — 시트 루트 data-lighter-sheet', sheet.includes('data-lighter-sheet'))
  check('시트 — 1 지갑 연결(EIP-1193)', sheet.includes('connectEvmWallet') && sheet.includes('data-lighter-connect') && sheet.includes('data-lighter-no-wallet'))
  check('시트 — 2 티어 조회 · Plus 전환', sheet.includes('data-lighter-tier') && sheet.includes('data-lighter-plus-link') && sheet.includes('fetchLighterAccountLimits') && sheet.includes('changeAccountTier'))
  check('시트 — 3 빌더 수수료 승인 0.03% · 만료 · 취소 고지', sheet.includes('data-lighter-approval') && sheet.includes('formatFeePercent(config.builderFeeValue)') && sheet.includes('언제든 취소') && sheet.includes('data-lighter-approval-preview'))
  check('시트 — 4 주문 3중 안전장치 · 총 수수료 · 청산가', sheet.includes('data-lighter-order') && sheet.includes('data-lighter-confirm') && sheet.includes('data-lighter-total-fee') && sheet.includes('data-lighter-liq') && sheet.includes('data-lighter-terms-check'))
  check('시트 — 5 킬스위치/미설정 잠금 표시', sheet.includes('data-lighter-lock') && sheet.includes('data-lighter-killswitch') && sheet.includes('data-lighter-approval-lock') && sheet.includes('data-lighter-submit-lock'))
  check('시트 — 읽기 전용 토큰은 type=password', sheet.includes('type="password"') && sheet.includes('data-lighter-tier-token'))
  check('시트 — 비수탁 약관 문구', sheet.includes('data-lighter-terms') && sheet.includes('비수탁 고지') && sheet.includes('자산을 보관·이체하지 않아요'))
  check('시트 — 전송 버튼은 gate.orderAllowed + 약관 체크 필수', sheet.includes('disabled={!gate.orderAllowed || !termsChecked}') && sheet.includes('data-lighter-submit'))
  check('시트 — 테스트넷 경고 문구', sheet.includes('Lighter 테스트넷 systemConfig 한도'))
  check('시트 — Plus 기준 합계 0.04% 표시', sheet.includes("effectiveRates.taker") && sheet.includes('빌더 합계'))

  // 진입점 2곳
  check('설정 — Lighter 빌더 연동 행', settings.includes('data-lighter-entry') && settings.includes('<LighterBuilderSheet'))
  check('지갑 — Lighter 빌더 카드', wallet.includes('data-wallet-lighter-entry') && wallet.includes('<LighterBuilderSheet'))

  // CSP — Lighter REST 호스트 허용 (testnet + mainnet)
  const csp = (JSON.parse(vercel) as { headers: Array<{ headers: Array<{ key: string; value: string }> }> }).headers[0].headers.find((item) => item.key === 'Content-Security-Policy')?.value ?? ''
  check('CSP connect-src — testnet Lighter 허용', csp.includes('https://api.testnet.lighter.xyz'))
  check('CSP connect-src — mainnet Lighter 허용', csp.includes('https://mainnet.zklighter.elliot.ai'))
  check('CSP 유지 — 기존 OKX·Supabase·BloFin 허용', csp.includes('https://www.okx.com') && csp.includes('https://egvgrjrfirkoegvscohw.supabase.co') && csp.includes('https://openapi.blofin.com'))

  // CSS · 버전
  check('styles.css — v150.css import', read('src/styles.css').includes("@import './styles/v150.css'"))
  check('v150.css — 가로 넘침 방지 규칙', read('src/styles/v150.css').includes('.lgb-order-grid') && read('src/styles/v150.css').includes('min-width: 0'))

  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.15.0', pkg.version, '0.15.0')
  check('test 스크립트에 test:v150 포함', pkg.scripts.test.includes('test:v150'))
  check('test:v150 — tests/v150-lighter.test.ts', pkg.scripts['test:v150']?.includes('tests/v150-lighter.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.15.0', read('public/sw.js').includes("const CACHE = 'groon-v0.15.0'"))
  check('docs/sw.js — 캐시 groon-v0.15.0', read('docs/sw.js').includes("const CACHE = 'groon-v0.15.0'"))
}

function main(): void {
  configTests()
  gateTests()
  feeTests()
  validationTests()
  builderTests()
  parserTests()
  wiringTests()

  if (failures > 0) {
    console.error(`\n${failures} of ${checks} checks failed`)
    process.exit(1)
  }
  console.log(`v150: ${checks} checks passed`)
}

main()
