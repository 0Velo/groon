import { Crown } from 'lucide-react'

/** Small gold ADMIN pill shown next to the designated admin's nickname. */
export function AdminBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span className={compact ? 'admin-badge admin-badge--compact' : 'admin-badge'} title="어드민" aria-label="어드민">
      <Crown size={compact ? 10 : 11} strokeWidth={2.4} aria-hidden="true" />
      ADMIN
    </span>
  )
}
