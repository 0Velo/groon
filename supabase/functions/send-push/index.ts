// Groon Web Push sender (app-closed notifications).
// Deploy: supabase functions deploy send-push --use-api
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:...),
//          PICKT_SERVICE_KEY (service_role 키). SUPABASE_URL is injected.
// Trigger: public.notify_feed_push() on feed_items INSERT (pg_net)
// Manual:  POST { title, body, tag, url, excludeUserId, userIds } with the service role key.
//          · userIds (auth uid 배열) — 있으면 그 유저의 기기에만 보낸다(v0.11.0 실체결 팔로워 푸시).
//          · tag · url — 알림 묶음·이동 주소 덮어쓰기.
//          · kind · author (v0.13.0) — 발송 쿨다운·상한 판정용 식별자(없으면 record 에서 읽는다).
// The caller must present the service role key: the anon key ships inside the
// public bundle, so accepting it here would let anyone push a fake "새 타점"
// to every subscriber.
//
// v0.13.0 (M2·M3) — CORS 오리진 화이트리스트 래퍼 · DB 기반 Rate Limit ·
//   푸시 폭탄 방어: 같은 tag 중복 차단(2분) · 작성자·이벤트 종류별 쿨다운(20초) ·
//   작성자 시간/하루 상한(12건/40건) · 전체 분당 상한(12건) · 수신자별 하루 상한(30건).
//   상한 초과는 429 + Retry-After 로 돌려준다.
// No supabase-js import on purpose — PostgREST is called directly, so the
// bundle has nothing to resolve from jsr.io at deploy time.
// @ts-nocheck Deno runtime
import webpush from 'npm:web-push@3.6.7'
import {
  serveWithCors,
  hitRateLimit,
  rateLimitedResponse,
} from '../_shared/security.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!

// v0.13.0 (M3) — 푸시 폭탄 방어 상수.
const PUSH_TAG_DEDUPE_SEC = 120
const PUSH_AUTHOR_COOLDOWN_SEC = 20
const PUSH_AUTHOR_HOUR_LIMIT = 12
const PUSH_AUTHOR_DAY_LIMIT = 40
const PUSH_GLOBAL_MINUTE_LIMIT = 12
const PUSH_PER_USER_DAY_LIMIT = 30

// CORS 헤더는 맨 바깥 serveWithCors 래퍼가 허용 오리진만 반사해 붙인다.
function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: extraHeaders })
}

// v0.12.2 (M5) — JWT payload 디코드(서명 미검증) 분기 제거. service_role 키와 정확히 일치할 때만 허용.
function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function restHeaders(key: string, extra: Record<string, string> = {}) {
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra }
}

async function sha256Short(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  let hex = ''
  for (let i = 0; i < 12; i += 1) hex += digest[i].toString(16).padStart(2, '0')
  return hex
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405)

  // The custom secret this project actually holds first (the legacy reserved
  // SUPABASE_SERVICE_ROLE_KEY was empty here), then the legacy reserved one.
  const serviceKey = (Deno.env.get('PICKT_SERVICE_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim()
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!serviceKey || !token || !timingSafeEqual(token, serviceKey)) {
    return json({ error: 'forbidden' }, 401)
  }
  const key = serviceKey
  webpush.setVapidDetails(
    Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@chartmate.app',
    Deno.env.get('VAPID_PUBLIC_KEY')!,
    Deno.env.get('VAPID_PRIVATE_KEY')!,
  )
  const payload = await req.json().catch(() => ({}))
  const record = payload.record ?? payload
  const title = payload.title ?? (record.kind === 'signal' ? '새 타점' : 'Groon')
  const body =
    payload.body ??
    (record.kind === 'signal'
      ? `${record.author} 님이 ${String(record.inst_id ?? '').replace('-USDT-SWAP', '')} 타점을 공유했어요`
      : `${record.author ?? ''} 님의 새 메시지`)
  const tag = String(payload.tag ?? `feed-${record.id ?? 'push'}`).slice(0, 160)
  const url = payload.url ?? './'
  const eventKind = String(payload.kind ?? record.kind ?? 'push').trim().slice(0, 24) || 'push'
  const author = String(payload.author ?? record.author ?? '').trim().slice(0, 40)

  // v0.13.0 (M3) — ① 같은 알림(tag) 중복 발송 차단 (2분에 1회).
  const tagLimit = await hitRateLimit(SUPABASE_URL, key, `push:tag:${await sha256Short(tag)}`, PUSH_TAG_DEDUPE_SEC, 1)
  if (!tagLimit.allowed) return rateLimitedResponse(tagLimit, json)

  // ② 작성자·이벤트 종류 기준 — 20초 쿨다운 · 시간 12건 · 하루(KST 무관 24시간) 40건.
  if (author) {
    const authorCooldown = await hitRateLimit(SUPABASE_URL, key, `push:author:${author}:${eventKind}`, PUSH_AUTHOR_COOLDOWN_SEC, 1)
    if (!authorCooldown.allowed) return rateLimitedResponse(authorCooldown, json)
    const authorHour = await hitRateLimit(SUPABASE_URL, key, `push:author-hour:${author}`, 3600, PUSH_AUTHOR_HOUR_LIMIT)
    if (!authorHour.allowed) return rateLimitedResponse(authorHour, json)
    const authorDay = await hitRateLimit(SUPABASE_URL, key, `push:author-day:${author}`, 86400, PUSH_AUTHOR_DAY_LIMIT)
    if (!authorDay.allowed) return rateLimitedResponse(authorDay, json)
  }

  // ③ 전체 폭주 상한 — 발송원과 무관하게 분당 12건을 넘기면 429.
  const globalMinute = await hitRateLimit(SUPABASE_URL, key, 'push:global:minute', 60, PUSH_GLOBAL_MINUTE_LIMIT)
  if (!globalMinute.allowed) return rateLimitedResponse(globalMinute, json)

  const subsRes = await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?select=id,user_id,endpoint,p256dh,auth`, {
    headers: restHeaders(key),
  })
  const subs = subsRes.ok ? await subsRes.json() : []
  const targetIds = Array.isArray(payload.userIds)
    ? new Set(payload.userIds.map((id: unknown) => String(id)))
    : null

  const candidates = (subs ?? []).filter((sub: Record<string, unknown>) => {
    if (payload.excludeUserId && sub.user_id === payload.excludeUserId) return false
    if (targetIds && !targetIds.has(String(sub.user_id))) return false
    return true
  })

  // ④ 수신자별 하루 상한 — 같은 유저·기기가 하루 30건 넘게 받지 않는다.
  const blocked = new Set<string>()
  await Promise.all(
    candidates.map(async (sub: Record<string, unknown>) => {
      const uid = String(sub.user_id ?? '').trim()
      if (!uid) return
      const dayLimit = await hitRateLimit(SUPABASE_URL, key, `push:to:${uid}`, 86400, PUSH_PER_USER_DAY_LIMIT)
      if (!dayLimit.allowed) blocked.add(String(sub.id))
    }),
  )

  let sent = 0
  let skipped = 0
  for (const sub of candidates as Record<string, unknown>[]) {
    if (blocked.has(String(sub.id))) {
      skipped += 1
      continue
    }
    try {
      await webpush.sendNotification(
        { endpoint: String(sub.endpoint), keys: { p256dh: String(sub.p256dh), auth: String(sub.auth) } },
        JSON.stringify({ title, body, tag, url }),
      )
      sent++
    } catch (error) {
      if (error?.statusCode === 404 || error?.statusCode === 410) {
        await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(String(sub.id))}`, {
          method: 'DELETE',
          headers: restHeaders(key),
        })
      }
    }
  }
  return json({ sent, subs: (subs ?? []).length, skipped })
}

// v0.13.0 (M2) — CORS 오리진 화이트리스트 래퍼. pg_net(오리진 없음) 호출은 그대로 통과한다.
Deno.serve((req: Request) => serveWithCors(req, handleRequest))
