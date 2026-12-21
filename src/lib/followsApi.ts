/**
 * 따라타기 서버 API — signal_follows 집계 RPC + Realtime 구독.
 * SQL(v100_missions_follows.sql)이 없으면 조용히 빈 값으로 돌아가 로컬 폴백이 그린다.
 */
import { supabase } from './supabase'
import { isUuid, parseFollowCounts } from './follows'

interface RpcBody {
  ok?: boolean
  error?: string
  followers?: number
}

/** 타점 id 목록의 'N명 따라타는 중' 카운트 — signal_follow_counts(uuid[]). */
export async function loadFollowCounts(signalIds: string[]): Promise<Record<string, number>> {
  if (!supabase) return {}
  const ids = [...new Set(signalIds.filter(isUuid))]
  if (!ids.length) return {}
  try {
    const { data, error } = await supabase.rpc('signal_follow_counts', { p_signal_ids: ids })
    if (error || !Array.isArray(data)) return {}
    return parseFollowCounts(data)
  } catch {
    return {}
  }
}

/** 내가 [따라타기]로 진입 — 서버에 공유 집계를 남기고 새 인원 수(모르면 null). */
export async function followSignalRemote(signalId: string): Promise<number | null> {
  if (!supabase || !isUuid(signalId)) return null
  try {
    // 게스트(세션 없음)는 서버 RPC 를 부르지 않는다 — 로컬 원장만으로 1명을 센다.
    const { data: sessionData } = await supabase.auth.getSession()
    if (!sessionData.session) return null
    const { data, error } = await supabase.rpc('follow_signal', { p_signal_id: signalId })
    if (error) return null
    const body = (data ?? null) as RpcBody | null
    if (!body?.ok) return null
    return typeof body.followers === 'number' ? body.followers : null
  } catch {
    return null
  }
}

/** 모의 포지션 종료 — '따라타는 중' 집계에서 빠진다. */
export async function unfollowSignalRemote(signalId: string): Promise<number | null> {
  if (!supabase || !isUuid(signalId)) return null
  try {
    const { data: sessionData } = await supabase.auth.getSession()
    if (!sessionData.session) return null
    const { data, error } = await supabase.rpc('unfollow_signal', { p_signal_id: signalId })
    if (error) return null
    const body = (data ?? null) as RpcBody | null
    if (!body?.ok) return null
    return typeof body.followers === 'number' ? body.followers : null
  } catch {
    return null
  }
}

/** signal_follows INSERT/DELETE 를 실시간으로 받아 카운트를 다시 읽는다. */
export function watchSignalFollows(onChange: () => void): () => void {
  if (!supabase) return () => undefined
  try {
    const channel = supabase
      .channel('groon-signal-follows')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'signal_follows' }, () => onChange())
      .subscribe()
    return () => {
      void supabase?.removeChannel(channel)
    }
  } catch {
    return () => undefined
  }
}
