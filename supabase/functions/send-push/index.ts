// 픽캔들(Pickt) Web Push sender (app-closed notifications).
// Deploy: supabase functions deploy send-push --use-api
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:...),
//          PICKT_SERVICE_KEY (service_role 키). SUPABASE_URL is injected.
// Trigger: public.notify_feed_push() on feed_items INSERT (pg_net)
// Manual:  POST { title, body, tag, excludeUserId } with the service role key.
// The caller must present the service role key: the anon key ships inside the
// public bundle, so accepting it here would let anyone push a fake "새 타점"
// to every subscriber.
// No supabase-js import on purpose — PostgREST is called directly, so the
// bundle has nothing to resolve from jsr.io at deploy time.
// @ts-nocheck Deno runtime
import webpush from 'npm:web-push@3.6.7'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!

function jwtRole(token: string): string {
  const part = token.split('.')[1]
  if (!part) return ''
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/')
    const json = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
    return JSON.parse(json)?.role ?? ''
  } catch {
    return ''
  }
}

function restHeaders(key: string, extra: Record<string, string> = {}) {
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra }
}

Deno.serve(async (req: Request) => {
  // The custom secret this project actually holds first (the legacy reserved
  // SUPABASE_SERVICE_ROLE_KEY was empty here), then the legacy reserved one.
  const serviceKey = (Deno.env.get('PICKT_SERVICE_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim()
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!token || (token !== serviceKey && jwtRole(token) !== 'service_role')) {
    return Response.json({ error: 'forbidden', hasEnvKey: Boolean(serviceKey) }, { status: 401 })
  }
  const key = serviceKey || token
  webpush.setVapidDetails(
    Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@chartmate.app',
    Deno.env.get('VAPID_PUBLIC_KEY')!,
    Deno.env.get('VAPID_PRIVATE_KEY')!,
  )
  const payload = await req.json().catch(() => ({}))
  const record = payload.record ?? payload

  const subsRes = await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?select=id,user_id,endpoint,p256dh,auth`, {
    headers: restHeaders(key),
  })
  const subs = subsRes.ok ? await subsRes.json() : []
  const title = payload.title ?? (record.kind === 'signal' ? '새 타점' : '픽캔들')
  const body =
    payload.body ??
    (record.kind === 'signal'
      ? `${record.author} 님이 ${String(record.inst_id ?? '').replace('-USDT-SWAP', '')} 타점을 공유했어요`
      : `${record.author ?? ''} 님의 새 메시지`)
  let sent = 0
  for (const sub of subs ?? []) {
    if (payload.excludeUserId && sub.user_id === payload.excludeUserId) continue
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify({ title, body, tag: `feed-${record.id ?? 'push'}`, url: './' }),
      )
      sent++
    } catch (error) {
      if (error?.statusCode === 404 || error?.statusCode === 410) {
        await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(sub.id)}`, {
          method: 'DELETE',
          headers: restHeaders(key),
        })
      }
    }
  }
  return Response.json({ sent, subs: (subs ?? []).length })
})
