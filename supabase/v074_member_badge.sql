-- =====================================================================
-- Pickt v0.7.4 — 가입회원 인증 배지 · 미가입 기본 배지
--
-- 실행 위치: Supabase 대시보드 > SQL Editor (한 번 붙여 넣고 Run)
-- 여러 번 돌려도 안전하다. schema.sql 을 다시 돌려도 같은 결과가 된다.
--
-- 대상 프로젝트: egvgrjrfirkoegvscohw (Pickt / 차트메이트)
--
-- 바뀌는 것
--   public.public_profiles 뷰에 boolean 컬럼 `is_member` 추가.
--   디스코드 `가입회원`(VIP) 역할은 비트백 봇(chartmate_sync.py)이 5분마다
--   public.point_wallets.is_member 로 동기화하고 있다. 앱은 auth.users 의
--   디스코드 ID(provider_id / sub)로 그 원장을 이어 붙여 읽기만 한다.
--
--   · 이메일·user_metadata·디스코드 ID 자체는 노출하지 않는다 (boolean 하나만).
--   · 뷰는 security_invoker = false 라서 auth.users 를 뷰 소유자 권한으로 읽는다.
--   · 원장에 없는 계정(가입 안 한 닉네임)은 coalesce 로 false = 미가입(기본 배지).
-- =====================================================================

create or replace view public.public_profiles
  with (security_invoker = false) as
  select
    p.id,
    p.nickname,
    p.avatar_url,
    (lower(p.email) = 'hwangjunseong970@gmail.com') as is_admin,
    -- 새 컬럼은 반드시 끝에: 이미 있는 뷰의 중간에 끼우면 42P16(컬럼 이름 변경)으로 거부된다.
    p.created_at,
    coalesce(pw.is_member, false) as is_member
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join public.point_wallets pw
    on pw.discord_id = coalesce(
         nullif(u.raw_user_meta_data ->> 'provider_id', ''),
         nullif(u.raw_user_meta_data ->> 'sub', '')
       );

grant select on public.public_profiles to anon, authenticated;

-- 확인용: 앱 계정별 배지 상태 (기대: Dorian = 운영자, 나머지는 가입회원 여부대로)
select nickname,
       is_admin,
       is_member,
       case when is_admin then '운영자' when is_member then '인증' else '기본' end as badge
  from public.public_profiles
 order by created_at;
