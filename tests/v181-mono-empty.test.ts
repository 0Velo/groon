/* Groon v0.19.0 — 🎨 미로그인 아바타 · 빈 화면 모노 정리
 *
 *  ① 미로그인 설정 기본 프로필 아바타 — 3D 회색 user.png 대신 플랫 모노 라인 SVG
 *     (.account-avatar--guest · #F4F4F5 원 + 1px #EAEAEA 헤어라인 + #71717A 1.6px 선)
 *  ② Avatar 폴백(.avatar--icon) — #F4F4F5 바탕 + 1px 헤어라인 링 + 1.6px 모노 라인 실루엣
 *  ③ 빈 화면(EmptyState) 전수 통일 — 피드·예측·지갑·차트·검색·랭킹·프로필·데모 연습장·
 *     댓글·접속자·관리자 목록까지 1.6px 모노 라인 SVG 아이콘 + 간결한 흑백 타이포.
 *     랭킹 실체결 빈 상태의 3D 트로피 PNG 제거.
 *  ④ 유저 실제 프로필 사진(.avatar--photo)은 반드시 원본 컬러 유지 — filter: none / grayscale 없음
 *  ⑤ 회귀 없음 — v0.18.0 AlphaX UID 카드 · v0.17.3 알림 복귀·관리자 투표 명단 · v0.17.2 등락률 배지 ·
 *     v0.17.1 프사 컬러 · v0.16.7 i18n · v0.16.6 쉬운/프로 차트 · v0.16.5 웹앱 5,000P
 *  ⑥ 버전: package.json 0.19.0 · index.html · sw.js groon-v0.19.0 · manifest 0.19.0 · docs/ 빌드
 *  ⑦ 모든 빈 상태 문구는 기존 i18n 키 그대로 — 새로 넣은 문구 없음(ko/en 대칭 유지 확인)
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { EMPTY_ICON_STROKE, EmptyState } from '../src/components/EmptyState'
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
const stylesEntry = read('src/styles.css')

/* ------------------------------------------------------------ 0. EmptyState 컴포넌트 */

{
  check('EMPTY_ICON_STROKE 가 1.5~1.75 범위', EMPTY_ICON_STROKE >= 1.5 && EMPTY_ICON_STROKE <= 1.75, EMPTY_ICON_STROKE)

  const glyph = createElement('svg', { viewBox: '0 0 24 24', strokeWidth: EMPTY_ICON_STROKE }, createElement('circle', { cx: 12, cy: 12, r: 8 }))
  const html = renderToStaticMarkup(createElement(EmptyState, { icon: glyph, title: '아직 글이 없습니다', hint: '첫 메시지를 남겨 보세요' }))
  check('기본 렌더 — empty-state 클래스', html.includes('class="empty-state"'))
  check('기본 렌더 — data-empty-state="default"', html.includes('data-empty-state="default"'))
  check('기본 렌더 — 모노 아이콘 span + svg', html.includes('class="empty-state-icon"') && html.includes('<svg') && html.includes('aria-hidden="true"'))
  check('기본 렌더 — 제목·힌트', html.includes('class="empty-state-title"') && html.includes('아직 글이 없습니다') && html.includes('class="empty-state-hint"') && html.includes('첫 메시지를 남겨 보세요'))
  check('기본 렌더 — PNG img 없음', !/<img/i.test(html))

  const compact = renderToStaticMarkup(createElement(EmptyState, { size: 'compact', title: '비었어요' }))
  check('compact 수식어', compact.includes('empty-state--compact') && compact.includes('data-empty-state="compact"'))
  check('힌트 없으면 hint 미출력', !compact.includes('empty-state-hint'))
  check('아이콘 없으면 icon span 미출력', !compact.includes('empty-state-icon'))

  const inline = renderToStaticMarkup(createElement(EmptyState, { size: 'inline', title: '한 줄 안내', 'data-weekly-empty': true }))
  check('inline 수식어', inline.includes('empty-state--inline') && inline.includes('data-empty-state="inline"'))
  check('data-* 속성 통과', inline.includes('data-weekly-empty="true"'))

  const src = read('src/components/EmptyState.tsx')
  check('EmptyState export', src.includes('export function EmptyState') && src.includes('export const EMPTY_ICON_STROKE = 1.6'))
  check('EmptyState 에 이모지 없음', !/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src))
}

/* ------------------------------------------------------------ 1. 미로그인 기본 아바타 (설정) */

{
  const settings = read('src/components/SettingsScreen.tsx')
  check('user.png 3D 아이콘 import 제거', !settings.includes("assets/icons/user.png") && !settings.includes('userIcon'))
  check('미로그인 아바타 — guest 클래스·데이터 속성', settings.includes('account-avatar account-avatar--guest av-hit') && settings.includes('data-account-avatar-guest'))
  check('미로그인 아바타 — 인라인 모노 라인 SVG', settings.includes('<svg') && settings.includes('className="account-avatar-icon"') && settings.includes('viewBox="0 0 24 24"') && settings.includes('stroke="currentColor"') && settings.includes('strokeWidth={1.6}'))
  check('미로그인 아바타 — 사람 실루엣(원 + 어깨선)', settings.includes('<circle cx="12" cy="8.2" r="3.6" />') && settings.includes('<path d="M4.8 19.4'))
  check('미로그인 아바타에 img 없음', !/<img[^>]*account-avatar-icon/.test(settings))
  check('로그인 시 실제 프사 경로 유지', settings.includes('<Avatar name={session.nickname} size={44} mine photo={photo} />'))
}

/* ------------------------------------------------------------ 2. Avatar 폴백 + 프사 컬러 유지 */

{
  const avatarTsx = read('src/components/Avatar.tsx')
  check('Avatar — 사진은 .avatar--photo img 그대로', avatarTsx.includes("'avatar--photo'") && avatarTsx.includes('<img'))
  check('Avatar — 폴백은 1.6px 모노 라인', avatarTsx.includes("'avatar--icon'") && avatarTsx.includes('strokeWidth={1.6}'))
  check('Avatar — 폴백에 grayscale/컬러 필터 없음', !/grayscale|sepia|saturate/.test(avatarTsx))

  const photo = block(css, '.avatar--photo')
  check('.avatar--photo filter: none (v0.17.1 회귀 가드)', photo.includes('filter: none;'), photo)
  check('.avatar--photo 에 grayscale 없음', !/grayscale/.test(photo), photo)
  check('전체 CSS 에서 .avatar--photo grayscale 규칙 없음', !/\.avatar--photo\s*\{[^}]*grayscale/.test(css))

  const iconBlock = block(css, '.avatar--icon')
  check('.avatar--icon — #f4f4f5 바탕', iconBlock.includes('background: #f4f4f5;'), iconBlock)
  check('.avatar--icon — #71717a 선', iconBlock.includes('color: #71717a;'), iconBlock)
  check('.avatar--icon — 1px 헤어라인 링', iconBlock.includes('box-shadow: inset 0 0 0 1px #eaeaea;'), iconBlock)
  check('.avatar--icon svg — 1.6px 선', block(css, '.avatar--icon svg').includes('stroke-width: 1.6;'), block(css, '.avatar--icon svg'))
  const v181Start = css.indexOf('/* ================================================================ v0.19.0')
  const v181Block = v181Start >= 0 ? css.slice(v181Start) : ''
  check('.avatar--photo 는 v0.19.0 블록에서 건드리지 않음', v181Block.length > 0 && !/\.avatar--photo\s*\{/.test(v181Block))
}

/* ------------------------------------------------------------ 3. 빈 화면 통일 CSS */

{
  check('v0.19.0 블록 존재', css.includes('v0.19.0') && css.includes('미로그인 기본 아바타 · 빈 화면 모노'))
  check('v170 이 styles.css 마지막 import 유지', [...stylesEntry.matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1]).pop() === 'v170-monochrome.css')

  const es = block(css, '.empty-state')
  check('.empty-state — 세로 중앙 정렬', es.includes('display: flex;') && es.includes('flex-direction: column;') && es.includes('align-items: center;') && es.includes('justify-content: center;') && es.includes('text-align: center;'), es)

  const icon = block(css, '.empty-state-icon')
  check('.empty-state-icon — #F4F4F5 원', icon.includes('background: #f4f4f5;') && icon.includes('border-radius: 50%;'), icon)
  check('.empty-state-icon — 1px #EAEAEA 헤어라인', icon.includes('border: 1px solid #eaeaea;'), icon)
  check('.empty-state-icon — #71717A 모노 선', icon.includes('color: #71717a;'), icon)

  const iconSvg = block(css, '.empty-state-icon svg')
  const strokeMatch = iconSvg.match(/stroke-width:\s*([0-9.]+);/)
  const stroke = strokeMatch ? Number(strokeMatch[1]) : NaN
  check('.empty-state-icon svg — 1.5~1.75px 모노 라인', stroke >= 1.5 && stroke <= 1.75, stroke)

  const title = block(css, '.empty-state-title')
  check('.empty-state-title — 잉크블랙 타이포', title.includes('color: #0d0d0d;') && /font-weight:\s*(600|650|700|800);/.test(title), title)
  const hint = block(css, '.empty-state-hint')
  check('.empty-state-hint — 보조 그레이', hint.includes('color: #8e8e93;') && hint.includes('word-break: keep-all;'), hint)

  const compact = block(css, '.empty-state--compact')
  check('.empty-state--compact — 촘촘한 패딩', compact.includes('padding: 22px 12px;'), compact)
  const inline = block(css, '.empty-state--inline')
  check('.empty-state--inline — 한 줄(row) 배치', inline.includes('flex-direction: row;') && inline.includes('gap: 8px;'), inline)

  check('.account-avatar-icon — filter none', block(css, '.account-avatar-icon').includes('filter: none;'))
  const guest = block(css, '.account-avatar--guest')
  check('.account-avatar--guest — 모노 톤', guest.includes('background: #f4f4f5;') && guest.includes('color: #71717a;') && guest.includes('box-shadow: inset 0 0 0 1px #eaeaea;'), guest)
  check('.profile .account-avatar--guest — 흰 배경 덮어 회색 유지', block(css, '.profile .account-avatar--guest').includes('background: #f4f4f5;'))

  const chartIcon = block(css, '.chart-notice-icon')
  check('.chart-notice-icon — 같은 모노 원', chartIcon.includes('background: #f4f4f5;') && chartIcon.includes('border: 1px solid #eaeaea;') && chartIcon.includes('color: #71717a;'), chartIcon)
  check('.easy-chart-empty — 아이콘 간격', block(css, '.easy-chart-empty').includes('gap: 8px;'))
  check('.qp-empty-inline — 아이콘 정렬', block(css, '.qp-empty-inline').includes('display: inline-flex;') && block(css, '.qp-empty-inline').includes('gap: 5px;'))
}

/* ------------------------------------------------------------ 4. 빈 화면 전수 — 컴포넌트별 */

{
  const expectEmpty = (file: string, needles: string[], forbidden: string[] = []) => {
    const src = read(`src/components/${file}`)
    check(`${file} — EmptyState 사용`, src.includes("from './EmptyState'") && src.includes('<EmptyState'))
    for (const n of needles) check(`${file} — ${n}`, src.includes(n))
    for (const f of forbidden) check(`${file} — 금지 패턴 없음: ${f}`, !src.includes(f))
  }

  expectEmpty('FeedScreen.tsx', ['className="feed-empty"', 'data-feed-empty={filter}', '<EmptyFeedIcon size={22} strokeWidth={EMPTY_ICON_STROKE} />', 'Users', 'TrendingUp', 'ShieldCheck', 'BarChart3', 'MessageCircle'], ['feed-empty-title'])
  expectEmpty('CoinPicker.tsx', ['className="picker-empty"', 'data-picker-empty', '<Search size={22} strokeWidth={EMPTY_ICON_STROKE} />', "t('picker.noResults')", "t('picker.noResultsHint')"], ['feed-empty-title'])

  const rank = read('src/components/RankingSheet.tsx')
  check('RankingSheet — 3D 트로피 PNG 제거', !rank.includes('trophy.png') && !rank.includes('trophyIcon') && !rank.includes('comments-empty-icon'))
  check('RankingSheet — EmptyState 3종', (rank.match(/<EmptyState/g) ?? []).length === 3)
  check('RankingSheet — 실체결 빈 상태 유지', rank.includes('data-rank-verified-empty') && rank.includes('아직 실체결 기록이 없어요'))
  check('RankingSheet — 주간 수익왕 빈 상태 유지', rank.includes('data-weekly-empty') && rank.includes('이번 주 실체결 수익왕이 아직 없어요'))
  check('RankingSheet — 타점 랭킹 빈 상태 모노 라인', rank.includes('data-rank-signals-empty') && rank.includes('아직 랭킹에 오를 타점이 없어요.') && rank.includes('<Trophy size={22}'))
  check('RankingSheet — ShieldCheck·Crown 모노 라인', rank.includes('<ShieldCheck size={22} strokeWidth={EMPTY_ICON_STROKE} />') && rank.includes('<Crown size={22} strokeWidth={EMPTY_ICON_STROKE} />'))

  expectEmpty('PredictScreen.tsx', ['className="predict-empty"', 'data-predict-empty={onlyLive ? \'live\' : \'open\'}', 'className="round-empty"', 'data-round-empty', '<Clock size={22}', '<History size={19}'])
  expectEmpty('PredictSheets.tsx', ['className="payout-history-empty"', 'data-payout-empty', 'className="bet-history-empty"', 'data-bet-history-empty={filter}', '<Wallet size={19}', '<History size={19}'])
  expectEmpty('WalletScreen.tsx', ['className="hist-empty"', 'data-wallet-history-empty', '<History size={19}', 'data-bfba-card'])
  expectEmpty('DemoTradingSheet.tsx', ['className="demo-empty"', 'data-demo-pos-empty', '<FlaskConical size={19}', "t('demo.emptyPositions')"])
  expectEmpty('ProfileDetailSheet.tsx', ['className="sheet-hint follow-list-empty"', 'data-follow-list-empty={listMode}', 'className="sheet-hint profile-recent-empty"', 'data-profile-signals-empty', '<Users size={19}', '<TrendingUp size={19}'])
  expectEmpty('CommentsSheet.tsx', ['className="comments-empty"', 'data-comments-empty', '<MessageCircle size={19}', "t('comments.empty')"])
  expectEmpty('OnlineUsersSheet.tsx', ['data-online-empty', 'data-online-empty-members', 'className="online-empty-members"', '<Users size={19}', 'size="inline"'])
  expectEmpty('PollCard.tsx', ['className="poll-voters-empty"', 'data-poll-voters-empty', '<Users size={15}', 'size="inline"'])
  expectEmpty('PredictCard.tsx', ['className="lj-empty"', 'data-pred-joins-empty', '<Users size={19}', "t('pcard.noJoins')"])
  expectEmpty('AdminPanel.tsx', ['className="admin-row-empty"', '<ShieldCheck size={15}', '<Users size={15}', '<MessageCircle size={15}'])

  const quick = read('src/components/QuickPredictCard.tsx')
  check('QuickPredictCard — 빈 마켓 모노 라인 인라인', quick.includes('qp-empty-inline') && quick.includes('<Clock size={13} strokeWidth={1.6} aria-hidden="true" />') && quick.includes("t('quick.empty')"))

  const chart = read('src/components/ChartScreen.tsx')
  check('ChartScreen — 오류 안내 모노 아이콘', chart.includes('chart-notice-icon') && chart.includes('<WifiOff size={22} strokeWidth={1.6} />'))
  const easy = read('src/components/EasyChartView.tsx')
  check('EasyChartView — 오류 안내 모노 아이콘', easy.includes('chart-notice-icon') && easy.includes('<WifiOff size={22} strokeWidth={1.6} />'))
  const price = read('src/components/EasyPriceChart.tsx')
  check('EasyPriceChart — 가격 준비 안내 모노 아이콘', price.includes('easy-chart-empty') && price.includes('<ChartLine size={20} strokeWidth={1.6}'))

  // 빈 상태 마크업 안에 이모지·3D PNG 가 남아 있지 않다
  const liveEmptyFiles = ['EmptyState.tsx', 'FeedScreen.tsx', 'CoinPicker.tsx', 'RankingSheet.tsx', 'PredictScreen.tsx', 'PredictSheets.tsx', 'WalletScreen.tsx', 'DemoTradingSheet.tsx', 'ProfileDetailSheet.tsx', 'CommentsSheet.tsx', 'OnlineUsersSheet.tsx', 'PollCard.tsx', 'PredictCard.tsx', 'AdminPanel.tsx', 'QuickPredictCard.tsx', 'EasyPriceChart.tsx', 'ChartScreen.tsx', 'EasyChartView.tsx']
  for (const file of liveEmptyFiles) {
    const src = read(`src/components/${file}`)
    const m = src.match(/<EmptyState[\s\S]*?\/>/g) ?? []
    for (const chunk of m) {
      check(`${file} — EmptyState 안에 이모지 없음`, !/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u.test(chunk), chunk.slice(0, 80))
      check(`${file} — EmptyState 안에 PNG img 없음`, !/<img/i.test(chunk), chunk.slice(0, 80))
    }
  }

  // v0.19.0 — BloFin 시트·대시보드가 다시 살아났다 (빈 화면 정리 대상 아님)
  const appSources = ['src/App.tsx', 'src/components/FeedScreen.tsx', 'src/components/WalletScreen.tsx', 'src/components/RankingSheet.tsx', 'src/components/AdminPanel.tsx'].map(read).join('\n')
  check('v0.19.0 — BloFin 시트·대시보드 복귀', appSources.includes('VerifiedShareSheet') && appSources.includes('ExchangeMissionSheet') && appSources.includes('BloFinAffiliateDashboard'))
}

/* ------------------------------------------------------------ 5. i18n — 새 문구 없음 · ko/en 대칭 유지 */

{
  for (const key of [
    'feed.empty.all', 'feed.empty.following', 'feed.empty.signal', 'feed.empty.verified', 'feed.empty.poll',
    'feed.emptyHint.all', 'feed.emptyHint.following', 'feed.emptyHint.signal', 'feed.emptyHint.verified', 'feed.emptyHint.poll',
    'predict.emptyLive', 'predict.emptyOpen', 'predict.noSettled', 'wallet.noHistory',
    'picker.noResults', 'picker.noResultsHint', 'demo.emptyPositions', 'comments.empty', 'pcard.noJoins', 'quick.empty',
    'poll.votersEmpty',
  ]) {
    check(`i18n ko/en 모두 존재: ${key}`, Boolean(DICTIONARY.ko[key]) && Boolean(DICTIONARY.en[key]), [DICTIONARY.ko[key], DICTIONARY.en[key]])
  }
  setLang('ko')
  const ko = t('feed.empty.all')
  setLang('en')
  const en = t('feed.empty.all')
  check('빈 상태 문구 한/영 전환', ko !== en && ko.length > 0 && en.length > 0, { ko, en })
  setLang('ko')
}

/* ------------------------------------------------------------ 6. 기존 기능 회귀 가드 */

{
  // v0.19.0 BloFin 전면 복귀 (AlphaX 제거)
  const wallet = read('src/components/WalletScreen.tsx')
  const referral = read('src/lib/exchanges/blofinReferral.ts')
  check('v0.19.0 — 지갑 BloFin 실잔고 카드 · AlphaX 없음', wallet.includes('data-bfba-card') && wallet.includes('BLOFIN_REFERRAL_CODE') && !wallet.includes('AlphaXUidCard'))
  check('v0.19.0 — 추천코드 Anbdht · blofin.cloud 링크', referral.includes("BLOFIN_REFERRAL_CODE = 'Anbdht'") && referral.includes('https://www.blofin.cloud/register?referral_code=Anbdht'))
  check('v0.19.0 — 페이백 % 문구 없음', !/25\s*%|페이백\s*\d/.test(referral))
  check('v0.19.0 — i18n alphax 키 제거 · events.blofin 키 존재', !Object.keys(DICTIONARY.ko).some((key) => key.startsWith('alphax.')) && Boolean(DICTIONARY.ko['events.blofin.title']) && Boolean(DICTIONARY.en['events.blofin.title']))

  // v0.17.3 알림 복귀 · 관리자 투표 명단
  check('v0.17.3 — SW 알림 클릭 복귀 신호 유지', read('public/sw.js').includes('GROON_PUSH_OPEN') && read('src/hooks/feed/resume.ts').includes('GROON_PUSH_OPEN'))
  check('v0.17.3 — 관리자 전용 투표 참여자 명단 유지', read('src/components/PollCard.tsx').includes('adminViewers') && read('src/components/PollCard.tsx').includes('poll-voters-toggle'))

  // v0.17.2 등락률 배지 슬림화
  check('v0.17.2 — 등락률 배지 슬림 규칙 유지', /\.easy-change-badge[\s\S]{0,200}height:\s*20px/.test(css) || css.includes('height: 20px'))

  // v0.17.1 프사 컬러 (위 2번에서 확인) — 추가로 v170 토큰 유지
  check('v0.17.0 모노크롬 토큰 유지', css.includes('--bg: #ffffff;') && css.includes('--text: #0d0d0d;') && css.includes('--hairline: #eaeaea;'))

  // v0.16.7 i18n
  check('v0.16.7 — i18n 사전 ko/en 유지', Boolean(DICTIONARY.ko) && Boolean(DICTIONARY.en) && Object.keys(DICTIONARY.ko).length > 500)

  // v0.16.6 쉬운/프로 차트
  check('v0.16.6 — 쉬운/프로 차트 모드 유지', existsSync('src/lib/chartMode.ts') && existsSync('src/components/EasyChartView.tsx') && existsSync('src/components/PriceChart.tsx'))

  // v0.16.5 웹앱 5,000P 보상
  const pwa = read('src/lib/pwaBonus.ts')
  check('v0.16.5 — PWA 5,000P 보상 유지', pwa.includes('PWA_BONUS_POINTS = 5000') && pwa.includes('PWA_BONUS_EVENT_COPY'))
}

/* ------------------------------------------------------------ 7. 버전 · 빌드 산출물 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.0', pkg.version, '0.19.0')
  check('test 스크립트에 test:v181 포함', pkg.scripts.test.includes('test:v181'))
  check('test:v181 스크립트 등록', pkg.scripts['test:v181']?.includes('tests/v181-mono-empty.test.ts') ?? false)

  const html = read('index.html')
  check('index.html — groon-version 0.19.0', html.includes('<meta name="groon-version" content="0.19.0" />'))
  check('public/sw.js — 캐시 groon-v0.19.0', read('public/sw.js').includes("const CACHE = 'groon-v0.19.0'"))
  check('public/manifest.json — version 0.19.0', read('public/manifest.json').includes('"version": "0.19.0"'))

  check('docs/sw.js — 캐시 groon-v0.19.0', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.19.0'"))
  check('docs/index.html — groon-version 0.19.0', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.19.0"'))
  check('docs/manifest.json — version 0.19.0', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.19.0"'))

  if (existsSync('docs/assets')) {
    const assets = readdirSync('docs/assets')
    const builtCss = assets.find((name) => name.startsWith('index-') && name.endsWith('.css'))
    check('docs/assets — 빌드 CSS 에 .empty-state 반영', Boolean(builtCss) && read(`docs/assets/${builtCss}`).includes('.empty-state-icon') && read(`docs/assets/${builtCss}`).includes('stroke-width:1.6'))
    const builtJs = assets.find((name) => name.startsWith('index-') && name.endsWith('.js'))
    check('docs/assets — 빌드 JS 에 guest 아바타 반영', Boolean(builtJs) && read(`docs/assets/${builtJs}`).includes('data-account-avatar-guest') && read(`docs/assets/${builtJs}`).includes('data-empty-state'))
    check('docs/assets — 빌드 JS 에 3D 트로피 png 경로 없음', Boolean(builtJs) && !read(`docs/assets/${builtJs}`).includes('trophy.png'))
  } else {
    check('docs/assets 존재', false)
  }
}

if (failures > 0) {
  console.error(`\nv0.19.0 mono-empty: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.0 mono-empty: ${checks} checks passed`)
