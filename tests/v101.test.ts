/* Groon v0.10.1 신규 기능 단위 테스트 — `npm run test:v101`
 *
 *  · BloFin Read-Only API: 서명(hex→Base64) · 헤더 · WS 로그인 · 체결 경로 · 체결 정규화
 *  · 실체결 타점 배지 조건(`실체결 · BloFin`) — 수동 타점에는 절대 붙지 않음
 *  · 멀티 거래소 미션 설정 — AlphaX 라이브 · BloFin 빈 슬롯은 숨김, 값 채우면 라이브
 *  · 연동 상태 모델 — 마스킹 라벨 · 상태 라벨(미연동/연동됨/해제) · 마지막 동기화 문구
 *  · supabase/v101_blofin_exchange.sql 핵심 객체 존재 확인
 */
import { readFileSync } from 'node:fs'
import type { SignalItem } from '../src/lib/types'
import { rowToItem, type FeedRow } from '../src/hooks/feed/rows'
import {
  BLOFIN_DISPLAY_NAME,
  BLOFIN_ENDPOINTS,
  BLOFIN_REST_BASE,
  BLOFIN_WS_CHANNELS,
  BLOFIN_WS_LOGIN_PATH,
  BLOFIN_WS_PRIVATE,
  bloFinAuthHeaders,
  bloFinFillsPath,
  bloFinPrehash,
  bloFinSubscribePayload,
  bloFinToGroonInstId,
  bloFinWsLoginPayload,
  fetchBloFinFills,
  groonToBloFinInstId,
  normalizeBloFinFill,
  normalizeBloFinFills,
  signBloFinPayload,
  toGroonVerifiedSignal,
  type BloFinFill,
} from '../src/lib/exchanges/blofin'
import { verifiedBadgeOf } from '../src/lib/exchanges/verified'
import {
  CONNECTION_STATUS_LABEL,
  connectionStateOf,
  connectionStatusLabel,
  formatSyncTime,
  lastSyncLabelOf,
  maskApiKey,
  parseExchangeConnection,
  parseExchangeConnections,
  validateBloFinCredentials,
  type ExchangeConnection,
} from '../src/lib/exchanges/blofinConnection'
import {
  ALPHAX,
  BLOFIN,
  EXCHANGES,
  EXCHANGE_MAP,
  EXCHANGE_MISSION_STEPS,
  EXCHANGE_MISSION_SUMMARY,
  isExchangeLive,
  liveExchanges,
  missionStepsFor,
  missionSummaryFor,
} from '../src/lib/exchangeMission'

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

/* ------------------------------------------------------------ 1. BloFin 서명 · 엔드포인트 */

eq('REST 베이스', BLOFIN_REST_BASE, 'https://openapi.blofin.com')
eq('사설 WS 주소', BLOFIN_WS_PRIVATE, 'wss://openapi.blofin.com/ws/private')
eq('체결 내역 엔드포인트', BLOFIN_ENDPOINTS.fills, '/api/v1/trade/fills-history')
eq('포지션 엔드포인트', BLOFIN_ENDPOINTS.positions, '/api/v1/account/positions')
eq('잔고 엔드포인트', BLOFIN_ENDPOINTS.balance, '/api/v1/account/balance')
eq('WS 로그인 path', BLOFIN_WS_LOGIN_PATH, '/users/self/verify')
eq('WS 채널 이름', Object.values(BLOFIN_WS_CHANNELS), ['positions', 'orders', 'account'])

{
  const prehash = bloFinPrehash({
    requestPath: '/api/v1/trade/fills-history?limit=20',
    method: 'get',
    timestamp: '1700000000000',
    nonce: 'nonce-1234',
  })
  eq('prehash 조립 (path+METHOD+ts+nonce)', prehash, '/api/v1/trade/fills-history?limit=20GET1700000000000nonce-1234')

  // 공식 문서: HMAC-SHA256 → hex 문자열 → 그 hex ASCII 를 Base64.
  const expected = 'Y2VhMTVkNjkxODY0MDE1NzMwOWNhYzgxNjBlMzNjMmUwY2YwNzBkNTQ0NTQwMDFkMDQxNjA5YjQwMmMzZGEzZQ=='
  const sign = await signBloFinPayload('test-secret-key', prehash)
  eq('REST 서명 값 (hex→Base64)', sign, expected)

  const headers = await bloFinAuthHeaders({
    apiKey: 'api-key-1234',
    secretKey: 'test-secret-key',
    passphrase: 'pass-1',
    method: 'GET',
    requestPath: '/api/v1/trade/fills-history?limit=20',
    timestamp: 1700000000000,
    nonce: 'nonce-1234',
  })
  eq('헤더 ACCESS-KEY', headers['ACCESS-KEY'], 'api-key-1234')
  eq('헤더 ACCESS-SIGN', headers['ACCESS-SIGN'], expected)
  eq('헤더 ACCESS-TIMESTAMP', headers['ACCESS-TIMESTAMP'], '1700000000000')
  eq('헤더 ACCESS-NONCE', headers['ACCESS-NONCE'], 'nonce-1234')
  eq('헤더 ACCESS-PASSPHRASE', headers['ACCESS-PASSPHRASE'], 'pass-1')
  check('GET 헤더엔 Content-Type 없음', headers['Content-Type'] === undefined)

  const postHeaders = await bloFinAuthHeaders({
    apiKey: 'api-key-1234',
    secretKey: 'test-secret-key',
    passphrase: 'pass-1',
    method: 'POST',
    requestPath: '/api/v1/trade/order',
    body: '{"instId":"BTC-USDT"}',
    timestamp: 1700000000000,
    nonce: 'nonce-post',
  })
  eq('POST 헤더 Content-Type', postHeaders['Content-Type'], 'application/json')
  check('POST 서명이 GET 과 다름', postHeaders['ACCESS-SIGN'] !== expected)

  const ws = await bloFinWsLoginPayload({
    apiKey: 'api-key-1234',
    secretKey: 'test-secret-key',
    passphrase: 'pass-1',
    timestamp: 1700000000000,
    nonce: 'nonce-ws-1',
  })
  eq('WS 로그인 op', ws.op, 'login')
  eq('WS 로그인 path 고정 서명', ws.args[0].sign, 'Y2RiYmNiMThjZWNhYzdkOTkzNzlkYzljYjAyMjZiZmQ0YWEyNTNlYTk3OTk5OTNlNmEyOWUzZGZmOWM5NWJhOQ==')
  eq('WS 로그인 인자', [ws.args[0].timestamp, ws.args[0].nonce, ws.args[0].apiKey], ['1700000000000', 'nonce-ws-1', 'api-key-1234'])

  eq('WS 구독 프레임', bloFinSubscribePayload(), {
    op: 'subscribe',
    args: [{ channel: 'positions' }, { channel: 'orders' }, { channel: 'account' }],
  })
}

{
  eq('체결 경로 — 기본', bloFinFillsPath(), '/api/v1/trade/fills-history')
  eq('체결 경로 — instId·limit', bloFinFillsPath({ instId: 'BTC-USDT', limit: 20 }), '/api/v1/trade/fills-history?instId=BTC-USDT&limit=20')
  eq('체결 경로 — limit 상한 100', bloFinFillsPath({ limit: 999 }), '/api/v1/trade/fills-history?limit=100')
  eq('체결 경로 — before/after 동시엔 after 만', bloFinFillsPath({ after: '2', before: '1' }), '/api/v1/trade/fills-history?after=2')
}

{
  let seenUrl = ''
  let seenHeaders: Record<string, string> = {}
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    seenUrl = url
    seenHeaders = (init?.headers ?? {}) as Record<string, string>
    return new Response(JSON.stringify({ code: '0', msg: 'success', data: [{ instId: 'BTC-USDT' }] }), { status: 200 })
  }) as unknown as typeof fetch
  const fills = await fetchBloFinFills(
    { apiKey: 'api-key-1234', secretKey: 'test-secret-key', passphrase: 'pass-1' },
    { instId: 'BTC-USDT', limit: 5 },
    { fetchImpl: fakeFetch, timestamp: 1700000000000, nonce: 'nonce-fetch' },
  )
  eq('체결 조회 URL', seenUrl, 'https://openapi.blofin.com/api/v1/trade/fills-history?instId=BTC-USDT&limit=5')
  eq('체결 조회 서명 헤더', [seenHeaders['ACCESS-KEY'], seenHeaders['ACCESS-NONCE']], ['api-key-1234', 'nonce-fetch'])
  eq('체결 조회 응답 파싱', fills.length, 1)

  let fail = ''
  try {
    await fetchBloFinFills(
      { apiKey: 'api-key-1234', secretKey: 'test-secret-key', passphrase: 'pass-1' },
      {},
      {
        fetchImpl: (async () => new Response(JSON.stringify({ code: '152405', msg: 'timestamp expired', data: null }), { status: 200 })) as unknown as typeof fetch,
        timestamp: 1,
        nonce: 'n',
      },
    )
  } catch (error) {
    fail = String((error as Error).message)
  }
  check('BloFin 에러 코드는 예외로', fail.includes('152405'), fail)
}

/* ------------------------------------------------------------ 2. 체결 정규화 → Groon 타점 */

const longFill: BloFinFill = {
  instId: 'BTC-USDT',
  tradeId: '7772187',
  orderId: '28697026',
  fillPrice: '92000.500000000000000000',
  fillSize: '0.100000000000000000',
  fillPnl: '0.000000000000000000',
  positionSide: 'long',
  side: 'buy',
  fee: '-0.0123',
  ts: '1700000000000',
  leverage: '10',
}

{
  eq('instrument id 변환', bloFinToGroonInstId('BTC-USDT'), 'BTC-USDT-SWAP')
  eq('instrument id 변환 — 이미 SWAP', bloFinToGroonInstId('ETH-USDT-SWAP'), 'ETH-USDT-SWAP')
  eq('instrument id 역변환', groonToBloFinInstId('SOL-USDT-SWAP'), 'SOL-USDT')

  const n = normalizeBloFinFill(longFill)
  check('정규화 — 유효', n !== null)
  if (n) {
    eq('정규화 — 거래소', [n.exchange, n.verifiedExchange, n.isVerifiedTrade], ['blofin', 'blofin', true])
    eq('정규화 — 종목', [n.instId, n.rawInstId], ['BTC-USDT-SWAP', 'BTC-USDT'])
    eq('정규화 — 방향·진입가·수량', [n.side, n.entry, n.size], ['long', 92000.5, 0.1])
    eq('정규화 — 레버리지·수수료', [n.leverage, n.fee], [10, 0.0123])
    eq('정규화 — 시각', [n.filledAt, n.createdAt], [1700000000000, 1700000000000])
    check('정규화 — 메모에 실체결 표시', n.note.includes('BloFin 실체결') && n.note.includes('BTC-USDT') && n.note.length <= 60, n.note)
  }

  const netSell = normalizeBloFinFill({ ...longFill, positionSide: 'net', side: 'sell', leverage: undefined as unknown as string })
  eq('정규화 — net + sell → 숏', [netSell?.side, netSell?.leverage], ['short', null])

  const hedgeShort = normalizeBloFinFill({ ...longFill, positionSide: 'short', side: 'sell' })
  eq('정규화 — 헤지 숏', hedgeShort?.side, 'short')

  const seconds = normalizeBloFinFill({ ...longFill, ts: '1700000000' })
  eq('정규화 — 초 단위 ts 는 ms 로', seconds?.filledAt, 1700000000000)

  eq('정규화 — 가격 0 은 무효', normalizeBloFinFill({ ...longFill, fillPrice: '0' }), null)
  eq('정규화 — 모르는 side 는 무효', normalizeBloFinFill({ ...longFill, positionSide: 'net', side: 'hold' }), null)
  eq('정규화 — ts 없음은 무효', normalizeBloFinFill({ ...longFill, ts: '' }), null)
  eq('정규화 — tradeId 없음은 무효', normalizeBloFinFill({ ...longFill, tradeId: '' }), null)

  eq('정규화 목록 — 불량 항목 제외', normalizeBloFinFills([longFill, { ...longFill, tradeId: '', fillPrice: 'oops' }]).length, 1)
  eq('정규화 목록 — 배열 아님', normalizeBloFinFills(null), [])

  if (n) {
    const draft = toGroonVerifiedSignal(n, { tp: 95000, sl: 90000 })
    check('타점 초안 — 유효', draft !== null)
    eq('타점 초안 — 필드', draft ? [draft.instId, draft.side, draft.entry, draft.tp, draft.sl, draft.leverage, draft.verifiedExchange, draft.isVerifiedTrade, draft.exchangeFillId] : null, [
      'BTC-USDT-SWAP', 'long', 92000.5, 95000, 90000, 10, 'blofin', true, '7772187',
    ])
    eq('타점 초안 — 롱 목표가 역방향 무효', toGroonVerifiedSignal(n, { tp: 90000, sl: 91000 }), null)
    eq('타점 초안 — 손절가 역방향 무효', toGroonVerifiedSignal(n, { tp: 95000, sl: 93000 }), null)
    const clamped = toGroonVerifiedSignal(n, { tp: 95000, sl: 90000, leverage: 999, note: '내 메모' })
    eq('타점 초안 — 레버리지 100 상한·메모', [clamped?.leverage, clamped?.note], [100, '내 메모'])
  }
}

/* ------------------------------------------------------------ 3. 실체결 배지 조건 */

{
  eq('BloFin 표시 이름', BLOFIN_DISPLAY_NAME, 'BloFin')
  eq('수동 타점 — 배지 없음', verifiedBadgeOf({ isVerifiedTrade: false, verifiedExchange: null }), null)
  eq('수동 타점 — 플래그 자체가 없음', verifiedBadgeOf({}), null)
  eq('거래소 없는 verified 는 배지 없음', verifiedBadgeOf({ isVerifiedTrade: true, verifiedExchange: null }), null)
  eq('모르는 거래소는 배지 없음', verifiedBadgeOf({ isVerifiedTrade: true, verifiedExchange: 'fakeex' }), null)
  eq('실체결 BloFin 배지', verifiedBadgeOf({ isVerifiedTrade: true, verifiedExchange: 'blofin' }), {
    exchange: 'blofin',
    label: '실체결 · BloFin',
  })
  eq('대문자 거래소도 정규화', verifiedBadgeOf({ isVerifiedTrade: true, verifiedExchange: 'BloFin' })?.label, '실체결 · BloFin')
}

{
  const base: FeedRow = {
    id: 's-1',
    kind: 'signal',
    author: '준성',
    text: null,
    inst_id: 'BTC-USDT-SWAP',
    side: 'long',
    entry: '92000',
    tp: '95000',
    sl: '90000',
    leverage: 10,
    note: '수동 타점',
    image_url: null,
    author_avatar: null,
    status: 'open',
    created_at: '2026-12-21T09:00:00.000Z',
  }
  const manual = rowToItem(base) as SignalItem
  eq('row 매핑 — 수동 타점엔 실체결 필드 없음', [manual.isVerifiedTrade, manual.verifiedExchange, verifiedBadgeOf(manual)], [undefined, undefined, null])

  const verified = rowToItem({ ...base, is_verified_trade: true, verified_exchange: 'blofin', exchange_fill_id: '7772187' }) as SignalItem
  eq('row 매핑 — 실체결 메타', [verified.isVerifiedTrade, verified.verifiedExchange, verified.exchangeFillId, verifiedBadgeOf(verified)?.label], [
    true, 'blofin', '7772187', '실체결 · BloFin',
  ])

  const spoofed = rowToItem({ ...base, is_verified_trade: true, verified_exchange: null }) as SignalItem
  eq('row 매핑 — 거래소 없는 true 는 무시', [spoofed.isVerifiedTrade, spoofed.verifiedExchange, verifiedBadgeOf(spoofed)], [undefined, undefined, null])
}

/* ------------------------------------------------------------ 4. 멀티 거래소 미션 */

{
  eq('거래소 목록 순서', EXCHANGES.map((exchange) => exchange.id), ['alphax', 'blofin'])
  eq('거래소 맵', [EXCHANGE_MAP.alphax.name, EXCHANGE_MAP.blofin.name], ['알파엑스', 'BloFin'])
  eq('라이브 거래소 — 현재 AlphaX 만', liveExchanges().map((exchange) => exchange.id), ['alphax'])
  eq('AlphaX 설정 유지', [ALPHAX.code, ALPHAX.payoutPct, ALPHAX.points, isExchangeLive(ALPHAX)], ['A97KvA', 25, 30_000, true])

  eq('BloFin 슬롯 — UID·커미션·승인 상태', [BLOFIN.uid, BLOFIN.affiliatePct, BLOFIN.affiliateStatus], ['61143752015', 70, 'approved'])
  eq('BloFin 슬롯 — 아직 빈 코드/링크/페이백', [BLOFIN.code, BLOFIN.signupUrl, BLOFIN.payoutPct, isExchangeLive(BLOFIN)], ['', '', null, false])

  const filled = { ...BLOFIN, code: 'BLO123', signupUrl: 'https://blofin.com/register?code=BLO123', payoutPct: 10 }
  eq('BloFin — 세 값 채우면 라이브', isExchangeLive(filled), true)
  eq('라이브 목록 — 채우면 병행 노출', liveExchanges([...EXCHANGES.slice(0, 1), filled]).map((exchange) => exchange.id), ['alphax', 'blofin'])
  eq('라이브 아님 — 링크가 http', isExchangeLive({ ...filled, signupUrl: 'http://blofin.com/x' }), false)
  eq('라이브 아님 — 링크 빈 값', isExchangeLive({ ...filled, signupUrl: '' }), false)
  eq('라이브 아님 — 페이백 0', isExchangeLive({ ...filled, payoutPct: 0 }), false)
  eq('라이브 아님 — 페이백 100 초과', isExchangeLive({ ...filled, payoutPct: 120 }), false)
  eq('라이브 아님 — 코드 빈 값', isExchangeLive({ ...filled, code: '   ' }), false)

  const steps = missionStepsFor(filled)
  eq('BloFin 단계 4개', steps.map((step) => step.id), ['signup', 'deposit', 'trade', 'verify'])
  eq('BloFin 가입 단계 문구', [steps[0].title, steps[0].body.includes('BLO123')], ['BloFin 가입', true])
  eq('AlphaX 단계는 기존 상수와 동일', EXCHANGE_MISSION_STEPS, missionStepsFor(ALPHAX))
  eq('AlphaX 요약 유지', EXCHANGE_MISSION_SUMMARY, missionSummaryFor(ALPHAX))
  check('요약에 코드·페이백 포함', EXCHANGE_MISSION_SUMMARY.includes('A97KvA') && EXCHANGE_MISSION_SUMMARY.includes('25%'))
}

/* ------------------------------------------------------------ 5. 연동 상태 모델 */

{
  eq('상태 라벨', CONNECTION_STATUS_LABEL, { unlinked: '미연동', connected: '연동됨', disconnected: '해제' })
  eq('마스킹 — 긴 키', maskApiKey('abcd1234efgh5678'), 'abcd••••••5678')
  eq('마스킹 — 짧은 키', maskApiKey('abcde'), 'ab••••de')
  eq('마스킹 — 빈 키', maskApiKey('   '), '')

  const connected: ExchangeConnection = {
    exchange: 'blofin',
    status: 'connected',
    keyLabel: 'abcd••••••5678',
    lastSyncAt: null,
    lastSyncStatus: 'pending',
    updatedAt: 1_700_000_000_000,
  }
  eq('상태 판정 — 없음', connectionStateOf(null), 'unlinked')
  eq('상태 판정 — 연결됨', connectionStateOf(connected), 'connected')
  eq('상태 판정 — 해제', connectionStateOf({ ...connected, status: 'disconnected', keyLabel: null }), 'disconnected')
  eq('상태 판정 — 에러는 미연동 표시', connectionStateOf({ ...connected, status: 'error' }), 'unlinked')
  eq('상태 문구', [connectionStatusLabel(null), connectionStatusLabel(connected), connectionStatusLabel({ ...connected, status: 'disconnected' })], [
    '미연동', '연동됨', '해제',
  ])

  eq('RPC 파싱 — camelCase', parseExchangeConnection({
    exchange: 'blofin', status: 'connected', keyLabel: 'abcd••••••5678', lastSyncAt: null, lastSyncStatus: 'pending', updatedAt: '2026-12-21T10:00:00.000Z',
  })?.keyLabel, 'abcd••••••5678')
  eq('RPC 파싱 — snake_case', parseExchangeConnection({
    exchange: 'blofin', status: 'disconnected', key_label: null, last_sync_status: null, updated_at: '2026-12-21T10:00:00.000Z',
  })?.status, 'disconnected')
  eq('RPC 파싱 — 배열 아님', parseExchangeConnections(null), [])
  eq('RPC 파싱 — 배열', parseExchangeConnections([{ exchange: 'blofin', status: 'connected' }, { nope: true }]).length, 1)

  eq('동기화 문구 — 미연동', lastSyncLabelOf(null), '마지막 동기화 · 아직 없음')
  eq('동기화 문구 — 연동 후 아직 없음', lastSyncLabelOf(connected), '마지막 동기화 · 아직 없음')
  check('동기화 문구 — 성공 시각', lastSyncLabelOf({ ...connected, lastSyncAt: Date.UTC(2026, 11, 21, 1, 5), lastSyncStatus: 'ok' }).startsWith('마지막 동기화 2026.'))
  check('동기화 문구 — 실패', lastSyncLabelOf({ ...connected, lastSyncStatus: 'error' }).includes('실패'))
  check('동기화 시각 포맷', formatSyncTime(Date.UTC(2026, 0, 2, 3, 4)).includes('.01.02') || formatSyncTime(Date.UTC(2026, 0, 2, 3, 4)).includes('.1.'), formatSyncTime(Date.UTC(2026, 0, 2, 3, 4)))

  eq('입력 검증 — 정상', validateBloFinCredentials({ apiKey: 'abcd1234', secretKey: 'secret1234', passphrase: 'pass' }).ok, true)
  eq('입력 검증 — API Key 짧음', validateBloFinCredentials({ apiKey: 'short', secretKey: 'secret1234', passphrase: 'pass' }).ok, false)
  eq('입력 검증 — API Key 공백', validateBloFinCredentials({ apiKey: 'abcd 1234', secretKey: 'secret1234', passphrase: 'pass' }).ok, false)
  eq('입력 검증 — Secret 짧음', validateBloFinCredentials({ apiKey: 'abcd1234', secretKey: 's', passphrase: 'pass' }).ok, false)
  eq('입력 검증 — Passphrase 빈 값', validateBloFinCredentials({ apiKey: 'abcd1234', secretKey: 'secret1234', passphrase: '' }).ok, false)
}

/* ------------------------------------------------------------ 6. v101 SQL 핵심 객체 */

{
  const sql = readFileSync('supabase/v101_blofin_exchange.sql', 'utf8')
  for (const keyword of [
    'exchange_connections',
    'verified_exchange',
    'is_verified_trade',
    'exchange_fill_id',
    'save_exchange_connection',
    'list_exchange_connections',
    'disconnect_exchange_connection',
    'guard_feed_verified_fields',
    "auth.role() is distinct from 'service_role'",
  ]) {
    check(`SQL 포함 — ${keyword}`, sql.includes(keyword))
  }
  check('SQL — 키 원문 컬럼 없음', !/\b(api_secret|secret_key|passphrase)\s+text/.test(sql))
}

if (failures > 0) {
  console.error(`\n${failures} of ${checks} checks failed`)
  process.exit(1)
}
console.log(`✓ ${checks} checks passed`)
