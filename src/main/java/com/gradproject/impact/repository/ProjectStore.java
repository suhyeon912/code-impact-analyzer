package com.gradproject.impact.repository;

import com.fasterxml.jackson.annotation.JsonInclude;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;

/**
 * 프로젝트와 저장소. 프로젝트 = 개발자 PC 의 프로젝트 폴더(그 아래 Git 저장소 N개).
 * 저장소 URL 자리에는 {@code file:<절대 경로>} 를 넣는다. 원격 clone 등록은 지원하지 않는다.
 */
@Repository
public class ProjectStore {

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ProjectRow(long id, String name, String rootPath, OffsetDateTime createdAt,
                             Long lastAnalysisId, String lastStatus, String lastRiskLevel, Double lastRiskTotal,
                             OffsetDateTime lastAnalyzedAt, long analysisCount) {
    }

    private static final String SELECT = """
            SELECT p.id, p.name, p.root_path, p.created_at,
                   la.id AS last_id, la.status::text AS last_status, r.level AS last_level, r.total AS last_total,
                   la.created_at AS last_at,
                   (SELECT count(*) FROM analysis x WHERE x.project_id = p.id) AS analysis_count
              FROM project p
              LEFT JOIN LATERAL (SELECT a.id, a.status, a.created_at FROM analysis a
                                  WHERE a.project_id = p.id ORDER BY a.id DESC LIMIT 1) la ON true
              LEFT JOIN risk_score r ON r.analysis_id = la.id
            """;

    private final JdbcTemplate jdbc;

    public ProjectStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** 경로로 찾고, 없으면 등록한다. 이미 있으면 이름을 바꾸지 않는다. */
    public long findOrCreateByRoot(String rootPath, String name) {
        return jdbc.queryForObject("""
                INSERT INTO project(name, root_path) VALUES (?, ?)
                ON CONFLICT (root_path) WHERE root_path IS NOT NULL DO UPDATE SET root_path = EXCLUDED.root_path
                RETURNING id""", Long.class, name, rootPath);
    }

    /** 저장소 등록 화면 : 같은 경로가 있으면 이름만 바꾼다. */
    public long register(String rootPath, String name) {
        return jdbc.queryForObject("""
                INSERT INTO project(name, root_path) VALUES (?, ?)
                ON CONFLICT (root_path) WHERE root_path IS NOT NULL DO UPDATE SET name = EXCLUDED.name
                RETURNING id""", Long.class, name, rootPath);
    }

    public List<ProjectRow> list() {
        return jdbc.query(SELECT + " WHERE p.root_path IS NOT NULL ORDER BY coalesce(la.created_at, p.created_at) DESC",
                (rs, i) -> row(rs));
    }

    public Optional<ProjectRow> find(long id) {
        return jdbc.query(SELECT + " WHERE p.id = ?", (rs, i) -> row(rs), id).stream().findFirst();
    }

    /**
     * 분석 기록이 있으면 지우지 않는다. 분석 이력이 근거 자료이기 때문이다.
     * 분석을 모두 지운 뒤에도 남는 그래프 스냅샷과 저장소 행이 프로젝트를 참조하므로 함께 정리한다.
     * 다른 분석이 아직 쓰는 저장소 행은 지우지 않고 소속만 비운다.
     */
    @Transactional
    public boolean deleteIfUnused(long id) {
        Integer used = jdbc.queryForObject("SELECT count(*) FROM analysis WHERE project_id = ?", Integer.class, id);
        if (used != null && used > 0) {
            return false;
        }
        jdbc.update("""
                DELETE FROM graph_snapshot s
                 WHERE (s.project_id = ? OR s.repository_id IN (SELECT r.id FROM repository r WHERE r.project_id = ?))
                   AND NOT EXISTS (SELECT 1 FROM analysis a WHERE a.snapshot_id = s.id)""", id, id);
        jdbc.update("""
                DELETE FROM repository r WHERE r.project_id = ?
                   AND NOT EXISTS (SELECT 1 FROM analysis_repository ar WHERE ar.repository_id = r.id)
                   AND NOT EXISTS (SELECT 1 FROM graph_snapshot s WHERE s.repository_id = r.id)""", id);
        jdbc.update("UPDATE repository SET project_id = NULL WHERE project_id = ?", id);
        return jdbc.update("DELETE FROM project WHERE id = ?", id) > 0;
    }

    /** 같은 경로의 저장소는 한 행으로 유지한다. 다른 프로젝트로 옮겨 분석하면 소속을 갱신한다. */
    public long upsertLocalRepository(long projectId, String name, String absolutePath) {
        String url = "file:" + absolutePath.replace('\\', '/');
        return jdbc.queryForObject("""
                INSERT INTO repository(project_id, name, url, workspace_path) VALUES (?, ?, ?, ?)
                ON CONFLICT (url) DO UPDATE
                   SET project_id = EXCLUDED.project_id, name = EXCLUDED.name, workspace_path = EXCLUDED.workspace_path
                RETURNING id""", Long.class, projectId, name, url, absolutePath);
    }

    private static ProjectRow row(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new ProjectRow(rs.getLong("id"), rs.getString("name"), rs.getString("root_path"),
                rs.getObject("created_at", OffsetDateTime.class), (Long) rs.getObject("last_id"),
                rs.getString("last_status"), rs.getString("last_level"),
                rs.getObject("last_total") == null ? null : Math.round(rs.getDouble("last_total") * 10) / 10.0,
                rs.getObject("last_at", OffsetDateTime.class), rs.getLong("analysis_count"));
    }
}
