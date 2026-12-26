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

### 2) 실제 가맹점 자료 (경기데이터드림)

경기데이터드림(openapi.gg.go.kr)은 **해외 접속을 막아요**. GitHub Actions(미국 서버)에서는 연결 시간 초과로 실패해서(2026-12 확인), **한국에 있는 휴대폰에서** 받아요.

1. <https://data.gg.go.kr> 로그인 → 인증키 발급 (활용 URL: `https://friese8807.github.io/g2b/ypay-map/`)
2. 앱 **설정 → 실제 자료 받기 → 이 휴대폰으로 받기**에 인증키를 넣고 **용인시 가맹점 받기**
   - 인증키와 자료는 그 휴대폰에만 저장돼요(IndexedDB). 다시 받으면 새 자료로 바뀌어요.
3. 브라우저가 막아서(CORS) 안 받아지면 → data.gg.go.kr 에서 **경기지역화폐 가맹점 현황 CSV**를 내려받아 **CSV 파일로 가져오기**
   - UTF-8·EUC-KR 모두 읽고, 경기도 전체 파일이어도 용인시만 골라 담아요.
4. (선택) 모든 휴대폰에서 같은 자료를 보려면 **받은 자료 다루기 → 파일로 저장**한 `yongin.json` 을 저장소 `ypay-map/data/` 에 올려요.
   앱은 이 휴대폰 자료와 저장소 자료 중 **받은 날이 최근인 것**을 써요.

자료가 생기기 전에는 `data/sample.json`(예시 가맹점 419곳, 이름 앞에 '예시', 전화번호 000)으로 화면이 동작해요. 머리글 오른쪽에 '예시 자료'라고 보여요.

`.github/workflows/ypay-data.yml` 은 매달 자동 실행을 껐어요(해외 차단 때문). 접속이 풀렸는지 볼 때만 수동 실행 — 실패해도 경고만 남겨요.

### 3) NAS 에서 매달 자동으로 받기 (추천)

국내에 있는 NAS 는 해외 차단에 걸리지 않을 것으로 보고 만든 방식이에요. NAS 가 자료를 받아 `main` 의 `data/yongin.json` 에 올리면 모든 휴대폰에서 같은 자료가 보여요. 앱 주소는 그대로예요.

1. NAS 의 `docker/ypay` 폴더에 `nas/` 의 파일과 `tools/fetch_ypay.mjs` 를 함께 넣고, 빈 `data` 폴더를 만들어요.
2. GitHub → Settings → Developer settings → **Fine-grained tokens** 에서 토큰을 만들어요. 저장소는 `g2b` 하나만, 권한은 **Contents: Read and write** 만.
3. `ypay.env.example` 을 `ypay.env` 로 복사해 `GG_API_KEY`, `GH_TOKEN` 을 채워요.
4. 시놀로지는 Container Manager → 프로젝트 → 생성 → 그 폴더 선택(QNAP 은 Container Station). SSH 는 `docker compose up -d`.
5. 로그에 `GitHub main 에 올림` 이 나오면 끝이에요.

- 켜면 바로 한 번 받고, 그 뒤로는 매달 1일 새벽 4시에 받아요. 실패하면 다음 날 새벽 4시에 다시 해요.
- 0곳이거나 지난 자료의 70% 아래로 줄면 올리지 않아요. 내용이 같으면 커밋하지 않아요.
- 지금 바로 다시 받기: `docker exec ypay-data node /app/run.mjs --once`
- 토큰이 만료되면 로그에 `HTTP 401` 이 나와요. 새 토큰을 `ypay.env` 에 넣고 프로젝트를 다시 만들어요(재시작만으로는 새 값이 안 들어가요).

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
| `data/yongin.json` | 실제 자료 (NAS가 만듦) |
| `tools/fetch_ypay.mjs` | 경기데이터드림 수집 스크립트 |
| `nas/` | NAS 에서 매달 받아 올리는 Docker 구성 |
| `tools/make_sample.py` | 예시 자료 만들기 |
| `manifest.webmanifest`, `sw.js`, `version.txt`, `icon-*-v2.png` | 홈 화면 앱(PWA) 구성 |
| `../.github/workflows/ypay-data.yml` | 자료 받기 수동 실행 (해외 차단 확인용) |

## 배포할 때

화면 코드를 바꾸면 `python3 scripts/bump_version.py ypay-map`(웹앱 키트)로 `version.txt`·`BUILD`·서비스 워커 캐시 이름을 함께 올려요. 앱을 다시 열면 새 버전이 자동으로 떠요.
