import { cn } from '../lib/format'
import type { MiniGrade } from '../lib/grade'

interface MiniGradeBadgeProps {
  grade?: MiniGrade | null
  className?: string
}

/** v0.9.8 — 닉네임 옆 미니 등급 뱃지 (TOP 1~3 딥블랙 · N연승 헤어라인 · 그 외 등급 없음 v0.11.1~). */
export function MiniGradeBadge({ grade, className }: MiniGradeBadgeProps) {
  if (!grade) return null
  return <span className={cn('mgrade', grade.top && 'top', className)}>{grade.label}</span>
}
