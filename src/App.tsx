import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { iosNeedsInstall, notificationsSupported, showLocalNotification, subscribePush } from './lib/notify'
import { clearAvatarRemote, fetchOwnAvatarUrl, syncAvatarUrl, uploadAvatar } from './lib/avatarRemote'
import type { QuoteRef, Side, SignalItem, TimeframeKey } from './lib/types'
import type { PollDraft } from './hooks/useFeed'
import type { PreparedImage } from './lib/image'
import { takeOAuthError } from './lib/auth'
import {
  bloFinOAuthErrorMessage,
  bloFinOAuthRedirectError,
  clearBloFinOAuthCallback,
  completeBloFinOAuth,
  peekBloFinOAuthCallback,
} from './lib/exchanges/blofinOAuth'
import { DEFAULT_INST } from './lib/symbols'
import { haptic } from './lib/feedback'
import type { NotifyKey, PushPermission, Settings } from './lib/settings'
import { readPushPermission } from './lib/settings'
import { useMarket } from './hooks/useMarket'
import { useAuth } from './hooks/useAuth'
import { useAvatar } from './hooks/useAvatar'
import { useSettings } from './hooks/useSettings'
import { useFeed, type SignalDraft } from './hooks/useFeed'
import { useFollows } from './hooks/useFollows'
import { usePresence } from './hooks/usePresence'
import { useClientMode } from './hooks/useClientMode'
import { reportClientMode } from './lib/clientMode'
import {
  captureInstallPrompt,
  claimPwaInstallBonus,
  pwaBonusToast,
  readPwaBonusClaimed,
  shouldClaimPwaInstallBonus,
  writePwaBonusClaimed,
} from './lib/pwaBonus'
import { useI18n } from './lib/i18n'

/* v0.16.7 i18n — 이전 리터럴(기존 테스트 추적용): notify(PWA_BONUS_TOAST, 'success') */
import { isSupabaseConfigured } from './lib/supabase'
import { hasOpenLayer, isTopLayer, popLayer, pushLayer } from './lib/layers'
import { hideEventPromoForToday, shouldShowEventPromo } from './lib/eventPromo'
import { useMediaQuery } from './hooks/useUi'
import { AdminPanel } from './components/AdminPanel'
import { AnnouncementSheet } from './components/AnnouncementSheet'
import { useAnnouncements } from './hooks/useAnnouncements'
import { AuthSheet } from './components/AuthSheet'
import { ChartScreen } from './components/ChartScreen'
import { FeedScreen } from './components/FeedScreen'
import { ProfileSheet } from './components/ProfileSheet'
import { ProfileDetailSheet, type ProfileTarget } from './components/ProfileDetailSheet'
import { useOwnMembership } from './hooks/useProfiles'
import { PredictScreen } from './components/PredictScreen'
import { isLocalNicknameTaken, NICKNAME_MAX } from './lib/auth'
import { isNicknameTaken } from './lib/avatarRemote'
import { SettingsScreen } from './components/SettingsScreen'
import { WalletScreen } from './components/WalletScreen'
import { Sheet } from './components/Sheet'
import { Toast } from './components/Toast'
import { EventPromoModal } from './components/EventPromoModal'
import { EventsScreen } from './components/EventsScreen'
import { bioOf, moveBio, saveBio, syncBio } from './lib/profile'
import type { ToastTone } from './lib/toast'
import { SignalSheet } from './components/SignalSheet'
import { PollSheet } from './components/PollSheet'
import { DemoTradingSheet } from './components/DemoTradingSheet'
import { TabBar, type Tab } from './components/TabBar'
import { TopBar } from './components/TopBar'

export default function App() {
  const { t, lang } = useI18n()
  const { prices, status, ensureTicker } = useMarket()
  const auth = useAuth()
  // v0.19.2 — 관리자 공지(피드 상단 띠·전체 공지 시트·어드민 관리).
  const announcements = useAnnouncements(auth.isAdmin)
  const [announceOpen, setAnnounceOpen] = useState(false)
  const avatar = useAvatar(auth.session?.email ?? null)
  const feed = useFeed(prices, avatar.photo?.startsWith('http') ? avatar.photo : null, auth.isAdmin)
  const follows = useFollows(feed.name, !!auth.session)
  // 접속 상태(Presence) 구독은 여기서 한 번만 한다 — 피드 헤더 배지와 상세 프로필이
  // 같은 실시간 온라인 명단을 나눠 쓴다(중복 채널 구독 방지).
  // v0.10.3 — 이 창이 웹앱(PWA)인지 일반 웹사이트인지. 접속자 목록·피드 배너·DB 기록이 함께 쓴다.
  const clientMode = useClientMode()
  const presence = usePresence({ nickname: auth.session ? feed.name : '', avatarUrl: avatar.photo ?? null }, clientMode)

  // 로그인한 유저의 접속 모드를 profiles.last_client_mode 에 남긴다(웹앱 ↔ 웹 전환 시 다시 기록).
  useEffect(() => {
    if (!auth.session?.email || !isSupabaseConfigured) return
    void reportClientMode(clientMode)
  }, [auth.session?.email, clientMode])
  // v0.16.5 — Android Chrome 의 beforeinstallprompt 를 붙잡아 안내 시트의 [앱 설치] 버튼에 넘긴다.
  useEffect(() => captureInstallPrompt(), [])
  // 내 계정의 가입회원(디스코드 VIP) 여부 — 설정 카드·내 프로필의 인증 배지.
  const isMember = useOwnMembership(auth.session?.email ?? null)
  const { settings, update } = useSettings()
  const desktop = useMediaQuery('(min-width: 1024px)')
  /** 이 기기의 알림 권한 — 설정 화면 힌트와 마스터 토글이 함께 본다. */
  const [permission, setPermission] = useState<PushPermission>(() => readPushPermission())

  const [tab, setTab] = useState<Tab>('chat')
  /** v0.18.2 — 첫 진입 이벤트 배너 모달. 하루 1회 · 인증 콜백 제외 · 다른 시트 열림 제외. */
  const [promoOpen, setPromoOpen] = useState(() => shouldShowEventPromo({ anySheetOpen: hasOpenLayer() }))
  const [rankingOpen, setRankingOpen] = useState(false)
  const [instId, setInstId] = useState(DEFAULT_INST)
  const [timeframe, setTimeframe] = useState<TimeframeKey>(() => settings.timeframe)
  const [activeSignal, setActiveSignal] = useState<SignalItem | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  /** `/타점` 누락 인자로 작성 시트를 열 때의 프리필 — 종목·방향·레버리지 (v0.10.0). */
  const [sharePrefill, setSharePrefill] = useState<{ instId?: string; side?: Side; leverage?: number; key: number } | null>(null)
  const pendingPrefillRef = useRef<{ instId?: string; side?: Side; leverage?: number } | null>(null)
  const [pollOpen, setPollOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [profileTarget, setProfileTarget] = useState<ProfileTarget | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const [adminOpen, setAdminOpen] = useState(false)
  /** v0.14.0 — 블로핀 데모 트레이딩 연습장 (차트·지갑 1탭 진입). */
  const [demoOpen, setDemoOpen] = useState(false)
  /** v0.16.6 — 쉬운 모드의 [오를 것 같다/내릴 것 같다]가 고른 방향. 시트에서 그 버튼을 강조한다. */
  const [demoInitialSide, setDemoInitialSide] = useState<'long' | 'short' | null>(null)
  const [toast, setToast] = useState<{ message: string; tone: ToastTone } | null>(null)
  const [hitPrompt, setHitPrompt] = useState<{ signal: SignalItem; reason: 'tp' | 'sl'; price: number } | null>(null)
  const hitPromptedRef = useRef<Set<string>>(new Set())
  /** A guest tapped 타점 공유 / 투표 / 사진 첨부: replay it right after sign-in. */
  const pendingActionRef = useRef<'share' | 'poll' | 'attach' | null>(null)
  const [attachRequest, setAttachRequest] = useState(0)
  const hitPromptId = useId()

  // Keep the composer above the on-screen keyboard. Only shrink the app
  // when the visual viewport is clearly keyboard-sized (v0.4.5 behaviour).
  // v0.4.6 grew --vvh to the physical screen height in iOS standalone and the
  // real webview clipped everything below innerHeight, cutting the tab bar
  // icons in half — so that branch is gone for good. With no keyboard the
  // shell keeps its fixed inset:0 box; with a keyboard it follows the
  // visual viewport exactly.
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const apply = () => {
      const keyboard = window.innerHeight - viewport.height > 80
      if (keyboard) {
        document.documentElement.style.setProperty('--vvh', `${viewport.height}px`)
      } else {
        document.documentElement.style.removeProperty('--vvh')
      }
    }
    apply()
    const timer = window.setTimeout(apply, 300)
    viewport.addEventListener('resize', apply)
    viewport.addEventListener('scroll', apply)
    window.addEventListener('resize', apply)
    window.addEventListener('orientationchange', apply)
    return () => {
      window.clearTimeout(timer)
      viewport.removeEventListener('resize', apply)
      viewport.removeEventListener('scroll', apply)
      window.removeEventListener('resize', apply)
      window.removeEventListener('orientationchange', apply)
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
    if (!hitPrompt) return
    pushLayer(hitPromptId)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTopLayer(hitPromptId)) setHitPrompt(null)
    }
    document.addEventListener('keydown', onKey)
    return () => {
      popLayer(hitPromptId)
      document.removeEventListener('keydown', onKey)
    }
  }, [hitPrompt, hitPromptId])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 1800)
    return () => window.clearTimeout(timer)
  }, [toast])

  const notify = useCallback((message: string, tone: ToastTone = 'info') => setToast({ message, tone }), [])

  // v0.16.5 — 홈 화면 웹앱(PWA)으로 열면 1인 1회 웹앱 추가 보상(5,000P)을 자동 청구한다.
  // 이미 받았거나 일반 웹('web')이면 아무것도 하지 않는다. 서버 SQL 이 없으면 조용히 넘어간다.
  const pwaBonusAttemptedRef = useRef<string | null>(null)
  const pwaDiscordId = auth.session?.discordId
  useEffect(() => {
    if (!isSupabaseConfigured || !pwaDiscordId) return
    if (!shouldClaimPwaInstallBonus(clientMode, true, readPwaBonusClaimed(pwaDiscordId))) return
    const key = `${clientMode}:${pwaDiscordId}`
    if (pwaBonusAttemptedRef.current === key) return
    pwaBonusAttemptedRef.current = key
    void claimPwaInstallBonus().then((result) => {
      if (result.status === 'granted') {
        writePwaBonusClaimed(pwaDiscordId)
        notify(pwaBonusToast(lang), 'success')
      } else if (result.status === 'already') {
        writePwaBonusClaimed(pwaDiscordId)
      } else if (result.status === 'error' || result.status === 'missing') {
        pwaBonusAttemptedRef.current = null
      }
    })
  }, [clientMode, pwaDiscordId, notify, lang])

  // 이 기기의 알림 권한은 브라우저 설정에서 바뀔 수 있다 — 다시 볼 때마다 읽는다.
  useEffect(() => {
    const sync = () => setPermission(readPushPermission())
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])

  // 로그인 + 알림 켜짐 + 권한 허용이 이미 갖춰진 기기는 앱을 열 때마다 조용히
  // 구독을 확인한다. 스위치를 끄고 켜거나 테스트 알림을 눌러야만 등록되던
  // 탓에 push_subscriptions 가 비어 있던 문제를 없앤다.
  // (권한 팝업은 여기서 띄우지 않는다 — granted 인 경우만 지나간다.)
  useEffect(() => {
    if (!auth.session?.email) return
    if (!settings.notificationsEnabled) return
    if (!notificationsSupported() || Notification.permission !== 'granted') return
    void subscribePush()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.session?.email, settings.notificationsEnabled, permission])

  // PWA notifications: new signals, new chat, and chat mentions of my
  // nickname from other people, only while the app is in the background.
  // Initial load is skipped so history does not notify. One notification per
  // feed item — a mention is louder than the plain new-chat notice, so it wins.
  const seenFeedIds = useRef<Set<string> | null>(null)
  useEffect(() => {
    const ids = new Set(feed.items.map((item) => item.id))
    if (seenFeedIds.current === null) {
      // 첫 로드(빈 상태 → 서버 피드)는 지난 기록이다 — 알림 없이 기준선만 잡는다.
      // 첫 렌더의 빈 배열로 기준선을 잡으면 피드가 도착하는 순간 전부 '새 글'이 된다.
      if (feed.items.length > 0) seenFeedIds.current = ids
      return
    }
    const fresh = feed.items.filter((item) => !seenFeedIds.current!.has(item.id))
    seenFeedIds.current = ids
    if (!settings.notificationsEnabled || !document.hidden || fresh.length === 0) return
    for (const item of fresh) {
      if (item.author === feed.name) continue
      if (item.kind === 'signal') {
        if (!settings.signalPush) continue
        void showLocalNotification(
          t('app.newSignalTitle', { symbol: item.instId.replace('-USDT-SWAP', ''), side: item.side === 'long' ? t('common.long') : t('common.short') }),
          t('app.newSignalBody', { author: item.author }),
          `signal-${item.id}`,
        )
        continue
      }
      if (item.kind === 'poll') {
        if (!settings.chatNotify) continue
        void showLocalNotification(t('app.newPollTitle', { author: item.author }), item.question.slice(0, 80), `poll-${item.id}`)
        continue
      }
      const text = item.text ?? ''
      const mentioned = Boolean(feed.name && (item.quote?.author === feed.name || text.includes(feed.name)))
      if (mentioned && settings.mentionNotify) {
        void showLocalNotification(t('app.newMentionTitle', { author: item.author }), text.slice(0, 80), `chat-${item.id}`)
      } else if (settings.chatNotify) {
        void showLocalNotification(item.author, text || t('app.photoSent'), `chat-${item.id}`)
      }
    }
  }, [
    feed.items,
    feed.name,
    settings.notificationsEnabled,
    settings.signalPush,
    settings.chatNotify,
    settings.mentionNotify,
  ])

  // Own open signal reaches TP/SL while the app is open: ask, never
  // auto-close (wick disputes). Once per signal+level per session.
  useEffect(() => {
    if (!auth.session || hitPrompt) return
    // 알림을 끄면 도달 안내도 뜨지 않는다 — 조용히 지나가고 타점은 그대로 남는다.
    if (!settings.notificationsEnabled || !settings.hitNotify) return
    for (const item of feed.items) {
      if (item.kind !== 'signal' || item.author !== feed.name || item.status === 'closed') continue
      const live = prices[item.instId]?.last
      if (live === undefined) continue
      const reason: 'tp' | 'sl' | null =
        item.side === 'long'
          ? live >= item.tp
            ? 'tp'
            : live <= item.sl
              ? 'sl'
              : null
          : live <= item.tp
            ? 'tp'
            : live >= item.sl
              ? 'sl'
              : null
      if (!reason) continue
      const key = `${item.id}:${reason}`
      if (hitPromptedRef.current.has(key)) continue
      hitPromptedRef.current.add(key)
      setHitPrompt({ signal: item, reason, price: live })
      break
    }
  }, [auth.session, feed.items, feed.name, hitPrompt, prices, settings.notificationsEnabled, settings.hitNotify])

  // Feed insert/load failures surface through the existing toast.
  useEffect(() => {
    const onToast = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string; tone?: ToastTone; type?: string }>).detail
      if (detail?.message) notify(detail.message, detail.tone ?? (detail.type === 'error' ? 'error' : 'info'))
    }
    window.addEventListener('tcapp:toast', onToast)
    return () => window.removeEventListener('tcapp:toast', onToast)
  }, [notify])

  // 세션이 없거나 만료된 상태로 글을 보내려 할 때 — 앱 어디서든 로그인 시트를 연다.
  useEffect(() => {
    const onAuthRequired = () => setAuthOpen(true)
    window.addEventListener('tcapp:auth-required', onAuthRequired)
    return () => window.removeEventListener('tcapp:auth-required', onAuthRequired)
  }, [])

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

  const openAuth = useCallback(() => setAuthOpen(true), [])

  // v0.18.2 — 첫 진입 이벤트 모달.
  // v0.18.3 — `이벤트 모아보기` CTA 는 모달을 닫고 하단 `이벤트` 탭으로 바로 이동한다.
  const hidePromoToday = useCallback(() => {
    hideEventPromoForToday()
    setPromoOpen(false)
  }, [])
  const closePromo = useCallback(() => setPromoOpen(false), [])
  const goWalletFromEvents = useCallback(() => setTab('wallet'), [])
  const goPredictFromEvents = useCallback(() => setTab('predict'), [])

  const changeTab = useCallback(
    (next: Tab) => {
      setTab(next)
      if (settings.haptics) haptic()
    },
    [settings.haptics],
  )

  const openEventsFromPromo = useCallback(() => {
    setPromoOpen(false)
    changeTab('events')
  }, [changeTab])

  const changeSettings = useCallback(
    (patch: Partial<Settings>) => {
      update(patch)
      if (patch.timeframe) setTimeframe(patch.timeframe)
    },
    [update],
  )

  const openSignal = useCallback((signal: SignalItem) => {
    // Closed signals open the chart clean: no banner, no entry/TP/SL lines.
    setActiveSignal(signal.status === 'closed' ? null : signal)
    setInstId(signal.instId)
    setTab('chart')
  }, [])

  // Realtime UPDATE propagation: keep the chart overlay in sync with the
  // feed copy; once the selected signal closes (any device), clear it.
  useEffect(() => {
    if (!activeSignal) return
    const live = feed.items.find(
      (item): item is SignalItem => item.kind === 'signal' && item.id === activeSignal.id,
    )
    if (!live || live.status === 'closed') setActiveSignal(null)
    else if (live !== activeSignal) setActiveSignal(live)
  }, [feed.items, activeSignal])

  const chooseSymbol = useCallback((next: string) => {
    setInstId(next)
    setActiveSignal((prev) => (prev && prev.instId !== next ? null : prev))
  }, [])

  const requireLogin = useCallback(
    (message = t('app.loginToPost')) => {
      if (!isSupabaseConfigured || auth.session) return false
      openAuth()
      notify(message)
      return true
    },
    [auth.session, notify, openAuth, t],
  )

  const submitSignal = useCallback(
    (draft: SignalDraft) => {
      if (requireLogin()) return
      void feed.shareSignal(draft).then((ok) => {
        if (ok) notify(t('app.posted'))
      })
    },
    [feed, notify, requireLogin, t],
  )

  // 원클릭 따라타기: 폼 없이 원글과 같은 타점이 내 타점으로 올라간다.
  // 올린 뒤에도 내 타점이라 수동 종료·목표/손절 수정·랭킹 반영이 그대로 된다.
  const copySignal = useCallback(
    (signal: SignalItem) => {
      void feed.copySignal(signal).then((ok) => {
        if (ok) notify(t('app.copied', { author: signal.author }), 'success')
      })
    },
    [feed, notify, t],
  )

  const sendChat = useCallback(
    async (text: string, image?: PreparedImage, quote?: QuoteRef) => {
      if (requireLogin(t('app.loginFirst'))) return false
      return feed.sendChat(text, image, quote)
    },
    [feed, requireLogin, t],
  )

  const submitPoll = useCallback(
    (draft: PollDraft) => {
      if (requireLogin()) return
      void feed.createPoll(draft).then((ok) => {
        if (ok) notify(t('app.pollPosted'))
      })
    },
    [feed, notify, requireLogin, t],
  )

  // Chart header "타점 공유": the coin on screen opens SignalSheet pre-selected.
  const requestShare = useCallback(() => {
    pendingPrefillRef.current = null
    setSharePrefill(null)
    if (requireLogin()) {
      pendingActionRef.current = 'share'
      return
    }
    setShareOpen(true)
  }, [requireLogin])

  // `/타점` 인자 누락 — 작성 시트를 그 종목·방향·레버리지로 열어 둔다.
  const prefillSignal = useCallback(
    (prefill: { instId?: string; side?: Side; leverage?: number }) => {
      if (requireLogin()) {
        pendingActionRef.current = 'share'
        pendingPrefillRef.current = prefill
        return
      }
      setSharePrefill({
        instId: prefill.instId ?? instId,
        side: prefill.side ?? 'long',
        leverage: prefill.leverage ?? 10,
        key: Date.now(),
      })
      setShareOpen(true)
    },
    [instId, requireLogin],
  )

  // 투표 만들기 — 게스트면 로그인 시트를 띄우고 로그인 후 다시 연다.
  const requestPoll = useCallback(() => {
    if (requireLogin()) {
      pendingActionRef.current = 'poll'
      return
    }
    setPollOpen(true)
  }, [requireLogin])

  // Follow is an account feature: a guest tapping it is sent to sign-in.
  const grantFollow = useCallback(
    (author: string) => {
      if (!auth.session) {
        openAuth()
        notify(t('app.loginToFollow'))
        return
      }
      if (!author.trim() || author.trim() === feed.name.trim()) return
      const wasFollowing = follows.isFollowing(author)
      void follows.toggleFollow(author).then((ok) => {
        if (!ok) return
        if (wasFollowing) notify(t('app.unfollowed', { author }))
        else notify(t('app.followed', { author }), 'success')
      })
    },
    [auth.session, feed.name, follows, notify, openAuth, t],
  )

  const changeBio = useCallback(
    (next: string) => {
      saveBio(feed.name, next)
      void syncBio(feed.name, next)
      notify(next.trim() ? t('app.bioSaved') : t('app.bioCleared'))
    },
    [feed.name, notify, t],
  )

  // Returns an error message to show in the sheet, or null on success.
  const saveName = useCallback(
    async (name: string): Promise<string | null> => {
      const next = name.trim().slice(0, NICKNAME_MAX)
      if (!next) return t('app.nicknameRequired')
      const previous = feed.name
      if (auth.session) {
        const result = await auth.rename(next)
        if (result.error === 'NICKNAME_TAKEN') return t('app.nicknameTaken')
        if (result.error) return t('app.nicknameFailed')
        feed.rename(result.session?.nickname ?? next)
      } else {
        // Guest local name still cannot squat an existing account nickname.
        if (isLocalNicknameTaken(next) || (await isNicknameTaken(next))) {
          return t('app.nicknameTaken')
        }
        feed.rename(next)
      }
      moveBio(previous, next)
      setProfileOpen(false)
      notify(t('app.nicknameSaved'))
      return null
    },
    [auth, feed, notify, t],
  )

  // 디스코드 로그인에서 돌아오면 세션이 새로 붙는다: 시트를 닫고, 하던 일을 잇는다.
  const signedInName = useRef<string | null>(auth.session?.nickname ?? null)
  useEffect(() => {
    const session = auth.session
    if (!session) {
      signedInName.current = null
      return
    }
    if (signedInName.current === session.nickname) return
    const fresh = signedInName.current === null
    signedInName.current = session.nickname
    feed.rename(session.nickname)
    // 디스코드 닉네임 자동 동기화(v0.11.2): 이미 로그인된 채 이름만 바뀔 수 있으므로
    // 그때는 피드 이름만 맞추고 탭을 옮기거나 로그인 시트를 건드리지 않는다.
    if (!fresh) return
    setAuthOpen(false)
    setTab('chat')
    if (fresh) {
      notify(t('app.signedIn', { nickname: session.nickname }), 'success')
      if (settings.haptics) haptic([10, 40, 10])
      // Continue what the guest was trying to do before being asked to sign in.
      const pending = pendingActionRef.current
      pendingActionRef.current = null
      if (pending === 'share') {
        const prefill = pendingPrefillRef.current
        pendingPrefillRef.current = null
        if (prefill) {
          setSharePrefill({
            instId: prefill.instId ?? instId,
            side: prefill.side ?? 'long',
            leverage: prefill.leverage ?? 10,
            key: Date.now(),
          })
        }
        setShareOpen(true)
      }
      else if (pending === 'poll') setPollOpen(true)
      else if (pending === 'attach') setAttachRequest((count) => count + 1)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.session?.nickname])

  // 디스코드 OAuth 거부·실패는 주소로 돌아온다: 한 번만 알리고 주소를 정리한다.
  useEffect(() => {
    const message = takeOAuthError()
    if (message) notify(message, 'error')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // BloFin OAuth 브로커 1클릭 연결 — 승인 후 돌아온 ?oauth=blofin&code=...&state=... 를 서버로 넘겨 마무리한다 (v0.19.0 복귀).
  // 로그인 세션이 복원될 때까지 주소를 지우지 않고 기다린다.
  const bloFinOAuthHandledRef = useRef(false)
  useEffect(() => {
    if (bloFinOAuthHandledRef.current) return
    const cb = peekBloFinOAuthCallback()
    if (!cb) return
    if (cb.error || (!cb.code && cb.errorDescription)) {
      bloFinOAuthHandledRef.current = true
      clearBloFinOAuthCallback()
      notify(bloFinOAuthRedirectError(cb.error ?? 'error', cb.errorDescription), 'error')
      return
    }
    if (!cb.code || !cb.state || !auth.session) return
    bloFinOAuthHandledRef.current = true
    clearBloFinOAuthCallback()
    void completeBloFinOAuth(cb.code, cb.state).then((result) => {
      if (result.error) {
        notify(bloFinOAuthErrorMessage(result.error), 'error')
        return
      }
      notify(result.uid ? t('app.blofinLinked', { uid: result.uid }) : t('app.blofinLinkedNoUid'), 'success')
    })
  }, [auth.session, notify, t])

  const handleSignOut = useCallback(() => {
    auth.signOut()
    notify(t('app.signedOut'))
  }, [auth, notify, t])

  const clearFeed = useCallback(() => {
    feed.resetFeed()
    notify(isSupabaseConfigured ? t('app.feedReloaded') : t('app.feedReset'))
  }, [feed, notify, t])

  // Server avatar: migrate a local-only photo on login, else load the
  // stored URL so other users (and guests) see it.
  const avatarMigratedFor = useRef<string | null>(null)
  useEffect(() => {
    const email = auth.session?.email
    if (!email) return
    const photo = avatar.photo
    // avatar.photo loads from localStorage AFTER the session appears; the
    // old effect captured the stale null and never migrated existing
    // users' local photos (their avatar_url stayed null for everyone).
    const key = `${email}:${photo ? photo.slice(0, 64) : 'none'}`
    if (avatarMigratedFor.current === key) return
    avatarMigratedFor.current = key
    void (async () => {
      if (photo?.startsWith('data:')) {
        const url = await uploadAvatar(photo)
        if (url) avatar.setPhotoUrl(url)
        else avatarMigratedFor.current = null // retry on next render/login
      } else if (photo?.startsWith('http')) {
        void syncAvatarUrl(photo)
      } else if (!photo) {
        const url = await fetchOwnAvatarUrl()
        if (url) avatar.setPhotoUrl(url)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.session?.email, avatar.photo])

  const pickPhoto = useCallback(
    async (file: File) => {
      const result = await avatar.setFromFile(file)
      if (result.photo) {
        const url = await uploadAvatar(result.photo)
        if (url) { avatar.setPhotoUrl(url); notify(t('app.photoChanged')) }
        else notify(t('app.photoLocalOnly'))
      }
      else if (result.error === 'SIZE') notify(t('app.photo8mb'))
      else if (result.error === 'TYPE') notify(t('app.photoImageOnly'))
      else notify(t('app.photoReadFail'))
    },
    [avatar, notify, t],
  )

  const removePhoto = useCallback(() => {
    avatar.remove()
    void clearAvatarRemote()
    notify(t('app.photoReset'))
  }, [avatar, notify, t])

  /** 권한을 아직 물어보지 않았으면 묻는다. 허용되면 닫힌 앱용 Web Push 까지 구독. */
  const askNotifyPermission = useCallback(async (): Promise<PushPermission> => {
    if (!notificationsSupported()) {
      setPermission('unsupported')
      return 'unsupported'
    }
    if (Notification.permission !== 'default') {
      const current = readPushPermission()
      setPermission(current)
      if (current === 'granted') void subscribePush()
      return current
    }
    try {
      await Notification.requestPermission()
    } catch {
      /* 권한 요청은 사용자 제스처가 없으면 던질 수 있다 — 상태만 다시 읽는다. */
    }
    const next = readPushPermission()
    setPermission(next)
    if (next === 'granted') void subscribePush()
    return next
  }, [])

  const toggleNotifications = useCallback(
    async (on: boolean) => {
      if (!on) {
        update({ notificationsEnabled: false })
        notify(t('app.notifyAllOff'))
        return
      }
      // 권한이 막혀 있어도 인앱 알림 설정 자체는 켜 둔다 — iOS Safari 일반 탭에서도
      // 앱 안 토스트·도달 안내를 쓰는 사람이 있다.
      update({ notificationsEnabled: true })
      const next = await askNotifyPermission()
      if (next === 'granted') notify(t('app.notifyOn'))
      else if (next === 'denied') notify(t('app.notifyBlocked'))
      else if (next === 'unsupported') notify(t('app.notifyUnsupported'))
      else notify(t('app.notifyInAppOnly'))
    },
    [askNotifyPermission, notify, update, t],
  )

  const toggleNotify = useCallback(
    (key: NotifyKey, value: boolean) => {
      update({ [key]: value } as Partial<Settings>)
      if (value && settings.notificationsEnabled) void askNotifyPermission()
    },
    [askNotifyPermission, settings.notificationsEnabled, update],
  )

  /**
   * 테스트 알림 — 권한을 확인하고 Web Push 구독을 한 번 더 시도한 뒤, 이 기기로 알림을 띄운다.
   * 앱을 닫아 둔 알림은 VAPID 공개키·로그인·구독이 모두 있어야 오므로, 막힌 단계를 토스트로 구분해 알린다.
   */
  const testNotification = useCallback(async () => {
    const next = await askNotifyPermission()
    if (next === 'unsupported') {
      notify(t('app.testUnsupported'))
      return
    }
    if (next === 'denied') {
      notify(t('app.notifyBlocked'))
      return
    }
    if (next !== 'granted') {
      notify(t('app.testAllowedNeeded'))
      return
    }
    const push = await subscribePush()
    await showLocalNotification(t('app.testTitle'), t('app.testBody'), 'test-push')
    if (push.ok) notify(t('app.testSent'))
    else if (push.reason === 'no-session') notify(t('app.testNoSession'))
    else if (push.reason === 'no-vapid-key') notify(t('app.testNoVapid'))
    else if (push.reason === 'sw-not-ready') notify(t('app.testSwLate'))
    else if (iosNeedsInstall()) notify(t('app.testIosInstall'))
    else notify(t('app.testBgFail'))
  }, [askNotifyPermission, notify, t])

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
      onToggleNotifications={toggleNotifications}
      onToggleNotify={toggleNotify}
      onTestNotification={testNotification}
      pushPermission={permission}
      isAdmin={auth.isAdmin}
      isMember={isMember}
      onOpenAdmin={() => setAdminOpen(true)}
      clientMode={clientMode}
      onOpenProfile={() =>
        auth.session &&
        setProfileTarget({
          author: auth.session.nickname,
          avatarUrl: avatar.photo,
          isAdmin: auth.isAdmin,
          isMember: isMember ?? undefined,
          joinedAt: auth.session.createdAt,
          mine: true,
        })
      }
    />
  )

  const walletScreen = (variant: 'pane' | 'sheet', hidden?: boolean) => (
    <WalletScreen
      variant={variant}
      hidden={hidden}
      session={auth.session}
      onOpenAuth={openAuth}
      feedItems={feed.items}
      myName={feed.name}
      onFeedReload={feed.reload}
      isMember={isMember}
      liveActive={tab === 'wallet' || tab === 'chat'}
      onOpenDemo={() => { setDemoInitialSide(null); setDemoOpen(true) }}
    />
  )

  return (
    <div className="app">
      {!desktop && tab !== 'chat' ? (
        <header className="mobile-topbar" data-tab={tab}>
          <TopBar
            presence={presence}
            status={status}
            authed={!!auth.session}
            desktop={false}
            title={tab === 'wallet' ? t('tab.wallet') : tab === 'settings' ? t('tab.settings') : tab === 'events' ? t('tab.events') : undefined}
            onOpenRanking={() => {
              // v0.14.0 — 랭킹 시트는 피드 패널 안에 있다. 다른 탭에서 열면 피드로 돌아가서 띄운다.
              if (!desktop) setTab('chat')
              setRankingOpen(true)
            }}
            onLogin={openAuth}
          />
        </header>
      ) : null}
      <div className="split">
        <ChartScreen
          instId={instId}
          timeframe={timeframe}
          visibleTimeframes={settings.visibleTimeframes}
          signal={activeSignal}
          hidden={!desktop && tab !== 'chart'}
          showEma={settings.showEma}
          showRsi={settings.showRsi}
          showLevels={settings.showLevels}
          onSymbol={chooseSymbol}
          onTimeframe={setTimeframe}
          onClearSignal={() => setActiveSignal(null)}
          onShareSignal={requestShare}
          onPredict={() => changeTab('predict')}
          authed={!!auth.session}
          discordId={auth.session?.discordId ?? null}
          onRequireLogin={openAuth}
          briefingItems={feed.items}
          onOpenDemo={(side) => {
            setDemoInitialSide(side === 'long' || side === 'short' ? side : null)
            setDemoOpen(true)
          }}
        />
        <FeedScreen
          items={feed.items}
          name={feed.name}
          authed={!!auth.session}
          photo={avatar.photo}
          desktop={desktop}
          status={status}
          clientMode={clientMode}
          hidden={!desktop && tab !== 'chat'}
          follows={follows}
          onToggleFollow={grantFollow}
          onOpenSignal={openSignal}
          onOpenSymbol={(next) => { chooseSymbol(next); setTab('chart') }}
          onShareSignal={requestShare}
          onGuestAttach={() => {
            pendingActionRef.current = 'attach'
          }}
          attachRequest={attachRequest}
          onSettings={openSettings}
          onLogin={openAuth}
          onPredict={() => setTab('predict')}
          onSendChat={sendChat}
          onRequireLogin={requireLogin}
          isAdmin={auth.isAdmin}
          onOpenProfile={setProfileTarget}
          presence={presence}
          onUpdateSignalLevels={async (id, tp, sl) => {
            const ok = await feed.updateSignalLevels(id, tp, sl)
            if (ok) notify(t('app.levelsUpdated'))
            return ok
          }}
          onCloseSignal={async (id, closePrice, reason) => {
            const ok = await feed.closeSignal(id, closePrice, reason)
            if (ok) {
              setActiveSignal((prev) => (prev && prev.id === id ? null : prev))
              notify(t('app.positionClosed'))
            }
            return ok
          }}
          onAddPosition={async (id, addPrice, addPercent) => {
            const ok = await feed.addToPosition(id, addPrice, addPercent)
            if (ok) notify(t('app.positionAdded'))
            return ok
          }}
          onChangeLeverage={async (id, leverage) => {
            const ok = await feed.changeLeverage(id, leverage)
            if (ok) notify(t('app.leverageChanged', { leverage }))
            return ok
          }}
          onSwitchSignal={async (id, live) => {
            const ok = await feed.switchSignal(id, live)
            if (ok) {
              setActiveSignal((prev) => (prev && prev.id === id ? null : prev))
              notify(t('app.positionSwitched'))
            }
            return ok
          }}
          onDeleteItem={(id) => {
            feed.deleteItem(id)
            notify(t('app.deleted'))
          }}
          onCopySignal={copySignal}
          onOpenPoll={requestPoll}
          discordId={auth.session?.discordId ?? null}
          onQuickSignal={submitSignal}
          onPrefillSignal={prefillSignal}
          stale={feed.stale}
          onRetryLoad={feed.reload}
          rankingOpen={rankingOpen}
          onOpenRanking={() => setRankingOpen(true)}
          onCloseRanking={() => setRankingOpen(false)}
          announcement={announcements.banner}
          onOpenAnnouncements={() => setAnnounceOpen(true)}
        />
        {!desktop ? walletScreen('pane', tab !== 'wallet') : null}
        {!desktop ? settingsScreen('pane', tab !== 'settings') : null}
        <PredictScreen
          hidden={tab !== 'predict'}
          desktop={desktop}
          authed={!!auth.session}
          discordId={auth.session?.discordId ?? null}
          isAdmin={auth.isAdmin}
          notify={settings.notificationsEnabled && settings.predictNotify}
          onBack={() => setTab('chat')}
          onRequireLogin={openAuth}
          onlineCount={presence.count}
          briefingItems={feed.items}
        />
        <EventsScreen
          hidden={tab !== 'events'}
          clientMode={clientMode}
          authed={!!auth.session}
          onGoWallet={goWalletFromEvents}
          onGoPredict={goPredictFromEvents}
          onBack={() => setTab('chat')}
        />
      </div>

      {!desktop ? <TabBar tab={tab} onChange={changeTab} /> : null}

      <SignalSheet
        open={shareOpen}
        initialInstId={sharePrefill?.instId ?? instId}
        initialSide={sharePrefill?.side}
        initialLeverage={sharePrefill?.leverage}
        prefillKey={sharePrefill?.key ?? 0}
        prices={prices}
        onClose={() => {
          setShareOpen(false)
          setSharePrefill(null)
        }}
        onSubmit={submitSignal}
        authed={!!auth.session}
        onRequireLogin={openAuth}
      />

      <PollSheet open={pollOpen} onClose={() => setPollOpen(false)} onSubmit={submitPoll} />

      <DemoTradingSheet
        open={demoOpen}
        initialInstId={instId}
        initialSide={demoInitialSide}
        onClose={() => {
          setDemoOpen(false)
          setDemoInitialSide(null)
        }}
        authed={!!auth.session}
        onRequireLogin={openAuth}
      />

      <ProfileDetailSheet
        target={profileTarget}
        items={feed.items}
        me={feed.name}
        follows={follows}
        presence={presence}
        onToggleFollow={grantFollow}
        onOpenProfile={setProfileTarget}
        onClose={() => setProfileTarget(null)}
        onOpenSignal={(signal) => {
          setProfileTarget(null)
          openSignal(signal)
        }}
        onEditProfile={() => {
          setProfileTarget(null)
          setProfileOpen(true)
        }}
      />

      <ProfileSheet
        open={profileOpen}
        name={feed.name}
        bio={bioOf(feed.name)}
        authed={!!auth.session}
        isAdmin={auth.isAdmin}
        photo={avatar.photo}
        onClose={() => setProfileOpen(false)}
        onSave={saveName}
        onSaveBio={changeBio}
        onPickPhoto={pickPhoto}
        onRemovePhoto={removePhoto}
      />

      {desktop ? (
        <Sheet open={settingsOpen} title={t('app.settingsTitle')} tone="black" onClose={() => setSettingsOpen(false)}>
          {settingsScreen('sheet')}
        </Sheet>
      ) : null}
      {auth.isAdmin ? (
        <AdminPanel
          open={adminOpen}
          isAdmin={auth.isAdmin}
          items={feed.items}
          announcements={announcements}
          onToast={notify}
          onClose={() => setAdminOpen(false)}
          onDeleteItem={(id) => {
            feed.deleteItem(id)
            notify(t('app.deleted'))
          }}
        />
      ) : null}

      <AnnouncementSheet
        open={announceOpen}
        isAdmin={auth.isAdmin}
        state={announcements}
        onToast={notify}
        onClose={() => setAnnounceOpen(false)}
      />

      {authOpen ? (
        <AuthSheet
          onClose={() => {
            setAuthOpen(false)
            // Cancelling the sheet drops the intent instead of firing it later.
            pendingActionRef.current = null
          }}
          onDiscordSignIn={auth.signInWithDiscord}
          onNotice={notify}
        />
      ) : null}

      {hitPrompt ? (
        <div className="confirm-root">
          <div className="confirm-backdrop" onClick={() => setHitPrompt(null)} aria-hidden="true" />
          <div className="confirm-card" role="alertdialog" aria-modal="true" aria-label={t('app.hitPromptAria')}>
            <h3 className="confirm-title">
              {hitPrompt.signal.instId.replace('-USDT-SWAP', '')}{' '}
              {hitPrompt.reason === 'tp' ? t('app.hitTp') : t('app.hitSl')}
            </h3>
            <p className="confirm-text">
              {t('app.hitBody', { price: hitPrompt.price })}
            </p>
            <div className="confirm-actions">
              <button type="button" className="confirm-btn" onClick={() => setHitPrompt(null)}>
                {t('app.hitLater')}
              </button>
              <button
                type="button"
                className="confirm-btn confirm-btn--danger"
                onClick={() => {
                  const { signal, reason, price } = hitPrompt
                  setHitPrompt(null)
                  void feed.closeSignal(signal.id, price, reason).then((ok) => {
                    if (ok) notify(t('app.positionClosed'))
                  })
                }}
              >
                {t('app.hitClose')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <EventPromoModal
        open={promoOpen}
        onClose={closePromo}
        onHideToday={hidePromoToday}
        onOpenEvents={openEventsFromPromo}
      />

      <Toast message={toast?.message ?? null} tone={toast?.tone} />
    </div>
  )
}
