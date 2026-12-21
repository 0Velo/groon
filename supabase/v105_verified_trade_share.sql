-- =====================================================================
-- v0.11.0 — 실체결 1탭 공유 · 실체결 랭킹 · 팔로워 전용 웹 푸시
--
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다(여러 번 실행해도 안전).
--
-- 1) feed_items — 동일 거래소 체결(exchange_fill_id) 중복 게시 방지
--    · 실체결(is_verified_trade = true) 행에만 부분 유니크 인덱스를 건다.
--    · blofin-sync Edge Function(service_role)이 실제 BloFin 포지션·체결을
--      재조회해 넣고, 같은 체결을 두 번 올리면 23505 로 막힌다.
-- 2) notify_feed_push() — 실체결 타점은 전체 구독자 푸시에서 제외
--    · 일반 타점·채팅은 기존처럼 전체 구독자에게 푸시를 보낸다.
--    · 실체결 타점은 blofin-sync 가 '작성자를 팔로우한 유저'의 기기에게만
--      `[실체결] {닉네임}님이 {종목} {롱/숏} 타점을 공유했어요` 로 보낸다.
--      (그러지 않으면 전체 푸시 트리거와 팔로워 푸시가 두 번 겹친다.)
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

  -- v0.11.0 — 실체결 타점은 팔로워 전용 푸시(blofin-sync)가 보낸다.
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
