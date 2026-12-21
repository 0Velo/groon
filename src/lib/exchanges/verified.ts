/**
 * 타점 카드 `실체결 · BloFin` 배지 판정 (v0.10.1).
 * 실제 거래소 API 연동으로 올라온 타점(is_verified_trade = true + verified_exchange)에만 붙는다.
 * 수동 타점·따라타기 사본은 아무리 비슷해도 배지가 없다.
 */
import type { SignalItem } from '../types'

export const EXCHANGE_DISPLAY_NAMES: Record<string, string> = {
  blofin: 'BloFin',
  alphax: 'AlphaX',
}

export interface VerifiedBadge {
  exchange: string
  /** 카드에 그대로 그리는 문구 — `실체결 · BloFin`. */
  label: string
}

export function exchangeDisplayName(exchange: string | null | undefined): string | null {
  const key = String(exchange ?? '').trim().toLowerCase()
  return key ? EXCHANGE_DISPLAY_NAMES[key] ?? null : null
}

export function verifiedBadgeOf(
  signal: Pick<SignalItem, 'isVerifiedTrade' | 'verifiedExchange'> | null | undefined,
): VerifiedBadge | null {
  if (!signal || signal.isVerifiedTrade !== true) return null
  const exchange = String(signal.verifiedExchange ?? '').trim().toLowerCase()
  const name = exchangeDisplayName(exchange)
  if (!exchange || !name) return null
  return { exchange, label: `실체결 · ${name}` }
}
