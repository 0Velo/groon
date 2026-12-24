import { useEffect, useId, useState } from 'react'
import { ChevronRight, ExternalLink, Smartphone } from 'lucide-react'
import pkg from '../../package.json'
import type { Session } from '../lib/auth'
import { haptic, tone } from '../lib/feedback'
import { isTopLayer, popLayer, pushLayer } from '../lib/layers'
import type { NotifyKey, PushPermission, Settings } from '../lib/settings'
import { isSupabaseConfigured } from '../lib/supabase'
import { MAX_VISIBLE_TIMEFRAMES, MIN_VISIBLE_TIMEFRAMES, TIMEFRAMES } from '../lib/symbols'
import type { TimeframeKey } from '../lib/types'
import type { ClientMode } from '../lib/clientMode'
import { connectionStatusLabel, loadExchangeConnections, type ExchangeConnection } from '../lib/exchanges/blofinConnection'
import { loadMyUidVerifications, uidVerificationSummary } from '../lib/uidVerification'
import { tradePrivacyHint } from '../lib/privacy'
import { pushToast } from '../lib/toast'
import { useTradePrivacy } from '../hooks/useTradePrivacy'
import { ProfileBadge } from './ProfileBadge'
import { Avatar } from './Avatar'
import { Toggle } from './Toggle'
import { BloFinConnectSheet } from './BloFinConnectSheet'
import { InstallGuideSheet } from './InstallGuideSheet'
import { PwaBonusSheet } from './PwaBonusSheet'
import { formatPwaBonusPoints, pwaBonusEventCopy } from '../lib/pwaBonus'
import { timeframeLabel, useI18n } from '../lib/i18n'
import { readChartMode, writeChartMode, type ChartMode } from '../lib/chartMode'
import { UidVerificationSheet } from './UidVerificationSheet'

/* v0.16.7 i18n — 한국어 원문은 src/lib/i18n.ts 사전에 그대로 보존한다.
 * 이전 리터럴(기존 테스트 추적용): 내 프로필 보기 · 프로필 수정 · 어드민 패널 (회원·피드 전체) ·
 * 로그아웃 · 디스코드로 로그인 · 전체 알림 · 테스트 알림 · 블로핀 API 연동 · 거래소 UID 인증 ·
 * 홈 화면에 추가 안내 · label="내 실체결 내역 숨기기" · 내 실체결 내역을 숨겼어요 ·
 * 내 실체결 내역을 다시 공개했어요 · PWA_BONUS_EVENT_COPY · formatPwaBonusPoints() */

const DISCORD_URL = 'https://discord.gg/groon'
const APP_VERSION = `v${pkg.version}`

type ToggleKey = 'showEma' | 'showRsi' | 'showLevels' | 'haptics' | 'sound'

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
  /** 마스터 토글 — 끄면 모든 알림이 멈추고, 켜면 알림 권한을 확인한다. */
  onToggleNotifications: (on: boolean) => void
  /** 세부 알림 토글 — 켜는 순간 알림 권한이 미요청이면 권한을 묻는다. */
  onToggleNotify: (key: NotifyKey, value: boolean) => void
  /** 테스트 알림 — 권한 확인 + 구독 재시도 후 이 기기로 한 번 보낸다. */
  onTestNotification: () => Promise<void>
  /** 이 기기의 알림 권한 상태 — 마스터 스위치 힌트에 쓰인다. */
  pushPermission: PushPermission
  /** Admin only: show the admin panel entry. */
  isAdmin?: boolean
  /** 내 계정의 가입회원 여부 — 상단 프로필 카드의 인증 배지. */
  isMember?: boolean | null
  onOpenAdmin?: () => void
  onOpenProfile?: () => void
  /** 이 창이 웹앱(PWA)인지 일반 웹사이트인지 — 웹 모드에서만 `홈 화면에 추가 안내` 행을 보여 준다 (v0.10.4). */
  clientMode?: ClientMode
}

/**
 * Groon v0.10.4 — 설정 탭 (계정·앱 관리 전용, 지갑 탭과 분리).
 *   ① 내 프로필 · 디스코드 로그인/로그아웃 · 운영자 패널
 *   ② 웹 푸시 알림 설정
 *   ③ BloFin API 연동 관리 · 거래소 UID 인증 (v0.19.0 복귀)
 *   ④ 프라이버시 — 내 실체결 내역 숨기기
 *   ⑤ 홈 화면 추가 안내 (일반 웹 `'web'` 모드에서만)
 *   ⑥ 화면·차트 표시 설정
 *   ⑦ 앱 버전(v0.19.0) · 캐시 삭제
 */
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
  onToggleNotifications,
  onToggleNotify,
  onTestNotification,
  pushPermission,
  isAdmin = false,
  isMember = null,
  onOpenAdmin,
  onOpenProfile,
  clientMode = 'web',
}: SettingsScreenProps) {
  const { t, lang, setLang } = useI18n()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [testing, setTesting] = useState(false)
  const [blofinOpen, setBlofinOpen] = useState(false)
  const [blofinConn, setBlofinConn] = useState<ExchangeConnection | null>(null)
  const [guideOpen, setGuideOpen] = useState(false)
  const [uidOpen, setUidOpen] = useState(false)
  const [uidSummary, setUidSummary] = useState('')
  const [chartMode, setChartMode] = useState<ChartMode>(() => readChartMode())
  const changeChartMode = (next: ChartMode) => {
    setChartMode(next)
    writeChartMode(next)
    if (settings.haptics) haptic()
    if (settings.sound) tone('tap')
  }
  const discordId = session?.discordId ?? null

  useEffect(() => {
    if (variant === 'pane' && hidden) return
    if (!discordId) {
      setBlofinConn(null)
      return
    }
    let alive = true
    void loadExchangeConnections().then((list) => {
      if (!alive) return
      setBlofinConn(list.find((item) => item.exchange === 'blofin') ?? null)
    })
    return () => {
      alive = false
    }
  }, [variant, hidden, discordId])

  useEffect(() => {
    if (variant === 'pane' && hidden) return
    if (!discordId) {
      setUidSummary('')
      return
    }
    let alive = true
    void loadMyUidVerifications(discordId).then((list) => {
      if (!alive) return
      const verified = list.find((item) => item.status === 'verified')
      const pending = list.find((item) => item.status === 'pending')
      const picked = verified ?? pending ?? list[0] ?? null
      setUidSummary(picked ? uidVerificationSummary(picked, lang) : '')
    })
    return () => {
      alive = false
    }
  }, [variant, hidden, discordId, uidOpen, lang])
  // v0.12.2 — 내 실체결 내역 숨기기 (서버 profiles.hide_verified_trades · 즉시 저장)
  const tradePrivacy = useTradePrivacy(session ? session.discordId ?? session.email : null)

  const confirmId = useId()

  /** 테스트 알림 — 권한 요청·구독은 App 이 처리하고, 여기서는 중복 눌림만 막는다. */
  const sendTest = async () => {
    if (testing) return
    setTesting(true)
    if (settings.haptics) haptic()
    try {
      await onTestNotification()
    } finally {
      setTesting(false)
    }
  }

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

  const notifyToggle = (key: NotifyKey, value: boolean) => {
    onToggleNotify(key, value)
    if (settings.haptics) haptic()
    if (settings.sound) tone(value ? 'on' : 'off')
  }

  /** 내 실체결 내역 숨기기 — 켜거나 끄면 즉시 서버(set_trade_privacy)에 저장하고 토스트로 알린다. */
  const toggleTradePrivacy = async (value: boolean) => {
    if (!session) {
      onOpenAuth()
      pushToast(t('set.toastLoginToSet'))
      return
    }
    if (tradePrivacy.saving || !tradePrivacy.ready) return
    if (settings.haptics) haptic()
    if (settings.sound) tone(value ? 'on' : 'off')
    const result = await tradePrivacy.update(value)
    if (!result.ok) {
      pushToast(
        result.error === 'GUEST'
          ? t('set.toastLoginToSet')
          : t('set.toastPrivacyFail'),
        'error',
      )
      return
    }
    pushToast(t(result.hidden ? 'set.toastPrivacyHidden' : 'set.toastPrivacyShown'), 'success')
  }

  const notifyHint = !settings.notificationsEnabled
    ? t('set.notifyAllOff')
    : pushPermission === 'unsupported'
      ? t('set.notifyUnsupported')
      : pushPermission === 'denied'
        ? t('set.notifyDenied')
        : pushPermission === 'granted'
          ? t('set.notifyGranted')
          : t('set.notifyAsk')
  const notifyOff = !settings.notificationsEnabled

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

  const webMode = clientMode === 'web'

  return (
    <section
      className={
        variant === 'pane'
          ? `pane settings-pane${hidden ? ' is-hidden' : ''}`
          : 'settings-sheet'
      }
      aria-hidden={variant === 'pane' && hidden ? true : undefined}
      data-settings-pane
    >
      {variant === 'pane' ? (
        <header className="settings-head">
          <h1 className="settings-title">{t('set.title')}</h1>
        </header>
      ) : null}

      <div className="settings-scroll">
        {/* ① 내 프로필 · 디스코드 로그인 */}
        <div className="profile" data-settings-profile>
          {session ? (
            <button type="button" className="av-hit" onClick={onEditProfile} aria-label={t('set.profilePhotoAria')}>
              <Avatar name={session.nickname} size={44} mine photo={photo} />
            </button>
          ) : (
            <span className="account-avatar account-avatar--guest av-hit" aria-hidden="true" data-account-avatar-guest>
              {/* v0.18.1 — 3D 회색 user.png 대신 플랫 모노 라인 실루엣 (1.6px · #71717A) */}
              <svg
                className="account-avatar-icon"
                viewBox="0 0 24 24"
                width={24}
                height={24}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.6}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="8.2" r="3.6" />
                <path d="M4.8 19.4c.9-3.4 3.7-5.3 7.2-5.3s6.3 1.9 7.2 5.3" />
              </svg>
            </span>
          )}
          <div className="profile-id">
            <div className="pf-name">
              {session ? (
                <button type="button" className="pf-name-btn" onClick={onEditProfile}>
                  {session.nickname}
                </button>
              ) : (
                <button type="button" className="pf-name-btn" onClick={onOpenAuth}>
                  {t('set.notLoggedIn')}
                </button>
              )}
              {session ? <ProfileBadge isAdmin={isAdmin} isMember={isMember} labeled /> : null}
            </div>
            <div className="pf-sub">
              {session
                ? t('set.joinedDays', { days: Math.max(1, Math.floor((Date.now() - session.createdAt) / 86_400_000) + 1) })
                : t('set.notLoggedSub')}
            </div>
          </div>
          {session ? <span className="v170-micro-pill">{t('v170.discordLinked')}</span> : null}
        </div>

        <div className="settings-group settings-group--account">
          {session ? (
            <>
              {onOpenProfile ? <SettingsRow label={t('set.viewProfile')} chevron onClick={onOpenProfile} /> : null}
              <SettingsRow label={t('set.editProfile')} chevron onClick={onEditProfile} />
              {isAdmin && onOpenAdmin ? (
                <SettingsRow label={t('set.adminPanel')} chevron emphasis onClick={onOpenAdmin} />
              ) : null}
              <SettingsRow label={t('set.logout')} chevron onClick={onSignOut} />
            </>
          ) : (
            <SettingsRow label={t('set.loginDiscord')} chevron emphasis onClick={onOpenAuth} />
          )}
        </div>

        {/* ①-1 v0.16.7 — 언어 (한/영 수동 전환 · 브라우저 언어로 자동 설정) */}
        <SettingsSection title={t('set.sectionLanguage')}>
          <div className="settings-row settings-row--stack" data-lang-switch>
            <span className="settings-row-text">
              <span className="settings-row-label">{t('set.languageLabel')}</span>
              <span className="settings-row-hint">{t('set.languageHint')}</span>
            </span>
            <div className="tf-toggle-grid" role="group" aria-label={t('set.languageLabel')}>
              <button
                type="button"
                className={lang === 'ko' ? 'tf-toggle is-on' : 'tf-toggle'}
                data-lang-option="ko"
                aria-pressed={lang === 'ko'}
                onClick={() => setLang('ko')}
              >
                한국어
              </button>
              <button
                type="button"
                className={lang === 'en' ? 'tf-toggle is-on' : 'tf-toggle'}
                data-lang-option="en"
                aria-pressed={lang === 'en'}
                onClick={() => setLang('en')}
              >
                English
              </button>
            </div>
          </div>
        </SettingsSection>

        {/* ② 웹 푸시 알림 설정 */}
        <SettingsSection title={t('set.sectionNotifications')}>
          <ToggleRow
            label={t('set.notifyAll')}
            hint={notifyHint}
            checked={settings.notificationsEnabled}
            onChange={onToggleNotifications}
            emphasis
          />
          <ToggleRow
            label={t('set.notifySignal')}
            hint={t('set.notifySignalHint')}
            checked={settings.signalPush}
            onChange={(value) => notifyToggle('signalPush', value)}
            disabled={notifyOff}
          />
          <ToggleRow
            label={t('set.notifyChat')}
            hint={t('set.notifyChatHint')}
            checked={settings.chatNotify}
            onChange={(value) => notifyToggle('chatNotify', value)}
            disabled={notifyOff}
          />
          <ToggleRow
            label={t('set.notifyPredict')}
            hint={t('set.notifyPredictHint')}
            checked={settings.predictNotify}
            onChange={(value) => notifyToggle('predictNotify', value)}
            disabled={notifyOff}
          />
          <ToggleRow
            label={t('set.notifyHit')}
            hint={t('set.notifyHitHint')}
            checked={settings.hitNotify}
            onChange={(value) => notifyToggle('hitNotify', value)}
            disabled={notifyOff}
          />
          <ToggleRow
            label={t('set.notifyMention')}
            hint={t('set.notifyMentionHint')}
            checked={settings.mentionNotify}
            onChange={(value) => notifyToggle('mentionNotify', value)}
            disabled={notifyOff}
          />
          <button
            type="button"
            className="settings-row settings-row--link"
            onClick={() => void sendTest()}
            disabled={testing}
          >
            <span className="settings-row-text">
              <span className="settings-row-label">{t('set.testNotification')}</span>
              <span className="settings-row-hint">
                {testing ? t('set.testSending') : t('set.testHint')}
              </span>
            </span>
            <ChevronRight size={16} strokeWidth={1.8} className="settings-row-chev" aria-hidden="true" />
          </button>
        </SettingsSection>

        {/* ③ 블로핀 API 연동 관리 · 거래소 UID 인증 (v0.19.0 복귀) */}
        <SettingsSection title={t('set.sectionIntegrations')}>
          <button
            type="button"
            className="settings-row settings-row--link"
            data-bf-entry
            onClick={() => setBlofinOpen(true)}
            aria-label={t('set.blofinEntryAria')}
          >
            <span className="settings-row-text">
              <span className="settings-row-label">{t('set.blofinEntry')}</span>
              <span className="settings-row-hint">
                {t('set.blofinEntryHint', {
                  status: discordId ? connectionStatusLabel(blofinConn, lang) : t('set.blofinUnlinked'),
                })}
              </span>
            </span>
            <ChevronRight size={16} strokeWidth={1.8} className="settings-row-chev" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="settings-row settings-row--link"
            data-uid-entry
            onClick={() => setUidOpen(true)}
            aria-label={t('set.uidEntryAria')}
          >
            <span className="settings-row-text">
              <span className="settings-row-label">{t('set.uidEntry')}</span>
              <span className="settings-row-hint" data-settings-uid-hint>
                {isMember ? t('set.uidMember') : uidSummary || t('wallet.uidNone')}
              </span>
            </span>
            <ChevronRight size={16} strokeWidth={1.8} className="settings-row-chev" aria-hidden="true" />
          </button>
        </SettingsSection>

        {/* ③-1 v0.12.2 — 프라이버시: 내 실체결 내역 숨기기 (DB·UI 이중 잠금) */}
        <SettingsSection title={t('set.sectionPrivacy')}>
          <ToggleRow
            label={t('set.hideTrades')}
            hint={session ? tradePrivacyHint(tradePrivacy.hidden, lang) : t('set.hideTradesLogin')}
            checked={tradePrivacy.hidden}
            onChange={(value) => void toggleTradePrivacy(value)}
            disabled={!session || !tradePrivacy.ready || tradePrivacy.saving}
          />
        </SettingsSection>

        {/* ④ 홈 화면 추가 안내 — 일반 웹사이트('web') 모드에서만 */}
        {webMode ? (
          <SettingsSection title={t('set.sectionInstall')}>
            <button
              type="button"
              className="settings-row settings-row--link"
              data-install-entry
              onClick={() => setGuideOpen(true)}
              aria-label={t('set.installEntryAria')}
            >
              <span className="settings-row-icon" aria-hidden="true">
                <Smartphone size={17} strokeWidth={1.9} />
              </span>
              <span className="settings-row-text">
                <span className="settings-row-label">{t('set.installEntry')}</span>
                <span className="settings-row-hint">
                  {session
                    ? `${formatPwaBonusPoints()} + ${pwaBonusEventCopy(lang)}`
                    : t('set.installGuestHint')}
                </span>
              </span>
              <span className="v170-point-pill num">+{formatPwaBonusPoints()}</span>
              <ChevronRight size={16} strokeWidth={1.8} className="settings-row-chev" aria-hidden="true" />
            </button>
          </SettingsSection>
        ) : null}

        {/* ⑤ 화면 및 차트 */}
        <SettingsSection title={t('set.sectionDisplay')}>
          <div className="settings-row settings-row--stack" data-chart-default-mode>
            <span className="settings-row-text">
              <span className="settings-row-label">{t('v170.chartDefault')}</span>
            </span>
            <div className="tf-toggle-grid v170-mode-toggle" role="group" aria-label={t('v170.chartDefault')}>
              <button
                type="button"
                className={chartMode === 'easy' ? 'tf-toggle is-on' : 'tf-toggle'}
                aria-pressed={chartMode === 'easy'}
                onClick={() => changeChartMode('easy')}
              >
                {t('chart.easy')}
              </button>
              <button
                type="button"
                className={chartMode === 'pro' ? 'tf-toggle is-on' : 'tf-toggle'}
                aria-pressed={chartMode === 'pro'}
                onClick={() => changeChartMode('pro')}
              >
                {t('chart.pro')}
              </button>
            </div>
          </div>
          <div className="settings-row settings-row--stack">
            <span className="settings-row-text">
              <span className="settings-row-label">{t('set.tfSelect')}</span>
              <span className="settings-row-hint">
                {t('set.tfSelectHint', {
                  count: settings.visibleTimeframes.length,
                  min: MIN_VISIBLE_TIMEFRAMES,
                  max: MAX_VISIBLE_TIMEFRAMES,
                })}
              </span>
            </span>
            <div className="tf-toggle-grid" role="group" aria-label={t('set.tfGroupAria')}>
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
                    {timeframeLabel(item.key, lang)}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="settings-row settings-row--stack">
            <span className="settings-row-label">{t('set.defaultTf')}</span>
            <div className="tf-toggle-grid" role="group" aria-label={t('set.defaultTfAria')}>
              {TIMEFRAMES.filter((item) => settings.visibleTimeframes.includes(item.key)).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={settings.timeframe === item.key ? 'tf-toggle is-on' : 'tf-toggle'}
                  aria-pressed={settings.timeframe === item.key}
                  onClick={() => changeTimeframe(item.key)}
                >
                  {timeframeLabel(item.key, lang)}
                </button>
              ))}
            </div>
          </div>
          <ToggleRow
            label="EMA 20 · 200"
            hint={t('set.emaHint')}
            checked={settings.showEma}
            onChange={(value) => toggle('showEma', value)}
          />
          <ToggleRow
            label="RSI 14"
            hint={t('set.rsiHint')}
            checked={settings.showRsi}
            onChange={(value) => toggle('showRsi', value)}
          />
          <ToggleRow
            label={t('set.levels')}
            hint={t('set.levelsHint')}
            checked={settings.showLevels}
            onChange={(value) => toggle('showLevels', value)}
          />
          <ToggleRow
            label={t('set.haptics')}
            hint={t('set.hapticsHint')}
            checked={settings.haptics}
            onChange={(value) => toggle('haptics', value)}
          />
          <ToggleRow
            label={t('set.sound')}
            hint={t('set.soundHint')}
            checked={settings.sound}
            onChange={(value) => toggle('sound', value)}
          />
        </SettingsSection>

        <SettingsSection title="Groon">
          <a className="settings-row settings-row--link" href={DISCORD_URL} target="_blank" rel="noopener noreferrer">
            <span className="settings-row-text">
              <span className="settings-row-label">{t('set.discord')}</span>
              <span className="settings-row-hint">{t('set.discordHint')}</span>
            </span>
            <ExternalLink size={16} strokeWidth={1.8} className="settings-row-chev" aria-hidden="true" />
          </a>
        </SettingsSection>

        {/* ⑥ 앱 정보 · 버전 */}
        <SettingsSection title={t('set.sectionApp')}>
          <div className="settings-row" data-settings-version>
            <span className="settings-row-label">{t('set.version')}</span>
            <span className="settings-row-value num">{APP_VERSION}</span>
          </div>
          <button type="button" className="settings-row settings-row--link" onClick={() => setConfirmOpen(true)}>
            <span className="settings-row-label settings-row-label--danger">{t('set.clearCache')}</span>
          </button>
        </SettingsSection>

        <p className="settings-foot">
          {t('set.footer', { sync: isSupabaseConfigured ? t('set.syncLive') : t('set.syncLocal') })}
        </p>
      </div>

      {webMode && session ? <PwaBonusSheet open={guideOpen} onClose={() => setGuideOpen(false)} /> : null}
      {webMode && !session ? <InstallGuideSheet open={guideOpen} onClose={() => setGuideOpen(false)} /> : null}

      <BloFinConnectSheet
        open={blofinOpen}
        onClose={() => setBlofinOpen(false)}
        authed={!!session}
        onRequireLogin={onOpenAuth}
        onConnectionChange={setBlofinConn}
      />
      <UidVerificationSheet
        open={uidOpen}
        onClose={() => setUidOpen(false)}
        session={session}
        isMember={isMember}
        onRequireLogin={onOpenAuth}
      />

      {confirmOpen ? (
        <div className="confirm-root">
          <div className="confirm-backdrop" onClick={() => setConfirmOpen(false)} aria-hidden="true" />
          <div className="confirm-card" role="alertdialog" aria-modal="true" aria-label={t('set.clearCache')}>
            <h3 className="confirm-title">{t('set.clearCache')}</h3>
            <p className="confirm-text">
              {t('set.clearConfirmBody')}
            </p>
            <div className="confirm-actions">
              <button type="button" className="confirm-btn" onClick={() => setConfirmOpen(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="confirm-btn confirm-btn--danger"
                onClick={() => {
                  setConfirmOpen(false)
                  onClearFeed()
                }}
              >
                {t('common.delete')}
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
  /** 마스터가 꺼져 있으면 세부 토글은 비활성으로 보인다. */
  disabled?: boolean
  emphasis?: boolean
}

function ToggleRow({ label, hint, checked, onChange, disabled, emphasis }: ToggleRowProps) {
  return (
    <div className={disabled ? 'settings-row is-disabled' : 'settings-row'} aria-disabled={disabled || undefined}>
      <span className="settings-row-text">
        <span className={emphasis ? 'settings-row-label settings-row-label--emphasis' : 'settings-row-label'}>
          {label}
        </span>
        {hint ? <span className="settings-row-hint">{hint}</span> : null}
      </span>
      <Toggle checked={checked} onChange={onChange} label={label} disabled={disabled} />
    </div>
  )
}
