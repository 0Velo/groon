/* Groon v0.19.0 — 🪪 v0.18.0 AlphaX 전환 롤백 가드 (BloFin 전면 복귀)
 *
 *  · v0.18.0 에서 임시로 넣었던 AlphaX(AlphaXUidCard · alphax.ts · alphax.* i18n · A97KvA · alphax-uid 배너)가
 *    앱 화면·번들에서 완전히 사라졌는지 확인한다.
 *  · 거래소 UID 인증은 BloFin 단독으로 되돌아갔다 (uidVerification · UID_EXCHANGES).
 *  · 상세 회귀 검증은 tests/v190-blofin-return.test.ts 가 맡는다.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  UID_EXCHANGES,
  exchangeLabelOf,
  parseUidVerification,
  pickVerification,
} from '../src/lib/uidVerification'
import { DICTIONARY } from '../src/lib/i18n'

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

/* ------------------------------------------------------------ 1. AlphaX 파일 제거 */

{
  check('AlphaXUidCard.tsx 삭제됨', !existsSync('src/components/AlphaXUidCard.tsx'))
  check('alphax.ts 삭제됨', !existsSync('src/lib/alphax.ts'))
  check('alphax-uid.webp 삭제됨(public)', !existsSync('public/events/alphax-uid.webp'))
  check('alphax-uid.webp 삭제됨(docs)', !existsSync('docs/events/alphax-uid.webp'))
}

/* ------------------------------------------------------------ 2. 앱 소스 AlphaX 문자열 0 */

{
  const files = [...walk('src'), 'index.html', 'public/sw.js', 'public/manifest.json']
  const hits = files.filter((file) => {
    if (/\.(webp|png|svg|jpg|woff2?)$/i.test(file)) return false
    return /alphax|A97KvA/i.test(read(file))
  })
  eq('앱 소스 AlphaX 노출 문자열 0건', hits, [])
}

/* ------------------------------------------------------------ 3. UID 인증 BloFin 단독 복귀 */

{
  eq('UID 거래소 목록 — BloFin 단독', UID_EXCHANGES.map((e) => [e.id, e.label]), [['blofin', '블로핀(BloFin)']])
  eq('거래소 라벨 — BloFin', exchangeLabelOf('blofin'), '블로핀')
  eq('거래소 라벨 — 기타', exchangeLabelOf('other'), '거래소')
  const legacy = parseUidVerification({ discord_id: 'a', exchange: 'blofin', uid: '61143752015', status: 'verified' })
  check('BloFin UID 행 파싱', Boolean(legacy) && legacy?.exchange === 'blofin' && legacy?.status === 'verified')
  const alphaRow = parseUidVerification({ discord_id: 'a', exchange: 'alphax', uid: '1234567', status: 'pending' })
  eq('AlphaX 행은 무시(BloFin 단독)', alphaRow, null)
  const list = legacy ? [legacy] : []
  eq('기본 선택 — BloFin 행', pickVerification(list)?.uid, '61143752015')
}

/* ------------------------------------------------------------ 4. i18n AlphaX 키 제거 */

{
  check('alphax.* i18n 키 ko 제거', !Object.keys(DICTIONARY.ko).some((key) => key.startsWith('alphax.')))
  check('alphax.* i18n 키 en 제거', !Object.keys(DICTIONARY.en).some((key) => key.startsWith('alphax.')))
  check('i18n ko AlphaX 문자열 없음', !/alphax|A97KvA/i.test(Object.values(DICTIONARY.ko).join('\n')))
  check('i18n en AlphaX 문자열 없음', !/alphax|A97KvA/i.test(Object.values(DICTIONARY.en).join('\n')))
}

/* ------------------------------------------------------------ 5. 버전 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.2', pkg.version, '0.19.2')
  check('test 스크립트에 test:v180 포함', pkg.scripts.test.includes('test:v180'))
  check('test:v190 스크립트 등록', Boolean(pkg.scripts['test:v190']))
}

if (failures > 0) {
  console.error(`\nv0.19.0 alphax-rollback: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.0 alphax-rollback: ${checks} checks passed`)
