import { supabase } from './supabase'

/** One-line profile bio (max 40 chars). Stored per nickname on this device;
 *  mirrored to public.profiles when the column exists (best effort). */
const BIO_KEY = 'chartmate.bio.v1'
export const BIO_MAX = 40

type BioMap = Record<string, string>

function readMap(): BioMap {
  try {
    const raw = localStorage.getItem(BIO_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: BioMap = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof key === 'string' && typeof value === 'string') out[key] = value.slice(0, BIO_MAX)
    }
    return out
  } catch {
    return {}
  }
}

function writeMap(map: BioMap): void {
  try {
    localStorage.setItem(BIO_KEY, JSON.stringify(map))
  } catch {
    /* storage blocked: the bio simply does not persist */
  }
}

export function bioOf(name: string): string | null {
  const value = readMap()[name]
  return value && value.trim() ? value : null
}

export function saveBio(name: string, bio: string): void {
  const map = readMap()
  const trimmed = bio.trim().slice(0, BIO_MAX)
  if (trimmed) map[name] = trimmed
  else delete map[name]
  writeMap(map)
}

/** Keep the bio attached to the person when they rename themselves. */
export function moveBio(from: string, to: string): void {
  if (!from || !to || from === to) return
  const map = readMap()
  if (!(from in map)) return
  map[to] = map[from]
  delete map[from]
  writeMap(map)
}

/** profiles.bio may not exist yet (it needs schema.sql to be re-run). Try
 *  once per session; after the first failure stay local-only and quiet. */
let remoteBioEnabled: boolean | null = null

export async function syncBio(name: string, bio: string): Promise<void> {
  if (!supabase || remoteBioEnabled === false) return
  if (!name) return
  try {
    const { error } = await supabase.from('profiles').update({ bio: bio.trim().slice(0, BIO_MAX) }).eq('nickname', name)
    remoteBioEnabled = !error
  } catch {
    remoteBioEnabled = false
  }
}
