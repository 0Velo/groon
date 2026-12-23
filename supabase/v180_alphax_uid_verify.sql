-- =====================================================================
-- v0.18.0 — 알파엑스(AlphaX) A97KvA UID 인증 추가 (BloFin 데이터·코드 보존)
--
-- Supabase 대시보드 → SQL Editor 또는 Management API 로 한 번 실행한다(여러 번 실행해도 안전).
--
-- 1) uid_verifications.exchange 제약 — 'blofin' + 'alphax' 허용 (기존 blofin 행은 그대로 보존)
-- 2) submit_uid_verification — 'alphax' 신청 허용 (기존 'blofin' 동작 그대로)
-- 3) alphax_pending_uid_watch() — 5분 감시(check.sh)가 anon 키로 읽는 최소 신호 RPC
--    · 대기 중 alphax 신청의 지문(md5)과 갱신시각만 돌려준다. UID·디스코드 ID·닉네임은 절대 노출하지 않는다.
--    · check.sh 는 이 목록에서 새 지문(fingerprint)이 생겼을 때만 exit 0 으로 실행을 연다(평소 토큰 0원).
-- 4) resolve_uid_verification(p_discord_id, p_exchange, p_status) — service_role 전용 최종 반영 RPC
--    · 예약 자동 검증이 브라우저로 알파엑스 가입자 목록을 확인한 뒤 verified / rejected 를 저장한다.
--    · verified 면 review_uid_verification 과 같이 point_wallets.is_member = true (인증 뱃지) 를 함께 붙인다.
-- =====================================================================

-- 1) 거래소 제약 교체 — 기존 check 이름(uid_verifications_exchange_check)을 지우고 다시 건다.
alter table public.uid_verifications
  drop constraint if exists uid_verifications_exchange_check;

alter table public.uid_verifications
  add constraint uid_verifications_exchange_check
  check (exchange in ('blofin', 'alphax'));

-- 2) 유저 본인 — UID 인증 신청 / 갱신 (alphax 추가)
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
  if v_exchange not in ('blofin', 'alphax') then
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

-- 3) 5분 감시용 최소 공개 RPC — 지문(md5)과 갱신시각만. UID·디스코드 ID·닉네임 비노출.
create or replace function public.alphax_pending_uid_watch()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'fp', md5(discord_id || '|' || exchange || '|' || uid || '|' || updated_at::text),
        'updatedAt', updated_at
      )
      order by updated_at asc
    ),
    '[]'::jsonb
  )
  from public.uid_verifications
  where exchange = 'alphax'
    and status = 'pending'
    -- 매시 :15 갱신을 한 번은 지난 신청만 신호로 보낸다 — 갱신 전 미확인(rejected) 오판 방지
    and (updated_at at time zone 'Asia/Seoul')
        <= date_trunc('hour', (now() at time zone 'Asia/Seoul') - interval '15 minutes') + interval '15 minutes';
$$;

revoke all on function public.alphax_pending_uid_watch() from public;
grant execute on function public.alphax_pending_uid_watch() to anon, authenticated;

-- 4) 자동 검증 최종 반영 — service_role 전용
create or replace function public.resolve_uid_verification(
  p_discord_id text,
  p_exchange text,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := btrim(coalesce(p_discord_id, ''));
  v_exchange text := lower(btrim(coalesce(p_exchange, '')));
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_row public.uid_verifications%rowtype;
  v_now timestamptz := now();
  v_username text;
begin
  if v_status not in ('verified', 'rejected') then
    return jsonb_build_object('ok', false, 'error', 'bad_status');
  end if;
  if v_discord = '' or v_exchange not in ('blofin', 'alphax') then
    return jsonb_build_object('ok', false, 'error', 'bad_target');
  end if;

  update public.uid_verifications
     set status = v_status,
         reviewed_by = 'automation:' || v_exchange,
         reviewed_at = v_now,
         updated_at = v_now
   where discord_id = v_discord and exchange = v_exchange
  returning * into v_row;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if v_status = 'verified' then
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
    'is_member', v_status = 'verified'
  );
end $$;

revoke all on function public.resolve_uid_verification(text, text, text) from public, anon, authenticated;
grant execute on function public.resolve_uid_verification(text, text, text) to service_role;
