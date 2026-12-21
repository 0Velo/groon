import { useEffect, useState } from 'react'
import { BadgeCheck, ShieldCheck } from 'lucide-react'
import { Sheet } from './Sheet'
import { cn } from '../lib/format'
import { pushToast } from '../lib/toast'
import type { Session } from '../lib/auth'
import { loadExchangeConnections } from '../lib/exchanges/blofinConnection'
import { autoVerifyBloFinAffiliateUid } from '../lib/exchanges/blofinAffiliate'
import {
  UID_EXCHANGES,
  exchangeLabelOf,
  normalizeUid,
  pickVerification,
  submitUidVerification,
  uidErrorMessage,
  uidInputError,
  uidStatusLabel,
  uidVerificationSummary,
  type UidExchange,
  type UidVerification,
  loadMyUidVerifications,
} from '../lib/uidVerification'

interface UidVerificationSheetProps {
  open: boolean
  onClose: () => void
  session?: Session | null
  /** Session 없이 로그인 상태만 넘길 때 (피드 상단 미션 시트). */
  discordId?: string | null
  nickname?: string
  /** 시트를 열 때 먼저 고를 거래소. */
  initialExchange?: UidExchange
  /** 내 계정 가입회원(인증 뱃지) 여부. */
  isMember?: boolean | null
  onRequireLogin?: () => void
  layer?: number
  onSubmitted?: () => void
}

/**
 * Groon v0.11.0 — 거래소 UID 인증 신청 시트.
 * BloFin 단독 — 거래소 UID 입력 + [인증 신청] + 현재 상태
 * (`미인증` / `심사 중 (UID …)` / `인증 완료 · 인증 뱃지 적용됨`).
 * 이미 블로핀 API 를 연동해 uid 가 확인돼 있으면 입력란에 자동 제안(프리필)한다.
 */
export function UidVerificationSheet({
  open,
  onClose,
  session = null,
  discordId: discordIdProp = null,
  nickname = '',
  initialExchange = 'blofin',
  isMember = null,
  onRequireLogin,
  layer = 60,
  onSubmitted,
}: UidVerificationSheetProps) {
  const [exchange, setExchange] = useState<UidExchange>(initialExchange)
  const [uid, setUid] = useState('')
  const [rows, setRows] = useState<UidVerification[]>([])
  const [blofinUid, setBlofinUid] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const discordId = session?.discordId ?? discordIdProp ?? null
  const loggedIn = Boolean(discordId)

  // 시트를 열 때마다 현재 거래소·내 신청 상태·블로핀 연동 UID 를 읽는다.
  useEffect(() => {
    if (!open) return
    setExchange(initialExchange)
    setError(null)
    let alive = true
    if (!discordId) {
      setRows([])
      setBlofinUid(null)
      setUid('')
      return
    }
    setLoading(true)
    void Promise.all([loadMyUidVerifications(discordId), loadExchangeConnections()]).then(([list, conns]) => {
      if (!alive) return
      setLoading(false)
      setRows(list)
      const conn = conns.find((item) => item.exchange === 'blofin') ?? null
      const connectedUid = conn && conn.status === 'connected' && conn.uid ? String(conn.uid) : null
      setBlofinUid(connectedUid)
      const current = pickVerification(list, initialExchange)
      const suggestion = initialExchange === 'blofin' ? connectedUid : null
      setUid(current && current.status !== 'verified' ? current.uid : (suggestion ?? ''))
    })
    return () => {
      alive = false
    }
  }, [open, initialExchange, discordId])

  const chooseExchange = (next: UidExchange) => {
    setExchange(next)
    setError(null)
    const current = pickVerification(rows, next)
    const suggestion = next === 'blofin' ? blofinUid : null
    setUid(current && current.status !== 'verified' ? current.uid : (suggestion ?? ''))
  }

  const selected = pickVerification(rows, exchange)
  const verified = selected?.status === 'verified' || isMember === true
  const statusText = selected ? uidVerificationSummary(selected) : isMember === true ? '인증 완료 · 인증 뱃지 적용됨' : '미인증'
  const statusTone = selected?.status ?? (isMember === true ? 'verified' : 'none')
  const activeMeta = UID_EXCHANGES.find((item) => item.id === exchange) ?? UID_EXCHANGES[0]

  const submit = async () => {
    if (busy) return
    if (!loggedIn) {
      onRequireLogin?.()
      return
    }
    const localError = uidInputError(uid)
    if (localError) {
      setError(localError)
      return
    }
    setBusy(true)
    setError(null)
    const result = await submitUidVerification(exchange, uid)
    if (!result.ok) {
      setBusy(false)
      setError(uidErrorMessage(result.error))
      return
    }
    const nextUid = normalizeUid(result.uid ?? uid)
    let nextStatus = result.status ?? 'pending'
    // v0.12.0 — BloFin 어필리에이트 산하 가입자면 자동 인증(인증 뱃지). 아니면 운영자 수동 승인 폴백.
    let autoVerified = false
    if (nextStatus !== 'verified' && exchange === 'blofin') {
      const auto = await autoVerifyBloFinAffiliateUid(nextUid)
      if (auto.status === 'verified') {
        nextStatus = 'verified'
        autoVerified = true
      }
    }
    setBusy(false)
    setRows((prev) => {
      const rest = prev.filter((item) => item.exchange !== exchange)
      const existing = prev.find((item) => item.exchange === exchange)
      return [
        ...rest,
        {
          discordId: discordId ?? '',
          exchange,
          uid: nextUid,
          status: nextStatus,
          nickname: existing?.nickname ?? (nickname || session?.nickname || null),
          reviewedAt: existing?.reviewedAt ?? null,
          createdAt: existing?.createdAt ?? Date.now(),
          updatedAt: Date.now(),
        },
      ]
    })
    if (autoVerified) pushToast('블로핀 산하 가입자 확인 완료 · 인증 뱃지를 바로 붙였어요', 'success')
    else if (nextStatus === 'verified') pushToast('이미 인증된 거래소예요 · 인증 뱃지 적용됨', 'success')
    else pushToast(`${exchangeLabelOf(exchange)} UID 인증을 신청했어요 · 운영자 확인 후 뱃지가 붙어요`, 'success')
    onSubmitted?.()
  }

  return (
    <Sheet
      open={open}
      title="거래소 UID 인증"
      onClose={onClose}
      layer={layer}
      footer={
        <div className="sheet-footer-inner">
          {error ? (
            <div className="sheet-status is-error" role="alert" data-uid-error>
              {error}
            </div>
          ) : (
            <div className="sheet-status">
              {verified ? '인증 뱃지가 적용됐어요' : '운영자 확인 후 인증 뱃지가 바로 붙어요'}
            </div>
          )}
          <button
            type="button"
            className="primary-btn"
            data-uid-submit
            disabled={busy || verified}
            onClick={() => void submit()}
          >
            {busy ? '신청하는 중…' : verified ? '인증 완료' : loggedIn ? '인증 신청' : '디스코드로 로그인'}
          </button>
        </div>
      }
    >
      <div className="uid-sheet" data-uid-sheet>
        <div className="uid-status-card" data-uid-status={statusTone}>
          <span className="uid-status-icon" aria-hidden="true">
            {verified ? <BadgeCheck size={18} strokeWidth={2.1} /> : <ShieldCheck size={18} strokeWidth={1.9} />}
          </span>
          <span className="uid-status-text">
            <span className="uid-status-kicker">내 인증 상태</span>
            <b className="uid-status-value" data-uid-status-text>
              {statusText}
            </b>
          </span>
          <span className={cn('uid-status-chip', `is-${statusTone}`)}>
            {uidStatusLabel(selected?.status ?? (isMember === true ? 'verified' : null))}
          </span>
        </div>

        <div className="uid-field">
          <span className="field-label">거래소</span>
          <div className="uid-exchange-tabs" role="tablist" aria-label="거래소 선택">
            {UID_EXCHANGES.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={exchange === item.id}
                className={cn('uid-exchange-tab', exchange === item.id && 'is-active')}
                data-uid-exchange={item.id}
                onClick={() => chooseExchange(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <label className="uid-field">
          <span className="field-label">거래소 UID</span>
          <input
            className="field-input num"
            data-uid-input
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            placeholder={activeMeta.placeholder}
            value={uid}
            disabled={verified}
            onChange={(event) => {
              setUid(event.target.value)
              if (error) setError(null)
            }}
          />
        </label>

        {exchange === 'blofin' && blofinUid && !verified ? (
          <p className="uid-suggest" data-uid-suggest>
            블로핀 API 연동에서 확인된 UID <b className="num">{blofinUid}</b> 를 자동으로 채워 뒀어요
          </p>
        ) : (
          <p className="uid-hint">거래소에서 내 UID를 확인한 뒤 입력해 주세요. 운영자가 확인하면 <b>인증</b> 뱃지가 붙어요.</p>
        )}

        {loading ? <p className="uid-loading">신청 상태를 불러오는 중…</p> : null}

        {rows.length > 0 ? (
          <div className="uid-list" aria-label="거래소별 인증 상태">
            {rows.map((row) => (
              <div className="uid-list-row" key={row.exchange} data-uid-row={row.exchange}>
                <span className="uid-list-name">{exchangeLabelOf(row.exchange)}</span>
                <span className="uid-list-status">{uidVerificationSummary(row)}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </Sheet>
  )
}
