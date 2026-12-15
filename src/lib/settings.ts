import type { TimeframeKey } from './types'
import { ALL_TIMEFRAME_KEYS, DEFAULT_VISIBLE_TIMEFRAMES, MAX_VISIBLE_TIMEFRAMES, MIN_VISIBLE_TIMEFRAMES } from './symbols'

const SETTINGS_KEY = 'tcapp.settings.v1'

export interface Settings {
  /** Default timeframe the chart opens with. */
  timeframe: TimeframeKey
  /** Timeframes shown in the chart bar (3-8, ordered shortest first). */
  visibleTimeframes: TimeframeKey[]
  showEma: boolean
  showRsi: boolean
  showLevels: boolean
  haptics: boolean
  sound: boolean
  signalPush: boolean
  /** 예전 '팔로우한 트레이더만' 토글 — 피드의 팔로잉 탭이 대신한다(12-15 제거). 저장된 값은 무시. */
  followingOnly?: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  timeframe: '15m',
  visibleTimeframes: [...DEFAULT_VISIBLE_TIMEFRAMES],
  showEma: true,
  showRsi: true,
  showLevels: true,
  haptics: true,
  sound: false,
  signalPush: false,
  followingOnly: false,
}

function isTimeframe(value: unknown): value is TimeframeKey {
  return typeof value === 'string' && (ALL_TIMEFRAME_KEYS as string[]).includes(value)
}

export function sanitizeVisibleTimeframes(value: unknown): TimeframeKey[] {
  if (!Array.isArray(value)) return [...DEFAULT_VISIBLE_TIMEFRAMES]
  const picked = ALL_TIMEFRAME_KEYS.filter((key) => value.includes(key))
  if (picked.length < MIN_VISIBLE_TIMEFRAMES) return [...DEFAULT_VISIBLE_TIMEFRAMES]
  return picked.slice(0, MAX_VISIBLE_TIMEFRAMES)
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
      visibleTimeframes: sanitizeVisibleTimeframes(stored.visibleTimeframes),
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
