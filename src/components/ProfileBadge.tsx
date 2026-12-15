import { AdminBadge } from './AdminBadge'

interface ProfileBadgeProps {
  /** 운영자 — 기존 `운영자` 캡슐을 그대로 쓴다. */
  isAdmin?: boolean
  /**
   * 디스코드 `가입회원`(VIP) 역할 보유 여부 (public_profiles.is_member).
   * `undefined` = 아직 모름 → 아무것도 그리지 않는다.
   */
  isMember?: boolean | null
  /** 프로필 상세처럼 넓은 자리: 체크 옆에 `가입회원` 글자를 붙인다. */
  labeled?: boolean
}

/**
 * 닉네임 뒤에 붙는 신분 표시 (v0.7.4).
 *
 *   1. 운영자(admin)      → `운영자` 캡슐 (기존 AdminBadge)
 *   2. 가입회원(member)    → 실버 원형 체크 한 개 (X·인스타 인증 마크처럼 글자 없이)
 *   3. 미가입(!member)     → 옅은 회색 아웃라인의 초소형 `기본`
 *
 * 채팅 줄이 지저분해지지 않게 기본은 텍스트 없는 아이콘이고, 자리가 넓은
 * 프로필 상세에서만 `labeled` 로 글자를 함께 보여 준다.
 */
export function ProfileBadge({ isAdmin = false, isMember, labeled = false }: ProfileBadgeProps) {
  if (isAdmin) return <AdminBadge />
  if (isMember === true) {
    const check = (
      <svg className="member-check" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <circle cx="8" cy="8" r="7.4" fill="currentColor" />
        <path
          d="M4.85 8.28 6.95 10.38 11.2 6.05"
          fill="none"
          stroke="#0a0a0c"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
    return (
      <span
        className={labeled ? 'member-badge member-badge--labeled' : 'member-badge'}
        role="img"
        aria-label="가입회원 인증"
        title="가입회원 인증"
      >
        {check}
        {labeled ? <span aria-hidden="true">가입회원</span> : null}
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
