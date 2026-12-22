/* Groon v0.12.2 — 실시간 PnL · 실체결 숨기기 · 1줄 브리핑 + 보안 패치(C1·H1·M4·M5·M6·M8·M1)
 *
 *  · privacy: 실체결 숨김 판정 · UI 필터 · RPC 응답 파싱 · 공유 잠금 문구
 *  · briefing: 0원 1줄 브리핑 포맷(실제 계산 숫자만) · 피드 롱/숏 비율 · 외부 유료 AI 없음
 *  · livePnl: OKX 실시간 시세 기반 PnL·ROI·청산가 계산 · 합계 · blofin-sync 주기 조건
 *  · 보안: SQL(v122/v122_security_patch/schema) · Edge Functions · vercel.json · sw.js
 *  · 버전: package.json 0.12.2 · sw.js 캐시 groon-v0.13.0 · v122.css import
 */
import { existsSync, readFileSync } from 'node:fs'
import {
  filterSignalsForViewer,
  hiddenAuthorsFromProfiles,
  isVerifiedHiddenFromViewer,
  normalizeAuthorKey,
  parseSetTradePrivacy,
  TRADE_HIDDEN_SHARE_MESSAGE,
  tradePrivacyHint,
} from '../src/lib/privacy'
import {
  briefingBaseOf,
  buildMarketBriefing,
  feedLongShortOf,
  formatBriefingChange,
  formatBriefingFunding,
} from '../src/lib/briefing'
import {
  applyLivePrices,
  liveMarkPriceOf,
  livePositionMetrics,
} from '../src/lib/exchanges/livePnl'
import { summarizeBloFinPositions, type BloFinSyncSnapshot } from '../src/lib/exchanges/blofin'
import {
  BLOFIN_MAX_POLL_MS,
  BLOFIN_MIN_POLL_MS,
  BLOFIN_POLL_INTERVAL_MS,
  nextBloFinSyncDelay,
  shouldPauseBloFinSync,
  shouldPollBloFinSync,
  shouldSyncOnFocus,
} from '../src/lib/exchanges/liveSync'
import type { SignalItem } from '../src/lib/types'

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

function near(name: string, actual: number | null | undefined, expected: number, eps = 1e-6): void {
  check(name, typeof actual === 'number' && Math.abs(actual - expected) <= eps, { actual, expected })
}

function read(path: string): string {
  return readFileSync(path, 'utf8')
}

function signal(partial: Partial<SignalItem> & Pick<SignalItem, 'id' | 'author'>): SignalItem {
  return {
    kind: 'signal',
    instId: 'BTC-USDT-SWAP',
    side: 'long',
    entry: 100,
    tp: 110,
    sl: 95,
    leverage: 10,
    note: '',
    createdAt: 1,
    status: 'open',
    ...partial,
  }
}

/* ------------------------------------------------------------ 1. 실체결 프라이버시 */

{
  eq('숨김 공유 문구', TRADE_HIDDEN_SHARE_MESSAGE, '현재 실체결 숨김 중 — 공개로 전환 후 공유 가능')
  eq('닉네임 키 정규화', normalizeAuthorKey('  Alice '), 'alice')

  const verified = signal({ id: 'v1', author: 'Alice', isVerifiedTrade: true, verifiedExchange: 'blofin' })
  const manual = signal({ id: 'm1', author: 'Alice' })
  check('숨김 — 실체결 아니면 공개', isVerifiedHiddenFromViewer(manual, 'Bob', ['alice']) === false)
  check('숨김 — 본인에게는 보임', isVerifiedHiddenFromViewer(verified, 'alice', ['alice']) === false)
  check('숨김 — 다른 유저에게 숨김(대소문자 무시)', isVerifiedHiddenFromViewer(verified, 'Bob', ['ALICE']) === true)
  check('숨김 — 숨김 목록에 없으면 공개', isVerifiedHiddenFromViewer(verified, 'Bob', ['carol']) === false)

  const list = [verified, manual, signal({ id: 'v2', author: 'Bob', isVerifiedTrade: true, verifiedExchange: 'blofin' })]
  eq(
    '목록 필터 — Bob 에게 숨김 + 본인 타점 유지',
    filterSignalsForViewer(list, 'Bob', ['alice']).map((s) => s.id),
    ['m1', 'v2'],
  )
  eq('목록 필터 — Alice 본인은 전부 보임', filterSignalsForViewer(list, 'Alice', ['alice']).length, 3)
  eq(
    'hiddenAuthorsFromProfiles — true 만',
    [...hiddenAuthorsFromProfiles([
      { nickname: ' Alice ', hide_verified_trades: true },
      { nickname: 'Bob', hide_verified_trades: false },
      { nickname: 'Carol' },
    ])],
    ['alice'],
  )

  const ok = parseSetTradePrivacy({ ok: true, hide_verified_trades: true })
  eq('RPC 파싱 — 성공', [ok.ok, ok.hidden, ok.error], [true, true, null])
  const bad = parseSetTradePrivacy({ ok: false, error: 'not_logged_in' })
  eq('RPC 파싱 — 실패', [bad.ok, bad.hidden, bad.error], [false, false, 'not_logged_in'])
  check('힌트 — 켜짐 문구', tradePrivacyHint(true).includes('보이지 않고'))
  check('힌트 — 꺼짐 문구', tradePrivacyHint(false).includes('켜면'))

  const settings = read('src/components/SettingsScreen.tsx')
  check('SettingsScreen — 내 실체결 내역 숨기기 스위치', settings.includes('label="내 실체결 내역 숨기기"'))
  check('SettingsScreen — useTradePrivacy 즉시 저장', settings.includes('useTradePrivacy') && settings.includes('tradePrivacy.update(value)'))
  check('SettingsScreen — 토스트 안내', settings.includes('내 실체결 내역을 숨겼어요') && settings.includes('다시 공개했어요'))
  check('SettingsScreen — 타인 비공개 안내 힌트', settings.includes('tradePrivacyHint'))

  const wallet = read('src/components/WalletScreen.tsx')
  check('WalletScreen — 숨김 중 공유 잠금', wallet.includes('if (tradePrivacy.hidden)') && wallet.includes('TRADE_HIDDEN_SHARE_MESSAGE'))
  const share = read('src/components/VerifiedShareSheet.tsx')
  check('VerifiedShareSheet — 숨김 중 공유 잠금 + 배너', share.includes('tradePrivacy.hidden') && share.includes('vshare-private'))
  check('RankingSheet — 숨김 유저 실체결 제외(이중 잠금)', read('src/components/RankingSheet.tsx').includes('filterSignalsForViewer'))
  const profile = read('src/components/ProfileDetailSheet.tsx')
  check('ProfileDetailSheet — hideVerifiedTrades 필터', profile.includes('hideVerifiedTrades') && profile.includes('visibleSignals') && profile.includes('isVerifiedTrade'))
  check('FeedScreen — 숨김 유저 실체결 필터', read('src/components/FeedScreen.tsx').includes('isVerifiedHiddenFromViewer'))
}

/* ------------------------------------------------------------ 2. 0원 AI 1줄 브리핑 */

{
  eq('펀딩 포맷 — +0.012%', formatBriefingFunding(0.012), '+0.012%')
  eq('펀딩 포맷 — 음수', formatBriefingFunding(-0.005), '-0.005%')
  eq('펀딩 포맷 — 0', formatBriefingFunding(0), '0.000%')
  eq('변동률 포맷 — +2.4%', formatBriefingChange(2.4), '+2.4%')
  eq('변동률 포맷 — 음수', formatBriefingChange(-1.26), '-1.3%')
  eq('base — instId 축약', briefingBaseOf('BTC-USDT-SWAP'), 'BTC')
  eq('base — 소문자 instId', briefingBaseOf('eth-usdt-swap'), 'ETH')

  eq(
    '브리핑 — 예시와 정확히 일치',
    buildMarketBriefing({ base: 'BTC', fundingPct: 0.012, changePct: 2.4, longCount: 68, shortCount: 32 }),
    'BTC 펀딩 +0.012% · 24h +2.4% · 피드 롱 68% 쏠림',
  )
  eq(
    '브리핑 — 숏 쏠림',
    buildMarketBriefing({ base: 'ETH-USDT-SWAP', fundingPct: -0.004, changePct: -1.2, longCount: 20, shortCount: 80 }),
    'ETH 펀딩 -0.004% · 24h -1.2% · 피드 숏 80% 쏠림',
  )
  eq(
    '브리핑 — 롱·숏 50:50',
    buildMarketBriefing({ base: 'SOL', fundingPct: 0, changePct: 0, longCount: 5, shortCount: 5 }),
    'SOL 펀딩 0.000% · 24h 0.0% · 피드 롱·숏 50%',
  )
  eq(
    '브리핑 — 펀딩 없음 → 24h 앞에 코인',
    buildMarketBriefing({ base: 'BTC', fundingPct: null, changePct: 2.4, longCount: 0, shortCount: 0 }),
    'BTC 24h +2.4%',
  )
  eq(
    '브리핑 — 피드 없음 → 펀딩·변동률만',
    buildMarketBriefing({ base: 'BTC', fundingPct: 0.012, changePct: 2.4 }),
    'BTC 펀딩 +0.012% · 24h +2.4%',
  )
  eq('브리핑 — 값 없음 → null(배지 숨김)', buildMarketBriefing({ base: 'BTC' }), null)

  const feed = feedLongShortOf([
    { kind: 'signal', side: 'long', status: 'open' },
    { kind: 'signal', side: 'long', status: 'open' },
    { kind: 'signal', side: 'short', status: 'open' },
    { kind: 'signal', side: 'short', status: 'closed' },
    { kind: 'chat' },
    { kind: 'poll' },
  ])
  eq('피드 롱/숏 — 종료 타점 제외', [feed.long, feed.short, feed.longPct, feed.majority], [2, 1, 67, 'long'])
  eq('피드 없음', feedLongShortOf([]).longPct, null)

  const briefingSrc = read('src/lib/briefing.ts') + read('src/hooks/useMarketBriefing.ts') + read('src/components/MarketBriefing.tsx')
  check('0원 — 유료 AI API 호출 없음', !/openai\.com|api\.anthropic|generativelanguage|ai\.google|api\.cohere|perplexity/i.test(briefingSrc))
  check('브리핑 — OKX 공개 시세만(fetchFundingRate)', read('src/hooks/useMarketBriefing.ts').includes('fetchFundingRate'))
  check('차트 상단 — MarketBriefing', read('src/components/ChartScreen.tsx').includes('<MarketBriefing') && read('src/components/ChartScreen.tsx').includes('fundingPct={depth.funding}'))
  check('예측 상단 — MarketBriefing', read('src/components/PredictScreen.tsx').includes('<MarketBriefing'))
  const css = read('src/styles/v122.css')
  check('브리핑 배지 — ellipsis 로 가로 넘침 0', /\.mkt-brief-text\s*\{[^}]*overflow:\s*hidden[^}]*white-space:\s*nowrap[^}]*text-overflow:\s*ellipsis/s.test(css))
  check('브리핑 배지 — max-width 100% · min-width 0', /\.mkt-brief\s*\{[^}]*max-width:\s*100%[^}]*min-width:\s*0/s.test(css))
}

/* ------------------------------------------------------------ 3. 실시간 PnL · ROI · 청산가 */

{
  const pos = {
    positionId: 'p1',
    instId: 'BTC-USDT',
    side: 'long' as const,
    leverage: 10,
    contracts: 1,
    entryPrice: 100,
    markPrice: 100,
    unrealizedPnl: 0,
    unrealizedPnlRatio: 0,
    marginMode: 'cross',
    liquidationPrice: 90,
    margin: 100,
  }
  const m = livePositionMetrics(pos, 101)
  near('롱 10x — 실시간 ROI 10%', m.roi, 0.1, 1e-9)
  near('롱 10x — 실시간 PnL +10 USDT', m.pnl, 10, 1e-9)
  eq('청산가 전달', m.liquidationPrice, 90)

  const shortPos = { ...pos, side: 'short' as const, entryPrice: 200, leverage: 5, margin: 50 }
  const ms = livePositionMetrics(shortPos, 196)
  near('숏 5x — 하락 시 +10%', ms.roi, 0.1, 1e-9)
  near('숏 5x — 실시간 PnL +5 USDT', ms.pnl, 5, 1e-9)

  const noLive = livePositionMetrics(pos, null)
  eq('실시간가 없으면 스냅샷 값', [noLive.roi, noLive.pnl], [0, 0])

  const implied = livePositionMetrics({ ...pos, margin: undefined, markPrice: 100.5, unrealizedPnl: 5, unrealizedPnlRatio: 0.05 }, 102)
  near('증거금 없으면 스냅샷 PnL/ROI 로 역산', implied.pnl, 20, 1e-6)

  const snapshot: BloFinSyncSnapshot = {
    totalEquity: 1000,
    available: 900,
    unrealizedPnl: 0,
    currency: 'USDT',
    positions: [pos],
    fills: [],
    syncedAt: 1,
  }
  const live = applyLivePrices(snapshot, { 'BTC-USDT-SWAP': { last: 102 } })
  near('실시간 총 자산 = 1000 + (20 − 0)', live.liveEquity, 1020, 1e-6)
  near('실시간 미실현 합계', live.liveUnrealizedPnl, 20, 1e-6)
  eq('실시간 플래그', [live.live, live.positions[0].liveRoi !== null], [true, true])
  eq('OKX 시세 없으면 live=false', applyLivePrices(snapshot, {}).live, false)

  eq('BloFin id → OKX id 시세 조회', liveMarkPriceOf({ instId: 'ETH-USDT' }, { 'ETH-USDT-SWAP': { last: 2500 } }), 2500)

  const parsed = summarizeBloFinPositions([
    {
      positionId: 'x', instId: 'SOL-USDT', positionSide: 'long', positions: '2', averagePrice: '100',
      leverage: '5', markPrice: '110', unrealizedPnl: '10', unrealizedPnlRatio: '0.1',
      liquidationPrice: '82.5', margin: '100',
    },
  ])
  eq('청산가·증거금 파싱', [parsed[0].liquidationPrice, parsed[0].margin], [82.5, 100])

  check('주기 — 15~30초 범위', BLOFIN_POLL_INTERVAL_MS >= BLOFIN_MIN_POLL_MS && BLOFIN_POLL_INTERVAL_MS <= BLOFIN_MAX_POLL_MS)
  const base = { connected: true, positionCount: 1, active: true, hidden: false }
  check('폴링 조건 — 연동+활성+보임+포지션>0', shouldPollBloFinSync(base))
  check('폴링 안 함 — 미연동', !shouldPollBloFinSync({ ...base, connected: false }))
  check('폴링 안 함 — 포지션 0건', !shouldPollBloFinSync({ ...base, positionCount: 0 }))
  check('폴링 안 함 — 백그라운드(document.hidden)', !shouldPollBloFinSync({ ...base, hidden: true }))
  check('폴링 안 함 — 지갑/피드 비활성', !shouldPollBloFinSync({ ...base, active: false }))
  eq('다음 동기화 지연 — 20초 주기', nextBloFinSyncDelay(base, 1000, 4000), BLOFIN_POLL_INTERVAL_MS - 3000)
  eq('다음 동기화 없음 — 0건', nextBloFinSyncDelay({ ...base, positionCount: 0 }, 1000, 4000), null)
  check('포커스 즉시 — 간격 충분', shouldSyncOnFocus(base, 0, 10_000))
  check('포커스 스킵 — 직후 중복 방지', !shouldSyncOnFocus(base, 10_000, 11_000))
  check('일시정지 — hidden', shouldPauseBloFinSync({ active: true, hidden: true }))

  const wallet = read('src/components/WalletScreen.tsx')
  check('지갑 — OKX 실시간 시세 + applyLivePrices', wallet.includes('applyLivePrices(blofinSnapshot, prices)') && wallet.includes('ensureTicker'))
  check('지갑 — 주기 동기화 + hidden 정지', wallet.includes('BLOFIN_POLL_INTERVAL_MS') && wallet.includes('document.hidden') && wallet.includes('shouldPollBloFinSync'))
  check('지갑 — 청산가 표시', wallet.includes('data-bfba-liq') && wallet.includes('청산가'))
  check('지갑 — 실시간 플래시', wallet.includes('useValueFlash') && read('src/styles/v122.css').includes('.is-flash-up'))
  check('피드 실체결 카드 — 실시간 PnL 플래시', read('src/components/SignalCard.tsx').includes('useValueFlash(pnl)'))
}

/* ------------------------------------------------------------ 4. SQL — 프라이버시 + 보안 패치 */

{
  const v122 = read('supabase/v122_privacy_and_live_pnl.sql')
  const sec = read('supabase/v122_security_patch.sql')
  const schema = read('supabase/schema.sql')

  check('v122 SQL — profiles.hide_verified_trades', /add column if not exists hide_verified_trades boolean not null default false/.test(v122))
  check('v122 SQL — set_trade_privacy RPC(본인만)', v122.includes('create or replace function public.set_trade_privacy(p_hide boolean)') && v122.includes('where id = v_uid') && v122.includes('grant execute on function public.set_trade_privacy(boolean) to authenticated'))
  check('v122 SQL — feed_items RLS 잠금', v122.includes('not public.author_hides_verified_trades(author)') && v122.includes('public.current_nickname()'))
  check('v122 SQL — signal_follows 잠금', v122.includes('is_verified_trade_hidden(signal_id)') && v122.includes('signal_follow_counts'))
  check('v122 SQL — user_metadata nickname 참조 0', !/user_metadata' ->> 'nickname'/.test(v122))
  check('v122 SQL — 공개 프로필 뷰 hide_verified_trades', v122.includes('hide_verified_trades') && v122.includes('create or replace view public.public_profiles'))

  check('보안 SQL — current_discord_id auth.identities', /create or replace function public\.current_discord_id\(\)[\s\S]*?from auth\.identities i[\s\S]*?lower\(i\.provider\) = 'discord'/.test(sec))
  check('보안 SQL — current_nickname 신설', sec.includes('create or replace function public.current_nickname()') && sec.includes('from public.profiles p') && sec.includes('where p.id = auth.uid()'))
  check('보안 SQL — is_operator user_metadata 제거', !sec.includes("user_metadata' ->> 'username'") && !sec.includes("'the_d0rian'"))
  check('보안 SQL — 이메일 폴백 email_confirmed_at 필수', sec.includes('u.email_confirmed_at is not null'))
  check('보안 SQL — is_operator app_admins', /exists \([\s\S]*?from public\.app_admins a[\s\S]*?a\.discord_id = public\.current_discord_id\(\)/.test(sec))
  check('보안 SQL — RLS 정책 current_nickname 치환', sec.includes('btrim(coalesce(public.current_nickname(), \'\')) = btrim(author)') && sec.includes('btrim(coalesce(public.current_nickname(), \'\')) = btrim(follower_name)'))
  check('보안 SQL — H1 유니크 부분 인덱스', sec.includes('create unique index if not exists uid_verifications_exchange_uid_verified_idx') && sec.includes('where status = \'verified\''))
  check('보안 SQL — H1 본인 연동 UID 일치 검사', sec.includes('uid_mismatch') && sec.includes('from public.exchange_connections ec') && sec.includes('btrim(coalesce(ec.uid, \'\')) = v_uid'))
  check('보안 SQL — H1 중복 UID 차단(unique_violation)', sec.includes('when unique_violation then') && sec.includes('uid_unavailable'))
  check('보안 SQL — M4 봇 RPC service_role 전용', sec.includes('revoke all on function public.bot_apply_points(text, integer, integer, text, boolean, boolean) from public, anon, authenticated') && sec.includes('revoke all on function public.bot_sync_wallets(jsonb) from public, anon, authenticated') && sec.includes('revoke all on function public.bot_sync_discord_nicknames(jsonb) from public, anon, authenticated') && sec.includes('revoke all on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) from public, anon, authenticated'))
  check('보안 SQL — M4 resolve_prediction anon 회수', sec.includes('revoke all on function public.resolve_prediction(uuid, text) from public, anon;'))
  check('보안 SQL — M8 profiles.email 보호 트리거', sec.includes('guard_profiles_email') && sec.includes('new.email := old.email') && sec.includes('create trigger profiles_guard_email'))
  check('보안 SQL — M8 public_profiles.is_admin app_admins', /create or replace view public\.public_profiles[\s\S]*?from public\.app_admins a[\s\S]*?as is_admin/.test(sec) && !/lower\(p\.email\) = 'hwangjunseong970@gmail\.com'\) as is_admin/.test(sec))

  check('schema.sql — v122 프라이버시 병합', schema.includes('v0.12.2 — 실체결 프라이버시 이중 잠금') && schema.includes('set_trade_privacy'))
  check('schema.sql — 보안 패치 병합', schema.includes('v0.12.2 보안 패치') && schema.includes('uid_verifications_exchange_uid_verified_idx') && schema.includes('current_nickname'))
  check('schema.sql — user_metadata nickname 참조 0', !schema.includes("auth.jwt() -> 'user_metadata' ->> 'nickname'"))
  check('schema.sql — current_discord_id metadata 제거', !/current_discord_id[\s\S]{0,400}?user_metadata' ->> 'provider_id'/.test(schema))
  check('schema.sql — is_operator username 검사 제거', !schema.includes("user_metadata' ->> 'username'"))
  check('schema.sql — profiles email 트리거 병합', schema.includes('create trigger profiles_guard_email'))
  check('schema.sql — H1 인덱스 병합', schema.includes('uid_verifications_exchange_uid_verified_idx'))
}

/* ------------------------------------------------------------ 5. Edge Functions · 헤더 · SW */

{
  const sync = read('supabase/functions/blofin-sync/index.ts')
  const oauth = read('supabase/functions/blofin-oauth/index.ts')
  const aff = read('supabase/functions/blofin-affiliate/index.ts')
  const push = read('supabase/functions/send-push/index.ts')
  const sw = read('public/sw.js')

  check('blofin-sync — identities only', sync.includes('user.identities') && sync.includes("lower(i.provider) = 'discord'") === false && sync.includes("String(ident?.provider ?? '').toLowerCase() !== 'discord'"))
  check('blofin-sync — user_metadata 신뢰 제거', !/user_metadata/.test(sync.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')))
  check('blofin-sync — profiles.nickname', sync.includes('profiles?id=eq.') && sync.includes('select=nickname,avatar_url'))
  check('blofin-sync — trade_hidden 차단', sync.includes("error: 'trade_hidden'") && sync.includes('현재 실체결 숨김 중 — 공개로 전환 후 공유 가능'))
  check('blofin-sync — 청산가·증거금 반환', sync.includes('liquidationPrice:') && sync.includes('margin:'))
  check('blofin-oauth — identities only', oauth.includes('discordIdOfIdentity') && !/user_metadata/.test(oauth.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')))
  check('blofin-affiliate — identities only · operator RPC', aff.includes('discordIdOf') && aff.includes('rpc/is_operator') && !/user_metadata/.test(aff.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')))
  check('blofin-affiliate — H1 본인 UID 일치', aff.includes('connectedBloFinUidOf') && aff.includes('ownUid !== uid'))
  check('blofin-affiliate — 열거 방지 단일 pending', !aff.includes("reason: 'not_invitee'") && aff.includes("return json({ ok: true, verified: false, status: 'pending' })"))
  check('send-push — jwtRole 제거 · 상수시간 비교', !push.includes('jwtRole') && push.includes('timingSafeEqual') && push.includes('!timingSafeEqual(token, serviceKey)'))
  check('sw.js — 알림 클릭 same-origin 검증', sw.includes('safeNotificationTarget') && sw.includes('resolved.origin !== self.location.origin') && sw.includes('clients.openWindow(target)'))

  const vercel = JSON.parse(read('vercel.json')) as { headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }> }
  const headerMap = new Map(vercel.headers[0].headers.map((h) => [h.key, h.value]))
  check('vercel.json — CSP', Boolean(headerMap.get('Content-Security-Policy')))
  check('vercel.json — CSP 인라인·호스트 허용', (() => {
    const csp = headerMap.get('Content-Security-Policy') ?? ''
    return csp.includes("script-src 'self' 'unsafe-inline'") && csp.includes('https://cdn.jsdelivr.net') && csp.includes('https://egvgrjrfirkoegvscohw.supabase.co') && csp.includes('wss://ws.okx.com') && csp.includes('https://api.upbit.com') && csp.includes('https://open.er-api.com') && csp.includes("frame-ancestors 'none'")
  })())
  eq('vercel.json — nosniff', headerMap.get('X-Content-Type-Options'), 'nosniff')
  eq('vercel.json — X-Frame-Options', headerMap.get('X-Frame-Options'), 'DENY')
  eq('vercel.json — Referrer-Policy', headerMap.get('Referrer-Policy'), 'strict-origin-when-cross-origin')
  check('vercel.json — Permissions-Policy', (headerMap.get('Permissions-Policy') ?? '').includes('camera=()'))
}

/* ------------------------------------------------------------ 6. 버전 · 스타일 · 테스트 스크립트 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 버전 0.13.0', pkg.version, '0.13.0')
  check('test 스크립트에 test:v122 포함', pkg.scripts.test.includes('test:v122'))
  check('test:v122 — tests/v122.test.ts', pkg.scripts['test:v122']?.includes('tests/v122.test.ts') ?? false)
  check('sw.js — 캐시 groon-v0.13.0', read('public/sw.js').includes("const CACHE = 'groon-v0.13.0'"))
  check('styles.css — v122.css import', read('src/styles.css').includes("@import './styles/v122.css'"))
  check('v122.css 실존', existsSync('src/styles/v122.css'))
  check('App — liveActive 를 WalletScreen 에 전달', read('src/App.tsx').includes("liveActive={tab === 'wallet' || tab === 'chat'}"))
}

if (failures > 0) {
  console.error(`\n${failures} of ${checks} checks failed`)
  process.exit(1)
}
console.log(`v122: ${checks} checks passed`)
