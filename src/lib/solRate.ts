/**
 * SOL 원화·포인트 환산 — Groon 포인트는 10P = 1원, 1 SOL = (SOL 원화 시세 × 10)P.
 *
 *   · 1순위: 업비트 KRW-SOL 현재가 (`trade_price`, 브라우저 CORS 허용)
 *   · 폴백 1: OKX SOL-USDT(달러) × 실시간 달러/원 환율(open.er-api.com)
 *   · 폴백 2: OKX SOL-USDT(달러) × USD_KRW_FALLBACK(1,450원)
 *
 * 봇(`repos_bitback/src/solana_payout.py`)과 같은 순서·같은 10P=1원 규칙을 쓴다.
 * v0.9.8 까지는 OKX 달러 시세에 1,000만 곱해 1 SOL 을 58,900P 로 잘못 표시했다.
 */
import { POINTS_PER_WON } from './predictions/format'

export const USD_KRW_FALLBACK = 1450
export const UPBIT_SOL_KRW_URL = 'https://api.upbit.com/v1/ticker?markets=KRW-SOL'
export const USD_KRW_URL = 'https://open.er-api.com/v6/latest/USD'
export const UPBIT_TTL_MS = 30_000
export const USD_KRW_TTL_MS = 60 * 60 * 1000
const QUOTE_TIMEOUT_MS = 4_000

export type SolQuoteSource = 'upbit' | 'okx-fx' | 'okx-fallback'

export interface SolQuote {
  /** 1 SOL 원화 시세 */
  krw: number
  /** 1 SOL 포인트 가격 — 10P = 1원 */
  points: number
  source: SolQuoteSource
}

export interface FetchResponseLike {
  ok: boolean
  json(): Promise<unknown>
}

export type QuoteFetcher = (url: string) => Promise<FetchResponseLike>

/** 1 SOL 이 몇 포인트인가 — 원화 시세 × 10P/원. */
export function pointsPerSol(solKrw: number): number {
  return solKrw > 0 && Number.isFinite(solKrw) ? Math.round(solKrw * POINTS_PER_WON) : 0
}

/** 보유 포인트 → SOL 수량 (1 SOL = pointsPerSol(SOL 원화) P). */
export function solFromPoints(points: number, solKrw: number): number {
  const perSol = pointsPerSol(solKrw)
  if (perSol <= 0 || !(points > 0)) return 0
  return points / perSol
}

/** SOL 수량 → 포인트. */
export function pointsFromSol(sol: number, solKrw: number): number {
  const perSol = pointsPerSol(solKrw)
  if (perSol <= 0 || !(sol > 0)) return 0
  return sol * perSol
}

/** 업비트 `KRW-SOL` 응답 → 원화 시세. 형식이 이상하면 null. */
export function parseUpbitSolKrw(data: unknown): number | null {
  const row = Array.isArray(data) ? data[0] : null
  if (!row || typeof row !== 'object') return null
  const price = Number((row as { trade_price?: unknown }).trade_price)
  return Number.isFinite(price) && price > 0 ? price : null
}

/** open.er-api.com USD 기준 환율 응답 → 달러/원 (KRW). */
export function parseUsdKrw(data: unknown): number | null {
  if (!data || typeof data !== 'object') return null
  const rates = (data as { rates?: unknown }).rates
  if (!rates || typeof rates !== 'object') return null
  const krw = Number((rates as Record<string, unknown>).KRW)
  return Number.isFinite(krw) && krw > 0 ? krw : null
}

/**
 * 최종 SOL 시세 — 업비트 원화 시세가 있으면 그것을, 없으면 달러 시세 × 환율을 쓴다.
 * 둘 다 없으면 null(화면은 "—" / "불러오는 중").
 */
export function buildSolQuote(input: {
  upbitKrw?: number | null
  solUsd?: number | null
  usdKrw?: number | null
}): SolQuote | null {
  const { upbitKrw, solUsd, usdKrw } = input
  if (upbitKrw && Number.isFinite(upbitKrw) && upbitKrw > 0) {
    return { krw: upbitKrw, points: pointsPerSol(upbitKrw), source: 'upbit' }
  }
  if (!solUsd || !Number.isFinite(solUsd) || solUsd <= 0) return null
  if (usdKrw && Number.isFinite(usdKrw) && usdKrw > 0) {
    const krw = solUsd * usdKrw
    return { krw, points: pointsPerSol(krw), source: 'okx-fx' }
  }
  const krw = solUsd * USD_KRW_FALLBACK
  return { krw, points: pointsPerSol(krw), source: 'okx-fallback' }
}

/* ------------------------------------------------------------------ 조회 캐시 */

let upbitCache: { krw: number; at: number } | null = null
let upbitInflight: Promise<number | null> | null = null
let fxCache: { krw: number; at: number } | null = null
let fxInflight: Promise<number | null> | null = null

export function cachedUpbitSolKrw(now = Date.now()): number | null {
  return upbitCache && now - upbitCache.at < UPBIT_TTL_MS ? upbitCache.krw : null
}

export function cachedUsdKrw(now = Date.now()): number | null {
  return fxCache && now - fxCache.at < USD_KRW_TTL_MS ? fxCache.krw : null
}

export function resetSolRateCache(): void {
  upbitCache = null
  upbitInflight = null
  fxCache = null
  fxInflight = null
}

async function parseJson(url: string, fetcher: QuoteFetcher): Promise<unknown> {
  try {
    const res = await fetcher(url)
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

function defaultFetcher(url: string): Promise<FetchResponseLike> {
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), QUOTE_TIMEOUT_MS) : null
  return fetch(url, {
    signal: controller?.signal,
    headers: { accept: 'application/json' },
  }).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

/** 업비트 KRW-SOL 조회 — 30초 캐시, 실패하면 null(캐시하지 않음). */
export async function loadUpbitSolKrw(
  fetcher: QuoteFetcher = defaultFetcher,
  now: () => number = Date.now,
): Promise<number | null> {
  const cached = cachedUpbitSolKrw(now())
  if (cached) return cached
  if (upbitInflight) return upbitInflight
  upbitInflight = (async () => {
    try {
      const krw = parseUpbitSolKrw(await parseJson(UPBIT_SOL_KRW_URL, fetcher))
      if (krw) upbitCache = { krw, at: now() }
      return krw
    } finally {
      upbitInflight = null
    }
  })()
  return upbitInflight
}

/** 달러/원 환율 조회 — 1시간 캐시, 실패하면 null. */
export async function loadUsdKrw(
  fetcher: QuoteFetcher = defaultFetcher,
  now: () => number = Date.now,
): Promise<number | null> {
  const cached = cachedUsdKrw(now())
  if (cached) return cached
  if (fxInflight) return fxInflight
  fxInflight = (async () => {
    try {
      const krw = parseUsdKrw(await parseJson(USD_KRW_URL, fetcher))
      if (krw) fxCache = { krw, at: now() }
      return krw
    } finally {
      fxInflight = null
    }
  })()
  return fxInflight
}
