import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, BarChart3, ChevronRight, CornerUpLeft, MessageCircle, Plus, ShieldCheck, TrendingUp, Users, X } from 'lucide-react'
import type { FeedItem, QuoteRef, Side, SignalItem, SocketStatus, Ticker } from '../lib/types'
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
import { fmtPoints, fmtSignedPoints, loadPredictionFeed, summarizeBets, todayNet, winStreak } from '../lib/predictions'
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
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { LoadBanner } from './LoadBanner'
import { PollCard } from './PollCard'
import { SignalCard } from './SignalCard'
import { prepareChatImage, type PreparedImage } from '../lib/image'
import { useProfiles } from '../hooks/useProfiles'
import { useHiddenVerifiedAuthors } from '../hooks/useTradePrivacy'
import { isVerifiedHiddenFromViewer } from '../lib/privacy'
import type { ProfileTarget } from './ProfileDetailSheet'
import { SignalManageSheet } from './SignalManageSheet'
import type { CloseReason, SignalDraft } from '../hooks/useFeed'
import { useSocial } from '../hooks/useSocial'
import { CommentsSheet } from './CommentsSheet'
import { OnlineUsersSheet } from './OnlineUsersSheet'
import { InstallBanner } from './InstallBanner'
import { PwaBonusBanner } from './PwaBonusBanner'
import { AnnouncementBanner } from './AnnouncementBanner'
import { AlphaXTopBar } from './AlphaXTopBar'
import { MentionSuggestList } from './MentionSuggestList'
import {
  activeMentionQuery,
  applyMention,
  buildMentionDirectory,
  filterMentionUsers,
  MENTION_TEXT_MAX,
  type MentionUser,
} from '../lib/mentions'
import type { Announcement } from '../lib/announcements'
import type { ClientMode } from '../lib/clientMode'
import { RankingSheet } from './RankingSheet'
import { TickerStrip } from './TickerStrip'
import { ActivityStrip } from './ActivityStrip'
import { useReactions } from '../hooks/useReactions'
import { computeGrades } from '../lib/grade'
import { EventSheet } from './EventSheet'
import { ComposeSheet } from './ComposeSheet'
import { TopBar } from './TopBar'
import { useSignalFollows } from '../hooks/useSignalFollows'
import { fetchTicker } from '../lib/okx'
import {
  buildBragCard,
  buildPriceCard,
  buildSignalDraft,
  isRunnableSlash,
  parseSlash,
  resolvePriceCommand,
  resolveSignalCommand,
  suggestSlash,
  type SlashSuggestion,
} from '../lib/commands'
import { t as tLang, useI18n, type Lang } from '../lib/i18n'

type Filter = 'all' | 'following' | 'signal' | 'verified' | 'chat' | 'poll'

const FILTER_TABS: { value: Filter; label: string; labelKey: string }[] = [
  { value: 'all', label: '전체', labelKey: 'feed.filter.all' },
  { value: 'signal', label: '타점', labelKey: 'feed.filter.signal' },
  { value: 'verified', label: '실체결', labelKey: 'feed.filter.verified' },
  { value: 'poll', label: '투표', labelKey: 'feed.filter.poll' },
  { value: 'chat', label: '채팅', labelKey: 'feed.filter.chat' },
  { value: 'following', label: '팔로잉', labelKey: 'feed.filter.following' },
]

/** Snapshot shown in the quote row of a reply. v0.16.7 — lang 으로 롱/숏/사진을 번역한다. */
function quoteOf(item: FeedItem, lang: Lang): QuoteRef {
  if (item.kind === 'signal') {
    return {
      id: item.id,
      author: item.author,
      text: `${baseOf(item.instId)} ${item.side === 'long' ? tLang('common.long', undefined, lang) : tLang('common.short', undefined, lang)} ${item.leverage}x`,
    }
  }
  const body =
    item.kind === 'poll'
      ? `📊 ${item.question}`
      : item.text.trim() || (item.imageUrl ? tLang('feed.photo', undefined, lang) : '')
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
  /** 이 창의 접속 모드 — 'web' 일 때만 피드 상단에 설치 유도 배너를 띄운다(v0.10.3). */
  clientMode?: ClientMode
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
  /** `/자랑` — 오늘 예측 기록을 읽을 내 디스코드 ID. */
  discordId?: string | null
  /** `/타점` — 현재 OKX 시세 기준 타점을 바로 게시한다 (App.submitSignal). */
  onQuickSignal?: (draft: SignalDraft) => void
  /** `/타점` 인자 누락 — 작성 시트를 열어 종목·방향·레버리지를 프리필한다. */
  onPrefillSignal?: (prefill: { instId?: string; side?: Side; leverage?: number }) => void
  /** v0.19.2 — 피드 상단 고정 공지 띠(활성 + show_banner 최상단 1건). */
  announcement?: Announcement | null
  /** 공지 띠를 누르면 전체 공지 시트를 연다(App). */
  onOpenAnnouncements?: () => void
  /** v0.19.3 — 피드 최상단 슬림 바의 `UID 인증` — UID 인증 시트를 연다(App). */
  onOpenAlphaXVerify?: () => void
}

export function FeedScreen({
  items,
  name,
  authed,
  photo,
  desktop,
  status,
  presence,
  clientMode = 'web',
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
  discordId = null,
  onQuickSignal,
  onPrefillSignal,
  announcement = null,
  onOpenAnnouncements,
  onOpenAlphaXVerify,
}: FeedScreenProps) {
  const { t, lang } = useI18n()
  const { prices, ensureTicker } = useMarket()
  const now = useNow()
  const online = useOnline()
  // v0.12.2 — 숨김 설정한 유저 닉네임 집합 (피드 실체결 UI 이중 잠금)
  const hiddenAuthors = useHiddenVerifiedAuthors()
  /** 내 모의 따라타기 — 이 기기에 저장되는 종이 포지션. */
  const paper = usePaper()
  // 타점 카드 [따라타기] 실시간 집계 — 서버 + 로컬 폴백(v0.10.0).
  const followIds = useMemo(
    () => [
      ...new Set(
        items
          .filter((item): item is SignalItem => item.kind === 'signal' && isOpenSignal(item))
          .map((item) => item.id),
      ),
    ],
    [items],
  )
  const signalFollows = useSignalFollows(followIds)
  // 피드에 없는(오래된) 타점을 따라타고 있어도 실시간 시세가 붙게.
  useEffect(() => {
    for (const pos of paper.openList) ensureTicker(pos.instId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper.openList.map((pos) => pos.instId).join(','), ensureTicker])

  const notifyShare = (result: 'shared' | 'downloaded' | 'canceled' | 'failed') => {
    if (result === 'failed') pushToast(t('feed.toastShotFailed'), 'error')
    else if (result === 'shared') pushToast(t('feed.toastShotShared'), 'success')
    else if (result === 'downloaded') pushToast(t('feed.toastShotSaved'), 'success')
  }

  const openPaper = (signal: SignalItem) => {
    const created = paper.open(signal)
    if (!created) return
    signalFollows.markFollowed(signal.id)
    pushToast(t('feed.toastPaperEntered', { symbol: baseOf(signal.instId), side: signal.side === 'long' ? t('common.long') : t('common.short') }), 'success')
  }

  const closePaper = (position: PaperPosition) => {
    const live = prices[position.instId]?.last
    if (!live) {
      pushToast(t('feed.toastPriceLoading'), 'error')
      return
    }
    const closed = paper.close(position.id, live)
    if (!closed) return
    signalFollows.markUnfollowed(closed.signalId)
    const pct = paperPnlPct(closed, closed.closePrice)
    pushToast(t('feed.toastPaperClosed', { reason: paperCloseLabel(closed.closeReason, lang), pnl: fmtPnl(pct) }), (pct ?? 0) >= 0 ? 'success' : 'info')
  }

  // 예전에 이 기기에서 따라타 둔 모의 포지션도 새 집계 원장에 올린다(동기화).
  useEffect(() => {
    for (const position of paper.openList) {
      if (!signalFollows.isFollowing(position.signalId)) signalFollows.markFollowed(position.signalId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper.openList.map((position) => position.signalId).join(',')])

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
  // `/` 슬래시 커맨드 자동완성 (v0.10.0)
  const [slashIndex, setSlashIndex] = useState(0)
  const [slashClosed, setSlashClosed] = useState(false)
  const [slashBusy, setSlashBusy] = useState(false)
  // v0.19.4 — `@` 유저 멘션 자동완성 (커서 위치·활성 항목·Esc/바깥 탭 닫힘)
  const [caret, setCaret] = useState(0)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionClosed, setMentionClosed] = useState(false)
  const [newBelow, setNewBelow] = useState(false)
  const pollItemIds = useMemo(() => items.filter((i) => i.kind === 'poll').map((i) => i.id), [items])
  const social = useSocial(items.map((i) => i.id), name, photo, isAdmin, pollItemIds)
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
    // v0.12.2 — [내 실체결 내역 숨기기] 유저의 실체결은 다른 사람 피드에서 한 번 더 걸러 낸다(DB RLS 와 이중 잠금).
    const visible = hiddenAuthors.size
      ? items.filter((item) => !(item.kind === 'signal' && isVerifiedHiddenFromViewer(item, name, hiddenAuthors)))
      : items
    const mineOrFollowed = (item: FeedItem) =>
      item.author === name || follows.followingList.includes(item.author)
    if (filter === 'following') return visible.filter(mineOrFollowed)
    // '전체'는 항상 전부 보여 준다 — 팔로우 필터는 '팔로잉' 탭에서만.
    if (filter === 'all') return visible
    // v0.11.0 — 실체결 서버 검증 타점만 모아 본다.
    if (filter === 'verified')
      return visible.filter((item): item is SignalItem => item.kind === 'signal' && item.isVerifiedTrade === true)
    return visible.filter((item) => item.kind === filter)
  }, [items, filter, name, follows.followingList, hiddenAuthors])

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
      ? t('feed.empty.following')
      : filter === 'signal'
        ? t('feed.empty.signal')
        : filter === 'verified'
          ? t('feed.empty.verified')
          : filter === 'poll'
            ? t('feed.empty.poll')
            : t('feed.empty.all')
  const emptyHint =
    filter === 'following'
      ? t('feed.emptyHint.following')
      : filter === 'signal'
        ? t('feed.emptyHint.signal')
        : filter === 'verified'
          ? t('feed.emptyHint.verified')
          : filter === 'poll'
            ? t('feed.emptyHint.poll')
            : t('feed.emptyHint.all')
  // v0.18.1 — 빈 화면 모노 라인 아이콘: 필터에 맞는 1.6px 글리프.
  const EmptyFeedIcon =
    filter === 'following'
      ? Users
      : filter === 'signal'
        ? TrendingUp
        : filter === 'verified'
          ? ShieldCheck
          : filter === 'poll'
            ? BarChart3
            : MessageCircle

  // Other users' profile photos (guests included) + 운영자/가입회원 배지,
  // 모두 public_profiles 뷰 하나에서 온다.
  const profileMap = useProfiles(items.map((i) => i.author))

  /* ---------- v0.19.4 — @유저 멘션 (디렉터리·자동완성·프로필 열기) ---------- */
  // 이미 알고 있는 유저만: 나 + 접속자(presence) + 피드 작성자(공개 프로필 보강).
  // 중복은 대소문자 무시로 합치고 최근 활동순으로 세운다.
  const mentionUsers = useMemo<MentionUser[]>(() => {
    const entries: MentionUser[] = []
    if (name) {
      entries.push({
        name,
        avatarUrl: photo,
        lastAt: Number.MAX_SAFE_INTEGER,
        userId: presence.selfId ?? null,
        isAdmin,
        isSelf: true,
      })
    }
    for (const member of presence.users) {
      entries.push({
        name: member.nickname || (member.isSelf ? name : ''),
        avatarUrl: member.avatarUrl,
        lastAt: member.at,
        userId: member.userId,
        isAdmin: member.isAdmin,
        isMember: member.isMember,
        isSelf: member.isSelf,
      })
    }
    for (const item of items) {
      const pub = profileMap[item.author]
      entries.push({
        name: item.author,
        avatarUrl: item.authorAvatar ?? pub?.avatarUrl ?? null,
        lastAt: item.createdAt,
        userId: pub?.userId ?? null,
        isAdmin: item.authorIsAdmin === true || pub?.isAdmin === true,
        isMember: pub ? pub.isMember : undefined,
      })
    }
    return buildMentionDirectory(entries)
  }, [name, photo, isAdmin, presence.users, presence.selfId, items, profileMap])

  const mentionQuery = useMemo(
    () => (mentionClosed ? null : activeMentionQuery(text, caret)),
    [text, caret, mentionClosed],
  )
  const mentionMatches = useMemo(
    () => (mentionQuery ? filterMentionUsers(mentionUsers, mentionQuery.query) : []),
    [mentionQuery, mentionUsers],
  )
  const mentionActive = mentionMatches.length ? Math.min(mentionIndex, mentionMatches.length - 1) : -1

  /** 멘션된 닉네임·댓글 작성자 → 기존 프로필 상세 시트(ProfileDetailSheet) 열기. */
  const openUserProfile = (author: string) => {
    const target = author.trim()
    if (!target) return
    const pub = profileMap[target]
    const online = presence.users.find((member) => member.nickname === target)
    const mine = target === name
    onOpenProfile?.({
      author: target,
      userId: pub?.userId ?? online?.userId ?? null,
      avatarUrl: mine ? photo : pub?.avatarUrl ?? online?.avatarUrl ?? null,
      isAdmin: mine ? isAdmin : pub?.isAdmin === true || online?.isAdmin === true,
      isMember: pub ? pub.isMember : online?.isMember ?? undefined,
      joinedAt: pub?.joinedAt ?? null,
      mine,
    })
  }

  const pickMention = (user: MentionUser) => {
    if (!mentionQuery) return
    const next = applyMention(text, mentionQuery, user.name, MENTION_TEXT_MAX)
    setText(next.text)
    setCaret(next.caret)
    setMentionIndex(0)
    setMentionClosed(true)
    setSlashIndex(0)
    setSlashClosed(false)
    window.requestAnimationFrame(() => {
      const input = inputRef.current
      if (!input) return
      input.focus()
      try {
        input.setSelectionRange(next.caret, next.caret)
      } catch {
        /* selection API 미지원 브라우저: 포커스만 */
      }
    })
  }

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
        filter === 'chat' || filter === 'signal'
          ? fresh.some((item) => item.kind !== filter)
          : filter === 'verified'
            ? fresh.some((item) => !(item.kind === 'signal' && item.isVerifiedTrade === true))
            : false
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
          ? t('feed.toastImageOnly')
          : code === 'SIZE'
            ? t('feed.toastImage5mb')
            : t('feed.toastImageReadFail')
      window.dispatchEvent(new CustomEvent('tcapp:toast', { detail: { message, type: 'error' } }))
    } finally {
      setPreparingImage(false)
    }
  }

  /* ---------- `/` 슬래시 커맨드 (v0.10.0) ---------- */
  const slashSuggestions = useMemo(() => (slashClosed ? [] : suggestSlash(text)), [text, slashClosed])
  const slashRunnable = useMemo(() => isRunnableSlash(text), [text])
  const slashActive = slashSuggestions.length > 0 ? Math.min(slashIndex, slashSuggestions.length - 1) : -1

  const applySlashSuggestion = (suggestion: SlashSuggestion) => {
    setText(suggestion.insert)
    setSlashIndex(0)
    setSlashClosed(false)
    window.requestAnimationFrame(() => {
      const input = inputRef.current
      if (!input) return
      input.focus()
      try {
        input.setSelectionRange(suggestion.insert.length, suggestion.insert.length)
      } catch {
        /* selection API 미지원 브라우저: 포커스만 */
      }
    })
  }

  const clearComposer = () => {
    setText('')
    setCaret(0)
    setMentionIndex(0)
    setMentionClosed(false)
    setSlashClosed(true)
    if (inputRef.current) inputRef.current.value = ''
  }

  const resolveLiveTicker = async (instId: string): Promise<Ticker | null> => {
    ensureTicker(instId)
    let ticker: Ticker | undefined = prices[instId]
    if (!ticker?.last) {
      ticker = (await fetchTicker(instId).catch(() => null)) ?? undefined
    }
    return ticker?.last ? ticker : null
  }

  const runSlashCommand = async (raw: string) => {
    const parsed = parseSlash(raw)
    if (parsed.kind === 'unknown') {
      pushToast(t('feed.toastUnknownCommand'), 'error')
      return
    }
    if (parsed.kind !== 'command' || slashBusy) return
    setSlashBusy(true)
    try {
      if (parsed.command === '시세') {
        const plan = resolvePriceCommand(parsed.args)
        if (!plan) {
          pushToast(t('feed.toastEnterSymbol'))
          return
        }
        if (requireAuth()) return
        clearComposer()
        const ticker = await resolveLiveTicker(plan.instId)
        if (!ticker) {
          pushToast(t('feed.toastPriceFailed'), 'error')
          return
        }
        const sent = await onSendChat(buildPriceCard(plan.symbol, ticker))
        if (!sent) pushToast(t('feed.toastPriceCardFailed'), 'error')
        return
      }
      if (parsed.command === '타점') {
        const plan = resolveSignalCommand(parsed.args)
        if (!plan.ok || !plan.instId || !plan.side) {
          clearComposer()
          onPrefillSignal?.({ instId: plan.instId, side: plan.side, leverage: plan.leverage })
          return
        }
        if (requireAuth()) return
        clearComposer()
        const ticker = await resolveLiveTicker(plan.instId)
        if (!ticker) {
          pushToast(t('feed.toastPriceFailed'), 'error')
          return
        }
        const draft = buildSignalDraft({ instId: plan.instId, side: plan.side, leverage: plan.leverage }, ticker.last)
        if (!draft) {
          pushToast(t('feed.toastSignalFailed'), 'error')
          return
        }
        onQuickSignal?.(draft)
        return
      }
      if (parsed.command === '예측') {
        clearComposer()
        onPredict?.()
        pushToast(t('feed.toastMovedPredict'))
        return
      }
      if (parsed.command === '자랑') {
        if (requireAuth()) return
        clearComposer()
        const feed = await loadPredictionFeed(discordId)
        const bets = feed.mode === 'server' ? feed.bets : []
        const summary = summarizeBets(bets)
        const card = buildBragCard({ todayNet: todayNet(bets), hitRate: summary.hitRate, streak: winStreak(bets) })
        const sent = await onSendChat(card)
        if (!sent) pushToast(t('feed.toastBragFailed'), 'error')
      }
    } finally {
      setSlashBusy(false)
    }
  }

  /** 전송 버튼·Enter 공용. 입력창은 네트워크 응답을 기다리지 않고 즉시 비운다. */
  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault()
    // 한글 조합 중의 Enter 는 아직 조합 확정 전이다 — 그대로 두고 다음 Enter 를 기다린다.
    if (composingRef.current) return
    const trimmed = text.trim()
    // `/` 슬래시 명령이면 채팅으로 보내지 않고 명령을 실행한다.
    if (trimmed.startsWith('/') && !pendingImage) {
      const slash = parseSlash(trimmed)
      if (slash.kind !== 'none') {
        void runSlashCommand(trimmed)
        return
      }
    }
    const image = pendingImage ?? undefined
    if ((!trimmed && !image) || preparingImage) return
    const reply = replyTo
    const quote = reply ? quoteOf(reply, lang) : undefined

    // 낙관적 전송: sendChat 이 피드에 메시지를 바로 덧붙이므로, 여기서도 기다리지
    // 않고 입력 state 와 DOM 값·첨부·답장 표시를 그 자리에서 비운다.
    setText('')
    setCaret(0)
    setMentionIndex(0)
    setMentionClosed(false)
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
      if (quote) pushToast(t('feed.toastReplied', { author: quote.author }), 'success')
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
      pushToast(t('feed.toastQuoteMissing'), 'error')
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
        <TickerStrip onOpenSymbol={onOpenSymbol} />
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
        <div className="filter-row filter-row--six" role="tablist" aria-label={t('feed.filterAria')}>
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={filter === tab.value}
              className={cn('ftab', filter === tab.value && 'active')}
              data-filter={tab.value}
              onClick={() => setFilter(tab.value)}
            >
              {t(tab.labelKey)}
            </button>
          ))}
        </div>
        {/* v0.19.2 — 피드 상단 고정 공지 띠 (운영자 작성·show_banner 최상단 1건 · 헤더에 붙어 스크롤에도 고정) */}
        <AnnouncementBanner announcement={announcement} onOpen={() => onOpenAnnouncements?.()} />
        {/* v0.19.3 — 피드 최상단 알파엑스 가입·UID 인증 슬림 액션 바 (미인증·게스트만 · 인증 완료 시 자동 숨김) */}
        <AlphaXTopBar
          discordId={discordId}
          onOpenAuth={onLogin}
          onOpenVerify={() => onOpenAlphaXVerify?.()}
        />
      </header>

      {authed ? <PwaBonusBanner mode={clientMode} authed={authed} discordId={discordId} /> : <InstallBanner mode={clientMode} />}

      <ActivityStrip items={items} prices={prices} />

      <button
        type="button"
        className="event-banner"
        onClick={() => setEventOpen(true)}
        aria-label={t('feed.xmasAria')}
      >
        <b>{t('feed.xmasEvent')}</b>
        <span>{t('feed.xmasCheck')}</span>
        <ChevronRight size={13} strokeWidth={2.4} aria-hidden="true" />
      </button>

      <LoadBanner show={!online || stale} onRetry={onRetryLoad} />

      {paper.openList.length > 0 || paper.closedList.length > 0 ? (
        <section className="paper-panel" aria-label={t('feed.paperAria')}>
          <div className="paper-head">
            <span className="paper-title">{t('feed.paperTitle')}</span>
            <span className="paper-seed">{t('feed.paperSeed', { amount: fmtPoints(PAPER_MARGIN) })}</span>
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
                      {position.side === 'long' ? t('common.long') : t('common.short')} {position.leverage}x
                    </span>
                    <span className="paper-by">@{position.author}</span>
                  </div>
                  <div className="paper-nums">
                    <b className={cn('paper-pct num', tone)}>{fmtPnl(pct)}</b>
                    <span className="paper-sub num">
                      {t('feed.entry', { price: fmtPrice(position.entry, precision) })}
                      {points !== null ? ` · ${fmtSignedPoints(points)}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="paper-close-btn"
                    aria-label={t('feed.paperCloseAria', { symbol: baseOf(position.instId) })}
                    onClick={() => closePaper(position)}
                  >
                    {t('feed.close')}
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
                      {position.side === 'long' ? t('common.long') : t('common.short')} {position.leverage}x
                    </span>
                    <span className="paper-done">{paperCloseLabel(position.closeReason, lang)}</span>
                  </div>
                  <div className="paper-nums">
                    <b className={cn('paper-pct num', tone)}>{fmtPnl(pct)}</b>
                    <span className="paper-sub num">
                      {t('feed.paperPnl', { points: points === null ? '—' : fmtSignedPoints(points) })}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="paper-share-btn"
                    aria-label={t('feed.paperShotAria', { symbol: baseOf(position.instId) })}
                    onClick={() => sharePaper(position)}
                  >
                    {t('feed.shareCard')}
                  </button>
                  <button
                    type="button"
                    className="paper-dismiss-btn"
                    aria-label={t('feed.paperClearAria')}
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
          <EmptyState
            className="feed-empty"
            icon={<EmptyFeedIcon size={22} strokeWidth={EMPTY_ICON_STROKE} />}
            title={emptyText}
            hint={emptyHint}
            data-feed-empty={filter}
          />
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
                mentionUsers={mentionUsers}
                onOpenUser={openUserProfile}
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
                mentionUsers={mentionUsers}
                onOpenUser={openUserProfile}
                mine={mine}
                now={now}
                photo={authorPhoto}
                authorIsAdmin={authorIsAdmin}
                authorIsMember={authorIsMember}
                tally={social.pollVotes[item.id]}
                isAdmin={isAdmin}
                voters={isAdmin ? social.pollVoters[item.id] : undefined}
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
                mentionUsers={mentionUsers}
                onOpenUser={openUserProfile}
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
                followers={signalFollows.counts[item.id] ?? 0}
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

      {/* v0.10.1 — 작성 바는 화면 하단(.tabbar 바로 위). 슬래시 팝오버는 위쪽으로 열린다. */}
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
              {t('feed.replyTo', { author: replyTo.author })}
            </span>
            <button
              type="button"
              className="reply-bar-close"
              onClick={() => setReplyTo(null)}
              aria-label={t('feed.replyCancelAria')}
            >
              <X size={13} strokeWidth={2.4} />
            </button>
          </div>
        ) : null}
        {pendingImage ? (
          <div className="composer-preview">
            <img className="composer-preview-img" src={pendingImage.dataUrl} alt={t('feed.imagePreviewAlt')} />
            <span className="composer-preview-name">{pendingImage.name}</span>
            <button
              type="button"
              className="icon-btn icon-btn--sm"
              onClick={() => setPendingImage(null)}
              aria-label={t('feed.imageRemoveAria')}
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
            aria-label={t('feed.myProfileAria')}
          >
            <Avatar name={name} size={40} mine photo={photo} />
          </button>
          <button type="button" className="plus-btn" onClick={() => setComposeOpen(true)} aria-label={t('feed.composeAria')}>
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
                setCaret(0)
                return
              }
              setText(event.target.value)
              setCaret(event.target.selectionStart ?? event.target.value.length)
              setSlashIndex(0)
              setSlashClosed(false)
              setMentionIndex(0)
              setMentionClosed(false)
            }}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? text.length)}
            onClick={(event) => setCaret(event.currentTarget.selectionStart ?? text.length)}
            onBlur={() => setMentionClosed(true)}
            onKeyDown={(event) => {
              const isEnter = event.key === 'Enter'
              const imeBlocked =
                composingRef.current ||
                event.nativeEvent.isComposing ||
                (isEnter &&
                  shouldIgnoreEnterForIme({
                    key: event.key,
                    isComposing: event.nativeEvent.isComposing,
                    keyCode: event.nativeEvent.keyCode,
                  }))
              if (imeBlocked) {
                // 한글 IME 조합 중 — Enter 로 보내지 않고 다음 Enter 를 기다린다.
                return
              }
              // v0.19.4 — `@` 멘션 자동완성이 열려 있으면 먼저 처리한다.
              if (mentionQuery) {
                if (event.key === 'ArrowDown' && mentionMatches.length > 0) {
                  event.preventDefault()
                  setMentionIndex((index) => (index + 1) % mentionMatches.length)
                  return
                }
                if (event.key === 'ArrowUp' && mentionMatches.length > 0) {
                  event.preventDefault()
                  setMentionIndex((index) => (index - 1 + mentionMatches.length) % mentionMatches.length)
                  return
                }
                if (event.key === 'Tab' && mentionMatches.length > 0) {
                  event.preventDefault()
                  pickMention(mentionMatches[Math.max(0, mentionActive)])
                  return
                }
                if (event.key === 'Escape') {
                  event.preventDefault()
                  setMentionClosed(true)
                  return
                }
                if (isEnter && mentionMatches.length > 0) {
                  event.preventDefault()
                  pickMention(mentionMatches[Math.max(0, mentionActive)])
                  return
                }
              }
              if (slashSuggestions.length > 0) {
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  setSlashIndex((index) => (index + 1) % slashSuggestions.length)
                  return
                }
                if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  setSlashIndex((index) => (index - 1 + slashSuggestions.length) % slashSuggestions.length)
                  return
                }
                if (event.key === 'Tab') {
                  event.preventDefault()
                  applySlashSuggestion(slashSuggestions[Math.max(0, slashActive)])
                  return
                }
                if (event.key === 'Escape') {
                  event.preventDefault()
                  setSlashClosed(true)
                  return
                }
                if (isEnter && !slashRunnable) {
                  event.preventDefault()
                  applySlashSuggestion(slashSuggestions[Math.max(0, slashActive)])
                  return
                }
              }
              if (!isEnter) return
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
            onFocus={(event) => {
              setCaret(event.currentTarget.selectionStart ?? text.length)
              setMentionClosed(false)
              stickRef.current = true
              window.setTimeout(() => {
                if (stickRef.current) pinToBottom()
              }, 250)
            }}
            placeholder={t('feed.placeholder')}
            aria-label={t('feed.placeholderAria')}
            enterKeyHint="send"
            maxLength={280}
            autoComplete="off"
          />
          <button
            type="submit"
            className="send-btn"
            disabled={(!text.trim() && !pendingImage) || preparingImage || slashBusy}
            aria-label={t('feed.sendAria')}
            // Keep the input focused: letting mousedown move focus closes the
            // :has(.composer-input:focus) layout (tab bar returns), which shifts
            // the button mid-tap on Android/Chromium and swallows the tap.
            onMouseDown={(event) => event.preventDefault()}
          >
            {t('feed.post')}
          </button>
        </div>
        {mentionQuery ? (
          <MentionSuggestList
            users={mentionMatches}
            activeIndex={mentionActive}
            onPick={pickMention}
            onHover={setMentionIndex}
          />
        ) : null}
        {slashSuggestions.length > 0 && !mentionQuery ? (
          <div className="slash-pop" role="listbox" aria-label={t('feed.slashAria')}>
            {slashSuggestions.map((suggestion, index) => (
              <button
                key={suggestion.id}
                type="button"
                role="option"
                aria-selected={index === slashActive}
                className={cn('slash-item', index === slashActive && 'is-active')}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setSlashIndex(index)}
                onClick={() => applySlashSuggestion(suggestion)}
              >
                <span className="slash-item-main">{suggestion.label}</span>
                {suggestion.hint ? <span className="slash-item-hint">{suggestion.hint}</span> : null}
              </button>
            ))}
          </div>
        ) : null}
      </form>

      {pendingDelete ? (
        <div className="confirm-root">
          <div className="confirm-backdrop" onClick={() => setPendingDelete(null)} aria-hidden="true" />
          <div className="confirm-card" role="alertdialog" aria-modal="true" aria-label={t('feed.deleteAria')}>
            <h3 className="confirm-title">{t('feed.deleteTitle')}</h3>
            <p className="confirm-text">
              {t('feed.deleteBody', {
                author: pendingDelete.author,
                kind: t(pendingDelete.kind === 'chat' ? 'feed.deleteKind.chat' : pendingDelete.kind === 'poll' ? 'feed.deleteKind.poll' : 'feed.deleteKind.signal'),
              })}
            </p>
            <div className="confirm-actions">
              <button type="button" className="confirm-btn" onClick={() => setPendingDelete(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="confirm-btn confirm-btn--danger"
                onClick={() => {
                  onDeleteItem?.(pendingDelete.id)
                  setPendingDelete(null)
                }}
              >
                {t('common.delete')}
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
        mentionUsers={mentionUsers}
        onOpenUser={(author) => {
          setCommentItem(null)
          openUserProfile(author)
        }}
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
          {t('feed.newPosts')}
        </button>
      ) : null}

    </section>
  )
}
