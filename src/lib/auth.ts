/**
 * Local, device-only accounts for the ChartMate mockup.
 *
 * There is no server yet: accounts and the session live in this browser only,
 * and the password is kept as a one-way digest, never as plain text. Clearing
 * site data removes everything.
 */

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
}

export type AuthError = 'EMAIL_TAKEN' | 'NO_ACCOUNT' | 'BAD_PASSWORD' | 'STORAGE'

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

export function signUp(input: {
  email: string
  password: string
  nickname: string
  remember: boolean
}): AuthResult {
  const email = normalizeEmail(input.email)
  const nickname = input.nickname.trim()
  const accounts = readAccounts()
  if (accounts.some((account) => account.email === email)) return { error: 'EMAIL_TAKEN' }

  const account: Account = { email, digest: digestOf(email, input.password), nickname, createdAt: Date.now() }
  if (!writeAccounts([...accounts, account])) return { error: 'STORAGE' }

  const session: Session = { email, nickname, createdAt: account.createdAt, remember: input.remember }
  writeSession(session)
  return { session }
}

export function signIn(input: { email: string; password: string; remember: boolean }): AuthResult {
  const email = normalizeEmail(input.email)
  const account = readAccounts().find((item) => item.email === email)
  if (!account) return { error: 'NO_ACCOUNT' }
  if (account.digest !== digestOf(email, input.password)) return { error: 'BAD_PASSWORD' }

  const session: Session = { email, nickname: account.nickname, createdAt: account.createdAt, remember: input.remember }
  writeSession(session)
  return { session }
}

export function signOut(): void {
  clearSession()
}

/** Renames the signed-in account and refreshes the stored session. */
export function renameAccount(session: Session, nickname: string): Session {
  const trimmed = nickname.trim().slice(0, NICKNAME_MAX)
  const accounts = readAccounts().map((account) =>
    account.email === session.email ? { ...account, nickname: trimmed } : account,
  )
  writeAccounts(accounts)
  const next: Session = { ...session, nickname: trimmed }
  writeSession(next)
  return next
}
