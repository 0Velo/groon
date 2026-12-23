/**
 * Groon v0.12.2 — 실체결 프라이버시 (이중 잠금: DB RLS/RPC + UI 필터).
 *
 * profiles.hide_verified_trades = true 인 유저의 실체결 타점·ROI·포지션·진입가는
 * 다른 유저에게 절대 보이지 않는다(본인 화면에서는 그대로 보인다).
 * 서버(SQL v122)가 feed_items · signal_follows · 랭킹/프로필 조회를 먼저 잠그고,
 * 앱은 public_profiles.hide_verified_trades 로 한 번 더 거른다.
 */
import type { SignalItem } from './types'
import { supabase } from './supabase'
import { t, type Lang } from './i18n'

/** 숨김 상태에서 실체결 공유를 시도했을 때의 안내 문구 — 서버(blofin-sync)와 동일. */
export const TRADE_HIDDEN_SHARE_MESSAGE = '현재 실체결 숨김 중 — 공개로 전환 후 공유 가능'

/** 실체결 공개 상태가 바뀌면 창 전체에 알리는 이벤트 — Settings · Wallet · ShareSheet 동기화. */
export const TRADE_PRIVACY_EVENT = 'tcapp:trade-privacy'

export interface TradePrivacyChangeDetail {
  hidden: boolean
}

export function normalizeAuthorKey(name: string | null | undefined): string {
  return String(name ?? '').trim().toLowerCase()
}

/**
 * 이 실체결 타점이 지금 보는 사람에게 숨겨져야 하는가.
 *  · 실체결 타점이 아니면 항상 공개(false)
 *  · 작성자 본인(닉네임 일치)이면 항상 보인다(false)
 *  · 숨김 설정한 작성자의 실체결이면 다른 사람에게는 숨김(true)
 */
export function isVerifiedHiddenFromViewer(
  item: Pick<SignalItem, 'author' | 'isVerifiedTrade'> | null | undefined,
  viewerName: string | null | undefined,
  hiddenAuthors: Iterable<string>,
): boolean {
  if (!item || item.isVerifiedTrade !== true) return false
  const authorKey = normalizeAuthorKey(item.author)
  const viewerKey = normalizeAuthorKey(viewerName)
  if (!authorKey || authorKey === viewerKey) return false
  for (const name of hiddenAuthors) {
    if (normalizeAuthorKey(name) === authorKey) return true
  }
  return false
}

/** 목록에서 나(또는 공개 유저)의 실체결만 남긴다 — 랭킹·프로필·피드 UI 이중 잠금. */
export function filterSignalsForViewer<T extends SignalItem>(
  signals: T[],
  viewerName: string | null | undefined,
  hiddenAuthors: Iterable<string>,
): T[] {
  const hidden = new Set<string>()
  for (const name of hiddenAuthors) hidden.add(normalizeAuthorKey(name))
  if (hidden.size === 0) return signals
  return signals.filter((signal) => !isVerifiedHiddenFromViewer(signal, viewerName, hidden))
}

/** public_profiles 행 목록 → hide_verified_trades = true 인 닉네임 집합. */
export function hiddenAuthorsFromProfiles(
  rows: Array<{ nickname?: string | null; hide_verified_trades?: boolean | null }> | null | undefined,
): Set<string> {
  const out = new Set<string>()
  for (const row of rows ?? []) {
    if (row?.hide_verified_trades !== true) continue
    const key = normalizeAuthorKey(row.nickname)
    if (key) out.add(key)
  }
  return out
}

export interface TradePrivacyResult {
  ok: boolean
  hidden: boolean
  error: string | null
}

/** set_trade_privacy RPC 응답(jsonb) 파싱. */
export function parseSetTradePrivacy(raw: unknown): TradePrivacyResult {
  if (!raw || typeof raw !== 'object') return { ok: false, hidden: false, error: 'NETWORK' }
  const obj = raw as Record<string, unknown>
  if (obj.ok === false) {
    return { ok: false, hidden: Boolean(obj.hide_verified_trades), error: String(obj.error ?? 'NETWORK') }
  }
  return { ok: true, hidden: obj.hide_verified_trades === true, error: null }
}

function dispatchPrivacyEvent(hidden: boolean): void {
  try {
    window.dispatchEvent(
      new CustomEvent<TradePrivacyChangeDetail>(TRADE_PRIVACY_EVENT, { detail: { hidden } }),
    )
  } catch {
    /* non-browser test environment */
  }
}

/** 내 profiles.hide_verified_trades — 로그인 전·오류면 false(기본 공개). */
export async function loadMyTradePrivacy(): Promise<boolean> {
  if (!supabase) return false
  try {
    const { data: auth } = await supabase.auth.getUser()
    const id = auth.user?.id
    if (!id) return false
    const { data, error } = await supabase
      .from('profiles')
      .select('hide_verified_trades')
      .eq('id', id)
      .maybeSingle()
    if (error || !data) return false
    return (data as { hide_verified_trades?: boolean | null }).hide_verified_trades === true
  } catch {
    return false
  }
}

/** 내 실체결 공개/숨김 전환 — RPC set_trade_privacy(p_hide). 본인만 호출 가능. */
export async function setMyTradePrivacy(hide: boolean): Promise<TradePrivacyResult> {
  if (!supabase) return { ok: false, hidden: hide, error: 'GUEST' }
  try {
    const { data, error } = await supabase.rpc('set_trade_privacy', { p_hide: hide })
    if (error) return { ok: false, hidden: hide, error: error.message || 'NETWORK' }
    const result = parseSetTradePrivacy(data)
    if (result.ok) dispatchPrivacyEvent(result.hidden)
    return result
  } catch {
    return { ok: false, hidden: hide, error: 'NETWORK' }
  }
}

const HIDDEN_FIELD_SETS = [
  'nickname, hide_verified_trades',
  'nickname',
] as const

/** 숨김 설정한 유저 닉네임 집합 — public_profiles 에서 공개된 boolean 하나만 읽는다. */
export async function loadHiddenVerifiedAuthors(): Promise<Set<string>> {
  const client = supabase
  if (!client) return new Set()
  for (const fields of HIDDEN_FIELD_SETS) {
    try {
      let query = client.from('public_profiles').select(fields)
      if (fields.includes('hide_verified_trades')) query = query.eq('hide_verified_trades', true)
      const { data, error } = await query.limit(5000)
      if (error || !data) continue
      return hiddenAuthorsFromProfiles(data as Array<{ nickname?: string | null; hide_verified_trades?: boolean | null }>)
    } catch {
      /* try next narrower field set */
    }
  }
  return new Set()
}

/** 설정 스위치 힌트 문구. */
export function tradePrivacyHint(hidden: boolean, lang: Lang = 'ko'): string {
  return t(hidden ? 'privacy.hintOn' : 'privacy.hintOff', undefined, lang)
}
