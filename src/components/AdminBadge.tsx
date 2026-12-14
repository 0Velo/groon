interface AdminBadgeProps {
  /** Kept for call-site compatibility; both variants render text only. */
  variant?: 'crown' | 'operator'
}

/** Admin mark: quiet silver 운영자 text only — no icon, no pill, no colour. */
export function AdminBadge(_props: AdminBadgeProps) {
  return (
    <span className="admin-badge" role="img" aria-label="관리자" title="관리자">
      <span aria-hidden="true">운영자</span>
    </span>
  )
}
