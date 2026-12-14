import { useEffect, useId, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { isTopLayer, popLayer, pushLayer } from '../lib/layers'

interface SheetProps {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  /** 'black' paints the panel like the OLED app background (iOS Settings look). */
  tone?: 'surface' | 'black'
  /** Stacking order; a sheet opened from another sheet needs a higher layer. */
  layer?: number
}

export function Sheet({ open, title, onClose, children, footer, tone = 'surface', layer = 50 }: SheetProps) {
  const dialogId = useId()

  // Registration is keyed to opening only: re-registering on every render would
  // put a lower sheet back on top of the one opened from it.
  useEffect(() => {
    if (!open) return
    pushLayer(dialogId)
    return () => popLayer(dialogId)
  }, [open, dialogId])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTopLayer(dialogId)) onClose()
    }
    document.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previous
    }
  }, [open, onClose, dialogId])

  if (!open) return null

  return (
    <div className="sheet-root" style={{ zIndex: layer }}>
      <div className="sheet-backdrop" onClick={onClose} aria-hidden="true" />
      <div className={tone === 'black' ? 'sheet sheet--black' : 'sheet'} role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <h2 className="sheet-title">{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="닫기">
            <X size={18} strokeWidth={2} />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer ? <div className="sheet-footer">{footer}</div> : null}
      </div>
    </div>
  )
}
