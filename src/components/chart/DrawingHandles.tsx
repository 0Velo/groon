/** 손익비 박스 핸들 — 이동 모드에서만 잡힌다(그리기 탭을 가로막지 않게). */
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { ChartGeometry, RrHandleMode } from './types'

export function DrawingHandles({
  geo,
  beginHandleDrag,
  moveHandle,
  endHandleDrag,
}: {
  geo: ChartGeometry
  beginHandleDrag: (event: ReactPointerEvent<SVGElement>, id: string, mode: RrHandleMode) => void
  moveHandle: (event: ReactPointerEvent<SVGElement>) => void
  endHandleDrag: (event: ReactPointerEvent<SVGElement>) => void
}) {
  return (
    <g className="draw-handles">
      {geo.items.map((item) => {
        if (item.type !== 'rr') return null
        const midY = (Math.min(item.entryY, item.tpY, item.slY) + Math.max(item.entryY, item.tpY, item.slY)) / 2
        return (
          <g key={item.id} className="draw-handle-group">
            <circle
              className="draw-handle"
              data-handle="tp"
              cx={item.x2}
              cy={item.tpY}
              r={5}
              onPointerDown={(event) => beginHandleDrag(event, item.id, 'tp')}
              onPointerMove={moveHandle}
              onPointerUp={endHandleDrag}
              onPointerCancel={endHandleDrag}
            />
            <circle
              className="draw-handle"
              data-handle="entry"
              cx={item.x2}
              cy={item.entryY}
              r={5}
              onPointerDown={(event) => beginHandleDrag(event, item.id, 'entry')}
              onPointerMove={moveHandle}
              onPointerUp={endHandleDrag}
              onPointerCancel={endHandleDrag}
            />
            <circle
              className="draw-handle"
              data-handle="sl"
              cx={item.x2}
              cy={item.slY}
              r={5}
              onPointerDown={(event) => beginHandleDrag(event, item.id, 'sl')}
              onPointerMove={moveHandle}
              onPointerUp={endHandleDrag}
              onPointerCancel={endHandleDrag}
            />
            <rect
              className="draw-handle draw-handle--width"
              data-handle="width"
              x={item.x2 - 3}
              y={midY - 9}
              width={6}
              height={18}
              rx={3}
              onPointerDown={(event) => beginHandleDrag(event, item.id, 'width')}
              onPointerMove={moveHandle}
              onPointerUp={endHandleDrag}
              onPointerCancel={endHandleDrag}
            />
          </g>
        )
      })}
    </g>
  )
}
