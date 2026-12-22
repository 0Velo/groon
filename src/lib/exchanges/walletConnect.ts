/**
 * Groon v0.16.3 — WalletConnect v2 (EIP-1193 provider) + 모바일 딥링크 폴백.
 *
 *  v0.16.3 — optionalChains 를 주요 EVM 체인 전체(BNB Smart Chain·Polygon·Avalanche C-Chain·
 *    zkSync Era·Linea·Scroll·HyperEVM 포함)로 확장한다. 필수 체인 [42161, 1] 은 그대로라
 *    지갑이 일부 체인을 지원하지 않아도 세션 승인·Lighter 서명(eth_requestAccounts·personal_sign)에 영향이 없다.
 *
 *  · `@walletconnect/ethereum-provider` 는 **동적 import()** 로만 불러온다 —
 *    앱 첫 엔트리 번들에는 0바이트이고, [Lighter 1탭 연결]을 누르거나
 *    이전에 WalletConnect 로 연결한 세션이 남아 있을 때만 내려받는다.
 *  · `window.ethereum`(메타마스크 인앱 브라우저·확장 지갑)이 있으면 그 쪽을 먼저 쓴다.
 *  · VITE_WALLETCONNECT_PROJECT_ID 가 없으면 연결을 시도하지 않고
 *    MetaMask / Phantom 딥링크(지갑 앱 안에서 Groon 열기)를 안내한다.
 *  · connectWalletConnect() 가 돌려주는 provider 는 EIP-1193 그대로라
 *    lighter.ts 의 connectEvmWallet · lighterSigner.ts 의 personalSignL1Message
 *    (`personal_sign`)와 100% 호환된다.
 *
 * 환경변수:
 *  · VITE_WALLETCONNECT_PROJECT_ID — WalletConnect Cloud(https://cloud.reown.com) 프로젝트 ID.
 *    값은 빌드 시 번들에 박히므로 Vercel Environment Variables 에 넣고 재배포해야 반영된다.
 */

import { getInjectedEvmProvider, type Eip1193Provider } from './lighter'

/* ------------------------------------------------------------ 상수 */

/** 필수 체인 — Arbitrum One(42161, Lighter L1 서명 체인) · Ethereum(1). */
export const WALLETCONNECT_CHAINS = [42161, 1] as const

/**
 * 선택 체인 — Ethereum(1) · Arbitrum One(42161) · Base(8453) · Optimism(10) · BNB Smart Chain(56) ·
 * Polygon(137) · Avalanche C-Chain(43114) · zkSync Era(324) · Linea(59144) · Scroll(534352) · HyperEVM(999).
 *
 *  v0.16.3 — 주요 EVM 체인 전체로 확장(사용자 요청 "bnb랑 다 넣어").
 *  · HyperEVM(999): WalletConnect 프로토콜 세션은 eip155:999 를 그대로 쓰지만, Reown 레지스트리에는
 *    같은 chainId 999 가 Wanchain Testnet 으로도 등록돼 있어 AppKit 임베디드 지갑 계열에서 이름이 바뀌어 보일 수 있다.
 *    Groon 은 EthereumProvider(EIP-1193)만 쓰고 eth_requestAccounts·personal_sign 외 RPC 읽기를 하지 않으므로
 *    프로토콜 수준에서는 문제없고, 999 를 모르는 지갑은 승인 시 그냥 건너뛴다(필수 체인 [42161, 1] 유지).
 */
export const WALLETCONNECT_OPTIONAL_CHAINS = [1, 42161, 8453, 10, 56, 137, 43114, 324, 59144, 534352, 999] as const

export const WALLETCONNECT_APP_URL = 'https://groon-steel.vercel.app'

export interface WalletConnectMetadata {
  name: string
  description: string
  url: string
  icons: string[]
}

export const WALLETCONNECT_METADATA: WalletConnectMetadata = {
  name: 'Groon',
  description: 'Groon — Crypto Chart & Lighter Trading',
  url: WALLETCONNECT_APP_URL,
  icons: [`${WALLETCONNECT_APP_URL}/icons/groon-sprout-192.png`],
}

/** 모바일 딥링크 — 지갑 앱 내장 브라우저로 Groon 을 연다(그 안에는 window.ethereum 이 있다). */
export const WALLET_DEEPLINKS = {
  metamask: 'https://metamask.app.link/dapp/groon-steel.vercel.app',
  phantom:
    'https://phantom.app/ul/browse/https%3A%2F%2Fgroon-steel.vercel.app?ref=https%3A%2F%2Fgroon-steel.vercel.app',
} as const

/** 이전에 WalletConnect 로 연결한 적이 있는지 표시하는 localStorage 키. */
export const WALLETCONNECT_SESSION_FLAG_KEY = 'groon.walletconnect.session'

/* ------------------------------------------------------------ 환경 · 설정 */

export type EnvLike = Record<string, string | undefined>

function readEnv(): EnvLike {
  try {
    const env = (import.meta as unknown as { env?: EnvLike }).env
    return env ?? {}
  } catch {
    return {}
  }
}

/** VITE_WALLETCONNECT_PROJECT_ID — 비어 있거나 자리표시자면 빈 문자열. */
export function walletConnectProjectId(env: EnvLike = readEnv()): string {
  const raw = env.VITE_WALLETCONNECT_PROJECT_ID
  const id = typeof raw === 'string' ? raw.trim() : ''
  if (!id) return ''
  if (/^(your|placeholder|change|replace|xxx|<)/i.test(id)) return ''
  return id
}

export function isWalletConnectConfigured(env: EnvLike = readEnv()): boolean {
  return walletConnectProjectId(env) !== ''
}

export type WalletConnectStatus = 'configured' | 'unconfigured'

export function walletConnectStatus(env: EnvLike = readEnv()): WalletConnectStatus {
  return isWalletConnectConfigured(env) ? 'configured' : 'unconfigured'
}

/** 모바일 안내 카드에 붙는 한 줄 상태 문구. */
export function walletConnectNotice(env: EnvLike = readEnv()): string {
  return isWalletConnectConfigured(env)
    ? 'WalletConnect 활성화됨 — 1탭 연결을 누르면 지갑 앱 선택(QR) 모달이 열려요'
    : 'WalletConnect Project ID 미설정 — 아래 지갑 앱에서 Groon을 열어 주세요'
}

/* ------------------------------------------------------------ 오류 */

export type WalletConnectErrorCode = 'not_configured' | 'load_failed' | 'connect_failed' | 'rejected'

export class WalletConnectUnavailableError extends Error {
  code: WalletConnectErrorCode
  constructor(code: WalletConnectErrorCode, message: string) {
    super(message)
    this.name = 'WalletConnectUnavailableError'
    this.code = code
  }
}

function isRejectionLike(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /reject|denied|cancel|closed|reset|user disconn/i.test(message)
}

function normalizeConnectError(error: unknown): WalletConnectUnavailableError {
  if (error instanceof WalletConnectUnavailableError) return error
  if (isRejectionLike(error)) return new WalletConnectUnavailableError('rejected', '지갑 연결을 취소했어요')
  const message = error instanceof Error && error.message ? error.message : 'WalletConnect 연결에 실패했어요'
  return new WalletConnectUnavailableError('connect_failed', message)
}

/** UI 안내 문구 — 빨간 에러 대신 모바일 안내 카드에 넣을 친절한 한 줄. */
export function walletConnectErrorMessage(error: unknown): string {
  if (error instanceof WalletConnectUnavailableError) {
    if (error.code === 'not_configured') return 'WalletConnect가 아직 준비되지 않았어요 — 아래 지갑 앱에서 Groon을 열어 주세요'
    if (error.code === 'load_failed') return 'WalletConnect를 불러오지 못했어요 — 잠시 뒤 다시 시도하거나 아래 지갑 앱에서 열어 주세요'
    if (error.code === 'rejected') return '지갑 연결을 취소했어요 — 다시 시도하거나 아래 지갑 앱에서 열어 주세요'
    return 'WalletConnect 연결에 실패했어요 — 다시 시도하거나 아래 지갑 앱에서 열어 주세요'
  }
  if (isRejectionLike(error)) return '지갑 연결을 취소했어요 — 다시 시도하거나 아래 지갑 앱에서 열어 주세요'
  return 'WalletConnect 연결에 실패했어요 — 다시 시도하거나 아래 지갑 앱에서 열어 주세요'
}

/* ------------------------------------------------------------ 지연 로더 (번들 경계) */

export interface WalletConnectInitOptions {
  projectId: string
  chains: number[]
  optionalChains: number[]
  showQrModal: boolean
  metadata: WalletConnectMetadata
}

/** @walletconnect/ethereum-provider 의 EthereumProvider 가 구현하는 EIP-1193 표면. */
export interface WalletConnectProviderLike extends Eip1193Provider {
  connect(opts?: unknown): Promise<void>
  disconnect(): Promise<void>
  readonly session?: unknown
  readonly accounts?: string[]
}

export interface WalletConnectModuleLike {
  EthereumProvider?: { init(options: WalletConnectInitOptions): Promise<WalletConnectProviderLike> }
  default?: { init(options: WalletConnectInitOptions): Promise<WalletConnectProviderLike> }
}

export type WalletConnectLoader = () => Promise<WalletConnectModuleLike>

/** ★ 유일한 `@walletconnect/ethereum-provider` 참조 — 반드시 동적 import() 로만. */
export const loadWalletConnectModule: WalletConnectLoader = () =>
  import('@walletconnect/ethereum-provider') as unknown as Promise<WalletConnectModuleLike>

/* ------------------------------------------------------------ 저장소 · 상태 */

export interface WalletConnectStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function defaultStorage(): WalletConnectStorageLike | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null
    return window.localStorage
  } catch {
    return null
  }
}

export interface ConnectWalletConnectOptions {
  /** 테스트용 환경 주입. 기본은 import.meta.env. */
  env?: EnvLike
  /** 테스트용 로더 주입. 기본은 동적 import. */
  load?: WalletConnectLoader
  /** 테스트용 저장소 주입. null 이면 저장하지 않음. */
  storage?: WalletConnectStorageLike | null
}

let activeProvider: WalletConnectProviderLike | null = null
let initPromise: Promise<WalletConnectProviderLike> | null = null
let activeProjectId = ''

function resolveStorage(options: ConnectWalletConnectOptions): WalletConnectStorageLike | null {
  return options.storage === undefined ? defaultStorage() : options.storage
}

function setSessionFlag(storage: WalletConnectStorageLike | null, value: boolean): void {
  try {
    if (!storage) return
    if (value) storage.setItem(WALLETCONNECT_SESSION_FLAG_KEY, '1')
    else storage.removeItem(WALLETCONNECT_SESSION_FLAG_KEY)
  } catch {
    /* 저장소가 막혀 있어도 연결 자체는 유지한다. */
  }
}

/** 이전에 WalletConnect 로 연결해 세션 플래그가 남아 있는가. */
export function hasWalletConnectSessionFlag(storage: WalletConnectStorageLike | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(WALLETCONNECT_SESSION_FLAG_KEY) === '1'
  } catch {
    return false
  }
}

function providerHasSession(provider: WalletConnectProviderLike | null): boolean {
  if (!provider) return false
  try {
    if (provider.session) return true
    return Array.isArray(provider.accounts) && provider.accounts.length > 0
  } catch {
    return false
  }
}

/** 초기화가 끝나 실제 세션이 살아 있는 WalletConnect provider (없으면 null). */
export function getWalletConnectProvider(): WalletConnectProviderLike | null {
  return activeProvider && providerHasSession(activeProvider) ? activeProvider : null
}

/**
 * 지갑 서명에 쓸 EIP-1193 provider — 주입 지갑(window.ethereum)이 항상 우선,
 * 없으면 살아 있는 WalletConnect 세션 provider.
 */
export function getActiveEvmProvider(): Eip1193Provider | null {
  return getInjectedEvmProvider() ?? getWalletConnectProvider()
}

/** 테스트 전용 — 모듈 상태 초기화. */
export function __resetWalletConnectForTest(): void {
  activeProvider = null
  initPromise = null
  activeProjectId = ''
}

/* ------------------------------------------------------------ 초기화 · 연결 */

async function createProvider(
  projectId: string,
  options: ConnectWalletConnectOptions,
): Promise<WalletConnectProviderLike> {
  if (initPromise) return initPromise
  const load = options.load ?? loadWalletConnectModule
  const storage = resolveStorage(options)

  initPromise = (async () => {
    let mod: WalletConnectModuleLike
    try {
      mod = await load()
    } catch (error) {
      const detail = error instanceof Error && error.message ? ` (${error.message})` : ''
      throw new WalletConnectUnavailableError('load_failed', `WalletConnect 모듈을 불러오지 못했어요${detail}`)
    }
    const Eth = mod?.EthereumProvider ?? mod?.default
    if (!Eth || typeof Eth.init !== 'function') {
      throw new WalletConnectUnavailableError('load_failed', 'WalletConnect 모듈에 EthereumProvider 가 없어요')
    }
    let provider: WalletConnectProviderLike
    try {
      provider = await Eth.init({
        projectId,
        chains: [...WALLETCONNECT_CHAINS],
        optionalChains: [...WALLETCONNECT_OPTIONAL_CHAINS],
        showQrModal: true,
        metadata: WALLETCONNECT_METADATA,
      })
    } catch (error) {
      throw normalizeConnectError(error)
    }
    if (typeof provider.on === 'function') {
      provider.on('disconnect', () => {
        if (activeProvider === provider) {
          activeProvider = null
          activeProjectId = ''
          setSessionFlag(storage, false)
        }
      })
    }
    return provider
  })()

  try {
    return await initPromise
  } catch (error) {
    initPromise = null
    throw error
  }
}

/**
 * WalletConnect 세션을 열고 EIP-1193 provider 를 돌려준다.
 *  · 저장된 세션이 있으면 모달 없이 재사용한다.
 *  · 없으면 WalletConnect 지갑 앱 선택(QR) 모달을 연다.
 */
export async function connectWalletConnect(options: ConnectWalletConnectOptions = {}): Promise<WalletConnectProviderLike> {
  const projectId = walletConnectProjectId(options.env ?? readEnv())
  if (!projectId) {
    throw new WalletConnectUnavailableError('not_configured', 'VITE_WALLETCONNECT_PROJECT_ID가 설정되지 않았어요')
  }
  if (activeProvider && activeProjectId === projectId && providerHasSession(activeProvider)) return activeProvider

  const provider = await createProvider(projectId, options)

  if (!providerHasSession(provider)) {
    try {
      await provider.connect()
    } catch (error) {
      throw normalizeConnectError(error)
    }
  }
  if (!providerHasSession(provider)) {
    throw new WalletConnectUnavailableError('connect_failed', 'WalletConnect 세션이 만들어지지 않았어요')
  }

  activeProvider = provider
  activeProjectId = projectId
  setSessionFlag(resolveStorage(options), true)
  return provider
}

/**
 * 앱을 다시 열었을 때 이전 WalletConnect 세션을 조용히 되살린다.
 *  · 세션 플래그가 없으면 아무것도 하지 않는다 (동적 import 도 하지 않음).
 *  · 세션이 살아 있으면 provider 를 재사용하고, 없으면 플래그만 지운다.
 */
export async function restoreWalletConnectSession(
  options: ConnectWalletConnectOptions = {},
): Promise<WalletConnectProviderLike | null> {
  if (activeProvider && providerHasSession(activeProvider)) return activeProvider
  const projectId = walletConnectProjectId(options.env ?? readEnv())
  if (!projectId) return null
  const storage = resolveStorage(options)
  if (!hasWalletConnectSessionFlag(storage)) return null

  let provider: WalletConnectProviderLike
  try {
    provider = await createProvider(projectId, options)
  } catch {
    return null
  }
  if (!providerHasSession(provider)) {
    setSessionFlag(storage, false)
    return null
  }
  activeProvider = provider
  activeProjectId = projectId
  return provider
}

/** WalletConnect 세션을 끊고 저장된 세션 플래그를 지운다. */
export async function disconnectWalletConnect(
  options: { storage?: WalletConnectStorageLike | null } = {},
): Promise<void> {
  const provider = activeProvider
  activeProvider = null
  activeProjectId = ''
  initPromise = null
  setSessionFlag(resolveStorage(options), false)
  if (provider) {
    try {
      await provider.disconnect()
    } catch {
      /* 이미 끊긴 세션 위에서 disconnect 가 던져도 무시한다. */
    }
  }
}
