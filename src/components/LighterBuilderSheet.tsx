import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ExternalLink,
  KeyRound,
  Lock,
  ShieldCheck,
  Wallet,
  Zap,
} from 'lucide-react'
import { Sheet } from './Sheet'
import { WalletConnectFallback } from './WalletConnectFallback'
import {
  LIGHTER_APPROVAL_DAYS_DEFAULT,
  LIGHTER_TIER_RATES,
  approvalExpiryFromNow,
  evaluateLighterGate,
  formatFeePercent,
  lighterEndpoint,
  resolveLighterConfig,
  type LighterConfig,
  type LighterTier,
} from '../lib/exchanges/lighterConfig'
import {
  LIGHTER_APP_API_KEY_INDEX_MIN,
  buildLighterApproveIntegratorRequest,
  connectEvmWallet,
  estimateLighterOrderFees,
  fetchLighterAccount,
  fetchLighterAccountLimits,
  fetchLighterAccountsByL1,
  fetchLighterOrderBookTop,
  fetchLighterPerpMarkets,
  fetchLighterSystemConfig,
  getInjectedEvmProvider,
  integratorApprovalStatus,
  lighterErrorMessage,
  shortAddress,
  validateLighterOrder,
  type LighterAccountRef,
  type LighterAccountSnapshot,
  type LighterApprovedIntegrator,
  type LighterApproveIntegratorRequest,
  type LighterMarket,
  type LighterSystemConfig,
} from '../lib/exchanges/lighter'
import {
  connectWalletConnect,
  isWalletConnectConfigured,
  restoreWalletConnectSession,
  walletConnectErrorMessage,
  type WalletConnectStatus,
} from '../lib/exchanges/walletConnect'

interface LighterBuilderSheetProps {
  open: boolean
  onClose: () => void
  /** 다른 시트(설정·지갑) 위에 열 때 더 높은 층. */
  layer?: number
}

const POPULAR_SYMBOLS = ['BTC', 'ETH', 'SOL']
const LEVERAGE_OPTIONS = [1, 2, 3, 5, 10, 20, 25, 50, 100]
const TIER_ORDER: LighterTier[] = ['standard', 'plus', 'advanced']

function fmtNumber(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '—'
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

function fmtUsd(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '—'
  return `$${fmtNumber(value, digits)}`
}

function fmtPriceInput(value: number, decimals: number): string {
  if (!Number.isFinite(value) || value <= 0) return ''
  return value.toFixed(Math.min(decimals, 8)).replace(/\.?0+$/, '')
}

function fmtDate(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  const date = new Date(ms)
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yyyy}.${mm}.${dd}`
}

function sortMarkets(markets: LighterMarket[]): LighterMarket[] {
  const rank = (symbol: string) => {
    const idx = POPULAR_SYMBOLS.indexOf(symbol)
    return idx === -1 ? POPULAR_SYMBOLS.length : idx
  }
  return [...markets].sort((a, b) => rank(a.symbol) - rank(b.symbol) || a.symbol.localeCompare(b.symbol))
}

export function LighterBuilderSheet({ open, onClose, layer = 80 }: LighterBuilderSheetProps) {
  const config = useMemo<LighterConfig>(() => resolveLighterConfig(), [])
  const endpoint = lighterEndpoint(config.network)

  const [markets, setMarkets] = useState<LighterMarket[]>([])
  const [marketsLoading, setMarketsLoading] = useState(false)
  const [marketsError, setMarketsError] = useState<string | null>(null)
  const [systemConfig, setSystemConfig] = useState<LighterSystemConfig | null>(null)
  const [systemError, setSystemError] = useState<string | null>(null)

  const [walletAddress, setWalletAddress] = useState<string | null>(null)
  const [walletError, setWalletError] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)
  // v0.16.2 — window.ethereum 없이 WalletConnect(Project ID 설정) / 딥링크 폴백을 고르는 기준.
  const [mobileHelp, setMobileHelp] = useState<{ message: string | null } | null>(null)
  const [walletEnv] = useState<{ injected: boolean; walletConnect: WalletConnectStatus }>(() => ({
    injected: getInjectedEvmProvider() !== null,
    walletConnect: isWalletConnectConfigured() ? 'configured' : 'unconfigured',
  }))
  const [accounts, setAccounts] = useState<LighterAccountRef[]>([])
  const [accountsLoading, setAccountsLoading] = useState(false)
  const [accountsError, setAccountsError] = useState<string | null>(null)
  const [accountIndex, setAccountIndex] = useState<number | null>(null)
  const [account, setAccount] = useState<LighterAccountSnapshot | null>(null)
  const [accountLoading, setAccountLoading] = useState(false)
  const [accountError, setAccountError] = useState<string | null>(null)

  const [tier, setTier] = useState<LighterTier | null>(null)
  const [tierName, setTierName] = useState('')
  const [tierToken, setTierToken] = useState('')
  const [tierLoading, setTierLoading] = useState(false)
  const [tierError, setTierError] = useState<string | null>(null)

  const [symbol, setSymbol] = useState('BTC')
  const [side, setSide] = useState<'long' | 'short'>('long')
  const [size, setSize] = useState('')
  const [price, setPrice] = useState('')
  const [leverage, setLeverage] = useState(5)
  const [referencePrice, setReferencePrice] = useState<number | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [termsChecked, setTermsChecked] = useState(false)
  const [approvalPreview, setApprovalPreview] = useState<LighterApproveIntegratorRequest | null>(null)

  const market = useMemo(() => markets.find((item) => item.symbol === symbol) ?? markets[0] ?? null, [markets, symbol])
  const gate = useMemo(
    () =>
      evaluateLighterGate(config, {
        systemMaxFeeValue: systemConfig ? systemConfig.maxIntegratorPerpsTakerFee : null,
        tier,
        signerConnected: false,
      }),
    [config, systemConfig, tier],
  )

  const loadNetwork = useCallback(async () => {
    setMarketsLoading(true)
    setMarketsError(null)
    setSystemError(null)
    const [marketsResult, systemResult] = await Promise.allSettled([
      fetchLighterPerpMarkets(config.network),
      fetchLighterSystemConfig(config.network),
    ])
    if (marketsResult.status === 'fulfilled') {
      const sorted = sortMarkets(marketsResult.value)
      setMarkets(sorted)
      setMarketsLoading(false)
    } else {
      setMarketsError(lighterErrorMessage(marketsResult.reason))
      setMarketsLoading(false)
    }
    if (systemResult.status === 'fulfilled') {
      setSystemConfig(systemResult.value)
    } else {
      setSystemError(lighterErrorMessage(systemResult.reason))
    }
  }, [config.network])

  useEffect(() => {
    if (!open) return
    void loadNetwork()
  }, [open, loadNetwork])

  // 마켓이 바뀌면 가격 입력을 마크가(없으면 최근 체결가)로 채운다.
  useEffect(() => {
    if (!market) return
    const base = market.markPrice > 0 ? market.markPrice : market.lastTradePrice
    setPrice(fmtPriceInput(base, market.priceDecimals))
    setConfirmOpen(false)
    setTermsChecked(false)
    setReferencePrice(base > 0 ? base : null)
    let cancelled = false
    void fetchLighterOrderBookTop(config.network, market.marketId)
      .then((top) => {
        if (cancelled) return
        const ref = side === 'long' ? top.bestAsk ?? top.bestBid ?? null : top.bestBid ?? top.bestAsk ?? null
        if (ref && ref > 0) setReferencePrice(ref)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
    // side 변경은 별도 이펙트에서 기준가만 다시 고른다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market?.marketId, market?.markPrice, market?.lastTradePrice, market?.priceDecimals, config.network])

  // 롱/숏 변경 시 기준가(최우선 호가) 방향을 맞춘다.
  useEffect(() => {
    if (!market) return
    let cancelled = false
    void fetchLighterOrderBookTop(config.network, market.marketId)
      .then((top) => {
        if (cancelled) return
        const ref = side === 'long' ? top.bestAsk ?? top.bestBid ?? null : top.bestBid ?? top.bestAsk ?? null
        if (ref && ref > 0) setReferencePrice(ref)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [side, market, config.network])

  const connectWallet = useCallback(async () => {
    setConnecting(true)
    setWalletError(null)
    setMobileHelp(null)
    try {
      // 1) window.ethereum(인앱 브라우저·확장 지갑) 우선 → 2) WalletConnect 모달(지연 로딩)
      //   → 3) 둘 다 없으면 모바일 안내 카드 + MetaMask/Phantom 딥링크.
      let provider = getInjectedEvmProvider()
      if (!provider) {
        if (walletEnv.walletConnect !== 'configured') {
          setMobileHelp({ message: null })
          return
        }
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
      const address = await connectEvmWallet(provider)
      if (!address) {
        setWalletError('지갑 주소를 받지 못했어요')
      } else {
        setWalletAddress(address)
        setAccounts([])
        setAccount(null)
        setAccountIndex(null)
        setTier(null)
        setTierName('')
        setApprovalPreview(null)
      }
    } catch (error) {
      setWalletError(error instanceof Error && /reject|denied/i.test(error.message) ? '지갑 연결을 취소했어요' : lighterErrorMessage(error))
    } finally {
      setConnecting(false)
    }
  }, [walletEnv.walletConnect])

  // v0.16.2 — 이전 WalletConnect 세션이 있으면 시트를 열 때 조용히 되살린다(모달 없이).
  useEffect(() => {
    if (!open) return
    if (walletEnv.injected || walletEnv.walletConnect !== 'configured') return
    void restoreWalletConnectSession().catch(() => undefined)
  }, [open, walletEnv])

  const loadAccounts = useCallback(
    async (address: string) => {
      setAccountsLoading(true)
      setAccountsError(null)
      try {
        const list = await fetchLighterAccountsByL1(config.network, address)
        setAccounts(list)
        if (list.length > 0) setAccountIndex((prev) => (prev && list.some((item) => item.index === prev) ? prev : list[0].index))
        else setAccountIndex(null)
      } catch (error) {
        setAccounts([])
        setAccountIndex(null)
        setAccountsError(lighterErrorMessage(error))
      } finally {
        setAccountsLoading(false)
      }
    },
    [config.network],
  )

  useEffect(() => {
    if (!open || !walletAddress) return
    void loadAccounts(walletAddress)
  }, [open, walletAddress, loadAccounts])

  useEffect(() => {
    if (!open || accountIndex === null) {
      setAccount(null)
      return
    }
    let cancelled = false
    setAccountLoading(true)
    setAccountError(null)
    fetchLighterAccount(config.network, accountIndex)
      .then((snapshot) => {
        if (cancelled) return
        setAccount(snapshot)
        if (!snapshot) setAccountError('Lighter 계정 정보를 찾지 못했어요')
      })
      .catch((error) => {
        if (cancelled) return
        setAccount(null)
        setAccountError(lighterErrorMessage(error))
      })
      .finally(() => {
        if (!cancelled) setAccountLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, accountIndex, config.network])

  const checkTier = useCallback(async () => {
    if (accountIndex === null) {
      setTierError('먼저 지갑을 연결해 Lighter 계정을 찾아 주세요')
      return
    }
    if (!tierToken.trim()) {
      setTierError('Lighter 읽기 전용 토큰을 입력해 주세요')
      return
    }
    setTierLoading(true)
    setTierError(null)
    try {
      const limits = await fetchLighterAccountLimits(config.network, accountIndex, tierToken)
      setTier(limits.tier)
      setTierName(limits.tierName || limits.tier || '')
    } catch (error) {
      setTierError(lighterErrorMessage(error))
    } finally {
      setTierLoading(false)
    }
  }, [accountIndex, tierToken, config.network])

  const validation = useMemo(() => {
    if (!market) return null
    return validateLighterOrder(
      { side, size, price, leverage },
      {
        config,
        gate,
        market,
        tier,
        approvedIntegrators: account?.approvedIntegrators ?? [],
        referencePrice,
        now: Date.now(),
      },
    )
    // Date.now() 는 30초마다 바뀌는 만료 판정용이라 렌더 시점마다 다시 계산해도 가볍다.
  }, [market, side, size, price, leverage, config, gate, tier, account, referencePrice])

  const previewFees = useMemo(() => {
    if (!validation?.notional) return null
    return estimateLighterOrderFees({
      notional: validation.notional,
      tier: tier ?? 'plus',
      builderFeeValue: config.builderFeeValue,
      orderKind: 'taker',
    })
  }, [validation, tier, config.builderFeeValue])

  const nowMs = Date.now()
  const expiryMs = approvalExpiryFromNow(nowMs, config.approvalDays || LIGHTER_APPROVAL_DAYS_DEFAULT)
  const approvalStatus = integratorApprovalStatus(
    account?.approvedIntegrators ?? [],
    config.integratorAccountIndex,
    config.builderFeeValue,
    nowMs,
  )

  const myApproval = useMemo<LighterApprovedIntegrator | null>(() => {
    if (config.integratorAccountIndex === null) return null
    return (account?.approvedIntegrators ?? []).find((item) => item.accountIndex === config.integratorAccountIndex) ?? null
  }, [account, config.integratorAccountIndex])

  const buildApprovalPreview = () => {
    if (!account || config.integratorAccountIndex === null || !gate.approvalAllowed) return
    try {
      const request = buildLighterApproveIntegratorRequest({
        integratorAccountIndex: config.integratorAccountIndex,
        maxPerpsTakerFee: config.builderFeeValue,
        maxPerpsMakerFee: config.builderFeeValue,
        maxSpotTakerFee: 0,
        maxSpotMakerFee: 0,
        approvalExpiry: expiryMs,
        accountIndex: account.index,
        apiKeyIndex: LIGHTER_APP_API_KEY_INDEX_MIN,
        nonce: 0,
        now: nowMs,
      })
      setApprovalPreview(request)
    } catch (error) {
      setApprovalPreview(null)
      setWalletError(lighterErrorMessage(error))
    }
  }

  const providerAvailable = walletEnv.injected || walletEnv.walletConnect === 'configured'
  const maxLeverage = validation?.maxLeverage ?? 10
  const leverageChoices = LEVERAGE_OPTIONS.filter((value) => value <= maxLeverage)
  const effectiveTier = tier ?? 'plus'
  const effectiveRates = LIGHTER_TIER_RATES[effectiveTier]

  const prerequisiteLockText = gate.prerequisiteLocks.map((lock) => lock.message)
  const approvalLockText = gate.locks.map((lock) => lock.message)

  return (
    <Sheet open={open} title="Lighter 빌더 연동" onClose={onClose} layer={layer} bodyClassName="lgb-body">
      <div className="lgb" data-lighter-sheet data-lighter-network={config.network}>
        {/* ① 상태 · 킬스위치 */}
        <section className="lgb-hero">
          <div className="lgb-hero-top">
            <span className="lgb-eyebrow">
              <Zap size={12} strokeWidth={2.2} aria-hidden="true" />
              LIGHTER PERP DEX · {endpoint.network.toUpperCase()}
            </span>
            <span className={gate.tradingEnabled ? 'lgb-state lgb-state--on' : 'lgb-state lgb-state--off'} data-lighter-killswitch>
              {gate.tradingEnabled ? '킬스위치 ON' : '킬스위치 OFF'}
            </span>
          </div>
          <h3 className="lgb-hero-title">
            빌더 수수료 <span className="num">{formatFeePercent(config.builderFeeValue)}</span>
          </h3>
          <p className="lgb-hero-sub">조건 0원 · 지갑 서명만 · 비수탁 · 자금은 Lighter 온체인에 그대로</p>

          <div className="lgb-chips">
            <span className="lgb-chip">네트워크 {endpoint.network.toUpperCase()}</span>
            <span className="lgb-chip">빌더 {config.integratorAccountIndex !== null ? `#${config.integratorAccountIndex}` : '미설정'}</span>
            <span className="lgb-chip">수수료 {config.builderFeeValue}/1e6</span>
            <span className="lgb-chip">Chain {endpoint.chainId}</span>
          </div>

          {!gate.orderAllowed ? (
            <div className="lgb-lockbox" data-lighter-lock>
              <div className="lgb-lockbox-head">
                <Lock size={13} strokeWidth={2.2} aria-hidden="true" />
                <b>안전 잠금 중 — 실주문 버튼이 잠겨 있어요</b>
              </div>
              <ul>
                {approvalLockText.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
              <p className="lgb-lockbox-note">
                {config.network === 'testnet'
                  ? '기본값은 테스트넷 · 조회/준비 모드예요. Lighter 테스트넷 systemConfig 한도는 mainnet 보다 낮습니다.'
                  : '킬스위치·빌더 계정 인덱스·수수료 한도가 모두 확인돼야 주문 버튼이 열려요.'}
              </p>
            </div>
          ) : null}

          {(marketsError || systemError) && markets.length === 0 ? (
            <div className="lgb-inline-error" data-lighter-net-error>
              <AlertTriangle size={13} strokeWidth={2} aria-hidden="true" />
              <span>{marketsError ?? systemError}</span>
              <button type="button" className="lgb-link-btn" onClick={() => void loadNetwork()}>
                다시 시도
              </button>
            </div>
          ) : null}
        </section>

        {/* ② 지갑 연결 */}
        <section className="lgb-card" data-lighter-wallet>
          <div className="lgb-card-head">
            <span className="lgb-card-icon" aria-hidden="true">
              <Wallet size={15} strokeWidth={2} />
            </span>
            <div>
              <b className="lgb-card-title">1. 지갑 연결</b>
              <p className="lgb-card-sub">EVM 지갑 주소(EIP-1193)로 Lighter 계정을 찾아요. 서명·자산 이체 없음.</p>
            </div>
          </div>

          {walletAddress ? (
            <div className="lgb-wallet-on">
              <div className="lgb-wallet-addr">
                <span className="lgb-dot" aria-hidden="true" />
                <span className="num">{shortAddress(walletAddress)}</span>
                <span className="lgb-badge lgb-badge--ok">연결됨</span>
              </div>
              {accountsLoading ? <p className="lgb-muted">Lighter 계정 조회 중…</p> : null}
              {accountsError ? <p className="lgb-inline-error">{accountsError}</p> : null}
              {!accountsLoading && !accountsError && accounts.length === 0 ? (
                <p className="lgb-muted" data-lighter-no-account>
                  이 지갑 주소로 만든 Lighter 계정이 아직 없어요. <b>{endpoint.label}</b>에서 입금하면 계정이 자동으로 만들어져요.
                </p>
              ) : null}
              {accounts.length > 0 ? (
                <div className="lgb-account-list" data-lighter-accounts>
                  {accounts.map((item) => (
                    <button
                      key={item.index}
                      type="button"
                      className={accountIndex === item.index ? 'lgb-account lgb-account--on' : 'lgb-account'}
                      onClick={() => setAccountIndex(item.index)}
                      data-lighter-account={item.index}
                    >
                      <span className="lgb-account-idx">#{item.index}</span>
                      <span className="lgb-account-bal num">{fmtUsd(item.collateral)}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {accountLoading ? <p className="lgb-muted">계정 상세 불러오는 중…</p> : null}
              {accountError ? <p className="lgb-inline-error">{accountError}</p> : null}
              {account ? (
                <div className="lgb-account-detail" data-lighter-account-detail>
                  <div className="lgb-kv">
                    <span>담보 (USDC)</span>
                    <b className="num">{fmtUsd(account.collateral)}</b>
                  </div>
                  <div className="lgb-kv">
                    <span>사용 가능</span>
                    <b className="num">{fmtUsd(account.availableBalance)}</b>
                  </div>
                  <div className="lgb-kv">
                    <span>열린 포지션</span>
                    <b className="num">{account.positions.length}개</b>
                  </div>
                  {account.positions.slice(0, 4).map((position) => (
                    <div className="lgb-pos" key={`${position.marketId}-${position.sign}`}>
                      <span className="lgb-pos-sym">
                        {position.symbol}
                        <em className={position.sign >= 0 ? 'up' : 'down'}>{position.sign >= 0 ? '롱' : '숏'}</em>
                      </span>
                      <span className="num">{fmtNumber(position.size, 4)}</span>
                      <span className="num">@ {fmtNumber(position.avgEntryPrice, 2)}</span>
                      <span className={position.unrealizedPnl >= 0 ? 'num up' : 'num down'}>
                        {position.unrealizedPnl >= 0 ? '+' : ''}
                        {fmtNumber(position.unrealizedPnl, 2)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="lgb-wallet-off">
              {providerAvailable ? (
                <>
                  <p className="lgb-muted">
                    {walletEnv.injected
                      ? '메타마스크 같은 EVM 지갑이 감지됐어요. 주소만 읽고 트랜잭션은 보내지 않아요.'
                      : 'WalletConnect로 지갑을 연결해요. 주소만 읽고 트랜잭션은 보내지 않아요.'}
                  </p>
                  <button
                    type="button"
                    className="lgb-btn lgb-btn--dark"
                    onClick={() => void connectWallet()}
                    disabled={connecting}
                    data-lighter-connect
                  >
                    {connecting ? '지갑 연결 중…' : '지갑 연결'}
                  </button>
                  {walletError ? <p className="lgb-inline-error">{walletError}</p> : null}
                  {mobileHelp ? (
                    <WalletConnectFallback
                      variant="sheet"
                      status={walletEnv.walletConnect}
                      message={mobileHelp.message}
                    />
                  ) : null}
                </>
              ) : (
                <>
                  <div data-lighter-no-wallet>
                    <WalletConnectFallback
                      variant="sheet"
                      status={walletEnv.walletConnect}
                      message={mobileHelp?.message ?? null}
                    />
                  </div>
                  {walletError ? <p className="lgb-inline-error">{walletError}</p> : null}
                </>
              )}
              <a
                className="lgb-link"
                href={endpoint.appUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-lighter-app-link
              >
                {endpoint.label} 앱 열기 <ExternalLink size={12} strokeWidth={2} aria-hidden="true" />
              </a>
            </div>
          )}
        </section>

        {/* ③ 계정 티어 · Plus 전환 */}
        <section className="lgb-card" data-lighter-tier>
          <div className="lgb-card-head">
            <span className="lgb-card-icon" aria-hidden="true">
              <ShieldCheck size={15} strokeWidth={2} />
            </span>
            <div>
              <b className="lgb-card-title">2. 계정 티어 · Plus 전환</b>
              <p className="lgb-card-sub">Standard 는 빌더 수수료를 붙일 수 없어요. Plus/Advanced 만 가능.</p>
            </div>
          </div>

          <div className="lgb-tier-status">
            {tier ? (
              <>
                <span className={tier === 'standard' ? 'lgb-badge lgb-badge--warn' : 'lgb-badge lgb-badge--ok'} data-lighter-tier-now={tier}>
                  {LIGHTER_TIER_RATES[tier].label}
                  {tierName && tierName !== tier ? ` · ${tierName}` : ''}
                </span>
                <span className="lgb-muted">
                  {tier === 'standard'
                    ? 'Standard 계정 — Plus 로 바꿔야 빌더 수수료 승인이 가능해요'
                    : '빌더 수수료를 붙일 수 있는 티어예요'}
                </span>
              </>
            ) : (
              <span className="lgb-badge" data-lighter-tier-now="unknown">
                티어 미확인
              </span>
            )}
          </div>

          <div className="lgb-tier-table" aria-label="Lighter Core 계정별 수수료">
            {TIER_ORDER.map((key) => {
              const rates = LIGHTER_TIER_RATES[key]
              return (
                <div key={key} className={key === effectiveTier ? 'lgb-tier-row lgb-tier-row--on' : 'lgb-tier-row'}>
                  <b>{rates.label}</b>
                  <span className="num">
                    메이커 {formatFeePercent(Math.round(rates.maker * 1_000_000))} · 테이커{' '}
                    {formatFeePercent(Math.round(rates.taker * 1_000_000))}
                  </span>
                </div>
              )
            })}
          </div>

          <div className="lgb-tier-total">
            <span>Plus + 빌더 합계 (테이커)</span>
            <b className="num">
              {formatFeePercent(Math.round(effectiveRates.taker * 1_000_000))} + {formatFeePercent(config.builderFeeValue)} ={' '}
              {formatFeePercent(Math.round(effectiveRates.taker * 1_000_000) + config.builderFeeValue)}
            </b>
          </div>

          <a
            className="lgb-btn lgb-btn--line"
            href={endpoint.appUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-lighter-plus-link
          >
            Lighter 앱에서 Plus 로 전환 <ArrowUpRight size={14} strokeWidth={2.2} aria-hidden="true" />
          </a>
          <p className="lgb-note">
            Lighter API 의 <code>changeAccountTier</code> 는 API 키 Auth Token(L2)이 필요해요. 그룬은 개인키를
            보관하지 않아 자동 전환하지 않아요 — Lighter 앱 포트폴리오에서 Plus 배지를 누르면 같은 전환이에요
            (업그레이드 즉시 · 다운그레이드만 24시간 1회 제한).
          </p>

          {account ? (
            <div className="lgb-tier-check">
              <label className="lgb-field-label" htmlFor="lgb-tier-token">
                <KeyRound size={12} strokeWidth={2} aria-hidden="true" /> 티어 조회용 읽기 전용 토큰 (선택 · 저장 안 함)
              </label>
              <div className="lgb-inline-form">
                <input
                  id="lgb-tier-token"
                  className="lgb-input"
                  type="password"
                  value={tierToken}
                  onChange={(event) => setTierToken(event.target.value)}
                  placeholder="Lighter read-only auth token"
                  autoComplete="off"
                  data-lighter-tier-token
                />
                <button
                  type="button"
                  className="lgb-btn lgb-btn--line lgb-btn--compact"
                  onClick={() => void checkTier()}
                  disabled={tierLoading}
                  data-lighter-tier-check
                >
                  {tierLoading ? '조회 중…' : '티어 확인'}
                </button>
              </div>
              {tierError ? <p className="lgb-inline-error">{tierError}</p> : null}
              <p className="lgb-note">
                공개 API 는 계정 티어를 노출하지 않아요(<code>accountLimits</code> 는 인증 필요). 읽기 전용 토큰은
                거래·출금 권한이 없고, 입력값은 메모리에서만 쓰고 저장하지 않아요.
              </p>
            </div>
          ) : null}
        </section>

        {/* ④ 빌더 수수료 승인 */}
        <section className="lgb-card" data-lighter-approval>
          <div className="lgb-card-head">
            <span className="lgb-card-icon" aria-hidden="true">
              <Zap size={15} strokeWidth={2} />
            </span>
            <div>
              <b className="lgb-card-title">3. 빌더 수수료 승인</b>
              <p className="lgb-card-sub">ApproveIntegrator · 언제든 취소 가능 · 계정당 최대 4곳</p>
            </div>
          </div>

          <div className="lgb-approval-big">
            <b className="num" data-lighter-fee-percent>
              {formatFeePercent(config.builderFeeValue)}
            </b>
            <span className="num">
              {config.builderFeeValue} / 1e6 · {config.builderFeeBps} bps
            </span>
          </div>

          <div className="lgb-kv">
            <span>적용</span>
            <b>테이커 체결분에만 (메이커 0%)</b>
          </div>
          <div className="lgb-kv">
            <span>승인 만료</span>
            <b className="num">
              {config.approvalDays || LIGHTER_APPROVAL_DAYS_DEFAULT}일 뒤 · {fmtDate(expiryMs)}
            </b>
          </div>
          <div className="lgb-kv">
            <span>승인 상한</span>
            <b className="num">
              테이커 {config.builderFeeValue} · 메이커 {config.builderFeeValue} (/1e6)
            </b>
          </div>
          <div className="lgb-kv">
            <span>승인 상태</span>
            <b data-lighter-approval-status={approvalStatus}>
              {approvalStatus === 'approved'
                ? `승인됨 · ${fmtDate(myApproval?.approvalExpiry ?? 0)} 만료`
                : approvalStatus === 'expired'
                  ? '만료됨 — 다시 승인 필요'
                  : approvalStatus === 'cap_too_low'
                    ? '승인 상한이 낮아요 — 다시 승인 필요'
                    : config.integratorAccountIndex === null
                      ? '빌더 계정 미설정으로 잠김'
                      : '미승인'}
            </b>
          </div>

          <button
            type="button"
            className="lgb-btn lgb-btn--dark"
            onClick={buildApprovalPreview}
            disabled={!gate.approvalAllowed || !account}
            data-lighter-approval-btn
          >
            {gate.approvalAllowed ? (account ? '승인 요청 미리보기' : '지갑 연결 후 승인 요청 확인') : '안전 잠금 중 — 승인 불가'}
          </button>
          {!gate.approvalAllowed ? (
            <p className="lgb-note lgb-note--lock" data-lighter-approval-lock>
              {prerequisiteLockText.join(' · ')}
            </p>
          ) : null}
          {approvalPreview ? (
            <div className="lgb-preview" data-lighter-approval-preview>
              <b>ApproveIntegrator 요청 (서명 전 · 전송 안 함)</b>
              <p className="lgb-muted">{approvalPreview.summary}</p>
              <pre>{JSON.stringify(approvalPreview.txInfo, null, 2)}</pre>
              <p className="lgb-note">
                txType {approvalPreview.txType} · L1 서명 {approvalPreview.requiresL1Signature ? '필요 (다른 L1 소유주 + 수수료 > 0)' : '불필요'}
                {' · '}L2 확인 필요. 취소는 수수료 0으로 다시 승인하면 L2 서명만으로 즉시 가능해요.
              </p>
            </div>
          ) : null}
        </section>

        {/* ⑤ 주문 3중 안전장치 */}
        <section className="lgb-card" data-lighter-order>
          <div className="lgb-card-head">
            <span className="lgb-card-icon" aria-hidden="true">
              <ShieldCheck size={15} strokeWidth={2} />
            </span>
            <div>
              <b className="lgb-card-title">4. 주문 3중 안전장치</b>
              <p className="lgb-card-sub">방향 · 수량 · 최악 가격 · 수수료 · 예상 청산가를 확인한 뒤에만 전송</p>
            </div>
          </div>

          {marketsLoading ? <p className="lgb-muted">Lighter 마켓 목록 불러오는 중…</p> : null}
          {markets.length > 0 ? (
            <>
              <div className="lgb-order-grid">
                <label className="lgb-field">
                  <span>종목 (Perp)</span>
                  <div className="lgb-select-wrap">
                    <select
                      className="lgb-select"
                      value={market?.symbol ?? symbol}
                      onChange={(event) => {
                        setSymbol(event.target.value)
                        setConfirmOpen(false)
                        setTermsChecked(false)
                      }}
                      data-lighter-market
                    >
                      {markets.map((item) => (
                        <option key={item.marketId} value={item.symbol}>
                          {item.symbol}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
                  </div>
                </label>
                <div className="lgb-field">
                  <span>방향</span>
                  <div className="lgb-side" role="group" aria-label="주문 방향">
                    <button
                      type="button"
                      className={side === 'long' ? 'lgb-side-btn lgb-side-btn--long is-on' : 'lgb-side-btn lgb-side-btn--long'}
                      onClick={() => setSide('long')}
                      aria-pressed={side === 'long'}
                      data-lighter-side="long"
                    >
                      롱
                    </button>
                    <button
                      type="button"
                      className={side === 'short' ? 'lgb-side-btn lgb-side-btn--short is-on' : 'lgb-side-btn lgb-side-btn--short'}
                      onClick={() => setSide('short')}
                      aria-pressed={side === 'short'}
                      data-lighter-side="short"
                    >
                      숏
                    </button>
                  </div>
                </div>
                <label className="lgb-field">
                  <span>수량 ({market?.symbol})</span>
                  <input
                    className="lgb-input num"
                    inputMode="decimal"
                    value={size}
                    onChange={(event) => {
                      setSize(event.target.value)
                      setConfirmOpen(false)
                      setTermsChecked(false)
                    }}
                    placeholder={market ? `최소 ${market.minBaseAmount}` : '0.001'}
                    data-lighter-size
                  />
                </label>
                <label className="lgb-field">
                  <span>최악 허용 가격 (USDC)</span>
                  <input
                    className="lgb-input num"
                    inputMode="decimal"
                    value={price}
                    onChange={(event) => {
                      setPrice(event.target.value)
                      setConfirmOpen(false)
                      setTermsChecked(false)
                    }}
                    data-lighter-price
                  />
                </label>
                <label className="lgb-field">
                  <span>레버리지</span>
                  <div className="lgb-select-wrap">
                    <select
                      className="lgb-select"
                      value={leverage}
                      onChange={(event) => {
                        setLeverage(Number(event.target.value))
                        setConfirmOpen(false)
                        setTermsChecked(false)
                      }}
                      data-lighter-leverage
                    >
                      {leverageChoices.map((value) => (
                        <option key={value} value={value}>
                          {value}x
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
                  </div>
                </label>
                <div className="lgb-field lgb-field--info">
                  <span>기준가 (슬리피지 {config.maxSlippageBps / 100}% 상한)</span>
                  <b className="num" data-lighter-ref-price>
                    {referencePrice && referencePrice > 0 ? fmtNumber(referencePrice, 2) : '—'}
                  </b>
                </div>
              </div>

              {market ? (
                <div className="lgb-order-meta">
                  <span>
                    최소 {market.minBaseAmount} {market.symbol} · 최소 {market.minQuoteAmount} USDC · 최대 {maxLeverage}x
                  </span>
                  <span className="num">
                    마크 {fmtNumber(market.markPrice, 2)} · 유지증거금 {(market.maintenanceMarginFraction / 100).toFixed(2)}%
                  </span>
                </div>
              ) : null}

              <div className="lgb-summary" data-lighter-summary>
                <div className="lgb-kv">
                  <span>주문 금액 (명목)</span>
                  <b className="num">{validation?.notional ? fmtUsd(validation.notional) : '—'}</b>
                </div>
                <div className="lgb-kv">
                  <span>필요 증거금</span>
                  <b className="num">{validation?.margin ? fmtUsd(validation.margin) : '—'}</b>
                </div>
                <div className="lgb-kv">
                  <span>Lighter 테이커 수수료 ({formatFeePercent(Math.round(effectiveRates.taker * 1_000_000))})</span>
                  <b className="num">{previewFees ? fmtUsd(previewFees.lighterFee, 4) : '—'}</b>
                </div>
                <div className="lgb-kv" data-lighter-builder-fee>
                  <span>빌더 수수료 ({formatFeePercent(config.builderFeeValue)})</span>
                  <b className="num">{previewFees ? fmtUsd(previewFees.builderFee, 4) : '—'}</b>
                </div>
                <div className="lgb-kv lgb-kv--total">
                  <span>예상 총 수수료 (테이커)</span>
                  <b className="num" data-lighter-total-fee>
                    {previewFees
                      ? `${fmtUsd(previewFees.totalFee, 4)} · ${(previewFees.totalFeeRate * 100).toFixed(3).replace(/\.?0+$/, '')}%`
                      : '—'}
                  </b>
                </div>
                <div className="lgb-kv">
                  <span>예상 청산가 (근사)</span>
                  <b className="num" data-lighter-liq>
                    {validation?.liquidationPrice ? fmtNumber(validation.liquidationPrice, 2) : '—'}
                  </b>
                </div>
              </div>
              {tier === null ? (
                <p className="lgb-note">계정 티어가 확인되지 않아 <b>Plus 기준</b>으로 수수료를 계산했어요.</p>
              ) : null}

              {validation && validation.issues.length > 0 ? (
                <ul className="lgb-issues" data-lighter-issues>
                  {validation.issues
                    .filter((issue) => issue.code !== 'SIGNER_NOT_CONNECTED')
                    .map((issue) => (
                      <li key={issue.code}>{issue.message}</li>
                    ))}
                </ul>
              ) : null}

              <button
                type="button"
                className="lgb-btn lgb-btn--dark"
                onClick={() => setConfirmOpen(true)}
                disabled={!validation || !validation.ok}
                data-lighter-order-review
              >
                {gate.orderAllowed && validation?.ok ? '주문 확인 시트 열기' : '안전 잠금 중 — 주문 확인 잠김'}
              </button>

              {confirmOpen && validation ? (
                <div className="lgb-confirm" data-lighter-confirm>
                  <div className="lgb-confirm-head">
                    <Lock size={13} strokeWidth={2.2} aria-hidden="true" />
                    <b>2차 확인 — 이 내용으로 주문하시겠어요?</b>
                  </div>
                  <div className="lgb-confirm-body">
                    <div>
                      <span>방향</span>
                      <b className={side === 'long' ? 'up' : 'down'}>{side === 'long' ? '롱 (매수)' : '숏 (매도)'}</b>
                    </div>
                    <div>
                      <span>종목 · 수량</span>
                      <b className="num">
                        {market?.symbol} {size}
                      </b>
                    </div>
                    <div>
                      <span>최악 가격</span>
                      <b className="num">{price} USDC</b>
                    </div>
                    <div>
                      <span>레버리지</span>
                      <b className="num">{leverage}x</b>
                    </div>
                    <div>
                      <span>예상 총 수수료</span>
                      <b className="num">{previewFees ? fmtUsd(previewFees.totalFee, 4) : '—'}</b>
                    </div>
                    <div>
                      <span>예상 청산가</span>
                      <b className="num">{validation.liquidationPrice ? fmtNumber(validation.liquidationPrice, 2) : '—'}</b>
                    </div>
                  </div>
                  <label className="lgb-check">
                    <input
                      type="checkbox"
                      checked={termsChecked}
                      onChange={(event) => setTermsChecked(event.target.checked)}
                      data-lighter-terms-check
                    />
                    <span>비수탁·손실 책임·빌더 수수료 {formatFeePercent(config.builderFeeValue)}를 확인했어요</span>
                  </label>
                  <button
                    type="button"
                    className="lgb-btn lgb-btn--submit"
                    disabled={!gate.orderAllowed || !termsChecked}
                    data-lighter-submit
                  >
                    {gate.orderAllowed ? '주문 전송' : '전송 잠김 — 서명 엔진 미연결 · 안전 조건 미충족'}
                  </button>
                  {!gate.orderAllowed ? (
                    <p className="lgb-note lgb-note--lock" data-lighter-submit-lock>
                      {approvalLockText.join(' · ')}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
        </section>

        {/* ⑥ 비수탁 약관 */}
        <section className="lgb-terms" data-lighter-terms>
          <b>비수탁 고지</b>
          <p>
            Groon 은 Lighter 주문의 인터페이스만 제공하며 자산을 보관·이체하지 않아요. 모든 주문은 이용자 지갑과
            Lighter 계정 권한으로 제출되고, 손실·슬리피지·청산 책임은 이용자 본인에게 있어요. 빌더 수수료{' '}
            <b className="num">{formatFeePercent(config.builderFeeValue)}</b> 는 테이커 체결 시에만 Lighter 규칙대로
            자동 청구되며 언제든 취소(수수료 0 재승인)할 수 있어요.
          </p>
          <div className="lgb-terms-foot">
            <span className="num">Chain {endpoint.chainId}</span>
            <span>{endpoint.restBase.replace('https://', '')}</span>
            <a href={endpoint.appUrl} target="_blank" rel="noopener noreferrer">
              {endpoint.label} <ExternalLink size={11} strokeWidth={2} aria-hidden="true" />
            </a>
          </div>
        </section>
      </div>
    </Sheet>
  )
}
