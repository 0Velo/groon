/* 좋아요(하트) 중복 방지 회귀 테스트 — `npm run test:social` 로 돌린다.
 *
 * 확인하는 것:
 *  · 빠른 연타·더블클릭: 요청이 날아가 있는 동안(in-flight) 추가 탭은 무시되고 요청은 1건만 나간다
 *  · 좋아요 → 취소 → 좋아요: 카운트가 1 → 0 → 1 로만 움직이고 2 이상으로 뛰지 않는다
 *  · Realtime 시뮬레이션: 내 INSERT 에코·같은 사용자 중복 INSERT·모르는 DELETE 가 와도 카운트가 안 뛴다
 *  · 서버 재조회(스냅샷): (item_id, user_id) 행이 중복돼 와도 한 사람은 한 번만 센다
 *  · 실패 롤백: 내가 바꾼 key 만 되돌리고, 그 사이 다른 사람의 좋아요는 덮지 않는다
 *  · 23505(이미 있음)는 성공으로 처리해 중복 행/중복 카운트를 만들지 않는다
 *  · SocialBar: 하트와 카운트 span 의 key 가 겹치지 않는다(하트가 ♡♥ 두 개로 보이던 원인)
 */
import { readFileSync } from 'node:fs'
import { LikeBook, groupLikeRows, likeStateOf, uniqueLikers, DUPLICATE_KEY, type LikeError, type LikeResult, type LikeTransport } from '../src/hooks/feed/likes'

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

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

interface Call {
  kind: 'insert' | 'remove'
  itemId: string
  uid: string
}

/** 테스트용 저장소 — 실제 DB 처럼 (item_id, user_id) 행을 Set 으로 들고 있다. */
class FakeServer implements LikeTransport {
  rows = new Set<string>()
  calls: Call[] = []
  /** 있으면 요청이 이 deferred 가 풀릴 때까지 날아가지 않는다. */
  gate: Deferred<void> | null = null
  failNext: LikeError | null = null
  latencyMs = 0

  private key(itemId: string, uid: string): string {
    return `${itemId}|${uid}`
  }

  private async wait(): Promise<void> {
    if (this.gate) await this.gate.promise
    if (this.latencyMs > 0) await new Promise((r) => setTimeout(r, this.latencyMs))
  }

  async insert(itemId: string, uid: string): Promise<LikeResult> {
    this.calls.push({ kind: 'insert', itemId, uid })
    await this.wait()
    if (this.failNext) {
      const error = this.failNext
      this.failNext = null
      return { error }
    }
    const k = this.key(itemId, uid)
    if (this.rows.has(k)) return { error: { code: DUPLICATE_KEY, message: 'duplicate key value violates unique constraint' } }
    this.rows.add(k)
    return { error: null }
  }

  async remove(itemId: string, uid: string): Promise<LikeResult> {
    this.calls.push({ kind: 'remove', itemId, uid })
    await this.wait()
    if (this.failNext) {
      const error = this.failNext
      this.failNext = null
      return { error }
    }
    this.rows.delete(this.key(itemId, uid))
    return { error: null }
  }
}

const ITEM = 'item-1'
const ME = 'user-me'
const OTHER = 'user-other'

function stateOf(book: LikeBook, itemId = ITEM, viewer = ME) {
  return likeStateOf(book.likersOf(itemId), viewer)
}

async function run(): Promise<void> {
  /* ------------------------------------------------ 단위: Set 중복 제거 */
  eq('uniqueLikers 는 같은 key 를 한 번만', uniqueLikers(['a', 'a', 'b', 'a']), ['a', 'b'])
  eq('likeStateOf: 중복 key 는 1로 센다', likeStateOf(['me', 'me', 'me'], 'me'), { count: 1, mine: true })
  eq('likeStateOf: 로그인 전(viewer null)은 mine=false', likeStateOf(['a'], null), { count: 1, mine: false })
  const grouped = groupLikeRows([
    { item_id: 'x', user_id: 'u1' },
    { item_id: 'x', user_id: 'u1' },
    { item_id: 'x', user_id: 'u2' },
    { item_id: null, user_id: 'u3' },
    { item_id: 'y', user_id: null },
  ])
  eq('groupLikeRows: 중복 행을 Set 으로 합친다', [...(grouped.get('x') ?? [])], ['u1', 'u2'])
  eq('groupLikeRows: 빈 값은 버린다', grouped.has('y'), false)

  /* ------------------------------------------------ 1. 한 번 누르면 1 */
  {
    const book = new LikeBook()
    const server = new FakeServer()
    const out = await book.toggle(ITEM, ME, server)
    check('첫 탭 성공', out.ok)
    eq('첫 탭 뒤 카운트 1 · 내 하트', stateOf(book), { count: 1, mine: true })
    eq('요청은 INSERT 1건', server.calls, [{ kind: 'insert', itemId: ITEM, uid: ME }])
    check('서버 행 1건', server.rows.size === 1)
  }

  /* ------------------------------------------------ 2. 빠른 연타(더블클릭) */
  {
    const book = new LikeBook()
    const server = new FakeServer()
    server.gate = deferred<void>()
    const first = book.toggle(ITEM, ME, server)
    const second = book.toggle(ITEM, ME, server)
    const third = book.toggle(ITEM, ME, server)
    const [out2, out3] = await Promise.all([second, third])
    check('연타 2번째는 잠금으로 무시', out2.ignored === true)
    check('연타 3번째도 잠금으로 무시', out3.ignored === true)
    eq('잠금 중에도 낙관적 카운트는 1', stateOf(book), { count: 1, mine: true })
    eq('요청은 INSERT 1건만', server.calls.length, 1)
    server.gate.resolve()
    const firstOut = await first
    check('첫 탭은 성공', firstOut.ok)
    eq('연타 후에도 카운트 1', stateOf(book), { count: 1, mine: true })
    eq('연타 후 서버 행 1건', server.rows.size, 1)
  }

  /* ------------------------------------------------ 3. 좋아요 → 취소 → 좋아요 */
  {
    const book = new LikeBook()
    const server = new FakeServer()
    const expectCounts: number[] = []
    const unsub = book.subscribe(() => expectCounts.push(stateOf(book).count))
    await book.toggle(ITEM, ME, server)
    eq('좋아요 뒤 1', stateOf(book), { count: 1, mine: true })
    await book.toggle(ITEM, ME, server)
    eq('취소 뒤 0', stateOf(book), { count: 0, mine: false })
    await book.toggle(ITEM, ME, server)
    eq('다시 좋아요 뒤 1', stateOf(book), { count: 1, mine: true })
    unsub()
    eq('요청 순서는 INSERT → DELETE → INSERT', server.calls.map((c) => c.kind), ['insert', 'remove', 'insert'])
    check('카운트가 2 이상으로 뛴 적 없음', expectCounts.every((n) => n <= 1), expectCounts)
    check('서버 행 1건', server.rows.size === 1)
  }

  /* ------------------------------------------------ 4. Realtime 시뮬레이션 */
  {
    const book = new LikeBook()
    const server = new FakeServer()
    server.latencyMs = 5
    await book.toggle(ITEM, ME, server)
    eq('내 좋아요 직후 1', stateOf(book), { count: 1, mine: true })
    // 내 INSERT 에코가 낙관적 반영 뒤에 도착
    book.addRemoteLiker(ITEM, ME)
    eq('내 INSERT 에코가 와도 1', stateOf(book), { count: 1, mine: true })
    // 같은 에코가 중복 도착(재연결·중복 이벤트)
    book.addRemoteLiker(ITEM, ME)
    book.addRemoteLiker(ITEM, ME)
    eq('중복 에코에도 1', stateOf(book), { count: 1, mine: true })
    // 다른 사람 좋아요 — 에코가 두 번 와도 한 번만
    book.addRemoteLiker(ITEM, OTHER)
    book.addRemoteLiker(ITEM, OTHER)
    eq('다른 사람은 한 명으로 센다', stateOf(book), { count: 2, mine: true })
    eq('다른 사람이 보면 카운트는 같고 mine=true', likeStateOf(book.likersOf(ITEM), OTHER), { count: 2, mine: true })
    eq('제3자가 보면 mine=false', likeStateOf(book.likersOf(ITEM), 'user-3'), { count: 2, mine: false })
    // 모르는 사용자 DELETE — 카운트가 내려가지 않는다
    book.removeRemoteLiker(ITEM, 'ghost')
    eq('없는 사용자 DELETE 는 무시', stateOf(book), { count: 2, mine: true })
    // 다른 사람 취소
    book.removeRemoteLiker(ITEM, OTHER)
    book.removeRemoteLiker(ITEM, OTHER)
    eq('다른 사람 취소 뒤 1', stateOf(book), { count: 1, mine: true })
    // 내 취소 → 내 DELETE 에코가 뒤늦게 와도 문제없음
    await book.toggle(ITEM, ME, server)
    eq('내 취소 뒤 0', stateOf(book), { count: 0, mine: false })
    book.removeRemoteLiker(ITEM, ME)
    eq('내 DELETE 에코 뒤에도 0', stateOf(book), { count: 0, mine: false })
  }

  /* ------------------------------------------------ 5. 서버 재조회 스냅샷 */
  {
    const book = new LikeBook()
    book.replaceFromRows(
      [
        { item_id: ITEM, user_id: ME },
        { item_id: ITEM, user_id: ME },
        { item_id: ITEM, user_id: OTHER },
        { item_id: ITEM, user_id: OTHER },
        { item_id: 'item-2', user_id: ME },
      ],
      [ITEM, 'item-2', 'item-3'],
    )
    eq('중복 행 스냅샷: 1명은 1로', stateOf(book), { count: 2, mine: true })
    eq('행이 없는 글은 0', stateOf(book, 'item-3'), { count: 0, mine: false })
    // 재조회가 또 와도 같음
    book.replaceFromRows([{ item_id: ITEM, user_id: ME }, { item_id: ITEM, user_id: OTHER }], [ITEM])
    eq('같은 스냅샷 재적용에도 2', stateOf(book), { count: 2, mine: true })
  }

  /* ------------------------------------------------ 6. 조회 중 낙관적 상태 보존 */
  {
    const book = new LikeBook()
    const server = new FakeServer()
    server.gate = deferred<void>()
    const pending = book.toggle(ITEM, ME, server)
    // 요청이 날아가는 사이 새 글 도착으로 전체 재조회가 돌아 옛 값(0)을 들고 와도
    book.replaceFromRows([{ item_id: 'item-2', user_id: OTHER }], [ITEM, 'item-2'])
    eq('진행 중인 글은 낙관적 1 유지', stateOf(book), { count: 1, mine: true })
    eq('다른 글은 스냅샷 반영', stateOf(book, 'item-2', OTHER), { count: 1, mine: true })
    server.gate.resolve()
    await pending
    eq('완료 뒤에도 1', stateOf(book), { count: 1, mine: true })
  }

  /* ------------------------------------------------ 7. 실패 롤백 — 내 변경만 되돌림 */
  {
    const book = new LikeBook()
    const server = new FakeServer()
    server.gate = deferred<void>()
    server.failNext = { message: 'network down' }
    const pending = book.toggle(ITEM, ME, server)
    eq('낙관적 1', stateOf(book), { count: 1, mine: true })
    // 실패하기 전에 다른 사람의 좋아요가 Realtime 으로 들어옴
    book.addRemoteLiker(ITEM, OTHER)
    eq('다른 사람 반영으로 2', stateOf(book), { count: 2, mine: true })
    server.gate.resolve()
    const out = await pending
    check('실패 결과', !out.ok && out.error?.message === 'network down')
    eq('실패 롤백은 내 하트만 빼고 다른 사람은 남긴다', stateOf(book), { count: 1, mine: false })
    eq('다른 사람이 보면 여전히 1', likeStateOf(book.likersOf(ITEM), OTHER), { count: 1, mine: true })
  }

  /* ------------------------------------------------ 8. 취소 실패 롤백 */
  {
    const book = new LikeBook()
    const server = new FakeServer()
    await book.toggle(ITEM, ME, server)
    eq('좋아요 1', stateOf(book), { count: 1, mine: true })
    server.failNext = { message: 'timeout' }
    const out = await book.toggle(ITEM, ME, server)
    check('취소 실패', !out.ok)
    eq('취소 실패 뒤 다시 좋아요 상태로 복구', stateOf(book), { count: 1, mine: true })
    check('서버 행 유지', server.rows.has(`${ITEM}|${ME}`))
  }

  /* ------------------------------------------------ 9. 23505(이미 좋아요)는 성공 */
  {
    const book = new LikeBook()
    const server = new FakeServer()
    server.rows.add(`${ITEM}|${ME}`) // 다른 탭에서 이미 눌렀지만 이 화면은 아직 모름
    const out = await book.toggle(ITEM, ME, server)
    check('중복 INSERT 는 성공으로 처리', out.ok)
    eq('카운트 1', stateOf(book), { count: 1, mine: true })
    eq('서버 행 여전히 1건', server.rows.size, 1)
  }

  /* ------------------------------------------------ 10. 다른 글은 서로 막지 않는다 */
  {
    const book = new LikeBook()
    const server = new FakeServer()
    server.gate = deferred<void>()
    const a = book.toggle(ITEM, ME, server)
    const b = book.toggle('item-2', ME, server)
    eq('두 글 모두 낙관적 1', [stateOf(book).count, stateOf(book, 'item-2').count], [1, 1])
    server.gate.resolve()
    const [outA, outB] = await Promise.all([a, b])
    check('두 글 모두 성공', outA.ok && outB.ok)
    eq('요청 2건', server.calls.length, 2)
  }

  /* ------------------------------------------------ 11. 로그인 전(uid 없음) */
  {
    const book = new LikeBook()
    const server = new FakeServer()
    const out = await book.toggle(ITEM, '', server)
    check('uid 없으면 요청하지 않는다', !out.ok && server.calls.length === 0)
    eq('상태 변화 없음', stateOf(book), { count: 0, mine: false })
  }

  /* ------------------------------------------------ 12. SocialBar key 충돌 회귀 방지 */
  {
    const src = readFileSync('src/components/SocialBar.tsx', 'utf8')
    check('heart-wrap 에 key={burst} 를 달지 않는다', !/heart-wrap[^>]*key=\{burst\}/.test(src))
    check('카운트 span 에 key={likeCount} 를 달지 않는다', !/key=\{likeCount\}/.test(src))
    check('하트와 카운트 key 에 서로 다른 접두사가 붙는다', src.includes('heart-${burst}') && src.includes('likes-${likeCount}'))
  }
}

run()
  .then(() => {
    if (failures > 0) {
      console.error(`\n${failures} of ${checks} checks failed`)
      process.exit(1)
    }
    console.log(`social: ${checks} checks passed`)
  })
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
