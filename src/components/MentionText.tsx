import { Fragment } from 'react'
import { cn } from '../lib/format'
import { parseMentionSegments, type MentionUser } from '../lib/mentions'

interface MentionTextProps {
  text: string
  /** 알려진 유저 디렉터리 — 여기 있는 닉네임만 멘션으로 강조한다. */
  users: MentionUser[]
  /** 내 닉네임 — 멘션된 경우 미세한 모노크롬 배경으로 구분. */
  me?: string
  /** 멘션 탭 — 프로필 열기. 없으면 강조만 하고 클릭 동작은 없다. */
  onOpenUser?: (name: string) => void
}

/**
 * Groon v0.19.4 — 채팅·피드 본문의 `@닉네임` 을 굵은 잉크블랙으로 렌더한다.
 *
 * 텍스트 조각은 React 텍스트 노드로만 그린다(innerHTML 주입 금지 → XSS 불가).
 * 실제 유저와 매칭되지 않는 `@단어` 는 손대지 않고 그대로 흘려보낸다.
 */
export function MentionText({ text, users, me, onOpenUser }: MentionTextProps) {
  const segments = parseMentionSegments(text, users, me)
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind !== 'mention' || !segment.name) {
          return <Fragment key={`t-${index}`}>{segment.text}</Fragment>
        }
        const name = segment.name
        const className = cn('mention', segment.isSelf && 'is-me')
        if (onOpenUser) {
          return (
            <button
              key={`m-${index}`}
              type="button"
              className={className}
              data-mention={name}
              data-mention-me={segment.isSelf ? 'true' : undefined}
              onClick={(event) => {
                event.stopPropagation()
                onOpenUser(name)
              }}
            >
              @{name}
            </button>
          )
        }
        return (
          <span
            key={`m-${index}`}
            className={className}
            data-mention={name}
            data-mention-me={segment.isSelf ? 'true' : undefined}
          >
            @{name}
          </span>
        )
      })}
    </>
  )
}
