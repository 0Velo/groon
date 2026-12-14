/**
 * Keyboard focus helpers for modals (sheet / auth / confirm).
 *
 * A modal must take focus when it opens, keep Tab inside while it is on top,
 * and hand focus back to whatever opened it. Without this, Tab walks into the
 * page behind the dialog and a screen reader reads the background first.
 */
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

function isVisible(element: HTMLElement): boolean {
  if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') return false
  if (element.closest('[aria-hidden="true"]')) return false
  return element.getClientRects().length > 0
}

function focusableInside(container: HTMLElement | null): HTMLElement[] {
  if (!container) return []
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isVisible)
}

/** Move focus to the first control inside the dialog, else to the dialog itself. */
export function focusFirst(container: HTMLElement | null): void {
  if (!container) return
  const first = focusableInside(container)[0]
  ;(first ?? container).focus({ preventScroll: true })
}

/** Wrap Tab / Shift+Tab at the dialog edges so focus never escapes behind it. */
export function keepFocusInside(container: HTMLElement | null, event: KeyboardEvent): void {
  if (!container || event.key !== 'Tab') return
  const items = focusableInside(container)
  if (items.length === 0) {
    event.preventDefault()
    container.focus({ preventScroll: true })
    return
  }
  const first = items[0]
  const last = items[items.length - 1]
  const active = document.activeElement as HTMLElement | null
  if (!active || !container.contains(active)) {
    event.preventDefault()
    ;(event.shiftKey ? last : first).focus()
    return
  }
  if (event.shiftKey && active === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && active === last) {
    event.preventDefault()
    first.focus()
  }
}
