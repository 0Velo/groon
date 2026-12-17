/* 예측 시장 정산 단위 테스트 — `npm run test:predictions` 로 돌린다.
 *
 * 돈·포인트가 걸린 로직을 리팩토링하기 전에 고정해 두는 회귀 테스트:
 *  · 배당(expectedPayout)·배수·YES 비율·수수료 상한
 *  · 베팅 상태(대기·적중·환불·미적중)·요약(적중률·순손익)
 *  · 표기(포인트·원·카테고리·자동 마켓 라벨)·주소 검증·정산 대기 판별
 *  · 로컬 모드: 베팅 → 풀 변동 → 정산(적중/미적중/취소 환불) → 출금 요청
 *  · 로컬 모드: 예측 생성(수동·자동 목표가)·마감 시각 경과 시 locked 처리
 */
import type { MyBet, Prediction } from '../src/lib/predictions'
import {
  AMOUNT_CHIPS,
  PAYOUT_MIN_POINTS,
  POINTS_PER_WON,
  autoSettleHint,
  betMarketLabel,
  betSideLabel,
  betStateOf,
  categoryLabel,
  createPrediction,
  expectedPayout,
  fmtPoints,
  fmtSignedPoints,
  isAutoPrediction,
  isSettling,
  isSolAddress,
  loadPredictionFeed,
  multiplierOf,
  placeBet,
  predictionLabel,
  requestPayout,
  resolvePrediction,
  summarizeBets,
  wonOf,
  yesPercent,
} from '../src/lib/predictions'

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

/* ------------------------------------------------------------ localStorage 목 */

class MemoryStorage {
  private map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value))
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
  clear(): void {
    this.map.clear()
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null
  }
  get length(): number {
    return this.map.size
  }
}

const storage = new MemoryStorage()
;(globalThis as unknown as { localStorage: MemoryStorage }).localStorage = storage

const LOCAL_KEY = 'tcapp.predict.v1'

function resetLocal(overrides: Record<string, unknown> = {}): void {
  storage.clear()
  if (Object.keys(overrides).length) {
    storage.setItem(LOCAL_KEY, JSON.stringify(overrides))
  }
}

function readLocalRaw(): {
  points: number
  bets: MyBet[]
  payouts: Array<{ points: number; solAddress: string; status: string }>
  added: Prediction[]
  done: Record<string, { status: string; outcome: string | null }>
  pools: Record<string, { yes: number; no: number }>
} {
  return JSON.parse(storage.getItem(LOCAL_KEY) ?? '{}')
}

function prediction(overrides: Partial<Prediction> = {}): Prediction {
  return {
    id: 'p1',
    category: 'crypto',
    title: 'BTC 15분 뒤 오를까?',
    description: null,
    yesLabel: '오른다',
    noLabel: '내린다',
    closesAt: Date.now() + 60 * 60_000,
    resolvesAt: null,
    status: 'open',
    outcome: null,
    yesPool: 60_000,
    noPool: 40_000,
    feeBps: 500,
    createdAt: Date.now() - 1000,
    ...overrides,
  }
}

function bet(overrides: Partial<MyBet> = {}): MyBet {
  return {
    id: 'b1',
    predictionId: 'p1',
    side: 'yes',
    amount: 1_000,
    payout: null,
    settled: false,
    createdAt: 1_000,
    ...overrides,
  }
}

/* -------------------------------------------------------------- 배당·풀 계산 */

eq('포인트 단위 10P = 1원', POINTS_PER_WON, 10)
eq('출금 최소 50,000P', PAYOUT_MIN_POINTS, 50_000)
eq('금액 칩 4종', AMOUNT_CHIPS, [500, 1_000, 5_000, 10_000])
eq('50,000P → 5,000원', wonOf(50_000), 5_000)
eq('소수점 버림', wonOf(50_999), 5_099)
eq('0P → 0원', wonOf(0), 0)

eq('포맷 1,000P', fmtPoints(1000), '1,000P')
eq('포맷 반올림', fmtPoints(1234.6), '1,235P')
eq('음수는 0P', fmtPoints(-50), '0P')

eq('손익 +1,000P', fmtSignedPoints(1000), '+1,000P')
eq('손익 -1,000P', fmtSignedPoints(-1000), '-1,000P')
eq('손익 0P', fmtSignedPoints(0), '0P')
eq('손익 반올림', fmtSignedPoints(-2.6), '-3P')

// 5% 수수료: amount × total / winning × (1 - fee)
const base = prediction({ yesPool: 50_000, noPool: 50_000, feeBps: 500 })
eq('배당 — 반반 풀에 1,000P YES', expectedPayout(base, 'yes', 1_000), Math.floor((1_000 * 101_000) / 51_000 * 0.95))
eq('상대 풀이 없어도 내 베팅 포함 배당(수수료만 차감)', expectedPayout(prediction({ yesPool: 0, noPool: 0 }), 'yes', 1_000), 950)
check('금액 0 이하면 0', expectedPayout(base, 'yes', 0) === 0 && expectedPayout(base, 'yes', -100) === 0)
// 수수료 상한 9,900bps = 99% → 최소 1%는 돌려준다.
const hugeFee = prediction({ yesPool: 0, noPool: 100_000, feeBps: 50_000 })
eq('수수료 상한 99% 적용', expectedPayout(hugeFee, 'yes', 1_000), Math.floor((1_000 * 101_000) / 1_000 * 0.01))
// 음수 수수료는 0으로 본다.
eq('음수 수수료는 0% 취급', expectedPayout(prediction({ yesPool: 0, noPool: 100_000, feeBps: -500 }), 'yes', 1_000), 101_000)
check('YES 쪽이 적을수록 배수가 크다', expectedPayout(prediction({ yesPool: 10_000, noPool: 90_000 }), 'yes', 1_000) > expectedPayout(prediction({ yesPool: 90_000, noPool: 10_000 }), 'yes', 1_000))
check('수수료가 클수록 배당이 적다', expectedPayout(prediction({ feeBps: 2000 }), 'yes', 1_000) < expectedPayout(prediction({ feeBps: 0 }), 'yes', 1_000))

near(multiplierOf(base, 'yes', 1_000), expectedPayout(base, 'yes', 1_000) / 1_000)
eq('배수 — 금액 0이면 0', multiplierOf(base, 'yes', 0), 0)

eq('YES 비율 50/50 → 50%', yesPercent(prediction({ yesPool: 50, noPool: 50 })), 50)
eq('YES 비율 60/40 → 60%', yesPercent(prediction({ yesPool: 60, noPool: 40 })), 60)
eq('YES 비율 3분의 1', yesPercent(prediction({ yesPool: 1, noPool: 2 })), 33)
eq('풀이 둘 다 0이면 50%', yesPercent(prediction({ yesPool: 0, noPool: 0 })), 50)

/* --------------------------------------------------------- 베팅 상태·요약 */

eq('미정산은 pending', betStateOf(bet({ settled: false, payout: null })), 'pending')
eq('돌려받은 게 더 많으면 win', betStateOf(bet({ settled: true, payout: 1_500 })), 'win')
eq('돌려받은 게 같으면 refund', betStateOf(bet({ settled: true, payout: 1_000 })), 'refund')
eq('0이면 lose', betStateOf(bet({ settled: true, payout: 0 })), 'lose')
eq('정산됐는데 payout null 이면 lose', betStateOf(bet({ settled: true, payout: null })), 'lose')

const NOW = 1_700_000_000_000
check('정산된 베팅은 정산 중 아님', isSettling(bet({ settled: true }), NOW) === false)
check('마켓이 locked 면 정산 중', isSettling(bet({ predictionStatus: 'locked' }), NOW) === true)
check('마켓이 resolved 면 정산 중', isSettling(bet({ predictionStatus: 'resolved' }), NOW) === true)
check('마감 시각이 지났으면 정산 중', isSettling(bet({ closesAt: NOW - 1 }), NOW) === true)
check('마감 시각 전이면 대기 중', isSettling(bet({ closesAt: NOW + 1_000 }), NOW) === false)
check('closesAt 없으면 대기 중', isSettling(bet({ closesAt: null }), NOW) === false)

eq('내가 고른 쪽 라벨 — YES', betSideLabel(bet({ side: 'yes', yesLabel: '넘는다' })), '넘는다')
eq('내가 고른 쪽 라벨 — NO', betSideLabel(bet({ side: 'no', noLabel: '못 넘는다' })), '못 넘는다')
eq('라벨이 없으면 YES', betSideLabel(bet({ side: 'yes', yesLabel: null })), 'YES')
eq('라벨이 공백이면 NO', betSideLabel(bet({ side: 'no', noLabel: '  ' })), 'NO')

eq('마켓 배지 — 코인 5분', betMarketLabel(bet({ autoKind: 'updown5' })), '코인 5분')
eq('마켓 배지 — 코인 15분', betMarketLabel(bet({ autoKind: 'updown15' })), '코인 15분')
eq('마켓 배지 — 코인 목표가', betMarketLabel(bet({ autoKind: 'price_above' })), '코인 목표가')
eq('마켓 배지 — 카테고리', betMarketLabel(bet({ category: 'macro' })), '경제·금리')
eq('마켓 배지 — 없으면 예측', betMarketLabel(bet({ category: null })), '예측')
eq('카테고리 라벨', [categoryLabel('crypto'), categoryLabel('macro'), categoryLabel('politics'), categoryLabel('etc')], ['코인', '경제·금리', '정치·이슈', '기타'])

eq('카드 배지 — 5분', predictionLabel(prediction({ autoKind: 'updown5' })), '코인 5분')
eq('카드 배지 — 15분', predictionLabel(prediction({ autoKind: 'updown15' })), '코인 15분')
eq('카드 배지 — 목표가', predictionLabel(prediction({ autoKind: 'price_touch_above' })), '코인 목표가')
eq('카드 배지 — 수동 카테고리', predictionLabel(prediction({ autoKind: null, category: 'politics' })), '정치·이슈')
check('자동 마켓 판별', isAutoPrediction(prediction({ autoKind: 'updown5' })) && !isAutoPrediction(prediction({ autoKind: null })))
eq('자동 안내 — 업다운', autoSettleHint(prediction({ autoKind: 'updown5' })), '마감 시각 OKX 1분봉 종가로 자동 정산')
eq('자동 안내 — 이상', autoSettleHint(prediction({ autoKind: 'price_above' })), '마감 시각 OKX 종가가 목표가 이상이면 성공')
eq('자동 안내 — 이하', autoSettleHint(prediction({ autoKind: 'price_below' })), '마감 시각 OKX 종가가 목표가 이하이면 성공')
eq('자동 안내 — 터치 이상', autoSettleHint(prediction({ autoKind: 'price_touch_above' })), '마감까지 OKX가 목표가를 한 번이라도 찍으면 성공')
eq('자동 안내 — 기타', autoSettleHint(prediction({ autoKind: 'unknown' })), '마감 시각 시세로 자동 정산')

// 솔라나 주소 — base58, 32~44자
check('SOL 주소 유효', isSolAddress('So11111111111111111111111111111111111111112'))
check('SOL 주소 앞뒤 공백 허용', isSolAddress('  So11111111111111111111111111111111111111112  '))
check('SOL 주소에 0·O·I·l 이 있으면 거절', !isSolAddress('0OIl' + '1'.repeat(36)))
check('SOL 주소가 짧으면 거절', !isSolAddress('abc'))
check('빈 주소 거절', !isSolAddress(''))

const summary = summarizeBets([
  bet({ id: 'a', amount: 1_000, settled: true, payout: 1_800 }), // win
  bet({ id: 'b', amount: 500, settled: true, payout: 0 }), // lose
  bet({ id: 'c', amount: 2_000, settled: true, payout: 2_000 }), // refund
  bet({ id: 'd', amount: 3_000, settled: true, payout: 450 }), // refund (수수료 차감)
  bet({ id: 'e', amount: 700, settled: false, payout: null }), // pending
])
eq('요약 — 건수', [summary.total, summary.pending, summary.settled], [5, 1, 4])
eq('요약 — 승/패/환불', [summary.wins, summary.losses, summary.refunds], [1, 1, 2])
eq('요약 — 건 P', summary.staked, 7_200)
eq('요약 — 돌려받은 P', summary.returned, 4_250)
eq('요약 — 순손익(정산된 건만: 돌려받은 P - 건 P)', summary.net, 4_250 - (1_000 + 500 + 2_000 + 3_000))
eq('요약 — 적중률(승/(승+패))', summary.hitRate, 50)

const emptySummary = summarizeBets([bet({ amount: 100, settled: false })])
eq('요약 — 정산 전만 있으면 적중률 null', emptySummary.hitRate, null)
eq('요약 — 정산 전만 있으면 pending 1', [emptySummary.pending, emptySummary.settled, emptySummary.returned], [1, 0, 0])
eq('요약 — 빈 목록', summarizeBets([]), { total: 0, pending: 0, settled: 0, wins: 0, losses: 0, refunds: 0, staked: 0, returned: 0, net: 0, hitRate: null })
const allRefund = summarizeBets([bet({ amount: 100, settled: true, payout: 100 })])
eq('요약 — 환불만 있으면 적중률 null', allRefund.hitRate, null)

/* ------------------------------------------------------------- 로컬 모드: 생성 */

async function localFlow(): Promise<void> {
  // 첫 로드: 시드 6개, 지갑 128,000P, 모두 open.
  resetLocal()
  const feed0 = await loadPredictionFeed(null)
  eq('로컬 피드 — 모드', [feed0.mode, feed0.localReason], ['local', 'offline'])
  check('로컬 피드 — 시드 예측 6개', feed0.predictions.length >= 6, feed0.predictions.length)
  check('로컬 피드 — 모두 열림', feed0.predictions.every((item) => item.status === 'open'))
  eq('로컬 지갑 기본 128,000P', feed0.wallet?.points, 128_000)

  // 예측 생성 검증
  const target = feed0.predictions.find((item) => item.id === 'demo-btc-15m')!
  eq('빈 제목 거절', (await createPrediction({ mode: 'local', category: 'crypto', title: '   ', yesLabel: 'Y', noLabel: 'N', closesAt: Date.now() + 60_000, createdBy: 't' })).error, 'EMPTY')
  eq('과거 마감 시각 거절', (await createPrediction({ mode: 'local', category: 'crypto', title: '제목', yesLabel: 'Y', noLabel: 'N', closesAt: Date.now() - 1, createdBy: 't' })).error, 'CLOSE')

  // 수동 예측 생성
  const closesAt = Date.now() + 30 * 60_000
  const created = await createPrediction({
    mode: 'local',
    category: 'politics',
    title: '  새 예측 제목  ',
    yesLabel: '  찬성  ',
    noLabel: '',
    closesAt,
    createdBy: 'tester',
  })
  eq('예측 생성 성공', created.error, null)
  const createdItem = created.feed?.predictions.find((item) => item.title === '새 예측 제목')
  check('생성된 예측이 피드에 있다', !!createdItem)
  eq('생성된 예측 필드', [createdItem?.category, createdItem?.yesLabel, createdItem?.noLabel, createdItem?.closesAt, createdItem?.status, createdItem?.feeBps, createdItem?.autoKind], ['politics', '찬성', 'NO', closesAt, 'open', 500, null])

  // 자동 목표가 예측 생성
  const autoCreated = await createPrediction({
    mode: 'local',
    category: 'crypto',
    title: 'BTC 1시간 뒤 10만 달러 이상?',
    yesLabel: '이상',
    noLabel: '미만',
    closesAt: Date.now() + 60 * 60_000,
    createdBy: 'tester',
    auto: { coin: 'BTC', direction: 'above', targetPrice: 100_000 },
  })
  const autoItem = autoCreated.feed?.predictions.find((item) => item.title.startsWith('BTC 1시간'))
  eq('자동 예측 — autoKind', autoItem?.autoKind, 'price_above')
  const autoBelow = await createPrediction({
    mode: 'local',
    category: 'crypto',
    title: 'ETH 아래?',
    yesLabel: '이하',
    noLabel: '초과',
    closesAt: Date.now() + 60 * 60_000,
    createdBy: 'tester',
    auto: { coin: 'ETH', direction: 'below', targetPrice: 3_000 },
  })
  eq('자동 예측 — below', autoBelow.feed?.predictions.find((item) => item.title === 'ETH 아래?')?.autoKind, 'price_below')
  const noAuto = await createPrediction({
    mode: 'local',
    category: 'crypto',
    title: '목표가 0이면 수동',
    yesLabel: 'Y',
    noLabel: 'N',
    closesAt: Date.now() + 60 * 60_000,
    createdBy: 'tester',
    auto: { coin: 'BTC', direction: 'above', targetPrice: 0 },
  })
  eq('목표가 0이면 수동 마켓', noAuto.feed?.predictions.find((item) => item.title === '목표가 0이면 수동')?.autoKind, null)

  // 베팅 검증
  eq('베팅 금액 0 거절', (await placeBet({ mode: 'local', discordId: null, prediction: target, side: 'yes', amount: 0 })).error, 'AMOUNT')
  eq('베팅 음수 거절', (await placeBet({ mode: 'local', discordId: null, prediction: target, side: 'yes', amount: -100 })).error, 'AMOUNT')
  eq('베팅 NaN 거절', (await placeBet({ mode: 'local', discordId: null, prediction: target, side: 'yes', amount: Number.NaN })).error, 'AMOUNT')
  eq('잔액 초과 거절', (await placeBet({ mode: 'local', discordId: null, prediction: target, side: 'yes', amount: 500_000 })).error, 'INSUFFICIENT')
  const closedPrediction = prediction({ id: 'not-open', title: '마감된 마켓', status: 'locked' })
  eq('마감된 예측 베팅 거절', (await placeBet({ mode: 'local', discordId: null, prediction: closedPrediction, side: 'yes', amount: 1_000 })).error, 'CLOSED')
  const pastPrediction = prediction({ id: 'past', title: '시각 지난 마켓', closesAt: Date.now() - 1_000 })
  eq('마감 시각 지난 예측 베팅 거절', (await placeBet({ mode: 'local', discordId: null, prediction: pastPrediction, side: 'yes', amount: 1_000 })).error, 'CLOSED')

  // 정상 베팅 — 지갑 차감 + 풀 증가 + 베팅 기록
  const betYes = await placeBet({ mode: 'local', discordId: null, prediction: target, side: 'yes', amount: 10_000 })
  eq('YES 베팅 성공', betYes.error, null)
  eq('베팅 후 지갑 차감', betYes.feed?.wallet?.points, 128_000 - 10_000)
  const afterYes = betYes.feed?.predictions.find((item) => item.id === 'demo-btc-15m')
  eq('YES 풀 증가', [afterYes?.yesPool, afterYes?.noPool], [62_500 + 10_000, 38_200])
  const rawAfterYes = readLocalRaw()
  eq('베팅 기록 저장', [rawAfterYes.bets.length, rawAfterYes.bets[0].side, rawAfterYes.bets[0].amount, rawAfterYes.bets[0].settled, rawAfterYes.bets[0].payout], [1, 'yes', 10_000, false, null])
  check('베팅에 마켓 제목이 붙는다', betYes.feed?.bets[0].predictionTitle === target.title)

  // NO 베팅 — 상대 풀 증가, 지갑 또 차감
  const betNo = await placeBet({ mode: 'local', discordId: null, prediction: afterYes!, side: 'no', amount: 5_000 })
  eq('NO 베팅 성공', betNo.error, null)
  eq('NO 베팅 후 지갑', betNo.feed?.wallet?.points, 128_000 - 15_000)
  const afterNo = betNo.feed?.predictions.find((item) => item.id === 'demo-btc-15m')
  eq('NO 풀 증가', [afterNo?.yesPool, afterNo?.noPool], [72_500, 43_200])
  eq('베팅 내역 최신순 2건', betNo.feed?.bets.map((item) => item.side), ['no', 'yes'])

  // 출금 검증
  eq('출금 — 잘못된 주소', (await requestPayout({ mode: 'local', discordId: null, solAddress: 'bad', points: 50_000 })).error, 'ADDRESS')
  const addr = 'So11111111111111111111111111111111111111112'
  eq('출금 — 최소 미만', (await requestPayout({ mode: 'local', discordId: null, solAddress: addr, points: 49_999 })).error, 'MIN')
  eq('출금 — 잔액 초과', (await requestPayout({ mode: 'local', discordId: null, solAddress: addr, points: 200_000 })).error, 'INSUFFICIENT')
  const payoutOk = await requestPayout({ mode: 'local', discordId: null, solAddress: ` ${addr} `, points: 50_000 })
  eq('출금 성공', payoutOk.error, null)
  eq('출금 후 지갑 차감', payoutOk.feed?.wallet?.points, 128_000 - 15_000 - 50_000)
  eq('출금 요청 기록', payoutOk.feed?.payouts[0] && [payoutOk.feed.payouts[0].solAddress, payoutOk.feed.payouts[0].points, payoutOk.feed.payouts[0].status], [addr, 50_000, 'pending'])

  /* --------------------------------------------------- 로컬 모드: 정산·환불 */

  // 1) YES 적중 정산: YES 풀 72,500 + NO 풀 43,200 = 115,700, 수수료 5%
  //    YES 10,000P 베팅 → floor(10,000 × 115,700 / 72,500 × 0.95)
  const live = payoutOk.feed!.predictions.find((item) => item.id === 'demo-btc-15m')!
  const expectedWin = Math.floor((10_000 * 115_700) / 72_500 * 0.95)
  const resolvedYes = await resolvePrediction({ mode: 'local', prediction: live, outcome: 'yes' })
  eq('YES 정산 성공', resolvedYes.error, null)
  const settledItem = resolvedYes.feed?.predictions.find((item) => item.id === 'demo-btc-15m')
  eq('정산 후 상태·결과', [settledItem?.status, settledItem?.outcome], ['resolved', 'yes'])
  const settledBets = resolvedYes.feed!.bets.filter((item) => item.predictionId === 'demo-btc-15m')
  const yesBet = settledBets.find((item) => item.side === 'yes')!
  const noBet = settledBets.find((item) => item.side === 'no')!
  eq('적중 베팅 payout', [yesBet.settled, yesBet.payout], [true, expectedWin])
  eq('미적중 베팅 payout 0', [noBet.settled, noBet.payout], [true, 0])
  eq('정산 후 지갑 = 잔액 + 적중 payout', resolvedYes.feed?.wallet?.points, 128_000 - 15_000 - 50_000 + expectedWin)
  check('적중 베팅은 win 상태', betStateOf(yesBet) === 'win')
  check('미적중 베팅은 lose 상태', betStateOf(noBet) === 'lose')
  eq('정산 요약 — 1승 1패', summarizeBets(settledBets).wins + '/' + summarizeBets(settledBets).losses, '1/1')
  const againBets = (await resolvePrediction({ mode: 'local', prediction: live, outcome: 'no' })).feed?.bets.filter((item) => item.predictionId === 'demo-btc-15m') ?? []
  eq('이미 정산된 베팅은 다시 정산해도 금액·상태 그대로', againBets.map((item) => [item.side, item.settled, item.payout]), settledBets.map((item) => [item.side, item.settled, item.payout]))
  eq('이미 정산된 베팅은 다시 정산해도 지갑 그대로', (await resolvePrediction({ mode: 'local', prediction: live, outcome: 'no' })).feed?.wallet?.points, resolvedYes.feed?.wallet?.points)

  // 2) 취소 정산: 건 포인트 그대로 환불
  const eth = (await loadPredictionFeed(null)).predictions.find((item) => item.id === 'demo-eth-5m')!
  const beforeCancel = (await loadPredictionFeed(null)).wallet!.points
  const placedCancel = await placeBet({ mode: 'local', discordId: null, prediction: eth, side: 'no', amount: 7_000 })
  eq('취소 대상 베팅 성공', placedCancel.error, null)
  const afterPlacePoints = placedCancel.feed!.wallet!.points
  const canceled = await resolvePrediction({ mode: 'local', prediction: placedCancel.feed!.predictions.find((item) => item.id === 'demo-eth-5m')!, outcome: 'canceled' })
  eq('취소 정산 성공', canceled.error, null)
  eq('취소 — 마켓 상태 canceled·결과 null', [canceled.feed?.predictions.find((item) => item.id === 'demo-eth-5m')?.status, canceled.feed?.predictions.find((item) => item.id === 'demo-eth-5m')?.outcome], ['canceled', null])
  const canceledBet = canceled.feed!.bets.find((item) => item.predictionId === 'demo-eth-5m')!
  eq('취소 — 베팅 환불', [canceledBet.settled, canceledBet.payout], [true, 7_000])
  eq('취소 — 지갑에 전액 돌아옴', canceled.feed!.wallet!.points, afterPlacePoints + 7_000)
  eq('취소 — 베팅 전 잔액과 같다', canceled.feed!.wallet!.points, beforeCancel)
  check('취소 베팅은 refund 상태', betStateOf(canceledBet) === 'refund')
  check('취소 상태 마켓에는 베팅 불가', (await placeBet({ mode: 'local', discordId: null, prediction: canceled.feed!.predictions.find((item) => item.id === 'demo-eth-5m')!, side: 'yes', amount: 500 })).error === 'CLOSED')

  // 3) 한쪽 풀에만 베팅하고 그쪽이 적중하면 — 상대 풀이 0이면 payout 0 (winning<=0)
  const sol = (await loadPredictionFeed(null)).predictions.find((item) => item.id === 'demo-sol-week')!
  const soleBet = await placeBet({ mode: 'local', discordId: null, prediction: sol, side: 'yes', amount: 1_000 })
  const soleLive = soleBet.feed!.predictions.find((item) => item.id === 'demo-sol-week')!
  // YES 풀에만 1,000 추가됨. NO 를 결과로 하면 NO 풀 96,000 은 있고 YES 베팅은 미적중 → 0.
  const resolvedNo = await resolvePrediction({ mode: 'local', prediction: soleLive, outcome: 'no' })
  eq('반대쪽 적중 — 내 베팅 0', resolvedNo.feed!.bets.find((item) => item.predictionId === 'demo-sol-week')?.payout, 0)

  // 4) 마감 시각 경과 → 로컬 피드에서 자동으로 locked 처리
  resetLocal({ seededAt: Date.now() - 30 * 60_000, points: 10_000, bets: [], payouts: [], added: [], done: {}, pools: {} })
  const expiredFeed = await loadPredictionFeed(null)
  eq('9분 뒤 마감 시드는 locked', expiredFeed.predictions.find((item) => item.id === 'demo-btc-15m')?.status, 'locked')
  eq('4분 뒤 마감 시드도 locked', expiredFeed.predictions.find((item) => item.id === 'demo-eth-5m')?.status, 'locked')
  eq('26시간 뒤 마감 시드는 open', expiredFeed.predictions.find((item) => item.id === 'demo-sol-week')?.status, 'open')
  const expiredTarget = expiredFeed.predictions.find((item) => item.id === 'demo-btc-15m')!
  eq('마감된 로컬 시드에는 베팅 불가', (await placeBet({ mode: 'local', discordId: null, prediction: expiredTarget, side: 'yes', amount: 500 })).error, 'CLOSED')
  check('정렬 — 열린 것이 마감된 것보다 앞', expiredFeed.predictions.findIndex((item) => item.id === 'demo-sol-week') < expiredFeed.predictions.findIndex((item) => item.id === 'demo-btc-15m'))

  // 5) 저장소가 비어 있거나 깨져도 기본값으로 복구
  storage.clear()
  storage.setItem(LOCAL_KEY, '{not json')
  const recovered = await loadPredictionFeed(null)
  eq('깨진 저장소 복구 — 지갑 기본값', recovered.wallet?.points, 128_000)
  check('깨진 저장소 복구 — 예측 목록 있음', recovered.predictions.length >= 6)
}

await localFlow()

/* ------------------------------------------------------------------ 결과 */

if (failures) {
  console.error(`\n${failures}/${checks} checks failed`)
  process.exit(1)
}
console.log(`✓ ${checks} checks passed`)
