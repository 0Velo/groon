/* Groon v0.19.3 — 🔁 알파엑스(AlphaX) 전면 리뉴얼 회귀 가드 (v0.18.0 UI 복원 · BloFin UI 숨김)
 *
 *  ① 지갑 탭 — AlphaXUidCard 배치 · BloFin 실잔고·연결·실체결·미션 카드 없음
 *  ② 이벤트 탭 — 3번 카드 alphax-uid.webp (A97KvA) · blofin-connect.webp 제거 · 4장 유지
 *  ③ 설정·피드·올리기·타점·랭킹·어드민·데모 시트 — BloFin 진입점 0 · AlphaX 유지
 *  ④ 활성 UI에 partner.blofin.com / blofin.cloud / Anbdht / GROON 추천코드 0
 *  ⑤ 페이백·수수료 % 문구 0 · 하단 6탭 유지 · v0.18.1~3 기능 유지
 *  ⑥ 알파엑스 배너 — downloads 소스에서 만든 1200×675 WebP · docs 사본 동일
 *  ⑦ 버전 0.19.3 · docs 빌드 · 테스트 체인
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { EventsScreen } from '../src/components/EventsScreen'
import { ALPHAX_CODE, ALPHAX_SIGNUP_URL } from '../src/lib/alphax'
import { DICTIONARY, setLang } from '../src/lib/i18n'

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

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/* ------------------------------------------------------------ 1. 지갑 · 이벤트 */

{
  const wallet = read('src/components/WalletScreen.tsx')
  check('지갑 — AlphaXUidCard 배치', wallet.includes("import { AlphaXUidCard } from './AlphaXUidCard'") && wallet.includes('<AlphaXUidCard'))
  check('지갑 — BloFin 실잔고·연결·체결 UI 제거', !wallet.includes('data-bfba-card') && !wallet.includes('BloFinConnectSheet') && !wallet.includes('useBloFinLiveFills') && !wallet.includes('data-bfba-share') && !wallet.includes('blofinSnapshot'))
  check('지갑 — 거래소 미션 카드 제거', !wallet.includes('data-wallet-exchange-mission') && !wallet.includes('ExchangeMissionSheet'))

  const card = read('src/components/AlphaXUidCard.tsx')
  check('AlphaX 카드 — 가입 링크·코드 상수', card.includes('ALPHAX_SIGNUP_URL') && card.includes('ALPHAX_CODE') && card.includes('data-alphax-signup'))
  check('AlphaX 카드 — 코드 복사 버튼', card.includes('data-alphax-copy') && card.includes('navigator.clipboard') && card.includes('alphax.copy'))
  check('AlphaX 카드 — UID 입력·인증 신청', card.includes('data-alphax-uid-input') && card.includes('data-alphax-submit') && card.includes("submitUidVerification('alphax'"))
  check('AlphaX 카드 — 한 줄 안내 키', card.includes("t('alphax.hint')"))
  eq('AlphaX 카드 — 안내 문구', DICTIONARY.ko['alphax.hint'], '확인 후 자동 반영돼요 (매시 15분 갱신 기준)')

  const events = read('src/components/EventsScreen.tsx')
  check('이벤트 — AlphaX 카드', events.includes('id="alphax-uid"') && events.includes('image="./events/alphax-uid.webp"') && events.includes('ALPHAX_CODE') && events.includes("t('events.alphax.title')"))
  check('이벤트 — blofin-connect 흔적 없음', !events.includes('blofin-connect') && !/blofin/i.test(events))

  setLang('ko')
  const koHtml = renderToStaticMarkup(
    createElement(EventsScreen, { hidden: false, clientMode: 'web', authed: true, onGoWallet: () => {}, onGoPredict: () => {}, onBack: () => {} }),
  )
  const koText = stripTags(koHtml)
  check('이벤트 렌더 — alphax-uid.webp + A97KvA', koHtml.includes('src="./events/alphax-uid.webp"') && koText.includes(ALPHAX_CODE) && koText.includes('AlphaX UID 인증 안내'))
  check('이벤트 렌더 — BloFin·귀속 코드 없음', !/blofin|Anbdht|추천코드 GROON/i.test(koHtml))
  check('이벤트 렌더 — 페이백·% 문구 없음', !/페이백|캐시백|수수료|\d+\s*%/i.test(koText))
  setLang('en')
  const enHtml = renderToStaticMarkup(
    createElement(EventsScreen, { hidden: false, clientMode: 'web', authed: false, onGoWallet: () => {}, onGoPredict: () => {}, onBack: () => {} }),
  )
  const enText = stripTags(enHtml)
  check('이벤트 en 렌더 — AlphaX UID Verification', enHtml.includes('src="./events/alphax-uid.webp"') && enText.includes('AlphaX UID Verification') && enText.includes(ALPHAX_CODE) && !/blofin/i.test(enHtml))
  check('이벤트 en 렌더 — % 문구 없음', !/cashback|payback|\d+\s*%/i.test(enText))
  setLang('ko')
}

/* ------------------------------------------------------------ 2. 설정·피드·작성기·랭킹·관리자·데모 */

{
  const settings = read('src/components/SettingsScreen.tsx')
  check('설정 — BloFin/UID 진입 행 없음', !settings.includes('data-bf-entry') && !settings.includes('data-uid-entry') && !settings.includes('BloFinConnectSheet') && !settings.includes('UidVerificationSheet'))

  const feed = read('src/components/FeedScreen.tsx')
  check('피드 — BloFin 시트·미션 배너 없음', !feed.includes('<VerifiedShareSheet') && !feed.includes('<BloFinConnectSheet') && !feed.includes('<ExchangeMissionSheet') && !feed.includes('liveExchanges()'))

  const compose = read('src/components/ComposeSheet.tsx')
  check('올리기 시트 — BloFin 실체결 항목 없음', !compose.includes('onVerifiedShare') && !compose.includes('onBloFin') && compose.includes('onSignal') && compose.includes('onPoll'))

  const ranking = read('src/components/RankingSheet.tsx')
  check('랭킹 — BloFin CTA 없음', !ranking.includes('data-rank-verified-cta') && !ranking.includes('data-weekly-cta') && !ranking.includes('블로핀'))

  const admin = read('src/components/AdminPanel.tsx')
  check('어드민 — BloFin 대시보드 제거 · UID 심사 유지', !admin.includes('BloFinAffiliateDashboard') && !admin.includes('data-admin-affiliate-section') && admin.includes('data-admin-uid-section'))

  const app = read('src/App.tsx')
  check('App — BloFin OAuth 콜백 제거', !app.includes('peekBloFinOAuthCallback') && !app.includes('completeBloFinOAuth') && !app.includes('blofinOAuth'))

  const demo = read('src/components/DemoTradingSheet.tsx')
  check('데모 시트 — BloFin 데모 연결 없음', !demo.includes('data-demo-bf') && !demo.includes('connectBloFinDemo') && !demo.includes('blofin'))

  // 레거시 보존 — Edge Function·blofin* 라이브러리는 미참조 상태로 남는다
  check('레거시 보존 — blofin-sync Edge Function', existsSync('supabase/functions/blofin-sync/index.ts'))
  check('레거시 보존 — blofin-exchange lib', existsSync('src/lib/exchanges/blofin.ts'))
}

/* ------------------------------------------------------------ 3. 활성 UI 문자열 */

{
  const uiFiles = walk('src/components').concat(['src/App.tsx', 'src/lib/i18n.ts', 'src/lib/alphax.ts', 'src/lib/announcements.ts'])
  const uiText = uiFiles.map(read).join('\n')
  const active = uiFiles
    .map((file) => ({ file, text: read(file) }))
    .filter(({ file }) => !/(blofin|BloFin)/i.test(relativeSafe(file)) && !/blofin/i.test(file))

  for (const needle of ['partner.blofin.com', 'blofin.cloud', 'Anbdht']) {
    const hits = active.filter(({ text }) => text.includes(needle)).map(({ file }) => file)
    check(`활성 UI — ${needle} 0건`, hits.length === 0, hits)
  }
  check('활성 UI — 추천코드 GROON 없음', !uiText.includes('추천코드 GROON') && !uiText.includes('BLOFIN_REFERRAL_CODE'))
  check('i18n — events.blofin 키 제거 · events.alphax 유지', !Object.keys(DICTIONARY.ko).some((k) => k.startsWith('events.blofin')) && Boolean(DICTIONARY.ko['events.alphax.title']) && Boolean(DICTIONARY.en['events.alphax.title']))
  check('i18n — alphax.* % 문구 없음', !Object.entries(DICTIONARY.ko).some(([k, v]) => k.startsWith('alphax.') && /%|페이백|캐시백/.test(v)))
  check('공지 시드 — AlphaX 가입 안내', read('supabase/v192_announcements.sql').includes('알파엑스(AX) 공식 가입 안내') && read('supabase/v192_announcements.sql').includes(ALPHAX_SIGNUP_URL))
}

function relativeSafe(file: string): string {
  return file
}

/* ------------------------------------------------------------ 4. 이벤트 배너 자산 */

{
  const dir = 'public/events'
  const webps = readdirSync(dir).filter((f) => f.endsWith('.webp')).sort()
  eq('public/events — WebP 4장 (blofin-connect 제거 · alphax-uid 추가)', webps, ['alphax-uid.webp', 'drop-05sol.webp', 'predict-demo.webp', 'pwa-5000p.webp'])
  check('public/events — blofin-connect.webp 없음', !existsSync(join(dir, 'blofin-connect.webp')))
  check('docs/events — blofin-connect.webp 없음', !existsSync('docs/events/blofin-connect.webp'))

  const banner = join(dir, 'alphax-uid.webp')
  check('alphax-uid.webp 존재', existsSync(banner))
  if (existsSync(banner)) {
    const buf = readFileSync(banner)
    check('alphax-uid.webp — RIFF/WEBP 헤더', buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP')
    let width = 0
    let height = 0
    if (buf.toString('ascii', 12, 16) === 'VP8 ' && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      width = buf.readUInt16LE(26) & 0x3fff
      height = buf.readUInt16LE(28) & 0x3fff
    }
    eq('alphax-uid.webp — 1200×675', [width, height], [1200, 675])
    const kb = buf.length / 1024
    check(`alphax-uid.webp — 경량 WebP (실제 ${kb.toFixed(1)}KB)`, kb >= 8 && kb <= 160, kb)
  }
  const docsBanner = 'docs/events/alphax-uid.webp'
  check('docs/events/alphax-uid.webp — 빌드 포함 · public 사본과 동일', existsSync(docsBanner) && readFileSync(docsBanner).equals(readFileSync(banner)))
}

/* ------------------------------------------------------------ 5. 회귀 가드 */

{
  const tabbar = read('src/components/TabBar.tsx')
  eq(
    '하단 6탭 유지',
    [...tabbar.matchAll(/key:\s*'(chat|predict|chart|events|wallet|settings)'/g)].map((m) => m[1]),
    ['chat', 'predict', 'chart', 'events', 'wallet', 'settings'],
  )
  check('v0.18.1 모노 빈 화면 유지', existsSync('src/components/EmptyState.tsx') && read('src/components/EmptyState.tsx').includes('EMPTY_ICON_STROKE = 1.6'))
  check('v0.18.2 이벤트 모달 유지', existsSync('src/components/EventPromoModal.tsx') && read('src/App.tsx').includes('<EventPromoModal'))
  check('v0.17.3 알림 복귀 신호 유지', read('public/sw.js').includes('GROON_PUSH_OPEN') && read('src/hooks/feed/resume.ts').includes('GROON_PUSH_OPEN'))
  check('v0.19.3 공지 기능 유지', existsSync('src/components/AnnouncementSheet.tsx') && read('src/components/FeedScreen.tsx').includes('<AnnouncementBanner'))
  check('CSS — v170 이 styles.css 마지막 import', [...read('src/styles.css').matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1]).pop() === 'v170-monochrome.css')
}

/* ------------------------------------------------------------ 6. 버전 · 빌드 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.3', pkg.version, '0.19.3')
  check('test 체인에 test:v190 포함', pkg.scripts.test.includes('test:v190'))
  check('index.html — 0.19.3', read('index.html').includes('content="0.19.3"'))
  check('public/sw.js — groon-v0.19.3', read('public/sw.js').includes("const CACHE = 'groon-v0.19.3'"))
  check('docs/index.html — 0.19.3', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.19.3"'))
  if (existsSync('docs/assets')) {
    const assets = readdirSync('docs/assets')
    const builtJs = assets.find((name) => name.startsWith('index-') && name.endsWith('.js'))
    const js = builtJs ? read(`docs/assets/${builtJs}`) : ''
    check('빌드 JS — AlphaX 카드·코드 포함', js.includes('data-alphax-card') && js.includes(ALPHAX_CODE) && js.includes(ALPHAX_SIGNUP_URL))
    check('빌드 JS — blofin-connect / Anbdht 없음', !js.includes('blofin-connect.webp') && !js.includes('Anbdht'))
  } else {
    check('docs/assets 존재', false)
  }
}

if (failures > 0) {
  console.error(`\nv0.19.3 alphax renewal: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.3 alphax renewal: ${checks} checks passed`)
