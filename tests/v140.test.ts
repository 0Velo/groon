/* Groon v0.14.0 — BloFin API 4종
 *
 *  ① 데모 트레이딩 연습장: 가상 10,000 USDT 가계부 로직(진입·청산·강제청산·통계·저장)
 *     + 선택형 BloFin Demo API (blofin-demo Edge Function · 서버 전용 자격증명)
 *  ② 전통자산 종목: OKX 실응답 기준 금·은·나스닥·주식 카테고리 · fetchInstruments 필터
 *  ③ 실시간 체결 알림: 신규 tradeId 감지 · 기준선 · 중복 0건 · 30초 체결 감시 · 서버 증분 알림
 *  ④ 주간 실체결 수익왕: 최근 7일 KST · 실체결+exchangeFillId · 숨김 유저 0건 · 왕관/빈 상태 CTA
 *  + 버전: package.json 0.14.0 · sw.js 캐시 groon-v0.14.0 · test:v140 등록
 */
import { readFileSync } from 'node:fs'
import {
  ALL_STATIC_SYMBOLS,
  ASSET_CLASS_LABEL,
  SYMBOLS,
  TRADITIONAL_QUICK,
  TRADITIONAL_SYMBOLS,
  assetClassFromOkx,
  assetClassLabel,
  assetClassOf,
  baseOf,
  displayNameOf,
  registerInstruments,
} from '../src/lib/symbols'
import {
  DEMO_LEVERAGES,
  DEMO_MIN_MARGIN,
  DEMO_START_BALANCE,
  closeDemoPosition,
  demoCloseReasonLabel,
  demoEquity,
  demoErrorMessage,
  demoLiquidationPrice,
  demoOpenPnl,
  demoPositionPnl,
  demoStats,
  emptyDemoAccount,
  openDemoPosition,
  readDemoAccount,
  resetDemoAccount,
  settleDemoLiquidations,
  writeDemoAccount,
} from '../src/lib/demoTrading'
import {
  detectNewFills,
  fillIdsOf,
  liveFillGroonInstId,
  liveFillLabelOf,
  liveFillNameOf,
  liveFillToastMessage,
} from '../src/lib/exchanges/liveFills'
import {
  BLOFIN_FILL_WATCH_MS,
  BLOFIN_POLL_INTERVAL_MS,
  bloFinPollIntervalMs,
  nextBloFinFillWatchDelay,
  shouldWatchBloFinFills,
  shouldWatchFillsOnFocus,
} from '../src/lib/exchanges/liveSync'
import {
  buildWeeklyKings,
  isWeeklyKingSignal,
  kstDayStart,
  weeklyKingSub,
  weeklyKingWindow,
} from '../src/lib/exchanges/verifiedRank'
import {
  bloFinDemoErrorMessage,
  parseBloFinDemoConnection,
  parseBloFinDemoSnapshot,
} from '../src/lib/exchanges/blofinDemoApi'
import {
  BLOFIN_DEMO_ENDPOINTS,
  BLOFIN_DEMO_REST_BASE,
  BLOFIN_WS_PUBLIC,
  BLOFIN_WS_PUBLIC_DEMO,
  type BloFinFill,
} from '../src/lib/exchanges/blofin'
import type { SignalItem, Ticker } from '../src/lib/types'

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

function near(name: string, actual: number | null | undefined, expected: number, eps = 1e-6): void {
  check(name, typeof actual === 'number' && Math.abs(actual - expected) <= eps, { actual, expected })
}

function read(path: string): string {
  return readFileSync(path, 'utf8')
}

/* ------------------------------------------------------------ 1. 전통자산 종목 */

function symbolTests(): void {
  const byId = new Map(TRADITIONAL_SYMBOLS.map((s) => [s.instId, s]))
  for (const [instId, cls, nameKo] of [
    ['XAU-USDT-SWAP', 'macro', '금'],
    ['XAG-USDT-SWAP', 'macro', '은'],
    ['CL-USDT-SWAP', 'macro', 'WTI 원유'],
    ['US100-USDT-SWAP', 'macro', '나스닥100'],
    ['QQQ-USDT-SWAP', 'macro', '나스닥 QQQ'],
    ['NVDA-USDT-SWAP', 'stock', '엔비디아'],
    ['TSLA-USDT-SWAP', 'stock', '테슬라'],
    ['AAPL-USDT-SWAP', 'stock', '애플'],
    ['SKHYNIX-USDT-SWAP', 'stock', 'SK하이닉스'],
    ['SAMSUNG-USDT-SWAP', 'stock', '삼성전자'],
  ] as const) {
    const meta = byId.get(instId)
    check(`전통자산 — ${instId} 존재`, Boolean(meta))
    eq(`전통자산 — ${instId} 자산군`, meta?.assetClass, cls)
    eq(`전통자산 — ${instId} 한글명`, meta?.nameKo, nameKo)
    check(`전통자산 — ${instId} OKX USDT 스왑 형식`, instId.endsWith('-USDT-SWAP'))
  }
  // 가짜 종목 금지: SPX-USDT-SWAP 은 OKX 에서 밈코인(cat 1)이라 전통자산 목록에 없다.
  check('전통자산 — SPX(밈코인) 미포함', !byId.has('SPX-USDT-SWAP'))
  // OKX 실응답 카테고리 매핑 (2026-12-22 openapi 실측: XAU cat 4 · NVDA cat 3 · QQQ cat 3 · BTC cat 1)
  eq('OKX cat4 → macro', assetClassFromOkx('XAU-USDT-SWAP', '4'), 'macro')
  eq('OKX cat3 주식 → stock', assetClassFromOkx('NVDA-USDT-SWAP', '3'), 'stock')
  eq('OKX cat3 지수 ETF → macro', assetClassFromOkx('QQQ-USDT-SWAP', '3'), 'macro')
  eq('OKX cat3 US100 → macro', assetClassFromOkx('US100-USDT-SWAP', '3'), 'macro')
  eq('OKX cat1 → crypto', assetClassFromOkx('BTC-USDT-SWAP', '1'), 'crypto')
  eq('OKX cat 없음 → crypto', assetClassFromOkx('PEPE-USDT-SWAP', undefined), 'crypto')

  registerInstruments([{ instId: 'TESTSTOCK-USDT-SWAP', assetClass: 'stock' }])
  eq('등록 — 동적 주식 자산군', assetClassOf('TESTSTOCK-USDT-SWAP'), 'stock')
  eq('등록 — 라벨', assetClassLabel('XAU-USDT-SWAP'), '원자재·지수')
  eq('등록 — 라벨 주식', assetClassLabel('NVDA-USDT-SWAP'), '주식')
  eq('등록 — 한국어 이름', displayNameOf('XAU-USDT-SWAP'), '금')
  eq('등록 — 코인 이름은 베이스', displayNameOf('BTC-USDT-SWAP'), 'BTC')
  eq('라벨 맵', ASSET_CLASS_LABEL.macro, '원자재·지수')
  check('빠른 칩 — 금·은·나스닥·엔비디아·테슬라', TRADITIONAL_QUICK.map((s) => s.base).join(',') === 'XAU,XAG,US100,NVDA,TSLA')
  check('전체 정적 목록 — 코인 + 전통자산', ALL_STATIC_SYMBOLS.length === SYMBOLS.length + TRADITIONAL_SYMBOLS.length)

  const okx = read('src/lib/okx.ts')
  check('okx — instruments 캐시 v2', okx.includes("tcapp.instruments.v2"))
  check('okx — cat 1·3·4 모두 포함', okx.includes("row.instCategory === '1' || row.instCategory === '3' || row.instCategory === '4'"))
  check('okx — assetClassFromOkx 로 자산군 부여', okx.includes('assetClassFromOkx(row.instId, row.instCategory)'))
  const picker = read('src/components/CoinPicker.tsx')
  check('CoinPicker — 자산군 카테고리 칩', picker.includes('data-picker-cat') && picker.includes("key: 'macro', label: ASSET_CLASS_LABEL.macro"))
  check('CoinPicker — 주식·원자재 클래스 표시', picker.includes('data-coin-class') && picker.includes('coin-row-class'))
  const chart = read('src/components/ChartScreen.tsx')
  check('ChartScreen — 전통자산 빠른 칩', chart.includes('TRADITIONAL_QUICK.map') && chart.includes('data-traditional-chip'))
  check('ChartScreen — 전체 종목 피커', chart.includes('전체 종목') && chart.includes('data-open-picker'))
  check('ChartScreen — 1탭 모의매매 버튼', chart.includes('data-chart-demo') && chart.includes('onOpenDemo'))
  const market = read('src/hooks/useMarket.tsx')
  check('useMarket — 전통자산 초기 목록 + 카테고리 등록', market.includes('ALL_STATIC_SYMBOLS') && market.includes('registerInstruments(list)'))
}

/* ------------------------------------------------------------ 2. 데모 트레이딩 엔진 */

function demoEngineTests(): void {
  const now = 1_800_000_000_000
  const fresh = emptyDemoAccount(now)
  eq('데모 — 시작 잔고 10,000', fresh.balance, DEMO_START_BALANCE)
  eq('데모 — 시작 잔고 상수', DEMO_START_BALANCE, 10_000)
  check('데모 — 레버리지 선택지 1~100x', DEMO_LEVERAGES.includes(1) && DEMO_LEVERAGES.includes(10) && DEMO_LEVERAGES.includes(100))

  // 롱 10x · 증거금 1,000 @ 100
  const opened = openDemoPosition(fresh, { instId: 'XAU-USDT-SWAP', side: 'long', leverage: 10, margin: 1000, price: 100 }, now + 1)
  check('데모 — 롱 진입 성공', Boolean(opened.position) && !opened.error)
  eq('데모 — 진입 후 가용 잔고 9,000', opened.account.balance, 9000)
  eq('데모 — 포지션 수량 = 1000×10/100', opened.position?.size, 100)
  eq('데모 — 청산가 롱 10x @100 = 90', demoLiquidationPrice(100, 'long', 10), 90)
  eq('데모 — 청산가 숏 10x @100 = 110', demoLiquidationPrice(100, 'short', 10), 110)
  near('데모 — 롱 +10% 가격 → +100% ROI', demoPositionPnl(opened.position!, 110).roiPct, 100)
  near('데모 — 롱 +10% 가격 → +1,000 USDT', demoPositionPnl(opened.position!, 110).pnl, 1000)
  near('데모 — 롱 -10% 가격 → -1,000 USDT', demoPositionPnl(opened.position!, 90).pnl, -1000)
  near('데모 — 손실은 증거금 초과 불가', demoPositionPnl(opened.position!, 1).pnl, -1000)
  eq('데모 — 총 자산(10% 상승)', demoEquity(opened.account, { 'XAU-USDT-SWAP': { last: 110 } }), 11000)
  eq('데모 — 미실현 손익 합계', demoOpenPnl(opened.account, { 'XAU-USDT-SWAP': { last: 110 } }), 1000)

  // 수동 청산 — 110 에 청산하면 +1,000 → 10,000
  const closed = closeDemoPosition(opened.account, opened.position!.id, 110, 'manual', now + 2)
  check('데모 — 청산 성공', Boolean(closed.closed))
  eq('데모 — 청산 손익 +1,000', closed.closed?.pnl, 1000)
  near('데모 — 청산 ROI +100%', closed.closed?.roiPct, 100)
  eq('데모 — 청산 후 잔고 11,000 (증거금+수익)', closed.account.balance, 11000)
  eq('데모 — 청산 후 포지션 0', closed.account.positions.length, 0)
  eq('데모 — 청산 기록 1건', closed.account.history.length, 1)
  eq('데모 — 청산 후 통계', demoStats(closed.account), { trades: 1, wins: 1, winRate: 100, realizedPnl: 1000, returnPct: 10 })
  eq('데모 — 손실 청산 후 잔고 (9,000+1,000-1,000)', closeDemoPosition(opened.account, opened.position!.id, 90, 'manual', now + 2).account.balance, 9000)

  // 숏 — 90 에 청산하면 +1,000
  const shortOpen = openDemoPosition(fresh, { instId: 'BTC-USDT-SWAP', side: 'short', leverage: 10, margin: 1000, price: 100 }, now + 3)
  const shortClose = closeDemoPosition(shortOpen.account, shortOpen.position!.id, 90, 'manual', now + 4)
  eq('데모 — 숏 하락 손익 +1,000', shortClose.closed?.pnl, 1000)

  // 강제청산 — 롱 10x @100, 가격 89 → 청산가 90 에 강제청산(-1,000)
  const liq = settleDemoLiquidations(opened.account, { 'XAU-USDT-SWAP': { last: 89 } }, now + 5)
  eq('데모 — 강제청산 1건', liq.liquidated.length, 1)
  eq('데모 — 강제청산 이유', liq.liquidated[0]?.reason, 'liquidation')
  eq('데모 — 강제청산 청산가 90', liq.liquidated[0]?.exit, 90)
  eq('데모 — 강제청산 손익 -1,000', liq.liquidated[0]?.pnl, -1000)
  eq('데모 — 강제청산 후 잔고 9,000', liq.account.balance, 9000)
  eq('데모 — 강제청산 후 포지션 0', liq.account.positions.length, 0)
  eq('데모 — 청산 이유 라벨', demoCloseReasonLabel('liquidation'), '강제청산')
  // 청산가 미도달이면 그대로
  const safe = settleDemoLiquidations(opened.account, { 'XAU-USDT-SWAP': { last: 95 } }, now + 6)
  eq('데모 — 청산가 전에는 유지', safe.liquidated.length, 0)
  eq('데모 — 유지 시 포지션 1', safe.account.positions.length, 1)

  // 검증 에러
  eq('데모 — 최소 증거금 미만', openDemoPosition(fresh, { instId: 'BTC-USDT-SWAP', side: 'long', leverage: 10, margin: DEMO_MIN_MARGIN - 1, price: 100 }).error, 'bad_margin')
  eq('데모 — 잔고 초과', openDemoPosition(fresh, { instId: 'BTC-USDT-SWAP', side: 'long', leverage: 10, margin: 10_001, price: 100 }).error, 'insufficient')
  eq('데모 — 레버리지 0', openDemoPosition(fresh, { instId: 'BTC-USDT-SWAP', side: 'long', leverage: 0, margin: 100, price: 100 }).error, 'bad_leverage')
  eq('데모 — 레버리지 101', openDemoPosition(fresh, { instId: 'BTC-USDT-SWAP', side: 'long', leverage: 101, margin: 100, price: 100 }).error, 'bad_leverage')
  eq('데모 — 가격 없음', openDemoPosition(fresh, { instId: 'BTC-USDT-SWAP', side: 'long', leverage: 10, margin: 100, price: 0 }).error, 'bad_price')
  check('데모 — 에러 문구 존재', demoErrorMessage('insufficient').includes('부족'))

  // localStorage 저장/복원
  const store = new Map<string, string>()
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
  writeDemoAccount(opened.account, storage)
  const restored = readDemoAccount(storage)
  eq('데모 — 저장/복원 잔고', restored.balance, 9000)
  eq('데모 — 저장/복원 포지션', restored.positions.length, 1)
  eq('데모 — 저장/복원 종목', restored.positions[0]?.instId, 'XAU-USDT-SWAP')
  eq('데모 — 초기화', resetDemoAccount(now).balance, 10_000)
  eq('데모 — 깨진 저장값은 초기 계좌', readDemoAccount({ getItem: () => '{broken' }).balance, 10_000)

  const sheet = read('src/components/DemoTradingSheet.tsx')
  check('DemoTradingSheet — 가상 연습장 + BloFin 데모 계정(v0.19.0 복귀)', sheet.includes('data-demo-sheet') && sheet.includes('data-demo-hero') && sheet.includes('data-demo-bf') && /blofin/i.test(sheet))
  check('DemoTradingSheet — 롱/숏 1탭 주문', sheet.includes('data-demo-long') && sheet.includes('data-demo-short'))
  check('DemoTradingSheet — 레버리지·증거금·청산·초기화', sheet.includes('data-demo-lev') && sheet.includes('data-demo-margin') && sheet.includes('data-demo-close') && sheet.includes('data-demo-reset'))
  check('DemoTradingSheet — 실시간 시세 OKX', sheet.includes('useMarket()') && sheet.includes('prices[instId]'))
  check('DemoTradingSheet — BloFin 데모 연결 폼(v0.19.0 복귀)', sheet.includes('data-demo-connect-submit') && sheet.includes('connectBloFinDemo') && sheet.includes('data-demo-bf'))
  const wallet = read('src/components/WalletScreen.tsx')
  check('WalletScreen — 데모 트레이딩 1탭 진입 카드', wallet.includes('data-wallet-demo-entry') && wallet.includes('onOpenDemo'))
  const app = read('src/App.tsx')
  check('App — DemoTradingSheet 연결 (차트·지갑)', app.includes('<DemoTradingSheet') && app.includes('initialInstId={instId}') && app.includes('setDemoOpen(true)') && app.includes('onOpenDemo={(side) => {'))
  const css = read('src/styles/v140.css')
  check('v140.css — 데모 시트 스타일', css.includes('.demo-hero') && css.includes('.demo-side-btn') && css.includes('.live-fill-card') && css.includes('.wk-king'))
  check('styles.css — v140.css import', read('src/styles.css').includes("@import './styles/v140.css';"))
}

/* ------------------------------------------------------------ 3. BloFin 데모 API 어댑터 */

function demoApiTests(): void {
  check('BloFin — 데모 REST 주소', BLOFIN_DEMO_REST_BASE === 'https://demo-trading-openapi.blofin.com')
  check('BloFin — 공개 WS 주소 (프로덕션·데모)', BLOFIN_WS_PUBLIC === 'wss://openapi.blofin.com/ws/public' && BLOFIN_WS_PUBLIC_DEMO === 'wss://demo-trading-openapi.blofin.com/ws/public')
  eq('BloFin — 데모 주문 경로', BLOFIN_DEMO_ENDPOINTS.placeOrder, '/api/v1/trade/order')
  eq('BloFin — 데모 청산 경로', BLOFIN_DEMO_ENDPOINTS.closePosition, '/api/v1/trade/close-position')
  eq('BloFin — 데모 레버리지 경로', BLOFIN_DEMO_ENDPOINTS.setLeverage, '/api/v1/account/set-leverage')

  eq('데모 API — 연결 파싱', parseBloFinDemoConnection({ connected: true, keyLabel: 'abcd••••••wxyz', uid: '6114', updatedAt: '2026-12-22T03:00:00.000Z' }).connected, true)
  eq('데모 API — 미연결', parseBloFinDemoConnection({ connected: false }).connected, false)
  const snap = parseBloFinDemoSnapshot({
    totalEquity: '10000',
    available: '9500',
    unrealizedPnl: '-12.5',
    currency: 'USDT',
    positions: [{ positionId: 'p1', instId: 'BTC-USDT', positionSide: 'net', positions: '2', averagePrice: '60000', leverage: '10', unrealizedPnl: '-12.5', margin: '120' }],
    syncedAt: '2026-12-22T03:00:00.000Z',
  })
  eq('데모 API — 스냅샷 파싱 equity', snap?.totalEquity, 10000)
  eq('데모 API — 스냅샷 파싱 포지션', snap?.positions.length, 1)
  eq('데모 API — 스냅샷 포지션 롱', snap?.positions[0]?.side, 'long')
  check('데모 API — 에러 문구', bloFinDemoErrorMessage('NOT_CONNECTED').includes('연결'))

  const client = read('src/lib/exchanges/blofinDemoApi.ts')
  check('데모 API 클라이언트 — 도쿄 리전 고정', client.includes('forceFunctionRegion=${BLOFIN_DEMO_REGION}') && client.includes("'ap-northeast-1'"))
  check('데모 API 클라이언트 — 시크릿을 브라우저 저장소에 저장하지 않음', !client.includes('localStorage') && !client.includes('sessionStorage'))
  check('데모 API 클라이언트 — 서버가 준 값만 파싱', client.includes('parseBloFinDemoConnection') && client.includes('parseBloFinDemoSnapshot'))

  const fn = read('supabase/functions/blofin-demo/index.ts')
  check('blofin-demo — 데모 REST 주소 사용', fn.includes("'https://demo-trading-openapi.blofin.com'"))
  check('blofin-demo — CORS 화이트리스트 래퍼', fn.includes('serveWithCors(req, handleRequest)') && fn.includes("from '../_shared/security.ts'"))
  check('blofin-demo — DB 레이트리밋', fn.includes('hitRateLimit(') && fn.includes('rateLimitedResponse(limit, json)'))
  check('blofin-demo — 유저 JWT + auth.identities 디스코드 ID', fn.includes('/auth/v1/user') && fn.includes('discordIdOfIdentity(user)') && !fn.includes('user_metadata'))
  check('blofin-demo — 키 검증·주문·청산·레버리지 문서 경로', fn.includes("'/api/v1/user/query-apikey'") && fn.includes("'/api/v1/trade/order'") && fn.includes("'/api/v1/trade/close-position'") && fn.includes("'/api/v1/account/set-leverage'"))
  check('blofin-demo — 교차·단방향 시장가', fn.includes("marginMode: 'cross'") && fn.includes("positionSide: 'net'") && fn.includes("orderType: 'market'"))
  check('blofin-demo — 계약 수량(contractValue·lotSize·minSize)', fn.includes('contractValue') && fn.includes('lotSize') && fn.includes('minSize') && fn.includes('below_min_size'))
  check('blofin-demo — 자격증명 AES-256-GCM 암호문', fn.includes('AES-GCM') && fn.includes('encryptCreds') && fn.includes('decryptCreds'))
  const jsonCalls: string[] = []
  for (let idx = fn.indexOf('Response.json('); idx !== -1; idx = fn.indexOf('Response.json(', idx + 1)) {
    let depth = 0
    let i = idx + 'Response.json('.length
    const start = i
    for (; i < fn.length; i += 1) {
      if (fn[i] === '(') depth += 1
      else if (fn[i] === ')') {
        if (depth === 0) break
        depth -= 1
      }
    }
    jsonCalls.push(fn.slice(start, i))
  }
  check('blofin-demo — 응답 본문에 시크릿/암호문 미포함', jsonCalls.length > 0 && jsonCalls.every((body) => !/(secretKey|passphrase|credentials_enc|credentialsEnc)/.test(body)), jsonCalls.filter((b) => /(secretKey|passphrase|credentials_enc|credentialsEnc)/.test(b)).map((b) => b.slice(0, 120)))
  check('blofin-demo — service_role DB 헬퍼 + auth.role 아님', fn.includes('restHeaders()') && fn.includes('PICKT_SERVICE_KEY'))
}

/* ------------------------------------------------------------ 4. 실시간 체결 감지 */

function fill(tradeId: string, ts: number, instId = 'XAU-USDT', side = 'buy', leverage = '10', positionSide = 'long'): BloFinFill {
  return { instId, tradeId, orderId: `o-${tradeId}`, fillPrice: '3627.9', fillSize: '2', side, positionSide, leverage, ts: String(ts) }
}

function liveFillTests(): void {
  const f1 = fill('t1', 1000)
  const f2 = fill('t2', 2000, 'NVDA-USDT')
  const base = detectNewFills(null, [f2, f1])
  check('체결 감지 — 첫 스냅샷은 기준선', base.baseline && base.fresh.length === 0)
  eq('체결 감지 — 기준선 tradeId 집합', [...base.next].sort(), ['t1', 't2'])
  eq('체결 감지 — 같은 체결 재확인 0건', detectNewFills(base.next, [f2, f1]).fresh.length, 0)
  const f3 = fill('t3', 3000, 'TSLA-USDT', 'sell', '10', 'net')
  const next = detectNewFills(base.next, [f3, f2, f1])
  eq('체결 감지 — 새 체결 1건', next.fresh.map((x) => x.tradeId), ['t3'])
  eq('체결 감지 — 기준선 아님', next.baseline, false)
  check('체결 감지 — 다음 집합에 t3 포함', next.next.has('t3'))
  // 여러 건이면 오래된 순 정렬
  const many = detectNewFills(base.next, [fill('t5', 5000), fill('t4', 4000), f1])
  eq('체결 감지 — 오래된 순 정렬', many.fresh.map((x) => x.tradeId), ['t4', 't5'])
  // tradeId 없는 항목은 무시
  eq('체결 감지 — id 없음 무시', fillIdsOf([{ ...f1, tradeId: '' }, f2]).length, 1)

  eq('체결 라벨 — 롱', liveFillLabelOf(f1), 'XAU-USDT 롱 10x')
  eq('체결 라벨 — 숏', liveFillLabelOf(f3), 'TSLA-USDT 숏 10x')
  check('체결 토스트 — 새 체결 문구', liveFillToastMessage(f1).startsWith('새 체결 · XAU-USDT 롱 10x · '))
  eq('체결 — Groon 차트 종목', liveFillGroonInstId({ instId: 'NVDA-USDT' }), 'NVDA-USDT-SWAP')
  eq('체결 — 한글 이름(금)', liveFillNameOf({ instId: 'XAU-USDT' }), '금')

  // v0.14.0 — 열린 포지션 0건이어도 30초 체결 감시
  eq('체결 감시 — 간격 30초', BLOFIN_FILL_WATCH_MS, 30_000)
  check('체결 감시 — 연동+활성+보임이면 true', shouldWatchBloFinFills({ connected: true, active: true, hidden: false }))
  check('체결 감시 — 미연동 false', !shouldWatchBloFinFills({ connected: false, active: true, hidden: false }))
  check('체결 감시 — 숨김 false', !shouldWatchBloFinFills({ connected: true, active: true, hidden: true }))
  check('체결 감시 — 비활성 false', !shouldWatchBloFinFills({ connected: true, active: false, hidden: false }))
  eq('체결 감시 — 지연 계산', nextBloFinFillWatchDelay({ connected: true, active: true, hidden: false }, 1000, 5000), BLOFIN_FILL_WATCH_MS - 4000)
  eq('체결 감시 — 미감시 null', nextBloFinFillWatchDelay({ connected: true, active: false, hidden: false }, 1000, 5000), null)
  check('체결 감시 — 포커스 즉시', shouldWatchFillsOnFocus({ connected: true, active: true, hidden: false }, 0, 10_000))
  check('체결 감시 — 포커스 직후 스킵', !shouldWatchFillsOnFocus({ connected: true, active: true, hidden: false }, 10_000, 11_000))
  eq('폴링 간격 — 포지션 있으면 20초', bloFinPollIntervalMs(1), BLOFIN_POLL_INTERVAL_MS)
  eq('폴링 간격 — 포지션 0이면 30초', bloFinPollIntervalMs(0), BLOFIN_FILL_WATCH_MS)

  // 클라이언트 훅·지갑 배선
  const hook = read('src/hooks/useBloFinLiveFills.ts')
  check('useBloFinLiveFills — 기준선·중복 방지', hook.includes('detectNewFills') && hook.includes('seenRef') && hook.includes('lastIdRef'))
  const wallet = read('src/components/WalletScreen.tsx')
  check('WalletScreen — v0.19.0 BloFin 체결 훅·카드·폴링 복귀', wallet.includes('useBloFinLiveFills(') && wallet.includes('data-live-fill-card') && wallet.includes('shouldWatchBloFinFills'))
  check('체결 감시 훅·라이브러리 보존(v0.18.0)', read('src/hooks/useBloFinLiveFills.ts').includes('detectNewFills') && read('src/lib/exchanges/liveSync.ts').includes('shouldWatchBloFinFills'))

  // 서버 증분 감지 (blofin-sync)
  const sync = read('supabase/functions/blofin-sync/index.ts')
  check('blofin-sync — 증분 체결 감지 함수', sync.includes('detectFreshFills') && sync.includes('notifyFreshFills') && sync.includes('claimFillNotify'))
  check('blofin-sync — compare-and-set 중복 발송 0건', sync.includes('last_notified_fill_id=eq.') && sync.includes('last_notified_fill_id=is.null') && sync.includes("Prefer: 'return=representation'"))
  check('blofin-sync — 첫 동기화는 기준선만', sync.includes('baseline') && sync.includes('기준선으로만 저장하고 알리지 않는다'))
  check('blofin-sync — send-push 호출 (M3 kind·author 포함)', sync.includes('/functions/v1/send-push') && sync.includes("kind: 'blofin_fill'") && sync.includes('tag: `fill-${newest.tradeId}`'))
  check('blofin-sync — 본인 + 팔로워 대상', sync.includes('fillPushTargets(author, userId)') && sync.includes('ids.add(selfUserId)'))
  check('blofin-sync — CORS·레이트리밋 유지', sync.includes('serveWithCors(req, handleRequest)') && sync.includes('hitRateLimit('))
  const syncCode = sync.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  check('blofin-sync — user_metadata 미사용 · identities 기준', syncCode.includes('discordIdOfIdentity(user)') && !syncCode.includes('user_metadata'))
  check('blofin-sync — handleSync 에 userId 전달', sync.includes("handleSync(discordId, String(user.id))"))
  const sendPush = read('supabase/functions/send-push/index.ts')
  check('send-push — M3 쿨다운·상한 그대로', sendPush.includes('PUSH_TAG_DEDUPE_SEC') && sendPush.includes('PUSH_AUTHOR_COOLDOWN_SEC') && sendPush.includes('PUSH_GLOBAL_MINUTE_LIMIT'))
}

/* ------------------------------------------------------------ 5. 주간 실체결 수익왕 */

function signal(partial: Partial<SignalItem> & Pick<SignalItem, 'id' | 'author'>): SignalItem {
  return {
    kind: 'signal',
    instId: 'BTC-USDT-SWAP',
    side: 'long',
    entry: 100,
    tp: 110,
    sl: 90,
    leverage: 10,
    note: '',
    createdAt: 1_800_000_000_000,
    status: 'open',
    isVerifiedTrade: true,
    verifiedExchange: 'blofin',
    exchangeFillId: `blofin:fill:${partial.id}`,
    ...partial,
  }
}

function weeklyTests(): void {
  // 2026-12-22 12:00 KST = 03:00 UTC
  const now = Date.UTC(2026, 11, 22, 3, 0, 0)
  const window = weeklyKingWindow(now)
  eq('주간 — 창 7일', window.days, 7)
  eq('주간 — 시작은 7일 전 KST 00:00', window.start, kstDayStart(now) - 6 * 86_400_000)
  eq('주간 — KST 00:00 은 UTC 15:00 전날', kstDayStart(now), Date.UTC(2026, 11, 21, 15, 0, 0))
  eq('주간 — 끝은 now', window.end, now)

  const inWin = now - 3600_000
  const old = window.start - 1
  const prices: Record<string, Pick<Ticker, 'last'> | undefined> = { 'BTC-USDT-SWAP': { last: 110 }, 'ETH-USDT-SWAP': { last: 95 } }

  const a1 = signal({ id: 'a1', author: '불도저', instId: 'BTC-USDT-SWAP', createdAt: inWin, status: 'closed', closePrice: 110, closedAt: inWin + 1000 }) // +100%
  const a2 = signal({ id: 'a2', author: '불도저', instId: 'ETH-USDT-SWAP', createdAt: inWin, side: 'short', status: 'closed', closePrice: 95, closedAt: inWin + 2000 }) // +50%
  const b1 = signal({ id: 'b1', author: '고래', instId: 'BTC-USDT-SWAP', createdAt: inWin, status: 'closed', closePrice: 99, closedAt: inWin + 1000 }) // -10%
  const noFill = signal({ id: 'nf', author: '고래', instId: 'BTC-USDT-SWAP', createdAt: inWin, exchangeFillId: null })
  const notVerified = signal({ id: 'nv', author: '수동', createdAt: inWin, isVerifiedTrade: false, verifiedExchange: null, exchangeFillId: null })
  const stale = signal({ id: 'old', author: '옛날', createdAt: old })
  const hiddenAuthor = signal({ id: 'h1', author: '비밀', createdAt: inWin, status: 'closed', closePrice: 110 })

  check('주간 — 조건: 실체결+fillId+창 안', isWeeklyKingSignal(a1, window))
  check('주간 — fillId 없으면 제외', !isWeeklyKingSignal(noFill, window))
  check('주간 — 수동 타점 제외', !isWeeklyKingSignal(notVerified, window))
  check('주간 — 7일 전 글 제외', !isWeeklyKingSignal(stale, window))

  const rows = buildWeeklyKings([a1, a2, b1, noFill, notVerified, stale, hiddenAuthor], prices, {
    now,
    hiddenAuthors: ['비밀'],
    viewerName: '나',
  })
  eq('주간 — 집계 작성자', rows.map((r) => r.author), ['불도저', '고래'])
  eq('주간 — 1위 순위', rows[0]?.rank, 1)
  eq('주간 — 1위 거래 횟수 2', rows[0]?.count, 2)
  near('주간 — 1위 누적 ROI +150%', rows[0]?.roiTotal, 150)
  eq('주간 — 1위 승률 100%', rows[0]?.winRate, 100)
  eq('주간 — 2위 승률 0%', rows[1]?.winRate, 0)
  check('주간 — 숨김 유저 데이터 0건 노출', !rows.some((r) => r.author === '비밀'))
  // 본인 숨김 설정은 본인에게는 보인다
  const ownRows = buildWeeklyKings([hiddenAuthor], prices, { now, hiddenAuthors: ['비밀'], viewerName: '비밀' })
  eq('주간 — 숨김 유저 본인에게는 보임', ownRows.map((r) => r.author), ['비밀'])
  check('주간 — 빈 데이터면 빈 배열(가짜 랭커 금지)', buildWeeklyKings([notVerified, stale], prices, { now }).length === 0)
  check('주간 — 한 줄 요약', weeklyKingSub(rows[0]).includes('거래 2회') && weeklyKingSub(rows[0]).includes('누적 ROI +150.0%'))
  eq('주간 — 종료 0건 승률 null', buildWeeklyKings([signal({ id: 'open1', author: '보유', createdAt: inWin })], prices, { now })[0]?.winRate, null)

  const sheet = read('src/components/RankingSheet.tsx')
  check('RankingSheet — 주간 수익왕 탭', sheet.includes('data-rank-tab="weekly"') && sheet.includes('주간 수익왕'))
  check('RankingSheet — 왕관·ROI·승률·거래 횟수', sheet.includes('WeeklyKingCard') && sheet.includes('Crown') && sheet.includes('weeklyKingSub(row)'))
  check('RankingSheet — 빈 상태 BloFin CTA(v0.19.0 복귀)', sheet.includes('data-weekly-empty') && sheet.includes('data-weekly-cta') && sheet.includes('블로핀'))
  check('RankingSheet — 숨김 유저 필터 전달', sheet.includes('hiddenAuthors,') && sheet.includes('viewerName: name'))
}

/* ------------------------------------------------------------ 6. SQL · 보안 유지 */

function sqlTests(): void {
  const sql = read('supabase/v140_blofin_api.sql')
  const schema = read('supabase/schema.sql')
  check('v140 SQL — 체결 알림 추적 컬럼 3종', sql.includes('last_notified_fill_id') && sql.includes('last_notified_fill_ts') && sql.includes('last_fill_notified_at'))
  check('v140 SQL — blofin_demo_accounts 서버 전용', sql.includes('create table if not exists public.blofin_demo_accounts') && sql.includes('enable row level security') && sql.includes('revoke all on table public.blofin_demo_accounts from anon') && sql.includes('revoke all on table public.blofin_demo_accounts from authenticated') && sql.includes('grant select, insert, update, delete on table public.blofin_demo_accounts to service_role'))
  check('v140 SQL — 주간 실체결 부분 인덱스', sql.includes('feed_items_verified_weekly_idx') && sql.includes('where is_verified_trade = true and exchange_fill_id is not null'))
  check('schema.sql — v0.14.0 병합', schema.includes('v0.14.0 — BloFin API 4종 기반') && schema.includes('blofin_demo_accounts') && schema.includes('last_notified_fill_id'))
  check('v140 SQL — 클라이언트가 새 테이블에 접근 불가(정책 없음)', !sql.includes('create policy') && sql.includes('정책 없음'))

  // 보안 회귀 방지 — v0.13.0 규칙 유지
  const security = read('supabase/functions/_shared/security.ts')
  check('보안 유지 — CORS 화이트리스트 유지', security.includes('ALLOWED_ORIGINS') && security.includes("'https://groon-steel.vercel.app'") && security.includes("'https://0velo.github.io'"))
  const wallet = read('src/components/WalletScreen.tsx')
  check('보안 유지 — 실체결 숨김 필터 그대로(지갑 BloFin 공유 UI 제거)', read('src/components/FeedScreen.tsx').includes('isVerifiedHiddenFromViewer') && read('src/components/RankingSheet.tsx').includes('filterSignalsForViewer'))
  const sheet = read('src/components/DemoTradingSheet.tsx')
  check('데모 시트 — BloFin 데모 API 키 입력(v0.19.0 복귀)', sheet.includes('type="password"') && sheet.includes('apiKey') && sheet.includes('connectBloFinDemo'))
  // 데모 연습장은 서버 포인트·지갑을 건드리지 않는다
  check('데모 — point_wallets/서버 저장 미사용', !read('src/lib/demoTrading.ts').includes('supabase') && !sheet.includes('point_wallets'))
}

/* ------------------------------------------------------------ 7. 버전 · 스크립트 */

function versionTests(): void {
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.19.0', pkg.version, '0.19.0')
  check('test 스크립트에 test:v140 포함', pkg.scripts.test.includes('test:v140'))
  check('test:v140 — tests/v140.test.ts', pkg.scripts['test:v140']?.includes('tests/v140.test.ts') ?? false)
  check('sw.js — 캐시 groon-v0.19.0', read('public/sw.js').includes("const CACHE = 'groon-v0.19.0'"))
  check('docs/sw.js — 캐시 groon-v0.19.0', read('docs/sw.js').includes("const CACHE = 'groon-v0.19.0'"))
}

function main(): void {
  symbolTests()
  demoEngineTests()
  demoApiTests()
  liveFillTests()
  weeklyTests()
  sqlTests()
  versionTests()

  if (failures > 0) {
    console.error(`\n${failures} of ${checks} checks failed`)
    process.exit(1)
  }
  console.log(`v140: ${checks} checks passed`)
}

main()
