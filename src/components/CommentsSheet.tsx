import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, MessageCircle, Trash2 } from 'lucide-react'
import type { FeedComment, FeedItem } from '../lib/types'
import { timeAgo } from '../lib/format'
import { useNow } from '../hooks/useUi'
import { Sheet } from './Sheet'
import { Avatar } from './Avatar'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { ProfileBadge } from './ProfileBadge'
import { MentionText } from './MentionText'
import { MentionSuggestList } from './MentionSuggestList'
import { useProfiles } from '../hooks/useProfiles'
import {
  activeMentionQuery,
  applyMention,
  buildMentionDirectory,
  filterMentionUsers,
  MENTION_TEXT_MAX,
  type MentionUser,
} from '../lib/mentions'
import { useI18n } from '../lib/i18n'

interface CommentsSheetProps {
  item: FeedItem | null
  name: string
  authed: boolean
  isAdmin: boolean
  /** v0.19.4 — 피드가 아는 유저 디렉터리(멘션 자동완성용). */
  mentionUsers?: MentionUser[]
  /** v0.19.4 — 댓글 속 멘션을 누르면 그 사람 프로필을 연다. */
  onOpenUser?: (author: string) => void
  onClose: () => void
  onRequireLogin: () => void
  loadComments: (itemId: string) => Promise<FeedComment[]>
  addComment: (itemId: string, text: string) => Promise<FeedComment | null>
  deleteComment: (comment: FeedComment) => Promise<boolean>
}

export function CommentsSheet({ item, name, authed, isAdmin, mentionUsers, onOpenUser, onClose, onRequireLogin, loadComments, addComment, deleteComment }: CommentsSheetProps) {
  const { t } = useI18n()
  const now = useNow()
  const [comments, setComments] = useState<FeedComment[]>([])
  const profiles = useProfiles(comments.map((comment) => comment.author))
  const [loading, setLoading] = useState(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [caret, setCaret] = useState(0)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionClosed, setMentionClosed] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const itemIdRef = useRef<string | null>(null)
  itemIdRef.current = item?.id ?? null

  useEffect(() => {
    if (!item) return
    let alive = true
    setLoading(true)
    setComments([])
    void loadComments(item.id).then((rows) => {
      if (alive) { setComments(rows); setLoading(false) }
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id])

  // 시트를 닫았다 열면 입력·멘션 상태를 초기화한다.
  useEffect(() => {
    if (item) return
    setText('')
    setCaret(0)
    setMentionIndex(0)
    setMentionClosed(false)
  }, [item])

  // Realtime echoes from useSocial.
  useEffect(() => {
    const onComment = (event: Event) => {
      const comment = (event as CustomEvent<FeedComment>).detail
      if (!comment || comment.itemId !== itemIdRef.current) return
      setComments((prev) => prev.some((c) => c.id === comment.id) ? prev : [...prev, comment].sort((a, b) => a.createdAt - b.createdAt))
    }
    const onDeleted = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; itemId: string }>).detail
      if (!detail || detail.itemId !== itemIdRef.current) return
      setComments((prev) => prev.filter((c) => c.id !== detail.id))
    }
    window.addEventListener('tcapp:comment', onComment)
    window.addEventListener('tcapp:comment-deleted', onDeleted)
    return () => {
      window.removeEventListener('tcapp:comment', onComment)
      window.removeEventListener('tcapp:comment-deleted', onDeleted)
    }
  }, [])

  // v0.19.4 — 댓글 작성자까지 합친 멘션 디렉터리 (중복 제거 · 최근 활동순).
  const directory = useMemo<MentionUser[]>(() => {
    const entries: MentionUser[] = [...(mentionUsers ?? [])]
    for (const comment of comments) {
      const pub = profiles[comment.author]
      entries.push({
        name: comment.author,
        avatarUrl: comment.authorAvatar ?? pub?.avatarUrl ?? null,
        lastAt: comment.createdAt,
        userId: pub?.userId ?? null,
        isAdmin: comment.authorIsAdmin === true || pub?.isAdmin === true,
        isMember: pub ? pub.isMember : undefined,
      })
    }
    if (name) entries.push({ name, lastAt: Number.MAX_SAFE_INTEGER, isSelf: true })
    return buildMentionDirectory(entries)
  }, [mentionUsers, comments, profiles, name])

  const mentionQuery = useMemo(
    () => (mentionClosed ? null : activeMentionQuery(text, caret)),
    [text, caret, mentionClosed],
  )
  const mentionMatches = useMemo(
    () => (mentionQuery ? filterMentionUsers(directory, mentionQuery.query) : []),
    [mentionQuery, directory],
  )
  const mentionActive = mentionMatches.length ? Math.min(mentionIndex, mentionMatches.length - 1) : -1

  const pickMention = (user: MentionUser) => {
    if (!mentionQuery) return
    const next = applyMention(text, mentionQuery, user.name, MENTION_TEXT_MAX)
    setText(next.text)
    setCaret(next.caret)
    setMentionIndex(0)
    setMentionClosed(true)
    window.requestAnimationFrame(() => {
      const input = inputRef.current
      if (!input) return
      input.focus()
      try {
        input.setSelectionRange(next.caret, next.caret)
      } catch {
        /* selection API 미지원 브라우저: 포커스만 */
      }
    })
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!item || !text.trim() || sending) return
    if (!authed) { onRequireLogin(); return }
    setSending(true)
    try {
      const created = await addComment(item.id, text)
      if (created) {
        setText('')
        setCaret(0)
        setMentionIndex(0)
        setMentionClosed(false)
        setComments((prev) => prev.some((c) => c.id === created.id) ? prev : [...prev, created])
      }
    } finally { setSending(false) }
  }

  const title = item?.kind === 'signal' ? t('comments.titleSignal') : item?.kind === 'chat' && item.replyTo ? t('comments.titleClose') : t('comments.title')

  return (
    <Sheet open={item !== null} title={title} onClose={onClose} layer={60}>
      <div className="comments-list">
        {loading ? (
          <p className="comments-empty">{t('comments.loading')}</p>
        ) : comments.length === 0 ? (
          <EmptyState
            className="comments-empty"
            size="compact"
            icon={<MessageCircle size={19} strokeWidth={EMPTY_ICON_STROKE} />}
            title={t('comments.empty')}
            data-comments-empty
          />
        ) : (
          comments.map((comment) => {
            const mine = comment.author === name
            return (
              <div className="comment-row" key={comment.id}>
                <Avatar name={comment.author} size={28} mine={mine} photo={comment.authorAvatar ?? null} />
                <div className="comment-body">
                  <div className="comment-meta">
                    <span className="comment-name">{comment.author}{mine ? <span className="me-suffix">{t('common.me')}</span> : null}</span>
                    <ProfileBadge isAdmin={comment.authorIsAdmin} isMember={profiles[comment.author]?.isMember} />
                    <span className="comment-time">{timeAgo(comment.createdAt, now)}</span>
                    {(mine || isAdmin) ? (
                      <button
                        type="button" className="comment-delete" aria-label={t('comments.deleteAria')} title={t('common.delete')}
                        onClick={() => void deleteComment(comment).then((ok) => {
                          if (ok) setComments((prev) => prev.filter((c) => c.id !== comment.id))
                        })}
                      >
                        <Trash2 size={13} strokeWidth={1.9} />
                      </button>
                    ) : null}
                  </div>
                  <p className="comment-text">
                    <MentionText text={comment.text} users={directory} onOpenUser={onOpenUser} />
                  </p>
                </div>
              </div>
            )
          })
        )}
      </div>
      {mentionQuery ? (
        <MentionSuggestList
          users={mentionMatches}
          activeIndex={mentionActive}
          onPick={pickMention}
          onHover={setMentionIndex}
          inline
        />
      ) : null}
      <form className="comment-composer" onSubmit={submit}>
        <input
          ref={inputRef}
          className="composer-input"
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setCaret(event.target.selectionStart ?? event.target.value.length)
            setMentionIndex(0)
            setMentionClosed(false)
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? text.length)}
          onClick={(event) => setCaret(event.currentTarget.selectionStart ?? text.length)}
          onBlur={() => setMentionClosed(true)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (mentionQuery) {
              const isEnter = event.key === 'Enter'
              if (event.key === 'ArrowDown' && mentionMatches.length > 0) {
                event.preventDefault()
                setMentionIndex((index) => (index + 1) % mentionMatches.length)
                return
              }
              if (event.key === 'ArrowUp' && mentionMatches.length > 0) {
                event.preventDefault()
                setMentionIndex((index) => (index - 1 + mentionMatches.length) % mentionMatches.length)
                return
              }
              if (event.key === 'Tab' && mentionMatches.length > 0) {
                event.preventDefault()
                pickMention(mentionMatches[Math.max(0, mentionActive)])
                return
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                setMentionClosed(true)
                return
              }
              if (isEnter && mentionMatches.length > 0) {
                event.preventDefault()
                pickMention(mentionMatches[Math.max(0, mentionActive)])
                return
              }
            }
          }}
          onFocus={(event) => {
            setCaret(event.currentTarget.selectionStart ?? text.length)
            setMentionClosed(false)
            if (!authed) onRequireLogin()
          }}
          placeholder={authed ? t('comments.placeholder') : t('comments.placeholderLogin')}
          aria-label={t('comments.aria')}
          enterKeyHint="send"
          maxLength={MENTION_TEXT_MAX}
          autoComplete="off"
        />
        <button type="submit" className="send-btn" disabled={!text.trim() || sending} aria-label={t('comments.sendAria')}>
          <ArrowUp size={17} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </form>
    </Sheet>
  )
}
