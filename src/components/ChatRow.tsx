import type { ChatItem } from '../lib/types'
import { timeAgo } from '../lib/format'
import { Avatar } from './Avatar'

interface ChatRowProps {
  item: ChatItem
  mine: boolean
  now: number
  photo?: string | null
}

export function ChatRow({ item, mine, now, photo = null }: ChatRowProps) {
  return (
    <article className="chat-row">
      <Avatar name={item.author} size={34} mine={mine} photo={mine ? photo : null} />
      <div className="chat-body">
        <div className="chat-meta">
          <span className="chat-name">{mine ? '나' : item.author}</span>
          <span className="chat-time">{timeAgo(item.createdAt, now)}</span>
        </div>
        <p className="chat-text">{item.text}</p>
      </div>
    </article>
  )
}
