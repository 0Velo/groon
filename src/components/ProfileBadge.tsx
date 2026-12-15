import { AdminBadge } from './AdminBadge'

interface ProfileBadgeProps {
  /** 운영자 — 기존 `운영자` 캡슐을 그대로 쓴다. */
  isAdmin?: boolean
  /**
   * 디스코드 `가입회원`(VIP) 역할 보유 여부 (public_profiles.is_member).
   * `undefined` = 아직 모름 → 아무것도 그리지 않는다.
   */
  isMember?: boolean | null
  /** 프로필 상세처럼 넓은 자리: `인증` 대신 `가입회원` 글자를 쓴다. */
  labeled?: boolean
}

/**
 * 닉네임 뒤에 붙는 신분 표시 (v0.7.5).
 *
 *   1. 운영자(admin)      → `운영자` 캡슐 (기존 AdminBadge)
 *   2. 가입회원(member)    → `인증` 글자 캡슐 (넓은 자리에서는 `가입회원`)
 *   3. 미가입(!member)     → 옅은 회색 아웃라인의 초소형 `기본`
 *
 * 셋 다 글자 캡슐이라 한 줄에서 폭이 예측되고, 채움·테두리 밝기만 달라
 * 순서가 눈으로 바로 갈린다.
 */
export function ProfileBadge({ isAdmin = false, isMember, labeled = false }: ProfileBadgeProps) {
  if (isAdmin) return <AdminBadge />
  if (isMember === true) {
    return (
      <span
        className={labeled ? 'member-badge member-badge--labeled' : 'member-badge'}
        role="img"
        aria-label="가입회원 인증"
        title="가입회원 인증"
      >
        <span aria-hidden="true">{labeled ? '가입회원' : '인증'}</span>
      </span>
    )
  }
  if (isMember === false) {
    return (
      <span className="member-badge member-badge--basic" role="img" aria-label="미가입" title="미가입">
        <span aria-hidden="true">기본</span>
      </span>
    )
  }
  return null
}
