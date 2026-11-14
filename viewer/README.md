# viewer — 분석 결과 뷰어

분석 서버에 저장된 결과(또는 엔진 CLI 가 내보낸 JSON)를 화면으로 보여준다.
설계 문서 [10-frontend.md](../docs/10-frontend.md) 의 화면 7종을 모두 구현했다.

| 화면 | 보여주는 것 |
|---|---|
| 대시보드 | 프로젝트별 분석 수와 최근 위험도, 기간별 평균 Risk·등급 분포, Risk 추이(SVG), 최근 분석 |
| 저장소 · 비교 | 프로젝트 폴더 등록·선택, Base(브랜치/커밋)·Compare(작업 트리/HEAD), 고급 설정, 단계별 진행 |
| 영향 보고 | 요약 카드, 코드 영향 / 데이터 결합 / 데이터 발자국 목록, 증거 경로, 위험도 상세 |
| 의존 그래프 | 계층형 배치 (화면 → API → Controller → Service → Mapper → SQL → 테이블). 왼쪽은 변경 코드의 체인, 오른쪽은 데이터 결합으로 도달한 체인 |
| 변경사항 | 변경 파일과 변경 심볼, 귀속 방식(선언 내부 / 클래스 구조 / 제외) |
| 테스트 지원 | 재실행 권장 테스트, 기능 테스트 체크리스트(리뷰 요청용 복사), 커버리지 공백 |
| 분석 이력 | 프로젝트·Risk 등급·기간 필터, 비교 기준, 변경/영향 건수, 열기·삭제 |

## 데이터 출처

화면은 분석 서버의 REST API(`/api/v1/analyses/{id}/*`, [09-api.md](../docs/09-api.md))에서 데이터를 받는다.
`src/api.ts` 가 API 응답을 화면이 쓰는 모양으로 바꾸므로, 화면 컴포넌트는 데이터 출처를 모른다.

| 출처 | 언제 |
|---|---|
| 서버의 분석 결과 | 서버가 켜져 있으면 기본. 상단 목록에서 고르고, **새 분석** 으로 프로젝트 폴더와 비교 기준을 넣어 실행한다 |
| 예제 데이터 (`public/data/`) | 서버에 연결되지 않을 때. 검증용 예제 저장소(`fixtures/sample-project.bundle`)의 결과 |
| 결과 파일 열기 | 엔진 CLI 가 `--out` 으로 내보낸 JSON |

회사 저장소의 분석 결과는 `public/data/` 에 넣지 않는다.

## 실행

1. DB : 프로젝트 루트에서 `docker compose up -d` (PostgreSQL 16)
2. 분석 서버 : 프로젝트 루트에서 `./gradlew bootRun` (8080, JDK 21). 화면 분석기를 쓰려면 `ts-analyzer` 폴더에서 `npm ci` 를 한 번 실행
3. 화면 : 이 폴더에서

```bash
npm install
npm run dev        # http://localhost:5173  (/api 요청은 8080 으로 넘긴다)
```

## 데이터 다시 만들기 (프로젝트 루트에서)

```bash
./gradlew runEngine -Pargs="--project fixtures/sample-project --base HEAD~1 --out viewer/public/data/sample-default.json"
./gradlew runEngine -Pargs="--project fixtures/sample-project --base HEAD~1 --data-coupling false --out viewer/public/data/sample-control.json"
```

`fixtures/sample-project` 가 없으면 번들에서 복원한다: `git clone fixtures/sample-project.bundle fixtures/sample-project`
