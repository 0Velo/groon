import { CandlestickChart, MessageCircle, Settings, Target } from 'lucide-react'
import { cn } from '../lib/format'

export type Tab = 'chat' | 'predict' | 'chart' | 'settings'

/* v0.8.7 — 하단 탭 아이콘은 앱의 다른 곳(lucide 선 아이콘)과 같은 잉크 라인 세트로.
   색은 currentColor 하나로만 칠한다(활성=잉크블랙, 비활성=회색). */
const TABS: { key: Tab; label: string; Icon: typeof Target }[] = [
  { key: 'chat', label: '채팅', Icon: MessageCircle },
  { key: 'predict', label: '예측', Icon: Target },
  { key: 'chart', label: '차트', Icon: CandlestickChart },
  { key: 'settings', label: '설정', Icon: Settings },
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
          <item.Icon className="tab-icon" size={23} strokeWidth={1.8} aria-hidden="true" />
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  )
}
