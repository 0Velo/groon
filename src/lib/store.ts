import type { FeedItem } from './types'

const FEED_KEY = 'tcapp.feed.v2'
const NAME_KEY = 'tcapp.name.v1'

export const MAX_ITEMS = 400

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function isFeedItem(value: unknown): value is FeedItem {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<FeedItem> & { kind?: string; text?: string; imageUrl?: unknown }
  if (typeof item.id !== 'string' || typeof item.author !== 'string') return false
  if (typeof item.createdAt !== 'number') return false
  if (item.kind === 'chat')
    return (
      typeof item.text === 'string' &&
      (item.imageUrl === undefined || typeof item.imageUrl === 'string')
    )
  if (item.kind === 'poll') {
    return (
      typeof item.question === 'string' &&
      Array.isArray(item.options) &&
      item.options.length >= 2 &&
      item.options.length <= 4 &&
      item.options.every((option) => typeof option === 'string') &&
      (item.endsAt === undefined || typeof item.endsAt === 'number')
    )
  }
  if (item.kind === 'signal') {
    return (
      typeof item.instId === 'string' &&
      (item.side === 'long' || item.side === 'short') &&
      typeof item.entry === 'number' &&
      typeof item.tp === 'number' &&
      typeof item.sl === 'number' &&
      typeof item.leverage === 'number' &&
      typeof item.note === 'string'
    )
  }
  return false
}

export function readFeed(): FeedItem[] {
  try {
    const raw = localStorage.getItem(FEED_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isFeedItem).sort((a, b) => a.createdAt - b.createdAt)
  } catch {
    return []
  }
}

export function writeFeed(items: FeedItem[]): void {
  try {
    localStorage.setItem(FEED_KEY, JSON.stringify(items.slice(-MAX_ITEMS)))
  } catch {
    /* storage full or blocked: keep the session usable */
  }
}

function randomNickname(): string {
  return `트레이더${Math.floor(1000 + Math.random() * 9000)}`
}

export function readName(): string {
  try {
    const stored = localStorage.getItem(NAME_KEY)?.trim()
    if (stored) return stored
  } catch {
    /* ignore */
  }
  const name = randomNickname()
  writeName(name)
  return name
}

export function writeName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name.trim().slice(0, 32))
  } catch {
    /* ignore */
  }
}
