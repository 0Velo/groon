import { useEffect, useState } from 'react'
import { ChevronRight, FlaskConical } from 'lucide-react'
import { DEMO_START_BALANCE, readDemoAccount } from '../lib/demoTrading'
import { useI18n } from '../lib/i18n'

interface DemoPracticeCardProps {
  /** 차트 탭이 보이는 중인가 — 숨김 탭에서는 읽지 않는다. */
  active: boolean
  symbol?: string
  onOpenDemo?: () => void
}

function fmtUsd(value: number): string {
  if (!Number.isFinite(value)) return '—'
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/**
 * Groon v0.16.6 — 차트 탭 무료 데모 트레이딩 연습장 진입 카드.
 * (v0.16.6 에서 실전 매매를 완전히 걷어내고 무료 10,000 USDT 연습장만 남긴다.)
 * 실제 돈 0원 · 기기 localStorage 에만 저장되는 가상 계좌다.
 */
export function DemoPracticeCard({ active, symbol, onOpenDemo }: DemoPracticeCardProps) {
  const { t } = useI18n()
  const [snapshot, setSnapshot] = useState(() => readDemoAccount())

  useEffect(() => {
    if (!active) return
    const read = () => setSnapshot(readDemoAccount())
    read()
    const timer = window.setInterval(read, 3000)
    return () => window.clearInterval(timer)
  }, [active])

  if (!onOpenDemo) return null

  /* v0.16.7 i18n — 무료 모의매매 · 실제 돈 0원 · 열기 (한국어 기본 문구 유지) */
  return (
    <button
      type="button"
      className="chart-demo-card"
      data-chart-demo-practice
      onClick={onOpenDemo}
      aria-label={t('demo.cardAria')}
    >
      <span className="chart-demo-card-icon" aria-hidden="true">
        <FlaskConical size={17} strokeWidth={2.2} />
      </span>
      <span className="chart-demo-card-text">
        <b>{symbol ? t('demo.cardTitle', { symbol }) : t('demo.cardTitleFallback')}</b>
        <span className="num">
          {DEMO_START_BALANCE.toLocaleString('en-US')} USDT · {t('demo.balanceLabel')}{' '}
          <em data-demo-practice-balance>{fmtUsd(snapshot.balance)}</em> · {t('demo.positionsLabel')}{' '}
          <em data-demo-practice-positions>{t('demo.positionsCount', { count: snapshot.positions.length })}</em>
        </span>
      </span>
      <span className="chart-demo-card-cta">
        {t('common.open')}
        <ChevronRight size={15} strokeWidth={2.2} aria-hidden="true" />
      </span>
    </button>
  )
}
