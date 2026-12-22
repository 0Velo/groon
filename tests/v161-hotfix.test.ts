/* Groon v0.16.1 — 🚑 차트 탭 실전(Lighter) 스크롤 잠김 핫픽스 + 지갑 탭 Lighter 1탭 연결 카드
 *
 *  ① 차트 스크롤: 캔버스/차트 래퍼 touch-action: pan-y (세로 드래그 → .chart-scroll 스크롤),
 *     [차트에 그리기] 를 하단 고정 도크에서 차트 힌트 바로 아래(스크롤 안)·[데모 | 실전(Lighter)] 위로 이동.
 *  ② 실전(Lighter) 탭을 누르면 부모가 패널 머리로 스크롤(onModeChange → scrollToTradePanel).
 *  ③ 패널 하단 여백(padding-bottom)으로 마지막 티켓·롱/숏 버튼이 탭바에 가리지 않는다.
 *  ④ 지갑 탭 Lighter 카드: 시트 없이 바로 [Lighter 1탭 연결] → 연결 후 상태(계정·담보·티어·승인) +
 *     [입금 방법] / [상세] · 기존 블로핀 잔고·데모 카드는 그대로.
 *  ⑤ 1탭 연결은 킬스위치와 무관하게 진행(승인·주문만 잠금).
 *  ⑥ 버전: package.json 0.16.1 · sw.js 캐시 groon-v0.16.1 · styles.css v161.css import · test:v161 등록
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
  check('styles.css — v161.css 를 마지막에 import', read('src/styles.css').trimEnd().endsWith("@import './styles/v161.css';"))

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

  // 3) 스크롤 컨테이너 ref + 실전 탭에서 패널 머리로 스크롤
  check('ChartScreen — chart-scroll ref', /<div className="chart-scroll" ref=\{scrollRef\}>/.test(chartSrc))
  check('ChartScreen — scrollToTradePanel 이 스크롤 컨테이너를 직접 내린다', chartSrc.includes('const scrollToTradePanel = useCallback(') && chartSrc.includes("sc.querySelector('[data-lighter-trade-panel]')") && chartSrc.includes("behavior: 'smooth'"))
  check('ChartScreen — LighterTradePanel 에 onModeChange (실전일 때만 스크롤)', chartSrc.includes('onModeChange={(next) => {') && chartSrc.includes("if (next === 'lighter') scrollToTradePanel()"))

  // 4) 하단 여백 — 마지막 티켓이 탭바·세이프에어리어에 가리지 않는다
  check('v161.css — .chart-pane .chart-scroll padding-bottom', /\.chart-pane \.chart-scroll\s*\{[^}]*padding-bottom:\s*20px;/.test(css))
  check('v161.css — 그리기 도크 인라인 스타일(테두리 제거·투명 배경)', css.includes('.chart-pane .chart-body .chart-tools-dock') && css.includes('background: transparent;') && css.includes('border-top: none;'))
  check('v161.css — -webkit-overflow-scrolling: touch 유지', css.includes('-webkit-overflow-scrolling: touch;'))
}

function walletCardTests(): void {
  const panelSrc = read('src/components/LighterTradePanel.tsx')
  const walletSrc = read('src/components/WalletScreen.tsx')
  const css = read('src/styles/v161.css')

  // 지갑 탭 — 시트 두 번 열지 않고 카드 안에 1탭 연결 버튼
  check('WalletScreen — LighterTradePanel variant="wallet" · active={!hidden}', walletSrc.includes('<LighterTradePanel') && walletSrc.includes('variant="wallet"') && walletSrc.includes('active={!hidden}'))
  check('WalletScreen — Lighter 카드 호스트 data-wallet-lighter-entry 유지', walletSrc.includes('data-wallet-lighter-entry') && walletSrc.includes('wallet-lighter-card'))
  check('WalletScreen — 상세 시트는 기존 LighterBuilderSheet 그대로', walletSrc.includes('<LighterBuilderSheet') && walletSrc.includes('onOpenDetail={() => setLighterOpen(true)}'))
  check('WalletScreen — 기존 블로핀 잔고 카드·데모 카드 유지', walletSrc.includes('data-bfba-card') && walletSrc.includes('data-wallet-demo-entry') && walletSrc.includes('BloFinConnectSheet'))

  // 패널 wallet 변형 — 카드 · 1탭 연결 · 연결 후 상태 · 입금 방법 · 상세
  check('패널 — variant/onOpenDetail/onModeChange prop', panelSrc.includes("variant?: 'chart' | 'wallet'") && panelSrc.includes('onOpenDetail?: () => void') && panelSrc.includes('onModeChange?: (mode: LighterTradeMode) => void'))
  check('패널 — 지갑 카드 루트(data-wallet-lighter-card)', panelSrc.includes('className="gtp-root gtp-root--wallet"') && panelSrc.includes('data-wallet-lighter-card'))
  check('패널 — 지갑 카드 제목 Lighter + 네트워크', panelSrc.includes('className="gtp-wallet-head"') && panelSrc.includes('<b>Lighter</b>') && panelSrc.includes('data-wallet-lighter-network') && panelSrc.includes('LIGHTER · {endpoint.network.toUpperCase()}'))
  check('패널 — 지갑 카드 [Lighter 1탭 연결] 버튼', panelSrc.includes('data-wallet-lighter-one-tap') && panelSrc.includes('data-wallet-lighter-card'))
  check('패널 — 지갑 카드도 1탭 연결 플로우 재사용(runOneTapConnect)', /data-wallet-lighter-one-tap[\s\S]{0,400}runOneTapConnect/.test(panelSrc))
  check('패널 — 지갑 카드 연결 후 상태(계정·담보·티어·승인 칩)', panelSrc.includes('data-wallet-lighter-card') && panelSrc.includes('data-lighter-account-index') && panelSrc.includes('data-lighter-tier-chip') && panelSrc.includes('data-lighter-approval-chip'))
  check('패널 — 지갑 카드 [입금 방법] · [상세] 버튼', panelSrc.includes('data-wallet-lighter-deposit') && panelSrc.includes('data-wallet-lighter-detail') && panelSrc.includes('입금 방법') && panelSrc.includes('상세'))
  check('패널 — 지갑 카드에도 LighterDepositSheet 연결', panelSrc.includes('data-wallet-lighter-deposit') && panelSrc.includes('<LighterDepositSheet'))
  check('패널 — wallet 변형은 모드를 실전으로 고정', panelSrc.includes("if (isWalletVariant && mode !== 'lighter') setMode('lighter')"))
  check('패널 — wallet 변형은 탭을 열기만 해도 WASM 14MB 를 부르지 않는다', panelSrc.includes('if (isWalletVariant) return\n    if (!openLighterMode) return\n    void ensureLighterSigner()'))
  check('패널 — 실전 탭 클릭 시 onModeChange 호출', panelSrc.includes('setMode(\'lighter\')\n              onModeChange?.(\'lighter\')'))
  check('v161.css — 지갑 Lighter 카드 스타일', css.includes('.gtp-root--wallet') && css.includes('.gtp-wallet-head') && css.includes('.gtp-wallet-actions'))
}

function oneTapUnlockTests(): void {
  const panelSrc = read('src/components/LighterTradePanel.tsx')
  // 1탭 연결은 킬스위치와 무관하게 진행 — 승인·주문만 잠금
  const connectBlock = panelSrc.slice(panelSrc.indexOf('const runOneTapConnect = useCallback('), panelSrc.indexOf('const connectWithManualKey = useCallback('))
  check('1탭 연결 — 게이트 잠금으로 조기 반환하지 않는다', connectBlock.includes('connectEvmWallet') && !connectBlock.includes('gate.approvalAllowed') && !connectBlock.includes('setFlowError(prerequisiteLockText'))
  check('1탭 연결 버튼 — locked 로 비활성화하지 않는다', !panelSrc.includes('if (locked || signerBusy)') && !panelSrc.includes('disabled={locked || signerBusy}\n'))
  check('1탭 연결 버튼 disabled 는 busy 만', panelSrc.includes('data-lighter-one-tap\n                    onClick={() => void runOneTapConnect()}\n                    disabled={signerBusy}'))
  check('빌더 승인·주문은 계속 잠금(locked / orderAllowed)', panelSrc.includes('disabled={locked || signerBusy || !sessionMatches || !account}') && panelSrc.includes('disabled={!gate.orderAllowed || !termsChecked || !confirmValidation?.ok || signerBusy || !sessionMatches}'))
  check('잠금 사유 1줄(data-lighter-lock) 유지', panelSrc.includes('data-lighter-lock') && panelSrc.includes('실주문 잠김 —'))
}

function versionTests(): void {
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.16.1', pkg.version, '0.16.1')
  check('test 스크립트에 test:v161 포함', pkg.scripts.test.includes('test:v161'))
  check('test:v161 — tests/v161-hotfix.test.ts', pkg.scripts['test:v161']?.includes('tests/v161-hotfix.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.16.1', read('public/sw.js').includes("const CACHE = 'groon-v0.16.1'"))
  check('docs/sw.js — 캐시 groon-v0.16.1', read('docs/sw.js').includes("const CACHE = 'groon-v0.16.1'"))
  check('sw.js SHELL 에 wasm 미포함 (온디맨드)', !read('public/sw.js').includes('lighter-signer.wasm'))
}

function main(): void {
  chartScrollTests()
  walletCardTests()
  oneTapUnlockTests()
  versionTests()

  if (failures > 0) {
    console.error(`\n${failures} of ${checks} checks failed`)
    process.exit(1)
  }
  console.log(`v161: ${checks} checks passed`)
}

main()
