/* Groon v0.19.3 — 📢 관리자 전용 공지(Announcement) 기능
 *
 *  ① DB — supabase/v192_announcements.sql (멱등 · RLS: active 공개 SELECT · is_operator() 쓰기 · 안전 링크 CHECK · 초기 시드 1건)
 *  ② lib — isSafeAnnouncementLink · validateAnnouncementDraft · rowToAnnouncement · 정렬/배너 선택
 *  ③ UI — 피드 상단 AnnouncementBanner · AnnouncementSheet(상세+목록) · AnnouncementEditorSheet(작성/수정)
 *     · 일반 유저에게 작성·수정·삭제 컨트롤 절대 미노출
 *  ④ 어드민 — AdminPanel 공지 관리(작성/수정/고정/배너/활성/삭제) · App useAnnouncements(auth.isAdmin)
 *  ⑤ i18n ko/en 대칭 · CSS 무채색 · 하단 6탭 유지
 *  ⑥ 버전: package.json · index.html · sw.js groon-v0.19.3 · manifest 0.19.3 · docs/ 빌드 · test:v192 등록
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_LABEL_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  announcementErrorKey,
  bannerAnnouncement,
  isSafeAnnouncementLink,
  rowToAnnouncement,
  sortAnnouncements,
  validateAnnouncementDraft,
  visibleAnnouncements,
  type Announcement,
} from '../src/lib/announcements'
import { DICTIONARY, setLang, t } from '../src/lib/i18n'
import { AnnouncementBanner } from '../src/components/AnnouncementBanner'
import { AnnouncementSheet } from '../src/components/AnnouncementSheet'
import { AnnouncementEditorSheet } from '../src/components/AnnouncementEditorSheet'
import type { AnnouncementsState } from '../src/hooks/useAnnouncements'

let failures = 0
let checks = 0

function check(name: string, condition: boolean, detail?: unknown): void {
  checks += 1
  if (condition) return
  failures += 1
  console.error(`  ✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail))
}

function eq(name: string, actual: unknown, expected: unknown): void {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected })
}

function read(path: string): string {
  return readFileSync(path, 'utf8')
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

function makeAnnouncement(patch: Partial<Announcement> = {}): Announcement {
  return {
    id: 'a1',
    title: '알파엑스(AX) 공식 가입 안내',
    body: '그룬 공식 코드 A97KvA로 가입하고 입금·첫 거래 완료하시면 진행 중인 이벤트와 인증 혜택을 바로 받으실 수 있어요. 앱스토어에서 바로 설치 가능합니다.',
    linkUrl: 'https://www.alphax.com/partner/A97KvA',
    linkLabel: '알파엑스 가입하기',
    pinned: true,
    showBanner: true,
    active: true,
    createdBy: 'operator',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...patch,
  }
}

function makeState(items: Announcement[], patch: Partial<AnnouncementsState> = {}): AnnouncementsState {
  const sorted = sortAnnouncements(items)
  return {
    items: sorted,
    visible: visibleAnnouncements(items),
    banner: bannerAnnouncement(items),
    loading: false,
    error: null,
    missing: false,
    reload: async () => {},
    save: async () => ({ ok: true }),
    remove: async () => ({ ok: true }),
    setFlags: async () => ({ ok: true }),
    ...patch,
  }
}

/* ------------------------------------------------------------ 1. DB 스키마 */

{
  const path = 'supabase/v192_announcements.sql'
  check('supabase/v192_announcements.sql 존재', existsSync(path))
  const sql = read(path)
  check('announcements 테이블 생성(if not exists)', /create table if not exists public\.announcements/i.test(sql))
  for (const col of [
    'id',
    'title',
    'body',
    'link_url',
    'link_label',
    'pinned',
    'show_banner',
    'active',
    'created_by',
    'created_at',
    'updated_at',
  ]) {
    check(`컬럼 ${col}`, new RegExp(`^\\s*${col}\\s`, 'm').test(sql))
  }
  check('pinned 기본 false', /pinned boolean not null default false/.test(sql))
  check('show_banner 기본 true', /show_banner boolean not null default true/.test(sql))
  check('active 기본 true', /active boolean not null default true/.test(sql))
  check('RLS enabled', /alter table public\.announcements enable row level security/i.test(sql))
  check('SELECT 정책 — active = true 또는 운영자', /using \(active = true or public\.is_operator\(\)\)/.test(sql))
  check('INSERT 정책 — is_operator()', /announcements_admin_insert[\s\S]*?with check \(public\.is_operator\(\)\)/.test(sql))
  check('UPDATE 정책 — is_operator()', /announcements_admin_update[\s\S]*?using \(public\.is_operator\(\)\)[\s\S]*?with check \(public\.is_operator\(\)\)/.test(sql))
  check('DELETE 정책 — is_operator()', /announcements_admin_delete[\s\S]*?using \(public\.is_operator\(\)\)/.test(sql))
  check('링크 CHECK — https:// 또는 /만', /link_url ~ '\^https:\/\/\[\^\[:space:\]\]\+\$'/.test(sql) && /link_url ~ '\^\/\(/.test(sql))
  check('초기 시드 제목', sql.includes("'알파엑스(AX) 공식 가입 안내'"))
  check('초기 시드 본문', sql.includes("'그룬 공식 코드 A97KvA로 가입하고 입금·첫 거래 완료하시면 진행 중인 이벤트와 인증 혜택을 바로 받으실 수 있어요. 앱스토어에서 바로 설치 가능합니다.'"))
  check('초기 시드 링크', sql.includes("'https://www.alphax.com/partner/A97KvA'"))
  check('초기 시드 버튼', sql.includes("'알파엑스 가입하기'"))
  check('초기 시드 pinned/show_banner/active true', /true,\s*true,\s*true,\s*'operator'/.test(sql))
  check('SQL — 알파엑스 코드 A97KvA', sql.includes('A97KvA'))
  check('초기 시드 중복 방지(where not exists)', /where not exists \(/.test(sql) && /a\.title = '알파엑스\(AX\) 공식 가입 안내'/.test(sql) && /a\.link_url = 'https:\/\/www\.alphax\.com\/partner\/A97KvA'/.test(sql))
  check('초기 시드 — 블로핀 시드 잔재 없음', !/블로핀|blofin|추천코드 GROON/i.test(sql))
  check('멱등 — drop policy if exists', (sql.match(/drop policy if exists/g) ?? []).length >= 4)
  check('멱등 — create trigger drop if exists', /drop trigger if exists announcements_touch_updated_at/.test(sql))
  check('Realtime publication 등록', /alter publication supabase_realtime add table public\.announcements/.test(sql))
  check('SQL — 페이백·수수료 % 문구 없음', !/페이백|캐시백|수수료|commission|\d+\s*%/i.test(sql))
}

/* ------------------------------------------------------------ 2. lib 순수 함수 */

{
  check('안전 링크 — https', isSafeAnnouncementLink('https://www.alphax.com/partner/A97KvA'))
  check('안전 링크 — https 쿼리', isSafeAnnouncementLink('https://example.com/a?b=1#c'))
  check('안전 링크 — 루트 경로', isSafeAnnouncementLink('/events'))
  check('안전 링크 — 루트만', isSafeAnnouncementLink('/'))
  check('안전 링크 — 빈 값(링크 없음)', isSafeAnnouncementLink('') && isSafeAnnouncementLink(null) && isSafeAnnouncementLink(undefined))
  check('거부 — http://', !isSafeAnnouncementLink('http://example.com'))
  check('거부 — javascript:', !isSafeAnnouncementLink('javascript:alert(1)'))
  check('거부 — data:', !isSafeAnnouncementLink('data:text/html,<script>alert(1)</script>'))
  check('거부 — // 프로토콜 상대', !isSafeAnnouncementLink('//evil.com/x'))
  check('거부 — 공백 포함', !isSafeAnnouncementLink('https://example.com/a b'))
  check('거부 — 백슬래시', !isSafeAnnouncementLink('/\\evil.com'))
  check('거부 — 점 없는 호스트', !isSafeAnnouncementLink('https://localhost/x'))
  check('거부 — 과도한 길이', !isSafeAnnouncementLink('https://example.com/' + 'a'.repeat(600)))

  eq('검증 — 제목 없음', validateAnnouncementDraft({ title: ' ', body: '내용' }), { ok: false, error: 'title_required' })
  eq('검증 — 제목 초과', validateAnnouncementDraft({ title: 'a'.repeat(ANNOUNCEMENT_TITLE_MAX + 1), body: '내용' }), {
    ok: false,
    error: 'title_too_long',
  })
  eq('검증 — 내용 없음', validateAnnouncementDraft({ title: '제목', body: '' }), { ok: false, error: 'body_required' })
  eq('검증 — 내용 초과', validateAnnouncementDraft({ title: '제목', body: 'a'.repeat(ANNOUNCEMENT_BODY_MAX + 1) }), {
    ok: false,
    error: 'body_too_long',
  })
  eq('검증 — 안전하지 않은 링크', validateAnnouncementDraft({ title: '제목', body: '내용', linkUrl: 'javascript:alert(1)' }), {
    ok: false,
    error: 'link_unsafe',
  })
  eq('검증 — 버튼 문구 초과', validateAnnouncementDraft({ title: '제목', body: '내용', linkLabel: 'b'.repeat(ANNOUNCEMENT_LABEL_MAX + 1) }), {
    ok: false,
    error: 'label_too_long',
  })

  const ok = validateAnnouncementDraft({ title: '  제목  ', body: '  내용  ', linkUrl: '  ', linkLabel: '  ' })
  check('검증 — 통과 · 트림 · 빈 링크 null · 기본 showBanner/active true', ok.ok && ok.value.title === '제목' && ok.value.body === '내용' && ok.value.linkUrl === null && ok.value.linkLabel === null && ok.value.pinned === false && ok.value.showBanner === true && ok.value.active === true, ok)

  const row = rowToAnnouncement({
    id: '11111111-1111-1111-1111-111111111111',
    title: ' 제목 ',
    body: ' 본문 ',
    link_url: 'https://www.alphax.com/partner/A97KvA',
    link_label: '알파엑스 가입하기',
    pinned: true,
    show_banner: true,
    active: true,
    created_by: 'operator',
    created_at: '2026-12-24T10:00:00.000Z',
    updated_at: '2026-12-24T10:00:00.000Z',
  })
  check('rowToAnnouncement — 매핑', !!row && row.title === '제목' && row.body === '본문' && row.linkUrl === 'https://www.alphax.com/partner/A97KvA' && row.linkLabel === '알파엑스 가입하기' && row.pinned && row.showBanner && row.active && row.createdAt === Date.parse('2026-12-24T10:00:00.000Z'), row)
  const unsafeRow = rowToAnnouncement({ id: 'x', title: 't', body: 'b', link_url: 'javascript:alert(1)' })
  check('rowToAnnouncement — 안전하지 않은 링크는 null', unsafeRow?.linkUrl === null)
  check('rowToAnnouncement — 잘못된 행 무시', rowToAnnouncement({ id: '', title: 't', body: 'b' }) === null && rowToAnnouncement({ id: 'x', title: '', body: 'b' }) === null)

  const list = [
    makeAnnouncement({ id: 'old', pinned: false, createdAt: 100 }),
    makeAnnouncement({ id: 'pinned-old', pinned: true, createdAt: 50 }),
    makeAnnouncement({ id: 'new', pinned: false, createdAt: 300 }),
    makeAnnouncement({ id: 'pinned-new', pinned: true, createdAt: 200 }),
    makeAnnouncement({ id: 'hidden', pinned: true, createdAt: 900, active: false }),
    makeAnnouncement({ id: 'no-banner', pinned: false, createdAt: 800, showBanner: false }),
  ]
  eq('정렬 — pinned DESC, created_at DESC', sortAnnouncements(list).map((a) => a.id), [
    'hidden',
    'pinned-new',
    'pinned-old',
    'no-banner',
    'new',
    'old',
  ])
  eq('배너 — 활성 + show_banner 최상단 1건', bannerAnnouncement(list)?.id, 'pinned-new')
  eq('배너 — 후보 없음 → null', bannerAnnouncement([makeAnnouncement({ active: false }), makeAnnouncement({ id: 'b', showBanner: false })]), null)
  check('visible — 숨김 제외', visibleAnnouncements(list).every((a) => a.active) && visibleAnnouncements(list).length === 5)

  eq('오류 키 — title_required', announcementErrorKey('title_required'), 'announce.errTitle')
  eq('오류 키 — link_unsafe', announcementErrorKey('link_unsafe'), 'announce.errLink')
  eq('오류 키 — 알 수 없음', announcementErrorKey('boom'), 'announce.errGeneric')
}

/* ------------------------------------------------------------ 3. i18n */

{
  const koKeys = Object.keys(DICTIONARY.ko).filter((k) => k.startsWith('announce.'))
  const enKeys = Object.keys(DICTIONARY.en).filter((k) => k.startsWith('announce.'))
  check('announce.* 키 30개 이상', koKeys.length >= 30, koKeys.length)
  eq('announce ko/en 키 완전 일치', [...koKeys].sort(), [...enKeys].sort())
  eq('announce.title ko', t('announce.title', undefined, 'ko'), '공지')
  eq('announce.title en', t('announce.title', undefined, 'en'), 'Announcements')
  check('announce.create en', t('announce.create', undefined, 'en').toLowerCase().includes('announcement'))
  eq('announce.bannerAria params ko', t('announce.bannerAria', { title: 'T' }, 'ko'), '공지 보기: T')
  eq('announce.count params en', t('announce.count', { n: 3 }, 'en'), 'All announcements (3)')
}

/* ------------------------------------------------------------ 4. 컴포넌트 SSR */

{
  setLang('ko')
  const banner = makeAnnouncement()
  const html = renderToStaticMarkup(createElement(AnnouncementBanner, { announcement: banner, onOpen: () => {} }))
  check('Banner — data-announcement-banner', html.includes('data-announcement-banner'))
  check('Banner — 제목·본문 표시', html.includes('알파엑스(AX) 공식 가입 안내') && html.includes('그룬 공식 코드 A97KvA'))
  check('Banner — 접근성 라벨', html.includes('공지 보기: 알파엑스(AX) 공식 가입 안내'))
  check('Banner — 공지 없음 → 빈 렌더', renderToStaticMarkup(createElement(AnnouncementBanner, { announcement: null, onOpen: () => {} })) === '')

  const state = makeState([banner, makeAnnouncement({ id: 'a2', title: '두 번째 공지', body: '두 번째 본문', pinned: false, linkUrl: null, linkLabel: null, createdAt: 1_600_000_000_000 })])

  // 일반 사용자 — 작성·수정·삭제 컨트롤이 절대 보이지 않는다
  const userHtml = renderToStaticMarkup(
    createElement(AnnouncementSheet, { open: true, isAdmin: false, onClose: () => {}, state }),
  )
  const userText = stripTags(userHtml)
  check('유저 시트 — 상세 제목·본문', userText.includes('알파엑스(AX) 공식 가입 안내') && userText.includes('입금·첫 거래 완료하시면'))
  check('유저 시트 — 링크 CTA', userHtml.includes('data-announce-cta') && userHtml.includes('href="https://www.alphax.com/partner/A97KvA"') && userText.includes('알파엑스 가입하기'))
  check('유저 시트 — 외부 링크 새 탭 + noopener', userHtml.includes('target="_blank"') && userHtml.includes('rel="noopener noreferrer"'))
  check('유저 시트 — 전체 공지 목록', userHtml.includes('data-announce-row') && userText.includes('전체 공지 (2)') && userText.includes('두 번째 공지'))
  check('유저 시트 — 운영자 컨트롤 0', !userHtml.includes('data-announce-admin-controls') && !userHtml.includes('data-announce-create') && !userHtml.includes('data-announce-edit') && !userHtml.includes('data-announce-delete'))
  check('유저 시트 — 에디터 렌더 없음', !userHtml.includes('data-announce-save'))

  // 운영자 — 작성·수정·삭제·토글이 보인다
  const adminState = makeState([banner, makeAnnouncement({ id: 'a3', title: '숨긴 공지', body: '숨김 본문', active: false, createdAt: 1_500_000_000_000 })])
  setLang('en')
  const adminHtml = renderToStaticMarkup(
    createElement(AnnouncementSheet, { open: true, isAdmin: true, onClose: () => {}, state: adminState }),
  )
  const adminText = stripTags(adminHtml)
  check('운영자 시트 — 컨트롤 노출', adminHtml.includes('data-announce-admin-controls') && adminHtml.includes('data-announce-create') && adminHtml.includes('data-announce-edit') && adminHtml.includes('data-announce-delete'))
  check('운영자 시트 — 토글 3종 aria-pressed', (adminHtml.match(/aria-pressed=/g) ?? []).length >= 3)
  check('운영자 시트 — en 라벨', adminText.includes('Announcements') && adminText.includes('New announcement') && adminText.includes('Pinned'))
  check('운영자 시트 — 숨김 공지 표시', adminText.includes('숨긴 공지') && adminText.includes('Hidden'))

  // 빈 상태 · 표 없음
  const missingHtml = renderToStaticMarkup(
    createElement(AnnouncementSheet, {
      open: true,
      isAdmin: false,
      onClose: () => {},
      state: makeState([], { missing: true }),
    }),
  )
  check('빈 상태 — data-announce-empty', missingHtml.includes('data-announce-empty') && missingHtml.includes('data-empty-state'))
  setLang('ko')
  const emptyKo = renderToStaticMarkup(
    createElement(AnnouncementSheet, { open: true, isAdmin: false, onClose: () => {}, state: makeState([], { missing: true }) }),
  )
  check('빈 상태 ko — 준비 중 안내', stripTags(emptyKo).includes('등록된 공지가 없어요'))

  // 에디터 시트
  const editorHtml = renderToStaticMarkup(
    createElement(AnnouncementEditorSheet, {
      open: true,
      target: null,
      onClose: () => {},
      onSave: async () => ({ ok: true }),
    }),
  )
  const editorText = stripTags(editorHtml)
  check('에디터 — 제목·내용·링크 입력', editorHtml.includes('data-announce-input="title"') && editorHtml.includes('data-announce-input="body"') && editorHtml.includes('data-announce-input="linkUrl"') && editorHtml.includes('data-announce-input="linkLabel"'))
  check('에디터 — 저장 버튼·토글 3종', editorHtml.includes('data-announce-save') && editorText.includes('상단 고정') && editorText.includes('피드 배너') && editorText.includes('활성'))
  check('에디터 — 빈 입력은 저장 비활성', /data-announce-save[^>]*disabled/.test(editorHtml))
  check('에디터 — 시트 제목 공지 작성', editorText.includes('공지 작성'))
}

/* ------------------------------------------------------------ 5. 화면 배선 */

{
  const feed = read('src/components/FeedScreen.tsx')
  check('FeedScreen — AnnouncementBanner import/렌더', feed.includes("import { AnnouncementBanner } from './AnnouncementBanner'") && feed.includes('<AnnouncementBanner announcement={announcement}'))
  check('FeedScreen — 기존 PWA/Install 배너 줄 유지', feed.includes('{authed ? <PwaBonusBanner mode={clientMode} authed={authed} discordId={discordId} /> : <InstallBanner mode={clientMode} />}'))
  const headerStart = feed.indexOf('<header className="feed-head">')
  const headerEnd = feed.indexOf('</header>')
  const bannerAt = feed.indexOf('<AnnouncementBanner')
  const pwaAt = feed.indexOf('<PwaBonusBanner')
  check('FeedScreen — 공지 띠는 피드 헤더 안(고정) · PWA 배너 앞', headerStart > 0 && bannerAt > headerStart && bannerAt < headerEnd && headerEnd < pwaAt)
  check('FeedScreen — 공지 props', feed.includes('announcement?: Announcement | null') && feed.includes('onOpenAnnouncements?: () => void'))

  const app = read('src/App.tsx')
  check('App — useAnnouncements(auth.isAdmin)', app.includes('useAnnouncements(auth.isAdmin)'))
  check('App — 피드에 배너 전달', app.includes('announcement={announcements.banner}') && app.includes('onOpenAnnouncements={() => setAnnounceOpen(true)}'))
  check('App — AnnouncementSheet 렌더', app.includes('<AnnouncementSheet') && app.includes('state={announcements}') && app.includes('isAdmin={auth.isAdmin}'))
  check('App — AdminPanel 공지 상태 전달', app.includes('announcements={announcements}') && app.includes('onToast={notify}'))
  check('App — AdminPanel 은 운영자만', /auth\.isAdmin \? \(\s*<AdminPanel/.test(app))

  const sheet = read('src/components/AnnouncementSheet.tsx')
  check('Sheet — 운영자 컨트롤은 isAdmin 분기 안', sheet.includes('{isAdmin ? (') && sheet.includes('data-announce-admin-controls'))
  check('Sheet — 에디터도 운영자만', sheet.includes('{isAdmin ? (\n        <AnnouncementEditorSheet'))
  check('Sheet — 일반 사용자 목록은 state.visible', sheet.includes('isAdmin ? state.items : state.visible'))

  const admin = read('src/components/AdminPanel.tsx')
  check('AdminPanel — 공지 관리 섹션', admin.includes('data-admin-announce-section') && admin.includes('data-admin-announce-row'))
  check('AdminPanel — 작성·수정·삭제·토글', admin.includes('data-admin-announce-create') && admin.includes('data-admin-announce-edit') && admin.includes('data-admin-announce-delete') && admin.includes('data-admin-announce-toggle="pinned"') && admin.includes('data-admin-announce-toggle="banner"') && admin.includes('data-admin-announce-toggle="active"'))
  check('AdminPanel — 에디터 시트', admin.includes('<AnnouncementEditorSheet'))
  check('AdminPanel — UID 심사 섹션 유지 · BloFin 대시보드 없음', admin.includes('data-admin-uid-section') && !admin.includes('data-admin-affiliate-section') && !admin.includes('BloFinAffiliateDashboard'))

  const hook = read('src/hooks/useAnnouncements.ts')
  check('Hook — Realtime 구독', hook.includes("postgres_changes") && hook.includes("table: 'announcements'"))
  check('Hook — Supabase 미연결 시 빈 목록', hook.includes('isSupabaseConfigured'))

  const lib = read('src/lib/announcements.ts')
  check('lib — 표 없음(42P01/PGRST205) 안전 폴백', lib.includes("'42P01'") && lib.includes("'PGRST205'") && lib.includes('missing'))
  check('lib — Supabase 쓰기 3종', lib.includes("from('announcements')") && lib.includes('.insert(') && lib.includes('.update(') && lib.includes('.delete()'))
  check('lib — 클라이언트 링크 검증', lib.includes('isSafeAnnouncementLink') && lib.includes('validateAnnouncementDraft'))
}

/* ------------------------------------------------------------ 6. CSS · 6탭 · 회귀 */

{
  const cssPath = 'src/styles/v192.css'
  check('src/styles/v192.css 존재', existsSync(cssPath))
  const css = read(cssPath)
  check('styles.css — v192 import', read('src/styles.css').includes("@import './styles/v192.css';"))
  check('CSS — 공지 띠 잉크블랙', /\.announcement-banner\s*\{[\s\S]*?background:\s*#0d0d0d/.test(css))
  check('CSS — 무채색(파랑 #0A84FF 없음)', !/#0a84ff/i.test(css))
  check('CSS — 공지 상세·CTA·로우 정의', css.includes('.announce-detail') && css.includes('.announce-cta') && css.includes('.announce-row') && css.includes('.announce-chip'))

  const tabbar = read('src/components/TabBar.tsx')
  eq(
    '하단 6탭 유지 (피드·예측·차트·이벤트·지갑·설정)',
    [...tabbar.matchAll(/key:\s*'(chat|predict|chart|events|wallet|settings)'/g)].map((m) => m[1]),
    ['chat', 'predict', 'chart', 'events', 'wallet', 'settings'],
  )
  check('기존 i18n 탭 라벨 유지', t('tab.feed', undefined, 'ko') === '피드' && t('tab.events', undefined, 'ko') === '이벤트' && t('tab.events', undefined, 'en') === 'Events')
  check('v0.19.3 AlphaX 추천코드 유지', read('src/lib/alphax.ts').includes("'A97KvA'") && read('src/lib/alphax.ts').includes("'https://www.alphax.com/partner/A97KvA'"))
  check('공지 시드 · 앱에 페이백 % 문구 없음', !/페이백|캐시백|\d+\s*%/.test(read('supabase/v192_announcements.sql') + read('src/lib/announcements.ts') + read('src/components/AnnouncementSheet.tsx')))
}

/* ------------------------------------------------------------ 6b. 피드 구분선 제거 */

{
  const css = read('src/styles/v192.css')
  const rowBlock = css.slice(css.indexOf('.feed-list > .chat-row'), css.indexOf('.feed-list > .signal-card,') + 200)
  check('v0.19.3 CSS — 피드 행 구분선 제거 규칙', css.includes('.feed-list > .chat-row') && css.includes('.feed-list > .signal-card') && css.includes('.feed-list > .poll-card') && /border-bottom:\s*none;/.test(rowBlock))
  check('v0.19.3 CSS — 채팅 행 여백 유지(가독성)', /\.feed-list > \.chat-row \{[^}]*padding-top:\s*13px[^}]*padding-bottom:\s*11px/s.test(css))
}

/* ------------------------------------------------------------ 7. 버전 · 빌드 */

{
  const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> }
  eq('package.json 0.19.3', pkg.version, '0.19.3')
  check('test 체인에 test:v192 포함', pkg.scripts.test.includes('test:v192'))
  check('test:v192 스크립트', pkg.scripts['test:v192']?.includes('tests/v192-announcements.test.ts') ?? false)
  check('index.html — groon-version 0.19.3', read('index.html').includes('<meta name="groon-version" content="0.19.3" />'))
  check('public/sw.js — 캐시 groon-v0.19.3', read('public/sw.js').includes("const CACHE = 'groon-v0.19.3'"))
  check('public/manifest.json — version 0.19.3', read('public/manifest.json').includes('"version": "0.19.3"'))
  check('docs/index.html — 0.19.3', existsSync('docs/index.html') && read('docs/index.html').includes('content="0.19.3"'))
  check('docs/sw.js — groon-v0.19.3', existsSync('docs/sw.js') && read('docs/sw.js').includes("const CACHE = 'groon-v0.19.3'"))
  check('docs/manifest.json — version 0.19.3', existsSync('docs/manifest.json') && read('docs/manifest.json').includes('"version": "0.19.3"'))

  if (existsSync('docs/assets')) {
    const assets = readdirSync('docs/assets')
    const builtJs = assets.find((name) => name.startsWith('index-') && name.endsWith('.js'))
    const js = builtJs ? read(`docs/assets/${builtJs}`) : ''
    check('빌드 JS — 공지 기능 포함', js.includes('announcement-banner') && js.includes('data-announce-detail') && js.includes('data-announce-create') && js.includes('https://www.alphax.com/partner/A97KvA'))
  } else {
    check('docs/assets 존재', false)
  }
}

if (failures > 0) {
  console.error(`\nv0.19.3 announcements: ${failures} of ${checks} checks FAILED`)
  process.exit(1)
}
console.log(`v0.19.3 announcements: ${checks} checks passed`)
