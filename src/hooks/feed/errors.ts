/** 피드 보내기 실패 해석 — 토스트·로그인 요청 이벤트. */
import { supabase } from '../../lib/supabase'

export function notifyError(message: string): void {
  console.error('[useFeed]', message)
  try {
    window.dispatchEvent(new CustomEvent('tcapp:toast', { detail: { message, type: 'error' } }))
  } catch {
    /* ignore */
  }
}

/** 디스코드 로그인이 필요하다는 신호 — App 이 로그인 시트를 연다. */
export function requestLogin(): void {
  try {
    window.dispatchEvent(new CustomEvent('tcapp:auth-required'))
  } catch {
    /* ignore */
  }
}

export interface SendFailure {
  /** 사용자에게 그대로 보여 줄 한 문장. */
  text: string
  /** 토큰/권한 문제라 닉네임을 다시 심으면 풀릴 수 있다. */
  auth: boolean
  /** 로그인 자체가 없거나 만료됐다 — 로그인 시트를 열어도 되는 경우. */
  relogin: boolean
  /** 연결 문제라 한 번 더 시도할 만하다. */
  transient: boolean
}

/**
 * 보내기 실패를 사람이 읽을 수 있는 문장으로 바꾼다.
 *
 * supabase-js 는 실패를 항상 `Error` 로 주지 않는다 — 네트워크가 끊기면
 * `{message: 'TypeError: Failed to fetch'}` 같은 **평범한 객체**로, 응답이 JSON 이 아니면
 * `{message: '<html>…'}` 로 돌려준다. 그걸 `instanceof Error` 로만 판단하면
 * 화면에는 아무 정보 없는 "알 수 없는 오류"만 남는다(12-15 실제 사용자 화면).
 */
export function describeError(error: unknown): SendFailure {
  const detail = (error ?? {}) as { message?: unknown; code?: unknown; hint?: unknown }
  const raw = typeof detail.message === 'string' ? detail.message : ''
  const code = typeof detail.code === 'string' ? detail.code : ''
  const message = raw.trim()
  const probe = `${message} ${code}`.toLowerCase()

  if (!message || /<html|<!doctype|<body|bad gateway|gateway time-?out|service unavailable/i.test(message)) {
    return { text: '서버가 응답하지 않았어요. 잠시 뒤 다시 보내 주세요', auth: false, relogin: false, transient: true }
  }
  if (/failed to fetch|load failed|networkerror|network error|fetch failed|err_internet|err_name_not_resolved|err_connection|offline|timeout/i.test(probe)) {
    return { text: '인터넷 연결이 끊겼어요. 연결을 확인하고 다시 보내 주세요', auth: false, relogin: false, transient: true }
  }
  if (/jwt|token|expired|401|pgrst30[0-9]|unauthorized/i.test(probe)) {
    return { text: '로그인이 만료됐어요. 디스코드로 다시 로그인해 주세요', auth: true, relogin: true, transient: false }
  }
  if (/42501|row-level security|permission denied|403/i.test(probe)) {
    // 로그인은 되어 있다 — 닉네임(토큰)만 어긋난 경우가 대부분이다.
    // 여기서 로그인 시트를 또 띄우면 이미 로그인한 사람에게 '디스코드로 시작하기'가 뜬다.
    return { text: '내 닉네임이 서버와 아직 안 맞아요. 잠시 뒤 다시 보내 주세요', auth: true, relogin: false, transient: false }
  }
  if (/char_length|too long|value too long|check constraint/i.test(probe)) {
    return { text: '내용이 너무 길어요. 조금 줄여 주세요', auth: false, relogin: false, transient: false }
  }
  return { text: message.slice(0, 160), auth: false, relogin: false, transient: false }
}

/** 지금 서버 세션이 살아 있는가 — 로그인 시트를 열어도 되는지 가르는 기준. */
export async function hasServerSession(): Promise<boolean> {
  if (!supabase) return false
  try {
    const { data } = await supabase.auth.getSession()
    return !!data.session
  } catch {
    return false
  }
}
