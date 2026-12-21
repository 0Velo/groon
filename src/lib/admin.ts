import type { User } from '@supabase/supabase-js'
import type { ClientMode } from './clientMode'
import { supabase } from './supabase'

/**
 * Pre-designated admin account.
 *
 * There is NO hardcoded admin password (public repo) and no service_role
 * key, so the account cannot be created from here. The admin identity is
 * designated by email: whoever signs in with that email is the operator.
 * Discord username (the_d0rian) and the app_admins allow-list also count.
 */
const envAdminEmail = import.meta.env.VITE_ADMIN_EMAIL as string | undefined
const envAdminDiscord = import.meta.env.VITE_ADMIN_DISCORD_USERNAME as string | undefined
const envAdminDiscordId = import.meta.env.VITE_ADMIN_DISCORD_ID as string | undefined

/**
 * 코드에 못박은 운영자 계정 — 준성 님 디스코드 계정(hwangjunseong970@gmail.com).
 *
 * 빌드 환경변수(VITE_ADMIN_EMAIL)에 옛 주소가 남아 있어도 운영자 판정은
 * 이 값으로 반드시 된다. Vite 는 .env 보다 호스팅 환경변수를 먼저 읽기
 * 때문에(Vercel 대시보드 값이 이김), 이 상수가 없으면 배포판에서만
 * 어드민이 풀리는 일이 생긴다.
 */
export const OPERATOR_EMAILS = ['hwangjunseong970@gmail.com']

/** 화면에 보여 줄 대표 운영자 이메일 — 환경변수에 옛 값이 남아도 이 상수를 쓴다. */
export const ADMIN_EMAIL = OPERATOR_EMAILS[0]
/** 디스코드 username 으로도 운영자를 인식한다 (기본값 the_d0rian). */
export const ADMIN_DISCORD_USERNAME = (envAdminDiscord?.trim() || 'the_d0rian').toLowerCase()
export const ADMIN_DISCORD_ID = (envAdminDiscordId?.trim() || '').toLowerCase()

export function isAdminEmail(email: string | null | undefined): boolean {
  const value = email?.trim().toLowerCase()
  if (!value) return false
  if (OPERATOR_EMAILS.includes(value)) return true
  // 환경변수로 다른 운영자 이메일을 추가할 수 있다(코드 수정 없이).
  return value === (envAdminEmail?.trim().toLowerCase() ?? '')
}

interface AdminIdentity {
  email?: string | null
  discordId?: string | null
  discordUsername?: string | null
}

/** VITE_ADMIN_EMAIL · 디스코드 username · 디스코드 ID 중 하나라도 맞으면 운영자. */
export function isAdminSession(session: AdminIdentity | null | undefined): boolean {
  if (!session) return false
  if (isAdminEmail(session.email)) return true
  const username = session.discordUsername?.trim().toLowerCase()
  if (username && username === ADMIN_DISCORD_USERNAME) return true
  const id = session.discordId?.trim().toLowerCase()
  if (id && ADMIN_DISCORD_ID && id === ADMIN_DISCORD_ID) return true
  return false
}

export interface MemberProfile {
  id: string
  email: string
  nickname: string
  createdAt: number
  lastSeenAt: number | null
  /** 마지막으로 기록된 접속 모드 — 웹앱(PWA) / 웹 (v0.10.3). */
  lastClientMode?: ClientMode | null
  lastClientSeenAt?: number | null
}

let lastSyncKey = ''
let lastSyncAt = 0

/**
 * Upserts the signed-in user's own row in public.profiles so the admin
 * can see the member list. RLS allows insert/update of the own row only;
 * SELECT is admin-only. Failures (e.g. schema.sql not run yet) are
 * swallowed — the app must keep working.
 */
export type SyncProfileResult = 'ok' | 'nickname_taken' | 'error'

export function isUniqueViolation(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return error.code === '23505' || /duplicate key|unique constraint/i.test(error.message ?? '')
}

export async function syncOwnProfile(user: User, nickname: string): Promise<SyncProfileResult> {
  if (!supabase || !user.email) return 'error'
  const key = `${user.id}:${nickname}`
  const now = Date.now()
  if (key === lastSyncKey && now - lastSyncAt < 60_000) return 'ok'
  try {
    const { error } = await supabase.from('profiles').upsert(
      {
        id: user.id,
        email: user.email,
        nickname,
        ...(typeof user.user_metadata?.avatar_url === 'string' && user.user_metadata.avatar_url
          ? { avatar_url: user.user_metadata.avatar_url }
          : {}),
        last_seen_at: new Date(now).toISOString(),
      },
      { onConflict: 'id' },
    )
    if (error) return isUniqueViolation(error) ? 'nickname_taken' : 'error'
    lastSyncKey = key
    lastSyncAt = now
    return 'ok'
  } catch {
    /* profiles table may not exist until schema.sql is (re)run */
    return 'error'
  }
}

interface ProfileRow {
  id: string
  email: string
  nickname: string
  created_at: string
  last_seen_at: string | null
  last_client_mode?: string | null
  last_client_seen_at?: string | null
}

/** Admin only in practice: RLS returns rows only for the admin email. */
export async function fetchMembers(): Promise<MemberProfile[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error) throw new Error(error.message)
  return ((data ?? []) as ProfileRow[]).map((row) => ({
    id: row.id,
    email: row.email,
    nickname: row.nickname,
    createdAt: new Date(row.created_at).getTime(),
    lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).getTime() : null,
    lastClientMode: row.last_client_mode === 'pwa' || row.last_client_mode === 'web' ? row.last_client_mode : null,
    lastClientSeenAt: row.last_client_seen_at ? new Date(row.last_client_seen_at).getTime() : null,
  }))
}

export interface FeedCounts {
  chat: number
  signal: number
}

/** Server-side totals (the feed itself only loads the latest 100). */
export async function fetchFeedCounts(): Promise<FeedCounts | null> {
  if (!supabase) return null
  const [chat, signal] = await Promise.all([
    supabase.from('feed_items').select('id', { count: 'exact', head: true }).eq('kind', 'chat'),
    supabase.from('feed_items').select('id', { count: 'exact', head: true }).eq('kind', 'signal'),
  ])
  if (chat.error || signal.error) return null
  return { chat: chat.count ?? 0, signal: signal.count ?? 0 }
}
