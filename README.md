# Tcapp

코인 트레이더 커뮤니티 웹앱(PWA). 실시간 채팅·타점 공유 피드와 OKX 무기한 실시간 차트를 한 화면에 담았다.

## 스택

- React 18 + Vite 5 + TypeScript
- `lightweight-charts` 4 — 캔들, EMA, RSI
- `lucide-react` — 라인 아이콘만 사용
- 디자인: Apple HIG 다크 / OLED 블랙 · 무채색(Monochrome)
  - 배경 `#000000`, 카드·시트 `#1C1C1E`, 입력·보조 `#2C2C2E`, 구분선 `rgba(255,255,255,0.1)`
  - 포인트·주요 버튼은 순수 화이트 `#FFFFFF` 바탕 + 잉크 블랙 텍스트, 포커스 링 `rgba(255,255,255,0.35)`
  - 색은 방향에만 남긴다 — 상승 `#30D158`, 하락 `#FF453A`. 그 외 UI는 블랙·화이트·그레이뿐
  - Pretendard + `-apple-system` / `SF Pro Text`, 숫자는 `tabular-nums`

## 화면

### 1) 채팅 · 타점 피드 (메인)

- 전체 / 채팅 / 타점 필터가 있는 하나의 피드
- 하단 입력창에서 바로 채팅, `타점 공유` 버튼으로 시트 열기
- 타점 시트: 종목(8종) · 롱/숏 · 진입가 · 목표가 · 손절가 · 레버리지(1~100x) · 한 줄 메모
  - 진입가는 현재가로 채워지고, `현재가로` 버튼으로 다시 맞출 수 있다
  - 목표/손절 기본값은 진입가 ±2.5% / ±1%, 손익비는 자동 계산
  - 롱/숏 방향과 맞지 않는 값은 버튼을 잠그고 이유를 시트 하단에 표시
- 타점 카드의 수익률(%)은 OKX 실시간 시세로 계속 갱신되고, SL~TP 사이 현재가 위치를 얇은 바로 보여 준다
- 카드를 누르면 차트 화면으로 넘어가며 그 코인의 진입/목표/손절 라인이 그려진다

### 2) 실시간 차트

- OKX USDT 무기한 8종(BTC, ETH, SOL, XRP, DOGE, BNB, LINK, AVAX), 15m / 1H / 4H
- 자동 지표
  - EMA 20(흰색 `#FFFFFF`) / EMA 200(진회색 `#636366`)
  - RSI(14) 패널 — 라인 `#E5E5EA`, 배지 `#A1A1AA`, 70/30 기준선, 30 상향 돌파는 롱 화살표, 70 하향 이탈은 숏 화살표
  - 최근 24시간 고점·저점 자동 지지/저항 점선
- 차트 상단 한 줄 요약: `하락 추세 · RSI 35 중립`, 아래 줄에 `EMA20 아래 · 24h 46,715.6 – 48,150.4`
- 모바일은 iOS 스타일 하단 탭(채팅/차트), 데스크톱(1024px 이상)은 좌측 차트 45% + 우측 피드 55% 2단

## 실행

```bash
npm install
npm run dev
```

## 빌드 / 배포

```bash
npm run build   # tsc --noEmit && vite build → docs/
```

`vite.config.ts`에 `base: './'`와 `outDir: 'docs'`를 잡아 두어 저장소 하위 경로(`https://<user>.github.io/<repo>/`)에서도 그대로 동작한다.
GitHub 저장소 → Settings → Pages → Branch `main`, folder `/docs`로 지정하면 바로 열린다.

## 데이터

- 백엔드 없이 동작한다. 피드는 `localStorage`(`tcapp.feed.v2`)에 저장되고, 첫 방문에는 현재 시세 기준의 샘플 채팅·타점이 생성된다.
- 닉네임은 `tcapp.name.v1`에 저장되며 OKX 계정과 연결되지 않는다.
- 시세는 OKX 공개 REST(`www.okx.com/api/v5`)와 WebSocket(`wss://ws.okx.com`)만 사용한다. API 키나 로그인이 필요 없다.
- 채팅은 이 기기에만 남는다(서버·로그인 미포함). 여러 기기에서 같은 피드를 쓰려면 실시간 동기화 계층을 따로 붙여야 한다.

## 구조

```
src/
  lib/        okx(REST), okxSocket(WebSocket), indicators(EMA·RSI·지지저항), signal(손익·손익비),
              seed(첫 샘플 피드), store(localStorage), format(숫자·시간), symbols(종목·타임프레임), ui(차트 색·폰트)
  hooks/      useMarket(실시간 시세), useCandles(캔들+실시간 마지막 봉), useFeed(피드 상태), useUi(미디어쿼리·시계)
  components/ FeedScreen, ChatRow, SignalCard, SignalSheet, ProfileSheet, ChartScreen, PriceChart,
              Segmented, Sheet, TabBar, Avatar, LiveBadge
public/       manifest.json, favicon.svg, icons/(192·512·180)
```

## 참고

- OKX WebSocket 8443 포트가 막힌 네트워크에서는 443 주소(`wss://ws.okx.com/ws/v5/public`)로 자동 전환한다.
- iPhone은 Safari 공유 → `홈 화면에 추가`로 설치하면 상태바까지 검은 화면으로 실행된다.
