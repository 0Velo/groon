/**
 * Groon v0.19.2 — 공지 상태 훅.
 *
 *  · 앱이 켜지면 공지를 읽고(누구나 active 행), Supabase Realtime 으로 변경을 즉시 반영한다.
 *  · 운영자(isAdmin)는 숨김 행까지 보며 작성·수정·토글·삭제를 실행한다.
 *  · 표가 아직 없거나(v192 SQL 미적용) Supabase 미연결이면 조용히 빈 목록을 유지한다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  bannerAnnouncement,
  createAnnouncement,
  deleteAnnouncement,
  fetchAnnouncements,
  sortAnnouncements,
  updateAnnouncement,
  updateAnnouncementFlags,
  visibleAnnouncements,
  type Announcement,
  type AnnouncementDraft,
  type AnnouncementFlags,
} from '../lib/announcements'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

export interface AnnouncementMutationOutcome {
  ok: boolean
  error?: string
}

export interface AnnouncementsState {
  /** 현재 보이는 전체 공지(운영자는 숨김 포함) — pinned 먼저, 최신순. */
  items: Announcement[]
  /** 활성(active) 공지만 — 일반 사용자 목록. */
  visible: Announcement[]
  /** 피드 상단 띠에 노출할 1건(활성 + show_banner 최상단). */
  banner: Announcement | null
  loading: boolean
  error: string | null
  /** v192 SQL 미적용으로 표가 없는 상태. */
  missing: boolean
  reload: () => Promise<void>
  save: (id: string | null, draft: Partial<AnnouncementDraft>, createdBy?: string | null) => Promise<AnnouncementMutationOutcome>
  remove: (id: string) => Promise<AnnouncementMutationOutcome>
  setFlags: (id: string, flags: AnnouncementFlags) => Promise<AnnouncementMutationOutcome>
}

function upsertItem(list: Announcement[], item: Announcement): Announcement[] {
  const next = list.some((row) => row.id === item.id)
    ? list.map((row) => (row.id === item.id ? item : row))
    : [...list, item]
  return sortAnnouncements(next)
}

export function useAnnouncements(isAdmin: boolean): AnnouncementsState {
  const [items, setItems] = useState<Announcement[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const reload = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setItems([])
      setError(null)
      setMissing(false)
      return
    }
    setLoading(true)
    const result = await fetchAnnouncements()
    if (!aliveRef.current) return
    setItems(result.items)
    setError(result.error)
    setMissing(result.missing)
    setLoading(false)
  }, [])

  useEffect(() => {
    void reload()
  }, [reload, isAdmin])

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return
    const client = supabase
    const channel = client
      .channel('announcements-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'announcements' }, () => {
        void reload()
      })
      .subscribe()
    return () => {
      void client.removeChannel(channel)
    }
  }, [reload])

  const save = useCallback(
    async (id: string | null, draft: Partial<AnnouncementDraft>, createdBy?: string | null): Promise<AnnouncementMutationOutcome> => {
      const result = id ? await updateAnnouncement(id, draft) : await createAnnouncement(draft, createdBy)
      if (!result.ok) return { ok: false, error: result.validation ?? result.error }
      setItems((prev) => upsertItem(prev, result.item))
      setMissing(false)
      setError(null)
      return { ok: true }
    },
    [],
  )

  const remove = useCallback(async (id: string): Promise<AnnouncementMutationOutcome> => {
    const result = await deleteAnnouncement(id)
    if (!result.ok) return { ok: false, error: result.error ?? 'delete_failed' }
    setItems((prev) => prev.filter((row) => row.id !== id))
    return { ok: true }
  }, [])

  const setFlags = useCallback(async (id: string, flags: AnnouncementFlags): Promise<AnnouncementMutationOutcome> => {
    const result = await updateAnnouncementFlags(id, flags)
    if (!result.ok) return { ok: false, error: result.error ?? 'update_failed' }
    setItems((prev) => upsertItem(prev, result.item))
    return { ok: true }
  }, [])

  const sorted = useMemo(() => sortAnnouncements(items), [items])
  const visible = useMemo(() => visibleAnnouncements(items), [items])
  const banner = useMemo(() => bannerAnnouncement(items), [items])

  return { items: sorted, visible, banner, loading, error, missing, reload, save, remove, setFlags }
}
