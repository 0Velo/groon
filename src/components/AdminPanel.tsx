import { useCallback, useEffect, useState } from 'react'
import { Megaphone, MessageCircle, ShieldCheck, Trash2, Users } from 'lucide-react'
import { ADMIN_EMAIL, isAdminEmail, fetchFeedCounts, fetchMembers, type MemberProfile } from '../lib/admin'
import { listLocalMembers } from '../lib/auth'
import { isSupabaseConfigured } from '../lib/supabase'
import type { FeedItem } from '../lib/types'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { AdminBadge } from './AdminBadge'
import { ClientModeBadge } from './ClientModeBadge'
import { summarizeClientModes } from '../lib/clientMode'
import {
  exchangeLabelOf,
  loadPendingUidVerifications,
  reviewUidVerification,
  uidErrorMessage,
  type UidVerification,
} from '../lib/uidVerification'
import { Sheet } from './Sheet'
import { AnnouncementEditorSheet } from './AnnouncementEditorSheet'
import type { AnnouncementsState } from '../hooks/useAnnouncements'
import type { Announcement } from '../lib/announcements'
import {
  fetchDashboardCounts,
  fmtCount,
  fmtKstDateTime,
  fmtKstShort,
  fmtUsdt,
  fmtUsdtNumber,
  loadLatestAffiliateSnapshot,
  volume7dTotal,
  type DashboardCounts,
  type SnapshotLoad,
} from '../lib/adminDashboard'
import { ALPHAX_CODE } from '../lib/alphax'
import { useI18n } from '../lib/i18n'

interface AdminPanelProps {
  open: boolean
  items: FeedItem[]
  onClose: () => void
  onDeleteItem: (id: string) => void
  /** 운영자 세션에서만 true */
  isAdmin?: boolean
  /** v0.19.2 — 관리자 전용 공지 상태·조작 (App 의 useAnnouncements). */
  announcements?: AnnouncementsState
  onToast?: (message: string, tone?: 'info' | 'success' | 'error') => void
}

function fmtDate(ms: number | null): string {
  if (!ms || Number.isNaN(ms)) return '—'
  return new Date(ms).toLocaleString('ko-KR', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function itemLabel(item: FeedItem): string {
  if (item.kind === 'poll') return `투표 · ${item.question}`
  return item.kind === 'chat'
    ? item.text || (item.imageUrl ? '[사진]' : '')
    : `${item.instId} ${item.side === 'long' ? '롱' : '숏'} ${item.leverage}x · 진입 ${item.entry}`
}

/**
 * Admin-only panel: every member, totals, and every loaded feed item
 * with delete. Rendered only when the signed-in email is the admin
 * email; member emails are additionally protected by RLS (admin-only
 * SELECT on profiles), so non-admins cannot read them via the API.
 */
export function AdminPanel({ open, items, onClose, onDeleteItem, announcements, onToast }: AdminPanelProps) {
  const { t, lang } = useI18n()
  const [members, setMembers] = useState<MemberProfile[]>([])
  // v0.19.2 — 공지 관리(작성/수정/토글/삭제)
  const [announceEditorOpen, setAnnounceEditorOpen] = useState(false)
  const [announceEditorTarget, setAnnounceEditorTarget] = useState<Announcement | null>(null)
  const [announceDeleteTarget, setAnnounceDeleteTarget] = useState<Announcement | null>(null)
  const [announceBusy, setAnnounceBusy] = useState<string | null>(null)
  const [counts, setCounts] = useState<{ chat: number; signal: number } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<FeedItem | null>(null)
  // v0.11.0 — 운영자 UID 인증 심사 대기 목록
  const [uidRows, setUidRows] = useState<UidVerification[]>([])
  const [uidBusy, setUidBusy] = useState<string | null>(null)
  const [uidError, setUidError] = useState<string | null>(null)
  // v0.19.3 — 어드민 대시보드 (그룬 실시간 집계 + 알파엑스 A97KvA 스냅샷 · 운영자 전용)
  const [dashCounts, setDashCounts] = useState<DashboardCounts | null>(null)
  const [snapshot, setSnapshot] = useState<SnapshotLoad>({ snapshot: null, missing: false, error: null })

  const refresh = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setMembers(
        listLocalMembers().map((member) => ({
          id: member.email,
          email: member.email,
          nickname: member.nickname,
          createdAt: member.createdAt,
          lastSeenAt: member.lastSeenAt,
        })),
      )
      setCounts(null)
      setError(null)
      setUidRows([])
      setDashCounts(null)
      setSnapshot({ snapshot: null, missing: true, error: null })
      return
    }
    setLoading(true)
    setError(null)
    try {
      const [memberRows, feedCounts, uidPending, dashTotals, latestSnapshot] = await Promise.all([
        fetchMembers(),
        fetchFeedCounts(),
        loadPendingUidVerifications(),
        fetchDashboardCounts(),
        loadLatestAffiliateSnapshot(),
      ])
      setMembers(memberRows)
      setCounts(feedCounts)
      setUidRows(uidPending)
      setDashCounts(dashTotals)
      setSnapshot(latestSnapshot)
    } catch (err) {
      setError(err instanceof Error ? err.message : '회원 목록을 불러오지 못했어요')
    } finally {
      setLoading(false)
    }
  }, [])

  const reviewUid = async (row: UidVerification, approve: boolean) => {
    const key = `${row.discordId}:${row.exchange}`
    if (uidBusy) return
    setUidBusy(key)
    setUidError(null)
    const result = await reviewUidVerification(row.discordId, approve)
    setUidBusy(null)
    if (!result.ok) {
      setUidError(uidErrorMessage(result.error))
      return
    }
    setUidRows((prev) => prev.filter((item) => !(item.discordId === row.discordId && item.exchange === row.exchange)))
  }

  useEffect(() => {
    if (open) void refresh()
  }, [open, refresh])

  const chatCount = counts?.chat ?? items.filter((item) => item.kind === 'chat').length
  const signalCount = counts?.signal ?? items.filter((item) => item.kind === 'signal').length
  const modeSummary = summarizeClientModes(
    members
      .map((member) => member.lastClientMode)
      .filter((mode): mode is 'pwa' | 'web' => mode === 'pwa' || mode === 'web'),
  )
  const newestFirst = [...items].sort((a, b) => b.createdAt - a.createdAt)
  const announceItems = announcements?.items ?? []
  // v0.19.3 — 대시보드 계산값
  const activeAnnounceCount = announceItems.filter((item) => item.active).length
  const snapshotData = snapshot.snapshot
  const volume7d = volume7dTotal(snapshotData)
  const usdtValue = (value: number | null | undefined) => (
    <b className="num">
      {fmtUsdtNumber(value ?? null)}
      {value !== null && value !== undefined ? <small> USDT</small> : null}
    </b>
  )
  const peopleValue = (value: number | null | undefined) => (
    <b className="num">
      {fmtCount(value ?? null)}
      {value !== null && value !== undefined ? <small>{t('dash.peopleUnit')}</small> : null}
    </b>
  )

  const toggleAnnounce = async (item: Announcement, patch: { pinned?: boolean; showBanner?: boolean; active?: boolean }) => {
    if (!announcements || announceBusy) return
    setAnnounceBusy(item.id)
    const result = await announcements.setFlags(item.id, patch)
    setAnnounceBusy(null)
    if (!result.ok) onToast?.(t('announce.saveFailed'), 'error')
  }

  const removeAnnounce = async (item: Announcement) => {
    if (!announcements || announceBusy) return
    setAnnounceBusy(item.id)
    const result = await announcements.remove(item.id)
    setAnnounceBusy(null)
    setAnnounceDeleteTarget(null)
    if (!result.ok) {
      onToast?.(t('announce.deleteFailed'), 'error')
      return
    }
    onToast?.(t('announce.deleted'), 'success')
  }

  return (
    <>
    <Sheet open={open} title="어드민" tone="black" layer={60} onClose={onClose}>
      {/* v0.19.3 — 어드민 대시보드: 그룬 실시간 집계 + 알파엑스 A97KvA 스냅샷 (운영자 전용) */}
      <div className="settings-section admin-dash" data-admin-dashboard>
        <div className="admin-dash-head">
          <h2 className="settings-section-title">{t('dash.title')}</h2>
          <button
            type="button"
            className="announce-action-btn"
            data-admin-dash-refresh
            disabled={loading}
            onClick={() => void refresh()}
          >
            {loading ? t('dash.loading') : t('dash.refresh')}
          </button>
        </div>

        <p className="admin-dash-sub">
          {t('dash.liveTitle')}
          <span>{t('dash.liveNote')}</span>
        </p>
        <div className="admin-dash-grid" data-admin-dash-live>
          <div className="admin-dash-cell" data-admin-dash-cell="members">
            <span>{t('dash.members')}</span>
            {peopleValue(dashCounts ? dashCounts.members : null)}
          </div>
          <div className="admin-dash-cell" data-admin-dash-cell="uid-pending">
            <span>{t('dash.uidPending')}</span>
            <b className="num">{dashCounts ? fmtCount(dashCounts.uidPending) : '—'}</b>
          </div>
          <div className="admin-dash-cell" data-admin-dash-cell="uid-verified">
            <span>{t('dash.uidVerified')}</span>
            <b className="num">{dashCounts ? fmtCount(dashCounts.uidVerified) : '—'}</b>
          </div>
          <div className="admin-dash-cell" data-admin-dash-cell="uid-rejected">
            <span>{t('dash.uidRejected')}</span>
            <b className="num">{dashCounts ? fmtCount(dashCounts.uidRejected) : '—'}</b>
          </div>
          <div className="admin-dash-cell" data-admin-dash-cell="announcements">
            <span>{t('dash.announceActive')}</span>
            <b className="num">
              {activeAnnounceCount} / {announceItems.length}
            </b>
          </div>
          <div className="admin-dash-cell" data-admin-dash-cell="predictions">
            <span>{t('dash.predictOpen')}</span>
            <b className="num">
              {dashCounts ? `${fmtCount(dashCounts.predictionsOpen)} / ${fmtCount(dashCounts.predictionsTotal)}` : '—'}
            </b>
          </div>
          <div className="admin-dash-cell" data-admin-dash-cell="chats">
            <span>{t('dash.chatCount')}</span>
            <b className="num">{dashCounts ? fmtCount(dashCounts.chats) : fmtCount(chatCount)}</b>
          </div>
          <div className="admin-dash-cell" data-admin-dash-cell="signals">
            <span>{t('dash.signalCount')}</span>
            <b className="num">{dashCounts ? fmtCount(dashCounts.signals) : fmtCount(signalCount)}</b>
          </div>
        </div>

        <p className="admin-dash-sub">
          {t('dash.affiliateTitle', { code: ALPHAX_CODE })}
          {snapshotData ? (
            <span className="num">{t('dash.capturedAt', { at: fmtKstDateTime(snapshotData.capturedAt) })}</span>
          ) : null}
        </p>

        {snapshotData ? (
          <div data-admin-dash-snapshot data-admin-dash-captured={new Date(snapshotData.capturedAt).toISOString()}>
            <div className="admin-dash-grid">
              <div className="admin-dash-cell" data-admin-dash-cell="total-referrals">
                <span>{t('dash.totalReferrals')}</span>
                {peopleValue(snapshotData.totalReferrals)}
              </div>
              <div className="admin-dash-cell" data-admin-dash-cell="signups-7d">
                <span>{t('dash.signups7d')}</span>
                {peopleValue(snapshotData.signups7d)}
              </div>
              <div className="admin-dash-cell" data-admin-dash-cell="depositors-7d">
                <span>{t('dash.depositors7d')}</span>
                {peopleValue(snapshotData.depositors7d)}
              </div>
              <div className="admin-dash-cell" data-admin-dash-cell="deposit-7d">
                <span>{t('dash.deposit7d')}</span>
                {usdtValue(snapshotData.depositUsdt7d)}
              </div>
              <div className="admin-dash-cell" data-admin-dash-cell="traders-7d">
                <span>{t('dash.traders7d')}</span>
                {peopleValue(snapshotData.traders7d)}
              </div>
              <div className="admin-dash-cell" data-admin-dash-cell="commission-7d">
                <span>{t('dash.commission7d')}</span>
                {usdtValue(snapshotData.commission7dUsdt)}
              </div>
              <div className="admin-dash-cell is-wide" data-admin-dash-cell="volume-7d">
                <span>{t('dash.volume7d')}</span>
                {usdtValue(volume7d)}
                <em className="num">
                  {t('dash.volumeBreakdown', {
                    spot: fmtUsdtNumber(snapshotData.spotVolume7dUsdt),
                    futures: fmtUsdtNumber(snapshotData.futuresVolume7dUsdt),
                  })}
                </em>
              </div>
              <div className="admin-dash-cell" data-admin-dash-cell="total-volume">
                <span>{t('dash.totalVolume')}</span>
                {usdtValue(snapshotData.totalVolumeUsdt)}
              </div>
              <div className="admin-dash-cell is-full" data-admin-dash-cell="total-commission">
                <span>{t('dash.totalCommission')}</span>
                {usdtValue(snapshotData.totalCommissionUsdt)}
              </div>
            </div>

            <div className="admin-dash-sync">
              <span className="admin-dash-sync-dot" aria-hidden="true" />
              <span>{t('dash.lastSync')}</span>
              <b className="num" data-admin-dash-last-sync>
                {fmtKstDateTime(snapshotData.capturedAt)} KST
              </b>
              <span className="admin-dash-sync-upload num">
                {t('dash.uploadedAt', { at: fmtKstDateTime(snapshotData.syncedAt) })}
              </span>
            </div>

            <div className="admin-dash-uidhead">
              {t('dash.recentUids', { count: Math.min(snapshotData.customers.length, 14) })}
            </div>
            {snapshotData.customers.length === 0 ? (
              <p className="sheet-hint">{t('dash.noCustomers')}</p>
            ) : (
              <div className="admin-dash-uids">
                {snapshotData.customers.slice(0, 14).map((customer) => {
                  const meta = [
                    customer.depositUsdt !== null
                      ? t('dash.customerDeposit', { value: fmtUsdt(customer.depositUsdt) })
                      : null,
                    customer.volumeUsdt !== null
                      ? t('dash.customerVolume', { value: fmtUsdt(customer.volumeUsdt) })
                      : null,
                    customer.note,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <div className="admin-dash-uid" key={customer.uid} data-admin-dash-uid={customer.uid}>
                      <div className="admin-dash-uid-main">
                        <b className="num">{customer.uid}</b>
                        <span className="admin-dash-uid-date num">{fmtKstShort(customer.registeredAt)}</span>
                        <span className={`admin-dash-uid-dep${customer.firstDepositAt ? ' is-yes' : ''}`}>
                          {customer.firstDepositAt
                            ? t('dash.deposited', { at: fmtKstShort(customer.firstDepositAt) })
                            : t('dash.noDeposit')}
                        </span>
                      </div>
                      {meta ? <span className="admin-dash-uid-meta num">{meta}</span> : null}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="admin-dash-empty" data-admin-dash-snapshot-missing>
            <b>{t('dash.snapshotWaiting')}</b>
            <span>{snapshot.missing ? t('dash.snapshotWaitingHint') : t('dash.snapshotEmptyHint')}</span>
          </div>
        )}
        {snapshot.error ? (
          <p className="sheet-hint" role="alert">
            {t('dash.snapshotError')} · {snapshot.error}
          </p>
        ) : null}
        {!isSupabaseConfigured ? <p className="sheet-hint">{t('dash.localHint')}</p> : null}
        <p className="sheet-hint admin-dash-note">{t('dash.adminOnlyNote')}</p>
      </div>

      {/* v0.19.2 — 관리자 전용 공지 관리 */}
      <div className="settings-section" data-admin-announce-section>
        <div className="settings-section-head">
          <h2 className="settings-section-title">{t('announce.adminSection')} ({announceItems.length})</h2>
          <button
            type="button"
            className="announce-action-btn is-primary"
            data-admin-announce-create
            onClick={() => {
              setAnnounceEditorTarget(null)
              setAnnounceEditorOpen(true)
            }}
          >
            + {t('announce.create')}
          </button>
        </div>
        <div className="settings-group">
          {announceItems.length === 0 ? (
            <div className="settings-row">
              <EmptyState
                className="admin-row-empty"
                size="inline"
                icon={<Megaphone size={15} strokeWidth={EMPTY_ICON_STROKE} />}
                title={announcements?.missing ? t('announce.missing') : t('announce.empty')}
              />
            </div>
          ) : (
            announceItems.map((item) => (
              <div className="settings-row announce-admin-row" key={item.id} data-admin-announce-row data-announce-id={item.id}>
                <span className="settings-row-text">
                  <span className="settings-row-label settings-row-label--inline">
                    {item.pinned ? <span className="announce-tag is-ink">{t('announce.pinned')}</span> : null}
                    {!item.active ? <span className="announce-tag">{t('announce.hidden')}</span> : null}
                    {item.title}
                  </span>
                  <span className="settings-row-hint">{item.body}</span>
                  <span className="settings-row-hint num">
                    {item.createdAt
                      ? new Date(item.createdAt).toLocaleDateString(lang === 'en' ? 'en-US' : 'ko-KR', {
                          year: 'numeric',
                          month: 'short',
                          day: 'numeric',
                        })
                      : ''}
                    {item.linkUrl ? ` · ${item.linkUrl}` : ''}
                  </span>
                  <span className="announce-chip-row">
                    <button
                      type="button"
                      className={`announce-chip${item.pinned ? ' is-on' : ''}`}
                      aria-pressed={item.pinned}
                      data-admin-announce-toggle="pinned"
                      disabled={announceBusy === item.id}
                      onClick={() => void toggleAnnounce(item, { pinned: !item.pinned })}
                    >
                      {t('announce.pinTop')}
                    </button>
                    <button
                      type="button"
                      className={`announce-chip${item.showBanner ? ' is-on' : ''}`}
                      aria-pressed={item.showBanner}
                      data-admin-announce-toggle="banner"
                      disabled={announceBusy === item.id}
                      onClick={() => void toggleAnnounce(item, { showBanner: !item.showBanner })}
                    >
                      {t('announce.showBanner')}
                    </button>
                    <button
                      type="button"
                      className={`announce-chip${item.active ? ' is-on' : ''}`}
                      aria-pressed={item.active}
                      data-admin-announce-toggle="active"
                      disabled={announceBusy === item.id}
                      onClick={() => void toggleAnnounce(item, { active: !item.active })}
                    >
                      {t('announce.active')}
                    </button>
                  </span>
                </span>
                <span className="admin-uid-actions">
                  <button
                    type="button"
                    className="admin-uid-btn"
                    data-admin-announce-edit
                    disabled={announceBusy === item.id}
                    onClick={() => {
                      setAnnounceEditorTarget(item)
                      setAnnounceEditorOpen(true)
                    }}
                  >
                    {t('announce.editShort')}
                  </button>
                  <button
                    type="button"
                    className="admin-uid-btn is-reject"
                    data-admin-announce-delete
                    disabled={announceBusy === item.id}
                    onClick={() => setAnnounceDeleteTarget(item)}
                  >
                    {t('announce.delete')}
                  </button>
                </span>
              </div>
            ))
          )}
        </div>
        <p className="sheet-hint">{t('announce.adminHint')}</p>
      </div>

      {/* v0.18.0 — BloFin 실적 대시보드 제거 (BloFin UI 일괄 제거). UID 인증 대기 목록은 유지. */}
      <div className="settings-section">
        <h2 className="settings-section-title">현황</h2>
        <div className="settings-group">
          <div className="settings-row">
            <span className="settings-row-label">어드민 계정</span>
            <span className="settings-row-value">{ADMIN_EMAIL}</span>
          </div>
          <div className="settings-row">
            <span className="settings-row-label">회원 수</span>
            <span className="settings-row-value num">{members.length}명</span>
          </div>
          <div className="settings-row">
            <span className="settings-row-label">채팅 수</span>
            <span className="settings-row-value num">{chatCount}개</span>
          </div>
          <div className="settings-row">
            <span className="settings-row-label">타점 수</span>
            <span className="settings-row-value num">{signalCount}개</span>
          </div>
          <div className="settings-row" data-admin-modes>
            <span className="settings-row-label">접속 모드</span>
            <span className="settings-row-value num">{modeSummary.label}</span>
          </div>
          <button type="button" className="settings-row settings-row--link" onClick={() => void refresh()}>
            <span className="settings-row-label settings-row-label--emphasis">
              {loading ? '불러오는 중…' : '새로고침'}
            </span>
          </button>
        </div>
        {!isSupabaseConfigured ? (
          <p className="sheet-hint">로컬 모드라 이 기기에 가입한 계정만 보입니다. Supabase를 연결하면 전체 회원이 보입니다.</p>
        ) : null}
        {error ? <p className="sheet-hint">회원 목록 오류: {error} (schema.sql을 다시 실행했는지 확인)</p> : null}
      </div>

      {/* v0.11.0 — 거래소 UID 인증 대기 목록 · 1탭 승인/거절 */}
      <div className="settings-section" data-admin-uid-section>
        <h2 className="settings-section-title">UID 인증 대기 {uidRows.length}건</h2>
        <div className="settings-group">
          {uidRows.length === 0 ? (
            <div className="settings-row">
              <EmptyState
                className="admin-row-empty"
                size="inline"
                icon={<ShieldCheck size={15} strokeWidth={EMPTY_ICON_STROKE} />}
                title="대기 중인 UID 인증 신청이 없어요"
              />
            </div>
          ) : (
            uidRows.map((row) => {
              const busyKey = `${row.discordId}:${row.exchange}`
              const busy = uidBusy === busyKey
              return (
                <div className="settings-row admin-uid-row" key={busyKey} data-admin-uid-row data-exchange={row.exchange}>
                  <span className="settings-row-text">
                    <span className="settings-row-label settings-row-label--inline">
                      {row.nickname || `user-${row.discordId.slice(-4)}`} · {exchangeLabelOf(row.exchange)}
                    </span>
                    <span className="settings-row-hint num">UID {row.uid}</span>
                    <span className="settings-row-hint">신청 {fmtDate(row.updatedAt)} · 디스코드 ID {row.discordId}</span>
                  </span>
                  <span className="admin-uid-actions">
                    <button
                      type="button"
                      className="admin-uid-btn is-approve"
                      data-admin-uid-approve
                      disabled={busy}
                      onClick={() => void reviewUid(row, true)}
                    >
                      승인
                    </button>
                    <button
                      type="button"
                      className="admin-uid-btn is-reject"
                      data-admin-uid-reject
                      disabled={busy}
                      onClick={() => void reviewUid(row, false)}
                    >
                      거절
                    </button>
                  </span>
                </div>
              )
            })
          )}
        </div>
        {uidError ? (
          <p className="sheet-hint" role="alert" data-admin-uid-error>
            {uidError}
          </p>
        ) : (
          <p className="sheet-hint">승인하면 <b>인증</b> 뱃지(point_wallets.is_member)가 즉시 붙어요.</p>
        )}
      </div>

      <div className="settings-section">
        <h2 className="settings-section-title">가입 회원 ({members.length})</h2>
        <div className="settings-group">
          {members.length === 0 ? (
            <div className="settings-row">
              <EmptyState
                className="admin-row-empty"
                size="inline"
                icon={<Users size={15} strokeWidth={EMPTY_ICON_STROKE} />}
                title="아직 회원이 없습니다"
              />
            </div>
          ) : (
            members.map((member) => (
              <div className="settings-row" key={member.id}>
                <span className="settings-row-text">
                  <span className="settings-row-label settings-row-label--inline">
                    {member.nickname}
                    <ClientModeBadge mode={member.lastClientMode} />
                  </span>
                  <span className="settings-row-hint">{member.email}</span>
                  <span className="settings-row-hint">
                    가입 {fmtDate(member.createdAt)} · 최근 접속 {fmtDate(member.lastSeenAt)}
                    {member.lastClientSeenAt ? ` · 모드 기록 ${fmtDate(member.lastClientSeenAt)}` : ''}
                  </span>
                </span>
                {isAdminEmail(member.email) ? <AdminBadge variant="operator" /> : null}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="settings-section">
        <h2 className="settings-section-title">피드 전체 ({items.length}개 표시 중)</h2>
        <div className="settings-group">
          {newestFirst.length === 0 ? (
            <div className="settings-row">
              <EmptyState
                className="admin-row-empty"
                size="inline"
                icon={<MessageCircle size={15} strokeWidth={EMPTY_ICON_STROKE} />}
                title="글이 없습니다"
              />
            </div>
          ) : (
            newestFirst.map((item) => (
              <div className="settings-row" key={item.id}>
                <span className="settings-row-text">
                  <span className="settings-row-label settings-row-label--inline">
                    {item.author}
                    {item.authorIsAdmin ? <AdminBadge /> : null}
                    <span>· {item.kind === 'chat' ? '채팅' : item.kind === 'poll' ? '투표' : '타점'}</span>
                  </span>
                  <span className="settings-row-hint">{itemLabel(item)}</span>
                  <span className="settings-row-hint">{fmtDate(item.createdAt)}</span>
                </span>
                <button
                  type="button"
                  className="icon-btn icon-btn--sm"
                  aria-label="글 삭제"
                  onClick={() => setPendingDelete(item)}
                >
                  <Trash2 size={16} strokeWidth={1.9} />
                </button>
              </div>
            ))
          )}
        </div>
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
                  onDeleteItem(pendingDelete.id)
                  setPendingDelete(null)
                }}
              >
                삭제
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {announceDeleteTarget ? (
        <div className="confirm-root">
          <div className="confirm-backdrop" onClick={() => setAnnounceDeleteTarget(null)} aria-hidden="true" />
          <div className="confirm-card" role="alertdialog" aria-modal="true" aria-label={t('announce.delete')}>
            <h3 className="confirm-title">{t('announce.deleteTitle')}</h3>
            <p className="confirm-text">{t('announce.deleteConfirm')}</p>
            <div className="confirm-actions">
              <button type="button" className="confirm-btn" onClick={() => setAnnounceDeleteTarget(null)}>
                취소
              </button>
              <button
                type="button"
                className="confirm-btn confirm-btn--danger"
                data-admin-announce-delete-confirm
                onClick={() => void removeAnnounce(announceDeleteTarget)}
              >
                {t('announce.delete')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Sheet>
    {announcements ? (
      <AnnouncementEditorSheet
        open={announceEditorOpen}
        target={announceEditorTarget}
        onClose={() => setAnnounceEditorOpen(false)}
        onSave={async (id, draft) => announcements.save(id, draft)}
        onToast={onToast}
      />
    ) : null}
    </>
  )
}
