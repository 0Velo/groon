-- =====================================================================
-- v0.9.4 좋아요(feed_likes) 중복 방지 하드닝
--
-- schema.sql 의 feed_likes 는 이미 `primary key (item_id, user_id)` 라서
-- 정상 적용된 DB 에는 같은 사람의 좋아요 행이 두 개 생길 수 없다.
-- 이 스크립트는 (1) 혹시 남아 있는 중복 행을 하나만 남기고 지우고,
-- (2) 기본키가 빠진 DB 라면 다시 붙여, 클라이언트와 무관하게 DB 에서 막는다.
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다.
-- =====================================================================

-- 1) 같은 (item_id, user_id) 중복 행 정리 — 한 행만 남긴다.
delete from public.feed_likes a
using public.feed_likes b
where a.ctid < b.ctid
  and a.item_id = b.item_id
  and a.user_id = b.user_id;

-- 2) (item_id, user_id) 기본키 보장.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.feed_likes'::regclass
      and contype = 'p'
  ) then
    alter table public.feed_likes add primary key (item_id, user_id);
  end if;
end $$;

-- 3) Realtime DELETE 가 old 행의 item_id·user_id 를 싣도록 REPLICA IDENTITY FULL 유지.
alter table public.feed_likes replica identity full;

-- 확인용: 아래 쿼리 결과가 0건이어야 한다.
-- select item_id, user_id, count(*) from public.feed_likes group by 1, 2 having count(*) > 1;
