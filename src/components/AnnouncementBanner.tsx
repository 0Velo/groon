import { ChevronRight, Megaphone } from 'lucide-react'
import type { Announcement } from '../lib/announcements'
import { useI18n } from '../lib/i18n'

interface AnnouncementBannerProps {
  /** 활성 + show_banner 공지 중 최상단 1건(없으면 아무것도 그리지 않는다). */
  announcement: Announcement | null
  onOpen: () => void
}

/**
 * v0.19.2 — 피드 탭 상단 고정 공지 띠.
 * 운영자가 공지에서 `show_banner` 를 켠 최상단 1건만 보여 주고, 누르면 전체 공지 시트를 연다.
 */
export function AnnouncementBanner({ announcement, onOpen }: AnnouncementBannerProps) {
  const { t } = useI18n()
  if (!announcement) return null
  return (
    <button
      type="button"
      className="announcement-banner"
      data-announcement-banner
      data-announcement-id={announcement.id}
      onClick={onOpen}
      aria-label={t('announce.bannerAria', { title: announcement.title })}
    >
      <span className="announcement-banner-icon" aria-hidden="true">
        <Megaphone size={15} strokeWidth={2.2} />
      </span>
      <span className="announcement-banner-text">
        <span className="announcement-banner-head">
          <span className="announcement-banner-tag">{t('announce.kicker')}</span>
          <b className="announcement-banner-title">{announcement.title}</b>
        </span>
        <span className="announcement-banner-body">{announcement.body}</span>
      </span>
      <ChevronRight size={16} strokeWidth={2.2} className="announcement-banner-chevron" aria-hidden="true" />
    </button>
  )
}
