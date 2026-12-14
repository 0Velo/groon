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
