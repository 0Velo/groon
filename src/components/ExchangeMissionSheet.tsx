import { useEffect, useRef, useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import { Sheet } from './Sheet'
import { cn } from '../lib/format'
import { pushToast } from '../lib/toast'
import {
  EXCHANGES,
  EXCHANGE_MISSION_TITLE,
  GROON_DISCORD_URL,
  isExchangeLive,
  liveExchanges,
  missionStepsFor,
  type ExchangeConfig,
} from '../lib/exchangeMission'

interface ExchangeMissionSheetProps {
  open: boolean
  onClose: () => void
  /** 기본은 라이브 거래소만. 테스트·미리보기에서 목록을 직접 넘길 수 있다. */
  exchanges?: ExchangeConfig[]
}

async function copyText(value: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch {
    /* clipboard API 가 막힌 브라우저: 아래 execCommand 폴백 */
  }
  try {
    const area = document.createElement('textarea')
    area.value = value
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

/**
 * 앱 내 거래소 미션 — `첫 거래 30,000P` 안내 시트 (v0.10.1 멀티 거래소).
 * 라이브 거래소가 2곳 이상이면 상단 탭으로 병행 노출하고,
 * 빈 슬롯(미라이브)은 목록에서 걸러 빈 복사 버튼·깨진 링크가 보이지 않게 한다.
 */
export function ExchangeMissionSheet({ open, onClose, exchanges = EXCHANGES }: ExchangeMissionSheetProps) {
  const available = liveExchanges(Array.isArray(exchanges) ? exchanges : [])
  const [activeId, setActiveId] = useState<string>(available[0]?.id ?? '')
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!open) {
      setCopied(false)
      return
    }
    // 시트를 열 때마다 첫 라이브 거래소로 — 설정이 바뀌어 라이브가 늘어도 안전하다.
    setActiveId((prev) => (available.some((exchange) => exchange.id === prev) ? prev : available[0]?.id ?? ''))
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const active: ExchangeConfig | undefined =
    available.find((exchange) => exchange.id === activeId) ?? available[0]
  const live = isExchangeLive(active)

  useEffect(() => {
    setCopied(false)
  }, [active?.id])

  const copyCode = async () => {
    if (!active || !live) return
    const ok = await copyText(active.code)
    if (!ok) {
      pushToast(`초대코드를 복사하지 못했어요 · 직접 입력: ${active.code}`, 'error')
      return
    }
    setCopied(true)
    pushToast(`초대코드 ${active.code} 복사했어요`, 'success')
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setCopied(false), 1800)
  }

  if (!active || !live) {
    return (
      <Sheet open={open} title={EXCHANGE_MISSION_TITLE} onClose={onClose} layer={70}>
        <div className="exm-empty">
          <b>진행 중인 거래소 미션이 없어요</b>
          <span>새 미션이 준비되면 여기에 표시됩니다.</span>
        </div>
      </Sheet>
    )
  }

  const steps = missionStepsFor(active)
  const payout = active.payoutPct as number

  return (
    <Sheet
      open={open}
      title={EXCHANGE_MISSION_TITLE}
      onClose={onClose}
      layer={70}
      footer={
        <div className="exm-actions">
          <a className="exm-action exm-action--ink" href={active.signupUrl} target="_blank" rel="noopener noreferrer">
            {active.name} 가입하기
            <ExternalLink size={14} strokeWidth={2.2} aria-hidden="true" />
          </a>
          <a className="exm-action" href={GROON_DISCORD_URL} target="_blank" rel="noopener noreferrer">
            디스코드 {active.verifyChannel}
            <ExternalLink size={14} strokeWidth={2.2} aria-hidden="true" />
          </a>
        </div>
      }
    >
      {available.length > 1 ? (
        <div className="exm-tabs" role="tablist" aria-label="거래소 선택">
          {available.map((exchange) => (
            <button
              key={exchange.id}
              type="button"
              role="tab"
              className={cn('exm-tab', exchange.id === active.id && 'is-active')}
              aria-selected={exchange.id === active.id}
              data-exchange={exchange.id}
              onClick={() => setActiveId(exchange.id)}
            >
              {exchange.name}
            </button>
          ))}
        </div>
      ) : null}

      <div className="exm-hero" data-exchange={active.id}>
        <span className="exm-hero-kicker">거래소 미션</span>
        <div className="exm-hero-amount num">
          {active.points.toLocaleString('ko-KR')}
          <small>P</small>
        </div>
        <p className="exm-hero-desc">
          {active.name} 가입 후 <b>{active.minDepositUsdt} USDT 이상 입금</b>하고 <b>첫 거래</b>를 마치면 Groon 포인트{' '}
          <b>{active.points.toLocaleString('ko-KR')}P</b> 지급 · 거래마다 <b>페이백 {payout}%</b>
        </p>
      </div>

      <div className="exm-code">
        <div className="exm-code-info">
          <span>{active.name} 초대코드</span>
          <b className="num">{active.code}</b>
        </div>
        <button type="button" className={cn('exm-copy-btn', copied && 'is-copied')} onClick={() => void copyCode()}>
          {copied ? <Check size={15} strokeWidth={2.6} aria-hidden="true" /> : <Copy size={15} strokeWidth={2.1} aria-hidden="true" />}
          {copied ? '복사됨' : '복사'}
        </button>
      </div>

      <ol className="exm-steps">
        {steps.map((step, index) => (
          <li key={step.id} className="exm-step" data-step={step.id}>
            <span className="exm-step-num num" aria-hidden="true">
              {index + 1}
            </span>
            <div>
              <b>{step.title}</b>
              <span>{step.body}</span>
            </div>
          </li>
        ))}
      </ol>

      <p className="exm-note">
        초대코드 <b>{active.code}</b>를 꼭 입력해야 Groon 포인트와 페이백이 적용돼요. {active.verifyChannel}에 UID를 남기면
        확인 뒤 지급됩니다.
      </p>
    </Sheet>
  )
}
