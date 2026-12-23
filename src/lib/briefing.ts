/**
 * Groon v0.12.2 — 0원 AI 1줄 시장 브리핑.
 *
 * 외부 유료 AI API 를 쓰지 않는다. 브라우저에서 OKX 공개 시세(펀딩비 · 24h 변동률)와
 * 그룬 피드의 현재 롱/숏 비율만으로 실제 계산된 숫자만 한국어 1줄로 만든다.
 *   예) "BTC 펀딩 +0.012% · 24h +2.4% · 피드 롱 68% 쏠림"
 * 가짜·추측 문구 금지 — 값이 없으면 그 조각은 빼고, 전부 없으면 null(배지 숨김).
 */
import type { FeedItem } from './types'
import { t, type Lang } from './i18n'

export interface BriefingFeedItem {
  kind: string
  side?: 'long' | 'short'
  status?: string
}

export interface FeedLongShort {
  long: number
  short: number
  total: number
  /** 롱 비중(%), 신호가 없으면 null. */
  longPct: number | null
  /** 과반 방향 — 정확히 50:50 이면 'even', 신호가 없으면 null. */
  majority: 'long' | 'short' | 'even' | null
}

/** 현재 진행 중인 피드 타점(종료 제외)의 롱/숏 개수와 비율. */
export function feedLongShortOf(items: Array<BriefingFeedItem | FeedItem> | null | undefined): FeedLongShort {
  let long = 0
  let short = 0
  for (const raw of items ?? []) {
    const item = raw as BriefingFeedItem
    if (item?.kind !== 'signal' || item.status === 'closed') continue
    if (item.side === 'long') long += 1
    else if (item.side === 'short') short += 1
  }
  const total = long + short
  if (total === 0) return { long, short, total, longPct: null, majority: null }
  const longPct = Math.round((long / total) * 100)
  const majority = longPct > 50 ? 'long' : longPct < 50 ? 'short' : 'even'
  return { long, short, total, longPct, majority }
}

/** 펀딩비(%) — 소수 셋째 자리, 양수는 + 부호. (0.012 → "+0.012%") */
export function formatBriefingFunding(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null
  const rounded = Math.round(value * 1000) / 1000
  const sign = rounded > 0 ? '+' : ''
  return `${sign}${rounded.toFixed(3)}%`
}

/** 24h 변동률(%) — 소수 첫째 자리, 양수는 + 부호. (2.4 → "+2.4%") */
export function formatBriefingChange(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null
  const rounded = Math.round(value * 10) / 10
  const sign = rounded > 0 ? '+' : ''
  return `${sign}${rounded.toFixed(1)}%`
}

/** OKX 무기한 id(BTC-USDT-SWAP) → 표시용 코인 이름(BTC). */
export function briefingBaseOf(instId: string | null | undefined): string {
  return String(instId ?? '')
    .trim()
    .toUpperCase()
    .replace(/-USDT-SWAP$/i, '')
    .replace(/-USDT$/i, '')
    .replace(/-SWAP$/i, '')
}

export interface BriefingInput {
  /** 코인 이름 또는 instId (BTC / BTC-USDT-SWAP). */
  base?: string | null
  /** 24h 변동률(%). */
  changePct?: number | null
  /** 펀딩비(%). */
  fundingPct?: number | null
  longCount?: number | null
  shortCount?: number | null
}

/**
 * 1줄 브리핑 문자열 — 실제 숫자만. 아무 값도 없으면 null.
 *   "BTC 펀딩 +0.012% · 24h +2.4% · 피드 롱 68% 쏠림"
 */
export function buildMarketBriefing(input: BriefingInput, lang: Lang = 'ko'): string | null {
  const base = briefingBaseOf(input.base)
  const funding = formatBriefingFunding(input.fundingPct)
  const change = formatBriefingChange(input.changePct)
  const parts: string[] = []

  if (funding !== null) parts.push(`${base ? `${base} ` : ''}${t('brief.funding', { value: funding }, lang)}`)
  if (change !== null) parts.push(`${funding === null && base ? `${base} ` : ''}24h ${change}`)

  const long = Math.max(0, Math.floor(Number(input.longCount ?? 0) || 0))
  const short = Math.max(0, Math.floor(Number(input.shortCount ?? 0) || 0))
  const total = long + short
  if (total > 0) {
    const longPct = Math.round((long / total) * 100)
    if (longPct === 50) {
      parts.push(t('brief.even', undefined, lang))
    } else if (longPct > 50) {
      parts.push(t('brief.longCrowd', { pct: longPct }, lang))
    } else {
      parts.push(t('brief.shortCrowd', { pct: 100 - longPct }, lang))
    }
  }

  return parts.length ? parts.join(' · ') : null
}
