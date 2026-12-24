/**
 * Groon v0.19.2 — 관리자 전용 공지(Announcement).
 *
 *  · 표: public.announcements (supabase/v192_announcements.sql)
 *  · 읽기: 누구나 active = true 행(RLS). 운영자(public.is_operator())는 숨김 행까지 본다.
 *  · 쓰기: 운영자만(RLS INSERT/UPDATE/DELETE). 클라이언트에서도 링크를 검증한다 —
 *    https:// 또는 / 로 시작하는 안전한 주소만 허용(javascript:, data:, // 는 거부).
 *  · 표가 아직 없거나 Supabase 미연결이면 빈 목록으로 조용히 떨어진다(앱 크래시 금지).
 */
import { isSupabaseConfigured, supabase } from './supabase'

export interface Announcement {
  id: string
  title: string
  body: string
  linkUrl: string | null
  linkLabel: string | null
  pinned: boolean
  showBanner: boolean
  active: boolean
  createdBy: string | null
  createdAt: number
  updatedAt: number
}

export interface AnnouncementDraft {
  title: string
  body: string
  linkUrl: string | null
  linkLabel: string | null
  pinned: boolean
  showBanner: boolean
  active: boolean
}

export type AnnouncementValidationError =
  | 'title_required'
  | 'title_too_long'
  | 'body_required'
  | 'body_too_long'
  | 'link_unsafe'
  | 'label_too_long'

export const ANNOUNCEMENT_TITLE_MAX = 120
export const ANNOUNCEMENT_BODY_MAX = 2000
export const ANNOUNCEMENT_LINK_MAX = 500
export const ANNOUNCEMENT_LABEL_MAX = 40

/** https:// 또는 /(루트 상대 경로)만 허용. 빈 값(링크 없음)은 안전으로 본다. */
export function isSafeAnnouncementLink(raw: string | null | undefined): boolean {
  const value = (raw ?? '').trim()
  if (!value) return true
  if (value.length > ANNOUNCEMENT_LINK_MAX) return false
  if (/[\s\\]/.test(value) || /[\u0000-\u001f\u007f]/.test(value)) return false
  if (value.startsWith('/')) return !value.startsWith('//')
  return /^https:\/\/[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:\d+)?([/?#][^\s]*)?$/i.test(value)
}

export function validateAnnouncementDraft(
  input: Partial<AnnouncementDraft> | null | undefined,
): { ok: true; value: AnnouncementDraft } | { ok: false; error: AnnouncementValidationError } {
  const title = (input?.title ?? '').trim()
  const body = (input?.body ?? '').trim()
  const linkRaw = (input?.linkUrl ?? '')?.trim() ?? ''
  const label = (input?.linkLabel ?? '')?.trim() ?? ''

  if (!title) return { ok: false, error: 'title_required' }
  if (title.length > ANNOUNCEMENT_TITLE_MAX) return { ok: false, error: 'title_too_long' }
  if (!body) return { ok: false, error: 'body_required' }
  if (body.length > ANNOUNCEMENT_BODY_MAX) return { ok: false, error: 'body_too_long' }
  if (linkRaw && !isSafeAnnouncementLink(linkRaw)) return { ok: false, error: 'link_unsafe' }
  if (label.length > ANNOUNCEMENT_LABEL_MAX) return { ok: false, error: 'label_too_long' }

  return {
    ok: true,
    value: {
      title,
      body,
      linkUrl: linkRaw || null,
      linkLabel: label || null,
      pinned: Boolean(input?.pinned),
      showBanner: input?.showBanner === undefined ? true : Boolean(input.showBanner),
      active: input?.active === undefined ? true : Boolean(input.active),
    },
  }
}

export interface AnnouncementRow {
  id?: string | null
  title?: string | null
  body?: string | null
  link_url?: string | null
  link_label?: string | null
  pinned?: boolean | null
  show_banner?: boolean | null
  active?: boolean | null
  created_by?: string | null
  created_at?: string | null
  updated_at?: string | null
}

function timestamp(value: string | null | undefined): number {
  const parsed = value ? new Date(value).getTime() : 0
  return Number.isFinite(parsed) ? parsed : 0
}

export function rowToAnnouncement(row: AnnouncementRow | null | undefined): Announcement | null {
  if (!row || typeof row.id !== 'string' || !row.id) return null
  const title = typeof row.title === 'string' ? row.title.trim() : ''
  const body = typeof row.body === 'string' ? row.body.trim() : ''
  if (!title || !body) return null
  const linkUrl = typeof row.link_url === 'string' && row.link_url.trim() ? row.link_url.trim() : null
  const linkLabel = typeof row.link_label === 'string' && row.link_label.trim() ? row.link_label.trim() : null
  return {
    id: row.id,
    title,
    body,
    linkUrl: linkUrl && isSafeAnnouncementLink(linkUrl) ? linkUrl : null,
    linkLabel,
    pinned: row.pinned === true,
    showBanner: row.show_banner !== false,
    active: row.active !== false,
    createdBy: typeof row.created_by === 'string' && row.created_by.trim() ? row.created_by.trim() : null,
    createdAt: timestamp(row.created_at),
    updatedAt: timestamp(row.updated_at) || timestamp(row.created_at),
  }
}

/** 상단 고정(pinned) 먼저, 그 다음 최신순. */
export function sortAnnouncements(list: Announcement[]): Announcement[] {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt
    return a.title.localeCompare(b.title, 'ko')
  })
}

/** 일반 사용자에게 보일 공지 — 활성(active)만, 정렬 유지. */
export function visibleAnnouncements(list: Announcement[]): Announcement[] {
  return sortAnnouncements(list.filter((item) => item.active))
}

/** 피드 상단 공지 띠 — 활성 + show_banner 중 최상단 1건. */
export function bannerAnnouncement(list: Announcement[]): Announcement | null {
  return sortAnnouncements(list.filter((item) => item.active && item.showBanner))[0] ?? null
}

function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  const code = error.code ?? ''
  const message = error.message ?? ''
  if (code === '42P01' || code === 'PGRST205') return true
  return /announcements/i.test(message) && /(does not exist|schema cache|relation)/i.test(message)
}

export interface AnnouncementsFetchResult {
  items: Announcement[]
  error: string | null
  /** 아직 v192 SQL 이 적용되지 않아 표가 없는 상태. */
  missing: boolean
}

export async function fetchAnnouncements(): Promise<AnnouncementsFetchResult> {
  if (!isSupabaseConfigured || !supabase) return { items: [], error: null, missing: false }
  try {
    const { data, error } = await supabase
      .from('announcements')
      .select('*')
      .order('pinned', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) {
      const missing = isMissingTable(error)
      return { items: [], error: missing ? null : error.message, missing }
    }
    const items = ((data ?? []) as AnnouncementRow[])
      .map(rowToAnnouncement)
      .filter((item): item is Announcement => item !== null)
    return { items: sortAnnouncements(items), error: null, missing: false }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { items: [], error: message, missing: isMissingTable({ message }) }
  }
}

export type AnnouncementMutationResult =
  | { ok: true; item: Announcement }
  | { ok: false; error: string; validation?: AnnouncementValidationError }

function failMessage(error: { message?: string } | null | undefined, fallback: string): string {
  return error?.message?.trim() || fallback
}

export async function createAnnouncement(
  draft: Partial<AnnouncementDraft>,
  createdBy?: string | null,
): Promise<AnnouncementMutationResult> {
  const checked = validateAnnouncementDraft(draft)
  if (!checked.ok) return { ok: false, error: checked.error, validation: checked.error }
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: 'not_configured' }
  try {
    const value = checked.value
    const { data, error } = await supabase
      .from('announcements')
      .insert({
        title: value.title,
        body: value.body,
        link_url: value.linkUrl,
        link_label: value.linkLabel,
        pinned: value.pinned,
        show_banner: value.showBanner,
        active: value.active,
        created_by: createdBy?.trim().slice(0, 60) || 'operator',
      })
      .select('*')
      .single()
    if (error) return { ok: false, error: failMessage(error, 'create_failed') }
    const item = rowToAnnouncement(data as AnnouncementRow)
    return item ? { ok: true, item } : { ok: false, error: 'create_failed' }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'create_failed' }
  }
}

export async function updateAnnouncement(
  id: string,
  draft: Partial<AnnouncementDraft>,
): Promise<AnnouncementMutationResult> {
  if (!id) return { ok: false, error: 'missing_id' }
  const checked = validateAnnouncementDraft(draft)
  if (!checked.ok) return { ok: false, error: checked.error, validation: checked.error }
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: 'not_configured' }
  try {
    const value = checked.value
    const { data, error } = await supabase
      .from('announcements')
      .update({
        title: value.title,
        body: value.body,
        link_url: value.linkUrl,
        link_label: value.linkLabel,
        pinned: value.pinned,
        show_banner: value.showBanner,
        active: value.active,
      })
      .eq('id', id)
      .select('*')
      .single()
    if (error) return { ok: false, error: failMessage(error, 'update_failed') }
    const item = rowToAnnouncement(data as AnnouncementRow)
    return item ? { ok: true, item } : { ok: false, error: 'update_failed' }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'update_failed' }
  }
}

export interface AnnouncementFlags {
  pinned?: boolean
  showBanner?: boolean
  active?: boolean
}

export async function updateAnnouncementFlags(
  id: string,
  flags: AnnouncementFlags,
): Promise<AnnouncementMutationResult> {
  if (!id) return { ok: false, error: 'missing_id' }
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: 'not_configured' }
  const patch: Record<string, boolean> = {}
  if (typeof flags.pinned === 'boolean') patch.pinned = flags.pinned
  if (typeof flags.showBanner === 'boolean') patch.show_banner = flags.showBanner
  if (typeof flags.active === 'boolean') patch.active = flags.active
  if (Object.keys(patch).length === 0) return { ok: false, error: 'empty_patch' }
  try {
    const { data, error } = await supabase
      .from('announcements')
      .update(patch)
      .eq('id', id)
      .select('*')
      .single()
    if (error) return { ok: false, error: failMessage(error, 'update_failed') }
    const item = rowToAnnouncement(data as AnnouncementRow)
    return item ? { ok: true, item } : { ok: false, error: 'update_failed' }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'update_failed' }
  }
}

export async function deleteAnnouncement(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!id) return { ok: false, error: 'missing_id' }
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: 'not_configured' }
  try {
    const { error } = await supabase.from('announcements').delete().eq('id', id)
    if (error) return { ok: false, error: failMessage(error, 'delete_failed') }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'delete_failed' }
  }
}

/** 검증 오류 코드 → i18n 키. */
export function announcementErrorKey(error: string | null | undefined): string {
  switch (error) {
    case 'title_required':
      return 'announce.errTitle'
    case 'title_too_long':
      return 'announce.errTitleLong'
    case 'body_required':
      return 'announce.errBody'
    case 'body_too_long':
      return 'announce.errBodyLong'
    case 'link_unsafe':
      return 'announce.errLink'
    case 'label_too_long':
      return 'announce.errLabelLong'
    case 'not_configured':
      return 'announce.errNotConfigured'
    default:
      return 'announce.errGeneric'
  }
}
