import type { SignalItem, Side } from './types'
import { roundTo } from './format'

/** Leveraged PnL % of the position (not of the margin). Null when price is unknown. */
export function pnlPct(signal: Pick<SignalItem, 'side' | 'entry' | 'leverage'>, price: number | undefined | null): number | null {
  if (!price || !signal.entry) return null
  const move = ((price - signal.entry) / signal.entry) * 100
  return move * (signal.side === 'long' ? 1 : -1) * signal.leverage
}

export function riskReward(entry: number, tp: number, sl: number): number | null {
  const reward = Math.abs(tp - entry)
  const risk = Math.abs(entry - sl)
  if (!risk) return null
  return reward / risk
}

export function defaultTpSl(entry: number, side: Side, precision: number): { tp: number; sl: number } {
  const target = side === 'long' ? entry * 1.025 : entry * 0.975
  const stop = side === 'long' ? entry * 0.99 : entry * 1.01
  return { tp: roundTo(target, precision), sl: roundTo(stop, precision) }
}

/* ------------------------------------------------------------------ */
/* 추가매수(평단 재계산) · 포지션 스위칭 — v0.7.3                        */
/* ------------------------------------------------------------------ */

/**
 * 추가매수 뒤 새 평단가. 기존 비중을 100 으로 두고 추가 비중(%)을 더한다.
 *   (기존 진입가 × 100 + 추가가 × 추가비중%) / (100 + 추가비중%)
 * 예) 100 에 100, 50% 더하면 (10000 + 50×50)/150 = 83.33.
 */
export function averageEntry(entry: number, addPrice: number, addPercent: number): number {
  if (!(entry > 0) || !(addPrice > 0) || !(addPercent > 0)) return entry
  const total = 100 + addPercent
  if (!(total > 0)) return entry
  return (entry * 100 + addPrice * addPercent) / total
}

/** 추가 비중 칩 — 자주 쓰는 값만. 직접 입력은 별도 필드. */
export const ADD_PCT_PRESETS = [50, 100, 200] as const

export const MAX_ADD_PCT = 1000

/**
 * 스위칭(롱↔숏 반전) 새 타점의 목표·손절가.
 * 기존 타점이 진입가에서 떨어져 있던 **비율**을 그대로 새 진입가에 옮긴다.
 * 기존 값이 진입가와 같거나 비어 있으면 기본 2% / 1% 거리.
 */
export function switchLevels(
  entry: number,
  side: Side,
  prevEntry: number,
  prevTp: number,
  prevSl: number,
  precision: number,
): { tp: number; sl: number } {
  const ratio = (value: number): number | null => {
    if (!(prevEntry > 0) || !(value > 0)) return null
    const r = Math.abs(value - prevEntry) / prevEntry
    return r > 0.00001 && r < 2 ? r : null
  }
  const tpRatio = ratio(prevTp) ?? 0.02
  const slRatio = ratio(prevSl) ?? 0.01
  const dir = side === 'long' ? 1 : -1
  return {
    tp: roundTo(entry * (1 + dir * tpRatio), precision),
    sl: roundTo(entry * (1 - dir * slRatio), precision),
  }
}

/** Where the current price sits between SL (0) and TP (1). */
export function trackPosition(price: number | undefined, sl: number, tp: number): number | null {
  if (!price || tp === sl) return null
  return (price - sl) / (tp - sl)
}

/* ------------------------------------------------------------------ */
/* 원클릭 따라타기 — 표식은 메모 한 줄 (DB 스키마 변경 없이 동작)      */
/* ------------------------------------------------------------------ */

/**
 * 따라탄 타점의 메모. `@원작자 타점 따라타기` 한 줄이 곧 출처 표식이라
 * 서버 컬럼을 늘리지 않고도 내가 이미 따라탔는지·몇 명이 따라탔는지 셀 수 있다.
 */
export function copyNote(author: string): string {
  return `@${author} 타점 따라타기`
}

const COPY_NOTE_RE = /^@(.+) 타점 따라타기$/

/** 메모가 따라타기 표식이면 원작자 이름, 아니면 null. */
export function copySourceOf(signal: Pick<SignalItem, 'note'>): string | null {
  const matched = COPY_NOTE_RE.exec(signal.note.trim())
  return matched ? matched[1] : null
}

/**
 * 이 타점이 원글을 따라탄 것인가 — 원작자·종목·방향이 모두 같아야 한다.
 * (원작자가 나중에 목표/손절을 고쳐도 표식은 남으므로 중복 방지가 풀리지 않는다.)
 */
export function isCopyOf(
  item: Pick<SignalItem, 'note' | 'instId' | 'side' | 'id'>,
  source: Pick<SignalItem, 'author' | 'instId' | 'side' | 'id'>,
): boolean {
  if (item.id === source.id) return false
  if (item.instId !== source.instId || item.side !== source.side) return false
  return copySourceOf(item) === source.author
}

/** 진행 중(종료되지 않은) 타점인가 — status 가 없는 옛 항목도 진행 중으로 본다. */
export function isOpenSignal(signal: Pick<SignalItem, 'status'>): boolean {
  return signal.status !== 'closed'
}
