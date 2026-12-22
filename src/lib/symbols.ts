import type { TimeframeKey } from './types'

/**
 * v0.14.0 — 종목 자산군.
 *  · crypto  : OKX instCategory '1' (USDT 무기한 코인)
 *  · stock   : OKX instCategory '3' 중 개별 주식 (NVDA · TSLA · SKHYNIX …)
 *  · macro   : 원자재(OKX instCategory '4' — 금·은·유·가스 …) + 지수 추종 (US100 · QQQ · SPY · JP225 · KR200)
 * OKX 실제 응답으로 2026-12-22 확인된 live USDT 스왑만 넣는다(가짜 종목 금지).
 */
export type AssetClass = 'crypto' | 'stock' | 'macro'

export const ASSET_CLASS_LABEL: Record<AssetClass, string> = {
  crypto: '코인',
  stock: '주식',
  macro: '원자재·지수',
}

export interface SymbolMeta {
  instId: string
  /** 'BTC-USDT-SWAP' -> 'BTC' */
  base: string
  /** price used only when the live socket has not delivered yet (0 = unknown) */
  fallbackPrice: number
  /** 자산군 — 없으면 crypto */
  assetClass?: AssetClass
  /** 화면용 한글 이름 (금 · 은 · 나스닥100 · 엔비디아 …) */
  nameKo?: string
}

/** Popular quick chips + offline fallback. Full universe loads from OKX dynamically; this is NOT the limit. */
export const SYMBOLS: SymbolMeta[] = [
  { instId: 'BTC-USDT-SWAP', base: 'BTC', fallbackPrice: 46857.8 },
  { instId: 'ETH-USDT-SWAP', base: 'ETH', fallbackPrice: 1460.5 },
  { instId: 'SOL-USDT-SWAP', base: 'SOL', fallbackPrice: 57.39 },
  { instId: 'XRP-USDT-SWAP', base: 'XRP', fallbackPrice: 0.7769 },
  { instId: 'DOGE-USDT-SWAP', base: 'DOGE', fallbackPrice: 0.04744 },
  { instId: 'BNB-USDT-SWAP', base: 'BNB', fallbackPrice: 444.94 },
  { instId: 'LINK-USDT-SWAP', base: 'LINK', fallbackPrice: 7.212 },
  { instId: 'AVAX-USDT-SWAP', base: 'AVAX', fallbackPrice: 5.708 },
]

/**
 * v0.14.0 — 전통자산 실제 OKX USDT 무기한 스왑 (2026-12-22 openapi 확인).
 * BloFin 에서도 같은 베이스를 실체결로 거래할 수 있어(BloFin: XAU-USDT · NVDA-USDT …)
 * 서버 실체결 검증 → Groon 차트(`{BASE}-USDT-SWAP`)가 그대로 이어진다.
 */
export const TRADITIONAL_SYMBOLS: SymbolMeta[] = [
  // 원자재 (OKX instCategory '4')
  { instId: 'XAU-USDT-SWAP', base: 'XAU', fallbackPrice: 0, assetClass: 'macro', nameKo: '금' },
  { instId: 'XAG-USDT-SWAP', base: 'XAG', fallbackPrice: 0, assetClass: 'macro', nameKo: '은' },
  { instId: 'CL-USDT-SWAP', base: 'CL', fallbackPrice: 0, assetClass: 'macro', nameKo: 'WTI 원유' },
  { instId: 'BZ-USDT-SWAP', base: 'BZ', fallbackPrice: 0, assetClass: 'macro', nameKo: '브렌트유' },
  { instId: 'NG-USDT-SWAP', base: 'NG', fallbackPrice: 0, assetClass: 'macro', nameKo: '천연가스' },
  { instId: 'XCU-USDT-SWAP', base: 'XCU', fallbackPrice: 0, assetClass: 'macro', nameKo: '구리' },
  { instId: 'XPT-USDT-SWAP', base: 'XPT', fallbackPrice: 0, assetClass: 'macro', nameKo: '백금' },
  { instId: 'XPD-USDT-SWAP', base: 'XPD', fallbackPrice: 0, assetClass: 'macro', nameKo: '팔라듐' },
  // 지수 추종 (OKX instCategory '3' 중 지수·ETF)
  { instId: 'US100-USDT-SWAP', base: 'US100', fallbackPrice: 0, assetClass: 'macro', nameKo: '나스닥100' },
  { instId: 'QQQ-USDT-SWAP', base: 'QQQ', fallbackPrice: 0, assetClass: 'macro', nameKo: '나스닥 QQQ' },
  { instId: 'SPY-USDT-SWAP', base: 'SPY', fallbackPrice: 0, assetClass: 'macro', nameKo: 'S&P500 SPY' },
  { instId: 'JP225-USDT-SWAP', base: 'JP225', fallbackPrice: 0, assetClass: 'macro', nameKo: '닛케이225' },
  { instId: 'KR200-USDT-SWAP', base: 'KR200', fallbackPrice: 0, assetClass: 'macro', nameKo: '코스피200' },
  // 주식 (OKX instCategory '3')
  { instId: 'NVDA-USDT-SWAP', base: 'NVDA', fallbackPrice: 0, assetClass: 'stock', nameKo: '엔비디아' },
  { instId: 'TSLA-USDT-SWAP', base: 'TSLA', fallbackPrice: 0, assetClass: 'stock', nameKo: '테슬라' },
  { instId: 'AAPL-USDT-SWAP', base: 'AAPL', fallbackPrice: 0, assetClass: 'stock', nameKo: '애플' },
  { instId: 'MSFT-USDT-SWAP', base: 'MSFT', fallbackPrice: 0, assetClass: 'stock', nameKo: '마이크로소프트' },
  { instId: 'META-USDT-SWAP', base: 'META', fallbackPrice: 0, assetClass: 'stock', nameKo: '메타' },
  { instId: 'GOOGL-USDT-SWAP', base: 'GOOGL', fallbackPrice: 0, assetClass: 'stock', nameKo: '구글' },
  { instId: 'AMZN-USDT-SWAP', base: 'AMZN', fallbackPrice: 0, assetClass: 'stock', nameKo: '아마존' },
  { instId: 'COIN-USDT-SWAP', base: 'COIN', fallbackPrice: 0, assetClass: 'stock', nameKo: '코인베이스' },
  { instId: 'MSTR-USDT-SWAP', base: 'MSTR', fallbackPrice: 0, assetClass: 'stock', nameKo: '스트래티지' },
  { instId: 'PLTR-USDT-SWAP', base: 'PLTR', fallbackPrice: 0, assetClass: 'stock', nameKo: '팔란티어' },
  { instId: 'SKHYNIX-USDT-SWAP', base: 'SKHYNIX', fallbackPrice: 0, assetClass: 'stock', nameKo: 'SK하이닉스' },
  { instId: 'SAMSUNG-USDT-SWAP', base: 'SAMSUNG', fallbackPrice: 0, assetClass: 'stock', nameKo: '삼성전자' },
]

/** 차트 상단 빠른 칩에 노출할 전통자산 — 금·은·나스닥100·엔비디아·테슬라. */
export const TRADITIONAL_QUICK: SymbolMeta[] = [
  'XAU-USDT-SWAP',
  'XAG-USDT-SWAP',
  'US100-USDT-SWAP',
  'NVDA-USDT-SWAP',
  'TSLA-USDT-SWAP',
].map((instId) => TRADITIONAL_SYMBOLS.find((s) => s.instId === instId)!).filter(Boolean)

/** 전체 정적 목록 — 오프라인 폴백 · 초기 선택지(실제 목록은 OKX 에서 다시 받는다). */
export const ALL_STATIC_SYMBOLS: SymbolMeta[] = [...SYMBOLS, ...TRADITIONAL_SYMBOLS]

/** v0.14.0 — 데모 트레이딩 연습장 빠른 종목 (코인 + 전통자산). */
export const BASE_SYMBOLS: SymbolMeta[] = [
  'BTC-USDT-SWAP',
  'ETH-USDT-SWAP',
  'XAU-USDT-SWAP',
  'XAG-USDT-SWAP',
  'US100-USDT-SWAP',
  'NVDA-USDT-SWAP',
].map((instId) => ALL_STATIC_SYMBOLS.find((s) => s.instId === instId)!).filter(Boolean)

export const DEFAULT_INST = SYMBOLS[0].instId

const registry = new Map<string, SymbolMeta>(ALL_STATIC_SYMBOLS.map((s) => [s.instId, s]))

/** 등록 시 OKX instCategory 로 자산군을 붙일 수 있다 (있으면 정적 값을 덮어쓴다). */
export function registerInstruments(items: Array<string | { instId: string; assetClass?: AssetClass }>): void {
  for (const item of items) {
    const instId = typeof item === 'string' ? item : item.instId
    if (!instId) continue
    const provided = typeof item === 'string' ? undefined : item.assetClass
    const existing = registry.get(instId)
    if (!existing) {
      registry.set(instId, { instId, base: baseOf(instId), fallbackPrice: 0, ...(provided ? { assetClass: provided } : {}) })
    } else if (provided && existing.assetClass !== provided) {
      registry.set(instId, { ...existing, assetClass: provided })
    }
  }
}

export function symbolMeta(instId: string): SymbolMeta {
  return registry.get(instId) ?? { instId, base: baseOf(instId), fallbackPrice: 0 }
}

export function baseOf(instId: string): string {
  return instId.split('-')[0]
}

export function fallbackPrice(instId: string): number {
  return symbolMeta(instId).fallbackPrice
}

/** 자산군 판정 — 레지스트리 → 베이스 규칙 순. 모르면 crypto. */
export function assetClassOf(instId: string): AssetClass {
  const meta = registry.get(instId)
  if (meta?.assetClass) return meta.assetClass
  const base = baseOf(instId).toUpperCase()
  if (INDEX_BASES.has(base)) return 'macro'
  if (COMMODITY_BASES.has(base)) return 'macro'
  return 'crypto'
}

export function assetClassLabel(instId: string): string {
  return ASSET_CLASS_LABEL[assetClassOf(instId)]
}

/** 화면용 이름 — 한글 이름이 있으면 `BTC · 비트코인`처럼 쓰고 없으면 베이스. */
export function displayNameOf(instId: string): string {
  return symbolMeta(instId).nameKo ?? baseOf(instId)
}

const INDEX_BASES = new Set(['US100', 'QQQ', 'SPY', 'JP225', 'KR200', 'KORU'])
const COMMODITY_BASES = new Set(['XAU', 'XAG', 'CL', 'BZ', 'NG', 'XCU', 'XPT', 'XPD', 'H100'])

/**
 * OKX instruments 응답의 `instCategory` + instId → Groon 자산군.
 *  · '4' = 원자재 → macro
 *  · '3' = 주식 (지수·ETF 베이스는 macro)
 *  · '1' (또는 없음) = 코인 → crypto
 */
export function assetClassFromOkx(instId: string, instCategory?: string): AssetClass {
  if (instCategory === '4') return 'macro'
  if (instCategory === '3') {
    const base = baseOf(instId).toUpperCase()
    return INDEX_BASES.has(base) ? 'macro' : 'stock'
  }
  return 'crypto'
}

/** OKX candle bar codes. Hour/day/week bars must be sent uppercase. */
export const BAR: Record<TimeframeKey, string> = {
  '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m',
  '1h': '1H', '2h': '2H', '4h': '4H', '6h': '6H', '12h': '12H',
  '1d': '1D', '2d': '2D', '3d': '3D', '1w': '1W', '1M': '1M',
}

/** Bar length in seconds — used to decide which bar a live tick belongs to. */
export const BAR_SECONDS: Record<TimeframeKey, number> = {
  '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800,
  '1h': 3600, '2h': 7200, '4h': 14400, '6h': 21600, '12h': 43200,
  '1d': 86400, '2d': 172800, '3d': 259200, '1w': 604800, '1M': 2592000,
}

/** Every OKX candle timeframe, shortest first. v0.9.0 — 화면 표기는 한글(1분·5분·1시간·1일). */
export const TIMEFRAMES: { key: TimeframeKey; label: string }[] = [
  { key: '1m', label: '1분' }, { key: '3m', label: '3분' }, { key: '5m', label: '5분' },
  { key: '15m', label: '15분' }, { key: '30m', label: '30분' },
  { key: '1h', label: '1시간' }, { key: '2h', label: '2시간' }, { key: '4h', label: '4시간' },
  { key: '6h', label: '6시간' }, { key: '12h', label: '12시간' },
  { key: '1d', label: '1일' }, { key: '2d', label: '2일' }, { key: '3d', label: '3일' },
  { key: '1w', label: '1주' }, { key: '1M', label: '1개월' },
]

export const ALL_TIMEFRAME_KEYS = TIMEFRAMES.map((t) => t.key)
/** v0.9.0 리디자인 — 기본 차트 바는 1분·5분·15분·1시간·1일. */
export const DEFAULT_VISIBLE_TIMEFRAMES: TimeframeKey[] = ['1m', '5m', '15m', '1h', '1d']
export const MIN_VISIBLE_TIMEFRAMES = 3
export const MAX_VISIBLE_TIMEFRAMES = 8
