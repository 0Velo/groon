import { useMemo } from 'react'
import type { Ticker } from '../lib/types'
import { useFeedItems } from './feed/useFeedItems'
import { useFeedActions } from './feed/useFeedActions'
import type { FeedState } from './feed/types'

export { CHAT_IMAGE_BUCKET, type SignalDraft, type CloseReason, type PollDraft, type FeedState } from './feed/types'

/**
 * 피드 훅 — 상태(useFeedItems)와 동작(useFeedActions)을 합쳐 화면에 돌려준다.
 * 구현은 `src/hooks/feed/` 아래 역할별 모듈로 나뉘어 있고, 공개 시그니처는 그대로다.
 */
export function useFeed(prices: Record<string, Ticker>, authorAvatar: string | null = null, authorIsAdmin = false): FeedState {
  const {
    items,
    name,
    ready,
    stale,
    reload,
    rename,
    resetFeed,
    mergeItems,
    append,
    removeItem,
    replaceItem,
    itemsRef,
    pricesRef,
    authorAvatarRef,
    authorIsAdminRef,
  } = useFeedItems(prices, authorAvatar, authorIsAdmin)

  const {
    sendChat,
    shareSignal,
    copySignal,
    createPoll,
    deleteItem,
    updateSignalLevels,
    addToPosition,
    changeLeverage,
    closeSignal,
    switchSignal,
  } = useFeedActions({
    name,
    append,
    removeItem,
    replaceItem,
    mergeItems,
    itemsRef,
    pricesRef,
    authorAvatarRef,
    authorIsAdminRef,
  })

  return useMemo(
    () => ({
      items,
      name,
      ready,
      stale,
      reload,
      sendChat,
      shareSignal,
      copySignal,
      createPoll,
      rename,
      resetFeed,
      deleteItem,
      updateSignalLevels,
      addToPosition,
      changeLeverage,
      switchSignal,
      closeSignal,
    }),
    [
      items,
      name,
      ready,
      stale,
      reload,
      sendChat,
      shareSignal,
      copySignal,
      createPoll,
      rename,
      resetFeed,
      deleteItem,
      updateSignalLevels,
      addToPosition,
      changeLeverage,
      switchSignal,
      closeSignal,
    ],
  )
}
