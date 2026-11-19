# 09. REST API 설계

기본 경로 `/api/v1`. 인증은 v1 에서 단일 사용자 가정으로 생략한다.
모든 응답은 `application/json`, 오류는 RFC 7807 `application/problem+json`.

## 9.1 엔드포인트 목록

| Method | Path | 설명 | 화면 |
|---|---|---|---|
| GET | `/repositories` | 등록 저장소 목록 | Dashboard, Compare |
| POST | `/repositories` | 저장소 등록 (URL, PAT) | Compare |
| DELETE | `/repositories/{id}` | 저장소 삭제 | Compare |
| GET | `/repositories/{id}/refs` | 브랜치·태그 목록 | Compare |
| GET | `/repositories/{id}/commits?ref=&limit=` | 커밋 목록 | Compare |
| POST | `/analyses` | 분석 실행 (비동기) | Compare |
| GET | `/analyses?repositoryId=&page=` | 분석 이력 | History, Dashboard |
| GET | `/analyses/{id}` | 상태 + 진행률 (폴링) | 전체 |
| DELETE | `/analyses/{id}` | 분석 삭제 | History |
| GET | `/analyses/{id}/changes` | 변경 파일·심볼·diff | Changes |
| GET | `/analyses/{id}/impact` | 영향 노드 목록 (필터·정렬) | Impact Report |
| GET | `/analyses/{id}/impact/{nodeId}/path` | 증거 경로 | Impact Report, Graph |
| GET | `/analyses/{id}/graph` | 그래프 서브셋 | Graph |
| GET | `/analyses/{id}/risk` | Risk 상세 | Impact Report |
| POST | `/analyses/{id}/risk/recalculate` | 가중치만 바꿔 재계산 | Impact Report |
| GET | `/analyses/{id}/tests` | 테스트 추천 + 공백 | Test Support |
| GET | `/analyses/{id}/narration` | LLM 산출물 | Impact Report |
| GET | `/dashboard/summary` | 통계 집계 | Dashboard |

## 9.2 분석 실행

```http
POST /api/v1/analyses
Content-Type: application/json

{
  "repositoryId": 1,
  "baseRef": "develop",
  "compareRef": "feature/member",
  "config": {
    "confidenceThreshold": 0.15,
    "fanInThreshold": 30,
    "dataCouplingFactor": 0.6,
    "enableDataCoupling": true,
    "enableLlm": true
  }
}
```

```http
202 Accepted
Location: /api/v1/analyses/42

{ "id": 42, "status": "PENDING", "progress": 0 }
```

`config` 를 생략하면 서버 기본값을 사용한다.
`enableDataCoupling` 을 `false` 로 주면 순수 코드 기반 CIA 로 동작하며,
이것이 실험의 대조군 실행 경로다([12-evaluation.md](12-evaluation.md)).

## 9.3 상태 폴링

```http
GET /api/v1/analyses/42

{
  "id": 42,
  "repository": { "id": 1, "name": "sample-project" },
  "baseRef": "develop",   "baseSha": "a1b2c3d",
  "compareRef": "feature/member", "compareSha": "a73de42",
  "status": "PROPAGATING",
  "progress": 68,
  "startedAt": "2026-03-04T09:12:00Z",
  "summary": null
}
```

`COMPLETED` 시 `summary` 가 채워진다.

```json
"summary": {
  "changedFiles": 4, "changedSymbols": 7,
  "impactedNodes": 17, "impactedScreens": 3, "impactedApis": 2,
  "dataCoupledFeatures": 2,
  "riskTotal": 78.4, "riskLevel": "HIGH",
  "recommendedTests": 6, "coverageGaps": 4,
  "unknownCount": 3, "truncated": false
}
```

클라이언트는 TanStack Query 의 `refetchInterval` 을 2초로 두고
터미널 상태(`COMPLETED`, `COMPLETED_WITHOUT_NARRATION`, `FAILED`)에서 중단한다.

## 9.4 영향 노드 조회

```http
GET /api/v1/analyses/42/impact
      ?kind=CODE_IMPACT,DATA_COUPLED
      &type=API,SCREEN,METHOD
      &minConfidence=0.3
      &sort=confidence,desc
      &page=0&size=50
```

```json
{
  "content": [
    {
      "nodeId": 9134,
      "nodeKey": "screen:/member",
      "type": "SCREEN",
      "name": "/member",
      "filePath": "src/router/routes.tsx",
      "startLine": 31,
      "kind": "CODE_IMPACT",
      "confidence": 0.81,
      "depth": 5,
      "hasTest": false
    }
  ],
  "page": { "number": 0, "size": 50, "totalElements": 17 },
  "facets": {
    "byKind": { "CHANGED": 7, "CODE_IMPACT": 12, "DATA_FOOTPRINT": 9, "DATA_COUPLED": 5 },
    "byType": { "METHOD": 11, "API": 2, "SCREEN": 3, "SQL": 4, "TABLE": 2 }
  }
}
```

`facets` 를 함께 내려서 필터 UI 가 별도 요청 없이 개수를 표시할 수 있게 한다.

## 9.5 증거 경로

```http
GET /api/v1/analyses/42/impact/9134/path
```

```json
{
  "nodeId": 9134,
  "confidence": 0.81,
  "steps": [
    { "nodeId": 8801, "nodeKey": "method:...MemberServiceImpl#updateMember(...)",
      "relation": "CHANGED",  "confidence": 1.00, "filePath": "...", "line": 44 },
    { "nodeId": 8790, "nodeKey": "method:...MemberController#updateMember(...)",
      "relation": "CALLS",    "confidence": 0.95, "filePath": "...", "line": 27 },
    { "nodeId": 8712, "nodeKey": "api:POST /api/member/update",
      "relation": "HANDLES",  "confidence": 0.95 },
    { "nodeId": 9022, "nodeKey": "function:src/api/member.ts::updateMember",
      "relation": "REQUESTS", "confidence": 0.90, "filePath": "...", "line": 12 },
    { "nodeId": 9101, "nodeKey": "component:src/pages/MemberMng.tsx::MemberMng",
      "relation": "CALLS",    "confidence": 0.86 },
    { "nodeId": 9134, "nodeKey": "screen:/member",
      "relation": "RENDERS",  "confidence": 0.81 }
  ]
}
```

## 9.6 그래프 조회

전체 그래프(수천 노드)를 그대로 내리면 React Flow 가 멈춘다. 서브셋만 내린다.

```http
GET /api/v1/analyses/42/graph
      ?focus=9134            (선택. 특정 노드 중심)
      &hops=2
      &minConfidence=0.3
      &maxNodes=150
```

```json
{
  "nodes": [
    { "id": 8801, "key": "method:...", "type": "METHOD", "label": "updateMember",
      "sublabel": "MemberServiceImpl", "kind": "CHANGED",
      "confidence": 1.0, "layer": "SERVICE", "fanIn": 3 }
  ],
  "edges": [
    { "id": 51204, "source": 8790, "target": 8801,
      "relation": "CALLS", "confidence": 0.95, "onImpactPath": true }
  ],
  "truncated": false,
  "layers": ["SCREEN","COMPONENT","API","CONTROLLER","SERVICE","MAPPER","SQL","TABLE"]
}
```

`layer` 는 프런트가 계층형 레이아웃을 잡는 데 쓴다.
서버가 계층을 정해 주면 클라이언트가 노드 타입별 분기 로직을 갖지 않아도 된다.

## 9.7 Risk 재계산

```http
POST /api/v1/analyses/42/risk/recalculate
{ "weights": { "change": 0.15, "dependency": 0.30, "data": 0.25, "api": 0.15, "test": 0.15 } }
```

하위 점수는 이미 저장되어 있으므로 가중합만 다시 계산한다. 응답 시간 10ms 미만.
가중치 합이 1이 아니면 400 을 반환한다.

## 9.7.1 구현하면서 바꾼 점 (2026-11, 10~11주차)

| 설계 | 구현 | 이유 |
|---|---|---|
| `/repositories` (원격 URL + PAT 등록) | `/projects` (프로젝트 폴더 등록) | 엔진은 폴더 아래의 저장소 N개를 한 그래프로 분석한다. 회사 저장소 인증 정보를 서버에 두지 않는다 |
| `POST /analyses` 의 `repositoryId` | `projectId` 또는 `projectPath` | 등록하지 않은 폴더도 바로 분석할 수 있게 하고, 분석하면 자동 등록한다 |
| `compareRef` 에 아무 브랜치 | 생략(작업 트리), `HEAD`, 또는 아무 브랜치·커밋 | 그래프는 체크아웃된 소스로 만들어지므로, 지금 HEAD 가 아닌 커밋은 서버가 저장소들을 임시 폴더에 복제해 그 커밋을 체크아웃한 뒤 분석한다 (12주차, `CommitCheckout`). 작업 폴더는 바뀌지 않는다 |
| `GET /impact` | `includePath=true` 추가 | 화면이 노드마다 9.5 를 따로 부르지 않게 한다 |
| `POST /risk/recalculate` | 결과를 저장하지 않음 | 화면에서 가중치를 바꿔 보는 용도 |
| (없음) | `GET /analyses/{id}/changes/diff?repository=&path=` 추가 | 변경사항 화면의 diff 보기. 파일 내용은 저장하지 않고 저장된 base·compare 커밋으로 그때 만든다 (300KB 에서 자름) |

```http
GET    /api/v1/projects                      등록 프로젝트 (최근 분석 요약 포함)
POST   /api/v1/projects                      { "rootPath": "D:/workspace/app", "name": "app" } → 201
DELETE /api/v1/projects/{id}                 분석 기록이 있으면 409
GET    /api/v1/projects/{id}/refs            저장소별 브랜치·태그·작업 트리 상태, 공통 브랜치
GET    /api/v1/projects/{id}/commits?ref=&limit=   최근 커밋 (저장소가 여럿이면 합쳐서 시간순)
GET    /api/v1/workspace/folders             등록 대화상자용 : workspace 바로 아래 폴더 { name, path, repositories, projectId }
```

workspace 의 뿌리는 `impact.workspace` (환경 변수 `IMPACT_WORKSPACE_ROOT`, 기본 `./workspace`) 이고,
docker compose 에서는 `/workspace` 다. 숨김 폴더는 빼고, `repositories` 는 폴더 아래(깊이 3 이내) Git 저장소 수,
`projectId` 는 이미 등록된 폴더일 때만 있다.

## 9.8 오류 응답

```json
{
  "type": "https://impact.local/errors/repository-too-large",
  "title": "저장소 크기 제한 초과",
  "status": 422,
  "detail": "소스 파일 7,412개 (제한 5,000개)",
  "analysisId": 42
}
```

| 상황 | status | type |
|---|---|---|
| 저장소 인증 실패 | 401 | `repository-auth-failed` |
| ref 없음 | 404 | `ref-not-found` |
| 크기 초과 | 422 | `repository-too-large` |
| 분석 진행 중 중복 요청 | 409 | `analysis-in-progress` |
| 파싱 전면 실패 | 500 | `parsing-failed` |

PAT 값은 어떤 오류 응답과 로그에도 포함되지 않도록 마스킹 필터를 적용한다.
