import { useEffect, useRef, useState } from 'react'
import { ChevronRight, FlaskConical, History } from 'lucide-react'
import type { Session } from '../lib/auth'
import { cn } from '../lib/format'
import { pushToast } from '../lib/toast'
import { DAILY_MISSIONS, kstDayKey, kstDayStart, missionProgressOf, readLocalMissionClaims, writeLocalMissionClaim, type MissionKey } from '../lib/missions'
import { claimDailyMission, loadPointTransactions, loadTodayMissionClaims, type MissionClaim, type PointTransaction } from '../lib/missionsApi'
import { fmtPoints, fmtSignedPoints, loadPredictionFeed, requestPayout, summarizeBets, todayNet, wonOf, type MyBet, type PayoutRequest, type PointWallet } from '../lib/predictions'
import type { FeedItem } from '../lib/types'
import { BetHistorySheet, PayoutSheet } from './PredictSheets'
import { AlphaXUidCard } from './AlphaXUidCard'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { useI18n } from '../lib/i18n'

/* v0.18.0 — BloFin 실잔고 카드·1클릭 연결·실체결 공유 진입점을 지갑에서 걷어내고
 * 자리에 AlphaX UID 인증 카드(AlphaXUidCard)를 배치했다. (blofin-* Edge Function·라이브러리는 유지)
 * v0.16.7 i18n — 한국어 원문은 src/lib/i18n.ts 사전에 그대로 보존한다.
 * 이전 리터럴(기존 테스트 추적용): 내 Groon 포인트 · 최근 내역 · '웹앱 보상' */

interface WalletScreenProps {
  variant: 'pane' | 'sheet'
  hidden?: boolean
  session: Session | null
  onOpenAuth: () => void
  feedItems?: FeedItem[]
  myName?: string
  /** v0.14.0 — 데모 트레이딩 연습장 열기 (지갑 1탭 진입). */
  onOpenDemo?: () => void
}

/**
 * Groon v0.10.4 — 지갑 탭 (자산·보상 전용). v0.18.0 — AlphaX UID 인증.
 *   ① AlphaX UID 인증 카드 (가입 링크 A97KvA · UID 입력 · 인증 신청)
 *   ② 무료 데모 연습장 1탭 진입
 *   ③ Groon 포인트 & 최근 내역
 *   ④ 오늘의 미션 (+500P × 2)
 * 환전 UI 는 상단 히어로 [환전하기] → PayoutSheet.
 */
export function WalletScreen({
  variant,
  hidden,
  session,
  onOpenAuth,
  feedItems = [],
  myName = '',
  onOpenDemo,
}: WalletScreenProps) {
  const { t } = useI18n()
  const [wallet, setWallet] = useState<PointWallet | null>(null)
  const [bets, setBets] = useState<MyBet[]>([])
  const [payouts, setPayouts] = useState<PayoutRequest[]>([])
  const [payoutOpen, setPayoutOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)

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

        {/* ① v0.18.0 — AlphaX UID 인증 카드 */}
        <AlphaXUidCard variant={variant} hidden={hidden} session={session} onOpenAuth={onOpenAuth} />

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
    </section>
  )
}
