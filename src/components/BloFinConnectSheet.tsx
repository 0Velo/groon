import { useEffect, useState } from 'react'
import {
  ArrowDown,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  User,
  Zap,
} from 'lucide-react'
import { Sheet } from './Sheet'
import { cn } from '../lib/format'
import { pushToast } from '../lib/toast'
import { useMediaQuery } from '../hooks/useUi'
import { BLOFIN_READ_ONLY_NOTICE } from '../lib/exchanges/blofin'
import {
  BLOFIN_GUIDE_INTERVAL_MS,
  BLOFIN_GUIDE_STEPS,
  guideAutoEnabled,
  guideCollapsedByDefault,
  nextGuideStep,
  normalizeGuideStep,
} from '../lib/exchanges/blofinGuide'
import {
  CONNECTION_STATUS_LABEL,
  connectionErrorMessage,
  connectionStateOf,
  disconnectBloFinConnection,
  lastSyncLabelOf,
  loadExchangeConnections,
  maskApiKey,
  saveBloFinConnection,
  validateBloFinCredentials,
  type ExchangeConnection,
} from '../lib/exchanges/blofinConnection'
import {
  BLOFIN_OAUTH_BUTTON_LABEL,
  BLOFIN_OAUTH_PENDING_MESSAGE,
  bloFinOAuthErrorMessage,
  bloFinOAuthNote,
  isBloFinOAuthConfigured,
  startBloFinOAuth,
} from '../lib/exchanges/blofinOAuth'
import { BLOFIN_REFERRAL_CODE, BLOFIN_REFERRAL_URL } from '../lib/exchanges/blofinReferral'

interface BloFinConnectSheetProps {
  open: boolean
  onClose: () => void
  authed: boolean
  onRequireLogin?: () => void
  onConnectionChange?: (connection: ExchangeConnection | null) => void
  /** 다른 시트(타점 작성 등) 위에 열 때 더 높은 층. */
  layer?: number
}

/**
 * BloFin API 발급 3단계 모션 가이드 (v0.10.2).
 * 순수 HTML/CSS/SVG — 외부 영상·GIF 없이 2.8초 간격 자동 순환, 1·2·3 칩으로 직접 전환.
 * 모션 줄이기(prefers-reduced-motion)에서는 자동 순환을 끄고 정지 화면으로 보여 준다.
 */
function BloFinApiGuide() {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [step, setStep] = useState(1)
  const [manual, setManual] = useState(false)
  const auto = guideAutoEnabled(reduced) && !manual

  useEffect(() => {
    if (!auto) return
    const timer = window.setTimeout(() => setStep((value) => nextGuideStep(value)), BLOFIN_GUIDE_INTERVAL_MS)
    return () => window.clearTimeout(timer)
  }, [auto, step])

  const pick = (value: number) => {
    setStep(normalizeGuideStep(value))
    setManual(true)
  }

  return (
    <section
      id="bfg-guide"
      className={cn('bfg', manual && 'is-manual', reduced && 'is-reduced')}
      data-bf-guide
      data-bf-guide-step={step}
      data-bf-guide-mode={manual ? 'manual' : reduced ? 'reduced' : 'auto'}
      aria-label="블로핀 API 발급 방법 3단계"
    >
      <header className="bfg-head">
        <span className="bfg-label">API 발급 가이드</span>
        <div className="bfg-chips" role="tablist" aria-label="발급 단계 선택">
          {BLOFIN_GUIDE_STEPS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={step === item.id}
              aria-controls={`bfg-panel-${item.id}`}
              className={cn('bfg-chip', step === item.id && 'is-active')}
              data-bf-guide-chip={item.id}
              onClick={() => pick(item.id)}
            >
              {item.id}
            </button>
          ))}
        </div>
      </header>
      <div className="bfg-bar" aria-hidden="true">
        <span key={`${step}-${manual}-${reduced}`} className="bfg-progress" />
      </div>

      <div className="bfg-stage">
        {BLOFIN_GUIDE_STEPS.map((item) => (
          <div
            key={item.id}
            id={`bfg-panel-${item.id}`}
            role="tabpanel"
            aria-hidden={step !== item.id}
            className={cn('bfg-scene', `is-s${item.id}`, step === item.id && 'is-active')}
            data-bfg-scene={item.id}
          >
            {item.id === 1 ? (
              <div className="bfg-art bfg-art--open" aria-hidden="true">
                <div className="bfg-win">
                  <div className="bfg-crumb">
                    <span className="bfg-ava">
                      <User size={13} strokeWidth={2.2} />
                    </span>
                    <span>API</span>
                    <ChevronRight className="bfg-sep" size={12} strokeWidth={2.4} />
                    <span className="is-on">Create an API Key</span>
                  </div>
                  <div className="bfg-row bfg-row--usage">
                    <span className="bfg-radio" />
                    <span className="bfg-row-t">Tax Report API</span>
                  </div>
                  <div className="bfg-row bfg-row--name bfg-row--new">
                    <span className="bfg-row-sub">API Key Name</span>
                    <span className="bfg-row-val">groon_read</span>
                    <ChevronRight className="bfg-row-go" size={13} strokeWidth={2.2} />
                    <span className="bfg-tap" />
                  </div>
                </div>
              </div>
            ) : null}

            {item.id === 2 ? (
              <div className="bfg-art bfg-art--readonly" aria-hidden="true">
                <div className="bfg-win bfg-perms">
                  <div className="bfg-sec">Permissions</div>
                  <div className="bfg-perm">
                    <span className="bfg-perm-l">
                      <ShieldCheck size={13} strokeWidth={2.2} />
                      Read
                    </span>
                    <span className="bfg-sw is-on" data-bfg-toggle="readonly">
                      <i className="bfg-knob">
                        <Check size={9} strokeWidth={3.2} />
                      </i>
                    </span>
                  </div>
                  <div className="bfg-perm is-locked" data-bfg-toggle="locked">
                    <span className="bfg-perm-l">
                      <Lock size={12} strokeWidth={2.2} />
                      Trade · Transfer
                    </span>
                    <span className="bfg-sw">
                      <i className="bfg-knob" />
                    </span>
                  </div>
                  <div className="bfg-pass" data-bfg-pass>
                    <span className="bfg-pass-l">Passphrase</span>
                    <span className="bfg-pass-input">
                      <span className="bfg-pass-dots">••••••••</span>
                      <i className="bfg-caret" />
                    </span>
                  </div>
                </div>
              </div>
            ) : null}

            {item.id === 3 ? (
              <div className="bfg-art bfg-art--paste" aria-hidden="true">
                <div className="bfg-win bfg-keys">
                  {(
                    [
                      ['api', 'API Key', 'bfg-key-v--long'],
                      ['secret', 'Secret Key', 'bfg-key-v--mid'],
                      ['pass', 'Passphrase', 'bfg-key-v--short'],
                    ] as const
                  ).map(([key, label, widthClass]) => (
                    <div key={key} className="bfg-key" data-bfg-key={key}>
                      <span className="bfg-key-l">{label}</span>
                      <span className={`bfg-key-v ${widthClass}`} />
                      <span className="bfg-key-ic">
                        <Copy className="bfg-copy" size={12} strokeWidth={2} />
                        <Check className="bfg-copied" size={12} strokeWidth={2.8} />
                      </span>
                    </div>
                  ))}
                </div>
                <div className="bfg-drop">
                  <ArrowDown size={12} strokeWidth={2.4} />
                </div>
                <div className="bfg-slots">
                  <span className="bfg-slot" data-bfg-slot="api">
                    <i />
                  </span>
                  <span className="bfg-slot" data-bfg-slot="secret">
                    <i />
                  </span>
                  <span className="bfg-slot" data-bfg-slot="pass">
                    <i />
                  </span>
                </div>
              </div>
            ) : null}

            <p className="bfg-cap">
              <b>{item.title}</b>
              <span>{item.caption}</span>
            </p>
          </div>
        ))}
      </div>
    </section>
  )
}

/**
 * BloFin Read-Only API 연동 바텀시트 (v0.10.2).
 * 상태: 미연동 / 연동됨 / 해제. 키는 bloFin-sync Edge Function 이 블로핀에서 검증한 뒤
 * AES-256-GCM 으로 암호화해 서버 전용 테이블에만 보관하고, 화면·응답엔 마스킹 라벨만 남긴다.
 * 실제 잔고·열린 포지션은 지갑 탭에서 bloFin-sync 로 읽는다 — 가짜 실체결은 만들지 않는다.
 */
export function BloFinConnectSheet({
  open,
  onClose,
  authed,
  onRequireLogin,
  onConnectionChange,
  layer = 80,
}: BloFinConnectSheetProps) {
  const [connection, setConnection] = useState<ExchangeConnection | null>(null)
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState(true)
  const [apiKey, setApiKey] = useState('')
  const [secretKey, setSecretKey] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [reveal, setReveal] = useState(false)
  const [busy, setBusy] = useState<'save' | 'disconnect' | 'oauth' | null>(null)
  const [error, setError] = useState<string | null>(null)
  // v0.12.0 — OAuth 브로커 승인 전에는 버튼을 비활성으로 두고 안내만 보여 준다.
  const oauthReady = isBloFinOAuthConfigured()
  // 연동됨 상태에서는 가이드를 접어 두고 `발급 방법 보기` 토글로 연다 (v0.10.2).
  const [guideOpen, setGuideOpen] = useState(true)

  useEffect(() => {
    if (!open) {
      setError(null)
      setApiKey('')
      setSecretKey('')
      setPassphrase('')
      setReveal(false)
      setGuideOpen(true)
      return
    }
    let alive = true
    setError(null)
    if (!authed) {
      setConnection(null)
      setEditing(true)
      setGuideOpen(true)
      return
    }
    setLoading(true)
    void loadExchangeConnections().then((list) => {
      if (!alive) return
      const found = list.find((item) => item.exchange === 'blofin') ?? null
      setConnection(found)
      // 연결됨·해제됨은 상태 카드로 보여 주고, 처음(미연동)만 바로 입력 폼을 연다.
      setEditing(!found)
      setGuideOpen(!guideCollapsedByDefault(connectionStateOf(found), !found))
      setLoading(false)
    })
    return () => {
      alive = false
    }
  }, [open, authed])

  const state = connectionStateOf(connection)
  const statusLabel = loading ? '확인 중' : connection ? CONNECTION_STATUS_LABEL[state] : CONNECTION_STATUS_LABEL.unlinked
  const check = validateBloFinCredentials({ apiKey, secretKey, passphrase })
  const canSave = authed && check.ok && busy === null && !loading
  const connectedCard = Boolean(connection && state === 'connected' && !editing)
  const guideVisible = editing || (connectedCard && guideOpen)

  const handleOAuth = async () => {
    if (busy) return
    if (!authed) {
      setError('디스코드 로그인 후 블로핀 1클릭 연결을 할 수 있어요')
      onRequireLogin?.()
      return
    }
    if (!oauthReady) {
      setError(BLOFIN_OAUTH_PENDING_MESSAGE)
      return
    }
    setBusy('oauth')
    setError(null)
    const result = await startBloFinOAuth({ mode: 'login' })
    setBusy(null)
    if (result.error || !result.url) {
      setError(bloFinOAuthErrorMessage(result.error ?? 'NETWORK'))
      return
    }
    // BloFin OAuth 승인 페이지로 이동 — 돌아온 code·state 는 App 이 blofin-oauth 콜백으로 마무리한다.
    window.location.assign(result.url)
  }

  const handleSave = async () => {
    if (busy) return
    if (!authed) {
      setError('디스코드 로그인 후 연동할 수 있어요')
      onRequireLogin?.()
      return
    }
    const verdict = validateBloFinCredentials({ apiKey, secretKey, passphrase })
    if (!verdict.ok) {
      setError(verdict.error)
      return
    }
    setBusy('save')
    setError(null)
    const result = await saveBloFinConnection({ apiKey, secretKey, passphrase })
    setBusy(null)
    if (result.error) {
      setError(connectionErrorMessage(result.error))
      return
    }
    const saved: ExchangeConnection = result.connection ?? {
      exchange: 'blofin',
      status: 'connected',
      keyLabel: maskApiKey(apiKey),
      lastSyncAt: null,
      lastSyncStatus: 'pending',
      updatedAt: Date.now(),
    }
    setConnection(saved)
    setEditing(false)
    setGuideOpen(false)
    setApiKey('')
    setSecretKey('')
    setPassphrase('')
    setReveal(false)
    onConnectionChange?.(saved)
    pushToast('BloFin 연동 정보를 저장했어요', 'success')
  }

  const handleDisconnect = async () => {
    if (busy) return
    setBusy('disconnect')
    setError(null)
    const result = await disconnectBloFinConnection()
    setBusy(null)
    if (result.error) {
      setError(connectionErrorMessage(result.error))
      return
    }
    const next: ExchangeConnection = result.connection ?? {
      exchange: 'blofin',
      status: 'disconnected',
      keyLabel: null,
      lastSyncAt: null,
      lastSyncStatus: null,
      updatedAt: Date.now(),
    }
    setConnection(next)
    setEditing(false)
    setGuideOpen(false)
    onConnectionChange?.(next)
    pushToast('BloFin 연동을 해제했어요', 'info')
  }

  return (
    <Sheet open={open} title="블로핀 API 연동" onClose={onClose} layer={layer} bodyClassName="bf-body">
      <div className="bf-sheet" data-bf-sectional={state}>
        {/* v0.12.0 — BloFin OAuth 브로커 1클릭 연결 슬롯 (승인 전 비활성 · 대기 안내) */}
        <div className="bf-oauth" data-bf-oauth data-bf-oauth-state={oauthReady ? 'ready' : 'pending'}>
          <button
            type="button"
            className="bf-oauth-btn"
            data-bf-oauth-btn
            disabled={!oauthReady || busy !== null || loading}
            aria-disabled={!oauthReady || busy !== null || loading}
            onClick={() => void handleOAuth()}
          >
            <Zap size={14} strokeWidth={2.4} aria-hidden="true" />
            {busy === 'oauth' ? '이동 중…' : BLOFIN_OAUTH_BUTTON_LABEL}
          </button>
          <p className="bf-oauth-note" data-bf-oauth-note>
            {bloFinOAuthNote(oauthReady)}
          </p>
        </div>

        <div className="bf-hero" data-status={state}>
          <div className="bf-brand">
            <span className="bf-mark" aria-hidden="true">
              B
            </span>
            <div className="bf-brand-text">
              <b>BloFin Futures</b>
              <span>Read-Only API</span>
            </div>
            <span className={cn('bf-chip', `is-${state}`)} data-bf-status>
              {statusLabel}
            </span>
          </div>
          <p className="bf-readonly">
            <ShieldCheck size={14} strokeWidth={2.2} aria-hidden="true" />
            {BLOFIN_READ_ONLY_NOTICE}
          </p>
        </div>

        {connectedCard ? (
          <button
            type="button"
            className="bf-guide-toggle"
            data-bf-guide-toggle
            aria-expanded={guideOpen}
            aria-controls="bfg-guide"
            onClick={() => setGuideOpen((value) => !value)}
          >
            <span>{guideOpen ? '발급 방법 접기' : '발급 방법 보기'}</span>
            <ChevronDown className={cn('bf-guide-chev', guideOpen && 'is-open')} size={15} strokeWidth={2.2} aria-hidden="true" />
          </button>
        ) : null}

        {guideVisible ? <BloFinApiGuide /> : null}

        {connection && state === 'connected' && !editing ? (
          <div className="bf-card bf-connected">
            <div className="bf-kv">
              <span>API Key</span>
              <b className="num" data-bf-key-label>
                {connection.keyLabel ?? '••••••••'}
              </b>
            </div>
            <div className="bf-kv">
              <span>권한</span>
              <b>{connection.authType === 'oauth' ? '읽기 전용 (READ) · 1클릭 OAuth' : '읽기 전용 (READ)'}</b>
            </div>
            <div className="bf-kv">
              <span>마지막 동기화</span>
              <b data-bf-sync>{lastSyncLabelOf(connection)}</b>
            </div>
            <p className="bf-sync-note">잔고와 열린 포지션이 지갑 탭에 바로 반영돼요.</p>
            <div className="bf-actions">
              <button
                type="button"
                className="bf-btn bf-btn--ghost"
                onClick={() => {
                  setError(null)
                  setEditing(true)
                }}
                disabled={busy !== null}
              >
                연동 정보 변경
              </button>
              <button
                type="button"
                className="bf-btn bf-btn--danger"
                onClick={() => void handleDisconnect()}
                disabled={busy !== null}
              >
                {busy === 'disconnect' ? '해제 중…' : '연동 해제'}
              </button>
            </div>
          </div>
        ) : null}

        {state === 'disconnected' && !editing ? (
          <div className="bf-card bf-disconnected">
            <b>연동이 해제됐어요</b>
            <span>저장된 키 라벨은 지워졌고, 다시 연동하면 새로 시작합니다.</span>
            <div className="bf-sync-row">
              <span>마지막 동기화</span>
              <b data-bf-sync>{lastSyncLabelOf(connection)}</b>
            </div>
            <div className="bf-actions">
              <button
                type="button"
                className="bf-btn bf-btn--ink"
                onClick={() => {
                  setError(null)
                  setEditing(true)
                }}
              >
                다시 연동
              </button>
            </div>
          </div>
        ) : null}

        {editing ? (
          <div className="bf-form">
            <div className="bf-state-row">
              <span className="bf-state-label">연동 상태</span>
              <span className={cn('bf-chip', `is-${state}`)} data-bf-status>
                {statusLabel}
              </span>
            </div>

            {/* v0.19.0 — BloFin 추천코드 Anbdht · 가입 링크 단일 상수 */}
            <div className="bf-ref" data-bf-referral>
              <div className="bf-ref-info">
                <span>추천코드</span>
                <b className="num" data-bf-referral-code>
                  {BLOFIN_REFERRAL_CODE}
                </b>
              </div>
              <a className="bf-ref-link" data-bf-referral-link href={BLOFIN_REFERRAL_URL} target="_blank" rel="noopener noreferrer">
                BloFin 가입하기
                <ChevronRight size={13} strokeWidth={2.4} aria-hidden="true" />
              </a>
            </div>

            <label className="bf-field" htmlFor="bf-api-key">
              <span>API Key</span>
              <input
                id="bf-api-key"
                className="bf-input"
                value={apiKey}
                onChange={(event) => {
                  setApiKey(event.target.value)
                  setError(null)
                }}
                placeholder="BloFin에서 발급한 API Key"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
              />
            </label>

            <label className="bf-field" htmlFor="bf-secret-key">
              <span>Secret Key</span>
              <input
                id="bf-secret-key"
                className="bf-input"
                type={reveal ? 'text' : 'password'}
                value={secretKey}
                onChange={(event) => {
                  setSecretKey(event.target.value)
                  setError(null)
                }}
                placeholder="Secret Key"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
              />
            </label>

            <label className="bf-field" htmlFor="bf-passphrase">
              <div className="bf-field-head">
                <span>Passphrase</span>
                <button
                  type="button"
                  className="bf-reveal"
                  onClick={() => setReveal((value) => !value)}
                  aria-label={reveal ? '키 숨기기' : '키 보기'}
                >
                  {reveal ? <EyeOff size={13} strokeWidth={2} aria-hidden="true" /> : <Eye size={13} strokeWidth={2} aria-hidden="true" />}
                  {reveal ? '숨기기' : '보기'}
                </button>
              </div>
              <input
                id="bf-passphrase"
                className="bf-input"
                type={reveal ? 'text' : 'password'}
                value={passphrase}
                onChange={(event) => {
                  setPassphrase(event.target.value)
                  setError(null)
                }}
                placeholder="API 키 생성 시 입력한 Passphrase"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
              />
            </label>

            <p className="bf-hint">
              BloFin API 관리에서 <b>READ</b> 권한만 체크해 발급하세요. 거래·출금 권한은 넣지 마세요. 키는 서버에 암호화해
              저장하고, 화면에는 마스킹 라벨만 남습니다.
            </p>

            {!authed ? <p className="bf-login-note">디스코드 로그인 후 연동할 수 있어요.</p> : null}
            {error ? (
              <p className="bf-error" role="alert">
                {error}
              </p>
            ) : null}

            <div className="bf-actions">
              {connection && state === 'connected' ? (
                <button type="button" className="bf-btn bf-btn--ghost" onClick={() => setEditing(false)} disabled={busy !== null}>
                  취소
                </button>
              ) : null}
              <button
                type="button"
                className="bf-btn bf-btn--ink"
                onClick={() => void handleSave()}
                disabled={!canSave}
              >
                {busy === 'save' ? '저장 중…' : !authed ? '로그인 후 연동' : state === 'connected' ? '연동 정보 저장' : '연동 저장'}
              </button>
            </div>
            {!connection ? (
              <div className="bf-sync-row">
                <span>마지막 동기화</span>
                <b data-bf-sync>{lastSyncLabelOf(connection)}</b>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </Sheet>
  )
}
