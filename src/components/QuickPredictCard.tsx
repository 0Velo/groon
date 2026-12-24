import { useEffect, useState } from 'react'
import { Clock } from 'lucide-react'
import { cn } from '../lib/format'
import { fmtPoints, multiplierOf, type Side } from '../lib/predictions'
import { pushToast } from '../lib/toast'
import { useQuickPrediction } from '../hooks/useQuickPrediction'
import { useI18n } from '../lib/i18n'

interface QuickPredictCardProps {
  /** 차트에 띄운 종목 — 예) BTC-USDT-SWAP */
  instId: string
  active: boolean
  authed: boolean
  discordId: string | null
  onRequireLogin: () => void
  /** 열린 5분 마켓이 없을 때 예측 탭으로 안내. */
  onOpenPredict?: () => void
  /** 하우스 풀 안내 시트. */
  onOpenHouse?: () => void
}

const QUICK_AMOUNTS = [1000, 5000, 10000]

function mmss(left: number): string {
  const safe = Math.max(0, left)
  const minutes = Math.floor(safe / 60_000)
  const seconds = Math.floor((safe % 60_000) / 1000)
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/**
 * v0.9.8 — 차트 탭 하단 '지금 이 자리 5분 예측' (시안 v2 quick-pred).
 * 이 코인의 열린 5분 업다운 마켓에 금액을 고르고 위/아래로 바로 베팅한다.
 */
export function QuickPredictCard({
  instId,
  active,
  authed,
  discordId,
  onRequireLogin,
  onOpenPredict,
  onOpenHouse,
}: QuickPredictCardProps) {
  const { t } = useI18n()
  const quick = useQuickPrediction(instId, active, discordId)
  const [amount, setAmount] = useState(5000)
  const base = instId.split('-')[0]
  const market = quick.market

  // 5분 회차가 새로 열리면 선택 금액은 5,000P 기본으로 돌아간다.
  useEffect(() => {
    setAmount(5000)
  }, [market?.id])

  if (!market) {
    return (
      <div className="quick-pred" id="quickPred">
        <div className="qp-head">
          <span className="qp-title">{t('quick.title')}</span>
        </div>
        <div className="qp-meta">
          <span>{t('quick.round', { base })}</span>
          {quick.loading ? (
            <span>{t('quick.loading')}</span>
          ) : (
            <span className="qp-empty-inline">
              <Clock size={13} strokeWidth={1.6} aria-hidden="true" />
              {t('quick.empty')}
            </span>
          )}
        </div>
        {onOpenPredict ? (
          <button type="button" className="qp-empty-btn" onClick={onOpenPredict}>
            {t('quick.otherMarkets')}
          </button>
        ) : null}
      </div>
    )
  }

  const left = market.closesAt - quick.now
  const urgent = left > 0 && left < 10 * 60_000
  const total = market.yesPool + market.noPool
  const short = quick.wallet !== null && amount > quick.wallet.points
  const oddsOf = (side: Side) => (total > 0 ? `×${multiplierOf(market, side, amount).toFixed(2)}` : t('quick.firstBet'))
  const yesPct = total > 0 ? Math.round((market.yesPool / total) * 100) : 50

  const press = async (side: Side) => {
    if (quick.mode === 'server' && !authed) {
      onRequireLogin()
      pushToast(t('predict.errGuest'))
      return
    }
    if (short) {
      pushToast(t('predict.errInsufficient'))
      return
    }
    const error = await quick.place(side, amount)
    if (error === 'NETWORK') pushToast(t('predict.errNetwork'), 'error')
    else if (error === 'GUEST') onRequireLogin()
    else if (error === 'INSUFFICIENT') pushToast(t('predict.errInsufficient'))
    else if (error === 'CLOSED') pushToast(t('predict.errClosed'))
    else if (error === 'AMOUNT') pushToast(t('predict.errAmount'))
    else if (!error) pushToast(t('predict.toastBetDone', { amount: fmtPoints(amount) }), 'success')
  }

  return (
    <div className="quick-pred" id="quickPred">
      <div className="qp-head">
        <span className="qp-title">{t('quick.title')}</span>
        <span className={cn('qp-time', urgent && 'urgent')}>
          <span className="live-dot" aria-hidden="true" />
          <span className="num">{mmss(left)}</span> {t('quick.left')}
        </span>
      </div>
      <div className="qp-meta">
        <span>
          {t('quick.round', { base })} · {market.title.replace(/^[A-Z0-9]+\s*,\s*/, '')}
        </span>
        <span className="num">{t('quick.pot', { total: fmtPoints(total) })}</span>
      </div>
      <div className="qp-pool" aria-hidden="true">
        <div className="qp-pool-up" style={{ width: `${yesPct}%` }} />
        <div className="qp-pool-down" style={{ width: `${100 - yesPct}%` }} />
      </div>
      <div className="qp-amts" role="group" aria-label={t('quick.amountsAria')}>
        {QUICK_AMOUNTS.map((chip) => (
          <button
            key={chip}
            type="button"
            className={cn('qp-amt num', amount === chip && 'active')}
            aria-pressed={amount === chip}
            disabled={quick.wallet !== null && chip > quick.wallet.points}
            onClick={() => setAmount(chip)}
          >
            {chip.toLocaleString('ko-KR')}P
          </button>
        ))}
      </div>
      <div className="qp-btns">
        <button
          type="button"
          className="qp-btn up-btn"
          aria-label={t('quick.betUpAria', { amount: fmtPoints(amount) })}
          disabled={quick.busy || short || left <= 0}
          onClick={() => void press('yes')}
        >
          <span className="qp-side">{t('quick.up')}</span>
          <span className="sb-odds num">{oddsOf('yes')}</span>
        </button>
        <button
          type="button"
          className="qp-btn down-btn"
          aria-label={t('quick.betDownAria', { amount: fmtPoints(amount) })}
          disabled={quick.busy || short || left <= 0}
          onClick={() => void press('no')}
        >
          <span className="qp-side">{t('quick.down')}</span>
          <span className="sb-odds num">{oddsOf('no')}</span>
        </button>
      </div>
      <button type="button" className="pool-house qp-house" onClick={onOpenHouse} aria-label={t('quick.houseAria')}>
        <span className="ph-tag">{t('quick.house')}</span>
        <span className="ph-text">{t('quick.houseText')}</span>
      </button>
      <div className="qp-foot">
        <span>{t('quick.tapHint')}</span>
        <span className="num">
          {quick.wallet ? t('quick.hold', { points: fmtPoints(quick.wallet.points) }) : t('quick.holdNone')}
        </span>
      </div>
    </div>
  )
}
