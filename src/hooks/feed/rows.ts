/** feed_items 서버 row → 화면 아이템(ChatItem · SignalItem · PollItem). */
import type { ChatItem, FeedItem, PollItem, QuoteRef, SignalItem } from '../../lib/types'

export interface FeedRow {
  id: string
  kind: 'chat' | 'signal' | 'poll'
  author: string
  text: string | null
  inst_id: string | null
  side: 'long' | 'short' | null
  entry: number | string | null
  tp: number | string | null
  sl: number | string | null
  leverage: number | null
  note: string | null
  image_url: string | null
  author_avatar: string | null
  author_is_admin?: boolean | null
  poll_question?: string | null
  poll_options?: unknown[] | null
  poll_ends_at?: string | null
  reply_to?: string | null
  reply_to_id?: string | null
  reply_to_author?: string | null
  reply_to_text?: string | null
  status?: string | null
  close_price?: number | string | null
  close_reason?: string | null
  closed_at?: string | null
  /** v0.10.1 — 실제 거래소 연동 체결 메타 (수동 타점은 null/false). */
  verified_exchange?: string | null
  is_verified_trade?: boolean | null
  exchange_fill_id?: string | null
  created_at: string
}

function rowToQuote(row: FeedRow): QuoteRef | undefined {
  if (!row.reply_to_id || !row.reply_to_author) return undefined
  return { id: row.reply_to_id, author: row.reply_to_author, text: row.reply_to_text ?? '' }
}

export function rowToItem(row: FeedRow): FeedItem | null {
  const createdAt = new Date(row.created_at).getTime()
  if (!row.id || !row.author || Number.isNaN(createdAt)) return null
  if (row.kind === 'poll') {
    const options = Array.isArray(row.poll_options)
      ? row.poll_options.filter((option): option is string => typeof option === 'string')
      : []
    const question = typeof row.poll_question === 'string' ? row.poll_question.trim() : ''
    if (!question || options.length < 2 || options.length > 4) return null
    const item: PollItem = {
      id: row.id,
      kind: 'poll',
      author: row.author,
      authorAvatar: row.author_avatar ?? undefined,
      authorIsAdmin: row.author_is_admin === true,
      question,
      options,
      endsAt: row.poll_ends_at ? new Date(row.poll_ends_at).getTime() : undefined,
      createdAt,
    }
    if (item.endsAt !== undefined && Number.isNaN(item.endsAt)) item.endsAt = undefined
    return item
  }
  if (row.kind === 'chat') {
    const text = typeof row.text === 'string' ? row.text : ''
    const imageUrl = typeof row.image_url === 'string' && row.image_url ? row.image_url : undefined
    if (!text && !imageUrl) return null
    const item: ChatItem = { id: row.id, kind: 'chat', author: row.author, authorAvatar: row.author_avatar ?? undefined, authorIsAdmin: row.author_is_admin === true, text, imageUrl, replyTo: row.reply_to ?? undefined, quote: rowToQuote(row), createdAt }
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
    authorAvatar: row.author_avatar ?? undefined,
    authorIsAdmin: row.author_is_admin === true,
    instId: row.inst_id,
    side: row.side,
    entry: Number(row.entry),
    tp: Number(row.tp),
    sl: Number(row.sl),
    leverage: Number(row.leverage),
    note: row.note ?? '',
    createdAt,
    status: row.status === 'closed' ? 'closed' : 'open',
    closePrice: row.close_price == null ? undefined : Number(row.close_price),
    closeReason:
      row.close_reason === 'tp' || row.close_reason === 'sl' || row.close_reason === 'manual'
        ? row.close_reason
        : undefined,
    closedAt: row.closed_at ? new Date(row.closed_at).getTime() : undefined,
  }
  // 실체결 배지 — 서버가 true 로 표시하고 거래소 id 가 있을 때만 싣는다.
  if (row.is_verified_trade === true && typeof row.verified_exchange === 'string' && row.verified_exchange.trim()) {
    item.isVerifiedTrade = true
    item.verifiedExchange = row.verified_exchange.trim().toLowerCase()
    item.exchangeFillId = row.exchange_fill_id ?? null
  }
  if (![item.entry, item.tp, item.sl, item.leverage].every((v) => Number.isFinite(v))) return null
  return item
}
