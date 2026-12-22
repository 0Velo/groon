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

/* ------------------------------------------------------------------ */
/* v0.14.0 — 열린 포지션이 없어도 연동 계정의 신규 체결을 감지한다          */
/* ------------------------------------------------------------------ */

/** 포지션 0건일 때 신규 체결 감지 폴링 간격 — 30초(15~60초 범위 유지). */
export const BLOFIN_FILL_WATCH_MS = 30_000

export interface BloFinFillWatchConditions {
  connected: boolean
  active: boolean
  hidden: boolean
}

/** 연동 + 화면 활성 + 문서 보임이면 신규 체결 감지 폴링을 돌린다(포지션 유무 무관). */
export function shouldWatchBloFinFills(c: BloFinFillWatchConditions): boolean {
  return c.connected && c.active && !c.hidden
}

/** 다음 신규 체결 감지 동기화까지 남은 ms — 감시하지 않으면 null. */
export function nextBloFinFillWatchDelay(
  c: BloFinFillWatchConditions,
  lastSyncAt: number,
  now: number,
  intervalMs: number = BLOFIN_FILL_WATCH_MS,
): number | null {
  if (!shouldWatchBloFinFills(c)) return null
  const elapsed = Math.max(0, now - lastSyncAt)
  return Math.max(0, intervalMs - elapsed)
}

/** 탭 포커스/가시성 복귀 시 신규 체결 감지를 위해 즉시 동기화할지. */
export function shouldWatchFillsOnFocus(
  c: BloFinFillWatchConditions,
  lastSyncAt: number,
  now: number,
  minGapMs: number = BLOFIN_FOCUS_MIN_GAP_MS,
): boolean {
  if (!shouldWatchBloFinFills(c)) return false
  return Math.max(0, now - lastSyncAt) >= minGapMs
}

/** 현재 조건에 맞는 폴링 간격 — 포지션이 있으면 20초 PnL 폴링, 없으면 30초 체결 감시. */
export function bloFinPollIntervalMs(positionCount: number): number {
  return positionCount > 0 ? BLOFIN_POLL_INTERVAL_MS : BLOFIN_FILL_WATCH_MS
}
