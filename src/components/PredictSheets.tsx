import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, Check, History, Wallet } from 'lucide-react'
import { cn } from '../lib/format'
import { Sheet } from './Sheet'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { useSolQuote } from '../hooks/useSolQuote'
import { solFromPoints } from '../lib/solRate'
import { Segmented, type SegmentOption } from './Segmented'
import { Toggle } from './Toggle'
import {
  PAYOUT_MIN_POINTS,
  betMarketLabel,
  betSideLabel,
  betStateOf,
  fmtPoints,
  fmtSignedPoints,
  isSettling,
  isSolAddress,
  summarizeBets,
  wonOf,
  type MyBet,
  type PayoutError,
  type PayoutRequest,
  type PayoutStatus,
  type PointWallet,
  type PredictionCategory,
  type StreakBonus,
} from '../lib/predictions'

const PAYOUT_STATUS: Record<PayoutStatus, { label: string; className: string }> = {
  pending: { label: '대기 중', className: 'is-pending' },
  processing: { label: '대기 중', className: 'is-pending' },
  paid: { label: '송금 완료', className: 'is-paid' },
  failed: { label: '실패', className: 'is-failed' },
}

const PAYOUT_MESSAGE: Record<PayoutError, string> = {
  GUEST: '로그인하면 환전할 수 있어요',
  INSUFFICIENT: '포인트가 부족합니다',
  MIN: `최소 ${PAYOUT_MIN_POINTS.toLocaleString('ko-KR')}P부터 환전할 수 있어요`,
  ADDRESS: 'SOL 지갑 주소를 확인해 주세요',
  NOT_ELIGIBLE: '환전은 가입회원 + [비트백] 태그가 있어야 신청할 수 있어요',
  NETWORK: '환전 신청을 보내지 못했어요. 잠시 뒤 다시 시도해 주세요',
}

interface PayoutSheetProps {
  open: boolean
  wallet: PointWallet | null
  payouts: PayoutRequest[]
  onClose: () => void
  onSubmit: (input: { solAddress: string; points: number }) => Promise<PayoutError | null>
}

export function PayoutSheet({ open, wallet, payouts, onClose, onSubmit }: PayoutSheetProps) {
  const balance = wallet?.points ?? 0
  const solQuote = useSolQuote()
  const [address, setAddress] = useState('')
  const [points, setPoints] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!open) {
      setError(null)
      setBusy(false)
      setDone(false)
      setPoints('')
    }
  }, [open])

  // 백엔드 규칙: 가입회원 + [비트백] 태그를 모두 가진 지갑만 환전 신청할 수 있다.
  const eligible = !!wallet && wallet.isMember && wallet.hasTag
  const amount = Number(points.replace(/[^0-9]/g, ''))
  const validAddress = isSolAddress(address)
  const enoughPoints = amount >= PAYOUT_MIN_POINTS && amount <= balance
  // 환전 수량은 포인트(10P = 1원)로만 검증한다. 화면의 SOL 환산도 같은 시세(solQuote)를 쓴다.
  const receiveSol = solQuote && enoughPoints ? solFromPoints(amount, solQuote.krw) : 0
  const canSubmit = validAddress && enoughPoints && receiveSol > 0 && eligible && !busy

  const submit = async () => {
    if (!canSubmit) {
      setError(
        !validAddress
          ? PAYOUT_MESSAGE.ADDRESS
          : amount < PAYOUT_MIN_POINTS
            ? PAYOUT_MESSAGE.MIN
            : amount > balance
              ? PAYOUT_MESSAGE.INSUFFICIENT
              : 'SOL 시세 불러오는 중이에요. 잠시 뒤 다시 시도해 주세요',
      )
      return
    }
    setBusy(true)
    const result = await onSubmit({ solAddress: address.trim(), points: amount })
    setBusy(false)
    if (result) {
      setError(PAYOUT_MESSAGE[result])
      return
    }
    setError(null)
    setDone(true)
    setPoints('')
    setAddress('')
  }

  return (
    <Sheet open={open} title="SOL 환전" tone="black" onClose={onClose} layer={60}>
      <p className="sheet-desc">보유 포인트를 SOL로 바꿔요 · 수수료 없음</p>
      <div className="payout-balance">
        <span className="payout-balance-label">환전 가능</span>
        <b className="payout-balance-value num">{fmtPoints(balance)}</b>
        <span className="payout-balance-rate">{PAYOUT_MIN_POINTS.toLocaleString('ko-KR')}P = {wonOf(PAYOUT_MIN_POINTS).toLocaleString('ko-KR')}원</span>
      </div>

      {!eligible ? <p className="payout-note">환전은 가입회원 + [비트백] 태그가 있어야 신청할 수 있어요</p> : null}

      <label className="payout-field">
        <span className="payout-label">SOL 지갑 주소</span>
        <input
          className={cn('payout-input', address && !validAddress && 'is-invalid')}
          value={address}
          onChange={(event) => {
            setAddress(event.target.value.trim())
            setError(null)
          }}
          placeholder="받을 솔라나 지갑 주소"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          inputMode="text"
        />
      </label>

      <label className="payout-field">
        <span className="payout-label">환전할 포인트</span>
        <span className="payout-input-wrap">
          <input
            className="payout-input"
            value={points}
            onChange={(event) => {
              setPoints(event.target.value.replace(/[^0-9]/g, '').slice(0, 9))
              setError(null)
            }}
            placeholder={PAYOUT_MIN_POINTS.toLocaleString('ko-KR')}
            inputMode="numeric"
            autoComplete="off"
          />
          <span className="payout-unit">P</span>
        </span>
      </label>

      <div className="payout-chips ex-presets" role="group" aria-label="환전 금액">
        {[PAYOUT_MIN_POINTS, 100_000, balance].map((chip, index) => {
          const label = index === 2 ? '전체' : `${chip.toLocaleString('ko-KR')}P`
          const disabled = chip < PAYOUT_MIN_POINTS || chip > balance
          return (
            <button
              key={`${label}-${chip}`}
              type="button"
              className={cn('pred-chip', amount === chip && chip > 0 && 'is-active')}
              disabled={disabled}
              onClick={() => {
                setPoints(String(chip))
                setError(null)
              }}
            >
              {label}
            </button>
          )
        })}
      </div>

      <div className="payout-convert ex-out">
        <div className="lbl">받는 SOL</div>
        <div className="ex-sol num">
          {amount > 0 && solQuote ? `${solFromPoints(amount, solQuote.krw).toFixed(4)} SOL` : '— SOL'}
        </div>
        <div className="ex-rate num">
          {solQuote ? `1 SOL = ${solQuote.points.toLocaleString('ko-KR')}P` : 'SOL 시세 불러오는 중'}
        </div>
        <p className="payout-convert-line">
          {amount > 0 ? (
            <>
              <b className="num">{amount.toLocaleString('ko-KR')}P</b> → <b className="num">{wonOf(amount).toLocaleString('ko-KR')}원</b>
            </>
          ) : (
            '금액을 입력하면 원화로 바꾼 값이 보입니다'
          )}
        </p>
      </div>

      {error ? (
        <p className="payout-error" role="alert">
          <AlertCircle size={14} strokeWidth={2.2} aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}

      {done ? (
        <p className="payout-done" role="status">
          <Check size={15} strokeWidth={2.6} aria-hidden="true" />
          환전 신청을 접수했어요. 송금되면 아래에 표시됩니다
        </p>
      ) : null}

      <button type="button" className="primary-btn ex-confirm" disabled={!canSubmit} onClick={() => void submit()}>
        {busy ? '신청 중…' : '환전하기'}
      </button>

      <div className="payout-history">
        <h3 className="payout-history-title">환전 내역</h3>
        {payouts.length === 0 ? (
          <EmptyState
            className="payout-history-empty"
            size="compact"
            icon={<Wallet size={19} strokeWidth={EMPTY_ICON_STROKE} />}
            title="아직 환전 신청이 없어요"
            data-payout-empty
          />
        ) : (
          <ul className="payout-list">
            {payouts.map((item) => (
              <li key={item.id} className="payout-row">
                <div className="payout-row-main">
                  <b className="num">{fmtPoints(item.points)}</b>
                  <span className="payout-row-won">{wonOf(item.points).toLocaleString('ko-KR')}원</span>
                </div>
                <div className="payout-row-side">
                  <span className={cn('payout-status', PAYOUT_STATUS[item.status].className)}>
                    {PAYOUT_STATUS[item.status].label}
                  </span>
                  <time className="payout-row-date">
                    {new Date(item.createdAt).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}
                  </time>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  )
}

export type BetHistoryFilter = 'all' | 'open' | 'won' | 'closed'

const HISTORY_FILTERS: SegmentOption<BetHistoryFilter>[] = [
  { value: 'all', label: '전체' },
  { value: 'open', label: '진행 중' },
  { value: 'won', label: '당첨' },
  { value: 'closed', label: '종료' },
]

const HISTORY_EMPTY: Record<BetHistoryFilter, string> = {
  all: '아직 베팅 내역이 없어요',
  open: '진행 중인 베팅이 없어요',
  won: '당첨된 베팅이 없어요',
  closed: '끝난 베팅이 없어요',
}

/** '12.15 14:32' — 같은 해 안에서 쓰는 짧은 시각. */
function betTime(ts: number): string {
  const date = new Date(ts)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getMonth() + 1}.${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

interface BetHistorySheetProps {
  open: boolean
  bets: MyBet[]
  /** 연승 잭팟(3연승·5연승) 보너스 지급 기록 — 서버 streak_bonuses / 로컬. */
  bonuses?: StreakBonus[]
  onClose: () => void
  /** '대기 중'과 '정산 중'을 가르는 현재 시각(마감 지남 여부). */
  now: number
}

/**
 * 내 베팅·당첨 내역 — 지갑 카드의 `내 내역`.
 * OLED 블랙 무채색, 손익(당첨·미적중)만 초록/빨강.
 */
export function BetHistorySheet({ open, bets, bonuses = [], onClose, now }: BetHistorySheetProps) {
  const [filter, setFilter] = useState<BetHistoryFilter>('all')

  useEffect(() => {
    if (!open) setFilter('all')
  }, [open])

  const summary = useMemo(() => summarizeBets(bets), [bets])
  const bonusTotal = useMemo(() => bonuses.reduce((sum, bonus) => sum + bonus.points, 0), [bonuses])
  const bonusByMarket = useMemo(() => {
    const map = new Map<string, number>()
    for (const bonus of bonuses) map.set(bonus.predictionId, (map.get(bonus.predictionId) ?? 0) + bonus.points)
    return map
  }, [bonuses])
  const list = useMemo(() => {
    if (filter === 'all') return bets
    return bets.filter((bet) => {
      const state = betStateOf(bet)
      if (filter === 'open') return state === 'pending'
      if (filter === 'won') return state === 'win'
      // '종료' = 정산은 끝났지만 당첨은 아닌 건(환불·미적중).
      return state === 'refund' || state === 'lose'
    })
  }, [bets, filter])

  return (
    <Sheet open={open} title="내 내역" tone="black" layer={60} bodyClassName="bet-history-body" onClose={onClose}>
      <div className="bet-summary">
        <div className="bet-summary-cell">
          <span className="bet-summary-label">총 베팅</span>
          <b className="bet-summary-value num">{summary.total}건</b>
          <span className="bet-summary-hint num">누적 {fmtPoints(summary.staked)}</span>
        </div>
        <div className="bet-summary-cell">
          <span className="bet-summary-label">적중률</span>
          <b className="bet-summary-value num">{summary.hitRate === null ? '—' : `${summary.hitRate}%`}</b>
          <span className="bet-summary-hint num">정산 {summary.settled}건</span>
        </div>
        <div className="bet-summary-cell">
          <span className="bet-summary-label">순손익</span>
          <b
            className={cn(
              'bet-summary-value',
              'num',
              summary.net > 0 && 'is-win',
              summary.net < 0 && 'is-lose',
            )}
          >
            {fmtSignedPoints(summary.net)}
          </b>
          <span className="bet-summary-hint">정산 기준</span>
        </div>
      </div>

      {bonusTotal > 0 ? (
        <div className="bet-bonus-row" aria-label="연승 잭팟 보너스">
          <span>연승 잭팟 보너스</span>
          <b className="num">+{fmtPoints(bonusTotal)}</b>
        </div>
      ) : null}

      <div className="bet-history-filter">
        <Segmented
          label="내역 필터"
          options={HISTORY_FILTERS}
          value={filter}
          onChange={setFilter}
          size="sm"
          panelId="bet-history-list"
        />
      </div>

      <div
        id="bet-history-list"
        role="tabpanel"
        aria-label={`${HISTORY_FILTERS.find((item) => item.value === filter)?.label ?? '전체'} 베팅 내역`}
      >
        {list.length === 0 ? (
          <EmptyState
            className="bet-history-empty"
            size="compact"
            icon={<History size={19} strokeWidth={EMPTY_ICON_STROKE} />}
            title={HISTORY_EMPTY[filter]}
            data-bet-history-empty={filter}
          />
        ) : (
          <ul className="bet-list">
            {list.map((bet) => {
              const state = betStateOf(bet)
              const payout = Math.max(0, bet.payout ?? 0)
              return (
                <li key={bet.id} className="bet-row">
                  <div className="bet-row-main">
                    <p className="bet-row-title">{bet.predictionTitle ?? '지난 예측'}</p>
                    <p className="bet-row-meta">
                      <span className="bet-row-cat">{betMarketLabel(bet)}</span>
                      <span className="bet-row-sep" aria-hidden="true">
                        ·
                      </span>
                      <time className="bet-row-time num">{betTime(bet.createdAt)}</time>
                    </p>
                    <p className="bet-row-pick">
                      <span className="bet-row-side">{betSideLabel(bet)}</span>
                      <b className="bet-row-amount num">{fmtPoints(bet.amount)}</b>
                    </p>
                  </div>

                  <div className="bet-row-result">
                    {state === 'pending' ? (
                      <span className="bet-badge">{isSettling(bet, now) ? '정산 중' : '대기 중'}</span>
                    ) : state === 'win' ? (
                      <>
                        <span className="bet-badge is-win">당첨</span>
                        {bonusByMarket.get(bet.predictionId) ? (
                          <span className="bet-jackpot-pill">잭팟 +{fmtPoints(bonusByMarket.get(bet.predictionId) ?? 0)}</span>
                        ) : null}
                        <b className="bet-result-value is-win num">{fmtSignedPoints(payout)}</b>
                        <span className="bet-result-sub is-win num">순 {fmtSignedPoints(payout - bet.amount)}</span>
                      </>
                    ) : state === 'refund' ? (
                      <>
                        <span className="bet-badge">환불</span>
                        <b className="bet-result-value num">{fmtSignedPoints(payout)}</b>
                      </>
                    ) : (
                      <>
                        <span className="bet-badge is-lose">미적중</span>
                        <b className="bet-result-value is-lose num">{fmtSignedPoints(-bet.amount)}</b>
                      </>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Sheet>
  )
}

const CATEGORY_OPTIONS: { value: PredictionCategory; label: string }[] = [
  { value: 'crypto', label: '코인' },
  { value: 'macro', label: '경제' },
  { value: 'politics', label: '정치' },
  { value: 'etc', label: '기타' },
]

function toLocalInput(time: number): string {
  const date = new Date(time)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export interface CreateDraft {
  category: PredictionCategory
  title: string
  yesLabel: string
  noLabel: string
  closesAt: number
  /** 자동 정산(코인 목표가) — 비우면 일반 수동 예측. */
  auto?: { coin: AutoCoin; direction: AutoDirection; targetPrice: number } | null
}

export type AutoCoin = 'BTC' | 'ETH' | 'SOL'
export type AutoDirection = 'above' | 'below'

const AUTO_COINS: SegmentOption<AutoCoin>[] = [
  { value: 'BTC', label: 'BTC' },
  { value: 'ETH', label: 'ETH' },
  { value: 'SOL', label: 'SOL' },
]

const AUTO_DIRECTIONS: SegmentOption<AutoDirection>[] = [
  { value: 'above', label: '이상' },
  { value: 'below', label: '이하' },
]

interface CreatePredictionSheetProps {
  open: boolean
  onClose: () => void
  onSubmit: (draft: CreateDraft) => Promise<string | null>
}

export function CreatePredictionSheet({ open, onClose, onSubmit }: CreatePredictionSheetProps) {
  const [category, setCategory] = useState<PredictionCategory>('crypto')
  const [title, setTitle] = useState('')
  const [yesLabel, setYesLabel] = useState('YES')
  const [noLabel, setNoLabel] = useState('NO')
  const [closesAt, setClosesAt] = useState(() => toLocalInput(Date.now() + 60 * 60_000))
  // 자동 정산(코인 목표가) — 켜면 봇이 마감 시각 OKX 시세로 정산한다.
  const [autoOn, setAutoOn] = useState(false)
  const [autoCoin, setAutoCoin] = useState<AutoCoin>('BTC')
  const [autoDirection, setAutoDirection] = useState<AutoDirection>('above')
  const [autoTarget, setAutoTarget] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) {
      setTitle('')
      setYesLabel('YES')
      setNoLabel('NO')
      setClosesAt(toLocalInput(Date.now() + 60 * 60_000))
      setAutoOn(false)
      setAutoCoin('BTC')
      setAutoDirection('above')
      setAutoTarget('')
      setError(null)
      setBusy(false)
    }
  }, [open])

  const closeTime = useMemo(() => new Date(closesAt).getTime(), [closesAt])
  const autoPrice = Number(autoTarget.replace(/[^0-9.]/g, ''))
  const autoValid = !autoOn || (Number.isFinite(autoPrice) && autoPrice > 0)
  const valid = title.trim().length > 0 && Number.isFinite(closeTime) && closeTime > Date.now() && autoValid

  const submit = async () => {
    if (!valid) {
      setError(
        !title.trim()
          ? '질문을 입력해 주세요'
          : !Number.isFinite(closeTime) || closeTime <= Date.now()
            ? '마감 시각은 지금보다 뒤여야 해요'
            : '자동 정산 목표가를 숫자로 넣어 주세요',
      )
      return
    }
    setBusy(true)
    const result = await onSubmit({
      category,
      title,
      yesLabel,
      noLabel,
      closesAt: closeTime,
      auto: autoOn ? { coin: autoCoin, direction: autoDirection, targetPrice: autoPrice } : null,
    })
    setBusy(false)
    if (result) {
      setError(result === 'FORBIDDEN' ? '운영자만 예측을 추가할 수 있어요' : '예측을 추가하지 못했어요')
      return
    }
    onClose()
  }

  return (
    <Sheet open={open} title="예측 추가" tone="black" onClose={onClose} layer={60}>
      <div className="predict-form">
        <span className="payout-label">카테고리</span>
        <Segmented
          label="예측 카테고리"
          options={CATEGORY_OPTIONS}
          value={category}
          onChange={setCategory}
          variant="choice"
        />
      </div>

      <label className="payout-field">
        <span className="payout-label">질문</span>
        <input
          className="payout-input"
          value={title}
          maxLength={120}
          onChange={(event) => {
            setTitle(event.target.value)
            setError(null)
          }}
          placeholder="BTC, 15분 뒤 1억 2,000만 원을 넘을까?"
        />
      </label>

      <div className="predict-labels">
        <label className="payout-field">
          <span className="payout-label">YES 라벨</span>
          <input
            className="payout-input"
            value={yesLabel}
            maxLength={16}
            onChange={(event) => setYesLabel(event.target.value)}
            placeholder="YES"
          />
        </label>
        <label className="payout-field">
          <span className="payout-label">NO 라벨</span>
          <input
            className="payout-input"
            value={noLabel}
            maxLength={16}
            onChange={(event) => setNoLabel(event.target.value)}
            placeholder="NO"
          />
        </label>
      </div>

      <label className="payout-field">
        <span className="payout-label">마감 시각</span>
        <input
          className="payout-input"
          type="datetime-local"
          value={closesAt}
          onChange={(event) => {
            setClosesAt(event.target.value)
            setError(null)
          }}
        />
      </label>

      <div className="predict-form">
        <div className="predict-auto-head">
          <span className="payout-label">자동 정산 (코인 목표가)</span>
          <Toggle checked={autoOn} onChange={setAutoOn} label="자동 정산 사용" />
        </div>
        {autoOn ? (
          <>
            <Segmented
              label="자동 정산 코인"
              options={AUTO_COINS}
              value={autoCoin}
              onChange={setAutoCoin}
              size="sm"
              variant="choice"
            />
            <div className="predict-auto-row">
              <Segmented
                label="자동 정산 조건"
                options={AUTO_DIRECTIONS}
                value={autoDirection}
                onChange={setAutoDirection}
                size="sm"
                variant="choice"
              />
              <input
                className="payout-input predict-auto-price"
                inputMode="decimal"
                value={autoTarget}
                onChange={(event) => {
                  setAutoTarget(event.target.value)
                  setError(null)
                }}
                placeholder={autoCoin === 'BTC' ? '45000' : autoCoin === 'ETH' ? '1400' : '60'}
                aria-label="목표가"
              />
            </div>
            <p className="predict-auto-hint">
              마감 시각 OKX {autoCoin}-USDT 종가가 목표가 {autoDirection === 'above' ? '이상' : '이하'}일 때
              '{yesLabel.trim() || 'YES'}'로 자동 정산됩니다. 끄면 운영자가 직접 정산하는 일반 예측이에요.
            </p>
          </>
        ) : (
          <p className="predict-auto-hint">끄면 일반 예측 — 발표·뉴스처럼 시세가 없는 마켓은 이대로 두고 운영자가 정산하세요.</p>
        )}
      </div>

      {error ? (
        <p className="payout-error" role="alert">
          <AlertCircle size={14} strokeWidth={2.2} aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}

      <button type="button" className="primary-btn" disabled={busy} onClick={() => void submit()}>
        {busy ? '추가 중…' : '예측 추가'}
      </button>
    </Sheet>
  )
}
