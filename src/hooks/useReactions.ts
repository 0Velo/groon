import { useCallback, useEffect, useState } from 'react'

/** v0.9.8 — 1탭 리액션 알약 (시안 v2). 서버 스키마 없이도 동작하도록 localStorage 에 남긴다. */
export const REACTION_SET = ['👍', '🔥', '😂', '👀', '🚀'] as const
/** 항목마다 기본으로 보여 주는 알약 — 누르면 바로 토글된다. */
export const QUICK_REACTIONS: readonly string[] = ['👍', '🔥', '😂']

const STORAGE_KEY = 'groon.reactions.v1'

export interface ReactionChip {
  emoji: string
  count: number
  mine: boolean
}

type ReactionMap = Record<string, Record<string, number>>

function readReactions(): ReactionMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as ReactionMap) : {}
  } catch {
    return {}
  }
}

function writeReactions(map: ReactionMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    /* 저장이 막힌 브라우저에서도 화면 토글은 그대로 동작한다 */
  }
}

export interface ReactionsState {
  /** 이 항목에 보여 줄 알약 목록 (기본 3종 + 내가 고른 나머지). */
  reactionsOf: (itemId: string) => ReactionChip[]
  /** 아직 목록에 없는 이모지 — `+` 피커에 띄운다. */
  restOf: (itemId: string) => string[]
  toggle: (itemId: string, emoji: string) => void
}

export function useReactions(): ReactionsState {
  const [map, setMap] = useState<ReactionMap>(() => readReactions())

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== STORAGE_KEY) return
      setMap(readReactions())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const toggle = useCallback((itemId: string, emoji: string) => {
    setMap((prev) => {
      const item = { ...(prev[itemId] ?? {}) }
      if (item[emoji]) delete item[emoji]
      else item[emoji] = 1
      const next = { ...prev }
      if (Object.keys(item).length) next[itemId] = item
      else delete next[itemId]
      writeReactions(next)
      return next
    })
  }, [])

  const reactionsOf = useCallback(
    (itemId: string): ReactionChip[] => {
      const mineMap = map[itemId] ?? {}
      return REACTION_SET.filter((emoji) => QUICK_REACTIONS.includes(emoji) || !!mineMap[emoji]).map((emoji) => {
        const count = mineMap[emoji] ?? 0
        return { emoji, count, mine: count > 0 }
      })
    },
    [map],
  )

  const restOf = useCallback(
    (itemId: string): string[] => {
      const mineMap = map[itemId] ?? {}
      const shown = new Set(REACTION_SET.filter((emoji) => QUICK_REACTIONS.includes(emoji) || !!mineMap[emoji]))
      return REACTION_SET.filter((emoji) => !shown.has(emoji))
    },
    [map],
  )

  return { reactionsOf, restOf, toggle }
}
