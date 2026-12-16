import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Trash2 } from 'lucide-react'
import type { FeedComment, FeedItem } from '../lib/types'
import { timeAgo } from '../lib/format'
import { useNow } from '../hooks/useUi'
import { Sheet } from './Sheet'
import { Avatar } from './Avatar'
import { ProfileBadge } from './ProfileBadge'
import { useProfiles } from '../hooks/useProfiles'

interface CommentsSheetProps {
  item: FeedItem | null
  name: string
  authed: boolean
  isAdmin: boolean
  onClose: () => void
  onRequireLogin: () => void
  loadComments: (itemId: string) => Promise<FeedComment[]>
  addComment: (itemId: string, text: string) => Promise<FeedComment | null>
  deleteComment: (comment: FeedComment) => Promise<boolean>
}

export function CommentsSheet({ item, name, authed, isAdmin, onClose, onRequireLogin, loadComments, addComment, deleteComment }: CommentsSheetProps) {
  const now = useNow()
  const [comments, setComments] = useState<FeedComment[]>([])
  const profiles = useProfiles(comments.map((comment) => comment.author))
  const [loading, setLoading] = useState(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const itemIdRef = useRef<string | null>(null)
  itemIdRef.current = item?.id ?? null

  useEffect(() => {
    if (!item) return
    let alive = true
    setLoading(true)
    setComments([])
    void loadComments(item.id).then((rows) => {
      if (alive) { setComments(rows); setLoading(false) }
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id])

  // Realtime echoes from useSocial.
  useEffect(() => {
    const onComment = (event: Event) => {
      const comment = (event as CustomEvent<FeedComment>).detail
      if (!comment || comment.itemId !== itemIdRef.current) return
      setComments((prev) => prev.some((c) => c.id === comment.id) ? prev : [...prev, comment].sort((a, b) => a.createdAt - b.createdAt))
    }
    const onDeleted = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; itemId: string }>).detail
      if (!detail || detail.itemId !== itemIdRef.current) return
      setComments((prev) => prev.filter((c) => c.id !== detail.id))
    }
    window.addEventListener('tcapp:comment', onComment)
    window.addEventListener('tcapp:comment-deleted', onDeleted)
    return () => {
      window.removeEventListener('tcapp:comment', onComment)
      window.removeEventListener('tcapp:comment-deleted', onDeleted)
    }
  }, [])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!item || !text.trim() || sending) return
    if (!authed) { onRequireLogin(); return }
    setSending(true)
    try {
      const created = await addComment(item.id, text)
      if (created) {
        setText('')
        setComments((prev) => prev.some((c) => c.id === created.id) ? prev : [...prev, created])
      }
    } finally { setSending(false) }
  }

  const title = item?.kind === 'signal' ? '타점 댓글' : item?.kind === 'chat' && item.replyTo ? '종료 카드 댓글' : '댓글'

  return (
    <Sheet open={item !== null} title={title} onClose={onClose} layer={60}>
      <div className="comments-list">
        {loading ? (
          <p className="comments-empty">불러오는 중…</p>
        ) : comments.length === 0 ? (
          <p className="comments-empty">아직 댓글이 없어요. 첫 댓글을 남겨보세요.</p>
        ) : (
          comments.map((comment) => {
            const mine = comment.author === name
            return (
              <div className="comment-row" key={comment.id}>
                <Avatar name={comment.author} size={28} mine={mine} photo={comment.authorAvatar ?? null} />
                <div className="comment-body">
                  <div className="comment-meta">
                    <span className="comment-name">{comment.author}{mine ? <span className="me-suffix"> (나)</span> : null}</span>
                    <ProfileBadge isAdmin={comment.authorIsAdmin} isMember={profiles[comment.author]?.isMember} />
                    <span className="comment-time">{timeAgo(comment.createdAt, now)}</span>
                    {(mine || isAdmin) ? (
                      <button
                        type="button" className="comment-delete" aria-label="댓글 삭제" title="삭제"
                        onClick={() => void deleteComment(comment).then((ok) => {
                          if (ok) setComments((prev) => prev.filter((c) => c.id !== comment.id))
                        })}
                      >
                        <Trash2 size={13} strokeWidth={1.9} />
                      </button>
                    ) : null}
                  </div>
                  <p className="comment-text">{comment.text}</p>
                </div>
              </div>
            )
          })
        )}
      </div>
      <form className="comment-composer" onSubmit={submit}>
        <input
          className="composer-input"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onFocus={() => { if (!authed) onRequireLogin() }}
          placeholder={authed ? '댓글 달기' : '로그인하면 댓글을 달 수 있어요'}
          aria-label="댓글"
          enterKeyHint="send"
          maxLength={280}
          autoComplete="off"
        />
        <button type="submit" className="send-btn" disabled={!text.trim() || sending} aria-label="댓글 보내기">
          <ArrowUp size={17} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </form>
    </Sheet>
  )
}
