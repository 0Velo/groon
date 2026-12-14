import { Trash2 } from 'lucide-react'
import type { ChatItem } from '../lib/types'
import { timeAgo } from '../lib/format'
import { Avatar } from './Avatar'

interface ChatRowProps {
  item: ChatItem
  mine: boolean
  now: number
  photo?: string | null
  /** Same author as the previous chat within a few minutes: hide avatar/meta. */
  grouped?: boolean
  /** Admin only: request deletion (parent confirms). */
  onDelete?: () => void
}

export function ChatRow({ item, mine, now, photo = null, grouped = false, onDelete }: ChatRowProps) {
  return (
    <article className={grouped ? 'chat-row is-grouped' : 'chat-row'}>
      {grouped ? (
        <span className="chat-avatar-spacer" aria-hidden="true" />
      ) : (
        <Avatar name={item.author} size={34} mine={mine} photo={mine ? photo : null} />
      )}
      <div className="chat-body">
        {!grouped || onDelete ? (
          <div className="chat-meta">
            {!grouped ? <span className="chat-name">{mine ? '나' : item.author}</span> : null}
            {!grouped ? <span className="chat-time">{timeAgo(item.createdAt, now)}</span> : null}
            {onDelete ? (
              <button type="button" className="icon-btn icon-btn--sm" aria-label="채팅 삭제" onClick={onDelete}>
                <Trash2 size={14} strokeWidth={1.9} />
              </button>
            ) : null}
          </div>
        ) : null}
        <p className="chat-text">{item.text}</p>
      </div>
    </article>
  )
}
