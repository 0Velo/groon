-- v0.9.8 — 예측 카드 '실시간 참여' 목록용 공개 RPC.
--
-- prediction_bets 는 본인 베팅만 SELECT 할 수 있다(select_own). 그런데 시안 v2 의
-- '실시간 참여' 흐름은 최근 참여자의 닉네임·방향·금액·시각을 보여 준다.
-- 닉네임은 피드에 이미 공개돼 있고, 여기서는 방향·금액·시각만 마켓별 최신 N건으로 내준다.
--   · security definer + 고정 search_path
--   · 마켓당 최대 20건, 호출당 마켓별 p_limit 건으로 제한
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
