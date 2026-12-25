import type { Session } from '../lib/auth'
import { useI18n } from '../lib/i18n'
import { AlphaXUidCard } from './AlphaXUidCard'
import { Sheet } from './Sheet'

interface AlphaXVerifySheetProps {
  open: boolean
  session: Session | null
  onClose: () => void
  onOpenAuth: () => void
}

/**
 * Groon v0.19.3 — 피드 상단 `UID 인증` 버튼이 여는 UID 인증 시트.
 * 지갑 탭의 AlphaXUidCard(variant="sheet")를 그대로 재사용한다 — 가입 링크·코드 복사·UID 입력·인증 신청.
 * layer 62: 이 위로 디스코드 로그인(AuthSheet, z-index 70)이 겹쳐 올라올 수 있다.
 */
export function AlphaXVerifySheet({ open, session, onClose, onOpenAuth }: AlphaXVerifySheetProps) {
  const { t } = useI18n()
  return (
    <Sheet open={open} title={t('alphax.title')} onClose={onClose} layer={62} bodyClassName="ax-sheet-body">
      <AlphaXUidCard variant="sheet" session={session} onOpenAuth={onOpenAuth} />
    </Sheet>
  )
}
