import { AlertCircle, Check } from 'lucide-react'
import { cn } from '../lib/format'
import type { ToastTone } from '../lib/toast'

interface ToastProps {
  message: string | null
  tone?: ToastTone
}

/** Single app-wide toast: a thin pill that drops in under the Dynamic Island,
 *  stays 1.8s, and leaves. Rendered once by App; fed by the tcapp:toast bus. */
export function Toast({ message, tone = 'info' }: ToastProps) {
  return (
    <div
      className={cn('toast', message && 'is-visible', tone !== 'info' && `toast--${tone}`)}
      role="status"
      aria-live="polite"
    >
      {message ? (
        <>
          {tone === 'success' ? (
            <Check className="toast-icon" size={13} strokeWidth={2.6} aria-hidden="true" />
          ) : tone === 'error' ? (
            <AlertCircle className="toast-icon" size={13} strokeWidth={2.4} aria-hidden="true" />
          ) : null}
          <span className="toast-text">{message}</span>
        </>
      ) : null}
    </div>
  )
}
