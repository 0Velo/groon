import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FlaskConical, Link2, RefreshCw, RotateCcw, ShieldCheck, X } from 'lucide-react'
import { Sheet } from './Sheet'
import { Segmented } from './Segmented'
import { CoinPicker } from './CoinPicker'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { useMarket } from '../hooks/useMarket'
import { useDemoTrading } from '../hooks/useDemoTrading'
import { cn, fmtPct, fmtPrice, precisionFor } from '../lib/format'
import { pushToast } from '../lib/toast'
import {
  DEMO_LEVERAGES,
  DEMO_MIN_MARGIN,
  DEMO_START_BALANCE,
  demoCloseReasonLabel,
  demoErrorMessage,
  demoLiquidationPrice,
  demoPositionPnl,
  type DemoPosition,
} from '../lib/demoTrading'
import { BASE_SYMBOLS, baseOf, fallbackPrice, symbolMeta } from '../lib/symbols'
import {
  bloFinToGroonInstId,
  formatPnlPercent,
  formatSignedUsdt,
  groonToBloFinInstId,
  type BloFinSummaryPosition,
  type BloFinSyncSnapshot,
} from '../lib/exchanges/blofin'
import { applyLivePrices, type LivePosition } from '../lib/exchanges/livePnl'
import {
  bloFinDemoErrorMessage,
  closeBloFinDemoPosition,
  connectBloFinDemo,
  disconnectBloFinDemo,
  getBloFinDemoStatus,
  placeBloFinDemoOrder,
  syncBloFinDemo,
  type BloFinDemoConnection,
  type BloFinDemoSnapshot,
} from '../lib/exchanges/blofinDemoApi'
import { useI18n } from '../lib/i18n'
import { formatEasyPrice } from '../lib/easyChart'

interface DemoTradingSheetProps {
  open: boolean
  /** 차트에서 보고 있던 종목 — 시트가 열릴 때 기본 선택. */
  initialInstId: string
  /** v0.16.6 — 쉬운 모드에서 고른 방향(오를 것 같다=롱 / 내릴 것 같다=숏)을 강조한다. 자동 주문은 없다. */
  initialSide?: 'long' | 'short' | null
  onClose: () => void
  authed: boolean
  onRequireLogin?: () => void
  layer?: number
}

type DemoMode = 'local' | 'blofin'

function fmtUsdt(value: number, digits = 2): string {
  const n = Number.isFinite(value) ? value : 0
  const fixed = Math.abs(n).toFixed(digits)
  const [whole, frac] = fixed.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${n < 0 ? '-' : ''}${grouped}${frac ? `.${frac}` : ''}`
}

function signedUsdt(value: number, digits = 2): string {
  const n = Number.isFinite(value) ? value : 0
  return `${n > 0 ? '+' : ''}${fmtUsdt(n, digits)} USDT`
}

function timeLabel(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * Groon v0.14.0 — 블로핀 데모 트레이딩 연습장.
 *  ① 가상 연습장: API 키 없이 10,000 데모 USDT 로 롱/숏·레버리지·청산·실시간 PnL (기기 저장)
 *  ② BloFin 데모 계정: 블로핀 데모 트레이딩 API 키를 연결하면 실제 BloFin 데모 계좌의
 *     잔고·포지션·시장가 주문을 서버(blofin-demo Edge Function)가 대신 처리한다.
 */
export function DemoTradingSheet({
  open,
  initialInstId,
  initialSide = null,
  onClose,
  authed,
  onRequireLogin,
  layer = 72,
}: DemoTradingSheetProps) {
  const { t, lang } = useI18n()
  const { prices, ensureTicker } = useMarket()
  const demo = useDemoTrading(prices)
  const [mode, setMode] = useState<DemoMode>('local')
  const [instId, setInstId] = useState(initialInstId)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [leverage, setLeverage] = useState(10)
  const [side, setSide] = useState<'long' | 'short'>(initialSide ?? 'long')
  const [marginInput, setMarginInput] = useState('500')
  const [busy, setBusy] = useState(false)

  // BloFin 데모 계정 (선택형)
  const [connection, setConnection] = useState<BloFinDemoConnection | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [connectionChecked, setConnectionChecked] = useState(false)
  const [apiKey, setApiKey] = useState('')
  const [secretKey, setSecretKey] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [snapshot, setSnapshot] = useState<BloFinDemoSnapshot | null>(null)
  const [syncing, setSyncing] = useState(false)

  useEffect(() => {
    if (!open) return
    setInstId(initialInstId)
    setMode('local')
    setLeverage(10)
    setSide(initialSide ?? 'long')
    setMarginInput('500')
    setBusy(false)
  }, [open, initialInstId, initialSide])

  useEffect(() => {
    if (!open) return
    ensureTicker(instId)
  }, [open, instId, ensureTicker])

  // 열린 포지션 종목의 실시간 시세 구독
  const positionInsts = demo.positions.map((p) => p.instId).join(',')
  useEffect(() => {
    if (!open || !positionInsts) return
    for (const id of [...new Set(positionInsts.split(','))]) ensureTicker(id)
  }, [open, positionInsts, ensureTicker])

  // 청산가 도달 포지션 자동 강제청산 (실시간 시세 반영 시)
  const settleRef = useRef(demo.settle)
  settleRef.current = demo.settle
  useEffect(() => {
    if (!open) return
    const liquidated = settleRef.current(prices)
    for (const trade of liquidated) {
      pushToast(
        t('demo.toastLiquidated', {
          symbol: baseOf(trade.instId),
          side: trade.side === 'long' ? t('common.long') : t('common.short'),
          leverage: trade.leverage,
          pnl: signedUsdt(trade.pnl),
        }),
        'error',
      )
    }
  }, [open, prices, t])

  const ticker = prices[instId]
  const price = ticker?.last
  const precision = precisionFor(price ?? fallbackPrice(instId))
  const priceTone = !ticker ? 'flat' : ticker.changePct > 0 ? 'up' : ticker.changePct < 0 ? 'down' : 'flat'
  const meta = symbolMeta(instId)

  const marginNumber = Number(marginInput)
  const marginValid = Number.isFinite(marginNumber) && marginNumber >= DEMO_MIN_MARGIN
  const notional = marginValid ? marginNumber * leverage : 0
  const qty = notional > 0 && price ? notional / price : null

  /* ---------------- BloFin 데모 계정 액션 ---------------- */

  const refreshDemoAccount = useCallback(async () => {
    setSyncing(true)
    const result = await syncBloFinDemo()
    setSyncing(false)
    if (result.error || !result.snapshot) {
      pushToast(bloFinDemoErrorMessage(result.error ?? 'NETWORK'), 'error')
      return
    }
    setSnapshot(result.snapshot)
  }, [])

  const checkConnection = useCallback(async () => {
    setConnectionChecked(false)
    const result = await getBloFinDemoStatus()
    setConnectionChecked(true)
    if (result.error) {
      setConnection(result.error === 'GUEST' ? null : { connected: false, keyLabel: null, uid: null, updatedAt: null })
      return
    }
    setConnection(result.connection)
    if (result.connection?.connected) void refreshDemoAccount()
    else setSnapshot(null)
  }, [refreshDemoAccount])

  useEffect(() => {
    if (!open || mode !== 'blofin' || !authed) return
    void checkConnection()
  }, [open, mode, authed, checkConnection])

  // BloFin 데모 포지션 종목 실시간 구독 + OKX 시세 결합
  const demoPositionInsts = (snapshot?.positions ?? []).map((p) => bloFinToGroonInstId(p.instId)).join(',')
  useEffect(() => {
    if (!open || mode !== 'blofin' || !demoPositionInsts) return
    for (const id of [...new Set(demoPositionInsts.split(','))]) ensureTicker(id)
  }, [open, mode, demoPositionInsts, ensureTicker])

  const liveSnapshot = useMemo(() => {
    if (!snapshot) return null
    const base: BloFinSyncSnapshot = {
      totalEquity: snapshot.totalEquity,
      available: snapshot.available,
      unrealizedPnl: snapshot.unrealizedPnl,
      currency: snapshot.currency,
      positions: snapshot.positions,
      fills: [],
      syncedAt: snapshot.syncedAt,
    }
    return applyLivePrices(base, prices)
  }, [snapshot, prices])

  const doConnect = async () => {
    if (connecting) return
    setConnecting(true)
    const result = await connectBloFinDemo({ apiKey, secretKey, passphrase })
    setConnecting(false)
    if (result.error) {
      pushToast(bloFinDemoErrorMessage(result.error), 'error')
      return
    }
    setApiKey('')
    setSecretKey('')
    setPassphrase('')
    setConnection(result.connection ?? { connected: true, keyLabel: null, uid: null, updatedAt: null })
    pushToast(t('demo.toastConnected'), 'success')
    void refreshDemoAccount()
  }

  const doDisconnect = async () => {
    setConnecting(true)
    const result = await disconnectBloFinDemo()
    setConnecting(false)
    if (result.error) {
      pushToast(bloFinDemoErrorMessage(result.error), 'error')
      return
    }
    setConnection({ connected: false, keyLabel: null, uid: null, updatedAt: null })
    setSnapshot(null)
    pushToast(t('demo.toastDisconnected'))
  }

  const submitOrder = async (side: 'long' | 'short') => {
    if (busy) return
    if (!marginValid) {
      pushToast(demoErrorMessage('bad_margin'), 'error')
      return
    }
    if (!price || price <= 0) {
      pushToast(demoErrorMessage('bad_price'), 'error')
      return
    }
    const sideKo = side === 'long' ? t('common.long') : t('common.short')
    if (mode === 'local') {
      const result = demo.open({ instId, side, leverage, margin: marginNumber, price })
      if (result.error || !result.position) {
        pushToast(demoErrorMessage(result.error ?? 'bad_price'), 'error')
        return
      }
      pushToast(t('demo.toastEntered', { symbol: baseOf(instId), side: sideKo, leverage, margin: fmtUsdt(marginNumber) }), 'success')
      return
    }
    // BloFin 데모 계정 — 서버가 실제 데모 API 로 시장가 주문
    if (!connection?.connected) {
      pushToast(t('demo.toastNeedConnect'), 'error')
      return
    }
    setBusy(true)
    const result = await placeBloFinDemoOrder({
      instId: groonToBloFinInstId(instId),
      side,
      leverage,
      marginUsdt: marginNumber,
    })
    setBusy(false)
    if (result.error || !result.order) {
      pushToast(bloFinDemoErrorMessage(result.error ?? 'NETWORK'), 'error')
      return
    }
    pushToast(t('demo.toastBlofinOrder', { side: sideKo, contracts: result.order.contracts }), 'success')
    await refreshDemoAccount()
  }

  const closeLocal = (position: DemoPosition) => {
    const live = prices[position.instId]?.last
    if (!live) {
      pushToast(demoErrorMessage('bad_price'), 'error')
      return
    }
    const closed = demo.close(position.id, live)
    if (!closed) return
    pushToast(t('demo.toastClosed', { pnl: signedUsdt(closed.pnl), roi: `${closed.roiPct > 0 ? '+' : ''}${closed.roiPct.toFixed(2)}` }), closed.pnl >= 0 ? 'success' : 'info')
  }

  const closeBloFin = async (position: BloFinSummaryPosition) => {
    if (busy) return
    setBusy(true)
    const result = await closeBloFinDemoPosition(position.instId)
    setBusy(false)
    if (result.error) {
      pushToast(bloFinDemoErrorMessage(result.error), 'error')
      return
    }
    pushToast(t('demo.toastPositionClosed', { symbol: baseOf(position.instId) }), 'success')
    await refreshDemoAccount()
  }

  const resetLocal = () => {
    demo.reset()
    pushToast(t('demo.toastReset', { seed: fmtUsdt(DEMO_START_BALANCE, 0) }))
  }

  const setMarginPercent = (pct: number) => {
    if (pct >= 100) {
      setMarginInput(String(Math.floor(demo.account.balance)))
      return
    }
    setMarginInput(String(Math.max(DEMO_MIN_MARGIN, Math.floor((demo.account.balance * pct) / 100))))
  }

  return (
    <>
      <Sheet
        open={open}
        title={`${baseOf(instId)} ${t('demo.sheetTitle')}`}
        titleBadge={<span className="v170-badge-solid num">{t('v170.freeAmount')}</span>}
        onClose={onClose}
        layer={layer}
        bodyClassName="demo-sheet-body"
      >
        <div className="demo-sheet" data-demo-sheet>
          <Segmented<DemoMode>
            label={t('demo.modeAria')}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'local', label: t('demo.modeLocal') },
              { value: 'blofin', label: t('demo.modeBlofin') },
            ]}
          />

          {mode === 'local' ? (
            <>
              <section className="demo-hero" data-demo-hero>
                <header className="demo-hero-head">
                  <span className="demo-hero-kicker">
                    <FlaskConical size={12} strokeWidth={2.3} aria-hidden="true" />
                    {t('demo.walletCaption')}
                  </span>
                  <button type="button" className="demo-reset" data-demo-reset onClick={resetLocal}>
                    <RotateCcw size={11} strokeWidth={2.4} aria-hidden="true" />
                    {t('demo.reset')}
                  </button>
                </header>
                <div className="demo-hero-total">
                  <span>{t('demo.totalAssets')}</span>
                  <b className="num" data-demo-equity>
                    {fmtUsdt(demo.equity)} <small>USDT</small>
                  </b>
                </div>
                <div className="demo-hero-stats">
                  <div>
                    <span>{t('demo.available')}</span>
                    <b className="num" data-demo-balance>{fmtUsdt(demo.account.balance)}</b>
                  </div>
                  <div>
                    <span>{t('demo.unrealized')}</span>
                    <b className={cn('num', demo.openPnl > 0 ? 'up' : demo.openPnl < 0 ? 'down' : '')} data-demo-open-pnl>
                      {signedUsdt(demo.openPnl)}
                    </b>
                  </div>
                  <div>
                    <span>{t('demo.winRate')}</span>
                    <b className="num" data-demo-winrate>
                      {demo.stats.winRate === null ? '—' : `${demo.stats.winRate}%`}
                    </b>
                  </div>
                </div>
              </section>

              {/* 종목 선택 */}
              <div className="demo-symbol-row">
                <button
                  type="button"
                  className="demo-symbol-btn"
                  data-demo-symbol
                  onClick={() => setPickerOpen(true)}
                >
                  <span className="demo-symbol-main">
                    <b>{baseOf(instId)}</b>
                    {meta.nameKo && lang === 'ko' ? <span>{meta.nameKo}</span> : null}
                  </span>
                  <span className="demo-symbol-price num">
                    {price !== undefined ? fmtPrice(price, precision) : '—'}
                    {ticker ? <em className={cn(priceTone)}> {fmtPct(ticker.changePct)}</em> : null}
                  </span>
                </button>
                <div className="demo-quick-syms" role="group" aria-label={t('demo.quickSymbolsAria')}>
                  {BASE_SYMBOLS.map((s) => (
                    <button
                      key={s.instId}
                      type="button"
                      className={cn('demo-quick-sym', s.instId === instId && 'is-active')}
                      data-demo-quick={s.base}
                      onClick={() => setInstId(s.instId)}
                    >
                      {lang === 'ko' ? (s.nameKo ?? s.base) : s.base}
                    </button>
                  ))}
                </div>
              </div>

              {/* v0.17.0 — 초대형 현재가 + Long | Short 세그먼트 */}
              <div className="v170-demo-price-row">
                <b className="v170-demo-price num" data-demo-price>
                  {price !== undefined ? formatEasyPrice(price, precision) : '—'}
                </b>
                {ticker ? <span className={cn('v170-demo-change num', priceTone)}>{fmtPct(ticker.changePct)}</span> : null}
              </div>

              {/* 주문 폼 */}
              <section className="demo-order" data-demo-order>
                <div className="demo-field-head">
                  <span>{t('v170.leverage')}</span>
                  <b className="num">{leverage}x</b>
                </div>
                <div className="demo-lev-row" role="group" aria-label={t('demo.leverageAria')}>
                  {[5, 10, 20, 50].map((lev) => (
                    <button
                      key={lev}
                      type="button"
                      className={cn('demo-lev', leverage === lev && 'is-active')}
                      data-demo-lev={lev}
                      aria-pressed={leverage === lev}
                      onClick={() => setLeverage(lev)}
                    >
                      {lev}x
                    </button>
                  ))}
                </div>

                <div className="demo-field-head">
                  <span>{t('v170.margin')} (USDT)</span>
                  <span className="demo-field-hint num">{t('demo.marginHint', { min: DEMO_MIN_MARGIN, max: fmtUsdt(demo.account.balance, 0) })}</span>
                </div>
                <div className="demo-margin-row">
                  <input
                    className="demo-margin-input num"
                    data-demo-margin
                    type="number"
                    inputMode="decimal"
                    min={DEMO_MIN_MARGIN}
                    step={10}
                    value={marginInput}
                    aria-label={t('demo.marginAria')}
                    onChange={(event) => setMarginInput(event.target.value)}
                  />
                </div>
                <div className="demo-pct-row" role="group" aria-label={t('demo.marginPctAria')}>
                  {[25, 50, 100].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className="demo-pct"
                      data-demo-pct={pct}
                      onClick={() => setMarginPercent(pct)}
                    >
                      {pct === 100 ? t('demo.max') : `${pct}%`}
                    </button>
                  ))}
                </div>
                <p className="demo-notional num">
                  {t('demo.orderAmount')} <b>{fmtUsdt(notional)} USDT</b>
                  {qty !== null ? <> · {t('demo.qty')} <b>{qty.toLocaleString('en-US', { maximumFractionDigits: 5 })} {baseOf(instId)}</b></> : null}
                </p>
              </section>

              {initialSide ? (
                <p className="demo-suggest-note" data-demo-suggest-note>
                  {initialSide === 'long'
                    ? (lang === 'ko' ? '오를 것 같다고 골랐어요' : t('demo.suggestLong'))
                    : (lang === 'ko' ? '내릴 것 같다고 골랐어요' : t('demo.suggestShort'))}
                  {lang === 'ko'
                    ? ` · 금액을 확인하고 아래 ${initialSide === 'long' ? '롱' : '숏'} 버튼을 누르세요`
                    : t('demo.suggestTail', { side: initialSide === 'long' ? t('common.long') : t('common.short') })}
                </p>
              ) : null}
              {/* Long | Short 세그먼트 — 방향 선택 */}
              <div className="demo-action-row v170-demo-side-seg" role="group" aria-label={t('demo.modeAria')}>
                <button
                  type="button"
                  className={cn('demo-side-btn is-long', initialSide === 'long' && 'is-suggested')}
                  data-demo-long
                  data-suggested={initialSide === 'long' ? 'true' : undefined}
                  aria-pressed={side === 'long'}
                  onClick={() => setSide('long')}
                >
                  <span>Long</span>
                  <em>{price ? fmtPrice(price, precision) : ''}</em>
                </button>
                <button
                  type="button"
                  className={cn('demo-side-btn is-short', initialSide === 'short' && 'is-suggested')}
                  data-demo-short
                  data-suggested={initialSide === 'short' ? 'true' : undefined}
                  aria-pressed={side === 'short'}
                  onClick={() => setSide('short')}
                >
                  <span>Short</span>
                  <em>{price ? fmtPrice(price, precision) : ''}</em>
                </button>
              </div>

              <div className="v170-demo-summary">
                <div>
                  <span>{t('v170.estLiq')}</span>
                  <b className="num">
                    {price && price > 0 ? fmtPrice(demoLiquidationPrice(price, side, leverage), precision) : '—'}
                  </b>
                </div>
                <div>
                  <span>{t('v170.fee')}</span>
                  <b className="num">{t('v170.feeZero')}</b>
                </div>
              </div>
              <button
                type="button"
                className="v170-demo-submit"
                data-demo-submit
                disabled={!price}
                onClick={() => void submitOrder(side)}
              >
                {side === 'long' ? t('v170.longOrder') : t('v170.shortOrder')}
              </button>

              {/* 열린 포지션 */}
              <div className="demo-sec-head">
                <h3>{t('demo.openPositions')}</h3>
                <span className="num">{demo.positions.length}</span>
              </div>
              {demo.positions.length === 0 ? (
                <EmptyState
                  className="demo-empty"
                  size="compact"
                  icon={<FlaskConical size={19} strokeWidth={EMPTY_ICON_STROKE} />}
                  title={t('demo.emptyPositions')}
                  data-demo-pos-empty
                />
              ) : (
                <ul className="demo-pos-list" data-demo-pos-list>
                  {demo.positions.map((position) => (
                    <DemoLocalPositionRow
                      key={position.id}
                      position={position}
                      price={prices[position.instId]?.last}
                      onClose={() => closeLocal(position)}
                    />
                  ))}
                </ul>
              )}

              {/* 최근 청산 */}
              {demo.account.history.length > 0 ? (
                <div className="demo-history" data-demo-history>
                  <div className="demo-sec-head">
                    <h3>{t('demo.recentClosed')}</h3>
                    <span className="num">{t('demo.countUnit', { count: demo.account.history.length })}</span>
                  </div>
                  <ul className="demo-hist-list">
                    {demo.account.history.slice(0, 5).map((trade) => (
                      <li key={`${trade.id}-${trade.closedAt}`} className="demo-hist-row">
                        <span className="demo-hist-main">
                          <b>{baseOf(trade.instId)}</b>
                          <span className={cn('bfb-side', trade.side)}>{trade.side === 'long' ? t('common.long') : t('common.short')}</span>
                          <span className="num">{trade.leverage}x</span>
                          <span className="demo-hist-reason">{demoCloseReasonLabel(trade.reason, lang)}</span>
                        </span>
                        <span className="demo-hist-right num">
                          <b className={cn(trade.pnl > 0 ? 'up' : trade.pnl < 0 ? 'down' : '')}>{signedUsdt(trade.pnl)}</b>
                          <em>{trade.roiPct > 0 ? '+' : ''}{trade.roiPct.toFixed(2)}% · {timeLabel(trade.closedAt)}</em>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <p className="demo-note">
                <ShieldCheck size={12} strokeWidth={2.1} aria-hidden="true" />
                {t('demo.footnote', { seed: fmtUsdt(DEMO_START_BALANCE, 0) })}
              </p>
            </>
          ) : (
            /* ---------------- BloFin 데모 계정 (선택형) ---------------- */
            <div className="demo-bf" data-demo-bf>
              {!authed ? (
                <div className="demo-bf-empty">
                  <span className="demo-bf-icon" aria-hidden="true">
                    <Link2 size={20} strokeWidth={1.9} />
                  </span>
                  <b>{t('demo.loginNeeded')}</b>
                  <span>{t('demo.loginNeededBody')}</span>
                  <button type="button" className="primary-btn" data-demo-login onClick={() => onRequireLogin?.()}>
                    {t('demo.loginDiscord')}
                  </button>
                </div>
              ) : !connectionChecked || (syncing && !connection) ? (
                <p className="demo-empty">{t('demo.blofinChecking')}</p>
              ) : !connection?.connected ? (
                <div className="demo-connect" data-demo-connect>
                  <div className="demo-connect-head">
                    <b>{t('demo.blofinConnectTitle')}</b>
                    <span>{t('demo.blofinConnectBody')}</span>
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="demo-bf-key">API Key</label>
                    <input
                      id="demo-bf-key"
                      className="field-input"
                      autoComplete="off"
                      spellCheck={false}
                      value={apiKey}
                      onChange={(event) => setApiKey(event.target.value)}
                      placeholder="BloFin Demo API Key"
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="demo-bf-secret">Secret Key</label>
                    <input
                      id="demo-bf-secret"
                      className="field-input"
                      autoComplete="off"
                      spellCheck={false}
                      type="password"
                      value={secretKey}
                      onChange={(event) => setSecretKey(event.target.value)}
                      placeholder="Secret Key"
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="demo-bf-pass">Passphrase</label>
                    <input
                      id="demo-bf-pass"
                      className="field-input"
                      autoComplete="off"
                      spellCheck={false}
                      type="password"
                      value={passphrase}
                      onChange={(event) => setPassphrase(event.target.value)}
                      placeholder="Passphrase"
                    />
                  </div>
                  <button
                    type="button"
                    className="primary-btn demo-connect-btn"
                    data-demo-connect-submit
                    disabled={connecting || apiKey.trim().length < 8 || secretKey.trim().length < 8 || !passphrase}
                    onClick={() => void doConnect()}
                  >
                    {connecting ? t('demo.checking') : t('demo.blofinConnectBtn')}
                  </button>
                  <p className="demo-note">{t('demo.blofinConnectNote')}</p>
                </div>
              ) : (
                <>
                  <section className="demo-hero" data-demo-bf-hero>
                    <header className="demo-hero-head">
                      <span className="demo-hero-kicker">
                        <FlaskConical size={12} strokeWidth={2.3} aria-hidden="true" />
                        {t('demo.blofinAccount', { label: connection.keyLabel ?? t('demo.linked') })}
                      </span>
                      <button type="button" className="demo-reset" data-demo-bf-refresh onClick={() => void refreshDemoAccount()} disabled={syncing}>
                        <RefreshCw size={11} strokeWidth={2.4} className={syncing ? 'is-spin' : undefined} aria-hidden="true" />
                        {syncing ? t('demo.syncing') : t('demo.refresh')}
                      </button>
                    </header>
                    <div className="demo-hero-total">
                      <span>{t('demo.demoAssets')}{liveSnapshot?.live ? t('wallet.liveSuffix') : ''}</span>
                      <b className="num" data-demo-bf-equity>
                        {liveSnapshot ? fmtUsdt(liveSnapshot.liveEquity) : '—'} <small>USDT</small>
                      </b>
                    </div>
                    <div className="demo-hero-stats">
                      <div>
                        <span>{t('demo.available')}</span>
                        <b className="num" data-demo-bf-available>{liveSnapshot ? fmtUsdt(liveSnapshot.available) : '—'}</b>
                      </div>
                      <div>
                        <span>{t('demo.unrealized')}</span>
                        <b className={cn('num', (liveSnapshot?.liveUnrealizedPnl ?? 0) > 0 ? 'up' : (liveSnapshot?.liveUnrealizedPnl ?? 0) < 0 ? 'down' : '')}>
                          {liveSnapshot ? signedUsdt(liveSnapshot.liveUnrealizedPnl) : '—'}
                        </b>
                      </div>
                      <div>
                        <span>{t('demo.positionsLabel')}</span>
                        <b className="num">{liveSnapshot?.positions.length ?? 0}</b>
                      </div>
                    </div>
                  </section>

                  {/* BloFin 데모 주문 */}
                  <section className="demo-order" data-demo-bf-order>
                    <div className="demo-field-head">
                      <span>{t('demo.symbolLabel')}</span>
                      <button type="button" className="demo-symbol-link" data-demo-symbol onClick={() => setPickerOpen(true)}>
                        {baseOf(instId)}{meta.nameKo && lang === 'ko' ? ` · ${meta.nameKo}` : ''} · {price !== undefined ? fmtPrice(price, precision) : '—'}
                      </button>
                    </div>
                    <div className="demo-field-head">
                      <span>{t('demo.leverage')}</span>
                      <b className="num">{leverage}x</b>
                    </div>
                    <div className="demo-lev-row" role="group" aria-label={t('demo.leverageAria')}>
                      {DEMO_LEVERAGES.map((lev) => (
                        <button
                          key={lev}
                          type="button"
                          className={cn('demo-lev', leverage === lev && 'is-active')}
                          data-demo-lev={lev}
                          onClick={() => setLeverage(lev)}
                        >
                          {lev}x
                        </button>
                      ))}
                    </div>
                    <div className="demo-field-head">
                      <span>{t('demo.margin')}</span>
                      <span className="demo-field-hint">{t('demo.marketCross')}</span>
                    </div>
                    <div className="demo-margin-row">
                      <input
                        className="demo-margin-input num"
                        data-demo-bf-margin
                        type="number"
                        inputMode="decimal"
                        min={1}
                        step={10}
                        value={marginInput}
                        aria-label={t('demo.blofinMarginAria')}
                        onChange={(event) => setMarginInput(event.target.value)}
                      />
                    </div>
                    <p className="demo-notional num">
                      {t('demo.notional', { value: fmtUsdt(notional) })}
                    </p>
                  </section>

                  <div className="demo-action-row">
                    <button type="button" className="demo-side-btn is-long" data-demo-bf-long disabled={busy || !price} onClick={() => void submitOrder('long')}>
                      <span>{t('common.long')}</span>
                      <em>{busy ? t('demo.ordering') : price ? t('demo.entryPrice', { price: fmtPrice(price, precision) }) : t('demo.priceWaiting')}</em>
                    </button>
                    <button type="button" className="demo-side-btn is-short" data-demo-bf-short disabled={busy || !price} onClick={() => void submitOrder('short')}>
                      <span>{t('common.short')}</span>
                      <em>{busy ? t('demo.ordering') : price ? t('demo.entryPrice', { price: fmtPrice(price, precision) }) : t('demo.priceWaiting')}</em>
                    </button>
                  </div>

                  {snapshot ? (
                    <ul className="demo-pos-list" data-demo-bf-pos-list>
                      {liveSnapshot && liveSnapshot.positions.length === 0 ? (
                        <li className="demo-empty">{t('demo.noBlofinPositions')}</li>
                      ) : null}
                      {liveSnapshot?.positions.map((position) => (
                        <DemoApiPositionRow
                          key={position.positionId || `${position.instId}-${position.side}`}
                          position={position}
                          busy={busy}
                          onClose={() => void closeBloFin(position)}
                        />
                      ))}
                    </ul>
                  ) : (
                    <p className="demo-empty">{t('demo.syncToLoad')}</p>
                  )}

                  <button type="button" className="ghost-btn demo-disconnect" data-demo-disconnect onClick={() => void doDisconnect()} disabled={connecting}>
                    {t('demo.disconnect')}
                  </button>
                  <p className="demo-note">
                    <ShieldCheck size={12} strokeWidth={2.1} aria-hidden="true" />
                    {t('demo.blofinFoot')}
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      </Sheet>
      <CoinPicker
        open={pickerOpen}
        selected={instId}
        layer={layer + 10}
        onClose={() => setPickerOpen(false)}
        onPick={(next) => setInstId(next)}
      />
    </>
  )
}

/* ---------------- 로컬 가상 포지션 한 줄 ---------------- */

function DemoLocalPositionRow({
  position,
  price,
  onClose,
}: {
  position: DemoPosition
  price: number | undefined
  onClose: () => void
}) {
  const { t } = useI18n()
  const metrics = demoPositionPnl(position, price)
  const liq = demoLiquidationPrice(position.entry, position.side, position.leverage)
  const roi = metrics.roiPct
  const pnl = metrics.pnl
  const precision = precisionFor(price ?? position.entry)
  const roiTone = (roi ?? 0) > 0 ? 'up' : (roi ?? 0) < 0 ? 'down' : ''
  return (
    <li className="demo-pos" data-demo-position>
      <div className="demo-pos-top">
        <span className="demo-pos-inst">{baseOf(position.instId)}</span>
        <span className={cn('bfb-side', position.side)}>{position.side === 'long' ? t('common.long') : t('common.short')}</span>
        <span className="demo-pos-lev num">{position.leverage}x</span>
        <span className={cn('demo-pos-roi num', roiTone)}>{roi === null ? '—' : `${roi > 0 ? '+' : ''}${roi.toFixed(2)}%`}</span>
        <button type="button" className="demo-close-btn" data-demo-close onClick={onClose} disabled={!price}>
          <X size={12} strokeWidth={2.4} aria-hidden="true" />
          {t('demo.closeBtn')}
        </button>
      </div>
      <div className="demo-pos-sub num">
        <span className={cn(roiTone)}>{signedUsdt(pnl)}</span>
        <span>{t('demo.entryShort', { value: fmtPrice(position.entry, precision) })}</span>
        <span>{t('demo.liqPrice', { value: fmtPrice(liq, precision) })}</span>
        <span>{t('demo.marginTag', { value: fmtUsdt(position.margin) })}</span>
      </div>
    </li>
  )
}

/* ---------------- BloFin 데모 계좌 포지션 한 줄 ---------------- */

function DemoApiPositionRow({
  position,
  busy,
  onClose,
}: {
  position: LivePosition
  busy: boolean
  onClose: () => void
}) {
  const { t } = useI18n()
  const roi = position.liveRoi ?? position.unrealizedPnlRatio
  const pnl = position.livePnl
  const roiTone = (roi ?? 0) > 0 ? 'up' : (roi ?? 0) < 0 ? 'down' : ''
  const pnlTone = pnl > 0 ? 'up' : pnl < 0 ? 'down' : ''
  return (
    <li className="demo-pos" data-demo-bf-position>
      <div className="demo-pos-top">
        <span className="demo-pos-inst">{position.instId}</span>
        <span className={cn('bfb-side', position.side)}>{position.side === 'long' ? t('common.long') : t('common.short')}</span>
        <span className="demo-pos-lev num">{position.leverage}x</span>
        <span className={cn('demo-pos-roi num', roiTone)}>{formatPnlPercent(roi)}</span>
        <button type="button" className="demo-close-btn" data-demo-bf-close onClick={onClose} disabled={busy}>
          <X size={12} strokeWidth={2.4} aria-hidden="true" />
          {t('demo.closeBtn')}
        </button>
      </div>
      <div className="demo-pos-sub num">
        <span className={cn(pnlTone)}>{formatSignedUsdt(pnl)}</span>
        <span>{t('demo.entryShort', { value: position.entryPrice ?? '—' })}</span>
        <span>{t('demo.liqPrice', { value: position.liquidationPrice ?? '—' })}</span>
        <span>{t('demo.marginTag', { value: position.margin ?? '—' })}</span>
      </div>
    </li>
  )
}
