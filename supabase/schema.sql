-- ChartMate feed_items: 서버 계정 + 공유 피드
-- 노인증 가입: 이메일·전화번호 인증 없이 가입 즉시 로그인.
-- ★ 필수 대시보드 설정: Authentication > Sign In / Providers > Email >
--   "Confirm email" 끄기. 켜져 있으면 가입 즉시 세션이 안 나온다.
-- 읽기는 누구나, 쓰기는 로그인한 계정만 (author = 계정 닉네임).
-- 이 파일을 Supabase SQL Editor에서 실행/재실행할 것.
create extension if not exists pgcrypto;

-- =====================================================================
-- 운영자 판정 — 어드민 권한의 단일 기준 (public.is_operator())
-- 피드·프로필·댓글·이미지 RLS 가 모두 이 함수를 보므로, 그 정책들보다
-- 먼저 파일 맨 앞에서 만든다(새 DB에서 위에서부터 실행해도 순서가 맞도록).
-- 허용: service_role(봇·서버) · 디스코드 username the_d0rian · 어드민 이메일 ·
--       app_admins 에 등록된 디스코드 ID(표시 이름 변경으로는 못 뚫는다).
-- =====================================================================

-- v0.12.2 보안 패치(C1) — 디스코드 ID 는 auth.identities(provider='discord')에서만 읽는다.
-- (클라이언트가 수정할 수 있는 user_metadata 는 절대 신뢰하지 않는다.)
create or replace function public.current_discord_id()
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select nullif((
    select coalesce(
      nullif(btrim(i.identity_data ->> 'provider_id'), ''),
      nullif(btrim(i.identity_data ->> 'sub'), ''),
      nullif(btrim(i.identity_data ->> 'id'), '')
    )
      from auth.identities i
     where i.user_id = auth.uid()
       and lower(i.provider) = 'discord'
     order by i.created_at nulls last
     limit 1
  ), '');
$$;

-- v0.12.2 — 피드·댓글·팔로우 작성자 판정의 단일 진실: profiles.nickname (auth.uid() 본인 행).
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

-- 운영자 허용목록 (디스코드 ID)
create table if not exists public.app_admins (
  discord_id text primary key,
  note text,
  created_at timestamptz not null default now()
);
alter table public.app_admins enable row level security;
drop policy if exists "app_admins_select_self" on public.app_admins;
create policy "app_admins_select_self"
  on public.app_admins for select
  to authenticated
  using (discord_id = public.current_discord_id());

create or replace function public.is_operator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (
    auth.role() = 'service_role'
    or exists (
      select 1 from public.app_admins a
       where a.discord_id = public.current_discord_id()
         and public.current_discord_id() is not null
    )
    or exists (
      select 1 from auth.users u
       where u.id = auth.uid()
         and lower(coalesce(u.email, '')) = 'hwangjunseong970@gmail.com'
         and u.email_confirmed_at is not null
    )
  )
$$;

-- 준성 님(디스코드 Dorian) 계정을 운영자로 등록 — 예측 마켓 생성·정산 권한
insert into public.app_admins (discord_id, note) values
  ('1185166784005947432', 'Dorian (운영자)')
on conflict (discord_id) do nothing;

create table if not exists public.feed_items (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('chat', 'signal', 'poll')),
  author text not null check (char_length(btrim(author)) between 1 and 32),
  text text check (text is null or char_length(text) <= 280),
  inst_id text check (inst_id is null or char_length(inst_id) <= 40),
  side text check (side in ('long', 'short')),
  entry numeric check (entry is null or entry > 0),
  tp numeric check (tp is null or tp > 0),
  sl numeric check (sl is null or sl > 0),
  leverage integer check (leverage is null or leverage between 1 and 100),
  note text check (note is null or char_length(note) <= 60),
  image_url text check (image_url is null or char_length(image_url) <= 500),
  poll_question text check (poll_question is null or char_length(btrim(poll_question)) between 1 and 120),
  poll_options jsonb check (poll_options is null or jsonb_typeof(poll_options) = 'array'),
  poll_ends_at timestamptz,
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
    or
    (
      kind = 'poll'
      and poll_question is not null
      and poll_options is not null
      and jsonb_typeof(poll_options) = 'array'
      and jsonb_array_length(poll_options) between 2 and 4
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
    btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    -- 운영자 표식(배지)은 운영자만 달 수 있다. 일반 회원은 false 로만 쓴다.
    and (author_is_admin = false or public.is_operator())
  );

-- UPDATE/DELETE 정책 없음 = 차단.

do $$
begin
  alter publication supabase_realtime add table public.feed_items;
exception
  when duplicate_object then null;
end $$;

-- =====================================================================
-- 어드민 계정
-- 비밀번호는 코드/저장소에 절대 넣지 않는다 (공개 저장소).
-- 어드민 판정은 public.is_operator() 하나만 본다(파일 맨 앞 섹션):
-- 디스코드로 로그인한 Dorian·app_admins 허용목록·service_role 은 그대로
-- 운영자이고, 아래 hwangjunseong970@gmail.com 이메일 계정은 둘째 수단(백업)이다.
-- 이메일 도메인을 바꾸려면 .env의 VITE_ADMIN_EMAIL과 is_operator() 안의
-- 이메일을 똑같이 바꿀 것. (Discord 로그인만 쓸 때는 손대지 않아도 된다.)
-- 어드민 권한: 가입 회원 전체 목록(profiles) 조회, 피드·댓글·이미지 삭제.
-- =====================================================================

-- DELETE realtime 이벤트에 id가 실리도록
alter table public.feed_items replica identity full;

-- 어드민(운영자)만 피드 글 삭제 가능. UPDATE는 여전히 정책 없음 = 차단.
drop policy if exists "feed_items_delete_admin" on public.feed_items;
create policy "feed_items_delete_admin"
  on public.feed_items for delete
  to authenticated
  using (public.is_operator());

-- 가입 회원 목록 (어드민 패널용). 본인 행은 본인이 쓰고,
-- 조회는 어드민만 — 회원 이메일이 일반 유저에게 노출되지 않는다.
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  nickname text not null check (char_length(btrim(nickname)) between 1 and 32),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  last_client_mode text check (last_client_mode is null or last_client_mode in ('pwa', 'web')),
  last_client_seen_at timestamptz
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

-- 본인 행 조회 + 운영자 전체 조회
drop policy if exists "profiles_select_admin" on public.profiles;
create policy "profiles_select_admin"
  on public.profiles for select
  to authenticated
  using (id = auth.uid() or public.is_operator());

drop policy if exists "profiles_delete_admin" on public.profiles;
create policy "profiles_delete_admin"
  on public.profiles for delete
  to authenticated
  using (public.is_operator());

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
    and public.is_operator()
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

-- 주의: 이미 만들어진 뷰에 컬럼을 '끼워 넣으면' Postgres 가 42P16 으로 거부한다
-- (기존 created_at 자리를 is_member 로 이름 바꾸는 것으로 보기 때문). 새 컬럼은
-- 항상 select 목록 끝에 붙인다.
create or replace view public.public_profiles
  with (security_invoker = false) as
  select
    p.id,
    p.nickname,
    p.avatar_url,
    -- 뱃지는 운영자 계정(hwangjunseong970@gmail.com)에만 붙인다.
    -- (조회자마다 값이 달라지면 안 되므로 is_operator() 대신 이메일을 직접 본다.)
    (lower(p.email) = 'hwangjunseong970@gmail.com') as is_admin,
    -- 가입회원 뱃지(v0.7.4): 디스코드 로그인 계정의 디스코드 ID로 포인트 원장
    -- (point_wallets.is_member = 디스코드 `가입회원`/VIP 역할)을 이어 붙인다.
    -- 이메일·메타데이터는 절대 노출하지 않고 boolean 하나만 내보낸다.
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
  using (user_id = auth.uid() or public.is_operator())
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
    where lower(email) = 'hwangjunseong970@gmail.com'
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
-- UPDATE는 본인 타점만 (author = 계정 닉네임). 방향/코인/작성자는 트리거로 변경을 막고,
-- tp/sl/status/close_* 와 더불어 열린 포지션의 entry·leverage(추가매수·레버리지 변경)만
-- 바꿀 수 있다.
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
    and btrim(coalesce(public.current_nickname(), '')) = btrim(author)
  )
  with check (
    kind = 'signal'
    and btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    and (author_is_admin = false or public.is_operator())
  );

-- 핵심 필드는 계속 불변. 다만 **열린 포지션**이면 소유자가 진입가(추가매수·평단
-- 재계산)와 레버리지(변경)를 고칠 수 있다 — v0.7.3. RLS(feed_items_update_own_signal)
-- 가 본인 타점만 UPDATE 하게 막고, 이 트리거는 그 위에서 값의 범위와 시점을 지킨다.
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
     or new.created_at <> old.created_at then
    raise exception 'feed_items core fields are immutable';
  end if;

  if new.entry is distinct from old.entry or new.leverage is distinct from old.leverage then
    -- 종료된 타점의 진입가·레버리지는 성적 기록이라 손대지 않는다.
    if coalesce(old.status, 'open') <> 'open' or coalesce(new.status, 'open') <> 'open' then
      raise exception 'feed_items entry/leverage are locked after close';
    end if;
    if new.entry is null or not (new.entry > 0) then
      raise exception 'feed_items entry must be > 0';
    end if;
    if new.leverage is null or new.leverage < 1 or new.leverage > 100 then
      raise exception 'feed_items leverage must be between 1 and 100';
    end if;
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
  author text not null check (char_length(btrim(author)) between 1 and 32),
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
    btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    and (author_is_admin = false or public.is_operator())
  );
drop policy if exists "feed_comments_delete_own_or_admin" on public.feed_comments;
create policy "feed_comments_delete_own_or_admin"
  on public.feed_comments for delete
  to authenticated
  using (
    btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    or public.is_operator()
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
  follower_name text not null check (char_length(btrim(follower_name)) between 1 and 32),
  following_name text not null check (char_length(btrim(following_name)) between 1 and 32),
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
  with check (btrim(coalesce(public.current_nickname(), '')) = btrim(follower_name));

drop policy if exists "follows_delete_own" on public.follows;
create policy "follows_delete_own"
  on public.follows for delete
  to authenticated
  using (btrim(coalesce(public.current_nickname(), '')) = btrim(follower_name));

do $$
begin
  alter publication supabase_realtime add table public.follows;
exception
  when duplicate_object then null;
end $$;

-- =====================================================================
-- 앱 내 투표 (v0.8.0)
-- ★ 이 섹션을 포함해 schema.sql을 다시 실행해야 투표 기능이 켜진다.
-- feed_items.kind 에 'poll' 을 더하고, 표는 poll_votes 테이블에 1인 1표로
-- 쌓는다(같은 (poll_id, user_id) 는 unique — 다시 누르면 UPDATE 로 바꾼다).
-- =====================================================================

-- 기존 DB 마이그레이션: kind 체크에 'poll' 추가 + poll 컬럼 3종
alter table public.feed_items drop constraint if exists feed_items_kind_check;
alter table public.feed_items drop constraint if exists feed_items_kind_check_new;
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'feed_items_kind_check' and conrelid = 'public.feed_items'::regclass
  ) then
    execute 'alter table public.feed_items drop constraint feed_items_kind_check';
    execute 'alter table public.feed_items add constraint feed_items_kind_check check (kind in (''chat'', ''signal'', ''poll''))';
  end if;
end $$;

alter table public.feed_items add column if not exists poll_question text
  check (poll_question is null or char_length(btrim(poll_question)) between 1 and 120);
alter table public.feed_items add column if not exists poll_options jsonb
  check (poll_options is null or jsonb_typeof(poll_options) = 'array');
alter table public.feed_items add column if not exists poll_ends_at timestamptz;

-- kind_fields 제약 교체: poll 은 질문 + 선택지 2~4개를 요구한다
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
  or
  (
    kind = 'poll'
    and poll_question is not null
    and poll_options is not null
    and jsonb_typeof(poll_options) = 'array'
    and jsonb_array_length(poll_options) between 2 and 4
  )
);

-- poll 행 검증: 선택지 원소는 1~30자 문자열 2~4개, 마감은 미래여야 한다
create or replace function public.feed_items_guard_poll()
returns trigger
language plpgsql
as $$
declare
  element jsonb;
begin
  if new.kind = 'poll' then
    if new.poll_options is null or jsonb_typeof(new.poll_options) <> 'array'
       or jsonb_array_length(new.poll_options) not between 2 and 4 then
      raise exception 'feed_items poll needs 2-4 options';
    end if;
    for element in select * from jsonb_array_elements(new.poll_options) loop
      if jsonb_typeof(element) <> 'string'
         or char_length(btrim(element #>> '{}')) not between 1 and 30 then
        raise exception 'feed_items poll options must be 1-30 char strings';
      end if;
    end loop;
    if new.poll_ends_at is not null and new.poll_ends_at <= now() then
      raise exception 'feed_items poll_ends_at must be in the future';
    end if;
  else
    if new.poll_question is not null or new.poll_options is not null or new.poll_ends_at is not null then
      raise exception 'poll fields are only for kind poll';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists feed_items_guard_poll on public.feed_items;
create trigger feed_items_guard_poll
  before insert on public.feed_items
  for each row execute function public.feed_items_guard_poll();

-- 표: 1인 1표, 다시 누르면 upsert 로 바꾼다. 조회는 누구나(득표율 계산),
-- 쓰기는 로그인 유저 본인 행만. 마감·선택지 범위는 아래 트리거가 지킨다.
create table if not exists public.poll_votes (
  poll_id uuid not null references public.feed_items (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  option_index integer not null check (option_index >= 0 and option_index <= 3),
  created_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);

alter table public.poll_votes enable row level security;
alter table public.poll_votes replica identity full;

drop policy if exists "poll_votes_select_public" on public.poll_votes;
create policy "poll_votes_select_public"
  on public.poll_votes for select
  to anon, authenticated
  using (true);

drop policy if exists "poll_votes_insert_own" on public.poll_votes;
create policy "poll_votes_insert_own"
  on public.poll_votes for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "poll_votes_update_own" on public.poll_votes;
create policy "poll_votes_update_own"
  on public.poll_votes for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "poll_votes_delete_own" on public.poll_votes;
create policy "poll_votes_delete_own"
  on public.poll_votes for delete
  to authenticated
  using (user_id = auth.uid());

-- 투표 유효성: poll 이 실제로 있고, 열려 있고, 선택지 범위 안인가
create or replace function public.poll_vote_guard()
returns trigger
language plpgsql
as $$
declare
  poll record;
begin
  select kind, poll_options, poll_ends_at into poll
    from public.feed_items where id = new.poll_id;
  if not found or poll.kind <> 'poll' or poll.poll_options is null then
    raise exception 'poll not found';
  end if;
  if poll.poll_ends_at is not null and poll.poll_ends_at <= now() then
    raise exception 'poll is closed';
  end if;
  if new.option_index < 0 or new.option_index >= jsonb_array_length(poll.poll_options) then
    raise exception 'poll option index out of range';
  end if;
  return new;
end;
$$;

drop trigger if exists poll_vote_guard on public.poll_votes;
create trigger poll_vote_guard
  before insert or update on public.poll_votes
  for each row execute function public.poll_vote_guard();

do $$
begin
  alter publication supabase_realtime add table public.poll_votes;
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
  check (reply_to_author is null or char_length(reply_to_author) <= 32);
alter table public.feed_items add column if not exists reply_to_text text
  check (reply_to_text is null or char_length(reply_to_text) <= 120);

alter table public.profiles add column if not exists bio text
  check (bio is null or char_length(bio) <= 40);

-- =====================================================================
-- 예측 시장 (Prediction Market) + 포인트 지갑 + SOL 환전  (2026-12-15)
-- ★ 이 섹션을 포함해 schema.sql을 다시 실행해야 예측·포인트 기능이 켜진다.
-- 포인트 원장(point_wallets)은 웹(차트메이트)과 비트백 디스코드 봇이 함께 쓰는
-- **단일 원장**이다. 앱은 anon/authenticated 키로 읽기만 하고, 포인트가 실제로
-- 움직이는 곳(베팅·정산·환전 신청)은 전부 아래 security definer 함수 안에서
-- 원자적으로 처리한다. 봇은 service_role 키로 bot_* 함수만 부를 수 있다.
-- =====================================================================
create extension if not exists pgcrypto;

-- 운영자 판정 함수(public.is_operator)·허용목록(public.app_admins)은 위
-- "운영자 판정" 섹션에서 만든다 — 여기서 다시 만들지 않는다.

-- ---------------------------------------------------------------
-- 1) point_wallets — 웹·봇 공통 포인트 원장
-- ---------------------------------------------------------------
create table if not exists public.point_wallets (
  discord_id text primary key,
  username text not null default '',
  points integer not null default 0 check (points >= 0),
  is_member boolean not null default false,
  has_tag boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists point_wallets_points_idx on public.point_wallets (points desc);
alter table public.point_wallets enable row level security;
drop policy if exists "point_wallets_select_public" on public.point_wallets;
create policy "point_wallets_select_public"
  on public.point_wallets for select
  to anon, authenticated
  using (true);
-- INSERT/UPDATE/DELETE 정책 없음 = 클라이언트 직접 쓰기 차단(service_role·RPC 전용).

-- ---------------------------------------------------------------
-- 2) predictions — 예측 마켓
-- ---------------------------------------------------------------
create table if not exists public.predictions (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('crypto', 'macro', 'politics', 'etc')),
  title text not null,
  description text,
  yes_label text not null default 'YES',
  no_label text not null default 'NO',
  closes_at timestamptz not null,
  resolves_at timestamptz,
  status text not null default 'open' check (status in ('open', 'locked', 'resolved', 'canceled')),
  outcome text check (outcome in ('yes', 'no')),
  yes_pool integer not null default 0,
  no_pool integer not null default 0,
  fee_bps integer not null default 500,
  auto_kind text,
  auto_inst_id text,
  auto_target_price numeric,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists predictions_status_idx on public.predictions (status, closes_at);
create index if not exists predictions_category_idx on public.predictions (category, created_at desc);
create index if not exists predictions_auto_idx on public.predictions (auto_kind, auto_inst_id, closes_at desc);
alter table public.predictions enable row level security;
alter table public.predictions replica identity full;
drop policy if exists "predictions_select_public" on public.predictions;
create policy "predictions_select_public"
  on public.predictions for select
  to anon, authenticated
  using (true);
-- 운영자만 마켓을 만들 수 있다 (앱의 `+ 예측 추가`).
drop policy if exists "predictions_insert_operator" on public.predictions;
create policy "predictions_insert_operator"
  on public.predictions for insert
  to authenticated
  with check (public.is_operator());
-- 수정·삭제 정책 없음 = 정산(resolve_prediction RPC)·service_role 만 바꾼다.

-- ---------------------------------------------------------------
-- 3) prediction_bets — 베팅 기록
-- ---------------------------------------------------------------
create table if not exists public.prediction_bets (
  id uuid primary key default gen_random_uuid(),
  prediction_id uuid not null references public.predictions (id) on delete cascade,
  discord_id text not null,
  author text not null,
  side text not null check (side in ('yes', 'no')),
  amount integer not null check (amount >= 100),
  payout integer not null default 0,
  settled boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists prediction_bets_market_idx on public.prediction_bets (prediction_id, created_at desc);
create index if not exists prediction_bets_user_idx on public.prediction_bets (discord_id, created_at desc);
alter table public.prediction_bets enable row level security;
alter table public.prediction_bets replica identity full;
drop policy if exists "prediction_bets_select_own" on public.prediction_bets;
create policy "prediction_bets_select_own"
  on public.prediction_bets for select
  to authenticated
  using (discord_id = public.current_discord_id());
-- 쓰기 정책 없음 = place_prediction_bet RPC 전용.

-- ---------------------------------------------------------------
-- 4) payout_requests — SOL 환전 신청 큐 (봇이 집어 간다)
-- ---------------------------------------------------------------
create table if not exists public.payout_requests (
  id uuid primary key default gen_random_uuid(),
  discord_id text not null,
  author text not null,
  sol_address text not null,
  points integer not null check (points >= 50000),
  status text not null default 'pending' check (status in ('pending', 'processing', 'paid', 'failed')),
  tx_sig text,
  error text,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists payout_requests_status_idx on public.payout_requests (status, created_at);
create index if not exists payout_requests_user_idx on public.payout_requests (discord_id, created_at desc);
alter table public.payout_requests enable row level security;
alter table public.payout_requests replica identity full;
drop policy if exists "payout_requests_select_own" on public.payout_requests;
create policy "payout_requests_select_own"
  on public.payout_requests for select
  to authenticated
  using (discord_id = public.current_discord_id());

-- Realtime — 예측 카드 풀·베팅·환전 상태가 앱에 바로 반영된다.
do $$
begin
  alter publication supabase_realtime add table public.predictions;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.prediction_bets;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.payout_requests;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.point_wallets;
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------
-- 5) 원자적 RPC — 베팅 / 환전 신청 / 정산
-- ---------------------------------------------------------------
create or replace function public.place_prediction_bet(
  p_prediction_id uuid,
  p_side text,
  p_amount integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := public.current_discord_id();
  v_pred public.predictions%rowtype;
  v_wallet public.point_wallets%rowtype;
  v_username text;
  v_bet_id uuid;
begin
  if v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  if p_side is null or p_side not in ('yes', 'no') then
    return jsonb_build_object('ok', false, 'error', 'bad_side');
  end if;
  if p_amount is null or p_amount < 100 then
    return jsonb_build_object('ok', false, 'error', 'min_amount', 'min', 100);
  end if;

  select * into v_pred from public.predictions where id = p_prediction_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_pred.status <> 'open' or v_pred.closes_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'closed');
  end if;

  v_username := coalesce(nullif(public.current_nickname(), ''), 'user-' || v_discord);
  insert into public.point_wallets (discord_id, username)
  values (v_discord, left(v_username, 40))
  on conflict (discord_id) do nothing;

  select * into v_wallet from public.point_wallets where discord_id = v_discord for update;
  if v_wallet.points < p_amount then
    return jsonb_build_object('ok', false, 'error', 'insufficient', 'points', v_wallet.points);
  end if;

  update public.point_wallets
     set points = points - p_amount, updated_at = now()
   where discord_id = v_discord;

  if p_side = 'yes' then
    update public.predictions set yes_pool = yes_pool + p_amount
     where id = p_prediction_id returning * into v_pred;
  else
    update public.predictions set no_pool = no_pool + p_amount
     where id = p_prediction_id returning * into v_pred;
  end if;

  insert into public.prediction_bets (prediction_id, discord_id, author, side, amount)
  values (p_prediction_id, v_discord, v_wallet.username, p_side, p_amount)
  returning id into v_bet_id;

  return jsonb_build_object(
    'ok', true,
    'bet_id', v_bet_id,
    'points', v_wallet.points - p_amount,
    'yes_pool', v_pred.yes_pool,
    'no_pool', v_pred.no_pool
  );
end $$;

create or replace function public.request_sol_payout(
  p_sol_address text,
  p_points integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := public.current_discord_id();
  v_wallet public.point_wallets%rowtype;
  v_addr text := btrim(coalesce(p_sol_address, ''));
  v_id uuid;
  v_remaining integer;
begin
  if v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  if p_points is null or p_points < 50000 then
    return jsonb_build_object('ok', false, 'error', 'min_points', 'min', 50000);
  end if;
  -- Solana 주소 = Base58 32~44자 (봇이 송금 전 한 번 더 검증한다)
  if v_addr !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then
    return jsonb_build_object('ok', false, 'error', 'bad_address');
  end if;
  select * into v_wallet from public.point_wallets where discord_id = v_discord for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_wallet');
  end if;
  if not (v_wallet.is_member and v_wallet.has_tag) then
    return jsonb_build_object('ok', false, 'error', 'not_eligible',
      'is_member', v_wallet.is_member, 'has_tag', v_wallet.has_tag);
  end if;
  if v_wallet.points < p_points then
    return jsonb_build_object('ok', false, 'error', 'insufficient', 'points', v_wallet.points);
  end if;

  update public.point_wallets
     set points = points - p_points, updated_at = now()
   where discord_id = v_discord
   returning points into v_remaining;

  insert into public.payout_requests (discord_id, author, sol_address, points)
  values (v_discord, v_wallet.username, v_addr, p_points)
  returning id into v_id;

  return jsonb_build_object(
    'ok', true,
    'request_id', v_id,
    'points', v_remaining,
    'won', p_points / 10
  );
end $$;

-- ---------------------------------------------------------------
-- 1) 공개 설정 groon_config
-- ---------------------------------------------------------------
create table if not exists public.groon_config (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table public.groon_config enable row level security;
drop policy if exists "groon_config_select_public" on public.groon_config;
create policy "groon_config_select_public"
  on public.groon_config for select
  to anon, authenticated
  using (true);

insert into public.groon_config (key, value) values
  ('house_seed_bps', '2500'),
  ('streak_jackpot', '1')
on conflict (key) do nothing;

-- ---------------------------------------------------------------
-- 2) 하우스 지갑 (환전 불가 · 가상 유동성)
-- ---------------------------------------------------------------
insert into public.point_wallets (discord_id, username, points, is_member, has_tag)
values ('groon_house', '그룬 하우스', 1000000, false, false)
on conflict (discord_id) do nothing;

-- ---------------------------------------------------------------
-- 3) 연승 잭팟 지급 기록
-- ---------------------------------------------------------------
create table if not exists public.streak_bonuses (
  id uuid primary key default gen_random_uuid(),
  discord_id text not null,
  prediction_id uuid not null references public.predictions (id) on delete cascade,
  streak integer not null check (streak in (3, 5)),
  points integer not null check (points > 0),
  created_at timestamptz not null default now(),
  unique (discord_id, prediction_id, streak)
);
create index if not exists streak_bonuses_user_idx
  on public.streak_bonuses (discord_id, created_at desc);
alter table public.streak_bonuses enable row level security;
drop policy if exists "streak_bonuses_select_own" on public.streak_bonuses;
create policy "streak_bonuses_select_own"
  on public.streak_bonuses for select
  to authenticated
  using (discord_id = public.current_discord_id());
-- INSERT 정책 없음 = resolve_prediction RPC 전용.

-- ---------------------------------------------------------------
-- 4) resolve_prediction — 하우스 풀 + 연승 잭팟 반영
-- ---------------------------------------------------------------
create or replace function public.resolve_prediction(
  p_prediction_id uuid,
  p_outcome text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pred public.predictions%rowtype;
  v_total integer;
  v_fee integer;
  v_dist integer;
  v_win integer;
  v_lose integer;
  v_seed integer := 0;
  v_bet public.prediction_bets%rowtype;
  v_payout integer;
  v_paid integer := 0;
  v_refunded integer := 0;
  v_house public.point_wallets%rowtype;
  v_house_ok boolean := false;
  v_house_delta integer := 0;
  v_max_seed integer := 0;
  v_uid text;
  v_author text;
  v_streak integer;
  v_bonus_points integer;
  v_bonus_id uuid;
  v_bonus_count integer := 0;
  v_bonus_total integer := 0;
begin
  if not public.is_operator() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_outcome is null or p_outcome not in ('yes', 'no', 'cancel') then
    return jsonb_build_object('ok', false, 'error', 'bad_outcome');
  end if;

  select * into v_pred from public.predictions where id = p_prediction_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_pred.status in ('resolved', 'canceled') then
    return jsonb_build_object('ok', false, 'error', 'already_done', 'status', v_pred.status);
  end if;

  -- 취소 = 원금 전액 환불 (그대로)
  if p_outcome = 'cancel' then
    for v_bet in
      select * from public.prediction_bets
       where prediction_id = p_prediction_id and settled = false
    loop
      insert into public.point_wallets (discord_id, username, points, updated_at)
      values (v_bet.discord_id, v_bet.author, v_bet.amount, now())
      on conflict (discord_id) do update
        set points = public.point_wallets.points + excluded.points, updated_at = now();
      update public.prediction_bets set payout = v_bet.amount, settled = true where id = v_bet.id;
      v_refunded := v_refunded + v_bet.amount;
    end loop;
    update public.predictions
       set status = 'canceled', resolves_at = coalesce(resolves_at, now())
     where id = p_prediction_id;
    return jsonb_build_object('ok', true, 'status', 'canceled', 'refunded', v_refunded);
  end if;

  select * into v_house from public.point_wallets where discord_id = 'groon_house' for update;
  v_house_ok := found;

  v_total := v_pred.yes_pool + v_pred.no_pool;

  -- 아무도 안 건 마켓(자동 업다운 등): 결과만 기록하고 끝낸다 — 취소가 아니라 정상 정산
  if v_total <= 0 then
    update public.predictions
       set status = 'resolved', outcome = p_outcome, resolves_at = coalesce(resolves_at, now())
     where id = p_prediction_id;
    return jsonb_build_object('ok', true, 'status', 'resolved', 'outcome', p_outcome,
                              'total', 0, 'fee', 0, 'distributed', 0, 'winner_pool', 0, 'paid', 0,
                              'house_seed', 0, 'house_delta', 0, 'bonuses', 0, 'bonus_points', 0);
  end if;

  v_win := case when p_outcome = 'yes' then v_pred.yes_pool else v_pred.no_pool end;
  v_lose := v_total - v_win;

  if v_win <= 0 then
    -- ── 승리 측 베팅 0: 하우스가 빈 쪽에 시드를 깔고 이긴 것으로 정산 ──
    -- (예전엔 여기서 전액 환불(canceled)했다.)
    v_seed := (v_total * 2500) / 10000;
    v_dist := v_total + v_seed;
    v_fee := floor(v_dist * v_pred.fee_bps / 10000.0)::integer;
    v_dist := v_dist - v_fee;
    -- 하우스 순수익 = 받은 판돈 - 자기 시드
    v_house_delta := greatest(0, v_dist - v_seed);
    for v_bet in
      select * from public.prediction_bets
       where prediction_id = p_prediction_id and settled = false
    loop
      update public.prediction_bets set payout = 0, settled = true where id = v_bet.id;
    end loop;
    if v_house_ok and v_house_delta > 0 then
      update public.point_wallets
         set points = points + v_house_delta, updated_at = now()
       where discord_id = 'groon_house';
    else
      v_house_delta := 0;
    end if;
    update public.predictions
       set status = 'resolved', outcome = p_outcome, resolves_at = coalesce(resolves_at, now())
     where id = p_prediction_id;
    return jsonb_build_object('ok', true, 'status', 'resolved', 'outcome', p_outcome,
                              'total', v_total, 'fee', v_fee, 'distributed', v_dist,
                              'winner_pool', v_seed, 'paid', 0,
                              'house_seed', v_seed, 'house_delta', v_house_delta,
                              'bonuses', 0, 'bonus_points', 0);
  end if;

  if v_lose = 0 then
    -- ── 한쪽 풀만 있음: 빈 반대편에 하우스 시드 25% ──
    v_seed := (v_win * 2500) / 10000;
    if v_house_ok then
      -- 하우스가 낼 수 있는 한도: 지급액 - 건 판돈 <= 잔액
      v_max_seed := floor(
        (v_house.points + floor(v_win * v_pred.fee_bps / 10000.0)) * 10000.0
        / greatest(1, 10000 - v_pred.fee_bps)
      )::integer;
      v_seed := greatest(0, least(v_seed, v_max_seed));
    else
      v_seed := 0;
    end if;
  else
    v_seed := 0;
  end if;

  v_dist := v_win + v_seed;
  v_fee := floor(v_dist * v_pred.fee_bps / 10000.0)::integer;
  v_dist := v_dist - v_fee;

  -- 잔액 보정: 지급 합(v_dist 이하) - v_win 이 하우스 잔액을 넘으면 시드를 줄인다.
  if v_seed > 0 and v_house_ok and (v_dist - v_win) > v_house.points then
    v_seed := greatest(0, v_seed - (v_dist - v_win - v_house.points));
    v_dist := v_win + v_seed;
    v_fee := floor(v_dist * v_pred.fee_bps / 10000.0)::integer;
    v_dist := v_dist - v_fee;
  end if;

  for v_bet in
    select * from public.prediction_bets
     where prediction_id = p_prediction_id and settled = false
  loop
    if v_bet.side = p_outcome then
      v_payout := floor(v_bet.amount::numeric * v_dist / v_win)::integer;
    else
      v_payout := 0;
    end if;
    update public.prediction_bets set payout = v_payout, settled = true where id = v_bet.id;
    if v_payout > 0 then
      insert into public.point_wallets (discord_id, username, points, updated_at)
      values (v_bet.discord_id, v_bet.author, v_payout, now())
      on conflict (discord_id) do update
        set points = public.point_wallets.points + excluded.points, updated_at = now();
      v_paid := v_paid + v_payout;
    end if;
  end loop;

  -- 하우스 정산: 한쪽 풀만 있던 마켓에서 이긴 사람에게 얹어 준 초과분만큼 차감
  if v_seed > 0 and v_house_ok then
    v_house_delta := greatest(0, v_paid - v_win);
    if v_house_delta > 0 then
      update public.point_wallets
         set points = greatest(points - v_house_delta, 0), updated_at = now()
       where discord_id = 'groon_house';
    end if;
  else
    v_house_delta := 0;
  end if;

  -- ── 연승 잭팟: 이 마켓에서 순이익을 낸 사람마다 연승을 세어 보너스 지급 ──
  for v_uid in
    select pb.discord_id
      from public.prediction_bets pb
     where pb.prediction_id = p_prediction_id
     group by pb.discord_id
    having sum(pb.payout) > sum(pb.amount)
  loop
    -- 마켓 한 판 단위 순손익(win / loss / refund)으로 최신부터 세어,
    -- 첫 패배 전까지의 승리 수 = 지금 연승.
    select count(*)::integer into v_streak
      from (
        with markets as (
          select pb.prediction_id,
                 sum(pb.amount)::bigint as amt,
                 sum(pb.payout)::bigint as pay,
                 max(pb.created_at) as last_at,
                 coalesce(pr.resolves_at, now()) as resolved_at,
                 (pb.prediction_id = p_prediction_id) as is_current
            from public.prediction_bets pb
            join public.predictions pr on pr.id = pb.prediction_id
           where pb.discord_id = v_uid
             and pb.settled
           group by pb.prediction_id, pr.resolves_at
        ),
        ordered as (
          select case when pay > amt then 'win' when pay < amt then 'loss' else 'refund' end as res,
                 row_number() over (order by is_current desc, resolved_at desc, last_at desc) as rn
            from markets
        )
        select 1
          from ordered o
         where o.res = 'win'
           and o.rn < coalesce((select min(rn) from ordered where res = 'loss'), 2147483647)
      ) s;

    v_bonus_points := case when v_streak = 3 then 3000 when v_streak = 5 then 10000 else 0 end;
    if v_bonus_points > 0 then
      v_bonus_id := null;
      insert into public.streak_bonuses (discord_id, prediction_id, streak, points)
      values (v_uid, p_prediction_id, v_streak, v_bonus_points)
      on conflict (discord_id, prediction_id, streak) do nothing
      returning id into v_bonus_id;
      if v_bonus_id is not null then
        select coalesce(nullif(btrim(pb.author), ''), 'user-' || v_uid) into v_author
          from public.prediction_bets pb
         where pb.prediction_id = p_prediction_id and pb.discord_id = v_uid
         order by pb.created_at desc
         limit 1;
        insert into public.point_wallets (discord_id, username, points, updated_at)
        values (v_uid, coalesce(v_author, 'user-' || v_uid), v_bonus_points, now())
        on conflict (discord_id) do update
          set points = public.point_wallets.points + excluded.points, updated_at = now();
        v_bonus_count := v_bonus_count + 1;
        v_bonus_total := v_bonus_total + v_bonus_points;
      end if;
    end if;
  end loop;

  update public.predictions
     set status = 'resolved', outcome = p_outcome, resolves_at = coalesce(resolves_at, now())
   where id = p_prediction_id;

  return jsonb_build_object(
    'ok', true, 'status', 'resolved', 'outcome', p_outcome,
    'total', v_total, 'fee', v_fee, 'distributed', v_dist,
    'winner_pool', v_win, 'paid', v_paid,
    'house_seed', v_seed, 'house_delta', v_house_delta,
    'bonuses', v_bonus_count, 'bonus_points', v_bonus_total
  );
end $$;


-- ---------------------------------------------------------------
-- 6) 봇 전용 RPC (service_role 만) — 포인트 원장 쓰기 · 환전 큐 처리
-- ---------------------------------------------------------------
create or replace function public.bot_apply_points(
  p_discord_id text,
  p_delta integer default 0,
  p_points integer default null,
  p_username text default null,
  p_is_member boolean default null,
  p_has_tag boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.point_wallets%rowtype;
begin
  if auth.role() <> 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_discord_id is null or btrim(p_discord_id) = '' then
    return jsonb_build_object('ok', false, 'error', 'bad_id');
  end if;

  insert into public.point_wallets (discord_id, username, points, is_member, has_tag, updated_at)
  values (
    p_discord_id,
    coalesce(nullif(btrim(coalesce(p_username, '')), ''), '#' || p_discord_id),
    greatest(coalesce(p_points, p_delta, 0), 0),
    coalesce(p_is_member, false),
    coalesce(p_has_tag, false),
    now()
  )
  on conflict (discord_id) do update
    set points = case
          when p_points is not null then greatest(p_points, 0)
          else greatest(public.point_wallets.points + coalesce(p_delta, 0), 0)
        end,
        username = coalesce(nullif(btrim(coalesce(p_username, '')), ''), public.point_wallets.username),
        is_member = coalesce(p_is_member, public.point_wallets.is_member),
        has_tag = coalesce(p_has_tag, public.point_wallets.has_tag),
        updated_at = now()
  returning * into v_row;

  return jsonb_build_object(
    'ok', true, 'points', v_row.points, 'username', v_row.username,
    'is_member', v_row.is_member, 'has_tag', v_row.has_tag, 'updated_at', v_row.updated_at
  );
end $$;

-- 봇이 지갑 여러 개를 한 번에 올린다(시딩·이름/역할/태그 동기화).
--   points 를 넘기면 그 값으로 덮어쓰고, 안 넘기면 잔액은 손대지 않는다.
create or replace function public.bot_sync_wallets(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_n integer := 0;
begin
  if auth.role() <> 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'bad_rows');
  end if;
  for v_item in select * from jsonb_array_elements(p_rows)
  loop
    if coalesce(v_item ->> 'discord_id', '') = '' then
      continue;
    end if;
    insert into public.point_wallets (discord_id, username, points, is_member, has_tag, updated_at)
    values (
      v_item ->> 'discord_id',
      coalesce(nullif(btrim(coalesce(v_item ->> 'username', '')), ''), '#' || (v_item ->> 'discord_id')),
      coalesce((v_item ->> 'points')::integer, 0),
      coalesce((v_item ->> 'is_member')::boolean, false),
      coalesce((v_item ->> 'has_tag')::boolean, false),
      now()
    )
    on conflict (discord_id) do update
      set username = coalesce(nullif(btrim(coalesce(v_item ->> 'username', '')), ''), public.point_wallets.username),
          points = case
                     when v_item ? 'points' and (v_item ->> 'points') is not null
                       then greatest((v_item ->> 'points')::integer, 0)
                     else public.point_wallets.points
                   end,
          is_member = case
                        when v_item ? 'is_member' then coalesce((v_item ->> 'is_member')::boolean, public.point_wallets.is_member)
                        else public.point_wallets.is_member
                      end,
          has_tag = case
                      when v_item ? 'has_tag' then coalesce((v_item ->> 'has_tag')::boolean, public.point_wallets.has_tag)
                      else public.point_wallets.has_tag
                    end,
          updated_at = now();
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'count', v_n);
end $$;

-- 봇이 환전 신청을 원자적으로 집어 간다 (여러 봇/재시작에도 한 건은 한 번만).
create or replace function public.claim_payouts(p_limit integer default 5)
returns setof public.payout_requests
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'forbidden';
  end if;
  return query
  update public.payout_requests p
     set status = 'processing'
   where p.id in (
     select q.id from public.payout_requests q
      where q.status = 'pending'
      order by q.created_at
      for update skip locked
      limit greatest(1, least(coalesce(p_limit, 5), 20))
   )
  returning p.*;
end $$;

create or replace function public.complete_payout(p_request_id uuid, p_tx_sig text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.payout_requests%rowtype;
begin
  if auth.role() <> 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  update public.payout_requests
     set status = 'paid', tx_sig = nullif(btrim(coalesce(p_tx_sig, '')), ''),
         error = null, processed_at = now()
   where id = p_request_id and status in ('pending', 'processing')
  returning * into v_req;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_pending');
  end if;
  return jsonb_build_object('ok', true, 'request_id', v_req.id, 'status', v_req.status);
end $$;

create or replace function public.fail_payout(
  p_request_id uuid,
  p_error text default 'unknown',
  p_refund boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.payout_requests%rowtype;
  v_refunded integer := 0;
begin
  if auth.role() <> 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  update public.payout_requests
     set status = 'failed', error = left(coalesce(p_error, 'unknown'), 300), processed_at = now()
   where id = p_request_id and status in ('pending', 'processing')
  returning * into v_req;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_pending');
  end if;
  if coalesce(p_refund, true) then
    insert into public.point_wallets (discord_id, username, points, updated_at)
    values (v_req.discord_id, v_req.author, v_req.points, now())
    on conflict (discord_id) do update
      set points = public.point_wallets.points + excluded.points, updated_at = now();
    v_refunded := v_req.points;
  end if;
  return jsonb_build_object('ok', true, 'request_id', v_req.id, 'status', 'failed', 'refunded', v_refunded);
end $$;

-- 함수 실행 권한 — 앱용은 로그인 사용자, 봇용은 service_role 만.
revoke all on function public.bot_apply_points(text, integer, integer, text, boolean, boolean) from public;
revoke all on function public.claim_payouts(integer) from public;
revoke all on function public.bot_sync_wallets(jsonb) from public;
revoke all on function public.complete_payout(uuid, text) from public;
revoke all on function public.fail_payout(uuid, text, boolean) from public;
grant execute on function public.bot_apply_points(text, integer, integer, text, boolean, boolean) to service_role;
grant execute on function public.claim_payouts(integer) to service_role;
grant execute on function public.bot_sync_wallets(jsonb) to service_role;
grant execute on function public.complete_payout(uuid, text) to service_role;
grant execute on function public.fail_payout(uuid, text, boolean) to service_role;
grant execute on function public.place_prediction_bet(uuid, text, integer) to anon, authenticated, service_role;
grant execute on function public.request_sol_payout(text, integer) to anon, authenticated, service_role;
grant execute on function public.resolve_prediction(uuid, text) to authenticated, service_role;

-- =====================================================================
-- 앱을 닫아 둔 폰으로 오는 웹 푸시 (2026-12-15 추가)
-- feed_items 에 새 글(타점·채팅)이 들어오면 pg_net 으로 Edge Function
-- `send-push` 를 호출해 push_subscriptions 의 기기들에 알림을 보낸다.
--
-- ★ 대시보드에서 한 번만 준비할 것:
--   1) Edge Functions > send-push 배포 (supabase/functions/send-push)
--   2) Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY,
--      VAPID_SUBJECT=mailto:hwangjunseong970@gmail.com,
--      PICKT_SERVICE_KEY(서비스 롤 키)
--   3) 프론트 빌드에 VITE_VAPID_PUBLIC_KEY=공개키 (Vercel 환경변수·.env.production)
--   서비스 롤 키는 이 파일에 적지 않는다 — 아래 함수는 Vault 에서 읽는다.
-- =====================================================================
create extension if not exists pg_net with schema extensions;

create or replace function public.notify_feed_push()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  v_key text;
  v_title text;
  v_body text;
  v_exclude uuid;
  v_inst text;
  v_side text;
begin
  if new.kind not in ('signal', 'chat') then
    return new;
  end if;

  select decrypted_secret into v_key
    from vault.decrypted_secrets
   where name = 'send_push_service_key'
   limit 1;
  if v_key is null or btrim(v_key) = '' then
    return new;
  end if;

  -- 글쓴이 본인 기기에는 보내지 않는다 (닉네임 → 계정)
  select id into v_exclude
    from public.profiles
   where btrim(coalesce(nickname, '')) = btrim(new.author)
   limit 1;

  if new.kind = 'signal' then
    v_title := '새 타점';
    v_inst := replace(coalesce(new.inst_id, ''), '-USDT-SWAP', '');
    v_side := case new.side when 'long' then '롱' when 'short' then '숏' else '' end;
    v_body := btrim(coalesce(new.author, '') || ' 님이 ' || v_inst || ' ' || v_side || ' 타점을 공유했어요');
  else
    v_title := case when btrim(coalesce(new.author, '')) = '' then '새 채팅' else btrim(new.author) end;
    v_body := case
                when new.text is not null and btrim(new.text) <> '' then left(btrim(new.text), 120)
                when new.image_url is not null then '사진을 보냈어요'
                else '새 메시지'
              end;
  end if;

  perform net.http_post(
    url := 'https://egvgrjrfirkoegvscohw.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_key
    ),
    body := jsonb_build_object(
      'title', v_title,
      'body', v_body,
      'excludeUserId', v_exclude,
      'record', to_jsonb(new)
    ),
    timeout_milliseconds := 5000
  );

  return new;
end
$fn$;

drop trigger if exists feed_items_send_push on public.feed_items;
create trigger feed_items_send_push
  after insert on public.feed_items
  for each row
  execute function public.notify_feed_push();

-- =====================================================================
-- v0.9.8 — 예측 카드 '실시간 참여' 공개 RPC (recent_prediction_bets)
--   prediction_bets 는 본인 베팅만 SELECT(select_own) 이므로, 마켓별 최근 참여의
--   닉네임·방향·금액·시각만 security definer 로 제한해 내준다. (supabase/v098_recent_bets_public.sql)
-- =====================================================================
create or replace function public.recent_prediction_bets(
  p_prediction_ids uuid[],
  p_limit int default 6
)
returns table (
  prediction_id uuid,
  author text,
  side text,
  amount int,
  created_at timestamptz
)
language sql
security definer
set search_path = public
stable
as $$
  select x.prediction_id, x.author, x.side, x.amount, x.created_at
  from unnest(coalesce(p_prediction_ids, '{}'::uuid[])) as pid(id)
  cross join lateral (
    select pb.prediction_id, pb.author, pb.side, pb.amount, pb.created_at
    from public.prediction_bets pb
    where pb.prediction_id = pid.id
    order by pb.created_at desc
    limit greatest(1, least(coalesce(p_limit, 6), 20))
  ) x;
$$;

grant execute on function public.recent_prediction_bets(uuid[], int) to anon, authenticated;


-- =====================================================================
-- v0.10.0 — 오늘의 미션 포인트 지급 · 따라타기 실시간 집계 · 포인트 내역
--
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다(여러 번 실행해도 안전).
--
-- 1) point_transactions — 포인트 입출금 내역(지갑 '최근 내역'용).
--    쓰기는 아래 security definer RPC 전용, 읽기는 본인 행만.
-- 2) daily_mission_claims — '오늘의 미션' KST 하루 1회 수령 기록.
--    (discord_id, mission_key, claim_day) 기본키로 중복 수령을 DB가 막는다.
-- 3) claim_daily_mission(p_mission_key) — 서버 검증 RPC.
--      · 'predict' : 오늘(KST) prediction_bets 에 내 베팅이 1건 이상
--      · 'feed'    : 오늘(KST) 내 닉네임으로 올린 타점(signal) 또는 투표(poll) 1건 이상
--    완료했고 오늘 아직 안 받았으면 +500P 를 point_wallets 에 적립하고
--    daily_mission_claims · point_transactions 에 기록한다.
-- 4) signal_follows — 타점 카드 [따라타기] 공유 집계.
--      · follow_signal(p_signal_id) / unfollow_signal(p_signal_id) RPC 전용
--      · signal_follow_counts(uuid[]) 로 카드별 'N명 따라타는 중' 카운트
--      · Realtime publication 등록 → 카드 배지가 실시간으로 바뀐다
-- =====================================================================

-- ---------------------------------------------------------------
-- 1) point_transactions — 포인트 내역
-- ---------------------------------------------------------------
create table if not exists public.point_transactions (
  id uuid primary key default gen_random_uuid(),
  discord_id text not null,
  amount integer not null,
  kind text not null default 'etc',
  reason text not null default '',
  ref_id text,
  created_at timestamptz not null default now()
);
create index if not exists point_transactions_user_idx
  on public.point_transactions (discord_id, created_at desc);
alter table public.point_transactions enable row level security;
drop policy if exists "point_transactions_select_own" on public.point_transactions;
create policy "point_transactions_select_own"
  on public.point_transactions for select
  to authenticated
  using (discord_id = public.current_discord_id());
-- INSERT/UPDATE/DELETE 정책 없음 = RPC·service_role 전용.

-- ---------------------------------------------------------------
-- 2) daily_mission_claims — 오늘의 미션 수령 기록 (KST 일일 1회)
-- ---------------------------------------------------------------
create table if not exists public.daily_mission_claims (
  discord_id text not null,
  mission_key text not null check (mission_key in ('predict', 'feed')),
  claim_day date not null,
  points integer not null check (points > 0),
  created_at timestamptz not null default now(),
  primary key (discord_id, mission_key, claim_day)
);
create index if not exists daily_mission_claims_day_idx
  on public.daily_mission_claims (claim_day);
alter table public.daily_mission_claims enable row level security;
drop policy if exists "daily_mission_claims_select_own" on public.daily_mission_claims;
create policy "daily_mission_claims_select_own"
  on public.daily_mission_claims for select
  to authenticated
  using (discord_id = public.current_discord_id());
-- INSERT/UPDATE/DELETE 정책 없음 = claim_daily_mission RPC 전용.

-- ---------------------------------------------------------------
-- 3) claim_daily_mission — 서버 검증 후 +500P 하루 1회 지급
-- ---------------------------------------------------------------
create or replace function public.claim_daily_mission(p_mission_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := public.current_discord_id();
  v_key text := lower(btrim(coalesce(p_mission_key, '')));
  v_day date := (now() at time zone 'Asia/Seoul')::date;
  v_start timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  v_username text;
  v_points integer := 500;
  v_done boolean := false;
  v_label text;
  v_balance integer;
  v_tx uuid;
  v_claimed integer;
begin
  if v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  if v_key not in ('predict', 'feed') then
    return jsonb_build_object('ok', false, 'error', 'bad_mission');
  end if;

  v_username := coalesce(nullif(public.current_nickname(), ''), 'user-' || v_discord);

  if v_key = 'predict' then
    select exists (
      select 1 from public.prediction_bets pb
       where pb.discord_id = v_discord
         and pb.created_at >= v_start
    ) into v_done;
    v_label := '5분 예측 1회 참여';
  else
    select exists (
      select 1 from public.feed_items fi
       where fi.kind in ('signal', 'poll')
         and fi.created_at >= v_start
         and btrim(fi.author) = btrim(v_username)
    ) into v_done;
    v_label := '타점 또는 투표 1회';
  end if;

  if not v_done then
    return jsonb_build_object('ok', false, 'error', 'not_completed', 'mission', v_key, 'day', v_day);
  end if;

  insert into public.point_wallets (discord_id, username)
  values (v_discord, left(v_username, 40))
  on conflict (discord_id) do nothing;

  insert into public.daily_mission_claims (discord_id, mission_key, claim_day, points)
  values (v_discord, v_key, v_day, v_points)
  on conflict (discord_id, mission_key, claim_day) do nothing;
  get diagnostics v_claimed = row_count;
  if v_claimed = 0 then
    return jsonb_build_object('ok', false, 'error', 'already_claimed', 'mission', v_key, 'day', v_day, 'points', v_points);
  end if;

  update public.point_wallets
     set points = points + v_points, updated_at = now()
   where discord_id = v_discord
   returning points into v_balance;

  insert into public.point_transactions (discord_id, amount, kind, reason, ref_id)
  values (v_discord, v_points, 'daily_mission', v_label, v_key || ':' || v_day::text)
  returning id into v_tx;

  return jsonb_build_object(
    'ok', true,
    'mission', v_key,
    'day', v_day,
    'points', v_points,
    'balance', v_balance,
    'tx_id', v_tx
  );
end $$;

grant execute on function public.claim_daily_mission(text) to authenticated;

-- ---------------------------------------------------------------
-- 4) signal_follows — 타점 [따라타기] 실시간 집계
-- ---------------------------------------------------------------
create table if not exists public.signal_follows (
  id uuid primary key default gen_random_uuid(),
  signal_id uuid not null references public.feed_items (id) on delete cascade,
  discord_id text not null,
  follower_name text not null default '',
  entry numeric,
  side text check (side is null or side in ('long', 'short')),
  leverage integer check (leverage is null or leverage between 1 and 100),
  created_at timestamptz not null default now(),
  unique (signal_id, discord_id)
);
create index if not exists signal_follows_signal_idx
  on public.signal_follows (signal_id);
alter table public.signal_follows enable row level security;
drop policy if exists "signal_follows_select_public" on public.signal_follows;
create policy "signal_follows_select_public"
  on public.signal_follows for select
  to anon, authenticated
  using (true);
-- INSERT/UPDATE/DELETE 정책 없음 = follow_signal RPC 전용.

do $$
begin
  alter publication supabase_realtime add table public.signal_follows;
exception
  when duplicate_object then null;
end $$;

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
  select * into v_sig from public.feed_items where id = p_signal_id;
  if not found or v_sig.kind <> 'signal' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_myname := btrim(coalesce(public.current_nickname(), ''));
  if v_myname <> '' and v_myname = btrim(v_sig.author) then
    return jsonb_build_object('ok', false, 'error', 'own_signal');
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
  where sf.signal_id = any(coalesce(p_signal_ids, '{}'::uuid[]))
  group by sf.signal_id;
$$;

grant execute on function public.follow_signal(uuid) to authenticated;
grant execute on function public.unfollow_signal(uuid) to authenticated;
grant execute on function public.signal_follow_counts(uuid[]) to anon, authenticated;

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

-- =====================================================================
-- v0.10.4 — BloFin 실제 잔고·열린 포지션 실연동 (서버 전용 자격증명)
--   · exchange_credentials: AES-256-GCM 암호문만 보관 · RLS 활성 + 정책 없음
--     = service_role(blofin-sync Edge Function) 전용. anon/authenticated 권한 회수.
--   · exchange_connections 는 blofin-sync 가 service_role 로 갱신한다.
-- =====================================================================
create table if not exists public.exchange_credentials (
  discord_id text not null,
  exchange text not null check (exchange in ('blofin')),
  credentials_enc text not null check (char_length(credentials_enc) between 24 and 8000),
  key_ver smallint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (discord_id, exchange)
);

alter table public.exchange_credentials enable row level security;

revoke all on table public.exchange_credentials from public;
revoke all on table public.exchange_credentials from anon;
revoke all on table public.exchange_credentials from authenticated;

comment on table public.exchange_credentials is
  'v0.10.4 — BloFin Read-Only API 자격증명(AES-256-GCM 암호문). service_role 전용 · RLS 정책 없음.';

-- =====================================================================
-- v0.11.0 — 실체결 1탭 공유 · 실체결 랭킹 · 팔로워 전용 웹 푸시
--   (supabase/v105_verified_trade_share.sql 병합)
--   · feed_items 실체결 exchange_fill_id 부분 유니크 인덱스(중복 게시 방지)
--   · notify_feed_push(): 실체결 타점은 전체 푸시에서 제외 —
--     blofin-sync Edge Function 이 팔로워 기기에만 보낸다.
-- =====================================================================
create unique index if not exists feed_items_verified_exchange_fill_uidx
  on public.feed_items (verified_exchange, exchange_fill_id)
  where is_verified_trade = true and exchange_fill_id is not null;

create or replace function public.notify_feed_push()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  v_key text;
  v_title text;
  v_body text;
  v_exclude uuid;
  v_inst text;
  v_side text;
begin
  if new.kind not in ('signal', 'chat') then
    return new;
  end if;
  if coalesce(new.is_verified_trade, false) then
    return new;
  end if;
  select decrypted_secret into v_key
    from vault.decrypted_secrets
   where name = 'send_push_service_key'
   limit 1;
  if v_key is null or btrim(v_key) = '' then
    return new;
  end if;
  select id into v_exclude
    from public.profiles
   where btrim(coalesce(nickname, '')) = btrim(new.author)
   limit 1;
  if new.kind = 'signal' then
    v_title := '새 타점';
    v_inst := replace(coalesce(new.inst_id, ''), '-USDT-SWAP', '');
    v_side := case new.side when 'long' then '롱' when 'short' then '숏' else '' end;
    v_body := btrim(coalesce(new.author, '') || ' 님이 ' || v_inst || ' ' || v_side || ' 타점을 공유했어요');
  else
    v_title := case when btrim(coalesce(new.author, '')) = '' then '새 채팅' else btrim(new.author) end;
    v_body := case
                when new.text is not null and btrim(new.text) <> '' then left(btrim(new.text), 120)
                when new.image_url is not null then '사진을 보냈어요'
                else '새 메시지'
              end;
  end if;
  perform net.http_post(
    url := 'https://egvgrjrfirkoegvscohw.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_key
    ),
    body := jsonb_build_object(
      'title', v_title,
      'body', v_body,
      'excludeUserId', v_exclude,
      'record', to_jsonb(new)
    ),
    timeout_milliseconds := 5000
  );
  return new;
end
$fn$;

-- =====================================================================
-- v0.11.0 — 거래소 UID 인증 신청·심사 (supabase/v110_uid_verification.sql 병합)
--   · 인증 뱃지 = point_wallets.is_member (public_profiles.is_member)
--   · exchange_connections.uid 저장 · list_exchange_connections() 가 uid 반환
--   · uid_verifications 테이블 + submit_uid_verification / review_uid_verification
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

revoke all on table public.uid_verifications from public;
revoke all on table public.uid_verifications from anon;
grant select on table public.uid_verifications to authenticated;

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

-- =====================================================================
-- v0.11.2 — 디스코드 닉네임 자동 동기화 (supabase/v112_discord_nickname_sync.sql 병합)
--   · feed_items_guard_update — service_role(봇 RPC)만 author 변경 허용
--   · bot_sync_discord_nicknames(p_rows) — profiles·auth.users 메타·과거 기록 일괄 갱신
-- =====================================================================

-- 1) 작성자 변경 가드 — service_role(봇 닉네임 동기화)만 허용
-- ---------------------------------------------------------------
create or replace function public.feed_items_guard_update()
returns trigger
language plpgsql
as $$
begin
  if new.id <> old.id
     or new.kind <> old.kind
     or (new.author <> old.author and coalesce(auth.role(), '') <> 'service_role')
     or new.author_is_admin <> old.author_is_admin
     or new.inst_id is distinct from old.inst_id
     or new.side is distinct from old.side
     or new.created_at <> old.created_at then
    raise exception 'feed_items core fields are immutable';
  end if;

  if new.entry is distinct from old.entry or new.leverage is distinct from old.leverage then
    -- 종료된 타점의 진입가·레버리지는 성적 기록이라 손대지 않는다.
    if coalesce(old.status, 'open') <> 'open' or coalesce(new.status, 'open') <> 'open' then
      raise exception 'feed_items entry/leverage are locked after close';
    end if;
    if new.entry is null or not (new.entry > 0) then
      raise exception 'feed_items entry must be > 0';
    end if;
    if new.leverage is null or new.leverage < 1 or new.leverage > 100 then
      raise exception 'feed_items leverage must be between 1 and 100';
    end if;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------
-- 2) 봇 전용 RPC — 디스코드 표시 이름 → 그룬 닉네임 동기화
-- ---------------------------------------------------------------
create or replace function public.bot_sync_discord_nicknames(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_did text;
  v_raw text;
  v_nick text;
  v_uid uuid;
  v_email text;
  v_meta jsonb;
  v_claims jsonb;
  v_profile text;
  v_old text;
  v_count integer := 0;
  v_updated integer := 0;
  v_taken integer := 0;
  v_skipped integer := 0;
begin
  if auth.role() <> 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'bad_rows');
  end if;

  for v_item in select * from jsonb_array_elements(p_rows)
  loop
    v_did := btrim(coalesce(v_item ->> 'discord_id', ''));
    v_raw := coalesce(v_item ->> 'nickname', '');
    -- normalizeNickname 과 같은 규칙: trim → 32자 → trim
    v_nick := btrim(left(btrim(v_raw), 32));
    if v_did = '' or v_nick = '' then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    begin
      v_uid := null;
      v_email := null;
      v_meta := '{}'::jsonb;
      select u.id, u.email, coalesce(u.raw_user_meta_data, '{}'::jsonb)
        into v_uid, v_email, v_meta
        from auth.users u
       where coalesce(u.raw_app_meta_data ->> 'provider', '') = 'discord'
         and (u.raw_user_meta_data ->> 'provider_id' = v_did
              or u.raw_user_meta_data ->> 'sub' = v_did)
       order by u.updated_at desc nulls last
       limit 1;
      if v_uid is null then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      v_count := v_count + 1;

      v_profile := null;
      select p.nickname into v_profile from public.profiles p where p.id = v_uid;
      v_old := coalesce(nullif(btrim(v_profile), ''), nullif(btrim(v_meta ->> 'nickname'), ''), '');

      v_claims := case when jsonb_typeof(v_meta -> 'custom_claims') = 'object'
                       then v_meta -> 'custom_claims' else '{}'::jsonb end;
      if btrim(coalesce(v_profile, '')) = v_nick
         and btrim(coalesce(v_meta ->> 'nickname', '')) = v_nick
         and btrim(coalesce(v_claims ->> 'global_name', '')) = v_nick then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      -- 같은 닉네임(대소문자 무시)을 쓰는 다른 프로필이 있으면 기존 이름을 유지한다.
      if exists (
        select 1 from public.profiles p2
         where p2.id <> v_uid
           and lower(btrim(p2.nickname)) = lower(v_nick)
      ) then
        v_taken := v_taken + 1;
        continue;
      end if;

      if v_profile is null then
        insert into public.profiles (id, email, nickname)
        values (v_uid, coalesce(nullif(btrim(coalesce(v_email, '')), ''), v_uid::text || '@discord.local'), v_nick);
      else
        update public.profiles set nickname = v_nick where id = v_uid;
      end if;

      v_claims := jsonb_set(v_claims, '{global_name}', to_jsonb(v_nick), true);
      update auth.users
         set raw_user_meta_data = jsonb_set(
               jsonb_set(coalesce(raw_user_meta_data, '{}'::jsonb), '{nickname}', to_jsonb(v_nick), true),
               '{custom_claims}', v_claims, true),
             updated_at = now()
       where id = v_uid;

      -- 닉네임을 함께 쓰는 과거 기록(글·댓글·팔로우·예측·환전·따라타기)도 새 이름으로 옮긴다.
      if v_old <> '' and btrim(v_old) <> v_nick then
        update public.feed_items set author = v_nick where btrim(author) = btrim(v_old);
        update public.feed_items set reply_to_author = v_nick
         where btrim(coalesce(reply_to_author, '')) = btrim(v_old);
        update public.feed_comments set author = v_nick where btrim(author) = btrim(v_old);

        delete from public.follows a
         where btrim(a.follower_name) = btrim(v_old)
           and exists (
             select 1 from public.follows b
              where btrim(b.follower_name) = v_nick
                and btrim(b.following_name) = btrim(a.following_name));
        delete from public.follows a
         where btrim(a.following_name) = btrim(v_old)
           and exists (
             select 1 from public.follows b
              where btrim(b.following_name) = v_nick
                and btrim(b.follower_name) = btrim(a.follower_name));
        delete from public.follows
         where (btrim(follower_name) = btrim(v_old) and btrim(following_name) = v_nick)
            or (btrim(following_name) = btrim(v_old) and btrim(follower_name) = v_nick);
        update public.follows set follower_name = v_nick where btrim(follower_name) = btrim(v_old);
        update public.follows set following_name = v_nick where btrim(following_name) = btrim(v_old);

        update public.prediction_bets set author = v_nick
         where discord_id = v_did and btrim(author) = btrim(v_old);
        update public.payout_requests set author = v_nick
         where discord_id = v_did and btrim(author) = btrim(v_old);
        update public.signal_follows set follower_name = v_nick
         where discord_id = v_did and btrim(follower_name) = btrim(v_old);
      end if;

      v_updated := v_updated + 1;
    exception when unique_violation then
      v_taken := v_taken + 1;
    when others then
      v_skipped := v_skipped + 1;
    end;
  end loop;

  return jsonb_build_object(
    'ok', true, 'count', v_count, 'updated', v_updated,
    'taken', v_taken, 'skipped', v_skipped
  );
end $$;

revoke all on function public.bot_sync_discord_nicknames(jsonb) from public;
revoke all on function public.bot_sync_discord_nicknames(jsonb) from anon;
revoke all on function public.bot_sync_discord_nicknames(jsonb) from authenticated;
grant execute on function public.bot_sync_discord_nicknames(jsonb) to service_role;

-- =====================================================================
-- v0.12.0 — BloFin OAuth 브로커(Fast API) · 어필리에이트 자동 인증·정산 기반
-- (supabase/v120_blofin_oauth_affiliate.sql 병합)
-- =====================================================================

-- ---------------------------------------------------------------
-- 1) exchange_connections — OAuth 브로커 연동 구분
-- ---------------------------------------------------------------
alter table public.exchange_connections
  add column if not exists auth_type text not null default 'manual';

alter table public.exchange_connections
  add column if not exists oauth_linked_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'exchange_connections_auth_type_check') then
    alter table public.exchange_connections
      add constraint exchange_connections_auth_type_check
      check (auth_type in ('manual', 'oauth'));
  end if;
end $$;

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
        'authType', coalesce(ec.auth_type, 'manual'),
        'oauthLinkedAt', ec.oauth_linked_at,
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

-- ---------------------------------------------------------------
-- 2) blofin_oauth_states — OAuth state (서버 전용)
-- ---------------------------------------------------------------
create table if not exists public.blofin_oauth_states (
  state text primary key check (char_length(state) between 16 and 64),
  discord_id text not null,
  redirect_uri text not null check (char_length(redirect_uri) <= 500),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists blofin_oauth_states_expires_idx
  on public.blofin_oauth_states (expires_at);

alter table public.blofin_oauth_states enable row level security;
-- 정책 없음 = anon/authenticated 접근 불가. Edge Function(service_role)만 읽고 쓴다.
revoke all on table public.blofin_oauth_states from public;
revoke all on table public.blofin_oauth_states from anon;
revoke all on table public.blofin_oauth_states from authenticated;

-- ---------------------------------------------------------------
-- 3) uid_verifications — 어필리에이트 자동 인증 컬럼
-- ---------------------------------------------------------------
alter table public.uid_verifications
  add column if not exists auto_verified boolean not null default false;

alter table public.uid_verifications
  add column if not exists matched_deposit numeric;

alter table public.uid_verifications
  add column if not exists matched_volume numeric;

-- ---------------------------------------------------------------
-- 4) affiliate_auto_verify_uid — service_role 전용 자동 승인 RPC
-- ---------------------------------------------------------------
create or replace function public.affiliate_auto_verify_uid(
  p_discord_id text,
  p_uid text,
  p_deposit numeric default 0,
  p_volume numeric default 0,
  p_nickname text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := btrim(coalesce(p_discord_id, ''));
  v_uid text := btrim(coalesce(p_uid, ''));
  v_nickname text;
  v_now timestamptz := now();
  v_row public.uid_verifications%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if v_discord = '' then
    return jsonb_build_object('ok', false, 'error', 'bad_discord_id');
  end if;
  if v_uid !~ '^[A-Za-z0-9_-]{3,64}$' then
    return jsonb_build_object('ok', false, 'error', 'bad_uid');
  end if;

  select * into v_row
    from public.uid_verifications
   where discord_id = v_discord and exchange = 'blofin';

  v_nickname := coalesce(
    nullif(btrim(coalesce(p_nickname, '')), ''),
    nullif(btrim(coalesce(v_row.requested_nickname, '')), ''),
    'user-' || v_discord
  );
  v_nickname := left(btrim(v_nickname), 40);

  insert into public.uid_verifications as uv (
    discord_id, exchange, uid, status, requested_nickname,
    reviewed_by, reviewed_at, auto_verified, matched_deposit, matched_volume,
    created_at, updated_at
  )
  values (
    v_discord, 'blofin', v_uid, 'verified', v_nickname,
    'blofin-affiliate', v_now, true, greatest(coalesce(p_deposit, 0), 0), greatest(coalesce(p_volume, 0), 0),
    v_now, v_now
  )
  on conflict (discord_id, exchange) do update
    set uid = excluded.uid,
        status = 'verified',
        requested_nickname = excluded.requested_nickname,
        reviewed_by = 'blofin-affiliate',
        reviewed_at = v_now,
        auto_verified = true,
        matched_deposit = excluded.matched_deposit,
        matched_volume = excluded.matched_volume,
        updated_at = v_now
  returning * into v_row;

  insert into public.point_wallets (discord_id, username, points, is_member, updated_at)
  values (v_row.discord_id, left(v_nickname, 40), 0, true, v_now)
  on conflict (discord_id) do update
    set is_member = true,
        updated_at = v_now;

  return jsonb_build_object(
    'ok', true,
    'discord_id', v_row.discord_id,
    'exchange', v_row.exchange,
    'uid', v_row.uid,
    'status', 'verified',
    'auto_verified', true,
    'is_member', true
  );
end $$;

revoke all on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) from public;
revoke all on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) from anon;
revoke all on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) from authenticated;
grant execute on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) to service_role;

-- ---------------------------------------------------------------
-- 5) blofin_affiliate_snapshots — 어드민 실적 대시보드 스냅샷
-- ---------------------------------------------------------------
create table if not exists public.blofin_affiliate_snapshots (
  id bigserial primary key,
  fetched_at timestamptz not null default now(),
  status text not null check (status in ('ready', 'pending_affiliate', 'error')),
  error_code text check (error_code is null or char_length(error_code) <= 40),
  basic jsonb,
  invitees jsonb,
  daily jsonb,
  invitee_count integer not null default 0
);

create index if not exists blofin_affiliate_snapshots_fetched_idx
  on public.blofin_affiliate_snapshots (fetched_at desc);

alter table public.blofin_affiliate_snapshots enable row level security;

drop policy if exists "blofin_affiliate_snapshots_select_operator" on public.blofin_affiliate_snapshots;
create policy "blofin_affiliate_snapshots_select_operator"
  on public.blofin_affiliate_snapshots for select
  to authenticated
  using (public.is_operator());
-- INSERT/UPDATE/DELETE 정책 없음 = service_role(blofin-affiliate Edge Function) 전용.

revoke all on table public.blofin_affiliate_snapshots from anon;
revoke insert, update, delete on table public.blofin_affiliate_snapshots from authenticated;
grant select on table public.blofin_affiliate_snapshots to authenticated;

grant execute on function public.list_exchange_connections() to authenticated;

-- =====================================================================
-- v0.12.2 — 실체결 프라이버시 이중 잠금 (supabase/v122_privacy_and_live_pnl.sql 병합)
-- =====================================================================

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

-- =====================================================================
-- v0.12.2 보안 패치 (supabase/v122_security_patch.sql 병합)
-- =====================================================================

-- =====================================================================
-- v0.12.2 보안 패치 — C1 · H1 · M4 · M8 (읽기 전용 보안 점검 결과 반영)
--
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다(여러 번 실행해도 안전).
-- v122_privacy_and_live_pnl.sql 보다 먼저(또는 같은 배치에서 앞에) 실행한다.
--
-- C1 — user_metadata 신뢰 제거:
--   · current_discord_id()  : auth.identities(provider='discord')의 provider_id / identity_data.sub
--   · current_nickname()    : profiles.nickname (auth.uid() 본인 행) — 신설
--   · is_operator()         : service_role · app_admins(서버 파생 discord_id) ·
--                             이메일 폴백은 auth.users.email_confirmed_at is not null 일 때만
--   · 모든 RLS/RPC 의 `auth.jwt()->'user_metadata'->>'nickname'` → `public.current_nickname()`
-- H1 — BloFin UID 자동 인증 소유 증명 + 중복 차단:
--   · uid_verifications (exchange, uid) where status='verified' 부분 유니크 인덱스
--   · affiliate_auto_verify_uid() : 본인 exchange_connections.uid(검증된 본인 UID)와 일치할 때만
-- M4 — 봇/정산 전용 RPC EXECUTE 회수:
--   · bot_apply_points · bot_sync_wallets · claim_payouts · complete_payout · fail_payout
--     affiliate_auto_verify_uid · bot_sync_discord_nicknames → service_role 전용
--   · resolve_prediction → authenticated, service_role (anon 회수)
-- M8 — profiles.email 클라이언트 UPDATE 차단 트리거 · public_profiles.is_admin = app_admins 기반
-- =====================================================================

-- ---------------------------------------------------------------
-- C1-1) 서버 측 신원 함수
-- ---------------------------------------------------------------
create or replace function public.current_discord_id()
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select nullif((
    select coalesce(
      nullif(btrim(i.identity_data ->> 'provider_id'), ''),
      nullif(btrim(i.identity_data ->> 'sub'), ''),
      nullif(btrim(i.identity_data ->> 'id'), '')
    )
      from auth.identities i
     where i.user_id = auth.uid()
       and lower(i.provider) = 'discord'
     order by i.created_at nulls last
     limit 1
  ), '');
$$;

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

create or replace function public.is_operator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (
    auth.role() = 'service_role'
    or exists (
      select 1 from public.app_admins a
       where a.discord_id = public.current_discord_id()
         and public.current_discord_id() is not null
    )
    or exists (
      select 1 from auth.users u
       where u.id = auth.uid()
         and lower(coalesce(u.email, '')) = 'hwangjunseong970@gmail.com'
         and u.email_confirmed_at is not null
    )
  )
$$;

grant execute on function public.current_discord_id() to anon, authenticated;
grant execute on function public.current_nickname() to anon, authenticated;
grant execute on function public.is_operator() to anon, authenticated;

-- ---------------------------------------------------------------
-- M8) profiles.email 불변 트리거 + 공개 프로필 뷰 (app_admins 기반 is_admin)
-- ---------------------------------------------------------------
create or replace function public.guard_profiles_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'service_role' and new.email is distinct from old.email then
    new.email := old.email;
  end if;
  return new;
end $$;

drop trigger if exists profiles_guard_email on public.profiles;
create trigger profiles_guard_email
  before update on public.profiles
  for each row execute function public.guard_profiles_email();

create or replace view public.public_profiles
  with (security_invoker = false) as
  select
    p.id,
    p.nickname,
    p.avatar_url,
    exists (
      select 1
        from public.app_admins a
       where a.discord_id = coalesce(
         nullif(btrim(i.identity_data ->> 'provider_id'), ''),
         nullif(btrim(i.identity_data ->> 'sub'), '')
       )
    ) as is_admin,
    p.created_at,
    coalesce(pw.is_member, false) as is_member,
    coalesce(p.hide_verified_trades, false) as hide_verified_trades
  from public.profiles p
  left join lateral (
    select i1.identity_data
      from auth.identities i1
     where i1.user_id = p.id and lower(i1.provider) = 'discord'
     order by i1.created_at nulls last
     limit 1
  ) i on true
  left join public.point_wallets pw
    on pw.discord_id = coalesce(
         nullif(btrim(i.identity_data ->> 'provider_id'), ''),
         nullif(btrim(i.identity_data ->> 'sub'), '')
       );
grant select on public.public_profiles to anon, authenticated;

-- ---------------------------------------------------------------
-- C1-2) RLS 정책 — JWT nickname 클레임 → profiles.nickname (current_nickname)
-- ---------------------------------------------------------------
drop policy if exists "feed_items_insert_authenticated" on public.feed_items;
create policy "feed_items_insert_authenticated"
  on public.feed_items for insert
  to authenticated
  with check (
    btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    and (author_is_admin = false or public.is_operator())
  );

drop policy if exists "feed_items_update_own_signal" on public.feed_items;
create policy "feed_items_update_own_signal"
  on public.feed_items for update
  to authenticated
  using (
    kind = 'signal'
    and btrim(coalesce(public.current_nickname(), '')) = btrim(author)
  )
  with check (
    kind = 'signal'
    and btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    and (author_is_admin = false or public.is_operator())
  );

-- v122 프라이버시 정책도 current_nickname 기준으로 다시 만든다.
drop policy if exists "feed_items_select_public" on public.feed_items;
create policy "feed_items_select_public"
  on public.feed_items for select
  to anon, authenticated
  using (
    not coalesce(is_verified_trade, false)
    or btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    or not public.author_hides_verified_trades(author)
  );

drop policy if exists "feed_comments_insert_authenticated" on public.feed_comments;
create policy "feed_comments_insert_authenticated"
  on public.feed_comments for insert
  to authenticated
  with check (
    btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    and (author_is_admin = false or public.is_operator())
  );

drop policy if exists "feed_comments_delete_own_or_admin" on public.feed_comments;
create policy "feed_comments_delete_own_or_admin"
  on public.feed_comments for delete
  to authenticated
  using (
    btrim(coalesce(public.current_nickname(), '')) = btrim(author)
    or public.is_operator()
  );

drop policy if exists "follows_insert_own" on public.follows;
create policy "follows_insert_own"
  on public.follows for insert
  to authenticated
  with check (btrim(coalesce(public.current_nickname(), '')) = btrim(follower_name));

drop policy if exists "follows_delete_own" on public.follows;
create policy "follows_delete_own"
  on public.follows for delete
  to authenticated
  using (btrim(coalesce(public.current_nickname(), '')) = btrim(follower_name));

-- ---------------------------------------------------------------
-- C1-3) RPC — 닉네임·신원을 서버 값(profiles.nickname)에서만 읽는다
-- ---------------------------------------------------------------
create or replace function public.place_prediction_bet(
  p_prediction_id uuid,
  p_side text,
  p_amount integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := public.current_discord_id();
  v_pred public.predictions%rowtype;
  v_wallet public.point_wallets%rowtype;
  v_username text;
  v_bet_id uuid;
begin
  if v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  if p_side is null or p_side not in ('yes', 'no') then
    return jsonb_build_object('ok', false, 'error', 'bad_side');
  end if;
  if p_amount is null or p_amount < 100 then
    return jsonb_build_object('ok', false, 'error', 'min_amount', 'min', 100);
  end if;

  select * into v_pred from public.predictions where id = p_prediction_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_pred.status <> 'open' or v_pred.closes_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'closed');
  end if;

  v_username := coalesce(nullif(public.current_nickname(), ''), 'user-' || v_discord);
  insert into public.point_wallets (discord_id, username)
  values (v_discord, left(v_username, 40))
  on conflict (discord_id) do nothing;

  select * into v_wallet from public.point_wallets where discord_id = v_discord for update;
  if v_wallet.points < p_amount then
    return jsonb_build_object('ok', false, 'error', 'insufficient', 'points', v_wallet.points);
  end if;

  update public.point_wallets
     set points = points - p_amount, updated_at = now()
   where discord_id = v_discord;

  if p_side = 'yes' then
    update public.predictions set yes_pool = yes_pool + p_amount
     where id = p_prediction_id returning * into v_pred;
  else
    update public.predictions set no_pool = no_pool + p_amount
     where id = p_prediction_id returning * into v_pred;
  end if;

  insert into public.prediction_bets (prediction_id, discord_id, author, side, amount)
  values (p_prediction_id, v_discord, v_wallet.username, p_side, p_amount)
  returning id into v_bet_id;

  return jsonb_build_object(
    'ok', true,
    'bet_id', v_bet_id,
    'points', v_wallet.points - p_amount,
    'yes_pool', v_pred.yes_pool,
    'no_pool', v_pred.no_pool
  );
end $$;

create or replace function public.claim_daily_mission(p_mission_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := public.current_discord_id();
  v_key text := lower(btrim(coalesce(p_mission_key, '')));
  v_day date := (now() at time zone 'Asia/Seoul')::date;
  v_start timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  v_username text;
  v_points integer := 500;
  v_done boolean := false;
  v_label text;
  v_balance integer;
  v_tx uuid;
  v_claimed integer;
begin
  if v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;
  if v_key not in ('predict', 'feed') then
    return jsonb_build_object('ok', false, 'error', 'bad_mission');
  end if;

  v_username := coalesce(nullif(public.current_nickname(), ''), 'user-' || v_discord);

  if v_key = 'predict' then
    select exists (
      select 1 from public.prediction_bets pb
       where pb.discord_id = v_discord
         and pb.created_at >= v_start
    ) into v_done;
    v_label := '5분 예측 1회 참여';
  else
    select exists (
      select 1 from public.feed_items fi
       where fi.kind in ('signal', 'poll')
         and fi.created_at >= v_start
         and btrim(fi.author) = btrim(v_username)
    ) into v_done;
    v_label := '타점 또는 투표 1회';
  end if;

  if not v_done then
    return jsonb_build_object('ok', false, 'error', 'not_completed', 'mission', v_key, 'day', v_day);
  end if;

  insert into public.point_wallets (discord_id, username)
  values (v_discord, left(v_username, 40))
  on conflict (discord_id) do nothing;

  insert into public.daily_mission_claims (discord_id, mission_key, claim_day, points)
  values (v_discord, v_key, v_day, v_points)
  on conflict (discord_id, mission_key, claim_day) do nothing;
  get diagnostics v_claimed = row_count;
  if v_claimed = 0 then
    return jsonb_build_object('ok', false, 'error', 'already_claimed', 'mission', v_key, 'day', v_day, 'points', v_points);
  end if;

  update public.point_wallets
     set points = points + v_points, updated_at = now()
   where discord_id = v_discord
   returning points into v_balance;

  insert into public.point_transactions (discord_id, amount, kind, reason, ref_id)
  values (v_discord, v_points, 'daily_mission', v_label, v_key || ':' || v_day::text)
  returning id into v_tx;

  return jsonb_build_object(
    'ok', true,
    'mission', v_key,
    'day', v_day,
    'points', v_points,
    'balance', v_balance,
    'tx_id', v_tx
  );
end $$;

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

grant execute on function public.claim_daily_mission(text) to authenticated;
grant execute on function public.follow_signal(uuid) to authenticated;
grant execute on function public.unfollow_signal(uuid) to authenticated;
grant execute on function public.signal_follow_counts(uuid[]) to anon, authenticated;
grant execute on function public.submit_uid_verification(text, text) to authenticated;

-- ---------------------------------------------------------------
-- H1) BloFin UID 자동 인증 — 소유 증명 + 중복 인증 차단
-- ---------------------------------------------------------------
create unique index if not exists uid_verifications_exchange_uid_verified_idx
  on public.uid_verifications (exchange, uid)
  where status = 'verified';

create or replace function public.affiliate_auto_verify_uid(
  p_discord_id text,
  p_uid text,
  p_deposit numeric default 0,
  p_volume numeric default 0,
  p_nickname text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_discord text := btrim(coalesce(p_discord_id, ''));
  v_uid text := btrim(coalesce(p_uid, ''));
  v_nickname text;
  v_now timestamptz := now();
  v_row public.uid_verifications%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if v_discord = '' then
    return jsonb_build_object('ok', false, 'error', 'bad_discord_id');
  end if;
  if v_uid !~ '^[A-Za-z0-9_-]{3,64}$' then
    return jsonb_build_object('ok', false, 'error', 'bad_uid');
  end if;

  -- v0.12.2 (H1) — BloFin API 키/OAuth 로 검증된 본인 UID 와 제출 UID 가 같을 때만 통과.
  if not exists (
    select 1
      from public.exchange_connections ec
     where ec.discord_id = v_discord
       and ec.exchange = 'blofin'
       and ec.status = 'connected'
       and btrim(coalesce(ec.uid, '')) = v_uid
  ) then
    return jsonb_build_object('ok', false, 'error', 'uid_mismatch');
  end if;

  select * into v_row
    from public.uid_verifications
   where discord_id = v_discord and exchange = 'blofin';

  v_nickname := coalesce(
    nullif(btrim(coalesce(p_nickname, '')), ''),
    nullif(btrim(coalesce(v_row.requested_nickname, '')), ''),
    'user-' || v_discord
  );
  v_nickname := left(btrim(v_nickname), 40);

  begin
    insert into public.uid_verifications as uv (
      discord_id, exchange, uid, status, requested_nickname,
      reviewed_by, reviewed_at, auto_verified, matched_deposit, matched_volume,
      created_at, updated_at
    )
    values (
      v_discord, 'blofin', v_uid, 'verified', v_nickname,
      'blofin-affiliate', v_now, true, greatest(coalesce(p_deposit, 0), 0), greatest(coalesce(p_volume, 0), 0),
      v_now, v_now
    )
    on conflict (discord_id, exchange) do update
      set uid = excluded.uid,
          status = 'verified',
          requested_nickname = excluded.requested_nickname,
          reviewed_by = 'blofin-affiliate',
          reviewed_at = v_now,
          auto_verified = true,
          matched_deposit = excluded.matched_deposit,
          matched_volume = excluded.matched_volume,
          updated_at = v_now
    returning * into v_row;
  exception when unique_violation then
    -- 이미 다른 계정이 인증한 UID — 중복 인증 차단(열거 방지용 단일 코드).
    return jsonb_build_object('ok', false, 'error', 'uid_unavailable');
  end;

  insert into public.point_wallets (discord_id, username, points, is_member, updated_at)
  values (v_row.discord_id, left(v_nickname, 40), 0, true, v_now)
  on conflict (discord_id) do update
    set is_member = true,
        updated_at = v_now;

  return jsonb_build_object(
    'ok', true,
    'discord_id', v_row.discord_id,
    'exchange', v_row.exchange,
    'uid', v_row.uid,
    'status', 'verified',
    'auto_verified', true,
    'is_member', true
  );
end $$;

-- ---------------------------------------------------------------
-- M4) 봇/정산 전용 RPC EXECUTE 회수
-- ---------------------------------------------------------------
revoke all on function public.bot_apply_points(text, integer, integer, text, boolean, boolean) from public, anon, authenticated;
revoke all on function public.bot_sync_wallets(jsonb) from public, anon, authenticated;
revoke all on function public.claim_payouts(integer) from public, anon, authenticated;
revoke all on function public.complete_payout(uuid, text) from public, anon, authenticated;
revoke all on function public.fail_payout(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) from public, anon, authenticated;
revoke all on function public.bot_sync_discord_nicknames(jsonb) from public, anon, authenticated;

grant execute on function public.bot_apply_points(text, integer, integer, text, boolean, boolean) to service_role;
grant execute on function public.bot_sync_wallets(jsonb) to service_role;
grant execute on function public.claim_payouts(integer) to service_role;
grant execute on function public.complete_payout(uuid, text) to service_role;
grant execute on function public.fail_payout(uuid, text, boolean) to service_role;
grant execute on function public.affiliate_auto_verify_uid(text, text, numeric, numeric, text) to service_role;
grant execute on function public.bot_sync_discord_nicknames(jsonb) to service_role;

revoke all on function public.resolve_prediction(uuid, text) from public, anon;
grant execute on function public.resolve_prediction(uuid, text) to authenticated, service_role;

-- =====================================================================
-- v0.13.0 — 보안 마무리 (M2 · M3 · M7 · anon RPC EXECUTE 회수) 병합
--   (supabase/v130_security_hardening.sql — 앞선 point_wallets_select_public 정책·
--    anon grant 를 이 섹션이 덮어쓴다)
-- =====================================================================
-- =====================================================================
-- v0.13.0 — 보안 마무리 (M2 · M3 · M7 · anon RPC EXECUTE 회수)
--
-- Supabase 대시보드 → SQL Editor 또는 Management API 로 한 번 실행한다
-- (여러 번 실행해도 안전 · v122_privacy_and_live_pnl.sql / v122_security_patch.sql 뒤에 실행).
--
-- M2 — Edge Function 공용 Rate Limit 저장소:
--   · public.edge_rate_limits (bucket PK, window_start, count, updated_at) — RLS ON, 정책 없음
--   · public.edge_rate_limit_hit(p_bucket, p_window_seconds, p_limit) → jsonb
--       { ok, allowed, count, limit, remaining, retry_after, reset_at }
--     · service_role 전용(EXECUTE 회수: public, anon, authenticated)
--     · 고정 윈도우 카운터(원자적 upsert) — Edge Function 콜드 스타트에도 유지
--     · 오래된 행(1일 초과)은 가끔 정리
--
-- M3 — 푸시 폭탄 방어(DB 쪽):
--   · feed_items (author, created_at desc) 인덱스
--   · notify_feed_push(): 작성자별 15초 쿨다운 · 1시간 12건 · 하루(KST) 40건 초과 시
--     발송 생략(INSERT 자체는 막지 않음). send-push 호출에 tag·kind·author 도 함께 싣는다.
--     (send-push Edge Function 쪽에서도 중복·쿨다운·상한을 다시 검사하고 429 를 돌려준다.)
--
-- M7 — point_wallets 공개 SELECT 축소:
--   · point_wallets_select_public(using true, anon) 제거 → point_wallets_select_own:
--     authenticated 본인 행(current_discord_id()) 또는 운영자(is_operator())만
--   · anon SELECT 권한 회수 (public_profiles 뷰는 뷰 소유자 권한으로 계속 같은 값 제공)
--   · 랭킹용 최소 필드 공개 뷰 public.public_point_leaderboard
--     (rank, username, points, is_member — discord_id·has_tag 등 내부 컬럼 없음, 상위 200명)
--
-- anon RPC EXECUTE 회수 — 로그인 필수 RPC 는 authenticated(+service_role) 전용:
--   set_trade_privacy · follow_signal · unfollow_signal · place_prediction_bet ·
--   claim_daily_mission · request_sol_payout · submit_uid_verification ·
--   review_uid_verification · save_exchange_connection · list_exchange_connections ·
--   disconnect_exchange_connection
--   (현재_discord_id/current_nickname/is_operator · signal_follow_counts ·
--    recent_prediction_bets · update_client_mode · mask_exchange_key 는 공개 유지)
-- =====================================================================

-- ---------------------------------------------------------------
-- M2) edge_rate_limits + edge_rate_limit_hit()
-- ---------------------------------------------------------------
create table if not exists public.edge_rate_limits (
  bucket text primary key,
  window_start timestamptz not null default now(),
  count integer not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists edge_rate_limits_updated_idx
  on public.edge_rate_limits (updated_at);

alter table public.edge_rate_limits enable row level security;
revoke all on table public.edge_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on table public.edge_rate_limits to service_role;

comment on table public.edge_rate_limits is
  'v0.13.0 (M2) — Edge Function 공용 고정 윈도우 Rate Limit 카운터. service_role 전용.';

create or replace function public.edge_rate_limit_hit(
  p_bucket text,
  p_window_seconds integer,
  p_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_window integer := greatest(1, least(coalesce(p_window_seconds, 60), 86400));
  v_limit integer := greatest(1, least(coalesce(p_limit, 60), 100000));
  v_bucket text := btrim(coalesce(p_bucket, ''));
  v_row public.edge_rate_limits%rowtype;
  v_reset timestamptz;
  v_retry integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if v_bucket = '' or char_length(v_bucket) > 160 then
    return jsonb_build_object('ok', false, 'error', 'bad_bucket');
  end if;

  insert into public.edge_rate_limits as rl (bucket, window_start, count, updated_at)
  values (v_bucket, v_now, 1, v_now)
  on conflict (bucket) do update
    set window_start = case
          when rl.window_start <= v_now - make_interval(secs => v_window) then v_now
          else rl.window_start
        end,
        count = case
          when rl.window_start <= v_now - make_interval(secs => v_window) then 1
          else rl.count + 1
        end,
        updated_at = v_now
  returning * into v_row;

  v_reset := v_row.window_start + make_interval(secs => v_window);
  v_retry := greatest(1, ceil(extract(epoch from (v_reset - v_now)))::integer);

  if v_row.count = 1 and random() < 0.02 then
    delete from public.edge_rate_limits where updated_at < v_now - interval '1 day';
  end if;

  return jsonb_build_object(
    'ok', true,
    'allowed', v_row.count <= v_limit,
    'count', v_row.count,
    'limit', v_limit,
    'remaining', greatest(v_limit - v_row.count, 0),
    'retry_after', case when v_row.count > v_limit then v_retry else 0 end,
    'reset_at', v_reset
  );
end $$;

revoke all on function public.edge_rate_limit_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.edge_rate_limit_hit(text, integer, integer) to service_role;

-- ---------------------------------------------------------------
-- M3) 푸시 폭탄 방어 — notify_feed_push() 작성자별 쿨다운 + 시간/하루 상한
-- ---------------------------------------------------------------
create index if not exists feed_items_author_created_idx
  on public.feed_items (author, created_at desc);

create or replace function public.notify_feed_push()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  v_key text;
  v_title text;
  v_body text;
  v_exclude uuid;
  v_inst text;
  v_side text;
  v_now timestamptz := now();
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  v_author text;
  v_recent integer := 0;
  v_hour integer := 0;
  v_today integer := 0;
begin
  v_author := btrim(coalesce(new.author, ''));
  if new.kind not in ('signal', 'chat') then
    return new;
  end if;
  -- 실체결 타점은 전체 푸시에서 제외 — blofin-sync Edge Function 이 팔로워 기기에만 보낸다(v0.11.0).
  if coalesce(new.is_verified_trade, false) then
    return new;
  end if;

  -- v0.13.0 (M3) — 작성자별 푸시 폭탄 방어(연타·도배 시 알림 생략, INSERT 는 그대로 허용):
  --   · 같은 작성자가 15초 안에 두 번째 이상 글을 쓰면 푸시하지 않는다.
  --   · 1시간 12건 · 하루(KST) 40건을 넘기면 푸시하지 않는다.
  select count(*) filter (where created_at > v_now - interval '15 seconds'),
         count(*) filter (where created_at > v_now - interval '1 hour'),
         count(*) filter (where created_at >= v_day_start)
    into v_recent, v_hour, v_today
    from public.feed_items
   where btrim(coalesce(author, '')) = v_author
     and kind in ('signal', 'chat')
     and not coalesce(is_verified_trade, false)
     and created_at >= least(v_day_start, v_now - interval '1 hour');
  if v_recent > 1 or v_hour > 12 or v_today > 40 then
    return new;
  end if;

  select decrypted_secret into v_key
    from vault.decrypted_secrets
   where name = 'send_push_service_key'
   limit 1;
  if v_key is null or btrim(v_key) = '' then
    return new;
  end if;

  -- 글쓴이 본인 기기에는 보내지 않는다 (닉네임 → 계정)
  select id into v_exclude
    from public.profiles
   where btrim(coalesce(nickname, '')) = v_author
   limit 1;

  if new.kind = 'signal' then
    v_title := '새 타점';
    v_inst := replace(coalesce(new.inst_id, ''), '-USDT-SWAP', '');
    v_side := case new.side when 'long' then '롱' when 'short' then '숏' else '' end;
    v_body := btrim(coalesce(new.author, '') || ' 님이 ' || v_inst || ' ' || v_side || ' 타점을 공유했어요');
  else
    v_title := case when v_author = '' then '새 채팅' else v_author end;
    v_body := case
                when new.text is not null and btrim(new.text) <> '' then left(btrim(new.text), 120)
                when new.image_url is not null then '사진을 보냈어요'
                else '새 메시지'
              end;
  end if;

  perform net.http_post(
    url := 'https://egvgrjrfirkoegvscohw.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_key
    ),
    body := jsonb_build_object(
      'title', v_title,
      'body', v_body,
      'tag', 'feed-' || new.id::text,
      'excludeUserId', v_exclude,
      'kind', new.kind,
      'author', v_author,
      'record', to_jsonb(new)
    ),
    timeout_milliseconds := 5000
  );

  return new;
end
$fn$;

drop trigger if exists feed_items_send_push on public.feed_items;
create trigger feed_items_send_push
  after insert on public.feed_items
  for each row
  execute function public.notify_feed_push();

-- ---------------------------------------------------------------
-- M7) point_wallets 공개 SELECT 축소 + 최소 필드 랭킹 뷰
-- ---------------------------------------------------------------
drop policy if exists "point_wallets_select_public" on public.point_wallets;
drop policy if exists "point_wallets_select_own" on public.point_wallets;
create policy "point_wallets_select_own"
  on public.point_wallets for select
  to authenticated
  using (
    discord_id = coalesce(public.current_discord_id(), '')
    or public.is_operator()
  );

-- anon 은 지갑 행 자체를 읽을 수 없다(권한 회수). public_profiles 뷰는 뷰 소유자 권한으로
-- point_wallets.is_member 만 계속 내보낸다. authenticated 는 RLS 로 본인 행만 읽는다.
revoke select on table public.point_wallets from anon;
grant select on table public.point_wallets to authenticated;

create or replace view public.public_point_leaderboard
  with (security_invoker = false) as
  select
    row_number() over (order by l.points desc, l.updated_at asc)::integer as rank,
    l.username,
    l.points,
    l.is_member
  from (
    select
      btrim(coalesce(username, '')) as username,
      points,
      is_member,
      updated_at
    from public.point_wallets
    where discord_id <> 'groon_house'
      and points > 0
    order by points desc, updated_at asc
    limit 200
  ) l
  order by rank;

grant select on public.public_point_leaderboard to anon, authenticated;

-- ---------------------------------------------------------------
-- anon RPC EXECUTE 회수 — 로그인 필수 RPC 는 authenticated 전용
-- (Supabase 기본 권한이 anon 에 붙어 있어 revoke ... from public 만으로는 부족하다)
-- ---------------------------------------------------------------
revoke execute on function public.set_trade_privacy(boolean) from public, anon;
revoke execute on function public.follow_signal(uuid) from public, anon;
revoke execute on function public.unfollow_signal(uuid) from public, anon;
revoke execute on function public.place_prediction_bet(uuid, text, integer) from public, anon;
revoke execute on function public.claim_daily_mission(text) from public, anon;
revoke execute on function public.request_sol_payout(text, integer) from public, anon;
revoke execute on function public.submit_uid_verification(text, text) from public, anon;
revoke execute on function public.review_uid_verification(text, boolean) from public, anon;
revoke execute on function public.save_exchange_connection(text, text, text, text) from public, anon;
revoke execute on function public.list_exchange_connections() from public, anon;
revoke execute on function public.disconnect_exchange_connection(text) from public, anon;

grant execute on function public.set_trade_privacy(boolean) to authenticated, service_role;
grant execute on function public.follow_signal(uuid) to authenticated, service_role;
grant execute on function public.unfollow_signal(uuid) to authenticated, service_role;
grant execute on function public.place_prediction_bet(uuid, text, integer) to authenticated, service_role;
grant execute on function public.claim_daily_mission(text) to authenticated, service_role;
grant execute on function public.request_sol_payout(text, integer) to authenticated, service_role;
grant execute on function public.submit_uid_verification(text, text) to authenticated, service_role;
grant execute on function public.review_uid_verification(text, boolean) to authenticated, service_role;
grant execute on function public.save_exchange_connection(text, text, text, text) to authenticated, service_role;
grant execute on function public.list_exchange_connections() to authenticated, service_role;
grant execute on function public.disconnect_exchange_connection(text) to authenticated, service_role;

-- =====================================================================
-- v0.14.0 — BloFin API 4종 기반 (supabase/v140_blofin_api.sql 병합)
-- =====================================================================
--
--  1) exchange_connections — 서버 증분 체결 알림 추적 컬럼
--       · last_notified_fill_id : 마지막으로 팔로워/본인에게 푸시한 BloFin tradeId
--       · last_notified_fill_ts : 그 체결의 ts (ms) — 같은 ms 의 다른 체결도 놓치지 않게
--       · last_fill_notified_at : 마지막 알림 시각
--       · blofin-sync Edge Function(service_role)만 갱신한다. 고유 제약은 기존 그대로.
--  2) blofin_demo_accounts — BloFin Demo Trading API 키(선택형) 암호문 보관
--       · 실제 데모 API(https://demo-trading-openapi.blofin.com) 호출은 blofin-demo
--         Edge Function 이 서명한다. RLS ON · 정책 없음 · anon/authenticated 권한 회수.
--  3) 주간 실체결 수익왕 집계용 부분 인덱스
--       · feed_items (created_at desc) where is_verified_trade and exchange_fill_id is not null
--       · 숨김 설정 유저의 실체결은 기존 feed_items_select_public RLS(v122)가
--         anon/다른 유저에게 이미 0건 노출한다 — 뷰/RPC 추가 노출 없음.
-- =====================================================================

-- ---------------------------------------------------------------
-- 1) exchange_connections — 증분 체결 알림 추적
-- ---------------------------------------------------------------
alter table public.exchange_connections
  add column if not exists last_notified_fill_id text;

alter table public.exchange_connections
  add column if not exists last_notified_fill_ts bigint;

alter table public.exchange_connections
  add column if not exists last_fill_notified_at timestamptz;

comment on column public.exchange_connections.last_notified_fill_id is
  'v0.14.0 — blofin-sync 증분 체결 알림: 마지막으로 푸시한 BloFin tradeId (중복 알림 0건).';

-- ---------------------------------------------------------------
-- 2) blofin_demo_accounts — BloFin 데모 API 자격증명 (서버 전용 · AES-256-GCM 암호문)
-- ---------------------------------------------------------------
create table if not exists public.blofin_demo_accounts (
  discord_id text primary key,
  credentials_enc text not null check (char_length(credentials_enc) between 24 and 8000),
  key_label text check (key_label is null or char_length(key_label) <= 40),
  uid text check (uid is null or char_length(uid) <= 64),
  status text not null default 'connected' check (status in ('connected', 'disconnected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.blofin_demo_accounts enable row level security;
-- 정책 없음 = anon/authenticated 접근 불가. Edge Function(service_role)만 읽고 쓴다.
revoke all on table public.blofin_demo_accounts from public;
revoke all on table public.blofin_demo_accounts from anon;
revoke all on table public.blofin_demo_accounts from authenticated;
grant select, insert, update, delete on table public.blofin_demo_accounts to service_role;

comment on table public.blofin_demo_accounts is
  'v0.14.0 — BloFin 데모 트레이딩 API 자격증명(AES-256-GCM 암호문). blofin-demo Edge Function service_role 전용.';

-- ---------------------------------------------------------------
-- 3) 주간 실체결 수익왕 — 부분 인덱스
-- ---------------------------------------------------------------
create index if not exists feed_items_verified_weekly_idx
  on public.feed_items (created_at desc)
  where is_verified_trade = true and exchange_fill_id is not null;

-- =====================================================================
-- v0.16.5 — 홈 화면 웹앱(PWA) 추가 1회 보상 (supabase/v165_pwa_install_bonus.sql 병합)
-- =====================================================================
create table if not exists public.pwa_install_claims (
  discord_id text primary key check (char_length(btrim(discord_id)) between 1 and 64),
  user_id uuid not null,
  points integer not null default 5000 check (points > 0),
  created_at timestamptz not null default now()
);
create unique index if not exists pwa_install_claims_user_idx
  on public.pwa_install_claims (user_id);

alter table public.pwa_install_claims enable row level security;

drop policy if exists "pwa_install_claims_select_own" on public.pwa_install_claims;
create policy "pwa_install_claims_select_own"
  on public.pwa_install_claims for select
  to authenticated
  using (
    discord_id = coalesce(public.current_discord_id(), '')
    or user_id = auth.uid()
  );

revoke all on table public.pwa_install_claims from public, anon, authenticated;
grant select on table public.pwa_install_claims to authenticated;
grant select, insert, update, delete on table public.pwa_install_claims to service_role;

create or replace function public.claim_pwa_install_bonus()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_discord text := public.current_discord_id();
  v_points integer := 5000;
  v_identity_count integer := 0;
  v_username text;
  v_balance integer;
  v_tx uuid;
  v_claimed integer;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_logged_in');
  end if;

  select count(*)
    into v_identity_count
    from auth.identities i
   where i.user_id = v_uid
     and lower(i.provider) = 'discord'
     and coalesce(
           nullif(btrim(i.identity_data ->> 'provider_id'), ''),
           nullif(btrim(i.identity_data ->> 'sub'), ''),
           nullif(btrim(i.identity_data ->> 'id'), '')
         ) is not null;

  if v_identity_count = 0 or v_discord is null then
    return jsonb_build_object('ok', false, 'error', 'not_discord_identity');
  end if;

  if exists (
    select 1
      from public.pwa_install_claims c
     where c.discord_id = v_discord
        or c.user_id = v_uid
  ) then
    return jsonb_build_object('ok', false, 'error', 'already_claimed', 'points', v_points);
  end if;

  v_username := coalesce(nullif(public.current_nickname(), ''), 'user-' || right(v_discord, 6));
  insert into public.point_wallets (discord_id, username)
  values (v_discord, left(v_username, 40))
  on conflict (discord_id) do nothing;

  insert into public.pwa_install_claims (discord_id, user_id, points)
  values (v_discord, v_uid, v_points)
  on conflict do nothing;
  get diagnostics v_claimed = row_count;
  if v_claimed = 0 then
    return jsonb_build_object('ok', false, 'error', 'already_claimed', 'points', v_points);
  end if;

  update public.point_wallets
     set points = points + v_points, updated_at = now()
   where discord_id = v_discord
  returning points into v_balance;

  insert into public.point_transactions (discord_id, amount, kind, reason, ref_id)
  values (v_discord, v_points, 'pwa_install', '홈 화면 웹앱 추가 보상', 'pwa_install')
  returning id into v_tx;

  return jsonb_build_object('ok', true, 'points', v_points, 'balance', v_balance, 'tx_id', v_tx);
end $$;

revoke all on function public.claim_pwa_install_bonus() from public, anon;
grant execute on function public.claim_pwa_install_bonus() to authenticated, service_role;

-- =====================================================================
-- v0.18.0 — 알파엑스(AlphaX) A97KvA UID 인증 (supabase/v180_alphax_uid_verify.sql 병합)
-- =====================================================================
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
