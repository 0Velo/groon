import { useId, useRef } from 'react'
import { cn } from '../lib/format'

export interface SegmentOption<T extends string> {
  value: T
  label: string
}

interface SegmentedProps<T extends string> {
  options: SegmentOption<T>[]
  value: T
  onChange: (value: T) => void
  label: string
  size?: 'md' | 'sm'
  /**
   * 'tabs' = 화면(패널)을 고르는 세그먼트, 'choice' = 한 가지 값을 고르는 선택지.
   * 화면 전환은 tablist/tab, 값 선택은 group/pressed 가 맞는 역할이다.
   */
  variant?: 'tabs' | 'choice'
  /** tabs 일 때 이 세그먼트가 여는 패널의 id — 탭과 패널을 이어 준다. */
  panelId?: string
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size = 'md',
  variant = 'tabs',
  panelId,
}: SegmentedProps<T>) {
  const activeIndex = Math.max(0, options.findIndex((option) => option.value === value))
  const id = useId()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const isTabs = variant === 'tabs'

  // 탭은 화살표 키로 옮겨 다니는 것이 규칙이다 — 초점도 같이 옮긴다.
  const move = (delta: number) => {
    const next = options[(activeIndex + delta + options.length) % options.length]
    if (!next) return
    onChange(next.value)
    const buttons = rootRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    buttons?.[(activeIndex + delta + options.length) % options.length]?.focus()
  }

  return (
    <div
      ref={rootRef}
      className={cn('segmented', size === 'sm' && 'segmented--sm')}
      role={isTabs ? 'tablist' : 'group'}
      aria-label={label}
      onKeyDown={
        isTabs
          ? (event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault()
                move(1)
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault()
                move(-1)
              }
            }
          : undefined
      }
    >
      <span
        className="segmented-thumb"
        aria-hidden="true"
        style={{
          width: `calc((100% - 4px) / ${options.length})`,
          transform: `translateX(${activeIndex * 100}%)`,
        }}
      />
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            id={`${id}-${option.value}`}
            type="button"
            {...(isTabs
              ? {
                  role: 'tab',
                  'aria-selected': active,
                  'aria-controls': panelId,
                  tabIndex: active ? 0 : -1,
                }
              : { 'aria-pressed': active })}
            className={cn('segmented-item', active && 'is-active')}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
