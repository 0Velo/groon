/**
 * 채팅 `/` 슬래시 커맨드 — 입력 파싱 · 자동완성 제안 · 카드 문구 생성.
 *
 *   /시세 BTC          → 실시간 OKX 시세·등락률 미니카드
 *   /타점 BTC 롱 10x   → 현재 OKX 시세 기준으로 타점 카드 바로 게시 (누락 시 작성 시트 프리필)
 *   /예측              → 5분 예측 탭으로 이동
 *   /자랑              → 내 오늘 손익·적중률·연승 인증 카드
 */
import type { Side, Ticker } from './types'
import { SYMBOLS } from './symbols'
import { fmtPrice, precisionFor, roundTo } from './format'
import { defaultTpSl } from './signal'
import { fmtSignedPoints } from './predictions/format'

export type SlashCommandName = '시세' | '타점' | '예측' | '자랑'

export interface SlashCommandDef {
  name: SlashCommandName
  usage: string
  description: string
  /** 인자가 필요한 명령인가 — 아니면 이름만 입력해도 바로 실행된다. */
  takesArgs: boolean
}

export const SLASH_COMMANDS: SlashCommandDef[] = [
  { name: '시세', usage: '/시세 BTC', description: '실시간 OKX 시세·등락률 카드', takesArgs: true },
  { name: '타점', usage: '/타점 BTC 롱 10x', description: '현재 시세 기준 타점 바로 게시', takesArgs: true },
  { name: '예측', usage: '/예측', description: '5분 예측으로 바로 이동', takesArgs: false },
  { name: '자랑', usage: '/자랑', description: '오늘 손익·적중률·연승 인증 카드', takesArgs: false },
]

/** 자동완성에 보여 줄 인기 종목 — 이 밖의 종목도 직접 입력하면 받아 준다. */
export const COMMAND_SYMBOLS: string[] = SYMBOLS.map((symbol) => symbol.base)

export const DEFAULT_SIGNAL_LEVERAGE = 10
const LEVERAGE_SUGGESTIONS = ['5x', '10x', '20x', '50x'] as const

const SIDE_OPTIONS: { label: string; value: Side; alias: string; aliasEn: string }[] = [
  { label: '롱', value: 'long', alias: '롱', aliasEn: 'long' },
  { label: '숏', value: 'short', alias: '숏', aliasEn: 'short' },
]

/* ------------------------------------------------------------------ */
/* 파싱                                                                 */
/* ------------------------------------------------------------------ */

export type SlashParse =
  | { kind: 'none' }
  | { kind: 'partial' }
  | { kind: 'unknown'; name: string }
  | { kind: 'command'; command: SlashCommandName; args: string[] }

export function parseSlash(input: string): SlashParse {
  const text = input.trimStart()
  if (!text.startsWith('/')) return { kind: 'none' }
  const body = text.slice(1).trim()
  if (!body) return { kind: 'partial' }
  const parts = body.split(/\s+/).filter(Boolean)
  const head = parts[0]
  const def = SLASH_COMMANDS.find((command) => command.name === head)
  if (def) return { kind: 'command', command: def.name, args: parts.slice(1) }
  // 아직 이름을 치는 중인가 ('/ㅅ' 같은 IME 조합 조각 포함)
  if (!/\s/.test(body) && SLASH_COMMANDS.some((command) => command.name.startsWith(head))) return { kind: 'partial' }
  return { kind: 'unknown', name: head }
}

/** 'btc' · 'ETH' → 'BTC' · 'ETH'. 종목처럼 생기지 않았으면 null. */
export function normalizeSymbol(token: string): string | null {
  const clean = token.trim().replace(/[^a-zA-Z]/g, '').toUpperCase()
  if (clean.length < 2 || clean.length > 8) return null
  // 10X 같은 레버리지 표기는 종목이 아니다
  if (/^\d/.test(token.trim())) return null
  return clean
}

export function instIdOf(symbol: string): string {
  return `${symbol.toUpperCase()}-USDT-SWAP`
}

export function sideOfToken(token: string): Side | null {
  const value = token.trim().toLowerCase()
  if (value === '롱' || value === 'long' || value === 'l') return 'long'
  if (value === '숏' || value === 'short' || value === 's') return 'short'
  return null
}

/** '10x' · '20배' · '15' → 1~100 레버리지. 숫자가 아니면 null. */
export function leverageOfToken(token: string): number | null {
  const matched = /^(\d{1,3})\s*(x|배)?$/i.exec(token.trim())
  if (!matched) return null
  const n = Number(matched[1])
  if (!Number.isFinite(n) || n < 1) return null
  return Math.max(1, Math.min(100, Math.round(n)))
}

export interface PriceCommandPlan {
  symbol: string
  instId: string
}

export function resolvePriceCommand(args: string[]): PriceCommandPlan | null {
  const token = args.find((arg) => normalizeSymbol(arg) !== null)
  if (!token) return null
  const symbol = normalizeSymbol(token)
  if (!symbol) return null
  return { symbol, instId: instIdOf(symbol) }
}

export interface SignalCommandPlan {
  ok: boolean
  symbol?: string
  instId?: string
  side?: Side
  leverage?: number
  missing?: 'symbol' | 'side'
}

export function resolveSignalCommand(args: string[]): SignalCommandPlan {
  let symbol: string | null = null
  let side: Side | null = null
  let leverage: number | null = null
  for (const token of args) {
    const sideToken = sideOfToken(token)
    if (sideToken && !side) {
      side = sideToken
      continue
    }
    const lev = leverageOfToken(token)
    if (lev !== null) {
      leverage = lev
      continue
    }
    const sym = normalizeSymbol(token)
    if (sym && !symbol) symbol = sym
  }
  if (!symbol) return { ok: false, missing: 'symbol', side: side ?? undefined, leverage: leverage ?? undefined }
  if (!side) {
    return { ok: false, missing: 'side', symbol, instId: instIdOf(symbol), leverage: leverage ?? undefined }
  }
  return { ok: true, symbol, instId: instIdOf(symbol), side, leverage: leverage ?? DEFAULT_SIGNAL_LEVERAGE }
}

/** 이 입력이 지금 Enter 로 바로 실행할 수 있는 슬래시 명령인가. */
export function isRunnableSlash(input: string): boolean {
  const parsed = parseSlash(input)
  if (parsed.kind !== 'command') return false
  if (parsed.command === '시세') return resolvePriceCommand(parsed.args) !== null
  if (parsed.command === '타점') return resolveSignalCommand(parsed.args).ok
  return true
}

/* ------------------------------------------------------------------ */
/* 자동완성 제안                                                         */
/* ------------------------------------------------------------------ */

export interface SlashSuggestion {
  id: string
  label: string
  hint?: string
  /** 탭했을 때 입력창에 들어갈 전체 문장. */
  insert: string
}

function argSuggestions(name: SlashCommandName, settled: string[], prefix: string): SlashSuggestion[] {
  if (name === '시세') {
    if (settled.length > 0) return []
    const q = prefix.trim().toUpperCase()
    return COMMAND_SYMBOLS.filter((symbol) => !q || symbol.startsWith(q)).map((symbol) => ({
      id: `sym-${symbol}`,
      label: symbol,
      hint: `${symbol} 실시간 OKX 시세`,
      insert: `/시세 ${symbol}`,
    }))
  }
  if (name === '타점') {
    if (settled.length === 0) {
      const q = prefix.trim().toUpperCase()
      return COMMAND_SYMBOLS.filter((symbol) => !q || symbol.startsWith(q)).map((symbol) => ({
        id: `sym-${symbol}`,
        label: symbol,
        hint: '종목',
        insert: `/타점 ${symbol} `,
      }))
    }
    const symbol = normalizeSymbol(settled[0])
    if (!symbol) return []
    if (settled.length === 1) {
      const q = prefix.trim().toLowerCase()
      return SIDE_OPTIONS.filter(
        (opt) => !q || opt.label.startsWith(q) || opt.alias.startsWith(q) || opt.aliasEn.startsWith(q),
      ).map((opt) => ({
        id: `side-${opt.label}`,
        label: opt.label,
        hint: '방향',
        insert: `/타점 ${symbol} ${opt.label}`,
      }))
    }
    if (settled.length === 2) {
      const side = sideOfToken(settled[1])
      if (!side) return []
      const sideLabel = side === 'long' ? '롱' : '숏'
      const q = prefix.trim().toLowerCase()
      return LEVERAGE_SUGGESTIONS.filter((lev) => !q || lev.startsWith(q)).map((lev) => ({
        id: `lev-${lev}`,
        label: lev,
        hint: '레버리지 (기본 10x)',
        insert: `/타점 ${symbol} ${sideLabel} ${lev}`,
      }))
    }
    return []
  }
  return []
}

/**
 * 입력창 내용으로 지금 띄울 자동완성 목록.
 * 리스트가 비면 팝오버를 숨긴다 — 모든 인자가 찬 실행 가능한 명령도 빈 목록.
 */
export function suggestSlash(input: string): SlashSuggestion[] {
  return rawSuggestSlash(input).filter((item) => item.insert !== input)
}

function rawSuggestSlash(input: string): SlashSuggestion[] {
  if (!input.startsWith('/')) return []
  const body = input.slice(1)
  if (!body) {
    return SLASH_COMMANDS.map((command) => ({
      id: `cmd-${command.name}`,
      label: `/${command.name}`,
      hint: command.description,
      insert: command.takesArgs ? `/${command.name} ` : `/${command.name}`,
    }))
  }
  const firstSpace = body.search(/\s/)
  if (firstSpace === -1) {
    const typed = body
    const exact = SLASH_COMMANDS.find((command) => command.name === typed)
    if (exact) {
      if (!exact.takesArgs) return []
      return argSuggestions(exact.name, [], '')
    }
    return SLASH_COMMANDS.filter((command) => command.name.startsWith(typed)).map((command) => ({
      id: `cmd-${command.name}`,
      label: `/${command.name}`,
      hint: command.description,
      insert: command.takesArgs ? `/${command.name} ` : `/${command.name}`,
    }))
  }
  const name = body.slice(0, firstSpace) as SlashCommandName
  const def = SLASH_COMMANDS.find((command) => command.name === name)
  if (!def || !def.takesArgs) return []
  const tail = body.slice(firstSpace)
  const trailing = /\s$/.test(body)
  const tokens = tail.split(/\s+/).filter(Boolean)
  const settled = trailing ? tokens : tokens.slice(0, -1)
  const prefix = trailing ? '' : (tokens[tokens.length - 1] ?? '')
  // '/타점 BTC' 처럼 마지막 토큰이 이미 종목이면 종목 입력을 끝낸 것으로 보고 방향을 제안한다.
  if (
    !trailing &&
    settled.length === 0 &&
    tokens.length === 1 &&
    def.name === '타점' &&
    COMMAND_SYMBOLS.includes(prefix.trim().toUpperCase())
  ) {
    return argSuggestions(def.name, [prefix.trim().toUpperCase()], '')
  }
  return argSuggestions(def.name, settled, prefix)
}

/* ------------------------------------------------------------------ */
/* 카드 문구 · 파싱                                                      */
/* ------------------------------------------------------------------ */

export function fmtSignedPct(pct: number): string {
  if (!isFinite(pct)) return '0.00%'
  const sign = pct > 0 ? '+' : pct < 0 ? '-' : ''
  return `${sign}${Math.abs(pct).toFixed(2)}%`
}

/** `/시세 BTC` 카드 한 줄 — 다른 클라이언트에서도 그대로 읽히는 평문. */
export function buildPriceCard(symbol: string, ticker: Pick<Ticker, 'last' | 'changePct'>): string {
  const sym = symbol.trim().toUpperCase()
  const price = fmtPrice(ticker.last, precisionFor(ticker.last))
  return `시세 · ${sym} $${price} (${fmtSignedPct(ticker.changePct)})`
}

export interface PriceCard {
  symbol: string
  priceText: string
  changePct: number
}

const PRICE_CARD_RE = /^시세 · ([A-Z0-9]{2,12}) \$([0-9][0-9,.]*) \(([+-]\d+(?:\.\d+)?)%\)$/

export function parsePriceCard(text: string): PriceCard | null {
  const matched = PRICE_CARD_RE.exec(text.trim())
  if (!matched) return null
  const changePct = Number(matched[3])
  if (!Number.isFinite(changePct)) return null
  return { symbol: matched[1], priceText: matched[2], changePct }
}

export interface BragInput {
  todayNet: number
  hitRate: number | null
  streak: number
}

/** `/자랑` 인증 카드 한 줄 — 오늘 손익·적중률·연승. */
export function buildBragCard(input: BragInput): string {
  const parts = [`오늘 손익 ${fmtSignedPoints(input.todayNet)}`]
  if (input.hitRate !== null && Number.isFinite(input.hitRate)) parts.push(`적중률 ${Math.round(input.hitRate)}%`)
  parts.push(input.streak > 0 ? `${Math.round(input.streak)}연승` : '연승 0')
  return `자랑 · ${parts.join(' · ')}`
}

const BRAG_CARD_RE = /^자랑 · (.+)$/

export function parseBragCard(text: string): { body: string } | null {
  const matched = BRAG_CARD_RE.exec(text.trim())
  return matched ? { body: matched[1] } : null
}

export type ChatCard = ({ kind: 'price' } & PriceCard) | { kind: 'brag'; body: string }

/** 채팅 본문이 슬래시 커맨드로 만든 미니카드인지 — ChatRow 가 카드로 그린다. */
export function chatCardOf(text: string | null | undefined): ChatCard | null {
  if (!text) return null
  const price = parsePriceCard(text)
  if (price) return { kind: 'price', ...price }
  const brag = parseBragCard(text)
  if (brag) return { kind: 'brag', body: brag.body }
  return null
}

/* ------------------------------------------------------------------ */
/* 타점 초안 만들기                                                      */
/* ------------------------------------------------------------------ */

export interface QuickSignalDraft {
  instId: string
  side: Side
  entry: number
  tp: number
  sl: number
  leverage: number
  note: string
}

/** 현재가로 진입·기본 목표/손절(2.5% / 1%)을 계산한 타점 초안. 가격이 없으면 null. */
export function buildSignalDraft(
  plan: { instId: string; side: Side; leverage?: number },
  price: number,
): QuickSignalDraft | null {
  if (!(price > 0)) return null
  const precision = precisionFor(price)
  const entry = roundTo(price, precision)
  const { tp, sl } = defaultTpSl(entry, plan.side, precision)
  const leverage = Math.max(1, Math.min(100, Math.round(plan.leverage ?? DEFAULT_SIGNAL_LEVERAGE)))
  return { instId: plan.instId, side: plan.side, entry, tp, sl, leverage, note: '' }
}
