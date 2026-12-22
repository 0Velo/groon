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

/* ------------------------------------------------------------------ */
/* v0.14.0 — 주간 실체결 수익왕 보드 (최근 7일 · KST)                    */
/* ------------------------------------------------------------------ */

export const KST_OFFSET_MS = 9 * 3600 * 1000

/** KST 기준 오늘 00:00 의 epoch ms. */
export function kstDayStart(now: number = Date.now()): number {
  return Math.floor((now + KST_OFFSET_MS) / 86_400_000) * 86_400_000 - KST_OFFSET_MS
}

export interface WeeklyWindow {
  /** 최근 7일(KST 달력일 — 오늘 포함) 시작 epoch ms. */
  start: number
  /** 지금. */
  end: number
  days: number
}

/** 최근 7일 KST 창 — 오늘 KST 00:00 에서 6일 전 00:00 부터 지금까지. */
export function weeklyKingWindow(now: number = Date.now()): WeeklyWindow {
  return { start: kstDayStart(now) - 6 * 86_400_000, end: now, days: 7 }
}

/**
 * 주간 수익왕 집계 조건 — 실체결 검증 + exchangeFillId 있음 + 최근 7일(KST) 안.
 */
export function isWeeklyKingSignal(
  signal: SignalItem | null | undefined,
  window: WeeklyWindow,
): boolean {
  if (!isVerifiedSignal(signal)) return false
  const fillId = String(signal?.exchangeFillId ?? '').trim()
  if (!fillId) return false
  return signal!.createdAt >= window.start && signal!.createdAt <= window.end
}

export interface WeeklyKingRow extends VerifiedRankRow {
  rank: number
  /** 종료된 실체결 중 수익 비율(%). 종료 0건이면 null. */
  winRate: number | null
}

export interface WeeklyKingOptions {
  now?: number
  /** [내 실체결 내역 숨기기] 유저 닉네임 집합 — 보는 사람 본인을 빼고는 집계에서 제외. */
  hiddenAuthors?: Iterable<string>
  /** 보는 사람 닉네임 — 본인 숨김 설정은 본인에게는 그대로 보인다. */
  viewerName?: string | null
}

function authorKeyOf(name: string | null | undefined): string {
  return String(name ?? '').trim().toLowerCase()
}

/**
 * 주간 실체결 수익왕 — 최근 7일(KST) `feed_items` 중 실체결 검증되고
 * 숨김 설정이 아닌 글만 모아 누적 ROI 합계 순으로 1위~를 매긴다.
 * 숨김 설정 유저의 데이터는 0건 노출(서버 RLS + 이 필터의 이중 잠금).
 */
export function buildWeeklyKings(
  signals: SignalItem[],
  prices: Record<string, Pick<Ticker, 'last'> | undefined>,
  options: WeeklyKingOptions = {},
): WeeklyKingRow[] {
  const window = weeklyKingWindow(options.now ?? Date.now())
  const hidden = new Set<string>()
  for (const name of options.hiddenAuthors ?? []) {
    const key = authorKeyOf(name)
    if (key) hidden.add(key)
  }
  const viewer = authorKeyOf(options.viewerName)
  const filtered = signals.filter((signal) => {
    if (!isWeeklyKingSignal(signal, window)) return false
    const key = authorKeyOf(signal.author)
    if (key && key !== viewer && hidden.has(key)) return false
    return true
  })
  const rows = buildVerifiedRanking(filtered, prices).map<WeeklyKingRow>((row, index) => ({
    ...row,
    rank: index + 1,
    winRate: row.closedCount > 0 ? Math.round((row.wins / row.closedCount) * 100) : null,
  }))
  return rows
}

/** 주간 수익왕 한 줄 — `거래 5회 · 승률 67% · 누적 ROI +12.4%`. */
export function weeklyKingSub(row: WeeklyKingRow): string {
  const parts = [`거래 ${row.count}회`, `승률 ${row.winRate === null ? '—' : `${row.winRate}%`}`, `누적 ROI ${row.roiTotal > 0 ? '+' : ''}${row.roiTotal.toFixed(1)}%`]
  return parts.join(' · ')
}
