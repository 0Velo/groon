import { cn } from '../../lib/format'

/** Price label sitting in the right axis gutter, like the chart's own tags. */
export function PriceTag({
  x,
  y,
  text,
  width,
  height,
  tone,
}: {
  x: number
  y: number
  text: string
  width: number
  height: number
  tone?: 'soft'
}) {
  return (
    <g className={cn('draw-tag', tone === 'soft' && 'is-soft')}>
      <rect x={x} y={y - height / 2} width={width} height={height} rx={3} />
      <text x={x + 4} y={y} dominantBaseline="central">
        {text}
      </text>
    </g>
  )
}
