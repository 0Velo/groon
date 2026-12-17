/** 차트 드로잉 오버레이가 쓰는 픽셀 기하 타입. */

export const PRICE_SCALE_WIDTH = 80
export const HIT_LINE = 14
export const HIT_SEGMENT = 16

export type RrHandleMode = 'entry' | 'tp' | 'sl' | 'width'

export type GeoItem =
  | { id: string; type: 'hline'; y: number; price: number }
  | { id: string; type: 'trend'; x1: number; y1: number; x2: number; y2: number }
  | {
      id: string
      type: 'fib'
      x1: number
      y1: number
      x2: number
      y2: number
      levels: { label: string; y: number; price: number }[]
    }
  | {
      id: string
      type: 'rr'
      side: 'long' | 'short'
      x1: number
      x2: number
      entryY: number
      tpY: number
      slY: number
      entry: number
      tp: number
      sl: number
      profitPct: number
      lossPct: number
      ratio: number | null
    }
  | { id: string; type: 'rect'; x1: number; y1: number; x2: number; y2: number }
  | { id: string; type: 'vline'; x: number; label: string }
  | { id: string; type: 'text'; x: number; y: number; text: string }

/** Pixel geometry of every shape for the current pane, rebuilt as the chart moves. */
export interface ChartGeometry {
  width: number
  height: number
  paneWidth: number
  scaleWidth: number
  items: GeoItem[]
  pending: { x: number; y: number } | null
}
