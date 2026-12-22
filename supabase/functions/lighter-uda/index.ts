// Groon v0.16.0 — Lighter 입금 주소(UDA · Fun.xyz 브리지) 프록시 (Edge Function · Edge only)
//
// Lighter 공식 문서(docs.lighter.xyz/developers/integration-guides/deposits-transfers-and-withdrawals, 2026-12-22 확인):
//   · 브리지 베이스  https://bridge.lighter.xyz
//   · 모든 요청에 `x-api-key` 헤더가 필요하다(빌더가 Discord #support 티켓으로 발급받는다).
//     → 이 키는 절대 클라이언트로 내려보내지 않는다. 브라우저는 이 함수만 부르고,
//       이 함수가 서버에서만 `LIGHTER_BRIDGE_API_KEY` 를 붙여 bridge.lighter.xyz 를 호출한다.
//   · POST /v1/uda  body { walletAddress, market: "perps"|"spot", asset: "USDC"|"ETH", accountIndex? }
//     응답 { depositAddr(EVM), solanaAddr, tronAddr, btcAddrSegwit, blocked, resolved }
//     · UDA 는 (wallet, market, asset) 조합마다 하나만 발급되고 재사용된다.
//     · 첫 입금이 Lighter 계정을 자동 생성한다(account_index 발급).
//     · blocked === true 이면 주소를 보여주지 않는다.
//   · 입금 최소 금액: 신규 $5 (Ethereum·EVM·Solana·Tron) · Bitcoin $10 / 기존 $3 (EVM·Solana) · Tron $5 · BTC $10
//   · 오류: 400 InvalidParameterError · 403 InsufficientPermissionError · 502 DependencyFailureError(재시도)
//
// 환경 비밀값(서버 전용): LIGHTER_BRIDGE_API_KEY  ←  supabase secrets set LIGHTER_BRIDGE_API_KEY=...
//   미설정이면 이 함수는 503 { ok:false, error:'bridge_key_missing' } 을 돌려주고,
//   앱은 "Lighter에서 입금하기" 공식 페이지로 안내한다.
//
// 보안: CORS 화이트리스트(_shared/security.ts) · IP 해시 레이트리밋 · EVM 주소 형식 검증.
//       로그인 여부와 무관하게 동작하지만 응답에는 남는 입금 주소만 담고 키·비밀은 절대 넣지 않는다.
// @ts-nocheck Deno runtime

import {
  serveWithCors,
  hitRateLimit,
  clientIpHash,
  rateLimitedResponse,
} from '../_shared/security.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const BRIDGE_BASE = 'https://bridge.lighter.xyz'
const EVM_ADDRESS = /^0x[a-fA-F0-9]{40}$/
const MARKETS = new Set(['perps', 'spot'])
const ASSETS = new Set(['USDC', 'ETH'])
const BRIDGE_TIMEOUT_MS = 12_000

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status })
}

function serviceKey(): string {
  return (Deno.env.get('PICKT_SERVICE_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim()
}

/** 서버 전용 브리지 키 — 응답·로그 어디에도 내보내지 않는다. */
function bridgeKey(): string {
  return (Deno.env.get('LIGHTER_BRIDGE_API_KEY') || '').trim()
}

function toStr(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** 공식 응답 → 안전한 부분집합(키 없음). blocked 는 주소를 비운다. */
function parseUda(raw: Record<string, unknown>): Record<string, unknown> {
  const blocked = raw.blocked === true
  const resolved = raw.resolved && typeof raw.resolved === 'object' ? (raw.resolved as Record<string, unknown>) : {}
  const addr = (value: unknown) => (blocked ? null : toStr(value))
  return {
    blocked,
    depositAddr: addr(raw.depositAddr),
    solanaAddr: addr(raw.solanaAddr),
    tronAddr: addr(raw.tronAddr),
    btcAddrSegwit: addr(raw.btcAddrSegwit),
    accountIndex: toStr(resolved.recipientAddr),
  }
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405)
  const service = serviceKey()
  if (!service) return json({ ok: false, error: 'server_config' }, 500)

  const ipHash = await clientIpHash(req)
  const ipLimit = await hitRateLimit(SUPABASE_URL, service, `ip:lighter-uda:${ipHash}`, 60, 12)
  if (!ipLimit.allowed) return rateLimitedResponse(ipLimit, json)

  let body: Record<string, unknown> = {}
  try {
    const parsed = await req.json()
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    body = {}
  }

  const walletAddress = toStr(body.walletAddress)
  if (!walletAddress || !EVM_ADDRESS.test(walletAddress)) {
    return json({ ok: false, error: 'bad_wallet_address' }, 400)
  }
  const market = toStr(body.market) ?? 'perps'
  if (!MARKETS.has(market)) return json({ ok: false, error: 'bad_market' }, 400)
  const asset = (toStr(body.asset) ?? 'USDC').toUpperCase()
  if (!ASSETS.has(asset)) return json({ ok: false, error: 'bad_asset' }, 400)

  const payload: Record<string, unknown> = { walletAddress, market, asset }
  const rawIndex = body.accountIndex
  if (rawIndex !== undefined && rawIndex !== null && rawIndex !== '') {
    const index = Number(rawIndex)
    if (!Number.isSafeInteger(index) || index <= 0) return json({ ok: false, error: 'bad_account_index' }, 400)
    payload.accountIndex = index
  }

  const key = bridgeKey()
  if (!key) return json({ ok: false, error: 'bridge_key_missing' }, 503)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), BRIDGE_TIMEOUT_MS)
  try {
    const upstream = await fetch(`${BRIDGE_BASE}/v1/uda`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    let data: Record<string, unknown> | null = null
    try {
      data = (await upstream.json()) as Record<string, unknown>
    } catch {
      data = null
    }
    if (!upstream.ok || !data) {
      if (upstream.status === 403) return json({ ok: false, error: 'bridge_forbidden' }, 502)
      if (upstream.status === 400) return json({ ok: false, error: 'bridge_bad_request' }, 400)
      return json({ ok: false, error: 'bridge_error', upstreamStatus: upstream.status }, 502)
    }
    return json({ ok: true, uda: parseUda(data) })
  } catch {
    return json({ ok: false, error: 'bridge_unreachable' }, 502)
  } finally {
    clearTimeout(timer)
  }
}

Deno.serve((req: Request) => serveWithCors(req, handleRequest))
