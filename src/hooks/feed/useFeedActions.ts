/** 피드 동작 — 채팅·타점 공유/관리·투표·따라타기·삭제. */
import { useCallback, type MutableRefObject } from 'react'
import type { ChatItem, FeedItem, PollItem, QuoteRef, Side, SignalItem, Ticker } from '../../lib/types'
import { ensureFeedNickname } from '../../lib/auth'
import { newId } from '../../lib/store'
import { supabase } from '../../lib/supabase'
import type { PreparedImage } from '../../lib/image'
import { baseOf } from '../../lib/symbols'
import { averageEntry, copyNote, isCopyOf, isOpenSignal, pnlPct, switchLevels } from '../../lib/signal'
import { precisionFor, roundTo, fmtPnl } from '../../lib/format'
import { CHAT_IMAGE_BUCKET, type CloseReason, type PollDraft, type SignalDraft } from './types'
import { describeError, hasServerSession, notifyError, requestLogin } from './errors'

export interface FeedActionDeps {
  name: string
  append: (item: FeedItem) => void
  removeItem: (id: string) => void
  replaceItem: (next: FeedItem) => void
  mergeItems: (incoming: FeedItem[]) => void
  itemsRef: MutableRefObject<FeedItem[]>
  pricesRef: MutableRefObject<Record<string, Ticker>>
  authorAvatarRef: MutableRefObject<string | null>
  authorIsAdminRef: MutableRefObject<boolean>
}

export function useFeedActions({
  name,
  append,
  removeItem,
  replaceItem,
  mergeItems,
  itemsRef,
  pricesRef,
  authorAvatarRef,
  authorIsAdminRef,
}: FeedActionDeps) {
  const sendChat = useCallback(
    async (text: string, image?: PreparedImage, quote?: QuoteRef): Promise<boolean> => {
      const trimmed = text.trim().slice(0, 280)
      if (!trimmed && !image) return false
      const item: ChatItem = {
        id: newId(),
        kind: 'chat',
        author: name,
        authorAvatar: authorAvatarRef.current ?? undefined,
        authorIsAdmin: authorIsAdminRef.current || undefined,
        text: trimmed,
        // Optimistic preview; swapped for the public URL after upload.
        imageUrl: image?.dataUrl,
        quote: quote ? { ...quote, text: quote.text.slice(0, 120) } : undefined,
        createdAt: Date.now(),
      }

      if (!supabase) {
        // Local mode keeps the (compressed) data URL in localStorage.
        // Guard the ~5MB storage quota so one photo cannot break the feed.
        if (image && image.dataUrl.length > 1_500_000) {
          notifyError('사진이 너무 커서 이 기기에 저장할 수 없어요')
          return false
        }
        append(item)
        return true
      }

      append(item)
      let storagePath: string | null = null
      try {
        // 세션이 없거나 만료됐으면 서버에 보내기 전에 로그인으로 안내한다
        // (RLS 가 막으면 화면에는 영문 정책 문구만 남았다).
        const { data: sessionData } = await supabase.auth.getSession()
        if (!sessionData.session) {
          removeItem(item.id)
          notifyError('디스코드로 먼저 로그인해 주세요')
          requestLogin()
          return false
        }
        // 첫 로그인 직후엔 토큰의 nickname 이 아직 없거나 끝에 공백이 붙어 있다.
        // RLS 가 토큰을 그대로 비교하므로, 보내기 전에 맞춰 두는 편이 빠르다.
        await ensureFeedNickname(item.author)
        let imageUrl: string | null = null
        if (image) {
          const { data: userData, error: userError } = await supabase.auth.getUser()
          if (userError || !userData.user) throw new Error('로그인이 필요해요')
          storagePath = `${userData.user.id}/${item.id}.${image.ext}`
          const { error: uploadError } = await supabase.storage
            .from(CHAT_IMAGE_BUCKET)
            .upload(storagePath, image.blob, { contentType: image.blob.type, upsert: false })
          if (uploadError) throw uploadError
          imageUrl = supabase.storage.from(CHAT_IMAGE_BUCKET).getPublicUrl(storagePath).data.publicUrl
        }
        const payload = {
          id: item.id,
          kind: 'chat',
          author: item.author,
          author_avatar: item.authorAvatar ?? null,
          author_is_admin: item.authorIsAdmin === true,
          text: item.text || null,
          image_url: imageUrl,
        }
        const withQuote = item.quote
          ? {
              ...payload,
              reply_to_id: item.quote.id,
              reply_to_author: item.quote.author,
              reply_to_text: item.quote.text.slice(0, 120),
            }
          : payload
        let { error } = await supabase.from('feed_items').insert(withQuote)
        if (error && item.quote) {
          // reply_* columns may not be migrated yet: keep the message, drop the
          // server-side quote instead of failing the send.
          const retry = await supabase.from('feed_items').insert(payload)
          error = retry.error
        }
        if (error && describeError(error).transient) {
          // 네트워크가 잠깐 끊긴 경우: 한 번만 다시 보낸다(그래도 안 되면 사유를 보여 준다).
          await new Promise((resolve) => window.setTimeout(resolve, 700))
          const retry = await supabase.from('feed_items').insert(item.quote ? withQuote : payload)
          error = retry.error
          if (error && item.quote) {
            const plain = await supabase.from('feed_items').insert(payload)
            error = plain.error
          }
          // 앞 시도가 서버에는 이미 들어갔을 수 있다(응답만 유실) — 중복 키는 성공으로 본다.
          if ((error as { code?: string } | null)?.code === '23505') error = null
        }
        if (error && describeError(error).auth) {
          // 로그인은 되어 있는데 RLS(42501)가 막았다: 토큰의 닉네임을 맞추고 **한 번만**
          // 다시 보낸다. 여기서 로그인 시트를 다시 띄우지 않는 것이 이 버그의 핵심 수정.
          const repaired = await ensureFeedNickname(item.author)
          if (repaired) {
            const again = await supabase.from('feed_items').insert(item.quote ? withQuote : payload)
            let againError = again.error
            if (againError && item.quote) {
              againError = (await supabase.from('feed_items').insert(payload)).error
            }
            if ((againError as { code?: string } | null)?.code === '23505') againError = null
            error = againError
          }
        }
        if (error) throw error
        if (imageUrl) replaceItem({ ...item, imageUrl })
        return true
      } catch (error) {
        removeItem(item.id)
        if (storagePath) {
          void supabase.storage.from(CHAT_IMAGE_BUCKET).remove([storagePath]).catch(() => undefined)
        }
        const failure = describeError(error)
        // 이미 로그인한 사람에게 로그인 시트를 또 띄우지 않는다 —
        // 세션이 실제로 사라졌을 때(만료·로그아웃)만 로그인으로 안내한다.
        if (failure.relogin || (failure.auth && !(await hasServerSession()))) requestLogin()
        notifyError(`메시지를 보내지 못했어요: ${failure.text}`)
        return false
      }
    },
    [append, name, removeItem, replaceItem],
  )

  const shareSignal = useCallback(
    async (draft: SignalDraft): Promise<boolean> => {
      const item: SignalItem = {
        ...draft,
        note: draft.note.slice(0, 60),
        leverage: Math.min(100, Math.max(1, Math.round(draft.leverage))),
        id: newId(),
        kind: 'signal',
        author: name,
        authorAvatar: authorAvatarRef.current ?? undefined,
        authorIsAdmin: authorIsAdminRef.current || undefined,
        createdAt: Date.now(),
      }
      append(item)
      if (!supabase) return true
      const { error } = await supabase.from('feed_items').insert({
        id: item.id,
        kind: 'signal',
        author: item.author,
        author_avatar: item.authorAvatar ?? null,
        author_is_admin: item.authorIsAdmin === true,
        inst_id: item.instId,
        side: item.side,
        entry: item.entry,
        tp: item.tp,
        sl: item.sl,
        leverage: item.leverage,
        note: item.note,
      })
      if (!error) return true
      removeItem(item.id)
      notifyError(`타점을 공유하지 못했어요: ${error.message}`)
      return false
    },
    [append, name, removeItem],
  )

  /**
   * 투표 올리기 — 채팅과 같은 게이트: 세션이 없으면 로그인 시트를 띄우고
   * 실패하면 낙관적 카드를 거둔다. 서버는 feed_items_guard_poll 트리거가
   * 선택지 개수·길이·마감 시점을 다시 검증한다.
   */
  const createPoll = useCallback(
    async (draft: PollDraft): Promise<boolean> => {
      const question = draft.question.trim().slice(0, 120)
      const options = draft.options
        .map((option) => option.trim().slice(0, 30))
        .filter((option) => option.length > 0)
        .slice(0, 4)
      if (!question || options.length < 2) return false
      const item: PollItem = {
        id: newId(),
        kind: 'poll',
        author: name,
        authorAvatar: authorAvatarRef.current ?? undefined,
        authorIsAdmin: authorIsAdminRef.current || undefined,
        question,
        options,
        endsAt: draft.endsAt,
        createdAt: Date.now(),
      }
      if (!supabase) {
        append(item)
        return true
      }
      append(item)
      try {
        const { data: sessionData } = await supabase.auth.getSession()
        if (!sessionData.session) {
          removeItem(item.id)
          notifyError('디스코드로 먼저 로그인해 주세요')
          requestLogin()
          return false
        }
        await ensureFeedNickname(item.author)
        const { error } = await supabase.from('feed_items').insert({
          id: item.id,
          kind: 'poll',
          author: item.author,
          author_avatar: item.authorAvatar ?? null,
          author_is_admin: item.authorIsAdmin === true,
          poll_question: item.question,
          poll_options: item.options,
          poll_ends_at: item.endsAt ? new Date(item.endsAt).toISOString() : null,
        })
        if (error) throw error
        return true
      } catch (error) {
        removeItem(item.id)
        const failure = describeError(error)
        if (failure.relogin || (failure.auth && !(await hasServerSession()))) requestLogin()
        notifyError(`투표를 올리지 못했어요: ${failure.text}`)
        return false
      }
    },
    [append, name, removeItem],
  )

  /**
   * 따라타기 — 폼 없이 같은 종목·방향·레버리지·목표가·손절가로 바로 올린다.
   * 진입가는 **지금 시도**를 써서 지금부터 따라가는 기록이 되게 하고(현재가가
   * 손절~목표 사이에 있을 때만 — 이미 선을 넘어 있으면 원글 진입가를 그대로), 메모의
   * `@원작자 타점 따라타기` 표식으로 같은 원글을 두 번 올릴 수 없게 한다.
   */
  const copySignal = useCallback(
    async (source: SignalItem): Promise<boolean> => {
      if (!isOpenSignal(source) || source.author === name) return false
      const already = itemsRef.current.some(
        (item): item is SignalItem =>
          item.kind === 'signal' && item.author === name && isOpenSignal(item) && isCopyOf(item, source),
      )
      if (already) return false
      const live = pricesRef.current[source.instId]?.last
      const inside =
        live !== undefined &&
        live > 0 &&
        (source.side === 'long'
          ? live > source.sl && live < source.tp
          : live < source.sl && live > source.tp)
      return shareSignal({
        instId: source.instId,
        side: source.side,
        entry: inside ? roundTo(live, precisionFor(live)) : source.entry,
        tp: source.tp,
        sl: source.sl,
        leverage: source.leverage,
        note: copyNote(source.author),
      })
    },
    [name, shareSignal],
  )

  const deleteItem = useCallback(
    (id: string) => {
      const removed = itemsRef.current.find((item) => item.id === id)
      removeItem(id)
      const client = supabase
      if (!client) return
      void client
        .from('feed_items')
        .delete()
        .eq('id', id)
        .then(({ error }) => {
          if (error) {
            if (removed) mergeItems([removed])
            notifyError(`삭제하지 못했어요: ${error.message}`)
            return
          }
          // Best-effort: drop the uploaded photo with its chat row.
          if (removed?.kind === 'chat' && removed.imageUrl) {
            const marker = `/storage/v1/object/public/${CHAT_IMAGE_BUCKET}/`
            const at = removed.imageUrl.indexOf(marker)
            if (at >= 0) {
              const path = decodeURIComponent(removed.imageUrl.slice(at + marker.length))
              void client.storage.from(CHAT_IMAGE_BUCKET).remove([path]).catch(() => undefined)
            }
          }
        })
    },
    [mergeItems, removeItem],
  )

  const updateSignalLevels = useCallback(
    async (id: string, tp: number, sl: number): Promise<boolean> => {
      const target = itemsRef.current.find(
        (item): item is SignalItem => item.kind === 'signal' && item.id === id,
      )
      if (!target || target.status === 'closed') return false
      const updated: SignalItem = { ...target, tp, sl }
      replaceItem(updated)
      if (!supabase) return true
      const { error } = await supabase.from('feed_items').update({ tp, sl }).eq('id', id)
      if (error) {
        replaceItem(target)
        notifyError(`익절/손절을 수정하지 못했어요: ${error.message}`)
        return false
      }
      return true
    },
    [replaceItem],
  )

  /**
   * 열린 포지션의 진입가·레버리지를 서버에 반영한다. 화면을 먼저 고쳐 두고
   * 실패하면 원래 값으로 되돌린다 — 카드의 수익률이 곰바로 새 평단을 따른다.
   */
  const patchPosition = useCallback(
    async (
      id: string,
      patch: Partial<Pick<SignalItem, 'entry' | 'leverage'>>,
      failureText: string,
    ): Promise<boolean> => {
      const target = itemsRef.current.find(
        (item): item is SignalItem => item.kind === 'signal' && item.id === id,
      )
      if (!target || target.status === 'closed') return false
      const updated: SignalItem = { ...target, ...patch }
      replaceItem(updated)
      if (!supabase) return true
      const { error } = await supabase.from('feed_items').update(patch).eq('id', id)
      if (error) {
        replaceItem(target)
        notifyError(`${failureText}: ${error.message}`)
        return false
      }
      return true
    },
    [replaceItem],
  )

  const addToPosition = useCallback(
    async (id: string, addPrice: number, addPercent: number): Promise<boolean> => {
      const target = itemsRef.current.find(
        (item): item is SignalItem => item.kind === 'signal' && item.id === id,
      )
      if (!target || target.status === 'closed') return false
      if (!(addPrice > 0) || !(addPercent > 0)) return false
      const precision = precisionFor(addPrice)
      const entry = roundTo(averageEntry(target.entry, addPrice, addPercent), precision)
      if (!(entry > 0)) return false
      return patchPosition(id, { entry }, '평단을 반영하지 못했어요')
    },
    [patchPosition],
  )

  const changeLeverage = useCallback(
    async (id: string, leverage: number): Promise<boolean> => {
      const target = itemsRef.current.find(
        (item): item is SignalItem => item.kind === 'signal' && item.id === id,
      )
      if (!target || target.status === 'closed') return false
      const next = Math.min(100, Math.max(1, Math.round(leverage)))
      if (!Number.isFinite(next) || next === target.leverage) return false
      return patchPosition(id, { leverage: next }, '레버리지를 바꾸지 못했어요')
    },
    [patchPosition],
  )

  const closeSignal = useCallback(
    async (id: string, closePrice: number, reason: CloseReason, switchTo?: Side): Promise<boolean> => {
      const target = itemsRef.current.find(
        (item): item is SignalItem => item.kind === 'signal' && item.id === id,
      )
      if (!target || target.status === 'closed' || !(closePrice > 0)) return false
      const closedAt = Date.now()
      const closed: SignalItem = {
        ...target,
        status: 'closed',
        closePrice,
        closeReason: reason,
        closedAt,
      }
      const pnl = pnlPct(target, closePrice)
      const reasonLabel = reason === 'tp' ? '익절' : reason === 'sl' ? '손절' : '수동 종료'
      const sideLabel = target.side === 'long' ? '롱' : '숏'
      const announcement: ChatItem = {
        id: newId(),
        kind: 'chat',
        author: name,
        authorAvatar: authorAvatarRef.current ?? undefined,
        authorIsAdmin: authorIsAdminRef.current || undefined,
        // 스위칭은 종료와 반대 타점이 한 번에 생기는 일이라, 공지에도 그 사실을 남긴다.
        text: switchTo
          ? `포지션 스위칭 · ${baseOf(target.instId)} ${sideLabel} → ${switchTo === 'long' ? '롱' : '숏'} ${fmtPnl(pnl)}`
          : `포지션 종료 · ${baseOf(target.instId)} ${sideLabel} ${fmtPnl(pnl)} (${reasonLabel})`,
        replyTo: target.id,
        createdAt: closedAt,
      }
      replaceItem(closed)
      append(announcement)
      if (!supabase) return true
      try {
        const { error } = await supabase
          .from('feed_items')
          .update({
            status: 'closed',
            close_price: closePrice,
            close_reason: reason,
            closed_at: new Date(closedAt).toISOString(),
          })
          .eq('id', id)
        if (error) throw error
        const { error: announceError } = await supabase.from('feed_items').insert({
          id: announcement.id,
          kind: 'chat',
          author: announcement.author,
          author_avatar: announcement.authorAvatar ?? null,
          author_is_admin: announcement.authorIsAdmin === true,
          text: announcement.text,
          reply_to: announcement.replyTo,
        })
        if (announceError) throw announceError
        return true
      } catch (error) {
        replaceItem(target)
        removeItem(announcement.id)
        const failure = describeError(error)
        if (failure.relogin) requestLogin()
        notifyError(`포지션을 종료하지 못했어요: ${failure.text}`)
        return false
      }
    },
    [append, name, removeItem, replaceItem],
  )

  /**
   * 스위칭(롱 ↔ 숏) — 지금 가격으로 이 포지션을 종료하고, 바로 반대 방향으로 새 타점을
   * 올린다. 종목·레버리지는 그대로, 목표·손절은 기존 거리 비율을 새 진입가에 옮긴다.
   * 종료가 됐는데 새 타점이 실패하면 그 사실을 따로 알린다(되돌리지 않고 상태를 밝힌다).
   */
  const switchSignal = useCallback(
    async (id: string, live: number): Promise<boolean> => {
      const target = itemsRef.current.find(
        (item): item is SignalItem => item.kind === 'signal' && item.id === id,
      )
      if (!target || target.status === 'closed' || !(live > 0)) return false
      const nextSide: Side = target.side === 'long' ? 'short' : 'long'
      const precision = precisionFor(live)
      const entry = roundTo(live, precision)
      const levels = switchLevels(entry, nextSide, target.entry, target.tp, target.sl, precision)
      if (!(levels.tp > 0) || !(levels.sl > 0)) return false
      const closed = await closeSignal(id, live, 'manual', nextSide)
      if (!closed) return false
      const posted = await shareSignal({
        instId: target.instId,
        side: nextSide,
        entry,
        tp: levels.tp,
        sl: levels.sl,
        leverage: target.leverage,
        note: `${target.side === 'long' ? '롱' : '숏'} → ${nextSide === 'long' ? '롱' : '숏'} 스위칭`,
      })
      if (!posted) notifyError('기존 포지션은 종료됐어요. 반대 타점은 올리지 못했어요')
      return posted
    },
    [closeSignal, shareSignal],
  )

  return {
    sendChat,
    shareSignal,
    copySignal,
    createPoll,
    deleteItem,
    updateSignalLevels,
    addToPosition,
    changeLeverage,
    closeSignal,
    switchSignal,
  }
}
