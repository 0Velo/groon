import { Sheet } from './Sheet'
import { useI18n } from '../lib/i18n'

interface EventSheetProps {
  open: boolean
  onClose: () => void
}

/** 피드 상단 `크리스마스 SOL 지급 이벤트 · 조건 확인` 안내 시트 (v0.9.0). */
export function EventSheet({ open, onClose }: EventSheetProps) {
  const { t } = useI18n()
  return (
    <Sheet open={open} title={t('event.title')} onClose={onClose} layer={60}>
      <p className="sheet-desc">{t('event.desc')}</p>
      <div className="ev-card">
        <div className="ev-t">{t('event.t1')}</div>
        <div className="ev-d">{t('event.d1')}</div>
      </div>
      <div className="ev-card">
        <div className="ev-t">{t('event.t2')}</div>
        <div className="ev-d">{t('event.d2')}</div>
      </div>
      <p className="ev-note">{t('event.note')}</p>
      <button type="button" className="ev-confirm" onClick={onClose}>
        {t('event.confirm')}
      </button>
    </Sheet>
  )
}
