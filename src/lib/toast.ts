/** Lightweight toast bus. App renders the single <Toast /> and listens for
 *  these events; any component (or hook without props) can fire feedback. */
export type ToastTone = 'info' | 'success' | 'error'

export function pushToast(message: string, tone: ToastTone = 'info'): void {
  try {
    window.dispatchEvent(new CustomEvent('tcapp:toast', { detail: { message, tone } }))
  } catch {
    /* ignore */
  }
}
