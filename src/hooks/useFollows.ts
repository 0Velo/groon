import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { pushToast } from '../lib/toast'

/**
 * Follows (팔로워 / 팔로잉).
 *
 * The server of record is public.follows (see supabase/schema.sql). Until that
 * table exists — or when the app runs without Supabase / without a signed-in
 * account — the same API is served from localStorage ('chartmate.follows'), so
 * following works immediately and the UI never shows a hard error.
 */

const LOCAL_KEY = 'chartmate.follows'
const NAME_MAX = 16

export interface FollowsState {
  ready: boolean
  /** 'remote' = public.follows is live, 'local' = this device only. */
  source: 'remote' | 'local'
  /** Nicknames I follow (feed filter uses this). */
  followingList: string[]
  isFollowing: (target: string) => boolean
  /** Resolves true when the new state was stored somewhere (server or local). */
  toggleFollow: (target: string) => Promise<boolean>
  followersOf: (author: string) => string[]
  followingOf: (author: string) => string[]
  followerCount: (author: string) => number
  followingCount: (author: string) => number
}

interface Edge {
  follower: string
  following: string
}

/** localStorage shape: follower nickname -> nicknames they follow. */
type LocalMap = Record<string, string[]>

function readLocal(): LocalMap {
  try {
    const raw = localStorage.getItem(LOCAL_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: LocalMap = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue
      const list = value.filter((item): item is string => typeof item === 'string' && !!item.trim())
      if (list.length) out[key.slice(0, NAME_MAX)] = [...new Set(list.map((item) => item.slice(0, NAME_MAX)))]
    }
    return out
  } catch {
    return {}
  }
}

function writeLocal(map: LocalMap): void {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(map))
  } catch {
    /* storage blocked: follows stay in memory for this session */
  }
}

function localEdges(map: LocalMap): Edge[] {
  const edges: Edge[] = []
  for (const [follower, list] of Object.entries(map)) {
    for (const following of list) edges.push({ follower, following })
  }
  return edges
}

/** The follows table is optional right now: treat "no table" as local mode. */
function isMissingTable(error: { code?: string; message?: string; status?: number } | null): boolean {
  if (!error) return false
  const code = error.code ?? ''
  if (code === 'PGRST205' || code === '42P01' || code === 'PGRST204') return true
  if (error.status === 404) return true
  const message = (error.message ?? '').toLowerCase()
  return (
    message.includes('does not exist') ||
    message.includes('could not find the table') ||
    message.includes('schema cache')
  )
}

function normalize(name: string | null | undefined): string {
  return (name ?? '').trim().slice(0, NAME_MAX)
}

export function useFollows(me: string, authed: boolean): FollowsState {
  const [edges, setEdges] = useState<Edge[]>(() => localEdges(readLocal()))
  const [source, setSource] = useState<'remote' | 'local'>('local')
  const [ready, setReady] = useState(false)

  const edgesRef = useRef(edges)
  edgesRef.current = edges
  const sourceRef = useRef(source)
  sourceRef.current = source

  // Load every edge once (the table is tiny) and subscribe to live changes,
  // so follower/following counts work for any profile, not just mine.
  useEffect(() => {
    const client = supabase
    if (!client || !authed) {
      setEdges(localEdges(readLocal()))
      setSource('local')
      setReady(true)
      return
    }

    let alive = true
    setReady(false)
    void (async () => {
      const { data, error } = await client
        .from('follows')
        .select('follower_name, following_name')
        .order('created_at', { ascending: false })
        .limit(5000)
      if (!alive) return
      if (error) {
        // Missing table / not migrated yet: keep the local fallback, no toast.
        setSource('local')
        setEdges(localEdges(readLocal()))
        setReady(true)
        return
      }
      const loaded: Edge[] = ((data ?? []) as { follower_name: string; following_name: string }[])
        .filter((row) => !!row?.follower_name && !!row?.following_name)
        .map((row) => ({ follower: row.follower_name, following: row.following_name }))
      setSource('remote')
      setEdges(loaded)
      setReady(true)
    })()

    const channel = client
      .channel('follows-changes')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'follows' }, (payload) => {
        const row = payload.new as { follower_name?: string; following_name?: string }
        if (!row?.follower_name || !row?.following_name) return
        const edge = { follower: row.follower_name, following: row.following_name }
        setEdges((prev) =>
          prev.some((item) => item.follower === edge.follower && item.following === edge.following)
            ? prev
            : [...prev, edge],
        )
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'follows' }, (payload) => {
        const row = payload.old as { follower_name?: string; following_name?: string }
        if (!row?.follower_name || !row?.following_name) return
        setEdges((prev) =>
          prev.filter((item) => !(item.follower === row.follower_name && item.following === row.following_name)),
        )
      })
      .subscribe()

    return () => {
      alive = false
      void client.removeChannel(channel)
    }
  }, [authed])

  const followingSet = useMemo(
    () => new Set(edges.filter((edge) => edge.follower === me).map((edge) => edge.following)),
    [edges, me],
  )

  const followingList = useMemo(() => [...followingSet].sort((a, b) => a.localeCompare(b, 'ko')), [followingSet])

  const isFollowing = useCallback((target: string) => followingSet.has(normalize(target)), [followingSet])

  const followersOf = useCallback(
    (author: string) => {
      const key = normalize(author)
      if (!key) return []
      return edges
        .filter((edge) => edge.following === key)
        .map((edge) => edge.follower)
        .sort((a, b) => a.localeCompare(b, 'ko'))
    },
    [edges],
  )

  const followingOf = useCallback(
    (author: string) => {
      const key = normalize(author)
      if (!key) return []
      return edges
        .filter((edge) => edge.follower === key)
        .map((edge) => edge.following)
        .sort((a, b) => a.localeCompare(b, 'ko'))
    },
    [edges],
  )

  const persistLocal = useCallback((next: Edge[]) => {
    const map = readLocal()
    // Only my own row is trusted from this device.
    const mine = next.filter((edge) => edge.follower === me).map((edge) => edge.following)
    if (mine.length) map[me] = [...new Set(mine)]
    else delete map[me]
    writeLocal(map)
  }, [me])

  const toggleFollow = useCallback(
    async (target: string): Promise<boolean> => {
      const who = normalize(target)
      const mine = normalize(me)
      if (!who || !mine || who === mine) return false

      const current = edgesRef.current
      const exists = current.some((edge) => edge.follower === mine && edge.following === who)
      const next = exists
        ? current.filter((edge) => !(edge.follower === mine && edge.following === who))
        : [...current, { follower: mine, following: who }]

      setEdges(next)
      persistLocal(next)
      if (sourceRef.current !== 'remote') return true

      const client = supabase
      if (!client) return true
      const { error } = exists
        ? await client.from('follows').delete().eq('follower_name', mine).eq('following_name', who)
        : await client.from('follows').insert({ follower_name: mine, following_name: who })

      if (error) {
        if (isMissingTable(error)) {
          // Table not migrated yet: the local copy already holds the change.
          setSource('local')
          return true
        }
        setEdges(current)
        persistLocal(current)
        pushToast(`팔로우를 반영하지 못했어요: ${error.message}`, 'error')
        return false
      }
      return true
    },
    [me, persistLocal],
  )

  return useMemo(
    () => ({
      ready,
      source,
      followingList,
      isFollowing,
      toggleFollow,
      followersOf,
      followingOf,
      followerCount: (author: string) => followersOf(author).length,
      followingCount: (author: string) => followingOf(author).length,
    }),
    [ready, source, followingList, isFollowing, toggleFollow, followersOf, followingOf],
  )
}
