import { User } from 'lucide-react'
import type { SocketStatus } from '../lib/types'
import { cn } from '../lib/format'
import { useI18n } from '../lib/i18n'

/* v0.16.7 — 상태 라벨은 i18n 키로 둔다. */
const LABEL_KEY: Record<SocketStatus, string> = {
  open: 'live.open',
  connecting: 'live.connecting',
  offline: 'live.offline',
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
  /** 접속자 명단 — 사진이 없는 접속자도 이니셜 원으로 겹쳐 보여 준다. */
  members?: { nickname: string; avatarUrl: string | null }[]
  /** 넘기면 접속자 목록을 여는 버튼이 된다. 없으면 지금처럼 표시 전용. */
  onClick?: () => void
}

export function LiveBadge({ status, count = null, avatars = [], members, onClick }: LiveBadgeProps) {
  const { t } = useI18n()
  const online = status === 'open' && typeof count === 'number'
  const label = online ? t('live.online', { count: count ?? 0 }) : t(LABEL_KEY[status])
  const source = members && members.length
    ? members.slice(0, 3)
    : avatars.map((url) => ({ nickname: '', avatarUrl: url })).slice(0, 3)
  // 게스트처럼 프로필이 없는 접속자만 있으면 인원수만큼(최대 3개) 기본 원을 그린다.
  const placeholders = source.length === 0 && online ? Math.min(Math.max(count ?? 0, 0), 3) : 0
  const stack = online ? source : []
  const body = (
    <>
      {stack.length > 0 || placeholders > 0 ? (
        <span className="online-stack" aria-hidden="true">
          {stack.map((member, index) =>
            member.avatarUrl ? (
              <img key={`${member.avatarUrl.slice(0, 24)}-${index}`} src={member.avatarUrl} alt="" draggable={false} />
            ) : (
              <span key={`fallback-${index}`} className="online-stack-fallback">
                {member.nickname ? member.nickname.slice(0, 1) : <User size={12} strokeWidth={2.1} />}
              </span>
            ),
          )}
          {Array.from({ length: placeholders }).map((_, index) => (
            <span key={`guest-${index}`} className="online-stack-fallback">
              <User size={12} strokeWidth={2.1} />
            </span>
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
        aria-label={t('live.aria', { label })}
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
