import { Copy, ShieldCheck } from 'lucide-react'
import { useI18n } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import { ALPHAX_CODE, ALPHAX_SIGNUP_URL } from '../lib/alphax'
import { useAlphaXVerification } from '../hooks/useAlphaXVerification'

interface AlphaXTopBarProps {
  /** 로그인한 유저의 디스코드 ID — 없으면 게스트. */
  discordId: string | null
  /** 게스트가 `UID 인증`을 눌렀을 때 — 기존 디스코드 로그인 시트를 연다. */
  onOpenAuth: () => void
  /** 로그인한 유저가 `UID 인증`을 눌렀을 때 — UID 인증 시트를 연다. */
  onOpenVerify: () => void
}

/**
 * Groon v0.19.3 — 피드 탭 최상단 알파엑스 가입·UID 인증 슬림 액션 바.
 *
 *  ① 짧은 한 줄 안내 + [가입](A97KvA 새 탭) · [UID 인증](시트)
 *  ② 추천코드 A97KvA 한 번 탭 복사(+ 토스트)
 *  ③ 상태별: 미인증/게스트 → 가입·UID 인증 · 대기(pending) → `UID 인증 확인 중` · 반려 → `다시 인증`
 *  ④ 인증 완료(verified) 유저에게는 자동으로 숨겨 피드를 가리지 않는다.
 *  ⑤ 로그인 전 `UID 인증` 은 기존 디스코드 로그인 유도 흐름으로 보낸다.
 */
export function AlphaXTopBar({ discordId, onOpenAuth, onOpenVerify }: AlphaXTopBarProps) {
  const { t } = useI18n()
  const { verification, loaded, status } = useAlphaXVerification(discordId)
  const loggedIn = Boolean(discordId)

  // 인증 완료 유저에게는 노출하지 않는다(피드 최상단을 가리지 않게).
  if (status === 'verified') return null
  // 로그인 유저는 상태를 읽기 전까지 그리지 않는다 — 인증 완료 유저에게 순간적으로 깜빡이지 않게.
  if (loggedIn && !loaded) return null

  const state = status ?? 'none'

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

  const verifyAction = () => {
    if (!loggedIn) {
      onOpenAuth()
      return
    }
    onOpenVerify()
  }

  const title =
    state === 'pending'
      ? t('axbar.titlePending')
      : state === 'rejected'
        ? t('axbar.titleRejected')
        : t('axbar.title')

  return (
    <section
      className="axbar"
      data-alphax-topbar
      data-alphax-status={state}
      aria-label={t('axbar.aria')}
    >
      <span className="axbar-mark" aria-hidden="true">
        <ShieldCheck size={15} strokeWidth={2.1} />
      </span>
      <div className="axbar-text">
        <span className="axbar-title">{title}</span>
        {state === 'none' ? (
          <button
            type="button"
            className="axbar-copy"
            data-alphax-topbar-copy
            onClick={() => void copyCode()}
            aria-label={t('alphax.copyAria', { code: ALPHAX_CODE })}
          >
            <span className="num">{t('axbar.copyCode', { code: ALPHAX_CODE })}</span>
            <Copy size={11} strokeWidth={2.2} aria-hidden="true" />
          </button>
        ) : (
          <span className="axbar-sub num">
            {state === 'pending'
              ? t('axbar.subPending', { uid: verification?.uid ?? '' })
              : t('axbar.subRejected', { uid: verification?.uid ?? '' })}
          </span>
        )}
      </div>
      <div className="axbar-actions">
        <a
          className="axbar-btn is-solid"
          data-alphax-topbar-signup
          href={ALPHAX_SIGNUP_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t('alphax.signupAria', { code: ALPHAX_CODE })}
        >
          {t('axbar.signup')}
        </a>
        {state === 'pending' ? (
          <span className="axbar-chip" data-alphax-topbar-pending>
            {t('axbar.pendingChip')}
          </span>
        ) : (
          <button
            type="button"
            className={`axbar-btn ${state === 'rejected' ? 'is-solid' : 'is-outline'}`}
            data-alphax-topbar-verify
            onClick={verifyAction}
            aria-label={t('axbar.verifyAria')}
          >
            {state === 'rejected' ? t('axbar.reapply') : t('axbar.verify')}
          </button>
        )}
      </div>
    </section>
  )
}
