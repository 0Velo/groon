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
      <Heart size={15} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
      {likeCount > 0 ? <span className="num">{likeCount}</span> : null}
    </>
  )
  const commentInner = (
    <>
      <MessageCircle size={15} strokeWidth={2} aria-hidden="true" />
      {commentCount > 0 ? <span className="num">{commentCount}</span> : null}
    </>
  )
  if (asSpan) {
    return (
      <span className={cn('social-bar', className)}>
        <span
          className={cn('social-btn', liked && 'is-liked')}
          role="button" tabIndex={0} aria-label={liked ? '좋아요 취소' : '좋아요'} aria-pressed={liked}
          onClick={stop(onLike)} onKeyDown={key(onLike)}
        >{likeInner}</span>
        <span
          className="social-btn"
          role="button" tabIndex={0} aria-label={`댓글 ${commentCount}개`}
          onClick={stop(onComments)} onKeyDown={key(onComments)}
        >{commentInner}</span>
      </span>
    )
  }
  return (
    <div className={cn('social-bar', className)}>
      <button type="button" className={cn('social-btn', liked && 'is-liked')} aria-label={liked ? '좋아요 취소' : '좋아요'} aria-pressed={liked} onClick={stop(onLike)}>
        {likeInner}
      </button>
      <button type="button" className="social-btn" aria-label={`댓글 ${commentCount}개`} onClick={stop(onComments)}>
        {commentInner}
      </button>
    </div>
  )
}
