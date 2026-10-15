# 05. Dependency Graph 모델과 DB 스키마

## 5.1 Node 타입

| type | 설명 | qualifiedName 예시 |
|---|---|---|
| `FILE` | 소스 파일 | `src/main/java/com/x/MemberService.java` |
| `CLASS` | Java 클래스 / 인터페이스 | `com.x.service.MemberService` |
| `METHOD` | Java 메서드 | `com.x.service.MemberServiceImpl#updateMember/1` |
| `FUNCTION` | TS 함수 | `src/api/member.ts::updateMember` |
| `COMPONENT` | React 컴포넌트 | `src/pages/MemberMng.tsx::MemberMng` |
| `SCREEN` | 라우터 경로 = 기능 단위 | `route:/member` |
| `API` | HTTP endpoint | `POST /api/member/update` |
| `SQL` | MyBatis statement | `com.x.mapper.MemberMapper.updateMember` |
| `TABLE` | DB 테이블 | `PT_MEMBER` |
| `TEST` | 테스트 메서드 / 클래스 | `com.x.MemberServiceTest#update_success` |
| `UNKNOWN` | 해석 실패 지점 | `unresolved:src/api/member.ts:42` |

`CLASS` 의 서브타입(CONTROLLER / SERVICE / MAPPER / COMPONENT)은 별도 노드 타입이 아니라
`metadata.stereotype` 에 담는다. 노드 타입을 늘리면 탐색 규칙이 조합적으로 복잡해진다.

`UNKNOWN` 은 결함이 아니라 **관측된 한계의 기록**이다. 개수와 위치를 UI 와 논문에 보고한다.

## 5.2 Edge 타입과 방향

엣지 방향은 **의존하는 쪽 → 의존되는 쪽** 으로 통일한다.
즉 화살표는 "호출한다 / 사용한다" 방향이며, 영향은 이 화살표의 **역방향**으로 전파된다.

| relationType | source → target | 의미 |
|---|---|---|
| `CONTAINS` | FILE → CLASS, CLASS → METHOD | 구조적 포함 |
| `IMPORTS` | FILE → FILE | import |
| `IMPLEMENTS` | CLASS(impl) → CLASS(interface) | 구현 |
| `EXTENDS` | CLASS → CLASS | 상속 |
| `CALLS` | METHOD → METHOD, FUNCTION → FUNCTION | 메서드/함수 호출 |
| `REQUESTS` | FUNCTION/COMPONENT → API | HTTP 호출 |
| `HANDLES` | API → METHOD | endpoint 를 처리하는 컨트롤러 메서드 |
| `EXECUTES` | METHOD → SQL | Mapper 메서드가 실행하는 SQL |
| `READS` | SQL → TABLE | SELECT |
| `WRITES` | SQL → TABLE | INSERT / UPDATE / DELETE |
| `RENDERS` | SCREEN → COMPONENT | 라우트가 렌더링하는 컴포넌트 |
| `TESTS` | TEST → 대상 노드 | 테스트 커버 관계 |

### `HANDLES` 방향에 대한 주의

`API → METHOD` 로 둔다. FE 는 API 에 의존하고, API 는 핸들러에 의존한다.
따라서 컨트롤러 메서드가 바뀌면 역방향으로 API → FE 순서로 전파되어 의도한 결과가 나온다.

```text
COMPONENT ──REQUESTS──► API ──HANDLES──► METHOD ──CALLS──► METHOD ──EXECUTES──► SQL ──WRITES──► TABLE
   (FE)                                    (Controller)      (Service)
                        ◄──────────────── 영향 전파는 이 방향 ────────────────
```

## 5.3 노드 식별자

`nodeKey` 는 스냅샷 내에서 유일한 문자열이며, DB 의 surrogate `id` 와 별개로 유지한다.
분석 간 노드를 대응시키려면(이력 비교) 안정적인 문자열 키가 필요하기 때문이다.

```text
CLASS      class:com.x.service.MemberService
METHOD     method:com.x.service.MemberServiceImpl#updateMember/1
FUNCTION   function:src/api/member.ts::updateMember
COMPONENT  component:src/pages/MemberMng.tsx::MemberMng
SCREEN     screen:/member
API        api:POST /api/member/update
SQL        sql:com.x.mapper.MemberMapper.updateMember
TABLE      table:PT_MEMBER
TEST       test:com.x.MemberServiceTest#update_success
UNKNOWN    unknown:<file>:<line>:<reason>
```

TABLE 은 대문자로 정규화한다. 스키마 접두사(`SCOTT.PT_MEMBER`)는 제거하고
`metadata.schema` 에 보관한다.

### 메서드 키에 파라미터 타입 대신 인자 개수를 쓰는 이유

메서드 키는 `#이름/인자개수` 형태다. 파라미터 타입을 넣지 않는다.

SymbolSolver 로 해석한 호출은 정확한 파라미터 타입을 알 수 있지만,
휴리스틱으로 해석한 호출은 인자 개수까지만 알 수 있다. 두 경로가 서로 다른 키를 만들면
같은 메서드가 두 노드로 갈라져 그래프가 조용히 끊어진다.
키를 인자 개수 기준으로 통일하면 두 경로의 결과가 항상 같은 노드에 모인다.

대가로 **이름과 인자 개수가 모두 같은 오버로드는 한 노드로 합쳐진다**
(`find(String)` 과 `find(Long)`). 실측 빈도를 측정해 논문의 한계점에 보고한다.
전체 시그니처는 `metadata.signature` 에 보존하므로 화면 표시에는 지장이 없다.

## 5.4 ERD

테이블 13개. 구현본은 [`src/main/resources/db/migration/V1__init.sql`](../src/main/resources/db/migration/V1__init.sql) 이다.

```mermaid
erDiagram
    project ||--o{ repository : "소속"
    project ||--o{ analysis : "대상"
    analysis ||--o{ analysis_repository : "저장소별 ref"
    repository ||--o{ analysis_repository : ""
    repository ||--o{ graph_snapshot : "커밋별 그래프"

    graph_snapshot ||--o{ graph_node : ""
    graph_snapshot ||--o{ graph_edge : ""
    graph_node ||--o{ graph_edge : "source"
    graph_node ||--o{ graph_edge : "target"

    analysis ||--o{ changed_file : ""
    changed_file ||--o{ changed_symbol : ""
    graph_node |o--o{ changed_symbol : "매칭 (실패 시 NULL)"

    analysis ||--o{ impact_node : ""
    graph_node ||--o{ impact_node : ""
    analysis ||--|| risk_score : ""
    analysis ||--o{ test_recommendation : ""
    graph_node |o--o{ test_recommendation : "EXISTING_TEST 만"
    analysis ||--o{ llm_output : ""

    project {
        bigserial id PK
        varchar name UK
        timestamptz created_at
    }
    repository {
        bigserial id PK
        bigint project_id FK "nullable"
        varchar name
        varchar url UK
        varchar default_branch
        bytea pat_encrypted "AES-GCM"
        varchar workspace_path
    }
    analysis {
        bigserial id PK
        bigint project_id FK
        analysis_status status "12종 ENUM"
        smallint progress
        text error_message
        jsonb config "임계값·가중치 스냅샷"
        timestamptz started_at
        timestamptz finished_at
    }
    analysis_repository {
        bigserial id PK
        bigint analysis_id FK
        bigint repository_id FK
        varchar base_ref
        varchar compare_ref
        char base_sha
        char compare_sha
    }
    graph_snapshot {
        bigserial id PK
        bigint repository_id FK
        char commit_sha "UK(repository_id)"
        int node_count
        int edge_count
        int unknown_count
    }
    graph_node {
        bigserial id PK
        bigint snapshot_id FK
        varchar node_key "UK(snapshot_id)"
        varchar type "FILE CLASS METHOD API SQL TABLE SCREEN ..."
        varchar name
        varchar qualified_name
        varchar file_path
        int start_line
        int end_line
        int fan_in
        int fan_out
        jsonb metadata
    }
    graph_edge {
        bigserial id PK
        bigint snapshot_id FK
        bigint source_node_id FK
        bigint target_node_id FK
        varchar relation_type "CALLS EXECUTES WRITES READS ..."
        real confidence
        jsonb evidence "file line method"
    }
    changed_file {
        bigserial id PK
        bigint analysis_id FK
        varchar path
        varchar old_path "RENAME 시"
        varchar change_type "ADD MODIFY DELETE RENAME"
        int added_lines
        int deleted_lines
        jsonb hunks
    }
    changed_symbol {
        bigserial id PK
        bigint analysis_id FK
        bigint changed_file_id FK
        varchar node_key
        bigint node_id FK "nullable"
        varchar change_type
        boolean signature_changed
        int added_lines
        int deleted_lines
    }
    impact_node {
        bigserial id PK
        bigint analysis_id FK
        bigint node_id FK
        varchar kind "CHANGED CODE_IMPACT DATA_FOOTPRINT DATA_COUPLED"
        real confidence
        smallint depth
        jsonb evidence_path "증거 경로"
    }
    risk_score {
        bigint analysis_id PK
        real total
        varchar level "LOW MEDIUM HIGH CRITICAL"
        real change_risk
        real dependency_risk
        real data_risk
        real api_risk
        real test_risk
        jsonb weights "재현용"
        jsonb contributors
    }
    test_recommendation {
        bigserial id PK
        bigint analysis_id FK
        varchar category "EXISTING_TEST SCENARIO"
        bigint test_node_id FK "nullable"
        text title
        smallint priority
        bigint covered_node_ids "BIGINT[]"
        varchar source "RULE LLM"
        text rationale
    }
    llm_output {
        bigserial id PK
        bigint analysis_id FK
        varchar kind
        text content
        boolean validated
        varchar model
    }
```

### 네 영역으로 나뉜다

| 영역 | 테이블 | 생명주기 |
|---|---|---|
| 대상 등록 | `project` `repository` | 사용자가 등록, 영구 |
| 분석 실행 | `analysis` `analysis_repository` | 실행 1회당 1건 |
| 그래프 스냅샷 | `graph_snapshot` `graph_node` `graph_edge` | **커밋 단위로 재사용** |
| 분석 결과 | `changed_file` `changed_symbol` `impact_node` `risk_score` `test_recommendation` `llm_output` | analysis 삭제 시 CASCADE |

### 설계 판단 세 가지

**그래프를 analysis 가 아니라 commit 에 매단다.** `graph_snapshot` 이 `repository_id + commit_sha` 로 유일하므로, 임계값만 바꿔 재분석할 때 파싱을 건너뛴다. 그래프는 커밋의 함수이지 분석 설정의 함수가 아니다.

**`analysis` 는 `repository` 가 아니라 `project` 를 가리킨다.** 실측에서 저장소 B 가 6개 저장소로 쪼개져 있었고, 하나의 논리적 변경이 여러 저장소에 걸쳐 있었다. 저장소별 base/compare 는 `analysis_repository` 가 따로 들고 있다.

**`changed_symbol.node_id` 와 `test_recommendation.test_node_id` 는 NULL 을 허용한다.** 변경된 심볼이 그래프에서 매칭되지 않는 경우(삭제된 파일, 해석 실패)를 0 이나 임의 값으로 채우지 않는다. 매칭 실패는 그 자체가 보고 대상이다.

## 5.5 DDL

```sql
-- ─────────────────────────────── 저장소와 분석 실행 ───────────────────────────────

CREATE TABLE repository (
    id              BIGSERIAL PRIMARY KEY,
    name            VARCHAR(200)  NOT NULL,
    url             VARCHAR(500)  NOT NULL UNIQUE,
    default_branch  VARCHAR(200)  NOT NULL DEFAULT 'main',
    pat_encrypted   BYTEA,
    workspace_path  VARCHAR(500),
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE TYPE analysis_status AS ENUM (
    'PENDING','FETCHING','DIFFING','PARSING','BUILDING_GRAPH',
    'PROPAGATING','SCORING','SELECTING_TESTS','NARRATING',
    'COMPLETED','COMPLETED_WITHOUT_NARRATION','FAILED'
);

-- 하나의 애플리케이션이 여러 저장소로 쪼개져 있을 수 있다 (실측: 저장소 B = 6개 저장소).
-- 근거는 02-architecture.md 2.6.1 참조.
CREATE TABLE project (
    id              BIGSERIAL PRIMARY KEY,
    name            VARCHAR(200) NOT NULL UNIQUE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);

ALTER TABLE repository ADD COLUMN project_id BIGINT REFERENCES project(id);

CREATE TABLE analysis (
    id              BIGSERIAL PRIMARY KEY,
    project_id      BIGINT       NOT NULL REFERENCES project(id),
    status          analysis_status NOT NULL DEFAULT 'PENDING',
    progress        SMALLINT     NOT NULL DEFAULT 0,
    error_message   TEXT,
    config          JSONB        NOT NULL DEFAULT '{}',   -- 임계값, 가중치 스냅샷
    started_at      TIMESTAMPTZ,
    finished_at     TIMESTAMPTZ,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX idx_analysis_project_created ON analysis(project_id, created_at DESC);

-- 분석 1회 = 저장소 N개. 저장소마다 비교 대상 ref 를 따로 지정한다.
CREATE TABLE analysis_repository (
    id              BIGSERIAL PRIMARY KEY,
    analysis_id     BIGINT       NOT NULL REFERENCES analysis(id) ON DELETE CASCADE,
    repository_id   BIGINT       NOT NULL REFERENCES repository(id),
    base_ref        VARCHAR(200) NOT NULL,
    compare_ref     VARCHAR(200) NOT NULL,
    base_sha        CHAR(40),
    compare_sha     CHAR(40),
    UNIQUE (analysis_id, repository_id)
);

-- ─────────────────────────────── 그래프 스냅샷 ───────────────────────────────
-- 같은 compare_sha 에 대한 그래프는 재사용한다 (분석 config 만 달라진 경우).

CREATE TABLE graph_snapshot (
    id              BIGSERIAL PRIMARY KEY,
    repository_id   BIGINT      NOT NULL REFERENCES repository(id),
    commit_sha      CHAR(40)    NOT NULL,
    node_count      INT         NOT NULL DEFAULT 0,
    edge_count      INT         NOT NULL DEFAULT 0,
    unknown_count   INT         NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (repository_id, commit_sha)
);

CREATE TABLE graph_node (
    id              BIGSERIAL PRIMARY KEY,
    snapshot_id     BIGINT       NOT NULL REFERENCES graph_snapshot(id) ON DELETE CASCADE,
    node_key        VARCHAR(700) NOT NULL,
    type            VARCHAR(20)  NOT NULL,
    name            VARCHAR(300) NOT NULL,
    qualified_name  VARCHAR(700),
    file_path       VARCHAR(500),
    start_line      INT,
    end_line        INT,
    fan_in          INT          NOT NULL DEFAULT 0,
    fan_out         INT          NOT NULL DEFAULT 0,
    metadata        JSONB        NOT NULL DEFAULT '{}',
    UNIQUE (snapshot_id, node_key)
);
CREATE INDEX idx_node_snapshot_type ON graph_node(snapshot_id, type);
CREATE INDEX idx_node_file          ON graph_node(snapshot_id, file_path);

CREATE TABLE graph_edge (
    id              BIGSERIAL PRIMARY KEY,
    snapshot_id     BIGINT      NOT NULL REFERENCES graph_snapshot(id) ON DELETE CASCADE,
    source_node_id  BIGINT      NOT NULL REFERENCES graph_node(id) ON DELETE CASCADE,
    target_node_id  BIGINT      NOT NULL REFERENCES graph_node(id) ON DELETE CASCADE,
    relation_type   VARCHAR(20) NOT NULL,
    confidence      REAL        NOT NULL DEFAULT 1.0,
    evidence        JSONB       NOT NULL DEFAULT '{}',    -- {file, line, method:"symbol-solver"}
    UNIQUE (snapshot_id, source_node_id, target_node_id, relation_type)
);
CREATE INDEX idx_edge_target ON graph_edge(snapshot_id, target_node_id);   -- 역방향 탐색용
CREATE INDEX idx_edge_source ON graph_edge(snapshot_id, source_node_id);

-- ─────────────────────────────── 변경사항 ───────────────────────────────

CREATE TABLE changed_file (
    id              BIGSERIAL PRIMARY KEY,
    analysis_id     BIGINT       NOT NULL REFERENCES analysis(id) ON DELETE CASCADE,
    path            VARCHAR(500) NOT NULL,
    old_path        VARCHAR(500),
    change_type     VARCHAR(10)  NOT NULL,   -- ADD MODIFY DELETE RENAME
    added_lines     INT          NOT NULL DEFAULT 0,
    deleted_lines   INT          NOT NULL DEFAULT 0,
    hunks           JSONB        NOT NULL DEFAULT '[]'
);

CREATE TABLE changed_symbol (
    id              BIGSERIAL PRIMARY KEY,
    analysis_id     BIGINT       NOT NULL REFERENCES analysis(id) ON DELETE CASCADE,
    changed_file_id BIGINT       NOT NULL REFERENCES changed_file(id) ON DELETE CASCADE,
    node_key        VARCHAR(700) NOT NULL,
    node_id         BIGINT       REFERENCES graph_node(id),   -- 매칭 실패 시 NULL
    change_type     VARCHAR(10)  NOT NULL,
    signature_changed BOOLEAN    NOT NULL DEFAULT false,
    added_lines     INT          NOT NULL DEFAULT 0,
    deleted_lines   INT          NOT NULL DEFAULT 0
);

-- ─────────────────────────────── 영향 분석 결과 ───────────────────────────────

CREATE TABLE impact_node (
    id              BIGSERIAL PRIMARY KEY,
    analysis_id     BIGINT      NOT NULL REFERENCES analysis(id) ON DELETE CASCADE,
    node_id         BIGINT      NOT NULL REFERENCES graph_node(id),
    kind            VARCHAR(20) NOT NULL,   -- CHANGED | CODE_IMPACT | DATA_FOOTPRINT | DATA_COUPLED
    confidence      REAL        NOT NULL,
    depth           SMALLINT    NOT NULL,
    evidence_path   JSONB       NOT NULL DEFAULT '[]',  -- [{nodeId, relationType, confidence}, ...]
    UNIQUE (analysis_id, node_id, kind)
);
CREATE INDEX idx_impact_analysis_conf ON impact_node(analysis_id, confidence DESC);

CREATE TABLE risk_score (
    analysis_id     BIGINT PRIMARY KEY REFERENCES analysis(id) ON DELETE CASCADE,
    total           REAL        NOT NULL,
    level           VARCHAR(10) NOT NULL,   -- LOW MEDIUM HIGH CRITICAL
    change_risk     REAL NOT NULL,
    dependency_risk REAL NOT NULL,
    data_risk       REAL NOT NULL,
    api_risk        REAL NOT NULL,
    test_risk       REAL NOT NULL,
    weights         JSONB NOT NULL,          -- 계산 당시 가중치 (재현성)
    contributors    JSONB NOT NULL DEFAULT '[]'
);

CREATE TABLE test_recommendation (
    id              BIGSERIAL PRIMARY KEY,
    analysis_id     BIGINT      NOT NULL REFERENCES analysis(id) ON DELETE CASCADE,
    category        VARCHAR(20) NOT NULL,   -- EXISTING_TEST | SCENARIO
    test_node_id    BIGINT      REFERENCES graph_node(id),   -- EXISTING_TEST 만
    title           TEXT        NOT NULL,
    priority        SMALLINT    NOT NULL,
    covered_node_ids BIGINT[]   NOT NULL DEFAULT '{}',
    source          VARCHAR(10) NOT NULL DEFAULT 'RULE',    -- RULE | LLM
    rationale       TEXT
);

CREATE TABLE llm_output (
    id              BIGSERIAL PRIMARY KEY,
    analysis_id     BIGINT      NOT NULL REFERENCES analysis(id) ON DELETE CASCADE,
    kind            VARCHAR(30) NOT NULL,   -- CHANGE_SUMMARY | IMPACT_EXPLANATION | FEATURE_EXPLANATION
    content         TEXT        NOT NULL,
    validated       BOOLEAN     NOT NULL DEFAULT false,
    model           VARCHAR(60),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

## 5.6 스냅샷 재사용 정책

`graph_snapshot` 은 `(repository_id, commit_sha)` 로 유일하다.
같은 커밋을 다시 분석하면 파싱을 건너뛰고 기존 스냅샷을 그대로 사용한다.
분석 설정(임계값, 가중치)만 바꿔 재실행하는 경우 수 초 내에 끝난다.

스냅샷은 저장소당 최근 10개만 유지하고 나머지는 배치로 삭제한다.
노드 9,000 / 엣지 25,000 기준 스냅샷 1개가 약 8MB 이므로 10개면 80MB 수준이다.

## 5.7 메모리 적재 구조

```java
final class GraphIndex {
    Map<Long, GraphNode>       nodes;        // id → node
    Map<String, Long>          keyToId;      // nodeKey → id
    Map<Long, List<GraphEdge>> outgoing;     // source → edges
    Map<Long, List<GraphEdge>> incoming;     // target → edges   (역방향 탐색의 핵심)
    Map<Long, List<GraphEdge>> tableWriters; // TABLE id → WRITES 엣지
    Map<Long, List<GraphEdge>> tableReaders; // TABLE id → READS 엣지
}
```

`incoming` 이 있어야 역방향 탐색이 O(E) 로 끝난다.
`tableWriters` / `tableReaders` 는 데이터 결합 재전파(3단계)를 위한 전용 인덱스다.
DB 조회는 스냅샷당 2회(노드 전체, 엣지 전체)로 끝내고 나머지는 메모리에서 처리한다.
