import { ArrowRight, Trash2 } from 'lucide-react'
import { SocialBar } from './SocialBar'
import type { ChatItem, SignalItem } from '../lib/types'
import { fmtPnl, fmtPrice, timeAgo } from '../lib/format'
import { baseOf } from '../lib/symbols'
import { ProfileBadge } from './ProfileBadge'
import { Avatar } from './Avatar'

interface CloseCardProps {
  item: ChatItem
  /** Original signal from feed items, when still loaded. */
  signal?: SignalItem | null
  mine: boolean
  now: number
  photo?: string | null
  authorIsAdmin?: boolean
  authorIsMember?: boolean | null
  onOpenProfile?: () => void
  onOpen?: () => void
  onDelete?: () => void
  likeCount?: number
  liked?: boolean
  commentCount?: number
  onLike?: () => void
  onComments?: () => void
  onReply?: () => void
}

const REASON_LABEL = { tp: '익절', sl: '손절', manual: '수동 종료' } as const

/** Fallback when the original signal scrolled out of the loaded feed:
 *  parse "포지션 종료 · BTC 롱 +12.3% (익절)" announcement text. */
function parseAnnouncement(text: string) {
  const m = text.match(/포지션 종료\s*·\s*(\S+)\s+(롱|숏)\s+([+-]?[\d.]+%)\s*\((익절|손절|수동[^)]*)\)/)
  if (!m) return null
  return { symbol: m[1], sideLabel: m[2], pnlText: m[3], reasonLabel: m[4] }
}

/** Position-close announcement as a card in signal-card design language. */
export function CloseCard({ item, signal, mine, now, photo = null, authorIsAdmin = false, authorIsMember, onOpenProfile, onOpen, onDelete, likeCount = 0, liked = false, commentCount = 0, onLike, onComments, onReply }: CloseCardProps) {
  const parsed = signal ? null : parseAnnouncement(item.text)
  const symbol = signal ? baseOf(signal.instId) : parsed?.symbol ?? ''
  const sideLabel = signal ? (signal.side === 'long' ? '롱' : '숏') : parsed?.sideLabel ?? ''
  const sideClass = signal ? signal.side : sideLabel === '숏' ? 'short' : 'long'
  const reasonLabel = signal?.closeReason ? REASON_LABEL[signal.closeReason] : parsed?.reasonLabel ?? '종료'
  const pnl =
    signal && signal.closePrice
      ? ((signal.closePrice - signal.entry) / signal.entry) * (signal.side === 'long' ? 1 : -1) * signal.leverage * 100
      : null
  const pnlText = pnl !== null ? fmtPnl(pnl) : parsed?.pnlText ?? '—'
  const tone = pnlText.startsWith('-') ? 'down' : pnlText === '—' ? '' : 'up'

  return (
    <article
      data-item-id={item.id}
      className="close-card"
      role={onOpen ? 'button' : undefined}
      tabIndex={onOpen ? 0 : undefined}
      aria-label={`포지션 종료 ${symbol} ${sideLabel} ${pnlText}`}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (onOpen && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          onOpen()
        }
      }}
    >
      <div className="sig-head">
        <button
          type="button"
          className="author-name-btn"
          onClick={(event) => {
            event.stopPropagation()
            onOpenProfile?.()
          }}
          aria-label={`${item.author} 프로필 보기`}
        >
          <Avatar name={item.author} size={24} mine={mine} photo={photo} />
          <span className="sig-author">{item.author}{mine ? <span className="me-suffix"> (나)</span> : null}</span>
          <ProfileBadge isAdmin={authorIsAdmin} isMember={authorIsMember} />
        </button>
        <span className="sig-time">{timeAgo(item.createdAt, now)}</span>
        <span className="close-head-right">
          <span className={`close-pnl num ${tone}`}>{pnlText}</span>
          {onDelete ? (
            <button
              type="button" className="chat-delete close-card-delete" aria-label="종료 공지 삭제" title="삭제"
              onClick={(event) => { event.stopPropagation(); onDelete() }}
            >
              <Trash2 size={13} strokeWidth={1.9} />
            </button>
          ) : null}
        </span>
      </div>
      <div className="sig-main">
        <span className="close-label">포지션 종료</span>
        <span className="sig-symbol">{symbol}</span>
        {sideLabel ? <span className={`side-pill ${sideClass}`}>{sideLabel}</span> : null}
        {signal ? <span className="sig-lev">{signal.leverage}x</span> : null}
        <span className="closed-badge">{reasonLabel}</span>
      </div>
      {signal && signal.closePrice ? (
        <div className="close-prices num">
          <span>{fmtPrice(signal.entry)}</span>
          <ArrowRight size={13} strokeWidth={2.2} aria-hidden="true" />
          <span className={tone}>{fmtPrice(signal.closePrice)}</span>
          <span className="close-prices-note">진입 → 종료가</span>
        </div>
      ) : null}
      {onLike && onComments ? (
        <SocialBar likeCount={likeCount} liked={liked} commentCount={commentCount} onLike={onLike} onComments={onComments} onReply={onReply} className="social-bar--card" />
      ) : null}
    </article>
  )
}
