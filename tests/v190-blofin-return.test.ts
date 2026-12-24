/* Groon v0.19.0 — 🔄 BloFin 전면 복귀 배포 (AlphaX UI 제거 · 추천코드 Anbdht)
 *
 *  ① 추천코드 단일 출처 — `Anbdht` · https://www.blofin.cloud/register?referral_code=Anbdht
 *  ② 지갑 탭 — BloFin 실잔고 연동 카드 · 연동 버튼 · 추천코드 복사 · 가입 링크 · 실체결 공유 · 거래소 미션
 *  ③ 이벤트 탭 — 3번 카드 BloFin 가입·연동 안내(`./events/blofin-connect.webp` · Anbdht · 탭→지갑)
 *  ④ 설정·피드·올리기·타점·랭킹·어드민·데모·App — v0.18.0 에서 숨긴 BloFin 연동·실체결 배지·실적 대시보드 복원
 *  ⑤ 회귀 없음 — 6탭 · v0.18.1 모노 빈 화면/프사 컬러 · v0.17.3 알림 복귀 · v0.17.2 슬림 배지 · v0.16.7 i18n · v0.16.5 PWA
 *  ⑥ 버전 0.19.0 · docs/ 빌드 · 테스트 체인 등록
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BLOFIN_REFERRAL_CODE, BLOFIN_REFERRAL_URL } from '../src/lib/exchanges/blofinReferral'
import { DICTIONARY, setLang, t } from '../src/lib/i18n'
import { EventsScreen } from '../src/components/EventsScreen'
import { UID_EXCHANGES } from '../src/lib/uidVerification'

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
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

const css = read('src/styles/v170-monochrome.css')

/* ------------------------------------------------------------ 1. 추천코드 단일 출처 */

{
  eq('추천코드 Anbdht', BLOFIN_REFERRAL_CODE, 'Anbdht')
  eq('가입 링크 blofin.cloud', BLOFIN_REFERRAL_URL, 'https://www.blofin.cloud/register?referral_code=Anbdht')
  const src = read('src/lib/exchanges/blofinReferral.ts')
  check('페이백 % 문구 없음', !/25\s*%|페이백\s*\d|70\s*%/.test(src))
  const all = walk('src').filter((f) => /\.(ts|tsx)$/.test(f)).map(read).join('\n')
  const linkHits = all.match(/blofin\.cloud\/register\?referral_code=[A-Za-z0-9_-]+/g) ?? []
  check('앱 내 BloFin 가입 링크 전부 Anbdht', linkHits.length > 0 && linkHits.every((link) => link.endsWith('referral_code=Anbdht')), linkHits)
  for (const file of [
    'src/components/WalletScreen.tsx',
    'src/components/EventsScreen.tsx',
    'src/components/BloFinConnectSheet.tsx',
  ]) {
    check(`${file} — BLOFIN_REFERRAL 상수 사용`, read(file).includes('blofinReferral'))
  }
}

/* ------------------------------------------------------------ 2. 지갑 탭 BloFin 복귀 */

{
  const wallet = read('src/components/WalletScreen.tsx')
  check('지갑 — BloFin 실잔고 카드', wallet.includes('data-bfba-card') && wallet.includes("t('wallet.blofinKicker')"))
  check('지갑 — 연동 상태 조회·동기화', wallet.includes('loadExchangeConnections') && wallet.includes('syncBloFinAccount') && wallet.includes('bloFinPollIntervalMs'))
  check('지갑 — 연동 버튼 · 연동 시트', wallet.includes('data-bfba-connect') && wallet.includes('<BloFinConnectSheet'))
  check('지갑 — 추천코드 Anbdht · 복사 버튼', wallet.includes('data-bfba-ref') && wallet.includes('data-bfba-ref-code') && wallet.includes('BLOFIN_REFERRAL_CODE') && wallet.includes('data-bfba-ref-copy'))
  check('지갑 — 가입 버튼(새 탭 · blofin.cloud)', wallet.includes('data-bfba-signup') && wallet.includes('href={BLOFIN_REFERRAL_URL}') && wallet.includes('target="_blank"') && wallet.includes('rel="noopener noreferrer"'))
  check('지갑 — 실체결 공유 · 방금 체결 카드', wallet.includes('shareVerifiedTrade') && wallet.includes('data-live-fill-card') && wallet.includes('useBloFinLiveFills('))
  check('지갑 — 거래소 UID 인증 카드 · 거래소 미션 카드', wallet.includes('data-wallet-uid-entry') && wallet.includes('<UidVerificationSheet') && wallet.includes('data-wallet-exchange-mission') && wallet.includes('<ExchangeMissionSheet'))
  check('지갑 — 무료 데모 연습장 · 포인트 히어로 · 미션 유지', wallet.includes('data-wallet-demo-entry') && wallet.includes('v170-wallet-hero') && wallet.includes('v170-today-mission') && wallet.includes("t('wallet.todayMission')"))
  check('지갑 — v0.18.1 모노 빈 화면 유지', wallet.includes("import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'") && wallet.includes('data-wallet-history-empty'))
  check('지갑 — AlphaX 흔적 없음', !/AlphaX|AlphaXUidCard|A97KvA/.test(wallet))
}

/* ------------------------------------------------------------ 3. 이벤트 탭 BloFin 카드 */

{
  const src = read('src/components/EventsScreen.tsx')
  check('이벤트 — 3번 카드 id blofin-connect', src.includes('id="blofin-connect"') && src.includes('./events/blofin-connect.webp'))
  check('이벤트 — 카드 탭하면 지갑으로 이동', src.includes('id="blofin-connect"') && /id="blofin-connect"[\s\S]*?onAction=\{onGoWallet\}/.test(src))
  check('이벤트 — 추천코드 상수 사용', src.includes('BLOFIN_REFERRAL_CODE'))
  check('이벤트 — AlphaX 없음', !/AlphaX|ALPHAX_CODE|alphax-uid/.test(src))

  const banner = 'public/events/blofin-connect.webp'
  check('public/events/blofin-connect.webp 존재', existsSync(banner))
  if (existsSync(banner)) {
    const buf = readFileSync(banner)
    check('blofin-connect.webp — RIFF/WEBP 헤더', buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP')
    let width = 0
    let height = 0
    if (buf.toString('ascii', 12, 16) === 'VP8 ' && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      width = buf.readUInt16LE(26) & 0x3fff
      height = buf.readUInt16LE(28) & 0x3fff
    }
    eq('blofin-connect.webp — 1200×675', [width, height], [1200, 675])
    const kb = buf.length / 1024
    check(`blofin-connect.webp — 경량 WebP (실제 ${kb.toFixed(1)}KB)`, kb >= 10 && kb <= 120, kb)
  }
  check('public/events — webp 정확히 4장', readdirSync('public/events').filter((f) => f.endsWith('.webp')).length === 4)
  check('alphax-uid.webp 없음', !existsSync('public/events/alphax-uid.webp'))

  setLang('ko')
  const koHtml = renderToStaticMarkup(
    createElement(EventsScreen, {
      hidden: false,
      clientMode: 'web',
      authed: true,
      onGoWallet: () => {},
      onGoPredict: () => {},
      onBack: () => {},
    }),
  )
  const koText = stripTags(koHtml)
  check('렌더 — 카드 4장', (koHtml.match(/data-event-card="/g) ?? []).length === 4)
  check('렌더 — Blofin 카드 이미지 · Anbdht 문구', koHtml.includes('src="./events/blofin-connect.webp"') && koText.includes('추천코드 Anbdht'))
  check('렌더 — 잘못된 AlphaX 배너 없음', !/alphax|A97KvA/i.test(koHtml))
  check('렌더 — BloFin CTA [지갑에서 연동]', koHtml.includes('data-event-card-cta="blofin-connect"') && koText.includes('지갑에서 연동'))
  check('렌더 — 페이백·% 문구 없음', !/페이백|25\s*%|\d+\s*%/.test(koText))

  setLang('en')
  const enHtml = renderToStaticMarkup(
    createElement(EventsScreen, {
      hidden: false,
      clientMode: 'web',
      authed: false,
      onGoWallet: () => {},
      onGoPredict: () => {},
      onBack: () => {},
    }),
  )
  const enText = stripTags(enHtml)
  check('렌더 en — BloFin 카드', enText.includes('BloFin Sign-up') && enText.includes('Anbdht') && enText.includes('Connect in wallet'))
  setLang('ko')
}

/* ------------------------------------------------------------ 4. 각 화면 BloFin 복원 */

{
  const settings = read('src/components/SettingsScreen.tsx')
  check('설정 — BloFin API 연동 행', settings.includes('data-bf-entry') && settings.includes('<BloFinConnectSheet'))
  check('설정 — 거래소 UID 인증 행', settings.includes('data-uid-entry') && settings.includes('<UidVerificationSheet'))
  check('설정 — v0.18.1 게스트 모노 아바타 유지', settings.includes('data-account-avatar-guest') && !settings.includes("from '../assets/icons/user.png'"))

  const feed = read('src/components/FeedScreen.tsx')
  check('피드 — BloFin 연동 · 실체결 · 미션 배너 복원', feed.includes('<BloFinConnectSheet') && feed.includes('<VerifiedShareSheet') && feed.includes('<ExchangeMissionSheet') && feed.includes('liveExchanges()'))
  check('피드 — 랭킹 BloFin CTA 연결', feed.includes('onOpenBloFin={() => { closeRanking(); setBlofinOpen(true) }}'))
  check('피드 — v0.18.1 모노 빈 화면 유지', feed.includes("import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'") && feed.includes('data-feed-empty'))

  const compose = read('src/components/ComposeSheet.tsx')
  check('올리기 — BloFin 실체결 · API 연동 항목 복원', compose.includes('onVerifiedShare') && compose.includes('onBloFin') && compose.includes('data-compose-verified'))
  check('올리기 — 타점/투표/사진 유지', compose.includes('onSignal') && compose.includes('onPoll') && compose.includes('onAttach'))

  const signal = read('src/components/SignalSheet.tsx')
  check('타점 시트 — BloFin 연동 배너 복원', signal.includes('<BloFinConnectSheet') && signal.includes('bf-signal-entry') && signal.includes("t('sigsheet.blofin')"))

  const ranking = read('src/components/RankingSheet.tsx')
  check('랭킹 — BloFin CTA 복원', ranking.includes('onOpenBloFin') && ranking.includes('data-rank-verified-cta') && ranking.includes('data-weekly-cta'))
  check('랭킹 — 빈 상태 EmptyState 3종 유지', (ranking.match(/<EmptyState/g) ?? []).length === 3)

  const admin = read('src/components/AdminPanel.tsx')
  check('어드민 — BloFin 실적 대시보드 복원', admin.includes('BloFinAffiliateDashboard') && admin.includes('data-admin-affiliate-section') && admin.includes('isAdmin = false'))
  check('어드민 — UID 대기 목록 유지', admin.includes('data-admin-uid-section') && admin.includes('reviewUidVerification'))

  const demo = read('src/components/DemoTradingSheet.tsx')
  check('데모 — BloFin 데모 계정 모드 복원', demo.includes('data-demo-bf') && demo.includes('connectBloFinDemo') && demo.includes("t('demo.modeBlofin')"))
  check('데모 — 무료 가상 연습장 유지', demo.includes('data-demo-sheet') && demo.includes('data-demo-hero') && demo.includes('data-demo-long'))
  check('데모 — v0.18.1 모노 EmptyState 유지', demo.includes("import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'") && demo.includes('data-demo-pos-empty'))

  const app = read('src/App.tsx')
  check('App — BloFin OAuth 콜백 복원', app.includes('peekBloFinOAuthCallback') && app.includes('completeBloFinOAuth'))
  check('App — 지갑에 onFeedReload · isMember · liveActive 전달', app.includes('onFeedReload={feed.reload}') && app.includes('isMember={isMember}') && app.includes('liveActive={tab === \'wallet\' || tab === \'chat\'}'))
  check('App — 타점·데모 시트 authed/onRequireLogin 전달', (app.match(/authed=\{!!auth\.session\}/g) ?? []).length >= 2)
  check('App — 6탭 이벤트 화면 유지', app.includes('<EventsScreen') && app.includes('tab === \'events\''))

  const connect = read('src/components/BloFinConnectSheet.tsx')
  check('연동 시트 — 추천코드 Anbdht · 가입 링크', connect.includes('data-bf-referral') && connect.includes('BLOFIN_REFERRAL_CODE') && connect.includes('href={BLOFIN_REFERRAL_URL}'))
  check('연동 시트 — OAuth 1클릭 슬롯 유지', connect.includes('data-bf-oauth') && connect.includes('startBloFinOAuth'))
  check('연동 시트 — Read-Only 안내 유지', connect.includes('BLOFIN_READ_ONLY_NOTICE') && connect.includes('data-bf-guide'))

  eq('UID 인증 거래소 — BloFin 단독', UID_EXCHANGES.map((e) => e.id), ['blofin'])
}

/* ------------------------------------------------------------ 5. i18n */

{
  const koKeys = Object.keys(DICTIONARY.ko)
  const enKeys = Object.keys(DICTIONARY.en)
  check('alphax.* 키 제거', ![...koKeys, ...enKeys].some((key) => key.startsWith('alphax.')))
  eq('i18n ko/en 키 완전 대칭', [...enKeys].sort(), [...koKeys].sort())
  for (const key of [
    'wallet.blofinRefLabel', 'wallet.blofinCopy', 'wallet.blofinCopied', 'wallet.blofinRefCopied',
    'wallet.blofinCopyFail', 'wallet.blofinSignup',
    'events.blofin.title', 'events.blofin.desc', 'events.blofin.cta',
  ]) {
    check(`i18n ${key} ko/en`, Boolean(DICTIONARY.ko[key]?.trim()) && Boolean(DICTIONARY.en[key]?.trim()))
  }
  setLang('ko')
  eq('verified 빈 힌트 — BloFin 안내 복원', t('feed.emptyHint.verified'), '지갑 탭에서 블로핀을 연동하고 실제 포지션·체결을 1탭으로 공유해보세요')
  eq('이벤트 3번 카드 문구 ko', t('events.blofin.desc', { code: BLOFIN_REFERRAL_CODE }), '추천코드 Anbdht · 가입하고 API를 연동하면 실잔고·실체결을 한눈에')
  check('이벤트 3번 카드 문구 en', t('events.blofin.desc', { code: BLOFIN_REFERRAL_CODE }, 'en').includes('Anbdht'))
  check('추천코드 토스트 문구', t('wallet.blofinRefCopied', { code: BLOFIN_REFERRAL_CODE }).includes('Anbdht'))
  setLang('ko')
}

/* ------------------------------------------------------------ 6. CSS · 회귀 없음 */

{
  for (const sel of ['.bfb-card', '.bfb-ref', '.bfb-ref-copy', '.bfb-signup-btn', '.bf-ref', '.bf-ref-link', '.uid-entry-card', '.ex-mission-card']) {
    check(`CSS — ${sel}`, css.includes(sel))
  }
  check('CSS — AlphaX(.ax-) 블록 제거', !css.includes('.ax-card') && !css.includes('.ax-signup'))
  check('CSS — v0.17.1 가로 넘침 수정 유지', css.includes('overflow-x: clip'))
  check('CSS — v0.18.1 .avatar--photo 컬러 유지', /\.avatar--photo\s*\{[^}]*filter:\s*none;/.test(css))
  check('CSS — v170 이 styles.css 마지막 import', [...read('src/styles.css').matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1]).pop() === 'v170-monochrome.css')
  check('AlphaX 소스 문자열 0 — 알파엑스 잔재 없음', !walk('src').some((file) => /\.(ts|tsx|css)$/.test(file) && /alphax|A97KvA/i.test(read(file))))
}

/* ------------------------------------------------------------ 7. 버전 · 빌드 · 테스트 체인 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.0', pkg.version, '0.19.0')
  check('test 체인에 test:v190 포함', pkg.scripts.test.includes('test:v190'))
  check('test:v190 스크립트', pkg.scripts['test:v190']?.includes('tests/v190-blofin-return.test.ts') ?? false)
  check('index.html — groon-version 0.19.0', read('index.html').includes('<meta name="groon-version" content="0.19.0" />'))
  check('public/sw.js — 캐시 groon-v0.19.0', read('public/sw.js').includes("const CACHE = 'groon-v0.19.0'"))
  check('public/manifest.json — version 0.19.0', read('public/manifest.json').includes('"version": "0.19.0"'))
  check('docs/index.html — 0.19.0', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.19.0"'))
  check('docs/sw.js — groon-v0.19.0', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.19.0'"))
  check('docs/events/blofin-connect.webp — 빌드 포함', existsSync('docs/events/blofin-connect.webp') && readFileSync('docs/events/blofin-connect.webp').length > 10_000)
  check('docs/events/alphax-uid.webp — 빌드에서 제거', !existsSync('docs/events/alphax-uid.webp'))
  if (existsSync('docs/assets')) {
    const assets = readdirSync('docs/assets')
    const builtCss = assets.find((name) => name.startsWith('index-') && name.endsWith('.css'))
    check('빌드 CSS — .bfb-ref · .bfb-signup-btn 포함', Boolean(builtCss) && read(`docs/assets/${builtCss}`).includes('.bfb-ref') && read(`docs/assets/${builtCss}`).includes('.bfb-signup-btn'))
    const builtJs = assets.find((name) => name.startsWith('index-') && name.endsWith('.js'))
    const js = builtJs ? read(`docs/assets/${builtJs}`) : ''
    check('빌드 JS — Anbdht · blofin.cloud', js.includes('Anbdht') && js.includes('https://www.blofin.cloud/register?referral_code=Anbdht'))
    check('빌드 JS — AlphaX 문자열 0', !/A97KvA|blofin-connect.*alphax/i.test(js) && !js.includes('AlphaX UID'))
    check('빌드 JS — BloFin 실잔고 카드 속성', js.includes('data-bfba-card') && js.includes('data-bfba-signup'))
  } else {
    check('docs/assets 존재', false)
  }
}

if (failures > 0) {
  console.error(`\nv0.19.0 blofin-return: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.0 blofin-return: ${checks} checks passed`)
