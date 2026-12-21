import type { FeedItem, SignalItem, Ticker } from './types'
import { pnlPct } from './signal'

/** v0.9.8 — 닉네임 옆 미니 등급 뱃지 (시안 v2). */
export interface MiniGrade {
  label: string
  top: boolean
}

/**
 * 작성자별 미니 등급.
 *   1. 타점 누적 수익률 상위 1~3위 → `TOP 1` ~ `TOP 3` (딥블랙)
 *   2. 종료 타점 3연속 수익 → `N연승` (헤어라인)
 *   3. 나머지 → `가입회원` (헤어라인)
 */
export function computeGrades(items: FeedItem[], prices: Record<string, Ticker>): Map<string, MiniGrade> {
  const signals = items.filter((item): item is SignalItem => item.kind === 'signal')
  const totals = new Map<string, number>()
  const closed = new Map<string, { at: number; pnl: number }[]>()

  for (const signal of signals) {
    const isClosed = signal.status === 'closed'
    const pnl = pnlPct(signal, isClosed ? signal.closePrice : prices[signal.instId]?.last)
    if (pnl === null) continue
    totals.set(signal.author, (totals.get(signal.author) ?? 0) + pnl)
    if (isClosed) {
      const list = closed.get(signal.author) ?? []
      list.push({ at: signal.closedAt ?? signal.createdAt, pnl })
      closed.set(signal.author, list)
    }
  }

  const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([author]) => author)
  const rankOf = new Map(ranked.map((author, index) => [author, index]))
  const authors = new Set(items.map((item) => item.author))
  const grades = new Map<string, MiniGrade>()

  for (const author of authors) {
    const rank = rankOf.get(author)
    if (rank !== undefined && rank < 3) {
      grades.set(author, { label: `TOP ${rank + 1}`, top: true })
      continue
    }
    const history = (closed.get(author) ?? []).sort((a, b) => b.at - a.at)
    let streak = 0
    for (const entry of history) {
      if (entry.pnl > 0.05) streak += 1
      else break
    }
    if (streak >= 3) grades.set(author, { label: `${streak}연승`, top: false })
    else grades.set(author, { label: '가입회원', top: false })
  }

  return grades
}
