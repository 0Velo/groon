import { useCallback, useEffect, useState } from 'react'
import type { SignalItem, TimeframeKey } from './lib/types'
import { DEFAULT_INST } from './lib/symbols'
import { useMarket } from './hooks/useMarket'
import { useFeed, type SignalDraft } from './hooks/useFeed'
import { useMediaQuery } from './hooks/useUi'
import { ChartScreen } from './components/ChartScreen'
import { FeedScreen } from './components/FeedScreen'
import { ProfileSheet } from './components/ProfileSheet'
import { SignalSheet } from './components/SignalSheet'
import { TabBar, type Tab } from './components/TabBar'

export default function App() {
  const { prices, status } = useMarket()
  const feed = useFeed(prices)
  const desktop = useMediaQuery('(min-width: 1024px)')

  const [tab, setTab] = useState<Tab>('chat')
  const [instId, setInstId] = useState(DEFAULT_INST)
  const [timeframe, setTimeframe] = useState<TimeframeKey>('15m')
  const [activeSignal, setActiveSignal] = useState<SignalItem | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 2200)
    return () => window.clearTimeout(timer)
  }, [toast])

  const openSignal = useCallback((signal: SignalItem) => {
    setActiveSignal(signal)
    setInstId(signal.instId)
    setTab('chart')
  }, [])

  const chooseSymbol = useCallback((next: string) => {
    setInstId(next)
    setActiveSignal((prev) => (prev && prev.instId !== next ? null : prev))
  }, [])

  const submitSignal = useCallback(
    (draft: SignalDraft) => {
      feed.shareSignal(draft)
      setToast('피드에 올렸습니다')
    },
    [feed],
  )

  const saveName = useCallback(
    (name: string) => {
      feed.rename(name)
      setProfileOpen(false)
      setToast('닉네임을 저장했습니다')
    },
    [feed],
  )

  return (
    <div className="app">
      <div className="split">
        <ChartScreen
          instId={instId}
          timeframe={timeframe}
          signal={activeSignal}
          hidden={!desktop && tab !== 'chart'}
          onSymbol={chooseSymbol}
          onTimeframe={setTimeframe}
          onClearSignal={() => setActiveSignal(null)}
        />
        <FeedScreen
          items={feed.items}
          name={feed.name}
          status={status}
          hidden={!desktop && tab !== 'chat'}
          onOpenSignal={openSignal}
          onShareSignal={() => setShareOpen(true)}
          onProfile={() => setProfileOpen(true)}
          onSendChat={feed.sendChat}
        />
      </div>

      {!desktop ? <TabBar tab={tab} onChange={setTab} /> : null}

      <SignalSheet
        open={shareOpen}
        initialInstId={instId}
        prices={prices}
        onClose={() => setShareOpen(false)}
        onSubmit={submitSignal}
      />
      <ProfileSheet open={profileOpen} name={feed.name} onClose={() => setProfileOpen(false)} onSave={saveName} />

      <div className={toast ? 'toast is-visible' : 'toast'} role="status" aria-live="polite">
        {toast ?? ''}
      </div>
    </div>
  )
}
