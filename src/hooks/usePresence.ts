import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export interface PresenceState {
  /**
   * Supabase 미연결(null)이면 상위에서 기존 시세 소켓 상태를 그대로 쓴다.
   * 채널이 붙기 전 'connecting', sync 로 명단을 받으면 'open', 끊기면 'offline'.
   */
  status: 'connecting' | 'open' | 'offline' | null
  /** 현재 접속 중 인원 — open 이 아닐 때는 null. */
  count: number | null
}

/** 이 탭의 고정 게스트 키 — 탭마다 하나, 새로고침해도 같은 탭은 같은 키. */
function guestKey(): string {
  try {
    const stored = sessionStorage.getItem('tcapp.presence.key.v1')
    if (stored) return stored
    const key = `guest-${crypto.randomUUID().slice(0, 8)}`
    sessionStorage.setItem('tcapp.presence.key.v1', key)
    return key
  } catch {
    return `guest-${Math.random().toString(36).slice(2, 10)}`
  }
}

/**
 * Supabase Realtime Presence 로 `온라인 N명` 을 센다.
 * 로그인 유저는 user_id, 게스트는 탭별 guest-* 키로 track 하므로
 * 같은 로그인 계정의 여러 탭은 한 명으로 합쳐진다.
 */
export function usePresence(): PresenceState {
  const [state, setState] = useState<PresenceState>({ status: supabase ? 'connecting' : null, count: null })
  const [userId, setUserId] = useState<string | null>(null)

  useEffect(() => {
    if (!supabase) return
    let alive = true
    void supabase.auth.getUser().then(({ data }) => {
      if (alive) setUserId(data.user?.id ?? null)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (alive) setUserId(session?.user?.id ?? null)
    })
    return () => {
      alive = false
      sub.subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    const client = supabase
    if (!client) return
    let alive = true
    const channel = client.channel('pickt-online', {
      config: { presence: { key: userId ?? guestKey() } },
    })
    const count = () => Object.keys(channel.presenceState()).length
    channel
      .on('presence', { event: 'sync' }, () => {
        if (!alive) return
        setState({ status: 'open', count: count() })
      })
      .on('presence', { event: 'join' }, () => {
        if (!alive) return
        setState({ status: 'open', count: count() })
      })
      .on('presence', { event: 'leave' }, () => {
        if (!alive) return
        setState({ status: 'open', count: count() })
      })
      .subscribe((status) => {
        if (!alive) return
        if (status === 'SUBSCRIBED') {
          void channel.track({ at: Date.now() })
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setState({ status: 'offline', count: null })
        }
      })
    return () => {
      alive = false
      void client.removeChannel(channel)
    }
  }, [userId])

  return state
}
