import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Users } from 'lucide-react'
import { cn } from '../lib/format'
import {
  AMOUNT_CHIPS,
  autoSettleHint,
  effectiveMultiplier,
  effectivePayout,
  expectedPayout,
  fmtPoints,
  houseAppliesTo,
  housePoolOf,
  isAutoPrediction,
  multiplierOf,
  predictionLabel,
  yesPercent,
  type MyBet,
  type Prediction,
  type RecentBetRow,
  type Side,
} from '../lib/predictions'

import { autoLiveOf, autoPctText, autoLiveParts } from '../lib/autoMarket'
import { PredictMiniChart } from './PredictMiniChart'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { useI18n, t as tLang, type Lang } from '../lib/i18n'

interface PredictCardProps {
  prediction: Prediction
  bet: MyBet | null
  now: number
  isAdmin: boolean
  canBet: boolean
  /** 내 지갑 잔액(P). null 이면 아직 모름 — 버튼을 잠그지 않는다. */
  walletPoints?: number | null
  busy: boolean
  /**
   * 지금 시세(운영자·PredictScreen 한 곳에서만 useMarket 을 구독해 내려 준다).
   * 카드 200장이 각자 Context 를 구독하면 iOS WebKit 메모리가 터진다(v0.6.6).
   */
  livePrice?: number
  /** 화면에 보이는 카드인가 — 숨은 탭에서는 미니 차트를 아예 마운트하지 않는다. */
  active?: boolean
  /** 하우스 풀 시드 비율(bps) — null 이면 서버에 v095 SQL 이 없어 기존 파리뮤추얼 그대로. */
  houseSeedBps?: number | null
  /** 하우스 풀 안내 시트 열기. */
  onOpenHouse?: () => void
  /** v0.9.8 실시간 참여 목록 (닉네임·방향·금액). */
  joinRows?: RecentBetRow[]
  onBet: (prediction: Prediction, side: Side, amount: number) => void
  onResolve: (prediction: Prediction, outcome: Side | 'canceled') => void
}

function countdown(closesAt: number, now: number, lang: Lang = 'ko'): { text: string; urgent: boolean; closed: boolean } {
  const left = closesAt - now
  if (left <= 0) return { text: tLang('pcard.closed', undefined, lang), urgent: false, closed: true }
  const totalMinutes = Math.floor(left / 60_000)
  if (totalMinutes < 60) {
    const seconds = Math.floor((left % 60_000) / 1000)
    return { text: `${String(totalMinutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`, urgent: totalMinutes < 10, closed: false }
  }
  const hours = Math.floor(totalMinutes / 60)
  if (hours < 24) {
    return { text: tLang('pcard.timeLeftHours', { hours, mins: totalMinutes % 60 }, lang), urgent: false, closed: false }
  }
  const days = Math.floor(hours / 24)
  return { text: tLang('pcard.timeLeftDays', { days, hours: hours % 24 }, lang), urgent: false, closed: false }
}

function fmtTime(ts: number): string {
  const date = new Date(ts)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getMonth() + 1}.${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function timeAgoShort(ts: number, now: number, lang: Lang = 'ko'): string {
  const min = Math.max(0, Math.floor((now - ts) / 60_000))
  if (min < 1) return tLang('pcard.justNow', undefined, lang)
  if (min < 60) return tLang('pcard.minAgo', { min }, lang)
  return tLang('pcard.hourAgo', { hour: Math.floor(min / 60) }, lang)
}

export function PredictCard({
  prediction,
  bet,
  now,
  isAdmin,
  canBet,
  walletPoints = null,
  busy,
  livePrice,
  active = true,
  houseSeedBps = null,
  onOpenHouse,
  joinRows,
  onBet,
  onResolve,
}: PredictCardProps) {
  const { t, lang } = useI18n()
  // 금액: 고정 칩(amount) 하나, 또는 '직접 입력'(customText) 하나.
  const [chipAmount, setChipAmount] = useState(AMOUNT_CHIPS[1])
  // null 이면 고정 칩 모드, 문자열이면 직접 입력 모드(빈 문자열 = 아직 안 적음).
  const [customText, setCustomText] = useState<string | null>(null)
  const customRef = useRef<HTMLInputElement | null>(null)
  const customOpen = customText !== null
  const amount = customOpen ? Number(customText || '0') : chipAmount
  // DB 제약 — prediction_bets.amount >= 100 (place_prediction_bet 도 같은 하한).
  const MIN_AMOUNT = 100
  const [confirming, setConfirming] = useState<Side | 'canceled' | null>(null)
  // 고액(10,000P 이상)은 한 번 더 누르게 확인을 받는다 — 엄지가 미끄러진 한 번에
  // 만 단위가 나가지 않도록. 3초 동안만 열려 있던 확인 상태.
  const BIG_AMOUNT = 10_000
  const [armed, setArmed] = useState<{ side: Side; until: number } | null>(null)
  const percent = yesPercent(prediction)
  const clock = countdown(prediction.closesAt, now, lang)
  const open = prediction.status === 'open' && !clock.closed
  const locked = prediction.status === 'locked' || (prediction.status === 'open' && clock.closed)
  const resolved = prediction.status === 'resolved'
  const canceled = prediction.status === 'canceled'
  const total = prediction.yesPool + prediction.noPool
  const auto = isAutoPrediction(prediction)
  // 5분·15분 업다운 마켓은 시안 v2 처럼 '위/아래'로 표기한다.
  const updown = prediction.autoKind === 'updown5' || prediction.autoKind === 'updown15'
  const sideName = (side: Side) => (updown ? (side === 'yes' ? t('pcard.up') : t('pcard.down')) : side === 'yes' ? prediction.yesLabel : prediction.noLabel)
  const feePct = Math.round((prediction.feeBps / 100) * 10) / 10
  // 하우스 풀 — 한쪽 풀만 있으면 반대편에 소액 시드(25%)가 깔린 상태로 본다.
  const houseOn = houseSeedBps !== null && houseSeedBps !== undefined
  const houseSeedPct = Math.round(((houseSeedBps ?? 2500) / 100) * 10) / 10
  const housePool = houseOn ? housePoolOf(prediction, houseSeedBps) : null
  // 한쪽에 70% 이상 몰려 반대쪽 배수가 2.50x 이상이면, 그 반대쪽이 '역배' 기회다.
  const REVERSE_MULT_MIN = 2.5
  const multOf = (side: Side) =>
    total <= 0
      ? 0
      : houseOn
        ? effectiveMultiplier(prediction, side, amount, houseSeedBps)
        : multiplierOf(prediction, side, amount)
  const reverse: Side | null =
    total <= 0 || amount < MIN_AMOUNT
      ? null
      : percent >= 70 && multOf('no') >= REVERSE_MULT_MIN
        ? 'no'
        : 100 - percent >= 70 && multOf('yes') >= REVERSE_MULT_MIN
          ? 'yes'
          : null
  // 아직 아무도 안 건 마켓은 배당이 0.95배로 보인다: 숫자 대신 '첫 베팅'으로 알린다.
  const multLabel = (side: Side) => {
    // 금액이 아직 하한(100P)에 못 미치면 배당은 계산하지 않는다 — '×0.00' 대신 '—'.
    if (amount < MIN_AMOUNT) return '—'
    if (total <= 0) return t('pcard.firstBet')
    const base = `×${multOf(side).toFixed(2)}`
    return reverse === side ? t('pcard.reverse', { base }) : base
  }
  // 잔액보다 큰 금액은 아예 누를 수 없게 (보유 P가 모자란데 걸리는 것처럼 보이지 않도록).
  const short = walletPoints !== null && amount > walletPoints
  // 100P 미만(직접 입력의 빈 칸·한 자리 포함)은 DB가 거절하는 금액이다.
  const tooSmall = amount < MIN_AMOUNT
  const affordable = AMOUNT_CHIPS.filter((chip) => walletPoints === null || chip <= walletPoints)
  const maxAmount = walletPoints === null ? null : Math.floor(walletPoints)

  // 자동 정산 마켓은 OKX 실시간 시세로 '기준 대비 지금'을 보여 준다.
  // 시세 구독은 PredictScreen 한 곳에서만 하고, 카드는 값만 받는다.
  const autoLive = autoLiveOf(prediction, livePrice)
  const liveParts = autoLive ? autoLiveParts(autoLive) : null

  // 잔액이 줄어 고른 칩을 못 걸게 되면 마지막으로 걸 수 있는 칩으로 내린다.
  // 직접 입력은 손대지 않는다 — 사용자가 적은 금액을 앱이 몰래 고치면 안 된다.
  useEffect(() => {
    if (customText !== null) return
    if (walletPoints === null || chipAmount <= walletPoints) return
    if (affordable.length) setChipAmount(affordable[affordable.length - 1])
  }, [walletPoints, chipAmount, customText])

  // 직접 입력을 열면 바로 커서가 들어가 숫자 키패드가 올라온다.
  useEffect(() => {
    if (!customOpen) return
    const el = customRef.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [customOpen])

  // 금액·마켓이 바뀌면 확인 상태는 의미가 없다 — 바로 걷는다.
  useEffect(() => {
    setArmed(null)
  }, [amount])

  useEffect(() => {
    if (!armed) return
    const left = armed.until - Date.now()
    if (left <= 0) {
      setArmed(null)
      return
    }
    const timer = window.setTimeout(() => setArmed(null), left)
    return () => window.clearTimeout(timer)
  }, [armed])

  const armedSide = armed && armed.until > now ? armed.side : null
  // now 는 1초 간격이라 최대 1초 늦게 따라온다 — 화면에는 3초부터 보이게 자른다.
  const armedLeft =
    armed && armed.until > now
      ? Math.min(3, Math.max(1, Math.ceil((armed.until - now) / 1000)))
      : 0

  const press = (side: Side) => {
    if (tooSmall) return
    if (amount < BIG_AMOUNT) {
      onBet(prediction, side, amount)
      return
    }
    // 반대쪽을 누르면 취소가 아니라 그쪽으로 확인을 옮긴다(다시 두 번 눌러야 확정).
    if (armedSide !== side) {
      setArmed({ side, until: Date.now() + 3000 })
      return
    }
    setArmed(null)
    onBet(prediction, side, amount)
  }

  return (
    <article className={cn('pred-card pred-main', resolved && 'is-resolved', canceled && 'is-canceled')}>
      <div className="pred-top">
        <div className="pred-title">
          {open ? <span className="live-dot" aria-hidden="true" /> : null}
          <h3 className="pred-question">{prediction.title}</h3>
        </div>
        <span className={cn('pred-clock countdown num', clock.urgent && 'is-urgent', clock.closed && 'is-closed')}>
          {resolved ? t('pcard.settled') : canceled ? t('pcard.canceled') : locked ? t('pcard.closed') : clock.text}
        </span>
      </div>
      <div className="pred-tags">
        <span className="pred-cat">{predictionLabel(prediction)}</span>
        {auto ? (
          <span className="pred-auto" title={autoSettleHint(prediction)}>
            {t('pcard.autoSettle')}
          </span>
        ) : null}
        {prediction.description ? <span className="pred-desc-inline">{prediction.description.replace(/`/g, '')}</span> : null}
      </div>

      {auto && open && autoLive && liveParts && autoLive.line !== null ? (
        <div className="pred-market">
          {autoLive.live !== null ? (
            <>
              <div className="pred-prices">
                <div className="pp-col">
                  <div className="pp-lbl">{autoLive.lineLabel}가</div>
                  <div className="pp-base num">{liveParts.line}</div>
                </div>
                <div className="pp-col right">
                  <div className="pp-lbl">{t('pcard.currentPrice')}</div>
                  <div className={cn('pp-now num', autoLive.tone)}>{liveParts.live}</div>
                  <div className={cn('pp-diff num', autoLive.tone)}>{autoPctText(autoLive)}</div>
                </div>
              </div>
              {autoLive.instId && active ? (
                <PredictMiniChart
                  instId={autoLive.instId}
                  kind={prediction.autoKind ?? ''}
                  line={autoLive.line}
                  live={autoLive.live ?? undefined}
                  tone={autoLive.tone}
                />
              ) : null}
            </>
          ) : (
            <div className="pred-live-row">
              <span className="pred-live-quote">
                <span className="pred-live-label">{autoLive.lineLabel}</span>
                <b className="num">{liveParts.line}</b>
              </span>
              <span className="pred-live-pct">{t('pcard.liveConnecting')}</span>
            </div>
          )}
        </div>
      ) : null}

      <div className="pool-row pred-legend" role="img" aria-label={`${sideName('yes')} ${percent}% · ${sideName('no')} ${100 - percent}%`}>
        <span className="pred-legend-side up">
          <b>{sideName('yes')}</b> <em className="num">{percent}%</em>
        </span>
        <span className="pool-total num">{t('pcard.pot', { total: fmtPoints(total) })}</span>
        <span className="pred-legend-side pred-legend-side--no down">
          <em className="num">{100 - percent}%</em> <b>{sideName('no')}</b>
        </span>
      </div>
      <div className="pred-bar pool-bar">
        <span className="pred-bar-yes pool-up" style={{ width: `${percent}%` }} />
        <span className="pred-bar-no pool-down" style={{ width: `${100 - percent}%` }} />
      </div>

      {houseOn && open ? (
        <button type="button" className="pool-house" onClick={onOpenHouse} aria-label={t('pcard.houseAria')}>
          <span className="ph-tag">{t('pcard.house')}</span>
          <span className="ph-text">
            {t('pcard.houseText', { pct: houseSeedPct })}
            {housePool ? ` · +${fmtPoints(housePool.amount)}` : ''}
          </span>
          <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
        </button>
      ) : null}

      {/* v0.17.0 — 헤어라인 요약 행(내 포지션 · 총 상금 풀 · 예상 배당률) */}
      {open ? (
        <div className="v170-pred-summary" data-pred-summary>
          <div>
            <span>{t('v170.myPosition')}</span>
            <b>{bet ? `${fmtPoints(bet.amount)} · ${sideName(bet.side)}` : t('v170.notJoined')}</b>
          </div>
          <div>
            <span>{t('v170.totalPool')}</span>
            <b className="num">{fmtPoints(total)}</b>
          </div>
          <div>
            <span>{t('v170.estPayout')}</span>
            <b className="num">{total > 0 && amount >= MIN_AMOUNT ? `${multLabel('yes')} / ${multLabel('no')}` : '—'}</b>
          </div>
        </div>
      ) : null}

      {bet ? (
        <div className="my-bet pred-mine">
          <div className="mb-title">{t('pcard.myBet')}</div>
          <div className="mb-text num">
            {fmtPoints(bet.amount)} · {sideName(bet.side)}
            {bet.settled ? (
              <span className={cn('pred-mine-result', (bet.payout ?? 0) > bet.amount ? 'is-win' : 'is-lose')}>
                {' '}
                {bet.payout && bet.payout > bet.amount ? t('pcard.resultWin', { amount: fmtPoints(bet.payout) }) : bet.payout ? t('pcard.fullRefund') : t('pcard.miss')}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {resolved && prediction.outcome ? (
        <p className="pred-result">
          {t('pcard.result')} · <b>{prediction.outcome === 'yes' ? prediction.yesLabel : prediction.noLabel}</b>
        </p>
      ) : null}

      {open ? (
        <div className="pred-bet">
          <div className="bet-lbl">{t('pcard.betAmount')}</div>
          <div className="pred-chips presets" role="group" aria-label={t('pcard.betAmount')}>
            {AMOUNT_CHIPS.filter((chip) => chip !== 500).map((chip) => (
              <button
                key={chip}
                type="button"
                className={cn('pred-chip preset num', !customOpen && amount === chip && 'is-active')}
                aria-pressed={!customOpen && amount === chip}
                disabled={walletPoints !== null && chip > walletPoints}
                onClick={() => {
                  setChipAmount(chip)
                  setCustomText(null)
                  // 금액을 다시 고르면 확인 상태는 해제된다.
                  setArmed(null)
                }}
              >
                {chip.toLocaleString('ko-KR')}
              </button>
            ))}
            <button
              type="button"
              className={cn('pred-chip preset pred-chip--custom', customOpen && 'is-active')}
              aria-pressed={customOpen}
              aria-expanded={customOpen}
              aria-controls={`pred-amount-${prediction.id}`}
              onClick={() => {
                setCustomText((prev) => (prev === null ? String(maxAmount ?? chipAmount) : null))
                setArmed(null)
              }}
            >
              {t('pcard.allIn')}
            </button>
          </div>
          {customOpen ? (
            <div className="pred-custom" id={`pred-amount-${prediction.id}`}>
              <span className="pred-custom-field">
                <input
                  ref={customRef}
                  className="pred-custom-input num"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="off"
                  enterKeyHint="done"
                  maxLength={7}
                  placeholder={t('pcard.minInput', { min: MIN_AMOUNT })}
                  aria-label={t('pcard.customAria')}
                  value={customText ? Number(customText).toLocaleString('ko-KR') : ''}
                  onChange={(event) => {
                    // 숫자만 — 붙여넣은 '3,500P' 도 3500 으로.
                    const digits = event.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '')
                    setCustomText(digits.slice(0, 7))
                    setArmed(null)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                />
                <span className="pred-custom-unit" aria-hidden="true">
                  P
                </span>
                <span className="pred-custom-divide" aria-hidden="true" />
                <button
                  type="button"
                  className="pred-custom-max"
                  disabled={maxAmount === null || maxAmount < MIN_AMOUNT}
                  aria-label={maxAmount === null ? t('pcard.holdAll') : t('pcard.holdAllAmount', { amount: fmtPoints(maxAmount) })}
                  onClick={() => {
                    if (maxAmount === null) return
                    setCustomText(String(maxAmount))
                    setArmed(null)
                  }}
                >
                  {t('pcard.max')}
                </button>
              </span>
            </div>
          ) : null}
          <div className="pred-sides side-btns">
            <button
              type="button"
              className={cn(
                'pred-side side-btn pred-side--yes up-btn',
                reverse === 'yes' && 'is-reverse',
                armedSide === 'yes' && 'is-armed',
              )}
              disabled={busy || short || tooSmall}
              aria-label={
                armedSide === 'yes'
                  ? t('pcard.tapAgainAria', { amount: fmtPoints(amount), side: sideName('yes') })
                  : undefined
              }
              onClick={() => press('yes')}
            >
              <span className="pred-side-label sb-main">
                {armedSide === 'yes' ? t('pcard.tapAgain') : sideName('yes')}
              </span>
              <span
                className={cn(
                  'pred-side-mult sb-odds',
                  armedSide !== 'yes' && total > 0 && 'num',
                  reverse === 'yes' && 'is-reverse odds-tag',
                  armedSide === 'yes' && 'is-armed',
                )}
              >
                {armedSide === 'yes' ? t('pcard.withinSecs', { secs: armedLeft }) : multLabel('yes')}
              </span>
            </button>
            <button
              type="button"
              className={cn(
                'pred-side side-btn pred-side--no down-btn',
                reverse === 'no' && 'is-reverse',
                armedSide === 'no' && 'is-armed',
              )}
              disabled={busy || short || tooSmall}
              aria-label={
                armedSide === 'no'
                  ? t('pcard.tapAgainAria', { amount: fmtPoints(amount), side: sideName('no') })
                  : undefined
              }
              onClick={() => press('no')}
            >
              <span className="pred-side-label sb-main">
                {armedSide === 'no' ? t('pcard.tapAgain') : sideName('no')}
              </span>
              <span
                className={cn(
                  'pred-side-mult sb-odds',
                  armedSide !== 'no' && total > 0 && 'num',
                  reverse === 'no' && 'is-reverse odds-tag',
                  armedSide === 'no' && 'is-armed',
                )}
              >
                {armedSide === 'no' ? t('pcard.withinSecs', { secs: armedLeft }) : multLabel('no')}
              </span>
            </button>
          </div>
          <div className="pred-foot">
            <span>{t('pcard.footer', { fee: feePct })}</span>
            <span className="num">{t('pcard.closesAt', { time: fmtTime(prediction.closesAt) })}</span>
          </div>
          <p className={cn('pred-hint', (short || tooSmall) && 'is-short', armedSide && 'is-armed')}>
            {!canBet
              ? t('pcard.hintLogin')
              : short
                ? t('pcard.hintShort', { points: fmtPoints(walletPoints ?? 0) })
                : tooSmall
                  ? t('pcard.hintMin', { min: MIN_AMOUNT.toLocaleString('ko-KR') })
                  : armedSide
                    ? t('pcard.hintArmed', { amount: fmtPoints(amount) })
                    : t('pcard.hintPayout', {
                        amount: amount.toLocaleString('ko-KR'),
                        payout: fmtPoints(
                          houseOn
                            ? Math.max(
                                effectivePayout(prediction, 'yes', amount, houseSeedBps),
                                effectivePayout(prediction, 'no', amount, houseSeedBps),
                              )
                            : Math.max(expectedPayout(prediction, 'yes', amount), expectedPayout(prediction, 'no', amount)),
                        ),
                        fee: feePct,
                        house: houseOn && (houseAppliesTo(prediction, 'yes') || houseAppliesTo(prediction, 'no')) ? t('pcard.houseIncluded') : '',
                      })}
          </p>
        </div>
      ) : null}

      {open ? (
        <div className="live-join" aria-label={t('pcard.liveJoinAria')}>
          <div className="lj-head">
            <span className="lj-title">{t('pcard.liveJoin')}</span>
            <span className="lj-live">
              <span className="live-dot" aria-hidden="true" />
              {t('pcard.live')}
            </span>
          </div>
          <div className="lj-list">
            {joinRows && joinRows.length ? (
              joinRows.slice(0, 5).map((row, index) => (
                <div className="lj-row" key={`${row.author}-${row.createdAt}-${index}`}>
                  <span className="lj-av" aria-hidden="true">
                    {row.author.slice(0, 1)}
                  </span>
                  <span className="lj-name">{row.author}</span>
                  <span className="lj-sep" aria-hidden="true">
                    ·
                  </span>
                  <span className="lj-bet">
                    <span className={cn('lj-side', row.side === 'yes' ? 'up' : 'down')}>
                      {sideName(row.side)}
                    </span>
                    <span className="lj-amt num">{fmtPoints(row.amount)}</span>
                  </span>
                  <em className="lj-time num">{timeAgoShort(row.createdAt, now, lang)}</em>
                </div>
              ))
            ) : (
              <EmptyState
                className="lj-empty"
                size="compact"
                icon={<Users size={19} strokeWidth={EMPTY_ICON_STROKE} />}
                title={t('pcard.noJoins')}
                data-pred-joins-empty
              />
            )}
          </div>
        </div>
      ) : null}

      {locked && !resolved ? (
        <p className="pred-hint">
          {auto ? t('pcard.lockedAuto') : t('pcard.lockedManual')}
        </p>
      ) : null}

      {isAdmin && !resolved && !canceled ? (
        confirming ? (
          <div className="pred-admin pred-admin--confirm">
            <span className="pred-admin-ask">
              {t('pcard.settleAsk', {
                outcome: confirming === 'canceled' ? t('pcard.cancel') : confirming === 'yes' ? prediction.yesLabel : prediction.noLabel,
              })}
            </span>
            <button
              type="button"
              className="pred-admin-btn is-danger"
              disabled={busy}
              onClick={() => {
                onResolve(prediction, confirming)
                setConfirming(null)
              }}
            >
              {t('pcard.settle')}
            </button>
            <button type="button" className="pred-admin-btn" onClick={() => setConfirming(null)}>
              {t('pcard.close')}
            </button>
          </div>
        ) : auto ? (
          /* 자동 마켓은 봇이 정산한다 — 운영자에게는 취소만 남긴다. */
          <div className="pred-admin pred-admin--auto">
            <span className="pred-admin-ask">{autoSettleHint(prediction)}</span>
            <button
              type="button"
              className="pred-admin-btn pred-admin-btn--ghost"
              onClick={() => setConfirming('canceled')}
            >
              {t('pcard.cancelMarket')}
            </button>
          </div>
        ) : (
          <div className="pred-admin">
            <button type="button" className="pred-admin-btn" onClick={() => setConfirming('yes')}>
              {t('pcard.confirmOutcome', { label: prediction.yesLabel })}
            </button>
            <button type="button" className="pred-admin-btn" onClick={() => setConfirming('no')}>
              {t('pcard.confirmOutcome', { label: prediction.noLabel })}
            </button>
            <button type="button" className="pred-admin-btn pred-admin-btn--ghost" onClick={() => setConfirming('canceled')}>
              {t('pcard.cancel')}
            </button>
          </div>
        )
      ) : null}
    </article>
  )
}
