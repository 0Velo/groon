import { useEffect, useId, useState } from 'react'
import { Download, MoreHorizontal, Trash2, X } from 'lucide-react'
import type { ChatItem, SignalItem } from '../lib/types'
import { cn, timeAgo } from '../lib/format'
import { isTopLayer, popLayer, pushLayer } from '../lib/layers'
import { pushToast } from '../lib/toast'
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
  /** Reply to this message (opens the quote composer). */
  onReply?: () => void
  /** Tap on the quoted row: scroll back to the original. */
  onJumpToQuote?: () => void
}

export function ChatRow({ item, mine, now, photo = null, grouped = false, authorIsAdmin = false, onOpenProfile, replySignal = null, onOpenReply, onDelete, likeCount = 0, liked = false, commentCount = 0, onLike, onComments, onReply, onJumpToQuote }: ChatRowProps) {
  const [viewerOpen, setViewerOpen] = useState(false)
  const viewerId = useId()
  // A plain message with no likes/comments keeps its action row collapsed so
  // consecutive short chats stay tight; hover, keyboard focus or a tap reveals it.
  const quietSocial = likeCount === 0 && commentCount === 0
  const [socialOpen, setSocialOpen] = useState(false)

  // Image viewer joins the dialog stack: Escape closes only the top layer,
  // so a viewer over a sheet no longer closes both at once.
  useEffect(() => {
    if (!viewerOpen) return
    pushLayer(viewerId)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTopLayer(viewerId)) setViewerOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => {
      popLayer(viewerId)
      document.removeEventListener('keydown', onKey)
    }
  }, [viewerOpen, viewerId])

  // Toggling closed must also drop the row's :focus-within (which re-reveals
  // the quiet bar), so a pointer tap that closes it blurs the hint button.
  // Keyboard activation (detail === 0) keeps focus where it is.
  const toggleSocial = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    const next = !socialOpen
    setSocialOpen(next)
    if (!next && event.detail > 0) event.currentTarget.blur()
  }

  // Photo viewer: keep the photo (camera roll on iOS, downloads elsewhere).
  const saveImage = () => {
    if (!item.imageUrl) return
    const link = document.createElement('a')
    link.href = item.imageUrl
    link.download = `chartmate-${item.id.slice(0, 8)}.jpg`
    link.target = '_blank'
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
    pushToast('사진을 저장했습니다', 'success')
  }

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
          onLike={onLike} onComments={onComments} onReply={onReply}
        />
      </div>
    )
  }

  // Faint dots in the row's right gutter: the only marker that a quiet chat
  // still has 좋아요·댓글, and the keyboard/AT toggle for it. It sits inside
  // the meta line (or the free top-right corner when grouped) and so adds
  // no height — one-line chats stay at their 48px compact rhythm.
  const socialToggle =
    quietSocial && onLike && onComments ? (
      <button
        type="button"
        className={cn('chat-social-toggle', grouped && 'chat-social-toggle--float', socialOpen && 'is-open')}
        onClick={toggleSocial}
        aria-label={socialOpen ? '좋아요·댓글 접기' : '좋아요·댓글 열기'}
        aria-expanded={socialOpen}
      >
        <MoreHorizontal size={14} strokeWidth={2.2} aria-hidden="true" />
      </button>
    ) : null

  return (
    <article
      data-item-id={item.id}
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
            {/* Icons travel as one block so the row's free space stays to the
                left of them; separate auto margins would strand the trash mid-row. */}
            {onDelete || socialToggle ? (
              <span className="chat-meta-actions">
                {onDelete ? (
                  <button type="button" className="chat-delete" aria-label="채팅 삭제" title="삭제" onClick={onDelete}>
                    <Trash2 size={13} strokeWidth={1.9} />
                  </button>
                ) : null}
                {socialToggle}
              </span>
            ) : null}
          </div>
        ) : (
          // Grouped rows have no meta line: the hint floats in the free
          // top-right corner (and steps aside for an admin delete button).
          <>
            {onDelete ? (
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
            {socialToggle}
          </>
        )}
        {item.quote ? (
          <button type="button" className="chat-quote" onClick={onJumpToQuote} aria-label={`${item.quote.author} 님의 원글 보기`}>
            <span className="chat-quote-bar" aria-hidden="true" />
            <span className="chat-quote-body">
              <span className="chat-quote-author">{item.quote.author}</span>
              <span className="chat-quote-text">{item.quote.text || '사진'}</span>
            </span>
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
            <SocialBar likeCount={likeCount} liked={liked} commentCount={commentCount} onLike={onLike} onComments={onComments} onReply={onReply} className="social-bar--chat" />
          </div>
        ) : null}
        {viewerOpen && item.imageUrl ? (
          <div className="image-viewer" role="dialog" aria-modal="true" aria-label="사진">
            <div className="confirm-backdrop" onClick={() => setViewerOpen(false)} aria-hidden="true" />
            <img className="image-viewer-img" src={item.imageUrl} alt="채팅 사진" />
            <button type="button" className="image-viewer-save" onClick={saveImage}>
              <Download size={15} strokeWidth={2.1} aria-hidden="true" />
              저장
            </button>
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
