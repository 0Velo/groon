/* Groon v0.19.0 — 🎁 이벤트 전용 탭 추가 (하단 6탭: 피드 · 예측 · 차트 · 이벤트 · 지갑 · 설정)
 *
 *  ① TabBar — `events` 탭 + lucide `Gift`(strokeWidth 1.6) · TABS 6개 순서
 *  ② EventsScreen — 풀스크린 이벤트 화면(data-events-screen) · v0.18.2 4장 카드 재사용
 *     · 총 0.5 SOL 드랍 / 웹앱 추가 5,000P / BloFin 연동(Anbdht · 페이백 0) / 5분 예측 데모
 *  ③ 첫 진입 모달 EventPromoModal CTA → 모달 닫고 `이벤트` 탭 이동
 *  ④ 중복 진입점 제거 — 피드 Gift 아이콘(data-feed-events-icon) · 설정 `진행 중인 이벤트` 행
 *     (data-events-entry) · EventsSheet 삭제
 *  ⑤ i18n ko/en — tab.events `이벤트` / `Events` + events.* 대칭
 *  ⑥ CSS — 6탭 390px 한/영 라벨 nowrap(10.5px) · 22px 아이콘 · events-pane/scroll
 *  ⑦ 회귀 없음 — v0.18.2 모달·4장 WebP, v0.18.1 프사 컬러·빈 화면 모노, v0.19.0 BloFin,
 *     v0.17.3 알림 복귀, v0.17.2 등락률 배지, v0.17.1 넘침 가드, v0.16.7 i18n, v0.16.6 쉬운/프로, v0.16.5 PWA 5,000P
 *  ⑧ 버전: package.json 0.19.0 · index.html · sw.js groon-v0.19.0 · manifest 0.19.0 · docs/ 빌드
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TabBar } from '../src/components/TabBar'
import { EventsScreen } from '../src/components/EventsScreen'
import { EventPromoModal } from '../src/components/EventPromoModal'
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

function block(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  return m ? m[1] : ''
}

const css = read('src/styles/v170-monochrome.css')

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/* ------------------------------------------------------------ 1. TabBar 6탭 */

{
  const src = read('src/components/TabBar.tsx')
  check("Tab 타입에 'events' 포함", /export type Tab\s*=\s*'chat'\s*\|\s*'predict'\s*\|\s*'chart'\s*\|\s*'events'\s*\|\s*'wallet'\s*\|\s*'settings'/.test(src))
  check('lucide Gift import', /import\s*\{\s*Gift\s*\}\s*from\s*'lucide-react'/.test(src))
  check('Gift 아이콘 strokeWidth 1.6', src.includes('<Gift') && src.includes('strokeWidth={1.6}'))
  eq(
    'TABS key 순서 — 6탭',
    [...src.matchAll(/key:\s*'(chat|predict|chart|events|wallet|settings)'/g)].map((m) => m[1]),
    ['chat', 'predict', 'chart', 'events', 'wallet', 'settings'],
  )
  eq(
    'TABS label 순서 — 6탭',
    [...src.matchAll(/label:\s*'([^']+)'/g)].map((m) => m[1]),
    ['피드', '예측', '차트', '이벤트', '지갑', '설정'],
  )
  eq(
    'TABS labelKey 순서 — 6탭',
    [...src.matchAll(/labelKey:\s*'([^']+)'/g)].map((m) => m[1]),
    ['tab.feed', 'tab.predict', 'tab.chart', 'tab.events', 'tab.wallet', 'tab.settings'],
  )
  check('data-tabbar-tabs={TABS.length}', src.includes('data-tabbar-tabs={TABS.length}') && src.includes('data-tab={item.key}'))

  setLang('ko')
  const koHtml = renderToStaticMarkup(createElement(TabBar, { tab: 'chat', onChange: () => {} }))
  check('ko 렌더 — 6개 버튼', (koHtml.match(/data-tab="/g) ?? []).length === 6, koHtml)
  check('ko 렌더 — data-tabbar-tabs="6"', koHtml.includes('data-tabbar-tabs="6"'))
  check('ko 렌더 — data-tab="events"', koHtml.includes('data-tab="events"'))
  check('ko 렌더 — 라벨 순서', ['피드', '예측', '차트', '이벤트', '지갑', '설정'].every((label, i, arr) => koHtml.indexOf(`>${label}<`) > (i === 0 ? -1 : koHtml.indexOf(`>${arr[i - 1]}<`))), stripTags(koHtml))
  check('ko 렌더 — 이벤트 탭에 Gift svg', /data-tab="events"[\s\S]*?<svg[\s\S]*?lucide-gift/.test(koHtml), koHtml.slice(koHtml.indexOf('data-tab="events"'), koHtml.indexOf('data-tab="events"') + 500))

  setLang('en')
  const enHtml = renderToStaticMarkup(createElement(TabBar, { tab: 'events', onChange: () => {} }))
  check('en 렌더 — 6개 라벨', ['Feed', 'Predict', 'Chart', 'Events', 'Wallet', 'Settings'].every((label, i, arr) => enHtml.includes(`>${label}<`) && enHtml.indexOf(`>${label}<`) > (i === 0 ? -1 : enHtml.indexOf(`>${arr[i - 1]}<`))), stripTags(enHtml))
  check('en 렌더 — 활성 이벤트 탭 is-active · aria-current', /class="tab is-active"[^>]*data-tab="events"|data-tab="events"[^>]*class="tab is-active"/.test(enHtml) && enHtml.includes('aria-current="page"'))
  setLang('ko')
}

/* ------------------------------------------------------------ 2. EventsScreen 풀스크린 */

{
  const src = read('src/components/EventsScreen.tsx')
  check('EventsScreen — data-events-screen', src.includes('data-events-screen'))
  check('EventsScreen — pane is-hidden 패턴', src.includes("pane events-pane") && src.includes("hidden && 'is-hidden'"))
  check('EventsScreen — data-event-card 속성', src.includes('data-event-card={id}') && src.includes('data-event-card-cta={id}'))
  for (const [id, image] of [
    ['drop-05sol', './events/drop-05sol.webp'],
    ['pwa-5000p', './events/pwa-5000p.webp'],
    ['blofin-connect', './events/blofin-connect.webp'],
    ['predict-demo', './events/predict-demo.webp'],
  ]) {
    check(`EventsScreen — 카드 ${id} · ${image}`, src.includes(`id="${id}"`) && src.includes(image))
  }
  check('EventsScreen — PwaBonusSheet · InstallGuideSheet', src.includes('<PwaBonusSheet') && src.includes('<InstallGuideSheet'))
  check('EventsScreen — BLOFIN_REFERRAL_CODE 사용', src.includes('BLOFIN_REFERRAL_CODE'))
  check('EventsScreen — 지갑·예측 이동 prop', src.includes('onGoWallet') && src.includes('onGoPredict'))
  check('EventsScreen — 페이백·% 문구 없음', !/페이백|25\s*%|%\s*[가-힣]|payback/i.test(src))
  check('EventsScreen — 이모지 없음', !/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src))

  setLang('ko')
  const html = renderToStaticMarkup(
    createElement(EventsScreen, {
      hidden: false,
      clientMode: 'web',
      authed: true,
      onGoWallet: () => {},
      onGoPredict: () => {},
      onBack: () => {},
    }),
  )
  const text = stripTags(html)
  check('렌더 — data-events-screen', html.includes('data-events-screen'))
  check('렌더 — 4장 카드', (html.match(/data-event-card="/g) ?? []).length === 4)
  check('렌더 — 4장 이미지 로드 경로', ['drop-05sol', 'pwa-5000p', 'blofin-connect', 'predict-demo'].every((n) => html.includes(`src="./events/${n}.webp"`)))
  check('렌더 — 4개 CTA 버튼', [['웹앱 추가하기'], ['설치 방법 보기'], ['지갑에서 연동'], ['바로 해보기']].every(([label]) => html.includes(label)))
  check('렌더 — 카드 제목 4종', ['총 0.5 SOL 랜덤 드랍', '웹앱 추가 5,000P 즉시 지급', 'BloFin 가입·연동 안내', '5분 예측 & 무료 1만불 데모'].every((s) => text.includes(s)), text)
  check('렌더 — Anbdht 추천코드', text.includes('Anbdht'))
  check('렌더 — 페이백 문구 없음', !/페이백|25\s*%/.test(text))
  check('렌더 — 뒤로가기 버튼(데스크탑 헤더)', html.includes('events-head') && html.includes('events-back'))

  const pwaHtml = renderToStaticMarkup(
    createElement(EventsScreen, {
      hidden: false,
      clientMode: 'pwa',
      authed: true,
      onGoWallet: () => {},
      onGoPredict: () => {},
      onBack: () => {},
    }),
  )
  check('PWA 모드 — 카드1 [지갑 확인] · 카드2 [적용 대상]', pwaHtml.includes('지갑 확인') && pwaHtml.includes('적용 대상') && !pwaHtml.includes('웹앱 추가하기'))

  const hiddenHtml = renderToStaticMarkup(
    createElement(EventsScreen, {
      hidden: true,
      clientMode: 'web',
      authed: true,
      onGoWallet: () => {},
      onGoPredict: () => {},
      onBack: () => {},
    }),
  )
  check('hidden — is-hidden · aria-hidden="true"', hiddenHtml.includes('is-hidden') && hiddenHtml.includes('aria-hidden="true"'))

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
  check('en 렌더 — 영어 이벤트 문구', enHtml.includes('Ongoing Events') && enHtml.includes('0.5 SOL Random Drop') && enHtml.includes('BloFin Sign-up') && enHtml.includes('Try it now'))
  setLang('ko')
}

/* ------------------------------------------------------------ 3. 모달 CTA → 이벤트 탭 */

{
  const app = read('src/App.tsx')
  const modal = read('src/components/EventPromoModal.tsx')

  check('EventPromoModal — onOpenEvents prop 유지', modal.includes('onOpenEvents: () => void') && modal.includes('data-event-promo-cta') && modal.includes('onClick={onOpenEvents}'))
  check('App — EventPromoModal 렌더', app.includes('<EventPromoModal') && app.includes('onOpenEvents={openEventsFromPromo}'))
  const blockStart = app.indexOf('const openEventsFromPromo')
  const blockText = blockStart >= 0 ? app.slice(blockStart, blockStart + 260) : ''
  check('App — CTA: 모달 닫고 changeTab(\'events\')', blockText.includes('setPromoOpen(false)') && blockText.includes("changeTab('events')"), blockText)
  check('App — EventsScreen 렌더 hidden={tab !== \'events\'}', app.includes('<EventsScreen') && app.includes("hidden={tab !== 'events'}"))
  check('App — EventsScreen 콜백 연결', app.includes('onGoWallet={goWalletFromEvents}') && app.includes('onGoPredict={goPredictFromEvents}') && app.includes('onBack={() => setTab(\'chat\')}'))
  check('App — mobile-topbar 이벤트 탭 제목', app.includes("tab === 'events' ? t('tab.events')"))
  check('App — EventsSheet import·상태 제거', !app.includes('EventsSheet') && !app.includes('eventsOpen'))
}

/* ------------------------------------------------------------ 4. 중복 진입점 제거 */

{
  const topbar = read('src/components/TopBar.tsx')
  check('TopBar — Gift 아이콘·onOpenEvents 제거', !topbar.includes('data-feed-events-icon') && !topbar.includes('onOpenEvents') && !topbar.includes('Gift'))
  const feed = read('src/components/FeedScreen.tsx')
  check('FeedScreen — onOpenEvents prop 제거', !feed.includes('onOpenEvents'))
  const settings = read('src/components/SettingsScreen.tsx')
  check('SettingsScreen — data-events-entry 행 제거', !settings.includes('data-events-entry') && !settings.includes('onOpenEvents'))
  check('SettingsScreen — Gift import 제거 · 기존 행 유지', !settings.includes('Gift') && settings.includes('data-install-entry') && settings.includes('DISCORD_URL'))
  check('EventsSheet.tsx 삭제', !existsSync('src/components/EventsSheet.tsx'))
  check('App — 중복 onOpenEvents 전달 제거', !/onOpenEvents=\{openEvents\}/.test(read('src/App.tsx')))
}

/* ------------------------------------------------------------ 5. i18n ko/en */

{
  eq('tab.events ko', t('tab.events', undefined, 'ko'), '이벤트')
  eq('tab.events en', t('tab.events', undefined, 'en'), 'Events')

  const koKeys = Object.keys(DICTIONARY.ko).filter((k) => k.startsWith('events.')).sort()
  const enKeys = Object.keys(DICTIONARY.en).filter((k) => k.startsWith('events.')).sort()
  eq('events.* ko/en 완전 대칭', koKeys, enKeys)
  check('events.* 25개 이상', koKeys.length >= 25, koKeys.length)
  for (const key of ['events.sheetTitle', 'events.sheetDesc', 'events.sheetFoot', 'events.backAria', 'events.badgeOngoing', 'events.promoCta']) {
    check(`i18n ko/en: ${key}`, Boolean(DICTIONARY.ko[key]?.trim()) && Boolean(DICTIONARY.en[key]?.trim()))
  }
  check('events.* 한국어 페이백·% 문구 없음', !koKeys.some((k) => /페이백|25\s*%/.test(DICTIONARY.ko[k])))

  const koKeySet = Object.keys(DICTIONARY.ko).sort()
  const enKeySet = Object.keys(DICTIONARY.en).sort()
  eq('사전 ko/en 키 집합 완전 일치', koKeySet, enKeySet)
  setLang('ko')
}

/* ------------------------------------------------------------ 6. CSS — 6탭 · 이벤트 화면 */

{
  const tab6 = block(css, ".tabbar[data-tabbar-tabs='6'] .tab")
  check("6탭 .tab — nowrap", tab6.includes('white-space: nowrap;'), tab6)
  check('6탭 .tab — flex 1 1 0 · min-width 0', tab6.includes('flex: 1 1 0;') && tab6.includes('min-width: 0;'), tab6)
  check('6탭 .tab — 10.5px 이하', /font-size:\s*(10|10\.5)px;/.test(tab6), tab6)
  check('6탭 .tab — 56px 높이', tab6.includes('height: 56px;') && tab6.includes('min-height: 56px;'), tab6)
  const tab6Icon = block(css, ".tabbar[data-tabbar-tabs='6'] .tab .tab-icon,\n.tabbar[data-tabbar-tabs='6'] .tab .tab-icon svg")
  check('6탭 아이콘 — 22px', tab6Icon.includes('width: 22px;') && tab6Icon.includes('height: 22px;'), tab6Icon)
  check('6탭 — 활성 잉크블랙', /\.tabbar\[data-tabbar-tabs='6'\] \.tab\.is-active\s*\{[^}]*color: #0d0d0d;/.test(css))
  check('6탭 라벨 — 말줄임 없이 nowrap', /\.tabbar\[data-tabbar-tabs='6'\] \.tab-label\s*\{[^}]*white-space: nowrap;/.test(css))
  check('모바일 이벤트 헤더 — 가운데 제목만', /\.mobile-topbar\[data-tab='events'\] \.brand\s*\{[^}]*visibility: hidden;/.test(css) && /\.mobile-topbar\[data-tab='events'\] \.top-right\s*\{[^}]*display: none;/.test(css))
  const scroll = block(css, '.events-scroll')
  check('.events-scroll — 세로 스크롤', scroll.includes('overflow-y: auto;') && scroll.includes('flex: 1;'), scroll)
  check('.events-pane — 가로 넘침 clip', /\.events-pane\s*\{[^}]*overflow-x: clip;/.test(css))
  check('데스크탑 — 이벤트 화면에서 피드 숨김 · 55% 분할', css.includes('.split:has(.events-pane:not(.is-hidden)) .feed-pane') && /\.events-pane\s*\{[^}]*flex: 1 1 55%;/.test(css))
  check('모바일 — 이벤트 헤더 기본 숨김', /\.events-head\s*\{[^}]*display: none;/.test(css))
  // 390px 6등분 = 65px. 가장 긴 영어 라벨 Settings(8자)도 10.5px 에서 65px 안에 들어온다.
  const perTab = 390 / 6
  const longestEn = Math.max(...['Feed', 'Predict', 'Chart', 'Events', 'Wallet', 'Settings'].map((s) => s.length))
  check(`390px 6등분(${perTab.toFixed(1)}px) — 영어 최장 라벨 ${longestEn}자 수용`, perTab >= longestEn * 6.2, { perTab, longestEn })
}

/* ------------------------------------------------------------ 7. 회귀 가드 */

{
  check('v0.18.2 — 첫 진입 모달 · 노출 규칙 유지', existsSync('src/components/EventPromoModal.tsx') && existsSync('src/lib/eventPromo.ts') && read('src/lib/eventPromo.ts').includes('tcapp.eventModalHideDate.v1'))
  check('v0.18.2 — 4장 WebP 배너 유지', ['drop-05sol.webp', 'pwa-5000p.webp', 'blofin-connect.webp', 'predict-demo.webp'].every((n) => existsSync(`public/events/${n}`)))
  check('v0.18.2 — EventSheet(크리스마스 이벤트) 유지', existsSync('src/components/EventSheet.tsx') && read('src/components/FeedScreen.tsx').includes('<EventSheet'))
  check('v0.18.1 — .avatar--photo filter none', block(css, '.avatar--photo').includes('filter: none;'))
  check('v0.18.1 — EmptyState 모노 아이콘 1.6px', read('src/components/EmptyState.tsx').includes('export const EMPTY_ICON_STROKE = 1.6'))
  check('v0.19.0 — BloFin Anbdht · 페이백 % 문구 0', read('src/lib/exchanges/blofinReferral.ts').includes('Anbdht') && !/25\s*%|페이백/.test(read('src/lib/exchanges/blofinReferral.ts')) && !existsSync('src/lib/alphax.ts'))
  check('v0.17.3 — 알림 클릭 복귀 신호', read('public/sw.js').includes('GROON_PUSH_OPEN') && read('src/hooks/feed/resume.ts').includes('GROON_PUSH_OPEN'))
  check('v0.17.2 — 등락률 배지 슬림 유지', css.includes('height: 20px'))
  check('v0.17.1 — overflow-x clip 유지', css.includes('overflow-x: clip'))
  check('v0.17.0 — 스타일 import 마지막은 v170-monochrome.css', [...read('src/styles.css').matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1]).pop() === 'v170-monochrome.css')
  check('v0.16.7 — i18n 사전 ko/en 500+', Object.keys(DICTIONARY.ko).length > 500 && Object.keys(DICTIONARY.en).length > 500)
  check('v0.16.6 — 쉬운/프로 차트 유지', existsSync('src/lib/chartMode.ts') && existsSync('src/components/EasyChartView.tsx') && existsSync('src/components/PriceChart.tsx'))
  check('v0.16.5 — PWA 5,000P 보상 유지', read('src/lib/pwaBonus.ts').includes('PWA_BONUS_POINTS = 5000'))
}

/* ------------------------------------------------------------ 8. 버전 · 빌드 산출물 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.0', pkg.version, '0.19.0')
  check('test 스크립트에 test:v183 포함', pkg.scripts.test.includes('test:v183'))
  check('test:v183 스크립트 등록', pkg.scripts['test:v183']?.includes('tests/v183-events-tab.test.ts') ?? false)
  check('test:v182 스크립트 유지', pkg.scripts['test:v182']?.includes('tests/v182-events.test.ts') ?? false)

  check('index.html — groon-version 0.19.0', read('index.html').includes('<meta name="groon-version" content="0.19.0" />'))
  check('public/sw.js — CACHE groon-v0.19.0', read('public/sw.js').includes("const CACHE = 'groon-v0.19.0'"))
  check('public/manifest.json — version 0.19.0', read('public/manifest.json').includes('"version": "0.19.0"'))

  check('docs/sw.js — CACHE groon-v0.19.0', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.19.0'"))
  check('docs/index.html — groon-version 0.19.0', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.19.0"'))
  check('docs/manifest.json — version 0.19.0', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.19.0"'))
  for (const name of ['drop-05sol.webp', 'pwa-5000p.webp', 'blofin-connect.webp', 'predict-demo.webp']) {
    check(`docs/events/${name} — 빌드 번들 포함`, existsSync(`docs/events/${name}`) && readFileSync(`docs/events/${name}`).length > 10_000)
  }

  if (existsSync('docs/assets')) {
    const assets = readdirSync('docs/assets')
    const builtCss = assets.find((name) => name.startsWith('index-') && name.endsWith('.css'))
    const cssText = builtCss ? read(`docs/assets/${builtCss}`) : ''
    check('docs/assets CSS — 6탭 규칙', cssText.includes(".tabbar[data-tabbar-tabs='6']") || cssText.includes('.tabbar[data-tabbar-tabs="6"]'))
    check('docs/assets CSS — events-pane · events-scroll', cssText.includes('.events-pane') && cssText.includes('.events-scroll'))
    const builtJs = assets.find((name) => name.startsWith('index-') && name.endsWith('.js'))
    const js = builtJs ? read(`docs/assets/${builtJs}`) : ''
    check('docs/assets JS — data-events-screen · data-tabbar-tabs', js.includes('data-events-screen') && js.includes('data-tabbar-tabs'))
    check('docs/assets JS — tab.events 사전', js.includes('이벤트') && js.includes('Events'))
    check('docs/assets JS — EventsSheet 제거', !js.includes('data-events-sheet'))
  } else {
    check('docs/assets 존재', false)
  }
}

if (failures > 0) {
  console.error(`\nv0.19.0 events tab: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.0 events tab: ${checks} checks passed`)
