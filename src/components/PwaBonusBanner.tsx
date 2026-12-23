import { useEffect, useState } from 'react'
import { ChevronRight, Gift, X } from 'lucide-react'
import type { ClientMode } from '../lib/clientMode'
import {
  fetchPwaBonusClaimed,
  pwaBonusBannerText,
  readPwaBonusClaimed,
  readPwaBonusDismissedAt,
  shouldShowPwaBonusBanner,
  writePwaBonusClaimed,
  writePwaBonusDismissedAt,
} from '../lib/pwaBonus'
import { useI18n } from '../lib/i18n'
import { PwaBonusSheet } from './PwaBonusSheet'

interface PwaBonusBannerProps {
  mode: ClientMode
  authed: boolean
  discordId?: string | null
}

/**
 * Groon v0.16.5 — 일반 브라우저('web')로 접속한 로그인 유저용 1줄 웹앱 추가 보상 배너.
 *  · 탭하면 OS별 1~2줄 안내 시트(PwaBonusSheet)가 열린다.
 *  · 닫으면 24시간 숨는다. 서버에 이미 지급 기록이 있으면 보여 주지 않는다.
 *  · 웹앱('pwa') 모드에서는 절대 뜨지 않는다.
 */
export function PwaBonusBanner({ mode, authed, discordId = null }: PwaBonusBannerProps) {
  const { t, lang } = useI18n()
  const [dismissedAt, setDismissedAt] = useState<number | null>(() => readPwaBonusDismissedAt())
  const [localClaimed, setLocalClaimed] = useState<boolean>(() => readPwaBonusClaimed(discordId))
  const [serverClaimed, setServerClaimed] = useState(false)
  const [now, setNow] = useState<number>(() => Date.now())
  const [guideOpen, setGuideOpen] = useState(false)

  useEffect(() => {
    setLocalClaimed(readPwaBonusClaimed(discordId))
  }, [discordId])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!authed || mode !== 'web' || localClaimed || serverClaimed) return
    let alive = true
    void fetchPwaBonusClaimed().then((claimed) => {
      if (!alive || !claimed) return
      setServerClaimed(true)
      if (discordId) {
        writePwaBonusClaimed(discordId)
        setLocalClaimed(true)
      }
    })
    return () => {
      alive = false
    }
  }, [authed, mode, localClaimed, serverClaimed, discordId])

  if (!shouldShowPwaBonusBanner(mode, authed, dismissedAt, localClaimed || serverClaimed, now)) return null

  const dismiss = () => {
    const stamp = Date.now()
    writePwaBonusDismissedAt(stamp)
    setDismissedAt(stamp)
    setNow(stamp)
    setGuideOpen(false)
  }

  const bannerText = pwaBonusBannerText(lang)

  /* v0.16.7 i18n — 한국어 원문은 사전(pwa.bannerText)에 그대로 보존. 이전 리터럴: {PWA_BONUS_BANNER_TEXT} */
  return (
    <>
      <div className="pwa-bonus-banner" data-pwa-bonus-banner role="region" aria-label={t('pwa.bannerAria')}>
        <button
          type="button"
          className="pwa-bonus-main"
          onClick={() => setGuideOpen(true)}
          aria-label={t('pwa.bannerViewAria', { text: bannerText })}
        >
          <Gift className="pwa-bonus-icon" size={13} strokeWidth={2.2} aria-hidden="true" />
          <span className="pwa-bonus-copy">{bannerText}</span>
          <ChevronRight className="pwa-bonus-chev" size={13} strokeWidth={2.4} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="pwa-bonus-close"
          onClick={dismiss}
          aria-label={t('pwa.dismissAria')}
        >
          <X size={13} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
      <PwaBonusSheet open={guideOpen} onClose={() => setGuideOpen(false)} />
    </>
  )
}
