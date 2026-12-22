import { useEffect, useState } from 'react'
import { Download, Smartphone } from 'lucide-react'
import { Sheet } from './Sheet'
import {
  detectInstallPlatform,
  initialGuidePlatform,
  type InstallGuidePlatform,
} from '../lib/installGuide'
import {
  promptDeferredInstall,
  PWA_BONUS_EVENT_COPY,
  PWA_BONUS_REWARD_HEADLINE,
  PWA_BONUS_SHEET_NOTE,
  PWA_BONUS_SHEET_TITLE,
  subscribeInstallPrompt,
} from '../lib/pwaBonus'

function initialPlatform(): InstallGuidePlatform {
  try {
    const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
    const touch = typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints || 0
    return initialGuidePlatform(detectInstallPlatform(ua, touch))
  } catch {
    return 'ios'
  }
}

interface PwaBonusSheetProps {
  open: boolean
  onClose: () => void
}

/**
 * Groon v0.16.5 — 홈 화면에 추가하고 5,000P 받기 안내 시트.
 *  · iOS: 공유 → 홈 화면에 추가 (2줄)
 *  · Android: beforeinstallprompt 가 있으면 [앱 설치] 버튼, 없으면 Chrome 메뉴 안내 (2줄)
 */
export function PwaBonusSheet({ open, onClose }: PwaBonusSheetProps) {
  const [platform, setPlatform] = useState<InstallGuidePlatform>(() => initialPlatform())
  const [canPrompt, setCanPrompt] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [installed, setInstalled] = useState(false)

  useEffect(() => {
    if (open) {
      setPlatform(initialPlatform())
      setInstalled(false)
    }
  }, [open])

  useEffect(() => subscribeInstallPrompt(setCanPrompt), [])

  const installNow = async () => {
    if (installing) return
    setInstalling(true)
    const outcome = await promptDeferredInstall()
    setInstalling(false)
    if (outcome === 'accepted') setInstalled(true)
  }

  const steps =
    platform === 'android'
      ? ['Chrome 오른쪽 위 ⋮ 메뉴', '앱 설치 또는 홈 화면에 추가']
      : ['Safari 아래 공유 버튼', '홈 화면에 추가 → 추가']

  return (
    <Sheet open={open} title={PWA_BONUS_SHEET_TITLE} layer={66} onClose={onClose}>
      <div className="pwa-bonus-sheet" data-pwa-bonus-sheet data-pwa-bonus-platform={platform}>
        <div className="pwa-bonus-reward">
          <span className="pwa-bonus-reward-icon" aria-hidden="true">
            <Smartphone size={18} strokeWidth={2} />
          </span>
          <span className="pwa-bonus-reward-text">
            <b>{PWA_BONUS_REWARD_HEADLINE}</b>
            <span>{PWA_BONUS_EVENT_COPY}</span>
          </span>
        </div>

        {platform === 'android' && canPrompt ? (
          <button
            type="button"
            className="pwa-bonus-install-btn"
            data-pwa-bonus-install
            onClick={() => void installNow()}
            disabled={installing}
          >
            <Download size={15} strokeWidth={2.2} aria-hidden="true" />
            {installing ? '설치 창 여는 중…' : '앱 설치하고 받기'}
          </button>
        ) : null}

        <ol className="pwa-bonus-steps" aria-label="홈 화면에 추가 방법">
          {steps.map((text, index) => (
            <li key={text} className="pwa-bonus-step">
              <span className="pwa-bonus-step-n num" aria-hidden="true">
                {index + 1}
              </span>
              <span>{text}</span>
            </li>
          ))}
        </ol>

        <p className="pwa-bonus-note" data-pwa-bonus-note>
          {installed ? `설치가 끝났어요. ${PWA_BONUS_SHEET_NOTE}` : PWA_BONUS_SHEET_NOTE}
        </p>
      </div>
    </Sheet>
  )
}
