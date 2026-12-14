import type { SocketStatus } from '../lib/types'
import { cn } from '../lib/format'

const LABEL: Record<SocketStatus, string> = {
  open: '실시간',
  connecting: '연결 중',
  offline: '오프라인',
}

export function LiveBadge({ status }: { status: SocketStatus }) {
  return (
    <span className={cn('live', `live--${status}`)}>
      <span className="live-dot" aria-hidden="true" />
      <span className="live-label">{LABEL[status]}</span>
    </span>
  )
}
