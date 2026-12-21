import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fetchProfilesByIds, type PublicProfile } from '../lib/avatarRemote'
import type { ClientMode } from '../lib/clientMode'

/** 명단에 한 줄로 서는 접속자 한 명 (회원). */
export interface OnlineMember {
  /** 로그인 계정 id — 게스트는 명단에 서지 않고 숫자로만 센다. */
  userId: string
  /** presence 채널 키 — 로그인 계정은 user_id, 게스트는 guest-*. */
  key: string
  nickname: string
  avatarUrl: string | null
  isAdmin: boolean
  /** 가입회원(디스코드 VIP) — 모르면 null (배지를 그리지 않는다). */
  isMember: boolean | null
  /** 이 브라우저의 본인인가 — `(나)` 표시용. */
  isSelf: boolean
  /** 마지막 track 시각 — 같은 계정의 여러 탭 중 가장 최근 값을 쓴다. */
  at: number
  /** 그 사람이 웹앱(PWA)으로 접속했는지 일반 웹으로 접속했는지 (v0.10.3). */
  clientMode: ClientMode
}

export interface PresenceState {
  /**
   * Supabase 미연결(null)이면 상위에서 기존 시세 소켓 상태를 그대로 쓴다.
   * 채널이 붙기 전 'connecting', sync 로 명단을 받으면 'open', 끊기면 'offline'.
   */
  status: 'connecting' | 'open' | 'offline' | null
  /** 현재 접속 중 인원 — 회원(계정 기준) + 비로그인 탭. open 이 아닐 때는 null. */
  count: number | null
  /** 로그인 회원 명단 — 같은 user_id 의 여러 탭은 1명으로 합쳐진다. */
  users: OnlineMember[]
  /** 비로그인 접속 수 — 로그인 정보가 없는 탭 하나가 1. */
  guests: number
  /** 내 계정 id (게스트면 null). */
  selfId: string | null
  /** 지금 접속한 탭들의 접속 모드 수 — 회원(계정 기준) + 비로그인 탭. `웹앱 N · 웹 M`. */
  modes: { pwa: number; web: number }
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

/** 채널에 실어 보내는 표시 정보 — 접속자 목록이 프로필 조회 전에도 서도록. */
interface PresenceMeta {
  at?: number
  user_id?: string | null
  guest?: boolean
  nickname?: string
  avatar_url?: string | null
  is_admin?: boolean
  is_member?: boolean | null
  client_mode?: ClientMode
}

/** 오래된 클라이언트가 client_mode 없이 track 해도 웹으로 센다. */
function clientModeOf(meta: PresenceMeta | null | undefined): ClientMode {
  return meta?.client_mode === 'pwa' ? 'pwa' : 'web'
}

interface MeHint {
  nickname?: string
  avatarUrl?: string | null
}

/** 같은 키로 여러 탭이 붙으면 meta 가 쌓인다 — 가장 최근 track 을 쓴다. */
function latestOf(metas: PresenceMeta[]): PresenceMeta | null {
  let best: PresenceMeta | null = null
  for (const meta of metas) {
    if (!best || (meta?.at ?? 0) >= (best.at ?? 0)) best = meta
  }
  return best
}

function byDisplayOrder(a: OnlineMember, b: OnlineMember): number {
  if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1
  if (a.isAdmin !== b.isAdmin) return a.isAdmin ? -1 : 1
  const am = a.isMember === true ? 0 : 1
  const bm = b.isMember === true ? 0 : 1
  if (am !== bm) return am - bm
  return a.nickname.localeCompare(b.nickname, 'ko')
}

/**
 * Supabase Realtime Presence 로 `온라인 N명` 과 그 명단을 만든다.
 * 로그인 유저는 user_id(닉네임·사진·배지 포함)로, 게스트는 탭별 guest-* 키로
 * track 하므로 같은 로그인 계정의 여러 탭은 한 명으로 합쳐진다.
 *
 * `me` 는 내 닉네임·사진 힌트다 (피드 헤더가 이미 아는 값). 공개 프로필 뷰가
 * 아직 응답하지 않아도 명단에 내 이름이 비지 않게 한다.
 */
export function usePresence(me?: MeHint, clientMode: ClientMode = 'web'): PresenceState {
  const [status, setStatus] = useState<PresenceState['status']>(supabase ? 'connecting' : null)
  const [userId, setUserId] = useState<string | null>(null)
  /** 공개 프로필 뷰에서 읽은 내 최신 정보 — 있으면 track payload 를 이것으로. */
  const [ownProfile, setOwnProfile] = useState<PublicProfile | null>(null)
  const [rawUsers, setRawUsers] = useState<OnlineMember[]>([])
  const [guests, setGuests] = useState(0)
  const [modes, setModes] = useState<{ pwa: number; web: number }>({ pwa: 0, web: 0 })
  /** id -> 공개 프로필 캐시. 명단의 닉네임·사진·배지를 최신으로 맞춘다. */
  const [profiles, setProfiles] = useState<Record<string, PublicProfile>>({})
  const fetchedRef = useRef<Set<string>>(new Set())
  const channelRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null)

  useEffect(() => {
    const client = supabase
    if (!client) return
    let alive = true
    const apply = (user: { id: string; user_metadata?: Record<string, unknown> } | null) => {
      if (!alive) return
      setUserId(user?.id ?? null)
      if (!user) setOwnProfile(null)
    }
    void client.auth.getUser().then(({ data }) => {
      apply(data.user ? { id: data.user.id, user_metadata: data.user.user_metadata } : null)
    })
    const { data: sub } = client.auth.onAuthStateChange((_event, session) => {
      apply(session?.user ? { id: session.user.id, user_metadata: session.user.user_metadata } : null)
    })
    return () => {
      alive = false
      sub.subscription.unsubscribe()
    }
  }, [])

  // 내 최신 닉네임·사진·배지 — 한 번 읽어 두고 track payload 와 캐시에 같이 쓴다.
  useEffect(() => {
    if (!userId) return
    let alive = true
    void fetchProfilesByIds([userId]).then((map) => {
      if (!alive) return
      const profile = map[userId]
      if (!profile) return
      fetchedRef.current.add(userId)
      setOwnProfile(profile)
      setProfiles((prev) => ({ ...prev, [userId]: profile }))
    })
    return () => {
      alive = false
    }
  }, [userId])

  /** 채널에 실을 payload — 로그인 유저는 식별/표시 정보까지. */
  const payload = useMemo<PresenceMeta>(() => {
    const at = Date.now()
    if (!userId) return { at, guest: true, client_mode: clientMode }
    const nickname = ownProfile?.nickname || me?.nickname || ''
    const avatarUrl = ownProfile?.avatarUrl ?? me?.avatarUrl ?? null
    return {
      at,
      user_id: userId,
      nickname,
      avatar_url: avatarUrl,
      is_admin: ownProfile?.isAdmin === true,
      is_member: ownProfile?.isMember ?? null,
      client_mode: clientMode,
    }
    // me 는 렌더마다 새 객체일 수 있어 값으로 비교한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, clientMode, ownProfile?.nickname, ownProfile?.avatarUrl, ownProfile?.isAdmin, ownProfile?.isMember, me?.nickname, me?.avatarUrl])

  // 채널 — 계정이 바뀔 때만 새로 만든다(게스트 키는 탭마다 고정).
  useEffect(() => {
    const client = supabase
    if (!client) return
    let alive = true
    const channel = client.channel('pickt-online', {
      config: { presence: { key: userId ?? guestKey() } },
    })
    channelRef.current = channel
    const collect = () => {
      if (!alive) return
      const presence = channel.presenceState() as Record<string, PresenceMeta[]>
      const users: OnlineMember[] = []
      let guestTabs = 0
      let pwaTabs = 0
      let webTabs = 0
      for (const [key, metas] of Object.entries(presence)) {
        const meta = latestOf(metas ?? [])
        if (meta?.user_id) {
          users.push({
            userId: meta.user_id,
            key,
            nickname: meta.nickname ?? '',
            avatarUrl: meta.avatar_url ?? null,
            isAdmin: meta.is_admin === true,
            isMember: typeof meta.is_member === 'boolean' ? meta.is_member : null,
            isSelf: meta.user_id === userId,
            at: meta.at ?? 0,
            clientMode: clientModeOf(meta),
          })
        } else {
          guestTabs += 1
        }
        if (clientModeOf(meta) === 'pwa') pwaTabs += 1
        else webTabs += 1
      }
      setRawUsers(users)
      setGuests(guestTabs)
      setModes({ pwa: pwaTabs, web: webTabs })
      setStatus('open')
    }
    channel
      .on('presence', { event: 'sync' }, collect)
      .on('presence', { event: 'join' }, collect)
      .on('presence', { event: 'leave' }, collect)
      .subscribe((next) => {
        if (!alive) return
        if (next === 'SUBSCRIBED') {
          void channel.track(payload)
        } else if (next === 'CHANNEL_ERROR' || next === 'TIMED_OUT' || next === 'CLOSED') {
          setStatus('offline')
          setRawUsers([])
          setGuests(0)
          setModes({ pwa: 0, web: 0 })
        }
      })
    return () => {
      alive = false
      channelRef.current = null
      void client.removeChannel(channel)
    }
    // payload 는 아래 effect 가 따로 다시 track 한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  // 내 정보가 늦게 확정되면(프로필 조회) 같은 연결에서 한 번 더 track 한다 —
  // 채널을 다시 만들지 않으므로 다른 사람 명단에서 내가 깜빡이지 않는다.
  useEffect(() => {
    const channel = channelRef.current
    if (!channel || status !== 'open') return
    const key = userId ?? null
    if (!key && !payload.guest) return
    void channel.track(payload)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  const users = useMemo(
    () =>
      rawUsers
        .map((member) => {
          const profile = profiles[member.userId]
          if (!profile) return member
          return {
            ...member,
            nickname: profile.nickname || member.nickname,
            avatarUrl: profile.avatarUrl ?? member.avatarUrl,
            isAdmin: profile.isAdmin,
            isMember: profile.isMember,
          }
        })
        .sort(byDisplayOrder),
    [rawUsers, profiles],
  )

  // 명단에 새로 들어온 계정의 공개 프로필을 읽어 닉네임 변경·배지를 맞춘다.
  const idsKey = useMemo(
    () => [...new Set(rawUsers.map((member) => member.userId))].sort().join(','),
    [rawUsers],
  )
  useEffect(() => {
    if (!idsKey) return
    const missing = idsKey.split(',').filter((id) => id && !fetchedRef.current.has(id))
    if (!missing.length) return
    let alive = true
    void fetchProfilesByIds(missing).then((map) => {
      if (!alive) return
      for (const id of missing) fetchedRef.current.add(id)
      if (Object.keys(map).length) setProfiles((prev) => ({ ...prev, ...map }))
    })
    return () => {
      alive = false
    }
  }, [idsKey])

  const count = status === 'open' ? users.length + guests : null

  return { status, count, users, guests, selfId: userId, modes }
}
