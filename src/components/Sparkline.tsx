import { useEffect, useState } from 'react'
import { fetchCandlesCached } from '../lib/okx'
import { cn } from '../lib/format'

interface SparklineProps {
  instId: string
  /** 카드에서 지금 보이는가 — 숨은 탭에서는 요청하지 않는다. */
  active?: boolean
  /** 선 색을 카드 손익 방향에 맞춘다(없으면 5분봉 자체 흐름). */
  tone?: 'up' | 'down' | 'flat'
}

/** 5분봉 30개 종가 — 종목별 1분 캐시(여러 카드가 같은 종목을 함께 쓴다). */
const SPARK_LIMIT = 30
const SPARK_TTL = 60_000

/**
 * 타점 카드 안의 OKX 5분봉 미니 스파크라인 (v0.9.0 리디자인).
 * 실제 OKX 캔들 종가를 그대로 선으로 잇는다.
 */
export function Sparkline({ instId, active = true, tone }: SparklineProps) {
  const [closes, setCloses] = useState<number[] | null>(null)

  useEffect(() => {
    if (!active || !instId) return
    let alive = true
    fetchCandlesCached(instId, '5m', SPARK_LIMIT, SPARK_TTL)
      .then((candles) => {
        if (!alive || !candles.length) return
        setCloses(candles.slice(-SPARK_LIMIT).map((candle) => candle.close))
      })
      .catch(() => {
        /* 시세가 없으면 카드의 숫자만 보여 준다 */
      })
    return () => {
      alive = false
    }
  }, [instId, active])

  if (!closes || closes.length < 2) {
    return (
      <span className="spark spark--empty" aria-hidden="true" data-spark-points="0">
        <svg viewBox="0 0 74 38" fill="none" preserveAspectRatio="none">
          <line x1="2" y1="24" x2="72" y2="24" stroke="currentColor" strokeWidth="1.4" strokeDasharray="3 3" opacity="0.35" />
        </svg>
      </span>
    )
  }

  const W = 74
  const H = 38
  const PAD = 3
  const min = Math.min(...closes)
  const max = Math.max(...closes)
  const span = max - min || 1
  const stepX = (W - PAD * 2) / (closes.length - 1)
  const points = closes
    .map((value, index) => {
      const x = PAD + index * stepX
      const y = PAD + (1 - (value - min) / span) * (H - PAD * 2)
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
  const rising = closes[closes.length - 1] >= closes[0]
  const color = tone === 'up' || (!tone && rising) ? 'var(--green)' : tone === 'down' ? 'var(--red)' : rising ? 'var(--green)' : 'var(--red)'
  const firstY = Number(points.split(' ')[0].split(',')[1])

  return (
    <span className={cn('spark')} aria-hidden="true" data-spark-points={closes.length}>
      <svg viewBox={`0 0 ${W} ${H}`} fill="none" preserveAspectRatio="none">
        <line x1={PAD} y1={firstY} x2={W - PAD} y2={firstY} stroke="currentColor" strokeWidth="1" strokeDasharray="2 3" opacity="0.28" />
        <polyline
          points={points}
          fill="none"
          stroke={color}
          strokeWidth="1.7"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </span>
  )
}
