import { useEffect, useMemo, useState } from 'react'
import { useMarket } from './useMarket'
import {
  buildSolQuote,
  cachedUpbitSolKrw,
  cachedUsdKrw,
  loadUpbitSolKrw,
  loadUsdKrw,
  type SolQuote,
} from '../lib/solRate'

const REFRESH_MS = 30_000

/**
 * 1 SOL 원화·포인트 시세 — 업비트 KRW-SOL 우선, 실패 시 OKX 달러 시세 × 달러/원.
 * 지갑 카드·SOL 환전 시트가 같은 훅을 써서 표시 금액이 어긋나지 않는다.
 */
export function useSolQuote(): SolQuote | null {
  const { prices } = useMarket()
  const solUsd = prices['SOL-USDT-SWAP']?.last ?? null
  const [upbitKrw, setUpbitKrw] = useState<number | null>(() => cachedUpbitSolKrw())
  const [usdKrw, setUsdKrw] = useState<number | null>(() => cachedUsdKrw())

  useEffect(() => {
    let alive = true
    const refresh = () => {
      void loadUpbitSolKrw().then((krw) => {
        if (alive && krw) setUpbitKrw(krw)
      })
      void loadUsdKrw().then((rate) => {
        if (alive && rate) setUsdKrw(rate)
      })
    }
    refresh()
    const id = window.setInterval(refresh, REFRESH_MS)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [])

  return useMemo(() => buildSolQuote({ upbitKrw, solUsd, usdKrw }), [upbitKrw, solUsd, usdKrw])
}
