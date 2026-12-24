/* Groon v0.19.0 — 🎁 첫 진입 이벤트 배너 모달 · 진행 중인 이벤트 시트
 *
 *  ① 배너 4종 — downloads 원본은 그대로 두고 public/events/*.webp (1200×675 · ~40KB) 로 압축 복사
 *  ② 첫 진입 모달 EventPromoModal — 16:9 배너 + 제목/설명 + 딥블랙 CTA + 하단 2등분 액션 바
 *     (`오늘 하루 보지 않기` | `닫기`), ESC/배경 클릭 닫기, data-event-promo-* 속성
 *  ③ 노출 규칙 lib/eventPromo.ts — localStorage `tcapp.eventModalHideDate.v1` 오늘 로컬 날짜 저장,
 *     하루 1회 · 인증 콜백/에러(code=·error=·oauth=) 제외 · 다른 시트 열림 제외
 *  ④ 진행 중인 이벤트 시트 EventsSheet — 4종 카드 세로 1열 + 실제 앱 기능 직결 버튼
 *     (AlphaX 카드에 페이백·% 문구 0)
 *  ⑤ 다시 보기 진입점 — 설정 › 진행 중인 이벤트(1.6px Gift) · 피드 헤더 Gift 아이콘
 *  ⑥ i18n ko/en 대칭 — events.* 키 전부 번역
 *  ⑦ 회귀 없음 — v0.18.1 프사 컬러·빈 화면 모노, v0.18.0 AlphaX A97KvA, v0.17.3 알림 복귀,
 *     v0.17.2 등락률 배지, v0.16.7 i18n, v0.16.6 쉬운/프로 차트, v0.16.5 PWA 5,000P
 *  ⑧ 버전: package.json 0.19.0 · index.html · sw.js groon-v0.19.0 · manifest 0.19.0 · docs/ 빌드
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  EVENT_MODAL_HIDE_KEY,
  hasAuthCallbackParams,
  hideEventPromoForToday,
  localDateKey,
  readEventModalHideDate,
  shouldShowEventPromo,
  writeEventModalHideDate,
} from '../src/lib/eventPromo'
import { hasOpenLayer, popLayer, pushLayer } from '../src/lib/layers'
import { EventPromoModal } from '../src/components/EventPromoModal'
import { EventsScreen } from '../src/components/EventsScreen'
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

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, String(value))
    },
    dump: () => Object.fromEntries(map),
  }
}

const css = read('src/styles/v170-monochrome.css')
const stylesEntry = read('src/styles.css')

/* ------------------------------------------------------------ 1. 배너 이미지 4종 */

{
  const files: [string, string][] = [
    ['drop-05sol.webp', 'groon-05sol-drop-banner.png'],
    ['pwa-5000p.webp', 'groon-pwa-5000p-banner.png'],
    ['blofin-connect.webp', 'groon-blofin-connect-banner.png'],
    ['predict-demo.webp', 'groon-predict-demo-banner.png'],
  ]
  for (const [name, original] of files) {
    const path = `public/events/${name}`
    check(`public/events/${name} 존재`, existsSync(path))
    if (!existsSync(path)) continue
    const buf = readFileSync(path)
    check(`${name} — RIFF/WEBP 헤더`, buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP')
    // VP8 손실 압축 프레임 헤더: 시그니처 9d 01 2a 뒤 14비트 폭·높이
    let width = 0
    let height = 0
    if (buf.toString('ascii', 12, 16) === 'VP8 ' && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      width = buf.readUInt16LE(26) & 0x3fff
      height = buf.readUInt16LE(28) & 0x3fff
    }
    eq(`${name} — 1200×675`, [width, height], [1200, 675])
    const kb = buf.length / 1024
    check(`${name} — 10~160KB 경량 WebP (실제 ${kb.toFixed(1)}KB)`, kb >= 10 && kb <= 160, kb)
    // 원본 downloads/ 는 손대지 않는다 — 공개 번들에 원본 PNG 가 섞이지 않았는지
    check(`${name} — 원본 PNG 이름으로 번들에 없음`, original.length > 0 && !existsSync(`public/events/${original}`))
  }
  check('public/events — webp 정확히 4장', readdirSync('public/events').filter((f) => f.endsWith('.webp')).length === 4)
}

/* ------------------------------------------------------------ 2. 노출 규칙 (lib/eventPromo) */

{
  eq('저장 키', EVENT_MODAL_HIDE_KEY, 'tcapp.eventModalHideDate.v1')
  eq('로컬 날짜 키 (2026-12-24)', localDateKey(new Date(2026, 11, 24, 23, 59)), '2026-12-24')
  eq('로컬 날짜 키 (자정 직후)', localDateKey(new Date(2027, 0, 1, 0, 5)), '2027-01-01')

  const day1 = new Date(2026, 11, 24, 10, 0)
  const day1Late = new Date(2026, 11, 24, 23, 30)
  const day2 = new Date(2026, 11, 25, 0, 10)

  const storage = fakeStorage()
  check('처음 진입 — 저장값 없음 → 노출', shouldShowEventPromo({ storage, now: day1, search: '', hash: '' }))
  check('오늘 하루 보지 않기 저장 성공', hideEventPromoForToday(day1, storage))
  eq('저장값 = 오늘 로컬 날짜', readEventModalHideDate(storage), '2026-12-24')
  eq('localStorage 에 키 저장', storage.getItem('tcapp.eventModalHideDate.v1'), '2026-12-24')
  check('같은 날 새로고침 — 미노출', !shouldShowEventPromo({ storage, now: day1Late, search: '', hash: '' }))
  check('다음 날 — 다시 노출', shouldShowEventPromo({ storage, now: day2, search: '', hash: '' }))

  // 인증 콜백·에러 파라미터
  check('?code= 콜백 제외', hasAuthCallbackParams('?code=abc123', '') && hasAuthCallbackParams('?code=abc123&state=x', ''))
  check('?error= 제외', hasAuthCallbackParams('?error=access_denied', ''))
  check('?oauth= 제외', hasAuthCallbackParams('?oauth=discord', ''))
  check('#error_description= 해시 콜백 제외', hasAuthCallbackParams('', '#error_description=Invalid+login'))
  check('일반 쿼리(?utm=1&codex=2)는 콜백 아님', !hasAuthCallbackParams('?utm_source=x&codex=2', ''))
  const empty = fakeStorage()
  check('code= 주소 → 모달 미노출', !shouldShowEventPromo({ storage: empty, now: day1, search: '?code=abc', hash: '' }))
  check('error= 주소 → 모달 미노출', !shouldShowEventPromo({ storage: empty, now: day1, search: '?error=denied', hash: '' }))
  check('oauth= 주소 → 모달 미노출', !shouldShowEventPromo({ storage: empty, now: day1, search: '?oauth=discord', hash: '' }))
  check('다른 시트 열림 → 모달 미노출', !shouldShowEventPromo({ storage: empty, now: day1, search: '', hash: '', anySheetOpen: true }))
  check('저장소 접근 불가여도 예외 없이 노출', shouldShowEventPromo({ storage: null, now: day1, search: '', hash: '' }))
  check('writeEventModalHideDate(null) → false', writeEventModalHideDate('2026-12-24', null) === false)

  // layers.hasOpenLayer — 시트/모달이 열려 있는지
  const before = hasOpenLayer()
  pushLayer('__v182_probe')
  check('layers — push 후 열림', hasOpenLayer() === true)
  popLayer('__v182_probe')
  check('layers — pop 후 원복', hasOpenLayer() === before)
}

/* ------------------------------------------------------------ 3. 첫 진입 모달 컴포넌트 */

{
  const src = read('src/components/EventPromoModal.tsx')
  check('모달 — data-event-promo-modal', src.includes('data-event-promo-modal'))
  check('모달 — data-event-promo-hide-today', src.includes('data-event-promo-hide-today'))
  check('모달 — data-event-promo-close', src.includes('data-event-promo-close'))
  check('모달 — data-event-promo-cta', src.includes('data-event-promo-cta'))
  check('모달 — 배너 drop-05sol.webp', src.includes('./events/drop-05sol.webp'))
  check('모달 — ESC 처리', src.includes("event.key === 'Escape'") && src.includes('isTopLayer'))
  check('모달 — 배경 클릭 닫기', src.includes('promo-modal-backdrop') && src.includes('onClick={onClose}'))
  check('모달 — 이모지 없음', !/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src))

  setLang('ko')
  const koHtml = renderToStaticMarkup(
    createElement(EventPromoModal, { open: true, onClose: () => {}, onHideToday: () => {}, onOpenEvents: () => {} }),
  )
  check('모달 렌더 — role=dialog aria-modal', koHtml.includes('role="dialog"') && koHtml.includes('aria-modal="true"'))
  check('모달 렌더 — 4개 data 속성', ['data-event-promo-modal', 'data-event-promo-hide-today', 'data-event-promo-close', 'data-event-promo-cta'].every((a) => koHtml.includes(a)))
  check('모달 렌더 — 16:9 배너 img', koHtml.includes('src="./events/drop-05sol.webp"') && koHtml.includes('width="1200"') && koHtml.includes('height="675"'))
  check('모달 렌더 — 한국어 문구', koHtml.includes('총 0.5 SOL 랜덤 드랍') && koHtml.includes('이벤트 모아보기') && koHtml.includes('오늘 하루 보지 않기') && koHtml.includes('>닫기<'))
  const koActions = koHtml.indexOf('data-event-promo-hide-today') < koHtml.indexOf('data-event-promo-close')
  check('모달 렌더 — 액션 순서 좌: 오늘 하루 보지 않기 → 우: 닫기', koActions)

  setLang('en')
  const enHtml = renderToStaticMarkup(
    createElement(EventPromoModal, { open: true, onClose: () => {}, onHideToday: () => {}, onOpenEvents: () => {} }),
  )
  check('모달 렌더 — 영어 문구', enHtml.includes('0.5 SOL Random Drop') && enHtml.includes('See all events') && enHtml.includes("Don&#x27;t show today"))
  setLang('ko')

  const closed = renderToStaticMarkup(
    createElement(EventPromoModal, { open: false, onClose: () => {}, onHideToday: () => {}, onOpenEvents: () => {} }),
  )
  check('모달 닫힘 — 렌더 없음', closed === '')

  // CSS
  const card = block(css, '.promo-modal-card')
  check('.promo-modal-card — 라운드 모달 카드', card.includes('border-radius: 20px;') && card.includes('max-width: 360px;') && card.includes('background: #ffffff;'), card)
  const banner = block(css, '.promo-modal-banner')
  check('.promo-modal-banner — 16:9', banner.includes('aspect-ratio: 16 / 9;'), banner)
  const cta = block(css, '.promo-modal-cta')
  check('.promo-modal-cta — 딥블랙 버튼', cta.includes('background: #0d0d0d;') && cta.includes('color: #ffffff;'), cta)
  const actions = block(css, '.promo-modal-actions')
  check('.promo-modal-actions — 1px 헤어라인 2등분', actions.includes('grid-template-columns: 1fr 1fr;') && actions.includes('border-top: 1px solid #eaeaea;'), actions)
  const backdrop = block(css, '.promo-modal-backdrop')
  check('.promo-modal-backdrop — 딤드', /background:\s*rgba\(13,\s*13,\s*13/.test(backdrop), backdrop)
}

/* ------------------------------------------------------------ 4. 진행 중인 이벤트 화면 (v0.19.0 풀스크린) */

{
  const src = read('src/components/EventsScreen.tsx')
  check('화면 — data-events-screen', src.includes('data-events-screen'))
  check('화면 — data-event-card 속성', src.includes('data-event-card={id}'))
  for (const [id, image] of [
    ['drop-05sol', './events/drop-05sol.webp'],
    ['pwa-5000p', './events/pwa-5000p.webp'],
    ['blofin-connect', './events/blofin-connect.webp'],
    ['predict-demo', './events/predict-demo.webp'],
  ]) {
    check(`화면 — 카드 ${id} · 이미지 ${image}`, src.includes(`id="${id}"`) && src.includes(image))
  }
  check('화면 — pane 패턴 재사용', src.includes("'pane events-pane'") && src.includes('hidden && \'is-hidden\''))
  check('화면 — PwaBonusSheet 연결', src.includes("from './PwaBonusSheet'") && src.includes('<PwaBonusSheet'))
  check('화면 — InstallGuideSheet 연결', src.includes("from './InstallGuideSheet'") && src.includes('<InstallGuideSheet'))
  check('화면 — BloFin 추천코드 상수 사용', src.includes('BLOFIN_REFERRAL_CODE'))
  check('화면 — 지갑·예측 이동 콜백', src.includes('onGoWallet') && src.includes('onGoPredict'))
  check('화면 — 페이백·% 문구 없음', !/페이백|25\s*%|%\s*[가-힣]|payback/i.test(src), src.match(/페이백|25\s*%|payback/))
  check('화면 — 이모지 없음', !/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src))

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
  check('화면 렌더 — data-events-screen', html.includes('data-events-screen'))
  for (const id of ['drop-05sol', 'pwa-5000p', 'blofin-connect', 'predict-demo']) {
    check(`화면 렌더 — data-event-card="${id}"`, html.includes(`data-event-card="${id}"`))
  }
  check('화면 렌더 — 4장 이미지', ['drop-05sol', 'pwa-5000p', 'blofin-connect', 'predict-demo'].every((n) => html.includes(`src="./events/${n}.webp"`)))
  check('화면 렌더 — 4개 CTA', ['웹앱 추가하기', '설치 방법 보기', '지갑에서 연동', '바로 해보기'].every((label) => html.includes(label)), html)
  check('화면 렌더 — BloFin 안내 문구 Anbdht', html.includes('BloFin 가입·연동 안내') && html.includes('추천코드 Anbdht') && html.includes('가입하고 API를 연동하면'))
  check('화면 렌더 — 웹 모드 카드1 [웹앱 추가하기]', html.includes('웹앱 추가하기') && !html.includes('지갑 확인'))
  check('화면 렌더 — 웹 모드 카드2 상태 = 진행 중', html.includes('진행 중'))
  check('화면 렌더 — 화면 제목', html.includes('진행 중인 이벤트'))
  check('화면 렌더 — data-events-screen-body', html.includes('data-events-screen-body'))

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
  check('화면 렌더 — PWA 모드 카드1 [지갑 확인]', pwaHtml.includes('지갑 확인') && pwaHtml.includes('웹앱 추가하기') === false)
  check('화면 렌더 — PWA 모드 카드2 [적용 대상]', pwaHtml.includes('적용 대상'))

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
  check('화면 렌더 — 영어', enHtml.includes('Ongoing Events') && enHtml.includes('BloFin Sign-up') && enHtml.includes('Add web app') && enHtml.includes('Try it now'))
  setLang('ko')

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
  check('화면 숨김 — is-hidden · aria-hidden', hiddenHtml.includes('is-hidden') && hiddenHtml.includes('aria-hidden="true"'))

  // 카드 CSS (v0.18.2 그대로)
  const list = block(css, '.events-list')
  check('.events-list — 세로 1열', list.includes('flex-direction: column;'), list)
  const media = block(css, '.event-card-media')
  check('.event-card-media — 16:9', media.includes('aspect-ratio: 16 / 9;'), media)
  const cardCta = block(css, '.event-card-cta')
  check('.event-card-cta — 딥블랙 버튼', cardCta.includes('background: #0d0d0d;') && cardCta.includes('color: #ffffff;'), cardCta)
  const badge = block(css, '.event-card-badge')
  check('.event-card-badge — 잉크 알약', badge.includes('background: #0d0d0d;') && badge.includes('border-radius: 999px;'), badge)
}

/* ------------------------------------------------------------ 5. v0.19.0 — 이벤트 탭 · 중복 진입점 정리 */

{
  const settings = read('src/components/SettingsScreen.tsx')
  check('설정 — v0.19.0 에서 진행 중인 이벤트 행 제거', !settings.includes('data-events-entry') && !settings.includes('onOpenEvents'))
  check('설정 — Gift 아이콘 import 제거', !settings.includes('Gift'))
  check('설정 — 기존 행 유지(디스코드·설치 안내)', settings.includes('data-install-entry') && settings.includes('DISCORD_URL'))

  const topbar = read('src/components/TopBar.tsx')
  check('피드 헤더 — v0.19.0 에서 Gift 아이콘 제거', !topbar.includes('data-feed-events-icon') && !topbar.includes('onOpenEvents') && !topbar.includes('Gift'))
  const feed = read('src/components/FeedScreen.tsx')
  check('FeedScreen — onOpenEvents 제거', !feed.includes('onOpenEvents'))

  const app = read('src/App.tsx')
  check('App — EventPromoModal · EventsScreen 연결', app.includes('<EventPromoModal') && app.includes('<EventsScreen') && app.includes("from './components/EventPromoModal'") && app.includes("from './components/EventsScreen'"))
  check('App — EventsSheet 제거', !app.includes('EventsSheet') && !existsSync('src/components/EventsSheet.tsx'))
  check('App — 노출 규칙 사용', app.includes('shouldShowEventPromo({ anySheetOpen: hasOpenLayer() })') && app.includes('hideEventPromoForToday()'))
  check('App — 모달 CTA → 이벤트 탭 이동', app.includes('openEventsFromPromo') && app.includes("changeTab('events')") && app.includes('setPromoOpen(false)'))
  check('App — 이벤트 화면 렌더 hidden={tab !== \'events\'}', app.includes("<EventsScreen") && app.includes("hidden={tab !== 'events'}"))
  check('App — 지갑·예측 탭 이동', app.includes("setTab('wallet')") && app.includes("setTab('predict')"))
}

/* ------------------------------------------------------------ 6. i18n ko/en 대칭 */

{
  const koKeys = Object.keys(DICTIONARY.ko).filter((k) => k.startsWith('events.'))
  const enKeys = Object.keys(DICTIONARY.en).filter((k) => k.startsWith('events.'))
  check('events.* 키 25개 이상', koKeys.length >= 25, koKeys.length)
  eq('events.* 키 ko/en 완전 대칭', [...koKeys].sort(), [...enKeys].sort())
  for (const key of koKeys) {
    check(`${key} — ko/en 모두 비어 있지 않음`, Boolean(DICTIONARY.ko[key]?.trim()) && Boolean(DICTIONARY.en[key]?.trim()), [DICTIONARY.ko[key], DICTIONARY.en[key]])
  }
  check('events.* 한국어에 페이백·% 문구 없음', !koKeys.some((k) => /페이백|25\s*%/.test(DICTIONARY.ko[k])), koKeys.filter((k) => /페이백|25\s*%/.test(DICTIONARY.ko[k])))
  for (const key of [
    'events.promoTitle', 'events.promoDesc', 'events.promoCta', 'events.hideToday', 'events.close',
    'events.sheetTitle', 'events.entry', 'events.entryHint',
    'events.drop.title', 'events.drop.desc', 'events.drop.ctaWeb', 'events.drop.ctaPwa',
    'events.pwa.title', 'events.pwa.desc', 'events.pwa.cta', 'events.pwa.eligible',
    'events.blofin.title', 'events.blofin.desc', 'events.blofin.cta',
    'events.predict.title', 'events.predict.desc', 'events.predict.cta',
  ]) {
    check(`i18n ko/en: ${key}`, Boolean(DICTIONARY.ko[key]) && Boolean(DICTIONARY.en[key]))
  }
  setLang('ko')
  const ko = [t('events.hideToday'), t('events.close'), t('events.promoCta'), t('events.blofin.desc', { code: 'Anbdht' })]
  eq('한국어 문구', ko, ['오늘 하루 보지 않기', '닫기', '이벤트 모아보기', '추천코드 Anbdht · 가입하고 API를 연동하면 실잔고·실체결을 한눈에'])
  setLang('en')
  const en = [t('events.hideToday'), t('events.close'), t('events.promoCta')]
  check('영어 문구 전환', en.every((s) => s.length > 0 && !/[가-힣]/.test(s)), en)
  setLang('ko')
}

/* ------------------------------------------------------------ 7. 기존 기능 회귀 가드 */

{
  // v0.18.1 프사 컬러 유지 · 빈 화면 모노 라인
  check('v0.18.1 — .avatar--photo filter none', block(css, '.avatar--photo').includes('filter: none;'))
  check('v0.18.1 — EmptyState 모노 아이콘 1.6px', existsSync('src/components/EmptyState.tsx') && read('src/components/EmptyState.tsx').includes('export const EMPTY_ICON_STROKE = 1.6'))
  check('v0.18.1 — v170 이 styles.css 마지막 import', [...stylesEntry.matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1]).pop() === 'v170-monochrome.css')

  // v0.19.0 BloFin 전면 복귀 — 추천코드 Anbdht · 페이백·% 문구 0 · AlphaX 제거
  const wallet = read('src/components/WalletScreen.tsx')
  const referral = read('src/lib/exchanges/blofinReferral.ts')
  check('v0.19.0 — 지갑 BloFin 카드 유지', wallet.includes('data-bfba-card') && wallet.includes('BLOFIN_REFERRAL_CODE') && !wallet.includes('AlphaXUidCard'))
  check('v0.19.0 — 추천코드 Anbdht 유지', referral.includes("BLOFIN_REFERRAL_CODE = 'Anbdht'") && referral.includes('https://www.blofin.cloud/register?referral_code=Anbdht'))
  check('v0.19.0 — blofinReferral.ts 페이백 % 없음', !/25\s*%|페이백/.test(referral))
  check('v0.19.0 — i18n alphax 키 제거 · events.blofin 키 유지', !Object.keys(DICTIONARY.ko).some((key) => key.startsWith('alphax.')) && Boolean(DICTIONARY.ko['events.blofin.title']) && Boolean(DICTIONARY.en['events.blofin.title']))

  // v0.17.3 알림 복귀 · 관리자 투표 명단
  check('v0.17.3 — SW 알림 클릭 복귀 신호', read('public/sw.js').includes('GROON_PUSH_OPEN') && read('src/hooks/feed/resume.ts').includes('GROON_PUSH_OPEN'))
  check('v0.17.3 — 관리자 전용 투표 참여자 명단', read('src/components/PollCard.tsx').includes('adminViewers'))

  // v0.17.2 등락률 배지 · v0.17.1 지갑 넘침 · v0.17.0 토큰
  check('v0.17.2 — 등락률 배지 슬림 유지', css.includes('height: 20px'))
  check('v0.17.1 — overflow-x clip 유지', css.includes('overflow-x: clip'))
  check('v0.17.0 — 모노크롬 토큰 유지', css.includes('--bg: #ffffff;') && css.includes('--text: #0d0d0d;') && css.includes('--hairline: #eaeaea;'))

  // v0.16.7 i18n · v0.16.6 쉬운/프로 차트 · v0.16.5 PWA 5,000P
  check('v0.16.7 — i18n 사전 ko/en 유지', Object.keys(DICTIONARY.ko).length > 500 && Object.keys(DICTIONARY.en).length > 500)
  check('v0.16.6 — 쉬운/프로 차트 유지', existsSync('src/lib/chartMode.ts') && existsSync('src/components/EasyChartView.tsx') && existsSync('src/components/PriceChart.tsx'))
  const pwa = read('src/lib/pwaBonus.ts')
  check('v0.16.5 — PWA 5,000P 보상 유지', pwa.includes('PWA_BONUS_POINTS = 5000') && pwa.includes('PWA_BONUS_EVENT_COPY'))

  // 기존 이벤트 시트·배너 보존
  check('기존 EventSheet·피드 이벤트 배너 유지', existsSync('src/components/EventSheet.tsx') && read('src/components/FeedScreen.tsx').includes('<EventSheet'))
}

/* ------------------------------------------------------------ 8. 버전 · 빌드 산출물 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.0', pkg.version, '0.19.0')
  check('test 스크립트에 test:v182 포함', pkg.scripts.test.includes('test:v182'))
  check('test:v182 스크립트 등록', pkg.scripts['test:v182']?.includes('tests/v182-events.test.ts') ?? false)

  const html = read('index.html')
  check('index.html — groon-version 0.19.0', html.includes('<meta name="groon-version" content="0.19.0" />'))
  check('public/sw.js — 캐시 groon-v0.19.0', read('public/sw.js').includes("const CACHE = 'groon-v0.19.0'"))
  check('public/manifest.json — version 0.19.0', read('public/manifest.json').includes('"version": "0.19.0"'))

  check('docs/sw.js — 캐시 groon-v0.19.0', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.19.0'"))
  check('docs/index.html — groon-version 0.19.0', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.19.0"'))
  check('docs/manifest.json — version 0.19.0', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.19.0"'))
  for (const name of ['drop-05sol.webp', 'pwa-5000p.webp', 'blofin-connect.webp', 'predict-demo.webp']) {
    check(`docs/events/${name} — 빌드 번들 포함`, existsSync(`docs/events/${name}`) && readFileSync(`docs/events/${name}`).length > 10_000)
  }

  if (existsSync('docs/assets')) {
    const assets = readdirSync('docs/assets')
    const builtCss = assets.find((name) => name.startsWith('index-') && name.endsWith('.css'))
    check('docs/assets — 빌드 CSS 에 .promo-modal-card · .event-card', Boolean(builtCss) && read(`docs/assets/${builtCss}`).includes('.promo-modal-card') && read(`docs/assets/${builtCss}`).includes('.event-card-media'))
    const builtJs = assets.find((name) => name.startsWith('index-') && name.endsWith('.js'))
    const js = builtJs ? read(`docs/assets/${builtJs}`) : ''
    check('docs/assets — 빌드 JS 에 모달·이벤트 화면 데이터 속성', js.includes('data-event-promo-modal') && js.includes('data-events-screen') && js.includes('data-event-card'))
    check('docs/assets — 빌드 JS 에 events 경로', js.includes('./events/drop-05sol.webp') && js.includes('./events/predict-demo.webp'))
    check('docs/assets — 빌드 JS 에 localStorage 키', js.includes('tcapp.eventModalHideDate.v1'))
  } else {
    check('docs/assets 존재', false)
  }
}

if (failures > 0) {
  console.error(`\nv0.19.0 events: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.0 events: ${checks} checks passed`)
