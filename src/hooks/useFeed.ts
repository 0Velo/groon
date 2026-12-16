import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChatItem, FeedItem, PollItem, QuoteRef, Side, SignalItem, Ticker } from '../lib/types'
import { ensureFeedNickname } from '../lib/auth'
import { MAX_ITEMS, newId, readFeed, readName, writeFeed, writeName } from '../lib/store'
import { buildSeed } from '../lib/seed'
import { supabase } from '../lib/supabase'
import type { PreparedImage } from '../lib/image'
import { baseOf } from '../lib/symbols'
import { averageEntry, copyNote, isCopyOf, isOpenSignal, pnlPct, switchLevels } from '../lib/signal'
import { precisionFor, roundTo, fmtPnl } from '../lib/format'

export const CHAT_IMAGE_BUCKET = 'chat-images'

export type SignalDraft = Omit<
  SignalItem,
  'id' | 'kind' | 'author' | 'authorAvatar' | 'authorIsAdmin' | 'createdAt' | 'status' | 'closePrice' | 'closeReason' | 'closedAt'
>

export type CloseReason = 'manual' | 'tp' | 'sl'

/** 투표 시트가 넘기는 초안 — 선택지는 앞에서 2~4개로 잘라 온다. */
export interface PollDraft {
  question: string
  options: string[]
  /** ms epoch. 없으면 마감 없음. */
  endsAt?: number
}

interface FeedState {
  items: FeedItem[]
  name: string
  ready: boolean
  /** 서버 피드 조회가 실패해 로컬 폴백으로 떨어졌는가 — 조용한 안내 배너용(v0.6.7). */
  stale: boolean
  /** 피드를 서버에서 다시 읽는다(배너의 '다시 시도'). */
  reload: () => void
  /** Resolves false when sending failed (composer keeps text/preview). */
  sendChat: (text: string, image?: PreparedImage, quote?: QuoteRef) => Promise<boolean>
  shareSignal: (draft: SignalDraft) => Promise<boolean>
  /** 원클릭 따라타기 — 원글과 같은 타점을 내 것으로 올린다. 이미 따라탔으면 false. */
  copySignal: (source: SignalItem) => Promise<boolean>
  /** 투표 올리기 — 게스트면 로그인 시트를 띄우고 false. */
  createPoll: (draft: PollDraft) => Promise<boolean>
  rename: (name: string) => void
  /** Local mode: clears the stored feed and rebuilds the seed. Server mode: reloads the shared feed. */
  resetFeed: () => void
  /** Admin only (RLS enforces server-side): delete any feed item. */
  deleteItem: (id: string) => void
  /** Owner only (RLS): edit TP/SL of my open signal. */
  updateSignalLevels: (id: string, tp: number, sl: number) => Promise<boolean>
  /**
   * Owner only: 추가매수 — 추가 진입가와 비중(%)으로 평단을 다시 계산해 entry 를 올린다.
   * 열린 포지션에서만.
   */
  addToPosition: (id: string, addPrice: number, addPercent: number) => Promise<boolean>
  /** Owner only: 레버리지 변경(1~100) — 열린 포지션에서만. */
  changeLeverage: (id: string, leverage: number) => Promise<boolean>
  /**
   * Owner only: 스위칭 — 현재가로 이 포지션을 종료하고, 반대 방향으로 같은 종목·레버리지의
   * 새 타점을 올린다(목표·손절은 기존 거리 비율을 옮겨 계산).
   */
  switchSignal: (id: string, live: number) => Promise<boolean>
  /** Owner only: close my signal + post a close announcement reply. */
  closeSignal: (id: string, closePrice: number, reason: CloseReason, switchTo?: Side) => Promise<boolean>
}

interface FeedRow {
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
  created_at: string
}

function rowToQuote(row: FeedRow): QuoteRef | undefined {
  if (!row.reply_to_id || !row.reply_to_author) return undefined
  return { id: row.reply_to_id, author: row.reply_to_author, text: row.reply_to_text ?? '' }
}

function rowToItem(row: FeedRow): FeedItem | null {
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
  if (![item.entry, item.tp, item.sl, item.leverage].every((v) => Number.isFinite(v))) return null
  return item
}

function notifyError(message: string): void {
  console.error('[useFeed]', message)
  try {
    window.dispatchEvent(new CustomEvent('tcapp:toast', { detail: { message, type: 'error' } }))
  } catch {
    /* ignore */
  }
}

/** 디스코드 로그인이 필요하다는 신호 — App 이 로그인 시트를 연다. */
function requestLogin(): void {
  try {
    window.dispatchEvent(new CustomEvent('tcapp:auth-required'))
  } catch {
    /* ignore */
  }
}

interface SendFailure {
  /** 사용자에게 그대로 보여 줄 한 문장. */
  text: string
  /** 토큰/권한 문제라 닉네임을 다시 심으면 풀릴 수 있다. */
  auth: boolean
  /** 로그인 자체가 없거나 만료됐다 — 로그인 시트를 열어도 되는 경우. */
  relogin: boolean
  /** 연결 문제라 한 번 더 시도할 만하다. */
  transient: boolean
}

/**
 * 보내기 실패를 사람이 읽을 수 있는 문장으로 바꾼다.
 *
 * supabase-js 는 실패를 항상 `Error` 로 주지 않는다 — 네트워크가 끊기면
 * `{message: 'TypeError: Failed to fetch'}` 같은 **평범한 객체**로, 응답이 JSON 이 아니면
 * `{message: '<html>…'}` 로 돌려준다. 그걸 `instanceof Error` 로만 판단하면
 * 화면에는 아무 정보 없는 "알 수 없는 오류"만 남는다(12-15 실제 사용자 화면).
 */
function describeError(error: unknown): SendFailure {
  const detail = (error ?? {}) as { message?: unknown; code?: unknown; hint?: unknown }
  const raw = typeof detail.message === 'string' ? detail.message : ''
  const code = typeof detail.code === 'string' ? detail.code : ''
  const message = raw.trim()
  const probe = `${message} ${code}`.toLowerCase()

  if (!message || /<html|<!doctype|<body|bad gateway|gateway time-?out|service unavailable/i.test(message)) {
    return { text: '서버가 응답하지 않았어요. 잠시 뒤 다시 보내 주세요', auth: false, relogin: false, transient: true }
  }
  if (/failed to fetch|load failed|networkerror|network error|fetch failed|err_internet|err_name_not_resolved|err_connection|offline|timeout/i.test(probe)) {
    return { text: '인터넷 연결이 끊겼어요. 연결을 확인하고 다시 보내 주세요', auth: false, relogin: false, transient: true }
  }
  if (/jwt|token|expired|401|pgrst30[0-9]|unauthorized/i.test(probe)) {
    return { text: '로그인이 만료됐어요. 디스코드로 다시 로그인해 주세요', auth: true, relogin: true, transient: false }
  }
  if (/42501|row-level security|permission denied|403/i.test(probe)) {
    // 로그인은 되어 있다 — 닉네임(토큰)만 어긋난 경우가 대부분이다.
    // 여기서 로그인 시트를 또 띄우면 이미 로그인한 사람에게 '디스코드로 시작하기'가 뜬다.
    return { text: '내 닉네임이 서버와 아직 안 맞아요. 잠시 뒤 다시 보내 주세요', auth: true, relogin: false, transient: false }
  }
  if (/char_length|too long|value too long|check constraint/i.test(probe)) {
    return { text: '내용이 너무 길어요. 조금 줄여 주세요', auth: false, relogin: false, transient: false }
  }
  return { text: message.slice(0, 160), auth: false, relogin: false, transient: false }
}

/** 지금 서버 세션이 살아 있는가 — 로그인 시트를 열어도 되는지 가르는 기준. */
async function hasServerSession(): Promise<boolean> {
  if (!supabase) return false
  try {
    const { data } = await supabase.auth.getSession()
    return !!data.session
  } catch {
    return false
  }
}

export function useFeed(prices: Record<string, Ticker>, authorAvatar: string | null = null, authorIsAdmin = false): FeedState {
  const [items, setItems] = useState<FeedItem[]>([])
  const [name, setName] = useState<string>(() => readName())
  const [ready, setReady] = useState(false)
  const [stale, setStale] = useState(false)
  /** 다시 읽기 요청 — 값이 바뀌면 아래 로드 효과가 한 번 더 돈다. */
  const [loadKey, setLoadKey] = useState(0)
  const reload = useCallback(() => setLoadKey((key) => key + 1), [])

  const pricesRef = useRef(prices)
  pricesRef.current = prices
  const authorAvatarRef = useRef(authorAvatar)
  authorAvatarRef.current = authorAvatar
  const authorIsAdminRef = useRef(authorIsAdmin)
  authorIsAdminRef.current = authorIsAdmin
  const persistRef = useRef(false)

  const mergeItems = useCallback((incoming: FeedItem[]) => {
    setItems((prev) => {
      const seen = new Set(prev.map((item) => item.id))
      const fresh = incoming.filter((item) => !seen.has(item.id))
      if (!fresh.length) return prev
      return [...prev, ...fresh].sort((a, b) => a.createdAt - b.createdAt).slice(-MAX_ITEMS)
    })
  }, [])

  const append = useCallback(
    (item: FeedItem) => {
      mergeItems([item])
    },
    [mergeItems],
  )

  const removeItem = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const replaceItem = useCallback((next: FeedItem) => {
    setItems((prev) => prev.map((item) => (item.id === next.id ? next : item)))
  }, [])

  // Existing localStorage / seed behaviour, used when Supabase env vars are
  // missing or the initial Supabase load fails. App never crashes without env.
  const startLocalMode = useCallback(() => {
    const stored = readFeed()
    if (stored.length) {
      setItems(stored)
      setReady(true)
      persistRef.current = true
      return () => undefined
    }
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
    const client = supabase
    if (!client) return startLocalMode()

    let cancelled = false
    let cleanupLocal: (() => void) | undefined

    void (async () => {
      const { data, error } = await client
        .from('feed_items')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100)
      if (cancelled) return
      if (error) {
        setStale(true)
        notifyError(`피드를 불러오지 못했어요: ${error.message}`)
        cleanupLocal = startLocalMode()
        return
      }
      const loaded = ((data ?? []) as FeedRow[])
        .map(rowToItem)
        .filter((item): item is FeedItem => item !== null)
        .sort((a, b) => a.createdAt - b.createdAt)
      setItems(loaded.slice(-MAX_ITEMS))
      setStale(false)
      setReady(true)
      // Supabase is the source of truth; do not persist remote feed locally.
      persistRef.current = false
    })()

    const channel = client
      .channel('feed_items-changes')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'feed_items' },
        (payload) => {
          const item = rowToItem(payload.new as FeedRow)
          if (item) mergeItems([item])
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'feed_items' },
        (payload) => {
          const item = rowToItem(payload.new as FeedRow)
          if (!item) return
          setItems((prev) =>
            prev.some((existing) => existing.id === item.id)
              ? prev.map((existing) => (existing.id === item.id ? item : existing))
              : [...prev, item].sort((a, b) => a.createdAt - b.createdAt).slice(-MAX_ITEMS),
          )
        },
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'feed_items' },
        (payload) => {
          const oldId = (payload.old as { id?: string } | null)?.id
          if (oldId) removeItem(oldId)
        },
      )
      .subscribe()

    return () => {
      cancelled = true
      cleanupLocal?.()
      void client.removeChannel(channel)
    }
  }, [mergeItems, removeItem, startLocalMode, loadKey])

  useEffect(() => {
    if (!persistRef.current) return
    writeFeed(items)
  }, [items])

  const sendChat = useCallback(
    async (text: string, image?: PreparedImage, quote?: QuoteRef): Promise<boolean> => {
      const trimmed = text.trim().slice(0, 280)
      if (!trimmed && !image) return false
      const item: ChatItem = {
        id: newId(),
        kind: 'chat',
        author: name,
        authorAvatar: authorAvatarRef.current ?? undefined,
        authorIsAdmin: authorIsAdminRef.current || undefined,
        text: trimmed,
        // Optimistic preview; swapped for the public URL after upload.
        imageUrl: image?.dataUrl,
        quote: quote ? { ...quote, text: quote.text.slice(0, 120) } : undefined,
        createdAt: Date.now(),
      }

      if (!supabase) {
        // Local mode keeps the (compressed) data URL in localStorage.
        // Guard the ~5MB storage quota so one photo cannot break the feed.
        if (image && image.dataUrl.length > 1_500_000) {
          notifyError('사진이 너무 커서 이 기기에 저장할 수 없어요')
          return false
        }
        append(item)
        return true
      }

      append(item)
      let storagePath: string | null = null
      try {
        // 세션이 없거나 만료됐으면 서버에 보내기 전에 로그인으로 안내한다
        // (RLS 가 막으면 화면에는 영문 정책 문구만 남았다).
        const { data: sessionData } = await supabase.auth.getSession()
        if (!sessionData.session) {
          removeItem(item.id)
          notifyError('디스코드로 먼저 로그인해 주세요')
          requestLogin()
          return false
        }
        // 첫 로그인 직후엔 토큰의 nickname 이 아직 없거나 끝에 공백이 붙어 있다.
        // RLS 가 토큰을 그대로 비교하므로, 보내기 전에 맞춰 두는 편이 빠르다.
        await ensureFeedNickname(item.author)
        let imageUrl: string | null = null
        if (image) {
          const { data: userData, error: userError } = await supabase.auth.getUser()
          if (userError || !userData.user) throw new Error('로그인이 필요해요')
          storagePath = `${userData.user.id}/${item.id}.${image.ext}`
          const { error: uploadError } = await supabase.storage
            .from(CHAT_IMAGE_BUCKET)
            .upload(storagePath, image.blob, { contentType: image.blob.type, upsert: false })
          if (uploadError) throw uploadError
          imageUrl = supabase.storage.from(CHAT_IMAGE_BUCKET).getPublicUrl(storagePath).data.publicUrl
        }
        const payload = {
          id: item.id,
          kind: 'chat',
          author: item.author,
          author_avatar: item.authorAvatar ?? null,
          author_is_admin: item.authorIsAdmin === true,
          text: item.text || null,
          image_url: imageUrl,
        }
        const withQuote = item.quote
          ? {
              ...payload,
              reply_to_id: item.quote.id,
              reply_to_author: item.quote.author,
              reply_to_text: item.quote.text.slice(0, 120),
            }
          : payload
        let { error } = await supabase.from('feed_items').insert(withQuote)
        if (error && item.quote) {
          // reply_* columns may not be migrated yet: keep the message, drop the
          // server-side quote instead of failing the send.
          const retry = await supabase.from('feed_items').insert(payload)
          error = retry.error
        }
        if (error && describeError(error).transient) {
          // 네트워크가 잠깐 끊긴 경우: 한 번만 다시 보낸다(그래도 안 되면 사유를 보여 준다).
          await new Promise((resolve) => window.setTimeout(resolve, 700))
          const retry = await supabase.from('feed_items').insert(item.quote ? withQuote : payload)
          error = retry.error
          if (error && item.quote) {
            const plain = await supabase.from('feed_items').insert(payload)
            error = plain.error
          }
          // 앞 시도가 서버에는 이미 들어갔을 수 있다(응답만 유실) — 중복 키는 성공으로 본다.
          if ((error as { code?: string } | null)?.code === '23505') error = null
        }
        if (error && describeError(error).auth) {
          // 로그인은 되어 있는데 RLS(42501)가 막았다: 토큰의 닉네임을 맞추고 **한 번만**
          // 다시 보낸다. 여기서 로그인 시트를 다시 띄우지 않는 것이 이 버그의 핵심 수정.
          const repaired = await ensureFeedNickname(item.author)
          if (repaired) {
            const again = await supabase.from('feed_items').insert(item.quote ? withQuote : payload)
            let againError = again.error
            if (againError && item.quote) {
              againError = (await supabase.from('feed_items').insert(payload)).error
            }
            if ((againError as { code?: string } | null)?.code === '23505') againError = null
            error = againError
          }
        }
        if (error) throw error
        if (imageUrl) replaceItem({ ...item, imageUrl })
        return true
      } catch (error) {
        removeItem(item.id)
        if (storagePath) {
          void supabase.storage.from(CHAT_IMAGE_BUCKET).remove([storagePath]).catch(() => undefined)
        }
        const failure = describeError(error)
        // 이미 로그인한 사람에게 로그인 시트를 또 띄우지 않는다 —
        // 세션이 실제로 사라졌을 때(만료·로그아웃)만 로그인으로 안내한다.
        if (failure.relogin || (failure.auth && !(await hasServerSession()))) requestLogin()
        notifyError(`메시지를 보내지 못했어요: ${failure.text}`)
        return false
      }
    },
    [append, name, removeItem, replaceItem],
  )

  const shareSignal = useCallback(
    async (draft: SignalDraft): Promise<boolean> => {
      const item: SignalItem = {
        ...draft,
        note: draft.note.slice(0, 60),
        leverage: Math.min(100, Math.max(1, Math.round(draft.leverage))),
        id: newId(),
        kind: 'signal',
        author: name,
        authorAvatar: authorAvatarRef.current ?? undefined,
        authorIsAdmin: authorIsAdminRef.current || undefined,
        createdAt: Date.now(),
      }
      append(item)
      if (!supabase) return true
      const { error } = await supabase.from('feed_items').insert({
        id: item.id,
        kind: 'signal',
        author: item.author,
        author_avatar: item.authorAvatar ?? null,
        author_is_admin: item.authorIsAdmin === true,
        inst_id: item.instId,
        side: item.side,
        entry: item.entry,
        tp: item.tp,
        sl: item.sl,
        leverage: item.leverage,
        note: item.note,
      })
      if (!error) return true
      removeItem(item.id)
      notifyError(`타점을 공유하지 못했어요: ${error.message}`)
      return false
    },
    [append, name, removeItem],
  )

  /**
   * 투표 올리기 — 채팅과 같은 게이트: 세션이 없으면 로그인 시트를 띄우고
   * 실패하면 낙관적 카드를 거둔다. 서버는 feed_items_guard_poll 트리거가
   * 선택지 개수·길이·마감 시점을 다시 검증한다.
   */
  const createPoll = useCallback(
    async (draft: PollDraft): Promise<boolean> => {
      const question = draft.question.trim().slice(0, 120)
      const options = draft.options
        .map((option) => option.trim().slice(0, 30))
        .filter((option) => option.length > 0)
        .slice(0, 4)
      if (!question || options.length < 2) return false
      const item: PollItem = {
        id: newId(),
        kind: 'poll',
        author: name,
        authorAvatar: authorAvatarRef.current ?? undefined,
        authorIsAdmin: authorIsAdminRef.current || undefined,
        question,
        options,
        endsAt: draft.endsAt,
        createdAt: Date.now(),
      }
      if (!supabase) {
        append(item)
        return true
      }
      append(item)
      try {
        const { data: sessionData } = await supabase.auth.getSession()
        if (!sessionData.session) {
          removeItem(item.id)
          notifyError('디스코드로 먼저 로그인해 주세요')
          requestLogin()
          return false
        }
        await ensureFeedNickname(item.author)
        const { error } = await supabase.from('feed_items').insert({
          id: item.id,
          kind: 'poll',
          author: item.author,
          author_avatar: item.authorAvatar ?? null,
          author_is_admin: item.authorIsAdmin === true,
          poll_question: item.question,
          poll_options: item.options,
          poll_ends_at: item.endsAt ? new Date(item.endsAt).toISOString() : null,
        })
        if (error) throw error
        return true
      } catch (error) {
        removeItem(item.id)
        const failure = describeError(error)
        if (failure.relogin || (failure.auth && !(await hasServerSession()))) requestLogin()
        notifyError(`투표를 올리지 못했어요: ${failure.text}`)
        return false
      }
    },
    [append, name, removeItem],
  )

  const rename = useCallback((next: string) => {
    const trimmed = next.trim().slice(0, 16)
    if (!trimmed) return
    writeName(trimmed)
    setName(trimmed)
  }, [])

  const resetFeed = useCallback(() => {
    if (!supabase) {
      const seed = buildSeed(pricesRef.current)
      writeFeed(seed)
      setItems(seed)
      persistRef.current = true
      return
    }
    void supabase
      .from('feed_items')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100)
      .then(({ data, error }) => {
        if (error) {
          notifyError(`피드를 불러오지 못했어요: ${error.message}`)
          return
        }
        const loaded = ((data ?? []) as FeedRow[])
          .map(rowToItem)
          .filter((item): item is FeedItem => item !== null)
          .sort((a, b) => a.createdAt - b.createdAt)
        setItems(loaded.slice(-MAX_ITEMS))
        setReady(true)
      })
  }, [])

  const itemsRef = useRef(items)
  itemsRef.current = items

  /**
   * 따라타기 — 폼 없이 같은 종목·방향·레버리지·목표가·손절가로 바로 올린다.
   * 진입가는 **지금 시도**를 써서 지금부터 따라가는 기록이 되게 하고(현재가가
   * 손절~목표 사이에 있을 때만 — 이미 선을 넘어 있으면 원글 진입가를 그대로), 메모의
   * `@원작자 타점 따라타기` 표식으로 같은 원글을 두 번 올릴 수 없게 한다.
   */
  const copySignal = useCallback(
    async (source: SignalItem): Promise<boolean> => {
      if (!isOpenSignal(source) || source.author === name) return false
      const already = itemsRef.current.some(
        (item): item is SignalItem =>
          item.kind === 'signal' && item.author === name && isOpenSignal(item) && isCopyOf(item, source),
      )
      if (already) return false
      const live = pricesRef.current[source.instId]?.last
      const inside =
        live !== undefined &&
        live > 0 &&
        (source.side === 'long'
          ? live > source.sl && live < source.tp
          : live < source.sl && live > source.tp)
      return shareSignal({
        instId: source.instId,
        side: source.side,
        entry: inside ? roundTo(live, precisionFor(live)) : source.entry,
        tp: source.tp,
        sl: source.sl,
        leverage: source.leverage,
        note: copyNote(source.author),
      })
    },
    [name, shareSignal],
  )

  const deleteItem = useCallback(
    (id: string) => {
      const removed = itemsRef.current.find((item) => item.id === id)
      removeItem(id)
      const client = supabase
      if (!client) return
      void client
        .from('feed_items')
        .delete()
        .eq('id', id)
        .then(({ error }) => {
          if (error) {
            if (removed) mergeItems([removed])
            notifyError(`삭제하지 못했어요: ${error.message}`)
            return
          }
          // Best-effort: drop the uploaded photo with its chat row.
          if (removed?.kind === 'chat' && removed.imageUrl) {
            const marker = `/storage/v1/object/public/${CHAT_IMAGE_BUCKET}/`
            const at = removed.imageUrl.indexOf(marker)
            if (at >= 0) {
              const path = decodeURIComponent(removed.imageUrl.slice(at + marker.length))
              void client.storage.from(CHAT_IMAGE_BUCKET).remove([path]).catch(() => undefined)
            }
          }
        })
    },
    [mergeItems, removeItem],
  )

  const updateSignalLevels = useCallback(
    async (id: string, tp: number, sl: number): Promise<boolean> => {
      const target = itemsRef.current.find(
        (item): item is SignalItem => item.kind === 'signal' && item.id === id,
      )
      if (!target || target.status === 'closed') return false
      const updated: SignalItem = { ...target, tp, sl }
      replaceItem(updated)
      if (!supabase) return true
      const { error } = await supabase.from('feed_items').update({ tp, sl }).eq('id', id)
      if (error) {
        replaceItem(target)
        notifyError(`익절/손절을 수정하지 못했어요: ${error.message}`)
        return false
      }
      return true
    },
    [replaceItem],
  )

  /**
   * 열린 포지션의 진입가·레버리지를 서버에 반영한다. 화면을 먼저 고쳐 두고
   * 실패하면 원래 값으로 되돌린다 — 카드의 수익률이 곰바로 새 평단을 따른다.
   */
  const patchPosition = useCallback(
    async (
      id: string,
      patch: Partial<Pick<SignalItem, 'entry' | 'leverage'>>,
      failureText: string,
    ): Promise<boolean> => {
      const target = itemsRef.current.find(
        (item): item is SignalItem => item.kind === 'signal' && item.id === id,
      )
      if (!target || target.status === 'closed') return false
      const updated: SignalItem = { ...target, ...patch }
      replaceItem(updated)
      if (!supabase) return true
      const { error } = await supabase.from('feed_items').update(patch).eq('id', id)
      if (error) {
        replaceItem(target)
        notifyError(`${failureText}: ${error.message}`)
        return false
      }
      return true
    },
    [replaceItem],
  )

  const addToPosition = useCallback(
    async (id: string, addPrice: number, addPercent: number): Promise<boolean> => {
      const target = itemsRef.current.find(
        (item): item is SignalItem => item.kind === 'signal' && item.id === id,
      )
      if (!target || target.status === 'closed') return false
      if (!(addPrice > 0) || !(addPercent > 0)) return false
      const precision = precisionFor(addPrice)
      const entry = roundTo(averageEntry(target.entry, addPrice, addPercent), precision)
      if (!(entry > 0)) return false
      return patchPosition(id, { entry }, '평단을 반영하지 못했어요')
    },
    [patchPosition],
  )

  const changeLeverage = useCallback(
    async (id: string, leverage: number): Promise<boolean> => {
      const target = itemsRef.current.find(
        (item): item is SignalItem => item.kind === 'signal' && item.id === id,
      )
      if (!target || target.status === 'closed') return false
      const next = Math.min(100, Math.max(1, Math.round(leverage)))
      if (!Number.isFinite(next) || next === target.leverage) return false
      return patchPosition(id, { leverage: next }, '레버리지를 바꾸지 못했어요')
    },
    [patchPosition],
  )

  const closeSignal = useCallback(
    async (id: string, closePrice: number, reason: CloseReason, switchTo?: Side): Promise<boolean> => {
      const target = itemsRef.current.find(
        (item): item is SignalItem => item.kind === 'signal' && item.id === id,
      )
      if (!target || target.status === 'closed' || !(closePrice > 0)) return false
      const closedAt = Date.now()
      const closed: SignalItem = {
        ...target,
        status: 'closed',
        closePrice,
        closeReason: reason,
        closedAt,
      }
      const pnl = pnlPct(target, closePrice)
      const reasonLabel = reason === 'tp' ? '익절' : reason === 'sl' ? '손절' : '수동 종료'
      const sideLabel = target.side === 'long' ? '롱' : '숏'
      const announcement: ChatItem = {
        id: newId(),
        kind: 'chat',
        author: name,
        authorAvatar: authorAvatarRef.current ?? undefined,
        authorIsAdmin: authorIsAdminRef.current || undefined,
        // 스위칭은 종료와 반대 타점이 한 번에 생기는 일이라, 공지에도 그 사실을 남긴다.
        text: switchTo
          ? `포지션 스위칭 · ${baseOf(target.instId)} ${sideLabel} → ${switchTo === 'long' ? '롱' : '숏'} ${fmtPnl(pnl)}`
          : `포지션 종료 · ${baseOf(target.instId)} ${sideLabel} ${fmtPnl(pnl)} (${reasonLabel})`,
        replyTo: target.id,
        createdAt: closedAt,
      }
      replaceItem(closed)
      append(announcement)
      if (!supabase) return true
      try {
        const { error } = await supabase
          .from('feed_items')
          .update({
            status: 'closed',
            close_price: closePrice,
            close_reason: reason,
            closed_at: new Date(closedAt).toISOString(),
          })
          .eq('id', id)
        if (error) throw error
        const { error: announceError } = await supabase.from('feed_items').insert({
          id: announcement.id,
          kind: 'chat',
          author: announcement.author,
          author_avatar: announcement.authorAvatar ?? null,
          author_is_admin: announcement.authorIsAdmin === true,
          text: announcement.text,
          reply_to: announcement.replyTo,
        })
        if (announceError) throw announceError
        return true
      } catch (error) {
        replaceItem(target)
        removeItem(announcement.id)
        const failure = describeError(error)
        if (failure.relogin) requestLogin()
        notifyError(`포지션을 종료하지 못했어요: ${failure.text}`)
        return false
      }
    },
    [append, name, removeItem, replaceItem],
  )

  /**
   * 스위칭(롱 ↔ 숏) — 지금 가격으로 이 포지션을 종료하고, 바로 반대 방향으로 새 타점을
   * 올린다. 종목·레버리지는 그대로, 목표·손절은 기존 거리 비율을 새 진입가에 옮긴다.
   * 종료가 됐는데 새 타점이 실패하면 그 사실을 따로 알린다(되돌리지 않고 상태를 밝힌다).
   */
  const switchSignal = useCallback(
    async (id: string, live: number): Promise<boolean> => {
      const target = itemsRef.current.find(
        (item): item is SignalItem => item.kind === 'signal' && item.id === id,
      )
      if (!target || target.status === 'closed' || !(live > 0)) return false
      const nextSide: Side = target.side === 'long' ? 'short' : 'long'
      const precision = precisionFor(live)
      const entry = roundTo(live, precision)
      const levels = switchLevels(entry, nextSide, target.entry, target.tp, target.sl, precision)
      if (!(levels.tp > 0) || !(levels.sl > 0)) return false
      const closed = await closeSignal(id, live, 'manual', nextSide)
      if (!closed) return false
      const posted = await shareSignal({
        instId: target.instId,
        side: nextSide,
        entry,
        tp: levels.tp,
        sl: levels.sl,
        leverage: target.leverage,
        note: `${target.side === 'long' ? '롱' : '숏'} → ${nextSide === 'long' ? '롱' : '숏'} 스위칭`,
      })
      if (!posted) notifyError('기존 포지션은 종료됐어요. 반대 타점은 올리지 못했어요')
      return posted
    },
    [closeSignal, shareSignal],
  )

  return useMemo(
    () => ({
      items,
      name,
      ready,
      stale,
      reload,
      sendChat,
      shareSignal,
      copySignal,
      createPoll,
      rename,
      resetFeed,
      deleteItem,
      updateSignalLevels,
      addToPosition,
      changeLeverage,
      switchSignal,
      closeSignal,
    }),
    [
      items,
      name,
      ready,
      stale,
      reload,
      sendChat,
      shareSignal,
      copySignal,
      createPoll,
      rename,
      resetFeed,
      deleteItem,
      updateSignalLevels,
      addToPosition,
      changeLeverage,
      switchSignal,
      closeSignal,
    ],
  )
}
