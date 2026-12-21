import { useEffect, useState } from 'react'
import { detectClientMode, subscribeClientMode, type ClientMode } from '../lib/clientMode'

/** 지금 창의 접속 모드 — display-mode 가 바뀌면 다시 감지한다(v0.10.3). */
export function useClientMode(): ClientMode {
  const [mode, setMode] = useState<ClientMode>(() => detectClientMode())
  useEffect(() => subscribeClientMode(setMode), [])
  return mode
}
