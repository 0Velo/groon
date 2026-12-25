import { Camera, Check, MoreHorizontal, ShieldCheck, Trash2 } from 'lucide-react'
import type { SignalItem, Ticker } from '../lib/types'
import { verifiedBadgeOf } from '../lib/exchanges/verified'
import { cn, clamp, fmtPnl, fmtPrice, precisionFor, timeAgo } from '../lib/format'
import { baseOf } from '../lib/symbols'
import { copySourceOf, pnlPct } from '../lib/signal'
import { paperPnlPct, paperPnlPoints, type PaperPosition } from '../lib/paper'
import { fmtSignedPoints } from '../lib/predictions'
import { ProfileBadge } from './ProfileBadge'
import { MiniGradeBadge } from './MiniGradeBadge'
import type { MiniGrade } from '../lib/grade'
import type { ReactionChip } from '../hooks/useReactions'
import { Avatar } from './Avatar'
import { useAnimatedNumber } from '../hooks/useAnimatedNumber'
import { useValueFlash } from '../hooks/useValueFlash'
import { SocialBar } from './SocialBar'
import { Sparkline } from './Sparkline'
import { MentionText } from './MentionText'
import type { MentionUser } from '../lib/mentions'
import { useI18n } from '../lib/i18n'

interface SignalCardProps {
  signal: SignalItem
  price: Ticker | undefined
  mine: boolean
  now: number
  photo?: string | null
  authorIsAdmin?: boolean
  authorIsMember?: boolean | null
  onOpenProfile?: () => void
  /** v0.19.4 — 알려진 유저 디렉터리와 멘션 프로필 열기. */
  mentionUsers?: MentionUser[]
  onOpenUser?: (author: string) => void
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
  /** 1탭 따라타기(모의 진입) — 없으면 버튼을 숨긴다(내 타점·종료된 타점). */
  onPaper?: () => void
  /** 이 타점을 따라타는 내 모의 포지션(진행 중) — 있으면 수익률·[종료]를 그린다. */
  paper?: PaperPosition | null
  /** 모의 포지션 종료. */
  onPaperClose?: () => void
  /** 내 타점으로 올리기(같은 타점 사본 게시) — 없으면 버튼을 숨긴다. */
  onCopy?: () => void
  /** 이 타점을 이미 내 타점으로 올렸는가. */
  copied?: boolean
  /** 이 타점을 내 타점으로 올린 사람 수 — 0이면 표시하지 않는다. */
  copyCount?: number
  /** 이 타점을 [따라타기]로 따라타는 중인 인원 — 0이면 배지를 숨긴다 (v0.10.0). */
  followers?: number
  /** 인증샷 저장 — 종료된 타점·수익 중인 타점에만 넘긴다. */
  onShare?: () => void
  /** 내 모의 따라타기 티켓의 인증샷 저장. */
  onPaperShare?: () => void
  /** v0.9.8 닉네임 옆 미니 등급 뱃지. */
  grade?: MiniGrade | null
  /** v0.9.8 1탭 리액션 알약. */
  reactions?: ReactionChip[]
  reactionRest?: string[]
  onReact?: (emoji: string) => void
  /** 피드 탭이 보일 때만 스파크라인을 불러온다. */
  active?: boolean
}

export function SignalCard({ signal, price, mine, now, photo = null, authorIsAdmin = false, authorIsMember, onOpenProfile, mentionUsers, onOpenUser, onManage, onOpen, onOpenSource, onDelete, likeCount = 0, liked = false, commentCount = 0, onLike, onComments, onReply, onPaper, paper = null, onPaperClose, onCopy, copied = false, copyCount = 0, followers = 0, onShare, onPaperShare, grade = null, reactions, reactionRest, onReact, active = true }: SignalCardProps) {
  const { t } = useI18n()
  const closed = signal.status === 'closed'
  const sourceAuthor = copySourceOf(signal)
  const live = price?.last
  // Closed positions freeze PnL at the close price.
  const current = closed ? signal.closePrice : live
  const pnl = pnlPct(signal, current)
  const animatedPnl = useAnimatedNumber(pnl)
  // v0.12.2 — 실시간 OKX 시세로 PnL 이 바뀔 때 미세한 상승/하락 플래시(실체결 카드 포함).
  const pnlFlash = useValueFlash(pnl)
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
    { key: 'entry', label: t('sig.entry'), value: signal.entry },
    { key: 'current', label: t('sig.current'), value: current },
    { key: 'target', label: t('sig.target'), value: signal.tp },
  ]

  // 내 모의 따라타기 — 실시간 OKX 시세로 계산한 모의 수익률.
  const paperPct = paper ? paperPnlPct(paper, live ?? paper.entry) : null
  const paperPctTone = paperPct === null ? 'flat' : paperPct > 0.05 ? 'up' : paperPct < -0.05 ? 'down' : 'flat'
  const paperPoints = paper ? paperPnlPoints(paperPct) : null
  const showShare = !!onShare && (closed || (pnl !== null && pnl >= 5))
  const verified = verifiedBadgeOf(signal)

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
      aria-label={t('sig.openChartAria', { symbol: baseOf(signal.instId), side: signal.side === 'long' ? t('common.long') : t('common.short') })}
    >
      <button
        type="button"
        className="author-avatar-btn signal-avatar"
        aria-label={t('common.viewProfile', { name: signal.author })}
        onClick={(event) => {
          event.stopPropagation()
          onOpenProfile?.()
        }}
      >
        <Avatar name={signal.author} size={40} mine={mine} photo={photo} />
      </button>
      <div className="signal-main">
      {verified ? (
        <div className="sig-verified-row">
          <span className="sig-verified" data-verified-exchange={verified.exchange}>
            <ShieldCheck size={11} strokeWidth={2.5} aria-hidden="true" />
            {verified.label}
          </span>
        </div>
      ) : null}
      <div className="sig-head">
        <button
          type="button"
          className="author-name-btn"
          aria-label={t('common.viewProfile', { name: signal.author })}
          onClick={(event) => {
            event.stopPropagation()
            onOpenProfile?.()
          }}
        >
          <span className="sig-author">{signal.author}{mine ? <span className="me-suffix">{t('common.me')}</span> : null}</span>
          <MiniGradeBadge grade={grade} />
          <ProfileBadge isAdmin={authorIsAdmin} isMember={authorIsMember} />
        </button>
        <span className="sig-time">{timeAgo(signal.createdAt, now)}</span>
        {closed ? (
          <span className="closed-badge">
            {t('sig.closed')}{signal.closeReason === 'tp' ? t('sig.closedTp') : signal.closeReason === 'sl' ? t('sig.closedSl') : ''}
          </span>
        ) : null}
        <span className="sig-head-actions">
          {onManage && !closed ? (
            <button
              type="button"
              className="sig-manage"
              aria-label={t('sig.manageAria')}
              title={t('sig.manageAria')}
              onClick={(event) => {
                event.stopPropagation()
                onManage()
              }}
            >
              <MoreHorizontal size={15} strokeWidth={2.2} />
              {t('sig.manage')}
            </button>
          ) : null}
          {onDelete ? (
            <button
              type="button"
              className="sig-delete"
              aria-label={t('sig.deleteAria')}
              title={t('sig.deleteAria')}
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
                aria-label={t('common.viewProfile', { name: sourceAuthor })}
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
            <MentionText text={signal.note} users={mentionUsers ?? []} onOpenUser={onOpenUser} />
          )}
        </p>
      ) : null}

      <div className="sig-trade">
        <div className="trade-top">
          <div className="trade-id">
            <b className="sig-symbol">{baseOf(signal.instId)}</b>
            <span className={cn('side-text', signal.side)}>
              {signal.side === 'long' ? t('common.long') : t('common.short')} <span className="num">{t('sig.leverage', { leverage: signal.leverage })}</span>
            </span>
          </div>
          <span className={cn('sig-pnl num', tone, pnlFlash)} data-sig-pnl>{fmtPnl(animatedPnl)}</span>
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
            {t('sig.stop')} <b className="num">{fmtPrice(signal.sl, precision)}</b>
          </span>
          <span>
            {t('sig.toTarget')} <b className="num">{progressText}</b>
          </span>
        </div>

        {followers > 0 ? (
          <span className="sig-following" data-following-count={followers}>
            <span className="sf-dot" aria-hidden="true" />
            {t('sig.followers', { count: followers })}
          </span>
        ) : null}

        {paper ? (
          <div className="my-follow" data-paper-ticket>
            <div className="mf-info">
              <div className="mf-lbl">{t('sig.myPaper')}</div>
              <div className={cn('mf-pnl num', paperPctTone)}>{fmtPnl(paperPct)}</div>
              <div className="mf-sub num">{t('feed.paperPnl', { points: paperPoints === null ? '—' : fmtSignedPoints(paperPoints) })}</div>
            </div>
            <div className="mf-btns">
              {onPaperShare ? (
                <button
                  type="button"
                  className="mf-btn mf-shot"
                  aria-label={t('sig.paperShotAria')}
                  onClick={(event) => {
                    event.stopPropagation()
                    onPaperShare()
                  }}
                >
                  {t('feed.shareCard')}
                </button>
              ) : null}
              {onPaperClose ? (
                <button
                  type="button"
                  className="mf-btn mf-close"
                  aria-label={t('sig.paperCloseAria')}
                  onClick={(event) => {
                    event.stopPropagation()
                    onPaperClose()
                  }}
                >
                  {t('feed.close')}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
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
            reactions={reactions}
            reactionRest={reactionRest}
            onReact={onReact}
            className="social-bar--card"
          />
        ) : null}
        <div className="sig-actions">
          {showShare ? (
            <button
              type="button"
              className="sig-share-btn"
              aria-label={t('sig.shotAria', { symbol: baseOf(signal.instId) })}
              onClick={(event) => {
                event.stopPropagation()
                onShare?.()
              }}
            >
              <Camera size={13} strokeWidth={2.2} aria-hidden="true" />
              {t('feed.shareCard')}
            </button>
          ) : null}
          {paper ? (
            <span className="follow-btn on sig-follow-btn is-following" aria-pressed="true">
              {t('sig.following')}
            </span>
          ) : onPaper ? (
            <button
              type="button"
              className="sig-copy-btn follow-btn sig-follow-btn"
              aria-label={t('sig.followAria', { author: signal.author })}
              onClick={(event) => {
                event.stopPropagation()
                onPaper()
              }}
            >
              {t('sig.follow')}
            </button>
          ) : null}
          {onCopy && !copied ? (
            <button
              type="button"
              className="sig-mirror-btn"
              aria-label={copyCount > 0 ? `${t('sig.copyAria', { author: signal.author })} · ${t('sig.copiedCount', { count: copyCount })}` : t('sig.copyAria', { author: signal.author })}
              onClick={(event) => {
                event.stopPropagation()
                onCopy()
              }}
            >
              {t('sig.copy')}
            </button>
          ) : copied ? (
            <span className="sig-copy-count">
              <Check size={12} strokeWidth={3} aria-hidden="true" />
              {t('sig.copied')}
            </span>
          ) : copyCount > 0 ? (
            <span className="sig-copy-count">
              {t('sig.copiedCount', { count: copyCount })}
            </span>
          ) : null}
        </div>
      </div>
      </div>
    </article>
  )
}
