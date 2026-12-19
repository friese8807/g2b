# 용인 와이페이 지도

경기지역화폐 **용인 와이페이** 가맹점을 지도에서 업종별로 찾는 휴대폰 웹앱(PWA)이에요. 홈 화면에 추가해서 앱처럼 써요.

- 주소: `https://friese8807.github.io/g2b/ypay-map/` (GitHub Pages — `main` 브랜치에서 나감)
- 기본 위치: 기흥역 일대

## 할 수 있는 것

| 기능 | 내용 |
|---|---|
| 업종별 마커 | 음식점·카페·빵·마트·식품·병원·약국·학원·교육·미용·뷰티·쇼핑·의류·주유·자동차·생활·서비스·기타 — 색과 아이콘으로 구분 |
| 마커 묶음 | 멀리서 보면 숫자 동그라미로 묶이고, 누르면 확대 (카카오 MarkerClusterer) |
| 거르기 | 업종 칩(여러 개), 상호·업종·주소 검색, 구(기흥·수지·처인) + 읍·면·동 |
| 현재 위치 | 오른쪽 아래 버튼. 집 버튼은 기흥역으로 |
| 주변 목록 | 지도에 보이는 범위의 가맹점을 거리순으로 (현재 위치 → 없으면 지도 가운데 기준) |
| 상세 카드 | 상호·업종·도로명주소(지번)·전화·거리 + 바로가기 |
| 바로가기 | 전화 걸기(`tel:`), 카카오맵 보기·길찾기(`map.kakao.com/link/map`, `/link/to` 좌표 링크), 네이버 지도 검색, 네이버 예약 검색, 음식점·카페는 캐치테이블 검색 |

> 네이버·캐치테이블은 가게별 예약 페이지 주소를 알 수 없어서 **상호 + 동네로 검색한 결과**로 연결해요(화면에도 '검색 링크'라고 표시).
> 캐치테이블 검색 주소(`app.catchtable.co.kr/ct/search/total?keyword=`)는 캐치테이블이 바꾸면 고쳐야 해요.

## 처음 설정 (계정 주인만 할 수 있는 것)

### 1) 카카오맵 JavaScript 키 (지도 표시용)

> 지금은 올포오션(badapan)과 같은 카카오 앱의 JavaScript 키를 `config.js` 에 넣어 두었어요. 그 앱에 `https://friese8807.github.io` 가 이미 등록돼 있어서 따로 할 일은 없어요. 다른 키를 쓰고 싶을 때만 아래 순서대로 하세요.

1. <https://developers.kakao.com> 로그인 → **내 애플리케이션 → 애플리케이션 추가하기** (이름 예: 와이페이 지도)
2. **앱 설정 → 앱 키**에서 **JavaScript 키** 복사 — REST API 키·어드민 키는 쓰지 않아요
3. **앱 설정 → 플랫폼 → Web → 사이트 도메인 등록**에 배포 도메인을 넣고 저장
   - `https://friese8807.github.io` (경로 `/g2b/ypay-map/` 는 넣지 않아요 — 도메인만)
   - 컴퓨터에서 시험할 때만 `http://localhost:8000` 도 추가
4. **제품 설정 → 카카오맵 → 사용 설정 ON** (2024년 말 이후 만든 앱은 기본이 꺼져 있어요)
5. 키 넣기 — 셋 중 편한 것 하나
   - 앱 **설정 탭**(또는 지도 화면 안내 카드)에 붙여 넣기 → 그 휴대폰에만 저장
   - 주소 뒤에 `?kakao=키` 를 붙여 한 번 열기 → 저장되고 주소에서 지워짐
   - `ypay-map/config.js` 의 `kakaoKey` 에 넣고 커밋 → 모든 사람이 바로 지도 사용
     (JavaScript 키는 등록한 도메인에서만 동작해서 공개돼도 다른 사이트에서 못 써요)

키가 없거나 도메인이 등록되지 않으면 지도 자리에 안내 카드가 뜨고, **주변 목록**은 그대로 쓸 수 있어요.

### 2) 경기데이터드림 인증키 (가맹점 자료용)

1. <https://data.gg.go.kr> 로그인 → **마이페이지 → 인증키 발급** (또는 'RegionMnyFacltStus / 경기지역화폐 가맹점 현황' 페이지에서 인증키 신청)
2. 저장소 **Settings → Secrets and variables → Actions → New repository secret**
   - 이름 `GG_API_KEY`, 값 = 인증키
   - (선택) `KAKAO_REST_KEY` = 카카오 **REST API 키** — 좌표가 빈 가맹점을 주소로 찾아 채워요
3. **Actions → 와이페이 가맹점 자료 → Run workflow**
   → `ypay-map/data/yongin.json` 이 만들어져 커밋되고, 그 뒤로는 매달 2일 새벽에 자동으로 다시 받아요.

자료가 생기기 전에는 `data/sample.json`(예시 가맹점 419곳, 이름 앞에 '예시', 전화번호 000)으로 화면이 동작해요. 머리글 오른쪽에 '예시 자료'라고 보여요.

## 자료 구조와 수집 스크립트

브라우저에서 경기데이터드림 API를 바로 부르면 CORS와 인증키 노출 문제가 있어서, 미리 받아 정적 JSON으로 둬요.

```bash
GG_API_KEY=인증키 node ypay-map/tools/fetch_ypay.mjs          # Node 18+, 패키지 필요 없음
# 선택: KAKAO_REST_KEY=REST키 — 좌표 없는 곳을 주소로 찾아 채움
```

- 호출: `https://openapi.gg.go.kr/RegionMnyFacltStus?KEY=…&Type=json&pIndex=N&pSize=1000&SIGUN_NM=용인시`
- 폐업·휴업은 빼고, 같은 상호+주소는 한 번만
- 오류 응답(`RESULT.CODE = ERROR-…`)은 0건으로 넘기지 않고 실패로 멈춰요
- 결과(`data/yongin.json`): `{ std, n, noXY, ind:[업종 이름…], rows:[[상호, 업종번호, 도로명, 지번, 전화, 위도, 경도], …] }`
- 업종 묶음(음식점·카페…)은 앱 안의 `CATS` 규칙(업종 이름 글자)으로 나눠요. 이상하게 나뉘는 업종이 있으면 `CATS` 의 `re` 를 고치면 돼요.
- 예시 자료 다시 만들기: `python3 ypay-map/tools/make_sample.py`

## 파일

| 파일 | 내용 |
|---|---|
| `index.html` | 앱 전체(공통 키트 + 지도·목록·설정) |
| `config.js` | 선택 설정(카카오 키). 비워 두면 화면에서 입력받음 |
| `data/sample.json` | 예시 자료 |
| `data/yongin.json` | 실제 자료 (Actions가 만듦) |
| `tools/fetch_ypay.mjs` | 경기데이터드림 수집 스크립트 |
| `tools/make_sample.py` | 예시 자료 만들기 |
| `manifest.webmanifest`, `sw.js`, `version.txt`, `icon-*-v2.png` | 홈 화면 앱(PWA) 구성 |
| `../.github/workflows/ypay-data.yml` | 매달 자료 받기 |

## 배포할 때

화면 코드를 바꾸면 `python3 scripts/bump_version.py ypay-map`(웹앱 키트)로 `version.txt`·`BUILD`·서비스 워커 캐시 이름을 함께 올려요. 앱을 다시 열면 새 버전이 자동으로 떠요.
