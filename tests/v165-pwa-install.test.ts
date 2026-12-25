/* Groon v0.16.5 — 📲 홈 화면 웹앱(PWA) 추가 1회 보상 포인트 (5,000P + 총 0.5 SOL 랜덤 드랍 응모)
 *
 *  ① pwaBonus.ts 상수·문구·감지·RPC 파싱·저장소·beforeinstallprompt 캡처
 *  ② 배너 노출/숨김 규칙: 'web' + 로그인 + 미지급 + 24시간 닫힘
 *  ③ 자동 청구 규칙: 'pwa' + 로그인 + 미지급 → claim_pwa_install_bonus 1회
 *  ④ SQL: v165_pwa_install_bonus.sql (pwa_install_claims · claim_pwa_install_bonus · anon 회수 · RLS)
 *  ⑤ 앱 연결: App 자동 청구·토스트 / FeedScreen·SettingsScreen 배너·시트 / CSS / 버전
 */
import { readFileSync } from 'node:fs'
import {
  PWA_BONUS_BANNER_TEXT,
  PWA_BONUS_CLAIMED_KEY,
  PWA_BONUS_DISMISS_KEY,
  PWA_BONUS_EVENT_COPY,
  PWA_BONUS_HIDE_MS,
  PWA_BONUS_POINTS,
  PWA_BONUS_SHEET_TITLE,
  PWA_BONUS_TOAST,
  captureInstallPrompt,
  claimPwaInstallBonus,
  fetchPwaBonusClaimed,
  formatPwaBonusPoints,
  parsePwaBonusClaim,
  promptDeferredInstall,
  readPwaBonusClaimed,
  readPwaBonusDismissedAt,
  shouldClaimPwaInstallBonus,
  shouldShowPwaBonusBanner,
  subscribeInstallPrompt,
  writePwaBonusClaimed,
  writePwaBonusDismissedAt,
} from '../src/lib/pwaBonus'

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

class FakeStorage {
  private map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

/* ------------------------------------------------------------ 1. 상수·문구 */

function constantTests(): void {
  eq('PWA_BONUS_POINTS = 5000', PWA_BONUS_POINTS, 5000)
  eq('이벤트 문구 = 총 0.5 SOL 랜덤 드랍 응모', PWA_BONUS_EVENT_COPY, '총 0.5 SOL 랜덤 드랍 응모')
  eq('배너 1줄 문구', PWA_BONUS_BANNER_TEXT, '홈 화면에 추가하면 5,000P 지급 + 총 0.5 SOL 랜덤 드랍 응모')
  eq('지급 토스트 문구', PWA_BONUS_TOAST, '웹앱 추가 보상 5,000P 지급 완료!')
  eq('시트 제목', PWA_BONUS_SHEET_TITLE, '홈 화면에 추가하고 5,000P 받기')
  eq('포인트 표기 5,000P', formatPwaBonusPoints(), '5,000P')
  eq('포인트 표기 10,000P', formatPwaBonusPoints(10000), '10,000P')
  eq('숨김 시간 24시간', PWA_BONUS_HIDE_MS, 24 * 60 * 60 * 1000)
}

/* ------------------------------------------------------------ 2. 배너·청구 규칙 */

function ruleTests(): void {
  const now = 1_800_000_000_000
  check('web+로그인+미지급 → 배너 표시', shouldShowPwaBonusBanner('web', true, null, false, now))
  check('web+게스트 → 배너 숨김', !shouldShowPwaBonusBanner('web', false, null, false, now))
  check('pwa 모드 → 배너 숨김', !shouldShowPwaBonusBanner('pwa', true, null, false, now))
  check('이미 지급 → 배너 숨김', !shouldShowPwaBonusBanner('web', true, null, true, now))
  check('1시간 전 닫음 → 24시간 숨김', !shouldShowPwaBonusBanner('web', true, now - 3600_000, false, now))
  check('25시간 전 닫음 → 다시 표시', shouldShowPwaBonusBanner('web', true, now - 25 * 3600_000, false, now))

  check('pwa+로그인+미지급 → 자동 청구', shouldClaimPwaInstallBonus('pwa', true, false))
  check('web 모드 → 청구 안 함', !shouldClaimPwaInstallBonus('web', true, false))
  check('게스트 → 청구 안 함', !shouldClaimPwaInstallBonus('pwa', false, false))
  check('이미 지급 → 청구 안 함', !shouldClaimPwaInstallBonus('pwa', true, true))
}

/* ------------------------------------------------------------ 3. 로컬 저장소 */

function storageTests(): void {
  const storage = new FakeStorage()
  eq('닫힘 기록 없음 → null', readPwaBonusDismissedAt(storage), null)
  check('닫힘 기록 저장', writePwaBonusDismissedAt(123456, storage))
  eq('닫힘 기록 읽기', readPwaBonusDismissedAt(storage), 123456)
  eq('닫힘 키', storage.getItem(PWA_BONUS_DISMISS_KEY), '123456')
  storage.setItem(PWA_BONUS_DISMISS_KEY, 'not-a-number')
  eq('잘못된 닫힘 값 → null', readPwaBonusDismissedAt(storage), null)

  const claimStorage = new FakeStorage()
  check('지급 기록 없음', !readPwaBonusClaimed('111', claimStorage))
  check('discordId 없으면 기록 안 함', !writePwaBonusClaimed(null, claimStorage))
  check('지급 기록 저장', writePwaBonusClaimed('111', claimStorage))
  eq('지급 키', claimStorage.getItem(PWA_BONUS_CLAIMED_KEY), '111')
  check('같은 계정 → 지급됨', readPwaBonusClaimed('111', claimStorage))
  check('다른 계정 → 미지급', !readPwaBonusClaimed('222', claimStorage))
}

/* ------------------------------------------------------------ 4. RPC 파싱·호출 */

function rpcTests(): void {
  eq('ok:true → granted', parsePwaBonusClaim({ ok: true, points: 5000, balance: 12000 }), {
    status: 'granted',
    points: 5000,
    balance: 12000,
  })
  eq('ok:true 금액 누락 → 기본 5000', parsePwaBonusClaim({ ok: true }), {
    status: 'granted',
    points: 5000,
    balance: undefined,
  })
  eq('already_claimed → already', parsePwaBonusClaim({ ok: false, error: 'already_claimed', points: 5000 }), {
    status: 'already',
    points: 5000,
  })
  eq('not_logged_in → guest', parsePwaBonusClaim({ ok: false, error: 'not_logged_in' }), { status: 'guest' })
  eq('not_discord_identity → guest', parsePwaBonusClaim({ ok: false, error: 'not_discord_identity' }), {
    status: 'guest',
  })
  eq('알 수 없는 응답 → error', parsePwaBonusClaim({ ok: false, error: 'weird' }), { status: 'error' })

  let called: { fn: string; args: Record<string, unknown> | undefined } | null = null
  const rpcClient = {
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      called = { fn, args }
      return { data: { ok: true, points: 5000, balance: 7000 }, error: null }
    },
  }
  return (async () => {
    const granted = await claimPwaInstallBonus(rpcClient)
    eq('claimPwaInstallBonus → granted', granted, { status: 'granted', points: 5000, balance: 7000 })
    eq('RPC 이름', called?.fn, 'claim_pwa_install_bonus')
    eq('RPC 인자 없음', called?.args, undefined)

    const missing = await claimPwaInstallBonus({
      rpc: async () => ({ data: null, error: { code: '42883', message: 'function does not exist' } }),
    })
    eq('SQL 없음 → missing', missing, { status: 'missing' })

    const schemaCache = await claimPwaInstallBonus({
      rpc: async () => ({ data: null, error: { message: "Could not find the function public.claim_pwa_install_bonus" } }),
    })
    eq('스키마 캐시 없음 → missing', schemaCache, { status: 'missing' })

    const errored = await claimPwaInstallBonus({
      rpc: async () => ({ data: null, error: { code: '500', message: 'boom' } }),
    })
    eq('기타 오류 → error', errored, { status: 'error' })

    eq('클라이언트 없음 → guest', await claimPwaInstallBonus(null), { status: 'guest' })

    const claimed = await fetchPwaBonusClaimed({
      rpc: async () => ({ data: null, error: null }),
      from: (table: string) => ({
        select: (columns: string) => {
          check('pwa_install_claims 테이블', table === 'pwa_install_claims', table)
          check('discord_id 컬럼', columns === 'discord_id', columns)
          return { limit: async () => ({ data: [{ discord_id: '111' }], error: null }) }
        },
      }),
    })
    check('서버 지급 기록 있음', claimed)
    const notClaimed = await fetchPwaBonusClaimed({
      rpc: async () => ({ data: null, error: null }),
      from: () => ({ select: () => ({ limit: async () => ({ data: [], error: null }) }) }),
    })
    check('서버 지급 기록 없음', !notClaimed)
  })()
}

/* ------------------------------------------------------------ 5. beforeinstallprompt */

async function installPromptTests(): Promise<void> {
  const listeners = new Map<string, Set<(event: unknown) => void>>()
  const target = {
    addEventListener(type: string, listener: (event: unknown) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(listener)
    },
    removeEventListener(type: string, listener: (event: unknown) => void) {
      listeners.get(type)?.delete(listener)
    },
  }
  const cleanup = captureInstallPrompt(target as unknown as Window)
  const seen: boolean[] = []
  const unsubscribe = subscribeInstallPrompt((available) => seen.push(available))

  let prevented = false
  let prompted = 0
  const event = {
    preventDefault() {
      prevented = true
    },
    prompt: async () => {
      prompted += 1
    },
    userChoice: Promise.resolve({ outcome: 'accepted' as const }),
  }
  for (const listener of listeners.get('beforeinstallprompt') ?? []) listener(event)
  check('beforeinstallprompt preventDefault', prevented)
  check('설치 프롬프트 감지 → available true', seen[seen.length - 1] === true)
  const outcome = await promptDeferredInstall()
  eq('설치 수락 → accepted', outcome, 'accepted')
  eq('prompt 호출 1회', prompted, 1)
  check('프롬프트 사용 후 unavailable', seen[seen.length - 1] === false)
  eq('프롬프트 없음 → unavailable', await promptDeferredInstall(), 'unavailable')

  for (const listener of listeners.get('appinstalled') ?? []) listener({})
  unsubscribe()
  cleanup()
  check('정리 후 리스너 제거', (listeners.get('beforeinstallprompt')?.size ?? 0) === 0)
}

/* ------------------------------------------------------------ 6. SQL */

function sqlTests(): void {
  const sql = read('supabase/v165_pwa_install_bonus.sql')
  check('v165 SQL — pwa_install_claims 테이블', sql.includes('create table if not exists public.pwa_install_claims'))
  check('v165 SQL — discord_id PK', /discord_id text primary key/.test(sql))
  check('v165 SQL — user_id uuid not null', /user_id uuid not null/.test(sql))
  check('v165 SQL — user_id 유니크 인덱스', sql.includes('create unique index if not exists pwa_install_claims_user_idx'))
  check('v165 SQL — 서버 시간 기본값', sql.includes('created_at timestamptz not null default now()'))
  check('v165 SQL — 금액 5000 check', sql.includes('points integer not null default 5000 check (points > 0)'))
  check('v165 SQL — RLS 켬', sql.includes('alter table public.pwa_install_claims enable row level security'))
  check(
    'v165 SQL — 본인 행 SELECT 정책(authenticated)',
    /create policy "pwa_install_claims_select_own"[\s\S]*?for select[\s\S]*?to authenticated[\s\S]*?current_discord_id\(\)[\s\S]*?user_id = auth\.uid\(\)/.test(sql),
  )
  check('v165 SQL — 쓰기 정책 없음', !/pwa_install_claims[\s\S]*for (insert|update|delete)/.test(sql))
  check('v165 SQL — anon/authenticated 테이블 권한 회수', sql.includes('revoke all on table public.pwa_install_claims from public, anon, authenticated'))
  check('v165 SQL — authenticated SELECT 만 부여', sql.includes('grant select on table public.pwa_install_claims to authenticated'))

  check('v165 SQL — RPC 정의', sql.includes('create or replace function public.claim_pwa_install_bonus()'))
  check('v165 SQL — security definer', sql.includes('security definer'))
  check('v165 SQL — search_path = public', sql.includes('set search_path = public'))
  check('v165 SQL — auth.uid() 검증', sql.includes('v_uid uuid := auth.uid()'))
  check('v165 SQL — auth.identities 디스코드 신원 검증', sql.includes('from auth.identities i') && sql.includes("lower(i.provider) = 'discord'"))
  check('v165 SQL — not_logged_in', sql.includes("jsonb_build_object('ok', false, 'error', 'not_logged_in')"))
  check('v165 SQL — already_claimed 중복 차단', sql.includes("'already_claimed'") && sql.includes('on conflict do nothing'))
  check('v165 SQL — point_wallets +5000', sql.includes('update public.point_wallets') && sql.includes('set points = points + v_points'))
  check('v165 SQL — point_transactions pwa_install', sql.includes("values (v_discord, v_points, 'pwa_install'"))
  check('v165 SQL — anon EXECUTE 회수', sql.includes('revoke all on function public.claim_pwa_install_bonus() from public, anon'))
  check('v165 SQL — authenticated EXECUTE 부여', sql.includes('grant execute on function public.claim_pwa_install_bonus() to authenticated, service_role'))
  check('v165 SQL — point_wallets 정책은 건드리지 않음', !/policy .* on public\.point_wallets/.test(sql))

  const schema = read('supabase/schema.sql')
  check('schema — pwa_install_claims 병합', schema.includes('create table if not exists public.pwa_install_claims'))
  check('schema — claim_pwa_install_bonus 병합', schema.includes('create or replace function public.claim_pwa_install_bonus()'))
}

/* ------------------------------------------------------------ 7. 앱 연결 */

function appTests(): void {
  const app = read('src/App.tsx')
  check('App — pwaBonus import', app.includes("from './lib/pwaBonus'"))
  check('App — captureInstallPrompt 등록', app.includes('useEffect(() => captureInstallPrompt(), [])'))
  check('App — claimPwaInstallBonus 호출', app.includes('claimPwaInstallBonus().then'))
  check('App — PWA 모드 자동 청구 가드', app.includes('shouldClaimPwaInstallBonus(clientMode, true, readPwaBonusClaimed(pwaDiscordId))'))
  check('App — 성공 토스트 PWA_BONUS_TOAST', app.includes('notify(PWA_BONUS_TOAST, \'success\')'))
  check('App — 지급 기록 저장', app.includes('writePwaBonusClaimed(pwaDiscordId)'))

  const feed = read('src/components/FeedScreen.tsx')
  check('FeedScreen — PwaBonusBanner import', feed.includes("import { PwaBonusBanner } from './PwaBonusBanner'"))
  check(
    'FeedScreen — 로그인 유저 보상 배너 / 게스트 기존 설치 배너',
    feed.includes('{authed ? <PwaBonusBanner mode={clientMode} authed={authed} discordId={discordId} /> : <InstallBanner mode={clientMode} />}'),
  )

  const settings = read('src/components/SettingsScreen.tsx')
  check('SettingsScreen — PwaBonusSheet import', settings.includes("import { PwaBonusSheet } from './PwaBonusSheet'"))
  check('SettingsScreen — web+로그인 시트', settings.includes('{webMode && session ? <PwaBonusSheet open={guideOpen}'))
  check('SettingsScreen — 보상 힌트', settings.includes('formatPwaBonusPoints()') && settings.includes('PWA_BONUS_EVENT_COPY'))

  const banner = read('src/components/PwaBonusBanner.tsx')
  check('PwaBonusBanner — 1회 서버 지급 확인', banner.includes('fetchPwaBonusClaimed()'))
  check('PwaBonusBanner — 노출 규칙', banner.includes('shouldShowPwaBonusBanner('))
  check('PwaBonusBanner — 문구 상수', banner.includes('{PWA_BONUS_BANNER_TEXT}'))
  check('PwaBonusBanner — 닫기 24시간', banner.includes('writePwaBonusDismissedAt(stamp)'))
  check('PwaBonusBanner — 시트 연결', banner.includes('<PwaBonusSheet open={guideOpen}'))
  check('PwaBonusBanner — data 속성', banner.includes('data-pwa-bonus-banner'))

  const sheet = read('src/components/PwaBonusSheet.tsx')
  check('PwaBonusSheet — 시트 제목 상수', sheet.includes('title={PWA_BONUS_SHEET_TITLE}'))
  check('PwaBonusSheet — iOS 공유→홈 화면', sheet.includes('Safari 아래 공유 버튼') && sheet.includes('홈 화면에 추가 → 추가'))
  check('PwaBonusSheet — Android 메뉴 안내', sheet.includes('Chrome 오른쪽 위 ⋮ 메뉴') && sheet.includes('앱 설치 또는 홈 화면에 추가'))
  check('PwaBonusSheet — beforeinstallprompt 구독', sheet.includes('subscribeInstallPrompt(setCanPrompt)'))
  check('PwaBonusSheet — 바로 설치 버튼', sheet.includes('promptDeferredInstall()') && sheet.includes('data-pwa-bonus-install'))
  check('PwaBonusSheet — 이벤트 문구', sheet.includes('{PWA_BONUS_EVENT_COPY}'))

  const wallet = read('src/components/WalletScreen.tsx')
  check('WalletScreen — pwa_install 내역 라벨', wallet.includes("tx.kind === 'pwa_install'") && wallet.includes("'웹앱 보상'"))

  const css = read('src/styles/v165.css')
  check('v165.css — 배너 1줄 고정', /\.pwa-bonus-banner\s*\{[^}]*height:\s*34px/.test(css))
  check('v165.css — 말줄임(가로 넘침 방지)', /\.pwa-bonus-copy\s*\{[^}]*overflow:\s*hidden[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/.test(css))
  check('v165.css — 시트·보상 카드', css.includes('.pwa-bonus-sheet') && css.includes('.pwa-bonus-reward'))
  const styles = read('src/styles.css')
  const imports = [...styles.matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1])
  eq('styles.css 마지막 import 가 v170-monochrome.css', imports[imports.length - 1], 'v170-monochrome.css')
}

/* ------------------------------------------------------------ 8. 버전 */

function versionTests(): void {
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.19.6', pkg.version, '0.19.6')
  check('test 스크립트에 test:v165 포함', pkg.scripts.test.includes('test:v165'))
  check('test:v165 — tests/v165-pwa-install.test.ts', pkg.scripts['test:v165']?.includes('tests/v165-pwa-install.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.19.6', read('public/sw.js').includes("const CACHE = 'groon-v0.19.6'"))
  check('docs/sw.js — 캐시 groon-v0.19.6', read('docs/sw.js').includes("const CACHE = 'groon-v0.19.6'"))
  check('index.html — groon-version 0.19.6', read('index.html').includes('<meta name="groon-version" content="0.19.6" />'))
  check('manifest.json — version 0.19.6', read('public/manifest.json').includes('"version": "0.19.6"'))
}

async function main(): Promise<void> {
  constantTests()
  ruleTests()
  storageTests()
  await rpcTests()
  await installPromptTests()
  sqlTests()
  appTests()
  versionTests()

  if (failures > 0) {
    console.error(`\n${failures} of ${checks} checks failed`)
    process.exit(1)
  }
  console.log(`v0.19.6 pwa install bonus: ${checks} checks passed`)
}

void main()
