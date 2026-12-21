-- =====================================================================
-- v0.10.4 — BloFin 실제 잔고·열린 포지션 실연동 (서버 전용 자격증명)
--
-- Supabase 대시보드 → SQL Editor 에서 한 번 실행한다(여러 번 실행해도 안전).
--
-- 1) public.exchange_credentials — BloFin API 자격증명 AES-256-GCM 암호문
--    · discord_id + exchange('blofin') 당 1행
--    · credentials_enc: IV(12B) || AES-GCM ciphertext 를 Base64 한 문자열
--      (blofin-sync Edge Function 만 BLOFIN_ENC_KEY 로 암·복호화한다)
--    · RLS 활성 + 정책 없음 = anon/authenticated 전면 차단, service_role 만 접근
--      (테이블 권한도 anon/authenticated/public 에서 회수)
-- 2) exchange_connections — blofin-sync 가 service_role 로 상태·last_sync_at 를 갱신한다.
--    · 기존 v101 의 list_exchange_connections() 등 RPC 는 그대로 유지한다(파괴적 변경 없음).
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

-- RLS 정책을 만들지 않는다 = authenticated/anon 은 SELECT/INSERT/UPDATE/DELETE 모두 불가.
-- service_role 은 RLS 를 우회하므로 Edge Function 만 읽고 쓸 수 있다.
revoke all on table public.exchange_credentials from public;
revoke all on table public.exchange_credentials from anon;
revoke all on table public.exchange_credentials from authenticated;

comment on table public.exchange_credentials is
  'v0.10.4 — BloFin Read-Only API 자격증명(AES-256-GCM 암호문). service_role 전용 · RLS 정책 없음.';
