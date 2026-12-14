import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { SocketStatus, Ticker } from '../lib/types'
import { SYMBOLS } from '../lib/symbols'
import { fetchTickers, mapTicker } from '../lib/okx'
import { OkxSocket } from '../lib/okxSocket'

interface MarketValue {
  prices: Record<string, Ticker>
  status: SocketStatus
}

const MarketContext = createContext<MarketValue>({ prices: {}, status: 'connecting' })

export function MarketProvider({ children }: { children: ReactNode }) {
  const [prices, setPrices] = useState<Record<string, Ticker>>({})
  const [status, setStatus] = useState<SocketStatus>('connecting')

  useEffect(() => {
    let alive = true
    const socket = new OkxSocket()

    socket.onStatus = (next) => {
      if (alive) setStatus(next)
    }
    socket.onTicker = (instId, raw) => {
      const ticker = mapTicker(raw)
      if (!alive || !ticker) return
      setPrices((prev) => ({ ...prev, [instId]: ticker }))
    }

    socket.start()
    for (const symbol of SYMBOLS) socket.subscribe('tickers', symbol.instId)

    // One REST snapshot so the first paint already shows numbers.
    fetchTickers(SYMBOLS.map((s) => s.instId))
      .then((list) => {
        if (!alive) return
        setPrices((prev) => {
          const next = { ...prev }
          for (const ticker of list) if (!next[ticker.instId]) next[ticker.instId] = ticker
          return next
        })
      })
      .catch(() => {
        /* the socket is the primary source; keep the fallback prices */
      })

    return () => {
      alive = false
      socket.stop()
    }
  }, [])

  return <MarketContext.Provider value={{ prices, status }}>{children}</MarketContext.Provider>
}

export function useMarket(): MarketValue {
  return useContext(MarketContext)
}
