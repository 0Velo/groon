import { useEffect, useRef, useState } from 'react'
import { ArrowUp, MessageCircle, Trash2 } from 'lucide-react'
import type { FeedComment, FeedItem } from '../lib/types'
import { timeAgo } from '../lib/format'
import { useNow } from '../hooks/useUi'
import { Sheet } from './Sheet'
import { Avatar } from './Avatar'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { ProfileBadge } from './ProfileBadge'
import { useProfiles } from '../hooks/useProfiles'
import { useI18n } from '../lib/i18n'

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
  const { t } = useI18n()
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

  const title = item?.kind === 'signal' ? t('comments.titleSignal') : item?.kind === 'chat' && item.replyTo ? t('comments.titleClose') : t('comments.title')

  return (
    <Sheet open={item !== null} title={title} onClose={onClose} layer={60}>
      <div className="comments-list">
        {loading ? (
          <p className="comments-empty">{t('comments.loading')}</p>
        ) : comments.length === 0 ? (
          <EmptyState
            className="comments-empty"
            size="compact"
            icon={<MessageCircle size={19} strokeWidth={EMPTY_ICON_STROKE} />}
            title={t('comments.empty')}
            data-comments-empty
          />
        ) : (
          comments.map((comment) => {
            const mine = comment.author === name
            return (
              <div className="comment-row" key={comment.id}>
                <Avatar name={comment.author} size={28} mine={mine} photo={comment.authorAvatar ?? null} />
                <div className="comment-body">
                  <div className="comment-meta">
                    <span className="comment-name">{comment.author}{mine ? <span className="me-suffix">{t('common.me')}</span> : null}</span>
                    <ProfileBadge isAdmin={comment.authorIsAdmin} isMember={profiles[comment.author]?.isMember} />
                    <span className="comment-time">{timeAgo(comment.createdAt, now)}</span>
                    {(mine || isAdmin) ? (
                      <button
                        type="button" className="comment-delete" aria-label={t('comments.deleteAria')} title={t('common.delete')}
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
          placeholder={authed ? t('comments.placeholder') : t('comments.placeholderLogin')}
          aria-label={t('comments.aria')}
          enterKeyHint="send"
          maxLength={280}
          autoComplete="off"
        />
        <button type="submit" className="send-btn" disabled={!text.trim() || sending} aria-label={t('comments.sendAria')}>
          <ArrowUp size={17} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </form>
    </Sheet>
  )
}
