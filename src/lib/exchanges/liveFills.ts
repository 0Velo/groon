/**
 * Groon v0.14.0 — BloFin 신규 체결 즉시 감지 (클라이언트).
 *
 * `blofin-sync` 스냅샷의 최근 체결 목록(fills)에서 이전에 보지 못한 tradeId 만 골라낸다.
 * 첫 스냅샷은 기준선(baseline)으로만 잡고 알림을 띄우지 않는다 —
 * 수동 sync · 20~30초 폴링 · 탭 복귀가 겹쳐도 같은 체결은 한 번만 알린다.
 */
import { bloFinToGroonInstId, bloFinNumber, type BloFinFill } from './blofin'
import { baseOf, displayNameOf } from '../symbols'

export function fillTradeIdOf(fill: Pick<BloFinFill, 'tradeId'> | null | undefined): string | null {
  const id = String(fill?.tradeId ?? '').trim()
  return id || null
}

export function fillIdsOf(fills: BloFinFill[] | null | undefined): string[] {
  const out: string[] = []
  for (const fill of fills ?? []) {
    const id = fillTradeIdOf(fill)
    if (id) out.push(id)
  }
  return out
}

export interface NewFillDetection {
  /** 이번 스냅샷에서 처음 보인 체결 — 오래된 것부터 정렬. */
  fresh: BloFinFill[]
  /** true 면 첫 스냅샷이라 기준선만 잡았다(알림 없음). */
  baseline: boolean
  /** 다음 비교에 쓸 tradeId 집합. */
  next: Set<string>
}

const MAX_SEEN = 300

/** 순수 감지 함수 — seen=null 이면 기준선만 잡는다. */
export function detectNewFills(seen: Set<string> | null, fills: BloFinFill[] | null | undefined): NewFillDetection {
  const list = Array.isArray(fills) ? fills : []
  const ids = fillIdsOf(list)
  if (seen === null) {
    return { fresh: [], baseline: true, next: new Set(ids.slice(0, MAX_SEEN)) }
  }
  const fresh: BloFinFill[] = []
  const next = new Set(seen)
  for (const fill of list) {
    const id = fillTradeIdOf(fill)
    if (!id || seen.has(id)) continue
    fresh.push(fill)
    if (next.size < MAX_SEEN) next.add(id)
  }
  fresh.sort((a, b) => bloFinNumber(a.ts, 0) - bloFinNumber(b.ts, 0))
  return { fresh, baseline: false, next }
}

/** `BTC-USDT 롱 10x` — BloFin 원본 종목 표기 그대로. */
export function liveFillLabelOf(fill: Pick<BloFinFill, 'instId' | 'positionSide' | 'side' | 'leverage'> | null | undefined): string {
  if (!fill) return ''
  const inst = String(fill.instId ?? '').trim().toUpperCase()
  const ps = String(fill.positionSide ?? '').toLowerCase()
  const side = String(fill.side ?? '').toLowerCase()
  const dir = ps === 'short' || (ps !== 'long' && side === 'sell') ? '숏' : '롱'
  const lev = Math.max(1, Math.round(bloFinNumber(fill.leverage, 1) || 1))
  return `${inst} ${dir} ${lev}x`
}

/** 토스트 한 줄 — `새 체결 · XAU-USDT 롱 10x · 3,627.9`. */
export function liveFillToastMessage(fill: BloFinFill | null | undefined): string {
  if (!fill) return ''
  const price = bloFinNumber(fill.fillPrice, 0)
  const priceText = price > 0 ? (price >= 100 ? price.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(Number(price.toPrecision(6)))) : '—'
  return `새 체결 · ${liveFillLabelOf(fill)} · ${priceText}`
}

/** Groon 차트 종목 id (BTC-USDT → BTC-USDT-SWAP) — 실시간 시세 구독에 쓴다. */
export function liveFillGroonInstId(fill: Pick<BloFinFill, 'instId'> | null | undefined): string {
  return bloFinToGroonInstId(String(fill?.instId ?? ''))
}

/** 화면용 한글 이름 — 전통자산이면 `금`, 코인이면 베이스. */
export function liveFillNameOf(fill: Pick<BloFinFill, 'instId'> | null | undefined): string {
  const groonInst = liveFillGroonInstId(fill)
  const meta = displayNameOf(groonInst)
  return meta === baseOf(groonInst) ? baseOf(groonInst) : meta
}
