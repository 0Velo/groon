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
   * Supabase Presence 접속 인원 — 값이 있고 채널이 열려 있으면 `N명 접속`,
   * 없으면(미연결) 기존 시세 소켓 상태 라벨을 그대로 쓴다.
   */
  count?: number | null
  /** 상단 온라인 스택에 겹쳐 보여 줄 접속자 프로필 사진(최대 3장). */
  avatars?: (string | null)[]
  /** 넘기면 접속자 목록을 여는 버튼이 된다. 없으면 지금처럼 표시 전용. */
  onClick?: () => void
}

export function LiveBadge({ status, count = null, avatars = [], onClick }: LiveBadgeProps) {
  const online = status === 'open' && typeof count === 'number'
  const label = online ? `${count}명 접속` : LABEL[status]
  const stack = online ? avatars.filter((url): url is string => !!url).slice(0, 3) : []
  const body = (
    <>
      {stack.length > 0 ? (
        <span className="online-stack" aria-hidden="true">
          {stack.map((url, index) => (
            <img key={`${url.slice(0, 24)}-${index}`} src={url} alt="" draggable={false} />
          ))}
        </span>
      ) : null}
      <span className={cn('live-dot', !online && 'live-dot--off')} aria-hidden="true" />
      <span className="live-label">{label}</span>
    </>
  )

  // 누를 수 있는 배지는 버튼이다 — 키보드·스크린리더에서도 목록이 열린다.
  if (onClick) {
    return (
      <button
        type="button"
        className={cn('live', 'online-btn', `live--${status}`, 'live--action')}
        onClick={onClick}
        aria-label={`${label} — 접속자 목록 보기`}
        aria-haspopup="dialog"
      >
        {body}
      </button>
    )
  }

  return (
    <span className={cn('live', `live--${status}`)} role="status" aria-label={label}>
      {body}
    </span>
  )
}
