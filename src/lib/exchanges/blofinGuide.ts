/**
 * BloFin Read-Only API 발급 3단계 가이드 모델 (v0.10.2 → v0.10.3 실제 블로핀 화면 용어).
 *
 * 시트 안 모션 가이드(BloFinConnectSheet 의 BloFinApiGuide)가 그대로 그리는 값.
 * 자동 순환 간격 2.8초 · 1→2→3→1 루프 · 사용자가 칩을 누르면 수동 모드(자동 정지).
 * 문구는 실제 BloFin `Create an API Key` 화면(IMG_0359)의 용어를 따른다.
 */

export const BLOFIN_GUIDE_INTERVAL_MS = 2800

export const BLOFIN_GUIDE_STEP_COUNT = 3

export interface BloFinGuideStep {
  id: 1 | 2 | 3
  key: 'open' | 'readonly' | 'paste'
  title: string
  caption: string
}

export const BLOFIN_GUIDE_STEPS: readonly BloFinGuideStep[] = [
  {
    id: 1,
    key: 'open',
    title: 'API › Create an API Key',
    caption: 'Tax Report API · API Key Name: groon_read',
  },
  {
    id: 2,
    key: 'readonly',
    title: 'Permissions — Read만 ON',
    caption: 'Trade · Transfer OFF · Passphrase 입력',
  },
  {
    id: 3,
    key: 'paste',
    title: '키 3개 복사해 붙여넣기',
    caption: 'API Key · Secret Key · Passphrase → 아래 입력창',
  },
] as const

/** 1→2→3→1 루프. 범위를 벗어난 값은 1~3으로 접는다. */
export function nextGuideStep(current: number): number {
  const step = normalizeGuideStep(current)
  return step >= BLOFIN_GUIDE_STEP_COUNT ? 1 : step + 1
}

export function normalizeGuideStep(value: number): number {
  const n = Math.trunc(Number(value))
  if (!Number.isFinite(n) || n < 1) return 1
  if (n > BLOFIN_GUIDE_STEP_COUNT) return BLOFIN_GUIDE_STEP_COUNT
  return n
}

/** 모션 줄이기(prefers-reduced-motion)에서는 자동 순환을 끈다 — 직접 조작만. */
export function guideAutoEnabled(prefersReducedMotion: boolean): boolean {
  return !prefersReducedMotion
}

/**
 * 이미 연동된 상태(연동됨 · 카드 보기)면 가이드를 접어 두고 `발급 방법 보기` 토글로 연다.
 * 입력 폼이 열려 있을 때(미연동 · 연동 정보 변경 · 다시 연동)는 바로 펼쳐 보여 준다.
 */
export function guideCollapsedByDefault(state: 'unlinked' | 'connected' | 'disconnected', editing: boolean): boolean {
  return state === 'connected' && !editing
}
