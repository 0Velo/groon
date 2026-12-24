-- =====================================================================
-- Groon v0.19.2 — 관리자 전용 공지(Announcements) 기능
--
-- Supabase 대시보드 → SQL Editor 또는 Management API 로 한 번 실행한다
-- (여러 번 실행해도 안전 · 멱등).
--
--  · public.announcements — 제목·본문·링크·버튼 문구·상단 고정(pinned)·
--    피드 배너 노출(show_banner)·활성(active)
--  · RLS — 누구나 active = true 행만 SELECT(관리자는 전체) ·
--    INSERT/UPDATE/DELETE 는 운영자(public.is_operator())만
--  · 링크는 https:// 또는 / 로 시작하는 안전한 주소만 허용(서버 CHECK)
--  · 초기 시드 1건 — 알파엑스(AX) 공식 가입 안내(코드 A97KvA · 중복 방지)
--  · Realtime publication 등록 — 운영자 변경이 모든 접속에 즉시 반영
-- =====================================================================

create extension if not exists pgcrypto;

-- 1) 테이블 ------------------------------------------------------------
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  link_url text,
  link_label text,
  pinned boolean not null default false,
  show_banner boolean not null default true,
  active boolean not null default true,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint announcements_title_check
    check (char_length(btrim(title)) between 1 and 120),
  constraint announcements_body_check
    check (char_length(btrim(body)) between 1 and 2000),
  constraint announcements_link_url_check
    check (
      link_url is null
      or link_url = ''
      or link_url ~ '^https://[^[:space:]]+$'
      or link_url ~ '^/([^/[:space:]][^[:space:]]*)?$'
    ),
  constraint announcements_link_label_check
    check (link_label is null or char_length(btrim(link_label)) <= 40)
);

comment on table public.announcements is
  'v0.19.2 — Groon 공지. RLS: active=true 공개 SELECT · 운영자(is_operator())만 쓰기.';

create index if not exists announcements_feed_idx
  on public.announcements (active, show_banner, pinned desc, created_at desc);

-- 2) updated_at 자동 갱신 -------------------------------------------------
create or replace function public.announcements_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists announcements_touch_updated_at on public.announcements;
create trigger announcements_touch_updated_at
  before update on public.announcements
  for each row
  execute function public.announcements_touch_updated_at();

-- 3) RLS · 권한 ----------------------------------------------------------
alter table public.announcements enable row level security;

drop policy if exists "announcements_select_public" on public.announcements;
create policy "announcements_select_public"
  on public.announcements
  for select
  to anon, authenticated
  using (active = true or public.is_operator());

drop policy if exists "announcements_admin_insert" on public.announcements;
create policy "announcements_admin_insert"
  on public.announcements
  for insert
  to authenticated
  with check (public.is_operator());

drop policy if exists "announcements_admin_update" on public.announcements;
create policy "announcements_admin_update"
  on public.announcements
  for update
  to authenticated
  using (public.is_operator())
  with check (public.is_operator());

drop policy if exists "announcements_admin_delete" on public.announcements;
create policy "announcements_admin_delete"
  on public.announcements
  for delete
  to authenticated
  using (public.is_operator());

revoke all on table public.announcements from public, anon, authenticated;
grant select on table public.announcements to anon, authenticated;
grant insert, update, delete on table public.announcements to authenticated;
grant all on table public.announcements to service_role;

-- 4) Realtime publication -------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table public.announcements;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;

-- 5) 초기 시드 — 알파엑스(AX) 공식 가입 안내 (중복 방지) -------------------
insert into public.announcements (
  title, body, link_url, link_label, pinned, show_banner, active, created_by
)
select
  '알파엑스(AX) 공식 가입 안내',
  '그룬 공식 코드 A97KvA로 가입하고 입금·첫 거래 완료하시면 진행 중인 이벤트와 인증 혜택을 바로 받으실 수 있어요. 앱스토어에서 바로 설치 가능합니다.',
  'https://www.alphax.com/partner/A97KvA',
  '알파엑스 가입하기',
  true,
  true,
  true,
  'operator'
where not exists (
  select 1
    from public.announcements a
   where a.title = '알파엑스(AX) 공식 가입 안내'
     and a.link_url = 'https://www.alphax.com/partner/A97KvA'
);
