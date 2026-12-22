-- =====================================================================
-- v0.13.0 — 보안 마무리 (M2 · M3 · M7 · anon RPC EXECUTE 회수)
--
-- Supabase 대시보드 → SQL Editor 또는 Management API 로 한 번 실행한다
-- (여러 번 실행해도 안전 · v122_privacy_and_live_pnl.sql / v122_security_patch.sql 뒤에 실행).
--
-- M2 — Edge Function 공용 Rate Limit 저장소:
--   · public.edge_rate_limits (bucket PK, window_start, count, updated_at) — RLS ON, 정책 없음
--   · public.edge_rate_limit_hit(p_bucket, p_window_seconds, p_limit) → jsonb
--       { ok, allowed, count, limit, remaining, retry_after, reset_at }
--     · service_role 전용(EXECUTE 회수: public, anon, authenticated)
--     · 고정 윈도우 카운터(원자적 upsert) — Edge Function 콜드 스타트에도 유지
--     · 오래된 행(1일 초과)은 가끔 정리
--
-- M3 — 푸시 폭탄 방어(DB 쪽):
--   · feed_items (author, created_at desc) 인덱스
--   · notify_feed_push(): 작성자별 15초 쿨다운 · 1시간 12건 · 하루(KST) 40건 초과 시
--     발송 생략(INSERT 자체는 막지 않음). send-push 호출에 tag·kind·author 도 함께 싣는다.
--     (send-push Edge Function 쪽에서도 중복·쿨다운·상한을 다시 검사하고 429 를 돌려준다.)
--
-- M7 — point_wallets 공개 SELECT 축소:
--   · point_wallets_select_public(using true, anon) 제거 → point_wallets_select_own:
--     authenticated 본인 행(current_discord_id()) 또는 운영자(is_operator())만
--   · anon SELECT 권한 회수 (public_profiles 뷰는 뷰 소유자 권한으로 계속 같은 값 제공)
--   · 랭킹용 최소 필드 공개 뷰 public.public_point_leaderboard
--     (rank, username, points, is_member — discord_id·has_tag 등 내부 컬럼 없음, 상위 200명)
--
-- anon RPC EXECUTE 회수 — 로그인 필수 RPC 는 authenticated(+service_role) 전용:
--   set_trade_privacy · follow_signal · unfollow_signal · place_prediction_bet ·
--   claim_daily_mission · request_sol_payout · submit_uid_verification ·
--   review_uid_verification · save_exchange_connection · list_exchange_connections ·
--   disconnect_exchange_connection
--   (현재_discord_id/current_nickname/is_operator · signal_follow_counts ·
--    recent_prediction_bets · update_client_mode · mask_exchange_key 는 공개 유지)
-- =====================================================================

-- ---------------------------------------------------------------
-- M2) edge_rate_limits + edge_rate_limit_hit()
-- ---------------------------------------------------------------
create table if not exists public.edge_rate_limits (
  bucket text primary key,
  window_start timestamptz not null default now(),
  count integer not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists edge_rate_limits_updated_idx
  on public.edge_rate_limits (updated_at);

alter table public.edge_rate_limits enable row level security;
revoke all on table public.edge_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on table public.edge_rate_limits to service_role;

comment on table public.edge_rate_limits is
  'v0.13.0 (M2) — Edge Function 공용 고정 윈도우 Rate Limit 카운터. service_role 전용.';

create or replace function public.edge_rate_limit_hit(
  p_bucket text,
  p_window_seconds integer,
  p_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_window integer := greatest(1, least(coalesce(p_window_seconds, 60), 86400));
  v_limit integer := greatest(1, least(coalesce(p_limit, 60), 100000));
  v_bucket text := btrim(coalesce(p_bucket, ''));
  v_row public.edge_rate_limits%rowtype;
  v_reset timestamptz;
  v_retry integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if v_bucket = '' or char_length(v_bucket) > 160 then
    return jsonb_build_object('ok', false, 'error', 'bad_bucket');
  end if;

  insert into public.edge_rate_limits as rl (bucket, window_start, count, updated_at)
  values (v_bucket, v_now, 1, v_now)
  on conflict (bucket) do update
    set window_start = case
          when rl.window_start <= v_now - make_interval(secs => v_window) then v_now
          else rl.window_start
        end,
        count = case
          when rl.window_start <= v_now - make_interval(secs => v_window) then 1
          else rl.count + 1
        end,
        updated_at = v_now
  returning * into v_row;

  v_reset := v_row.window_start + make_interval(secs => v_window);
  v_retry := greatest(1, ceil(extract(epoch from (v_reset - v_now)))::integer);

  if v_row.count = 1 and random() < 0.02 then
    delete from public.edge_rate_limits where updated_at < v_now - interval '1 day';
  end if;

  return jsonb_build_object(
    'ok', true,
    'allowed', v_row.count <= v_limit,
    'count', v_row.count,
    'limit', v_limit,
    'remaining', greatest(v_limit - v_row.count, 0),
    'retry_after', case when v_row.count > v_limit then v_retry else 0 end,
    'reset_at', v_reset
  );
end $$;

revoke all on function public.edge_rate_limit_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.edge_rate_limit_hit(text, integer, integer) to service_role;

-- ---------------------------------------------------------------
-- M3) 푸시 폭탄 방어 — notify_feed_push() 작성자별 쿨다운 + 시간/하루 상한
-- ---------------------------------------------------------------
create index if not exists feed_items_author_created_idx
  on public.feed_items (author, created_at desc);

create or replace function public.notify_feed_push()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  v_key text;
  v_title text;
  v_body text;
  v_exclude uuid;
  v_inst text;
  v_side text;
  v_now timestamptz := now();
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  v_author text;
  v_recent integer := 0;
  v_hour integer := 0;
  v_today integer := 0;
begin
  v_author := btrim(coalesce(new.author, ''));
  if new.kind not in ('signal', 'chat') then
    return new;
  end if;
  -- 실체결 타점은 전체 푸시에서 제외 — blofin-sync Edge Function 이 팔로워 기기에만 보낸다(v0.11.0).
  if coalesce(new.is_verified_trade, false) then
    return new;
  end if;

  -- v0.13.0 (M3) — 작성자별 푸시 폭탄 방어(연타·도배 시 알림 생략, INSERT 는 그대로 허용):
  --   · 같은 작성자가 15초 안에 두 번째 이상 글을 쓰면 푸시하지 않는다.
  --   · 1시간 12건 · 하루(KST) 40건을 넘기면 푸시하지 않는다.
  select count(*) filter (where created_at > v_now - interval '15 seconds'),
         count(*) filter (where created_at > v_now - interval '1 hour'),
         count(*) filter (where created_at >= v_day_start)
    into v_recent, v_hour, v_today
    from public.feed_items
   where btrim(coalesce(author, '')) = v_author
     and kind in ('signal', 'chat')
     and not coalesce(is_verified_trade, false)
     and created_at >= least(v_day_start, v_now - interval '1 hour');
  if v_recent > 1 or v_hour > 12 or v_today > 40 then
    return new;
  end if;

  select decrypted_secret into v_key
    from vault.decrypted_secrets
   where name = 'send_push_service_key'
   limit 1;
  if v_key is null or btrim(v_key) = '' then
    return new;
  end if;

  -- 글쓴이 본인 기기에는 보내지 않는다 (닉네임 → 계정)
  select id into v_exclude
    from public.profiles
   where btrim(coalesce(nickname, '')) = v_author
   limit 1;

  if new.kind = 'signal' then
    v_title := '새 타점';
    v_inst := replace(coalesce(new.inst_id, ''), '-USDT-SWAP', '');
    v_side := case new.side when 'long' then '롱' when 'short' then '숏' else '' end;
    v_body := btrim(coalesce(new.author, '') || ' 님이 ' || v_inst || ' ' || v_side || ' 타점을 공유했어요');
  else
    v_title := case when v_author = '' then '새 채팅' else v_author end;
    v_body := case
                when new.text is not null and btrim(new.text) <> '' then left(btrim(new.text), 120)
                when new.image_url is not null then '사진을 보냈어요'
                else '새 메시지'
              end;
  end if;

  perform net.http_post(
    url := 'https://egvgrjrfirkoegvscohw.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_key
    ),
    body := jsonb_build_object(
      'title', v_title,
      'body', v_body,
      'tag', 'feed-' || new.id::text,
      'excludeUserId', v_exclude,
      'kind', new.kind,
      'author', v_author,
      'record', to_jsonb(new)
    ),
    timeout_milliseconds := 5000
  );

  return new;
end
$fn$;

drop trigger if exists feed_items_send_push on public.feed_items;
create trigger feed_items_send_push
  after insert on public.feed_items
  for each row
  execute function public.notify_feed_push();

-- ---------------------------------------------------------------
-- M7) point_wallets 공개 SELECT 축소 + 최소 필드 랭킹 뷰
-- ---------------------------------------------------------------
drop policy if exists "point_wallets_select_public" on public.point_wallets;
drop policy if exists "point_wallets_select_own" on public.point_wallets;
create policy "point_wallets_select_own"
  on public.point_wallets for select
  to authenticated
  using (
    discord_id = coalesce(public.current_discord_id(), '')
    or public.is_operator()
  );

-- anon 은 지갑 행 자체를 읽을 수 없다(권한 회수). public_profiles 뷰는 뷰 소유자 권한으로
-- point_wallets.is_member 만 계속 내보낸다. authenticated 는 RLS 로 본인 행만 읽는다.
revoke select on table public.point_wallets from anon;
grant select on table public.point_wallets to authenticated;

create or replace view public.public_point_leaderboard
  with (security_invoker = false) as
  select
    row_number() over (order by l.points desc, l.updated_at asc)::integer as rank,
    l.username,
    l.points,
    l.is_member
  from (
    select
      btrim(coalesce(username, '')) as username,
      points,
      is_member,
      updated_at
    from public.point_wallets
    where discord_id <> 'groon_house'
      and points > 0
    order by points desc, updated_at asc
    limit 200
  ) l
  order by rank;

grant select on public.public_point_leaderboard to anon, authenticated;

-- ---------------------------------------------------------------
-- anon RPC EXECUTE 회수 — 로그인 필수 RPC 는 authenticated 전용
-- (Supabase 기본 권한이 anon 에 붙어 있어 revoke ... from public 만으로는 부족하다)
-- ---------------------------------------------------------------
revoke execute on function public.set_trade_privacy(boolean) from public, anon;
revoke execute on function public.follow_signal(uuid) from public, anon;
revoke execute on function public.unfollow_signal(uuid) from public, anon;
revoke execute on function public.place_prediction_bet(uuid, text, integer) from public, anon;
revoke execute on function public.claim_daily_mission(text) from public, anon;
revoke execute on function public.request_sol_payout(text, integer) from public, anon;
revoke execute on function public.submit_uid_verification(text, text) from public, anon;
revoke execute on function public.review_uid_verification(text, boolean) from public, anon;
revoke execute on function public.save_exchange_connection(text, text, text, text) from public, anon;
revoke execute on function public.list_exchange_connections() from public, anon;
revoke execute on function public.disconnect_exchange_connection(text) from public, anon;

grant execute on function public.set_trade_privacy(boolean) to authenticated, service_role;
grant execute on function public.follow_signal(uuid) to authenticated, service_role;
grant execute on function public.unfollow_signal(uuid) to authenticated, service_role;
grant execute on function public.place_prediction_bet(uuid, text, integer) to authenticated, service_role;
grant execute on function public.claim_daily_mission(text) to authenticated, service_role;
grant execute on function public.request_sol_payout(text, integer) to authenticated, service_role;
grant execute on function public.submit_uid_verification(text, text) to authenticated, service_role;
grant execute on function public.review_uid_verification(text, boolean) to authenticated, service_role;
grant execute on function public.save_exchange_connection(text, text, text, text) to authenticated, service_role;
grant execute on function public.list_exchange_connections() to authenticated, service_role;
grant execute on function public.disconnect_exchange_connection(text) to authenticated, service_role;
