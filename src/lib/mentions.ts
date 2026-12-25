/**
 * Groon v0.19.4 — @유저 멘션 (순수 모듈).
 *
 *  · 디렉터리: 피드·접속자·댓글에서 이미 알고 있는 유저를 중복 제거하고 최근 활동순으로.
 *  · 자동완성: 커서 바로 앞의 `@질의` 토큰을 읽어 안전한 닉네임만 대소문자 무시로 거른다.
 *  · 렌더링: 본문을 텍스트/멘션 세그먼트로 쪼갠다 — 화면은 이 조각을 React 텍스트 노드로만
 *    그리므로 HTML 주입 경로가 아예 없다.
 *  · 서버 스키마·Edge Function 변경 없음 — 기존 메시지 텍스트 안의 `@닉네임` 만 해석한다.
 */

export interface MentionUser {
  /** 앱에서 쓰는 식별자 = 닉네임(멘션 토큰이 된다). */
  name: string
  avatarUrl?: string | null
  /** 최근 활동 시각(ms) — 자동완성 정렬 우선순위. */
  lastAt?: number
  userId?: string | null
  isAdmin?: boolean
  isMember?: boolean | null
  isSelf?: boolean
}

export interface MentionQuery {
  /** `@` 의 위치. */
  start: number
  /** 커서(질의 끝) 위치. */
  end: number
  /** `@` 뒤의 질의 문자열(빈 문자열 가능). */
  query: string
}

export interface MentionSegment {
  kind: 'text' | 'mention'
  text: string
  /** mention 세그먼트 — 디렉터리의 표준 닉네임. */
  name?: string
  /** 내 닉네임이 멘션됐는지. */
  isSelf?: boolean
}

export const MENTION_LIMIT = 6
export const MENTION_NAME_MAX = 32
export const MENTION_TEXT_MAX = 280

/** 닉네임으로 멘션할 수 있는 형태 — 한글·영문·숫자·`_`·`-` 만, 공백·`@`·문장부호 없음. */
const SAFE_NAME_RE = /^[\p{L}\p{N}_-]+$/u
/** 멘션 토큰을 끝내는 문자 — 공백과 문장부호. */
const STOP_RE = /[\s.,!?;:()[\]{}<>"'`~@]/u
/** 커서에서 뒤로 훑을 때의 경계 — `@` 는 토큰의 시작이므로 여기서 멈추지 않는다. */
const BACK_STOP_RE = /[\s.,!?;:()[\]{}<>"'`~]/u
const WORD_CHAR_RE = /[\p{L}\p{N}_]/u

export function isValidMentionName(name: string): boolean {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  if (!trimmed || trimmed.length > MENTION_NAME_MAX) return false
  return SAFE_NAME_RE.test(trimmed)
}

/**
 * 여러 출처(피드·접속자·댓글)의 유저를 하나의 디렉터리로.
 * 닉네임은 대소문자 무시로 중복 제거하고, 최근 활동 시각이 가장 늦은 정보를 남긴다.
 */
export function buildMentionDirectory(entries: MentionUser[]): MentionUser[] {
  const byKey = new Map<string, MentionUser>()
  for (const entry of entries) {
    if (!entry || typeof entry.name !== 'string') continue
    const name = entry.name.trim()
    if (!isValidMentionName(name)) continue
    const key = name.toLowerCase()
    const prev = byKey.get(key)
    if (!prev) {
      byKey.set(key, { ...entry, name, lastAt: entry.lastAt ?? 0 })
      continue
    }
    const newer = (entry.lastAt ?? 0) > (prev.lastAt ?? 0)
    const merged: MentionUser = {
      name: prev.name,
      avatarUrl: entry.avatarUrl ?? prev.avatarUrl ?? null,
      lastAt: Math.max(prev.lastAt ?? 0, entry.lastAt ?? 0),
      userId: entry.userId ?? prev.userId ?? null,
      isAdmin: entry.isAdmin === true || prev.isAdmin === true,
      isMember: entry.isMember ?? prev.isMember ?? null,
      isSelf: entry.isSelf === true || prev.isSelf === true,
    }
    if (newer && entry.name.trim() === name) merged.name = name
    byKey.set(key, merged)
  }
  return [...byKey.values()].sort(
    (a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0) || a.name.localeCompare(b.name, 'ko'),
  )
}

/** 질의로 디렉터리를 거른다 — 대소문자 무시 부분 일치, 최근 활동순 우선, 최대 limit 명. */
export function filterMentionUsers(users: MentionUser[], query: string, limit = MENTION_LIMIT): MentionUser[] {
  const q = (query ?? '').trim().toLowerCase()
  const matched = q ? users.filter((user) => user.name.toLowerCase().includes(q)) : users.slice()
  matched.sort((a, b) => {
    const recency = (b.lastAt ?? 0) - (a.lastAt ?? 0)
    if (recency) return recency
    const aPrefix = a.name.toLowerCase().startsWith(q) ? 0 : 1
    const bPrefix = b.name.toLowerCase().startsWith(q) ? 0 : 1
    if (aPrefix !== bPrefix) return aPrefix - bPrefix
    return a.name.localeCompare(b.name, 'ko')
  })
  return matched.slice(0, Math.max(0, limit))
}

/**
 * 커서 바로 앞에 열려 있는 `@질의` 토큰. 없으면 null.
 * `@` 는 문자열 시작이나 단어 문자가 아닌 문자 뒤에서만 시작한다(이메일 `a@b` 는 제외).
 */
export function activeMentionQuery(text: string, caret: number): MentionQuery | null {
  if (typeof text !== 'string' || !text) return null
  const pos = Math.max(0, Math.min(Number.isFinite(caret) ? caret : text.length, text.length))
  let start = pos
  while (start > 0 && !BACK_STOP_RE.test(text[start - 1])) start -= 1
  const token = text.slice(start, pos)
  if (!token.startsWith('@')) return null
  const query = token.slice(1)
  if (query.length > MENTION_NAME_MAX) return null
  if (query.includes('@')) return null
  if (!/^[\p{L}\p{N}_-]*$/u.test(query)) return null
  return { start, end: pos, query }
}

/** 자동완성에서 고른 닉네임을 `@닉네임 ` 로 끼워 넣고 커서를 그 뒤로 옮긴다. */
export function applyMention(
  text: string,
  query: Pick<MentionQuery, 'start' | 'end'>,
  name: string,
  maxLength = MENTION_TEXT_MAX,
): { text: string; caret: number } {
  const display = name.trim()
  const before = text.slice(0, query.start)
  const after = text.slice(query.end)
  const token = `@${display} `
  let next = `${before}${token}${after}`
  if (next.length > maxLength) next = next.slice(0, maxLength)
  const caret = Math.min(before.length + token.length, next.length)
  return { text: next, caret }
}

/**
 * 본문을 텍스트/멘션 조각으로 나눈다. 디렉터리에 있는 닉네임과 정확히(대소문자 무시)
 * 맞는 토큰만 멘션으로 보고, 모르는 `@단어` 는 평범한 텍스트로 남긴다.
 * 반환값의 text 는 원문 그대로라 React 텍스트 노드로 렌더하면 HTML 주입이 불가능하다.
 */
export function parseMentionSegments(text: string, users: MentionUser[], me?: string): MentionSegment[] {
  if (typeof text !== 'string' || !text) return []
  const lookup = new Map<string, MentionUser>()
  for (const user of users ?? []) {
    if (!user || !isValidMentionName(user.name)) continue
    const name = user.name.trim()
    const key = name.toLowerCase()
    if (!lookup.has(key)) lookup.set(key, { ...user, name })
  }
  if (!lookup.size) return [{ kind: 'text', text }]
  const meKey = (me ?? '').trim().toLowerCase()

  const out: MentionSegment[] = []
  const pushText = (value: string) => {
    if (!value) return
    const last = out[out.length - 1]
    if (last && last.kind === 'text') last.text += value
    else out.push({ kind: 'text', text: value })
  }

  let index = 0
  let textStart = 0
  while (index < text.length) {
    if (text[index] !== '@') {
      index += 1
      continue
    }
    const prev = index > 0 ? text[index - 1] : ''
    if (prev && WORD_CHAR_RE.test(prev)) {
      index += 1
      continue
    }
    let end = index + 1
    while (end < text.length && end - (index + 1) < MENTION_NAME_MAX && !STOP_RE.test(text[end])) end += 1
    const token = text.slice(index + 1, end)
    const hit = token ? lookup.get(token.toLowerCase()) : undefined
    if (!hit) {
      index += 1
      continue
    }
    pushText(text.slice(textStart, index))
    const display = hit.name.trim()
    out.push({
      kind: 'mention',
      text: `@${display}`,
      name: display,
      isSelf: hit.isSelf === true || (!!meKey && display.toLowerCase() === meKey),
    })
    index = end
    textStart = end
  }
  pushText(text.slice(textStart))
  return out
}

/** 본문이 나를 멘션했는지 — 가벼운 강조 표시용. */
export function mentionsMe(text: string, users: MentionUser[], me?: string): boolean {
  if (!me) return false
  const segments = parseMentionSegments(text, users, me)
  return segments.some((segment) => segment.kind === 'mention' && segment.isSelf === true)
}
