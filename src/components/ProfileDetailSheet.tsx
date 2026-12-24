import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, TrendingUp, Users } from 'lucide-react'
import type { FeedItem, SignalItem } from '../lib/types'
import { fetchPublicProfile } from '../lib/avatarRemote'
import { supabase } from '../lib/supabase'
import { baseOf } from '../lib/symbols'
import { cn, fmtPct, fmtPnl, timeAgo } from '../lib/format'
import { pnlPct } from '../lib/signal'
import { bioOf } from '../lib/profile'
import { useMarket } from '../hooks/useMarket'
import { useAnimatedNumber } from '../hooks/useAnimatedNumber'
import { useNow } from '../hooks/useUi'
import type { FollowsState } from '../hooks/useFollows'
import type { PresenceState } from '../hooks/usePresence'
import { ProfileBadge } from './ProfileBadge'
import { Avatar } from './Avatar'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { Sheet } from './Sheet'

export interface ProfileTarget {
  author: string
  /** 계정 id — 접속자 명단과 맞춰 온라인 여부를 정확히 가린다. 모르면 undefined. */
  userId?: string | null
  avatarUrl?: string | null
  isAdmin?: boolean
  /** 가입회원(디스코드 VIP) — 공개 프로필 뷰의 is_member. 모르면 undefined. */
  isMember?: boolean
  joinedAt?: number | null
  mine?: boolean
}

interface ProfileDetailSheetProps {
  target: ProfileTarget | null
  /** Local feed items, used in local mode / as instant fallback. */
  items: FeedItem[]
  /** My nickname: never offer a follow button for myself. */
  me: string
  follows: FollowsState
  /** App 이 구독한 실시간 접속 상태 — 헤더의 온라인/오프라인 표시. */
  presence: PresenceState
  onToggleFollow: (author: string) => void
  onClose: () => void
  onOpenSignal: (signal: SignalItem) => void
  onOpenProfile?: (target: ProfileTarget) => void
  onEditProfile?: () => void
}

interface SignalRow {
  id: string
  author: string
  author_avatar: string | null
  author_is_admin?: boolean | null
  inst_id: string
  side: 'long' | 'short'
  entry: number | string
  tp: number | string
  sl: number | string
  leverage: number
  note: string | null
  status?: string | null
  close_price?: number | string | null
  close_reason?: string | null
  closed_at?: string | null
  created_at: string
  is_verified_trade?: boolean | null
  verified_exchange?: string | null
  exchange_fill_id?: string | null
}

function rowToSignal(row: SignalRow): SignalItem | null {
  const createdAt = new Date(row.created_at).getTime()
  const signal: SignalItem = {
    id: row.id,
    kind: 'signal',
    author: row.author,
    authorAvatar: row.author_avatar ?? undefined,
    authorIsAdmin: row.author_is_admin === true,
    instId: row.inst_id,
    side: row.side,
    entry: Number(row.entry),
    tp: Number(row.tp),
    sl: Number(row.sl),
    leverage: Number(row.leverage),
    note: row.note ?? '',
    createdAt,
    status: row.status === 'closed' ? 'closed' : 'open',
    closePrice: row.close_price == null ? undefined : Number(row.close_price),
    closeReason:
      row.close_reason === 'tp' || row.close_reason === 'sl' || row.close_reason === 'manual'
        ? row.close_reason
        : undefined,
    closedAt: row.closed_at ? new Date(row.closed_at).getTime() : undefined,
  }
  if (row.is_verified_trade === true && typeof row.verified_exchange === 'string' && row.verified_exchange.trim()) {
    signal.isVerifiedTrade = true
    signal.verifiedExchange = row.verified_exchange.trim().toLowerCase()
    signal.exchangeFillId = row.exchange_fill_id ?? null
  }
  if (!signal.instId || Number.isNaN(createdAt)) return null
  if (![signal.entry, signal.tp, signal.sl, signal.leverage].every((v) => Number.isFinite(v))) return null
  return signal
}

function fmtJoined(ms: number | null): string | null {
  if (!ms || Number.isNaN(ms)) return null
  return new Date(ms).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' })
}

/**
 * Profile detail: avatar/nickname/admin crown, bio, 팔로워·팔로잉 counts that
 * open their own list, a follow toggle for other people, and stats over the
 * author's signals (latest 200) at live prices. Guests can open it.
 */
export function ProfileDetailSheet({
  target,
  items,
  me,
  follows,
  presence,
  onToggleFollow,
  onClose,
  onOpenSignal,
  onOpenProfile,
  onEditProfile,
}: ProfileDetailSheetProps) {
  const { prices, ensureTicker } = useMarket()
  const now = useNow()
  const [signals, setSignals] = useState<SignalItem[]>([])
  const [loading, setLoading] = useState(false)
  const [profile, setProfile] = useState<ProfileTarget | null>(null)
  const [listMode, setListMode] = useState<'followers' | 'following' | null>(null)
  // v0.12.2 — 이 유저가 [내 실체결 내역 숨기기] 중인가 (public_profiles.hide_verified_trades).
  const [hideVerified, setHideVerified] = useState(false)

  const author = target?.author ?? null

  useEffect(() => {
    if (!target) {
      setProfile(null)
      setSignals([])
      setListMode(null)
      return
    }
    setListMode(null)
    setProfile(target)
    setHideVerified(false)
    // Instant stats from whatever is already loaded, then the full fetch.
    setSignals(
      items
        .filter((item): item is SignalItem => item.kind === 'signal' && item.author === target.author)
        .sort((a, b) => b.createdAt - a.createdAt),
    )
    let alive = true
    void fetchPublicProfile(target.author).then((pub) => {
      if (!alive || !pub) return
      setHideVerified(pub.hideVerifiedTrades === true)
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              userId: prev.userId ?? pub.userId,
              avatarUrl: prev.avatarUrl ?? pub.avatarUrl,
              isAdmin: prev.isAdmin || pub.isAdmin,
              isMember: prev.isMember ?? pub.isMember,
              joinedAt: prev.joinedAt ?? pub.joinedAt,
            }
          : prev,
      )
    })
    if (!supabase) return () => { alive = false }
    setLoading(true)
    void supabase
      .from('feed_items')
      .select('*')
      .eq('kind', 'signal')
      .eq('author', target.author)
      .order('created_at', { ascending: false })
      .limit(200)
      .then(({ data, error }) => {
        if (!alive) return
        setLoading(false)
        if (error || !data) return
        const loaded = (data as SignalRow[])
          .map(rowToSignal)
          .filter((signal): signal is SignalItem => signal !== null)
        setSignals(loaded)
      })
    return () => { alive = false }
    // items is only the instant fallback; refetching on every tick would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [author])

  useEffect(() => {
    for (const signal of signals) ensureTicker(signal.instId)
  }, [signals, ensureTicker])

  // v0.12.2 — 다른 사람이 실체결을 숨겼으면 그 실체결 타점은 통계·목록에서도 뺀다(본인 화면은 그대로).
  const viewerIsSelf = ((profile ?? target)?.mine === true) || (author ?? '').trim() === me.trim()
  const visibleSignals = useMemo(
    () => (hideVerified && !viewerIsSelf ? signals.filter((signal) => signal.isVerifiedTrade !== true) : signals),
    [signals, hideVerified, viewerIsSelf],
  )

  const stats = useMemo(() => {
    // Closed signals count at their frozen close price, open at live.
    const pnls = visibleSignals
      .map((signal) =>
        pnlPct(signal, signal.status === 'closed' ? signal.closePrice : prices[signal.instId]?.last),
      )
      .filter((value): value is number => value !== null)
    const closedSignals = visibleSignals.filter((signal) => signal.status === 'closed')
    const closedPnls = closedSignals
      .map((signal) => pnlPct(signal, signal.closePrice))
      .filter((value): value is number => value !== null)
    const winRate = closedPnls.length
      ? Math.round((closedPnls.filter((value) => value > 0).length / closedPnls.length) * 100)
      : null
    const total = pnls.reduce((sum, value) => sum + value, 0)
    const longs = visibleSignals.filter((signal) => signal.side === 'long').length
    const open = visibleSignals.filter((signal) => signal.status !== 'closed').length
    return {
      count: visibleSignals.length,
      priced: pnls.length,
      total,
      avg: pnls.length ? total / pnls.length : null,
      best: pnls.length ? Math.max(...pnls) : null,
      worst: pnls.length ? Math.min(...pnls) : null,
      longPct: visibleSignals.length ? Math.round((longs / visibleSignals.length) * 100) : null,
      open,
      closed: closedSignals.length,
      winRate,
    }
  }, [visibleSignals, prices])

  const animTotal = useAnimatedNumber(stats.priced ? stats.total : null, 650, true)
  const animAvg = useAnimatedNumber(stats.avg, 650, true)
  const animBest = useAnimatedNumber(stats.best, 650, true)
  const animWorst = useAnimatedNumber(stats.worst, 650, true)
  const animWin = useAnimatedNumber(stats.winRate, 650, true)
  if (!target) return null
  const shown = profile ?? target
  const joined = fmtJoined(shown.joinedAt ?? null)
  const tone = (value: number | null) => (value === null || Math.abs(value) < 0.05 ? '' : value > 0 ? ' up' : ' down')
  const isMe = shown.mine || shown.author.trim() === me.trim()
  // 접속 상태는 채널이 열려(open) 있을 때만 확정한다 — 연결 중·끊김은 숨겨
  // 오프라인으로 잘못 읽히지 않게 한다.
  const presenceReady = presence.status === 'open'
  const online = presenceReady && (() => {
    const targetId = shown.userId ?? null
    // 본인이면서 로그인 상태(계정 id 가 있음)면 접속 중이다.
    if (isMe && presence.selfId) return true
    if (targetId && presence.selfId === targetId) return true
    if (targetId && presence.users.some((member) => member.userId === targetId)) return true
    // 피드에서는 닉네임으로만 아는 경우가 많다 — 계정 닉네임은 유일하므로 닉네임으로도 맞춘다.
    const nicknameKey = shown.author.trim().toLowerCase()
    if (!nicknameKey) return false
    return presence.users.some((member) => member.nickname.trim().toLowerCase() === nicknameKey)
  })()
  const following = follows.isFollowing(shown.author)
  const bio = bioOf(shown.author)
  const followerCount = follows.followerCount(shown.author)
  const followingCount = follows.followingCount(shown.author)
  const people = listMode === 'followers' ? follows.followersOf(shown.author) : follows.followingOf(shown.author)

  return (
    <Sheet open title="프로필" layer={58} onClose={onClose}>
      <div className="profile-detail-head">
        <Avatar name={shown.author} size={72} mine={isMe} photo={shown.avatarUrl ?? null} />
        <div className="profile-detail-name-row">
          <span className="profile-detail-name">{isMe ? `${shown.author} (나)` : shown.author}</span>
          <ProfileBadge isAdmin={shown.isAdmin} isMember={shown.isMember} labeled />
        </div>
        {presenceReady ? (
          <div className={cn('profile-presence', online ? 'is-online' : 'is-offline')} role="status">
            <span className="profile-presence-dot" aria-hidden="true" />
            <span>{online ? '온라인' : '오프라인'}</span>
          </div>
        ) : null}
        {joined ? <p className="profile-detail-joined">{joined} 가입</p> : null}
        {bio ? <p className="profile-detail-bio">{bio}</p> : null}

        <div className="follow-stats">
          <button type="button" className="follow-stat" onClick={() => setListMode('followers')}>
            <b className="num">{followerCount}</b>
            <span>팔로워</span>
          </button>
          <span className="follow-stat-divider" aria-hidden="true" />
          <button type="button" className="follow-stat" onClick={() => setListMode('following')}>
            <b className="num">{followingCount}</b>
            <span>팔로잉</span>
          </button>
        </div>

        {!isMe ? (
          <button
            type="button"
            className={cn('follow-btn', following ? 'is-following' : 'is-follow')}
            aria-pressed={following}
            onClick={() => onToggleFollow(shown.author)}
          >
            {following ? '팔로잉' : '팔로우'}
          </button>
        ) : shown.mine && onEditProfile ? (
          <button type="button" className="ghost-btn" onClick={onEditProfile}>
            프로필 수정
          </button>
        ) : null}
      </div>

      {listMode ? (
        <div className="follow-list">
          <div className="follow-list-head">
            <button
              type="button"
              className="icon-btn icon-btn--sm"
              onClick={() => setListMode(null)}
              aria-label="프로필로 돌아가기"
            >
              <ChevronLeft size={16} strokeWidth={2.4} />
            </button>
            <span className="follow-list-title">{listMode === 'followers' ? '팔로워' : '팔로잉'}</span>
            <span className="follow-list-count num">{people.length}</span>
          </div>
          {people.length === 0 ? (
            <EmptyState
              className="sheet-hint follow-list-empty"
              size="compact"
              icon={<Users size={19} strokeWidth={EMPTY_ICON_STROKE} />}
              title={listMode === 'followers' ? '아직 팔로워가 없습니다.' : '아직 팔로우한 사람이 없습니다.'}
              data-follow-list-empty={listMode}
            />
          ) : (
            <div className="follow-list-rows">
              {people.map((person) => {
                const personIsMe = person.trim() === me.trim()
                const personFollowing = follows.isFollowing(person)
                return (
                  <div key={person} className="follow-row">
                    <button
                      type="button"
                      className="follow-row-main"
                      onClick={() => onOpenProfile?.({ author: person, mine: personIsMe })}
                    >
                      <Avatar name={person} size={32} mine={personIsMe} />
                      <span className="follow-row-name">
                        {person}
                        {personIsMe ? <span className="me-suffix"> (나)</span> : null}
                      </span>
                    </button>
                    {!personIsMe ? (
                      <button
                        type="button"
                        className={cn('follow-pill', personFollowing ? 'is-following' : 'is-follow')}
                        aria-pressed={personFollowing}
                        aria-label={personFollowing ? `${person} 팔로우 취소` : `${person} 팔로우`}
                        onClick={() => onToggleFollow(person)}
                      >
                        {personFollowing ? '팔로잉' : '팔로우'}
                      </button>
                    ) : null}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="profile-stats">
            <div className="profile-stat profile-stat--wide">
              <span className="profile-stat-label">총 수익률</span>
              <span className={`profile-stat-value num${tone(stats.priced ? stats.total : null)}`}>
                {animTotal === null ? '—' : fmtPct(animTotal, 1)}
              </span>
            </div>
            <div className="profile-stat">
              <span className="profile-stat-label">타점 수</span>
              <span className="profile-stat-value num">{stats.count}개</span>
            </div>
            <div className="profile-stat">
              <span className="profile-stat-label">평균 수익률</span>
              <span className={`profile-stat-value num${tone(stats.avg)}`}>
                {animAvg === null ? '—' : fmtPct(animAvg, 1)}
              </span>
            </div>
            <div className="profile-stat">
              <span className="profile-stat-label">최고</span>
              <span className={`profile-stat-value num${tone(stats.best)}`}>
                {animBest === null ? '—' : fmtPct(animBest, 1)}
              </span>
            </div>
            <div className="profile-stat">
              <span className="profile-stat-label">최악</span>
              <span className={`profile-stat-value num${tone(stats.worst)}`}>
                {animWorst === null ? '—' : fmtPct(animWorst, 1)}
              </span>
            </div>
            <div className="profile-stat">
              <span className="profile-stat-label">롱 / 숏</span>
              <span className="profile-stat-value num">
                {stats.longPct === null ? '—' : `${stats.longPct}% / ${100 - stats.longPct}%`}
              </span>
            </div>
            <div className="profile-stat">
              <span className="profile-stat-label">진행 중 / 종료</span>
              <span className="profile-stat-value num">
                {stats.open} / {stats.closed}
              </span>
            </div>
            <div className="profile-stat profile-stat--winrate">
              <span className="profile-stat-label">승률 (종료 기준)</span>
              <span className="profile-stat-value num">{animWin === null ? '—' : `${Math.round(animWin)}%`}</span>
            </div>
          </div>
          <p className="sheet-hint">
            최근 타점 최대 200개, 레버리지 반영. 진행 중 타점은 현재가 기준, 종료된 타점은 종료가 기준 최종
            수익률입니다.
          </p>

          {hideVerified && !viewerIsSelf ? (
            <p className="sheet-hint" data-profile-private-note>
              이 사용자는 실체결 내역을 비공개로 설정했어요. 일반 타점만 보여 드려요.
            </p>
          ) : null}

          <h3 className="profile-recent-title">최근 타점</h3>
          {loading && visibleSignals.length === 0 ? (
            <p className="sheet-hint">불러오는 중…</p>
          ) : visibleSignals.length === 0 ? (
            <EmptyState
              className="sheet-hint profile-recent-empty"
              size="compact"
              icon={<TrendingUp size={19} strokeWidth={EMPTY_ICON_STROKE} />}
              title="아직 공유한 타점이 없습니다."
              data-profile-signals-empty
            />
          ) : (
            <div className="profile-recent">
              {visibleSignals.slice(0, 10).map((signal) => {
                const pnl = pnlPct(
                  signal,
                  signal.status === 'closed' ? signal.closePrice : prices[signal.instId]?.last,
                )
                return (
                  <button
                    key={signal.id}
                    type="button"
                    className="profile-recent-row"
                    onClick={() => onOpenSignal(signal)}
                    aria-label={`${baseOf(signal.instId)} 타점을 차트로 열기`}
                  >
                    <span className="profile-recent-symbol">{baseOf(signal.instId)}</span>
                    <span className={`side-pill ${signal.side}`}>{signal.side === 'long' ? '롱' : '숏'}</span>
                    <span className="profile-recent-lev num">{signal.leverage}x</span>
                    {signal.status === 'closed' ? <span className="closed-badge">종료</span> : null}
                    <span className="profile-recent-time">{timeAgo(signal.createdAt, now)}</span>
                    <span className={`profile-recent-pnl num${tone(pnl)}`}>{fmtPnl(pnl)}</span>
                  </button>
                )
              })}
            </div>
          )}
        </>
      )}
    </Sheet>
  )
}
