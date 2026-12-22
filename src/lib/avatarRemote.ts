import { supabase } from './supabase'

/**
 * Profile photos on the server so guests see them too.
 * Uploads the local 160x160 JPEG data URL to chat-images/avatars/<uid>.jpg
 * and stores the public URL on profiles.avatar_url + auth metadata.
 */
export async function uploadAvatar(dataUrl: string): Promise<string | null> {
  if (!supabase || !dataUrl.startsWith('data:image/')) return null
  try {
    const { data } = await supabase.auth.getUser()
    if (!data.user) return null
    const blob = await (await fetch(dataUrl)).blob()
    const path = `avatars/${data.user.id}.jpg`
    const { error } = await supabase.storage
      .from('chat-images')
      .upload(path, blob, { contentType: 'image/jpeg', upsert: true })
    if (error) return null
    const url = `${supabase.storage.from('chat-images').getPublicUrl(path).data.publicUrl}?v=${Date.now()}`
    // Upsert, not update: if the profiles row does not exist yet an update
    // silently touches 0 rows and nobody else ever sees the photo.
    const nickname = typeof data.user.user_metadata?.nickname === 'string' ? data.user.user_metadata.nickname : null
    if (data.user.email && nickname) {
      const { error: profileError } = await supabase.from('profiles').upsert(
        { id: data.user.id, email: data.user.email, nickname, avatar_url: url },
        { onConflict: 'id' },
      )
      if (profileError) return null
    } else {
      const { error: profileError } = await supabase.from('profiles').update({ avatar_url: url }).eq('id', data.user.id)
      if (profileError) return null
    }
    await supabase.auth.updateUser({ data: { avatar_url: url } })
    return url
  } catch {
    return null
  }
}

export interface PublicProfile {
  /** 계정 id — 접속자 명단(presence users)과 맞추는 데 쓴다. */
  userId: string | null
  nickname: string
  avatarUrl: string | null
  isAdmin: boolean
  /** 디스코드 `가입회원`(VIP) 역할 = 인증 배지. 뷰가 아직 is_member 를 안 내주면 false. */
  isMember: boolean
  joinedAt: number | null
  /** [내 실체결 내역 숨기기] — 다른 유저 화면에서 이 사람의 실체결을 한 번 더 거른다 (v0.12.2). */
  hideVerifiedTrades: boolean
}

function escapeIlike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

/** Case-insensitive nickname uniqueness pre-check via the public view. */
export async function isNicknameTaken(nickname: string, excludeId?: string): Promise<boolean> {
  if (!supabase) return false
  try {
    const { data, error } = await supabase
      .from('public_profiles')
      .select('id, nickname')
      .ilike('nickname', escapeIlike(nickname.trim()))
      .limit(5)
    if (error || !data) return false
    return (data as { id: string }[]).some((row) => row.id !== excludeId)
  } catch {
    return false
  }
}

interface PublicProfileRow {
  id?: string
  nickname: string
  avatar_url: string | null
  is_admin?: boolean | null
  is_member?: boolean | null
  hide_verified_trades?: boolean | null
  created_at?: string | null
}

/**
 * 뷰가 진화해 온 순서대로 컬럼을 시도한다 — is_member(v0.7.4) 가 아직
 * 반영되지 않은 DB 에서도 앱이 사진·운영자 뱃지를 그대로 보여 줄 수 있게.
 */
const PROFILE_FIELD_SETS = [
  'id, nickname, avatar_url, is_admin, is_member, created_at, hide_verified_trades',
  'id, nickname, avatar_url, is_admin, is_member, created_at',
  'id, nickname, avatar_url, is_admin, created_at',
  'id, nickname, avatar_url',
] as const

type ProfileQuery = { data: unknown; error: unknown }

async function selectProfileRows(
  build: (fields: string) => PromiseLike<ProfileQuery>,
): Promise<PublicProfileRow[] | null> {
  for (const fields of PROFILE_FIELD_SETS) {
    try {
      const { data, error } = await build(fields)
      if (!error && data) return data as PublicProfileRow[]
    } catch {
      /* try the next, narrower field set */
    }
  }
  return null
}

function toPublicProfile(row: PublicProfileRow): PublicProfile {
  const joined = row.created_at ? new Date(row.created_at).getTime() : NaN
  return {
    userId: row.id ?? null,
    nickname: row.nickname,
    avatarUrl: row.avatar_url ?? null,
    isAdmin: row.is_admin === true,
    isMember: row.is_member === true,
    joinedAt: Number.isNaN(joined) ? null : joined,
    hideVerifiedTrades: row.hide_verified_trades === true,
  }
}

export async function fetchPublicProfile(nickname: string): Promise<PublicProfile | null> {
  const client = supabase
  if (!client) return null
  try {
    const rows = await selectProfileRows((fields) =>
      client
        .from('public_profiles')
        .select(fields)
        .ilike('nickname', escapeIlike(nickname.trim()))
        .limit(1),
    )
    if (!rows?.[0]) return null
    return toPublicProfile(rows[0])
  } catch {
    return null
  }
}

/** Nickname -> public profile (avatar/admin/member/join date), guests included. */
export async function fetchProfileMap(nicknames: string[]): Promise<Record<string, PublicProfile>> {
  const client = supabase
  if (!client || nicknames.length === 0) return {}
  try {
    const rows = await selectProfileRows((fields) =>
      client.from('public_profiles').select(fields).in('nickname', nicknames),
    )
    const map: Record<string, PublicProfile> = {}
    for (const row of rows ?? []) map[row.nickname] = toPublicProfile(row)
    return map
  } catch {
    return {}
  }
}

/**
 * 계정 id 목록 -> 공개 프로필. 접속자 명단처럼 닉네임이 아니라 id 로만
 * 상대를 아는 곳에서 최신 닉네임·사진·배지를 맞추는 데 쓴다.
 */
export async function fetchProfilesByIds(ids: string[]): Promise<Record<string, PublicProfile>> {
  const client = supabase
  const unique = [...new Set(ids.filter((id) => !!id))]
  if (!client || unique.length === 0) return {}
  try {
    const rows = await selectProfileRows((fields) =>
      client.from('public_profiles').select(`id, ${fields}`).in('id', unique),
    )
    const map: Record<string, PublicProfile> = {}
    for (const row of rows ?? []) {
      if (row.id) map[row.id] = toPublicProfile(row)
    }
    return map
  } catch {
    return {}
  }
}

/**
 * 내 계정의 가입회원 여부 — 설정 상단 프로필 카드의 인증 배지용.
 * 뷰에 is_member 가 없거나 행이 아직 없으면 null(배지 없음).
 */
export async function fetchOwnMembership(): Promise<boolean | null> {
  if (!supabase) return null
  try {
    const { data: auth } = await supabase.auth.getUser()
    const id = auth.user?.id
    if (!id) return null
    const { data, error } = await supabase
      .from('public_profiles')
      .select('is_member')
      .eq('id', id)
      .maybeSingle()
    if (error || !data) return null
    return (data as { is_member?: boolean | null }).is_member === true
  } catch {
    return null
  }
}

export async function fetchOwnAvatarUrl(): Promise<string | null> {
  if (!supabase) return null
  try {
    const { data } = await supabase.auth.getUser()
    if (!data.user) return null
    const meta = data.user.user_metadata?.avatar_url
    if (typeof meta === 'string' && meta) { void syncAvatarUrl(meta); return meta }
    const { data: row } = await supabase
      .from('public_profiles')
      .select('avatar_url')
      .eq('id', data.user.id)
      .maybeSingle()
    return typeof row?.avatar_url === 'string' ? row.avatar_url : null
  } catch {
    return null
  }
}

/** Nickname -> avatar URL for feed authors, readable by guests via the view. */
export async function fetchAvatarMap(nicknames: string[]): Promise<Record<string, string>> {
  if (!supabase || nicknames.length === 0) return {}
  try {
    const { data, error } = await supabase
      .from('public_profiles')
      .select('nickname, avatar_url')
      .in('nickname', nicknames)
      .not('avatar_url', 'is', null)
    if (error || !data) return {}
    const map: Record<string, string> = {}
    for (const row of data as { nickname: string; avatar_url: string | null }[]) {
      if (row.avatar_url) map[row.nickname] = row.avatar_url
    }
    return map
  } catch {
    return {}
  }
}

/** Ensure profiles.avatar_url matches a known public URL (backfill). */
export async function syncAvatarUrl(url: string): Promise<boolean> {
  if (!supabase || !url.startsWith('http')) return false
  try {
    const { data } = await supabase.auth.getUser()
    if (!data.user?.email) return false
    const nickname = typeof data.user.user_metadata?.nickname === 'string' ? data.user.user_metadata.nickname : null
    if (!nickname) return false
    const { error } = await supabase.from('profiles').upsert(
      { id: data.user.id, email: data.user.email, nickname, avatar_url: url },
      { onConflict: 'id' },
    )
    return !error
  } catch { return false }
}

/** Remove photo server-side too, so other users stop seeing the old one. */
export async function clearAvatarRemote(): Promise<void> {
  if (!supabase) return
  try {
    const { data } = await supabase.auth.getUser()
    if (!data.user) return
    await supabase.from('profiles').update({ avatar_url: null }).eq('id', data.user.id)
    await supabase.auth.updateUser({ data: { avatar_url: null } })
    await supabase.storage.from('chat-images').remove([`avatars/${data.user.id}.jpg`])
  } catch { /* best effort */ }
}
