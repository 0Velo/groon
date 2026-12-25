/* Groon v0.10.2 신규 기능 단위 테스트 — `npm run test:v102`
 *
 *  · BloFin API 발급 3단계 가이드 모델 — 2.8초 간격 · 1→2→3→1 루프 · 문구
 *  · 모션 줄이기 · 연동됨 상태 접기 기본값 · 수동 전환(자동 정지) 규칙
 *  · BloFinConnectSheet.tsx 마크업 — 스텝 칩 · 장면 · 토글 · aria · 외부 미디어 없음
 *  · v102.css — 순수 CSS 키프레임 3장면 · prefers-reduced-motion · 가로 넘침 방지
 *  · package.json 버전 0.10.2 · styles.css 마지막 import
 */
import { readFileSync } from 'node:fs'
import {
  BLOFIN_GUIDE_INTERVAL_MS,
  BLOFIN_GUIDE_STEP_COUNT,
  BLOFIN_GUIDE_STEPS,
  guideAutoEnabled,
  guideCollapsedByDefault,
  nextGuideStep,
  normalizeGuideStep,
} from '../src/lib/exchanges/blofinGuide'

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

/* ------------------------------------------------------------ 1. 가이드 모델 */

{
  eq('자동 순환 간격 2.8초', BLOFIN_GUIDE_INTERVAL_MS, 2800)
  eq('단계 수 3', BLOFIN_GUIDE_STEP_COUNT, 3)
  eq('단계 id 순서', BLOFIN_GUIDE_STEPS.map((step) => step.id), [1, 2, 3])
  eq('단계 key 순서', BLOFIN_GUIDE_STEPS.map((step) => step.key), ['open', 'readonly', 'paste'])

  const [s1, s2, s3] = BLOFIN_GUIDE_STEPS
  // v0.10.3 — 실제 BloFin `Create an API Key` 화면(IMG_0359) 용어에 맞춘 문구
  eq('Step 1 제목', s1.title, 'API › Create an API Key')
  check(
    'Step 1 캡션 — Tax Report API · API Key Name: groon_read',
    ['Tax Report API', 'API Key Name', 'groon_read'].every((word) => s1.caption.includes(word)),
    s1.caption,
  )
  check('Step 2 제목 — Permissions · Read만 ON', s2.title.includes('Permissions') && s2.title.includes('Read') && s2.title.includes('ON'), s2.title)
  check(
    'Step 2 캡션 — Trade · Transfer OFF · Passphrase',
    ['Trade', 'Transfer', 'OFF', 'Passphrase'].every((word) => s2.caption.includes(word)),
    s2.caption,
  )
  check('Step 3 제목 — 키 3개 복사·붙여넣기', s3.title.includes('키 3개') && s3.title.includes('붙여넣기'), s3.title)
  check(
    'Step 3 캡션 — API Key · Secret Key · Passphrase',
    ['API Key', 'Secret Key', 'Passphrase'].every((word) => s3.caption.includes(word)),
    s3.caption,
  )

  eq('다음 단계 1→2', nextGuideStep(1), 2)
  eq('다음 단계 2→3', nextGuideStep(2), 3)
  eq('다음 단계 3→1 루프', nextGuideStep(3), 1)
  eq('다음 단계 — 범위 밖 0은 1로 접고 2', nextGuideStep(0), 2)
  eq('다음 단계 — 범위 밖 99는 3으로 접고 1', nextGuideStep(99), 1)
  eq('다음 단계 — NaN은 1로 접고 2', nextGuideStep(Number.NaN), 2)

  eq('단계 정규화 — 아래', normalizeGuideStep(-3), 1)
  eq('단계 정규화 — 위', normalizeGuideStep(7), 3)
  eq('단계 정규화 — 소수 절단', normalizeGuideStep(2.9), 2)
  eq('단계 정규화 — 문자열 숫자', normalizeGuideStep('3' as unknown as number), 3)
  eq('단계 정규화 — Infinity', normalizeGuideStep(Number.POSITIVE_INFINITY), 1)

  eq('모션 줄이기 — 기본은 자동 켬', guideAutoEnabled(false), true)
  eq('모션 줄이기 — 줄이기면 자동 끔', guideAutoEnabled(true), false)

  eq('접기 기본값 — 연동됨·카드 보기', guideCollapsedByDefault('connected', false), true)
  eq('접기 기본값 — 연동됨·정보 변경(편집)은 펼침', guideCollapsedByDefault('connected', true), false)
  eq('접기 기본값 — 미연동·편집은 펼침', guideCollapsedByDefault('unlinked', true), false)
  eq('접기 기본값 — 미연동·비편집은 접지 않음', guideCollapsedByDefault('unlinked', false), false)
  eq('접기 기본값 — 해제 상태는 접지 않음', guideCollapsedByDefault('disconnected', false), false)
}

/* ------------------------------------------------------------ 2. TSX 마크업 */

{
  const tsx = readFileSync('src/components/BloFinConnectSheet.tsx', 'utf8')
  const guideStart = tsx.indexOf('function BloFinApiGuide')
  const guideEnd = tsx.indexOf('export function BloFinConnectSheet')
  check('BloFinApiGuide 컴포넌트 존재', guideStart > 0 && guideEnd > guideStart)
  const guide = tsx.slice(guideStart, guideEnd)
  const sheet = tsx.slice(guideEnd)

  check('가이드 루트 data-bf-guide', guide.includes('data-bf-guide\n') || guide.includes('data-bf-guide '))
  check('현재 단계 data-bf-guide-step', guide.includes('data-bf-guide-step={step}'))
  check('모드 data-bf-guide-mode', guide.includes('data-bf-guide-mode='))
  check('스텝 칩 data-bf-guide-chip', guide.includes('data-bf-guide-chip={item.id}'))
  check('칩 탭 역할', guide.includes('role="tablist"') && guide.includes('role="tab"') && guide.includes('aria-selected={step === item.id}'))
  check('장면 data-bfg-scene', guide.includes('data-bfg-scene={item.id}'))
  check('장면 활성 클래스', guide.includes("step === item.id && 'is-active'"))

  check(
    'Step 1 — API › Create an API Key · Tax Report API · API Key Name: groon_read',
    ['API', 'Create an API Key', 'Tax Report API', 'API Key Name', 'groon_read', 'bfg-tap'].every((word) => guide.includes(word)),
  )
  check('Step 1 — 옛 프로필·API 관리·새 API 생성 문구 제거', !guide.includes('프로필') && !guide.includes('API 관리') && !guide.includes('새 API 생성'))
  check(
    'Step 2 — Permissions 섹션 · Read ON · Trade · Transfer OFF · Passphrase',
    ['Permissions', 'Read', 'Trade · Transfer', 'Passphrase', 'data-bfg-toggle="readonly"', 'data-bfg-toggle="locked"', 'data-bfg-pass'].every((word) => guide.includes(word)),
  )
  check('Step 2 — 옛 읽기 전용·거래·출금 문구 제거', !guide.includes('읽기 전용') && !guide.includes('거래 · 출금'))
  check(
    'Step 3 — 키 3줄(API Key · Secret Key · Passphrase) · 복사 · 슬롯',
    ['API Key', 'Secret Key', 'Passphrase', 'data-bfg-key={key}', 'data-bfg-slot="api"', 'data-bfg-slot="secret"', 'data-bfg-slot="pass"', 'bfg-copy', 'bfg-copied'].every((word) => guide.includes(word)),
  )
  check('Step 3 — Secret Key 표기', guide.includes("'Secret Key'") && !guide.includes("'Secret'"))
  check('외부 미디어 없음 — video/img/iframe 없음', !/<(video|iframe)\b/.test(guide) && !/\.(mp4|webm|gif)\b/i.test(guide))
  check('인라인 SVG 아이콘만', guide.includes('<ArrowDown') && guide.includes('<Lock') && guide.includes('<ShieldCheck'))

  check('모션 줄이기 훅 사용', tsx.includes("useMediaQuery('(prefers-reduced-motion: reduce)')"))
  check('자동 순환 — reduced/manual 이면 정지', guide.includes('const auto = guideAutoEnabled(reduced) && !manual'))
  check('자동 순환 — 2.8초 setTimeout', guide.includes('window.setTimeout') && guide.includes('BLOFIN_GUIDE_INTERVAL_MS') && guide.includes('nextGuideStep'))
  check('칩 클릭 — 수동 전환 + 자동 정지', guide.includes('setStep(normalizeGuideStep(value))') && guide.includes('setManual(true)'))

  check('시트 — 연동됨 토글 버튼', sheet.includes('data-bf-guide-toggle') && sheet.includes('발급 방법 보기') && sheet.includes('발급 방법 접기') && sheet.includes('aria-expanded={guideOpen}'))
  check('시트 — 입력 폼일 때 바로 보임', sheet.includes('const guideVisible = editing || (connectedCard && guideOpen)'))
  check('시트 — 연동됨 기본 접힘 규칙 사용', sheet.includes('guideCollapsedByDefault('))
  check('시트 — 가이드는 히어로 아래·폼 위', sheet.indexOf('<BloFinApiGuide />') > sheet.indexOf('bf-readonly') && sheet.indexOf('<BloFinApiGuide />') < sheet.indexOf('bf-form'))
  check('시트 — 토글·연동 카드보다 먼저 가이드', sheet.indexOf('data-bf-guide-toggle') < sheet.indexOf('<BloFinApiGuide />'))
}

/* ------------------------------------------------------------ 3. v102.css */

{
  const css = readFileSync('src/styles/v102.css', 'utf8')
  const stylesEntry = readFileSync('src/styles.css', 'utf8')

  check('v102.css import', /@import '\.\/styles\/v102\.css';/.test(stylesEntry))
  check('v102 가 v101 뒤', stylesEntry.indexOf('./styles/v102.css') > stylesEntry.indexOf('./styles/v101.css'))

  check('딥블랙 카드', css.includes('#0b0b0e') && css.includes('radial-gradient'))
  check('모노톤 — 색상 강조 없음(빨강·파랑·초록 hex 없음)', !/#(?:0a84ff|1d9bf0|22c55e|ef4444|b42318|10b981)/i.test(css))
  check('가로 넘침 방지 — overflow hidden', /\.bfg\s*\{[^}]*overflow:\s*hidden/.test(css))
  check('100vw 사용 없음', !css.includes('100vw'))
  check('고정 px 폭 390 초과 없음', [...css.matchAll(/(?:^|[^-])width:\s*(\d+)px/g)].every((match) => Number(match[1]) <= 390))

  for (const name of [
    'bfgProgress',
    'bfgIn',
    'bfgOut',
    'bfgPress',
    'bfgTap',
    'bfgSwOn',
    'bfgKnobOn',
    'bfgShake',
    'bfgFocus',
    'bfgDots',
    'bfgCaret',
    'bfgIc',
    'bfgDrop',
    'bfgFill',
  ]) {
    check(`키프레임 @keyframes ${name}`, css.includes(`@keyframes ${name}`) && css.includes(`animation:`) && css.includes(name))
  }

  check('진행 바 2.8s 선형', /animation:\s*bfgProgress\s+2\.8s\s+linear/.test(css))
  check('Step 1 탭 링 2회', /animation:\s*bfgTap\s+[^;]*\s2\s+both/.test(css))
  check('Step 2 토글 ON 지연 등장', /bfgSwOn[^;]*0\.68s/.test(css) && /bfgKnobOn[^;]*0\.68s/.test(css))
  check('Step 2 잠금 흔들림', /bfgShake[^;]*1\.45s/.test(css))
  check('Step 2 Passphrase 점 타이핑 steps', /bfgDots[^;]*steps\(8/.test(css))
  check('Step 3 복사 체크 순차 지연', /--bfg-c:\s*0\.72s/.test(css) && /--bfg-c:\s*1s/.test(css) && /--bfg-c:\s*1\.28s/.test(css))
  check('Step 3 슬롯 채움 3단계 지연', /nth-child\(1\)\s*i[^}]*1\.5s/.test(css) && /nth-child\(2\)\s*i[^}]*1\.72s/.test(css) && /nth-child\(3\)\s*i[^}]*1\.94s/.test(css))

  check('prefers-reduced-motion 미디어 쿼리', css.includes('@media (prefers-reduced-motion: reduce)'))
  const reducedBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
  check('reduced — 애니메이션 제거', /animation:\s*none\s*!important/.test(reducedBlock) && /transition:\s*none\s*!important/.test(reducedBlock))
  check('reduced — 진행 바 숨김', /\.bfg-progress\s*\{\s*display:\s*none/.test(reducedBlock))

  check('외부 리소스 url() 없음', !/url\(/.test(css))
  check('연동됨 토글 스타일', css.includes('.bf-guide-toggle') && css.includes('.bf-guide-chev.is-open'))
  check('v0.10.3 — Step 1 용어 스타일', css.includes('.bfg-row--usage') && css.includes('.bfg-row--name') && css.includes('.bfg-radio') && css.includes('.bfg-row-sub') && css.includes('.bfg-row-val'))
  check('v0.10.3 — Step 2 Permissions 섹션 라벨 스타일', css.includes('.bfg-sec'))
  check('v0.10.3 — 무대가 커진 장면을 담는다', /\.bfg-stage\s*\{[^}]*height:\s*172px/.test(css))
}

/* ------------------------------------------------------------ 4. 버전 */

{
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.19.3', pkg.version, '0.19.3')
  check('test 스크립트에 test:v102 포함', pkg.scripts.test.includes('test:v102'))
  check('test:v102 스크립트 존재', Boolean(pkg.scripts['test:v102']))
}

if (failures > 0) {
  console.error(`\n${failures} of ${checks} checks failed`)
  process.exit(1)
}
console.log(`✓ ${checks} checks passed`)
