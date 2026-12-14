import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Settings2 } from 'lucide-react'
import targetIcon from '../assets/icons/target.png'
import type { FeedItem, SignalItem, SocketStatus } from '../lib/types'
import { cn } from '../lib/format'
import { FOLLOWED_AUTHORS } from '../lib/seed'
import { useMarket } from '../hooks/useMarket'
import { useNow } from '../hooks/useUi'
import { Avatar } from './Avatar'
import { ChatRow } from './ChatRow'
import { LiveBadge } from './LiveBadge'
import { Segmented } from './Segmented'
import { SignalCard } from './SignalCard'

type Filter = 'all' | 'chat' | 'signal'

interface FeedScreenProps {
  items: FeedItem[]
  name: string
  authed: boolean
  photo: string | null
  desktop: boolean
  status: SocketStatus
  hidden: boolean
  followingOnly: boolean
  onOpenSignal: (signal: SignalItem) => void
  onShareSignal: () => void
  onSettings: () => void
  onLogin: () => void
  onSendChat: (text: string) => void
  /** Admin only: show delete buttons on every item. */
  isAdmin?: boolean
  onDeleteItem?: (id: string) => void
}

export function FeedScreen({
  items,
  name,
  authed,
  photo,
  desktop,
  status,
  hidden,
  followingOnly,
  onOpenSignal,
  onShareSignal,
  onSettings,
  onLogin,
  onSendChat,
  isAdmin = false,
  onDeleteItem,
}: FeedScreenProps) {
  const { prices } = useMarket()
  const now = useNow()
  const [filter, setFilter] = useState<Filter>('all')
  const [text, setText] = useState('')
  const [pendingDelete, setPendingDelete] = useState<FeedItem | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const stickRef = useRef(true)
  const prevCountRef = useRef(0)
  const prevFilterRef = useRef<Filter>('all')

  const shown = useMemo(() => {
    const base = followingOnly
      ? items.filter((item) => item.author === name || FOLLOWED_AUTHORS.includes(item.author))
      : items
    return filter === 'all' ? base : base.filter((item) => item.kind === filter)
  }, [items, filter, followingOnly, name])

  const pinToBottom = (smooth = false) => {
    const list = listRef.current
    if (!list || !stickRef.current) return
    if (smooth) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' })
    else list.scrollTop = list.scrollHeight
  }

  useEffect(() => {
    // First load and filter switches jump instantly; a new message glides.
    const isNewMessage = prevCountRef.current > 0 && shown.length > prevCountRef.current && prevFilterRef.current === filter
    pinToBottom(isNewMessage)
    prevCountRef.current = shown.length
    prevFilterRef.current = filter
    if (isNewMessage) return
    // Web fonts land after the first paint and change row heights.
    const timer = window.setTimeout(() => pinToBottom(false), 150)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.length, filter])

  useEffect(() => {
    let alive = true
    document.fonts?.ready.then(() => {
      if (alive) pinToBottom()
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleScroll = () => {
    const list = listRef.current
    if (!list) return
    stickRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 96
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = text.trim()
    if (!trimmed) return
    onSendChat(trimmed)
    setText('')
    stickRef.current = true
  }

  return (
    <section className={cn('pane feed-pane', hidden && 'is-hidden')} aria-hidden={hidden || undefined}>
      <header className="feed-head">
        <div className="feed-title">
          <h1 className="brand">ChartMate</h1>
          <LiveBadge status={status} />
        </div>
        <div className="feed-actions">
          {desktop ? (
            <button type="button" className="icon-btn" onClick={onSettings} aria-label="설정">
              <Settings2 size={18} strokeWidth={1.9} />
            </button>
          ) : null}
          {authed ? (
            <button type="button" className="avatar-btn" onClick={onSettings} aria-label="내 프로필">
              <Avatar name={name} size={30} mine photo={photo} />
            </button>
          ) : (
            <button type="button" className="login-pill" onClick={onLogin}>
              로그인
            </button>
          )}
        </div>
      </header>

      <div className="feed-filter">
        <Segmented
          label="피드 필터"
          options={[
            { value: 'all', label: '전체' },
            { value: 'chat', label: '채팅' },
            { value: 'signal', label: '타점' },
          ]}
          value={filter}
          onChange={setFilter}
        />
      </div>

      <div className="feed-list" ref={listRef} onScroll={handleScroll}>
        {shown.length === 0 ? (
          <p className="feed-empty">
            {followingOnly ? '팔로우한 트레이더의 글이 없습니다' : '아직 글이 없습니다'}
          </p>
        ) : (
          shown.map((item, index) => {
            const prev = shown[index - 1]
            const grouped =
              item.kind === 'chat' &&
              prev?.kind === 'chat' &&
              prev.author === item.author &&
              item.createdAt - prev.createdAt < 5 * 60 * 1000
            return item.kind === 'chat' ? (
              <ChatRow
                key={item.id}
                item={item}
                mine={item.author === name}
                now={now}
                photo={photo}
                grouped={grouped}
                onDelete={isAdmin && onDeleteItem ? () => setPendingDelete(item) : undefined}
              />
            ) : (
              <SignalCard
                key={item.id}
                signal={item}
                price={prices[item.instId]}
                mine={item.author === name}
                now={now}
                photo={photo}
                onOpen={onOpenSignal}
                onDelete={isAdmin && onDeleteItem ? () => setPendingDelete(item) : undefined}
              />
            )
          })
        )}
      </div>

      {pendingDelete ? (
        <div className="confirm-root">
          <div className="confirm-backdrop" onClick={() => setPendingDelete(null)} aria-hidden="true" />
          <div className="confirm-card" role="alertdialog" aria-modal="true" aria-label="글 삭제">
            <h3 className="confirm-title">글 삭제</h3>
            <p className="confirm-text">
              {pendingDelete.author} 님의 {pendingDelete.kind === 'chat' ? '채팅' : '타점'}을 삭제합니다. 되돌릴 수
              없습니다.
            </p>
            <div className="confirm-actions">
              <button type="button" className="confirm-btn" onClick={() => setPendingDelete(null)}>
                취소
              </button>
              <button
                type="button"
                className="confirm-btn confirm-btn--danger"
                onClick={() => {
                  onDeleteItem?.(pendingDelete.id)
                  setPendingDelete(null)
                }}
              >
                삭제
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <form className="composer" onSubmit={submit}>
        <button type="button" className="share-btn" onClick={onShareSignal} aria-label="타점 공유">
          <img className="share-icon" src={targetIcon} alt="" aria-hidden="true" width={18} height={18} draggable={false} />
          타점
        </button>
        <input
          className="composer-input"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onFocus={() => {
            stickRef.current = true
            window.setTimeout(() => pinToBottom(true), 250)
          }}
          placeholder="메시지"
          aria-label="메시지"
          enterKeyHint="send"
          maxLength={280}
          autoComplete="off"
        />
        <button type="submit" className="send-btn" disabled={!text.trim()} aria-label="보내기">
          <ArrowUp size={17} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </form>
    </section>
  )
}
