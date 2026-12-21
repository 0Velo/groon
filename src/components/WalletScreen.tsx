import { useCallback, useEffect, useRef, useState } from 'react'
import { BadgeCheck, ChevronRight, RefreshCw, ShieldCheck } from 'lucide-react'
import type { Session } from '../lib/auth'
import { cn } from '../lib/format'
import { pushToast } from '../lib/toast'
import { DAILY_MISSIONS, kstDayKey, kstDayStart, missionProgressOf, readLocalMissionClaims, writeLocalMissionClaim, type MissionKey } from '../lib/missions'
import { claimDailyMission, loadPointTransactions, loadTodayMissionClaims, type MissionClaim, type PointTransaction } from '../lib/missionsApi'
import { EXCHANGE_MISSION_TITLE, liveExchanges } from '../lib/exchangeMission'
import { fmtPoints, fmtSignedPoints, loadPredictionFeed, summarizeBets, todayNet, type MyBet, type PointWallet } from '../lib/predictions'
import {
  formatPnlPercent,
  formatSignedUsdt,
  formatUsdt,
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
}: WalletScreenProps) {
  const [wallet, setWallet] = useState<PointWallet | null>(null)
  const [bets, setBets] = useState<MyBet[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [exchangeOpen, setExchangeOpen] = useState(false)
  const [blofinOpen, setBlofinOpen] = useState(false)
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
    setBlofinSyncing(true)
    setBlofinError(null)
    const result = await syncBloFinAccount()
    setBlofinSyncing(false)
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
  useEffect(() => {
    if (variant !== 'pane' || hidden) return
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
  }, [variant, hidden, discordId, runBloFinSync])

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
  const pnl = blofinSnapshot?.unrealizedPnl ?? 0

  /** 실체결 1탭 공유 — 서버가 BloFin 포지션/체결을 다시 조회해 검증한 뒤 피드에 올린다. */
  const shareVerified = async (target: VerifiedShareTarget) => {
    if (sharingKey) return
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
                <span>총 자산</span>
                <div className="bfb-total-num num" data-bfba-total>
                  {blofinSnapshot ? formatUsdt(blofinSnapshot.totalEquity) : blofinSyncing ? '불러오는 중…' : '—'}
                </div>
              </div>
              <div className="bfb-stats">
                <div className="bfb-stat">
                  <span>가용 잔고</span>
                  <b className="num" data-bfba-available>
                    {blofinSnapshot ? formatUsdt(blofinSnapshot.available) : '—'}
                  </b>
                </div>
                <div className="bfb-stat">
                  <span>미실현 손익</span>
                  <b
                    className={cn('num', pnl > 0 ? 'up' : pnl < 0 ? 'down' : '')}
                    data-bfba-pnl
                  >
                    {blofinSnapshot ? formatSignedUsdt(pnl) : '—'}
                  </b>
                </div>
              </div>

              {blofinError ? (
                <p className="bfb-error" role="alert">
                  {syncErrorMessage(blofinError)}
                </p>
              ) : null}

              {blofinSnapshot ? (
                <div className="bfb-positions" data-bfba-positions>
                  <div className="bfb-pos-head">
                    현재 열린 포지션 <b className="num">{blofinSnapshot.positions.length}</b>
                  </div>
                  {blofinSnapshot.positions.length === 0 ? (
                    <p className="bfb-empty">열린 포지션이 없어요</p>
                  ) : (
                    <ul className="bfb-pos-list">
                      {blofinSnapshot.positions.map((position) => {
                        const target = verifiedShareFromPosition(position)
                        const done = target ? sharedKeys.includes(target.key) : false
                        const busy = target ? sharingKey === target.key : false
                        return (
                          <li
                            className="bfb-pos"
                            key={position.positionId || `${position.instId}-${position.side}`}
                          >
                            <span className="bfb-pos-inst">{position.instId}</span>
                            <span className={cn('bfb-side', position.side)}>
                              {position.side === 'long' ? '롱' : '숏'}
                            </span>
                            <span className="bfb-lev num">{position.leverage}x</span>
                            <span
                              className={cn(
                                'bfb-roi num',
                                (position.unrealizedPnlRatio ?? 0) > 0
                                  ? 'up'
                                  : (position.unrealizedPnlRatio ?? 0) < 0
                                    ? 'down'
                                    : '',
                              )}
                            >
                              {formatPnlPercent(position.unrealizedPnlRatio)}
                            </span>
                            {target ? (
                              <button
                                type="button"
                                className={cn('bfb-share-btn', done && 'is-done')}
                                data-bfba-share="position"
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
                      ? `마지막 동기화 ${formatSyncTime(blofinConn.lastSyncAt)}`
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
