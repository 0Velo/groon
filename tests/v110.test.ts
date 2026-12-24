/* Groon v0.11.0 — 실체결 1탭 공유 · 실체결 랭킹 · 팔로우 웹 푸시 · 거래소 UID 인증
 *
 *  · verifiedShare: 포지션/체결 → 1탭 공유 대상 · 기본 목표/손절 · 푸시 문구
 *  · verifiedRank: is_verified_trade 만 실거래 ROI·인증 횟수 랭킹 집계
 *  · uidVerification: UID 검증 규칙 · 상태 문구 · 행 파싱
 *  · blofinConnection: uid 파싱 · shareVerifiedTrade 래퍼 · 에러 문구
 *  · Edge Function(blofin-sync · send-push) · SQL(v105 · v110 · schema) · UI · CSS · 버전
 */
import { readFileSync } from 'node:fs'
import type { SignalItem } from '../src/lib/types'
import {
  fillSideOf,
  defaultVerifiedLevels,
  verifiedShareFromFill,
  verifiedShareFromPosition,
  verifiedShareRequestOf,
  verifiedTradePushMessage,
} from '../src/lib/exchanges/verifiedShare'
import { buildVerifiedRanking, isVerifiedSignal, verifiedRankSub } from '../src/lib/exchanges/verifiedRank'
import {
  UID_EXCHANGES,
  exchangeLabelOf,
  isValidUid,
  normalizeUid,
  parseUidVerification,
  parseUidVerificationList,
  pendingCount,
  pickVerification,
  uidErrorMessage,
  uidInputError,
  uidStatusLabel,
  uidVerificationSummary,
} from '../src/lib/uidVerification'
import { parseExchangeConnection, shareErrorMessage } from '../src/lib/exchanges/blofinConnection'

let failures = 0
let checks = 0

function check(name: string, condition: boolean, detail?: unknown): void {
  checks += 1
  if (condition) return
  failures += 1
  console.error(`  ✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail))
}

function eq(name: string, actual: unknown, expected: unknown): void {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected })
}

/* ------------------------------------------------------------ 1. 실체결 1탭 공유 */

{
  const levels = defaultVerifiedLevels(100, 'long')
  check('기본 목표/손절 — 롱은 TP > 진입 > SL', Boolean(levels && levels.tp > 100 && levels.sl < 100), levels)
  const shortLevels = defaultVerifiedLevels(100, 'short')
  check('기본 목표/손절 — 숏은 TP < 진입 < SL', Boolean(shortLevels && shortLevels.tp < 100 && shortLevels.sl > 100), shortLevels)
  eq('기본 목표/손절 — 0 이하는 null', defaultVerifiedLevels(0, 'long'), null)

  const pos = verifiedShareFromPosition({
    positionId: '7982',
    instId: 'BTC-USDT',
    side: 'long',
    leverage: 10,
    contracts: 0.5,
    entryPrice: 92000,
    markPrice: 93000,
    unrealizedPnl: 500,
    unrealizedPnlRatio: 0.01,
    marginMode: 'cross',
  })
  check('포지션 → 공유 대상', Boolean(pos))
  if (pos) {
    eq('포지션 — source/key', [pos.source, pos.key, pos.positionId], ['position', 'pos-7982', '7982'])
    eq('포지션 — 종목 Groon 표기', [pos.instId, pos.groonInstId], ['BTC-USDT', 'BTC-USDT-SWAP'])
    eq('포지션 — 방향·레버리지·진입가', [pos.side, pos.leverage, pos.entry], ['long', 10, 92000])
    eq('포지션 — 라벨', pos.label, 'BTC-USDT 롱 10x')
    const req = verifiedShareRequestOf(pos)
    eq('요청 — positionId·tp·sl·leverage', [req.source, req.positionId, req.tp, req.sl, req.leverage], ['position', '7982', pos.tp, pos.sl, 10])
  }
  eq('진입가 없는 포지션은 공유 불가', verifiedShareFromPosition({ ...(pos ? { positionId: '1', instId: 'BTC-USDT', side: 'long', leverage: 5, contracts: 1, entryPrice: null, markPrice: 100, unrealizedPnl: 0, unrealizedPnlRatio: null, marginMode: null } : ({} as never)) }), null)

  const fill = verifiedShareFromFill({
    instId: 'ETH-USDT',
    tradeId: 'T-100',
    orderId: 'O-9',
    fillPrice: '1591.8',
    fillSize: '1',
    fillPnl: '12.3',
    positionSide: 'short',
    side: 'sell',
    fee: '-0.1',
    ts: '1797854201424',
    leverage: '5',
  })
  check('체결 → 공유 대상', Boolean(fill))
  if (fill) {
    eq('체결 — source/key/tradeId', [fill.source, fill.key, fill.tradeId], ['fill', 'fill-T-100', 'T-100'])
    eq('체결 — 방향·레버리지·진입가', [fill.side, fill.leverage, fill.entry], ['short', 5, 1591.8])
    eq('체결 — 라벨', fill.label, 'ETH-USDT 숏 5x')
    eq('요청 — tradeId·instId', [verifiedShareRequestOf(fill).tradeId, verifiedShareRequestOf(fill).instId], ['T-100', 'ETH-USDT'])
  }
  eq('체결 방향 — positionSide 우선', fillSideOf({ positionSide: 'long', side: 'sell' } as never), 'long')
  eq('체결 방향 — side buy/sell 폴백', [fillSideOf({ positionSide: 'net', side: 'buy' } as never), fillSideOf({ positionSide: 'net', side: 'sell' } as never)], ['long', 'short'])
  eq('체결 — tradeId 없으면 null', verifiedShareFromFill({ instId: 'BTC-USDT', tradeId: '', orderId: '', fillPrice: '1', fillSize: '1', side: 'buy', ts: '1' }), null)
  eq('실체결 푸시 문구', verifiedTradePushMessage('도리안', 'BTC-USDT-SWAP', 'long'), '[실체결] 도리안님이 BTC 롱 타점을 공유했어요')
}

/* ------------------------------------------------------------ 2. 실체결 랭킹 */

{
  const mk = (over: Partial<SignalItem>): SignalItem => ({
    id: Math.random().toString(36),
    kind: 'signal',
    author: '도리안',
    instId: 'BTC-USDT-SWAP',
    side: 'long',
    entry: 100,
    tp: 110,
    sl: 95,
    leverage: 10,
    note: '',
    createdAt: Date.now(),
    status: 'open',
    ...over,
  })
  const signals: SignalItem[] = [
    mk({ author: '도리안', isVerifiedTrade: true, verifiedExchange: 'blofin', entry: 100, leverage: 10 }), // price 105 → +50%
    mk({ author: '도리안', isVerifiedTrade: true, verifiedExchange: 'blofin', side: 'short', entry: 100, leverage: 5, status: 'closed', closePrice: 90 }), // +50%
    mk({ author: '민수', isVerifiedTrade: true, verifiedExchange: 'blofin', entry: 100, leverage: 2 }), // price 105 → +10%
    mk({ author: '수동', entry: 100, leverage: 100 }), // not verified → ignored
    mk({ author: '다른거래소', isVerifiedTrade: true, verifiedExchange: 'other', entry: 100, leverage: 20 }),
  ]
  const prices = { 'BTC-USDT-SWAP': { last: 105 } }
  const rows = buildVerifiedRanking(signals, prices)
  eq('랭킹 — 실체결 BloFin 만 2명', rows.map((r) => r.author), ['도리안', '민수'])
  eq('랭킹 — 도리안 카운트·ROI 합·평균', [rows[0].count, rows[0].roiTotal, rows[0].roiAvg], [2, 100, 50])
  eq('랭킹 — 민수', [rows[1].count, rows[1].roiTotal, rows[1].roiAvg], [1, 10, 10])
  eq('랭킹 — 승률 포함 설명', verifiedRankSub(rows[0]), '실체결 2회 · 평균 ROI +50.0% · 승률 100%')
  eq('검증 판정 — 수동 타점 제외', [isVerifiedSignal(signals[3]), isVerifiedSignal(signals[0])], [false, true])
  eq('랭킹 — 빈 목록', buildVerifiedRanking([], prices), [])
}

/* ------------------------------------------------------------ 3. UID 인증 규칙 */

{
  eq('거래소 목록 — v0.19.0 BloFin 단독', UID_EXCHANGES.map((e) => [e.id, e.label]), [['blofin', '블로핀(BloFin)']])
  eq('UID 정규화 — 공백 제거', normalizeUid('  6114 3752015 '), '61143752015')
  eq('UID 유효 — 숫자', isValidUid('61143752015'), true)
  eq('UID 유효 — 영문/숫자/-/_', isValidUid('abc_123-XYZ'), true)
  eq('UID 무효 — 짧음', isValidUid('ab'), false)
  eq('UID 무효 — 기호', isValidUid('abc 123!'), false)
  eq('입력 오류 — 빈 값', uidInputError('  '), '거래소 UID를 입력해 주세요')
  check('입력 오류 — 형식', (uidInputError('!') ?? '').includes('3~64자'))
  eq('입력 오류 — 정상 null', uidInputError('61143752015'), null)
  eq('상태 라벨', [uidStatusLabel(null), uidStatusLabel('pending'), uidStatusLabel('verified'), uidStatusLabel('rejected')], ['미인증', '심사 중', '인증 완료', '거절됨'])
  eq('상태 문구 — 미인증', uidVerificationSummary(null), '미인증')
  eq('상태 문구 — 심사 중', uidVerificationSummary({ status: 'pending', uid: '61143752015' }), '심사 중 (UID 61143752015)')
  eq('상태 문구 — 인증 완료', uidVerificationSummary({ status: 'verified', uid: '61143752015' }), '인증 완료 · 인증 뱃지 적용됨 (UID 61143752015)')
  check('상태 문구 — 거절', uidVerificationSummary({ status: 'rejected', uid: '1' }).includes('다시 신청'))
  eq('거래소 라벨 — BloFin 만', [exchangeLabelOf('blofin'), exchangeLabelOf('other')], ['블로핀', '거래소'])
  eq('에러 문구 — 권한', uidErrorMessage('forbidden'), '운영자만 승인·거절할 수 있어요')
  check('에러 문구 — 기본', uidErrorMessage('network').includes('다시 시도'))

  const parsed = parseUidVerification({
    discord_id: '1185166784005947432',
    exchange: 'blofin',
    uid: '61143752015',
    status: 'pending',
    requested_nickname: '도리안',
    updated_at: '2026-12-21T12:00:00.000Z',
  })
  check('행 파싱', Boolean(parsed))
  if (parsed) {
    eq('행 파싱 값', [parsed.discordId, parsed.exchange, parsed.uid, parsed.status, parsed.nickname], ['1185166784005947432', 'blofin', '61143752015', 'pending', '도리안'])
  }
  eq('행 파싱 — 빈 값 null', parseUidVerification({ discord_id: '', uid: '' }), null)
  const list = parseUidVerificationList([
    { discord_id: 'a', exchange: 'blofin', uid: '12345', status: 'verified' },
    { discord_id: 'b', exchange: 'blofin', uid: '67890', status: 'pending' },
    { discord_id: 'c', exchange: 'other', uid: '99999', status: 'pending' },
    { nope: true },
  ])
  eq('목록 파싱 — BloFin 2건만', list.length, 2)
  eq('거래소 선택 — BloFin 행 보존', pickVerification(list, 'blofin')?.status, 'verified')
  eq('대기 건수', pendingCount(list), 1)
}

/* ------------------------------------------------------------ 4. 클라이언트 래퍼 */

{
  const parsed = parseExchangeConnection({
    exchange: 'blofin',
    status: 'connected',
    keyLabel: 'abcd••••••5678',
    uid: '61143752015',
    updated_at: '2026-12-21T12:00:00.000Z',
  })
  eq('연동 파싱 — uid 포함', parsed?.uid, '61143752015')
  const noUid = parseExchangeConnection({ exchange: 'blofin', status: 'disconnected' })
  eq('연동 파싱 — uid 없으면 생략', 'uid' in (noUid ?? {}), false)
  check('공유 에러 — 중복', shareErrorMessage('DUPLICATE').includes('이미 공유'))
  check('공유 에러 — 못 찾음', shareErrorMessage('NOT_FOUND').includes('찾지 못했'))
  const wrapper = readFileSync('src/lib/exchanges/blofinConnection.ts', 'utf8')
  check('클라이언트 — shareVerifiedTrade 액션', wrapper.includes("action: 'share_verified_trade'") && wrapper.includes('export async function shareVerifiedTrade'))
  check('클라이언트 — 도쿄 리전 강제 유지', wrapper.includes("BLOFIN_SYNC_REGION = 'ap-northeast-1'") && wrapper.includes('forceFunctionRegion=') && !wrapper.includes("'x-region'"))
  check('클라이언트 — duplicate/not_found 매핑', wrapper.includes("case 'duplicate':") && wrapper.includes("return 'DUPLICATE'") && wrapper.includes("return 'NOT_FOUND'"))
}

/* ------------------------------------------------------------ 5. Edge Function */

{
  const fn = readFileSync('supabase/functions/blofin-sync/index.ts', 'utf8')
  check('엣지 — share_verified_trade 액션', fn.includes("action === 'share_verified_trade'") && fn.includes('handleShareVerifiedTrade'))
  check('엣지 — 서버 재조회 검증(positions · fills-history)', fn.includes('/api/v1/account/positions') && fn.includes('/api/v1/trade/fills-history?limit=100') && fn.includes('resolveVerifiedTrade'))
  check('엣지 — service_role 로 실체결 메타 INSERT', fn.includes('is_verified_trade: true') && fn.includes("verified_exchange: 'blofin'") && fn.includes('exchange_fill_id: trade.fillId'))
  check('엣지 — 고유 체결 ID(포지션·체결)', fn.includes('blofin:position:') && fn.includes('blofin:fill:'))
  check('엣지 — 중복 게시 방지(사전 조회 + 409)', fn.includes("error: 'duplicate'") && fn.includes('feed_items?verified_exchange=eq.blofin&exchange_fill_id=eq.'))
  check('엣지 — 팔로워 조회(follows → profiles → push_subscriptions)', fn.includes('/rest/v1/follows?following_name=eq.') && fn.includes('/rest/v1/push_subscriptions?user_id=in.(') && fn.includes('notifyFollowers'))
  check('엣지 — send-push 호출 · 실체결 문구', fn.includes('/functions/v1/send-push') && fn.includes("title: '[실체결]'") && fn.includes('님이 ${base} ${sideKo} 타점을 공유했어요'))
  check('엣지 — 기존 4액션 유지', ["action === 'connect'", "action === 'sync'", "action === 'disconnect'"].every((s) => fn.includes(s)))
  check('엣지 — 시크릿 원문·로그 없음', !/console\.(log|error|warn)/.test(fn) && fn.includes('return json({ ok: true, uid, readOnly: true, connection })'))
  check('엣지 — 연결 uid 저장', fn.includes('uid: uid.slice(0, 64)') && fn.includes('uid: row.uid ?? null'))

  const sendPush = readFileSync('supabase/functions/send-push/index.ts', 'utf8')
  check('send-push — userIds 필터', sendPush.includes('payload.userIds') && sendPush.includes('targetIds.has(String(sub.user_id))'))
  check('send-push — tag/url 덮어쓰기', sendPush.includes('payload.tag ??') && sendPush.includes('payload.url ??'))
}

/* ------------------------------------------------------------ 6. SQL */

{
  const v105 = readFileSync('supabase/v105_verified_trade_share.sql', 'utf8')
  check('SQL v105 — 부분 유니크 인덱스', v105.includes('feed_items_verified_exchange_fill_uidx') && v105.includes('where is_verified_trade = true'))
  check('SQL v105 — 실체결은 전체 푸시 제외', v105.includes('notify_feed_push') && v105.includes('if coalesce(new.is_verified_trade, false) then') && v105.includes('return new;'))
  const v110 = readFileSync('supabase/v110_uid_verification.sql', 'utf8')
  check('SQL v110 — uid_verifications 테이블(BloFin 단독)', v110.includes('create table if not exists public.uid_verifications') && v110.includes("exchange in ('blofin')") && v110.includes("status in ('pending', 'verified', 'rejected')") && !v110.includes('alphax'))
  check('SQL v110 — RLS 본인/운영자 SELECT', v110.includes('uid_verifications_select_own_or_operator') && v110.includes('public.is_operator()'))
  check('SQL v110 — submit_uid_verification', v110.includes('create or replace function public.submit_uid_verification(p_exchange text, p_uid text)') && v110.includes("status = 'pending'"))
  check('SQL v110 — review_uid_verification + 인증 뱃지(is_member)', v110.includes('create or replace function public.review_uid_verification(p_discord_id text, p_approve boolean)') && v110.includes('set is_member = true') && v110.includes('point_wallets'))
  check('SQL v110 — exchange_connections.uid · RPC 반환', v110.includes('add column if not exists uid text') && v110.includes("'uid', ec.uid"))
  const schema = readFileSync('supabase/schema.sql', 'utf8')
  check('schema.sql — v0.11.0 절 병합', schema.includes('v0.11.0 — 실체결 1탭 공유') && schema.includes('v0.11.0 — 거래소 UID 인증 신청·심사') && schema.includes('create or replace function public.review_uid_verification'))
}

/* ------------------------------------------------------------ 7. 화면 */

{
  const feed = readFileSync('src/components/FeedScreen.tsx', 'utf8')
  const tabBlock = feed.slice(feed.indexOf('const FILTER_TABS'), feed.indexOf('const FILTER_TABS') + 500)
  check('피드 — 필터 순서 전체·타점·실체결·투표·채팅·팔로잉', ["전체", "타점", "실체결", "투표", "채팅", "팔로잉"].every((label) => tabBlock.includes(`label: '${label}'`)) && tabBlock.indexOf('실체결') < tabBlock.indexOf('투표'))
  check('피드 — 실체결 필터 isVerifiedTrade === true', feed.includes("filter === 'verified'") && feed.includes('item.isVerifiedTrade === true'))
  check('피드 — BloFin 시트·미션 배너 진입점(v0.19.0 복귀)', feed.includes('<VerifiedShareSheet') && feed.includes('<BloFinConnectSheet') && feed.includes('<ExchangeMissionSheet') && feed.includes('liveExchanges()'))

  const compose = readFileSync('src/components/ComposeSheet.tsx', 'utf8')
  check('올리기 시트 — BloFin 실체결 항목(v0.19.0 복귀)', compose.includes('onVerifiedShare') && compose.includes('onBloFin') && compose.includes('onSignal') && compose.includes('onPoll'))

  const wallet = readFileSync('src/components/WalletScreen.tsx', 'utf8')
  check('지갑 — 실체결 공유·최근 체결 BloFin 카드(v0.19.0 복귀)', wallet.includes('data-bfba-share') && wallet.includes('blofinSnapshot'))
  check('지갑 — BloFin 실잔고 카드 · 데모 진입(AlphaX 없음)', wallet.includes('data-bfba-card') && !wallet.includes('AlphaX') && wallet.includes('data-wallet-demo-entry'))

  const rank = readFileSync('src/components/RankingSheet.tsx', 'utf8')
  check('랭킹 — 실체결 탭', rank.includes('data-rank-tab="verified"') && rank.includes('실체결') && rank.includes('buildVerifiedRanking') && rank.includes('isVerifiedSignal'))
  check('랭킹 — 빈 상태 BloFin CTA(v0.19.0 복귀)', rank.includes('data-rank-verified-empty') && rank.includes('data-rank-verified-cta') && rank.includes('블로핀') && rank.includes('data-weekly-cta'))

  const uidSheet = readFileSync('src/components/UidVerificationSheet.tsx', 'utf8')
  check('UID 시트 — 거래소 선택·UID 입력·인증 신청', uidSheet.includes('UID_EXCHANGES') && uidSheet.includes('data-uid-input') && uidSheet.includes('인증 신청') && uidSheet.includes('data-uid-submit'))
  check('UID 시트 — 상태 표시', uidSheet.includes('data-uid-status') && uidSheet.includes('uidVerificationSummary'))
  check('UID 시트 — 블로핀 연동 uid 프리필', uidSheet.includes('loadExchangeConnections') && uidSheet.includes('data-uid-suggest'))

  const vshare = readFileSync('src/components/VerifiedShareSheet.tsx', 'utf8')
  check('실체결 시트 — 포지션·체결 불러와 공유', vshare.includes('실체결 포지션 불러오기') && vshare.includes('shareVerifiedTrade(') && vshare.includes('data-vshare-share') && vshare.includes('data-vshare-unconnected'))

  const admin = readFileSync('src/components/AdminPanel.tsx', 'utf8')
  check('어드민 — UID 인증 대기 목록·승인/거절', admin.includes('UID 인증 대기') && admin.includes('data-admin-uid-approve') && admin.includes('data-admin-uid-reject') && admin.includes('reviewUidVerification'))

  const settings = readFileSync('src/components/SettingsScreen.tsx', 'utf8')
  check('설정 — BloFin 연동·UID 행(v0.19.0 복귀)', settings.includes('data-uid-entry') && settings.includes('<UidVerificationSheet') && settings.includes('data-bf-entry'))

  const mission = readFileSync('src/components/ExchangeMissionSheet.tsx', 'utf8')
  check('거래소 미션 — 앱 내 UID 인증 신청', mission.includes('data-exm-uid') && mission.includes('UID 인증 신청') && mission.includes('<UidVerificationSheet'))
}

{
  // v0.19.0 — BloFin 전면 복귀 (AlphaX UI 제거)
  const wallet2 = readFileSync('src/components/WalletScreen.tsx', 'utf8')
  check('지갑 — BloFin 카드 · 데모 진입(AlphaX 없음)', wallet2.includes('data-bfba-card') && !wallet2.includes('AlphaX') && wallet2.includes('data-wallet-demo-entry'))
  const settings2 = readFileSync('src/components/SettingsScreen.tsx', 'utf8')
  check('설정 — BloFin API 연동·UID 행(v0.19.0 복귀)', settings2.includes('data-bf-entry') && settings2.includes('data-uid-entry') && settings2.includes('BloFinConnectSheet'))
  const feed2 = readFileSync('src/components/FeedScreen.tsx', 'utf8')
  check('피드 — BloFin 미션 배너·연동 시트(v0.19.0 복귀)', feed2.includes('liveExchanges()') && feed2.includes('BloFinConnectSheet') && feed2.includes('VerifiedShareSheet'))
  const compose2 = readFileSync('src/components/ComposeSheet.tsx', 'utf8')
  check('올리기 시트 — BloFin 실체결 항목(v0.19.0 복귀)', compose2.includes('onBloFin') && compose2.includes('onVerifiedShare'))
  const mission = readFileSync('src/lib/exchangeMission.ts', 'utf8')
  check('미션 — BloFin 단독 설정 유지(라이브러리 보존)', mission.includes("EXCHANGES: ExchangeConfig[] = [BLOFIN]") && mission.includes("id: 'blofin'"))
  const uid = readFileSync('src/components/UidVerificationSheet.tsx', 'utf8')
  check('UID 시트 — BloFin 단독 안내', uid.includes('UID_EXCHANGES') && !/알파엑스|alphax/i.test(uid))
  const referral = readFileSync('src/lib/exchanges/blofinReferral.ts', 'utf8')
  check('BloFin 추천코드 — Anbdht · blofin.cloud 링크', referral.includes("BLOFIN_REFERRAL_CODE = 'Anbdht'") && referral.includes('https://www.blofin.cloud/register?referral_code=Anbdht'))
}

/* ------------------------------------------------------------ 8. CSS · 버전 */

{
  const css = readFileSync('src/styles/v105.css', 'utf8')
  for (const sel of [
    '.filter-row--six .ftab',
    '.bfb-share-btn',
    '.bfb-share-btn.is-done',
    '.rank-tabs',
    '.rank-tab.is-active',
    '.rank-verified-empty',
    '.rank-cta',
    '.verified-tag',
    '.uid-entry-card',
    '.uid-status-card',
    '.uid-exchange-tab.is-active',
    '.vshare-row',
    '.vshare-share-btn',
    '.admin-uid-btn',
    '.exm-uid',
  ]) {
    check(`CSS 선택자 ${sel}`, css.includes(sel))
  }
  check('CSS — 실체결 필터 줄바꿈 금지', /\.filter-row--six \.ftab\s*\{[^}]*white-space:\s*nowrap/s.test(css))
  check('CSS — 외부 리소스 url() 없음', !/url\(/.test(css))

  const styles = readFileSync('src/styles.css', 'utf8')
  const imports = [...styles.matchAll(/@import\s+'\.\/styles\/([^']+)';/g)].map((m) => m[1])
  eq('styles.css 마지막 import 가 v170-monochrome.css', imports[imports.length - 1], 'v170-monochrome.css')

  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.19.0', pkg.version, '0.19.0')
  check('test 스크립트에 test:v110 포함', pkg.scripts.test.includes('test:v110'))
  check('test:v110 스크립트 존재', Boolean(pkg.scripts['test:v110']))
}

if (failures > 0) {
  console.error(`\n${failures} of ${checks} checks failed`)
  process.exit(1)
}
console.log(`✓ ${checks} checks passed`)
