import { Check, Trash2 } from 'lucide-react'
import type { PollItem, PollTally } from '../lib/types'
import { cn, timeAgo } from '../lib/format'
import { ProfileBadge } from './ProfileBadge'
import { Avatar } from './Avatar'
import { SocialBar } from './SocialBar'

interface PollCardProps {
  poll: PollItem
  /** 글쓴이가 나 — 작성자는 결과를 바로 본다. */
  mine: boolean
  now: number
  photo?: string | null
  authorIsAdmin?: boolean
  authorIsMember?: boolean | null
  tally: PollTally | undefined
  onOpenProfile?: () => void
  /** Admin only: request deletion (parent confirms). */
  onDelete?: () => void
  /** 항목 탭 — 로그인 게이트는 부모(FeedScreen)가 한다. */
  onVote: (index: number) => void
  likeCount?: number
  liked?: boolean
  commentCount?: number
  onLike?: () => void
  onComments?: () => void
  onReply?: () => void
}

/** 남은 시간을 짧게 — 38분 · 2시간 · 3일. timeAgo 는 미래시각을 '방금'으로 뭉개므로 따로 둔다. */
function fmtLeft(endsAt: number, now: number): string {
  const min = Math.max(1, Math.ceil((endsAt - now) / 60000))
  if (min < 60) return `${min}분`
  const hour = Math.ceil(min / 60)
  if (hour < 24) return `${hour}시간`
  return `${Math.ceil(hour / 24)}일`
}

export function PollCard({
  poll,
  mine,
  now,
  photo = null,
  authorIsAdmin = false,
  authorIsMember,
  tally,
  onOpenProfile,
  onDelete,
  onVote,
  likeCount = 0,
  liked = false,
  commentCount = 0,
  onLike,
  onComments,
  onReply,
}: PollCardProps) {
  const closed = poll.endsAt !== undefined && poll.endsAt <= now
  const counts = tally?.counts ?? []
  const total = counts.reduce((sum, count) => sum + (count || 0), 0)
  const myVote = tally?.mine ?? null
  // 득표율은 투표 후(또는 작성자·마감)에 공개 — 투표 전에는 항목만 보인다.
  const showResults = closed || mine || myVote !== null
  const pctOf = (index: number) => (total > 0 ? Math.round(((counts[index] ?? 0) / total) * 100) : 0)

  return (
    <article data-item-id={poll.id} className={cn('poll-card', closed && 'is-closed')}>
      <div className="sig-head">
        <button
          type="button"
          className="author-name-btn"
          aria-label={`${poll.author} 프로필 보기`}
          onClick={onOpenProfile}
        >
          <Avatar name={poll.author} size={36} mine={mine} photo={photo} />
          <span className="sig-author">{poll.author}{mine ? <span className="me-suffix"> (나)</span> : null}</span>
          <ProfileBadge isAdmin={authorIsAdmin} isMember={authorIsMember} />
        </button>
        <span className="sig-time">{timeAgo(poll.createdAt, now)}</span>
        <span className="poll-kind-badge">투표</span>
        {onDelete ? (
          <button
            type="button"
            className="sig-delete"
            aria-label="투표 삭제"
            title="투표 삭제"
            onClick={onDelete}
          >
            <Trash2 size={14} strokeWidth={1.9} />
          </button>
        ) : null}
      </div>

      <p className="poll-question">{poll.question}</p>

      <div className="poll-options" role={showResults ? 'list' : 'group'} aria-label="투표 항목">
        {poll.options.map((option, index) => {
          const pct = pctOf(index)
          const isMine = myVote === index
          return showResults ? (
            <button
              key={index}
              type="button"
              className={cn('poll-option is-result', isMine && 'is-mine')}
              role="listitem"
              disabled={closed}
              aria-label={
                closed
                  ? `${option} ${pct}% (마감됨)`
                  : `${option} ${pct}% — ${isMine ? '내 선택 변경' : '이 항목으로 변경'}`
              }
              onClick={() => {
                if (!closed) onVote(index)
              }}
            >
              <span className="poll-bar" aria-hidden="true">
                <span className="poll-bar-fill" style={{ width: `${pct}%` }} />
              </span>
              <span className="poll-option-row">
                <span className="poll-option-text">{option}</span>
                <span className="poll-option-meta">
                  {isMine ? <Check size={13} strokeWidth={3} aria-hidden="true" /> : null}
                  <span className="num">{pct}%</span>
                </span>
              </span>
            </button>
          ) : (
            <button
              key={index}
              type="button"
              className="poll-option"
              role="listitem"
              aria-label={`${option}에 투표`}
              onClick={() => onVote(index)}
            >
              <span className="poll-option-row">
                <span className="poll-option-text">{option}</span>
              </span>
            </button>
          )
        })}
      </div>

      <p className="poll-foot num" role="status">
        {total > 0 ? `${total}명 참여` : '아직 표 없음'}
        {closed ? <span className="poll-closed-label"> · 마감</span> : null}
        {!closed && poll.endsAt !== undefined ? <span className="poll-ends-label"> · 마감까지 {fmtLeft(poll.endsAt, now)}</span> : null}
      </p>

      {onLike && onComments ? (
        <SocialBar likeCount={likeCount} liked={liked} commentCount={commentCount} onLike={onLike} onComments={onComments} onReply={onReply} className="social-bar--card" />
      ) : null}
    </article>
  )
}
