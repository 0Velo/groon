/* Groon v0.16.1 — 🚑 차트 탭 스크롤 잠김 핫픽스 (v0.16.6 에서 실전(Lighter) 카드 부분 제거)
 *
 *  ① 차트 스크롤: 캔버스/차트 래퍼 touch-action: pan-y (세로 드래그 → .chart-scroll 스크롤),
 *     [차트에 그리기] 를 하단 고정 도크에서 차트 힌트 바로 아래(스크롤 안)로 이동.
 *  ② 차트 스크롤 하단 여백(padding-bottom 20px)·관성 스크롤(-webkit-overflow-scrolling) 유지.
 *  ③ 버전: package.json 0.16.6 · sw.js 캐시 groon-v0.16.6 · styles.css v161.css import · test:v161 등록
 */
import { readFileSync } from 'node:fs'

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

function chartScrollTests(): void {
  const chartSrc = read('src/components/ChartScreen.tsx')
  const css = read('src/styles/v161.css')
  const polish = read('src/styles/polish.css')

  // 1) 차트 위 세로 드래그를 스크롤로 넘긴다 — touch-action: pan-y
  check('v161.css — 차트 래퍼·캔버스 touch-action: pan-y', /\.chart-stack,\s*\.chart-main,\s*\.rsi-host,\s*\.chart-main canvas,\s*\.rsi-host canvas\s*\{\s*touch-action:\s*pan-y;/.test(css))
  check('v161.css — 기존 polish.css 의 touch-action:none 을 뒤에서 덮어쓴다', css.includes('touch-action: pan-y') && polish.includes('.chart-stack, .chart-main, .rsi-host { touch-action:none;'))
  check('styles.css — v161.css import', read('src/styles.css').includes("@import './styles/v161.css';"))

  // 2) [차트에 그리기] 를 chart-body 안(차트 힌트 바로 아래)으로 이동 — 하단 고정 도크 제거
  const bodyIdx = chartSrc.indexOf('<div className="chart-body">')
  const extraIdx = chartSrc.indexOf('<div className="chart-extra">')
  const hintIdx = chartSrc.indexOf('<div className="chart-hint">')
  const dockIdx = chartSrc.indexOf('<div className="chart-tools-dock">')
  const scrollEnd = chartSrc.indexOf('<Sheet open={tfOpen}')
  check('ChartScreen — chart-tools-dock 은 chart-body 안(힌트 뒤·chart-extra 앞)', dockIdx > hintIdx && dockIdx > bodyIdx && dockIdx < extraIdx)
  check('ChartScreen — chart-tools-dock 은 chart-scroll 안 (Sheet 앞에 닫힘)', dockIdx < scrollEnd && chartSrc.slice(extraIdx, scrollEnd).includes('</div>\n\n      </div>'))
  check('ChartScreen — 하단 고정 도크(자식으로 남은 block) 없음', !chartSrc.slice(scrollEnd).includes('chart-tools-dock'))
  check('ChartScreen — 그리기 버튼 문구 유지', chartSrc.includes("toolsOpen ? '그리기 도구 닫기' : '차트에 그리기'") && chartSrc.includes('<DrawingToolbar'))

  // 3) 스크롤 컨테이너 ref
  check('ChartScreen — chart-scroll ref', /<div className="chart-scroll" ref=\{scrollRef\}>/.test(chartSrc))

  // 4) 하단 여백 — 차트아래 마지막 내용이 탭바·세이프에어리어에 가리지 않는다
  check('v161.css — .chart-pane .chart-scroll padding-bottom', /\.chart-pane \.chart-scroll\s*\{[^}]*padding-bottom:\s*20px;/.test(css))
  check('v161.css — 그리기 도크 인라인 스타일(테두리 제거·투명 배경)', css.includes('.chart-pane .chart-body .chart-tools-dock') && css.includes('background: transparent;') && css.includes('border-top: none;'))
  check('v161.css — -webkit-overflow-scrolling: touch 유지', css.includes('-webkit-overflow-scrolling: touch;'))
}

function versionTests(): void {
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.16.6', pkg.version, '0.16.6')
  check('test 스크립트에 test:v161 포함', pkg.scripts.test.includes('test:v161'))
  check('test:v161 — tests/v161-hotfix.test.ts', pkg.scripts['test:v161']?.includes('tests/v161-hotfix.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.16.6', read('public/sw.js').includes("const CACHE = 'groon-v0.16.6'"))
  check('docs/sw.js — 캐시 groon-v0.16.6', read('docs/sw.js').includes("const CACHE = 'groon-v0.16.6'"))
}

function main(): void {
  chartScrollTests()
  versionTests()

  if (failures > 0) {
    console.error(`\n${failures} of ${checks} checks failed`)
    process.exit(1)
  }
  console.log(`v161: ${checks} checks passed`)
}

main()
