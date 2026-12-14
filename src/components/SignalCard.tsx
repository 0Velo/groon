import { MoreHorizontal, Trash2 } from 'lucide-react'
import type { SignalItem, Ticker } from '../lib/types'
import { cn, clamp, fmtPnl, fmtPrice, precisionFor, timeAgo } from '../lib/format'
import { baseOf } from '../lib/symbols'
import { pnlPct } from '../lib/signal'
import { AdminBadge } from './AdminBadge'
import { Avatar } from './Avatar'
import { useAnimatedNumber } from '../hooks/useAnimatedNumber'
import { SocialBar } from './SocialBar'

interface SignalCardProps {
  signal: SignalItem
  price: Ticker | undefined
  mine: boolean
  now: number
  photo?: string | null
  authorIsAdmin?: boolean
  onOpenProfile?: () => void
  /** Owner only: open TP/SL edit + close sheet. */
  onManage?: () => void
  onOpen: (signal: SignalItem) => void
  /** Admin only: request deletion (parent confirms). */
  onDelete?: () => void
  likeCount?: number
  liked?: boolean
  commentCount?: number
  onLike?: () => void
  onComments?: () => void
}

export function SignalCard({ signal, price, mine, now, photo = null, authorIsAdmin = false, onOpenProfile, onManage, onOpen, onDelete, likeCount = 0, liked = false, commentCount = 0, onLike, onComments }: SignalCardProps) {
  const closed = signal.status === 'closed'
  const live = price?.last
  // Closed positions freeze PnL at the close price.
  const pnl = pnlPct(signal, closed ? signal.closePrice : live)
  const animatedPnl = useAnimatedNumber(pnl)
  const tone = pnl === null ? 'flat' : pnl > 0.05 ? 'up' : pnl < -0.05 ? 'down' : 'flat'
  // Border beam (Magic UI / beam.jakubantalik, kept subtle): admin cards get
  // a slow gold beam, strongly profitable open cards a green one.
  const beam = !closed && (authorIsAdmin ? 'is-beam-admin' : pnl !== null && pnl >= 5 ? 'is-beam-profit' : null)
  const precision = precisionFor(live ?? signal.entry)
  const stopped = !closed && live !== undefined && (signal.side === 'long' ? live <= signal.sl : live >= signal.sl)
  // Price axis, low → high. Long: 손절 left, 목표 right. Short mirrors:
  // 목표 left, 손절 right — the marker always moves with the actual price.
  const axisLo = Math.min(signal.sl, signal.tp)
  const axisHi = Math.max(signal.sl, signal.tp)
  const posOf = (value: number) => clamp(((value - axisLo) / (axisHi - axisLo || 1)) * 100, 0, 100)
  const entryPos = posOf(signal.entry)
  const slPos = posOf(signal.sl)
  const tpPos = posOf(signal.tp)
  const markerPrice = closed ? signal.closePrice : live
  const pricePos = markerPrice === undefined ? null : posOf(markerPrice)
  const zone = (from: number, to: number) => ({
    left: `${Math.min(from, to)}%`,
    width: `${Math.abs(to - from)}%`,
  })
  // Signed price move from here to each level (long: 손절 -, 목표 +; short flips).
  const distTo = (level: number) =>
    markerPrice === undefined || markerPrice === 0 ? null : ((level - markerPrice) / markerPrice) * 100
  const distSl = distTo(signal.sl)
  const distTp = distTo(signal.tp)
  const fmtDist = (value: number | null) =>
    value === null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(1)}%`

  return (
    <button
      type="button"
      className={cn('signal-card', stopped && 'is-stopped', closed && 'is-closed', beam)}
      onClick={() => onOpen(signal)}
      aria-label={`${baseOf(signal.instId)} ${signal.side === 'long' ? '롱' : '숏'} 타점을 차트로 열기`}
    >
      <span className="sig-head">
        <span
          className="author-name-btn"
          role="button"
          tabIndex={0}
          aria-label={`${signal.author} 프로필 보기`}
          onClick={(event) => {
            event.stopPropagation()
            onOpenProfile?.()
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              event.stopPropagation()
              onOpenProfile?.()
            }
          }}
        >
          <Avatar name={signal.author} size={24} mine={mine} photo={photo} />
          <span className="sig-author">{signal.author}{mine ? <span className="me-suffix"> (나)</span> : null}</span>
          {authorIsAdmin ? <AdminBadge /> : null}
        </span>
        <span className="sig-time">{timeAgo(signal.createdAt, now)}</span>
        {closed ? (
          <span className="closed-badge">
            종료{signal.closeReason === 'tp' ? ' · 익절' : signal.closeReason === 'sl' ? ' · 손절' : ''}
          </span>
        ) : null}
        <span className={cn('sig-pnl num', tone)}>{fmtPnl(animatedPnl)}</span>
        {onManage && !closed ? (
          <span
            className="sig-manage"
            role="button"
            tabIndex={0}
            aria-label="내 타점 관리"
            title="내 타점 관리"
            onClick={(event) => {
              event.stopPropagation()
              onManage()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                event.stopPropagation()
                onManage()
              }
            }}
          >
            <MoreHorizontal size={15} strokeWidth={2.2} />
            관리
          </span>
        ) : null}
        {onDelete ? (
          <span
            className="sig-delete"
            role="button"
            tabIndex={0}
            aria-label="타점 삭제"
            title="타점 삭제"
            onClick={(event) => {
              event.stopPropagation()
              onDelete()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                event.stopPropagation()
                onDelete()
              }
            }}
          >
            <Trash2 size={14} strokeWidth={1.9} />
          </span>
        ) : null}
      </span>

      <span className="sig-main">
        <span className="sig-symbol">{baseOf(signal.instId)}</span>
        <span className={cn('side-pill', signal.side)}>{signal.side === 'long' ? '롱' : '숏'}</span>
        <span className="sig-lev num">{signal.leverage}x</span>
        <span className="sig-price num">
          {closed && signal.closePrice !== undefined
            ? `종료 ${fmtPrice(signal.closePrice, precision)}`
            : live === undefined
              ? '—'
              : fmtPrice(live, precision)}
        </span>
      </span>

      <span className="sig-levels">
        <span className="sig-level">
          <span className="sig-level-label">진입</span>
          <span className="sig-level-value num">{fmtPrice(signal.entry, precision)}</span>
        </span>
        <span className="sig-level">
          <span className="sig-level-label">목표</span>
          <span className="sig-level-value num up">{fmtPrice(signal.tp, precision)}</span>
        </span>
        <span className="sig-level">
          <span className="sig-level-label">손절</span>
          <span className="sig-level-value num down">{fmtPrice(signal.sl, precision)}</span>
        </span>
      </span>

      {signal.note ? <span className="sig-note">{signal.note}</span> : null}

      <span className={cn('sig-track-wrap', closed && 'is-closed')} aria-hidden="true">
        <span
          className="sig-track-entry-label"
          style={{ left: `clamp(13px, ${entryPos}%, calc(100% - 13px))` }}
        >
          진입
        </span>
        <span className="sig-track">
          <span className="sig-track-rail">
            <span className="sig-track-zone is-loss" style={zone(entryPos, slPos)} />
            <span className="sig-track-zone is-profit" style={zone(entryPos, tpPos)} />
            {pricePos !== null ? (
              <span className={cn('sig-track-fill', tone)} style={zone(entryPos, pricePos)} />
            ) : null}
          </span>
          <span className="sig-track-entry" style={{ left: `${entryPos}%` }} />
          {pricePos !== null ? (
            <span className={cn('sig-track-px', tone)} style={{ left: `${pricePos}%` }} />
          ) : null}
        </span>
        <span className="sig-track-meta num">
          <span className="sig-track-dist is-loss">
            손절까지 <strong>{fmtDist(distSl)}</strong>
          </span>
          <span className="sig-track-dist is-profit">
            목표까지 <strong>{fmtDist(distTp)}</strong>
          </span>
        </span>
      </span>
      {onLike && onComments ? (
        <SocialBar asSpan likeCount={likeCount} liked={liked} commentCount={commentCount} onLike={onLike} onComments={onComments} className="social-bar--card" />
      ) : null}
    </button>
  )
}
