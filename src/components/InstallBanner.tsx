import { useEffect, useState } from 'react'
import { ChevronRight, X } from 'lucide-react'
import type { ClientMode } from '../lib/clientMode'
import {
  readInstallBannerDismissedAt,
  shouldShowInstallBanner,
  writeInstallBannerDismissedAt,
} from '../lib/installGuide'
import { InstallGuideSheet } from './InstallGuideSheet'
import { InstallMotionStage } from './InstallMotionStage'
import { useI18n } from '../lib/i18n'
/* v0.16.7 i18n — 이전 리터럴: INSTALL_BANNER_LEAD · INSTALL_BANNER_COPY · 24시간 숨기기 */

/**
 * 일반 웹사이트(`'web'`) 접속자용 컴팩트 모션 설치 유도 배너 (v0.10.3 → v0.10.4 모션).
 *   · 3단계 자동 루프 모션(공유 탭 → 홈 화면에 추가 → Groon 아이콘 완성 · 약 2.4초 간격)
 *   · `'pwa'` 모드에서는 절대 뜨지 않는다. 닫으면 24시간 숨는다.
 */
export function InstallBanner({ mode }: { mode: ClientMode }) {
  const { t } = useI18n()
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
      <div
        className="install-banner install-banner--motion"
        data-install-banner
        data-install-motion-banner
        role="region"
        aria-label={t('install.bannerAria')}
      >
        <button
          type="button"
          className="install-banner-main"
          onClick={() => setGuideOpen(true)}
          aria-label={t('install.viewAria')}
        >
          <InstallMotionStage compact />
          <span className="ibm-copy">
            <span className="ibm-lead">{t('install.lead')}</span>
            <span className="ibm-sub">{t('install.copy')}</span>
          </span>
          <ChevronRight className="install-banner-chev" size={15} strokeWidth={2.4} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="install-banner-close"
          onClick={dismiss}
          aria-label={t('install.dismissAria')}
        >
          <X size={14} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
      <InstallGuideSheet open={guideOpen} onClose={() => setGuideOpen(false)} />
    </>
  )
}
