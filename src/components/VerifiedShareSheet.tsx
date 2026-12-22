import { useEffect, useState } from 'react'
import { RefreshCw, ShieldCheck } from 'lucide-react'
import { Sheet } from './Sheet'
import { cn } from '../lib/format'
import { pushToast } from '../lib/toast'
import { TRADE_HIDDEN_SHARE_MESSAGE } from '../lib/privacy'
import { useTradePrivacy } from '../hooks/useTradePrivacy'
import {
  loadExchangeConnections,
  shareErrorMessage,
  shareVerifiedTrade,
  syncBloFinAccount,
} from '../lib/exchanges/blofinConnection'
import type { BloFinSyncSnapshot } from '../lib/exchanges/blofin'
import {
  fillTimeOf,
  verifiedShareFromFill,
  verifiedShareFromPosition,
  verifiedShareRequestOf,
  type VerifiedShareTarget,
} from '../lib/exchanges/verifiedShare'

interface VerifiedShareSheetProps {
  open: boolean
  onClose: () => void
  authed: boolean
  onRequireLogin?: () => void
  /** 블로핀 미연동 시 BloFinConnectSheet 열기. */
  onOpenConnect?: () => void
  /** 공유 성공 후 피드 새로고침 등. */
  onShared?: () => void
  layer?: number
}

/**
 * Groon v0.11.0 — `＋` 올리기 시트의 `실체결 포지션 불러오기`.
 * BloFin 에서 열린 포지션·최근 체결을 불러와 각 줄의 [실체결 공유] 1탭으로
 * 서버 검증(share_verified_trade)을 거쳐 피드에 실체결 타점을 올린다.
 */
export function VerifiedShareSheet({
  open,
  onClose,
  authed,
  onRequireLogin,
  onOpenConnect,
  onShared,
  layer = 70,
}: VerifiedShareSheetProps) {
  const [state, setState] = useState<'idle' | 'loading' | 'unconnected' | 'ready' | 'error'>('idle')
  const [snapshot, setSnapshot] = useState<BloFinSyncSnapshot | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [sharedKeys, setSharedKeys] = useState<string[]>([])
  // v0.12.2 — [내 실체결 내역 숨기기] 중이면 공유를 잠근다(서버도 trade_hidden 으로 거부).
  const tradePrivacy = useTradePrivacy(open && authed ? 'session' : null)

  const load = async () => {
    if (!authed) {
      setState('unconnected')
      return
    }
    setState('loading')
    const conns = await loadExchangeConnections()
    const conn = conns.find((item) => item.exchange === 'blofin') ?? null
    if (!conn || conn.status !== 'connected') {
      setState('unconnected')
      return
    }
    const result = await syncBloFinAccount()
    if (result.error || !result.snapshot) {
      setState('error')
      return
    }
    setSnapshot(result.snapshot)
    setState('ready')
  }

  useEffect(() => {
    if (!open) return
    setSharedKeys([])
    setBusyKey(null)
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, authed])

  const targets: VerifiedShareTarget[] = []
  if (snapshot) {
    for (const p of snapshot.positions) {
      const t = verifiedShareFromPosition(p)
      if (t) targets.push(t)
    }
    for (const f of snapshot.fills.slice(0, 8)) {
      const t = verifiedShareFromFill(f)
      if (t) targets.push(t)
    }
  }

  const share = async (target: VerifiedShareTarget) => {
    if (busyKey) return
    if (tradePrivacy.hidden) {
      pushToast(TRADE_HIDDEN_SHARE_MESSAGE, 'error')
      return
    }
    setBusyKey(target.key)
    const result = await shareVerifiedTrade(verifiedShareRequestOf(target))
    setBusyKey(null)
    if (result.error) {
      pushToast(shareErrorMessage(result.error), result.error === 'DUPLICATE' ? 'success' : 'error')
      if (result.error === 'DUPLICATE') setSharedKeys((prev) => (prev.includes(target.key) ? prev : [...prev, target.key]))
      return
    }
    setSharedKeys((prev) => (prev.includes(target.key) ? prev : [...prev, target.key]))
    const sent = result.push?.sent ?? 0
    pushToast(sent > 0 ? `실체결 타점을 공유했어요 · 팔로워 ${sent}명에게 알림` : '실체결 타점을 공유했어요', 'success')
    onShared?.()
  }

  return (
    <Sheet
      open={open}
      title="실체결 포지션 불러오기"
      onClose={onClose}
      layer={layer}
      footer={
        state === 'unconnected' ? (
          <div className="sheet-footer-inner">
            <button
              type="button"
              className="primary-btn"
              data-vshare-connect
              onClick={() => {
                onClose()
                if (authed) onOpenConnect?.()
                else onRequireLogin?.()
              }}
            >
              {authed ? '블로핀 API 연동하기' : '디스코드로 로그인'}
            </button>
          </div>
        ) : state === 'ready' ? (
          <div className="sheet-footer-inner">
            <div className="sheet-status">
              BloFin 실제 포지션·체결만 <b>실체결</b> 배지와 함께 올라가요
            </div>
            <button type="button" className="ghost-btn vshare-refresh" onClick={() => void load()}>
              <RefreshCw size={13} strokeWidth={2.2} aria-hidden="true" />
              불러오기 새로고침
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="vshare-sheet" data-vshare-sheet>
        {state === 'ready' && tradePrivacy.hidden ? (
          <div className="vshare-private" data-vshare-private role="status">
            현재 실체결 숨김 중 — 공개로 전환 후 공유 가능
          </div>
        ) : null}
        {state === 'loading' || state === 'idle' ? (
          <p className="comments-empty">블로핀에서 실제 포지션·체결을 불러오는 중…</p>
        ) : null}

        {state === 'unconnected' ? (
          <div className="vshare-empty" data-vshare-unconnected>
            <span className="vshare-empty-icon" aria-hidden="true">
              <ShieldCheck size={20} strokeWidth={1.9} />
            </span>
            <b>블로핀 연동이 필요해요</b>
            <span>BloFin Read-Only API 를 연동하면 열린 포지션과 최근 체결을 1탭으로 실체결 공유할 수 있어요.</span>
          </div>
        ) : null}

        {state === 'error' ? (
          <div className="vshare-empty" role="alert">
            <b>블로핀에서 포지션을 불러오지 못했어요</b>
            <span>잠시 뒤 다시 시도해 주세요.</span>
            <button type="button" className="ghost-btn vshare-refresh" onClick={() => void load()}>
              <RefreshCw size={13} strokeWidth={2.2} aria-hidden="true" />
              다시 불러오기
            </button>
          </div>
        ) : null}

        {state === 'ready' && targets.length === 0 ? (
          <p className="comments-empty">지금 열린 포지션과 최근 체결이 없어요</p>
        ) : null}

        {state === 'ready' && targets.length > 0 ? (
          <div className="vshare-list" data-vshare-list>
            {targets.map((target) => {
              const done = sharedKeys.includes(target.key)
              const busy = busyKey === target.key
              return (
                <div className="vshare-row" key={target.key} data-vshare-row={target.source}>
                  <span className="vshare-icon" aria-hidden="true">
                    <ShieldCheck size={15} strokeWidth={2.1} />
                  </span>
                  <span className="vshare-main">
                    <b className="vshare-label">{target.label}</b>
                    <span className="vshare-sub num">
                      진입 {target.entry} · TP {target.tp} · SL {target.sl}
                      {target.source === 'fill' && snapshot?.fills.find((f) => String(f.tradeId) === target.tradeId)
                        ? ` · ${fillTimeLabel(fillTimeOf(snapshot!.fills.find((f) => String(f.tradeId) === target.tradeId)))}`
                        : ''}
                    </span>
                  </span>
                  <button
                    type="button"
                    className={cn('vshare-share-btn', done && 'is-done')}
                    data-vshare-share
                    disabled={busy || done}
                    onClick={() => void share(target)}
                  >
                    {busy ? '공유 중…' : done ? '공유됨' : '실체결 공유'}
                  </button>
                </div>
              )
            })}
          </div>
        ) : null}
      </div>
    </Sheet>
  )
}

function fillTimeLabel(ms: number | null): string {
  if (!ms) return ''
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())} 체결`
}
