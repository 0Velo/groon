/**
 * Groon v0.12.2 — BloFin 열린 포지션 실시간 PnL·ROI·청산가 계산.
 *
 * blofin-sync 스냅샷의 진입가·레버리지·증거금(또는 기준 PnL/ROI)과
 * OKX 실시간 시세(WS 티커)를 합쳐 새로고침 없이 변하는 미실현 손익을 만든다.
 *   ROI(%) = 방향 × (현재가 − 진입가) / 진입가 × 레버리지
 *   PnL    = 증거금 × ROI   (증거금이 없으면 스냅샷 PnL/ROI 비로 역산)
 * 청산가는 blofin-sync 가 원본 포지션에서 넘겨준 값을 그대로 보여 준다.
 */
import type { Ticker } from '../types'
import { bloFinToGroonInstId, type BloFinSummaryPosition, type BloFinSyncSnapshot } from './blofin'

export interface LivePositionMetrics {
  /** 기준가 — OKX 실시간가가 있으면 그것, 없으면 스냅샷 markPrice. */
  markPrice: number | null
  /** 실시간 수익률(비율, 0.05 = +5%). 없으면 null. */
  roi: number | null
  /** 실시간 미실현 손익(USDT). */
  pnl: number
  /** 청산가 — BloFin 원본 값. */
  liquidationPrice: number | null
}

function finitePositive(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/,/g, '').trim())
  return Number.isFinite(n) && n > 0 ? n : null
}

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').trim())
  return Number.isFinite(n) ? n : null
}

/** 포지션 하나의 실시간 지표 — livePrice 가 없으면 스냅샷 값 그대로. */
export function livePositionMetrics(
  position: BloFinSummaryPosition,
  livePrice: number | null | undefined,
): LivePositionMetrics {
  const entry = finitePositive(position.entryPrice) ?? 0
  const leverage = Math.max(1, Number(position.leverage) || 1)
  const dir = position.side === 'short' ? -1 : 1
  const snapshotRoi = finiteNumber(position.unrealizedPnlRatio)
  const snapshotPnl = finiteNumber(position.unrealizedPnl) ?? 0
  const live = finitePositive(livePrice)
  const mark = live ?? finitePositive(position.markPrice)
  const liquidationPrice = finitePositive(position.liquidationPrice)

  if (!(entry > 0) || mark === null) {
    return { markPrice: mark, roi: snapshotRoi, pnl: snapshotPnl, liquidationPrice }
  }

  const move = (mark - entry) / entry
  const roi = move * dir * leverage

  const margin = finitePositive(position.margin)
  let pnl: number
  if (margin !== null) {
    pnl = margin * roi
  } else if (snapshotRoi !== null && Math.abs(snapshotRoi) > 1e-9) {
    // 스냅샷 PnL / ROI = 증거금. 그 증거금으로 실시간 ROI 를 곱한다.
    const impliedMargin = snapshotPnl / snapshotRoi
    pnl = Number.isFinite(impliedMargin) ? impliedMargin * roi : snapshotPnl
  } else {
    // ROI 가 0 이라 증거금을 못 구하면 스냅샷 markPrice 기준 움직임으로 명목가를 역산.
    const snapMark = finitePositive(position.markPrice) ?? entry
    const snapMove = ((snapMark - entry) / entry) * dir
    if (Math.abs(snapMove) > 1e-9) pnl = (snapshotPnl / snapMove) * move * dir
    else pnl = 0
  }

  return {
    markPrice: mark,
    roi: Number.isFinite(roi) ? roi : snapshotRoi,
    pnl: Number.isFinite(pnl) ? pnl : snapshotPnl,
    liquidationPrice,
  }
}

export interface LivePosition extends BloFinSummaryPosition {
  liveMarkPrice: number | null
  liveRoi: number | null
  livePnl: number
  /** 스냅샷 PnL 대비 변동 — 플래시 방향 판단에 쓴다. */
  livePnlDelta: number
  liquidationPrice: number | null
}

export interface LiveSnapshot extends BloFinSyncSnapshot {
  positions: LivePosition[]
  /** 실시간 미실현 손익 합계. */
  liveUnrealizedPnl: number
  /** 실시간 총 자산 = 스냅샷 총 자산 + (실시간 PnL − 스냅샷 PnL). */
  liveEquity: number
  /** 하나 이상의 포지션에 OKX 실시간가가 붙었는지. */
  live: boolean
}

/** 포지션의 OKX 실시간가 — BloFin 원본 id(BTC-USDT) → Groon id(BTC-USDT-SWAP). */
export function liveMarkPriceOf(
  position: Pick<BloFinSummaryPosition, 'instId'>,
  prices: Record<string, Pick<Ticker, 'last'> | undefined>,
): number | null {
  const instId = bloFinToGroonInstId(String(position.instId ?? ''))
  if (!instId) return null
  const last = prices?.[instId]?.last
  return typeof last === 'number' && Number.isFinite(last) && last > 0 ? last : null
}

/** 스냅샷 + OKX 시세 → 실시간 스냅샷. 시세가 없으면 스냅샷 값 그대로(0 낭비). */
export function applyLivePrices(
  snapshot: BloFinSyncSnapshot,
  prices: Record<string, Pick<Ticker, 'last'> | undefined>,
): LiveSnapshot {
  let livePnlSum = 0
  let anyLive = false
  const positions: LivePosition[] = snapshot.positions.map((position) => {
    const livePrice = liveMarkPriceOf(position, prices)
    if (livePrice !== null) anyLive = true
    const metrics = livePositionMetrics(position, livePrice)
    livePnlSum += metrics.pnl
    return {
      ...position,
      markPrice: metrics.markPrice ?? position.markPrice ?? null,
      unrealizedPnlRatio: metrics.roi ?? position.unrealizedPnlRatio ?? null,
      unrealizedPnl: metrics.pnl,
      liquidationPrice: metrics.liquidationPrice,
      liveMarkPrice: livePrice,
      liveRoi: metrics.roi,
      livePnl: metrics.pnl,
      livePnlDelta: metrics.pnl - (finiteNumber(position.unrealizedPnl) ?? 0),
    }
  })
  const snapshotPnl = finiteNumber(snapshot.unrealizedPnl) ?? 0
  const liveUnrealizedPnl = positions.length > 0 ? livePnlSum : snapshotPnl
  const liveEquity = snapshot.totalEquity + (liveUnrealizedPnl - snapshotPnl)
  return {
    ...snapshot,
    positions,
    unrealizedPnl: liveUnrealizedPnl,
    totalEquity: liveEquity,
    liveUnrealizedPnl,
    liveEquity,
    live: anyLive,
  }
}
