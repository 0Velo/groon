/** 피드 아이템 상태 — 로드·실시간 구독·로컬 폴백·저장·닉네임. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FeedItem, Ticker } from '../../lib/types'
import { MAX_ITEMS, readFeed, readName, writeFeed, writeName } from '../../lib/store'
import { buildSeed } from '../../lib/seed'
import { supabase } from '../../lib/supabase'
import { notifyError } from './errors'
import { rowToItem, type FeedRow } from './rows'

export function useFeedItems(
  prices: Record<string, Ticker>,
  authorAvatar: string | null = null,
  authorIsAdmin = false,
) {
  const [items, setItems] = useState<FeedItem[]>([])
  const [name, setName] = useState<string>(() => readName())
  const [ready, setReady] = useState(false)
  const [stale, setStale] = useState(false)
  /** 다시 읽기 요청 — 값이 바뀌면 아래 로드 효과가 한 번 더 돈다. */
  const [loadKey, setLoadKey] = useState(0)
  const reload = useCallback(() => setLoadKey((key) => key + 1), [])

  const pricesRef = useRef(prices)
  pricesRef.current = prices
  const authorAvatarRef = useRef(authorAvatar)
  authorAvatarRef.current = authorAvatar
  const authorIsAdminRef = useRef(authorIsAdmin)
  authorIsAdminRef.current = authorIsAdmin
  const persistRef = useRef(false)

  const mergeItems = useCallback((incoming: FeedItem[]) => {
    setItems((prev) => {
      const seen = new Set(prev.map((item) => item.id))
      const fresh = incoming.filter((item) => !seen.has(item.id))
      if (!fresh.length) return prev
      return [...prev, ...fresh].sort((a, b) => a.createdAt - b.createdAt).slice(-MAX_ITEMS)
    })
  }, [])

  const append = useCallback(
    (item: FeedItem) => {
      mergeItems([item])
    },
    [mergeItems],
  )

  const removeItem = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const replaceItem = useCallback((next: FeedItem) => {
    setItems((prev) => prev.map((item) => (item.id === next.id ? next : item)))
  }, [])

  // Existing localStorage / seed behaviour, used when Supabase env vars are
  // missing or the initial Supabase load fails. App never crashes without env.
  const startLocalMode = useCallback(() => {
    const stored = readFeed()
    if (stored.length) {
      setItems(stored)
      setReady(true)
      persistRef.current = true
      return () => undefined
    }
    let tries = 0
    const timer = window.setInterval(() => {
      tries += 1
      const hasPrices = Object.keys(pricesRef.current).length > 0
      if (!hasPrices && tries < 10) return
      window.clearInterval(timer)
      const seed = buildSeed(pricesRef.current)
      setItems(seed)
      writeFeed(seed)
      setReady(true)
      persistRef.current = true
    }, 250)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const client = supabase
    if (!client) return startLocalMode()

    let cancelled = false
    let cleanupLocal: (() => void) | undefined

    void (async () => {
      const { data, error } = await client
        .from('feed_items')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100)
      if (cancelled) return
      if (error) {
        setStale(true)
        notifyError(`피드를 불러오지 못했어요: ${error.message}`)
        cleanupLocal = startLocalMode()
        return
      }
      const loaded = ((data ?? []) as FeedRow[])
        .map(rowToItem)
        .filter((item): item is FeedItem => item !== null)
        .sort((a, b) => a.createdAt - b.createdAt)
      setItems(loaded.slice(-MAX_ITEMS))
      setStale(false)
      setReady(true)
      // Supabase is the source of truth; do not persist remote feed locally.
      persistRef.current = false
    })()

    const channel = client
      .channel('feed_items-changes')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'feed_items' },
        (payload) => {
          const item = rowToItem(payload.new as FeedRow)
          if (item) mergeItems([item])
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'feed_items' },
        (payload) => {
          const item = rowToItem(payload.new as FeedRow)
          if (!item) return
          setItems((prev) =>
            prev.some((existing) => existing.id === item.id)
              ? prev.map((existing) => (existing.id === item.id ? item : existing))
              : [...prev, item].sort((a, b) => a.createdAt - b.createdAt).slice(-MAX_ITEMS),
          )
        },
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'feed_items' },
        (payload) => {
          const oldId = (payload.old as { id?: string } | null)?.id
          if (oldId) removeItem(oldId)
        },
      )
      .subscribe()

    return () => {
      cancelled = true
      cleanupLocal?.()
      void client.removeChannel(channel)
    }
  }, [mergeItems, removeItem, startLocalMode, loadKey])

  useEffect(() => {
    if (!persistRef.current) return
    writeFeed(items)
  }, [items])

  const rename = useCallback((next: string) => {
    const trimmed = next.trim().slice(0, 16)
    if (!trimmed) return
    writeName(trimmed)
    setName(trimmed)
  }, [])

  const resetFeed = useCallback(() => {
    if (!supabase) {
      const seed = buildSeed(pricesRef.current)
      writeFeed(seed)
      setItems(seed)
      persistRef.current = true
      return
    }
    void supabase
      .from('feed_items')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100)
      .then(({ data, error }) => {
        if (error) {
          notifyError(`피드를 불러오지 못했어요: ${error.message}`)
          return
        }
        const loaded = ((data ?? []) as FeedRow[])
          .map(rowToItem)
          .filter((item): item is FeedItem => item !== null)
          .sort((a, b) => a.createdAt - b.createdAt)
        setItems(loaded.slice(-MAX_ITEMS))
        setReady(true)
      })
  }, [])

  const itemsRef = useRef(items)
  itemsRef.current = items

  return {
    items,
    name,
    ready,
    stale,
    reload,
    rename,
    resetFeed,
    mergeItems,
    append,
    removeItem,
    replaceItem,
    itemsRef,
    pricesRef,
    authorAvatarRef,
    authorIsAdminRef,
  }
}
