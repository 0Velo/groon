/* v0.9.5 신규 기능 단위 테스트 — `npm run test:features` 로 돌린다.
 *
 *  · 타점 1탭 따라타기(모의 진입): 열기·중복 방지·수익률·종료·저장소 복구
 *  · 하우스 풀: 한쪽 풀만 있을 때의 시드·예상 정산(서버 resolve_prediction 수식)
 *  · 연승 잭팟: 마켓 단위 연승·3연승/5연승 보너스·로컬 모드 지급
 *  · 인증샷 카드 데이터: 모의/타점/연승 카드의 제목·수익률·파일명
 */
import type { SignalItem } from '../src/lib/types'
import type { MyBet, Prediction } from '../src/lib/predictions'
import {
  PAPER_MARGIN,
  PAPER_STORAGE_KEY,
  closePaperPosition,
  dismissPaperPosition,
  openPaperOf,
  openPaperPosition,
  paperCloseReason,
  paperPnlPct,
  paperPnlPoints,
  readPaperPositions,
  writePaperPositions,
  type PaperPosition,
} from '../src/lib/paper'
import {
  HOUSE_SEED_BPS,
  STREAK_BONUSES,
  effectiveMultiplier,
  effectivePayout,
  expectedPayout,
  housePoolOf,
  houseSeedOf,
  isStreakMilestone,
  loadPredictionFeed,
  marketResults,
  marketWinStreak,
  milestoneHistory,
  nextStreakGoal,
  placeBet,
  resolvePrediction,
  streakBonusOf,
  streakMilestoneAt,
  winStreak,
} from '../src/lib/predictions'
import { shareCardForPaper, shareCardForSignal, shareCardForStreak, SHARE_CARD_H, SHARE_CARD_W } from '../src/lib/shareCard'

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

function signal(overrides: Partial<SignalItem> = {}): SignalItem {
  return {
    id: 'sig-1',
    kind: 'signal',
    author: '김선물',
    instId: 'BTC-USDT-SWAP',
    side: 'long',
    entry: 100,
    tp: 110,
    sl: 95,
    leverage: 10,
    note: '테스트 타점',
    createdAt: 1_700_000_000_000,
    ...overrides,
  }
}

/* ------------------------------------------------------------- 1. 모의 따라타기 */

let paperList: PaperPosition[] = []
const opened = openPaperPosition(paperList, signal(), 1_700_000_000_000)
paperList = opened.list
eq('모의 진입 — 새 포지션', [opened.already, opened.position.status, opened.position.side, opened.position.entry, opened.position.leverage], [false, 'open', 'long', 100, 10])
check('모의 진입 — id 생성', opened.position.id.startsWith('paper-'))
eq('같은 타점 두 번째 탭은 새로 열지 않는다', openPaperPosition(paperList, signal(), 1_700_000_100_000).already, true)
eq('같은 타점 진행 중 포지션 조회', openPaperOf(paperList, 'sig-1')?.id, opened.position.id)
eq('다른 타점은 따로 연다', openPaperPosition(paperList, signal({ id: 'sig-2', instId: 'ETH-USDT-SWAP', side: 'short' }), 1_700_000_200_000).list.length, 2)

// 수익률: 레버리지 포함 (롱 +1% × 10배 = +10%)
eq('모의 수익률 — 롱 +1%·10배', paperPnlPct(opened.position, 101), 10)
eq('모의 수익률 — 롱 -1%·10배', paperPnlPct(opened.position, 99), -10)
const shortPos: Pick<PaperPosition, 'side' | 'entry' | 'leverage'> = { side: 'short', entry: 100, leverage: 5 }
eq('모의 수익률 — 숏 하락은 +', paperPnlPct(shortPos, 98), 10)
eq('모의 수익률 — 숏 상승은 -', paperPnlPct(shortPos, 102), -10)
eq('모의 수익률 — 가격 없으면 null', paperPnlPct(opened.position, undefined), null)
eq('모의 수익률 — 0 가격은 null', paperPnlPct(opened.position, 0), null)
eq('모의 손익(P)', paperPnlPoints(10), Math.round((PAPER_MARGIN * 10) / 100))
eq('모의 손익 — null', paperPnlPoints(null), null)

eq('종료 이유 — 목표 도달', paperCloseReason(opened.position, 110), 'tp')
eq('종료 이유 — 손절 도달', paperCloseReason(opened.position, 94), 'sl')
eq('종료 이유 — 수동', paperCloseReason(opened.position, 103), 'manual')
eq('종료 이유 — 숏 목표', paperCloseReason({ side: 'short', tp: 90, sl: 105 }, 89), 'tp')
eq('종료 이유 — 숏 손절', paperCloseReason({ side: 'short', tp: 90, sl: 105 }, 106), 'sl')

const closedRes = closePaperPosition(paperList, opened.position.id, 110, 1_700_000_500_000)
eq('모의 종료 — 상태·가격·이유', [closedRes.closed?.status, closedRes.closed?.closePrice, closedRes.closed?.closeReason], ['closed', 110, 'tp'])
eq('모의 종료 — 수익률 +100%', paperPnlPct(closedRes.closed!, closedRes.closed!.closePrice), 100)
eq('모의 종료 — 없는 id 는 null', closePaperPosition(closedRes.list, 'nope', 110).closed, null)
eq('모의 종료 — 0 가격은 null', closePaperPosition(closedRes.list, 'sig-1', 0).closed, null)
eq('종료 후 진행 중 조회는 null', openPaperOf(closedRes.list, 'sig-1'), null)
eq('종료 기록 지우기', dismissPaperPosition(closedRes.list, opened.position.id).length, closedRes.list.length - 1)

// 저장소 왕복·복구
storage.clear()
const saved = writePaperPositions(paperList, storage)
eq('저장 — 왕복 길이', readPaperPositions(storage).length, saved.length)
eq('저장 — 내용 보존', readPaperPositions(storage)[0].id, paperList[0].id)
storage.setItem(PAPER_STORAGE_KEY, '{broken')
eq('저장소 깨짐 → 빈 목록', readPaperPositions(storage), [])
storage.setItem(PAPER_STORAGE_KEY, JSON.stringify([{ id: 'x' }, null, 42]))
eq('잘못된 행은 버린다', readPaperPositions(storage), [])
storage.clear()

/* ------------------------------------------------------------------ 2. 하우스 풀 */

function prediction(overrides: Partial<Prediction> = {}): Prediction {
  return {
    id: 'p1',
    category: 'crypto',
    title: 'BTC 5분 뒤 상승할까?',
    description: null,
    yesLabel: '상승',
    noLabel: '하락',
    closesAt: Date.now() + 300_000,
    resolvesAt: null,
    status: 'open',
    outcome: null,
    yesPool: 50_000,
    noPool: 50_000,
    feeBps: 500,
    createdAt: Date.now() - 1000,
    ...overrides,
  }
}

eq('하우스 비율 2500bps = 25%', HOUSE_SEED_BPS, 2500)
eq('하우스 시드 — 풀의 25% (내림)', houseSeedOf(10_001), 2500)
eq('하우스 시드 — 풀 0이면 0', houseSeedOf(0), 0)
eq('하우스 풀 — YES 만 있으면 NO 에', housePoolOf(prediction({ yesPool: 10_000, noPool: 0 })), { side: 'no', amount: 2500 })
eq('하우스 풀 — NO 만 있으면 YES 에', housePoolOf(prediction({ yesPool: 0, noPool: 40_000 })), { side: 'yes', amount: 10_000 })
eq('하우스 풀 — 양쪽 다 있으면 없음', housePoolOf(prediction({ yesPool: 1000, noPool: 1000 })), null)
eq('하우스 풀 — 둘 다 0이면 없음', housePoolOf(prediction({ yesPool: 0, noPool: 0 })), null)

// 양쪽 풀이 있으면 기존 파리뮤추얼 그대로
const both = prediction({ yesPool: 60_000, noPool: 40_000 })
eq('양쪽 풀 — effectivePayout == expectedPayout', effectivePayout(both, 'yes', 1000), expectedPayout(both, 'yes', 1000))

// 첫 베팅(양쪽 0): 1,000P → 내 쪽 풀 1,000 + 하우스 250 = 1,250, 수수료 5%(62) → 1,188P
eq('첫 베팅 하우스 풀 반영 정산', effectivePayout(prediction({ yesPool: 0, noPool: 0 }), 'yes', 1000), 1188)
check('첫 베팅은 0.95x 환불이 아니라 +18.8% 수익', effectivePayout(prediction({ yesPool: 0, noPool: 0 }), 'yes', 1000) > 1000)

// 한쪽 풀 1,000 + 내가 그쪽에 1,000: 내 쪽 2,000 + 하우스 500 = 2,500 → 수수료 125 → 2,375 중 내 몫 1,187
eq('한쪽 풀에 얹으면 하우스 시드 섞어 정산', effectivePayout(prediction({ yesPool: 1000, noPool: 0 }), 'yes', 1000), 1187)
eq('하우스 풀 배수', effectiveMultiplier(prediction({ yesPool: 1000, noPool: 0 }), 'yes', 1000), 1.187)

// 빈 반대쪽에 거는 경우엔 내 베팅으로 양쪽이 채워져 기존 파리뮤추얼
const lonely = prediction({ yesPool: 10_000, noPool: 0 })
eq('빈 반대쪽에 걸면 기존 정산', effectivePayout(lonely, 'no', 1000), expectedPayout(lonely, 'no', 1000))
eq('금액 0이면 0', effectivePayout(prediction({ yesPool: 0, noPool: 0 }), 'yes', 0), 0)

/* ----------------------------------------------------------------- 3. 연승 잭팟 */

function bet(overrides: Partial<MyBet> = {}): MyBet {
  return {
    id: 'b1',
    predictionId: 'p1',
    side: 'yes',
    amount: 1000,
    payout: null,
    settled: false,
    createdAt: 1000,
    ...overrides,
  }
}

// 한 마켓에 양쪽으로 걸면 순손익 <= 0 → 연승이 아니다(치즈 방지)
const hedge = [
  bet({ id: 'h1', predictionId: 'm1', amount: 1000, payout: 1900, settled: true, createdAt: 1 }),
  bet({ id: 'h2', predictionId: 'm1', amount: 1000, payout: 0, settled: true, createdAt: 2 }),
]
eq('마켓 결과 — 양쪽에 걸면 순손실(lose)', marketResults(hedge)[0].state, 'lose')
eq('양쪽 걸기 연승은 0', winStreak(hedge), 0)

const rounds: MyBet[] = [
  bet({ id: 'a', predictionId: 'w1', amount: 1000, payout: 1500, settled: true, createdAt: 10, resolvedAt: 110 }),
  bet({ id: 'b', predictionId: 'w2', amount: 1000, payout: 1200, settled: true, createdAt: 20, resolvedAt: 220 }),
  bet({ id: 'c', predictionId: 'r1', amount: 1000, payout: 1000, settled: true, createdAt: 30, resolvedAt: 330 }),
  bet({ id: 'd', predictionId: 'w3', amount: 1000, payout: 1800, settled: true, createdAt: 40, resolvedAt: 440 }),
  bet({ id: 'e', predictionId: 'l1', amount: 1000, payout: 0, settled: true, createdAt: 50, resolvedAt: 550 }),
  bet({ id: 'f', predictionId: 'w4', amount: 1000, payout: 1300, settled: true, createdAt: 60, resolvedAt: 660 }),
]
eq('마켓 묶음 — 정산 최신순', marketResults(rounds).map((r) => r.predictionId), ['w4', 'l1', 'w3', 'r1', 'w2', 'w1'])
eq('연승 — 최신이 적중이면 1', winStreak(rounds), 1)
eq('연승 — 환불은 건너뛰고 3연승', winStreak(rounds.filter((b) => b.predictionId !== 'l1' && b.predictionId !== 'w4')), 3)
eq('연승 — 패배가 끊는다', winStreak(rounds.filter((b) => b.predictionId !== 'w4')), 0)
eq('마켓 연승 수', marketWinStreak(rounds), 1)
eq('3연승 잭팟 보너스', [streakBonusOf(3), streakBonusOf(5), streakBonusOf(4)], [STREAK_BONUSES[3], STREAK_BONUSES[5], 0])
eq('마일스톤 판별', [isStreakMilestone(3), isStreakMilestone(5), isStreakMilestone(4)], [true, true, false])
eq('다음 목표 — 0연승', nextStreakGoal(0), { target: 3, left: 3, points: STREAK_BONUSES[3] })
eq('다음 목표 — 2연승', nextStreakGoal(2), { target: 3, left: 1, points: STREAK_BONUSES[3] })
eq('다음 목표 — 3연승', nextStreakGoal(3), { target: 5, left: 2, points: STREAK_BONUSES[5] })
eq('다음 목표 — 5연승 이상', nextStreakGoal(5).target, null)

const threeWins = rounds.filter((b) => ['w1', 'w2', 'r1', 'w3'].includes(b.predictionId))
eq('streakMilestoneAt — 3연승 마켓', streakMilestoneAt(threeWins, 'w3'), { streak: 3, points: STREAK_BONUSES[3] })
eq('streakMilestoneAt — 마일스톤 아님', streakMilestoneAt(threeWins, 'w2'), null)
eq('milestoneHistory — 3연승 마켓 표시', milestoneHistory(threeWins).get('w3'), { streak: 3, points: STREAK_BONUSES[3] })
eq('milestoneHistory — 일반 적중은 없음', milestoneHistory(threeWins).get('w1'), undefined)

/* --------------------------------------------- 3-1. 로컬 모드: 3연승·5연승 잭팟 지급 */

async function localJackpotFlow(): Promise<void> {
  const LOCAL_KEY = 'tcapp.predict.v1'
  storage.clear()
  storage.setItem(LOCAL_KEY, JSON.stringify({ seededAt: Date.now(), points: 128_000, bets: [], payouts: [], added: [], done: {}, pools: {}, bonuses: [] }))
  const order = ['demo-btc-15m', 'demo-eth-5m', 'demo-sol-week', 'demo-bok-rate', 'demo-cpi', 'demo-assembly']

  let feed: Awaited<ReturnType<typeof loadPredictionFeed>> = await loadPredictionFeed(null)
  eq('로컬 설정 — 하우스 풀·잭팟 켜짐', [feed.config?.houseSeedBps, feed.config?.streakJackpot], [2500, true])
  eq('처음엔 잭팟 기록 없음', feed.streakBonuses.length, 0)

  for (let i = 0; i < 3; i += 1) {
    const target = feed.predictions.find((item) => item.id === order[i])!
    const placed = await placeBet({ mode: 'local', discordId: null, prediction: target, side: 'yes', amount: 1000 })
    eq(`로컬 베팅 ${i + 1} 성공`, placed.error, null)
    const before = placed.feed!.wallet!.points
    const live = placed.feed!.predictions.find((item) => item.id === order[i])!
    feed = (await resolvePrediction({ mode: 'local', prediction: live, outcome: 'yes' })).feed!
    check(`로컬 정산 ${i + 1} 지갑 증가`, feed.wallet!.points > before, { before, after: feed.wallet!.points })
  }
  eq('3연승 잭팟 1건 지급', [feed.streakBonuses.length, feed.streakBonuses[0]?.streak, feed.streakBonuses[0]?.points], [1, 3, STREAK_BONUSES[3]])
  eq('상단 연승 표시 3연승', winStreak(feed.bets), 3)

  // 4연승 — 새 보너스 없음
  let target = feed.predictions.find((item) => item.id === order[3])!
  let placed = await placeBet({ mode: 'local', discordId: null, prediction: target, side: 'yes', amount: 1000 })
  feed = (await resolvePrediction({ mode: 'local', prediction: placed.feed!.predictions.find((item) => item.id === order[3])!, outcome: 'yes' })).feed!
  eq('4연승엔 추가 보너스 없음', [feed.streakBonuses.length, winStreak(feed.bets)], [1, 4])

  // 5연승 — 5연승 잭팟 +10,000P
  target = feed.predictions.find((item) => item.id === order[5])!
  placed = await placeBet({ mode: 'local', discordId: null, prediction: target, side: 'yes', amount: 1000 })
  feed = (await resolvePrediction({ mode: 'local', prediction: placed.feed!.predictions.find((item) => item.id === order[5])!, outcome: 'yes' })).feed!
  eq('5연승 잭팟 지급', [feed.streakBonuses.length, feed.streakBonuses[0]?.streak, feed.streakBonuses[0]?.points], [2, 5, STREAK_BONUSES[5]])
  eq('상단 연승 표시 5연승', winStreak(feed.bets), 5)
  eq('마일스톤 2건(3·5연승)', milestoneHistory(feed.bets).size, 2)

  // 잃으면 연승 끊김 — demo-cpi(4번째 마켓)는 이미 정산됐으니 새 마켓을 추가해 확인
  // (로컬 시드 6개를 모두 써서, 연승이 5에서 멈춘 것 확인)
}

await localJackpotFlow()

/* ----------------------------------------------------------- 4. 인증샷 카드 데이터 */

eq('인증샷 카드 크기 4:5', [SHARE_CARD_W, SHARE_CARD_H], [1080, 1350])

const paperClosed: PaperPosition = {
  ...opened.position,
  status: 'closed',
  closedAt: 1_700_000_500_000,
  closePrice: 110,
  closeReason: 'tp',
}
const paperCard = shareCardForPaper(paperClosed)
eq('모의 카드 — 제목·배지', [paperCard.title, paperCard.badge], ['BTC 롱 10x', '익절'])
eq('모의 카드 — 수익률', paperCard.pnlText, '+100.0%')
eq('모의 카드 — 톤', paperCard.tone, 'up')
check('모의 카드 — 파일명 PNG', paperCard.filename.endsWith('.png') && paperCard.filename.includes('groon-paper'))
check('모의 카드 — 진입가·종료가 행', paperCard.rows.some((r) => r.label === '진입가') && paperCard.rows.some((r) => r.label === '종료가'))

const paperOpenCard = shareCardForPaper(opened.position, 101)
eq('모의 진행 카드 — 배지·수익률', [paperOpenCard.badge, paperOpenCard.pnlText], ['진행 중', '+10.0%'])

const sigClosed: SignalItem = signal({ status: 'closed', closePrice: 110, closeReason: 'tp', closedAt: 1_700_000_500_000 })
const sigCard = shareCardForSignal(sigClosed)
eq('타점 카드 — 제목·배지·수익률', [sigCard.title, sigCard.badge, sigCard.pnlText], ['BTC 롱 10x', '익절', '+100.0%'])
eq('타점 카드 — 4행', sigCard.rows.map((r) => r.label), ['진입가', '종료가', '목표가', '손절가'])

const streakCard = shareCardForStreak({
  streak: 3,
  rounds: [
    { id: '1', predictionId: 'w3', title: 'BTC, 5분 뒤 상승할까?', sideLabel: '상승', state: 'win', multiple: 1.8, amount: 1000, payout: 1800, createdAt: 1 },
  ],
  bonusPoints: STREAK_BONUSES[3],
  hitRate: 75,
  net: 2400,
})
eq('연승 카드 — 제목·배지', [streakCard.title, streakCard.badge], ['3연승', '3연승 잭팟'])
eq('연승 카드 — 보너스 표기', [streakCard.pnlLabel, streakCard.pnlText], ['연승 잭팟 보너스', '+3,000P'])
check('연승 카드 — 파일명', streakCard.filename.includes('streak-3'))
check('연승 카드 — 적중률 행', streakCard.rows.some((r) => r.label === '적중률' && r.value === '75%'))
const streakZero = shareCardForStreak({ streak: 0, rounds: [] })
eq('연승 0 카드 — 도전', streakZero.pnlText, '도전')

/* ------------------------------------------------------------------ 결과 */

if (failures) {
  console.error(`\n${failures}/${checks} checks failed`)
  process.exit(1)
}
console.log(`✓ ${checks} checks passed`)
