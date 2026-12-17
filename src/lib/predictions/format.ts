/** 예측 시장 포인트·라벨 표기. */
import type { Prediction, PredictionCategory } from './types'

/** 50,000P = 5,000원: 환전 최소 단위와 P→원 비율. */
export const PAYOUT_MIN_POINTS = 50_000
export const POINTS_PER_WON = 10
export const AMOUNT_CHIPS = [500, 1_000, 5_000, 10_000]

export function wonOf(points: number): number {
  return Math.floor(points / POINTS_PER_WON)
}

export function fmtPoints(points: number): string {
  return `${Math.max(0, Math.round(points)).toLocaleString('ko-KR')}P`
}

/** 부호를 붙인 P 표기 — fmtPoints 는 음수를 0 으로 만들어 손익에 못 쓴다. */
export function fmtSignedPoints(points: number): string {
  const rounded = Math.round(points)
  if (!rounded) return '0P'
  return `${rounded > 0 ? '+' : '-'}${Math.abs(rounded).toLocaleString('ko-KR')}P`
}

export function categoryLabel(category: PredictionCategory): string {
  if (category === 'crypto') return '코인'
  if (category === 'macro') return '경제·금리'
  if (category === 'politics') return '정치·이슈'
  return '기타'
}

/** 카드 배지 — 자동 마켓은 종류를 그대로 적는다(5분·15분·목표가). */
export function predictionLabel(prediction: Prediction): string {
  if (prediction.autoKind === 'updown5') return '코인 5분'
  if (prediction.autoKind === 'updown15') return '코인 15분'
  if (prediction.autoKind?.startsWith('price_')) return '코인 목표가'
  return categoryLabel(prediction.category)
}

/** 자동 정산 마켓인가 — 배지·문구를 자동/수동으로 가르는 단일 기준. */
export function isAutoPrediction(prediction: Prediction): boolean {
  return !!prediction.autoKind
}

/** 자동 정산이 무엇을 보는지 한 줄로 — 카드 안내용. */
export function autoSettleHint(prediction: Prediction): string {
  const kind = prediction.autoKind ?? ''
  if (kind === 'updown5' || kind === 'updown15') return '마감 시각 OKX 1분봉 종가로 자동 정산'
  if (kind === 'price_above') return '마감 시각 OKX 종가가 목표가 이상이면 성공'
  if (kind === 'price_below') return '마감 시각 OKX 종가가 목표가 이하이면 성공'
  if (kind === 'price_touch_above') return '마감까지 OKX가 목표가를 한 번이라도 찍으면 성공'
  if (kind === 'price_touch_below') return '마감까지 OKX가 목표가를 한 번이라도 찍으면 성공'
  return '마감 시각 시세로 자동 정산'
}
