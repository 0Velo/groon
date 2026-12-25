/* Groon v0.19.3 — 🪪 알파엑스(AX) 추천코드 A97KvA 단일 출처 (v0.19.1 GROON 통일 → AlphaX 전면 리뉴얼로 대체)
 *
 *  ① 상수 — `A97KvA` · https://www.alphax.com/partner/A97KvA
 *  ② 앱 전체(지갑 카드·이벤트 탭·코드 복사·공지 시드)가 A97KvA / alphax 링크 한 곳만 사용
 *  ③ 이전 BloFin 추천코드(Anbdht · GROON · partner.blofin.com · blofin.cloud) 활성 UI 잔재 0
 *  ④ 페이백·캐시백·수수료 % 문구 0
 *  ⑤ 버전 0.19.3 · 테스트 체인
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ALPHAX_CODE, ALPHAX_EXCHANGE, ALPHAX_SIGNUP_URL } from '../src/lib/alphax'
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
  eq('추천코드 A97KvA', ALPHAX_CODE, 'A97KvA')
  eq('거래소 id alphax', ALPHAX_EXCHANGE, 'alphax')
  eq('가입 링크', ALPHAX_SIGNUP_URL, 'https://www.alphax.com/partner/A97KvA')
  const src = read('src/lib/alphax.ts')
  check('alphax.ts — 페이백·% 문구 없음', !/25\s*%|70\s*%|페이백|캐시백|commission/i.test(src))
}

/* ------------------------------------------------------------ 2. 단일 출처 */

{
  const wallet = read('src/components/WalletScreen.tsx')
  const events = read('src/components/EventsScreen.tsx')
  const card = read('src/components/AlphaXUidCard.tsx')
  check('지갑 — AlphaXUidCard 사용', wallet.includes('<AlphaXUidCard'))
  check('AlphaX 카드 — ALPHAX_CODE / ALPHAX_SIGNUP_URL', card.includes("from '../lib/alphax'") && card.includes('ALPHAX_CODE') && card.includes('ALPHAX_SIGNUP_URL'))
  check('이벤트 — ALPHAX_CODE 사용', events.includes("from '../lib/alphax'") && events.includes('ALPHAX_CODE'))

  // A97KvA 하드코딩은 alphax.ts 한 곳에만 (주석 제외)
  const stripComments = (text: string): string =>
    text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const srcFiles = walk('src').filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('src/lib/alphax.ts'))
  const hardcoded = srcFiles.filter((f) => /A97KvA/.test(stripComments(read(f))))
  check('src — A97KvA 하드코딩은 alphax.ts 외 0 (코드)', hardcoded.length === 0, hardcoded)

  const signupHits = srcFiles.map((f) => stripComments(read(f))).join('\n').match(/alphax\.com\/partner\/[A-Za-z0-9_-]+/g) ?? []
  check('alphax 파트너 링크 하드코딩 0 (상수만 사용)', signupHits.length === 0, signupHits)

  const sql = read('supabase/v192_announcements.sql')
  check('공지 시드 — A97KvA 가입 링크·코드', sql.includes("'https://www.alphax.com/partner/A97KvA'") && sql.includes('A97KvA'))

  // i18n 문구
  eq('alphax.signup ko', t('alphax.signup', undefined, 'ko'), '① AlphaX 가입하기')
  check('alphax.code ko — A97KvA 자리표시자', t('alphax.code', { code: ALPHAX_CODE }, 'ko') === '추천코드 A97KvA')
  eq('alphax.copy ko', t('alphax.copy', undefined, 'ko'), '코드 복사')
  eq('alphax.copied en', t('alphax.copied', { code: ALPHAX_CODE }, 'en'), 'Referral code A97KvA copied')
  check('alphax.copyAria 자리표시자', t('alphax.copyAria', { code: ALPHAX_CODE }, 'ko').includes('A97KvA'))
  check('AlphaX 카드 — 복사 토스트에 코드 자리표시자', card.includes("t('alphax.copied', { code: ALPHAX_CODE })"))
  check('alphax.* ko/en 키 일치', JSON.stringify(Object.keys(DICTIONARY.ko).filter((k) => k.startsWith('alphax.')).sort()) === JSON.stringify(Object.keys(DICTIONARY.en).filter((k) => k.startsWith('alphax.')).sort()))
}

/* ------------------------------------------------------------ 3. BloFin 잔재 0 · % 문구 0 */

{
  const active = walk('src')
    .filter((f) => /\.(ts|tsx)$/.test(f))
    .filter((f) => !/src\/lib\/exchanges\/(blofin|liveFills|livePnl|liveSync|verified)/i.test(f))
    .filter((f) => !/useBloFinLiveFills|useBloFin|blofinOAuth|blofinConnection|blofinReferral|blofinDemoApi|blofinGuide|blofinAffiliate/i.test(f))
    .filter((f) => !/blofin/i.test(f.split('/').pop() ?? ''))

  for (const needle of ['Anbdht', 'partner.blofin.com', 'blofin.cloud', '추천코드 GROON', 'BLOFIN_REFERRAL_CODE']) {
    const hits = active.filter((f) => read(f).includes(needle))
    check(`활성 소스 — ${needle} 0건`, hits.length === 0, hits)
  }
  const i18n = read('src/lib/i18n.ts')
  check('i18n — GROON 추천 코드 문구 없음', !/추천코드 GROON|GROON으로|Referral code GROON/.test(i18n))
  check('i18n — 이전 events.blofin 키 제거', !Object.keys(DICTIONARY.ko).some((k) => k.startsWith('events.blofin')))
  const exchangeUiKeys = Object.entries(DICTIONARY.ko).filter(([k]) => /^(alphax|events|wallet\.ax|announce)\./.test(k))
  check('교환소·공지 i18n — 페이백·캐시백·% 문구 0', !exchangeUiKeys.some(([, v]) => /페이백|캐시백|\d+\s*%/.test(v)), exchangeUiKeys.filter(([, v]) => /페이백|캐시백|\d+\s*%/.test(v)))
  const events = read('src/components/EventsScreen.tsx')
  check('EventsScreen — 페이백 % 없음', !/페이백|캐시백|\d+\s*%/i.test(events))
}

/* ------------------------------------------------------------ 4. 버전 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.3', pkg.version, '0.19.3')
  check('test 체인에 test:v191 포함', pkg.scripts.test.includes('test:v191'))
  check('test:v191 스크립트', pkg.scripts['test:v191']?.includes('tests/v191-groon-referral.test.ts') ?? false)
  check('index.html — 0.19.3', read('index.html').includes('content="0.19.3"'))
  check('public/sw.js — groon-v0.19.3', read('public/sw.js').includes("const CACHE = 'groon-v0.19.3'"))
  check('public/manifest.json — 0.19.3', read('public/manifest.json').includes('"version": "0.19.3"'))
  check('docs/index.html — 0.19.3', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.19.3"'))
  check('docs/sw.js — groon-v0.19.3', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.19.3'"))
  check('docs/manifest.json — 0.19.3', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.19.3"'))
  if (existsSync('docs/assets')) {
    const assets = readdirSync('docs/assets')
    const builtJs = assets.find((name) => name.startsWith('index-') && name.endsWith('.js'))
    const js = builtJs ? read(`docs/assets/${builtJs}`) : ''
    check('빌드 JS — A97KvA · alphax 파트너 링크', js.includes('A97KvA') && js.includes('https://www.alphax.com/partner/A97KvA'))
    check('빌드 JS — Anbdht · blofin.cloud · partner.blofin.com 없음', !/Anbdht/i.test(js) && !js.includes('blofin.cloud') && !js.includes('partner.blofin.com'))
  } else {
    check('docs/assets 존재', false)
  }
}

if (failures > 0) {
  console.error(`\nv0.19.3 alphax referral: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.3 alphax referral: ${checks} checks passed`)
