/**
 * 자동 정산 마켓(코인 5분·15분·목표가)의 실시간 표시 계산.
 *
 * DB 에 이미 있는 두 값만 쓴다:
 *   auto_inst_id      예) 'BTC-USDT-SWAP' (업다운) · 'BTC-USDT' (목표가, 현물)
 *   auto_target_price 업다운 = 마켓이 열릴 때의 기준가, 목표가 = 목표 가격
 * (updown·price_* 모두 이 컬럼을 쓰고, 업다운이면 '기준가'로 읽는다.)
 *
 * 그래서 새 컬럼 없이도 카드에 "기준 44,787.2 → 현재 44,812.5 (+0.06% · 상승 중)"을
 * 그대로 그릴 수 있다.
 */
import type { Prediction } from './predictions'
import { fmtPrice } from './format'

export type AutoTone = 'up' | 'down' | 'flat'

export interface AutoLive {
  /** 실시간 시세를 받을 OKX 종목. 모르면 null → 카드에 시세 대신 안내만. */
  instId: string | null
  /** 차트에 그릴 가로 점선값 — 업다운은 기준가, 목표가는 목표가. */
  line: number | null
  /** 그 점선의 이름: '기준' | '목표' */
  lineLabel: '기준' | '목표'
  live: number | null
  /** 유리한 방향을 +로 둔 변화율(%). 업다운 = 기준가 대비, 목표가 = 목표 대비. */
  pct: number | null
  /** 지금 조건이 성립하는가 — 업다운은 기준가 위, 목표가는 목표 돌파. */
  achieved: boolean | null
  /** '상승 중' | '하락 중' | '보합' | '목표까지' | '달성 중' */
  note: string
  tone: AutoTone
}

export function isUpdownKind(kind: string | null | undefined): boolean {
  return kind === 'updown5' || kind === 'updown15'
}

function tickerOf(title: string): string | null {
  // "BTC, 15분 뒤 ..." 처럼 제목이 코인 이름으로 시작한다.
  const matched = /^([A-Z0-9]{2,10})\s*,/.exec(title.trim())
  return matched ? matched[1] : null
}

/** auto_inst_id 가 비어 있는 옛 마켓은 제목의 코인 이름으로 되살린다. */
export function autoInstIdOf(prediction: Prediction): string | null {
  if (prediction.autoInstId) return prediction.autoInstId
  const ticker = tickerOf(prediction.title)
  if (!ticker) return null
  return isUpdownKind(prediction.autoKind) ? `${ticker}-USDT-SWAP` : `${ticker}-USDT`
}

/** 자동 마켓이면 실시간 표시값, 아니면 null. */
export function autoLiveOf(prediction: Prediction, live: number | undefined): AutoLive | null {
  const kind = prediction.autoKind ?? ''
  if (!kind) return null
  const updown = isUpdownKind(kind)
  const instId = autoInstIdOf(prediction)
  const line = prediction.autoTargetPrice ?? null
  const lineLabel: '기준' | '목표' = updown ? '기준' : '목표'
  const price = live !== undefined && live > 0 ? live : null
  if (line === null || !(line > 0)) {
    return { instId, line: null, lineLabel, live: price, pct: null, achieved: null, note: '', tone: 'flat' }
  }
  if (price === null) {
    return { instId, line, lineLabel, live: null, pct: null, achieved: null, note: '', tone: 'flat' }
  }
  // price_below 는 '내려야 성공'이라 부호를 뒤집어야 %가 직관적이다.
  const favourable = kind.startsWith('price_below') ? -1 : 1
  const pct = ((price - line) / line) * 100 * favourable
  if (updown) {
    const tone: AutoTone = pct > 0.005 ? 'up' : pct < -0.005 ? 'down' : 'flat'
    return {
      instId,
      line,
      lineLabel,
      live: price,
      pct,
      achieved: pct > 0,
      note: tone === 'up' ? '상승 중' : tone === 'down' ? '하락 중' : '보합',
      tone,
    }
  }
  const achieved = pct >= 0
  return {
    instId,
    line,
    lineLabel,
    live: price,
    pct,
    achieved,
    note: achieved ? '달성 중' : '목표까지',
    tone: achieved ? 'up' : 'flat',
  }
}

/** 카드 한 줄 문구 — 숫자는 종목 가격대에 맞춰 자릿수를 줄인다. */
export function autoLiveParts(info: AutoLive): {
  line: string
  live: string
  pct: string
  note: string
} {
  const lineText = info.line === null ? '—' : fmtPrice(info.line)
  const liveText = info.live === null ? '—' : fmtPrice(info.live)
  const pctText =
    info.pct === null ? '—' : `${info.pct > 0 ? '+' : info.pct < 0 ? '-' : ''}${Math.abs(info.pct).toFixed(2)}%`
  return { line: lineText, live: liveText, pct: pctText, note: info.note }
}

/**
 * 괄호 안 문구.
 *  업다운   +0.06% · 상승 중
 *  목표가   목표까지 -0.42%  /  +1.20% 달성 중
 */
export function autoPctText(info: AutoLive): string {
  if (info.pct === null) return ''
  const signed = `${info.pct > 0 ? '+' : info.pct < 0 ? '-' : ''}${Math.abs(info.pct).toFixed(2)}%`
  if (info.lineLabel === '기준') return `${signed} · ${info.note}`
  return info.achieved ? `${signed} ${info.note}` : `${info.note} ${signed}`
}
