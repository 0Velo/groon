-- =====================================================================
-- v0.16.4 — 닉네임 길이 제한 12자 → 32자 완화 (Discord 최대치)
--
--  · profiles.nickname · feed_items.author · feed_comments.author ·
--    follows.follower_name/following_name · feed_items.reply_to_author
--    CHECK 제약을 1..32자로 확장한다.
--  · bot_sync_discord_nicknames(p_rows) 의 정규화를 trim → 32자 → trim 으로
--    바꿔 앱 normalizeNickname(NICKNAME_MAX = 32)과 같은 규칙을 쓴다.
--
-- Supabase 대시보드 → SQL Editor 또는 Management API 로 한 번 실행한다
-- (여러 번 실행해도 안전).
-- =====================================================================

-- ---------------------------------------------------------------
-- 1) 닉네임을 담는 컬럼 CHECK 제약 12/16자 → 32자
-- ---------------------------------------------------------------
do $$
declare
  c record;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.profiles'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%nickname%'
  loop
    execute format('alter table public.profiles drop constraint %I', c.conname);
  end loop;
  for c in
    select conname from pg_constraint
     where conrelid = 'public.feed_items'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%btrim(author)%'
  loop
    execute format('alter table public.feed_items drop constraint %I', c.conname);
  end loop;
  for c in
    select conname from pg_constraint
     where conrelid = 'public.feed_items'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%reply_to_author%'
  loop
    execute format('alter table public.feed_items drop constraint %I', c.conname);
  end loop;
  for c in
    select conname from pg_constraint
     where conrelid = 'public.feed_comments'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%btrim(author)%'
  loop
    execute format('alter table public.feed_comments drop constraint %I', c.conname);
  end loop;
  for c in
    select conname from pg_constraint
     where conrelid = 'public.follows'::regclass
       and contype = 'c'
       and (pg_get_constraintdef(oid) ilike '%follower_name%'
            or pg_get_constraintdef(oid) ilike '%following_name%')
       and pg_get_constraintdef(oid) not ilike '%<>%'
  loop
    execute format('alter table public.follows drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.profiles
  add constraint profiles_nickname_check check (char_length(btrim(nickname)) between 1 and 32);

alter table public.feed_items
  add constraint feed_items_author_check check (char_length(btrim(author)) between 1 and 32);

alter table public.feed_items
  add constraint feed_items_reply_to_author_check check (reply_to_author is null or char_length(reply_to_author) <= 32);

alter table public.feed_comments
  add constraint feed_comments_author_check check (char_length(btrim(author)) between 1 and 32);

alter table public.follows
  add constraint follows_follower_name_check check (char_length(btrim(follower_name)) between 1 and 32);

alter table public.follows
  add constraint follows_following_name_check check (char_length(btrim(following_name)) between 1 and 32);

-- ---------------------------------------------------------------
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
