import { useEffect, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import type { ChatItem } from '../lib/types'
import { timeAgo } from '../lib/format'
import { AdminBadge } from './AdminBadge'
import { Avatar } from './Avatar'

interface ChatRowProps {
  item: ChatItem
  mine: boolean
  now: number
  photo?: string | null
  /** Same author as the previous chat within a few minutes: hide avatar/meta. */
  grouped?: boolean
  /** Author is the designated admin: show the ADMIN badge. */
  authorIsAdmin?: boolean
  onOpenProfile?: () => void
  /** Position-close announcement: tap to open the original signal. */
  onOpenReply?: () => void
  /** Admin only: request deletion (parent confirms). */
  onDelete?: () => void
}

export function ChatRow({ item, mine, now, photo = null, grouped = false, authorIsAdmin = false, onOpenProfile, onOpenReply, onDelete }: ChatRowProps) {
  const [viewerOpen, setViewerOpen] = useState(false)

  useEffect(() => {
    if (!viewerOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setViewerOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [viewerOpen])

  return (
    <article className={grouped ? 'chat-row is-grouped' : 'chat-row'}>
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
              <span className="chat-name">{mine ? '나' : item.author}</span>
              {authorIsAdmin ? <AdminBadge compact /> : null}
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
        {item.replyTo && onOpenReply ? (
          <button type="button" className="reply-quote" onClick={onOpenReply}>
            원본 타점 보기
          </button>
        ) : null}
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
