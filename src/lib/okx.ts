import type { Candle, Ticker, TimeframeKey } from './types'
import { BAR, assetClassFromOkx, type AssetClass } from './symbols'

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

/**
 * 카드에 붙는 미니 차트용 캔들 캐시.
 *
 * 예측 카드는 한 화면에 여러 장이 떠 있고, 여러 마켓이 같은 코인을 본다.
 * 요청을 한 번으로 모우고(진행 중인 요청 재사용) TTL 동안은 다시 부르지 않는다.
 */
const candleCache = new Map<string, { at: number; candles: Candle[] }>()
const candleInflight = new Map<string, Promise<Candle[]>>()

export async function fetchCandlesCached(
  instId: string,
  timeframe: TimeframeKey,
  limit: number,
  ttlMs: number,
): Promise<Candle[]> {
  const key = `${instId}:${BAR[timeframe]}:${limit}`
  const hit = candleCache.get(key)
  if (hit && Date.now() - hit.at < ttlMs) return hit.candles
  const running = candleInflight.get(key)
  if (running) return running
  const request = fetchCandles(instId, timeframe, limit)
    .then((candles) => {
      if (candles.length) candleCache.set(key, { at: Date.now(), candles })
      return candles
    })
    .finally(() => candleInflight.delete(key))
  candleInflight.set(key, request)
  return request
}

interface RawInstrument {
  instId: string
  settleCcy?: string
  state?: string
  /** '1' = crypto, '3' = stocks, '4' = commodities on OKX SWAP */
  instCategory?: string
}

/** v0.14.0 — OKX 실시간 종목 + 자산군. */
export interface OkxInstrument {
  instId: string
  assetClass: AssetClass
}

const INSTRUMENTS_CACHE_KEY = 'tcapp.instruments.v2'
const INSTRUMENTS_TTL_MS = 12 * 60 * 60 * 1000

function readInstrumentsCache(): OkxInstrument[] | null {
  try {
    const raw = localStorage.getItem(INSTRUMENTS_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { at?: number; items?: Array<{ instId?: string; assetClass?: string }> }
    if (!Array.isArray(parsed.items) || !parsed.items.length) return null
    if (!parsed.at || Date.now() - parsed.at > INSTRUMENTS_TTL_MS) return null
    const items = parsed.items
      .filter((row) => typeof row?.instId === 'string' && row.instId.endsWith('-USDT-SWAP'))
      .map((row) => ({
        instId: String(row.instId),
        assetClass: row.assetClass === 'stock' || row.assetClass === 'macro' ? row.assetClass : ('crypto' as AssetClass),
      }))
    return items.length ? items : null
  } catch {
    return null
  }
}

/**
 * v0.14.0 — Every live OKX USDT perpetual swap: crypto ('1'), stocks ('3'),
 * commodities ('4'). Cached in localStorage for 12h so new listings appear
 * without an app update. Throws when unreachable and no fresh cache exists —
 * callers fall back to the static list.
 */
export async function fetchInstruments(): Promise<OkxInstrument[]> {
  const cached = readInstrumentsCache()
  if (cached) return cached
  const data = await getJson<RawInstrument[]>('/api/v5/public/instruments?instType=SWAP')
  const items: OkxInstrument[] = data
    .filter(
      (row) =>
        row.instId?.endsWith('-USDT-SWAP') &&
        row.settleCcy === 'USDT' &&
        row.state === 'live' &&
        (row.instCategory === undefined || row.instCategory === '1' || row.instCategory === '3' || row.instCategory === '4'),
    )
    .map((row) => ({ instId: row.instId, assetClass: assetClassFromOkx(row.instId, row.instCategory) }))
  if (!items.length) throw new Error('OKX instruments empty')
  try {
    localStorage.setItem(INSTRUMENTS_CACHE_KEY, JSON.stringify({ at: Date.now(), items }))
  } catch {
    /* cache is best-effort */
  }
  return items
}

/**
 * 펀딩비(소수 → %) — OKX 무기한 펀딩률. 없으면 null.
 */
export async function fetchFundingRate(instId: string): Promise<number | null> {
  // v0.18.0 — 펀딩비는 무기한(SWAP) 전용이라 현물 코드(-USDT)가 들어오면 -USDT-SWAP 으로 조회한다.
  // (예측 5분 브리핑이 SOL-USDT 같은 현물 instId 를 넘겨 OKX 400 이 나던 것 방지)
  const trimmed = String(instId ?? '').trim()
  if (!trimmed) return null
  const swapId = /-SWAP$/i.test(trimmed) ? trimmed : `${trimmed}-SWAP`
  const data = await getJson<{ fundingRate?: string }[]>(
    `/api/v5/public/funding-rate?instId=${encodeURIComponent(swapId)}`,
  )
  const rate = Number(data?.[0]?.fundingRate)
  return Number.isFinite(rate) ? rate * 100 : null
}

export interface OrderBookPressure {
  buyPct: number
  sellPct: number
  /** 상·하위 20호가 잔량 — 기초자산 단위(계약 × ctVal). */
  buyVol: number
  sellVol: number
}

const CTVAL_CACHE_KEY = 'tcapp.ctval.v1'
const CTVAL_FALLBACK: Record<string, number> = {
  BTC: 0.01, ETH: 0.1, SOL: 1, XRP: 100, DOGE: 1000, BNB: 0.01, LINK: 1, AVAX: 1,
}

/** 계약 1장의 기초자산 수량(ctVal) — 24시간 캐시, 실패 시 알려진 값/1. */
async function ctValOf(instId: string): Promise<number> {
  const base = instId.split('-')[0]
  let cache: Record<string, number> = {}
  try {
    const raw = localStorage.getItem(CTVAL_CACHE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { at?: number; vals?: Record<string, number> }
      if (parsed.at && Date.now() - parsed.at < 24 * 3_600_000 && parsed.vals) cache = parsed.vals
    }
  } catch {
    /* cache is best-effort */
  }
  if (typeof cache[instId] === 'number' && cache[instId] > 0) return cache[instId]
  try {
    const data = await getJson<{ ctVal?: string }[]>(
      `/api/v5/public/instruments?instType=SWAP&instId=${encodeURIComponent(instId)}`,
    )
    const val = Number(data?.[0]?.ctVal)
    if (Number.isFinite(val) && val > 0) {
      cache[instId] = val
      try {
        localStorage.setItem(CTVAL_CACHE_KEY, JSON.stringify({ at: Date.now(), vals: cache }))
      } catch {
        /* ignore */
      }
      return val
    }
  } catch {
    /* fall through to the static table */
  }
  return CTVAL_FALLBACK[base] ?? 1
}

/** 호가 매수/매도 잔량 비율 — 상위 20호가. */
export async function fetchOrderBook(instId: string): Promise<OrderBookPressure | null> {
  const [book, ctVal] = await Promise.all([
    getJson<{ bids?: string[][]; asks?: string[][] }[]>(
      `/api/v5/market/books?instId=${encodeURIComponent(instId)}&sz=20`,
    ),
    ctValOf(instId),
  ])
  const row = book?.[0]
  if (!row) return null
  const sum = (levels?: string[][]) =>
    (levels ?? []).reduce((total, level) => total + (Number(level[1]) || 0), 0) * ctVal
  const buyVol = sum(row.bids)
  const sellVol = sum(row.asks)
  const total = buyVol + sellVol
  if (!(total > 0)) return null
  return {
    buyPct: (buyVol / total) * 100,
    sellPct: (sellVol / total) * 100,
    buyVol,
    sellVol,
  }
}

/** One REST call: tickers for every SWAP, filtered to USDT coins we know. */
export async function fetchAllTickers(known?: Set<string>): Promise<Ticker[]> {
  const data = await getJson<(RawTicker & { volCcy24h?: string })[]>('/api/v5/market/tickers?instType=SWAP')
  const tickers: Ticker[] = []
  for (const raw of data) {
    if (!raw.instId?.endsWith('-USDT-SWAP')) continue
    if (known && !known.has(raw.instId)) continue
    const ticker = mapTicker(raw)
    if (ticker) tickers.push({ ...ticker, volCcy24h: Number(raw.volCcy24h) || 0 })
  }
  return tickers
}
