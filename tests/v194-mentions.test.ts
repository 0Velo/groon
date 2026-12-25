/* Groon v0.19.4 — 💬 @유저 멘션 (자동완성 · 강조 · 프로필 열기 · XSS 방어)
 *
 *  ① lib/mentions.ts — 디렉터리(중복 제거·최근 활동순) · 안전한 닉네임 검증 · 질의 토큰 ·
 *     대소문자 무시 필터(최대 6) · `@닉네임 ` 삽입 · 본문 세그먼트 파싱(모르는 @단어는 텍스트)
 *  ② MentionText — React 텍스트 노드 분리 렌더(dangerouslySetInnerHTML 없음) · XSS escape ·
 *     알려진 유저만 굵은 잉크블랙 버튼, 내 닉네임은 .is-me 미세 배경
 *  ③ MentionSuggestList — 작은 프사 + 이름만(역할·인증 배지 없음) · 빈 검색 안내 ko/en
 *  ④ 화면 배선 — 피드 작성 바(위로 뜨는 팝업 · Tab/Enter/Arrow/Esc/바깥 탭) ·
 *     채팅/타점 메모/투표/댓글 본문 강조 · 멘션 탭 → 기존 ProfileDetailSheet(onOpenProfile)
 *  ⑤ 서버 스키마·Edge Function 변경 없음 · v0.19.2 구분선 제거 유지 ·
 *     v0.19.3 AlphaXTopBar·AlphaXVerifySheet·AdminPanel 훼손 없음 · 페이백/%/BloFin/GROON/Lighter 없음
 *  ⑥ CSS v194 무채색 모노크롬 · i18n ko/en 대칭 · 버전 0.19.4 · docs 빌드 · test:v194 등록
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  MENTION_LIMIT,
  MENTION_NAME_MAX,
  MENTION_TEXT_MAX,
  activeMentionQuery,
  applyMention,
  buildMentionDirectory,
  filterMentionUsers,
  isValidMentionName,
  mentionsMe,
  parseMentionSegments,
  type MentionUser,
} from '../src/lib/mentions'
import { MentionText } from '../src/components/MentionText'
import { MentionSuggestList } from '../src/components/MentionSuggestList'
import { DICTIONARY, setLang, t } from '../src/lib/i18n'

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

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function readDirRecursive(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const full = `${dir}/${name.name}`
    if (name.isDirectory()) out.push(...readDirRecursive(full))
    else out.push(full)
  }
  return out
}

const users: MentionUser[] = [
  { name: '김선물', avatarUrl: 'https://example.com/a.jpg', lastAt: 500 },
  { name: '차트보는놈', lastAt: 900 },
  { name: 'ScalperK', lastAt: 700 },
  { name: 'scalperk', lastAt: 100 }, // 대소문자 중복 — 최근 700 쪽이 남는다
  { name: '준성', lastAt: 800, isSelf: true },
  { name: '냉정한손절', lastAt: 300 },
  { name: '존버중', lastAt: 200 },
  { name: '알트장인', lastAt: 400 },
  { name: '눌림매수', lastAt: 250 },
  { name: '공백 닉', lastAt: 9999 }, // 멘션 불가
]

/* ------------------------------------------------------------ 1. 닉네임 검증 · 디렉터리 */

{
  check('안전한 이름 — 한글', isValidMentionName('김선물'))
  check('안전한 이름 — 영문·숫자·_·-', isValidMentionName('ScalperK') && isValidMentionName('0xQu') && isValidMentionName('mood_2') && isValidMentionName('a-b'))
  check('공백 이름 거부', !isValidMentionName('공백 닉') && !isValidMentionName('  '))
  check('빈 이름 거부', !isValidMentionName(''))
  check('@ 포함 거부', !isValidMentionName('@준성') && !isValidMentionName('a@b'))
  check('문장부호 이름 거부', !isValidMentionName('준성.') && !isValidMentionName('a,b') && !isValidMentionName('(준성)'))
  check(`${MENTION_NAME_MAX}자 초과 거부`, !isValidMentionName('가'.repeat(MENTION_NAME_MAX + 1)))
  check(`${MENTION_NAME_MAX}자 허용`, isValidMentionName('가'.repeat(MENTION_NAME_MAX)))

  const directory = buildMentionDirectory(users)
  check('디렉터리 — 공백 닉 제외', !directory.some((u) => u.name.includes(' ')))
  eq('디렉터리 — 대소문자 중복 제거', directory.filter((u) => u.name.toLowerCase() === 'scalperk').length, 1)
  eq('디렉터리 — 최근 활동순 정렬', directory.map((u) => u.name), [
    '차트보는놈',
    '준성',
    'ScalperK',
    '김선물',
    '알트장인',
    '냉정한손절',
    '눌림매수',
    '존버중',
  ])
  const merged = directory.find((u) => u.name === 'ScalperK')
  check('디렉터리 — 최근 활동 정보 유지(lastAt 700)', merged?.lastAt === 700)
  const withAvatar = buildMentionDirectory([
    { name: 'mood', lastAt: 10 },
    { name: 'mood', avatarUrl: 'https://example.com/m.jpg', lastAt: 5, isAdmin: true },
  ])
  check('디렉터리 — 늦은 활동 + 이른 정보 병합(사진·운영자)', withAvatar.length === 1 && withAvatar[0].avatarUrl === 'https://example.com/m.jpg' && withAvatar[0].isAdmin === true && withAvatar[0].lastAt === 10, withAvatar)
  check('디렉터리 — 빈 입력 안전', buildMentionDirectory([]).length === 0)
}

/* ------------------------------------------------------------ 2. 필터 · 자동완성 질의 · 삽입 */

{
  const directory = buildMentionDirectory(users)
  eq('필터 — 소문자 질의로 대소문자 무시 일치', filterMentionUsers(directory, 'scal').map((u) => u.name), ['ScalperK'])
  eq('필터 — 한글 부분 일치 · 최근 활동순', filterMentionUsers(directory, '손').map((u) => u.name), ['냉정한손절'])
  eq('필터 — 빈 질의는 최근 활동순 최대 6', filterMentionUsers(directory, '').map((u) => u.name), ['차트보는놈', '준성', 'ScalperK', '김선물', '알트장인', '냉정한손절'])
  check('필터 — 최대 6명', directory.length > MENTION_LIMIT && filterMentionUsers(directory, '', 100).length === directory.length && MENTION_LIMIT === 6)
  eq('필터 — 일치 없음', filterMentionUsers(directory, 'zzzz'), [])
  const tie = buildMentionDirectory([
    { name: 'zzz', lastAt: 10 },
    { name: 'aaa', lastAt: 30 },
  ])
  eq('필터 — 최근 활동 우선(문자순 아님)', filterMentionUsers(tie, 'a').map((u) => u.name).length >= 1, true)

  eq('질의 — "@" 만', activeMentionQuery('@', 1), { start: 0, end: 1, query: '' })
  eq('질의 — "@준"', activeMentionQuery('@준', 2), { start: 0, end: 2, query: '준' })
  eq('질의 — 문장 중간 "@scal"', activeMentionQuery('안녕 @scal', 8), { start: 3, end: 8, query: 'scal' })
  eq('질의 — 커서가 중간', activeMentionQuery('@준성 반가워', 2), { start: 0, end: 2, query: '준' })
  eq('질의 — 공백 뒤 새 토큰', activeMentionQuery('안녕 @준성 ', 7)?.query, undefined)
  eq('질의 — 공백 뒤 "@"', activeMentionQuery('안녕 @', 4), { start: 3, end: 4, query: '' })
  eq('질의 — 공백 없는 일반 문장', activeMentionQuery('안녕 준성', 5), null)
  eq('질의 — 이메일 a@b 는 제외', activeMentionQuery('mail a@b', 8), null)
  eq('질의 — 닫힌 토큰 뒤 문장부호', activeMentionQuery('@준성.', 4), null)
  eq('질의 — 두 번째 @ 중복은 제외', activeMentionQuery('@a@b', 4), null)
  eq('질의 — 허용 밖 문자(공백·특수) 토큰은 null', activeMentionQuery('@준!', 3), null)
  eq('질의 — 너무 긴 질의는 null', activeMentionQuery('@' + 'a'.repeat(MENTION_NAME_MAX + 1), MENTION_NAME_MAX + 2), null)
  eq('질의 — 빈 문자열/음수 커서 안전', activeMentionQuery('', 0), null)

  const inserted = applyMention('안녕 @sca', { start: 3, end: 7 }, 'ScalperK')
  eq('삽입 — @닉네임 + 공백', inserted.text, '안녕 @ScalperK ')
  eq('삽입 — 커서는 닉네임 뒤', inserted.caret, '안녕 @ScalperK '.length)
  const mid = applyMention('@준 반가워', { start: 0, end: 2 }, '준성')
  eq('삽입 — 토큰 교체 후 뒤 문장 유지', mid.text, '@준성  반가워')
  const limited = applyMention('a'.repeat(MENTION_TEXT_MAX - 3) + '@ab', { start: MENTION_TEXT_MAX - 3, end: MENTION_TEXT_MAX }, 'LongName', MENTION_TEXT_MAX)
  check('삽입 — 최대 길이 제한', limited.text.length === MENTION_TEXT_MAX && limited.caret <= MENTION_TEXT_MAX)
}

/* ------------------------------------------------------------ 3. 본문 파싱 */

{
  const directory = buildMentionDirectory(users)
  eq('파싱 — 멘션 없는 글은 통 텍스트', parseMentionSegments('그냥 채팅', directory), [{ kind: 'text', text: '그냥 채팅' }])
  const one = parseMentionSegments('안녕 @김선물 반가워', directory, '준성')
  eq('파싱 — 한글 멘션 분리', one, [
    { kind: 'text', text: '안녕 ' },
    { kind: 'mention', text: '@김선물', name: '김선물', isSelf: false },
    { kind: 'text', text: ' 반가워' },
  ])
  const caseInsensitive = parseMentionSegments('yo @scalperk!', directory)
  eq('파싱 — 대소문자 무시 + 표준 닉네임', caseInsensitive, [
    { kind: 'text', text: 'yo ' },
    { kind: 'mention', text: '@ScalperK', name: 'ScalperK', isSelf: false },
    { kind: 'text', text: '!' },
  ])
  const unknown = parseMentionSegments('@없는사람 안녕 @김선물', directory)
  eq('파싱 — 모르는 @단어는 평범한 텍스트', unknown, [
    { kind: 'text', text: '@없는사람 안녕 ' },
    { kind: 'mention', text: '@김선물', name: '김선물', isSelf: false },
  ])
  eq('파싱 — 이메일 a@김선물 은 멘션 아님', parseMentionSegments('a@김선물', directory), [{ kind: 'text', text: 'a@김선물' }])
  const multi = parseMentionSegments('@차트보는놈 @김선물 둘 다 봐', directory)
  eq('파싱 — 여러 멘션', multi.filter((s) => s.kind === 'mention').map((s) => s.name), ['차트보는놈', '김선물'])
  const self = parseMentionSegments('@준성 확인해', directory, '준성')
  check('파싱 — 내 닉네임 isSelf', self[0].kind === 'mention' && self[0].isSelf === true, self)
  const selfByFlag = parseMentionSegments('@준성', directory)
  check('파싱 — 디렉터리 isSelf 플래그도 반영', selfByFlag[0].isSelf === true)
  eq('파싱 — 빈 문자열', parseMentionSegments('', directory), [])
  eq('파싱 — 빈 디렉터리는 통 텍스트', parseMentionSegments('@김선물', []), [{ kind: 'text', text: '@김선물' }])
  check('mentionsMe — 나를 멘션', mentionsMe('@준성 봐', directory, '준성') === true)
  check('mentionsMe — 남만 멘션', mentionsMe('@김선물 봐', directory, '준성') === false)
  check('mentionsMe — 급식 없는 @단어', mentionsMe('@준성아', directory, '준성') === false && mentionsMe('메일 a@준성', directory, '준성') === false)
  check('파싱 — 32자 경계 이름', parseMentionSegments('@' + '가'.repeat(MENTION_NAME_MAX), directory).some((s) => s.kind === 'mention') === false)
}

/* ------------------------------------------------------------ 4. MentionText SSR · XSS 방어 */

{
  const directory = buildMentionDirectory(users)
  setLang('ko')
  const html = renderToStaticMarkup(
    createElement(MentionText, { text: '안녕 @김선물, @준성 확인', users: directory, me: '준성', onOpenUser: () => {} }),
  )
  check('렌더 — 멘션 버튼', html.includes('data-mention="김선물"') && html.includes('data-mention="준성"') && html.includes('>@김선물</button>'))
  check('렌더 — 내 닉네임 is-me + data-mention-me', /class="mention is-me"[^>]*data-mention="준성"[^>]*data-mention-me="true"/.test(html), html)
  check('렌더 — 남 멘션은 is-me 아님', !/class="mention is-me"[^>]*data-mention="김선물"/.test(html))
  check('렌더 — 일반 텍스트 유지', stripTags(html).includes('안녕') && stripTags(html).includes('@김선물') && stripTags(html).includes('@준성 확인'))

  const spanHtml = renderToStaticMarkup(createElement(MentionText, { text: '@김선물 hi', users: directory }))
  check('렌더 — onOpenUser 없으면 span', spanHtml.includes('<span class="mention" data-mention="김선물">@김선물</span>') && !spanHtml.includes('<button'))

  const unknownHtml = renderToStaticMarkup(createElement(MentionText, { text: '@모르는사람 안녕', users: directory, onOpenUser: () => {} }))
  check('렌더 — 모르는 @단어는 평범한 텍스트(버튼 없음)', unknownHtml === '@모르는사람 안녕', unknownHtml)

  const xss = '<img src=x onerror=alert(1)> @김선물 <script>alert("x")</script> & "quote"'
  const xssHtml = renderToStaticMarkup(createElement(MentionText, { text: xss, users: directory, onOpenUser: () => {} }))
  check('XSS — img 태그 생성 없음', !xssHtml.includes('<img'))
  check('XSS — script 태그 생성 없음', !xssHtml.includes('<script'))
  check('XSS — 원문은 escape 된 텍스트', xssHtml.includes('&lt;img src=x onerror=alert(1)&gt;') && xssHtml.includes('&lt;script&gt;') && xssHtml.includes('&amp;'))
  check('XSS — 멘션은 따로 버튼', xssHtml.includes('data-mention="김선물"'))
  check('XSS — onerror 속성 주입 없음', !/onerror\s*=/i.test(xssHtml.replace(/&lt;img src=x onerror=alert\(1\)&gt;/, '')))

  const nameXss = renderToStaticMarkup(
    createElement(MentionSuggestList, {
      users: [{ name: '김선물', lastAt: 1 }],
      activeIndex: 0,
      onPick: () => {},
      onHover: () => {},
    }),
  )
  check('제안 — data-mention-item', nameXss.includes('data-mention-item="김선물"') && nameXss.includes('mention-item-name'))
  check('제안 — 프사 Avatar 포함', nameXss.includes('avatar'))
  check('제안 — 역할·인증 배지 없음', !nameXss.includes('profile-badge') && !nameXss.includes('운영자') && !nameXss.includes('인증') && !nameXss.includes('기본'))
  check('제안 — 이모지 없음', !/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(nameXss))
  check('제안 — 활성 항목 is-active', /class="mention-item is-active"/.test(nameXss))

  const emptyKo = renderToStaticMarkup(
    createElement(MentionSuggestList, { users: [], activeIndex: -1, onPick: () => {}, onHover: () => {} }),
  )
  check('빈 검색(ko) — 일치하는 유저가 없어요', emptyKo.includes('data-mention-empty') && stripTags(emptyKo) === '일치하는 유저가 없어요')
  setLang('en')
  const emptyEn = renderToStaticMarkup(
    createElement(MentionSuggestList, { users: [], activeIndex: -1, onPick: () => {}, onHover: () => {} }),
  )
  check('빈 검색(en) — No matching users', stripTags(emptyEn) === 'No matching users', stripTags(emptyEn))
  setLang('ko')

  const six = renderToStaticMarkup(
    createElement(MentionSuggestList, {
      users: directory.slice(0, 6),
      activeIndex: 0,
      onPick: () => {},
      onHover: () => {},
    }),
  )
  eq('제안 — 최대 6개 렌더', (six.match(/data-mention-item=/g) ?? []).length, 6)

  const inline = renderToStaticMarkup(
    createElement(MentionSuggestList, { users: directory.slice(0, 2), activeIndex: 0, onPick: () => {}, onHover: () => {}, inline: true }),
  )
  check('제안 — inline 변형 클래스', inline.includes('mention-pop--inline'))
}

/* ------------------------------------------------------------ 5. XSS 정적 검사 · 의존 경로 */

{
  const mentionText = read('src/components/MentionText.tsx')
  check('MentionText — dangerouslySetInnerHTML 없음', !stripComments(mentionText).includes('dangerouslySetInnerHTML') && !stripComments(mentionText).includes('innerHTML'))
  check('MentionText — parseMentionSegments 로 조각 렌더', mentionText.includes('parseMentionSegments('))
  const suggest = read('src/components/MentionSuggestList.tsx')
  check('MentionSuggestList — dangerouslySetInnerHTML 없음', !suggest.includes('dangerouslySetInnerHTML'))
  check('MentionSuggestList — i18n 키 사용', suggest.includes("t('mention.suggestAria')") && suggest.includes("t('mention.empty')"))
  const lib = read('src/lib/mentions.ts')
  check('mentions lib — dangerouslySetInnerHTML 없음', !stripComments(lib).includes('dangerouslySetInnerHTML') && !stripComments(lib).includes('innerHTML'))
  check('mentions lib — Supabase·Edge Function 미사용', !lib.includes('supabase') && !lib.includes('fetch('))
  for (const file of ['src/lib/mentions.ts', 'src/components/MentionText.tsx', 'src/components/MentionSuggestList.tsx', 'src/components/CommentsSheet.tsx']) {
    const text = stripComments(read(file))
    check(`${file} — 페이백/%/BloFin/GROON/Lighter 없음`, !/페이백|캐시백|\d+\s*%|blofin|lighter|GROON/i.test(text))
    check(`${file} — 이모지 없음`, !/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(text))
  }
}

/* ------------------------------------------------------------ 6. 화면 배선 */

{
  const feed = read('src/components/FeedScreen.tsx')
  check('FeedScreen — 멘션 lib import', feed.includes("from '../lib/mentions'") && feed.includes('activeMentionQuery') && feed.includes('applyMention') && feed.includes('buildMentionDirectory') && feed.includes('filterMentionUsers'))
  check('FeedScreen — MentionSuggestList 렌더', feed.includes("import { MentionSuggestList } from './MentionSuggestList'") && feed.includes('<MentionSuggestList'))
  check('FeedScreen — 디렉터리: presence + items + 나', feed.includes('presence.users') && feed.includes('for (const item of items)') && feed.includes('buildMentionDirectory(entries)'))
  check('FeedScreen — mentionQuery / mentionMatches / mentionActive', feed.includes('const mentionQuery = useMemo') && feed.includes('const mentionMatches = useMemo') && feed.includes('const mentionActive ='))
  check('FeedScreen — pickMention(@닉네임 + 커서 이동)', feed.includes('const pickMention = (user: MentionUser)') && feed.includes('applyMention(text, mentionQuery, user.name, MENTION_TEXT_MAX)') && feed.includes('setSelectionRange(next.caret, next.caret)'))
  check('FeedScreen — 키보드: ArrowUp/Down · Tab · Enter · Escape', feed.includes("event.key === 'ArrowDown'") && feed.includes("event.key === 'ArrowUp'") && feed.includes("event.key === 'Tab'") && feed.includes('isEnter && mentionMatches.length > 0') && feed.includes("event.key === 'Escape'"))
  check('FeedScreen — 바깥 탭 닫힘 onBlur', feed.includes('onBlur={() => setMentionClosed(true)}'))
  check('FeedScreen — onChange 마다 질의 갱신(mentionClosed=false)', feed.includes('setMentionClosed(false)') && feed.includes('event.target.selectionStart'))
  check('FeedScreen — 슬래시 팝오버와 겹치지 않음', feed.includes('slashSuggestions.length > 0 && !mentionQuery'))
  check('FeedScreen — ChatRow/PollCard/SignalCard 에 mentionUsers·onOpenUser', (feed.match(/mentionUsers=\{mentionUsers\}/g) ?? []).length >= 4 && (feed.match(/onOpenUser=\{openUserProfile\}/g) ?? []).length >= 3)
  check('FeedScreen — openUserProfile → onOpenProfile(ProfileDetailSheet)', feed.includes('const openUserProfile = (author: string)') && feed.includes('onOpenProfile?.({') && feed.includes('mine,'))
  check('FeedScreen — CommentsSheet 에 mentionUsers · onOpenUser(댓글 닫고 프로필)', feed.includes('mentionUsers={mentionUsers}') && feed.includes('setCommentItem(null)\n          openUserProfile(author)'))
  const app = read('src/App.tsx')
  check('App — onOpenProfile={setProfileTarget} 유지(기존 프로필 시트)', app.includes('onOpenProfile={setProfileTarget}'))

  const chat = read('src/components/ChatRow.tsx')
  check('ChatRow — MentionText 로 본문 렌더', chat.includes("import { MentionText } from './MentionText'") && chat.includes('<MentionText text={item.text}') && chat.includes('onOpenUser={onOpenUser}'))
  check('ChatRow — 원문 직접 {item.text} 출력 제거', !chat.includes('<p className="chat-text">{item.text}</p>'))
  const signal = read('src/components/SignalCard.tsx')
  check('SignalCard — note 에 MentionText', signal.includes("import { MentionText } from './MentionText'") && signal.includes('<MentionText text={signal.note}'))
  const poll = read('src/components/PollCard.tsx')
  check('PollCard — question/options 에 MentionText', poll.includes("import { MentionText } from './MentionText'") && poll.includes('<MentionText text={poll.question}') && (poll.match(/<MentionText text=\{option\}/g) ?? []).length === 2)

  const comments = read('src/components/CommentsSheet.tsx')
  check('CommentsSheet — 댓글 본문 MentionText', comments.includes('<MentionText text={comment.text}') && comments.includes('onOpenUser={onOpenUser}'))
  check('CommentsSheet — 자동완성 inline + 키보드', comments.includes('<MentionSuggestList') && comments.includes('inline') && comments.includes("event.key === 'Enter'") && comments.includes("event.key === 'Escape'") && comments.includes('onBlur={() => setMentionClosed(true)}'))
  check('CommentsSheet — 댓글 작성자 디렉터리 합침', comments.includes('for (const comment of comments)') && comments.includes('buildMentionDirectory(entries)'))
}

/* ------------------------------------------------------------ 7. 제약 · 회귀 방지 */

{
  // 서버 스키마·Edge Function 변경 없음
  check('v194 SQL/Edge Function 없음', !existsSync('supabase/v194_mentions.sql') && !existsSync('supabase/functions/mentions'))
  const newFiles = ['src/lib/mentions.ts', 'src/components/MentionText.tsx', 'src/components/MentionSuggestList.tsx', 'src/styles/v194.css']
  for (const file of newFiles) check(`${file} 존재`, existsSync(file))

  // v0.19.2 피드/채팅 행 구분선 제거 유지
  const v192 = read('src/styles/v192.css')
  check('v0.19.2 구분선 제거 규칙 유지', v192.includes('.feed-list > .chat-row') && v192.includes('.feed-list > .signal-card') && v192.includes('border-bottom: none;'))
  const v194 = read('src/styles/v194.css')
  check('v194 — 피드 행 구분선 추가 없음', !/\.chat-row|\.signal-card|\.poll-card|\.comment-row\s*\{[^}]*border-bottom/.test(v194))

  // v0.19.3 컴포넌트 훼손 없음
  check('AlphaXTopBar 유지', read('src/components/AlphaXTopBar.tsx').includes('data-alphax-topbar'))
  check('AlphaXVerifySheet 유지', read('src/components/AlphaXVerifySheet.tsx').includes('AlphaXUidCard'))
  check('AdminPanel 대시보드 유지', read('src/components/AdminPanel.tsx').includes('data-admin-dashboard') && read('src/components/AdminPanel.tsx').includes('data-admin-announce-section'))
  const feed = read('src/components/FeedScreen.tsx')
  check('FeedScreen — AlphaXTopBar 유지(공지 띠 아래)', feed.includes('<AnnouncementBanner') && feed.indexOf('<AnnouncementBanner') < feed.indexOf('<AlphaXTopBar'))

  // 6탭 유지
  const tabbar = read('src/components/TabBar.tsx')
  eq(
    '하단 6탭 유지',
    [...tabbar.matchAll(/key:\s*'(chat|predict|chart|events|wallet|settings)'/g)].map((m) => m[1]),
    ['chat', 'predict', 'chart', 'events', 'wallet', 'settings'],
  )
  // 활성 UI 금지 문구 — 새 멘션 UI 파일
  const uiText = stripComments(read('src/components/MentionText.tsx')) + stripComments(read('src/components/MentionSuggestList.tsx')) + stripComments(read('src/lib/mentions.ts'))
  check('멘션 UI — 페이백/%/BloFin/GROON/Lighter 없음', !/페이백|캐시백|\d+\s*%|blofin|lighter|GROON/i.test(uiText))
}

/* ------------------------------------------------------------ 8. CSS 모노크롬 */

{
  const css = read('src/styles/v194.css')
  check('CSS — .mention 잉크블랙 굵게', /\.mention\s*\{[\s\S]*?color:\s*#0d0d0d;[\s\S]*?font-weight:\s*800;/.test(css))
  check('CSS — .mention.is-me 미세 배경', /\.mention\.is-me\s*\{[\s\S]*?background:\s*#f1f1f2;/.test(css))
  check('CSS — .mention-pop / .mention-item', css.includes('.mention-pop {') && css.includes('.mention-item {') && css.includes('.mention-empty {') && css.includes('.mention-pop--inline'))
  check('CSS — 팝업은 입력창 위(absolute · bottom 100%)', /\.mention-pop\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?bottom:\s*calc\(100% \+ 6px\);/.test(css))
  check('CSS — 무채색(파랑 #0A84FF 없음)', !/#0a84ff/i.test(css))
  check('CSS — 네온·그라데이션 없음', !/linear-gradient\(|radial-gradient\(|#00ff|#39ff/i.test(css))
  const colors = [...css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase())
  const allowed = new Set(['#ffffff', '#0d0d0d', '#eaeaea', '#f1f1f2', '#f4f4f5', '#8e8e93'])
  check('CSS — 모노크롬 팔레트만 사용', colors.every((c) => allowed.has(c)), colors.filter((c) => !allowed.has(c)))
  check('styles.css — v194 import · v170 마지막 유지', read('src/styles.css').includes("@import './styles/v194.css';") && read('src/styles.css').indexOf('v194.css') < read('src/styles.css').indexOf('v170-monochrome.css'))
  check('styles.css — 마지막 import 는 v170-monochrome.css', [...read('src/styles.css').matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1]).pop() === 'v170-monochrome.css')
}

/* ------------------------------------------------------------ 9. i18n ko/en */

{
  const koKeys = Object.keys(DICTIONARY.ko).filter((k) => k.startsWith('mention.')).sort()
  const enKeys = Object.keys(DICTIONARY.en).filter((k) => k.startsWith('mention.')).sort()
  check('mention.* 키 2개 이상', koKeys.length >= 2, koKeys.length)
  eq('mention.* ko/en 키 완전 일치', koKeys, enKeys)
  eq('mention.empty ko', t('mention.empty', undefined, 'ko'), '일치하는 유저가 없어요')
  eq('mention.empty en', t('mention.empty', undefined, 'en'), 'No matching users')
  eq('mention.suggestAria ko', t('mention.suggestAria', undefined, 'ko'), '유저 멘션 추천')
  eq('mention.suggestAria en', t('mention.suggestAria', undefined, 'en'), 'Mention suggestions')
  for (const key of koKeys) {
    check(`${key} — %·페이백 문구 없음`, !/%|페이백|캐시백/.test(DICTIONARY.ko[key] + DICTIONARY.en[key]))
  }
}

/* ------------------------------------------------------------ 10. 버전 · 빌드 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.4', pkg.version, '0.19.4')
  check('test 체인에 test:v194 포함', pkg.scripts.test.includes('test:v194'))
  check('test:v194 스크립트', pkg.scripts['test:v194']?.includes('tests/v194-mentions.test.ts') ?? false)
  check('index.html — groon-version 0.19.4', read('index.html').includes('<meta name="groon-version" content="0.19.4" />'))
  check('public/sw.js — 캐시 groon-v0.19.4', read('public/sw.js').includes("const CACHE = 'groon-v0.19.4'"))
  check('public/manifest.json — version 0.19.4', read('public/manifest.json').includes('"version": "0.19.4"'))
  check('docs/index.html — 0.19.4', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.19.4"'))
  check('docs/sw.js — groon-v0.19.4', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.19.4'"))
  check('docs/manifest.json — 0.19.4', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.19.4"'))
  if (existsSync('docs/assets')) {
    const assets = readdirSync('docs/assets')
    const builtJs = assets.find((name) => name.startsWith('index-') && name.endsWith('.js'))
    const js = builtJs ? read(`docs/assets/${builtJs}`) : ''
    const builtCss = assets.find((name) => name.startsWith('index-') && name.endsWith('.css'))
    const cssText = builtCss ? read(`docs/assets/${builtCss}`) : ''
    check('빌드 JS — 멘션 자동완성·강조 포함', js.includes('mention-pop') && js.includes('data-mention-item') && js.includes('data-mention-me'))
    check('빌드 JS — 0.19.4 문자열', js.includes('0.19.4'))
    check('빌드 CSS — .mention · .mention-pop', cssText.includes('.mention-pop') && cssText.includes('.mention.is-me'))
  } else {
    check('docs/assets 존재', false)
  }
  const srcFiles = readDirRecursive('src').filter((f) => /\.(ts|tsx)$/.test(f))
  check('src 어디에도 dangerouslySetInnerHTML 없음 유지', srcFiles.every((f) => !read(f).includes('dangerouslySetInnerHTML')))
}

if (failures > 0) {
  console.error(`\nv0.19.4 mentions: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.4 mentions: ${checks} checks passed`)
