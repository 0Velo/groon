/** 피드 훅이 주고받는 공개 타입. */
import type { FeedItem, QuoteRef, Side, SignalItem } from '../../lib/types'
import type { PreparedImage } from '../../lib/image'

export const CHAT_IMAGE_BUCKET = 'chat-images'

export type SignalDraft = Omit<
  SignalItem,
  'id' | 'kind' | 'author' | 'authorAvatar' | 'authorIsAdmin' | 'createdAt' | 'status' | 'closePrice' | 'closeReason' | 'closedAt'
>

export type CloseReason = 'manual' | 'tp' | 'sl'

/** 투표 시트가 넘기는 초안 — 선택지는 앞에서 2~4개로 잘라 온다. */
export interface PollDraft {
  question: string
  options: string[]
  /** ms epoch. 없으면 마감 없음. */
  endsAt?: number
}

/** 피드 훅이 화면에 돌려주는 상태와 동작. */
export interface FeedState {
  items: FeedItem[]
  name: string
  ready: boolean
  /** 서버 피드 조회가 실패해 로컬 폴백으로 떨어졌는가 — 조용한 안내 배너용(v0.6.7). */
  stale: boolean
  /** 피드를 서버에서 다시 읽는다(배너의 '다시 시도'). */
  reload: () => void
  /** Resolves false when sending failed (composer keeps text/preview). */
  sendChat: (text: string, image?: PreparedImage, quote?: QuoteRef) => Promise<boolean>
  shareSignal: (draft: SignalDraft) => Promise<boolean>
  /** 원클릭 따라타기 — 원글과 같은 타점을 내 것으로 올린다. 이미 따라탔으면 false. */
  copySignal: (source: SignalItem) => Promise<boolean>
  /** 투표 올리기 — 게스트면 로그인 시트를 띄우고 false. */
  createPoll: (draft: PollDraft) => Promise<boolean>
  rename: (name: string) => void
  /** Local mode: clears the stored feed and rebuilds the seed. Server mode: reloads the shared feed. */
  resetFeed: () => void
  /** Admin only (RLS enforces server-side): delete any feed item. */
  deleteItem: (id: string) => void
  /** Owner only (RLS): edit TP/SL of my open signal. */
  updateSignalLevels: (id: string, tp: number, sl: number) => Promise<boolean>
  /**
   * Owner only: 추가매수 — 추가 진입가와 비중(%)으로 평단을 다시 계산해 entry 를 올린다.
   * 열린 포지션에서만.
   */
  addToPosition: (id: string, addPrice: number, addPercent: number) => Promise<boolean>
  /** Owner only: 레버리지 변경(1~100) — 열린 포지션에서만. */
  changeLeverage: (id: string, leverage: number) => Promise<boolean>
  /**
   * Owner only: 스위칭 — 현재가로 이 포지션을 종료하고, 반대 방향으로 같은 종목·레버리지의
   * 새 타점을 올린다(목표·손절은 기존 거리 비율을 옮겨 계산).
   */
  switchSignal: (id: string, live: number) => Promise<boolean>
  /** Owner only: close my signal + post a close announcement reply. */
  closeSignal: (id: string, closePrice: number, reason: CloseReason, switchTo?: Side) => Promise<boolean>
}
