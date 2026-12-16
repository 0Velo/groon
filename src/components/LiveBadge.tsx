import type { SocketStatus } from '../lib/types'
import { cn } from '../lib/format'

const LABEL: Record<SocketStatus, string> = {
  open: '실시간',
  connecting: '연결 중',
  offline: '오프라인',
}

interface LiveBadgeProps {
  status: SocketStatus
  /**
   * Supabase Presence 접속 인원 — 값이 있고 채널이 열려 있으면 `온라인 N명`,
   * 없으면(미연결) 기존 시세 소켓 상태 라벨을 그대로 쓴다.
   */
  count?: number | null
}

export function LiveBadge({ status, count = null }: LiveBadgeProps) {
  const online = status === 'open' && typeof count === 'number'
  return (
    <span className={cn('live', `live--${status}`)} role="status" aria-label={online ? `온라인 ${count}명` : LABEL[status]}>
      <span className="live-dot" aria-hidden="true" />
      <span className="live-label">{online ? `온라인 ${count}명` : LABEL[status]}</span>
    </span>
  )
}
