import { ExternalLink, Smartphone } from 'lucide-react'
import {
  WALLET_DEEPLINKS,
  walletConnectNotice,
  walletConnectStatus,
  type WalletConnectStatus,
} from '../lib/exchanges/walletConnect'

interface WalletConnectFallbackProps {
  /** WalletConnect 시도가 실패·취소된 이유 (선택). */
  message?: string | null
  /** 놓이는 자리 — 차트 탭 패널 · 지갑 탭 카드 · 빌더 상세 시트. */
  variant?: 'chart' | 'wallet' | 'sheet'
  /** 테스트·스냅샷용 상태 고정 (기본은 빌드 환경변수에서 읽는다). */
  status?: WalletConnectStatus
  notice?: string
}

/**
 * Groon v0.16.2 — window.ethereum 이 없는 모바일 Safari/PWA 에서 보여 주는 안내 카드.
 * 빨간 에러 대신 MetaMask · Phantom 앱 안에서 Groon 을 여는 딥링크 버튼을 바로 노출한다.
 */
export function WalletConnectFallback({ message, variant = 'chart', status, notice }: WalletConnectFallbackProps) {
  const resolvedStatus = status ?? walletConnectStatus()
  const configured = resolvedStatus === 'configured'
  const note = notice ?? walletConnectNotice()
  return (
    <div
      className={`wcf wcf--${variant}`}
      data-walletconnect-fallback
      data-walletconnect-status={resolvedStatus}
      role="note"
    >
      <p className="wcf-head">
        <span className="wcf-icon" aria-hidden="true">
          <Smartphone size={14} strokeWidth={2.3} />
        </span>
        <b>아이폰 Safari · 홈 화면 앱은 지갑 연결을 바로 못 해요</b>
      </p>
      <p className="wcf-copy">
        {configured
          ? 'Lighter 1탭 연결을 누르면 WalletConnect 지갑 선택 모달이 열려요. 안 되면 아래 지갑 앱에서 Groon을 열어 주세요.'
          : '지갑 앱에서 Groon을 열면 그 안에서 Lighter 1탭 연결이 그대로 돼요.'}
      </p>
      {message ? (
        <p className="wcf-message" data-walletconnect-message>
          {message}
        </p>
      ) : null}
      <div className="wcf-actions">
        <a
          className="wcf-btn wcf-btn--dark"
          href={WALLET_DEEPLINKS.metamask}
          target="_blank"
          rel="noopener noreferrer"
          data-deeplink-metamask
        >
          MetaMask에서 열기
          <ExternalLink size={12} strokeWidth={2.3} aria-hidden="true" />
        </a>
        <a
          className="wcf-btn"
          href={WALLET_DEEPLINKS.phantom}
          target="_blank"
          rel="noopener noreferrer"
          data-deeplink-phantom
        >
          Phantom에서 열기
          <ExternalLink size={12} strokeWidth={2.3} aria-hidden="true" />
        </a>
      </div>
      <p className="wcf-note" data-walletconnect-note>
        {note}
      </p>
    </div>
  )
}
