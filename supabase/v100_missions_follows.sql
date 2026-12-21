-- =====================================================================
-- v0.10.0 — 오늘의 미션 포인트 지급 · 따라타기 실시간 집계 · 포인트 내역
--
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다(여러 번 실행해도 안전).
--
-- 1) point_transactions — 포인트 입출금 내역(지갑 '최근 내역'용).
--    쓰기는 아래 security definer RPC 전용, 읽기는 본인 행만.
-- 2) daily_mission_claims — '오늘의 미션' KST 하루 1회 수령 기록.
--    (discord_id, mission_key, claim_day) 기본키로 중복 수령을 DB가 막는다.
-- 3) claim_daily_mission(p_mission_key) — 서버 검증 RPC.
--      · 'predict' : 오늘(KST) prediction_bets 에 내 베팅이 1건 이상
--      · 'feed'    : 오늘(KST) 내 닉네임으로 올린 타점(signal) 또는 투표(poll) 1건 이상
--    완료했고 오늘 아직 안 받았으면 +500P 를 point_wallets 에 적립하고
--    daily_mission_claims · point_transactions 에 기록한다.
-- 4) signal_follows — 타점 카드 [따라타기] 공유 집계.
--      · follow_signal(p_signal_id) / unfollow_signal(p_signal_id) RPC 전용
--      · signal_follow_counts(uuid[]) 로 카드별 'N명 따라타는 중' 카운트
--      · Realtime publication 등록 → 카드 배지가 실시간으로 바뀐다
-- =====================================================================

-- ---------------------------------------------------------------
-- 1) point_transactions — 포인트 내역
-- ---------------------------------------------------------------
create table if not exists public.point_transactions (
  id uuid primary key default gen_random_uuid(),
  discord_id text not null,
  amount integer not null,
  kind text not null default 'etc',
  reason text not null default '',
  ref_id text,
  created_at timestamptz not null default now()
);
create index if not exists point_transactions_user_idx
  on public.point_transactions (discord_id, created_at desc);
alter table public.point_transactions enable row level security;
drop policy if exists "point_transactions_select_own" on public.point_transactions;
create policy "point_transactions_select_own"
  on public.point_transactions for select
  to authenticated
  using (discord_id = public.current_discord_id());
-- INSERT/UPDATE/DELETE 정책 없음 = RPC·service_role 전용.

-- ---------------------------------------------------------------
-- 2) daily_mission_claims — 오늘의 미션 수령 기록 (KST 일일 1회)
-- ---------------------------------------------------------------
create table if not exists public.daily_mission_claims (
  discord_id text not null,
  mission_key text not null check (mission_key in ('predict', 'feed')),
  claim_day date not null,
  points integer not null check (points > 0),
  created_at timestamptz not null default now(),
  primary key (discord_id, mission_key, claim_day)
);
create index if not exists daily_mission_claims_day_idx
  on public.daily_mission_claims (claim_day);
alter table public.daily_mission_claims enable row level security;
drop policy if exists "daily_mission_claims_select_own" on public.daily_mission_claims;
create policy "daily_mission_claims_select_own"
  on public.daily_mission_claims for select
  to authenticated
  using (discord_id = public.current_discord_id());
-- INSERT/UPDATE/DELETE 정책 없음 = claim_daily_mission RPC 전용.

-- ---------------------------------------------------------------
-- 3) claim_daily_mission — 서버 검증 후 +500P 하루 1회 지급
-- ---------------------------------------------------------------
create or replace function public.claim_daily_mission(p_mission_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := public.current_discord_id();
  v_key text := lower(btrim(coalesce(p_mission_key, '')));
  v_day date := (now() at time zone 'Asia/Seoul')::date;
  v_start timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  v_username text;
  v_points integer := 500;
  v_done boolean := false;
  v_label text;
  v_balance integer;
  v_tx uuid;
  v_claimed integer;
begin
  if v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  if v_key not in ('predict', 'feed') then
    return jsonb_build_object('ok', false, 'error', 'bad_mission');
  end if;

  v_username := coalesce(
    nullif(auth.jwt() -> 'user_metadata' ->> 'nickname', ''),
    nullif(auth.jwt() -> 'user_metadata' ->> 'full_name', ''),
    nullif(auth.jwt() -> 'user_metadata' -> 'custom_claims' ->> 'global_name', ''),
    nullif(auth.jwt() -> 'user_metadata' ->> 'username', ''),
    nullif(auth.jwt() -> 'user_metadata' ->> 'name', ''),
    'user-' || v_discord
  );

  if v_key = 'predict' then
    select exists (
      select 1 from public.prediction_bets pb
       where pb.discord_id = v_discord
         and pb.created_at >= v_start
    ) into v_done;
    v_label := '5분 예측 1회 참여';
  else
    select exists (
      select 1 from public.feed_items fi
       where fi.kind in ('signal', 'poll')
         and fi.created_at >= v_start
         and btrim(fi.author) = btrim(v_username)
    ) into v_done;
    v_label := '타점 또는 투표 1회';
  end if;

  if not v_done then
    return jsonb_build_object('ok', false, 'error', 'not_completed', 'mission', v_key, 'day', v_day);
  end if;

  insert into public.point_wallets (discord_id, username)
  values (v_discord, left(v_username, 40))
  on conflict (discord_id) do nothing;

  insert into public.daily_mission_claims (discord_id, mission_key, claim_day, points)
  values (v_discord, v_key, v_day, v_points)
  on conflict (discord_id, mission_key, claim_day) do nothing;
  get diagnostics v_claimed = row_count;
  if v_claimed = 0 then
    return jsonb_build_object('ok', false, 'error', 'already_claimed', 'mission', v_key, 'day', v_day, 'points', v_points);
  end if;

  update public.point_wallets
     set points = points + v_points, updated_at = now()
   where discord_id = v_discord
   returning points into v_balance;

  insert into public.point_transactions (discord_id, amount, kind, reason, ref_id)
  values (v_discord, v_points, 'daily_mission', v_label, v_key || ':' || v_day::text)
  returning id into v_tx;

  return jsonb_build_object(
    'ok', true,
    'mission', v_key,
    'day', v_day,
    'points', v_points,
    'balance', v_balance,
    'tx_id', v_tx
  );
end $$;

grant execute on function public.claim_daily_mission(text) to authenticated;

-- ---------------------------------------------------------------
-- 4) signal_follows — 타점 [따라타기] 실시간 집계
-- ---------------------------------------------------------------
create table if not exists public.signal_follows (
  id uuid primary key default gen_random_uuid(),
  signal_id uuid not null references public.feed_items (id) on delete cascade,
  discord_id text not null,
  follower_name text not null default '',
  entry numeric,
  side text check (side is null or side in ('long', 'short')),
  leverage integer check (leverage is null or leverage between 1 and 100),
  created_at timestamptz not null default now(),
  unique (signal_id, discord_id)
);
create index if not exists signal_follows_signal_idx
  on public.signal_follows (signal_id);
alter table public.signal_follows enable row level security;
drop policy if exists "signal_follows_select_public" on public.signal_follows;
create policy "signal_follows_select_public"
  on public.signal_follows for select
  to anon, authenticated
  using (true);
-- INSERT/UPDATE/DELETE 정책 없음 = follow_signal RPC 전용.

do $$
begin
  alter publication supabase_realtime add table public.signal_follows;
exception
  when duplicate_object then null;
end $$;

create or replace function public.follow_signal(p_signal_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := public.current_discord_id();
  v_sig public.feed_items%rowtype;
  v_myname text;
  v_count integer;
begin
  if v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  select * into v_sig from public.feed_items where id = p_signal_id;
  if not found or v_sig.kind <> 'signal' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_myname := btrim(coalesce(auth.jwt() -> 'user_metadata' ->> 'nickname', ''));
  if v_myname <> '' and v_myname = btrim(v_sig.author) then
    return jsonb_build_object('ok', false, 'error', 'own_signal');
  end if;
  insert into public.signal_follows (signal_id, discord_id, follower_name, entry, side, leverage)
  values (p_signal_id, v_discord, left(v_myname, 40), v_sig.entry, v_sig.side, v_sig.leverage)
  on conflict (signal_id, discord_id) do nothing;
  select count(*)::integer into v_count from public.signal_follows where signal_id = p_signal_id;
  return jsonb_build_object('ok', true, 'signal_id', p_signal_id, 'followers', v_count);
end $$;

create or replace function public.unfollow_signal(p_signal_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := public.current_discord_id();
  v_count integer;
begin
  if v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  delete from public.signal_follows
   where signal_id = p_signal_id and discord_id = v_discord;
  select count(*)::integer into v_count from public.signal_follows where signal_id = p_signal_id;
  return jsonb_build_object('ok', true, 'signal_id', p_signal_id, 'followers', v_count);
end $$;

create or replace function public.signal_follow_counts(p_signal_ids uuid[])
returns table (signal_id uuid, followers integer)
language sql
security definer
set search_path = public
stable
as $$
  select sf.signal_id, count(*)::integer as followers
  from public.signal_follows sf
  where sf.signal_id = any(coalesce(p_signal_ids, '{}'::uuid[]))
  group by sf.signal_id;
$$;

grant execute on function public.follow_signal(uuid) to authenticated;
grant execute on function public.unfollow_signal(uuid) to authenticated;
grant execute on function public.signal_follow_counts(uuid[]) to anon, authenticated;
