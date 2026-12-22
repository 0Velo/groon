/* Groon v0.16.4 — 🔗 WalletConnect 연동 + 모바일 지갑 딥링크 폴백
 *
 *  ① walletConnect.ts: VITE_WALLETCONNECT_PROJECT_ID 가 있을 때만 @walletconnect/ethereum-provider 를
 *     동적 import() 로 불러와 EthereumProvider.init({ projectId, chains:[42161,1], optionalChains, showQrModal, metadata }).
 *  ② connect() → EIP-1193 provider 반환 — lighter.ts connectEvmWallet · lighterSigner.ts personalSignL1Message 와 그대로 호환.
 *  ③ 세션 재사용(provider.session) · restoreWalletConnectSession · disconnect + 저장 플래그.
 *  ④ 미설정·실패 시 깨지지 않고 MetaMask / Phantom 딥링크 폴백 카드(빨간 에러 문구 제거).
 *  ⑤ window.ethereum 우선순위 → 없으면 WalletConnect 모달 → 둘 다 없으면 딥링크 카드.
 *  ⑥ CSP(vercel.json) WalletConnect relay/RPC/verify 도메인 · 초기 엔트리 청크에 @walletconnect 0바이트.
 *  ⑦ 버전 0.16.4 · sw.js groon-v0.16.5 · test:v162 등록.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  WALLETCONNECT_CHAINS,
  WALLETCONNECT_METADATA,
  WALLETCONNECT_OPTIONAL_CHAINS,
  WALLETCONNECT_SESSION_FLAG_KEY,
  WALLET_DEEPLINKS,
  WalletConnectUnavailableError,
  __resetWalletConnectForTest,
  connectWalletConnect,
  disconnectWalletConnect,
  getActiveEvmProvider,
  getWalletConnectProvider,
  hasWalletConnectSessionFlag,
  isWalletConnectConfigured,
  restoreWalletConnectSession,
  walletConnectErrorMessage,
  walletConnectNotice,
  walletConnectProjectId,
  walletConnectStatus,
  type WalletConnectInitOptions,
  type WalletConnectProviderLike,
  type WalletConnectStorageLike,
} from '../src/lib/exchanges/walletConnect'
import { connectEvmWallet } from '../src/lib/exchanges/lighter'
import { personalSignL1Message } from '../src/lib/exchanges/lighterSigner'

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

function listSourceFiles(dir = 'src'): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...listSourceFiles(full))
    else if (/\.(ts|tsx|js|jsx)$/.test(name)) out.push(full)
  }
  return out
}

/* ------------------------------------------------------------ 가짜 WalletConnect */

function makeFakeProvider(opts: { initialSession?: unknown; failConnect?: string } = {}) {
  let session: unknown = opts.initialSession ?? null
  const calls: Array<{ method: string; args?: unknown }> = []
  const listeners: Record<string, Array<(...args: unknown[]) => void>> = {}
  const address = `0x${'11'.repeat(20)}`
  const provider = {
    calls,
    get session() {
      return session
    },
    get accounts() {
      return session ? [address] : []
    },
    async connect() {
      calls.push({ method: 'connect' })
      if (opts.failConnect) throw new Error(opts.failConnect)
      session = { topic: 'fake-topic', namespaces: {} }
    },
    async disconnect() {
      calls.push({ method: 'disconnect' })
      session = null
    },
    async request(args: { method: string; params?: unknown }) {
      calls.push({ method: 'request', args })
      if (args.method === 'eth_requestAccounts') return [address]
      if (args.method === 'personal_sign') return `0x${'ab'.repeat(65)}`
      return null
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      ;(listeners[event] ||= []).push(listener)
    },
    removeListener() {},
    emit(event: string, ...args: unknown[]) {
      for (const listener of listeners[event] ?? []) listener(...args)
    },
  }
  return provider
}

function makeStorage(): WalletConnectStorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = {}
  return {
    data,
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null
    },
    setItem(key, value) {
      data[key] = value
    },
    removeItem(key) {
      delete data[key]
    },
  }
}

function makeLoader(provider: ReturnType<typeof makeFakeProvider>, initCalls: WalletConnectInitOptions[]) {
  return async () => ({
    EthereumProvider: {
      async init(options: WalletConnectInitOptions) {
        initCalls.push(options)
        return provider as unknown as WalletConnectProviderLike
      },
    },
  })
}

/* ------------------------------------------------------------ 1. 설정 · 딥링크 */

function configTests(): void {
  eq('프로젝트 ID — 미설정이면 빈 문자열', walletConnectProjectId({}), '')
  eq('프로젝트 ID — 공백만 있으면 미설정', walletConnectProjectId({ VITE_WALLETCONNECT_PROJECT_ID: '   ' }), '')
  eq('프로젝트 ID — 자리표시자(your_…)는 미설정으로 본다', walletConnectProjectId({ VITE_WALLETCONNECT_PROJECT_ID: 'your_project_id' }), '')
  eq('프로젝트 ID — 앞뒤 공백을 다듬어 반환', walletConnectProjectId({ VITE_WALLETCONNECT_PROJECT_ID: '  abc123  ' }), 'abc123')
  check('isWalletConnectConfigured — 설정 시 true', isWalletConnectConfigured({ VITE_WALLETCONNECT_PROJECT_ID: 'abc123' }))
  check('isWalletConnectConfigured — 미설정 시 false', !isWalletConnectConfigured({}))
  eq('walletConnectStatus — configured / unconfigured', [walletConnectStatus({ VITE_WALLETCONNECT_PROJECT_ID: 'abc' }), walletConnectStatus({})], ['configured', 'unconfigured'])
  check('walletConnectNotice — 설정 시 WalletConnect 활성화 안내', walletConnectNotice({ VITE_WALLETCONNECT_PROJECT_ID: 'abc' }).includes('WalletConnect 활성화됨'))
  check('walletConnectNotice — 미설정 시 딥링크 안내', walletConnectNotice({}).includes('아래 지갑 앱에서'))

  // 체인 · 메타데이터 · 딥링크 (plan.md 고정값)
  eq('필수 체인 — [42161, 1]', [...WALLETCONNECT_CHAINS], [42161, 1])
  eq('선택 체인 — v0.16.4 주요 EVM 체인 전체', [...WALLETCONNECT_OPTIONAL_CHAINS], [1, 42161, 8453, 10, 56, 137, 43114, 324, 59144, 534352, 999])
  eq('메타데이터 name — Groon', WALLETCONNECT_METADATA.name, 'Groon')
  eq('메타데이터 description', WALLETCONNECT_METADATA.description, 'Groon — Crypto Chart & Lighter Trading')
  eq('메타데이터 url', WALLETCONNECT_METADATA.url, 'https://groon-steel.vercel.app')
  check('메타데이터 icons — groon-steel 아이콘', Array.isArray(WALLETCONNECT_METADATA.icons) && WALLETCONNECT_METADATA.icons[0].startsWith('https://groon-steel.vercel.app/icons/'))
  eq('딥링크 MetaMask', WALLET_DEEPLINKS.metamask, 'https://metamask.app.link/dapp/groon-steel.vercel.app')
  eq('딥링크 Phantom', WALLET_DEEPLINKS.phantom, 'https://phantom.app/ul/browse/https%3A%2F%2Fgroon-steel.vercel.app?ref=https%3A%2F%2Fgroon-steel.vercel.app')
  eq('세션 플래그 키', WALLETCONNECT_SESSION_FLAG_KEY, 'groon.walletconnect.session')
}

/* ------------------------------------------------------------ 2. 지연 로딩 · 연결 · 호환 */

async function connectTests(): Promise<void> {
  // (a) 미설정이면 로더를 부르지도 않고 not_configured
  __resetWalletConnectForTest()
  let called = 0
  const noopLoader = async () => {
    called += 1
    return {}
  }
  let unconfiguredError: unknown = null
  try {
    await connectWalletConnect({ env: {}, load: noopLoader, storage: makeStorage() })
  } catch (error) {
    unconfiguredError = error
  }
  check('미설정 — WalletConnectUnavailableError(not_configured)', unconfiguredError instanceof WalletConnectUnavailableError && unconfiguredError.code === 'not_configured')
  eq('미설정 — 동적 로더 호출 0회', called, 0)
  check('미설정 — 안내 문구에 지갑 앱 폴백', walletConnectErrorMessage(unconfiguredError).includes('아래 지갑 앱에서'))

  // (b) 설정돼 있으면 init 옵션 그대로 + connect() 후 EIP-1193 provider 반환
  __resetWalletConnectForTest()
  const env = { VITE_WALLETCONNECT_PROJECT_ID: 'proj-1234567890' }
  const storage = makeStorage()
  const initCalls: WalletConnectInitOptions[] = []
  const fake = makeFakeProvider()
  const provider = await connectWalletConnect({ env, load: makeLoader(fake, initCalls), storage })
  eq('init 1회 호출', initCalls.length, 1)
  eq('init — projectId', initCalls[0]?.projectId, 'proj-1234567890')
  eq('init — chains [42161, 1]', initCalls[0]?.chains, [42161, 1])
  eq('init — optionalChains v0.16.4 전체 체인', initCalls[0]?.optionalChains, [1, 42161, 8453, 10, 56, 137, 43114, 324, 59144, 534352, 999])
  eq('init — showQrModal true', initCalls[0]?.showQrModal, true)
  eq('init — metadata', initCalls[0]?.metadata, WALLETCONNECT_METADATA)
  check('connect() 호출됨', fake.calls.some((call) => call.method === 'connect'))
  check('provider.session 생성', Boolean(provider.session))
  check('저장 플래그 set', hasWalletConnectSessionFlag(storage) && storage.data[WALLETCONNECT_SESSION_FLAG_KEY] === '1')
  eq('getWalletConnectProvider — 활성 provider', getWalletConnectProvider(), provider)

  // (c) 기존 Lighter 코드와 인터페이스 호환 — connectEvmWallet · personalSignL1Message
  const address = await connectEvmWallet(provider)
  eq('connectEvmWallet — 주소 반환', address, `0x${'11'.repeat(20)}`)
  const accountCall = fake.calls.find((call) => call.method === 'request' && (call.args as { method: string }).method === 'eth_requestAccounts')
  check('connectEvmWallet — eth_requestAccounts 전달', Boolean(accountCall))

  const signature = await personalSignL1Message(provider, address ?? '', 'Groon Lighter sign')
  eq('personalSignL1Message — 65바이트 서명 반환', signature, `0x${'ab'.repeat(65)}`)
  const signCall = fake.calls.find((call) => call.method === 'request' && (call.args as { method: string }).method === 'personal_sign')?.args as
    | { method: string; params?: unknown[] }
    | undefined
  eq('personalSignL1Message — personal_sign [message, address] 로 전달', signCall?.params, ['Groon Lighter sign', `0x${'11'.repeat(20)}`])

  // (d) 세션 재사용 — 다시 연결해도 init/connect 재호출 없음
  const again = await connectWalletConnect({ env, load: makeLoader(fake, initCalls), storage })
  eq('재연결 — 같은 provider 재사용', again, provider)
  eq('재연결 — init 추가 호출 없음', initCalls.length, 1)
  eq('재연결 — connect 추가 호출 없음', fake.calls.filter((call) => call.method === 'connect').length, 1)

  // (e) init 직후 session 이 이미 있으면 모달(connect) 없이 재사용
  __resetWalletConnectForTest()
  const restoredInit: WalletConnectInitOptions[] = []
  const persisted = makeFakeProvider({ initialSession: { topic: 'persisted' } })
  const restored = await connectWalletConnect({ env, load: makeLoader(persisted, restoredInit), storage: makeStorage() })
  eq('저장 세션 — connect() 호출 없음', persisted.calls.filter((call) => call.method === 'connect').length, 0)
  check('저장 세션 — provider 반환', restored.session !== undefined && restored.session !== null)

  // (f) 실패 정규화 — 로더 오류 · 사용자 취소
  __resetWalletConnectForTest()
  let loadError: unknown = null
  try {
    await connectWalletConnect({
      env,
      storage: makeStorage(),
      load: async () => {
        throw new Error('chunk load failed')
      },
    })
  } catch (error) {
    loadError = error
  }
  check('로더 실패 — code load_failed', loadError instanceof WalletConnectUnavailableError && loadError.code === 'load_failed')
  check('로더 실패 — 친절 안내 문구', walletConnectErrorMessage(loadError).includes('WalletConnect를 불러오지 못했어요'))

  __resetWalletConnectForTest()
  const rejecting = makeFakeProvider({ failConnect: 'User rejected.' })
  let rejectError: unknown = null
  try {
    await connectWalletConnect({ env, storage: makeStorage(), load: makeLoader(rejecting, []) })
  } catch (error) {
    rejectError = error
  }
  check('사용자 취소 — code rejected', rejectError instanceof WalletConnectUnavailableError && rejectError.code === 'rejected')
  check('사용자 취소 — 안내 문구에 취소 + 딥링크 폴백', walletConnectErrorMessage(rejectError).includes('취소') && walletConnectErrorMessage(rejectError).includes('지갑 앱에서 열어 주세요'))

  __resetWalletConnectForTest()
  const failing = makeFakeProvider({ failConnect: 'relay offline' })
  let connectFail: unknown = null
  try {
    await connectWalletConnect({ env, storage: makeStorage(), load: makeLoader(failing, []) })
  } catch (error) {
    connectFail = error
  }
  check('연결 실패 — code connect_failed', connectFail instanceof WalletConnectUnavailableError && connectFail.code === 'connect_failed')
  check('연결 실패 — 빨간 에러 대신 폴백 안내', walletConnectErrorMessage(connectFail).includes('지갑 앱에서 열어 주세요'))
}

/* ------------------------------------------------------------ 3. 세션 복원 · 해제 · 우선순위 */

async function sessionTests(): Promise<void> {
  const env = { VITE_WALLETCONNECT_PROJECT_ID: 'proj-1234567890' }

  // restore — 플래그 없으면 로더 호출 없음
  __resetWalletConnectForTest()
  let loadCount = 0
  const countedLoader = async () => {
    loadCount += 1
    return {}
  }
  const none = await restoreWalletConnectSession({ env, storage: makeStorage(), load: countedLoader })
  check('restore — 플래그 없으면 null', none === null)
  eq('restore — 플래그 없으면 로더 미호출(지연 유지)', loadCount, 0)

  // restore — 플래그 있고 저장 세션 있으면 모달 없이 provider 복원
  __resetWalletConnectForTest()
  const storage = makeStorage()
  storage.setItem(WALLETCONNECT_SESSION_FLAG_KEY, '1')
  const persisted = makeFakeProvider({ initialSession: { topic: 'persisted' } })
  const restored = await restoreWalletConnectSession({ env, storage, load: makeLoader(persisted, []) })
  check('restore — 저장 세션 provider 반환', restored !== null && getWalletConnectProvider() === restored)
  eq('restore — 모달(connect) 없음', persisted.calls.filter((call) => call.method === 'connect').length, 0)

  // restore — 플래그는 있으나 세션이 사라졌으면 null + 플래그 정리
  __resetWalletConnectForTest()
  const staleStorage = makeStorage()
  staleStorage.setItem(WALLETCONNECT_SESSION_FLAG_KEY, '1')
  const empty = makeFakeProvider()
  const stale = await restoreWalletConnectSession({ env, storage: staleStorage, load: makeLoader(empty, []) })
  check('restore — 세션 없으면 null', stale === null)
  check('restore — 세션 없으면 플래그 정리', !hasWalletConnectSessionFlag(staleStorage))

  // disconnect — provider.disconnect + 플래그 제거 + active 해제
  __resetWalletConnectForTest()
  const dStorage = makeStorage()
  const dInit: WalletConnectInitOptions[] = []
  const dFake = makeFakeProvider()
  await connectWalletConnect({ env, storage: dStorage, load: makeLoader(dFake, dInit) })
  check('disconnect 전 — 활성 provider 있음', getWalletConnectProvider() !== null)
  await disconnectWalletConnect({ storage: dStorage })
  check('disconnect — provider.disconnect 호출', dFake.calls.some((call) => call.method === 'disconnect'))
  check('disconnect — active provider 해제', getWalletConnectProvider() === null)
  check('disconnect — 세션 플래그 제거', !hasWalletConnectSessionFlag(dStorage))

  // disconnect 이벤트 — 지갑 앱에서 세션이 끊기면 active 해제 + 플래그 제거
  __resetWalletConnectForTest()
  const eStorage = makeStorage()
  const eFake = makeFakeProvider()
  await connectWalletConnect({ env, storage: eStorage, load: makeLoader(eFake, []) })
  eFake.emit('disconnect')
  check('disconnect 이벤트 — active 해제', getWalletConnectProvider() === null)
  check('disconnect 이벤트 — 세션 플래그 제거', !hasWalletConnectSessionFlag(eStorage))

  // 우선순위 — window.ethereum 이 있으면 항상 그것, 없으면 WalletConnect 세션 provider
  __resetWalletConnectForTest()
  const wStorage = makeStorage()
  const wFake = makeFakeProvider()
  const wcProvider = await connectWalletConnect({ env, storage: wStorage, load: makeLoader(wFake, []) })
  eq('getActiveEvmProvider — 주입 지갑 없으면 WalletConnect provider', getActiveEvmProvider(), wcProvider)

  const injected = {
    async request() {
      return []
    },
  }
  const g = globalThis as unknown as { window?: unknown }
  const prevWindow = g.window
  g.window = { ethereum: injected }
  eq('getActiveEvmProvider — window.ethereum 우선', getActiveEvmProvider(), injected)
  g.window = {}
  eq('getActiveEvmProvider — window.ethereum 없으면 다시 WalletConnect', getActiveEvmProvider(), wcProvider)
  g.window = prevWindow
}

/* ------------------------------------------------------------ 4. UI 흐름 · 소스 경계 */

function uiTests(): void {
  const wcSrc = read('src/lib/exchanges/walletConnect.ts')
  const panelSrc = read('src/components/LighterTradePanel.tsx')
  const sheetSrc = read('src/components/LighterBuilderSheet.tsx')
  const fallbackSrc = read('src/components/WalletConnectFallback.tsx')

  // 동적 import 경계 — walletConnect.ts 외에는 @walletconnect 정적 import 금지
  check('walletConnect.ts — @walletconnect/ethereum-provider 동적 import()', wcSrc.includes("import('@walletconnect/ethereum-provider')"))
  check('walletConnect.ts — 정적 import 없음', !/^\s*import\s+[^\n]*@walletconnect/m.test(wcSrc) && !/from\s+['"]@walletconnect/.test(wcSrc))
  const staticOffenders = listSourceFiles('src').filter((file) => {
    if (file.endsWith('walletConnect.ts')) return false
    const text = read(file)
    return /from\s+['"]@walletconnect/.test(text) || /import\s+['"]@walletconnect/.test(text)
  })
  eq('src — 다른 파일에서 @walletconnect 정적 import 0', staticOffenders, [])

  // 패널 — 1탭 연결 우선순위: window.ethereum → WalletConnect 모달 → 모바일 안내 카드
  const connectBlock = panelSrc.slice(panelSrc.indexOf('const runOneTapConnect = useCallback('), panelSrc.indexOf('const connectWithManualKey = useCallback('))
  const injectedIdx = connectBlock.indexOf('getInjectedEvmProvider()')
  const wcIdx = connectBlock.indexOf('connectWalletConnect()')
  const helpIdx = connectBlock.indexOf('setMobileHelp({ message: null })')
  check('패널 — getInjectedEvmProvider 우선', injectedIdx >= 0 && wcIdx > injectedIdx)
  check('패널 — WalletConnect 설정 확인 후 connectWalletConnect() 호출', connectBlock.includes("walletEnv.walletConnect !== 'configured'") && wcIdx > connectBlock.indexOf("walletEnv.walletConnect !== 'configured'"))
  check('패널 — 둘 다 없으면 빨간 에러 대신 mobileHelp 카드', helpIdx > 0 && !connectBlock.includes('이 브라우저에는 EVM 지갑'))
  check('패널 — 빨간 no-wallet 문구 제거', !panelSrc.includes('이 브라우저에는 EVM 지갑(메타마스크 등)이 없어요'))
  check('패널 — WalletConnect 실패 시 walletConnectErrorMessage 로 카드 표시', connectBlock.includes('walletConnectErrorMessage(error)') && connectBlock.includes('setMobileHelp({ message: walletConnectErrorMessage(error) })'))
  check('패널 — wallet 변형에도 WalletConnectFallback(variant="wallet")', panelSrc.includes('variant="wallet"') && panelSrc.includes('variant="chart"'))
  const panelFallbackCount = panelSrc.split('<WalletConnectFallback').length - 1
  eq('패널 — 차트·지갑 두 변형 모두 폴백 카드 2곳', panelFallbackCount, 2)
  check('패널 — 승인 서명은 주입 지갑 우선의 getActiveEvmProvider', panelSrc.includes('const provider = getActiveEvmProvider()') && panelSrc.includes('getActiveEvmProvider,'))
  check('패널 — WalletConnect 세션 복원 effect', panelSrc.includes('restoreWalletConnectSession()'))
  check('패널 — 기존 1탭 버튼 data 속성 유지', panelSrc.includes('data-lighter-one-tap') && panelSrc.includes('data-wallet-lighter-one-tap') && panelSrc.includes('data-lighter-approval-chip'))

  // 빌더 시트 — 같은 우선순위 + data-lighter-no-wallet 회귀 유지
  const sheetConnect = sheetSrc.slice(sheetSrc.indexOf('const connectWallet = useCallback('), sheetSrc.indexOf('const loadAccounts = useCallback('))
  check('시트 — getInjectedEvmProvider 우선 → connectWalletConnect()', sheetConnect.indexOf('getInjectedEvmProvider()') >= 0 && sheetConnect.indexOf('connectWalletConnect()') > sheetConnect.indexOf('getInjectedEvmProvider()'))
  check('시트 — WalletConnect 설정 없으면 모바일 카드', sheetConnect.includes("walletEnv.walletConnect !== 'configured'") && sheetConnect.includes('setMobileHelp({ message: null })'))
  check('시트 — WalletConnect 실패 시 카드 메시지', sheetConnect.includes('setMobileHelp({ message: walletConnectErrorMessage(error) })'))
  check('시트 — WalletConnectFallback + 기존 data-lighter-no-wallet 유지', sheetSrc.includes('<WalletConnectFallback') && sheetSrc.includes('data-lighter-no-wallet') && sheetSrc.includes('data-lighter-connect'))
  check('시트 — WalletConnect 모듈이면 연결됨 표시(providerAvailable)', sheetSrc.includes("walletEnv.injected || walletEnv.walletConnect === 'configured'"))

  // 폴백 카드 — 딥링크 버튼 2종 + 상태 문구
  check('폴백 카드 — MetaMask 딥링크 버튼', fallbackSrc.includes('WALLET_DEEPLINKS.metamask') && fallbackSrc.includes('data-deeplink-metamask') && fallbackSrc.includes('MetaMask에서 열기'))
  check('폴백 카드 — Phantom 딥링크 버튼', fallbackSrc.includes('WALLET_DEEPLINKS.phantom') && fallbackSrc.includes('data-deeplink-phantom') && fallbackSrc.includes('Phantom에서 열기'))
  check('폴백 카드 — WalletConnect 상태 속성·안내', fallbackSrc.includes('data-walletconnect-fallback') && fallbackSrc.includes('data-walletconnect-status') && fallbackSrc.includes('data-walletconnect-note') && fallbackSrc.includes('walletConnectNotice'))
  check('폴백 카드 — configured / unconfigured 문구 분기', fallbackSrc.includes("configured") && fallbackSrc.includes('WalletConnect 지갑 선택 모달'))

  // 스타일
  check('styles.css — v162.css import', read('src/styles.css').includes("@import './styles/v162.css';"))
  const css = read('src/styles/v162.css')
  check('v162.css — 폴백 카드 규칙', css.includes('.wcf') && css.includes('.wcf-actions') && css.includes('.wcf-btn--dark') && css.includes('grid-template-columns: 1fr 1fr'))
}

/* ------------------------------------------------------------ 5. CSP · 빌드 번들 경계 */

function cspAndBundleTests(): void {
  const vercel = JSON.parse(read('vercel.json')) as {
    headers: Array<{ headers: Array<{ key: string; value: string }> }>
  }
  const csp = vercel.headers[0].headers.find((item) => item.key === 'Content-Security-Policy')?.value ?? ''
  const directives: Record<string, string> = {}
  for (const part of csp.split(';')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const [name, ...rest] = trimmed.split(/\s+/)
    directives[name] = rest.join(' ')
  }
  const connect = directives['connect-src'] ?? ''
  const frame = directives['frame-src'] ?? ''

  // connect-src — WalletConnect relay/RPC/verify
  for (const host of [
    'wss://relay.walletconnect.com',
    'wss://relay.walletconnect.org',
    'https://rpc.walletconnect.com',
    'https://rpc.walletconnect.org',
    'https://pulse.walletconnect.org',
    'https://api.web3modal.org',
    'https://verify.walletconnect.com',
    'https://verify.walletconnect.org',
  ]) {
    check(`CSP connect-src — ${host}`, connect.split(/\s+/).includes(host))
  }
  // frame-src — verify iframe
  check('CSP frame-src — verify.walletconnect.com/.org', frame.includes('https://verify.walletconnect.com') && frame.includes('https://verify.walletconnect.org'))
  // 기존 CSP 유지 (회귀)
  check('CSP connect-src — 기존 Supabase·OKX·Lighter 유지', connect.includes('https://egvgrjrfirkoegvscohw.supabase.co') && connect.includes('wss://ws.okx.com') && connect.includes('https://mainnet.zklighter.elliot.ai'))
  check('CSP script-src — wasm-unsafe-eval 유지', (directives['script-src'] ?? '').includes("'wasm-unsafe-eval'"))
  check('CSP — frame-ancestors none 유지', directives['frame-ancestors'] === "'none'")

  // 빌드 산출물 — 엔트리 청크에 @walletconnect/relay 0바이트, 동적 청크에만 존재
  const indexHtml = read('docs/index.html')
  const entryMatch = indexHtml.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/)
  check('docs/index.html — 엔트리 청크 참조', Boolean(entryMatch))
  const entryPath = `docs/assets/${entryMatch?.[1] ?? ''}`
  check('엔트리 청크 존재', existsSync(entryPath))
  const entry = existsSync(entryPath) ? read(entryPath) : ''
  check('엔트리 청크 — relay.walletconnect 없음 (지연 로딩 경계)', !entry.includes('relay.walletconnect'))
  check('엔트리 청크 — @walletconnect 런타임 없음', !entry.includes('@walletconnect/ethereum-provider') && !entry.includes('api.web3modal.org'))
  check('엔트리 청크 — 크기 비대화 없음 (< 1.2MB)', entry.length > 0 && entry.length < 1_200_000)

  const assets = readdirSync('docs/assets').filter((name) => name.endsWith('.js'))
  const lazyWc = assets.filter((name) => read(`docs/assets/${name}`).includes('relay.walletconnect'))
  check('동적 청크 — WalletConnect 코드는 별도 청크에만', lazyWc.length > 0 && !lazyWc.includes(entryMatch?.[1] ?? ''))
  const lazyAppKit = assets.filter((name) => read(`docs/assets/${name}`).includes('api.web3modal.org') || name.startsWith('w3m-modal-'))
  check('동적 청크 — Reown/Web3Modal 모달 별도 청크', lazyAppKit.length > 0)
  check('엔트리 청크 — 앱 코드(WalletConnect 설정 안내)는 포함', entry.includes('WalletConnect 활성화됨') || entry.includes('metamask.app.link/dapp/groon-steel.vercel.app'))
}

/* ------------------------------------------------------------ 6. 버전 · 문서 */

function versionTests(): void {
  const pkg = JSON.parse(read('package.json')) as {
    version: string
    dependencies: Record<string, string>
    scripts: Record<string, string>
  }
  eq('package.json 버전 0.16.5', pkg.version, '0.16.5')
  check('@walletconnect/ethereum-provider 의존성 등록', Boolean(pkg.dependencies['@walletconnect/ethereum-provider']))
  check('test 스크립트에 test:v162 포함', pkg.scripts.test.includes('test:v162'))
  check('test:v162 — tests/v162-walletconnect.test.ts', pkg.scripts['test:v162']?.includes('tests/v162-walletconnect.test.ts') ?? false)
  check('test:v162 — import.meta.env define', pkg.scripts['test:v162']?.includes('--define:import.meta.env={}') ?? false)
  check('public/sw.js — 캐시 groon-v0.16.5', read('public/sw.js').includes("const CACHE = 'groon-v0.16.5'"))
  check('docs/sw.js — 캐시 groon-v0.16.5', read('docs/sw.js').includes("const CACHE = 'groon-v0.16.5'"))
  check('.env.example — VITE_WALLETCONNECT_PROJECT_ID 문서화', read('.env.example').includes('VITE_WALLETCONNECT_PROJECT_ID='))
  check('sw.js SHELL 에 wasm 미포함 유지', !read('public/sw.js').includes('lighter-signer.wasm'))
}

async function main(): Promise<void> {
  configTests()
  await connectTests()
  await sessionTests()
  uiTests()
  cspAndBundleTests()
  versionTests()

  if (failures > 0) {
    console.error(`\n${failures} of ${checks} checks failed`)
    process.exit(1)
  }
  console.log(`v0.16.4 walletconnect: ${checks} checks passed`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
