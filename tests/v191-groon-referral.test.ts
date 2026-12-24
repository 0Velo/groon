/* Groon v0.19.2 — 🌱 추천코드 GROON 통일 배포
 *
 *  ① 추천코드 단일 출처 — `GROON` · https://partner.blofin.com/d/GROON
 *  ② 앱 전체(소스·i18n·배너)에 `Anbdht` / `blofin.cloud` 잔재 0
 *  ③ 블로핀 연동 배너 — public/events/blofin-connect.webp 1200×675 · docs/ 빌드 포함
 *  ④ 페이백·캐시백·수수료 % 문구 노출 0
 *  ⑤ 버전 0.19.2 · docs/ 빌드 · 테스트 체인 등록
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BLOFIN_REFERRAL_CODE, BLOFIN_REFERRAL_URL } from '../src/lib/exchanges/blofinReferral'
import { DICTIONARY, setLang, t } from '../src/lib/i18n'
import { EventsScreen } from '../src/components/EventsScreen'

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

/* ------------------------------------------------------------ 1. 추천코드 단일 출처 */

{
  eq('추천코드 GROON', BLOFIN_REFERRAL_CODE, 'GROON')
  eq('가입 링크 partner.blofin.com/d/GROON', BLOFIN_REFERRAL_URL, 'https://partner.blofin.com/d/GROON')
  const src = read('src/lib/exchanges/blofinReferral.ts')
  check('페이백·캐시백·수수료 % 문구 없음', !/25\s*%|70\s*%|페이백|캐시백|commission/i.test(src))

  const srcFiles = walk('src').filter((f) => /\.(ts|tsx|css)$/.test(f))
  const anbdhtHits = srcFiles.filter((f) => /anbdht/i.test(read(f)))
  check('src/ — Anbdht 잔재 0', anbdhtHits.length === 0, anbdhtHits)
  const cloudHits = srcFiles.filter((f) => /blofin\.cloud/i.test(read(f)))
  check('src/ — blofin.cloud 링크 잔재 0', cloudHits.length === 0, cloudHits)

  const all = srcFiles.filter((f) => /\.(ts|tsx)$/.test(f)).map(read).join('\n')
  const linkHits = all.match(/partner\.blofin\.com\/d\/[A-Za-z0-9_-]+/g) ?? []
  check('앱 내 BloFin 가입 링크 전부 /d/GROON', linkHits.length > 0 && linkHits.every((link) => link.endsWith('/d/GROON')), linkHits)
  check('referral_code 쿼리 링크 잔재 0', !/referral_code=Anbdht/.test(all))

  for (const file of [
    'src/components/WalletScreen.tsx',
    'src/components/EventsScreen.tsx',
    'src/components/BloFinConnectSheet.tsx',
  ]) {
    check(`${file} — BLOFIN_REFERRAL 상수 사용`, read(file).includes('blofinReferral') && read(file).includes('BLOFIN_REFERRAL_CODE'))
  }
}

/* ------------------------------------------------------------ 2. i18n · 화면 렌더 */

{
  setLang('ko')
  eq('events.blofin.desc ko', t('events.blofin.desc', { code: BLOFIN_REFERRAL_CODE }), '추천코드 GROON · 가입하고 API를 연동하면 실잔고·실체결을 한눈에')
  const enDesc = t('events.blofin.desc', { code: BLOFIN_REFERRAL_CODE }, 'en')
  check('events.blofin.desc en — GROON', enDesc.includes('GROON') && !enDesc.includes('Anbdht'), enDesc)
  check('wallet.blofinRefCopied — GROON', t('wallet.blofinRefCopied', { code: BLOFIN_REFERRAL_CODE }).includes('GROON'))
  const dictText = JSON.stringify([DICTIONARY.ko, DICTIONARY.en])
  check('i18n 사전 — Anbdht 0', !/anbdht/i.test(dictText))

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
  check('렌더 — BloFin 카드 추천코드 GROON', koHtml.includes('src="./events/blofin-connect.webp"') && koText.includes('추천코드 GROON') && !/anbdht/i.test(koHtml))
  check('렌더 — 페이백·% 문구 없음', !/페이백|캐시백|수수료|25\s*%|\d+\s*%/.test(koText))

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
  check('렌더 en — GROON', enText.includes('GROON') && !/anbdht/i.test(enHtml) && !/cashback|payback|\d+\s*%/i.test(enText))
  setLang('ko')
}

/* ------------------------------------------------------------ 3. 블로핀 연동 배너 */

{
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
  const docsBanner = 'docs/events/blofin-connect.webp'
  check('docs/events/blofin-connect.webp — 빌드 포함 · public 사본과 동일', existsSync(docsBanner) && readFileSync(docsBanner).equals(readFileSync(banner)))
}

/* ------------------------------------------------------------ 4. 버전 · 빌드 · 테스트 체인 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.2', pkg.version, '0.19.2')
  check('test 체인에 test:v191 포함', pkg.scripts.test.includes('test:v191'))
  check('test:v191 스크립트', pkg.scripts['test:v191']?.includes('tests/v191-groon-referral.test.ts') ?? false)
  check('index.html — groon-version 0.19.2', read('index.html').includes('<meta name="groon-version" content="0.19.2" />'))
  check('public/sw.js — 캐시 groon-v0.19.2', read('public/sw.js').includes("const CACHE = 'groon-v0.19.2'"))
  check('public/manifest.json — version 0.19.2', read('public/manifest.json').includes('"version": "0.19.2"'))
  check('docs/index.html — 0.19.2', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.19.2"'))
  check('docs/sw.js — groon-v0.19.2', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.19.2'"))
  check('docs/manifest.json — version 0.19.2', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.19.2"'))

  if (existsSync('docs/assets')) {
    const assets = readdirSync('docs/assets')
    const builtJs = assets.find((name) => name.startsWith('index-') && name.endsWith('.js'))
    const js = builtJs ? read(`docs/assets/${builtJs}`) : ''
    check('빌드 JS — GROON · partner.blofin.com/d/GROON', js.includes('GROON') && js.includes('https://partner.blofin.com/d/GROON'))
    check('빌드 JS — Anbdht · blofin.cloud 링크 0', !/Anbdht/i.test(js) && !js.includes('blofin.cloud/register'))
  } else {
    check('docs/assets 존재', false)
  }
}

if (failures > 0) {
  console.error(`\nv0.19.2 groon-referral: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.2 groon-referral: ${checks} checks passed`)
