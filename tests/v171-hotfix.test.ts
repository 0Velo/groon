/* Groon v0.18.1 — 🎨 프사 컬러 복구 + 지갑 BloFin 연동됨 가로 넘침 수정
 *
 *  ① 유저 프사(.avatar--photo) — v0.17.0 의 filter: grayscale(1) 제거, 본래 컬러 유지
 *  ② 지갑 BloFin '연동됨' 카드 — .ex-mission-card(width:100% + 좌우 16px 여백)가
 *     .settings-scroll(좌우 16px 패딩)을 32px 넘겨 아이폰 화면이 가로로 밀리던 원인 제거
 *  ③ html/body/#root 및 탭 스크롤 컨테이너 overflow-x: clip 가드
 *  ④ 카드 안 흰 글자(흰 카드 위에서 사라지던 .bfb-pos-* · .bfb-empty) 잉크/그레이 복구
 *  ⑤ 버전: package.json 0.18.1 · index.html · sw.js groon-v0.18.1 · manifest 0.18.1 · docs/ 빌드
 */
import { existsSync, readFileSync } from 'node:fs'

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
const baseCss = read('src/styles/base.css')
const html = read('index.html')
const avatarTsx = read('src/components/Avatar.tsx')

/* ------------------------------------------------------------ 1. 프사 컬러 복구 */

{
  const photo = block(css, '.avatar--photo')
  check('.avatar--photo filter: none', photo.includes('filter: none;'), photo)
  check('.avatar--photo 에 grayscale 없음', !/grayscale/.test(photo), photo)
  check('Avatar 컴포넌트 — avatar--photo 클래스', avatarTsx.includes("'avatar--photo'") && avatarTsx.includes('<img'))
  check('로그아웃 기본 실루엣(account-avatar-icon)은 v0.18.1 모노 라인 SVG — grayscale 없음', block(css, '.account-avatar-icon').includes('filter: none;') && !/grayscale/.test(block(css, '.account-avatar-icon')))
  check('v0.17.0 모노크롬 토큰 유지(#ffffff · #0d0d0d · #eaeaea)', css.includes('--bg: #ffffff;') && css.includes('--text: #0d0d0d;') && css.includes('--hairline: #eaeaea;'))
}

/* ------------------------------------------------------------ 2. BloFin 연동됨 카드 가로 넘침 */

{
  const ex = block(css, '.ex-mission-card')
  check('.ex-mission-card — width auto', ex.includes('width: auto;'), ex)
  check('.ex-mission-card — margin 좌우 0', ex.includes('margin: 14px 0;'), ex)
  check('.ex-mission-card — box-sizing border-box', ex.includes('box-sizing: border-box;'), ex)
  check('.ex-mission-card — max-width 100% · min-width 0', ex.includes('max-width: 100%;') && ex.includes('min-width: 0;'), ex)
  const stylesEntry = read('src/styles.css')
  check('v170 스타일이 styles.css 마지막 import — v100 width:100% 를 덮는다', [...stylesEntry.matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1]).pop() === 'v170-monochrome.css')

  const card = block(css, '.bfb-card')
  check('.bfb-card — width/max-width 100% · min-width 0', card.includes('width: 100%;') && card.includes('max-width: 100%;') && card.includes('min-width: 0;'), card)
  check('.bfb-card — overflow-x clip', card.includes('overflow-x: clip;'), card)
  check('.bfb-head — min-width 0', block(css, '.bfb-head').includes('min-width: 0;'))
  check('.bfb-stats — width/max-width 100% · min-width 0', block(css, '.bfb-stats').includes('max-width: 100%;') && block(css, '.bfb-stats').includes('min-width: 0;'))
  check('.bfb-stat — min-width 0', block(css, '.bfb-stat').includes('min-width: 0;'))
  const statB = block(css, '.bfb-stat b')
  check('.bfb-stat b — ellipsis 가둠', statB.includes('overflow: hidden;') && statB.includes('text-overflow: ellipsis;'))
  check('.bfb-total-num — overflow-wrap anywhere', block(css, '.bfb-total-num').includes('overflow-wrap: anywhere;'))
  check('.bfb-pos — min-width 0 · max-width 100%', block(css, '.bfb-pos').includes('min-width: 0;') && block(css, '.bfb-pos').includes('max-width: 100%;'))
}

/* ------------------------------------------------------------ 3. 가로 넘침 가드 */

{
  check('html/body/#root/#app 등 셸 overflow-x clip', /html,\s*body,\s*#root,\s*\.app,[\s\S]*?overflow-x:\s*clip;/.test(css))
  check('.settings-scroll 스크롤 컨테이너 overflow-x clip', /\.settings-scroll,\s*\.wallet-pane \.settings-scroll,\s*\.settings-pane \.settings-scroll\s*\{[^}]*overflow-x:\s*clip;/.test(css))
  check('.feed-list · .predict-scroll · .chart-scroll 도 clip', css.includes('.feed-list,') && css.includes('.predict-scroll,') && css.includes('.chart-scroll,'))
  check('base.css — html/body/#root width/max-width 100% · overflow-x hidden', /html,\s*body,\s*#root\s*\{[^}]*max-width:\s*100%;[^}]*overflow-x:\s*hidden;/.test(baseCss))
  check('base.css — touch-action pan-y 유지', /html,\s*body,\s*#root,\s*\.app-shell\s*\{[^}]*touch-action:\s*pan-y;/.test(baseCss))
  check('index.html viewport — maximum-scale=1.0 · user-scalable=no · viewport-fit=cover', html.includes('width=device-width, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover'))
}

/* ------------------------------------------------------------ 4. 흰 카드 위 흰 글자 복구 */

{
  check('.bfb-pos-head — #8e8e93', block(css, '.bfb-pos-head').includes('color: #8e8e93;'))
  check('.bfb-pos-head b — #0d0d0d', block(css, '.bfb-pos-head b').includes('color: #0d0d0d;'))
  check('.bfb-empty — #8e8e93', block(css, '.bfb-empty').includes('color: #8e8e93;'))
  check('.bfb-pos-inst — #0d0d0d', block(css, '.bfb-pos-inst').includes('color: #0d0d0d;'))
  check('.bfb-pos-sub — #8e8e93', block(css, '.bfb-pos-sub').includes('color: #8e8e93;'))
  check('.bfb-lev — #6e6e73', block(css, '.bfb-lev').includes('color: #6e6e73;'))
  check('.bfb-roi — #0d0d0d', block(css, '.bfb-roi').includes('color: #0d0d0d;'))
  check('.bfb-chip.is-unlinked 등 — 회색 칩 복구', /\.bfb-chip\.is-unlinked,[\s\S]*?\.bfb-chip\.is-checking\s*\{[^}]*background:\s*#f2f2f2;[^}]*color:\s*#6e6e73;/.test(css))
}

/* ------------------------------------------------------------ 5. 기존 기능·버전 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.18.1', pkg.version, '0.18.1')
  check('test 스크립트에 test:v171 포함', pkg.scripts.test.includes('test:v171'))
  check('test:v171 스크립트 등록', pkg.scripts['test:v171']?.includes('tests/v171-hotfix.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.18.1', read('public/sw.js').includes("const CACHE = 'groon-v0.18.1'"))
  check('index.html — groon-version 0.18.1', html.includes('<meta name="groon-version" content="0.18.1" />'))
  check('public/manifest.json — version 0.18.1', read('public/manifest.json').includes('"version": "0.18.1"'))
  check('docs/sw.js — 캐시 groon-v0.18.1', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.18.1'"))
  check('docs/index.html — groon-version 0.18.1', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.18.1"'))
  check('docs/manifest.json — version 0.18.1', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.18.1"'))
  check('v0.16.4 닉네임 32자 유지', read('src/lib/auth.ts').includes('NICKNAME_MAX'))
  check('v0.16.5 PWA 5,000P 유지', read('src/lib/pwaBonus.ts').includes('PWA_BONUS_POINTS = 5000'))
  check('v0.16.6 Easy/Pro 유지', read('src/lib/chartMode.ts').includes('readChartMode'))
  check('v0.16.7 i18n 유지', read('src/lib/i18n.ts').includes('useI18n'))
  check('보안 패치 파일 유지(v122)', existsSync('src/styles/v122.css'))
}

if (failures > 0) {
  console.error(`\nv0.18.1 hotfix: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.18.1 hotfix: ${checks} checks passed`)
