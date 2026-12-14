import { CandlestickChart, MessagesSquare } from 'lucide-react'
import { cn } from '../lib/format'

export type Tab = 'chat' | 'chart'

interface TabBarProps {
  tab: Tab
  onChange: (tab: Tab) => void
}

export function TabBar({ tab, onChange }: TabBarProps) {
  return (
    <nav className="tabbar" aria-label="화면 전환">
      <button
        type="button"
        className={cn('tab', tab === 'chat' && 'is-active')}
        aria-current={tab === 'chat' ? 'page' : undefined}
        onClick={() => onChange('chat')}
      >
        <MessagesSquare size={23} strokeWidth={1.7} aria-hidden="true" />
        <span>채팅</span>
      </button>
      <button
        type="button"
        className={cn('tab', tab === 'chart' && 'is-active')}
        aria-current={tab === 'chart' ? 'page' : undefined}
        onClick={() => onChange('chart')}
      >
        <CandlestickChart size={23} strokeWidth={1.7} aria-hidden="true" />
        <span>차트</span>
      </button>
    </nav>
  )
}
