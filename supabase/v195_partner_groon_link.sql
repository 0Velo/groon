-- =====================================================================
-- Groon v0.19.5 — 알파엑스 가입 링크 교체: /partner/A97KvA → /partner/GROON
--
--  · 알파엑스 커스텀 링크 https://www.alphax.com/partner/GROON (Link ID 17727,
--    Approved · 기본 링크)으로 공지의 가입 버튼 주소만 교체한다.
--  · 표시 추천코드(A97KvA)·제목·본문·고정·배너·활성 여부는 그대로 둔다.
--  · 여러 번 실행해도 안전(이미 GROON 인 행은 건드리지 않는다).
-- =====================================================================

update public.announcements
   set link_url = 'https://www.alphax.com/partner/GROON',
       updated_at = now()
 where link_url = 'https://www.alphax.com/partner/A97KvA';
