/** 차트 위 SVG 드로잉 오버레이 — 도형·핸들·미리보기·캡처 레이어·메모 입력. */
import type { Dispatch, MutableRefObject, PointerEvent as ReactPointerEvent, SetStateAction } from 'react'
import { cn } from '../../lib/format'
import { FIB_LEVELS, MAX_TEXT_LENGTH, type DrawTool } from '../../lib/chartDrawings'
import { pctText } from '../../lib/rr'
import { DrawingHandles } from './DrawingHandles'
import { DrawingShapes } from './DrawingShapes'
import type { ChartGeometry, RrHandleMode } from './types'
import type { TextDraft } from './useChartDrawings'

interface Point {
  x: number
  y: number
}

interface PreviewSegment {
  a: Point
  b: Point
}

export interface DrawingOverlayProps {
  overlayRef: MutableRefObject<SVGSVGElement | null>
  geo: ChartGeometry | null
  hoverId: string | null
  active: boolean
  precision: number
  tool: DrawTool
  hoverLine: Point | null
  previewLine: PreviewSegment | null
  previewRr: PreviewSegment | null
  previewPct: number | null
  handlePointerMove: (event: ReactPointerEvent<SVGRectElement>) => void
  handlePointerLeave: () => void
  handleTap: (event: ReactPointerEvent<SVGRectElement>) => void
  beginHandleDrag: (event: ReactPointerEvent<SVGElement>, id: string, mode: RrHandleMode) => void
  moveHandle: (event: ReactPointerEvent<SVGElement>) => void
  endHandleDrag: (event: ReactPointerEvent<SVGElement>) => void
  textDraft: TextDraft | null
  setTextDraft: Dispatch<SetStateAction<TextDraft | null>>
  commitText: () => void
}

export function DrawingOverlay({
  overlayRef,
  geo,
  hoverId,
  active,
  precision,
  tool,
  hoverLine,
  previewLine,
  previewRr,
  previewPct,
  handlePointerMove,
  handlePointerLeave,
  handleTap,
  beginHandleDrag,
  moveHandle,
  endHandleDrag,
  textDraft,
  setTextDraft,
  commitText,
}: DrawingOverlayProps) {
  return (
    <>
      <svg
        ref={overlayRef}
        className={cn('draw-layer', active ? 'is-drawing' : 'is-move')}
        width={geo?.width ?? 0}
        height={geo?.height ?? 0}
        viewBox={geo ? `0 0 ${geo.width} ${geo.height}` : undefined}
        role="presentation"
      >
        {geo ? <DrawingShapes geo={geo} hoverId={hoverId} precision={precision} /> : <g className="draw-shapes" />}

        {/* 손익비 핸들 — 이동 모드에서만 잡힌다(그리기 탭을 가로막지 않게). */}
        {!active && geo ? (
          <DrawingHandles
            geo={geo}
            beginHandleDrag={beginHandleDrag}
            moveHandle={moveHandle}
            endHandleDrag={endHandleDrag}
          />
        ) : null}

        {hoverLine ? (
          <line className="draw-preview" x1={0} x2={geo?.paneWidth ?? 0} y1={hoverLine.y} y2={hoverLine.y} />
        ) : null}

        {previewLine ? (
          <g className="draw-preview-group">
            {tool === 'fib'
              ? FIB_LEVELS.map((level) => {
                  const y = previewLine.a.y + (previewLine.b.y - previewLine.a.y) * level.ratio
                  return (
                    <line
                      key={level.label}
                      className="draw-preview"
                      x1={0}
                      x2={geo?.paneWidth ?? 0}
                      y1={y}
                      y2={y}
                    />
                  )
                })
              : null}
            {tool === 'rect' ? (
              <rect
                className="draw-preview-fill"
                x={Math.min(previewLine.a.x, previewLine.b.x)}
                y={Math.min(previewLine.a.y, previewLine.b.y)}
                width={Math.max(1, Math.abs(previewLine.b.x - previewLine.a.x))}
                height={Math.max(1, Math.abs(previewLine.b.y - previewLine.a.y))}
              />
            ) : null}
            <line
              className="draw-preview draw-preview--strong"
              x1={previewLine.a.x}
              y1={previewLine.a.y}
              x2={previewLine.b.x}
              y2={previewLine.b.y}
            />
            <circle className="draw-preview-dot" cx={previewLine.a.x} cy={previewLine.a.y} r={3} />
          </g>
        ) : null}

        {previewRr ? (
          <g className="draw-preview-group">
            <rect
              className="draw-preview-fill"
              x={Math.min(previewRr.a.x, previewRr.b.x)}
              y={Math.min(previewRr.a.y, previewRr.b.y)}
              width={Math.max(1, Math.abs(previewRr.b.x - previewRr.a.x))}
              height={Math.max(1, Math.abs(previewRr.b.y - previewRr.a.y))}
            />
            <line
              className="draw-preview draw-preview--strong"
              x1={0}
              x2={geo?.paneWidth ?? 0}
              y1={previewRr.a.y}
              y2={previewRr.a.y}
            />
            <line
              className="draw-preview draw-preview--strong"
              x1={0}
              x2={geo?.paneWidth ?? 0}
              y1={previewRr.b.y}
              y2={previewRr.b.y}
            />
            <circle className="draw-preview-dot" cx={previewRr.a.x} cy={previewRr.a.y} r={3} />
            {previewPct !== null ? (
              <text className={cn('draw-rr-pct', previewPct >= 0 ? 'is-win' : 'is-loss')} x={previewRr.b.x + 6} y={previewRr.b.y - 6}>
                {pctText(previewPct)}
              </text>
            ) : null}
          </g>
        ) : null}

        <rect
          className="draw-capture"
          x={0}
          y={0}
          width={geo?.width ?? 0}
          height={geo?.height ?? 0}
          onPointerUp={handleTap}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onPointerCancel={handlePointerLeave}
        />
      </svg>

      {textDraft ? (
        <input
          className="draw-text-input"
          style={{
            left: Math.max(4, Math.min(textDraft.x, (geo?.paneWidth ?? 240) - 110)),
            top: Math.max(10, Math.min(textDraft.y, (geo?.height ?? 240) - 12)),
          }}
          value={textDraft.value}
          autoFocus
          maxLength={MAX_TEXT_LENGTH}
          placeholder="메모"
          aria-label="차트 메모"
          onChange={(event) =>
            setTextDraft((draft) => (draft ? { ...draft, value: event.target.value.slice(0, MAX_TEXT_LENGTH) } : draft))
          }
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              commitText()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              setTextDraft(null)
            }
          }}
          onBlur={commitText}
          onPointerDown={(event) => event.stopPropagation()}
        />
      ) : null}
    </>
  )
}
