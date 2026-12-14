import { cn } from '../lib/format'

interface AvatarProps {
  name: string
  size?: number
  mine?: boolean
  /** data URL of the account photo; falls back to the initial. */
  photo?: string | null
}

export function Avatar({ name, size = 34, mine = false, photo = null }: AvatarProps) {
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

  const initial = Array.from(name.trim())[0] ?? '?'
  return (
    <span
      className={cn('avatar', mine && 'avatar--mine')}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
      aria-hidden="true"
    >
      {initial.toUpperCase()}
    </span>
  )
}
