import { useCallback, useEffect, useState } from 'react'
import {
  loadHiddenVerifiedAuthors,
  loadMyTradePrivacy,
  setMyTradePrivacy,
  TRADE_PRIVACY_EVENT,
  type TradePrivacyResult,
} from '../lib/privacy'

interface TradePrivacyState {
  hidden: boolean
  ready: boolean
  saving: boolean
  update: (next: boolean) => Promise<TradePrivacyResult>
}

/** 내 실체결 숨김 상태 — 서버 profiles.hide_verified_trades · 창 전체 이벤트로 동기화 (v0.12.2). */
export function useTradePrivacy(accountKey: string | null | undefined): TradePrivacyState {
  const [hidden, setHidden] = useState(false)
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let alive = true
    const onEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ hidden?: boolean }>).detail
      if (detail && typeof detail.hidden === 'boolean') setHidden(detail.hidden)
    }
    window.addEventListener(TRADE_PRIVACY_EVENT, onEvent)
    if (!accountKey) {
      setHidden(false)
      setReady(true)
      return () => window.removeEventListener(TRADE_PRIVACY_EVENT, onEvent)
    }
    setReady(false)
    void loadMyTradePrivacy().then((value) => {
      if (!alive) return
      setHidden(value)
      setReady(true)
    })
    return () => {
      alive = false
      window.removeEventListener(TRADE_PRIVACY_EVENT, onEvent)
    }
  }, [accountKey])

  const update = useCallback(async (next: boolean): Promise<TradePrivacyResult> => {
    setSaving(true)
    const result = await setMyTradePrivacy(next)
    setSaving(false)
    if (result.ok) setHidden(result.hidden)
    return result
  }, [])

  return { hidden, ready, saving, update }
}

/** 숨김 설정한 유저 닉네임 집합 — 랭킹·프로필 UI 필터용. 설정이 바뀌면 다시 읽는다. */
export function useHiddenVerifiedAuthors(refreshKey = 0): Set<string> {
  const [authors, setAuthors] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    let alive = true
    const load = () => {
      void loadHiddenVerifiedAuthors().then((next) => {
        if (alive) setAuthors(next)
      })
    }
    load()
    window.addEventListener(TRADE_PRIVACY_EVENT, load)
    return () => {
      alive = false
      window.removeEventListener(TRADE_PRIVACY_EVENT, load)
    }
  }, [refreshKey])

  return authors
}
