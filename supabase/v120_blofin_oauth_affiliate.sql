-- =====================================================================
-- v0.12.0 — BloFin OAuth 브로커(Fast API) + 어필리에이트 자동 인증·정산 기반
--
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다(여러 번 실행해도 안전).
--
--  1) exchange_connections — OAuth 브로커 연동 구분
--       · auth_type: 'manual'(Read-Only API 키 직접 입력) | 'oauth'(1클릭 OAuth 브로커)
--       · oauth_linked_at: OAuth 로 연결된 시각
--       · list_exchange_connections() 가 authType 을 함께 돌려준다.
--  2) blofin_oauth_states — OAuth state(CSRF) 저장 (서버 전용 · service_role 만)
--       · GET https://blofin.com/oauth → redirect_uri?code=...&state=... 왕복 검증
--       · state 는 10분 만료. RLS 정책 없음 = 클라이언트 접근 차단.
--  3) uid_verifications — 어필리에이트 자동 인증 흔적
--       · auto_verified: 어필리에이트 산하 가입자 조회로 자동 승인됐는지
--       · matched_deposit · matched_volume: 조회 시점의 가입자 입금·거래량 스냅샷
--  4) affiliate_auto_verify_uid(p_discord_id, p_uid, p_deposit, p_volume, p_nickname)
--       · service_role(blofin-affiliate Edge Function) 전용.
--       · BloFin /api/v1/affiliate/invitees?uid=... 로 산하 가입자가 확인되면
--         uid_verifications.status='verified' + point_wallets.is_member=true(인증 뱃지).
--  5) blofin_affiliate_snapshots — 어드민 대시보드 집계 스냅샷 (운영자만 조회)
--       · status: 'ready' | 'pending_affiliate'(80006) | 'error'
--       · basic · invitees · daily jsonb — 운영자(public.is_operator())만 SELECT.
-- =====================================================================

-- ---------------------------------------------------------------
-- 1) exchange_connections — OAuth 브로커 연동 구분
-- ---------------------------------------------------------------
alter table public.exchange_connections
  add column if not exists auth_type text not null default 'manual';

alter table public.exchange_connections
  add column if not exists oauth_linked_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'exchange_connections_auth_type_check') then
    alter table public.exchange_connections
      add constraint exchange_connections_auth_type_check
      check (auth_type in ('manual', 'oauth'));
  end if;
end $$;

create or replace function public.list_exchange_connections()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_discord text := public.current_discord_id();
  v_out jsonb;
begin
  if v_discord is null then
    return jsonb_build_array();
  end if;
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'exchange', ec.exchange,
        'status', ec.status,
        'keyLabel', ec.key_label,
        'uid', ec.uid,
        'authType', coalesce(ec.auth_type, 'manual'),
        'oauthLinkedAt', ec.oauth_linked_at,
        'lastSyncAt', ec.last_sync_at,
        'lastSyncStatus', ec.last_sync_status,
        'updatedAt', ec.updated_at
      )
      order by ec.updated_at desc
    ),
    '[]'::jsonb
  ) into v_out
  from public.exchange_connections ec
  where ec.discord_id = v_discord;
  return v_out;
end $$;

-- ---------------------------------------------------------------
-- 2) blofin_oauth_states — OAuth state (서버 전용)
-- ---------------------------------------------------------------
create table if not exists public.blofin_oauth_states (
  state text primary key check (char_length(state) between 16 and 64),
  discord_id text not null,
  redirect_uri text not null check (char_length(redirect_uri) <= 500),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists blofin_oauth_states_expires_idx
  on public.blofin_oauth_states (expires_at);

alter table public.blofin_oauth_states enable row level security;
-- 정책 없음 = anon/authenticated 접근 불가. Edge Function(service_role)만 읽고 쓴다.
revoke all on table public.blofin_oauth_states from public;
revoke all on table public.blofin_oauth_states from anon;
revoke all on table public.blofin_oauth_states from authenticated;

-- ---------------------------------------------------------------
-- 3) uid_verifications — 어필리에이트 자동 인증 컬럼
-- ---------------------------------------------------------------
alter table public.uid_verifications
  add column if not exists auto_verified boolean not null default false;

alter table public.uid_verifications
  add column if not exists matched_deposit numeric;

alter table public.uid_verifications
  add column if not exists matched_volume numeric;

-- ---------------------------------------------------------------
-- 4) affiliate_auto_verify_uid — service_role 전용 자동 승인 RPC
-- ---------------------------------------------------------------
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

  select * into v_row
    from public.uid_verifications
   where discord_id = v_discord and exchange = 'blofin';

  v_nickname := coalesce(
    nullif(btrim(coalesce(p_nickname, '')), ''),
    nullif(btrim(coalesce(v_row.requested_nickname, '')), ''),
    'user-' || v_discord
  );
  v_nickname := left(btrim(v_nickname), 40);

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

revoke all on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) from public;
revoke all on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) from anon;
revoke all on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) from authenticated;
grant execute on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) to service_role;

-- ---------------------------------------------------------------
-- 5) blofin_affiliate_snapshots — 어드민 실적 대시보드 스냅샷
-- ---------------------------------------------------------------
create table if not exists public.blofin_affiliate_snapshots (
  id bigserial primary key,
  fetched_at timestamptz not null default now(),
  status text not null check (status in ('ready', 'pending_affiliate', 'error')),
  error_code text check (error_code is null or char_length(error_code) <= 40),
  basic jsonb,
  invitees jsonb,
  daily jsonb,
  invitee_count integer not null default 0
);

create index if not exists blofin_affiliate_snapshots_fetched_idx
  on public.blofin_affiliate_snapshots (fetched_at desc);

alter table public.blofin_affiliate_snapshots enable row level security;

drop policy if exists "blofin_affiliate_snapshots_select_operator" on public.blofin_affiliate_snapshots;
create policy "blofin_affiliate_snapshots_select_operator"
  on public.blofin_affiliate_snapshots for select
  to authenticated
  using (public.is_operator());
-- INSERT/UPDATE/DELETE 정책 없음 = service_role(blofin-affiliate Edge Function) 전용.

revoke all on table public.blofin_affiliate_snapshots from anon;
revoke insert, update, delete on table public.blofin_affiliate_snapshots from authenticated;
grant select on table public.blofin_affiliate_snapshots to authenticated;

grant execute on function public.list_exchange_connections() to authenticated;
