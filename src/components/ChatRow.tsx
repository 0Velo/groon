import { useEffect, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import type { ChatItem, SignalItem } from '../lib/types'
import { cn, timeAgo } from '../lib/format'
import { AdminBadge } from './AdminBadge'
import { Avatar } from './Avatar'
import { CloseCard } from './CloseCard'
import { SocialBar } from './SocialBar'

interface ChatRowProps {
  item: ChatItem
  mine: boolean
  now: number
  photo?: string | null
  /** Same author as the previous chat within a few minutes: hide avatar/meta. */
  grouped?: boolean
  /** Author is the designated admin: show 운영자 text. */
  authorIsAdmin?: boolean
  onOpenProfile?: () => void
  /** Original signal for a position-close announcement card. */
  replySignal?: SignalItem | null
  /** Position-close announcement: tap to open the original signal. */
  onOpenReply?: () => void
  /** Admin only: request deletion (parent confirms). */
  onDelete?: () => void
  likeCount?: number
  liked?: boolean
  commentCount?: number
  onLike?: () => void
  onComments?: () => void
}

export function ChatRow({ item, mine, now, photo = null, grouped = false, authorIsAdmin = false, onOpenProfile, replySignal = null, onOpenReply, onDelete, likeCount = 0, liked = false, commentCount = 0, onLike, onComments }: ChatRowProps) {
  const [viewerOpen, setViewerOpen] = useState(false)
  // A plain message with no likes/comments keeps its action row collapsed so
  // consecutive short chats stay tight; hover, keyboard focus or a tap reveals it.
  const quietSocial = likeCount === 0 && commentCount === 0
  const [socialOpen, setSocialOpen] = useState(false)

  useEffect(() => {
    if (!viewerOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setViewerOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [viewerOpen])

  // Position-close announcement renders as a card, not plain chat text.
  if (item.replyTo) {
    return (
      <div className="close-card-wrap">
        <CloseCard
          item={item}
          signal={replySignal}
          mine={mine}
          now={now}
          photo={photo}
          authorIsAdmin={authorIsAdmin}
          onOpenProfile={onOpenProfile}
          onOpen={onOpenReply}
          onDelete={onDelete}
          likeCount={likeCount} liked={liked} commentCount={commentCount}
          onLike={onLike} onComments={onComments}
        />
      </div>
    )
  }

  return (
    <article
      className={cn('chat-row', grouped && 'is-grouped', quietSocial && 'is-social-quiet', socialOpen && 'is-social-open')}
      onClick={
        quietSocial
          ? (event) => {
              // Tapping the message itself toggles the row; its own buttons keep their job.
              if ((event.target as HTMLElement).closest('button, a, [role="button"]')) return
              setSocialOpen((open) => !open)
            }
          : undefined
      }
    >
      {grouped ? (
        <span className="chat-avatar-spacer" aria-hidden="true" />
      ) : (
        <button
          type="button"
          className="author-avatar-btn"
          onClick={onOpenProfile}
          aria-label={`${item.author} 프로필 보기`}
        >
          <Avatar name={item.author} size={34} mine={mine} photo={photo} />
        </button>
      )}
      <div className="chat-body">
        {!grouped ? (
          <div className="chat-meta">
            <button type="button" className="author-name-btn" onClick={onOpenProfile}>
              <span className="chat-name">{item.author}{mine ? <span className="me-suffix"> (나)</span> : null}</span>
              {authorIsAdmin ? <AdminBadge /> : null}
            </button>
            <span className="chat-time">{timeAgo(item.createdAt, now)}</span>
            {onDelete ? (
              <button type="button" className="chat-delete" aria-label="채팅 삭제" title="삭제" onClick={onDelete}>
                <Trash2 size={13} strokeWidth={1.9} />
              </button>
            ) : null}
          </div>
        ) : onDelete ? (
          // Grouped rows stay compact even for admin: delete floats at the
          // row's top-right instead of forcing a meta line back in.
          <button
            type="button"
            className="chat-delete chat-delete-float"
            aria-label="채팅 삭제"
            title="삭제"
            onClick={onDelete}
          >
            <Trash2 size={13} strokeWidth={1.9} />
          </button>
        ) : null}
        {item.text ? <p className="chat-text">{item.text}</p> : null}
        {item.imageUrl ? (
          <button
            type="button"
            className="chat-image-btn"
            onClick={() => setViewerOpen(true)}
            aria-label="사진 크게 보기"
          >
            <img className="chat-image" src={item.imageUrl} alt="채팅 사진" loading="lazy" />
          </button>
        ) : null}
        {onLike && onComments ? (
          <div className={cn('chat-social', quietSocial && 'is-quiet')}>
            <SocialBar likeCount={likeCount} liked={liked} commentCount={commentCount} onLike={onLike} onComments={onComments} className="social-bar--chat" />
          </div>
        ) : null}
        {viewerOpen && item.imageUrl ? (
          <div className="image-viewer" role="dialog" aria-modal="true" aria-label="사진">
            <div className="confirm-backdrop" onClick={() => setViewerOpen(false)} aria-hidden="true" />
            <img className="image-viewer-img" src={item.imageUrl} alt="채팅 사진" />
            <button
              type="button"
              className="image-viewer-close"
              onClick={() => setViewerOpen(false)}
              aria-label="닫기"
            >
              <X size={20} strokeWidth={2} />
            </button>
          </div>
        ) : null}
      </div>
    </article>
  )
}
