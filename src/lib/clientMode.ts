import { supabase } from './supabase'

/**
 * Groon v0.10.3 — 웹앱(PWA) · 일반 웹사이트 구분.
 *
 * 홈 화면에 추가해 전체화면(standalone)으로 여는 앱을 `'pwa'`, 브라우저 탭에서
 * 여는 보통 웹사이트를 `'web'` 이라고 부른다. 피드의 설치 유도 배너, 접속자 목록의
 * `웹앱` / `웹` 배지, 운영자 어드민의 `last_client_mode` 기록이 모두 이 값을 쓴다.
 */
export type ClientMode = 'pwa' | 'web'

export const CLIENT_MODE_LABEL: Record<ClientMode, string> = {
  pwa: '웹앱',
  web: '웹',
}

/** 독립 창(standalone) · 전체화면 · 최소 UI — 하나라도 맞으면 웹앱이다. */
export const PWA_DISPLAY_QUERIES = [
  '(display-mode: standalone)',
  '(display-mode: fullscreen)',
  '(display-mode: minimal-ui)',
] as const

interface MediaQueryLike {
  matches: boolean
  addEventListener?: (type: string, listener: () => void) => void
  removeEventListener?: (type: string, listener: () => void) => void
  addListener?: (listener: () => void) => void
  removeListener?: (listener: () => void) => void
}

/** 감지에 필요한 최소 환경 — 테스트에서는 가짜 객체를 넘긴다. */
export interface ClientModeEnv {
  matchMedia?: ((query: string) => MediaQueryLike | null) | null
  /** iOS Safari 홈 화면 앱의 navigator.standalone. */
  standalone?: boolean
  /** 안드로이드 앱에서 넘어온 참조(android-app://…). */
  referrer?: string
  /** Capacitor 네이티브 껍데기(Groon.ipa) — 브라우저가 아니므로 웹앱으로 센다. */
  isNativeApp?: boolean
}

function defaultEnv(): ClientModeEnv {
  if (typeof window === 'undefined') return {}
  const win = window as unknown as {
    matchMedia?: ((query: string) => MediaQueryLike | null) | null
    Capacitor?: { isNativePlatform?: () => boolean }
  }
  const nav = window.navigator as unknown as { standalone?: boolean }
  let isNativeApp = false
  try {
    isNativeApp = win.Capacitor?.isNativePlatform?.() === true
  } catch {
    /* ignore */
  }
  return {
    matchMedia: typeof win.matchMedia === 'function' ? win.matchMedia.bind(window) : null,
    standalone: nav?.standalone === true,
    referrer: typeof document !== 'undefined' ? document.referrer ?? '' : '',
    isNativeApp,
  }
}

/**
 * 지금 이 창이 웹앱(PWA)인지 일반 웹사이트인지 돌려준다.
 * 아래 중 하나라도 참이면 `'pwa'`, 아니면 `'web'`.
 *  · matchMedia('(display-mode: standalone)').matches
 *  · navigator.standalone === true (iOS 홈 화면 앱)
 *  · display-mode fullscreen / minimal-ui
 *  · document.referrer 가 android-app:// 로 시작
 */
export function detectClientMode(env: ClientModeEnv = defaultEnv()): ClientMode {
  if (env.isNativeApp === true) return 'pwa'
  if (env.standalone === true) return 'pwa'
  if (typeof env.matchMedia === 'function') {
    for (const query of PWA_DISPLAY_QUERIES) {
      try {
        if (env.matchMedia(query)?.matches === true) return 'pwa'
      } catch {
        /* matchMedia 를 막아 둔 브라우저 — 다음 조건을 본다. */
      }
    }
  }
  if ((env.referrer ?? '').startsWith('android-app://')) return 'pwa'
  return 'web'
}

/**
 * display-mode 가 바뀔 때(설치 직후 창이 웹앱으로 다시 열리거나, 전체화면을 벗어날 때)
 * 다시 감지해 알려 준다. 구형 Safari 의 addListener 폴백을 함께 지원한다.
 * 돌려주는 함수를 부르면 리스너를 거둔다.
 */
export function subscribeClientMode(
  listener: (mode: ClientMode) => void,
  env: ClientModeEnv = defaultEnv(),
): () => void {
  if (typeof env.matchMedia !== 'function') return () => {}
  const cleanups: (() => void)[] = []
  const emit = () => listener(detectClientMode(env))
  for (const query of PWA_DISPLAY_QUERIES) {
    let media: MediaQueryLike | null = null
    try {
      media = env.matchMedia(query)
    } catch {
      continue
    }
    if (!media) continue
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', emit)
      cleanups.push(() => media?.removeEventListener?.('change', emit))
    } else if (typeof media.addListener === 'function') {
      media.addListener(emit)
      cleanups.push(() => media?.removeListener?.(emit))
    }
  }
  return () => {
    for (const cleanup of cleanups) cleanup()
  }
}

export interface ClientModeSummary {
  pwa: number
  web: number
  total: number
  /** `웹앱 N · 웹 M` */
  label: string
}

/** 접속자들의 접속 모드를 요약한다 — 모르는 값은 웹으로 센다. */
export function summarizeClientModes(modes: Iterable<ClientMode | null | undefined>): ClientModeSummary {
  let pwa = 0
  let web = 0
  for (const mode of modes) {
    if (mode === 'pwa') pwa += 1
    else web += 1
  }
  return { pwa, web, total: pwa + web, label: `웹앱 ${pwa} · 웹 ${web}` }
}

export interface ClientModeReport {
  ok: boolean
  error?: string
  mode?: ClientMode
  seenAt?: string | null
}

/** `update_client_mode(p_mode)` RPC 응답을 읽는다. */
export function parseClientModeReport(data: unknown): ClientModeReport {
  if (data && typeof data === 'object') {
    const row = data as Record<string, unknown>
    if (row.ok === true) {
      return {
        ok: true,
        mode: row.mode === 'pwa' ? 'pwa' : 'web',
        seenAt: typeof row.seenAt === 'string' ? row.seenAt : null,
      }
    }
    if (typeof row.error === 'string') return { ok: false, error: row.error }
  }
  return { ok: false, error: 'bad_response' }
}

interface RpcClient {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
}

/**
 * 로그인한 본인의 `profiles.last_client_mode · last_client_seen_at` 을 남긴다.
 * 서버는 auth.uid() 본인 행만 바꾸며, 미로그인이면 `not_logged_in` 을 돌려준다.
 * 기록 실패는 앱 동작에 영향을 주지 않는다.
 */
export async function reportClientMode(
  mode: ClientMode,
  client: RpcClient | null = supabase as unknown as RpcClient | null,
): Promise<ClientModeReport> {
  if (!client) return { ok: false, error: 'no_supabase' }
  try {
    const { data, error } = await client.rpc('update_client_mode', { p_mode: mode })
    if (error) return { ok: false, error: error.message ?? 'rpc_error' }
    return parseClientModeReport(data)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'network' }
  }
}
