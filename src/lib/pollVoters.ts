/**
 * v0.17.3 — 관리자 전용 투표 참여자 명단.
 * poll_votes 행(poll_id · user_id · option_index · created_at)에 public_profiles 의
 * 닉네임·사진을 붙여 poll 별로 묶는다. 화면 없이 검증할 수 있도록 순수 함수로 둔다.
 */
import type { PollVoter } from './types'

export interface PollVoteRow {
  poll_id: string
  user_id: string
  option_index: number
  created_at?: string | null
}

export interface PollVoterProfile {
  nickname?: string | null
  avatarUrl?: string | null
}

/** poll_id → 투표한 순서(created_at 오름차순)의 참여자 목록. */
export function groupPollVoters(
  rows: PollVoteRow[],
  profiles: Record<string, PollVoterProfile>,
): Record<string, PollVoter[]> {
  const map: Record<string, PollVoter[]> = {}
  for (const row of rows) {
    if (!row || !row.poll_id || !row.user_id) continue
    if (typeof row.option_index !== 'number' || !Number.isFinite(row.option_index)) continue
    const profile = profiles[row.user_id]
    const parsed = row.created_at ? new Date(row.created_at).getTime() : 0
    const voter: PollVoter = {
      userId: row.user_id,
      optionIndex: row.option_index,
      createdAt: Number.isFinite(parsed) ? parsed : 0,
      name: typeof profile?.nickname === 'string' ? profile.nickname : '',
      avatarUrl: profile?.avatarUrl ?? null,
    }
    ;(map[row.poll_id] ??= []).push(voter)
  }
  for (const list of Object.values(map)) list.sort((a, b) => a.createdAt - b.createdAt)
  return map
}

/** 항목 index 별 참여자 목록 — 선택지 수(optionCount)만큼의 배열을 돌려준다. 범위 밖 표는 버린다. */
export function votersByOption(voters: PollVoter[] | undefined, optionCount: number): PollVoter[][] {
  const count = Number.isFinite(optionCount) && optionCount > 0 ? Math.floor(optionCount) : 0
  const out: PollVoter[][] = Array.from({ length: count }, () => [])
  for (const voter of voters ?? []) {
    if (voter.optionIndex >= 0 && voter.optionIndex < count) out[voter.optionIndex].push(voter)
  }
  return out
}
