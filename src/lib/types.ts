export type Side = 'long' | 'short'

/** Aggregate vote state of one poll, as seen by the current viewer. */
export interface PollTally {
  /** Votes per option index; shorter than options means those options have 0. */
  counts: number[]
  /** The viewer's own option index, or null while they have not voted. */
  mine: number | null
}

/** Snapshot of the message a chat replies to (quote row above the text). */
export interface QuoteRef {
  id: string
  author: string
  text: string
}

export interface ChatItem {
  id: string
  kind: 'chat'
  author: string
  /** Snapshot of author's profile photo URL at post time. */
  authorAvatar?: string
  /** Snapshot: author was the designated admin at post time. */
  authorIsAdmin?: boolean
  text: string
  /** Public storage URL (server) or data URL (local mode). */
  imageUrl?: string
  /** Set on position-close announcements: the signal they reply to. */
  replyTo?: string
  /** Generic reply: the quoted original (tap scrolls back to it). */
  quote?: QuoteRef
  createdAt: number
}

export interface SignalItem {
  id: string
  kind: 'signal'
  author: string
  authorAvatar?: string
  authorIsAdmin?: boolean
  instId: string
  side: Side
  entry: number
  tp: number
  sl: number
  leverage: number
  note: string
  createdAt: number
  status?: 'open' | 'closed'
  closePrice?: number
  closeReason?: 'manual' | 'tp' | 'sl'
  closedAt?: number
  /** 실제 거래소 API 연동으로 확인된 체결이면 거래소 id ('blofin') — 수동 타점은 없다 (v0.10.1). */
  verifiedExchange?: string | null
  /** 실제 거래소 체결 검증 여부 — true 일 때만 카드에 `실체결 · BloFin` 배지가 붙는다. */
  isVerifiedTrade?: boolean
  /** 거래소 체결 ID (중복 업로드 방지용). */
  exchangeFillId?: string | null
}

/** A feed poll: 2–4 options, one vote per account, re-tappable to change. */
export interface PollItem {
  id: string
  kind: 'poll'
  author: string
  authorAvatar?: string
  authorIsAdmin?: boolean
  question: string
  options: string[]
  /** Optional deadline (ms epoch). Results become public once it passes. */
  endsAt?: number
  createdAt: number
}

export type FeedItem = ChatItem | SignalItem | PollItem

/** v0.17.3 — 관리자 전용 투표 참여자 한 명 (poll_votes + public_profiles). */
export interface PollVoter {
  userId: string
  optionIndex: number
  createdAt: number
  name: string
  avatarUrl: string | null
}

export interface FeedComment {
  id: string
  itemId: string
  author: string
  authorAvatar?: string
  authorIsAdmin?: boolean
  text: string
  createdAt: number
}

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
export type TimeframeKey =
  | '1m' | '3m' | '5m' | '15m' | '30m'
  | '1h' | '2h' | '4h' | '6h' | '12h'
  | '1d' | '2d' | '3d' | '1w' | '1M'

export type SocketStatus = 'connecting' | 'open' | 'offline'
