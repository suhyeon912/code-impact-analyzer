-- ============================================================================
-- V1__init.sql — 초기 스키마
-- 설계 근거: docs/05-graph-model.md
--
-- 문서의 DDL 을 옮기되 생성 순서만 정리하였다.
-- 문서는 repository 를 먼저 만들고 project_id 를 ALTER 로 추가하지만,
-- 신규 생성 시점에는 project 를 먼저 만들고 컬럼을 인라인으로 두는 편이 낫다.
-- 컬럼 정의와 NULL 허용 여부는 문서와 동일하다.
-- ============================================================================

-- ───────────────────────────── 프로젝트와 저장소 ─────────────────────────────
-- 하나의 애플리케이션이 여러 저장소로 쪼개져 있을 수 있다 (실측: 저장소 B = 6개 저장소).
-- 근거는 docs/02-architecture.md 2.6.1 참조.

CREATE TABLE project (
    id              BIGSERIAL PRIMARY KEY,
    name            VARCHAR(200) NOT NULL UNIQUE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE repository (
    id              BIGSERIAL PRIMARY KEY,
    project_id      BIGINT        REFERENCES project(id),
    name            VARCHAR(200)  NOT NULL,
    url             VARCHAR(500)  NOT NULL UNIQUE,
    default_branch  VARCHAR(200)  NOT NULL DEFAULT 'main',
    pat_encrypted   BYTEA,
    workspace_path  VARCHAR(500),
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT now()
);

-- ───────────────────────────── 분석 실행 ─────────────────────────────

CREATE TYPE analysis_status AS ENUM (
    'PENDING','FETCHING','DIFFING','PARSING','BUILDING_GRAPH',
    'PROPAGATING','SCORING','SELECTING_TESTS','NARRATING',
    'COMPLETED','COMPLETED_WITHOUT_NARRATION','FAILED'
);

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

-- ───────────────────────────── 그래프 스냅샷 ─────────────────────────────
-- 같은 commit_sha 에 대한 그래프는 재사용한다 (분석 config 만 달라진 경우).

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

-- ───────────────────────────── 변경사항 ─────────────────────────────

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
CREATE INDEX idx_changed_file_analysis ON changed_file(analysis_id);

CREATE TABLE changed_symbol (
    id                BIGSERIAL PRIMARY KEY,
    analysis_id       BIGINT       NOT NULL REFERENCES analysis(id) ON DELETE CASCADE,
    changed_file_id   BIGINT       NOT NULL REFERENCES changed_file(id) ON DELETE CASCADE,
    node_key          VARCHAR(700) NOT NULL,
    node_id           BIGINT       REFERENCES graph_node(id),   -- 매칭 실패 시 NULL
    change_type       VARCHAR(10)  NOT NULL,
    signature_changed BOOLEAN      NOT NULL DEFAULT false,
    added_lines       INT          NOT NULL DEFAULT 0,
    deleted_lines     INT          NOT NULL DEFAULT 0
);
CREATE INDEX idx_changed_symbol_analysis ON changed_symbol(analysis_id);

-- ───────────────────────────── 영향 분석 결과 ─────────────────────────────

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
    id               BIGSERIAL PRIMARY KEY,
    analysis_id      BIGINT      NOT NULL REFERENCES analysis(id) ON DELETE CASCADE,
    category         VARCHAR(20) NOT NULL,   -- EXISTING_TEST | SCENARIO
    test_node_id     BIGINT      REFERENCES graph_node(id),   -- EXISTING_TEST 만
    title            TEXT        NOT NULL,
    priority         SMALLINT    NOT NULL,
    covered_node_ids BIGINT[]    NOT NULL DEFAULT '{}',
    source           VARCHAR(10) NOT NULL DEFAULT 'RULE',     -- RULE | LLM
    rationale        TEXT
);
CREATE INDEX idx_test_reco_analysis ON test_recommendation(analysis_id, priority DESC);

CREATE TABLE llm_output (
    id              BIGSERIAL PRIMARY KEY,
    analysis_id     BIGINT      NOT NULL REFERENCES analysis(id) ON DELETE CASCADE,
    kind            VARCHAR(30) NOT NULL,   -- CHANGE_SUMMARY | IMPACT_EXPLANATION | FEATURE_EXPLANATION
    content         TEXT        NOT NULL,
    validated       BOOLEAN     NOT NULL DEFAULT false,
    model           VARCHAR(60),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
