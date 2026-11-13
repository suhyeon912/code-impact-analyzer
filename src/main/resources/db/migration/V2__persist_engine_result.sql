-- ============================================================================
-- V2__persist_engine_result.sql — 엔진 결과를 그대로 저장하기 위한 보완
--
-- V1 은 "저장소 1개 = 그래프 1개" 를 가정했지만, 엔진은 프로젝트 폴더 아래의
-- 저장소 N개를 한 그래프로 합친다 (docs/02-architecture.md 2.6.1).
-- 그래서 그래프 스냅샷을 프로젝트에 매달고, 재사용 키를 저장소별 커밋 묶음으로 바꾼다.
-- ============================================================================

-- ───────────────────────────── 그래프 스냅샷 ─────────────────────────────
-- source_key : 저장소별 compare 커밋을 정렬해 해시한 값.
--              작업 트리를 분석하면 커밋으로 내용을 특정할 수 없으므로 NULL 이고 재사용하지 않는다.

ALTER TABLE graph_snapshot ADD COLUMN project_id BIGINT REFERENCES project(id);
ALTER TABLE graph_snapshot ADD COLUMN source_key VARCHAR(64);
ALTER TABLE graph_snapshot ALTER COLUMN repository_id DROP NOT NULL;
ALTER TABLE graph_snapshot ALTER COLUMN commit_sha DROP NOT NULL;
CREATE UNIQUE INDEX uq_snapshot_project_source
    ON graph_snapshot(project_id, source_key) WHERE source_key IS NOT NULL;

-- 저장한 그래프를 다시 읽어 전파를 돌리면 결과가 같아야 한다.
-- REAL(단정밀도)은 0.95 를 0.9499999 로 바꿔 임계값 비교가 어긋날 수 있으므로 배정밀도로 바꾼다.
ALTER TABLE graph_edge  ALTER COLUMN confidence TYPE DOUBLE PRECISION;
ALTER TABLE impact_node ALTER COLUMN confidence TYPE DOUBLE PRECISION;

-- ───────────────────────────── 분석 실행 ─────────────────────────────

ALTER TABLE analysis ADD COLUMN snapshot_id  BIGINT REFERENCES graph_snapshot(id);
ALTER TABLE analysis ADD COLUMN project_root VARCHAR(500);
ALTER TABLE analysis ADD COLUMN stats        JSONB NOT NULL DEFAULT '{}';   -- AnalysisStats (추출 지표)
ALTER TABLE analysis ADD COLUMN warnings     JSONB NOT NULL DEFAULT '[]';
ALTER TABLE analysis ADD COLUMN impact_stats JSONB NOT NULL DEFAULT '{}';   -- ImpactResult.Stats

-- 작업 트리 비교는 compare_ref 가 없다. 'WORKTREE' 로 적는다.
ALTER TABLE analysis_repository ALTER COLUMN base_sha    TYPE VARCHAR(40);
ALTER TABLE analysis_repository ALTER COLUMN compare_sha TYPE VARCHAR(40);

-- ───────────────────────────── 변경사항 ─────────────────────────────

ALTER TABLE changed_file ADD COLUMN repository VARCHAR(200);

-- 엔진의 변경 심볼은 매칭 실패 시 node_key 가 없고, 변경 종류 대신 판정 근거(reason)를 준다.
ALTER TABLE changed_symbol ALTER COLUMN changed_file_id DROP NOT NULL;
ALTER TABLE changed_symbol ALTER COLUMN node_key        DROP NOT NULL;
ALTER TABLE changed_symbol ALTER COLUMN change_type     DROP NOT NULL;
ALTER TABLE changed_symbol ADD COLUMN file_path VARCHAR(500);
ALTER TABLE changed_symbol ADD COLUMN name      VARCHAR(300);
ALTER TABLE changed_symbol ADD COLUMN node_type VARCHAR(20);
ALTER TABLE changed_symbol ADD COLUMN reason    VARCHAR(30);

-- ───────────────────────────── 영향 분석 결과 ─────────────────────────────

ALTER TABLE impact_node ADD COLUMN node_key VARCHAR(700);

-- 하위 점수는 측정 불가일 수 있다 (예: 테스트 코드가 없는 프로젝트). 값과 측정 여부를 함께 남긴다.
ALTER TABLE risk_score ADD COLUMN sub_scores JSONB NOT NULL DEFAULT '[]';

-- 테스트 지원 : 기존 테스트(EXISTING_TEST), 커버리지 공백(COVERAGE_GAP), 체크리스트(SCENARIO)
ALTER TABLE test_recommendation ALTER COLUMN priority TYPE REAL;
ALTER TABLE test_recommendation ADD COLUMN node_key VARCHAR(700);
ALTER TABLE test_recommendation ADD COLUMN detail   JSONB NOT NULL DEFAULT '{}';
