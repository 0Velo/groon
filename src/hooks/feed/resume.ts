/**
 * v0.17.3 — 알림을 보고 앱으로 돌아왔을 때 피드가 그대로 멈춰 보이지 않게 하는 복귀 재조회 로직.
 *
 * iOS Safari/PWA 는 백그라운드에 있는 동안 Supabase Realtime 웹소켓을 끊어 둔다.
 * 화면이 다시 보이거나(SW 알림 클릭 포함) 연결이 끊긴 것을 감지하면 조용히 최신 피드를 다시 읽는다.
 * 브라우저 없이 테스트할 수 있도록 이벤트 배선과 병합 규칙을 순수 함수로 둔다.
 */
import type { FeedItem } from '../../lib/types'
import { MAX_ITEMS } from '../../lib/store'

/** focus 와 visibilitychange 가 연달아 오므로 그 사이 중복 재조회는 버린다. */
export const FEED_RESUME_DEBOUNCE_MS = 1500
/** 서비스워커가 알림 클릭으로 열린 창에 보내는 신호. */
export const GROON_PUSH_OPEN = 'GROON_PUSH_OPEN'
/** Realtime 채널이 끊긴 뒤 재구독까지의 기본 간격 · 최대 간격. */
export const REALTIME_RETRY_BASE_MS = 3000
export const REALTIME_RETRY_MAX_MS = 60_000

/** Realtime 채널 상태 중 재구독이 필요한 것들. */
export function shouldReconnectFeedChannel(status: string): boolean {
  return status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED'
}

/** 재구독 대기열 — 3초에서 시작해 두 배씩, 60초에서 멈춘다. */
export function realtimeRetryDelay(attempt: number): number {
  const step = Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0
  return Math.min(REALTIME_RETRY_MAX_MS, REALTIME_RETRY_BASE_MS * 2 ** Math.min(step, 10))
}

function sameItem(a: FeedItem, b: FeedItem): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * 조용한 재조회 결과를 기존 목록에 반영한다 — 신규 추가 · 수정 · 삭제를 모두 따라간다.
 * 서버 응답이 비었거나 내용이 같으면 이전 배열을 그대로 돌려줘 화면이 깜빡이지 않는다.
 */
export function reconcileFeedItems(
  prev: FeedItem[],
  incoming: FeedItem[],
  max: number = MAX_ITEMS,
): FeedItem[] {
  if (!incoming.length) return prev
  const ordered = [...incoming].sort((a, b) => a.createdAt - b.createdAt).slice(-max)
  if (ordered.length === prev.length && ordered.every((item, index) => sameItem(item, prev[index]))) {
    return prev
  }
  return ordered
}

export interface FeedResumeDoc {
  readonly visibilityState?: string
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

export interface FeedResumeWin {
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

export interface FeedResumeSw {
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void
  removeEventListener(type: string, listener: (event: { data?: unknown }) => void): void
}

export interface BindFeedResumeOptions {
  doc?: FeedResumeDoc | null
  win?: FeedResumeWin | null
  sw?: FeedResumeSw | null
  onRefetch: () => void
  debounceMs?: number
  now?: () => number
}

/**
 * 복귀 신호 배선 — visibilitychange(보일 때) · focus · pageshow · online · SW message.
 * 화면이 보이지 않을 때 오는 신호는 버리고, 1.5초 안의 중복 신호는 한 번만 처리한다.
 * 알림 클릭 신호(GROON_PUSH_OPEN)는 기다리지 않고 즉시 재조회한다.
 */
export function bindFeedResume({
  doc,
  win,
  sw,
  onRefetch,
  debounceMs = FEED_RESUME_DEBOUNCE_MS,
  now = () => Date.now(),
}: BindFeedResumeOptions): () => void {
  let lastAt = 0
  let disposed = false
  const visible = () => !doc || doc.visibilityState === undefined || doc.visibilityState === 'visible'

  const trigger = (immediate: boolean) => {
    if (disposed) return
    const at = now()
    if (!immediate && at - lastAt < debounceMs) return
    lastAt = at
    onRefetch()
  }
  const onVisibility = () => {
    if (visible()) trigger(false)
  }
  const onResume = () => {
    if (visible()) trigger(false)
  }
  const onMessage = (event: { data?: unknown }) => {
    const data = event?.data
    if (!data || typeof data !== 'object') return
    if ((data as { type?: unknown }).type === GROON_PUSH_OPEN) trigger(true)
  }

  doc?.addEventListener('visibilitychange', onVisibility)
  win?.addEventListener('focus', onResume)
  win?.addEventListener('pageshow', onResume)
  win?.addEventListener('online', onResume)
  sw?.addEventListener('message', onMessage)

  return () => {
    disposed = true
    doc?.removeEventListener('visibilitychange', onVisibility)
    win?.removeEventListener('focus', onResume)
    win?.removeEventListener('pageshow', onResume)
    win?.removeEventListener('online', onResume)
    sw?.removeEventListener('message', onMessage)
  }
}
