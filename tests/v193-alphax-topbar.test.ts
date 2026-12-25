/* Groon v0.19.3 — 📍 알파엑스 가입·UID 인증 상단 배치 + 어드민 대시보드
 *
 *  ① 피드 최상단 슬림 액션 바(AlphaXTopBar) — [가입](A97KvA 새 탭) · [UID 인증](시트) · 코드 복사
 *     상태별: 미인증/게스트 → 가입·UID 인증 / pending → `UID 인증 확인 중` / rejected → `다시 인증` /
 *     verified → 자동 숨김. 게스트 [UID 인증] → 기존 디스코드 로그인 흐름.
 *  ② 공유 저장소(useAlphaXVerification) — 지갑 AlphaXUidCard 와 피드 상단 바가 같은 상태를 본다.
 *  ③ AlphaXVerifySheet — 지갑 AlphaXUidCard(variant="sheet") 재사용.
 *  ④ 이벤트 탭 — AlphaX UID 카드를 최상단(1번)으로.
 *  ⑤ 어드민 대시보드 — 그룬 실시간 집계(profiles·uid_verifications·predictions·feed_items) +
 *     알파엑스 A97KvA 스냅샷(affiliate_snapshots · 운영자 전용 RLS · 미적용 시 `동기화 데이터 대기 중`).
 *  ⑥ i18n ko/en · CSS 무채색 · 버전 0.19.3 · docs 빌드
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AlphaXTopBar } from '../src/components/AlphaXTopBar'
import { AlphaXVerifySheet } from '../src/components/AlphaXVerifySheet'
import { AdminPanel } from '../src/components/AdminPanel'
import {
  getAlphaXVerificationSnapshot,
  publishAlphaXVerification,
  refreshAlphaXVerification,
} from '../src/hooks/useAlphaXVerification'
import {
  fmtCount,
  fmtKstDateTime,
  fmtKstShort,
  fmtUsdt,
  fmtUsdtNumber,
  parseAffiliateSnapshot,
  sortCustomers,
  volume7dTotal,
} from '../src/lib/adminDashboard'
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
    .replace(/\s+/g, ' ')
    .trim()
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function makeRow(status: 'pending' | 'verified' | 'rejected', uid = '1234567') {
  return {
    discordId: '1185166784005947432',
    exchange: 'alphax' as const,
    uid,
    status,
    nickname: '준성',
    reviewedAt: null,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  }
}

/* ------------------------------------------------------------ 1. 피드 최상단 슬림 바 (SSR) */

{
  // 게스트 — 바가 바로 보이고 가입·UID 인증·코드 복사가 모두 있다
  publishAlphaXVerification(null, null)
  setLang('ko')
  const guestHtml = renderToStaticMarkup(createElement(AlphaXTopBar, { discordId: null, onOpenAuth: () => {}, onOpenVerify: () => {} }))
  const guestText = stripTags(guestHtml)
  check('게스트 — data-alphax-topbar', guestHtml.includes('data-alphax-topbar'))
  check('게스트 — data-alphax-status="none"', guestHtml.includes('data-alphax-status="none"'))
  check('게스트 — 제목 AlphaX 가입 · UID 인증', guestText.includes('AlphaX 가입 · UID 인증'), guestText)
  check('게스트 — [가입] 버튼', guestHtml.includes('data-alphax-topbar-signup') && guestText.includes('가입'))
  check('게스트 — [UID 인증] 버튼', guestHtml.includes('data-alphax-topbar-verify') && guestText.includes('UID 인증'))
  check(
    '게스트 — 가입 링크 A97KvA 새 탭 + noopener',
    guestHtml.includes('href="https://www.alphax.com/partner/A97KvA"') &&
      guestHtml.includes('target="_blank"') &&
      guestHtml.includes('rel="noopener noreferrer"'),
  )
  check('게스트 — 추천코드 복사 버튼', guestHtml.includes('data-alphax-topbar-copy') && guestText.includes('추천코드 A97KvA · 복사'))
  check('게스트 — 이모지 없음', !/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(guestHtml))

  setLang('en')
  const enGuest = stripTags(renderToStaticMarkup(createElement(AlphaXTopBar, { discordId: null, onOpenAuth: () => {}, onOpenVerify: () => {} })))
  check('en 게스트 — Sign up · Verify UID', enGuest.includes('AlphaX sign-up') && enGuest.includes('Sign up') && enGuest.includes('Verify UID'), enGuest)
  check('en 게스트 — Code A97KvA copy', enGuest.includes('Code A97KvA · copy'), enGuest)

  // 로그인 · 미인증(none)
  setLang('ko')
  publishAlphaXVerification('1185166784005947432', null)
  const noneHtml = renderToStaticMarkup(
    createElement(AlphaXTopBar, { discordId: '1185166784005947432', onOpenAuth: () => {}, onOpenVerify: () => {} }),
  )
  check('로그인 미인증 — 상태 none · 바 표시', noneHtml.includes('data-alphax-status="none"') && stripTags(noneHtml).includes('UID 인증'))

  // pending — `UID 인증 확인 중` · UID 표시 · 확인 중 칩(다시 입력 요구 없음)
  publishAlphaXVerification('1185166784005947432', makeRow('pending', '7771234'))
  const pendingHtml = renderToStaticMarkup(
    createElement(AlphaXTopBar, { discordId: '1185166784005947432', onOpenAuth: () => {}, onOpenVerify: () => {} }),
  )
  const pendingText = stripTags(pendingHtml)
  check('pending — data-alphax-status="pending"', pendingHtml.includes('data-alphax-status="pending"'))
  check('pending — UID 인증 확인 중', pendingText.includes('UID 인증 확인 중'), pendingText)
  check('pending — UID 7771234 · 확인되면 자동 반영', pendingText.includes('UID 7771234') && pendingText.includes('확인되면 자동 반영'))
  check('pending — 확인 중 칩 · UID 인증 버튼 없음', pendingHtml.includes('data-alphax-topbar-pending') && pendingText.includes('확인 중') && !pendingHtml.includes('data-alphax-topbar-verify'))
  check('pending — 가입 링크는 유지', pendingHtml.includes('data-alphax-topbar-signup'))

  // rejected — 재확인 필요 · 다시 인증
  publishAlphaXVerification('1185166784005947432', makeRow('rejected', '7771234'))
  const rejectedHtml = renderToStaticMarkup(
    createElement(AlphaXTopBar, { discordId: '1185166784005947432', onOpenAuth: () => {}, onOpenVerify: () => {} }),
  )
  const rejectedText = stripTags(rejectedHtml)
  check('rejected — data-alphax-status="rejected"', rejectedHtml.includes('data-alphax-status="rejected"'))
  check('rejected — 재확인 필요 · 다시 인증', rejectedText.includes('재확인 필요') && rejectedHtml.includes('data-alphax-topbar-verify') && rejectedText.includes('다시 인증'), rejectedText)

  // verified — 자동 숨김
  publishAlphaXVerification('1185166784005947432', makeRow('verified', '7771234'))
  const verifiedHtml = renderToStaticMarkup(
    createElement(AlphaXTopBar, { discordId: '1185166784005947432', onOpenAuth: () => {}, onOpenVerify: () => {} }),
  )
  check('verified — 상단 바 자동 숨김(빈 렌더)', verifiedHtml === '', verifiedHtml)

  // 저장소 초기화
  publishAlphaXVerification(null, null)
  check('저장소 초기화 — snapshot discordId null', getAlphaXVerificationSnapshot().discordId === null)
}

/* ------------------------------------------------------------ 2. 공유 저장소 · 훅 */

{
  publishAlphaXVerification('u-1', makeRow('pending', '5551111'))
  const snap = getAlphaXVerificationSnapshot()
  check('publish — discordId 반영', snap.discordId === 'u-1' && snap.loaded === true)
  eq('publish — verification 상태', snap.verification?.status, 'pending')
  eq('publish — verification uid', snap.verification?.uid, '5551111')

  const hookSrc = read('src/hooks/useAlphaXVerification.ts')
  check('저장소 — useSyncExternalStore 사용', hookSrc.includes('useSyncExternalStore'))
  check('저장소 — loadMyUidVerifications · pickVerification(alphax)', hookSrc.includes('loadMyUidVerifications(') && hookSrc.includes("pickVerification(list, 'alphax')"))
  check('저장소 — 60초 주기 · focus · visibilitychange', hookSrc.includes('60_000') && hookSrc.includes("addEventListener('focus'") && hookSrc.includes("addEventListener('visibilitychange'"))
  check('저장소 — A97KvA 하드코딩 없음', !stripComments(hookSrc).includes('A97KvA'))

  const card = read('src/components/AlphaXUidCard.tsx')
  check('AlphaXUidCard — 공유 저장소 publish 연동', card.includes('publishAlphaXVerification') && card.includes("publishAlphaXVerification(discordId, found)") && card.includes('publishAlphaXVerification(discordId, applied)'))
  check('AlphaXUidCard — 기존 60초 재조회 유지', card.includes('60_000') && card.includes('visibilitychange') && card.includes("addEventListener('focus'"))
}

async function storeTests(): Promise<void> {
  publishAlphaXVerification('u-2', makeRow('verified', '9998888'))
  // Supabase 미설정 테스트 환경 — loadMyUidVerifications 가 빈 목록을 돌려주면 verified → null 로 갱신된다(loaded true).
  const after = await refreshAlphaXVerification('u-2')
  check('refresh — 비로그인/미연결 환경에서도 예외 없이 반환', after === null || typeof after === 'object')
  check('refresh — loaded=true', getAlphaXVerificationSnapshot().loaded === true)
  const cleared = await refreshAlphaXVerification(null)
  check('refresh(null) — null · discordId null', cleared === null && getAlphaXVerificationSnapshot().discordId === null)
}

/* ------------------------------------------------------------ 3. AlphaXVerifySheet */

{
  setLang('ko')
  const closed = renderToStaticMarkup(
    createElement(AlphaXVerifySheet, { open: false, session: null, onClose: () => {}, onOpenAuth: () => {} }),
  )
  check('시트 — open=false 빈 렌더', closed === '')
  const open = renderToStaticMarkup(
    createElement(AlphaXVerifySheet, { open: true, session: null, onClose: () => {}, onOpenAuth: () => {} }),
  )
  check('시트 — 지갑 AlphaXUidCard 재사용(data-alphax-card)', open.includes('data-alphax-card'))
  check('시트 — 가입 링크 · UID 입력 · 코드 복사', open.includes('data-alphax-signup') && open.includes('data-alphax-uid-input') && open.includes('data-alphax-copy'))
  check('시트 — 제목 AlphaX UID 인증', stripTags(open).includes('AlphaX UID 인증'))
  const sheetSrc = read('src/components/AlphaXVerifySheet.tsx')
  check('시트 — Sheet · AlphaXUidCard variant="sheet"', sheetSrc.includes("from './Sheet'") && sheetSrc.includes('<AlphaXUidCard variant="sheet"') && sheetSrc.includes('layer={62}'))
}

/* ------------------------------------------------------------ 4. 화면 배선 */

{
  const feed = read('src/components/FeedScreen.tsx')
  check('FeedScreen — AlphaXTopBar import/렌더', feed.includes("import { AlphaXTopBar } from './AlphaXTopBar'") && feed.includes('<AlphaXTopBar'))
  check('FeedScreen — onOpenAlphaXVerify prop', feed.includes('onOpenAlphaXVerify?: () => void') && feed.includes('onOpenVerify={() => onOpenAlphaXVerify?.()}'))
  const headerStart = feed.indexOf('<header className="feed-head">')
  const headerEnd = feed.indexOf('</header>')
  const announceAt = feed.indexOf('<AnnouncementBanner')
  const topbarAt = feed.indexOf('<AlphaXTopBar')
  const pwaAt = feed.indexOf('<PwaBonusBanner')
  check('FeedScreen — 상단 바는 피드 헤더 안 · 공지 띠 바로 아래(고정)', headerStart > 0 && announceAt > headerStart && topbarAt > announceAt && topbarAt < headerEnd && headerEnd < pwaAt)
  check('FeedScreen — discordId · onLogin(onOpenAuth) 전달', feed.includes('discordId={discordId}\n          onOpenAuth={onLogin}'))

  const app = read('src/App.tsx')
  check('App — AlphaXVerifySheet import/렌더', app.includes("import { AlphaXVerifySheet } from './components/AlphaXVerifySheet'") && app.includes('<AlphaXVerifySheet'))
  check('App — alphaXVerifyOpen 상태', app.includes('const [alphaXVerifyOpen, setAlphaXVerifyOpen] = useState(false)'))
  check('App — openAlphaXVerify: 게스트 → 로그인 유도 · 로그인 → 시트', app.includes('const openAlphaXVerify = useCallback') && app.includes('if (!auth.session) {') && app.includes('setAuthOpen(true)') && app.includes('setAlphaXVerifyOpen(true)'))
  check('App — FeedScreen 에 onOpenAlphaXVerify 전달', app.includes('onOpenAlphaXVerify={openAlphaXVerify}'))

  const events = read('src/components/EventsScreen.tsx')
  const axIdx = events.indexOf('id="alphax-uid"')
  const dropIdx = events.indexOf('id="drop-05sol"')
  check('EventsScreen — AlphaX UID 카드가 최상단(1번)', axIdx > 0 && dropIdx > 0 && axIdx < dropIdx, { axIdx, dropIdx })
  check('EventsScreen — 카드 4장 유지', ['alphax-uid', 'drop-05sol', 'pwa-5000p', 'predict-demo'].every((id) => events.includes(`id="${id}"`)))

  const wallet = read('src/components/WalletScreen.tsx')
  const heroIdx = wallet.indexOf('v170-wallet-hero')
  const cardIdx = wallet.indexOf('<AlphaXUidCard')
  const demoIdx = wallet.indexOf('data-wallet-demo-entry')
  check('WalletScreen — AlphaXUidCard 가 히어로 바로 아래(스크롤 없이 보임)·데모 앞', heroIdx > 0 && cardIdx > heroIdx && cardIdx < demoIdx)

  // 상단 바 소스 보안/문구 제약
  const barSrc = read('src/components/AlphaXTopBar.tsx')
  check('AlphaXTopBar — ALPHAX_CODE/ALPHAX_SIGNUP_URL 상수만 사용', barSrc.includes("from '../lib/alphax'") && stripComments(barSrc).includes('ALPHAX_CODE') && stripComments(barSrc).includes('ALPHAX_SIGNUP_URL') && !stripComments(barSrc).includes('A97KvA'))
  check('AlphaXTopBar — % · 페이백 문구 없음', !/페이백|캐시백|\d+\s*%|commission/i.test(barSrc))
  check('AlphaXTopBar — 이모지 없음', !/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(barSrc))
  check('AlphaXTopBar — 공유 훅 사용', barSrc.includes('useAlphaXVerification(discordId)'))
}

/* ------------------------------------------------------------ 5. 어드민 대시보드 */

{
  const lib = read('src/lib/adminDashboard.ts')
  check('대시보드 lib — profiles · uid_verifications · predictions · feed_items 집계', lib.includes("from('profiles')") && lib.includes("from('uid_verifications')") && lib.includes("from('predictions')") && lib.includes("from('feed_items')"))
  check('대시보드 lib — affiliate_snapshots 최신 1건', lib.includes("from('affiliate_snapshots')") && lib.includes("order('captured_at', { ascending: false })") && lib.includes('.limit(1)'))
  check('대시보드 lib — 표 없음(42P01/PGRST205) 조용히 missing', lib.includes("'42P01'") && lib.includes("'PGRST205'") && lib.includes('missing: true'))
  check('대시보드 lib — A97KvA 하드코딩 없음(ALPHAX_CODE 사용)', !stripComments(lib).includes('A97KvA') && lib.includes('ALPHAX_CODE'))

  // 파싱 · 계산 · 포맷
  const row = {
    id: 'snap-1',
    exchange: 'alphax',
    referral_code: 'A97KvA',
    captured_at: '2026-12-25T09:20:00+09:00',
    synced_at: '2026-12-25T09:34:00+09:00',
    total_referrals: 14,
    signups_7d: 1,
    depositors_7d: 1,
    deposit_usdt_7d: 136.52,
    traders_7d: 2,
    spot_volume_7d_usdt: 64.11,
    futures_volume_7d_usdt: 13061.82,
    commission_7d_usdt: 5.84,
    total_volume_usdt: 79000,
    total_commission_usdt: null,
    source: 'seed',
    customers: [
      { uid: '7416574', registeredAt: '2026-11-30T17:03:16+09:00', firstDepositAt: '2026-12-08T19:00:00+09:00' },
      { uid: '8107718', registeredAt: '2026-12-24T22:29:56+09:00', firstDepositAt: null },
      { uid: '7778284', registeredAt: '2026-12-14T16:04:23+09:00', firstDepositAt: '2026-12-16T15:25:00+09:00', depositUsdt: 136.52, volumeUsdt: 13061.82, note: '첫 입금' },
    ],
  }
  const snap = parseAffiliateSnapshot(row)
  check('파싱 — snapshot', Boolean(snap))
  if (snap) {
    eq('파싱 — capturedAt KST 09:20', fmtKstDateTime(snap.capturedAt), '2026-12-25 09:20')
    eq('파싱 — syncedAt KST 09:34', fmtKstDateTime(snap.syncedAt), '2026-12-25 09:34')
    eq('파싱 — totalReferrals 14', snap.totalReferrals, 14)
    eq('파싱 — 7일 지표', [snap.signups7d, snap.depositors7d, snap.depositUsdt7d, snap.traders7d], [1, 1, 136.52, 2])
    eq('파싱 — volume7dTotal', volume7dTotal(snap), 13125.93)
    eq('파싱 — 누적 값(없으면 null)', [snap.totalVolumeUsdt, snap.totalCommissionUsdt], [79000, null])
    eq('파싱 — 고객 최근 가입순(최신 8107718 먼저)', snap.customers.map((c) => c.uid), ['8107718', '7778284', '7416574'])
    eq('파싱 — 고객 첫 입금 여부', snap.customers.map((c) => c.firstDepositAt !== null), [false, true, true])
    eq('파싱 — 고객 메타', [snap.customers[1].depositUsdt, snap.customers[1].volumeUsdt, snap.customers[1].note], [136.52, 13061.82, '첫 입금'])
  }
  check('파싱 — 잘못된 행 무시', parseAffiliateSnapshot({}) === null && parseAffiliateSnapshot(null) === null)
  check('파싱 — customers 없는 행도 허용', parseAffiliateSnapshot({ id: 'x', captured_at: '2026-12-25T00:20:00Z' })?.customers.length === 0)
  eq('정렬 — 날짜 없는 고객 뒤로', sortCustomers([{ uid: 'a', registeredAt: null, firstDepositAt: null, depositUsdt: null, volumeUsdt: null, note: null }, { uid: 'b', registeredAt: 5, firstDepositAt: null, depositUsdt: null, volumeUsdt: null, note: null }]).map((c) => c.uid), ['b', 'a'])

  eq('fmtUsdt — 136.52', fmtUsdt(136.52), '136.52 USDT')
  eq('fmtUsdt — 79000', fmtUsdt(79000), '79,000 USDT')
  eq('fmtUsdt — null → —', fmtUsdt(null), '—')
  eq('fmtUsdtNumber — 13125.93', fmtUsdtNumber(13125.93), '13,125.93')
  eq('fmtUsdtNumber — null → —', fmtUsdtNumber(null), '—')
  eq('fmtCount — 1234', fmtCount(1234), '1,234')
  eq('fmtCount — null → —', fmtCount(null), '—')
  eq('fmtKstShort — KST', fmtKstShort(Date.parse('2026-12-24T13:29:56Z')), '12-24 22:29')

  // AdminPanel — 대시보드가 맨 위(공지 관리 앞)
  const admin = read('src/components/AdminPanel.tsx')
  check('AdminPanel — 대시보드 섹션', admin.includes('data-admin-dashboard') && admin.includes('data-admin-dash-live') && admin.includes('data-admin-dash-refresh'))
  check('AdminPanel — 스냅샷 · 대기 폴백', admin.includes('data-admin-dash-snapshot') && admin.includes('data-admin-dash-snapshot-missing') && admin.includes("t('dash.snapshotWaiting')"))
  check('AdminPanel — 최신 스냅샷·실시간 집계 호출', admin.includes('fetchDashboardCounts()') && admin.includes('loadLatestAffiliateSnapshot()'))
  check('AdminPanel — 마지막 동기화 표시', admin.includes('data-admin-dash-last-sync') && admin.includes("t('dash.lastSync')"))
  check('AdminPanel — 최근 가입 UID 목록(최대 14건)', admin.includes('data-admin-dash-uid=') && admin.includes('.slice(0, 14)'))
  check('AdminPanel — 대시보드가 첫 섹션(공지 관리 앞)', admin.indexOf('data-admin-dashboard') > 0 && admin.indexOf('data-admin-dashboard') < admin.indexOf('data-admin-announce-section'))
  check('AdminPanel — BloFin 대시보드 데이터 속성 재도입 없음', !admin.includes('data-admin-affiliate-section') && !admin.includes('BloFinAffiliateDashboard'))
  check('AdminPanel — i18n 키 사용', admin.includes("t('dash.title')") && admin.includes("t('dash.totalReferrals')"))

  // SSR — 운영자 패널: 대시보드 + 동기화 대기 폴백이 그려진다
  setLang('ko')
  const koHtml = renderToStaticMarkup(
    createElement(AdminPanel, { open: true, items: [], isAdmin: true, onClose: () => {}, onDeleteItem: () => {} }),
  )
  const koText = stripTags(koHtml)
  check('AdminPanel SSR(ko) — data-admin-dashboard', koHtml.includes('data-admin-dashboard'))
  check('AdminPanel SSR(ko) — 대시보드 · 그룬 실시간 · 알파엑스 스냅샷', koText.includes('대시보드') && koText.includes('그룬 실시간') && koText.includes('알파엑스 A97KvA 스냅샷'), koText.slice(0, 300))
  check('AdminPanel SSR(ko) — 미적용 폴백 `동기화 데이터 대기 중`', koHtml.includes('data-admin-dash-snapshot-missing') && koText.includes('동기화 데이터 대기 중'))
  check('AdminPanel SSR(ko) — 지표 라벨(회원·UID·활성 공지·진행 중 예측)', ['회원', 'UID 대기', 'UID 완료', 'UID 반려', '활성 공지', '진행 중 예측'].every((s) => koText.includes(s)), koText.slice(0, 500))
  check('AdminPanel SSR(ko) — 관리자 전용 안내', koText.includes('관리자 전용'))

  setLang('en')
  const enHtml = renderToStaticMarkup(
    createElement(AdminPanel, { open: true, items: [], isAdmin: true, onClose: () => {}, onDeleteItem: () => {} }),
  )
  const enText = stripTags(enHtml)
  check('AdminPanel SSR(en) — Dashboard · Waiting for sync data', enText.includes('Dashboard') && enText.includes('AlphaX A97KvA snapshot') && enText.includes('Waiting for sync data'), enText.slice(0, 300))
  check('AdminPanel SSR(en) — 라벨', ['Members', 'UID pending', 'UID verified', 'UID rejected', 'Active notices', 'Open predictions'].every((s) => enText.includes(s)))
  setLang('ko')

  // 일반 유저 화면에는 어드민 대시보드·스냅샷·커미션 숫자가 절대 없다
  const publicFiles = [
    'src/components/FeedScreen.tsx',
    'src/components/AlphaXTopBar.tsx',
    'src/components/AlphaXUidCard.tsx',
    'src/components/AlphaXVerifySheet.tsx',
    'src/components/WalletScreen.tsx',
    'src/components/EventsScreen.tsx',
    'src/components/PredictScreen.tsx',
    'src/App.tsx',
  ]
  for (const file of publicFiles) {
    const text = stripComments(read(file))
    check(`${file} — affiliate_snapshots/대시보드 참조 없음`, !text.includes('affiliate_snapshots') && !text.includes('adminDashboard') && !text.includes('fetchDashboardCounts'))
    check(`${file} — 커미션·% 문구 없음`, !/커미션|commission|페이백|캐시백|\d+\s*%/i.test(text))
  }
  const allSrc = readDirRecursive('src')
  const snapshotRefs = allSrc.filter((file) => /\.(ts|tsx)$/.test(file) && read(file).includes('affiliate_snapshots'))
  eq('affiliate_snapshots 참조는 대시보드 lib 에서만', snapshotRefs.map((f) => f.replace(/\\/g, '/')), ['src/lib/adminDashboard.ts'])
  const dashLibImporters = allSrc.filter((file) => /\.(ts|tsx)$/.test(file) && file.replace(/\\/g, '/') !== 'src/lib/adminDashboard.ts' && read(file).includes('adminDashboard'))
  eq('adminDashboard 를 쓰는 화면은 AdminPanel 뿐', dashLibImporters.map((f) => f.replace(/\\/g, '/')), ['src/components/AdminPanel.tsx'])
  const app = read('src/App.tsx')
  check('App — AdminPanel 은 운영자만 렌더', /auth\.isAdmin \? \(\s*<AdminPanel/.test(app))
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

/* ------------------------------------------------------------ 6. i18n ko/en */

{
  const koKeys = Object.keys(DICTIONARY.ko).filter((k) => k.startsWith('axbar.') || k.startsWith('dash.')).sort()
  const enKeys = Object.keys(DICTIONARY.en).filter((k) => k.startsWith('axbar.') || k.startsWith('dash.')).sort()
  check('axbar·dash 키 20+', koKeys.length >= 20, koKeys.length)
  eq('axbar·dash ko/en 키 완전 일치', koKeys, enKeys)
  for (const key of koKeys) {
    check(`${key} — ko/en 모두 존재`, Object.prototype.hasOwnProperty.call(DICTIONARY.ko, key) && Object.prototype.hasOwnProperty.call(DICTIONARY.en, key))
    check(`${key} — %·페이백 문구 없음`, !/%|페이백|캐시백/.test(DICTIONARY.ko[key] + DICTIONARY.en[key]))
  }
  eq('axbar.title ko', t('axbar.title', undefined, 'ko'), 'AlphaX 가입 · UID 인증')
  eq('axbar.titlePending ko', t('axbar.titlePending', undefined, 'ko'), 'UID 인증 확인 중')
  eq('axbar.verify ko', t('axbar.verify', undefined, 'ko'), 'UID 인증')
  eq('axbar.signup en', t('axbar.signup', undefined, 'en'), 'Sign up')
  eq('axbar.copyCode params en', t('axbar.copyCode', { code: 'A97KvA' }, 'en'), 'Code A97KvA · copy')
  eq('dash.volumeBreakdown params ko', t('dash.volumeBreakdown', { spot: '64.11', futures: '13,061.82' }, 'ko'), '현물 64.11 · 선물 13,061.82')
  eq('dash.title en', t('dash.title', undefined, 'en'), 'Dashboard')
  check('dash.affiliateTitle 은 {code} 자리표시자', t('dash.affiliateTitle', { code: 'A97KvA' }, 'ko') === '알파엑스 A97KvA 스냅샷' && DICTIONARY.ko['dash.affiliateTitle'].includes('{code}'))
}

/* ------------------------------------------------------------ 7. SQL — affiliate_snapshots */

{
  const path = 'supabase/v193_admin_dashboard.sql'
  check('supabase/v193_admin_dashboard.sql 존재', existsSync(path))
  const sql = read(path)
  check('SQL — 테이블 생성(if not exists)', /create table if not exists public\.affiliate_snapshots/i.test(sql))
  for (const col of [
    'id',
    'exchange',
    'referral_code',
    'captured_at',
    'synced_at',
    'total_referrals',
    'signups_7d',
    'depositors_7d',
    'deposit_usdt_7d',
    'traders_7d',
    'spot_volume_7d_usdt',
    'futures_volume_7d_usdt',
    'commission_7d_usdt',
    'total_volume_usdt',
    'total_commission_usdt',
    'customers',
    'source',
    'created_at',
  ]) {
    check(`SQL — 컬럼 ${col}`, new RegExp(`^\\s*${col}\\s`, 'm').test(sql))
  }
  check('SQL — RLS enabled', /alter table public\.affiliate_snapshots enable row level security/i.test(sql))
  check('SQL — SELECT 운영자만 (is_operator)', /affiliate_snapshots_admin_select[\s\S]*?using \(public\.is_operator\(\)\)/.test(sql))
  check('SQL — INSERT 운영자만', /affiliate_snapshots_admin_insert[\s\S]*?with check \(public\.is_operator\(\)\)/.test(sql))
  check('SQL — UPDATE 운영자만', /affiliate_snapshots_admin_update[\s\S]*?using \(public\.is_operator\(\)\)[\s\S]*?with check \(public\.is_operator\(\)\)/.test(sql))
  check('SQL — DELETE 운영자만', /affiliate_snapshots_admin_delete[\s\S]*?using \(public\.is_operator\(\)\)/.test(sql))
  check('SQL — anon 권한 회수 (revoke from public, anon, authenticated)', /revoke all on table public\.affiliate_snapshots from public, anon, authenticated;/i.test(sql))
  check('SQL — anon 에게 grant 없음', !/grant[^;]*\bon an table[^;]*\bto\b[^;]*\banon\b/i.test(sql) && !/grant[^;]*\bto anon\b/i.test(sql))
  check('SQL — authenticated 는 select/insert/update/delete 만', /grant select, insert, update, delete on table public\.affiliate_snapshots to authenticated;/i.test(sql))
  check('SQL — service_role 전체 권한(자동 체크 업로드)', /grant all on table public\.affiliate_snapshots to service_role;/i.test(sql))
  check('SQL — 최신순 인덱스', /affiliate_snapshots_latest_idx[\s\S]*?\(exchange, captured_at desc\)/i.test(sql))
  check('SQL — customers 배열 CHECK(200건 상한)', /jsonb_typeof\(customers\) = 'array' and jsonb_array_length\(customers\) <= 200/.test(sql))
  check('SQL — 초기 시드 2026-12-25 09:20 KST', sql.includes("'2026-12-25T09:20:00+09:00'"))
  check('SQL — 시드 값(14명·7일 1/1/136.52/2/64.11/13061.82/5.84·누적 79000)', /\b14,\s*\n\s*1,\s*\n\s*1,\s*\n\s*136\.52,\s*\n\s*2,\s*\n\s*64\.11,\s*\n\s*13061\.82,\s*\n\s*5\.84,\s*\n\s*79000,/.test(sql))
  check('SQL — 시드 UID 14건(8107718~7416574)', ['8107718', '7879322', '7878652', '7778284', '7757655', '7686433', '7619399', '7593910', '7592764', '7519816', '7483528', '7449143', '7449105', '7416574'].every((uid) => sql.includes(`"uid":"${uid}"`)))
  check('SQL — 시드 중복 방지(where not exists)', /where not exists \(/.test(sql))
  check('SQL — 시드 source seed', sql.includes("'seed'"))
  check('SQL — %·페이백 문구 없음', !/페이백|캐시백|\d+\s*%/i.test(sql))
  check('SQL — 업로드 규격 주석(PostgREST POST · service_role)', sql.includes('rest/v1/affiliate_snapshots') && sql.includes('service_role') && sql.includes('"source":"hourly_check"'))
}

/* ------------------------------------------------------------ 8. CSS · 버전 · 빌드 */

{
  const cssPath = 'src/styles/v193.css'
  check('src/styles/v193.css 존재', existsSync(cssPath))
  const css = read(cssPath)
  check('styles.css — v193 import · v170 마지막 유지', read('src/styles.css').includes("@import './styles/v193.css';") && read('src/styles.css').indexOf("v193.css") < read('src/styles.css').indexOf("v170-monochrome.css"))
  check('CSS — .axbar 컴포넌트 규칙', css.includes('.axbar {') && css.includes('.axbar-btn.is-solid') && css.includes('.axbar-btn.is-outline') && css.includes('.axbar-chip'))
  check('CSS — .admin-dash 규칙', css.includes('.admin-dash-grid {') && css.includes('.admin-dash-cell') && css.includes('.admin-dash-uid'))
  check('CSS — 무채색(파랑 #0A84FF 없음)', !/#0a84ff/i.test(css))
  check('CSS — 잉크블랙 토큰 #0d0d0d', css.includes('#0d0d0d') && css.includes('#ffffff'))

  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.3', pkg.version, '0.19.3')
  check('test 체인에 test:v193 포함', pkg.scripts.test.includes('test:v193'))
  check('test:v193 스크립트', pkg.scripts['test:v193']?.includes('tests/v193-alphax-topbar.test.ts') ?? false)
  check('index.html — groon-version 0.19.3', read('index.html').includes('<meta name="groon-version" content="0.19.3" />'))
  check('public/sw.js — 캐시 groon-v0.19.3', read('public/sw.js').includes("const CACHE = 'groon-v0.19.3'"))
  check('public/manifest.json — version 0.19.3', read('public/manifest.json').includes('"version": "0.19.3"'))

  check('docs/index.html — 0.19.3', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.19.3"'))
  check('docs/sw.js — groon-v0.19.3', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.19.3'"))
  check('docs/manifest.json — 0.19.3', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.19.3"'))
  if (existsSync('docs/assets')) {
    const assets = readdirSync('docs/assets')
    const builtJs = assets.find((name) => name.startsWith('index-') && name.endsWith('.js'))
    const js = builtJs ? read(`docs/assets/${builtJs}`) : ''
    const builtCss = assets.find((name) => name.startsWith('index-') && name.endsWith('.css'))
    const cssText = builtCss ? read(`docs/assets/${builtCss}`) : ''
    check('빌드 JS — 상단 바·대시보드·스냅샷 포함', js.includes('data-alphax-topbar') && js.includes('data-admin-dashboard') && js.includes('affiliate_snapshots') && js.includes('동기화 데이터 대기 중'))
    check('빌드 JS — AlphaXVerifySheet · 공유 저장소 포함', js.includes('data-alphax-topbar-verify') && js.includes('data-alphax-card') && js.includes('ax-sheet-body'))
    check('빌드 CSS — .axbar · .admin-dash', cssText.includes('.axbar') && cssText.includes('.admin-dash-grid'))
  } else {
    check('docs/assets 존재', false)
  }
}

storeTests()
  .then(() => {
    if (failures > 0) {
      console.error(`\nv0.19.3 alphax topbar & admin dashboard: ${failures} of ${checks} checks FAILED`)
      process.exit(1)
    }
    console.log(`v0.19.3 alphax topbar & admin dashboard: ${checks} checks passed`)
  })
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
