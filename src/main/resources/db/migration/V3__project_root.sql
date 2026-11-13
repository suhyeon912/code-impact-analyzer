-- ============================================================================
-- V3__project_root.sql — 프로젝트를 폴더 경로로 등록 (저장소·비교 화면, M01)
--
-- 분석 단위는 "Git 저장소 1개" 가 아니라 "저장소들이 들어 있는 프로젝트 폴더" 다.
-- 같은 이름의 폴더가 여러 곳에 있을 수 있으므로 유일 키를 이름에서 경로로 옮긴다.
-- ============================================================================

ALTER TABLE project ADD COLUMN root_path VARCHAR(500);

-- 기존 프로젝트는 가장 최근 분석의 폴더를 경로로 삼는다.
UPDATE project p
   SET root_path = (SELECT a.project_root FROM analysis a
                     WHERE a.project_id = p.id AND a.project_root IS NOT NULL
                     ORDER BY a.id DESC LIMIT 1);

ALTER TABLE project DROP CONSTRAINT project_name_key;
CREATE UNIQUE INDEX uq_project_root ON project(root_path) WHERE root_path IS NOT NULL;
