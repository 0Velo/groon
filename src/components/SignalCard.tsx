import { Trash2 } from 'lucide-react'
import type { SignalItem, Ticker } from '../lib/types'
import { cn, clamp, fmtPnl, fmtPrice, precisionFor, timeAgo } from '../lib/format'
import { baseOf } from '../lib/symbols'
import { pnlPct, trackPosition } from '../lib/signal'
import { Avatar } from './Avatar'

interface SignalCardProps {
  signal: SignalItem
  price: Ticker | undefined
  mine: boolean
  now: number
  photo?: string | null
  onOpen: (signal: SignalItem) => void
  /** Admin only: request deletion (parent confirms). */
  onDelete?: () => void
}

export function SignalCard({ signal, price, mine, now, photo = null, onOpen, onDelete }: SignalCardProps) {
  const live = price?.last
  const pnl = pnlPct(signal, live)
  const tone = pnl === null ? 'flat' : pnl > 0.05 ? 'up' : pnl < -0.05 ? 'down' : 'flat'
  const precision = precisionFor(live ?? signal.entry)
  const stopped = live !== undefined && (signal.side === 'long' ? live <= signal.sl : live >= signal.sl)
  const entryPos = clamp((trackPosition(signal.entry, signal.sl, signal.tp) ?? 0.5) * 100, 0, 100)
  const pricePos = live === undefined ? null : clamp((trackPosition(live, signal.sl, signal.tp) ?? 0.5) * 100, 0, 100)

  return (
    <button
      type="button"
      className={cn('signal-card', stopped && 'is-stopped')}
      onClick={() => onOpen(signal)}
      aria-label={`${baseOf(signal.instId)} ${signal.side === 'long' ? '롱' : '숏'} 타점을 차트로 열기`}
    >
      <span className="sig-head">
        <Avatar name={mine ? '나' : signal.author} size={24} mine={mine} photo={mine ? photo : null} />
        <span className="sig-author">{mine ? '나' : signal.author}</span>
        <span className="sig-time">{timeAgo(signal.createdAt, now)}</span>
        <span key={tone} className={cn('sig-pnl num', tone)}>{fmtPnl(pnl)}</span>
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
        <span className="sig-price num">{live === undefined ? '—' : fmtPrice(live, precision)}</span>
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

      <span className="sig-track" aria-hidden="true">
        <span className="sig-track-entry" style={{ left: `${entryPos}%` }} />
        {pricePos !== null ? <span className={cn('sig-track-px', tone)} style={{ left: `${pricePos}%` }} /> : null}
      </span>
    </button>
  )
}
