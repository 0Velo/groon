import { useEffect, useId, useState } from 'react'
import { ChevronRight, ExternalLink, User } from 'lucide-react'
import pkg from '../../package.json'
import type { Session } from '../lib/auth'
import { haptic, tone } from '../lib/feedback'
import { isTopLayer, popLayer, pushLayer } from '../lib/layers'
import type { Settings } from '../lib/settings'
import { isSupabaseConfigured } from '../lib/supabase'
import { MAX_VISIBLE_TIMEFRAMES, MIN_VISIBLE_TIMEFRAMES, TIMEFRAMES } from '../lib/symbols'
import type { TimeframeKey } from '../lib/types'
import { AdminBadge } from './AdminBadge'
import { Avatar } from './Avatar'
import { Toggle } from './Toggle'

const DISCORD_URL = 'https://discord.gg/bitback'
const ALPHAX_URL = 'https://www.alphax.com/partner/A97KvA'
const APP_VERSION = `v${pkg.version} (Mono Black)`

type ToggleKey = 'showEma' | 'showRsi' | 'showLevels' | 'haptics' | 'sound' | 'followingOnly'

interface SettingsScreenProps {
  variant: 'pane' | 'sheet'
  hidden?: boolean
  session: Session | null
  photo: string | null
  settings: Settings
  onUpdate: (patch: Partial<Settings>) => void
  onOpenAuth: () => void
  onSignOut: () => void
  onEditProfile: () => void
  onClearFeed: () => void
  onTogglePush: (on: boolean) => void
  /** How many people I follow (the feed filter uses the same list). */
  followingCount?: number
  /** Admin only: show the admin panel entry. */
  isAdmin?: boolean
  onOpenAdmin?: () => void
  onOpenProfile?: () => void
}

export function SettingsScreen({
  variant,
  hidden,
  session,
  photo,
  settings,
  onUpdate,
  onOpenAuth,
  onSignOut,
  onEditProfile,
  onClearFeed,
  onTogglePush,
  followingCount = 0,
  isAdmin = false,
  onOpenAdmin,
  onOpenProfile,
}: SettingsScreenProps) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const confirmId = useId()

  useEffect(() => {
    if (!confirmOpen) return
    pushLayer(confirmId)
    return () => popLayer(confirmId)
  }, [confirmOpen, confirmId])

  useEffect(() => {
    if (!confirmOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTopLayer(confirmId)) setConfirmOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [confirmOpen, confirmId])

  const toggle = (key: ToggleKey, value: boolean) => {
    onUpdate({ [key]: value } as Partial<Settings>)
    if (key === 'haptics' ? value : settings.haptics) haptic()
    if (settings.sound) tone(value ? 'on' : 'off')
  }

  const toggleVisibleTimeframe = (key: TimeframeKey) => {
    const current = settings.visibleTimeframes
    const next = current.includes(key)
      ? current.filter((item) => item !== key)
      : TIMEFRAMES.map((item) => item.key).filter((item) => item === key || current.includes(item))
    if (next.length < MIN_VISIBLE_TIMEFRAMES || next.length > MAX_VISIBLE_TIMEFRAMES) return
    onUpdate({
      visibleTimeframes: next,
      timeframe: next.includes(settings.timeframe) ? settings.timeframe : next[0],
    })
    if (settings.haptics) haptic()
    if (settings.sound) tone('tap')
  }

  const changeTimeframe = (timeframe: TimeframeKey) => {
    onUpdate({ timeframe })
    if (settings.haptics) haptic()
    if (settings.sound) tone('tap')
  }

  return (
    <section
      className={
        variant === 'pane'
          ? `pane settings-pane${hidden ? ' is-hidden' : ''}`
          : 'settings-sheet'
      }
      aria-hidden={variant === 'pane' && hidden ? true : undefined}
    >
      {variant === 'pane' ? (
        <header className="settings-head">
          <h1 className="settings-title">설정</h1>
        </header>
      ) : null}

      <div className="settings-scroll">
        <div className="settings-account">
          {session ? (
            <button type="button" className="account-photo" onClick={onEditProfile} aria-label="프로필 사진 변경">
              <Avatar name={session.nickname} size={52} mine photo={photo} />
            </button>
          ) : (
            <span className="account-avatar" aria-hidden="true">
              <User size={24} strokeWidth={1.8} />
            </span>
          )}
          <div className="account-text">
            <p className="account-name">
              {session ? session.nickname : '로그인하지 않았습니다'}
              {session && isAdmin ? <AdminBadge variant="operator" /> : null}
            </p>
            <p className="account-mail">{session ? session.email || (session.discordUsername ? `@${session.discordUsername}` : '디스코드 로그인') : '디스코드로 로그인하면 닉네임과 설정이 이 기기에 남습니다'}</p>
          </div>
          {session && !isAdmin ? <span className="account-badge">로그인됨</span> : null}
        </div>

        <div className="settings-group settings-group--account">
          {session ? (
            <>
              {onOpenProfile ? <SettingsRow label="내 프로필 보기" chevron onClick={onOpenProfile} /> : null}
              <SettingsRow label="프로필 수정" chevron onClick={onEditProfile} />
              {isAdmin && onOpenAdmin ? (
                <SettingsRow label="어드민 패널 (회원·피드 전체)" chevron emphasis onClick={onOpenAdmin} />
              ) : null}
              <SettingsRow label="로그아웃" chevron onClick={onSignOut} />
            </>
          ) : (
            <SettingsRow label="로그인 / 회원가입" chevron emphasis onClick={onOpenAuth} />
          )}
        </div>

        <SettingsSection title="화면 및 차트">
          <div className="settings-row settings-row--stack">
            <span className="settings-row-text">
              <span className="settings-row-label">차트에 보일 타임프레임 선택</span>
              <span className="settings-row-hint">
                1분봉~월봉 중 차트 바에 보일 것만 골라요 · {settings.visibleTimeframes.length}개 선택됨 ({MIN_VISIBLE_TIMEFRAMES}~
                {MAX_VISIBLE_TIMEFRAMES}개)
              </span>
            </span>
            <div className="tf-toggle-grid" role="group" aria-label="표시할 타임프레임">
              {TIMEFRAMES.map((item) => {
                const on = settings.visibleTimeframes.includes(item.key)
                const locked =
                  (on && settings.visibleTimeframes.length <= MIN_VISIBLE_TIMEFRAMES) ||
                  (!on && settings.visibleTimeframes.length >= MAX_VISIBLE_TIMEFRAMES)
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={on ? 'tf-toggle is-on' : 'tf-toggle'}
                    aria-pressed={on}
                    disabled={locked}
                    onClick={() => toggleVisibleTimeframe(item.key)}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="settings-row settings-row--stack">
            <span className="settings-row-label">기본 타임프레임</span>
            <div className="tf-toggle-grid" role="group" aria-label="기본 타임프레임">
              {TIMEFRAMES.filter((item) => settings.visibleTimeframes.includes(item.key)).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={settings.timeframe === item.key ? 'tf-toggle is-on' : 'tf-toggle'}
                  aria-pressed={settings.timeframe === item.key}
                  onClick={() => changeTimeframe(item.key)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <ToggleRow
            label="EMA 20 · 200"
            hint="차트에 이동평균선 표시"
            checked={settings.showEma}
            onChange={(value) => toggle('showEma', value)}
          />
          <ToggleRow
            label="RSI 14"
            hint="과매수·과매도 아래 패널"
            checked={settings.showRsi}
            onChange={(value) => toggle('showRsi', value)}
          />
          <ToggleRow
            label="24시간 지지·저항"
            hint="고점·저점 점선 표시"
            checked={settings.showLevels}
            onChange={(value) => toggle('showLevels', value)}
          />
          <ToggleRow
            label="햅틱 피드백"
            hint="탭할 때 짧은 진동"
            checked={settings.haptics}
            onChange={(value) => toggle('haptics', value)}
          />
          <ToggleRow
            label="사운드 피드백"
            hint="스위치 조작음"
            checked={settings.sound}
            onChange={(value) => toggle('sound', value)}
          />
        </SettingsSection>

        <SettingsSection title="커뮤니티 및 알림">
          <ToggleRow
            label="타점 알림 받기"
            hint="새 타점이 올라오면 알림"
            checked={settings.signalPush}
            onChange={onTogglePush}
          />
          <ToggleRow
            label="팔로우한 트레이더만"
            hint={`${followingCount}명 팔로우 중 · 피드에서 팔로우한 글만 보기`}
            checked={settings.followingOnly}
            onChange={(value) => toggle('followingOnly', value)}
          />
        </SettingsSection>

        <SettingsSection title="BITBACK">
          <a className="settings-row settings-row--link" href={DISCORD_URL} target="_blank" rel="noopener noreferrer">
            <span className="settings-row-text">
              <span className="settings-row-label">BITBACK 디스코드</span>
              <span className="settings-row-hint">커뮤니티 참여하기</span>
            </span>
            <ExternalLink size={16} strokeWidth={1.8} className="settings-row-chev" aria-hidden="true" />
          </a>
          <a className="settings-row settings-row--link" href={ALPHAX_URL} target="_blank" rel="noopener noreferrer">
            <span className="settings-row-text">
              <span className="settings-row-label">AlphaX 가입</span>
              <span className="settings-row-hint">비트백 파트너 링크</span>
            </span>
            <ExternalLink size={16} strokeWidth={1.8} className="settings-row-chev" aria-hidden="true" />
          </a>
        </SettingsSection>

        <SettingsSection title="앱 정보">
          <div className="settings-row">
            <span className="settings-row-label">버전</span>
            <span className="settings-row-value num">{APP_VERSION}</span>
          </div>
          <button type="button" className="settings-row settings-row--link" onClick={() => setConfirmOpen(true)}>
            <span className="settings-row-label settings-row-label--danger">캐시 데이터 삭제</span>
          </button>
        </SettingsSection>

        <p className="settings-foot">
          차트메이트 · OKX 무기한 시세 · {isSupabaseConfigured ? '실시간 동기화' : '이 기기에만 저장됨'}
        </p>
      </div>

      {confirmOpen ? (
        <div className="confirm-root">
          <div className="confirm-backdrop" onClick={() => setConfirmOpen(false)} aria-hidden="true" />
          <div className="confirm-card" role="alertdialog" aria-modal="true" aria-label="캐시 데이터 삭제">
            <h3 className="confirm-title">캐시 데이터 삭제</h3>
            <p className="confirm-text">
              이 기기에 저장된 피드 기록을 지우고 처음 상태로 되돌립니다. 계정과 설정은 그대로 남습니다.
            </p>
            <div className="confirm-actions">
              <button type="button" className="confirm-btn" onClick={() => setConfirmOpen(false)}>
                취소
              </button>
              <button
                type="button"
                className="confirm-btn confirm-btn--danger"
                onClick={() => {
                  setConfirmOpen(false)
                  onClearFeed()
                }}
              >
                삭제
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  )
}

function SettingsSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="settings-section">
      <h2 className="settings-section-title">{title}</h2>
      <div className="settings-group">{children}</div>
    </div>
  )
}

interface SettingsRowProps {
  label: string
  chevron?: boolean
  emphasis?: boolean
  onClick: () => void
}

function SettingsRow({ label, chevron, emphasis, onClick }: SettingsRowProps) {
  return (
    <button type="button" className="settings-row settings-row--link" onClick={onClick}>
      <span className={emphasis ? 'settings-row-label settings-row-label--emphasis' : 'settings-row-label'}>
        {label}
      </span>
      {chevron ? <ChevronRight size={17} strokeWidth={2} className="settings-row-chev" aria-hidden="true" /> : null}
    </button>
  )
}

interface ToggleRowProps {
  label: string
  hint?: string
  checked: boolean
  onChange: (value: boolean) => void
}

function ToggleRow({ label, hint, checked, onChange }: ToggleRowProps) {
  return (
    <div className="settings-row">
      <span className="settings-row-text">
        <span className="settings-row-label">{label}</span>
        {hint ? <span className="settings-row-hint">{hint}</span> : null}
      </span>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  )
}
