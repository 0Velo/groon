import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ChevronRight, CornerUpLeft, Plus, X } from 'lucide-react'
import type { FeedItem, QuoteRef, SignalItem, SocketStatus } from '../lib/types'
import { cn, fmtPnl, fmtPrice, precisionFor } from '../lib/format'
import { usePaper } from '../hooks/usePaper'
import {
  PAPER_MARGIN,
  paperCloseLabel,
  paperPnlPct,
  paperPnlPoints,
  paperTone,
  type PaperPosition,
} from '../lib/paper'
import { saveShareCard, shareCardForPaper, shareCardForSignal } from '../lib/shareCard'
import { fmtPoints, fmtSignedPoints } from '../lib/predictions'
import { copySourceOf, isCopyOf, isOpenSignal } from '../lib/signal'
import { isTopLayer, popLayer, pushLayer } from '../lib/layers'
import { baseOf } from '../lib/symbols'
import { pushToast } from '../lib/toast'
import {
  isNearBottom,
  restoreAfterFailedSend,
  scrollActionFor,
  shouldIgnoreEnterForIme,
  splitFresh,
} from '../lib/feedScroll'
import type { FollowsState } from '../hooks/useFollows'
import { useMarket } from '../hooks/useMarket'
import { useNow, useOnline } from '../hooks/useUi'
import type { PresenceState } from '../hooks/usePresence'
import { Avatar } from './Avatar'
import { ChatRow } from './ChatRow'
import { LoadBanner } from './LoadBanner'
import { PollCard } from './PollCard'
import { SignalCard } from './SignalCard'
import { prepareChatImage, type PreparedImage } from '../lib/image'
import { useProfiles } from '../hooks/useProfiles'
import type { ProfileTarget } from './ProfileDetailSheet'
import { SignalManageSheet } from './SignalManageSheet'
import type { CloseReason } from '../hooks/useFeed'
import { useSocial } from '../hooks/useSocial'
import { CommentsSheet } from './CommentsSheet'
import { OnlineUsersSheet } from './OnlineUsersSheet'
import { RankingSheet } from './RankingSheet'
import { TickerStrip } from './TickerStrip'
import { ActivityStrip } from './ActivityStrip'
import { useReactions } from '../hooks/useReactions'
import { computeGrades } from '../lib/grade'
import { EventSheet } from './EventSheet'
import { ComposeSheet } from './ComposeSheet'
import { TopBar } from './TopBar'

type Filter = 'all' | 'following' | 'signal' | 'chat' | 'poll'

const FILTER_TABS: { value: Filter; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'signal', label: '타점' },
  { value: 'poll', label: '투표' },
  { value: 'chat', label: '채팅' },
  { value: 'following', label: '팔로잉' },
]

/** Snapshot shown in the quote row of a reply. */
function quoteOf(item: FeedItem): QuoteRef {
  if (item.kind === 'signal') {
    return {
      id: item.id,
      author: item.author,
      text: `${baseOf(item.instId)} ${item.side === 'long' ? '롱' : '숏'} ${item.leverage}x`,
    }
  }
  const body = item.kind === 'poll' ? `📊 ${item.question}` : item.text.trim() || (item.imageUrl ? '사진' : '')
  return { id: item.id, author: item.author, text: body.slice(0, 80) }
}
interface FeedScreenProps {
  items: FeedItem[]
  name: string
  authed: boolean
  photo: string | null
  desktop: boolean
  status: SocketStatus
  /** App 에서 한 번 구독한 접속 상태 — 헤더 배지·접속자 목록이 쓴다. */
  presence: PresenceState
  hidden: boolean
  /** Real follow graph (server table or local fallback). */
  follows: FollowsState
  onToggleFollow: (author: string) => void
  onOpenSignal: (signal: SignalItem) => void
  /** 상단 시세 스트립을 누르면 그 종목 차트로. */
  onOpenSymbol?: (instId: string) => void
  onShareSignal: () => void
  onSettings: () => void
  /** 데스크탑: 오른쪽 예측 화면으로 전환 (모바일은 탭바). */
  onPredict?: () => void
  onLogin: () => void
  onSendChat: (text: string, image?: PreparedImage, quote?: QuoteRef) => Promise<boolean>
  /** Returns true when a guest was sent to login instead of the picker. */
  onRequireLogin?: () => boolean
  /** Called when a guest's 사진 첨부 was sent to login: replay it after sign-in. */
  onGuestAttach?: () => void
  /** Bumped after sign-in to open the photo picker the guest originally asked for. */
  attachRequest?: number
  /** Admin only: show delete buttons on every item. */
  isAdmin?: boolean
  onDeleteItem?: (id: string) => void
  onOpenProfile?: (target: ProfileTarget) => void
  onUpdateSignalLevels?: (id: string, tp: number, sl: number) => Promise<boolean>
  onCloseSignal?: (id: string, closePrice: number, reason: CloseReason) => Promise<boolean>
  /** 추가매수(평단 재계산) · 레버리지 변경 · 스위칭 — 내 타점 관리 시트에서 쓴다. */
  onAddPosition?: (id: string, addPrice: number, addPercent: number) => Promise<boolean>
  onChangeLeverage?: (id: string, leverage: number) => Promise<boolean>
  onSwitchSignal?: (id: string, live: number) => Promise<boolean>
  /** 원클릭 따라타기 — 같은 타점을 내 것으로 올린다(로그인 확인은 이 화면에서 끝낸다). */
  onCopySignal?: (signal: SignalItem) => void
  /** 투표 시트 열기 — 게스트면 로그인으로 보내고 true 를 돌려준다. */
  onOpenPoll?: () => void
  /** 서버 피드를 다시 읽기 — 오프라인·조회 실패 배너의 '다시 시도'. */
  onRetryLoad?: () => void
  /** 피드 조회가 폴백(로컬)으로 떨어졌는가 — 배너를 띄우는 기준. */
  stale?: boolean
  /** 상단 랭킹 시트 — App 의 공용 헤더와 같은 상태를 쓴다. */
  rankingOpen?: boolean
  onOpenRanking?: () => void
  onCloseRanking?: () => void
}

export function FeedScreen({
  items,
  name,
  authed,
  photo,
  desktop,
  status,
  presence,
  hidden,
  follows,
  onToggleFollow,
  onOpenSignal,
  onOpenSymbol,
  onShareSignal,
  onSettings,
  onPredict,
  onLogin,
  onSendChat,
  onRequireLogin,
  onGuestAttach,
  attachRequest = 0,
  isAdmin = false,
  onDeleteItem,
  onOpenProfile,
  onUpdateSignalLevels,
  onCloseSignal,
  onAddPosition,
  onChangeLeverage,
  onSwitchSignal,
  onCopySignal,
  onOpenPoll,
  onRetryLoad,
  stale = false,
  rankingOpen: rankingOpenProp,
  onOpenRanking: onOpenRankingProp,
  onCloseRanking: onCloseRankingProp,
}: FeedScreenProps) {
  const { prices, ensureTicker } = useMarket()
  const now = useNow()
  const online = useOnline()
  /** 내 모의 따라타기 — 이 기기에 저장되는 종이 포지션. */
  const paper = usePaper()
  // 피드에 없는(오래된) 타점을 따라타고 있어도 실시간 시세가 붙게.
  useEffect(() => {
    for (const pos of paper.openList) ensureTicker(pos.instId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper.openList.map((pos) => pos.instId).join(','), ensureTicker])

  const notifyShare = (result: 'shared' | 'downloaded' | 'canceled' | 'failed') => {
    if (result === 'failed') pushToast('인증샷을 만들지 못했어요', 'error')
    else if (result === 'shared') pushToast('인증샷 카드를 공유했어요', 'success')
    else if (result === 'downloaded') pushToast('인증샷 카드를 저장했어요', 'success')
  }

  const openPaper = (signal: SignalItem) => {
    const created = paper.open(signal)
    if (!created) return
    pushToast(`${baseOf(signal.instId)} ${signal.side === 'long' ? '롱' : '숏'} 모의 진입 · 따라타는 중`, 'success')
  }

  const closePaper = (position: PaperPosition) => {
    const live = prices[position.instId]?.last
    if (!live) {
      pushToast('시세를 불러오는 중이에요. 잠시 뒤 다시 눌러 주세요', 'error')
      return
    }
    const closed = paper.close(position.id, live)
    if (!closed) return
    const pct = paperPnlPct(closed, closed.closePrice)
    pushToast(`모의 ${paperCloseLabel(closed.closeReason)} · ${fmtPnl(pct)}`, (pct ?? 0) >= 0 ? 'success' : 'info')
  }

  const sharePaper = (position: PaperPosition) => {
    void saveShareCard(shareCardForPaper(position, prices[position.instId]?.last)).then(notifyShare)
  }

  const shareSignal = (signal: SignalItem) => {
    void saveShareCard(shareCardForSignal(signal, prices[signal.instId]?.last)).then(notifyShare)
  }
  const [filter, setFilter] = useState<Filter>('all')
  const [text, setText] = useState('')
  /** Message being answered: the composer shows a quote bar until sent/cleared. */
  const [replyTo, setReplyTo] = useState<FeedItem | null>(null)
  const [pendingDelete, setPendingDelete] = useState<FeedItem | null>(null)
  const deleteId = useId()
  const [manageSignal, setManageSignal] = useState<SignalItem | null>(null)
  const [pendingImage, setPendingImage] = useState<PreparedImage | null>(null)
  const [preparingImage, setPreparingImage] = useState(false)
  const [commentItem, setCommentItem] = useState<FeedItem | null>(null)
  const [rankingLocalOpen, setRankingLocalOpen] = useState(false)
  const rankingOpen = rankingOpenProp ?? rankingLocalOpen
  const openRanking = onOpenRankingProp ?? (() => setRankingLocalOpen(true))
  const closeRanking = onCloseRankingProp ?? (() => setRankingLocalOpen(false))
  const [onlineOpen, setOnlineOpen] = useState(false)
  const [eventOpen, setEventOpen] = useState(false)
  const [composeOpen, setComposeOpen] = useState(false)
  const [newBelow, setNewBelow] = useState(false)
  const social = useSocial(items.map((i) => i.id), name, photo, isAdmin)
  const reactions = useReactions()
  const grades = useMemo(() => computeGrades(items, prices), [items, prices])
  const requireAuth = () => {
    if (authed) return false
    if (onRequireLogin?.()) return true
    onLogin()
    return true
  }
  const fileRef = useRef<HTMLInputElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const stickRef = useRef(true)
  const prevCountRef = useRef(0)
  const prevFilterRef = useRef<Filter>('all')
  const prevIdsRef = useRef<Set<string>>(new Set())
  /** 한글 IME 조합 중인가 — 조합 중 Enter 를 전송으로 오인하지 않는다. */
  const composingRef = useRef(false)
  /** 전송으로 비운 직후 IME 가 마지막 글자를 되살렸을 때, 조합이 끝나면 한 번 더 지운다. */
  const imeClearedRef = useRef(false)
  const pinRafsRef = useRef<number[]>([])
  const pinTimersRef = useRef<number[]>([])

  // Delete confirmation joins the dialog stack so Escape closes only the
  // top-most layer instead of the sheet or viewer behind it.
  useEffect(() => {
    if (!pendingDelete) return
    pushLayer(deleteId)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTopLayer(deleteId)) setPendingDelete(null)
    }
    document.addEventListener('keydown', onKey)
    return () => {
      popLayer(deleteId)
      document.removeEventListener('keydown', onKey)
    }
  }, [pendingDelete, deleteId])

  // A guest who tapped 사진 첨부 and then signed in gets the picker back.
  // (Browsers may still require a fresh tap: the login round-trip can eat
  // the transient user activation.)
  useEffect(() => {
    if (!attachRequest) return
    fileRef.current?.click()
  }, [attachRequest])

  const shown = useMemo(() => {
    const mineOrFollowed = (item: FeedItem) =>
      item.author === name || follows.followingList.includes(item.author)
    if (filter === 'following') return items.filter(mineOrFollowed)
    // '전체'는 항상 전부 보여 준다 — 팔로우 필터는 '팔로잉' 탭에서만.
    if (filter === 'all') return items
    return items.filter((item) => item.kind === filter)
  }, [items, filter, name, follows.followingList])

  // 따라타기 상태 — 표식(`@원작자 타점 따라타기`)이 있는 진행 중 사본을 세어
  // 원글 카드에 "따라탄 사람 N명"을 보이고, 내 사본이 있으면 '따라탐'으로 잠근다.
  const copyState = useMemo(() => {
    const signals = items.filter((item): item is SignalItem => item.kind === 'signal')
    const copies = signals.filter((item) => isOpenSignal(item) && copySourceOf(item) !== null)
    const map = new Map<string, { count: number; mine: boolean }>()
    if (!copies.length) return map
    for (const source of signals) {
      if (!isOpenSignal(source)) continue
      let count = 0
      let mine = false
      for (const copy of copies) {
        if (copy.author === source.author || !isCopyOf(copy, source)) continue
        count += 1
        if (copy.author === name) mine = true
      }
      if (count) map.set(source.id, { count, mine })
    }
    return map
  }, [items, name])

  const emptyText =
    filter === 'following'
      ? '팔로우한 트레이더의 글이 없습니다'
      : filter === 'signal'
        ? '아직 공유된 타점이 없습니다'
        : filter === 'poll'
          ? '아직 올라온 투표가 없습니다'
          : '아직 글이 없습니다'
  const emptyHint =
    filter === 'following'
      ? '프로필이나 랭킹에서 팔로우를 눌러 모아 보세요'
      : filter === 'signal'
        ? '＋ 버튼으로 첫 진입 구간을 공유해보세요'
        : filter === 'poll'
          ? '＋ 버튼으로 첫 투표를 만들어 보세요'
          : '첫 메시지를 남겨 대화를 시작해보세요'

  // Other users' profile photos (guests included) + 운영자/가입회원 배지,
  // 모두 public_profiles 뷰 하나에서 온다.
  const profileMap = useProfiles(items.map((i) => i.author))

  const clearPendingPins = () => {
    for (const id of pinRafsRef.current) cancelAnimationFrame(id)
    for (const id of pinTimersRef.current) window.clearTimeout(id)
    pinRafsRef.current = []
    pinTimersRef.current = []
  }

  /** 맨 아래로 즉시 안착. CSS scroll-behavior:smooth 가 남아 있으면 scrollTop 대입도
   *  애니메이션이 되어 도중에 끊겼으므로, 항상 즉시 이동만 쓴다. */
  const pinToBottom = (force = false) => {
    const list = listRef.current
    if (!list || (!force && !stickRef.current)) return
    list.scrollTop = list.scrollHeight
  }

  // 낙관적 메시지·카드가 실제로 그려진 다음 프레임에 맞추고, 이미지·아바타·폰트가
  // 뒤늦게 자리를 잡으며 높이가 변해도 맨 아래를 유지한다. 사용자가 위로 올리면
  // (stickRef=false) 예약된 핀은 스스로 멈춘다.
  const pinAfterLayout = () => {
    stickRef.current = true
    setNewBelow(false)
    clearPendingPins()
    const pin = () => {
      if (stickRef.current) pinToBottom()
    }
    // 레이아웃 이펙트처럼 DOM 이 이미 갱신된 시점이면 여기서 바로 닿는다.
    pinToBottom()
    const raf1 = requestAnimationFrame(() => {
      pin()
      const raf2 = requestAnimationFrame(pin)
      pinRafsRef.current.push(raf2)
    })
    pinRafsRef.current.push(raf1)
    for (const ms of [80, 200, 450, 900]) {
      pinTimersRef.current.push(window.setTimeout(pin, ms))
    }
  }

  // Latest item is at the BOTTOM (chronological feed). A new signal must
  // never land unseen: own posts force-scroll (and leave the chat filter),
  // other people's posts scroll only if already near the bottom, otherwise
  // a "새 글" button appears. Layout effect so the pin happens before paint.
  useLayoutEffect(() => {
    const prevIds = prevIdsRef.current
    const { fresh, isFirstLoad, ownFresh } = splitFresh(prevIds, items, name)
    prevIdsRef.current = new Set(items.map((item) => item.id))
    const action = scrollActionFor({
      isFirstLoad,
      freshCount: fresh.length,
      ownFresh,
      stuckToBottom: stickRef.current,
    })
    if (action === 'none') return
    if (action === 'notify') {
      setNewBelow(true)
      return
    }
    if (ownFresh) {
      // Sharing a signal while on the 채팅 filter hid the new card entirely.
      const hiddenByFilter =
        filter === 'chat' || filter === 'signal' ? fresh.some((item) => item.kind !== filter) : false
      if (hiddenByFilter) setFilter('all')
    }
    pinAfterLayout()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  useEffect(() => {
    // Filter switches jump to the latest item instantly.
    if (prevFilterRef.current !== filter) {
      prevFilterRef.current = filter
      pinAfterLayout()
    }
    prevCountRef.current = shown.length
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.length, filter])

  useLayoutEffect(() => {
    // Returning to the chat tab: pane was display:none, scrollHeight was 0,
    // so any earlier pin was lost. Re-pin to the latest item before paint.
    if (!hidden) pinAfterLayout()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden])

  useEffect(() => {
    // Content height changes with no scroll event (lazy photos finishing, avatars,
    // cards expanding, keyboard resizing the list). While we're supposed to be
    // stuck to the bottom, re-pin after any such change; never while the user
    // is reading older messages.
    const list = listRef.current
    if (!list) return
    let raf = 0
    const keepBottom = () => {
      if (!stickRef.current) return
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        if (stickRef.current) pinToBottom()
      })
    }
    const ro = new ResizeObserver(keepBottom)
    const observeChildren = () => {
      for (const child of Array.from(list.children)) ro.observe(child)
    }
    observeChildren()
    ro.observe(list)
    const mo = new MutationObserver(() => {
      observeChildren()
      keepBottom()
    })
    mo.observe(list, { childList: true, subtree: true, characterData: true })
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      mo.disconnect()
      clearPendingPins()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    let alive = true
    document.fonts?.ready.then(() => {
      if (alive && stickRef.current) pinToBottom()
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleScroll = () => {
    const list = listRef.current
    if (!list) return
    stickRef.current = isNearBottom(list)
    if (stickRef.current) setNewBelow(false)
  }

  const pickImage = async (file: File | undefined) => {
    if (!file) return
    setPreparingImage(true)
    try {
      setPendingImage(await prepareChatImage(file))
      stickRef.current = true
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      const message =
        code === 'TYPE'
          ? '이미지 파일만 올릴 수 있어요'
          : code === 'SIZE'
            ? '사진은 5MB 이하만 올릴 수 있어요'
            : '사진을 읽지 못했어요'
      window.dispatchEvent(new CustomEvent('tcapp:toast', { detail: { message, type: 'error' } }))
    } finally {
      setPreparingImage(false)
    }
  }

  /** 전송 버튼·Enter 공용. 입력창은 네트워크 응답을 기다리지 않고 즉시 비운다. */
  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault()
    // 한글 조합 중의 Enter 는 아직 조합 확정 전이다 — 그대로 두고 다음 Enter 를 기다린다.
    if (composingRef.current) return
    const trimmed = text.trim()
    const image = pendingImage ?? undefined
    if ((!trimmed && !image) || preparingImage) return
    const reply = replyTo
    const quote = reply ? quoteOf(reply) : undefined

    // 낙관적 전송: sendChat 이 피드에 메시지를 바로 덧붙이므로, 여기서도 기다리지
    // 않고 입력 state 와 DOM 값·첨부·답장 표시를 그 자리에서 비운다.
    setText('')
    setPendingImage(null)
    setReplyTo(null)
    imeClearedRef.current = composingRef.current
    if (composingRef.current) {
      // 조합이 끝나는 순간(compositionend)이 지나면 더 이상 잔여 글자를 막지 않는다.
      window.setTimeout(() => {
        imeClearedRef.current = false
      }, 400)
    }
    if (inputRef.current) inputRef.current.value = ''
    stickRef.current = true
    setNewBelow(false)
    pinAfterLayout()

    const sent = await onSendChat(trimmed, image, quote)
    if (sent) {
      if (quote) pushToast(`${quote.author} 님에게 답장을 보냈습니다`, 'success')
      return
    }
    // 실패: 서버에 못 들어간 메시지는 피드에서 거둬졌으니, 그 사이 새로 입력하지
    // 않았다면 보내려던 내용을 입력창에 돌려준다.
    setText((current) => restoreAfterFailedSend(current, trimmed))
    setPendingImage((current) => current ?? image ?? null)
    setReplyTo((current) => current ?? reply)
  }

  // Quote row tap: jump back to the original message (signal opens its chart).
  const jumpToQuote = (quote: QuoteRef) => {
    const original = items.find((item) => item.id === quote.id)
    if (original?.kind === 'signal') {
      onOpenSignal(original)
      return
    }
    const node = listRef.current?.querySelector<HTMLElement>(`[data-item-id="${quote.id}"]`)
    if (!node) {
      pushToast('원글을 찾을 수 없어요', 'error')
      return
    }
    stickRef.current = false
    node.scrollIntoView({ block: 'center', behavior: 'smooth' })
    node.classList.remove('is-flash')
    void node.offsetWidth
    node.classList.add('is-flash')
    window.setTimeout(() => node.classList.remove('is-flash'), 1200)
  }

  const startReply = (item: FeedItem) => {
    setReplyTo(item)
    stickRef.current = true
    window.setTimeout(() => {
      if (stickRef.current) pinToBottom()
    }, 120)
  }

  return (
    <section className={cn('pane feed-pane', hidden && 'is-hidden')} aria-hidden={hidden || undefined}>
      <header className="feed-head">
        <TopBar
          presence={presence}
          status={status}
          authed={authed}
          desktop={desktop}
          onOpenRanking={openRanking}
          onOpenOnline={() => setOnlineOpen(true)}
          onLogin={onLogin}
          onSettings={desktop ? onSettings : undefined}
          onPredict={desktop ? onPredict : undefined}
        />
        <div className="filter-row" role="tablist" aria-label="피드 필터">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={filter === tab.value}
              className={cn('ftab', filter === tab.value && 'active')}
              onClick={() => setFilter(tab.value)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      <TickerStrip onOpenSymbol={onOpenSymbol} />

      <ActivityStrip items={items} prices={prices} />

      <button
        type="button"
        className="event-banner"
        onClick={() => setEventOpen(true)}
        aria-label="크리스마스 SOL 지급 이벤트 조건 확인"
      >
        <b>크리스마스 SOL 지급 이벤트</b>
        <span>· 조건 확인</span>
        <ChevronRight size={13} strokeWidth={2.4} aria-hidden="true" />
      </button>

      {/* v0.9.8 시안 v2 — 작성 바는 피드 최상단 (시세 → 활동 → 배너 → 작성 → 목록) */}
      <form
        className="composer compose"
        onSubmit={(event) => {
          void submit(event)
        }}
      >
        {replyTo ? (
          <div className="reply-bar" role="status">
            <CornerUpLeft size={13} strokeWidth={2.2} aria-hidden="true" />
            <span className="reply-bar-text">
              <b>{replyTo.author}</b>에게 답장
            </span>
            <button
              type="button"
              className="reply-bar-close"
              onClick={() => setReplyTo(null)}
              aria-label="답장 취소"
            >
              <X size={13} strokeWidth={2.4} />
            </button>
          </div>
        ) : null}
        {pendingImage ? (
          <div className="composer-preview">
            <img className="composer-preview-img" src={pendingImage.dataUrl} alt="첨부 사진 미리보기" />
            <span className="composer-preview-name">{pendingImage.name}</span>
            <button
              type="button"
              className="icon-btn icon-btn--sm"
              onClick={() => setPendingImage(null)}
              aria-label="첨부 사진 제거"
            >
              <X size={15} strokeWidth={2} />
            </button>
          </div>
        ) : null}
        <div className="composer-row">
          <button
            type="button"
            className="composer-avatar av-hit"
            onClick={() =>
              onOpenProfile
                ? onOpenProfile({ author: name, avatarUrl: photo, isAdmin, mine: true })
                : undefined
            }
            aria-label="내 프로필 보기"
          >
            <Avatar name={name} size={40} mine photo={photo} />
          </button>
          <button type="button" className="plus-btn" onClick={() => setComposeOpen(true)} aria-label="타점·투표·사진 올리기">
            <Plus size={22} strokeWidth={1.9} aria-hidden="true" />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            aria-hidden="true"
            tabIndex={-1}
            onChange={(event) => {
              void pickImage(event.target.files?.[0])
              event.target.value = ''
            }}
          />
          <input
            ref={inputRef}
            className="composer-input"
            value={text}
            onChange={(event) => {
              // 전송 직후 IME 조합이 남긴 글자는 받지 않고 빈 입력창을 지킨다.
              if (imeClearedRef.current) {
                event.currentTarget.value = ''
                setText('')
                return
              }
              setText(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              if (
                shouldIgnoreEnterForIme({
                  key: event.key,
                  isComposing: event.nativeEvent.isComposing,
                  keyCode: event.nativeEvent.keyCode,
                }) || composingRef.current
              ) {
                // 한글 IME 조합 확정용 Enter — 전송하지 않고 다음 Enter 를 기다린다.
                return
              }
              // 폼 기본 제출 대신 여기서 한 번만 처리해 중복 전송을 막는다.
              event.preventDefault()
              void submit()
            }}
            onCompositionStart={() => {
              composingRef.current = true
            }}
            onCompositionEnd={(event) => {
              composingRef.current = false
              // 조합 중이던 글자를 비우고 보낸 직후: IME 가 마지막 글자를 DOM 에
              // 되살리면 그 글자까지 지워 빈 입력창을 지킨다.
              if (imeClearedRef.current) {
                imeClearedRef.current = false
                if (event.currentTarget.value) {
                  event.currentTarget.value = ''
                  setText('')
                }
              }
            }}
            onFocus={() => {
              stickRef.current = true
              window.setTimeout(() => {
                if (stickRef.current) pinToBottom()
              }, 250)
            }}
            placeholder="타점이나 생각 남기기"
            aria-label="타점이나 생각 남기기"
            enterKeyHint="send"
            maxLength={280}
            autoComplete="off"
          />
          <button
            type="submit"
            className="send-btn"
            disabled={(!text.trim() && !pendingImage) || preparingImage}
            aria-label="보내기"
            // Keep the input focused: letting mousedown move focus closes the
            // :has(.composer-input:focus) layout (tab bar returns), which shifts
            // the button mid-tap on Android/Chromium and swallows the tap.
            onMouseDown={(event) => event.preventDefault()}
          >
            게시
          </button>
        </div>
      </form>

      <LoadBanner show={!online || stale} onRetry={onRetryLoad} />

      {paper.openList.length > 0 || paper.closedList.length > 0 ? (
        <section className="paper-panel" aria-label="내 모의 따라타기">
          <div className="paper-head">
            <span className="paper-title">내 모의 따라타기</span>
            <span className="paper-seed">모의 시드 {fmtPoints(PAPER_MARGIN)}</span>
          </div>
          <div className="paper-rows">
            {paper.openList.map((position) => {
              const live = prices[position.instId]?.last
              const pct = live ? paperPnlPct(position, live) : null
              const tone = paperTone(pct)
              const points = paperPnlPoints(pct)
              const ref = live ?? position.entry
              const precision = ref >= 1000 ? 2 : precisionFor(ref)
              return (
                <div key={position.id} className="paper-row" data-paper-id={position.id}>
                  <div className="paper-info">
                    <b className="paper-sym">{baseOf(position.instId)}</b>
                    <span className={cn('paper-side', position.side)}>
                      {position.side === 'long' ? '롱' : '숏'} {position.leverage}x
                    </span>
                    <span className="paper-by">@{position.author}</span>
                  </div>
                  <div className="paper-nums">
                    <b className={cn('paper-pct num', tone)}>{fmtPnl(pct)}</b>
                    <span className="paper-sub num">
                      진입 {fmtPrice(position.entry, precision)}
                      {points !== null ? ` · ${fmtSignedPoints(points)}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="paper-close-btn"
                    aria-label={`${baseOf(position.instId)} 모의 포지션 종료`}
                    onClick={() => closePaper(position)}
                  >
                    종료
                  </button>
                </div>
              )
            })}
            {paper.closedList.slice(0, 2).map((position) => {
              const pct = paperPnlPct(position, position.closePrice)
              const tone = paperTone(pct)
              const points = paperPnlPoints(pct)
              return (
                <div key={position.id} className="paper-row is-closed" data-paper-id={position.id}>
                  <div className="paper-info">
                    <b className="paper-sym">{baseOf(position.instId)}</b>
                    <span className={cn('paper-side', position.side)}>
                      {position.side === 'long' ? '롱' : '숏'} {position.leverage}x
                    </span>
                    <span className="paper-done">{paperCloseLabel(position.closeReason)}</span>
                  </div>
                  <div className="paper-nums">
                    <b className={cn('paper-pct num', tone)}>{fmtPnl(pct)}</b>
                    <span className="paper-sub num">
                      모의 {points === null ? '—' : fmtSignedPoints(points)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="paper-share-btn"
                    aria-label={`${baseOf(position.instId)} 모의 결과 인증샷 저장`}
                    onClick={() => sharePaper(position)}
                  >
                    인증샷
                  </button>
                  <button
                    type="button"
                    className="paper-dismiss-btn"
                    aria-label="모의 기록 지우기"
                    onClick={() => paper.dismiss(position.id)}
                  >
                    <X size={14} strokeWidth={2.2} aria-hidden="true" />
                  </button>
                </div>
              )
            })}
          </div>
        </section>
      ) : null}

      <div className="feed-list" ref={listRef} onScroll={handleScroll}>
        {shown.length === 0 ? (
          <div className="feed-empty">
            <p className="feed-empty-title">{emptyText}</p>
            <p className="feed-empty-hint">{emptyHint}</p>
          </div>
        ) : (
          shown.map((item, index) => {
            const prev = shown[index - 1]
            const grouped =
              item.kind === 'chat' &&
              !item.replyTo &&
              !item.imageUrl &&
              prev?.kind === 'chat' &&
              !prev.replyTo &&
              !prev.imageUrl &&
              prev.author === item.author &&
              item.createdAt - prev.createdAt < 5 * 60 * 1000
            const pub = profileMap[item.author]
            // Own item: nickname match, or (admin) the item's admin snapshot —
            // covers nickname changes where author no longer equals my name.
            const mine = item.author === name || (isAdmin && item.authorIsAdmin === true)
            const authorPhoto = mine ? photo : item.authorAvatar ?? pub?.avatarUrl ?? null
            const authorIsAdmin = item.authorIsAdmin === true || pub?.isAdmin === true || (mine && isAdmin)
            // 뷰에 행이 없으면(아직 모름) 배지를 그리지 않는다 — 잘못 `기본`을 달지 않게.
            const authorIsMember = pub ? pub.isMember : undefined
            const openProfile = () =>
              onOpenProfile?.({
                author: item.author,
                avatarUrl: authorPhoto,
                isAdmin: authorIsAdmin,
                isMember: authorIsMember,
                joinedAt: pub?.joinedAt ?? null,
                mine,
              })
            // 따라타기 출처 — `@원작자` 를 누르면 그 사람 프로필로 바로 간다.
            const openSourceProfile = (author: string) => {
              const sourcePub = profileMap[author]
              onOpenProfile?.({
                author,
                avatarUrl: author === name ? photo : sourcePub?.avatarUrl ?? null,
                isAdmin: sourcePub?.isAdmin === true,
                isMember: sourcePub ? sourcePub.isMember : undefined,
                joinedAt: sourcePub?.joinedAt ?? null,
                mine: author === name,
              })
            }
            return item.kind === 'chat' ? (
              <ChatRow
                key={item.id}
                item={item}
                mine={mine}
                now={now}
                photo={authorPhoto}
                grouped={grouped}
                authorIsAdmin={authorIsAdmin}
                authorIsMember={authorIsMember}
                onOpenProfile={openProfile}
                replySignal={
                  item.replyTo
                    ? items.find(
                        (candidate): candidate is SignalItem =>
                          candidate.kind === 'signal' && candidate.id === item.replyTo,
                      ) ?? null
                    : null
                }
                onOpenReply={
                  item.replyTo
                    ? () => {
                        const original = items.find(
                          (candidate): candidate is SignalItem =>
                            candidate.kind === 'signal' && candidate.id === item.replyTo,
                        )
                        if (original) onOpenSignal(original)
                      }
                    : undefined
                }
                onDelete={isAdmin && onDeleteItem ? () => setPendingDelete(item) : undefined}
                likeCount={social.likes[item.id]?.count ?? 0}
                liked={social.likes[item.id]?.mine ?? false}
                commentCount={social.commentCounts[item.id] ?? 0}
                onLike={() => { if (!requireAuth()) void social.toggleLike(item.id) }}
                onComments={() => setCommentItem(item)}
                onReply={() => startReply(item)}
                onJumpToQuote={item.quote ? () => jumpToQuote(item.quote!) : undefined}
                grade={grades.get(item.author)}
                reactions={reactions.reactionsOf(item.id)}
                reactionRest={reactions.restOf(item.id)}
                onReact={(emoji) => reactions.toggle(item.id, emoji)}
              />
            ) : item.kind === 'poll' ? (
              <PollCard
                key={item.id}
                poll={item}
                mine={mine}
                now={now}
                photo={authorPhoto}
                authorIsAdmin={authorIsAdmin}
                authorIsMember={authorIsMember}
                tally={social.pollVotes[item.id]}
                onOpenProfile={openProfile}
                onDelete={isAdmin && onDeleteItem ? () => setPendingDelete(item) : undefined}
                onVote={(index) => {
                  if (requireAuth()) return
                  void social.castVote(item.id, index)
                }}
                likeCount={social.likes[item.id]?.count ?? 0}
                liked={social.likes[item.id]?.mine ?? false}
                commentCount={social.commentCounts[item.id] ?? 0}
                onLike={() => { if (!requireAuth()) void social.toggleLike(item.id) }}
                onComments={() => setCommentItem(item)}
                onReply={() => startReply(item)}
                grade={grades.get(item.author)}
                reactions={reactions.reactionsOf(item.id)}
                reactionRest={reactions.restOf(item.id)}
                onReact={(emoji) => reactions.toggle(item.id, emoji)}
              />
            ) : (
              <SignalCard
                key={item.id}
                signal={item}
                price={prices[item.instId]}
                mine={mine}
                now={now}
                photo={authorPhoto}
                authorIsAdmin={authorIsAdmin}
                authorIsMember={authorIsMember}
                onOpenProfile={openProfile}
                onOpenSource={openSourceProfile}
                onManage={mine && authed && onUpdateSignalLevels ? () => setManageSignal(item) : undefined}
                onOpen={onOpenSignal}
                onDelete={isAdmin && onDeleteItem ? () => setPendingDelete(item) : undefined}
                onPaper={!mine && isOpenSignal(item) ? () => openPaper(item) : undefined}
                paper={paper.openFor(item.id)}
                onPaperClose={paper.openFor(item.id) ? () => closePaper(paper.openFor(item.id)!) : undefined}
                onCopy={
                  !mine && isOpenSignal(item) && onCopySignal
                    ? () => {
                        if (requireAuth()) return
                        onCopySignal(item)
                      }
                    : undefined
                }
                copied={copyState.get(item.id)?.mine ?? false}
                copyCount={copyState.get(item.id)?.count ?? 0}
                onShare={() => shareSignal(item)}
                onPaperShare={
                  paper.openFor(item.id)
                    ? () => sharePaper(paper.openFor(item.id)!)
                    : undefined
                }
                likeCount={social.likes[item.id]?.count ?? 0}
                liked={social.likes[item.id]?.mine ?? false}
                commentCount={social.commentCounts[item.id] ?? 0}
                onLike={() => { if (!requireAuth()) void social.toggleLike(item.id) }}
                onComments={() => setCommentItem(item)}
                onReply={() => startReply(item)}
                active={!hidden}
                grade={grades.get(item.author)}
                reactions={reactions.reactionsOf(item.id)}
                reactionRest={reactions.restOf(item.id)}
                onReact={(emoji) => reactions.toggle(item.id, emoji)}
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
              {pendingDelete.author} 님의 {pendingDelete.kind === 'chat' ? '채팅' : pendingDelete.kind === 'poll' ? '투표' : '타점'}을 삭제합니다. 되돌릴 수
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

      <CommentsSheet
        item={commentItem}
        name={name}
        authed={authed}
        isAdmin={isAdmin}
        onClose={() => setCommentItem(null)}
        onRequireLogin={() => { requireAuth() }}
        loadComments={social.loadComments}
        addComment={social.addComment}
        deleteComment={social.deleteComment}
      />
      <OnlineUsersSheet
        open={onlineOpen}
        presence={presence}
        me={authed ? name : ''}
        onClose={() => setOnlineOpen(false)}
        onOpenProfile={(target) => {
          setOnlineOpen(false)
          onOpenProfile?.(target)
        }}
      />
      <RankingSheet
        open={rankingOpen}
        items={items}
        name={name}
        follows={follows}
        onToggleFollow={onToggleFollow}
        onClose={closeRanking}
        onOpenProfile={(target) => { closeRanking(); onOpenProfile?.(target) }}
      />
      <EventSheet open={eventOpen} onClose={() => setEventOpen(false)} />
      <ComposeSheet
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        onSignal={onShareSignal}
        onPoll={() => onOpenPoll?.()}
        onAttach={() => {
          if (onRequireLogin?.()) {
            onGuestAttach?.()
            return
          }
          fileRef.current?.click()
        }}
      />
      <SignalManageSheet
        signal={manageSignal}
        price={manageSignal ? prices[manageSignal.instId] : undefined}
        onClose={() => setManageSignal(null)}
        onSaveLevels={async (id, tp, sl) => (onUpdateSignalLevels ? onUpdateSignalLevels(id, tp, sl) : false)}
        onClosePosition={async (id, closePrice, reason) =>
          onCloseSignal ? onCloseSignal(id, closePrice, reason) : false
        }
        onAddPosition={async (id, addPrice, addPercent) =>
          onAddPosition ? onAddPosition(id, addPrice, addPercent) : false
        }
        onChangeLeverage={async (id, leverage) =>
          onChangeLeverage ? onChangeLeverage(id, leverage) : false
        }
        onSwitch={async (id, live) => (onSwitchSignal ? onSwitchSignal(id, live) : false)}
      />

      {newBelow ? (
        <button
          type="button"
          className={cn('new-below-btn', pendingImage && 'has-preview')}
          onClick={() => pinAfterLayout()}
        >
          <ArrowDown size={14} strokeWidth={2.4} aria-hidden="true" />
          새 글 보기
        </button>
      ) : null}

    </section>
  )
}
