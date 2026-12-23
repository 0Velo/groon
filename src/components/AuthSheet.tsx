import { useEffect, useId, useRef, useState } from 'react'
import { AlertCircle, Loader2, X } from 'lucide-react'
import { checkDiscordProvider, type AuthResult, type DiscordProviderStatus } from '../lib/auth'
import { isTopLayer, popLayer, pushLayer } from '../lib/layers'
import { focusFirst, keepFocusInside } from '../lib/focus'
import { useI18n } from '../lib/i18n'

interface AuthSheetProps {
  onClose: () => void
  onDiscordSignIn: () => Promise<AuthResult>
  onNotice: (message: string) => void
}

/**
 * 디스코드 1클릭 로그인. 이메일·비밀번호 폼과 회원가입 탭은 없다 —
 * 버튼 하나로 Discord로 이동하고, 돌아오면 세션이 자동으로 복원된다.
 */
export function AuthSheet({ onClose, onDiscordSignIn, onNotice }: AuthSheetProps) {
  const { t, lang } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [provider, setProvider] = useState<DiscordProviderStatus | 'checking'>('checking')
  const uid = useId()
  const cardRef = useRef<HTMLDivElement | null>(null)
  // Parents pass a fresh arrow each render; the focus effect must not re-run on that.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const card = cardRef.current
    pushLayer(uid)
    const frame = window.requestAnimationFrame(() => focusFirst(card))
    const onKey = (event: KeyboardEvent) => {
      if (!isTopLayer(uid)) return
      if (event.key === 'Tab') keepFocusInside(card, event)
      else if (event.key === 'Escape') onCloseRef.current()
    }
    document.addEventListener('keydown', onKey)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.cancelAnimationFrame(frame)
      popLayer(uid)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true })
    }
  }, [uid])

  // Supabase has the Discord provider off until its client ID/secret is saved:
  // say so inside the sheet instead of dropping the user on a JSON error page.
  useEffect(() => {
    let cancelled = false
    void checkDiscordProvider().then((status) => {
      if (!cancelled) setProvider(status)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const signIn = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    const result = await onDiscordSignIn()
    // Success navigates away to Discord; only a failure returns here.
    if (result.error) {
      setBusy(false)
      setError(t('auth.error'))
      setProvider('unconfigured')
      return
    }
    // Navigation is underway; keep the spinner and lock the button.
    window.setTimeout(() => setBusy(false), 5000)
  }

  const unavailable = provider === 'unconfigured'
  const disabled = busy || unavailable

  return (
    <div className="auth-root">
      <div className="auth-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        ref={cardRef}
        className="auth-card auth-card--discord"
        role="dialog"
        aria-modal="true"
        aria-label={t('auth.aria')}
        tabIndex={-1}
      >
        <header className="auth-head">
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('common.close')}>
            <X size={18} strokeWidth={2} />
          </button>
          <span className="auth-brand">Groon</span>
          <span className="auth-head-spacer" aria-hidden="true" />
        </header>

        <h2 className="auth-title">{t('auth.title')}</h2>
        <p className="auth-sub">{t('auth.sub')}</p>

        <div className="auth-discord">
          <button
            type="button"
            className="social-btn social-btn--discord"
            onClick={() => void signIn()}
            disabled={disabled}
            aria-busy={busy}
          >
            {busy ? (
              <Loader2 className="auth-spinner" size={18} strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <DiscordMark />
            )}
            {busy ? t('auth.moving') : t('auth.continue')}
          </button>

          {unavailable ? (
            <p className="auth-note" role="status">
              <AlertCircle size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t('auth.preparing')}</span>
            </p>
          ) : null}

          {error ? (
            <p className="auth-form-error" role="alert">
              <AlertCircle size={15} strokeWidth={2} aria-hidden="true" />
              <span>{error}</span>
            </p>
          ) : null}

          <p className="auth-discord-hint">
            {lang === 'ko' ? (
              <>
                디스코드에서 <b>승인</b>을 누르면 바로 로그인돼요. 닉네임과 프로필 사진은 디스코드 계정 것을 씁니다.
              </>
            ) : (
              <>
                Tap <b>Authorize</b> in Discord and you&apos;re in. Your nickname and profile photo come from Discord.
              </>
            )}
          </p>
        </div>

        <button
          type="button"
          className="auth-guest"
          onClick={() => {
            onNotice(t('auth.browseNotice'))
            onClose()
          }}
        >
          {t('auth.browse')}
        </button>

        <p className="auth-terms">{t('auth.terms')}</p>
      </div>
    </div>
  )
}

function DiscordMark() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M20.317 4.3698a19.7913 19.7913 0 0 0-4.8851-1.5152.0741.0741 0 0 0-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 0 0-.0785-.037 19.7363 19.7363 0 0 0-4.8852 1.515.0699.0699 0 0 0-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 0 0 .0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 0 0 .0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 0 0-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 0 1-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 0 1 .0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 0 1 .0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 0 1-.0066.1276 12.2986 12.2986 0 0 1-1.873.8914.0766.0766 0 0 0-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 0 0 .0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 0 0 .0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 0 0-.0312-.0286ZM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189Zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"
      />
    </svg>
  )
}
