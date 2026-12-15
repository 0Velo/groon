import type { TimeframeKey } from './types'
import { ALL_TIMEFRAME_KEYS, DEFAULT_VISIBLE_TIMEFRAMES, MAX_VISIBLE_TIMEFRAMES, MIN_VISIBLE_TIMEFRAMES } from './symbols'

const SETTINGS_KEY = 'tcapp.settings.v1'

/** 세부 알림 토글 키 (마스터 `notificationsEnabled` 아래 5종). */
export type NotifyKey = 'signalPush' | 'chatNotify' | 'predictNotify' | 'hitNotify' | 'mentionNotify'

export const NOTIFY_KEYS: NotifyKey[] = [
  'signalPush',
  'chatNotify',
  'predictNotify',
  'hitNotify',
  'mentionNotify',
]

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
  /** 알림 마스터 스위치 — 끄면 아래 세부 알림이 전부 멈춘다. */
  notificationsEnabled: boolean
  /** 새 타점 알림 (백그라운드 푸시). */
  signalPush: boolean
  /** 새 채팅 알림 — 다른 사람이 채팅을 올리면. */
  chatNotify: boolean
  /** 예측 정산 결과 알림 (인앱 토스트 + 백그라운드 푸시). */
  predictNotify: boolean
  /** 내 타점 익절·손절 도달 알림. */
  hitNotify: boolean
  /** 채팅 답장·멘션 알림. */
  mentionNotify: boolean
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
  notificationsEnabled: true,
  signalPush: true,
  chatNotify: true,
  predictNotify: true,
  hitNotify: true,
  mentionNotify: true,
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

/** 저장된 값이 boolean 이면 그대로, 아니면 기본값. 예전 저장본(signalPush 없음)도 읽힌다. */
function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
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
      showEma: boolOr(stored.showEma, DEFAULT_SETTINGS.showEma),
      showRsi: boolOr(stored.showRsi, DEFAULT_SETTINGS.showRsi),
      showLevels: boolOr(stored.showLevels, DEFAULT_SETTINGS.showLevels),
      haptics: boolOr(stored.haptics, DEFAULT_SETTINGS.haptics),
      sound: boolOr(stored.sound, DEFAULT_SETTINGS.sound),
      notificationsEnabled: boolOr(stored.notificationsEnabled, DEFAULT_SETTINGS.notificationsEnabled),
      signalPush: boolOr(stored.signalPush, DEFAULT_SETTINGS.signalPush),
      chatNotify: boolOr(stored.chatNotify, DEFAULT_SETTINGS.chatNotify),
      predictNotify: boolOr(stored.predictNotify, DEFAULT_SETTINGS.predictNotify),
      hitNotify: boolOr(stored.hitNotify, DEFAULT_SETTINGS.hitNotify),
      mentionNotify: boolOr(stored.mentionNotify, DEFAULT_SETTINGS.mentionNotify),
      followingOnly: boolOr(stored.followingOnly, DEFAULT_SETTINGS.followingOnly ?? false),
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

/** 이 기기에서 알림이 실제로 어떻게 막혀 있는지 — 설정 화면 힌트용. */
export type PushPermission = 'unsupported' | 'default' | 'granted' | 'denied'

export function readPushPermission(): PushPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  const permission = window.Notification.permission
  if (permission === 'granted') return 'granted'
  if (permission === 'denied') return 'denied'
  return 'default'
}
