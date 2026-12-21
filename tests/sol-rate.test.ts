/* SOL 원화·포인트 환산 단위 테스트 — `npm run test:sol` 로 돌린다.
 *
 * v0.9.8 회귀: 1 SOL 을 OKX 달러 시세 × 1,000 = 58,900P 로 표시하던 버그.
 *  · 10P = 1원 규칙: 1 SOL = (SOL 원화 시세 × 10)P
 *  · 업비트 KRW-SOL 1순위, 실패 시 OKX 달러 시세 × 실시간 달러/원 → × 1,450 폴백
 *  · 지갑 카드·환전 시트가 함께 쓰는 solFromPoints / pointsPerSol
 */
import {
  USD_KRW_FALLBACK,
  buildSolQuote,
  cachedUpbitSolKrw,
  cachedUsdKrw,
  loadUpbitSolKrw,
  loadUsdKrw,
  parseUpbitSolKrw,
  parseUsdKrw,
  pointsFromSol,
  pointsPerSol,
  resetSolRateCache,
  solFromPoints,
  type FetchResponseLike,
  type QuoteFetcher,
} from '../src/lib/solRate'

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

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps

function ok(body: unknown): FetchResponseLike {
  return { ok: true, json: async () => body }
}
function fail(): FetchResponseLike {
  return { ok: false, json: async () => null }
}

/* ------------------------------------------------------------ 1. 응답 파싱 */

eq('업비트 KRW-SOL trade_price 파싱', parseUpbitSolKrw([{ market: 'KRW-SOL', trade_price: 79100 }]), 79100)
eq('업비트 빈 배열 → null', parseUpbitSolKrw([]), null)
eq('업비트 trade_price 0 → null', parseUpbitSolKrw([{ trade_price: 0 }]), null)
eq('업비트 이상한 응답 → null', parseUpbitSolKrw({ error: 'nope' }), null)

eq('환율 rates.KRW 파싱', parseUsdKrw({ result: 'success', rates: { KRW: 1342.236277 } }), 1342.236277)
eq('환율 rates 없음 → null', parseUsdKrw({ result: 'error' }), null)
eq('환율 KRW 0 → null', parseUsdKrw({ rates: { KRW: 0 } }), null)

/* ------------------------------------------------------------ 2. 10P = 1원 환산 */

eq('85,400원 = 854,000P', pointsPerSol(85_400), 854_000)
eq('79,100원 = 791,000P', pointsPerSol(79_100), 791_000)
eq('시세 0/음수 → 0P', [pointsPerSol(0), pointsPerSol(-1)], [0, 0])

eq('854,000P = 1 SOL', solFromPoints(854_000, 85_400), 1)
eq('791,000P = 1 SOL', solFromPoints(791_000, 79_100), 1)
check('50,000P(5,000원) = 0.0632 SOL @ 79,100원', near(solFromPoints(50_000, 79_100), 50_000 / 791_000))
check('1 SOL → 포인트 왕복', near(solFromPoints(pointsFromSol(0.5, 79_100), 79_100), 0.5))
eq('0P/음수 → 0 SOL', [solFromPoints(0, 79_100), solFromPoints(-5, 79_100)], [0, 0])

/* ------------------------------------------------------------ 3. v0.9.8 회귀 방지 */

{
  // 당시 OKX SOL-USDT ≈ 58.9달러. 예전 코드는 58.9 × 1,000 = 58,900P 로 표시했다.
  const quote = buildSolQuote({ solUsd: 58.9, usdKrw: null })
  check('업비트·환율 실패 시 달러 시세 × 1,450원 폴백', quote !== null && quote.source === 'okx-fallback')
  eq('폴백 원화 시세 = 58.9 × 1,450', Math.round(quote!.krw), Math.round(58.9 * USD_KRW_FALLBACK))
  check('폴백 포인트는 58,900P 가 아니다(854,050P)', quote!.points === 854_050 && quote!.points !== 58_900)
  check('폴백 1 SOL 은 85만P 대', quote!.points > 800_000)
}

{
  // 업비트 KRW-SOL 이 있으면 달러 시세·환율보다 항상 우선.
  const quote = buildSolQuote({ upbitKrw: 79_100, solUsd: 58.9, usdKrw: 1_342 })
  eq('업비트 우선 — 79,100원 → 791,000P', [quote!.points, quote!.source], [791_000, 'upbit'])
  check('업비트 우선 — 달러 × 환율(78,300원대)이 아니다', quote!.points !== pointsPerSol(58.9 * 1_342))
}

{
  // 업비트 실패 + 실시간 환율 성공 → OKX 달러 시세 × 실시간 환율.
  const quote = buildSolQuote({ upbitKrw: null, solUsd: 58.39, usdKrw: 1_342.23 })
  eq('OKX × 실시간 환율 소스', quote!.source, 'okx-fx')
  eq('OKX × 실시간 환율 포인트', quote!.points, Math.round(58.39 * 1_342.23 * 10))
  check('OKX × 실시간 환율 1 SOL 은 78만P 대', quote!.points > 780_000 && quote!.points < 790_000)
}

eq('시세 전부 없음 → null', buildSolQuote({ upbitKrw: null, solUsd: null, usdKrw: 1_342 }), null)
eq('시세 0/음수 → null', buildSolQuote({ upbitKrw: 0, solUsd: -1, usdKrw: 0 }), null)

/* ------------------------------------------------------------ 4. 조회·캐시 */

{
  resetSolRateCache()
  let calls = 0
  let clock = 1_000_000
  const fetcher: QuoteFetcher = async (url) => {
    calls += 1
    check('업비트 KRW-SOL 주소', url === 'https://api.upbit.com/v1/ticker?markets=KRW-SOL')
    return ok([{ market: 'KRW-SOL', trade_price: 79_100 }])
  }
  const first = await loadUpbitSolKrw(fetcher, () => clock)
  eq('업비트 조회 성공', first, 79_100)
  eq('캐시 저장', cachedUpbitSolKrw(clock + 1_000), 79_100)
  clock += 5_000
  eq('30초 안 재호출은 캐시', await loadUpbitSolKrw(fetcher, () => clock), 79_100)
  eq('실제 요청은 1번만', calls, 1)
  clock += 30_000
  eq('30초 지나면 다시 조회', await loadUpbitSolKrw(fetcher, () => clock), 79_100)
  eq('재조회 후 요청 2번', calls, 2)
}

{
  resetSolRateCache()
  const rejecting: QuoteFetcher = async () => {
    throw new Error('offline')
  }
  eq('업비트 네트워크 실패 → null', await loadUpbitSolKrw(rejecting, () => 1_000), null)
  eq('실패는 캐시하지 않는다', cachedUpbitSolKrw(1_001), null)
  eq('HTTP 4xx/5xx → null', await loadUpbitSolKrw(async () => fail(), () => 1_001), null)
  eq('이상한 응답 → null', await loadUpbitSolKrw(async () => ok({ nope: true }), () => 1_001), null)
}

{
  resetSolRateCache()
  let calls = 0
  let clock = 2_000_000
  const fetcher: QuoteFetcher = async (url) => {
    calls += 1
    check('환율 API 주소', url === 'https://open.er-api.com/v6/latest/USD')
    return ok({ result: 'success', rates: { USD: 1, KRW: 1_342.23 } })
  }
  eq('달러/원 조회', await loadUsdKrw(fetcher, () => clock), 1_342.23)
  clock += 30 * 60_000
  eq('1시간 안 캐시', await loadUsdKrw(fetcher, () => clock), 1_342.23)
  eq('환율 요청 1번만', calls, 1)
  eq('환율 캐시 조회', cachedUsdKrw(clock), 1_342.23)
  clock += 31 * 60_000
  await loadUsdKrw(fetcher, () => clock)
  eq('1시간 지나 재조회', calls, 2)
  resetSolRateCache()
}

/* ------------------------------------------------------------------ 결과 */

if (failures) {
  console.error(`\n${failures}/${checks} checks failed`)
  process.exit(1)
}
console.log(`✓ ${checks} checks passed`)
