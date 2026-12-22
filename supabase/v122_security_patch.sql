-- =====================================================================
-- v0.12.2 보안 패치 — C1 · H1 · M4 · M8 (읽기 전용 보안 점검 결과 반영)
--
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다(여러 번 실행해도 안전).
-- v122_privacy_and_live_pnl.sql 보다 먼저(또는 같은 배치에서 앞에) 실행한다.
--
-- C1 — user_metadata 신뢰 제거:
--   · current_discord_id()  : auth.identities(provider='discord')의 provider_id / identity_data.sub
--   · current_nickname()    : profiles.nickname (auth.uid() 본인 행) — 신설
--   · is_operator()         : service_role · app_admins(서버 파생 discord_id) ·
--                             이메일 폴백은 auth.users.email_confirmed_at is not null 일 때만
--   · 모든 RLS/RPC 의 `auth.jwt()->'user_metadata'->>'nickname'` → `public.current_nickname()`
-- H1 — BloFin UID 자동 인증 소유 증명 + 중복 차단:
--   · uid_verifications (exchange, uid) where status='verified' 부분 유니크 인덱스
--   · affiliate_auto_verify_uid() : 본인 exchange_connections.uid(검증된 본인 UID)와 일치할 때만
-- M4 — 봇/정산 전용 RPC EXECUTE 회수:
--   · bot_apply_points · bot_sync_wallets · claim_payouts · complete_payout · fail_payout
--     affiliate_auto_verify_uid · bot_sync_discord_nicknames → service_role 전용
--   · resolve_prediction → authenticated, service_role (anon 회수)
-- M8 — profiles.email 클라이언트 UPDATE 차단 트리거 · public_profiles.is_admin = app_admins 기반
-- =====================================================================

-- ---------------------------------------------------------------
-- C1-1) 서버 측 신원 함수
-- ---------------------------------------------------------------
create or replace function public.current_discord_id()
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select nullif((
    select coalesce(
      nullif(btrim(i.identity_data ->> 'provider_id'), ''),
      nullif(btrim(i.identity_data ->> 'sub'), ''),
      nullif(btrim(i.identity_data ->> 'id'), '')
    )
      from auth.identities i
     where i.user_id = auth.uid()
       and lower(i.provider) = 'discord'
     order by i.created_at nulls last
     limit 1
  ), '');
$$;

create or replace function public.current_nickname()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select btrim(p.nickname)
    from public.profiles p
   where p.id = auth.uid();
$$;

create or replace function public.is_operator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (
    auth.role() = 'service_role'
    or exists (
      select 1 from public.app_admins a
       where a.discord_id = public.current_discord_id()
         and public.current_discord_id() is not null
    )
    or exists (
      select 1 from auth.users u
       where u.id = auth.uid()
         and lower(coalesce(u.email, '')) = 'hwangjunseong970@gmail.com'
         and u.email_confirmed_at is not null
    )
  )
$$;

grant execute on function public.current_discord_id() to anon, authenticated;
grant execute on function public.current_nickname() to anon, authenticated;
grant execute on function public.is_operator() to anon, authenticated;

-- ---------------------------------------------------------------
-- M8) profiles.email 불변 트리거 + 공개 프로필 뷰 (app_admins 기반 is_admin)
-- ---------------------------------------------------------------
create or replace function public.guard_profiles_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'service_role' and new.email is distinct from old.email then
    new.email := old.email;
  end if;
  return new;
end $$;

drop trigger if exists profiles_guard_email on public.profiles;
create trigger profiles_guard_email
  before update on public.profiles
  for each row execute function public.guard_profiles_email();

create or replace view public.public_profiles
  with (security_invoker = false) as
  select
    p.id,
    p.nickname,
    p.avatar_url,
    exists (
      select 1
        from public.app_admins a
       where a.discord_id = coalesce(
         nullif(btrim(i.identity_data ->> 'provider_id'), ''),
         nullif(btrim(i.identity_data ->> 'sub'), '')
       )
    ) as is_admin,
    p.created_at,
    coalesce(pw.is_member, false) as is_member,
    coalesce(p.hide_verified_trades, false) as hide_verified_trades
  from public.profiles p
  left join lateral (
    select i1.identity_data
      from auth.identities i1
     where i1.user_id = p.id and lower(i1.provider) = 'discord'
     order by i1.created_at nulls last
     limit 1
  ) i on true
  left join public.point_wallets pw
    on pw.discord_id = coalesce(
         nullif(btrim(i.identity_data ->> 'provider_id'), ''),
         nullif(btrim(i.identity_data ->> 'sub'), '')
       );
grant select on public.public_profiles to anon, authenticated;

-- ---------------------------------------------------------------
-- C1-2) RLS 정책 — JWT nickname 클레임 → profiles.nickname (current_nickname)
-- ---------------------------------------------------------------
drop policy if exists "feed_items_insert_authenticated" on public.feed_items;
create policy "feed_items_insert_authenticated"
  on public.feed_items for insert
  to authenticated
  with check (
    btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    and (author_is_admin = false or public.is_operator())
  );

drop policy if exists "feed_items_update_own_signal" on public.feed_items;
create policy "feed_items_update_own_signal"
  on public.feed_items for update
  to authenticated
  using (
    kind = 'signal'
    and btrim(coalesce(public.current_nickname(), '')) = btrim(author)
  )
  with check (
    kind = 'signal'
    and btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    and (author_is_admin = false or public.is_operator())
  );

-- v122 프라이버시 정책도 current_nickname 기준으로 다시 만든다.
drop policy if exists "feed_items_select_public" on public.feed_items;
create policy "feed_items_select_public"
  on public.feed_items for select
  to anon, authenticated
  using (
    not coalesce(is_verified_trade, false)
    or btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    or not public.author_hides_verified_trades(author)
  );

drop policy if exists "feed_comments_insert_authenticated" on public.feed_comments;
create policy "feed_comments_insert_authenticated"
  on public.feed_comments for insert
  to authenticated
  with check (
    btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    and (author_is_admin = false or public.is_operator())
  );

drop policy if exists "feed_comments_delete_own_or_admin" on public.feed_comments;
create policy "feed_comments_delete_own_or_admin"
  on public.feed_comments for delete
  to authenticated
  using (
    btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    or public.is_operator()
  );

drop policy if exists "follows_insert_own" on public.follows;
create policy "follows_insert_own"
  on public.follows for insert
  to authenticated
  with check (btrim(coalesce(public.current_nickname(), '')) = btrim(follower_name));

drop policy if exists "follows_delete_own" on public.follows;
create policy "follows_delete_own"
  on public.follows for delete
  to authenticated
  using (btrim(coalesce(public.current_nickname(), '')) = btrim(follower_name));

-- ---------------------------------------------------------------
-- C1-3) RPC — 닉네임·신원을 서버 값(profiles.nickname)에서만 읽는다
-- ---------------------------------------------------------------
create or replace function public.place_prediction_bet(
  p_prediction_id uuid,
  p_side text,
  p_amount integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := public.current_discord_id();
  v_pred public.predictions%rowtype;
  v_wallet public.point_wallets%rowtype;
  v_username text;
  v_bet_id uuid;
begin
  if v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  if p_side is null or p_side not in ('yes', 'no') then
    return jsonb_build_object('ok', false, 'error', 'bad_side');
  end if;
  if p_amount is null or p_amount < 100 then
    return jsonb_build_object('ok', false, 'error', 'min_amount', 'min', 100);
  end if;

  select * into v_pred from public.predictions where id = p_prediction_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_pred.status <> 'open' or v_pred.closes_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'closed');
  end if;

  v_username := coalesce(nullif(public.current_nickname(), ''), 'user-' || v_discord);
  insert into public.point_wallets (discord_id, username)
  values (v_discord, left(v_username, 40))
  on conflict (discord_id) do nothing;

  select * into v_wallet from public.point_wallets where discord_id = v_discord for update;
  if v_wallet.points < p_amount then
    return jsonb_build_object('ok', false, 'error', 'insufficient', 'points', v_wallet.points);
  end if;

  update public.point_wallets
     set points = points - p_amount, updated_at = now()
   where discord_id = v_discord;

  if p_side = 'yes' then
    update public.predictions set yes_pool = yes_pool + p_amount
     where id = p_prediction_id returning * into v_pred;
  else
    update public.predictions set no_pool = no_pool + p_amount
     where id = p_prediction_id returning * into v_pred;
  end if;

  insert into public.prediction_bets (prediction_id, discord_id, author, side, amount)
  values (p_prediction_id, v_discord, v_wallet.username, p_side, p_amount)
  returning id into v_bet_id;

  return jsonb_build_object(
    'ok', true,
    'bet_id', v_bet_id,
    'points', v_wallet.points - p_amount,
    'yes_pool', v_pred.yes_pool,
    'no_pool', v_pred.no_pool
  );
end $$;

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

  v_username := coalesce(nullif(public.current_nickname(), ''), 'user-' || v_discord);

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

create or replace function public.submit_uid_verification(p_exchange text, p_uid text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := public.current_discord_id();
  v_exchange text := lower(btrim(coalesce(p_exchange, '')));
  v_uid text := btrim(coalesce(p_uid, ''));
  v_nickname text;
  v_row public.uid_verifications%rowtype;
  v_now timestamptz := now();
begin
  if v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  if v_exchange <> 'blofin' then
    return jsonb_build_object('ok', false, 'error', 'bad_exchange');
  end if;
  if v_uid !~ '^[A-Za-z0-9_-]{3,64}$' then
    return jsonb_build_object('ok', false, 'error', 'bad_uid');
  end if;

  v_nickname := coalesce(nullif(public.current_nickname(), ''), 'user-' || v_discord);
  v_nickname := left(btrim(v_nickname), 40);

  select * into v_row
    from public.uid_verifications
   where discord_id = v_discord and exchange = v_exchange;

  if found and v_row.status = 'verified' then
    return jsonb_build_object(
      'ok', true,
      'status', 'verified',
      'exchange', v_exchange,
      'uid', v_row.uid,
      'already', true
    );
  end if;

  insert into public.uid_verifications as uv (
    discord_id, exchange, uid, status, requested_nickname,
    reviewed_by, reviewed_at, created_at, updated_at
  )
  values (
    v_discord, v_exchange, v_uid, 'pending', v_nickname,
    null, null, v_now, v_now
  )
  on conflict (discord_id, exchange) do update
    set uid = excluded.uid,
        status = 'pending',
        requested_nickname = excluded.requested_nickname,
        reviewed_by = null,
        reviewed_at = null,
        updated_at = v_now
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'status', v_row.status,
    'exchange', v_row.exchange,
    'uid', v_row.uid
  );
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
  v_myname := btrim(coalesce(public.current_nickname(), ''));
  select * into v_sig from public.feed_items where id = p_signal_id;
  if not found or v_sig.kind <> 'signal' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_myname <> '' and v_myname = btrim(v_sig.author) then
    return jsonb_build_object('ok', false, 'error', 'own_signal');
  end if;
  -- v0.12.2 — 숨김 실체결 타점은 다른 유저가 따라타기/집계할 수 없다.
  if coalesce(v_sig.is_verified_trade, false) and public.author_hides_verified_trades(v_sig.author) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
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
  join public.feed_items fi on fi.id = sf.signal_id
  where sf.signal_id = any(coalesce(p_signal_ids, '{}'::uuid[]))
    and (
      not (
        coalesce(fi.is_verified_trade, false)
        and public.author_hides_verified_trades(fi.author)
      )
      or btrim(coalesce(public.current_nickname(), '')) = btrim(fi.author)
    )
  group by sf.signal_id;
$$;

grant execute on function public.claim_daily_mission(text) to authenticated;
grant execute on function public.follow_signal(uuid) to authenticated;
grant execute on function public.unfollow_signal(uuid) to authenticated;
grant execute on function public.signal_follow_counts(uuid[]) to anon, authenticated;
grant execute on function public.submit_uid_verification(text, text) to authenticated;

-- ---------------------------------------------------------------
-- H1) BloFin UID 자동 인증 — 소유 증명 + 중복 인증 차단
-- ---------------------------------------------------------------
create unique index if not exists uid_verifications_exchange_uid_verified_idx
  on public.uid_verifications (exchange, uid)
  where status = 'verified';

create or replace function public.affiliate_auto_verify_uid(
  p_discord_id text,
  p_uid text,
  p_deposit numeric default 0,
  p_volume numeric default 0,
  p_nickname text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := btrim(coalesce(p_discord_id, ''));
  v_uid text := btrim(coalesce(p_uid, ''));
  v_nickname text;
  v_now timestamptz := now();
  v_row public.uid_verifications%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if v_discord = '' then
    return jsonb_build_object('ok', false, 'error', 'bad_discord_id');
  end if;
  if v_uid !~ '^[A-Za-z0-9_-]{3,64}$' then
    return jsonb_build_object('ok', false, 'error', 'bad_uid');
  end if;

  -- v0.12.2 (H1) — BloFin API 키/OAuth 로 검증된 본인 UID 와 제출 UID 가 같을 때만 통과.
  if not exists (
    select 1
      from public.exchange_connections ec
     where ec.discord_id = v_discord
       and ec.exchange = 'blofin'
       and ec.status = 'connected'
       and btrim(coalesce(ec.uid, '')) = v_uid
  ) then
    return jsonb_build_object('ok', false, 'error', 'uid_mismatch');
  end if;

  select * into v_row
    from public.uid_verifications
   where discord_id = v_discord and exchange = 'blofin';

  v_nickname := coalesce(
    nullif(btrim(coalesce(p_nickname, '')), ''),
    nullif(btrim(coalesce(v_row.requested_nickname, '')), ''),
    'user-' || v_discord
  );
  v_nickname := left(btrim(v_nickname), 40);

  begin
    insert into public.uid_verifications as uv (
      discord_id, exchange, uid, status, requested_nickname,
      reviewed_by, reviewed_at, auto_verified, matched_deposit, matched_volume,
      created_at, updated_at
    )
    values (
      v_discord, 'blofin', v_uid, 'verified', v_nickname,
      'blofin-affiliate', v_now, true, greatest(coalesce(p_deposit, 0), 0), greatest(coalesce(p_volume, 0), 0),
      v_now, v_now
    )
    on conflict (discord_id, exchange) do update
      set uid = excluded.uid,
          status = 'verified',
          requested_nickname = excluded.requested_nickname,
          reviewed_by = 'blofin-affiliate',
          reviewed_at = v_now,
          auto_verified = true,
          matched_deposit = excluded.matched_deposit,
          matched_volume = excluded.matched_volume,
          updated_at = v_now
    returning * into v_row;
  exception when unique_violation then
    -- 이미 다른 계정이 인증한 UID — 중복 인증 차단(열거 방지용 단일 코드).
    return jsonb_build_object('ok', false, 'error', 'uid_unavailable');
  end;

  insert into public.point_wallets (discord_id, username, points, is_member, updated_at)
  values (v_row.discord_id, left(v_nickname, 40), 0, true, v_now)
  on conflict (discord_id) do update
    set is_member = true,
        updated_at = v_now;

  return jsonb_build_object(
    'ok', true,
    'discord_id', v_row.discord_id,
    'exchange', v_row.exchange,
    'uid', v_row.uid,
    'status', 'verified',
    'auto_verified', true,
    'is_member', true
  );
end $$;

-- ---------------------------------------------------------------
-- M4) 봇/정산 전용 RPC EXECUTE 회수
-- ---------------------------------------------------------------
revoke all on function public.bot_apply_points(text, integer, integer, text, boolean, boolean) from public, anon, authenticated;
revoke all on function public.bot_sync_wallets(jsonb) from public, anon, authenticated;
revoke all on function public.claim_payouts(integer) from public, anon, authenticated;
revoke all on function public.complete_payout(uuid, text) from public, anon, authenticated;
revoke all on function public.fail_payout(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) from public, anon, authenticated;
revoke all on function public.bot_sync_discord_nicknames(jsonb) from public, anon, authenticated;

grant execute on function public.bot_apply_points(text, integer, integer, text, boolean, boolean) to service_role;
grant execute on function public.bot_sync_wallets(jsonb) to service_role;
grant execute on function public.claim_payouts(integer) to service_role;
grant execute on function public.complete_payout(uuid, text) to service_role;
grant execute on function public.fail_payout(uuid, text, boolean) to service_role;
grant execute on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) to service_role;
grant execute on function public.bot_sync_discord_nicknames(jsonb) to service_role;

revoke all on function public.resolve_prediction(uuid, text) from public, anon;
grant execute on function public.resolve_prediction(uuid, text) to authenticated, service_role;
