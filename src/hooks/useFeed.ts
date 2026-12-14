import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChatItem, FeedItem, SignalItem, Ticker } from '../lib/types'
import { MAX_ITEMS, newId, readFeed, readName, writeFeed, writeName } from '../lib/store'
import { buildSeed } from '../lib/seed'
import { supabase } from '../lib/supabase'

export type SignalDraft = Omit<SignalItem, 'id' | 'kind' | 'author' | 'createdAt'>

interface FeedState {
  items: FeedItem[]
  name: string
  ready: boolean
  sendChat: (text: string) => void
  shareSignal: (draft: SignalDraft) => void
  rename: (name: string) => void
  /** Local mode: clears the stored feed and rebuilds the seed. Server mode: reloads the shared feed. */
  resetFeed: () => void
  /** Admin only (RLS enforces server-side): delete any feed item. */
  deleteItem: (id: string) => void
}

interface FeedRow {
  id: string
  kind: 'chat' | 'signal'
  author: string
  text: string | null
  inst_id: string | null
  side: 'long' | 'short' | null
  entry: number | string | null
  tp: number | string | null
  sl: number | string | null
  leverage: number | null
  note: string | null
  created_at: string
}

function rowToItem(row: FeedRow): FeedItem | null {
  const createdAt = new Date(row.created_at).getTime()
  if (!row.id || !row.author || Number.isNaN(createdAt)) return null
  if (row.kind === 'chat') {
    if (typeof row.text !== 'string') return null
    const item: ChatItem = { id: row.id, kind: 'chat', author: row.author, text: row.text, createdAt }
    return item
  }
  if (
    row.kind !== 'signal' ||
    !row.inst_id ||
    (row.side !== 'long' && row.side !== 'short') ||
    row.entry == null ||
    row.tp == null ||
    row.sl == null ||
    row.leverage == null
  ) {
    return null
  }
  const item: SignalItem = {
    id: row.id,
    kind: 'signal',
    author: row.author,
    instId: row.inst_id,
    side: row.side,
    entry: Number(row.entry),
    tp: Number(row.tp),
    sl: Number(row.sl),
    leverage: Number(row.leverage),
    note: row.note ?? '',
    createdAt,
  }
  if (![item.entry, item.tp, item.sl, item.leverage].every((v) => Number.isFinite(v))) return null
  return item
}

function notifyError(message: string): void {
  console.error('[useFeed]', message)
  try {
    window.dispatchEvent(new CustomEvent('tcapp:toast', { detail: { message, type: 'error' } }))
  } catch {
    /* ignore */
  }
}

export function useFeed(prices: Record<string, Ticker>): FeedState {
  const [items, setItems] = useState<FeedItem[]>([])
  const [name, setName] = useState<string>(() => readName())
  const [ready, setReady] = useState(false)

  const pricesRef = useRef(prices)
  pricesRef.current = prices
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
        notifyError(`피드를 불러오지 못했어요: ${error.message}`)
        cleanupLocal = startLocalMode()
        return
      }
      const loaded = ((data ?? []) as FeedRow[])
        .map(rowToItem)
        .filter((item): item is FeedItem => item !== null)
        .sort((a, b) => a.createdAt - b.createdAt)
      setItems(loaded.slice(-MAX_ITEMS))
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
  }, [mergeItems, removeItem, startLocalMode])

  useEffect(() => {
    if (!persistRef.current) return
    writeFeed(items)
  }, [items])

  const sendChat = useCallback(
    (text: string) => {
      const trimmed = text.trim()
      if (!trimmed) return
      const item: ChatItem = {
        id: newId(),
        kind: 'chat',
        author: name,
        text: trimmed.slice(0, 280),
        createdAt: Date.now(),
      }
      append(item)
      if (!supabase) return
      void supabase
        .from('feed_items')
        .insert({ id: item.id, kind: 'chat', author: item.author, text: item.text })
        .then(({ error }) => {
          if (!error) return
          removeItem(item.id)
          notifyError(`메시지를 보내지 못했어요: ${error.message}`)
        })
    },
    [append, name, removeItem],
  )

  const shareSignal = useCallback(
    (draft: SignalDraft) => {
      const item: SignalItem = {
        ...draft,
        note: draft.note.slice(0, 60),
        leverage: Math.min(100, Math.max(1, Math.round(draft.leverage))),
        id: newId(),
        kind: 'signal',
        author: name,
        createdAt: Date.now(),
      }
      append(item)
      if (!supabase) return
      void supabase
        .from('feed_items')
        .insert({
          id: item.id,
          kind: 'signal',
          author: item.author,
          inst_id: item.instId,
          side: item.side,
          entry: item.entry,
          tp: item.tp,
          sl: item.sl,
          leverage: item.leverage,
          note: item.note,
        })
        .then(({ error }) => {
          if (!error) return
          removeItem(item.id)
          notifyError(`타점을 공유하지 못했어요: ${error.message}`)
        })
    },
    [append, name, removeItem],
  )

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

  const deleteItem = useCallback(
    (id: string) => {
      const removed = itemsRef.current.find((item) => item.id === id)
      removeItem(id)
      if (!supabase) return
      void supabase
        .from('feed_items')
        .delete()
        .eq('id', id)
        .then(({ error }) => {
          if (!error) return
          if (removed) mergeItems([removed])
          notifyError(`삭제하지 못했어요: ${error.message}`)
        })
    },
    [mergeItems, removeItem],
  )

  return useMemo(
    () => ({ items, name, ready, sendChat, shareSignal, rename, resetFeed, deleteItem }),
    [items, name, ready, sendChat, shareSignal, rename, resetFeed, deleteItem],
  )
}
