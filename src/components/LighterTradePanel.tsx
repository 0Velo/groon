import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { ArrowUpRight, FlaskConical, Lock, ShieldCheck, Wallet, Zap } from 'lucide-react'
import { Sheet } from './Sheet'
import { LighterDepositSheet } from './LighterDepositSheet'
import { WalletConnectFallback } from './WalletConnectFallback'
import {
  LIGHTER_APPROVAL_DAYS_DEFAULT,
  approvalExpiryFromNow,
  evaluateLighterGate,
  formatFeePercent,
  lighterEndpoint,
  resolveLighterConfig,
  type LighterConfig,
  type LighterTier,
} from '../lib/exchanges/lighterConfig'
import {
  connectEvmWallet,
  fetchLighterAccount,
  fetchLighterAccountLimits,
  fetchLighterAccountsByL1,
  fetchLighterOrderBookTop,
  fetchLighterPerpMarkets,
  fetchLighterSystemConfig,
  getInjectedEvmProvider,
  integratorApprovalStatus,
  lighterErrorMessage,
  scaleToInt,
  shortAddress,
  validateLighterOrder,
  type LighterAccountRef,
  type LighterAccountSnapshot,
  type LighterMarket,
  type LighterSystemConfig,
} from '../lib/exchanges/lighter'
import {
  LIGHTER_DEFAULT_API_KEY_INDEX,
  LIGHTER_MARGIN_MODE_CROSS,
  attachL1Signature,
  clearLighterSignerSession,
  createLighterAuthToken,
  ensureLighterSigner,
  fetchLighterNextNonce,
  getLighterSignerSession,
  getLighterSignerState,
  lighterSignerErrorMessage,
  makeApiKeySeed,
  normalizeApiKeyPrivateKey,
  personalSignL1Message,
  sendLighterTx,
  startLighterSignerSession,
  subscribeLighterSigner,
  LighterSignerError,
  type LighterSignerSession,
} from '../lib/exchanges/lighterSigner'
import {
  chartInstToLighterSymbol,
  computeLighterTicket,
  defaultLeverageForMarket,
  findLighterMarketForChart,
  leverageChoicesForMarket,
  leverageToMarginFraction,
  parseAmountInput,
  pickDefaultLeverage,
  type LighterTicket,
} from '../lib/exchanges/lighterTicket'
import { DEMO_START_BALANCE, readDemoAccount } from '../lib/demoTrading'
import {
  connectWalletConnect,
  getActiveEvmProvider,
  isWalletConnectConfigured,
  restoreWalletConnectSession,
  walletConnectErrorMessage,
  type WalletConnectStatus,
} from '../lib/exchanges/walletConnect'

type LighterTradeMode = 'demo' | 'lighter'
type TradeSide = 'long' | 'short'

type BusyStep =
  | 'connect'
  | 'accounts'
  | 'signer'
  | 'keygen'
  | 'register-sign'
  | 'register-send'
  | 'tier'
  | 'approve-wasm'
  | 'approve-sign'
  | 'approve-send'
  | 'approve-wait'
  | 'order-leverage'
  | 'order-sign'
  | 'order-send'
  | null

const BUSY_LABEL: Record<Exclude<BusyStep, null>, string> = {
  connect: '지갑 연결 확인 중…',
  accounts: 'Lighter 계정 찾는 중…',
  signer: 'Lighter 서명기 불러오는 중…',
  keygen: '서명키 만드는 중…',
  'register-sign': '지갑에서 서명키 등록에 서명해 주세요…',
  'register-send': '서명키 등록 전송 중…',
  tier: '계정 티어 확인 중…',
  'approve-wasm': '빌더 승인 준비 중…',
  'approve-sign': '지갑에서 0.03% 승인에 서명해 주세요…',
  'approve-send': '빌더 승인 전송 중…',
  'approve-wait': '빌더 승인 반영 확인 중…',
  'order-leverage': '레버리지 설정 전송 중…',
  'order-sign': '주문 서명 중…',
  'order-send': 'Lighter 로 주문 전송 중…',
}

const ONBOARD_STEPS = new Set<BusyStep>(['connect', 'accounts', 'signer', 'keygen', 'register-sign', 'register-send', 'tier'])

const SIGNER_LABEL: Record<string, string> = {
  idle: '서명기 대기',
  loading: '서명기 불러오는 중…',
  ready: '서명기 준비됨',
  error: '서명기 오류',
}

interface LighterTradePanelProps {
  instId?: string
  /** 차트 탭이 화면에 보이는 중인가 (숨김 탭에서는 서명기·시세를 부르지 않는다). */
  active: boolean
  /** v0.16.1 — 'chart': 차트 바로 아래 [데모 | 실전(Lighter)] 티켓 · 'wallet': 지갑 탭 Lighter 카드(1탭 연결 + 상태 + 입금·상세). */
  variant?: 'chart' | 'wallet'
  onSymbol?: (instId: string) => void
  onOpenDemo?: () => void
  /** 지갑 카드의 [상세] — 기존 Lighter 빌더 연동 시트를 연다. */
  onOpenDetail?: () => void
  /** 차트 티켓에서 모드가 바뀌면 알려준다(실전 선택 시 부모가 패널 머리로 스크롤). */
  onModeChange?: (mode: LighterTradeMode) => void
}

function fmtUsd(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '—'
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}

function fmtPrice(value: number, digits: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—'
  const d = Math.min(8, Math.max(0, digits))
  return value.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
}

function fmtFeeRate(rate: number): string {
  const percent = rate * 100
  return `${Number(percent.toFixed(4))}%`
}

/** 잠금 사유 1줄용 짧은 라벨 — 자세한 문장은 title(툴팁)에 그대로 둔다. */
function compactLockLabel(lock: { code: string; message: string }): string {
  switch (lock.code) {
    case 'KILL_SWITCH_OFF':
      return '킬스위치 OFF'
    case 'INTEGRATOR_INDEX_MISSING':
      return '빌더 계정 미설정'
    case 'CONFIG_INVALID':
      return '설정 오류'
    case 'SYSTEM_CAP_UNKNOWN':
      return '수수료 한도 확인 중'
    case 'FEE_OVER_SYSTEM_CAP':
      return '빌더 수수료가 네트워크 최대치 초과'
    default:
      return lock.message
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function nextClientOrderIndex(): number {
  // 공식 SDK 처럼 millisecond 타임스탬프 — 2^48 미만 정수.
  return Date.now()
}

export function LighterTradePanel({ instId = '', active, variant = 'chart', onSymbol, onOpenDemo, onOpenDetail, onModeChange }: LighterTradePanelProps) {
  const config = useMemo<LighterConfig>(() => resolveLighterConfig(), [])
  const endpoint = lighterEndpoint(config.network)
  const isWalletVariant = variant === 'wallet'

  /* ------------------------------ 모드 (데모 | 실전) */
  const [mode, setMode] = useState<LighterTradeMode>('demo')

  // v0.16.2 — window.ethereum 없이 WalletConnect(Project ID 설정) / 딥링크 폴백을 고르는 기준.
  const [mobileHelp, setMobileHelp] = useState<{ message: string | null } | null>(null)
  const [walletEnv] = useState<{ injected: boolean; walletConnect: WalletConnectStatus }>(() => ({
    injected: getInjectedEvmProvider() !== null,
    walletConnect: isWalletConnectConfigured() ? 'configured' : 'unconfigured',
  }))

  /* ------------------------------ 데모 요약 */
  const [demoBalance, setDemoBalance] = useState(() => readDemoAccount().balance)
  const [demoPositions, setDemoPositions] = useState(() => readDemoAccount().positions.length)

  useEffect(() => {
    if (!active || mode !== 'demo') return
    const read = () => {
      const snapshot = readDemoAccount()
      setDemoBalance(snapshot.balance)
      setDemoPositions(snapshot.positions.length)
    }
    read()
    const timer = window.setInterval(read, 3000)
    return () => window.clearInterval(timer)
  }, [active, mode])

  /* ------------------------------ Lighter 마켓 · 시스템 설정 */
  const [markets, setMarkets] = useState<LighterMarket[]>([])
  const [marketsLoading, setMarketsLoading] = useState(false)
  const [marketsError, setMarketsError] = useState<string | null>(null)
  const [systemConfig, setSystemConfig] = useState<LighterSystemConfig | null>(null)
  const [systemError, setSystemError] = useState<string | null>(null)

  const loadNetwork = useCallback(async () => {
    setMarketsLoading((prev) => (markets.length === 0 ? true : prev))
    setMarketsError(null)
    setSystemError(null)
    const [marketsResult, systemResult] = await Promise.allSettled([
      fetchLighterPerpMarkets(config.network),
      fetchLighterSystemConfig(config.network),
    ])
    if (marketsResult.status === 'fulfilled') {
      setMarkets(marketsResult.value)
    } else {
      setMarketsError(lighterErrorMessage(marketsResult.reason))
    }
    if (systemResult.status === 'fulfilled') {
      setSystemConfig(systemResult.value)
    } else {
      setSystemError(lighterErrorMessage(systemResult.reason))
    }
    setMarketsLoading(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.network])

  const openLighterMode = active && mode === 'lighter'

  // 지갑 카드(variant='wallet')는 항상 실전(연결) 화면 — 모드를 실전으로 고정한다.
  useEffect(() => {
    if (isWalletVariant && mode !== 'lighter') setMode('lighter')
  }, [isWalletVariant, mode])

  useEffect(() => {
    if (!openLighterMode) return
    void loadNetwork()
  }, [openLighterMode, loadNetwork])

  // 마켓 가격(마크가)을 1분마다 갱신한다.
  useEffect(() => {
    if (!openLighterMode || isWalletVariant) return
    const timer = window.setInterval(() => void loadNetwork(), 60_000)
    return () => window.clearInterval(timer)
  }, [openLighterMode, isWalletVariant, loadNetwork])

  /* ------------------------------ WASM 서명기 지연 로딩 (실전 모드를 열 때만) */
  const signerState = useSyncExternalStore(subscribeLighterSigner, getLighterSignerState, getLighterSignerState)

  useEffect(() => {
    // 지갑 카드는 1탭 연결을 누를 때만 서명기를 부른다 (탭 열기만으로 14MB 를 받지 않는다).
    if (isWalletVariant) return
    if (!openLighterMode) return
    void ensureLighterSigner().catch(() => undefined)
  }, [openLighterMode, isWalletVariant])

  // v0.16.2 — 이전에 WalletConnect 로 연결한 세션이 있으면 모달 없이 조용히 되살린다(지연 로딩 유지).
  useEffect(() => {
    if (walletEnv.injected || walletEnv.walletConnect !== 'configured') return
    void restoreWalletConnectSession().catch(() => undefined)
  }, [walletEnv])

  /* ------------------------------ 지갑 · 계정 · 티어 · 세션(메모리) */
  const [walletAddress, setWalletAddress] = useState<string | null>(null)
  const [accounts, setAccounts] = useState<LighterAccountRef[]>([])
  const [accountIndex, setAccountIndex] = useState<number | null>(null)
  const [account, setAccount] = useState<LighterAccountSnapshot | null>(null)
  const [tier, setTier] = useState<LighterTier | null>(null)
  const [tierName, setTierName] = useState('')
  const [session, setSession] = useState<LighterSignerSession | null>(() => getLighterSignerSession())
  const [busy, setBusy] = useState<BusyStep>(null)
  const [flowError, setFlowError] = useState<string | null>(null)
  const [manualKeyOpen, setManualKeyOpen] = useState(false)
  const [manualKey, setManualKey] = useState('')
  const [depositOpen, setDepositOpen] = useState(false)

  const refreshAccount = useCallback(
    async (index: number): Promise<LighterAccountSnapshot | null> => {
      try {
        const snapshot = await fetchLighterAccount(config.network, index)
        setAccount(snapshot)
        return snapshot
      } catch {
        return null
      }
    },
    [config.network],
  )

  useEffect(() => {
    if (!openLighterMode || accountIndex === null) return
    void refreshAccount(accountIndex)
    const timer = window.setInterval(() => void refreshAccount(accountIndex), 8000)
    return () => window.clearInterval(timer)
  }, [openLighterMode, accountIndex, refreshAccount])

  const refreshTierWithRetry = useCallback(
    async (activeSession: LighterSignerSession, attempts: number): Promise<void> => {
      let lastError: unknown = null
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        try {
          const token = await createLighterAuthToken(activeSession)
          const limits = await fetchLighterAccountLimits(config.network, activeSession.accountIndex, token)
          setTier(limits.tier)
          setTierName(limits.tierName || limits.tier || '')
          return
        } catch (error) {
          lastError = error
          if (attempt < attempts - 1) await sleep(1500)
        }
      }
      throw lastError instanceof Error ? lastError : new LighterSignerError('계정 티어를 확인하지 못했어요')
    },
    [config.network],
  )

  /* ------------------------------ 종목 매칭 · 호가 */
  const matchedMarket = useMemo(() => findLighterMarketForChart(markets, instId), [markets, instId])
  const symbol = chartInstToLighterSymbol(instId)
  const marketsReady = !marketsLoading && markets.length > 0
  const unsupported = marketsReady && !matchedMarket
  const quickSymbols = useMemo(() => {
    const preferred = ['BTC', 'ETH', 'SOL']
    const picked: string[] = []
    for (const name of preferred) {
      if (markets.some((item) => item.symbol.toUpperCase() === name)) picked.push(name)
    }
    for (const item of markets) {
      if (picked.length >= 3) break
      if (!picked.includes(item.symbol.toUpperCase())) picked.push(item.symbol.toUpperCase())
    }
    return picked
  }, [markets])

  const [bestBid, setBestBid] = useState<number | null>(null)
  const [bestAsk, setBestAsk] = useState<number | null>(null)

  useEffect(() => {
    if (!openLighterMode || isWalletVariant || !matchedMarket) {
      setBestBid(null)
      setBestAsk(null)
      return
    }
    let cancelled = false
    const marketId = matchedMarket.marketId
    const pull = async () => {
      try {
        const top = await fetchLighterOrderBookTop(config.network, marketId)
        if (cancelled) return
        setBestBid(top.bestBid)
        setBestAsk(top.bestAsk)
      } catch {
        // 호가 없이도 마크가로 계산을 이어간다.
      }
    }
    void pull()
    const timer = window.setInterval(() => void pull(), 5000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [openLighterMode, isWalletVariant, matchedMarket, config.network])

  /* ------------------------------ 주문 티켓 입력 (금액 · 배율) */
  const [amountInput, setAmountInput] = useState('100')
  const [leverage, setLeverage] = useState(10)
  const amountUsd = parseAmountInput(amountInput)
  const leverageChoices = useMemo(() => leverageChoicesForMarket(matchedMarket), [matchedMarket])

  useEffect(() => {
    if (!matchedMarket) return
    const choices = leverageChoicesForMarket(matchedMarket)
    setLeverage((prev) => (choices.includes(prev) ? prev : pickDefaultLeverage(matchedMarket)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchedMarket?.marketId])

  const referenceFor = useCallback(
    (side: TradeSide): number | null => {
      const bid = bestBid !== null && bestBid > 0 ? bestBid : null
      const ask = bestAsk !== null && bestAsk > 0 ? bestAsk : null
      if (side === 'long') return ask ?? bid
      return bid ?? ask
    },
    [bestBid, bestAsk],
  )

  const longTicket = useMemo<LighterTicket | null>(() => {
    if (!matchedMarket) return null
    return computeLighterTicket({
      market: matchedMarket,
      side: 'long',
      amountUsd,
      leverage,
      referencePrice: referenceFor('long'),
      slippageBps: config.maxSlippageBps,
      builderFeeValue: config.builderFeeValue,
      tier,
    })
  }, [matchedMarket, amountUsd, leverage, referenceFor, config.maxSlippageBps, config.builderFeeValue, tier])

  const shortTicket = useMemo<LighterTicket | null>(() => {
    if (!matchedMarket) return null
    return computeLighterTicket({
      market: matchedMarket,
      side: 'short',
      amountUsd,
      leverage,
      referencePrice: referenceFor('short'),
      slippageBps: config.maxSlippageBps,
      builderFeeValue: config.builderFeeValue,
      tier,
    })
  }, [matchedMarket, amountUsd, leverage, referenceFor, config.maxSlippageBps, config.builderFeeValue, tier])

  const ticketReady = Boolean(longTicket?.ok && shortTicket?.ok)

  /* ------------------------------ 게이트 · 승인 상태 */
  const gate = useMemo(
    () =>
      evaluateLighterGate(config, {
        systemMaxFeeValue: systemConfig ? systemConfig.maxIntegratorPerpsTakerFee : null,
        tier,
        signerConnected: signerState.status === 'ready',
      }),
    [config, systemConfig, tier, signerState.status],
  )
  const prerequisiteLocks = gate.prerequisiteLocks
  const prerequisiteLockText = prerequisiteLocks.map((lock) => lock.message).join(' · ')
  const prerequisiteLockShort = prerequisiteLocks.map(compactLockLabel).join(' · ')
  const orderLockText =
    prerequisiteLocks.length > 0
      ? prerequisiteLockText
      : gate.locks
          .filter((lock) => lock.code !== 'SIGNER_NOT_CONNECTED' && lock.code !== 'TIER_NOT_VERIFIED' && lock.code !== 'TIER_REQUIRES_PLUS')
          .map((lock) => lock.message)
          .join(' · ')

  const approvalStatus = integratorApprovalStatus(
    account?.approvedIntegrators ?? [],
    config.integratorAccountIndex,
    config.builderFeeValue,
    Date.now(),
  )
  const approved = approvalStatus === 'approved'
  const tierOk = tier === 'plus' || tier === 'advanced'
  const connected = walletAddress !== null && accountIndex !== null
  const sessionMatches = Boolean(
    session && accountIndex !== null && session.network === config.network && session.accountIndex === accountIndex,
  )
  const locked = !gate.approvalAllowed

  /* ------------------------------ 1탭 연결 (지갑 → 계정 → 서명키 → 등록 → 티어) */
  // v0.16.1 — 연결(지갑 주소·Lighter 계정 조회·API 키 등록·티어 확인)은 킬스위치와 무관하게 진행한다.
  //   킬스위치·빌더 미설정은 빌더 승인(0.03%)과 주문만 잠근다 (v0.15.0 게이트와 같은 경계).
  // v0.16.2 — 지갑 provider 선택: ① window.ethereum 우선 → ② 없으면 WalletConnect 모달(지연 로딩)
  //   → ③ Project ID 도 없으면 빨간 에러 대신 모바일 안내 카드(MetaMask/Phantom 딥링크).
  const runOneTapConnect = useCallback(async () => {
    setFlowError(null)
    setMobileHelp(null)
    try {
      let provider = getInjectedEvmProvider()
      if (!provider) {
        if (walletEnv.walletConnect !== 'configured') {
          setMobileHelp({ message: null })
          return
        }
        setBusy('connect')
        try {
          provider = await connectWalletConnect()
        } catch (error) {
          setMobileHelp({ message: walletConnectErrorMessage(error) })
          return
        }
        if (!provider) {
          setMobileHelp({ message: null })
          return
        }
      }
      setBusy('connect')
      const address = walletAddress ?? (await connectEvmWallet(provider))
      if (!address) throw new LighterSignerError('지갑 주소를 받지 못했어요')
      setWalletAddress(address)

      setBusy('accounts')
      const list = await fetchLighterAccountsByL1(config.network, address)
      setAccounts(list)
      if (list.length === 0) {
        setAccountIndex(null)
        setFlowError(`이 지갑 주소로 만든 Lighter 계정이 없어요. ${endpoint.label}에서 입금하면 계정이 자동으로 만들어져요`)
        return
      }
      const index = accountIndex !== null && list.some((item) => item.index === accountIndex) ? accountIndex : list[0].index
      setAccountIndex(index)
      void refreshAccount(index)

      setBusy('signer')
      const api = await ensureLighterSigner()

      let active = getLighterSignerSession()
      const reuse = active !== null && active.network === config.network && active.accountIndex === index
      if (!reuse) {
        setBusy('keygen')
        const pair = api.generateApiKey(makeApiKeySeed())
        active = await startLighterSignerSession({
          network: config.network,
          accountIndex: index,
          apiKeyIndex: LIGHTER_DEFAULT_API_KEY_INDEX,
          apiKeyPrivateKey: pair.privateKey,
          apiKeyPublicKey: pair.publicKey,
          l1Address: address,
        })
        setSession(active)

        // 서명키 등록(ChangePubKey txType 8) — 지갑 L1 서명 1회 필요.
        const nonce = await fetchLighterNextNonce(config.network, index, active.apiKeyIndex)
        const signed = api.signChangePubKey({
          pubkey: pair.publicKey,
          nonce,
          apiKeyIndex: active.apiKeyIndex,
          accountIndex: index,
        })
        if (!signed.messageToSign) throw new LighterSignerError('서명키 등록 메시지를 받지 못했어요')
        setBusy('register-sign')
        const signature = await personalSignL1Message(provider, address, signed.messageToSign)
        setBusy('register-send')
        await sendLighterTx(config.network, {
          txType: signed.txType,
          txInfo: attachL1Signature(signed.txInfo, signature),
          accountIndex: index,
          apiKeyIndex: active.apiKeyIndex,
        })
      } else if (active) {
        setBusy('signer')
        setSession(active)
      }
      if (!active) throw new LighterSignerError('서명키 세션을 만들지 못했어요')

      setBusy('tier')
      await refreshTierWithRetry(active, 6)
      await refreshAccount(index)
    } catch (error) {
      setFlowError(lighterSignerErrorMessage(error))
    } finally {
      setBusy(null)
    }
  }, [
    accountIndex,
    config.network,
    endpoint.label,
    refreshAccount,
    refreshTierWithRetry,
    walletAddress,
    walletEnv.walletConnect,
  ])

  const connectWithManualKey = useCallback(async () => {
    setFlowError(null)
    if (accountIndex === null) {
      setFlowError('먼저 지갑을 연결해 Lighter 계정을 찾아 주세요')
      return
    }
    const normalized = normalizeApiKeyPrivateKey(manualKey)
    if (!normalized) {
      setFlowError('Lighter API 키는 0x로 시작하는 80자리 16진수예요')
      return
    }
    try {
      setBusy('signer')
      await ensureLighterSigner()
      const next = await startLighterSignerSession({
        network: config.network,
        accountIndex,
        apiKeyIndex: LIGHTER_DEFAULT_API_KEY_INDEX,
        apiKeyPrivateKey: normalized,
        l1Address: walletAddress ?? undefined,
      })
      setSession(next)
      setManualKey('')
      setManualKeyOpen(false)
      setBusy('tier')
      await refreshTierWithRetry(next, 2)
    } catch (error) {
      clearLighterSignerSession()
      setSession(null)
      setFlowError(lighterSignerErrorMessage(error))
    } finally {
      setBusy(null)
    }
  }, [accountIndex, config.network, manualKey, refreshTierWithRetry, walletAddress])

  /* ------------------------------ 빌더 수수료 0.03% 승인 */
  const approveBuilder = useCallback(async () => {
    setFlowError(null)
    // 주입 지갑이 없으면 WalletConnect 세션 provider 로 personal_sign 을 보낸다.
    const provider = getActiveEvmProvider()
    const active = getLighterSignerSession()
    if (!gate.approvalAllowed) {
      setFlowError(prerequisiteLockText || '승인이 잠겨 있어요')
      return
    }
    if (!provider || !active || !account || accountIndex === null) {
      setFlowError('먼저 Lighter 1탭 연결로 지갑·서명키를 준비해 주세요')
      return
    }
    if (config.integratorAccountIndex === null) {
      setFlowError('빌더 계정 인덱스가 설정되지 않았어요')
      return
    }
    try {
      setBusy('approve-wasm')
      const api = await ensureLighterSigner()
      const nonce = await fetchLighterNextNonce(config.network, active.accountIndex, active.apiKeyIndex)
      const expiry = approvalExpiryFromNow(Date.now(), config.approvalDays || LIGHTER_APPROVAL_DAYS_DEFAULT)
      const signed = api.signApproveIntegrator({
        integratorIndex: config.integratorAccountIndex,
        maxPerpsTakerFee: config.builderFeeValue,
        maxPerpsMakerFee: config.builderFeeValue,
        maxSpotTakerFee: 0,
        maxSpotMakerFee: 0,
        approvalExpiry: expiry,
        nonce,
        apiKeyIndex: active.apiKeyIndex,
        accountIndex: active.accountIndex,
      })
      let txInfo = signed.txInfo
      if (signed.messageToSign) {
        setBusy('approve-sign')
        const signature = await personalSignL1Message(provider, walletAddress ?? active.l1Address ?? '', signed.messageToSign)
        txInfo = attachL1Signature(txInfo, signature)
      }
      setBusy('approve-send')
      await sendLighterTx(config.network, {
        txType: signed.txType,
        txInfo,
        accountIndex: active.accountIndex,
        apiKeyIndex: active.apiKeyIndex,
      })
      setBusy('approve-wait')
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const snapshot = await fetchLighterAccount(config.network, active.accountIndex).catch(() => null)
        if (snapshot) {
          setAccount(snapshot)
          const status = integratorApprovalStatus(
            snapshot.approvedIntegrators,
            config.integratorAccountIndex,
            config.builderFeeValue,
            Date.now(),
          )
          if (status === 'approved') return
        }
        await sleep(1500)
      }
      throw new LighterSignerError('승인 트랜잭션을 보냈지만 아직 계정에 반영되지 않았어요 — 잠시 뒤 다시 확인해 주세요')
    } catch (error) {
      setFlowError(lighterSignerErrorMessage(error))
    } finally {
      setBusy(null)
    }
  }, [
    account,
    accountIndex,
    config.approvalDays,
    config.builderFeeValue,
    config.integratorAccountIndex,
    config.network,
    gate.approvalAllowed,
    prerequisiteLockText,
    walletAddress,
  ])

  /* ------------------------------ 2차 확인 시트 · 주문 전송 */
  const [confirmDraft, setConfirmDraft] = useState<{ side: TradeSide; amountUsd: number; leverage: number } | null>(null)
  const [termsChecked, setTermsChecked] = useState(false)
  const [orderResult, setOrderResult] = useState<{ ok: boolean; message: string; txHash?: string } | null>(null)

  const confirmTicket = useMemo<LighterTicket | null>(() => {
    if (!matchedMarket || !confirmDraft) return null
    return computeLighterTicket({
      market: matchedMarket,
      side: confirmDraft.side,
      amountUsd: confirmDraft.amountUsd,
      leverage: confirmDraft.leverage,
      referencePrice: referenceFor(confirmDraft.side),
      slippageBps: config.maxSlippageBps,
      builderFeeValue: config.builderFeeValue,
      tier,
    })
  }, [matchedMarket, confirmDraft, referenceFor, config.maxSlippageBps, config.builderFeeValue, tier])

  const confirmValidation = useMemo(() => {
    if (!matchedMarket || !confirmTicket || !confirmDraft) return null
    return validateLighterOrder(
      {
        side: confirmDraft.side,
        size: confirmTicket.sizeStr,
        price: confirmTicket.worstPriceStr,
        leverage: confirmDraft.leverage,
      },
      {
        config,
        gate,
        market: matchedMarket,
        tier,
        approvedIntegrators: account?.approvedIntegrators ?? [],
        referencePrice: confirmTicket.referencePrice,
        now: Date.now(),
      },
    )
  }, [matchedMarket, confirmTicket, confirmDraft, config, gate, tier, account])

  // 전송 잠금 줄(아래)에 이미 뜨는 사유는 목록에서 덜어낸다 — 같은 문장이 두 번 보이지 않게.
  const confirmIssues = useMemo(() => {
    if (!confirmValidation) return []
    return confirmValidation.issues.filter((issue) => {
      if (issue.code === 'SIGNER_NOT_CONNECTED') return false
      if (prerequisiteLocks.length === 0) return true
      return ![
        'KILL_SWITCH_OFF',
        'INTEGRATOR_INDEX_MISSING',
        'CONFIG_INVALID',
        'SYSTEM_CAP_UNKNOWN',
        'FEE_OVER_SYSTEM_CAP',
        'TIER_NOT_VERIFIED',
        'TIER_REQUIRES_PLUS',
      ].includes(issue.code)
    })
  }, [confirmValidation, prerequisiteLocks])

  const openConfirm = (side: TradeSide) => {
    const ticket = side === 'long' ? longTicket : shortTicket
    if (!ticket || !ticket.ok) return
    setOrderResult(null)
    setTermsChecked(false)
    setConfirmDraft({ side, amountUsd, leverage })
  }

  const closeConfirm = () => {
    if (busy && busy.startsWith('order-')) return
    setConfirmDraft(null)
    setTermsChecked(false)
    setOrderResult(null)
  }

  const submitOrder = useCallback(async () => {
    if (!matchedMarket || !confirmTicket || !confirmDraft || !confirmValidation) return
    const active = getLighterSignerSession()
    if (!active || !sessionMatches) {
      setOrderResult({ ok: false, message: '서명키 세션이 없어요 — Lighter 1탭 연결을 먼저 해 주세요' })
      return
    }
    if (!gate.orderAllowed || !confirmValidation.ok || !termsChecked) return
    setOrderResult(null)
    try {
      const api = await ensureLighterSigner()

      // 배율: 계정 기본(10,000/default_initial_margin_fraction)과 다르면 먼저 UpdateLeverage(txType 20).
      const defaultLeverage = defaultLeverageForMarket(matchedMarket.defaultInitialMarginFraction)
      if (confirmDraft.leverage !== defaultLeverage) {
        setBusy('order-leverage')
        const leverageNonce = await fetchLighterNextNonce(config.network, active.accountIndex, active.apiKeyIndex)
        const leverageTx = api.signUpdateLeverage({
          marketId: matchedMarket.marketId,
          fraction: leverageToMarginFraction(confirmDraft.leverage),
          marginMode: LIGHTER_MARGIN_MODE_CROSS,
          nonce: leverageNonce,
          apiKeyIndex: active.apiKeyIndex,
          accountIndex: active.accountIndex,
        })
        await sendLighterTx(config.network, {
          txType: leverageTx.txType,
          txInfo: leverageTx.txInfo,
          accountIndex: active.accountIndex,
          apiKeyIndex: active.apiKeyIndex,
        })
      }

      setBusy('order-sign')
      const nonce = await fetchLighterNextNonce(config.network, active.accountIndex, active.apiKeyIndex)
      const sizeInt = scaleToInt(confirmTicket.sizeStr, matchedMarket.sizeDecimals)
      const priceInt = scaleToInt(confirmTicket.worstPriceStr, matchedMarket.priceDecimals)
      if (sizeInt === null || priceInt === null) throw new LighterSignerError('수량·가격을 Lighter 정수 단위로 변환하지 못했어요')
      const signed = api.signCreateOrder({
        marketId: matchedMarket.marketId,
        clientOrderIndex: nextClientOrderIndex(),
        sizeInt,
        priceInt,
        side: confirmDraft.side,
        nonce,
        apiKeyIndex: active.apiKeyIndex,
        accountIndex: active.accountIndex,
        integratorAccountIndex: config.integratorAccountIndex ?? 0,
        integratorTakerFee: config.builderFeeValue,
      })
      setBusy('order-send')
      const sent = await sendLighterTx(config.network, {
        txType: signed.txType,
        txInfo: signed.txInfo,
        accountIndex: active.accountIndex,
        apiKeyIndex: active.apiKeyIndex,
      })
      setOrderResult({ ok: true, message: 'Lighter 로 주문을 보냈어요', txHash: sent.txHash })
      void refreshAccount(active.accountIndex)
    } catch (error) {
      setOrderResult({ ok: false, message: lighterSignerErrorMessage(error) })
    } finally {
      setBusy(null)
    }
  }, [
    config.builderFeeValue,
    config.integratorAccountIndex,
    config.network,
    confirmDraft,
    confirmTicket,
    confirmValidation,
    gate.orderAllowed,
    matchedMarket,
    refreshAccount,
    sessionMatches,
    termsChecked,
  ])

  /* ------------------------------ 렌더 */
  const segIndex = mode === 'demo' ? 0 : 1
  const signerBusy = busy !== null
  const statusLabel = busy ? BUSY_LABEL[busy] : null

  /* ------------------------------ 지갑 탭 Lighter 카드 (v0.16.1)
     시트를 두 번 열지 않고 바로 [Lighter 1탭 연결] → 연결되면 계정·담보·티어·승인 상태 → [입금 방법] / [상세]. */
  if (isWalletVariant) {
    return (
      <section className="gtp-root gtp-root--wallet" data-lighter-trade-panel data-wallet-lighter-card data-trade-mode-active={mode}>
        <div className="gtp-wallet-head">
          <span className="gtp-wallet-icon" aria-hidden="true">
            <Zap size={17} strokeWidth={2.2} />
          </span>
          <span className="gtp-wallet-title">
            <b>Lighter</b>
            <span>Perp DEX · 빌더 {formatFeePercent(config.builderFeeValue)} · 비수탁</span>
          </span>
          <span className="gtp-net num" data-wallet-lighter-network>
            LIGHTER · {endpoint.network.toUpperCase()}
          </span>
        </div>

        {locked ? (
          <p className="gtp-lock" data-lighter-lock title={prerequisiteLockText}>
            <Lock size={12} strokeWidth={2.3} aria-hidden="true" />
            <span>실주문 잠김 — {prerequisiteLockShort}</span>
          </p>
        ) : null}

        {!connected ? (
          <div className="gtp-onboard gtp-wallet-onboard" data-lighter-onboard>
            <button
              type="button"
              className="gtp-one-tap"
              data-lighter-one-tap
              data-wallet-lighter-one-tap
              onClick={() => void runOneTapConnect()}
              disabled={signerBusy}
            >
              <Wallet size={16} strokeWidth={2.2} aria-hidden="true" />
              <span>{busy && ONBOARD_STEPS.has(busy) ? statusLabel : 'Lighter 1탭 연결'}</span>
            </button>
            <p className="gtp-onboard-steps">
              <span>지갑 연결</span>
              <i aria-hidden="true">·</i>
              <span>서명키 등록(지갑 서명 1회)</span>
              <i aria-hidden="true">·</i>
              <span>Plus 확인</span>
              <i aria-hidden="true">·</i>
              <span>0.03% 승인</span>
            </p>
            {mobileHelp ? (
              <WalletConnectFallback
                variant="wallet"
                status={walletEnv.walletConnect}
                message={mobileHelp.message}
              />
            ) : null}
          </div>
        ) : (
          <div className="gtp-connected" data-lighter-connected>
            <div className="gtp-connected-line">
              <span className="gtp-dot" aria-hidden="true" />
              <b className="num" data-lighter-account-index>
                Lighter #{accountIndex}
              </b>
              <span className="num gtp-collateral">
                담보 {account ? fmtUsd(account.collateral) : '—'}
              </span>
              {walletAddress ? <span className="gtp-addr num">{shortAddress(walletAddress)}</span> : null}
              <span
                className={
                  signerState.status === 'ready'
                    ? 'gtp-signer gtp-signer--ok'
                    : signerState.status === 'error'
                      ? 'gtp-signer gtp-signer--err'
                      : 'gtp-signer'
                }
                data-lighter-signer-chip={signerState.status}
                data-lighter-signer-state={signerState.status}
              >
                {SIGNER_LABEL[signerState.status] ?? signerState.status}
              </span>
            </div>

            {/* 다음 단계 칩 1줄 — Plus 전환 / 0.03% 승인 */}
            <div className="gtp-next-chips" data-lighter-next-steps>
              <span
                className={tierOk ? 'gtp-chip gtp-chip--ok' : tier === 'standard' ? 'gtp-chip gtp-chip--todo' : 'gtp-chip'}
                data-lighter-tier-chip={tier ?? 'unknown'}
                data-lighter-tier-name={tierName || undefined}
              >
                {tierOk ? `${tier === 'advanced' ? 'Advanced' : 'Plus'} ✓` : tier === 'standard' ? 'Plus 미전환' : '티어 확인 중'}
              </span>
              {tier === 'standard' ? (
                <a
                  className="gtp-chip gtp-chip--link"
                  href={endpoint.appUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-lighter-plus-chip
                >
                  Plus 전환 <ArrowUpRight size={11} strokeWidth={2.4} aria-hidden="true" />
                </a>
              ) : null}
              {approved ? (
                <span className="gtp-chip gtp-chip--ok" data-lighter-approval-chip="approved">
                  빌더 {formatFeePercent(config.builderFeeValue)} 승인 ✓
                </span>
              ) : (
                <button
                  type="button"
                  className="gtp-chip gtp-chip--todo gtp-chip--btn"
                  data-lighter-approval-chip="pending"
                  onClick={() => void approveBuilder()}
                  disabled={locked || signerBusy || !sessionMatches || !account}
                >
                  <Zap size={11} strokeWidth={2.4} aria-hidden="true" />
                  {busy === 'approve-wasm' || busy === 'approve-sign' || busy === 'approve-send' || busy === 'approve-wait'
                    ? statusLabel
                    : `빌더 ${formatFeePercent(config.builderFeeValue)} 승인`}
                </button>
              )}
            </div>

            {accounts.length > 1 ? (
              <div className="gtp-accounts">
                {accounts.map((item) => (
                  <button
                    key={item.index}
                    type="button"
                    className={accountIndex === item.index ? 'gtp-account is-on' : 'gtp-account'}
                    onClick={() => {
                      if (item.index === accountIndex) return
                      setAccountIndex(item.index)
                      setAccount(null)
                      setTier(null)
                      clearLighterSignerSession()
                      setSession(null)
                    }}
                  >
                    #{item.index}
                  </button>
                ))}
              </div>
            ) : null}

            {!sessionMatches && !locked ? (
              <button
                type="button"
                className="gtp-inline-btn"
                data-lighter-reconnect
                onClick={() => void runOneTapConnect()}
                disabled={signerBusy}
              >
                서명키 다시 준비 (1탭)
              </button>
            ) : null}
          </div>
        )}

        {flowError ? (
          <p className="gtp-error" data-wallet-lighter-error>
            {flowError}
          </p>
        ) : null}

        {statusLabel && busy && !busy.startsWith('order-') ? (
          <p className="gtp-progress" data-lighter-progress>
            {statusLabel}
          </p>
        ) : null}

        <div className="gtp-wallet-actions">
          <button
            type="button"
            className="gtp-chip gtp-chip--btn"
            data-wallet-lighter-deposit
            onClick={() => setDepositOpen(true)}
          >
            입금 방법
          </button>
          {onOpenDetail ? (
            <button
              type="button"
              className="gtp-chip gtp-chip--btn"
              data-wallet-lighter-detail
              onClick={onOpenDetail}
            >
              상세
            </button>
          ) : null}
        </div>

        <LighterDepositSheet
          open={depositOpen}
          onClose={() => setDepositOpen(false)}
          network={config.network}
          walletAddress={walletAddress}
          accountIndex={accountIndex}
          layer={75}
        />
      </section>
    )
  }

  return (
    <section className="gtp-root" data-lighter-trade-panel data-trade-mode-active={mode}>
      <div className="gtp-head">
        <div className="segmented segmented--sm gtp-mode" role="tablist" aria-label="차트 매매 모드">
          <span
            className="segmented-thumb"
            aria-hidden="true"
            style={{ width: 'calc((100% - 4px) / 2)', transform: `translateX(${segIndex * 100}%)` }}
          />
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'demo'}
            tabIndex={mode === 'demo' ? 0 : -1}
            className={mode === 'demo' ? 'segmented-item is-active' : 'segmented-item'}
            data-trade-mode="demo"
            onClick={() => {
              setMode('demo')
              onModeChange?.('demo')
            }}
          >
            데모
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'lighter'}
            tabIndex={mode === 'lighter' ? 0 : -1}
            className={mode === 'lighter' ? 'segmented-item is-active' : 'segmented-item'}
            data-trade-mode="lighter"
            onClick={() => {
              setMode('lighter')
              onModeChange?.('lighter')
            }}
          >
            실전(Lighter)
          </button>
        </div>
        <span className="gtp-net num" data-lighter-network-chip>
          {mode === 'demo' ? `모의 ${DEMO_START_BALANCE.toLocaleString('en-US')} USDT` : `LIGHTER · ${endpoint.network.toUpperCase()}`}
        </span>
      </div>

      {mode === 'demo' ? (
        <div className="gtp-demo" data-demo-strip>
          <div className="gtp-demo-info">
            <span className="gtp-demo-label">
              <FlaskConical size={13} strokeWidth={2.2} aria-hidden="true" />
              {symbol || 'BTC'} 모의매매
            </span>
            <span className="gtp-demo-num num">
              잔고 {fmtUsd(demoBalance)} · 포지션 {demoPositions}개
            </span>
          </div>
          {onOpenDemo ? (
            <button type="button" className="gtp-demo-btn" data-demo-strip-open onClick={onOpenDemo}>
              열기
            </button>
          ) : null}
        </div>
      ) : (
        <div className="gtp-lighter" data-lighter-ticket>
          {/* 1) 잠금 사유 1줄 (킬스위치 OFF · 빌더 계정 미설정 · 설정 오류 · 수수료 한도) */}
          {locked ? (
            <p className="gtp-lock" data-lighter-lock title={prerequisiteLockText}>
              <Lock size={12} strokeWidth={2.3} aria-hidden="true" />
              <span>실주문 잠김 — {prerequisiteLockShort}</span>
            </p>
          ) : null}

          {/* 서명기(WASM) 준비 상태 — idle → loading → ready | error (연결 후에는 연결 줄에 표시) */}
          {!connected ? (
          <div className="gtp-statusline">
            <span
              className={
                signerState.status === 'ready'
                  ? 'gtp-signer-state gtp-signer-state--ok'
                  : signerState.status === 'error'
                    ? 'gtp-signer-state gtp-signer-state--err'
                    : 'gtp-signer-state'
              }
              data-lighter-signer-state={signerState.status}
            >
              {SIGNER_LABEL[signerState.status] ?? signerState.status}
              {signerState.status === 'ready' && signerState.wasmBytes
                ? ` · ${(signerState.wasmBytes / 1048576).toFixed(1)}MB`
                : signerState.status === 'loading'
                  ? ' · 14MB 지연 로딩'
                  : ''}
            </span>
            {signerState.status === 'error' && signerState.error ? (
              <span className="gtp-signer-state-err">{signerState.error}</span>
            ) : null}
          </div>
          ) : null}

          {/* 입금 — Lighter 공식 브리지 UDA 안내 (킬스위치와 무관하게 항상 가능) */}
          <div className="gtp-deposit-row" data-lighter-deposit-row>
            <span className="gtp-deposit-note">입금 · Tron USDT · Solana SOL/USDT · BTC → USDC 자동 입금</span>
            <button
              type="button"
              className="gtp-chip gtp-chip--btn"
              data-lighter-deposit-open
              onClick={() => setDepositOpen(true)}
            >
              입금 방법
            </button>
          </div>

          {/* 2) 미지원 종목 */}
          {unsupported ? (
            <div className="gtp-unsupported" data-lighter-unsupported>
              <p>
                <b>Lighter 미지원 종목</b> · {symbol || '이 종목'}은 Lighter 에 없어요 — BTC/ETH/SOL 등에서 골라 주세요
              </p>
              <div className="gtp-quick-symbols">
                {quickSymbols.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className="gtp-quick-chip"
                    data-lighter-quick-symbol={item}
                    onClick={() => onSymbol?.(`${item}-USDT-SWAP`)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {marketsLoading && markets.length === 0 ? (
            <p className="gtp-muted" data-lighter-markets-loading>
              Lighter 마켓 불러오는 중…
            </p>
          ) : null}
          {(marketsError || systemError) && markets.length === 0 ? (
            <p className="gtp-error">
              {marketsError ?? systemError}
              <button type="button" className="gtp-inline-btn" onClick={() => void loadNetwork()}>
                다시 시도
              </button>
            </p>
          ) : null}

          {/* 3) 1탭 연결 / 연결 후 상태 */}
          {!unsupported && (markets.length > 0 || marketsLoading) ? (
            <>
              {!connected ? (
                <div className="gtp-onboard" data-lighter-onboard>
                  <button
                    type="button"
                    className="gtp-one-tap"
                    data-lighter-one-tap
                    onClick={() => void runOneTapConnect()}
                    disabled={signerBusy}
                  >
                    <Wallet size={16} strokeWidth={2.2} aria-hidden="true" />
                    <span>{busy && ONBOARD_STEPS.has(busy) ? statusLabel : 'Lighter 1탭 연결'}</span>
                  </button>
                  <p className="gtp-onboard-steps">
                    <span>지갑 연결</span>
                    <i aria-hidden="true">·</i>
                    <span>서명키 등록(지갑 서명 1회)</span>
                    <i aria-hidden="true">·</i>
                    <span>Plus 확인</span>
                    <i aria-hidden="true">·</i>
                    <span>0.03% 승인</span>
                  </p>
                  {mobileHelp ? (
                    <WalletConnectFallback
                      variant="chart"
                      status={walletEnv.walletConnect}
                      message={mobileHelp.message}
                    />
                  ) : null}
                </div>
              ) : (
                <div className="gtp-connected" data-lighter-connected>
                  <div className="gtp-connected-line">
                    <span className="gtp-dot" aria-hidden="true" />
                    <b className="num" data-lighter-account-index>
                      Lighter #{accountIndex}
                    </b>
                    <span className="num gtp-collateral">
                      담보 {account ? fmtUsd(account.collateral) : '—'}
                    </span>
                    {walletAddress ? <span className="gtp-addr num">{shortAddress(walletAddress)}</span> : null}
                    <span
                      className={
                        signerState.status === 'ready'
                          ? 'gtp-signer gtp-signer--ok'
                          : signerState.status === 'error'
                            ? 'gtp-signer gtp-signer--err'
                            : 'gtp-signer'
                      }
                      data-lighter-signer-chip={signerState.status}
                      data-lighter-signer-state={signerState.status}
                    >
                      {SIGNER_LABEL[signerState.status] ?? signerState.status}
                    </span>
                  </div>

                  {/* 다음 단계 칩 1줄 — Plus 전환 / 0.03% 승인 */}
                  <div className="gtp-next-chips" data-lighter-next-steps>
                    <span
                      className={tierOk ? 'gtp-chip gtp-chip--ok' : tier === 'standard' ? 'gtp-chip gtp-chip--todo' : 'gtp-chip'}
                      data-lighter-tier-chip={tier ?? 'unknown'}
                      data-lighter-tier-name={tierName || undefined}
                    >
                      {tierOk ? `${tier === 'advanced' ? 'Advanced' : 'Plus'} ✓` : tier === 'standard' ? 'Plus 미전환' : '티어 확인 중'}
                    </span>
                    {tier === 'standard' ? (
                      <a
                        className="gtp-chip gtp-chip--link"
                        href={endpoint.appUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-lighter-plus-chip
                      >
                        Plus 전환 <ArrowUpRight size={11} strokeWidth={2.4} aria-hidden="true" />
                      </a>
                    ) : null}
                    {approved ? (
                      <span className="gtp-chip gtp-chip--ok" data-lighter-approval-chip="approved">
                        빌더 {formatFeePercent(config.builderFeeValue)} 승인 ✓
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="gtp-chip gtp-chip--todo gtp-chip--btn"
                        data-lighter-approval-chip="pending"
                        onClick={() => void approveBuilder()}
                        disabled={locked || signerBusy || !sessionMatches || !account}
                      >
                        <Zap size={11} strokeWidth={2.4} aria-hidden="true" />
                        {busy === 'approve-wasm' || busy === 'approve-sign' || busy === 'approve-send' || busy === 'approve-wait'
                          ? statusLabel
                          : `빌더 ${formatFeePercent(config.builderFeeValue)} 승인`}
                      </button>
                    )}
                  </div>

                  {accounts.length > 1 ? (
                    <div className="gtp-accounts">
                      {accounts.map((item) => (
                        <button
                          key={item.index}
                          type="button"
                          className={accountIndex === item.index ? 'gtp-account is-on' : 'gtp-account'}
                          onClick={() => {
                            if (item.index === accountIndex) return
                            setAccountIndex(item.index)
                            setAccount(null)
                            setTier(null)
                            clearLighterSignerSession()
                            setSession(null)
                          }}
                        >
                          #{item.index}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {!sessionMatches && !locked ? (
                    <button
                      type="button"
                      className="gtp-inline-btn"
                      data-lighter-reconnect
                      onClick={() => void runOneTapConnect()}
                      disabled={signerBusy}
                    >
                      서명키 다시 준비 (1탭)
                    </button>
                  ) : null}
                </div>
              )}

              {!connected && !locked ? (
                <div className="gtp-manual">
                  {manualKeyOpen ? (
                    <div className="gtp-manual-form">
                      <input
                        className="gtp-input num"
                        type="password"
                        inputMode="text"
                        autoComplete="off"
                        placeholder="Lighter API 키 (0x… 80자) — 저장 안 함"
                        value={manualKey}
                        onChange={(event) => setManualKey(event.target.value)}
                        data-lighter-manual-key
                      />
                      <button type="button" className="gtp-inline-btn" onClick={() => void connectWithManualKey()} disabled={signerBusy}>
                        이 키로 연결
                      </button>
                    </div>
                  ) : (
                    <button type="button" className="gtp-inline-btn" onClick={() => setManualKeyOpen(true)} data-lighter-manual-toggle>
                      이미 쓰는 Lighter API 키가 있어요
                    </button>
                  )}
                </div>
              ) : null}

              {flowError ? (
                <p className="gtp-error" data-lighter-flow-error>
                  {flowError}
                </p>
              ) : null}

              {statusLabel && busy && !busy.startsWith('order-') ? (
                <p className="gtp-progress" data-lighter-progress>
                  {statusLabel}
                </p>
              ) : null}

              {/* 4) 주문 티켓: 금액 · 배율 · 롱/숏 */}
              {matchedMarket && longTicket ? (
                <div className="gtp-ticket" data-lighter-order-bar>
                  <div className="gtp-ticket-row">
                    <label className="gtp-amount">
                      <span>금액 (USDC)</span>
                      <input
                        className="gtp-input num"
                        inputMode="decimal"
                        value={amountInput}
                        onChange={(event) => setAmountInput(event.target.value)}
                        placeholder="100"
                        aria-label="투입 금액 USDC"
                        data-lighter-amount
                      />
                    </label>
                    <div className="gtp-lev" role="group" aria-label="배율">
                      {leverageChoices.map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={leverage === value ? 'gtp-lev-btn is-on' : 'gtp-lev-btn'}
                          aria-pressed={leverage === value}
                          data-lighter-lev={value}
                          onClick={() => setLeverage(value)}
                        >
                          {value}x
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="gtp-ticket-meta num">
                    <span data-lighter-ref-price>
                      기준가 {fmtPrice(longTicket.referencePrice, matchedMarket.priceDecimals)}
                    </span>
                    <span data-lighter-ticket-notional>명목 {fmtUsd(longTicket.notional)}</span>
                    <span data-lighter-ticket-fee>
                      수수료 {longTicket.fees ? fmtUsd(longTicket.fees.totalFee, 4) : '—'} (
                      {longTicket.fees ? fmtFeeRate(longTicket.fees.totalFeeRate) : '—'})
                    </span>
                  </div>
                  <div className="gtp-ticket-meta num">
                    <span data-lighter-liq-long>
                      청산가 롱 {longTicket?.liquidationPrice ? fmtPrice(longTicket.liquidationPrice, matchedMarket.priceDecimals) : '—'}
                    </span>
                    <span data-lighter-liq-short>
                      숏 {shortTicket?.liquidationPrice ? fmtPrice(shortTicket.liquidationPrice, matchedMarket.priceDecimals) : '—'}
                    </span>
                    <span className="gtp-ticket-max">최대 {longTicket.maxLeverage}x</span>
                  </div>

                  {!ticketReady && (longTicket?.issues.length ?? 0) > 0 ? (
                    <p className="gtp-ticket-issue" data-lighter-ticket-issue>
                      {(longTicket?.issues ?? []).map((issue) => issue.message).join(' · ')}
                    </p>
                  ) : null}

                  <div className="gtp-actions">
                    <button
                      type="button"
                      className="gtp-side gtp-side--long"
                      data-lighter-buy-long
                      disabled={!ticketReady || signerBusy}
                      onClick={() => openConfirm('long')}
                    >
                      롱
                    </button>
                    <button
                      type="button"
                      className="gtp-side gtp-side--short"
                      data-lighter-buy-short
                      disabled={!ticketReady || signerBusy}
                      onClick={() => openConfirm('short')}
                    >
                      숏
                    </button>
                  </div>
                  <p className="gtp-foot-note">
                    {locked
                      ? '잠금 해제되면 이 버튼으로 Lighter 실주문 확인 시트가 열려요'
                      : `Lighter 테이커 ${formatFeePercent(Math.round((tier === 'advanced' ? 0.00028 : 0.0001) * 1_000_000))} + 빌더 ${formatFeePercent(config.builderFeeValue)} = 총 ${formatFeePercent(Math.round((tier === 'advanced' ? 0.00028 : 0.0001) * 1_000_000) + config.builderFeeValue)} · 비수탁`}
                  </p>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      )}

      {/* 2차 확인 시트 */}
      <Sheet open={confirmDraft !== null} title="Lighter 주문 확인" onClose={closeConfirm} layer={70} bodyClassName="lts-body">
        {confirmDraft && confirmTicket && matchedMarket ? (
          <div className="lts" data-lighter-confirm-sheet>
            <div className={confirmDraft.side === 'long' ? 'lts-hero lts-hero--long' : 'lts-hero lts-hero--short'}>
              <span className="lts-hero-side">{confirmDraft.side === 'long' ? '롱 (매수)' : '숏 (매도)'}</span>
              <b className="lts-hero-sym num">
                {matchedMarket.symbol} <em>PERP · {confirmDraft.leverage}x</em>
              </b>
              <span className="lts-hero-size num">
                {confirmTicket.sizeStr} {matchedMarket.symbol} · 명목 {fmtUsd(confirmTicket.notional)}
              </span>
            </div>

            <div className="lts-kv">
              <span>최악 허용 가격</span>
              <b className="num" data-lighter-confirm-price>
                {fmtPrice(confirmTicket.worstPrice, matchedMarket.priceDecimals)} USDC
              </b>
            </div>
            <div className="lts-kv">
              <span>기준가 (Lighter)</span>
              <b className="num">{fmtPrice(confirmTicket.referencePrice, matchedMarket.priceDecimals)}</b>
            </div>
            <div className="lts-kv">
              <span>투입 증거금 · 배율</span>
              <b className="num">
                {fmtUsd(confirmDraft.amountUsd)} · {confirmDraft.leverage}x
              </b>
            </div>
            <div className="lts-kv">
              <span>Lighter 테이커 수수료</span>
              <b className="num" data-lighter-confirm-lighter-fee>
                {confirmTicket.fees ? `${fmtUsd(confirmTicket.fees.lighterFee, 4)} (${fmtFeeRate(confirmTicket.fees.lighterFeeRate)})` : '—'}
              </b>
            </div>
            <div className="lts-kv">
              <span>빌더 수수료</span>
              <b className="num" data-lighter-confirm-builder-fee>
                {confirmTicket.fees ? `${fmtUsd(confirmTicket.fees.builderFee, 4)} (${fmtFeeRate(confirmTicket.fees.builderFeeRate)})` : '—'}
              </b>
            </div>
            <div className="lts-kv lts-kv--total">
              <span>총 수수료</span>
              <b className="num" data-lighter-confirm-total-fee>
                {confirmTicket.fees ? `${fmtUsd(confirmTicket.fees.totalFee, 4)} (${fmtFeeRate(confirmTicket.fees.totalFeeRate)})` : '—'}
              </b>
            </div>
            <div className="lts-kv">
              <span>예상 청산가 (근사)</span>
              <b className="num" data-lighter-confirm-liq>
                {confirmTicket.liquidationPrice ? fmtPrice(confirmTicket.liquidationPrice, matchedMarket.priceDecimals) : '—'}
              </b>
            </div>

            {confirmIssues.length > 0 ? (
              <ul className="lts-issues" data-lighter-confirm-issues>
                {confirmIssues.map((issue) => (
                  <li key={issue.code}>{issue.message}</li>
                ))}
              </ul>
            ) : null}

            {orderResult?.ok ? (
              <div className="lts-success" data-lighter-order-result="ok">
                <b>{orderResult.message}</b>
                {orderResult.txHash ? <span className="num">tx {orderResult.txHash.slice(0, 18)}…</span> : null}
                <button type="button" className="lts-submit" onClick={closeConfirm}>
                  닫기
                </button>
              </div>
            ) : (
              <>
                <label className="lts-check">
                  <input
                    type="checkbox"
                    checked={termsChecked}
                    onChange={(event) => setTermsChecked(event.target.checked)}
                    data-lighter-terms-check
                  />
                  <span>
                    비수탁 · 손실 책임 · 빌더 수수료 {formatFeePercent(config.builderFeeValue)} 확인했어요
                  </span>
                </label>
                <button
                  type="button"
                  className="lts-submit"
                  data-lighter-submit
                  disabled={!gate.orderAllowed || !termsChecked || !confirmValidation?.ok || signerBusy || !sessionMatches}
                  onClick={() => void submitOrder()}
                >
                  {busy && busy.startsWith('order-') ? statusLabel : gate.orderAllowed ? '주문 전송' : '전송 잠김'}
                </button>
                {!gate.orderAllowed ? (
                  <p className="lts-lock" data-lighter-submit-lock title={orderLockText}>
                    <ShieldCheck size={12} strokeWidth={2.2} aria-hidden="true" />
                    <span>
                      {prerequisiteLocks.length > 0
                        ? `실주문 잠김 — ${prerequisiteLockShort}`
                        : orderLockText || '안전 조건을 확인하는 중이에요'}
                    </span>
                  </p>
                ) : null}
                {orderResult && !orderResult.ok ? (
                  <p className="lts-error" data-lighter-order-result="error">
                    {orderResult.message}
                  </p>
                ) : null}
              </>
            )}
            <p className="lts-terms">
              Groon 은 Lighter 주문 인터페이스만 제공하며 자산을 보관·이체하지 않아요. 주문·손실 책임은 본인에게 있어요.
            </p>
          </div>
        ) : null}
      </Sheet>

      <LighterDepositSheet
        open={depositOpen}
        onClose={() => setDepositOpen(false)}
        network={config.network}
        walletAddress={walletAddress}
        accountIndex={accountIndex}
        layer={75}
      />
    </section>
  )
}
