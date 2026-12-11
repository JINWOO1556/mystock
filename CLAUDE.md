# MyStock — 개인용 한국/미국 주식 분석 앱

Claude는 이 프로젝트에서 작업할 때 이 문서를 먼저 읽는다. 요구사항이 바뀌면 이 문서도 함께 고친다.

## 실행
- `npm start` 또는 `실행.bat` 더블클릭 → http://localhost:3000
- Node.js 만 사용 (Python 미설치 환경). 외부 의존성은 `lightweight-charts` 하나뿐.

## 클라우드 배포 (휴대폰용, 2026-12-09)
- Render.com 무료 플랜, `render.yaml` (Blueprint, 싱가포르 지역). GitHub **비공개** 저장소 → Render 연결
- 환경변수 `APP_PASSWORD` 가 있으면 `/login` 비밀번호 화면 → 쿠키로 90일 기억 (휴대폰·카톡 브라우저가 기본 로그인 창을 안 띄워서 직접 만든 화면 사용). `/healthz`, `/manifest.json`, `/icon.svg` 만 예외
- `PORT` 환경변수가 있으면 0.0.0.0 으로 열림, 없으면(내 PC) 127.0.0.1
- 모바일: 폭 760px 이하에서 ☰ 버튼으로 사이드바 서랍, 지금 열린 장만 표시, 홈 화면에 추가(manifest.json) 가능
- 잠들지 않기: 서버가 `RENDER_EXTERNAL_URL`(Render 자동 설정)로 10분마다 자기 /healthz 호출 (끄려면 환경변수 KEEP_AWAKE=0). GitHub keepalive.yml 은 예비용 — 무료 예약 작업이 실제로 1~2시간 간격으로 밀려서 단독으로는 부족했음 (2026-12-11 확인). 24시간 켜 두면 월 744시간으로 무료 750시간 한도 안 (다른 무료 서비스를 같은 계정에 만들면 초과 주의)
- 한계: 무료 플랜은 15분 미사용 시 잠들고 첫 접속에 30초~1분. 디스크가 재배포 때 초기화되므로 화면에서 저장한 적정주가 설정은 사라짐 → 영구 반영은 `server/valuation.config.json` 수정 후 커밋
- `data/universe.json` 은 종목 목록 초기값으로 저장소에 포함 (클라우드에서 KRX KIND 가 403 차단 → 이 파일로 검색)
- **클라우드에서 Yahoo 인증(crumb) API가 429 차단됨** (차트 v8 은 됨). 대체: 시세 = 네이버(한국·미국) / Yahoo 차트 meta(지수·환율·선물) → `quotesSafe()`, 옵션·공매도 잔고 = `sources/nasdaq.js`. 차단되면 10분간 crumb 재시도 안 함. 기업 상세 지표(quoteSummary)가 막히면 개요 탭 핵심 지표를 대체 계산(`fillUsStats`): 시총·PER·PBR·배당=네이버, ROE·ROA·마진·성장률·부채비율·유동비율·PSR=SEC 공시 재무 최근 회계연도, 베타=1년 일간 수익률 vs S&P500 직접 계산, 컨센서스=네이버. 대체값은 화면에 * 표시. 선행PER·PEG·EV/EBITDA·내부자/기관 보유는 무료 대체 없음 → "-". 한국 종목 핵심 지표 = 네이버 종합정보 + FnGuide 최근 결산(`krKeyStats`)
- 진단: `/healthz/sources` (로그인 불필요, 각 데이터 사이트 응답 여부만). 로컬에서 차단 상황 재현: `YAHOO_FORCE_BLOCK=1`

## 요구사항 (사용자 원본 기준)
1. 한국(코스피/코스닥/코넥스) + 미국(NASDAQ/NYSE/AMEX/ARCA/BATS) 전 종목 검색
2. 지수·종목 차트: 일봉/주봉/월봉, 여러 종목·지수를 겹쳐 보기(% 비교)
3. 미국: 데이장(주간거래/오버나잇), 프리장, 정규장, 애프터장 구분 표시
4. 종목별 카테고리(반도체, 전기차, 배터리, 방산 등)
5. 재무제표 / 공시 최신 업데이트 (공시는 60초 폴링 + 새 공시 알림)
6. 종목별 적정주가 — 표 + 그래프. 계산식은 사용자가 수정 가능해야 함
7. 옵션, 공매도, 다크풀 내역
8. 데이터가 없는 항목은 대체 소스(예: SAVE 앱) 시도
- 기본 주식 데이터(시세, 거래량, 시총, PER/PBR/EPS, 52주 범위 등) 모두 포함
- 색상은 한국식: 상승 빨강, 하락 파랑

### 2차 수정 (2026-12-09)
- 적정주가 밴드 차트: 5가지 방법을 연도별 계단선으로 모두 표시, **가중평균은 가장 굵고 진한 노란선**. 범례 클릭으로 각 선 켜기/끄기
- 영어 용어 옆에 (한글 뜻) 괄호 표기 → `app.js`의 `GLOSS` 사전 + `ko()` 함수. 미국 종목명·업종·기업개요는 네이버 해외주식에서 한글로 가져옴
- 미국 종목 금액은 `$` 기본 + 조회 시점 환율 원화 괄호 표기 → `money()`, `moneyBig()` (환율은 `/api/fx`, 60초 갱신)
- 추세선 on/off: 메인 차트, 홈 지수 차트, 적정주가 차트에 각각 버튼. 기준은 `trendLines()` 주석 참고 (회귀선 ±2σ 채널 + 최근 두 스윙 저점/고점 연결)
- 홈 지수 비교: 지수별 켜기/끄기 (선택 상태는 브라우저에 저장)

### 3차 수정 (2026-12-09)
- 적정주가 14가지 방법 (`valuation.js` 상단 주석 참고) + 방법별 **신뢰도 점수**(기본점수 ± 종목 상황). 표·막대·범례 모두 신뢰도 순, **가중평균은 항상 맨 위**
- 반영 비중 = 설정 가중치 × 신뢰도 (`reliabilityWeighting`, 화면에서 끌 수 있음)
- 판단 지표(가중평균 제외): 역 DCF, 마법공식, 버핏 지수(세계은행 연간값 × 지수 변화로 현재 추정), 린치 이익선, 필립 피셔 15 체크리스트(브라우저 저장)
- 실러 CAPE: shillerdata.com 의 ie_data.xls 를 읽어야 함 → `xlsx` 패키지 설치가 권한 문제로 막혀 미연동. 사용자 허가 후 SheetJS(cdn.sheetjs.com) 설치하여 연동
- 재무 지표 평가 색 (7차, 2026-12-11): **진한 파랑 = 양호(긍정), 빨강 = 부정적·과열** (주가 등락 색과 별개, 사용자 요청). 규칙은 `app.js` `FIN_RULES` 한곳(ROE 15%↑ 양호, 부채비율 200%↑ 부정, PER 40배↑ 과열 등) → 재무제표 표 칸 + 전년비(이익·매출 계열 ±10%) + 개요 핵심 지표 카드. 미국 재무표에는 이익률·ROE·부채비율·유동비율 행을 금액으로 계산해 추가
- 재무제표 탭: 작은 SVG 차트 여러 개(축 하나씩, 이중축 금지) + 호버 툴팁 + 컨센서스(E)는 흐리게. 색은 dataviz 검증 3색 `#338ced,#e76624,#00a888`
- 밴드 차트 주요 7개 방법 색은 CVD 검증된 순서, 나머지 7개는 회색 점선 (8색 초과 금지)

### 4차 수정 (2026-12-09)
- 재무제표 막대 위에 값 라벨 (`svgChart`): 막대 폭에 들어가면 가로, 아니면 세로. 라벨 자리만큼 여백 자동 확보
- 옵션/공매도/다크풀 탭 맨 위에 **한 줄 종합 의견 배너** (▲빨강=매수 우위·공매도 낮음, ▼파랑=매도 우위·공매도 높음, !노랑=다크풀 급증). 판단 규칙과 기준값은 `server/sentiment.js` 상단 상수(OPT, SHORT)에서 수정. 다크풀은 매수·매도 방향이 공개되지 않아 "거래 많음/적음"만 판단
- 즐겨찾기: 홈 화면 **맨 위** 카드 대시보드 (현재가·등락·1개월 스파크라인·적정주가 대비 상승여력). 검색 결과·카테고리 표·종목 헤더의 ☆로 추가. 저장은 localStorage `mystock.watchlist`
- 카테고리 화면: 한국/미국 **각각** 수익률 겹쳐보기 차트 (시총 상위 7종목, 대표 종목 우선 + 흰 굵은 선 = 동일가중 카테고리 평균), 일/주/월봉, 칩 클릭으로 켜기/끄기

### 5차: 🌡 시장 온도 (기관 투자자 관점 대시보드, 2026-12-10~, 단계별 진행)
- 목표: 금리·유동성·신용·수급 지표로 위험선호/위험회피 판단. 사이드바 맨 위 `#/macro`
- **1단계(완료)**: 장단기 금리차(FRED T10Y2Y), 하이일드 스프레드(FRED BAMLH0A0HYM2), VIX(Yahoo ^VIX) 카드 — 현재값·1주/1개월 변화·6개월 스파크라인·"왜 중요한지"·기준일/출처. 보유 종목 목록(즐겨찾기와 별도, localStorage `mystock.holdings`)
- **2단계(완료)**: 미 10년물·2년물(재무부), 연준 총자산 WALCL·역레포 RRPONTSYD·TGA WTREGEN(FRED→GitHub 사본, 조/억 달러로 환산), 달러인덱스(Yahoo DX-Y.NYB), CFTC COT TFF(S&P500·나스닥100 E-mini 헤지펀드 순포지션 + 자산운용사 순포지션), 보유 종목 내부자 거래(SEC Form 4 최근 90일 장내 매수 P·매도 S, 10b5-1 사전계획 표시). 카드는 금리/신용/유동성/변동성·달러/수급 그룹별. 내부자 매수는 시장 전체 집계가 하루 수천 건 서류라 보유 종목 단위로만
- **3단계(완료, 2026-12-11)**: 지표별 🟢안정/🟡주의/🔴위험 신호 + 기준값(`macro.js` 각 지표의 `rule`·`signal`, 직접 수정 가능). 시장 온도 점수 0~100 = 🟢100·🟡50·🔴0 의 가중평균(`weight`: VIX·하이일드 2, 금리차·10년물·연준 자산·달러 1, 나머지 0.5) → 70↑ 안정·40~70 주의·40↓ 위험. COT·역레포는 🔴를 주지 않음(방향 신호가 아님)
- 보유 종목 경고(`app.js` holdingWarnings): VIX 🟡🔴 + 레버리지·인버스 ETF(LEV_TICKERS + 이름 2x/3x/Ultra/레버리지), 10년물 🔴 + 미국 종목, 달러 🟡🔴 + 한국 종목, 하이일드·금리차 🔴 + 전체, 점수 🔴 + 전체
- 지표별 한 줄 의미 코멘트: `macro.js` 각 지표의 `mean`(신호 단계별 "그래서 무슨 뜻인지"), 점수 코멘트는 score.comment. 폰에서도 보이도록 마우스 툴팁이 아닌 글자로 표시
- 시장 온도 요약 카드(점수·게이지·지표별 판단+의미 목록·보유 종목 경고)는 **홈 맨 위**와 시장 온도 화면 맨 위에 같은 카드(`tempCardHtml`)로 표시
- 지표 정의(출처·설명·신호 기준)는 `server/macro.js` 의 INDICATORS 한곳에. FRED는 하루 1회, Yahoo는 1시간 캐시 → `data/macro.json`(gitignore). 실패 시 마지막 값 + "업데이트 실패" 표시, 1시간 뒤 재시도
- API 키는 환경변수만: 내 PC는 `.env`(gitignore, 서버 시작 시 자동 로드), GitHub Actions 는 저장소 Secrets. 현재 필요한 키는 `FRED_API_KEY` 하나 (Render 에 넣어도 FRED 접속이 막혀 소용없음)
- 참고용 문구 필수(매수·매도 추천 아님). GEX(옵션 감마 노출)는 무료 소스가 없어 미구현 — 유료: SpotGamma, MenthorQ, Unusual Whales, ORATS, Cboe DataShop / 무료 지수 단위 추정치: SqueezeMetrics DIX.csv

### 6차: 홈 화면 표 형태로 개편 (2026-12-10)
- 홈 (시장 온도 카드 바로 아래) **💼 내 보유 종목** 표: 종목명/보유 수량 · 총 수익(%·평가손익) · 1주 가격/평단가 · 평가금액/원금 · 일간 수익(%·오늘 손익) · 정보(국기·티커) · 5일 가격&거래량 차트. 위에 총 평가금액·총 수익·오늘 수익(원화 합산, 미국은 현재 환율) 요약
- 보유 종목 저장 형식 변경: localStorage `mystock.holdings` = `[{symbol, shares, avg}]` (평단가: 한국 원, 미국 $). 예전 문자열 배열은 자동 변환. ✎ 로 수량·평단가 입력. 시장 온도 화면과 같은 목록
- 그 아래 **⭐ 즐겨찾기** 도 같은 표 형식 (현재가·일간 등락·적정주가 대비·5일 차트)
- 5일 차트(`priceVolSvg`, 30분봉 range=5d, 5분 캐시, 미국은 프리·애프터 포함): 직전 봉보다 오른 구간·거래량 막대는 빨강, 내린 구간은 파랑. 날짜 경계는 세로 점선. 평단가는 회색 점선. 마우스 올리면 날짜·종가·거래량
- 모바일: 표 가로 스크롤 + 종목명 열 고정
- **다른 기기로 옮기기** (2026-12-11): 보유 종목·즐겨찾기는 기기별 localStorage 라 폰↔PC 가 따로임 → 보유 종목 카드의 🔗 버튼이 `#/import/<base64url JSON>` 링크 생성(폰은 공유 시트, PC는 클립보드). 링크를 열면 확인 후 **합치기**(같은 종목은 링크 값으로). 로그인 화면은 원래 해시를 hidden 필드 h 로 보내 로그인 후 그 화면으로 복귀(해시 형식만 허용). 서버 저장 자동 동기화는 미구현(Render 디스크가 재배포 때 지워짐 → 하려면 GitHub 토큰 등 영구 저장소 필요)
- **매물대**(가격대별 거래량, `volumeProfile()`: 각 봉 거래량을 저가~고가 칸에 고르게 나눠 쌓음): 종목 메인 차트 왼쪽에 희미한 가로 막대(화면에 보이는 구간 기준, 이동·확대 시 다시 계산, 노란 막대=최다 거래 가격대, `매물대` 버튼으로 켜기/끄기, localStorage `mystock.vp.main`) + 홈 5일 차트에도 같은 방식
- 두 표 모두 **적정주가(현재가 대비 상승여력)** + **옵션·공매도·다크풀 요약** 칸: `/api/flow` (index.js flowFor, 30분 캐시, sentiment.js 규칙 재사용). ▲빨강=매수 우위·공매도 낮음, ▼파랑=매도 우위·공매도 높음, 다크풀은 방향이 공개되지 않아 급증=노랑 !, 평소·한산=중립. 한국 종목은 미연동 표시

## 구조
```
server/
  index.js              HTTP 서버 + 모든 /api 라우트, 세션 판정, 적정주가 입력값 조립
  net.js                fetch 래퍼, 메모리 캐시, Yahoo crumb 처리
  symbols.js            전 종목 목록(KIND + NASDAQ Trader) → data/universe.json (24시간 캐시)
  themes.json / .js     카테고리 정의 (대표 종목 + 한국 업종 키워드 자동편입)
  valuation.js          적정주가 계산식 (PER, S-RIM, DCF, 그레이엄, 컨센서스 가중평균)
  valuation.config.json 적정주가 파라미터 (화면에서 저장 가능)
  sentiment.js          옵션·공매도·다크풀 한 줄 종합 의견 규칙
  macro.js              🌡 시장 온도 지표 정의·캐시 (/api/macro)
  diag.js               /healthz/sources 데이터 사이트 연결 진단
  sources/yahoo.js      차트(분/일/주/월), 미국 시세(프리/애프터), 기업정보, 옵션, 재무
  sources/naver.js      한국 실시간 시세, NXT, 투자지표, 재무(FnGuide), 공시, 뉴스, 수급
  sources/sec.js        미국 공시(EDGAR), XBRL 재무 보강
  sources/finra.js      공매도 거래량(Reg SHO 일별), 다크풀(ATS 주간, 업체별)
  sources/nasdaq.js     (Yahoo 차단 시) 옵션 체인, 공매도 잔고
  sources/fred.js       FRED 경제 시계열 (키: FRED_API_KEY) + GitHub 사본(mirrorSeries)
  sources/treasury.js   미 재무부 국채 수익률 곡선
  sources/cftc.js       CFTC COT 금융선물 포지션
scripts/fetch-fred.js   GitHub Actions(fred.yml)가 매일 FRED → data 브랜치 fred.json
public/                 index.html, style.css, app.js (바닐라 JS, 해시 라우팅 #/stock/NVDA/valuation)
```

## 데이터 소스와 한계 (중요 — 사용자에게 정직하게 표기)
| 항목 | 소스 | 한계 |
|---|---|---|
| 미국 시세/차트 | Yahoo Finance | 비공식 API, 실시간~수초 지연 |
| 한국 시세 | 네이버 증권 모바일 API | 비공식 API |
| 데이장(오버나잇) | Yahoo `overnightMarket*` 필드가 오면 표시 | **무료 소스에서 대부분 비어 있음** → KIS Open API 연동 필요 |
| 미국 재무 | Yahoo timeseries + SEC XBRL | Yahoo가 매출/EPS 일부를 막아 SEC로 보강 |
| 한국 재무 | 네이버(FnGuide) | 현금흐름 없음 → DCF용 FCF는 Yahoo에서 |
| 미국 공시 | SEC EDGAR | 키 불필요. User-Agent 필수 (net.js SEC_UA) |
| 한국 공시 | 네이버(KIND/DART 경유) | DART 원문은 OpenDART 키 등록 시 개선 가능 |
| 옵션 | Yahoo → (차단 시) Nasdaq.com | 15분 지연, 미국만. Nasdaq 대체 시 IV 없음·가까운 만기 9개 |
| 공매도 | FINRA Reg SHO + Yahoo 잔고 → (차단 시) Nasdaq 잔고 | 미국만. Nasdaq 대체 시 비율은 상장주식 기준. 한국은 KRX 로그인 필요로 미연동 |
| 다크풀 | FINRA ATS 주간 | 2~4주 지연 공개. 한국은 제도 없음 |
| 거시 지표(하이일드·연준 등) | FRED API | 무료 키 필요(FRED_API_KEY). **Render 클라우드에서는 접속 차단(타임아웃, IPv4도 동일)** → GitHub Actions(`.github/workflows/fred.yml`, 매일 12:30 UTC)가 `scripts/fetch-fred.js` 로 받아 `data` 브랜치 `fred.json` 에 저장 → 앱은 FRED 직접 실패 시 raw.githubusercontent 사본 읽음(1시간 캐시). 키는 GitHub 저장소 Secrets 의 `FRED_API_KEY` (내 PC는 `.env` 로 직접 접속) |
| 국채 금리·10Y−2Y | 미 재무부 일간 수익률 곡선 CSV | 키 불필요, 클라우드 OK. FRED 실패 시 금리차 대체 (sources/treasury.js) |
| VIX·달러인덱스 | Yahoo 차트 ^VIX, DX-Y.NYB | 1시간 캐시 |
| COT | CFTC 공개 API (TFF, gpe5-46if) | 키 불필요. 화요일 기준 → 금요일 공개 (sources/cftc.js) |
| 내부자 거래 | SEC EDGAR Form 4 XML | 보유 종목만, 최근 90일, 6시간 캐시 (sources/sec.js insiders) |
| SAVE(오선) | iOS 앱, 공개 API 없음 | 미연동. 앱 내부 API 무단 수집은 하지 않음 |

## 다음 단계 후보 (사용자 확인 필요)
- 한국투자증권 KIS Open API 키 → 실시간 웹소켓, 미국 주간거래(데이장), 한국 공매도/옵션
- OpenDART API 키 → 한국 공시 원문/정정공시/재무 상세
- 관심종목 가격 알림, 적정주가 대비 괴리율 스크리너

## 작업 규칙
- 데이터가 없으면 지어내지 말고 화면에 "미연동/데이터 없음"과 이유를 표시
- 새 데이터 소스는 `server/sources/`에 모듈로 추가하고 위 표 갱신
- 적정주가 계산식 변경 시 `valuation.js` 상단 주석과 화면 설명을 같이 고칠 것
