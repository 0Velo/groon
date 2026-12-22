-- =====================================================================
-- v0.12.2 — 실체결 프라이버시 이중 잠금 · 실시간 PnL(청산가) 메타
--
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다(여러 번 실행해도 안전).
--
-- 1) profiles.hide_verified_trades boolean not null default false
--    · 유저가 [내 실체결 내역 숨기기] 를 켜면 true. 기본은 공개(false).
--    · 본인만 바꿀 수 있다: profiles_update_own RLS + set_trade_privacy(p_hide) RPC.
--      (RPC 는 auth.uid() 본인 행만 갱신 · authenticated 전용)
-- 2) 공개 프로필 뷰 public_profiles 끝에 hide_verified_trades 컬럼 추가
--    · UI(RankingSheet · ProfileDetailSheet · FeedScreen)가 다른 유저의 실체결을
--      한 번 더 걸러 낼 수 있게 boolean 하나만 공개한다(이메일·메타데이터 없음).
-- 3) DB 잠금 — 숨김 유저의 실체결 타점·ROI·포지션·진입가를 다른 유저에게 노출하지 않는다.
--    · feed_items SELECT(anon·authenticated): 숨김 유저의 실체결(is_verified_trade=true)
--      행은 작성자 본인(JWT nickname)에게만 보인다. service_role·Edge Function 은 통과.
--    · signal_follows SELECT: 숨김 실체결 타점의 따라타기 행은 본인 것만 보인다.
--    · follow_signal(): 숨김 실체결 타점은 따라타기 불가(not_found).
--    · signal_follow_counts(): 숨김 실체결 타점의 인원은 작성자 본인에게만 집계.
-- 4) RPC set_trade_privacy(p_hide boolean) → jsonb { ok, hide_verified_trades }
--    · blofin-sync `share_verified_trade` 도 profiles.hide_verified_trades = true 면
--      403 { ok:false, error:'trade_hidden', message:'현재 실체결 숨김 중 — 공개로 전환 후 공유 가능' }.
-- =====================================================================

-- ---------------------------------------------------------------
-- 0) 서버 측 닉네임 (v0.12.2 보안 패치 C1 과 동일 — 이 파일만 먼저 실행해도 동작)
-- ---------------------------------------------------------------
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
grant execute on function public.current_nickname() to anon, authenticated;

-- ---------------------------------------------------------------
-- 1) profiles — 프라이버시 컬럼
-- ---------------------------------------------------------------
alter table public.profiles
  add column if not exists hide_verified_trades boolean not null default false;

-- 본인만 수정: 기존 profiles_update_own (using id = auth.uid() / with check id = auth.uid()) 이 그대로 적용되고,
-- 앱은 아래 set_trade_privacy RPC 로만 바꾼다.
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- ---------------------------------------------------------------
-- 2) 공개 프로필 뷰 — hide_verified_trades (새 컬럼은 항상 끝에)
-- ---------------------------------------------------------------
create or replace view public.public_profiles
  with (security_invoker = false) as
  select
    p.id,
    p.nickname,
    p.avatar_url,
    (lower(p.email) = 'hwangjunseong970@gmail.com') as is_admin,
    p.created_at,
    coalesce(pw.is_member, false) as is_member,
    coalesce(p.hide_verified_trades, false) as hide_verified_trades
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join public.point_wallets pw
    on pw.discord_id = coalesce(
         nullif(u.raw_user_meta_data ->> 'provider_id', ''),
         nullif(u.raw_user_meta_data ->> 'sub', '')
       );
grant select on public.public_profiles to anon, authenticated;

-- ---------------------------------------------------------------
-- 3) 숨김 판정 헬퍼 (security definer — RLS 정책·RPC 안에서 사용)
-- ---------------------------------------------------------------
create or replace function public.author_hides_verified_trades(p_author text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.profiles p
     where lower(btrim(p.nickname)) = lower(btrim(coalesce(p_author, '')))
       and coalesce(p.hide_verified_trades, false) = true
  );
$$;

create or replace function public.is_verified_trade_hidden(p_signal_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.feed_items fi
     where fi.id = p_signal_id
       and coalesce(fi.is_verified_trade, false) = true
       and public.author_hides_verified_trades(fi.author)
  );
$$;

grant execute on function public.author_hides_verified_trades(text) to anon, authenticated;
grant execute on function public.is_verified_trade_hidden(uuid) to anon, authenticated;

-- ---------------------------------------------------------------
-- 4) feed_items SELECT — 숨김 유저의 실체결은 작성자 본인만
-- ---------------------------------------------------------------
drop policy if exists "feed_items_select_public" on public.feed_items;
create policy "feed_items_select_public"
  on public.feed_items for select
  to anon, authenticated
  using (
    not coalesce(is_verified_trade, false)
    or btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    or not public.author_hides_verified_trades(author)
  );

-- ---------------------------------------------------------------
-- 5) signal_follows — 숨김 실체결의 따라타기 행/집계 잠금
-- ---------------------------------------------------------------
drop policy if exists "signal_follows_select_public" on public.signal_follows;
create policy "signal_follows_select_public"
  on public.signal_follows for select
  to anon, authenticated
  using (
    discord_id = coalesce(public.current_discord_id(), '')
    or not public.is_verified_trade_hidden(signal_id)
  );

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

grant execute on function public.follow_signal(uuid) to authenticated;
grant execute on function public.unfollow_signal(uuid) to authenticated;
grant execute on function public.signal_follow_counts(uuid[]) to anon, authenticated;

-- ---------------------------------------------------------------
-- 6) RPC — 내 실체결 공개/숨김 전환 (본인만)
-- ---------------------------------------------------------------
create or replace function public.set_trade_privacy(p_hide boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_hide boolean := coalesce(p_hide, false);
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  update public.profiles
     set hide_verified_trades = v_hide
   where id = v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'hide_verified_trades', v_hide);
end $$;

revoke all on function public.set_trade_privacy(boolean) from public;
grant execute on function public.set_trade_privacy(boolean) to authenticated;
