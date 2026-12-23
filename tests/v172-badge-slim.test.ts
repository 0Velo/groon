/* Groon v0.18.0 — 🎨 차트 등락률 배지 슬림화 (Pro·Easy 공통)
 *
 *  ① Pro 모드 검은 알약(.quote-change) — 15px/800 → 11px/600 · height 20px · padding 2px 7px · line-height 1.2
 *  ② Easy 모드 등락률 알약(.easy-change-badge) — 12.5px/800/24px → 11px/600/20px · padding 2px 7px
 *  ③ 세로 중앙 정렬(align-self: center) · 가격·24h 절대변동과의 간격 quote-line gap 8px
 *  ④ 하락·보합 배지도 동일 크기 유지 · 이전 버전 기능(프사 컬러·가로 넘침 가드) 불변
 *  ⑤ 버전: package.json 0.18.0 · index.html · sw.js groon-v0.18.0 · manifest 0.18.0 · docs/ 빌드
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'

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
const html = read('index.html')

/* ------------------------------------------------------------ 1. Pro 모드 등락률 알약 */

{
  const pro = block(css, ".chart-pane[data-chart-mode='pro'] .quote-change")
  check('Pro 등락률 알약 — height 20px', pro.includes('height: 20px;'), pro)
  check('Pro 등락률 알약 — padding 2px 7px', pro.includes('padding: 2px 7px;'), pro)
  check('Pro 등락률 알약 — font-size 11px', pro.includes('font-size: 11px;'), pro)
  check('Pro 등락률 알약 — font-weight 600', pro.includes('font-weight: 600;'), pro)
  check('Pro 등락률 알약 — line-height 1.2', pro.includes('line-height: 1.2;'), pro)
  check('Pro 등락률 알약 — border-radius 999px', pro.includes('border-radius: 999px;'), pro)
  check('Pro 등락률 알약 — 잉크블랙 바탕 · 흰 글자', pro.includes('background: #0d0d0d;') && pro.includes('color: #ffffff;'), pro)
  check('Pro 등락률 알약 — inline-flex 세로 중앙 정렬', pro.includes('display: inline-flex;') && pro.includes('align-items: center;') && pro.includes('align-self: center;'), pro)
  check('Pro 등락률 알약 — vertical-align middle', pro.includes('vertical-align: middle;'), pro)

  check('Pro 상승·하락·보합 배지 모두 흰 글자', /\.chart-pane\[data-chart-mode='pro'\] \.quote-change\.up,\s*\.chart-pane\[data-chart-mode='pro'\] \.quote-change\.down,\s*\.chart-pane\[data-chart-mode='pro'\] \.quote-change\.flat\s*\{[^}]*color: #ffffff;/.test(css))

  const line = block(css, ".chart-pane[data-chart-mode='pro'] .quote-line")
  check('Pro quote-line — gap 8px', line.includes('gap: 8px;'), line)
  check('Pro quote-line — baseline 유지', line.includes('align-items: baseline;'), line)
}

/* ------------------------------------------------------------ 2. Easy 모드 등락률 알약 */

{
  const easy = css.match(/\.easy-change-badge,\s*\.easy-change-badge\.up,\s*\.easy-change-badge\.down,\s*\.easy-change-badge\.flat\s*\{([^}]*)\}/)
  const body = easy ? easy[1] : ''
  check('Easy 등락률 알약 — height 20px', body.includes('height: 20px;'), body)
  check('Easy 등락률 알약 — padding 2px 7px', body.includes('padding: 2px 7px;'), body)
  check('Easy 등락률 알약 — font-size 11px', body.includes('font-size: 11px;'), body)
  check('Easy 등락률 알약 — font-weight 600', body.includes('font-weight: 600;'), body)
  check('Easy 등락률 알약 — line-height 1.2', body.includes('line-height: 1.2;'), body)
  check('Easy 등락률 알약 — border-radius 999px', body.includes('border-radius: 999px;'), body)
  check('Easy 등락률 알약 — 잉크블랙 바탕 · 흰 글자', body.includes('background: #0d0d0d;') && body.includes('color: #ffffff;'), body)
  check('Easy 등락률 알약 — align-self center', body.includes('align-self: center;'), body)
  check('Easy 가격 40px 유지', /\.easy-price \{[^}]*font-size: 40px;/.test(css))
  check('Easy 하락 배지 회색(#6e6e73) 유지', /\.easy-change-badge\.down \{[^}]*background: #6e6e73;/.test(css))
}

/* ------------------------------------------------------------ 3. 기존 v0.17.1 보존 */

{
  check('v0.17.0 모노크롬 토큰 유지', css.includes('--bg: #ffffff;') && css.includes('--text: #0d0d0d;'))
  check('v0.17.1 프사 컬러 복구 유지', /\.avatar--photo\s*\{[^}]*filter:\s*none;/.test(css))
  check('v0.17.0 이전 quote-change 규칙 제거되지 않음(v2.css)', read('src/styles/v2.css').includes('.chart-pane .quote-change'))
  check('ChartScreen Pro 등락률 배지 마크업 유지', read('src/components/ChartScreen.tsx').includes("cn('quote-change num', changeTone)"))
  check('EasyChartView Easy 등락률 배지 마크업 유지', read('src/components/EasyChartView.tsx').includes("cn('easy-change-badge', badgeTone)"))
  const stylesEntry = read('src/styles.css')
  check('v170 스타일이 styles.css 마지막 import', [...stylesEntry.matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1]).pop() === 'v170-monochrome.css')
}

/* ------------------------------------------------------------ 4. 버전 · 빌드 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.18.0', pkg.version, '0.18.0')
  check('test 스크립트에 test:v172 포함', pkg.scripts.test.includes('test:v172'))
  check('test:v172 스크립트 등록', pkg.scripts['test:v172']?.includes('tests/v172-badge-slim.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.18.0', read('public/sw.js').includes("const CACHE = 'groon-v0.18.0'"))
  check('index.html — groon-version 0.18.0', html.includes('<meta name="groon-version" content="0.18.0" />'))
  check('public/manifest.json — version 0.18.0', read('public/manifest.json').includes('"version": "0.18.0"'))
  check('docs/sw.js — 캐시 groon-v0.18.0', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.18.0'"))
  check('docs/index.html — groon-version 0.18.0', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.18.0"'))
  check('docs/manifest.json — version 0.18.0', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.18.0"'))
  const assets = readdirSync('docs/assets')
  const builtCss = assets.find((name) => name.startsWith('index-') && name.endsWith('.css'))
  check('docs/assets — 빌드 CSS에 슬림 배지 규칙 반영', Boolean(builtCss) && read(`docs/assets/${builtCss}`).includes('height:20px') && read(`docs/assets/${builtCss}`).includes('font-size:11px'))
}

if (failures > 0) {
  console.error(`\nv0.18.0 badge-slim: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.18.0 badge-slim: ${checks} checks passed`)
