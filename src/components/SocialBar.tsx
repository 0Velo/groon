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
        {/* key 는 같은 부모 안에서 겹치면 안 된다 — 예전엔 heart-wrap(burst)와 카운트(likeCount)가
            둘 다 0→1 로 바뀌며 key 가 충돌해, 옛 하트가 DOM 에 남아 ♡♥ 처럼 두 개로 보였다. */}
        <span className={cn('heart-wrap', liked && 'is-liked')}>
          <Heart
            key={`heart-${burst}-${liked ? 1 : 0}`}
            size={15}
            strokeWidth={2}
            fill={liked ? 'currentColor' : 'none'}
            aria-hidden="true"
          />
          {burst > 0 && liked ? (
            <span className="heart-burst" key={`burst-${burst}`} aria-hidden="true">
              {Array.from({ length: 6 }).map((_, i) => <i key={i} style={{ '--a': `${i * 60}deg` } as React.CSSProperties} />)}
            </span>
          ) : null}
        </span>
        <span className="num count-roll" key={`likes-${likeCount}`}>{likeCount}</span>
      </button>
      <button
        type="button"
        className="social-btn social-btn--comment"
        aria-label={`댓글 ${commentCount}개`}
        onClick={stop(onComments)}
      >
        <MessageCircle size={15} strokeWidth={2} aria-hidden="true" />
        <span className="num count-roll" key={`comments-${commentCount}`}>{commentCount}</span>
      </button>
    </div>
  )
}
