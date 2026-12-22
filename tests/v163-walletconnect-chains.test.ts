/* Groon v0.16.4 — 🌐 WalletConnect 주요 EVM 체인 전체로 확장 (BNB·Polygon·Avalanche·zkSync·Linea·Scroll·HyperEVM)
 *
 *  ① WALLETCONNECT_OPTIONAL_CHAINS = [1, 42161, 8453, 10, 56, 137, 43114, 324, 59144, 534352, 999]
 *     — 중복 없음 · 필수 체인 [42161, 1] 은 그대로(연결 실패 위험 없음).
 *  ② EthereumProvider.init 에 확장된 optionalChains 가 그대로 전달된다 — 필수 체인·모달·메타데이터 유지.
 *  ③ 확장 후에도 연결·세션 재사용·해제·Lighter 서명(personal_sign) 플로우가 그대로 동작한다.
 *  ④ walletConnect.ts 는 여전히 동적 import() 경계 — 정적 import 없음.
 *  ⑤ 버전 0.16.4 · sw.js 캐시 groon-v0.16.5 · test:v163 등록.
 */
import { readFileSync } from 'node:fs'
import {
  WALLETCONNECT_CHAINS,
  WALLETCONNECT_OPTIONAL_CHAINS,
  WALLETCONNECT_SESSION_FLAG_KEY,
  __resetWalletConnectForTest,
  connectWalletConnect,
  disconnectWalletConnect,
  getWalletConnectProvider,
  hasWalletConnectSessionFlag,
  restoreWalletConnectSession,
  type WalletConnectInitOptions,
  type WalletConnectProviderLike,
  type WalletConnectStorageLike,
} from '../src/lib/exchanges/walletConnect'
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

const EXPECTED_OPTIONAL = [1, 42161, 8453, 10, 56, 137, 43114, 324, 59144, 534352, 999]

/* ------------------------------------------------------------ 가짜 WalletConnect */

function makeFakeProvider() {
  let session: unknown = null
  const calls: Array<{ method: string; args?: unknown }> = []
  const address = `0x${'22'.repeat(20)}`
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
      session = { topic: 'fake-topic-163', namespaces: {} }
    },
    async disconnect() {
      calls.push({ method: 'disconnect' })
      session = null
    },
    async request(args: { method: string; params?: unknown }) {
      calls.push({ method: 'request', args })
      if (args.method === 'eth_requestAccounts') return [address]
      if (args.method === 'personal_sign') return `0x${'cd'.repeat(65)}`
      return null
    },
    on() {},
    removeListener() {},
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

/* ------------------------------------------------------------ 1. 체인 목록 */

function chainListTests(): void {
  eq('선택 체인 — v0.16.4 주요 EVM 체인 11종', [...WALLETCONNECT_OPTIONAL_CHAINS], EXPECTED_OPTIONAL)
  check('선택 체인 — 중복 없음', new Set(WALLETCONNECT_OPTIONAL_CHAINS).size === WALLETCONNECT_OPTIONAL_CHAINS.length)
  check('필수 체인 — [42161, 1] 그대로', JSON.stringify([...WALLETCONNECT_CHAINS]) === JSON.stringify([42161, 1]))
  for (const [id, name] of [
    [56, 'BNB Smart Chain'],
    [137, 'Polygon'],
    [43114, 'Avalanche C-Chain'],
    [324, 'zkSync Era'],
    [59144, 'Linea'],
    [534352, 'Scroll'],
    [999, 'HyperEVM'],
  ] as const) {
    check(`선택 체인에 ${name}(${id}) 포함`, (WALLETCONNECT_OPTIONAL_CHAINS as readonly number[]).includes(id))
  }
  check('기존 체인 4종(1·42161·8453·10) 유지', [1, 42161, 8453, 10].every((id) => (WALLETCONNECT_OPTIONAL_CHAINS as readonly number[]).includes(id)))
  check('필수 체인은 모두 선택 체인에도 포함(교집합)', WALLETCONNECT_CHAINS.every((id) => (WALLETCONNECT_OPTIONAL_CHAINS as readonly number[]).includes(id)))
}

/* ------------------------------------------------------------ 2. init 옵션 · 연결 플로우 */

async function connectTests(): Promise<void> {
  __resetWalletConnectForTest()
  const env = { VITE_WALLETCONNECT_PROJECT_ID: 'proj-163-abcdef' }
  const storage = makeStorage()
  const initCalls: WalletConnectInitOptions[] = []
  const fake = makeFakeProvider()
  const provider = await connectWalletConnect({ env, load: makeLoader(fake, initCalls), storage })

  eq('init 1회 호출', initCalls.length, 1)
  eq('init — chains 필수 [42161, 1]', initCalls[0]?.chains, [42161, 1])
  eq('init — optionalChains 확장 목록 전체', initCalls[0]?.optionalChains, EXPECTED_OPTIONAL)
  eq('init — showQrModal true', initCalls[0]?.showQrModal, true)
  check('init — metadata.url groon-steel', initCalls[0]?.metadata?.url === 'https://groon-steel.vercel.app')
  check('connect() 호출됨', fake.calls.some((call) => call.method === 'connect'))
  check('세션 플래그 set', hasWalletConnectSessionFlag(storage) && storage.data[WALLETCONNECT_SESSION_FLAG_KEY] === '1')
  eq('getWalletConnectProvider — 활성 provider', getWalletConnectProvider(), provider)

  // Lighter 서명(personal_sign) 호환 유지 — 체인 확장과 무관
  const signature = await personalSignL1Message(provider, `0x${'22'.repeat(20)}`, '0xdeadbeef')
  check('personal_sign 서명 반환', signature === `0x${'cd'.repeat(65)}`)
  check('personal_sign 요청 전달', fake.calls.some((call) => call.method === 'request' && (call.args as { method?: string })?.method === 'personal_sign'))

  // 저장된 세션 재사용 — init 없이 같은 provider
  const reused = await connectWalletConnect({ env, load: makeLoader(fake, initCalls), storage })
  eq('세션 재사용 — init 재호출 없음', initCalls.length, 1)
  eq('세션 재사용 — 같은 provider', reused, provider)

  // 해제 후 플래그 제거
  await disconnectWalletConnect({ storage })
  check('disconnect — 플래그 제거', !hasWalletConnectSessionFlag(storage))
  eq('disconnect — 활성 provider null', getWalletConnectProvider(), null)

  // 복원 — 플래그 있으면 같은 확장 옵션으로 init
  __resetWalletConnectForTest()
  const storage2 = makeStorage()
  storage2.setItem(WALLETCONNECT_SESSION_FLAG_KEY, '1')
  const fake2 = makeFakeProvider()
  const initCalls2: WalletConnectInitOptions[] = []
  await restoreWalletConnectSession({ env, load: makeLoader(fake2, initCalls2), storage: storage2 })
  eq('restore — init 1회 · 확장 optionalChains', initCalls2[0]?.optionalChains, EXPECTED_OPTIONAL)
  check('restore — connect() 는 부르지 않음', !fake2.calls.some((call) => call.method === 'connect'))
}

/* ------------------------------------------------------------ 3. 소스 경계 */

function sourceTests(): void {
  const src = read('src/lib/exchanges/walletConnect.ts')
  check('walletConnect.ts — 동적 import() 유지', src.includes("import('@walletconnect/ethereum-provider')"))
  check('walletConnect.ts — 정적 import 없음', !/^import\s+[^\n]*from\s+['"]@walletconnect\/ethereum-provider['"]/m.test(src))
  check('walletConnect.ts — WALLETCONNECT_OPTIONAL_CHAINS 상수에 56·137·…·999', /WALLETCONNECT_OPTIONAL_CHAINS\s*=\s*\[1,\s*42161,\s*8453,\s*10,\s*56,\s*137,\s*43114,\s*324,\s*59144,\s*534352,\s*999\]/.test(src))
  check('walletConnect.ts — 필수 체인 상수 [42161, 1] 유지', /WALLETCONNECT_CHAINS\s*=\s*\[42161,\s*1\]\s*as const/.test(src))
}

/* ------------------------------------------------------------ 4. 버전 */

function versionTests(): void {
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.16.5', pkg.version, '0.16.5')
  check('test 스크립트에 test:v163 포함', pkg.scripts.test.includes('test:v163'))
  check('test:v163 — tests/v163-walletconnect-chains.test.ts', pkg.scripts['test:v163']?.includes('tests/v163-walletconnect-chains.test.ts') ?? false)
  check('public/sw.js — 캐시 groon-v0.16.5', read('public/sw.js').includes("const CACHE = 'groon-v0.16.5'"))
  check('docs/sw.js — 캐시 groon-v0.16.5', read('docs/sw.js').includes("const CACHE = 'groon-v0.16.5'"))
}

async function main(): Promise<void> {
  chainListTests()
  await connectTests()
  sourceTests()
  versionTests()

  if (failures > 0) {
    console.error(`\n${failures} of ${checks} checks failed`)
    process.exit(1)
  }
  console.log(`v0.16.4 walletconnect chains: ${checks} checks passed`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
