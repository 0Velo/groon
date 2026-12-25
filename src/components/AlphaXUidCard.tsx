import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { BadgeCheck, Copy, ExternalLink, ShieldCheck } from 'lucide-react'
import type { Session } from '../lib/auth'
import { cn } from '../lib/format'
import { pushToast } from '../lib/toast'
import { useI18n } from '../lib/i18n'
import { ALPHAX_CODE, ALPHAX_SIGNUP_URL } from '../lib/alphax'
import { publishAlphaXVerification } from '../hooks/useAlphaXVerification'
import {
  alphaxStatusKey,
  isValidUid,
  loadMyUidVerifications,
  normalizeUid,
  pickVerification,
  submitUidVerification,
  type UidVerification,
} from '../lib/uidVerification'

interface AlphaXUidCardProps {
  variant: 'pane' | 'sheet'
  hidden?: boolean
  session: Session | null
  onOpenAuth: () => void
}

/**
 * Groon v0.18.0 — 지갑 탭 AlphaX UID 인증 카드 (흑백 고밀도 모노톤).
 *   ① AlphaX 가입하기 — https://www.alphax.com/partner/A97KvA (새 탭)
 *   ② 내 AlphaX UID 입력 + [인증 신청] → uid_verifications(exchange='alphax') pending 행
 * 상태: 확인 대기 중(pending) → 인증 완료(verified) / 재확인 필요(rejected).
 * 검증은 예약 감시(5분)가 알파엑스 파트너 목록(매시 :15 갱신)을 1회 조회해 반영한다.
 */
export function AlphaXUidCard({ variant, hidden, session, onOpenAuth }: AlphaXUidCardProps) {
  const { t } = useI18n()
  const discordId = session?.discordId ?? null
  const loggedIn = Boolean(discordId)
  const [verification, setVerification] = useState<UidVerification | null>(null)
  const [uidInput, setUidInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lastSyncedRef = useRef('')

  const reload = useCallback(async () => {
    if (!discordId) {
      setVerification(null)
      setUidInput('')
      lastSyncedRef.current = ''
      // v0.19.3 — 로그아웃 상태를 공유 저장소(피드 상단 바)에도 반영한다.
      publishAlphaXVerification(null, null)
      return
    }
    const list = await loadMyUidVerifications(discordId)
    const found = pickVerification(list, 'alphax')
    setVerification(found)
    // v0.19.3 — 피드 상단 슬림 바가 같은 상태를 즉시 보도록 공유 저장소에 알린다.
    publishAlphaXVerification(discordId, found)
    setUidInput((prev) => (!prev || prev === lastSyncedRef.current ? (found?.uid ?? '') : prev))
    lastSyncedRef.current = found?.uid ?? ''
  }, [discordId])

  // 지갑 탭을 보고 있을 때만 읽는다 — 60초 주기 + 탭 복귀(focus/visibilitychange) 시 재조회.
  useEffect(() => {
    if (variant === 'pane' && hidden) return
    void reload()
    if (variant !== 'pane') return
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void reload()
    }, 60_000)
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      void reload()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [variant, hidden, reload])

  const status = verification?.status ?? null
  const statusKey = alphaxStatusKey(status)
  const verified = status === 'verified'

  /** v0.19.2 — 추천코드 A97KvA 복사(클립보드 API 막힘 시 execCommand 폴백). */
  const copyCode = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(ALPHAX_CODE)
      } else {
        const area = document.createElement('textarea')
        area.value = ALPHAX_CODE
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        area.remove()
      }
      pushToast(t('alphax.copied', { code: ALPHAX_CODE }), 'success')
    } catch {
      pushToast(t('alphax.errorNetwork'), 'error')
    }
  }

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (busy || verified) return
    if (!loggedIn) {
      onOpenAuth()
      return
    }
    const normalized = normalizeUid(uidInput)
    if (!normalized) {
      setError(t('alphax.errorEmpty'))
      return
    }
    if (!isValidUid(normalized)) {
      setError(t('alphax.errorFormat'))
      return
    }
    setBusy(true)
    setError(null)
    const result = await submitUidVerification('alphax', normalized)
    setBusy(false)
    if (!result.ok) {
      setError(
        result.error === 'bad_uid' || result.error === 'bad_exchange'
          ? t('alphax.errorFormat')
          : t('alphax.errorNetwork'),
      )
      return
    }
    const nextUid = result.uid ?? normalized
    lastSyncedRef.current = nextUid
    setUidInput(nextUid)
    const applied: UidVerification = {
      discordId: discordId ?? '',
      exchange: 'alphax',
      uid: nextUid,
      status: result.status ?? 'pending',
      nickname: verification?.nickname ?? (session?.nickname || null),
      reviewedAt: verification?.reviewedAt ?? null,
      createdAt: verification?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    }
    setVerification(applied)
    // v0.19.3 — 대기(pending) 상태를 피드 상단 바에도 바로 보여 준다.
    publishAlphaXVerification(discordId, applied)
    pushToast(t('alphax.toastApplied'), 'success')
    void reload()
  }

  return (
    <section
      className="ax-card"
      data-alphax-card
      data-alphax-status={status ?? 'none'}
      aria-label={t('alphax.aria')}
    >
      <header className="ax-head">
        <div className="ax-title-row">
          <span className="ax-kicker">
            <span className="ax-kicker-mark" aria-hidden="true">
              {verified ? <BadgeCheck size={15} strokeWidth={2.2} /> : <ShieldCheck size={15} strokeWidth={2} />}
            </span>
            {t('alphax.title')}
          </span>
          <span className={cn('ax-chip', `is-${status ?? 'none'}`)} data-alphax-status-chip>
            {t(statusKey)}
          </span>
        </div>
        {verification ? (
          <p className="ax-status-line num" data-alphax-status-line>
            {t('alphax.summary', { status: t(statusKey), uid: verification.uid })}
          </p>
        ) : null}
      </header>

      <div className="ax-signup-row">
        <a
          className="ax-signup"
          data-alphax-signup
          href={ALPHAX_SIGNUP_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t('alphax.signupAria', { code: ALPHAX_CODE })}
        >
          <span className="ax-step num" aria-hidden="true">
            1
          </span>
          <span className="ax-signup-text">
            <b>{t('alphax.signup')}</b>
            <em className="num">{t('alphax.code', { code: ALPHAX_CODE })}</em>
          </span>
          <ExternalLink size={14} strokeWidth={2} aria-hidden="true" />
        </a>
        <button
          type="button"
          className="ax-copy"
          data-alphax-copy
          onClick={() => void copyCode()}
          aria-label={t('alphax.copyAria', { code: ALPHAX_CODE })}
        >
          <Copy size={14} strokeWidth={2} aria-hidden="true" />
          <span>{t('alphax.copy')}</span>
        </button>
      </div>

      <form className="ax-form" onSubmit={(event) => void submit(event)} noValidate>
        <label className="ax-field">
          <span className="ax-label">
            <span className="ax-step num" aria-hidden="true">
              2
            </span>
            {t('alphax.uidLabel')}
          </span>
          <span className="ax-input-row">
            <input
              className="ax-input num"
              data-alphax-uid-input
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              placeholder={t('alphax.uidPlaceholder')}
              value={uidInput}
              disabled={verified || busy}
              onChange={(event) => {
                setUidInput(event.target.value)
                if (error) setError(null)
              }}
            />
            <button
              type="submit"
              className="ax-submit"
              data-alphax-submit
              disabled={busy || verified}
            >
              {busy
                ? t('alphax.applying')
                : verified
                  ? t('alphax.verifiedButton')
                  : loggedIn
                    ? t('alphax.apply')
                    : t('alphax.login')}
            </button>
          </span>
        </label>
      </form>

      {error ? (
        <p className="ax-error" role="alert" data-alphax-error>
          {error}
        </p>
      ) : null}

      <p className="ax-hint" data-alphax-hint>
        {t('alphax.hint')}
      </p>
    </section>
  )
}
