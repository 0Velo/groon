import { ChevronRight, UserRound, Users } from 'lucide-react'
import type { PresenceState } from '../hooks/usePresence'
import { cn } from '../lib/format'
import { Sheet } from './Sheet'
import { Avatar } from './Avatar'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { ProfileBadge } from './ProfileBadge'
import { ClientModeBadge } from './ClientModeBadge'
import { summarizeClientModes } from '../lib/clientMode'
import type { ProfileTarget } from './ProfileDetailSheet'

interface OnlineUsersSheetProps {
  open: boolean
  presence: PresenceState
  /** 내 닉네임 — 명단의 내 행에 이름이 아직 비었을 때 대신 쓴다. */
  me: string
  onClose: () => void
  /** 회원 행을 누르면 그 사람 프로필로 — 시트는 닫고 프로필을 연다. */
  onOpenProfile?: (target: ProfileTarget) => void
}

/**
 * `온라인 N명` 배지를 눌렀을 때 서는 접속자 목록 (v0.8.1).
 *
 * 로그인 회원은 아바타·닉네임·배지로 한 줄씩 서고(같은 계정의 여러 탭은
 * 한 명), 비로그인 접속은 이름이 없으니 회원 아래에 숫자 한 줄로만 센다.
 * 타이틀의 N 은 두 수의 합이라 목록과 숫자가 어긋나지 않는다.
 */
export function OnlineUsersSheet({ open, presence, me, onClose, onOpenProfile }: OnlineUsersSheetProps) {
  const { status, count, users, guests } = presence
  const title = typeof count === 'number' ? `온라인 ${count}명` : '온라인'
  const total = users.length + guests
  const modes = presence.modes ?? summarizeClientModes(users.map((member) => member.clientMode))
  const modeLabel = `웹앱 ${modes.pwa} · 웹 ${modes.web}`

  const openProfile = (member: PresenceState['users'][number]) => {
    const nickname = member.nickname || (member.isSelf ? me : '')
    if (!nickname) return
    onClose()
    onOpenProfile?.({
      author: nickname,
      userId: member.userId,
      avatarUrl: member.avatarUrl,
      isAdmin: member.isAdmin,
      isMember: member.isMember ?? undefined,
      mine: member.isSelf,
    })
  }

  return (
    <Sheet open={open} title={title} onClose={onClose} layer={60}>
      <div className="online-body">
        {status === 'connecting' || status === null ? (
          <p className="comments-empty">접속자 명단을 불러오는 중…</p>
        ) : status === 'offline' ? (
          <p className="comments-empty">연결이 끊겨 명단을 볼 수 없어요. 잠시 후 다시 열어 주세요.</p>
        ) : total === 0 ? (
          <EmptyState
            className="comments-empty"
            size="compact"
            icon={<Users size={19} strokeWidth={EMPTY_ICON_STROKE} />}
            title="지금은 아무도 접속해 있지 않아요."
            data-online-empty
          />
        ) : (
          <>
            {/* v0.10.3 — 지금 접속한 탭의 접속 모드 요약 (회원 + 비로그인 탭). */}
            {total > 0 ? (
              <div className="online-modes" data-online-modes role="note" aria-label={`접속 모드 요약 웹앱 ${modes.pwa}명, 웹 ${modes.web}명`}>
                <span>접속 모드</span>
                <b className="num">{modeLabel}</b>
              </div>
            ) : null}
            {users.length > 0 ? (
              <div className="online-list">
                {users.map((member) => {
                  const nickname = member.nickname || (member.isSelf ? me : '') || '회원'
                  return (
                    <button
                      type="button"
                      key={member.key}
                      className={cn('online-row', member.isSelf && 'is-mine')}
                      aria-label={`${nickname} 프로필 보기`}
                      onClick={() => openProfile(member)}
                    >
                      <Avatar name={nickname} size={34} mine={member.isSelf} photo={member.avatarUrl} />
                      <span className="online-name">
                        <span className="online-name-text">{nickname}</span>
                        {member.isSelf ? <span className="me-suffix">(나)</span> : null}
                        <ProfileBadge isAdmin={member.isAdmin} isMember={member.isMember} />
                        <ClientModeBadge mode={member.clientMode} />
                      </span>
                      <ChevronRight className="online-chev" size={15} strokeWidth={2} aria-hidden="true" />
                    </button>
                  )
                })}
              </div>
            ) : (
              <EmptyState
                className="online-empty-members"
                size="inline"
                icon={<UserRound size={15} strokeWidth={EMPTY_ICON_STROKE} />}
                title="로그인한 회원은 없어요."
                data-online-empty-members
              />
            )}

            {guests > 0 ? (
              <div className="online-guests" role="note" aria-label={`비로그인 접속 ${guests}명`}>
                <UserRound className="online-guests-icon" size={14} strokeWidth={2} aria-hidden="true" />
                <span>
                  비로그인 접속 <b className="num">{guests}</b>명
                </span>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Sheet>
  )
}
