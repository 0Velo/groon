import type { ClientMode } from './clientMode'
import { supabase } from './supabase'
import { getLang, t, type Lang } from './i18n'

/**
 * Groon v0.16.5 — 홈 화면 웹앱(PWA) 추가 1회 포인트 보상.
 *
 *  · 보상 금액·이벤트 문구는 이 파일 상단 상수만 바꾸면 배너·시트·토스트·안내에 모두 반영된다.
 *  · 일반 브라우저('web') + 로그인 유저에게만 1줄 배너를 보여 주고, 홈 화면 웹앱('pwa')으로
 *    열면 서버 RPC `claim_pwa_install_bonus` 로 1인 1회 자동 지급한다(중복 청구는 DB가 막는다).
 *  · 배너를 닫으면 24시간 숨고, 지급 완료/이미 받음은 이 기기에 표시해 두어 불필요한 호출을 막는다.
 */

export const PWA_BONUS_POINTS = 5000
export const PWA_BONUS_EVENT_COPY = '총 0.5 SOL 랜덤 드랍 응모'

/** 5000 → '5,000P' */
export function formatPwaBonusPoints(points: number = PWA_BONUS_POINTS): string {
  const safe = Number.isFinite(points) && points > 0 ? Math.round(points) : PWA_BONUS_POINTS
  return `${safe.toLocaleString('ko-KR')}P`
}

export const PWA_BONUS_BANNER_TEXT = `홈 화면에 추가하면 ${formatPwaBonusPoints()} 지급 + ${PWA_BONUS_EVENT_COPY}`
export const PWA_BONUS_REWARD_HEADLINE = `홈 화면에 추가하면 ${formatPwaBonusPoints()} 지급`
export const PWA_BONUS_SHEET_TITLE = `홈 화면에 추가하고 ${formatPwaBonusPoints()} 받기`
export const PWA_BONUS_TOAST = `웹앱 추가 보상 ${formatPwaBonusPoints()} 지급 완료!`
export const PWA_BONUS_SHEET_NOTE = `홈 화면의 Groon 아이콘으로 열면 ${formatPwaBonusPoints()}가 자동으로 지급돼요`

/* v0.16.7 — 같은 문구를 현재 언어로. 한국어는 위 상수와 100% 동일하다. */
export function pwaBonusEventCopy(lang: Lang = getLang()): string {
  return t('pwa.eventCopy', undefined, lang)
}
export function pwaBonusBannerText(lang: Lang = getLang()): string {
  return t('pwa.bannerText', { points: formatPwaBonusPoints() }, lang)
}
export function pwaBonusRewardHeadline(lang: Lang = getLang()): string {
  return t('pwa.rewardHeadline', { points: formatPwaBonusPoints() }, lang)
}
export function pwaBonusSheetTitle(lang: Lang = getLang()): string {
  return t('pwa.sheetTitle', { points: formatPwaBonusPoints() }, lang)
}
export function pwaBonusSheetNote(lang: Lang = getLang()): string {
  return t('pwa.sheetNote', { points: formatPwaBonusPoints() }, lang)
}
export function pwaBonusToast(lang: Lang = getLang()): string {
  return t('pwa.toast', { points: formatPwaBonusPoints() }, lang)
}

export const PWA_BONUS_DISMISS_KEY = 'tcapp.pwabonus.dismiss.v1'
export const PWA_BONUS_CLAIMED_KEY = 'tcapp.pwabonus.claimed.v1'
export const PWA_BONUS_HIDE_MS = 24 * 60 * 60 * 1000

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function safeStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** 일반 웹('web') + 로그인 + 아직 보상 기록 없음 + 최근 24시간 안 닫음 → 배너 표시. */
export function shouldShowPwaBonusBanner(
  mode: ClientMode,
  authed: boolean,
  dismissedAt: number | null | undefined,
  claimed: boolean,
  now: number,
): boolean {
  if (mode !== 'web' || !authed || claimed) return false
  if (typeof dismissedAt === 'number' && Number.isFinite(dismissedAt)) {
    const elapsed = now - dismissedAt
    if (elapsed >= 0 && elapsed < PWA_BONUS_HIDE_MS) return false
  }
  return true
}

/** 홈 화면 웹앱('pwa') + 로그인 + 이 기기에 지급 기록 없음 → RPC 자동 청구. */
export function shouldClaimPwaInstallBonus(mode: ClientMode, authed: boolean, claimed: boolean): boolean {
  return mode === 'pwa' && authed && !claimed
}

export function readPwaBonusDismissedAt(storage: StorageLike | null = safeStorage()): number | null {
  try {
    const raw = storage?.getItem(PWA_BONUS_DISMISS_KEY)
    if (!raw) return null
    const value = Number(raw)
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

export function writePwaBonusDismissedAt(now: number, storage: StorageLike | null = safeStorage()): boolean {
  try {
    if (!storage) return false
    storage.setItem(PWA_BONUS_DISMISS_KEY, String(now))
    return true
  } catch {
    return false
  }
}

export function readPwaBonusClaimed(
  discordId: string | null | undefined,
  storage: StorageLike | null = safeStorage(),
): boolean {
  if (!discordId) return false
  try {
    return storage?.getItem(PWA_BONUS_CLAIMED_KEY) === String(discordId)
  } catch {
    return false
  }
}

export function writePwaBonusClaimed(
  discordId: string | null | undefined,
  storage: StorageLike | null = safeStorage(),
): boolean {
  if (!discordId) return false
  try {
    if (!storage) return false
    storage.setItem(PWA_BONUS_CLAIMED_KEY, String(discordId))
    return true
  } catch {
    return false
  }
}

export interface PwaBonusClaim {
  status: 'granted' | 'already' | 'guest' | 'missing' | 'error'
  points?: number
  balance?: number
}

interface RpcErrorLike {
  code?: string
  message?: string
}

interface RpcClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: RpcErrorLike | null }>
}

interface TableClient extends RpcClient {
  from: (table: string) => {
    select: (columns: string) => {
      limit: (n: number) => PromiseLike<{ data: unknown; error: RpcErrorLike | null }>
    }
  }
}

function isMissingSchema(error: RpcErrorLike): boolean {
  const code = error.code ?? ''
  const message = error.message ?? ''
  if (code === '42P01' || code === '42883' || code === 'PGRST205' || code === 'PGRST202') return true
  return /does not exist|schema cache|could not find the (table|function)/i.test(message)
}

function positiveNumber(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) && n > 0 ? n : undefined
}

export function parsePwaBonusClaim(data: unknown): PwaBonusClaim {
  if (data && typeof data === 'object') {
    const row = data as Record<string, unknown>
    const points = positiveNumber(row.points)
    const balance = typeof row.balance === 'number' || typeof row.balance === 'string' ? Number(row.balance) : undefined
    if (row.ok === true) {
      return {
        status: 'granted',
        points: points ?? PWA_BONUS_POINTS,
        balance: Number.isFinite(balance) ? balance : undefined,
      }
    }
    if (row.error === 'already_claimed') {
      return { status: 'already', points: points ?? PWA_BONUS_POINTS }
    }
    if (row.error === 'not_logged_in' || row.error === 'not_discord_identity') {
      return { status: 'guest' }
    }
  }
  return { status: 'error' }
}

/**
 * 서버 RPC `claim_pwa_install_bonus` — 로그인한 본인의 디스코드 지갑에 1회만 적립한다.
 * SQL 이 아직 없으면 'missing', 미로그인이면 'guest' 를 돌려주고 앱 동작에는 영향을 주지 않는다.
 */
export async function claimPwaInstallBonus(
  client: RpcClient | null = supabase as unknown as RpcClient | null,
): Promise<PwaBonusClaim> {
  if (!client) return { status: 'guest' }
  try {
    const { data, error } = await client.rpc('claim_pwa_install_bonus')
    if (error) return isMissingSchema(error) ? { status: 'missing' } : { status: 'error' }
    return parsePwaBonusClaim(data)
  } catch {
    return { status: 'error' }
  }
}

/** 서버에 이미 지급 기록이 있는지 — RLS 로 본인 행만 읽힌다. 배너 숨김 판단용. */
export async function fetchPwaBonusClaimed(
  client: TableClient | null = supabase as unknown as TableClient | null,
): Promise<boolean> {
  if (!client) return false
  try {
    const { data, error } = await client.from('pwa_install_claims').select('discord_id').limit(1)
    if (error || !Array.isArray(data)) return false
    return data.length > 0
  } catch {
    return false
  }
}

/* ---------------------------------------------------------------- Android 설치 프롬프트 */

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
}

type EventTargetLike = Pick<Window, 'addEventListener' | 'removeEventListener'>

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null
const installPromptListeners = new Set<(available: boolean) => void>()

function emitInstallPrompt(): void {
  for (const listener of installPromptListeners) {
    try {
      listener(deferredInstallPrompt !== null)
    } catch {
      /* listener 실패는 다른 listener 에게 전파하지 않는다 */
    }
  }
}

export function getDeferredInstallPrompt(): BeforeInstallPromptEvent | null {
  return deferredInstallPrompt
}

export function subscribeInstallPrompt(listener: (available: boolean) => void): () => void {
  installPromptListeners.add(listener)
  listener(deferredInstallPrompt !== null)
  return () => {
    installPromptListeners.delete(listener)
  }
}

/**
 * Chrome/Android 의 `beforeinstallprompt` 를 붙잡아 두었다가 안내 시트의 [앱 설치] 버튼에서
 * 바로 띄운다. 돌려주는 함수를 부르면 리스너를 거둔다.
 */
export function captureInstallPrompt(target: EventTargetLike | null = typeof window === 'undefined' ? null : window): () => void {
  if (!target) return () => {}
  const onPrompt = (event: Event) => {
    try {
      event.preventDefault()
    } catch {
      /* preventDefault 가 없는 가짜 이벤트는 그대로 둔다 */
    }
    deferredInstallPrompt = event as BeforeInstallPromptEvent
    emitInstallPrompt()
  }
  const onInstalled = () => {
    deferredInstallPrompt = null
    emitInstallPrompt()
  }
  target.addEventListener('beforeinstallprompt', onPrompt)
  target.addEventListener('appinstalled', onInstalled)
  return () => {
    target.removeEventListener('beforeinstallprompt', onPrompt)
    target.removeEventListener('appinstalled', onInstalled)
  }
}

export async function promptDeferredInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const event = deferredInstallPrompt
  if (!event) return 'unavailable'
  try {
    await event.prompt()
    const choice = event.userChoice ? await event.userChoice : undefined
    deferredInstallPrompt = null
    emitInstallPrompt()
    return choice?.outcome === 'accepted' ? 'accepted' : 'dismissed'
  } catch {
    return 'unavailable'
  }
}
