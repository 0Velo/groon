import { useEffect, useState } from 'react'
import { Check, Download, MoreVertical, Plus, Share } from 'lucide-react'
import { Sheet } from './Sheet'
import { InstallMotionStage } from './InstallMotionStage'
import { cn } from '../lib/format'
import {
  detectInstallPlatform,
  initialGuidePlatform,
  INSTALL_GUIDE_TABS,
  INSTALL_GUIDES,
  type InstallGuidePlatform,
  type InstallIcon,
} from '../lib/installGuide'
import { useI18n } from '../lib/i18n'

const STEP_ICONS: Record<InstallIcon, typeof Share> = {
  share: Share,
  plus: Plus,
  check: Check,
  menu: MoreVertical,
  download: Download,
}

function initialTab(): InstallGuidePlatform {
  try {
    const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
    const touch = typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints || 0
    return initialGuidePlatform(detectInstallPlatform(ua, touch))
  } catch {
    return 'ios'
  }
}

interface InstallGuideSheetProps {
  open: boolean
  onClose: () => void
}

/**
 * `홈 화면에 추가` 2~3단계 미니멀 안내 시트 (v0.10.3).
 * iOS Safari(`공유 버튼 → 홈 화면에 추가`) / Android Chrome(`메뉴 → 앱 설치 / 홈 화면에 추가`).
 */
export function InstallGuideSheet({ open, onClose }: InstallGuideSheetProps) {
  const { t, lang } = useI18n()
  const [platform, setPlatform] = useState<InstallGuidePlatform>(() => initialTab())

  useEffect(() => {
    if (open) setPlatform(initialTab())
  }, [open])

  const guide = INSTALL_GUIDES[platform]
  /* v0.16.7 i18n — 이전 마크업: <Sheet open={open} title="홈 화면에 추가" layer={66} onClose={onClose}> */
  const stepPrefix = platform === 'android' ? 'and' : platform === 'ios' ? 'ios' : 'oth'
  const steps = guide.steps.map((step) => ({
    ...step,
    title: t(`install.${stepPrefix}${step.n}t`),
    detail: t(`install.${stepPrefix}${step.n}d`),
  }))
  const guideLabel = platform === 'ios' ? guide.label : platform === 'android' ? guide.label : t('install.otherLabel')

  return (
    <Sheet open={open} title={t('install.sheetTitle')} layer={66} onClose={onClose}>
      <div className="install-guide" data-install-sheet data-install-platform={platform}>
        <div className="install-guide-motion" data-install-guide-motion>
          <InstallMotionStage />
          <div className="install-guide-motion-copy">
            <b>{t('install.motionTitle')}</b>
            <span>{t('install.motionSub')}</span>
          </div>
        </div>
        <p className="install-guide-intro">
          {lang === 'ko' ? (
            <>
              Groon을 홈 화면에 추가하면 <b>전체화면</b>으로 열리고 <b>푸시 알림</b>도 받을 수 있어요.
            </>
          ) : (
            <>
              {t('install.introPre')}<b>{t('install.introFull')}</b>{t('install.introMid')}<b>{t('install.introPush')}</b>{t('install.introPost')}
            </>
          )}
        </p>
        <div className="install-tabs" role="tablist" aria-label={t('install.deviceAria')}>
          {INSTALL_GUIDE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={platform === tab.id}
              className={cn('install-tab', platform === tab.id && 'is-active')}
              onClick={() => setPlatform(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <ol className="install-steps" aria-label={t('install.stepsAria', { label: guideLabel })}>
          {steps.map((step) => {
            const Icon = STEP_ICONS[step.icon]
            return (
              <li key={step.n} className="install-step" data-install-step={step.n}>
                <span className="install-step-n num" aria-hidden="true">
                  {step.n}
                </span>
                <span className="install-step-icon" aria-hidden="true">
                  <Icon size={17} strokeWidth={2} />
                </span>
                <span className="install-step-text">
                  <b>{step.title}</b>
                  <span>{step.detail}</span>
                </span>
              </li>
            )
          })}
        </ol>
        <p className="install-guide-foot">{t('install.foot')}</p>
      </div>
    </Sheet>
  )
}
