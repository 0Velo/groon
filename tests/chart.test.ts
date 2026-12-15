/* 실시간 봉·손익비 계산 단위 테스트 — `npm run test:chart` 로 돌린다.
 *
 * OKX 웹소켓/브라우저 없이 순수 로직만 확인한다:
 *  · 틱이 들어오면 마지막 봉의 close/high/low 가 그 자리에서 움직이는가
 *  · 봉 경계를 넘으면 새 봉이 열리고, 늦게 도착한 틱은 시리즈를 되감지 않는가
 *  · candle* 채널이 business 게이트웨이로 라우팅되는가
 *  · 롱/숏 손익비 기본 손절이 1:2 로 잡히고 비율·%가 맞는가
 */
import type { Candle } from '../src/lib/types'
import { mergeCandle, tickCandle } from '../src/lib/liveCandle'
import { endpointFor } from '../src/lib/okxSocket'
import { defaultStop, pctText, ratioLabel, rrNumbers } from '../src/lib/rr'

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

const T0 = 1_765_796_400 // 2026-12-15T11:00:00Z, a 15m bar open
const BAR = 900

function candle(time: number, open: number, high: number, low: number, close: number): Candle {
  return { time, open, high, low, close, volume: 10 }
}

/* ------------------------------------------------------------ 실시간 봉 */

const forming = candle(T0, 100, 104, 99, 102)

const up = tickCandle(forming, 106, T0 + 120, BAR)
check('틱이 오면 새 봉을 만들지 않고 같은 봉을 고친다', up?.time === T0, up)
eq('close 가 틱 가격으로 바뀐다', up?.close, 106)
eq('high 가 틱까지 늘어난다', up?.high, 106)
eq('low 는 그대로', up?.low, 99)
eq('open 은 건드리지 않는다', up?.open, 100)

const down = tickCandle(forming, 96.5, T0 + 300, BAR)
eq('아래로 튀면 low 가 내려간다', down?.low, 96.5)
eq('아래로 튀어도 high 는 유지', down?.high, 104)
eq('close 는 마지막 틱', down?.close, 96.5)

const inside = tickCandle(forming, 101, T0 + 600, BAR)
eq('범위 안 틱은 close 만 바꾼다', [inside?.high, inside?.low, inside?.close], [104, 99, 101])

check('같은 가격 틱은 update 할 것이 없다(null)', tickCandle(forming, 102, T0 + 60, BAR) === null)

const boundary = tickCandle(forming, 105, T0 + BAR + 5, BAR)
eq('봉 경계를 넘으면 새 봉이 열린다', boundary?.time, T0 + BAR)
eq('새 봉 open = 직전 close', boundary?.open, 102)
eq('새 봉 high/low/close = 틱', [boundary?.high, boundary?.low, boundary?.close], [105, 102, 105])

const stale = tickCandle(forming, 120, T0 - BAR - 1, BAR)
check('한 봉보다 오래된 틱은 무시한다', stale === null, stale)

// 연속 틱: close/high/low 가 매번 갱신되고 봉은 하나로 유지된다.
let live = forming
const ticks = [103, 107.25, 105, 98.75, 101.5]
for (const price of ticks) {
  const next = tickCandle(live, price, T0 + 60, BAR)
  if (next) live = next
}
eq('연속 틱 뒤에도 봉은 하나', live.time, T0)
eq('연속 틱 close', live.close, 101.5)
eq('연속 틱 high', live.high, 107.25)
eq('연속 틱 low', live.low, 98.75)

check('가격이 0/음수면 무시', tickCandle(forming, 0, T0, BAR) === null && tickCandle(forming, -5, T0, BAR) === null)

/* --------------------------------------------------------- 소켓 캔들 병합 */

const series = [candle(T0 - BAR, 98, 101, 97, 100), forming]
const patched = mergeCandle(series, { ...forming, high: 108, close: 107, volume: 44 })
eq('같은 시각 캔들은 교체', [patched.length, patched[1].close, patched[1].high, patched[1].volume], [2, 107, 108, 44])
check('새 배열을 돌려준다', patched !== series)
const appended = mergeCandle(series, candle(T0 + BAR, 102, 103, 101, 102.5))
eq('더 새 캔들은 뒤에 붙는다', [appended.length, appended[2].time], [3, T0 + BAR])
eq('사이에 낀 캔들은 제자리 갱신', mergeCandle(series, candle(T0 - BAR, 1, 1, 1, 1))[0].close, 1)

/* ------------------------------------------------------------- 채널 라우팅 */

eq('candle 채널은 business', endpointFor('candle15m'), 'business')
eq('candle1H 도 business', endpointFor('candle1H'), 'business')
eq('tickers 는 public', endpointFor('tickers'), 'public')

/* --------------------------------------------------------------- 손익비 */

const longStop = defaultStop('long', 100, 110)
eq('롱 기본 손절은 1:2 (보상의 절반)', longStop, 95)
const shortStop = defaultStop('short', 100, 90)
eq('숏 기본 손절은 반대편 1:2', shortStop, 105)

const long = rrNumbers('long', 100, 110, longStop)
eq('롱 수익률', Number(long.profitPct.toFixed(2)), 10)
eq('롱 손실률', Number(long.lossPct.toFixed(2)), 5)
eq('롱 손익비 1:2', Number(long.ratio?.toFixed(2)), 2)
eq('손익비 표기', ratioLabel(long.ratio), '1 : 2.00')

const short = rrNumbers('short', 100, 90, shortStop)
eq('숏 수익률', Number(short.profitPct.toFixed(2)), 10)
eq('숏 손실률', Number(short.lossPct.toFixed(2)), 5)
eq('숏 손익비 1:2', Number(short.ratio?.toFixed(2)), 2)

const wide = rrNumbers('long', 100, 120, 95)
eq('목표를 늘리면 비율이 커진다', Number(wide.ratio?.toFixed(2)), 4)
eq('손실 % 표기', pctText(-wide.lossPct), '-5.00%')
eq('수익 % 표기', pctText(wide.profitPct), '+20.00%')
eq('손절=진입이면 비율 없음', ratioLabel(rrNumbers('long', 100, 110, 100).ratio), '1 : —')
eq('목표가 진입 아래인 롱은 음수 수익률', Number(rrNumbers('long', 100, 90, 105).profitPct.toFixed(2)), -10)

/* ------------------------------------------------------------------ 결과 */

if (failures) {
  console.error(`\n${failures}/${checks} checks failed`)
  process.exit(1)
}
console.log(`✓ ${checks} checks passed`)
