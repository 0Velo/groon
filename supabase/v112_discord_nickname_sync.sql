-- =====================================================================
-- v0.11.2 — 디스코드 닉네임 자동 동기화
--
-- 디스코드에서 닉네임(서버 별명·글로벌 표시 이름)을 바꾸면 그룬 앱의
-- 닉네임도 자동으로 따라 바뀌게 한다.
--
--  1) 봇 → Supabase : bot_sync_discord_nicknames(p_rows)
--       p_rows = [{ "discord_id": "...", "nickname": "32자 이내 표시 이름" }, ...]
--       service_role 전용(security definer).
--       · discord_id(provider_id / sub)로 auth.users 를 찾아
--         profiles.nickname 과 auth.users.raw_user_meta_data.nickname,
--         custom_claims.global_name 을 함께 최신 이름으로 바꾼다.
--       · 다른 프로필이 같은 닉네임(대소문자 무시)을 쓰면 기존 이름을 유지한다.
--       · 과거 글(feed_items) · 댓글(feed_comments) · 팔로우(follows) ·
--         예측/환전 기록의 작성자 이름도 새 닉네임으로 함께 옮긴다.
--         (JWT 닉네임 = author 인 RLS·팔로우 관계가 끊기지 않도록)
--  2) feed_items_guard_update 트리거 — service_role(봇 RPC)만 author 변경 허용.
--     일반 로그인 사용자는 여전히 작성자(author)를 바꿀 수 없다.
--
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다(여러 번 실행해도 안전).
-- =====================================================================

-- ---------------------------------------------------------------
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
