package com.gradproject.impact.repository;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;

/** 분석 실행 한 건의 상태와 요약. 상태 값은 V1 의 analysis_status 와 같다. */
@Repository
public class AnalysisStore {

    public enum Status {
        PENDING, FETCHING, DIFFING, PARSING, BUILDING_GRAPH, PROPAGATING, SCORING,
        SELECTING_TESTS, NARRATING, COMPLETED, COMPLETED_WITHOUT_NARRATION, FAILED
    }

    public record AnalysisRow(long id, long projectId, Status status, int progress,
                              String errorMessage, Long snapshotId, String projectRoot,
                              OffsetDateTime startedAt, OffsetDateTime finishedAt) {
    }

    private final JdbcTemplate jdbc;

    public AnalysisStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public long create(long projectId, String projectRoot, String configJson) {
        return jdbc.queryForObject("""
                INSERT INTO analysis(project_id, project_root, config) VALUES (?, ?, ?::jsonb)
                RETURNING id""", Long.class, projectId, projectRoot, configJson);
    }

    public void start(long id) {
        jdbc.update("UPDATE analysis SET started_at = now() WHERE id = ?", id);
    }

    public void progress(long id, Status status, int progress) {
        jdbc.update("UPDATE analysis SET status = ?::analysis_status, progress = ? WHERE id = ?",
                status.name(), progress, id);
    }

    public void addRepository(long analysisId, long repositoryId, String baseRef, String compareRef,
                              String baseSha, String compareSha) {
        jdbc.update("""
                INSERT INTO analysis_repository(analysis_id, repository_id, base_ref, compare_ref, base_sha, compare_sha)
                VALUES (?, ?, ?, ?, ?, ?)""", analysisId, repositoryId, baseRef, compareRef, baseSha, compareSha);
    }

    public void complete(long id, long snapshotId, String statsJson, String warningsJson, String impactStatsJson) {
        jdbc.update("""
                UPDATE analysis
                   SET status = 'COMPLETED', progress = 100, finished_at = now(),
                       snapshot_id = ?, stats = ?::jsonb, warnings = ?::jsonb, impact_stats = ?::jsonb
                 WHERE id = ?""", snapshotId, statsJson, warningsJson, impactStatsJson, id);
    }

    public void fail(long id, String message) {
        jdbc.update("""
                UPDATE analysis SET status = 'FAILED', error_message = ?, finished_at = now()
                 WHERE id = ?""", message, id);
    }

    /** 끝나지 않은 상태 (완료·실패가 아닌 것). */
    private static final String RUNNING = "status NOT IN ('COMPLETED','COMPLETED_WITHOUT_NARRATION','FAILED')";

    public Optional<Long> findRunning(String projectRoot) {
        return jdbc.query("SELECT id FROM analysis WHERE project_root = ? AND " + RUNNING + " ORDER BY id LIMIT 1",
                (rs, i) -> rs.getLong(1), projectRoot).stream().findFirst();
    }

    /** 서버가 분석 도중 내려가면 그 분석은 영영 끝나지 않으므로, 시작할 때 실패로 정리한다. */
    public int failInterrupted() {
        return jdbc.update("UPDATE analysis SET status = 'FAILED', finished_at = now(),"
                + " error_message = '서버 재시작으로 분석이 중단되었습니다.' WHERE " + RUNNING);
    }

    /** 결과 행은 ON DELETE CASCADE 로 함께 지워진다. 그래프 스냅샷은 다른 분석이 재사용할 수 있어 남긴다. */
    public boolean delete(long id) {
        return jdbc.update("DELETE FROM analysis WHERE id = ?", id) > 0;
    }

    public Optional<AnalysisRow> find(long id) {
        List<AnalysisRow> rows = jdbc.query("""
                SELECT id, project_id, status::text AS status, progress, error_message, snapshot_id,
                       project_root, started_at, finished_at
                  FROM analysis WHERE id = ?""",
                (rs, i) -> new AnalysisRow(
                        rs.getLong("id"), rs.getLong("project_id"), Status.valueOf(rs.getString("status")),
                        rs.getInt("progress"), rs.getString("error_message"),
                        (Long) rs.getObject("snapshot_id"), rs.getString("project_root"),
                        rs.getObject("started_at", OffsetDateTime.class),
                        rs.getObject("finished_at", OffsetDateTime.class)),
                id);
        return rows.stream().findFirst();
    }
}
