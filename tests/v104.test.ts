/* Groon v0.10.4 — 지갑/설정 분리 · BloFin 실제 잔고·열린 포지션 실연동 · 모션 설치 배너
 *
 *  · BloFin 잔고·열린 포지션 요약 파싱(0.00 USDT 포함) · 표시 포매터
 *  · bloFin-sync 클라이언트 래퍼(Edge Function invoke) · 에러 문구
 *  · 5탭 탭바(피드·예측·차트·지갑·설정) · 지갑 탭 SOL 환전 제거 · 설정 탭 분리
 *  · 모션 설치 배너(3단계 루프 · web 전용 · pwa 숨김) · InstallGuideSheet 모션
 *  · blofin-sync Edge Function · v104 SQL · v104 CSS
 */
import { readFileSync } from 'node:fs'
import {
  BLOFIN_ENDPOINTS,
  bloFinAuthHeaders,
  bloFinNonce,
  bloFinNumber,
  formatPnlPercent,
  formatSignedUsdt,
  formatUsdt,
  parseBloFinSyncSnapshot,
  summarizeBloFinBalance,
  summarizeBloFinPositions,
} from '../src/lib/exchanges/blofin'
import {
  connectionErrorMessage,
  connectionStatusLabel,
  lastSyncLabelOf,
  syncErrorMessage,
  type ExchangeConnection,
} from '../src/lib/exchanges/blofinConnection'
import { shouldShowInstallBanner } from '../src/lib/installGuide'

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

/* ------------------------------------------------------------ 1. BloFin 잔고·포지션 요약 */

{
  const zero = summarizeBloFinBalance({
    ts: '1797854201424',
    totalEquity: '0.000000000000000000',
    isolatedEquity: '0.000000000000000000',
    details: [
      {
        currency: 'USDT',
        equity: '0',
        balance: '0',
        available: '0',
        availableEquity: '0',
        frozen: '0',
        isolatedUnrealizedPnl: '0',
        bonus: '0',
      },
    ],
  })
  eq('잔고 0 — 실제 0.00 USDT', [zero.totalEquity, zero.available, zero.unrealizedPnl, zero.currency], [0, 0, 0, 'USDT'])
  eq('포맷 — 0.00 USDT', formatUsdt(zero.totalEquity), '0.00 USDT')

  const rich = summarizeBloFinBalance({
    totalEquity: '1250.5432',
    details: [
      { currency: 'BTC', available: '1' },
      { currency: 'USDT', available: '1100.25', isolatedUnrealizedPnl: '-12.5' },
    ],
  })
  eq('잔고 — USDT 행 우선', [rich.totalEquity, rich.available, rich.unrealizedPnl], [1250.5432, 1100.25, -12.5])
  eq('포맷 — 천 단위 콤마', formatUsdt(1234567.891), '1,234,567.89 USDT')
  eq('포맷 — 부호 포함', formatSignedUsdt(-12.5), '-12.50 USDT')
  eq('포맷 — 부호 포함 +', formatSignedUsdt(3.2), '+3.20 USDT')
  eq('숫자 파싱 — 비어 있음 fallback', bloFinNumber('', 7), 7)
  eq('숫자 파싱 — 콤마 문자열', bloFinNumber('1,234.5'), 1234.5)
}

{
  const positions = summarizeBloFinPositions([
    {
      positionId: '7982',
      instId: 'ETH-USDT',
      positionSide: 'net',
      positions: '1',
      averagePrice: '1591.8',
      markPrice: '1600',
      leverage: '10',
      unrealizedPnl: '8.2',
      unrealizedPnlRatio: '0.0515',
      marginMode: 'cross',
    },
    {
      positionId: '5483',
      instId: 'BTC-USDT',
      positionSide: 'net',
      positions: '-2',
      averagePrice: '92000',
      markPrice: '91000',
      leverage: '5',
      unrealizedPnl: '200',
      unrealizedPnlRatio: '0.0217',
    },
    {
      positionId: '0000',
      instId: 'SOL-USDT',
      positionSide: 'long',
      positions: '0',
      averagePrice: '100',
      leverage: '3',
    },
    {
      positionId: '7777',
      instId: 'DOGE-USDT',
      positionSide: 'short',
      positions: '10',
      averagePrice: '0.2',
      leverage: '20',
      unrealizedPnl: '-1.5',
      unrealizedPnlRatio: '-0.055',
    },
  ])
  eq('포지션 — 0 계약 제외 3건', positions.length, 3)
  eq('net 양수 = 롱', [positions[0].instId, positions[0].side, positions[0].leverage], ['ETH-USDT', 'long', 10])
  eq('net 음수 = 숏 · 절댓값 계약', [positions[1].side, positions[1].contracts], ['short', 2])
  eq('헤지 숏', [positions[2].instId, positions[2].side, positions[2].unrealizedPnl], ['DOGE-USDT', 'short', -1.5])
  eq('수익률 포맷 — +', formatPnlPercent(0.0515), '+5.15%')
  eq('수익률 포맷 — -', formatPnlPercent(-0.055), '-5.50%')
  eq('수익률 포맷 — 없음', formatPnlPercent(null), '—')
  eq('포지션 목록 — 배열 아님', summarizeBloFinPositions(null), [])
}

{
  const snapshot = parseBloFinSyncSnapshot({
    ok: true,
    snapshot: {
      totalEquity: 0,
      available: 0,
      unrealizedPnl: 0,
      currency: 'USDT',
      positions: [],
      fills: [],
      syncedAt: '2026-12-21T12:00:00.000Z',
    },
  })
  check('스냅샷 파싱 — 0 잔고도 유효', snapshot !== null)
  if (snapshot) {
    eq('스냅샷 0 값', [snapshot.totalEquity, snapshot.available, snapshot.unrealizedPnl], [0, 0, 0])
    eq('스냅샷 시각 파싱', new Date(snapshot.syncedAt).toISOString(), '2026-12-21T12:00:00.000Z')
  }
  eq('스냅샷 — ok:false 는 null', parseBloFinSyncSnapshot({ ok: false, error: 'not_connected' }), null)
  eq('스냅샷 — 빈 객체 null', parseBloFinSyncSnapshot({}), null)

  const fromPositions = parseBloFinSyncSnapshot({
    ok: true,
    snapshot: {
      totalEquity: 100,
      available: 80,
      positions: [{ positionId: '1', instId: 'BTC-USDT', side: 'long', leverage: 10, contracts: 0.1, unrealizedPnl: 5 }],
    },
  })
  eq('스냅샷 — 포지션 손익 합계로 대체', fromPositions?.unrealizedPnl, 5)
}

{
  eq('API 키 조회 엔드포인트', BLOFIN_ENDPOINTS.queryApiKey, '/api/v1/user/query-apikey')
  eq('요청마다 새 nonce(UUID)', bloFinNonce() !== bloFinNonce() && /^[0-9a-f-]{36}$/i.test(bloFinNonce()), true)
  const headers = await bloFinAuthHeaders({
    apiKey: 'k',
    secretKey: 's',
    passphrase: 'p',
    method: 'GET',
    requestPath: '/api/v1/account/balance',
    timestamp: 1797854090539,
    nonce: 'b7e0b0f0-3f2f-4d3a-9c5c-1b0f8e1a2b3c',
  })
  eq('ACCESS-TIMESTAMP ms 정수 문자열', headers['ACCESS-TIMESTAMP'], '1797854090539')
  eq('ACCESS-NONCE 그대로', headers['ACCESS-NONCE'], 'b7e0b0f0-3f2f-4d3a-9c5c-1b0f8e1a2b3c')
  check('ACCESS-SIGN 은 hex 의 Base64(64자 이상)', headers['ACCESS-SIGN'].length >= 88)
}

/* ------------------------------------------------------------ 2. 연동 상태 · 문구 */

{
  const connected: ExchangeConnection = {
    exchange: 'blofin',
    status: 'connected',
    keyLabel: 'abcd••••••5678',
    lastSyncAt: Date.parse('2026-12-21T12:00:00.000Z'),
    lastSyncStatus: 'ok',
    updatedAt: Date.now(),
  }
  eq('상태 라벨 — 연동됨', connectionStatusLabel(connected), '연동됨')
  eq('상태 라벨 — 미연동', connectionStatusLabel(null), '미연동')
  check('마지막 동기화 문구', lastSyncLabelOf(connected).startsWith('마지막 동기화 '))
  check('에러 문구 — Read 권한', connectionErrorMessage('READ_ONLY').includes('Read'))
  check('에러 문구 — 해제', connectionErrorMessage('NOT_CONNECTED').includes('해제'))
  check('동기화 에러 문구', syncErrorMessage('NETWORK').includes('불러오지 못했어요'))
}

/* ------------------------------------------------------------ 3. 화면 마크업 (지갑/설정 분리) */

{
  const wallet = readFileSync('src/components/WalletScreen.tsx', 'utf8')
  check('지갑 — 블로핀 실제 잔고 카드', wallet.includes('블로핀 실제 잔고'))
  check('지갑 — 미연동 버튼', wallet.includes('API 연동하고 잔고 보기'))
  check('지갑 — 연동 카드 항목', ['총 자산', '가용 잔고', '미실현 손익', '현재 열린 포지션', '새로고침'].every((s) => wallet.includes(s)))
  check('지갑 — 포지션 종목·방향·레버리지·수익률', wallet.includes('bfb-pos-inst') && wallet.includes('bfb-side') && wallet.includes('bfb-lev') && wallet.includes('bfb-roi'))
  check('지갑 — formatUsdt 로 0.00 USDT 표시', wallet.includes('formatUsdt(totalEquity)') && wallet.includes('formatUsdt(liveSnapshot.available)'))
  check('지갑 — Groon 포인트', wallet.includes('내 Groon 포인트') && wallet.includes('wallet.points'))
  check('지갑 — 최근 내역', wallet.includes('최근 내역') && wallet.includes('historyRows'))
  check('지갑 — 오늘의 미션', wallet.includes('오늘의 미션') && wallet.includes('DAILY_MISSIONS'))
  check('지갑 — 거래소 첫 거래 미션 30,000P', wallet.includes('거래소 미션') && wallet.includes('30,000P'))
  check('v0.17 지갑 — 환전하기 알약이 PayoutSheet(requestPayout) 를 연다(시안 v2)', wallet.includes("t('v170.exchange')") && wallet.includes('<PayoutSheet') && wallet.includes('requestPayout('))
  check('지갑 — SOL 환율 표시 제거', !wallet.includes('solFromPoints') && !wallet.includes('useSolQuote') && !wallet.includes('exchange-btn'))
  check('지갑 — syncBloFinAccount 호출', wallet.includes('syncBloFinAccount()') && wallet.includes('runBloFinSync'))
  check('지갑 — BloFinConnectSheet 연결', wallet.includes('<BloFinConnectSheet') && wallet.includes('setBlofinOpen(true)'))
  check('지갑 — 판 이름 data 속성', wallet.includes('data-wallet-pane') && wallet.includes('data-bfba-card'))
}

{
  const settings = readFileSync('src/components/SettingsScreen.tsx', 'utf8')
  check('설정 — 프로필·로그인/로그아웃', settings.includes('내 프로필 보기') && settings.includes('로그아웃') && settings.includes('디스코드로 로그인'))
  check('설정 — 알림 설정', settings.includes('전체 알림') && settings.includes('테스트 알림'))
  check('설정 — 블로핀 API 연동 관리 행', settings.includes('data-bf-entry') && settings.includes('블로핀 API 연동') && settings.includes('<BloFinConnectSheet'))
  check('설정 — 홈 화면 추가 안내(웹 모드 시)', settings.includes("clientMode === 'web'") && settings.includes('홈 화면에 추가 안내') && settings.includes('<InstallGuideSheet'))
  check('설정 — 운영자 패널', settings.includes('어드민 패널') && settings.includes('onOpenAdmin'))
  check('설정 — 앱 버전', settings.includes('APP_VERSION') && settings.includes('data-settings-version'))
  check('설정 — SOL 환전 제거', !settings.includes('SOL 환전') && !settings.includes('PayoutSheet') && !settings.includes('exchange-btn'))
  check('설정 — 지갑 로직 제거', !settings.includes('loadPredictionFeed') && !settings.includes('DAILY_MISSIONS') && !settings.includes('claimDailyMission'))
}

{
  const tabbar = readFileSync('src/components/TabBar.tsx', 'utf8')
  eq(
    '탭바 — 5개 라벨 순서',
    [...tabbar.matchAll(/label:\s*'([^']+)'/g)].map((m) => m[1]),
    ['피드', '예측', '차트', '지갑', '설정'],
  )
  eq(
    '탭바 — 5개 key 순서',
    [...tabbar.matchAll(/key:\s*'([^']+)'/g)].map((m) => m[1]),
    ['chat', 'predict', 'chart', 'wallet', 'settings'],
  )
  check('탭바 — data-tabbar-tabs', tabbar.includes('data-tabbar-tabs={TABS.length}') && tabbar.includes('data-tab={item.key}'))

  const app = readFileSync('src/App.tsx', 'utf8')
  check('App — WalletScreen 렌더', app.includes("import { WalletScreen } from './components/WalletScreen'") && app.includes("walletScreen('pane', tab !== 'wallet')"))
  check('App — SettingsScreen 렌더', app.includes("settingsScreen('pane', tab !== 'settings')"))
  check('App — clientMode 를 설정 화면에 넘긴다', app.includes('clientMode={clientMode}'))
  check('App — 지갑 화면은 session·feedItems 만 넘긴다', app.includes('<WalletScreen') && app.includes('feedItems={feed.items}'))
}

/* ------------------------------------------------------------ 4. 모션 설치 배너 */

{
  const banner = readFileSync('src/components/InstallBanner.tsx', 'utf8')
  check('배너 — 모션 무대', banner.includes('<InstallMotionStage compact') && banner.includes('install-banner--motion') && banner.includes('data-install-motion-banner'))
  check('배너 — web 모드일 때만', banner.includes('shouldShowInstallBanner(mode, dismissedAt, now)') && banner.includes('if (!shouldShowInstallBanner'))
  check('배너 — 문구 상수 유지', banner.includes('INSTALL_BANNER_LEAD') && banner.includes('INSTALL_BANNER_COPY'))
  check('배너 — 닫기 24시간', banner.includes('writeInstallBannerDismissedAt') && banner.includes('24시간 숨기기') && banner.includes('<X '))
  check('배너 — 탭 시 전체 안내 시트', banner.includes('InstallGuideSheet') && banner.includes('setGuideOpen(true)') && banner.includes('<ChevronRight'))

  const stage = readFileSync('src/components/InstallMotionStage.tsx', 'utf8')
  check('모션 — 3단계 장면', ['data-ibm-step="1"', 'data-ibm-step="2"', 'data-ibm-step="3"'].every((s) => stage.includes(s)))
  check('모션 — ① 공유 아이콘 탭', stage.includes('<Share'))
  check('모션 — ② 홈 화면에 추가 선택', stage.includes('홈 화면에 추가') && stage.includes('<Plus'))
  check('모션 — ③ Groon 새싹 아이콘 완성', stage.includes('Groon') && stage.includes('<path d="M12 20v-8"') && stage.includes('<Check'))
  check('모션 — 외부 미디어 없음', !stage.includes('<img') && !stage.includes('.mp4') && !stage.includes('.gif'))

  const guide = readFileSync('src/components/InstallGuideSheet.tsx', 'utf8')
  check('안내 시트 — 동일 모션 연동', guide.includes('<InstallMotionStage') && guide.includes('data-install-guide-motion'))

  eq('web 모드 — 배너 표시', shouldShowInstallBanner('web', null, Date.now()), true)
  eq('web 모드 — 닫은 뒤 24시간 숨김', shouldShowInstallBanner('web', Date.now() - 1000, Date.now()), false)
  eq('pwa 모드 — 항상 숨김', shouldShowInstallBanner('pwa', null, Date.now()), false)
}

/* ------------------------------------------------------------ 5. Edge Function · SQL */

{
  const fn = readFileSync('supabase/functions/blofin-sync/index.ts', 'utf8')
  check('엣지 — connect/sync/disconnect', fn.includes("action === 'connect'") && fn.includes("action === 'sync'") && fn.includes("action === 'disconnect'"))
  check('엣지 — 키 검증 query-apikey', fn.includes('/api/v1/user/query-apikey') && fn.includes('readOnly'))
  check('엣지 — 잔고·포지션·체결 조회', fn.includes('/api/v1/account/balance') && fn.includes('/api/v1/account/positions') && fn.includes('/api/v1/trade/fills-history'))
  check('엣지 — 서명 규칙(ms ts + UUID nonce + hex→Base64)', fn.includes('String(Date.now())') && fn.includes('crypto.randomUUID()') && fn.includes('return btoa(hex)'))
  check('엣지 — 유저 JWT 검증 401', fn.includes('/auth/v1/user') && fn.includes("error: 'unauthorized' }, 401"))
  check('엣지 — AES-GCM 암호화', fn.includes('AES-GCM') && fn.includes('BLOFIN_ENC_KEY') && fn.includes('encryptCreds') && fn.includes('decryptCreds'))
  check('엣지 — 서버 전용 테이블', fn.includes('exchange_credentials') && fn.includes('exchange_connections'))
  check('엣지 — Read 전용 키만 허용', fn.includes("error: 'not_read_only'"))
  check('엣지 — 응답에 시크릿 원문 없음', !/return json\([^\n]*\b(secretKey|passphrase)\b/.test(fn) && !/console\.(log|error|warn)/.test(fn) && fn.includes('return json({ ok: true, uid, readOnly: true, connection })'))
  check('엣지 — service_role 키 사용', fn.includes('PICKT_SERVICE_KEY') && fn.includes('SUPABASE_SERVICE_ROLE_KEY'))
  check('엣지 — CORS', fn.includes('serveWithCors') && readFileSync('supabase/functions/_shared/security.ts', 'utf8').includes('Access-Control-Allow-Origin') && readFileSync('supabase/functions/_shared/security.ts', 'utf8').includes("req.method === 'OPTIONS'"))
}

{
  const sql = readFileSync('supabase/v104_blofin_balance.sql', 'utf8')
  check('SQL — exchange_credentials 테이블', sql.includes('create table if not exists public.exchange_credentials'))
  check('SQL — AES-GCM 암호문 컬럼', sql.includes('credentials_enc text not null'))
  check('SQL — RLS 활성', sql.includes('alter table public.exchange_credentials enable row level security'))
  check('SQL — anon/authenticated 권한 회수', sql.includes('revoke all on table public.exchange_credentials from anon') && sql.includes('revoke all on table public.exchange_credentials from authenticated'))
  check('SQL — 공개 정책 없음(서버 전용)', !/create policy/i.test(sql))
  check('SQL — 파괴적 drop 없음', !/drop\s+table/i.test(sql))

  const schema = readFileSync('supabase/schema.sql', 'utf8')
  check('schema.sql — v0.10.4 절 병합', schema.includes('-- v0.10.4 — BloFin 실제 잔고·열린 포지션 실연동') && schema.includes('create table if not exists public.exchange_credentials'))
}

{
  const wrapper = readFileSync('src/lib/exchanges/blofinConnection.ts', 'utf8')
  check('클라이언트 — blofin-sync 호출', wrapper.includes('/functions/v1/blofin-sync?forceFunctionRegion=') && wrapper.includes("action: 'connect'") && wrapper.includes("action: 'sync'") && wrapper.includes("action: 'disconnect'"))
  check('클라이언트 — syncBloFinAccount', wrapper.includes('export async function syncBloFinAccount'))
  check('클라이언트 — v0.10.6 블로핀 도쿄 리전 고정(forceFunctionRegion 쿼리 · CORS 막히는 x-region 헤더 없음)', wrapper.includes("BLOFIN_SYNC_REGION = 'ap-northeast-1'") && !wrapper.includes("'x-region'"))
}

/* ------------------------------------------------------------ 6. CSS · 버전 */

{
  const css = readFileSync('src/styles/v104.css', 'utf8')
  for (const sel of [
    ".tabbar[data-tabbar-tabs='5'] .tab",
    '.bfb-card',
    '.bfb-connect-btn',
    '.bfb-pos',
    '.settings-row-icon',
    '.install-banner--motion',
    '.ibm-phone',
    '.ibm-scene--1',
    '.ibm-scene--2',
    '.ibm-scene--3',
    '.install-guide-motion',
  ]) {
    check(`CSS 선택자 ${sel}`, css.includes(sel))
  }
  check('CSS — 3단계 루프 키프레임(7.2s · 2.4s 간격)', css.includes('@keyframes ibmScene') && css.includes('animation: ibmScene 7.2s') && css.includes('animation-delay: 2.4s') && css.includes('animation-delay: 4.8s'))
  check('CSS — 배너 컴팩트 높이 72px', /\.install-banner\.install-banner--motion\s*\{[^}]*height:\s*72px/s.test(css))
  check('CSS — 배너 가로 넘침 방지', css.includes('overflow: hidden') && css.includes('text-overflow: ellipsis') && css.includes('white-space: nowrap'))
  check('CSS — 5탭 줄바꿈 금지', /\.tabbar\[data-tabbar-tabs='5'\] \.tab\s*\{[^}]*white-space:\s*nowrap/s.test(css))
  check('CSS — 모션 줄이기 대응', css.includes('@media (prefers-reduced-motion: reduce)'))
  check('CSS — 외부 리소스 url() 없음', !/url\(/.test(css))

  const styles = readFileSync('src/styles.css', 'utf8')
  const imports = [...styles.matchAll(/@import\s+'\.\/styles\/([^']+)';/g)].map((m) => m[1])
  eq('styles.css 마지막 import 가 v170-monochrome.css', imports[imports.length - 1], 'v170-monochrome.css')

  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.17.0', pkg.version, '0.17.0')
  check('test 스크립트에 test:v104 포함', pkg.scripts.test.includes('test:v104'))
  check('test:v104 스크립트 존재', Boolean(pkg.scripts['test:v104']))
}

if (failures > 0) {
  console.error(`\n${failures} of ${checks} checks failed`)
  process.exit(1)
}
console.log(`✓ ${checks} checks passed`)
