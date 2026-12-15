import type { ReactNode } from 'react'
import { Eraser, Minus, MousePointer2, Slash, Trash2, Undo2 } from 'lucide-react'
import type { DrawTool } from '../lib/chartDrawings'
import { cn } from '../lib/format'

interface DrawingToolbarProps {
  tool: DrawTool
  canUndo: boolean
  hasDrawings: boolean
  /** One-line "what do I tap now" caption; hidden in move mode. */
  hint: string | null
  onTool: (tool: DrawTool) => void
  onUndo: () => void
  onClear: () => void
}

/** 피보나치 glyph — five retracement lines, spaced like 0 · .382 · .5 · .618 · 1. */
function FibIcon() {
  return (
    <svg className="draw-icon" viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true">
      <path
        d="M1.5 2.2h13M1.5 6.6h13M1.5 8.6h13M1.5 10.6h13M1.5 13.8h13"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        opacity="0.9"
      />
    </svg>
  )
}

const TOOLS: { key: Exclude<DrawTool, 'move'>; label: string; icon: ReactNode }[] = [
  { key: 'hline', label: '가로선', icon: <Minus size={16} strokeWidth={2} /> },
  { key: 'trend', label: '추세선', icon: <Slash size={16} strokeWidth={2} /> },
  { key: 'fib', label: '피보나치', icon: <FibIcon /> },
  { key: 'erase', label: '지우개', icon: <Eraser size={15} strokeWidth={2} /> },
]

/** One glass row: move · line tools · undo / clear. */
export function DrawingToolbar({ tool, canUndo, hasDrawings, hint, onTool, onUndo, onClear }: DrawingToolbarProps) {
  return (
    <div className="draw-bar" role="toolbar" aria-label="차트 그리기 도구">
      <button
        type="button"
        className={cn('draw-btn', tool === 'move' && 'is-active')}
        aria-label="이동"
        aria-pressed={tool === 'move'}
        title="이동"
        onClick={() => onTool('move')}
      >
        <MousePointer2 size={15} strokeWidth={2} />
      </button>
      {TOOLS.map((item) => (
        <button
          key={item.key}
          type="button"
          className={cn('draw-btn', tool === item.key && 'is-active')}
          aria-label={item.label}
          aria-pressed={tool === item.key}
          title={item.label}
          onClick={() => onTool(item.key)}
        >
          {item.icon}
        </button>
      ))}
      <span className="draw-bar-gap" aria-hidden="true" />
      <button
        type="button"
        className="draw-btn draw-btn--ghost"
        aria-label="되돌리기"
        title="되돌리기"
        disabled={!canUndo}
        onClick={onUndo}
      >
        <Undo2 size={15} strokeWidth={2} />
      </button>
      <button
        type="button"
        className="draw-btn draw-btn--ghost"
        aria-label="전체 삭제"
        title="전체 삭제"
        disabled={!hasDrawings}
        onClick={onClear}
      >
        <Trash2 size={15} strokeWidth={2} />
      </button>
      {hint ? <span className="draw-bar-hint">{hint}</span> : null}
    </div>
  )
}
