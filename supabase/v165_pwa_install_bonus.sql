-- =====================================================================
-- v0.16.5 — 홈 화면 웹앱(PWA) 추가 1회 보상 (5,000P)
--
-- Supabase 대시보드 → SQL Editor 또는 Management API 로 한 번 실행한다
-- (여러 번 실행해도 안전).
--
-- 1) pwa_install_claims — 1인 1회 지급 기록.
--    · discord_id(지갑 주인) PK + user_id(auth.uid()) UNIQUE → 어느 쪽으로도 중복 지급 0건
--    · 지급 시각은 서버 시간(now()) 기준, 금액은 이 시점 5,000P 로 기록
--    · RLS ON · SELECT 는 authenticated 본인 행만(current_discord_id() / auth.uid())
--    · INSERT/UPDATE/DELETE 정책 없음 = RPC·service_role 전용, anon 권한 전부 회수
-- 2) claim_pwa_install_bonus() — 서버 검증 RPC.
--    · auth.uid() 가 있고 auth.identities 에 디스코드 신원이 연결된 계정만 지급
--    · 이미 받은 디스코드 계정·인증 계정이면 {"ok":false,"error":"already_claimed"}
--    · 성공 시 point_wallets 에 +5,000P 적립 + point_transactions(kind='pwa_install') 기록
--    · EXECUTE: authenticated(+service_role) 전용 — anon EXECUTE 회수(v130 원칙)
-- 3) point_wallets M7 보안 규칙(본인 행 SELECT 만)은 그대로 둔다 — 이 마이그레이션은
--    point_wallets 정책·권한을 변경하지 않는다.
-- =====================================================================

-- ---------------------------------------------------------------
-- 1) pwa_install_claims — 1인 1회 지급 기록
-- ---------------------------------------------------------------
create table if not exists public.pwa_install_claims (
  discord_id text primary key check (char_length(btrim(discord_id)) between 1 and 64),
  user_id uuid not null,
  points integer not null default 5000 check (points > 0),
  created_at timestamptz not null default now()
);
create unique index if not exists pwa_install_claims_user_idx
  on public.pwa_install_claims (user_id);

alter table public.pwa_install_claims enable row level security;

drop policy if exists "pwa_install_claims_select_own" on public.pwa_install_claims;
create policy "pwa_install_claims_select_own"
  on public.pwa_install_claims for select
  to authenticated
  using (
    discord_id = coalesce(public.current_discord_id(), '')
    or user_id = auth.uid()
  );

revoke all on table public.pwa_install_claims from public, anon, authenticated;
grant select on table public.pwa_install_claims to authenticated;
grant select, insert, update, delete on table public.pwa_install_claims to service_role;

comment on table public.pwa_install_claims is
  'v0.16.5 — 홈 화면 웹앱(PWA) 추가 1회 보상 지급 기록. claim_pwa_install_bonus RPC 전용 쓰기.';

-- ---------------------------------------------------------------
-- 2) claim_pwa_install_bonus — 1인 1회 +5,000P 지급
-- ---------------------------------------------------------------
create or replace function public.claim_pwa_install_bonus()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_discord text := public.current_discord_id();
  v_points integer := 5000;
  v_identity_count integer := 0;
  v_username text;
  v_balance integer;
  v_tx uuid;
  v_claimed integer;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;

  -- auth.uid() 본인에게 디스코드 신원(auth.identities)이 연결되어 있어야 지급한다.
  select count(*)
    into v_identity_count
    from auth.identities i
   where i.user_id = v_uid
     and lower(i.provider) = 'discord'
     and coalesce(
           nullif(btrim(i.identity_data ->> 'provider_id'), ''),
           nullif(btrim(i.identity_data ->> 'sub'), ''),
           nullif(btrim(i.identity_data ->> 'id'), '')
         ) is not null;

  if v_identity_count = 0 or v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_discord_identity');
  end if;

  -- 1인 1회 — 이미 받은 디스코드 계정·인증 계정이면 중복 지급하지 않는다.
  if exists (
    select 1
      from public.pwa_install_claims c
     where c.discord_id = v_discord
        or c.user_id = v_uid
  ) then
    return jsonb_build_object('ok', false, 'error', 'already_claimed', 'points', v_points);
  end if;

  v_username := coalesce(nullif(public.current_nickname(), ''), 'user-' || right(v_discord, 6));
  insert into public.point_wallets (discord_id, username)
  values (v_discord, left(v_username, 40))
  on conflict (discord_id) do nothing;

  insert into public.pwa_install_claims (discord_id, user_id, points)
  values (v_discord, v_uid, v_points)
  on conflict do nothing;
  get diagnostics v_claimed = row_count;
  if v_claimed = 0 then
    return jsonb_build_object('ok', false, 'error', 'already_claimed', 'points', v_points);
  end if;

  update public.point_wallets
     set points = points + v_points, updated_at = now()
   where discord_id = v_discord
  returning points into v_balance;

  insert into public.point_transactions (discord_id, amount, kind, reason, ref_id)
  values (v_discord, v_points, 'pwa_install', '홈 화면 웹앱 추가 보상', 'pwa_install')
  returning id into v_tx;

  return jsonb_build_object(
    'ok', true,
    'points', v_points,
    'balance', v_balance,
    'tx_id', v_tx
  );
end $$;

revoke all on function public.claim_pwa_install_bonus() from public, anon;
grant execute on function public.claim_pwa_install_bonus() to authenticated, service_role;

comment on function public.claim_pwa_install_bonus() is
  'v0.16.5 — 홈 화면 웹앱(PWA) 추가 보상 1인 1회 5,000P 지급. authenticated 전용.';
