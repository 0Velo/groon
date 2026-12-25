/* Groon v0.19.6 — 🔗 알파엑스 가입 링크 /partner/GROON 교체 (표시 추천코드 A97KvA 유지)
 *
 *  ① 상수 — ALPHAX_CODE 'A97KvA' 유지 · ALPHAX_SIGNUP_URL 'https://www.alphax.com/partner/GROON'
 *  ② 앱 소스·i18n·SQL 시드에 구 링크(/partner/A97KvA) 0건
 *  ③ 공지 초기 시드·v195 마이그레이션 링크 GROON · 본문 코드 A97KvA 유지
 *  ④ 빌드 JS(docs) — GROON 링크 포함 · 구 링크 0건
 *  ⑤ 버전 0.19.6 · test:v195 체인 등록
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ALPHAX_CODE, ALPHAX_EXCHANGE, ALPHAX_SIGNUP_URL } from '../src/lib/alphax'

const OLD = 'https://www.alphax.com/partner/A97KvA'
const NEW = 'https://www.alphax.com/partner/GROON'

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

/* ------------------------------------------------------------ 1. 상수 */

{
  eq('추천코드 A97KvA 유지', ALPHAX_CODE, 'A97KvA')
  eq('거래소 id alphax', ALPHAX_EXCHANGE, 'alphax')
  eq('가입 링크 GROON', ALPHAX_SIGNUP_URL, NEW)
  const src = read('src/lib/alphax.ts')
  check('alphax.ts — 구 링크 없음', !src.includes('/partner/A97KvA'))
  check('alphax.ts — 페이백·% 문구 없음', !/25\s*%|70\s*%|페이백|캐시백|commission/i.test(src))
}

/* ------------------------------------------------------------ 2. 소스 전체 */

{
  const srcFiles = walk('src').filter((f) => /\.(ts|tsx)$/.test(f))
  const stripComments = (text: string): string =>
    text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const oldHits = srcFiles.filter((f) => stripComments(read(f)).includes('/partner/A97KvA'))
  check('src — 구 링크(/partner/A97KvA) 하드코딩 0건', oldHits.length === 0, oldHits)
  const newHits = srcFiles.filter((f) => stripComments(read(f)).includes(NEW))
  check('src — 새 링크 하드코딩은 alphax.ts 상수만', newHits.length === 1 && newHits[0].endsWith('src/lib/alphax.ts'), newHits)
  check('index.html — 구 링크 없음', !read('index.html').includes('/partner/A97KvA'))
  check('i18n — 구 링크 없음', !read('src/lib/i18n.ts').includes('/partner/A97KvA'))
}

/* ------------------------------------------------------------ 3. SQL 시드·마이그레이션 */

{
  const seed = read('supabase/v192_announcements.sql')
  check('시드 — 링크 GROON', seed.includes(`'${NEW}'`))
  check('시드 — 구 링크 0건', !seed.includes('/partner/A97KvA'))
  check('시드 — 본문 코드 A97KvA 유지', seed.includes('그룬 공식 코드 A97KvA로 가입하고'))
  check('시드 — 중복 방지 조건도 GROON', /a\.link_url = 'https:\/\/www\.alphax\.com\/partner\/GROON'/.test(seed))

  check('v195 SQL 존재', existsSync('supabase/v195_partner_groon_link.sql'))
  const mig = existsSync('supabase/v195_partner_groon_link.sql') ? read('supabase/v195_partner_groon_link.sql') : ''
  check('v195 SQL — announcements 링크만 갱신', /update public\.announcements[\s\S]*set link_url = 'https:\/\/www\.alphax\.com\/partner\/GROON'[\s\S]*where link_url = 'https:\/\/www\.alphax\.com\/partner\/A97KvA'/.test(mig))
  check('v195 SQL — 제목·본문 미변경', !/set[\s\S]*\b(title|body|pinned|active)\s*=/.test(mig.replace(/--.*$/gm, '')))
}

/* ------------------------------------------------------------ 4. 빌드 산출물 */

{
  check('docs 존재', existsSync('docs/assets'))
  const assets = existsSync('docs/assets') ? readdirSync('docs/assets') : []
  const builtJs = assets.find((name) => name.startsWith('index-') && name.endsWith('.js'))
  const js = builtJs ? read(`docs/assets/${builtJs}`) : ''
  check('빌드 JS — GROON 링크 포함', js.includes(NEW))
  check('빌드 JS — 구 링크 0건', !js.includes('/partner/A97KvA'))
  check('빌드 JS — 추천코드 A97KvA 유지', js.includes('A97KvA'))
}

/* ------------------------------------------------------------ 5. 버전 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.6', pkg.version, '0.19.6')
  check('test 체인에 test:v195 포함', pkg.scripts.test.includes('test:v195'))
  check('test:v195 스크립트', pkg.scripts['test:v195']?.includes('tests/v195-partner-link.test.ts') ?? false)
  check('index.html — 0.19.6', read('index.html').includes('content="0.19.6"'))
  check('public/sw.js — groon-v0.19.6', read('public/sw.js').includes("const CACHE = 'groon-v0.19.6'"))
  check('public/manifest.json — 0.19.6', read('public/manifest.json').includes('"version": "0.19.6"'))
  check('docs/index.html — 0.19.6', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.19.6"'))
  check('docs/sw.js — groon-v0.19.6', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.19.6'"))
  check('docs/manifest.json — 0.19.6', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.19.6"'))
}

if (failures > 0) {
  console.error(`\nv0.19.6 partner link: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.6 partner link: ${checks} checks passed`)
