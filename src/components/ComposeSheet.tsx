import { BarChart3, ImagePlus, ShieldCheck, Target } from 'lucide-react'
import { Sheet } from './Sheet'

interface ComposeSheetProps {
  open: boolean
  onClose: () => void
  /** 타점 올리기 — 시그널 작성 시트로. */
  onSignal: () => void
  /** 투표 만들기 — 투표 작성 시트로. */
  onPoll: () => void
  /** 사진 첨부 — 파일 선택기를 연다. */
  onAttach?: () => void
  /** 실체결 포지션 불러오기 — BloFin 포지션·최근 체결에서 1탭 실체결 공유 (v0.11.0). */
  onVerifiedShare?: () => void
  /** 블로핀 API 연동 — 실체결 타점 배지 안내 시트 (v0.10.1). */
  onBloFin?: () => void
}

/** 피드 `＋` 버튼이 여는 올리기 시트 — 타점 올리기 / 실체결 포지션 불러오기 / 투표 만들기 (v0.9.0 → v0.11.0). */
export function ComposeSheet({ open, onClose, onSignal, onPoll, onAttach, onVerifiedShare, onBloFin }: ComposeSheetProps) {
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
        {onAttach ? (
          <button type="button" className="compose-choice" onClick={() => pick(onAttach)} aria-label="사진 올리기">
            <span className="compose-choice-icon" aria-hidden="true">
              <ImagePlus size={20} strokeWidth={1.9} />
            </span>
            <span className="compose-choice-text">
              <b>사진 올리기</b>
              <span>차트 캡처나 사진을 피드에 올려요</span>
            </span>
          </button>
        ) : null}
        {onVerifiedShare ? (
          <button
            type="button"
            className="compose-choice compose-choice--verified"
            onClick={() => pick(onVerifiedShare)}
            aria-label="실체결 포지션 불러오기"
            data-compose-verified
          >
            <span className="compose-choice-icon" aria-hidden="true">
              <ShieldCheck size={20} strokeWidth={1.9} />
            </span>
            <span className="compose-choice-text">
              <b>실체결 포지션 불러오기</b>
              <span>블로핀 실제 포지션·체결을 1탭으로 공유해요</span>
            </span>
          </button>
        ) : null}
        {onBloFin ? (
          <button type="button" className="compose-choice compose-choice--blofin" onClick={() => pick(onBloFin)} aria-label="블로핀 API 연동">
            <span className="compose-choice-icon" aria-hidden="true">
              <ShieldCheck size={20} strokeWidth={1.9} />
            </span>
            <span className="compose-choice-text">
              <b>블로핀 API 연동</b>
              <span>실체결 타점에 <em>실체결 · BloFin</em> 배지를 붙여요</span>
            </span>
          </button>
        ) : null}
      </div>
    </Sheet>
  )
}
