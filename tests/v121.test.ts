/* Groon v0.12.2 — '톡 자라기' 진입 스플래시 · iOS 정적 시작 이미지(apple-touch-startup-image)
 *
 *  · index.html 인라인 크리티컬 CSS + 마크업(첫 페인트부터 흰 바탕·로고)
 *  · 목업(apps/groon-splash-mockup) 1:1 — popGrow(.8s · 46px/.5 → 1.045 오버슈트 → 1),
 *    wordUp(.66s · .46s 지연) · 1.2초 뒤 scale(1.035) + 0.3초 페이드아웃 · DOM 제거
 *  · prefers-reduced-motion: reduce 대응
 *  · OAuth 콜백(?oauth=blofin · Supabase 해시) 즉시 스킵(콜드 스타트 1회)
 *  · public/splash/*.png 실존 + PNG 해상도 · apple-touch-startup-image media 등록
 *  · 서비스워커 캐시 v0.12.2 · package.json 버전 0.12.2 · test:v121 등록
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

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

function pngSize(path: string): [number, number] {
  const bytes = readFileSync(path)
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
}

const html = readFileSync('index.html', 'utf8')
const body = html.slice(html.indexOf('<body>'))

/* ------------------------------------------------------------ 1. 스플래시 마크업 · 첫 페인트 */

{
  check('index.html — 스플래시 요소', /<div[^>]*id="gr-splash"[^>]*class="gr-splash"[^>]*data-groon-splash/.test(html))
  check('스플래시 — aria-hidden 장식 요소', /id="gr-splash"[^>]*aria-hidden="true"/.test(html))
  check('스플래시 — #root 앞에 배치(첫 페인트)', html.indexOf('id="gr-splash"') > 0 && html.indexOf('id="gr-splash"') < html.indexOf('id="root"'))
  check('스플래시 — 실제 그룬 아이콘(groon-icon.png)', /class="gr-splash-logo"[^>]*>\s*<img[^>]*src="\.\/icons\/groon-icon\.png"/.test(html))
  check('스플래시 — 로고 152×152', /<img[^>]*width="152"[^>]*height="152"/.test(html))
  check('스플래시 — groon 워드마크', /<div class="gr-splash-word">groon<\/div>/.test(html))
  check('스플래시 — body 바로 안(인라인 배치)', body.includes('id="gr-splash"'))

  check('아이콘 파일 실존', existsSync(resolve('public/icons/groon-icon.png')))
  eq('아이콘 PNG 600×600', pngSize(resolve('public/icons/groon-icon.png')), [600, 600])
}

/* ------------------------------------------------------------ 2. 목업 1:1 CSS */

{
  const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'))

  check('크리티컬 CSS — 인라인 <style>', css.includes('.gr-splash'))
  check('순수 화이트 바탕(#FFFFFF)', /\.gr-splash\s*\{[^}]*background:\s*#FFFFFF/.test(css))
  check('전체 화면 고정 오버레이', /\.gr-splash\s*\{[^}]*position:\s*fixed[^}]*inset:\s*0/.test(css) && /\.gr-splash\s*\{[^}]*z-index:\s*9999/.test(css))

  // 로고 배치 · 모양 (목업 .logo-in / .logo)
  check('로고 위치 — left 50% · top 50% · margin-left -76 · margin-top -98', /\.gr-splash-logo\s*\{[^}]*left:\s*50%[^}]*top:\s*50%[^}]*width:\s*152px[^}]*height:\s*152px[^}]*margin-left:\s*-76px[^}]*margin-top:\s*-98px/.test(css))
  check('로고 이미지 — 152×152 · border-radius 22.5%', /\.gr-splash-logo img\s*\{[^}]*width:\s*152px[^}]*height:\s*152px[^}]*border-radius:\s*22\.5%/.test(css))
  check('로고 그림자 — 목업과 동일', css.includes('0 16px 30px -14px rgba(0, 0, 0, .24), 0 2px 6px rgba(0, 0, 0, .05)') || css.includes('0 16px 30px -14px rgba(0,0,0,.24), 0 2px 6px rgba(0,0,0,.05)'))
  check('로고 드래그·터치 차단', /\.gr-splash-logo img\s*\{[^}]*pointer-events:\s*none/.test(css))

  // 워드마크 (목업 .wordmark)
  check('워드마크 — bottom 118px · 22px · 800 · -.045em · #111113', /\.gr-splash-word\s*\{[^}]*bottom:\s*118px[^}]*font-size:\s*22px[^}]*font-weight:\s*800[^}]*letter-spacing:\s*-\.045em[^}]*color:\s*#111113/.test(css))

  // 키프레임 (목업 @keyframes popGrow / wordUp)
  check('키프레임 popGrow 존재', css.includes('@keyframes grSplashPopGrow'))
  check('popGrow 0% — opacity 0 · translateY(46px) scale(.5)', /0%\s*\{\s*opacity:\s*0;\s*transform:\s*translateY\(46px\)\s*scale\(\.5\)/.test(css))
  check('popGrow 68% — translateY(-4px) scale(1.045) 오버슈트', /68%\s*\{\s*opacity:\s*1;\s*transform:\s*translateY\(-4px\)\s*scale\(1\.045\)/.test(css))
  check('popGrow 100% — translateY(0) scale(1) 안착', /100%\s*\{\s*opacity:\s*1;\s*transform:\s*translateY\(0\)\s*scale\(1\)/.test(css))
  check('로고 애니메이션 — .8s cubic-bezier(.22, 1, .36, 1) both', /\.gr-splash-logo\s*\{[^}]*animation:\s*grSplashPopGrow \.8s cubic-bezier\(\.22,\s*1,\s*\.36,\s*1\) both/.test(css))
  check('키프레임 wordUp — translateY(10px) → none', /@keyframes grSplashWordUp\s*\{\s*from\s*\{\s*opacity:\s*0;\s*transform:\s*translateY\(10px\)/.test(css))
  check('워드마크 애니메이션 — .66s · .46s 지연', /\.gr-splash-word\s*\{[^}]*animation:\s*grSplashWordUp \.66s cubic-bezier\(\.22,\s*1,\s*\.36,\s*1\) \.46s both/.test(css))

  // 페이드아웃 (목업 .view.to-feed .splash)
  check('종료 — opacity 0 · visibility hidden · scale(1.035)', /\.gr-splash\.gr-splash-out\s*\{[^}]*opacity:\s*0[^}]*visibility:\s*hidden[^}]*transform:\s*scale\(1\.035\)/.test(css))
  check('종료 — 0.3초 ease 페이드아웃', /\.gr-splash\.gr-splash-out\s*\{[^}]*transition:\s*opacity \.3s ease/.test(css))
  check('종료 중 터치 통과(pointer-events: none)', /\.gr-splash\.gr-splash-out\s*\{[^}]*pointer-events:\s*none/.test(css))

  // prefers-reduced-motion
  check('prefers-reduced-motion: reduce 미디어 쿼리', css.includes('@media (prefers-reduced-motion: reduce)'))
  const reduceBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
  check('reduced-motion — 로고·워드마크 애니메이션 없음', /\.gr-splash-logo,\s*\.gr-splash-word\s*\{\s*animation:\s*none/.test(reduceBlock))
  check('reduced-motion — 전환 없음', /\.gr-splash,\s*\.gr-splash\.gr-splash-out\s*\{\s*transition:\s*none/.test(reduceBlock))
}

/* ------------------------------------------------------------ 3. 타이밍 · 콜드 스타트 1회 · OAuth 스킵 */

{
  check('타이밍 — 1.2초 뒤 종료 시작(holdMs 1200)', /var holdMs = reduced \? 450 : 1200/.test(html))
  check('타이밍 — 0.3초 페이드아웃 뒤 DOM 제거(exitMs 360)', /var exitMs = reduced \? 0 : 360/.test(html))
  check('타이밍 — gr-splash-out 클래스 부여', html.includes("el.classList.add('gr-splash-out')"))
  check('DOM 제거 — removeChild', /el\.parentNode\.removeChild\(el\)/.test(html))
  check('안전망 — 5초 강제 제거', html.includes('window.setTimeout(remove, 5000)'))
  check('OAuth 콜백 — ?oauth=blofin 즉시 스킵', html.includes("params.get('oauth') === 'blofin'") && html.includes("root.classList.add('gr-splash-skip')"))
  check('OAuth 콜백 — Supabase 해시 콜백(access_token/error_*) 스킵', html.includes('access_token|error_code|error_description|error_message'))
  check('스킵 시 즉시 DOM 제거', /contains\('gr-splash-skip'\)[\s\S]*?remove\(\);[\s\S]*?return;/.test(html))
  check('reduced-motion JS 대응', html.includes("classList.add('gr-splash-reduced')"))
  check('스플래시는 React 밖 정적 DOM — 리렌더로 다시 뜨지 않음', !readFileSync('src/App.tsx', 'utf8').includes('gr-splash'))
}

/* ------------------------------------------------------------ 4. iOS 정적 시작 이미지 */

{
  const linkRe = /<link\s+rel="apple-touch-startup-image"\s+href="([^"]+)"\s+media="([^"]+)"/g
  const links = [...html.matchAll(linkRe)].map((m) => ({ href: m[1], media: m[2] }))
  check('apple-touch-startup-image 링크 존재', links.length >= 6, links.length)

  const required = ['1170x2532', '1179x2556', '1206x2622', '1284x2778', '1290x2796', '1320x2868']
  for (const size of required) {
    const href = `./splash/splash-${size}.png`
    const link = links.find((l) => l.href === href)
    check(`startup — ${size} 링크 등록`, Boolean(link))
    if (!link) continue
    const [w, h] = size.split('x').map(Number)
    const cw = w / 3
    const ch = h / 3
    check(
      `startup — ${size} media(device-width ${cw} · device-height ${ch} · dpr 3 · portrait)`,
      link.media.includes(`device-width: ${cw}px`) &&
        link.media.includes(`device-height: ${ch}px`) &&
        link.media.includes('-webkit-device-pixel-ratio: 3') &&
        link.media.includes('orientation: portrait'),
      link.media,
    )
    const file = resolve('public', link.href.replace(/^\.\//, ''))
    check(`startup — ${size} PNG 실존`, existsSync(file))
    if (existsSync(file)) {
      eq(`startup — ${size} PNG 해상도`, pngSize(file), [w, h])
      check(`startup — ${size} 파일 크기`, statSync(file).size > 1000)
    }
  }

  for (const l of links) {
    check(`startup — ${l.href} public 파일 실존`, existsSync(resolve('public', l.href.replace(/^\.\//, ''))))
    check(`startup — ${l.href} media 포함`, l.media.includes('-webkit-device-pixel-ratio'))
  }
  check('startup — 중복 href 없음', new Set(links.map((l) => l.href)).size === links.length)
}

/* ------------------------------------------------------------ 5. 서비스워커 · 버전 */

{
  const sw = readFileSync('public/sw.js', 'utf8')
  check('sw.js — 캐시 v0.16.1 로 갱신', sw.includes("const CACHE = 'groon-v0.19.2'"))
  check('sw.js — SHELL 에 groon-icon.png', sw.includes("'./icons/groon-icon.png'"))

  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.19.2', pkg.version, '0.19.2')
  check('test 스크립트에 test:v121 포함', pkg.scripts.test.includes('test:v121'))
  check('test:v121 스크립트 존재', Boolean(pkg.scripts['test:v121']))
  check('test:v121 — v121.test.ts', pkg.scripts['test:v121'].includes('tests/v121.test.ts'))
}

if (failures > 0) {
  console.error(`\n${failures} of ${checks} checks failed`)
  process.exit(1)
}
console.log(`v121: ${checks} checks passed`)
