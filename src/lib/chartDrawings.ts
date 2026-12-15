/** Chart drawings (가로선 · 추세선 · 피보나치 · 롱/숏 손익비 · 박스 · 세로선 · 메모)
 *  — shape model + per-coin storage.
 *
 *  A shape is stored in data coordinates, never in pixels:
 *   · 가로선        → price only
 *   · 세로선        → time only
 *   · 추세선·피보나치·박스 → two anchors of { time(UTC seconds), price }
 *   · 롱/숏 손익비  → 진입 앵커 { time, price } + 박스 오른쪽 끝 시각 + 목표가·손절가
 *   · 메모          → one anchor + text
 *  `time` keeps a shape on the same candle when the timeframe changes, and it
 *  keeps drifting left as new candles arrive, exactly like the candles do.
 */

export type DrawTool =
  | 'move'
  | 'hline'
  | 'trend'
  | 'fib'
  | 'longRR'
  | 'shortRR'
  | 'rect'
  | 'vline'
  | 'text'
  | 'erase'

export interface DrawPoint {
  /** UTC seconds — the same clock lightweight-charts uses for bars. */
  time: number
  price: number
}

export interface HLineDrawing {
  id: string
  type: 'hline'
  price: number
}

export interface VLineDrawing {
  id: string
  type: 'vline'
  time: number
}

export interface TrendDrawing {
  id: string
  type: 'trend'
  a: DrawPoint
  b: DrawPoint
}

export interface FibDrawing {
  id: string
  type: 'fib'
  a: DrawPoint
  b: DrawPoint
}

/** 직사각형 매물대 구간 — `(t1, p1) ~ (t2, p2)`. */
export interface RectDrawing {
  id: string
  type: 'rect'
  a: DrawPoint
  b: DrawPoint
}

/** 롱/숏 손익비 박스 — 진입선·목표선·손절선과 오른쪽 폭을 핸들로 끈다. */
export interface RrDrawing {
  id: string
  type: 'longRR' | 'shortRR'
  /** 진입 시각과 진입가. */
  entry: DrawPoint
  /** 박스 오른쪽 끝(UTC seconds). */
  endTime: number
  tp: number
  sl: number
}

export interface TextDrawing {
  id: string
  type: 'text'
  a: DrawPoint
  text: string
}

export type Drawing =
  | HLineDrawing
  | VLineDrawing
  | TrendDrawing
  | FibDrawing
  | RectDrawing
  | RrDrawing
  | TextDrawing

/** Retracement levels drawn for 피보나치, top (0) to bottom (1). */
export const FIB_LEVELS: { ratio: number; label: string }[] = [
  { ratio: 0, label: '0' },
  { ratio: 0.382, label: '0.382' },
  { ratio: 0.5, label: '0.5' },
  { ratio: 0.618, label: '0.618' },
  { ratio: 1, label: '1' },
]

export const DRAWING_STORAGE_PREFIX = 'pickt_chart_drawings_v1:'
export const MAX_DRAWINGS = 120
export const MAX_TEXT_LENGTH = 40

export function drawingStorageKey(instId: string): string {
  return `${DRAWING_STORAGE_PREFIX}${instId}`
}

export function newDrawingId(): string {
  return `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function readPoint(value: unknown): DrawPoint | null {
  if (!value || typeof value !== 'object') return null
  const point = value as Partial<DrawPoint>
  if (!isFiniteNumber(point.time) || !isFiniteNumber(point.price)) return null
  return { time: point.time, price: point.price }
}

function readDrawing(value: unknown): Drawing | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const id = typeof raw.id === 'string' && raw.id ? raw.id : null
  if (!id) return null
  if (raw.type === 'hline') {
    return isFiniteNumber(raw.price) ? { id, type: 'hline', price: raw.price } : null
  }
  if (raw.type === 'vline') {
    return isFiniteNumber(raw.time) ? { id, type: 'vline', time: raw.time } : null
  }
  if (raw.type === 'trend' || raw.type === 'fib' || raw.type === 'rect') {
    const a = readPoint(raw.a)
    const b = readPoint(raw.b)
    if (!a || !b) return null
    return { id, type: raw.type, a, b }
  }
  if (raw.type === 'longRR' || raw.type === 'shortRR') {
    const entry = readPoint(raw.entry)
    if (!entry) return null
    if (!isFiniteNumber(raw.tp) || !isFiniteNumber(raw.sl) || !isFiniteNumber(raw.endTime)) return null
    return { id, type: raw.type, entry, endTime: raw.endTime, tp: raw.tp, sl: raw.sl }
  }
  if (raw.type === 'text') {
    const a = readPoint(raw.a)
    const text = typeof raw.text === 'string' ? raw.text.slice(0, MAX_TEXT_LENGTH) : ''
    if (!a || !text) return null
    return { id, type: 'text', a, text }
  }
  return null
}

/** Shapes for one coin. Anything malformed in storage is dropped, never thrown. */
export function loadDrawings(instId: string): Drawing[] {
  try {
    const raw = localStorage.getItem(drawingStorageKey(instId))
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { drawings?: unknown }).drawings)
        ? ((parsed as { drawings: unknown[] }).drawings)
        : []
    const drawings: Drawing[] = []
    for (const item of list) {
      const drawing = readDrawing(item)
      if (drawing) drawings.push(drawing)
      if (drawings.length >= MAX_DRAWINGS) break
    }
    return drawings
  } catch {
    return []
  }
}

export function saveDrawings(instId: string, drawings: Drawing[]): void {
  try {
    const key = drawingStorageKey(instId)
    if (!drawings.length) {
      localStorage.removeItem(key)
      return
    }
    localStorage.setItem(key, JSON.stringify({ version: 1, drawings }))
  } catch {
    /* private mode / quota — the chart still works without persistence */
  }
}
