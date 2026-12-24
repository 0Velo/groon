import { useEffect, useState } from 'react'
import { Sheet } from './Sheet'
import { PwaBonusSheet } from './PwaBonusSheet'
import { InstallGuideSheet } from './InstallGuideSheet'
import type { ClientMode } from '../lib/clientMode'
import { ALPHAX_CODE } from '../lib/alphax'
import { useI18n } from '../lib/i18n'

interface EventsSheetProps {
  open: boolean
  onClose: () => void
  /** 지금 이 창이 웹앱(PWA)인지 일반 웹인지 — 카드별 버튼/상태가 달라진다. */
  clientMode: ClientMode
  authed: boolean
  /** `지갑 확인` · `지갑에서 인증` — 시트를 닫고 지갑 탭으로. */
  onGoWallet: () => void
  /** `바로 해보기` — 시트를 닫고 예측 탭으로. */
  onGoPredict: () => void
}

type GuideKind = 'pwa' | 'install' | null

interface EventCardProps {
  id: string
  image: string
  alt: string
  badge: string
  title: string
  description: string
  cta: string
  onAction: () => void
}

function EventCard({ id, image, alt, badge, title, description, cta, onAction }: EventCardProps) {
  return (
    <article className="event-card" data-event-card={id}>
      <div className="event-card-media">
        <img src={image} alt={alt} width={1200} height={675} draggable={false} />
      </div>
      <div className="event-card-body">
        <span className="event-card-badge">{badge}</span>
        <h3 className="event-card-title">{title}</h3>
        <p className="event-card-desc">{description}</p>
        <button type="button" className="event-card-cta" data-event-card-cta={id} onClick={onAction}>
          {cta}
        </button>
      </div>
    </article>
  )
}

/**
 * Groon v0.18.2 — 진행 중인 이벤트 4종 시트 (흑백 고밀도 모노톤).
 *   ① 총 0.5 SOL 랜덤 드랍 — 웹앱 추가 + 활동 유저 대상
 *   ② 웹앱 추가 5,000P 즉시 지급 — 홈 화면 추가 후 첫 실행 1회 자동 지급
 *   ③ AlphaX UID 인증 안내 — 추천코드 A97KvA (리워드 비율 문구 없음)
 *   ④ 5분 예측 & 무료 1만불 데모 — 리스크 0원 모의 연습장
 * 설정 › 진행 중인 이벤트 · 피드 헤더 Gift 아이콘 · 첫 진입 모달 CTA 에서 열린다.
 */
export function EventsSheet({ open, onClose, clientMode, authed, onGoWallet, onGoPredict }: EventsSheetProps) {
  const { t } = useI18n()
  const [guide, setGuide] = useState<GuideKind>(null)
  const isPwa = clientMode === 'pwa'

  // 시트를 닫으면 그 안에서 열어 둔 설치 안내도 함께 닫는다.
  useEffect(() => {
    if (!open) setGuide(null)
  }, [open])

  const goWallet = () => {
    onClose()
    onGoWallet()
  }

  const goPredict = () => {
    onClose()
    onGoPredict()
  }

  const ongoing = t('events.badgeOngoing')

  let dropCta: string
  let onDrop: () => void
  if (isPwa) {
    dropCta = t('events.drop.ctaPwa')
    onDrop = goWallet
  } else {
    dropCta = t('events.drop.ctaWeb')
    onDrop = () => setGuide(authed ? 'pwa' : 'install')
  }

  return (
    <>
      <Sheet open={open} title={t('events.sheetTitle')} layer={60} onClose={onClose}>
        <div className="events-sheet" data-events-sheet>
          <p className="events-sheet-desc">{t('events.sheetDesc')}</p>
          <div className="events-list">
            <EventCard
              id="drop-05sol"
              image="./events/drop-05sol.webp"
              alt={t('events.drop.title')}
              badge={ongoing}
              title={t('events.drop.title')}
              description={t('events.drop.desc')}
              cta={dropCta}
              onAction={onDrop}
            />
            <EventCard
              id="pwa-5000p"
              image="./events/pwa-5000p.webp"
              alt={t('events.pwa.title')}
              badge={isPwa ? t('events.pwa.eligible') : ongoing}
              title={t('events.pwa.title')}
              description={t('events.pwa.desc')}
              cta={t('events.pwa.cta')}
              onAction={() => setGuide('pwa')}
            />
            <EventCard
              id="alphax-uid"
              image="./events/alphax-uid.webp"
              alt={t('events.alphax.title')}
              badge={ongoing}
              title={t('events.alphax.title')}
              description={t('events.alphax.desc', { code: ALPHAX_CODE })}
              cta={t('events.alphax.cta')}
              onAction={goWallet}
            />
            <EventCard
              id="predict-demo"
              image="./events/predict-demo.webp"
              alt={t('events.predict.title')}
              badge={ongoing}
              title={t('events.predict.title')}
              description={t('events.predict.desc')}
              cta={t('events.predict.cta')}
              onAction={goPredict}
            />
          </div>
          <p className="events-sheet-foot">{t('events.sheetFoot')}</p>
        </div>
      </Sheet>

      <PwaBonusSheet open={guide === 'pwa'} onClose={() => setGuide(null)} />
      <InstallGuideSheet open={guide === 'install'} onClose={() => setGuide(null)} />
    </>
  )
}
