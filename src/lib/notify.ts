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

/**
 * Subscribe to Web Push and store the subscription for the send-push
 * Edge Function. No-ops unless VITE_VAPID_PUBLIC_KEY is set, permission
 * is granted, and a Supabase session exists.
 */
export async function subscribePush(): Promise<boolean> {
  const vapidKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim()
  if (!vapidKey || !supabase || !notificationsSupported() || Notification.permission !== 'granted') return false
  try {
    const registration = await registerServiceWorker()
    if (!registration || !('pushManager' in registration)) return false
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey) as BufferSource,
      }))
    const json = subscription.toJSON()
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return false
    const { data } = await supabase.auth.getUser()
    if (!data.user) return false
    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: data.user.id,
        endpoint: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
      },
      { onConflict: 'endpoint' },
    )
    return !error
  } catch {
    return false
  }
}
