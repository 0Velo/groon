import { useEffect, useMemo, useState } from 'react'
import { Crown, ShieldCheck, Trophy } from 'lucide-react'
import type { FeedItem, SignalItem } from '../lib/types'
import { cn, fmtPnl } from '../lib/format'
import { pnlPct } from '../lib/signal'
import {
  KST_OFFSET_MS,
  buildVerifiedRanking,
  buildWeeklyKings,
  isVerifiedSignal,
  verifiedRankSub,
  weeklyKingSub,
  weeklyKingWindow,
  type VerifiedRankRow,
  type WeeklyKingRow,
} from '../lib/exchanges/verifiedRank'
import { filterSignalsForViewer } from '../lib/privacy'
import { useHiddenVerifiedAuthors } from '../hooks/useTradePrivacy'
import { supabase } from '../lib/supabase'
import { mergeFollowCount, readLocalFollows, signalScoreWithFollows } from '../lib/follows'
import { loadFollowCounts, watchSignalFollows } from '../lib/followsApi'
import { useMarket } from '../hooks/useMarket'
import { Sheet } from './Sheet'
import { Segmented } from './Segmented'
import { Avatar } from './Avatar'
import { ProfileBadge } from './ProfileBadge'
import { useProfiles } from '../hooks/useProfiles'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import type { ProfileTarget } from './ProfileDetailSheet'
import type { FollowsState } from '../hooks/useFollows'

type Period = 'all' | 'week' | 'month'
type Mode = 'all' | 'closed'
type RankKind = 'signals' | 'verified' | 'weekly'

interface RankRow {
  author: string
  avatarUrl: string | null
  isAdmin: boolean
  /** 가입회원(디스코드 VIP) — public_profiles.is_member */
  isMember: boolean | null
  total: number
  count: number
  closedCount: number
  wins: number
  /** 이 사람의 타점을 [따라타기]로 따라탄 사람 수 합 (v0.10.0) */
  followers: number
}

interface RankingSheetProps {
  open: boolean
  items: FeedItem[]
  name: string
  follows: FollowsState
  onToggleFollow: (author: string) => void
  onClose: () => void
  onOpenProfile?: (target: ProfileTarget) => void
  /** 실체결 랭킹 빈 상태 CTA — 블로핀 연동 시트 열기 (v0.11.0 → v0.19.0 복귀). */
  onOpenBloFin?: () => void
}

export function RankingSheet({ open, items, name, follows, onToggleFollow, onClose, onOpenProfile, onOpenBloFin }: RankingSheetProps) {
  const { prices, ensureTicker } = useMarket()
  const [rankKind, setRankKind] = useState<RankKind>('signals')
  const [period, setPeriod] = useState<Period>('all')
  const [mode, setMode] = useState<Mode>('all')
  const [remote, setRemote] = useState<SignalItem[] | null>(null)
  const [loading, setLoading] = useState(false)
  /** 타점 id → 따라타는 중인 인원 (서버) · 내 기기 로컬 원장과 합쳐 보여 준다. */
  const [followCounts, setFollowCounts] = useState<Record<string, number>>({})
  const [localFollows, setLocalFollows] = useState<string[]>(() => readLocalFollows())
  // v0.12.2 — [내 실체결 내역 숨기기] 유저의 실체결은 다른 사람 랭킹에서 한 번 더 제외한다(DB RLS 와 이중 잠금).
  const hiddenAuthors = useHiddenVerifiedAuthors()

  // Server: up to 1000 recent signals so ranking is not limited to loaded feed.
  useEffect(() => {
    if (!open || !supabase) return
    let alive = true
    setLoading(true)
    void supabase
      .from('feed_items')
      .select('id, author, author_avatar, author_is_admin, inst_id, side, entry, tp, sl, leverage, note, status, close_price, close_reason, closed_at, created_at, is_verified_trade, verified_exchange, exchange_fill_id')
      .eq('kind', 'signal')
      .order('created_at', { ascending: false })
      .limit(1000)
      .then(({ data, error }) => {
        if (!alive) return
        setLoading(false)
        if (error || !data) return
        setRemote((data as Record<string, unknown>[]).map((r) => ({
          id: String(r.id), kind: 'signal' as const, author: String(r.author),
          authorAvatar: (r.author_avatar as string | null) ?? undefined,
          authorIsAdmin: r.author_is_admin === true,
          instId: String(r.inst_id), side: r.side === 'short' ? 'short' as const : 'long' as const,
          entry: Number(r.entry), tp: Number(r.tp), sl: Number(r.sl),
          leverage: Number(r.leverage), note: String(r.note ?? ''),
          createdAt: new Date(String(r.created_at)).getTime(),
          status: r.status === 'closed' ? 'closed' as const : 'open' as const,
          closePrice: r.close_price == null ? undefined : Number(r.close_price),
          closeReason: r.close_reason === 'tp' || r.close_reason === 'sl' || r.close_reason === 'manual' ? r.close_reason : undefined,
          closedAt: r.closed_at ? new Date(String(r.closed_at)).getTime() : undefined,
          ...(r.is_verified_trade === true && typeof r.verified_exchange === 'string' && r.verified_exchange.trim()
            ? { isVerifiedTrade: true, verifiedExchange: r.verified_exchange.trim().toLowerCase(), exchangeFillId: (r.exchange_fill_id as string | null) ?? null }
            : {}),
        })))
      })
    return () => { alive = false }
  }, [open])

  const signals = useMemo<SignalItem[]>(() => {
    const local = items.filter((i): i is SignalItem => i.kind === 'signal')
    if (!remote) return filterSignalsForViewer(local, name, hiddenAuthors)
    const byId = new Map(remote.map((s) => [s.id, s]))
    for (const s of local) byId.set(s.id, s) // freshest local copy wins
    return filterSignalsForViewer([...byId.values()], name, hiddenAuthors)
  }, [items, remote, name, hiddenAuthors])

  // Live prices for open positions in ranking.
  useEffect(() => {
    if (!open) return
    for (const s of signals) if (s.status !== 'closed') ensureTicker(s.instId)
  }, [open, signals, ensureTicker])

  // 따라타기 실시간 카운트 — 랭킹에 올라온 타점 전체(종료 포함)의 인원을 읽는다.
  useEffect(() => {
    if (!open) return
    setLocalFollows(readLocalFollows())
    const ids = [...new Set(signals.map((s) => s.id))]
    const key = ids.sort().join(',')
    if (!key) {
      setFollowCounts({})
      return
    }
    let alive = true
    const list = key.split(',')
    const refresh = () => {
      void loadFollowCounts(list).then((counts) => {
        if (!alive) return
        const next: Record<string, number> = {}
        for (const id of list) {
          const value = Math.floor(counts[id] ?? 0)
          if (value > 0) next[id] = value
        }
        setFollowCounts(next)
      })
    }
    refresh()
    let timer = 0
    const stop = watchSignalFollows(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(refresh, 350)
    })
    return () => {
      alive = false
      window.clearTimeout(timer)
      stop()
    }
    // signals 는 remote 병합으로 자주 바뀌지 않는다 — id 목록 키로만 구독한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, signals.map((s) => s.id).sort().join(',')])

  const localFollowSet = useMemo(() => new Set(localFollows), [localFollows])
  const followersOf = (id: string) => mergeFollowCount(followCounts[id] ?? 0, localFollowSet.has(id))

  const rows = useMemo<RankRow[]>(() => {
    const since = period === 'week' ? Date.now() - 7 * 864e5 : period === 'month' ? Date.now() - 30 * 864e5 : 0
    const map = new Map<string, RankRow>()
    for (const s of signals) {
      if (s.createdAt < since) continue
      const closed = s.status === 'closed'
      if (mode === 'closed' && !closed) continue
      const pnl = pnlPct(s, closed ? s.closePrice : prices[s.instId]?.last)
      if (pnl === null) continue
      const followers = followersOf(s.id)
      const row = map.get(s.author) ?? {
        author: s.author, avatarUrl: s.authorAvatar ?? null,
        isAdmin: s.authorIsAdmin === true, isMember: null,
        total: 0, count: 0, closedCount: 0, wins: 0, followers: 0,
      }
      // 따라탄 사람 수만큼 같은 수익률을 더해 점수에 반영한다 — 수익률 × (1 + 인원).
      row.total += signalScoreWithFollows(pnl, followers)
      row.count += 1
      row.followers += followers
      if (closed) { row.closedCount += 1; if (pnl > 0) row.wins += 1 }
      if (!row.avatarUrl && s.authorAvatar) row.avatarUrl = s.authorAvatar
      if (s.authorIsAdmin) row.isAdmin = true
      map.set(s.author, row)
    }
    return [...map.values()].sort((a, b) => b.total - a.total)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signals, period, mode, prices, followCounts, localFollowSet])

  // Podium only when there are at least three ranked authors; the list below
  // then starts at 4th place, so nobody is shown twice.
  // 실체결 랭킹 — is_verified_trade === true (BloFin 서버 검증) 만 집계 (v0.11.0).
  const verifiedSignals = useMemo<SignalItem[]>(() => signals.filter(isVerifiedSignal), [signals])
  const verifiedRows = useMemo<VerifiedRankRow[]>(() => {
    const since = period === 'week' ? Date.now() - 7 * 864e5 : period === 'month' ? Date.now() - 30 * 864e5 : 0
    return buildVerifiedRanking(verifiedSignals.filter((s) => s.createdAt >= since), prices)
  }, [verifiedSignals, period, prices])

  // v0.14.0 — 주간 실체결 수익왕 (최근 7일 KST · 실체결 검증 + exchangeFillId + 숨김 유저 0건).
  const weekly = useMemo(() => {
    const window = weeklyKingWindow(Date.now())
    const rows = buildWeeklyKings(signals, prices, {
      now: window.end,
      hiddenAuthors,
      viewerName: name,
    })
    return { window, rows }
  }, [signals, prices, hiddenAuthors, name, rankKind])
  const weeklyRows = weekly.rows
  const kstDayLabel = (ms: number) => {
    const d = new Date(ms + KST_OFFSET_MS)
    return `${d.getUTCMonth() + 1}.${d.getUTCDate()}`
  }

  // 랭킹에 오른 작성자들의 가입회원 여부 (public_profiles 뷰).
  const allAuthors = [
    ...new Set([
      ...rows.map((row) => row.author),
      ...verifiedRows.map((row) => row.author),
      ...weeklyRows.map((row) => row.author),
    ]),
  ]
  const profiles = useProfiles(allAuthors)

  const podiumSlots = rows.length >= 3
    ? [{ row: rows[1], rank: 2 }, { row: rows[0], rank: 1 }, { row: rows[2], rank: 3 }]
    : []
  const listed = rows.length >= 3 ? rows.slice(3) : rows
  const listedStart = rows.length >= 3 ? 3 : 0

  const winRateOf = (row: RankRow) =>
    row.closedCount ? Math.round((row.wins / row.closedCount) * 100) : null

  const rowEl = (row: RankRow, rank: number) => {
    const mine = row.author === name
    const winRate = winRateOf(row)
    const following = follows.isFollowing(row.author)
    const member = profiles[row.author]?.isMember
    const open = () =>
      onOpenProfile?.({
        author: row.author, avatarUrl: row.avatarUrl, isAdmin: row.isAdmin,
        isMember: profiles[row.author]?.isMember, mine,
      })
    return (
      <div
        key={row.author}
        className={cn('rank-row', mine && 'is-mine')}
        role="button"
        tabIndex={0}
        aria-label={`${row.author} 프로필 보기`}
        onClick={open}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            open()
          }
        }}
      >
        <span className={cn('rank-num num', rank <= 3 && `rank-num--${rank}`)}>{rank}</span>
        <Avatar name={row.author} size={32} mine={mine} photo={row.avatarUrl} />
        <span className="rank-main">
          <span className="rank-name">{row.author}{mine ? <span className="me-suffix">(나)</span> : null}<ProfileBadge isAdmin={row.isAdmin} isMember={member} /></span>
          <span className="rank-sub num">타점 {row.count} · 종료 {row.closedCount}{winRate !== null ? ` · 승률 ${winRate}%` : ''}{row.followers > 0 ? ` · 따라타기 ${row.followers}명` : ''}</span>
        </span>
        <span className={cn('rank-total num', row.total > 0 ? 'up' : row.total < 0 ? 'down' : '')}>{fmtPnl(row.total)}</span>
        {!mine ? (
          <button
            type="button"
            className={cn('follow-pill', following ? 'is-following' : 'is-follow')}
            aria-pressed={following}
            aria-label={following ? `${row.author} 팔로우 취소` : `${row.author} 팔로우`}
            onClick={(event) => {
              event.stopPropagation()
              onToggleFollow(row.author)
            }}
          >
            {following ? '팔로잉' : '팔로우'}
          </button>
        ) : null}
      </div>
    )
  }

  return (
    <Sheet open={open} title="랭킹" onClose={onClose} layer={60}>
      <div className="rank-tabs" role="tablist" aria-label="랭킹 종류">
        <button
          type="button"
          role="tab"
          aria-selected={rankKind === 'signals'}
          className={cn('rank-tab', rankKind === 'signals' && 'is-active')}
          data-rank-tab="signals"
          onClick={() => setRankKind('signals')}
        >
          타점
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={rankKind === 'verified'}
          className={cn('rank-tab', rankKind === 'verified' && 'is-active')}
          data-rank-tab="verified"
          onClick={() => setRankKind('verified')}
        >
          실체결
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={rankKind === 'weekly'}
          className={cn('rank-tab', rankKind === 'weekly' && 'is-active')}
          data-rank-tab="weekly"
          onClick={() => setRankKind('weekly')}
        >
          주간 수익왕
        </button>
      </div>
      {rankKind === 'weekly' ? (
        <div className="wk-board" data-weekly-board>
          <div className="wk-window">
            <span className="wk-window-badge">
              <Crown size={12} strokeWidth={2.2} aria-hidden="true" />
              최근 7일 · KST
            </span>
            <span className="wk-window-range num">
              {kstDayLabel(weekly.window.start)} – {kstDayLabel(weekly.window.end)}
            </span>
          </div>
          {loading && weeklyRows.length === 0 ? (
            <p className="comments-empty">불러오는 중…</p>
          ) : weeklyRows.length === 0 ? (
            <>
              <EmptyState
                className="rank-empty"
                icon={<Crown size={22} strokeWidth={EMPTY_ICON_STROKE} />}
                title="이번 주 실체결 수익왕이 아직 없어요"
                hint="최근 7일(KST) 동안 블로핀 실체결 타점을 공유하면 여기서 주간 1~3위가 가려져요."
                data-weekly-empty
              />
              <button type="button" className="rank-cta" data-weekly-cta onClick={() => onOpenBloFin?.()}>
                실체결 연동하고 도전하기
              </button>
            </>
          ) : (
            <>
              <div className="wk-kings" data-weekly-list>
                {weeklyRows.map((row, index) => (
                  <WeeklyKingCard
                    key={row.author}
                    row={row}
                    mine={row.author === name}
                    isMember={profiles[row.author]?.isMember}
                    following={follows.isFollowing(row.author)}
                    onToggleFollow={() => onToggleFollow(row.author)}
                    onOpen={() =>
                      onOpenProfile?.({
                        author: row.author,
                        avatarUrl: row.avatarUrl,
                        isAdmin: row.isAdmin,
                        isMember: profiles[row.author]?.isMember,
                        mine: row.author === name,
                      })
                    }
                    index={index}
                  />
                ))}
              </div>
              <p className="rank-note">
                주간 실체결 수익왕은 최근 7일(KST) 동안 블로핀에서 서버로 검증된 실체결 타점(exchange_fill_id 있음)만 집계해요. 점수는 누적 실거래 수익률(ROI) 합산이고 진행 중 타점은 현재가 기준, 실체결 숨김 설정 유저는 제외됩니다.
              </p>
            </>
          )}
        </div>
      ) : null}
      {rankKind === 'verified' ? (
        <>
          <div className="rank-controls">
            <Segmented
              label="실체결 랭킹 기간" size="sm" value={period} onChange={setPeriod}
              options={[{ value: 'all', label: '전체' }, { value: 'week', label: '주간' }, { value: 'month', label: '월간' }]}
            />
          </div>
          {loading && verifiedRows.length === 0 ? (
            <p className="comments-empty">불러오는 중…</p>
          ) : verifiedRows.length === 0 ? (
            <>
              <EmptyState
                className="rank-empty"
                icon={<ShieldCheck size={22} strokeWidth={EMPTY_ICON_STROKE} />}
                title="아직 실체결 기록이 없어요"
                hint="블로핀 실제 포지션·체결을 1탭으로 공유하면 여기에 진짜 수익률 랭킹이 쌓여요."
                data-rank-verified-empty
              />
              <button type="button" className="rank-cta" data-rank-verified-cta onClick={() => onOpenBloFin?.()}>
                블로핀 연동하고 실체결 랭킹 도전
              </button>
            </>
          ) : (
            <>
              <div className="rank-list" data-rank-verified-list>
                {verifiedRows.map((row, index) => {
                  const rank = index + 1
                  const mine = row.author === name
                  const member = profiles[row.author]?.isMember
                  const following = follows.isFollowing(row.author)
                  const open = () =>
                    onOpenProfile?.({
                      author: row.author, avatarUrl: row.avatarUrl, isAdmin: row.isAdmin,
                      isMember: member, mine,
                    })
                  return (
                    <div
                      key={row.author}
                      className={cn('rank-row rank-row--verified', mine && 'is-mine')}
                      role="button"
                      tabIndex={0}
                      aria-label={`${row.author} 실체결 프로필 보기`}
                      onClick={open}
                      onKeyDown={(event) => {
                        if (event.target !== event.currentTarget) return
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          open()
                        }
                      }}
                    >
                      <span className={cn('rank-num num', rank <= 3 && `rank-num--${rank}`)}>{rank}</span>
                      <Avatar name={row.author} size={32} mine={mine} photo={row.avatarUrl} />
                      <span className="rank-main">
                        <span className="rank-name">
                          {row.author}
                          {mine ? <span className="me-suffix">(나)</span> : null}
                          <ProfileBadge isAdmin={row.isAdmin} isMember={member} />
                          <span className="verified-tag">실체결</span>
                        </span>
                        <span className="rank-sub num">{verifiedRankSub(row)}</span>
                      </span>
                      <span className={cn('rank-total num', row.roiTotal > 0 ? 'up' : row.roiTotal < 0 ? 'down' : '')}>{fmtPnl(row.roiTotal)}</span>
                      {!mine ? (
                        <button
                          type="button"
                          className={cn('follow-pill', following ? 'is-following' : 'is-follow')}
                          aria-pressed={following}
                          aria-label={following ? `${row.author} 팔로우 취소` : `${row.author} 팔로우`}
                          onClick={(event) => {
                            event.stopPropagation()
                            onToggleFollow(row.author)
                          }}
                        >
                          {following ? '팔로잉' : '팔로우'}
                        </button>
                      ) : null}
                    </div>
                  )
                })}
              </div>
              <p className="rank-note">실체결 랭킹은 블로핀에서 서버로 검증된 실제 체결 타점만 집계해요. 점수는 타점별 실거래 수익률(ROI) 합산이고 진행 중 타점은 현재가 기준입니다.</p>
            </>
          )}
        </>
      ) : rankKind === 'signals' ? (
      <>
      <div className="rank-controls">
        <Segmented
          label="랭킹 기간" size="sm" value={period} onChange={setPeriod}
          options={[{ value: 'all', label: '전체' }, { value: 'week', label: '주간' }, { value: 'month', label: '월간' }]}
        />
        <Segmented
          label="랭킹 기준" size="sm" value={mode} onChange={setMode}
          options={[{ value: 'all', label: '진행 포함' }, { value: 'closed', label: '종료만' }]}
        />
      </div>
      {loading && rows.length === 0 ? (
        <p className="comments-empty">불러오는 중…</p>
      ) : rows.length === 0 ? (
        <EmptyState
          className="comments-empty rank-empty"
          icon={<Trophy size={22} strokeWidth={EMPTY_ICON_STROKE} />}
          title="아직 랭킹에 오를 타점이 없어요."
          data-rank-signals-empty
        />
      ) : (
        <>
          {podiumSlots.length > 0 ? (
            <div className="rank-podium rank-podium--n3">
              {podiumSlots.map(({ row, rank }) => {
                const mine = row.author === name
                const winRate = winRateOf(row)
                return (
                  <button
                    type="button" key={row.author}
                    className={cn('rank-podium-slot', `rank-podium--${rank}`)}
                    style={{ animationDelay: `${(rank - 1) * 90}ms` }}
                    onClick={() => onOpenProfile?.({
                      author: row.author, avatarUrl: row.avatarUrl, isAdmin: row.isAdmin,
                      isMember: profiles[row.author]?.isMember, mine,
                    })}
                  >
                    <Avatar name={row.author} size={rank === 1 ? 52 : 42} mine={mine} photo={row.avatarUrl} />
                    <span className="rank-podium-name">
                      <span className="rank-podium-name-text">
                        {row.author}{mine ? <span className="me-suffix"> (나)</span> : null}
                      </span>
                      <ProfileBadge isAdmin={row.isAdmin} isMember={profiles[row.author]?.isMember} />
                    </span>
                    <span className="rank-podium-sub num">타점 {row.count}{winRate !== null ? ` · 승률 ${winRate}%` : ''}{row.followers > 0 ? ` · 따라타기 ${row.followers}명` : ''}</span>
                    <span className={cn('rank-podium-total num', row.total > 0 ? 'up' : row.total < 0 ? 'down' : '')}>{fmtPnl(row.total)}</span>
                    <span className={cn('rank-podium-bar', `rank-podium-bar--${rank}`)}>{rank}</span>
                  </button>
                )
              })}
            </div>
          ) : null}
          <div className="rank-list">
            {listed.map((row, i) => rowEl(row, listedStart + i + 1))}
          </div>
          <p className="rank-note">총 수익률은 타점별 레버리지 반영 수익률 합산에 따라타기 인원의 수익률(인원 × 수익률)을 더한 점수예요. 진행 포함은 현재가 기준입니다.</p>
        </>
      )}
      </>
      ) : null}
    </Sheet>
  )
}

/* ------------------------------------------------------------------ */
/* v0.14.0 — 주간 실체결 수익왕 카드 (1~3위 왕관 · 4위~ 목록)            */
/* ------------------------------------------------------------------ */

interface WeeklyKingCardProps {
  row: WeeklyKingRow
  index: number
  mine: boolean
  isMember: boolean | null | undefined
  following: boolean
  onToggleFollow: () => void
  onOpen: () => void
}

function WeeklyKingCard({ row, index, mine, isMember, following, onToggleFollow, onOpen }: WeeklyKingCardProps) {
  const top3 = index < 3
  const rank = index + 1
  const tone = row.roiTotal > 0 ? 'up' : row.roiTotal < 0 ? 'down' : ''
  return (
    <div
      className={cn(
        'wk-king',
        top3 && `wk-king--top wk-king--r${rank}`,
        mine && 'is-mine',
      )}
      data-weekly-row={rank}
      role="button"
      tabIndex={0}
      aria-label={`${row.author} 주간 실체결 수익왕 ${rank}위 프로필 보기`}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen()
        }
      }}
    >
      <span className={cn('wk-rank', top3 && `wk-rank--${rank}`)}>
        {top3 ? <Crown size={rank === 1 ? 15 : 13} strokeWidth={2.2} aria-hidden="true" /> : null}
        <span className="num">{rank}</span>
      </span>
      <Avatar name={row.author} size={top3 ? 36 : 30} mine={mine} photo={row.avatarUrl} />
      <span className="rank-main">
        <span className="rank-name">
          {row.author}
          {mine ? <span className="me-suffix">(나)</span> : null}
          <ProfileBadge isAdmin={row.isAdmin} isMember={isMember} />
          <span className="verified-tag">실체결</span>
        </span>
        <span className="rank-sub num">{weeklyKingSub(row)}</span>
      </span>
      <span className={cn('wk-roi num', tone)}>
        <em>누적 ROI</em>
        {fmtPnl(row.roiTotal)}
      </span>
      {!mine ? (
        <button
          type="button"
          className={cn('follow-pill', following ? 'is-following' : 'is-follow')}
          aria-pressed={following}
          aria-label={following ? `${row.author} 팔로우 취소` : `${row.author} 팔로우`}
          onClick={(event) => {
            event.stopPropagation()
            onToggleFollow()
          }}
        >
          {following ? '팔로잉' : '팔로우'}
        </button>
      ) : null}
    </div>
  )
}
