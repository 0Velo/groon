import { useEffect, useMemo, useState } from 'react'
import trophyIcon from '../assets/icons/trophy.png'
import type { FeedItem, SignalItem } from '../lib/types'
import { cn, fmtPnl } from '../lib/format'
import { pnlPct } from '../lib/signal'
import { supabase } from '../lib/supabase'
import { useMarket } from '../hooks/useMarket'
import { Sheet } from './Sheet'
import { Segmented } from './Segmented'
import { Avatar } from './Avatar'
import { ProfileBadge } from './ProfileBadge'
import { useProfiles } from '../hooks/useProfiles'
import type { ProfileTarget } from './ProfileDetailSheet'
import type { FollowsState } from '../hooks/useFollows'

type Period = 'all' | 'week' | 'month'
type Mode = 'all' | 'closed'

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
}

interface RankingSheetProps {
  open: boolean
  items: FeedItem[]
  name: string
  follows: FollowsState
  onToggleFollow: (author: string) => void
  onClose: () => void
  onOpenProfile?: (target: ProfileTarget) => void
}

export function RankingSheet({ open, items, name, follows, onToggleFollow, onClose, onOpenProfile }: RankingSheetProps) {
  const { prices, ensureTicker } = useMarket()
  const [period, setPeriod] = useState<Period>('all')
  const [mode, setMode] = useState<Mode>('all')
  const [remote, setRemote] = useState<SignalItem[] | null>(null)
  const [loading, setLoading] = useState(false)

  // Server: up to 1000 recent signals so ranking is not limited to loaded feed.
  useEffect(() => {
    if (!open || !supabase) return
    let alive = true
    setLoading(true)
    void supabase
      .from('feed_items')
      .select('id, author, author_avatar, author_is_admin, inst_id, side, entry, tp, sl, leverage, note, status, close_price, close_reason, closed_at, created_at')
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
        })))
      })
    return () => { alive = false }
  }, [open])

  const signals = useMemo<SignalItem[]>(() => {
    const local = items.filter((i): i is SignalItem => i.kind === 'signal')
    if (!remote) return local
    const byId = new Map(remote.map((s) => [s.id, s]))
    for (const s of local) byId.set(s.id, s) // freshest local copy wins
    return [...byId.values()]
  }, [items, remote])

  // Live prices for open positions in ranking.
  useEffect(() => {
    if (!open) return
    for (const s of signals) if (s.status !== 'closed') ensureTicker(s.instId)
  }, [open, signals, ensureTicker])

  const rows = useMemo<RankRow[]>(() => {
    const since = period === 'week' ? Date.now() - 7 * 864e5 : period === 'month' ? Date.now() - 30 * 864e5 : 0
    const map = new Map<string, RankRow>()
    for (const s of signals) {
      if (s.createdAt < since) continue
      const closed = s.status === 'closed'
      if (mode === 'closed' && !closed) continue
      const pnl = pnlPct(s, closed ? s.closePrice : prices[s.instId]?.last)
      if (pnl === null) continue
      const row = map.get(s.author) ?? {
        author: s.author, avatarUrl: s.authorAvatar ?? null,
        isAdmin: s.authorIsAdmin === true, isMember: null,
        total: 0, count: 0, closedCount: 0, wins: 0,
      }
      row.total += pnl
      row.count += 1
      if (closed) { row.closedCount += 1; if (pnl > 0) row.wins += 1 }
      if (!row.avatarUrl && s.authorAvatar) row.avatarUrl = s.authorAvatar
      if (s.authorIsAdmin) row.isAdmin = true
      map.set(s.author, row)
    }
    return [...map.values()].sort((a, b) => b.total - a.total)
  }, [signals, period, mode, prices])

  // Podium only when there are at least three ranked authors; the list below
  // then starts at 4th place, so nobody is shown twice.
  // 랭킹에 오른 작성자들의 가입회원 여부 (public_profiles 뷰).
  const profiles = useProfiles(rows.map((row) => row.author))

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
          <span className="rank-sub num">타점 {row.count} · 종료 {row.closedCount}{winRate !== null ? ` · 승률 ${winRate}%` : ''}</span>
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
        <p className="comments-empty"><img className="comments-empty-icon" src={trophyIcon} alt="" aria-hidden="true" width={18} height={18} draggable={false} /> 아직 랭킹에 오를 타점이 없어요.</p>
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
                    <span className="rank-podium-sub num">타점 {row.count}{winRate !== null ? ` · 승률 ${winRate}%` : ''}</span>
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
          <p className="rank-note">총 수익률은 타점별 레버리지 반영 수익률 합산이에요. 진행 포함은 현재가 기준입니다.</p>
        </>
      )}
    </Sheet>
  )
}
