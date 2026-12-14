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

/** OKX candle bar codes. 1h/4h must be sent uppercase (1H / 4H). */
export const BAR: Record<TimeframeKey, string> = {
  '15m': '15m',
  '1h': '1H',
  '4h': '4H',
}

export const TIMEFRAMES: { key: TimeframeKey; label: string }[] = [
  { key: '15m', label: '15m' },
  { key: '1h', label: '1H' },
  { key: '4h', label: '4H' },
]
