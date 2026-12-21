-- =====================================================================
-- v0.11.0 — 거래소 UID 인증 신청·심사 (인증 뱃지 = point_wallets.is_member)
--
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다(여러 번 실행해도 안전).
--
-- 기존 `인증` 뱃지(ProfileBadge `인증`)는 public_profiles.is_member →
-- point_wallets.is_member 에서 온다. 그래서 어드민이 UID 인증을 승인하면
-- point_wallets.is_member = true 로 바꿔 주면 앱 전체의 인증 뱃지가 즉시 붙는다.
--
-- 1) exchange_connections.uid — BloFin API 연동(query-apikey)에서 확인된 UID
--    · UID 인증 시트가 입력란에 자동 제안(프리필)할 수 있게 보관한다.
--    · list_exchange_connections() 가 uid 를 함께 돌려준다.
-- 2) uid_verifications — 유저별 거래소 UID 인증 신청 상태
--    · (discord_id, exchange) 당 1행 · status: pending / verified / rejected
--    · RLS: 본인 행 또는 운영자만 SELECT. 쓰기는 RPC 전용.
-- 3) submit_uid_verification(p_exchange, p_uid) — 로그인 유저 본인 신청
--    · 이미 verified 인 행은 그대로 둔다(이미 인증 완료).
--    · pending / rejected / 없음 → pending 으로 덮어쓴다.
-- 4) review_uid_verification(p_discord_id, p_approve) — 운영자 1탭 승인/거절
--    · 승인: status='verified' + point_wallets.is_member = true (인증 뱃지)
--    · 거절: status='rejected'
-- =====================================================================

alter table public.exchange_connections add column if not exists uid text
  check (uid is null or char_length(uid) <= 64);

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

create table if not exists public.uid_verifications (
  discord_id text not null,
  exchange text not null check (exchange in ('blofin')),
  uid text not null check (char_length(btrim(uid)) between 3 and 64),
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  requested_nickname text check (requested_nickname is null or char_length(requested_nickname) <= 40),
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (discord_id, exchange)
);

create index if not exists uid_verifications_status_idx
  on public.uid_verifications (status, updated_at desc);

alter table public.uid_verifications enable row level security;

drop policy if exists "uid_verifications_select_own_or_operator" on public.uid_verifications;
create policy "uid_verifications_select_own_or_operator"
  on public.uid_verifications for select
  to authenticated
  using (discord_id = public.current_discord_id() or public.is_operator());

-- INSERT/UPDATE/DELETE 정책 없음 = 아래 RPC(security definer) 전용.
revoke all on table public.uid_verifications from public;
revoke all on table public.uid_verifications from anon;
grant select on table public.uid_verifications to authenticated;

-- ---------------------------------------------------------------
-- 유저 본인 — UID 인증 신청 / 갱신
-- ---------------------------------------------------------------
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

  v_nickname := coalesce(
    nullif(auth.jwt() -> 'user_metadata' ->> 'nickname', ''),
    nullif(auth.jwt() -> 'user_metadata' ->> 'full_name', ''),
    nullif(auth.jwt() -> 'user_metadata' -> 'custom_claims' ->> 'global_name', ''),
    nullif(auth.jwt() -> 'user_metadata' ->> 'username', ''),
    nullif(auth.jwt() -> 'user_metadata' ->> 'name', ''),
    'user-' || v_discord
  );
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

-- ---------------------------------------------------------------
-- 운영자 — 대기 중인 UID 신청 1탭 승인 / 거절
-- ---------------------------------------------------------------
create or replace function public.review_uid_verification(p_discord_id text, p_approve boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target text := btrim(coalesce(p_discord_id, ''));
  v_approve boolean := coalesce(p_approve, false);
  v_row public.uid_verifications%rowtype;
  v_actor text := coalesce(public.current_discord_id(), auth.uid()::text, 'operator');
  v_now timestamptz := now();
  v_username text;
begin
  if not public.is_operator() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if v_target = '' then
    return jsonb_build_object('ok', false, 'error', 'bad_target');
  end if;

  select * into v_row
    from public.uid_verifications
   where discord_id = v_target
   order by (status = 'pending') desc, updated_at desc
   limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_row.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'not_pending', 'status', v_row.status);
  end if;

  update public.uid_verifications
     set status = case when v_approve then 'verified' else 'rejected' end,
         reviewed_by = v_actor,
         reviewed_at = v_now,
         updated_at = v_now
   where discord_id = v_row.discord_id and exchange = v_row.exchange
  returning * into v_row;

  if v_approve then
    v_username := coalesce(nullif(btrim(coalesce(v_row.requested_nickname, '')), ''), 'user-' || v_row.discord_id);
    insert into public.point_wallets (discord_id, username, points, is_member, updated_at)
    values (v_row.discord_id, left(v_username, 40), 0, true, v_now)
    on conflict (discord_id) do update
      set is_member = true,
          updated_at = v_now;
  end if;

  return jsonb_build_object(
    'ok', true,
    'discord_id', v_row.discord_id,
    'exchange', v_row.exchange,
    'uid', v_row.uid,
    'status', v_row.status,
    'is_member', v_approve
  );
end $$;

revoke all on function public.submit_uid_verification(text, text) from public;
revoke all on function public.submit_uid_verification(text, text) from anon;
grant execute on function public.submit_uid_verification(text, text) to authenticated;

revoke all on function public.review_uid_verification(text, boolean) from public;
revoke all on function public.review_uid_verification(text, boolean) from anon;
grant execute on function public.review_uid_verification(text, boolean) to authenticated;

grant execute on function public.list_exchange_connections() to authenticated;
