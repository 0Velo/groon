import { useCallback, useEffect, useState } from 'react'
import type { Candle, TimeframeKey } from '../lib/types'
import { BAR } from '../lib/symbols'
import { fetchCandles } from '../lib/okx'
import { OkxSocket } from '../lib/okxSocket'
import { mergeCandle } from '../lib/liveCandle'

interface CacheEntry {
  at: number
  candles: Candle[]
}

const cache = new Map<string, CacheEntry>()

/** Closed bars can be restitched by the socket; a slow REST pass keeps them honest. */
const RESYNC_MS = 60_000

export type CandleState = 'loading' | 'ready' | 'error'

export function useCandles(
  instId: string,
  timeframe: TimeframeKey,
): { candles: Candle[]; state: CandleState; retry: () => void } {
  const [candles, setCandles] = useState<Candle[]>([])
  const [state, setState] = useState<CandleState>('loading')
  const [attempt, setAttempt] = useState(0)

  const retry = useCallback(() => {
    cache.delete(`${instId}:${timeframe}`)
    setAttempt((n) => n + 1)
  }, [instId, timeframe])

  useEffect(() => {
    let alive = true
    const key = `${instId}:${timeframe}`
    const bar = BAR[timeframe]
    const cached = cache.get(key)

    if (cached) {
      setCandles(cached.candles)
      setState('ready')
    } else {
      setCandles([])
      setState('loading')
    }

    let loaded = Boolean(cached)

    const pull = () =>
      fetchCandles(instId, timeframe)
        .then((list) => {
          if (!alive || !list.length) return
          loaded = true
          cache.set(key, { at: Date.now(), candles: list })
          setCandles(list)
          setState('ready')
        })
        .catch(() => {
          // A failed resync must not blank a chart that is already drawing.
          if (!alive || loaded) return
          setState('error')
        })

    pull()

    // Live last candle for the visible instrument. OKX serves `candle*` on its
    // `business` websocket; OkxSocket routes the subscription there.
    const socket = new OkxSocket()
    socket.onCandle = (socketInstId, socketBar, candle) => {
      if (!alive || socketInstId !== instId || socketBar !== bar) return
      setCandles((prev) => mergeCandle(prev, candle))
    }
    socket.start()
    socket.subscribe(`candle${bar}`, instId)

    // The socket can fall silent without closing; a slow refetch catches new
    // bars, exchange-side fixes and anything missed while the tab slept.
    const resync = window.setInterval(pull, RESYNC_MS)

    return () => {
      alive = false
      window.clearInterval(resync)
      socket.stop()
    }
  }, [instId, timeframe, attempt])

  return { candles, state, retry }
}
