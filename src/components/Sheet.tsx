import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { isTopLayer, popLayer, pushLayer } from '../lib/layers'
import { focusFirst, keepFocusInside } from '../lib/focus'
import { useI18n } from '../lib/i18n'

interface SheetProps {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  /** v0.17.0 — 제목 옆 잉크 알약(예: 10,000 USDT 무료). */
  titleBadge?: ReactNode
  /** 'black' paints the panel like the OLED app background (iOS Settings look). */
  tone?: 'surface' | 'black'
  /** Stacking order; a sheet opened from another sheet needs a higher layer. */
  layer?: number
  /** Extra class on the scrolling body (scrollbar hiding, custom spacing). */
  bodyClassName?: string
}

export function Sheet({ open, title, onClose, children, footer, titleBadge, tone = 'surface', layer = 50, bodyClassName }: SheetProps) {
  const { t } = useI18n()
  const dialogId = useId()
  const panelRef = useRef<HTMLDivElement | null>(null)
  // Parents pass a fresh arrow each render; the focus effect must not re-run on that.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  // Registration is keyed to opening only: re-registering on every render would
  // put a lower sheet back on top of the one opened from it.
  useEffect(() => {
    if (!open) return
    pushLayer(dialogId)
    return () => popLayer(dialogId)
  }, [open, dialogId])

  // Focus: remember who opened the sheet, move into it, trap Tab while it is
  // the top layer (a sheet opened from this one owns the keyboard then), and
  // give focus back on close.
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null
    const panel = panelRef.current
    const frame = window.requestAnimationFrame(() => focusFirst(panel))
    const onKey = (event: KeyboardEvent) => {
      if (!isTopLayer(dialogId)) return
      if (event.key === 'Tab') keepFocusInside(panel, event)
      else if (event.key === 'Escape') onCloseRef.current()
    }
    document.addEventListener('keydown', onKey)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.cancelAnimationFrame(frame)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
      // The opener may itself be gone (sheet inside a sheet): focus quietly fails.
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true })
    }
  }, [open, dialogId])

  if (!open) return null

  return (
    <div className="sheet-root" style={{ zIndex: layer }}>
      <div className="sheet-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        className={tone === 'black' ? 'sheet sheet--black' : 'sheet'}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <h2 className="sheet-title">{title}</h2>
          {titleBadge ? <div className="sheet-title-badge">{titleBadge}</div> : null}
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('sheet.closeAria')}>
            <X size={18} strokeWidth={2} />
          </button>
        </div>
        <div className={bodyClassName ? `sheet-body ${bodyClassName}` : 'sheet-body'}>{children}</div>
        {footer ? <div className="sheet-footer">{footer}</div> : null}
      </div>
    </div>
  )
}
