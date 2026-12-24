import { useEffect, useMemo, useState } from 'react'
import { Camera, ChevronDown, ChevronLeft, Clock, History } from 'lucide-react'
import plusIcon from '../assets/icons/plus.png'
import historyIcon from '../assets/icons/history.png'
import { cn } from '../lib/format'
import type { FeedItem } from '../lib/types'
import { pushToast } from '../lib/toast'
import { usePredictions, type CategoryFilter } from '../hooks/usePredictions'
import { useMarket } from '../hooks/useMarket'
import { useOnline } from '../hooks/useUi'
import { autoInstIdOf } from '../lib/autoMarket'
import type { Prediction } from '../lib/predictions'
import {
  STREAK_BONUSES,
  currentStreakMarkets,
  fmtPoints,
  fmtSignedPoints,
  loadRecentPredictionBets,
  milestoneHistory,
  nextStreakGoal,
  recentRounds,
  summarizeBets,
  todayNet,
  winStreak,
  wonOf,
  type BetError,
  type MyBet,
  type PayoutError,
  type PointWallet,
  type RecentBetRow,
  type RecentRound,
  type StreakMilestone,
} from '../lib/predictions'
import { saveShareCard, shareCardForStreak } from '../lib/shareCard'
import { LoadBanner } from './LoadBanner'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { PredictCard } from './PredictCard'
import { BetHistorySheet, CreatePredictionSheet, PayoutSheet } from './PredictSheets'
import { HousePoolSheet } from './HousePoolSheet'
import { MarketBriefing } from './MarketBriefing'
import { useI18n } from '../lib/i18n'

const FILTERS: { value: CategoryFilter; labelKey: string }[] = [
  { value: 'all', labelKey: 'predict.filter.all' },
  { value: 'crypto', labelKey: 'predict.filter.crypto' },
  { value: 'macro', labelKey: 'predict.filter.macro' },
  { value: 'politics', labelKey: 'predict.filter.politics' },
]

const BET_MESSAGE_KEY: Record<BetError, string> = {
  GUEST: 'predict.errGuest',
  INSUFFICIENT: 'predict.errInsufficient',
  CLOSED: 'predict.errClosed',
  AMOUNT: 'predict.errAmount',
  NETWORK: 'predict.errNetwork',
}

interface PredictScreenProps {
  hidden: boolean
  desktop: boolean
  authed: boolean
  discordId: string | null
  isAdmin: boolean
  /** 예측 정산 알림이 켜져 있는가 (마스터 && predictNotify). */
  notify: boolean
  /** 데스크탑에서 채팅으로 돌아가기 */
  onBack: () => void
  onRequireLogin: () => void
  /** 지금 접속 중인 참여자 수 — 하단 stat-strip '참여자'. */
  onlineCount?: number | null
  /** 1줄 시장 브리핑의 피드 롱/숏 비율 (v0.12.2). */
  briefingItems?: FeedItem[]
}

export function PredictScreen({ hidden, desktop, authed, discordId, isAdmin, notify, onBack, onRequireLogin, onlineCount = null, briefingItems = [] }: PredictScreenProps) {
  const { t } = useI18n()
  const state = usePredictions(discordId, notify)
  const [payoutOpen, setPayoutOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [betHistoryOpen, setBetHistoryOpen] = useState(false)
  const [roundsOpen, setRoundsOpen] = useState(false)
  const [onlyLive, setOnlyLive] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [houseOpen, setHouseOpen] = useState(false)
  const [recentJoin, setRecentJoin] = useState<RecentBetRow[]>([])
  const online = useOnline()
  const wallet = state.feed?.wallet ?? null
  const bets = state.feed?.bets ?? []
  // 최근 5회 결과·연승 — 예측 탭 상단 요약(동그라미 없이 아코디언만).
  const rounds = useMemo(() => recentRounds(bets, 5), [bets])
  const streak = useMemo(() => winStreak(bets), [bets])
  const config = state.feed?.config ?? null
  const bonuses = state.feed?.streakBonuses ?? []
  const jackpotOn = config?.streakJackpot === true
  // 최근 회차 중 3·5연승 마일스톤을 채운 마켓과, 지금 연승에서 받은 잭팟 보너스.
  const milestones = useMemo(() => milestoneHistory(bets), [bets])
  const summary = useMemo(() => summarizeBets(bets), [bets])
  const currentStreakIds = useMemo(
    () => new Set(currentStreakMarkets(bets).map((round) => round.predictionId)),
    [bets],
  )
  const streakBonus = useMemo(
    () => bonuses.filter((bonus) => currentStreakIds.has(bonus.predictionId)).reduce((sum, bonus) => sum + bonus.points, 0),
    [bonuses, currentStreakIds],
  )
  const todayPnl = useMemo(() => todayNet(bets, state.now), [bets, state.now])

  // 실시간 참여 — 공개 RPC(v096)가 있으면 남의 최근 베팅도 보여 주고, 없으면 내 베팅만 보인다.
  const openMarketIds = useMemo(
    () => state.predictions.filter((item) => item.status === 'open').map((item) => item.id),
    [state.predictions],
  )
  const openMarketKey = openMarketIds.join(',')
  useEffect(() => {
    if (hidden || !openMarketKey) return
    let alive = true
    void loadRecentPredictionBets(openMarketIds, 6).then((rows) => {
      if (alive) setRecentJoin(rows)
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden, openMarketKey, state.feed?.bets?.length])
  const joinRowsFor = (predictionId: string): RecentBetRow[] => {
    const mine: RecentBetRow[] = bets
      .filter((bet) => bet.predictionId === predictionId)
      .map((bet) => ({ predictionId, author: t('predict.me'), side: bet.side, amount: bet.amount, createdAt: bet.createdAt }))
    const remote = recentJoin.filter((row) => row.predictionId === predictionId)
    return [...remote, ...mine].sort((a, b) => b.createdAt - a.createdAt).slice(0, 6)
  }

  const shareStreak = () => {
    void saveShareCard(
      shareCardForStreak({
        streak,
        rounds,
        bonusPoints: streakBonus,
        hitRate: summary.hitRate,
        net: summary.net,
      }),
    ).then((result) => {
      if (result === 'failed') pushToast(t('predict.toastShotFailed'), 'error')
      else if (result === 'shared') pushToast(t('predict.toastShotShared'), 'success')
      else if (result === 'downloaded') pushToast(t('predict.toastShotSaved'), 'success')
    })
  }
  // 시험(로컬) 모드는 목업 포인트로 바로 해 볼 수 있고, 서버 모드는 로그인 + 지갑이 필요하다.
  const canBet = state.mode === 'local' || (authed && !!wallet)

  const placeBet = async (prediction: Parameters<typeof state.bet>[0], side: 'yes' | 'no', amount: number) => {
    if (state.mode === 'server' && !authed) {
      onRequireLogin()
      pushToast(t(BET_MESSAGE_KEY.GUEST))
      return
    }
    const error = await state.bet(prediction, side, amount)
    if (error) {
      pushToast(t(BET_MESSAGE_KEY[error]), error === 'NETWORK' ? 'error' : 'info')
      if (error === 'GUEST') onRequireLogin()
      return
    }
    pushToast(t('predict.toastBetDone', { amount: fmtPoints(amount) }), 'success')
  }

  const resolve = async (prediction: Parameters<typeof state.resolve>[0], outcome: 'yes' | 'no' | 'canceled') => {
    const error = await state.resolve(prediction, outcome)
    if (error) {
      pushToast(
        error === 'FORBIDDEN' ? t('predict.toastAdminOnly') : error === 'ALREADY' ? t('predict.toastAlreadySettled') : t('predict.toastSettleFailed'),
        'error',
      )
      return
    }
    pushToast(outcome === 'canceled' ? t('predict.toastCanceled') : t('predict.toastSettled'), 'success')
  }

  const openPayout = () => {
    if (state.mode === 'server' && !authed) {
      onRequireLogin()
      pushToast(t(BET_MESSAGE_KEY.GUEST))
      return
    }
    setPayoutOpen(true)
  }

  // 내 내역은 로그인(서버 모드)에서만 — 비로그인은 로그인 안내로 돌린다.
  const openHistory = () => {
    if (state.mode === 'server' && !authed) {
      onRequireLogin()
      pushToast(t('predict.toastLoginForHistory'))
      return
    }
    setBetHistoryOpen(true)
  }

  const payoutError = async (input: { solAddress: string; points: number }): Promise<PayoutError | null> => {
    const error = await state.requestPayout(input)
    if (!error) pushToast(t('predict.toastExchangeRequested'), 'success')
    return error
  }

  const createPrediction = async (draft: Parameters<typeof state.createPrediction>[0]): Promise<string | null> => {
    const error = await state.createPrediction(draft)
    if (!error) pushToast(t('predict.toastAdded'), 'success')
    return error
  }

  const list = useMemo(() => state.predictions, [state.predictions])
  // 1줄 브리핑은 지금 열려 있는 자동(5분) 예측의 코인 — 없으면 BTC.
  const briefingInstId = useMemo(() => {
    const live = list.find((item) => item.status === 'open' && item.autoKind && autoInstIdOf(item))
    return (live && autoInstIdOf(live)) || 'BTC-USDT-SWAP'
  }, [list])

  // ── 실시간 시세 구독은 여기 한 곳에서만 한다(v0.6.6) ──────────────────
  // 카드 200장이 각자 useMarket() 을 부르면 iOS WebKit 탭이 죽는다.
  const { prices, ensureTicker } = useMarket()
  const liveInstIds = useMemo(
    () =>
      [
        ...new Set(
          list
            .filter((item) => item.status === 'open' && item.autoKind)
            .map((item) => autoInstIdOf(item))
            .filter((id): id is string => !!id),
        ),
      ],
    [list],
  )
  useEffect(() => {
    for (const instId of liveInstIds) ensureTicker(instId)
  }, [liveInstIds, ensureTicker])

  // ── 지난 예측은 접어 둔다 ─────────────────────────────────────────────
  // 끝난 마켓이 200개씩 DOM 에 올라가면 첫 렌더만으로 메모리가 터진다.
  const PAST_PAGE = 12
  const [pastShown, setPastShown] = useState(PAST_PAGE)
  const isPast = (item: Prediction) => item.status === 'resolved' || item.status === 'canceled'
  const liveList = useMemo(() => list.filter((item) => !isPast(item)), [list])
  const pastList = useMemo(() => list.filter(isPast), [list])
  // `진행 중만` 을 켜면 지난 5분 마켓을 통째로 가리고 열린 마켓만 남긴다.
  const shownList = useMemo(
    () => (onlyLive ? liveList : [...liveList, ...pastList.slice(0, pastShown)]),
    [onlyLive, liveList, pastList, pastShown],
  )
  const hiddenPast = onlyLive ? 0 : Math.max(0, pastList.length - Math.min(pastShown, pastList.length))

  // 서버 조회가 실패했거나 오프라인 — 빈 화면 대신 한 줄로 알리고 다시 시도한다.
  const stale = !online || state.localReason === 'error' || state.localReason === 'offline'
  const retryLoad = () => {
    setRetrying(true)
    void state.reload().finally(() => setRetrying(false))
  }

  return (
    <section className={cn('pane predict-pane', hidden && 'is-hidden')} aria-hidden={hidden || undefined}>
      <header className={cn('predict-head', !desktop && !isAdmin && 'is-mobile-hidden')}>
        <div className="predict-head-main">
          {desktop ? (
            <button type="button" className="icon-btn predict-back" onClick={onBack} aria-label={t('predict.backAria')}>
              <ChevronLeft size={20} strokeWidth={2.1} />
            </button>
          ) : null}
          <div className="predict-head-text">
            <h1 className="predict-title">{t('predict.title')}</h1>
            <p className="predict-sub">{t('predict.sub')}</p>
          </div>
        </div>
        {isAdmin ? (
          <button type="button" className="ghost-btn predict-add" onClick={() => setCreateOpen(true)}>
            <img className="predict-add-icon" src={plusIcon} alt="" aria-hidden="true" width={14} height={14} draggable={false} />
            {t('predict.add')}
          </button>
        ) : null}
      </header>

      <LoadBanner show={stale} onRetry={retryLoad} retrying={retrying} />

      <div className="predict-scroll">
        <MarketBriefing instId={briefingInstId} active={!hidden} items={briefingItems} />
        <WalletCard
          wallet={wallet}
          bets={bets}
          authed={authed}
          streak={streak}
          rounds={rounds}
          roundsOpen={roundsOpen}
          jackpotOn={jackpotOn}
          milestones={milestones}
          streakBonus={streakBonus}
          onToggleRounds={() => setRoundsOpen((open) => !open)}
          onShareStreak={shareStreak}
          onLogin={onRequireLogin}
          onPayout={openPayout}
          onHistory={openHistory}
        />

        <div className="predict-filters" role="tablist" aria-label={t('predict.filtersAria')}>
          {FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={state.filter === item.value}
              className={cn('predict-filter', state.filter === item.value && 'is-active')}
              onClick={() => state.setFilter(item.value)}
            >
              {t(item.labelKey)}
            </button>
          ))}
        </div>

        <div className="predict-live-row">
          <button
            type="button"
            className={cn('predict-live-toggle', onlyLive && 'is-active')}
            aria-pressed={onlyLive}
            onClick={() => setOnlyLive((on) => !on)}
          >
            <span className="predict-live-dot" aria-hidden="true" />
            {t('predict.onlyLive')}
          </button>
        </div>

        <div className="predict-list">
          {state.loading && list.length === 0 ? (
            <p className="predict-empty">{t('predict.loading')}</p>
          ) : shownList.length === 0 ? (
            <EmptyState
              className="predict-empty"
              icon={<Clock size={22} strokeWidth={EMPTY_ICON_STROKE} />}
              title={onlyLive ? t('predict.emptyLive') : t('predict.emptyOpen')}
              data-predict-empty={onlyLive ? 'live' : 'open'}
            />
          ) : (
            shownList.map((prediction) => {
              const instId = prediction.autoKind ? autoInstIdOf(prediction) : null
              return (
                <PredictCard
                  key={prediction.id}
                  prediction={prediction}
                  bet={state.betOf(prediction.id)}
                  now={state.now}
                  isAdmin={isAdmin}
                  canBet={canBet}
                  walletPoints={wallet ? wallet.points : null}
                  busy={state.busy}
                  livePrice={instId ? prices[instId]?.last : undefined}
                  active={!hidden}
                  houseSeedBps={config ? config.houseSeedBps : null}
                  onOpenHouse={() => setHouseOpen(true)}
                  joinRows={joinRowsFor(prediction.id)}
                  onBet={(item, side, amount) => void placeBet(item, side, amount)}
                  onResolve={(item, outcome) => void resolve(item, outcome)}
                />
              )
            })
          )}
          {hiddenPast > 0 ? (
            <button
              type="button"
              className="predict-more"
              onClick={() => setPastShown((shown) => shown + PAST_PAGE * 3)}
            >
              {t('predict.morePast')}
              <span className="predict-more-count num">{hiddenPast}</span>
            </button>
          ) : null}
        </div>

        <div className="stat-strip">
          <div>
            <span>{t('predict.participants')}</span>
            <b className="num">{onlineCount && onlineCount > 0 ? t('predict.peopleCount', { count: onlineCount }) : '—'}</b>
          </div>
          <div>
            <span>{t('predict.myHitRate')}</span>
            <b className="num">{summary.hitRate === null ? '—' : `${summary.hitRate}%`}</b>
          </div>
          <div>
            <span>{t('predict.todayProfit')}</span>
            <b className={cn('num', todayPnl > 0 ? 'up' : todayPnl < 0 ? 'down' : '')}>
              {todayPnl === 0 ? '0P' : fmtSignedPoints(todayPnl)}
            </b>
          </div>
        </div>

        {state.mode === 'local' ? (
          <p className="predict-demo">
            {t('predict.testMode')}
          </p>
        ) : null}
      </div>

      <BetHistorySheet
        open={betHistoryOpen}
        bets={bets}
        bonuses={bonuses}
        now={state.now}
        onClose={() => setBetHistoryOpen(false)}
      />
      <PayoutSheet
        open={payoutOpen}
        wallet={wallet}
        payouts={state.feed?.payouts ?? []}
        onClose={() => setPayoutOpen(false)}
        onSubmit={payoutError}
      />
      <CreatePredictionSheet open={createOpen} onClose={() => setCreateOpen(false)} onSubmit={createPrediction} />
      <HousePoolSheet open={houseOpen} onClose={() => setHouseOpen(false)} houseSeedBps={config?.houseSeedBps ?? 2500} />
    </section>
  )
}

function WalletCard({
  wallet,
  bets,
  authed,
  streak,
  rounds,
  roundsOpen,
  jackpotOn,
  milestones,
  streakBonus,
  onToggleRounds,
  onShareStreak,
  onLogin,
  onPayout,
  onHistory,
}: {
  wallet: PointWallet | null
  bets: MyBet[]
  authed: boolean
  streak: number
  rounds: RecentRound[]
  roundsOpen: boolean
  jackpotOn: boolean
  milestones: Map<string, { streak: StreakMilestone; points: number }>
  streakBonus: number
  onToggleRounds: () => void
  onShareStreak: () => void
  onLogin: () => void
  onPayout: () => void
  onHistory: () => void
}) {
  const { t } = useI18n()
  const showBalance = authed || !!wallet
  // 아직 정산 전인 베팅 수 — 버튼에 작게 붙여 내역이 있다는 걸 알린다.
  const pendingBets = bets.filter((bet) => !bet.settled).length
  const pointsText = showBalance ? (wallet?.points ?? 0).toLocaleString('ko-KR') : '—'
  return (
    <div className={cn('wallet-card', !showBalance && 'is-guest')}>
      <div className="pred-summary">
        <div className="pred-summary-left">
          <div className="sec-lbl">{t('predict.pointsLabel')}</div>
          <div className="ps-num num">
            {showBalance ? (
              <>
                <span>{pointsText}</span>
                <small>P</small>
              </>
            ) : (
              <button type="button" className="wallet-login" onClick={onLogin}>
                {t('predict.loginDiscord')}
              </button>
            )}
          </div>
          <div className="ps-sub">
            {wallet?.isMember ? <span className="wallet-tag">{t('predict.memberTag')}</span> : null}
            {wallet?.hasTag ? <span className="wallet-tag wallet-tag--bitback">[비트백]</span> : null}
            {showBalance ? (
              <>
                {t('predict.holding', { points: pointsText, won: wonOf(50_000).toLocaleString('ko-KR') })}
              </>
            ) : (
              t('predict.loginForPoints')
            )}
          </div>
        </div>
        <div className="ps-right">
          <button
            type="button"
            className="streak-toggle"
            aria-expanded={roundsOpen}
            aria-controls="roundHistory"
            aria-label={t('predict.recent5Aria')}
            onClick={onToggleRounds}
          >
            <span className="streak-label">{t('predict.streak', { streak })}</span>
            <span className="ps-sub">
              {t('predict.recent5')} <ChevronDown className="streak-caret" size={12} strokeWidth={2.2} aria-hidden="true" />
            </span>
          </button>
        </div>
      </div>

      {jackpotOn ? (
        <div className="jackpot streak-jackpot" role="group" aria-label={t('predict.jackpotAria')}>
          <div className="jp-top sj-top">
            <span className="jp-title sj-title">{t('predict.jackpot')}</span>
            <span className="jp-goal sj-goal">{streakGoalText(streak, t)}</span>
            <button type="button" className="jp-share sj-share" onClick={onShareStreak} aria-label={t('predict.streakShotAria')}>
              {streak > 0 ? <Camera size={13} strokeWidth={2.2} aria-hidden="true" /> : null}
              {t('feed.shareCard')}
            </button>
          </div>
          <div className="jp-chips sj-chips">
            <span className={cn('jp-chip sj-chip', streak >= 3 && 'is-hit')}>
              <b>{t('predict.streak3')}</b> <span className="num">+{fmtPoints(STREAK_BONUSES[3])}</span>
            </span>
            <span className={cn('jp-chip sj-chip', streak >= 5 && 'is-hit')}>
              <b>{t('predict.streak5')}</b> <span className="num">+{fmtPoints(STREAK_BONUSES[5])}</span>
            </span>
            {streakBonus > 0 ? (
              <span className="jp-earned sj-earned">
                {t('predict.receivedJackpot')} <b className="num">+{fmtPoints(streakBonus)}</b>
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {roundsOpen ? (
        <div className="round-history" id="roundHistory" aria-label={t('predict.roundHistoryAria')}>
          {rounds.length === 0 ? (
            <EmptyState
              className="round-empty"
              size="compact"
              icon={<History size={19} strokeWidth={EMPTY_ICON_STROKE} />}
              title={t('predict.noSettled')}
              data-round-empty
            />
          ) : (
            rounds.map((round) => (
              (() => {
                const milestone = round.state === 'win' ? milestones.get(round.predictionId) : undefined
                return (
                  <div key={round.id} className={cn('r-row', milestone && 'is-jackpot')}>
                    <span className="r-round">{round.sideLabel}</span>
                    <span className="r-mult">{round.title}</span>
                    {milestone ? (
                      <span className="r-jackpot">
                        {t('predict.streak', { streak: milestone.streak })} +{fmtPoints(milestone.points)}
                      </span>
                    ) : round.state === 'win' && round.multiple !== null ? (
                      <span className="r-x num">{round.multiple.toFixed(2)}x</span>
                    ) : null}
                    <span className={cn('r-hit', round.state === 'win' ? 'on' : 'off')}>
                      {milestone ? t('predict.jackpotTag') : round.state === 'win' ? t('predict.win') : round.state === 'refund' ? t('predict.refund') : t('predict.miss')}
                    </span>
                  </div>
                )
              })()
            ))
          )}
        </div>
      ) : null}

      <div className="wallet-foot">
        <span className="wallet-rate">{t('predict.fee')}</span>
        <div className="wallet-actions">
          <button
            type="button"
            className="wallet-mine"
            onClick={onHistory}
            aria-label={pendingBets > 0 ? t('predict.myHistoryPendingAria', { count: pendingBets }) : t('predict.myHistoryAria')}
          >
            <img className="wallet-mine-icon" src={historyIcon} alt="" aria-hidden="true" width={14} height={14} draggable={false} />
            {t('predict.myHistory')}
            {pendingBets > 0 ? <b className="wallet-mine-count num">{pendingBets}</b> : null}
          </button>
          <button type="button" className="wallet-sol" onClick={onPayout}>
            {t('predict.solExchange')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** 잭팟 안내 한 줄 — 다음 목표와 남은 승수. */
function streakGoalText(streak: number, t: (key: string, params?: Record<string, string | number>) => string): string {
  const goal = nextStreakGoal(streak)
  if (goal.target === null) return t('predict.goalBest', { streak })
  return t('predict.goalNext', { target: goal.target, left: goal.left, points: fmtPoints(goal.points) })
}
