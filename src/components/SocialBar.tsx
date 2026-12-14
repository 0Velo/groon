import { useState } from 'react'
import { Heart, MessageCircle } from 'lucide-react'
import { cn } from '../lib/format'

interface SocialBarProps {
  likeCount: number
  liked: boolean
  commentCount: number
  onLike: () => void
  onComments: () => void
  /** Inside SignalCard's <button>: render spans with role=button. */
  asSpan?: boolean
  className?: string
}

export function SocialBar({ likeCount, liked, commentCount, onLike, onComments, asSpan = false, className }: SocialBarProps) {
  const [burst, setBurst] = useState(0)
  const handleLike = () => { if (!liked) setBurst((b) => b + 1); onLike() }
  const stop = (fn: () => void) => (event: React.SyntheticEvent) => {
    event.stopPropagation()
    fn()
  }
  const key = (fn: () => void) => (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      fn()
    }
  }
  const likeInner = (
    <>
      <span className={cn('heart-wrap', liked && 'is-liked')} key={burst}>
        <Heart size={15} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
        {burst > 0 && liked ? (
          <span className="heart-burst" aria-hidden="true">
            {Array.from({ length: 6 }).map((_, i) => <i key={i} style={{ '--a': `${i * 60}deg` } as React.CSSProperties} />)}
          </span>
        ) : null}
      </span>
      {likeCount > 0 ? <span className="num count-roll" key={likeCount}>{likeCount}</span> : null}
    </>
  )
  const commentInner = (
    <>
      <MessageCircle size={15} strokeWidth={2} aria-hidden="true" />
      {commentCount > 0 ? <span className="num count-roll" key={commentCount}>{commentCount}</span> : null}
    </>
  )
  if (asSpan) {
    return (
      <span className={cn('social-bar', className)}>
        <span
          className={cn('social-btn', liked && 'is-liked')}
          role="button" tabIndex={0} aria-label={liked ? '좋아요 취소' : '좋아요'} aria-pressed={liked}
          onClick={stop(handleLike)} onKeyDown={key(handleLike)}
        >{likeInner}</span>
        <span
          className="social-btn social-btn--comment"
          role="button" tabIndex={0} aria-label={`댓글 ${commentCount}개`}
          onClick={stop(onComments)} onKeyDown={key(onComments)}
        >{commentInner}</span>
      </span>
    )
  }
  return (
    <div className={cn('social-bar', className)}>
      <button type="button" className={cn('social-btn', liked && 'is-liked')} aria-label={liked ? '좋아요 취소' : '좋아요'} aria-pressed={liked} onClick={stop(handleLike)}>
        {likeInner}
      </button>
      <button type="button" className="social-btn social-btn--comment" aria-label={`댓글 ${commentCount}개`} onClick={stop(onComments)}>
        {commentInner}
      </button>
    </div>
  )
}
