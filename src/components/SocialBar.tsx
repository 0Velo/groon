import { useState } from 'react'
import { Heart, MessageCircle, Reply } from 'lucide-react'
import { cn } from '../lib/format'

interface SocialBarProps {
  likeCount: number
  liked: boolean
  commentCount: number
  onLike: () => void
  onComments: () => void
  /** Opens the reply (quote) composer for this message. */
  onReply?: () => void
  className?: string
}

/** Like / comment row. Always plain buttons; the parent is never a <button>. */
export function SocialBar({ likeCount, liked, commentCount, onLike, onComments, onReply, className }: SocialBarProps) {
  const [burst, setBurst] = useState(0)
  const handleLike = () => { if (!liked) setBurst((b) => b + 1); onLike() }
  const stop = (fn: () => void) => (event: React.SyntheticEvent) => {
    event.stopPropagation()
    fn()
  }

  return (
    <div className={cn('social-bar', className)}>
      {onReply ? (
        <button
          type="button"
          className="social-btn social-btn--reply"
          aria-label="답장"
          onClick={stop(onReply)}
        >
          <Reply size={15} strokeWidth={2} aria-hidden="true" />
        </button>
      ) : null}
      <button
        type="button"
        className={cn('social-btn', liked && 'is-liked')}
        aria-label={liked ? '좋아요 취소' : '좋아요'}
        aria-pressed={liked}
        onClick={stop(handleLike)}
      >
        <span className={cn('heart-wrap', liked && 'is-liked')} key={burst}>
          <Heart size={15} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
          {burst > 0 && liked ? (
            <span className="heart-burst" aria-hidden="true">
              {Array.from({ length: 6 }).map((_, i) => <i key={i} style={{ '--a': `${i * 60}deg` } as React.CSSProperties} />)}
            </span>
          ) : null}
        </span>
        {likeCount > 0 ? <span className="num count-roll" key={likeCount}>{likeCount}</span> : null}
      </button>
      <button
        type="button"
        className="social-btn social-btn--comment"
        aria-label={`댓글 ${commentCount}개`}
        onClick={stop(onComments)}
      >
        <MessageCircle size={15} strokeWidth={2} aria-hidden="true" />
        {commentCount > 0 ? <span className="num count-roll" key={commentCount}>{commentCount}</span> : null}
      </button>
    </div>
  )
}
