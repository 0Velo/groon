import type { FeedItem, Side, SignalItem, Ticker } from './types'
import { fallbackPrice } from './symbols'
import { precisionFor, roundTo } from './format'
import { newId } from './store'

const MIN = 60_000

/** Authors whose posts the "팔로우한 트레이더만" feed filter keeps. */
export const FOLLOWED_AUTHORS = ['차트보는놈', '김선물', '스캘퍼K']

function priceOf(prices: Record<string, Ticker>, instId: string): number {
  return prices[instId]?.last ?? fallbackPrice(instId)
}

function round(price: number, base: number): number {
  return roundTo(price, precisionFor(base))
}

/**
 * First-run feed. Entries are seeded around the live price so every card shows
 * a believable live PnL instead of a number from a fixed date.
 */
export function buildSeed(prices: Record<string, Ticker>, now = Date.now()): FeedItem[] {
  const items: FeedItem[] = []

  const chat = (author: string, text: string, minutesAgo: number) => {
    items.push({ id: newId(), kind: 'chat', author, text, createdAt: now - minutesAgo * MIN })
  }

  const signal = (
    author: string,
    instId: string,
    side: Side,
    minutesAgo: number,
    leverage: number,
    note: string,
    entryFactor: number,
    tpFactor: number,
    slFactor: number,
  ): SignalItem => {
    const base = priceOf(prices, instId)
    const item: SignalItem = {
      id: newId(),
      kind: 'signal',
      author,
      instId,
      side,
      entry: round(base * entryFactor, base),
      tp: round(base * tpFactor, base),
      sl: round(base * slFactor, base),
      leverage,
      note,
      createdAt: now - minutesAgo * MIN,
    }
    items.push(item)
    return item
  }

  chat('차트보는놈', 'btc 47k 아래로 밀린 뒤로 반등이 없네', 96)
  chat('김선물', '이 구간 뚫으면 숏들 다 털린다 진짜', 81)
  signal('김선물', 'BTC-USDT-SWAP', 'long', 64, 10, '46.4 리테스트에서 반등. 47 넘으면 홀딩', 0.9965, 1.014, 0.9905)
  chat('냉정한손절', 'rsi 34인데 아직 롱 신호는 안 나옴', 55)
  signal('차트보는놈', 'ETH-USDT-SWAP', 'short', 47, 5, '일봉 저항 바로 아래라 짧게 본다', 0.997, 0.982, 1.006)
  chat('스캘퍼K', '4시간봉 ema20 붙는지 보고 들어갈게', 39)
  signal('스캘퍼K', 'SOL-USDT-SWAP', 'long', 26, 20, '58 뚫는 순간 추세 전환으로 봄', 0.999, 1.02, 0.992)
  chat('알트장인', '펀딩비 플러스로 돌아섰다 롱이 많은가', 21)
  chat('존버중', 'sol 57 아래로 종가 나오면 손절함', 15)
  signal('알트장인', 'XRP-USDT-SWAP', 'long', 11, 10, '0.78 회복하면 자리 좋음', 1.004, 1.025, 0.987)
  chat('눌림매수', 'xrp 이번주 내내 횡보라 재미없음', 7)
  chat('차트보는놈', '지금은 관망이 답인 듯', 3)

  return items.sort((a, b) => a.createdAt - b.createdAt)
}
