-- =====================================================================
-- v0.14.0 — BloFin API 4종 기반 (DB)
--
-- Supabase 대시보드 → SQL Editor 또는 Management API 로 한 번 실행한다
-- (여러 번 실행해도 안전 · v130_security_hardening.sql 뒤에 실행).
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
