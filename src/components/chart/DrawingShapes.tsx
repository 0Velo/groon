/** 드로잉 도형 렌더 — 가로선·세로선·메모·추세선·박스·손익비·피보나치. */
import { cn, fmtPrice } from '../../lib/format'
import { pctText, ratioLabel } from '../../lib/rr'
import { PriceTag } from './PriceTag'
import { fitText, tagWidth } from './geometry'
import type { ChartGeometry } from './types'

export function DrawingShapes({
  geo,
  hoverId,
  precision,
}: {
  geo: ChartGeometry
  hoverId: string | null
  precision: number
}) {
  return (
    <g className="draw-shapes">
      {geo.items.map((item) => {
        const hovered = item.id === hoverId
        if (item.type === 'hline') {
          const priceText = fmtPrice(item.price, precision)
          const width = tagWidth(priceText, geo.scaleWidth)
          return (
            <g key={item.id} className={cn('draw-shape', hovered && 'is-hover')}>
              <line className="draw-line" x1={0} x2={geo.paneWidth} y1={item.y} y2={item.y} />
              <PriceTag
                x={geo.paneWidth}
                y={item.y}
                text={fitText(priceText, width)}
                width={width}
                height={16}
              />
            </g>
          )
        }
        if (item.type === 'vline') {
          return (
            <g key={item.id} className={cn('draw-shape draw-vline', hovered && 'is-hover')} data-x={Math.round(item.x)}>
              <line className="draw-line" x1={item.x} x2={item.x} y1={0} y2={geo.height} />
              <text className="draw-vline-label" x={item.x + 4} y={geo.height - 6}>
                {item.label}
              </text>
            </g>
          )
        }
        if (item.type === 'text') {
          return (
            <g key={item.id} className={cn('draw-shape draw-note', hovered && 'is-hover')}>
              <text className="draw-note-text" x={item.x + 4} y={item.y - 5}>
                {item.text}
              </text>
            </g>
          )
        }
        if (item.type === 'trend') {
          return (
            <g key={item.id} className={cn('draw-shape', hovered && 'is-hover')}>
              <line className="draw-line" x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} />
              <circle className="draw-dot" cx={item.x1} cy={item.y1} r={2.6} />
              <circle className="draw-dot" cx={item.x2} cy={item.y2} r={2.6} />
            </g>
          )
        }
        if (item.type === 'rect') {
          const left = Math.min(item.x1, item.x2)
          const top = Math.min(item.y1, item.y2)
          return (
            <g key={item.id} className={cn('draw-shape draw-rect', hovered && 'is-hover')}>
              <rect
                className="draw-rect-fill"
                x={left}
                y={top}
                width={Math.max(1, Math.abs(item.x2 - item.x1))}
                height={Math.max(1, Math.abs(item.y2 - item.y1))}
              />
            </g>
          )
        }
        if (item.type === 'rr') {
          const left = Math.min(item.x1, item.x2)
          const width = Math.max(2, Math.abs(item.x2 - item.x1))
          const winTop = Math.min(item.entryY, item.tpY)
          const winHeight = Math.max(1, Math.abs(item.tpY - item.entryY))
          const lossTop = Math.min(item.entryY, item.slY)
          const lossHeight = Math.max(1, Math.abs(item.slY - item.entryY))
          const badge = `손익비 ${ratioLabel(item.ratio)}`
          const badgeWidth = Math.min(Math.max(56, badge.length * 6.4 + 14), Math.max(56, width))
          // 진입선 위 왼쪽에 붙여, 오른쪽 축에 붙는 가격 라벨과 겹치지 않게.
          const badgeX = Math.min(left + 6, left + Math.max(0, width - badgeWidth - 6))
          const badgeY = item.entryY - 11
          const showPrices = width > 74
          return (
            <g
              key={item.id}
              className={cn('draw-shape draw-rr', item.side === 'long' ? 'is-long' : 'is-short', hovered && 'is-hover')}
              data-ratio={item.ratio === null ? '' : item.ratio.toFixed(2)}
            >
              <rect className="draw-rr-win" x={left} y={winTop} width={width} height={winHeight} />
              <rect className="draw-rr-loss" x={left} y={lossTop} width={width} height={lossHeight} />
              <line className="draw-rr-entry" x1={left} x2={left + width} y1={item.entryY} y2={item.entryY} />
              <line className="draw-rr-tp" x1={left} x2={left + width} y1={item.tpY} y2={item.tpY} />
              <line className="draw-rr-sl" x1={left} x2={left + width} y1={item.slY} y2={item.slY} />
              <text className="draw-rr-pct is-win" x={left + 5} y={winTop + winHeight / 2} dominantBaseline="central">
                {pctText(item.profitPct)}
              </text>
              <text className="draw-rr-pct is-loss" x={left + 5} y={lossTop + lossHeight / 2} dominantBaseline="central">
                {pctText(-item.lossPct)}
              </text>
              {showPrices ? (
                <>
                  <text className="draw-rr-price" x={left + width - 5} y={item.tpY - 4} textAnchor="end">
                    {fmtPrice(item.tp, precision)}
                  </text>
                  <text className="draw-rr-price" x={left + width - 5} y={item.entryY + 10} textAnchor="end">
                    {fmtPrice(item.entry, precision)}
                  </text>
                  <text className="draw-rr-price" x={left + width - 5} y={item.slY - 4} textAnchor="end">
                    {fmtPrice(item.sl, precision)}
                  </text>
                </>
              ) : null}
              <g className="draw-rr-badge">
                <rect x={badgeX} y={badgeY - 8} width={badgeWidth} height={16} rx={4} />
                <text x={badgeX + badgeWidth / 2} y={badgeY} textAnchor="middle" dominantBaseline="central">
                  {badge}
                </text>
              </g>
            </g>
          )
        }
        const top = Math.min(item.levels[0].y, item.levels[item.levels.length - 1].y)
        const bottom = Math.max(item.levels[0].y, item.levels[item.levels.length - 1].y)
        return (
          <g key={item.id} className={cn('draw-shape draw-fib', hovered && 'is-hover')}>
            <rect
              className="draw-fib-fill"
              x={0}
              y={top}
              width={geo.paneWidth}
              height={Math.max(1, bottom - top)}
            />
            <line className="draw-line draw-fib-anchor" x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} />
            {item.levels.map((level) => {
              const priceText = fmtPrice(level.price, precision)
              const width = tagWidth(priceText, geo.scaleWidth)
              return (
                <g key={level.label}>
                  <line
                    className="draw-line draw-fib-line"
                    x1={0}
                    x2={geo.paneWidth}
                    y1={level.y}
                    y2={level.y}
                  />
                  <text className="draw-fib-ratio" x={4} y={level.y - 4}>
                    {level.label}
                  </text>
                  <PriceTag
                    x={geo.paneWidth}
                    y={level.y}
                    text={fitText(priceText, width)}
                    width={width}
                    height={14}
                    tone="soft"
                  />
                </g>
              )
            })}
          </g>
        )
      })}
    </g>
  )
}
