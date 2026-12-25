import { useEffect, useState } from 'react'
import { ChevronLeft } from 'lucide-react'
import { cn } from '../lib/format'
import { PwaBonusSheet } from './PwaBonusSheet'
import { InstallGuideSheet } from './InstallGuideSheet'
import type { ClientMode } from '../lib/clientMode'
import { ALPHAX_CODE } from '../lib/alphax'
import { useI18n } from '../lib/i18n'

interface EventsScreenProps {
  hidden: boolean
  /** 지금 이 창이 웹앱(PWA)인지 일반 웹인지 — 카드별 버튼/상태가 달라진다. */
  clientMode: ClientMode
  authed: boolean
  /** `지갑 확인` · `지갑에서 인증` — 이벤트 탭을 벗어나 지갑 탭으로. */
  onGoWallet: () => void
  /** `바로 해보기` — 이벤트 탭을 벗어나 예측 탭으로. */
  onGoPredict: () => void
  /** 데스크탑 이벤트 헤더의 뒤로가기 — 피드로 복귀. */
  onBack: () => void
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
 * Groon v0.18.3 — 이벤트 전용 탭 (하단 6탭의 `이벤트`).
 *   v0.18.2 의 진행 중인 이벤트 4종(무광 3D 클레이 배너)을 시트가 아닌 풀스크린으로 보여 준다.
 *   ① 총 0.5 SOL 랜덤 드랍 — 웹앱 추가 + 활동 유저 대상
 *   ② 웹앱 추가 5,000P 즉시 지급 — 홈 화면 추가 후 첫 실행 1회 자동 지급
 *   ③ AlphaX UID 인증 안내 — 추천코드 A97KvA (리워드 비율 문구 없음)
 *   ④ 5분 예측 & 무료 1만불 데모 — 리스크 0원 모의 연습장
 * 모바일은 공용 TopBar(이벤트) 아래에서, 데스크탑은 자체 헤더(뒤로가기) 아래에서 스크롤된다.
 */
export function EventsScreen({ hidden, clientMode, authed, onGoWallet, onGoPredict, onBack }: EventsScreenProps) {
  const { t } = useI18n()
  const [guide, setGuide] = useState<GuideKind>(null)
  const isPwa = clientMode === 'pwa'

  // 탭을 벗어나면 그 안에서 열어 둔 설치 안내도 함께 닫는다.
  useEffect(() => {
    if (hidden) setGuide(null)
  }, [hidden])

  const ongoing = t('events.badgeOngoing')

  let dropCta: string
  let onDrop: () => void
  if (isPwa) {
    dropCta = t('events.drop.ctaPwa')
    onDrop = onGoWallet
  } else {
    dropCta = t('events.drop.ctaWeb')
    onDrop = () => setGuide(authed ? 'pwa' : 'install')
  }

  return (
    <section
      className={cn('pane events-pane', hidden && 'is-hidden')}
      data-events-screen
      aria-hidden={hidden || undefined}
    >
      <header className="events-head">
        <button type="button" className="icon-btn events-back" onClick={onBack} aria-label={t('events.backAria')}>
          <ChevronLeft size={20} strokeWidth={2.1} />
        </button>
        <h1 className="events-title">{t('events.sheetTitle')}</h1>
      </header>

      <div className="events-scroll">
        <div className="events-screen" data-events-screen-body>
          <p className="events-sheet-desc">{t('events.sheetDesc')}</p>
          <div className="events-list">
            {/* v0.19.3 — 알파엑스 가입·UID 인증을 이벤트 탭 최상단으로 (사용자 지시: 가입·인증을 보기 쉬운 곳에) */}
            <EventCard
              id="alphax-uid"
              image="./events/alphax-uid.webp"
              alt={t('events.alphax.title')}
              badge={ongoing}
              title={t('events.alphax.title')}
              description={t('events.alphax.desc', { code: ALPHAX_CODE })}
              cta={t('events.alphax.cta')}
              onAction={onGoWallet}
            />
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
              id="predict-demo"
              image="./events/predict-demo.webp"
              alt={t('events.predict.title')}
              badge={ongoing}
              title={t('events.predict.title')}
              description={t('events.predict.desc')}
              cta={t('events.predict.cta')}
              onAction={onGoPredict}
            />
          </div>
          <p className="events-sheet-foot">{t('events.sheetFoot')}</p>
        </div>
      </div>

      <PwaBonusSheet open={guide === 'pwa'} onClose={() => setGuide(null)} />
      <InstallGuideSheet open={guide === 'install'} onClose={() => setGuide(null)} />
    </section>
  )
}
