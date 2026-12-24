import { useEffect, useId, useRef } from 'react'
import { isTopLayer, popLayer, pushLayer } from '../lib/layers'
import { useI18n } from '../lib/i18n'

interface EventPromoModalProps {
  open: boolean
  /** `닫기` · 배경 클릭 · ESC — 이번 세션에서만 닫는다. */
  onClose: () => void
  /** `오늘 하루 보지 않기` — 오늘 날짜를 localStorage 에 저장한다. */
  onHideToday: () => void
  /** `[이벤트 모아보기]` — 모달을 닫고 이벤트 시트를 연다. */
  onOpenEvents: () => void
}

/**
 * Groon v0.18.2 — 첫 진입 이벤트 배너 모달 (흑백 고밀도 모노톤).
 *
 *  · 배경 딤드 + 둥근 카드(최대 360px) + 상단 16:9 배너 + 짧은 제목/1줄 설명 + 딥블랙 CTA
 *  · 하단 액션 바(1px 헤어라인 · 2등분): `오늘 하루 보지 않기` | `닫기`
 *  · 노출 조건(하루 1회·인증 콜백 제외·다른 시트 열림 제외)은 App + lib/eventPromo.ts 가 판단한다.
 */
export function EventPromoModal({ open, onClose, onHideToday, onOpenEvents }: EventPromoModalProps) {
  const { t } = useI18n()
  const dialogId = useId()
  const cardRef = useRef<HTMLDivElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    pushLayer(dialogId)
    return () => popLayer(dialogId)
  }, [open, dialogId])

  useEffect(() => {
    if (!open) return
    const frame = window.requestAnimationFrame(() => cardRef.current?.focus({ preventScroll: true }))
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTopLayer(dialogId)) onCloseRef.current()
    }
    document.addEventListener('keydown', onKey)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.cancelAnimationFrame(frame)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
    }
  }, [open, dialogId])

  if (!open) return null

  return (
    <div
      className="promo-modal-root"
      data-event-promo-modal
      role="dialog"
      aria-modal="true"
      aria-label={t('events.promoAria')}
    >
      <div className="promo-modal-backdrop" data-event-promo-backdrop onClick={onClose} aria-hidden="true" />
      <div ref={cardRef} className="promo-modal-card" tabIndex={-1}>
        <div className="promo-modal-banner">
          <img
            src="./events/drop-05sol.webp"
            alt={t('events.drop.title')}
            width={1200}
            height={675}
            draggable={false}
          />
        </div>
        <div className="promo-modal-body">
          <span className="promo-modal-kicker">{t('events.promoKicker')}</span>
          <h2 className="promo-modal-title">{t('events.promoTitle')}</h2>
          <p className="promo-modal-desc">{t('events.promoDesc')}</p>
          <button type="button" className="promo-modal-cta" data-event-promo-cta onClick={onOpenEvents}>
            {t('events.promoCta')}
          </button>
        </div>
        <div className="promo-modal-actions">
          <button
            type="button"
            className="promo-modal-action"
            data-event-promo-hide-today
            onClick={onHideToday}
          >
            {t('events.hideToday')}
          </button>
          <button
            type="button"
            className="promo-modal-action promo-modal-action--close"
            data-event-promo-close
            onClick={onClose}
          >
            {t('events.close')}
          </button>
        </div>
      </div>
    </div>
  )
}
