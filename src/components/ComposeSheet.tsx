import { BarChart3, Target } from 'lucide-react'
import { Sheet } from './Sheet'

interface ComposeSheetProps {
  open: boolean
  onClose: () => void
  /** 타점 올리기 — 시그널 작성 시트로. */
  onSignal: () => void
  /** 투표 만들기 — 투표 작성 시트로. */
  onPoll: () => void
}

/** 피드 `＋` 버튼이 여는 올리기 시트 — 타점 올리기 / 투표 만들기 (v0.9.0). */
export function ComposeSheet({ open, onClose, onSignal, onPoll }: ComposeSheetProps) {
  const pick = (next: () => void) => {
    onClose()
    next()
  }
  return (
    <Sheet open={open} title="올리기" onClose={onClose} layer={60}>
      <div className="compose-choices">
        <button type="button" className="compose-choice" onClick={() => pick(onSignal)} aria-label="타점 올리기">
          <span className="compose-choice-icon" aria-hidden="true">
            <Target size={20} strokeWidth={1.9} />
          </span>
          <span className="compose-choice-text">
            <b>타점 올리기</b>
            <span>종목·방향·진입가·목표가·손절가를 올려요</span>
          </span>
        </button>
        <button type="button" className="compose-choice" onClick={() => pick(onPoll)} aria-label="투표 만들기">
          <span className="compose-choice-icon" aria-hidden="true">
            <BarChart3 size={20} strokeWidth={1.9} />
          </span>
          <span className="compose-choice-text">
            <b>투표 만들기</b>
            <span>질문과 선택지를 올려 회원들에게 물어봐요</span>
          </span>
        </button>
      </div>
    </Sheet>
  )
}
