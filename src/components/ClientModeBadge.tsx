import { CLIENT_MODE_LABEL, type ClientMode } from '../lib/clientMode'
import { cn } from '../lib/format'

/** `웹앱` / `웹` 배지 — 접속자 목록·어드민 회원 목록이 같은 배지를 쓴다 (v0.10.3). */
export function ClientModeBadge({ mode, className }: { mode: ClientMode | null | undefined; className?: string }) {
  if (mode !== 'pwa' && mode !== 'web') return null
  return (
    <span className={cn('cm-badge', mode === 'pwa' ? 'cm-badge--pwa' : 'cm-badge--web', className)} data-client-mode={mode}>
      {CLIENT_MODE_LABEL[mode]}
    </span>
  )
}
