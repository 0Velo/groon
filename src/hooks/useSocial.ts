import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { newId } from '../lib/store'
import type { FeedComment } from '../lib/types'

export interface LikeState { count: number; mine: boolean }

interface LikeRow { item_id: string; user_id: string }
interface CommentRow {
  id: string; item_id: string; author: string
  author_avatar: string | null; author_is_admin: boolean | null
  text: string; created_at: string
}

const LOCAL_KEY = 'tcapp.social.v1'

interface LocalSocial {
  likes: Record<string, string[]> // itemId -> nicknames
  comments: FeedComment[]
}

function readLocal(): LocalSocial {
  try {
    const raw = localStorage.getItem(LOCAL_KEY)
    if (raw) { const p = JSON.parse(raw) as LocalSocial; if (p.likes && p.comments) return p }
  } catch { /* ignore */ }
  return { likes: {}, comments: [] }
}
function writeLocal(v: LocalSocial) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(v)) } catch { /* ignore */ }
}

function toast(message: string) {
  try { window.dispatchEvent(new CustomEvent('tcapp:toast', { detail: { message, type: 'error' } })) } catch { /* ignore */ }
}

function rowToComment(r: CommentRow): FeedComment {
  return {
    id: r.id, itemId: r.item_id, author: r.author,
    authorAvatar: r.author_avatar ?? undefined,
    authorIsAdmin: r.author_is_admin === true,
    text: r.text, createdAt: new Date(r.created_at).getTime(),
  }
}

export function useSocial(itemIds: string[], name: string, photo: string | null, isAdmin: boolean) {
  const [likes, setLikes] = useState<Record<string, LikeState>>({})
  const [commentCounts, setCommentCounts] = useState<Record<string, number>>({})
  const [userId, setUserId] = useState<string | null>(null)
  const idsKey = useMemo(() => [...new Set(itemIds)].sort().join(','), [itemIds])
  const userIdRef = useRef<string | null>(null)
  userIdRef.current = userId
  const nameRef = useRef(name); nameRef.current = name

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
    const nextLikes: Record<string, LikeState> = {}
    for (const [id, names] of Object.entries(local.likes)) {
      nextLikes[id] = { count: names.length, mine: names.includes(nameRef.current) }
    }
    const counts: Record<string, number> = {}
    for (const c of local.comments) counts[c.itemId] = (counts[c.itemId] ?? 0) + 1
    setLikes(nextLikes); setCommentCounts(counts)
  }, [])

  // Load counts for visible items.
  useEffect(() => {
    if (!idsKey) return
    const ids = idsKey.split(',')
    if (!supabase) { applyLocal(); return }
    let alive = true
    void (async () => {
      const [likeRes, commentRes] = await Promise.all([
        supabase.from('feed_likes').select('item_id, user_id').in('item_id', ids),
        supabase.from('feed_comments').select('item_id').in('item_id', ids),
      ])
      if (!alive) return
      if (!likeRes.error && likeRes.data) {
        const next: Record<string, LikeState> = {}
        for (const row of likeRes.data as LikeRow[]) {
          const cur = next[row.item_id] ?? { count: 0, mine: false }
          cur.count += 1
          if (row.user_id === userIdRef.current) cur.mine = true
          next[row.item_id] = cur
        }
        setLikes((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, next[id] ?? { count: 0, mine: false }])) }))
      }
      if (!commentRes.error && commentRes.data) {
        const counts: Record<string, number> = {}
        for (const row of commentRes.data as { item_id: string }[]) counts[row.item_id] = (counts[row.item_id] ?? 0) + 1
        setCommentCounts((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, counts[id] ?? 0])) }))
      }
    })()
    return () => { alive = false }
  }, [idsKey, userId, applyLocal])

  // Realtime like/comment changes.
  useEffect(() => {
    const client = supabase
    if (!client) return
    const channel = client
      .channel('feed-social-changes')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'feed_likes' }, (p) => {
        const row = p.new as LikeRow
        if (row.user_id === userIdRef.current) return // optimistic already applied
        setLikes((prev) => {
          const cur = prev[row.item_id] ?? { count: 0, mine: false }
          return { ...prev, [row.item_id]: { count: cur.count + 1, mine: cur.mine } }
        })
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'feed_likes' }, (p) => {
        const row = p.old as Partial<LikeRow>
        if (!row.item_id || row.user_id === userIdRef.current) return
        setLikes((prev) => {
          const cur = prev[row.item_id!] ?? { count: 0, mine: false }
          return { ...prev, [row.item_id!]: { count: Math.max(0, cur.count - 1), mine: cur.mine } }
        })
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
      .subscribe()
    return () => { void client.removeChannel(channel) }
  }, [])

  const toggleLike = useCallback(async (itemId: string): Promise<boolean> => {
    const cur = likes[itemId] ?? { count: 0, mine: false }
    const next: LikeState = { count: Math.max(0, cur.count + (cur.mine ? -1 : 1)), mine: !cur.mine }
    setLikes((prev) => ({ ...prev, [itemId]: next }))
    if (!supabase) {
      const local = readLocal()
      const names = new Set(local.likes[itemId] ?? [])
      if (cur.mine) names.delete(nameRef.current); else names.add(nameRef.current)
      local.likes[itemId] = [...names]; writeLocal(local)
      return true
    }
    const uid = userIdRef.current
    if (!uid) { setLikes((prev) => ({ ...prev, [itemId]: cur })); return false }
    const { error } = cur.mine
      ? await supabase.from('feed_likes').delete().eq('item_id', itemId).eq('user_id', uid)
      : await supabase.from('feed_likes').insert({ item_id: itemId, user_id: uid })
    if (error) {
      setLikes((prev) => ({ ...prev, [itemId]: cur }))
      toast(`좋아요를 반영하지 못했어요: ${error.message}`)
      return false
    }
    return true
  }, [likes])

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

  return { likes, commentCounts, toggleLike, loadComments, addComment, deleteComment }
}
