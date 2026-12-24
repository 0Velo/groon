/**
 * Open-dialog stack so Escape closes only the top-most layer
 * (settings sheet → profile sheet → auth → confirm, in opening order).
 */
const stack: string[] = []

export function pushLayer(id: string): void {
  stack.push(id)
}

export function popLayer(id: string): void {
  const index = stack.lastIndexOf(id)
  if (index >= 0) stack.splice(index, 1)
}

export function isTopLayer(id: string): boolean {
  return stack[stack.length - 1] === id
}

/** v0.18.2 — 지금 열려 있는 시트/모달이 하나라도 있는지 (첫 진입 배너 모달 노출 가드). */
export function hasOpenLayer(): boolean {
  return stack.length > 0
}
