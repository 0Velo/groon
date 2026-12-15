import type { TimeframeKey } from './types'

export interface SymbolMeta {
  instId: string
  /** 'BTC-USDT-SWAP' -> 'BTC' */
  base: string
  /** price used only when the live socket has not delivered yet (0 = unknown) */
  fallbackPrice: number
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

export const DEFAULT_INST = SYMBOLS[0].instId

const registry = new Map<string, SymbolMeta>(SYMBOLS.map((s) => [s.instId, s]))

/** Register instruments fetched from OKX so any coin resolves to metadata. */
export function registerInstruments(instIds: string[]): void {
  for (const instId of instIds) {
    if (!registry.has(instId)) registry.set(instId, { instId, base: baseOf(instId), fallbackPrice: 0 })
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

/** Every OKX candle timeframe, shortest first. */
export const TIMEFRAMES: { key: TimeframeKey; label: string }[] = [
  { key: '1m', label: '1m' }, { key: '3m', label: '3m' }, { key: '5m', label: '5m' },
  { key: '15m', label: '15m' }, { key: '30m', label: '30m' },
  { key: '1h', label: '1H' }, { key: '2h', label: '2H' }, { key: '4h', label: '4H' },
  { key: '6h', label: '6H' }, { key: '12h', label: '12H' },
  { key: '1d', label: '1D' }, { key: '2d', label: '2D' }, { key: '3d', label: '3D' },
  { key: '1w', label: '1W' }, { key: '1M', label: '1M' },
]

export const ALL_TIMEFRAME_KEYS = TIMEFRAMES.map((t) => t.key)
export const DEFAULT_VISIBLE_TIMEFRAMES: TimeframeKey[] = ['15m', '1h', '4h', '1d']
export const MIN_VISIBLE_TIMEFRAMES = 3
export const MAX_VISIBLE_TIMEFRAMES = 8
