import type { TimeframeKey } from './types'

const SETTINGS_KEY = 'tcapp.settings.v1'

export interface Settings {
  /** Default timeframe the chart opens with. */
  timeframe: TimeframeKey
  showEma: boolean
  showRsi: boolean
  showLevels: boolean
  haptics: boolean
  sound: boolean
  signalPush: boolean
  followingOnly: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  timeframe: '15m',
  showEma: true,
  showRsi: true,
  showLevels: true,
  haptics: true,
  sound: false,
  signalPush: false,
  followingOnly: false,
}

const TIMEFRAMES: TimeframeKey[] = ['15m', '1h', '4h']

function isTimeframe(value: unknown): value is TimeframeKey {
  return typeof value === 'string' && (TIMEFRAMES as string[]).includes(value)
}

export function readSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS }
    const stored = parsed as Partial<Settings>
    return {
      timeframe: isTimeframe(stored.timeframe) ? stored.timeframe : DEFAULT_SETTINGS.timeframe,
      showEma: typeof stored.showEma === 'boolean' ? stored.showEma : DEFAULT_SETTINGS.showEma,
      showRsi: typeof stored.showRsi === 'boolean' ? stored.showRsi : DEFAULT_SETTINGS.showRsi,
      showLevels: typeof stored.showLevels === 'boolean' ? stored.showLevels : DEFAULT_SETTINGS.showLevels,
      haptics: typeof stored.haptics === 'boolean' ? stored.haptics : DEFAULT_SETTINGS.haptics,
      sound: typeof stored.sound === 'boolean' ? stored.sound : DEFAULT_SETTINGS.sound,
      signalPush: typeof stored.signalPush === 'boolean' ? stored.signalPush : DEFAULT_SETTINGS.signalPush,
      followingOnly:
        typeof stored.followingOnly === 'boolean' ? stored.followingOnly : DEFAULT_SETTINGS.followingOnly,
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function writeSettings(settings: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    /* ignore */
  }
}
