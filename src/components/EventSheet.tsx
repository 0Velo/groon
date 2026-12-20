import { Sheet } from './Sheet'

interface EventSheetProps {
  open: boolean
  onClose: () => void
}

/** 피드 상단 `크리스마스 SOL 지급 이벤트 · 조건 확인` 안내 시트 (v0.9.0). */
export function EventSheet({ open, onClose }: EventSheetProps) {
  return (
    <Sheet open={open} title="SOL 이벤트 안내" onClose={onClose} layer={60}>
      <p className="sheet-desc">크리스마스 맞이 Groon 회원 이벤트예요</p>
      <div className="ev-card">
        <div className="ev-t">가입 + 첫 거래하면 SOL 바로 지급</div>
        <div className="ev-d">
          Groon 제휴 거래소에 가입하고 첫 거래를 마치면 조건 확인 후 SOL을 바로 보내드려요.
        </div>
      </div>
      <div className="ev-card">
        <div className="ev-t">크리스마스 SOL·포인트 랜덤 드랍</div>
        <div className="ev-d">
          크리스마스까지 이벤트에 참여한 회원 중 추첨으로 SOL과 Groon 포인트를 랜덤으로 드려요.
        </div>
      </div>
      <p className="ev-note">자세한 조건과 지급 일정은 Groon 디스코드 공지사항에서 안내해 드려요.</p>
      <button type="button" className="ev-confirm" onClick={onClose}>
        확인
      </button>
    </Sheet>
  )
}
