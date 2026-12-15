import { useEffect, useMemo, useState } from 'react'
import { fetchOwnMembership, fetchProfileMap, type PublicProfile } from '../lib/avatarRemote'

/**
 * 닉네임들 → 공개 프로필(사진·운영자·가입회원·가입일) 한 번에.
 *
 * 피드·랭킹·댓글처럼 화면마다 작성자 목록이 다른 곳에서 같은 뷰를 다시
 * 읽지 않도록 한 훅으로 모은다. 닉네임 목록은 정렬·중복 제거한 키로만
 * 비교하므로 피드가 갱신돼도 실제 명단이 바뀔 때만 다시 읽는다.
 */
export function useProfiles(nicknames: string[]): Record<string, PublicProfile> {
  const key = useMemo(
    () => [...new Set(nicknames.filter((name) => !!name))].sort().join(','),
    [nicknames],
  )
  const [map, setMap] = useState<Record<string, PublicProfile>>({})

  useEffect(() => {
    if (!key) return
    let alive = true
    void fetchProfileMap(key.split(',')).then((next) => {
      if (!alive || !Object.keys(next).length) return
      setMap((prev) => ({ ...prev, ...next }))
    })
    return () => {
      alive = false
    }
  }, [key])

  return map
}

/** 내 계정의 가입회원 여부 — 로그인/로그아웃 때 다시 읽는다.
 *  `accountKey` 는 세션을 구분하는 값이면 된다(이메일). */
export function useOwnMembership(accountKey: string | null | undefined): boolean | null {
  const [value, setValue] = useState<boolean | null>(null)

  useEffect(() => {
    if (!accountKey) {
      setValue(null)
      return
    }
    let alive = true
    void fetchOwnMembership().then((next) => {
      if (alive) setValue(next)
    })
    return () => {
      alive = false
    }
  }, [accountKey])

  return value
}
