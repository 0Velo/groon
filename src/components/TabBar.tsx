import { cn } from '../lib/format'

/** Groon v0.10.4 — 5탭: 피드 · 예측 · 차트 · 지갑 · 설정 (지갑/설정 분리). */
export type Tab = 'chat' | 'predict' | 'chart' | 'wallet' | 'settings'

/* 하단 탭 — 얇은 라인 아이콘. */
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
  wallet: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8V7a2 2 0 0 1 2-2h11v3" />
      <rect x="4" y="8" width="16" height="12" rx="2.5" />
      <path d="M16 14h1.5" />
    </svg>
  ),
  settings: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h7M15 17h5" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="12" r="2" />
      <circle cx="13" cy="17" r="2" />
    </svg>
  ),
} as const

const TABS: { key: Tab; label: string; icon: keyof typeof ICON }[] = [
  { key: 'chat', label: '피드', icon: 'chat' },
  { key: 'predict', label: '예측', icon: 'predict' },
  { key: 'chart', label: '차트', icon: 'chart' },
  { key: 'wallet', label: '지갑', icon: 'wallet' },
  { key: 'settings', label: '설정', icon: 'settings' },
]

interface TabBarProps {
  tab: Tab
  onChange: (tab: Tab) => void
}

export function TabBar({ tab, onChange }: TabBarProps) {
  return (
    <nav className="tabbar" aria-label="화면 전환" data-tabbar-tabs={TABS.length}>
      {TABS.map((item) => (
        <button
          key={item.key}
          type="button"
          data-tab={item.key}
          className={cn('tab', tab === item.key && 'is-active')}
          aria-current={tab === item.key ? 'page' : undefined}
          onClick={() => onChange(item.key)}
        >
          <span className="tab-icon" aria-hidden="true">
            {ICON[item.icon]}
          </span>
          <span className="tab-label">{item.label}</span>
        </button>
      ))}
    </nav>
  )
}
