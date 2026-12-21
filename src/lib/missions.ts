/**
 * 오늘의 미션 — 지갑 탭 KST 하루 1회 +500P × 2.
 *
 *  ① predict : 5분 예측 1회 참여        → 오늘(KST) prediction_bets 에 내 베팅 ≥ 1
 *  ② feed    : 타점 또는 투표 1회        → 오늘(KST) 내 닉네임으로 올린 signal/poll ≥ 1
 *
 * 서버 지급은 `claim_daily_mission(mission_key)` RPC(security definer)가 다시 검증하고
 * `daily_mission_claims(discord_id, mission_key, claim_day)` 기본키로 중복을 막는다.
 * 이 파일은 화면 판정·KST 날짜 계산·로컬 폴백 저장소를 담당하는 순수 모듈이다.
 */
import type { FeedItem } from './types'
import type { MyBet } from './predictions/types'

export const KST_OFFSET_MS = 9 * 60 * 60 * 1000
export const DAILY_MISSION_REWARD = 500
export const MISSION_STORAGE_KEY = 'groon.missions.v1'

export type MissionKey = 'predict' | 'feed'

export interface DailyMissionDef {
  key: MissionKey
  title: string
  reward: number
  hint: string
}

export const DAILY_MISSIONS: DailyMissionDef[] = [
  { key: 'predict', title: '5분 예측 1회 참여', reward: DAILY_MISSION_REWARD, hint: '예측 탭에서 위·아래에 베팅하면 완료' },
  { key: 'feed', title: '타점 또는 투표 1회', reward: DAILY_MISSION_REWARD, hint: '타점을 공유하거나 투표를 올리면 완료' },
]

export function missionDefOf(key: MissionKey): DailyMissionDef {
  return DAILY_MISSIONS.find((mission) => mission.key === key) ?? DAILY_MISSIONS[0]
}

/** KST 기준 오늘 날짜 키 — 'YYYY-MM-DD'. 서버 `claim_day`(date)와 같은 값. */
export function kstDayKey(now: number = Date.now()): string {
  const shifted = new Date(now + KST_OFFSET_MS)
  const year = shifted.getUTCFullYear()
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const day = String(shifted.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** KST 오늘 00:00 의 epoch ms — 오늘 완료했는지 판정하는 시작선. */
export function kstDayStart(now: number = Date.now()): number {
  const shifted = new Date(now + KST_OFFSET_MS)
  const utcMidnight = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate())
  return utcMidnight - KST_OFFSET_MS
}

export interface MissionInput {
  bets: MyBet[]
  feedItems: FeedItem[]
  myName: string
  now?: number
}

/** 서버 `claim_daily_mission` 검증과 같은 규칙 — 오늘(KST) 완료했는가. */
export function isMissionDone(key: MissionKey, input: MissionInput): boolean {
  const from = kstDayStart(input.now ?? Date.now())
  if (key === 'predict') {
    return input.bets.some((bet) => bet.createdAt >= from)
  }
  const me = input.myName.trim()
  if (!me) return false
  return input.feedItems.some(
    (item) => item.author === me && item.createdAt >= from && (item.kind === 'signal' || item.kind === 'poll'),
  )
}

export type MissionStatus = 'locked' | 'claimable' | 'claimed'

export function missionStatusOf(input: { done: boolean; claimed: boolean }): MissionStatus {
  if (input.claimed) return 'claimed'
  return input.done ? 'claimable' : 'locked'
}

/* ------------------------------------------------------------------ */
/* 로컬 폴백 저장소 — 서버가 없는/missing 인 환경에서 수령 표시만 유지    */
/* ------------------------------------------------------------------ */

interface LocalMissionStore {
  day: string
  keys: MissionKey[]
}

function safeStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function parseKeys(value: unknown): MissionKey[] {
  if (!Array.isArray(value)) return []
  return value.filter((key): key is MissionKey => key === 'predict' || key === 'feed')
}

export function readLocalMissionClaims(
  now: number = Date.now(),
  storage: Pick<Storage, 'getItem'> | null = safeStorage(),
): MissionKey[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(MISSION_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as Partial<LocalMissionStore> | null
    if (!parsed || parsed.day !== kstDayKey(now)) return []
    return [...new Set(parseKeys(parsed.keys))]
  } catch {
    return []
  }
}

export function writeLocalMissionClaim(
  key: MissionKey,
  now: number = Date.now(),
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage(),
): MissionKey[] {
  const current = readLocalMissionClaims(now, storage)
  const next = current.includes(key) ? current : [...current, key]
  if (!storage) return next
  try {
    const store: LocalMissionStore = { day: kstDayKey(now), keys: next }
    storage.setItem(MISSION_STORAGE_KEY, JSON.stringify(store))
  } catch {
    /* 저장이 막힌 브라우저: 이번 화면에서만 유지 */
  }
  return next
}

/** 지갑 '오늘의 미션' 한 줄 요약 — 헤더 `N/2 수령`. */
export function missionProgressOf(claimed: boolean[]): { claimed: number; total: number; label: string } {
  const total = DAILY_MISSIONS.length
  const count = claimed.filter(Boolean).length
  return { claimed: count, total, label: `${count}/${total} 수령` }
}
