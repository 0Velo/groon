import { useCallback, useEffect, useRef, useState } from 'react'
import {
  MAX_DRAWINGS,
  type Drawing,
  type DrawTool,
  loadDrawings,
  saveDrawings,
} from '../lib/chartDrawings'

interface DrawState {
  instId: string
  drawings: Drawing[]
  tool: DrawTool
  /** Size of the per-coin undo stack — 0 disables 되돌리기. */
  undoDepth: number
}

const UNDO_LIMIT = 60

export interface ChartDrawings {
  tool: DrawTool
  drawings: Drawing[]
  canUndo: boolean
  setTool: (tool: DrawTool) => void
  addDrawing: (drawing: Drawing) => void
  eraseDrawing: (id: string) => void
  /** Snapshot before a drag/resize so one 되돌리기 undoes the whole drag. */
  beginEdit: () => void
  /** Live drag update — replaces the shape without pushing history. */
  editDrawing: (drawing: Drawing) => void
  undo: () => void
  clearAll: () => void
}

/** Per-coin chart drawings: state here, persistence in localStorage. */
export function useChartDrawings(instId: string): ChartDrawings {
  const [state, setState] = useState<DrawState>(() => ({
    instId,
    drawings: loadDrawings(instId),
    tool: 'move',
    undoDepth: 0,
  }))
  const stateRef = useRef(state)
  stateRef.current = state
  const historyRef = useRef<{ instId: string; stack: Drawing[][] }>({ instId, stack: [] })

  // Switching coins mid-render: swap to that coin's own shapes and stack.
  if (state.instId !== instId) {
    historyRef.current = { instId, stack: [] }
    const next: DrawState = { instId, drawings: loadDrawings(instId), tool: 'move', undoDepth: 0 }
    stateRef.current = next
    setState(next)
  }

  useEffect(() => {
    saveDrawings(state.instId, state.drawings)
  }, [state.instId, state.drawings])

  const commit = useCallback((drawings: Drawing[], pushHistory: boolean) => {
    const current = stateRef.current
    if (pushHistory) {
      const stack = historyRef.current.stack
      stack.push(current.drawings)
      if (stack.length > UNDO_LIMIT) stack.shift()
    }
    const next: DrawState = {
      ...current,
      drawings,
      undoDepth: historyRef.current.stack.length,
    }
    stateRef.current = next
    setState(next)
  }, [])

  const setTool = useCallback((tool: DrawTool) => {
    const current = stateRef.current
    if (current.tool === tool) return
    const next: DrawState = { ...current, tool }
    stateRef.current = next
    setState(next)
  }, [])

  const addDrawing = useCallback(
    (drawing: Drawing) => {
      const drawings = [...stateRef.current.drawings, drawing].slice(-MAX_DRAWINGS)
      commit(drawings, true)
    },
    [commit],
  )

  const eraseDrawing = useCallback(
    (id: string) => {
      const drawings = stateRef.current.drawings
      if (!drawings.some((drawing) => drawing.id === id)) return
      commit(
        drawings.filter((drawing) => drawing.id !== id),
        true,
      )
    },
    [commit],
  )

  const undo = useCallback(() => {
    const stack = historyRef.current.stack
    const previous = stack.pop()
    if (!previous) return
    commit(previous, false)
  }, [commit])

  /** Remember the current shapes once, before a drag starts moving them. */
  const beginEdit = useCallback(() => {
    const stack = historyRef.current.stack
    stack.push(stateRef.current.drawings)
    if (stack.length > UNDO_LIMIT) stack.shift()
    const next: DrawState = { ...stateRef.current, undoDepth: stack.length }
    stateRef.current = next
    setState(next)
  }, [])

  /** Drag frame: swap the shape in place, no history entry. */
  const editDrawing = useCallback((drawing: Drawing) => {
    const current = stateRef.current
    if (!current.drawings.some((item) => item.id === drawing.id)) return
    const next: DrawState = {
      ...current,
      drawings: current.drawings.map((item) => (item.id === drawing.id ? drawing : item)),
    }
    stateRef.current = next
    setState(next)
  }, [])

  const clearAll = useCallback(() => {
    if (!stateRef.current.drawings.length) return
    commit([], true)
  }, [commit])

  return {
    tool: state.tool,
    drawings: state.drawings,
    canUndo: state.undoDepth > 0,
    setTool,
    addDrawing,
    eraseDrawing,
    beginEdit,
    editDrawing,
    undo,
    clearAll,
  }
}
