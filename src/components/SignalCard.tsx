import { Check, MoreHorizontal, Trash2 } from 'lucide-react'
import type { SignalItem, Ticker } from '../lib/types'
import { cn, clamp, fmtPnl, fmtPrice, precisionFor, timeAgo } from '../lib/format'
import { baseOf } from '../lib/symbols'
import { copySourceOf, pnlPct } from '../lib/signal'
import { ProfileBadge } from './ProfileBadge'
import { Avatar } from './Avatar'
import { useAnimatedNumber } from '../hooks/useAnimatedNumber'
import { SocialBar } from './SocialBar'
import { Sparkline } from './Sparkline'

interface SignalCardProps {
  signal: SignalItem
  price: Ticker | undefined
  mine: boolean
  now: number
  photo?: string | null
  authorIsAdmin?: boolean
  authorIsMember?: boolean | null
  onOpenProfile?: () => void
  /** Owner only: open TP/SL edit + close sheet. */
  onManage?: () => void
  onOpen: (signal: SignalItem) => void
  /**
   * 메모가 `@원작자 타점 따라타기` 일 때 `@원작자` — 누르면 원작자 프로필.
   * 따라탄 사람에게 '누구를 따라탔는지' 한 번에 보이게 한다(v0.6.7).
   */
  onOpenSource?: (author: string) => void
  /** Admin only: request deletion (parent confirms). */
  onDelete?: () => void
  likeCount?: number
  liked?: boolean
  commentCount?: number
  onLike?: () => void
  onComments?: () => void
  onReply?: () => void
  /** 원클릭 따라타기 — 없으면 버튼을 숨긴다(내 타점·종료된 타점). */
  onCopy?: () => void
  /** 이 타점을 이미 따라탔는가 (내 진행 중 사본이 있다). */
  copied?: boolean
  /** 이 타점을 따라탄 사람 수 — 0이면 표시하지 않는다. */
  copyCount?: number
  /** 피드 탭이 보일 때만 스파크라인을 불러온다. */
  active?: boolean
}

export function SignalCard({ signal, price, mine, now, photo = null, authorIsAdmin = false, authorIsMember, onOpenProfile, onManage, onOpen, onOpenSource, onDelete, likeCount = 0, liked = false, commentCount = 0, onLike, onComments, onReply, onCopy, copied = false, copyCount = 0, active = true }: SignalCardProps) {
  const closed = signal.status === 'closed'
  const sourceAuthor = copySourceOf(signal)
  const live = price?.last
  // Closed positions freeze PnL at the close price.
  const current = closed ? signal.closePrice : live
  const pnl = pnlPct(signal, current)
  const animatedPnl = useAnimatedNumber(pnl)
  const tone = pnl === null ? 'flat' : pnl > 0.05 ? 'up' : pnl < -0.05 ? 'down' : 'flat'
  // Border beam (Magic UI / beam.jakubantalik, kept subtle): admin cards get
  // a slow silver beam, strongly profitable open cards a green one.
  const beam = !closed && (authorIsAdmin ? 'is-beam-admin' : pnl !== null && pnl >= 5 ? 'is-beam-profit' : null)
  const baseSym = baseOf(signal.instId)
  const priceRef = current ?? signal.entry
  const precision = priceRef >= 1000 ? (baseSym === 'BTC' ? 0 : 2) : precisionFor(priceRef)
  const stopped = !closed && live !== undefined && (signal.side === 'long' ? live <= signal.sl : live >= signal.sl)
  // 본절·수익 보호 타점 — 손절가가 진입가 위(롱) / 아래(숏)로 올라간 상태.
  const guarded = signal.side === 'long' ? signal.sl >= signal.entry : signal.sl <= signal.entry
  // Price axis, low → high. Long: 손절 left, 목표 right. Short mirrors.
  const axisLo = Math.min(signal.sl, signal.tp, signal.entry)
  const axisHi = Math.max(signal.sl, signal.tp, signal.entry)
  const posOf = (value: number) => clamp(((value - axisLo) / (axisHi - axisLo || 1)) * 100, 0, 100)
  const entryPos = posOf(signal.entry)
  const entryEdge = entryPos <= 0.5 ? 'is-edge-start' : entryPos >= 99.5 ? 'is-edge-end' : null
  const slPos = posOf(signal.sl)
  const tpPos = posOf(signal.tp)
  const markerPrice = closed ? signal.closePrice : live
  const pricePos = markerPrice === undefined ? null : posOf(markerPrice)
  const zone = (from: number, to: number) => ({
    left: `${Math.min(from, to)}%`,
    width: `${Math.abs(to - from)}%`,
  })
  const rewardFrom = guarded ? slPos : entryPos

  // 목표까지 진행률 — 진입가에서 목표가까지의 거리 중 지금 어디까지 왔는가(0~100%).
  const dir = signal.side === 'long' ? 1 : -1
  const targetSpan = (signal.tp - signal.entry) * dir
  const rawProgress =
    current === undefined || targetSpan === 0 ? null : ((current - signal.entry) * dir) / targetSpan
  const progress = rawProgress === null ? null : clamp(rawProgress, 0, 1)
  const progressPct = progress === null ? null : Math.round(progress * 100)
  const progressText = progressPct === null ? '—' : `${progressPct}%`

  const levels = [
    { key: 'entry', label: '진입', value: signal.entry },
    { key: 'current', label: '현재', value: current },
    { key: 'target', label: '목표', value: signal.tp },
  ]

  return (
    // Card is an <article> acting as a button (same pattern as CloseCard), so
    // the author / manage / delete / social controls can be real <buttons>.
    <article
      data-item-id={signal.id}
      className={cn('signal-card', stopped && 'is-stopped', closed && 'is-closed', beam)}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(signal)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen(signal)
        }
      }}
      aria-label={`${baseOf(signal.instId)} ${signal.side === 'long' ? '롱' : '숏'} 타점을 차트로 열기`}
    >
      <button
        type="button"
        className="author-avatar-btn signal-avatar"
        aria-label={`${signal.author} 프로필 보기`}
        onClick={(event) => {
          event.stopPropagation()
          onOpenProfile?.()
        }}
      >
        <Avatar name={signal.author} size={40} mine={mine} photo={photo} />
      </button>
      <div className="signal-main">
      <div className="sig-head">
        <button
          type="button"
          className="author-name-btn"
          aria-label={`${signal.author} 프로필 보기`}
          onClick={(event) => {
            event.stopPropagation()
            onOpenProfile?.()
          }}
        >
          <span className="sig-author">{signal.author}{mine ? <span className="me-suffix"> (나)</span> : null}</span>
          <ProfileBadge isAdmin={authorIsAdmin} isMember={authorIsMember} />
        </button>
        <span className="sig-time">{timeAgo(signal.createdAt, now)}</span>
        {closed ? (
          <span className="closed-badge">
            종료{signal.closeReason === 'tp' ? ' · 익절' : signal.closeReason === 'sl' ? ' · 손절' : ''}
          </span>
        ) : null}
        <span className="sig-head-actions">
          {onManage && !closed ? (
            <button
              type="button"
              className="sig-manage"
              aria-label="내 타점 관리"
              title="내 타점 관리"
              onClick={(event) => {
                event.stopPropagation()
                onManage()
              }}
            >
              <MoreHorizontal size={15} strokeWidth={2.2} />
              관리
            </button>
          ) : null}
          {onDelete ? (
            <button
              type="button"
              className="sig-delete"
              aria-label="타점 삭제"
              title="타점 삭제"
              onClick={(event) => {
                event.stopPropagation()
                onDelete()
              }}
            >
              <Trash2 size={14} strokeWidth={1.9} />
            </button>
          ) : null}
        </span>
      </div>

      {signal.note ? (
        <p className="sig-note">
          {sourceAuthor && onOpenSource ? (
            <>
              <button
                type="button"
                className="sig-note-src"
                aria-label={`${sourceAuthor} 프로필 보기`}
                onClick={(event) => {
                  event.stopPropagation()
                  onOpenSource(sourceAuthor)
                }}
              >
                @{sourceAuthor}
              </button>
              {signal.note.slice(sourceAuthor.length + 1)}
            </>
          ) : (
            signal.note
          )}
        </p>
      ) : null}

      <div className="sig-trade">
        <div className="trade-top">
          <div className="trade-id">
            <b className="sig-symbol">{baseOf(signal.instId)}</b>
            <span className={cn('side-text', signal.side)}>
              {signal.side === 'long' ? '롱' : '숏'} <span className="num">{signal.leverage}배</span>
            </span>
          </div>
          <span className={cn('sig-pnl num', tone)}>{fmtPnl(animatedPnl)}</span>
        </div>

        <div className="trade-mid">
          <div className="trade-cols">
            {levels.map((level) => (
              <div key={level.key} className={cn('trade-col', level.key === 'current' && cn('is-current', tone))}>
                <span>{level.label}</span>
                <b className="num">
                  {level.value === undefined ? '—' : fmtPrice(level.value, precision)}
                </b>
              </div>
            ))}
          </div>
          <Sparkline instId={signal.instId} active={active} tone={tone === 'flat' ? undefined : tone} />
        </div>

        <div
          className={cn('sig-track-wrap', signal.side === 'long' ? 'is-long' : 'is-short', closed && 'is-closed')}
          aria-hidden="true"
        >
          <span className="sig-track">
            <span className="sig-track-rail">
              <span className={cn('sig-track-zone', guarded ? 'is-guard' : 'is-loss')} style={zone(entryPos, slPos)} />
              <span className="sig-track-zone is-profit" style={zone(rewardFrom, tpPos)} />
              {pricePos !== null ? (
                <span className={cn('sig-track-fill', tone)} style={zone(entryPos, pricePos)} />
              ) : null}
            </span>
            <span className={cn('sig-track-entry', entryEdge)} style={{ left: `${entryPos}%` }} />
            {pricePos !== null ? (
              <span className={cn('sig-track-px', tone)} style={{ left: `${pricePos}%` }} />
            ) : null}
          </span>
        </div>

        <div className="trade-foot">
          <span>
            손절 <b className="num">{fmtPrice(signal.sl, precision)}</b>
          </span>
          <span>
            목표까지 <b className="num">{progressText}</b>
          </span>
        </div>
      </div>

      <div className="pacts signal-pacts">
        {onLike && onComments ? (
          <SocialBar
            likeCount={likeCount}
            liked={liked}
            commentCount={commentCount}
            onLike={onLike}
            onComments={onComments}
            onReply={onReply}
            className="social-bar--card"
          />
        ) : null}
        {onCopy ? (
          <button
            type="button"
            className={cn('sig-copy-btn follow-btn', copied && 'is-copied on')}
            aria-label={
              copied
                ? `${signal.author} 님 타점을 이미 따라탔어요`
                : `${signal.author} 님 타점 따라타기${copyCount > 0 ? ` · ${copyCount}명 따라탐` : ''}`
            }
            aria-pressed={copied}
            disabled={copied}
            onClick={(event) => {
              event.stopPropagation()
              if (!copied) onCopy()
            }}
          >
            {copied ? (
              <>
                따라타는 중
                <Check size={12} strokeWidth={3} aria-hidden="true" />
              </>
            ) : (
              '따라타기'
            )}
          </button>
        ) : copyCount > 0 ? (
          <span className="sig-copy-count">
            따라탄 사람 <b className="num">{copyCount}</b>명
          </span>
        ) : null}
      </div>
      </div>
    </article>
  )
}
