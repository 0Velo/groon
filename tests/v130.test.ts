/* Groon v0.13.0 — 보안 마무리 (M2 · M3 · M7 · anon RPC EXECUTE 회수)
 *
 *  · M2: Edge Function 공통 CORS 오리진 화이트리스트(동적 반사 + Vary: Origin) ·
 *        DB 기반 Rate Limit(edge_rate_limit_hit) · 429 + Retry-After
 *  · M3: 푸시 폭탄 방어 — notify_feed_push() 작성자별 쿨다운·시간/하루 상한 +
 *        send-push 중복(tag)·작성자·전체·수신자 상한
 *  · M7: point_wallets 공개 SELECT 축소(본인/운영자) · 공개 랭킹 뷰(최소 필드) · anon SELECT 회수
 *  · anon RPC EXECUTE 회수(로그인 필수 RPC 11종)
 *  · 버전: package.json 0.13.0 · sw.js 캐시 groon-v0.14.0 · test:v130 등록
 */
import { readdirSync, readFileSync } from 'node:fs'
import {
  ALLOWED_ORIGINS,
  clientIpHash,
  corsHeadersFor,
  hitRateLimit,
  isOriginAllowed,
  rateLimitedBody,
  rateLimitedResponse,
  serveWithCors,
} from '../supabase/functions/_shared/security.ts'

let failures = 0
let checks = 0

function check(name: string, condition: boolean, detail?: unknown): void {
  checks += 1
  if (condition) return
  failures += 1
  console.error(`  ✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail))
}

function eq(name: string, actual: unknown, expected: unknown): void {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected })
}

function read(path: string): string {
  return readFileSync(path, 'utf8')
}

function stripComments(src: string): string {
  return src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
}

/* ------------------------------------------------------------ 1. M2 CORS 화이트리스트 */

{
  check('허용 오리진 — Vercel', isOriginAllowed('https://groon-steel.vercel.app'))
  check('허용 오리진 — GitHub Pages', isOriginAllowed('https://0velo.github.io'))
  check('허용 오리진 — Capacitor iOS 셸', isOriginAllowed('capacitor://localhost'))
  check('허용 오리진 — 로컬 개발(localhost:5173)', isOriginAllowed('http://localhost:5173'))
  check('허용 오리진 — 로컬 개발(127.0.0.1:4173)', isOriginAllowed('http://127.0.0.1:4173'))
  check('차단 — 임의 오리진', !isOriginAllowed('https://evil.example'))
  check('차단 — 비슷한 도메인(접미사)', !isOriginAllowed('https://groon-steel.vercel.app.evil.com'))
  check('차단 — 하위 도메인 사칭', !isOriginAllowed('https://evil.groon-steel.vercel.app'))
  check('차단 — vercel 프리뷰 와일드카드 없음', !isOriginAllowed('https://groon-preview123.vercel.app'))
  check('차단 — http(비보안) 프로덕션 오리진', !isOriginAllowed('http://groon-steel.vercel.app'))
  check('차단 — 빈 오리진', !isOriginAllowed('') && !isOriginAllowed(null))
  check('와일드카드 없음 — ALLOWED_ORIGINS 에 * 미포함', !ALLOWED_ORIGINS.includes('*'))

  const allowedReq = new Request('https://fn.example/blofin-sync', {
    method: 'POST',
    headers: { origin: 'https://groon-steel.vercel.app' },
  })
  const headers = corsHeadersFor(allowedReq) as Record<string, string>
  eq('CORS — 허용 오리진 동적 반사', headers['Access-Control-Allow-Origin'], 'https://groon-steel.vercel.app')
  check('CORS — 허용 메서드에 OPTIONS 포함', String(headers['Access-Control-Allow-Methods'] ?? '').includes('OPTIONS'))

  const evilReq = new Request('https://fn.example/blofin-sync', {
    method: 'POST',
    headers: { origin: 'https://evil.example' },
  })
  eq('CORS — 미허용 오리진은 헤더 없음', Object.keys(corsHeadersFor(evilReq)).length, 0)

  const serverReq = new Request('https://fn.example/send-push', { method: 'POST' })
  eq('CORS — 오리진 없는 서버 간 호출은 CORS 헤더 없음', Object.keys(corsHeadersFor(serverReq)).length, 0)
}

/* ------------------------------------------------------------ 2. M2 serveWithCors 래퍼 */

async function corsWrapperTests(): Promise<void> {
  const okHandler = async () => Response.json({ ok: true })

  const r1 = await serveWithCors(
    new Request('https://fn.example/x', { method: 'POST', headers: { origin: 'https://0velo.github.io' } }),
    okHandler,
  )
  eq('래퍼 — 허용 오리진 응답에 ACAO 반사', r1.headers.get('access-control-allow-origin'), 'https://0velo.github.io')
  check('래퍼 — Vary: Origin', String(r1.headers.get('vary') ?? '').includes('Origin'))

  const r2 = await serveWithCors(
    new Request('https://fn.example/x', { method: 'POST', headers: { origin: 'https://evil.example' } }),
    okHandler,
  )
  eq('래퍼 — 미허용 오리진 403', r2.status, 403)
  eq('래퍼 — 미허용 오리진 ACAO 없음', r2.headers.get('access-control-allow-origin'), null)
  eq('래퍼 — 미허용 오리진 body', await r2.json(), { ok: false, error: 'origin_not_allowed' })

  const r3 = await serveWithCors(
    new Request('https://fn.example/x', { method: 'OPTIONS', headers: { origin: 'https://groon-steel.vercel.app' } }),
    okHandler,
  )
  eq('래퍼 — OPTIONS 204', r3.status, 204)
  eq('래퍼 — OPTIONS ACAO', r3.headers.get('access-control-allow-origin'), 'https://groon-steel.vercel.app')

  const r4 = await serveWithCors(
    new Request('https://fn.example/x', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }),
    okHandler,
  )
  eq('래퍼 — 미허용 오리진 OPTIONS 403', r4.status, 403)

  const r5 = await serveWithCors(new Request('https://fn.example/x', { method: 'POST' }), okHandler)
  eq('래퍼 — 오리진 없음(pg_net) 200 통과', r5.status, 200)
  eq('래퍼 — 오리진 없음 ACAO 없음', r5.headers.get('access-control-allow-origin'), null)

  const r6 = await serveWithCors(
    new Request('https://fn.example/x', { method: 'POST', headers: { origin: 'https://groon-steel.vercel.app' } }),
    async () => {
      throw new Error('boom')
    },
  )
  eq('래퍼 — 핸들러 예외는 500 + CORS 유지', [r6.status, r6.headers.get('access-control-allow-origin')], [500, 'https://groon-steel.vercel.app'])
}

/* ------------------------------------------------------------ 3. M2 DB Rate Limit 호출 */

async function rateLimitTests(): Promise<void> {
  const realFetch = globalThis.fetch
  try {
    let seen: { url: string; body: Record<string, unknown> } | null = null
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen = { url: String(input), body: JSON.parse(String(init?.body ?? '{}')) }
      return Response.json({ ok: true, allowed: false, retry_after: 42, limit: 5, remaining: 0 })
    }) as typeof fetch
    const blocked = await hitRateLimit('https://ref.supabase.co', 'service-key', 'u:1:sync', 60, 5)
    eq('레이트리밋 — RPC 경로', seen?.url, 'https://ref.supabase.co/rest/v1/rpc/edge_rate_limit_hit')
    eq('레이트리밋 — RPC 인자', seen?.body, { p_bucket: 'u:1:sync', p_window_seconds: 60, p_limit: 5 })
    eq('레이트리밋 — 차단 결과', [blocked.allowed, blocked.retryAfter, blocked.limit], [false, 42, 5])
    eq('레이트리밋 — 429 본문', rateLimitedBody(blocked), { ok: false, error: 'rate_limited', retry_after: 42, limit: 5 })

    let resp429: Response | null = null
    resp429 = rateLimitedResponse(blocked, (body, status, extra) =>
      Response.json(body, { status: status ?? 200, headers: extra ?? {} }),
    )
    eq('레이트리밋 — 429 상태', resp429.status, 429)
    eq('레이트리밋 — Retry-After 헤더', resp429.headers.get('retry-after'), '42')

    globalThis.fetch = (async () => Response.json({ ok: true, allowed: true, retry_after: 0, limit: 5, remaining: 4 })) as typeof fetch
    const allowed = await hitRateLimit('https://ref.supabase.co', 'service-key', 'u:1:sync', 60, 5)
    eq('레이트리밋 — 허용', [allowed.allowed, allowed.remaining], [true, 4])

    // fail-open: DB 호출 실패·forbidden 응답은 서비스 장애를 막기 위해 통과
    globalThis.fetch = (async () => {
      throw new Error('network down')
    }) as typeof fetch
    const failOpen = await hitRateLimit('https://ref.supabase.co', 'service-key', 'u:1:sync', 60, 5)
    eq('레이트리밋 — 네트워크 오류 fail-open', failOpen.allowed, true)

    globalThis.fetch = (async () => Response.json({ ok: false, error: 'forbidden' })) as typeof fetch
    const forbidden = await hitRateLimit('https://ref.supabase.co', 'service-key', 'u:1:sync', 60, 5)
    eq('레이트리밋 — RPC forbidden 도 fail-open(오설정으로 사용자 차단 방지)', forbidden.allowed, true)
  } finally {
    globalThis.fetch = realFetch
  }

  const h1 = await clientIpHash(new Request('https://fn.example/', { headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } }))
  const h2 = await clientIpHash(new Request('https://fn.example/', { headers: { 'x-forwarded-for': '203.0.113.9' } }))
  const h3 = await clientIpHash(new Request('https://fn.example/', { headers: { 'x-forwarded-for': '203.0.113.10' } }))
  check('IP 해시 — 24자 hex', /^[0-9a-f]{24}$/.test(h1))
  eq('IP 해시 — 같은 IP 같은 해시', h1, h2)
  check('IP 해시 — 다른 IP 다른 해시', h1 !== h3)
  check('IP 해시 — 원문 IP 미포함', !h1.includes('203.0.113.9'))
}

/* ------------------------------------------------------------ 4. Edge Functions 정적 점검 */

function edgeFunctionTests(): void {
  const fns = ['blofin-sync', 'blofin-oauth', 'blofin-affiliate', 'send-push']
  const sources: Record<string, string> = {}
  for (const fn of fns) sources[fn] = read(`supabase/functions/${fn}/index.ts`)

  for (const fn of fns) {
    const src = sources[fn]
    const code = stripComments(src)
    check(`${fn} — 공통 보안 모듈 import`, src.includes("from '../_shared/security.ts'"))
    check(`${fn} — serveWithCors 래퍼`, src.includes('serveWithCors(req, handleRequest)'))
    check(`${fn} — CORS * 제거`, !/Access-Control-Allow-Origin['"]?\s*:\s*['"]\*['"]/.test(code) && !src.includes('CORS_HEADERS'))
    check(`${fn} — DB Rate Limit 호출`, src.includes('hitRateLimit(') && src.includes('rateLimitedResponse('))
  }

  const sync = sources['blofin-sync']
  check('blofin-sync — IP 리밋 120/분', sync.includes('`ip:blofin-sync:${ipHash}`, 60, 120'))
  check('blofin-sync — sync 30/분 · connect 20/시간 · disconnect 20/시간 · share 12/분', sync.includes('blofin-sync:sync`, 60, 30') && sync.includes('blofin-sync:connect`, 3600, 20') && sync.includes('blofin-sync:disconnect`, 3600, 20') && sync.includes('blofin-sync:share`, 60, 12'))
  check('blofin-sync — 실체결 팔로워 푸시에 kind·author 싣음', sync.includes("kind: 'verified_trade'") && sync.includes('author,'))

  const oauth = sources['blofin-oauth']
  check('blofin-oauth — IP 리밋 120/분', oauth.includes('`ip:blofin-oauth:${ipHash}`, 60, 120'))
  check('blofin-oauth — start 10/시간 · callback 20/시간 · status 60/분', oauth.includes('blofin-oauth:start`, 3600, 10') && oauth.includes('blofin-oauth:callback`, 3600, 20') && oauth.includes('blofin-oauth:status`, 60, 60'))

  const aff = sources['blofin-affiliate']
  check('blofin-affiliate — IP 리밋 120/분', aff.includes('`ip:blofin-affiliate:${ipHash}`, 60, 120'))
  check('blofin-affiliate — verify_uid 5/시간 · summary/invitees 30/분', aff.includes('blofin-affiliate:verify`, 3600, 5') && aff.includes('blofin-affiliate:summary`, 60, 30') && aff.includes('blofin-affiliate:invitees`, 60, 30'))

  const push = sources['send-push']
  const pushCode = stripComments(push)
  check('send-push — service_role 키 상수시간 비교 유지', push.includes('timingSafeEqual') && push.includes('!timingSafeEqual(token, serviceKey)'))
  check('send-push — M5 재확인(jwtRole 없음)', !pushCode.includes('jwtRole'))
  check('send-push — tag 중복 차단(2분)', push.includes('push:tag:') && push.includes('PUSH_TAG_DEDUPE_SEC = 120'))
  check('send-push — 작성자·이벤트 쿨다운(20초)', push.includes('push:author:${author}:${eventKind}') && push.includes('PUSH_AUTHOR_COOLDOWN_SEC = 20'))
  check('send-push — 작성자 시간 12건 · 하루 40건', push.includes('PUSH_AUTHOR_HOUR_LIMIT = 12') && push.includes('PUSH_AUTHOR_DAY_LIMIT = 40') && push.includes('push:author-hour:') && push.includes('push:author-day:'))
  check('send-push — 전체 분당 12건', push.includes('PUSH_GLOBAL_MINUTE_LIMIT = 12') && push.includes("'push:global:minute', 60, PUSH_GLOBAL_MINUTE_LIMIT"))
  check('send-push — 수신자별 하루 30건', push.includes('PUSH_PER_USER_DAY_LIMIT = 30') && push.includes('push:to:${uid}'))
  check('send-push — 상한 초과 429 + Retry-After', push.includes('rateLimitedResponse(tagLimit, json)') && push.includes('rateLimitedResponse(globalMinute, json)'))

  const shared = read('supabase/functions/_shared/security.ts')
  check('공통 모듈 — 화이트리스트 오리진 4종', shared.includes("'https://groon-steel.vercel.app'") && shared.includes("'https://0velo.github.io'") && shared.includes("'capacitor://localhost'"))
  check('공통 모듈 — localhost 개발 오리진만 정규식 허용', shared.includes('LOCAL_DEV_ORIGIN') && shared.includes('http:\\/\\/(?:localhost|127\\.0\\.0\\.1)'))
  check('공통 모듈 — Vary: Origin', shared.includes('Vary') && shared.includes('Origin'))
}

/* ------------------------------------------------------------ 5. SQL v0.13.0 */

function sqlTests(): void {
  const v130 = read('supabase/v130_security_hardening.sql')
  const schema = read('supabase/schema.sql')

  // M2
  check('SQL M2 — edge_rate_limits 테이블 + RLS', v130.includes('create table if not exists public.edge_rate_limits') && v130.includes('alter table public.edge_rate_limits enable row level security'))
  check('SQL M2 — 테이블 권한 회수(public/anon/authenticated)', v130.includes('revoke all on table public.edge_rate_limits from public, anon, authenticated'))
  check('SQL M2 — edge_rate_limit_hit RPC', v130.includes('create or replace function public.edge_rate_limit_hit(') && v130.includes("'allowed', v_row.count <= v_limit") && v130.includes("'retry_after'"))
  check('SQL M2 — RPC service_role 전용', v130.includes("coalesce(auth.role(), '') <> 'service_role'") && v130.includes('revoke all on function public.edge_rate_limit_hit(text, integer, integer) from public, anon, authenticated') && v130.includes('grant execute on function public.edge_rate_limit_hit(text, integer, integer) to service_role'))
  check('SQL M2 — 원자적 upsert 카운터', v130.includes('insert into public.edge_rate_limits as rl') && v130.includes('on conflict (bucket) do update'))
  check('SQL M2 — 오래된 버킷 정리', v130.includes("delete from public.edge_rate_limits where updated_at < v_now - interval '1 day'"))

  // M3
  check('SQL M3 — feed_items author 인덱스', v130.includes('create index if not exists feed_items_author_created_idx'))
  check('SQL M3 — notify_feed_push 작성자 15초 쿨다운', /notify_feed_push\(\)[\s\S]*?interval '15 seconds'[\s\S]*?v_recent > 1/.test(v130))
  check('SQL M3 — 시간 12건 · 하루 40건 상한', v130.includes('v_hour > 12') && v130.includes('v_today > 40') && v130.includes("at time zone 'Asia/Seoul'"))
  check('SQL M3 — 실체결 전체 푸시 제외 유지', /notify_feed_push\(\)[\s\S]*?coalesce\(new\.is_verified_trade, false\)[\s\S]*?return new;/.test(v130))
  check('SQL M3 — send-push 호출에 tag·kind·author', v130.includes("'tag', 'feed-' || new.id::text") && v130.includes("'kind', new.kind") && v130.includes("'author', v_author"))
  check('SQL M3 — 트리거 재생성', v130.includes('drop trigger if exists feed_items_send_push on public.feed_items') && v130.includes('execute function public.notify_feed_push()'))

  // M7
  check('SQL M7 — point_wallets_select_public 제거', v130.includes('drop policy if exists "point_wallets_select_public" on public.point_wallets'))
  check('SQL M7 — 본인/운영자만 SELECT', /create policy "point_wallets_select_own"[\s\S]*?to authenticated[\s\S]*?discord_id = coalesce\(public\.current_discord_id\(\), ''\)[\s\S]*?or public\.is_operator\(\)/.test(v130))
  check('SQL M7 — anon SELECT 회수', v130.includes('revoke select on table public.point_wallets from anon'))
  check('SQL M7 — 랭킹 뷰 공개 최소 필드', /create or replace view public\.public_point_leaderboard[\s\S]*?row_number\(\)[\s\S]*?l\.username[\s\S]*?l\.points[\s\S]*?l\.is_member[\s\S]*?grant select on public\.public_point_leaderboard to anon, authenticated/.test(v130))
  const viewBody = v130.slice(v130.indexOf('create or replace view public.public_point_leaderboard'), v130.indexOf('grant select on public.public_point_leaderboard'))
  const viewSelect = viewBody.slice(0, viewBody.indexOf('from public.point_wallets'))
  check('SQL M7 — 랭킹 뷰 출력 컬럼에 discord_id·has_tag 없음', !viewSelect.includes('discord_id') && !viewSelect.includes('has_tag') && !viewBody.includes('l.discord_id'))

  // anon RPC EXECUTE 회수
  const revoked = [
    'public.set_trade_privacy(boolean)',
    'public.follow_signal(uuid)',
    'public.unfollow_signal(uuid)',
    'public.place_prediction_bet(uuid, text, integer)',
    'public.claim_daily_mission(text)',
    'public.request_sol_payout(text, integer)',
    'public.submit_uid_verification(text, text)',
    'public.review_uid_verification(text, boolean)',
    'public.save_exchange_connection(text, text, text, text)',
    'public.list_exchange_connections()',
    'public.disconnect_exchange_connection(text)',
  ]
  for (const sig of revoked) {
    check(`SQL anon 회수 — ${sig}`, v130.includes(`revoke execute on function ${sig} from public, anon;`))
    check(`SQL authenticated 부여 — ${sig}`, v130.includes(`grant execute on function ${sig} to authenticated, service_role;`))
  }
  check('SQL anon 회수 — 공개 RPC 는 유지(signal_follow_counts/recent_prediction_bets)', !v130.includes('revoke execute on function public.signal_follow_counts') && schema.includes('grant execute on function public.signal_follow_counts(uuid[]) to anon, authenticated'))
  check('SQL anon 회수 — RLS 헬퍼는 유지(current_discord_id/current_nickname/is_operator)', !v130.includes('revoke execute on function public.current_'))

  // schema.sql 병합
  check('schema.sql — v0.13.0 병합', schema.includes('v0.13.0 — 보안 마무리') && schema.includes('edge_rate_limit_hit') && schema.includes('public_point_leaderboard'))
  check('schema.sql — M3 notify_feed_push 병합', /notify_feed_push\(\)[\s\S]*?v_today > 40/.test(schema))
  check('schema.sql — M7 point_wallets_select_own 병합', schema.includes('create policy "point_wallets_select_own"'))
  check('schema.sql — anon 회수 병합', schema.includes('revoke execute on function public.set_trade_privacy(boolean) from public, anon;'))
}

/* ------------------------------------------------------------ 6. 클라이언트 point_wallets 읽기 점검 */

function clientTests(): void {
  const api = read('src/lib/predictions/api.ts')
  check('클라이언트 — 내 지갑은 본인 discord_id 행만 조회', api.includes("supabase.from('point_wallets').select('*').eq('discord_id', discordId).maybeSingle()"))

  // src 전체에서 point_wallets 를 직접 읽는 곳은 이 한 곳뿐이어야 한다(타인 지갑 전체 조회 없음).
  const hits: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(p)
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        const src = read(p)
        if (src.includes(".from('point_wallets')") || src.includes('.from("point_wallets")')) hits.push(p)
      }
    }
  }
  walk('src')
  eq('클라이언트 — point_wallets 직접 조회는 predictions/api.ts 한 곳', hits, ['src/lib/predictions/api.ts'])
  check('클라이언트 — 지갑 화면·랭킹은 public_profiles(is_member) 사용', read('src/components/RankingSheet.tsx').includes('useProfiles') && read('src/lib/avatarRemote.ts').includes(".from('public_profiles')"))
}

/* ------------------------------------------------------------ 7. 버전 · 스크립트 */

function versionTests(): void {
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.19.2', pkg.version, '0.19.2')
  check('test 스크립트에 test:v130 포함', pkg.scripts.test.includes('test:v130'))
  check('test:v130 — tests/v130.test.ts', pkg.scripts['test:v130']?.includes('tests/v130.test.ts') ?? false)
  check('sw.js — 캐시 groon-v0.19.2', read('public/sw.js').includes("const CACHE = 'groon-v0.19.2'"))
}

async function main(): Promise<void> {
  await corsWrapperTests()
  await rateLimitTests()
  edgeFunctionTests()
  sqlTests()
  clientTests()
  versionTests()

  if (failures > 0) {
    console.error(`\n${failures} of ${checks} checks failed`)
    process.exit(1)
  }
  console.log(`v130: ${checks} checks passed`)
}

void main()
