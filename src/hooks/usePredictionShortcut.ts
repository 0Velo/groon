import { useEffect, useState } from 'react'
import { loadOpenAutoMarkets, watchPredictions, type OpenAutoMarket } from '../lib/predictions'

export interface MarketShortcut {
  /** 이 코인의 진행 중 예측 수. */
  count: number
  /** 가장 먼저 마감하는 마켓 종류(updown5·updown15·price_above…). */
  kind: string
}

/** 마켓 종류 → 화면에 쓰는 짧은 이름. */
export function marketKindLabel(kind: string): string {
  if (kind === 'updown5') return '5분 예측'
  if (kind === 'updown15') return '15분 예측'
  if (kind.startsWith('price_')) return '목표가 예측'
  return '예측'
}

/**
 * 지금 차트에 띄운 코인에 열린 예측이 있는가 — 차트 → 예측 바로가기용(v0.6.7).
 *
 * 목록 300장·지갑까지 읽는 예측 피드와 별개로, 자동 마켓 4개 컬럼만 가볍게 본다.
 * 실시간 구독 하나 + 탭으로 돌아올 때 한 번만 다시 읽는다(5분마다 새 마켓).
 */
export function usePredictionShortcut(instId: string): MarketShortcut | null {
  const [markets, setMarkets] = useState<OpenAutoMarket[]>([])

  useEffect(() => {
    let alive = true
    let timer = 0
    const load = () => {
      void loadOpenAutoMarkets().then((next) => {
        if (alive) setMarkets(next)
      })
    }
    load()
    const stop = watchPredictions(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(load, 900)
    })
    const onVisible = () => {
      if (!document.hidden) load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      stop()
    }
  }, [])

  const base = instId.split('-')[0]
  const forBase = markets.filter((market) => market.base === base)
  if (!forBase.length) return null
  // 이미 마감 시각이 지난 행이 남아 있어도 '진행 중'으로 보이지 않게 한 번 더 거른다.
  const now = Date.now()
  const live = forBase.filter((market) => market.closesAt > now)
  if (!live.length) return null
  return { count: live.length, kind: live[0].kind }
}
