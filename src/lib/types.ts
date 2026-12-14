export type Side = 'long' | 'short'

export interface ChatItem {
  id: string
  kind: 'chat'
  author: string
  text: string
  createdAt: number
}

export interface SignalItem {
  id: string
  kind: 'signal'
  author: string
  instId: string
  side: Side
  entry: number
  tp: number
  sl: number
  leverage: number
  note: string
  createdAt: number
}

export type FeedItem = ChatItem | SignalItem

export interface Ticker {
  instId: string
  last: number
  open24h: number
  high24h: number
  low24h: number
  changePct: number
  /** 24h volume in base currency, when known (picker ordering) */
  volCcy24h?: number
  ts: number
}

export interface Candle {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/** UI timeframe key. OKX bar codes live in symbols.ts. */
export type TimeframeKey = '15m' | '1h' | '4h'

export type SocketStatus = 'connecting' | 'open' | 'offline'
