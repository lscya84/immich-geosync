# Immich GeoSync

Immich 사진의 대한민국 위치 정보를 한국어 주소로 보정하고, 반복 보정이 필요한 좌표 클러스터를 Admin UI에서 편리하게 관리하는 **worker + admin 통합 모듈**입니다.

- GitHub: https://github.com/lscya84/immich-geosync
- Docker Hub: https://hub.docker.com/r/lscya84/immich-geosync
- Releases: https://github.com/lscya84/immich-geosync/releases

---

## API 키 설정

주소 조회에는 [VWorld](https://www.vworld.kr/dev/vapis.do) 또는 [네이버 클라우드 Maps](https://www.ncloud.com/product/applicationService/maps) 중 한 공급자 이상이 필요합니다. 관리자 화면의 네이버 지도 표시에는 별도로 네이버 지도 사용 설정이 필요합니다.


## Immich v3 호환 메모

- Immich `v3`의 `asset_exif`, `asset_file`, `asset.originalFileName`, `asset.fileCreatedAt` 구조를 기준으로 동작합니다.
- 어드민 미리보기는 편집 여부(`asset.isEdited`)에 맞는 preview/thumbnail 파일을 우선 선택합니다.
- 어드민의 좌표 이동 기능은 Immich `v3`의 `lockedProperties` 중 `latitude`, `longitude` 잠금 자산을 건너뜁니다.
- 어드민 preview 전송은 기본 `/usr/src/app/upload`뿐 아니라 `UPLOAD_LOCATION` 기준 custom media path도 지원합니다.

---

## 🏗️ 시스템 아키텍처 및 상세 작동 원리

이 프로젝트는 하나의 코드베이스에서 두 개의 고유 컨테이너로 역할을 분할하여 구동합니다. 두 서비스는 같은 Immich PostgreSQL 데이터베이스와 공유 `.env` 환경 변수 설정을 마운트하여 긴밀하게 협업합니다.

### 🧩 1. `immich-geosync-worker` (보정 워커)
`updater.js` 엔진을 통해 백그라운드에서 주기적으로 데이터베이스를 전수조사하여 무주소 좌표들을 보정합니다. API 트래픽을 최소화하기 위한 **3단계 공간 지능형 파이프라인**을 제공합니다.

대한민국 본토 경계 검증에는 public domain인 **Natural Earth 1:110m** 경계를 사용하며, 일반화된 해안선 오차와 주요 도서 지역은 별도 허용영역으로 보완합니다. 최종 자동 반영은 API가 반환한 대한민국 시도명 검증까지 통과해야 합니다.

* **1단계: 대상 추출**
  * 대한민국 경위도 영역(`latitude` 32.8~38.7, `longitude` 124.5~132)에 포함된 사진들 중 아직 한글 주소(`city`, `state` 등)가 채워지지 않았거나 누락된 대상을 선별합니다. (옵션 `--force` 실행 시 전체 전수 재보정 가능)
* **2단계: 결정론적 공간격자 클러스터링**
  * 동일한 GPS 좌표를 먼저 하나로 집계한 뒤, 한국 중심 위도 기준의 로컬 미터 좌표와 고정 공간격자(기본값 `15m`)로 묶습니다. DB 조회 순서가 달라도 클러스터 구성이 유지되며, 역지오코딩 대표점은 평균 가상점이 아닌 실제 촬영 좌표 중에서 선택합니다.
* **3단계: 지능형 3-Track 주소 업데이트**
  * **Override Track (수동 규칙):** 각 사진 좌표가 관리자가 지도 위에 그린 커스텀 다각형(Polygon Rule) 구역 안에 속하면 API 호출 없이 사용자가 수동 설정한 건물명/주소를 할당합니다. 자동 클러스터가 경계를 걸쳐도 바깥 사진에는 규칙이 전파되지 않습니다.
  * **Fast Track (로컬 고속 캐시):** 이미 분석했던 클러스터는 공급자 중립적인 DB/메모리 하이브리드 캐시 테이블(`custom_geo_geocode_cache`)에 보관되어 캐시 데이터로 일괄 갱신 처리됩니다.
  * **API Track (실시간 역지오코딩):** 캐시에 없는 새로운 좌표만 정밀 매핑하여 **VWorld API** 및 **NAVER Maps API**를 순차 탐색하여 정확한 한국어 법정동 및 도로명 주소를 수집/저장합니다.
  * **Boundary Validation (경계 검증):** 여러 좌표가 퍼진 클러스터는 대표점과 북/남/동/서 극점의 행정주소를 비교합니다. 대한민국 경계 밖이거나 공급자·극점 주소가 다르면 `review_required`로 보류하여 사진 주소를 자동 변경하지 않습니다.
  * **Structured Address Cache:** 국가, 시도, 시군구·동, 법정동, 도로명주소, 지번주소, 건물명, 공급자와 검증상태를 각각 저장합니다. Immich에는 기존 호환 형식의 `country/state/city`만 반영합니다.
  * **Negative Cache (실패 방지 캐시):** 지리적 예외로 역지오코딩 결과가 존재하지 않는 좌표군은 실패 캐시(`not_found`)로 격리하여 무의미한 유료 API 낭비를 사전에 자동 차단합니다.

### 🗺️ 2. `immich-geosync-admin` (클러스터 맵 에디터 & 웹 어드민)
`admin-server.js`로 브라우저 운영 제어 환경을 제공하며, 네이버 지도 API와 연동된 완전한 지도 시각화 제어 도구를 구현합니다.

* **폴리곤 맵 에디터 (Override Polygon Editor)**
  * 지도(네이버 지도 백그라운드) 위에서 원하는 범위(아파트, 학교, 내 집, 캠핑장 등)를 마우스로 직접 다각형으로 그리고 명칭과 우선순위를 부여할 수 있습니다.
  * 이 범주 안의 모든 사진들은 외부 Geocoding 결과에 상관없이 해당 주소와 사용자 커스텀 장소명(예: `우리 집`, `가평 OO 캠핑장`)으로 무조건 강제 매핑됩니다.
* **클러스터별 개별 사진 탐색 & 실시간 미리보기 (Cluster Media Browser)**
  * 지도상의 임의의 좌표 핀(최소 단위 클러스터)을 선택하면, **그곳에서 촬영된 모든 사진 목록이 우측 패널에 실시간 썸네일 미리보기(Thumbnail Preview)로 노출**됩니다.
  * Immich 업로드 물리 경로(`/usr/src/app/upload`)를 마운트하여 DB 속 메타데이터와 파일 실체를 실시간 매핑하기 때문에 가능한 강력한 탐색 기능입니다.
* **클러스터 드래그 앤 드롭 좌표 조정 기능 (GPS Precision Dragger)**
  * 오차가 있는 GPS 신호나 카메라 기기의 왜곡으로 인해 엉뚱한 곳에 찍힌 사진 클러스터를 지도상에서 실시간으로 드래그할 수 있습니다.
  * 우측 패널의 **"좌표 수정" 핀 버튼**을 누르면 지도에 활성 오렌지 핀이 등장하며, **원하는 올바른 위치로 마우스 드래그한 후 [저장]을 누르는 즉시 해당 클러스터에 귀속된 수십~수백 장의 모든 사진 위경도 EXIF 정보가 일괄 변환 및 업데이트**됩니다!
* **워커 실시간 실황 관제 (Live Monitor)**
  * 워커의 동작 상태, DB 연결 성공율, 처리 진행률(진행 비율 %)을 실시간으로 추적합니다.
  * 하단에 일체형으로 빌드된 웹 터미널 창을 통해 최신 분석 로그가 실시간 오토 스크롤되며 자동 새로고침(10초 주기 온오프), 클립보드 복사, 텍스트 파일로 전체 다운로드 기능 등을 지원합니다.

---

## ⚙️ 스마트한 환경 설정 (Web UI 지원)

기존 서버의 `.env` 텍스트 파일을 직접 수정할 필요 없이, **Admin Web의 '설정' 탭**에서 주요 구동 설정 변수들을 안전하게 조절할 수 있습니다.

* **완벽한 보안 마스킹:** VWorld API Key, NAVER Client ID/Secret 등 민감 정보는 UI 상에서 마스킹(`****`) 처리되어 가려집니다. 값을 비워둔 채 저장하면 기존 설정 값을 안전하게 보존합니다.
* **입력값 유효성 검증:** 시간 주기, 반경 미터(m) 값 등은 엔진에서 안전하게 정수 형식 등으로 사전 검증 후 저장하므로 파일 손상 위험이 없습니다.
* **반영 기준:** 설정을 Web UI에서 변경/저장한 뒤 아래의 재기동 명령을 수행하면 새로운 설정이 런타임에 완벽히 적용됩니다.

```bash
# Web UI에서 설정을 저장한 후 적용을 위해 두 컨테이너를 함께 재기동합니다.
docker compose restart immich-geosync-worker immich-geosync-admin
```

---

## 🚀 빠른 시작 (Quick Start)

### 📌 디렉터리 독립성 안내 (반드시 Immich compose 폴더에 둘 필요가 없습니다)
본 모듈은 Immich 서비스와 **같은 디렉터리에 설치하지 않고 서버 내 임의의 별도 경로(예: `/docker/immich-geosync`)에 단독으로 구성할 수 있습니다.** 
임의 폴더에 두더라도 아래의 **도커 네트워크 가이드**를 준수하면 자동으로 DB 컨테이너를 탐색하여 완벽하게 통신합니다.

### 1) `.env` 환경 변수 준비
구동할 디렉터리에 `.env` 파일을 생성하고 하단 설정을 입력합니다.

```env
# 데이터베이스 연결 정보 (자신의 DB 컨테이너 이름 또는 외부 IP 주소로 지정 가능)
DB_HOSTNAME=immich_postgres
DB_PORT=5432
DB_USERNAME=postgres
DB_PASSWORD=***
DB_DATABASE_NAME=immich

# 국내 역지오코딩 API 설정 (하나 이상 설정, 미사용 키는 비움)
VWORLD_API_KEY=***
NAVER_CLIENT_ID=your_naver_client_id_here
NAVER_CLIENT_SECRET=***

# 동작 제어 설정
INTERVAL_HOURS=24
STEP_DELAY_MS=100
CLUSTER_RADIUS_METERS=15
APPEND_BUILDING_NAME=true
API_TIMEOUT_MS=10000
NAVER_API_TIMEOUT_MS=10000
BOUNDARY_VALIDATION_MIN_SPAN_METERS=10

# Admin UI 포트 및 경로
ADMIN_PORT=3030
ADMIN_ENV_PATH=/app/.env
UPLOAD_LOCATION=/path/to/immich/upload
```

### 2) docker-compose.yml 서비스 구성
사용자의 실제 도커 네트워크명(기본값은 보통 `immich` 또는 `default` 계열)으로 브릿지 연결을 하도록 `networks` 구성을 추가한 유연한 템플릿입니다.

```yaml
version: "3"

services:
  immich-geosync-worker:
    container_name: immich_geosync_worker
    image: lscya84/immich-geosync:latest
    restart: always
    volumes:
      # 독립된 폴더일 경우 절대 경로로 매핑(예: /docker/immich/.env)하거나, 현재 폴더의 .env를 마운트합니다.
      - ./.env:/app/.env:ro
    environment:
      - DB_HOSTNAME=immich_postgres # Immich DB 서비스명과 통일
    networks:
      - immich-network # Immich 컨테이너들이 사용하는 외부 네트워크와 통합

  immich-geosync-admin:
    container_name: immich_geosync_admin
    image: lscya84/immich-geosync:latest
    command: ["node", "admin-server.js"]
    restart: always
    ports:
      - "3030:3030"
    volumes:
      - ./.env:/app/.env
      # Immich의 업로드 디렉터리(사진 물리 파일 경로)를 매핑해 줍니다.
      - /path/to/immich/upload:/usr/src/app/upload:ro
    environment:
      - DB_HOSTNAME=immich_postgres
      - ADMIN_PORT=${ADMIN_PORT:-3030}
      - ADMIN_ENV_PATH=/app/.env
      - UPLOAD_LOCATION=/usr/src/app/upload
    networks:
      - immich-network

networks:
  # 이미 실행 중인 Immich 도커 네트워크가 있는 경우, external 옵션을 활성화하여 그 안에 동적으로 가입시킵니다.
  immich-network:
    name: immich_default # 또는 immich_immich-network 등 사용자의 실제 네트워크 이름을 적어주세요.
    external: true
```

### 3) 일괄 기동 및 접속
도커 컴포즈 명령을 활용해 **한 번의 입력으로 모든 프로세스를 한 번에 기동**할 수 있습니다.

```bash
# 전체 구성요소 일괄 백그라운드 시작
docker compose up -d
```

서비스가 정상적으로 켜졌다면 브라우저를 열고 관리 페이지로 접속합니다:
👉 **`http://<서버IP>:3030/admin/`**

---

## 🛠️ 주요 운영 명령어

### 워커 강제 전체 사진 전수 재처리
기존에 이미 주소 보정이 끝난 사진들까지 완전히 새 좌표 기준으로 강제 리스캔할 때 실행합니다:
```bash
docker compose exec immich-geosync-worker node updater.js --force
```

### 캐시 수동 만료 소거
```bash
docker compose exec immich-geosync-worker node updater.js --clear-cache-only
```

### 개별 좌표 결과 사전 프리뷰 테스트
```bash
docker compose exec immich-geosync-worker node reverse_geocode.js 37.5665 126.9780
```

## 운영 및 해상 위치 처리

### DB 재접속과 주소 API 이중화

워커는 DB 연결 실패 시 실패한 클라이언트를 닫고 새 연결을 만듭니다. 기본 10회까지 시도하며 대기 시간은 2초부터 최대 30초까지 늘립니다. DB 인증·권한 오류는 즉시 보고합니다.

- `VWORLD_API_KEY` 또는 네이버의 `NAVER_CLIENT_ID`와 `NAVER_CLIENT_SECRET` 한 쌍을 설정합니다. 사용하지 않는 값은 비워 두세요.
- 두 공급자가 있으면 VWorld를 먼저 확인하고 주소가 없거나 불완전하거나 요청이 실패하면 네이버를 사용합니다. 건물명 보강을 켜면 주소가 있어도 네이버를 조회할 수 있습니다. 네이버가 실패해도 유효한 VWorld 주소는 사용합니다.
- 워커 시작 시와 이후 24시간 이상 지난 첫 작업에서 서울시청 기준점을 공급자별로 한 번 조회합니다. 이 호출은 API 할당량을 사용하며 사진 조회 건수에는 포함되지 않습니다.
- VWorld의 `EXPIRE_KEY`는 만료, HTTP 401·403은 인증 거부로 로그에 남깁니다. 해당 인증 정보는 1시간 보류한 뒤 다음 요청에서 재확인합니다. 환경 변수로 키를 교체했다면 컨테이너를 다시 생성하세요.
- 설정된 공급자 모두가 정상 응답으로 주소 없음을 확인한 경우에만 새 주소 없음 캐시를 만듭니다. 한쪽이 인증·통신 오류이고 다른 쪽도 주소를 찾지 못하면 다음 작업에서 다시 시도합니다.

### 국내 섬과 해안 지명

[OpenStreetMap 기여자](https://www.openstreetmap.org/copyright)의 한국 자료와 [GeoNames](https://www.geonames.org/)의 한글 지명을 별도 색인으로 내장합니다. [원본·라이선스·재생성 방법](lib/coast/README.md)을 참고하세요.

- 섬과 해안 지명 자료 4,993건에는 같은 곳의 여러 도형과 출처별 중복이 포함됩니다. 고유 섬 개수가 아닙니다. 이름이 없는 섬이나 누락된 시설도 있습니다.
- 반경 50km 안의 가장 가까운 등록 지형을 찾습니다. 도형은 가장 가까운 선분 위 지점, 점 자료는 등록 위치를 기준으로 그룹 대표점까지의 근사 거리와 8방위를 계산합니다.
- 지명을 찾지 못하면 해안선까지의 거리만 표시하고 10km 이상은 하한만 표시합니다. 대마도 북단은 기존 대한해협 기준점으로만 사용합니다. 해외 주소 조회는 지원하지 않습니다.
- 등록된 섬 내부이거나 해안선 또는 지명 기준에서 약 2km 미만이면 해상 추정을 보류합니다. 지도 오차·매립지·동명 지형·GPS 오차에 유의하세요. 이 결과로 행정구역이나 영해를 판단할 수 없습니다.

### 해상 위치를 Immich에 표시하는 방법

설정한 모든 공급자가 HTTP 200과 함께 주소 없음(VWorld `NOT_FOUND`, 네이버 코드 `3`)을 반환할 때 해상 여부를 확인합니다.
워커가 [내장 해안선 자료](lib/coast/README.md)로 대표점과 그룹의 모든 사진을 확인합니다.
모두 바다 위에 있고 지도상 해안에서 약 2km 이상 떨어져 있으면 Immich의 `asset_exif`에 추정 위치를 기록합니다.

| 필드 | 저장 방식 |
| --- | --- |
| `state` | 서해, 대한해협, 동해, 남해, 제주 인근 해역 중 추정 해역명. 구분이 어려우면 해상 |
| `city` | 예를 들어 함박도 기준 서쪽 약 4.1km 해상 (추정) |
| `country` | 기존 값 유지. 비어 있어도 국가를 추정하지 않음 |
| `latitude`, `longitude` | 원래 GPS 유지 |

- 사진 파일은 수정하지 않습니다. 해상 처리에서는 기존 한글 도시명을 보호하며 작업 도중 GPS나 지역 정보가 바뀐 사진도 건너뜁니다.
  기존 영문 도시명과 시도 값은 추정 위치로 교체될 수 있습니다.
- 유효한 주소 없음 캐시도 다음 작업에서 추가 API 호출 없이 판정합니다.
  해상 캐시는 `status=not_found`, `failure_reason=offshore:…`로 보관하며 자동 만료되지 않습니다.
  같은 그룹에 새 사진이 들어오면 좌표를 다시 확인하고 외부 API 조회 없이 표시합니다.
- 일반 주소 없음은 지역명 매핑으로 해결되지 않으면 기본 90일간 보류합니다.
  `NOT_FOUND_CACHE_TTL_DAYS`를 지정한 경우 그 값을 따릅니다.
  인증·통신 오류는 주소 없음으로 저장하지 않으며 다음 작업에서 재시도합니다.
- `node updater.js --retry-not-found`는 한 번 실행하며 기존 해상 추정 사진까지 포함해 주소 없음 캐시를 무시합니다.
  정상 주소 캐시는 유지합니다. 실제 주소가 확인되면 일반 주소 처리 규칙이 적용됩니다.
- `GSHHG_FILE=off` 또는 해안선 로드 실패 시 새 해상 위치를 기록하지 않습니다.
  이미 기록한 위치는 유지됩니다. 전체 캐시를 비우면 해상 캐시도 삭제됩니다.

### 경계 주소와 행정구역 변경

- 여러 GPS가 섞인 자동 그룹은 좌표별로 주소를 조회합니다. 동일한 좌표의 사진은 결과를 공유합니다. 경계 양쪽의 사진을 구분할 수 있으며 최초 API 호출 수가 늘어날 수 있습니다.
- 두 주소의 깊이가 다르거나 동·리만 다르면 일치하는 행정구역 단위까지만 사용합니다. 시도 또는 첫 시군구가 다르면 검토 대기로 남기며, 공급자 한 곳에서만 유효한 주소를 반환하면 해당 주소를 사용합니다.
- 기존 전라남도·광주광역시는 [전남광주통합특별시](https://www.gwangju.go.kr/contentsView.do?pageId=jngj122)로, 강원도·전라북도·제주도는 각각 현재 특별자치도 명칭으로 정규화합니다. 기존에 완료된 사진 전체를 소급 수정하지 않습니다.
- `node updater.js --refresh-offshore`는 기존 해상 추정 문구와 해상 캐시가 있는 사진만 새 지명 기준으로 다시 계산합니다. 주소 API를 호출하지 않으며 국가와 GPS를 보존합니다.

### 운영 자동화 도구

- `tools/refresh-landmarks.py 출력폴더`는 [자료 생성 도구](lib/coast/README.md)의 의존성과 curl을 사용해 두 원본을 내려받습니다. 새 임시 디렉터리에서 색인을 만들고 최소 건수와 주요 지명을 검증합니다. 기존 원본을 재사용하려면 두 번째 인수로 KR.zip과 kr.osm.pbf가 있는 폴더를 전달하세요.
- 갱신은 월 1회 권장합니다. 성공한 결과를 별도의 버전 폴더로 옮기고 같은 상위 폴더에서 `current` 상대 심볼릭 링크를 원자적으로 교체하세요. 상위 폴더를 워커의 `/app/landmark-updates`에 읽기 전용으로 마운트하면 다음 작업부터 두 색인을 함께 사용합니다. 자료가 잘못되면 기존 색인을 유지합니다.
- `tools/telegram-alert.py 상태파일`은 호스트에서 실행합니다. 표준 입력으로 Docker `logs --timestamps` 결과를 전달하고 `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`를 지정합니다. 인증키 만료·거부만 고정 문구로 전송하며 원문, 키, 좌표는 전송하지 않습니다. 동일 장애는 24시간 중복을 억제하고 복구 후 재발 시 다시 알립니다. 실패 시 재시도할 수 있도록 다음 실행에서 최근 로그를 겹쳐 읽으세요.
- 배포 이미지 자체에는 호스트 타이머와 Telegram 인증 정보가 포함되지 않습니다.
