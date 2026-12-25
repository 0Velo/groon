-- =====================================================================
-- Groon v0.19.3 — 어드민 대시보드용 알파엑스(A97KvA) 어필리에이트 스냅샷
--
-- Supabase 대시보드 → SQL Editor 또는 Management API 로 한 번 실행한다
-- (여러 번 실행해도 안전 · 멱등).
--
--  · public.affiliate_snapshots — 1시간 자동 체크(파트너 대시보드 브라우저 조회)가
--    읽은 알파엑스 A97KvA 지표 스냅샷 1행/회 업로드. 어드민 패널 대시보드가 최신 1건을 읽는다.
--  · RLS — 운영자(public.is_operator())만 SELECT/INSERT/UPDATE/DELETE.
--    anon 은 테이블 권한 자체가 없어 401, 일반 authenticated 는 RLS 로 0행/거부.
--  · 초기 시드 1건 — 2026-12-25 09:20 KST 기준(직추천 14명 · 최근 7일 2026-12-19~12-25).
--  · 업로드 주체(1시간 자동 체크)는 service_role 키로 PostgREST INSERT 한다(RLS 우회).
--    예) POST https://egvgrjrfirkoegvscohw.supabase.co/rest/v1/affiliate_snapshots
--        apikey/Authorization: service_role
--        { "exchange":"alphax", "referral_code":"A97KvA",
--          "captured_at":"2026-12-25T09:20:00+09:00",
--          "total_referrals":14, "signups_7d":1, "depositors_7d":1,
--          "deposit_usdt_7d":136.52, "traders_7d":2,
--          "spot_volume_7d_usdt":64.11, "futures_volume_7d_usdt":13061.82,
--          "commission_7d_usdt":5.84, "total_volume_usdt":79000,
--          "total_commission_usdt":null, "source":"hourly_check",
--          "customers":[{"uid":"8107718","registeredAt":"2026-12-24T22:29:56+09:00","firstDepositAt":null}] }
-- =====================================================================

create extension if not exists pgcrypto;

-- 1) 테이블 ------------------------------------------------------------
create table if not exists public.affiliate_snapshots (
  id uuid primary key default gen_random_uuid(),
  exchange text not null default 'alphax',
  referral_code text not null default 'A97KvA',
  captured_at timestamptz not null default now(),
  synced_at timestamptz not null default now(),
  total_referrals integer not null default 0,
  signups_7d integer,
  depositors_7d integer,
  deposit_usdt_7d numeric(18, 2),
  traders_7d integer,
  spot_volume_7d_usdt numeric(18, 2),
  futures_volume_7d_usdt numeric(18, 2),
  commission_7d_usdt numeric(18, 2),
  total_volume_usdt numeric(18, 2),
  total_commission_usdt numeric(18, 2),
  customers jsonb not null default '[]'::jsonb,
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  constraint affiliate_snapshots_exchange_check
    check (exchange in ('alphax')),
  constraint affiliate_snapshots_referral_code_check
    check (char_length(btrim(referral_code)) between 1 and 40),
  constraint affiliate_snapshots_total_referrals_check
    check (total_referrals >= 0),
  constraint affiliate_snapshots_counts_check
    check (
      (signups_7d is null or signups_7d >= 0)
      and (depositors_7d is null or depositors_7d >= 0)
      and (traders_7d is null or traders_7d >= 0)
    ),
  constraint affiliate_snapshots_amounts_check
    check (
      (deposit_usdt_7d is null or deposit_usdt_7d >= 0)
      and (spot_volume_7d_usdt is null or spot_volume_7d_usdt >= 0)
      and (futures_volume_7d_usdt is null or futures_volume_7d_usdt >= 0)
      and (commission_7d_usdt is null or commission_7d_usdt >= 0)
      and (total_volume_usdt is null or total_volume_usdt >= 0)
      and (total_commission_usdt is null or total_commission_usdt >= 0)
    ),
  constraint affiliate_snapshots_customers_check
    check (jsonb_typeof(customers) = 'array' and jsonb_array_length(customers) <= 200),
  constraint affiliate_snapshots_source_check
    check (source in ('hourly_check', 'manual', 'seed'))
);

comment on table public.affiliate_snapshots is
  'v0.19.3 — 알파엑스 A97KvA 어필리에이트 스냅샷(1시간 자동 체크 업로드). RLS: 운영자(is_operator())만 조회·쓰기.';

create index if not exists affiliate_snapshots_latest_idx
  on public.affiliate_snapshots (exchange, captured_at desc);

-- 2) RLS · 권한 — 운영자 전용 (anon 은 권한 자체 없음) ----------------------
alter table public.affiliate_snapshots enable row level security;

drop policy if exists "affiliate_snapshots_admin_select" on public.affiliate_snapshots;
create policy "affiliate_snapshots_admin_select"
  on public.affiliate_snapshots
  for select
  to authenticated
  using (public.is_operator());

drop policy if exists "affiliate_snapshots_admin_insert" on public.affiliate_snapshots;
create policy "affiliate_snapshots_admin_insert"
  on public.affiliate_snapshots
  for insert
  to authenticated
  with check (public.is_operator());

drop policy if exists "affiliate_snapshots_admin_update" on public.affiliate_snapshots;
create policy "affiliate_snapshots_admin_update"
  on public.affiliate_snapshots
  for update
  to authenticated
  using (public.is_operator())
  with check (public.is_operator());

drop policy if exists "affiliate_snapshots_admin_delete" on public.affiliate_snapshots;
create policy "affiliate_snapshots_admin_delete"
  on public.affiliate_snapshots
  for delete
  to authenticated
  using (public.is_operator());

revoke all on table public.affiliate_snapshots from public, anon, authenticated;
grant select, insert, update, delete on table public.affiliate_snapshots to authenticated;
grant all on table public.affiliate_snapshots to service_role;

-- 3) 초기 시드 1건 — 2026-12-25 09:20 KST 기준 (중복 방지) --------------------
insert into public.affiliate_snapshots (
  exchange, referral_code, captured_at, synced_at,
  total_referrals, signups_7d, depositors_7d, deposit_usdt_7d, traders_7d,
  spot_volume_7d_usdt, futures_volume_7d_usdt, commission_7d_usdt,
  total_volume_usdt, total_commission_usdt, customers, source
)
select
  'alphax',
  'A97KvA',
  '2026-12-25T09:20:00+09:00',
  now(),
  14,
  1,
  1,
  136.52,
  2,
  64.11,
  13061.82,
  5.84,
  79000,
  null,
  $json$[
    {"uid":"8107718","registeredAt":"2026-12-24T22:29:56+09:00","firstDepositAt":null},
    {"uid":"7879322","registeredAt":"2026-12-17T17:01:58+09:00","firstDepositAt":null},
    {"uid":"7878652","registeredAt":"2026-12-17T16:28:52+09:00","firstDepositAt":null},
    {"uid":"7778284","registeredAt":"2026-12-14T16:04:23+09:00","firstDepositAt":"2026-12-16T15:25:00+09:00"},
    {"uid":"7757655","registeredAt":"2026-12-13T18:44:41+09:00","firstDepositAt":null},
    {"uid":"7686433","registeredAt":"2026-12-10T21:17:52+09:00","firstDepositAt":null},
    {"uid":"7619399","registeredAt":"2026-12-08T21:19:23+09:00","firstDepositAt":null},
    {"uid":"7593910","registeredAt":"2026-12-08T00:09:28+09:00","firstDepositAt":null},
    {"uid":"7592764","registeredAt":"2026-12-07T23:28:34+09:00","firstDepositAt":"2026-12-07T23:48:00+09:00"},
    {"uid":"7519816","registeredAt":"2026-12-05T00:05:28+09:00","firstDepositAt":"2026-12-07T01:18:00+09:00"},
    {"uid":"7483528","registeredAt":"2026-12-03T14:13:46+09:00","firstDepositAt":null},
    {"uid":"7449143","registeredAt":"2026-12-01T22:49:19+09:00","firstDepositAt":null},
    {"uid":"7449105","registeredAt":"2026-12-01T22:45:55+09:00","firstDepositAt":"2026-12-04T21:55:00+09:00"},
    {"uid":"7416574","registeredAt":"2026-11-30T17:03:16+09:00","firstDepositAt":"2026-12-08T19:00:00+09:00"}
  ]$json$::jsonb,
  'seed'
where not exists (
  select 1
    from public.affiliate_snapshots s
   where s.exchange = 'alphax'
     and s.captured_at = '2026-12-25T09:20:00+09:00'
);
