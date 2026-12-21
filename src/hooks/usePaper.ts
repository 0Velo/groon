import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SignalItem } from '../lib/types'
import {
  PAPER_STORAGE_KEY,
  closePaperPosition,
  dismissPaperPosition,
  openPaperOf,
  openPaperPosition,
  readPaperPositions,
  writePaperPositions,
  type PaperPosition,
} from '../lib/paper'

export interface PaperState {
  positions: PaperPosition[]
  /** 진행 중 포지션 — 최신 진입순. */
  openList: PaperPosition[]
  /** 종료 기록 — 최신 종료순. */
  closedList: PaperPosition[]
  openFor: (signalId: string) => PaperPosition | null
  /** 1탭 모의 진입. 이미 따라타고 있으면 null. */
  open: (signal: SignalItem) => PaperPosition | null
  /** 그 순간의 가격으로 종료. 실패(이미 종료·가격 없음)면 null. */
  close: (id: string, price: number | undefined) => PaperPosition | null
  dismiss: (id: string) => void
  clearClosed: () => void
}

/** 모의 따라타기 상태 — localStorage 에 저장하고 다른 탭의 변경도 따라간다. */
export function usePaper(): PaperState {
  const [positions, setPositions] = useState<PaperPosition[]>(() => readPaperPositions())
  // 연달아 누르는 탭에서도 최신 목록을 바로 읽도록 state 와 함께 ref 도 들고 있는다.
  const ref = useRef<PaperPosition[]>(positions)
  const commitList = useCallback((next: PaperPosition[]) => {
    const saved = writePaperPositions(next)
    ref.current = saved
    setPositions(saved)
    return saved
  }, [])

  // 다른 탭에서 따라타거나 종료하면 이 화면도 맞춘다.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== PAPER_STORAGE_KEY) return
      const next = readPaperPositions()
      ref.current = next
      setPositions(next)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const openFor = useCallback((signalId: string) => openPaperOf(positions, signalId), [positions])

  const open = useCallback(
    (signal: SignalItem): PaperPosition | null => {
      const result = openPaperPosition(ref.current, signal)
      if (result.already) return null
      commitList(result.list)
      return result.position
    },
    [commitList],
  )

  const close = useCallback(
    (id: string, price: number | undefined): PaperPosition | null => {
      if (!price || !(price > 0)) return null
      const result = closePaperPosition(ref.current, id, price)
      if (!result.closed) return null
      commitList(result.list)
      return result.closed
    },
    [commitList],
  )

  const dismiss = useCallback(
    (id: string) => {
      commitList(dismissPaperPosition(ref.current, id))
    },
    [commitList],
  )

  const clearClosed = useCallback(() => {
    commitList(ref.current.filter((item) => item.status === 'open'))
  }, [commitList])

  const openList = useMemo(
    () =>
      positions
        .filter((item) => item.status === 'open')
        .sort((a, b) => b.createdAt - a.createdAt),
    [positions],
  )
  const closedList = useMemo(
    () =>
      positions
        .filter((item) => item.status === 'closed')
        .sort((a, b) => (b.closedAt ?? b.createdAt) - (a.closedAt ?? a.createdAt)),
    [positions],
  )

  return { positions, openList, closedList, openFor, open, close, dismiss, clearClosed }
}
