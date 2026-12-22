import { useState } from 'react'
import { ArrowUpRight, Check, Copy, ExternalLink, Wallet } from 'lucide-react'
import { Sheet } from './Sheet'
import type { LighterNetwork } from '../lib/exchanges/lighterConfig'
import {
  LIGHTER_DEPOSIT_GUIDES,
  fetchLighterUda,
  lighterDepositPageUrl,
  lighterUdaMessage,
  type LighterUdaAddresses,
  type LighterUdaResult,
} from '../lib/exchanges/lighterBridge'

interface LighterDepositSheetProps {
  open: boolean
  onClose: () => void
  network: LighterNetwork
  /** 연결된 EVM 지갑 주소(UDA 발급용). 없으면 공식 입금 페이지만 안내한다. */
  walletAddress: string | null
  accountIndex: number | null
  layer?: number
}

function shortAddr(address: string): string {
  if (address.length <= 18) return address
  return `${address.slice(0, 10)}…${address.slice(-6)}`
}

export function LighterDepositSheet({ open, onClose, network, walletAddress, accountIndex, layer = 75 }: LighterDepositSheetProps) {
  const [uda, setUda] = useState<LighterUdaAddresses | null>(null)
  const [udaResult, setUdaResult] = useState<LighterUdaResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [copiedField, setCopiedField] = useState<string | null>(null)

  const reset = () => {
    setUda(null)
    setUdaResult(null)
    setLoading(false)
    setCopiedField(null)
  }

  const close = () => {
    if (loading) return
    reset()
    onClose()
  }

  const requestUda = async () => {
    if (!walletAddress || loading) return
    setLoading(true)
    setUda(null)
    setUdaResult(null)
    const result = await fetchLighterUda({
      walletAddress,
      network,
      accountIndex: accountIndex ?? undefined,
      market: 'perps',
      asset: 'USDC',
    })
    setLoading(false)
    setUdaResult(result)
    if (result.status === 'ok') setUda(result.uda)
  }

  const copy = async (field: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedField(field)
      window.setTimeout(() => setCopiedField((current) => (current === field ? null : current)), 1600)
    } catch {
      setCopiedField(null)
    }
  }

  const depositUrl = lighterDepositPageUrl(network)

  return (
    <Sheet open={open} title="Lighter 입금" onClose={close} layer={layer} bodyClassName="ldp-body">
      <div className="ldp" data-lighter-deposit-sheet>
        <p className="ldp-intro">
          어느 체인에서 보내도 <b>Lighter 계정에 USDC 로 자동 스왑·브리지</b>돼 입금돼요. 첫 입금이면 계정도 자동으로
          만들어져요. 최소 금액보다 조금 넉넉히 보내는 게 좋아요.
        </p>

        <ul className="ldp-guides" data-lighter-deposit-guides>
          {LIGHTER_DEPOSIT_GUIDES.map((guide) => (
            <li key={guide.id} className="ldp-guide" data-lighter-deposit-chain={guide.id}>
              <span className="ldp-guide-chain">{guide.chain}</span>
              <span className="ldp-guide-assets num">{guide.assets.join(' · ')}</span>
              <span className="ldp-guide-min num">
                신규 ${guide.minNewUsd} · 기존 ${guide.minExistingUsd}
              </span>
            </li>
          ))}
        </ul>

        {walletAddress ? (
          <div className="ldp-uda" data-lighter-uda>
            {!uda && !loading ? (
              <button type="button" className="ldp-uda-btn" data-lighter-uda-fetch onClick={() => void requestUda()}>
                <Wallet size={14} strokeWidth={2.2} aria-hidden="true" />내 전용 입금 주소 보기
              </button>
            ) : null}
            {loading ? (
              <p className="ldp-note" data-lighter-uda-loading>
                Lighter 브리지에서 입금 주소를 발급하는 중…
              </p>
            ) : null}

            {uda && uda.blocked ? (
              <p className="ldp-warn" data-lighter-uda-blocked>
                이 지갑은 브리지가 막아둔 상태예요 — 아래 <b>Lighter에서 입금하기</b>를 이용해 주세요.
              </p>
            ) : null}

            {uda && !uda.blocked ? (
              <div className="ldp-addrs" data-lighter-uda-addresses>
                {LIGHTER_DEPOSIT_GUIDES.map((guide) => {
                  const value = uda[guide.udaField]
                  if (!value) return null
                  const copied = copiedField === guide.id
                  return (
                    <div key={guide.id} className="ldp-addr" data-lighter-uda-addr={guide.id}>
                      <div className="ldp-addr-top">
                        <span className="ldp-addr-chain">{guide.chain}</span>
                        <span className="ldp-addr-assets num">{guide.assets.join(' · ')}</span>
                        <button
                          type="button"
                          className="ldp-copy"
                          onClick={() => void copy(guide.id, value)}
                          aria-label={`${guide.chain} 입금 주소 복사`}
                        >
                          {copied ? <Check size={12} strokeWidth={2.4} aria-hidden="true" /> : <Copy size={12} strokeWidth={2.2} aria-hidden="true" />}
                          {copied ? '복사됨' : '복사'}
                        </button>
                      </div>
                      <code className="ldp-addr-value">{shortAddr(value)}</code>
                    </div>
                  )
                })}
                <p className="ldp-note">
                  이 주소로 보내면 <b>내 Lighter 계정{uda.accountIndex ? ` #${uda.accountIndex}` : ''}</b>에 USDC 로 입금돼요.
                  주소는 Lighter 공식 브리지가 발급하며 그룬은 자산을 보관하지 않아요.
                </p>
              </div>
            ) : null}

            {udaResult && udaResult.status !== 'ok' ? (
              <p className="ldp-warn" data-lighter-uda-message>
                {lighterUdaMessage(udaResult)}
              </p>
            ) : null}
          </div>
        ) : (
          <p className="ldp-note" data-lighter-uda-need-wallet>
            지갑을 연결하면 내 전용 입금 주소(트론·솔라나·EVM·비트코인)를 발급받아 여기에 보여 줄게요. 지금은 Lighter 공식
            입금 페이지에서 입금할 수 있어요.
          </p>
        )}

        <a
          className="ldp-link"
          href={depositUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-lighter-deposit-link
        >
          Lighter에서 입금하기 <ArrowUpRight size={15} strokeWidth={2.4} aria-hidden="true" />
        </a>

        <p className="ldp-foot">
          <ExternalLink size={11} strokeWidth={2} aria-hidden="true" />
          공식 브리지(Fun.xyz) · {network === 'mainnet' ? 'MAINNET' : 'TESTNET'} · 그룬은 입금 주소 안내만 하고 자산을
          보관·이체하지 않아요.
        </p>
      </div>
    </Sheet>
  )
}
