/**
 * Groon v0.11.0 — 실체결 1탭 공유 모델.
 *
 * BloFin 열린 포지션(BloFinSummaryPosition) · 최근 체결(BloFinFill)을
 * `blofin-sync` Edge Function `share_verified_trade` 요청으로 바꾼다.
 * 진입가·방향·종목은 서버가 BloFin 에서 다시 조회해 검증하고,
 * 여기서는 화면에 보여 줄 기본 목표·손절(±2.5% / ∓1%)과 1탭 요청만 만든다.
 */
import type { Side } from '../types'
import { precisionFor } from '../format'
import { defaultTpSl } from '../signal'
import { bloFinNumber, bloFinToGroonInstId, type BloFinFill, type BloFinSummaryPosition } from './blofin'

export interface VerifiedShareTarget {
  source: 'position' | 'fill'
  /** 목록 key·진행 표시용 고유 문자열. */
  key: string
  /** 화면용 한 줄 — `BTC-USDT 롱 10x`. */
  label: string
  positionId?: string
  tradeId?: string
  orderId?: string
  /** BloFin 원본 종목 id (예: BTC-USDT). */
  instId: string
  /** Groon OKX 표기 (BTC-USDT-SWAP). */
  groonInstId: string
  side: Side
  entry: number
  leverage: number
  tp: number
  sl: number
}

export interface VerifiedShareRequest {
  source: 'position' | 'fill'
  positionId?: string
  tradeId?: string
  orderId?: string
  instId: string
  side: Side
  tp: number
  sl: number
  leverage: number
  note?: string
}

/** 체결 방향 — positionSide 우선, 없으면 side(buy=롱 · sell=숏). */
export function fillSideOf(fill: Pick<BloFinFill, 'positionSide' | 'side'> | null | undefined): Side | null {
  if (!fill) return null
  const ps = String(fill.positionSide ?? '').toLowerCase()
  if (ps === 'long') return 'long'
  if (ps === 'short') return 'short'
  const side = String(fill.side ?? '').toLowerCase()
  if (side === 'buy') return 'long'
  if (side === 'sell') return 'short'
  return null
}

/** 기본 목표·손절 — 타점 작성 시트와 같은 기본값(롱 +2.5% / -1%, 숏 반대). */
export function defaultVerifiedLevels(entry: number, side: Side): { tp: number; sl: number } | null {
  if (!Number.isFinite(entry) || entry <= 0) return null
  const precision = precisionFor(entry)
  const levels = defaultTpSl(entry, side, precision)
  if (!(levels.tp > 0) || !(levels.sl > 0)) return null
  return levels
}

export function verifiedShareLabel(instId: string, side: Side, leverage: number): string {
  const base = String(instId ?? '').trim().toUpperCase().replace(/-USDT-SWAP$/i, '').replace(/-SWAP$/i, '')
  return `${base} ${side === 'long' ? '롱' : '숏'} ${Math.max(1, Math.round(leverage))}x`
}

/** 열린 포지션 → 1탭 공유 대상. 진입가가 없으면 공유할 수 없다. */
export function verifiedShareFromPosition(position: BloFinSummaryPosition | null | undefined): VerifiedShareTarget | null {
  if (!position) return null
  const instId = String(position.instId ?? '').trim().toUpperCase()
  const entry = bloFinNumber(position.entryPrice, 0)
  if (!instId || !(entry > 0)) return null
  const side: Side = position.side === 'short' ? 'short' : 'long'
  const leverage = Math.max(1, Math.min(100, Math.round(bloFinNumber(position.leverage, 1))))
  const levels = defaultVerifiedLevels(entry, side)
  if (!levels) return null
  const positionId = String(position.positionId ?? '').trim()
  return {
    source: 'position',
    key: `pos-${positionId || `${instId}-${side}`}`,
    label: verifiedShareLabel(instId, side, leverage),
    positionId: positionId || undefined,
    instId,
    groonInstId: bloFinToGroonInstId(instId),
    side,
    entry,
    leverage,
    tp: levels.tp,
    sl: levels.sl,
  }
}

/** 최근 체결 → 1탭 공유 대상. */
export function verifiedShareFromFill(fill: BloFinFill | null | undefined): VerifiedShareTarget | null {
  if (!fill) return null
  const instId = String(fill.instId ?? '').trim().toUpperCase()
  const tradeId = String(fill.tradeId ?? '').trim()
  const entry = bloFinNumber(fill.fillPrice, 0)
  const side = fillSideOf(fill)
  if (!instId || !tradeId || !(entry > 0) || !side) return null
  const levRaw = bloFinNumber(fill.leverage, 1)
  const leverage = Math.max(1, Math.min(100, Math.round(levRaw > 0 ? levRaw : 1)))
  const levels = defaultVerifiedLevels(entry, side)
  if (!levels) return null
  return {
    source: 'fill',
    key: `fill-${tradeId}`,
    label: verifiedShareLabel(instId, side, leverage),
    tradeId,
    orderId: String(fill.orderId ?? '').trim() || undefined,
    instId,
    groonInstId: bloFinToGroonInstId(instId),
    side,
    entry,
    leverage,
    tp: levels.tp,
    sl: levels.sl,
  }
}

export function verifiedShareRequestOf(target: VerifiedShareTarget): VerifiedShareRequest {
  return {
    source: target.source,
    ...(target.positionId ? { positionId: target.positionId } : {}),
    ...(target.tradeId ? { tradeId: target.tradeId } : {}),
    ...(target.orderId ? { orderId: target.orderId } : {}),
    instId: target.instId,
    side: target.side,
    tp: target.tp,
    sl: target.sl,
    leverage: target.leverage,
  }
}

/** BloFin `fills` 응답 각 항목 → 시각(ms). 초 단위로 오면 ms 로 올린다. */
export function fillTimeOf(fill: Pick<BloFinFill, 'ts'> | null | undefined): number | null {
  const n = bloFinNumber(fill?.ts, 0)
  if (!(n > 0)) return null
  const ms = n < 1e12 ? Math.round(n * 1000) : Math.round(n)
  return Number.isFinite(ms) ? ms : null
}

/** 실체결 푸시 문구 — 서버(blofin-sync)와 같은 형식. */
export function verifiedTradePushMessage(nickname: string, instId: string, side: Side): string {
  const base = String(instId ?? '').trim().toUpperCase().replace(/-USDT-SWAP$/i, '').replace(/-SWAP$/i, '')
  return `[실체결] ${nickname}님이 ${base} ${side === 'long' ? '롱' : '숏'} 타점을 공유했어요`
}
