import { BarChart3, ImagePlus, Target } from 'lucide-react'
import { Sheet } from './Sheet'
import { useI18n } from '../lib/i18n'

interface ComposeSheetProps {
  open: boolean
  onClose: () => void
  /** 타점 올리기 — 시그널 작성 시트로. */
  onSignal: () => void
  /** 투표 만들기 — 투표 작성 시트로. */
  onPoll: () => void
  /** 사진 첨부 — 파일 선택기를 연다. */
  onAttach?: () => void
}

/** 피드 `＋` 버튼이 여는 올리기 시트 — 타점 올리기 / 투표 만들기 / 사진 올리기.
 * v0.18.0 — BloFin 실체결 포지션 불러오기·API 연동 항목 제거. */
export function ComposeSheet({ open, onClose, onSignal, onPoll, onAttach }: ComposeSheetProps) {
  const { t } = useI18n()
  const pick = (next: () => void) => {
    onClose()
    next()
  }
  /* v0.16.7 i18n — 한국어 원문은 사전에 보존. 이전 리터럴: 올리기 · 타점 올리기 · 투표 만들기 · 사진 올리기 ·
   * 실체결 포지션 불러오기 · 블로핀 API 연동 */
  return (
    <Sheet open={open} title={t('compose.title')} onClose={onClose} layer={60}>
      <div className="compose-choices">
        <button type="button" className="compose-choice" onClick={() => pick(onSignal)} aria-label={t('compose.signal')}>
          <span className="compose-choice-icon" aria-hidden="true">
            <Target size={20} strokeWidth={1.9} />
          </span>
          <span className="compose-choice-text">
            <b>{t('compose.signal')}</b>
            <span>{t('compose.signalSub')}</span>
          </span>
        </button>
        <button type="button" className="compose-choice" onClick={() => pick(onPoll)} aria-label={t('compose.poll')}>
          <span className="compose-choice-icon" aria-hidden="true">
            <BarChart3 size={20} strokeWidth={1.9} />
          </span>
          <span className="compose-choice-text">
            <b>{t('compose.poll')}</b>
            <span>{t('compose.pollSub')}</span>
          </span>
        </button>
        {onAttach ? (
          <button type="button" className="compose-choice" onClick={() => pick(onAttach)} aria-label={t('compose.photo')}>
            <span className="compose-choice-icon" aria-hidden="true">
              <ImagePlus size={20} strokeWidth={1.9} />
            </span>
            <span className="compose-choice-text">
              <b>{t('compose.photo')}</b>
              <span>{t('compose.photoSub')}</span>
            </span>
          </button>
        ) : null}
      </div>
    </Sheet>
  )
}
