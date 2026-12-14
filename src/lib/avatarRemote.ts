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
  nickname: string
  avatarUrl: string | null
  isAdmin: boolean
  joinedAt: number | null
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
  nickname: string
  avatar_url: string | null
  is_admin?: boolean | null
  created_at?: string | null
}

function toPublicProfile(row: PublicProfileRow): PublicProfile {
  const joined = row.created_at ? new Date(row.created_at).getTime() : NaN
  return {
    nickname: row.nickname,
    avatarUrl: row.avatar_url ?? null,
    isAdmin: row.is_admin === true,
    joinedAt: Number.isNaN(joined) ? null : joined,
  }
}

export async function fetchPublicProfile(nickname: string): Promise<PublicProfile | null> {
  if (!supabase) return null
  try {
    const full = await supabase
      .from('public_profiles')
      .select('nickname, avatar_url, is_admin, created_at')
      .ilike('nickname', escapeIlike(nickname.trim()))
      .limit(1)
    if (!full.error && full.data?.[0]) return toPublicProfile(full.data[0] as PublicProfileRow)
    // View not migrated yet (no is_admin/created_at): fall back to basics.
    const basic = await supabase
      .from('public_profiles')
      .select('nickname, avatar_url')
      .ilike('nickname', escapeIlike(nickname.trim()))
      .limit(1)
    if (basic.error || !basic.data?.[0]) return null
    return toPublicProfile(basic.data[0] as PublicProfileRow)
  } catch {
    return null
  }
}

/** Nickname -> public profile (avatar/admin/join date), guests included. */
export async function fetchProfileMap(nicknames: string[]): Promise<Record<string, PublicProfile>> {
  if (!supabase || nicknames.length === 0) return {}
  try {
    let rows: PublicProfileRow[] | null = null
    const full = await supabase
      .from('public_profiles')
      .select('nickname, avatar_url, is_admin, created_at')
      .in('nickname', nicknames)
    if (!full.error && full.data) rows = full.data as PublicProfileRow[]
    else {
      const basic = await supabase
        .from('public_profiles')
        .select('nickname, avatar_url')
        .in('nickname', nicknames)
      if (!basic.error && basic.data) rows = basic.data as PublicProfileRow[]
    }
    const map: Record<string, PublicProfile> = {}
    for (const row of rows ?? []) map[row.nickname] = toPublicProfile(row)
    return map
  } catch {
    return {}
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
