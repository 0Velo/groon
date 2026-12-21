import { useEffect, useRef, useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import { Sheet } from './Sheet'
import { cn } from '../lib/format'
import { pushToast } from '../lib/toast'
import {
  ALPHAX_CODE,
  ALPHAX_SIGNUP_URL,
  EXCHANGE_MISSION_POINTS,
  EXCHANGE_MISSION_STEPS,
  EXCHANGE_PAYBACK_PCT,
  EXCHANGE_VERIFY_CHANNEL,
  GROON_DISCORD_URL,
} from '../lib/exchangeMission'

interface ExchangeMissionSheetProps {
  open: boolean
  onClose: () => void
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

/** 앱 내 거래소 미션 — `첫 거래 30,000P` 안내 시트 (v0.10.0). */
export function ExchangeMissionSheet({ open, onClose }: ExchangeMissionSheetProps) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!open) setCopied(false)
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [open])

  const copyCode = async () => {
    const ok = await copyText(ALPHAX_CODE)
    if (!ok) {
      pushToast(`초대코드를 복사하지 못했어요 · 직접 입력: ${ALPHAX_CODE}`, 'error')
      return
    }
    setCopied(true)
    pushToast(`초대코드 ${ALPHAX_CODE} 복사했어요`, 'success')
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <Sheet
      open={open}
      title="첫 거래 30,000P"
      onClose={onClose}
      layer={70}
      footer={
        <div className="exm-actions">
          <a className="exm-action exm-action--ink" href={ALPHAX_SIGNUP_URL} target="_blank" rel="noopener noreferrer">
            알파엑스 가입하기
            <ExternalLink size={14} strokeWidth={2.2} aria-hidden="true" />
          </a>
          <a className="exm-action" href={GROON_DISCORD_URL} target="_blank" rel="noopener noreferrer">
            디스코드 {EXCHANGE_VERIFY_CHANNEL}
            <ExternalLink size={14} strokeWidth={2.2} aria-hidden="true" />
          </a>
        </div>
      }
    >
      <div className="exm-hero">
        <span className="exm-hero-kicker">거래소 미션</span>
        <div className="exm-hero-amount num">
          {EXCHANGE_MISSION_POINTS.toLocaleString('ko-KR')}
          <small>P</small>
        </div>
        <p className="exm-hero-desc">
          알파엑스 가입 후 <b>10 USDT 이상 입금</b>하고 <b>첫 거래</b>를 마치면 Groon 포인트 <b>30,000P</b> 지급 ·
          거래마다 <b>페이백 {EXCHANGE_PAYBACK_PCT}%</b>
        </p>
      </div>

      <div className="exm-code">
        <div className="exm-code-info">
          <span>알파엑스 초대코드</span>
          <b className="num">{ALPHAX_CODE}</b>
        </div>
        <button type="button" className={cn('exm-copy-btn', copied && 'is-copied')} onClick={() => void copyCode()}>
          {copied ? <Check size={15} strokeWidth={2.6} aria-hidden="true" /> : <Copy size={15} strokeWidth={2.1} aria-hidden="true" />}
          {copied ? '복사됨' : '복사'}
        </button>
      </div>

      <ol className="exm-steps">
        {EXCHANGE_MISSION_STEPS.map((step, index) => (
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
        초대코드 <b>{ALPHAX_CODE}</b>를 꼭 입력해야 Groon 포인트와 페이백이 적용돼요. {EXCHANGE_VERIFY_CHANNEL}에 UID를 남기면
        확인 뒤 지급됩니다.
      </p>
    </Sheet>
  )
}
