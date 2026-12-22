/**
 * Groon v0.16.0 — Lighter WASM 서명기 지연 로딩 어댑터.
 *
 * 공식 `lighter-ts-sdk@1.1.0` 의 산출물(`wasm/lighter-signer.wasm` 13,956,065 bytes · `wasm/wasm_exec.js`)을
 * `public/wasm/` 에 두고, 사용자가 차트에서 `실전(Lighter)` 모드를 열거나 서명을 시도할 때만 내려받아
 * `WebAssembly.instantiate` 로 초기화한다. 초기 엔트리 번들에는 wasm 0바이트도 들어가지 않는다.
 *
 * 왜 SDK 의 JS 번들(`dist/browser/lighter-ts-sdk.browser.js`, 1.56MB)을 쓰지 않나 (2026-12-22 실측):
 *  · 그 파일은 Node 전용 `import * as readline from "readline"` 을 포함해 브라우저 ESM 로딩이
 *    "Failed to resolve module specifier readline" 으로 실패한다.
 *  · 그래서 SDK 의 `WasmSignerClient` 가 브라우저에서 하는 일(wasm_exec.js 주입 → wasm instantiate →
 *    전역 함수 호출)을 그대로 수행한다: GenerateAPIKey · CreateClient · SignCreateOrder ·
 *    SignApproveIntegrator · SignChangePubKey · SignUpdateLeverage · CreateAuthToken.
 *  · L1 서명은 SDK 처럼 L1 개인키를 메모리에 두지 않고, 주입형 EVM 지갑(EIP-1193)의
 *    `personal_sign` 으로 messageToSign 에 서명해 txInfo.L1Sig 에 붙인다.
 *
 * 안전 원칙:
 *  · API 키(개인키)는 이 모듈의 메모리에만 둔다 — 브라우저 저장소나 서버·DB 어디에도 기록하지 않는다.
 *  · 페이지를 새로고침하면 키는 사라진다(다시 1탭 연결).
 *  · 킬스위치 OFF · 빌더 계정 미설정에서는 서명·전송하지 않는다(lighterConfig 게이트가 판단).
 *  · Vercel CSP 의 script-src 에 'wasm-unsafe-eval' 이 있어야 WebAssembly.instantiate 가 허용된다.
 */

import {
  LIGHTER_PATHS,
  LIGHTER_TX_TYPE_APPROVE_INTEGRATOR,
  LIGHTER_TX_TYPE_CREATE_ORDER,
  LighterApiError,
  isValidAccountIndex,
  isValidApiKeyIndex,
  lighterGetJson,
  lighterErrorMessage,
  type Eip1193Provider,
  type LighterRequestOptions,
} from './lighter'
import { lighterEndpoint, type LighterNetwork } from './lighterConfig'

/* ------------------------------------------------------------ 자산 · 상수 */

export const LIGHTER_SIGNER_ASSETS = {
  /** Go WASM 런타임 (BSD-3-Clause · Go 1.23 wasm_exec.js). */
  wasmExec: 'wasm/wasm_exec.js',
  /** lighter-ts-sdk@1.1.0/wasm/lighter-signer.wasm 과 같은 파일(sha256 은 public/wasm/LIGHTER-SIGNER-NOTICE.txt). */
  wasm: 'wasm/lighter-signer.wasm',
  wasmBytes: 13_956_065,
  sdk: 'lighter-ts-sdk@1.1.0',
} as const

export const LIGHTER_TX_TYPE_CHANGE_PUB_KEY = 8
export const LIGHTER_TX_TYPE_UPDATE_LEVERAGE = 20
export const LIGHTER_MARGIN_MODE_CROSS = 0
export const LIGHTER_MARGIN_MODE_ISOLATED = 1
/** Lighter 앱이 예약한 슬롯 0~3 을 피한 외부 앱 첫 API 키 인덱스. */
export const LIGHTER_DEFAULT_API_KEY_INDEX = 4
export const LIGHTER_SIGNER_GLOBAL_TIMEOUT_MS = 8_000
export const LIGHTER_SEND_TX_TIMEOUT_MS = 15_000

const REQUIRED_GLOBALS = ['GenerateAPIKey', 'CreateClient', 'SignCreateOrder', 'SignApproveIntegrator', 'SignChangePubKey', 'SignUpdateLeverage', 'CreateAuthToken'] as const

/* ------------------------------------------------------------ 오류 */

export class LighterSignerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LighterSignerError'
  }
}

export function lighterSignerErrorMessage(error: unknown): string {
  if (error instanceof LighterSignerError) return error.message
  if (error instanceof LighterApiError) return lighterErrorMessage(error)
  if (error instanceof Error) return lighterErrorMessage(error)
  return 'Lighter 서명기를 처리하지 못했어요'
}

/* ------------------------------------------------------------ 상태 (idle → loading → ready | error) */

export type LighterSignerStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface LighterSignerState {
  status: LighterSignerStatus
  error: string | null
  /** 내려받은 wasm 크기 — 0 이면 아직 내려받지 않음. */
  wasmBytes: number | null
  loadMs: number | null
}

let signerState: LighterSignerState = { status: 'idle', error: null, wasmBytes: null, loadMs: null }
const signerListeners = new Set<() => void>()

function setSignerState(next: Partial<LighterSignerState>): void {
  signerState = { ...signerState, ...next }
  for (const listener of signerListeners) {
    try {
      listener()
    } catch {
      // 구독자 오류가 로딩을 막지 않게 한다.
    }
  }
}

export function getLighterSignerState(): LighterSignerState {
  return signerState
}

export function subscribeLighterSigner(listener: () => void): () => void {
  signerListeners.add(listener)
  return () => {
    signerListeners.delete(listener)
  }
}

function clockMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now()
  return Date.now()
}

/* ------------------------------------------------------------ WASM 전역 함수 타입 */

export interface LighterApiKeyPair {
  publicKey: string
  privateKey: string
}

export interface LighterSignedTx {
  txType: number
  txInfo: string
  txHash?: string
  messageToSign?: string
}

export interface LighterWasmGlobals {
  Go?: new () => { importObject: WebAssembly.Imports; run(instance: WebAssembly.Instance): Promise<void> }
  GenerateAPIKey?: (seed: string) => unknown
  CreateClient?: (url: string, privateKey: string, chainId: number, apiKeyIndex: number, accountIndex: number) => unknown
  SignCreateOrder?: (...args: unknown[]) => unknown
  SignApproveIntegrator?: (...args: unknown[]) => unknown
  SignChangePubKey?: (...args: unknown[]) => unknown
  SignUpdateLeverage?: (...args: unknown[]) => unknown
  CreateAuthToken?: (...args: unknown[]) => unknown
}

export interface LighterWasmSignerApi {
  generateApiKey(seed: string): LighterApiKeyPair
  createClient(params: { url: string; privateKey: string; chainId: number; apiKeyIndex: number; accountIndex: number }): void
  signCreateOrder(params: {
    marketId: number
    clientOrderIndex: number
    sizeInt: number
    priceInt: number
    side: 'long' | 'short'
    nonce: number
    apiKeyIndex: number
    accountIndex: number
    integratorAccountIndex: number
    integratorTakerFee: number
  }): LighterSignedTx
  signApproveIntegrator(params: {
    integratorIndex: number
    maxPerpsTakerFee: number
    maxPerpsMakerFee: number
    maxSpotTakerFee: number
    maxSpotMakerFee: number
    approvalExpiry: number
    nonce: number
    apiKeyIndex: number
    accountIndex: number
  }): LighterSignedTx
  signChangePubKey(params: { pubkey: string; nonce: number; apiKeyIndex: number; accountIndex: number }): LighterSignedTx
  signUpdateLeverage(params: { marketId: number; fraction: number; marginMode: number; nonce: number; apiKeyIndex: number; accountIndex: number }): LighterSignedTx
  createAuthToken(params: { deadline: number; apiKeyIndex: number; accountIndex: number }): string
}

function wasmFn(globals: LighterWasmGlobals, name: keyof LighterWasmGlobals): (...args: unknown[]) => unknown {
  const fn = globals[name]
  if (typeof fn !== 'function') throw new LighterSignerError(`서명기 함수 ${String(name)} 을(를) 찾지 못했어요`)
  return fn as (...args: unknown[]) => unknown
}

function readError(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  return typeof row.error === 'string' && row.error ? row.error : null
}

function normalizeSignedTx(raw: unknown, fallbackTxType: number): LighterSignedTx {
  const error = readError(raw)
  if (error) throw new LighterSignerError(error)
  if (!raw || typeof raw !== 'object') throw new LighterSignerError('서명기 응답을 해석하지 못했어요')
  const row = raw as Record<string, unknown>
  const txInfo = typeof row.txInfo === 'string' ? row.txInfo : ''
  if (!txInfo) throw new LighterSignerError('서명기 응답에 txInfo 가 없어요')
  return {
    txType: typeof row.txType === 'number' && row.txType > 0 ? row.txType : fallbackTxType,
    txInfo,
    txHash: typeof row.txHash === 'string' && row.txHash ? row.txHash : undefined,
    messageToSign: typeof row.messageToSign === 'string' && row.messageToSign ? row.messageToSign : undefined,
  }
}

function expectsArgs(raw: unknown, count: number): boolean {
  const error = readError(raw)
  return Boolean(error && error.includes(`expects ${count} args`))
}

/**
 * WASM 전역 함수를 감싼다. Node 테스트에서는 가짜 전역 객체를 넣어 호출 순서·폴백을 검증한다.
 */
export function buildLighterSignerApi(globals: LighterWasmGlobals): LighterWasmSignerApi {
  const generate = wasmFn(globals, 'GenerateAPIKey')
  const createClientFn = wasmFn(globals, 'CreateClient')
  const signCreateOrderFn = wasmFn(globals, 'SignCreateOrder')
  const signApproveFn = wasmFn(globals, 'SignApproveIntegrator')
  const signChangePubKeyFn = wasmFn(globals, 'SignChangePubKey')
  const signUpdateLeverageFn = wasmFn(globals, 'SignUpdateLeverage')
  const createAuthTokenFn = wasmFn(globals, 'CreateAuthToken')

  return {
    generateApiKey(seed: string): LighterApiKeyPair {
      const raw = generate(seed)
      const error = readError(raw)
      if (error) throw new LighterSignerError(error)
      if (!raw || typeof raw !== 'object') throw new LighterSignerError('API 키를 만들지 못했어요')
      const row = raw as Record<string, unknown>
      const privateKey = typeof row.privateKey === 'string' ? row.privateKey : ''
      const publicKey = typeof row.publicKey === 'string' ? row.publicKey : ''
      if (!privateKey || !publicKey) throw new LighterSignerError('API 키를 만들지 못했어요')
      return { privateKey, publicKey }
    },

    createClient(params): void {
      const raw = createClientFn(params.url, params.privateKey, params.chainId, params.apiKeyIndex, params.accountIndex)
      const error = readError(raw)
      if (error) throw new LighterSignerError(error)
    },

    signCreateOrder(params): LighterSignedTx {
      const marketId = params.marketId
      const clientOrderIndex = params.clientOrderIndex
      const baseAmount = params.sizeInt
      const price = params.priceInt
      const isAsk = params.side === 'short' ? 1 : 0
      const orderType = 0 // LIMIT (IOC 지정가 = 최악 허용 가격)
      const timeInForce = 0 // IMMEDIATE_OR_CANCEL
      const reduceOnly = 0
      const triggerPrice = 0
      const orderExpiry = 0
      const integratorAccountIndex = params.integratorAccountIndex
      const integratorTakerFee = params.integratorTakerFee
      const integratorMakerFee = 0
      // 비영구(빌더) 수수료 > 0 주문은 self-trade mode (0,0) 만 허용된다 (아니면 Lighter 21159 거부).
      const selfTradeBehaviorMode = 0
      const selfTradeEqualityMode = 0
      const skipNonce = 0
      const { nonce, apiKeyIndex, accountIndex } = params

      const args19 = [
        marketId,
        clientOrderIndex,
        baseAmount,
        price,
        isAsk,
        orderType,
        timeInForce,
        reduceOnly,
        triggerPrice,
        orderExpiry,
        integratorAccountIndex,
        integratorTakerFee,
        integratorMakerFee,
        selfTradeBehaviorMode,
        selfTradeEqualityMode,
        skipNonce,
        nonce,
        apiKeyIndex,
        accountIndex,
      ]
      let raw = signCreateOrderFn(...args19)
      // 구버전 wasm(인자 수가 적음) 폴백 — 공식 SDK 와 같은 순서.
      if (expectsArgs(raw, 17)) raw = signCreateOrderFn(...args19.slice(0, 13), skipNonce, nonce, apiKeyIndex, accountIndex)
      if (expectsArgs(raw, 16)) raw = signCreateOrderFn(...args19.slice(0, 13), nonce, apiKeyIndex, accountIndex)
      if (expectsArgs(raw, 13)) raw = signCreateOrderFn(...args19.slice(0, 10), nonce, apiKeyIndex, accountIndex)
      return normalizeSignedTx(raw, LIGHTER_TX_TYPE_CREATE_ORDER)
    },

    signApproveIntegrator(params): LighterSignedTx {
      const base = [
        params.integratorIndex,
        params.maxPerpsTakerFee,
        params.maxPerpsMakerFee,
        params.maxSpotTakerFee,
        params.maxSpotMakerFee,
        params.approvalExpiry,
      ] as const
      let raw = signApproveFn(...base, 0, params.nonce, params.apiKeyIndex, params.accountIndex)
      if (expectsArgs(raw, 9)) raw = signApproveFn(...base, params.nonce, params.apiKeyIndex, params.accountIndex)
      return normalizeSignedTx(raw, LIGHTER_TX_TYPE_APPROVE_INTEGRATOR)
    },

    signChangePubKey(params): LighterSignedTx {
      const raw = signChangePubKeyFn(params.pubkey, 0, params.nonce, params.apiKeyIndex, params.accountIndex)
      return normalizeSignedTx(raw, LIGHTER_TX_TYPE_CHANGE_PUB_KEY)
    },

    signUpdateLeverage(params): LighterSignedTx {
      let raw = signUpdateLeverageFn(params.marketId, params.fraction, params.marginMode, 0, params.nonce, params.apiKeyIndex, params.accountIndex)
      if (expectsArgs(raw, 6)) raw = signUpdateLeverageFn(params.marketId, params.fraction, params.marginMode, params.nonce, params.apiKeyIndex, params.accountIndex)
      return normalizeSignedTx(raw, LIGHTER_TX_TYPE_UPDATE_LEVERAGE)
    },

    createAuthToken(params): string {
      const raw = createAuthTokenFn(params.deadline, params.apiKeyIndex, params.accountIndex)
      const error = readError(raw)
      if (error) throw new LighterSignerError(error)
      if (typeof raw === 'string' && raw) return raw
      if (raw && typeof raw === 'object') {
        const row = raw as Record<string, unknown>
        if (typeof row.authToken === 'string' && row.authToken) return row.authToken
      }
      throw new LighterSignerError('Lighter 인증 토큰을 만들지 못했어요')
    },
  }
}

/* ------------------------------------------------------------ 온디맨드 로더 */

let signerApi: LighterWasmSignerApi | null = null
let signerPromise: Promise<LighterWasmSignerApi> | null = null

function resolveAssetBase(baseUrl?: string): string {
  if (baseUrl) return baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  if (typeof document !== 'undefined' && document.baseURI) return document.baseURI
  return 'http://localhost/'
}

function wasmTestOnlyReset(): void {
  signerApi = null
  signerPromise = null
  signerState = { status: 'idle', error: null, wasmBytes: null, loadMs: null }
}

async function loadWasmExecScript(src: string): Promise<void> {
  const w = globalThis as unknown as LighterWasmGlobals
  if (typeof w.Go === 'function') return
  if (typeof document === 'undefined') throw new LighterSignerError('브라우저에서만 WASM 서명기를 불러올 수 있어요')
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.async = true
    script.dataset.lighterWasm = 'wasm_exec'
    script.onload = () => resolve()
    script.onerror = () => reject(new LighterSignerError('서명기 런타임(wasm_exec.js)을 불러오지 못했어요'))
    document.head.appendChild(script)
  })
  if (typeof w.Go !== 'function') throw new LighterSignerError('서명기 런타임을 초기화하지 못했어요')
}

async function waitForWasmGlobals(timeoutMs: number): Promise<void> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const w = globalThis as unknown as Record<string, unknown>
    if (REQUIRED_GLOBALS.every((name) => typeof w[name] === 'function')) return
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
  throw new LighterSignerError('서명기 함수 등록이 끝나지 않았어요 — 잠시 뒤 다시 시도해 주세요')
}

/**
 * WASM 서명기를 지연 로딩한다. 처음 호출될 때만 wasm_exec.js + lighter-signer.wasm(약 14MB)을 내려받는다.
 */
export async function ensureLighterSigner(baseUrl?: string): Promise<LighterWasmSignerApi> {
  if (signerApi) return signerApi
  if (signerPromise) return signerPromise
  const started = clockMs()
  setSignerState({ status: 'loading', error: null, wasmBytes: null, loadMs: null })
  const pending = (async () => {
    try {
      if (typeof window === 'undefined' || typeof fetch !== 'function') {
        throw new LighterSignerError('브라우저에서만 WASM 서명기를 불러올 수 있어요')
      }
      const base = resolveAssetBase(baseUrl)
      const execSrc = new URL(LIGHTER_SIGNER_ASSETS.wasmExec, base).href
      const wasmSrc = new URL(LIGHTER_SIGNER_ASSETS.wasm, base).href
      await loadWasmExecScript(execSrc)
      const response = await fetch(wasmSrc, { credentials: 'same-origin' })
      if (!response.ok) throw new LighterSignerError(`서명기 WASM 을 불러오지 못했어요 (${response.status})`)
      const bytes = await response.arrayBuffer()
      if (bytes.byteLength < 1_000_000) throw new LighterSignerError('서명기 WASM 파일이 손상됐어요')
      const w = window as unknown as LighterWasmGlobals
      if (typeof w.Go !== 'function') throw new LighterSignerError('서명기 런타임(Go)이 없어요')
      const go = new w.Go()
      const instantiated = await WebAssembly.instantiate(bytes, go.importObject)
      // Go 프로그램은 종료되지 않고 채널에서 대기한다 — run() 의 약속은 기다리지 않는다.
      void go.run(instantiated.instance)
      await waitForWasmGlobals(LIGHTER_SIGNER_GLOBAL_TIMEOUT_MS)
      const api = buildLighterSignerApi(window as unknown as LighterWasmGlobals)
      signerApi = api
      setSignerState({ status: 'ready', error: null, wasmBytes: bytes.byteLength, loadMs: Math.round(clockMs() - started) })
      return api
    } catch (error) {
      const message = lighterSignerErrorMessage(error)
      setSignerState({ status: 'error', error: message, wasmBytes: null, loadMs: null })
      signerPromise = null
      throw error instanceof LighterSignerError ? error : new LighterSignerError(message)
    }
  })()
  signerPromise = pending
  return pending
}

/* ------------------------------------------------------------ 세션 (메모리 전용) */

export interface LighterSignerSession {
  network: LighterNetwork
  chainId: number
  accountIndex: number
  apiKeyIndex: number
  /** 브라우저 메모리에만 있다 — 저장하지 않는다. */
  apiKeyPrivateKey: string
  apiKeyPublicKey?: string
  l1Address?: string
}

let memorySession: LighterSignerSession | null = null

export function getLighterSignerSession(): LighterSignerSession | null {
  return memorySession
}

export function clearLighterSignerSession(): void {
  memorySession = null
}

/** 새 API 키(개인키) 형식 검사 — GenerateAPIKey 결과는 0x + 80 hex (40바이트). */
export function normalizeApiKeyPrivateKey(value: string): string | null {
  const trimmed = value.trim()
  const hex = trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed
  if (!/^[0-9a-fA-F]{80}$/.test(hex)) return null
  return `0x${hex.toLowerCase()}`
}

export function makeApiKeySeed(): string {
  const bytes = new Uint8Array(24)
  const cryptoObj = typeof globalThis !== 'undefined' ? (globalThis as { crypto?: Crypto }).crypto : undefined
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') cryptoObj.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function startLighterSignerSession(input: {
  network: LighterNetwork
  accountIndex: number
  apiKeyIndex: number
  apiKeyPrivateKey: string
  apiKeyPublicKey?: string
  l1Address?: string
}): Promise<LighterSignerSession> {
  if (!isValidAccountIndex(input.accountIndex)) throw new LighterSignerError('Lighter 계정 인덱스가 올바르지 않아요')
  if (!isValidApiKeyIndex(input.apiKeyIndex)) throw new LighterSignerError('Lighter API 키 인덱스가 올바르지 않아요')
  const privateKey = normalizeApiKeyPrivateKey(input.apiKeyPrivateKey)
  if (!privateKey) throw new LighterSignerError('Lighter API 키 형식이 올바르지 않아요')
  const api = await ensureLighterSigner()
  const endpoint = lighterEndpoint(input.network)
  api.createClient({
    url: endpoint.restBase,
    privateKey,
    chainId: endpoint.chainId,
    apiKeyIndex: input.apiKeyIndex,
    accountIndex: input.accountIndex,
  })
  memorySession = {
    network: input.network,
    chainId: endpoint.chainId,
    accountIndex: input.accountIndex,
    apiKeyIndex: input.apiKeyIndex,
    apiKeyPrivateKey: privateKey,
    apiKeyPublicKey: input.apiKeyPublicKey,
    l1Address: input.l1Address,
  }
  return memorySession
}

/* ------------------------------------------------------------ REST: nonce · sendTx · 인증 토큰 */

export async function fetchLighterNextNonce(
  network: LighterNetwork,
  accountIndex: number,
  apiKeyIndex: number,
  options: LighterRequestOptions = {},
): Promise<number> {
  if (!isValidAccountIndex(accountIndex)) throw new LighterApiError('Lighter 계정 인덱스가 올바르지 않아요')
  if (!isValidApiKeyIndex(apiKeyIndex)) throw new LighterApiError('Lighter API 키 인덱스가 올바르지 않아요')
  const raw = await lighterGetJson<Record<string, unknown>>(
    network,
    `${LIGHTER_PATHS.nextNonce}?account_index=${accountIndex}&api_key_index=${apiKeyIndex}`,
    options,
  )
  const nonce = typeof raw.nonce === 'number' ? raw.nonce : Number(raw.nonce)
  if (!Number.isFinite(nonce) || nonce < 0) throw new LighterApiError('Lighter 다음 nonce 를 읽지 못했어요')
  return nonce
}

export interface LighterSendTxInput {
  txType: number
  txInfo: string
  accountIndex: number
  apiKeyIndex: number
  auth?: string
  priceProtection?: boolean
}

export interface LighterSendTxResult {
  txHash: string
  code: number
}

/** `/api/v1/sendTx` — 공식 SDK `sendTxWithIndices` 와 같은 form-urlencoded 본문. */
export async function sendLighterTx(
  network: LighterNetwork,
  input: LighterSendTxInput,
  options: LighterRequestOptions = {},
): Promise<LighterSendTxResult> {
  const fetchImpl = options.fetchImpl ?? fetch
  const body = new URLSearchParams()
  body.append('tx_type', String(input.txType))
  body.append('tx_info', input.txInfo)
  body.append('account_index', String(input.accountIndex))
  body.append('api_key_index', String(input.apiKeyIndex))
  body.append('price_protection', input.priceProtection === false ? 'false' : 'true')
  if (input.auth) body.append('auth', input.auth)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? LIGHTER_SEND_TX_TIMEOUT_MS)
  try {
    const response = await fetchImpl(`${lighterEndpoint(network).restBase}${LIGHTER_PATHS.sendTx}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
      signal: controller.signal,
    })
    let payload: Record<string, unknown> | null = null
    try {
      payload = (await response.json()) as Record<string, unknown>
    } catch {
      payload = null
    }
    const apiCode = typeof payload?.code === 'number' ? payload.code : response.status
    if (!response.ok || !payload || payload.code !== 200) {
      const message = typeof payload?.message === 'string' && payload.message ? payload.message : `Lighter 전송 실패 (${response.status})`
      throw new LighterApiError(message, apiCode)
    }
    const txHash = typeof payload.tx_hash === 'string' ? payload.tx_hash : typeof payload.hash === 'string' ? payload.hash : ''
    if (!txHash) throw new LighterApiError('Lighter 가 거래 해시를 돌려주지 않았어요')
    return { txHash, code: 200 }
  } finally {
    clearTimeout(timer)
  }
}

/** WASM `CreateAuthToken` — L2 키 서명 인증 토큰 (accountLimits 조회용). deadline 은 Unix 초. */
export async function createLighterAuthToken(session: LighterSignerSession, ttlSeconds = 600): Promise<string> {
  const api = await ensureLighterSigner()
  const deadline = Math.floor(Date.now() / 1000) + Math.max(30, Math.min(ttlSeconds, 8 * 3600))
  return api.createAuthToken({ deadline, apiKeyIndex: session.apiKeyIndex, accountIndex: session.accountIndex })
}

/* ------------------------------------------------------------ EIP-1193 L1 서명 · txInfo 가공 */

/** 지갑 `personal_sign` (EIP-191) — 서명기는 개인키를 받지 않는다. */
export async function personalSignL1Message(provider: Eip1193Provider, address: string, message: string): Promise<string> {
  let signature: unknown
  try {
    signature = await provider.request({ method: 'personal_sign', params: [message, address] })
  } catch (error) {
    if (error instanceof Error && /reject|denied|cancel/i.test(error.message)) throw new LighterSignerError('지갑 서명을 취소했어요')
    throw error
  }
  if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    throw new LighterSignerError('지갑 서명 값이 올바르지 않아요')
  }
  return signature
}

/** 서명기가 돌려준 txInfo(JSON 문자열)의 L1Sig 자리에 지갑 서명을 붙인다. */
export function attachL1Signature(txInfoJson: string, l1Signature: string): string {
  const parsed = JSON.parse(txInfoJson) as Record<string, unknown>
  parsed.L1Sig = l1Signature
  return JSON.stringify(parsed)
}

/** 레버리지 → initial margin fraction 같은 계산은 lighterTicket.ts 의 순수 함수가 맡는다. */

export { wasmTestOnlyReset as __resetLighterSignerForTest }
