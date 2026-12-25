import { useState } from 'react'
import { Check, Trash2, Users } from 'lucide-react'
import type { PollItem, PollTally, PollVoter } from '../lib/types'
import { votersByOption } from '../lib/pollVoters'
import { cn, timeAgo } from '../lib/format'
import { ProfileBadge } from './ProfileBadge'
import { MiniGradeBadge } from './MiniGradeBadge'
import type { MiniGrade } from '../lib/grade'
import type { ReactionChip } from '../hooks/useReactions'
import { Avatar } from './Avatar'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { SocialBar } from './SocialBar'
import { MentionText } from './MentionText'
import type { MentionUser } from '../lib/mentions'
import { useI18n, t as tLang, type Lang } from '../lib/i18n'

interface PollCardProps {
  poll: PollItem
  /** 글쓴이가 나 — 작성자는 결과를 바로 본다. */
  mine: boolean
  now: number
  photo?: string | null
  authorIsAdmin?: boolean
  authorIsMember?: boolean | null
  tally: PollTally | undefined
  /** v0.17.3 — 관리자(viewer)만 참여자 명단 토글을 본다. 비관리자는 절대 노출하지 않는다. */
  isAdmin?: boolean
  /** 관리자에게만 넘어오는 투표 참여자 명단. */
  voters?: PollVoter[]
  onOpenProfile?: () => void
  /** v0.19.4 — 알려진 유저 디렉터리와 멘션 프로필 열기. */
  mentionUsers?: MentionUser[]
  onOpenUser?: (author: string) => void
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
  grade?: MiniGrade | null
  reactions?: ReactionChip[]
  reactionRest?: string[]
  onReact?: (emoji: string) => void
}

/** 남은 시간을 짧게 — 38분 · 2시간 · 3일. timeAgo 는 미래시각을 '방금'으로 뭉개므로 따로 둔다. */
function fmtLeft(endsAt: number, now: number, lang: Lang = 'ko'): string {
  const min = Math.max(1, Math.ceil((endsAt - now) / 60000))
  if (min < 60) return tLang('poll.leftMin', { min }, lang)
  const hour = Math.ceil(min / 60)
  if (hour < 24) return tLang('poll.leftHour', { hour }, lang)
  return tLang('poll.leftDay', { day: Math.ceil(hour / 24) }, lang)
}

export function PollCard({
  poll,
  mine,
  now,
  photo = null,
  authorIsAdmin = false,
  authorIsMember,
  tally,
  isAdmin = false,
  voters,
  onOpenProfile,
  mentionUsers,
  onOpenUser,
  onDelete,
  onVote,
  likeCount = 0,
  liked = false,
  commentCount = 0,
  onLike,
  onComments,
  onReply,
  grade = null,
  reactions,
  reactionRest,
  onReact,
}: PollCardProps) {
  const { t, lang } = useI18n()
  const closed = poll.endsAt !== undefined && poll.endsAt <= now
  const counts = tally?.counts ?? []
  const total = counts.reduce((sum, count) => sum + (count || 0), 0)
  const myVote = tally?.mine ?? null
  // 득표율은 투표 후(또는 작성자·마감)에 공개 — 투표 전에는 항목만 보인다.
  const showResults = closed || mine || myVote !== null
  const pctOf = (index: number) => (total > 0 ? Math.round(((counts[index] ?? 0) / total) * 100) : 0)
  // v0.17.3 — 관리자 전용 참여자 명단 토글. 비관리자에겐 버튼·명단 모두 렌더하지 않는다.
  const [showVoters, setShowVoters] = useState(false)
  const adminViewers = isAdmin === true
  const votersByOpt = adminViewers && showVoters ? votersByOption(voters, poll.options.length) : []

  return (
    <article data-item-id={poll.id} className={cn('poll-card post', closed && 'is-closed')}>
      <button
        type="button"
        className="author-avatar-btn poll-avatar"
        aria-label={t('common.viewProfile', { name: poll.author })}
        onClick={onOpenProfile}
      >
        <Avatar name={poll.author} size={40} mine={mine} photo={photo} />
      </button>
      <div className="poll-main">
        <div className="sig-head">
          <button
            type="button"
            className="author-name-btn"
            aria-label={t('common.viewProfile', { name: poll.author })}
            onClick={onOpenProfile}
          >
            <span className="sig-author">{poll.author}{mine ? <span className="me-suffix">{t('common.me')}</span> : null}</span>
            <MiniGradeBadge grade={grade} />
            <ProfileBadge isAdmin={authorIsAdmin} isMember={authorIsMember} />
          </button>
          <span className="sig-time">{timeAgo(poll.createdAt, now)}</span>
          <span className="poll-kind-badge">{t('poll.badge')}</span>
          {onDelete ? (
            <button
              type="button"
              className="sig-delete"
              aria-label={t('poll.deleteAria')}
              title={t('poll.deleteAria')}
              onClick={onDelete}
            >
              <Trash2 size={14} strokeWidth={1.9} />
            </button>
          ) : null}
        </div>

        <div className="poll">
          <p className="poll-question">
            <MentionText text={poll.question} users={mentionUsers ?? []} onOpenUser={onOpenUser} />
          </p>

          <div className="poll-options" role={showResults ? 'list' : 'group'} aria-label={t('poll.optionsAria')}>
            {poll.options.map((option, index) => {
              const pct = pctOf(index)
              const isMine = myVote === index
              return showResults ? (
                <button
                  key={index}
                  type="button"
                  className={cn('poll-option popt is-result', isMine && 'is-mine chosen')}
                  role="listitem"
                  disabled={closed}
                  aria-label={
                    closed
                      ? t('poll.closedOption', { option, pct })
                      : `${option} ${pct}% — ${isMine ? t('poll.changeMine') : t('poll.changeOther')}`
                  }
                  onClick={() => {
                    if (!closed) onVote(index)
                  }}
                >
                  <span className="poll-bar popt-fill" aria-hidden="true">
                    <span className="poll-bar-fill" style={{ width: `${pct}%` }} />
                  </span>
                  <span className="poll-option-row popt-in">
                    <span className="poll-option-text">
                      <MentionText text={option} users={mentionUsers ?? []} />
                    </span>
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
                  className="poll-option popt"
                  role="listitem"
                  aria-label={t('poll.voteAria', { option })}
                  onClick={() => onVote(index)}
                >
                  <span className="poll-option-row popt-in">
                    <span className="poll-option-text">
                      <MentionText text={option} users={mentionUsers ?? []} />
                    </span>
                  </span>
                </button>
              )
            })}
          </div>

          <div className="poll-meta">
            <span className="poll-foot num" role="status">
              {total > 0 ? t('poll.participants', { count: total }) : t('poll.noVotes')}
              {closed ? <span className="poll-closed-label">{t('poll.closed')}</span> : null}
              {!closed && poll.endsAt !== undefined ? <span className="poll-ends-label">{t('poll.endsIn', { left: fmtLeft(poll.endsAt, now, lang) })}</span> : null}
            </span>
            <span className="myvote">{myVote !== null ? t('poll.myVote', { option: poll.options[myVote] ?? '' }) : closed ? '' : t('poll.tapToVote')}</span>
          </div>

          {adminViewers ? (
            <button
              type="button"
              className="poll-voters-toggle"
              aria-expanded={showVoters}
              aria-label={t('poll.votersAria')}
              onClick={() => setShowVoters((open) => !open)}
            >
              <span>{showVoters ? t('poll.votersHide') : t('poll.votersShow')}</span>
              {total > 0 ? <span className="num poll-voters-toggle-count">{total}</span> : null}
            </button>
          ) : null}

          {adminViewers && showVoters ? (
            <div className="poll-voters" role="region" aria-label={t('poll.votersAria')}>
              {total === 0 ? (
                <EmptyState
                  className="poll-voters-empty"
                  size="inline"
                  icon={<Users size={15} strokeWidth={EMPTY_ICON_STROKE} />}
                  title={t('poll.votersEmpty')}
                  data-poll-voters-empty
                />
              ) : null}
              {total > 0 && voters === undefined ? <p className="poll-voters-empty">{t('poll.votersLoading')}</p> : null}
              {votersByOpt.some((list) => list.length > 0) ? (
                <ul className="poll-voters-list">
                  {poll.options.map((option, index) => {
                    const list = votersByOpt[index] ?? []
                    if (!list.length) return null
                    return (
                      <li key={index} className="poll-voters-group">
                        <p className="poll-voters-option">
                          <span className="poll-voters-optnum num">{index + 1}</span>
                          <span className="poll-voters-optname">{option}</span>
                          <span className="poll-voters-count num">{list.length}</span>
                        </p>
                        <ul className="poll-voters-names">
                          {list.map((voter) => (
                            <li key={voter.userId} className="poll-voter">
                              <Avatar name={voter.name || t('poll.votersUnknown')} size={20} photo={voter.avatarUrl} />
                              <span className="poll-voter-name">{voter.name || t('poll.votersUnknown')}</span>
                              <span className="poll-voter-time">{timeAgo(voter.createdAt, now)}</span>
                            </li>
                          ))}
                        </ul>
                      </li>
                    )
                  })}
                </ul>
              ) : null}
              {total > 0 && voters !== undefined && !votersByOpt.some((list) => list.length > 0) ? (
                <EmptyState
                  className="poll-voters-empty"
                  size="inline"
                  icon={<Users size={15} strokeWidth={EMPTY_ICON_STROKE} />}
                  title={t('poll.votersEmpty')}
                />
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="pacts poll-pacts">
          {onLike && onComments ? (
            <SocialBar
              likeCount={likeCount}
              liked={liked}
              commentCount={commentCount}
              onLike={onLike}
              onComments={onComments}
              onReply={onReply}
              reactions={reactions}
              reactionRest={reactionRest}
              onReact={onReact}
              className="social-bar--card"
            />
          ) : null}
        </div>
      </div>
    </article>
  )
}
