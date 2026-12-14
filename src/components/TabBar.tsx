import chatIcon from '../assets/icons/chat.png'
import chartIcon from '../assets/icons/chart.png'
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
        <img className="tab-icon" src={chatIcon} alt="" aria-hidden="true" width={26} height={26} draggable={false} />
        <span>채팅</span>
      </button>
      <button
        type="button"
        className={cn('tab', tab === 'chart' && 'is-active')}
        aria-current={tab === 'chart' ? 'page' : undefined}
        onClick={() => onChange('chart')}
      >
        <img className="tab-icon" src={chartIcon} alt="" aria-hidden="true" width={26} height={26} draggable={false} />
        <span>차트</span>
      </button>
    </nav>
  )
}
