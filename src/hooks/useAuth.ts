import { useCallback, useEffect, useState } from 'react'
import {
  readSession,
  renameAccount,
  signIn as signInAccount,
  signOut as signOutAccount,
  signUp as signUpAccount,
  watchServerSession,
  type AuthResult,
  type Session,
} from '../lib/auth'
import { isAdminEmail } from '../lib/admin'
import { isSupabaseConfigured } from '../lib/supabase'

interface AuthState {
  session: Session | null
  /** Signed-in email is the designated admin email (VITE_ADMIN_EMAIL). */
  isAdmin: boolean
  signIn: (input: { email: string; password: string; remember: boolean }) => Promise<AuthResult>
  signUp: (input: { email: string; password: string; nickname: string; remember: boolean }) => Promise<AuthResult>
  signOut: () => void
  rename: (nickname: string) => Promise<AuthResult>
}

export function useAuth(): AuthState {
  // Cached profile for instant paint; server session is verified right after.
  const [session, setSession] = useState<Session | null>(() => readSession())

  useEffect(() => {
    if (!isSupabaseConfigured) return
    return watchServerSession(setSession)
  }, [])

  const signIn = useCallback(async (input: { email: string; password: string; remember: boolean }) => {
    const result = await signInAccount(input)
    if (result.session) setSession(result.session)
    return result
  }, [])

  const signUp = useCallback(
    async (input: { email: string; password: string; nickname: string; remember: boolean }) => {
      const result = await signUpAccount(input)
      if (result.session) setSession(result.session)
      return result
    },
    [],
  )

  const signOut = useCallback(() => {
    setSession(null)
    void signOutAccount()
  }, [])

  const rename = useCallback(
    async (nickname: string): Promise<AuthResult> => {
      const trimmed = nickname.trim()
      if (!session || !trimmed) return { session: session ?? undefined }
      if (trimmed === session.nickname) return { session }
      const result = await renameAccount(session, trimmed)
      if (result.session) setSession(result.session)
      return result
    },
    [session],
  )

  return { session, isAdmin: isAdminEmail(session?.email), signIn, signUp, signOut, rename }
}
