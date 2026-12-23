interface LoadBannerProps {
  show: boolean
  onRetry?: () => void
  retrying?: boolean
}

import { useI18n } from '../lib/i18n'

/**
 * 연결이 흔들릴 때 빈 화면·무한 로딩 대신 띄우는 한 줄 안내(v0.6.7).
 * 무채색 한 줄 + 다시 시도 — 사용자를 놀라게 하지 않고 상태만 알린다.
 */
export function LoadBanner({ show, onRetry, retrying = false }: LoadBannerProps) {
  const { t } = useI18n()
  if (!show) return null
  return (
    <div className="load-banner" role="status" aria-live="polite">
      <span className="load-banner-text">{t('load.unstable')}</span>
      {onRetry ? (
        <>
          <span className="load-banner-sep" aria-hidden="true">
            ·
          </span>
          <button type="button" className="load-banner-retry" onClick={onRetry} disabled={retrying}>
            {retrying ? t('load.retrying') : t('load.retry')}
          </button>
        </>
      ) : null}
    </div>
  )
}
