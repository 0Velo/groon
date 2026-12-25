import { cn } from '../lib/format'
import type { MentionUser } from '../lib/mentions'
import { useI18n } from '../lib/i18n'
import { Avatar } from './Avatar'

interface MentionSuggestListProps {
  users: MentionUser[]
  activeIndex: number
  onPick: (user: MentionUser) => void
  onHover: (index: number) => void
  /** 댓글 시트처럼 흐름 안에 놓을 때 — 입력창 바로 위에 붙는다. */
  inline?: boolean
}

/**
 * Groon v0.19.4 — 슬림 모노크롬 `@` 자동완성 팝업.
 * 항목은 작은 프사 + 깔끔한 닉네임만(역할·인증 배지 없음). 최대 6명.
 */
export function MentionSuggestList({ users, activeIndex, onPick, onHover, inline = false }: MentionSuggestListProps) {
  const { t } = useI18n()
  return (
    <div
      className={cn('mention-pop', inline && 'mention-pop--inline')}
      role="listbox"
      aria-label={t('mention.suggestAria')}
      data-mention-pop
    >
      {users.length === 0 ? (
        <div className="mention-empty" role="status" data-mention-empty>
          {t('mention.empty')}
        </div>
      ) : (
        users.map((user, index) => (
          <button
            key={user.name}
            type="button"
            role="option"
            aria-selected={index === activeIndex}
            className={cn('mention-item', index === activeIndex && 'is-active')}
            data-mention-item={user.name}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => onHover(index)}
            onClick={() => onPick(user)}
          >
            <Avatar name={user.name} size={24} mine={user.isSelf} photo={user.avatarUrl ?? null} />
            <span className="mention-item-name">{user.name}</span>
          </button>
        ))
      )}
    </div>
  )
}
