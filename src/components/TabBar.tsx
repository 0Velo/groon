import chatIcon from '../assets/icons/chat.png'
import predictIcon from '../assets/icons/predict.png'
import chartIcon from '../assets/icons/chart.png'
import settingsIcon from '../assets/icons/settings.png'
import { cn } from '../lib/format'

export type Tab = 'chat' | 'predict' | 'chart' | 'settings'

const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: 'chat', label: '채팅', icon: chatIcon },
  { key: 'predict', label: '예측', icon: predictIcon },
  { key: 'chart', label: '차트', icon: chartIcon },
  { key: 'settings', label: '설정', icon: settingsIcon },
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
          <img
            className="tab-icon"
            src={item.icon}
            alt=""
            aria-hidden="true"
            width={26}
            height={26}
            draggable={false}
          />
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  )
}
