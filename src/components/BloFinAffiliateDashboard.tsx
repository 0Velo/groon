import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  AFFILIATE_PENDING_MESSAGE,
  affiliateErrorMessage,
  canOpenBloFinDashboard,
  dailyTrend,
  formatAffiliateAmount,
  formatAffiliateDate,
  formatAffiliateDay,
  loadBloFinAffiliateSummary,
  topAffiliateInvitees,
  type AffiliateDashboardData,
  type AffiliateError,
} from '../lib/exchanges/blofinAffiliate'

interface BloFinAffiliateDashboardProps {
  /** 운영자(어드민)만 — false 면 아무것도 그리지 않는다(이중 잠금 1단계). */
  isAdmin: boolean
}

/**
 * 운영자 전용 `내 실적 대시보드` (v0.12.0).
 * 딥블랙 · 미니멀 — AdminPanel(검정 시트) 안에 그대로 들어간다.
 * 데이터는 blofin-affiliate Edge Function 이 운영자 확인(JWT + app_admins) 후 집계한다.
 * 어필리에이트 세팅 전(80006)에는 에러·가짜 숫자 대신 반영 대기 안내 + [다시 확인].
 */
export function BloFinAffiliateDashboard({ isAdmin }: BloFinAffiliateDashboardProps) {
  if (!canOpenBloFinDashboard(isAdmin)) return null
  return <BloFinAffiliateDashboardInner />
}

function BloFinAffiliateDashboardInner() {
  const [data, setData] = useState<AffiliateDashboardData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<AffiliateError | null>(null)
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const result = await loadBloFinAffiliateSummary(30)
    setLoading(false)
    setLoaded(true)
    if (result.error) {
      setError(result.error)
      return
    }
    if (result.data) setData(result.data)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const status = error ? 'error' : !loaded ? 'loading' : data?.status === 'pending_affiliate' ? 'pending' : 'ready'

  return (
    <section id="admin-affiliate" className="baf" data-admin-affiliate data-admin-affiliate-status={status}>
      <header className="baf-head">
        <div className="baf-title-wrap">
          <span className="baf-eyebrow">OPERATOR · BLOFIN AFFILIATE</span>
          <h2 className="baf-title">내 실적 대시보드</h2>
        </div>
        <button
          type="button"
          className="baf-refresh"
          data-baf-refresh
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw size={12} strokeWidth={2.2} className={loading ? 'baf-spin' : undefined} aria-hidden="true" />
          {loading ? '불러오는 중' : '새로고침'}
        </button>
      </header>

      {status === 'loading' ? (
        <div className="baf-skeleton" aria-label="실적을 불러오는 중">
          <span className="baf-skel baf-skel--kpi" />
          <span className="baf-skel baf-skel--kpi" />
          <span className="baf-skel baf-skel--kpi" />
          <span className="baf-skel baf-skel--kpi" />
          <span className="baf-skel baf-skel--chart" />
        </div>
      ) : null}

      {status === 'error' && error ? (
        <div className="baf-wait" data-baf-error={error} role="alert">
          <b className="baf-wait-title">{affiliateErrorMessage(error)}</b>
          <span className="baf-wait-sub">운영자 계정으로 로그인했는지 확인한 뒤 다시 시도해 주세요.</span>
          <button type="button" className="baf-recheck" data-baf-recheck onClick={() => void load()} disabled={loading}>
            {loading ? '확인 중…' : '다시 확인'}
          </button>
        </div>
      ) : null}

      {status === 'pending' && data ? (
        <div className="baf-wait" data-baf-waiting>
          <span className="baf-wait-chip">80006 · AFFILIATE PENDING</span>
          <b className="baf-wait-title">{data.message || AFFILIATE_PENDING_MESSAGE}</b>
          <span className="baf-wait-sub">
            UID 61143752015 의 블로핀 어필리에이트 세팅이 반영되면 이 화면이 자동으로 집계됩니다.
          </span>
          <button type="button" className="baf-recheck" data-baf-recheck onClick={() => void load()} disabled={loading}>
            {loading ? '확인 중…' : '다시 확인'}
          </button>
        </div>
      ) : null}

      {status === 'ready' && data ? <AffiliateReady data={data} /> : null}
    </section>
  )
}

function AffiliateReady({ data }: { data: AffiliateDashboardData }) {
  const { summary } = data
  const trend = dailyTrend(data.daily, 14)
  const top = topAffiliateInvitees(data.invitees, 10)

  return (
    <>
      <div className="baf-kpis">
        <div className="baf-kpi" data-baf-kpi="invitees">
          <span className="baf-kpi-label">총 초대자 수</span>
          <b className="baf-kpi-value num">{formatAffiliateAmount(summary.directInvitees, 0)}</b>
          <span className="baf-kpi-sub num">
            직접 {formatAffiliateAmount(summary.directInvitees, 0)} · 하위 {formatAffiliateAmount(summary.subInvitees, 0)}
          </span>
        </div>
        <div className="baf-kpi" data-baf-kpi="members">
          <span className="baf-kpi-label">입금 / 거래 인원</span>
          <b className="baf-kpi-value num">
            {formatAffiliateAmount(summary.depositInvitees, 0)}
            <i>/</i>
            {formatAffiliateAmount(summary.tradeUsers, 0)}
          </b>
          <span className="baf-kpi-sub num">
            입금 {formatAffiliateAmount(summary.depositInvitees, 0)}명 · 거래 {formatAffiliateAmount(summary.tradeUsers, 0)}명
          </span>
        </div>
        <div className="baf-kpi" data-baf-kpi="volume">
          <span className="baf-kpi-label">총 거래량</span>
          <b className="baf-kpi-value num">{formatAffiliateAmount(summary.totalTradingVolume, 2)}</b>
          <span className="baf-kpi-sub">USDT</span>
        </div>
        <div className="baf-kpi baf-kpi--accent" data-baf-kpi="commission">
          <span className="baf-kpi-label">누적 커미션</span>
          <b className="baf-kpi-value num">{formatAffiliateAmount(summary.totalCommission, 2)}</b>
          <span className="baf-kpi-sub">USDT · 30일 {formatAffiliateAmount(data.basic?.directCommission30d ?? 0, 2)}</span>
        </div>
      </div>

      <div className="baf-block" data-baf-chart>
        <div className="baf-block-head">
          <h3 className="baf-block-title">일별 커미션 추이</h3>
          <span className="baf-block-meta num">
            최근 {data.daily.length}일 · {formatAffiliateDate(data.fetchedAt)} 기준
          </span>
        </div>
        {trend.length === 0 ? (
          <p className="baf-empty">아직 일별 커미션 기록이 없어요</p>
        ) : (
          <>
            <div className="baf-bars" role="img" aria-label="일별 커미션 막대 차트">
              {trend.map(({ point, barPct }) => (
                <div className="baf-bar-col" key={point.day} data-baf-bar={point.day}>
                  <span className="baf-bar-val num">{formatAffiliateAmount(point.commission, 2)}</span>
                  <span className="baf-bar-track">
                    <i className="baf-bar-fill" style={{ height: `${barPct}%` }} />
                  </span>
                  <span className="baf-bar-day num">{formatAffiliateDay(point.day)}</span>
                </div>
              ))}
            </div>
            <div className="baf-daily-list">
              {[...trend].reverse().map(({ point }) => (
                <div className="baf-daily-row" key={point.day} data-baf-daily-row={point.day}>
                  <span className="baf-daily-day num">{point.day}</span>
                  <span className="baf-daily-val num">
                    커미션 <b>{formatAffiliateAmount(point.commission, 4)}</b>
                  </span>
                  <span className="baf-daily-vol num">거래량 {formatAffiliateAmount(point.tradingVolume, 2)}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="baf-block" data-baf-top>
        <div className="baf-block-head">
          <h3 className="baf-block-title">초대자 TOP {top.length}</h3>
          <span className="baf-block-meta num">전체 {formatAffiliateAmount(summary.inviteeCount, 0)}명</span>
        </div>
        {top.length === 0 ? (
          <p className="baf-empty">아직 초대한 가입자가 없어요</p>
        ) : (
          <div className="baf-top-list">
            {top.map((row, index) => (
              <div className="baf-top-row" key={row.uid} data-baf-invitee={row.uidMasked}>
                <span className="baf-top-rank num">{index + 1}</span>
                <span className="baf-top-main">
                  <b className="baf-top-uid num">{row.uidMasked}</b>
                  <span className="baf-top-sub num">가입 {formatAffiliateDate(row.registerTime)}</span>
                </span>
                <span className="baf-top-metrics num">
                  <span>입금 {formatAffiliateAmount(row.totalDeposit, 2)}</span>
                  <span>거래 {formatAffiliateAmount(row.totalTradingVolume, 2)}</span>
                </span>
                <span className="baf-top-comm num">{formatAffiliateAmount(row.totalCommision, 4)}</span>
              </div>
            ))}
          </div>
        )}
        <p className="baf-foot">USDT 기준 · BloFin 어필리에이트 API 집계 (가입자별 일별 커미션 합산)</p>
      </div>
    </>
  )
}
