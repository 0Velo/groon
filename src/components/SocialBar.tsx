import { useState } from 'react'
import { Heart, MessageCircle, Reply } from 'lucide-react'
import { cn } from '../lib/format'
import type { ReactionChip } from '../hooks/useReactions'

interface SocialBarProps {
  likeCount: number
  liked: boolean
  commentCount: number
  onLike: () => void
  onComments: () => void
  /** Opens the reply (quote) composer for this message. */
  onReply?: () => void
  /** v0.9.8 1탭 리액션 알약 — 보여 줄 칩 목록. */
  reactions?: ReactionChip[]
  /** `+` 피커에 띄울 나머지 이모지. */
  reactionRest?: string[]
  onReact?: (emoji: string) => void
  className?: string
}

/** Like / comment row + 1탭 리액션 알약. Always plain buttons; the parent is never a <button>. */
export function SocialBar({
  likeCount,
  liked,
  commentCount,
  onLike,
  onComments,
  onReply,
  reactions,
  reactionRest,
  onReact,
  className,
}: SocialBarProps) {
  const [burst, setBurst] = useState(0)
  const [pickerOpen, setPickerOpen] = useState(false)
  const handleLike = () => {
    if (!liked) setBurst((b) => b + 1)
    onLike()
  }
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
      {onReact && reactions && reactions.length ? (
        <div className="reacts" role="group" aria-label="리액션">
          {reactions.map((reaction) => (
            <button
              key={reaction.emoji}
              type="button"
              className={cn('rx', reaction.mine && 'on')}
              aria-pressed={reaction.mine}
              aria-label={`${reaction.emoji} 리액션, ${reaction.count}개`}
              onClick={stop(() => onReact(reaction.emoji))}
            >
              <span className="rx-pill">
                <span className="rx-e" aria-hidden="true">{reaction.emoji}</span>
                <span className="rx-c num">{reaction.count}</span>
              </span>
            </button>
          ))}
          {reactionRest && reactionRest.length ? (
            <>
              <button
                type="button"
                className="rx-add"
                aria-label="리액션 추가"
                aria-expanded={pickerOpen}
                onClick={stop(() => setPickerOpen((open) => !open))}
              >
                <span className="rx-pill" aria-hidden="true">+</span>
              </button>
              {pickerOpen ? (
                <span className="rx-pick">
                  {reactionRest.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      className="rx rx-opt"
                      aria-label={`${emoji} 리액션 추가`}
                      onClick={stop(() => {
                        onReact(emoji)
                        setPickerOpen(false)
                      })}
                    >
                      <span className="rx-pill">
                        <span className="rx-e" aria-hidden="true">{emoji}</span>
                      </span>
                    </button>
                  ))}
                </span>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
