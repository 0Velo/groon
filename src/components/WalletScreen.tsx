import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BadgeCheck, ChevronRight, FlaskConical, RefreshCw, ShieldCheck, X, Zap } from 'lucide-react'
import type { Session } from '../lib/auth'
import { cn } from '../lib/format'
import { pushToast } from '../lib/toast'
import { useMarket } from '../hooks/useMarket'
import { useTradePrivacy } from '../hooks/useTradePrivacy'
import { useValueFlash, type FlashTone } from '../hooks/useValueFlash'
import { TRADE_HIDDEN_SHARE_MESSAGE } from '../lib/privacy'
import { applyLivePrices, type LivePosition } from '../lib/exchanges/livePnl'
import {
  bloFinPollIntervalMs,
  shouldPollBloFinSync,
  shouldSyncOnFocus,
  shouldWatchBloFinFills,
  shouldWatchFillsOnFocus,
} from '../lib/exchanges/liveSync'
import { useBloFinLiveFills } from '../hooks/useBloFinLiveFills'
import {
  fillTradeIdOf,
  liveFillGroonInstId,
  liveFillLabelOf,
  liveFillNameOf,
  liveFillToastMessage,
} from '../lib/exchanges/liveFills'
import { baseOf } from '../lib/symbols'
import { DAILY_MISSIONS, kstDayKey, kstDayStart, missionProgressOf, readLocalMissionClaims, writeLocalMissionClaim, type MissionKey } from '../lib/missions'
import { claimDailyMission, loadPointTransactions, loadTodayMissionClaims, type MissionClaim, type PointTransaction } from '../lib/missionsApi'
import { EXCHANGE_MISSION_TITLE, liveExchanges } from '../lib/exchangeMission'
import { fmtPoints, fmtSignedPoints, loadPredictionFeed, summarizeBets, todayNet, type MyBet, type PointWallet } from '../lib/predictions'
import {
  bloFinNumber,
  formatPnlPercent,
  formatSignedUsdt,
  formatUsdt,
  bloFinToGroonInstId,
  type BloFinSyncSnapshot,
} from '../lib/exchanges/blofin'
import {
  connectionStateOf,
  connectionStatusLabel,
  formatSyncTime,
  loadExchangeConnections,
  shareErrorMessage,
  shareVerifiedTrade,
  syncBloFinAccount,
  syncErrorMessage,
  type ConnectionError,
  type ExchangeConnection,
} from '../lib/exchanges/blofinConnection'
import {
  verifiedShareFromFill,
  verifiedShareFromPosition,
  verifiedShareRequestOf,
  type VerifiedShareTarget,
} from '../lib/exchanges/verifiedShare'
import { loadMyUidVerifications, uidVerificationSummary } from '../lib/uidVerification'
import type { FeedItem } from '../lib/types'
import { BetHistorySheet } from './PredictSheets'
import { ExchangeMissionSheet } from './ExchangeMissionSheet'
import { BloFinConnectSheet } from './BloFinConnectSheet'
import { LighterBuilderSheet } from './LighterBuilderSheet'
import { UidVerificationSheet } from './UidVerificationSheet'

interface WalletScreenProps {
  variant: 'pane' | 'sheet'
  hidden?: boolean
  session: Session | null
  onOpenAuth: () => void
  feedItems?: FeedItem[]
  myName?: string
  /** 실체결 공유 성공 후 피드 다시 읽기 (v0.11.0). */
  onFeedReload?: () => void
  /** 내 계정 인증 뱃지 여부 (v0.11.0). */
  isMember?: boolean | null
  /** 지금 지갑 탭 또는 피드 탭을 보고 있는가 — BloFin 포지션 폴링 조건 (v0.12.2). */
  liveActive?: boolean
  /** v0.14.0 — 데모 트레이딩 연습장 열기 (지갑 1탭 진입). */
  onOpenDemo?: () => void
}

/**
 * Groon v0.10.4 — 지갑 탭 (자산·보상 전용).
 *   ① BloFin 실제 잔고 · 열린 포지션 딥블랙 카드 (blofin-sync Edge Function)
 *   ② Groon 포인트 & 최근 내역
 *   ③ 오늘의 미션 (+500P × 2)
 *   ④ 거래소 첫 거래 미션 (30,000P) 카드
 * 환전 UI 는 제거된 상태(환전은 일단 빼놓고) — 기존 DB·봇 데이터는 그대로 둔다.
 */
export function WalletScreen({
  variant,
  hidden,
  session,
  onOpenAuth,
  feedItems = [],
  myName = '',
  onFeedReload,
  isMember = null,
  liveActive,
  onOpenDemo,
}: WalletScreenProps) {
  const { prices, ensureTicker } = useMarket()
  const bloActive = liveActive ?? (variant === 'pane' && !hidden)
  const [wallet, setWallet] = useState<PointWallet | null>(null)
  const [bets, setBets] = useState<MyBet[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [exchangeOpen, setExchangeOpen] = useState(false)
  const [blofinOpen, setBlofinOpen] = useState(false)
  const [lighterOpen, setLighterOpen] = useState(false)
  const [uidOpen, setUidOpen] = useState(false)
  const [uidSummary, setUidSummary] = useState('미인증')

  // BloFin 실제 잔고 (v0.10.4)
  const [blofinConn, setBlofinConn] = useState<ExchangeConnection | null>(null)
  const [blofinChecking, setBlofinChecking] = useState(false)
  const [blofinSnapshot, setBlofinSnapshot] = useState<BloFinSyncSnapshot | null>(null)
  const [blofinSyncing, setBlofinSyncing] = useState(false)
  const [blofinError, setBlofinError] = useState<ConnectionError | null>(null)
  // 실체결 1탭 공유 상태 (v0.11.0)
  const [sharingKey, setSharingKey] = useState<string | null>(null)
  const [sharedKeys, setSharedKeys] = useState<string[]>([])
  // v0.12.2 — 프라이버시 숨김 상태 · 실시간 PnL 폴링 가드
  const tradePrivacy = useTradePrivacy(session ? session.discordId ?? session.email : null)
  const syncingRef = useRef(false)
  const lastSyncAtRef = useRef(0)
  const connRef = useRef<ExchangeConnection | null>(null)
  connRef.current = blofinConn

  // 오늘의 미션 — 서버 수령 기록 · 포인트 내역 · 로컬 폴백 (v0.10.0)
  const [claims, setClaims] = useState<MissionClaim[]>([])
  const [transactions, setTransactions] = useState<PointTransaction[]>([])
  const [localClaims, setLocalClaims] = useState<MissionKey[]>(() => readLocalMissionClaims())
  const [missionBusy, setMissionBusy] = useState<MissionKey | null>(null)
  const [missionUnavailable, setMissionUnavailable] = useState(false)
  const autoClaimedRef = useRef<Set<string>>(new Set())
  const missionBusyRef = useRef(false)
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
    })
    refreshMissions()
  }

  // 내 UID 인증 상태 한 줄 — 지갑 탭 카드용 (v0.11.0).
  useEffect(() => {
    if (variant !== 'pane' || hidden) return
    if (!discordId) {
      setUidSummary('미인증')
      return
    }
    let alive = true
    void loadMyUidVerifications(discordId).then((list) => {
      if (!alive) return
      const verified = list.find((item) => item.status === 'verified')
      const pending = list.find((item) => item.status === 'pending')
      const picked = verified ?? pending ?? list[0] ?? null
      setUidSummary(picked ? uidVerificationSummary(picked) : '미인증')
    })
    return () => {
      alive = false
    }
  }, [variant, hidden, discordId, uidOpen])

  useEffect(() => {
    if (variant !== 'pane' || hidden) return
    let alive = true
    void loadPredictionFeed(discordId).then((feed) => {
      if (!alive) return
      setWallet(feed.mode === 'server' ? feed.wallet : null)
      setBets(feed.mode === 'server' ? feed.bets : [])
    })
    return () => {
      alive = false
    }
  }, [variant, hidden, discordId])

  const runBloFinSync = useCallback(async (connection: ExchangeConnection | null) => {
    if (!connection || connection.status !== 'connected') return
    if (syncingRef.current) return
    syncingRef.current = true
    setBlofinSyncing(true)
    setBlofinError(null)
    const result = await syncBloFinAccount()
    syncingRef.current = false
    setBlofinSyncing(false)
    lastSyncAtRef.current = Date.now()
    if (result.error || !result.snapshot) {
      setBlofinError(result.error ?? 'NETWORK')
      return
    }
    setBlofinSnapshot(result.snapshot)
    setBlofinConn((prev) =>
      prev
        ? { ...prev, lastSyncAt: result.snapshot!.syncedAt, lastSyncStatus: 'ok' }
        : prev,
    )
  }, [])

  // 연동 상태 조회 → 연동돼 있으면 실제 잔고·열린 포지션을 바로 동기화한다.
  // v0.12.2 — 지갑 탭·피드 탭을 보고 있을 때(bloActive)만 읽는다.
  useEffect(() => {
    if (variant !== 'pane' || !bloActive) return
    if (!discordId) {
      setBlofinConn(null)
      setBlofinSnapshot(null)
      setBlofinChecking(false)
      return
    }
    let alive = true
    setBlofinChecking(true)
    void loadExchangeConnections().then((list) => {
      if (!alive) return
      const found = list.find((item) => item.exchange === 'blofin') ?? null
      setBlofinConn(found)
      setBlofinChecking(false)
      if (found?.status === 'connected') void runBloFinSync(found)
    })
    return () => {
      alive = false
    }
  }, [variant, bloActive, discordId, runBloFinSync])

  // v0.12.2 — 포지션 보유 시 20초 간격 동기화 · 탭 포커스/복귀 시 즉시 1회 · document.hidden 이면 정지.
  // v0.14.0 — 포지션 0건이어도 연동 상태면 30초 간격으로 신규 체결을 감시한다(미연동·비활성·숨김 0요청).
  const blofinPositionCount = blofinSnapshot?.positions.length ?? 0
  useEffect(() => {
    if (variant !== 'pane' || !bloActive || !discordId) return
    const connection = blofinConn
    if (!connection || connection.status !== 'connected') return
    let timer = 0
    let stopped = false
    const isHidden = () => typeof document !== 'undefined' && document.hidden
    const conditions = (hiddenNow: boolean) => ({
      connected: true,
      positionCount: blofinPositionCount,
      active: bloActive,
      hidden: hiddenNow,
    })
    const watchConditions = (hiddenNow: boolean) => ({ connected: true, active: bloActive, hidden: hiddenNow })
    const canPoll = (hiddenNow: boolean) =>
      blofinPositionCount > 0
        ? shouldPollBloFinSync(conditions(hiddenNow))
        : shouldWatchBloFinFills(watchConditions(hiddenNow))
    const shouldFocusSync = () =>
      blofinPositionCount > 0
        ? shouldSyncOnFocus(conditions(false), lastSyncAtRef.current, Date.now())
        : shouldWatchFillsOnFocus(watchConditions(false), lastSyncAtRef.current, Date.now())
    const schedule = () => {
      window.clearTimeout(timer)
      if (stopped) return
      if (!canPoll(isHidden())) return
      timer = window.setTimeout(() => {
        if (stopped) return
        if (isHidden()) return // 복귀(visibilitychange)를 기다린다
        void runBloFinSync(connRef.current)
        schedule()
      }, bloFinPollIntervalMs(blofinPositionCount))
    }
    schedule()
    const onVisibility = () => {
      if (isHidden()) {
        window.clearTimeout(timer)
        return
      }
      if (shouldFocusSync()) void runBloFinSync(connRef.current)
      schedule()
    }
    const onFocus = () => {
      if (isHidden()) return
      if (shouldFocusSync()) void runBloFinSync(connRef.current)
      schedule()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)
    return () => {
      stopped = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
    }
  }, [variant, bloActive, discordId, blofinConn, blofinPositionCount, runBloFinSync])

  // v0.12.2 — 포지션 종목 OKX 실시간 시세 구독(WS) → 새로고침 없이 PnL·ROI·청산가 갱신.
  const positionKey = (blofinSnapshot?.positions ?? []).map((p) => p.instId).join(',')
  useEffect(() => {
    for (const instId of positionKey ? positionKey.split(',') : []) {
      ensureTicker(bloFinToGroonInstId(instId))
    }
  }, [positionKey, ensureTicker])

  const liveSnapshot = useMemo(
    () => (blofinSnapshot ? applyLivePrices(blofinSnapshot, prices) : null),
    [blofinSnapshot, prices],
  )

  // v0.14.0 — 신규 체결 감지(클라이언트): 첫 스냅샷은 기준선, 이후 새 tradeId 만 카드·토스트로.
  const liveFillsState = useBloFinLiveFills(blofinConn?.status === 'connected' ? discordId : null, blofinSnapshot)
  useEffect(() => {
    const latest = liveFillsState.latest
    if (!latest) return
    pushToast(liveFillToastMessage(latest), 'success')
    ensureTicker(liveFillGroonInstId(latest))
  }, [liveFillsState.latest, ensureTicker])
  const liveFillInstKey = liveFillsState.liveFills.map((fill) => liveFillGroonInstId(fill)).join(',')
  useEffect(() => {
    if (!liveFillInstKey) return
    for (const id of [...new Set(liveFillInstKey.split(','))]) ensureTicker(id)
  }, [liveFillInstKey, ensureTicker])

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

  /* ---------- 오늘의 미션 · 포인트 내역 (v0.10.0) ---------- */
  const now = Date.now()
  const todayKey = kstDayKey(now)
  const todayFrom = kstDayStart(now)
  const serverMode = Boolean(discordId)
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

  /* ---------- 최근 내역 (베팅 정산 · 포인트 지급 · 미션 보상) ---------- */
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

  /* ---------- BloFin 카드 파생 상태 ---------- */
  const bloState = blofinChecking ? 'checking' : connectionStateOf(blofinConn)
  const bloConnected = bloState === 'connected'
  const bloStatusLabel = bloState === 'checking' ? '확인 중' : connectedLabelOf(blofinConn)
  // v0.12.2 — OKX 실시간 시세를 반영한 미실현 PnL·총 자산 (새로고침 없이 갱신)
  const pnl = liveSnapshot?.liveUnrealizedPnl ?? 0
  const totalEquity = liveSnapshot?.liveEquity ?? 0
  const pnlFlash = useValueFlash(liveSnapshot ? pnl : null)
  const totalFlash = useValueFlash(liveSnapshot ? totalEquity : null)

  /** 실체결 1탭 공유 — 서버가 BloFin 포지션/체결을 다시 조회해 검증한 뒤 피드에 올린다. */
  const shareVerified = async (target: VerifiedShareTarget) => {
    if (sharingKey) return
    if (tradePrivacy.hidden) {
      pushToast(TRADE_HIDDEN_SHARE_MESSAGE, 'error')
      return
    }
    setSharingKey(target.key)
    const result = await shareVerifiedTrade(verifiedShareRequestOf(target))
    setSharingKey(null)
    if (result.error) {
      pushToast(shareErrorMessage(result.error), result.error === 'DUPLICATE' ? 'success' : 'error')
      if (result.error === 'DUPLICATE') setSharedKeys((prev) => (prev.includes(target.key) ? prev : [...prev, target.key]))
      return
    }
    setSharedKeys((prev) => (prev.includes(target.key) ? prev : [...prev, target.key]))
    const sent = result.push?.sent ?? 0
    pushToast(sent > 0 ? `실체결 타점을 공유했어요 · 팔로워 ${sent}명에게 알림` : '실체결 타점을 공유했어요', 'success')
    onFeedReload?.()
  }

  return (
    <section
      className={variant === 'pane' ? `pane wallet-pane settings-pane${hidden ? ' is-hidden' : ''}` : 'settings-sheet'}
      aria-hidden={variant === 'pane' && hidden ? true : undefined}
      data-wallet-pane
    >
      {variant === 'pane' ? (
        <header className="settings-head">
          <h1 className="settings-title">지갑</h1>
        </header>
      ) : null}

      <div className="settings-scroll">
        {/* ① 블로핀 실제 잔고 · 열린 포지션 */}
        <section className="bfb-card" data-bfba-card data-status={bloState} aria-label="블로핀 실제 잔고">
          <header className="bfb-head">
            <div className="bfb-title-row">
              <span className="bfb-kicker">블로핀 실제 잔고</span>
              <span className={cn('bfb-chip', `is-${bloState}`)} data-bfba-status>
                {bloStatusLabel}
              </span>
            </div>
            {bloConnected ? (
              <button
                type="button"
                className="bfb-refresh"
                data-bfba-refresh
                onClick={() => void runBloFinSync(blofinConn)}
                disabled={blofinSyncing}
                aria-label="블로핀 잔고 새로고침"
              >
                <RefreshCw size={12} strokeWidth={2.4} className={blofinSyncing ? 'is-spin' : undefined} aria-hidden="true" />
                {blofinSyncing ? '불러오는 중' : '새로고침'}
              </button>
            ) : null}
          </header>

          {bloConnected ? (
            <>
              <div className="bfb-total">
                <span>총 자산{liveSnapshot?.live ? ' · 실시간' : ''}</span>
                <div className={cn('bfb-total-num num', totalFlash)} data-bfba-total>
                  {liveSnapshot ? formatUsdt(totalEquity) : blofinSyncing ? '불러오는 중…' : '—'}
                </div>
              </div>
              <div className="bfb-stats">
                <div className="bfb-stat">
                  <span>가용 잔고</span>
                  <b className="num" data-bfba-available>
                    {liveSnapshot ? formatUsdt(liveSnapshot.available) : '—'}
                  </b>
                </div>
                <div className="bfb-stat">
                  <span>미실현 손익</span>
                  <b
                    className={cn('num', pnl > 0 ? 'up' : pnl < 0 ? 'down' : '', pnlFlash, pnl > 0 ? 'is-up' : pnl < 0 ? 'is-down' : '')}
                    data-bfba-pnl
                  >
                    {liveSnapshot ? formatSignedUsdt(pnl) : '—'}
                  </b>
                </div>
              </div>

              {blofinError ? (
                <p className="bfb-error" role="alert">
                  {syncErrorMessage(blofinError)}
                </p>
              ) : null}

              {liveSnapshot ? (
                <div className="bfb-positions" data-bfba-positions>
                  <div className="bfb-pos-head">
                    현재 열린 포지션 <b className="num">{liveSnapshot.positions.length}</b>
                    {liveSnapshot.live ? (
                      <span className="bfb-live-tag" data-bfba-live>
                        <span className="bfb-live-dot" aria-hidden="true" />
                        실시간
                      </span>
                    ) : null}
                  </div>
                  {liveSnapshot.positions.length === 0 ? (
                    <p className="bfb-empty">열린 포지션이 없어요</p>
                  ) : (
                    <ul className="bfb-pos-list">
                      {liveSnapshot.positions.map((position) => {
                        const target = verifiedShareFromPosition(position)
                        const done = target ? sharedKeys.includes(target.key) : false
                        const busy = target ? sharingKey === target.key : false
                        return (
                          <BloFinPositionRow
                            key={position.positionId || `${position.instId}-${position.side}`}
                            position={position}
                            target={target}
                            done={done}
                            busy={busy}
                            onShare={() => { if (target) void shareVerified(target) }}
                          />
                        )
                      })}
                    </ul>
                  )}
                </div>
              ) : null}

              {blofinSnapshot && blofinSnapshot.fills.length > 0 ? (
                <div className="bfb-positions bfb-fills" data-bfba-fills>
                  <div className="bfb-pos-head">
                    최근 체결 <b className="num">{blofinSnapshot.fills.length}</b>
                  </div>
                  <ul className="bfb-pos-list">
                    {blofinSnapshot.fills.slice(0, 5).map((fill) => {
                      const target = verifiedShareFromFill(fill)
                      const done = target ? sharedKeys.includes(target.key) : false
                      const busy = target ? sharingKey === target.key : false
                      return (
                        <li className="bfb-pos bfb-fill" key={String(fill.tradeId || `${fill.instId}-${fill.ts}`)}>
                          <span className="bfb-pos-inst">{fill.instId}</span>
                          <span className={cn('bfb-side', target?.side ?? 'long')}>
                            {(target?.side ?? 'long') === 'long' ? '롱' : '숏'}
                          </span>
                          <span className="bfb-lev num">{target?.leverage ?? 1}x</span>
                          <span className="bfb-roi num">{fill.fillPrice}</span>
                          {target ? (
                            <button
                              type="button"
                              className={cn('bfb-share-btn', done && 'is-done')}
                              data-bfba-share="fill"
                              disabled={busy || done}
                              onClick={() => void shareVerified(target)}
                            >
                              {busy ? '공유 중…' : done ? '공유됨' : '실체결 공유'}
                            </button>
                          ) : null}
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ) : null}

              <div className="bfb-foot">
                <span data-bfba-sync>
                  {blofinSyncing
                    ? '블로핀에서 잔고를 불러오는 중…'
                    : blofinConn?.lastSyncAt
                      ? `${liveSnapshot?.live ? '실시간 OKX 시세 · ' : ''}마지막 동기화 ${formatSyncTime(blofinConn.lastSyncAt)}`
                      : '아직 동기화 전'}
                </span>
                <span className="bfb-readonly-inline">
                  <ShieldCheck size={11} strokeWidth={2.2} aria-hidden="true" />
                  Read-Only
                </span>
              </div>
            </>
          ) : (
            <>
              <p className="bfb-sub">블로핀 API를 연동하면 실제 총 자산·가용 잔고·열린 포지션을 여기에 바로 보여 드려요.</p>
              <p className="bfb-readonly">
                <ShieldCheck size={12} strokeWidth={2.2} aria-hidden="true" />
                거래·출금 권한 없이 조회만 합니다
              </p>
              <button
                type="button"
                className="bfb-connect-btn"
                data-bfba-connect
                onClick={() => setBlofinOpen(true)}
              >
                API 연동하고 잔고 보기
              </button>
            </>
          )}
        </section>

        {/* v0.14.0 — 신규 체결 즉시 피드 카드 (새 tradeId 만 · 실체결 1탭 공유) */}
        {liveFillsState.liveFills.length > 0 ? (
          <section className="live-fill-card" data-live-fill-card aria-label="방금 체결">
            <header className="lf-head">
              <span className="lf-kicker">
                <span className="lf-dot" aria-hidden="true" />
                방금 체결
              </span>
              <span className="lf-count num">{liveFillsState.liveFills.length}건</span>
            </header>
            <ul className="lf-list">
              {liveFillsState.liveFills.map((fill) => {
                const tradeId = fillTradeIdOf(fill) ?? ''
                const target = verifiedShareFromFill(fill)
                const done = target ? sharedKeys.includes(target.key) : false
                const busy = target ? sharingKey === target.key : false
                const nameKo = liveFillNameOf(fill)
                const base = baseOf(liveFillGroonInstId(fill))
                const label = liveFillLabelOf(fill)
                const price = bloFinNumber(fill.fillPrice, 0)
                return (
                  <li className="lf-row" key={tradeId} data-live-fill-row>
                    <span className="lf-main">
                      <b>{base}</b>
                      {nameKo !== base ? <em className="lf-name">{nameKo}</em> : null}
                      <span className={cn('bfb-side', target?.side ?? 'long')}>{(target?.side ?? 'long') === 'long' ? '롱' : '숏'}</span>
                      <span className="lf-lev num">{(target?.leverage ?? 1)}x</span>
                      <span className="lf-price num">{price > 0 ? price : '—'}</span>
                    </span>
                    <span className="lf-actions">
                      {target ? (
                        <button
                          type="button"
                          className={cn('bfb-share-btn', done && 'is-done')}
                          data-live-fill-share
                          disabled={busy || done}
                          onClick={() => void shareVerified(target)}
                        >
                          {busy ? '공유 중…' : done ? '공유됨' : '실체결 공유'}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="lf-dismiss"
                        aria-label={`${label} 새 체결 카드 닫기`}
                        onClick={() => liveFillsState.dismiss(tradeId)}
                      >
                        <X size={13} strokeWidth={2.2} aria-hidden="true" />
                      </button>
                    </span>
                  </li>
                )
              })}
            </ul>
          </section>
        ) : null}

        {/* v0.14.0 — 데모 트레이딩 연습장 1탭 진입 */}
        <button
          type="button"
          className="demo-entry-card"
          data-wallet-demo-entry
          onClick={() => onOpenDemo?.()}
          aria-label="데모 트레이딩 연습장 열기"
        >
          <span className="demo-entry-icon" aria-hidden="true">
            <FlaskConical size={18} strokeWidth={2} />
          </span>
          <span className="demo-entry-text">
            <b>데모 트레이딩 연습장</b>
            <span>실제 돈 0원 · 10,000 USDT로 롱/숏 연습</span>
          </span>
          <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
        </button>

        {/* v0.15.0 — Lighter 빌더 연동 (안전 잠금 · 읽기·준비 모드) */}
        <button
          type="button"
          className="demo-entry-card lighter-entry-card"
          data-wallet-lighter-entry
          onClick={() => setLighterOpen(true)}
          aria-label="Lighter 빌더 연동 열기"
        >
          <span className="demo-entry-icon" aria-hidden="true">
            <Zap size={18} strokeWidth={2} />
          </span>
          <span className="demo-entry-text">
            <b>Lighter 빌더 연동</b>
            <span>Perp DEX · 빌더 수수료 0.03% · 안전 잠금</span>
          </span>
          <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
        </button>

        {/* 거래소 UID 인증 카드 (v0.11.0) */}
        <button
          type="button"
          className="uid-entry-card"
          data-wallet-uid-entry
          onClick={() => setUidOpen(true)}
          aria-label="거래소 UID 인증 신청·상태 보기"
        >
          <span className="uid-entry-icon" aria-hidden="true">
            {isMember ? <BadgeCheck size={18} strokeWidth={2.1} /> : <ShieldCheck size={18} strokeWidth={1.9} />}
          </span>
          <span className="uid-entry-text">
            <b>거래소 UID 인증</b>
            <span data-wallet-uid-summary>{isMember ? '인증 완료 · 인증 뱃지 적용됨' : uidSummary}</span>
          </span>
          <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
        </button>

        {/* ② Groon 포인트 */}
        <div className="wallet-main" data-wallet-points>
          <div className="sec-lbl">내 Groon 포인트</div>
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
          {!session ? (
            <p className="w-login-hint">디스코드로 로그인하면 예측 포인트와 미션이 서버에 쌓여요.</p>
          ) : null}
        </div>

        {/* ② 최근 내역 */}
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

        {/* ③ 오늘의 미션 */}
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

        {/* ④ 거래소 첫 거래 미션 — BloFin 코드 공개 전까지 준비 중으로만 표시 */}
        <button
          type="button"
          className="ex-mission-card"
          data-wallet-exchange-mission
          onClick={() => setExchangeOpen(true)}
          aria-label={`${EXCHANGE_MISSION_TITLE} 거래소 미션 안내`}
        >
          <span className="exm-copy">
            <span className="exm-kicker">거래소 미션</span>
            {liveExchanges().length > 0 ? (
              <>
                <span className="exm-title">
                  첫 거래 <b>30,000P</b>
                </span>
                <span className="exm-sub">
                  {liveExchanges()[0].name} 코드 {liveExchanges()[0].code} · 페이백 {liveExchanges()[0].payoutPct}%
                </span>
              </>
            ) : (
              <>
                <span className="exm-title">
                  블로핀 첫 거래 <b>준비 중</b>
                </span>
                <span className="exm-sub">30,000P · BloFin 초대코드 공개 전</span>
              </>
            )}
          </span>
          <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
        </button>

        <p className="settings-foot">
          Groon · OKX 무기한 시세 · 포인트는 예측·미션 보상으로만 쌓여요
        </p>
      </div>

      <BetHistorySheet open={historyOpen} bets={bets} onClose={() => setHistoryOpen(false)} now={Date.now()} />
      <ExchangeMissionSheet
        open={exchangeOpen}
        onClose={() => setExchangeOpen(false)}
        session={session}
        isMember={isMember}
        onRequireLogin={onOpenAuth}
      />
      <UidVerificationSheet
        open={uidOpen}
        onClose={() => setUidOpen(false)}
        session={session}
        isMember={isMember}
        onRequireLogin={onOpenAuth}
      />
      <LighterBuilderSheet open={lighterOpen} onClose={() => setLighterOpen(false)} />
      <BloFinConnectSheet
        open={blofinOpen}
        onClose={() => setBlofinOpen(false)}
        authed={!!session}
        onRequireLogin={onOpenAuth}
        onConnectionChange={(next) => {
          setBlofinConn(next)
          if (next?.status === 'connected') {
            void runBloFinSync(next)
          } else {
            setBlofinSnapshot(null)
            setBlofinError(null)
          }
        }}
      />
    </section>
  )
}

function connectedLabelOf(connection: ExchangeConnection | null): string {
  return connection ? connectionStatusLabel(connection) : connectionStatusLabel(null)
}

/** 청산가·진입가 — 불필요한 0 없이 짧게. */
function compactUsdtPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return '—'
  if (value >= 1000) return value.toLocaleString('en-US', { maximumFractionDigits: 1 })
  if (value >= 1) return value.toLocaleString('en-US', { maximumFractionDigits: 3 })
  return value.toLocaleString('en-US', { maximumFractionDigits: 5 })
}

interface BloFinPositionRowProps {
  position: LivePosition
  target: VerifiedShareTarget | null
  done: boolean
  busy: boolean
  onShare: () => void
}

/**
 * 지갑 탭 열린 포지션 한 줄 (v0.12.2).
 * OKX 실시간 시세로 계산한 미실현 PnL·ROI 가 바뀔 때미세한 상승/하락 플래시를 준다.
 */
function BloFinPositionRow({ position, target, done, busy, onShare }: BloFinPositionRowProps) {
  const roi = position.liveRoi ?? position.unrealizedPnlRatio
  const pnl = position.livePnl
  const roiFlash = useValueFlash(position.liveRoi)
  const pnlFlash = useValueFlash(pnl)
  const roiTone = (roi ?? 0) > 0 ? 'up' : (roi ?? 0) < 0 ? 'down' : ''
  const pnlTone = pnl > 0 ? 'up' : pnl < 0 ? 'down' : ''
  const flashClass = (tone: FlashTone) => (tone ? tone : '')
  return (
    <li className="bfb-pos bfb-pos--live" data-bfba-position>
      <div className="bfb-pos-top">
        <span className="bfb-pos-inst">{position.instId}</span>
        <span className={cn('bfb-side', position.side)}>{position.side === 'long' ? '롱' : '숏'}</span>
        <span className="bfb-lev num">{position.leverage}x</span>
        <span className={cn('bfb-roi num', roiTone, flashClass(roiFlash))} data-bfba-roi>
          {formatPnlPercent(roi)}
        </span>
        {target ? (
          <button
            type="button"
            className={cn('bfb-share-btn', done && 'is-done')}
            data-bfba-share="position"
            disabled={busy || done}
            onClick={onShare}
          >
            {busy ? '공유 중…' : done ? '공유됨' : '실체결 공유'}
          </button>
        ) : null}
      </div>
      <div className="bfb-pos-sub num">
        <span className={cn('bfb-pos-pnl', pnlTone, flashClass(pnlFlash))} data-bfba-pos-pnl>
          {formatSignedUsdt(pnl)}
        </span>
        <span>진입 {compactUsdtPrice(position.entryPrice)}</span>
        <span data-bfba-liq>청산가 {compactUsdtPrice(position.liquidationPrice)}</span>
      </div>
    </li>
  )
}
