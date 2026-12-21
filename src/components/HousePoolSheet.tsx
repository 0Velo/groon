import { Sheet } from './Sheet'
import { STREAK_BONUSES, fmtPoints } from '../lib/predictions'

interface HousePoolSheetProps {
  open: boolean
  onClose: () => void
  /** 서버 설정의 하우스 시드 비율(bps) — 2500 = 25%. */
  houseSeedBps?: number | null
}

/** v0.9.8 — 하우스 풀 · 연승 잭팟 안내 시트 (시안 v2 sheetPool). */
export function HousePoolSheet({ open, onClose, houseSeedBps = 2500 }: HousePoolSheetProps) {
  const pct = Math.round(((houseSeedBps ?? 2500) / 100) * 10) / 10
  return (
    <Sheet open={open} title="하우스 풀 · 연승 잭팟" onClose={onClose} tone="black">
      <p className="sheet-desc">사람이 적어도 예측 판이 계속 돌아가게 하는 장치예요</p>
      <div className="ex-card">
        <div className="ex-t">
          <span className="ph-tag">하우스 풀</span>한쪽만 걸려도 환불 없이 정산
        </div>
        <div className="ex-d">
          한쪽 풀만 있을 때 빈 반대편에 그 풀의 {pct}% 시드가 자동으로 깔려요. 1,000P를 걸고 맞히면 0.95배 환불이 아니라{' '}
          <b className="num">+18.8%</b> 수익으로 정산돼요.
        </div>
      </div>
      <div className="ex-card">
        <div className="ex-t">
          <span className="ph-tag">연승 잭팟</span>이기면 보너스가 자동 지급
        </div>
        <div className="ex-d">
          <b className="num">3연승 +{fmtPoints(STREAK_BONUSES[3])}</b> · <b className="num">5연승 +{fmtPoints(STREAK_BONUSES[5])}</b>. 한 판
          정산 순손익이 플러스면 연승으로 세고, 환불은 연승을 끊지 않아요.
        </div>
      </div>
      <button type="button" className="ev-confirm" onClick={onClose}>
        확인
      </button>
    </Sheet>
  )
}
