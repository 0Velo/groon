import { useEffect, useMemo, useState } from 'react'
import type { FeedItem, Ticker } from '../lib/types'
import { buildActivityLines } from '../lib/activity'
import { cn } from '../lib/format'

interface ActivityStripProps {
  items: FeedItem[]
  prices: Record<string, Ticker>
}

/**
 * v0.9.8 — 피드 최상단 1줄 실시간 활동 띠지 (시안 v2).
 * 실제 타점·투표·채팅의 최신 활동을 3.4초마다 위로 슬라이드하며 보여 준다.
 */
export function ActivityStrip({ items, prices }: ActivityStripProps) {
  const lines = useMemo(() => buildActivityLines(items, prices), [items, prices])
  const [index, setIndex] = useState(0)
  const [out, setOut] = useState(false)

  useEffect(() => {
    setIndex((current) => (current >= lines.length ? 0 : current))
  }, [lines.length])

  useEffect(() => {
    if (lines.length <= 1) return
    let swap = 0
    const timer = window.setInterval(() => {
      setOut(true)
      swap = window.setTimeout(() => {
        setIndex((current) => (current + 1) % lines.length)
        setOut(false)
      }, 400)
    }, 3400)
    return () => {
      window.clearInterval(timer)
      window.clearTimeout(swap)
    }
  }, [lines.length])

  const line = lines[Math.min(index, lines.length - 1)]
  if (!line) return null

  return (
    <div className="act-strip" role="group" aria-label="실시간 활동">
      <span className="act-dot" aria-hidden="true" />
      <div className="act-view">
        <div className={cn('act-line', out && 'out')} aria-live="off">
          <b>{line.author}</b> <span className="act-sep">·</span> {line.body}
          {line.em ? (
            <>
              {' '}
              <em
                className={cn(
                  'num',
                  line.tone === 'up' && 'up',
                  line.tone === 'down' && 'down',
                )}
              >
                {line.em}
              </em>
            </>
          ) : null}
          {line.tail ? <> {line.tail}</> : null}
        </div>
      </div>
    </div>
  )
}
