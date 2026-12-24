/* Groon v0.18.2 — 🪪 BloFin UI 제거 · 알파엑스(AlphaX) A97KvA UID 인증 전환
 *
 *  ① 지갑 탭 — BloFin 실잔고 카드·1클릭 연결·실체결 공유·거래소 미션 카드 걷어내고
 *     AlphaX UID 인증 카드(AlphaXUidCard) 배치: ① AlphaX 가입하기(A97KvA 새 탭) · ② UID 입력 + 인증 신청
 *     상태: 확인 대기 중(pending) → 인증 완료(verified) / 재확인 필요(rejected)
 *  ② 설정·피드·올리기·타점·랭킹·어드민·데모 시트에서 BloFin 진입점 제거
 *     (blofin-* Edge Function·src/lib/exchanges/blofin*·SQL 데이터/코드는 복구용으로 보존)
 *  ③ i18n ko/en — alphax.* 번역 · 25% 등 페이백 % 문구 없음
 *  ④ Supabase v180_alphax_uid_verify.sql — exchange check('blofin','alphax') · submit RPC ·
 *     alphax_pending_uid_watch() anon 최소 신호(지문만) · resolve_uid_verification() service_role 전용
 *  ⑤ 버전: package.json 0.18.2 · index.html · sw.js groon-v0.18.2 · manifest 0.18.2 · docs/ 빌드
 */
import { existsSync, readFileSync } from 'node:fs'
import { ALPHAX_CODE, ALPHAX_CUSTOMERS_URL, ALPHAX_EXCHANGE, ALPHAX_SIGNUP_URL } from '../src/lib/alphax'
import {
  UID_EXCHANGES,
  alphaxStatusKey,
  exchangeLabelOf,
  isValidUid,
  normalizeUid,
  parseUidVerification,
  parseUidVerificationList,
  pickVerification,
  submitUidVerification,
  uidVerificationSummary,
} from '../src/lib/uidVerification'
import { DICTIONARY, t } from '../src/lib/i18n'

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

/* ------------------------------------------------------------ 1. AlphaX 상수 */

{
  eq('거래소 id', ALPHAX_EXCHANGE, 'alphax')
  eq('추천코드 A97KvA', ALPHAX_CODE, 'A97KvA')
  eq('가입 링크', ALPHAX_SIGNUP_URL, 'https://www.alphax.com/partner/A97KvA')
  eq('파트너 목록 주소', ALPHAX_CUSTOMERS_URL, 'https://www.alphax.com/en/affiliates/my-customers/list')
  const src = read('src/lib/alphax.ts')
  check('페이백 % 문구 없음 (25% 금지)', !/25\s*%|페이백/.test(src))
}

/* ------------------------------------------------------------ 2. UID 인증 모델 */

{
  eq('거래소 목록 — AlphaX 단독', UID_EXCHANGES.map((e) => [e.id, e.label]), [['alphax', 'AlphaX']])
  eq('거래소 라벨', [exchangeLabelOf('alphax'), exchangeLabelOf('blofin'), exchangeLabelOf('other')], ['AlphaX', '블로핀', '거래소'])

  eq('상태 키 — none', alphaxStatusKey(null), 'alphax.statusNone')
  eq('상태 키 — pending', alphaxStatusKey('pending'), 'alphax.statusPending')
  eq('상태 키 — verified', alphaxStatusKey('verified'), 'alphax.statusVerified')
  eq('상태 키 — rejected', alphaxStatusKey('rejected'), 'alphax.statusRejected')

  const parsed = parseUidVerification({
    discord_id: '1185166784005947432',
    exchange: 'alphax',
    uid: ' 1234567 ',
    status: 'pending',
    requested_nickname: '준성',
    updated_at: '2026-12-23T15:00:00.000Z',
  })
  check('alphax 행 파싱', Boolean(parsed))
  if (parsed) {
    eq('alphax 행 값', [parsed.discordId, parsed.exchange, parsed.uid, parsed.status, parsed.nickname], [
      '1185166784005947432',
      'alphax',
      '1234567',
      'pending',
      '준성',
    ])
  }
  const legacy = parseUidVerification({ discord_id: 'a', exchange: 'blofin', uid: '61143752015', status: 'verified' })
  eq('기존 blofin 행도 파싱(데이터 보존)', legacy?.exchange, 'blofin')
  eq('모르는 거래소 행은 무시', parseUidVerification({ discord_id: 'c', exchange: 'other', uid: '99999' }), null)

  const list = parseUidVerificationList([
    { discord_id: 'a', exchange: 'blofin', uid: '111', status: 'verified' },
    { discord_id: 'b', exchange: 'alphax', uid: '222', status: 'pending' },
    { discord_id: 'c', exchange: 'other', uid: '333', status: 'pending' },
  ])
  eq('목록 파싱 — alphax·blofin 2건', list.map((item) => item.exchange), ['blofin', 'alphax'])
  eq('거래소 선택 기본값 alphax', pickVerification(list)?.uid, '222')
  eq('거래소 선택 blofin', pickVerification(list, 'blofin')?.uid, '111')

  eq('UID 정규화', normalizeUid(' 12 34 567 '), '1234567')
  check('UID 유효 — 숫자', isValidUid('1234567'))
  check('UID 무효 — 기호', !isValidUid('12!'))
  eq('UID 요약 en 유지', uidVerificationSummary({ status: 'verified', uid: '123' }, 'en'), 'Verified · Badge applied (UID 123)')
}

/* ------------------------------------------------------------ 3. i18n ko/en */

{
  const koKeys = Object.keys(DICTIONARY.ko).filter((key) => key.startsWith('alphax.'))
  const enKeys = Object.keys(DICTIONARY.en).filter((key) => key.startsWith('alphax.'))
  check('alphax i18n 키 존재(>=14)', koKeys.length >= 14, koKeys.length)
  eq('alphax i18n ko/en 키 완전 일치', [...enKeys].sort(), [...koKeys].sort())
  for (const key of koKeys) {
    check(`alphax ${key} ko 비어 있지 않음`, DICTIONARY.ko[key].trim().length > 0)
    check(`alphax ${key} en 비어 있지 않음`, DICTIONARY.en[key].trim().length > 0)
    check(`alphax ${key} 페이백 % 문구 없음`, !/25\s*%|페이백/.test(DICTIONARY.ko[key] + DICTIONARY.en[key]))
  }
  eq('상태 라벨 ko — pending', t('alphax.statusPending', undefined, 'ko'), '확인 대기 중')
  eq('상태 라벨 ko — verified', t('alphax.statusVerified', undefined, 'ko'), '인증 완료')
  eq('상태 라벨 ko — rejected', t('alphax.statusRejected', undefined, 'ko'), '재확인 필요')
  eq('상태 라벨 en — pending', t('alphax.statusPending', undefined, 'en'), 'Pending review')
  eq('상태 라벨 en — verified', t('alphax.statusVerified', undefined, 'en'), 'Verified')
  eq('상태 라벨 en — rejected', t('alphax.statusRejected', undefined, 'en'), 'Recheck needed')
  eq('안내 한 줄 ko', t('alphax.hint', undefined, 'ko'), '확인 후 자동 반영돼요 (매시 15분 갱신 기준)')
  check('안내 한 줄 en — :15 갱신', t('alphax.hint', undefined, 'en').includes(':15'))
  eq('가입 버튼 ko — ① AlphaX 가입하기', t('alphax.signup', undefined, 'ko'), '① AlphaX 가입하기')
  eq('UID 라벨 ko — ② 내 AlphaX UID 입력', t('alphax.uidLabel', undefined, 'ko'), '② 내 AlphaX UID 입력')
  eq('신청 버튼 ko', t('alphax.apply', undefined, 'ko'), '인증 신청')
  check('영어에도 ① / ②·AlphaX 가입 문구', t('alphax.signup', undefined, 'en').includes('AlphaX') && t('alphax.uidLabel', undefined, 'en').includes('AlphaX UID'))
}

/* ------------------------------------------------------------ 4. AlphaX UID 카드 */

{
  const card = read('src/components/AlphaXUidCard.tsx')
  check('카드 — 가입 링크 A97KvA 새 탭', card.includes('ALPHAX_SIGNUP_URL') && card.includes('target="_blank"') && card.includes('rel="noopener noreferrer"'))
  check('카드 — ① 가입 버튼', card.includes("t('alphax.signup')") && card.includes('data-alphax-signup'))
  check('카드 — ② UID 입력 + 인증 신청 버튼', card.includes("t('alphax.uidLabel')") && card.includes('data-alphax-uid-input') && card.includes('data-alphax-submit') && card.includes("t('alphax.apply')"))
  check('카드 — 안내 한 줄', card.includes("t('alphax.hint')") && card.includes('data-alphax-hint'))
  check('카드 — 상태 칩 · 요약', card.includes('data-alphax-status') && card.includes('data-alphax-status-chip') && card.includes('data-alphax-status-line') && card.includes('alphaxStatusKey'))
  check('카드 — submitUidVerification(alphax)', card.includes("submitUidVerification('alphax'") && card.includes('loadMyUidVerifications(') && card.includes("pickVerification(list, 'alphax')"))
  check('카드 — 60초 재조회 · 복귀 재조회', card.includes('60_000') && card.includes('visibilitychange') && card.includes("addEventListener('focus'"))
  check('카드 — 인증 완료 시 입력·버튼 잠금', card.includes('disabled={verified') && card.includes("t('alphax.verifiedButton')"))
  check('카드 — 25%·페이백 문구 없음', !/25\s*%|페이백/.test(card))
  check('카드 — i18n 사용', card.includes('useI18n()'))
  const uidLib = read('src/lib/uidVerification.ts')
  check('uidVerification — alphax 허용', uidLib.includes("'blofin' | 'alphax'") && uidLib.includes('alphaxStatusKey'))
  check('uidVerification — 25%·페이백 문구 없음', !/25\s*%|페이백/.test(uidLib))
}

/* ------------------------------------------------------------ 5. BloFin UI 제거 */

{
  const wallet = read('src/components/WalletScreen.tsx')
  check('지갑 — AlphaX UID 카드 배치', wallet.includes("import { AlphaXUidCard } from './AlphaXUidCard'") && wallet.includes('<AlphaXUidCard'))
  check('지갑 — BloFin 실잔고 카드 제거', !wallet.includes('data-bfba-card') && !wallet.includes('data-bfba-connect') && !wallet.includes("t('wallet.blofinKicker')") && !wallet.includes('bloFinPollIntervalMs'))
  check('지갑 — BloFin 1클릭 연결·연동 시트 제거', !wallet.includes('BloFinConnectSheet') && !wallet.includes('syncBloFinAccount') && !wallet.includes('UidVerificationSheet'))
  check('지갑 — 실체결 공유·방금 체결·거래소 미션 카드 제거', !wallet.includes('shareVerifiedTrade') && !wallet.includes('data-live-fill-card') && !wallet.includes('ExchangeMissionSheet') && !wallet.includes('useBloFinLiveFills'))
  check('지갑 — 무료 데모 연습장·히어로·미션 유지', wallet.includes('data-wallet-demo-entry') && wallet.includes('v170-wallet-hero') && wallet.includes('v170-today-mission') && wallet.includes("t('wallet.todayMission')"))

  const settings = read('src/components/SettingsScreen.tsx')
  check('설정 — BloFin API 연동·UID 인증 행 제거', !settings.includes('data-bf-entry') && !settings.includes('data-uid-entry') && !settings.includes('BloFinConnectSheet') && !settings.includes('UidVerificationSheet'))
  check('설정 — 프라이버시 숨기기·차트 기본 모드·언어 토글 유지', settings.includes("t('set.hideTrades')") && settings.includes('data-chart-default-mode') && settings.includes('data-lang-option="ko"'))

  const feed = read('src/components/FeedScreen.tsx')
  check('피드 — BloFin 연동·실체결·미션 배너 제거', !feed.includes('BloFinConnectSheet') && !feed.includes('VerifiedShareSheet') && !feed.includes('ExchangeMissionSheet') && !feed.includes('liveExchanges()'))
  check('피드 — 실체결 필터·투표 명단 유지', feed.includes("filter === 'verified'") && feed.includes('voters='))

  const compose = read('src/components/ComposeSheet.tsx')
  check('올리기 시트 — BloFin 실체결 항목 제거 · 타점/투표/사진 유지', !compose.includes('onBloFin') && !compose.includes('onVerifiedShare') && compose.includes('onSignal') && compose.includes('onPoll') && compose.includes('onAttach'))

  const signal = read('src/components/SignalSheet.tsx')
  check('타점 시트 — BloFin 연동 배너 제거', !signal.includes('BloFinConnectSheet') && !signal.includes('bf-signal-entry') && !signal.includes('실체결 · BloFin'))

  const ranking = read('src/components/RankingSheet.tsx')
  check('랭킹 — 블로핀 문구·CTA 제거', !ranking.includes('블로핀') && !ranking.includes('onOpenBloFin') && !ranking.includes('data-rank-verified-cta') && !ranking.includes('data-weekly-cta'))
  check('랭킹 — 실체결 탭·주간 수익왕 유지', ranking.includes('buildVerifiedRanking') && ranking.includes('buildWeeklyKings') && ranking.includes('data-weekly-empty'))

  const admin = read('src/components/AdminPanel.tsx')
  check('어드민 — BloFin 실적 대시보드 제거 · UID 대기 목록 유지', !admin.includes('BloFinAffiliateDashboard') && admin.includes('data-admin-uid-section') && admin.includes('reviewUidVerification'))

  const demo = read('src/components/DemoTradingSheet.tsx')
  check('데모 시트 — BloFin 데모 모드 제거', !/blofin/i.test(demo) && !demo.includes('data-demo-bf') && !demo.includes('connectBloFinDemo') && !demo.includes('type="password"'))
  check('데모 시트 — 무료 10,000 USDT 연습장 유지', demo.includes('data-demo-hero') && demo.includes('data-demo-long') && demo.includes('data-demo-short') && demo.includes('data-demo-reset'))

  const app = read('src/App.tsx')
  check('App — BloFin OAuth 콜백·liveActive 제거', !app.includes('bloFinOAuth') && !app.includes('bloFinOAuthCallback') && !app.includes('liveActive'))
  check('App — AlphaX 카드를 품은 지갑 화면 유지', app.includes('<WalletScreen') && app.includes('onOpenDemo={() => { setDemoInitialSide(null); setDemoOpen(true) }}'))

  // 소스 전체에서 유저 화면 컴포넌트에 남은 BloFin 안내 문구 0 (레거시 시트 파일은 복구용 보존)
  const liveComponents = ['src/components/WalletScreen.tsx', 'src/components/SettingsScreen.tsx', 'src/components/FeedScreen.tsx', 'src/components/ComposeSheet.tsx', 'src/components/SignalSheet.tsx', 'src/components/RankingSheet.tsx', 'src/components/DemoTradingSheet.tsx', 'src/App.tsx']
  for (const file of liveComponents) {
    const text = read(file)
    check(`${file} — BloFin 노출 문구 없음`, !/BloFin|블로핀/.test(text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')))
  }
}

/* ------------------------------------------------------------ 6. BloFin 백엔드·복구 자산 보존 */

{
  for (const fn of ['blofin-sync', 'blofin-oauth', 'blofin-affiliate', 'blofin-demo']) {
    check(`Edge Function 보존 — ${fn}`, existsSync(`supabase/functions/${fn}/index.ts`))
  }
  for (const lib of ['blofin.ts', 'blofinAffiliate.ts', 'blofinConnection.ts', 'blofinDemoApi.ts', 'blofinGuide.ts', 'blofinOAuth.ts']) {
    check(`라이브러리 보존 — ${lib}`, existsSync(`src/lib/exchanges/${lib}`))
  }
  for (const sql of ['v101_blofin_exchange.sql', 'v104_blofin_balance.sql', 'v110_uid_verification.sql', 'v120_blofin_oauth_affiliate.sql', 'v140_blofin_api.sql']) {
    check(`SQL 보존 — ${sql}`, existsSync(`supabase/${sql}`))
  }
  for (const comp of ['BloFinConnectSheet.tsx', 'BloFinAffiliateDashboard.tsx', 'VerifiedShareSheet.tsx', 'ExchangeMissionSheet.tsx', 'UidVerificationSheet.tsx']) {
    check(`레거시 컴포넌트 보존(진입점만 제거) — ${comp}`, existsSync(`src/components/${comp}`))
  }
}

/* ------------------------------------------------------------ 7. v0.17.x 기능 유지 */

{
  check('v0.17.3 알림 복귀 재조회 유지', existsSync('src/hooks/feed/resume.ts') && read('public/sw.js').includes('GROON_PUSH_OPEN'))
  check('v0.17.3 관리자 투표 명단 유지', read('src/components/PollCard.tsx').includes('poll-voters') || read('src/components/PollCard.tsx').includes('voters'))
  check('v0.17.2 등락률 배지 유지', read('src/components/EasyChartView.tsx').includes("cn('easy-change-badge'"))
  check('v0.17.1 프사 컬러 유지', !/\.avatar--photo\s*\{[^}]*grayscale/.test(read('src/styles/v170-monochrome.css')))
  check('v0.16.7 i18n 유지', read('src/lib/i18n.ts').includes('useI18n') && read('src/lib/i18n.ts').includes("LANG_KEY = 'tcapp.lang.v1'"))
  check('v0.16.6 쉬운/프로 차트 유지', read('src/lib/chartMode.ts').includes('readChartMode') && read('src/components/ChartScreen.tsx').includes('data-chart-mode-row'))
  check('v0.16.5 PWA 5,000P 유지', read('src/lib/pwaBonus.ts').includes('PWA_BONUS_POINTS = 5000'))
  check('v0.16.4 닉네임 32자 유지', read('src/lib/auth.ts').includes('NICKNAME_MAX'))
}

/* ------------------------------------------------------------ 8. SQL 마이그레이션·스키마 */

{
  const sql = read('supabase/v180_alphax_uid_verify.sql')
  const schema = read('supabase/schema.sql')
  check('SQL — exchange 제약 alphax 허용', sql.includes("check (exchange in ('blofin', 'alphax'))") && sql.includes('drop constraint if exists uid_verifications_exchange_check'))
  check('SQL — submit_uid_verification alphax 허용', sql.includes("v_exchange not in ('blofin', 'alphax')") && sql.includes('create or replace function public.submit_uid_verification'))
  const watchFn = sql.slice(sql.indexOf('function public.alphax_pending_uid_watch()'), sql.indexOf('function public.resolve_uid_verification('))
  check('SQL — alphax_pending_uid_watch() 지문만 반환 (UID·디스코드 ID 비노출)', watchFn.includes("'fp', md5(") && watchFn.includes("'updatedAt', updated_at") && !watchFn.includes('discord_id,') && !watchFn.includes("'uid'") && !watchFn.includes('nickname'))
  check('SQL — watch RPC anon 허용 · security definer', sql.includes('grant execute on function public.alphax_pending_uid_watch() to anon, authenticated') && /function public\.alphax_pending_uid_watch\(\)[\s\S]*?security definer/.test(sql))
  check('SQL — watch RPC 는 alphax pending 만', sql.includes("where exchange = 'alphax'") && sql.includes("and status = 'pending'"))
  check('SQL — resolve_uid_verification service_role 전용', sql.includes('create or replace function public.resolve_uid_verification(') && sql.includes('revoke all on function public.resolve_uid_verification(text, text, text) from public, anon, authenticated') && sql.includes('grant execute on function public.resolve_uid_verification(text, text, text) to service_role'))
  check('schema.sql — v0.18.0 병합', schema.includes('v0.18.0 — 알파엑스(AlphaX) A97KvA UID 인증') && schema.includes('alphax_pending_uid_watch'))
  check('SQL — 25% 문구 없음', !/25\s*%|페이백/.test(sql))
}

/* ------------------------------------------------------------ 9. CSS */

{
  const css = read('src/styles/v170-monochrome.css')
  check('CSS — v0.18.0 AlphaX 카드 블록', css.includes('v0.18.0') && css.includes('.ax-card {') && css.includes('.ax-signup {') && css.includes('.ax-input-row {'))
  check('CSS — 상태 칩 모노톤(verified 잉크 반전)', /\.ax-chip\.is-verified\s*\{[^}]*background:\s*#0d0d0d;[^}]*color:\s*#ffffff;/.test(css))
  check('CSS — 가로 넘침 가드', /\.ax-card\s*\{[^}]*max-width:\s*100%;[^}]*overflow-x:\s*clip;/.test(css) && /\.ax-input\s*\{[^}]*min-width:\s*0;/.test(css))
  check('CSS — 기존 v170 토큰 유지', css.includes('--bg: #ffffff;') && css.includes('--text: #0d0d0d;') && css.includes('--hairline: #eaeaea;'))
}

/* ------------------------------------------------------------ 10. 버전 · 배포 산출물 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.18.2', pkg.version, '0.18.2')
  check('test 스크립트에 test:v180 포함', pkg.scripts.test.includes('test:v180'))
  check('test:v180 스크립트 등록', pkg.scripts['test:v180']?.includes('tests/v180-alphax.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.18.2', read('public/sw.js').includes("const CACHE = 'groon-v0.18.2'"))
  check('index.html — groon-version 0.18.2', read('index.html').includes('<meta name="groon-version" content="0.18.2" />'))
  check('public/manifest.json — version 0.18.2', read('public/manifest.json').includes('"version": "0.18.2"'))
  check('docs/sw.js — 캐시 groon-v0.18.2', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.18.2'"))
  check('docs/index.html — groon-version 0.18.2', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.18.2"'))
  check('docs/manifest.json — version 0.18.2', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.18.2"'))
}

/* ------------------------------------------------------------ 11. submitUidVerification 로컬 검증 */

async function submitTests(): Promise<void> {
  const bad = await submitUidVerification('alphax', '!')
  eq('submit — 형식 오류는 네트워크 없이 bad_uid', bad, { ok: false, error: 'bad_uid' })
}

submitTests()
  .then(() => {
    if (failures > 0) {
      console.error(`\nv0.18.2 alphax: ${failures} of ${checks} checks FAILED`)
      process.exit(1)
    }
    console.log(`v0.18.2 alphax: ${checks} checks passed`)
  })
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
