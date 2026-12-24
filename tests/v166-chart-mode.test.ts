/* Groon v0.18.1 — 📈 차트 탭 [쉬운 | 프로] 모드 토글 + Lighter 완전 제거
 *
 *  ① chartMode.ts: localStorage 키(tcapp.chartMode.v1) · 신규 기본 'easy' · 쉬운 기간 3종(1h/1d/1w) ·
 *     0원 규칙 기반 1줄 요약 · 톤
 *  ② easyChart.ts: 종가 시리즈(최근 120점) · 실시간 가격 덮기 · 부드러운 곡선(Catmull-Rom) ·
 *     그라데이션 영역 path · 툴팁용 근접 점 · 가격/시각 표기
 *  ③ 화면: ChartScreen [쉬운 | 프로] 세그먼트 · 쉬운 화면(EasyChartView + EasyPriceChart SVG) ·
 *     큰 행동 버튼 2개 → 무료 데모 연습장(DemoPracticeCard / DemoTradingSheet) · 자동 주문 없음
 *  ④ 프로 모드: 기존 캔들 차트·RSI·그리기·타임프레임·전체 지표 100% 유지 · v0.16.1 세로 스크롤 핫픽스 유지
 *  ⑤ Lighter·WalletConnect 완전 제거 — 컴포넌트/모듈/WASM/Edge Function/CSS/테스트/의존성/CSP
 *  ⑥ 버전: package.json 0.18.1 · sw.js 캐시 groon-v0.18.1 · test:v166 등록
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CHART_MODE_KEY,
  DEFAULT_CHART_MODE,
  DEFAULT_EASY_TIMEFRAME,
  EASY_FLAT_CHANGE_PCT,
  EASY_TIMEFRAMES,
  EASY_TIMEFRAME_OPTIONS,
  EASY_VOLATILE_CHANGE_PCT,
  buildEasySummary,
  easySummaryTone,
  isChartMode,
  isEasyTimeframe,
  readChartMode,
  resolveEasyTimeframe,
  writeChartMode,
} from '../src/lib/chartMode'
import {
  EASY_CHART_PADDING,
  EASY_SERIES_MAX_POINTS,
  buildEasySeries,
  easyAreaPath,
  easySeriesTone,
  formatEasyPointTime,
  formatEasyPrice,
  nearestPointIndex,
  scaleEasySeries,
  smoothPath,
} from '../src/lib/easyChart'
import type { Candle, TimeframeKey } from '../src/lib/types'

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

class FakeStorage {
  private map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

function makeCandles(closes: number[]): Candle[] {
  return closes.map((close, i) => ({
    time: 1_800_000_000 + i * 3600,
    open: close,
    high: close,
    low: close,
    close,
    volume: 1,
  }))
}

/* ------------------------------------------------------------ 1. 모드 상수 · 저장소 */

function chartModeTests(): void {
  eq('저장 키 = tcapp.chartMode.v1', CHART_MODE_KEY, 'tcapp.chartMode.v1')
  eq('신규 기본값 = easy (쉬운)', DEFAULT_CHART_MODE, 'easy')
  eq('쉬운 기간 3종 = 1h/1d/1w', EASY_TIMEFRAMES, ['1h', '1d', '1w'])
  eq(
    '쉬운 기간 버튼 라벨 = 1시간/1일/1주',
    EASY_TIMEFRAME_OPTIONS.map((o) => o.label),
    ['1시간', '1일', '1주'],
  )
  eq('쉬운 기본 기간 = 1d', DEFAULT_EASY_TIMEFRAME, '1d')
  eq('변동 임계값 5%', EASY_VOLATILE_CHANGE_PCT, 5)
  eq('보합 임계값 0.3%', EASY_FLAT_CHANGE_PCT, 0.3)

  check('isChartMode easy/pro 만 허용', isChartMode('easy') && isChartMode('pro') && !isChartMode('EASY') && !isChartMode(null))

  const storage = new FakeStorage()
  eq('저장 없음 → easy', readChartMode(storage), 'easy')
  storage.setItem(CHART_MODE_KEY, 'pro')
  eq('pro 저장 → pro', readChartMode(storage), 'pro')
  storage.setItem(CHART_MODE_KEY, 'easy')
  eq('easy 저장 → easy', readChartMode(storage), 'easy')
  storage.setItem(CHART_MODE_KEY, 'weird')
  eq('잘못된 값 → easy', readChartMode(storage), 'easy')
  eq('storage 없음 → easy', readChartMode(null), 'easy')

  const writeStorage = new FakeStorage()
  check('writeChartMode(pro) 성공', writeChartMode('pro', writeStorage))
  eq('저장 키 그대로', writeStorage.getItem(CHART_MODE_KEY), 'pro')
  check('writeChartMode(easy) 성공', writeChartMode('easy', writeStorage))
  eq('easy 로 덮어쓰기', writeStorage.getItem(CHART_MODE_KEY), 'easy')
  check('storage 없음 → false', !writeChartMode('pro', null))
  const broken = {
    getItem(): string | null {
      throw new Error('blocked')
    },
    setItem(): void {
      throw new Error('blocked')
    },
  }
  eq('저장소 예외 getItem → easy', readChartMode(broken), 'easy')
  check('저장소 예외 setItem → false', !writeChartMode('pro', broken))

  check('isEasyTimeframe 1h/1d/1w', isEasyTimeframe('1h') && isEasyTimeframe('1d') && isEasyTimeframe('1w'))
  check('isEasyTimeframe 5m/1M 거부', !isEasyTimeframe('5m') && !isEasyTimeframe('1M') && !isEasyTimeframe(undefined))
  eq('프로 기간 5m → 쉬운 기본 1일', resolveEasyTimeframe('5m' satisfies TimeframeKey), '1d')
  eq('프로 기간 15m → 1일', resolveEasyTimeframe('15m'), '1d')
  eq('쉬운 기간 1h 유지', resolveEasyTimeframe('1h'), '1h')
  eq('쉬운 기간 1w 유지', resolveEasyTimeframe('1w'), '1w')
  eq('기간 없음 → 1일', resolveEasyTimeframe(null), '1d')
}

/* ------------------------------------------------------------ 2. 1줄 쉬운 요약 */

function summaryTests(): void {
  eq(
    '상승 · 매수세 강함',
    buildEasySummary({ changePct: 2.4, buyPct: 58 }),
    '오늘은 어제보다 오르는 중이에요. 매수세가 조금 더 강해요.',
  )
  eq(
    '하락 · 매도세 강함',
    buildEasySummary({ changePct: -2.4, buyPct: 40 }),
    '오늘은 어제보다 내리는 중이에요. 매도세가 조금 더 강해요.',
  )
  eq(
    '보합 · 비슷',
    buildEasySummary({ changePct: 0.1, buyPct: 50 }),
    '오늘은 거의 제자리에서 움직이고 있어요. 매수와 매도가 비슷해요.',
  )
  eq(
    '크게 흔들림(+5% 이상)',
    buildEasySummary({ changePct: 6.1, buyPct: 70 }),
    '지금은 위아래로 크게 흔들리는 중이에요.',
  )
  eq(
    '크게 흔들림(-5% 이하)',
    buildEasySummary({ changePct: -5.5, buyPct: 20 }),
    '지금은 위아래로 크게 흔들리는 중이에요.',
  )
  check('0.3% 경계는 상승', buildEasySummary({ changePct: 0.3, buyPct: 50 }).startsWith('오늘은 어제보다 오르는 중이에요.'))
  check('-0.3% 경계는 하락', buildEasySummary({ changePct: -0.3, buyPct: 50 }).startsWith('오늘은 어제보다 내리는 중이에요.'))
  check('4.99% 는 크게 흔들림 아님', !buildEasySummary({ changePct: 4.99, buyPct: 50 }).includes('크게 흔들리는'))

  check(
    '호가 없음 → 펀딩비 양수 = 매수세',
    buildEasySummary({ changePct: 1, fundingPct: 0.01 }).endsWith('매수세가 조금 더 강해요.'),
  )
  check(
    '호가 없음 → 펀딩비 음수 = 매도세',
    buildEasySummary({ changePct: 1, fundingPct: -0.01 }).endsWith('매도세가 조금 더 강해요.'),
  )
  check(
    '펀딩비 미미 → 비슷',
    buildEasySummary({ changePct: 1, fundingPct: 0.001 }).endsWith('매수와 매도가 비슷해요.'),
  )
  check(
    '호가 압력이 펀딩비보다 우선',
    buildEasySummary({ changePct: 1, buyPct: 60, fundingPct: -0.02 }).endsWith('매수세가 조금 더 강해요.'),
  )
  check('추세 상승 폴백', buildEasySummary({ changePct: 1, trend: 'up' }).endsWith('매수세가 조금 더 강해요.'))
  check('추세 하락 폴백', buildEasySummary({ changePct: 1, trend: 'down' }).endsWith('매도세가 조금 더 강해요.'))
  check('추세 flat 폴백', buildEasySummary({ changePct: 1, trend: 'flat' }).endsWith('매수와 매도가 비슷해요.'))

  eq('변동률 없음 → 로딩 문구', buildEasySummary({ changePct: null, buyPct: 60 }), '지금 시세를 불러오는 중이에요.')
  eq('변동률 NaN → 로딩 문구', buildEasySummary({ changePct: Number.NaN }), '지금 시세를 불러오는 중이에요.')

  eq('톤 상승', easySummaryTone({ changePct: 2.4 }), 'up')
  eq('톤 하락', easySummaryTone({ changePct: -2.4 }), 'down')
  eq('톤 보합', easySummaryTone({ changePct: 0.1 }), 'flat')
  eq('톤 변동성', easySummaryTone({ changePct: 6 }), 'volatile')
  eq('톤 변동성 음수', easySummaryTone({ changePct: -5 }), 'volatile')
  eq('톤 없음 → flat', easySummaryTone({ changePct: null }), 'flat')
}

/* ------------------------------------------------------------ 3. 라인 차트 계산 */

function easyChartTests(): void {
  const candles = makeCandles([100, 102, 101, 105, 110])
  const series = buildEasySeries(candles)
  eq('종가 시리즈', series.map((p) => p.value), [100, 102, 101, 105, 110])
  eq('시각 유지', series[0].time, candles[0].time)
  eq('실시간 가격이 마지막 점을 덮는다', buildEasySeries(candles, 111.5).at(-1)?.value, 111.5)
  eq('실시간 가격 0/NaN 은 무시', buildEasySeries(candles, 0).at(-1)?.value, 110)
  eq('실시간 가격 NaN 은 무시', buildEasySeries(candles, Number.NaN).at(-1)?.value, 110)
  eq('최대 점 개수 제한 — 최근 점만', buildEasySeries(candles, undefined, 3).map((p) => p.value), [101, 105, 110])
  eq('빈 캔들 → 빈 시리즈', buildEasySeries([]), [])
  check('기본 최대 점 120', EASY_SERIES_MAX_POINTS === 120)

  eq('상승 톤', easySeriesTone(series), 'up')
  eq('하락 톤', easySeriesTone(buildEasySeries(makeCandles([110, 105, 100]))), 'down')
  eq('보합 톤', easySeriesTone(buildEasySeries(makeCandles([100, 100]))), 'flat')
  eq('점 1개 → flat', easySeriesTone([{ time: 1, value: 10 }]), 'flat')

  const scaled = scaleEasySeries(series, 300, 200)
  eq('스케일 점 개수', scaled.length, 5)
  check('첫 점 x = 왼쪽 여백', Math.abs(scaled[0].x - EASY_CHART_PADDING.left) < 0.001)
  check('끝 점 x = 너비 - 오른쪽 여백', Math.abs(scaled.at(-1)!.x - (300 - EASY_CHART_PADDING.right)) < 0.001)
  check('y 는 위/아래 여백 안', scaled.every((p) => p.y >= EASY_CHART_PADDING.top - 0.001 && p.y <= 200 - EASY_CHART_PADDING.bottom + 0.001))
  check('높은 값일수록 y 가 작다', scaled[4].y < scaled[0].y)
  eq('빈 시리즈 → 빈 스케일', scaleEasySeries([], 300, 200), [])
  const flat = scaleEasySeries([{ time: 1, value: 50 }, { time: 2, value: 50 }], 300, 200)
  check('같은 값도 NaN 없이 중앙', flat.every((p) => Number.isFinite(p.y) && Math.abs(p.y - 100) < 20))

  eq('빈 곡선 → 빈 path', smoothPath([]), '')
  eq('점 1개 path', smoothPath([{ x: 5, y: 6 }]), 'M 5.00 6.00')
  const path = smoothPath([
    { x: 0, y: 10 },
    { x: 50, y: 20 },
    { x: 100, y: 5 },
  ])
  check('곡선은 M 으로 시작', path.startsWith('M 0.00 10.00'))
  eq('점 3개 → 큐빅 베지어 2개', (path.match(/ C /g) ?? []).length, 2)
  check('곡선에 NaN 없음', !path.includes('NaN'))

  const area = easyAreaPath(scaled, 200)
  check('영역 path 는 Z 로 닫힌다', area.trim().endsWith('Z'))
  check('영역 path 바닥은 height', area.includes('200.00'))

  const pts = [{ x: 0 }, { x: 50 }, { x: 100 }, { x: 150 }]
  eq('가까운 점 — 왼쪽', nearestPointIndex(pts, 10), 0)
  eq('가까운 점 — 중앙', nearestPointIndex(pts, 61), 1)
  eq('가까운 점 — 오른쪽', nearestPointIndex(pts, 999), 3)
  eq('빈 점 → -1', nearestPointIndex([], 10), -1)

  eq('가격 표기 — 94,210.0 → $94,210', formatEasyPrice(94210, 1), '$94,210')
  eq('가격 표기 — 소수 유지', formatEasyPrice(94210.5, 1), '$94,210.5')
  eq('가격 표기 — 소수 둘째 자리', formatEasyPrice(3456.78, 2), '$3,456.78')
  eq('가격 표기 — 소수 trailing zero 제거', formatEasyPrice(0.1, 4), '$0.1')
  eq('가격 표기 — 정수 구분', formatEasyPrice(1000, 0), '$1,000')
  eq('가격 표기 — 소형 코인', formatEasyPrice(0.04744, 6), '$0.04744')
  eq('가격 표기 — NaN', formatEasyPrice(Number.NaN, 2), '—')

  const stamp = new Date(2026, 11, 23, 9, 5).getTime() / 1000
  eq('툴팁 시각 — 1시간', formatEasyPointTime(stamp, '1h'), '12월 23일 09:05')
  eq('툴팁 시각 — 1일', formatEasyPointTime(stamp, '1d'), '12월 23일')
  eq('툴팁 시각 — 1주', formatEasyPointTime(stamp, '1w'), '2026년 12월 23일')
  eq('툴팁 시각 — NaN', formatEasyPointTime(Number.NaN, '1d'), '')
}

/* ------------------------------------------------------------ 4. 화면 연결 — ChartScreen */

function chartScreenTests(): void {
  const chart = read('src/components/ChartScreen.tsx')

  check('ChartScreen — chartMode 모듈 import', chart.includes("from '../lib/chartMode'"))
  check('ChartScreen — EasyChartView · Segmented import', chart.includes("import { EasyChartView } from './EasyChartView'") && chart.includes("import { Segmented } from './Segmented'"))
  check('ChartScreen — localStorage 읽기/쓰기', chart.includes('useState<ChartMode>(() => readChartMode())') && chart.includes('writeChartMode(next)'))
  check('ChartScreen — [쉬운 | 프로] 세그먼트', chart.includes('data-chart-mode-row') && chart.includes("label: '쉬운'") && chart.includes("label: '프로'") && chart.includes('label="차트 모드"'))
  check('ChartScreen — 쉬운 기본 기간 resolveEasyTimeframe', chart.includes('useState<TimeframeKey>(() => resolveEasyTimeframe(timeframe))'))
  check('ChartScreen — 모드별 유효 기간', chart.includes("const effectiveTimeframe = chartMode === 'easy' ? easyTimeframe : timeframe"))
  check('ChartScreen — useCandles 가 유효 기간을 쓴다', chart.includes('useCandles(instId, effectiveTimeframe)'))
  check('ChartScreen — chart-pane--easy 클래스', chart.includes("chartMode === 'easy' && 'chart-pane--easy'"))
  check('ChartScreen — 쉬운 화면은 EasyChartView', chart.includes('<EasyChartView') && chart.includes('onPickSide={handleEasySide}'))
  check('ChartScreen — 쉬운 기간은 1시간/1일/1주 로컬 상태', chart.includes('onTimeframe={setEasyTimeframe}') && chart.includes('timeframe={easyTimeframe}'))
  check('ChartScreen — 요약 데이터(24h 변동·호가·펀딩·추세) 전달', chart.includes('changePct={ticker ? ticker.changePct : null}') && chart.includes('fundingPct={depth.funding}') && chart.includes('buyPct={depth.book ? depth.book.buyPct : null}') && chart.includes('trend={analysis.trend}'))
  check('ChartScreen — 프로 헤더(가격·브리핑·타임프레임·요약·타점)는 pro 에서만', /chartMode === 'pro' \? \(\s*<>\s*<div className="quote-row">/.test(chart) && chart.includes('<MarketBriefing instId={instId} active={!hidden} items={briefingItems} fundingPct={depth.funding} />'))
  check('ChartScreen — 프로에서만 PriceChart 마운트', chart.includes("state !== 'error' && !hidden && chartMode === 'pro' ?") && chart.includes('<PriceChart'))
  check('ChartScreen — 프로 차트 그리기/RSI 등 기존 그대로', chart.includes('<DrawingToolbar') && chart.includes('showRsi={showRsi}') && chart.includes('<div className="chart-tools-dock">'))
  check('ChartScreen — 쉬운 롱/숏 → 무료 데모 연습장 방향 전달', chart.includes('onOpenDemo?.(side)') && !/lighter|walletconnect/i.test(chart))
  check('ChartScreen — LighterTradePanel/실전 스위치 제거', !chart.includes('LighterTradePanel') && !chart.includes('data-trade-mode') && !chart.includes('data-lighter-trade-panel'))
  check('ChartScreen — 차트 탭 데모 연습 카드(DemoPracticeCard) 렌더', chart.includes("import { DemoPracticeCard } from './DemoPracticeCard'") && chart.includes('<DemoPracticeCard') && chart.includes('onOpenDemo={() => onOpenDemo?.()}'))
  check('ChartScreen — chart-extra 는 데모 카드 → 호가 → 통계 → 5분예측 순', chart.indexOf('<DemoPracticeCard') > chart.indexOf('<div className="chart-extra">') && chart.indexOf('<DemoPracticeCard') < chart.indexOf('<div className="pressure">') && chart.indexOf('<div className="pressure">') < chart.indexOf('<div className="stat-strip">'))
  check('ChartScreen — chart-scroll ref 유지', chart.includes('<div className="chart-scroll" ref={scrollRef}>'))
  check('ChartScreen — 모의매매 버튼은 인자 없이 연다(이벤트 전달 방지)', chart.includes('onClick={() => onOpenDemo()}'))
}

/* ------------------------------------------------------------ 5. 화면 연결 — 쉬운 화면 · 버튼 */

function easyViewTests(): void {
  const view = read('src/components/EasyChartView.tsx')
  const line = read('src/components/EasyPriceChart.tsx')

  check('EasyChartView — 큰 가격 · 24h 등락률 배지', view.includes('data-easy-price') && view.includes('data-easy-change') && view.includes('formatEasyPrice') && view.includes('fmtPct(changePct, 1)'))
  check('EasyChartView — 쉬운 기간 버튼 3개(EASY_TIMEFRAME_OPTIONS)', view.includes('EASY_TIMEFRAME_OPTIONS.map') && view.includes('data-easy-tf-row') && view.includes('data-easy-tf={option.key}'))
  check('EasyChartView — 1줄 요약 카드 · 0원 규칙', view.includes('data-easy-summary') && view.includes('buildEasySummary(') && view.includes('easySummaryTone('))
  check('EasyChartView — 큰 행동 버튼 2개', view.includes('data-easy-actions') && view.includes('data-easy-action="long"') && view.includes('data-easy-action="short"'))
  check('EasyChartView — 버튼 문구(오를 것 같다 (롱) / 내릴 것 같다 (숏))', view.includes('오를 것 같다') && view.includes('(롱)') && view.includes('내릴 것 같다') && view.includes('(숏)'))
  check('EasyChartView — 버튼은 onPickSide(long/short) 만 호출(자동 주문 없음)', view.includes("onPickSide('long')") && view.includes("onPickSide('short')") && !view.includes('submitOrder') && !view.includes('openConfirm'))
  check('EasyChartView — 캔들 차트·RSI·그리기 없음', !view.includes("from './PriceChart'") && !view.includes('RSI') && !view.includes('DrawingToolbar') && !view.includes('lightweight-charts'))
  check('EasyChartView — 라인 차트는 SVG 컴포넌트', view.includes("import { EasyPriceChart } from './EasyPriceChart'") && view.includes('<EasyPriceChart'))

  check('EasyPriceChart — SVG 라인 · 그라데이션 채우기', line.includes('<svg') && line.includes('<linearGradient') && line.includes('easy-chart-area') && line.includes('easy-chart-line'))
  check('EasyPriceChart — 부드러운 곡선 · 영역 path', line.includes('smoothPath(') && line.includes('easyAreaPath(') && line.includes('scaleEasySeries('))
  check('EasyPriceChart — 터치/마우스 툴팁', line.includes('onPointerDown') && line.includes('onPointerMove') && line.includes('data-easy-tooltip') && line.includes('formatEasyPrice') && line.includes('formatEasyPointTime'))
  check('EasyPriceChart — 캔들·캔버스 없음', !line.includes('createChart') && !line.includes('canvas') && !line.includes('candlestick'))
  check('EasyPriceChart — 실시간 가격 반영', line.includes('buildEasySeries(candles, livePrice)'))
}

/* ------------------------------------------------------------ 6. 무료 데모 연습장 연결 + Lighter 완전 제거 */

function orderFlowTests(): void {
  const app = read('src/App.tsx')
  const demo = read('src/components/DemoTradingSheet.tsx')
  const card = read('src/components/DemoPracticeCard.tsx')

  check('App — demoInitialSide 상태', app.includes("const [demoInitialSide, setDemoInitialSide] = useState<'long' | 'short' | null>(null)"))
  check('App — ChartScreen onOpenDemo 방향 전달', app.includes('setDemoInitialSide(side === \'long\' || side === \'short\' ? side : null)'))
  check('App — DemoTradingSheet initialSide 전달 · 닫을 때 초기화', app.includes('initialSide={demoInitialSide}') && app.includes('setDemoInitialSide(null)'))
  check('App — Lighter/WalletConnect 언급 없음', !/lighter|walletconnect/i.test(app))

  check('DemoTradingSheet — initialSide prop', demo.includes("initialSide?: 'long' | 'short' | null") && demo.includes('initialSide = null'))
  check('DemoTradingSheet — 고른 방향 버튼 강조', demo.includes("cn('demo-side-btn is-long', initialSide === 'long' && 'is-suggested')") && demo.includes("cn('demo-side-btn is-short', initialSide === 'short' && 'is-suggested')"))
  check('DemoTradingSheet — 안내 문구 + 자동 주문 없음', demo.includes('data-demo-suggest-note') && demo.includes('오를 것 같다고 골랐어요') && demo.includes('내릴 것 같다고 골랐어요') && !/useEffect\([^)]*submitOrder/.test(demo))

  check('DemoPracticeCard — 무료 10,000 USDT 데모 진입 카드', card.includes('data-chart-demo-practice') && card.includes('DEMO_START_BALANCE') && card.includes('readDemoAccount()') && card.includes('무료 모의매매') && card.includes('data-demo-practice-balance') && card.includes('data-demo-practice-positions'))
  check('DemoPracticeCard — 실제 돈 0원 문구 · onOpenDemo', card.includes('실제 돈 0원') && card.includes('onOpenDemo') && card.includes('열기'))

  // ---- Lighter · WalletConnect 완전 제거
  const removedPaths = [
    'src/components/LighterTradePanel.tsx',
    'src/components/LighterBuilderSheet.tsx',
    'src/components/LighterDepositSheet.tsx',
    'src/components/WalletConnectFallback.tsx',
    'src/lib/exchanges/lighter.ts',
    'src/lib/exchanges/lighterBridge.ts',
    'src/lib/exchanges/lighterConfig.ts',
    'src/lib/exchanges/lighterSigner.ts',
    'src/lib/exchanges/lighterTicket.ts',
    'src/lib/exchanges/walletConnect.ts',
    'public/wasm',
    'docs/wasm',
    'supabase/functions/lighter-uda',
    'src/styles/v150.css',
    'src/styles/v160.css',
    'src/styles/v162.css',
    'tests/v150-lighter.test.ts',
    'tests/v160-lighter-chart.test.ts',
    'tests/v162-walletconnect.test.ts',
    'tests/v163-walletconnect-chains.test.ts',
  ]
  for (const path of removedPaths) {
    check(`제거됨 — ${path}`, !existsSync(path))
  }

  const wallet = read('src/components/WalletScreen.tsx')
  check('WalletScreen — Lighter 카드/시트 제거', !/lighter|walletconnect/i.test(wallet))
  check('WalletScreen — BloFin 잔고 카드 제거 · 데모·AlphaX 카드 유지(v0.18.0)', !wallet.includes('data-bfba-card') && !wallet.includes('BloFinConnectSheet') && wallet.includes('data-wallet-demo-entry') && wallet.includes('AlphaXUidCard'))
  const settings = read('src/components/SettingsScreen.tsx')
  check('SettingsScreen — Lighter 빌더 연동 행 제거', !/lighter|walletconnect/i.test(settings))
  check('SettingsScreen — BloFin 연동·UID 인증 행 제거(v0.18.0)', !settings.includes('data-bf-entry') && !settings.includes('data-uid-entry') && !settings.includes('BloFinConnectSheet'))

  const stylesEntry = read('src/styles.css')
  check('styles.css — v150/v160/v162.css import 제거', !stylesEntry.includes('v150.css') && !stylesEntry.includes('v160.css') && !stylesEntry.includes('v162.css'))

  const pkg = JSON.parse(read('package.json')) as { dependencies: Record<string, string>; scripts: Record<string, string> }
  check('package.json — WalletConnect 의존성 제거', !('@walletconnect/ethereum-provider' in pkg.dependencies))
  check('package.json — Lighter 전용 테스트 스크립트 제거', !('test:v150' in pkg.scripts) && !('test:v160' in pkg.scripts) && !('test:v162' in pkg.scripts) && !('test:v163' in pkg.scripts))
  check('package.json — Lighter 전용 테스트 스크립트 참조 제거', !pkg.scripts.test.includes('test:v150') && !pkg.scripts.test.includes('test:v160') && !pkg.scripts.test.includes('test:v162') && !pkg.scripts.test.includes('test:v163') && pkg.scripts.test.includes('test:v161') && pkg.scripts.test.includes('test:v166'))

  const vercel = JSON.parse(read('vercel.json')) as { headers: Array<{ headers: Array<{ key: string; value: string }> }> }
  const csp = vercel.headers[0].headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? ''
  check('vercel.json CSP — wasm-unsafe-eval 제거', !csp.includes('wasm-unsafe-eval'))
  check('vercel.json CSP — Lighter/WalletConnect/Reown 호스트 제거', !/lighter|walletconnect|reown|web3modal/i.test(csp))
  check('vercel.json CSP — 기존 앱 호스트 유지', csp.includes("script-src 'self' 'unsafe-inline'") && csp.includes('https://egvgrjrfirkoegvscohw.supabase.co') && csp.includes('wss://ws.okx.com') && csp.includes('https://api.upbit.com') && csp.includes('https://openapi.blofin.com') && csp.includes("frame-ancestors 'none'"))

  const envExample = read('.env.example')
  check('.env.example — Lighter/WalletConnect 항목 제거', !/lighter|walletconnect/i.test(envExample))
  check('.env.example — BloFin OAuth 항목 유지', envExample.includes('VITE_BLOFIN_OAUTH_CLIENT_ID'))
  const envProd = read('.env.production')
  check('.env.production — WalletConnect project id 제거', !/walletconnect|lighter/i.test(envProd))

  // 빌드 산출물(docs) — Lighter/WalletConnect 텍스트·청크·WASM 0
  check('docs — no wasm 폴더', !existsSync('docs/wasm'))
  check('public — no wasm 폴더', !existsSync('public/wasm'))
  const docFiles: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else docFiles.push(full)
    }
  }
  walk('docs')
  const textLike = docFiles.filter((f) => /\.(js|css|html|json)$/.test(f))
  const hits: string[] = []
  for (const file of textLike) {
    const body = read(file)
    if (/lighter|walletconnect|reown|web3modal/i.test(body)) hits.push(file)
  }
  eq('docs 빌드 텍스트/청크에 Lighter·WalletConnect 0', hits, [])
  check('docs/assets 에 .wasm 0개', docFiles.filter((f) => f.endsWith('.wasm')).length === 0)
  check('src 전체에 Lighter·WalletConnect 소스 0', (() => {
    const srcFiles: string[] = []
    const walkSrc = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) walkSrc(full)
        else if (/\.(ts|tsx|css)$/.test(full)) srcFiles.push(full)
      }
    }
    walkSrc('src')
    return srcFiles.every((file) => !/lighter|walletconnect|reown|wasm-unsafe-eval/i.test(read(file)))
  })())
}

/* ------------------------------------------------------------ 7. CSS — 스크롤 · 넘침 · 모노톤 */

function cssTests(): void {
  const styles = read('src/styles.css')
  const imports = [...styles.matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1])
  eq('styles.css 마지막 import 가 v170-monochrome.css', imports[imports.length - 1], 'v170-monochrome.css')
  check('v166.css 이전 v165.css 유지', imports.includes('v165.css'))
  check('v0.16.1 핫픽스 v161.css 유지 · v166.css 뒤 import', imports.indexOf('v161.css') >= 0 && imports.indexOf('v161.css') < imports.indexOf('v166.css'))
  const hotfix = read('src/styles/v161.css')
  check('v161.css — 차트 캔버스 touch-action: pan-y 그대로', hotfix.includes('touch-action: pan-y;') && hotfix.includes('.chart-stack,'))

  const css = read('src/styles/v166.css')
  check('v166.css — 모드 토글 행', css.includes('.chart-mode-row') && css.includes('.chart-mode-row .segmented'))
  check('v166.css — 쉬운 모드에서 프로 차트 본문 숨김', /\.chart-pane--easy \.chart-body\s*\{[^}]*display:\s*none;/.test(css))
  check('v166.css — 쉬운 모드에서 호가·통계·5분예측 숨김', css.includes('.chart-pane--easy .chart-extra > .pressure') && css.includes('.chart-pane--easy .chart-extra > .stat-strip') && css.includes('.chart-pane--easy .chart-extra > .quick-pred'))
  check('v166.css — 쉬운 라인 차트 세로 스크롤 보장(touch-action: pan-y)', /\.easy-chart\s*\{[^}]*touch-action:\s*pan-y;/.test(css) && /\.easy-chart-svg\s*\{[^}]*touch-action:\s*pan-y;/.test(css))
  check('v166.css — 큰 가격 · 등락률 배지', css.includes('.easy-price') && css.includes('.easy-change-badge.up') && css.includes('.easy-change-badge.down'))
  check('v166.css — 라인 카드 · 요약 카드', css.includes('.easy-chart-card') && css.includes('.easy-summary-card') && css.includes('.easy-summary-text'))
  check('v166.css — 큰 행동 버튼 2개(롱=상승 색 · 숏=하락 색)', css.includes('.easy-actions') && /\.easy-action--long\s*\{[^}]*background:\s*var\(--up\);/.test(css) && /\.easy-action--short\s*\{[^}]*background:\s*var\(--down\);/.test(css))
  check('v166.css — 툴팁 스타일', css.includes('.easy-chart-tooltip') && css.includes('transform: translateX(-50%)'))
  check('v166.css — 주문 방향 강조 링 · 안내 · 데모 카드', css.includes('is-suggested') && css.includes('.demo-suggest-note') && css.includes('.chart-demo-card') && css.includes('.chart-demo-card-text'))
  check('v166.css — Lighter 스타일 없음', !/gtp-|lighter|walletconnect/i.test(css))
  check('v166.css — 가로 넘침 방지(min-width: 0)', css.includes('min-width: 0') && css.includes('overflow: hidden'))
  check('v166.css — 좁은 화면(360px) 대응', css.includes('@media (max-width: 360px)'))
}

/* ------------------------------------------------------------ 8. 버전 */

function versionTests(): void {
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.18.1', pkg.version, '0.18.1')
  check('test 스크립트에 test:v166 포함', pkg.scripts.test.includes('test:v166'))
  check('test:v166 — tests/v166-chart-mode.test.ts', pkg.scripts['test:v166']?.includes('tests/v166-chart-mode.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.18.1', read('public/sw.js').includes("const CACHE = 'groon-v0.18.1'"))
  check('docs/sw.js — 캐시 groon-v0.18.1', read('docs/sw.js').includes("const CACHE = 'groon-v0.18.1'"))
  check('index.html — groon-version 0.18.1', read('index.html').includes('<meta name="groon-version" content="0.18.1" />'))
  check('manifest.json — version 0.18.1', read('public/manifest.json').includes('"version": "0.18.1"'))
  check('docs/index.html — groon-version 0.18.1 (빌드 산출물)', read('docs/index.html').includes('content="0.18.1"'))
}

function main(): void {
  chartModeTests()
  summaryTests()
  easyChartTests()
  chartScreenTests()
  easyViewTests()
  orderFlowTests()
  cssTests()
  versionTests()

  if (failures > 0) {
    console.error(`\n${failures} of ${checks} checks failed`)
    process.exit(1)
  }
  console.log(`v0.18.1 chart mode: ${checks} checks passed`)
}

main()
