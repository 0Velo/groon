/**
 * 타점 [따라타기] 공유 집계 — 순수 계산 + 로컬 폴백 저장소.
 *
 * 서버(v100 SQL):
 *   signal_follows(signal_id, discord_id, ...) · follow_signal / unfollow_signal RPC
 *   signal_follow_counts(uuid[]) → { signal_id, followers }
 * 서버가 없거나 로그인 전이면 이 기기의 따라타기 원장(localStorage)으로 1명을 센다.
 */
import type { SignalItem } from './types'
import { isOpenSignal } from './signal'

export const FOLLOW_STORAGE_KEY = 'groon.follows.v1'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: string): boolean {
  return UUID_RE.test(value)
}

/* ------------------------------------------------------------------ */
/* 로컬 폴백 원장 — 이 기기에서 [따라타기] 중인 타점 id 목록            */
/* ------------------------------------------------------------------ */

function safeStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readLocalFollows(
  storage: Pick<Storage, 'getItem'> | null = safeStorage(),
): string[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(FOLLOW_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.filter((id): id is string => typeof id === 'string' && id.length > 0))]
  } catch {
    return []
  }
}

export function writeLocalFollows(
  ids: string[],
  storage: Pick<Storage, 'setItem'> | null = safeStorage(),
): string[] {
  const next = [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))].slice(-400)
  if (!storage) return next
  try {
    storage.setItem(FOLLOW_STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* 저장이 막힌 브라우저: 이번 화면에서만 유지 */
  }
  return next
}

export function addLocalFollow(
  id: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage(),
): string[] {
  const current = readLocalFollows(storage)
  if (current.includes(id)) return current
  return writeLocalFollows([...current, id], storage)
}

export function removeLocalFollow(
  id: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage(),
): string[] {
  const current = readLocalFollows(storage)
  if (!current.includes(id)) return current
  return writeLocalFollows(current.filter((item) => item !== id), storage)
}

/* ------------------------------------------------------------------ */
/* 집계 · 랭킹 점수                                                      */
/* ------------------------------------------------------------------ */

/** 서버 카운트와 로컬 '따라타는 중'을 합친 표시 인원 — 로컬로 따라타고 있으면 최소 1명. */
export function mergeFollowCount(remote: number, localFollowing: boolean): number {
  const base = Number.isFinite(remote) ? Math.max(0, Math.floor(remote)) : 0
  return localFollowing ? Math.max(base, 1) : base
}

/**
 * 따라탄 인원까지 반영한 타점 점수 — 타점 주인 1명 + 따라탄 N명이 같은 수익률을 낸 것으로 본다.
 *   점수 = 수익률 × (1 + 따라탄 인원)
 */
export function signalScoreWithFollows(pnl: number | null, followers: number): number {
  if (pnl === null || !Number.isFinite(pnl)) return 0
  const count = Number.isFinite(followers) ? Math.max(0, Math.floor(followers)) : 0
  return pnl * (1 + count)
}

/** 따라탄 사람들이 만든 몫만 따로 — 수익률 × 인원. */
export function followBonusOf(pnl: number | null, followers: number): number {
  if (pnl === null || !Number.isFinite(pnl)) return 0
  const count = Number.isFinite(followers) ? Math.max(0, Math.floor(followers)) : 0
  return pnl * count
}

export interface FollowCountRow {
  signalId: string
  followers: number
}

export function parseFollowCounts(rows: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!Array.isArray(rows)) return out
  for (const raw of rows as Record<string, unknown>[]) {
    const id = String(raw.signal_id ?? '')
    const followers = Number(raw.followers)
    if (!id || !Number.isFinite(followers) || followers <= 0) continue
    out[id] = Math.floor(followers)
  }
  return out
}

/** 피드 아이템에서 진행 중인 타점 id만 — 카드 배지가 구독할 목록. */
export function openSignalIdsOf(items: SignalItem[]): string[] {
  return [...new Set(items.filter((item) => isOpenSignal(item)).map((item) => item.id))]
}
