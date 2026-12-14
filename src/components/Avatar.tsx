import { cn } from '../lib/format'

interface AvatarProps {
  name: string
  size?: number
  mine?: boolean
}

export function Avatar({ name, size = 34, mine = false }: AvatarProps) {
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
