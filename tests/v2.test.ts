/* v0.9.8 시안 v2 단위 테스트 — `npm run test:v2`
 *
 *  · 1줄 실시간 활동 띠지 문장 (타점 우선 · 손익/상태 · 빈 피드 안내)
 *  · 닉네임 옆 미니 등급 뱃지 (TOP 1~3 · N연승) — 일반 유저는 등급 없음 (v0.11.1)
 *  · 오늘 손익 · 오늘 베팅 수 (지갑 탭 요약 · 오늘의 미션)
 */
import { readFileSync } from 'node:fs'
import type { FeedItem, SignalItem, Ticker } from '../src/lib/types'
import { buildActivityLines } from '../src/lib/activity'
import { computeGrades } from '../src/lib/grade'
import { todayBetCount, todayNet } from '../src/lib/predictions/bets'
import type { MyBet } from '../src/lib/predictions/types'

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

function ticker(last: number): Ticker {
  return { instId: 'BTC-USDT-SWAP', last, changePct: 0, open24h: last, high24h: last, low24h: last, ts: 0 } as Ticker
}

const prices: Record<string, Ticker> = {
  'BTC-USDT-SWAP': ticker(110),
  'ETH-USDT-SWAP': ticker(100),
  'SOL-USDT-SWAP': ticker(50),
}

function signal(overrides: Partial<SignalItem> = {}): SignalItem {
  return {
    id: 'sig-1',
    kind: 'signal',
    author: '김선물',
    instId: 'BTC-USDT-SWAP',
    side: 'long',
    entry: 100,
    tp: 120,
    sl: 95,
    leverage: 10,
    note: '',
    createdAt: 1_700_000_000_000,
    ...overrides,
  }
}

/* ------------------------------------------------------------ 1. 활동 띠지 */

{
  const now = 1_700_000_100_000
  const items: FeedItem[] = [
    { id: 'c1', kind: 'chat', author: '냉정한손절', text: '지금은 관망', createdAt: now },
    signal({ id: 's1', status: 'open', createdAt: now - 1000 }),
    { id: 'p1', kind: 'poll', author: '수아', question: '오늘 밤 알트 반등 온다?', options: ['온다', '안 온다'], createdAt: now - 2000 },
  ]
  const lines = buildActivityLines(items, prices)
  eq('활동 띠지 — 타점이 채팅보다 먼저', lines[0].id, 's1')
  eq('활동 띠지 — 롱 10배 · +100% 수익 중', [lines[0].body, lines[0].em, lines[0].tone, lines[0].tail], ['BTC 롱 10배', '+100.0%', 'up', '수익 중'])
  eq('활동 띠지 — 투표가 두 번째', [lines[1].id, lines[1].tail], ['p1', '올림'])
  eq('활동 띠지 — 채팅이 마지막', lines[2].id, 'c1')
  eq('활동 띠지 — 빈 피드는 안내 한 줄', buildActivityLines([], prices)[0].id, 'fallback')
}

{
  const closedLoss = signal({ status: 'closed', closePrice: 90, closeReason: 'sl', closedAt: 2 })
  const line = buildActivityLines([closedLoss], prices)[0]
  eq('활동 띠지 — 손절 마감', [line.em, line.tone, line.tail], ['-100.0%', 'down', '손절'])
  const closedTp = signal({ status: 'closed', closePrice: 120, closeReason: 'tp', closedAt: 2 })
  eq('활동 띠지 — 익절 마감', buildActivityLines([closedTp], prices)[0].tail, '목표 달성')
}

/* ------------------------------------------------------------ 2. 미니 등급 뱃지 */

{
  const now = 1_700_000_000_000
  const items: FeedItem[] = [
    // A: +10%, B: +20%, C: +30% 수익 → TOP 1=C, TOP 2=B, TOP 3=A
    signal({ id: 'a', author: 'A', instId: 'ETH-USDT-SWAP', entry: 90, leverage: 1, createdAt: now - 10 }),
    signal({ id: 'b', author: 'B', instId: 'ETH-USDT-SWAP', entry: 90, leverage: 2, createdAt: now - 9 }),
    signal({ id: 'c', author: 'C', instId: 'BTC-USDT-SWAP', entry: 100, leverage: 3, createdAt: now - 8 }),
    signal({ id: 'd', author: 'D', instId: 'SOL-USDT-SWAP', entry: 100, leverage: 1, createdAt: now - 7 }),
    // 예측 3연승 — 종료 타점 최신 3개가 모두 수익
    signal({ id: 'e1', author: '연승왕', status: 'closed', entry: 100, closePrice: 101, leverage: 1, closedAt: now - 30 }),
    signal({ id: 'e2', author: '연승왕', status: 'closed', entry: 100, closePrice: 102, leverage: 1, closedAt: now - 20 }),
    signal({ id: 'e3', author: '연승왕', status: 'closed', entry: 100, closePrice: 103, leverage: 1, closedAt: now - 10 }),
    { id: 'e4', kind: 'chat', author: '일반인', text: '안녕', createdAt: now - 5 },
    // 2연속 수익만 있으면 N연승도, 기본 가입회원 뱃지도 없다
    signal({ id: 'f1', author: '이연승', status: 'closed', entry: 100, closePrice: 101, leverage: 1, closedAt: now - 30 }),
    signal({ id: 'f2', author: '이연승', status: 'closed', entry: 100, closePrice: 102, leverage: 1, closedAt: now - 20 }),
  ]
  const grades = computeGrades(items, prices)
  eq('등급 — 1위 C', grades.get('C'), { label: 'TOP 1', top: true })
  eq('등급 — 2위 B', grades.get('B'), { label: 'TOP 2', top: true })
  eq('등급 — 3위 A', grades.get('A'), { label: 'TOP 3', top: true })
  eq('등급 — 3연속 수익은 N연승', grades.get('연승왕'), { label: '3연승', top: false })
  eq('등급 — 일반 유저는 기본 가입회원 뱃지 없음', grades.get('일반인'), undefined)
  check('등급 — 일반 유저는 맵에 아예 없다', !grades.has('일반인'))
  eq('등급 — 2연속 수익도 뱃지 없음', grades.get('이연승'), undefined)
  check('등급 — 가입회원 라벨을 만들지 않는다', [...grades.values()].every((g) => g.label !== '가입회원'))
  const gradeSrc = readFileSync('src/lib/grade.ts', 'utf8')
  check('grade.ts — 기본 가입회원 분기 제거', !gradeSrc.includes("label: '가입회원'"))
}

/* ------------------------------------------------------------ 3. 오늘 손익 · 미션 */

{
  const now = new Date(2026, 11, 21, 15, 0, 0).getTime()
  const today = new Date(2026, 11, 21, 9, 0, 0).getTime()
  const yesterday = new Date(2026, 11, 20, 23, 0, 0).getTime()
  const bets: MyBet[] = [
    { id: '1', predictionId: 'p1', side: 'yes', amount: 1000, payout: 1800, settled: true, createdAt: today, resolvedAt: today + 1000, autoKind: 'updown5' },
    { id: '2', predictionId: 'p2', side: 'no', amount: 1000, payout: 0, settled: true, createdAt: today + 2000, resolvedAt: today + 3000 },
    { id: '3', predictionId: 'p3', side: 'yes', amount: 500, payout: 900, settled: true, createdAt: yesterday, resolvedAt: yesterday + 1000 },
    { id: '4', predictionId: 'p4', side: 'yes', amount: 1000, payout: null, settled: false, createdAt: today + 4000 },
  ]
  eq('오늘 손익 — 오늘 정산분만 합산', todayNet(bets, now), -200)
  eq('오늘 베팅 수 — 오늘 건만', todayBetCount(bets, now), 3)
  eq('오늘 베팅 수 — 5분 예측만', todayBetCount(bets, now, (bet) => bet.autoKind === 'updown5'), 1)
  eq('어제 기준으로는 전날 정산분까지 포함', todayNet(bets, yesterday), 200)
}

if (failures) {
  console.error(`\n${failures}/${checks} checks failed`)
  process.exit(1)
}
console.log(`✓ ${checks} checks passed`)
