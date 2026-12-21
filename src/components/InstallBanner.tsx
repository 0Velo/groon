import { useEffect, useState } from 'react'
import { ChevronRight, X } from 'lucide-react'
import type { ClientMode } from '../lib/clientMode'
import {
  INSTALL_BANNER_COPY,
  INSTALL_BANNER_LEAD,
  readInstallBannerDismissedAt,
  shouldShowInstallBanner,
  writeInstallBannerDismissedAt,
} from '../lib/installGuide'
import { InstallGuideSheet } from './InstallGuideSheet'

/**
 * 일반 웹사이트(`'web'`) 접속자용 한 줄 설치 유도 배너 (v0.10.3).
 * `'pwa'` 모드에서는 절대 뜨지 않는다. 닫으면 24시간 숨는다.
 */
export function InstallBanner({ mode }: { mode: ClientMode }) {
  const [dismissedAt, setDismissedAt] = useState<number | null>(() => readInstallBannerDismissedAt())
  const [now, setNow] = useState<number>(() => Date.now())
  const [guideOpen, setGuideOpen] = useState(false)

  // 닫은 지 24시간이 지나면 다시 보이게 — 1분마다 시각을 다시 읽는다.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  if (!shouldShowInstallBanner(mode, dismissedAt, now)) return null

  const dismiss = () => {
    const stamp = Date.now()
    writeInstallBannerDismissedAt(stamp)
    setDismissedAt(stamp)
    setNow(stamp)
    setGuideOpen(false)
  }

  return (
    <>
      <div className="install-banner" data-install-banner role="region" aria-label="홈 화면에 추가 안내">
        <button
          type="button"
          className="install-banner-main"
          onClick={() => setGuideOpen(true)}
          aria-label="홈 화면에 추가하는 방법 보기"
        >
          <span className="install-banner-lead">{INSTALL_BANNER_LEAD}</span>
          <span className="install-banner-sep" aria-hidden="true">
            ·
          </span>
          <span className="install-banner-copy">{INSTALL_BANNER_COPY}</span>
          <ChevronRight className="install-banner-chev" size={13} strokeWidth={2.3} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="install-banner-close"
          onClick={dismiss}
          aria-label="설치 안내 24시간 숨기기"
        >
          <X size={14} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
      <InstallGuideSheet open={guideOpen} onClose={() => setGuideOpen(false)} />
    </>
  )
}
