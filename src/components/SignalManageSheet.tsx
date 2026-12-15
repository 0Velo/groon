import { useEffect, useMemo, useState } from 'react'
import type { SignalItem, Ticker } from '../lib/types'
import type { CloseReason } from '../hooks/useFeed'
import { baseOf } from '../lib/symbols'
import { fmtInput, fmtPnl, fmtPrice, precisionFor } from '../lib/format'
import { pnlPct } from '../lib/signal'
import { Segmented } from './Segmented'
import { Sheet } from './Sheet'

interface SignalManageSheetProps {
  signal: SignalItem | null
  price: Ticker | undefined
  onClose: () => void
  onSaveLevels: (id: string, tp: number, sl: number) => Promise<boolean>
  onClosePosition: (id: string, closePrice: number, reason: CloseReason) => Promise<boolean>
}

function autoReason(signal: SignalItem, live: number | undefined): CloseReason {
  if (live === undefined) return 'manual'
  if (signal.side === 'long') {
    if (live >= signal.tp) return 'tp'
    if (live <= signal.sl) return 'sl'
  } else {
    if (live <= signal.tp) return 'tp'
    if (live >= signal.sl) return 'sl'
  }
  return 'manual'
}

/** Owner-only: edit TP/SL, or close the position (posts a close announcement). */
export function SignalManageSheet({ signal, price, onClose, onSaveLevels, onClosePosition }: SignalManageSheetProps) {
  const [tpText, setTpText] = useState('')
  const [slText, setSlText] = useState('')
  const [reason, setReason] = useState<CloseReason>('manual')
  const [confirmingClose, setConfirmingClose] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const live = price?.last
  const signalId = signal?.id ?? null

  useEffect(() => {
    if (!signal) return
    const precision = precisionFor(live ?? signal.entry)
    setTpText(fmtInput(signal.tp, precision))
    setSlText(fmtInput(signal.sl, precision))
    setReason(autoReason(signal, live))
    setConfirmingClose(false)
    setError(null)
    // Reset only when a different signal is opened, not on every tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signalId])

  const validation = useMemo(() => {
    if (!signal) return null
    const tp = Number(tpText)
    const sl = Number(slText)
    if (!Number.isFinite(tp) || tp <= 0) return '익절가를 입력해 주세요'
    if (!Number.isFinite(sl) || sl <= 0) return '손절가를 입력해 주세요'
    // 실제 거래소처럼 '지금 가격'을 기준으로 본다. 진입가를 기준으로 잠그면
    // 수익 중일 때 손절가를 진입가 위(본절·수익 보호)로 올릴 수 없다.
    //   수익 중: tp > 현재가 > sl  — 손절가를 진입가 위로 올려 이익을 지킨다
    //   손실 중: 현재가보다 먼 쪽에 목표·손절 — 본절 탈출 목표가(tp = 진입가)도 가능
    const ref = live ?? signal.entry
    const refLabel = live === undefined ? '진입가' : '현재가'
    if (signal.side === 'long' && !(tp > ref && ref > sl))
      return `롱은 익절가 > ${refLabel} > 손절가여야 해요`
    if (signal.side === 'short' && !(tp < ref && ref < sl))
      return `숏은 익절가 < ${refLabel} < 손절가여야 해요`
    return null
  }, [signal, tpText, slText, live])

  if (!signal) return null
  const precision = precisionFor(live ?? signal.entry)
  const pnl = pnlPct(signal, live)
  const levelsChanged = Number(tpText) !== signal.tp || Number(slText) !== signal.sl

  const save = async () => {
    if (validation || busy) return
    setBusy(true)
    try {
      if (await onSaveLevels(signal.id, Number(tpText), Number(slText))) onClose()
      else setError('수정하지 못했어요. 다시 시도해 주세요')
    } finally {
      setBusy(false)
    }
  }

  const closePosition = async () => {
    if (busy) return
    if (live === undefined) {
      setError('현재가를 불러온 뒤 종료할 수 있어요')
      return
    }
    setBusy(true)
    try {
      if (await onClosePosition(signal.id, live, reason)) onClose()
      else setError('종료하지 못했어요. 다시 시도해 주세요')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open title="내 타점 관리" layer={59} onClose={onClose}>
      <div className="manage-head">
        <span className="manage-symbol">{baseOf(signal.instId)}</span>
        <span className={`side-pill ${signal.side}`}>{signal.side === 'long' ? '롱' : '숏'}</span>
        <span className="manage-lev num">{signal.leverage}x</span>
        <span className={`manage-pnl num${pnl === null || Math.abs(pnl) < 0.05 ? '' : pnl > 0 ? ' up' : ' down'}`}>
          {fmtPnl(pnl)}
        </span>
      </div>
      <p className="sheet-hint">
        진입 {fmtPrice(signal.entry, precision)}
        {live === undefined ? '' : ` · 현재가 ${fmtPrice(live, precision)}`}
      </p>

      <div className="manage-fields">
        <div className="field">
          <label className="field-label" htmlFor="manage-tp">
            익절가 (TP)
          </label>
          <input
            id="manage-tp"
            className="field-input num"
            inputMode="decimal"
            value={tpText}
            onChange={(event) => {
              setTpText(event.target.value)
              setError(null)
            }}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="manage-sl">
            손절가 (SL)
          </label>
          <input
            id="manage-sl"
            className="field-input num"
            inputMode="decimal"
            value={slText}
            onChange={(event) => {
              setSlText(event.target.value)
              setError(null)
            }}
          />
        </div>
      </div>
      {validation ? (
        <p className="auth-form-error" role="alert">
          {validation}
        </p>
      ) : null}
      <button
        type="button"
        className="primary-btn"
        disabled={busy || !!validation || !levelsChanged}
        onClick={() => void save()}
      >
        익절/손절 저장
      </button>

      <h3 className="profile-recent-title">포지션 종료</h3>
      <Segmented
        label="종료 사유"
        options={[
          { value: 'tp', label: '익절' },
          { value: 'sl', label: '손절' },
          { value: 'manual', label: '수동 종료' },
        ]}
        value={reason}
        onChange={(next) => {
          setReason(next)
          setConfirmingClose(false)
        }}
      />
      <p className="sheet-hint">
        종료하면 현재가 {live === undefined ? '—' : fmtPrice(live, precision)} · 최종 수익률 {fmtPnl(pnl)}로
        고정되고, 피드에 종료 공지가 답장으로 올라갑니다.
      </p>
      {error ? (
        <p className="auth-form-error" role="alert">
          {error}
        </p>
      ) : null}
      {confirmingClose ? (
        <div className="manage-confirm">
          <button type="button" className="confirm-btn" disabled={busy} onClick={() => setConfirmingClose(false)}>
            취소
          </button>
          <button
            type="button"
            className="confirm-btn confirm-btn--danger"
            disabled={busy}
            onClick={() => void closePosition()}
          >
            {busy ? '종료 중…' : '정말 종료하기'}
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="danger-btn"
          disabled={busy || live === undefined}
          onClick={() => setConfirmingClose(true)}
        >
          포지션 종료
        </button>
      )}
    </Sheet>
  )
}
