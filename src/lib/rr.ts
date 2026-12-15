/** 롱/숏 손익비(Risk/Reward) 계산 — 화면과 저장값이 같은 숫자를 쓰도록 한 곳에 모은다. */

export type RrSide = 'long' | 'short'

export interface RrNumbers {
  /** 목표까지의 수익률(%) — 항상 0 이상. */
  profitPct: number
  /** 손절까지의 손실률(%) — 항상 0 이상, 화면에서는 앞에 `-` 를 붙인다. */
  lossPct: number
  /** 보상 ÷ 리스크. 손절이 진입과 같으면 null. */
  ratio: number | null
}

/** 손절가 기본값 — 보상의 1/RewardMultiple 만큼만 걸어 `1 : N` 이 되게. */
export function defaultStop(side: RrSide, entry: number, target: number, rewardMultiple = 2): number {
  const risk = Math.abs(target - entry) / (rewardMultiple > 0 ? rewardMultiple : 2)
  return side === 'long' ? entry - risk : entry + risk
}

export function rrNumbers(side: RrSide, entry: number, target: number, stop: number): RrNumbers {
  const profit = side === 'long' ? target - entry : entry - target
  const loss = side === 'long' ? entry - stop : stop - entry
  const risk = Math.abs(entry - stop)
  const reward = Math.abs(target - entry)
  return {
    profitPct: entry > 0 ? (profit / entry) * 100 : 0,
    lossPct: entry > 0 ? (loss / entry) * 100 : 0,
    ratio: risk > 0 ? reward / risk : null,
  }
}

/** `1 : 2.00` — 트레이딩뷰의 R/R 표기. */
export function ratioLabel(ratio: number | null): string {
  if (ratio === null || !isFinite(ratio)) return '1 : —'
  return `1 : ${ratio.toFixed(2)}`
}

/** `+3.21%` / `-1.60%` */
export function pctText(value: number): string {
  if (!isFinite(value)) return '—'
  const sign = value > 0 ? '+' : value < 0 ? '-' : ''
  return `${sign}${Math.abs(value).toFixed(2)}%`
}

/** 세로선 아래에 붙는 시간 라벨 — 하루 이상 봉은 날짜로. */
export function barTimeLabel(seconds: number, barSeconds: number): string {
  const date = new Date(seconds * 1000)
  if (!isFinite(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  const hm = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (barSeconds >= 86_400) return `${date.getMonth() + 1}/${date.getDate()}`
  return hm
}
