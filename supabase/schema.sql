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
  image_url text check (image_url is null or char_length(image_url) <= 500),
  author_is_admin boolean not null default false,
  reply_to uuid references public.feed_items (id) on delete set null,
  status text not null default 'open' check (status in ('open', 'closed')),
  close_price numeric check (close_price is null or close_price > 0),
  close_reason text check (close_reason in ('manual', 'tp', 'sl')),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint feed_items_kind_fields check (
    (kind = 'chat' and ((text is not null and char_length(btrim(text)) > 0) or (image_url is not null and char_length(btrim(image_url)) > 0)))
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
  with check (
    auth.jwt() -> 'user_metadata' ->> 'nickname' = author
    -- ADMIN badge cannot be spoofed: snapshot must match the admin email.
    and author_is_admin = (lower(auth.jwt() ->> 'email') = 'admin@chartmate.app')
  );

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

-- =====================================================================
-- 채팅 이미지 업로드 (Supabase Storage)
-- ★ 이 섹션을 포함해 schema.sql을 다시 실행해야 이미지 업로드가 켜진다.
-- 버킷 chat-images: 공개 읽기, 업로드는 로그인 유저 본인 폴더
-- (<auth.uid()>/<파일>)만, 삭제는 어드민만.
-- =====================================================================

-- 기존 테이블 마이그레이션 (신규 설치는 위 create table에 이미 포함)
alter table public.feed_items add column if not exists image_url text
  check (image_url is null or char_length(image_url) <= 500);

-- 사진만 있는 채팅도 허용하도록 제약 교체
alter table public.feed_items drop constraint if exists feed_items_kind_fields;
alter table public.feed_items add constraint feed_items_kind_fields check (
  (
    kind = 'chat'
    and (
      (text is not null and char_length(btrim(text)) > 0)
      or (image_url is not null and char_length(btrim(image_url)) > 0)
    )
  )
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
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-images',
  'chat-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "chat_images_select_public" on storage.objects;
create policy "chat_images_select_public"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'chat-images');

drop policy if exists "chat_images_insert_own" on storage.objects;
create policy "chat_images_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'chat-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "chat_images_delete_admin" on storage.objects;
create policy "chat_images_delete_admin"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'chat-images'
    and lower(auth.jwt() ->> 'email') = 'admin@chartmate.app'
  );

-- =====================================================================
-- 프로필 사진 공개 (비로그인 유저도 다른 유저 사진이 보이게)
-- profiles 본체는 이메일 포함이라 본인/어드민만 조회. 공개용으로는
-- 닉네임+사진만 담은 뷰를 anon에게 연다 (이메일 노출 없음).
-- =====================================================================
alter table public.profiles add column if not exists avatar_url text
  check (avatar_url is null or char_length(avatar_url) <= 500);
alter table public.feed_items add column if not exists author_avatar text
  check (author_avatar is null or char_length(author_avatar) <= 500);

create or replace view public.public_profiles
  with (security_invoker = false) as
  select
    id,
    nickname,
    avatar_url,
    (lower(email) = 'admin@chartmate.app') as is_admin,
    created_at
  from public.profiles;
grant select on public.public_profiles to anon, authenticated;

-- 아바타 파일: chat-images/avatars/<uid>.jpg — 본인 파일만 쓰기/수정
drop policy if exists "chat_images_insert_avatar" on storage.objects;
create policy "chat_images_insert_avatar"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'chat-images'
    and name = 'avatars/' || auth.uid()::text || '.jpg'
  );
drop policy if exists "chat_images_update_avatar" on storage.objects;
create policy "chat_images_update_avatar"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'chat-images' and name = 'avatars/' || auth.uid()::text || '.jpg')
  with check (bucket_id = 'chat-images' and name = 'avatars/' || auth.uid()::text || '.jpg');

-- =====================================================================
-- Web Push 구독 (앱 닫힌 상태 알림)
-- 클라이언트는 VITE_VAPID_PUBLIC_KEY가 있을 때만 구독을 저장한다.
-- 실제 발송은 supabase/functions/send-push Edge Function +
-- VAPID_PRIVATE_KEY 시크릿 배포가 필요하다.
-- =====================================================================
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
drop policy if exists "push_subscriptions_own" on public.push_subscriptions;
create policy "push_subscriptions_own"
  on public.push_subscriptions for all
  to authenticated
  using (user_id = auth.uid() or lower(auth.jwt() ->> 'email') = 'admin@chartmate.app')
  with check (user_id = auth.uid());

-- =====================================================================
-- 어드민 배지 + 닉네임/이메일 중복 불가
-- ★ 이 섹션을 포함해 schema.sql을 다시 실행해야 배지/중복 차단이 켜진다.
-- 주의: 기존 profiles에 대소문자만 다른 중복 닉네임이 있으면 유니크
-- 인덱스 생성이 실패한다. 먼저 아래 쿼리로 중복을 찾아 정리할 것:
--   select lower(nickname), count(*) from public.profiles
--   group by 1 having count(*) > 1;
-- (중복 행의 nickname을 바꾸거나 행을 지운 뒤 다시 실행)
-- =====================================================================
alter table public.feed_items add column if not exists author_is_admin boolean not null default false;

-- 기존 어드민 글에 배지 소급 적용
update public.feed_items
set author_is_admin = true
where author_is_admin = false
  and author in (
    select nickname from public.profiles
    where lower(email) = 'admin@chartmate.app'
  );

-- 닉네임 중복 불가 (대소문자 무시). 최종 가드는 이 인덱스다.
create unique index if not exists profiles_nickname_lower_unique
  on public.profiles (lower(nickname));
-- 이메일도 profiles 기준 중복 불가 (Auth 자체도 유니크).
create unique index if not exists profiles_email_lower_unique
  on public.profiles (lower(email));

-- =====================================================================
-- 내 타점 관리: 익절/손절 수정 + 포지션 종료 + 종료 공지 답장
-- ★ 이 섹션을 포함해 schema.sql을 다시 실행해야 켜진다.
-- UPDATE는 본인 타점만 (author = 계정 닉네임). 진입가/방향/코인 등
-- 핵심 필드는 트리거로 변경을 막고, tp/sl/status/close_*만 바꿀 수 있다.
-- =====================================================================
alter table public.feed_items add column if not exists reply_to uuid
  references public.feed_items (id) on delete set null;
alter table public.feed_items add column if not exists status text not null default 'open'
  check (status in ('open', 'closed'));
alter table public.feed_items add column if not exists close_price numeric
  check (close_price is null or close_price > 0);
alter table public.feed_items add column if not exists close_reason text
  check (close_reason in ('manual', 'tp', 'sl'));
alter table public.feed_items add column if not exists closed_at timestamptz;

drop policy if exists "feed_items_update_own_signal" on public.feed_items;
create policy "feed_items_update_own_signal"
  on public.feed_items for update
  to authenticated
  using (
    kind = 'signal'
    and auth.jwt() -> 'user_metadata' ->> 'nickname' = author
  )
  with check (
    kind = 'signal'
    and auth.jwt() -> 'user_metadata' ->> 'nickname' = author
    and author_is_admin = (lower(auth.jwt() ->> 'email') = 'admin@chartmate.app')
  );

create or replace function public.feed_items_guard_update()
returns trigger
language plpgsql
as $$
begin
  if new.id <> old.id
     or new.kind <> old.kind
     or new.author <> old.author
     or new.author_is_admin <> old.author_is_admin
     or new.inst_id is distinct from old.inst_id
     or new.side is distinct from old.side
     or new.entry is distinct from old.entry
     or new.leverage is distinct from old.leverage
     or new.created_at <> old.created_at then
    raise exception 'feed_items core fields are immutable';
  end if;
  return new;
end;
$$;

drop trigger if exists feed_items_guard_update on public.feed_items;
create trigger feed_items_guard_update
  before update on public.feed_items
  for each row execute function public.feed_items_guard_update();

-- =====================================================================
-- 좋아요 + 댓글 (v0.4.0)
-- ★ 배포 전에 이 섹션을 포함해 schema.sql을 먼저 실행할 것.
-- 좋아요: 누구나 조회, 본인 것만 추가/삭제. 댓글: 누구나 조회,
-- 로그인 유저만 작성(닉네임 일치), 삭제는 본인 또는 어드민.
-- =====================================================================
create table if not exists public.feed_likes (
  item_id uuid not null references public.feed_items (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (item_id, user_id)
);
alter table public.feed_likes enable row level security;
alter table public.feed_likes replica identity full;
drop policy if exists "feed_likes_select_public" on public.feed_likes;
create policy "feed_likes_select_public"
  on public.feed_likes for select
  to anon, authenticated
  using (true);
drop policy if exists "feed_likes_insert_own" on public.feed_likes;
create policy "feed_likes_insert_own"
  on public.feed_likes for insert
  to authenticated
  with check (user_id = auth.uid());
drop policy if exists "feed_likes_delete_own" on public.feed_likes;
create policy "feed_likes_delete_own"
  on public.feed_likes for delete
  to authenticated
  using (user_id = auth.uid());

create table if not exists public.feed_comments (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.feed_items (id) on delete cascade,
  author text not null check (char_length(btrim(author)) between 1 and 12),
  author_avatar text check (author_avatar is null or char_length(author_avatar) <= 500),
  author_is_admin boolean not null default false,
  text text not null check (char_length(btrim(text)) between 1 and 280),
  created_at timestamptz not null default now()
);
create index if not exists feed_comments_item_idx
  on public.feed_comments (item_id, created_at);
alter table public.feed_comments enable row level security;
alter table public.feed_comments replica identity full;
drop policy if exists "feed_comments_select_public" on public.feed_comments;
create policy "feed_comments_select_public"
  on public.feed_comments for select
  to anon, authenticated
  using (true);
drop policy if exists "feed_comments_insert_authenticated" on public.feed_comments;
create policy "feed_comments_insert_authenticated"
  on public.feed_comments for insert
  to authenticated
  with check (
    auth.jwt() -> 'user_metadata' ->> 'nickname' = author
    and author_is_admin = (lower(auth.jwt() ->> 'email') = 'admin@chartmate.app')
  );
drop policy if exists "feed_comments_delete_own_or_admin" on public.feed_comments;
create policy "feed_comments_delete_own_or_admin"
  on public.feed_comments for delete
  to authenticated
  using (
    auth.jwt() -> 'user_metadata' ->> 'nickname' = author
    or lower(auth.jwt() ->> 'email') = 'admin@chartmate.app'
  );

do $$
begin
  alter publication supabase_realtime add table public.feed_likes;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.feed_comments;
exception when duplicate_object then null;
end $$;

-- =====================================================================
-- 팔로우 (v0.5.0)
-- ★ 이 섹션을 포함해 schema.sql을 다시 실행해야 서버 팔로우가 켜진다.
-- 그 전까지 앱은 localStorage('chartmate.follows') 폴백으로 동작한다.
-- follower_name = 팔로우를 누른 사람, following_name = 팔로우 대상.
-- 조회는 누구나(공개 소셜 그래프), 쓰기는 인증 유저가 자기 닉네임으로만.
-- =====================================================================
create table if not exists public.follows (
  follower_name text not null check (char_length(btrim(follower_name)) between 1 and 16),
  following_name text not null check (char_length(btrim(following_name)) between 1 and 16),
  created_at timestamptz not null default now(),
  primary key (follower_name, following_name),
  constraint follows_no_self check (btrim(follower_name) <> btrim(following_name))
);

create index if not exists follows_following_idx
  on public.follows (following_name);

alter table public.follows enable row level security;
alter table public.follows replica identity full;

drop policy if exists "follows_select_public" on public.follows;
create policy "follows_select_public"
  on public.follows for select
  to anon, authenticated
  using (true);

drop policy if exists "follows_insert_own" on public.follows;
create policy "follows_insert_own"
  on public.follows for insert
  to authenticated
  with check (auth.jwt() -> 'user_metadata' ->> 'nickname' = follower_name);

drop policy if exists "follows_delete_own" on public.follows;
create policy "follows_delete_own"
  on public.follows for delete
  to authenticated
  using (auth.jwt() -> 'user_metadata' ->> 'nickname' = follower_name);

do $$
begin
  alter publication supabase_realtime add table public.follows;
exception
  when duplicate_object then null;
end $$;

-- =====================================================================
-- 답장(인용) + 한줄 소개 (v0.5.0)
-- reply_to 는 기존 "포지션 종료 공지"용 신호 참조이고, reply_to_id 는
-- 일반 답장이 인용한 원글이다. reply_to_author/text 는 원글이 지워져도
-- 인용 줄이 남도록 스냅샷으로 저장한다.
-- =====================================================================
alter table public.feed_items add column if not exists reply_to_id uuid
  references public.feed_items (id) on delete set null;
alter table public.feed_items add column if not exists reply_to_author text
  check (reply_to_author is null or char_length(reply_to_author) <= 16);
alter table public.feed_items add column if not exists reply_to_text text
  check (reply_to_text is null or char_length(reply_to_text) <= 120);

alter table public.profiles add column if not exists bio text
  check (bio is null or char_length(bio) <= 40);
