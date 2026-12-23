import { Sheet } from './Sheet'
import { STREAK_BONUSES, fmtPoints } from '../lib/predictions'
import { useI18n } from '../lib/i18n'

interface HousePoolSheetProps {
  open: boolean
  onClose: () => void
  /** 서버 설정의 하우스 시드 비율(bps) — 2500 = 25%. */
  houseSeedBps?: number | null
}

/** v0.9.8 — 하우스 풀 · 연승 잭팟 안내 시트 (시안 v2 sheetPool). */
export function HousePoolSheet({ open, onClose, houseSeedBps = 2500 }: HousePoolSheetProps) {
  const { t, lang } = useI18n()
  const pct = Math.round(((houseSeedBps ?? 2500) / 100) * 10) / 10
  return (
    <Sheet open={open} title={t('house.title')} onClose={onClose} tone="black">
      <p className="sheet-desc">{t('house.desc')}</p>
      <div className="ex-card">
        <div className="ex-t">
          <span className="ph-tag">{t('house.poolTag')}</span>{t('house.poolHead')}
        </div>
        <div className="ex-d">
          {lang === 'ko' ? (
            <>
              한쪽 풀만 있을 때 빈 반대편에 그 풀의 {pct}% 시드가 자동으로 깔려요. 1,000P를 걸고 맞히면 0.95배 환불이 아니라{' '}
              <b className="num">+18.8%</b> 수익으로 정산돼요.
            </>
          ) : (
            t('house.poolBody', { pct })
          )}
        </div>
      </div>
      <div className="ex-card">
        <div className="ex-t">
          <span className="ph-tag">{t('house.streakTag')}</span>{t('house.streakHead')}
        </div>
        <div className="ex-d">
          {lang === 'ko' ? (
            <>
              <b className="num">3연승 +{fmtPoints(STREAK_BONUSES[3])}</b> · <b className="num">5연승 +{fmtPoints(STREAK_BONUSES[5])}</b>. 한 판
              정산 순손익이 플러스면 연승으로 세고, 환불은 연승을 끊지 않아요.
            </>
          ) : (
            t('house.streakBody', { p3: fmtPoints(STREAK_BONUSES[3]), p5: fmtPoints(STREAK_BONUSES[5]) })
          )}
        </div>
      </div>
      <button type="button" className="ev-confirm" onClick={onClose}>
        {t('event.confirm')}
      </button>
    </Sheet>
  )
}
