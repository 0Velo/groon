import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChatItem, FeedItem, SignalItem, Ticker } from '../lib/types'
import { MAX_ITEMS, newId, readFeed, readName, writeFeed, writeName } from '../lib/store'
import { buildSeed } from '../lib/seed'

export type SignalDraft = Omit<SignalItem, 'id' | 'kind' | 'author' | 'createdAt'>

interface FeedState {
  items: FeedItem[]
  name: string
  ready: boolean
  sendChat: (text: string) => void
  shareSignal: (draft: SignalDraft) => void
  rename: (name: string) => void
  /** Clears the stored feed and rebuilds the first-run seed. */
  resetFeed: () => void
}

export function useFeed(prices: Record<string, Ticker>): FeedState {
  const [items, setItems] = useState<FeedItem[]>([])
  const [name, setName] = useState<string>(() => readName())
  const [ready, setReady] = useState(false)

  const pricesRef = useRef(prices)
  pricesRef.current = prices
  const persistRef = useRef(false)

  useEffect(() => {
    const stored = readFeed()
    if (stored.length) {
      setItems(stored)
      setReady(true)
      persistRef.current = true
      return
    }

    // Give the first ticker batch a moment so seeded entries sit near the live price.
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
    if (!persistRef.current) return
    writeFeed(items)
  }, [items])

  const append = useCallback((item: FeedItem) => {
    setItems((prev) => [...prev, item].slice(-MAX_ITEMS))
  }, [])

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
    },
    [append, name],
  )

  const shareSignal = useCallback(
    (draft: SignalDraft) => {
      const item: SignalItem = {
        ...draft,
        id: newId(),
        kind: 'signal',
        author: name,
        createdAt: Date.now(),
      }
      append(item)
    },
    [append, name],
  )

  const rename = useCallback((next: string) => {
    const trimmed = next.trim().slice(0, 16)
    if (!trimmed) return
    writeName(trimmed)
    setName(trimmed)
  }, [])

  const resetFeed = useCallback(() => {
    const seed = buildSeed(pricesRef.current)
    writeFeed(seed)
    setItems(seed)
    persistRef.current = true
  }, [])

  return useMemo(
    () => ({ items, name, ready, sendChat, shareSignal, rename, resetFeed }),
    [items, name, ready, sendChat, shareSignal, rename, resetFeed],
  )
}
