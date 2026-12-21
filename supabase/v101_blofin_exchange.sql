-- =====================================================================
-- v0.10.1 — BloFin Read-Only API 연동 사전 준비 · 실체결 타점 메타
--
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다(여러 번 실행해도 안전).
--
-- 1) feed_items — 실체결 메타 3컬럼
--    · verified_exchange ('blofin') · is_verified_trade · exchange_fill_id
--    · 서버(service_role)만 TRUE 로 쓸 수 있다 — 일반 유저의 INSERT/UPDATE 는
--      트리거가 무조건 false/null 로 되돌린다 (수동 타점에 실체결 배지 스푸핑 금지).
-- 2) exchange_connections — 유저별 거래소 연동 상태
--    · 원문 키는 저장하지 않는다: 마스킹 라벨(key_label) + 단방향 지문(key_fingerprint)
--    · 상태: connected / disconnected / error · permission: read_only
--    · RLS: 본인 SELECT 만. INSERT/UPDATE/DELETE 정책 없음 = RPC 전용.
-- 3) RPC
--    · save_exchange_connection(p_exchange, p_api_key, p_secret_key, p_passphrase)
--    · list_exchange_connections()
--    · disconnect_exchange_connection(p_exchange)
-- =====================================================================

-- ---------------------------------------------------------------
-- 1) feed_items — 실체결 메타
-- ---------------------------------------------------------------
alter table public.feed_items add column if not exists verified_exchange text;
alter table public.feed_items add column if not exists is_verified_trade boolean not null default false;
alter table public.feed_items add column if not exists exchange_fill_id text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'feed_items_verified_exchange_check') then
    alter table public.feed_items
      add constraint feed_items_verified_exchange_check
      check (verified_exchange is null or verified_exchange in ('blofin'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'feed_items_verified_pair_check') then
    alter table public.feed_items
      add constraint feed_items_verified_pair_check
      check (
        (is_verified_trade = false and verified_exchange is null and exchange_fill_id is null)
        or (is_verified_trade = true and verified_exchange is not null and exchange_fill_id is not null)
      );
  end if;
end $$;

-- 일반(authenticated/anon) 클라이언트는 실체결 메타를 쓸 수 없다.
-- service_role(봇·서버 동기화)만 실제 체결로 표시할 수 있다.
create or replace function public.guard_feed_verified_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'service_role' then
    if tg_op = 'INSERT' then
      new.is_verified_trade := false;
      new.verified_exchange := null;
      new.exchange_fill_id := null;
    elsif tg_op = 'UPDATE' then
      new.is_verified_trade := old.is_verified_trade;
      new.verified_exchange := old.verified_exchange;
      new.exchange_fill_id := old.exchange_fill_id;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists feed_items_guard_verified on public.feed_items;
create trigger feed_items_guard_verified
  before insert or update on public.feed_items
  for each row execute function public.guard_feed_verified_fields();

-- ---------------------------------------------------------------
-- 2) exchange_connections — 유저별 거래소 연동 (읽기 전용)
-- ---------------------------------------------------------------
create table if not exists public.exchange_connections (
  discord_id text not null,
  exchange text not null check (exchange in ('blofin')),
  status text not null default 'connected' check (status in ('connected', 'disconnected', 'error')),
  permission text not null default 'read_only' check (permission = 'read_only'),
  key_label text check (key_label is null or char_length(key_label) <= 40),
  key_fingerprint text check (key_fingerprint is null or char_length(key_fingerprint) <= 64),
  last_sync_at timestamptz,
  last_sync_status text check (last_sync_status is null or last_sync_status in ('pending', 'ok', 'error')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (discord_id, exchange)
);

alter table public.exchange_connections enable row level security;

drop policy if exists "exchange_connections_select_own" on public.exchange_connections;
create policy "exchange_connections_select_own"
  on public.exchange_connections for select
  to authenticated
  using (discord_id = public.current_discord_id());
-- INSERT/UPDATE/DELETE 정책 없음 = 아래 RPC 전용.

-- 마스킹 라벨: 앞 4 · 뒤 4만 남기고 가운데는 점. 8자 이하면 앞 2 · 뒤 2.
create or replace function public.mask_exchange_key(p_key text)
returns text
language sql
immutable
as $$
  select case
    when length(btrim(coalesce(p_key, ''))) > 8
      then left(btrim(p_key), 4) || '••••••' || right(btrim(p_key), 4)
    when length(btrim(coalesce(p_key, ''))) >= 4
      then left(btrim(p_key), 2) || '••••' || right(btrim(p_key), 2)
    else '••••'
  end
$$;

-- ---------------------------------------------------------------
-- 3) RPC — 안전 저장 / 조회 / 해제
-- ---------------------------------------------------------------

-- 연동 저장: 원문 키·시크릿·패스프레이즈는 **저장하지 않는다**.
-- 길이/공백만 검증하고, 마스킹 라벨과 SHA-256 지문만 남긴다.
create or replace function public.save_exchange_connection(
  p_exchange text,
  p_api_key text,
  p_secret_key text,
  p_passphrase text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := public.current_discord_id();
  v_exchange text := lower(btrim(coalesce(p_exchange, '')));
  v_key text := btrim(coalesce(p_api_key, ''));
  v_secret text := btrim(coalesce(p_secret_key, ''));
  v_pass text := coalesce(p_passphrase, '');
  v_label text;
  v_fp text;
  v_now timestamptz := now();
  v_row public.exchange_connections%rowtype;
begin
  if v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  if v_exchange <> 'blofin' then
    return jsonb_build_object('ok', false, 'error', 'bad_exchange');
  end if;
  if length(v_key) < 8 or length(v_key) > 200 or position(' ' in v_key) > 0 then
    return jsonb_build_object('ok', false, 'error', 'bad_key');
  end if;
  if length(v_secret) < 8 or length(v_secret) > 200 then
    return jsonb_build_object('ok', false, 'error', 'bad_secret');
  end if;
  if length(v_pass) < 1 or length(v_pass) > 200 then
    return jsonb_build_object('ok', false, 'error', 'bad_passphrase');
  end if;

  v_label := public.mask_exchange_key(v_key);
  v_fp := encode(digest(v_key || ':' || v_secret || ':' || v_pass, 'sha256'), 'hex');

  insert into public.exchange_connections as ec (
    discord_id, exchange, status, permission, key_label, key_fingerprint,
    last_sync_at, last_sync_status, updated_at
  )
  values (
    v_discord, v_exchange, 'connected', 'read_only', v_label, v_fp,
    null, 'pending', v_now
  )
  on conflict (discord_id, exchange) do update
    set status = 'connected',
        permission = 'read_only',
        key_label = v_label,
        key_fingerprint = v_fp,
        last_sync_at = null,
        last_sync_status = 'pending',
        updated_at = v_now
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'connection', jsonb_build_object(
      'exchange', v_row.exchange,
      'status', v_row.status,
      'keyLabel', v_row.key_label,
      'lastSyncAt', v_row.last_sync_at,
      'lastSyncStatus', v_row.last_sync_status,
      'updatedAt', v_row.updated_at
    )
  );
end $$;

-- 내 연동 목록 — 해제된 행도 status='disconnected' 로 돌려줘 UI 가 '해제' 상태를 보여 준다.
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

-- 연동 해제 — 라벨·지문을 지우고 상태만 '해제'로 남긴다.
create or replace function public.disconnect_exchange_connection(p_exchange text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := public.current_discord_id();
  v_exchange text := lower(btrim(coalesce(p_exchange, '')));
  v_row public.exchange_connections%rowtype;
begin
  if v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  if v_exchange <> 'blofin' then
    return jsonb_build_object('ok', false, 'error', 'bad_exchange');
  end if;

  update public.exchange_connections
     set status = 'disconnected',
         key_label = null,
         key_fingerprint = null,
         last_sync_at = null,
         last_sync_status = null,
         updated_at = now()
   where discord_id = v_discord and exchange = v_exchange
  returning * into v_row;

  if not found then
    return jsonb_build_object('ok', true, 'connection', null);
  end if;

  return jsonb_build_object(
    'ok', true,
    'connection', jsonb_build_object(
      'exchange', v_row.exchange,
      'status', v_row.status,
      'keyLabel', v_row.key_label,
      'lastSyncAt', v_row.last_sync_at,
      'lastSyncStatus', v_row.last_sync_status,
      'updatedAt', v_row.updated_at
    )
  );
end $$;

grant execute on function public.mask_exchange_key(text) to anon, authenticated;
grant execute on function public.save_exchange_connection(text, text, text, text) to authenticated;
grant execute on function public.list_exchange_connections() to authenticated;
grant execute on function public.disconnect_exchange_connection(text) to authenticated;
