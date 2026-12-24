import { Gift } from 'lucide-react'
import { cn } from '../lib/format'
import { useI18n } from '../lib/i18n'

/** Groon v0.18.3 — 6탭: 피드 · 예측 · 차트 · 이벤트 · 지갑 · 설정 (이벤트 전용 탭 추가). */
export type Tab = 'chat' | 'predict' | 'chart' | 'events' | 'wallet' | 'settings'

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
  events: <Gift size={22} strokeWidth={1.6} aria-hidden="true" />,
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

/* v0.16.7 — 라벨은 i18n 사전의 키로 두고, 렌더 시점의 언어로 번역한다.
 * label 은 v0.10.4 한국어 원문 보존용(기존 테스트·추적). */
const TABS: { key: Tab; label: string; labelKey: string; icon: keyof typeof ICON }[] = [
  { key: 'chat', label: '피드', labelKey: 'tab.feed', icon: 'chat' },
  { key: 'predict', label: '예측', labelKey: 'tab.predict', icon: 'predict' },
  { key: 'chart', label: '차트', labelKey: 'tab.chart', icon: 'chart' },
  { key: 'events', label: '이벤트', labelKey: 'tab.events', icon: 'events' },
  { key: 'wallet', label: '지갑', labelKey: 'tab.wallet', icon: 'wallet' },
  { key: 'settings', label: '설정', labelKey: 'tab.settings', icon: 'settings' },
]

interface TabBarProps {
  tab: Tab
  onChange: (tab: Tab) => void
}

export function TabBar({ tab, onChange }: TabBarProps) {
  const { t } = useI18n()
  return (
    <nav className="tabbar" aria-label={t('tab.navAria')} data-tabbar-tabs={TABS.length}>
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
          <span className="tab-label">{t(item.labelKey)}</span>
        </button>
      ))}
    </nav>
  )
}
