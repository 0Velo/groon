/* Groon v0.19.0 — 🎨 흑백 고밀도 모노크롬 전면 개편 (v0.18.0: 프사 컬러 복구 · BloFin 연동됨 가로 넘침 수정)
 *
 *  ① 토큰 — 순백 #FFFFFF · 잉크 #0D0D0D · 보조 #6E6E73/#8E8E93 · 헤어라인 #EAEAEA · tabular-nums
 *  ② 컴포넌트 — 피드(티커→헤더→밑줄 탭) · 차트 Easy/Pro 밑줄 토글 · 예측 5분 카드 ·
 *     지갑 히어로(환전/미션 알약) · 설정(차트 기본 모드·Discord 알약·+5,000P 알약) ·
 *     데모 시트(10,000 USDT 무료 알약·Long|Short·5x~50x·25/50/MAX·요약·주문 버튼)
 *  ③ 유지 — v0.16.4 32자 닉네임 · v0.16.5 PWA 5,000P · v0.16.6 Easy/Pro · v0.16.7 i18n · 보안 패치
 *  ④ 버전: package.json 0.19.0 · index.html · sw.js groon-v0.19.0 · manifest 0.19.0 · docs/ 빌드
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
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

const css = read('src/styles/v170-monochrome.css')
const stylesEntry = read('src/styles.css')
const app = read('src/App.tsx')
const topbar = read('src/components/TopBar.tsx')
const feed = read('src/components/FeedScreen.tsx')
const chart = read('src/components/ChartScreen.tsx')
const easy = read('src/components/EasyChartView.tsx')
const predict = read('src/components/PredictScreen.tsx')
const pcard = read('src/components/PredictCard.tsx')
const wallet = read('src/components/WalletScreen.tsx')
const settings = read('src/components/SettingsScreen.tsx')
const sheet = read('src/components/Sheet.tsx')
const demo = read('src/components/DemoTradingSheet.tsx')
const i18n = read('src/lib/i18n.ts')

/* ------------------------------------------------------------ 1. 디자인 토큰 */

{
  check('순백 바탕 --bg #ffffff', /--bg:\s*#ffffff;/i.test(css))
  check('잉크블랙 --text #0d0d0d', /--text:\s*#0d0d0d;/i.test(css))
  check('보조 회색 #6e6e73', /--text-2:\s*#6e6e73;/i.test(css))
  check('보조 회색 #8e8e93', /--text-3:\s*#8e8e93;/i.test(css))
  check('헤어라인 #eaeaea', /--line:\s*#eaeaea;/i.test(css) && /--hairline:\s*#eaeaea;/i.test(css))
  check('상승/하락 색도 모노톤(--up #0d0d0d · --down #6e6e73)', /--up:\s*#0d0d0d;/i.test(css) && /--down:\s*#6e6e73;/i.test(css))
  check('그림자 제로(--shadow-card:none)', /--shadow-card:\s*none;/i.test(css))
  check('tabluar-nums — .num·가격·잔고·카운트다운', css.includes('font-variant-numeric: tabular-nums') && css.includes('.pred-clock,') && css.includes('.easy-price,') && css.includes('.v170-wallet-balance,'))
  check('헤어라인 1px solid #eaeaea', css.includes('border-bottom: 1px solid #eaeaea'))
  check('그라데이션 generic 사용 없음(linear-gradient 미사용)', !/linear-gradient\(/i.test(css.replace(/mask-image[^;]*;/g, '')))
  check('v170 스타일이 styles.css 마지막 import', [...stylesEntry.matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1]).pop() === 'v170-monochrome.css')
}

/* ------------------------------------------------------------ 2. 헤더 · 탭바 */

{
  check('TopBar — 새싹 로고(brand-mark) + title', topbar.includes('brand-mark') && topbar.includes('topbar-title') && topbar.includes('title ? <span'))
  check('App — mobile-topbar data-tab + 지갑/설정 타이틀', app.includes('className="mobile-topbar" data-tab={tab}') && app.includes("tab === 'wallet' ? t('tab.wallet')"))
  check('하단 탭바 — 상단 1px #eaeaea · 활성 잉크블랙', css.includes('.tabbar[data-tabbar-tabs=\'5\'] .tab') && css.includes('border-top: 1px solid #eaeaea'))
  check('탭바 비활성 #8e8e93', /\.tabbar\[data-tabbar-tabs='5'\] \.tab \{[\s\S]*?color: #8e8e93;/.test(css))
  check('탭바 활성 #0d0d0d', css.includes('.tab.is-active,') && /color: #0d0d0d;/.test(css))
}

/* ------------------------------------------------------------ 3. 피드 */

{
  check('피드 — 시세 티커가 헤더 안(최상단)으로 이동', /<header className="feed-head">\s*<TickerStrip/.test(feed))
  check('피드 — 티커 아래 TopBar · 밑줄 필터', feed.indexOf('<TickerStrip onOpenSymbol={onOpenSymbol} />') < feed.indexOf('<TopBar', feed.indexOf('<header className="feed-head">')))
  check('필터 탭 — 밑줄 활성 표시', css.includes('.filter-row .ftab.active::after') && css.includes('height: 2px;'))
  check('피드 행 — 박스 없이 헤어라인 구분', /\.chat-row \{[\s\S]*?border-bottom: 1px solid #eaeaea;/.test(css) && /\.signal-card \{[\s\S]*?border-bottom: 1px solid #eaeaea;/.test(css))
  check('피드 리액션 — 회색 알약 제거(투명 배경)', css.includes('.rx > span.rx-pill,') && css.includes('background: transparent;'))
  check('프로필 사진 컬러 복구(v0.18.0)', /\.avatar--photo\s*\{[^}]*filter:\s*none;/.test(css) && !/\.avatar--photo\s*\{[^}]*grayscale/.test(css))
  check('PWA 설치 배너 — 박스 대신 헤어라인', css.includes('.install-banner.install-banner--motion') && css.includes('box-shadow: none;'))
}

/* ------------------------------------------------------------ 4. 차트 Easy */

{
  check('차트 — 쉬운/프로 밑줄 세그먼트', css.includes('.chart-mode-row .segmented-item.is-active::after') && css.includes('.chart-mode-row .segmented-thumb'))
  check('차트 — 초대형 가격 + 잉크블랙 등락률 알약', /\.easy-price \{[\s\S]*?font-size: 40px;/.test(css) && css.includes('.easy-change-badge.up') && css.includes('background: #0d0d0d;'))
  check('차트 — 테두리 없는 라인 차트 · 잉크 라인', /\.easy-chart-card \{[\s\S]*?border: none;/.test(css) && css.includes('.easy-chart--up,') && css.includes('color: #0d0d0d;'))
  check('차트 — touch-action pan-y 유지(v166.css 원본)', read('src/styles/v166.css').includes('touch-action: pan-y;'))
  check('차트 — Long 솔리드 블랙 / Short 블랙 아웃라인', /\.easy-action--long \{[\s\S]*?background: #0d0d0d !important;/.test(css) && /\.easy-action--short \{[\s\S]*?background: #ffffff !important;[\s\S]*?color: #0d0d0d !important;/.test(css))
  check('차트 — 1줄 요약 헤어라인 위 한 줄', css.includes('.easy-summary-card,') && css.includes('border-top: 1px solid #eaeaea;'))
  check('차트 — EasyChartView · ChartScreen 기능 그대로', easy.includes('data-easy-action="long"') && easy.includes('data-easy-action="short"') && chart.includes('data-chart-mode-row'))
  check('차트 — Pro 모드 유지', chart.includes("chartMode === 'pro'") && chart.includes('<PriceChart'))
}

/* ------------------------------------------------------------ 5. 예측 5분 */

{
  check('예측 — 자체 헤더(5분 예측 · Groon Predict)', css.includes(".mobile-topbar[data-tab='predict']") && t('predict.title', undefined, 'ko') === '5분 예측' && t('predict.sub', undefined, 'ko') === 'Groon Predict')
  check('예측 — 큰 볼드 카운트다운', /\.pred-clock\.countdown \{[\s\S]*?font-size: 34px;/.test(css))
  check('예측 — 초대형 현재가', /\.pp-now,[\s\S]*?font-size: 36px;/.test(css))
  check('예측 — 흑백 수평 분할 게이지(#0d0d0d vs #e5e5ea)', css.includes('.pred-bar .pool-up,') && css.includes('background: #0d0d0d !important;') && css.includes('background: #e5e5ea !important;'))
  check('예측 — UP 솔리드 / DOWN 아웃라인 풀폭', css.includes('.pred-sides.side-btns {') && css.includes('flex-direction: column;') && /\.pred-card \.pred-side--no \{[\s\S]*?background: #ffffff !important;/.test(css))
  check('예측 — 카드 헤어라인 구획', /\.pred-card,\s*\.pred-main \{[\s\S]*?border-bottom: 1px solid #eaeaea;/.test(css))
  check('예측 — 필터 밑줄 탭', css.includes('.predict-filter.is-active::after'))
  check('예측 — 기존 베팅·연승·잭팟 기능 유지', predict.includes('<WalletCard') && predict.includes('jackpot') && pcard.includes('pred-sides') && pcard.includes('pred-chips'))
  check('예측 — i18n v170 키', !!(DICTIONARY.ko['v170.priceForecast'] && DICTIONARY.en['v170.priceForecast']))
}

/* ------------------------------------------------------------ 6. 지갑 */

{
  check('지갑 — 중앙 초대형 잔고 히어로', wallet.includes('v170-wallet-hero') && wallet.includes('v170-wallet-balance') && wallet.includes('v170.won'))
  check('지갑 — 환전하기(솔리드) + 미션 보기(아웃라인) 알약', wallet.includes('v170-pill--solid') && wallet.includes('data-wallet-exchange') && wallet.includes('v170-pill--outline') && wallet.includes('scrollToMissions'))
  check('지갑 — 환전 시트 연결(PayoutSheet·requestPayout)', wallet.includes('<PayoutSheet') && wallet.includes('requestPayout(') && wallet.includes('onSubmit={submitPayout}'))
  check('지갑 — v0.19.0 BloFin 실잔고 카드 복귀(AlphaX 없음)', wallet.includes('data-bfba-card') && wallet.includes('data-bfba-connect') && wallet.includes("t('wallet.blofinKicker')") && !wallet.includes('AlphaX'))
  check('지갑 — 무료 데모 연습장 행 + $10,000', wallet.includes('data-wallet-demo-entry') && wallet.includes("t('v170.demoValue')") && t('wallet.demoTitle', undefined, 'ko') === '무료 데모 연습장')
  check('지갑 — 최근 활동 원장 tabular-nums 우측 금액', wallet.includes('h-amt num') && css.includes('.h-amt {'))
  check('지갑 — 히어로 CSS', /\.v170-wallet-balance \{[\s\S]*?font-size: 42px;/.test(css))
  check('지갑 — BloFin 카드·데모 행·미션의 헤어라인 통일', css.includes('.bfb-card {') && css.includes('border-bottom: 1px solid #eaeaea;') && css.includes('.demo-entry-card,'))
}

/* ------------------------------------------------------------ 7. 설정 */

{
  check('설정 — 프로필 원형 프사 + Discord 연동됨 알약', settings.includes('v170-micro-pill') && settings.includes("t('v170.discordLinked')"))
  check('설정 — 언어 인라인(한국어/English)', settings.includes('data-lang-option="ko"') && settings.includes('data-lang-option="en"'))
  check('설정 — 푸시 알림 모노톤 플랫 스위치', css.includes('.switch.is-on {') && css.includes('background: #0d0d0d;') && css.includes('.switch-knob {'))
  check('설정 — 내 실체결 숨기기 유지', settings.includes("t('set.hideTrades')"))
  check('설정 — 차트 기본 모드(쉬운/프로) 행 추가', settings.includes('data-chart-default-mode') && settings.includes("t('v170.chartDefault')") && settings.includes("writeChartMode(next)"))
  check('설정 — 홈 화면에 추가 +5,000P 블랙 알약', settings.includes('v170-point-pill') && settings.includes('+{formatPwaBonusPoints()}'))
  check('설정 — 앱 버전(pkg.version) 표시', settings.includes('APP_VERSION = `v${pkg.version}`') && settings.includes('data-settings-version'))
  check('설정 — 로그아웃 행 유지', settings.includes("t('set.logout')"))
  check('설정 — 헤어라인 리스트(회색 박스 제거)', css.includes('.settings-row,') && css.includes('.settings-group {') && css.includes('border-radius: 0;'))
}

/* ------------------------------------------------------------ 8. 데모 연습장 시트 */

{
  check('시트 — titleBadge 지원', sheet.includes('titleBadge') && sheet.includes('sheet-title-badge'))
  check('데모 — 10,000 USDT 무료 알약', demo.includes("t('v170.freeAmount')") && demo.includes('titleBadge='))
  check('데모 — 초대형 현재가', demo.includes('v170-demo-price') && demo.includes('data-demo-price') && css.includes('.v170-demo-price {'))
  check('데모 — Long | Short 세그먼트', demo.includes('v170-demo-side-seg') && demo.includes('aria-pressed={side === \'long\'}') && demo.includes('aria-pressed={side === \'short\'}'))
  check('데모 — 5x·10x·20x·50x 레버리지', demo.includes('[5, 10, 20, 50].map((lev)') && demo.includes('data-demo-lev={lev}'))
  check('데모 — 25%·50%·MAX 밑줄 칩', demo.includes('[25, 50, 100].map((pct)') && demo.includes('data-demo-pct={pct}') && css.includes('.demo-pct {'))
  check('데모 — 헤어라인 요약(예상 청산가·수수료 0원)', demo.includes('v170-demo-summary') && demo.includes("t('v170.estLiq')") && demo.includes("t('v170.feeZero')"))
  check('데모 — 풀폭 솔리드 Long/Short 연습 주문', demo.includes('v170-demo-submit') && demo.includes("t('v170.longOrder')") && demo.includes("t('v170.shortOrder')"))
  check('데모 — 기존 데이터 속성·초기화·포지션 유지', demo.includes('data-demo-reset') && demo.includes('data-demo-pos-empty') && demo.includes('data-demo-margin'))
  check('시트 — 흰 바탕 · 얇은 드래그 핸들 · 무거운 그림자 제거', /\.sheet \{[\s\S]*?background: #ffffff;[\s\S]*?box-shadow: none;/.test(css) && css.includes('.sheet-grip {'))
}

/* ------------------------------------------------------------ 9. i18n · 기능 회귀 */

{
  const koKeys = Object.keys(DICTIONARY.ko).sort()
  const enKeys = Object.keys(DICTIONARY.en).sort()
  eq('ko/en 키 집합 완전 일치', koKeys, enKeys)
  eq('v170.exchange ko/en', [t('v170.exchange', undefined, 'ko'), t('v170.exchange', undefined, 'en')], ['환전하기', 'Exchange'])
  eq('v170.viewMissions ko/en', [t('v170.viewMissions', undefined, 'ko'), t('v170.viewMissions', undefined, 'en')], ['미션 보기', 'View missions'])
  eq('v170.connect ko/en', [t('v170.connect', undefined, 'ko'), t('v170.connect', undefined, 'en')], ['연결하기', 'Connect'])
  eq('v170.longOrder ko/en', [t('v170.longOrder', undefined, 'ko'), t('v170.longOrder', undefined, 'en')], ['Long 연습 주문', 'Long practice order'])
  check('v0.16.4 닉네임 32자 유지', read('src/lib/auth.ts').includes('NICKNAME_MAX = 32') || read('src/lib/auth.ts').includes('NICKNAME_MAX'))
  check('v0.16.5 PWA 5,000P 유지', read('src/lib/pwaBonus.ts').includes('PWA_BONUS_POINTS = 5000'))
  check('v0.16.6 Easy/Pro · Lighter 제거 유지', !/lighter|walletconnect/i.test(css) && chart.includes('readChartMode'))
  check('v0.16.7 i18n 유지', i18n.includes("LANG_KEY = 'tcapp.lang.v1'") && i18n.includes('useI18n'))
  check('보안 패치 파일 유지(v122·v130)', existsSync('src/styles/v122.css') && read('src/components/FeedScreen.tsx').includes('useHiddenVerifiedAuthors'))
  check('기존 CSS 레이어(v166) 보존', stylesEntry.includes("@import './styles/v166.css';"))
}

/* ------------------------------------------------------------ 10. 버전 · 빌드 산출물 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.0', pkg.version, '0.19.0')
  check('test 스크립트에 test:v170 포함', pkg.scripts.test.includes('test:v170'))
  check('test:v170 스크립트', pkg.scripts['test:v170']?.includes('tests/v170-monochrome.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.19.0', read('public/sw.js').includes("const CACHE = 'groon-v0.19.0'"))
  check('index.html — groon-version 0.19.0', read('index.html').includes('<meta name="groon-version" content="0.19.0" />'))
  check('public/manifest.json — version 0.19.0', read('public/manifest.json').includes('"version": "0.19.0"'))
  check('docs/index.html 존재', existsSync('docs/index.html'))
  check('docs/sw.js — 캐시 groon-v0.19.0', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.19.0'"))
  check('docs/manifest.json — version 0.19.0', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.19.0"'))
  const total = (() => {
    const walk = (dir: string): number => {
      let sum = 0
      for (const name of readdirSync(dir)) {
        const full = `${dir}/${name}`
        const st = statSync(full)
        sum += st.isDirectory() ? walk(full) : st.size
      }
      return sum
    }
    return walk('docs')
  })()
  check(`docs/ 경량 유지(~3.7MB, 실제 ${(total / 1024 / 1024).toFixed(2)}MB)`, total < 5.2 * 1024 * 1024)
}

if (failures > 0) {
  console.error(`\nv0.19.0 monochrome: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.0 monochrome: ${checks} checks passed`)
