// Groon v0.13.0 — Edge Functions 공통 보안 모듈 (M2)
//
//  · CORS — 허용 오리진 화이트리스트만 동적 반사(ACAO + Vary: Origin). `*` 금지.
//    허용: 프로덕션 Vercel · GitHub Pages · Capacitor iOS 셸 · 로컬 개발(localhost/127.0.0.1).
//    오리진 헤더가 없는 서버 간 호출(pg_net 등)은 CORS 헤더 없이 통과시킨다.
//  · Rate Limit — DB(public.edge_rate_limits + public.edge_rate_limit_hit RPC) 기반.
//    Edge Function 콜드 스타트·인스턴스 교체에도 카운트가 유지된다.
//    한도 초과 시 호출부가 429 + Retry-After 를 돌려준다.
//  · IP 는 원문을 저장하지 않고 SHA-256 해시 앞 12바이트만 버킷 키로 쓴다.
// No npm imports — Deno runtime.

export const ALLOWED_ORIGINS: readonly string[] = [
  'https://groon-steel.vercel.app',
  'https://0velo.github.io',
  // Capacitor iOS WKWebView 셸 (capacitor.config.ts — server 미지정 기본 오리진)
  'capacitor://localhost',
  'https://localhost',
]

// 로컬 개발 서버(http://localhost:5173 · http://127.0.0.1:4173 …)
const LOCAL_DEV_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/

export function isOriginAllowed(origin: string | null | undefined): boolean {
  const value = String(origin ?? '').trim()
  if (!value) return false
  if (ALLOWED_ORIGINS.includes(value)) return true
  return LOCAL_DEV_ORIGIN.test(value)
}

/** 허용 오리진일 때만 CORS 응답 헤더를 돌려준다(오리진 헤더 없음·미허용 → {}). */
export function corsHeadersFor(req: Request): Record<string, string> {
  const origin = String(req.headers.get('origin') ?? '').trim()
  if (!origin || !isOriginAllowed(origin)) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '600',
  }
}

/** 미허용 오리진의 브라우저 요청 — CORS 헤더 없이 403. */
export function originBlockedResponse(): Response {
  return new Response(JSON.stringify({ ok: false, error: 'origin_not_allowed' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json', Vary: 'Origin' },
  })
}

/** OPTIONS 프리플라이트 — 허용 오리진이면 204 + CORS 헤더. */
export function preflightResponse(req: Request): Response {
  return new Response(null, { status: 204, headers: { ...corsHeadersFor(req), Vary: 'Origin' } })
}

/** 핸들러가 만든 Response 에 요청별 CORS 헤더와 Vary: Origin 을 덧붙인다. */
export function withCors(req: Request, res: Response): Response {
  const headers = new Headers(res.headers)
  const cors = corsHeadersFor(req)
  for (const [key, value] of Object.entries(cors)) headers.set(key, value)
  const vary = headers.get('Vary')
  if (!vary) headers.set('Vary', 'Origin')
  else if (!/(^|,\s*)origin\s*(,|$)/i.test(vary)) headers.set('Vary', `${vary}, Origin`)
  return new Response(res.body, { status: res.status, headers })
}

/**
 * 요청 하나를 처리하는 공통 래퍼.
 *  · 미허용 Origin → 403 (CORS 헤더 없음)
 *  · OPTIONS → 204 (허용 오리진만 CORS 헤더)
 *  · 그 밖에는 handle(req) 실행 후 CORS 헤더를 덧붙인다.
 */
export async function serveWithCors(
  req: Request,
  handle: (req: Request) => Promise<Response>,
): Promise<Response> {
  const origin = String(req.headers.get('origin') ?? '').trim()
  if (origin && !isOriginAllowed(origin)) return originBlockedResponse()
  if (req.method === 'OPTIONS') return preflightResponse(req)
  let res: Response
  try {
    res = await handle(req)
  } catch {
    res = Response.json({ ok: false, error: 'server_error' }, { status: 500 })
  }
  return withCors(req, res)
}

/* ------------------------------------------------------------------ */
/* DB 기반 Rate Limit                                                  */
/* ------------------------------------------------------------------ */

export interface RateLimitResult {
  allowed: boolean
  retryAfter: number
  limit: number
  remaining: number
}

/**
 * public.edge_rate_limit_hit(p_bucket, p_window_seconds, p_limit) 호출.
 * DB 가 잠시 응답하지 못하면(배포 직후 등) 서비스 장애를 막기 위해 통과(fail-open)로 둔다.
 * 한도 초과는 RPC 가 명시적으로 { ok:true, allowed:false } 로 돌려준 경우에만 적용한다.
 */
export async function hitRateLimit(
  supabaseUrl: string,
  serviceKey: string,
  bucket: string,
  windowSeconds: number,
  limit: number,
): Promise<RateLimitResult> {
  const pass: RateLimitResult = { allowed: true, retryAfter: 0, limit, remaining: limit }
  if (!supabaseUrl || !serviceKey || !bucket) return pass
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/edge_rate_limit_hit`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_bucket: bucket, p_window_seconds: windowSeconds, p_limit: limit }),
    })
    if (!res.ok) return pass
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || body.ok !== true) return pass
    return {
      allowed: body.allowed !== false,
      retryAfter: Math.max(1, Math.ceil(Number(body.retry_after) || 1)),
      limit: Number(body.limit) || limit,
      remaining: Math.max(0, Number(body.remaining) || 0),
    }
  } catch {
    return pass
  }
}

/** 호출자 IP 원문을 저장하지 않도록 SHA-256 해시 앞 12바이트(24 hex)만 돌려준다. */
export async function clientIpHash(req: Request): Promise<string> {
  const forwarded = String(req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim()
  const raw = forwarded || String(req.headers.get('cf-connecting-ip') ?? '').trim() || String(req.headers.get('x-real-ip') ?? '').trim()
  if (!raw) return 'unknown'
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`groon-rl-v1:${raw}`)))
  let hex = ''
  for (let i = 0; i < 12; i += 1) hex += digest[i].toString(16).padStart(2, '0')
  return hex
}

/** 한도 초과 시 응답 본문(429) — 호출부가 Retry-After 헤더와 함께 돌려준다. */
export function rateLimitedBody(result: RateLimitResult): Record<string, unknown> {
  return {
    ok: false,
    error: 'rate_limited',
    retry_after: result.retryAfter,
    limit: result.limit,
  }
}

/** 429 응답 — Retry-After 헤더 포함. */
export function rateLimitedResponse(
  result: RateLimitResult,
  json: (body: unknown, status?: number, extraHeaders?: Record<string, string>) => Response,
): Response {
  return json(rateLimitedBody(result), 429, { 'Retry-After': String(result.retryAfter) })
}
