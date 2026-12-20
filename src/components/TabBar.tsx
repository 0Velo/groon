import { cn } from '../lib/format'

export type Tab = 'chat' | 'predict' | 'chart' | 'settings'

/* v0.9.0 리디자인 — 하단 탭은 얇은 라인 아이콘 + 피드/예측/차트/설정. */
const ICON = {
  chat: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-4.5v-6h-4v6H5.5A1.5 1.5 0 0 1 4 19v-8.5z" />
    </svg>
  ),
  predict: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 4.5v15M8 4.5 5.2 7.6M8 4.5l2.8 3.1M16 19.5v-15M16 19.5l-2.8-3.1M16 19.5l2.8-3.1" />
    </svg>
  ),
  chart: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 17.5l4.6-5.2 3.4 2.8L19.5 7" />
      <path d="M4.5 20h15" />
    </svg>
  ),
  settings: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8V7a2 2 0 0 1 2-2h11v3" />
      <rect x="4" y="8" width="16" height="12" rx="2.5" />
      <path d="M16 14h1.5" />
    </svg>
  ),
} as const

const TABS: { key: Tab; label: string; icon: keyof typeof ICON }[] = [
  { key: 'chat', label: '피드', icon: 'chat' },
  { key: 'predict', label: '예측', icon: 'predict' },
  { key: 'chart', label: '차트', icon: 'chart' },
  { key: 'settings', label: '지갑', icon: 'settings' },
]

interface TabBarProps {
  tab: Tab
  onChange: (tab: Tab) => void
}

export function TabBar({ tab, onChange }: TabBarProps) {
  return (
    <nav className="tabbar" aria-label="화면 전환">
      {TABS.map((item) => (
        <button
          key={item.key}
          type="button"
          className={cn('tab', tab === item.key && 'is-active')}
          aria-current={tab === item.key ? 'page' : undefined}
          onClick={() => onChange(item.key)}
        >
          <span className="tab-icon" aria-hidden="true">
            {ICON[item.icon]}
          </span>
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  )
}
