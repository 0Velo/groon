/* Groon v0.12.0 — BloFin OAuth 브로커 · 어필리에이트 자동 인증 · 어드민 내 실적 대시보드
 *
 *  · blofinOAuth: 승인 전 비활성/대기 안내 · authorize URL · callback 파싱 · 에러 문구
 *  · blofinAffiliate: UID 마스킹 · 금액/날짜 포맷 · basic/invitee 파싱 · 일별 커미션 합산 · KPI 요약
 *  · 80006 반영 대기(pending_affiliate) · 비운영자 403 forbidden · UI 이중 잠금(canOpenBloFinDashboard)
 *  · Edge Function(blofin-affiliate · blofin-oauth) · SQL(v120) · schema 병합 · UI · CSS · 버전
 */
import { readFileSync } from 'node:fs'
import {
  BLOFIN_OAUTH_BUTTON_LABEL,
  BLOFIN_OAUTH_PENDING_MESSAGE,
  bloFinOAuthErrorMessage,
  bloFinOAuthNote,
  bloFinOAuthRedirectError,
  buildBloFinAuthorizeUrl,
  isBloFinOAuthConfigured,
  parseBloFinOAuthCallback,
} from '../src/lib/exchanges/blofinOAuth'
import {
  AFFILIATE_MISSING_CODE,
  AFFILIATE_PENDING_MESSAGE,
  affiliateErrorMessage,
  affiliateErrorOf,
  aggregateDailyCommission,
  buildAffiliateDashboard,
  canOpenBloFinDashboard,
  dailyTrend,
  formatAffiliateAmount,
  formatAffiliateDate,
  formatAffiliateDay,
  formatAffiliateUsdt,
  maskAffiliateUid,
  parseAffiliateBasic,
  parseAffiliateInvitee,
  parseAffiliateInvitees,
  parseAffiliateSummaryResponse,
  pendingAffiliateDashboard,
  topAffiliateInvitees,
} from '../src/lib/exchanges/blofinAffiliate'
import { parseExchangeConnection } from '../src/lib/exchanges/blofinConnection'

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

/* ------------------------------------------------------------ 1. OAuth 브로커 어댑터 */

{
  eq('OAuth 버튼 라벨', BLOFIN_OAUTH_BUTTON_LABEL, '블로핀 1클릭 연결 (OAuth)')
  eq(
    'OAuth 승인 대기 문구',
    BLOFIN_OAUTH_PENDING_MESSAGE,
    'OAuth 브로커 승인 대기 중 — 지금은 Read-Only API 키로 바로 연동할 수 있어요',
  )
  eq('환경변수 없으면 OAuth 비활성', isBloFinOAuthConfigured(), false)
  eq('빈 문자열이면 비활성', isBloFinOAuthConfigured('   '), false)
  eq('CLIENT_ID 있으면 활성', isBloFinOAuthConfigured('groon_client_123'), true)
  eq('승인 전 안내 문구', bloFinOAuthNote(false), BLOFIN_OAUTH_PENDING_MESSAGE)
  check('승인 후 안내 문구 — 1클릭 승인', bloFinOAuthNote(true).includes('1클릭') && bloFinOAuthNote(true).includes('Read'))

  const url = new URL(
    buildBloFinAuthorizeUrl({
      clientId: 'groon_client_123',
      redirectUri: 'https://groon-steel.vercel.app/?oauth=blofin',
      state: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6',
    }),
  )
  eq('authorize URL 호스트·경로', `${url.origin}${url.pathname}`, 'https://blofin.com/oauth')
  eq('authorize — response_type=code', url.searchParams.get('response_type'), 'code')
  eq('authorize — client_id', url.searchParams.get('client_id'), 'groon_client_123')
  eq('authorize — redirect_uri', url.searchParams.get('redirect_uri'), 'https://groon-steel.vercel.app/?oauth=blofin')
  eq('authorize — scope(user:read create:apikey)', url.searchParams.get('scope'), 'user:read create:apikey')
  eq('authorize — state', url.searchParams.get('state'), 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6')
  eq('authorize — 기본 mode=login', url.searchParams.get('mode'), 'login')
  eq('authorize — referral_code 없음', url.searchParams.get('referral_code'), null)

  const registerUrl = new URL(
    buildBloFinAuthorizeUrl({
      clientId: 'c',
      state: 's',
      mode: 'register',
      referralCode: 'GROON70',
    }),
  )
  eq('authorize — mode=register', registerUrl.searchParams.get('mode'), 'register')
  eq('authorize — referral_code', registerUrl.searchParams.get('referral_code'), 'GROON70')

  const cb = parseBloFinOAuthCallback('?oauth=blofin&code=abc123&state=xyz9876543210123456')
  eq('callback 파싱 — code·state', [cb?.code, cb?.state], ['abc123', 'xyz9876543210123456'])
  const errCb = parseBloFinOAuthCallback('?oauth=blofin&error=invalid_client&error_description=Invalid%20client%20ID')
  eq('callback 파싱 — error', [errCb?.error, errCb?.errorDescription], ['invalid_client', 'Invalid client ID'])
  eq('callback 파싱 — 다른 쿼리는 null', parseBloFinOAuthCallback('?code=abc&state=xyz'), null)
  eq('callback 파싱 — oauth 표식 다름', parseBloFinOAuthCallback('?oauth=other&code=abc'), null)
  eq('callback 파싱 — 빈 쿼리', parseBloFinOAuthCallback(''), null)

  eq('리다이렉트 에러 — 취소', bloFinOAuthRedirectError('access_denied'), '블로핀 OAuth 승인을 취소했어요')
  check('리다이렉트 에러 — invalid_client', bloFinOAuthRedirectError('invalid_client').includes('클라이언트'))
  check('리다이렉트 에러 — 설명 우선', bloFinOAuthRedirectError('x', 'Something+went+wrong').includes('Something went wrong'))
  eq('OAuth 에러 문구 — OAUTH_PENDING', bloFinOAuthErrorMessage('OAUTH_PENDING'), BLOFIN_OAUTH_PENDING_MESSAGE)
  check('OAuth 에러 문구 — GUEST', bloFinOAuthErrorMessage('GUEST').includes('디스코드 로그인'))
  check('OAuth 에러 문구 — 만료', bloFinOAuthErrorMessage('STATE_EXPIRED').includes('다시'))
  check('OAuth 에러 문구 — 기본', bloFinOAuthErrorMessage('NETWORK').includes('다시 시도'))
}

/* ------------------------------------------------------------ 2. 어필리에이트 파싱 · 포맷 */

{
  eq('UID 마스킹 — 11자리', maskAffiliateUid('61143752015'), '6114••••2015')
  eq('UID 마스킹 — 짧음', maskAffiliateUid('12'), '••••')
  eq('UID 마스킹 — 빈 값', maskAffiliateUid(''), '—')
  eq('금액 포맷 — 천 단위', formatAffiliateAmount(1234.5), '1,234.50')
  eq('금액 포맷 — 0', formatAffiliateAmount(0), '0.00')
  eq('금액 포맷 — 정수 자리', formatAffiliateAmount(1234567, 0), '1,234,567')
  eq('USDT 포맷', formatAffiliateUsdt(3.2, 4), '3.2000 USDT')
  eq('날짜 포맷 — KST', formatAffiliateDate(1704067200000), '2024.01.01')
  eq('날짜 포맷 — UTC 전날 20시도 KST 다음 날', formatAffiliateDate(Date.UTC(2023, 11, 31, 20, 0, 0)), '2024.01.01')
  eq('날짜 포맷 — 없음', formatAffiliateDate(null), '—')
  eq('일자 라벨', formatAffiliateDay('2026-12-22'), '12.22')

  const basic = parseAffiliateBasic({
    commissionRate: '0.6',
    cashbackRate: '0.05',
    totalCommission: '12.3456',
    referralCode: 'GROON',
    referralLink: 'https://partner.blofin.com/d/groon',
    directInvitees: '3',
    subInvitees: '1',
    tradeInvitees: '2',
    updateTime: '1691049629676',
    totalTradingVolume: '3136.78',
    directCommission7d: '0.5',
    directCommission30d: '1.5',
    subCommission7d: '0',
    subCommission30d: '0.1',
    directInvitee7d: '1',
    directInvitee30d: '3',
    subInvitee7d: '0',
    subInvitee30d: '1',
  })
  eq('basic 파싱 — 숫자·문자', [basic.commissionRate, basic.totalCommission, basic.directInvitees, basic.referralCode], [0.6, 12.3456, 3, 'GROON'])
  eq('basic 파싱 — updateTime(ms)', basic.updateTime, 1691049629676)
  eq('basic 파싱 — 빈 값 0', parseAffiliateBasic({}).directInvitees, 0)

  const inv = parseAffiliateInvitee({
    id: 181,
    uid: '30285086315',
    registerTime: '1706861990475',
    totalTradingVolume: '3136.78',
    totalTradingFee: '0.4918',
    totalCommision: '0.1475',
    totalDeposit: '100',
    kycLevel: '1',
    referralCode: '7tdIua',
    tradeVol30Day: '3002.6547',
  })
  check('invitee 파싱', Boolean(inv))
  if (inv) {
    eq('invitee — uid·마스킹', [inv.uid, inv.uidMasked], ['30285086315', '3028••••6315'])
    eq('invitee — 금액', [inv.totalDeposit, inv.totalTradingVolume, inv.totalCommision, inv.tradeVol30Day], [100, 3136.78, 0.1475, 3002.6547])
    eq('invitee — 가입 시각', inv.registerTime, 1706861990475)
  }
  eq('invitee — uid 없으면 null', parseAffiliateInvitee({ id: 1 }), null)
  const sorted = parseAffiliateInvitees([
    { uid: '11111111', totalCommision: '0.1', totalTradingVolume: '10' },
    { uid: '22222222', totalCommision: '0.5', totalTradingVolume: '5' },
    { nope: true },
  ])
  eq('invitees — 커미션 내림차순', sorted.map((row) => row.uid), ['22222222', '11111111'])
}

/* ------------------------------------------------------------ 3. 일별 커미션 합산 · KPI */

{
  const rows = [
    { uid: '30292758476', commission: '0.032035434', commissionTime: '1716912000000', cashback: '0.288318906', fee: '3.2035434', kycLevel: '0', tradingVolume: '200' },
    // 같은 날(2024-05-29 KST) 다른 가입자
    { uid: '30292758477', commission: '0.1', commissionTime: '1716912000000', cashback: '0', fee: '1', tradingVolume: '50' },
    // 다음 날(2024-05-30 KST)
    { uid: '30292758476', commission: '0.25', commissionTime: '1716998400000', cashback: '0', fee: '2', tradingVolume: '300' },
    { uid: 'x', commission: '1', commissionTime: '', fee: '0', cashback: '0', tradingVolume: '0' },
  ]
  const daily = aggregateDailyCommission(rows)
  eq('일별 합산 — 날짜 2일(오름차순)', daily.map((d) => d.day), ['2024-05-29', '2024-05-30'])
  eq('일별 합산 — 5/29 커미션·수수료·거래량·인원', [daily[0].commission, daily[0].fee, daily[0].tradingVolume, daily[0].invitees], [0.132035434, 4.2035434, 250, 2])
  eq('일별 합산 — 5/30', [daily[1].commission, daily[1].invitees], [0.25, 1])
  eq('일별 합산 — 빈 배열', aggregateDailyCommission(null), [])

  const built = buildAffiliateDashboard(
    {
      directInvitees: '2',
      subInvitees: '1',
      tradeInvitees: '1',
      totalCommission: '0.3975',
      totalTradingVolume: '3636.78',
      referralCode: 'GROON',
    },
    [
      { uid: '30285086315', registerTime: '1706861990475', totalDeposit: '100', totalTradingVolume: '3136.78', totalCommision: '0.1475' },
      { uid: '30285086316', registerTime: '1706861990999', totalDeposit: '0', totalTradingVolume: '0', totalCommision: '0.25' },
    ],
    daily,
  )
  eq('요약 — 직접·하위·거래', [built.summary.directInvitees, built.summary.subInvitees, built.summary.tradeInvitees], [2, 1, 1])
  eq('요약 — 입금/거래 인원', [built.summary.depositInvitees, built.summary.tradeUsers], [1, 1])
  eq('요약 — 총 입금', built.summary.totalDeposit, 100)
  eq('요약 — 총 거래량(basic 우선)', built.summary.totalTradingVolume, 3636.78)
  eq('요약 — 누적 커미션', built.summary.totalCommission, 0.3975)
  eq('요약 — 초대자 목록은 커미션 순', built.invitees.map((i) => i.uid), ['30285086316', '30285086315'])
  eq('TOP 리스트 — limit', topAffiliateInvitees(built.invitees, 1).map((i) => i.uid), ['30285086316'])

  const trend = dailyTrend(daily, 14)
  eq('추이 — 일수', trend.length, 2)
  eq('추이 — 최대 막대 100%', Math.max(...trend.map((t) => t.barPct)), 100)
  check('추이 — 최소 막대 2% 이상', Math.min(...trend.map((t) => t.barPct)) >= 2)
  eq('추이 — 빈 배열', dailyTrend([]), [])
}

/* ------------------------------------------------------------ 4. 80006 대기 · 비운영자 403 · UI 잠금 */

{
  eq('상태 코드 80006', AFFILIATE_MISSING_CODE, '80006')
  eq('대기 문구', AFFILIATE_PENDING_MESSAGE, '블로핀 어필리에이트 세팅 반영 대기 중 · 반영 즉시 자동 집계됩니다')

  const pending = parseAffiliateSummaryResponse({
    ok: true,
    status: 'pending_affiliate',
    code: '80006',
    message: AFFILIATE_PENDING_MESSAGE,
    fetchedAt: '2026-12-22T01:00:00.000Z',
  })
  eq('80006 → pending_affiliate 상태', pending?.status, 'pending_affiliate')
  eq('80006 → 대기 문구 유지', pending?.message, AFFILIATE_PENDING_MESSAGE)
  eq('80006 → 가짜 숫자 0 (초대자·커미션)', [pending?.summary.directInvitees, pending?.summary.totalCommission, pending?.invitees.length], [0, 0, 0])
  eq('80006 → 일별 비어 있음', pending?.daily, [])
  eq('대기 데이터 기본', pendingAffiliateDashboard(0).status, 'pending_affiliate')

  const ready = parseAffiliateSummaryResponse({
    ok: true,
    status: 'ready',
    fetchedAt: '2026-12-22T01:00:00.000Z',
    basic: { directInvitees: '2', subInvitees: '0', tradeInvitees: '1', totalCommission: '0.3975', totalTradingVolume: '3636.78' },
    summary: { directInvitees: 2, subInvitees: 0, tradeInvitees: 1, inviteeCount: 2, depositInvitees: 1, tradeUsers: 1, totalDeposit: 100, totalTradingVolume: 3636.78, totalCommission: 0.3975, totalInviteeCommission: 0.3975 },
    invitees: [{ uid: '30285086315', totalDeposit: '100', totalTradingVolume: '3136.78', totalCommision: '0.1475' }],
    daily: [{ day: '2024-05-29', commission: 0.13, fee: 4.2, cashback: 0.28, tradingVolume: 250, invitees: 2 }],
  })
  eq('ready 파싱 — 상태', ready?.status, 'ready')
  eq('ready 파싱 — KPI', [ready?.summary.directInvitees, ready?.summary.depositInvitees, ready?.summary.totalTradingVolume, ready?.summary.totalCommission], [2, 1, 3636.78, 0.3975])
  eq('ready 파싱 — 초대자 마스킹', ready?.invitees[0].uidMasked, '3028••••6315')
  eq('ready 파싱 — 일별', ready?.daily[0].day, '2024-05-29')

  // 비운영자: 서버가 403 forbidden → 파싱 불가(null), 에러 코드 FORBIDDEN.
  eq('비운영자 403 → FORBIDDEN', affiliateErrorOf({ ok: false, error: 'forbidden' }, 403), 'FORBIDDEN')
  eq('payload forbidden → FORBIDDEN', affiliateErrorOf({ error: 'forbidden' }, 200), 'FORBIDDEN')
  eq('401 → GUEST', affiliateErrorOf({ error: 'unauthorized' }, 401), 'GUEST')
  eq('404 → MISSING', affiliateErrorOf(null, 404), 'MISSING')
  eq('비운영자 응답은 대시보드 모델 없음', parseAffiliateSummaryResponse({ ok: false, error: 'forbidden' }), null)
  eq('FORBIDDEN 문구', affiliateErrorMessage('FORBIDDEN'), '운영자만 볼 수 있는 실적이에요')

  // UI 이중 잠금 1단계 — isAdmin=false 면 대시보드 컴포넌트 자체를 그리지 않는다.
  eq('UI 잠금 — 비운영자 미노출', canOpenBloFinDashboard(false), false)
  eq('UI 잠금 — 운영자 노출', canOpenBloFinDashboard(true), true)

  const parsedConn = parseExchangeConnection({
    exchange: 'blofin',
    status: 'connected',
    keyLabel: 'abcd••••••5678',
    uid: '61143752015',
    authType: 'oauth',
  })
  eq('연동 파싱 — OAuth 방식', parsedConn?.authType, 'oauth')
  eq('연동 파싱 — 기본 manual', parseExchangeConnection({ exchange: 'blofin', status: 'connected' })?.authType, 'manual')
}

/* ------------------------------------------------------------ 5. Edge Function (blofin-affiliate · blofin-oauth) */

{
  const aff = readFileSync('supabase/functions/blofin-affiliate/index.ts', 'utf8')
  check('affiliate 엣지 — 어필리에이트 엔드포인트 3종', aff.includes('/api/v1/affiliate/basic') && aff.includes('/api/v1/affiliate/invitees?needEquity=false&limit=200') && aff.includes('/api/v1/affiliate/invitees/daily/info?uid='))
  check('affiliate 엣지 — 80006 non exist affiliate 대기 처리', aff.includes("BLOFIN_AFFILIATE_MISSING_CODE = '80006'") && aff.includes('pending_affiliate') && aff.includes(AFFILIATE_PENDING_MESSAGE))
  check('affiliate 엣지 — 서버 키 시크릿 3종(원문 노출 없음)', aff.includes("Deno.env.get('BLOFIN_AFFILIATE_API_KEY')") && aff.includes("Deno.env.get('BLOFIN_AFFILIATE_API_SECRET')") && aff.includes("Deno.env.get('BLOFIN_AFFILIATE_PASSPHRASE')"))
  check('affiliate 엣지 — JWT 검증(/auth/v1/user)', aff.includes('/auth/v1/user') && aff.includes("error: 'unauthorized' }, 401"))
  check('affiliate 엣지 — 운영자 확인(app_admins + is_operator RPC · v0.12.2 user_metadata 제거)', aff.includes('/rest/v1/app_admins?discord_id=eq.') && aff.includes('/rest/v1/rpc/is_operator') && aff.includes('isOperator(token, discordId)') && !aff.includes('OPERATOR_USERNAMES'))
  check('affiliate 엣지 — 비운영자 403 forbidden', aff.includes('if (!operator) return json({ ok: false, error: \'forbidden\' }, 403)'))
  check('affiliate 엣지 — commission_summary·invitees_list 는 운영자 전용', aff.includes("action === 'commission_summary' || action === 'invitees_list'") && aff.includes("if (!operatorOnly) return json({ ok: false, error: 'bad_action' }, 400)"))
  check('affiliate 엣지 — verify_uid 자동 승인 RPC', aff.includes("action === 'verify_uid'") && aff.includes('/rest/v1/rpc/affiliate_auto_verify_uid') && aff.includes('p_discord_id: discordId') && aff.includes("error: 'affiliate_not_ready'"))
  check('affiliate 엣지 — 산하 가입자 아니면 pending 폴백(열거 방지 단일 응답)', aff.includes("return json({ ok: true, verified: false, status: 'pending' })") && !aff.includes("reason: 'not_invitee'"))
  check('affiliate 엣지 — 일별 커미션 합산(KST)', aff.includes('kstDay(') && aff.includes('aggregateDaily(') && aff.includes('function handleCommissionSummary'))
  check('affiliate 엣지 — 스냅샷 저장(운영자만 조회)', aff.includes('/rest/v1/blofin_affiliate_snapshots') && aff.includes("status: 'pending_affiliate'"))
  check('affiliate 엣지 — 콘솔 로그 없음(시크릿 유출 방지)', !/console\.(log|error|warn)/.test(aff))
  check('affiliate 엣지 — BloFin 서명(hex → Base64)', aff.includes('async function signBloFin') && aff.includes('btoa(hex)') && aff.includes('ACCESS-SIGN') && aff.includes('ACCESS-PASSPHRASE'))
  check('affiliate 엣지 — userinfo UID 는 로그인 본인만 조회', !aff.includes('body.discordId') && !aff.includes('p_discord_id: body'))

  const oa = readFileSync('supabase/functions/blofin-oauth/index.ts', 'utf8')
  check('oauth 엣지 — authorize URL(blofin.com/oauth) + scope', oa.includes("BLOFIN_AUTHORIZE_URL = 'https://blofin.com/oauth'") && oa.includes("BLOFIN_OAUTH_SCOPES = 'user:read create:apikey'") && oa.includes("params.set('mode'") && oa.includes("params.set('referral_code'"))
  check('oauth 엣지 — 토큰 교환 form-urlencoded', oa.includes('https://oauth.blofin.com') && oa.includes('/oauth/token') && oa.includes('application/x-www-form-urlencoded;charset=UTF-8') && oa.includes("grant_type: 'authorization_code'"))
  check('oauth 엣지 — userinfo · apikey/create(READ · BROKER_API)', oa.includes('/oauth/userinfo') && oa.includes('/oauth/apikey/create') && oa.includes("permissions: ['READ']") && oa.includes("type: 'BROKER_API'"))
  check('oauth 엣지 — state 1회용 · 10분 만료 · 계정 일치', oa.includes('STATE_TTL_MS = 10 * 60 * 1000') && oa.includes('consumeOAuthState') && oa.includes("row.discord_id !== discordId") && oa.includes("'state_expired'"))
  check('oauth 엣지 — 승인 전 oauth_pending 안내', oa.includes("error: 'oauth_pending'") && oa.includes(BLOFIN_OAUTH_PENDING_MESSAGE))
  check('oauth 엣지 — AES-256-GCM 암호화 저장 · auth_type=oauth', oa.includes('encryptCreds') && oa.includes('AES-GCM') && oa.includes("auth_type: 'oauth'") && oa.includes('exchange_credentials') && oa.includes('exchange_connections'))
  check('oauth 엣지 — 시크릿 응답·로그 없음', !/console\.(log|error|warn)/.test(oa) && !oa.includes('secret_key: key.secretKey') && oa.includes("Deno.env.get('BLOFIN_OAUTH_CLIENT_SECRET')") && oa.includes("let enc = ''"))
  check('oauth 엣지 — JWT 검증', oa.includes('/auth/v1/user') && oa.includes("error: 'unauthorized' }, 401"))

  const oauthClient = readFileSync('src/lib/exchanges/blofinOAuth.ts', 'utf8')
  check('OAuth 클라이언트 — 도쿄 리전 강제', oauthClient.includes("BLOFIN_OAUTH_REGION = 'ap-northeast-1'") && oauthClient.includes('forceFunctionRegion=') && oauthClient.includes('/functions/v1/blofin-oauth'))
  check('OAuth 클라이언트 — start·callback 액션', oauthClient.includes("action: 'start'") && oauthClient.includes("action: 'callback'") && oauthClient.includes('completeBloFinOAuth'))
  check('OAuth 클라이언트 — 브라우저에 client_secret 없음', !oauthClient.includes('BLOFIN_OAUTH_CLIENT_SECRET') && !oauthClient.includes('client_secret ='))

  const affClient = readFileSync('src/lib/exchanges/blofinAffiliate.ts', 'utf8')
  check('어필리에이트 클라이언트 — 도쿄 리전 · 액션 3종', affClient.includes("AFFILIATE_REGION = 'ap-northeast-1'") && affClient.includes('/functions/v1/blofin-affiliate') && affClient.includes("action: 'commission_summary'") && affClient.includes("action: 'invitees_list'") && affClient.includes("action: 'verify_uid'"))
  check('어필리에이트 클라이언트 — 브라우저에 어필리에이트 키 없음', !affClient.includes('BLOFIN_AFFILIATE_API_KEY') && !affClient.includes('BLOFIN_AFFILIATE_API_SECRET'))
  check('어필리에이트 클라이언트 — 403 forbidden 매핑', affClient.includes("if (status === 403) return 'FORBIDDEN'") && affClient.includes("case 'forbidden':"))
}

/* ------------------------------------------------------------ 6. SQL · schema */

{
  const sql = readFileSync('supabase/v120_blofin_oauth_affiliate.sql', 'utf8')
  check('SQL v120 — exchange_connections.auth_type · oauth_linked_at', sql.includes("add column if not exists auth_type text not null default 'manual'") && sql.includes('add column if not exists oauth_linked_at timestamptz') && sql.includes("'authType', coalesce(ec.auth_type, 'manual')"))
  check('SQL v120 — blofin_oauth_states 서버 전용(정책 없음 · 권한 회수)', sql.includes('create table if not exists public.blofin_oauth_states') && sql.includes('alter table public.blofin_oauth_states enable row level security') && sql.includes('revoke all on table public.blofin_oauth_states from authenticated'))
  check('SQL v120 — uid_verifications 자동 인증 컬럼', sql.includes('add column if not exists auto_verified boolean') && sql.includes('add column if not exists matched_deposit numeric') && sql.includes('add column if not exists matched_volume numeric'))
  check('SQL v120 — affiliate_auto_verify_uid service_role 전용', sql.includes('create or replace function public.affiliate_auto_verify_uid(') && sql.includes("auth.role(), '') <> 'service_role'") && sql.includes("status = 'verified'") && sql.includes('set is_member = true') && sql.includes('grant execute on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) to service_role'))
  check('SQL v120 — affiliate_auto_verify_uid 는 authenticated 권한 회수', sql.includes('revoke all on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) from authenticated'))
  check('SQL v120 — blofin_affiliate_snapshots 운영자만 SELECT', sql.includes('create table if not exists public.blofin_affiliate_snapshots') && sql.includes('blofin_affiliate_snapshots_select_operator') && sql.includes('using (public.is_operator())') && sql.includes('revoke insert, update, delete on table public.blofin_affiliate_snapshots from authenticated'))
  const schema = readFileSync('supabase/schema.sql', 'utf8')
  check('schema.sql — v0.12.0 절 병합', schema.includes('v0.12.0 — BloFin OAuth 브로커(Fast API) · 어필리에이트 자동 인증·정산 기반') && schema.includes('create or replace function public.affiliate_auto_verify_uid(') && schema.includes('create table if not exists public.blofin_oauth_states') && schema.includes('blofin_affiliate_snapshots_select_operator'))
}

/* ------------------------------------------------------------ 7. UI */

{
  const dash = readFileSync('src/components/BloFinAffiliateDashboard.tsx', 'utf8')
  check('대시보드 — isAdmin 이중 잠금', dash.includes('if (!canOpenBloFinDashboard(isAdmin)) return null') && dash.includes('export function BloFinAffiliateDashboard({ isAdmin }'))
  check('대시보드 — 딥블랙 블록 · 타이틀', dash.includes('data-admin-affiliate') && dash.includes('내 실적 대시보드') && dash.includes('baf'))
  check('대시보드 — KPI 4종 · 새로고침', ['총 초대자 수', '입금 / 거래 인원', '총 거래량', '누적 커미션', '새로고침'].every((label) => dash.includes(label)) && dash.includes('data-baf-refresh'))
  check('대시보드 — 일별 커미션 추이(차트·리스트)', dash.includes('일별 커미션 추이') && dash.includes('data-baf-chart') && dash.includes('data-baf-bar=') && dash.includes('data-baf-daily-row='))
  check('대시보드 — 초대자 TOP 리스트(UID 마스킹·가입일·입금·거래량·커미션)', dash.includes('초대자 TOP') && dash.includes('data-baf-invitee=') && dash.includes('uidMasked') && dash.includes('registerTime') && dash.includes('totalDeposit') && dash.includes('totalTradingVolume') && dash.includes('totalCommision'))
  check('대시보드 — 80006 반영 대기 + 다시 확인', dash.includes('data-baf-waiting') && dash.includes('AFFILIATE_PENDING_MESSAGE') && dash.includes('data-baf-recheck') && dash.includes('다시 확인'))
  check('대시보드 — 에러 상태', dash.includes('data-baf-error=') && dash.includes('affiliateErrorMessage(error)'))

  const admin = readFileSync('src/components/AdminPanel.tsx', 'utf8')
  check('어드민 패널 — 운영자 전용 대시보드 섹션', admin.includes('<BloFinAffiliateDashboard isAdmin={isAdmin} />') && admin.includes('data-admin-affiliate-section') && admin.includes('isAdmin = false'))

  const app = readFileSync('src/App.tsx', 'utf8')
  check('App — AdminPanel 에 isAdmin 전달(비운영자 미노출)', app.includes('{auth.isAdmin ? (') && app.includes('isAdmin={auth.isAdmin}'))
  check('App — BloFin OAuth 콜백 처리', app.includes('peekBloFinOAuthCallback') && app.includes('completeBloFinOAuth(cb.code, cb.state)') && app.includes('clearBloFinOAuthCallback'))

  const sheet = readFileSync('src/components/BloFinConnectSheet.tsx', 'utf8')
  check('연동 시트 — 상단 OAuth 1클릭 슬롯', sheet.includes('data-bf-oauth-btn') && sheet.includes('BLOFIN_OAUTH_BUTTON_LABEL') && sheet.includes('bloFinOAuthNote(oauthReady)') && sheet.includes('data-bf-oauth-state'))
  check('연동 시트 — 승인 전 비활성 · 승인 후 startBloFinOAuth', sheet.includes('disabled={!oauthReady || busy !== null || loading}') && sheet.includes('startBloFinOAuth({ mode: \'login\' })'))
  check('연동 시트 — 기존 수동 Read-Only API 키 폼 유지', sheet.includes('id="bf-api-key"') && sheet.includes('id="bf-secret-key"') && sheet.includes('id="bf-passphrase"') && sheet.includes('saveBloFinConnection({ apiKey, secretKey, passphrase })'))
  check('연동 시트 — OAuth 연결 표시', sheet.includes('connection.authType === \'oauth\''))

  const uidSheet = readFileSync('src/components/UidVerificationSheet.tsx', 'utf8')
  check('UID 시트 — 신청 직후 어필리에이트 자동 인증 시도', uidSheet.includes('autoVerifyBloFinAffiliateUid(nextUid)') && uidSheet.includes("auto.status === 'verified'") && uidSheet.includes('인증 뱃지를 바로 붙였어요'))
}

/* ------------------------------------------------------------ 8. CSS · 버전 */

{
  const css = readFileSync('src/styles/v120.css', 'utf8')
  for (const sel of [
    '.bf-oauth',
    '.bf-oauth-btn',
    '.bf-oauth-note',
    '.baf',
    '.baf-kpis',
    '.baf-kpi',
    '.baf-block',
    '.baf-bars',
    '.baf-bar-fill',
    '.baf-daily-row',
    '.baf-top-row',
    '.baf-top-comm',
    '.baf-wait',
    '.baf-recheck',
  ]) {
    check(`CSS 선택자 ${sel}`, css.includes(sel))
  }
  check('CSS — 딥블랙 배경(#09090b)', css.includes('#09090b') && css.includes('radial-gradient'))
  check('CSS — 외부 리소스 url() 없음', !/url\(/.test(css))

  const styles = readFileSync('src/styles.css', 'utf8')
  const imports = [...styles.matchAll(/@import\s+'\.\/styles\/([^']+)';/g)].map((m) => m[1])
  eq('styles.css 마지막 import 가 v170-monochrome.css', imports[imports.length - 1], 'v170-monochrome.css')

  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.17.0', pkg.version, '0.17.0')
  check('test 스크립트에 test:v120 포함', pkg.scripts.test.includes('test:v120'))
  check('test:v120 스크립트 존재', Boolean(pkg.scripts['test:v120']))

  const envExample = readFileSync('.env.example', 'utf8')
  check('.env.example — VITE_BLOFIN_OAUTH_CLIENT_ID 안내', envExample.includes('VITE_BLOFIN_OAUTH_CLIENT_ID='))
}

if (failures > 0) {
  console.error(`\n${failures} of ${checks} checks failed`)
  process.exit(1)
}
console.log(`v120: ${checks} checks passed`)
