import type { Candle, Ticker, TimeframeKey } from './types'
import { BAR } from './symbols'

const REST = 'https://www.okx.com'

interface OkxResponse<T> {
  code: string
  msg: string
  data: T
}

async function getJson<T>(path: string, timeoutMs = 12000): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(REST + path, { signal: ctrl.signal, cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = (await res.json()) as OkxResponse<T>
    if (json.code !== '0') throw new Error(`OKX ${json.code} ${json.msg ?? ''}`.trim())
    return json.data
  } finally {
    clearTimeout(timer)
  }
}

interface RawTicker {
  instId: string
  last: string
  open24h: string
  high24h: string
  low24h: string
  ts: string
}

export function mapTicker(raw: Partial<RawTicker>): Ticker | null {
  if (!raw.instId || !raw.last) return null
  const last = Number(raw.last)
  const open = Number(raw.open24h)
  if (!isFinite(last) || last <= 0) return null
  return {
    instId: raw.instId,
    last,
    open24h: open,
    high24h: Number(raw.high24h),
    low24h: Number(raw.low24h),
    changePct: open > 0 ? ((last - open) / open) * 100 : 0,
    ts: Number(raw.ts) || Date.now(),
  }
}

export async function fetchTicker(instId: string): Promise<Ticker | null> {
  const data = await getJson<RawTicker[]>(`/api/v5/market/ticker?instId=${encodeURIComponent(instId)}`)
  return data.length ? mapTicker(data[0]) : null
}

export async function fetchTickers(instIds: string[]): Promise<Ticker[]> {
  const settled = await Promise.allSettled(instIds.map((id) => fetchTicker(id)))
  return settled.flatMap((r) => (r.status === 'fulfilled' && r.value ? [r.value] : []))
}

/** Newest-last candles for one instrument and timeframe. */
export async function fetchCandles(instId: string, timeframe: TimeframeKey, limit = 320): Promise<Candle[]> {
  const bar = BAR[timeframe]
  const data = await getJson<string[]>(
    `/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=${bar}&limit=${limit}`,
  )
  return data
    .map((k) => ({
      time: Math.floor(Number(k[0]) / 1000),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
    }))
    .filter((c) => isFinite(c.time) && isFinite(c.close) && c.time > 0)
    .sort((a, b) => a.time - b.time)
}
