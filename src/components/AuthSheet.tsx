import { useEffect, useId, useRef, useState } from 'react'
import { AlertCircle, Eye, EyeOff, X } from 'lucide-react'
import {
  EMAIL_RE,
  NICKNAME_MAX,
  NICKNAME_MIN,
  PASSWORD_MIN,
  type AuthError,
  type AuthResult,
  type Session,
} from '../lib/auth'
import { isTopLayer, popLayer, pushLayer } from '../lib/layers'
import { focusFirst, keepFocusInside } from '../lib/focus'
import { Segmented } from './Segmented'
import { Toggle } from './Toggle'

type Mode = 'signin' | 'signup'

interface FieldErrors {
  email?: string
  password?: string
  confirm?: string
  nickname?: string
}

const AUTH_MESSAGE: Record<AuthError, string> = {
  EMAIL_TAKEN: '이미 가입된 이메일이에요. 로그인해 주세요.',
  NICKNAME_TAKEN: '이미 사용 중인 닉네임이에요.',
  NO_ACCOUNT: '가입된 계정이 없습니다. 회원가입으로 만들어 주세요.',
  BAD_PASSWORD: '비밀번호가 맞지 않습니다.',
  INVALID_CREDENTIALS: '이메일 또는 비밀번호가 맞지 않습니다. 처음이면 회원가입해 주세요.',
  CONFIRM_EMAIL: '가입은 됐지만 바로 로그인되지 않았어요. Supabase 대시보드에서 Confirm email을 꺼야 해요.',
  RATE_LIMIT: '시도가 너무 잦아요. 잠시 뒤 다시 해 주세요.',
  NETWORK: '서버에 연결하지 못했어요. 네트워크를 확인해 주세요.',
  STORAGE: '이 브라우저에서 저장이 막혀 있습니다. 시크릿 모드를 끄고 다시 시도해 주세요.',
}

interface AuthSheetProps {
  initialMode?: Mode
  onClose: () => void
  onSignIn: (input: { email: string; password: string; remember: boolean }) => Promise<AuthResult>
  onSignUp: (input: { email: string; password: string; nickname: string; remember: boolean }) => Promise<AuthResult>
  onSignedIn: (session: Session, mode: Mode) => void
  onNotice: (message: string) => void
}

export function AuthSheet({
  initialMode = 'signin',
  onClose,
  onSignIn,
  onSignUp,
  onSignedIn,
  onNotice,
}: AuthSheetProps) {
  const [mode, setMode] = useState<Mode>(initialMode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [nickname, setNickname] = useState('')
  const [remember, setRemember] = useState(true)
  const [reveal, setReveal] = useState(false)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<{ message: string; switchTo?: Mode } | null>(null)
  const [busy, setBusy] = useState(false)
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
      // Signing in unmounts this sheet with its opener: guard before focusing.
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true })
    }
  }, [uid])

  const switchMode = (next: Mode) => {
    setMode(next)
    setErrors({})
    setFormError(null)
    setConfirm('')
  }

  const validate = (): FieldErrors => {
    const next: FieldErrors = {}
    if (!email.trim()) next.email = '이메일을 입력해 주세요.'
    else if (!EMAIL_RE.test(email.trim())) next.email = '이메일 형식이 맞지 않습니다.'
    if (!password) next.password = '비밀번호를 입력해 주세요.'
    else if (mode === 'signup' && password.length < PASSWORD_MIN) next.password = `비밀번호는 ${PASSWORD_MIN}자 이상이어야 합니다.`
    if (mode === 'signup') {
      if (!confirm) next.confirm = '비밀번호를 한 번 더 입력해 주세요.'
      else if (confirm !== password) next.confirm = '비밀번호가 일치하지 않습니다.'
      const nick = nickname.trim()
      if (!nick) next.nickname = '닉네임을 입력해 주세요.'
      else if (nick.length < NICKNAME_MIN || nick.length > NICKNAME_MAX)
        next.nickname = `닉네임은 ${NICKNAME_MIN}~${NICKNAME_MAX}자로 입력해 주세요.`
    }
    return next
  }

  const submit = async (event: React.FormEvent) => {
    if (busy) return
    event.preventDefault()
    const next = validate()
    setErrors(next)
    if (Object.keys(next).length) {
      setFormError(null)
      return
    }

    setBusy(true)
    const result =
      mode === 'signup'
        ? await onSignUp({ email: email.trim(), password, nickname: nickname.trim(), remember: true })
        : await onSignIn({ email: email.trim(), password, remember })
    setBusy(false)

    if (result.error) {
      setFormError({
        message: AUTH_MESSAGE[result.error],
        switchTo:
          result.error === 'NO_ACCOUNT' || result.error === 'INVALID_CREDENTIALS'
            ? 'signup'
            : result.error === 'EMAIL_TAKEN'
              ? 'signin'
              : undefined,
      })
      return
    }
    if (result.session) {
      setFormError(null)
      onSignedIn(result.session, mode)
    }
  }

  const busyLabel = busy ? '처리 중…' : mode === 'signup' ? '가입하고 시작하기' : '로그인'
  const switchLabel = mode === 'signup' ? '로그인' : '회원가입'

  return (
    <div className="auth-root">
      <div className="auth-backdrop" onClick={onClose} aria-hidden="true" />
      <div ref={cardRef} className="auth-card" role="dialog" aria-modal="true" aria-label="로그인 또는 회원가입" tabIndex={-1}>
        <header className="auth-head">
          <button type="button" className="icon-btn" onClick={onClose} aria-label="닫기">
            <X size={18} strokeWidth={2} />
          </button>
          <span className="auth-brand">ChartMate</span>
          <span className="auth-head-spacer" aria-hidden="true" />
        </header>

        <h2 className="auth-title">{mode === 'signin' ? '다시 오셨네요' : '계정을 만들어요'}</h2>
        <p className="auth-sub">
          {mode === 'signin'
            ? '어느 기기에서든 같은 계정으로 이어서 씁니다.'
            : '인증 없이 이메일만 있으면 30초면 끝나요.'}
        </p>

        <div className="auth-seg">
          <Segmented
            label="로그인 또는 회원가입"
            options={[
              { value: 'signin', label: '로그인' },
              { value: 'signup', label: '회원가입' },
            ]}
            value={mode}
            onChange={switchMode}
          />
        </div>

        <form className="auth-form" onSubmit={submit} noValidate>
          <div key={mode} className="auth-pane">
            <div className="auth-fields">
              <label className="auth-field" htmlFor={`${uid}-email`}>
                <span className="auth-label">
                  이메일
                  {errors.email ? (
                    <span className="auth-error" id={`${uid}-email-error`}>
                      {errors.email}
                    </span>
                  ) : null}
                </span>
                <input
                  id={`${uid}-email`}
                  className={errors.email ? 'auth-input is-invalid' : 'auth-input'}
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="you@example.com"
                  value={email}
                  aria-label="이메일"
                  aria-describedby={errors.email ? `${uid}-email-error` : undefined}
                  aria-invalid={errors.email ? true : undefined}
                  onChange={(event) => {
                    setEmail(event.target.value)
                    if (errors.email) setErrors((prev) => ({ ...prev, email: undefined }))
                  }}
                />
              </label>

              <label className="auth-field" htmlFor={`${uid}-password`}>
                <span className="auth-label">
                  비밀번호
                  {errors.password ? (
                    <span className="auth-error" id={`${uid}-password-error`}>
                      {errors.password}
                    </span>
                  ) : null}
                </span>
                <span className="auth-input-wrap">
                  <input
                    id={`${uid}-password`}
                    className={errors.password ? 'auth-input is-invalid' : 'auth-input'}
                    type={reveal ? 'text' : 'password'}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    placeholder={mode === 'signup' ? `${PASSWORD_MIN}자 이상` : '비밀번호'}
                    value={password}
                    aria-label="비밀번호"
                    aria-describedby={errors.password ? `${uid}-password-error` : undefined}
                    aria-invalid={errors.password ? true : undefined}
                    onChange={(event) => {
                      setPassword(event.target.value)
                      if (errors.password) setErrors((prev) => ({ ...prev, password: undefined }))
                    }}
                  />
                  <button
                    type="button"
                    className="auth-eye"
                    aria-label={reveal ? '비밀번호 숨기기' : '비밀번호 보기'}
                    aria-pressed={reveal}
                    onClick={() => setReveal((prev) => !prev)}
                  >
                    {reveal ? <EyeOff size={18} strokeWidth={1.8} /> : <Eye size={18} strokeWidth={1.8} />}
                  </button>
                </span>
              </label>

              {mode === 'signup' ? (
                <>
                  <label className="auth-field" htmlFor={`${uid}-confirm`}>
                    <span className="auth-label">
                      비밀번호 확인
                      {errors.confirm ? (
                        <span className="auth-error" id={`${uid}-confirm-error`}>
                          {errors.confirm}
                        </span>
                      ) : null}
                    </span>
                    <input
                      id={`${uid}-confirm`}
                      className={errors.confirm ? 'auth-input is-invalid' : 'auth-input'}
                      type={reveal ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="비밀번호를 한 번 더"
                      value={confirm}
                      aria-label="비밀번호 확인"
                      aria-describedby={errors.confirm ? `${uid}-confirm-error` : undefined}
                      aria-invalid={errors.confirm ? true : undefined}
                      onChange={(event) => {
                        setConfirm(event.target.value)
                        if (errors.confirm) setErrors((prev) => ({ ...prev, confirm: undefined }))
                      }}
                    />
                  </label>

                  <label className="auth-field" htmlFor={`${uid}-nickname`}>
                    <span className="auth-label">
                      닉네임
                      {errors.nickname ? (
                        <span className="auth-error" id={`${uid}-nickname-error`}>
                          {errors.nickname}
                        </span>
                      ) : (
                        <span className="auth-hint">
                          {NICKNAME_MIN}~{NICKNAME_MAX}자
                        </span>
                      )}
                    </span>
                    <input
                      id={`${uid}-nickname`}
                      className={errors.nickname ? 'auth-input is-invalid' : 'auth-input'}
                      type="text"
                      autoComplete="nickname"
                      maxLength={NICKNAME_MAX}
                      placeholder="차트보는놈"
                      value={nickname}
                      aria-label="닉네임"
                      aria-describedby={errors.nickname ? `${uid}-nickname-error` : undefined}
                      aria-invalid={errors.nickname ? true : undefined}
                      onChange={(event) => {
                        setNickname(event.target.value)
                        if (errors.nickname) setErrors((prev) => ({ ...prev, nickname: undefined }))
                      }}
                    />
                  </label>
                </>
              ) : (
                <div className="auth-remember">
                  <span className="auth-remember-text">
                    <b>로그인 상태 유지</b>
                    <span>이 브라우저에 로그인을 남깁니다</span>
                  </span>
                  <Toggle checked={remember} onChange={setRemember} label="로그인 상태 유지" />
                </div>
              )}

              {formError ? (
                <p className="auth-form-error" role="alert">
                  <AlertCircle size={15} strokeWidth={2} aria-hidden="true" />
                  <span>{formError.message}</span>
                  {formError.switchTo ? (
                    <button type="button" className="auth-error-link" onClick={() => switchMode(formError.switchTo!)}>
                      {formError.switchTo === 'signup' ? '회원가입' : '로그인'}
                    </button>
                  ) : null}
                </p>
              ) : null}

              <button type="submit" className="primary-btn auth-submit" disabled={busy}>
                {busyLabel}
              </button>

              <p className="auth-switch">
                {mode === 'signin' ? '계정이 없으신가요?' : '이미 계정이 있으신가요?'}
                <button type="button" onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}>
                  {switchLabel}
                </button>
              </p>
            </div>
          </div>
        </form>

        <div className="auth-divider">
          <span>또는</span>
        </div>

        <div className="auth-social">
          <button
            type="button"
            className="social-btn social-btn--apple"
            onClick={() => onNotice('Apple 로그인은 아직 연동 전입니다')}
          >
            <AppleMark />
            Apple로 계속하기
          </button>
          <button
            type="button"
            className="social-btn social-btn--google"
            onClick={() => onNotice('Google 로그인은 아직 연동 전입니다')}
          >
            <GoogleMark />
            Google로 계속하기
          </button>
        </div>

        <p className="auth-terms">
          계속하면 차트메이트 이용약관과 개인정보 처리방침에 동의하는 것으로 봅니다.
        </p>
      </div>
    </div>
  )
}

function AppleMark() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M16.72 12.68c-.02-2.03 1.66-3 1.73-3.05-.94-1.38-2.41-1.57-2.93-1.59-1.25-.13-2.44.73-3.07.73-.63 0-1.61-.72-2.65-.7-1.36.02-2.62.79-3.32 2-1.42 2.46-.36 6.1 1.02 8.1.68.98 1.48 2.08 2.53 2.04 1.02-.04 1.4-.66 2.63-.66 1.23 0 1.58.66 2.65.64 1.09-.02 1.78-1 2.45-1.98.77-1.14 1.09-2.24 1.11-2.3-.02-.01-2.13-.82-2.15-3.23ZM14.62 6.36c.56-.68.94-1.62.84-2.56-.81.03-1.79.54-2.37 1.22-.52.6-.97 1.56-.85 2.48.9.07 1.82-.46 2.38-1.14Z"
      />
    </svg>
  )
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <g fill="currentColor">
        <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.56c2.08-1.92 3.28-4.74 3.28-8.1Z" />
        <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.77c-.99.66-2.24 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z" />
        <path d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.43.34-2.09V7.07H2.18A11 11 0 0 0 1 12c0 1.78.42 3.46 1.18 4.93l3.66-2.83Z" />
        <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15A11 11 0 0 0 12 1 11 11 0 0 0 2.18 7.07l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38Z" />
      </g>
    </svg>
  )
}
