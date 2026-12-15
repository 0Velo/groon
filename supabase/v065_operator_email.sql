-- =====================================================================
-- Pickt v0.6.5 — 운영자 이메일 통일 (admin@chartmate.app → hwangjunseong970@gmail.com)
--
-- 실행 위치: Supabase 대시보드 > SQL Editor (한 번 붙여 넣고 Run)
-- 여러 번 돌려도 안전하다. schema.sql 전체를 다시 돌려도 같은 결과가 된다.
--
-- 대상 프로젝트: egvgrjrfirkoegvscohw (Pickt / 차트메이트)
-- 바뀌는 것
--   1) public.is_operator()        — 이메일 판정에 새 주소 추가
--   2) public.public_profiles 뷰    — is_admin(운영자 뱃지)을 두 주소 모두 true
--   3) profiles_delete_admin 정책   — is_operator() 로 통일
--   4) push_subscriptions_own 정책  — is_operator() 로 통일
--   5) feed_items.author_is_admin   — 운영자 옛 글 뱃지 소급 적용
-- =====================================================================

-- 1) 운영자 판정 ---------------------------------------------------------
-- 디스코드 Dorian(the_d0rian) · app_admins 허용목록 · service_role 은 그대로 두고
-- 이메일만 새 주소로 바꾼다. (옛 주소 admin@chartmate.app 은 아래 뱃지에서만 유지)
create or replace function public.is_operator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (
    auth.role() = 'service_role'
    or lower(coalesce(auth.jwt() -> 'user_metadata' ->> 'username', '')) = 'the_d0rian'
    or lower(coalesce(auth.jwt() -> 'user_metadata' ->> 'preferred_username', '')) = 'the_d0rian'
    or lower(coalesce(auth.jwt() -> 'user_metadata' ->> 'user_name', '')) = 'the_d0rian'
    or lower(coalesce(auth.jwt() ->> 'email', '')) = 'hwangjunseong970@gmail.com'
    or exists (
      select 1 from public.app_admins a
       where a.discord_id = public.current_discord_id()
    )
  )
$$;

-- 2) 공개 프로필 뷰의 운영자 뱃지 ---------------------------------------
-- 조회자마다 값이 달라지면 안 되므로 is_operator() 대신 이메일을 직접 본다.
create or replace view public.public_profiles
  with (security_invoker = false) as
  select
    id,
    nickname,
    avatar_url,
    (lower(email) in ('hwangjunseong970@gmail.com', 'admin@chartmate.app')) as is_admin,
    created_at
  from public.profiles;
grant select on public.public_profiles to anon, authenticated;

-- 3) 회원 행 삭제 정책 ---------------------------------------------------
drop policy if exists "profiles_delete_admin" on public.profiles;
create policy "profiles_delete_admin"
  on public.profiles for delete
  to authenticated
  using (public.is_operator());

-- 4) 푸시 구독 조회 정책 (운영자는 전체 조회) ----------------------------
drop policy if exists "push_subscriptions_own" on public.push_subscriptions;
create policy "push_subscriptions_own"
  on public.push_subscriptions for all
  to authenticated
  using (user_id = auth.uid() or public.is_operator())
  with check (user_id = auth.uid());

-- 5) 운영자가 예전에 올린 글에 뱃지 소급 적용 ---------------------------
update public.feed_items
set author_is_admin = true
where author_is_admin = false
  and author in (
    select nickname from public.profiles
    where lower(email) in ('hwangjunseong970@gmail.com', 'admin@chartmate.app')
  );

-- 확인용: 운영자로 잡히는 프로필 (기대: Dorian · 도리안 두 행)
select nickname, email, (lower(email) in ('hwangjunseong970@gmail.com', 'admin@chartmate.app')) as is_admin
  from public.profiles
 order by created_at;
