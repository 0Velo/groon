import { Trash2 } from 'lucide-react'
import type { ChatItem } from '../lib/types'
import { timeAgo } from '../lib/format'
import { Avatar } from './Avatar'

interface ChatRowProps {
  item: ChatItem
  mine: boolean
  now: number
  photo?: string | null
  /** Admin only: request deletion (parent confirms). */
  onDelete?: () => void
}

export function ChatRow({ item, mine, now, photo = null, onDelete }: ChatRowProps) {
  return (
    <article className="chat-row">
      <Avatar name={item.author} size={34} mine={mine} photo={mine ? photo : null} />
      <div className="chat-body">
        <div className="chat-meta">
          <span className="chat-name">{mine ? '나' : item.author}</span>
          <span className="chat-time">{timeAgo(item.createdAt, now)}</span>
          {onDelete ? (
            <button type="button" className="icon-btn icon-btn--sm" aria-label="채팅 삭제" onClick={onDelete}>
              <Trash2 size={14} strokeWidth={1.9} />
            </button>
          ) : null}
        </div>
        <p className="chat-text">{item.text}</p>
      </div>
    </article>
  )
}
