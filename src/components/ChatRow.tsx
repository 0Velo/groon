import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Download, MoreHorizontal, Trash2, X } from 'lucide-react'
import type { ChatItem, SignalItem } from '../lib/types'
import { cn, timeAgo } from '../lib/format'
import { isTopLayer, popLayer, pushLayer } from '../lib/layers'
import { pushToast } from '../lib/toast'
import { ProfileBadge } from './ProfileBadge'
import { MiniGradeBadge } from './MiniGradeBadge'
import type { MiniGrade } from '../lib/grade'
import type { ReactionChip } from '../hooks/useReactions'
import { Avatar } from './Avatar'
import { CloseCard } from './CloseCard'
import { SocialBar } from './SocialBar'
import { ChatMiniCard } from './ChatMiniCard'
import { MentionText } from './MentionText'
import type { MentionUser } from '../lib/mentions'
import { chatCardOf } from '../lib/commands'
import { useI18n } from '../lib/i18n'

interface ChatRowProps {
  item: ChatItem
  mine: boolean
  now: number
  photo?: string | null
  /** Same author as the previous chat within a few minutes: hide avatar/meta. */
  grouped?: boolean
  /** Author is the designated admin: show 운영자 text. */
  authorIsAdmin?: boolean
  /** 가입회원(디스코드 VIP) 여부 — true 인증 체크 · false `기본` · undefined 표시 없음. */
  authorIsMember?: boolean | null
  onOpenProfile?: () => void
  /** v0.19.4 — 알려진 유저 디렉터리와 멘션 프로필 열기. */
  mentionUsers?: MentionUser[]
  onOpenUser?: (name: string) => void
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
  /** v0.9.8 닉네임 옆 미니 등급 뱃지. */
  grade?: MiniGrade | null
  /** v0.9.8 1탭 리액션 알약. */
  reactions?: ReactionChip[]
  reactionRest?: string[]
  onReact?: (emoji: string) => void
}

export function ChatRow({ item, mine, now, photo = null, grouped = false, authorIsAdmin = false, authorIsMember, onOpenProfile, mentionUsers, onOpenUser, replySignal = null, onOpenReply, onDelete, likeCount = 0, liked = false, commentCount = 0, onLike, onComments, onReply, onJumpToQuote, grade = null, reactions, reactionRest, onReact }: ChatRowProps) {
  const { t } = useI18n()
  const [viewerOpen, setViewerOpen] = useState(false)
  // 전체화면 뷰어가 화면을 다 덮는 동안에는 토스트가 가려지므로, 저장 확인은
  // 뷰어 안 버튼이 잠깐 '저장됨'으로 바뀌어 바로 보이게 한다.
  const [saved, setSaved] = useState(false)
  const viewerId = useId()
  // A plain message with no likes/comments keeps its action row collapsed so
  // consecutive short chats stay tight; hover, keyboard focus or a tap reveals it.
  // v0.9.0 리디자인 — 좋아요·댓글 줄은 항상 보인다(접힌 점 메뉴 제거).
  const quietSocial = false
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
    setSaved(true)
    window.setTimeout(() => setSaved(false), 1600)
    pushToast(t('chat.toastSaved'), 'success')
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
          authorIsMember={authorIsMember}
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
        aria-label={socialOpen ? t('chat.closeReacts') : t('chat.openReacts')}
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
          aria-label={t('common.viewProfile', { name: item.author })}
        >
          <Avatar name={item.author} size={40} mine={mine} photo={photo} />
        </button>
      )}
      <div className="chat-body">
        {!grouped ? (
          <div className="chat-meta">
            <button type="button" className="author-name-btn" onClick={onOpenProfile}>
              <span className="chat-name">{item.author}{mine ? <span className="me-suffix">{t('common.me')}</span> : null}</span>
              <MiniGradeBadge grade={grade} />
              <ProfileBadge isAdmin={authorIsAdmin} isMember={authorIsMember} />
            </button>
            <span className="chat-time">{timeAgo(item.createdAt, now)}</span>
            {/* Icons travel as one block so the row's free space stays to the
                left of them; separate auto margins would strand the trash mid-row. */}
            {onDelete || socialToggle ? (
              <span className="chat-meta-actions">
                {onDelete ? (
                  <button type="button" className="chat-delete" aria-label={t('chat.delete')} title={t('common.delete')} onClick={onDelete}>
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
                aria-label={t('chat.delete')}
                title={t('common.delete')}
                onClick={onDelete}
              >
                <Trash2 size={13} strokeWidth={1.9} />
              </button>
            ) : null}
            {socialToggle}
          </>
        )}
        {item.quote ? (
          <button type="button" className="chat-quote" onClick={onJumpToQuote} aria-label={t('chat.quoteGoAria', { author: item.quote.author })}>
            <span className="chat-quote-bar" aria-hidden="true" />
            <span className="chat-quote-body">
              <span className="chat-quote-author">{item.quote.author}</span>
              <span className="chat-quote-text">{item.quote.text || t('chat.photoLabel')}</span>
            </span>
          </button>
        ) : null}
        {item.text
          ? (() => {
              const card = chatCardOf(item.text)
              return card ? (
                <ChatMiniCard card={card} />
              ) : (
                <p className="chat-text">
                  <MentionText text={item.text} users={mentionUsers ?? []} onOpenUser={onOpenUser} />
                </p>
              )
            })()
          : null}
        {item.imageUrl ? (
          <button
            type="button"
            className="chat-image-btn"
            onClick={() => {
              setSaved(false)
              setViewerOpen(true)
            }}
            aria-label={t('chat.openImageAria')}
          >
            <img className="chat-image" src={item.imageUrl} alt={t('chat.imageAlt')} loading="lazy" />
          </button>
        ) : null}
        {onLike && onComments ? (
          <div className={cn('chat-social', quietSocial && 'is-quiet')}>
            <SocialBar likeCount={likeCount} liked={liked} commentCount={commentCount} onLike={onLike} onComments={onComments} onReply={onReply} reactions={reactions} reactionRest={reactionRest} onReact={onReact} className="social-bar--chat" />
          </div>
        ) : null}
      </div>
      {/* 뷰어는 body 로 포털한다 — 카드의 transform·스크롤·스택 컨텍스트에 갇히지 않고
          뷰포트 전체를 덮어야 진짜 전체화면이 된다. 탭(배경·이미지)이나 ESC 로 닫힌다. */}
      {viewerOpen && item.imageUrl
        ? createPortal(
            <div
              className="image-viewer"
              role="dialog"
              aria-modal="true"
              aria-label="사진"
              onClick={() => setViewerOpen(false)}
            >
              <img className="image-viewer-img" src={item.imageUrl} alt={t('chat.imageAlt')} draggable={false} />
              <button
                type="button"
                className={cn('image-viewer-save', saved && 'is-saved')}
                onClick={(event) => {
                  event.stopPropagation()
                  saveImage()
                }}
              >
                {saved ? (
                  <Check size={15} strokeWidth={2.6} aria-hidden="true" />
                ) : (
                  <Download size={15} strokeWidth={2.1} aria-hidden="true" />
                )}
                {saved ? t('chat.saved') : t('chat.save')}
              </button>
              <button
                type="button"
                className="image-viewer-close"
                onClick={(event) => {
                  event.stopPropagation()
                  setViewerOpen(false)
                }}
                aria-label={t('common.close')}
              >
                <X size={20} strokeWidth={2} />
              </button>
            </div>,
            document.body,
          )
        : null}
    </article>
  )
}
