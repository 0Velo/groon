import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addLocalFollow, isUuid, mergeFollowCount, readLocalFollows, removeLocalFollow } from '../lib/follows'
import { followSignalRemote, loadFollowCounts, unfollowSignalRemote, watchSignalFollows } from '../lib/followsApi'
import { supabase } from '../lib/supabase'

export interface SignalFollowsState {
  /** 타점 id → 'N명 따라타는 중' (로컬 폴백 포함) */
  counts: Record<string, number>
  isFollowing: (signalId: string) => boolean
  /** [따라타기] 진입 — 로컬 원장 + 서버 집계(로그인 시) */
  markFollowed: (signalId: string) => void
  /** 모의 종료 — 로컬 원장과 서버 집계에서 뺀다 */
  markUnfollowed: (signalId: string) => void
  /** 서버 카운트를 다시 읽는다 */
  refresh: () => void
}

/**
 * 타점 카드의 `N명 따라타는 중` 실시간 카운트.
 *  · 서버: signal_follow_counts RPC + signal_follows Realtime 구독 (debounce 재조회)
 *  · 폴백: 이 기기의 따라타기 원장(localStorage)을 최소 1명으로 합산
 */
export function useSignalFollows(signalIds: string[]): SignalFollowsState {
  const idsKey = useMemo(() => [...new Set(signalIds)].sort().join(','), [signalIds])
  const ids = useMemo(() => (idsKey ? idsKey.split(',') : []), [idsKey])
  const idsRef = useRef<string[]>(ids)
  idsRef.current = ids

  const [remote, setRemote] = useState<Record<string, number>>({})
  const [local, setLocal] = useState<string[]>(() => readLocalFollows())
  const localRef = useRef<string[]>(local)
  localRef.current = local

  const refresh = useCallback(() => {
    const target = idsRef.current
    if (!supabase || !target.some(isUuid)) return
    void loadFollowCounts(target).then((counts) => {
      setRemote((prev) => {
        // 이번에 조회한 id 만 새 값으로 덮는다(이전 응답이 다른 목록을 지우지 않게).
        const next: Record<string, number> = {}
        for (const id of idsRef.current) {
          const value = counts[id] ?? 0
          if (value > 0) next[id] = value
        }
        // 새 목록 밖의 이전 값은 버린다 — 피드가 바뀌면 카운트도 그 목록 기준.
        void prev
        return next
      })
    })
  }, [])

  useEffect(() => {
    refresh()
    let timer = 0
    const stop = watchSignalFollows(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => refresh(), 350)
    })
    return () => {
      window.clearTimeout(timer)
      stop()
    }
  }, [idsKey, refresh])

  // 다른 탭에서 따라타고 종료하면 이 화면도 맞춘다.
  useEffect(() => {
    const onStorage = () => setLocal(readLocalFollows())
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const isFollowing = useCallback((signalId: string) => localRef.current.includes(signalId), [])

  const markFollowed = useCallback((signalId: string) => {
    const wasFollowing = localRef.current.includes(signalId)
    const next = addLocalFollow(signalId)
    localRef.current = next
    setLocal(next)
    // 낙관적 +1 — 서버 응답이 오면 실제 인원으로 덮는다(중복 탭은 +0).
    setRemote((prev) => {
      if (wasFollowing) return prev
      return { ...prev, [signalId]: Math.max((prev[signalId] ?? 0) + 1, 1) }
    })
    void followSignalRemote(signalId).then((count) => {
      if (count === null) return
      setRemote((prev) => ({ ...prev, [signalId]: count }))
    })
  }, [])

  const markUnfollowed = useCallback((signalId: string) => {
    if (!localRef.current.includes(signalId)) return
    const next = removeLocalFollow(signalId)
    localRef.current = next
    setLocal(next)
    setRemote((prev) => {
      const value = Math.max(0, (prev[signalId] ?? 1) - 1)
      const copy = { ...prev }
      if (value > 0) copy[signalId] = value
      else delete copy[signalId]
      return copy
    })
    void unfollowSignalRemote(signalId).then((count) => {
      if (count === null) return
      setRemote((prev) => {
        const copy = { ...prev }
        if (count > 0) copy[signalId] = count
        else delete copy[signalId]
        return copy
      })
    })
  }, [])

  const counts = useMemo(() => {
    const out: Record<string, number> = {}
    const set = new Set(local)
    for (const id of ids) {
      const value = mergeFollowCount(remote[id] ?? 0, set.has(id))
      if (value > 0) out[id] = value
    }
    return out
  }, [ids, remote, local])

  return { counts, isFollowing, markFollowed, markUnfollowed, refresh }
}
