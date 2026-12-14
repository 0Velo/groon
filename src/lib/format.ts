const KO = 'ko'

function grouping(value: number, digits: number): string {
  return value.toLocaleString(KO, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

/** Decimal places that suit the price scale of one instrument. */
export function precisionFor(price: number): number {
  const abs = Math.abs(price)
  if (!isFinite(abs) || abs === 0) return 2
  if (abs >= 1000) return 1
  if (abs >= 100) return 2
  if (abs >= 1) return 3
  if (abs >= 0.1) return 4
  if (abs >= 0.01) return 5
  return 6
}

export function roundTo(value: number, precision: number): number {
  const f = Math.pow(10, precision)
  return Math.round(value * f) / f
}

export function fmtPrice(price: number, precision?: number): string {
  const p = precision ?? precisionFor(price)
  return grouping(price, p)
}

/** Input-safe number: no grouping, so it can go straight into a field. */
export function fmtInput(price: number, precision?: number): string {
  const p = precision ?? precisionFor(price)
  return price.toFixed(p)
}

export function fmtPct(value: number, digits = 2): string {
  if (!isFinite(value)) return '—'
  const sign = value > 0 ? '+' : ''
  return `${sign}${value.toFixed(digits)}%`
}

export function timeAgo(ts: number, now: number): string {
  const diff = Math.max(0, now - ts)
  const min = Math.floor(diff / 60000)
  if (min < 1) return '방금'
  if (min < 60) return `${min}분 전`
  const hour = Math.floor(min / 60)
  if (hour < 24) return `${hour}시간 전`
  const day = Math.floor(hour / 24)
  if (day === 1) return '어제'
  if (day < 7) return `${day}일 전`
  const d = new Date(ts)
  return `${d.getMonth() + 1}월 ${d.getDate()}일`
}

export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** '+12.4%' style value with a neutral fallback when the price is unknown. */
export function fmtPnl(value: number | null): string {
  if (value === null || !isFinite(value)) return '—'
  return fmtPct(value, 1)
}
