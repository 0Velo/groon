import settingsIcon from '../assets/icons/settings.png'
import type { SocketStatus } from '../lib/types'
import type { PresenceState } from '../hooks/usePresence'
import { Avatar } from './Avatar'
import { LiveBadge } from './LiveBadge'

interface TopBarProps {
  presence: PresenceState
  status: SocketStatus
  authed: boolean
  photo: string | null
  name: string
  isAdmin?: boolean
  desktop: boolean
  onOpenRanking: () => void
  onOpenOnline?: () => void
  onLogin: () => void
  onOpenProfile: () => void
  onSettings?: () => void
  onPredict?: () => void
}

/** 모든 탭이 공유하는 상단 헤더 — 워드마크 · 랭킹 · 접속자 아바타 스택 · 계정/로그인. */
export function TopBar({
  presence,
  status,
  authed,
  photo,
  name,
  desktop,
  onOpenRanking,
  onOpenOnline,
  onLogin,
  onOpenProfile,
  onSettings,
  onPredict,
}: TopBarProps) {
  return (
    <div className="toprow">
      <h1 className="brand">Groon</h1>
      <div className="top-right">
        {desktop && onPredict ? (
          <button type="button" className="top-pill" onClick={onPredict} aria-label="예측">
            예측
          </button>
        ) : null}
        <button type="button" className="top-pill" onClick={onOpenRanking} aria-label="오늘의 랭킹 보기">
          랭킹
        </button>
        <LiveBadge
          status={presence.status ?? status}
          count={presence.count}
          members={presence.users}
          onClick={presence.status === 'open' && presence.count !== null ? onOpenOnline : undefined}
        />
        {desktop && onSettings ? (
          <button type="button" className="icon-btn" onClick={onSettings} aria-label="설정">
            <img className="icon-btn-icon" src={settingsIcon} alt="" aria-hidden="true" width={20} height={20} draggable={false} />
          </button>
        ) : null}
        {authed ? (
          <button type="button" className="avatar-btn" onClick={onOpenProfile} aria-label="내 프로필">
            <Avatar name={name} size={30} mine photo={photo} />
          </button>
        ) : (
          <button type="button" className="login-pill" onClick={onLogin}>
            로그인
          </button>
        )}
      </div>
    </div>
  )
}
