/**
 * 앱 내 거래소 미션 — 멀티 거래소 설정 (v0.10.1).
 *
 * · AlphaX  — 가입 코드 A97KvA · 10 USDT 이상 입금 + 첫 거래 → 30,000P · 페이백 25% · 디스코드 #가입인증
 * · BloFin  — 어필리에이트 70% 승인 완료(UID 61143752015). 코드·가입링크·유저 페이백 %가
 *             확정되면 BLOFIN 의 빈 칸(code / signupUrl / payoutPct)만 채우면 바로 라이브로 바뀐다.
 *
 * 라이브 여부는 status 플래그가 아니라 값(code·signupUrl·payoutPct)에서 파생한다 —
 * 빈 슬롯은 유저에게 빈 복사 버튼·깨진 링크를 절대 보여 주지 않는다.
 */

export type ExchangeId = 'alphax' | 'blofin'

export interface ExchangeConfig {
  id: ExchangeId
  /** 유저에게 보이는 이름. */
  name: string
  /** 초대코드 — 비어 있으면 아직 공개 전 슬롯. */
  code: string
  /** 가입 링크 — 비어 있으면 아직 공개 전 슬롯. */
  signupUrl: string
  /** 거래소 계정·파트너 UID (어필리에이트 확인용). */
  uid: string
  /** 유저에게 돌려 주는 페이백 % — 확정 전이면 null. */
  payoutPct: number | null
  /** 거래소가 Groon 에 주는 어필리에이트 커미션 % — 내부 참고용. */
  affiliatePct: number | null
  /** 첫 거래 미션 포인트. */
  points: number
  /** 미션 최소 입금액(USDT). */
  minDepositUsdt: number
  /** UID 인증 채널. */
  verifyChannel: string
  /** 어필리에이트 심사 상태. */
  affiliateStatus: 'approved' | 'pending'
}

export const ALPHAX: ExchangeConfig = {
  id: 'alphax',
  name: '알파엑스',
  code: 'A97KvA',
  signupUrl: 'https://www.alphax.com/partner/A97KvA',
  uid: 'A97KvA',
  payoutPct: 25,
  affiliatePct: null,
  points: 30_000,
  minDepositUsdt: 10,
  verifyChannel: '#가입인증',
  affiliateStatus: 'approved',
}

/**
 * BloFin 슬롯 — 어필리에이트 70% 승인 완료, UID 61143752015.
 * 라이브 전환: code · signupUrl · payoutPct 세 값만 채우면 된다 (다른 코드 수정 없음).
 */
export const BLOFIN: ExchangeConfig = {
  id: 'blofin',
  name: 'BloFin',
  code: '',
  signupUrl: '',
  uid: '61143752015',
  payoutPct: null,
  affiliatePct: 70,
  points: 30_000,
  minDepositUsdt: 10,
  verifyChannel: '#가입인증',
  affiliateStatus: 'approved',
}

/** 표시 순서 — 라이브가 되는 순간 이 배열 순서대로 병행 노출된다. */
export const EXCHANGES: ExchangeConfig[] = [ALPHAX, BLOFIN]
export const EXCHANGE_MAP: Record<ExchangeId, ExchangeConfig> = {
  alphax: ALPHAX,
  blofin: BLOFIN,
}

export function exchangeById(id: ExchangeId): ExchangeConfig {
  return EXCHANGE_MAP[id]
}

/** 코드·가입링크·페이백 %가 모두 확정돼 유저에게 안전하게 보여 줄 수 있는가. */
export function isExchangeLive(
  exchange: Pick<ExchangeConfig, 'code' | 'signupUrl' | 'payoutPct'> | null | undefined,
): boolean {
  if (!exchange) return false
  const code = String(exchange.code ?? '').trim()
  const url = String(exchange.signupUrl ?? '').trim()
  const payout = exchange.payoutPct
  return Boolean(code && /^https:\/\/\S+$/i.test(url) && payout !== null && Number.isFinite(payout) && payout > 0 && payout <= 100)
}

/** 유저에게 노출할 라이브 거래소만 — 빈 슬롯은 늘 걸러진다. */
export function liveExchanges(list: ExchangeConfig[] = EXCHANGES): ExchangeConfig[] {
  return list.filter(isExchangeLive)
}

/* ---------- 기존 v0.10.0 공개 상수 (AlphaX 미션 문구 그대로 유지) ---------- */

export const ALPHAX_CODE = ALPHAX.code
export const ALPHAX_SIGNUP_URL = ALPHAX.signupUrl
export const GROON_DISCORD_URL = 'https://discord.gg/groon'
export const EXCHANGE_MISSION_POINTS = ALPHAX.points
export const EXCHANGE_MIN_DEPOSIT_USDT = ALPHAX.minDepositUsdt
export const EXCHANGE_PAYBACK_PCT = ALPHAX.payoutPct as number
export const EXCHANGE_MISSION_TITLE = '첫 거래 30,000P'
export const EXCHANGE_VERIFY_CHANNEL = ALPHAX.verifyChannel

export interface ExchangeMissionStep {
  id: 'signup' | 'deposit' | 'trade' | 'verify'
  title: string
  body: string
}

/** 거래소 하나의 4단계 미션 안내. */
export function missionStepsFor(exchange: ExchangeConfig): ExchangeMissionStep[] {
  return [
    { id: 'signup', title: `${exchange.name} 가입`, body: `초대코드 ${exchange.code} 입력` },
    { id: 'deposit', title: `${exchange.minDepositUsdt} USDT 이상 입금`, body: '입금 완료 후 첫 거래 준비' },
    { id: 'trade', title: '첫 거래 완료', body: '아무 코인이든 첫 거래 1회' },
    { id: 'verify', title: `디스코드 ${exchange.verifyChannel}`, body: 'Groon 디스코드에서 UID 인증' },
  ]
}

/** 거래소 하나의 요약 한 줄. */
export function missionSummaryFor(exchange: ExchangeConfig): string {
  return `${exchange.name} 코드 ${exchange.code} · ${exchange.minDepositUsdt} USDT 입금 + 첫 거래 · 페이백 ${exchange.payoutPct ?? '—'}%`
}

export const EXCHANGE_MISSION_STEPS: ExchangeMissionStep[] = missionStepsFor(ALPHAX)

/** 요약 한 줄 — 피드 배너·지갑 카드가 함께 쓴다. */
export const EXCHANGE_MISSION_SUMMARY = missionSummaryFor(ALPHAX)
