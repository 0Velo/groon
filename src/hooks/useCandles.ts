import { useCallback, useEffect, useState } from 'react'
import type { Candle, TimeframeKey } from '../lib/types'
import { BAR } from '../lib/symbols'
import { fetchCandles } from '../lib/okx'
import { OkxSocket } from '../lib/okxSocket'

interface CacheEntry {
  at: number
  candles: Candle[]
}

const cache = new Map<string, CacheEntry>()

function mergeCandle(list: Candle[], candle: Candle): Candle[] {
  if (!list.length) return [candle]
  const last = list[list.length - 1]
  if (candle.time === last.time) return [...list.slice(0, -1), { ...last, ...candle }]
  if (candle.time > last.time) return [...list, candle].slice(-400)
  const index = list.findIndex((c) => c.time === candle.time)
  if (index < 0) return list
  const next = list.slice()
  next[index] = { ...next[index], ...candle }
  return next
}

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

    fetchCandles(instId, timeframe)
      .then((list) => {
        if (!alive) return
        cache.set(key, { at: Date.now(), candles: list })
        setCandles(list)
        setState('ready')
      })
      .catch(() => {
        if (!alive) return
        if (cached) {
          setCandles(cached.candles)
          setState('ready')
        } else {
          setState('error')
        }
      })

    // Live last candle for the visible instrument.
    const socket = new OkxSocket()
    socket.onCandle = (socketInstId, socketBar, candle) => {
      if (!alive || socketInstId !== instId || socketBar !== bar) return
      setCandles((prev) => mergeCandle(prev, candle))
    }
    socket.start()
    socket.subscribe(`candle${bar}`, instId)

    return () => {
      alive = false
      socket.stop()
    }
  }, [instId, timeframe, attempt])

  return { candles, state, retry }
}
