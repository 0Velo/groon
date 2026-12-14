import { useCallback, useEffect, useState } from 'react'
import type { SignalItem, TimeframeKey } from './lib/types'
import type { Session } from './lib/auth'
import { DEFAULT_INST } from './lib/symbols'
import { haptic } from './lib/feedback'
import type { Settings } from './lib/settings'
import { useMarket } from './hooks/useMarket'
import { useAuth } from './hooks/useAuth'
import { useAvatar } from './hooks/useAvatar'
import { useSettings } from './hooks/useSettings'
import { useFeed, type SignalDraft } from './hooks/useFeed'
import { isSupabaseConfigured } from './lib/supabase'
import { useMediaQuery } from './hooks/useUi'
import { AdminPanel } from './components/AdminPanel'
import { AuthSheet } from './components/AuthSheet'
import { ChartScreen } from './components/ChartScreen'
import { FeedScreen } from './components/FeedScreen'
import { ProfileSheet } from './components/ProfileSheet'
import { SettingsScreen } from './components/SettingsScreen'
import { Sheet } from './components/Sheet'
import { SignalSheet } from './components/SignalSheet'
import { TabBar, type Tab } from './components/TabBar'

export default function App() {
  const { prices, status, ensureTicker } = useMarket()
  const feed = useFeed(prices)
  const auth = useAuth()
  const avatar = useAvatar(auth.session?.email ?? null)
  const { settings, update } = useSettings()
  const desktop = useMediaQuery('(min-width: 1024px)')

  const [tab, setTab] = useState<Tab>('chat')
  const [instId, setInstId] = useState(DEFAULT_INST)
  const [timeframe, setTimeframe] = useState<TimeframeKey>(() => settings.timeframe)
  const [activeSignal, setActiveSignal] = useState<SignalItem | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const [adminOpen, setAdminOpen] = useState(false)
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin')
  const [toast, setToast] = useState<string | null>(null)

  // Keep the composer above the on-screen keyboard: track the visual
  // viewport height (100dvh alone does not shrink reliably on iOS Safari).
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const apply = () => {
      document.documentElement.style.setProperty('--vvh', `${viewport.height}px`)
    }
    apply()
    viewport.addEventListener('resize', apply)
    return () => {
      viewport.removeEventListener('resize', apply)
      document.documentElement.style.removeProperty('--vvh')
    }
  }, [])

  // Live PnL for trade cards of any coin in the feed, not just popular ones.
  useEffect(() => {
    for (const item of feed.items) {
      if (item.kind === 'signal') ensureTicker(item.instId)
    }
  }, [feed.items, ensureTicker])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 2200)
    return () => window.clearTimeout(timer)
  }, [toast])

  const notify = useCallback((message: string) => setToast(message), [])

  // Feed insert/load failures surface through the existing toast.
  useEffect(() => {
    const onToast = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail
      if (detail?.message) notify(detail.message)
    }
    window.addEventListener('tcapp:toast', onToast)
    return () => window.removeEventListener('tcapp:toast', onToast)
  }, [notify])

  // Server mode: feed author must equal the account nickname (RLS).
  const sessionNickname = auth.session?.nickname
  useEffect(() => {
    if (sessionNickname && sessionNickname !== feed.name) feed.rename(sessionNickname)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionNickname])

  const openSettings = useCallback(() => {
    if (desktop) setSettingsOpen(true)
    else setTab('settings')
  }, [desktop])

  const openAuth = useCallback((mode: 'signin' | 'signup') => {
    setAuthMode(mode)
    setAuthOpen(true)
  }, [])

  const changeTab = useCallback(
    (next: Tab) => {
      setTab(next)
      if (settings.haptics) haptic()
    },
    [settings.haptics],
  )

  const changeSettings = useCallback(
    (patch: Partial<Settings>) => {
      update(patch)
      if (patch.timeframe) setTimeframe(patch.timeframe)
    },
    [update],
  )

  const openSignal = useCallback((signal: SignalItem) => {
    setActiveSignal(signal)
    setInstId(signal.instId)
    setTab('chart')
  }, [])

  const chooseSymbol = useCallback((next: string) => {
    setInstId(next)
    setActiveSignal((prev) => (prev && prev.instId !== next ? null : prev))
  }, [])

  const requireLogin = useCallback(() => {
    if (!isSupabaseConfigured || auth.session) return false
    openAuth('signin')
    notify('로그인하면 올릴 수 있어요')
    return true
  }, [auth.session, notify, openAuth])

  const submitSignal = useCallback(
    (draft: SignalDraft) => {
      if (requireLogin()) return
      feed.shareSignal(draft)
      notify('피드에 올렸습니다')
    },
    [feed, notify, requireLogin],
  )

  const sendChat = useCallback(
    (text: string) => {
      if (requireLogin()) return
      feed.sendChat(text)
    },
    [feed, requireLogin],
  )

  const saveName = useCallback(
    (name: string) => {
      const next = auth.session ? name.trim().slice(0, 12) : name
      feed.rename(next)
      if (auth.session) auth.rename(next)
      setProfileOpen(false)
      notify('닉네임을 저장했습니다')
    },
    [auth, feed, notify],
  )

  const handleSignedIn = useCallback(
    (session: Session, mode: 'signin' | 'signup') => {
      feed.rename(session.nickname)
      setAuthOpen(false)
      setTab('chat')
      notify(mode === 'signup' ? `${session.nickname} 님, 가입 완료` : `${session.nickname} 님, 로그인됐습니다`)
      if (settings.haptics) haptic([10, 40, 10])
    },
    [feed, notify, settings.haptics],
  )

  const handleSignOut = useCallback(() => {
    auth.signOut()
    notify('로그아웃했습니다')
  }, [auth, notify])

  const clearFeed = useCallback(() => {
    feed.resetFeed()
    notify(isSupabaseConfigured ? '피드를 새로 불러왔습니다' : '피드를 초기화했습니다')
  }, [feed, notify])

  const pickPhoto = useCallback(
    async (file: File) => {
      const result = await avatar.setFromFile(file)
      if (result.photo) notify('프로필 사진을 바꿨습니다')
      else if (result.error === 'SIZE') notify('사진은 8MB 이하만 올릴 수 있습니다')
      else if (result.error === 'TYPE') notify('이미지 파일만 올릴 수 있습니다')
      else notify('사진을 읽지 못했습니다')
    },
    [avatar, notify],
  )

  const removePhoto = useCallback(() => {
    avatar.remove()
    notify('기본 이미지로 되돌렸습니다')
  }, [avatar, notify])

  const togglePush = useCallback(
    async (on: boolean) => {
      if (!on) {
        update({ signalPush: false })
        return
      }
      if (typeof Notification === 'undefined') {
        update({ signalPush: true })
        notify('이 브라우저는 알림을 지원하지 않습니다')
        return
      }
      try {
        const permission = await Notification.requestPermission()
        if (permission === 'granted') {
          update({ signalPush: true })
          notify('타점 알림을 켰습니다')
        } else {
          update({ signalPush: false })
          notify('알림 권한이 허용되지 않았습니다')
        }
      } catch {
        update({ signalPush: false })
        notify('알림을 켜지 못했습니다')
      }
    },
    [notify, update],
  )

  const settingsScreen = (variant: 'pane' | 'sheet', hidden?: boolean) => (
    <SettingsScreen
      variant={variant}
      hidden={hidden}
      session={auth.session}
      photo={avatar.photo}
      settings={settings}
      onUpdate={changeSettings}
      onOpenAuth={openAuth}
      onSignOut={handleSignOut}
      onEditProfile={() => setProfileOpen(true)}
      onClearFeed={clearFeed}
      onTogglePush={togglePush}
      isAdmin={auth.isAdmin}
      onOpenAdmin={() => setAdminOpen(true)}
    />
  )

  return (
    <div className="app">
      <div className="split">
        <ChartScreen
          instId={instId}
          timeframe={timeframe}
          signal={activeSignal}
          hidden={!desktop && tab !== 'chart'}
          showEma={settings.showEma}
          showRsi={settings.showRsi}
          showLevels={settings.showLevels}
          onSymbol={chooseSymbol}
          onTimeframe={setTimeframe}
          onClearSignal={() => setActiveSignal(null)}
        />
        <FeedScreen
          items={feed.items}
          name={feed.name}
          authed={!!auth.session}
          photo={avatar.photo}
          desktop={desktop}
          status={status}
          hidden={!desktop && tab !== 'chat'}
          followingOnly={settings.followingOnly}
          onOpenSignal={openSignal}
          onShareSignal={() => { if (!requireLogin()) setShareOpen(true) }}
          onSettings={openSettings}
          onLogin={() => openAuth('signin')}
          onSendChat={sendChat}
          isAdmin={auth.isAdmin}
          onDeleteItem={(id) => {
            feed.deleteItem(id)
            notify('삭제했습니다')
          }}
        />
        {!desktop ? settingsScreen('pane', tab !== 'settings') : null}
      </div>

      {!desktop ? <TabBar tab={tab} onChange={changeTab} /> : null}

      <SignalSheet
        open={shareOpen}
        initialInstId={instId}
        prices={prices}
        onClose={() => setShareOpen(false)}
        onSubmit={submitSignal}
      />

      <ProfileSheet
        open={profileOpen}
        name={feed.name}
        authed={!!auth.session}
        photo={avatar.photo}
        onClose={() => setProfileOpen(false)}
        onSave={saveName}
        onPickPhoto={pickPhoto}
        onRemovePhoto={removePhoto}
      />

      {desktop ? (
        <Sheet open={settingsOpen} title="설정" tone="black" onClose={() => setSettingsOpen(false)}>
          {settingsScreen('sheet')}
        </Sheet>
      ) : null}

      {auth.isAdmin ? (
        <AdminPanel
          open={adminOpen}
          items={feed.items}
          onClose={() => setAdminOpen(false)}
          onDeleteItem={(id) => {
            feed.deleteItem(id)
            notify('삭제했습니다')
          }}
        />
      ) : null}

      {authOpen ? (
        <AuthSheet
          initialMode={authMode}
          onClose={() => setAuthOpen(false)}
          onSignIn={auth.signIn}
          onSignUp={auth.signUp}
          onSignedIn={handleSignedIn}
          onNotice={notify}
        />
      ) : null}

      <div className={toast ? 'toast is-visible' : 'toast'} role="status" aria-live="polite">
        {toast ?? ''}
      </div>
    </div>
  )
}
