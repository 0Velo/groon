/** 드로잉 데이터 좌표 ↔ 화면 픽셀 변환, 히트 테스트, 라벨 폭 계산. */
import type { IChartApi, ISeriesApi, Logical } from 'lightweight-charts'
import { FIB_LEVELS, type Drawing, type DrawPoint } from '../../lib/chartDrawings'
import { barTimeLabel, rrNumbers } from '../../lib/rr'
import { HIT_LINE, HIT_SEGMENT, PRICE_SCALE_WIDTH, type ChartGeometry, type GeoItem } from './types'

export function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1
  const dy = y2 - y1
  const lengthSq = dx * dx + dy * dy
  if (lengthSq === 0) return Math.hypot(px - x1, py - y1)
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSq))
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

export function geometryKey(geo: ChartGeometry): string {
  const r = (value: number) => Math.round(value * 10) / 10
  const items = geo.items.map((item) => {
    switch (item.type) {
      case 'hline':
        return `h${item.id}:${r(item.y)}:${item.price}`
      case 'trend':
        return `t${item.id}:${r(item.x1)},${r(item.y1)},${r(item.x2)},${r(item.y2)}`
      case 'fib':
        return `f${item.id}:${r(item.x1)},${r(item.y1)},${r(item.x2)},${r(item.y2)}:${item.levels
          .map((level) => r(level.y))
          .join('|')}`
      case 'rr':
        return `r${item.id}:${r(item.x1)},${r(item.x2)},${r(item.entryY)},${r(item.tpY)},${r(item.slY)}:${item.entry},${item.tp},${item.sl}`
      case 'rect':
        return `b${item.id}:${r(item.x1)},${r(item.y1)},${r(item.x2)},${r(item.y2)}`
      case 'vline':
        return `v${item.id}:${r(item.x)}:${item.label}`
      default:
        return `x${item.id}:${r(item.x)},${r(item.y)}:${item.text}`
    }
  })
  return `${geo.width}/${geo.height}/${geo.paneWidth}/${geo.scaleWidth}/${
    geo.pending ? `${r(geo.pending.x)},${r(geo.pending.y)}` : ''
  }/${items.join(';')}`
}

export interface BuildGeometryInput {
  chart: IChartApi
  series: ISeriesApi<'Candlestick'>
  host: HTMLElement
  barStep: number
  originTime: number
  drawings: Drawing[]
  pending: DrawPoint | null
}

/** 현재 팬·스케일에서 모든 도형의 픽셀 좌표를 다시 계산한다. */
export function buildGeometry({
  chart,
  series,
  host,
  barStep,
  originTime,
  drawings,
  pending,
}: BuildGeometryInput): ChartGeometry | null {
  if (barStep <= 0) return null
  const width = host.clientWidth
  const height = host.clientHeight
  if (width < 60 || height < 60) return null
  const measured = chart.priceScale('right').width()
  const scaleWidth = measured > 0 ? measured : PRICE_SCALE_WIDTH
  const paneWidth = Math.max(0, width - scaleWidth)
  const timeScale = chart.timeScale()
  // logicalToCoordinate only answers for whole bars, so the fraction of a bar
  // is added back with the bar spacing — a line then keeps the exact x of a tap.
  const spacing = timeScale.options().barSpacing ?? 0
  const projectX = (time: number) => {
    const logical = (time - originTime) / barStep
    const base = Math.floor(logical)
    const baseX = timeScale.logicalToCoordinate(base as unknown as Logical)
    if (baseX === null) return null
    return baseX + (logical - base) * spacing
  }
  const projectY = (price: number) => series.priceToCoordinate(price)
  const project = (point: DrawPoint) => {
    const x = projectX(point.time)
    const y = projectY(point.price)
    if (x === null || y === null) return null
    return { x, y }
  }

  const items: GeoItem[] = []
  for (const drawing of drawings) {
    if (drawing.type === 'hline') {
      const y = projectY(drawing.price)
      if (y === null) continue
      items.push({ id: drawing.id, type: 'hline', y, price: drawing.price })
      continue
    }
    if (drawing.type === 'vline') {
      const x = projectX(drawing.time)
      if (x === null) continue
      items.push({ id: drawing.id, type: 'vline', x, label: barTimeLabel(drawing.time, barStep) })
      continue
    }
    if (drawing.type === 'text') {
      const point = project(drawing.a)
      if (!point) continue
      items.push({ id: drawing.id, type: 'text', x: point.x, y: point.y, text: drawing.text })
      continue
    }
    if (drawing.type === 'longRR' || drawing.type === 'shortRR') {
      const x1 = projectX(drawing.entry.time)
      const x2 = projectX(drawing.endTime)
      const entryY = projectY(drawing.entry.price)
      const tpY = projectY(drawing.tp)
      const slY = projectY(drawing.sl)
      if (x1 === null || x2 === null || entryY === null || tpY === null || slY === null) continue
      const side = drawing.type === 'longRR' ? 'long' : 'short'
      const numbers = rrNumbers(side, drawing.entry.price, drawing.tp, drawing.sl)
      items.push({
        id: drawing.id,
        type: 'rr',
        side,
        x1,
        x2: Math.max(x2, x1 + 6),
        entryY,
        tpY,
        slY,
        entry: drawing.entry.price,
        tp: drawing.tp,
        sl: drawing.sl,
        profitPct: numbers.profitPct,
        lossPct: numbers.lossPct,
        ratio: numbers.ratio,
      })
      continue
    }
    if (drawing.type === 'trend' || drawing.type === 'fib' || drawing.type === 'rect') {
      const a = project(drawing.a)
      const b = project(drawing.b)
      if (!a || !b) continue
      if (drawing.type === 'trend') {
        items.push({ id: drawing.id, type: 'trend', x1: a.x, y1: a.y, x2: b.x, y2: b.y })
        continue
      }
      if (drawing.type === 'rect') {
        items.push({ id: drawing.id, type: 'rect', x1: a.x, y1: a.y, x2: b.x, y2: b.y })
        continue
      }
      items.push({
        id: drawing.id,
        type: 'fib',
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        levels: FIB_LEVELS.map((level) => ({
          label: level.label,
          price: drawing.a.price + (drawing.b.price - drawing.a.price) * level.ratio,
          y: a.y + (b.y - a.y) * level.ratio,
        })),
      })
    }
  }

  const pendingPoint = pending ? project(pending) : null
  return { width, height, paneWidth, scaleWidth, items, pending: pendingPoint }
}

/** 지우기 도구·호버가 쓰는 히트 테스트 — 위에 그려진 도형부터 검사한다. */
export function hitTestGeometry(current: ChartGeometry | null, x: number, y: number): string | null {
  if (!current) return null
  for (let i = current.items.length - 1; i >= 0; i -= 1) {
    const item = current.items[i]
    if (item.type === 'hline') {
      if (Math.abs(y - item.y) <= HIT_LINE) return item.id
      continue
    }
    if (item.type === 'vline') {
      if (Math.abs(x - item.x) <= HIT_LINE) return item.id
      continue
    }
    if (item.type === 'text') {
      const width = Math.max(24, item.text.length * 6.2)
      if (Math.abs(x - item.x) <= width && Math.abs(y - item.y) <= 12) return item.id
      continue
    }
    if (item.type === 'rect') {
      const left = Math.min(item.x1, item.x2)
      const right = Math.max(item.x1, item.x2)
      const top = Math.min(item.y1, item.y2)
      const bottom = Math.max(item.y1, item.y2)
      if (x >= left - 6 && x <= right + 6 && y >= top - 6 && y <= bottom + 6) return item.id
      continue
    }
    if (item.type === 'rr') {
      const left = Math.min(item.x1, item.x2)
      const right = Math.max(item.x1, item.x2)
      if (x < left - 8 || x > right + 8) continue
      const lines = [item.entryY, item.tpY, item.slY]
      if (lines.some((line) => Math.abs(y - line) <= HIT_LINE - 2)) return item.id
      const top = Math.min(...lines)
      const bottom = Math.max(...lines)
      if (y >= top - 6 && y <= bottom + 6) return item.id
      continue
    }
    if (distanceToSegment(x, y, item.x1, item.y1, item.x2, item.y2) <= HIT_SEGMENT) return item.id
    if (item.type === 'fib') {
      const top = Math.min(item.levels[0].y, item.levels[item.levels.length - 1].y)
      const bottom = Math.max(item.levels[0].y, item.levels[item.levels.length - 1].y)
      if (item.levels.some((level) => Math.abs(y - level.y) <= HIT_LINE - 4)) return item.id
      if (x >= Math.min(item.x1, item.x2) - HIT_SEGMENT && x <= Math.max(item.x1, item.x2) + HIT_SEGMENT) {
        if (y >= top - 6 && y <= bottom + 6) return item.id
      }
    }
  }
  return null
}

export function tagWidth(text: string, scaleWidth: number): number {
  return Math.min(scaleWidth - 4, Math.max(32, text.length * 5.9 + 7))
}

export function fitText(text: string, width: number): string {
  const budget = Math.max(3, Math.floor((width - 6) / 5.4))
  return text.length > budget ? `${text.slice(0, budget - 1)}…` : text
}
