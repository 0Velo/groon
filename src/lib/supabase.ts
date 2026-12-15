import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * 서버 계정 + 공유 피드 (Supabase).
 * 노인증: 이메일·전화번호 인증 없음 — 대시보드에서 Confirm email을 꺼야
 * 가입 즉시 세션이 나온다 (.env.example / supabase/schema.sql 참고).
 * 환경변수가 없으면 null을 반환해 앱이 기존 localStorage 모드로 동작한다.
 */
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const isSupabaseConfigured = Boolean(url?.trim() && anonKey?.trim())

const REMEMBER_KEY = 'tcapp.auth.remember.v1'

/** 로그인 상태 유지 토글: true면 localStorage, false면 이 탭(sessionStorage)만. */
export function setAuthRemember(remember: boolean): void {
  try {
    localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0')
  } catch {
    /* ignore */
  }
}

export function authRemember(): boolean {
  try {
    return localStorage.getItem(REMEMBER_KEY) !== '0'
  } catch {
    return true
  }
}

const rememberAwareStorage = {
  getItem(key: string): string | null {
    try {
      return localStorage.getItem(key) ?? sessionStorage.getItem(key)
    } catch {
      return null
    }
  },
  setItem(key: string, value: string): void {
    try {
      const target = authRemember() ? localStorage : sessionStorage
      const other = authRemember() ? sessionStorage : localStorage
      other.removeItem(key)
      target.setItem(key, value)
    } catch {
      /* storage blocked */
    }
  },
  removeItem(key: string): void {
    try {
      localStorage.removeItem(key)
      sessionStorage.removeItem(key)
    } catch {
      /* ignore */
    }
  },
}

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!.trim(), anonKey!.trim(), {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        // 디스코드 OAuth 콜백(#access_token=…)을 이 페이지에서 읽어 세션으로 만든다.
        detectSessionInUrl: true,
        storage: rememberAwareStorage,
      },
    })
  : null
