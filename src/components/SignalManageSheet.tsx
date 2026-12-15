import { useEffect, useId, useMemo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { SignalItem, Ticker } from '../lib/types'
import type { CloseReason } from '../hooks/useFeed'
import { baseOf } from '../lib/symbols'
import { cn, fmtInput, fmtPnl, fmtPrice, precisionFor, roundTo } from '../lib/format'
import { ADD_PCT_PRESETS, MAX_ADD_PCT, averageEntry, pnlPct, switchLevels } from '../lib/signal'
import { Segmented } from './Segmented'
import { Sheet } from './Sheet'

interface SignalManageSheetProps {
  signal: SignalItem | null
  price: Ticker | undefined
  onClose: () => void
  onSaveLevels: (id: string, tp: number, sl: number) => Promise<boolean>
  onClosePosition: (id: string, closePrice: number, reason: CloseReason) => Promise<boolean>
  /** 추가매수 — 추가 진입가·비중으로 평단을 다시 계산한다. */
  onAddPosition: (id: string, addPrice: number, addPercent: number) => Promise<boolean>
  /** 레버리지 변경(1~100). */
  onChangeLeverage: (id: string, leverage: number) => Promise<boolean>
  /** 스위칭 — 현재가로 종료하고 반대 방향으로 새 타점을 올린다. */
  onSwitch: (id: string, live: number) => Promise<boolean>
}

type Tool = 'add' | 'leverage' | 'switch'

const LEV_PRESETS = [3, 5, 10, 20, 50]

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

function sideLabel(side: SignalItem['side']): string {
  return side === 'long' ? '롱' : '숏'
}

/**
 * Owner-only: 익절/손절 수정 · 추가매수(평단 재계산) · 레버리지 변경 · 스위칭 · 포지션 종료.
 * 도구는 접이식 한 줄로 두어 시트가 길어지지 않게 하고, 펼친 하나만 폼을 보여 준다.
 */
export function SignalManageSheet({
  signal,
  price,
  onClose,
  onSaveLevels,
  onClosePosition,
  onAddPosition,
  onChangeLeverage,
  onSwitch,
}: SignalManageSheetProps) {
  const [tpText, setTpText] = useState('')
  const [slText, setSlText] = useState('')
  const [reason, setReason] = useState<CloseReason>('manual')
  const [confirmingClose, setConfirmingClose] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [tool, setTool] = useState<Tool | null>(null)
  const [toolError, setToolError] = useState<string | null>(null)
  const [addPriceText, setAddPriceText] = useState('')
  const [addPctText, setAddPctText] = useState('100')
  const [levText, setLevText] = useState('10')
  const [confirmingSwitch, setConfirmingSwitch] = useState(false)

  const addId = useId()
  const levId = useId()
  const switchId = useId()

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
    setTool(null)
    setToolError(null)
    setAddPriceText(fmtInput(live ?? signal.entry, precision))
    setAddPctText('100')
    setLevText(String(signal.leverage))
    setConfirmingSwitch(false)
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

  /* ---------------------------------------------------- 추가매수 미리보기 */
  const addPrice = Number(addPriceText)
  const rawPct = addPctText.trim().replace(/%/g, '')
  const addPct = Number(rawPct)
  const addPriceOk = Number.isFinite(addPrice) && addPrice > 0
  const addPctOk = Number.isFinite(addPct) && addPct > 0 && addPct <= MAX_ADD_PCT
  const newEntry = addPriceOk && addPctOk ? averageEntry(signal.entry, addPrice, addPct) : null
  const roundedEntry = newEntry === null ? null : roundTo(newEntry, precision)
  const entryMoved = roundedEntry !== null && Math.abs(roundedEntry - signal.entry) > 1e-9
  const newEntryPnl = roundedEntry === null ? null : pnlPct({ ...signal, entry: roundedEntry }, live)
  const addError = !addPriceText.trim()
    ? '추가 진입가를 입력해 주세요'
    : !addPriceOk
      ? '추가 진입가를 확인해 주세요'
      : !addPctOk
        ? `추가 비중은 1~${MAX_ADD_PCT}% 사이로 입력해 주세요`
        : !entryMoved
          ? '지금 평단과 같아 바뀌는 값이 없어요'
          : null

  /* -------------------------------------------------- 레버리지 미리보기 */
  const levValue = Number(levText.trim())
  const levOk = Number.isFinite(levValue) && levValue >= 1 && levValue <= 100 && levValue === Math.round(levValue)
  const levPnl = levOk ? pnlPct({ ...signal, leverage: levValue }, live) : null
  const levError = !levText.trim()
    ? '레버리지를 입력해 주세요'
    : !levOk
      ? '레버리지는 1~100 사이 정수예요'
      : levValue === signal.leverage
        ? '지금과 같은 레버리지예요'
        : null

  /* ---------------------------------------------------- 스위칭 미리보기 */
  const nextSide = signal.side === 'long' ? 'short' : 'long'
  const switchEntry = live === undefined ? null : roundTo(live, precision)
  const switchPlan =
    switchEntry === null
      ? null
      : switchLevels(switchEntry, nextSide, signal.entry, signal.tp, signal.sl, precision)

  /* --------------------------------------------------------------- 동작 */
  const toggleTool = (next: Tool) => {
    setTool((prev) => (prev === next ? null : next))
    setToolError(null)
    setConfirmingSwitch(false)
  }

  const runTool = async (task: () => Promise<boolean>, failureText: string) => {
    if (busy) return
    setBusy(true)
    setToolError(null)
    try {
      if (await task()) onClose()
      else setToolError(failureText)
    } finally {
      setBusy(false)
    }
  }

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

  const switchPosition = async () => {
    if (busy || live === undefined) return
    await runTool(() => onSwitch(signal.id, live), '스위칭하지 못했어요. 다시 시도해 주세요')
  }

  return (
    <Sheet open title="내 타점 관리" layer={59} onClose={onClose}>
      <div className="manage-head">
        <span className="manage-symbol">{baseOf(signal.instId)}</span>
        <span className={`side-pill ${signal.side}`}>{sideLabel(signal.side)}</span>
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

      <div className="manage-tools">
        {/* ---------------------------------------------------- 추가매수 */}
        <section className={cn('manage-tool', tool === 'add' && 'is-open')}>
          <button
            type="button"
            className="manage-tool-head"
            aria-expanded={tool === 'add'}
            aria-controls={addId}
            onClick={() => toggleTool('add')}
          >
            <span className="manage-tool-title">추가매수</span>
            <span className="manage-tool-value num">평단 {fmtPrice(signal.entry, precision)}</span>
            <ChevronRight size={16} strokeWidth={2.2} className="manage-tool-chev" aria-hidden="true" />
          </button>
          {tool === 'add' ? (
            <div className="manage-tool-body" id={addId}>
              <div className="field">
                <div className="field-head">
                  <label className="field-label" htmlFor="manage-add-price">
                    추가 진입가
                  </label>
                  <button
                    type="button"
                    className="field-action"
                    disabled={live === undefined}
                    onClick={() => setAddPriceText(fmtInput(live ?? signal.entry, precision))}
                  >
                    현재가로
                  </button>
                </div>
                <input
                  id="manage-add-price"
                  className="field-input num"
                  inputMode="decimal"
                  autoComplete="off"
                  value={addPriceText}
                  onChange={(event) => {
                    setAddPriceText(event.target.value)
                    setToolError(null)
                  }}
                />
              </div>
              <div className="field">
                <span className="field-label">추가 비중</span>
                <div className="presets">
                  {ADD_PCT_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={cn('chip chip--sm', addPct === preset && 'is-active')}
                      aria-pressed={addPct === preset}
                      onClick={() => setAddPctText(String(preset))}
                    >
                      +{preset}%
                    </button>
                  ))}
                  <span className="manage-pct">
                    <input
                      className="field-input num manage-pct-input"
                      inputMode="numeric"
                      autoComplete="off"
                      aria-label="추가 비중 직접 입력"
                      value={addPctText}
                      onChange={(event) => {
                        setAddPctText(event.target.value)
                        setToolError(null)
                      }}
                    />
                    <span className="manage-pct-unit">%</span>
                  </span>
                </div>
              </div>
              <p className="manage-preview num">
                {roundedEntry === null ? (
                  <span>추가 진입가와 비중을 넣으면 새 평단이 나와요</span>
                ) : (
                  <>
                    <span>
                      평단 <b>{fmtPrice(signal.entry, precision)}</b>
                      <span className="manage-arrow">→</span>
                      <b>{fmtPrice(roundedEntry, precision)}</b>
                    </span>
                    <span className="manage-preview-sep">·</span>
                    <span>
                      예상 수익률{' '}
                      <b className={newEntryPnl === null || Math.abs(newEntryPnl) < 0.05 ? '' : newEntryPnl > 0 ? 'up-text' : 'down-text'}>
                        {fmtPnl(newEntryPnl)}
                      </b>
                    </span>
                  </>
                )}
              </p>
              {toolError ? (
                <p className="auth-form-error" role="alert">
                  {toolError}
                </p>
              ) : addError && addPriceText.trim() ? (
                <p className="manage-note">{addError}</p>
              ) : null}
              <button
                type="button"
                className="primary-btn"
                disabled={busy || !!addError}
                onClick={() =>
                  void runTool(
                    () => onAddPosition(signal.id, addPrice, addPct),
                    '평단을 반영하지 못했어요. 다시 시도해 주세요',
                  )
                }
              >
                {busy ? '반영 중…' : '추가매수 반영'}
              </button>
            </div>
          ) : null}
        </section>

        {/* ------------------------------------------------- 레버리지 변경 */}
        <section className={cn('manage-tool', tool === 'leverage' && 'is-open')}>
          <button
            type="button"
            className="manage-tool-head"
            aria-expanded={tool === 'leverage'}
            aria-controls={levId}
            onClick={() => toggleTool('leverage')}
          >
            <span className="manage-tool-title">레버리지 변경</span>
            <span className="manage-tool-value num">{signal.leverage}x</span>
            <ChevronRight size={16} strokeWidth={2.2} className="manage-tool-chev" aria-hidden="true" />
          </button>
          {tool === 'leverage' ? (
            <div className="manage-tool-body" id={levId}>
              <div className="presets">
                {LEV_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={cn('chip chip--sm', levValue === preset && 'is-active')}
                    aria-pressed={levValue === preset}
                    onClick={() => {
                      setLevText(String(preset))
                      setToolError(null)
                    }}
                  >
                    {preset}x
                  </button>
                ))}
                <span className="manage-pct">
                  <input
                    className="field-input num manage-pct-input"
                    inputMode="numeric"
                    autoComplete="off"
                    aria-label="레버리지 직접 입력"
                    value={levText}
                    onChange={(event) => {
                      setLevText(event.target.value)
                      setToolError(null)
                    }}
                  />
                  <span className="manage-pct-unit">x</span>
                </span>
              </div>
              <p className="manage-preview num">
                수익률 <b className={pnl === null || pnl === 0 ? '' : pnl > 0 ? 'up-text' : 'down-text'}>{fmtPnl(pnl)}</b>
                <span className="manage-arrow">→</span>
                <b className={levPnl === null || Math.abs(levPnl) < 0.05 ? '' : levPnl > 0 ? 'up-text' : 'down-text'}>
                  {fmtPnl(levPnl)}
                </b>
                <span className="manage-preview-sep">·</span>
                <span>{levOk ? `${levValue}x` : '1~100x'}</span>
              </p>
              {toolError ? (
                <p className="auth-form-error" role="alert">
                  {toolError}
                </p>
              ) : levError && levText.trim() ? (
                <p className="manage-note">{levError}</p>
              ) : null}
              <button
                type="button"
                className="primary-btn"
                disabled={busy || !!levError}
                onClick={() =>
                  void runTool(
                    () => onChangeLeverage(signal.id, levValue),
                    '레버리지를 바꾸지 못했어요. 다시 시도해 주세요',
                  )
                }
              >
                {busy ? '변경 중…' : '레버리지 변경'}
              </button>
            </div>
          ) : null}
        </section>

        {/* ------------------------------------------------------ 스위칭 */}
        <section className={cn('manage-tool', tool === 'switch' && 'is-open')}>
          <button
            type="button"
            className="manage-tool-head"
            aria-expanded={tool === 'switch'}
            aria-controls={switchId}
            onClick={() => toggleTool('switch')}
          >
            <span className="manage-tool-title">포지션 스위칭</span>
            <span className="manage-tool-value">
              {sideLabel(signal.side)} → {sideLabel(nextSide)}
            </span>
            <ChevronRight size={16} strokeWidth={2.2} className="manage-tool-chev" aria-hidden="true" />
          </button>
          {tool === 'switch' ? (
            <div className="manage-tool-body" id={switchId}>
              <p className="sheet-hint">
                현재가로 {sideLabel(signal.side)} {signal.leverage}x를 종료하고, 바로 {sideLabel(nextSide)}를 새로 엽니다.
                종목과 레버리지는 그대로예요.
              </p>
              <p className="manage-preview num">
                {switchPlan === null ? (
                  <span>현재가를 불러오면 목표·손절이 정해져요</span>
                ) : (
                  <>
                    <span>
                      진입 <b>{fmtPrice(switchEntry ?? 0, precision)}</b>
                    </span>
                    <span className="manage-preview-sep">·</span>
                    <span>
                      목표 <b className="up-text">{fmtPrice(switchPlan.tp, precision)}</b>
                    </span>
                    <span className="manage-preview-sep">·</span>
                    <span>
                      손절 <b className="down-text">{fmtPrice(switchPlan.sl, precision)}</b>
                    </span>
                  </>
                )}
              </p>
              {toolError ? (
                <p className="auth-form-error" role="alert">
                  {toolError}
                </p>
              ) : null}
              {confirmingSwitch ? (
                <div className="manage-confirm manage-confirm--stack">
                  <button
                    type="button"
                    className="confirm-btn confirm-btn--danger"
                    disabled={busy || live === undefined}
                    onClick={() => void switchPosition()}
                  >
                    {busy ? '스위칭 중…' : `현재가 종료 후 ${sideLabel(nextSide)}으로 스위칭`}
                  </button>
                  <button
                    type="button"
                    className="confirm-btn"
                    disabled={busy}
                    onClick={() => setConfirmingSwitch(false)}
                  >
                    취소
                  </button>
                </div>
              ) : (
                <div className="manage-confirm">
                  <button
                    type="button"
                    className="confirm-btn"
                    disabled={busy || live === undefined}
                    onClick={() => setConfirmingSwitch(true)}
                  >
                    {sideLabel(signal.side)} → {sideLabel(nextSide)} 스위칭
                  </button>
                </div>
              )}
            </div>
          ) : null}
        </section>
      </div>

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
