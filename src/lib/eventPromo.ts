/**
 * Groon v0.18.2 — 첫 진입 이벤트 배너 모달 노출 규칙.
 *
 *  · 하루 1회: localStorage `tcapp.eventModalHideDate.v1` 에 오늘 로컬 날짜(YYYY-MM-DD)를
 *    저장하면 그날은 다시 뜨지 않는다. 다음 날이 되면 값이 달라져 다시 한 번 뜬다.
 *  · OAuth 콜백·에러 파라미터(`code=`, `error=`, `oauth=`)가 붙은 주소로 돌아왔을 때는
 *    로그인 처리·에러 토스트에 방해되지 않도록 띄우지 않는다.
 *  · 이미 다른 시트/모달이 열려 있으면 띄우지 않는다.
 */

export const EVENT_MODAL_HIDE_KEY = 'tcapp.eventModalHideDate.v1'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function safeStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** 로컬 시간대 기준 `YYYY-MM-DD`. UTC 로 끊으면 한국 밤 10시 이후가 다음 날이 된다. */
export function localDateKey(now: Date = new Date()): string {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 인증 콜백·에러 주소인지 — `code=` · `error=` · `oauth=` (해시 콜백 포함). */
export function hasAuthCallbackParams(search: string, hash: string): boolean {
  const probe = `${search ?? ''}&${hash ?? ''}`
  return /(?:^|[?&#])(?:code|error|oauth)(?:_[A-Za-z0-9_-]+)?=/i.test(probe)
}

export function readEventModalHideDate(storage: StorageLike | null = safeStorage()): string | null {
  try {
    const raw = storage?.getItem(EVENT_MODAL_HIDE_KEY)
    return raw && raw.trim() ? raw.trim() : null
  } catch {
    return null
  }
}

export function writeEventModalHideDate(
  day: string = localDateKey(),
  storage: StorageLike | null = safeStorage(),
): boolean {
  try {
    if (!storage) return false
    storage.setItem(EVENT_MODAL_HIDE_KEY, day)
    return true
  } catch {
    return false
  }
}

export interface EventPromoGate {
  storage?: StorageLike | null
  now?: Date
  search?: string
  hash?: string
  /** 다른 시트·모달이 이미 열려 있는지 */
  anySheetOpen?: boolean
}

/**
 * 첫 진입 배너 모달을 지금 띄워야 하는지.
 *  - 이미 다른 시트가 열려 있으면 false
 *  - 인증 콜백/에러 파라미터가 있으면 false
 *  - 오늘 날짜가 저장된 '오늘 하루 보지 않기' 날짜와 같으면 false
 */
export function shouldShowEventPromo(gate: EventPromoGate = {}): boolean {
  const storage = gate.storage === undefined ? safeStorage() : gate.storage
  const now = gate.now ?? new Date()
  const search = gate.search ?? (typeof location === 'undefined' ? '' : location.search)
  const hash = gate.hash ?? (typeof location === 'undefined' ? '' : location.hash)
  if (gate.anySheetOpen) return false
  if (hasAuthCallbackParams(search, hash)) return false
  return readEventModalHideDate(storage) !== localDateKey(now)
}

/** `오늘 하루 보지 않기` — 오늘 로컬 날짜를 저장한다. */
export function hideEventPromoForToday(now: Date = new Date(), storage: StorageLike | null = safeStorage()): boolean {
  return writeEventModalHideDate(localDateKey(now), storage)
}
