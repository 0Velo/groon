import { useCallback, useEffect, useState } from 'react'
import {
  readSession,
  renameAccount,
  signInWithDiscord as signInWithDiscordAccount,
  signOut as signOutAccount,
  watchServerSession,
  type AuthResult,
  type Session,
} from '../lib/auth'
import { isAdminSession } from '../lib/admin'
import { isSupabaseConfigured } from '../lib/supabase'

interface AuthState {
  session: Session | null
  /** VITE_ADMIN_EMAIL · 디스코드 username · 디스코드 ID 중 하나와 일치하면 운영자. */
  isAdmin: boolean
  /** 디스코드 1클릭 로그인: 브라우저가 Discord로 이동한다 (성공 시 세션이 돌아온다). */
  signInWithDiscord: () => Promise<AuthResult>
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

  const signInWithDiscord = useCallback(async () => signInWithDiscordAccount(), [])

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

  return { session, isAdmin: isAdminSession(session), signInWithDiscord, signOut, rename }
}
