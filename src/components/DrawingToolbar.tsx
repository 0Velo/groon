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

/** 롱/숏 손익비 glyph — 진입선에서 목표(초록)와 손절(빨강)로 갈라지는 박스. */
function RrIcon({ side }: { side: 'long' | 'short' }) {
  const up = side === 'long'
  return (
    <svg className="draw-icon" viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true">
      <rect
        x="2.4"
        y={up ? 2.2 : 8.4}
        width="11.2"
        height="5.4"
        rx="1"
        fill="currentColor"
        opacity="0.22"
      />
      <rect
        x="2.4"
        y={up ? 8.4 : 2.2}
        width="11.2"
        height="5.4"
        rx="1"
        fill="currentColor"
        opacity="0.08"
      />
      <path d="M2.4 8h11.2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <path
        d={up ? 'M8 13.6V4.2M8 4.2 5.9 6.4M8 4.2l2.1 2.2' : 'M8 2.4v9.4M8 11.8l-2.1-2.2M8 11.8l2.1-2.2'}
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** 박스 glyph — 반투명 사각 구간. */
function RectIcon() {
  return (
    <svg className="draw-icon" viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true">
      <rect x="2.2" y="3.6" width="11.6" height="8.8" rx="1.6" fill="currentColor" opacity="0.16" />
      <rect x="2.2" y="3.6" width="11.6" height="8.8" rx="1.6" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

/** 세로선 glyph — 위아래로 뻗는 수직선. */
function VLineIcon() {
  return (
    <svg className="draw-icon" viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true">
      <path d="M8 1.4v13.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M5 3.4h6M5 12.6h6" stroke="currentColor" strokeWidth="1" strokeLinecap="round" opacity="0.55" />
    </svg>
  )
}

/** 메모 glyph — 글자 T. */
function TextIcon() {
  return (
    <svg className="draw-icon" viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true">
      <path d="M3 4.2h10M8 4.2v8.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M5.8 12.6h4.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.6" />
    </svg>
  )
}

const TOOLS: { key: Exclude<DrawTool, 'move'>; label: string; icon: ReactNode }[] = [
  { key: 'hline', label: '가로선', icon: <Minus size={16} strokeWidth={2} /> },
  { key: 'trend', label: '추세선', icon: <Slash size={16} strokeWidth={2} /> },
  { key: 'fib', label: '피보나치', icon: <FibIcon /> },
  { key: 'longRR', label: '롱 손익비', icon: <RrIcon side="long" /> },
  { key: 'shortRR', label: '숏 손익비', icon: <RrIcon side="short" /> },
  { key: 'rect', label: '박스', icon: <RectIcon /> },
  { key: 'vline', label: '세로선', icon: <VLineIcon /> },
  { key: 'text', label: '메모', icon: <TextIcon /> },
  { key: 'erase', label: '지우개', icon: <Eraser size={15} strokeWidth={2} /> },
]

/**
 * One glass row: 이동 · 그리기 도구 · 되돌리기 / 전체 삭제.
 * On a phone the action buttons wrap to a second line instead of pushing the
 * page sideways — ten tools (30px) fit exactly one 390px row.
 */
export function DrawingToolbar({ tool, canUndo, hasDrawings, hint, onTool, onUndo, onClear }: DrawingToolbarProps) {
  return (
    <div className="draw-bar" role="toolbar" aria-label="차트 그리기 도구">
      <div className="draw-tools">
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
      </div>
      <span className="draw-bar-gap" aria-hidden="true" />
      <div className="draw-actions">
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
    </div>
  )
}
