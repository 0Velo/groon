import { useCallback, useState } from 'react'
import {
  readSession,
  renameAccount,
  signIn as signInLocal,
  signOut as signOutLocal,
  signUp as signUpLocal,
  type AuthResult,
  type Session,
} from '../lib/auth'

interface AuthState {
  session: Session | null
  signIn: (input: { email: string; password: string; remember: boolean }) => AuthResult
  signUp: (input: { email: string; password: string; nickname: string; remember: boolean }) => AuthResult
  signOut: () => void
  rename: (nickname: string) => void
}

export function useAuth(): AuthState {
  const [session, setSession] = useState<Session | null>(() => readSession())

  const signIn = useCallback((input: { email: string; password: string; remember: boolean }) => {
    const result = signInLocal(input)
    if (result.session) setSession(result.session)
    return result
  }, [])

  const signUp = useCallback((input: { email: string; password: string; nickname: string; remember: boolean }) => {
    const result = signUpLocal(input)
    if (result.session) setSession(result.session)
    return result
  }, [])

  const signOut = useCallback(() => {
    signOutLocal()
    setSession(null)
  }, [])

  const rename = useCallback((nickname: string) => {
    setSession((prev) => {
      if (!prev) return prev
      const trimmed = nickname.trim()
      if (!trimmed || trimmed === prev.nickname) return prev
      return renameAccount(prev, trimmed)
    })
  }, [])

  return { session, signIn, signUp, signOut, rename }
}
