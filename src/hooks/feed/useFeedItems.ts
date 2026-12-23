/** 피드 아이템 상태 — 로드·실시간 구독·로컬 폴백·저장·닉네임. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FeedItem, Ticker } from '../../lib/types'
import { MAX_ITEMS, readFeed, readName, writeFeed, writeName } from '../../lib/store'
import { buildSeed } from '../../lib/seed'
import { supabase } from '../../lib/supabase'
import { notifyError } from './errors'
import { rowToItem, type FeedRow } from './rows'
import { bindFeedResume, reconcileFeedItems, realtimeRetryDelay, shouldReconnectFeedChannel } from './resume'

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

  // v0.17.3 — 화면 깜빡임 없이 최신 feed_items 를 다시 읽어 병합한다 (복귀·Realtime 끊김·알림 클릭).
  const refetchingRef = useRef(false)
  const silentRefetch = useCallback(async () => {
    const client = supabase
    if (!client || refetchingRef.current) return
    refetchingRef.current = true
    try {
      const { data, error } = await client
        .from('feed_items')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100)
      if (error) return
      const loaded = ((data ?? []) as FeedRow[])
        .map(rowToItem)
        .filter((item): item is FeedItem => item !== null)
      if (!loaded.length) return
      setItems((prev) => reconcileFeedItems(prev, loaded))
      setStale(false)
      setReady(true)
    } catch {
      /* 일시적인 네트워크 오류 — 다음 복귀 신호에서 다시 시도한다. */
    } finally {
      refetchingRef.current = false
    }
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

    let retryTimer = 0
    let retryAttempt = 0
    let channel: ReturnType<typeof client.channel>
    const connect = () => {
      channel = client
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
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            retryAttempt = 0
            return
          }
          if (!shouldReconnectFeedChannel(status) || cancelled || retryTimer) return
          // iOS 가 웹소켓을 끊어 둔 경우 — 그 사이 쌓인 글을 조용히 다시 읽고, 백오프 후 재구독한다.
          void silentRefetch()
          const delay = realtimeRetryDelay(retryAttempt)
          retryAttempt = Math.min(retryAttempt + 1, 6)
          retryTimer = window.setTimeout(() => {
            retryTimer = 0
            if (cancelled) return
            void client.removeChannel(channel)
            connect()
          }, delay)
        })
    }
    connect()

    return () => {
      cancelled = true
      window.clearTimeout(retryTimer)
      cleanupLocal?.()
      void client.removeChannel(channel)
    }
  }, [mergeItems, removeItem, startLocalMode, loadKey, silentRefetch])

  // v0.17.3 — 앱 복귀(visibilitychange·focus·pageshow·online)와 알림 클릭(SW message) 시 조용히 재조회.
  useEffect(() => {
    if (!supabase) return
    const container = typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : null
    const sw = container
      ? {
          addEventListener: (type: string, listener: (event: { data?: unknown }) => void) =>
            container.addEventListener(type, listener as EventListener),
          removeEventListener: (type: string, listener: (event: { data?: unknown }) => void) =>
            container.removeEventListener(type, listener as EventListener),
        }
      : null
    return bindFeedResume({
      doc: typeof document !== 'undefined' ? document : null,
      win: typeof window !== 'undefined' ? window : null,
      sw,
      onRefetch: () => void silentRefetch(),
    })
  }, [silentRefetch])

  useEffect(() => {
    if (!persistRef.current) return
    writeFeed(items)
  }, [items])

  const rename = useCallback((next: string) => {
    const trimmed = next.trim().slice(0, 32)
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
