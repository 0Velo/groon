// ChartMate Web Push sender (app-closed notifications).
// Deploy: supabase functions deploy send-push
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:...)
//          SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are auto-injected.
// Trigger from a Database Webhook on feed_items INSERT, or POST
// { title, body, tag, excludeUserId } with the service role key.
// @ts-nocheck Deno runtime
import { createClient } from 'jsr:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

Deno.serve(async (req: Request) => {
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  webpush.setVapidDetails(
    Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@chartmate.app',
    Deno.env.get('VAPID_PUBLIC_KEY')!,
    Deno.env.get('VAPID_PRIVATE_KEY')!,
  )
  const payload = await req.json().catch(() => ({}))
  const record = payload.record ?? payload
  const title = payload.title ?? (record.kind === 'signal' ? '새 타점' : '차트메이트')
  const body =
    payload.body ??
    (record.kind === 'signal'
      ? `${record.author} 님이 ${String(record.inst_id ?? '').replace('-USDT-SWAP', '')} 타점을 공유했어요`
      : `${record.author ?? ''} 님의 새 메시지`)
  const { data: subs } = await supabase.from('push_subscriptions').select('*')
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
        await supabase.from('push_subscriptions').delete().eq('id', sub.id)
      }
    }
  }
  return Response.json({ sent })
})
