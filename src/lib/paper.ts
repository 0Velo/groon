/**
 * 타점 1탭 따라타기(모의 진입) — 계정·서버 없이 이 기기에만 저장하는 종이 포지션.
 *
 * 피드의 타점 카드에서 [따라타기]를 한 번 누르면 그 카드의 방향·진입가·레버리지
 * 그대로 모의 포지션이 열리고, OKX 실시간 시세로 수익률(`+18.4%`)이 따라 움직인다.
 * [종료]를 누르면 그 순간의 가격으로 손익을 확정해 기록으로 남긴다.
 *
 * 돈이 아닌 '손맛'용이라 실제 포인트·지갑에는 손대지 않는다(모의 증거금 PAPER_MARGIN).
 */
import type { Side, SignalItem } from './types'
import { t, type Lang } from './i18n'

export const PAPER_STORAGE_KEY = 'groon.paper.v1'

/** 모의 증거금 — 수익률에 곱해 모의 손익(P)을 보여 준다. 실제 포인트가 아니다. */
export const PAPER_MARGIN = 100_000

export interface PaperPosition {
  id: string
  /** 따라탄 원본 타점 id — 같은 타점은 한 번만 진행 중일 수 있다. */
  signalId: string
  author: string
  instId: string
  side: Side
  entry: number
  leverage: number
  tp: number
  sl: number
  note: string
  createdAt: number
  status: 'open' | 'closed'
  closedAt?: number
  closePrice?: number
  closeReason?: 'manual' | 'tp' | 'sl'
}

/** 보관 상한 — 오래된 종료 기록부터 지운다. */
const MAX_PAPER_ITEMS = 20

function isSide(value: unknown): value is Side {
  return value === 'long' || value === 'short'
}

function numOf(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(n) ? n : NaN
}

function parsePaper(raw: unknown): PaperPosition | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const id = typeof row.id === 'string' ? row.id : ''
  const signalId = typeof row.signalId === 'string' ? row.signalId : ''
  const instId = typeof row.instId === 'string' ? row.instId : ''
  const entry = numOf(row.entry)
  const leverage = numOf(row.leverage)
  const createdAt = numOf(row.createdAt)
  if (!id || !signalId || !instId || !(entry > 0) || !isSide(row.side) || !(createdAt > 0)) return null
  const status = row.status === 'closed' ? 'closed' : 'open'
  const closedAt = numOf(row.closedAt)
  const closePrice = numOf(row.closePrice)
  const closeReason =
    row.closeReason === 'tp' || row.closeReason === 'sl' || row.closeReason === 'manual' ? row.closeReason : undefined
  return {
    id,
    signalId,
    author: typeof row.author === 'string' ? row.author : '',
    instId,
    side: row.side,
    entry,
    leverage: leverage > 0 ? leverage : 1,
    tp: numOf(row.tp) > 0 ? numOf(row.tp) : 0,
    sl: numOf(row.sl) > 0 ? numOf(row.sl) : 0,
    note: typeof row.note === 'string' ? row.note : '',
    createdAt,
    status,
    ...(status === 'closed'
      ? {
          closedAt: closedAt > 0 ? closedAt : createdAt,
          closePrice: closePrice > 0 ? closePrice : entry,
          closeReason: closeReason ?? 'manual',
        }
      : {}),
  }
}

/** 저장된 모의 포지션 — 깨진 값·남의 형식은 조용히 버린다. */
export function readPaperPositions(storage: Pick<Storage, 'getItem'> | null = safeStorage()): PaperPosition[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(PAPER_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .map(parsePaper)
      .filter((item): item is PaperPosition => item !== null)
      .slice(0, MAX_PAPER_ITEMS)
  } catch {
    return []
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function trimPaper(list: PaperPosition[]): PaperPosition[] {
  if (list.length <= MAX_PAPER_ITEMS) return list
  // 진행 중을 먼저 남기고, 종료 기록은 최신순으로 자른다.
  const open = list.filter((item) => item.status === 'open')
  const closed = list
    .filter((item) => item.status === 'closed')
    .sort((a, b) => (b.closedAt ?? b.createdAt) - (a.closedAt ?? a.createdAt))
  return [...open, ...closed].slice(0, MAX_PAPER_ITEMS)
}

export function writePaperPositions(
  list: PaperPosition[],
  storage: Pick<Storage, 'setItem'> | null = safeStorage(),
): PaperPosition[] {
  const next = trimPaper(list)
  if (!storage) return next
  try {
    storage.setItem(PAPER_STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* 저장이 막힌 브라우저: 이번 화면에서만 유지 */
  }
  return next
}

/** 이 타점을 따라타고 있는 진행 중 포지션. */
export function openPaperOf(list: PaperPosition[], signalId: string): PaperPosition | null {
  return list.find((item) => item.status === 'open' && item.signalId === signalId) ?? null
}

/**
 * 1탭 모의 진입. 같은 타점을 이미 따라타고 있으면 새로 열지 않고 그 포지션을 돌려준다.
 */
export function openPaperPosition(
  list: PaperPosition[],
  signal: Pick<SignalItem, 'id' | 'author' | 'instId' | 'side' | 'entry' | 'leverage' | 'tp' | 'sl' | 'note'>,
  now = Date.now(),
): { list: PaperPosition[]; position: PaperPosition; already: boolean } {
  const existing = openPaperOf(list, signal.id)
  if (existing) return { list, position: existing, already: true }
  const position: PaperPosition = {
    id: `paper-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    signalId: signal.id,
    author: signal.author,
    instId: signal.instId,
    side: signal.side,
    entry: signal.entry,
    leverage: signal.leverage > 0 ? signal.leverage : 1,
    tp: signal.tp > 0 ? signal.tp : 0,
    sl: signal.sl > 0 ? signal.sl : 0,
    note: signal.note ?? '',
    createdAt: now,
    status: 'open',
  }
  return { list: trimPaper([position, ...list]), position, already: false }
}

/** 종료 시점 가격이 목표·손절을 지났는지 — 기록에 적을 이유. */
export function paperCloseReason(
  position: Pick<PaperPosition, 'side' | 'tp' | 'sl'>,
  price: number,
): 'manual' | 'tp' | 'sl' {
  if (!(price > 0)) return 'manual'
  const long = position.side === 'long'
  if (position.tp > 0 && (long ? price >= position.tp : price <= position.tp)) return 'tp'
  if (position.sl > 0 && (long ? price <= position.sl : price >= position.sl)) return 'sl'
  return 'manual'
}

/** 모의 포지션 종료(익절·손절·수동 정산). 그 순간의 가격으로 손익을 확정한다. */
export function closePaperPosition(
  list: PaperPosition[],
  id: string,
  price: number,
  now = Date.now(),
): { list: PaperPosition[]; closed: PaperPosition | null } {
  const target = list.find((item) => item.id === id && item.status === 'open')
  if (!target || !(price > 0)) return { list, closed: null }
  const closed: PaperPosition = {
    ...target,
    status: 'closed',
    closedAt: now,
    closePrice: price,
    closeReason: paperCloseReason(target, price),
  }
  return { list: trimPaper(list.map((item) => (item.id === id ? closed : item))), closed }
}

/** 종료 기록 하나 지우기. */
export function dismissPaperPosition(list: PaperPosition[], id: string): PaperPosition[] {
  return list.filter((item) => item.id !== id)
}

/**
 * 레버리지 포함 모의 수익률(%) — 타점 카드의 `pnlPct` 와 같은 규칙.
 * 롱은 상승이 +, 숏은 하락이 +.
 */
export function paperPnlPct(
  position: Pick<PaperPosition, 'side' | 'entry' | 'leverage'>,
  price: number | null | undefined,
): number | null {
  if (!price || !(price > 0) || !(position.entry > 0)) return null
  const move = ((price - position.entry) / position.entry) * 100 * (position.side === 'long' ? 1 : -1)
  return move * (position.leverage > 0 ? position.leverage : 1)
}

/** 모의 손익(P) — 모의 증거금 × 수익률. 실제 포인트가 아니다. */
export function paperPnlPoints(pct: number | null, margin = PAPER_MARGIN): number | null {
  if (pct === null || !Number.isFinite(pct)) return null
  return Math.round((margin * pct) / 100)
}

export function paperTone(pct: number | null): 'up' | 'down' | 'flat' {
  if (pct === null || !Number.isFinite(pct)) return 'flat'
  if (pct > 0.05) return 'up'
  if (pct < -0.05) return 'down'
  return 'flat'
}

export function paperCloseLabel(reason: PaperPosition['closeReason'], lang: Lang = 'ko'): string {
  if (reason === 'tp') return t('paper.reasonTp', undefined, lang)
  if (reason === 'sl') return t('paper.reasonSl', undefined, lang)
  return t('paper.reasonClose', undefined, lang)
}
