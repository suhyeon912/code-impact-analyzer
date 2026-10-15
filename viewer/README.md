# viewer — 분석 결과 뷰어

분석 엔진 CLI 가 `--out` 으로 내보낸 JSON 을 화면으로 보여준다.
설계 문서 [10-frontend.md](../docs/10-frontend.md) 의 화면 중 **영향 보고 · 의존 그래프 · 변경사항 · 테스트 지원** 4종을 먼저 구현했다.

| 화면 | 보여주는 것 |
|---|---|
| 영향 보고 | 요약 카드, 코드 영향 / 데이터 결합 / 데이터 발자국 목록, 증거 경로, 위험도 상세 |
| 의존 그래프 | 계층형 배치 (화면 → API → Controller → Service → Mapper → SQL → 테이블). 왼쪽은 변경 코드의 체인, 오른쪽은 데이터 결합으로 도달한 체인 |
| 변경사항 | 변경 파일과 변경 심볼, 귀속 방식(선언 내부 / 클래스 구조 / 제외) |
| 테스트 지원 | 재실행 권장 테스트, 기능 테스트 체크리스트(리뷰 요청용 복사), 커버리지 공백 |

## 데이터 출처 — 중간 단계

설계상 화면은 REST API(`/api/v1/analyses/{id}/*`)에서 데이터를 받는다.
API 와 DB 가 준비되기 전까지는 **엔진이 내보낸 JSON 파일을 직접 읽는다.**
JSON 구조가 API 응답과 같은 정보를 담고 있으므로, API 가 생기면 `App.tsx` 의 데이터 불러오기만 바꾸면 된다.

`public/data/` 의 기본 데이터는 검증용 예제 저장소(`fixtures/sample-project.bundle`)의 결과다.
회사 저장소의 분석 결과는 이 폴더에 넣지 않는다. 다른 결과는 화면의 **결과 파일 열기** 로 연다.

## 실행

```bash
npm install
npm run dev        # http://localhost:5173
```

## 데이터 다시 만들기 (프로젝트 루트에서)

```bash
./gradlew runEngine -Pargs="--project fixtures/sample-project --base HEAD~1 --out viewer/public/data/sample-default.json"
./gradlew runEngine -Pargs="--project fixtures/sample-project --base HEAD~1 --data-coupling false --out viewer/public/data/sample-control.json"
```

`fixtures/sample-project` 가 없으면 번들에서 복원한다: `git clone fixtures/sample-project.bundle fixtures/sample-project`
