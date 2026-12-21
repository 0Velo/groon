import { cn } from '../lib/format'
import { fmtSignedPct, type ChatCard } from '../lib/commands'

interface ChatMiniCardProps {
  card: ChatCard
}

/** 채팅으로 올라온 `/시세` · `/자랑` 한 줄을 모노톤 미니카드로 그린다 (v0.10.0). */
export function ChatMiniCard({ card }: ChatMiniCardProps) {
  if (card.kind === 'price') {
    const tone = card.changePct > 0 ? 'up' : card.changePct < 0 ? 'down' : ''
    return (
      <div className={cn('chat-mini chat-mini--price', tone && `is-${tone}`)} data-chat-card="price">
        <span className="cm-tag">시세</span>
        <div className="cm-main">
          <b className="cm-sym">{card.symbol}</b>
          <span className="cm-price num">${card.priceText}</span>
        </div>
        <span className={cn('cm-pct num', tone)}>{fmtSignedPct(card.changePct)}</span>
      </div>
    )
  }
  return (
    <div className="chat-mini chat-mini--brag" data-chat-card="brag">
      <span className="cm-tag">자랑</span>
      <div className="cm-main">
        <b className="cm-title">오늘의 기록</b>
        <span className="cm-body num">{card.body}</span>
      </div>
    </div>
  )
}
