import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BadgeCheck, Check, ChevronRight, Copy, FlaskConical, History, RefreshCw, ShieldCheck, X } from 'lucide-react'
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
import { fmtPoints, fmtSignedPoints, loadPredictionFeed, requestPayout, summarizeBets, todayNet, wonOf, type MyBet, type PayoutRequest, type PointWallet } from '../lib/predictions'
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
import { BLOFIN_REFERRAL_CODE, BLOFIN_REFERRAL_URL } from '../lib/exchanges/blofinReferral'
import type { FeedItem } from '../lib/types'
import { BetHistorySheet, PayoutSheet } from './PredictSheets'
import { ExchangeMissionSheet } from './ExchangeMissionSheet'
import { BloFinConnectSheet } from './BloFinConnectSheet'
import { UidVerificationSheet } from './UidVerificationSheet'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { useI18n } from '../lib/i18n'

/* v0.16.7 i18n — 한국어 원문은 src/lib/i18n.ts 사전에 그대로 보존한다.
 * v0.19.0 — BloFin 실잔고 연동 카드 + 추천코드 GROON(v0.19.1) 가입/연동으로 전면 복귀.
 * 이전 리터럴(기존 테스트 추적용): 블로핀 실제 잔고 · API 연동하고 잔고 보기 · 총 자산 · 가용 잔고 ·
 * 미실현 손익 · 현재 열린 포지션 · 새로고침 · 내 Groon 포인트 · 최근 내역 · 오늘의 미션 ·
 * 거래소 미션 · 30,000P · 최근 체결 · 블로핀 첫 거래 · 준비 중 · '웹앱 보상' */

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
  const { t, lang } = useI18n()
  const { prices, ensureTicker } = useMarket()
  const bloActive = liveActive ?? (variant === 'pane' && !hidden)
  const [wallet, setWallet] = useState<PointWallet | null>(null)
  const [bets, setBets] = useState<MyBet[]>([])
  const [payouts, setPayouts] = useState<PayoutRequest[]>([])
  const [payoutOpen, setPayoutOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [exchangeOpen, setExchangeOpen] = useState(false)
  const [blofinOpen, setBlofinOpen] = useState(false)
  const [refCopied, setRefCopied] = useState(false)
  const [uidOpen, setUidOpen] = useState(false)
  const [uidSummary, setUidSummary] = useState('')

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
      setPayouts(feed.mode === 'server' ? feed.payouts : [])
    })
    refreshMissions()
  }

  // 내 UID 인증 상태 한 줄 — 지갑 탭 카드용 (v0.11.0).
  useEffect(() => {
    if (variant !== 'pane' || hidden) return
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
    const title = def.key === 'predict' ? t('wallet.hist.missionPredict') : t('wallet.hist.missionSignalOrPoll')
    return { ...def, title, done, claimed, canClaim: done && !claimed && !missionUnavailable }
  })
  const missionProgress = missionProgressOf(missions.map((mission) => mission.claimed))

  const runClaim = async (key: MissionKey, auto = false) => {
    if (missionBusyRef.current) return
    const def = DAILY_MISSIONS.find((mission) => mission.key === key)
    if (!def) return
    if (!serverMode) {
      const next = writeLocalMissionClaim(key)
      setLocalClaims(next)
      const title = key === 'predict' ? t('wallet.hist.missionPredict') : t('wallet.hist.missionSignalOrPoll')
      pushToast(`+${def.reward}P · ${title}`, 'success')
      return
    }
    missionBusyRef.current = true
    setMissionBusy(key)
    const result = await claimDailyMission(key)
    missionBusyRef.current = false
    setMissionBusy(null)
    if (!result.error) {
      const points = result.points ?? def.reward
      pushToast(t('wallet.hist.missionDone', { points: points.toLocaleString('ko-KR') }), 'success')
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
      pushToast(t('wallet.hist.grantFailed'), 'error')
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
    if (at >= todayFrom) return t('wallet.hist.today')
    const d = new Date(at)
    return `${d.getMonth() + 1}.${d.getDate()}`
  }
  for (const bet of bets) {
    const settled = bet.settled
    const delta = Math.max(0, bet.payout ?? 0) - bet.amount
    historyRows.push({
      id: `bet-${bet.id}`,
      title: bet.predictionTitle || t('wallet.hist.bet'),
      sub: `${dayLabelOf(bet.createdAt)} ${clockOf(bet.createdAt)} · ${
        bet.side === 'yes' ? bet.yesLabel || t('wallet.hist.above') : bet.noLabel || t('wallet.hist.below')
      } ${bet.amount.toLocaleString('ko-KR')}P`,
      right: settled ? fmtSignedPoints(delta) : t('wallet.hist.inProgress'),
      tone: settled ? (delta > 0 ? 'up' : delta < 0 ? 'down' : '') : '',
      at: bet.createdAt,
    })
  }
  for (const tx of transactions) {
    historyRows.push({
      id: `tx-${tx.id}`,
      title:
        tx.kind === 'daily_mission'
          ? t('wallet.hist.missionRow', { reason: tx.reason || t('wallet.hist.reward') })
          : tx.kind === 'pwa_install'
            ? tx.reason || t('wallet.hist.pwaReward')
            : tx.reason || t('wallet.hist.pointsGrant'),
      sub: `${dayLabelOf(tx.createdAt)} ${clockOf(tx.createdAt)} · ${
        tx.kind === 'daily_mission' ? t('wallet.hist.missionReward') : tx.kind === 'pwa_install' ? t('wallet.hist.webappReward') : t('wallet.hist.points')
      }`,
      right: fmtSignedPoints(tx.amount),
      tone: tx.amount > 0 ? 'up' : tx.amount < 0 ? 'down' : '',
      at: tx.createdAt,
    })
  }
  if (transactions.length === 0) {
    // point_transactions 를 못 읽은 일시적 상황 — 수령 기록으로 대신 채운다.
    for (const claim of claims) {
      const reason = claim.missionKey === 'predict' ? t('wallet.hist.missionPredict') : t('wallet.hist.missionSignalOrPoll')
      historyRows.push({
        id: `claim-${claim.missionKey}-${claim.claimDay}`,
        title: t('wallet.hist.missionRow', { reason }),
        sub: t('wallet.hist.missionSub', { day: dayLabelOf(claim.createdAt), time: clockOf(claim.createdAt) }),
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
  const bloStatusLabel = bloState === 'checking' ? t('demo.checking') : connectedLabelOf(blofinConn, lang)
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
    pushToast(sent > 0 ? t('wallet.hist.verifiedShared', { count: sent }) : t('wallet.hist.verifiedSharedPlain'), 'success')
    onFeedReload?.()
  }

  /** 추천코드 GROON 복사 (v0.19.1) */
  const copyRefCode = async () => {
    let ok = false
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(BLOFIN_REFERRAL_CODE)
        ok = true
      }
    } catch {
      /* clipboard API 막힘 — 아래 폴백 */
    }
    if (!ok) {
      try {
        const area = document.createElement('textarea')
        area.value = BLOFIN_REFERRAL_CODE
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        ok = document.execCommand('copy')
        area.remove()
      } catch {
        ok = false
      }
    }
    if (!ok) {
      pushToast(t('wallet.blofinCopyFail', { code: BLOFIN_REFERRAL_CODE }), 'error')
      return
    }
    setRefCopied(true)
    pushToast(t('wallet.blofinRefCopied', { code: BLOFIN_REFERRAL_CODE }), 'success')
    window.setTimeout(() => setRefCopied(false), 1800)
  }

  const openPayout = () => {
    if (!session) {
      onOpenAuth()
      return
    }
    setPayoutOpen(true)
  }

  const submitPayout = async (input: { solAddress: string; points: number }) => {
    const result = await requestPayout({
      mode: discordId ? 'server' : 'local',
      discordId,
      solAddress: input.solAddress,
      points: input.points,
    })
    if (!result.error) {
      pushToast(t('predict.toastExchangeRequested'), 'success')
      if (result.feed) {
        setWallet(result.feed.wallet)
        setPayouts(result.feed.payouts)
      }
    }
    return result.error
  }

  const scrollToMissions = () => {
    if (typeof document === 'undefined') return
    document.getElementById('v170-today-mission')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <section
      className={variant === 'pane' ? `pane wallet-pane settings-pane${hidden ? ' is-hidden' : ''}` : 'settings-sheet'}
      aria-hidden={variant === 'pane' && hidden ? true : undefined}
      data-wallet-pane
    >
      {variant === 'pane' ? (
        <header className="settings-head">
          <h1 className="settings-title">{t('wallet.title')}</h1>
        </header>
      ) : null}

      <div className="settings-scroll">
        {/* v0.17.0 — 중앙 초대형 포인트 잔고 + 환전/미션 알약 버튼 */}
        <section className="v170-wallet-hero" aria-label={t('wallet.myPoints')}>
          <div className="v170-wallet-balance num" data-wallet-points>
            {wallet ? (
              <>
                <span>{wallet.points.toLocaleString('ko-KR')}</span>
                <small>P</small>
              </>
            ) : session ? (
              <span className="v170-wallet-loading">{t('wallet.pointsLoading')}</span>
            ) : (
              <button type="button" className="wallet-login" onClick={onOpenAuth}>
                {t('predict.loginDiscord')}
              </button>
            )}
          </div>
          <div className="v170-wallet-won">
            {wallet ? t('v170.won', { won: wonOf(wallet.points).toLocaleString('ko-KR') }) : session ? '' : t('wallet.loginHint')}
          </div>
          <div className="v170-wallet-cta-row">
            <button type="button" className="v170-pill v170-pill--solid" data-wallet-exchange onClick={openPayout}>
              {t('v170.exchange')}
            </button>
            <button type="button" className="v170-pill v170-pill--outline" onClick={scrollToMissions}>
              {t('v170.viewMissions')}
            </button>
          </div>
        </section>

        {/* ① 블로핀 실제 잔고 · 열린 포지션 */}
        <section className="bfb-card" data-bfba-card data-status={bloState} aria-label={t('wallet.blofinCardAria')}>
          <header className="bfb-head">
            <div className="bfb-title-row">
              <span className="bfb-kicker">{t('wallet.blofinKicker')}</span>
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
                aria-label={t('wallet.refreshAria')}
              >
                <RefreshCw size={12} strokeWidth={2.4} className={blofinSyncing ? 'is-spin' : undefined} aria-hidden="true" />
                {blofinSyncing ? t('wallet.refreshing') : t('wallet.refresh')}
              </button>
            ) : (
              <button
                type="button"
                className="v170-pill v170-pill--sm v170-pill--solid bfb-connect-btn"
                data-bfba-connect
                onClick={() => setBlofinOpen(true)}
              >
                {t('v170.connect')}
              </button>
            )}
          </header>

          {bloConnected ? (
            <>
              <div className="bfb-total">
                <span>{t('wallet.totalAssets')}{liveSnapshot?.live ? t('wallet.liveSuffix') : ''}</span>
                <div className={cn('bfb-total-num num', totalFlash)} data-bfba-total>
                  {liveSnapshot ? formatUsdt(totalEquity) : blofinSyncing ? t('wallet.loading') : '—'}
                </div>
              </div>
              <div className="bfb-stats">
                <div className="bfb-stat">
                  <span>{t('wallet.available')}</span>
                  <b className="num" data-bfba-available>
                    {liveSnapshot ? formatUsdt(liveSnapshot.available) : '—'}
                  </b>
                </div>
                <div className="bfb-stat">
                  <span>{t('wallet.unrealized')}</span>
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
                    {t('wallet.openPositions')} <b className="num">{liveSnapshot.positions.length}</b>
                    {liveSnapshot.live ? (
                      <span className="bfb-live-tag" data-bfba-live>
                        <span className="bfb-live-dot" aria-hidden="true" />
                        {t('wallet.live')}
                      </span>
                    ) : null}
                  </div>
                  {liveSnapshot.positions.length === 0 ? (
                    <p className="bfb-empty">{t('wallet.noPositions')}</p>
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
                    {t('wallet.recentFills')} <b className="num">{blofinSnapshot.fills.length}</b>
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
                            {(target?.side ?? 'long') === 'long' ? t('common.long') : t('common.short')}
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
                              {busy ? t('wallet.sharing') : done ? t('wallet.shared') : t('wallet.shareVerified')}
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
                    ? t('wallet.blofinLoadingBalance')
                    : blofinConn?.lastSyncAt
                      ? t('wallet.blofinLastSync', {
                          live: liveSnapshot?.live ? t('wallet.blofinLivePrefix') : '',
                          time: formatSyncTime(blofinConn.lastSyncAt),
                        })
                      : t('wallet.blofinNeverSynced')}
                </span>
                <span className="bfb-readonly-inline">
                  <ShieldCheck size={11} strokeWidth={2.2} aria-hidden="true" />
                  Read-Only
                </span>
              </div>
            </>
          ) : (
            <>
              <p className="bfb-sub">{t('wallet.blofinIntro')}</p>
              <div className="bfb-ref" data-bfba-ref>
                <div className="bfb-ref-info">
                  <span>{t('wallet.blofinRefLabel')}</span>
                  <b className="num" data-bfba-ref-code>
                    {BLOFIN_REFERRAL_CODE}
                  </b>
                </div>
                <button type="button" className={cn('bfb-ref-copy', refCopied && 'is-copied')} data-bfba-ref-copy onClick={() => void copyRefCode()}>
                  {refCopied ? (
                    <Check size={13} strokeWidth={2.8} aria-hidden="true" />
                  ) : (
                    <Copy size={13} strokeWidth={2.4} aria-hidden="true" />
                  )}
                  {refCopied ? t('wallet.blofinCopied') : t('wallet.blofinCopy')}
                </button>
              </div>
              <a
                className="bfb-signup-btn"
                data-bfba-signup
                href={BLOFIN_REFERRAL_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('wallet.blofinSignup')}
              </a>
            </>
          )}
        </section>

        {/* v0.14.0 — 신규 체결 즉시 피드 카드 (새 tradeId 만 · 실체결 1탭 공유) */}
        {liveFillsState.liveFills.length > 0 ? (
          <section className="live-fill-card" data-live-fill-card aria-label={t('wallet.justFilled')}>
            <header className="lf-head">
              <span className="lf-kicker">
                <span className="lf-dot" aria-hidden="true" />
                {t('wallet.justFilled')}
              </span>
              <span className="lf-count num">{t('wallet.fillCount', { count: liveFillsState.liveFills.length })}</span>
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
                      <span className={cn('bfb-side', target?.side ?? 'long')}>{(target?.side ?? 'long') === 'long' ? t('common.long') : t('common.short')}</span>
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
                          {busy ? t('wallet.sharing') : done ? t('wallet.shared') : t('wallet.shareVerified')}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="lf-dismiss"
                        aria-label={t('wallet.closeFillAria', { label })}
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
          aria-label={t('wallet.demoAria')}
        >
          <span className="demo-entry-icon" aria-hidden="true">
            <FlaskConical size={18} strokeWidth={2} />
          </span>
          <span className="demo-entry-text">
            <b>{t('wallet.demoTitle')}</b>
            <span>{t('wallet.demoSub')}</span>
          </span>
          <span className="v170-row-value num">{t('v170.demoValue')}</span>
          <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
        </button>

        {/* 거래소 UID 인증 카드 (v0.11.0) */}
        <button
          type="button"
          className="uid-entry-card"
          data-wallet-uid-entry
          onClick={() => setUidOpen(true)}
          aria-label={t('wallet.uidAria')}
        >
          <span className="uid-entry-icon" aria-hidden="true">
            {isMember ? <BadgeCheck size={18} strokeWidth={2.1} /> : <ShieldCheck size={18} strokeWidth={1.9} />}
          </span>
          <span className="uid-entry-text">
            <b>{t('wallet.uidTitle')}</b>
            <span data-wallet-uid-summary>{isMember ? t('wallet.uidVerified') : uidSummary || t('wallet.uidNone')}</span>
          </span>
          <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
        </button>

        {/* ② Groon 포인트 — 오늘 손익·적중률 요약 줄 (잔고는 상단 히어로) */}
        <div className="wallet-main" data-wallet-points-stats>
          <div className="w-stats">
            <div className="w-stat">
              <span>{t('wallet.todayPnl')}</span>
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
              <span>{t('wallet.hitRate')}</span>
              {(() => {
                const summary = summarizeBets(bets)
                return <b className="num">{summary.hitRate === null ? '—' : `${summary.hitRate}%`}</b>
              })()}
            </div>
          </div>
          {!session ? (
            <p className="w-login-hint">{t('wallet.loginHint')}</p>
          ) : null}
        </div>

        {/* ② 최근 내역 */}
        <div className="sec-head">
          <h3>{t('wallet.recentHistory')}</h3>
          <button type="button" className="text-btn" onClick={() => setHistoryOpen(true)}>
            {t('wallet.viewAll')}
          </button>
        </div>
        <div className="hist">
          {historyRows.length === 0 ? (
            <EmptyState
              className="hist-empty"
              size="compact"
              icon={<History size={19} strokeWidth={EMPTY_ICON_STROKE} />}
              title={t('wallet.noHistory')}
              data-wallet-history-empty
            />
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
        <div className="sec-head" id="v170-today-mission">
          <h3>{t('wallet.todayMission')}</h3>
          <span className="sec-note num">{t('wallet.missionProgress', { count: missionProgress.claimed, total: missionProgress.total })}</span>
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
                  {t('wallet.claimed')} <b className="num">+{mission.reward}P</b>
                </span>
              ) : mission.canClaim ? (
                <button
                  type="button"
                  className="msn-claim"
                  disabled={missionBusy === mission.key}
                  onClick={() => void runClaim(mission.key)}
                >
                  {missionBusy === mission.key ? t('wallet.claiming') : t('wallet.claim', { reward: mission.reward })}
                </button>
              ) : (
                <span className="msn-s">
                  {mission.done ? t('wallet.done') : t('wallet.notStarted', { reward: mission.reward })}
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
          aria-label={t('feed.exmAria', { title: EXCHANGE_MISSION_TITLE })}
        >
          <span className="exm-copy">
            <span className="exm-kicker">{t('wallet.exmKicker')}</span>
            {liveExchanges().length > 0 ? (
              <>
                <span className="exm-title">
                  {t('wallet.exmFirstTrade')}
                </span>
                <span className="exm-sub">
                  {t('wallet.exmCodePayout', {
                    name: liveExchanges()[0].name,
                    code: liveExchanges()[0].code,
                    pct: liveExchanges()[0].payoutPct ?? 0,
                  })}
                </span>
              </>
            ) : (
              <>
                <span className="exm-title">
                  {t('wallet.exmPreparing')}
                </span>
                <span className="exm-sub">{t('wallet.exmSub')}</span>
              </>
            )}
          </span>
          <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
        </button>

        <p className="settings-foot">
          {t('wallet.footer')}
        </p>
      </div>

      <BetHistorySheet open={historyOpen} bets={bets} onClose={() => setHistoryOpen(false)} now={Date.now()} />
      <PayoutSheet
        open={payoutOpen}
        wallet={wallet}
        payouts={payouts}
        onClose={() => setPayoutOpen(false)}
        onSubmit={submitPayout}
      />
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

function connectedLabelOf(connection: ExchangeConnection | null, lang: 'ko' | 'en' = 'ko'): string {
  return connection ? connectionStatusLabel(connection, lang) : connectionStatusLabel(null, lang)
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
  const { t } = useI18n()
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
        <span className={cn('bfb-side', position.side)}>{position.side === 'long' ? t('common.long') : t('common.short')}</span>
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
            {busy ? t('wallet.sharing') : done ? t('wallet.shared') : t('wallet.shareVerified')}
          </button>
        ) : null}
      </div>
      <div className="bfb-pos-sub num">
        <span className={cn('bfb-pos-pnl', pnlTone, flashClass(pnlFlash))} data-bfba-pos-pnl>
          {formatSignedUsdt(pnl)}
        </span>
        <span>{t('wallet.entry', { price: compactUsdtPrice(position.entryPrice) })}</span>
        <span data-bfba-liq>{t('wallet.liq', { price: compactUsdtPrice(position.liquidationPrice) })}</span>
      </div>
    </li>
  )
}
