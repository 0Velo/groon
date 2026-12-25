/* Groon v0.19.6 — 🌱 크리스마스 산타모자 아이콘 → 순수 흑백 새싹 기본 아이콘 원복
 *
 *  ① public/icons 4종 + favicon.svg — 12-18 산타모자(4921e8f) 이전 순수 흑백 새싹(864ce2b)과 SHA-256 동일
 *  ② groon-icon.png · groon-sprout-192.png · public/splash 7종 — 흑백 새싹 그대로 유지 (해시 불변)
 *  ③ iOS AppIcon 1024 · Splash 3종 — 흑백 새싹 기준 자산으로 원복
 *  ④ docs/ 빌드 산출물 — public 아이콘·스플래시와 바이트 동일
 *  ⑤ 산타모자 빨강 없음 — 아이콘·스플래시 PNG 전 픽셀 적색 편향(R − max(G,B)) ≤ 32
 *  ⑥ 버전 0.19.6 · package.json · index.html · public/sw.js · manifest · docs · test:v196 체인 등록
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'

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

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/* 비인터레이스 8-bit RGB/RGBA PNG 의 적색 편향 최댓값 — 빨간 산타모자 픽셀 감지 */
function pngMaxRedness(path: string): number {
  const buf = readFileSync(path)
  let off = 8
  let width = 0
  let height = 0
  let colorType = 0
  let bitDepth = 0
  let interlace = 0
  const idat: Buffer[] = []
  while (off < buf.length) {
    const len = buf.readUInt32BE(off)
    const type = buf.toString('ascii', off + 4, off + 8)
    const data = buf.subarray(off + 8, off + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    off += 12 + len
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`${path}: unsupported PNG (bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace})`)
  }
  const bpp = colorType === 6 ? 4 : 3
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * bpp
  const out = Buffer.alloc(height * stride)
  let p = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[p++]
    const row = raw.subarray(p, p + stride)
    p += stride
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null
    const cur = out.subarray(y * stride, (y + 1) * stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0
      const b = prev ? prev[x] : 0
      const c = prev && x >= bpp ? prev[x - bpp] : 0
      let v = row[x]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const pp = a + b - c
        const pa = Math.abs(pp - a)
        const pb = Math.abs(pp - b)
        const pc = Math.abs(pp - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      cur[x] = v & 0xff
    }
  }
  let maxRed = 0
  for (let i = 0; i < out.length; i += bpp) {
    const red = out[i] - Math.max(out[i + 1], out[i + 2])
    if (red > maxRed) maxRed = red
  }
  return maxRed
}

/* 배포되는 앱 아이콘 — 12-17 순수 흑백 새싹(864ce2b) 기준 해시 */
const BASELINE: Record<string, string> = {
  'public/icons/apple-touch-icon.png': '00a936b99fac720df91e4b60a6c834e333fb988f4241059a08e1454c4c3c7fa5',
  'public/icons/icon-192.png': 'cd84708e9a1a898093ae59ed624269e471c65dc8ba3dc237a454d6cc094a807c',
  'public/icons/icon-512.png': '87e11fc2bf4790e8b95ec7d62484b2a0af20852448f75447e294117cabfbfc54',
  'public/icons/icon-maskable-512.png': '4030650a29ae70f395e7c6ce953cfb58d8c1d01bcd9c27171d3eb5235f874ee2',
  'public/favicon.svg': '5c4071f7ccfa7580e3a0ee3f92615f2d92c6b4a69fc2e8fb5cba2f2cfffff02c',
  'public/icons/groon-icon.png': 'f807e1ea21b13ae1355396a0aebd93604ed35596285bef34b350621d8dcc8873',
  'public/icons/groon-sprout-192.png': '114482261467f5d0753be43734b2a721c12acb546b3e36e18826649e1195e176',
  'public/splash/splash-1170x2532.png': '94b7b26e6f8382c58ae93065694f6319ca6082dfe7808bb129d4c1c330e3140c',
  'public/splash/splash-1179x2556.png': '71ca5a8e99e8e34ae8065c3c394ea9f77ae5bc150e2f807739288d2b552302b8',
  'public/splash/splash-1206x2622.png': 'bcc0d21da6783fddac76a55a7a06d3a93aff49a89dbf902196c6960f158ddb4d',
  'public/splash/splash-1260x2736.png': 'dc208fad7f3cb72a847b34cc541e3855b87467cca5d268ac5da35afa21d10b30',
  'public/splash/splash-1284x2778.png': 'f4f2341f3133a9925434010acb1d0b70ba3c18060300bb1cede09b2e7a644ee1',
  'public/splash/splash-1290x2796.png': 'd1d62a10ea4fe113d0994dc4946a7f5cfbce0ce9b0dd82f0cd8ce6a0e6b10dcf',
  'public/splash/splash-1320x2868.png': '5409099756226ec8254f0cd2f346a017cb5e9f28bf2f7a09e4c4a283896fed30',
  'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png': '0951586b9e99a6ba654250927362cadab6fd0889062177a06b521e2fa3ca2e35',
  'ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732.png': '7ff27fa2bbf3f2f37e72974e33434760741e3bb116e1b60fc6ede6d978ef304b',
  'ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732-1.png': '7ff27fa2bbf3f2f37e72974e33434760741e3bb116e1b60fc6ede6d978ef304b',
  'ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732-2.png': '7ff27fa2bbf3f2f37e72974e33434760741e3bb116e1b60fc6ede6d978ef304b',
}

/* ------------------------------------------------------------ 1. 원본 자산 해시 */

for (const [path, expected] of Object.entries(BASELINE)) {
  check(`${path} 실존`, existsSync(path))
  eq(`${path} — 흑백 새싹 기준 해시`, existsSync(path) ? sha256(path) : null, expected)
}

/* ------------------------------------------------------------ 2. docs 빌드 산출물 동일 */

{
  const publicPngs = [
    'icons/apple-touch-icon.png',
    'icons/icon-192.png',
    'icons/icon-512.png',
    'icons/icon-maskable-512.png',
    'icons/groon-icon.png',
    'icons/groon-sprout-192.png',
  ]
  for (const rel of publicPngs) {
    check(`docs/${rel} 실존`, existsSync(`docs/${rel}`))
    eq(`docs/${rel} — public 과 동일`, existsSync(`docs/${rel}`) ? sha256(`docs/${rel}`) : null, sha256(`public/${rel}`))
  }
  check('docs/favicon.svg 실존', existsSync('docs/favicon.svg'))
  eq('docs/favicon.svg — public 과 동일', existsSync('docs/favicon.svg') ? sha256('docs/favicon.svg') : null, sha256('public/favicon.svg'))
  for (const [path] of Object.entries(BASELINE)) {
    if (!path.startsWith('public/splash/')) continue
    const rel = path.slice('public/'.length)
    check(`docs/${rel} 실존`, existsSync(`docs/${rel}`))
    eq(`docs/${rel} — public 과 동일`, existsSync(`docs/${rel}`) ? sha256(`docs/${rel}`) : null, sha256(path))
  }
}

/* ------------------------------------------------------------ 3. 산타모자 빨강 없음 */

for (const path of Object.keys(BASELINE)) {
  if (!path.endsWith('.png')) continue
  const maxRed = pngMaxRedness(path)
  check(`${path} — 적색 편향 없음 (${maxRed} ≤ 32)`, maxRed <= 32, maxRed)
}

/* ------------------------------------------------------------ 4. 버전 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.6', pkg.version, '0.19.6')
  check('test 체인에 test:v196 포함', pkg.scripts.test.includes('test:v196'))
  check('test:v196 스크립트', pkg.scripts['test:v196']?.includes('tests/v196-icon-restore.test.ts') ?? false)
  check('index.html — 0.19.6', read('index.html').includes('content="0.19.6"'))
  check('public/sw.js — groon-v0.19.6', read('public/sw.js').includes("const CACHE = 'groon-v0.19.6'"))
  check('public/manifest.json — 0.19.6', read('public/manifest.json').includes('"version": "0.19.6"'))
  check('docs/index.html — 0.19.6', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.19.6"'))
  check('docs/sw.js — groon-v0.19.6', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.19.6'"))
  check('docs/manifest.json — 0.19.6', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.19.6"'))
}

if (failures > 0) {
  console.error(`\nv0.19.6 icon restore: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.6 icon restore: ${checks} checks passed`)
