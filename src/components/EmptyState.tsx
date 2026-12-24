import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '../lib/format'

/** v0.18.1 — 빈 화면 모노 라인 아이콘 공통 굵기 (1.5px~1.75px 범위). */
export const EMPTY_ICON_STROKE = 1.6

interface EmptyStateProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  /** 24px 뷰박스 모노 라인 SVG (strokeWidth 1.5~1.75). */
  icon?: ReactNode
  title: string
  hint?: string
  /** default: 화면 빈 상태 · compact: 시트·카드 안 · inline: 한 줄 안내 */
  size?: 'default' | 'compact' | 'inline'
  /** 통과용 data-* 속성 (기존 테스트 선택자 유지). */
  [dataAttr: `data-${string}`]: unknown
}

/**
 * v0.18.1 — 빈 화면 공통 블록.
 * 흰 바탕 위에 #F4F4F5 원 + 1px #EAEAEA 헤어라인 + #71717A 모노 라인 아이콘,
 * 아래에 간결한 흑백 타이포(제목 #0D0D0D · 힌트 #8E8E93)만 둔다.
 */
export function EmptyState({ icon, title, hint, size = 'default', className, ...rest }: EmptyStateProps) {
  return (
    <div
      className={cn('empty-state', size !== 'default' && `empty-state--${size}`, className)}
      data-empty-state={size}
      {...rest}
    >
      {icon ? (
        <span className="empty-state-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <p className="empty-state-title">{title}</p>
      {hint ? <p className="empty-state-hint">{hint}</p> : null}
    </div>
  )
}
