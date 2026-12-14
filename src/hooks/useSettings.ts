import { useCallback, useState } from 'react'
import { readSettings, writeSettings, type Settings } from '../lib/settings'

interface SettingsState {
  settings: Settings
  update: (patch: Partial<Settings>) => void
}

export function useSettings(): SettingsState {
  const [settings, setSettings] = useState<Settings>(() => readSettings())

  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch }
      writeSettings(next)
      return next
    })
  }, [])

  return { settings, update }
}
