-- ChartMate feed_items: 서버 계정 + 공유 피드
-- 노인증 가입: 이메일·전화번호 인증 없이 가입 즉시 로그인.
-- ★ 필수 대시보드 설정: Authentication > Sign In / Providers > Email >
--   "Confirm email" 끄기. 켜져 있으면 가입 즉시 세션이 안 나온다.
-- 읽기는 누구나, 쓰기는 로그인한 계정만 (author = 계정 닉네임).
-- 이 파일을 Supabase SQL Editor에서 실행/재실행할 것.
create extension if not exists pgcrypto;

create table if not exists public.feed_items (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('chat', 'signal')),
  author text not null check (char_length(btrim(author)) between 1 and 12),
  text text check (text is null or char_length(text) <= 280),
  inst_id text check (inst_id is null or char_length(inst_id) <= 40),
  side text check (side in ('long', 'short')),
  entry numeric check (entry is null or entry > 0),
  tp numeric check (tp is null or tp > 0),
  sl numeric check (sl is null or sl > 0),
  leverage integer check (leverage is null or leverage between 1 and 100),
  note text check (note is null or char_length(note) <= 60),
  created_at timestamptz not null default now(),
  constraint feed_items_kind_fields check (
    (kind = 'chat' and text is not null and char_length(btrim(text)) > 0)
    or
    (
      kind = 'signal'
      and inst_id is not null
      and side is not null
      and entry is not null
      and tp is not null
      and sl is not null
      and leverage is not null
      and note is not null
    )
  )
);

create index if not exists feed_items_created_at_idx
  on public.feed_items (created_at desc);

alter table public.feed_items enable row level security;

drop policy if exists "feed_items_select_public" on public.feed_items;
create policy "feed_items_select_public"
  on public.feed_items for select
  to anon, authenticated
  using (true);

-- 게스트는 읽기 전용. 남의 닉네임으로는 못 올린다.
drop policy if exists "feed_items_insert_public" on public.feed_items;
drop policy if exists "feed_items_insert_authenticated" on public.feed_items;
create policy "feed_items_insert_authenticated"
  on public.feed_items for insert
  to authenticated
  with check (auth.jwt() -> 'user_metadata' ->> 'nickname' = author);

-- UPDATE/DELETE 정책 없음 = 차단.

do $$
begin
  alter publication supabase_realtime add table public.feed_items;
exception
  when duplicate_object then null;
end $$;

-- =====================================================================
-- 어드민 계정 (미리 지정된 계정 1개)
-- 비밀번호는 코드/저장소에 절대 넣지 않는다 (공개 저장소). 어드민은
-- 이메일로만 지정한다: 아래 admin@chartmate.app 으로 가장 먼저
-- 가입한 사람이 어드민이 된다. 링크를 공유하기 전에 먼저 가입해서
-- 차지할 것. 다른 이메일을 쓰려면 .env의 VITE_ADMIN_EMAIL과 아래
-- SQL의 이메일을 똑같이 바꿀 것 (둘이 일치해야 한다).
-- 가입 방법: 1) Confirm email 끄기 2) 이 SQL 실행 3) 앱에서
-- admin@chartmate.app + 본인 비밀번호(8자+) + 닉네임 Dorian으로 가입
-- (또는 대시보드 Authentication > Add user로 생성).
-- 어드민 권한: 가입 회원 전체 목록(profiles) 조회, 피드 글 삭제.
-- =====================================================================

-- DELETE realtime 이벤트에 id가 실리도록
alter table public.feed_items replica identity full;

-- 어드민만 피드 글 삭제 가능. UPDATE는 여전히 정책 없음 = 차단.
drop policy if exists "feed_items_delete_admin" on public.feed_items;
create policy "feed_items_delete_admin"
  on public.feed_items for delete
  to authenticated
  using (lower(auth.jwt() ->> 'email') = 'admin@chartmate.app');

-- 가입 회원 목록 (어드민 패널용). 본인 행은 본인이 쓰고,
-- 조회는 어드민만 — 회원 이메일이 일반 유저에게 노출되지 않는다.
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  nickname text not null check (char_length(btrim(nickname)) between 1 and 12),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);

alter table public.profiles enable row level security;

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (id = auth.uid());

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- 본인 행 조회 + 어드민 전체 조회
drop policy if exists "profiles_select_admin" on public.profiles;
create policy "profiles_select_admin"
  on public.profiles for select
  to authenticated
  using (id = auth.uid() or lower(auth.jwt() ->> 'email') = 'admin@chartmate.app');

drop policy if exists "profiles_delete_admin" on public.profiles;
create policy "profiles_delete_admin"
  on public.profiles for delete
  to authenticated
  using (lower(auth.jwt() ->> 'email') = 'admin@chartmate.app');
