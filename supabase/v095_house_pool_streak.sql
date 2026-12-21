-- =====================================================================
-- v0.9.5 예측 '환불 방지' 하우스 풀 + 연승 잭팟(3연승·5연승)
--
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다(여러 번 실행해도 안전).
--
-- 1) 하우스 풀 — 한쪽에만 베팅이 있어 반대편 풀이 0이면, 그 풀의 25%
--    (house_seed_bps=2500)를 빈 반대편에 하우스 지갑('groon_house')이
--    시드로 깐다.
--      · 맞히면 → 하우스 시드가 섞인 판돈을 받아 수익 (기존 0.95x '환불' 해소)
--      · 틀리면 → 하우스가 그 판을 가져간다 (기존 전액 환불 해소)
--    하우스 지갑은 환전 불가(is_member=false, has_tag=false)인 가상 지갑이며
--    잔액 한도 안에서만 시드를 낸다.
-- 2) 연승 잭팟 — 마켓(예측) 한 판 단위 순손익으로 연승을 세어
--    3연승 달성 시 +3,000P, 5연승 달성 시 +10,000P 를 자동 지급한다.
--    (같은 마켓에 양쪽으로 걸면 순손익 0 이하 → 연승에 세지 않는다.)
-- 3) groon_config — 앱이 기능 활성 여부·하우스 비율을 읽는 공개 설정 표.
--    이 표가 없으면(이 스크립트 실행 전) 앱은 하우스 풀·잭팟 UI 를 켜지 않는다.
-- =====================================================================

-- ---------------------------------------------------------------
-- 1) 공개 설정 groon_config
-- ---------------------------------------------------------------
create table if not exists public.groon_config (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table public.groon_config enable row level security;
drop policy if exists "groon_config_select_public" on public.groon_config;
create policy "groon_config_select_public"
  on public.groon_config for select
  to anon, authenticated
  using (true);

insert into public.groon_config (key, value) values
  ('house_seed_bps', '2500'),
  ('streak_jackpot', '1')
on conflict (key) do nothing;

-- ---------------------------------------------------------------
-- 2) 하우스 지갑 (환전 불가 · 가상 유동성)
-- ---------------------------------------------------------------
insert into public.point_wallets (discord_id, username, points, is_member, has_tag)
values ('groon_house', '그룬 하우스', 1000000, false, false)
on conflict (discord_id) do nothing;

-- ---------------------------------------------------------------
-- 3) 연승 잭팟 지급 기록
-- ---------------------------------------------------------------
create table if not exists public.streak_bonuses (
  id uuid primary key default gen_random_uuid(),
  discord_id text not null,
  prediction_id uuid not null references public.predictions (id) on delete cascade,
  streak integer not null check (streak in (3, 5)),
  points integer not null check (points > 0),
  created_at timestamptz not null default now(),
  unique (discord_id, prediction_id, streak)
);
create index if not exists streak_bonuses_user_idx
  on public.streak_bonuses (discord_id, created_at desc);
alter table public.streak_bonuses enable row level security;
drop policy if exists "streak_bonuses_select_own" on public.streak_bonuses;
create policy "streak_bonuses_select_own"
  on public.streak_bonuses for select
  to authenticated
  using (discord_id = public.current_discord_id());
-- INSERT 정책 없음 = resolve_prediction RPC 전용.

-- ---------------------------------------------------------------
-- 4) resolve_prediction — 하우스 풀 + 연승 잭팟 반영
-- ---------------------------------------------------------------
create or replace function public.resolve_prediction(
  p_prediction_id uuid,
  p_outcome text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pred public.predictions%rowtype;
  v_total integer;
  v_fee integer;
  v_dist integer;
  v_win integer;
  v_lose integer;
  v_seed integer := 0;
  v_bet public.prediction_bets%rowtype;
  v_payout integer;
  v_paid integer := 0;
  v_refunded integer := 0;
  v_house public.point_wallets%rowtype;
  v_house_ok boolean := false;
  v_house_delta integer := 0;
  v_max_seed integer := 0;
  v_uid text;
  v_author text;
  v_streak integer;
  v_bonus_points integer;
  v_bonus_id uuid;
  v_bonus_count integer := 0;
  v_bonus_total integer := 0;
begin
  if not public.is_operator() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_outcome is null or p_outcome not in ('yes', 'no', 'cancel') then
    return jsonb_build_object('ok', false, 'error', 'bad_outcome');
  end if;

  select * into v_pred from public.predictions where id = p_prediction_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_pred.status in ('resolved', 'canceled') then
    return jsonb_build_object('ok', false, 'error', 'already_done', 'status', v_pred.status);
  end if;

  -- 취소 = 원금 전액 환불 (그대로)
  if p_outcome = 'cancel' then
    for v_bet in
      select * from public.prediction_bets
       where prediction_id = p_prediction_id and settled = false
    loop
      insert into public.point_wallets (discord_id, username, points, updated_at)
      values (v_bet.discord_id, v_bet.author, v_bet.amount, now())
      on conflict (discord_id) do update
        set points = public.point_wallets.points + excluded.points, updated_at = now();
      update public.prediction_bets set payout = v_bet.amount, settled = true where id = v_bet.id;
      v_refunded := v_refunded + v_bet.amount;
    end loop;
    update public.predictions
       set status = 'canceled', resolves_at = coalesce(resolves_at, now())
     where id = p_prediction_id;
    return jsonb_build_object('ok', true, 'status', 'canceled', 'refunded', v_refunded);
  end if;

  select * into v_house from public.point_wallets where discord_id = 'groon_house' for update;
  v_house_ok := found;

  v_total := v_pred.yes_pool + v_pred.no_pool;

  -- 아무도 안 건 마켓(자동 업다운 등): 결과만 기록하고 끝낸다 — 취소가 아니라 정상 정산
  if v_total <= 0 then
    update public.predictions
       set status = 'resolved', outcome = p_outcome, resolves_at = coalesce(resolves_at, now())
     where id = p_prediction_id;
    return jsonb_build_object('ok', true, 'status', 'resolved', 'outcome', p_outcome,
                              'total', 0, 'fee', 0, 'distributed', 0, 'winner_pool', 0, 'paid', 0,
                              'house_seed', 0, 'house_delta', 0, 'bonuses', 0, 'bonus_points', 0);
  end if;

  v_win := case when p_outcome = 'yes' then v_pred.yes_pool else v_pred.no_pool end;
  v_lose := v_total - v_win;

  if v_win <= 0 then
    -- ── 승리 측 베팅 0: 하우스가 빈 쪽에 시드를 깔고 이긴 것으로 정산 ──
    -- (예전엔 여기서 전액 환불(canceled)했다.)
    v_seed := (v_total * 2500) / 10000;
    v_dist := v_total + v_seed;
    v_fee := floor(v_dist * v_pred.fee_bps / 10000.0)::integer;
    v_dist := v_dist - v_fee;
    -- 하우스 순수익 = 받은 판돈 - 자기 시드
    v_house_delta := greatest(0, v_dist - v_seed);
    for v_bet in
      select * from public.prediction_bets
       where prediction_id = p_prediction_id and settled = false
    loop
      update public.prediction_bets set payout = 0, settled = true where id = v_bet.id;
    end loop;
    if v_house_ok and v_house_delta > 0 then
      update public.point_wallets
         set points = points + v_house_delta, updated_at = now()
       where discord_id = 'groon_house';
    else
      v_house_delta := 0;
    end if;
    update public.predictions
       set status = 'resolved', outcome = p_outcome, resolves_at = coalesce(resolves_at, now())
     where id = p_prediction_id;
    return jsonb_build_object('ok', true, 'status', 'resolved', 'outcome', p_outcome,
                              'total', v_total, 'fee', v_fee, 'distributed', v_dist,
                              'winner_pool', v_seed, 'paid', 0,
                              'house_seed', v_seed, 'house_delta', v_house_delta,
                              'bonuses', 0, 'bonus_points', 0);
  end if;

  if v_lose = 0 then
    -- ── 한쪽 풀만 있음: 빈 반대편에 하우스 시드 25% ──
    v_seed := (v_win * 2500) / 10000;
    if v_house_ok then
      -- 하우스가 낼 수 있는 한도: 지급액 - 건 판돈 <= 잔액
      v_max_seed := floor(
        (v_house.points + floor(v_win * v_pred.fee_bps / 10000.0)) * 10000.0
        / greatest(1, 10000 - v_pred.fee_bps)
      )::integer;
      v_seed := greatest(0, least(v_seed, v_max_seed));
    else
      v_seed := 0;
    end if;
  else
    v_seed := 0;
  end if;

  v_dist := v_win + v_seed;
  v_fee := floor(v_dist * v_pred.fee_bps / 10000.0)::integer;
  v_dist := v_dist - v_fee;

  -- 잔액 보정: 지급 합(v_dist 이하) - v_win 이 하우스 잔액을 넘으면 시드를 줄인다.
  if v_seed > 0 and v_house_ok and (v_dist - v_win) > v_house.points then
    v_seed := greatest(0, v_seed - (v_dist - v_win - v_house.points));
    v_dist := v_win + v_seed;
    v_fee := floor(v_dist * v_pred.fee_bps / 10000.0)::integer;
    v_dist := v_dist - v_fee;
  end if;

  for v_bet in
    select * from public.prediction_bets
     where prediction_id = p_prediction_id and settled = false
  loop
    if v_bet.side = p_outcome then
      v_payout := floor(v_bet.amount::numeric * v_dist / v_win)::integer;
    else
      v_payout := 0;
    end if;
    update public.prediction_bets set payout = v_payout, settled = true where id = v_bet.id;
    if v_payout > 0 then
      insert into public.point_wallets (discord_id, username, points, updated_at)
      values (v_bet.discord_id, v_bet.author, v_payout, now())
      on conflict (discord_id) do update
        set points = public.point_wallets.points + excluded.points, updated_at = now();
      v_paid := v_paid + v_payout;
    end if;
  end loop;

  -- 하우스 정산: 한쪽 풀만 있던 마켓에서 이긴 사람에게 얹어 준 초과분만큼 차감
  if v_seed > 0 and v_house_ok then
    v_house_delta := greatest(0, v_paid - v_win);
    if v_house_delta > 0 then
      update public.point_wallets
         set points = greatest(points - v_house_delta, 0), updated_at = now()
       where discord_id = 'groon_house';
    end if;
  else
    v_house_delta := 0;
  end if;

  -- ── 연승 잭팟: 이 마켓에서 순이익을 낸 사람마다 연승을 세어 보너스 지급 ──
  for v_uid in
    select pb.discord_id
      from public.prediction_bets pb
     where pb.prediction_id = p_prediction_id
     group by pb.discord_id
    having sum(pb.payout) > sum(pb.amount)
  loop
    -- 마켓 한 판 단위 순손익(win / loss / refund)으로 최신부터 세어,
    -- 첫 패배 전까지의 승리 수 = 지금 연승.
    select count(*)::integer into v_streak
      from (
        with markets as (
          select pb.prediction_id,
                 sum(pb.amount)::bigint as amt,
                 sum(pb.payout)::bigint as pay,
                 max(pb.created_at) as last_at,
                 coalesce(pr.resolves_at, now()) as resolved_at,
                 (pb.prediction_id = p_prediction_id) as is_current
            from public.prediction_bets pb
            join public.predictions pr on pr.id = pb.prediction_id
           where pb.discord_id = v_uid
             and pb.settled
           group by pb.prediction_id, pr.resolves_at
        ),
        ordered as (
          select case when pay > amt then 'win' when pay < amt then 'loss' else 'refund' end as res,
                 row_number() over (order by is_current desc, resolved_at desc, last_at desc) as rn
            from markets
        )
        select 1
          from ordered o
         where o.res = 'win'
           and o.rn < coalesce((select min(rn) from ordered where res = 'loss'), 2147483647)
      ) s;

    v_bonus_points := case when v_streak = 3 then 3000 when v_streak = 5 then 10000 else 0 end;
    if v_bonus_points > 0 then
      v_bonus_id := null;
      insert into public.streak_bonuses (discord_id, prediction_id, streak, points)
      values (v_uid, p_prediction_id, v_streak, v_bonus_points)
      on conflict (discord_id, prediction_id, streak) do nothing
      returning id into v_bonus_id;
      if v_bonus_id is not null then
        select coalesce(nullif(btrim(pb.author), ''), 'user-' || v_uid) into v_author
          from public.prediction_bets pb
         where pb.prediction_id = p_prediction_id and pb.discord_id = v_uid
         order by pb.created_at desc
         limit 1;
        insert into public.point_wallets (discord_id, username, points, updated_at)
        values (v_uid, coalesce(v_author, 'user-' || v_uid), v_bonus_points, now())
        on conflict (discord_id) do update
          set points = public.point_wallets.points + excluded.points, updated_at = now();
        v_bonus_count := v_bonus_count + 1;
        v_bonus_total := v_bonus_total + v_bonus_points;
      end if;
    end if;
  end loop;

  update public.predictions
     set status = 'resolved', outcome = p_outcome, resolves_at = coalesce(resolves_at, now())
   where id = p_prediction_id;

  return jsonb_build_object(
    'ok', true, 'status', 'resolved', 'outcome', p_outcome,
    'total', v_total, 'fee', v_fee, 'distributed', v_dist,
    'winner_pool', v_win, 'paid', v_paid,
    'house_seed', v_seed, 'house_delta', v_house_delta,
    'bonuses', v_bonus_count, 'bonus_points', v_bonus_total
  );
end $$;
