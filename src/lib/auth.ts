/**
 * ChartMate accounts.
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

export interface Session {
  email: string
  nickname: string
  createdAt: number
  /** true: kept after the tab closes (localStorage) · false: this tab only */
  remember: boolean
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
  const nickname = input.nickname.trim()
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
  const trimmed = nickname.trim().slice(0, NICKNAME_MAX)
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

function sessionFromUser(user: User, remember: boolean): Session {
  const meta = user.user_metadata as { nickname?: unknown } | undefined
  const nickname =
    typeof meta?.nickname === 'string' && meta.nickname.trim()
      ? meta.nickname.trim().slice(0, NICKNAME_MAX)
      : (user.email ?? '').split('@')[0].slice(0, NICKNAME_MAX)
  const createdAt = user.created_at ? new Date(user.created_at).getTime() : Date.now()
  return {
    email: user.email ?? '',
    nickname,
    createdAt: Number.isNaN(createdAt) ? Date.now() : createdAt,
    remember,
  }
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
      options: { data: { nickname: input.nickname.trim().slice(0, NICKNAME_MAX) } },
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
  const trimmed = nickname.trim().slice(0, NICKNAME_MAX)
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
    const { data, error } = await supabase.auth.updateUser({ data: { nickname: trimmed } })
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

/**
 * Restores the server session on load and follows auth changes.
 * Returns an unsubscribe function. No-op (local mode) without env vars.
 */
export function watchServerSession(onSession: (session: Session | null) => void): () => void {
  if (!supabase) return () => undefined
  let cancelled = false
  void supabase.auth
    .getSession()
    .then(({ data }) => {
      if (cancelled) return
      if (data.session?.user) {
        const session = sessionFromUser(data.session.user, authRemember())
        writeSession(session)
        void syncOwnProfile(data.session.user, session.nickname)
        onSession(session)
      } else {
        clearSession()
        onSession(null)
      }
    })
    .catch(() => undefined)
  const { data: listener } = supabase.auth.onAuthStateChange((_event, authSession) => {
    if (cancelled) return
    if (authSession?.user) {
      const session = sessionFromUser(authSession.user, authRemember())
      writeSession(session)
      void syncOwnProfile(authSession.user, session.nickname)
      onSession(session)
    } else {
      clearSession()
      onSession(null)
    }
  })
  return () => {
    cancelled = true
    listener.subscription.unsubscribe()
  }
}
