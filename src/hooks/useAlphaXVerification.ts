/**
 * Groon v0.19.3 — AlphaX UID 인증 상태 공유 저장소 · 훅.
 *
 *  · 피드 최상단 슬림 바(AlphaXTopBar)와 지갑 탭 AlphaXUidCard 가 같은 상태를 본다.
 *  · AlphaXUidCard 가 읽거나 제출한 결과를 publishAlphaXVerification 으로 저장소에 반영하면
 *    구독 중인 컴포넌트(상단 바)가 즉시 다시 그린다.
 *  · 60초 주기 재조회 + 탭 복귀(focus/visibilitychange) 재조회 — 상단 바가 항상 떠 있으므로
 *    자동 검증(5분 감시) 결과가 앱을 보고 있는 동안 자동으로 반영된다.
 *  · Supabase 미연결·비로그인 상태에서는 조용히 null 상태(미인증)로 둔다.
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { loadMyUidVerifications, pickVerification, type UidVerification } from '../lib/uidVerification'

export interface AlphaXVerificationSnapshot {
  discordId: string | null
  verification: UidVerification | null
  loaded: boolean
}

let snapshot: AlphaXVerificationSnapshot = { discordId: null, verification: null, loaded: false }
const listeners = new Set<() => void>()
let inflight: { discordId: string; promise: Promise<void> } | null = null

function emit(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      /* 한 구독자의 오류가 다른 구독자를 막지 않는다 */
    }
  }
}

export function getAlphaXVerificationSnapshot(): AlphaXVerificationSnapshot {
  return snapshot
}

export function subscribeAlphaXVerification(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** AlphaXUidCard 등이 읽거나 제출한 결과를 공유 저장소에 반영한다. */
export function publishAlphaXVerification(
  discordId: string | null | undefined,
  verification: UidVerification | null,
): void {
  const id = discordId ?? null
  if (snapshot.discordId === id && snapshot.loaded && snapshot.verification === verification) return
  snapshot = { discordId: id, verification, loaded: true }
  emit()
}

/** Supabase 에서 내 alphax 인증 행을 읽어 저장소에 반영한다(같은 discordId 요청은 합친다). */
export async function refreshAlphaXVerification(discordId: string | null | undefined): Promise<UidVerification | null> {
  const id = discordId ?? null
  if (!id) {
    if (snapshot.discordId !== null || snapshot.verification !== null || !snapshot.loaded) {
      snapshot = { discordId: null, verification: null, loaded: true }
      emit()
    }
    return null
  }
  if (snapshot.discordId !== id) {
    snapshot = { discordId: id, verification: null, loaded: false }
    emit()
  }
  if (inflight && inflight.discordId === id) {
    await inflight.promise
    return snapshot.discordId === id ? snapshot.verification : null
  }
  const promise = (async () => {
    try {
      const list = await loadMyUidVerifications(id)
      if (snapshot.discordId !== id) return
      const found = pickVerification(list, 'alphax')
      snapshot = { discordId: id, verification: found, loaded: true }
      emit()
    } finally {
      if (inflight && inflight.discordId === id) inflight = null
    }
  })()
  inflight = { discordId: id, promise }
  await promise
  return snapshot.discordId === id ? snapshot.verification : null
}

export interface AlphaXVerificationState {
  verification: UidVerification | null
  loaded: boolean
  status: UidVerification['status'] | null
  refresh: () => Promise<UidVerification | null>
}

export function useAlphaXVerification(
  discordId: string | null | undefined,
  options?: { poll?: boolean },
): AlphaXVerificationState {
  const id = discordId ?? null
  const poll = options?.poll !== false
  const snap = useSyncExternalStore(
    subscribeAlphaXVerification,
    getAlphaXVerificationSnapshot,
    getAlphaXVerificationSnapshot,
  )
  const idRef = useRef(id)
  idRef.current = id

  useEffect(() => {
    void refreshAlphaXVerification(id)
    if (!poll) return
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      void refreshAlphaXVerification(idRef.current)
    }
    const timer = window.setInterval(onVisible, 60_000)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [id, poll])

  const applicable = snap.discordId === id
  const verification = applicable ? snap.verification : null
  const refresh = useCallback(() => refreshAlphaXVerification(idRef.current), [])
  return {
    verification,
    loaded: applicable && snap.loaded,
    status: verification?.status ?? null,
    refresh,
  }
}
