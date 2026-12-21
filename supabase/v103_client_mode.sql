-- =====================================================================
-- v0.10.3 — 접속 모드(pwa / web) 기록
--
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다(여러 번 실행해도 안전).
--
-- 1) profiles — 마지막 접속 모드 2컬럼
--    · last_client_mode ('pwa' = 홈 화면에 추가한 웹앱, 'web' = 일반 웹사이트)
--    · last_client_seen_at (마지막으로 모드를 기록한 시각)
-- 2) RPC update_client_mode(p_mode text)
--    · 로그인한 본인(auth.uid()) 행만 갱신한다 — 남의 행은 건드리지 못한다.
--    · 미로그인이면 {"ok":false,"error":"not_logged_in"}
--    · p_mode 가 pwa/web 이 아니면 {"ok":false,"error":"bad_mode"}
-- =====================================================================

alter table public.profiles add column if not exists last_client_mode text;
alter table public.profiles add column if not exists last_client_seen_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_last_client_mode_check') then
    alter table public.profiles
      add constraint profiles_last_client_mode_check
      check (last_client_mode is null or last_client_mode in ('pwa', 'web'));
  end if;
end $$;

create or replace function public.update_client_mode(p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_mode text := lower(btrim(coalesce(p_mode, '')));
  v_now timestamptz := now();
  v_row public.profiles%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  if v_mode not in ('pwa', 'web') then
    return jsonb_build_object('ok', false, 'error', 'bad_mode');
  end if;

  update public.profiles
     set last_client_mode = v_mode,
         last_client_seen_at = v_now
   where id = v_uid
  returning * into v_row;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'profile_missing');
  end if;

  return jsonb_build_object(
    'ok', true,
    'mode', v_row.last_client_mode,
    'seenAt', v_row.last_client_seen_at
  );
end $$;

revoke all on function public.update_client_mode(text) from public;
grant execute on function public.update_client_mode(text) to anon, authenticated;
