interface AdminBadgeProps {
  /** Kept for call-site compatibility; both variants render the same capsule. */
  variant?: 'crown' | 'operator'
}

/** Admin mark: a thin iOS-style capsule right after the nickname. */
export function AdminBadge(_props: AdminBadgeProps) {
  return (
    <span className="admin-badge" role="img" aria-label="관리자" title="관리자">
      <span aria-hidden="true">운영자</span>
    </span>
  )
}
