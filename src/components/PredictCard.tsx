import { useEffect, useState } from 'react'
import { cn } from '../lib/format'
import {
  AMOUNT_CHIPS,
  autoSettleHint,
  expectedPayout,
  fmtPoints,
  isAutoPrediction,
  multiplierOf,
  predictionLabel,
  yesPercent,
  type MyBet,
  type Prediction,
  type Side,
} from '../lib/predictions'

import { autoLiveOf, autoPctText, autoLiveParts } from '../lib/autoMarket'
import { PredictMiniChart } from './PredictMiniChart'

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
  onBet: (prediction: Prediction, side: Side, amount: number) => void
  onResolve: (prediction: Prediction, outcome: Side | 'canceled') => void
}

function countdown(closesAt: number, now: number): { text: string; urgent: boolean; closed: boolean } {
  const left = closesAt - now
  if (left <= 0) return { text: '마감', urgent: false, closed: true }
  const totalMinutes = Math.floor(left / 60_000)
  if (totalMinutes < 60) {
    const seconds = Math.floor((left % 60_000) / 1000)
    return { text: `${totalMinutes}:${String(seconds).padStart(2, '0')} 남음`, urgent: totalMinutes < 10, closed: false }
  }
  const hours = Math.floor(totalMinutes / 60)
  if (hours < 24) {
    return { text: `${hours}시간 ${totalMinutes % 60}분 남음`, urgent: false, closed: false }
  }
  const days = Math.floor(hours / 24)
  return { text: `${days}일 ${hours % 24}시간 남음`, urgent: false, closed: false }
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
  onBet,
  onResolve,
}: PredictCardProps) {
  const [amount, setAmount] = useState(AMOUNT_CHIPS[1])
  const [confirming, setConfirming] = useState<Side | 'canceled' | null>(null)
  // 고액(10,000P 이상)은 한 번 더 누르게 확인을 받는다 — 엄지가 미끄러진 한 번에
  // 만 단위가 나가지 않도록. 3초 동안만 열려 있던 확인 상태.
  const BIG_AMOUNT = 10_000
  const [armed, setArmed] = useState<{ side: Side; until: number } | null>(null)
  const percent = yesPercent(prediction)
  const clock = countdown(prediction.closesAt, now)
  const open = prediction.status === 'open' && !clock.closed
  const locked = prediction.status === 'locked' || (prediction.status === 'open' && clock.closed)
  const resolved = prediction.status === 'resolved'
  const canceled = prediction.status === 'canceled'
  const total = prediction.yesPool + prediction.noPool
  const auto = isAutoPrediction(prediction)
  const feePct = Math.round((prediction.feeBps / 100) * 10) / 10
  // 한쪽에 70% 이상 몰려 반대쪽 배수가 2.50x 이상이면, 그 반대쪽이 '역배' 기회다.
  const REVERSE_MULT_MIN = 2.5
  const multOf = (side: Side) => (total <= 0 ? 0 : multiplierOf(prediction, side, amount))
  const reverse: Side | null =
    total <= 0
      ? null
      : percent >= 70 && multOf('no') >= REVERSE_MULT_MIN
        ? 'no'
        : 100 - percent >= 70 && multOf('yes') >= REVERSE_MULT_MIN
          ? 'yes'
          : null
  // 아직 아무도 안 건 마켓은 배당이 0.95배로 보인다: 숫자 대신 '첫 베팅'으로 알린다.
  const multLabel = (side: Side) => {
    if (total <= 0) return '첫 베팅'
    const base = `×${multOf(side).toFixed(2)}`
    return reverse === side ? `역배 ${base}` : base
  }
  // 잔액보다 큰 금액은 아예 누를 수 없게 (보유 P가 모자란데 걸리는 것처럼 보이지 않도록).
  const short = walletPoints !== null && amount > walletPoints
  const affordable = AMOUNT_CHIPS.filter((chip) => walletPoints === null || chip <= walletPoints)

  // 자동 정산 마켓은 OKX 실시간 시세로 '기준 대비 지금'을 보여 준다.
  // 시세 구독은 PredictScreen 한 곳에서만 하고, 카드는 값만 받는다.
  const autoLive = autoLiveOf(prediction, livePrice)
  const liveParts = autoLive ? autoLiveParts(autoLive) : null

  useEffect(() => {
    if (walletPoints === null || amount <= walletPoints) return
    if (affordable.length) setAmount(affordable[affordable.length - 1])
  }, [walletPoints, amount, affordable])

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
    <article className={cn('pred-card', resolved && 'is-resolved', canceled && 'is-canceled')}>
      <div className="pred-top">
        <span className="pred-cat">{predictionLabel(prediction)}</span>
        {auto ? (
          <span className="pred-auto" title={autoSettleHint(prediction)}>
            자동 정산
          </span>
        ) : null}
        <span className={cn('pred-clock', clock.urgent && 'is-urgent', clock.closed && 'is-closed')}>
          {resolved ? '정산 완료' : canceled ? '취소됨' : locked ? '마감' : clock.text}
        </span>
      </div>

      <h3 className="pred-question">{prediction.title}</h3>
      {prediction.description ? <p className="pred-desc">{prediction.description.replace(/`/g, '')}</p> : null}

      {auto && open && autoLive && liveParts && autoLive.line !== null ? (
        <div className="pred-market">
          {autoLive.live !== null ? (
            <>
              <div className="pred-live-row">
                <span className="pred-live-quote">
                  <span className="pred-live-label">{autoLive.lineLabel}</span>
                  <b className="num">{liveParts.line}</b>
                  <span className="pred-live-arrow" aria-hidden="true">
                    →
                  </span>
                  <span className="pred-live-label">현재</span>
                  <b
                    className={cn(
                      'num',
                      autoLive.tone === 'up' && 'up',
                      autoLive.tone === 'down' && 'down',
                    )}
                  >
                    {liveParts.live}
                  </b>
                </span>
                <span className={cn('pred-live-pct num', autoLive.tone)}>{autoPctText(autoLive)}</span>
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
              <span className="pred-live-pct">시세 연결 중…</span>
            </div>
          )}
        </div>
      ) : null}

      <div className="pred-bar" role="img" aria-label={`YES ${percent}% · NO ${100 - percent}%`}>
        <span className="pred-bar-yes" style={{ width: `${percent}%` }} />
        <span className="pred-bar-no" style={{ width: `${100 - percent}%` }} />
      </div>
      <div className="pred-legend">
        <span className="pred-legend-side">
          <b>{prediction.yesLabel}</b>
          <em className="num">{percent}%</em>
        </span>
        <span className="pred-legend-side pred-legend-side--no">
          <em className="num">{100 - percent}%</em>
          <b>{prediction.noLabel}</b>
        </span>
      </div>
      <p className="pred-pool">
        총 <span className="num">{fmtPoints(total)}</span> 참여
        {feePct > 0 ? ` · 수수료 ${feePct}%` : ''}
      </p>

      {bet ? (
        <div className="pred-mine">
          내 베팅 <b className="num">{fmtPoints(bet.amount)}</b> · {bet.side === 'yes' ? prediction.yesLabel : prediction.noLabel}
          {bet.settled ? (
            <span className={cn('pred-mine-result', (bet.payout ?? 0) > bet.amount ? 'is-win' : 'is-lose')}>
              {bet.payout && bet.payout > bet.amount ? `정산 +${fmtPoints(bet.payout)}` : bet.payout ? '전액 환불' : '미적중'}
            </span>
          ) : null}
        </div>
      ) : null}

      {resolved && prediction.outcome ? (
        <p className="pred-result">
          결과 · <b>{prediction.outcome === 'yes' ? prediction.yesLabel : prediction.noLabel}</b>
        </p>
      ) : null}

      {open ? (
        <div className="pred-bet">
          <div className="pred-chips" role="group" aria-label="베팅 금액">
            {AMOUNT_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                className={cn('pred-chip', amount === chip && 'is-active')}
                aria-pressed={amount === chip}
                disabled={walletPoints !== null && chip > walletPoints}
                onClick={() => {
                  setAmount(chip)
                  // 금액을 다시 고르면 확인 상태는 해제된다.
                  setArmed(null)
                }}
              >
                {chip.toLocaleString('ko-KR')}P
              </button>
            ))}
          </div>
          <div className="pred-sides">
            <button
              type="button"
              className={cn(
                'pred-side pred-side--yes',
                reverse === 'yes' && 'is-reverse',
                armedSide === 'yes' && 'is-armed',
              )}
              disabled={!canBet || busy || short}
              aria-label={
                armedSide === 'yes'
                  ? `${fmtPoints(amount)} ${prediction.yesLabel} 한 번 더 눌러 확정`
                  : undefined
              }
              onClick={() => press('yes')}
            >
              <span className="pred-side-label">
                {armedSide === 'yes' ? '한 번 더 눌러 확정' : prediction.yesLabel}
              </span>
              <span
                className={cn(
                  'pred-side-mult',
                  armedSide !== 'yes' && total > 0 && 'num',
                  reverse === 'yes' && 'is-reverse',
                  armedSide === 'yes' && 'is-armed',
                )}
              >
                {armedSide === 'yes' ? `${armedLeft}초 안에` : multLabel('yes')}
              </span>
            </button>
            <button
              type="button"
              className={cn(
                'pred-side pred-side--no',
                reverse === 'no' && 'is-reverse',
                armedSide === 'no' && 'is-armed',
              )}
              disabled={!canBet || busy || short}
              aria-label={
                armedSide === 'no'
                  ? `${fmtPoints(amount)} ${prediction.noLabel} 한 번 더 눌러 확정`
                  : undefined
              }
              onClick={() => press('no')}
            >
              <span className="pred-side-label">
                {armedSide === 'no' ? '한 번 더 눌러 확정' : prediction.noLabel}
              </span>
              <span
                className={cn(
                  'pred-side-mult',
                  armedSide !== 'no' && total > 0 && 'num',
                  reverse === 'no' && 'is-reverse',
                  armedSide === 'no' && 'is-armed',
                )}
              >
                {armedSide === 'no' ? `${armedLeft}초 안에` : multLabel('no')}
              </span>
            </button>
          </div>
          <p className={cn('pred-hint', short && 'is-short', armedSide && 'is-armed')}>
            {!canBet
              ? '로그인하면 P로 베팅할 수 있어요'
              : short
                ? `잔액이 부족해요 · 보유 ${fmtPoints(walletPoints ?? 0)}`
                : armedSide
                  ? `${fmtPoints(amount)}는 큰 금액이에요 · 한 번 더 누르면 확정돼요`
                  : `${amount.toLocaleString('ko-KR')}P 걸면 성공 시 ${fmtPoints(
                      Math.max(expectedPayout(prediction, 'yes', amount), expectedPayout(prediction, 'no', amount)),
                    )} (수수료 ${feePct}% 반영)`}
          </p>
        </div>
      ) : null}

      {locked && !resolved ? (
        <p className="pred-hint">
          {auto ? '마감됐어요. 곧 자동으로 정산돼요.' : '베팅이 마감됐어요. 운영자가 결과를 정산합니다.'}
        </p>
      ) : null}

      {isAdmin && !resolved && !canceled ? (
        confirming ? (
          <div className="pred-admin pred-admin--confirm">
            <span className="pred-admin-ask">
              {confirming === 'canceled' ? '취소' : confirming === 'yes' ? prediction.yesLabel : prediction.noLabel}로
              정산할까요?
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
              정산
            </button>
            <button type="button" className="pred-admin-btn" onClick={() => setConfirming(null)}>
              닫기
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
              마켓 취소
            </button>
          </div>
        ) : (
          <div className="pred-admin">
            <button type="button" className="pred-admin-btn" onClick={() => setConfirming('yes')}>
              {prediction.yesLabel} 확정
            </button>
            <button type="button" className="pred-admin-btn" onClick={() => setConfirming('no')}>
              {prediction.noLabel} 확정
            </button>
            <button type="button" className="pred-admin-btn pred-admin-btn--ghost" onClick={() => setConfirming('canceled')}>
              취소
            </button>
          </div>
        )
      ) : null}
    </article>
  )
}
