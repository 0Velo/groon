/**
 * Groon v0.16.0 — 차트 바로 아래 1화면 Lighter 주문 티켓 계산 (순수 함수).
 *
 *  · 차트 종목(OKX instId `BTC-USDT-SWAP`) → Lighter 마켓 심볼(`BTC`) 매칭
 *  · 입력: 금액(투입 증거금 USDC) · 배율 · 롱/숏 · 기준가(최우선 호가)
 *  · 계산: 수량(마켓 size_decimals 로 내림) · 최악 허용 가격(IOC 지정가, 슬리피지 상한 반영)
 *          · 명목 · Lighter 테이커 0.01% + 빌더 0.03% = 0.04% 수수료 · 예상 청산가(근사)
 */

import { estimateLighterOrderFees, estimateLiquidationPrice, maxLeverageForMarket, type LighterFeeEstimate, type LighterMarket } from './lighter'
import { LIGHTER_MAX_SLIPPAGE_BPS_CAP, type LighterTier } from './lighterConfig'

/** 배율 선택 칩 — 마켓 허용치(최대 배율)만큼만 노출한다. */
export const LIGHTER_LEVERAGE_PRESETS = [2, 5, 10, 20, 25, 50, 100] as const

export function chartInstToLighterSymbol(instId: string): string {
  const trimmed = String(instId ?? '').trim().toUpperCase()
  if (!trimmed) return ''
  const dash = trimmed.indexOf('-')
  return dash === -1 ? trimmed : trimmed.slice(0, dash)
}

export function findLighterMarketForChart(markets: LighterMarket[], instId: string): LighterMarket | null {
  const symbol = chartInstToLighterSymbol(instId)
  if (!symbol) return null
  return markets.find((item) => item.symbol.toUpperCase() === symbol) ?? null
}

/** 레버리지 → Lighter initial margin fraction (1/10000 단위). 5x → 2000. */
export function leverageToMarginFraction(leverage: number): number {
  if (!Number.isFinite(leverage) || leverage <= 0) return 0
  return Math.max(1, Math.floor(10_000 / leverage))
}

/** Lighter 계정 기본 레버리지 = 10,000 / default_initial_margin_fraction (BTC·ETH 20x · SOL 15x). */
export function defaultLeverageForMarket(defaultInitialMarginFraction: number): number {
  if (!Number.isFinite(defaultInitialMarginFraction) || defaultInitialMarginFraction <= 0) return 1
  return Math.max(1, Math.floor(10_000 / defaultInitialMarginFraction))
}

export function leverageChoicesForMarket(market: LighterMarket | null): number[] {
  if (!market) return [2, 5, 10]
  const max = maxLeverageForMarket(market)
  const choices = LIGHTER_LEVERAGE_PRESETS.filter((value) => value <= max)
  if (choices.length > 0) return [...choices]
  return [1]
}

export function pickDefaultLeverage(market: LighterMarket | null): number {
  if (!market) return 5
  const max = maxLeverageForMarket(market)
  if (max >= 10) return 10
  const choices = leverageChoicesForMarket(market)
  return choices[choices.length - 1] ?? 1
}

function roundToDecimals(value: number, decimals: number, mode: 'up' | 'down' | 'nearest'): number {
  const factor = 10 ** Math.max(0, decimals)
  const scaled = value * factor
  const rounded = mode === 'up' ? Math.ceil(scaled - 1e-9) : mode === 'down' ? Math.floor(scaled + 1e-9) : Math.round(scaled)
  return rounded / factor
}

export function formatUnits(value: number, decimals: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  const d = Math.max(0, Math.round(decimals))
  if (d === 0) return String(Math.floor(value + 1e-9))
  const fixed = value.toFixed(d)
  if (!fixed.includes('.')) return fixed
  const trimmed = fixed.replace(/0+$/, '').replace(/\.$/, '')
  return trimmed === '' ? '0' : trimmed
}

export interface LighterTicketIssue {
  code: string
  message: string
}

export interface LighterTicketInput {
  market: LighterMarket
  side: 'long' | 'short'
  /** 투입 증거금 (USDC) */
  amountUsd: number
  leverage: number
  /** 기준가 — 롱은 최우선 매도호가, 숏은 최우선 매수호가. 없으면 마크가. */
  referencePrice: number | null
  /** 허용 슬리피지 (bps) — 최악 허용 가격에 반영. */
  slippageBps: number
  builderFeeValue: number
  tier: LighterTier | null
}

export interface LighterTicket {
  ok: boolean
  issues: LighterTicketIssue[]
  symbol: string
  side: 'long' | 'short'
  referencePrice: number
  /** 최악 허용 가격 (IOC 지정가) */
  worstPrice: number
  worstPriceStr: string
  size: number
  sizeStr: string
  notional: number
  margin: number
  leverage: number
  maxLeverage: number
  fees: LighterFeeEstimate | null
  liquidationPrice: number | null
}

export function computeLighterTicket(input: LighterTicketInput): LighterTicket {
  const { market, side } = input
  const issues: LighterTicketIssue[] = []
  const maxLeverage = maxLeverageForMarket(market)
  const markPrice = market.markPrice > 0 ? market.markPrice : market.lastTradePrice
  const referencePrice = input.referencePrice && input.referencePrice > 0 ? input.referencePrice : markPrice
  const leverage = Number.isFinite(input.leverage) ? Math.max(0, Math.floor(input.leverage)) : 0
  const amount = Number.isFinite(input.amountUsd) ? input.amountUsd : 0
  const slippageBps = Math.min(LIGHTER_MAX_SLIPPAGE_BPS_CAP, Math.max(0, input.slippageBps))

  if (!(amount > 0)) issues.push({ code: 'AMOUNT_INVALID', message: '금액을 0보다 크게 입력해 주세요' })
  if (!(leverage >= 1) || leverage > maxLeverage) {
    issues.push({ code: 'LEVERAGE_INVALID', message: `배율은 1~${maxLeverage}x 범위에서 고를 수 있어요` })
  }
  if (!(referencePrice > 0)) issues.push({ code: 'PRICE_MISSING', message: 'Lighter 기준가를 아직 받지 못했어요' })

  const margin = amount > 0 ? amount : 0
  const rawNotional = amount > 0 && leverage >= 1 ? amount * leverage : 0
  const rawSize = referencePrice > 0 ? rawNotional / referencePrice : 0
  const size = roundToDecimals(rawSize, market.sizeDecimals, 'down')
  const sizeStr = formatUnits(size, market.sizeDecimals)

  if (referencePrice > 0 && rawNotional > 0) {
    if (size <= 0) {
      issues.push({ code: 'SIZE_TOO_SMALL', message: '금액이 너무 작아 수량이 0이 돼요 — 금액을 키워 주세요' })
    } else if (market.minBaseAmount > 0 && size < market.minBaseAmount) {
      issues.push({
        code: 'SIZE_TOO_SMALL',
        message: `최소 주문 수량은 ${market.minBaseAmount} ${market.symbol} 이에요 — 금액을 키워 주세요`,
      })
    }
  }

  const notional = size > 0 && referencePrice > 0 ? size * referencePrice : 0
  if (notional > 0 && market.minQuoteAmount > 0 && notional < market.minQuoteAmount) {
    issues.push({
      code: 'NOTIONAL_TOO_SMALL',
      message: `최소 주문 금액은 ${market.minQuoteAmount} USDC 이에요 (지금 ${notional.toFixed(2)} USDC)`,
    })
  }

  const slip = slippageBps / 10_000
  const rawWorst = referencePrice > 0 ? (side === 'long' ? referencePrice * (1 + slip) : referencePrice * (1 - slip)) : 0
  // 최악 허용 가격은 슬리피지 상한 안쪽으로 반올림한다 — 틱이 굵은 종목(예: PUMP 1e-6)에서
  // 바깥으로 반올림하면 상한을 몇 bps 넘어 validateLighterOrder 의 SLIPPAGE_EXCEEDED 에 걸린다.
  const worstPrice = rawWorst > 0 ? roundToDecimals(rawWorst, market.priceDecimals, side === 'long' ? 'down' : 'up') : 0
  const worstPriceStr = worstPrice > 0 ? formatUnits(worstPrice, market.priceDecimals) : ''

  const fees =
    notional > 0
      ? estimateLighterOrderFees({
          notional,
          tier: input.tier ?? 'plus',
          builderFeeValue: input.builderFeeValue,
          orderKind: 'taker',
        })
      : null

  const liquidationPrice =
    referencePrice > 0 && leverage >= 1
      ? estimateLiquidationPrice({
          side,
          entryPrice: referencePrice,
          leverage,
          maintenanceMarginFraction: market.maintenanceMarginFraction,
        })
      : null

  return {
    ok: issues.length === 0,
    issues,
    symbol: market.symbol,
    side,
    referencePrice,
    worstPrice,
    worstPriceStr,
    size,
    sizeStr,
    notional,
    margin,
    leverage,
    maxLeverage,
    fees,
    liquidationPrice,
  }
}

/** 금액 입력 문자열 → 숫자 (빈 값·잘못된 값은 0). */
export function parseAmountInput(value: string): number {
  const text = String(value ?? '').replace(/,/g, '').trim()
  if (!/^\d+(\.\d+)?$/.test(text)) return 0
  const numeric = Number(text)
  return Number.isFinite(numeric) ? numeric : 0
}
