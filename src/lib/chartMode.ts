import type { TimeframeKey } from './types'
import { t, type Lang } from './i18n'

/**
 * Groon v0.16.6 — 차트 탭 [쉬운 | 프로] 모드.
 *
 *  · 신규 기본값은 'easy' — 초보자는 큰 가격·부드러운 라인 차트·1줄 요약·큰 행동 버튼만 본다.
 *  · 'pro' 는 기존 캔들 차트 + RSI + 그리기 + 타임프레임 + 전체 지표를 그대로 노출한다.
 *  · 마지막 선택은 localStorage `tcapp.chartMode.v1` 에 저장한다.
 */
export type ChartMode = 'easy' | 'pro'
export type EasySide = 'long' | 'short'

export const CHART_MODE_KEY = 'tcapp.chartMode.v1'
export const DEFAULT_CHART_MODE: ChartMode = 'easy'

/** 쉬운 모드 기간 버튼 3개 — 1시간 · 1일 · 1주. */
export const EASY_TIMEFRAMES: TimeframeKey[] = ['1h', '1d', '1w']
export const EASY_TIMEFRAME_OPTIONS: { key: TimeframeKey; label: string }[] = [
  { key: '1h', label: '1시간' },
  { key: '1d', label: '1일' },
  { key: '1w', label: '1주' },
]

/** v0.16.7 — 현재 언어에 맞는 쉬운 모드 기간 버튼 라벨(한국어는 기존 1시간/1일/1주 그대로). */
export function easyTimeframeOptions(lang: Lang): { key: TimeframeKey; label: string }[] {
  return EASY_TIMEFRAMES.map((key) => ({ key, label: t(`easy.tf.${key}`, undefined, lang) }))
}
export const DEFAULT_EASY_TIMEFRAME: TimeframeKey = '1d'

/** 쉬운 모드에서 쓰는 요약 문구 임계값(%). */
export const EASY_VOLATILE_CHANGE_PCT = 5
export const EASY_FLAT_CHANGE_PCT = 0.3

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function isChartMode(value: unknown): value is ChartMode {
  return value === 'easy' || value === 'pro'
}

/** 저장된 값이 없거나 잘못됐으면 신규 기본값 'easy'. */
export function readChartMode(storage: StorageLike | null = defaultStorage()): ChartMode {
  try {
    const raw = storage?.getItem(CHART_MODE_KEY)
    return isChartMode(raw) ? raw : DEFAULT_CHART_MODE
  } catch {
    return DEFAULT_CHART_MODE
  }
}

export function writeChartMode(mode: ChartMode, storage: StorageLike | null = defaultStorage()): boolean {
  try {
    if (!storage) return false
    storage.setItem(CHART_MODE_KEY, mode)
    return true
  } catch {
    return false
  }
}

export function isEasyTimeframe(value: unknown): value is TimeframeKey {
  return typeof value === 'string' && (EASY_TIMEFRAMES as string[]).includes(value)
}

/** 프로 모드에서 고른 기간(5분 등)이 쉬운 모드 3종에 없으면 기본 '1일'로 시작한다. */
export function resolveEasyTimeframe(current: unknown): TimeframeKey {
  return isEasyTimeframe(current) ? current : DEFAULT_EASY_TIMEFRAME
}

export interface EasySummaryInput {
  /** 24h 변동률(%). */
  changePct?: number | null
  /** 펀딩비(%). */
  fundingPct?: number | null
  /** 호가 압력 중 매수 비중(%). */
  buyPct?: number | null
  /** 캔들 추세 — 호가·펀딩이 없을 때만 쓴다. */
  trend?: 'up' | 'down' | 'flat' | null
}

export type EasySummaryTone = 'up' | 'down' | 'flat' | 'volatile'

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function strengthSentence(input: EasySummaryInput, lang: Lang = 'ko'): string {
  const buy = finiteOrNull(input.buyPct)
  if (buy !== null) {
    if (buy >= 55) return t('easy.sum.buyStrong', undefined, lang)
    if (buy <= 45) return t('easy.sum.sellStrong', undefined, lang)
    return t('easy.sum.balanced', undefined, lang)
  }
  const funding = finiteOrNull(input.fundingPct)
  if (funding !== null) {
    if (funding >= 0.005) return t('easy.sum.buyStrong', undefined, lang)
    if (funding <= -0.005) return t('easy.sum.sellStrong', undefined, lang)
  }
  if (input.trend === 'up') return t('easy.sum.buyStrong', undefined, lang)
  if (input.trend === 'down') return t('easy.sum.sellStrong', undefined, lang)
  return t('easy.sum.balanced', undefined, lang)
}

/**
 * 0원 규칙 기반 1줄 쉬운 요약 — 기존 24h 변동률·호가 압력·펀딩비 데이터만 쓴다.
 *   예) "오늘은 어제보다 오르는 중이에요. 매수세가 조금 더 강해요."
 *       "지금은 위아래로 크게 흔들리는 중이에요."
 *   v0.16.7 — lang 을 넘기면 같은 규칙으로 영어 문장을 만든다(기본 한국어).
 */
export function buildEasySummary(input: EasySummaryInput, lang: Lang = 'ko'): string {
  const change = finiteOrNull(input.changePct)
  if (change === null) return t('easy.sum.loading', undefined, lang)
  if (Math.abs(change) >= EASY_VOLATILE_CHANGE_PCT) return t('easy.sum.volatile', undefined, lang)
  const direction =
    change >= EASY_FLAT_CHANGE_PCT
      ? t('easy.sum.up', undefined, lang)
      : change <= -EASY_FLAT_CHANGE_PCT
        ? t('easy.sum.down', undefined, lang)
        : t('easy.sum.flat', undefined, lang)
  return `${direction} ${strengthSentence(input, lang)}`
}

export function easySummaryTone(input: EasySummaryInput): EasySummaryTone {
  const change = finiteOrNull(input.changePct)
  if (change === null) return 'flat'
  if (Math.abs(change) >= EASY_VOLATILE_CHANGE_PCT) return 'volatile'
  if (change >= EASY_FLAT_CHANGE_PCT) return 'up'
  if (change <= -EASY_FLAT_CHANGE_PCT) return 'down'
  return 'flat'
}
