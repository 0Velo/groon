/**
 * Groon v0.14.0 — BloFin 데모 트레이딩 연습장 (가상 10,000 USDT).
 *
 * 실제 돈 0원으로 롱/숏 시장가 진입·레버리지·청산·강제청산·실시간 PnL 을 체험한다.
 * · 계좌는 이 기기의 localStorage 에만 저장한다(서버·포인트 지갑과 무관).
 * · 가격은 OKX 실시간 시세(useMarket) 를 그대로 쓴다 — 가짜 가격 없음.
 * · PnL   = margin × 방향 × (현재가 − 진입가) / 진입가 × 레버리지
 * · 청산가 = 롱: entry × (1 − 1/leverage) · 숏: entry × (1 + 1/leverage)
 *   (수수료·펀딩·유지증거금은 단순화를 위해 0 — 연습용 근사치)
 */
import type { Side } from './types'

export const DEMO_STORAGE_KEY = 'groon.demo.v1'
export const DEMO_START_BALANCE = 10_000
export const DEMO_MIN_MARGIN = 10
export const DEMO_LEVERAGES = [1, 2, 5, 10, 20, 50, 100] as const
export const DEMO_MAX_HISTORY = 30

export interface DemoPosition {
  id: string
  instId: string
  side: Side
  leverage: number
  /** 투입 증거금(USDT) — 진입 시 가용 잔고에서 차감된다. */
  margin: number
  /** 진입가 (OKX 실시간 시세). */
  entry: number
  /** 포지션 수량(기초자산) = margin × leverage / entry. */
  size: number
  openedAt: number
}

export type DemoCloseReason = 'manual' | 'tp' | 'sl' | 'liquidation'

export interface DemoClosedTrade {
  id: string
  instId: string
  side: Side
  leverage: number
  margin: number
  entry: number
  exit: number
  size: number
  pnl: number
  roiPct: number
  reason: DemoCloseReason
  openedAt: number
  closedAt: number
}

export interface DemoAccount {
  /** 가용 잔고(USDT) — 열린 포지션 증거금은 빠져 있다. */
  balance: number
  positions: DemoPosition[]
  history: DemoClosedTrade[]
  startedAt: number
}

export type DemoOrderError = 'bad_price' | 'bad_margin' | 'bad_leverage' | 'insufficient' | 'not_found'

function isSide(value: unknown): value is Side {
  return value === 'long' || value === 'short'
}

function numOf(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(n) ? n : NaN
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

export function emptyDemoAccount(now = Date.now()): DemoAccount {
  return { balance: DEMO_START_BALANCE, positions: [], history: [], startedAt: now }
}

function parsePosition(raw: unknown): DemoPosition | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const instId = typeof row.instId === 'string' ? row.instId.trim() : ''
  const entry = numOf(row.entry)
  const leverage = numOf(row.leverage)
  const margin = numOf(row.margin)
  const size = numOf(row.size)
  const openedAt = numOf(row.openedAt)
  if (!instId || !isSide(row.side) || !(entry > 0) || !(leverage >= 1) || !(margin > 0) || !(size > 0) || !(openedAt > 0)) {
    return null
  }
  return {
    id: typeof row.id === 'string' && row.id ? row.id : `demo-${openedAt.toString(36)}`,
    instId,
    side: row.side,
    leverage: Math.round(leverage),
    margin,
    entry,
    size,
    openedAt,
  }
}

function parseClosed(raw: unknown): DemoClosedTrade | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const instId = typeof row.instId === 'string' ? row.instId.trim() : ''
  const entry = numOf(row.entry)
  const exit = numOf(row.exit)
  const margin = numOf(row.margin)
  const leverage = numOf(row.leverage)
  const pnl = numOf(row.pnl)
  const closedAt = numOf(row.closedAt)
  if (!instId || !isSide(row.side) || !(entry > 0) || !(exit > 0) || !(margin > 0) || !(leverage >= 1) || !(closedAt > 0)) {
    return null
  }
  const reason: DemoCloseReason =
    row.reason === 'tp' || row.reason === 'sl' || row.reason === 'liquidation' ? row.reason : 'manual'
  return {
    id: typeof row.id === 'string' && row.id ? row.id : `demo-${closedAt.toString(36)}`,
    instId,
    side: row.side,
    leverage: Math.round(leverage),
    margin,
    entry,
    exit,
    size: numOf(row.size) > 0 ? numOf(row.size) : (margin * leverage) / entry,
    pnl: Number.isFinite(pnl) ? pnl : 0,
    roiPct: Number.isFinite(numOf(row.roiPct)) ? numOf(row.roiPct) : 0,
    reason,
    openedAt: numOf(row.openedAt) > 0 ? numOf(row.openedAt) : closedAt,
    closedAt,
  }
}

export function readDemoAccount(storage: Pick<Storage, 'getItem'> | null = safeStorage()): DemoAccount {
  if (!storage) return emptyDemoAccount()
  try {
    const raw = storage.getItem(DEMO_STORAGE_KEY)
    if (!raw) return emptyDemoAccount()
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyDemoAccount()
    const balanceRaw = numOf(parsed.balance)
    const balance = Number.isFinite(balanceRaw) && balanceRaw >= 0 ? balanceRaw : DEMO_START_BALANCE
    const positions = Array.isArray(parsed.positions)
      ? parsed.positions.map(parsePosition).filter((p): p is DemoPosition => p !== null)
      : []
    const history = Array.isArray(parsed.history)
      ? parsed.history.map(parseClosed).filter((t): t is DemoClosedTrade => t !== null).slice(0, DEMO_MAX_HISTORY)
      : []
    const startedAt = numOf(parsed.startedAt) > 0 ? numOf(parsed.startedAt) : Date.now()
    return { balance, positions, history, startedAt }
  } catch {
    return emptyDemoAccount()
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function writeDemoAccount(
  account: DemoAccount,
  storage: Pick<Storage, 'setItem'> | null = safeStorage(),
): DemoAccount {
  const next: DemoAccount = {
    ...account,
    balance: round2(Math.max(0, account.balance)),
    history: account.history.slice(0, DEMO_MAX_HISTORY),
  }
  if (!storage) return next
  try {
    storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* 저장이 막힌 브라우저: 이번 화면에서만 유지 */
  }
  return next
}

/** 예상 청산가 — 롱은 entry×(1−1/lev), 숏은 entry×(1+1/lev). */
export function demoLiquidationPrice(entry: number, side: Side, leverage: number): number {
  if (!(entry > 0) || !(leverage >= 1)) return 0
  const ratio = 1 / leverage
  const price = side === 'long' ? entry * (1 - ratio) : entry * (1 + ratio)
  return price > 0 ? Number(price.toPrecision(10)) : 0
}

/** 실시간 평가 — 방향×가격변화×레버리지. pnl 은 증거금을 넘어 손실되지 않는다. */
export function demoPositionPnl(
  position: Pick<DemoPosition, 'side' | 'entry' | 'leverage' | 'margin'>,
  price: number | null | undefined,
): { roiPct: number | null; pnl: number; mark: number | null } {
  if (!price || !(price > 0) || !(position.entry > 0)) return { roiPct: null, pnl: 0, mark: null }
  const dir = position.side === 'long' ? 1 : -1
  const move = ((price - position.entry) / position.entry) * dir
  const leverage = position.leverage > 0 ? position.leverage : 1
  const roi = move * leverage
  const pnlRaw = position.margin * roi
  const pnl = Math.max(-position.margin, Number.isFinite(pnlRaw) ? pnlRaw : 0)
  return { roiPct: roi * 100, pnl: round2(pnl), mark: price }
}

export interface OpenDemoInput {
  instId: string
  side: Side
  leverage: number
  margin: number
  price: number
}
/** 별칭 — 훅·화면에서 쓰는 이름. */
export type DemoOpenInput = OpenDemoInput

export interface OpenDemoResult {
  account: DemoAccount
  position?: DemoPosition
  error?: DemoOrderError
}

/** 롱/숏 시장가 진입 — margin 을 가용 잔고에서 차감하고 포지션을 연다. */
export function openDemoPosition(account: DemoAccount, input: OpenDemoInput, now = Date.now()): OpenDemoResult {
  const instId = String(input.instId ?? '').trim().toUpperCase()
  if (!instId) return { account, error: 'bad_price' }
  if (!isSide(input.side)) return { account, error: 'bad_leverage' }
  const leverage = Math.round(Number(input.leverage))
  if (!Number.isFinite(leverage) || leverage < 1 || leverage > 100) return { account, error: 'bad_leverage' }
  const price = Number(input.price)
  if (!Number.isFinite(price) || price <= 0) return { account, error: 'bad_price' }
  const margin = round2(Number(input.margin))
  if (!Number.isFinite(margin) || margin < DEMO_MIN_MARGIN) return { account, error: 'bad_margin' }
  if (margin > account.balance + 1e-9) return { account, error: 'insufficient' }
  const position: DemoPosition = {
    id: `demo-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    instId,
    side: input.side,
    leverage,
    margin,
    entry: price,
    size: (margin * leverage) / price,
    openedAt: now,
  }
  const next: DemoAccount = {
    ...account,
    balance: round2(account.balance - margin),
    positions: [position, ...account.positions],
  }
  return { account: next, position }
}

export interface CloseDemoResult {
  account: DemoAccount
  closed?: DemoClosedTrade
}

/** 포지션 청산 — 그 순간 가격으로 손익을 확정하고 증거금+손익을 잔고로 돌려놓는다. */
export function closeDemoPosition(
  account: DemoAccount,
  positionId: string,
  price: number,
  reason: DemoCloseReason = 'manual',
  now = Date.now(),
): CloseDemoResult {
  const target = account.positions.find((p) => p.id === positionId)
  if (!target || !(price > 0)) return { account }
  const metrics = demoPositionPnl(target, price)
  const pnl = round2(metrics.pnl)
  const closed: DemoClosedTrade = {
    id: target.id,
    instId: target.instId,
    side: target.side,
    leverage: target.leverage,
    margin: target.margin,
    entry: target.entry,
    exit: price,
    size: target.size,
    pnl,
    roiPct: Math.round((metrics.roiPct ?? 0) * 100) / 100,
    reason,
    openedAt: target.openedAt,
    closedAt: now,
  }
  const next: DemoAccount = {
    ...account,
    balance: round2(Math.max(0, account.balance + target.margin + pnl)),
    positions: account.positions.filter((p) => p.id !== positionId),
    history: [closed, ...account.history].slice(0, DEMO_MAX_HISTORY),
  }
  return { account: next, closed }
}

export interface LiquidationResult {
  account: DemoAccount
  liquidated: DemoClosedTrade[]
}

/** 청산가 도달 포지션을 강제청산한다 — 손실은 증거금 전액(−margin). */
export function settleDemoLiquidations(
  account: DemoAccount,
  prices: Record<string, Pick<{ last: number }, 'last'> | undefined>,
  now = Date.now(),
): LiquidationResult {
  let next = account
  const liquidated: DemoClosedTrade[] = []
  for (const position of account.positions) {
    const price = prices[position.instId]?.last
    if (!price || !(price > 0)) continue
    const liq = demoLiquidationPrice(position.entry, position.side, position.leverage)
    if (!(liq > 0)) continue
    const hit = position.side === 'long' ? price <= liq : price >= liq
    if (!hit) continue
    const result = closeDemoPosition(next, position.id, liq, 'liquidation', now)
    if (result.closed) {
      next = result.account
      liquidated.push(result.closed)
    }
  }
  return { account: next, liquidated }
}

export function resetDemoAccount(now = Date.now()): DemoAccount {
  return emptyDemoAccount(now)
}

/** 열린 포지션 평가손익 합계 (USDT). */
export function demoOpenPnl(
  account: DemoAccount,
  prices: Record<string, Pick<{ last: number }, 'last'> | undefined>,
): number {
  let sum = 0
  for (const p of account.positions) {
    sum += demoPositionPnl(p, prices[p.instId]?.last).pnl
  }
  return round2(sum)
}

/** 총 자산 = 가용 잔고 + 열린 포지션 증거금 + 평가손익. */
export function demoEquity(
  account: DemoAccount,
  prices: Record<string, Pick<{ last: number }, 'last'> | undefined>,
): number {
  let open = 0
  for (const p of account.positions) open += p.margin + demoPositionPnl(p, prices[p.instId]?.last).pnl
  return round2(account.balance + open)
}

export interface DemoStats {
  trades: number
  wins: number
  winRate: number | null
  realizedPnl: number
  returnPct: number
}

/** 청산 기록 기준 통계. */
export function demoStats(account: DemoAccount): DemoStats {
  const trades = account.history.length
  const wins = account.history.filter((t) => t.pnl > 0).length
  const realizedPnl = round2(account.history.reduce((acc, t) => acc + t.pnl, 0))
  return {
    trades,
    wins,
    winRate: trades > 0 ? Math.round((wins / trades) * 100) : null,
    realizedPnl,
    returnPct: Math.round((realizedPnl / DEMO_START_BALANCE) * 10000) / 100,
  }
}

export function demoCloseReasonLabel(reason: DemoCloseReason, lang: 'ko' | 'en' = 'ko'): string {
  const table = lang === 'en'
    ? { liquidation: 'Liquidated', tp: 'Take profit', sl: 'Stop loss', close: 'Closed' }
    : { liquidation: '강제청산', tp: '익절', sl: '손절', close: '청산' }
  if (reason === 'liquidation') return table.liquidation
  if (reason === 'tp') return table.tp
  if (reason === 'sl') return table.sl
  return table.close
}

export function demoErrorMessage(error: DemoOrderError): string {
  switch (error) {
    case 'bad_price':
      return '실시간 시세를 아직 불러오지 못했어요 · 잠시 뒤 다시 시도해 주세요'
    case 'bad_margin':
      return `증거금은 최소 ${DEMO_MIN_MARGIN} USDT 이상이어야 해요`
    case 'bad_leverage':
      return '레버리지 범위를 확인해 주세요 (1~100x)'
    case 'insufficient':
      return '가용 데모 USDT가 부족해요'
    default:
      return '포지션을 찾지 못했어요'
  }
}
