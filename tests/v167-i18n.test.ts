/* Groon v0.19.0 — 🌐 한/영 자동 전환(i18n) 배포
 *
 *  ① src/lib/i18n.ts — 외부 라이브러리 0 · localStorage 키 `tcapp.lang.v1` ·
 *     navigator.language 자동 감지(ko* → ko, 그 외 → en) · t(key, params) · useI18n 훅 · html lang 동기화
 *  ② 사전 — 한국어는 v0.16.6 기존 문구 100% 보존, 영어는 짧은 크립토 커뮤니티 톤 · ko/en 키 완전 일치
 *  ③ 순수 모듈 로컬라이즈 — chartMode.easyTimeframeOptions / buildEasySummary · pwaBonus* · uidVerificationSummary ·
 *     connectionStatusLabel · tradePrivacyHint · paperCloseLabel · marketKindLabel · buildMarketBriefing · buildActivityLines
 *  ④ 화면 — 하단 5탭 · 차트 [쉬운|프로] · 쉬운 요약/롱숏 · 무료 데모 카드/시트 · PWA 5,000P 배너/시트 ·
 *     피드/예측/지갑/설정 핵심 문구 · 설정 탭 언어 토글(한국어/English) · html lang 동기화
 *  ⑤ 버전: package.json 0.19.2 · sw.js 캐시 groon-v0.19.2 · test:v167 등록
 */
import { existsSync, readFileSync } from 'node:fs'
import {
  DICTIONARY,
  LANG_KEY,
  LANG_EVENT,
  detectLang,
  getLang,
  isLang,
  readLang,
  setLang,
  subscribeLang,
  syncDocumentLang,
  t,
  timeframeLabel,
  useI18n,
  writeLang,
  type Lang,
} from '../src/lib/i18n'
import { buildEasySummary, easyTimeframeOptions, EASY_TIMEFRAME_OPTIONS } from '../src/lib/chartMode'
import {
  PWA_BONUS_BANNER_TEXT,
  PWA_BONUS_SHEET_TITLE,
  PWA_BONUS_TOAST,
  pwaBonusBannerText,
  pwaBonusEventCopy,
  pwaBonusRewardHeadline,
  pwaBonusSheetNote,
  pwaBonusSheetTitle,
  pwaBonusToast,
} from '../src/lib/pwaBonus'
import { uidVerificationSummary } from '../src/lib/uidVerification'
import { connectionStatusLabel } from '../src/lib/exchanges/blofinConnection'
import { tradePrivacyHint } from '../src/lib/privacy'
import { paperCloseLabel } from '../src/lib/paper'
import { marketKindLabel } from '../src/hooks/usePredictionShortcut'
import { buildMarketBriefing } from '../src/lib/briefing'
import { buildActivityLines } from '../src/lib/activity'
import type { FeedItem } from '../src/lib/types'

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
  map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

/* ------------------------------------------------------------ 1. 상수 · 자동 감지 · 저장소 */

{
  eq('localStorage 키 = tcapp.lang.v1', LANG_KEY, 'tcapp.lang.v1')
  eq('언어 이벤트 이름', LANG_EVENT, 'tcapp:lang')
  check('isLang 은 ko/en 만 허용', isLang('ko') && isLang('en') && !isLang('KO') && !isLang('ja') && !isLang(null))

  eq('ko-KR → ko', detectLang('ko-KR'), 'ko')
  eq('ko → ko', detectLang('ko'), 'ko')
  eq('ko-KP → ko', detectLang('ko-KP'), 'ko')
  eq('en-US → en', detectLang('en-US'), 'en')
  eq('en-GB → en', detectLang('en-GB'), 'en')
  eq('ja-JP → en', detectLang('ja-JP'), 'en')
  eq('zh-CN → en', detectLang('zh-CN'), 'en')
  eq('빈 문자열 → en', detectLang(''), 'en')

  const s = new FakeStorage()
  eq('저장 없음 + ko-KR → ko', readLang(s, 'ko-KR'), 'ko')
  eq('저장 없음 + en-US → en', readLang(s, 'en-US'), 'en')
  s.setItem(LANG_KEY, 'en')
  eq('저장 en 이 브라우저 ko 보다 우선', readLang(s, 'ko-KR'), 'en')
  s.setItem(LANG_KEY, 'ko')
  eq('저장 ko 이 브라우저 en 보다 우선', readLang(s, 'en-US'), 'ko')
  s.setItem(LANG_KEY, 'weird')
  eq('잘못된 저장값은 무시하고 자동 감지', readLang(s, 'en-US'), 'en')
  eq('storage 없음 + en-US → en', readLang(null, 'en-US'), 'en')

  const w = new FakeStorage()
  check('writeLang(en) 성공', writeLang('en', w))
  eq('저장 키 그대로', w.getItem(LANG_KEY), 'en')
  check('writeLang(ko) 덮어쓰기', writeLang('ko', w))
  eq('덮어쓴 값', w.getItem(LANG_KEY), 'ko')
  check('저장소 없음 → false', !writeLang('en', null))
  const broken = {
    getItem(): string | null {
      throw new Error('blocked')
    },
    setItem(): void {
      throw new Error('blocked')
    },
  }
  eq('차단 저장소 → 자동 감지', readLang(broken, 'ko-KR'), 'ko')
  check('차단 저장소 write → false', !writeLang('en', broken))
}

/* ------------------------------------------------------------ 2. 사전 · t() */

{
  const koKeys = Object.keys(DICTIONARY.ko).sort()
  const enKeys = Object.keys(DICTIONARY.en).sort()
  eq('ko/en 키 집합 완전 일치', koKeys, enKeys)
  check('사전이 충분히 큼(500+ 키)', koKeys.length >= 500, koKeys.length)

  eq('한국어 기본값 — 피드', t('tab.feed', undefined, 'ko'), '피드')
  eq('한국어 기본값 — 예측', t('tab.predict', undefined, 'ko'), '예측')
  eq('한국어 기본값 — 차트', t('tab.chart', undefined, 'ko'), '차트')
  eq('한국어 기본값 — 이벤트', t('tab.events', undefined, 'ko'), '이벤트')
  eq('한국어 기본값 — 지갑', t('tab.wallet', undefined, 'ko'), '지갑')
  eq('한국어 기본값 — 설정', t('tab.settings', undefined, 'ko'), '설정')
  eq('영어 — Feed/Predict/Chart/Events/Wallet/Settings', [
    t('tab.feed', undefined, 'en'),
    t('tab.predict', undefined, 'en'),
    t('tab.chart', undefined, 'en'),
    t('tab.events', undefined, 'en'),
    t('tab.wallet', undefined, 'en'),
    t('tab.settings', undefined, 'en'),
  ], ['Feed', 'Predict', 'Chart', 'Events', 'Wallet', 'Settings'])

  eq('차트 모드 — 쉬운/프로', [t('chart.easy', undefined, 'ko'), t('chart.pro', undefined, 'ko')], ['쉬운', '프로'])
  eq('차트 모드 — Easy/Pro', [t('chart.easy', undefined, 'en'), t('chart.pro', undefined, 'en')], ['Easy', 'Pro'])
  eq('큰 버튼 — 오를 것 같다 (롱)', [
    t('easy.longTitle', undefined, 'ko'),
    t('easy.longTag', undefined, 'ko'),
    t('easy.shortTitle', undefined, 'ko'),
    t('easy.shortTag', undefined, 'ko'),
  ], ['오를 것 같다', '(롱)', '내릴 것 같다', '(숏)'])
  check('영어 큰 버튼 — Up/Down 문구', /up/i.test(t('easy.longTitle', undefined, 'en')) && /down/i.test(t('easy.shortTitle', undefined, 'en')))
  eq('설정 언어 섹션', t('set.languageLabel', undefined, 'ko'), '언어 (Language)')
  eq('영어 설정 언어 섹션', t('set.languageLabel', undefined, 'en'), 'Language')

  eq('파라미터 치환', t('live.online', { count: 12 }, 'ko'), '12명 접속')
  eq('영어 파라미터 치환', t('live.online', { count: 12 }, 'en'), '12 online')
  eq('모르는 키는 키 그대로', t('no.such.key', undefined, 'en'), 'no.such.key')
  eq('한국어 24h 표기 그대로', t('easy.24h', undefined, 'ko'), '24시간')
  eq('영어 24h 표기', t('easy.24h', undefined, 'en'), '24h')
  eq('타임프레임 — 한국어 1시간/1일/1주', [
    timeframeLabel('1h', 'ko'),
    timeframeLabel('1d', 'ko'),
    timeframeLabel('1w', 'ko'),
  ], ['1시간', '1일', '1주'])
  eq('타임프레임 — 영어 1H/1D/1W', [
    timeframeLabel('1h', 'en'),
    timeframeLabel('1d', 'en'),
    timeframeLabel('1w', 'en'),
  ], ['1H', '1D', '1W'])
  eq('타임프레임 — 5분/1개월', [timeframeLabel('5m', 'ko'), timeframeLabel('1M', 'en')], ['5분', '1M'])
}

/* ------------------------------------------------------------ 3. 런타임 setLang · 구독 · html lang */

{
  eq('초기 언어 — readLang(null, navigator.language) 과 일치', getLang(), readLang(null, typeof navigator === 'undefined' ? undefined : navigator.language))
  const events: Lang[] = []
  let notified = 0
  const unsub = subscribeLang(() => {
    notified += 1
  })
  const onEvt = (event: Event) => events.push((event as CustomEvent).detail as Lang)
  ;(globalThis as unknown as { addEventListener?: unknown }).addEventListener?.('x', () => {})
  const target = new EventTarget()
  ;(globalThis as unknown as { window?: unknown }).window = target
  target.addEventListener(LANG_EVENT, onEvt)

  const fakeDoc = { documentElement: { lang: '' } }
  ;(globalThis as unknown as { document?: unknown }).document = fakeDoc
  syncDocumentLang('en')
  eq('syncDocumentLang → html lang=en', fakeDoc.documentElement.lang, 'en')

  eq('setLang(en) → en', setLang('en'), 'en')
  eq('getLang() en', getLang(), 'en')
  eq('html lang=en 동기화', fakeDoc.documentElement.lang, 'en')
  check('구독자에게 알림', notified === 1)
  eq('커스텀 이벤트 발행', events, ['en'])
  eq('기본 인자 t() 가 현재 언어(en) 사용', t('tab.chart'), 'Chart')

  setLang('ko')
  eq('setLang(ko) → ko', getLang(), 'ko')
  eq('html lang=ko 동기화', fakeDoc.documentElement.lang, 'ko')
  eq('구독 해제 후 알림 없음', (() => { unsub(); setLang('en'); return notified })(), 2)
  setLang('ko')
  ;(globalThis as unknown as { document?: unknown }).document = undefined
  ;(globalThis as unknown as { window?: unknown }).window = undefined
}

/* ------------------------------------------------------------ 4. 순수 모듈 로컬라이즈 */

{
  eq('쉬운 기간 라벨 ko', easyTimeframeOptions('ko').map((o) => o.label), ['1시간', '1일', '1주'])
  eq('쉬운 기간 라벨 en', easyTimeframeOptions('en').map((o) => o.label), ['1H', '1D', '1W'])
  eq('기존 EASY_TIMEFRAME_OPTIONS 한국어 불변', EASY_TIMEFRAME_OPTIONS.map((o) => o.label), ['1시간', '1일', '1주'])

  eq('요약 ko 기본값 불변', buildEasySummary({ changePct: 2.4, buyPct: 60 }), '오늘은 어제보다 오르는 중이에요. 매수세가 조금 더 강해요.')
  eq('요약 ko 하락', buildEasySummary({ changePct: -2.4, buyPct: 40 }), '오늘은 어제보다 내리는 중이에요. 매도세가 조금 더 강해요.')
  eq('요약 ko 변동성', buildEasySummary({ changePct: 7 }), '지금은 위아래로 크게 흔들리는 중이에요.')
  eq('요약 ko 로딩', buildEasySummary({ changePct: null }), '지금 시세를 불러오는 중이에요.')
  eq('요약 en 상승', buildEasySummary({ changePct: 2.4, buyPct: 60 }, 'en'), "It's up from yesterday. Buyers have a slight edge.")
  eq('요약 en 하락', buildEasySummary({ changePct: -2.4, buyPct: 50 }, 'en'), "It's down from yesterday. Buyers and sellers are about even.")
  eq('요약 en 변동성', buildEasySummary({ changePct: 7 }, 'en'), "It's swinging sharply both ways right now.")
  check('요약 en 에 한국어가 없음', !/[가-힣]/.test(buildEasySummary({ changePct: 2.4, fundingPct: 0.01, trend: 'up' }, 'en')))

  eq('PWA 배너 한국어 = 기존 상수', pwaBonusBannerText('ko'), PWA_BONUS_BANNER_TEXT)
  eq('PWA 시트 제목 한국어 = 기존 상수', pwaBonusSheetTitle('ko'), PWA_BONUS_SHEET_TITLE)
  eq('PWA 토스트 한국어 = 기존 상수', pwaBonusToast('ko'), PWA_BONUS_TOAST)
  eq('PWA 이벤트 문구 ko', pwaBonusEventCopy('ko'), '총 0.5 SOL 랜덤 드랍 응모')
  check('PWA 영어 배너 — 5,000P 포함 · 한국어 없음', pwaBonusBannerText('en').includes('5,000P') && !/[가-힣]/.test(pwaBonusBannerText('en')))
  check('PWA 영어 헤드라인/시트/노트/토스트 — 한국어 없음', [
    pwaBonusRewardHeadline('en'),
    pwaBonusSheetTitle('en'),
    pwaBonusSheetNote('en'),
    pwaBonusToast('en'),
    pwaBonusEventCopy('en'),
  ].every((s) => s.includes('5,000P') || s.includes('0.5 SOL')) && [pwaBonusRewardHeadline('en'), pwaBonusSheetTitle('en'), pwaBonusSheetNote('en'), pwaBonusToast('en'), pwaBonusEventCopy('en')].every((s) => !/[가-힣]/.test(s)))

  eq('UID 요약 ko 기본', uidVerificationSummary({ status: 'pending', uid: '123' }), '심사 중 (UID 123)')
  eq('UID 요약 en', uidVerificationSummary({ status: 'verified', uid: '123' }, 'en'), 'Verified · Badge applied (UID 123)')
  eq('UID 요약 null en', uidVerificationSummary(null, 'en'), 'Not verified')

  eq('연동 상태 ko 기본', connectionStatusLabel(null), '미연동')
  eq('연동 상태 en', [
    connectionStatusLabel(null, 'en'),
    connectionStatusLabel({ exchange: 'blofin', status: 'connected', keyLabel: null, lastSyncAt: null, lastSyncStatus: null, updatedAt: 0 }, 'en'),
  ], ['Not linked', 'Connected'])

  eq('프라이버시 힌트 ko 기본', tradePrivacyHint(true).startsWith('켜짐'), true)
  check('프라이버시 힌트 en — 한국어 없음', !/[가-힣]/.test(tradePrivacyHint(true, 'en')) && !/[가-힣]/.test(tradePrivacyHint(false, 'en')))

  eq('모의 종료 라벨 ko 기본', [paperCloseLabel('tp'), paperCloseLabel('sl'), paperCloseLabel('manual')], ['익절', '손절', '종료'])
  eq('모의 종료 라벨 en', [paperCloseLabel('tp', 'en'), paperCloseLabel('sl', 'en'), paperCloseLabel('manual', 'en')], ['Take profit', 'Stop loss', 'Closed'])

  eq('마켓 종류 라벨 ko 기본', [marketKindLabel('updown5'), marketKindLabel('updown15'), marketKindLabel('price_above'), marketKindLabel('x')], ['5분 예측', '15분 예측', '목표가 예측', '예측'])
  eq('마켓 종류 라벨 en', [marketKindLabel('updown5', 'en'), marketKindLabel('updown15', 'en'), marketKindLabel('price_above', 'en'), marketKindLabel('x', 'en')], ['5-min prediction', '15-min prediction', 'Price target', 'Prediction'])

  eq('브리핑 ko 기본 불변', buildMarketBriefing({ base: 'BTC', fundingPct: 0.012, changePct: 2.4, longCount: 68, shortCount: 32 }), 'BTC 펀딩 +0.012% · 24h +2.4% · 피드 롱 68% 쏠림')
  eq('브리핑 en', buildMarketBriefing({ base: 'BTC', fundingPct: 0.012, changePct: 2.4, longCount: 68, shortCount: 32 }, 'en'), 'BTC Funding +0.012% · 24h +2.4% · Feed 68% Long')
  eq('브리핑 en even', buildMarketBriefing({ base: 'SOL', fundingPct: 0, changePct: 0, longCount: 5, shortCount: 5 }, 'en'), 'SOL Funding 0.000% · 24h 0.0% · Feed Long·Short 50%')

  const items = [
    { id: 's1', kind: 'signal', author: 'A', instId: 'BTC-USDT-SWAP', side: 'long', leverage: 10, entry: 100, tp: 120, sl: 90, createdAt: 1, status: 'open' },
    { id: 'p1', kind: 'poll', author: 'B', question: 'lunch?', options: ['a', 'b'], createdAt: 2 },
  ] as unknown as FeedItem[]
  const koLines = buildActivityLines(items, {}, 10)
  const enLines = buildActivityLines(items, {}, 10, 'en')
  eq('활동 띠지 ko 기본 — 롱 10배', koLines[0].body, 'BTC 롱 10배')
  eq('활동 띠지 en — BTC Long 10x', enLines[0].body, 'BTC Long 10x')
  check('활동 띠지 en — 투표 문구 한국어 없음', !/[가-힣]/.test(enLines[1].body))
  eq('활동 띠지 en — 투표 문구', enLines[1].body, 'Poll "lunch?"')
  eq('활동 띠지 en — tail', enLines[1].tail, 'posted')
  eq('활동 띠지 빈 피드 ko fallback', buildActivityLines([], {}, 10)[0].body, '타점과 5분 예측이 실시간으로 올라와요')
  check('활동 띠지 빈 피드 en fallback', !/[가-힣]/.test(buildActivityLines([], {}, 10, 'en')[0].body))
}

/* ------------------------------------------------------------ 5. 화면 연결 (소스) */

{
  const i18n = read('src/lib/i18n.ts')
  check('i18n.ts — 외부 라이브러리 import 없음', !/from ['"](?!react['"])/.test(i18n.replace(/from 'react'/, '')))
  check('i18n.ts — useSyncExternalStore 훅', i18n.includes('useSyncExternalStore') && i18n.includes('export function useI18n'))
  check('i18n.ts — html lang 동기화', i18n.includes('document.documentElement.lang = lang'))

  const main = read('src/main.tsx')
  check('main.tsx — 초기 html lang 동기화', main.includes('document.documentElement.lang = getLang()'))

  const tabbar = read('src/components/TabBar.tsx')
  check('TabBar — i18n 훅 사용', tabbar.includes('useI18n()'))
  check('TabBar — 6탭 모두 사전 키', ['tab.feed', 'tab.predict', 'tab.chart', 'tab.events', 'tab.wallet', 'tab.settings'].every((k) => tabbar.includes(`'${k}'`)))
  check('TabBar — 동적 라벨 렌더', tabbar.includes('{t(item.labelKey)}'))

  const topbar = read('src/components/TopBar.tsx')
  check('TopBar — useI18n + 랭킹/로그인 번역', topbar.includes('useI18n()') && topbar.includes("t('topbar.rank')") && topbar.includes("t('topbar.login')"))

  const chart = read('src/components/ChartScreen.tsx')
  check('ChartScreen — useI18n', chart.includes('useI18n()'))
  check('ChartScreen — [쉬운 | 프로] 사전 라벨', chart.includes("t('chart.easy')") && chart.includes("t('chart.pro')") && chart.includes("t('chart.modeAria')"))
  check('ChartScreen — 타임프레임 바/시트 라벨 현지화', chart.includes('timeframeLabel('))

  const easy = read('src/components/EasyChartView.tsx')
  check('EasyChartView — useI18n + 요약 lang', easy.includes('useI18n()') && easy.includes('buildEasySummary({ changePct, fundingPct, buyPct, trend }, lang)'))
  check('EasyChartView — 기간/롱숏 버튼 t()', easy.includes("t(`easy.tf.${option.key}`)") && easy.includes("t('easy.longTitle')") && easy.includes("t('easy.shortTitle')"))
  check('EasyChartView — 기존 한국어 문구 주석 보존', easy.includes('오를 것 같다') && easy.includes('내릴 것 같다'))

  const demo = read('src/components/DemoPracticeCard.tsx')
  check('DemoPracticeCard — i18n 사용', demo.includes('useI18n()') && demo.includes("t('demo.cardTitle'") && demo.includes("t('demo.cardTitleFallback')") && demo.includes("t('common.open')"))

  const demosheet = read('src/components/DemoTradingSheet.tsx')
  check('DemoTradingSheet — i18n 사용(BloFin 데모 모드 포함)', demosheet.includes('useI18n()') && demosheet.includes("t('demo.sheetTitle')") && demosheet.includes("t('v170.freeAmount')") && demosheet.includes("t('demo.modeBlofin')"))
  check('DemoTradingSheet — 방향 안내 문구 유지 + 영어 분기', demosheet.includes('오를 것 같다고 골랐어요') && demosheet.includes('내릴 것 같다고 골랐어요') && demosheet.includes("t('demo.suggestTail'"))
  check('DemoTradingSheet — 롱/숏·청산 라벨', demosheet.includes("t('common.long')") && demosheet.includes("t('demo.closeBtn')"))

  const pwaBanner = read('src/components/PwaBonusBanner.tsx')
  check('PwaBonusBanner — 언어별 문구', pwaBanner.includes('pwaBonusBannerText(lang)') && pwaBanner.includes("t('pwa.bannerAria')") && pwaBanner.includes("t('pwa.dismissAria')"))
  const pwaSheet = read('src/components/PwaBonusSheet.tsx')
  check('PwaBonusSheet — 언어별 제목/보상/스텝', pwaSheet.includes('pwaBonusSheetTitle(lang)') && pwaSheet.includes('pwaBonusRewardHeadline(lang)') && pwaSheet.includes("t('pwa.installBtn')") && pwaSheet.includes("t('pwa.stepIos1')"))

  const settings = read('src/components/SettingsScreen.tsx')
  check('SettingsScreen — i18n + 언어 토글', settings.includes('useI18n()') && settings.includes('data-lang-switch'))
  check('SettingsScreen — 언어 선택 ko/en 버튼', settings.includes('data-lang-option="ko"') && settings.includes('data-lang-option="en"') && settings.includes("setLang('ko')") && settings.includes("setLang('en')"))
  check('SettingsScreen — 언어 라벨 키', settings.includes("t('set.languageLabel')") && settings.includes("t('set.sectionLanguage')"))
  check('SettingsScreen — 한국어 원문 리터럴 보존(추적 주석)', settings.includes('내 실체결 내역 숨기기') && settings.includes('거래소 UID 인증') && settings.includes('PWA_BONUS_EVENT_COPY'))

  const feed = read('src/components/FeedScreen.tsx')
  check('FeedScreen — i18n 사용', feed.includes('useI18n()') && feed.includes("t('feed.filterAria')") && feed.includes("t('feed.paperTitle')") && feed.includes("t('feed.deleteTitle')") && feed.includes("t('feed.placeholder')") && feed.includes("t('feed.newPosts')"))
  check('FeedScreen — 필터 라벨 키', feed.includes("labelKey: 'feed.filter.all'") && feed.includes("labelKey: 'feed.filter.following'"))
  check('FeedScreen — 빈 상태 번역', feed.includes("t('feed.empty.all')") && feed.includes("t('feed.emptyHint.signal')"))
  check('FeedScreen — 기존 PWA/Install 배너 줄 유지', feed.includes('{authed ? <PwaBonusBanner mode={clientMode} authed={authed} discordId={discordId} /> : <InstallBanner mode={clientMode} />}'))

  const predict = read('src/components/PredictScreen.tsx')
  check('PredictScreen — i18n 사용', predict.includes('useI18n()') && predict.includes("t('predict.title')") && predict.includes("t('predict.onlyLive')") && predict.includes("t('predict.jackpot')") && predict.includes("t('predict.solExchange')"))
  check('PredictScreen — 카테고리 라벨 키', predict.includes("labelKey: 'predict.filter.crypto'") && predict.includes("labelKey: 'predict.filter.macro'"))
  check('PredictScreen — 빈 상태/로딩', predict.includes("t('predict.loading')") && predict.includes("t('predict.emptyLive')") && predict.includes("t('predict.emptyOpen')"))

  const wallet = read('src/components/WalletScreen.tsx')
  check('WalletScreen — i18n 사용', wallet.includes('useI18n()') && wallet.includes("t('wallet.title')") && wallet.includes("t('wallet.myPoints')") && wallet.includes("t('wallet.todayMission')"))
  check('WalletScreen — 데모/빈 상태 · BloFin 카드(v0.19.0)', wallet.includes("t('wallet.demoTitle')") && wallet.includes("t('wallet.noHistory')") && wallet.includes("t('wallet.blofinKicker')") && !wallet.includes('AlphaX'))

  const auth = read('src/components/AuthSheet.tsx')
  check('AuthSheet — i18n 사용', auth.includes('useI18n()') && auth.includes("t('auth.title')") && auth.includes("t('auth.continue')") && auth.includes("t('auth.browse')"))
  const picker = read('src/components/CoinPicker.tsx')
  check('CoinPicker — i18n 사용', picker.includes('useI18n()') && picker.includes("t('picker.searchAria')") && picker.includes("t('picker.noResults')"))
  const sig = read('src/components/SignalCard.tsx')
  check('SignalCard — i18n 사용', sig.includes('useI18n()') && sig.includes("t('sig.follow')") && sig.includes("t('sig.manage')") && sig.includes("t('sig.myPaper')"))
  const chat = read('src/components/ChatRow.tsx')
  check('ChatRow — i18n 사용', chat.includes('useI18n()') && chat.includes("t('chat.delete')") && chat.includes("t('chat.save')"))
  const poll = read('src/components/PollCard.tsx')
  check('PollCard — i18n 사용', poll.includes('useI18n()') && poll.includes("t('poll.tapToVote')") && poll.includes("t('poll.participants'"))
  const brief = read('src/components/MarketBriefing.tsx')
  check('MarketBriefing — lang 전달', brief.includes('useMarketBriefing({ instId, active, items, fundingPct, lang })'))
}

/* ------------------------------------------------------------ 6. 버전 · 배포 산출물 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.2', pkg.version, '0.19.2')
  check('test 스크립트에 test:v167 포함', pkg.scripts.test.includes('test:v167'))
  check('test:v167 스크립트', pkg.scripts['test:v167']?.includes('tests/v167-i18n.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.19.2', read('public/sw.js').includes("const CACHE = 'groon-v0.19.2'"))
  check('index.html — groon-version 0.19.0', read('index.html').includes('<meta name="groon-version" content="0.19.2" />'))
  check('public/manifest.json — version 0.19.0', read('public/manifest.json').includes('"version": "0.19.2"'))
  check('docs/index.html 존재', existsSync('docs/index.html'))
  check('docs/sw.js 존재', existsSync('docs/sw.js'))
}

if (failures > 0) {
  console.error(`\nv0.19.0 i18n: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.0 i18n: ${checks} checks passed`)
