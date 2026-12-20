import { useEffect, useState } from 'react'
import { fetchFundingRate, fetchOrderBook, type OrderBookPressure } from '../lib/okx'

export interface MarketDepth {
  funding: number | null
  book: OrderBookPressure | null
}

const REFRESH_MS = 6_000

/**
 * 차트 탭 아래 `호가 압력 · 펀딩비` — OKX REST(브라우저 직접 호출, CORS 허용 확인됨)를
 * 6초 간격으로 읽는다. 화면이 숨겨져 있으면 요청하지 않는다.
 */
export function useMarketDepth(instId: string, active: boolean): MarketDepth {
  const [depth, setDepth] = useState<MarketDepth>({ funding: null, book: null })

  useEffect(() => {
    if (!active || !instId) return
    let alive = true
    let timer = 0

    const pull = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      void Promise.all([
        fetchFundingRate(instId).catch(() => null),
        fetchOrderBook(instId).catch(() => null),
      ]).then(([funding, book]) => {
        if (!alive) return
        setDepth((prev) => ({
          funding: funding ?? prev.funding,
          book: book ?? prev.book,
        }))
      })
    }

    setDepth({ funding: null, book: null })
    pull()
    timer = window.setInterval(pull, REFRESH_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') pull()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [instId, active])

  return depth
}
