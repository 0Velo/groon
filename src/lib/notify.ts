import { supabase } from './supabase'

/**
 * PWA notifications.
 * - Background tab / installed PWA: service-worker showNotification works
 *   as soon as permission is granted (no server needed).
 * - App fully closed: true Web Push needs VITE_VAPID_PUBLIC_KEY here +
 *   the send-push Edge Function deployed with VAPID secrets. Without the
 *   key, subscribePush() is a no-op and nothing breaks.
 */

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator
}

/**
 * 아이폰 Safari 탭은 Notification 은 있어도 Web Push 가 없다.
 * 홈 화면에 추가(standalone)해야 앱을 닫고도 알림이 온다 — 실패 안내에 쓴다.
 */
export function iosNeedsInstall(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false
  const ua = navigator.userAgent
  const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  if (!iOS) return false
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  return !standalone
}

/** 구독이 어디서 멈췄는지 — 토스트 문구와 console.warn 이 같은 값을 쓴다. */
export type PushSubscribeReason =
  | 'ok'
  | 'unsupported'
  | 'no-vapid-key'
  | 'permission'
  | 'sw-not-ready'
  | 'subscribe-failed'
  | 'no-session'
  | 'save-failed'

export interface PushSubscribeResult {
  ok: boolean
  reason: PushSubscribeReason
  /** 실패 원인의 원문(예: InvalidStateError, 42P10) — 보고·디버깅용. */
  detail?: string
}

let lastPushResult: PushSubscribeResult | null = null

/** 설정 화면·테스트 알림이 마지막 구독 시도의 실패 이유를 읽어 간다. */
export function lastPushSubscribeResult(): PushSubscribeResult | null {
  return lastPushResult
}

let registrationPromise: Promise<ServiceWorkerRegistration | null> | null = null
let updateListenersAttached = false

function attachUpdateFlow(registration: ServiceWorkerRegistration): void {
  if (updateListenersAttached) return
  updateListenersAttached = true

  // Reload once when a NEW worker takes control (not on first install,
  // when there was no previous controller — that would loop).
  const hadController = Boolean(navigator.serviceWorker.controller)
  let reloading = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return
    reloading = true
    window.location.reload()
  })

  const checkForUpdate = () => {
    registration.update().catch(() => undefined)
  }
  // Installed PWAs resume without a navigation, so check whenever the
  // app becomes visible/focused again, plus periodically while open.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForUpdate()
  })
  window.addEventListener('focus', checkForUpdate)
  window.setInterval(checkForUpdate, 30 * 60 * 1000)
  checkForUpdate()
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null
  if (!registrationPromise) {
    registrationPromise = (async () => {
      try {
        // Relative path: GitHub Pages serves under /tcapp-/.
        // updateViaCache 'none': always fetch sw.js fresh so deploys
        // are detected despite GitHub Pages HTTP caching.
        const registration = await navigator.serviceWorker.register('./sw.js', {
          scope: './',
          updateViaCache: 'none',
        })
        attachUpdateFlow(registration)
        return registration
      } catch {
        registrationPromise = null
        return null
      }
    })()
  }
  return registrationPromise
}

/**
 * 푸시 구독에 쓸 수 있는(= activating 을 지나 활성화된) 등록.
 *
 * `register()` 가 돌려주는 등록은 설치 직후 `installing`/`waiting` 상태일 수 있고,
 * 그 상태의 pushManager.subscribe() 는 InvalidStateError 로 실패한다. 그래서
 * navigator.serviceWorker.ready 를 먼저 기다린 뒤 그 등록을 쓴다. ready 가
 * 끝내 오지 않는 환경(활성화 실패)을 위해 시간 제한을 둔다.
 */
async function activeRegistration(timeoutMs = 12000): Promise<ServiceWorkerRegistration | null> {
  const registration = await registerServiceWorker()
  if (!registration || !('serviceWorker' in navigator)) return null
  if (registration.active?.state === 'activated') return registration
  try {
    const ready = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), timeoutMs)),
    ])
    if (ready && 'pushManager' in ready) return ready
  } catch (error) {
    console.warn('[push] service worker ready 실패:', error)
  }
  // 시간 제한 안에 활성화되진 않았지만 worker 가 살아 있으면 마지막으로 시도한다.
  return registration.active ? registration : null
}

export async function showLocalNotification(title: string, body: string, tag: string): Promise<void> {
  if (!notificationsSupported() || Notification.permission !== 'granted') return
  const registration = await registerServiceWorker()
  const options: NotificationOptions = {
    body,
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    tag,
  }
  try {
    if (registration) await registration.showNotification(title, options)
    else new Notification(title, options)
  } catch {
    /* permission revoked mid-flight etc. */
  }
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (char) => char.charCodeAt(0))
}

function keyToBase64Url(key: ArrayBuffer | null | undefined): string {
  if (!key) return ''
  const bytes = new Uint8Array(key)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fail(reason: PushSubscribeReason, detail?: string): PushSubscribeResult {
  const result: PushSubscribeResult = { ok: false, reason, detail }
  lastPushResult = result
  if (reason !== 'unsupported' && reason !== 'permission' && reason !== 'no-session') {
    console.warn(`[push] 구독 실패(${reason})${detail ? `: ${detail}` : ''}`)
  }
  return result
}

/**
 * Subscribe to Web Push and store the subscription for the send-push
 * Edge Function. No-ops unless VITE_VAPID_PUBLIC_KEY is set, permission
 * is granted, and a Supabase session exists.
 */
export async function subscribePush(): Promise<PushSubscribeResult> {
  const vapidKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim()
  if (!vapidKey) return fail('no-vapid-key', 'VITE_VAPID_PUBLIC_KEY 가 빈 값')
  if (!supabase) return fail('no-session', 'Supabase 설정 없음(로컬 모드)')
  if (!notificationsSupported()) return fail('unsupported')
  if (Notification.permission !== 'granted') return fail('permission', Notification.permission)

  const registration = await activeRegistration()
  if (!registration || !('pushManager' in registration)) {
    return fail('sw-not-ready', 'service worker 활성화 전')
  }

  try {
    let subscription = await registration.pushManager.getSubscription()
    // 서버 키가 바뀐 뒤 남은 옛 구독은 send-push 가 401/410 으로 버린다 — 새 키로 다시 만든다.
    const currentKey = keyToBase64Url(subscription?.options.applicationServerKey)
    if (subscription && currentKey && currentKey !== vapidKey) {
      console.warn('[push] VAPID 키가 달라 구독을 새로 만듭니다')
      await subscription.unsubscribe().catch(() => undefined)
      subscription = null
    }
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey) as BufferSource,
      })
    }
    const json = subscription.toJSON()
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      return fail('subscribe-failed', '구독 키 누락')
    }
    const { data, error: userError } = await supabase.auth.getUser()
    if (userError || !data.user) return fail('no-session', userError?.message ?? '로그인 정보 없음')
    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: data.user.id,
        endpoint: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
      },
      { onConflict: 'endpoint' },
    )
    if (error) return fail('save-failed', error.message)
    lastPushResult = { ok: true, reason: 'ok' }
    return lastPushResult
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    return fail('subscribe-failed', detail)
  }
}
