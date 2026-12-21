import { useEffect, useState } from 'react'
import { cn } from '../lib/format'
import { fmtPoints, multiplierOf, type Side } from '../lib/predictions'
import { pushToast } from '../lib/toast'
import { useQuickPrediction } from '../hooks/useQuickPrediction'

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
          <span className="qp-title">지금 이 자리 5분 예측</span>
        </div>
        <div className="qp-meta">
          <span>{base} 5분 회차</span>
          <span>{quick.loading ? '마켓 불러오는 중…' : '열린 5분 마켓이 없어요'}</span>
        </div>
        {onOpenPredict ? (
          <button type="button" className="qp-empty-btn" onClick={onOpenPredict}>
            예측 탭에서 다른 마켓 보기
          </button>
        ) : null}
      </div>
    )
  }

  const left = market.closesAt - quick.now
  const urgent = left > 0 && left < 10 * 60_000
  const total = market.yesPool + market.noPool
  const short = quick.wallet !== null && amount > quick.wallet.points
  const oddsOf = (side: Side) => (total > 0 ? `×${multiplierOf(market, side, amount).toFixed(2)}` : '첫 베팅')
  const yesPct = total > 0 ? Math.round((market.yesPool / total) * 100) : 50

  const press = async (side: Side) => {
    if (quick.mode === 'server' && !authed) {
      onRequireLogin()
      pushToast('로그인하면 베팅할 수 있어요')
      return
    }
    if (short) {
      pushToast('포인트가 부족해요')
      return
    }
    const error = await quick.place(side, amount)
    if (error === 'NETWORK') pushToast('베팅을 보내지 못했어요. 잠시 뒤 다시 해 주세요', 'error')
    else if (error === 'GUEST') onRequireLogin()
    else if (error === 'INSUFFICIENT') pushToast('포인트가 부족해요')
    else if (error === 'CLOSED') pushToast('이미 마감된 예측이에요')
    else if (error === 'AMOUNT') pushToast('금액을 다시 확인해 주세요')
    else if (!error) pushToast(`${fmtPoints(amount)} 베팅 완료`, 'success')
  }

  return (
    <div className="quick-pred" id="quickPred">
      <div className="qp-head">
        <span className="qp-title">지금 이 자리 5분 예측</span>
        <span className={cn('qp-time', urgent && 'urgent')}>
          <span className="live-dot" aria-hidden="true" />
          <span className="num">{mmss(left)}</span> 남음
        </span>
      </div>
      <div className="qp-meta">
        <span>
          {base} 5분 회차 · {market.title.replace(/^[A-Z0-9]+\s*,\s*/, '')}
        </span>
        <span className="num">판돈 {fmtPoints(total)}P</span>
      </div>
      <div className="qp-pool" aria-hidden="true">
        <div className="qp-pool-up" style={{ width: `${yesPct}%` }} />
        <div className="qp-pool-down" style={{ width: `${100 - yesPct}%` }} />
      </div>
      <div className="qp-amts" role="group" aria-label="빠른 금액">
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
          aria-label={`${fmtPoints(amount)} 위에 베팅`}
          disabled={quick.busy || short || left <= 0}
          onClick={() => void press('yes')}
        >
          <span className="qp-side">위</span>
          <span className="sb-odds num">{oddsOf('yes')}</span>
        </button>
        <button
          type="button"
          className="qp-btn down-btn"
          aria-label={`${fmtPoints(amount)} 아래에 베팅`}
          disabled={quick.busy || short || left <= 0}
          onClick={() => void press('no')}
        >
          <span className="qp-side">아래</span>
          <span className="sb-odds num">{oddsOf('no')}</span>
        </button>
      </div>
      <button type="button" className="pool-house qp-house" onClick={onOpenHouse} aria-label="하우스 풀 안내 보기">
        <span className="ph-tag">하우스 풀</span>
        <span className="ph-text">한쪽만 걸리면 25% 시드 · 환불 없이 정산</span>
      </button>
      <div className="qp-foot">
        <span>누르면 바로 베팅 · 예측 포인트 차감</span>
        <span className="num">
          {quick.wallet ? `보유 ${fmtPoints(quick.wallet.points)}` : '보유 —'}
        </span>
      </div>
    </div>
  )
}
