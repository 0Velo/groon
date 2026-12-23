import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FlaskConical, Link2, RefreshCw, RotateCcw, ShieldCheck, X } from 'lucide-react'
import { Sheet } from './Sheet'
import { Segmented } from './Segmented'
import { CoinPicker } from './CoinPicker'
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
  const { prices, ensureTicker } = useMarket()
  const demo = useDemoTrading(prices)
  const [mode, setMode] = useState<DemoMode>('local')
  const [instId, setInstId] = useState(initialInstId)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [leverage, setLeverage] = useState(10)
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
    setMarginInput('500')
    setBusy(false)
  }, [open, initialInstId])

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
      pushToast(`강제청산 · ${baseOf(trade.instId)} ${trade.side === 'long' ? '롱' : '숏'} ${trade.leverage}x · ${signedUsdt(trade.pnl)}`, 'error')
    }
  }, [open, prices])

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
    pushToast('블로핀 데모 API를 연결했어요', 'success')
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
    pushToast('블로핀 데모 API 연결을 해제했습니다')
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
    const sideKo = side === 'long' ? '롱' : '숏'
    if (mode === 'local') {
      const result = demo.open({ instId, side, leverage, margin: marginNumber, price })
      if (result.error || !result.position) {
        pushToast(demoErrorMessage(result.error ?? 'bad_price'), 'error')
        return
      }
      pushToast(`${baseOf(instId)} ${sideKo} ${leverage}x · ${fmtUsdt(marginNumber)} USDT 진입`, 'success')
      return
    }
    // BloFin 데모 계정 — 서버가 실제 데모 API 로 시장가 주문
    if (!connection?.connected) {
      pushToast('먼저 블로핀 데모 API를 연결해 주세요', 'error')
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
    pushToast(`블로핀 데모 ${sideKo} 주문 · ${result.order.contracts}계약`, 'success')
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
    pushToast(`청산 완료 · ${signedUsdt(closed.pnl)} (${closed.roiPct > 0 ? '+' : ''}${closed.roiPct.toFixed(2)}%)`, closed.pnl >= 0 ? 'success' : 'info')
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
    pushToast(`${baseOf(position.instId)} 포지션을 청산했어요`, 'success')
    await refreshDemoAccount()
  }

  const resetLocal = () => {
    demo.reset()
    pushToast(`데모 지갑을 ${fmtUsdt(DEMO_START_BALANCE, 0)} USDT 로 초기화했어요`)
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
      <Sheet open={open} title="데모 트레이딩 연습장" onClose={onClose} layer={layer} bodyClassName="demo-sheet-body">
        <div className="demo-sheet" data-demo-sheet>
          <Segmented<DemoMode>
            label="데모 트레이딩 모드"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'local', label: '가상 연습장' },
              { value: 'blofin', label: 'BloFin 데모 계정' },
            ]}
          />

          {mode === 'local' ? (
            <>
              <section className="demo-hero" data-demo-hero>
                <header className="demo-hero-head">
                  <span className="demo-hero-kicker">
                    <FlaskConical size={12} strokeWidth={2.3} aria-hidden="true" />
                    가상 데모 지갑 · 실제 돈 0원
                  </span>
                  <button type="button" className="demo-reset" data-demo-reset onClick={resetLocal}>
                    <RotateCcw size={11} strokeWidth={2.4} aria-hidden="true" />
                    초기화
                  </button>
                </header>
                <div className="demo-hero-total">
                  <span>총 자산</span>
                  <b className="num" data-demo-equity>
                    {fmtUsdt(demo.equity)} <small>USDT</small>
                  </b>
                </div>
                <div className="demo-hero-stats">
                  <div>
                    <span>가용 잔고</span>
                    <b className="num" data-demo-balance>{fmtUsdt(demo.account.balance)}</b>
                  </div>
                  <div>
                    <span>미실현 손익</span>
                    <b className={cn('num', demo.openPnl > 0 ? 'up' : demo.openPnl < 0 ? 'down' : '')} data-demo-open-pnl>
                      {signedUsdt(demo.openPnl)}
                    </b>
                  </div>
                  <div>
                    <span>청산 승률</span>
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
                    {meta.nameKo ? <span>{meta.nameKo}</span> : null}
                  </span>
                  <span className="demo-symbol-price num">
                    {price !== undefined ? fmtPrice(price, precision) : '—'}
                    {ticker ? <em className={cn(priceTone)}> {fmtPct(ticker.changePct)}</em> : null}
                  </span>
                </button>
                <div className="demo-quick-syms" role="group" aria-label="빠른 종목">
                  {BASE_SYMBOLS.map((s) => (
                    <button
                      key={s.instId}
                      type="button"
                      className={cn('demo-quick-sym', s.instId === instId && 'is-active')}
                      data-demo-quick={s.base}
                      onClick={() => setInstId(s.instId)}
                    >
                      {s.nameKo ?? s.base}
                    </button>
                  ))}
                </div>
              </div>

              {/* 주문 폼 */}
              <section className="demo-order" data-demo-order>
                <div className="demo-field-head">
                  <span>레버리지</span>
                  <b className="num">{leverage}x</b>
                </div>
                <div className="demo-lev-row" role="group" aria-label="레버리지 선택">
                  {DEMO_LEVERAGES.map((lev) => (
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
                  <span>증거금 (USDT)</span>
                  <span className="demo-field-hint num">최소 {DEMO_MIN_MARGIN} · 최대 {fmtUsdt(demo.account.balance, 0)}</span>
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
                    aria-label="데모 증거금 USDT"
                    onChange={(event) => setMarginInput(event.target.value)}
                  />
                  <div className="demo-pct-row" role="group" aria-label="증거금 비율">
                    {[10, 25, 50, 100].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        className="demo-pct"
                        data-demo-pct={pct}
                        onClick={() => setMarginPercent(pct)}
                      >
                        {pct === 100 ? '최대' : `${pct}%`}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="demo-notional num">
                  주문 금액 <b>{fmtUsdt(notional)} USDT</b>
                  {qty !== null ? <> · 수량 <b>{qty.toLocaleString('en-US', { maximumFractionDigits: 5 })} {baseOf(instId)}</b></> : null}
                </p>
              </section>

              {initialSide ? (
                <p className="demo-suggest-note" data-demo-suggest-note>
                  {initialSide === 'long' ? '오를 것 같다고 골랐어요' : '내릴 것 같다고 골랐어요'} · 금액을 확인하고 아래{' '}
                  {initialSide === 'long' ? '롱' : '숏'} 버튼을 누르세요
                </p>
              ) : null}
              <div className="demo-action-row">
                <button
                  type="button"
                  className={cn('demo-side-btn is-long', initialSide === 'long' && 'is-suggested')}
                  data-demo-long
                  data-suggested={initialSide === 'long' ? 'true' : undefined}
                  disabled={!price}
                  onClick={() => void submitOrder('long')}
                >
                  <span>롱</span>
                  <em>{price ? `진입 ${fmtPrice(price, precision)}` : '시세 대기'}</em>
                </button>
                <button
                  type="button"
                  className={cn('demo-side-btn is-short', initialSide === 'short' && 'is-suggested')}
                  data-demo-short
                  data-suggested={initialSide === 'short' ? 'true' : undefined}
                  disabled={!price}
                  onClick={() => void submitOrder('short')}
                >
                  <span>숏</span>
                  <em>{price ? `진입 ${fmtPrice(price, precision)}` : '시세 대기'}</em>
                </button>
              </div>

              {/* 열린 포지션 */}
              <div className="demo-sec-head">
                <h3>열린 포지션</h3>
                <span className="num">{demo.positions.length}</span>
              </div>
              {demo.positions.length === 0 ? (
                <p className="demo-empty" data-demo-pos-empty>아직 열린 연습 포지션이 없어요 · 위에서 롱/숏을 눌러 바로 시작</p>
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
                    <h3>최근 청산</h3>
                    <span className="num">{demo.account.history.length}건</span>
                  </div>
                  <ul className="demo-hist-list">
                    {demo.account.history.slice(0, 5).map((trade) => (
                      <li key={`${trade.id}-${trade.closedAt}`} className="demo-hist-row">
                        <span className="demo-hist-main">
                          <b>{baseOf(trade.instId)}</b>
                          <span className={cn('bfb-side', trade.side)}>{trade.side === 'long' ? '롱' : '숏'}</span>
                          <span className="num">{trade.leverage}x</span>
                          <span className="demo-hist-reason">{demoCloseReasonLabel(trade.reason)}</span>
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
                가상 {fmtUsdt(DEMO_START_BALANCE, 0)} USDT 로 OKX 실시간 시세 기준 연습합니다 · 실제 돈·포인트와 무관하며 이 기기에만 저장돼요.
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
                  <b>디스코드 로그인이 필요해요</b>
                  <span>로그인 후 블로핀 데모 트레이딩 API 키를 연결하면 실제 BloFin 데모 계좌로 주문을 연습할 수 있어요.</span>
                  <button type="button" className="primary-btn" data-demo-login onClick={() => onRequireLogin?.()}>
                    디스코드로 로그인
                  </button>
                </div>
              ) : !connectionChecked || (syncing && !connection) ? (
                <p className="demo-empty">블로핀 데모 API 연결 상태를 확인하는 중…</p>
              ) : !connection?.connected ? (
                <div className="demo-connect" data-demo-connect>
                  <div className="demo-connect-head">
                    <b>블로핀 데모 API 연결</b>
                    <span>블로핀 데모 트레이딩 페이지에서 발급한 API Key · Secret · Passphrase 를 입력하세요. 키는 암호화되어 서버에만 보관됩니다.</span>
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
                    {connecting ? '확인 중…' : '블로핀 데모 API 연결'}
                  </button>
                  <p className="demo-note">데모 트레이딩 전용 키만 입력하세요 · 실제 계좌 키는 연결되지 않습니다.</p>
                </div>
              ) : (
                <>
                  <section className="demo-hero" data-demo-bf-hero>
                    <header className="demo-hero-head">
                      <span className="demo-hero-kicker">
                        <FlaskConical size={12} strokeWidth={2.3} aria-hidden="true" />
                        BloFin 데모 계정 · {connection.keyLabel ?? '연결됨'}
                      </span>
                      <button type="button" className="demo-reset" data-demo-bf-refresh onClick={() => void refreshDemoAccount()} disabled={syncing}>
                        <RefreshCw size={11} strokeWidth={2.4} className={syncing ? 'is-spin' : undefined} aria-hidden="true" />
                        {syncing ? '동기화 중' : '새로고침'}
                      </button>
                    </header>
                    <div className="demo-hero-total">
                      <span>데모 계정 자산{liveSnapshot?.live ? ' · 실시간' : ''}</span>
                      <b className="num" data-demo-bf-equity>
                        {liveSnapshot ? fmtUsdt(liveSnapshot.liveEquity) : '—'} <small>USDT</small>
                      </b>
                    </div>
                    <div className="demo-hero-stats">
                      <div>
                        <span>가용 잔고</span>
                        <b className="num" data-demo-bf-available>{liveSnapshot ? fmtUsdt(liveSnapshot.available) : '—'}</b>
                      </div>
                      <div>
                        <span>미실현 손익</span>
                        <b className={cn('num', (liveSnapshot?.liveUnrealizedPnl ?? 0) > 0 ? 'up' : (liveSnapshot?.liveUnrealizedPnl ?? 0) < 0 ? 'down' : '')}>
                          {liveSnapshot ? signedUsdt(liveSnapshot.liveUnrealizedPnl) : '—'}
                        </b>
                      </div>
                      <div>
                        <span>포지션</span>
                        <b className="num">{liveSnapshot?.positions.length ?? 0}</b>
                      </div>
                    </div>
                  </section>

                  {/* BloFin 데모 주문 */}
                  <section className="demo-order" data-demo-bf-order>
                    <div className="demo-field-head">
                      <span>종목</span>
                      <button type="button" className="demo-symbol-link" data-demo-symbol onClick={() => setPickerOpen(true)}>
                        {baseOf(instId)}{meta.nameKo ? ` · ${meta.nameKo}` : ''} · {price !== undefined ? fmtPrice(price, precision) : '—'}
                      </button>
                    </div>
                    <div className="demo-field-head">
                      <span>레버리지</span>
                      <b className="num">{leverage}x</b>
                    </div>
                    <div className="demo-lev-row" role="group" aria-label="레버리지 선택">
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
                      <span>증거금 (USDT)</span>
                      <span className="demo-field-hint">시장가 · 교차</span>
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
                        aria-label="블로핀 데모 증거금 USDT"
                        onChange={(event) => setMarginInput(event.target.value)}
                      />
                    </div>
                    <p className="demo-notional num">
                      명목가 <b>{fmtUsdt(notional)} USDT</b> · 주문 금액과 수량은 블로핀 데모 계약 단위로 자동 계산돼요
                    </p>
                  </section>

                  <div className="demo-action-row">
                    <button type="button" className="demo-side-btn is-long" data-demo-bf-long disabled={busy || !price} onClick={() => void submitOrder('long')}>
                      <span>롱</span>
                      <em>{busy ? '주문 중…' : price ? `진입 ${fmtPrice(price, precision)}` : '시세 대기'}</em>
                    </button>
                    <button type="button" className="demo-side-btn is-short" data-demo-bf-short disabled={busy || !price} onClick={() => void submitOrder('short')}>
                      <span>숏</span>
                      <em>{busy ? '주문 중…' : price ? `진입 ${fmtPrice(price, precision)}` : '시세 대기'}</em>
                    </button>
                  </div>

                  {snapshot ? (
                    <ul className="demo-pos-list" data-demo-bf-pos-list>
                      {liveSnapshot && liveSnapshot.positions.length === 0 ? (
                        <li className="demo-empty">블로핀 데모 계정에 열린 포지션이 없어요</li>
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
                    <p className="demo-empty">동기화를 누르면 블로핀 데모 계좌의 잔고·포지션을 불러옵니다</p>
                  )}

                  <button type="button" className="ghost-btn demo-disconnect" data-demo-disconnect onClick={() => void doDisconnect()} disabled={connecting}>
                    연결 해제
                  </button>
                  <p className="demo-note">
                    <ShieldCheck size={12} strokeWidth={2.1} aria-hidden="true" />
                    블로핀 데모 트레이딩(가상 자금) 계좌만 사용합니다 · 키는 AES-256-GCM 암호문으로 서버에만 저장돼요.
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
        <span className={cn('bfb-side', position.side)}>{position.side === 'long' ? '롱' : '숏'}</span>
        <span className="demo-pos-lev num">{position.leverage}x</span>
        <span className={cn('demo-pos-roi num', roiTone)}>{roi === null ? '—' : `${roi > 0 ? '+' : ''}${roi.toFixed(2)}%`}</span>
        <button type="button" className="demo-close-btn" data-demo-close onClick={onClose} disabled={!price}>
          <X size={12} strokeWidth={2.4} aria-hidden="true" />
          청산
        </button>
      </div>
      <div className="demo-pos-sub num">
        <span className={cn(roiTone)}>{signedUsdt(pnl)}</span>
        <span>진입 {fmtPrice(position.entry, precision)}</span>
        <span>청산가 {fmtPrice(liq, precision)}</span>
        <span>증거금 {fmtUsdt(position.margin)}</span>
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
  const roi = position.liveRoi ?? position.unrealizedPnlRatio
  const pnl = position.livePnl
  const roiTone = (roi ?? 0) > 0 ? 'up' : (roi ?? 0) < 0 ? 'down' : ''
  const pnlTone = pnl > 0 ? 'up' : pnl < 0 ? 'down' : ''
  return (
    <li className="demo-pos" data-demo-bf-position>
      <div className="demo-pos-top">
        <span className="demo-pos-inst">{position.instId}</span>
        <span className={cn('bfb-side', position.side)}>{position.side === 'long' ? '롱' : '숏'}</span>
        <span className="demo-pos-lev num">{position.leverage}x</span>
        <span className={cn('demo-pos-roi num', roiTone)}>{formatPnlPercent(roi)}</span>
        <button type="button" className="demo-close-btn" data-demo-bf-close onClick={onClose} disabled={busy}>
          <X size={12} strokeWidth={2.4} aria-hidden="true" />
          청산
        </button>
      </div>
      <div className="demo-pos-sub num">
        <span className={cn(pnlTone)}>{formatSignedUsdt(pnl)}</span>
        <span>진입 {position.entryPrice ?? '—'}</span>
        <span>청산가 {position.liquidationPrice ?? '—'}</span>
        <span>증거금 {position.margin ?? '—'}</span>
      </div>
    </li>
  )
}
