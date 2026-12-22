import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { SocketStatus, Ticker } from '../lib/types'
import { ALL_STATIC_SYMBOLS, SYMBOLS, TRADITIONAL_QUICK, registerInstruments } from '../lib/symbols'
import { fetchAllTickers, fetchInstruments, fetchTicker, mapTicker } from '../lib/okx'
import { OkxSocket } from '../lib/okxSocket'

interface MarketValue {
  prices: Record<string, Ticker>
  status: SocketStatus
  /** All live OKX USDT perpetual coin instIds; popular fallback until loaded. */
  instruments: string[]
  /** Start live ticker streaming for any coin (chart, signal card, picker). */
  ensureTicker: (instId: string) => void
  /** Refresh the all-coin REST snapshot used by the picker (throttled). */
  refreshSnapshot: () => void
}

const STATIC_INSTRUMENTS = ALL_STATIC_SYMBOLS.map((s) => s.instId)

const MarketContext = createContext<MarketValue>({
  prices: {},
  status: 'connecting',
  instruments: STATIC_INSTRUMENTS,
  ensureTicker: () => {},
  refreshSnapshot: () => {},
})

export function MarketProvider({ children }: { children: ReactNode }) {
  const [prices, setPrices] = useState<Record<string, Ticker>>({})
  const [status, setStatus] = useState<SocketStatus>('connecting')
  const [instruments, setInstruments] = useState<string[]>(() => STATIC_INSTRUMENTS)
  const socketRef = useRef<OkxSocket | null>(null)
  const ensuredRef = useRef<Set<string>>(new Set())
  const snapshotAtRef = useRef(0)

  const mergeTickers = useCallback((list: Ticker[], overwrite: boolean) => {
    if (!list.length) return
    setPrices((prev) => {
      const next = { ...prev }
      for (const ticker of list) {
        if (overwrite || !next[ticker.instId]) next[ticker.instId] = ticker
      }
      return next
    })
  }, [])

  const refreshSnapshot = useCallback(() => {
    if (Date.now() - snapshotAtRef.current < 30_000) return
    snapshotAtRef.current = Date.now()
    fetchAllTickers()
      .then((list) => mergeTickers(list, false))
      .catch(() => {
        snapshotAtRef.current = 0
      })
  }, [mergeTickers])

  const ensureTicker = useCallback((instId: string) => {
    if (!instId || ensuredRef.current.has(instId)) return
    ensuredRef.current.add(instId)
    registerInstruments([instId])
    socketRef.current?.subscribe('tickers', instId)
    fetchTicker(instId)
      .then((ticker) => {
        if (ticker) mergeTickers([ticker], false)
      })
      .catch(() => {
        /* socket will deliver; unknown/illiquid coins just show — */
      })
  }, [mergeTickers])

  useEffect(() => {
    let alive = true
    const socket = new OkxSocket()
    socketRef.current = socket

    socket.onStatus = (next) => {
      if (alive) setStatus(next)
    }
    socket.onTicker = (instId, raw) => {
      const ticker = mapTicker(raw)
      if (!alive || !ticker) return
      setPrices((prev) => ({ ...prev, [instId]: ticker }))
    }

    socket.start()
    for (const symbol of [...SYMBOLS, ...TRADITIONAL_QUICK]) {
      ensuredRef.current.add(symbol.instId)
      socket.subscribe('tickers', symbol.instId)
    }
    // Anything ensured before the socket existed.
    for (const instId of ensuredRef.current) socket.subscribe('tickers', instId)

    // Full coin universe + one all-coin snapshot for picker prices.
    // Subscribing to every coin over the socket would flood re-renders, so
    // live streaming is per-coin on demand via ensureTicker.
    fetchInstruments()
      .then((list) => {
        if (!alive) return
        registerInstruments(list)
        const instIds = list.map((item) => item.instId)
        setInstruments(instIds)
        return fetchAllTickers(new Set(instIds))
      })
      .then((list) => {
        if (!alive || !list) return
        snapshotAtRef.current = Date.now()
        mergeTickers(list, false)
      })
      .catch(() => {
        /* offline: popular fallback list + fallback prices keep working */
        refreshSnapshot()
      })

    return () => {
      alive = false
      socket.stop()
      if (socketRef.current === socket) socketRef.current = null
    }
  }, [mergeTickers, refreshSnapshot])

  const value = useMemo<MarketValue>(
    () => ({ prices, status, instruments, ensureTicker, refreshSnapshot }),
    [prices, status, instruments, ensureTicker, refreshSnapshot],
  )

  return <MarketContext.Provider value={value}>{children}</MarketContext.Provider>
}

export function useMarket(): MarketValue {
  return useContext(MarketContext)
}
