import { Check, MoreHorizontal, Repeat2, Trash2 } from 'lucide-react'
import type { SignalItem, Ticker } from '../lib/types'
import { cn, clamp, fmtPnl, fmtPrice, precisionFor, timeAgo } from '../lib/format'
import { baseOf } from '../lib/symbols'
import { copySourceOf, pnlPct } from '../lib/signal'
import { ProfileBadge } from './ProfileBadge'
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
}

export function SignalCard({ signal, price, mine, now, photo = null, authorIsAdmin = false, authorIsMember, onOpenProfile, onManage, onOpen, onOpenSource, onDelete, likeCount = 0, liked = false, commentCount = 0, onLike, onComments, onReply, onCopy, copied = false, copyCount = 0 }: SignalCardProps) {
  const closed = signal.status === 'closed'
  const sourceAuthor = copySourceOf(signal)
  const live = price?.last
  // Closed positions freeze PnL at the close price.
  const pnl = pnlPct(signal, closed ? signal.closePrice : live)
  const animatedPnl = useAnimatedNumber(pnl)
  const tone = pnl === null ? 'flat' : pnl > 0.05 ? 'up' : pnl < -0.05 ? 'down' : 'flat'
  // Border beam (Magic UI / beam.jakubantalik, kept subtle): admin cards get
  // a slow silver beam, strongly profitable open cards a green one.
  const beam = !closed && (authorIsAdmin ? 'is-beam-admin' : pnl !== null && pnl >= 5 ? 'is-beam-profit' : null)
  const precision = precisionFor(live ?? signal.entry)
  const stopped = !closed && live !== undefined && (signal.side === 'long' ? live <= signal.sl : live >= signal.sl)
  // 본절·수익 보호 타점 — 손절가가 진입가 위(롱) / 아래(숏)로 올라간 상태.
  // 진입~손절 구간이 손실이 아니라 이미 확보한 구간이므로 빨강 대신 무채색으로 그린다.
  const guarded = signal.side === 'long' ? signal.sl >= signal.entry : signal.sl <= signal.entry
  // Price axis, low → high. Long: 손절 left, 목표 right. Short mirrors:
  // 목표 left, 손절 right — the marker always moves with the actual price.
  // 진입가까지 축에 넣는다 — 손절가를 진입가 위로 올리면 진입가가 SL~TP 밖으로
  // 나가 헤어라인이 0%에 붙고 손실 구간이 0px 로 찌그러지기 때문.
  const axisLo = Math.min(signal.sl, signal.tp, signal.entry)
  const axisHi = Math.max(signal.sl, signal.tp, signal.entry)
  const posOf = (value: number) => clamp(((value - axisLo) / (axisHi - axisLo || 1)) * 100, 0, 100)
  const entryPos = posOf(signal.entry)
  // 진입가가 축 끝에 걸리면 헤어라인이 레일 밖으로 반쯤 걸리므로 안쪽으로 붙인다.
  const entryEdge = entryPos <= 0.5 ? 'is-edge-start' : entryPos >= 99.5 ? 'is-edge-end' : null
  const slPos = posOf(signal.sl)
  const tpPos = posOf(signal.tp)
  const markerPrice = closed ? signal.closePrice : live
  const pricePos = markerPrice === undefined ? null : posOf(markerPrice)
  const zone = (from: number, to: number) => ({
    left: `${Math.min(from, to)}%`,
    width: `${Math.abs(to - from)}%`,
  })
  // 보상 구간은 위험이 끝나는 자리에서 시작한다 — 손절가가 진입가 너머로 올라가면
  // 그만큼이 이미 확보한 구간이라 목표 존이 진입가부터 겹쳐 덮지 않는다.
  const rewardFrom = guarded ? slPos : entryPos
  // Signed price move from here to each level (long: 손절 -, 목표 +; short flips).
  const distTo = (level: number) =>
    markerPrice === undefined || markerPrice === 0 ? null : ((level - markerPrice) / markerPrice) * 100
  const distSl = distTo(signal.sl)
  const distTp = distTo(signal.tp)
  const fmtDist = (value: number | null) =>
    value === null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(1)}%`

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
          <Avatar name={signal.author} size={24} mine={mine} photo={photo} />
          <span className="sig-author">{signal.author}{mine ? <span className="me-suffix"> (나)</span> : null}</span>
          <ProfileBadge isAdmin={authorIsAdmin} isMember={authorIsMember} />
        </button>
        <span className="sig-time">{timeAgo(signal.createdAt, now)}</span>
        {closed ? (
          <span className="closed-badge">
            종료{signal.closeReason === 'tp' ? ' · 익절' : signal.closeReason === 'sl' ? ' · 손절' : ''}
          </span>
        ) : null}
        <span className={cn('sig-pnl num', tone)}>{fmtPnl(animatedPnl)}</span>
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
      </div>

      <div className="sig-main">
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
      </div>

      {/* 손절 · 진입 · 목표 — 아래 바와 같은 순서로 놓아 왼쪽부터
          위험 · 기준 · 보상으로 읽히게 한다. 값이 같은 방향으로만 정렬하면
          (숏은 좌우가 뒤집힌다) 본절 보호 타점에서도 라벨과 마커가 어긋나지 않는다. */}
      <div className={cn('sig-axis', closed && 'is-closed')}>
        {[
          { key: 'sl', label: '손절', value: signal.sl, dist: distSl, tone: 'is-loss' },
          { key: 'entry', label: '진입', value: signal.entry, dist: null, tone: 'is-entry' },
          { key: 'tp', label: '목표', value: signal.tp, dist: distTp, tone: 'is-profit' },
        ]
          .sort((a, b) => a.value - b.value)
          .map((level) => (
            <span key={level.key} className={cn('sig-axis-level', level.tone)}>
              <span className="sig-axis-label">{level.label}</span>
              <span className="sig-axis-value num">{fmtPrice(level.value, precision)}</span>
              <span className="sig-axis-dist num">
                {level.key === 'entry' ? '기준' : fmtDist(level.dist)}
              </span>
            </span>
          ))}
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

      {onCopy || copyCount > 0 ? (
        <div className="sig-copy-row">
          {copyCount > 0 ? (
            <span className="sig-copy-count">
              따라탄 사람 <b className="num">{copyCount}</b>명
            </span>
          ) : (
            <span />
          )}
          {onCopy ? (
            <button
              type="button"
              className={cn('sig-copy-btn', copied && 'is-copied')}
              aria-label={copied ? `${signal.author} 님 타점을 이미 따라탔어요` : `${signal.author} 님 타점 따라타기`}
              aria-pressed={copied}
              disabled={copied}
              onClick={(event) => {
                event.stopPropagation()
                if (!copied) onCopy()
              }}
            >
              {copied ? (
                <>
                  따라탐
                  <Check size={12} strokeWidth={3} aria-hidden="true" />
                </>
              ) : (
                <>
                  <Repeat2 size={12} strokeWidth={2.2} aria-hidden="true" />
                  따라타기
                </>
              )}
            </button>
          ) : null}
        </div>
      ) : null}
      {onLike && onComments ? (
        <SocialBar likeCount={likeCount} liked={liked} commentCount={commentCount} onLike={onLike} onComments={onComments} onReply={onReply} className="social-bar--card" />
      ) : null}
    </article>
  )
}
