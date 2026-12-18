/**
 * 피드(채팅) 스크롤·입력 보조 순수 로직 — DOM 없이 단위 테스트한다.
 *
 * FeedScreen 이 쓰는 판단을 여기 모아 둔다:
 *  · 지금 맨 아래에 붙어 있는가 (스크롤 이탈 판정)
 *  · 새 항목이 왔을 때 맨 아래로 내릴지 / "새 글 보기"만 띄울지
 *  · 한글 IME 조합 중의 Enter 를 전송으로 오인하지 않는가
 *  · 전송 실패 시 입력 내용을 어떻게 되돌리는가
 */

/** 스크롤 지표 — HTMLElement 의 해당 속성과 같은 모양. */
export interface ScrollMetrics {
  scrollHeight: number
  scrollTop: number
  clientHeight: number
}

/** 맨 아래로 "붙어 있다"고 보는 여유(px). 이보다 멀면 사용자가 위로 올린 것이다. */
export const STICK_THRESHOLD = 96

/** 맨 아래까지 남은 거리(px). 0 이면 완전히 맨 아래. */
export function distanceFromBottom(m: ScrollMetrics): number {
  return Math.max(0, m.scrollHeight - m.scrollTop - m.clientHeight)
}

/** 현재 위치가 맨 아래 부근인가. 스크롤 중 이탈 판정에 쓴다. */
export function isNearBottom(m: ScrollMetrics, threshold = STICK_THRESHOLD): boolean {
  return distanceFromBottom(m) < threshold
}

/** 맨 아래에 닿는 scrollTop 값. */
export function bottomScrollTop(m: Pick<ScrollMetrics, 'scrollHeight' | 'clientHeight'>): number {
  return Math.max(0, m.scrollHeight - m.clientHeight)
}

export interface FreshSplit<T extends { id: string; author: string }> {
  /** 이전 목록에 없던 새 항목. 첫 로드(이전 목록이 비어 있음)에선 비어 있다. */
  fresh: T[]
  /** 빈 상태에서 첫 목록이 도착한 순간 — 무조건 맨 아래로 내린다. */
  isFirstLoad: boolean
  /** 새 항목 중 내가 쓴 것이 있는가 — 있으면 무조건 맨 아래로. */
  ownFresh: boolean
}

/** 이전 id 집합과 현재 목록을 비교해 새 항목·첫 로드·내 글 여부를 가른다. */
export function splitFresh<T extends { id: string; author: string }>(
  prevIds: ReadonlySet<string>,
  items: readonly T[],
  myName: string,
): FreshSplit<T> {
  if (prevIds.size === 0) {
    return { fresh: [], isFirstLoad: items.length > 0, ownFresh: false }
  }
  const fresh = items.filter((item) => !prevIds.has(item.id))
  return {
    fresh,
    isFirstLoad: false,
    ownFresh: fresh.some((item) => item.author === myName),
  }
}

/** 새 항목이 왔을 때 취할 스크롤 동작. */
export type ScrollAction = 'none' | 'pin' | 'notify'

export function scrollActionFor(opts: {
  isFirstLoad: boolean
  freshCount: number
  ownFresh: boolean
  /** 지금 맨 아래에 붙어 있었는가. */
  stuckToBottom: boolean
}): ScrollAction {
  if (opts.isFirstLoad) return 'pin'
  if (opts.freshCount === 0) return 'none'
  // 내 글은 어디를 보고 있었든 맨 아래로. 남의 글은 이미 맨 아래일 때만 따라 내려가고,
  // 위에서 예전 채팅을 읽는 중이면 끌어내리지 않고 "새 글 보기"만 띄운다.
  if (opts.ownFresh || opts.stuckToBottom) return 'pin'
  return 'notify'
}

/** 한글 IME 조합 중 Enter 인가 — 이때는 전송하지 않고 조합 확정만 기다린다. */
export function shouldIgnoreEnterForIme(event: {
  key: string
  isComposing?: boolean
  keyCode?: number
}): boolean {
  if (event.key !== 'Enter') return false
  return event.isComposing === true || event.keyCode === 229
}

/**
 * 전송 실패 후 복원할 입력값. 그 사이 사용자가 새로 입력한 게 있으면 그걸
 * 덮어쓰지 않고, 비어 있을 때만 보내려던 내용을 되돌려 준다.
 */
export function restoreAfterFailedSend(current: string, sent: string): string {
  return current.length > 0 ? current : sent
}
