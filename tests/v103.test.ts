/* Groon v0.10.3 신규 기능 단위 테스트 — `npm run test:v103`
 *
 *  · detectClientMode — standalone · navigator.standalone · fullscreen ·
 *    minimal-ui · android-app referrer · Capacitor 네이티브
 *  · subscribeClientMode — display-mode change 리스너 · addListener 폴백 · 해제
 *  · 설치 유도 배너 — 'web' 에서만 · 닫으면 24시간 숨김 · 플랫폼별 2~3단계 안내
 *  · 접속 모드 요약(`웹앱 N · 웹 M`) · update_client_mode RPC 파싱
 *  · 화면(배너·시트·접속자 목록·어드민) · SQL · CSS · 버전 0.10.3
 */
import { readFileSync } from 'node:fs'
import {
  CLIENT_MODE_LABEL,
  PWA_DISPLAY_QUERIES,
  detectClientMode,
  parseClientModeReport,
  reportClientMode,
  subscribeClientMode,
  summarizeClientModes,
  type ClientModeEnv,
} from '../src/lib/clientMode'
import {
  INSTALL_BANNER_COPY,
  INSTALL_BANNER_HIDE_MS,
  INSTALL_BANNER_LEAD,
  INSTALL_BANNER_STORAGE_KEY,
  INSTALL_BANNER_TITLE,
  INSTALL_GUIDE_TABS,
  INSTALL_GUIDES,
  detectInstallPlatform,
  initialGuidePlatform,
  installGuidePlatform,
  readInstallBannerDismissedAt,
  shouldShowInstallBanner,
  writeInstallBannerDismissedAt,
} from '../src/lib/installGuide'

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

function media(matches: boolean) {
  return { matches, addEventListener: undefined, removeEventListener: undefined }
}

/* ------------------------------------------------------------ 1. 클라이언트 모드 감지 */

{
  eq('아무 조건도 없으면 web', detectClientMode({}), 'web')
  eq(
    'matchMedia(display-mode: standalone) 이면 pwa',
    detectClientMode({ matchMedia: (q) => media(q === '(display-mode: standalone)') }),
    'pwa',
  )
  eq(
    'navigator.standalone === true 이면 pwa (iOS 홈 화면)',
    detectClientMode({ standalone: true }),
    'pwa',
  )
  eq(
    'display-mode: fullscreen 이면 pwa',
    detectClientMode({ matchMedia: (q) => media(q === '(display-mode: fullscreen)') }),
    'pwa',
  )
  eq(
    'display-mode: minimal-ui 이면 pwa',
    detectClientMode({ matchMedia: (q) => media(q === '(display-mode: minimal-ui)') }),
    'pwa',
  )
  eq(
    'android-app:// referrer 이면 pwa',
    detectClientMode({ referrer: 'android-app://com.android.chrome/' }),
    'pwa',
  )
  eq(
    '일반 https referrer 는 web',
    detectClientMode({ referrer: 'https://groon-steel.vercel.app/' }),
    'web',
  )
  eq('Capacitor 네이티브 앱은 pwa', detectClientMode({ isNativeApp: true }), 'pwa')
  eq(
    'matchMedia 가 던져도 web 으로 떨어진다',
    detectClientMode({
      matchMedia: () => {
        throw new Error('blocked')
      },
    }),
    'web',
  )
  const asked: string[] = []
  detectClientMode({
    matchMedia: (q) => {
      asked.push(q)
      return media(false)
    },
  })
  check(
    '세 가지 display-mode 쿼리를 모두 묻는다',
    PWA_DISPLAY_QUERIES.every((q) => asked.includes(q)) &&
      asked.includes('(display-mode: standalone)') &&
      asked.includes('(display-mode: fullscreen)') &&
      asked.includes('(display-mode: minimal-ui)'),
    asked,
  )
  eq('라벨 — pwa', CLIENT_MODE_LABEL.pwa, '웹앱')
  eq('라벨 — web', CLIENT_MODE_LABEL.web, '웹')
}

/* ------------------------------------------------------------ 2. display-mode 변경 리스너 */

{
  // 가짜 MediaQueryList — 상태를 바꾸고 change 이벤트를 쏠 수 있다.
  const state = { standalone: false }
  const listeners: Record<string, (() => void)[]> = {}
  const removed: string[] = []
  const env: ClientModeEnv = {
    matchMedia: (query) => ({
      get matches() {
        return query === '(display-mode: standalone)' ? state.standalone : false
      },
      addEventListener: (type, cb) => {
        ;(listeners[`${query}:${type}`] ??= []).push(cb)
      },
      removeEventListener: (type) => {
        removed.push(`${query}:${type}`)
      },
    }),
  }
  const seen: string[] = []
  const stop = subscribeClientMode((mode) => seen.push(mode), env)
  check('change 리스너 등록', (listeners['(display-mode: standalone):change'] ?? []).length === 1)
  check('세 쿼리 모두 리스너 등록', PWA_DISPLAY_QUERIES.every((q) => (listeners[`${q}:change`] ?? []).length === 1))
  state.standalone = true
  listeners['(display-mode: standalone):change'][0]()
  state.standalone = false
  listeners['(display-mode: standalone):change'][0]()
  eq('pwa 로 바뀌면 알리고, 다시 web 이면 다시 알린다', seen, ['pwa', 'web'])
  stop()
  check('stop 이 removeEventListener 를 부른다', removed.length === 3, removed)

  // addEventListener 없는 구형 Safari — addListener 폴백
  let legacyAdded = 0
  let legacyRemoved = 0
  const legacyEnv: ClientModeEnv = {
    matchMedia: () => ({
      matches: false,
      addListener: () => {
        legacyAdded += 1
      },
      removeListener: () => {
        legacyRemoved += 1
      },
    }),
  }
  const stopLegacy = subscribeClientMode(() => {}, legacyEnv)
  eq('addListener 폴백 등록', legacyAdded, 3)
  stopLegacy()
  eq('addListener 폴백 해제', legacyRemoved, 3)
  eq('matchMedia 없는 환경은 noop', typeof subscribeClientMode(() => {}, {}), 'function')
}

/* ------------------------------------------------------------ 3. 설치 유도 배너 규칙 */

{
  const now = 1_800_000_000_000
  eq('배너 24시간', INSTALL_BANNER_HIDE_MS, 24 * 60 * 60 * 1000)
  eq('배너 문구 조합', INSTALL_BANNER_TITLE, '앱으로 열기 · 홈 화면에 추가하면 전체화면·푸시 알림')
  eq('배너 리드', INSTALL_BANNER_LEAD, '앱으로 열기')
  eq('배너 카피', INSTALL_BANNER_COPY, '홈 화면에 추가하면 전체화면·푸시 알림')

  eq('web · 닫은 적 없음 → 표시', shouldShowInstallBanner('web', null, now), true)
  eq('pwa · 닫은 적 없음 → 절대 숨김', shouldShowInstallBanner('pwa', null, now), false)
  eq('pwa · 오래전 닫음 → 숨김', shouldShowInstallBanner('pwa', now - 48 * 3600_000, now), false)
  eq('web · 1시간 전 닫음 → 숨김', shouldShowInstallBanner('web', now - 3600_000, now), false)
  eq('web · 23시간 59분 전 → 숨김', shouldShowInstallBanner('web', now - (INSTALL_BANNER_HIDE_MS - 1000), now), false)
  eq('web · 꼭 24시간 전 → 다시 표시', shouldShowInstallBanner('web', now - INSTALL_BANNER_HIDE_MS, now), true)
  eq('web · 25시간 전 → 다시 표시', shouldShowInstallBanner('web', now - 25 * 3600_000, now), true)
  eq('web · NaN → 표시', shouldShowInstallBanner('web', Number.NaN, now), true)

  const store = new Map<string, string>()
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
  }
  eq('저장 전에는 null', readInstallBannerDismissedAt(storage), null)
  eq('닫은 시각 저장', writeInstallBannerDismissedAt(now, storage), true)
  eq('저장 키', [...store.keys()], [INSTALL_BANNER_STORAGE_KEY])
  eq('저장한 시각을 다시 읽는다', readInstallBannerDismissedAt(storage), now)
  store.set(INSTALL_BANNER_STORAGE_KEY, 'not-a-number')
  eq('망가진 값은 null', readInstallBannerDismissedAt(storage), null)
  store.set(INSTALL_BANNER_STORAGE_KEY, '-5')
  eq('음수는 null', readInstallBannerDismissedAt(storage), null)
  eq('저장소가 없으면 null', readInstallBannerDismissedAt(null), null)
  eq('저장 불가해도 던지지 않는다', writeInstallBannerDismissedAt(now, null), false)
}

/* ------------------------------------------------------------ 4. 플랫폼별 안내 */

{
  eq('iPhone UA → ios', detectInstallPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1'), 'ios')
  eq('iPad UA → ios', detectInstallPlatform('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)'), 'ios')
  eq('Mac + 터치 → ios', detectInstallPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), 'ios')
  eq('Mac 데스크톱 → other', detectInstallPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), 'other')
  eq('Android → android', detectInstallPlatform('Mozilla/5.0 (Linux; Android 15; SM-S928N) Chrome/131.0'), 'android')
  eq('Windows → other', detectInstallPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0'), 'other')
  eq('빈 UA → other', detectInstallPlatform(''), 'other')

  eq('첫 탭 — ios', initialGuidePlatform('ios'), 'ios')
  eq('첫 탭 — android', initialGuidePlatform('android'), 'android')
  eq('첫 탭 — other 는 ios 안내', initialGuidePlatform('other'), 'ios')
  eq('안내 탭 2개', INSTALL_GUIDE_TABS.map((tab) => tab.id), ['ios', 'android'])

  const ios = INSTALL_GUIDES.ios
  eq('iOS 3단계', ios.steps.length, 3)
  eq('iOS 단계 번호', ios.steps.map((step) => step.n), [1, 2, 3])
  check('iOS 1단계 공유 버튼', ios.steps[0].title.includes('공유') && ios.steps[0].icon === 'share')
  check('iOS 2단계 홈 화면에 추가', ios.steps[1].title.includes('홈 화면에 추가') && ios.steps[1].icon === 'plus')
  check('iOS 3단계 추가', ios.steps[2].icon === 'check')

  const android = INSTALL_GUIDES.android
  eq('Android 3단계', android.steps.length, 3)
  eq('Android 단계 번호', android.steps.map((step) => step.n), [1, 2, 3])
  check('Android 1단계 메뉴', android.steps[0].title.includes('메뉴') && android.steps[0].detail.includes('Chrome'))
  check('Android 2단계 앱 설치 / 홈 화면에 추가', android.steps[1].title.includes('앱 설치') && android.steps[1].title.includes('홈 화면에 추가'))

  check('other 안내도 3단계', INSTALL_GUIDES.other.steps.length === 3)
  eq('installGuidePlatform 은 같은 안내', installGuidePlatform('ios').platform, 'ios')
  // iOS / Android 모두 "공유 버튼 → 홈 화면에 추가" · "메뉴 → 앱 설치" 흐름을 담는다.
  check(
    'iOS 안내 흐름 문구',
    ios.steps.map((step) => `${step.title} ${step.detail}`).join(' ').includes('공유'),
  )
  check(
    'Android 안내 흐름 문구',
    android.steps.map((step) => `${step.title} ${step.detail}`).join(' ').includes('앱 설치'),
  )
}

/* ------------------------------------------------------------ 5. 접속 모드 요약 · RPC */

{
  eq('빈 목록', summarizeClientModes([]), { pwa: 0, web: 0, total: 0, label: '웹앱 0 · 웹 0' })
  eq('웹앱 2 · 웹 1', summarizeClientModes(['pwa', 'web', 'pwa']).label, '웹앱 2 · 웹 1')
  eq('모르는 값은 웹으로 센다', summarizeClientModes([null, undefined, 'web']).web, 3)
  eq('합계', summarizeClientModes(['pwa', 'web']).total, 2)

  eq('RPC 성공 파싱', parseClientModeReport({ ok: true, mode: 'pwa', seenAt: '2026-12-21T12:00:00Z' }), {
    ok: true,
    mode: 'pwa',
    seenAt: '2026-12-21T12:00:00Z',
  })
  eq('RPC 미로그인 파싱', parseClientModeReport({ ok: false, error: 'not_logged_in' }), {
    ok: false,
    error: 'not_logged_in',
  })
  eq('RPC 이상한 응답', parseClientModeReport(null), { ok: false, error: 'bad_response' })
  eq('RPC mode 가 web 이 아니면 web', parseClientModeReport({ ok: true, mode: 'x' }).mode, 'web')

  const calls: { fn: string; args: Record<string, unknown> }[] = []
  const ok = await reportClientMode('pwa', {
    rpc: async (fn, args) => {
      calls.push({ fn, args })
      return { data: { ok: true, mode: 'pwa', seenAt: 't' }, error: null }
    },
  })
  eq('reportClientMode 성공', ok, { ok: true, mode: 'pwa', seenAt: 't' })
  eq('reportClientMode RPC 이름·인자', calls, [{ fn: 'update_client_mode', args: { p_mode: 'pwa' } }])

  const denied = await reportClientMode('web', {
    rpc: async () => ({ data: { ok: false, error: 'not_logged_in' }, error: null }),
  })
  eq('reportClientMode not_logged_in 전달', denied, { ok: false, error: 'not_logged_in' })

  const rpcErr = await reportClientMode('web', {
    rpc: async () => ({ data: null, error: { message: 'function not found' } }),
  })
  eq('reportClientMode RPC 오류', rpcErr, { ok: false, error: 'function not found' })

  const thrown = await reportClientMode('web', {
    rpc: async () => {
      throw new Error('offline')
    },
  })
  eq('reportClientMode 예외', thrown, { ok: false, error: 'offline' })
  eq('supabase 없는 환경', await reportClientMode('web', null), { ok: false, error: 'no_supabase' })
}

/* ------------------------------------------------------------ 6. 화면 마크업 */

{
  const banner = readFileSync('src/components/InstallBanner.tsx', 'utf8')
  check('배너 data 속성', banner.includes('data-install-banner'))
  check('배너가 문구 상수 사용', banner.includes('INSTALL_BANNER_LEAD') && banner.includes('INSTALL_BANNER_COPY'))
  check('배너 web 모드일 때만 — shouldShowInstallBanner', banner.includes('shouldShowInstallBanner(mode, dismissedAt, now)'))
  check('배너 닫기 × 24시간 숨기기', banner.includes('writeInstallBannerDismissedAt') && banner.includes('24시간 숨기기'))
  check('배너 탭 → 안내 시트', banner.includes('InstallGuideSheet') && banner.includes('setGuideOpen(true)'))
  check('배너에 X·ChevronRight 아이콘', banner.includes('<X ') && banner.includes('<ChevronRight'))

  const guide = readFileSync('src/components/InstallGuideSheet.tsx', 'utf8')
  check('안내 시트 Sheet 제목 홈 화면에 추가', /<Sheet[^>]*title="홈 화면에 추가"/.test(guide))
  check('안내 시트 data 속성', guide.includes('data-install-sheet') && guide.includes('data-install-platform'))
  check('안내 단계 data 속성', guide.includes('data-install-step={step.n}'))
  check('안내 탭 전환', guide.includes('INSTALL_GUIDE_TABS') && guide.includes('setPlatform(tab.id)'))
  check('안내 시트 아이콘 맵', ['share: Share', 'plus: Plus', 'check: Check', 'menu: MoreVertical', 'download: Download'].every((s) => guide.includes(s)))

  const feed = readFileSync('src/components/FeedScreen.tsx', 'utf8')
  check('FeedScreen 이 InstallBanner 를 피드 헤더 아래에 단다', feed.includes('<InstallBanner mode={clientMode} />'))
  check('v0.17 피드 헤더 안 시세 스트립이 TopBar 위 · 헤더 다음이 배너', /<header className="feed-head">\s*<TickerStrip[^>]*\/>\s*<TopBar/.test(feed) && /<\/header>\s*\{authed \? <PwaBonusBanner[^\n]*\/> : <InstallBanner mode=\{clientMode\} \/>\}/.test(feed))
  check('FeedScreen clientMode prop', feed.includes('clientMode?: ClientMode') && feed.includes("clientMode = 'web'"))

  const app = readFileSync('src/App.tsx', 'utf8')
  check('App 이 useClientMode 를 쓴다', app.includes('const clientMode = useClientMode()'))
  check('App 이 presence 에 clientMode 를 넘긴다', app.includes('usePresence({ nickname: auth.session ? feed.name : \'\', avatarUrl: avatar.photo ?? null }, clientMode)'))
  check('App 이 로그인 유저 접속 모드를 DB 에 남긴다', app.includes('void reportClientMode(clientMode)'))
  check('App 이 FeedScreen 에 clientMode 를 넘긴다', app.includes('clientMode={clientMode}'))

  const hook = readFileSync('src/hooks/useClientMode.ts', 'utf8')
  check('useClientMode 훅 — detect + subscribe', hook.includes('detectClientMode()') && hook.includes('subscribeClientMode(setMode)'))

  const presence = readFileSync('src/hooks/usePresence.ts', 'utf8')
  check('Presence 가 client_mode 를 track 한다', presence.includes('client_mode: clientMode'))
  check('Presence 게스트도 client_mode 를 track 한다', presence.includes('guest: true, client_mode: clientMode'))
  check('Presence 가 clientMode 를 읽는다', presence.includes('clientModeOf(meta)'))
  check('Presence 가 접속 모드 수를 센다', presence.includes('setModes({ pwa: pwaTabs, web: webTabs })') && presence.includes('modes }'))
  check('OnlineMember.clientMode', presence.includes('clientMode: ClientMode'))

  const online = readFileSync('src/components/OnlineUsersSheet.tsx', 'utf8')
  check('접속자 시트 요약 data 속성', online.includes('data-online-modes') && online.includes('modeLabel'))
  check('접속자 시트 행 배지', online.includes('<ClientModeBadge mode={member.clientMode} />'))

  const adminPanel = readFileSync('src/components/AdminPanel.tsx', 'utf8')
  const adminLib = readFileSync('src/lib/admin.ts', 'utf8')
  check('어드민 접속 모드 요약 행', adminPanel.includes('data-admin-modes') && adminPanel.includes('modeSummary.label'))
  check('어드민 회원 행 배지', adminPanel.includes('<ClientModeBadge mode={member.lastClientMode} />'))
  check('어드민 조회가 last_client_mode 를 읽는다', adminLib.includes('last_client_mode') && adminLib.includes('last_client_seen_at'))
  check('MemberProfile 에 lastClientMode', adminLib.includes('lastClientMode?: ClientMode | null'))
}

/* ------------------------------------------------------------ 7. SQL */

{
  const sql = readFileSync('supabase/v103_client_mode.sql', 'utf8')
  check('last_client_mode 컬럼', sql.includes('add column if not exists last_client_mode text'))
  check('last_client_seen_at 컬럼', sql.includes('add column if not exists last_client_seen_at timestamptz'))
  check("pwa/web CHECK 제약", sql.includes("last_client_mode in ('pwa', 'web')"))
  check('update_client_mode(p_mode text) RPC', /create or replace function public\.update_client_mode\(\s*p_mode text\s*\)/.test(sql))
  check('RPC security definer', sql.includes('security definer'))
  check('RPC 본인 행만 — auth.uid()', sql.includes('auth.uid()') && sql.includes('where id = v_uid'))
  check('RPC not_logged_in 처리', sql.includes("'not_logged_in'"))
  check('RPC bad_mode 처리', sql.includes("'bad_mode'"))
  check('RPC 실행 권한', sql.includes('grant execute on function public.update_client_mode(text) to anon, authenticated'))
  check('SQL 파일에 파괴적 drop table 없음', !/drop\s+table/i.test(sql))

  const schema = readFileSync('supabase/schema.sql', 'utf8')
  check('schema.sql 에 병합된 v0.10.3 절', schema.includes('-- v0.10.3 — 접속 모드(pwa / web) 기록'))
  check('schema.sql 에 update_client_mode 병합', schema.includes('create or replace function public.update_client_mode(p_mode text)'))
  check('schema.sql profiles 정의에 컬럼', /last_client_mode text check \(last_client_mode is null or last_client_mode in \('pwa', 'web'\)\)/.test(schema))
  check('schema.sql 에 last_client_seen_at', schema.includes('last_client_seen_at timestamptz'))
}

/* ------------------------------------------------------------ 8. CSS · 버전 */

{
  const css = readFileSync('src/styles/v103.css', 'utf8')
  for (const sel of ['.install-banner', '.install-banner-close', '.install-guide', '.install-tabs', '.install-step', '.cm-badge', '.online-modes']) {
    check(`CSS 선택자 ${sel}`, css.includes(sel))
  }
  check('배너 한 줄 말줄임', css.includes('text-overflow: ellipsis') && css.includes('white-space: nowrap'))
  check('배너 가로 넘침 방지', /\.install-banner\s*\{[^}]*overflow:\s*hidden/s.test(css))
  check('배지 웹앱 강조', css.includes('.cm-badge--pwa'))
  check('외부 리소스 url() 없음', !/url\(/.test(css))
  check('모션 줄이기 대응', css.includes('@media (prefers-reduced-motion: reduce)'))

  const styles = readFileSync('src/styles.css', 'utf8')
  const imports = [...styles.matchAll(/@import\s+'\.\/styles\/([^']+)';/g)].map((m) => m[1])
  eq('styles.css 마지막 import 가 v170-monochrome.css', imports[imports.length - 1], 'v170-monochrome.css')

  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.17.0', pkg.version, '0.17.0')
  check('test 스크립트에 test:v103 포함', pkg.scripts.test.includes('test:v103'))
  check('test:v103 스크립트 존재', Boolean(pkg.scripts['test:v103']))
}

if (failures > 0) {
  console.error(`\n${failures} of ${checks} checks failed`)
  process.exit(1)
}
console.log(`✓ ${checks} checks passed`)
