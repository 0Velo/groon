import { User } from 'lucide-react'
import { cn } from '../lib/format'

interface AvatarProps {
  /** Kept so every call site can pass the nickname; not drawn any more. */
  name: string
  size?: number
  mine?: boolean
  /** data URL of the account photo; falls back to the default user icon. */
  photo?: string | null
}

/** Round avatar: account photo when there is one, a quiet user glyph otherwise. */
export function Avatar({ size = 34, mine = false, photo = null }: AvatarProps) {
  if (photo) {
    return (
      <img
        className={cn('avatar', 'avatar--photo', mine && 'avatar--mine')}
        style={{ width: size, height: size }}
        src={photo}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
    )
  }

  // Glyph scales with the circle: 15px in a 24px card head, 44px in an 84px profile.
  // v0.18.1 — 폴백 실루엣은 1.6px 모노 라인으로 통일(#F4F4F5 바탕 + 1px 헤어라인).
  const glyphSize = Math.max(11, Math.round(size * 0.5))
  return (
    <span
      className={cn('avatar', 'avatar--icon', mine && 'avatar--mine')}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <User size={glyphSize} strokeWidth={1.6} />
    </span>
  )
}
