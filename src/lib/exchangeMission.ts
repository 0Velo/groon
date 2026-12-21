/**
 * 앱 내 거래소 미션 — `첫 거래 30,000P` 안내 데이터.
 * 알파엑스 가입 코드 A97KvA · 10 USDT 이상 입금 + 첫 거래 → 30,000P · 페이백 25% · 디스코드 #가입인증.
 */

export const ALPHAX_CODE = 'A97KvA'
export const ALPHAX_SIGNUP_URL = 'https://www.alphax.com/partner/A97KvA'
export const GROON_DISCORD_URL = 'https://discord.gg/groon'
export const EXCHANGE_MISSION_POINTS = 30_000
export const EXCHANGE_MIN_DEPOSIT_USDT = 10
export const EXCHANGE_PAYBACK_PCT = 25
export const EXCHANGE_MISSION_TITLE = '첫 거래 30,000P'
export const EXCHANGE_VERIFY_CHANNEL = '#가입인증'

export interface ExchangeMissionStep {
  id: 'signup' | 'deposit' | 'trade' | 'verify'
  title: string
  body: string
}

export const EXCHANGE_MISSION_STEPS: ExchangeMissionStep[] = [
  { id: 'signup', title: '알파엑스 가입', body: `초대코드 ${ALPHAX_CODE} 입력` },
  { id: 'deposit', title: `${EXCHANGE_MIN_DEPOSIT_USDT} USDT 이상 입금`, body: '입금 완료 후 첫 거래 준비' },
  { id: 'trade', title: '첫 거래 완료', body: '아무 코인이든 첫 거래 1회' },
  { id: 'verify', title: `디스코드 ${EXCHANGE_VERIFY_CHANNEL}`, body: 'Groon 디스코드에서 UID 인증' },
]

/** 요약 한 줄 — 피드 배너·지갑 카드가 함께 쓴다. */
export const EXCHANGE_MISSION_SUMMARY = `알파엑스 코드 ${ALPHAX_CODE} · ${EXCHANGE_MIN_DEPOSIT_USDT} USDT 입금 + 첫 거래 · 페이백 ${EXCHANGE_PAYBACK_PCT}%`
