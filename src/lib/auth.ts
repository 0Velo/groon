/**
 * Groon accounts.
 *
 * Supabase env vars set  -> server accounts (Supabase Auth, real email +
 * password + nickname metadata). 노인증: no email/phone verification —
 * the dashboard "Confirm email" toggle must be OFF so signup logs in
 * immediately. Env vars missing -> previous device-only localStorage
 * accounts, so the app never crashes without a backend.
 */
import type { User } from '@supabase/supabase-js'
import { isUniqueViolation, syncOwnProfile } from './admin'
import { isNicknameTaken } from './avatarRemote'
import { authRemember, setAuthRemember, supabase } from './supabase'

const ACCOUNTS_KEY = 'tcapp.accounts.v1'
const SESSION_KEY = 'tcapp.session.v1'

export const PASSWORD_MIN = 8
export const NICKNAME_MIN = 2
export const NICKNAME_MAX = 12

/**
 * 닉네임 정규화 — **자른 뒤에 다시 trim** 한다.
 *
 * `trim().slice(0, 12)` 는 12번째 글자가 공백이면 **끝 공백이 남는다**
 * (예: 디스코드 global_name ': ᴡᴏʀʀʏ_ᴇ ᝣ [ 프필…' → ': ᴡᴏʀʀʏ_ᴇ ᝣ ').
 * 그 값이 JWT(user_metadata.nickname)에 실리고 앱은 trim 한 이름으로 글을 써서
 * feed_items INSERT RLS(`jwt nickname = author`)가 42501 로 거부됐다.
 */
export function normalizeNickname(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, NICKNAME_MAX).trim() : ''
}

export interface Session {
  email: string
  nickname: string
  createdAt: number
  /** true: kept after the tab closes (localStorage) · false: this tab only */
  remember: boolean
  /** 디스코드 로그인: 숫자 ID (provider_id / sub). 로컬 모드에서는 null. */
  discordId?: string | null
  /** 디스코드 username (the_d0rian …). 어드민 판정에 쓴다. */
  discordUsername?: string | null
  /** 디스코드 프로필 사진 URL (cdn.discordapp.com). */
  avatarUrl?: string | null
}

interface Account {
  email: string
  digest: string
  nickname: string
  createdAt: number
  lastSeenAt?: number
}

export interface LocalMember {
  email: string
  nickname: string
  createdAt: number
  lastSeenAt: number | null
}

/** Local-mode member list for the admin panel (never exposes digests). */
export function listLocalMembers(): LocalMember[] {
  return readAccounts()
    .map((account) => ({
      email: account.email,
      nickname: account.nickname,
      createdAt: account.createdAt,
      lastSeenAt: account.lastSeenAt ?? null,
    }))
    .sort((a, b) => b.createdAt - a.createdAt)
}

export type AuthError =
  | 'EMAIL_TAKEN'
  | 'NICKNAME_TAKEN'
  | 'NO_ACCOUNT'
  | 'BAD_PASSWORD'
  | 'STORAGE'
  | 'INVALID_CREDENTIALS'
  | 'CONFIRM_EMAIL'
  | 'RATE_LIMIT'
  | 'NETWORK'

export interface AuthResult {
  session?: Session
  error?: AuthError
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

/** Small non-cryptographic digest — enough to keep a demo password off disk. */
function digestOf(email: string, password: string): string {
  const source = `${normalizeEmail(email)}\u0000${password}\u0000tcapp`
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0
    h2 = Math.imul(h2 + code, 0x85ebca6b) >>> 0
    h2 ^= h2 >>> 13
  }
  return `${h1.toString(36)}${h2.toString(36)}`
}

function readAccounts(): Account[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is Account =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as Account).email === 'string' &&
        typeof (item as Account).digest === 'string' &&
        typeof (item as Account).nickname === 'string',
    )
  } catch {
    return []
  }
}

function writeAccounts(accounts: Account[]): boolean {
  try {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts))
    return true
  } catch {
    return false
  }
}

export function readSession(): Session | null {
  const stores = [localStorage, sessionStorage]
  for (const store of stores) {
    try {
      const raw = store.getItem(SESSION_KEY)
      if (!raw) continue
      const parsed: unknown = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object') continue
      const session = parsed as Session
      if (typeof session.email !== 'string' || typeof session.nickname !== 'string') continue
      return session
    } catch {
      /* try the next store */
    }
  }
  return null
}

function writeSession(session: Session): void {
  const target = session.remember ? localStorage : sessionStorage
  const other = session.remember ? sessionStorage : localStorage
  try {
    other.removeItem(SESSION_KEY)
  } catch {
    /* ignore */
  }
  try {
    target.setItem(SESSION_KEY, JSON.stringify(session))
  } catch {
    /* storage blocked: keep the in-memory session only */
  }
}

export function clearSession(): void {
  for (const store of [localStorage, sessionStorage]) {
    try {
      store.removeItem(SESSION_KEY)
    } catch {
      /* ignore */
    }
  }
}

/** Local-mode nickname uniqueness (case-insensitive), optionally excluding one account. */
export function isLocalNicknameTaken(nickname: string, excludeEmail?: string): boolean {
  const target = nickname.trim().toLowerCase()
  return readAccounts().some(
    (account) => account.nickname.trim().toLowerCase() === target && account.email !== excludeEmail,
  )
}

function signUpLocal(input: {
  email: string
  password: string
  nickname: string
  remember: boolean
}): AuthResult {
  const email = normalizeEmail(input.email)
  const nickname = normalizeNickname(input.nickname)
  const accounts = readAccounts()
  if (accounts.some((account) => account.email === email)) return { error: 'EMAIL_TAKEN' }
  if (isLocalNicknameTaken(nickname)) return { error: 'NICKNAME_TAKEN' }

  const account: Account = {
    email,
    digest: digestOf(email, input.password),
    nickname,
    createdAt: Date.now(),
    lastSeenAt: Date.now(),
  }
  if (!writeAccounts([...accounts, account])) return { error: 'STORAGE' }

  const session: Session = { email, nickname, createdAt: account.createdAt, remember: input.remember }
  writeSession(session)
  return { session }
}

function signInLocal(input: { email: string; password: string; remember: boolean }): AuthResult {
  const email = normalizeEmail(input.email)
  const account = readAccounts().find((item) => item.email === email)
  if (!account) return { error: 'NO_ACCOUNT' }
  if (account.digest !== digestOf(email, input.password)) return { error: 'BAD_PASSWORD' }
  writeAccounts(
    readAccounts().map((item) => (item.email === email ? { ...item, lastSeenAt: Date.now() } : item)),
  )

  const session: Session = { email, nickname: account.nickname, createdAt: account.createdAt, remember: input.remember }
  writeSession(session)
  return { session }
}

function signOutLocal(): void {
  clearSession()
}

/** Renames the signed-in local account; duplicate nicknames are blocked. */
function renameLocalAccount(session: Session, nickname: string): AuthResult {
  const trimmed = normalizeNickname(nickname)
  if (!trimmed) return { session }
  if (isLocalNicknameTaken(trimmed, session.email)) return { error: 'NICKNAME_TAKEN' }
  const accounts = readAccounts().map((account) =>
    account.email === session.email ? { ...account, nickname: trimmed } : account,
  )
  if (!writeAccounts(accounts)) return { error: 'STORAGE' }
  const next: Session = { ...session, nickname: trimmed }
  writeSession(next)
  return { session: next }
}

/* ------------------------------------------------------------------ */
/* Server accounts (Supabase Auth) — used when env vars are present.  */
/* ------------------------------------------------------------------ */

function metaText(meta: Record<string, unknown>, key: string): string | null {
  const value = meta[key]
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/**
 * Discord OAuth metadata from Supabase:
 * { provider_id | sub, user_name, preferred_username, full_name, name,
 *   avatar_url, custom_claims: { global_name } }
 */
function discordOf(user: User): { discordId: string | null; discordUsername: string | null } {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>
  const provider = (user.app_metadata as { provider?: unknown } | undefined)?.provider
  const isDiscord = provider === 'discord' || meta.provider_id !== undefined || meta.iss !== undefined
  if (!isDiscord) return { discordId: null, discordUsername: null }
  return {
    discordId: metaText(meta, 'provider_id') ?? metaText(meta, 'sub'),
    discordUsername: metaText(meta, 'user_name') ?? metaText(meta, 'preferred_username'),
  }
}

function customClaimsOf(user: Pick<User, 'user_metadata'>): Record<string, unknown> {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>
  return (typeof meta.custom_claims === 'object' && meta.custom_claims
    ? meta.custom_claims
    : {}) as Record<string, unknown>
}

/**
 * 디스코드 OAuth 메타데이터의 글로벌 표시 이름 (v0.11.2).
 * custom_claims.global_name → full_name 순으로 읽어 12자 규칙으로 정규화한다.
 * 서버 별명(서버 전용 닉네임)은 OAuth 로 오지 않으므로 글로벌 이름이 기준이고,
 * 서버 별명까지 쓰는 경로는 봇 동기화(bot_sync_discord_nicknames)가 맡는다.
 */
export function discordNicknameOf(user: Pick<User, 'user_metadata'>): string {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>
  const claims = customClaimsOf(user)
  const raw = metaText(claims, 'global_name') ?? metaText(meta, 'full_name') ?? ''
  return normalizeNickname(raw)
}

/**
 * 로그인 세션에 보여 줄 닉네임 (v0.11.2).
 * 디스코드로 로그인한 계정은 **디스코드 글로벌 표시 이름이 우선**이다 —
 * 디스코드에서 닉네임을 바꾸면 다음 로그인/세션 갱신 때 그룬도 따라 바뀐다.
 * 디스코드 이름이 없을 때만(이메일 가입 등) 앱에서 정한 nickname 을 쓴다.
 */
export function nicknameOf(user: User): string {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>
  const claims = customClaimsOf(user)
  const discordName = discordOf(user).discordId !== null ? discordNicknameOf(user) : ''
  const candidates = discordName
    ? [
        discordName,
        metaText(meta, 'nickname'),
        metaText(meta, 'name'),
        metaText(meta, 'user_name'),
        metaText(meta, 'preferred_username'),
        (user.email ?? '').split('@')[0],
      ]
    : [
        metaText(meta, 'nickname'),
        metaText(claims, 'global_name'),
        metaText(meta, 'full_name'),
        metaText(meta, 'name'),
        metaText(meta, 'user_name'),
        metaText(meta, 'preferred_username'),
        (user.email ?? '').split('@')[0],
      ]
  const raw = candidates.find((value) => !!value && value.trim()) ?? ''
  return normalizeNickname(raw) || '게스트'
}

function sessionFromUser(user: User, remember: boolean): Session {
  const createdAt = user.created_at ? new Date(user.created_at).getTime() : Date.now()
  const discord = discordOf(user)
  const avatar = metaText((user.user_metadata ?? {}) as Record<string, unknown>, 'avatar_url')
  return {
    email: user.email ?? '',
    nickname: nicknameOf(user),
    createdAt: Number.isNaN(createdAt) ? Date.now() : createdAt,
    remember,
    discordId: discord.discordId,
    discordUsername: discord.discordUsername,
    avatarUrl: avatar,
  }
}

/* ------------------------------------------------------------------ */
/* Discord 1-click login (supabase.auth.signInWithOAuth)              */
/* ------------------------------------------------------------------ */

/** Where Discord sends the browser back: this exact page (root or /tcapp-/). */
export function oauthRedirectUrl(): string {
  return window.location.origin + window.location.pathname
}

export type DiscordProviderStatus = 'ready' | 'unconfigured' | 'unknown'

/**
 * Supabase only builds the authorize URL locally, so a provider that is not
 * enabled would drop the user on a raw JSON error page. One preflight request
 * tells us: 400/403 = provider not enabled, 302/opaque = ready.
 */
export async function checkDiscordProvider(): Promise<DiscordProviderStatus> {
  const base = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim()
  if (!base) return 'unknown'
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 6000)
  try {
    const response = await fetch(
      `${base}/auth/v1/authorize?provider=discord&redirect_to=${encodeURIComponent(oauthRedirectUrl())}`,
      { method: 'GET', redirect: 'manual', signal: controller.signal },
    )
    if (response.type === 'opaqueredirect' || response.status === 0) return 'ready'
    if (response.status === 400 || response.status === 403 || response.status === 422) return 'unconfigured'
    if (response.status >= 300 && response.status < 400) return 'ready'
    return 'unknown'
  } catch {
    return 'unknown'
  } finally {
    window.clearTimeout(timer)
  }
}

export async function signInWithDiscord(): Promise<AuthResult> {
  if (!supabase) return { error: 'NETWORK' }
  setAuthRemember(true)
  try {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'discord',
      options: { redirectTo: oauthRedirectUrl(), scopes: 'identify email' },
    })
    if (error) return { error: mapServerError(error.message) }
    return {}
  } catch {
    return { error: 'NETWORK' }
  }
}

/** OAuth 실패는 주소(#error_description=…)로 돌아온다. 읽고 주소를 지운다. */
export function takeOAuthError(): string | null {
  if (typeof window === 'undefined') return null
  const url = new URL(window.location.href)
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''))
  const query = url.searchParams
  const code = hash.get('error_code') ?? query.get('error_code') ?? hash.get('error') ?? query.get('error')
  const description =
    hash.get('error_description') ?? query.get('error_description') ?? hash.get('error_message') ?? query.get('error_message')
  if (!code && !description) return null
  for (const key of ['error', 'error_code', 'error_description', 'error_message', 'state']) {
    hash.delete(key)
    query.delete(key)
  }
  const nextHash = hash.toString()
  const nextSearch = query.toString()
  const clean = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${nextHash ? `#${nextHash}` : ''}`
  window.history.replaceState(null, '', clean)
  const message = (description ?? code ?? '').replace(/\+/g, ' ')
  if (/access_denied|denied/i.test(message)) return '디스코드 로그인을 취소했어요'
  return message || '디스코드 로그인에 실패했어요'
}

function mapServerError(message: string): AuthError {
  const m = message.toLowerCase()
  if (m.includes('profiles_nickname') || m.includes('nickname') && (m.includes('duplicate') || m.includes('unique')))
    return 'NICKNAME_TAKEN'
  if (m.includes('already registered') || m.includes('already exists') || m.includes('already been registered'))
    return 'EMAIL_TAKEN'
  if (m.includes('invalid login credentials') || m.includes('invalid credentials')) return 'INVALID_CREDENTIALS'
  if (m.includes('email not confirmed') || m.includes('not confirmed')) return 'CONFIRM_EMAIL'
  if (m.includes('rate limit') || m.includes('too many')) return 'RATE_LIMIT'
  if (m.includes('password')) return 'BAD_PASSWORD'
  return 'NETWORK'
}

export async function signUp(input: {
  email: string
  password: string
  nickname: string
  remember: boolean
}): Promise<AuthResult> {
  if (!supabase) return signUpLocal(input)
  // Nickname must be unique (case-insensitive). Pre-check via the public
  // view; the profiles unique index is the final guard at sync time.
  if (await isNicknameTaken(input.nickname)) return { error: 'NICKNAME_TAKEN' }
  setAuthRemember(input.remember)
  try {
    const { data, error } = await supabase.auth.signUp({
      email: normalizeEmail(input.email),
      password: input.password,
      options: { data: { nickname: normalizeNickname(input.nickname) } },
    })
    if (error) return { error: mapServerError(error.message) }
    // Confirm email이 켜져 있으면 세션 없이 돌아온다 (노인증 위반 상태).
    // 이미 가입된 이메일이면 identities가 비어 돌아오는 경우도 있다.
    if (!data.session || !data.user) {
      if (data.user && (data.user.identities?.length ?? 0) === 0) return { error: 'EMAIL_TAKEN' }
      return { error: 'CONFIRM_EMAIL' }
    }
    const session = sessionFromUser(data.user, input.remember)
    const synced = await syncOwnProfile(data.user, session.nickname)
    if (synced === 'nickname_taken') {
      // Lost a signup race for this nickname: do not keep the session.
      await supabase.auth.signOut().catch(() => undefined)
      clearSession()
      return { error: 'NICKNAME_TAKEN' }
    }
    writeSession(session)
    return { session }
  } catch {
    return { error: 'NETWORK' }
  }
}

export async function signIn(input: {
  email: string
  password: string
  remember: boolean
}): Promise<AuthResult> {
  if (!supabase) return signInLocal(input)
  setAuthRemember(input.remember)
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: normalizeEmail(input.email),
      password: input.password,
    })
    if (error) return { error: mapServerError(error.message) }
    if (!data.user) return { error: 'INVALID_CREDENTIALS' }
    const session = sessionFromUser(data.user, input.remember)
    writeSession(session)
    void syncOwnProfile(data.user, session.nickname)
    return { session }
  } catch {
    return { error: 'NETWORK' }
  }
}

export async function signOut(): Promise<void> {
  clearSession()
  if (!supabase) {
    signOutLocal()
    return
  }
  try {
    await supabase.auth.signOut()
  } catch {
    /* local session already cleared */
  }
}

/** Renames the signed-in account; duplicate nicknames (case-insensitive) are blocked. */
export async function renameAccount(session: Session, nickname: string): Promise<AuthResult> {
  const trimmed = normalizeNickname(nickname)
  if (!trimmed) return { session }
  if (!supabase) return renameLocalAccount(session, trimmed)
  try {
    const { data: userData } = await supabase.auth.getUser()
    const user = userData.user
    if (!user) return { error: 'NETWORK' }
    if (trimmed.toLowerCase() !== session.nickname.toLowerCase()) {
      if (await isNicknameTaken(trimmed, user.id)) return { error: 'NICKNAME_TAKEN' }
      // Claim the nickname in profiles first: the unique index decides
      // races before auth metadata (the feed author) changes.
      const { error: profileError } = await supabase.from('profiles').upsert(
        { id: user.id, email: user.email ?? session.email, nickname: trimmed },
        { onConflict: 'id' },
      )
      if (profileError && isUniqueViolation(profileError)) return { error: 'NICKNAME_TAKEN' }
    }
    // 디스코드 계정은 nicknameOf 가 custom_claims.global_name 을 먼저 보므로
    // 둘을 함께 맞춰야 다음 세션 복원에서 예전 이름으로 되돌아가지 않는다.
    const dataPatch: Record<string, unknown> = { nickname: trimmed }
    if (discordOf(user).discordId !== null) {
      dataPatch.custom_claims = { ...customClaimsOf(user), global_name: trimmed }
    }
    const { data, error } = await supabase.auth.updateUser({ data: dataPatch })
    if (error || !data.user) return { error: mapServerError(error?.message ?? '') }
    // RLS가 JWT의 nickname을 보므로 새 토큰을 받아둔다.
    await supabase.auth.refreshSession().catch(() => undefined)
    const updated = sessionFromUser(data.user, session.remember)
    writeSession(updated)
    void syncOwnProfile(data.user, updated.nickname)
    return { session: updated }
  } catch {
    return { error: 'NETWORK' }
  }
}

/* ------------------------------------------------------------------ */
/* 디스코드 로그인 후 계정 준비                                        */
/* ------------------------------------------------------------------ */

/** 닉네임이 겹칠 때 디스코드 ID 끝 3자리로 구분한다 (항상 12자 이하). */
export function withDiscordTag(nickname: string, discordId: string | null | undefined): string {
  const tag = (discordId ?? '').slice(-3).padStart(3, '0')
  const base = normalizeNickname(nickname).slice(0, Math.max(1, NICKNAME_MAX - 4)) || '디스코드'
  return normalizeNickname(`${base}·${tag}`)
}

const adopting = new Set<string>()

/**
 * 디스코드 첫 로그인 때 계정을 피드 규칙에 맞춘다.
 * feed_items·follows 의 RLS 는 JWT 의 user_metadata.nickname 과 author 가
 * 같아야 쓰기를 허용한다. 디스코드 메타데이터에는 nickname 이 없으므로,
 * 비어 있거나 다르면 지금 닉네임을 심고 토큰을 새로 받는다 (RLS 는 토큰을 본다).
 * 닉네임이 이미 다른 사람 것이면 디스코드 ID 끝자리로 구분한 이름을 쓴다.
 */
async function adoptAccount(user: User, remember: boolean): Promise<Session> {
  let session = sessionFromUser(user, remember)
  writeSession(session)
  if (!supabase || adopting.has(user.id)) return session
  adopting.add(user.id)
  try {
    const synced = await syncOwnProfile(user, session.nickname)
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>
    const metaNick = meta.nickname
    // 공백만 다른 경우에도 불일치다 — JWT 를 원문으로 비교하는 RLS 가 42501 로 막는다.
    // 디스코드 닉네임이 이미 다른 계정의 것이면(중복 충돌) 디스코드 ID 끝자리로 구분한다.
    const target = synced === 'nickname_taken' ? withDiscordTag(session.nickname, session.discordId) : session.nickname
    const isDiscord = discordOf(user).discordId !== null
    const claimName = isDiscord ? discordNicknameOf(user) : ''
    // 충돌 폴백 등으로 target 이 글로벌 이름과 달라지면 custom_claims.global_name 도
    // 함께 맞춘다 — nicknameOf 가 디스코드 이름을 먼저 읽기 때문이다.
    const needsClaimFix = isDiscord && claimName !== target
    const needsNickname = typeof metaNick !== 'string' || metaNick !== target
    if (!needsClaimFix && !needsNickname) return session
    const patch: Record<string, unknown> = {}
    if (needsNickname) patch.nickname = target
    if (needsClaimFix) patch.custom_claims = { ...customClaimsOf(user), global_name: target }
    const { data } = await supabase.auth.updateUser({ data: patch })
    if (!data.user) return session
    await supabase.auth.refreshSession().catch(() => undefined)
    session = sessionFromUser(data.user, remember)
    writeSession(session)
    void syncOwnProfile(data.user, session.nickname)
    return session
  } catch {
    return session
  } finally {
    adopting.delete(user.id)
  }
}

/**
 * 액세스 토큰(JWT) 안의 nickname 클레임. RLS 는 이 값을 author 와 그대로 비교한다.
 * (서버의 user_metadata 가 아니라 **지금 토큰**을 봐야 한다 — 토큰은 1시간씩 산다.)
 */
function tokenNicknameOf(token: string | null | undefined): string | null {
  if (!token) return null
  const payload = token.split('.')[1]
  if (!payload) return null
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')
    const claims = JSON.parse(atob(padded)) as { user_metadata?: { nickname?: unknown } }
    const raw = claims.user_metadata?.nickname
    return typeof raw === 'string' ? raw : null
  } catch {
    return null
  }
}

/**
 * 피드에 쓰기 직전 복구 — 지금 토큰의 nickname 이 내 이름과 다르면
 * 메타데이터를 trim 한 값으로 고치고 토큰을 새로 받는다.
 *
 * 첫 디스코드 로그인 직후에는 서버 메타데이터에 이름이 없거나(토큰 이전)
 * 끝 공백이 남아 있어서, 로그인은 멀쩡한데 INSERT 만 42501 로 막혔다.
 * true = 토큰을 새로 받아 왔다(같은 요청을 한 번 더 보낼 만하다).
 */
export async function ensureFeedNickname(nickname: string): Promise<boolean> {
  const target = normalizeNickname(nickname)
  if (!supabase || !target) return false
  try {
    const { data: sessionData } = await supabase.auth.getSession()
    const session = sessionData.session
    if (!session) return false
    // 서버는 **원문 그대로** 비교한다 — 앞뒤 공백이 한 칸만 붙어도 42501 이다.
    if (tokenNicknameOf(session.access_token) === target) return false
    const { data: userData } = await supabase.auth.getUser()
    const user = userData.user
    if (!user) return false
    let current = user
    const metaNick = (user.user_metadata as { nickname?: unknown } | undefined)?.nickname
    if (typeof metaNick !== 'string' || metaNick !== target) {
      const { data, error } = await supabase.auth.updateUser({ data: { nickname: target } })
      if (error || !data.user) return false
      current = data.user
    }
    const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession()
    if (refreshError) return false
    // 토큰이 실제로 바뀌었는지 확인 — 아니면 재전송해도 같은 42501 이다.
    if (tokenNicknameOf(refreshed.session?.access_token) !== target) return false
    void syncOwnProfile(current, target)
    return true
  } catch {
    return false
  }
}

/**
 * 이미 로그인된 상태에서 봇이 profiles.nickname 을 바꿨는지 확인한다 (v0.11.2).
 *
 * 디스코드에서 서버 별명·글로벌 이름을 바꾸면 봇이 5분마다(또는 멤버 변경 즉시)
 * `bot_sync_discord_nicknames` RPC 로 profiles.nickname 과 user_metadata.nickname 을
 * 함께 바꾼다. 그러면 여기서 profiles.nickname 의 변화를 감지해 refreshSession 으로
 * 새 JWT(user_metadata.nickname)를 받아 온다 — feed_items RLS 는 그 토큰을 본다.
 * 바뀐 게 없으면 null, 새 세션이면 그 세션을 돌려준다.
 */
export async function checkProfileNickname(current: Session): Promise<Session | null> {
  if (!supabase) return null
  try {
    const { data: userData } = await supabase.auth.getUser()
    const user = userData.user
    if (!user) return null
    const { data: row } = await supabase
      .from('profiles')
      .select('nickname')
      .eq('id', user.id)
      .maybeSingle()
    const profileNick = normalizeNickname((row as { nickname?: unknown } | null)?.nickname)
    if (!profileNick || profileNick === current.nickname) return null

    const { data: refreshed } = await supabase.auth.refreshSession()
    let nextUser = refreshed?.user ?? refreshed?.session?.user ?? null
    if (!nextUser) return null
    let updated = sessionFromUser(nextUser, current.remember)
    if (tokenNicknameOf(refreshed?.session?.access_token) !== profileNick) {
      // 메타데이터가 아직 profile 을 따라오지 않았으면 직접 맞추고 토큰을 새로 받는다.
      const patch: Record<string, unknown> = { nickname: profileNick }
      if (discordOf(nextUser).discordId !== null) {
        patch.custom_claims = { ...customClaimsOf(nextUser), global_name: profileNick }
      }
      const { data: fixed, error: fixError } = await supabase.auth.updateUser({ data: patch })
      if (fixError || !fixed.user) return null
      await supabase.auth.refreshSession().catch(() => undefined)
      nextUser = fixed.user
      updated = sessionFromUser(nextUser, current.remember)
    }
    if (updated.nickname === current.nickname) return null
    writeSession(updated)
    void syncOwnProfile(nextUser, updated.nickname)
    return updated
  } catch {
    return null
  }
}

/**
 * Restores the server session on load and follows auth changes.
 * Returns an unsubscribe function. No-op (local mode) without env vars.
 * v0.11.2 — 앱으로 돌아올 때(포커스·탭 표시) profiles.nickname 변경도 확인한다.
 */
export function watchServerSession(onSession: (session: Session | null) => void): () => void {
  if (!supabase) return () => undefined
  let cancelled = false
  let latest: Session | null = null

  const emit = (session: Session | null) => {
    latest = session
    if (!cancelled) onSession(session)
  }

  const restore = (user: User) => {
    void adoptAccount(user, authRemember()).then((session) => {
      if (!cancelled) emit(session)
    })
  }

  const recheckNickname = () => {
    if (cancelled || !latest) return
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    const current = latest
    void checkProfileNickname(current).then((updated) => {
      if (updated && !cancelled) emit(updated)
    })
  }

  void supabase.auth
    .getSession()
    .then(({ data }) => {
      if (cancelled) return
      if (data.session?.user) restore(data.session.user)
      else {
        clearSession()
        emit(null)
      }
    })
    .catch(() => undefined)
  const { data: listener } = supabase.auth.onAuthStateChange((_event, authSession) => {
    if (cancelled) return
    if (authSession?.user) restore(authSession.user)
    else {
      clearSession()
      emit(null)
    }
  })

  if (typeof window !== 'undefined') window.addEventListener('focus', recheckNickname)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', recheckNickname)
  return () => {
    cancelled = true
    listener.subscription.unsubscribe()
    if (typeof window !== 'undefined') window.removeEventListener('focus', recheckNickname)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', recheckNickname)
  }
}
