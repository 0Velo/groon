/**
 * 좋아요(하트) 상태 관리 — v0.9.4.
 *
 * 중복 하트가 생기지 않게 하는 단일 규칙:
 *  · 좋아요를 누른 사람의 key(Supabase user_id · 로컬 모드는 닉네임)를 Set 으로만 보관한다.
 *    -> 같은 사람이 두 번 들어와도 카운트는 항상 1 (Set 중복 제거).
 *  · 같은 글에 요청이 날아가 있는 동안(in-flight)에는 추가 탭을 무시한다.
 *    -> 빠른 연타·더블클릭으로 INSERT/DELETE 가 겹쳐 나가지 않는다.
 *  · 낙관적 반영 후 실패하면 "내가 바꾼 그 key"만 되돌린다.
 *    -> 그 사이 다른 사람의 Realtime 반영이나 재조회 결과를 덮어쓰지 않는다.
 *  · Realtime INSERT/DELETE 는 add/delete 멱등이라, 내 에코·중복 이벤트·재연결이 와도 카운트가 안 뛴다.
 */

export interface LikeRow {
  item_id?: string | null
  user_id?: string | null
}

export interface LikeError {
  code?: string | null
  message?: string | null
}

export interface LikeResult {
  error: LikeError | null
}

/** 실제 저장소(Supabase REST 또는 로컬 localStorage)에 한 건을 쓰는 어댑터. */
export interface LikeTransport {
  insert(itemId: string, uid: string): Promise<LikeResult>
  remove(itemId: string, uid: string): Promise<LikeResult>
}

export interface ToggleOutcome {
  ok: boolean
  /** in-flight 잠금으로 이번 탭을 무시했는지 */
  ignored?: boolean
  error?: LikeError
}

/** itemId -> 좋아요 누른 사람 key 목록 (중복 없음) */
export type LikeMap = Record<string, string[]>

export interface LikeState {
  count: number
  mine: boolean
}

export type LikeListener = () => void

/** Postgres unique_violation — 이미 좋아요 행이 있다는 뜻이므로 성공으로 본다. */
export const DUPLICATE_KEY = '23505'

export function uniqueLikers(keys: Iterable<string>): string[] {
  return [...new Set(keys)]
}

export function likeStateOf(likers: Iterable<string> | undefined, viewerKey: string | null): LikeState {
  const set = new Set(likers ?? [])
  return { count: set.size, mine: !!viewerKey && set.has(viewerKey) }
}

/** 서버 행 목록을 itemId 별 Set 으로 묶는다 — 같은 (item_id, user_id) 행이 중복돼 와도 한 번만 센다. */
export function groupLikeRows(rows: readonly LikeRow[]): Map<string, Set<string>> {
  const grouped = new Map<string, Set<string>>()
  for (const row of rows) {
    const itemId = row?.item_id
    const uid = row?.user_id
    if (typeof itemId !== 'string' || !itemId || typeof uid !== 'string' || !uid) continue
    let set = grouped.get(itemId)
    if (!set) {
      set = new Set()
      grouped.set(itemId, set)
    }
    set.add(uid)
  }
  return grouped
}

export class LikeBook {
  private sets = new Map<string, Set<string>>()
  private pending = new Set<string>()
  private version = 0
  private cached: { version: number; value: LikeMap } | null = null
  private listeners = new Set<LikeListener>()

  subscribe = (listener: LikeListener): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** React useSyncExternalStore 용 — 바뀔 때만 새 객체를 돌려준다. */
  getSnapshot = (): LikeMap => {
    if (!this.cached || this.cached.version !== this.version) {
      const out: LikeMap = {}
      for (const [itemId, set] of this.sets) out[itemId] = [...set]
      this.cached = { version: this.version, value: out }
    }
    return this.cached.value
  }

  isPending(itemId: string): boolean {
    return this.pending.has(itemId)
  }

  likersOf(itemId: string): string[] {
    return [...(this.sets.get(itemId) ?? [])]
  }

  private touch(): void {
    this.version += 1
    for (const listener of [...this.listeners]) listener()
  }

  private setFor(itemId: string): Set<string> {
    let set = this.sets.get(itemId)
    if (!set) {
      set = new Set()
      this.sets.set(itemId, set)
    }
    return set
  }

  /**
   * 서버(또는 로컬) 스냅샷을 반영한다.
   * 행이 중복돼 와도 Set 이 합치고, 요청이 날아가 있는 글은 낙관적 상태를 유지한다.
   */
  replaceFromRows(rows: readonly LikeRow[], itemIds: readonly string[]): void {
    const grouped = groupLikeRows(rows)
    let changed = false
    for (const id of new Set(itemIds)) {
      if (this.pending.has(id)) continue
      const server = grouped.get(id) ?? new Set<string>()
      const cur = this.sets.get(id)
      const same = !!cur && cur.size === server.size && [...server].every((key) => cur.has(key))
      if (same) continue
      this.sets.set(id, new Set(server))
      changed = true
    }
    if (changed) this.touch()
  }

  /** Realtime INSERT — 같은 사용자가 여러 번 와도 한 번만 센다. */
  addRemoteLiker(itemId: string, uid: string): void {
    if (!itemId || !uid) return
    const set = this.setFor(itemId)
    if (set.has(uid)) return
    set.add(uid)
    this.touch()
  }

  /** Realtime DELETE — 없는 사용자를 지워도 카운트가 내려가지 않는다. */
  removeRemoteLiker(itemId: string, uid: string): void {
    if (!itemId || !uid) return
    const set = this.sets.get(itemId)
    if (!set || !set.delete(uid)) return
    this.touch()
  }

  /**
   * 하트 토글.
   *  · 같은 글에 요청이 진행 중이면 무시(ignored: true) — 연타로 중복 요청이 나가지 않는다.
   *  · 낙관적으로 먼저 반영하고, 실패하면 본인 key 만 되돌린다.
   *  · INSERT 가 23505(이미 있음)면 중복 행을 만들지 않고 성공으로 처리한다.
   */
  async toggle(itemId: string, uid: string, transport: LikeTransport): Promise<ToggleOutcome> {
    if (!itemId || !uid) return { ok: false, ignored: false }
    if (this.pending.has(itemId)) return { ok: false, ignored: true }
    this.pending.add(itemId)
    const set = this.setFor(itemId)
    const wasLiked = set.has(uid)
    const wantLiked = !wasLiked
    if (wantLiked) set.add(uid)
    else set.delete(uid)
    this.touch()

    let error: LikeError | null = null
    try {
      const res = wantLiked ? await transport.insert(itemId, uid) : await transport.remove(itemId, uid)
      error = res?.error ?? null
    } catch (e) {
      error = { message: e instanceof Error ? e.message : String(e) }
    }
    if (wantLiked && String(error?.code ?? '') === DUPLICATE_KEY) error = null

    this.pending.delete(itemId)
    if (error) {
      const cur = this.setFor(itemId)
      if (wantLiked) cur.delete(uid)
      else cur.add(uid)
      this.touch()
      return { ok: false, ignored: false, error }
    }
    return { ok: true, ignored: false }
  }
}
