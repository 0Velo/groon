import settingsIcon from '../assets/icons/settings.png'
import { Gift } from 'lucide-react'
import type { SocketStatus } from '../lib/types'
import type { PresenceState } from '../hooks/usePresence'
import { LiveBadge } from './LiveBadge'
import { useI18n } from '../lib/i18n'

interface TopBarProps {
  presence: PresenceState
  status: SocketStatus
  authed: boolean
  desktop: boolean
  onOpenRanking: () => void
  onOpenOnline?: () => void
  onLogin: () => void
  onSettings?: () => void
  onPredict?: () => void
  /** v0.18.2 — 피드 헤더의 작은 Gift 아이콘 (진행 중인 이벤트 시트). */
  onOpenEvents?: () => void
  /** v0.17.0 — 지갑·설정처럼 헤더 가운데에 화면 이름을 두는 탭. */
  title?: string
}

/**
 * 모든 탭이 공유하는 상단 헤더 — 워드마크 · 랭킹 · 접속자 아바타 스택 · 로그인.
 * 로그인 중에는 접속자 스택이 이미 내 프사를 함께 보여 주므로 우측 끝에
 * 같은 프사를 한 번 더 두지 않는다(로그아웃 상태에서만 로그인 버튼).
 */
export function TopBar({
  presence,
  status,
  authed,
  desktop,
  onOpenRanking,
  onOpenOnline,
  onLogin,
  onSettings,
  onPredict,
  onOpenEvents,
  title,
}: TopBarProps) {
  const { t } = useI18n()
  return (
    <div className="toprow">
      <h1 className="brand">
        <svg className="brand-mark" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 21v-8.2" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
          <path d="M12 12.8C12 8.6 8.9 6.4 4.6 6.4c0 4.2 3.1 6.4 7.4 6.4Z" fill="currentColor" />
          <path d="M12 12.8c0-4.2 3.1-6.4 7.4-6.4 0 4.2-3.1 6.4-7.4 6.4Z" fill="currentColor" />
        </svg>
        <span className="brand-text">Groon</span>
      </h1>
      {title ? <span className="topbar-title">{title}</span> : null}
      <div className="top-right">
        {onOpenEvents ? (
          <button
            type="button"
            className="icon-btn top-events-btn"
            data-feed-events-icon
            onClick={onOpenEvents}
            aria-label={t('events.openAria')}
          >
            <Gift size={18} strokeWidth={1.6} aria-hidden="true" />
          </button>
        ) : null}
        {desktop && onPredict ? (
          <button type="button" className="top-pill" onClick={onPredict} aria-label={t('topbar.predict')}>
            {t('topbar.predict')}
          </button>
        ) : null}
        <button type="button" className="top-pill" onClick={onOpenRanking} aria-label={t('topbar.rankAria')}>
          {t('topbar.rank')}
        </button>
        <LiveBadge
          status={presence.status ?? status}
          count={presence.count}
          members={presence.users}
          onClick={presence.status === 'open' && presence.count !== null ? onOpenOnline : undefined}
        />
        {desktop && onSettings ? (
          <button type="button" className="icon-btn" onClick={onSettings} aria-label={t('topbar.settingsAria')}>
            <img className="icon-btn-icon" src={settingsIcon} alt="" aria-hidden="true" width={20} height={20} draggable={false} />
          </button>
        ) : null}
        {!authed ? (
          <button type="button" className="login-pill" onClick={onLogin}>
            {t('topbar.login')}
          </button>
        ) : null}
      </div>
    </div>
  )
}
