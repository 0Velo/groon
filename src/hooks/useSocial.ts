import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { supabase } from '../lib/supabase'
import { newId } from '../lib/store'
import type { FeedComment, PollTally, PollVoter } from '../lib/types'
import { fetchProfilesByIds } from '../lib/avatarRemote'
import { groupPollVoters, type PollVoteRow } from '../lib/pollVoters'
import { LikeBook, likeStateOf, type LikeError, type LikeResult, type LikeRow, type LikeState, type LikeTransport } from './feed/likes'

export type { LikeState }

const localLikeTransport: LikeTransport = {
  async insert(itemId, nickname) {
    const local = readLocal()
    local.likes[itemId] = [...new Set([...(local.likes[itemId] ?? []), nickname])]
    writeLocal(local)
    return { error: null }
  },
  async remove(itemId, nickname) {
    const local = readLocal()
    const names = new Set(local.likes[itemId] ?? [])
    names.delete(nickname)
    local.likes[itemId] = [...names]
    writeLocal(local)
    return { error: null }
  },
}

const remoteLikeTransport: LikeTransport = {
  async insert(itemId, uid): Promise<LikeResult> {
    if (!supabase) return { error: { message: '서버에 연결되어 있지 않아요' } }
    const { error } = await supabase.from('feed_likes').insert({ item_id: itemId, user_id: uid })
    return { error: (error as LikeError | null) ?? null }
  },
  async remove(itemId, uid): Promise<LikeResult> {
    if (!supabase) return { error: { message: '서버에 연결되어 있지 않아요' } }
    const { error } = await supabase.from('feed_likes').delete().eq('item_id', itemId).eq('user_id', uid)
    return { error: (error as LikeError | null) ?? null }
  },
}
interface CommentRow {
  id: string; item_id: string; author: string
  author_avatar: string | null; author_is_admin: boolean | null
  text: string; created_at: string
}

const LOCAL_KEY = 'tcapp.social.v1'

interface LocalSocial {
  likes: Record<string, string[]> // itemId -> nicknames
  comments: FeedComment[]
  polls: Record<string, { counts: number[]; mine: number | null }> // itemId -> local tally
}

function readLocal(): LocalSocial {
  try {
    const raw = localStorage.getItem(LOCAL_KEY)
    if (raw) {
      const p = JSON.parse(raw) as LocalSocial
      if (p.likes && p.comments) return { likes: p.likes, comments: p.comments, polls: p.polls ?? {} }
    }
  } catch { /* ignore */ }
  return { likes: {}, comments: [], polls: {} }
}
function writeLocal(v: LocalSocial) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(v)) } catch { /* ignore */ }
}

function toast(message: string) {
  try { window.dispatchEvent(new CustomEvent('tcapp:toast', { detail: { message, type: 'error' } })) } catch { /* ignore */ }
}

function bump(counts: number[], index: number, delta: number): number[] {
  const next = [...counts]
  while (next.length <= index) next.push(0)
  next[index] = Math.max(0, (next[index] ?? 0) + delta)
  return next
}

function rowToComment(r: CommentRow): FeedComment {
  return {
    id: r.id, itemId: r.item_id, author: r.author,
    authorAvatar: r.author_avatar ?? undefined,
    authorIsAdmin: r.author_is_admin === true,
    text: r.text, createdAt: new Date(r.created_at).getTime(),
  }
}

export function useSocial(
  itemIds: string[],
  name: string,
  photo: string | null,
  isAdmin: boolean,
  pollIds: string[] = [],
) {
  // 좋아요는 LikeBook(Set 기반) 하나가 관리한다 — 연타 잠금·중복 제거·Realtime 멱등.
  const bookRef = useRef<LikeBook | null>(null)
  if (!bookRef.current) bookRef.current = new LikeBook()
  const book = bookRef.current
  const likerMap = useSyncExternalStore(book.subscribe, book.getSnapshot, book.getSnapshot)
  const [commentCounts, setCommentCounts] = useState<Record<string, number>>({})
  const [pollVotes, setPollVotes] = useState<Record<string, PollTally>>({})
  // v0.17.3 — 관리자 전용: 투표 참여자 명단 (poll_id → 누가 어떤 항목에 투표했는지).
  const [pollVoters, setPollVoters] = useState<Record<string, PollVoter[]>>({})
  const pollIdsKey = useMemo(() => [...new Set(pollIds)].sort().join(','), [pollIds])
  const refreshVotersRef = useRef<(() => void) | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const idsKey = useMemo(() => [...new Set(itemIds)].sort().join(','), [itemIds])
  const userIdRef = useRef<string | null>(null)
  userIdRef.current = userId
  const nameRef = useRef(name); nameRef.current = name
  const isAdminRef = useRef(isAdmin); isAdminRef.current = isAdmin
  // 카운트 = 좋아요 누른 사람 Set 크기, 내 하트 = 그 Set 에 내 key 가 있는지.
  const viewerKey = supabase ? userId : name
  const likes = useMemo(() => {
    const out: Record<string, LikeState> = {}
    for (const [id, keys] of Object.entries(likerMap)) out[id] = likeStateOf(keys, viewerKey)
    return out
  }, [likerMap, viewerKey])

  // Current user id (server mode).
  useEffect(() => {
    if (!supabase) return
    let alive = true
    void supabase.auth.getUser().then(({ data }) => { if (alive) setUserId(data.user?.id ?? null) })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => setUserId(session?.user?.id ?? null))
    return () => { alive = false; sub.subscription.unsubscribe() }
  }, [])

  const applyLocal = useCallback(() => {
    const local = readLocal()
    const rows: LikeRow[] = []
    for (const [itemId, names] of Object.entries(local.likes)) {
      for (const user_id of new Set(names ?? [])) rows.push({ item_id: itemId, user_id })
    }
    book.replaceFromRows(rows, Object.keys(local.likes))
    const counts: Record<string, number> = {}
    for (const c of local.comments) counts[c.itemId] = (counts[c.itemId] ?? 0) + 1
    setCommentCounts(counts); setPollVotes(local.polls ?? {})
  }, [book])

  // v0.17.3 — 관리자만: poll_votes 행 + public_profiles 닉네임·사진을 읽어 poll 별 명단으로 묶는다.
  // 비관리자(!isAdmin)는 조회 자체를 하지 않고 상태를 비워 둔다.
  useEffect(() => {
    if (!isAdmin || !supabase || !pollIdsKey) {
      refreshVotersRef.current = null
      setPollVoters({})
      return
    }
    const client = supabase
    const ids = pollIdsKey.split(',')
    let alive = true
    const load = async () => {
      try {
        const { data, error } = await client
          .from('poll_votes')
          .select('poll_id, user_id, option_index, created_at')
          .in('poll_id', ids)
          .order('created_at', { ascending: true })
          .limit(2000)
        if (error || !data || !alive) return
        const rows = data as PollVoteRow[]
        const voterIds = [...new Set(rows.map((row) => row.user_id).filter(Boolean))]
        const profiles = voterIds.length ? await fetchProfilesByIds(voterIds) : {}
        if (!alive) return
        setPollVoters(groupPollVoters(rows, profiles))
      } catch {
        /* 명단은 보조 정보 — 실패해도 투표 기능은 그대로 */
      }
    }
    refreshVotersRef.current = () => void load()
    void load()
    return () => {
      alive = false
      refreshVotersRef.current = null
    }
  }, [isAdmin, pollIdsKey])

  // Load counts for visible items.
  useEffect(() => {
    if (!idsKey) return
    const ids = idsKey.split(',')
    if (!supabase) { applyLocal(); return }
    let alive = true
    void (async () => {
      const [likeRes, commentRes, voteRes] = await Promise.all([
        supabase.from('feed_likes').select('item_id, user_id').in('item_id', ids),
        supabase.from('feed_comments').select('item_id').in('item_id', ids),
        supabase.from('poll_votes').select('poll_id, user_id, option_index').in('poll_id', ids),
      ])
      if (!alive) return
      if (!likeRes.error && likeRes.data) {
        // 행이 중복돼 와도 Set 이 한 번만 세고, 진행 중인 글은 낙관적 상태를 유지한다.
        book.replaceFromRows(likeRes.data as LikeRow[], ids)
      }
      if (!commentRes.error && commentRes.data) {
        const counts: Record<string, number> = {}
        for (const row of commentRes.data as { item_id: string }[]) counts[row.item_id] = (counts[row.item_id] ?? 0) + 1
        setCommentCounts((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, counts[id] ?? 0])) }))
      }
      if (!voteRes.error && voteRes.data) {
        const tallies: Record<string, PollTally> = {}
        for (const row of voteRes.data as PollVoteRow[]) {
          const cur = tallies[row.poll_id] ?? { counts: [], mine: null }
          const counts = bump(cur.counts, row.option_index, 1)
          tallies[row.poll_id] = { counts, mine: row.user_id === userIdRef.current ? row.option_index : cur.mine }
        }
        setPollVotes((prev) => ({ ...prev, ...tallies }))
      }
    })()
    return () => { alive = false }
  }, [idsKey, userId, applyLocal, book])

  // Realtime like/comment changes.
  useEffect(() => {
    const client = supabase
    if (!client) return
    const channel = client
      .channel('feed-social-changes')
      // 좋아요는 사용자 id 를 Set 에 넣고 빼는 멱등 연산 — 내 에코·중복 이벤트가 와도 카운트가 안 뛴다.
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'feed_likes' }, (p) => {
        const row = p.new as LikeRow
        if (row?.item_id && row?.user_id) book.addRemoteLiker(row.item_id, row.user_id)
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'feed_likes' }, (p) => {
        const row = p.old as Partial<LikeRow>
        if (row?.item_id && row?.user_id) book.removeRemoteLiker(row.item_id, row.user_id)
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'feed_comments' }, (p) => {
        const row = p.new as CommentRow
        setCommentCounts((prev) => ({ ...prev, [row.item_id]: (prev[row.item_id] ?? 0) + 1 }))
        window.dispatchEvent(new CustomEvent('tcapp:comment', { detail: rowToComment(row) }))
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'feed_comments' }, (p) => {
        const row = p.old as Partial<CommentRow>
        if (!row.item_id) return
        setCommentCounts((prev) => ({ ...prev, [row.item_id!]: Math.max(0, (prev[row.item_id!] ?? 0) - 1) }))
        window.dispatchEvent(new CustomEvent('tcapp:comment-deleted', { detail: { id: row.id, itemId: row.item_id } }))
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'poll_votes' }, (p) => {
        const row = p.new as PollVoteRow
        if (isAdminRef.current) refreshVotersRef.current?.()
        if (row.user_id === userIdRef.current) return // optimistic already applied
        const pollId = row.poll_id
        setPollVotes((prev) => {
          const cur = prev[pollId] ?? { counts: [], mine: null }
          return { ...prev, [pollId]: { counts: bump(cur.counts, row.option_index, 1), mine: cur.mine } }
        })
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'poll_votes' }, (p) => {
        const row = p.new as PollVoteRow
        if (isAdminRef.current) refreshVotersRef.current?.()
        const old = p.old as Partial<PollVoteRow>
        if (row.user_id === userIdRef.current) return // optimistic already applied
        const pollId = row.poll_id
        const oldIndex = old.option_index
        setPollVotes((prev) => {
          const cur = prev[pollId] ?? { counts: [], mine: null }
          let counts = cur.counts
          if (typeof oldIndex === 'number' && oldIndex !== row.option_index) {
            counts = bump(counts, oldIndex, -1)
          }
          return { ...prev, [pollId]: { counts: bump(counts, row.option_index, 1), mine: cur.mine } }
        })
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'poll_votes' }, (p) => {
        const row = p.old as Partial<PollVoteRow>
        if (isAdminRef.current) refreshVotersRef.current?.()
        if (!row.poll_id || typeof row.option_index !== 'number') return
        if (row.user_id === userIdRef.current) return
        const pollId = row.poll_id
        const index = row.option_index
        setPollVotes((prev) => {
          const cur = prev[pollId]
          if (!cur) return prev
          return { ...prev, [pollId]: { counts: bump(cur.counts, index, -1), mine: cur.mine } }
        })
      })
      .subscribe()
    return () => { void client.removeChannel(channel) }
  }, [book])

  const toggleLike = useCallback(async (itemId: string): Promise<boolean> => {
    if (!supabase) {
      const out = await book.toggle(itemId, nameRef.current, localLikeTransport)
      return out.ok
    }
    const uid = userIdRef.current
    if (!uid) return false
    const out = await book.toggle(itemId, uid, remoteLikeTransport)
    if (!out.ok && out.error) {
      toast(`좋아요를 반영하지 못했어요: ${out.error.message ?? '잠시 후 다시 시도해 주세요'}`)
    }
    return out.ok
  }, [book])

  const loadComments = useCallback(async (itemId: string): Promise<FeedComment[]> => {
    if (!supabase) return readLocal().comments.filter((c) => c.itemId === itemId).sort((a, b) => a.createdAt - b.createdAt)
    const { data, error } = await supabase
      .from('feed_comments').select('*').eq('item_id', itemId)
      .order('created_at', { ascending: true }).limit(200)
    if (error) { toast(`댓글을 불러오지 못했어요: ${error.message}`); return [] }
    return ((data ?? []) as CommentRow[]).map(rowToComment)
  }, [])

  const addComment = useCallback(async (itemId: string, text: string): Promise<FeedComment | null> => {
    const trimmed = text.trim().slice(0, 280)
    if (!trimmed) return null
    const comment: FeedComment = {
      id: newId(), itemId, author: nameRef.current,
      authorAvatar: photo?.startsWith('http') ? photo : undefined,
      authorIsAdmin: isAdmin || undefined, text: trimmed, createdAt: Date.now(),
    }
    if (!supabase) {
      const local = readLocal(); local.comments.push(comment); writeLocal(local)
      setCommentCounts((prev) => ({ ...prev, [itemId]: (prev[itemId] ?? 0) + 1 }))
      return comment
    }
    if (!userIdRef.current) return null
    const { error } = await supabase.from('feed_comments').insert({
      id: comment.id, item_id: itemId, author: comment.author,
      author_avatar: comment.authorAvatar ?? null,
      author_is_admin: comment.authorIsAdmin === true, text: trimmed,
    })
    if (error) { toast(`댓글을 달지 못했어요: ${error.message}`); return null }
    // Count + realtime echo handled by subscription; optimistic count if echo lags.
    return comment
  }, [photo, isAdmin])

  const deleteComment = useCallback(async (comment: FeedComment): Promise<boolean> => {
    if (!supabase) {
      const local = readLocal()
      local.comments = local.comments.filter((c) => c.id !== comment.id); writeLocal(local)
      setCommentCounts((prev) => ({ ...prev, [comment.itemId]: Math.max(0, (prev[comment.itemId] ?? 0) - 1) }))
      return true
    }
    const { error } = await supabase.from('feed_comments').delete().eq('id', comment.id)
    if (error) { toast(`댓글을 삭제하지 못했어요: ${error.message}`); return false }
    return true
  }, [])

  /**
   * 투표하기 — 1인 1표(unique (poll_id, user_id)), 다시 누르면 upsert 로 바꾼다.
   * 낙관적으로 먼저 반영하고 실패하면 되돌린다. 게스트는 false (호출부가 로그인으로 안내).
   */
  const castVote = useCallback(async (pollId: string, optionIndex: number): Promise<boolean> => {
    const cur = pollVotes[pollId] ?? { counts: [], mine: null }
    const previous = cur.mine
    if (previous === optionIndex) return true
    let counts = bump(cur.counts, optionIndex, 1)
    if (previous !== null) counts = bump(counts, previous, -1)
    const next: PollTally = { counts, mine: optionIndex }
    setPollVotes((prev) => ({ ...prev, [pollId]: next }))
    if (!supabase) {
      const local = readLocal()
      local.polls = local.polls ?? {}
      local.polls[pollId] = next
      writeLocal(local)
      return true
    }
    const uid = userIdRef.current
    if (!uid) { setPollVotes((prev) => ({ ...prev, [pollId]: cur })); return false }
    const { error } = await supabase
      .from('poll_votes')
      .upsert({ poll_id: pollId, user_id: uid, option_index: optionIndex }, { onConflict: 'poll_id,user_id' })
    if (error) {
      setPollVotes((prev) => ({ ...prev, [pollId]: cur }))
      toast(`투표를 반영하지 못했어요: ${error.message}`)
      return false
    }
    return true
  }, [pollVotes])

  return { likes, commentCounts, pollVotes, pollVoters, toggleLike, loadComments, addComment, deleteComment, castVote }
}
