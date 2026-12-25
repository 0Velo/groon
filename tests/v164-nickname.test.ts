/* Groon v0.16.4 — ✏️ 닉네임 길이 제한 12자 → 32자 완화 (Discord 최대치)
 *
 *  ① auth.ts: NICKNAME_MAX = 32 · normalizeNickname(trim → 32자 → trim) · withDiscordTag(항상 32자 이하)
 *  ② 앱 입력 경로: ProfileSheet maxLength · App.saveName 이 NICKNAME_MAX 사용 · 로컬(게스트) 이름 32자
 *  ③ Edge Functions: blofin-affiliate · blofin-sync 의 닉네임 절단 12 → 32
 *  ④ SQL: v112 함수 · schema.sql(제약 1..32) · v164_nickname_32.sql 마이그레이션
 *  ⑤ CSS: v164.css 말줄임 가드(chat-name·comment-name 등) + styles.css 마지막 import
 *  ⑥ 버전: package.json 0.16.4 · sw.js 캐시 groon-v0.19.3 · test:v164 등록
 */
import { readFileSync } from 'node:fs'
import { NICKNAME_MAX, normalizeNickname, withDiscordTag } from '../src/lib/auth'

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

/* ------------------------------------------------------------ 1. 앱 정규화 */

function normalizeTests(): void {
  eq('NICKNAME_MAX = 32', NICKNAME_MAX, 32)
  eq('16자 닉네임 그대로', normalizeNickname('  abcdefghijklmnop  '), 'abcdefghijklmnop')
  eq('32자 닉네임 그대로', normalizeNickname('a'.repeat(32)), 'a'.repeat(32))
  eq('33자 닉네임은 앞 32자만', normalizeNickname('가'.repeat(33)), '가'.repeat(32))
  eq('32자 경계 공백은 자른 뒤 trim', normalizeNickname(`${'a'.repeat(31)} b`), 'a'.repeat(31))
  eq('공백 포함 32자 그대로', normalizeNickname(`  ${'a'.repeat(15)} ${'b'.repeat(16)}  `), `${'a'.repeat(15)} ${'b'.repeat(16)}`)
  eq('mood 님 13자 닉네임이 이제 잘리지 않는다', normalizeNickname('!        MOOD'), '!        MOOD')
  eq('32자 초과 시 공백 남지 않음(끝 공백 제거)', normalizeNickname(`${'b'.repeat(30)}  c`), 'b'.repeat(30))

  // withDiscordTag — 중복 충돌 폴백도 항상 32자 이하
  eq('짧은 이름 태그', withDiscordTag('규모', '1355174309106159688'), '규모·688')
  const longName = withDiscordTag('가'.repeat(32), '1234567890')
  eq('32자 이름 + 태그 = 32자(앞 28자 + ·태그 3자)', longName, `${'가'.repeat(28)}·890`)
  check('태그 결과 32자 이하', normalizeNickname(longName).length <= 32, longName)
}

/* ------------------------------------------------------------ 2. 앱 입력 경로 */

function appInputTests(): void {
  const auth = read('src/lib/auth.ts')
  check('auth.ts — export const NICKNAME_MAX = 32', auth.includes('export const NICKNAME_MAX = 32'))
  check('auth.ts — 12자 규칙 잔존 0', !auth.includes('slice(0, 12)') && !auth.includes('NICKNAME_MAX = 12'))

  const profileSheet = read('src/components/ProfileSheet.tsx')
  check('ProfileSheet — maxLength 에 NICKNAME_MAX 사용', profileSheet.includes('maxLength={NICKNAME_MAX}'))
  check('ProfileSheet — authed ? 12 : 16 제거', !profileSheet.includes('authed ? 12 : 16'))

  const appSrc = read('src/App.tsx')
  check('App.saveName — NICKNAME_MAX 로 자른다', appSrc.includes('name.trim().slice(0, NICKNAME_MAX)'))
  check('App.saveName — auth.session ? 12 : 16 제거', !appSrc.includes('auth.session ? 12 : 16'))

  const feedItems = read('src/hooks/feed/useFeedItems.ts')
  check('useFeedItems.rename — 32자 허용', feedItems.includes('next.trim().slice(0, 32)') && !feedItems.includes('next.trim().slice(0, 16)'))

  const store = read('src/lib/store.ts')
  check('store.writeName — 32자 허용', store.includes('name.trim().slice(0, 32)') && !store.includes('name.trim().slice(0, 16)'))
}

/* ------------------------------------------------------------ 3. Edge Functions */

function edgeFunctionTests(): void {
  const aff = read('supabase/functions/blofin-affiliate/index.ts')
  check('blofin-affiliate — profiles.nickname slice(0, 32)', aff.includes("str(row?.nickname).slice(0, 32)"))
  check('blofin-affiliate — 닉네임 절단 12 잔존 0', !/nickname[^\n]*slice\(0, 12\)/.test(aff))
  check('blofin-affiliate — 기본 이름도 32', aff.includes("return `user-${discordId.slice(-4)}`.slice(0, 32) || '트레이더'"))

  const sync = read('supabase/functions/blofin-sync/index.ts')
  check('blofin-sync — 닉네임 trim().slice(0, 32)', sync.includes("row.nickname.trim().slice(0, 32)"))
  check('blofin-sync — author 폴백 32 (2곳)', sync.split('discordId.slice(-4)}`.slice(0, 32)').length - 1 === 2)
  check('blofin-sync — AES IV 12바이트 슬라이스는 유지', sync.includes('const iv = all.slice(0, 12)') && sync.includes('const cipher = all.slice(12)'))
  check('blofin-sync — 닉네임 절단 12 잔존 0', !/nickname[^\n]*slice\(0, 12\)/.test(sync))
}

/* ------------------------------------------------------------ 4. SQL */

function sqlTests(): void {
  const v112 = read('supabase/v112_discord_nickname_sync.sql')
  check('v112 — 32자 정규화', v112.includes('v_nick := btrim(left(btrim(v_raw), 32));'))
  check('v112 — 12자 절단 제거', !v112.includes('left(btrim(v_raw), 12)'))

  const schema = read('supabase/schema.sql')
  check('schema — profiles.nickname 1..32', schema.includes('nickname text not null check (char_length(btrim(nickname)) between 1 and 32)'))
  check('schema — feed_items.author 1..32', schema.includes('author text not null check (char_length(btrim(author)) between 1 and 32)') && (schema.match(/author text not null check \(char_length\(btrim\(author\)\) between 1 and 32\)/g) ?? []).length >= 2)
  check('schema — follows follower/following 1..32', schema.includes('follower_name text not null check (char_length(btrim(follower_name)) between 1 and 32)') && schema.includes('following_name text not null check (char_length(btrim(following_name)) between 1 and 32)'))
  check('schema — reply_to_author <= 32', schema.includes('check (reply_to_author is null or char_length(reply_to_author) <= 32)'))
  check('schema — 12자 제약 잔존 0', !/between 1 and 12\)/.test(schema) && !schema.includes('left(btrim(v_raw), 12)'))
  check('schema — v112 함수 32자 병합', schema.includes('v_nick := btrim(left(btrim(v_raw), 32));'))

  const mig = read('supabase/v164_nickname_32.sql')
  for (const [label, needle] of [
    ['profiles.nickname', 'check (char_length(btrim(nickname)) between 1 and 32)'],
    ['feed_items.author', 'check (char_length(btrim(author)) between 1 and 32)'],
    ['feed_items.reply_to_author', 'check (reply_to_author is null or char_length(reply_to_author) <= 32)'],
    ['feed_comments.author', 'add constraint feed_comments_author_check check (char_length(btrim(author)) between 1 and 32)'],
    ['follows.follower_name', 'check (char_length(btrim(follower_name)) between 1 and 32)'],
    ['follows.following_name', 'check (char_length(btrim(following_name)) between 1 and 32)'],
  ] as const) {
    check(`v164 SQL — ${label} 32자 제약`, mig.includes(needle))
  }
  check('v164 SQL — bot_sync_discord_nicknames 함수 32자', mig.includes('create or replace function public.bot_sync_discord_nicknames(p_rows jsonb)') && mig.includes('v_nick := btrim(left(btrim(v_raw), 32));'))
  check('v164 SQL — service_role 전용 유지', mig.includes("auth.role() <> 'service_role'") && mig.includes('grant execute on function public.bot_sync_discord_nicknames(jsonb) to service_role'))
  check('v164 SQL — 기존 CHECK 를 동적으로 제거', mig.includes('pg_constraint') && mig.includes('drop constraint'))
}

/* ------------------------------------------------------------ 5. CSS */

function cssTests(): void {
  const css = read('src/styles/v164.css')
  check('v164.css — chat-name 말줄임', /\.chat-name\s*\{[^}]*overflow:\s*hidden[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/.test(css))
  check('v164.css — comment-name 말줄임', /\.comment-name\s*\{[^}]*text-overflow:\s*ellipsis/.test(css))
  check('v164.css — profile-detail-name 줄바꿈', css.includes('.profile-detail-name') && css.includes('overflow-wrap: anywhere'))
  check('v164.css — 시간·액션 flex none', css.includes('.chat-meta .chat-time') && css.includes('flex: none'))
  const styles = read('src/styles.css')
  const imports = [...styles.matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1])
  eq('styles.css 마지막 import 가 v170-monochrome.css', imports[imports.length - 1], 'v170-monochrome.css')
}

/* ------------------------------------------------------------ 6. 버전 */

function versionTests(): void {
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.19.3', pkg.version, '0.19.3')
  check('test 스크립트에 test:v164 포함', pkg.scripts.test.includes('test:v164'))
  check('test:v164 — tests/v164-nickname.test.ts', pkg.scripts['test:v164']?.includes('tests/v164-nickname.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.19.3', read('public/sw.js').includes("const CACHE = 'groon-v0.19.3'"))
  check('docs/sw.js — 캐시 groon-v0.19.3', read('docs/sw.js').includes("const CACHE = 'groon-v0.19.3'"))
}

normalizeTests()
appInputTests()
edgeFunctionTests()
sqlTests()
cssTests()
versionTests()

if (failures > 0) {
  console.error(`\n${failures} of ${checks} checks failed`)
  process.exit(1)
}
console.log(`v0.16.4 nickname: ${checks} checks passed`)
