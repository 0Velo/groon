import type { FeedItem, SignalItem, Ticker } from './types'
import { baseOf } from './symbols'
import { fmtPnl } from './format'
import { pnlPct } from './signal'
import { t, type Lang } from './i18n'

/** v0.9.8 — 피드 상단 1줄 실시간 활동 띠지의 한 줄. */
export interface ActivityLine {
  id: string
  author: string
  body: string
  em?: string
  tone?: 'up' | 'down' | ''
  tail?: string
}

const FALLBACK: ActivityLine = {
  id: 'fallback',
  author: 'Groon',
  body: '타점과 5분 예측이 실시간으로 올라와요',
}

function fromSignal(signal: SignalItem, prices: Record<string, Ticker>, lang: Lang = 'ko'): ActivityLine {
  const closed = signal.status === 'closed'
  const pnl = pnlPct(signal, closed ? signal.closePrice : prices[signal.instId]?.last)
  const tone: ActivityLine['tone'] = pnl === null ? '' : pnl > 0.05 ? 'up' : pnl < -0.05 ? 'down' : ''
  const head = t(
    'act.signalHead',
    { symbol: baseOf(signal.instId), side: signal.side === 'long' ? t('common.long', undefined, lang) : t('common.short', undefined, lang), leverage: signal.leverage },
    lang,
  )
  if (closed) {
    const reason = signal.closeReason === 'tp' ? t('act.tpHit', undefined, lang) : signal.closeReason === 'sl' ? t('act.stopped', undefined, lang) : t('act.closed', undefined, lang)
    return { id: signal.id, author: signal.author, body: head, em: fmtPnl(pnl), tone, tail: reason }
  }
  return {
    id: signal.id,
    author: signal.author,
    body: head,
    em: pnl === null ? undefined : fmtPnl(pnl),
    tone,
    tail: tone === 'up' ? t('act.inProfit', undefined, lang) : tone === 'down' ? t('act.inLoss', undefined, lang) : t('act.live', undefined, lang),
  }
}

/**
 * 최근 피드 활동을 한 줄 띠지 문장으로 바꾼다 — 최신순.
 * 새 타점이 먼저, 그다음 투표·채팅. 아무것도 없으면 안내 한 줄.
 */
export function buildActivityLines(items: FeedItem[], prices: Record<string, Ticker>, limit = 10, lang: Lang = 'ko'): ActivityLine[] {
  const lines: ActivityLine[] = []
  // 거래·예측 활동이 먼저 — 시안 v2 처럼 타점/예측 소식이 채팅보다 앞에 흐른다.
  const recent = [...items].sort((a, b) => b.createdAt - a.createdAt)
  const signals = recent.filter((item): item is SignalItem => item.kind === 'signal')
  const polls = recent.filter((item) => item.kind === 'poll')
  const chats = recent.filter((item) => item.kind === 'chat')
  for (const signal of signals) {
    if (lines.length >= limit) break
    lines.push(fromSignal(signal, prices, lang))
  }
  for (const item of polls) {
    if (lines.length >= limit) break
    if (item.kind !== 'poll') continue
    lines.push({
      id: item.id,
      author: item.author,
      body: t('act.pollBody', { question: item.question.slice(0, 18) }, lang),
      tail: t('act.posted', undefined, lang),
    })
  }
  for (const item of chats) {
    if (lines.length >= limit) break
    if (item.kind === 'chat' && item.text) {
      lines.push({ id: item.id, author: item.author, body: item.text.slice(0, 30), tail: '' })
    }
  }
  if (!lines.length) lines.push(lang === 'ko' ? FALLBACK : { ...FALLBACK, body: t('act.fallback', undefined, lang) })
  return lines
}
