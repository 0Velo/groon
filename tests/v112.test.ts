/* Groon v0.11.2 — 디스코드 닉네임 자동 동기화
 *
 *  · discordNicknameOf: custom_claims.global_name → full_name → 32자 정규화 (v0.16.4)
 *  · nicknameOf: 디스코드 계정은 디스코드 글로벌 이름이 우선, 이메일 계정은 앱 닉네임
 *  · withDiscordTag: 중복 충돌 시 디스코드 ID 끝 3자리 폴백 (항상 32자 이하)
 *  · auth.ts: 세션 복원·포커스 확인에서 프로필 닉네임 변화를 refreshSession 으로 반영
 *  · SQL(v112) · schema.sql 병합 · package.json 버전
 */
import { readFileSync } from 'node:fs'
import type { User } from '@supabase/supabase-js'
import { discordNicknameOf, nicknameOf, normalizeNickname, withDiscordTag } from '../src/lib/auth'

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

type UserLike = Pick<User, 'user_metadata'>

function userOf(meta: Record<string, unknown>, app: Record<string, unknown> = { provider: 'discord' }, email = 'user@example.com'): User {
  return {
    id: '00000000-0000-0000-0000-000000000000',
    created_at: '2026-12-21T00:00:00.000Z',
    email,
    user_metadata: meta,
    app_metadata: app,
  } as unknown as User
}

/* ------------------------------------------------------------ 1. 디스코드 닉네임 추출 */

{
  const discord = userOf({
    nickname: '예전앱이름',
    full_name: 'the_d0rian',
    custom_claims: { global_name: 'Wu0x' },
    provider_id: '1185166784005947432',
  })
  eq('discordNicknameOf — custom_claims.global_name 우선', discordNicknameOf(discord), 'Wu0x')
  eq('nicknameOf — 디스코드 글로벌 이름이 앱 닉네임보다 우선', nicknameOf(discord), 'Wu0x')

  const longName = userOf({
    custom_claims: { global_name: '!        MOOD' },
    provider_id: '1473598137989075037',
  })
  eq('v0.16.4 32자 규칙 — !        MOOD 그대로', discordNicknameOf(longName), '!        MOOD')

  const noGlobal = userOf({ full_name: 'fallbackname', provider_id: '1' })
  eq('global_name 이 없으면 full_name', discordNicknameOf(noGlobal), 'fallbackname')

  const emailUser = userOf({ nickname: '규모' }, { provider: 'email' }, 'gyumo@gmail.com')
  eq('이메일 계정은 앱 닉네임 그대로', nicknameOf(emailUser), '규모')
  eq('이메일 계정 discordNicknameOf 는 빈 문자열', discordNicknameOf(emailUser), '')
}

/* ------------------------------------------------------------ 2. 중복 충돌 폴백 */

{
  eq('중복이면 디스코드 ID 끝 3자리 태그', withDiscordTag('규모', '1355174309106159688'), '규모·688')
  const tagged = withDiscordTag('아주아주긴디스코드닉네임입니다', '1234567890')
  check('태그 붙인 결과도 32자 이하', normalizeNickname(tagged).length <= 32, tagged)
  eq('디스코드 ID 가 없으면 000', withDiscordTag('이름', null), '이름·000')
  check('normalizeNickname 은 trim 후 32자', normalizeNickname('  abcdefghijklmnopqrstuvwxyz0123456789  ') === 'abcdefghijklmnopqrstuvwxyz012345')
  check('normalizeNickname 은 16자도 그대로', normalizeNickname('  abcdefghijklmnop  ') === 'abcdefghijklmnop')
}

/* ------------------------------------------------------------ 3. auth.ts 소스 흐름 */

{
  const auth = readFileSync('src/lib/auth.ts', 'utf8')
  check('checkProfileNickname — profiles.nickname 변화 감지', auth.includes('export async function checkProfileNickname'))
  check('checkProfileNickname — refreshSession 으로 새 JWT 를 받는다', /profileNick[\s\S]{0,800}refreshSession/.test(auth))
  check('세션 복원 — focus 리스너', auth.includes("addEventListener('focus', recheckNickname)"))
  check('세션 복원 — visibilitychange 리스너', auth.includes("addEventListener('visibilitychange', recheckNickname)"))
  check('adoptAccount — 디스코드 글로벌 이름으로 동기화한다', auth.includes('discordNicknameOf(user)'))
  check('adoptAccount — 충돌 폴백 시 custom_claims.global_name 도 맞춘다', auth.includes('needsClaimFix'))
  check('renameAccount — 디스코드 계정은 custom_claims.global_name 도 함께 변경', auth.includes('dataPatch.custom_claims'))
  check('watchServerSession 정리 — 리스너 해제', auth.includes("removeEventListener('focus', recheckNickname)"))
  const appSrc = readFileSync('src/App.tsx', 'utf8')
  check('App — 이미 로그인된 채 닉네임만 바뀔 때는 탭을 옮기지 않는다', appSrc.includes('if (!fresh) return'))
}

/* ------------------------------------------------------------ 4. SQL · schema */

{
  const sql = readFileSync('supabase/v112_discord_nickname_sync.sql', 'utf8')
  const schema = readFileSync('supabase/schema.sql', 'utf8')
  check('SQL — bot_sync_discord_nicknames 함수', sql.includes('create or replace function public.bot_sync_discord_nicknames(p_rows jsonb)'))
  check('SQL — security definer', /security definer/i.test(sql))
  check('SQL — service_role 전용 검사', sql.includes("auth.role() <> 'service_role'"))
  check('SQL — profiles.nickname 갱신', sql.includes('update public.profiles set nickname = v_nick where id = v_uid'))
  check('SQL — auth.users raw_user_meta_data.nickname 갱신', sql.includes("'{nickname}', to_jsonb(v_nick)"))
  check('SQL — custom_claims.global_name 도 맞춘다', sql.includes("'{global_name}', to_jsonb(v_nick)"))
  check('SQL — 같은 닉네임(대소문자 무시) 중복이면 기존 유지', sql.includes('lower(btrim(p2.nickname)) = lower(v_nick)'))
  check('SQL — 32자 정규화(trim → 32자 → trim)', sql.includes('v_nick := btrim(left(btrim(v_raw), 32))'))
  check('SQL — 과거 글(feed_items.author) 갱신', sql.includes('update public.feed_items set author = v_nick'))
  check('SQL — 댓글·팔로우·예측·환전·따라타기 기록 갱신', sql.includes('update public.feed_comments set author = v_nick')
    && sql.includes('update public.follows set follower_name = v_nick')
    && sql.includes('update public.follows set following_name = v_nick')
    && sql.includes('update public.prediction_bets set author = v_nick')
    && sql.includes('update public.payout_requests set author = v_nick')
    && sql.includes('update public.signal_follows set follower_name = v_nick'))
  check('SQL — feed_items_guard_update 는 service_role만 author 변경 허용', sql.includes("new.author <> old.author and coalesce(auth.role(), '') <> 'service_role'"))
  check('SQL — service_role 에 실행 권한', sql.includes('grant execute on function public.bot_sync_discord_nicknames(jsonb) to service_role'))
  check('schema.sql — v0.11.2 절 병합', schema.includes('v0.11.2 — 디스코드 닉네임 자동 동기화')
    && schema.includes('create or replace function public.bot_sync_discord_nicknames(p_rows jsonb)'))
}

/* ------------------------------------------------------------ 5. 버전 */

{
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.16.5', pkg.version, '0.16.5')
  check('test 스크립트에 test:v112 포함', pkg.scripts.test.includes('test:v112'))
  check('test:v112 스크립트 존재', Boolean(pkg.scripts['test:v112']))
}

if (failures > 0) {
  console.error(`\n${failures} of ${checks} checks failed`)
  process.exit(1)
}
console.log(`v112: ${checks} checks passed`)
