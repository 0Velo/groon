/* Groon v0.10.0 신규 기능 단위 테스트 — `npm run test:v100`
 *
 *  · 오늘의 미션: KST 날짜 키·시작선, 완료 판정, 수령 상태, 로컬 폴백 원장
 *  · 채팅 `/` 슬래시 커맨드: 파싱·자동완성·시세/자랑 카드·타점 초안
 *  · 따라타기 공유 집계: 로컬 원장·병합·랭킹 점수(수익률 × (1 + 인원))·RPC 파싱
 *  · 첫 거래 30,000P 거래소 미션 데이터
 */
import type { FeedItem, SignalItem } from '../src/lib/types'
import type { MyBet } from '../src/lib/predictions/types'
import {
  DAILY_MISSIONS,
  DAILY_MISSION_REWARD,
  KST_OFFSET_MS,
  MISSION_STORAGE_KEY,
  isMissionDone,
  kstDayKey,
  kstDayStart,
  missionProgressOf,
  missionStatusOf,
  readLocalMissionClaims,
  writeLocalMissionClaim,
} from '../src/lib/missions'
import {
  DEFAULT_SIGNAL_LEVERAGE,
  buildBragCard,
  buildPriceCard,
  buildSignalDraft,
  chatCardOf,
  fmtSignedPct,
  isRunnableSlash,
  parseBragCard,
  parsePriceCard,
  parseSlash,
  resolvePriceCommand,
  resolveSignalCommand,
  suggestSlash,
} from '../src/lib/commands'
import {
  addLocalFollow,
  followBonusOf,
  isUuid,
  mergeFollowCount,
  parseFollowCounts,
  readLocalFollows,
  removeLocalFollow,
  signalScoreWithFollows,
} from '../src/lib/follows'
import {
  BLOFIN,
  EXCHANGE_MIN_DEPOSIT_USDT,
  EXCHANGE_MISSION_COMING_SOON,
  EXCHANGE_MISSION_POINTS,
  EXCHANGE_MISSION_STEPS,
  EXCHANGE_VERIFY_CHANNEL,
  GROON_DISCORD_URL,
  liveExchanges,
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

class MemStorage {
  private map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value))
  }
}

/* ------------------------------------------------------------ 1. 오늘의 미션 */

{
  // KST 는 UTC+9 — UTC 15:00 이 KST 자정이다.
  eq('KST 23:59:59 → 그날', kstDayKey(Date.UTC(2026, 11, 21, 14, 59, 59)), '2026-12-21')
  eq('KST 00:00:00 → 다음날', kstDayKey(Date.UTC(2026, 11, 21, 15, 0, 0)), '2026-12-22')
  eq('KST 자정 시작선', kstDayStart(Date.UTC(2026, 11, 21, 3, 0, 0)), Date.UTC(2026, 11, 20, 15, 0, 0))
  check('KST 자정 시작선 = 그날 00:00 KST', kstDayStart(Date.UTC(2026, 11, 21, 3, 0, 0)) + KST_OFFSET_MS === Date.UTC(2026, 11, 21, 0, 0, 0))
}

{
  eq('미션 2줄 · 각 +500P', [DAILY_MISSIONS.length, DAILY_MISSIONS.map((m) => m.key), DAILY_MISSIONS.every((m) => m.reward === DAILY_MISSION_REWARD && m.reward === 500)], [2, ['predict', 'feed'], true])
  eq('미션 문구', DAILY_MISSIONS.map((m) => m.title), ['5분 예측 1회 참여', '타점 또는 투표 1회'])
}

{
  const now = Date.UTC(2026, 11, 21, 6, 0, 0) // KST 15:00
  const start = kstDayStart(now)
  const bet = (id: string, createdAt: number): MyBet => ({
    id, predictionId: 'p1', side: 'yes', amount: 1000, payout: null, settled: false, createdAt,
  })
  const chat = (id: string, author: string, createdAt: number): FeedItem => ({
    id, kind: 'chat', author, text: 'hi', createdAt,
  })
  const signal = (id: string, author: string, createdAt: number): SignalItem => ({
    id, kind: 'signal', author, instId: 'BTC-USDT-SWAP', side: 'long', entry: 1, tp: 2, sl: 0.5, leverage: 10, note: '', createdAt,
  })
  const poll = (id: string, author: string, createdAt: number): FeedItem => ({
    id, kind: 'poll', author, question: '?', options: ['a', 'b'], createdAt,
  })

  eq('예측 미션 — 오늘 베팅 있음', isMissionDone('predict', { bets: [bet('b1', start + 1000)], feedItems: [], myName: '나', now }), true)
  eq('예측 미션 — 어제 베팅만 있음', isMissionDone('predict', { bets: [bet('b1', start - 1)], feedItems: [], myName: '나', now }), false)
  eq('피드 미션 — 오늘 내 타점', isMissionDone('feed', { bets: [], feedItems: [signal('s1', '나', start)], myName: '나', now }), true)
  eq('피드 미션 — 오늘 내 투표', isMissionDone('feed', { bets: [], feedItems: [poll('p1', '나', start + 5)], myName: '나', now }), true)
  eq('피드 미션 — 채팅은 아님', isMissionDone('feed', { bets: [], feedItems: [chat('c1', '나', start + 5)], myName: '나', now }), false)
  eq('피드 미션 — 남의 타점은 아님', isMissionDone('feed', { bets: [], feedItems: [signal('s2', '남', start + 5)], myName: '나', now }), false)
  eq('피드 미션 — 어제 타점은 아님', isMissionDone('feed', { bets: [], feedItems: [signal('s3', '나', start - 1)], myName: '나', now }), false)

  eq('수령 상태 — 진행 전', missionStatusOf({ done: false, claimed: false }), 'locked')
  eq('수령 상태 — 받을 수 있음', missionStatusOf({ done: true, claimed: false }), 'claimable')
  eq('수령 상태 — 이미 받음', missionStatusOf({ done: true, claimed: true }), 'claimed')
  eq('미션 진행 라벨', missionProgressOf([true, false]), { claimed: 1, total: 2, label: '1/2 수령' })
}

{
  const storage = new MemStorage()
  const day1 = Date.UTC(2026, 11, 21, 6, 0, 0)
  const day2 = Date.UTC(2026, 11, 22, 6, 0, 0)
  eq('로컬 수령 — 처음엔 없음', readLocalMissionClaims(day1, storage), [])
  eq('로컬 수령 — predict 기록', writeLocalMissionClaim('predict', day1, storage), ['predict'])
  eq('로컬 수령 — 같은 날 중복 없음', writeLocalMissionClaim('predict', day1, storage), ['predict'])
  eq('로컬 수령 — feed 추가', writeLocalMissionClaim('feed', day1, storage), ['predict', 'feed'])
  eq('로컬 수령 — 다음날은 비어 있음', readLocalMissionClaims(day2, storage), [])
  const raw = storage.getItem(MISSION_STORAGE_KEY)
  check('로컬 수령 — 날짜 키와 함께 저장', !!raw && raw.includes('"day":"2026-12-21"'), raw)
}

/* ------------------------------------------------------------ 2. `/` 슬래시 커맨드 */

{
  eq('파싱 — 일반 문장', parseSlash('안녕하세요'), { kind: 'none' })
  eq('파싱 — 슬래시만', parseSlash('/'), { kind: 'partial' })
  eq('파싱 — 명령 이름 일부', parseSlash('/시'), { kind: 'partial' })
  eq('파싱 — /시세 BTC', parseSlash('/시세 BTC'), { kind: 'command', command: '시세', args: ['BTC'] })
  eq('파싱 — /타점 SOL 롱 10x', parseSlash('/타점 SOL 롱 10x'), { kind: 'command', command: '타점', args: ['SOL', '롱', '10x'] })
  eq('파싱 — /예측', parseSlash('/예측'), { kind: 'command', command: '예측', args: [] })
  eq('파싱 — /자랑', parseSlash('/자랑'), { kind: 'command', command: '자랑', args: [] })
  eq('파싱 — 모르는 명령', parseSlash('/없는거'), { kind: 'unknown', name: '없는거' })
  eq('파싱 — 앞 공백 허용', parseSlash('  /시세 ETH'), { kind: 'command', command: '시세', args: ['ETH'] })
}

{
  eq('시세 명령 — 소문자 btc', resolvePriceCommand(['btc']), { symbol: 'BTC', instId: 'BTC-USDT-SWAP' })
  eq('시세 명령 — XRP', resolvePriceCommand(['XRP']), { symbol: 'XRP', instId: 'XRP-USDT-SWAP' })
  eq('시세 명령 — 종목 누락', resolvePriceCommand([]), null)
  eq('시세 명령 — 숫자만은 종목 아님', resolvePriceCommand(['123']), null)
}

{
  const long = resolveSignalCommand(['BTC', '롱'])
  eq('타점 명령 — BTC 롱 기본 10x', [long.ok, long.instId, long.side, long.leverage], [true, 'BTC-USDT-SWAP', 'long', DEFAULT_SIGNAL_LEVERAGE])
  const short = resolveSignalCommand(['SOL', '숏', '20x'])
  eq('타점 명령 — SOL 숏 20x', [short.ok, short.instId, short.side, short.leverage], [true, 'SOL-USDT-SWAP', 'short', 20])
  const alt = resolveSignalCommand(['ETH', 'long', '5배'])
  eq('타점 명령 — 영문·배 표기', [alt.ok, alt.side, alt.leverage], [true, 'long', 5])
  const clamp = resolveSignalCommand(['DOGE', '숏', '999x'])
  eq('타점 명령 — 레버리지 100 상한', clamp.leverage, 100)
  const missingSide = resolveSignalCommand(['BTC'])
  eq('타점 명령 — 방향 누락', [missingSide.ok, missingSide.missing, missingSide.instId], [false, 'side', 'BTC-USDT-SWAP'])
  const missingSymbol = resolveSignalCommand([])
  eq('타점 명령 — 종목 누락', [missingSymbol.ok, missingSymbol.missing, missingSymbol.instId], [false, 'symbol', undefined])
}

{
  const all = suggestSlash('/')
  eq('자동완성 — / 는 명령 4개', all.map((item) => item.label), ['/시세', '/타점', '/예측', '/자랑'])
  eq('자동완성 — 인자 있는 명령은 공백까지', all.map((item) => item.insert), ['/시세 ', '/타점 ', '/예측', '/자랑'])
  eq('자동완성 — /시 는 시세 하나', suggestSlash('/시').map((item) => item.label), ['/시세'])
  const syms = suggestSlash('/시세')
  eq('자동완성 — /시세 는 인기 종목 목록', [syms[0]?.label, syms[0]?.insert, syms.length >= 4], ['BTC', '/시세 BTC', true])
  eq('자동완성 — /시세 BT 필터', suggestSlash('/시세 BT').map((item) => item.insert), ['/시세 BTC'])
  eq('자동완성 — 완성된 /시세 BTC 는 숨김', suggestSlash('/시세 BTC'), [])
  const tSym = suggestSlash('/타점')
  eq('자동완성 — /타점 는 종목 → 다음 칸', [tSym[0]?.label, tSym[0]?.insert], ['BTC', '/타점 BTC '])
  eq('자동완성 — /타점 BTC 는 방향', suggestSlash('/타점 BTC ').map((item) => item.insert), ['/타점 BTC 롱', '/타점 BTC 숏'])
  eq('자동완성 — /타점 BTC (공백 없이)도 방향', suggestSlash('/타점 BTC').map((item) => item.insert), ['/타점 BTC 롱', '/타점 BTC 숏'])
  eq('자동완성 — 완성된 /타점 BTC 롱 은 숨김', suggestSlash('/타점 BTC 롱'), [])
  const levs = suggestSlash('/타점 BTC 롱 ')
  eq('자동완성 — 방향 뒤에는 레버리지', [levs.map((item) => item.label), levs[0]?.insert], [['5x', '10x', '20x', '50x'], '/타점 BTC 롱 5x'])
  eq('자동완성 — /예측 은 바로 실행', suggestSlash('/예측'), [])
  eq('자동완성 — 일반 문장은 없음', suggestSlash('안녕'), [])
}

{
  eq('실행 가능 — /예측', isRunnableSlash('/예측'), true)
  eq('실행 가능 — /자랑', isRunnableSlash('/자랑'), true)
  eq('실행 가능 — /시세 BTC', isRunnableSlash('/시세 BTC'), true)
  eq('실행 가능 — /시세 (종목 없음)', isRunnableSlash('/시세'), false)
  eq('실행 가능 — /타점 BTC (방향 없음)', isRunnableSlash('/타점 BTC'), false)
  eq('실행 가능 — /타점 BTC 롱', isRunnableSlash('/타점 BTC 롱'), true)
  eq('실행 가능 — /타점 SOL 숏 20x 공백 포함', isRunnableSlash('/타점 SOL 숏 20x '), true)
  eq('실행 가능 — 일반 문장', isRunnableSlash('hi'), false)
}

{
  eq('등락률 표기 +', fmtSignedPct(2.314), '+2.31%')
  eq('등락률 표기 -', fmtSignedPct(-1.5), '-1.50%')
  eq('등락률 표기 0', fmtSignedPct(0), '0.00%')
  const card = buildPriceCard('BTC', { last: 97123.4, changePct: 2.314 })
  eq('시세 카드 문구', card, '시세 · BTC $97,123.4 (+2.31%)')
  eq('시세 카드 파싱', parsePriceCard(card), { symbol: 'BTC', priceText: '97,123.4', changePct: 2.31 })
  const down = buildPriceCard('sol', { last: 57.39, changePct: -4.2 })
  eq('시세 카드 — SOL 하락', down, '시세 · SOL $57.390 (-4.20%)')
  check('시세 카드 — 하락 파싱', parsePriceCard(down)?.changePct === -4.2)
  eq('시세 카드 — 일반 문장은 null', parsePriceCard('시세 그냥'), null)
}

{
  const brag = buildBragCard({ todayNet: 12500, hitRate: 66.7, streak: 3 })
  eq('자랑 카드 문구', brag, '자랑 · 오늘 손익 +12,500P · 적중률 67% · 3연승')
  const loss = buildBragCard({ todayNet: -3000, hitRate: null, streak: 0 })
  eq('자랑 카드 문구 — 손실·무전적', loss, '자랑 · 오늘 손익 -3,000P · 연승 0')
  eq('자랑 카드 파싱', parseBragCard(brag)?.body, '오늘 손익 +12,500P · 적중률 67% · 3연승')
  eq('채팅 카드 — 시세', chatCardOf(buildPriceCard('ETH', { last: 3200.5, changePct: 1.2 }))?.kind, 'price')
  eq('채팅 카드 — 자랑', chatCardOf(brag)?.kind, 'brag')
  eq('채팅 카드 — 일반 텍스트', chatCardOf('오늘도 홀딩'), null)
}

{
  const draft = buildSignalDraft({ instId: 'BTC-USDT-SWAP', side: 'long', leverage: 10 }, 100)
  eq('타점 초안 — 롱 10x (2.5% / 1%)', draft, {
    instId: 'BTC-USDT-SWAP', side: 'long', entry: 100, tp: 102.5, sl: 99, leverage: 10, note: '',
  })
  const short = buildSignalDraft({ instId: 'SOL-USDT-SWAP', side: 'short' }, 50)
  eq('타점 초안 — 숏 기본 레버리지 10x', [short?.side, short?.leverage, short?.tp, short?.sl], ['short', 10, 48.75, 50.5])
  eq('타점 초안 — 가격 없음', buildSignalDraft({ instId: 'SOL-USDT-SWAP', side: 'long' }, 0), null)
}

/* ------------------------------------------------------------ 3. 따라타기 집계 */

{
  const storage = new MemStorage()
  eq('로컬 원장 — 처음엔 비어 있음', readLocalFollows(storage), [])
  eq('로컬 원장 — 추가', addLocalFollow('sig-1', storage), ['sig-1'])
  eq('로컬 원장 — 중복 추가 없음', addLocalFollow('sig-1', storage), ['sig-1'])
  eq('로컬 원장 — 두 번째 추가', addLocalFollow('sig-2', storage), ['sig-1', 'sig-2'])
  eq('로컬 원장 — 제거', removeLocalFollow('sig-1', storage), ['sig-2'])
  eq('로컬 원장 — 없는 것 제거', removeLocalFollow('nope', storage), ['sig-2'])
}

{
  eq('병합 — 서버 0 · 로컬 아님', mergeFollowCount(0, false), 0)
  eq('병합 — 서버 0 · 로컬 따라타는 중이면 1명', mergeFollowCount(0, true), 1)
  eq('병합 — 서버 3 · 로컬 포함이면 3명', mergeFollowCount(3, true), 3)
  eq('병합 — 서버 3 · 로컬 아님도 3명', mergeFollowCount(3, false), 3)
  eq('병합 — 이상한 서버 값은 0 취급', mergeFollowCount(Number.NaN, true), 1)
}

{
  eq('따라타기 점수 — 수익률 10% · 2명 → 30', signalScoreWithFollows(10, 2), 30)
  eq('따라타기 점수 — 인원 0 → 수익률 그대로', signalScoreWithFollows(10, 0), 10)
  eq('따라타기 점수 — 수익률 없음 → 0', signalScoreWithFollows(null, 3), 0)
  eq('따라타기 보너스 — 10% · 2명 → 20', followBonusOf(10, 2), 20)
  eq('따라타기 보너스 — 음수 수익률', followBonusOf(-5, 3), -15)
}

{
  eq('RPC 카운트 파싱', parseFollowCounts([
    { signal_id: 'a', followers: '3' },
    { signal_id: 'b', followers: 0 },
    { signal_id: '', followers: 2 },
    { signal_id: 'c', followers: null },
  ]), { a: 3 })
  eq('RPC 카운트 파싱 — 배열 아님', parseFollowCounts(null), {})
  eq('UUID 판정 — 서버 타점 id', isUuid('46addf74-93a5-4aef-9f47-48a8497ed2b5'), true)
  eq('UUID 판정 — 로컬 id', isUuid('local-abc'), false)
}

{
  // 랭킹 통합: A 는 +10% 타점에 따라탄 2명 → 30점, B 는 +20% 타점에 0명 → 20점 → A 가 1위.
  const a = signalScoreWithFollows(10, 2)
  const b = signalScoreWithFollows(20, 0)
  check('랭킹 — 따라탄 인원 점수가 순위를 바꾼다', a > b && a === 30 && b === 20, { a, b })
}

/* ------------------------------------------------------------ 4. 거래소 미션 (v0.11.0 BloFin 단독) */

{
  eq('거래소 미션 — BloFin 단독 설정', BLOFIN.name, 'BloFin')
  eq('BloFin 어필리에이트 UID', BLOFIN.uid, '61143752015')
  eq('Groon 디스코드 링크', GROON_DISCORD_URL, 'https://discord.gg/groon')
  eq('첫 거래 미션 포인트', EXCHANGE_MISSION_POINTS, 30_000)
  eq('최소 입금 10 USDT', EXCHANGE_MIN_DEPOSIT_USDT, 10)
  eq('#가입인증 채널', EXCHANGE_VERIFY_CHANNEL, '#가입인증')
  eq('초대코드 공개 전 — 라이브 거래소 없음', liveExchanges().length, 0)
  check('준비 중 문구 — 블로핀', EXCHANGE_MISSION_COMING_SOON.includes('블로핀') && EXCHANGE_MISSION_COMING_SOON.includes('준비 중'))
  eq('미션 단계 4개', EXCHANGE_MISSION_STEPS.map((step) => step.id), ['signup', 'deposit', 'trade', 'verify'])
  check('가입 단계 제목 — BloFin 가입', EXCHANGE_MISSION_STEPS[0].title === 'BloFin 가입')
  check('마지막 단계가 UID 인증', EXCHANGE_MISSION_STEPS[3].title.includes('#가입인증') && EXCHANGE_MISSION_STEPS[3].body.includes('UID 인증'))
}

if (failures > 0) {
  console.error(`\n${failures} of ${checks} checks failed`)
  process.exit(1)
}
console.log(`✓ ${checks} checks passed`)
