/**
 * Groon v0.11.0 — 실체결 진짜 랭킹 집계.
 *
 * `is_verified_trade === true` (BloFin 서버 검증) 타점만 모아 유저별로
 * 실거래 수익률(ROI) 합계·평균·인증 횟수를 계산한다.
 * 진행 중 타점은 현재가(OKX) 기준, 종료 타점은 종료가 기준.
 */
import type { SignalItem, Ticker } from '../types'
import { pnlPct } from '../signal'

export interface VerifiedRankRow {
  author: string
  avatarUrl: string | null
  isAdmin: boolean
  /** 실체결 인증 횟수. */
  count: number
  closedCount: number
  wins: number
  /** 실거래 수익률(레버리지 반영 %) 합계 — 랭킹 점수. */
  roiTotal: number
  /** 실거래 수익률 평균(%). */
  roiAvg: number
  /** 가장 좋았던 실체결 수익률(%). */
  bestRoi: number | null
}

export function isVerifiedSignal(item: SignalItem | null | undefined): boolean {
  return Boolean(item && item.kind === 'signal' && item.isVerifiedTrade === true && item.verifiedExchange === 'blofin')
}

export function buildVerifiedRanking(
  signals: SignalItem[],
  prices: Record<string, Pick<Ticker, 'last'> | undefined>,
): VerifiedRankRow[] {
  const map = new Map<string, VerifiedRankRow>()
  for (const signal of signals) {
    if (!isVerifiedSignal(signal)) continue
    const closed = signal.status === 'closed'
    const price = closed ? signal.closePrice : prices[signal.instId]?.last
    const roi = pnlPct(signal, price)
    const row = map.get(signal.author) ?? {
      author: signal.author,
      avatarUrl: signal.authorAvatar ?? null,
      isAdmin: signal.authorIsAdmin === true,
      count: 0,
      closedCount: 0,
      wins: 0,
      roiTotal: 0,
      roiAvg: 0,
      bestRoi: null,
    }
    row.count += 1
    if (closed) {
      row.closedCount += 1
      if (roi !== null && roi > 0) row.wins += 1
    }
    if (roi !== null) {
      row.roiTotal += roi
      row.bestRoi = row.bestRoi === null ? roi : Math.max(row.bestRoi, roi)
    }
    if (!row.avatarUrl && signal.authorAvatar) row.avatarUrl = signal.authorAvatar
    if (signal.authorIsAdmin) row.isAdmin = true
    map.set(signal.author, row)
  }
  const rows = [...map.values()]
  for (const row of rows) {
    row.roiTotal = Math.round(row.roiTotal * 100) / 100
    row.roiAvg = row.count > 0 ? Math.round((row.roiTotal / row.count) * 100) / 100 : 0
  }
  return rows.sort((a, b) => b.roiTotal - a.roiTotal || b.count - a.count || a.author.localeCompare(b.author))
}

/** 랭킹 행 한 줄 설명 — `실체결 3회 · 평균 ROI +4.2% · 승률 67%`. */
export function verifiedRankSub(row: VerifiedRankRow): string {
  const parts = [`실체결 ${row.count}회`, `평균 ROI ${row.roiAvg > 0 ? '+' : ''}${row.roiAvg.toFixed(1)}%`]
  if (row.closedCount > 0) parts.push(`승률 ${Math.round((row.wins / row.closedCount) * 100)}%`)
  return parts.join(' · ')
}
