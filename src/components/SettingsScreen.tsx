import { useEffect, useId, useRef, useState } from 'react'
import { ChevronRight, ExternalLink } from 'lucide-react'
import userIcon from '../assets/icons/user.png'
import pkg from '../../package.json'
import type { Session } from '../lib/auth'
import { haptic, tone } from '../lib/feedback'
import { isTopLayer, popLayer, pushLayer } from '../lib/layers'
import type { NotifyKey, PushPermission, Settings } from '../lib/settings'
import { isSupabaseConfigured } from '../lib/supabase'
import { MAX_VISIBLE_TIMEFRAMES, MIN_VISIBLE_TIMEFRAMES, TIMEFRAMES } from '../lib/symbols'
import type { TimeframeKey } from '../lib/types'
import { useSolQuote } from '../hooks/useSolQuote'
import { solFromPoints } from '../lib/solRate'
import { fmtPoints, fmtSignedPoints, loadPredictionFeed, requestPayout, summarizeBets, todayNet, type MyBet, type PayoutError, type PayoutRequest, type PointWallet } from '../lib/predictions'
import { DAILY_MISSIONS, kstDayKey, kstDayStart, missionProgressOf, readLocalMissionClaims, writeLocalMissionClaim, type MissionKey } from '../lib/missions'
import { claimDailyMission, loadPointTransactions, loadTodayMissionClaims, type MissionClaim, type PointTransaction } from '../lib/missionsApi'
import { ALPHAX_CODE, EXCHANGE_MISSION_TITLE } from '../lib/exchangeMission'
import { connectionStatusLabel, loadExchangeConnections, type ExchangeConnection } from '../lib/exchanges/blofinConnection'
import type { FeedItem } from '../lib/types'
import { pushToast } from '../lib/toast'
import { cn } from '../lib/format'
import { ProfileBadge } from './ProfileBadge'
import { Avatar } from './Avatar'
import { Toggle } from './Toggle'
import { BetHistorySheet, PayoutSheet } from './PredictSheets'
import { ExchangeMissionSheet } from './ExchangeMissionSheet'
import { BloFinConnectSheet } from './BloFinConnectSheet'

const DISCORD_URL = 'https://discord.gg/groon'
const ALPHAX_URL = 'https://www.alphax.com/partner/A97KvA'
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
  /** 오늘의 미션 판정 — 내가 오늘 올린 타점·투표 확인용. */
  feedItems?: FeedItem[]
  myName?: string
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
  onToggleNotifications,
  onToggleNotify,
  onTestNotification,
  pushPermission,
  isAdmin = false,
  isMember = null,
  onOpenAdmin,
  onOpenProfile,
  feedItems = [],
  myName = '',
}: SettingsScreenProps) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [testing, setTesting] = useState(false)
  const [wallet, setWallet] = useState<PointWallet | null>(null)
  const [bets, setBets] = useState<MyBet[]>([])
  const [payouts, setPayouts] = useState<PayoutRequest[]>([])
  const [payoutOpen, setPayoutOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [exchangeOpen, setExchangeOpen] = useState(false)
  const [blofinOpen, setBlofinOpen] = useState(false)
  const [blofinConn, setBlofinConn] = useState<ExchangeConnection | null>(null)
  // 오늘의 미션 — 서버 수령 기록 · 포인트 내역 · 로컬 폴백 (v0.10.0)
  const [claims, setClaims] = useState<MissionClaim[]>([])
  const [transactions, setTransactions] = useState<PointTransaction[]>([])
  const [localClaims, setLocalClaims] = useState<MissionKey[]>(() => readLocalMissionClaims())
  const [missionBusy, setMissionBusy] = useState<MissionKey | null>(null)
  const [missionUnavailable, setMissionUnavailable] = useState(false)
  const autoClaimedRef = useRef<Set<string>>(new Set())
  const missionBusyRef = useRef(false)
  const solQuote = useSolQuote()
  const discordId = session?.discordId ?? null

  const refreshMissions = () => {
    if (!discordId) return
    void Promise.all([loadTodayMissionClaims(discordId), loadPointTransactions(discordId)]).then(([claimList, txList]) => {
      setClaims(claimList)
      setTransactions(txList)
    })
  }

  const reloadWallet = () => {
    if (variant !== 'pane' || hidden) return
    void loadPredictionFeed(discordId).then((feed) => {
      setWallet(feed.mode === 'server' ? feed.wallet : null)
      setBets(feed.mode === 'server' ? feed.bets : [])
      setPayouts(feed.mode === 'server' ? feed.payouts : [])
    })
    refreshMissions()
  }

  useEffect(() => {
    if (variant !== 'pane' || hidden) return
    let alive = true
    void loadPredictionFeed(discordId).then((feed) => {
      if (!alive) return
      setWallet(feed.mode === 'server' ? feed.wallet : null)
      setBets(feed.mode === 'server' ? feed.bets : [])
      setPayouts(feed.mode === 'server' ? feed.payouts : [])
    })
    return () => {
      alive = false
    }
  }, [variant, hidden, discordId])

  useEffect(() => {
    if (variant !== 'pane' || hidden) return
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
    if (variant !== 'pane' || hidden) return
    setLocalClaims(readLocalMissionClaims())
    if (!discordId) return
    let alive = true
    void Promise.all([loadTodayMissionClaims(discordId), loadPointTransactions(discordId)]).then(([claimList, txList]) => {
      if (!alive) return
      setClaims(claimList)
      setTransactions(txList)
    })
    return () => {
      alive = false
    }
  }, [variant, hidden, discordId])

  const submitPayout = async (input: { solAddress: string; points: number }): Promise<PayoutError | null> => {
    const result = await requestPayout({ mode: 'server', discordId, ...input })
    if (!result.error) {
      pushToast('환전 신청을 접수했어요', 'success')
      reloadWallet()
    }
    return result.error
  }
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

  const notifyHint = !settings.notificationsEnabled
    ? '모든 알림이 꺼져 있어요'
    : pushPermission === 'unsupported'
      ? '홈 화면에 추가하면 백그라운드 알림도 받아요'
      : pushPermission === 'denied'
        ? '브라우저/iOS 설정에서 알림이 차단돼 있어요'
        : pushPermission === 'granted'
          ? '새 타점·채팅·예측·멘션 알림을 받아요'
          : '알림을 허용하면 앱을 닫아도 받아요'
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

  /* ---------- 오늘의 미션 · 포인트 내역 (v0.10.0) ---------- */
  const now = Date.now()
  const todayKey = kstDayKey(now)
  const todayFrom = kstDayStart(now)
  const serverMode = Boolean(isSupabaseConfigured && discordId)
  const predictDone = bets.some((bet) => bet.createdAt >= todayFrom)
  const feedDone = feedItems.some(
    (item) => item.author === myName && item.createdAt >= todayFrom && (item.kind === 'signal' || item.kind === 'poll'),
  )
  const claimedSet = new Set<MissionKey>(
    serverMode
      ? claims.filter((claim) => claim.claimDay === todayKey).map((claim) => claim.missionKey)
      : localClaims,
  )
  const missions = DAILY_MISSIONS.map((def) => {
    const done = def.key === 'predict' ? predictDone : feedDone
    const claimed = claimedSet.has(def.key)
    return { ...def, done, claimed, canClaim: done && !claimed && !missionUnavailable }
  })
  const missionProgress = missionProgressOf(missions.map((mission) => mission.claimed))

  const runClaim = async (key: MissionKey, auto = false) => {
    if (missionBusyRef.current) return
    const def = DAILY_MISSIONS.find((mission) => mission.key === key)
    if (!def) return
    if (!serverMode) {
      const next = writeLocalMissionClaim(key)
      setLocalClaims(next)
      pushToast(`+${def.reward}P · ${def.title}`, 'success')
      return
    }
    missionBusyRef.current = true
    setMissionBusy(key)
    const result = await claimDailyMission(key)
    missionBusyRef.current = false
    setMissionBusy(null)
    if (!result.error) {
      const points = result.points ?? def.reward
      pushToast(`오늘의 미션 완료 · +${points.toLocaleString('ko-KR')}P 지급`, 'success')
      setClaims((prev) => [
        ...prev.filter((claim) => !(claim.missionKey === key && claim.claimDay === todayKey)),
        { missionKey: key, claimDay: todayKey, points, createdAt: Date.now() },
      ])
      reloadWallet()
      return
    }
    if (result.error === 'ALREADY') {
      refreshMissions()
      return
    }
    if (result.error === 'MISSING') {
      setMissionUnavailable(true)
      return
    }
    if (result.error === 'NETWORK' && !auto) {
      pushToast('포인트 지급에 실패했어요. 잠시 뒤 다시 시도해 주세요', 'error')
    }
  }

  // 미션을 완료했는데 오늘 아직 안 받았으면 지갑 탭을 열 때 자동으로 서버 수령을 시도한다.
  // 한 번에 하나씩 — 수령 기록이 바뀌면 다음 미션을 이어서 받는다.
  useEffect(() => {
    if (variant !== 'pane' || hidden) return
    if (!serverMode || missionUnavailable) return
    if (missionBusyRef.current) return
    for (const def of DAILY_MISSIONS) {
      const done = def.key === 'predict' ? predictDone : feedDone
      if (!done || claimedSet.has(def.key)) continue
      const token = `${todayKey}:${def.key}`
      if (autoClaimedRef.current.has(token)) continue
      autoClaimedRef.current.add(token)
      void runClaim(def.key, true)
      break
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant, hidden, serverMode, missionUnavailable, todayKey, predictDone, feedDone, claims])

  const historyRows: { id: string; title: string; sub: string; right: string; tone: '' | 'up' | 'down'; at: number }[] = []
  const clockOf = (at: number) => {
    const d = new Date(at)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  const dayLabelOf = (at: number) => {
    if (at >= todayFrom) return '오늘'
    const d = new Date(at)
    return `${d.getMonth() + 1}.${d.getDate()}`
  }
  for (const bet of bets) {
    const settled = bet.settled
    const delta = Math.max(0, bet.payout ?? 0) - bet.amount
    historyRows.push({
      id: `bet-${bet.id}`,
      title: bet.predictionTitle || '예측 베팅',
      sub: `${dayLabelOf(bet.createdAt)} ${clockOf(bet.createdAt)} · ${bet.side === 'yes' ? bet.yesLabel || '위' : bet.noLabel || '아래'} ${bet.amount.toLocaleString('ko-KR')}P`,
      right: settled ? fmtSignedPoints(delta) : '진행 중',
      tone: settled ? (delta > 0 ? 'up' : delta < 0 ? 'down' : '') : '',
      at: bet.createdAt,
    })
  }
  for (const item of payouts) {
    historyRows.push({
      id: `payout-${item.id}`,
      title: 'SOL 환전',
      sub: `${dayLabelOf(item.createdAt)} ${clockOf(item.createdAt)} · 환전 신청`,
      right: `-${fmtPoints(item.points)}`,
      tone: '',
      at: item.createdAt,
    })
  }
  for (const tx of transactions) {
    historyRows.push({
      id: `tx-${tx.id}`,
      title: tx.kind === 'daily_mission' ? `오늘의 미션 · ${tx.reason || '보상'}` : tx.reason || '포인트 지급',
      sub: `${dayLabelOf(tx.createdAt)} ${clockOf(tx.createdAt)} · ${tx.kind === 'daily_mission' ? '미션 보상' : '포인트'}`,
      right: fmtSignedPoints(tx.amount),
      tone: tx.amount > 0 ? 'up' : tx.amount < 0 ? 'down' : '',
      at: tx.createdAt,
    })
  }
  if (transactions.length === 0) {
    // point_transactions 를 못 읽은 일시적 상황 — 수령 기록으로 대신 채운다.
    for (const claim of claims) {
      historyRows.push({
        id: `claim-${claim.missionKey}-${claim.claimDay}`,
        title: `오늘의 미션 · ${claim.missionKey === 'predict' ? '5분 예측 1회 참여' : '타점 또는 투표 1회'}`,
        sub: `${dayLabelOf(claim.createdAt)} ${clockOf(claim.createdAt)} · 미션 보상`,
        right: `+${fmtPoints(claim.points)}`,
        tone: 'up',
        at: claim.createdAt,
      })
    }
  }
  historyRows.sort((a, b) => b.at - a.at)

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
        {/* v0.9.8 시안 v2 지갑 탭 — 프로필 → 딥블랙 지갑 카드 → 오늘의 미션 → 최근 내역 */}
        <div className="profile">
          {session ? (
            <button type="button" className="av-hit" onClick={onEditProfile} aria-label="프로필 사진 변경">
              <Avatar name={session.nickname} size={44} mine photo={photo} />
            </button>
          ) : (
            <span className="account-avatar av-hit" aria-hidden="true">
              <img className="account-avatar-icon" src={userIcon} alt="" width={24} height={24} draggable={false} />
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
                  로그인하지 않았습니다
                </button>
              )}
              {session ? <ProfileBadge isAdmin={isAdmin} isMember={isMember} labeled /> : null}
            </div>
            <div className="pf-sub">
              {session
                ? `Groon 가입 ${Math.max(1, Math.floor((Date.now() - session.createdAt) / 86_400_000) + 1)}일째 · 디스코드 연동`
                : '디스코드로 로그인하면 닉네임과 설정이 이 기기에 남습니다'}
            </div>
          </div>
        </div>

        <div className="wallet-main">
          <div className="sec-lbl">내 포인트</div>
          <div className="w-num num">
            {wallet ? (
              <>
                <span>{wallet.points.toLocaleString('ko-KR')}</span>
                <small>P</small>
              </>
            ) : (
              <button type="button" className="wallet-login" onClick={onOpenAuth}>
                {session ? '포인트 불러오는 중' : '디스코드로 로그인'}
              </button>
            )}
          </div>
          <div className="w-sub">
            {wallet ? (
              (() => {
                const solAmt = solQuote ? solFromPoints(wallet.points, solQuote.krw) : null
                return (
                  <>
                    ≈ <b className="num">{solAmt !== null ? solAmt.toFixed(3) : '—'}</b> SOL{' '}
                    <span className="muted">· 1 SOL = {solQuote ? solQuote.points.toLocaleString('ko-KR') : '—'}P</span>
                  </>
                )
              })()
            ) : session ? (
              '계정 포인트를 확인하고 있어요'
            ) : (
              '로그인하면 예측 포인트가 보여요'
            )}
          </div>
          <div className="w-stats">
            <div className="w-stat">
              <span>오늘 손익</span>
              {(() => {
                const today = todayNet(bets, Date.now())
                return (
                  <b className={cn('num', today > 0 ? 'up' : today < 0 ? 'down' : '')}>
                    {today === 0 ? '0P' : fmtSignedPoints(today)}
                  </b>
                )
              })()}
            </div>
            <div className="w-stat">
              <span>예측 적중률</span>
              {(() => {
                const summary = summarizeBets(bets)
                return <b className="num">{summary.hitRate === null ? '—' : `${summary.hitRate}%`}</b>
              })()}
            </div>
          </div>
          <div className="w-actions">
            <button type="button" className="exchange-btn" onClick={() => setPayoutOpen(true)}>
              SOL 환전
            </button>
            <div className="w-mini">
              예측 포인트
              <b className="num">{wallet ? fmtPoints(wallet.points) : '—'}</b>
            </div>
          </div>
        </div>

        <button
          type="button"
          className="ex-mission-card"
          onClick={() => setExchangeOpen(true)}
          aria-label={`${EXCHANGE_MISSION_TITLE} 거래소 미션 안내`}
        >
          <span className="exm-copy">
            <span className="exm-kicker">거래소 미션</span>
            <span className="exm-title">
              첫 거래 <b>30,000P</b>
            </span>
            <span className="exm-sub">알파엑스 코드 {ALPHAX_CODE} · 페이백 25%</span>
          </span>
          <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
        </button>

        <button
          type="button"
          className="ex-mission-card ex-connect-card"
          data-exchange="blofin"
          onClick={() => setBlofinOpen(true)}
          aria-label="블로핀 API 연동 설정"
        >
          <span className="exm-copy">
            <span className="exm-kicker">실체결 연동 · {discordId ? connectionStatusLabel(blofinConn) : '미연동'}</span>
            <span className="exm-title">블로핀 API 연동</span>
            <span className="exm-sub">
              {blofinConn?.status === 'connected' && blofinConn.keyLabel
                ? `${blofinConn.keyLabel} · 체결 조회 전용`
                : 'Read-Only · 거래·출금 권한 없이 체결 조회만'}
            </span>
          </span>
          <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
        </button>

        <div className="sec-head">
          <h3>오늘의 미션</h3>
          <span className="sec-note num">{missionProgress.label}</span>
        </div>
        <div className="missions">
          {missions.map((mission) => (
            <div
              key={mission.key}
              className={cn('msn', mission.done && 'done', mission.claimed && 'claimed')}
              data-m={mission.key}
            >
              <span className="mdot" aria-hidden="true" />
              <span className="msn-t">{mission.title}</span>
              {mission.claimed ? (
                <span className="msn-s msn-s--claimed">
                  수령 완료 <b className="num">+{mission.reward}P</b>
                </span>
              ) : mission.canClaim ? (
                <button
                  type="button"
                  className="msn-claim"
                  disabled={missionBusy === mission.key}
                  onClick={() => void runClaim(mission.key)}
                >
                  {missionBusy === mission.key ? '지급 중…' : `받기 +${mission.reward}P`}
                </button>
              ) : (
                <span className="msn-s">
                  {mission.done ? '완료' : `진행 전 · +${mission.reward}P`}
                </span>
              )}
            </div>
          ))}
        </div>

        <div className="sec-head">
          <h3>최근 내역</h3>
          <button type="button" className="text-btn" onClick={() => setHistoryOpen(true)}>
            전체보기
          </button>
        </div>
        <div className="hist">
          {historyRows.length === 0 ? (
            <p className="hist-empty">아직 내역이 없어요</p>
          ) : (
            historyRows.slice(0, 5).map((row) => (
              <div className="h-row" key={row.id}>
                <div className="h-mid">
                  <div className="h-title">{row.title}</div>
                  <div className="h-sub num">{row.sub}</div>
                </div>
                <span className={cn('h-amt num', row.tone)}>{row.right}</span>
              </div>
            ))
          )}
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

        <SettingsSection title="알림">
          <ToggleRow
            label="전체 알림"
            hint={notifyHint}
            checked={settings.notificationsEnabled}
            onChange={onToggleNotifications}
            emphasis
          />
          <ToggleRow
            label="새 타점 알림"
            hint="다른 사람이 타점을 공유하면"
            checked={settings.signalPush}
            onChange={(value) => notifyToggle('signalPush', value)}
            disabled={notifyOff}
          />
          <ToggleRow
            label="새 채팅 알림"
            hint="다른 사람이 채팅을 올리면"
            checked={settings.chatNotify}
            onChange={(value) => notifyToggle('chatNotify', value)}
            disabled={notifyOff}
          />
          <ToggleRow
            label="예측 정산 알림"
            hint="베팅한 예측이 정산되면"
            checked={settings.predictNotify}
            onChange={(value) => notifyToggle('predictNotify', value)}
            disabled={notifyOff}
          />
          <ToggleRow
            label="내 타점 익절·손절 도달"
            hint="내 타점이 목표·손절에 닿으면"
            checked={settings.hitNotify}
            onChange={(value) => notifyToggle('hitNotify', value)}
            disabled={notifyOff}
          />
          <ToggleRow
            label="채팅 답장·멘션"
            hint="내 닉네임이 답장·멘션으로 불리면"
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
              <span className="settings-row-label">테스트 알림</span>
              <span className="settings-row-hint">
                {testing ? '보내는 중…' : '지금 이 기기로 알림을 한 번 보내요'}
              </span>
            </span>
            <ChevronRight size={16} strokeWidth={1.8} className="settings-row-chev" aria-hidden="true" />
          </button>
        </SettingsSection>

        <SettingsSection title="Groon">
          <a className="settings-row settings-row--link" href={DISCORD_URL} target="_blank" rel="noopener noreferrer">
            <span className="settings-row-text">
              <span className="settings-row-label">Groon 디스코드</span>
              <span className="settings-row-hint">커뮤니티 참여하기</span>
            </span>
            <ExternalLink size={16} strokeWidth={1.8} className="settings-row-chev" aria-hidden="true" />
          </a>
          <a className="settings-row settings-row--link" href={ALPHAX_URL} target="_blank" rel="noopener noreferrer">
            <span className="settings-row-text">
              <span className="settings-row-label">AlphaX 가입</span>
              <span className="settings-row-hint">Groon 파트너 링크 · 초대코드 {ALPHAX_CODE}</span>
            </span>
            <ExternalLink size={16} strokeWidth={1.8} className="settings-row-chev" aria-hidden="true" />
          </a>
          <button
            type="button"
            className="settings-row settings-row--link"
            data-bf-entry
            onClick={() => setBlofinOpen(true)}
            aria-label="블로핀 API 연동 설정"
          >
            <span className="settings-row-text">
              <span className="settings-row-label">블로핀 API 연동</span>
              <span className="settings-row-hint">Read-Only · {discordId ? connectionStatusLabel(blofinConn) : '미연동'}</span>
            </span>
            <ChevronRight size={16} strokeWidth={1.8} className="settings-row-chev" aria-hidden="true" />
          </button>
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
          Groon · OKX 무기한 시세 · {isSupabaseConfigured ? '실시간 동기화' : '이 기기에만 저장됨'}
        </p>
      </div>

      <PayoutSheet
        open={payoutOpen}
        wallet={wallet}
        payouts={payouts}
        onClose={() => setPayoutOpen(false)}
        onSubmit={submitPayout}
      />
      <BetHistorySheet
        open={historyOpen}
        bets={bets}
        onClose={() => setHistoryOpen(false)}
        now={Date.now()}
      />
      <ExchangeMissionSheet open={exchangeOpen} onClose={() => setExchangeOpen(false)} />
      <BloFinConnectSheet
        open={blofinOpen}
        onClose={() => setBlofinOpen(false)}
        authed={!!session}
        onRequireLogin={onOpenAuth}
        onConnectionChange={setBlofinConn}
      />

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
