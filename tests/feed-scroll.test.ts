/* 피드 채팅 스크롤·입력 보조 단위 테스트 — `npm run test:feed` 로 돌린다.
 *
 * 브라우저 없이 순수 로직만 확인한다:
 *  · 맨 아래 판정(여유 96px)과 맨 아래 scrollTop 계산
 *  · 첫 로드·내 글·남의 글에 따른 스크롤 동작(맨 아래 고정 / 새 글 보기 / 없음)
 *  · 한글 IME 조합 중 Enter 는 전송하지 않는다
 *  · 전송 실패 시 입력 복원은 새로 입력한 내용을 덮지 않는다
 */
import {
  STICK_THRESHOLD,
  bottomScrollTop,
  distanceFromBottom,
  isNearBottom,
  restoreAfterFailedSend,
  scrollActionFor,
  shouldIgnoreEnterForIme,
  splitFresh,
} from '../src/lib/feedScroll'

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

/* ------------------------------------------------------------ 맨 아래 판정 */

const atBottom = { scrollHeight: 2000, scrollTop: 1500, clientHeight: 500 }
const nearBottom = { scrollHeight: 2000, scrollTop: 1420, clientHeight: 500 } // 80 남음
const readingUp = { scrollHeight: 2000, scrollTop: 300, clientHeight: 500 }

eq('맨 아래 거리 0', distanceFromBottom(atBottom), 0)
eq('맨 아래 거리 80', distanceFromBottom(nearBottom), 80)
check('맨 아래는 붙어 있다', isNearBottom(atBottom))
check('여유 안(80px)은 붙어 있다', isNearBottom(nearBottom))
check('위로 올려 읽는 중은 이탈', !isNearBottom(readingUp))
check('여유 경계값과 같으면 이탈', !isNearBottom({ scrollHeight: 2000, scrollTop: 1500 - STICK_THRESHOLD, clientHeight: 500 }))
eq('맨 아래 scrollTop', bottomScrollTop(atBottom), 1500)
eq('내용이 짧으면 scrollTop 0', bottomScrollTop({ scrollHeight: 300, clientHeight: 500 }), 0)
check('음수 거리는 0 으로', distanceFromBottom({ scrollHeight: 100, scrollTop: 0, clientHeight: 500 }) === 0)

/* ------------------------------------------------------------ 새 항목 분류 */

type Row = { id: string; author: string }
const row = (id: string, author: string): Row => ({ id, author })
const old = [row('a', '민수'), row('b', '나')]

eq('첫 로드 — 이전 목록이 비면 목록이 도착한 순간만 첫 로드', splitFresh(new Set<string>(), old, '나'), {
  fresh: [],
  isFirstLoad: true,
  ownFresh: false,
})
eq('빈 목록은 첫 로드가 아니다', splitFresh(new Set<string>(), [], '나'), {
  fresh: [],
  isFirstLoad: false,
  ownFresh: false,
})
const prevIds = new Set(['a', 'b'])
eq('새 항목 없음', splitFresh(prevIds, old, '나'), { fresh: [], isFirstLoad: false, ownFresh: false })
const withOther = [...old, row('c', '민수')]
eq('남의 새 글', splitFresh(prevIds, withOther, '나'), {
  fresh: [row('c', '민수')],
  isFirstLoad: false,
  ownFresh: false,
})
const withMine = [...old, row('d', '나')]
eq('내 새 글', splitFresh(prevIds, withMine, '나'), {
  fresh: [row('d', '나')],
  isFirstLoad: false,
  ownFresh: true,
})

/* ------------------------------------------------------------ 스크롤 동작 */

eq('첫 로드는 무조건 맨 아래', scrollActionFor({ isFirstLoad: true, freshCount: 0, ownFresh: false, stuckToBottom: false }), 'pin')
eq('새 항목 없으면 아무것도 안 함', scrollActionFor({ isFirstLoad: false, freshCount: 0, ownFresh: false, stuckToBottom: true }), 'none')
eq('내 글은 위를 보고 있어도 맨 아래로', scrollActionFor({ isFirstLoad: false, freshCount: 1, ownFresh: true, stuckToBottom: false }), 'pin')
eq('남의 글 + 맨 아래 고정 중이면 따라 내려감', scrollActionFor({ isFirstLoad: false, freshCount: 1, ownFresh: false, stuckToBottom: true }), 'pin')
eq('남의 글 + 예전 채팅 읽는 중이면 새 글 보기', scrollActionFor({ isFirstLoad: false, freshCount: 1, ownFresh: false, stuckToBottom: false }), 'notify')

/* ------------------------------------------------------------ IME Enter */

check('조합 중 Enter 는 무시', shouldIgnoreEnterForIme({ key: 'Enter', isComposing: true }))
check('keyCode 229 Enter 는 무시', shouldIgnoreEnterForIme({ key: 'Enter', isComposing: false, keyCode: 229 }))
check('조합이 끝난 Enter 는 전송', !shouldIgnoreEnterForIme({ key: 'Enter', isComposing: false, keyCode: 13 }))
check('다른 키는 Enter 판정과 무관', !shouldIgnoreEnterForIme({ key: 'a', isComposing: true }))

/* ------------------------------------------------------------ 전송 실패 복원 */

eq('비어 있으면 보내려던 내용 복원', restoreAfterFailedSend('', '안녕'), '안녕')
eq('그 사이 새로 입력했으면 덮지 않는다', restoreAfterFailedSend('다음 말', '안녕'), '다음 말')

if (failures > 0) {
  console.error(`\n${failures} of ${checks} checks failed`)
  process.exit(1)
}
console.log(`feed-scroll: ${checks} checks passed`)
