/* Groon v0.18.0 — 🔔 알림 복귀 · 피드 자동 재조회 · 관리자 전용 투표 참여자 명단
 *
 *  ① 앱 복귀(visibilitychange · focus · pageshow · online) + SW message(GROON_PUSH_OPEN) 시
 *     조용한 재조회(silentRefetch) — 1.5초 중복 억제, 화면 깜빡임 없이 신규·수정·삭제 반영
 *  ② Realtime 채널 CHANNEL_ERROR · TIMED_OUT · CLOSED → 백오프 재구독 + 재조회
 *  ③ sw.js — CACHE groon-v0.18.0 · notificationclick 이 열린 창에 GROON_PUSH_OPEN postMessage 후 focus
 *  ④ 관리자(isAdmin) 전용 투표 참여자 명단 — 항목별 누가 투표했는지, 비관리자는 버튼·명단 비노출
 *  ⑤ 버전: package.json 0.18.0 · index.html · sw.js · manifest · docs/ 빌드
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import vm from 'node:vm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  FEED_RESUME_DEBOUNCE_MS,
  GROON_PUSH_OPEN,
  REALTIME_RETRY_BASE_MS,
  REALTIME_RETRY_MAX_MS,
  bindFeedResume,
  reconcileFeedItems,
  realtimeRetryDelay,
  shouldReconnectFeedChannel,
} from '../src/hooks/feed/resume'
import { groupPollVoters, votersByOption, type PollVoteRow } from '../src/lib/pollVoters'
import { DICTIONARY, setLang } from '../src/lib/i18n'
import type { FeedItem, PollItem, PollVoter } from '../src/lib/types'
import { PollCard } from '../src/components/PollCard'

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

/* ------------------------------------------------------------ 1. 순수 복귀 로직 */

{
  const chat = (id: string, createdAt: number, text: string): FeedItem => ({
    id, kind: 'chat', author: '민수', text, createdAt,
  })
  const a = chat('a', 1000, '안녕')
  const b = chat('b', 2000, 'ㅋㅋ')

  const prev = [a, b]
  const same = reconcileFeedItems([a, b], [b, a])
  check('변화 없음 — 순서를 맞춰 돌려줌', same.length === 2 && same[0].id === 'a' && same[1].id === 'b')
  check('내용이 같으면 prev 참조 그대로', reconcileFeedItems(prev, [b, a]) === prev)

  const inserted = reconcileFeedItems(prev, [chat('c', 3000, '새 글'), a, b])
  eq('신규 추가 — createdAt 순서', inserted.map((item) => item.id), ['a', 'b', 'c'])

  const updated = reconcileFeedItems(prev, [a, chat('b', 2000, '수정됨')])
  check('수정 반영', updated !== prev && updated[1].kind === 'chat' && updated[1].text === '수정됨', updated)

  const deleted = reconcileFeedItems(prev, [b])
  eq('삭제 반영', deleted.map((item) => item.id), ['b'])

  check('빈 응답 — 기존 목록 보호(사라지지 않음)', reconcileFeedItems(prev, []) === prev)

  check('CHANNEL_ERROR 재구독', shouldReconnectFeedChannel('CHANNEL_ERROR'))
  check('TIMED_OUT 재구독', shouldReconnectFeedChannel('TIMED_OUT'))
  check('CLOSED 재구독', shouldReconnectFeedChannel('CLOSED'))
  check('SUBSCRIBED 는 재구독 안 함', !shouldReconnectFeedChannel('SUBSCRIBED'))
  check('JOINING 은 재구독 안 함', !shouldReconnectFeedChannel('JOINING'))

  eq('백오프 1차 3초', realtimeRetryDelay(0), REALTIME_RETRY_BASE_MS)
  eq('백오프 2차 6초', realtimeRetryDelay(1), 6000)
  eq('백오프 3차 12초', realtimeRetryDelay(2), 12000)
  check('백오프 최대 60초 상한', realtimeRetryDelay(20) === REALTIME_RETRY_MAX_MS)
  check('백오프 음수 방어', realtimeRetryDelay(-3) === REALTIME_RETRY_BASE_MS)
}

/* ------------------------------------------------------------ 2. 복귀 신호 배선(가짜 DOM) */

type Listener = (event?: unknown) => void

function emitter() {
  const map = new Map<string, Set<Listener>>()
  return {
    addEventListener(type: string, fn: Listener) {
      if (!map.has(type)) map.set(type, new Set())
      map.get(type)!.add(fn)
    },
    removeEventListener(type: string, fn: Listener) {
      map.get(type)?.delete(fn)
    },
    emit(type: string, event?: unknown) {
      for (const fn of [...(map.get(type) ?? [])]) fn(event)
    },
    listenerCount(type: string) {
      return map.get(type)?.size ?? 0
    },
  }
}

{
  let now = 10_000
  let calls = 0
  const docEm = emitter()
  const doc = { visibilityState: 'visible', ...docEm }
  const win = emitter()
  const sw = emitter()

  const dispose = bindFeedResume({
    doc,
    win,
    sw,
    onRefetch: () => { calls += 1 },
    now: () => now,
  })

  eq('초기 호출 없음', calls, 0)

  doc.visibilityState = 'hidden'
  doc.emit('visibilitychange')
  eq('숨김 상태 visibilitychange 무시', calls, 0)

  doc.visibilityState = 'visible'
  doc.emit('visibilitychange')
  eq('보일 때 visibilitychange → 재조회', calls, 1)

  now += 500
  win.emit('focus')
  eq('1.5초 안 focus 중복 무시', calls, 1)

  now += 1000 // 1.5초 경과
  win.emit('focus')
  eq('1.5초 뒤 focus → 재조회', calls, 2)

  now += 500
  win.emit('pageshow')
  eq('1.5초 안 pageshow 중복 무시', calls, 2)

  now += 2000
  win.emit('pageshow')
  eq('pageshow → 재조회', calls, 3)

  now += 2000
  win.emit('online')
  eq('online → 재조회', calls, 4)

  now += 100
  sw.emit('message', { data: { type: GROON_PUSH_OPEN, url: '/groon/', tag: 'chat-1' } })
  eq('SW GROON_PUSH_OPEN — 디바운스 무시하고 즉시 재조회', calls, 5)

  now += 100
  sw.emit('message', { data: { type: 'SOMETHING_ELSE' } })
  sw.emit('message', { data: 'plain string' })
  sw.emit('message', undefined)
  eq('다른 SW 메시지는 무시', calls, 5)

  now += 100
  win.emit('focus')
  eq('알림 클릭 직후 focus 는 중복으로 버림', calls, 5)

  now += 5000
  doc.visibilityState = 'hidden'
  win.emit('focus')
  eq('숨김 상태 focus 무시', calls, 5)

  doc.visibilityState = 'visible'
  now += 5000
  doc.emit('visibilitychange')
  eq('다시 보이면 재조회', calls, 6)

  dispose()
  eq('해제 — visibilitychange 리스너 제거', doc.listenerCount('visibilitychange'), 0)
  eq('해제 — focus 리스너 제거', win.listenerCount('focus'), 0)
  eq('해제 — pageshow 리스너 제거', win.listenerCount('pageshow'), 0)
  eq('해제 — online 리스너 제거', win.listenerCount('online'), 0)
  eq('해제 — SW message 리스너 제거', sw.listenerCount('message'), 0)
  now += 5000
  win.emit('focus')
  sw.emit('message', { data: { type: GROON_PUSH_OPEN } })
  eq('해제 후 재조회 없음', calls, 6)

  eq('디바운스 기본 1500ms', FEED_RESUME_DEBOUNCE_MS, 1500)
}

/* ------------------------------------------------------------ 3. sw.js 동작 (vm 샌드박스) */

interface FakeClient {
  focus?: () => Promise<void>
  postMessage?: (message: unknown) => void
}

function loadServiceWorker(clients: FakeClient[]) {
  const listeners: Record<string, (event: unknown) => void> = {}
  const opened: string[] = []
  const selfObj = {
    location: { origin: 'https://0velo.github.io' },
    registration: {
      scope: 'https://0velo.github.io/groon/',
      showNotification: async () => undefined,
    },
    addEventListener: (type: string, fn: (event: unknown) => void) => { listeners[type] = fn },
    skipWaiting: () => undefined,
    clients: {
      matchAll: async () => clients,
      openWindow: async (url: string) => { opened.push(url); return null },
    },
  }
  const context = vm.createContext({ self: selfObj, URL, console })
  vm.runInContext(read('public/sw.js'), context)
  return { listeners, opened }
}

async function runNotificationClick(clients: FakeClient[], data: { url?: string; tag?: string }) {
  const sequence: string[] = []
  const wrapped = clients.map((client) => {
    const view: Record<string, unknown> = {}
    if (client.focus) view.focus = async () => { sequence.push('focus'); await client.focus!() }
    if (client.postMessage) view.postMessage = (message: unknown) => { sequence.push('postMessage'); client.postMessage!(message) }
    return view as FakeClient
  })
  const { listeners, opened } = loadServiceWorker(wrapped)
  let settled: Promise<unknown> | undefined
  const notification = {
    close: () => { sequence.push('close') },
    data,
    tag: data.tag ?? undefined,
  }
  listeners.notificationclick({
    notification,
    waitUntil: (promise: Promise<unknown>) => { settled = promise },
  })
  await settled
  return { sequence, opened }
}

async function swTests(): Promise<void> {
  const swCode = read('public/sw.js')
  check('sw.js CACHE groon-v0.18.0', swCode.includes("const CACHE = 'groon-v0.18.0'"))
  check('sw.js notificationclick GROON_PUSH_OPEN postMessage', swCode.includes('GROON_PUSH_OPEN') && swCode.includes('client.postMessage(message)'))

  const posted: unknown[] = []
  let focused = 0
  const first = await runNotificationClick(
    [
      { focus: async () => { focused += 1 }, postMessage: (m) => posted.push(m) },
      { focus: async () => { focused += 10 }, postMessage: (m) => posted.push(m) },
    ],
    { url: './', tag: 'chat-1' },
  )
  check('열린 창 있으면 openWindow 안 함', first.opened.length === 0)
  check('기존 창 focus 호출', focused === 1, focused)
  check('postMessage 를 focus 보다 먼저 보냄', first.sequence.indexOf('postMessage') !== -1 && first.sequence.indexOf('postMessage') < first.sequence.indexOf('focus'), first.sequence)
  eq('알림 닫기', first.sequence[0], 'close')
  eq('postMessage 한 번', posted.length, 1)
  const message = posted[0] as { type?: string; url?: string; tag?: string | null }
  eq('메시지 type = GROON_PUSH_OPEN', message.type, 'GROON_PUSH_OPEN')
  check('메시지 url 은 앱 스코프 상대경로', message.url === '/groon/', message.url)
  eq('메시지 tag 전달', message.tag, 'chat-1')

  const noClient = await runNotificationClick([], { url: './', tag: 'x' })
  eq('열린 창 없으면 openWindow 한 번', noClient.opened.length, 1)
  check('openWindow 대상은 앱 스코프', noClient.opened[0] === '/groon/', noClient.opened)

  const evil = await runNotificationClick([], { url: 'https://evil.example/phish' })
  check('외부 주소는 무시하고 앱 루트(./)로', evil.opened[0] === './', evil.opened)

  const unfocusable: FakeClient = { postMessage: (m) => posted.push(m) }
  const mixed = await runNotificationClick([unfocusable], { url: './', tag: 'q' })
  check('focus 없는 클라이언트라도 postMessage 후 크래시 없음', mixed.opened.length === 0 && posted.length >= 2)

  // push 리스너는 그대로 유지 — 알림 표시 (회귀 방지)
  const { listeners: pushListeners } = loadServiceWorker([])
  check('push 리스너 등록 유지', typeof pushListeners.push === 'function')
}

/* ------------------------------------------------------------ 4. 소스 배선 확인 */

{
  const feedItems = read('src/hooks/feed/useFeedItems.ts')
  check('useFeedItems — bindFeedResume 배선', feedItems.includes('bindFeedResume('))
  check('useFeedItems — silentRefetch 정의', feedItems.includes('const silentRefetch = useCallback'))
  check('useFeedItems — reconcileFeedItems 로 병합', feedItems.includes('setItems((prev) => reconcileFeedItems(prev, loaded))'))
  check('useFeedItems — subscribe 상태 콜백', /\.subscribe\(\(status\) => \{/.test(feedItems))
  check('useFeedItems — 끊김 재구독 판정', feedItems.includes('shouldReconnectFeedChannel(status)'))
  check('useFeedItems — 백오프 타이머', feedItems.includes('realtimeRetryDelay(retryAttempt)') && feedItems.includes('window.setTimeout(() => {'))
  check('useFeedItems — 재구독 시 채널 재생성 + removeChannel', feedItems.includes('void client.removeChannel(channel)') && feedItems.includes('connect()'))
  check('useFeedItems — 복귀 effect 해제', feedItems.includes('return bindFeedResume({'))
  check('useFeedItems — 중복 재조회 방지 플래그', feedItems.includes('refetchingRef.current'))
  check('useFeedItems — Realtime INSERT/UPDATE/DELETE 유지', feedItems.includes("{ event: 'INSERT', schema: 'public', table: 'feed_items' }") && feedItems.includes("{ event: 'UPDATE', schema: 'public', table: 'feed_items' }") && feedItems.includes("{ event: 'DELETE', schema: 'public', table: 'feed_items' }"))

  const social = read('src/hooks/useSocial.ts')
  check('useSocial — 관리자만 참여자 명단 조회', social.includes('if (!isAdmin || !supabase || !pollIdsKey)'))
  check('useSocial — poll_votes 에서 user_id·option_index·created_at 조회', social.includes("from('poll_votes')") && social.includes("'poll_id, user_id, option_index, created_at'"))
  check('useSocial — public_profiles 로 닉네임·사진 연결', social.includes('fetchProfilesByIds(voterIds)'))
  check('useSocial — groupPollVoters 로 묶음', social.includes('groupPollVoters(rows, profiles)'))
  check('useSocial — poll_votes Realtime 변경 시 명단 갱신', social.includes("event: 'INSERT', schema: 'public', table: 'poll_votes' }, (p) => {\n        const row = p.new as PollVoteRow\n        if (isAdminRef.current) refreshVotersRef.current?.()"))
  check('useSocial — pollVoters 반환', social.includes('return { likes, commentCounts, pollVotes, pollVoters,'))

  const feedScreen = read('src/components/FeedScreen.tsx')
  check('FeedScreen — 투표 id 목록을 useSocial 에 전달', feedScreen.includes('useSocial(items.map((i) => i.id), name, photo, isAdmin, pollItemIds)'))
  check('FeedScreen — 관리자에게만 voters 전달', feedScreen.includes('voters={isAdmin ? social.pollVoters[item.id] : undefined}'))

  const card = read('src/components/PollCard.tsx')
  check('PollCard — isAdmin 게이트(adminViewers === isAdmin === true)', card.includes('const adminViewers = isAdmin === true'))
  check('PollCard — 참여자 보기 토글은 adminViewers 일 때만', /adminViewers \? \(\s*<button\s+type="button"\s+className="poll-voters-toggle"/.test(card))
  check('PollCard — 명단 시트는 adminViewers && showVoters 일 때만', /adminViewers && showVoters \? \(\s*<div className="poll-voters"/.test(card))
  check('PollCard — 항목별 매핑 votersByOption 사용', card.includes('votersByOption(voters, poll.options.length)'))
  check('PollCard — 닉네임·아바타·시각 표시', card.includes('poll-voter-name') && card.includes('poll-voter-time') && card.includes('photo={voter.avatarUrl}'))
  check('PollCard — 기본 prop isAdmin = false', card.includes('isAdmin = false'))
}

/* ------------------------------------------------------------ 5. 투표 참여자 매핑 (순수) */

{
  const rows: PollVoteRow[] = [
    { poll_id: 'p1', user_id: 'u1', option_index: 1, created_at: '2026-12-23T10:00:05Z' },
    { poll_id: 'p1', user_id: 'u2', option_index: 0, created_at: '2026-12-23T10:00:01Z' },
    { poll_id: 'p1', user_id: 'u3', option_index: 1, created_at: '2026-12-23T10:00:03Z' },
    { poll_id: 'p2', user_id: 'u2', option_index: 2, created_at: '2026-12-23T10:01:00Z' },
    { poll_id: 'p1', user_id: 'u4', option_index: 9, created_at: '2026-12-23T10:02:00Z' }, // 범위 밖
  ]
  const profiles = {
    u1: { nickname: '민수', avatarUrl: 'https://img/u1.jpg' },
    u2: { nickname: '지영', avatarUrl: null },
    u3: { nickname: '', avatarUrl: null },
    u4: { nickname: '유령', avatarUrl: null },
  }
  const grouped = groupPollVoters(rows, profiles)
  eq('poll 별로 묶임', Object.keys(grouped).sort(), ['p1', 'p2'])
  eq('p1 참여자 — 투표 시각 순', grouped.p1.map((v) => v.userId), ['u2', 'u3', 'u1', 'u4'])
  eq('닉네임·아바타 연결', { name: grouped.p1[2].name, avatar: grouped.p1[2].avatarUrl }, { name: '민수', avatar: 'https://img/u1.jpg' })
  eq('프로필 없는/빈 닉네임은 빈 문자열', grouped.p1[1].name, '')
  eq('p2 는 u2 가 2번 항목', { user: grouped.p2[0].userId, index: grouped.p2[0].optionIndex }, { user: 'u2', index: 2 })

  const byOption = votersByOption(grouped.p1, 2)
  eq('선택지 수만큼 배열', byOption.length, 2)
  eq('0번 항목 — 지영', byOption[0].map((v) => v.name), ['지영'])
  eq('1번 항목 — 민수만 (u3 빈 이름 포함), 범위 밖 u4 제외', byOption[1].map((v) => v.userId), ['u3', 'u1'])
  eq('voters 없음 — 빈 항목 배열', votersByOption(undefined, 3).map((list) => list.length), [0, 0, 0])
}

/* ------------------------------------------------------------ 6. PollCard 렌더 — 관리자만 토글·명단 */

{
  setLang('ko')
  const poll: PollItem = {
    id: 'poll-1',
    kind: 'poll',
    author: '나',
    question: '오늘 BTC?',
    options: ['상승', '하락'],
    createdAt: 1000,
  }
  const now = 10 * 60_000
  const voters: PollVoter[] = [
    { userId: 'u1', optionIndex: 0, createdAt: 2000, name: '민수', avatarUrl: null },
    { userId: 'u2', optionIndex: 1, createdAt: 3000, name: '지영', avatarUrl: null },
  ]
  const base = {
    poll,
    mine: true,
    now,
    tally: { counts: [2, 1], mine: 0 },
    onVote: () => undefined,
  }

  const adminHtml = renderToStaticMarkup(createElement(PollCard, { ...base, isAdmin: true, voters }))
  check('관리자 — 참여자 보기 토글 버튼 렌더', adminHtml.includes('poll-voters-toggle') && adminHtml.includes('참여자 보기'), adminHtml.slice(0, 400))
  check('관리자 — 토글 초기 상태 aria-expanded=false', adminHtml.includes('aria-expanded="false"'))
  check('관리자 — 닫힌 상태에선 명단 미표시', !adminHtml.includes('poll-voters-list') && !adminHtml.includes('지영'))

  const userHtml = renderToStaticMarkup(createElement(PollCard, { ...base, isAdmin: false, voters }))
  check('비관리자 — 토글 버튼 없음', !userHtml.includes('poll-voters-toggle') && !userHtml.includes('참여자 보기'))
  check('비관리자 — 명단 데이터 렌더 없음(voters 를 넘겨도)', !userHtml.includes('poll-voters') && !userHtml.includes('민수') && !userHtml.includes('지영'))
  check('비관리자 — 투표 결과·참여 수는 그대로', userHtml.includes('3명 참여') && userHtml.includes('상승'))

  const guestHtml = renderToStaticMarkup(createElement(PollCard, { ...base, voters }))
  check('isAdmin 미지정(기본 false)도 비노출', !guestHtml.includes('poll-voters') && !guestHtml.includes('지영'))

  // 명단 열림 상태의 마크업·항목별 매핑 — 컴포넌트와 같은 votersByOption 결과로
  const byOption = votersByOption(voters, poll.options.length)
  eq('열림 시 항목별 매핑', byOption.map((list) => list.map((v) => v.name)), [['민수'], ['지영']])

  // i18n 키 — 한/영 둘 다
  for (const key of ['poll.votersShow', 'poll.votersHide', 'poll.votersAria', 'poll.votersEmpty', 'poll.votersLoading', 'poll.votersUnknown']) {
    check(`i18n ko ${key}`, typeof DICTIONARY.ko[key] === 'string' && DICTIONARY.ko[key].length > 0)
    check(`i18n en ${key}`, typeof DICTIONARY.en[key] === 'string' && DICTIONARY.en[key].length > 0)
  }
  const enHtml = (() => {
    setLang('en')
    const html = renderToStaticMarkup(createElement(PollCard, { ...base, isAdmin: true, voters }))
    setLang('ko')
    return html
  })()
  check('영어 모드 — Show voters', enHtml.includes('Show voters'))

  // 스타일 — v0.17.0 모노톤 토큰 · 마지막 import 유지
  const css = read('src/styles/v170-monochrome.css')
  check('명단 스타일 — 모노톤(헤어라인 · 잉크)', css.includes('.poll-voters {') && css.includes('border-top: 1px solid #eaeaea;') && css.includes('background: #0d0d0d;'))
  check('명단 토글 알약 스타일', css.includes('.poll-voters-toggle {') && css.includes('border-radius: 999px;'))
  check('명단 텍스트 말줄임(가로 넘침 방지)', css.includes('.poll-voter-name {') && css.includes('text-overflow: ellipsis;'))
  const stylesEntry = read('src/styles.css')
  check('v170 스타일이 styles.css 마지막 import 유지', [...stylesEntry.matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1]).pop() === 'v170-monochrome.css')
}

/* ------------------------------------------------------------ 7. 버전 · 빌드 · 회귀 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.18.0', pkg.version, '0.18.0')
  check('test 스크립트에 test:v173 포함', pkg.scripts.test.includes('test:v173'))
  check('test:v173 스크립트 등록', pkg.scripts['test:v173']?.includes('tests/v173-feed-resume.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.18.0', read('public/sw.js').includes("const CACHE = 'groon-v0.18.0'"))
  check('index.html — groon-version 0.18.0', read('index.html').includes('<meta name="groon-version" content="0.18.0" />'))
  check('public/manifest.json — version 0.18.0', read('public/manifest.json').includes('"version": "0.18.0"'))
  check('docs/sw.js — 캐시 groon-v0.18.0', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.18.0'"))
  check('docs/index.html — groon-version 0.18.0', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.18.0"'))
  check('docs/manifest.json — version 0.18.0', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.18.0"'))

  const assets = readdirSync('docs/assets')
  const builtJs = assets.find((name) => name.startsWith('index-') && name.endsWith('.js'))
  const builtCss = assets.find((name) => name.startsWith('index-') && name.endsWith('.css'))
  check('docs/assets — 빌드 JS에 GROON_PUSH_OPEN 반영', Boolean(builtJs) && read(`docs/assets/${builtJs}`).includes('GROON_PUSH_OPEN'))
  check('docs/assets — 빌드 JS에 참여자 보기 문구 반영', Boolean(builtJs) && read(`docs/assets/${builtJs}`).includes('참여자 보기'))
  check('docs/assets — 빌드 CSS에 명단 스타일 반영', Boolean(builtCss) && read(`docs/assets/${builtCss}`).includes('.poll-voters-toggle') && read(`docs/assets/${builtCss}`).includes('.poll-voters{'))

  // 기존 기능 회귀 방지
  check('v0.17.0 모노크롬 토큰 유지', read('src/styles/v170-monochrome.css').includes('--bg: #ffffff;') && read('src/styles/v170-monochrome.css').includes('--text: #0d0d0d;'))
  check('v0.17.1 프사 컬러 복구 유지', /\.avatar--photo\s*\{[^}]*filter:\s*none;/.test(read('src/styles/v170-monochrome.css')))
  check('v0.17.2 슬림 등락률 배지 유지', read('src/components/EasyChartView.tsx').includes("cn('easy-change-badge', badgeTone)"))
  check('BloFin 연동 유지', existsSync('src/lib/exchanges/blofin.ts') && read('src/hooks/useBloFinLiveFills.ts').includes("../lib/exchanges/blofin"))
  check('v0.16.5 PWA 5,000P 유지', read('src/lib/pwaBonus.ts').includes('PWA_BONUS_POINTS = 5000'))
  check('v0.16.4 닉네임 32자 유지', read('src/lib/auth.ts').includes('NICKNAME_MAX'))
  check('v0.16.7 i18n 유지', read('src/lib/i18n.ts').includes('useI18n'))
}

swTests()
  .then(() => {
    if (failures > 0) {
      console.error(`\nv0.18.0 feed-resume: ${failures} of ${checks} checks FAILED`)
      process.exit(1)
    }
    console.log(`v0.18.0 feed-resume: ${checks} checks passed`)
  })
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
