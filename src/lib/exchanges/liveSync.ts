/**
 * Groon v0.12.2 — blofin-sync 포지션 주기 동기화 조건.
 *
 *  · BloFin 연동(connected) + 지갑/피드 화면 활성(active) + 문서 보임(!hidden)
 *    + 열린 포지션 1개 이상(positionCount > 0) 일 때만 폴링한다.
 *  · 미연동·포지션 0건·백그라운드(document.hidden)에서는 요청 0건(낭비 0).
 *  · 간격은 20초(15~30초 범위). 탭이 다시 보이거나 포커스를 받으면 즉시 1회.
 */

/** 정기 포지션 동기화 간격 — BloFin API 제한을 넘지 않는 선(15~30초). */
export const BLOFIN_POLL_INTERVAL_MS = 20_000
export const BLOFIN_MIN_POLL_MS = 15_000
export const BLOFIN_MAX_POLL_MS = 30_000
/** 탭 포커스 시 즉시 동기화하되, 직전 동기화와 너무 붙으면 건너뛴다. */
export const BLOFIN_FOCUS_MIN_GAP_MS = 5_000

export interface BloFinSyncConditions {
  /** BloFin 연동 상태(connected). */
  connected: boolean
  /** 열린 포지션 수. */
  positionCount: number
  /** 지갑 탭 또는 피드 탭이 보이고 있는가. */
  active: boolean
  /** document.hidden — 백그라운드면 멈춘다. */
  hidden: boolean
}

export function shouldPollBloFinSync(c: BloFinSyncConditions): boolean {
  return c.connected && c.active && !c.hidden && c.positionCount > 0
}

/** 다음 동기화까지 남은 ms — 폴링하지 않으면 null. */
export function nextBloFinSyncDelay(
  c: BloFinSyncConditions,
  lastSyncAt: number,
  now: number,
  intervalMs: number = BLOFIN_POLL_INTERVAL_MS,
): number | null {
  if (!shouldPollBloFinSync(c)) return null
  const elapsed = Math.max(0, now - lastSyncAt)
  return Math.max(0, intervalMs - elapsed)
}

/** 탭 포커스/가시성 복귀 시 즉시 동기화할지. */
export function shouldSyncOnFocus(
  c: BloFinSyncConditions,
  lastSyncAt: number,
  now: number,
  minGapMs: number = BLOFIN_FOCUS_MIN_GAP_MS,
): boolean {
  if (!shouldPollBloFinSync(c)) return false
  return Math.max(0, now - lastSyncAt) >= minGapMs
}

/** 탭을 벗어나거나 숨겨졌을 때 예약 타이머를 멈춰야 하는지. */
export function shouldPauseBloFinSync(c: Pick<BloFinSyncConditions, 'active' | 'hidden'>): boolean {
  return !c.active || c.hidden
}
