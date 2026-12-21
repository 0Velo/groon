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
  const [platform, setPlatform] = useState<InstallGuidePlatform>(() => initialTab())

  useEffect(() => {
    if (open) setPlatform(initialTab())
  }, [open])

  const guide = INSTALL_GUIDES[platform]

  return (
    <Sheet open={open} title="홈 화면에 추가" layer={66} onClose={onClose}>
      <div className="install-guide" data-install-sheet data-install-platform={platform}>
        <div className="install-guide-motion" data-install-guide-motion>
          <InstallMotionStage />
          <div className="install-guide-motion-copy">
            <b>3단계로 10초면 끝</b>
            <span>공유 탭 → 홈 화면에 추가 → Groon 아이콘 완성</span>
          </div>
        </div>
        <p className="install-guide-intro">
          Groon을 홈 화면에 추가하면 <b>전체화면</b>으로 열리고 <b>푸시 알림</b>도 받을 수 있어요.
        </p>
        <div className="install-tabs" role="tablist" aria-label="기기 선택">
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
        <ol className="install-steps" aria-label={`${guide.label} 홈 화면에 추가 단계`}>
          {guide.steps.map((step) => {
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
        <p className="install-guide-foot">이미 홈 화면에 Groon이 있다면 그 아이콘으로 열어 주세요.</p>
      </div>
    </Sheet>
  )
}
