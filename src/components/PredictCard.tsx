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

import { autoInstIdOf, autoLiveOf, autoPctText, autoLiveParts } from '../lib/autoMarket'
import { useMarket } from '../hooks/useMarket'
import { PredictMiniChart } from './PredictMiniChart'

/** 자동 마켓의 실시간 종목 — 자동 마켓이 아니면 null. */
function autoLiveInstIdOf(prediction: Prediction): string | null {
  return isAutoPrediction(prediction) ? autoInstIdOf(prediction) : null
}

interface PredictCardProps {
  prediction: Prediction
  bet: MyBet | null
  now: number
  isAdmin: boolean
  canBet: boolean
  /** 내 지갑 잔액(P). null 이면 아직 모름 — 버튼을 잠그지 않는다. */
  walletPoints?: number | null
  busy: boolean
  /** 화면에 보이는 카드인가 — 숨은 탭의 미니 차트는 폴링을 멈춘다. */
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
  active = true,
  onBet,
  onResolve,
}: PredictCardProps) {
  const [amount, setAmount] = useState(AMOUNT_CHIPS[1])
  const [confirming, setConfirming] = useState<Side | 'canceled' | null>(null)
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
  const { prices, ensureTicker } = useMarket()
  const liveInstId = autoLiveInstIdOf(prediction)
  const autoLive = autoLiveOf(prediction, liveInstId ? prices[liveInstId]?.last : undefined)
  useEffect(() => {
    if (!liveInstId || prediction.status !== 'open') return
    ensureTicker(liveInstId)
  }, [liveInstId, prediction.status, ensureTicker])
  const liveParts = autoLive ? autoLiveParts(autoLive) : null

  useEffect(() => {
    if (walletPoints === null || amount <= walletPoints) return
    if (affordable.length) setAmount(affordable[affordable.length - 1])
  }, [walletPoints, amount, affordable])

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

      {auto && autoLive && liveParts && autoLive.line !== null ? (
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
              {autoLive.instId ? (
                <PredictMiniChart
                  instId={autoLive.instId}
                  kind={prediction.autoKind ?? ''}
                  line={autoLive.line}
                  live={autoLive.live ?? undefined}
                  tone={autoLive.tone}
                  paused={!active || prediction.status !== 'open'}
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
                onClick={() => setAmount(chip)}
              >
                {chip.toLocaleString('ko-KR')}P
              </button>
            ))}
          </div>
          <div className="pred-sides">
            <button
              type="button"
              className={cn('pred-side pred-side--yes', reverse === 'yes' && 'is-reverse')}
              disabled={!canBet || busy || short}
              onClick={() => onBet(prediction, 'yes', amount)}
            >
              <span className="pred-side-label">{prediction.yesLabel}</span>
              <span className={cn('pred-side-mult', total > 0 && 'num', reverse === 'yes' && 'is-reverse')}>
                {multLabel('yes')}
              </span>
            </button>
            <button
              type="button"
              className={cn('pred-side pred-side--no', reverse === 'no' && 'is-reverse')}
              disabled={!canBet || busy || short}
              onClick={() => onBet(prediction, 'no', amount)}
            >
              <span className="pred-side-label">{prediction.noLabel}</span>
              <span className={cn('pred-side-mult', total > 0 && 'num', reverse === 'no' && 'is-reverse')}>
                {multLabel('no')}
              </span>
            </button>
          </div>
          <p className={cn('pred-hint', short && 'is-short')}>
            {!canBet
              ? '로그인하면 P로 베팅할 수 있어요'
              : short
                ? `잔액이 부족해요 · 보유 ${fmtPoints(walletPoints ?? 0)}`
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
